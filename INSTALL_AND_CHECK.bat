@echo off
setlocal enabledelayedexpansion
title HBL VidEdit - Dependency & FFmpeg Checker / Installer
color 0B

echo ================================================================
echo   HBL VidEdit - Install All Dependencies ^& Verify System Ready
echo ================================================================
echo.

REM ------------------------------------------------
REM 1. Check Node.js & npm
REM ------------------------------------------------
echo [1/6] Checking Node.js and npm...
where node >nul 2>nul
if errorlevel 1 (
  echo [FAIL] Node.js is NOT installed!
  echo        Please install Node.js LTS (v20 or v22) from https://nodejs.org
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
for /f "tokens=1 delims=." %%m in ("!NODE_VER:v=!") do set NODE_MAJOR=%%m
if !NODE_MAJOR! LSS 18 (
  echo [FAIL] Node.js !NODE_VER! is too old! Please install Node.js v18+ (recommended LTS v20/v22).
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [FAIL] npm was not found on PATH. Please reinstall Node.js LTS.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('npm -v') do set NPM_VER=%%v
echo [OK]   Node.js !NODE_VER! and npm v!NPM_VER! found.

REM ------------------------------------------------
REM 2. Check required project & Electron assets
REM ------------------------------------------------
echo.
echo [2/6] Checking required project ^& installer assets...
set MISSING_ASSETS=0
for %%f in (
  "package.json"
  "electron-builder.yml"
  "electron\main.cjs"
  "electron\preload.cjs"
  "electron-resources\icon.ico"
  "electron-resources\icon.png"
  "electron-resources\installerSidebar.bmp"
  "electron-resources\installerHeader.bmp"
) do (
  if exist "%%~f" (
    echo [OK]   Found %%~f
  ) else (
    echo [FAIL] Missing required file: %%~f
    set MISSING_ASSETS=1
  )
)
if "!MISSING_ASSETS!"=="1" (
  echo [ERROR] Some required project files are missing. Re-extract the full project folder.
  pause
  exit /b 1
)

REM ------------------------------------------------
REM 3. Install core project dependencies
REM ------------------------------------------------
echo.
echo [3/6] Installing all project dependencies (npm install --legacy-peer-deps)...
call npm install --legacy-peer-deps
if errorlevel 1 (
  echo [FAIL] npm install failed. Check internet connection and try again.
  pause
  exit /b 1
)
echo [OK]   Core project dependencies installed.

REM ------------------------------------------------
REM 4. Install Electron & Electron-Builder
REM ------------------------------------------------
echo.
echo [4/6] Checking / installing Electron and Electron-Builder...
node -e "require.resolve('electron')" >nul 2>nul
if errorlevel 1 (
  echo [INFO] Installing electron and electron-builder as devDependencies...
  call npm install -D electron electron-builder --legacy-peer-deps
  if errorlevel 1 (
    echo [FAIL] Failed to install electron / electron-builder.
    pause
    exit /b 1
  )
) else (
  node -e "require.resolve('electron-builder')" >nul 2>nul
  if errorlevel 1 (
    echo [INFO] Installing electron-builder as devDependency...
    call npm install -D electron-builder --legacy-peer-deps
    if errorlevel 1 (
      echo [FAIL] Failed to install electron-builder.
      pause
      exit /b 1
    )
  ) else (
    echo [OK]   Electron and Electron-Builder are already installed.
  )
)

REM ------------------------------------------------
REM 5. Install & verify bundled FFmpeg + FFprobe
REM ------------------------------------------------
echo.
echo [5/6] Checking / installing FFmpeg and FFprobe...
node -e "const fs=require('fs');const p=require('ffmpeg-static');if(!p||!fs.existsSync(p))process.exit(1);" >nul 2>nul
if errorlevel 1 (
  echo [INFO] Installing bundled ffmpeg-static...
  call npm install ffmpeg-static --legacy-peer-deps
  if errorlevel 1 (
    echo [FAIL] Failed to install ffmpeg-static.
    pause
    exit /b 1
  )
)
node -e "const fs=require('fs');const m=require('ffprobe-static');const p=m&&m.path;if(!p||!fs.existsSync(p))process.exit(1);" >nul 2>nul
if errorlevel 1 (
  echo [INFO] Installing bundled ffprobe-static...
  call npm install ffprobe-static --legacy-peer-deps
  if errorlevel 1 (
    echo [FAIL] Failed to install ffprobe-static.
    pause
    exit /b 1
  )
)

set FFMPEG_OK=0
set FFPROBE_OK=0
for /f "delims=" %%p in ('node -e "const fs=require('fs');try{const p=require('ffmpeg-static');if(p&&fs.existsSync(p))console.log(p);}catch{}"') do (
  set FFMPEG_BIN=%%p
  set FFMPEG_OK=1
)
for /f "delims=" %%p in ('node -e "const fs=require('fs');try{const p=require('ffprobe-static').path;if(p&&fs.existsSync(p))console.log(p);}catch{}"') do (
  set FFPROBE_BIN=%%p
  set FFPROBE_OK=1
)

if "!FFMPEG_OK!"=="1" (
  echo [OK]   Bundled FFmpeg ready: !FFMPEG_BIN!
) else (
  echo [WARN] Bundled ffmpeg-static binary missing, checking system PATH...
  where ffmpeg >nul 2>nul
  if errorlevel 1 (
    echo [FAIL] FFmpeg is NOT available! Video/audio export needs FFmpeg.
    pause
    exit /b 1
  ) else (
    echo [OK]   System FFmpeg found on PATH.
  )
)

if "!FFPROBE_OK!"=="1" (
  echo [OK]   Bundled FFprobe ready: !FFPROBE_BIN!
) else (
  echo [WARN] Bundled ffprobe-static binary missing, checking system PATH...
  where ffprobe >nul 2>nul
  if errorlevel 1 (
    echo [FAIL] FFprobe is NOT available! Media probing needs FFprobe.
    pause
    exit /b 1
  ) else (
    echo [OK]   System FFprobe found on PATH.
  )
)

REM ------------------------------------------------
REM 6. Verify TypeScript & optional env file
REM ------------------------------------------------
echo.
echo [6/6] Running TypeScript check and final verification...
call npm run lint
if errorlevel 1 (
  echo [FAIL] TypeScript check reported errors. Fix errors above before building EXE.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [INFO] Optional: .env file not found (offline features, export, and Whisper captions still work).
  echo        To enable cloud AI features later, copy .env.example to .env and add your GEMINI_API_KEY.
) else (
  echo [OK]   .env configuration file detected.
)

echo.
echo ================================================================
echo   ALL CHECKS PASSED!
echo   - Node.js / npm       : OK (!NODE_VER! / v!NPM_VER!)
echo   - Core Dependencies   : OK
echo   - Electron + Builder  : OK
echo   - FFmpeg + FFprobe    : OK
echo   - Installer Assets    : OK (electron-resources\)
echo   - TypeScript Check    : OK
echo.
echo   Next step: Double-click BUILD_WINDOWS_EXE.bat to build .exe!
echo ================================================================
if "%~1"=="--no-pause" exit /b 0
pause
exit /b 0
