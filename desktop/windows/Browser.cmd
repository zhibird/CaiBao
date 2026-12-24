@echo off
setlocal
cd /d "%~dp0"
set "CAIBAO_LOCAL_ROOT=%LOCALAPPDATA%\CaiBao\Desktop"
set "MEMORY_ROOT_DIR=%CAIBAO_LOCAL_ROOT%\memory"
"runtime\python.exe" -X utf8 -B scripts\run_local.py --port 17863 --open
if errorlevel 1 pause
