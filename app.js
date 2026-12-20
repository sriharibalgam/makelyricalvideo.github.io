(() => {
  'use strict';

  const SONGS_JSON_URL =
    'https://raw.githubusercontent.com/sriharibalgam/makelyricalvideo/master/songs.json';

  const DIMENSIONS = {
    '1:1': { width: 1080, height: 1080 },
    '9:16': { width: 1080, height: 1920 },
    '16:9': { width: 1280, height: 720 },
  };

  const DEFAULT_LYRICS = [
    'Beneath the quiet evening sky',
    'We chase the lights that never fade',
    'Every note becomes a memory',
    'In the moments that we made',
    '',
    'Hold on to the melody',
    'Let the rhythm carry you home',
    'Every word paints a story',
    'Where the heart is free to roam',
  ].join('\n');

  // App state
  const state = {
    mode: 'photo', // 'photo' | 'video'
    scope: 'full', // 'full' | 'stanza'
    photos: [], // [{ id, name, img, url }]
    selectedStanzas: new Set([0]),
    songs: [],
    audioObjectUrl: null,
    audioIsLocal: false,
    audioSourceUrl: '',
    audioCtx: null,
    audioMediaNode: null,
    audioDest: null,
    manualSyncTimes: null, // array of seconds matching parsed lyric lines
    tapSyncActive: false,
    tapSyncIndex: 0,
    isPlaying: false,
    isRecording: false,
    rafId: null,
    virtualTime: 0,
    virtualLastTs: 0,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const el = {
    tabPhoto: $('tabPhoto'),
    tabVideo: $('tabVideo'),
    photoDropzone: $('photoDropzone'),
    photoInput: $('photoInput'),
    photoList: $('photoList'),
    photoCount: $('photoCount'),
    songTitle: $('songTitle'),
    lyricsInput: $('lyricsInput'),
    copyLyricsBtn: $('copyLyricsBtn'),
    downloadTxtBtn: $('downloadTxtBtn'),
    downloadPdfBtn: $('downloadPdfBtn'),
    photoScopeBox: $('photoScopeBox'),
    stanzaPicker: $('stanzaPicker'),
    stanzaChips: $('stanzaChips'),
    audioStatus: $('audioStatus'),
    audioFileInput: $('audioFileInput'),
    audioUrlInput: $('audioUrlInput'),
    loadAudioUrlBtn: $('loadAudioUrlBtn'),
    audioPlayer: $('audioPlayer'),
    corsNote: $('corsNote'),
    syncBox: $('syncBox'),
    syncProgress: $('syncProgress'),
    startTapSyncBtn: $('startTapSyncBtn'),
    tapLineBtn: $('tapLineBtn'),
    resetSyncBtn: $('resetSyncBtn'),
    tapNextPreview: $('tapNextPreview'),
    aspectRatio: $('aspectRatio'),
    overlayTint: $('overlayTint'),
    textColor: $('textColor'),
    fontFamily: $('fontFamily'),
    photoOpacity: $('photoOpacity'),
    photoOpacityVal: $('photoOpacityVal'),
    fontScale: $('fontScale'),
    fontScaleVal: $('fontScaleVal'),
    videoStyleRow: $('videoStyleRow'),
    motionStyle: $('motionStyle'),
    secondsPerPhoto: $('secondsPerPhoto'),
    previewTitle: $('previewTitle'),
    resolutionLabel: $('resolutionLabel'),
    previewCanvas: $('previewCanvas'),
    videoControls: $('videoControls'),
    playPreviewBtn: $('playPreviewBtn'),
    seekBar: $('seekBar'),
    timeLabel: $('timeLabel'),
    downloadPhotoBtn: $('downloadPhotoBtn'),
    exportVideoBtn: $('exportVideoBtn'),
    exportStatus: $('exportStatus'),
    libraryGrid: $('libraryGrid'),
    librarySearch: $('librarySearch'),
  };

  const ctx = el.previewCanvas.getContext('2d');

  // Utilities
  function safeFileName(str, fallback = 'MakeLyricalVideo') {
    const cleaned = (str || '')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-');
    return cleaned || fallback;
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function setStatus(message, isError = false) {
    if (!message) {
      el.exportStatus.classList.add('hidden');
      el.exportStatus.textContent = '';
      el.exportStatus.classList.remove('error');
      return;
    }
    el.exportStatus.textContent = message;
    el.exportStatus.classList.toggle('error', isError);
    el.exportStatus.classList.remove('hidden');
  }

  function getDimensions() {
    return DIMENSIONS[el.aspectRatio.value] || DIMENSIONS['1:1'];
  }

  function getCleanLyricsRaw() {
    return (el.lyricsInput.value || '').replace(/\r\n/g, '\n');
  }

  function stripLrcTimestamp(line) {
    return line.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, '').trim();
  }

  function getStanzas() {
    const raw = getCleanLyricsRaw().trim();
    if (!raw) return [];
    return raw
      .split(/\n\s*\n/)
      .map((block) =>
        block
          .split('\n')
          .map(stripLrcTimestamp)
          .filter(Boolean)
          .join('\n')
      )
      .filter(Boolean);
  }

  function getPhotoLyricsText() {
    const stanzas = getStanzas();
    if (stanzas.length === 0) return '';
    if (state.scope === 'stanza') {
      const picked = stanzas.filter((_, idx) => state.selectedStanzas.has(idx));
      return (picked.length ? picked : [stanzas[0]]).join('\n\n');
    }
    return stanzas.join('\n\n');
  }

  function parseTimedLines() {
    const rawLines = getCleanLyricsRaw().split('\n');
    const lrcRegex = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;
    const entries = [];
    let hasTimestamps = false;

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const m = trimmed.match(lrcRegex);
      if (m) {
        hasTimestamps = true;
        const mins = Number(m[1]);
        const secs = Number(m[2]);
        const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
        const text = m[4].trim();
        if (text) entries.push({ time: mins * 60 + secs + frac, text });
      } else {
        entries.push({ time: null, text: trimmed });
      }
    }

    const totalDur = getTotalDuration();

    if (state.manualSyncTimes && state.manualSyncTimes.length === entries.length) {
      return entries.map((e, i) => ({
        time: state.manualSyncTimes[i],
        text: e.text,
      }));
    }

    if (hasTimestamps) {
      // Fill any missing timestamps by interpolating
      let lastTime = 0;
      return entries
        .map((e, i) => {
          const t = e.time !== null ? e.time : lastTime + (totalDur - lastTime) / Math.max(1, entries.length - i);
          lastTime = t;
          return { time: t, text: e.text };
        })
        .sort((a, b) => a.time - b.time);
    }

    // Auto-distribute evenly across total duration
    const step = entries.length > 0 ? totalDur / entries.length : totalDur;
    return entries.map((e, i) => ({
      time: i * step,
      text: e.text,
    }));
  }

  function getTotalDuration() {
    if (el.audioPlayer.src && Number.isFinite(el.audioPlayer.duration) && el.audioPlayer.duration > 0) {
      return el.audioPlayer.duration;
    }
    const perPhoto = Math.max(2, Number(el.secondsPerPhoto.value) || 8);
    const photoCount = Math.max(1, state.photos.length);
    const lineCount = Math.max(1, getCleanLyricsRaw().split('\n').filter((l) => l.trim()).length);
    return Math.max(photoCount * perPhoto, lineCount * 3);
  }

  // Canvas drawing helpers
  function drawCoverImage(img, x, y, w, h, zoom = 1, panX = 0, panY = 0) {
    if (!img) return;
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight) * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const drawX = x + (w - drawW) / 2 + panX;
    const drawY = y + (h - drawH) / 2 + panY;
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
  }

  function drawBackdrop(width, height, photoImg, zoom = 1, panX = 0, panY = 0, alphaOverride = null) {
    const tint = el.overlayTint.value;
    const photoAlpha = Number(el.photoOpacity.value) / 100;

    // Base fill
    if (alphaOverride === null) {
      if (tint === 'dark') {
        ctx.fillStyle = '#0d0914';
      } else if (tint === 'light') {
        ctx.fillStyle = '#ffffff';
      } else {
        ctx.fillStyle = '#1b132b';
      }
      ctx.fillRect(0, 0, width, height);
    }

    if (photoImg) {
      ctx.save();
      ctx.globalAlpha = (alphaOverride === null ? 1 : alphaOverride) * photoAlpha;
      drawCoverImage(photoImg, 0, 0, width, height, zoom, panX, panY);
      ctx.restore();
    } else if (alphaOverride === null) {
      // Aesthetic gradient placeholder when no photo uploaded yet
      const grad = ctx.createLinearGradient(0, 0, width, height);
      if (tint === 'dark') {
        grad.addColorStop(0, '#1f1136');
        grad.addColorStop(1, '#3b1566');
      } else {
        grad.addColorStop(0, '#f3ecff');
        grad.addColorStop(0.5, '#ffffff');
        grad.addColorStop(1, '#ede3ff');
      }
      ctx.save();
      ctx.globalAlpha = photoAlpha;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    if (alphaOverride === null) {
      if (tint === 'light') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.fillRect(0, 0, width, height);
      } else if (tint === 'dark') {
        ctx.fillStyle = 'rgba(10, 6, 18, 0.36)';
        ctx.fillRect(0, 0, width, height);
      }
    }
  }

  function wrapParagraphs(text, maxWidth, fontCss) {
    ctx.font = fontCss;
    const paragraphs = text.split(/\n/);
    const lines = [];
    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) {
        lines.push('');
        continue;
      }
      const words = trimmed.split(/\s+/);
      let current = words[0];
      for (let i = 1; i < words.length; i++) {
        const test = `${current} ${words[i]}`;
        if (ctx.measureText(test).width > maxWidth) {
          lines.push(current);
          current = words[i];
        } else {
          current = test;
        }
      }
      lines.push(current);
    }
    return lines;
  }

  // Render Lyrical Photo (Auto-Fits ALL lines so nothing is clipped!)
  function renderPhotoFrame() {
    const { width, height } = getDimensions();
    if (el.previewCanvas.width !== width || el.previewCanvas.height !== height) {
      el.previewCanvas.width = width;
      el.previewCanvas.height = height;
    }
    el.resolutionLabel.textContent = `${width}×${height}`;

    const photo = state.photos[0]?.img || null;
    drawBackdrop(width, height, photo, 1, 0, 0);

    const title = (el.songTitle.value || '').trim();
    const lyrics = getPhotoLyricsText();
    const fontFamily = el.fontFamily.value;
    const userScale = Number(el.fontScale.value) / 100;
    const padX = Math.round(width * 0.08);
    const padY = Math.round(height * 0.075);
    const maxWidth = width - padX * 2;
    const maxContentHeight = height - padY * 2;

    if (!title && !lyrics) return;

    // Auto-fit font size down until title + all lyric lines fit cleanly
    const maxFont = state.scope === 'stanza' ? Math.round(Math.min(width, height) * 0.052) : Math.round(Math.min(width, height) * 0.042);
    const minFont = 13;

    let bestFontSize = minFont;
    let bestLines = [];
    let bestLineHeight = minFont * 1.38;
    let bestTitleSize = 0;
    let bestTitleHeight = 0;
    let bestGap = 0;

    for (let size = Math.round(maxFont * userScale); size >= minFont; size--) {
      const titleSize = title ? Math.round(size * 1.18) : 0;
      const titleHeight = title ? titleSize * 1.35 : 0;
      const gap = title && lyrics ? Math.round(size * 0.8) : 0;
      const lineHeight = size * (state.scope === 'stanza' ? 1.48 : 1.38);
      const fontCss = `700 ${size}px ${fontFamily}`;
      const wrapped = lyrics ? wrapParagraphs(lyrics, maxWidth, fontCss) : [];

      let lyricsHeight = 0;
      for (const l of wrapped) {
        lyricsHeight += l === '' ? lineHeight * 0.55 : lineHeight;
      }

      const totalH = titleHeight + gap + lyricsHeight;
      if (totalH <= maxContentHeight || size === minFont) {
        bestFontSize = size;
        bestLines = wrapped;
        bestLineHeight = lineHeight;
        bestTitleSize = titleSize;
        bestTitleHeight = titleHeight;
        bestGap = gap;
        break;
      }
    }

    // Compute exact vertical centering
    let lyricsTotalH = 0;
    for (const l of bestLines) {
      lyricsTotalH += l === '' ? bestLineHeight * 0.55 : bestLineHeight;
    }
    const blockHeight = bestTitleHeight + bestGap + lyricsTotalH;
    let y = Math.max(padY, (height - blockHeight) / 2);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = el.textColor.value;

    // Subtle text shadow for crisp legibility on busy photos
    const isDarkTint = el.overlayTint.value === 'dark';
    ctx.shadowColor = isDarkTint ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.65)';
    ctx.shadowBlur = el.overlayTint.value === 'none' ? 10 : 4;

    if (title) {
      ctx.font = `800 ${bestTitleSize}px ${fontFamily}`;
      ctx.fillText(title, width / 2, y, maxWidth);
      y += bestTitleHeight + bestGap;
    }

    ctx.font = `700 ${bestFontSize}px ${fontFamily}`;
    for (const line of bestLines) {
      if (line === '') {
        y += bestLineHeight * 0.55;
        continue;
      }
      ctx.fillText(line, width / 2, y);
      y += bestLineHeight;
    }

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }

  // Render Lyrical Video frame at time t (seconds)
  function renderVideoFrame(currentTime) {
    const { width, height } = getDimensions();
    if (el.previewCanvas.width !== width || el.previewCanvas.height !== height) {
      el.previewCanvas.width = width;
      el.previewCanvas.height = height;
    }
    el.resolutionLabel.textContent = `${width}×${height}`;

    const totalDur = getTotalDuration();
    const t = Math.max(0, Math.min(currentTime, totalDur));

    // Photo slideshow with Ken Burns motion + crossfade
    const count = state.photos.length;
    if (count === 0) {
      drawBackdrop(width, height, null, 1, 0, 0);
    } else {
      const slotDur = totalDur / count;
      const idx = Math.min(count - 1, Math.floor(t / slotDur));
      const localT = t - idx * slotDur;
      const progress = Math.min(1, localT / Math.max(0.01, slotDur));
      const useMotion = el.motionStyle.value === 'kenburns';
      const zoom = useMotion ? 1 + progress * 0.08 : 1;
      const panX = useMotion ? (idx % 2 === 0 ? 1 : -1) * progress * 14 : 0;

      drawBackdrop(width, height, state.photos[idx].img, zoom, panX, 0);

      // Smooth crossfade during last 0.8s of each slide
      const fadeDur = Math.min(0.8, slotDur * 0.25);
      if (idx < count - 1 && localT > slotDur - fadeDur) {
        const fadeProgress = (localT - (slotDur - fadeDur)) / fadeDur;
        drawBackdrop(width, height, state.photos[idx + 1].img, 1, 0, 0, fadeProgress);
      }
    }

    // Subtle song title header
    const title = (el.songTitle.value || '').trim();
    const fontFamily = el.fontFamily.value;
    const isDarkTint = el.overlayTint.value === 'dark';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (title) {
      const titleSize = Math.round(Math.min(width, height) * 0.032);
      ctx.font = `700 ${titleSize}px ${fontFamily}`;
      ctx.fillStyle = isDarkTint ? 'rgba(255,255,255,0.75)' : el.textColor.value;
      ctx.fillText(title, width / 2, height * 0.1, width * 0.86);
    }

    // Synced lyrics lines
    const timed = parseTimedLines();
    if (timed.length > 0) {
      let activeIdx = 0;
      for (let i = 0; i < timed.length; i++) {
        if (t >= timed[i].time) activeIdx = i;
        else break;
      }

      const scale = Number(el.fontScale.value) / 100;
      const activeSize = Math.round(Math.min(width, height) * 0.056 * scale);
      const sideSize = Math.round(activeSize * 0.72);
      const maxWidth = width * 0.84;
      const lineGap = activeSize * 1.6;
      const centerY = height * 0.52;

      const prevLine = activeIdx > 0 ? timed[activeIdx - 1].text : '';
      const activeLine = timed[activeIdx].text;
      const nextLine = activeIdx < timed.length - 1 ? timed[activeIdx + 1].text : '';

      ctx.shadowColor = isDarkTint ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.85)';

      // Previous line (faded)
      if (prevLine) {
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.font = `600 ${sideSize}px ${fontFamily}`;
        ctx.fillStyle = el.textColor.value;
        ctx.shadowBlur = 4;
        ctx.fillText(prevLine, width / 2, centerY - lineGap, maxWidth);
        ctx.restore();
      }

      // Active line (wrapped if long, crisp highlight)
      ctx.save();
      const activeFont = `800 ${activeSize}px ${fontFamily}`;
      const wrappedActive = wrapParagraphs(activeLine, maxWidth, activeFont);
      const activeLineH = activeSize * 1.25;
      let ay = centerY - ((wrappedActive.length - 1) * activeLineH) / 2;
      ctx.font = activeFont;
      ctx.fillStyle = el.textColor.value;
      ctx.shadowBlur = isDarkTint ? 16 : 8;
      for (const wl of wrappedActive) {
        ctx.fillText(wl, width / 2, ay, maxWidth);
        ay += activeLineH;
      }
      ctx.restore();

      // Next line (faded)
      if (nextLine) {
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.font = `600 ${sideSize}px ${fontFamily}`;
        ctx.fillStyle = el.textColor.value;
        ctx.shadowBlur = 4;
        ctx.fillText(nextLine, width / 2, centerY + lineGap, maxWidth);
        ctx.restore();
      }

      ctx.shadowBlur = 0;
      ctx.shadowColor = 'transparent';
    }

    // Bottom progress bar
    const barW = width * 0.72;
    const barH = Math.max(4, Math.round(height * 0.005));
    const barX = (width - barW) / 2;
    const barY = height * 0.91;
    const pct = totalDur > 0 ? t / totalDur : 0;

    ctx.fillStyle = isDarkTint ? 'rgba(255,255,255,0.22)' : 'rgba(100,1,174,0.18)';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = el.textColor.value;
    ctx.fillRect(barX, barY, barW * pct, barH);
  }

  function renderCurrent() {
    if (state.mode === 'photo') {
      renderPhotoFrame();
    } else {
      const t = el.audioPlayer.src ? el.audioPlayer.currentTime : state.virtualTime;
      renderVideoFrame(t);
      updateTimeUI(t);
    }
  }

  function updateTimeUI(t) {
    const total = getTotalDuration();
    el.timeLabel.textContent = `${formatTime(t)} / ${formatTime(total)}`;
    el.seekBar.value = total > 0 ? ((t / total) * 100).toFixed(1) : '0';
  }

  // Photo list UI
  function renderPhotoList() {
    el.photoCount.textContent = `${state.photos.length} selected`;
    el.photoList.innerHTML = '';

    state.photos.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = 'photo-item';
      item.innerHTML = `
        <img src="${p.url}" alt="${p.name}" />
        <div class="photo-item-bar">
          <span>#${idx + 1}</span>
          <span class="photo-item-actions">
            <button type="button" class="icon-btn" data-act="up" data-idx="${idx}" title="Move left">‹</button>
            <button type="button" class="icon-btn" data-act="down" data-idx="${idx}" title="Move right">›</button>
            <button type="button" class="icon-btn" data-act="del" data-idx="${idx}" title="Remove">×</button>
          </span>
        </div>
      `;
      el.photoList.appendChild(item);
    });
  }

  function addPhotoFiles(files) {
    const list = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;

    list.forEach((file) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        state.photos.push({
          id: `${Date.now()}-${Math.random()}`,
          name: file.name,
          img,
          url,
        });
        renderPhotoList();
        renderCurrent();
      };
      img.src = url;
    });
  }

  // Stanza chips UI
  function renderStanzaChips() {
    const stanzas = getStanzas();
    el.stanzaChips.innerHTML = '';
    if (stanzas.length === 0) {
      el.stanzaChips.innerHTML = '<span class="hint">Add lyrics above to pick a stanza.</span>';
      return;
    }

    stanzas.forEach((stanza, idx) => {
      const firstLine = stanza.split('\n')[0];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip ${state.selectedStanzas.has(idx) ? 'selected' : ''}`;
      btn.textContent = `Stanza ${idx + 1}: ${firstLine.slice(0, 28)}${firstLine.length > 28 ? '…' : ''}`;
      btn.addEventListener('click', () => {
        if (state.selectedStanzas.has(idx)) {
          if (state.selectedStanzas.size > 1) state.selectedStanzas.delete(idx);
        } else {
          state.selectedStanzas.add(idx);
        }
        renderStanzaChips();
        renderCurrent();
      });
      el.stanzaChips.appendChild(btn);
    });
  }

  // Mode switching
  function setMode(mode) {
    state.mode = mode;
    stopPreview();

    const isPhoto = mode === 'photo';
    el.tabPhoto.classList.toggle('active', isPhoto);
    el.tabPhoto.setAttribute('aria-selected', String(isPhoto));
    el.tabVideo.classList.toggle('active', !isPhoto);
    el.tabVideo.setAttribute('aria-selected', String(!isPhoto));

    el.photoScopeBox.classList.toggle('hidden', !isPhoto);
    el.syncBox.classList.toggle('hidden', isPhoto);
    el.videoStyleRow.classList.toggle('hidden', isPhoto);
    el.videoControls.classList.toggle('hidden', isPhoto);
    el.downloadPhotoBtn.classList.toggle('hidden', !isPhoto);
    el.exportVideoBtn.classList.toggle('hidden', isPhoto);
    el.previewTitle.textContent = isPhoto ? 'Live Photo Preview' : 'Live Video Preview';
    setStatus('');

    renderCurrent();
  }

  // Audio loading
  function loadAudioSource(src, isLocal, label) {
    stopPreview();
    if (state.audioObjectUrl && state.audioObjectUrl !== src) {
      URL.revokeObjectURL(state.audioObjectUrl);
      state.audioObjectUrl = null;
    }
    state.audioIsLocal = isLocal;
    state.audioSourceUrl = src;
    if (isLocal) state.audioObjectUrl = src;

    el.audioPlayer.src = src;
    el.audioPlayer.classList.remove('hidden');
    el.audioStatus.textContent = label || (isLocal ? 'Local audio loaded' : 'External URL loaded');
    el.corsNote.textContent = isLocal
      ? 'Local audio file loaded — video export will include full synced audio.'
      : 'External URL loaded. Audio will be included in exported video only if the host allows CORS.';

    el.audioPlayer.onloadedmetadata = () => {
      renderCurrent();
    };
    el.audioPlayer.onerror = () => {
      el.audioStatus.textContent = 'Could not load audio';
      setStatus('Failed to load the audio URL. Try uploading a local MP3/WAV file instead.', true);
    };
  }

  // Preview playback loop
  function startPreview() {
    if (state.isPlaying) {
      stopPreview();
      return;
    }
    state.isPlaying = true;
    el.playPreviewBtn.textContent = '⏸ Pause';

    if (el.audioPlayer.src) {
      el.audioPlayer.play().catch(() => {});
    } else {
      state.virtualLastTs = performance.now();
    }

    const tick = (now) => {
      if (!state.isPlaying) return;
      const total = getTotalDuration();
      let t = 0;

      if (el.audioPlayer.src) {
        t = el.audioPlayer.currentTime;
        if (el.audioPlayer.ended) {
          stopPreview();
          renderVideoFrame(0);
          updateTimeUI(0);
          return;
        }
      } else {
        const dt = (now - state.virtualLastTs) / 1000;
        state.virtualLastTs = now;
        state.virtualTime = Math.min(total, state.virtualTime + dt);
        t = state.virtualTime;
        if (t >= total) {
          stopPreview();
          state.virtualTime = 0;
          return;
        }
      }

      renderVideoFrame(t);
      updateTimeUI(t);
      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }

  function stopPreview() {
    state.isPlaying = false;
    el.playPreviewBtn.textContent = '▶ Play Preview';
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (!el.audioPlayer.paused) {
      el.audioPlayer.pause();
    }
  }

  // Tap-to-sync logic
  function startTapSync() {
    const lines = getCleanLyricsRaw()
      .split('\n')
      .map(stripLrcTimestamp)
      .filter(Boolean);
    if (!lines.length) {
      setStatus('Paste your lyrics first before starting Tap-to-Sync.', true);
      return;
    }
    if (!el.audioPlayer.src) {
      setStatus('Load or upload a song audio first to use Tap-to-Sync.', true);
      return;
    }

    state.tapSyncActive = true;
    state.tapSyncIndex = 0;
    state.manualSyncTimes = new Array(lines.length).fill(0);
    el.tapLineBtn.classList.remove('hidden');
    el.startTapSyncBtn.textContent = 'Restart Tap-to-Sync';
    el.syncProgress.textContent = `0 / ${lines.length} stamped`;
    el.tapNextPreview.textContent = `Next line: "${lines[0]}" (press Stamp or Space)`;

    el.audioPlayer.currentTime = 0;
    startPreview();
  }

  function stampNextLine() {
    if (!state.tapSyncActive) return;
    const lines = getCleanLyricsRaw()
      .split('\n')
      .map(stripLrcTimestamp)
      .filter(Boolean);
    if (state.tapSyncIndex >= lines.length) return;

    state.manualSyncTimes[state.tapSyncIndex] = el.audioPlayer.currentTime;
    state.tapSyncIndex++;
    el.syncProgress.textContent = `${state.tapSyncIndex} / ${lines.length} stamped`;

    if (state.tapSyncIndex < lines.length) {
      el.tapNextPreview.textContent = `Next line: "${lines[state.tapSyncIndex]}"`;
    } else {
      state.tapSyncActive = false;
      el.tapLineBtn.classList.add('hidden');
      el.tapNextPreview.textContent = 'All lines synced! You can preview or export your video now.';
      stopPreview();
      el.audioPlayer.currentTime = 0;
      renderCurrent();
    }
  }

  // Export Lyrical Photo (PNG)
  function downloadPhoto() {
    renderPhotoFrame();
    const title = safeFileName(el.songTitle.value, 'LyricalPortrait');
    const link = document.createElement('a');
    link.download = `${title}-LyricalPhoto.png`;
    link.href = el.previewCanvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setStatus('Downloaded high-resolution PNG!');
  }

  // Export Lyrical Video (WebM via MediaRecorder)
  async function exportVideo() {
    if (state.isRecording) return;
    if (!window.MediaRecorder) {
      setStatus('Your browser does not support video recording (MediaRecorder). Try Chrome, Edge, or Firefox.', true);
      return;
    }

    stopPreview();
    state.isRecording = true;
    el.exportVideoBtn.disabled = true;
    setStatus('Preparing video recording… keep this tab active while exporting.');

    const totalDur = getTotalDuration();
    const canvasStream = el.previewCanvas.captureStream(30);
    const tracks = [...canvasStream.getVideoTracks()];
    let audioWarning = '';

    // Attach audio track if possible
    if (el.audioPlayer.src) {
      try {
        if (!state.audioCtx) {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          state.audioCtx = new AudioCtx();
          state.audioMediaNode = state.audioCtx.createMediaElementSource(el.audioPlayer);
          state.audioDest = state.audioCtx.createMediaStreamDestination();
          state.audioMediaNode.connect(state.audioDest);
          state.audioMediaNode.connect(state.audioCtx.destination);
        }
        if (state.audioCtx.state === 'suspended') {
          await state.audioCtx.resume();
        }
        tracks.push(...state.audioDest.stream.getAudioTracks());
      } catch (err) {
        audioWarning = ' (Video exported without audio due to browser/CORS restrictions.)';
        console.warn('Audio capture skipped:', err);
      }
    }

    const combinedStream = new MediaStream(tracks);
    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

    const chunks = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 3_500_000,
    });

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start(250);

    let startPerf = performance.now();
    if (el.audioPlayer.src) {
      el.audioPlayer.currentTime = 0;
      await el.audioPlayer.play().catch(() => {
        audioWarning = ' (Autoplay blocked; exported silent visual video.)';
      });
    }

    const renderLoop = () => {
      if (!state.isRecording) return;
      const elapsed = el.audioPlayer.src
        ? el.audioPlayer.currentTime
        : (performance.now() - startPerf) / 1000;

      renderVideoFrame(elapsed);
      updateTimeUI(elapsed);
      const pct = Math.min(100, Math.round((elapsed / Math.max(0.1, totalDur)) * 100));
      setStatus(`Recording video… ${pct}% (${formatTime(elapsed)} / ${formatTime(totalDur)})`);

      const finished = el.audioPlayer.src
        ? el.audioPlayer.ended || elapsed >= totalDur
        : elapsed >= totalDur;

      if (finished) {
        state.isRecording = false;
        if (!el.audioPlayer.paused) el.audioPlayer.pause();
        recorder.stop();
        return;
      }
      requestAnimationFrame(renderLoop);
    };

    requestAnimationFrame(renderLoop);
    await donePromise;

    const blob = new Blob(chunks, { type: mimeType });
    const url = URL.createObjectURL(blob);
    const title = safeFileName(el.songTitle.value, 'LyricalVideo');
    const a = document.createElement('a');
    a.download = `${title}.webm`;
    a.href = url;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    el.exportVideoBtn.disabled = false;
    setStatus(`Video exported successfully as ${title}.webm!${audioWarning}`);
  }

  // Song library loader
  function renderLibrary(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const filtered = state.songs.filter((s) => {
      const hay = `${s.name || ''} ${s.audio || ''} ${s.movie || ''}`.toLowerCase();
      return !q || hay.includes(q);
    });

    el.libraryGrid.innerHTML = '';
    if (filtered.length === 0) {
      el.libraryGrid.innerHTML = '<p class="hint">No matching songs found in songs.json.</p>';
      return;
    }

    filtered.forEach((song) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'song-card';
      const title =
        song.name ||
        (song.audio ? song.audio.split('/').pop().replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ') : 'Untitled Track');

      const art = song.albumart
        ? `<img class="song-art" src="${song.albumart}" alt="${title}" loading="lazy" />`
        : `<span class="song-art">♪</span>`;

      btn.innerHTML = `
        ${art}
        <div class="song-info">
          <div class="song-name">${title}</div>
          <div class="song-sub">Click to load audio URL</div>
        </div>
      `;

      btn.addEventListener('click', () => {
        el.songTitle.value = title;
        el.audioUrlInput.value = song.audio || '';
        if (song.audio) {
          loadAudioSource(song.audio, false, `Loaded: ${title}`);
        }
        renderCurrent();
        document.getElementById('studio').scrollIntoView({ behavior: 'smooth' });
      });

      el.libraryGrid.appendChild(btn);
    });
  }

  async function fetchSongsCatalog() {
    try {
      const res = await fetch(SONGS_JSON_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.songs = Array.isArray(data.songs) ? data.songs : [];
      renderLibrary();
    } catch (err) {
      el.libraryGrid.innerHTML =
        '<p class="hint">Could not load remote <code>songs.json</code> right now. You can still upload any audio file or paste a direct MP3 link above.</p>';
      console.warn('Catalog load error:', err);
    }
  }

  // Event bindings
  function bindEvents() {
    el.tabPhoto.addEventListener('click', () => setMode('photo'));
    el.tabVideo.addEventListener('click', () => setMode('video'));

    // Photo upload + drag & drop
    el.photoInput.addEventListener('change', (e) => {
      addPhotoFiles(e.target.files);
      e.target.value = '';
    });

    ['dragenter', 'dragover'].forEach((evt) => {
      el.photoDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.photoDropzone.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach((evt) => {
      el.photoDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.photoDropzone.classList.remove('dragover');
      });
    });

    el.photoDropzone.addEventListener('drop', (e) => {
      addPhotoFiles(e.dataTransfer.files);
    });

    el.photoList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const act = btn.dataset.act;
      if (act === 'del') {
        const removed = state.photos.splice(idx, 1)[0];
        if (removed) URL.revokeObjectURL(removed.url);
      } else if (act === 'up' && idx > 0) {
        [state.photos[idx - 1], state.photos[idx]] = [state.photos[idx], state.photos[idx - 1]];
      } else if (act === 'down' && idx < state.photos.length - 1) {
        [state.photos[idx + 1], state.photos[idx]] = [state.photos[idx], state.photos[idx + 1]];
      }
      renderPhotoList();
      renderCurrent();
    });

    // Lyrics inputs
    el.songTitle.addEventListener('input', renderCurrent);
    el.lyricsInput.addEventListener('input', () => {
      state.manualSyncTimes = null;
      el.syncProgress.textContent = 'Auto-distributed';
      renderStanzaChips();
      renderCurrent();
    });

    // Scope selector (Full vs Stanza)
    document.querySelectorAll('.seg-btn[data-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.scope = btn.dataset.scope;
        document.querySelectorAll('.seg-btn[data-scope]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        el.stanzaPicker.classList.toggle('hidden', state.scope !== 'stanza');
        renderStanzaChips();
        renderCurrent();
      });
    });

    // Copy / Export TXT / Export PDF
    el.copyLyricsBtn.addEventListener('click', async () => {
      const text = getCleanLyricsRaw();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      const prev = el.copyLyricsBtn.textContent;
      el.copyLyricsBtn.textContent = 'Copied!';
      setTimeout(() => (el.copyLyricsBtn.textContent = prev), 1500);
    });

    el.downloadTxtBtn.addEventListener('click', () => {
      const blob = new Blob([getCleanLyricsRaw()], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${safeFileName(el.songTitle.value, 'Lyrics')}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });

    el.downloadPdfBtn.addEventListener('click', () => {
      if (!window.jspdf || !window.jspdf.jsPDF) {
        setStatus('PDF library is still loading. Please try again in a second.', true);
        return;
      }
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const title = (el.songTitle.value || 'Song Lyrics').trim();
      doc.setFontSize(16);
      doc.text(title, 20, 22);
      doc.setFontSize(11);
      const lines = doc.splitTextToSize(getCleanLyricsRaw(), 170);
      doc.text(lines, 20, 34);
      doc.save(`${safeFileName(title, 'Lyrics')}.pdf`);
    });

    // Audio inputs
    el.audioFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      loadAudioSource(url, true, file.name);
      setStatus('');
    });

    el.loadAudioUrlBtn.addEventListener('click', () => {
      const url = el.audioUrlInput.value.trim();
      if (!url) return;
      loadAudioSource(url, false, 'External audio URL');
      setStatus('');
    });

    // Tap to Sync
    el.startTapSyncBtn.addEventListener('click', startTapSync);
    el.tapLineBtn.addEventListener('click', stampNextLine);
    el.resetSyncBtn.addEventListener('click', () => {
      state.manualSyncTimes = null;
      state.tapSyncActive = false;
      el.tapLineBtn.classList.add('hidden');
      el.startTapSyncBtn.textContent = '▶ Tap-to-Sync Mode';
      el.syncProgress.textContent = 'Auto-distributed';
      el.tapNextPreview.textContent = '';
      renderCurrent();
    });

    window.addEventListener('keydown', (e) => {
      if (state.tapSyncActive && e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
        e.preventDefault();
        stampNextLine();
      }
    });

    // Style controls
    [el.aspectRatio, el.overlayTint, el.textColor, el.fontFamily, el.motionStyle, el.secondsPerPhoto].forEach(
      (ctrl) => ctrl.addEventListener('input', renderCurrent)
    );
    el.photoOpacity.addEventListener('input', () => {
      el.photoOpacityVal.textContent = `${el.photoOpacity.value}%`;
      renderCurrent();
    });
    el.fontScale.addEventListener('input', () => {
      el.fontScaleVal.textContent = `${el.fontScale.value}%`;
      renderCurrent();
    });

    // Video preview bar
    el.playPreviewBtn.addEventListener('click', startPreview);
    el.seekBar.addEventListener('input', () => {
      const total = getTotalDuration();
      const target = (Number(el.seekBar.value) / 100) * total;
      if (el.audioPlayer.src) {
        el.audioPlayer.currentTime = target;
      } else {
        state.virtualTime = target;
      }
      renderVideoFrame(target);
      updateTimeUI(target);
    });

    // Export buttons
    el.downloadPhotoBtn.addEventListener('click', downloadPhoto);
    el.exportVideoBtn.addEventListener('click', exportVideo);

    // Search catalog
    el.librarySearch.addEventListener('input', () => renderLibrary(el.librarySearch.value));
  }

  // Init
  el.songTitle.value = 'Sample Melody';
  el.lyricsInput.value = DEFAULT_LYRICS;
  bindEvents();
  renderStanzaChips();
  renderCurrent();
  fetchSongsCatalog();
})();
