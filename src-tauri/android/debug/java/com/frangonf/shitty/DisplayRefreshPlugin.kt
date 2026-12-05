package com.frangonf.shitty

import android.app.Activity
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.lang.ref.WeakReference

@TauriPlugin
class DisplayRefreshPlugin(private val activity: Activity) : Plugin(activity) {
    private var workspace: WeakReference<WebView>? = null
    private val ui = Handler(Looper.getMainLooper())
    private var fastScrollActive = false
    private var fastScrollAvailable = true
    private var reportedRegion = false
    private val finishScroll = Runnable { stopFastScroll() }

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
            val view = foregroundWorkspace()
            if (view == null) {
                invoke.reject("Display refresh is unavailable.")
                return@runOnUiThread
            }
            try {
                stopFastScroll()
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

    @Command
    fun update(invoke: Invoke) {
        activity.runOnUiThread {
            val view = foregroundWorkspace()
            if (view == null) {
                invoke.reject("Display refresh is unavailable.")
                return@runOnUiThread
            }
            try {
                val update = invoke.getArgs()
                when (update.getString("kind")) {
                    "scroll" -> if (fastScrollAvailable) pulseFastScroll()
                    "clean" -> {
                        repaintAfterDraw(view, invoke)
                        return@runOnUiThread
                    }
                    "region" -> if (!fastScrollActive) {
                        val bounds = Rect(
                            update.getInt("left"), update.getInt("top"),
                            update.getInt("right"), update.getInt("bottom"),
                        )
                        if (bounds.intersect(0, 0, view.width, view.height)) {
                            BooxDisplay.refreshRegion(view, bounds)
                            if (!reportedRegion) {
                                Log.d("DisplayRefresh", "BOOX regional refresh requested")
                                reportedRegion = true
                            }
                        }
                    }
                }
                invoke.resolve()
            } catch (error: Exception) {
                Log.w("DisplayRefresh", "BOOX rejected a display update", error)
                invoke.reject("Could not request display refresh.")
            } catch (error: LinkageError) {
                Log.w("DisplayRefresh", "BOOX display update API unavailable", error)
                invoke.reject("Display refresh is unavailable.")
            }
        }
    }

    override fun onPause(activity: AppCompatActivity) {
        stopFastScroll()
    }

    override fun onDestroy(activity: AppCompatActivity) {
        stopFastScroll()
    }

    private fun foregroundWorkspace(): WebView? {
        if (!BooxDisplay.available || activity.isFinishing || !activity.hasWindowFocus()) return null
        return workspace?.get()?.takeIf { it.isAttachedToWindow && it.isShown }
    }

    private fun repaintAfterDraw(view: WebView, invoke: Invoke) {
        val repaint = Runnable {
            if (foregroundWorkspace() !== view) {
                invoke.reject("Display refresh is unavailable.")
                return@Runnable
            }
            try {
                stopFastScroll()
                if (BooxDisplay.repaint()) {
                    Log.d("DisplayRefresh", "BOOX clean repaint requested")
                    invoke.resolve()
                } else invoke.reject("Display refresh is unavailable.")
            } catch (error: Exception) {
                Log.w("DisplayRefresh", "BOOX rejected the clean repaint", error)
                invoke.reject("Could not request display refresh.")
            } catch (error: LinkageError) {
                Log.w("DisplayRefresh", "BOOX clean repaint API unavailable", error)
                invoke.reject("Display refresh is unavailable.")
            }
        }
        view.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) {
                if (foregroundWorkspace() !== view) {
                    invoke.reject("Display refresh is unavailable.")
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && view.isHardwareAccelerated) {
                    view.viewTreeObserver.registerFrameCommitCallback(repaint)
                    view.invalidate()
                } else {
                    view.postOnAnimation { view.postOnAnimation(repaint) }
                }
            }
        })
    }

    private fun pulseFastScroll() {
        if (!fastScrollActive) {
            // Keep the fallback disabled if this firmware rejects the trial.
            fastScrollAvailable = false
            fastScrollActive = BooxDisplay.enterFastScroll()
            fastScrollAvailable = fastScrollActive
            if (!fastScrollActive) {
                Log.w("DisplayRefresh", "BOOX did not accept temporary fast refresh")
                return
            }
            Log.d("DisplayRefresh", "BOOX temporary fast refresh started")
        }
        ui.removeCallbacks(finishScroll)
        ui.postDelayed(finishScroll, 240L)
    }

    private fun stopFastScroll() {
        ui.removeCallbacks(finishScroll)
        if (!fastScrollActive) return
        fastScrollActive = false
        try {
            fastScrollAvailable = BooxDisplay.leaveFastScroll()
            if (fastScrollAvailable) {
                Log.d("DisplayRefresh", "BOOX temporary fast refresh ended")
            } else {
                Log.w("DisplayRefresh", "BOOX did not confirm restoration of its refresh mode")
            }
        } catch (error: Exception) {
            fastScrollAvailable = false
            Log.w("DisplayRefresh", "Could not restore the BOOX refresh mode", error)
        } catch (error: LinkageError) {
            fastScrollAvailable = false
            Log.w("DisplayRefresh", "BOOX refresh restore API unavailable", error)
        }
    }
}
