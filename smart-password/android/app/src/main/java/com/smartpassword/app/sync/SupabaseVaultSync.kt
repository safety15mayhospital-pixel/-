package com.smartpassword.app.sync

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder

data class SupabaseSession(
    val userId: String,
    val accessToken: String,
    val refreshToken: String
)

data class RemoteVault(
    val envelope: JSONObject,
    val revision: Long,
    val updatedAt: String
)

/**
 * Minimal Supabase Auth + PostgREST client.
 * Only encrypted vault envelopes are ever sent to the database.
 * The caller must run every method on Dispatchers.IO.
 */
class SupabaseVaultSync(
    baseUrl: String,
    private val anonKey: String
) {
    private val base: String

    init {
        val parsed = URI(baseUrl.trim().trimEnd('/'))
        require(parsed.scheme == "https" &&
            parsed.host == "bracuojgylhqhmajkqiu.supabase.co" &&
            parsed.userInfo == null &&
            (parsed.path.isNullOrEmpty() || parsed.path == "/") &&
            parsed.query == null && parsed.fragment == null) {
            "Use the official Supabase project URL over HTTPS."
        }
        require(anonKey.isNotBlank()) { "Supabase publishable/anon key is required." }
        base = parsed.toString().trimEnd('/')
    }

    fun sendPhoneOtp(phone: String) {
        require(phone.matches(Regex("^\\+[1-9][0-9]{7,14}$"))) {
            "اكتب رقم الهاتف بصيغة دولية، مثال: +2010xxxxxxxx"
        }
        request(
            method = "POST",
            path = "/auth/v1/otp",
            body = JSONObject().put("phone", phone).put("create_user", true)
        )
    }

    fun verifyPhoneOtp(phone: String, code: String): SupabaseSession {
        require(phone.matches(Regex("^\\+[1-9][0-9]{7,14}$"))) { "Invalid international phone number." }
        require(code.matches(Regex("^[0-9]{4,10}$"))) { "رمز التحقق غير صالح." }
        val response = request(
            method = "POST",
            path = "/auth/v1/verify",
            body = JSONObject().put("type", "sms").put("phone", phone).put("token", code)
        )
        val user = response.optJSONObject("user") ?: error("لم يرجع خادم المصادقة بيانات الحساب.")
        val userId = user.optString("id")
        val access = response.optString("access_token")
        val refresh = response.optString("refresh_token")
        require(userId.isNotBlank() && access.isNotBlank() && refresh.isNotBlank()) {
            "لم تكتمل جلسة تسجيل الدخول."
        }
        return SupabaseSession(userId, access, refresh)
    }

    fun fetchVault(session: SupabaseSession): RemoteVault? {
        val path = "/rest/v1/vault_sync?select=envelope,revision,updated_at&user_id=eq." +
            URLEncoder.encode(session.userId, "UTF-8")
        val rows = requestArray("GET", path, session)
        if (rows.length() == 0) return null
        val row = rows.getJSONObject(0)
        return RemoteVault(
            envelope = row.getJSONObject("envelope"),
            revision = row.getLong("revision"),
            updatedAt = row.optString("updated_at")
        )
    }

    fun saveVault(
        session: SupabaseSession,
        expectedRevision: Long?,
        encryptedEnvelope: JSONObject
    ): RemoteVault {
        require(encryptedEnvelope.optInt("version") == 1 &&
            encryptedEnvelope.optString("kdf") == "Argon2id" &&
            encryptedEnvelope.has("salt") &&
            encryptedEnvelope.has("nonce") &&
            encryptedEnvelope.has("ciphertext")) {
            "رفضت المزامنة: ملف الخزنة المشفر غير صالح."
        }
        val body = JSONObject()
            .put("p_expected_revision", expectedRevision ?: JSONObject.NULL)
            .put("p_envelope", encryptedEnvelope)
        val rows = requestArray("POST", "/rest/v1/rpc/save_vault_sync", session, body)
        require(rows.length() > 0) { "لم يؤكد الخادم حفظ الخزنة." }
        val row = rows.getJSONObject(0)
        return RemoteVault(
            envelope = row.getJSONObject("envelope"),
            revision = row.getLong("revision"),
            updatedAt = row.optString("updated_at")
        )
    }

    private fun request(
        method: String,
        path: String,
        body: JSONObject? = null,
        session: SupabaseSession? = null
    ): JSONObject = requestRaw(method, path, body, session).let { JSONObject(it) }

    private fun requestArray(
        method: String,
        path: String,
        session: SupabaseSession,
        body: JSONObject? = null
    ): JSONArray = JSONArray(requestRaw(method, path, body, session))

    private fun requestRaw(
        method: String,
        path: String,
        body: JSONObject?,
        session: SupabaseSession?
    ): String {
        val connection = (URL(base + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15000
            readTimeout = 20000
            setRequestProperty("apikey", anonKey)
            setRequestProperty("Accept", "application/json")
            if (session != null) {
                setRequestProperty("Authorization", "Bearer ${session.accessToken}")
            } else {
                setRequestProperty("Authorization", "Bearer $anonKey")
            }
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (body != null) connection.outputStream.use {
                it.write(body.toString().toByteArray(Charsets.UTF_8))
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.use { input ->
                BufferedReader(InputStreamReader(input, Charsets.UTF_8)).use { it.readText() }
            }.orEmpty()
            if (status !in 200..299) {
                val message = runCatching {
                    val json = JSONObject(response)
                    json.optString("msg").ifBlank { json.optString("message") }
                        .ifBlank { json.optString("error_description") }
                        .ifBlank { json.optString("error") }
                }.getOrDefault("")
                if (response.contains("vault_conflict")) {
                    throw VaultSyncConflictException("الخزنة على جهاز آخر أحدث من النسخة التي تحاول رفعها.")
                }
                throw IllegalStateException(message.ifBlank { "فشل الاتصال بالخادم (HTTP $status)." })
            }
            return response
        } finally {
            connection.disconnect()
        }
    }
}

class VaultSyncConflictException(message: String) : IllegalStateException(message)
