@echo off
rem Double-click to run the courier software on this PC (SQLite, test mode).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
node scripts\local.mjs %*
pause
