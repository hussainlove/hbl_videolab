# HBL VidEdit — Windows `.exe` Build Guide

Everything needed to check dependencies, install FFmpeg/FFprobe, and package **HBL VidEdit** as a Windows installer and portable app is included in this project (`electron-resources/`, `electron/main.cjs`, `electron/preload.cjs`, `electron-builder.yml`, `INSTALL_AND_CHECK.bat`, `BUILD_WINDOWS_EXE.bat`).

## 1. Install & Check Dependencies First (Recommended)

1. Copy/extract this project folder on your Windows PC.
2. Make sure **Node.js LTS (v18+)** is installed from https://nodejs.org.
3. Double-click **`INSTALL_AND_CHECK.bat`**.

It verifies Node.js & npm, checks all icon/installer assets, installs all npm dependencies, installs `electron`, `electron-builder`, `ffmpeg-static`, and `ffprobe-static`, verifies the FFmpeg/FFprobe binaries work, and runs TypeScript checks.

## 2. Build the Windows `.exe`

Double-click **`BUILD_WINDOWS_EXE.bat`** (or `build-exe.bat`). It automatically runs all checks, builds the frontend (`dist/`) and bundled server (`electron/server.mjs`), creates both files in `release/`, and opens the folder:

- `HBL VidEdit-Setup-1.0.0.exe` (styled Windows installer with icon & shortcuts)
- `HBL VidEdit-Portable-1.0.0-x64.exe` (portable app)

## Manual Commands (Alternative)

```bat
npm install --legacy-peer-deps
npm install -D electron electron-builder --legacy-peer-deps
npm install ffmpeg-static ffprobe-static --legacy-peer-deps
npm run dist:win
```
