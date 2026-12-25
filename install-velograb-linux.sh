#!/usr/bin/env bash
# VeloGrab 1-Click Installer for Linux (Ubuntu, Debian, Fedora, Arch)
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
echo "============================================================"
echo "      VeloGrab — Fast YouTube MP4 & MP3 Downloader (Linux)"
echo "============================================================"

echo "[1/4] Checking & installing required tools (nodejs, ffmpeg, yt-dlp, curl, unzip)..."
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y nodejs ffmpeg curl unzip
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf install -y nodejs ffmpeg curl unzip
elif command -v pacman >/dev/null 2>&1; then
  sudo pacman -Sy --noconfirm nodejs ffmpeg curl unzip
fi

# Always grab latest yt-dlp binary into ~/.local/bin so YouTube works smoothly
mkdir -p "$HOME/.local/bin"
if ! command -v yt-dlp >/dev/null 2>&1; then
  curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" -o "$HOME/.local/bin/yt-dlp"
  chmod +x "$HOME/.local/bin/yt-dlp"
fi
export PATH="$HOME/.local/bin:$PATH"

NODE_BIN="$(command -v node)"

echo "[2/4] Setting up silent background user service (systemd)..."
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_FILE="$SERVICE_DIR/velograb.service"
mkdir -p "$SERVICE_DIR"

cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=VeloGrab Local YouTube MP4/MP3 Engine
After=network.target

[Service]
ExecStart=${NODE_BIN} ${SCRIPT_DIR}/server/server.js
Restart=on-failure
Environment=PATH=${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
EOF

echo "[3/4] Starting VeloGrab Local Engine..."
if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload
  systemctl --user enable --now velograb.service
else
  nohup "$NODE_BIN" "$SCRIPT_DIR/server/server.js" >/dev/null 2>&1 &
fi

echo "[4/4] Extension folder path:"
echo "  $SCRIPT_DIR/extension"
if command -v xclip >/dev/null 2>&1; then
  printf "%s" "$SCRIPT_DIR/extension" | xclip -selection clipboard
  echo "  (Copied to clipboard!)"
elif command -v wl-copy >/dev/null 2>&1; then
  printf "%s" "$SCRIPT_DIR/extension" | wl-copy
  echo "  (Copied to clipboard!)"
fi

echo ""
echo "============================================================"
echo "  SETUP COMPLETE! Open chrome://extensions -> Developer mode"
echo "  -> Load unpacked -> select: $SCRIPT_DIR/extension"
echo "============================================================"
