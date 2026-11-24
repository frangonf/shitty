import { spawnSync } from "node:child_process";

import {
  type AndroidBuildTarget,
  parseAdbDevices,
  redactAndroidDeviceSerial,
  selectAndroidBuildTarget,
  selectPhysicalAndroidTarget,
} from "./android-tooling.ts";

const APP_ID = "com.frangonf.shitty";
const MAIN_ACTIVITY = `${APP_ID}/.MainActivity`;
const adb = process.env.ADB_BINARY ?? "adb";

function capture(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      (result.stderr || result.stdout).trim() || `${command} failed.`,
    );
  }
  return result.stdout.trim();
}

function captureForTarget(serial: string, args: string[]): string {
  const result = spawnSync(adb, ["-s", serial, ...args], {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error("Failed to query the selected Android phone.");
  }
  return result.stdout.trim();
}

function runBuild(target: AndroidBuildTarget) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SHITTY_ANDROID_TARGET: target,
  };
  delete env.ANDROID_SERIAL;
  const result = spawnSync("mise", ["run", "build:android"], {
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("build:android failed.");
}

function runForTarget(serial: string, command: string, args: string[]) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      ANDROID_SERIAL: serial,
    },
    maxBuffer: 50 * 1024 * 1024,
  });
  process.stdout.write(redactAndroidDeviceSerial(result.stdout ?? "", serial));
  process.stderr.write(redactAndroidDeviceSerial(result.stderr ?? "", serial));
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed for the selected Android phone.`);
  }
}

const devices = parseAdbDevices(capture(adb, ["devices"]));
const preferredSerial = process.env.ANDROID_SERIAL?.trim();
const serial = selectPhysicalAndroidTarget(devices, preferredSerial);
if (!serial) {
  throw new Error(
    preferredSerial
      ? "ANDROID_SERIAL does not select a ready physical Android phone. Check adb devices."
      : "Connect one ready Android phone or set ANDROID_SERIAL to choose among multiple phones.",
  );
}

const abi = captureForTarget(serial, [
  "shell",
  "getprop",
  "ro.product.cpu.abi",
]);
if (!abi) throw new Error("The selected Android phone did not report its ABI.");

runBuild(selectAndroidBuildTarget(undefined, abi));
runForTarget(serial, process.execPath, ["scripts/android-install.ts"]);
runForTarget(serial, adb, ["-s", serial, "shell", "am", "force-stop", APP_ID]);
runForTarget(serial, adb, [
  "-s",
  serial,
  "shell",
  "am",
  "start",
  "-W",
  "-n",
  MAIN_ACTIVITY,
]);
const pid = captureForTarget(serial, ["shell", "pidof", APP_ID]);
if (!pid) {
  throw new Error(
    "shitty did not remain running on the selected Android phone.",
  );
}

console.log(
  `App installed, cold-launched, and verified on the selected Android phone (${abi}).`,
);
