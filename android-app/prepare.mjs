// Builds the Focus Tasks Android app's settings. Run by GitHub Actions (.github/workflows/android.yml).
//   node prepare.mjs config   → capacitor.config.json (the app loads the live web app from GitHub Pages)
//   node prepare.mjs android  → after "cap add android": sign-in link, keyboard behavior, icons, version
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const step = process.argv[2];
const SCHEME = "focustasks"; // must match native.js (focustasks://auth) and the Azure redirect URI

function siteUrl() {
  if (process.env.FOCUS_SITE_URL) return process.env.FOCUS_SITE_URL.replace(/\/?$/, "/");
  const repo = process.env.GITHUB_REPOSITORY || "";
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error("Set FOCUS_SITE_URL (e.g. https://you.github.io/repo/).");
  return name.toLowerCase() === `${owner.toLowerCase()}.github.io`
    ? `https://${owner.toLowerCase()}.github.io/`
    : `https://${owner.toLowerCase()}.github.io/${name}/`;
}

if (step === "config") {
  const url = siteUrl();
  const config = {
    appId: "com.stoltzfus.focustasks",
    appName: "Focus Tasks",
    webDir: "www",
    server: { url, errorPath: "offline.html", androidScheme: "https" },
    plugins: { CapacitorHttp: { enabled: false } },
    android: { allowMixedContent: false }
  };
  fs.writeFileSync(path.join(here, "capacitor.config.json"), JSON.stringify(config, null, 2));
  console.log("capacitor.config.json → " + url);
} else if (step === "android") {
  const main = path.join(here, "android/app/src/main");
  const manifestPath = path.join(main, "AndroidManifest.xml");
  let m = fs.readFileSync(manifestPath, "utf8");
  // Sign-in comes back to the app at focustasks://auth.
  if (!m.includes(`android:scheme="${SCHEME}"`)) {
    const filter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${SCHEME}" android:host="auth" />
            </intent-filter>
`;
    const i = m.indexOf("</activity>");
    if (i < 0) throw new Error("No <activity> in AndroidManifest.xml");
    m = m.slice(0, i) + filter + "        " + m.slice(i);
  }
  // The keyboard pushes the page up instead of covering the text box.
  if (!m.includes("windowSoftInputMode")) m = m.replace(/<activity\b/, '<activity android:windowSoftInputMode="adjustResize"');
  // Task notifications: the alarm, the background check, and starting again after the phone restarts.
  if (!m.includes(".ReminderReceiver")) {
    m = m.replace("</application>", `
        <receiver android:name=".ReminderReceiver" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
            </intent-filter>
        </receiver>
        <service android:name=".ReminderSync" android:exported="false" android:permission="android.permission.BIND_JOB_SERVICE" />
    </application>`);
    m = m.replace("</manifest>", `    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.USE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.VIBRATE" />
</manifest>`);
  }
  // The sign-in stays on this phone: never in Android's cloud backup.
  m = m.replace('android:allowBackup="true"', 'android:allowBackup="false"');
  fs.writeFileSync(manifestPath, m);

  // Icons and launch screen.
  const copy = (from, to) => {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isDirectory()) { fs.mkdirSync(b, { recursive: true }); copy(a, b); } else fs.copyFileSync(a, b);
    }
  };
  copy(path.join(here, "res"), path.join(main, "res"));

  // The app's own Android code (task notifications).
  const java = path.join(main, "java/com/stoltzfus/focustasks");
  if (!fs.existsSync(path.join(java, "MainActivity.java"))) throw new Error("MainActivity.java isn't where it should be: " + java);
  copy(path.join(here, "java"), java);

  // Each build gets a higher version number, so it installs over the last one.
  const gradlePath = path.join(here, "android/app/build.gradle");
  let g = fs.readFileSync(gradlePath, "utf8");
  const run = parseInt(process.env.GITHUB_RUN_NUMBER || "1", 10);
  g = g.replace(/versionCode\s+\d+/, `versionCode ${run}`).replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
  // Android's style checker isn't needed for a private app.
  if (!g.includes("checkReleaseBuilds")) g = g.replace(/^android \{/m, "android {\n    lint { checkReleaseBuilds false }");
  fs.writeFileSync(gradlePath, g);
  console.log("Android project patched (version 1.0." + run + ")");
} else {
  console.error("Usage: node prepare.mjs config|android");
  process.exit(1);
}
