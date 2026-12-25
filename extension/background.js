// Super Download Background Service Worker (Manifest V3)
// Manages active YouTube/Telegram tab discovery and quick-download triggers.

const ENGINE_BASE = 'http://127.0.0.1:38450';

function isSupportedTabUrl(url) {
  if (!url) return false;
  return (
    url.includes('youtube.com/') ||
    url.includes('web.telegram.org/') ||
    url.includes('webk.telegram.org/') ||
    url.includes('webz.telegram.org/')
  );
}

async function findRelevantTab() {
  const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activeTabs.length > 0 && isSupportedTabUrl(activeTabs[0].url)) {
    return activeTabs[0];
  }
  const ytTabs = await chrome.tabs.query({
    url: [
      'https://www.youtube.com/*',
      'https://m.youtube.com/*',
      'https://music.youtube.com/*'
    ]
  });
  const activeYt = ytTabs.find((t) => t.active);
  return activeYt || ytTabs[0] || (activeTabs[0] || null);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  // Direct 1-click download from YouTube watch-page button
  if (msg.type === 'QUICK_ENQUEUE_YOUTUBE') {
    fetch(`${ENGINE_BASE}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            url: msg.url,
            title: msg.title || '',
            thumb: msg.thumb || ''
          }
        ],
        format: msg.format || '720p'
      })
    })
      .then((r) => r.json())
      .then((data) => {
        if (chrome.action && chrome.action.setBadgeText) {
          chrome.action.setBadgeBackgroundColor({ color: '#10b981' }).catch(() => {});
          chrome.action.setBadgeText({ text: '↓' }).catch(() => {});
          setTimeout(() => {
            chrome.action.setBadgeText({ text: '' }).catch(() => {});
          }, 3000);
        }
        sendResponse({ ok: true, data });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'GET_PAGE_CONTEXT') {
    findRelevantTab()
      .then(async (tab) => {
        if (!tab || !tab.id) {
          sendResponse({ ok: false });
          return;
        }
        try {
          const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'YT_GET_PAGE_VIDEOS' });
          sendResponse({ ok: true, tab: { id: tab.id, url: tab.url, title: tab.title }, context: ctx });
        } catch (_) {
          sendResponse({ ok: true, tab: { id: tab.id, url: tab.url, title: tab.title }, context: null });
        }
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});
