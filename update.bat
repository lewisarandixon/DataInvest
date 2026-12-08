@echo off
REM Refresh all data (download + recompute). Safe to schedule daily with Windows Task Scheduler.
cd /d "%~dp0backend"
"..\.venv\Scripts\python.exe" -m app.update >> "..\data\update.log" 2>&1
