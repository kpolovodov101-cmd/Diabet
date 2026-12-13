@echo off
cd /d "%~dp0"
set LEVEL_PORT=8875
py -3 launch.py
if errorlevel 1 pause
