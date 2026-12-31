import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export const ANDROID_MAIN_ACTIVITY = `package com.frangonf.shitty

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding

class MainActivity : TauriActivity() {
  private var workspaceWebView: WebView? = null
  private var imeVisible: Boolean? = null
  private var sessionIndicatorActive = false
  private val notificationPermission =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) {
      SessionIndicatorService.refreshNotification()
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT))
    configureStatusBar()
    fitContentInsideInsets()
    registerWorkspaceBack()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) configureStatusBar()
  }

  override fun onPostResume() {
    super.onPostResume()
    SessionIndicatorService.sync(this)
  }

  override fun onDestroy() {
    if (isFinishing) SessionIndicatorService.clear()
    super.onDestroy()
  }

  internal fun setSessionIndicatorActive(active: Boolean) {
    if (sessionIndicatorActive == active) return
    sessionIndicatorActive = active
    configureStatusBar()
  }

  internal fun requestSessionNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
      checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    ) return
    val preferences = getSharedPreferences("session-indicator", MODE_PRIVATE)
    if (preferences.getBoolean("notification-prompted", false)) return
    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
    preferences.edit().putBoolean("notification-prompted", true).apply()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      configureWorkspaceAutofill(webView, Build.MANUFACTURER, Build.VERSION.SDK_INT)
    }
    webView.addJavascriptInterface(SystemBars(), "ShittySystemBars")
    workspaceWebView = webView
  }

  /** The page owns the theme. It can only pick one of the three backgrounds here. */
  private inner class SystemBars {
    @JavascriptInterface
    fun setTheme(theme: String) {
      val background = when (theme) {
        "eink" -> Color.WHITE
        "light" -> Color.rgb(250, 250, 250)
        else -> Color.rgb(10, 10, 10)
      }
      val light = theme == "eink" || theme == "light"
      runOnUiThread {
        if (isDestroyed) return@runOnUiThread
        findViewById<View>(android.R.id.content).setBackgroundColor(background)
        WindowCompat.getInsetsController(window, window.decorView).apply {
          isAppearanceLightStatusBars = light
          isAppearanceLightNavigationBars = light
        }
      }
    }
  }

  fun reportServerVaultLocked() {
    workspaceWebView?.evaluateJavascript(
      "window.dispatchEvent(new Event('shitty:vault-locked'));",
      null,
    )
  }

  private fun registerWorkspaceBack() {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val ime = WindowInsetsCompat.Type.ime()
        val decor = window.decorView
        if (ViewCompat.getRootWindowInsets(decor)?.isVisible(ime) == true) {
          WindowCompat.getInsetsController(window, decor).hide(ime)
          return
        }

        val webView = workspaceWebView
        if (webView == null) {
          delegateBack()
          return
        }
        webView.evaluateJavascript(
          "window.dispatchEvent(new Event('shitty:back', { cancelable: true }))",
        ) { result ->
          if (result != "false" && !isDestroyed) delegateBack()
        }
      }

      private fun delegateBack() {
        isEnabled = false
        try {
          onBackPressedDispatcher.onBackPressed()
        } finally {
          isEnabled = true
        }
      }
    })
  }

  private fun reportImeVisibility(visible: Boolean) {
    val webView = workspaceWebView ?: return
    if (imeVisible == visible) return
    imeVisible = visible
    webView.evaluateJavascript(
      "window.__SHITTY_IME_VISIBLE__ = $visible; window.dispatchEvent(new Event('shitty:ime-visibility'));",
      null,
    )
  }

  private fun fitContentInsideInsets() {
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundResource(R.color.shitty_splash_background)
    val systemObstructions = WindowInsetsCompat.Type.systemBars() or
      WindowInsetsCompat.Type.displayCutout()
    val ime = WindowInsetsCompat.Type.ime()
    var imeAnimation: WindowInsetsAnimationCompat? = null
    var finalInsets: WindowInsetsCompat? = null

    fun insetContent(insets: WindowInsetsCompat, keyboardBottom: Int): WindowInsetsCompat {
      // Keep the header out of the status bar area even during transient reveal.
      val safe = insets.getInsetsIgnoringVisibility(systemObstructions)
      val bottom = maxOf(safe.bottom, keyboardBottom)
      content.updatePadding(left = safe.left, top = safe.top, right = safe.right, bottom = bottom)
      return WindowInsetsCompat.Builder(insets.inset(safe.left, safe.top, safe.right, bottom))
        .setInsets(ime, Insets.NONE)
        .build()
    }

    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      reportImeVisibility(insets.isVisible(ime))
      finalInsets = insets
      insetContent(insets, if (imeAnimation == null) insets.getInsets(ime).bottom else view.paddingBottom)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      ViewCompat.setWindowInsetsAnimationCallback(
        content,
        object : WindowInsetsAnimationCompat.Callback(
          WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE,
        ) {
          override fun onPrepare(animation: WindowInsetsAnimationCompat) {
            if (animation.typeMask and ime != 0) imeAnimation = animation
          }

          override fun onProgress(
            insets: WindowInsetsCompat,
            runningAnimations: MutableList<WindowInsetsAnimationCompat>,
          ): WindowInsetsCompat {
            val keyboard = if (imeAnimation != null) insets else finalInsets ?: insets
            return insetContent(insets, keyboard.getInsets(ime).bottom)
          }

          override fun onEnd(animation: WindowInsetsAnimationCompat) {
            if (imeAnimation != animation) return
            imeAnimation = null
            finalInsets?.let { insetContent(it, it.getInsets(ime).bottom) }
          }
        },
      )
    }
    ViewCompat.requestApplyInsets(content)
  }

  private fun configureStatusBar() {
    WindowCompat.getInsetsController(window, window.decorView).apply {
      // A hidden status bar can expose Gboard's top surface on Android 15.
      if (sessionIndicatorActive || Build.VERSION.SDK_INT == Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        show(WindowInsetsCompat.Type.statusBars())
        return
      }
      systemBarsBehavior =
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.statusBars())
    }
  }
}
`;

export const ANDROID_BACKUP_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
        <exclude domain="device_root" path="." />
        <exclude domain="device_file" path="." />
        <exclude domain="device_database" path="." />
        <exclude domain="device_sharedpref" path="." />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
        <exclude domain="device_root" path="." />
        <exclude domain="device_file" path="." />
        <exclude domain="device_database" path="." />
        <exclude domain="device_sharedpref" path="." />
    </device-transfer>
</data-extraction-rules>
`;

const SPLASH_BACKGROUND = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/shitty_splash_background" />
    <item android:drawable="@mipmap/ic_launcher_foreground" android:gravity="center" />
</layer-list>
`;

const SPLASH_COLOR = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="shitty_splash_background">#0a0a0a</color>
</resources>
`;

const LEGACY_SPLASH_THEME = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.shitty.Splash" parent="Theme.shitty">
        <item name="android:windowBackground">@drawable/shitty_splash_background</item>
    </style>
</resources>
`;

const MODERN_SPLASH_THEME = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.shitty.Splash" parent="Theme.shitty">
        <item name="android:windowBackground">@color/shitty_splash_background</item>
        <item name="android:windowSplashScreenBackground">@color/shitty_splash_background</item>
        <item name="android:windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
    </style>
</resources>
`;

const BACKUP_ATTRIBUTES = {
  allowBackup: "false",
  fullBackupContent: "false",
  dataExtractionRules: "@xml/backup_rules",
} as const;

export function hardenAndroidManifest(manifest: string): string {
  const application = manifest.match(/<application\b[^>]*>/)?.[0];
  if (!application) {
    throw new Error("Generated Android manifest has no <application> element.");
  }

  let hardened = application;
  for (const [name, value] of Object.entries(BACKUP_ATTRIBUTES)) {
    const existing = new RegExp(`\\sandroid:${name}="[^"]*"`);
    hardened = existing.test(hardened)
      ? hardened.replace(existing, ` android:${name}="${value}"`)
      : hardened.replace(
          "<application",
          `<application\n        android:${name}="${value}"`,
        );
  }

  let configured = manifest.replace(application, hardened);
  const activity = configured.match(
    /<activity\b(?=[^>]*android:name="\.MainActivity")[^>]*>/,
  )?.[0];
  if (activity) {
    const imeAttribute = /\sandroid:windowSoftInputMode="[^"]*"/;
    const resized = imeAttribute.test(activity)
      ? activity.replace(
          imeAttribute,
          ' android:windowSoftInputMode="adjustResize"',
        )
      : activity.replace(
          "<activity",
          '<activity\n            android:windowSoftInputMode="adjustResize"',
        );
    const themeAttribute = /\sandroid:theme="[^"]*"/;
    const themed = themeAttribute.test(resized)
      ? resized.replace(
          themeAttribute,
          ' android:theme="@style/Theme.shitty.Splash"',
        )
      : resized.replace(
          "<activity",
          '<activity\n            android:theme="@style/Theme.shitty.Splash"',
        );
    configured = configured.replace(activity, themed);
  }

  for (const name of [
    "android.permission.USE_BIOMETRIC",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
    "com.termux.permission.RUN_COMMAND",
  ]) {
    if (!configured.includes(`"${name}"`)) {
      configured = configured.replace(
        "<application",
        `<uses-permission android:name="${name}" />\n  <application`,
      );
    }
  }
  if (!configured.includes('<package android:name="com.termux"')) {
    const termux = '<package android:name="com.termux" />';
    configured = configured.includes("</queries>")
      ? configured.replace("</queries>", `${termux}\n  </queries>`)
      : configured.replace(
          "<application",
          `<queries>${termux}</queries>\n  <application`,
        );
  }
  if (!configured.includes('android:name=".SessionIndicatorService"')) {
    configured = configured.replace(
      "</application>",
      `  <service
            android:name=".SessionIndicatorService"
            android:exported="false"
            android:stopWithTask="true"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Keep user-initiated interactive terminal sessions open while the app is minimized." />
        </service>
    </application>`,
    );
  }
  return configured.replace(
    "Keep user-initiated interactive SSH sessions open",
    "Keep user-initiated interactive terminal sessions open",
  );
}

const BOOX_SDK = {
  group: "com.onyx.android.sdk",
  name: "onyxsdk-device",
  version: "1.3.7",
  sha256: {
    aar: "d313a58f2f5acaf8ac4b4879bedf7e3b2f9f9fea10a1c51be0a9cb5c01c44895",
    module: "d8c95d535febf2615c2920749809d8b0b76597abf7c9da8af0f25911496caf66",
    pom: "5aa1e41045395700a3f7dbdcb1920dc0d7ac860b8330f860825aae3a1be48f6d",
  },
} as const;
const BOOX_ANDROID_GRADLE_BLOCK =
  /\n\/\/ BEGIN ShittyUI BOOX trial\n[\s\S]*?\/\/ END ShittyUI BOOX trial\n/u;
const BOOX_ANDROID_GRADLE = `
// BEGIN ShittyUI BOOX trial
// One debug build: the Onyx SDK is always compiled in and gated at runtime by
// BooxCompatibility.isBooxManufacturer, so other devices never call it.
android.sourceSets.named("debug") {
    java.srcDir("src/boox/java")
    manifest.srcFile("src/boox/AndroidManifest.xml")
}
// Compile app debug Kotlin together so a regenerated source set keeps the JNI-loaded plugin in DEX.
tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    if (name.endsWith("DebugKotlin")) incremental = false
}
repositories {
    exclusiveContent {
        forRepository {
            maven { url = uri("https://repo.boox.com/repository/maven-public/") }
        }
        filter { includeModule("${BOOX_SDK.group}", "${BOOX_SDK.name}") }
    }
}
dependencies {
    add("debugImplementation", "${BOOX_SDK.group}:${BOOX_SDK.name}:${BOOX_SDK.version}")
}
// END ShittyUI BOOX trial
`;

function booxDebugManifest(debugManifest: string): string {
  const permissionRemovals = [
    "ACCESS_WIFI_STATE",
    "CHANGE_WIFI_STATE",
    "BLUETOOTH",
    "DUMP",
  ].map(
    (permission) =>
      `    <uses-permission android:name="android.permission.${permission}" tools:node="remove" />`,
  );
  let manifest = debugManifest;
  for (const [anchor, replacement] of [
    ["<manifest ", '<manifest xmlns:tools="http://schemas.android.com/tools" '],
    [
      "    <application>",
      `${permissionRemovals.join("\n")}\n    <application android:allowBackup="false" tools:replace="android:allowBackup">`,
    ],
  ] as const) {
    // A silent miss would ship the SDK's permissions and allow backups.
    if (manifest.split(anchor).length !== 2)
      throw new Error(`Expected one "${anchor.trim()}" in the debug manifest.`);
    manifest = manifest.replace(anchor, replacement);
  }
  return manifest;
}

/**
 * Pin the one artifact that comes from the BOOX repository. Everything else
 * keeps Gradle's default behavior.
 */
const BOOX_DEPENDENCY_VERIFICATION = `<?xml version="1.0" encoding="UTF-8"?>
<verification-metadata xmlns="https://schema.gradle.org/dependency-verification">
    <configuration>
        <verify-metadata>true</verify-metadata>
        <verify-signatures>false</verify-signatures>
        <trusted-artifacts>
            <trust group="^(?!com[.]onyx([.]|$)).*" regex="true"/>
        </trusted-artifacts>
    </configuration>
    <components>
        <component group="${BOOX_SDK.group}" name="${BOOX_SDK.name}" version="${BOOX_SDK.version}">
${Object.entries(BOOX_SDK.sha256)
  .map(
    ([
      extension,
      hash,
    ]) => `            <artifact name="${BOOX_SDK.name}-${BOOX_SDK.version}.${extension}">
                <sha256 value="${hash}" origin="Artifact used for the BOOX Go check"/>
            </artifact>`,
  )
  .join("\n")}
        </component>
    </components>
</verification-metadata>
`;

/**
 * Post-process the Tauri-generated Android project after `tauri android
 * init`: nothing sensitive (SSH keys, known hosts, scrollback) may leak
 * into cloud backups or device transfer. The activity fits the WebView
 * between the system bars and the IME so the terminal,
 * accessory bar and PTY share one viewport. Copy the checked-in icon
 * set into each newly generated Android project and configure the native launch
 * splash for Android 11 and Android 12+.
 */
export function configureGeneratedAndroidProject(
  projectRoot = process.cwd(),
): boolean {
  const manifestPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/AndroidManifest.xml",
  );
  if (!existsSync(manifestPath)) return false;

  cpSync(
    resolve(projectRoot, "src-tauri/android"),
    resolve(projectRoot, "src-tauri/gen/android/app/src"),
    { recursive: true },
  );

  const gradlePath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/build.gradle.kts",
  );
  if (existsSync(gradlePath)) {
    const originalGradle = readFileSync(gradlePath, "utf8");
    let gradle = originalGradle;
    if (!gradle.includes("testInstrumentationRunner")) {
      if (!gradle.includes("defaultConfig {"))
        throw new Error("Generated Android build has no defaultConfig.");
      gradle = gradle.replace(
        "defaultConfig {",
        'defaultConfig {\n        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"',
      );
    }
    gradle = BOOX_ANDROID_GRADLE_BLOCK.test(gradle)
      ? gradle.replace(BOOX_ANDROID_GRADLE_BLOCK, BOOX_ANDROID_GRADLE)
      : gradle + BOOX_ANDROID_GRADLE;
    if (gradle !== originalGradle) writeFileSync(gradlePath, gradle);
    const verificationPath = resolve(
      projectRoot,
      "src-tauri/gen/android/gradle/verification-metadata.xml",
    );
    if (
      !existsSync(verificationPath) ||
      readFileSync(verificationPath, "utf8") !== BOOX_DEPENDENCY_VERIFICATION
    ) {
      mkdirSync(dirname(verificationPath), { recursive: true });
      writeFileSync(verificationPath, BOOX_DEPENDENCY_VERIFICATION);
    }
  }

  const debugManifest = readFileSync(
    resolve(projectRoot, "src-tauri/android/debug/AndroidManifest.xml"),
    "utf8",
  );
  const booxManifestPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/boox/AndroidManifest.xml",
  );
  const booxManifest = booxDebugManifest(debugManifest);
  if (
    !existsSync(booxManifestPath) ||
    readFileSync(booxManifestPath, "utf8") !== booxManifest
  ) {
    mkdirSync(dirname(booxManifestPath), { recursive: true });
    writeFileSync(booxManifestPath, booxManifest);
  }

  const original = readFileSync(manifestPath, "utf8");
  const hardened = hardenAndroidManifest(original);
  if (hardened !== original) writeFileSync(manifestPath, hardened);

  const mainActivityPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/java/com/frangonf/shitty/MainActivity.kt",
  );
  mkdirSync(dirname(mainActivityPath), { recursive: true });
  if (
    !existsSync(mainActivityPath) ||
    readFileSync(mainActivityPath, "utf8") !== ANDROID_MAIN_ACTIVITY
  ) {
    writeFileSync(mainActivityPath, ANDROID_MAIN_ACTIVITY);
  }

  const resourceRoot = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/res",
  );
  const resources = new Map([
    ["xml/backup_rules.xml", ANDROID_BACKUP_RULES],
    ["drawable/shitty_splash_background.xml", SPLASH_BACKGROUND],
    ["values/shitty_splash_color.xml", SPLASH_COLOR],
    ["values/shitty_splash_theme.xml", LEGACY_SPLASH_THEME],
    ["values-v31/shitty_splash_theme.xml", MODERN_SPLASH_THEME],
  ]);
  for (const [relativePath, contents] of resources) {
    const path = resolve(resourceRoot, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    if (!existsSync(path) || readFileSync(path, "utf8") !== contents) {
      writeFileSync(path, contents);
    }
  }

  const iconRoot = resolve(projectRoot, "src-tauri/icons/android");
  for (const directory of readdirSync(iconRoot, { withFileTypes: true })) {
    if (!directory.isDirectory()) continue;
    const sourceDirectory = resolve(iconRoot, directory.name);
    const targetDirectory = resolve(resourceRoot, directory.name);
    mkdirSync(targetDirectory, { recursive: true });
    for (const icon of readdirSync(sourceDirectory, { withFileTypes: true })) {
      if (!icon.isFile()) continue;
      const source = resolve(sourceDirectory, icon.name);
      const target = resolve(targetDirectory, icon.name);
      if (
        !existsSync(target) ||
        !readFileSync(source).equals(readFileSync(target))
      ) {
        copyFileSync(source, target);
      }
    }
  }
  return true;
}
