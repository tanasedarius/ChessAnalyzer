@echo off
rem ===========================================================================
rem  Stop Chess Analyzer.
rem
rem  Just double-click this file.
rem
rem  Your imported games, analysis results, settings and puzzle progress are
rem  KEPT - they live in a Docker volume this script does not touch.
rem ===========================================================================
setlocal

cd /d "%~dp0"

echo.
echo   Stopping Chess Analyzer...
echo.

where docker >nul 2>&1
if errorlevel 1 (
  echo   Docker Desktop does not seem to be installed, so there is
  echo   nothing to stop.
  echo.
  pause
  exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
  echo   Docker Desktop isn't running, so Chess Analyzer is already stopped.
  echo.
  pause
  exit /b 0
)

docker compose down

if errorlevel 1 (
  echo.
  echo   Could not stop the app. Run  docker compose down  in this folder
  echo   to see the full error.
  echo.
  pause
  exit /b 1
)

echo.
echo   Stopped. Your games, analysis and puzzle progress are kept.
echo.
timeout /t 4 /nobreak >nul 2>&1
endlocal
