#!/usr/bin/env bash
# Install the quantagent datasync LaunchAgent into ~/Library/LaunchAgents/.
#
# Note: the plist hardcodes /Users/justin/project/school/quantAgent and
# /opt/homebrew/bin/uv (Apple Silicon Homebrew). This is acceptable for the
# Phase 1 single-user pivot. If your setup differs, edit
# com.quantagent.datasync.plist before running.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST_SRC="$REPO_ROOT/scripts/launchd/com.quantagent.datasync.plist"
PLIST_DST="$HOME/Library/LaunchAgents/com.quantagent.datasync.plist"
LABEL="com.quantagent.datasync"

if ! command -v uv >/dev/null 2>&1; then
    echo "ERROR: uv is not on PATH. Install uv (https://docs.astral.sh/uv/) before continuing." >&2
    exit 1
fi

UV_PATH="$(command -v uv)"
EXPECTED_UV="/opt/homebrew/bin/uv"
if [[ "$UV_PATH" != "$EXPECTED_UV" ]]; then
    echo "WARNING: uv is at $UV_PATH but the plist hardcodes $EXPECTED_UV." >&2
    echo "         Either edit ProgramArguments[0] in $PLIST_SRC, or symlink uv:" >&2
    echo "             sudo ln -s \"$UV_PATH\" \"$EXPECTED_UV\"" >&2
fi

mkdir -p "$REPO_ROOT/logs"
mkdir -p "$HOME/Library/LaunchAgents"

cp "$PLIST_SRC" "$PLIST_DST"

# Unload first if already loaded (idempotent reinstall).
launchctl unload "$PLIST_DST" 2>/dev/null || true
launchctl load "$PLIST_DST"

if launchctl list | grep -q "$LABEL"; then
    echo "OK: $LABEL loaded. Schedule: Mon-Fri 18:00 local."
    echo "    Logs: $REPO_ROOT/logs/datasync.{out,err}.log"
else
    echo "ERROR: launchctl load completed but $LABEL not visible in list." >&2
    exit 1
fi
