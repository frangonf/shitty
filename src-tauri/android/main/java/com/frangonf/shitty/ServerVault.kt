package com.frangonf.shitty

import android.app.KeyguardManager
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The Android Keystore authorizes unwrap. Only the data key survives between vault operations. */
internal class ServerVault(private val context: Context, private val deviceKeys: DeviceKeyVault) {
    private companion object {
        const val ALIAS = "shitty.ssh.server-vault.v1"
        const val FORMAT = 1
        const val MAX_FILE = 24 * 1024 * 1024
        const val MAX_KEYS = 20
        const val MAX_PROFILES = 100
        const val IV_BYTES = 12
        const val WRAPPED_KEY_BYTES = 48
        const val TAG_BYTES = 16
        val WRAP_CONTEXT = "shitty server vault v1 data key".toByteArray()
        val DATA_CONTEXT = "shitty server vault v1 records".toByteArray()
    }

    private val file = AtomicFile(File(context.noBackupFilesDir, "ssh-server-vault"))
    private val keys get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val keyguard get() = context.getSystemService(KeyguardManager::class.java)
    private var dataKey: ByteArray? = null
    private var unlockId: String? = null

    fun exists(): Boolean = file.baseFile.exists() || File(file.baseFile.path + ".bak").exists()

    fun unlocked(): Boolean {
        if (keyguard.isDeviceLocked || !keyguard.isDeviceSecure) lock()
        return dataKey != null
    }

    fun lock() {
        dataKey?.fill(0)
        dataKey = null
        unlockId = null
    }

    fun reset() {
        check(!unlocked())
        keys.deleteEntry(ALIAS)
        file.delete()
        check(!exists())
    }

    fun token(): String {
        check(unlocked())
        return checkNotNull(unlockId)
    }

    private data class Envelope(
        val wrapIv: ByteArray,
        val wrapped: ByteArray,
        val iv: ByteArray,
        val ciphertext: ByteArray,
    )

    private fun readEnvelope(): Envelope = file.openRead().use { stream ->
        val size = stream.channel.size()
        val headerBytes = Int.SIZE_BYTES + IV_BYTES + WRAPPED_KEY_BYTES + IV_BYTES
        require(size in (headerBytes + TAG_BYTES).toLong()..MAX_FILE.toLong())
        DataInputStream(stream).use { data ->
            require(data.readInt() == FORMAT)
            Envelope(
                ByteArray(IV_BYTES).also { data.readFully(it) },
                ByteArray(WRAPPED_KEY_BYTES).also { data.readFully(it) },
                ByteArray(IV_BYTES).also { data.readFully(it) },
                ByteArray(size.toInt() - headerBytes).also { data.readFully(it) },
            )
        }
    }

    private fun decrypt(envelope: Envelope, key: ByteArray): JSONObject {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, envelope.iv))
        cipher.updateAAD(DATA_CONTEXT)
        val plaintext = cipher.doFinal(envelope.ciphertext)
        try {
            val payload = JSONObject(plaintext.toString(Charsets.UTF_8))
            require(payload.getJSONArray("profiles").length() <= MAX_PROFILES)
            require(payload.getJSONArray("keys").length() <= MAX_KEYS)
            return payload
        } finally {
            plaintext.fill(0)
        }
    }

    private fun write(wrapIv: ByteArray, wrapped: ByteArray, payload: JSONObject, key: ByteArray) {
        require(wrapIv.size == IV_BYTES && wrapped.size == WRAPPED_KEY_BYTES)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
        cipher.updateAAD(DATA_CONTEXT)
        require(cipher.iv.size == IV_BYTES)
        val plaintext = payload.toString().toByteArray(Charsets.UTF_8)
        val ciphertext = try {
            require(plaintext.size <= MAX_FILE - Int.SIZE_BYTES - 2 * IV_BYTES - WRAPPED_KEY_BYTES - TAG_BYTES)
            cipher.doFinal(plaintext)
        } finally {
            plaintext.fill(0)
        }
        val stream = file.startWrite()
        try {
            DataOutputStream(stream).apply {
                writeInt(FORMAT)
                write(wrapIv)
                write(wrapped)
                write(cipher.iv)
                write(ciphertext)
                flush()
            }
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    class PendingUnlock(val cipher: Cipher, val finish: () -> Unit)

    fun beginUnlock(): PendingUnlock {
        check(deviceKeys.available())
        check(!keyguard.isDeviceLocked)
        check(!unlocked())
        val stored = if (exists()) readEnvelope() else null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        if (stored == null) {
            // A cancelled first unlock can leave an unused alias. It protects no file.
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            generator.init(KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
                .build())
            cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey())
        } else {
            val wrappingKey = keys.getKey(ALIAS, null) ?: error("The vault wrapping key is unavailable.")
            cipher.init(Cipher.DECRYPT_MODE, wrappingKey, GCMParameterSpec(128, stored.wrapIv))
        }
        return PendingUnlock(cipher) {
            check(!keyguard.isDeviceLocked && keyguard.isDeviceSecure)
            cipher.updateAAD(WRAP_CONTEXT)
            val unwrapped = if (stored == null) ByteArray(32).also { SecureRandom().nextBytes(it) }
                else cipher.doFinal(stored.wrapped)
            try {
                require(unwrapped.size == 32)
                if (stored == null) {
                    val initial = JSONObject().put("keys", JSONArray()).put("profiles", JSONArray())
                    write(cipher.iv, cipher.doFinal(unwrapped), initial, unwrapped)
                } else {
                    decrypt(stored, unwrapped)
                }
                lock()
                dataKey = unwrapped.copyOf()
                unlockId = UUID.randomUUID().toString()
            } finally {
                unwrapped.fill(0)
            }
        }
    }

    private fun read(): JSONObject {
        check(unlocked())
        return decrypt(readEnvelope(), checkNotNull(dataKey))
    }

    private fun update(change: (JSONObject) -> Unit) {
        check(unlocked())
        val key = checkNotNull(dataKey)
        val envelope = readEnvelope()
        val payload = decrypt(envelope, key)
        change(payload)
        write(envelope.wrapIv, envelope.wrapped, payload, key)
    }

    private fun records(payload: JSONObject, type: String): List<JSONObject> =
        payload.getJSONArray(type).let { records -> List(records.length()) { records.getJSONObject(it) } }

    private fun find(records: List<JSONObject>, id: String): JSONObject? =
        records.find { it.getString("id") == id }

    private fun keyMetadata(key: JSONObject) = JSONObject()
        .put("id", key.getString("id"))
        .put("name", key.getString("name"))
        .put("fingerprint", key.getString("fingerprint"))
        .put("publicKey", key.opt("publicKey"))
        .put("needsPassphrase", key.getBoolean("needsPassphrase"))

    fun keyInfo(): List<JSONObject> = if (unlocked()) records(read(), "keys").map(::keyMetadata) else emptyList()

    fun key(id: String): JSONObject? =
        if (unlocked()) find(records(read(), "keys"), id) else null

    fun saveKey(key: JSONObject, id: String = UUID.randomUUID().toString()): JSONObject {
        val record = JSONObject()
            .put("id", id)
            .put("name", key.getString("name"))
            .put("fingerprint", key.getString("fingerprint"))
            .put("privateKey", key.getString("privateKey"))
            .put("publicKey", key.opt("publicKey"))
            .put("needsPassphrase", key.getBoolean("needsPassphrase"))
        update { payload ->
            val list = records(payload, "keys")
            check(list.size < MAX_KEYS && find(list, id) == null)
            payload.put("keys", JSONArray(list + record))
        }
        return keyMetadata(record)
    }

    fun renameKey(id: String, name: String) {
        update { payload ->
            val list = records(payload, "keys")
            check(list.none { it.getString("id") != id && it.getString("name").equals(name, true) })
            checkNotNull(find(list, id)).put("name", name)
        }
    }

    fun deleteKey(id: String): Boolean {
        if (!unlocked() || key(id) == null) return false
        update { payload ->
            check(records(payload, "profiles").none { it.getJSONObject("authentication").optString("keyId") == id })
            val remaining = records(payload, "keys").filterNot { it.getString("id") == id }
            payload.put("keys", JSONArray(remaining))
        }
        return true
    }

    fun status(): JSONObject {
        val open = unlocked()
        val payload = if (open) read() else null
        val keys = payload?.let { records(it, "keys") }.orEmpty()
        val profiles = payload?.let { records(it, "profiles") }.orEmpty().map { profile ->
            val auth = profile.getJSONObject("authentication")
            val method = auth.getString("type")
            val metadata = JSONObject().put("type", method).put("saved", auth.has("secret"))
            if (method == "key") {
                val keyId = auth.getString("keyId")
                val key = checkNotNull(find(keys, keyId))
                metadata.put("keyId", keyId).put("needsPassphrase", key.getBoolean("needsPassphrase"))
            }
            destinationFields(profile)
                .put("id", profile.getString("id"))
                .put("name", profile.getString("name"))
                .put("authentication", metadata)
        }
        val keyIds = keys.map { it.getString("id") }.toSet()
        val legacy = if (open) deviceKeys.list().filterNot { it.getString("id") in keyIds }
            .map { it.put("needsPassphrase", JSONObject.NULL) } else emptyList()
        return JSONObject().put("available", deviceKeys.available()).put("exists", exists())
            .put("unlocked", open).put("profiles", JSONArray(profiles))
            .put("keys", JSONArray(keys.map(::keyMetadata) + legacy))
    }

    private fun destinationFields(profile: JSONObject) = JSONObject()
        .put("host", profile.getString("host"))
        .put("port", profile.getInt("port"))
        .put("username", profile.getString("username"))

    fun destination(id: String): JSONObject {
        val profile = checkNotNull(find(records(read(), "profiles"), id))
        return destinationFields(profile).put("revision", profile.getString("revision")).put("unlockId", token())
    }

    fun credential(id: String, revision: String, unlock: String): JSONObject {
        check(token() == unlock)
        val payload = read()
        val profile = checkNotNull(find(records(payload, "profiles"), id))
        check(profile.getString("revision") == revision)
        val auth = profile.getJSONObject("authentication")
        val result = JSONObject()
        if (auth.has("secret")) result.put("secret", auth.getString("secret"))
        if (auth.getString("type") == "key") {
            val key = checkNotNull(find(records(payload, "keys"), auth.getString("keyId")))
            result.put("privateKey", key.getString("privateKey"))
        }
        return result
    }

    fun saveProfile(request: JSONObject) {
        update { payload ->
            val all = records(payload, "profiles")
            val id = if (request.isNull("id")) UUID.randomUUID().toString() else request.getString("id")
            val previous = find(all, id)
            if (request.isNull("id")) check(all.size < MAX_PROFILES) else check(previous != null)
            val auth = request.getJSONObject("authentication")
            val method = auth.getString("type")
            val credential = JSONObject().put("type", method)
            val destination = destinationFields(request)
            when (method) {
                "key" -> {
                    val keyId = auth.getString("keyId")
                    check(find(records(payload, "keys"), keyId) != null)
                    credential.put("keyId", keyId)
                }
                "password" -> Unit
                else -> error("Unknown credential type.")
            }
            if (auth.getBoolean("remember")) {
                credential.put("secret", auth.getString("secret"))
            } else if (auth.getBoolean("keep")) {
                val old = checkNotNull(previous)
                val oldAuth = old.getJSONObject("authentication")
                check(destinationFields(old).toString() == destination.toString())
                check(oldAuth.getString("type") == method && oldAuth.optString("keyId") == credential.optString("keyId"))
                credential.put("secret", oldAuth.getString("secret"))
            }
            val row = destination.put("id", id).put("name", request.getString("name"))
                .put("revision", UUID.randomUUID().toString()).put("authentication", credential)
            val updated = if (previous == null) all + row else all.map { if (it === previous) row else it }
            payload.put("profiles", JSONArray(updated))
        }
    }

    fun deleteProfile(id: String) = update { payload ->
        payload.put("profiles", JSONArray(records(payload, "profiles").filterNot { it.getString("id") == id }))
    }
}
