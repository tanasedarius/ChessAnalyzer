@echo off
rem ===========================================================================
rem  Start Chess Analyzer and open it in your browser.
rem
rem  Just double-click this file. It starts the app in the background, waits
rem  until it is actually ready, then opens http://localhost:8080.
rem
rem  Double-click stop.bat when you are done.
rem
rem  Needs nothing but Docker Desktop.
rem ===========================================================================
setlocal

rem Work from the folder this script lives in, whatever folder it was run from.
cd /d "%~dp0"

echo.
echo   Chess Analyzer
echo   ==============
echo.

rem --- Is Docker installed? --------------------------------------------------
where docker >nul 2>&1
if errorlevel 1 (
  echo   Docker Desktop does not seem to be installed.
  echo.
  echo   Install it from https://www.docker.com/products/docker-desktop/
  echo   then start it and double-click this file again.
  echo.
  pause
  exit /b 1
)

rem --- Is the Docker daemon actually running? --------------------------------
echo   Checking Docker...
docker info >nul 2>&1
if errorlevel 1 (
  echo.
  echo   Docker Desktop isn't running - please start it and try again.
  echo.
  echo   Look for the whale icon near the clock and wait until it says
  echo   "Docker Desktop is running", then double-click this file again.
  echo.
  pause
  exit /b 1
)

rem --- First run builds the images; later runs just start them ---------------
rem `docker compose images -q` prints one image id per service once they exist
rem and nothing before that, so it tells a first run from a later one.
set "BUILT="
for /f "delims=" %%i in ('docker compose images -q 2^>nul') do set "BUILT=1"

if not defined BUILT (
  echo.
  echo   First run: building Chess Analyzer.
  echo   This downloads a few hundred MB and takes several minutes.
  echo   Later starts take a few seconds.
  echo.
  docker compose up -d --build
) else (
  echo   Starting Chess Analyzer...
  docker compose up -d
)

if errorlevel 1 (
  echo.
  echo   Something went wrong starting the app.
  echo   Run  docker compose up  in this folder to see the full error.
  echo.
  pause
  exit /b 1
)

rem --- Wait until the app answers --------------------------------------------
rem Opening the browser straight away would show a "can't reach this page"
rem error while the containers are still coming up. One PowerShell process does
rem the whole poll, so this needs nothing extra installed.
echo   Waiting for the app to be ready...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$u='http://localhost:8080';" ^
  "for($i=0;$i -lt 150;$i++){" ^
  "  try{$null=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 3;exit 0}" ^
  "  catch{Start-Sleep -Seconds 2}" ^
  "};exit 1"

if errorlevel 1 (
  echo.
  echo   The app did not come up in time.
  echo   Run  docker compose logs  in this folder to see what happened.
  echo.
  pause
  exit /b 1
)

rem --- Open the browser ------------------------------------------------------
echo   Opening in your browser...
start "" "http://localhost:8080"

echo.
echo   Chess Analyzer is running at http://localhost:8080
echo   Double-click stop.bat when you want to stop it.
echo.

rem A short pause so the messages are readable, then the window closes itself.
rem 2>&1 because `timeout` errors out if stdin happens to be redirected.
timeout /t 5 /nobreak >nul 2>&1
endlocal
