// Local-only encryption. The passphrase and decrypted entries never enter chrome.storage.
const SmartCrypto = (() => {
  const ITERATIONS = 600000;
  const MAX_ENTRIES = 1000;
  const MAX_FIELD_LENGTH = 4096;
  const MAX_CIPHERTEXT_BYTES = 10 * 1024 * 1024;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function b64(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function unb64(value, expectedLength, maxLength = MAX_CIPHERTEXT_BYTES) {
    if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
      throw new Error("صيغة بيانات الخزنة غير صالحة.");
    }
    const binary = atob(value);
    if (binary.length > maxLength || (expectedLength !== undefined && binary.length !== expectedLength)) {
      throw new Error("حجم بيانات الخزنة غير صالح.");
    }
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }

  function validateRecords(records) {
    if (!Array.isArray(records) || records.length > MAX_ENTRIES) {
      throw new Error("عدد السجلات في الخزنة غير صالح.");
    }
    for (const item of records) {
      if (!item || typeof item !== "object" ||
          typeof item.title !== "string" || item.title.length > 80 ||
          typeof item.url !== "string" || item.url.length > 2048 ||
          typeof item.username !== "string" || item.username.length > 254 ||
          typeof item.password !== "string" || item.password.length > 1024) {
        throw new Error("يوجد سجل غير صالح في الخزنة.");
      }
      let parsed;
      try { parsed = new URL(item.url); } catch (_) {
        throw new Error("عنوان الموقع المحفوظ غير صالح.");
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("نوع عنوان الموقع غير مدعوم.");
      }
    }
  }

  async function derive(passphrase, salt) {
    const passwordBytes = encoder.encode(passphrase);
    try {
      const material = await crypto.subtle.importKey(
        "raw", passwordBytes, "PBKDF2", false, ["deriveKey"]
      );
      return await crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
        material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
      );
    } finally {
      passwordBytes.fill(0);
    }
  }

  async function encrypt(passphrase, records) {
    if (typeof passphrase !== "string" || passphrase.length < 12) {
      throw new Error("كلمة المرور الرئيسية يجب أن تكون 12 حرفًا على الأقل.");
    }
    validateRecords(records);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    let plaintext;
    let ciphertext;
    try {
      const key = await derive(passphrase, salt);
      plaintext = encoder.encode(JSON.stringify(records));
      ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext));
      return {
        version: 1,
        kdf: "PBKDF2-SHA256",
        iterations: ITERATIONS,
        salt: b64(salt),
        iv: b64(iv),
        ciphertext: b64(ciphertext)
      };
    } finally {
      salt.fill(0);
      iv.fill(0);
      plaintext?.fill(0);
      ciphertext?.fill(0);
    }
  }

  async function decrypt(passphrase, envelope) {
    if (typeof passphrase !== "string" || passphrase.length < 12) {
      throw new Error("كلمة المرور الرئيسية غير صالحة.");
    }
    if (!envelope || envelope.version !== 1 || envelope.kdf !== "PBKDF2-SHA256" ||
        envelope.iterations !== ITERATIONS) {
      throw new Error("صيغة الخزنة غير مدعومة.");
    }

    let salt;
    let iv;
    let ciphertext;
    let plaintext;
    try {
      salt = unb64(envelope.salt, 16, 16);
      iv = unb64(envelope.iv, 12, 12);
      ciphertext = unb64(envelope.ciphertext, undefined, MAX_CIPHERTEXT_BYTES);
      if (ciphertext.length < 16) throw new Error("بيانات الخزنة غير مكتملة.");
      const key = await derive(passphrase, salt);
      plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext));
      const parsed = JSON.parse(decoder.decode(plaintext));
      validateRecords(parsed);
      return parsed;
    } catch (_) {
      throw new Error("كلمة المرور الرئيسية غير صحيحة أو ملف الخزنة تالف.");
    } finally {
      salt?.fill(0);
      iv?.fill(0);
      ciphertext?.fill(0);
      plaintext?.fill(0);
    }
  }

  return { encrypt, decrypt };
})();
