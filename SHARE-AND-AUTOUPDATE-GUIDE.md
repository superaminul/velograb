# How to Share VeloGrab Publicly + Enable Free Automatic Updates

Because Google's Chrome Web Store charges a \$5 developer fee and prohibits YouTube downloaders, the cleanest **100% free** way to share **VeloGrab** with friends & community—with **1-click automatic updates forever**—is **GitHub + GitHub Pages**:

## One-Time Setup (Takes ~2 Minutes, 100% Free)
1. Create a free public repository on GitHub (e.g. `https://github.com/YOUR_USERNAME/velograb`).
2. Open [`version.json`](version.json) and put your repo name inside `"githubRepo"`:
   ```json
   "githubRepo": "YOUR_USERNAME/velograb"
   ```
3. Upload/push the contents of `youtube-media-downloader` to your GitHub repo.
4. In your GitHub repo → **Settings → Pages → Source: Deploy from branch (`main`, `/docs`)**.
   - GitHub gives you a free live download website: `https://YOUR_USERNAME.github.io/velograb`!

## How Your Friends Install It (1 Click!)
- Just share your website link (`https://YOUR_USERNAME.github.io/velograb`).
- Friends download the ZIP, unzip it, and double-click **`Install-VeloGrab.bat`** — it automatically installs Node.js, yt-dlp, FFmpeg, Deno, starts the silent background engine, copies the extension path to their clipboard, and opens `chrome://extensions`!

## How Automatic Updates Work Whenever You Release Improvements
1. Make your changes and bump `"version"` in `version.json` (e.g. `"2.2.0"` → `"2.3.0"`) and push to GitHub.
2. Every friend's **VeloGrab** popup automatically detects the new version and displays a green **`Update v2.3.0 Available! [Update Now]`** banner.
3. They click **`Update Now`** — VeloGrab downloads the update, updates both the local engine and extension files, restarts the engine, and reloads the Chrome extension automatically!
