#!/bin/sh
# CodeAtlas for macOS and Linux: run it to see the showcase map, or pass an
# .atlas.json file to open that map instead:
#
#   sh codeatlas.sh
#   sh codeatlas.sh my.atlas.json
#
# 1. Finds uv, or installs it for this user (after asking).
# 2. Installs CodeAtlas from the codeatlas-*.whl file next to this one,
#    unless that version is installed already.
# 3. Runs "codeatlas demo", or "codeatlas view FILE".

set -u
here=$(cd "$(dirname "$0")" && pwd)

fail() {
    printf '\n %s\n\n Press Enter to close.' "$*" >&2
    read -r _ || true
    exit 1
}

find_uv() {
    command -v uv >/dev/null 2>&1 && return 0
    for dir in "$HOME/.local/bin" "$HOME/.cargo/bin"; do
        if [ -x "$dir/uv" ]; then
            PATH="$dir:$PATH"
            return 0
        fi
    done
    return 1
}

# 1. uv
if ! find_uv; then
    echo
    echo " CodeAtlas needs a small free tool called uv to run."
    echo " It is not on this computer yet, so this can install it now:"
    echo "   - it comes from Astral, the makers of uv: https://astral.sh/uv"
    echo "   - it installs for your user only, into ~/.local/bin"
    echo
    printf ' Press Enter to install uv, or Ctrl+C to stop. '
    read -r _ || exit 1
    if command -v curl >/dev/null 2>&1; then
        curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv could not be installed."
    elif command -v wget >/dev/null 2>&1; then
        wget -qO- https://astral.sh/uv/install.sh | sh || fail "uv could not be installed."
    else
        fail "Neither curl nor wget is here to download uv. See https://docs.astral.sh/uv/"
    fi
    find_uv || fail "uv was installed but cannot be found. Open a new terminal and try again."
fi
export PATH
toolbin=$(uv tool dir --bin 2>/dev/null) && PATH="$toolbin:$PATH"

# 2. CodeAtlas
wheel=
for candidate in "$here"/codeatlas-*.whl; do
    [ -f "$candidate" ] && wheel=$candidate
done
installed=$(codeatlas --version 2>/dev/null | awk '{print $2}')
if [ -n "$wheel" ]; then
    wanted=$(basename "$wheel" | cut -d- -f2)
    if [ "$installed" != "$wanted" ]; then
        echo " Installing CodeAtlas $wanted..."
        uv tool install --force "$wheel" || fail "CodeAtlas could not be installed. The messages above say why."
    fi
elif [ -z "$installed" ]; then
    fail "The CodeAtlas package (codeatlas-*.whl) was not found next to this file. Unzip the whole download first."
fi

# 3. Run
echo
echo " Opening CodeAtlas in your browser. Press Ctrl+C here to stop."
echo
if [ $# -gt 0 ]; then
    codeatlas view "$1" || fail "CodeAtlas stopped with an error. The messages above say why."
else
    codeatlas demo || fail "CodeAtlas stopped with an error. The messages above say why."
fi
