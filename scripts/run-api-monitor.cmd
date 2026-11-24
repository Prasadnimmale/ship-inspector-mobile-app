@echo off
REM SHIP API monitor - manual run.
REM Double-click this file or call it from a shortcut / the scheduler.
REM Everything is logged to api-baseline\monitor\monitor.log as well as the console.

setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo ERROR: "node" was not found on PATH.
  echo Install Node.js or edit this file to point at the full path, e.g.
  echo   "C:\Program Files\nodejs\node.exe" scripts\api-monitor.cjs
  echo.
  pause
  exit /b 1
)

node scripts\api-monitor.cjs %*
set EXITCODE=%ERRORLEVEL%

echo.
if "%EXITCODE%"=="0" (
  echo Monitor finished OK.  Report: api-baseline\monitor\latest-report.md
) else (
  echo Monitor reported a problem ^(exit %EXITCODE%^). See api-baseline\monitor\monitor.log
)
echo.
REM Uncomment the next line when running from a shortcut and you want to read the output.
REM pause
exit /b %EXITCODE%
