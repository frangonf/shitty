package com.frangonf.shitty

import android.app.Activity
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject
import javax.crypto.Cipher

@TauriPlugin
class KeyStorePlugin(private val activity: Activity) : Plugin(activity) {
    private val vault = DeviceKeyVault(activity)
    private val servers = ServerVault(activity, vault)
    private val netbird = DeviceKeyVault(activity, DeviceKeyVault.Purpose.NETBIRD)
    private var cancelPending: (() -> Unit)? = null

    // Keys unlocked with device authentication during this app run. The plugin
    // lives exactly as long as the Tauri activity, so closing shitty (or the OS
    // killing it) drops and zeroes this cache. Only touched on the UI thread.
    private val unlocked = HashMap<String, ByteArray>()
    private val screenLock = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_OFF) lockAll(notify = true)
        }
    }

    init {
        ContextCompat.registerReceiver(activity, screenLock, IntentFilter(Intent.ACTION_SCREEN_OFF),
            ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    private fun lockAll(notify: Boolean) {
        cancelPending?.invoke()
        forgetAll()
        servers.lock()
        if (notify) (activity as? MainActivity)?.reportServerVaultLocked()
    }

    private fun forget(id: String) {
        unlocked.remove(id)?.fill(0)
    }

    private fun forgetAll() {
        unlocked.values.forEach { it.fill(0) }
        unlocked.clear()
    }

    @Command
    fun list(invoke: Invoke) = guarded(invoke) {
        val migrated = servers.keyInfo()
        invoke.resolve(JSObject().put("available", vault.available())
            .put("keys", JSONArray((migrated + vault.list()).distinctBy { it.getString("id") })) as JSObject)
    }

    @Command
    fun save(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val args = invoke.getArgs()
        if (servers.unlocked()) {
            reply(invoke, servers.saveKey(args))
            return@guarded
        }
        val pending = vault.beginSave(args.getString("name"), args.getString("privateKey"), args.getString("fingerprint"))
        authenticate(invoke, "Save SSH key", null, pending.cipher, { pending.close() }) {
            invoke.resolve(JSObject(pending.finish().toString()))
        }
    }

    @Command
    fun unlock(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        check(!activity.getSystemService(KeyguardManager::class.java).isDeviceLocked && vault.available())
        val args = invoke.getArgs()
        val id = args.getString("id")
        servers.key(id)?.let { key ->
            reply(invoke, JSONObject().put("privateKey", key.getString("privateKey")))
            return@guarded
        }
        // Responses go directly to Rust's session connection, never to a frontend read API.
        unlocked[id]?.let { cached ->
            invoke.resolve(JSObject().put("privateKey", cached.toString(Charsets.UTF_8)) as JSObject)
            return@guarded
        }
        val pending = vault.beginLoad(id)
        val destination = promptText(args.optString("destination", ""), 120)
        authenticate(
            invoke,
            "Use SSH key “${promptText(pending.name, 40)}”",
            if (destination.isEmpty()) null else "Connect to $destination",
            pending.cipher,
            {},
        ) {
            val plaintext = pending.finish()
            forget(id)
            unlocked[id] = plaintext
            invoke.resolve(JSObject().put("privateKey", plaintext.toString(Charsets.UTF_8)) as JSObject)
        }
    }

    @Command
    fun delete(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val id = invoke.getArgs().getString("id")
        forget(id)
        if (!servers.deleteKey(id)) vault.delete(id)
        invoke.resolve()
    }

    @Command
    fun sharePublicKey(invoke: Invoke) = guarded(invoke) {
        val key = checkNotNull(servers.key(invoke.getArgs().getString("id")))
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, key.getString("publicKey"))
        }
        activity.startActivity(Intent.createChooser(send, "Share public key"))
        invoke.resolve()
    }

    @Command
    fun keyGrant(invoke: Invoke) = guarded(invoke) {
        reply(invoke, JSONObject().put("token", servers.token()))
    }

    @Command
    fun generateKey(invoke: Invoke) = guarded(invoke) {
        val args = invoke.getArgs()
        check(servers.token() == args.getJSONObject("grant").getString("token"))
        val key = args.getJSONObject("key")
        check(servers.keyInfo().none { it.getString("name").equals(key.getString("name"), true) })
        servers.saveKey(key)
        reply(invoke, servers.status())
    }

    @Command
    fun renameKey(invoke: Invoke) = guarded(invoke) {
        val args = invoke.getArgs()
        servers.renameKey(args.getString("id"), args.getString("name"))
        reply(invoke, servers.status())
    }

    @Command
    fun netbirdStatus(invoke: Invoke) = guarded(invoke) {
        reply(invoke, JSONObject().put("available", netbird.available())
            .put("saved", netbird.list().isNotEmpty()))
    }

    @Command
    fun netbirdSave(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val identity = invoke.getArgs().getString("identity")
        require(identity.length in 1..8192)
        val pending = netbird.beginSave("NetBird", identity, "")
        authenticate(invoke, "Remember NetBird on this device", null, pending.cipher, { pending.close() }) {
            pending.finish()
            invoke.resolve()
        }
    }

    @Command
    fun netbirdUnlock(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        check(!activity.getSystemService(KeyguardManager::class.java).isDeviceLocked)
        val pending = netbird.beginLoad(netbird.list().single().getString("id"))
        authenticate(invoke, "Reconnect to NetBird", null, pending.cipher, {}) {
            val identity = pending.finish()
            try {
                // Return only to the native Rust caller. Never cache unlocked NetBird credentials.
                reply(invoke, JSONObject().put("identity", identity.toString(Charsets.UTF_8)))
            } finally {
                identity.fill(0)
            }
        }
    }

    @Command
    fun netbirdForget(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        check(!activity.getSystemService(KeyguardManager::class.java).isDeviceLocked)
        netbird.list().forEach { netbird.delete(it.getString("id")) }
        invoke.resolve()
    }

    @Command
    fun serverStatus(invoke: Invoke) = guarded(invoke) {
        reply(invoke, servers.status())
    }

    @Command
    fun serverUnlock(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        if (servers.unlocked()) {
            reply(invoke, servers.status())
            return@guarded
        }
        val pending = servers.beginUnlock()
        authenticate(invoke, "Unlock saved servers", null, pending.cipher, {}) {
            pending.finish()
            retireMigratedKeys()
            reply(invoke, servers.status())
        }
    }

    @Command
    fun serverLock(invoke: Invoke) = guarded(invoke) {
        lockAll(notify = true)
        reply(invoke, servers.status())
    }

    @Command
    fun serverReset(invoke: Invoke) = guarded(invoke) {
        servers.reset()
        forgetAll()
        reply(invoke, servers.status())
    }

    @Command
    fun serverLegacyKey(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val token = servers.token()
        val id = invoke.getArgs().getString("id")
        if (servers.key(id) != null) {
            invoke.resolve()
            return@guarded
        }
        val pending = vault.beginLoad(id)
        authenticate(invoke, "Move SSH key “${promptText(pending.name, 40)}”",
            "Move this key to Saved servers", pending.cipher, {}) {
            check(servers.token() == token)
            val plaintext = pending.finish()
            try {
                reply(invoke, JSONObject().put("name", pending.name).put("fingerprint", pending.fingerprint)
                    .put("privateKey", plaintext.toString(Charsets.UTF_8)).put("unlockId", token))
            } finally {
                plaintext.fill(0)
            }
        }
    }

    @Command
    fun serverMoveKey(invoke: Invoke) = guarded(invoke) {
        val args = invoke.getArgs()
        check(servers.token() == args.getString("unlockId"))
        val id = args.getString("id")
        val key = args.getJSONObject("key")
        if (servers.key(id) == null) servers.saveKey(key, id)
        val verified = checkNotNull(servers.key(id))
        check(verified.getString("privateKey") == key.getString("privateKey") &&
            verified.getString("fingerprint") == key.getString("fingerprint"))
        forget(id)
        vault.delete(id)
        invoke.resolve()
    }

    private fun retireMigratedKeys() {
        val migrated = servers.keyInfo().map { it.getString("id") }.toSet()
        vault.list().filter { it.getString("id") in migrated }.forEach { row ->
            val id = row.getString("id")
            forget(id)
            // An interrupted move already committed to the new vault. Retry
            // retirement; never roll back its verified new encrypted copy.
            runCatching { vault.delete(id) }
        }
    }

    @Command
    fun serverSaveProfile(invoke: Invoke) = guarded(invoke) {
        val args = invoke.getArgs()
        if (!args.isNull("unlockId")) check(servers.token() == args.getString("unlockId"))
        servers.saveProfile(args)
        reply(invoke, servers.status())
    }

    @Command
    fun serverDeleteProfile(invoke: Invoke) = guarded(invoke) {
        servers.deleteProfile(invoke.getArgs().getString("id"))
        reply(invoke, servers.status())
    }

    @Command
    fun serverDestination(invoke: Invoke) = guarded(invoke) {
        reply(invoke, servers.destination(invoke.getArgs().getString("id")))
    }

    @Command
    fun serverCredential(invoke: Invoke) = guarded(invoke) {
        val args = invoke.getArgs()
        reply(invoke, servers.credential(args.getString("id"), args.getString("revision"), args.getString("unlockId")))
    }

    private fun reply(invoke: Invoke, value: JSONObject) {
        invoke.resolve(JSObject(value.toString()))
    }

    /** System-prompt text: strip control characters and bound the length. */
    private fun promptText(value: String, limit: Int): String {
        val clean = value.filterNot { it.isISOControl() }.trim()
        return if (clean.length <= limit) clean else clean.take(limit - 1) + "…"
    }

    private fun guarded(invoke: Invoke, operation: () -> Unit) {
        activity.runOnUiThread {
            try { operation() } catch (_: Exception) {
                // Never pass exceptions to Invoke.reject: Tauri logs exception details.
                invoke.reject("Saved-key operation failed. Check device security or re-import the key.")
            }
        }
    }

    private fun authenticate(
        invoke: Invoke,
        title: String,
        description: String?,
        cipher: Cipher,
        cleanup: () -> Unit,
        success: () -> Unit,
    ) {
        val signal = CancellationSignal()
        var finished = false
        fun finish(authenticated: Boolean) {
            if (finished) return
            finished = true
            cancelPending = null
            try {
                if (authenticated) success()
                else invoke.reject("Device authentication cancelled or unavailable.")
            } catch (_: Exception) {
                invoke.reject("Could not use saved key. Delete and import it again if it was invalidated.")
            } finally {
                try { cleanup() } catch (_: Exception) { /* No credential data in diagnostics. */ }
            }
        }
        cancelPending = { signal.cancel(); finish(false) }
        try {
            if (android.os.Build.VERSION.SDK_INT < 30) {
                finish(false)
                return
            }
            BiometricPrompt.Builder(activity)
                .setTitle(title)
                .setSubtitle("Authenticate with a strong biometric or your device PIN, pattern or password")
                .apply { if (description != null) setDescription(description) }
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build()
                .authenticate(BiometricPrompt.CryptoObject(cipher), signal, activity.mainExecutor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            finish(result.cryptoObject?.cipher === cipher)
                        }
                        override fun onAuthenticationError(code: Int, message: CharSequence) {
                            finish(false)
                        }
                    })
        } catch (_: Exception) {
            finish(false)
        }
    }

    override fun onDestroy(activity: AppCompatActivity) {
        activity.unregisterReceiver(screenLock)
        lockAll(notify = false)
        super.onDestroy(activity)
    }

    override fun onResume(activity: AppCompatActivity) {
        if (activity.getSystemService(KeyguardManager::class.java).isDeviceLocked) {
            lockAll(notify = true)
        }
        super.onResume(activity)
    }
}
