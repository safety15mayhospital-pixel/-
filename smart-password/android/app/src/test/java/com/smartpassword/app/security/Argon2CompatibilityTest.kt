package com.smartpassword.app.security

import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import org.junit.Assert.assertEquals
import org.junit.Test

class Argon2CompatibilityTest {
    @Test
    fun sharedArgon2idV13VectorMatchesBrowserImplementation() {
        val password = "SmartPassword shared vector".toByteArray(Charsets.UTF_8)
        val salt = ByteArray(16) { it.toByte() }
        val output = ByteArray(32)
        val parameters = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withSalt(salt)
            .withIterations(3)
            .withMemoryAsKB(65536)
            .withParallelism(1)
            .build()

        Argon2BytesGenerator().apply { init(parameters) }.generateBytes(password, output)

        val actual = output.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
        assertEquals(
            "fb69c9fa00139c782effb3dae77b8640c95ade72d3bba65f4e902fd3cac8933a",
            actual
        )
        password.fill(0)
        salt.fill(0)
        output.fill(0)
    }
}
