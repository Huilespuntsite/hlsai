@echo off
rem Serves this folder at http://localhost:8080 (needed so the browser pane can be controlled).
cd /d "%~dp0"
echo Open http://localhost:8080 in your browser. Press Ctrl+C to stop.
python -m http.server 8080
