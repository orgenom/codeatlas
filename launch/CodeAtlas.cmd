@echo off
rem CodeAtlas for Windows: double-click to see the showcase map,
rem or drag an .atlas.json file onto this file to open that map.
rem
rem 1. Finds uv, or installs it for this user (after asking).
rem 2. Installs CodeAtlas from the codeatlas-*.whl file next to this one,
rem    unless that version is installed already.
rem 3. Runs "codeatlas demo", or "codeatlas view FILE" for a dropped file.
rem
rem No blocks in parentheses below, on purpose: PATH often holds "(x86)",
rem which would end a block early. Everything goes through labels instead.

setlocal EnableExtensions DisableDelayedExpansion
title CodeAtlas
set "HERE=%~dp0"
set "ATLAS=%~1"

rem ---- 1. uv ---------------------------------------------------------------
call :find_uv
if defined UV_FOUND goto have_uv

echo.
echo  CodeAtlas needs a small free tool called uv to run.
echo  It is not on this computer yet, so this window can install it now.
echo.
echo   - It comes from Astral, the makers of uv: https://astral.sh/uv
echo   - It installs for your Windows user only, in the .local\bin folder
echo     of your user folder.
echo   - It does not need administrator rights.
echo.
echo  Press any key to install uv, or close this window to stop.
pause >nul
echo.
echo  Installing uv...
powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex"
if errorlevel 1 goto uv_failed
call :find_uv
if not defined UV_FOUND goto uv_failed

:have_uv
rem Where "uv tool install" puts programs. Put it first on PATH for this window.
set "TOOLBIN="
for /f "usebackq delims=" %%D in (`uv tool dir --bin`) do set "TOOLBIN=%%D"
if defined TOOLBIN set "PATH=%TOOLBIN%;%PATH%"

rem ---- 2. CodeAtlas --------------------------------------------------------
set "WHEEL="
for %%W in ("%HERE%codeatlas-*.whl") do set "WHEEL=%%~fW"
if not defined WHEEL goto no_wheel

rem The wheel is named codeatlas-VERSION-py3-none-any.whl.
set "WANTED="
for %%N in ("%WHEEL%") do for /f "tokens=2 delims=-" %%V in ("%%~nN") do set "WANTED=%%V"
call :installed_version
if not defined INSTALLED goto install
if "%INSTALLED%"=="%WANTED%" goto run

:install
echo.
echo  Installing CodeAtlas %WANTED%...
uv tool install --force "%WHEEL%"
if errorlevel 1 goto install_failed
goto run

:no_wheel
rem No wheel here: carry on if CodeAtlas is installed already.
call :installed_version
if defined INSTALLED goto run
echo.
echo  The CodeAtlas package was not found next to this file.
echo  It is the file whose name starts with codeatlas- and ends with .whl.
echo.
echo  If you opened this file from inside the zip, unzip the whole zip first
echo  (right-click it, then Extract All), and double-click CodeAtlas.cmd in
echo  the folder that makes.
goto failed

rem ---- 3. Run --------------------------------------------------------------
:run
echo.
if defined ATLAS goto run_view
echo  Opening the CodeAtlas showcase in your browser.
echo  Keep this window open while you look around. Close it to stop.
echo.
codeatlas demo
if errorlevel 1 goto run_failed
goto done

:run_view
rem The name is printed through FOR, so characters such as and-signs in it are safe.
for %%A in ("%ATLAS%") do echo  Opening %%~nxA in your browser.
echo  Keep this window open while you look around. Close it to stop.
echo.
codeatlas view "%ATLAS%"
if errorlevel 1 goto run_failed
goto done

rem ---- Errors --------------------------------------------------------------
:uv_failed
echo.
echo  uv could not be installed. Check the internet connection and try again,
echo  or install uv by hand from https://docs.astral.sh/uv/ and run this again.
goto failed

:install_failed
echo.
echo  CodeAtlas could not be installed. The messages above say why.
echo  The first install needs an internet connection. If CodeAtlas is
echo  open in another window, close that window first.
goto failed

:run_failed
echo.
echo  CodeAtlas stopped with an error. The messages above say why.
goto failed

:failed
echo.
echo  Press any key to close this window.
pause >nul
endlocal
exit /b 1

:done
endlocal
exit /b 0

rem ---- Helpers -------------------------------------------------------------
:find_uv
rem Sets UV_FOUND when uv runs, looking on PATH and where its installer puts it.
set "UV_FOUND="
where uv >nul 2>nul
if not errorlevel 1 set "UV_FOUND=1"
if defined UV_FOUND goto :eof
if exist "%USERPROFILE%\.local\bin\uv.exe" set "PATH=%USERPROFILE%\.local\bin;%PATH%"
if exist "%USERPROFILE%\.cargo\bin\uv.exe" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
where uv >nul 2>nul
if not errorlevel 1 set "UV_FOUND=1"
goto :eof

:installed_version
rem Sets INSTALLED to the version "codeatlas --version" prints, if it runs.
set "INSTALLED="
where codeatlas >nul 2>nul
if errorlevel 1 goto :eof
for /f "tokens=2" %%V in ('codeatlas --version 2^>nul') do set "INSTALLED=%%V"
goto :eof
