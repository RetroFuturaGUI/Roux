#!/usr/bin/env sh
# Installs what an app with a Rust binding needs to build for Android (RetroFuturaGUI's cmake/AndroidHost.cmake). rustup
# with a default toolchain, and the Rust targets of the Android ABIs RetroFuturaGUI builds. Roux's Setup tab runs it from
# the Language row of its Android section; it can be run by hand as well. Running it again only adds what's missing:
#
#   InstallRust.sh <RetroFuturaGUI/cmake/AndroidVersions.txt>
#
# rustup comes from Arch's packages where pacman is (it replaces Arch's rust package, which has no Android targets, so
# pacman asks to remove that one), else from rustup's own installer into ~/.cargo, which needs no password
set -e
versions="${1:-}"

if [ ! -f "$versions" ]; then
    echo "Usage: $0 <RetroFuturaGUI/cmake/AndroidVersions.txt>"
    exit 1
fi

setting() {
    sed -n "s/^$1=//p" "$versions" | tr -d '\r'
}

findRustup() {
    if command -v rustup >/dev/null 2>&1; then
        command -v rustup
        return 0
    fi

    if [ -x "${CARGO_HOME:-$HOME/.cargo}/bin/rustup" ]; then
        echo "${CARGO_HOME:-$HOME/.cargo}/bin/rustup"
        return 0
    fi

    return 1
}

rustup="$(findRustup || true)"

if [ -z "$rustup" ]; then
    echo "Installing rustup..."

    if [ -x /usr/bin/pacman ]; then
        sudo pacman -S --needed rustup
    else
        curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --default-toolchain none
    fi

    rustup="$(findRustup || true)"

    if [ -z "$rustup" ]; then
        echo "rustup still isn't there. Install it from https://rustup.rs and run this again."
        exit 1
    fi
fi

echo "rustup: $rustup"

# A toolchain to add the targets to: stable, unless one is chosen already
if ! "$rustup" show active-toolchain >/dev/null 2>&1; then
    "$rustup" default stable
fi

targets="$(setting RUST_TARGETS | tr ',' ' ')"
echo "Adding the Android targets: $targets"
# shellcheck disable=SC2086 # one argument a target
"$rustup" target add $targets

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
    echo "Note: ANDROID_NDK_HOME isn't set. The build links the Rust host with the NDK's clang (Setup.md, section 7)."
fi

echo "Rust is ready for Android."
