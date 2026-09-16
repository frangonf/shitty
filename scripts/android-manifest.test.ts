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

await test("leaves IME sizing to the terminal layout", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:label="shitty">
    <activity android:name=".MainActivity" android:exported="true"></activity>
  </application>
</manifest>`;

  const hardened = hardenAndroidManifest(manifest);

  assert.match(hardened, /android:windowSoftInputMode="adjustNothing"/);
  assert.equal(hardenAndroidManifest(hardened), hardened);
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

await test("configureGeneratedAndroidProject reports ungenerated projects and configures generated ones", () => {
  const untouched = mkdtempSync(join(tmpdir(), "shitty-android-"));
  try {
    assert.equal(configureGeneratedAndroidProject(untouched), false);

    const manifestDir = join(untouched, "src-tauri/gen/android/app/src/main");
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(
      join(manifestDir, "AndroidManifest.xml"),
      `<manifest><application android:label="shitty"></application></manifest>`,
    );

    assert.equal(configureGeneratedAndroidProject(untouched), true);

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
  } finally {
    rmSync(untouched, { recursive: true, force: true });
  }
});
