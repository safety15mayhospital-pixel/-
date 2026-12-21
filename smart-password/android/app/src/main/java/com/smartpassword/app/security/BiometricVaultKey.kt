package com.smartpassword.app.security

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class PendingBiometricUnlock(
    val cipher: Cipher,
    val wrappedKey: ByteArray
)

/**
 * Wraps the in-memory vault key with an Android Keystore AES key.
 * The Keystore key requires strong biometric authentication for every operation.
 */
class BiometricVaultKey(context: Context) {
    private val file = File(context.applicationContext.noBackupFilesDir, "smart-password-biometric.json")

    fun isEnabled(): Boolean = file.exists() && file.length() > 0L

    fun prepareEncryptionCipher(): Cipher {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        cipher.updateAAD(AAD)
        return cipher
    }

    fun saveWrappedKey(authenticatedCipher: Cipher, vaultKey: ByteArray) {
        val encrypted = authenticatedCipher.doFinal(vaultKey)
        val json = JSONObject()
            .put("version", FORMAT_VERSION)
            .put("iv", encode(authenticatedCipher.iv))
            .put("wrappedKey", encode(encrypted))
        try {
            writeAtomically(json.toString().toByteArray(Charsets.UTF_8))
        } finally {
            encrypted.fill(0)
        }
    }

    fun prepareDecryption(): PendingBiometricUnlock {
        val json = JSONObject(file.readText(Charsets.UTF_8))
        require(json.optInt("version") == FORMAT_VERSION) { "Unsupported biometric key format." }
        val iv = decode(json.getString("iv"))
        val wrapped = decode(json.getString("wrappedKey"))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        cipher.updateAAD(AAD)
        iv.fill(0)
        return PendingBiometricUnlock(cipher, wrapped)
    }

    fun unwrapKey(authenticatedCipher: Cipher, wrappedKey: ByteArray): ByteArray =
        authenticatedCipher.doFinal(wrappedKey)

    fun disable() {
        if (file.exists()) file.delete()
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (keyStore.containsAlias(KEY_ALIAS)) {
            keyStore.deleteEntry(KEY_ALIAS)
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val builder = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(
                0,
                KeyProperties.AUTH_BIOMETRIC_STRONG
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setUserAuthenticationValidityDurationSeconds(-1)
        }

        generator.init(builder.build())
        return generator.generateKey()
    }

    private fun writeAtomically(bytes: ByteArray) {
        val temporary = File(file.parentFile, file.name + ".tmp")
        temporary.writeBytes(bytes)
        try {
            java.nio.file.Files.move(
                temporary.toPath(),
                file.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                java.nio.file.StandardCopyOption.ATOMIC_MOVE
            )
        } catch (e: java.nio.file.AtomicMoveNotSupportedException) {
            java.nio.file.Files.move(
                temporary.toPath(),
                file.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING
            )
        } finally {
            if (temporary.exists()) temporary.delete()
        }
    }

    private fun encode(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(value: String): ByteArray = Base64.decode(value, Base64.NO_WRAP)

    companion object {
        private const val KEY_ALIAS = "SmartPasswordBiometricKeyV1"
        private const val FORMAT_VERSION = 1
        private val AAD = "SmartPasswordBiometric|v1".toByteArray(Charsets.UTF_8)
    }
}
