@echo off
cd /d "%~dp0"
where pythonw >nul 2>nul || (echo Python not found. Install Python 3.10+ from python.org and tick "Add to PATH". & pause & exit /b)
python -c "import webview" 2>nul || python -m pip install -r requirements.txt
start "" pythonw app.py
