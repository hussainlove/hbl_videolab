@echo off
setlocal enabledelayedexpansion
title HBL VidEdit - Windows EXE Builder

echo ========================================================
echo   HBL VidEdit - Automated Windows .EXE Setup Builder
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found! Please install Node.js LTS from https://nodejs.org
  pause
  exit /b 1
)

echo [1/4] Installing project dependencies...
call npm install --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

echo.
echo [2/4] Installing Electron, Electron-Builder, FFmpeg and FFprobe...
call npm install -D electron electron-builder --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] Failed to install Electron / electron-builder.
  pause
  exit /b 1
)

call npm install ffmpeg-static ffprobe-static --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] Failed to install bundled ffmpeg-static / ffprobe-static.
  pause
  exit /b 1
)

echo.
echo [3/4] Building Frontend (Vite) and Backend Server (esbuild)...
call npm run build
if errorlevel 1 (
  echo [ERROR] Vite build failed.
  pause
  exit /b 1
)

call npm run build:server
if errorlevel 1 (
  echo [ERROR] Server bundle build failed.
  pause
  exit /b 1
)

echo.
echo [4a/4] Packaging Windows Installer Setup (.exe)...
call npx electron-builder --win nsis
if errorlevel 1 (
  echo [ERROR] NSIS Installer build failed! See error lines above.
  pause
  exit /b 1
)
if not exist "release\HBL VidEdit-Setup-1.0.0.exe" (
  echo [ERROR] Expected setup file release\HBL VidEdit-Setup-1.0.0.exe was not created!
  pause
  exit /b 1
)

echo.
echo [4b/4] Packaging Windows Portable App (.exe)...
call npx electron-builder --win portable
if errorlevel 1 (
  echo [ERROR] Portable EXE build failed!
  pause
  exit /b 1
)
if not exist "release\HBL VidEdit-Portable-1.0.0-x64.exe" (
  echo [WARNING] Portable EXE was not found at expected path, check release\ folder.
)

echo.
echo ========================================================
echo   SUCCESS! Your Windows EXE files are ready in: release\
echo   - HBL VidEdit-Setup-1.0.0.exe         (Full Installer)
echo   - HBL VidEdit-Portable-1.0.0-x64.exe  (Portable App)
echo ========================================================
echo.
if exist "release" start "" "release"
pause
