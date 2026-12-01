@echo off
rem Downloads what an app with a Python binding needs to build for Android (RetroFuturaGUI's cmake\AndroidHost.cmake).
rem CPython's official Android build from python.org, for each Android ABI RetroFuturaGUI builds, checked against the
rem SHA-256 that AndroidVersions.txt pins. It goes into a cache every project shares, %LOCALAPPDATA%\RetroFuturaGUI\Android,
rem where the build looks first. Roux's Setup tab runs it from the Language row of its Android section; it can be run by
rem hand as well:
rem
rem   InstallPython.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt>
rem
rem Nothing is installed on this computer: the app carries the interpreter inside its APK. curl and certutil come with
rem Windows 10 and newer
setlocal EnableDelayedExpansion
set "VERSIONS=%~1"

if "%VERSIONS%"=="" goto usage
if not exist "%VERSIONS%" goto usage

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%VERSIONS%") do set "%%a=%%b"

set "CACHE=%LOCALAPPDATA%\RetroFuturaGUI\Android"
if not exist "%CACHE%" mkdir "%CACHE%" || exit /b 1

for %%A in (aarch64 x86_64) do (
    set "NAME=python-%PYTHON_VERSION%-%%A-linux-android.tar.gz"
    set "FILE=%CACHE%\!NAME!"
    set "EXPECTED=!PYTHON_SHA256_%%A!"
    set "ACTUAL="
    if exist "!FILE!" call :hash "!FILE!" ACTUAL

    set "HAVE="
    if exist "!FILE!" if not defined EXPECTED set "HAVE=1"
    if exist "!FILE!" if defined EXPECTED if /i "!ACTUAL!"=="!EXPECTED!" set "HAVE=1"

    if defined HAVE (
        echo !NAME! is there already
    ) else (
        echo Downloading !NAME!...
        curl.exe -fL --proto =https --tlsv1.2 -o "!FILE!.part" "https://www.python.org/ftp/python/%PYTHON_VERSION%/!NAME!" || exit /b 1

        if defined EXPECTED (
            call :hash "!FILE!.part" ACTUAL
            if /i not "!ACTUAL!"=="!EXPECTED!" (
                del "!FILE!.part"
                echo !NAME! doesn't match its SHA-256 in AndroidVersions.txt. Nothing was kept.
                exit /b 1
            )
        ) else (
            echo Note: AndroidVersions.txt has no SHA-256 for !NAME!, so it isn't checked.
        )

        move /y "!FILE!.part" "!FILE!" >nul || exit /b 1
    )
)

echo CPython %PYTHON_VERSION% for Android is in %CACHE%
exit /b 0

rem The file's SHA-256 into the variable named second: certutil's second line, without the spaces older Windows put in
:hash
set "%~2="
for /f "skip=1 delims=" %%h in ('certutil -hashfile "%~1" SHA256') do if not defined %~2 set "%~2=%%h"
if defined %~2 set "%~2=!%~2: =!"
exit /b 0

:usage
echo Usage: InstallPython.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt>
exit /b 1
