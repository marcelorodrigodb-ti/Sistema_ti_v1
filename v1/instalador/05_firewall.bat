@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\firewall.ps1" %*
set RC=%errorlevel%
pause
exit /b %RC%
