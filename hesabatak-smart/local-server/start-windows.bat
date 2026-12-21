@echo off
setlocal
title Al-Fath Smart - Local LAN Server

echo ==============================================
echo        AL-FATH SMART - LOCAL SERVER
echo ==============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Install Node.js 20 or newer, then run this file again.
  echo https://nodejs.org/
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo Node.js 20 or newer is required.
  pause
  exit /b 1
)

cd /d "%~dp0..\cloud"
if errorlevel 1 (
  echo Cloud service folder was not found.
  pause
  exit /b 1
)

echo Installing the local server tools...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo Installation failed. Check your internet connection and try again.
  pause
  exit /b 1
)

cd /d "%~dp0"
node server.mjs
echo.
echo Local server stopped.
pause
