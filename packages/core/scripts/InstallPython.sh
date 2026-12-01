#!/usr/bin/env sh
# Downloads what an app with a Python binding needs to build for Android (RetroFuturaGUI's cmake/AndroidHost.cmake).
# CPython's official Android build from python.org, for each Android ABI RetroFuturaGUI builds, checked against the
# SHA-256 that AndroidVersions.txt pins. It goes into a cache every project shares,
# ${XDG_CACHE_HOME:-~/.cache}/RetroFuturaGUI/Android, where the build looks first. Roux's Setup tab runs it from the
# Language row of its Android section; it can be run by hand as well:
#
#   InstallPython.sh <RetroFuturaGUI/cmake/AndroidVersions.txt>
#
# Nothing is installed on this computer: the app carries the interpreter inside its APK
set -e
versions="${1:-}"

if [ ! -f "$versions" ]; then
    echo "Usage: $0 <RetroFuturaGUI/cmake/AndroidVersions.txt>"
    exit 1
fi

setting() {
    sed -n "s/^$1=//p" "$versions" | tr -d '\r'
}

sha256() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d ' ' -f 1
    else
        shasum -a 256 "$1" | cut -d ' ' -f 1
    fi
}

version="$(setting PYTHON_VERSION)"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/RetroFuturaGUI/Android"
mkdir -p "$cache"

for arch in aarch64 x86_64; do
    name="python-$version-$arch-linux-android.tar.gz"
    file="$cache/$name"
    expected="$(setting "PYTHON_SHA256_$arch")"

    if [ -f "$file" ] && { [ -z "$expected" ] || [ "$(sha256 "$file")" = "$expected" ]; }; then
        echo "$name is there already"
        continue
    fi

    echo "Downloading $name..."
    curl -fL --proto '=https' --tlsv1.2 -o "$file.part" "https://www.python.org/ftp/python/$version/$name"

    if [ -z "$expected" ]; then
        echo "Note: AndroidVersions.txt has no SHA-256 for $name, so it isn't checked."
    elif [ "$(sha256 "$file.part")" != "$expected" ]; then
        rm -f "$file.part"
        echo "$name doesn't match its SHA-256 in AndroidVersions.txt. Nothing was kept."
        exit 1
    fi

    mv "$file.part" "$file"
done

echo "CPython $version for Android is in $cache"
