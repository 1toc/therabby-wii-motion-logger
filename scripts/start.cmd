@echo off
cd /d "%~dp0.."
if not exist node_modules\.bin\tsx.cmd (
  echo Dependencies missing. Run npm ci, npm run sample, npm run build first.
  pause
  exit /b 1
)
if not exist dist\index.html (
  call npm.cmd run build
  if errorlevel 1 exit /b 1
)
echo Therabby Wii Hub ^& Motion Logger v0.1
echo Research prototype - hardware validation pending.
call npm.cmd start
pause
