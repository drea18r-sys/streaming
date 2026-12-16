@echo off
title Control de Cuentas Streaming
cd /d "%~dp0"
echo Iniciando Sistema de Control de Cuentas Streaming...
python server.py --open
pause
