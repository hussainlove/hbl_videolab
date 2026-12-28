# HBL VidEdit — Windows `.exe` Build Guide

Everything is merged into **one single file**: **`BUILD_WINDOWS_EXE.bat`**.

## How to Build

1. Extract this project folder on your Windows PC.
2. Make sure **Node.js LTS (v18+)** is installed from https://nodejs.org.
3. Double-click **`BUILD_WINDOWS_EXE.bat`**.

The script automatically:
- Switches to the project folder (`cd /d "%~dp0"`), even when run as Administrator.
- Verifies Node.js, npm, and all required Electron/icon files (`electron-resources/`).
- Installs project dependencies, `electron`, `electron-builder`, `ffmpeg-static`, and `ffprobe-static`.
- Verifies the FFmpeg and FFprobe binaries are ready.
- Runs TypeScript check, Vite frontend build (`dist/`), and server bundle (`electron/server.mjs`).
- Packages both Windows `.exe` files into `release/`:
  - `HBL VidEdit-Setup-1.0.0.exe` (Setup Installer)
  - `HBL VidEdit-Portable-1.0.0-x64.exe` (Portable App)
- Opens the `release/` folder when finished.
