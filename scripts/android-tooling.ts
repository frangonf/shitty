import { join } from "node:path";

export interface AndroidDevice {
  serial: string;
  state: "device";
}

export type AndroidBuildTarget = "aarch64" | "x86_64";

export interface AndroidDeviceIdentity {
  manufacturer: string;
  model: string;
  product: string;
  abi: string;
}

export function resolveAndroidAvdHome(
  configuredHome: string | undefined,
  xdgConfigHome: string | undefined,
  home: string,
): string {
  return configuredHome ?? join(xdgConfigHome ?? home, ".android", "avd");
}

export type CommandRunner = (command: string, args: string[]) => string;

export function redactAndroidDeviceSerial(
  output: string,
  serial: string,
): string {
  return output.replaceAll(serial, "[redacted-device]");
}

export function resolveAndroidDevHost(
  configuredHost: string | undefined,
  platform: string,
  run: CommandRunner,
): string {
  const configured = configuredHost?.trim();
  if (configured) {
    return configured;
  }

  if (platform === "linux") {
    const sourceAddress = run("ip", ["-4", "route", "get", "1.1.1.1"]).match(
      /\bsrc (\d{1,3}(?:\.\d{1,3}){3})\b/,
    )?.[1];
    if (sourceAddress) {
      return sourceAddress;
    }
  } else if (platform === "darwin") {
    const networkInterface = run("route", ["-n", "get", "1.1.1.1"]).match(
      /^\s*interface: (\S+)\s*$/m,
    )?.[1];
    const interfaceAddress = networkInterface
      ? run("ipconfig", ["getifaddr", networkInterface]).trim()
      : "";
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(interfaceAddress)) {
      return interfaceAddress;
    }
  }

  throw new Error(
    `Could not detect this machine's LAN IPv4 on ${platform}. Set TAURI_DEV_HOST to the address the phone can reach over Wi-Fi and rerun.`,
  );
}

export function selectAndroidBuildTarget(
  requestedTarget?: string,
  deviceAbi?: string,
): AndroidBuildTarget {
  let target = requestedTarget;
  if (!target) {
    if (!deviceAbi || deviceAbi === "arm64-v8a") {
      target = "aarch64";
    } else if (deviceAbi === "x86_64") {
      target = "x86_64";
    } else {
      throw new Error(
        `Unsupported Android device ABI "${deviceAbi}". Expected one of: arm64-v8a, x86_64.`,
      );
    }
  }

  if (target === "aarch64" || target === "x86_64") {
    return target;
  }

  throw new Error(
    `Unsupported Android build target "${target}". Expected one of: aarch64, x86_64.`,
  );
}

export function parseAdbDevices(output: string): AndroidDevice[] {
  return output
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([, state]) => state === "device")
    .map(([serial, state]) => ({ serial, state: state as "device" }));
}

export function selectPhysicalAndroidTarget(
  devices: AndroidDevice[],
  identities: ReadonlyMap<string, AndroidDeviceIdentity>,
  expected: AndroidDeviceIdentity,
): string | null {
  const normalized = (value: string) => value.trim().toLowerCase();
  const matches = devices.filter(({ serial }) => {
    if (serial.startsWith("emulator-")) return false;
    const identity = identities.get(serial);
    return (
      identity !== undefined &&
      normalized(identity.manufacturer) === normalized(expected.manufacturer) &&
      normalized(identity.model) === normalized(expected.model) &&
      normalized(identity.product) === normalized(expected.product) &&
      normalized(identity.abi) === normalized(expected.abi)
    );
  });

  return matches.length === 1 ? matches[0].serial : null;
}

export function selectRunningAvd(
  devices: AndroidDevice[],
  avdNames: ReadonlyMap<string, string>,
  requestedAvd: string,
): string | null {
  return (
    devices.find(
      ({ serial }) =>
        serial.startsWith("emulator-") && avdNames.get(serial) === requestedAvd,
    )?.serial ?? null
  );
}

export function selectRunningEmulator(
  devices: AndroidDevice[],
  preferredSerial?: string,
): string | null {
  const emulators = devices.filter(({ serial }) =>
    serial.startsWith("emulator-"),
  );

  if (preferredSerial) {
    return (
      emulators.find(({ serial }) => serial === preferredSerial)?.serial ?? null
    );
  }

  return emulators[0]?.serial ?? null;
}

export function selectDeviceSerial(
  devices: AndroidDevice[],
  preferredSerial?: string,
): string | null {
  if (preferredSerial) {
    return (
      devices.find(({ serial }) => serial === preferredSerial)?.serial ?? null
    );
  }

  return devices.length === 1 ? devices[0].serial : null;
}

export function selectLatestVersionPath(paths: string[]): string | null {
  return (
    paths
      .toSorted((left, right) =>
        left.localeCompare(right, undefined, { numeric: true }),
      )
      .at(-1) ?? null
  );
}

export function selectAvdName(
  availableAvds: string[],
  requestedAvd?: string,
): string | null {
  if (requestedAvd && !availableAvds.includes(requestedAvd)) {
    throw new Error(
      `Requested Android AVD "${requestedAvd}" was not found. Available AVDs: ${availableAvds.join(", ") || "none"}.`,
    );
  }

  return requestedAvd ?? availableAvds[0] ?? null;
}

export function selectApkPath(paths: string[]): string {
  const applicationApks = paths.filter((path) => !path.includes("androidTest"));

  if (applicationApks.length === 0) {
    throw new Error(
      "No installable Android APK was produced by the Tauri build.",
    );
  }

  return (
    applicationApks.find((path) => path.includes("universal")) ??
    applicationApks[0]
  );
}
