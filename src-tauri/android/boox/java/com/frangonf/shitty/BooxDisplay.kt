package com.frangonf.shitty

import android.graphics.Rect
import android.os.Build
import android.webkit.WebView
import com.onyx.android.sdk.api.device.epd.EpdController
import com.onyx.android.sdk.api.device.epd.UpdateMode
import com.onyx.android.sdk.device.BaseDevice
import com.onyx.android.sdk.device.Device

internal object BooxDisplay {
    val available: Boolean
        get() = isBooxManufacturer(Build.MANUFACTURER)

    fun refresh(webView: WebView): Boolean {
        if (!available || Device.currentDevice().javaClass == BaseDevice::class.java) {
            return false
        }
        EpdController.refreshScreen(webView, UpdateMode.GC)
        return true
    }

    fun repaint(): Boolean {
        if (!available || Device.currentDevice().javaClass == BaseDevice::class.java) {
            return false
        }
        EpdController.repaintEveryThing(UpdateMode.GC)
        return true
    }

    fun enterFastScroll(): Boolean = available && EpdController.applyTransientUpdate(UpdateMode.ANIMATION_QUALITY)

    fun leaveFastScroll(): Boolean = !available || Device.currentDevice().clearTransientUpdate(false)

    fun refreshRegion(webView: WebView, region: Rect) {
        if (!available) return
        EpdController.refreshScreenRegion(
            webView, region.left, region.top, region.width(), region.height(), UpdateMode.GU,
        )
    }
}
