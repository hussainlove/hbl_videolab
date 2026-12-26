# HBL VidEdit — Windows `.exe` Build Guide

Everything needed to package **HBL VidEdit** as a styled Windows installer and portable app is already configured in this project (`build/icon.ico`, `build/icon.png`, `build/installerSidebar.bmp`, `build/installerHeader.bmp`, `build/installer.nsh`, `electron/main.cjs`, `electron/server.mjs`, `electron-builder.yml`, `.npmrc`).

## One-Click Build (Recommended)

1. Copy/extract this project folder on your Windows PC.
2. Make sure **Node.js LTS** is installed.
3. Double-click **`BUILD_WINDOWS_EXE.bat`**.

The script automatically:
- Installs dependencies with `.npmrc` (`legacy-peer-deps=true`).
- Installs `electron`, `electron-builder`, `ffmpeg-static`, and `ffprobe-static`.
- Builds the frontend (`dist/`) and backend server bundle (`electron/server.mjs`).
- Generates both files inside `release/`:
  - `HBL VidEdit-Setup-1.0.0.exe` (styled Windows installer with custom icon & shortcuts)
  - `HBL VidEdit-Portable-1.0.0-x64.exe` (portable app)
- Opens the `release/` folder when done.

## Manual Command (Alternative)

```bat
npm install
npm install -D electron electron-builder
npm install ffmpeg-static ffprobe-static
npm run dist:win
```
