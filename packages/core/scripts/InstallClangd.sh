#!/usr/bin/env sh
# Installs clangd on Linux. The C++ language server that gives editors completion, errors as you type and navigation
# (VS Code's clangd extension, Qt Creator, Kate, Neovim, Emacs and others). It reads the compile_commands.json in each of
# the project's build folders, so it sees the code the way the build compiles it. Optional, but recommended. Roux's Setup
# tab runs it from its clangd row; it can be run by hand as well. Running it again does nothing once clangd is there:
#
#   InstallClangd.sh
#
# clangd comes from the distribution's packages: clang on Arch (clangd is part of it), clangd on Debian and Ubuntu,
# clang-tools-extra on Fedora. Elsewhere, clangd's newest release from github.com/clangd/clangd goes into
# ~/.local/share/clangd, with ~/.local/bin/clangd leading to it, which needs no password
set -e

if [ "Linux" != "$(uname -s)" ]; then
    echo "This script is for Linux. On Windows, InstallClangd.cmd installs clangd; on macOS, brew install llvm."
    exit 1
fi

if command -v clangd >/dev/null 2>&1; then
    echo "clangd is there already: $(command -v clangd) ($(clangd --version | head -n 1))"
    exit 0
fi

if [ -x "$HOME/.local/bin/clangd" ]; then
    echo "clangd is there already: $HOME/.local/bin/clangd, though ~/.local/bin isn't on the PATH"
    exit 0
fi

# clangd's own release, for distributions without a package of it
fromGithub() {
    prefix="$HOME/.local"
    echo "Looking up clangd's newest release on GitHub..."
    url="$(curl -fsSL --proto '=https' --tlsv1.2 https://api.github.com/repos/clangd/clangd/releases/latest \
        | sed -n 's/.*"browser_download_url": *"\(https:[^"]*\/clangd-linux-[^"/]*\.zip\)".*/\1/p' | head -n 1)"

    if [ -z "$url" ]; then
        echo "No Linux download in clangd's newest release. Get it from https://github.com/clangd/clangd/releases and run this again."
        exit 1
    fi

    archive="$(mktemp)"
    echo "Downloading $url..."
    curl -fL --proto '=https' --tlsv1.2 -o "$archive" "$url"
    mkdir -p "$prefix/share/clangd" "$prefix/bin"

    if command -v unzip >/dev/null 2>&1; then
        unzip -q -o "$archive" -d "$prefix/share/clangd"
    elif command -v bsdtar >/dev/null 2>&1; then
        bsdtar -xf "$archive" -C "$prefix/share/clangd"
    else
        rm -f "$archive"
        echo "Unpacking it needs unzip or bsdtar. Install one of them and run this again."
        exit 1
    fi

    rm -f "$archive"

    # The zip holds clangd_<version>/bin/clangd and the headers clangd needs next to it; the newest version wins
    folder="$(find "$prefix/share/clangd" -mindepth 1 -maxdepth 1 -type d -name 'clangd_*' | sort -V | tail -n 1)"
    ln -sf "$folder/bin/clangd" "$prefix/bin/clangd"

    case ":$PATH:" in
        *":$prefix/bin:"*) ;;
        *) echo "Note: ~/.local/bin isn't on the PATH. Add it, or point the editor at $prefix/bin/clangd (VS Code: clangd.path)." ;;
    esac
}

echo "Installing clangd..."

if [ -x /usr/bin/pacman ]; then
    sudo pacman -S --needed clang
elif [ -x /usr/bin/apt ]; then
    sudo apt install -y clangd
elif [ -x /usr/bin/dnf ]; then
    sudo dnf install -y clang-tools-extra
else
    fromGithub
fi

clangd="$(command -v clangd 2>/dev/null || true)"

if [ -z "$clangd" ] && [ -x "$HOME/.local/bin/clangd" ]; then
    clangd="$HOME/.local/bin/clangd"
fi

if [ -z "$clangd" ]; then
    echo "clangd still isn't there. Get it from https://github.com/clangd/clangd/releases and run this again."
    exit 1
fi

echo "clangd: $clangd ($("$clangd" --version | head -n 1))"
echo "Editors find it on the PATH. In VS Code, the clangd extension (llvm-vs-code-extensions.vscode-clangd) uses it."
