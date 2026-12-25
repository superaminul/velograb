# TubeStream — YouTube MP4 & MP3 Side Panel Downloader

Fast, zero-limit **YouTube MP4 (`1080p`, `720p`, `480p`, `360p`, `4K`) & MP3 (`320kbps`, `192kbps`)** Chrome / Edge / Brave Side Panel extension powered by a lightweight local `Node.js + yt-dlp + ffmpeg` engine.

---

## Features

- **Direct Watch-Page Button + Docked Side Panel**:
  - Adds a red **MP4 Download + Quality Selector** button right under every YouTube video player (next to Like/Share).
  - Docked **Side Panel** (`Alt+Shift+Y` or right-edge **TubeStream MP4** button) that never closes while browsing.
- **Bonus Telegram YouTube Link Detector**:
  - Open any Telegram Web channel containing `youtu.be` or `youtube.com` lecture links — TubeStream automatically lists all the YouTube videos with their lecture titles so you can batch-download them directly as MP4!
- **Real-Time Progress Bars**:
  - Live `%`, downloaded MB / total MB, transfer speed (`MB/s`), ETA, **Pause**, **Resume**, **Cancel**, **Retry**, and **Show in Folder**.
- **No Limits**:
  - Downloads 1.5-hour+ (`1:30:00` / `3:00:00`) HD lectures smoothly with zero size or daily limits.
  - Saves directly to `Downloads\YouTube Downloads`.

---

## Setup Guide

### 1. Load the Chrome / Edge Extension
1. Go to `chrome://extensions` (or `edge://extensions`).
2. Turn ON **Developer mode** (top-right).
3. Click **Load unpacked** and select the **`extension`** folder:
   `C:\Users\Aminul\.gemini\antigravity\scratch\youtube-media-downloader\extension`

### 2. Local Engine (Already Started!)
- To start manually anytime with a status window: double-click `Start-TubeStream-Engine.bat`
- To run silently in background (no window): double-click `Start-Silent-Background.vbs`
- To auto-start silently every time Windows turns on: double-click `Enable-AutoStart-Silent.bat`
