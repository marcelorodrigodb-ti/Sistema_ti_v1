@echo off
REM Acceso directo: ejecuta el script de PowerShell correspondiente con permisos de la sesion y deja la ventana abierta para leer el resultado.
if "%~1"=="" (
    call "%~dp0..\ACTUALIZAR.bat"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\actualizar.ps1" %*
set RC=%errorlevel%
pause
exit /b %RC%
