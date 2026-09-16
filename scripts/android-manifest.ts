import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
    const existing = /\sandroid:windowSoftInputMode="[^"]*"/;
    const resized = existing.test(activity)
      ? activity.replace(
          existing,
          ' android:windowSoftInputMode="adjustNothing"',
        )
      : activity.replace(
          "<activity",
          '<activity\n            android:windowSoftInputMode="adjustNothing"',
        );
    configured = configured.replace(activity, resized);
  }

  return configured;
}

/**
 * Post-process the Tauri-generated Android project after `tauri android
 * init`: nothing sensitive (SSH keys, known hosts, scrollback) may leak
 * into cloud backups or device transfer. The activity hides the status bar
 * with transient reveal while leaving IME sizing to the app layout so the
 * terminal, accessory bar and PTY share one viewport.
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

  const rulesPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/res/xml/backup_rules.xml",
  );
  mkdirSync(dirname(rulesPath), { recursive: true });
  if (
    !existsSync(rulesPath) ||
    readFileSync(rulesPath, "utf8") !== ANDROID_BACKUP_RULES
  ) {
    writeFileSync(rulesPath, ANDROID_BACKUP_RULES);
  }
  return true;
}
