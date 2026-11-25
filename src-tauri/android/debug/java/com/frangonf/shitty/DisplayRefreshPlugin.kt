package com.frangonf.shitty

import android.app.Activity
import android.util.Log
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.lang.ref.WeakReference

@TauriPlugin
class DisplayRefreshPlugin(private val activity: Activity) : Plugin(activity) {
    private var workspace: WeakReference<WebView>? = null

    override fun load(webView: WebView) {
        workspace = WeakReference(webView)
    }

    @Command
    fun available(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("available", BooxDisplay.available) })
    }

    @Command
    fun refresh(invoke: Invoke) {
        activity.runOnUiThread {
            val view = workspace?.get()
            if (!BooxDisplay.available || activity.isFinishing || !activity.hasWindowFocus() ||
                view == null || !view.isAttachedToWindow || !view.isShown
            ) {
                invoke.reject("Display refresh is unavailable.")
                return@runOnUiThread
            }
            try {
                if (BooxDisplay.refresh(view)) invoke.resolve()
                else invoke.reject("Display refresh is unavailable.")
            } catch (error: Exception) {
                Log.w("DisplayRefresh", "BOOX rejected the refresh request", error)
                invoke.reject("Could not request display refresh.")
            } catch (error: LinkageError) {
                Log.w("DisplayRefresh", "BOOX refresh API unavailable", error)
                invoke.reject("Display refresh is unavailable.")
            }
        }
    }
}
