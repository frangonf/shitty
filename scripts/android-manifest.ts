import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export const ANDROID_MAIN_ACTIVITY = `package com.frangonf.shitty

import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    hideStatusBar()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) hideStatusBar()
  }

  private fun hideStatusBar() {
    WindowCompat.getInsetsController(window, window.decorView).apply {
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
          ' android:windowSoftInputMode="adjustNothing"',
        )
      : activity.replace(
          "<activity",
          '<activity\n            android:windowSoftInputMode="adjustNothing"',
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

  return configured;
}

/**
 * Post-process the Tauri-generated Android project after `tauri android
 * init`: nothing sensitive (SSH keys, known hosts, scrollback) may leak
 * into cloud backups or device transfer. The activity hides the status bar
 * with transient reveal while leaving IME sizing to the app layout so the
 * terminal, accessory bar and PTY share one viewport. Copy the checked-in icon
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
