@echo off
chcp 65001 >nul
cd /d "%~dp0"
node prepare.mjs
if errorlevel 1 pause & exit /b 1
node serve.mjs
if errorlevel 1 pause
