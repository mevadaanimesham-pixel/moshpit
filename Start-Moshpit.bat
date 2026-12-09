@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo   Moshpit - Portable Host Launcher
echo ==========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH.
  echo Please install Node.js LTS from https://nodejs.org/ and try again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
  )
)

set "NEEDS_BUILD=0"
if not exist "dist\index.html" set "NEEDS_BUILD=1"
if not exist "dist-server\server\index.js" set "NEEDS_BUILD=1"

if "%NEEDS_BUILD%"=="1" (
  echo Building Moshpit...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
  )
)

echo Starting Moshpit server on http://localhost:3000 ...
echo Press Ctrl+C in this window to stop the server.
echo.

start /b "" cmd /c "timeout /t 2 /nobreak >nul & start "" "http://localhost:3000""
node dist-server/server/index.js

if errorlevel 1 (
  echo.
  echo [ERROR] Server exited unexpectedly.
  pause
)
