// Shared Android/Chrome vault format: Argon2id v1.3 + AES-256-GCM.
// Parameters and AAD must remain byte-for-byte compatible with EncryptedVault.kt.
const SmartCrypto = (() => {
  const MAX_ENTRIES = 1000;
  const MAX_CIPHERTEXT_BYTES = 10 * 1024 * 1024;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const VAULT_AAD = encoder.encode("SmartPasswordVault|v1");

  function b64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
  function unb64(value, expectedLength, maxLength = MAX_CIPHERTEXT_BYTES) {
    if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error("صيغة بيانات الخزنة غير صالحة.");
    const binary = atob(value);
    if (binary.length > maxLength || (expectedLength !== undefined && binary.length !== expectedLength)) throw new Error("حجم بيانات الخزنة غير صالح.");
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }
  function validateRecords(records) {
    if (!Array.isArray(records) || records.length > MAX_ENTRIES) throw new Error("عدد السجلات في الخزنة غير صالح.");
    for (const item of records) {
      if (!item || typeof item !== "object" || typeof item.title !== "string" || item.title.length > 80 ||
          (item.url !== undefined && item.url !== null && typeof item.url !== "string") || (item.url || "").length > 2048 ||
          typeof item.username !== "string" || item.username.length > 254 ||
          typeof item.password !== "string" || item.password.length > 1024) throw new Error("يوجد سجل غير صالح في الخزنة.");
      if (item.url) {
        let parsed;
        try { parsed = new URL(item.url); } catch (_) { throw new Error("عنوان الموقع المحفوظ غير صالح."); }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("نوع عنوان الموقع غير مدعوم.");
      }
    }
  }
  async function derive(passphrase, salt) {
    if (typeof SmartPasswordArgon2id !== "function") throw new Error("مكوّن Argon2id غير محمّل. أعد تثبيت الإضافة.");
    const key = await SmartPasswordArgon2id(passphrase, salt);
    if (!(key instanceof Uint8Array) || key.length !== 32) {
      key?.fill?.(0);
      throw new Error("تعذر اشتقاق مفتاح الخزنة.");
    }
    return key;
  }
  async function encrypt(passphrase, records) {
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new Error("كلمة المرور الرئيسية يجب أن تكون 12 حرفًا على الأقل.");
    validateRecords(records);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    let key, plaintext, ciphertext;
    try {
      key = await derive(passphrase, salt);
      const cryptoKey = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
      plaintext = encoder.encode(JSON.stringify(records));
      ciphertext = new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: VAULT_AAD, tagLength: 128 }, cryptoKey, plaintext
      ));
      return { version: 1, kdf: "Argon2id", salt: b64(salt), nonce: b64(nonce), ciphertext: b64(ciphertext) };
    } finally {
      key?.fill(0); salt.fill(0); nonce.fill(0); plaintext?.fill(0); ciphertext?.fill(0);
    }
  }
  async function decryptLegacyPbkdf2(passphrase, envelope) {
    if (envelope.version !== 1 || envelope.kdf !== "PBKDF2-SHA256" || envelope.iterations !== 600000) {
      throw new Error("صيغة الخزنة القديمة غير مدعومة.");
    }
    let salt, iv, ciphertext, plaintext;
    try {
      salt = unb64(envelope.salt, 16, 16);
      iv = unb64(envelope.iv, 12, 12);
      ciphertext = unb64(envelope.ciphertext, undefined, MAX_CIPHERTEXT_BYTES);
      const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
      const legacyKey = await crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
        material, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
      );
      plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, legacyKey, ciphertext));
      const parsed = JSON.parse(decoder.decode(plaintext));
      validateRecords(parsed);
      return parsed.map(item => ({ ...item, url: item.url || "" }));
    } catch (_) {
      throw new Error("كلمة المرور الرئيسية غير صحيحة أو ملف الخزنة القديمة تالف.");
    } finally {
      salt?.fill(0); iv?.fill(0); ciphertext?.fill(0); plaintext?.fill(0);
    }
  }

  async function decrypt(passphrase, envelope) {
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new Error("كلمة المرور الرئيسية غير صالحة.");
    if (envelope?.kdf === "PBKDF2-SHA256") return decryptLegacyPbkdf2(passphrase, envelope);
    if (!envelope || envelope.version !== 1 || envelope.kdf !== "Argon2id") throw new Error("صيغة الخزنة غير مدعومة.");
    let salt, nonce, ciphertext, key, plaintext;
    try {
      salt = unb64(envelope.salt, 16, 16);
      nonce = unb64(envelope.nonce, 12, 12);
      ciphertext = unb64(envelope.ciphertext, undefined, MAX_CIPHERTEXT_BYTES);
      if (ciphertext.length < 16) throw new Error("بيانات الخزنة غير مكتملة.");
      key = await derive(passphrase, salt);
      const cryptoKey = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
      plaintext = new Uint8Array(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce, additionalData: VAULT_AAD, tagLength: 128 }, cryptoKey, ciphertext
      ));
      const parsed = JSON.parse(decoder.decode(plaintext));
      validateRecords(parsed);
      return parsed.map(item => ({ ...item, url: item.url || "" }));
    } catch (error) {
      if (error?.message?.includes("مكوّن Argon2id")) throw error;
      throw new Error("كلمة المرور الرئيسية غير صحيحة أو ملف الخزنة تالف.");
    } finally {
      salt?.fill(0); nonce?.fill(0); ciphertext?.fill(0); key?.fill(0); plaintext?.fill(0);
    }
  }
  return { encrypt, decrypt };
})();
