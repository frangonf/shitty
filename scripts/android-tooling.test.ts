import assert from "node:assert/strict";
import test from "node:test";

import {
  parseAdbDevices,
  redactAndroidDeviceSerial,
  resolveAndroidAvdHome,
  resolveAndroidDevHost,
  selectAndroidBuildTarget,
  selectApkPath,
  selectAvdName,
  selectDeviceSerial,
  selectLatestVersionPath,
  selectPhysicalAndroidTarget,
  selectRunningAvd,
  selectRunningEmulator,
} from "./android-tooling.ts";

await test("redacts a selected physical-device serial from deployment output", () => {
  assert.equal(
    redactAndroidDeviceSerial(
      "Installed app on adb-private-serial.\nadb-private-serial is ready.\n",
      "adb-private-serial",
    ),
    "Installed app on [redacted-device].\n[redacted-device] is ready.\n",
  );
});

await test("resolveAndroidAvdHome keeps command-line tools and the emulator on the XDG path", () => {
  assert.equal(
    resolveAndroidAvdHome(undefined, "/home/fran/.config", "/home/fran"),
    "/home/fran/.config/.android/avd",
  );
});

await test("resolveAndroidDevHost keeps an explicitly configured TAURI_DEV_HOST", () => {
  const run = () => {
    throw new Error("network detection must not run");
  };

  assert.equal(
    resolveAndroidDevHost("192.168.2.27", "linux", run),
    "192.168.2.27",
  );
});

await test("resolveAndroidDevHost detects the default-route IPv4 on Linux", () => {
  const calls: string[][] = [];
  const host = resolveAndroidDevHost(undefined, "linux", (command, args) => {
    calls.push([command, ...args]);
    return "1.1.1.1 via 192.168.2.1 dev ens18 src 192.168.2.27 uid 1000\n";
  });

  assert.equal(host, "192.168.2.27");
  assert.deepEqual(calls, [["ip", "-4", "route", "get", "1.1.1.1"]]);
});

await test("resolveAndroidDevHost rejects Linux route output without a source address", () => {
  assert.throws(
    () =>
      resolveAndroidDevHost(
        undefined,
        "linux",
        () => "1.1.1.1 via 192.168.2.1 dev ens18\n",
      ),
    /Set TAURI_DEV_HOST/,
  );
});

await test("resolveAndroidDevHost resolves the default interface IPv4 on macOS", () => {
  const calls: string[][] = [];
  const outputs = [
    "   route to: 1.1.1.1\ndestination: default\n    gateway: 192.168.2.1\n  interface: en0\n",
    "192.168.2.27\n",
  ];
  const host = resolveAndroidDevHost(undefined, "darwin", (command, args) => {
    calls.push([command, ...args]);
    const output = outputs.shift();
    if (output === undefined) throw new Error("unexpected extra command");
    return output;
  });

  assert.equal(host, "192.168.2.27");
  assert.deepEqual(calls, [
    ["route", "-n", "get", "1.1.1.1"],
    ["ipconfig", "getifaddr", "en0"],
  ]);
});

await test("resolveAndroidDevHost rejects unsupported platforms without probing the network", () => {
  const run = () => {
    throw new Error("network detection must not run");
  };

  assert.throws(
    () => resolveAndroidDevHost(undefined, "win32", run),
    /Set TAURI_DEV_HOST/,
  );
});

await test("parseAdbDevices keeps only ready Android devices", () => {
  assert.deepEqual(
    parseAdbDevices(`List of devices attached
emulator-5554 device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64
emulator-5556 offline transport_id:2
phone-123 unauthorized usb:1-1

`),
    [{ serial: "emulator-5554", state: "device" }],
  );
});

await test("selectPhysicalAndroidTarget selects the current Motorola among other devices", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "other-phone", state: "device" as const },
    { serial: "motorola-phone", state: "device" as const },
  ];
  const identities = new Map([
    [
      "other-phone",
      {
        manufacturer: "Google",
        model: "Pixel 9",
        product: "tokay",
        abi: "arm64-v8a",
      },
    ],
    [
      "motorola-phone",
      {
        manufacturer: "motorola",
        model: "moto g85 5G",
        product: "malmo_gen",
        abi: "arm64-v8a",
      },
    ],
  ]);

  assert.equal(
    selectPhysicalAndroidTarget(devices, identities, {
      manufacturer: "motorola",
      model: "moto g85 5G",
      product: "malmo_gen",
      abi: "arm64-v8a",
    }),
    "motorola-phone",
  );
});

await test("selectPhysicalAndroidTarget rejects a different physical phone", () => {
  const devices = [{ serial: "other-phone", state: "device" as const }];
  const identities = new Map([
    [
      "other-phone",
      {
        manufacturer: "Google",
        model: "Pixel 9",
        product: "tokay",
        abi: "arm64-v8a",
      },
    ],
  ]);

  assert.equal(
    selectPhysicalAndroidTarget(devices, identities, {
      manufacturer: "motorola",
      model: "moto g85 5G",
      product: "malmo_gen",
      abi: "arm64-v8a",
    }),
    null,
  );
});

await test("selectRunningEmulator honors the requested ready emulator", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "emulator-5556", state: "device" as const },
  ];

  assert.equal(
    selectRunningEmulator(devices, "emulator-5556"),
    "emulator-5556",
  );
});

await test("selectRunningAvd finds the emulator using the requested AVD", () => {
  const devices = [
    { serial: "phone-123", state: "device" as const },
    { serial: "emulator-5554", state: "device" as const },
    { serial: "emulator-5556", state: "device" as const },
  ];

  assert.equal(
    selectRunningAvd(
      devices,
      new Map([
        ["emulator-5554", "Pixel_Tablet"],
        ["emulator-5556", "CorrePlatano_Pixel_9_API_36"],
      ]),
      "CorrePlatano_Pixel_9_API_36",
    ),
    "emulator-5556",
  );
});

await test("selectAvdName rejects an unavailable requested virtual device", () => {
  assert.throws(
    () => selectAvdName(["Pixel_9", "Pixel_Tablet"], "Missing_AVD"),
    /Missing_AVD.*Pixel_9, Pixel_Tablet/,
  );
});

await test("selectAvdName uses the first available virtual device by default", () => {
  assert.equal(selectAvdName(["Pixel_9", "Pixel_Tablet"]), "Pixel_9");
});

await test("selectAndroidBuildTarget defaults to ARM64 for physical phones", () => {
  assert.equal(selectAndroidBuildTarget(), "aarch64");
});

await test("selectAndroidBuildTarget accepts the x86_64 emulator ABI", () => {
  assert.equal(selectAndroidBuildTarget("x86_64"), "x86_64");
});

await test("selectAndroidBuildTarget detects an x86_64 Android device", () => {
  assert.equal(selectAndroidBuildTarget(undefined, "x86_64"), "x86_64");
});

await test("selectAndroidBuildTarget rejects an unsupported device ABI", () => {
  assert.throws(
    () => selectAndroidBuildTarget(undefined, "armeabi-v7a"),
    /Unsupported Android device ABI "armeabi-v7a".*arm64-v8a, x86_64/,
  );
});

await test("selectAndroidBuildTarget rejects unsupported Android ABIs", () => {
  assert.throws(
    () => selectAndroidBuildTarget("mips"),
    /Unsupported Android build target "mips".*aarch64, x86_64/,
  );
});

await test("selectApkPath prefers the universal application APK", () => {
  assert.equal(
    selectApkPath([
      "/build/app-arm64-v8a-debug.apk",
      "/build/app-universal-debug.apk",
      "/build/app-debug-androidTest.apk",
    ]),
    "/build/app-universal-debug.apk",
  );
});

await test("selectApkPath accepts one architecture-specific application APK", () => {
  assert.equal(
    selectApkPath([
      "/build/app-debug-androidTest.apk",
      "/build/app-arm64-v8a-debug.apk",
    ]),
    "/build/app-arm64-v8a-debug.apk",
  );
});

await test("selectApkPath rejects an empty application artifact set", () => {
  assert.throws(
    () => selectApkPath(["/build/app-debug-androidTest.apk"]),
    /No installable Android APK/,
  );
});

await test("selectDeviceSerial honors a configured ready device", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "phone-123", state: "device" as const },
  ];

  assert.equal(selectDeviceSerial(devices, "phone-123"), "phone-123");
});

await test("selectDeviceSerial uses the only ready device", () => {
  const devices = [{ serial: "emulator-5554", state: "device" as const }];

  assert.equal(selectDeviceSerial(devices), "emulator-5554");
});

await test("selectLatestVersionPath chooses the newest installed Android NDK", () => {
  assert.equal(
    selectLatestVersionPath([
      "/sdk/ndk/27.0.12077973",
      "/sdk/ndk/26.3.11579264",
      "/sdk/ndk/27.1.12297006",
    ]),
    "/sdk/ndk/27.1.12297006",
  );
});
