package com.frangonf.shitty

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
}
