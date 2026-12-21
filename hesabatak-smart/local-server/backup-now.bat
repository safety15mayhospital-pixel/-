@echo off
setlocal
title Al-Fath Smart - Create Backup
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required.
  pause
  exit /b 1
)

node backup.mjs backup
if errorlevel 1 (
  echo Backup failed. Review the message above.
) else (
  echo Backup completed successfully.
)
pause
