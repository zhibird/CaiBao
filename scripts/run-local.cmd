@echo off
setlocal
cd /d "%~dp0.."
set "PYTHONUTF8=1"
if not defined CAIBAO_PYTHON set "CAIBAO_PYTHON=%CD%\.venv\Scripts\python.exe"
if not exist "%CAIBAO_PYTHON%" (
  echo Install Python 3.11 or 3.12, then run in the project directory:
  echo   py -3.12 -m venv .venv
  echo   .venv\Scripts\python.exe -m pip install -r requirements.txt
  pause
  exit /b 1
)
"%CAIBAO_PYTHON%" scripts\run_local.py --open %*
if errorlevel 1 (
  pause
  exit /b 1
)
