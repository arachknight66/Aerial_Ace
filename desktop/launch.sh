#!/bin/sh
# Starts the game. Some distributions forbid the kernel feature Chromium's sandbox
# needs; the game only ever loads its own bundled file, so fall back without it.
here=$(dirname "$(readlink -f "$0")")
if unshare --user true 2>/dev/null; then exec "$here/aerial-ace-bin" "$@"; fi
exec "$here/aerial-ace-bin" --no-sandbox "$@"
