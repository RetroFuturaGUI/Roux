#!/usr/bin/env sh
# Installs what an app with a C# binding needs to build for Android (RetroFuturaGUI's cmake/AndroidHost.cmake). A .NET
# SDK whose NativeAOT builds for Android (linux-bionic; AndroidVersions.txt names the oldest), and, given the host
# project's folder, the NativeAOT packs for the Android ABIs RetroFuturaGUI builds, fetched by a restore so the first
# build needn't. Roux's Setup tab runs it from the Language row of its Android section; it can be run by hand as well:
#
#   InstallCSharp.sh <RetroFuturaGUI/cmake/AndroidVersions.txt> [<folder with the host's .csproj>]
#
# Without a new enough SDK, Microsoft's dotnet-install.sh puts one into ~/.dotnet (no password), and DOTNET_ROOT and PATH
# are written where programs started from the desktop read them: environment.d with systemd, else ~/.profile. Microsoft
# marks NativeAOT on Android experimental
set -e
versions="${1:-}"
project="${2:-}"

if [ ! -f "$versions" ]; then
    echo "Usage: $0 <RetroFuturaGUI/cmake/AndroidVersions.txt> [<folder with the host's .csproj>]"
    exit 1
fi

setting() {
    sed -n "s/^$1=//p" "$versions" | tr -d '\r'
}

findDotnet() {
    for candidate in "$(command -v dotnet 2>/dev/null || true)" "${DOTNET_ROOT:+$DOTNET_ROOT/dotnet}" "$HOME/.dotnet/dotnet"; do
        if [ -n "$candidate" ] && [ -x "$candidate" ]; then
            echo "$candidate"
            return 0
        fi
    done

    return 1
}

newestSdkMajor() {
    "$1" --list-sdks 2>/dev/null | sed -n 's/^\([0-9][0-9]*\)\..*/\1/p' | sort -n | tail -n 1
}

remember() {
    if [ -d /run/systemd/system ]; then
        file="${XDG_CONFIG_HOME:-$HOME/.config}/environment.d/retrofuturagui.conf"
        mkdir -p "$(dirname "$file")"

        if ! grep -qs '^DOTNET_ROOT=' "$file"; then
            printf '%s\n' '# The .NET SDK (C# bindings, NativeAOT for Android), for programs started from the desktop' \
                "DOTNET_ROOT=$1" "PATH=\${PATH}:$1" >> "$file"
        fi
    elif ! grep -qs 'DOTNET_ROOT=' "$HOME/.profile"; then
        printf '\n%s\n%s\n' "export DOTNET_ROOT=\"$1\"" "export PATH=\"\$PATH:$1\"" >> "$HOME/.profile"
    fi

    echo "DOTNET_ROOT and PATH name $1 from the next login on."
}

channel="$(setting DOTNET_CHANNEL)"
minimum="$(setting DOTNET_MINIMUM)"
dotnet="$(findDotnet || true)"
major=""

if [ -n "$dotnet" ]; then
    major="$(newestSdkMajor "$dotnet")"
fi

if [ -z "$major" ] || [ "$major" -lt "$minimum" ]; then
    echo "Installing the .NET $channel SDK into ~/.dotnet..."
    installer="$(mktemp)"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$installer" https://dot.net/v1/dotnet-install.sh
    bash "$installer" --channel "$channel" --install-dir "$HOME/.dotnet"
    rm -f "$installer"
    dotnet="$HOME/.dotnet/dotnet"
    remember "$HOME/.dotnet"
fi

echo "dotnet: $dotnet ($("$dotnet" --version))"

if [ -n "$project" ]; then
    csproj="$(find "$project" -maxdepth 1 -name '*.csproj' | head -n 1)"

    if [ -z "$csproj" ]; then
        echo "No .csproj in $project: the NativeAOT packs come with the first Android build instead."
    else
        for runtime in linux-bionic-arm64 linux-bionic-x64; do
            echo "Fetching the NativeAOT packs for $runtime..."
            "$dotnet" restore "$csproj" -r "$runtime" -p:PublishAot=true -p:PublishAotUsingRuntimePack=true \
                -p:DisableUnsupportedError=true -p:InvariantGlobalization=true
        done
    fi
fi

echo "C# is ready for Android."
