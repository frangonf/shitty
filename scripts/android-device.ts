import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  parseAdbDevices,
  selectAvdName,
  selectDeviceSerial,
  selectRunningAvd,
  selectRunningEmulator,
} from "./android-tooling.ts";

const printSerialOnly = process.argv.includes("--print-serial");
const headless =
  process.argv.includes("--headless") ||
  process.env.SHITTY_ANDROID_HEADLESS === "1" ||
  (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);
const timeoutSeconds = Number(
  process.env.SHITTY_ANDROID_BOOT_TIMEOUT_SECONDS ?? "240",
);
const adb = process.env.ADB_BINARY ?? "adb";

function log(message: string) {
  const output = printSerialOnly ? process.stderr : process.stdout;
  output.write(`${message}\n`);
}

function run(
  command: string,
  args: string[],
  options: { allowFailure?: boolean } = {},
): string {
  const result = spawnSync(command, args, { encoding: "utf8" });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`,
    );
  }

  return result.stdout.trim();
}

function readyDevices() {
  return parseAdbDevices(run(adb, ["devices"]));
}

function runningAvdNames(devices: ReturnType<typeof readyDevices>) {
  return new Map(
    devices
      .filter(({ serial }) => serial.startsWith("emulator-"))
      .map(({ serial }) => {
        const name = run(adb, ["-s", serial, "emu", "avd", "name"], {
          allowFailure: true,
        })
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line && line !== "OK");
        return [serial, name ?? ""] as const;
      }),
  );
}

async function wait(milliseconds: number) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForBoot(serial: string) {
  const deadline = Date.now() + timeoutSeconds * 1_000;

  while (Date.now() < deadline) {
    const bootCompleted = run(
      adb,
      ["-s", serial, "shell", "getprop", "sys.boot_completed"],
      { allowFailure: true },
    );

    if (bootCompleted === "1") {
      run(adb, ["-s", serial, "shell", "input", "keyevent", "82"], {
        allowFailure: true,
      });
      return;
    }

    await wait(2_000);
  }

  throw new Error(
    `Android device ${serial} did not finish booting within ${timeoutSeconds} seconds.`,
  );
}

const preferredSerial = process.env.ANDROID_SERIAL;
const requestedAvd = process.env.SHITTY_ANDROID_AVD;
const initialDevices = readyDevices();
let serial = preferredSerial
  ? selectDeviceSerial(initialDevices, preferredSerial)
  : requestedAvd
    ? selectRunningAvd(
        initialDevices,
        runningAvdNames(initialDevices),
        requestedAvd,
      )
    : (selectDeviceSerial(initialDevices) ??
      selectRunningEmulator(initialDevices));

if (preferredSerial && !serial) {
  throw new Error(
    `ANDROID_SERIAL=${preferredSerial} is not a ready device. Check "adb devices".`,
  );
}

if (!serial) {
  const sdkRoot = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const emulator = sdkRoot ? join(sdkRoot, "emulator", "emulator") : "";

  if (!emulator || !existsSync(emulator)) {
    throw new Error(
      "The Android emulator binary was not found. Run mise run android:avd:init.",
    );
  }

  const availableAvds = run(emulator, ["-list-avds"])
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean);
  const avd = selectAvdName(availableAvds, requestedAvd);

  if (!avd) {
    throw new Error(
      "No Android virtual device is configured. Run mise run android:avd:init.",
    );
  }

  const emulatorArgs = ["-avd", avd, "-no-snapshot-save"];
  if (headless) {
    emulatorArgs.push("-no-window", "-no-audio", "-no-boot-anim");
  }

  log(
    `Starting Android virtual device ${avd}${headless ? " headlessly" : ""}...`,
  );
  const child = spawn(emulator, emulatorArgs, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const deadline = Date.now() + timeoutSeconds * 1_000;
  while (Date.now() < deadline && !serial) {
    await wait(2_000);
    const devices = readyDevices();
    serial = requestedAvd
      ? selectRunningAvd(devices, runningAvdNames(devices), requestedAvd)
      : selectRunningEmulator(devices);
  }

  if (!serial) {
    throw new Error(
      `No ready Android emulator appeared within ${timeoutSeconds} seconds.`,
    );
  }
}

await waitForBoot(serial);

if (printSerialOnly) {
  process.stdout.write(serial);
} else {
  log(`Android device ${serial} is ready.`);
}
