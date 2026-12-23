package com.frangonf.shitty

import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

/** No plaintext files or exportable wrapping keys. Each crypto operation requires device auth. */
class DeviceKeyVault(private val context: Context, private val purpose: Purpose = Purpose.SSH) {
    // Separate storage and wrapping keys so NetBird can never be listed,
    // migrated to saved servers or unlocked as an SSH key.
    enum class Purpose(val folder: String, val prefix: String) {
        SSH("ssh-keys", "shitty.ssh."),
        NETBIRD("netbird", "shitty.netbird."),
    }

    private val directory get() = File(context.noBackupFilesDir, purpose.folder)
    private fun alias(id: String) = purpose.prefix + id
    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun available(): Boolean = Build.VERSION.SDK_INT >= 30 &&
        context.getSystemService(KeyguardManager::class.java).isDeviceSecure &&
        context.getSystemService(BiometricManager::class.java).canAuthenticate(
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        ) == BiometricManager.BIOMETRIC_SUCCESS

    fun list(): List<JSONObject> = directory.listFiles { file -> file.extension == "json" && validId(file.nameWithoutExtension) }
        ?.sortedBy { it.name }?.map { file ->
            try {
                check(file.length() <= 2 * 1024 * 1024)
                val record = JSONObject(AtomicFile(file).openRead().bufferedReader().use { it.readText() })
                require(record.getInt("version") == 1 && record.getString("id") == file.nameWithoutExtension)
                require(record.getString("name").toByteArray().size <= 100 && record.getString("fingerprint").length <= 100)
                metadata(record)
            } catch (_: Exception) {
                // Keep a corrupt record addressable for deletion without decrypting or replacing it.
                JSONObject().put("id", file.nameWithoutExtension)
                    .put("name", "Unreadable key — delete and re-import").put("fingerprint", "")
            }
        } ?: emptyList()

    private fun validId(id: String) = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").matches(id)

    private fun file(id: String): File {
        require(validId(id))
        return File(directory, "$id.json")
    }

    fun delete(id: String) {
        val target = file(id)
        // Deleting the wrapping key first makes any ciphertext left by an I/O failure useless.
        keyStore().deleteEntry(alias(id))
        AtomicFile(target).delete()
        check(!target.exists()) { "Could not delete saved key." }
    }

    fun beginLoad(id: String): PendingLoad {
        val target = file(id)
        check(available()) { "Saved keys require Android 11+ and a secure screen lock." }
        check(target.length() <= 2 * 1024 * 1024)
        val record = JSONObject(AtomicFile(target).openRead().bufferedReader().use { it.readText() })
        require(record.getInt("version") == 1 && record.getString("id") == id)
        val key = keyStore().getKey(alias(id), null)
            ?: error("Saved key is unavailable. Delete and import it again.")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(record.getString("iv"), Base64.NO_WRAP)))
        return PendingLoad(
            cipher,
            record.getString("name"),
            record.getString("fingerprint"),
            Base64.decode(record.getString("ciphertext"), Base64.NO_WRAP),
            metadata(record).toString().toByteArray(Charsets.UTF_8),
        )
    }

    class PendingLoad(
        val cipher: Cipher,
        val name: String,
        val fingerprint: String,
        private val ciphertext: ByteArray,
        private val metadata: ByteArray,
    ) {
        /** Returns the plaintext key bytes; the caller owns them and must zero them. */
        fun finish(): ByteArray {
            cipher.updateAAD(metadata)
            return cipher.doFinal(ciphertext)
        }
    }

    private fun metadata(record: JSONObject) = JSONObject()
        .put("id", record.getString("id"))
        .put("name", record.getString("name"))
        .put("fingerprint", record.getString("fingerprint"))

    fun beginSave(name: String, privateKey: String, fingerprint: String): PendingSave {
        if (Build.VERSION.SDK_INT < 30) error("Saved keys require Android 11+.")
        check(available()) { "Saved keys require Android 11+ and a secure screen lock." }
        require(name.isNotBlank() && name.toByteArray().size <= 100 && name.none { it.isISOControl() })
        require(privateKey.isNotEmpty() && privateKey.toByteArray().size <= 1024 * 1024)
        require(fingerprint.length <= 100)
        if (purpose == Purpose.NETBIRD) check(list().isEmpty())
        else check(list().size < 20) { "Delete a saved key before adding another (limit 20)." }
        val id = UUID.randomUUID().toString()
        val alias = alias(id)
        try {
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            generator.init(KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
                .build())
            val key = generator.generateKey()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val record = JSONObject().put("version", 1).put("id", id)
                .put("name", name).put("fingerprint", fingerprint)
            return PendingSave(id, cipher, record, privateKey.toByteArray(Charsets.UTF_8))
        } catch (error: Exception) {
            keyStore().deleteEntry(alias)
            throw error
        }
    }

    inner class PendingSave(
        val id: String,
        val cipher: Cipher,
        private val record: JSONObject,
        private val plaintext: ByteArray,
    ) : AutoCloseable {
        private var saved = false
        fun finish(): JSONObject {
            check(!saved)
            // Even AAD updates must happen after CryptoObject authentication: Keystore
            // can cache an authentication failure if updateAAD runs before the prompt.
            cipher.updateAAD(metadata(record).toString().toByteArray(Charsets.UTF_8))
            val encrypted = cipher.doFinal(plaintext)
            record.put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
            check(directory.isDirectory || directory.mkdirs())
            val file = AtomicFile(File(directory, "$id.json"))
            val stream = file.startWrite()
            try {
                stream.write(record.toString().toByteArray(Charsets.UTF_8))
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
            saved = true
            return metadata(record)
        }
        override fun close() {
            plaintext.fill(0)
            if (!saved) keyStore().deleteEntry(alias(id))
        }
    }
}
