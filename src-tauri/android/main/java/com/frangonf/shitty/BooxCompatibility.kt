package com.frangonf.shitty

import android.os.Build
import android.view.View
import android.webkit.WebView
import androidx.annotation.RequiresApi
import java.util.Locale

internal fun isBooxManufacturer(manufacturer: String): Boolean =
    when (manufacturer.trim().lowercase(Locale.ROOT)) {
        "onyx", "onyx international", "boox" -> true
        else -> false
    }

@RequiresApi(Build.VERSION_CODES.O)
internal fun configureWorkspaceAutofill(webView: WebView, manufacturer: String, sdk: Int) {
    // On older BOOX firmware, password manager prompts can dismiss the keyboard.
    if (sdk <= Build.VERSION_CODES.S_V2 && isBooxManufacturer(manufacturer)) {
        webView.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }
}
