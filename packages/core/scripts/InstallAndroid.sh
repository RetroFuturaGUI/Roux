#!/usr/bin/env sh
# Installs what building for Android needs on Linux, without Android Studio (Setup.md, section 7): a JDK, the SDK's
# command-line tools in <SDK>/cmdline-tools/latest, the SDK packages AndroidVersions.txt pins (platform-tools, the
# platform, build-tools, the NDK, the emulator and its system image), ANDROID_HOME, ANDROID_NDK_HOME and the tools'
# folders on the PATH, and an emulator named test with a Pixel 7's screen that draws with the graphics card. Roux's Setup
# tab runs it from the SDK row of its Android section; it can be run by hand as well. Running it again only adds what's
# missing:
#
#   InstallAndroid.sh <RetroFuturaGUI/cmake/AndroidVersions.txt>
#
# The SDK goes where ANDROID_HOME points, else into ~/Android/Sdk, which needs no password. The JDK comes from the
# distribution's packages. The command-line tools come from a zip in ~/Downloads when its SHA-1 is the one
# AndroidVersions.txt pins, else from Google. The SDK packages come through the tools' android command, without usage
# data (--no-metrics); it shows the SDK's terms on its first run. Older tools without it use sdkmanager, which asks you to
# accept the SDK's licenses
set -e
versions="${1:-}"

if [ "Linux" != "$(uname -s)" ]; then
    echo "This script is for Linux. On Windows, InstallAndroid.cmd installs the same."
    exit 1
fi

if [ ! -f "$versions" ]; then
    echo "Usage: $0 <RetroFuturaGUI/cmake/AndroidVersions.txt>"
    exit 1
fi

setting() {
    sed -n "s/^$1=//p" "$versions" | tr -d '\r'
}

build="$(setting SDK_CMDLINE_TOOLS_BUILD)"
sha1="$(setting SDK_CMDLINE_TOOLS_SHA1_linux)"
platform="$(setting SDK_PLATFORM)"
buildTools="$(setting SDK_BUILD_TOOLS)"
ndkVersion="$(setting SDK_NDK)"
image="system-images;android-$platform;$(setting SDK_SYSTEM_IMAGE_TAG);$(setting SDK_SYSTEM_IMAGE_ABI)"

if [ -z "$build" ] || [ -z "$ndkVersion" ]; then
    echo "$versions has no SDK_ versions: update the RetroFuturaGUI submodule."
    exit 1
fi

sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
tools="$sdk/cmdline-tools/latest"
ndk="$sdk/ndk/$ndkVersion"
avd="test"
avdFolder="${ANDROID_AVD_HOME:-$HOME/.android/avd}/$avd.avd"
# The SDK's tools find the SDK through it, before the variable reaches new programs.
export ANDROID_HOME="$sdk"

# The major version of a java, 0 when it doesn't run: "17.0.21" is 17, "1.8.0_402" is 8.
javaMajor() {
    version="$("$1" -version 2>&1 | sed -n 's/.* version "\([^"]*\)".*/\1/p' | head -n 1)"

    case "$version" in
        1.*) version="${version#1.}" ;;
    esac

    major="${version%%[!0-9]*}"
    echo "${major:-0}"
}

# A JDK (java and jar) of Java 17 or newer, its folder: JAVA_HOME's, else the one on the PATH, else any in /usr/lib/jvm.
findJdk() {
    onPath=""

    if command -v java >/dev/null 2>&1; then
        onPath="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
    fi

    for folder in "${JAVA_HOME:-}" "$onPath" /usr/lib/jvm/*; do
        if [ -n "$folder" ] && [ -x "$folder/bin/java" ] && [ -x "$folder/bin/jar" ] && [ 17 -le "$(javaMajor "$folder/bin/java")" ]; then
            echo "$folder"
            return 0
        fi
    done

    return 1
}

# The JDK: the SDK's tools and apksigner run on Java 17 or newer, and packing an APK uses its jar.
jdk="$(findJdk || true)"

if [ -z "$jdk" ]; then
    echo "Installing OpenJDK 17..."

    if [ -x /usr/bin/pacman ]; then
        sudo pacman -S --needed jdk17-openjdk
    elif [ -x /usr/bin/apt ]; then
        sudo apt install -y openjdk-17-jdk-headless
    elif [ -x /usr/bin/dnf ]; then
        sudo dnf install -y java-17-openjdk-devel
    else
        echo "Install a JDK of Java 17 or newer from your distribution's packages and run this again."
        exit 1
    fi

    jdk="$(findJdk || true)"
fi

if [ -z "$jdk" ]; then
    echo "Java 17 or newer still isn't there. Install a JDK and run this again."
    exit 1
fi

echo "JDK: $jdk"

if command -v java >/dev/null 2>&1 && [ 17 -gt "$(javaMajor java)" ]; then
    echo "Note: the java on the PATH is older than 17, and the build runs apksigner with it. On Arch: sudo archlinux-java set $(basename "$jdk")"
fi

# sdkmanager and avdmanager take Java from JAVA_HOME, else the java on the PATH.
export JAVA_HOME="$jdk"
export PATH="$jdk/bin:$PATH"

# The command-line tools, in cmdline-tools/latest: anywhere else they don't find the SDK they belong to. A matching zip
# from ~/Downloads, else Google's.
if [ ! -x "$tools/bin/sdkmanager" ]; then
    if [ -e "$tools" ]; then
        echo "$tools is there, but without bin/sdkmanager. Move it away and run this again."
        exit 1
    fi

    archive=""
    downloaded=""

    for candidate in "$HOME"/Downloads/commandlinetools-linux*.zip; do
        if [ -f "$candidate" ] && [ "$sha1" = "$(sha1sum "$candidate" | cut -d ' ' -f 1)" ]; then
            archive="$candidate"
            break
        fi
    done

    if [ -n "$archive" ]; then
        echo "Using $archive"
    else
        archive="$(mktemp)"
        downloaded=1
        url="https://dl.google.com/android/repository/commandlinetools-linux-${build}_latest.zip"
        echo "Downloading $url..."
        curl -fL --proto '=https' --tlsv1.2 -o "$archive" "$url"

        if [ "$sha1" != "$(sha1sum "$archive" | cut -d ' ' -f 1)" ]; then
            rm -f "$archive"
            echo "The download doesn't match its SHA-1 in AndroidVersions.txt. Nothing was kept."
            exit 1
        fi
    fi

    # The zip holds a cmdline-tools folder, which becomes latest.
    unpack="$sdk/cmdline-tools/.unpacking"
    rm -rf "$unpack"
    mkdir -p "$unpack"

    if command -v unzip >/dev/null 2>&1; then
        unzip -q "$archive" -d "$unpack"
    elif command -v bsdtar >/dev/null 2>&1; then
        bsdtar -xf "$archive" -C "$unpack"
    else
        echo "Unpacking it needs unzip or bsdtar. Install one of them and run this again."
        exit 1
    fi

    mv "$unpack/cmdline-tools" "$tools"
    rmdir "$unpack"

    if [ -n "$downloaded" ]; then
        rm -f "$archive"
    fi
fi

echo "Command-line tools: $tools"

echo
echo "Installing the SDK packages..."

if [ -x "$tools/bin/android" ]; then
    "$tools/bin/android" --no-metrics sdk install platform-tools "platforms/android-$platform" "build-tools/$buildTools" \
        "ndk/$ndkVersion" emulator "system-images/android-$platform/$(setting SDK_SYSTEM_IMAGE_TAG)/$(setting SDK_SYSTEM_IMAGE_ABI)"
else
    echo "sdkmanager shows each of the SDK's licenses you haven't accepted yet, and asks for y or N."
    "$tools/bin/sdkmanager" --licenses
    "$tools/bin/sdkmanager" platform-tools "platforms;android-$platform" "build-tools;$buildTools" "ndk;$ndkVersion" emulator "$image"
fi

# ANDROID_HOME, ANDROID_NDK_HOME and the tools' folders on the PATH, in the file Setup.md's section 3 writes: systemd reads
# it at login and hands it to every program, where ~/.bashrc only reaches terminals. An ANDROID_NDK_HOME of your own
# stays, unless its folder is gone.
conf="$HOME/.config/environment.d/retrofuturagui.conf"
mkdir -p "$(dirname "$conf")"
touch "$conf"
changed=""

if ! grep -q '^ANDROID_HOME=' "$conf"; then
    echo "ANDROID_HOME=$sdk" >> "$conf"
    echo "ANDROID_HOME=$sdk"
    changed=1
fi

if ! grep -q '^ANDROID_NDK_HOME=' "$conf"; then
    echo "ANDROID_NDK_HOME=$ndk" >> "$conf"
    echo "ANDROID_NDK_HOME=$ndk"
    changed=1
elif [ ! -d "${ANDROID_NDK_HOME:-}" ]; then
    sed -i "s|^ANDROID_NDK_HOME=.*|ANDROID_NDK_HOME=$ndk|" "$conf"
    echo "ANDROID_NDK_HOME=$ndk"
    changed=1
elif [ "$ANDROID_NDK_HOME" != "$ndk" ]; then
    echo "ANDROID_NDK_HOME stays $ANDROID_NDK_HOME, the SDK packages are for $ndk"
fi

if ! grep -q '^PATH=.*cmdline-tools/latest/bin' "$conf"; then
    echo "PATH=$tools/bin:$sdk/platform-tools:$sdk/emulator:\${PATH}" >> "$conf"
    echo "PATH: added $tools/bin, $sdk/platform-tools and $sdk/emulator"
    changed=1
fi

if [ -z "$changed" ]; then
    echo "ANDROID_HOME, ANDROID_NDK_HOME and the PATH are set already"
fi

# The emulator to run on, with a real phone's screen. Without hw.gpu, OpenGL ES runs in software.
if [ -f "$avdFolder/config.ini" ]; then
    echo "The emulator $avd is there already"
else
    echo no | "$tools/bin/avdmanager" create avd -n "$avd" -k "$image" -d pixel_7

    if [ ! -f "$avdFolder/config.ini" ]; then
        echo "avdmanager made $avd, but not in $(dirname "$avdFolder"). Set hw.gpu.enabled=yes and hw.gpu.mode=host in its config.ini yourself."
        exit 1
    fi

    sed -i '/^hw\.gpu\.enabled=/d; /^hw\.gpu\.mode=/d' "$avdFolder/config.ini"
    printf 'hw.gpu.enabled=yes\nhw.gpu.mode=host\n' >> "$avdFolder/config.ini"
    echo "Emulator: $avd"
fi

if ! "$sdk/emulator/emulator" -accel-check; then
    echo "Note: the emulator needs /dev/kvm, writable by you. Turn on virtualization in the firmware settings; if /dev/kvm is only for the kvm group, sudo usermod -aG kvm \$USER and log in again."
fi

echo
echo "Android is ready. Log out and in once, so ANDROID_HOME, ANDROID_NDK_HOME and the PATH reach every program."
