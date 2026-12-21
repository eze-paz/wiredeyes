@echo off
rem Installs Wiredeyes: finds Node, installs it if missing, installs the dependencies,
rem and creates the Wiredeyes shortcut on the desktop.
echo Installing Wiredeyes...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
