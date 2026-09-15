import { selectAndroidBuildTarget } from "./android-tooling.ts";

process.stdout.write(
  selectAndroidBuildTarget(process.env.SHITTY_ANDROID_TARGET, process.argv[2]),
);
