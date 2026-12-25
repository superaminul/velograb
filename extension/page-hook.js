// TubeStream MAIN-World Instant YouTube Format & Quality Detector
// Reads YouTube's already-loaded player response in 0ms to show ONLY real resolutions & file sizes.

(() => {
  if (window.__TUBESTREAM_YT_HOOK__) return;
  window.__TUBESTREAM_YT_HOOK__ = true;

  const STANDARD_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];
  let lastPostedKey = '';

  function getVideoIdFromLocation() {
    const m = location.href.match(/(?:v=|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }

  function readPlayerResponse() {
    const urlVid = getVideoIdFromLocation();
    // 1. Live SPA player response (always up to date across YouTube navigations)
    try {
      const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
      if (player && typeof player.getPlayerResponse === 'function') {
        const resp = player.getPlayerResponse();
        if (resp && resp.videoDetails && (!urlVid || resp.videoDetails.videoId === urlVid)) {
          return resp;
        }
      }
    } catch (_) {}

    // 2. Fallback: initial page load response
    try {
      const init = window.ytInitialPlayerResponse;
      if (init && init.videoDetails && (!urlVid || init.videoDetails.videoId === urlVid)) {
        return init;
      }
    } catch (_) {}

    return null;
  }

  function buildQualityList(resp) {
    const details = resp.videoDetails || {};
    const streaming = resp.streamingData || {};
    const durationSec = Number(details.lengthSeconds) || 0;

    const adaptive = Array.isArray(streaming.adaptiveFormats) ? streaming.adaptiveFormats : [];
    const muxed = Array.isArray(streaming.formats) ? streaming.formats : [];
    const allFormats = [...adaptive, ...muxed];

    // Determine best audio size (for accurate combined MP4 size estimate)
    let bestAudioBytes = 0;
    for (const f of adaptive) {
      const mime = String(f.mimeType || '');
      if (mime.startsWith('audio/')) {
        const len = Number(f.contentLength) || (durationSec && f.bitrate ? Math.round((f.bitrate / 8) * durationSec) : 0);
        if (mime.includes('audio/mp4') && len > bestAudioBytes) {
          bestAudioBytes = len;
        } else if (bestAudioBytes === 0 && len > 0) {
          bestAudioBytes = len;
        }
      }
    }
    if (!bestAudioBytes && durationSec > 0) {
      bestAudioBytes = Math.round(durationSec * 16000);
    }

    const heightMap = new Map(); // snappedHeight -> { height, avcBytes, smallBytes, anyBytes, fps }
    for (const f of allFormats) {
      const mime = String(f.mimeType || '');
      if (!mime.startsWith('video/') || !f.height) continue;
      const rawH = Number(f.height);
      if (!Number.isFinite(rawH) || rawH < 144) continue;

      const snapped = STANDARD_HEIGHTS.find((sh) => Math.abs(sh - rawH) <= 24) || rawH;
      const isMuxed = muxed.includes(f);
      const rawBytes = Number(f.contentLength) || (durationSec && f.bitrate ? Math.round((f.bitrate / 8) * durationSec) : 0);
      const totalBytes = rawBytes > 0 ? (isMuxed ? rawBytes : rawBytes + bestAudioBytes) : 0;
      const isAvc = mime.includes('avc1');
      const isMp4 = mime.includes('video/mp4');

      const prev = heightMap.get(snapped) || { height: snapped, avcBytes: 0, smallBytes: 0, anyBytes: 0, fps: 30 };
      if (f.fps && f.fps > prev.fps) prev.fps = f.fps;
      if (totalBytes > 0) {
        if (isMp4 && isAvc && (prev.avcBytes === 0 || totalBytes < prev.avcBytes)) prev.avcBytes = totalBytes;
        if (isMp4 && (prev.smallBytes === 0 || totalBytes < prev.smallBytes)) prev.smallBytes = totalBytes;
        if (prev.anyBytes === 0 || totalBytes < prev.anyBytes) prev.anyBytes = totalBytes;
      }
      heightMap.set(snapped, prev);
    }

    // Fallback to player's getAvailableQualityLevels() if streamingData was stripped
    if (heightMap.size === 0) {
      try {
        const player = document.getElementById('movie_player');
        if (player && typeof player.getAvailableQualityLevels === 'function') {
          const levelToH = {
            highres: 2160,
            hd2160: 2160,
            hd1440: 1440,
            hd1080: 1080,
            hd720: 720,
            large: 480,
            medium: 360,
            small: 240,
            tiny: 144
          };
          for (const lvl of player.getAvailableQualityLevels()) {
            const h = levelToH[lvl];
            if (h && !heightMap.has(h)) {
              heightMap.set(h, { height: h, avcBytes: 0, smallBytes: 0, anyBytes: 0, fps: 30 });
            }
          }
        }
      } catch (_) {}
    }

    const sorted = Array.from(heightMap.values()).sort((a, b) => b.height - a.height);
    const options = sorted.map((item) => {
      const h = item.height;
      let tierTag = `${h}p`;
      if (h >= 2160) tierTag = '4K (2160p)';
      else if (h >= 1440) tierTag = '2K (1440p)';
      else if (h === 1080) tierTag = '1080p Full HD';
      else if (h === 720) tierTag = '720p HD';

      return {
        value: `${h}p`,
        label: `MP4 — ${tierTag}`,
        shortLabel: h >= 2160 ? '4K' : h >= 1440 ? '2K' : `${h}p`,
        height: h,
        fps: item.fps || 30,
        sizeBytes: item.avcBytes || item.smallBytes || item.anyBytes || 0,
        smallSizeBytes: item.smallBytes || item.avcBytes || item.anyBytes || 0
      };
    });

    // Always append MP3 options
    const mp3HighBytes = durationSec > 0 ? Math.round(durationSec * 40000) : bestAudioBytes;
    const mp3MedBytes = durationSec > 0 ? Math.round(durationSec * 24000) : Math.round(bestAudioBytes * 0.7);
    options.push({
      value: 'mp3-320',
      label: 'MP3 — Audio 320 kbps',
      shortLabel: 'MP3 320k',
      height: 0,
      sizeBytes: mp3HighBytes,
      smallSizeBytes: mp3HighBytes
    });
    options.push({
      value: 'mp3-192',
      label: 'MP3 — Audio 192 kbps',
      shortLabel: 'MP3 192k',
      height: 0,
      sizeBytes: mp3MedBytes,
      smallSizeBytes: mp3MedBytes
    });

    return {
      videoId: details.videoId || getVideoIdFromLocation(),
      title: details.title || '',
      channel: details.author || '',
      durationSec,
      maxHeight: sorted.length > 0 ? sorted[0].height : 0,
      options
    };
  }

  function emitPlayerInfo(force = false) {
    const resp = readPlayerResponse();
    if (!resp) return;
    const info = buildQualityList(resp);
    if (!info.videoId || info.options.length <= 2) return;

    const key = `${info.videoId}_${info.maxHeight}_${info.options.length}`;
    if (!force && key === lastPostedKey) return;
    lastPostedKey = key;

    window.postMessage({ source: 'TUBESTREAM_YT_INFO', data: info }, '*');
  }

  // Listen for explicit refresh requests from content.js
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== 'TUBESTREAM_REQ_INFO') return;
    emitPlayerInfo(true);
  });

  window.addEventListener('yt-navigate-finish', () => {
    lastPostedKey = '';
    setTimeout(() => emitPlayerInfo(true), 250);
    setTimeout(() => emitPlayerInfo(true), 1000);
  });

  window.addEventListener('yt-page-data-updated', () => {
    setTimeout(() => emitPlayerInfo(false), 300);
  });

  setTimeout(() => emitPlayerInfo(true), 400);
  setTimeout(() => emitPlayerInfo(false), 1500);
})();
