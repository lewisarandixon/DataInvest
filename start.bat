@echo off
REM Start CycleScope: API + built frontend on http://127.0.0.1:8000
REM While running, the server refreshes itself: live quotes every 15 min, full download every 6 h.
cd /d "%~dp0backend"
if not exist "..\data\investing.db" (
  echo First run: downloading data, this takes a couple of minutes...
  "..\.venv\Scripts\python.exe" -m app.update
)
start "" http://127.0.0.1:8000
"..\.venv\Scripts\python.exe" -m uvicorn app.api:app --host 127.0.0.1 --port 8000
