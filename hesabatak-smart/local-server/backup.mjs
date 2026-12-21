import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, "..");
const CLOUD_DIR = path.join(APP_ROOT, "cloud");
const PERSIST_DIR = path.join(CLOUD_DIR, ".wrangler", "state");
const BACKUP_DIR = path.join(HERE, "backups");
const STAGING_DIR = path.join(HERE, ".restore-stage");
const DB_NAME = "hesabatak-smart-db";
const APP_PORT = Number(process.env.HESABATAK_APP_PORT || 8080);
const API_PORT = Number(process.env.HESABATAK_API_PORT || 8787);
const IS_WINDOWS = process.platform === "win32";
const NPM_EXEC = IS_WINDOWS ? "npx.cmd" : "npx";
const BACKUP_RETENTION = 30;
const SAFETY_RETENTION = 10;

export function makeBackupFilename(date = new Date(), prefix = "backup-") {
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  return prefix + stamp + ".sql";
}

export function validateSqlBackup(sql) {
  return typeof sql === "string"
    && sql.length > 20
    && /CREATE\s+TABLE\b/i.test(sql);
}

export function isSafeBackupFilename(filename) {
  if (typeof filename !== "string" || path.basename(filename) !== filename) return false;
  return /^(?:backup|safety-before-restore)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sql$/.test(filename);
}

export function filesToRemove(filenames, keep = BACKUP_RETENTION, prefix = "backup-") {
  const matching = [...new Set(filenames)]
    .filter(name => name.startsWith(prefix) && name.endsWith(".sql"))
    .sort((a, b) => b.localeCompare(a));
  return matching.slice(Math.max(0, keep));
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function runWrangler(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(NPM_EXEC, ["wrangler", ...args], {
      cwd: CLOUD_DIR,
      shell: IS_WINDOWS,
      windowsHide: true,
      env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout = (stdout + chunk.toString()).slice(-20000); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-20000); });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error((stderr || stdout || "Wrangler command failed").trim()));
    });
  });
}

async function writeExport(prefix, reason) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const filename = makeBackupFilename(new Date(), prefix);
  const fullPath = path.join(BACKUP_DIR, filename);
  const { stdout, stderr } = await runWrangler([
    "d1", "export", DB_NAME, "--local", "--output", fullPath, "--skip-confirmation"
  ]);
  if (!fs.existsSync(fullPath)) throw new Error("انتهى أمر التصدير دون إنشاء ملف النسخة.");
  const sql = fs.readFileSync(fullPath, "utf8");
  if (!validateSqlBackup(sql)) {
    fs.rmSync(fullPath, { force: true });
    throw new Error("ملف التصدير غير مكتمل أو لا يحتوي على بنية قاعدة البيانات؛ لم يتم اعتماده.");
  }
  const bytes = Buffer.byteLength(sql, "utf8");
  const sha256 = createHash("sha256").update(sql, "utf8").digest("hex");
  const metadata = {
    filename,
    reason,
    createdAt: new Date().toISOString(),
    bytes,
    sha256,
    database: DB_NAME,
    format: "wrangler-d1-sql-export"
  };
  fs.writeFileSync(fullPath + ".json", JSON.stringify(metadata, null, 2) + "\n", "utf8");
  return { filename, fullPath, bytes, sha256, stdout, stderr };
}

function rotate(prefix, keep) {
  const files = fs.readdirSync(BACKUP_DIR).filter(name => name.startsWith(prefix) && name.endsWith(".sql"));
  for (const name of filesToRemove(files, keep, prefix)) {
    fs.rmSync(path.join(BACKUP_DIR, name), { force: true });
    fs.rmSync(path.join(BACKUP_DIR, name + ".json"), { force: true });
  }
}

export async function createBackup({ reason = "manual" } = {}) {
  const backup = await writeExport("backup-", reason);
  rotate("backup-", BACKUP_RETENTION);
  return backup;
}

function isPortOpen(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(700);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
    socket.once("error", () => resolve(false));
  });
}

async function assertServerStopped() {
  const [appOpen, apiOpen] = await Promise.all([isPortOpen(APP_PORT), isPortOpen(API_PORT)]);
  if (appOpen || apiOpen) {
    throw new Error("لا يمكن الاستعادة والسيرفر مفتوح. أوقف نافذة الفتح سمارت أولًا بالضغط على Ctrl+C، ثم أعد المحاولة.");
  }
}

function resolveBackupFile(filename) {
  if (!isSafeBackupFilename(filename)) {
    throw new Error("اسم ملف النسخة غير صالح. استخدم اسم ملف SQL ظاهرًا في قائمة النسخ.");
  }
  const fullPath = path.resolve(BACKUP_DIR, filename);
  if (path.dirname(fullPath) !== path.resolve(BACKUP_DIR) || !fs.existsSync(fullPath)) {
    throw new Error("ملف النسخة غير موجود داخل مجلد النسخ الاحتياطي.");
  }
  const sql = fs.readFileSync(fullPath, "utf8");
  if (!validateSqlBackup(sql)) throw new Error("ملف النسخة تالف أو غير مكتمل.");
  return fullPath;
}

async function applyMigrations(persistPath) {
  await runWrangler([
    "d1", "migrations", "apply", DB_NAME, "--local", "--persist-to", persistPath, "--force"
  ]);
}

export async function restoreBackup(filename) {
  await assertServerStopped();
  const sourcePath = resolveBackupFile(filename);
  const safety = fs.existsSync(PERSIST_DIR)
    ? await writeExport("safety-before-restore-", "before-restore")
    : null;

  fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  try {
    await runWrangler([
      "d1", "execute", DB_NAME, "--local", "--persist-to", STAGING_DIR,
      "--file", sourcePath, "--yes"
    ]);
    await runWrangler([
      "d1", "execute", DB_NAME, "--local", "--persist-to", STAGING_DIR,
      "--command", "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      "--json"
    ]);
    if (!fs.existsSync(STAGING_DIR) || fs.readdirSync(STAGING_DIR).length === 0) {
      throw new Error("لم يتم تكوين قاعدة البيانات المؤقتة بعد الاستيراد.");
    }
  } catch (error) {
    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
    throw new Error("فشلت مراجعة ملف النسخة قبل الاستبدال، ولم يتم تغيير قاعدة البيانات الحالية. " + (error?.message || error));
  }

  fs.mkdirSync(path.dirname(PERSIST_DIR), { recursive: true });
  const rollbackPath = path.join(BACKUP_DIR, ".state-rollback-" + timestamp());
  let movedCurrent = false;
  try {
    if (fs.existsSync(PERSIST_DIR)) {
      fs.renameSync(PERSIST_DIR, rollbackPath);
      movedCurrent = true;
    }
    fs.renameSync(STAGING_DIR, PERSIST_DIR);
    await applyMigrations(PERSIST_DIR);
    if (movedCurrent) fs.rmSync(rollbackPath, { recursive: true, force: true });
  } catch (error) {
    fs.rmSync(PERSIST_DIR, { recursive: true, force: true });
    if (movedCurrent && fs.existsSync(rollbackPath)) fs.renameSync(rollbackPath, PERSIST_DIR);
    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
    throw new Error("تعذرت استعادة النسخة؛ تمت محاولة إرجاع قاعدة البيانات السابقة. " + (error?.message || error));
  }

  rotate("safety-before-restore-", SAFETY_RETENTION);
  return { filename, safetyFilename: safety?.filename || null };
}

export function listBackups() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  return fs.readdirSync(BACKUP_DIR)
    .filter(name => isSafeBackupFilename(name) && name.endsWith(".sql"))
    .map(name => ({
      filename: name,
      size: fs.statSync(path.join(BACKUP_DIR, name)).size
    }))
    .sort((a, b) => b.filename.localeCompare(a.filename));
}

async function main(args) {
  const [command, filename] = args;
  if (command === "backup") {
    const backup = await createBackup({ reason: "manual" });
    process.stdout.write("تم إنشاء النسخة: " + backup.filename + "\n");
    process.stdout.write("الحجم: " + backup.bytes + " بايت\n");
    return;
  }
  if (command === "list") {
    const backups = listBackups();
    if (!backups.length) {
      process.stdout.write("لا توجد نسخ احتياطية حتى الآن. شغّل السيرفر أو أنشئ نسخة يدويًا.\n");
      return;
    }
    for (const backup of backups) {
      process.stdout.write(backup.filename + "  |  " + backup.size + " بايت\n");
    }
    return;
  }
  if (command === "restore") {
    if (!filename) throw new Error("اكتب اسم ملف النسخة كما يظهر في القائمة.");
    const result = await restoreBackup(filename);
    process.stdout.write("تمت استعادة النسخة: " + result.filename + "\n");
    if (result.safetyFilename) {
      process.stdout.write("تم حفظ نسخة من البيانات السابقة: " + result.safetyFilename + "\n");
    }
    process.stdout.write("شغّل start-windows.bat مرة أخرى بعد التأكد من النتيجة.\n");
    return;
  }
  process.stdout.write("الأوامر المتاحة:\n");
  process.stdout.write("  node backup.mjs backup\n");
  process.stdout.write("  node backup.mjs list\n");
  process.stdout.write("  node backup.mjs restore <اسم-ملف.sql>\n");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write("خطأ: " + (error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
