@echo off
cd /d "%~dp0.."
python scripts\pair-known-wiimote.py --apply --interactive
if errorlevel 1 pause
