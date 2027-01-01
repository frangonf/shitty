package com.frangonf.shitty

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.PermissionInfo
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

private const val PACKAGE = "com.termux"
private const val PERMISSION = "com.termux.permission.RUN_COMMAND"
private const val ACTION = "com.termux.RUN_COMMAND"
private val service = ComponentName(PACKAGE, "com.termux.app.RunCommandService")

@TauriPlugin(permissions = [Permission(strings = [PERMISSION], alias = "termux")])
class TermuxPlugin(private val activity: Activity) : Plugin(activity) {
    // Look up the explicit service and permission owner before asking the user
    // and again before handing over the short-lived launch capability.
    @Suppress("DEPRECATION")
    private fun termuxUid(): Int {
        val manager = activity.packageManager
        val owner = manager.getPermissionInfo(PERMISSION, 0)
        val info = manager.getServiceInfo(service, 0)
        check(owner.packageName == PACKAGE &&
            (owner.protectionLevel and PermissionInfo.PROTECTION_MASK_BASE) == PermissionInfo.PROTECTION_DANGEROUS &&
            info.packageName == PACKAGE && info.permission == PERMISSION &&
            info.enabled && info.exported && info.applicationInfo.enabled)
        return info.applicationInfo.uid
    }

    private fun allowed() =
        activity.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    @Command
    fun authorize(invoke: Invoke) {
        activity.runOnUiThread {
            try {
                termuxUid()
                if (allowed()) {
                    invoke.resolveObject(true)
                } else {
                    requestPermissionForAlias("termux", invoke, "permissionResult")
                }
            } catch (_: Exception) {
                invoke.reject("Termux RUN_COMMAND is unavailable.")
            }
        }
    }

    @PermissionCallback
    fun permissionResult(invoke: Invoke) {
        invoke.resolveObject(allowed())
    }

    @Command
    fun launch(invoke: Invoke) {
        try {
            val uid = termuxUid()
            check(allowed())
            val args = invoke.getArgs()
            val command = Intent(ACTION).apply {
                component = service
                putExtra(ACTION + "_PATH", "/data/data/com.termux/files/usr/bin/python")
                putExtra(ACTION + "_ARGUMENTS", arrayOf("-I", "-S", "-c", args.getString("helper")))
                putExtra(ACTION + "_STDIN", args.getString("config") + " " + uid + "\n")
                putExtra(ACTION + "_BACKGROUND", true)
                putExtra(ACTION + "_BACKGROUND_CUSTOM_LOG_LEVEL", "0")
            }
            val started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(command)
            } else {
                activity.startService(command)
            }
            check(started == service)
            invoke.resolve()
        } catch (_: Exception) {
            invoke.reject("Termux launch failed.")
        }
    }
}
