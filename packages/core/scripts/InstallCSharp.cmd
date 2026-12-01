@echo off
rem Installs what an app with a C# binding needs to build for Android (RetroFuturaGUI's cmake\AndroidHost.cmake). A .NET
rem SDK whose NativeAOT builds for Android (linux-bionic; AndroidVersions.txt names the oldest), and, given the host
rem project's folder, the NativeAOT packs for the Android ABIs RetroFuturaGUI builds, fetched by a restore so the first
rem build needn't. Roux's Setup tab runs it from the Language row of its Android section; it can be run by hand as well:
rem
rem   InstallCSharp.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt> [<folder with the host's .csproj>]
rem
rem Without a new enough SDK, winget installs Microsoft's. Microsoft marks NativeAOT on Android experimental
setlocal EnableDelayedExpansion
set "VERSIONS=%~1"
set "PROJECT=%~2"

if "%VERSIONS%"=="" goto usage
if not exist "%VERSIONS%" goto usage

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%VERSIONS%") do set "%%a=%%b"
for /f "tokens=1 delims=." %%c in ("%DOTNET_CHANNEL%") do set "CHANNEL_MAJOR=%%c"

call :findDotnet
call :newestMajor

set "INSTALL="
if not defined DOTNET set "INSTALL=1"
if not defined MAJOR set "INSTALL=1"
if defined MAJOR if !MAJOR! LSS %DOTNET_MINIMUM% set "INSTALL=1"

if defined INSTALL (
    echo Installing the .NET %CHANNEL_MAJOR% SDK...
    winget install --id Microsoft.DotNet.SDK.%CHANNEL_MAJOR% --exact --accept-source-agreements --accept-package-agreements || exit /b 1
    set "DOTNET=%ProgramFiles%\dotnet\dotnet.exe"
)

if not exist "%DOTNET%" (
    echo dotnet still isn't there. Install the .NET SDK from https://dotnet.microsoft.com/download and run this again.
    exit /b 1
)

echo dotnet: %DOTNET%

if not "%PROJECT%"=="" (
    set "CSPROJ="
    for %%p in ("%PROJECT%\*.csproj") do if not defined CSPROJ set "CSPROJ=%%~fp"

    if not defined CSPROJ (
        echo No .csproj in %PROJECT%: the NativeAOT packs come with the first Android build instead.
    ) else (
        for %%r in (linux-bionic-arm64 linux-bionic-x64) do (
            echo Fetching the NativeAOT packs for %%r...
            "%DOTNET%" restore "!CSPROJ!" -r %%r -p:PublishAot=true -p:PublishAotUsingRuntimePack=true -p:DisableUnsupportedError=true -p:InvariantGlobalization=true || exit /b 1
        )
    )
)

echo C# is ready for Android.
exit /b 0

rem dotnet on the PATH, else in DOTNET_ROOT or Program Files
:findDotnet
set "DOTNET="
for /f "delims=" %%d in ('where dotnet 2^>nul') do if not defined DOTNET set "DOTNET=%%d"
if not defined DOTNET if defined DOTNET_ROOT if exist "%DOTNET_ROOT%\dotnet.exe" set "DOTNET=%DOTNET_ROOT%\dotnet.exe"
if not defined DOTNET if exist "%ProgramFiles%\dotnet\dotnet.exe" set "DOTNET=%ProgramFiles%\dotnet\dotnet.exe"
exit /b 0

rem The newest SDK's major version: dotnet --list-sdks lists them oldest first
:newestMajor
set "MAJOR="
if not defined DOTNET exit /b 0
for /f "tokens=1 delims=." %%v in ('"%DOTNET%" --list-sdks 2^>nul') do set "MAJOR=%%v"
exit /b 0

:usage
echo Usage: InstallCSharp.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt> [<folder with the host's .csproj>]
exit /b 1
