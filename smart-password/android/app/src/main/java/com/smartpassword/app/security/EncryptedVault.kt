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
    val password: String,
    val url: String = ""
)

/**
 * Local encrypted vault.
 * Argon2id derives the master/recovery wrapping keys; AES-256-GCM protects vault data.
 * Only authenticated ciphertext envelopes are written to app-private no-backup storage.
 */
class EncryptedVault(context: Context) {
    private val appContext = context.applicationContext
    private val vaultFile = File(appContext.noBackupFilesDir, "smart-password-vault.json")
    private val recoveryFile = File(appContext.noBackupFilesDir, "smart-password-recovery.json")
    private var sessionKey: ByteArray? = null
    private var activeSalt: ByteArray? = null
    private val random = SecureRandom()

    fun isInitialized(): Boolean = vaultFile.exists() && vaultFile.length() > 0L
    fun hasRecoveryKey(): Boolean = recoveryFile.exists() && recoveryFile.length() > 0L

    @Synchronized
    fun unlockOrCreate(masterPassword: CharArray): List<VaultEntry> {
        require(masterPassword.size >= MIN_MASTER_PASSWORD_LENGTH) {
            "Master password must contain at least 12 characters."
        }
        if (isInitialized()) {
            val envelope = JSONObject(vaultFile.readText(Charsets.UTF_8))
            require(envelope.optInt("version") == FORMAT_VERSION) { "Unsupported vault format." }
            val salt = decode(envelope.getString("salt"))
            require(salt.size == SALT_BYTES) { "Invalid vault salt." }
            val key = deriveKey(masterPassword, salt)
            val nonce = decode(envelope.getString("nonce"))
            val ciphertext = decode(envelope.getString("ciphertext"))
            val plaintext = try {
                require(nonce.size == NONCE_BYTES && ciphertext.size >= TAG_BYTES) { "Invalid vault data." }
                decrypt(key, nonce, ciphertext)
            } catch (e: AEADBadTagException) {
                key.fill(0)
                salt.fill(0)
                throw IllegalArgumentException("Incorrect master password or damaged vault.")
            } finally {
                nonce.fill(0)
                ciphertext.fill(0)
            }
            sessionKey?.fill(0)
            sessionKey = key
            activeSalt?.fill(0)
            activeSalt = salt
            return try {
                decodeEntries(plaintext)
            } finally {
                plaintext.fill(0)
            }
        }

        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val key = deriveKey(masterPassword, salt)
        activeSalt?.fill(0)
        activeSalt = salt.copyOf()
        sessionKey?.fill(0)
        sessionKey = key
        save(emptyList())
        salt.fill(0)
        return emptyList()
    }

    @Synchronized
    fun save(entries: List<VaultEntry>) {
        val key = sessionKey ?: throw IllegalStateException("Vault is locked.")
        val salt = activeSalt ?: throw IllegalStateException("Vault salt is unavailable.")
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
                .put("salt", encode(salt))
                .put("nonce", encode(nonce))
                .put("ciphertext", encode(ciphertext))
            writeAtomicallyTo(vaultFile, envelope.toString().toByteArray(Charsets.UTF_8))
        } finally {
            ciphertext.fill(0)
            nonce.fill(0)
        }
    }


    /** Returns only the encrypted on-disk envelope for cloud synchronization. */
    @Synchronized
    fun exportEncryptedEnvelope(): JSONObject {
        check(isInitialized()) { "Vault has not been created." }
        return JSONObject(vaultFile.readText(Charsets.UTF_8))
    }

    /**
     * Replaces the local snapshot only after the supplied master password authenticates
     * the downloaded envelope and its entries parse successfully.
     */
    @Synchronized
    fun importEncryptedEnvelope(envelope: JSONObject, masterPassword: CharArray): List<VaultEntry> {
        require(envelope.optInt("version") == FORMAT_VERSION &&
            envelope.optString("kdf") == "Argon2id") { "Unsupported encrypted vault format." }
        val salt = decode(envelope.getString("salt"))
        val nonce = decode(envelope.getString("nonce"))
        val ciphertext = decode(envelope.getString("ciphertext"))
        require(salt.size == SALT_BYTES && nonce.size == NONCE_BYTES && ciphertext.size >= TAG_BYTES) {
            "Invalid encrypted vault envelope."
        }
        var key: ByteArray? = null
        var plaintext: ByteArray? = null
        try {
            key = deriveKey(masterPassword, salt)
            plaintext = decrypt(key, nonce, ciphertext)
            val decodedEntries = decodeEntries(plaintext)
            val bytes = envelope.toString().toByteArray(Charsets.UTF_8)
            try {
                writeAtomicallyTo(vaultFile, bytes)
            } finally {
                bytes.fill(0)
            }
            sessionKey?.fill(0)
            sessionKey = key
            key = null
            activeSalt?.fill(0)
            activeSalt = salt.copyOf()
            return decodedEntries
        } finally {
            salt.fill(0)
            nonce.fill(0)
            ciphertext.fill(0)
            key?.fill(0)
            plaintext?.fill(0)
        }
    }

    @Synchronized
    fun copySessionKey(): ByteArray =
        sessionKey?.copyOf() ?: throw IllegalStateException("Vault is locked.")

    /** Activates a key released by Android Keystore after biometric authentication. */
    @Synchronized
    fun unlockWithBiometricKey(unlockedKey: ByteArray): List<VaultEntry> {
        require(unlockedKey.size == KEY_BYTES) { "Invalid biometric key." }
        val envelope = JSONObject(vaultFile.readText(Charsets.UTF_8))
        val salt = decode(envelope.getString("salt"))
        val nonce = decode(envelope.getString("nonce"))
        val ciphertext = decode(envelope.getString("ciphertext"))
        val plaintext = try {
            decrypt(unlockedKey, nonce, ciphertext)
        } catch (e: AEADBadTagException) {
            salt.fill(0)
            throw IllegalArgumentException("Biometric key does not match this vault.")
        } finally {
            nonce.fill(0)
            ciphertext.fill(0)
        }
        sessionKey?.fill(0)
        sessionKey = unlockedKey.copyOf()
        activeSalt?.fill(0)
        activeSalt = salt
        return try {
            decodeEntries(plaintext)
        } finally {
            plaintext.fill(0)
        }
    }

    /** Generates a recovery key. The key is displayed once; only its encrypted wrapper is stored. */
    @Synchronized
    fun createRecoveryKey(): String {
        val currentKey = sessionKey ?: throw IllegalStateException("Unlock the vault first.")
        val raw = ByteArray(32).also(random::nextBytes)
        val recoveryText = Base64.encodeToString(
            raw,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        )
        raw.fill(0)
        val recoveryChars = recoveryText.toCharArray()
        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        val wrappingKey = try {
            deriveKey(recoveryChars, salt)
        } finally {
            recoveryChars.fill('\u0000')
        }
        val wrappedKey = try {
            encryptWithAad(wrappingKey, nonce, currentKey, RECOVERY_AAD)
        } finally {
            wrappingKey.fill(0)
        }
        try {
            val json = JSONObject()
                .put("version", FORMAT_VERSION)
                .put("salt", encode(salt))
                .put("nonce", encode(nonce))
                .put("wrappedKey", encode(wrappedKey))
            writeAtomicallyTo(recoveryFile, json.toString().toByteArray(Charsets.UTF_8))
        } finally {
            salt.fill(0)
            nonce.fill(0)
            wrappedKey.fill(0)
        }
        return recoveryText
    }

    /** Unlocks the vault using its recovery key. */
    @Synchronized
    fun unlockWithRecoveryKey(recoveryKey: CharArray): List<VaultEntry> {
        require(recoveryKey.isNotEmpty()) { "Recovery key is required." }
        require(hasRecoveryKey()) { "No recovery key has been configured." }
        val recovery = JSONObject(recoveryFile.readText(Charsets.UTF_8))
        require(recovery.optInt("version") == FORMAT_VERSION) { "Unsupported recovery format." }
        val recoverySalt = decode(recovery.getString("salt"))
        val recoveryNonce = decode(recovery.getString("nonce"))
        val wrappedKey = decode(recovery.getString("wrappedKey"))
        val wrappingKey = deriveKey(recoveryKey, recoverySalt)
        val restoredKey = try {
            decryptWithAad(wrappingKey, recoveryNonce, wrappedKey, RECOVERY_AAD)
        } catch (e: AEADBadTagException) {
            throw IllegalArgumentException("Recovery key is incorrect.")
        } finally {
            wrappingKey.fill(0)
            recoverySalt.fill(0)
            recoveryNonce.fill(0)
            wrappedKey.fill(0)
        }

        try {
            require(restoredKey.size == KEY_BYTES) { "Invalid recovery data." }
            val envelope = JSONObject(vaultFile.readText(Charsets.UTF_8))
            val vaultSalt = decode(envelope.getString("salt"))
            val vaultNonce = decode(envelope.getString("nonce"))
            val ciphertext = decode(envelope.getString("ciphertext"))
            val plaintext = try {
                decrypt(restoredKey, vaultNonce, ciphertext)
            } catch (e: AEADBadTagException) {
                vaultSalt.fill(0)
                throw IllegalArgumentException("Recovery data does not match this vault.")
            } finally {
                vaultNonce.fill(0)
                ciphertext.fill(0)
            }
            sessionKey?.fill(0)
            sessionKey = restoredKey.copyOf()
            activeSalt?.fill(0)
            activeSalt = vaultSalt
            return try {
                decodeEntries(plaintext)
            } finally {
                plaintext.fill(0)
            }
        } finally {
            restoredKey.fill(0)
        }
    }

    /** Re-encrypts vault contents under a fresh key derived from the new master password. */
    @Synchronized
    fun changeMasterPassword(newMasterPassword: CharArray) {
        require(newMasterPassword.size >= MIN_MASTER_PASSWORD_LENGTH) {
            "Master password must contain at least 12 characters."
        }
        val oldKey = sessionKey ?: throw IllegalStateException("Unlock the vault first.")
        val envelope = JSONObject(vaultFile.readText(Charsets.UTF_8))
        val oldNonce = decode(envelope.getString("nonce"))
        val oldCiphertext = decode(envelope.getString("ciphertext"))
        val plaintext = try {
            decrypt(oldKey, oldNonce, oldCiphertext)
        } finally {
            oldNonce.fill(0)
            oldCiphertext.fill(0)
        }

        val newSalt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val newKey = deriveKey(newMasterPassword, newSalt)
        val newNonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        val newCiphertext = try {
            encrypt(newKey, newNonce, plaintext)
        } catch (e: Exception) {
            newKey.fill(0)
            throw e
        } finally {
            plaintext.fill(0)
        }

        try {
            val updated = JSONObject()
                .put("version", FORMAT_VERSION)
                .put("kdf", "Argon2id")
                .put("salt", encode(newSalt))
                .put("nonce", encode(newNonce))
                .put("ciphertext", encode(newCiphertext))
            writeAtomicallyTo(vaultFile, updated.toString().toByteArray(Charsets.UTF_8))
            sessionKey?.fill(0)
            sessionKey = newKey
            activeSalt?.fill(0)
            activeSalt = newSalt.copyOf()
            // Existing recovery material wraps the previous master-derived key.
            if (recoveryFile.exists()) recoveryFile.delete()
        } catch (e: Exception) {
            newKey.fill(0)
            throw e
        } finally {
            newSalt.fill(0)
            newNonce.fill(0)
            newCiphertext.fill(0)
        }
    }

    @Synchronized
    fun lock() {
        sessionKey?.fill(0)
        sessionKey = null
        activeSalt?.fill(0)
        activeSalt = null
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

    private fun encrypt(key: ByteArray, nonce: ByteArray, plaintext: ByteArray): ByteArray =
        encryptWithAad(key, nonce, plaintext, VAULT_AAD)

    private fun decrypt(key: ByteArray, nonce: ByteArray, ciphertext: ByteArray): ByteArray =
        decryptWithAad(key, nonce, ciphertext, VAULT_AAD)

    private fun encryptWithAad(
        key: ByteArray,
        nonce: ByteArray,
        plaintext: ByteArray,
        aad: ByteArray
    ): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(plaintext)
    }

    private fun decryptWithAad(
        key: ByteArray,
        nonce: ByteArray,
        ciphertext: ByteArray,
        aad: ByteArray
    ): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(ciphertext)
    }

    private fun encodeEntries(entries: List<VaultEntry>): ByteArray {
        validateEntries(entries)
        val array = JSONArray()
        entries.forEach { entry ->
            array.put(
                JSONObject()
                    .put("title", entry.title)
                    .put("username", entry.username)
                    .put("password", entry.password)
                    .put("url", entry.url)
            )
        }
        return array.toString().toByteArray(Charsets.UTF_8)
    }

    private fun decodeEntries(plaintext: ByteArray): List<VaultEntry> {
        val array = JSONArray(String(plaintext, Charsets.UTF_8))
        require(array.length() <= MAX_ENTRIES) { "Too many vault entries." }
        val entries = List(array.length()) { index ->
            val item = array.getJSONObject(index)
            VaultEntry(
                title = item.getString("title"),
                username = item.optString("username"),
                password = item.getString("password"),
                url = item.optString("url")
            )
        }
        validateEntries(entries)
        return entries
    }

    private fun validateEntries(entries: List<VaultEntry>) {
        require(entries.size <= MAX_ENTRIES) { "Too many vault entries." }
        entries.forEach { entry ->
            require(entry.title.length <= MAX_TITLE_LENGTH) { "Vault entry title is too long." }
            require(entry.username.length <= MAX_USERNAME_LENGTH) { "Vault username is too long." }
            require(entry.password.length <= MAX_PASSWORD_LENGTH) { "Vault password is too long." }
            require(entry.url.length <= MAX_URL_LENGTH) { "Vault website URL is too long." }
            if (entry.url.isNotBlank()) {
                val parsed = java.net.URI(entry.url)
                require(parsed.scheme in listOf("https", "http") && !parsed.host.isNullOrBlank() &&
                    parsed.userInfo == null) { "Vault website URL is invalid." }
            }
        }
    }

    private fun writeAtomicallyTo(destination: File, bytes: ByteArray) {
        val temporary = File(destination.parentFile, destination.name + ".tmp")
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
        private const val MAX_ENTRIES = 1000
        private const val MAX_TITLE_LENGTH = 80
        private const val MAX_URL_LENGTH = 2048
        private const val MAX_USERNAME_LENGTH = 254
        private const val MAX_PASSWORD_LENGTH = 1024
        private const val ARGON2_MEMORY_KIB = 65536
        private const val ARGON2_ITERATIONS = 3
        private const val ARGON2_PARALLELISM = 1
        private val VAULT_AAD = "SmartPasswordVault|v1".toByteArray(Charsets.UTF_8)
        private val RECOVERY_AAD = "SmartPasswordRecovery|v1".toByteArray(Charsets.UTF_8)
    }
}
