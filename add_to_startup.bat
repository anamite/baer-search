@echo off
rem Starts Baer automatically when you log in to Windows (and removes the old Quill shortcut).
cd /d "%~dp0"
set "TARGET=%~dp0run.bat"
if exist "%~dp0dist\Baer.exe" set "TARGET=%~dp0dist\Baer.exe"
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Startup'); Remove-Item -ErrorAction SilentlyContinue (Join-Path $d 'Quill.lnk'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Baer.lnk'));$s.TargetPath='%TARGET%';$s.WorkingDirectory='%~dp0';$s.WindowStyle=7;$s.Save()"
echo Baer will now start with Windows.
pause
