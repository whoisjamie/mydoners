package com.mydoners.kds.core.config

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.mydoners.kds.BuildConfig
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.dataStore by preferencesDataStore(name = "kds_config")
private val DEVICE_API_KEY = stringPreferencesKey("device_api_key")

class MissingDeviceApiKeyException : IllegalStateException(
    "KDS device API key is not configured",
)

interface DeviceApiKeyProvider {
    suspend fun getApiKeyOrNull(): String?

    suspend fun requireApiKey(): String =
        getApiKeyOrNull() ?: throw MissingDeviceApiKeyException()
}

internal fun resolveDeviceApiKey(storedKey: String?, buildKey: String?): String? =
    storedKey?.trim()?.takeIf(String::isNotEmpty)
        ?: buildKey?.trim()?.takeIf(String::isNotEmpty)

/**
 * Holds the single kitchen tablet's device API key (docs/auth-contract.md #2).
 * There is exactly one device, so this is a plain key-value store, not a
 * per-user session — DataStore per CLAUDE.md's storage rules, never
 * SharedPreferences.
 */
class DeviceConfig(private val context: Context) : DeviceApiKeyProvider {

    override suspend fun getApiKeyOrNull(): String? {
        val stored = context.dataStore.data.map { it[DEVICE_API_KEY] }.first()
        return resolveDeviceApiKey(stored, BuildConfig.DEVICE_API_KEY)
    }

    suspend fun setApiKey(key: String) {
        val normalizedKey = key.trim()
        require(normalizedKey.isNotEmpty()) { "KDS device API key cannot be blank" }
        context.dataStore.edit { it[DEVICE_API_KEY] = normalizedKey }
    }
}
