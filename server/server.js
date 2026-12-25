// VeloGrab Local High-Speed MP4 & MP3 Engine v2.2.0
// Zero-dependency Node.js + yt-dlp + ffmpeg + deno
// Features:
// - UTF-8 JSON-escaped titles & filenames (perfect Bengali/Emoji/pipe support on Windows)
// - Persistent settings across reboots (server/data/settings.json)
// - Vertical YouTube Shorts + Landscape resolution detection & matching
// - Fast direct HTTPS DASH streaming (skip=hls) + 10M chunks + 403 auto-recovery
// - Built-in GitHub Auto-Updater (/check-update & /apply-update) for effortless friend updates!

const http = require('http');
const https = require('https');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 38450;
const HOST = '127.0.0.1';
const ROOT_DIR = path.resolve(__dirname, '..');
const VERSION_FILE = path.join(ROOT_DIR, 'version.json');
const DATA_DIR = path.join(__dirname, 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

function readLocalVersionMeta() {
  try {
    if (fs.existsSync(VERSION_FILE)) {
      return JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    }
  } catch (_) {}
  return { name: 'VeloGrab', version: '2.2.0', githubRepo: '', branch: 'main', notes: '' };
}

const localMeta = readLocalVersionMeta();

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

// -------------------- Cross-Platform Tool Path Discovery --------------------
function walkFindFile(dir, targetFile, maxDepth) {
  if (maxDepth < 0) return null;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name.toLowerCase() === targetFile.toLowerCase()) return full;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        const res = walkFindFile(path.join(dir, e.name), targetFile, maxDepth - 1);
        if (res) return res;
      }
    }
  } catch (_) {}
  return null;
}

function findExecutable(baseName, wingetHintSubstr, platformOverride = process.platform) {
  const isWin = platformOverride === 'win32';
  const exeName = isWin ? `${baseName}.exe` : baseName;

  // 1. Check portable local bin/ folder first (works on ALL Windows versions without winget!)
  const localBin = path.join(ROOT_DIR, 'bin', exeName);
  if (fs.existsSync(localBin)) return localBin;

  if (isWin) {
    // 2. Windows: WinGet packages, Scoop, Chocolatey
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (wingetHintSubstr && fs.existsSync(wingetDir)) {
      try {
        for (const pkg of fs.readdirSync(wingetDir)) {
          if (pkg.toLowerCase().includes(wingetHintSubstr.toLowerCase())) {
            const found = walkFindFile(path.join(wingetDir, pkg), exeName, 3);
            if (found) return found;
          }
        }
      } catch (_) {}
    }
    const winFallbacks = [
      path.join(os.homedir(), 'scoop', 'shims', exeName),
      path.join(os.homedir(), '.deno', 'bin', exeName),
      path.join('C:\\ProgramData\\chocolatey\\bin', exeName)
    ];
    for (const p of winFallbacks) {
      if (fs.existsSync(p)) return p;
    }
    return exeName;
  }

  // 3. macOS & Linux standard locations (including Apple Silicon Homebrew & user local bins)
  const unixDirs =
    platformOverride === 'darwin'
      ? ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.deno', 'bin'), path.join(os.homedir(), '.local', 'bin'), '/usr/bin']
      : ['/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.deno', 'bin'), '/snap/bin'];

  for (const d of unixDirs) {
    const candidate = path.join(d, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return exeName;
}

const YTDLP_BIN = findExecutable('yt-dlp', 'yt-dlp.yt-dlp');
const FFMPEG_BIN = findExecutable('ffmpeg', 'FFmpeg');
const DENO_BIN = findExecutable('deno', 'DenoLand.Deno');

const FFMPEG_DIR = FFMPEG_BIN.includes(path.sep) ? path.dirname(FFMPEG_BIN) : '';
const DENO_DIR = DENO_BIN.includes(path.sep) ? path.dirname(DENO_BIN) : '';

function buildChildEnv() {
  const extraDirs = [DENO_DIR, FFMPEG_DIR, path.join(ROOT_DIR, 'bin')];
  if (IS_MAC) extraDirs.push('/opt/homebrew/bin', '/usr/local/bin');
  if (IS_LINUX) extraDirs.push('/usr/local/bin', path.join(os.homedir(), '.local', 'bin'));
  const filtered = extraDirs.filter(Boolean);
  const currentPath = process.env.PATH || process.env.Path || '';
  return {
    ...process.env,
    PATH: filtered.length > 0 ? `${filtered.join(path.delimiter)}${path.delimiter}${currentPath}` : currentPath,
    PYTHONUNBUFFERED: '1',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8'
  };
}

// -------------------- Persistent Settings & State --------------------
const settings = {
  concurrency: 2,
  defaultFormat: '720p',
  subfolder: 'VeloGrab Downloads',
  concurrentFragments: 4,
  preferSmallSize: false
};

try {
  if (fs.existsSync(SETTINGS_FILE)) {
    Object.assign(settings, JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')));
  }
} catch (_) {}

function saveSettings() {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (_) {}
}

const tasks = new Map();
const activeProcs = new Map();
const infoCache = new Map();
const sseClients = new Set();
let taskSeq = 0;
let activeCount = 0;
let broadcastTimer = null;
let updateStatus = {
  checked: false,
  available: false,
  currentVersion: localMeta.version || '2.2.0',
  latestVersion: localMeta.version || '2.2.0',
  notes: '',
  updating: false,
  repoConfigured: Boolean(localMeta.githubRepo && localMeta.githubRepo.includes('/'))
};

function getDownloadDirectory(customSubfolder) {
  const baseDownloads = path.join(os.homedir(), 'Downloads');
  const sub = (customSubfolder !== undefined ? customSubfolder : settings.subfolder)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim();
  const targetDir = sub ? path.join(baseDownloads, sub) : baseDownloads;
  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

function extractYoutubeId(url) {
  if (!url) return '';
  const m =
    url.match(/(?:v=|\/shorts\/|\/live\/|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{11})/) ||
    url.match(/^([A-Za-z0-9_-]{11})$/);
  return m ? m[1] : '';
}

function normalizeYoutubeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const vid = extractYoutubeId(trimmed);
  if (vid) return `https://www.youtube.com/watch?v=${vid}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return '';
}

function formatLabel(fmt) {
  const labels = {
    best: 'MP4 Best',
    '2160p': 'MP4 4K (2160p)',
    '1440p': 'MP4 2K (1440p)',
    '1080p': 'MP4 1080p HD',
    '720p': 'MP4 720p HD',
    '480p': 'MP4 480p',
    '360p': 'MP4 360p',
    '240p': 'MP4 240p',
    '144p': 'MP4 144p',
    'mp3-320': 'MP3 320kbps',
    'mp3-192': 'MP3 192kbps'
  };
  return labels[fmt] || fmt;
}

function buildYtDlpFormatArgs(fmt, allowHlsFallback = false) {
  if (fmt === 'mp3-320') {
    const audioSel = allowHlsFallback ? 'bestaudio/best' : 'bestaudio[protocol=https]/bestaudio/best';
    return ['-f', audioSel, '-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  }
  if (fmt === 'mp3-192') {
    const audioSel = allowHlsFallback ? 'bestaudio/best' : 'bestaudio[protocol=https]/bestaudio/best';
    return ['-f', audioSel, '-x', '--audio-format', 'mp3', '--audio-quality', '192K'];
  }

  const heightMatch = String(fmt || '').match(/^(\d+)p$/);
  const maxR = heightMatch ? Number(heightMatch[1]) : 0;
  const hF = maxR > 0 ? `[height<=${maxR}]` : '';
  const wF = maxR > 0 ? `[width<=${maxR}]` : '';

  if (allowHlsFallback) {
    const fallbackSel = maxR > 0
      ? `bestvideo${hF}[ext=mp4]+bestaudio[ext=m4a]/bestvideo${wF}[ext=mp4]+bestaudio[ext=m4a]/bestvideo${hF}+bestaudio/best${hF}/best`
      : 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best';
    return ['-f', fallbackSel, '--merge-output-format', 'mp4'];
  }

  const codec = settings.preferSmallSize ? '[vcodec^=av01]' : '[vcodec^=avc1]';
  const selector = [
    `bestvideo${hF}[protocol=https][ext=mp4]${codec}+bestaudio[protocol=https][ext=m4a]`,
    `bestvideo${wF}[protocol=https][ext=mp4]${codec}+bestaudio[protocol=https][ext=m4a]`,
    `bestvideo${hF}[protocol=https][ext=mp4]+bestaudio[protocol=https][ext=m4a]`,
    `bestvideo${wF}[protocol=https][ext=mp4]+bestaudio[protocol=https][ext=m4a]`,
    `bestvideo${hF}[protocol=https]+bestaudio[protocol=https]`,
    `best${hF}[protocol=https]`,
    `best${hF}`,
    'best'
  ].join('/');

  return ['-f', selector, '--merge-output-format', 'mp4'];
}

// -------------------- GitHub Auto-Update Checker & Applier --------------------
function compareSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map(Number);
  const pb = String(b || '0.0.0').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function fetchJsonHttps(url) {
  return new Promise((resolve) => {
    https
      .get(url, { headers: { 'User-Agent': 'VeloGrab-Updater/2.2' }, timeout: 8000 }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let body = '';
        res.on('data', (c) => (body += c.toString('utf8')));
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch (_) { resolve(null); }
        });
      })
      .on('error', () => resolve(null))
      .on('timeout', function () { this.destroy(); resolve(null); });
  });
}

async function checkForUpdates() {
  const meta = readLocalVersionMeta();
  const repo = (meta.githubRepo || '').trim();
  const branch = (meta.branch || 'main').trim();
  updateStatus.currentVersion = meta.version || '2.2.0';
  updateStatus.repoConfigured = Boolean(repo && repo.includes('/'));

  if (!updateStatus.repoConfigured) {
    updateStatus.checked = true;
    updateStatus.available = false;
    return updateStatus;
  }

  const remoteUrl = `https://raw.githubusercontent.com/${repo}/${branch}/version.json?t=${Date.now()}`;
  const remote = await fetchJsonHttps(remoteUrl);
  updateStatus.checked = true;
  if (remote && remote.version && compareSemver(remote.version, updateStatus.currentVersion) > 0) {
    updateStatus.available = true;
    updateStatus.latestVersion = remote.version;
    updateStatus.notes = remote.notes || 'New improvements & bug fixes';
  } else {
    updateStatus.available = false;
    updateStatus.latestVersion = updateStatus.currentVersion;
  }
  broadcastState(true);
  return updateStatus;
}

function applyGitHubUpdate() {
  const meta = readLocalVersionMeta();
  const repo = (meta.githubRepo || '').trim();
  const branch = (meta.branch || 'main').trim();
  if (!repo || !repo.includes('/')) {
    return Promise.resolve({ ok: false, error: 'GitHub repo not configured in version.json yet.' });
  }

  updateStatus.updating = true;
  broadcastState(true);

  const zipUrl = `https://github.com/${repo}/archive/refs/heads/${branch}.zip`;

  const finishUpdate = (resolve, err, stdout) => {
    updateStatus.updating = false;
    if (err || !String(stdout || '').includes('UPDATE_APPLIED')) {
      broadcastState(true);
      resolve({ ok: false, error: err ? err.message : 'Update failed' });
      return;
    }
    updateStatus.available = false;
    updateStatus.currentVersion = readLocalVersionMeta().version;
    broadcastState(true);
    resolve({ ok: true, newVersion: updateStatus.currentVersion });

    // Gracefully respawn updated local engine across Windows, macOS & Linux
    setTimeout(() => {
      if (IS_WIN) {
        const vbs = path.join(ROOT_DIR, 'Start-Silent-Background.vbs');
        if (fs.existsSync(vbs)) {
          spawn('wscript.exe', [vbs], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } else {
          spawn(process.execPath, [path.join(ROOT_DIR, 'server', 'server.js')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        }
      } else {
        spawn(process.execPath, [path.join(ROOT_DIR, 'server', 'server.js')], { detached: true, stdio: 'ignore' }).unref();
      }
      process.exit(0);
    }, 1200);
  };

  if (IS_WIN) {
    const psScript = `
      $ErrorActionPreference = 'Stop'
      $tmpZip = Join-Path $env:TEMP "velograb_update.zip"
      $tmpDir = Join-Path $env:TEMP "velograb_update_extract"
      if (Test-Path $tmpDir) { Remove-Item $tmpDir -Recurse -Force }
      Invoke-WebRequest -Uri "${zipUrl}" -OutFile $tmpZip -UseBasicParsing
      Expand-Archive -Path $tmpZip -DestinationPath $tmpDir -Force
      $inner = Get-ChildItem $tmpDir -Directory | Select-Object -First 1
      if (-not $inner) { throw "Empty update archive" }
      $dest = "${ROOT_DIR.replace(/\\/g, '\\\\')}"
      Copy-Item -Path (Join-Path $inner.FullName "version.json") -Destination $dest -Force -ErrorAction SilentlyContinue
      if (Test-Path (Join-Path $inner.FullName "extension")) {
        Copy-Item -Path (Join-Path $inner.FullName "extension\\*") -Destination (Join-Path $dest "extension") -Recurse -Force
      }
      if (Test-Path (Join-Path $inner.FullName "server\\server.js")) {
        Copy-Item -Path (Join-Path $inner.FullName "server\\server.js") -Destination (Join-Path $dest "server\\server.js") -Force
      }
      Remove-Item $tmpZip, $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
      Write-Output "UPDATE_APPLIED"
    `;
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { windowsHide: true, timeout: 60000 }, (err, stdout) => finishUpdate(resolve, err, stdout));
    });
  }

  // macOS & Linux self-updater via curl + unzip
  const shScript = `
    set -e
    TMP_ZIP="/tmp/velograb_update.zip"
    TMP_DIR="/tmp/velograb_update_extract"
    rm -rf "$TMP_ZIP" "$TMP_DIR"
    curl -fsSL "${zipUrl}" -o "$TMP_ZIP"
    unzip -oq "$TMP_ZIP" -d "$TMP_DIR"
    INNER="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
    cp -f "$INNER/version.json" "${ROOT_DIR}/version.json"
    cp -rf "$INNER/extension/." "${ROOT_DIR}/extension/"
    cp -f "$INNER/server/server.js" "${ROOT_DIR}/server/server.js"
    rm -rf "$TMP_ZIP" "$TMP_DIR"
    echo "UPDATE_APPLIED"
  `;
  return new Promise((resolve) => {
    execFile('/bin/sh', ['-c', shScript], { timeout: 60000 }, (err, stdout) => finishUpdate(resolve, err, stdout));
  });
}

// Check for updates automatically 5s after startup
setTimeout(() => checkForUpdates(), 5000);

// -------------------- SSE State Broadcasting --------------------
function getSnapshot() {
  return {
    ok: true,
    brand: localMeta.name || 'VeloGrab',
    engineVersion: localMeta.version || '2.2.0',
    ytdlpBin: YTDLP_BIN,
    ffmpegBin: FFMPEG_BIN,
    denoBin: DENO_BIN,
    downloadDir: getDownloadDirectory(),
    settings,
    updateStatus,
    tasks: Array.from(tasks.values()).sort((a, b) => b.createdAt - a.createdAt)
  };
}

function broadcastState(immediate = false) {
  if (sseClients.size === 0) return;
  const flush = () => {
    broadcastTimer = null;
    const payload = `data: ${JSON.stringify(getSnapshot())}\n\n`;
    for (const res of sseClients) {
      try { res.write(payload); } catch (_) { sseClients.delete(res); }
    }
  };
  if (immediate) {
    if (broadcastTimer) clearTimeout(broadcastTimer);
    flush();
    return;
  }
  if (!broadcastTimer) broadcastTimer = setTimeout(flush, 160);
}

function killProcTree(proc) {
  if (!proc || !proc.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { proc.kill('SIGTERM'); } catch (_) {}
  }
}

function clearYtDlpCache() {
  return new Promise((resolve) => {
    execFile(YTDLP_BIN, ['--rm-cache-dir', '--no-update'], { env: buildChildEnv(), windowsHide: true }, () => resolve(true));
  });
}

// -------------------- Per-Video Quality & Size Detection (Supports Shorts + Landscape!) --------------------
function buildQualityOptionsFromFormats(formats, durationSec) {
  const safeFormats = Array.isArray(formats) ? formats : [];
  let bestAudioBytes = 0;
  for (const f of safeFormats) {
    if (f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')) {
      const sz = Number(f.filesize || f.filesize_approx) || 0;
      if (f.ext === 'm4a' && sz > bestAudioBytes) bestAudioBytes = sz;
      else if (bestAudioBytes === 0 && sz > 0) bestAudioBytes = sz;
    }
  }
  if (!bestAudioBytes && durationSec > 0) bestAudioBytes = Math.round(durationSec * 16000);

  const heightMap = new Map();
  const standardHeights = [2160, 1440, 1080, 720, 480, 360, 240, 144];

  for (const f of safeFormats) {
    if (!f.vcodec || f.vcodec === 'none' || !f.height) continue;
    const rawW = Number(f.width) || 0;
    const rawH = Number(f.height) || 0;
    const eff = rawW > 0 && rawH > 0 ? Math.min(rawW, rawH) : rawH;
    if (!Number.isFinite(eff) || eff < 144) continue;

    const snapped = standardHeights.find((sh) => Math.abs(sh - eff) <= 24) || eff;
    const sz = Number(f.filesize || f.filesize_approx) || 0;
    const isAvc = String(f.vcodec || '').startsWith('avc1');
    const isHttps = String(f.protocol || '').startsWith('http') && !String(f.protocol || '').includes('m3u8');

    const prev = heightMap.get(snapped) || { height: snapped, avcBytes: 0, smallBytes: 0, anyBytes: 0, fps: 30 };
    if (f.fps && f.fps > prev.fps) prev.fps = f.fps;
    if (isHttps && sz > 0) {
      if (isAvc && (prev.avcBytes === 0 || sz < prev.avcBytes)) prev.avcBytes = sz;
      if (prev.smallBytes === 0 || sz < prev.smallBytes) prev.smallBytes = sz;
    }
    if (sz > 0 && (prev.anyBytes === 0 || sz < prev.anyBytes)) prev.anyBytes = sz;
    heightMap.set(snapped, prev);
  }

  const sortedHeights = Array.from(heightMap.values()).sort((a, b) => b.height - a.height);
  const options = [];
  for (const item of sortedHeights) {
    const h = item.height;
    const vidBytes = settings.preferSmallSize
      ? (item.smallBytes || item.avcBytes || item.anyBytes)
      : (item.avcBytes || item.smallBytes || item.anyBytes);
    const totalBytes = vidBytes > 0 ? vidBytes + bestAudioBytes : 0;
    let tierTag = `${h}p`;
    if (h >= 2160) tierTag = '4K (2160p)';
    else if (h >= 1440) tierTag = '2K (1440p)';
    else if (h === 1080) tierTag = '1080p Full HD';
    else if (h === 720) tierTag = '720p HD';
    options.push({ value: `${h}p`, label: `MP4 — ${tierTag}`, height: h, fps: item.fps || 30, sizeBytes: totalBytes });
  }

  const mp3HighBytes = durationSec > 0 ? Math.round(durationSec * 40000) : bestAudioBytes;
  const mp3MedBytes = durationSec > 0 ? Math.round(durationSec * 24000) : Math.round(bestAudioBytes * 0.7);
  options.push({ value: 'mp3-320', label: 'MP3 — Audio 320 kbps', height: 0, sizeBytes: mp3HighBytes });
  options.push({ value: 'mp3-192', label: 'MP3 — Audio 192 kbps', height: 0, sizeBytes: mp3MedBytes });
  return options;
}

function fetchVideoInfo(url) {
  const vid = extractYoutubeId(url);
  if (vid && infoCache.has(vid)) {
    const cached = infoCache.get(vid);
    if (Date.now() - cached.ts < 20 * 60 * 1000) return Promise.resolve(cached.data);
  }

  return new Promise((resolve) => {
    const args = ['--dump-single-json', '--no-playlist', '--no-warnings', '--no-update', '--extractor-args', 'youtube:skip=hls,translated_subs', url];
    execFile(YTDLP_BIN, args, { env: buildChildEnv(), maxBuffer: 20 * 1024 * 1024, windowsHide: true, timeout: 35000 }, (err, stdout) => {
      if (err || !stdout) { resolve(null); return; }
      try {
        const info = JSON.parse(stdout);
        const duration = Number(info.duration) || 0;
        const options = buildQualityOptionsFromFormats(info.formats, duration);
        const data = {
          id: info.id || vid,
          title: info.title || '',
          uploader: info.uploader || info.channel || '',
          duration,
          thumbnail: info.thumbnail || (info.id ? `https://i.ytimg.com/vi/${info.id}/mqdefault.jpg` : ''),
          maxHeight: options.find((o) => o.height > 0)?.height || 0,
          options
        };
        if (data.id) infoCache.set(data.id, { ts: Date.now(), data });
        resolve(data);
      } catch (_) {
        resolve(null);
      }
    });
  });
}

// -------------------- Download Queue Manager --------------------
function enqueueItems(items, format, customSubfolder) {
  const created = [];
  const chosenFormat = format || settings.defaultFormat || '720p';

  for (const rawItem of items) {
    const url = normalizeYoutubeUrl(typeof rawItem === 'string' ? rawItem : rawItem.url);
    if (!url) continue;

    const vid = extractYoutubeId(url);
    let duplicate = null;
    for (const existing of tasks.values()) {
      if (existing.url === url && existing.format === chosenFormat && ['queued', 'downloading', 'merging'].includes(existing.status)) {
        duplicate = existing;
        break;
      }
    }
    if (duplicate) { created.push(duplicate); continue; }

    const taskId = `vg_${++taskSeq}_${Date.now()}`;
    const cachedInfo = vid && infoCache.has(vid) ? infoCache.get(vid).data : null;
    const rawTitle = (rawItem && rawItem.title && !rawItem.title.startsWith('http')) ? rawItem.title : '';
    const fallbackTitle = rawTitle || (cachedInfo && cachedInfo.title) || (vid ? `YouTube Video (${vid})` : url);
    const fallbackThumb = (rawItem && rawItem.thumb) || (vid ? `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` : '');

    const task = {
      taskId,
      videoId: vid,
      url,
      title: fallbackTitle,
      hasResolvedTitle: Boolean(rawTitle || (cachedInfo && cachedInfo.title)),
      thumb: fallbackThumb,
      format: chosenFormat,
      formatText: formatLabel(chosenFormat),
      subfolder: customSubfolder !== undefined ? customSubfolder : settings.subfolder,
      status: 'queued',
      stageText: 'Waiting in queue...',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      etaSeconds: null,
      filePath: '',
      error: null,
      retryAttempt: 0,
      createdAt: Date.now()
    };

    tasks.set(taskId, task);
    created.push(task);
  }

  broadcastState(true);
  pumpQueue();
  return created;
}

function pumpQueue() {
  while (activeCount < settings.concurrency) {
    let next = null;
    for (const t of tasks.values()) {
      if (t.status === 'queued') { next = t; break; }
    }
    if (!next) break;
    startTask(next, false);
  }
}

function startTask(task, useFallbackMode = false) {
  activeCount++;
  task.status = 'downloading';
  task.stageText = useFallbackMode ? 'Retrying with backup YouTube stream...' : 'Fetching YouTube video stream...';
  task.error = null;
  broadcastState(true);

  const outDir = getDownloadDirectory(task.subfolder);
  const outTemplate = path.join(outDir, '%(title).140B [%(id)s].%(ext)s');

  const args = [
    '--newline',
    '--progress',
    '--no-quiet',
    '--no-simulate',
    '--no-playlist',
    '--no-update',
    '--continue',
    '--no-mtime',
    '--retries',
    '10',
    '--fragment-retries',
    '10',
    '--retry-sleep',
    '2',
    '--http-chunk-size',
    '10M',
    '--concurrent-fragments',
    String(settings.concurrentFragments || 4),
    ...buildYtDlpFormatArgs(task.format, useFallbackMode),
    '--progress-template',
    'download:VGPROG|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s',
    '--print',
    'before_dl:VGTITLE:::%(title)j:::%(id)j',
    '--print',
    'after_move:VGFILE:::%(filepath)j',
    '-o',
    outTemplate
  ];

  if (!useFallbackMode) args.push('--extractor-args', 'youtube:skip=hls,translated_subs');
  else args.push('--rm-cache-dir');

  if (FFMPEG_DIR) args.push('--ffmpeg-location', FFMPEG_DIR);
  args.push(task.url);

  let proc;
  try {
    proc = spawn(YTDLP_BIN, args, { env: buildChildEnv(), windowsHide: true });
  } catch (err) {
    activeCount = Math.max(0, activeCount - 1);
    task.status = 'error';
    task.error = `Failed to launch yt-dlp: ${err.message}`;
    task.stageText = task.error;
    broadcastState(true);
    pumpQueue();
    return;
  }

  activeProcs.set(task.taskId, proc);
  let stderrTail = '';
  let streamPass = 0;

  function processLine(rawLine) {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith('VGTITLE:::')) {
      const parts = line.split(':::');
      const parseJ = (v) => {
        if (!v || v === 'NA' || v === 'null') return '';
        try { const x = JSON.parse(v); return x == null ? '' : String(x); } catch (_) { return v; }
      };
      const t = parseJ(parts[1]);
      const id = parseJ(parts[2]);
      if (t) { task.title = t; task.hasResolvedTitle = true; }
      if (id && !task.thumb) task.thumb = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
      broadcastState(false);
      return;
    }

    if (line.startsWith('VGFILE:::')) {
      const rawFp = line.slice(9).trim();
      let fp = rawFp;
      try { const x = JSON.parse(rawFp); if (typeof x === 'string') fp = x; } catch (_) {}
      if (fp) task.filePath = fp;
      return;
    }

    if (line.includes('Downloading webpage')) { task.stageText = 'Connecting to YouTube...'; broadcastState(false); return; }
    if (line.includes('player API JSON')) { task.stageText = 'Resolving direct HTTPS streams...'; broadcastState(false); return; }
    if (line.startsWith('[info]') && line.includes('Downloading')) { task.stageText = 'Starting stream download...'; broadcastState(false); return; }

    if (line.startsWith('[download] Destination:')) {
      streamPass++;
      task.stageText = streamPass === 1 ? (task.format.startsWith('mp3') ? 'Downloading audio stream...' : 'Downloading video stream...') : 'Downloading audio track...';
      broadcastState(false);
      return;
    }

    if (line.includes('has already been downloaded')) {
      task.progress = 99;
      task.stageText = 'Stream cached, finalizing...';
      broadcastState(false);
      return;
    }

    if (line.startsWith('[Merger]') || line.startsWith('[ExtractAudio]') || line.includes('Merging formats into')) {
      task.status = 'merging';
      task.progress = 99.5;
      task.speedBps = 0;
      task.etaSeconds = 0;
      task.stageText = task.format.startsWith('mp3') ? 'Converting to MP3...' : 'Merging HD Video + Audio to MP4...';
      const mergeMatch = line.match(/Merging formats into "(.+)"/);
      if (mergeMatch && mergeMatch[1]) task.filePath = mergeMatch[1];
      broadcastState(true);
      return;
    }

    const progIdx = line.indexOf('VGPROG|');
    if (progIdx !== -1) {
      const parts = line.slice(progIdx + 7).split('|');
      const dl = Number(parts[0]);
      const totExact = Number(parts[1]);
      const totEst = Number(parts[2]);
      const spd = Number(parts[3]);
      const eta = Number(parts[4]);
      const pctStr = (parts[5] || '').replace('%', '').trim();

      if (Number.isFinite(dl) && dl >= 0) task.downloadedBytes = dl;
      const tot = Number.isFinite(totExact) && totExact > 0 ? totExact : (Number.isFinite(totEst) && totEst > 0 ? totEst : 0);
      if (tot > 0) task.totalBytes = tot;

      if (Number.isFinite(spd) && spd > 0) {
        task.speedBps = task.speedBps > 0 ? Math.round(task.speedBps * 0.45 + spd * 0.55) : Math.round(spd);
      }
      task.etaSeconds = Number.isFinite(eta) && eta >= 0 ? Math.round(eta) : null;

      let pct = Number(pctStr);
      if (!Number.isFinite(pct) && task.totalBytes > 0) pct = (task.downloadedBytes / task.totalBytes) * 100;
      if (Number.isFinite(pct)) {
        if (!task.format.startsWith('mp3') && streamPass >= 2) {
          task.progress = Math.min(99.2, Math.round((90 + pct * 0.09) * 10) / 10);
        } else if (!task.format.startsWith('mp3')) {
          task.progress = Math.min(90, Math.round(pct * 0.9 * 10) / 10);
        } else {
          task.progress = Math.max(0, Math.min(99.2, Math.round(pct * 10) / 10));
        }
      }

      if (task.status !== 'merging') {
        task.status = 'downloading';
        task.stageText = streamPass <= 1 ? (task.format.startsWith('mp3') ? 'Downloading audio...' : 'Downloading video...') : 'Downloading audio track...';
      }
      broadcastState(false);
    }
  }

  let stdoutBuf = '';
  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    const lines = stdoutBuf.split(/\r?\n|\r/);
    stdoutBuf = lines.pop() || '';
    for (const l of lines) processLine(l);
  });

  let stderrBuf = '';
  proc.stderr.on('data', (chunk) => {
    const txt = chunk.toString('utf8');
    stderrTail = (stderrTail + txt).slice(-2000);
    stderrBuf += txt;
    const lines = stderrBuf.split(/\r?\n|\r/);
    stderrBuf = lines.pop() || '';
    for (const l of lines) {
      if (l.includes('VGPROG|') || l.includes('Downloading webpage') || l.includes('[Merger]')) processLine(l);
    }
  });

  proc.on('close', (code) => {
    if (stdoutBuf) processLine(stdoutBuf);
    if (stderrBuf) processLine(stderrBuf);
    activeProcs.delete(task.taskId);
    activeCount = Math.max(0, activeCount - 1);

    if (task.status === 'paused' || task.status === 'cancelled') {
      task.speedBps = 0;
      task.etaSeconds = null;
      broadcastState(true);
      pumpQueue();
      return;
    }

    if (code === 0) {
      task.status = 'completed';
      task.progress = 100;
      task.speedBps = 0;
      task.etaSeconds = 0;
      task.stageText = 'Saved to Downloads';
      if (task.filePath && fs.existsSync(task.filePath)) {
        try {
          const st = fs.statSync(task.filePath);
          task.totalBytes = st.size;
          task.downloadedBytes = st.size;
        } catch (_) {}
      }
      broadcastState(true);
      pumpQueue();
      return;
    }

    const isRecoverable = !useFallbackMode && task.retryAttempt < 1 && /403|Forbidden|Requested format is not available|Unable to download/i.test(stderrTail);
    if (isRecoverable) {
      task.retryAttempt++;
      task.speedBps = 0;
      task.etaSeconds = null;
      task.stageText = '403/Format hiccup — clearing cache & retrying...';
      broadcastState(true);
      clearYtDlpCache().then(() => {
        if (task.status !== 'cancelled' && task.status !== 'paused') startTask(task, true);
      });
      return;
    }

    task.status = 'error';
    task.speedBps = 0;
    task.etaSeconds = null;
    const errLine = stderrTail.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith('ERROR:')).pop();
    task.error = errLine ? errLine.replace(/^ERROR:\s*/, '') : `yt-dlp exited with code ${code}`;
    task.stageText = task.error;
    broadcastState(true);
    pumpQueue();
  });
}

function pauseTask(taskId) {
  const task = tasks.get(taskId);
  if (!task) return;
  if (task.status === 'queued') { task.status = 'paused'; task.stageText = 'Paused'; broadcastState(true); return; }
  if (task.status === 'downloading' || task.status === 'merging') {
    task.status = 'paused';
    task.stageText = 'Paused — click Resume to continue';
    const proc = activeProcs.get(taskId);
    if (proc) killProcTree(proc);
    broadcastState(true);
  }
}

function resumeTask(taskId) {
  const task = tasks.get(taskId);
  if (!task || task.status !== 'paused') return;
  task.status = 'queued';
  task.stageText = 'Resuming...';
  task.error = null;
  broadcastState(true);
  pumpQueue();
}

function cancelTask(taskId) {
  const task = tasks.get(taskId);
  if (!task) return;
  const proc = activeProcs.get(taskId);
  task.status = 'cancelled';
  task.stageText = 'Cancelled';
  task.speedBps = 0;
  task.etaSeconds = null;
  if (proc) killProcTree(proc);
  broadcastState(true);
}

function retryTask(taskId) {
  const task = tasks.get(taskId);
  if (!task || ['downloading', 'merging', 'queued'].includes(task.status)) return;
  task.status = 'queued';
  task.error = null;
  task.retryAttempt = 0;
  task.progress = 0;
  task.downloadedBytes = 0;
  task.stageText = 'Retrying...';
  broadcastState(true);
  pumpQueue();
}

// -------------------- HTTP + SSE Server --------------------
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c.toString('utf8'); if (raw.length > 5 * 1024 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
  });
}

function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
  const route = urlObj.pathname;

  if (req.method === 'GET' && (route === '/health' || route === '/state')) { sendJson(res, 200, getSnapshot()); return; }

  if (req.method === 'GET' && route === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(getSnapshot())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'GET' && route === '/check-update') {
    const st = await checkForUpdates();
    sendJson(res, 200, { ok: true, updateStatus: st });
    return;
  }

  if (req.method === 'POST' && route === '/apply-update') {
    const r = await applyGitHubUpdate();
    sendJson(res, 200, r);
    return;
  }

  if (req.method === 'POST' && route === '/info') {
    const body = await readJsonBody(req);
    const cleanUrl = normalizeYoutubeUrl(body.url);
    if (!cleanUrl) { sendJson(res, 400, { ok: false, error: 'Invalid YouTube URL' }); return; }
    const info = await fetchVideoInfo(cleanUrl);
    sendJson(res, 200, { ok: Boolean(info), info });
    return;
  }

  if (req.method === 'POST' && route === '/download') {
    const body = await readJsonBody(req);
    const items = Array.isArray(body.items) ? body.items : Array.isArray(body.urls) ? body.urls : body.url ? [body.url] : [];
    const created = enqueueItems(items, body.format, body.subfolder);
    sendJson(res, 200, { ok: true, added: created.length, state: getSnapshot() });
    return;
  }

  if (req.method === 'POST' && route === '/task-action') {
    const body = await readJsonBody(req);
    const { action, taskId } = body;
    if (action === 'pause') pauseTask(taskId);
    else if (action === 'resume') resumeTask(taskId);
    else if (action === 'cancel') cancelTask(taskId);
    else if (action === 'retry') retryTask(taskId);
    else if (action === 'pause-all') {
      for (const t of tasks.values()) if (['downloading', 'queued', 'merging'].includes(t.status)) pauseTask(t.taskId);
    } else if (action === 'resume-all') {
      for (const t of tasks.values()) if (t.status === 'paused') resumeTask(t.taskId);
    } else if (action === 'clear-finished') {
      for (const [id, t] of tasks.entries()) if (['completed', 'cancelled', 'error'].includes(t.status)) tasks.delete(id);
      broadcastState(true);
    }
    sendJson(res, 200, { ok: true, state: getSnapshot() });
    return;
  }

  if (req.method === 'POST' && route === '/clear-cache') {
    await clearYtDlpCache();
    infoCache.clear();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && route === '/settings') {
    const body = await readJsonBody(req);
    if (body.concurrency) settings.concurrency = Math.max(1, Math.min(5, Number(body.concurrency) || 2));
    if (body.defaultFormat) settings.defaultFormat = body.defaultFormat;
    if (typeof body.subfolder === 'string') settings.subfolder = body.subfolder.trim();
    if (body.concurrentFragments) settings.concurrentFragments = Math.max(1, Math.min(8, Number(body.concurrentFragments) || 4));
    if (typeof body.preferSmallSize === 'boolean') { settings.preferSmallSize = body.preferSmallSize; infoCache.clear(); }
    saveSettings();
    pumpQueue();
    broadcastState(true);
    sendJson(res, 200, { ok: true, state: getSnapshot() });
    return;
  }

  if (req.method === 'POST' && route === '/open-folder') {
    const body = await readJsonBody(req);
    const task = body.taskId ? tasks.get(body.taskId) : null;
    const hasFile = Boolean(task && task.filePath && fs.existsSync(task.filePath));
    const targetDir = hasFile ? path.dirname(task.filePath) : getDownloadDirectory();

    if (IS_WIN) {
      if (hasFile) {
        spawn('explorer.exe', [`/select,"${task.filePath}"`], { windowsVerbatimArguments: true, windowsHide: false });
      } else {
        spawn('explorer.exe', [targetDir], { windowsHide: false });
      }
    } else if (IS_MAC) {
      spawn('open', hasFile ? ['-R', task.filePath] : [targetDir], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [targetDir], { detached: true, stdio: 'ignore' }).unref();
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`[VeloGrab] Engine is already running on http://${HOST}:${PORT}`);
    process.exit(0);
  }
  console.error('[VeloGrab] Server error:', err);
});

server.listen(PORT, HOST, () => {
  console.log('====================================================');
  console.log(` VeloGrab Engine v${localMeta.version || '2.2.0'} ONLINE!`);
  console.log(` Listening : http://${HOST}:${PORT}`);
  console.log(` yt-dlp    : ${YTDLP_BIN}`);
  console.log(` ffmpeg    : ${FFMPEG_BIN}`);
  console.log(` deno      : ${DENO_BIN}`);
  console.log(` Save Dir  : ${getDownloadDirectory()}`);
  console.log('====================================================');
});
