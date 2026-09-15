import { spawnSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { resolve } from "node:path";

import {
  parseAdbDevices,
  selectApkPath,
  selectDeviceSerial,
} from "./android-tooling.ts";

const adb = process.env.ADB_BINARY ?? "adb";
const outputDirectory = resolve(
  process.argv[2] ?? "src-tauri/gen/android/app/build/outputs/apk",
);

if (!existsSync(outputDirectory)) {
  throw new Error(
    `Android APK output directory ${outputDirectory} does not exist. Run mise run build:android first.`,
  );
}

const apk = selectApkPath(
  globSync("**/*.apk", { cwd: outputDirectory })
    .map((path) => resolve(outputDirectory, path))
    .toSorted(),
);
const devicesResult = spawnSync(adb, ["devices"], { encoding: "utf8" });

if (devicesResult.error) {
  throw devicesResult.error;
}

if (devicesResult.status !== 0) {
  throw new Error(devicesResult.stderr.trim() || "adb devices failed.");
}

const devices = parseAdbDevices(devicesResult.stdout);
const serial = selectDeviceSerial(devices, process.env.ANDROID_SERIAL);

if (!serial) {
  const detail =
    devices.length === 0
      ? "No ready Android device is connected."
      : "More than one Android device is ready; set ANDROID_SERIAL.";
  throw new Error(detail);
}

const installResult = spawnSync(adb, ["-s", serial, "install", "-r", apk], {
  stdio: "inherit",
});

if (installResult.error) {
  throw installResult.error;
}

if (installResult.status !== 0) {
  throw new Error(`Failed to install ${apk} on ${serial}.`);
}

console.log(`Installed ${apk} on ${serial}.`);
