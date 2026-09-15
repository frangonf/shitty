import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { configureGeneratedAndroidProject } from "./android-manifest.ts";
import {
  resolveAndroidAvdHome,
  selectLatestVersionPath,
} from "./android-tooling.ts";

const [, , command, ...args] = process.argv;

if (!command) {
  throw new Error("Usage: node scripts/run-android.ts <command> [...args]");
}

const sdkRoot = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;

if (!sdkRoot || !existsSync(sdkRoot)) {
  throw new Error(
    "Set ANDROID_HOME or ANDROID_SDK_ROOT to an installed Android SDK.",
  );
}

const ndkRoot = join(sdkRoot, "ndk");
const installedNdks = existsSync(ndkRoot)
  ? readdirSync(ndkRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(ndkRoot, entry.name))
  : [];
const ndkHome = process.env.NDK_HOME ?? selectLatestVersionPath(installedNdks);

if (!ndkHome || !existsSync(ndkHome)) {
  throw new Error(
    `No Android NDK was found under ${ndkRoot}. Run mise run android:sdk.`,
  );
}

const pathEntries = [
  join(sdkRoot, "platform-tools"),
  join(sdkRoot, "emulator"),
  process.env.PATH,
].filter((entry): entry is string => Boolean(entry));
const avdHome = resolveAndroidAvdHome(
  process.env.ANDROID_AVD_HOME,
  process.env.XDG_CONFIG_HOME,
  homedir(),
);

configureGeneratedAndroidProject(process.cwd());

const result = spawnSync(command, args, {
  env: {
    ...process.env,
    ANDROID_AVD_HOME: avdHome,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    NDK_HOME: ndkHome,
    PATH: pathEntries.join(delimiter),
  },
  stdio: "inherit",
});

// `tauri android init` creates the ignored native project during this command.
configureGeneratedAndroidProject(process.cwd());

if (result.error) {
  throw result.error;
}

if (result.signal) {
  throw new Error(`${command} exited after receiving ${result.signal}.`);
}

process.exitCode = result.status ?? 1;
