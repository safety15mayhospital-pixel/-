package com.smartpassword.app.security

import android.content.Context
import android.util.Base64
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

data class VaultEntry(
    val title: String,
    val username: String,
    val password: String
)

/**
 * Local encrypted vault.
 *
 * Password-derived key: Argon2id (64 MiB, 3 iterations, parallelism 1).
 * Record encryption: AES-256-GCM with a fresh 96-bit nonce on every save.
 * Only the authenticated ciphertext envelope is written to app-private storage.
 */
class EncryptedVault(context: Context) {
    private val vaultFile = File(context.applicationContext.noBackupFilesDir, "smart-password-vault.json")
    private val recoveryFile = File(context.applicationContext.noBackupFilesDir, "smart-password-recovery.json")
    private var sessionKey: ByteArray? = null
    private var activeSalt: ByteArray? = null
    private val random = SecureRandom()

    fun isInitialized(): Boolean = vaultFile.exists() && vaultFile.length() > 0L

    @Synchronized
    fun unlockOrCreate(masterPassword: CharArray): List<VaultEntry> {
        require(masterPassword.size >= MIN_MASTER_PASSWORD_LENGTH) {
            "Master password must contain at least 12 characters."
        }
        val salt: ByteArray
        val key: ByteArray
        if (isInitialized()) {
            val envelope = JSONObject(vaultFile.readText(Charsets.UTF_8))
            require(envelope.optInt("version") == FORMAT_VERSION) { "Unsupported vault format." }
            salt = decode(envelope.getString("salt"))
            require(salt.size == SALT_BYTES) { "Invalid vault salt." }
            key = deriveKey(masterPassword, salt)
            activeSalt?.fill(0)
            activeSalt = salt.copyOf()
            val nonce = decode(envelope.getString("nonce"))
            val ciphertext = decode(envelope.getString("ciphertext"))
            require(nonce.size == NONCE_BYTES && ciphertext.size >= TAG_BYTES) { "Invalid vault data." }
            val plaintext = try {
                decrypt(key, nonce, ciphertext)
            } catch (e: AEADBadTagException) {
                key.fill(0)
                throw IllegalArgumentException("Incorrect master password or damaged vault.")
            }
            sessionKey?.fill(0)
            sessionKey = key
            return try {
                decodeEntries(plaintext)
            } finally {
                plaintext.fill(0)
            }
        }

        salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        key = deriveKey(masterPassword, salt)
        activeSalt?.fill(0)
        activeSalt = salt.copyOf()
        sessionKey?.fill(0)
        sessionKey = key
        save(emptyList())
        return emptyList()
    }

    @Synchronized
    fun save(entries: List<VaultEntry>) {
        val key = sessionKey ?: throw IllegalStateException("Vault is locked.")
        val plaintext = encodeEntries(entries)
        val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        val ciphertext = try {
            encrypt(key, nonce, plaintext)
        } finally {
            plaintext.fill(0)
        }
        try {
            val envelope = JSONObject()
                .put("version", FORMAT_VERSION)
                .put("kdf", "Argon2id")
                .put("salt", encode(activeSalt ?: throw IllegalStateException("Vault salt is unavailable.")))
                .put("nonce", encode(nonce))
                .put("ciphertext", encode(ciphertext))
            writeAtomically(envelope.toString().toByteArray(Charsets.UTF_8))
        } finally {
            ciphertext.fill(0)
            nonce.fill(0)
        }
    }

    @Synchronized
    fun lock() {
        sessionKey?.fill(0)
        sessionKey = null
    }

    private fun deriveKey(password: CharArray, salt: ByteArray): ByteArray {
        val encodedPassword = StandardCharsets.UTF_8.encode(java.nio.CharBuffer.wrap(password))
        val passwordBytes = ByteArray(encodedPassword.remaining()).also { encodedPassword.get(it) }
        val output = ByteArray(KEY_BYTES)
        try {
            val parameters = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
                .withVersion(Argon2Parameters.ARGON2_VERSION_13)
                .withSalt(salt)
                .withIterations(ARGON2_ITERATIONS)
                .withMemoryAsKB(ARGON2_MEMORY_KIB)
                .withParallelism(ARGON2_PARALLELISM)
                .build()
            Argon2BytesGenerator().apply { init(parameters) }.generateBytes(passwordBytes, output)
            return output
        } catch (e: Exception) {
            output.fill(0)
            throw e
        } finally {
            passwordBytes.fill(0)
            if (encodedPassword.hasArray()) encodedPassword.array().fill(0)
        }
    }

    private fun encryptWithAad(key: ByteArray, nonce: ByteArray, plaintext: ByteArray, aad: ByteArray): ByteArray {\n        val cipher = Cipher.getInstance("AES/GCM/NoPadding")\n        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))\n        cipher.updateAAD(aad)\n        return cipher.doFinal(plaintext)\n    }\n\n    private fun decryptWithAad(key: ByteArray, nonce: ByteArray, ciphertext: ByteArray, aad: ByteArray): ByteArray {\n        val cipher = Cipher.getInstance("AES/GCM/NoPadding")\n        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))\n        cipher.updateAAD(aad)\n        return cipher.doFinal(ciphertext)\n    }\n\n    private fun encrypt(key: ByteArray, nonce: ByteArray, plaintext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(AAD)
        return cipher.doFinal(plaintext)
    }

    private fun decrypt(key: ByteArray, nonce: ByteArray, ciphertext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(AAD)
        return cipher.doFinal(ciphertext)
    }

    private fun encodeEntries(entries: List<VaultEntry>): ByteArray {
        val array = JSONArray()
        entries.forEach { entry ->
            array.put(JSONObject()
                .put("title", entry.title)
                .put("username", entry.username)
                .put("password", entry.password))
        }
        return array.toString().toByteArray(Charsets.UTF_8)
    }

    private fun decodeEntries(plaintext: ByteArray): List<VaultEntry> {
        val array = JSONArray(String(plaintext, Charsets.UTF_8))
        return List(array.length()) { index ->
            val item = array.getJSONObject(index)
            VaultEntry(
                title = item.getString("title"),
                username = item.optString("username"),
                password = item.getString("password")
            )
        }
    }

    private fun writeAtomically(bytes: ByteArray) {
        val temporary = File(vaultFile.parentFile, vaultFile.name + ".tmp")
        temporary.writeBytes(bytes)
        try {
            java.nio.file.Files.move(
                temporary.toPath(),
                destination.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                java.nio.file.StandardCopyOption.ATOMIC_MOVE
            )
        } catch (e: java.nio.file.AtomicMoveNotSupportedException) {
            java.nio.file.Files.move(
                temporary.toPath(),
                destination.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING
            )
        } finally {
            if (temporary.exists()) temporary.delete()
        }
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
    private fun decode(value: String): ByteArray = Base64.decode(value, Base64.NO_WRAP)

    companion object {
        private const val FORMAT_VERSION = 1
        private const val MIN_MASTER_PASSWORD_LENGTH = 12
        private const val KEY_BYTES = 32
        private const val SALT_BYTES = 16
        private const val NONCE_BYTES = 12
        private const val TAG_BYTES = 16
        private const val ARGON2_MEMORY_KIB = 65536
        private const val ARGON2_ITERATIONS = 3
        private const val ARGON2_PARALLELISM = 1
        private val AAD = "SmartPasswordVault|v1".toByteArray(Charsets.UTF_8)\n        private val RECOVERY_AAD = "SmartPasswordRecovery|v1".toByteArray(Charsets.UTF_8)
    }
}
