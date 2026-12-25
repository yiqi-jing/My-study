@echo off
chcp 65001 >nul
setlocal
set "PS1=%~dp0\02_可执行代码\deploy\scripts\clean_live_data.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
if errorlevel 1 pause
endlocal
