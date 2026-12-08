@echo off
REM Weekly: refresh Strategy (MSTR) balance-sheet inputs from SEC EDGAR, then print them. Run Monday evening UK time.
cd /d "%~dp0backend"
"..\.venv\Scripts\python.exe" -m app.mstr.cli update-inputs
pause
