// Supabase phone OTP + revision-checked encrypted snapshot sync.
// Only the Argon2id/AES-GCM envelope is uploaded. Plaintext entries never leave the client.
(() => {
  const DEFAULT_URL = "https://bracuojgylhqhmajkqiu.supabase.co";
  function config() {
    const base = $("supabase-url").value.trim().replace(/\/$/, "");
    const anonKey = $("supabase-key").value.trim();
    let parsed;
    try { parsed = new URL(base); } catch (_) { throw new Error("رابط Supabase غير صالح."); }
    if (parsed.protocol !== "https:" || parsed.hostname !== "bracuojgylhqhmajkqiu.supabase.co") {
      throw new Error("استخدم رابط مشروع Supabase الرسمي عبر HTTPS.");
    }
    if (!anonKey) throw new Error("أدخل مفتاح Supabase publishable/anon.");
    return { base, anonKey };
  }
  async function api(path, { method = "GET", body, token, base, anonKey } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        apikey: anonKey,
        Authorization: "Bearer " + (token || anonKey),
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    if (!response.ok) {
      if (text.includes("vault_conflict")) throw new Error("تعارض مزامنة: تغيّرت الخزنة على جهاز آخر. أعد جلب النسخة السحابية.");
      throw new Error(data?.msg || data?.message || data?.error_description || data?.error || ("فشل الاتصال (HTTP " + response.status + ")."));
    }
    return data;
  }
  async function sendOtp(phone) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw new Error("اكتب رقم الهاتف بالصيغة الدولية، مثل +2010xxxxxxxx.");
    const c = config();
    await api("/auth/v1/otp", { ...c, method: "POST", body: { phone, create_user: true } });
  }
  async function verifyOtp(phone, code) {
    const c = config();
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone) || !/^[0-9]{4,10}$/.test(code)) throw new Error("رقم الهاتف أو رمز التحقق غير صالح.");
    const result = await api("/auth/v1/verify", { ...c, method: "POST", body: { type: "sms", phone, token: code } });
    if (!result?.access_token || !result?.user?.id) throw new Error("لم تكتمل جلسة تسجيل الدخول.");
    const session = { accessToken: result.access_token, userId: result.user.id };
    await chrome.storage.session.set({ smartPasswordSupabaseSession: session });
    return session;
  }
  async function getSession() {
    const stored = await chrome.storage.session.get("smartPasswordSupabaseSession");
    return stored.smartPasswordSupabaseSession || null;
  }
  async function fetchVault(session) {
    const c = config();
    const rows = await api("/rest/v1/vault_sync?select=envelope,revision,updated_at&user_id=eq." + encodeURIComponent(session.userId), {
      ...c, token: session.accessToken
    });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows[0];
  }
  async function saveVault(session, expectedRevision, envelope) {
    if (!envelope || envelope.version !== 1 || envelope.kdf !== "Argon2id" ||
        typeof envelope.salt !== "string" || typeof envelope.nonce !== "string" ||
        typeof envelope.ciphertext !== "string") throw new Error("ملف الخزنة المشفر غير صالح.");
    const c = config();
    const rows = await api("/rest/v1/rpc/save_vault_sync", {
      ...c, method: "POST", token: session.accessToken,
      body: { p_expected_revision: expectedRevision, p_envelope: envelope }
    });
    if (!Array.isArray(rows) || !rows[0]) throw new Error("لم يؤكد الخادم حفظ الخزنة.");
    return rows[0];
  }
  globalThis.SmartPasswordSupabase = { DEFAULT_URL, sendOtp, verifyOtp, getSession, fetchVault, saveVault };
})();
