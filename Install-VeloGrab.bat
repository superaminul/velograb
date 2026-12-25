@echo off
title VeloGrab — 1-Click Installer
color 0B
echo ============================================================
echo        VeloGrab — Fast YouTube MP4 ^& MP3 Downloader
echo             1-Click Automatic Setup for Windows
echo ============================================================
echo.

echo [1/4] Checking required tools (Node.js, yt-dlp, FFmpeg, Deno)...
where node >nul 2>&1 || (
  echo   Installing Node.js...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
)
where yt-dlp >nul 2>&1 || (
  echo   Installing yt-dlp...
  winget install -e --id yt-dlp.yt-dlp --accept-source-agreements --accept-package-agreements
)
where ffmpeg >nul 2>&1 || (
  echo   Installing FFmpeg...
  winget install -e --id yt-dlp.FFmpeg --accept-source-agreements --accept-package-agreements
)
where deno >nul 2>&1 || (
  echo   Installing Deno JS runtime...
  winget install -e --id DenoLand.Deno --accept-source-agreements --accept-package-agreements
)

echo.
echo [2/4] Enabling silent auto-start with Windows...
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
copy /Y "%~dp0Start-Silent-Background.vbs" "%STARTUP_DIR%\VeloGrab-Engine.vbs" >nul

echo [3/4] Starting VeloGrab Local Engine in background...
wscript.exe "%~dp0Start-Silent-Background.vbs"

echo [4/4] Copying Extension folder path to your Clipboard...
set "EXT_PATH=%~dp0extension"
echo %EXT_PATH%| clip

echo.
echo ============================================================
echo   SETUP COMPLETE! Last step (takes 10 seconds in Chrome):
echo ============================================================
echo   1. Open chrome://extensions (or edge://extensions)
echo   2. Turn ON "Developer mode" (top-right switch)
echo   3. Click "Load unpacked"
echo   4. Press Ctrl+V (path is already copied!) and press Enter!
echo ============================================================
echo.
start "" "chrome://extensions" 2>nul
pause
