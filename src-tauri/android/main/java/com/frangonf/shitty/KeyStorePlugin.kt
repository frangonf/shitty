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
        authenticate(invoke, "Save SSH key", pending.cipher, { pending.close() }) {
            invoke.resolve(JSObject(pending.finish().toString()))
        }
    }

    @Command
    fun unlock(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        val pending = vault.beginLoad(invoke.getArgs().getString("id"))
        authenticate(invoke, "Use SSH key", pending.cipher, {}) {
            // This response goes directly to Rust's session_connect, never to a frontend read API.
            invoke.resolve(JSObject().put("privateKey", pending.finish()) as JSObject)
        }
    }

    @Command
    fun delete(invoke: Invoke) = guarded(invoke) {
        check(cancelPending == null)
        vault.delete(invoke.getArgs().getString("id"))
        invoke.resolve()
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
        super.onDestroy(activity)
    }
}
