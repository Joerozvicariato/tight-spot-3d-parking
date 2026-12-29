# Tight Spot 3D — 3D Parking Simulator

A 3D parking game built with [Three.js](https://threejs.org/) and packaged for Android with [Capacitor](https://capacitorjs.com/). Park your car in the marked space, beat the clock, avoid hits, and earn coins.

## Features

- Real-time 3D city parking lot with buildings, parked cars, and cones
- Chase camera, arcade car physics (throttle / brake / steer / handbrake)
- HUD: course name, hits counter, coin balance, star rating, speedometer, gear + hold timer
- Star rating and coin rewards per level (`localStorage` persistence)
- Web Audio engine sound + crash/chime SFX; audio auto-pauses in the background
- Landscape-locked, keep-screen-on Android app with touch controls
- Safe-area insets so the HUD is never clipped by notches

## Controls

| Input | Action |
| --- | --- |
| `W` / `↑` | Throttle |
| `S` / `↓` | Brake / Reverse |
| `A` / `←` | Steer left |
| `D` / `→` | Steer right |
| `Space` | Handbrake |
| `R` | Retry (after parking or failing) |

On Android, on-screen touch buttons are shown automatically.

## Development

```bash
npm install
npm run dev        # Vite dev server
npm run build      # production build -> dist/
npm run sync       # copy dist/ into the Android project
```

## Download the APK (Android)

Every push to `main` and every `v*` tag builds a debug APK in GitHub Actions.

### Option A — GitHub Releases (easiest)

1. Push a tag: `git tag v1.0.0 && git push origin v1.0.0`
2. Wait for the **Android APK** workflow to finish (Actions tab).
3. Open **Releases** → download `app-debug.apk` from the release.

### Option B — Actions Artifacts

1. Open the repo's **Actions** tab → latest **Android APK** run.
2. Scroll to **Artifacts** → download `tight-spot-3d-apk` (contains `app-debug.apk`).

### Installing on your phone

1. Transfer `app-debug.apk` to the phone (download directly in the phone's browser, or via USB/Drive).
2. Open the file. Android will warn about installing from unknown sources — allow it for your browser/files app when prompted.
3. Install, then launch **Tight Spot 3D**. The game is locked to landscape.

> The APK is a **debug** build signed with the debug keystore — fine for personal use and sideloading, not for the Play Store.

## Project layout

```
index.html              # HUD + touch controls
src/main.js             # Game (Three.js scene, physics, collisions, audio)
src/style.css           # HUD styling with safe-area insets
capacitor.config.json   # appId com.joeroz.tightspot3d, webDir dist
android/                # Capacitor Android project (Gradle wrapper included)
.github/workflows/      # android-apk.yml — CI APK builds + releases
```

## Publishing to GitHub

```bash
git remote add origin https://github.com/<your-username>/tight-spot-3d-parking.git
git push -u origin main
git tag v1.0.0 && git push origin v1.0.0   # triggers the release APK build
```
