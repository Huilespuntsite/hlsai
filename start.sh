#!/bin/sh
# Serves this folder at http://localhost:8080 (needed so the browser pane can be controlled).
cd "$(dirname "$0")" || exit 1
echo "Open http://localhost:8080 in your browser. Press Ctrl+C to stop."
python3 -m http.server 8080
