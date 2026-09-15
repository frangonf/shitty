import { spawnSync } from "node:child_process";

import { resolveAndroidDevHost } from "./android-tooling.ts";

const host = resolveAndroidDevHost(
  process.env.TAURI_DEV_HOST,
  process.platform,
  (command, args) => {
    const result = spawnSync(command, args, { encoding: "utf8" });

    if (result.error) {
      throw result.error;
    }

    if (result.status !== 0) {
      throw new Error(
        `${command} ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`,
      );
    }

    return result.stdout;
  },
);

process.stdout.write(host);
