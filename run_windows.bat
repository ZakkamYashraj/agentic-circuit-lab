@echo off
REM Agentic Circuit Lab - live backend (real Qiskit + Aer, optional Gemini)
REM Optional, to let Gemini drive the agent:  set GEMINI_API_KEY=your-key   (in this window, before running)
cd /d "%~dp0"
set "PY="
python --version >nul 2>nul && set "PY=python"
if not defined PY ( py -3 --version >nul 2>nul && set "PY=py -3" )
if not defined PY (
  echo Python was not found. Install Python 3.11 or newer from https://www.python.org/downloads/
  echo and tick "Add python.exe to PATH" on the first screen of the installer. Then run this file again.
  pause
  exit /b 1
)
%PY% -c "import sys; sys.exit(sys.version_info < (3, 11))"
if errorlevel 1 ( echo Python 3.11 or newer is needed, this one is older. Install a newer one from https://www.python.org/downloads/ & pause & exit /b 1 )
if not exist .venv\Scripts\activate.bat (
  echo Creating a private Python environment in .venv ...
  %PY% -m venv .venv
  if errorlevel 1 ( echo Could not create .venv & pause & exit /b 1 )
)
call .venv\Scripts\activate.bat
echo Installing Qiskit, Qiskit Aer, FastAPI and the Google Gen AI SDK. The first run takes a few minutes ...
python -m pip install --upgrade pip >nul
python -m pip install -r requirements.txt
if errorlevel 1 ( echo Install failed, see the messages above. & pause & exit /b 1 )
echo.
echo  Server starting. Your browser will open http://localhost:8000
echo  Keep this window open. Press Ctrl+C here to stop.
echo.
start "" cmd /c "timeout /t 5 /nobreak >nul & start http://localhost:8000"
python -m uvicorn server.app:app --port 8000
pause
