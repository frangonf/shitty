package com.frangonf.shitty

import android.graphics.Rect
import android.webkit.WebView

internal object BooxDisplay {
    val available = false

    @Suppress("UNUSED_PARAMETER")
    fun refresh(webView: WebView): Boolean = false

    fun repaint(): Boolean = false

    fun enterFastScroll(): Boolean = false

    fun leaveFastScroll(): Boolean = false

    @Suppress("UNUSED_PARAMETER")
    fun refreshRegion(webView: WebView, region: Rect) = Unit
}
