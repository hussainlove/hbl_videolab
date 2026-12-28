@echo off
cd /d "%~dp0"
title HBL VidEdit - Windows EXE Builder
color 0B

set "FAIL_STEP="

echo ================================================================
echo   HBL VidEdit - Single All-in-One Windows EXE Builder
echo ================================================================
echo.
echo Working folder: %CD%
echo.

REM ---------------------------------------------------------------
REM Step 1: Check Node.js and npm
REM ---------------------------------------------------------------
echo [1/7] Checking Node.js and npm...
where node >nul 2>nul
if errorlevel 1 (
  set "FAIL_STEP=Node.js not found. Install Node.js LTS v20 or v22 from https://nodejs.org"
  goto :FAIL
)

where npm >nul 2>nul
if errorlevel 1 (
  set "FAIL_STEP=npm not found on PATH. Reinstall Node.js LTS."
  goto :FAIL
)

node -e "const maj=parseInt(process.versions.node.split('.')[0],10); if(maj<18){console.error('Node '+process.versions.node+' is too old. Need v18+'); process.exit(1);}"
if errorlevel 1 (
  set "FAIL_STEP=Node.js version must be 18 or higher."
  goto :FAIL
)

for /f "delims=" %%v in ('node -v') do echo [OK] Node.js: %%v
for /f "delims=" %%v in ('npm -v') do echo [OK] npm: v%%v

REM ---------------------------------------------------------------
REM Step 2: Check required project and installer files
REM ---------------------------------------------------------------
echo.
echo [2/7] Checking required project and icon files...
if not exist "package.json" (
  set "FAIL_STEP=Missing package.json in %CD%"
  goto :FAIL
)
if not exist "electron-builder.yml" (
  set "FAIL_STEP=Missing electron-builder.yml"
  goto :FAIL
)
if not exist "electron\main.cjs" (
  set "FAIL_STEP=Missing electron\main.cjs"
  goto :FAIL
)
if not exist "electron\preload.cjs" (
  set "FAIL_STEP=Missing electron\preload.cjs"
  goto :FAIL
)
if not exist "electron-resources\icon.ico" (
  set "FAIL_STEP=Missing electron-resources\icon.ico"
  goto :FAIL
)
if not exist "electron-resources\icon.png" (
  set "FAIL_STEP=Missing electron-resources\icon.png"
  goto :FAIL
)
if not exist "electron-resources\installerSidebar.bmp" (
  set "FAIL_STEP=Missing electron-resources\installerSidebar.bmp"
  goto :FAIL
)
if not exist "electron-resources\installerHeader.bmp" (
  set "FAIL_STEP=Missing electron-resources\installerHeader.bmp"
  goto :FAIL
)
echo [OK] All required project and icon files found.

REM ---------------------------------------------------------------
REM Step 3: Install core project dependencies
REM ---------------------------------------------------------------
echo.
echo [3/7] Installing project dependencies...
call npm install --legacy-peer-deps
if errorlevel 1 (
  set "FAIL_STEP=npm install failed. Check internet connection."
  goto :FAIL
)
echo [OK] Project dependencies installed.

REM ---------------------------------------------------------------
REM Step 4: Install Electron and Electron-Builder
REM ---------------------------------------------------------------
echo.
echo [4/7] Checking Electron and Electron-Builder...
set "NEED_ELECTRON=0"
node -e "require.resolve('electron'); require.resolve('electron-builder');" >nul 2>nul
if errorlevel 1 set "NEED_ELECTRON=1"

if "%NEED_ELECTRON%"=="1" (
  echo [INFO] Installing electron and electron-builder...
  call npm install -D electron electron-builder --legacy-peer-deps
  if errorlevel 1 (
    set "FAIL_STEP=Failed to install electron or electron-builder."
    goto :FAIL
  )
)
echo [OK] Electron and Electron-Builder are ready.

REM ---------------------------------------------------------------
REM Step 5: Install and verify FFmpeg and FFprobe
REM ---------------------------------------------------------------
echo.
echo [5/7] Checking FFmpeg and FFprobe...
set "NEED_FFMPEG=0"
node -e "const fs=require('fs'); const p=require('ffmpeg-static'); if(!p||!fs.existsSync(p)) process.exit(1);" >nul 2>nul
if errorlevel 1 set "NEED_FFMPEG=1"

if "%NEED_FFMPEG%"=="1" (
  echo [INFO] Installing bundled ffmpeg-static...
  call npm install ffmpeg-static --legacy-peer-deps
  if errorlevel 1 (
    set "FAIL_STEP=Failed to install ffmpeg-static."
    goto :FAIL
  )
)

set "NEED_FFPROBE=0"
node -e "const fs=require('fs'); const m=require('ffprobe-static'); const p=m&&m.path; if(!p||!fs.existsSync(p)) process.exit(1);" >nul 2>nul
if errorlevel 1 set "NEED_FFPROBE=1"

if "%NEED_FFPROBE%"=="1" (
  echo [INFO] Installing bundled ffprobe-static...
  call npm install ffprobe-static --legacy-peer-deps
  if errorlevel 1 (
    set "FAIL_STEP=Failed to install ffprobe-static."
    goto :FAIL
  )
)

node -e "const fs=require('fs'); const f=require('ffmpeg-static'); const p=require('ffprobe-static').path; if(!f||!fs.existsSync(f)) process.exit(1); if(!p||!fs.existsSync(p)) process.exit(1); console.log('[OK] FFmpeg:', f); console.log('[OK] FFprobe:', p);"
if errorlevel 1 (
  echo [WARN] Checking system PATH for ffmpeg and ffprobe...
  where ffmpeg >nul 2>nul
  if errorlevel 1 (
    set "FAIL_STEP=FFmpeg binary not found in node_modules or system PATH."
    goto :FAIL
  )
  where ffprobe >nul 2>nul
  if errorlevel 1 (
    set "FAIL_STEP=FFprobe binary not found in node_modules or system PATH."
    goto :FAIL
  )
  echo [OK] System FFmpeg and FFprobe found on PATH.
)

REM ---------------------------------------------------------------
REM Step 6: TypeScript check, Frontend build, Server bundle
REM ---------------------------------------------------------------
echo.
echo [6/7] Running TypeScript check, Vite build, and Server bundle...
call npm run lint
if errorlevel 1 (
  set "FAIL_STEP=TypeScript lint check failed."
  goto :FAIL
)

call npm run build
if errorlevel 1 (
  set "FAIL_STEP=Vite frontend build failed."
  goto :FAIL
)
if not exist "dist\index.html" (
  set "FAIL_STEP=dist\index.html was not created."
  goto :FAIL
)

call npm run build:server
if errorlevel 1 (
  set "FAIL_STEP=Server bundle build failed."
  goto :FAIL
)
if not exist "electron\server.mjs" (
  set "FAIL_STEP=electron\server.mjs was not created."
  goto :FAIL
)
echo [OK] Frontend and server built cleanly.

REM ---------------------------------------------------------------
REM Step 7: Package Windows Setup EXE and Portable EXE
REM ---------------------------------------------------------------
echo.
echo [7/7] Building Windows Setup Installer EXE...
call npx electron-builder --win nsis
if errorlevel 1 (
  set "FAIL_STEP=NSIS Setup EXE build failed. Check error message above."
  goto :FAIL
)

echo.
echo [7/7] Building Windows Portable EXE...
call npx electron-builder --win portable
if errorlevel 1 (
  set "FAIL_STEP=Portable EXE build failed. Check error message above."
  goto :FAIL
)

echo.
echo ================================================================
echo   SUCCESS! Build completed.
echo   Check the release folder for your EXE files:
dir /b release\*.exe
echo ================================================================
echo.
if exist "release" start "" "release"
pause
exit /b 0

:FAIL
echo.
echo ================================================================
echo   [ERROR] %FAIL_STEP%
echo ================================================================
echo.
pause
exit /b 1
