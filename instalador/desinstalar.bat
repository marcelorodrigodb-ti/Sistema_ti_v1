@echo off
REM Acceso directo: ejecuta el script de PowerShell correspondiente con permisos de la sesion y deja la ventana abierta para leer el resultado.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\operacion.ps1" desinstalar %*
set RC=%errorlevel%
pause
exit /b %RC%
