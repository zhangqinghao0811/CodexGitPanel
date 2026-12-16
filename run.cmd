@echo off
setlocal
cd /d "%~dp0"
set "NODE_EXE="
for %%N in (node.exe) do set "NODE_EXE=%%~$PATH:N"
if not defined NODE_EXE (
  for /f "delims=" %%V in ('dir /b /ad /o-d "%USERPROFILE%\.trae-cn\binaries\node\versions" 2^>nul') do (
    if not defined NODE_EXE if exist "%USERPROFILE%\.trae-cn\binaries\node\versions\%%V\node.exe" set "NODE_EXE=%USERPROFILE%\.trae-cn\binaries\node\versions\%%V\node.exe"
  )
)
if not defined NODE_EXE (
  echo Node.js 22 or newer is required.
  pause
  exit /b 1
)
"%NODE_EXE%" "%~dp0launch.mjs" %*
if errorlevel 1 pause
