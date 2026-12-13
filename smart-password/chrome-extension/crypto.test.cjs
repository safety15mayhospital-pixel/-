const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const context = { crypto: webcrypto, WebAssembly, TextEncoder, TextDecoder, URL, Uint8Array, ArrayBuffer,
  btoa: value => Buffer.from(value, "binary").toString("base64"),
  atob: value => Buffer.from(value, "base64").toString("binary") };
vm.runInNewContext(fs.readFileSync(new URL("./argon2.bundle.js", `file://${__filename}`), "utf8"), context);
vm.runInNewContext(fs.readFileSync(new URL("./crypto.js", `file://${__filename}`), "utf8"), context);
const SmartCrypto = vm.runInContext("SmartCrypto", context);
const passphrase = "correct horse battery staple";
const sample = [{ title: "Example", url: "https://example.com/", username: "user@example.com", password: "not-a-real-password" }];

test("creates Android-compatible Argon2id/AES-GCM envelope and round-trips", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.kdf, "Argon2id");
  assert.ok(envelope.nonce);
  assert.equal("iv" in envelope, false);
  assert.equal(JSON.stringify(envelope).includes(sample[0].password), false);
  assert.equal(JSON.stringify(await SmartCrypto.decrypt(passphrase, envelope)), JSON.stringify(sample));
});
test("rejects a wrong master passphrase", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  await assert.rejects(SmartCrypto.decrypt("this is a different password", envelope), /غير صحيحة أو ملف الخزنة تالف/);
});
test("rejects modified ciphertext and unsupported envelope metadata", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  const bytes = Buffer.from(envelope.ciphertext, "base64"); bytes[0] ^= 1; envelope.ciphertext = bytes.toString("base64");
  await assert.rejects(SmartCrypto.decrypt(passphrase, envelope));
  const other = await SmartCrypto.encrypt(passphrase, sample); other.kdf = "PBKDF2-SHA256";
  await assert.rejects(SmartCrypto.decrypt(passphrase, other), /غير مدعومة/);
});
test("rejects malformed envelopes, unsafe URLs and short master passwords", async () => {
  await assert.rejects(SmartCrypto.decrypt(passphrase, { version: 1, kdf: "Argon2id" }));
  await assert.rejects(SmartCrypto.encrypt(passphrase, [{ ...sample[0], url: "javascript:alert(1)" }]));
  await assert.rejects(SmartCrypto.encrypt("short", []));
});
