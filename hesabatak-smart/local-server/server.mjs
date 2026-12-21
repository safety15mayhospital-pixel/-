import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, "..");
const CLOUD_DIR = path.join(APP_ROOT, "cloud");
const DATA_DIR = path.join(HERE, "data");
const DEV_VARS = path.join(CLOUD_DIR, ".dev.vars");
const APP_PORT = Number(process.env.HESABATAK_APP_PORT || 8080);
const API_PORT = Number(process.env.HESABATAK_API_PORT || 8787);
const IS_WINDOWS = process.platform === "win32";
const NPM_EXEC = IS_WINDOWS ? "npx.cmd" : "npx";
const ALLOWED_EXTENSIONS = new Set([
  ".html", ".css", ".js", ".mjs", ".svg", ".webmanifest",
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico",
  ".woff", ".woff2", ".ttf"
]);
const BLOCKED_PARTS = new Set(["cloud", "local-server", "node_modules", ".git", ".wrangler"]);

function log(message) {
  process.stdout.write(message + "\n");
}

function ensureLocalSecret() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let current = "";
  try { current = fs.readFileSync(DEV_VARS, "utf8"); } catch {}
  if (/^SESSION_SECRET\s*=\s*.+$/m.test(current)) return;
  const secret = randomBytes(48).toString("base64url");
  const next = current.trim()
    ? current.replace(/\s*$/, "") + "\nSESSION_SECRET=" + secret + "\n"
    : "SESSION_SECRET=" + secret + "\n";
  fs.writeFileSync(DEV_VARS, next, { encoding: "utf8", mode: 0o600 });
  log("تم إنشاء مفتاح جلسات محلي خاص بهذا السيرفر.");
}

function runMigrations() {
  log("تجهيز قاعدة البيانات المحلية وتطبيق التحديثات...");
  const args = [
    "wrangler", "d1", "migrations", "apply", "hesabatak-smart-db",
    "--local", "--persist-to", DATA_DIR
  ];
  const result = spawnSync(NPM_EXEC, args, {
    cwd: CLOUD_DIR,
    stdio: "inherit",
    shell: IS_WINDOWS,
    env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("فشل تجهيز قاعدة البيانات المحلية. راجع رسالة Wrangler بالأعلى.");
  }
}

function ipv4Addresses() {
  const result = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal) result.push(item.address);
    }
  }
  return [...new Set(result)];
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf"
  })[ext] || "application/octet-stream";
}

function safeStaticPath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes("\\") || decoded.includes("\0")) return null;
  const requested = decoded === "/" || decoded.endsWith("/")
    ? path.join(decoded, "index.html")
    : decoded;
  const absolute = path.resolve(APP_ROOT, "." + requested);
  const relative = path.relative(APP_ROOT, absolute);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  const parts = relative.split(path.sep);
  if (parts.some(part => !part || part.startsWith(".") || BLOCKED_PARTS.has(part))) return null;
  const base = path.basename(absolute);
  if (/(\.test|\.spec)\./i.test(base) || /\.md$/i.test(base) || base === "package.json") return null;
  if (!ALLOWED_EXTENSIONS.has(path.extname(base).toLowerCase())) return null;
  return absolute;
}

function createStaticServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Allow": "GET, HEAD" });
      res.end();
      return;
    }
    const requestUrl = new URL(req.url || "/", "http://local.server");
    const filePath = safeStaticPath(requestUrl.pathname);
    if (!filePath) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    fs.stat(filePath, (statError, stat) => {
      if (statError || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": contentType(filePath),
        "Content-Length": stat.size,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "same-origin"
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath);
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
    });
  });
  server.listen(APP_PORT, "0.0.0.0");
  server.on("error", error => {
    log("تعذر تشغيل رابط البرنامج: " + error.message);
    process.exitCode = 1;
  });
  return server;
}

async function waitForWorker(worker) {
  const url = "http://127.0.0.1:" + API_PORT + "/api/health";
  for (let attempt = 0; attempt < 90; attempt++) {
    if (worker.exitCode !== null) throw new Error("توقف السيرفر المحلي قبل اكتمال التشغيل.");
    try {
      const response = await fetch(url, { cache: "no-store" });
      const data = await response.json();
      if (response.ok && data.ok === true) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error("لم يستجب محرك قاعدة البيانات خلال 90 ثانية.");
}

async function main() {
  ensureLocalSecret();
  runMigrations();

  log("تشغيل قاعدة البيانات وخدمة الربط على الشبكة الداخلية...");
  const workerArgs = [
    "wrangler", "dev", "--ip", "0.0.0.0", "--port", String(API_PORT),
    "--persist-to", DATA_DIR, "--local"
  ];
  const worker = spawn(NPM_EXEC, workerArgs, {
    cwd: CLOUD_DIR,
    stdio: "inherit",
    shell: IS_WINDOWS,
    env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" }
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    log("\nإيقاف السيرفر المحلي...");
    try { worker.kill(); } catch {}
    process.exit();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  await waitForWorker(worker);
  const appServer = createStaticServer();
  const addresses = ipv4Addresses();
  log("");
  log("==============================================");
  log("        الفتح سمارت - السيرفر المحلي");
  log("==============================================");
  log("افتح البرنامج من هذا الكمبيوتر: http://localhost:" + APP_PORT);
  for (const address of addresses) {
    log("رابط الأجهزة على الشبكة:       http://" + address + ":" + APP_PORT);
  }
  log("خدمة قاعدة البيانات:            المنفذ " + API_PORT);
  log("قاعدة البيانات محفوظة داخل:     " + DATA_DIR);
  log("");
  log("اترك هذه النافذة مفتوحة طوال فترة استخدام الأجهزة للبرنامج.");
  log("اختر شبكة Private عند ظهور رسالة Windows Firewall، ولا تفتح المنافذ على شبكة Public.");
  log("==============================================");

  worker.on("exit", (code) => {
    if (!stopping) {
      log("توقفت خدمة قاعدة البيانات (رمز الخروج: " + code + ").");
      try { appServer.close(); } catch {}
      process.exit(code || 1);
    }
  });
}

main().catch(error => {
  log("\nخطأ في بدء السيرفر المحلي: " + (error?.message || error));
  process.exit(1);
});
