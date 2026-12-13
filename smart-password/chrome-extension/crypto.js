// Local-only encryption. The passphrase and decrypted entries never enter chrome.storage.
const SmartCrypto = (() => {
  const ITERATIONS = 600000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function b64(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  function unb64(value) {
    const binary = atob(value);
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }
  async function derive(passphrase, salt) {
    const material = await crypto.subtle.importKey(
      "raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {name:"PBKDF2",salt,iterations:ITERATIONS,hash:"SHA-256"},
      material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]
    );
  }
  async function encrypt(passphrase, records) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await derive(passphrase,salt);
    const plaintext = encoder.encode(JSON.stringify(records));
    try {
      const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plaintext);
      return {version:1,kdf:"PBKDF2-SHA256",iterations:ITERATIONS,
        salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(ciphertext))};
    } finally { plaintext.fill(0); }
  }
  async function decrypt(passphrase, envelope) {
    if (!envelope || envelope.version !== 1 || envelope.kdf !== "PBKDF2-SHA256" ||
        envelope.iterations !== ITERATIONS) throw new Error("صيغة الخزنة غير مدعومة.");
    const salt=unb64(envelope.salt),iv=unb64(envelope.iv),ciphertext=unb64(envelope.ciphertext);
    const key=await derive(passphrase,salt);
    try {
      const plaintext=await crypto.subtle.decrypt({name:"AES-GCM",iv},key,ciphertext);
      const text=decoder.decode(plaintext);
      new Uint8Array(plaintext).fill(0);
      const parsed=JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error("بيانات الخزنة غير صالحة.");
      return parsed;
    } catch (_) { throw new Error("كلمة المرور الرئيسية غير صحيحة أو ملف الخزنة تالف."); }
  }
  return {encrypt,decrypt};
})();
