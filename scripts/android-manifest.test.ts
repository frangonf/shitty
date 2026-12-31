import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ANDROID_BACKUP_RULES,
  ANDROID_MAIN_ACTIVITY,
  configureGeneratedAndroidProject,
  hardenAndroidManifest,
} from "./android-manifest.ts";

await test("disables Android app backups without changing other application attributes", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:label="@string/app_name" android:allowBackup="true">
  </application>
</manifest>`;

  const hardened = hardenAndroidManifest(manifest);

  assert.match(hardened, /android:label="@string\/app_name"/);
  assert.match(hardened, /android:allowBackup="false"/);
  assert.match(hardened, /android:fullBackupContent="false"/);
  assert.match(hardened, /android:dataExtractionRules="@xml\/backup_rules"/);
  assert.equal(hardenAndroidManifest(hardened), hardened);
});

await test("requests resize so Android delivers IME insets to the activity", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:label="shitty">
    <activity android:name=".MainActivity" android:exported="true" android:windowSoftInputMode="adjustNothing"></activity>
  </application>
</manifest>`;

  const hardened = hardenAndroidManifest(manifest);

  assert.match(hardened, /android:windowSoftInputMode="adjustResize"/);
  assert.match(hardened, /android:theme="@style\/Theme\.shitty\.Splash"/);
  assert.equal(hardenAndroidManifest(hardened), hardened);
});

await test("registers the private foreground service and notification permissions once", () => {
  const manifest =
    '<manifest><application android:label="shitty"></application></manifest>';
  const configured = hardenAndroidManifest(manifest);
  for (const permission of [
    "FOREGROUND_SERVICE",
    "FOREGROUND_SERVICE_SPECIAL_USE",
    "POST_NOTIFICATIONS",
  ]) {
    assert.ok(configured.includes(`android.permission.${permission}"`));
  }
  const service =
    /<service\b[^>]*android:name="\.SessionIndicatorService"[^>]*>[\s\S]*?<\/service>/u.exec(
      configured,
    )?.[0];
  assert.ok(service);
  assert.match(service, /android:exported="false"/u);
  assert.match(service, /android:stopWithTask="true"/u);
  assert.match(service, /android:foregroundServiceType="specialUse"/u);
  assert.match(service, /android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE/u);
  assert.equal(hardenAndroidManifest(configured), configured);
});

await test("declares Termux visibility and the runtime permission exactly once", () => {
  for (const existing of [
    "",
    '<queries><package android:name="org.example" /></queries>',
  ]) {
    const manifest = `<manifest>${existing}<application></application></manifest>`;
    const configured = hardenAndroidManifest(manifest);
    assert.match(
      configured,
      /<uses-permission android:name="com\.termux\.permission\.RUN_COMMAND" \/>/,
    );
    assert.match(
      configured,
      /<queries>[^]*<package android:name="com\.termux" \/>[^]*<\/queries>/,
    );
    assert.equal(configured.match(/<queries>/g)?.length, 1);
    if (existing) assert.match(configured, /org\.example/);
    assert.equal(hardenAndroidManifest(configured), configured);
  }
});

await test("hardening is idempotent when attributes are missing", () => {
  const manifest = `<manifest>
  <application android:label="shitty">
  </application>
</manifest>`;

  const hardened = hardenAndroidManifest(manifest);

  assert.match(hardened, /android:allowBackup="false"/);
  assert.equal(hardenAndroidManifest(hardened), hardened);
});

await test("the page fills the viewport provided by the native layout", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

  assert.match(html, /viewport-fit=cover/);
});

await test("configureGeneratedAndroidProject reports ungenerated projects and configures generated ones", () => {
  const untouched = mkdtempSync(join(tmpdir(), "shitty-android-"));
  try {
    assert.equal(configureGeneratedAndroidProject(untouched), false);

    const manifestDir = join(untouched, "src-tauri/gen/android/app/src/main");
    mkdirSync(manifestDir, { recursive: true });
    const iconDir = join(untouched, "src-tauri/icons/android/mipmap-mdpi");
    mkdirSync(iconDir, { recursive: true });
    writeFileSync(join(iconDir, "ic_launcher.png"), "logo");
    writeFileSync(
      join(manifestDir, "AndroidManifest.xml"),
      `<manifest><application android:label="shitty"><activity android:name=".MainActivity"></activity></application></manifest>`,
    );

    const gradlePath = join(
      untouched,
      "src-tauri/gen/android/app/build.gradle.kts",
    );
    writeFileSync(gradlePath, "android {\n    defaultConfig {\n    }\n}\n");
    const nativeDir = join(
      untouched,
      "src-tauri/android/main/java/com/frangonf/shitty",
    );
    mkdirSync(nativeDir, { recursive: true });
    writeFileSync(
      join(nativeDir, "KeyStorePlugin.kt"),
      "// native source fixture",
    );
    const debugDir = join(untouched, "src-tauri/android/debug");
    mkdirSync(debugDir, { recursive: true });
    const debugManifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application>
        <activity android:name=".KeyVaultTestActivity" android:exported="false" />
    </application>
</manifest>`;
    writeFileSync(join(debugDir, "AndroidManifest.xml"), debugManifest);

    assert.equal(configureGeneratedAndroidProject(untouched), true);
    assert.match(
      readFileSync(gradlePath, "utf8"),
      /testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"/,
    );
    assert.equal(
      readFileSync(
        join(manifestDir, "java/com/frangonf/shitty/KeyStorePlugin.kt"),
        "utf8",
      ),
      "// native source fixture",
    );
    assert.match(
      readFileSync(join(manifestDir, "AndroidManifest.xml"), "utf8"),
      /android.permission.USE_BIOMETRIC/,
    );

    const rules = readFileSync(
      join(manifestDir, "res/xml/backup_rules.xml"),
      "utf8",
    );
    assert.equal(rules, ANDROID_BACKUP_RULES);
    const manifest = readFileSync(
      join(manifestDir, "AndroidManifest.xml"),
      "utf8",
    );
    assert.match(manifest, /android:allowBackup="false"/);
    assert.match(manifest, /android:theme="@style\/Theme\.shitty\.Splash"/);
    assert.match(manifest, /android:windowSoftInputMode="adjustResize"/);

    const mainActivity = readFileSync(
      join(manifestDir, "java/com/frangonf/shitty/MainActivity.kt"),
      "utf8",
    );
    assert.equal(mainActivity, ANDROID_MAIN_ACTIVITY);
    assert.match(mainActivity, /WindowInsetsCompat\.Type\.statusBars\(\)/);
    assert.match(mainActivity, /BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE/);
    assert.match(
      mainActivity,
      /addJavascriptInterface\(SystemBars\(\), "ShittySystemBars"\)/,
    );
    assert.doesNotMatch(
      mainActivity,
      /hide\(WindowInsetsCompat\.Type\.(systemBars|ime)\(\)\)/,
    );

    assert.equal(
      readFileSync(
        join(manifestDir, "res/mipmap-mdpi/ic_launcher.png"),
        "utf8",
      ),
      "logo",
    );
    assert.match(
      readFileSync(
        join(manifestDir, "res/values/shitty_splash_theme.xml"),
        "utf8",
      ),
      /@drawable\/shitty_splash_background/,
    );
    const modernSplashTheme = readFileSync(
      join(manifestDir, "res/values-v31/shitty_splash_theme.xml"),
      "utf8",
    );
    assert.match(modernSplashTheme, /@mipmap\/ic_launcher_foreground/);
    assert.match(
      modernSplashTheme,
      /name="android:windowBackground">@color\/shitty_splash_background</,
    );
    const appDir = join(untouched, "src-tauri/gen/android/app");
    const booxManifest = readFileSync(
      join(appDir, "src/boox/AndroidManifest.xml"),
      "utf8",
    );
    assert.equal(
      readFileSync(join(appDir, "src/debug/AndroidManifest.xml"), "utf8"),
      debugManifest,
    );
    assert.match(booxManifest, /android:name="\.KeyVaultTestActivity"/);
    assert.match(
      booxManifest,
      /android:allowBackup="false" tools:replace="android:allowBackup"/,
    );
    for (const permission of [
      "ACCESS_WIFI_STATE",
      "CHANGE_WIFI_STATE",
      "BLUETOOTH",
      "DUMP",
    ]) {
      assert.ok(
        booxManifest.includes(
          `android:name="android.permission.${permission}" tools:node="remove" />`,
        ),
      );
    }
    const gradle = readFileSync(gradlePath, "utf8");
    assert.match(gradle, /java\.srcDir\("src\/boox\/java"\)/);
    assert.match(
      gradle,
      /manifest\.srcFile\("src\/boox\/AndroidManifest\.xml"\)/,
    );
    assert.doesNotMatch(gradle, /SHITTY_ANDROID_BOOX_SDK|src\/standard/);
    assert.match(
      gradle,
      /add\("debugImplementation", "com\.onyx\.android\.sdk:onyxsdk-device:1\.3\.7"\)/,
    );
    assert.match(
      gradle,
      /tasks\.withType<org\.jetbrains\.kotlin\.gradle\.tasks\.KotlinCompile>\(\)\.configureEach \{\s+if \(name\.endsWith\("DebugKotlin"\)\) incremental = false/,
    );
    assert.equal(configureGeneratedAndroidProject(untouched), true);
    assert.equal(readFileSync(gradlePath, "utf8"), gradle);
    assert.equal(
      readFileSync(join(appDir, "src/boox/AndroidManifest.xml"), "utf8"),
      booxManifest,
    );
    const verification = readFileSync(
      join(untouched, "src-tauri/gen/android/gradle/verification-metadata.xml"),
      "utf8",
    );
    assert.match(
      verification,
      /<component group="com\.onyx\.android\.sdk" name="onyxsdk-device" version="1\.3\.7">/,
    );
    for (const extension of ["aar", "module", "pom"])
      assert.match(
        verification,
        new RegExp(
          `<artifact name="onyxsdk-device-1\\.3\\.7\\.${extension}">\\s+<sha256 value="[0-9a-f]{64}"`,
        ),
      );
    // An SDK manifest rewrite that no longer applies must stop the build.
    writeFileSync(
      join(debugDir, "AndroidManifest.xml"),
      debugManifest.replace("<application>", '<application android:label="x">'),
    );
    assert.throws(
      () => configureGeneratedAndroidProject(untouched),
      /Expected one "<application>"/,
    );
    writeFileSync(join(debugDir, "AndroidManifest.xml"), debugManifest);
    const otherGradleConfig = "// Local Gradle configuration\n";
    writeFileSync(
      gradlePath,
      gradle.replace("onyxsdk-device:1.3.7", "onyxsdk-device:1.3.6") +
        otherGradleConfig,
    );
    assert.equal(configureGeneratedAndroidProject(untouched), true);
    assert.equal(readFileSync(gradlePath, "utf8"), gradle + otherGradleConfig);
  } finally {
    rmSync(untouched, { recursive: true, force: true });
  }
});
