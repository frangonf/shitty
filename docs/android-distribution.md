# Distribute an Android test build

`mise run distribute:android` builds an ARM64 debug APK for phones and uploads
it to Firebase App Distribution. It does not need a connected device, a Play
Console account, or a Firebase Android SDK. Use it for trusted testers, not
production releases.

1. In your personal Firebase project, register `com.frangonf.shitty` and open
   **App Distribution → Get started**. The Spark plan is enough.
2. Save the project's `google-services.json` to
   `firebase/google-services.json` in this checkout. The file is ignored by
   Git. The task only reads the project ID and the matching Android app ID;
   it does not embed the file in the APK.
3. Install the [Firebase CLI](https://firebase.google.com/docs/cli) and add your
   personal Google account alongside the work login.

   ```sh
   firebase login:add you@example.com
   ```

4. Name the personal login and either tester emails or a Firebase group alias
   when distributing:

   ```sh
   SHITTY_FIREBASE_ACCOUNT=you@example.com \
   SHITTY_FIREBASE_TESTERS=you@example.com \
     mise run distribute:android
   ```

   You can also save these variables in the Git-ignored `.env.firebase` file.
   Explicit environment variables override the file. Use
   `SHITTY_FIREBASE_GROUPS` for comma-separated group aliases instead of or in
   addition to `SHITTY_FIREBASE_TESTERS`. There are no default recipients.
   The [distribution script](../scripts/android-distribute.ts) selects a pinned
   CLI and supplies the account explicitly.

The task checks the app registration before building and verifies the APK
package and ARM64 ABI before upload. Release notes identify the Git revision
and APK checksum. The build omits local Android test connection defaults. Use
the same debug signing key across builds to let testers update in place.
