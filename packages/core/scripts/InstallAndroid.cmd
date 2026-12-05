@echo off
rem Installs what building for Android needs on Windows, without Android Studio (Setup.md, section 7): a JDK, the SDK's
rem command-line tools in <SDK>\cmdline-tools\latest, the SDK packages AndroidVersions.txt pins (platform-tools, the
rem platform, build-tools, the NDK, the emulator and its system image), ANDROID_HOME, ANDROID_NDK_HOME and the tools'
rem folders on your Path, and an emulator named test with a Pixel 7's screen that draws with the graphics card. Roux's
rem Setup tab runs it from the SDK row of its Android section; it can be run by hand as well. Running it again only adds
rem what's missing:
rem
rem   InstallAndroid.cmd <RetroFuturaGUI\cmake\AndroidVersions.txt>
rem
rem The SDK goes where ANDROID_HOME points, else into %LOCALAPPDATA%\Android\Sdk. The JDK comes from winget. The
rem command-line tools come from a zip in your Downloads folder when its SHA-1 is the one AndroidVersions.txt pins, else
rem from Google. The SDK packages come through the tools' android command, without usage data (--no-metrics); it shows the
rem SDK's terms on its first run. Older tools without it use sdkmanager, which asks you to accept the SDK's licenses
setlocal EnableDelayedExpansion
set "VERSIONS=%~1"

if "%VERSIONS%"=="" goto usage
if not exist "%VERSIONS%" goto usage

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%VERSIONS%") do set "%%a=%%b"

if not defined SDK_NDK goto oldVersions
if not defined SDK_CMDLINE_TOOLS_BUILD goto oldVersions

set "SDK=%ANDROID_HOME%"
if not defined SDK set "SDK=%LOCALAPPDATA%\Android\Sdk"
set "TOOLS=%SDK%\cmdline-tools\latest"
set "NDK=%SDK%\ndk\%SDK_NDK%"
set "IMAGE=system-images;android-%SDK_PLATFORM%;%SDK_SYSTEM_IMAGE_TAG%;%SDK_SYSTEM_IMAGE_ABI%"
set "AVD=test"
set "AVD_HOME=%ANDROID_AVD_HOME%"
if not defined AVD_HOME set "AVD_HOME=%USERPROFILE%\.android\avd"
rem The SDK's tools find the SDK through it, before the variable reaches new programs.
set "ANDROID_HOME=%SDK%"

rem The JDK: the SDK's tools and apksigner run on Java 17 or newer, and packing an APK uses its jar.
call :findJdk

if not defined JDK (
    echo Installing Microsoft's OpenJDK 17...
    winget install --id Microsoft.OpenJDK.17 --exact --accept-source-agreements --accept-package-agreements || exit /b 1
    call :findJdk
)

if not defined JDK (
    echo Java 17 or newer still isn't there. Install a JDK from https://learn.microsoft.com/java/openjdk/download and run this again.
    exit /b 1
)

echo JDK: %JDK%
rem sdkmanager and avdmanager take Java from JAVA_HOME; a terminal opened before the install has no java on its Path.
set "JAVA_HOME=%JDK%"
set "PATH=%JDK%\bin;%PATH%"

rem The command-line tools, in cmdline-tools\latest: anywhere else they don't find the SDK they belong to.
if not exist "%TOOLS%\bin\sdkmanager.bat" call :installTools
if not exist "%TOOLS%\bin\sdkmanager.bat" exit /b 1
echo Command-line tools: %TOOLS%

echo.
echo Installing the SDK packages...
if not exist "%TOOLS%\bin\android.exe" goto sdkmanager
"%TOOLS%\bin\android.exe" --no-metrics sdk install platform-tools platforms/android-%SDK_PLATFORM% build-tools/%SDK_BUILD_TOOLS% ndk/%SDK_NDK% emulator system-images/android-%SDK_PLATFORM%/%SDK_SYSTEM_IMAGE_TAG%/%SDK_SYSTEM_IMAGE_ABI% || exit /b 1
goto packagesDone

:sdkmanager
echo sdkmanager shows each of the SDK's licenses you haven't accepted yet, and asks for y or N.
call "%TOOLS%\bin\sdkmanager.bat" --licenses || exit /b 1
call "%TOOLS%\bin\sdkmanager.bat" platform-tools "platforms;android-%SDK_PLATFORM%" "build-tools;%SDK_BUILD_TOOLS%" "ndk;%SDK_NDK%" emulator "%IMAGE%" || exit /b 1

:packagesDone

rem ANDROID_HOME, ANDROID_NDK_HOME and the tools' folders on your Path, for every program started from now on. Path is
rem written back the way the registry keeps it, so the %VARIABLES% in it stay; setting ANDROID_HOME last tells Windows.
rem An ANDROID_NDK_HOME of your own stays, unless its folder is gone.
set "PS=$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true); $changed = $false;"
set "PS=!PS! if ($env:SDK -ne $key.GetValue('ANDROID_HOME')) { 'ANDROID_HOME=' + $env:SDK; $changed = $true }"
set "PS=!PS! $ndk = $key.GetValue('ANDROID_NDK_HOME');"
set "PS=!PS! if (-not $ndk -or -not (Test-Path $ndk)) { $key.SetValue('ANDROID_NDK_HOME', $env:NDK); 'ANDROID_NDK_HOME=' + $env:NDK; $changed = $true }"
set "PS=!PS! elseif ($ndk -ne $env:NDK) { 'ANDROID_NDK_HOME stays ' + $ndk + ', the SDK packages are for ' + $env:NDK }"
set "PS=!PS! $parts = @($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames') -split ';' | Where-Object { $_ });"
set "PS=!PS! $expanded = @($parts | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') });"
set "PS=!PS! foreach ($folder in 'cmdline-tools\latest\bin', 'platform-tools', 'emulator') { $full = Join-Path $env:SDK $folder;"
set "PS=!PS! if ($expanded -notcontains $full) { $parts += $full; 'Path: added ' + $full; $changed = $true } }"
set "PS=!PS! if ($changed) { $key.SetValue('Path', ($parts -join ';'), 'ExpandString'); [Environment]::SetEnvironmentVariable('ANDROID_HOME', $env:SDK, 'User') }"
set "PS=!PS! else { 'ANDROID_HOME, ANDROID_NDK_HOME and the Path are set already' }"
powershell -NoProfile -ExecutionPolicy Bypass -Command "!PS!" || exit /b 1

rem The emulator to run on, with a real phone's screen. Without hw.gpu, OpenGL ES runs in software.
if exist "%AVD_HOME%\%AVD%.avd\config.ini" goto avdThere
echo no| "%TOOLS%\bin\avdmanager.bat" create avd -n %AVD% -k "%IMAGE%" -d pixel_7 || exit /b 1
set "CONFIG=%AVD_HOME%\%AVD%.avd\config.ini"

if not exist "%CONFIG%" (
    echo avdmanager made %AVD%, but not in !AVD_HOME!. Set hw.gpu.enabled=yes and hw.gpu.mode=host in its config.ini yourself.
    exit /b 1
)

findstr /v /b /c:"hw.gpu.enabled=" /c:"hw.gpu.mode=" "%CONFIG%" > "%CONFIG%.new"
>> "%CONFIG%.new" echo hw.gpu.enabled=yes
>> "%CONFIG%.new" echo hw.gpu.mode=host
move /y "%CONFIG%.new" "%CONFIG%" >nul || exit /b 1
echo Emulator: %AVD%
goto avdDone

:avdThere
echo The emulator %AVD% is there already

:avdDone
"%SDK%\emulator\emulator.exe" -accel-check
if errorlevel 1 echo Note: the emulator needs hardware virtualization. Turn on Windows Hypervisor Platform in "Turn Windows features on or off", then restart.

echo.
echo Android is ready. Open a new terminal, and restart VS Code and Roux, so ANDROID_HOME, ANDROID_NDK_HOME and the Path reach them.
exit /b 0

rem A JDK with Java 17 or newer into JDK, its folder: JAVA_HOME's, else the newest of Microsoft's, else the one on the Path.
:findJdk
set "JDK="
if defined JAVA_HOME call :tryJdk "%JAVA_HOME%"
if not defined JDK for /f "delims=" %%d in ('dir /b /ad /o-n "%ProgramFiles%\Microsoft\jdk-*" 2^>nul') do if not defined JDK call :tryJdk "%ProgramFiles%\Microsoft\%%d"
if not defined JDK for /f "delims=" %%j in ('where java 2^>nul') do if not defined JDK call :tryJdk "%%~dpj.."
exit /b 0

rem Takes the folder into JDK when it holds a JDK (java and jar) of Java 17 or newer: "17.0.21" is 17, "1.8.0_402" is 8.
:tryJdk
if not exist "%~1\bin\java.exe" exit /b 0
if not exist "%~1\bin\jar.exe" exit /b 0
set "JAVA_VERSION="
set "MAJOR=0"
"%~1\bin\java.exe" -version 2>"%TEMP%\InstallAndroid-java.txt"
for /f "tokens=3" %%v in ('findstr /c:" version " "%TEMP%\InstallAndroid-java.txt"') do if not defined JAVA_VERSION set "JAVA_VERSION=%%~v"
del "%TEMP%\InstallAndroid-java.txt" 2>nul
for /f "tokens=1,2 delims=." %%m in ("%JAVA_VERSION%") do if "%%m"=="1" (set "MAJOR=%%n") else set "MAJOR=%%m"
if %MAJOR% GEQ 17 for %%f in ("%~1") do set "JDK=%%~ff"
exit /b 0

rem Unpacks the pinned command-line tools into cmdline-tools\latest: a matching zip from Downloads, else Google's.
:installTools
if exist "%TOOLS%" (
    echo !TOOLS! is there, but without bin\sdkmanager.bat. Move it away and run this again.
    exit /b 1
)

set "ZIP="
set "DOWNLOADED="

for %%z in ("%USERPROFILE%\Downloads\commandlinetools-win*.zip") do if not defined ZIP (
    call :hash "%%~fz" SHA1 ACTUAL
    if /i "!ACTUAL!"=="%SDK_CMDLINE_TOOLS_SHA1_win%" set "ZIP=%%~fz"
)

if defined ZIP (
    echo Using !ZIP!
) else (
    set "ZIP=%TEMP%\commandlinetools-win-%SDK_CMDLINE_TOOLS_BUILD%_latest.zip"
    set "DOWNLOADED=1"
    echo Downloading the command-line tools, build %SDK_CMDLINE_TOOLS_BUILD%...
    curl.exe -fL --proto =https --tlsv1.2 -o "!ZIP!" "https://dl.google.com/android/repository/commandlinetools-win-%SDK_CMDLINE_TOOLS_BUILD%_latest.zip" || exit /b 1
    call :hash "!ZIP!" SHA1 ACTUAL

    if /i not "!ACTUAL!"=="%SDK_CMDLINE_TOOLS_SHA1_win%" (
        del "!ZIP!"
        echo The download doesn't match its SHA-1 in AndroidVersions.txt. Nothing was kept.
        exit /b 1
    )
)

rem The zip holds a cmdline-tools folder, which becomes latest. Windows' own tar unpacks zips, Git's doesn't.
set "UNPACK=%SDK%\cmdline-tools\.unpacking"
if exist "%UNPACK%" rmdir /s /q "%UNPACK%"
mkdir "%UNPACK%" || exit /b 1
"%SystemRoot%\System32\tar.exe" -xf "%ZIP%" -C "%UNPACK%" || exit /b 1
move "%UNPACK%\cmdline-tools" "%TOOLS%" >nul || exit /b 1
rmdir "%UNPACK%"
if defined DOWNLOADED del "%ZIP%"
exit /b 0

rem The file's hash, by the algorithm named second, into the variable named third: certutil's second line, without the
rem spaces older Windows put in.
:hash
set "%~3="
for /f "skip=1 delims=" %%h in ('certutil -hashfile "%~1" %~2') do if not defined %~3 set "%~3=%%h"
if defined %~3 set "%~3=!%~3: =!"
exit /b 0

:oldVersions
echo %VERSIONS% has no SDK_ versions: update the RetroFuturaGUI submodule.
exit /b 1

:usage
echo Usage: InstallAndroid.cmd ^<RetroFuturaGUI\cmake\AndroidVersions.txt^>
exit /b 1
