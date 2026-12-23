@echo off
rem Alpex setup: run once on a new PC (double-click). Installs Python + add-ons if missing, makes the Desktop icon, starts Alpex.
title Alpex setup
cd /d "%~dp0"
echo.
echo  Alpex setup - takes 1 to 5 minutes, only once. Please wait...
echo.
set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if exist "%PY%" goto addons
for /f "delims=" %%i in ('python -c "import sys;assert sys.version_info>=(3,9);print(sys.executable)" 2^>nul') do set "PY=%%i"
if exist "%PY%" goto addons

echo  [1/3] Downloading Python...
curl -L -s -o "%TEMP%\alpex_python.exe" https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe
if errorlevel 1 goto fail
echo  [1/3] Installing Python (for this user only, no admin needed)...
"%TEMP%\alpex_python.exe" /quiet InstallAllUsers=0 PrependPath=1 Include_test=0
set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY%" goto fail

:addons
echo  [2/3] Installing the PDF / Excel add-ons...
"%PY%" -m pip install --user --disable-pip-version-check -q pypdf pillow reportlab openpyxl
if errorlevel 1 goto fail
rem Alpex.vbs starts Alpex with this Python
if not exist "%LOCALAPPDATA%\Alpex" mkdir "%LOCALAPPDATA%\Alpex"
for %%d in ("%PY%") do > "%LOCALAPPDATA%\Alpex\python_path.txt" echo %%~dpdpythonw.exe

echo  [3/3] Making the Alpex icon on the Desktop...
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut($d+'\Alpex.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments=[char]34+'%~dp0Alpex.vbs'+[char]34; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0static\alpex.ico'; $s.Save()"

echo.
echo  Done. Alpex opens now - next time just double-click "Alpex" on the Desktop.
start "" wscript.exe "%~dp0Alpex.vbs"
timeout /t 5 >nul
exit /b 0

:fail
echo.
echo  Setup did not finish. Check the internet connection and run "Install Alpex.bat" again.
echo  If it fails again: install Python from python.org (tick "Add python.exe to PATH"), then run this file again.
pause
exit /b 1
