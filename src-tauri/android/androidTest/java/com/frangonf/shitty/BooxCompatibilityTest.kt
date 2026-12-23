package com.frangonf.shitty

import android.os.Build
import android.view.View
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BooxCompatibilityTest {
    @Test
    fun onlyOlderBooxWebViewsOptOutOfAndroidAutofill() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val modes = mutableListOf<Int>()
        instrumentation.runOnMainSync {
            val webView = WebView(instrumentation.targetContext)
            try {
                for ((manufacturer, sdk) in listOf(
                    "ONYX" to Build.VERSION_CODES.S,
                    "motorola" to Build.VERSION_CODES.S,
                    "ONYX" to Build.VERSION_CODES.TIRAMISU,
                )) {
                    webView.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
                    configureWorkspaceAutofill(webView, manufacturer, sdk)
                    modes += webView.importantForAutofill
                }
            } finally {
                webView.destroy()
            }
        }
        assertEquals(
            listOf(
                View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS,
                View.IMPORTANT_FOR_AUTOFILL_YES,
                View.IMPORTANT_FOR_AUTOFILL_YES,
            ),
            modes,
        )
    }
}
