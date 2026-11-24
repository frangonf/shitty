import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { selectLatestVersionPath } from "./android-tooling.ts";

const FIREBASE_CONFIG = "firebase/google-services.json";
const APK =
  "src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk";
const FIREBASE = ["exec", "firebase@15.34.1", "--", "firebase"];

type GoogleServices = {
  project_info?: { project_id?: string };
  client?: {
    client_info?: {
      mobilesdk_app_id?: string;
      android_client_info?: { package_name?: string };
    };
  }[];
};

export function firebaseAndroidApp(
  config: GoogleServices,
  packageName: string,
) {
  const projectId = config.project_info?.project_id?.trim();
  const appId = config.client
    ?.find(
      ({ client_info }) =>
        client_info?.android_client_info?.package_name === packageName,
    )
    ?.client_info?.mobilesdk_app_id?.trim();
  if (!projectId || !appId) {
    throw new Error(
      `No Firebase Android app for ${packageName} in ${FIREBASE_CONFIG}.`,
    );
  }
  return { projectId, appId };
}

export function assertFirebaseApk(badging: string, packageName: string): void {
  if (badging.match(/^package: name='([^']+)'/mu)?.[1] !== packageName) {
    throw new Error(`APK package does not match ${packageName}.`);
  }
  if (!/^native-code:.*'arm64-v8a'/mu.test(badging)) {
    throw new Error("The distribution APK must include arm64-v8a native code.");
  }
}

function distribute(): void {
  const account = process.env.SHITTY_FIREBASE_ACCOUNT?.trim();
  const testers = process.env.SHITTY_FIREBASE_TESTERS?.trim();
  const groups = process.env.SHITTY_FIREBASE_GROUPS?.trim();
  if (!account || (!testers && !groups)) {
    throw new Error(
      "Set SHITTY_FIREBASE_ACCOUNT and either SHITTY_FIREBASE_TESTERS or SHITTY_FIREBASE_GROUPS.",
    );
  }
  if (!existsSync(FIREBASE_CONFIG)) {
    throw new Error(
      `Put your personal project's Google Services config at ${FIREBASE_CONFIG}.`,
    );
  }
  const { identifier: packageName } = JSON.parse(
    readFileSync("src-tauri/tauri.conf.json", "utf8"),
  ) as { identifier: string };
  const { projectId, appId } = firebaseAndroidApp(
    JSON.parse(readFileSync(FIREBASE_CONFIG, "utf8")) as GoogleServices,
    packageName,
  );
  const target = [
    "--project",
    projectId,
    "--account",
    account,
    "--non-interactive",
  ];
  const firebaseEnv = { ...process.env };
  delete firebaseEnv.FIREBASE_TOKEN;
  delete firebaseEnv.GOOGLE_APPLICATION_CREDENTIALS;
  const apps = JSON.parse(
    execFileSync(
      "mise",
      [...FIREBASE, "apps:list", "ANDROID", ...target, "--json"],
      {
        encoding: "utf8",
        env: firebaseEnv,
      },
    ),
  ) as { result?: { appId: string; packageName: string }[] };
  if (
    !apps.result?.some(
      (app) => app.appId === appId && app.packageName === packageName,
    )
  ) {
    throw new Error(
      `Firebase project ${projectId} does not list the configured ${packageName} app.`,
    );
  }

  const sdkRoot = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const buildTools = sdkRoot && join(sdkRoot, "build-tools");
  const aapt =
    buildTools &&
    existsSync(buildTools) &&
    selectLatestVersionPath(
      readdirSync(buildTools)
        .map((version) => join(buildTools, version, "aapt"))
        .filter((path) => existsSync(path)),
    );
  if (!aapt)
    throw new Error(
      "Android build tools are missing. Run mise run android:sdk.",
    );

  execFileSync("mise", ["run", "build:android"], {
    env: {
      ...process.env,
      SHITTY_ANDROID_TARGET: "aarch64",
      VITE_SHITTY_TEST_HOST: "",
      VITE_SHITTY_TEST_USERNAME: "",
      VITE_SHITTY_TEST_PORT: "",
    },
    stdio: "inherit",
  });
  assertFirebaseApk(
    execFileSync(aapt, ["dump", "badging", APK], { encoding: "utf8" }),
    packageName,
  );

  const revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], {
    encoding: "utf8",
  }).trim();
  const checksum = createHash("sha256").update(readFileSync(APK)).digest("hex");
  const notes = `Shitty Android debug · ${revision}${dirty ? " (with local changes)" : ""}\nAPK SHA-256: ${checksum}`;
  execFileSync(
    "mise",
    [
      ...FIREBASE,
      "appdistribution:distribute",
      APK,
      ...target,
      "--app",
      appId,
      ...(testers ? ["--testers", testers] : []),
      ...(groups ? ["--groups", groups] : []),
      "--release-notes",
      notes,
    ],
    { env: firebaseEnv, stdio: "inherit" },
  );
}

if (import.meta.main) distribute();
