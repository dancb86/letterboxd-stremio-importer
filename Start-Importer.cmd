@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "IMPORT_NODE=node.exe"
call :check_node
if not errorlevel 1 goto run

set "IMPORT_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
call :check_node
if not errorlevel 1 goto run

echo This importer requires Node.js 22 or later.
echo https://nodejs.org/
pause
popd
exit /b 1

:run
"%IMPORT_NODE%" "%~dp0server.mjs"
set "IMPORT_EXIT=%errorlevel%"
if not "%IMPORT_EXIT%"=="0" pause
popd
exit /b %IMPORT_EXIT%

:check_node
"%IMPORT_NODE%" -e "if (+process.versions.node.split('.')[0] < 22) process.exit(1)" >nul 2>nul
exit /b %errorlevel%
