@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24 or newer from https://nodejs.org/ and try again.
  goto failed
)
if not exist "app\server.mjs" goto missing
if not exist "dist\app.js" goto missing
if not exist "dist\app.css" goto missing
if not exist "dist\index.html" goto missing
node "app\server.mjs" --open
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Extract the entire Quiz Night ZIP before starting it.
:failed
pause
popd
exit /b 1
