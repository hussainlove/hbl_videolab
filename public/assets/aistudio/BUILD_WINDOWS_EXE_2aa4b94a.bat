@echo off
setlocal enabledelayedexpansion
title HBL VidEdit - Windows EXE Builder
color 0A

echo ================================================================
echo   HBL VidEdit - Automated Windows .EXE Setup ^& Portable Builder
echo ================================================================
echo.

REM ------------------------------------------------
REM Step 1: Install all dependencies & check FFmpeg, FFprobe, Electron, assets
REM ------------------------------------------------
if exist "INSTALL_AND_CHECK.bat" (
  call INSTALL_AND_CHECK.bat --no-pause
  if errorlevel 1 (
    echo.
    echo [ERROR] Dependency / FFmpeg verification failed. Build cancelled.
    pause
    exit /b 1
  )
) else (
  echo [ERROR] INSTALL_AND_CHECK.bat is missing! Please re-extract the full project folder.
  pause
  exit /b 1
)

REM ------------------------------------------------
REM Step 2: Build Frontend (Vite) and Backend Server Bundle (esbuild)
REM ------------------------------------------------
echo.
echo [BUILD 1/3] Building Frontend (Vite)...
call npm run build
if errorlevel 1 (
  echo [ERROR] Vite frontend build failed.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo [ERROR] dist\index.html was not generated!
  pause
  exit /b 1
)

echo.
echo [BUILD 2/3] Bundling Backend Server (esbuild -> electron\server.mjs)...
call npm run build:server
if errorlevel 1 (
  echo [ERROR] Server bundle build failed.
  pause
  exit /b 1
)
if not exist "electron\server.mjs" (
  echo [ERROR] electron\server.mjs was not generated!
  pause
  exit /b 1
)

REM ------------------------------------------------
REM Step 3: Package Windows Installer & Portable EXE
REM ------------------------------------------------
echo.
echo [BUILD 3a/3] Packaging Windows Installer Setup (.exe)...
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
echo [BUILD 3b/3] Packaging Windows Portable App (.exe)...
call npx electron-builder --win portable
if errorlevel 1 (
  echo [ERROR] Portable EXE build failed!
  pause
  exit /b 1
)
if not exist "release\HBL VidEdit-Portable-1.0.0-x64.exe" (
  echo [WARNING] Portable EXE was not found at expected path; check the release\ folder.
)

echo.
echo ================================================================
echo   SUCCESS! Your Windows EXE files are ready in: release\
echo   - HBL VidEdit-Setup-1.0.0.exe         (Full Installer)
echo   - HBL VidEdit-Portable-1.0.0-x64.exe  (Portable App)
echo ================================================================
echo.
if exist "release" start "" "release"
pause
exit /b 0
