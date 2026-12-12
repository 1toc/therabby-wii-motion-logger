@echo off
cd /d "%~dp0.."
python scripts\pair-known-wiimote.py --apply --legacy-hid --interactive
if errorlevel 1 pause
