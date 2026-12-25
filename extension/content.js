// Super Download Content Script v2.1 for YouTube & Telegram Web
// Auto-detects exact per-video resolutions & file sizes in 0ms on YouTube,
// injects adaptive quality download button, and detects YouTube links in Telegram chats.

(() => {
  if (window.__TUBESTREAM_CONTENT_LOADED__) return;
  window.__TUBESTREAM_CONTENT_LOADED__ = true;

  const isYouTube = location.hostname.includes('youtube.com');
  const isTelegram = location.hostname.includes('telegram.org');

  let preferredQuickFormat = '720p';
  let playerQualityInfo = null; // { videoId, title, channel, durationSec, maxHeight, options }

  chrome.storage.local.get(['tubestream_quick_fmt', 'tubestream_fmt'], (res) => {
    if (res && (res.tubestream_quick_fmt || res.tubestream_fmt)) {
      preferredQuickFormat = res.tubestream_quick_fmt || res.tubestream_fmt;
    }
  });

  function extractVideoId(url) {
    if (!url) return '';
    const m = url.match(/(?:v=|\/shorts\/|\/live\/|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }

  function formatSizeShort(bytes) {
    if (!bytes || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
    return `${Math.round(mb)} MB`;
  }

  function formatDurationSec(sec) {
    if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function pickBestMatchingOption(options, preferred) {
    if (!Array.isArray(options) || options.length === 0) return preferred || '720p';
    const exact = options.find((o) => o.value === preferred);
    if (exact) return exact.value;

    const prefMatch = String(preferred || '').match(/^(\d+)p$/);
    if (prefMatch) {
      const targetH = Number(prefMatch[1]);
      const videoOpts = options.filter((o) => o.height > 0).sort((a, b) => b.height - a.height);
      const lowerOrEq = videoOpts.find((o) => o.height <= targetH);
      if (lowerOrEq) return lowerOrEq.value;
      if (videoOpts.length > 0) return videoOpts[0].value;
    }
    return options[0].value;
  }

  function showToast(text) {
    const existing = document.querySelector('.tubestream-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'tubestream-toast';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  // -------------------- Receive Instant Quality Info from MAIN World Hook --------------------
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== 'TUBESTREAM_YT_INFO') return;
    const info = ev.data.data;
    if (!info || !info.videoId) return;
    playerQualityInfo = info;
    updateInlineDropdownOptions();
    notifyPopup();
  });

  function requestPlayerInfo() {
    if (isYouTube) {
      window.postMessage({ source: 'TUBESTREAM_REQ_INFO' }, '*');
    }
  }

  // -------------------- YouTube Watch Button + Auto-Detected Quality Dropdown --------------------
  function getCurrentYouTubeVideo() {
    if (!isYouTube) return null;
    const vid = extractVideoId(location.href);
    if (!vid) return null;

    const matchedHook = playerQualityInfo && playerQualityInfo.videoId === vid ? playerQualityInfo : null;

    const titleEl =
      document.querySelector('ytd-watch-metadata h1 yt-formatted-string') ||
      document.querySelector('#title h1 yt-formatted-string') ||
      document.querySelector('ytd-reel-video-renderer[is-active] h2') ||
      document.querySelector('h1.title');

    let title = (matchedHook && matchedHook.title) || (titleEl ? (titleEl.textContent || '').trim() : '');
    if (!title) {
      title = document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/i, '').trim();
    }

    const channelEl =
      document.querySelector('ytd-watch-metadata #channel-name a') ||
      document.querySelector('#owner #channel-name');
    const channel = (matchedHook && matchedHook.channel) || (channelEl ? (channelEl.textContent || '').trim() : '');

    const durEl = document.querySelector('.ytp-time-duration');
    const duration =
      (matchedHook && matchedHook.durationSec ? formatDurationSec(matchedHook.durationSec) : '') ||
      (durEl ? (durEl.textContent || '').trim() : '');

    return {
      id: vid,
      url: `https://www.youtube.com/watch?v=${vid}`,
      title: title || `YouTube Video (${vid})`,
      channel,
      duration,
      thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
      isCurrent: true,
      maxHeight: matchedHook ? matchedHook.maxHeight : 0,
      options: matchedHook ? matchedHook.options : null
    };
  }

  function updateInlineDropdownOptions() {
    const sel = document.querySelector('.tubestream-fmt-select');
    if (!sel) return;
    const vid = extractVideoId(location.href);
    const matched = playerQualityInfo && playerQualityInfo.videoId === vid ? playerQualityInfo : null;

    if (matched && Array.isArray(matched.options) && matched.options.length > 0) {
      const prevVal = sel.value || preferredQuickFormat;
      sel.innerHTML = '';
      for (const opt of matched.options) {
        const el = document.createElement('option');
        el.value = opt.value;
        const sz = formatSizeShort(opt.sizeBytes);
        el.textContent = sz ? `${opt.shortLabel || opt.value} (~${sz})` : (opt.shortLabel || opt.value);
        sel.appendChild(el);
      }
      sel.value = pickBestMatchingOption(matched.options, prevVal);
    }
  }

  function injectYouTubeWatchControls() {
    if (!isYouTube) return;
    const vid = extractVideoId(location.href);
    if (!vid) return;

    const actionsContainer =
      document.querySelector('ytd-watch-metadata #actions-inner #menu yt-button-view-model')?.parentElement ||
      document.querySelector('ytd-watch-metadata #top-level-buttons-computed') ||
      document.querySelector('#above-the-fold #top-level-buttons-computed');

    if (!actionsContainer) return;
    if (actionsContainer.querySelector('.tubestream-yt-bar')) {
      updateInlineDropdownOptions();
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'tubestream-yt-bar';
    wrap.innerHTML = `
      <button type="button" class="tubestream-dl-pill" title="Download this video with Super Download">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
        <span>Download</span>
      </button>
      <select class="tubestream-fmt-select" title="Auto-detected video qualities">
        <option value="720p">Detecting...</option>
      </select>
    `;

    const sel = wrap.querySelector('.tubestream-fmt-select');
    sel.addEventListener('change', () => {
      preferredQuickFormat = sel.value;
      chrome.storage.local.set({ tubestream_quick_fmt: preferredQuickFormat, tubestream_fmt: preferredQuickFormat });
    });

    const dlBtn = wrap.querySelector('.tubestream-dl-pill');
    dlBtn.addEventListener('click', () => {
      const current = getCurrentYouTubeVideo();
      if (!current) return;
      const chosenFmt = sel.value || preferredQuickFormat || '720p';
      chrome.runtime.sendMessage(
        {
          type: 'QUICK_ENQUEUE_YOUTUBE',
          url: current.url,
          title: current.title,
          thumb: current.thumb,
          format: chosenFmt
        },
        (resp) => {
          if (resp && resp.ok) {
            showToast(`Downloading: ${current.title} (${chosenFmt.toUpperCase()}) — click Super Download icon for progress`);
          } else {
            showToast('Super Download engine is offline — run Start-TubeStream-Engine.bat');
          }
        }
      );
    });

    actionsContainer.appendChild(wrap);
    updateInlineDropdownOptions();
    requestPlayerInfo();
  }

  // -------------------- Page Video List Scanner (YouTube + Telegram Links) --------------------
  function collectPageVideos() {
    const map = new Map();

    const current = getCurrentYouTubeVideo();
    if (current) {
      map.set(current.id, current);
    }

    if (isYouTube) {
      const cards = document.querySelectorAll(
        'ytd-playlist-panel-video-renderer, ytd-playlist-video-renderer, ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer'
      );
      for (const card of cards) {
        const link = card.querySelector('a#video-title, a#thumbnail, a[href*="watch?v="], a[href*="/shorts/"]');
        if (!link) continue;
        const vid = extractVideoId(link.href || link.getAttribute('href') || '');
        if (!vid || map.has(vid)) continue;

        const titleNode = card.querySelector('#video-title');
        const title = (titleNode ? titleNode.textContent : link.getAttribute('title') || link.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!title) continue;

        const durNode = card.querySelector('ytd-thumbnail-overlay-time-status-renderer span, span.ytd-thumbnail-overlay-time-status-renderer');
        const duration = durNode ? (durNode.textContent || '').trim() : '';

        map.set(vid, {
          id: vid,
          url: `https://www.youtube.com/watch?v=${vid}`,
          title,
          channel: '',
          duration,
          thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
          isCurrent: false
        });

        if (map.size >= 150) break;
      }
    }

    if (isTelegram) {
      const anchors = document.querySelectorAll(
        'a[href*="youtu.be/"], a[href*="youtube.com/watch"], a[href*="youtube.com/shorts"], a[href*="youtube.com/live/"]'
      );
      for (const a of anchors) {
        const href = a.href || a.getAttribute('href') || '';
        const vid = extractVideoId(href);
        if (!vid || map.has(vid)) continue;

        let title = '';
        let duration = '';
        const bubble = a.closest('[data-mid], [data-message-id], .bubble, .Message');
        if (bubble) {
          const wpTitle = bubble.querySelector('.webpage-title, .WebPage .title, .site-title');
          const msgTextEl = bubble.querySelector('.translatable-message, .message, .text-content');
          if (msgTextEl) {
            const lines = (msgTextEl.innerText || msgTextEl.textContent || '')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l && !l.includes('http://') && !l.includes('https://') && !/^➤?\s*youtube\s*:?$/i.test(l));
            if (lines.length > 0) {
              title = lines[0].replace(/^➤\s*/, '').trim();
            }
          }
          if (!title && wpTitle) {
            title = (wpTitle.textContent || '').trim();
          }
          const durNode = bubble.querySelector('.video-time, .message-media-duration');
          duration = durNode ? (durNode.textContent || '').trim() : '';
        }

        map.set(vid, {
          id: vid,
          url: `https://www.youtube.com/watch?v=${vid}`,
          title: title || `YouTube Lecture (${vid})`,
          channel: 'From Telegram Chat',
          duration,
          thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
          isCurrent: false
        });
      }
    }

    return {
      sourceType: isYouTube ? 'youtube' : isTelegram ? 'telegram' : 'other',
      pageUrl: location.href,
      pageTitle: document.title,
      currentVideo: current,
      videos: Array.from(map.values())
    };
  }

  function notifyPopup() {
    chrome.runtime
      .sendMessage({
        type: 'YT_PAGE_CONTEXT_PUSH',
        context: collectPageVideos()
      })
      .catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'YT_GET_PAGE_VIDEOS') {
      requestPlayerInfo();
      sendResponse(collectPageVideos());
      return false;
    }
    return false;
  });

  // SPA Navigation & Passive DOM Observer
  let lastUrl = location.href;
  let debounceTimer = null;

  function scheduleUpdate() {
    injectYouTubeWatchControls();
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      injectYouTubeWatchControls();
      requestPlayerInfo();
      notifyPopup();
    }, 450);
  }

  window.addEventListener('yt-navigate-finish', () => {
    playerQualityInfo = null;
    setTimeout(scheduleUpdate, 300);
  });

  const obs = new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      playerQualityInfo = null;
      scheduleUpdate();
    } else if (isYouTube && !document.querySelector('.tubestream-yt-bar')) {
      injectYouTubeWatchControls();
    } else if (isTelegram) {
      scheduleUpdate();
    }
  });

  obs.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(scheduleUpdate, 500);
})();
