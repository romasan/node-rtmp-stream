@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

call npm.cmd ci
set "status=%errorlevel%"
if not "%status%"=="0" goto done

call cargo fetch --locked
set "status=%errorlevel%"

:done
popd
exit /b %status%
