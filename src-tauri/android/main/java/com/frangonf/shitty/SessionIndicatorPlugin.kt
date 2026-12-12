package com.frangonf.shitty

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@TauriPlugin
class SessionIndicatorPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun setActive(invoke: Invoke) = withActivity(invoke) { main ->
        val args = invoke.getArgs()
        SessionIndicatorService.setActive(
            main,
            args.getLong("sessionId"),
            args.getBoolean("active"),
        )
        invoke.resolve()
    }

    @Command
    fun reportActivity(invoke: Invoke) = withActivity(invoke) { main ->
        val args = invoke.getArgs()
        SessionIndicatorService.report(main, args.getLong("sessionId"), args.getString("notice"))
        invoke.resolve()
    }

    @Command
    fun shareResult(invoke: Invoke) = withActivity(invoke) { main ->
        val share = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, invoke.getArgs().getString("text"))
        }
        main.startActivity(Intent.createChooser(share, "Share result"))
        invoke.resolve()
    }

    @Command
    fun minimize(invoke: Invoke) = withActivity(invoke) { main ->
        SessionIndicatorService.sync(main)
        if (SessionIndicatorService.hasSessions && main.moveTaskToBack(true)) {
            invoke.resolve()
        } else {
            invoke.reject("Could not minimize the app.")
        }
    }

    private fun withActivity(invoke: Invoke, action: (MainActivity) -> Unit) {
        activity.runOnUiThread {
            try {
                action(activity as MainActivity)
            } catch (_: Exception) {
                invoke.reject("Could not update the session indicator.")
            }
        }
    }
}
