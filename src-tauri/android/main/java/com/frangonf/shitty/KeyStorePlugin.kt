package com.frangonf.shitty

import android.app.Activity
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import javax.crypto.Cipher

@TauriPlugin
class KeyStorePlugin(private val activity: Activity) : Plugin(activity) {
    private val vault = DeviceKeyVault(activity)
    private var cancelPending: (() -> Unit)? = null

    // Keys unlocked with device authentication during this app run. The plugin
    // lives exactly as long as the Tauri activity, so closing shitty (or the OS
    // killing it) drops and zeroes this cache. Only touched on the UI thread.
    private val unlocked = HashMap<String, ByteArray>()

    private fun forget(id: String) {
        unlocked.remove(id)?.fill(0)
    }

    private fun forgetAll() {
        unlocked.values.forEach { it.fill(0) }
        unlocked.clear()
    }

    @Command
    fun list(invoke: Invoke) = guarded(invoke) {
        invoke.resolve(JSObject().put("available", vault.available())
            .put("keys", JSONArray(vault.list())) as JSObject)
    }

    @Command
    fun save(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val args = invoke.getArgs()
        val pending = vault.beginSave(args.getString("name"), args.getString("privateKey"), args.getString("fingerprint"))
        authenticate(invoke, "Save SSH key", null, pending.cipher, { pending.close() }) {
            invoke.resolve(JSObject(pending.finish().toString()))
        }
    }

    @Command
    fun unlock(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val args = invoke.getArgs()
        val id = args.getString("id")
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
        vault.delete(id)
        invoke.resolve()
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
        cancelPending?.invoke()
        forgetAll()
        super.onDestroy(activity)
    }
}
