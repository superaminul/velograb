#!/bin/bash
# VeloGrab 1-Click Installer for macOS (Apple Silicon & Intel)
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
echo "============================================================"
echo "      VeloGrab — Fast YouTube MP4 & MP3 Downloader (macOS)"
echo "============================================================"

# Ensure Homebrew PATH is loaded on Apple Silicon & Intel
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.deno/bin:$PATH"

if ! command -v brew >/dev/null 2>&1; then
  echo "[!] Homebrew not found. Installing Homebrew..."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
fi

echo "[1/4] Installing required tools (node, yt-dlp, ffmpeg, deno)..."
command -v node   >/dev/null 2>&1 || brew install node
command -v yt-dlp >/dev/null 2>&1 || brew install yt-dlp
command -v ffmpeg >/dev/null 2>&1 || brew install ffmpeg
command -v deno   >/dev/null 2>&1 || brew install deno

NODE_BIN="$(command -v node)"

echo "[2/4] Setting up silent background LaunchAgent..."
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/com.velograb.engine.plist"
mkdir -p "$PLIST_DIR"

cat > "$PLIST_FILE" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.velograb.engine</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${SCRIPT_DIR}/server/server.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
EOF

echo "[3/4] Starting VeloGrab Local Engine..."
launchctl unload "$PLIST_FILE" 2>/dev/null || true
launchctl load "$PLIST_FILE"

echo "[4/4] Copying Extension path to Clipboard..."
printf "%s" "$SCRIPT_DIR/extension" | pbcopy

echo ""
echo "============================================================"
echo "  SETUP COMPLETE! Last step (10 seconds in Chrome/Brave):"
echo "============================================================"
echo "  1. Open chrome://extensions"
echo "  2. Turn ON 'Developer mode' (top-right)"
echo "  3. Click 'Load unpacked'"
echo "  4. Press Cmd+Shift+G, then Cmd+V (path is copied!) -> Open"
echo "============================================================"
open -a "Google Chrome" "chrome://extensions" 2>/dev/null || true
