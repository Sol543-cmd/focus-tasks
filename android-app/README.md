# Focus Tasks for Android

A small app around the Focus Tasks web app. It loads the live site from GitHub Pages, so web updates
reach the app on their own. The app only needs rebuilding when something in this folder changes.

Why: inside the app, Microsoft gives a 90-day sign-in that renews every time you use it (a web page only
gets about a day), so you stay signed in.

## One-time setup

1. **Azure** (portal.azure.com → App registrations → your Focus app → Authentication):
   Add a platform → **Mobile and desktop applications** (the generic card, not "Android") →
   custom redirect URI: `focustasks://auth` → Configure. Keep the existing web (SPA) entry.
2. **GitHub secrets** (this repository → Settings → Secrets and variables → Actions → New repository secret):
   - `FOCUS_KEYSTORE`: the long line from FocusTasks-android-signing-key.txt
   - `FOCUS_KEYSTORE_PASSWORD`: the password from the same file
   Keep that file and FocusTasks-android.keystore somewhere safe, out of the repository. Every update must be
   signed with the same key, or it won't install over the old app.
3. Optional: if your site isn't at `https://<you>.github.io/<this repo>/`, add a repository **variable**
   `FOCUS_SITE_URL` with the right address.

## Building

Uploading anything in `android-app/` (or the workflow) starts a build. You can also run it by hand:
Actions → Build Focus Tasks Android app → Run workflow. It takes about 5 minutes.

Install on the phone: open
`https://github.com/<you>/<this repo>/releases/latest/download/FocusTasks.apk` in Chrome → allow installs
from Chrome → if Play Protect warns, More details → Install anyway.

## Notifications

`java/` is the app's own Android code: the phone sets its own alarms from your tasks, and looks at OneDrive about
every half hour with the app closed (it only reads). Turn them on per device: ⋯ → Notifications.

## Inside the app

- Sign in once; it lasts. If Microsoft ever does want a check, tap Reconnect.
- Printing and Google Calendar connecting work only in the web version (Chrome). Your work calendar
  from Focus shows in the app as usual.
