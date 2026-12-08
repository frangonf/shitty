import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The Tauri CLI refuses to build when the `tauri` crate and `@tauri-apps/api`
// differ by major or minor version. Dependabot only proposes patch updates for
// these packages, so minor and major versions move together by hand. This
// check fails CI whenever the two halves drift apart for any other reason.

const API_PACKAGE = "@tauri-apps/api";
const CRATE = "tauri";

export interface TauriVersions {
  /** `@tauri-apps/api` version pinned in package.json. */
  api: string;
  /** `tauri` version requirement in src-tauri/Cargo.toml. */
  crate: string;
  /** `tauri` version resolved by src-tauri/Cargo.lock, or null when absent. */
  locked: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Reduces a version or Cargo requirement to its `major.minor` line. */
export function minorLine(version: string, source: string): string {
  const match = version
    .trim()
    .match(/^[=><~^]*\s*v?(\d+)\.(\d+)(?:[.\-+][0-9A-Za-z.+-]*)?$/);
  if (!match) {
    throw new Error(
      `${source}: "${version}" does not pin a major.minor version`,
    );
  }
  return `${match[1]}.${match[2]}`;
}

/** Returns the body of a `[name]` table in a TOML document. */
function table(toml: string, name: string): string {
  const lines = toml.split("\n");
  const start = lines.findIndex((line) => line.trim() === `[${name}]`);
  if (start === -1) throw new Error(`Cargo.toml: missing [${name}] table`);
  const end = lines.findIndex(
    (line, index) => index > start && line.trim().startsWith("["),
  );
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** Reads the version requirement of a direct dependency in `[dependencies]`. */
export function cargoDependency(toml: string, crate: string): string {
  const line = table(toml, "dependencies")
    .split("\n")
    .find((candidate) =>
      new RegExp(`^${escapeRegExp(crate)}\\s*=`).test(candidate),
    );
  const requirement =
    line?.match(/\bversion\s*=\s*"([^"]+)"/)?.[1] ??
    line?.match(/^\S+\s*=\s*"([^"]+)"/)?.[1];
  if (!requirement) {
    throw new Error(
      `src-tauri/Cargo.toml: ${crate} is not a direct dependency with an inline version`,
    );
  }
  return requirement;
}

/** Resolved version of a crate in Cargo.lock, or null when it is absent. */
export function cargoLockVersion(lock: string, crate: string): string | null {
  const entry = lock
    .split("[[package]]")
    .find((block) =>
      new RegExp(`^name = "${escapeRegExp(crate)}"$`, "m").test(block),
    );
  return entry?.match(/^version = "([^"]+)"$/m)?.[1] ?? null;
}

export function readTauriVersions(
  root: URL = new URL("../", import.meta.url),
): TauriVersions {
  const manifest = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const api =
    (manifest.dependencies ?? {})[API_PACKAGE] ??
    (manifest.devDependencies ?? {})[API_PACKAGE];
  if (!api) {
    throw new Error(`package.json: ${API_PACKAGE} is not a direct dependency`);
  }
  return {
    api,
    crate: cargoDependency(
      readFileSync(new URL("src-tauri/Cargo.toml", root), "utf8"),
      CRATE,
    ),
    locked: cargoLockVersion(
      readFileSync(new URL("src-tauri/Cargo.lock", root), "utf8"),
      CRATE,
    ),
  };
}

/** Explains why the Tauri halves cannot build together, or null when they agree. */
export function describeMismatch({
  api,
  crate,
  locked,
}: TauriVersions): string | null {
  if (locked === null) {
    return `src-tauri/Cargo.lock does not resolve ${CRATE}; run cargo update -p ${CRATE} and commit the lockfile.`;
  }
  const apiLine = minorLine(api, `package.json ${API_PACKAGE}`);
  const crateLine = minorLine(crate, `src-tauri/Cargo.toml ${CRATE}`);
  const lockedLine = minorLine(locked, `src-tauri/Cargo.lock ${CRATE}`);
  if (apiLine === crateLine && apiLine === lockedLine) return null;
  return [
    `${API_PACKAGE} ${api} and the ${CRATE} crate ${crate} (Cargo.lock ${locked}) are not on the same major.minor line.`,
    "The Tauri CLI refuses to build when they differ by minor version: bump both together in one pull request.",
    "See docs/dependency-maintenance.md.",
  ].join("\n");
}

function main(): void {
  const argument = process.argv[2];
  const root = argument
    ? pathToFileURL(argument.replace(/\/?$/, "/"))
    : undefined;
  try {
    const versions = readTauriVersions(root);
    const mismatch = describeMismatch(versions);
    if (mismatch) {
      console.error(`error: ${mismatch}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      `${API_PACKAGE} ${versions.api} and ${CRATE} ${versions.locked} share major.minor ${minorLine(versions.api, API_PACKAGE)}.`,
    );
  } catch (error) {
    console.error(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

if (import.meta.main) main();
