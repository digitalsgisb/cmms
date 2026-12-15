@echo off
rem Builds dist\cmms-label-service.exe (one file, no console window).
cd /d "%~dp0"
if not exist .venv python -m venv .venv
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
pyinstaller --onefile --noconsole --name cmms-label-service label_service.py
pyinstaller --onefile --console --name test-print test_print.py
copy /Y config.json dist\config.json >nul
echo.
echo Built: dist\cmms-label-service.exe, dist\test-print.exe, dist\config.json
