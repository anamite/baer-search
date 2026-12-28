@echo off
rem Builds a single Baer.exe (no Python needed on the target PC) into .\dist
cd /d "%~dp0"
python -m pip install -r requirements.txt pyinstaller
python -m PyInstaller --noconfirm Baer.spec
echo.
echo Done: dist\Baer.exe  (settings, notes, history and your plugins live in %%APPDATA%%\Baer)
pause
