@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
echo.
echo  B2B ERGO // NETWORK - local server
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -OpenBrowser
if errorlevel 1 pause
endlocal
