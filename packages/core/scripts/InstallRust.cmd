@echo off
rem Installs what an app with a Rust binding needs to build for Android (RetroFuturaGUI's cmake\AndroidHost.cmake): rustup
rem with a default toolchain, and the Rust targets of the Android ABIs RetroFuturaGUI builds. Roux's Setup tab runs it from
rem the Language row of its Android section; it can be run by hand as well. Running it again only adds what's missing:
rem
rem   InstallRust.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt>
rem
rem rustup comes from winget. The Rust host itself is linked with the NDK's clang, build scripts of the crates it uses are
rem built for Windows, with Visual Studio's linker, which the Compiler row of the Setup tab installs
setlocal
set "VERSIONS=%~1"
set "TARGETS="

if "%VERSIONS%"=="" goto usage
if not exist "%VERSIONS%" goto usage

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%VERSIONS%") do (
    if "%%a"=="RUST_TARGETS" set "TARGETS=%%b"
)

set "TARGETS=%TARGETS:,= %"
if not defined CARGO_HOME set "CARGO_HOME=%USERPROFILE%\.cargo"
set "RUSTUP="
where rustup >nul 2>&1 && set "RUSTUP=rustup"
if not defined RUSTUP if exist "%CARGO_HOME%\bin\rustup.exe" set "RUSTUP=%CARGO_HOME%\bin\rustup.exe"

if not defined RUSTUP (
    echo Installing rustup...
    winget install --id Rustlang.Rustup --exact --accept-source-agreements --accept-package-agreements || exit /b 1
)

if not defined RUSTUP if exist "%CARGO_HOME%\bin\rustup.exe" set "RUSTUP=%CARGO_HOME%\bin\rustup.exe"

if not defined RUSTUP (
    echo rustup still isn't there. Install it from https://rustup.rs and run this again.
    exit /b 1
)

echo rustup: %RUSTUP%

rem A toolchain to add the targets to: stable, unless one is chosen already
"%RUSTUP%" show active-toolchain >nul 2>&1 || "%RUSTUP%" default stable || exit /b 1

echo Adding the Android targets: %TARGETS%
"%RUSTUP%" target add %TARGETS% || exit /b 1

if not defined ANDROID_NDK_HOME echo Note: ANDROID_NDK_HOME isn't set. The build links the Rust host with the NDK's clang (Setup.md, section 7).

echo Rust is ready for Android.
exit /b 0

:usage
echo Usage: InstallRust.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt>
exit /b 1
