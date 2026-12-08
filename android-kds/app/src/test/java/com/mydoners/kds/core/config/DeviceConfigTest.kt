package com.mydoners.kds.core.config

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class DeviceConfigTest {

    @Test
    fun `stored key is trimmed and takes precedence over build key`() {
        assertEquals(
            "stored-key",
            resolveDeviceApiKey(storedKey = "  stored-key  ", buildKey = "build-key"),
        )
    }

    @Test
    fun `blank stored key falls back to trimmed build key`() {
        assertEquals(
            "build-key",
            resolveDeviceApiKey(storedKey = "   ", buildKey = "  build-key  "),
        )
    }

    @Test
    fun `blank stored and build keys resolve to missing configuration`() {
        assertNull(resolveDeviceApiKey(storedKey = " ", buildKey = ""))
    }

    @Test
    fun `provider fails with explicit exception when key is missing`() {
        val provider = object : DeviceApiKeyProvider {
            override suspend fun getApiKeyOrNull(): String? = null
        }

        assertThrows(MissingDeviceApiKeyException::class.java) {
            runBlocking { provider.requireApiKey() }
        }
    }
}
