@echo off
setlocal
title Al-Fath Smart - Restore Backup
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required.
  pause
  exit /b 1
)

echo.
echo Backups available:
echo ------------------------------------------------
node backup.mjs list
echo ------------------------------------------------
echo.
echo IMPORTANT: Close the local server window before restoring.
set /p BACKUP_FILE=Enter the exact SQL backup filename:
if "%BACKUP_FILE%"=="" (
  echo No filename entered.
  pause
  exit /b 1
)

echo.
echo You are about to replace the current local database.
set /p CONFIRM=Type RESTORE to continue:
if /I not "%CONFIRM%"=="RESTORE" (
  echo Restore cancelled.
  pause
  exit /b 0
)

node backup.mjs restore "%BACKUP_FILE%"
if errorlevel 1 (
  echo Restore failed. The current database was not intentionally replaced unless the rollback message says otherwise.
) else (
  echo Restore completed.
)
pause
