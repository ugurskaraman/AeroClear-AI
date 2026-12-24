@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Complete the one-time setup in README.md first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" server.py --open
if errorlevel 1 pause
