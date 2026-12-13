const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const source = fs.readFileSync(new URL("./crypto.js", `file://${__filename}`), "utf8");
const context = {
  crypto: webcrypto,
  TextEncoder,
  TextDecoder,
  URL,
  btoa: value => Buffer.from(value, "binary").toString("base64"),
  atob: value => Buffer.from(value, "base64").toString("binary")
};
vm.runInNewContext(source, context);
const SmartCrypto = vm.runInContext("SmartCrypto", context);
const passphrase = "correct horse battery staple";
const sample = [{
  title: "Example",
  url: "https://example.com/",
  username: "user@example.com",
  password: "not-a-real-password"
}];

test("encrypts and decrypts a vault without storing plaintext in the envelope", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.kdf, "PBKDF2-SHA256");
  assert.equal(JSON.stringify(envelope).includes(sample[0].password), false);
  assert.equal(JSON.stringify(await SmartCrypto.decrypt(passphrase, envelope)), JSON.stringify(sample));
});

test("rejects a wrong master passphrase", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  await assert.rejects(
    SmartCrypto.decrypt("this is a different password", envelope),
    /غير صحيحة أو ملف الخزنة تالف/
  );
});

test("rejects modified ciphertext", async () => {
  const envelope = await SmartCrypto.encrypt(passphrase, sample);
  const bytes = Buffer.from(envelope.ciphertext, "base64");
  bytes[0] ^= 1;
  envelope.ciphertext = bytes.toString("base64");
  await assert.rejects(SmartCrypto.decrypt(passphrase, envelope));
});

test("rejects malformed envelopes and unsafe record URLs", async () => {
  await assert.rejects(SmartCrypto.decrypt(passphrase, { version: 1, kdf: "PBKDF2-SHA256", iterations: 600000 }));
  await assert.rejects(SmartCrypto.encrypt(passphrase, [{ ...sample[0], url: "javascript:alert(1)" }]));
  await assert.rejects(SmartCrypto.encrypt("short", []));
});
