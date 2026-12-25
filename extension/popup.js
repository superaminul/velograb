// Super Download Popup Controller v2.1
// Features instant per-video quality detection, file size previews, and live SSE progress bars.

(() => {
  const ENGINE_URL = 'http://127.0.0.1:38450';

  const DEFAULT_FORMAT_OPTIONS = [
    { value: '720p', label: 'MP4 — 720p HD (or best available)', height: 720, sizeBytes: 0 },
    { value: '480p', label: 'MP4 — 480p Standard', height: 480, sizeBytes: 0 },
    { value: '360p', label: 'MP4 — 360p Small Size', height: 360, sizeBytes: 0 },
    { value: '1080p', label: 'MP4 — 1080p Full HD (or max)', height: 1080, sizeBytes: 0 },
    { value: 'mp3-320', label: 'MP3 — Audio 320 kbps', height: 0, sizeBytes: 0 },
    { value: 'mp3-192', label: 'MP3 — Audio 192 kbps', height: 0, sizeBytes: 0 }
  ];

  let engineOnline = false;
  let sse = null;
  let reconnectTimer = null;

  let preferredFormat = '720p';
  let activeQualityVideoId = '';
  let probedInfoByVid = new Map();
  let probingVid = '';

  let pageContext = {
    sourceType: 'other',
    currentVideo: null,
    videos: []
  };
  let engineState = {
    tasks: [],
    settings: {
      concurrency: 2,
      concurrentFragments: 4,
      subfolder: 'YouTube Downloads',
      preferSmallSize: false
    }
  };

  const selectedVideoIds = new Set();
  const taskCardEls = new Map();
  let filterText = '';
  let settingsInitialized = false;

  // DOM References
  const enginePill = document.getElementById('engine-pill');
  const engineStatusText = document.getElementById('engine-status-text');
  const offlineAlert = document.getElementById('offline-alert');

  const btnRefresh = document.getElementById('btn-refresh');
  const btnOpenDir = document.getElementById('btn-open-dir');
  const btnSettings = document.getElementById('btn-settings');
  const settingsDrawer = document.getElementById('settings-drawer');

  const inpSmallMode = document.getElementById('inp-small-mode');
  const inpConcurrency = document.getElementById('inp-concurrency');
  const inpFragments = document.getElementById('inp-fragments');
  const inpSubfolder = document.getElementById('inp-subfolder');
  const btnClearCache = document.getElementById('btn-clear-cache');
  const updateBanner = document.getElementById('update-banner');
  const updateTitleEl = document.getElementById('update-title');
  const updateNotesEl = document.getElementById('update-notes');
  const btnApplyUpdate = document.getElementById('btn-apply-update');
  const btnCheckUpdate = document.getElementById('btn-check-update');
  const lblVersion = document.getElementById('lbl-version');

  const qualityBadge = document.getElementById('quality-badge');
  const selGlobalFormat = document.getElementById('sel-global-format');

  const batchBanner = document.getElementById('batch-banner');
  const batchTitle = document.getElementById('batch-title');
  const batchSpeed = document.getElementById('batch-speed');
  const batchFill = document.getElementById('batch-fill');
  const btnPauseAll = document.getElementById('btn-pause-all');
  const btnResumeAll = document.getElementById('btn-resume-all');
  const btnClearDone = document.getElementById('btn-clear-done');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const countVideos = document.getElementById('count-videos');
  const countDownloads = document.getElementById('count-downloads');
  const viewVideos = document.getElementById('view-videos');
  const viewDownloads = document.getElementById('view-downloads');

  const inpPasteUrl = document.getElementById('inp-paste-url');
  const btnPasteDl = document.getElementById('btn-paste-dl');

  const currentHero = document.getElementById('current-hero');
  const heroMaxQ = document.getElementById('hero-max-q');
  const heroThumb = document.getElementById('hero-thumb');
  const heroDuration = document.getElementById('hero-duration');
  const heroTitle = document.getElementById('hero-title');
  const heroChannel = document.getElementById('hero-channel');
  const btnDownloadHero = document.getElementById('btn-download-hero');
  const heroBtnText = document.getElementById('hero-btn-text');

  const chkSelectAll = document.getElementById('chk-select-all');
  const selectSummary = document.getElementById('select-summary');
  const btnBatchDl = document.getElementById('btn-batch-dl');
  const btnBatchText = document.getElementById('btn-batch-text');
  const inpFilter = document.getElementById('inp-filter');
  const videosEmpty = document.getElementById('videos-empty');
  const pageVideosList = document.getElementById('page-videos-list');

  const dlCountLabel = document.getElementById('dl-count-label');
  const btnDlOpenFolder = document.getElementById('btn-dl-open-folder');
  const btnDlClear = document.getElementById('btn-dl-clear');
  const downloadsEmpty = document.getElementById('downloads-empty');
  const tasksList = document.getElementById('tasks-list');

  chrome.storage.local.get(['tubestream_fmt'], (res) => {
    if (res && res.tubestream_fmt) {
      preferredFormat = res.tubestream_fmt;
      applyQualityOptions(DEFAULT_FORMAT_OPTIONS, 'default');
    }
  });

  // -------------------- Helpers --------------------
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let val = bytes;
    let i = 0;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
  }

  function formatEta(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return '';
    if (sec < 60) return `${sec}s left`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m < 60) return `${m}m ${s}s left`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m left`;
  }

  function extractVideoId(url) {
    if (!url) return '';
    const m = url.match(/(?:v=|\/shorts\/|\/live\/|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }

  function pickClosestFormat(options, pref) {
    if (!Array.isArray(options) || options.length === 0) return pref || '720p';
    const exact = options.find((o) => o.value === pref);
    if (exact) return exact.value;

    const m = String(pref || '').match(/^(\d+)p$/);
    if (m) {
      const targetH = Number(m[1]);
      const vids = options.filter((o) => o.height > 0).sort((a, b) => b.height - a.height);
      const bestLe = vids.find((o) => o.height <= targetH);
      if (bestLe) return bestLe.value;
      if (vids.length > 0) return vids[0].value;
    }
    return options[0].value;
  }

  function updateHeroButtonLabel() {
    const selectedOpt = selGlobalFormat.options[selGlobalFormat.selectedIndex];
    const label = selectedOpt ? selectedOpt.textContent : selGlobalFormat.value;
    heroBtnText.textContent = `Download ${label}`;
  }

  function applyQualityOptions(options, mode = 'default', maxHeight = 0) {
    const list = Array.isArray(options) && options.length > 0 ? options : DEFAULT_FORMAT_OPTIONS;
    const useSmallSize = Boolean(engineState.settings && engineState.settings.preferSmallSize);

    selGlobalFormat.innerHTML = '';
    for (const opt of list) {
      const el = document.createElement('option');
      el.value = opt.value;
      const bytes = useSmallSize ? (opt.smallSizeBytes || opt.sizeBytes) : opt.sizeBytes;
      const szText = bytes > 0 ? ` (~${formatBytes(bytes)})` : '';
      el.textContent = `${opt.label}${szText}`;
      selGlobalFormat.appendChild(el);
    }

    selGlobalFormat.value = pickClosestFormat(list, preferredFormat);

    if (mode === 'detected') {
      qualityBadge.className = 'quality-badge detected';
      qualityBadge.textContent = maxHeight ? `Detected • Max ${maxHeight}p` : 'Detected';
    } else if (mode === 'probing') {
      qualityBadge.className = 'quality-badge probing';
      qualityBadge.textContent = 'Detecting qualities...';
    } else {
      qualityBadge.className = 'quality-badge';
      qualityBadge.textContent = 'Smart Auto-Match';
    }

    updateHeroButtonLabel();
  }

  async function probeVideoQualitiesFromEngine(url, vid) {
    if (!engineOnline || !vid || probingVid === vid) return;
    if (probedInfoByVid.has(vid)) {
      const cached = probedInfoByVid.get(vid);
      applyQualityOptions(cached.options, 'detected', cached.maxHeight);
      return;
    }

    probingVid = vid;
    qualityBadge.className = 'quality-badge probing';
    qualityBadge.textContent = 'Detecting qualities...';

    const resp = await apiPost('/info', { url });
    if (probingVid === vid) probingVid = '';

    if (resp && resp.ok && resp.info && Array.isArray(resp.info.options) && resp.info.options.length > 0) {
      probedInfoByVid.set(vid, resp.info);
      if (activeQualityVideoId === vid || extractVideoId(inpPasteUrl.value) === vid) {
        applyQualityOptions(resp.info.options, 'detected', resp.info.maxHeight);
        if (resp.info.maxHeight) {
          heroMaxQ.textContent = `Max ${resp.info.maxHeight}p`;
          heroMaxQ.classList.remove('hidden');
        }
      }
    } else {
      qualityBadge.className = 'quality-badge';
      qualityBadge.textContent = 'Smart Auto-Match';
    }
  }

  async function apiPost(route, payload = {}) {
    try {
      const res = await fetch(`${ENGINE_URL}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data && data.state) {
        applyEngineState(data.state);
      }
      return data;
    } catch (_) {
      setEngineStatus(false);
      return null;
    }
  }

  // -------------------- SSE Engine Connection --------------------
  function setEngineStatus(online) {
    engineOnline = online;
    enginePill.classList.toggle('online', online);
    enginePill.classList.toggle('offline', !online);
    engineStatusText.textContent = online ? `VeloGrab v${(engineState && engineState.engineVersion) || '2.2.0'} Online` : 'Engine Offline';
    offlineAlert.classList.toggle('hidden', online);
  }

  function connectEngineSse() {
    if (sse) {
      try {
        sse.close();
      } catch (_) {}
      sse = null;
    }

    try {
      sse = new EventSource(`${ENGINE_URL}/events`);
      sse.onopen = () => setEngineStatus(true);
      sse.onmessage = (ev) => {
        setEngineStatus(true);
        try {
          applyEngineState(JSON.parse(ev.data));
        } catch (_) {}
      };
      sse.onerror = () => {
        setEngineStatus(false);
        try {
          sse.close();
        } catch (_) {}
        sse = null;
        if (!reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connectEngineSse();
          }, 2200);
        }
      };
    } catch (_) {
      setEngineStatus(false);
    }
  }

  window.addEventListener('unload', () => {
    if (sse) {
      try {
        sse.close();
      } catch (_) {}
    }
  });

  // -------------------- Page Context Discovery --------------------
  function refreshPageContext() {
    chrome.runtime.sendMessage({ type: 'GET_PAGE_CONTEXT' }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok || !resp.context) {
        renderPageVideos();
        return;
      }
      pageContext = resp.context;
      renderPageVideos();
    });
  }

  function getFilteredPageVideos() {
    const q = filterText.trim().toLowerCase();
    const list = Array.isArray(pageContext.videos) ? pageContext.videos : [];
    return list.filter((v) => {
      if (!q) return true;
      return `${v.title} ${v.channel || ''}`.toLowerCase().includes(q);
    });
  }

  function syncDetectedQualitiesForCurrentVideo() {
    const current = pageContext.currentVideo;
    if (!current) {
      if (activeQualityVideoId !== '') {
        activeQualityVideoId = '';
        applyQualityOptions(DEFAULT_FORMAT_OPTIONS, 'default');
      }
      heroMaxQ.classList.add('hidden');
      return;
    }

    activeQualityVideoId = current.id;

    if (Array.isArray(current.options) && current.options.length > 0) {
      applyQualityOptions(current.options, 'detected', current.maxHeight || 0);
      if (current.maxHeight) {
        heroMaxQ.textContent = `Max ${current.maxHeight}p`;
        heroMaxQ.classList.remove('hidden');
      } else {
        heroMaxQ.classList.add('hidden');
      }
      return;
    }

    if (probedInfoByVid.has(current.id)) {
      const cached = probedInfoByVid.get(current.id);
      applyQualityOptions(cached.options, 'detected', cached.maxHeight);
      if (cached.maxHeight) {
        heroMaxQ.textContent = `Max ${cached.maxHeight}p`;
        heroMaxQ.classList.remove('hidden');
      }
    } else {
      heroMaxQ.classList.add('hidden');
      probeVideoQualitiesFromEngine(current.url, current.id);
    }
  }

  function renderPageVideos() {
    const current = pageContext.currentVideo;
    if (current) {
      currentHero.classList.remove('hidden');
      heroThumb.src = current.thumb;
      heroTitle.textContent = current.title;
      heroChannel.textContent = current.channel || 'YouTube';
      if (current.duration) {
        heroDuration.textContent = current.duration;
        heroDuration.classList.remove('hidden');
      } else {
        heroDuration.classList.add('hidden');
      }
    } else {
      currentHero.classList.add('hidden');
    }

    syncDetectedQualitiesForCurrentVideo();

    const filtered = getFilteredPageVideos();
    countVideos.textContent = String((pageContext.videos || []).length);
    videosEmpty.classList.toggle('hidden', filtered.length > 0);

    const validIds = new Set((pageContext.videos || []).map((v) => v.id));
    for (const id of selectedVideoIds) {
      if (!validIds.has(id)) selectedVideoIds.delete(id);
    }

    const selInFiltered = filtered.filter((v) => selectedVideoIds.has(v.id)).length;
    chkSelectAll.checked = filtered.length > 0 && selInFiltered === filtered.length;
    chkSelectAll.indeterminate = selInFiltered > 0 && selInFiltered < filtered.length;

    const sourceLabel = pageContext.sourceType === 'telegram' ? 'Telegram YouTube Links' : 'Page Videos';
    if (selectedVideoIds.size > 0) {
      selectSummary.textContent = `${selectedVideoIds.size} selected`;
      btnBatchText.textContent = `Download (${selectedVideoIds.size})`;
      btnBatchDl.disabled = false;
    } else {
      selectSummary.textContent = `${sourceLabel} (${filtered.length})`;
      btnBatchText.textContent = filtered.length > 0 ? `Download All (${filtered.length})` : 'Download Selected';
      btnBatchDl.disabled = filtered.length === 0;
    }

    pageVideosList.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (const vid of filtered) {
      const card = document.createElement('div');
      card.className = 'video-card';
      card.innerHTML = `
        <input type="checkbox" class="vid-check" ${selectedVideoIds.has(vid.id) ? 'checked' : ''} />
        <div class="vid-thumb">
          <img src="${vid.thumb}" alt="" loading="lazy" />
          ${vid.duration ? `<span class="dur-pill">${vid.duration}</span>` : ''}
        </div>
        <div class="vid-info">
          <div class="vid-title"></div>
          <div class="vid-sub"></div>
        </div>
        <button class="dl-icon-btn" title="Download this video">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </button>
      `;
      card.querySelector('.vid-title').textContent = vid.title;
      card.querySelector('.vid-title').title = vid.title;
      card.querySelector('.vid-sub').textContent = vid.isCurrent
        ? 'Currently watching'
        : vid.channel || `youtu.be/${vid.id}`;

      const chk = card.querySelector('.vid-check');
      chk.addEventListener('change', () => {
        if (chk.checked) selectedVideoIds.add(vid.id);
        else selectedVideoIds.delete(vid.id);
        renderPageVideos();
      });

      card.querySelector('.dl-icon-btn').addEventListener('click', () => {
        startDownloadItems([vid]);
      });

      frag.appendChild(card);
    }

    pageVideosList.appendChild(frag);
  }

  // -------------------- Keyed Incremental Download Progress Rendering --------------------
  function applyEngineState(state) {
    engineState = state;

    if (!settingsInitialized && state.settings) {
      settingsInitialized = true;
      inpSmallMode.value = String(Boolean(state.settings.preferSmallSize));
      inpConcurrency.value = String(state.settings.concurrency || 2);
      inpFragments.value = String(state.settings.concurrentFragments || 4);
      inpSubfolder.value = state.settings.subfolder ?? 'VeloGrab Downloads';
    }

    if (lblVersion && state.engineVersion) {
      lblVersion.textContent = `VeloGrab v${state.engineVersion}`;
      if (engineOnline) engineStatusText.textContent = `VeloGrab v${state.engineVersion} Online`;
    }

    if (updateBanner && state.updateStatus) {
      const u = state.updateStatus;
      updateBanner.classList.toggle('hidden', !u.available);
      if (u.available) {
        updateTitleEl.textContent = `Update v${u.latestVersion} Available!`;
        updateNotesEl.textContent = u.notes || 'Click to auto-update VeloGrab';
        btnApplyUpdate.disabled = Boolean(u.updating);
        btnApplyUpdate.textContent = u.updating ? 'Updating...' : 'Update Now';
      }
    }

    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    const activeCount = tasks.filter((t) => t.status === 'downloading' || t.status === 'merging' || t.status === 'queued').length;
    countDownloads.textContent = activeCount > 0 ? `${activeCount}/${tasks.length}` : String(tasks.length);

    renderBatchBanner(tasks);
    renderTasks(tasks);
  }

  function renderBatchBanner(tasks) {
    const active = tasks.filter((t) => t.status === 'downloading' || t.status === 'merging');
    const queued = tasks.filter((t) => t.status === 'queued');
    const paused = tasks.filter((t) => t.status === 'paused');
    const done = tasks.filter((t) => t.status === 'completed');

    if (active.length === 0 && queued.length === 0 && paused.length === 0) {
      batchBanner.classList.add('hidden');
      return;
    }

    batchBanner.classList.remove('hidden');
    const totalRel = active.length + queued.length + paused.length + done.length;
    const combinedSpeed = active.reduce((sum, t) => sum + (t.speedBps || 0), 0);

    batchTitle.textContent = `Completed ${done.length} of ${totalRel} (${active.length} active)`;
    batchSpeed.textContent = combinedSpeed > 0
      ? `${formatBytes(combinedSpeed)}/s`
      : paused.length > 0 && active.length === 0
      ? 'Paused'
      : 'Starting...';

    const sumPct = [...active, ...queued, ...paused, ...done].reduce((sum, t) => sum + (t.progress || 0), 0);
    const pct = totalRel > 0 ? Math.min(100, Math.round((sumPct / totalRel) * 10) / 10) : 0;
    batchFill.style.width = `${pct}%`;
  }

  function renderTasks(tasks) {
    dlCountLabel.textContent = `${tasks.length} task${tasks.length === 1 ? '' : 's'}`;
    downloadsEmpty.classList.toggle('hidden', tasks.length > 0);

    const aliveIds = new Set(tasks.map((t) => t.taskId));
    for (const [id, el] of taskCardEls.entries()) {
      if (!aliveIds.has(id)) {
        el.remove();
        taskCardEls.delete(id);
      }
    }

    let prev = null;
    for (const task of tasks) {
      let card = taskCardEls.get(task.taskId);
      if (!card) {
        card = createTaskCard(task);
        taskCardEls.set(task.taskId, card);
      }
      updateTaskCard(card, task);

      const expected = prev ? prev.nextSibling : tasksList.firstChild;
      if (card !== expected) {
        tasksList.insertBefore(card, expected);
      }
      prev = card;
    }
  }

  function createTaskCard(task) {
    const el = document.createElement('div');
    el.className = 'task-card';
    el.innerHTML = `
      <div class="task-head">
        <div class="vid-thumb">
          <img class="t-thumb" src="" alt="" />
        </div>
        <div class="task-info">
          <div class="task-title"></div>
          <div class="task-meta">
            <span class="fmt-pill"></span>
            <span class="t-bytes"></span>
            <span class="task-status"></span>
          </div>
        </div>
      </div>

      <div class="task-bar-row">
        <div class="progress-track">
          <div class="progress-fill" style="width: 0%"></div>
        </div>
        <span class="task-pct">0%</span>
      </div>

      <div class="task-foot">
        <span class="task-stage"></span>
        <div class="task-btns">
          <button class="t-btn act-pause hidden">Pause</button>
          <button class="t-btn act-resume hidden">Resume</button>
          <button class="t-btn act-retry hidden">Retry</button>
          <button class="t-btn act-folder hidden">Folder</button>
          <button class="t-btn act-cancel hidden">Cancel</button>
        </div>
      </div>
    `;

    el.querySelector('.act-pause').addEventListener('click', () => {
      apiPost('/task-action', { action: 'pause', taskId: task.taskId });
    });
    el.querySelector('.act-resume').addEventListener('click', () => {
      apiPost('/task-action', { action: 'resume', taskId: task.taskId });
    });
    el.querySelector('.act-retry').addEventListener('click', () => {
      apiPost('/task-action', { action: 'retry', taskId: task.taskId });
    });
    el.querySelector('.act-cancel').addEventListener('click', () => {
      apiPost('/task-action', { action: 'cancel', taskId: task.taskId });
    });
    el.querySelector('.act-folder').addEventListener('click', () => {
      apiPost('/open-folder', { taskId: task.taskId });
    });

    return el;
  }

  function updateTaskCard(el, task) {
    const img = el.querySelector('.t-thumb');
    if (task.thumb && img.dataset.src !== task.thumb) {
      img.dataset.src = task.thumb;
      img.src = task.thumb;
    }

    const titleEl = el.querySelector('.task-title');
    if (titleEl.textContent !== task.title) {
      titleEl.textContent = task.title;
      titleEl.title = task.title;
    }

    el.querySelector('.fmt-pill').textContent = task.formatText || task.format;

    const dlB = formatBytes(task.downloadedBytes);
    const totB = formatBytes(task.totalBytes);
    el.querySelector('.t-bytes').textContent = dlB && totB ? `${dlB} / ${totB}` : totB || dlB || '';

    const stEl = el.querySelector('.task-status');
    stEl.className = `task-status ${task.status}`;
    stEl.textContent = task.status;

    const pct = task.status === 'completed' ? 100 : Math.max(0, Math.min(100, task.progress || 0));
    const fill = el.querySelector('.progress-fill');
    fill.style.width = `${pct}%`;
    fill.className = 'progress-fill';
    if (task.status === 'downloading' || task.status === 'merging') fill.classList.add('active-anim');
    else if (task.status === 'completed') fill.classList.add('completed');
    else if (task.status === 'paused') fill.classList.add('paused');
    else if (task.status === 'error' || task.status === 'cancelled') fill.classList.add('error');

    el.querySelector('.task-pct').textContent = `${pct.toFixed(pct < 100 && pct % 1 !== 0 ? 1 : 0)}%`;

    const stageEl = el.querySelector('.task-stage');
    if (task.status === 'downloading' && task.speedBps > 0) {
      const sp = `${formatBytes(task.speedBps)}/s`;
      const eta = formatEta(task.etaSeconds);
      stageEl.textContent = [sp, eta].filter(Boolean).join(' • ');
    } else {
      stageEl.textContent = task.stageText || task.status;
      stageEl.title = task.error || task.stageText || '';
    }

    el.querySelector('.act-pause').classList.toggle('hidden', !(task.status === 'downloading' || task.status === 'queued'));
    el.querySelector('.act-resume').classList.toggle('hidden', task.status !== 'paused');
    el.querySelector('.act-retry').classList.toggle('hidden', !(task.status === 'error' || task.status === 'cancelled'));
    el.querySelector('.act-folder').classList.toggle('hidden', task.status !== 'completed');
    el.querySelector('.act-cancel').classList.toggle('hidden', !(task.status === 'downloading' || task.status === 'queued' || task.status === 'paused'));
  }

  // -------------------- Actions & Events --------------------
  async function startDownloadItems(items) {
    if (!items || items.length === 0) return;
    const fmt = selGlobalFormat.value;
    const resp = await apiPost('/download', {
      items,
      format: fmt
    });
    if (resp && resp.ok) {
      switchTab('downloads');
    }
  }

  function switchTab(name) {
    for (const b of tabBtns) b.classList.toggle('active', b.dataset.tab === name);
    viewVideos.classList.toggle('hidden', name !== 'videos');
    viewDownloads.classList.toggle('hidden', name !== 'downloads');
  }

  for (const b of tabBtns) {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  }

  selGlobalFormat.addEventListener('change', () => {
    preferredFormat = selGlobalFormat.value;
    chrome.storage.local.set({ tubestream_fmt: preferredFormat, tubestream_quick_fmt: preferredFormat });
    updateHeroButtonLabel();
  });

  btnDownloadHero.addEventListener('click', () => {
    if (pageContext.currentVideo) {
      startDownloadItems([pageContext.currentVideo]);
    }
  });

  let pasteProbeTimer = null;
  inpPasteUrl.addEventListener('input', () => {
    if (pasteProbeTimer) clearTimeout(pasteProbeTimer);
    const vid = extractVideoId(inpPasteUrl.value.trim());
    if (!vid) return;
    pasteProbeTimer = setTimeout(() => {
      probeVideoQualitiesFromEngine(inpPasteUrl.value.trim(), vid);
    }, 450);
  });

  btnPasteDl.addEventListener('click', () => {
    const raw = inpPasteUrl.value.trim();
    if (!raw) return;
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    const items = tokens.map((u) => ({ url: u }));
    inpPasteUrl.value = '';
    startDownloadItems(items);
  });

  inpPasteUrl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnPasteDl.click();
  });

  chkSelectAll.addEventListener('change', () => {
    const filtered = getFilteredPageVideos();
    if (chkSelectAll.checked) {
      for (const v of filtered) selectedVideoIds.add(v.id);
    } else {
      for (const v of filtered) selectedVideoIds.delete(v.id);
    }
    renderPageVideos();
  });

  btnBatchDl.addEventListener('click', () => {
    const filtered = getFilteredPageVideos();
    const chosen =
      selectedVideoIds.size > 0
        ? (pageContext.videos || []).filter((v) => selectedVideoIds.has(v.id))
        : filtered;
    if (chosen.length === 0) return;
    selectedVideoIds.clear();
    renderPageVideos();
    startDownloadItems(chosen);
  });

  inpFilter.addEventListener('input', () => {
    filterText = inpFilter.value;
    renderPageVideos();
  });

  btnRefresh.addEventListener('click', refreshPageContext);
  btnOpenDir.addEventListener('click', () => apiPost('/open-folder', {}));
  btnDlOpenFolder.addEventListener('click', () => apiPost('/open-folder', {}));

  btnSettings.addEventListener('click', () => {
    settingsDrawer.classList.toggle('hidden');
  });

  function pushSettings() {
    apiPost('/settings', {
      preferSmallSize: inpSmallMode.value === 'true',
      concurrency: Number(inpConcurrency.value) || 2,
      concurrentFragments: Number(inpFragments.value) || 4,
      subfolder: inpSubfolder.value.trim()
    }).then(() => {
      syncDetectedQualitiesForCurrentVideo();
    });
  }

  inpSmallMode.addEventListener('change', pushSettings);
  inpConcurrency.addEventListener('change', pushSettings);
  inpFragments.addEventListener('change', pushSettings);
  inpSubfolder.addEventListener('change', pushSettings);

  btnClearCache.addEventListener('click', async () => {
    btnClearCache.textContent = 'Clearing...';
    await apiPost('/clear-cache', {});
    probedInfoByVid.clear();
    btnClearCache.textContent = 'Cleared!';
    setTimeout(() => {
      btnClearCache.textContent = 'Clear Cache';
    }, 1500);
  });

  if (btnCheckUpdate) {
    btnCheckUpdate.addEventListener('click', async () => {
      btnCheckUpdate.textContent = 'Checking...';
      try {
        const res = await fetch(`${ENGINE_URL}/check-update`);
        const data = await res.json();
        if (data && data.updateStatus) {
          if (!data.updateStatus.repoConfigured) {
            btnCheckUpdate.textContent = 'Set GitHub repo';
          } else if (data.updateStatus.available) {
            btnCheckUpdate.textContent = `v${data.updateStatus.latestVersion} ready!`;
          } else {
            btnCheckUpdate.textContent = 'Up to date!';
          }
        }
      } catch (_) {
        btnCheckUpdate.textContent = 'Offline';
      }
      setTimeout(() => { btnCheckUpdate.textContent = 'Check Updates'; }, 2200);
    });
  }

  if (btnApplyUpdate) {
    btnApplyUpdate.addEventListener('click', async () => {
      btnApplyUpdate.disabled = true;
      btnApplyUpdate.textContent = 'Updating...';
      const resp = await apiPost('/apply-update', {});
      if (resp && resp.ok) {
        updateTitleEl.textContent = 'Updated! Reloading...';
        setTimeout(() => { chrome.runtime.reload(); }, 900);
      } else {
        btnApplyUpdate.disabled = false;
        btnApplyUpdate.textContent = 'Retry';
      }
    });
  }

  btnPauseAll.addEventListener('click', () => apiPost('/task-action', { action: 'pause-all' }));
  btnResumeAll.addEventListener('click', () => apiPost('/task-action', { action: 'resume-all' }));
  btnClearDone.addEventListener('click', () => apiPost('/task-action', { action: 'clear-finished' }));
  btnDlClear.addEventListener('click', () => apiPost('/task-action', { action: 'clear-finished' }));

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'YT_PAGE_CONTEXT_PUSH' && msg.context) {
      pageContext = msg.context;
      renderPageVideos();
    }
  });

  connectEngineSse();
  refreshPageContext();
})();
