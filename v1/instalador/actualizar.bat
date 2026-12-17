@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\operacion.ps1" actualizar %*
set RC=%errorlevel%
pause
exit /b %RC%
