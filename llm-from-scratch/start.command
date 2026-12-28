#!/bin/sh
# Double-click this file, or run it from a terminal.
cd "$(dirname "$0")" || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo "This needs Python 3 and a C++ compiler. Apple's tools have both. Run:"
  echo "    xcode-select --install"
  exit 1
fi
exec python3 ide.py "$@"
