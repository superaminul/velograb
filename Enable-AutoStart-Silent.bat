@echo off
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
copy /Y "%~dp0Start-Silent-Background.vbs" "%STARTUP_DIR%\TubeStream-Engine.vbs" >nul
wscript.exe "%~dp0Start-Silent-Background.vbs"
echo TubeStream Engine is now running silently and set to auto-start with Windows!
pause
