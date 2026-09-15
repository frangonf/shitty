import { homedir } from "node:os";

import { resolveAndroidAvdHome } from "./android-tooling.ts";

process.stdout.write(
  resolveAndroidAvdHome(
    process.env.ANDROID_AVD_HOME,
    process.env.XDG_CONFIG_HOME,
    homedir(),
  ),
);
