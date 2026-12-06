# Blockland

    web/          the game (host this folder as your website; also packed into the APK)
    src-tauri/    Rust wrapper (no server, just shows web/index.html)
    android/      full screen activity
    .github/      builds the APK on GitHub

Website and app both connect to wss://blockland-ku3v.onrender.com (WS_URL in web/index.html).

## Get the APK
1. Create a GitHub repository and upload everything in this folder, including `.github`.
   Use the branch `main`.
2. Open the **Actions** tab, then the **Build APK** run.
3. When it is green, download **Blockland-apk**, unzip it, and install `Blockland.apk`
   (Android asks you to allow installs from unknown sources).

## Keep the same signing key (needed to update without uninstalling)
Without this, each build gets a new temporary key.

    keytool -genkeypair -keystore release.jks -alias blockland -keyalg RSA -keysize 2048 -validity 10000
    base64 -w0 release.jks

In the repository: Settings > Secrets and variables > Actions, add `KEYSTORE_BASE64`
(the base64 output) and `KEYSTORE_PASSWORD`. Back up release.jks and never commit it.

## Updating the game
Edit `web/index.html`, redeploy the website, and push to rebuild the APK.
Installed apps keep their old copy until the new APK is installed.
