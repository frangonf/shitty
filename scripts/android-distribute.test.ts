import assert from "node:assert/strict";
import test from "node:test";

import { assertFirebaseApk, firebaseAndroidApp } from "./android-distribute.ts";

const packageName = "com.example.terminal";
const googleServices = {
  project_info: { project_id: "personal-project" },
  client: [
    {
      client_info: {
        mobilesdk_app_id: "1:123:android:aaaa",
        android_client_info: { package_name: "com.example.other" },
      },
    },
    {
      client_info: {
        mobilesdk_app_id: "1:123:android:bbbb",
        android_client_info: { package_name: packageName },
      },
    },
  ],
};

await test("uses the Firebase app matching the Android package, not the first registered app", () => {
  assert.deepEqual(firebaseAndroidApp(googleServices, packageName), {
    projectId: "personal-project",
    appId: "1:123:android:bbbb",
  });
  assert.throws(
    () => firebaseAndroidApp(googleServices, "com.example.unregistered"),
    /No Firebase Android app/,
  );
});

await test("rejects an emulator APK and an APK from another app before uploading", () => {
  const badging = (name: string, abi: string): string =>
    `package: name='${name}' versionCode='1' versionName='0.1.0'\nnative-code: '${abi}'\n`;
  assert.doesNotThrow(() =>
    assertFirebaseApk(badging(packageName, "arm64-v8a"), packageName),
  );
  assert.throws(
    () => assertFirebaseApk(badging(packageName, "x86_64"), packageName),
    /arm64-v8a/,
  );
  assert.throws(
    () =>
      assertFirebaseApk(badging("com.example.other", "arm64-v8a"), packageName),
    /APK package/,
  );
});
