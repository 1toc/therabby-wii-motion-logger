@echo off
cd /d "%~dp0.."
python scripts\bluetooth-diagnostic.py --interactive
if errorlevel 1 pause
