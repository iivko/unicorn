// editor.js — Character Editor for Unicorn Walk
(async function () {
  'use strict';

  const RAW_BASE = chrome.runtime.getURL('assets/raw');
  const FW = 80, FH = 64;
  const DISPLAY_SCALE = 5;
  const DISPLAY_W = FW * DISPLAY_SCALE;
  const DISPLAY_H = FH * DISPLAY_SCALE;

  // ── Load layer manifest ───────────────────────────────────────────
  const layerData = await fetch(`${RAW_BASE}/layers.json`).then(r => r.json());
  const ANIMS = layerData.animations;
  const LAYER_ORDER = layerData.layerOrder;
  const CATEGORIES = layerData.categories;

  // ── State ─────────────────────────────────────────────────────────
  const selectedLayers = {};  // { category: [filePaths] }
  const loadedSheets = {};    // { filePath: Image }
  let currentAnim = 'idle';
  let currentFrame = 0;
  let playing = true;
  let lastFrameTime = 0;
  let speedMultiplier = 1;
  let flipped = false;

  // ── Canvas ────────────────────────────────────────────────────────
  const canvas = document.getElementById('preview');
  canvas.width = DISPLAY_W;
  canvas.height = DISPLAY_H;
  const ctx = canvas.getContext('2d');

  // ── Image loading ─────────────────────────────────────────────────
  function loadImage(path) {
    if (loadedSheets[path]) return Promise.resolve(loadedSheets[path]);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { loadedSheets[path] = img; resolve(img); };
      img.onerror = reject;
      img.src = `${RAW_BASE}/${path}`;
    });
  }

  async function getActiveSheets() {
    const sheets = [];
    for (const cat of LAYER_ORDER) {
      const paths = selectedLayers[cat] || [];
      for (const p of paths) {
        if (loadedSheets[p]) sheets.push(loadedSheets[p]);
      }
    }
    return sheets;
  }

  // ── Compositing ───────────────────────────────────────────────────
  function compositeFrame(sheets, row, col) {
    const off = document.createElement('canvas');
    off.width = FW;
    off.height = FH;
    const offCtx = off.getContext('2d');
    for (const sheet of sheets) {
      const sx = col * FW, sy = row * FH;
      if (sx + FW > sheet.width || sy + FH > sheet.height) continue;
      offCtx.drawImage(sheet, sx, sy, FW, FH, 0, 0, FW, FH);
    }
    return off;
  }

  function renderFrame(sheets, row, col) {
    const frame = compositeFrame(sheets, row, col);
    ctx.clearRect(0, 0, DISPLAY_W, DISPLAY_H);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (flipped) {
      ctx.scale(-1, 1);
      ctx.drawImage(frame, -DISPLAY_W, 0, DISPLAY_W, DISPLAY_H);
    } else {
      ctx.drawImage(frame, 0, 0, DISPLAY_W, DISPLAY_H);
    }
    ctx.restore();
  }

  // ── Animation loop ────────────────────────────────────────────────
  async function tick(timestamp) {
    const anim = ANIMS[currentAnim];
    if (!anim) { requestAnimationFrame(tick); return; }

    const sheets = await getActiveSheets();
    if (sheets.length === 0) {
      ctx.clearRect(0, 0, DISPLAY_W, DISPLAY_H);
      requestAnimationFrame(tick);
      return;
    }

    if (playing) {
      const dur = anim.frameDuration / speedMultiplier;
      if (timestamp - lastFrameTime >= dur) {
        lastFrameTime = timestamp;
        currentFrame++;
        if (currentFrame >= anim.frames) {
          currentFrame = anim.loop ? 0 : anim.frames - 1;
        }
      }
    }

    renderFrame(sheets, anim.row, currentFrame);
    document.getElementById('frame-info').textContent =
      `Frame ${currentFrame + 1} / ${anim.frames}`;

    requestAnimationFrame(tick);
  }

  // ── Build layer controls ──────────────────────────────────────────
  const controlsEl = document.getElementById('layer-controls');

  function cleanName(filename) {
    let name = filename.split('/').pop().replace('.png', '');
    ['Female ', 'Character effects ', 'Opera '].forEach(p => {
      if (name.startsWith(p)) name = name.substring(p.length);
    });
    return name;
  }

  for (const cat of LAYER_ORDER) {
    const catDef = CATEGORIES[cat];
    if (!catDef) continue;
    const hasContent = catDef.files.length > 0 || catDef.subcategories;
    if (!hasContent) continue;

    const group = document.createElement('div');
    group.className = 'layer-group';

    const label = document.createElement('label');
    label.className = 'group-label';
    label.textContent = catDef.label;
    group.appendChild(label);

    if (catDef.type === 'multi') {
      const grid = document.createElement('div');
      grid.className = 'clothing-grid';

      if (catDef.subcategories) {
        // Render grouped by subcategory
        for (const [subName, subFiles] of Object.entries(catDef.subcategories)) {
          const subLabel = document.createElement('div');
          subLabel.className = 'clothing-subcat-label';
          subLabel.textContent = subName;
          grid.appendChild(subLabel);
          for (const file of subFiles) {
            const lbl = document.createElement('label');
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.dataset.cat = cat;
            cb.dataset.file = file;
            cb.addEventListener('change', () => onLayerChange(cat));
            lbl.appendChild(cb);
            lbl.appendChild(document.createTextNode(cleanName(file)));
            grid.appendChild(lbl);
          }
        }
      } else {
        for (const file of catDef.files) {
          const lbl = document.createElement('label');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.dataset.cat = cat;
          cb.dataset.file = file;
          cb.addEventListener('change', () => onLayerChange(cat));
          lbl.appendChild(cb);
          lbl.appendChild(document.createTextNode(cleanName(file)));
          grid.appendChild(lbl);
        }
      }

      group.appendChild(grid);
    } else {
      // Single select dropdown
      const sel = document.createElement('select');
      sel.dataset.cat = cat;
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = catDef.required ? '-- Select --' : '(none)';
      sel.appendChild(emptyOpt);

      for (const file of catDef.files) {
        const opt = document.createElement('option');
        opt.value = file;
        opt.textContent = cleanName(file);
        sel.appendChild(opt);
      }

      sel.addEventListener('change', () => onLayerChange(cat));
      group.appendChild(sel);
    }

    controlsEl.appendChild(group);
  }

  // ── Layer change handler ──────────────────────────────────────────
  async function onLayerChange(cat) {
    const catDef = CATEGORIES[cat];

    if (catDef.type === 'multi') {
      const checked = controlsEl.querySelectorAll(`input[data-cat="${cat}"]:checked`);
      selectedLayers[cat] = [...checked].map(cb => cb.dataset.file);
    } else {
      const sel = controlsEl.querySelector(`select[data-cat="${cat}"]`);
      selectedLayers[cat] = sel.value ? [sel.value] : [];
    }

    // Preload new images
    const paths = selectedLayers[cat] || [];
    await Promise.all(paths.map(p => loadImage(p)));
  }

  // ── Animation controls ────────────────────────────────────────────
  const animSelect = document.getElementById('anim-select');
  for (const [name, def] of Object.entries(ANIMS)) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = `${name} (${def.frames} frames)`;
    animSelect.appendChild(opt);
  }

  animSelect.addEventListener('change', () => {
    currentAnim = animSelect.value;
    currentFrame = 0;
    lastFrameTime = 0;
  });

  document.getElementById('anim-speed').addEventListener('input', (e) => {
    speedMultiplier = parseFloat(e.target.value);
  });

  document.getElementById('btn-play').addEventListener('click', () => {
    playing = !playing;
    document.getElementById('btn-play').textContent = playing ? 'Pause' : 'Play';
  });

  document.getElementById('btn-prev-frame').addEventListener('click', () => {
    playing = false;
    document.getElementById('btn-play').textContent = 'Play';
    const anim = ANIMS[currentAnim];
    currentFrame = (currentFrame - 1 + anim.frames) % anim.frames;
  });

  document.getElementById('btn-next-frame').addEventListener('click', () => {
    playing = false;
    document.getElementById('btn-play').textContent = 'Play';
    const anim = ANIMS[currentAnim];
    currentFrame = (currentFrame + 1) % anim.frames;
  });

  document.getElementById('flip-dir').addEventListener('change', (e) => {
    flipped = e.target.checked;
  });

  // ── Randomize / Reset ─────────────────────────────────────────────
  document.getElementById('btn-randomize').addEventListener('click', async () => {
    for (const cat of LAYER_ORDER) {
      const catDef = CATEGORIES[cat];
      if (!catDef) continue;
      const hasContent = catDef.files.length > 0 || catDef.subcategories;
      if (!hasContent) continue;

      if (catDef.type === 'multi') {
        const checkboxes = controlsEl.querySelectorAll(`input[data-cat="${cat}"]`);
        // Pick 1-3 random items
        const count = 1 + Math.floor(Math.random() * Math.min(3, checkboxes.length));
        const indices = new Set();
        while (indices.size < count) indices.add(Math.floor(Math.random() * checkboxes.length));
        checkboxes.forEach((cb, i) => { cb.checked = indices.has(i); });
      } else {
        const sel = controlsEl.querySelector(`select[data-cat="${cat}"]`);
        if (catDef.required || Math.random() < 0.6) {
          const idx = 1 + Math.floor(Math.random() * catDef.files.length);
          sel.selectedIndex = idx;
        } else {
          sel.selectedIndex = 0;
        }
      }
      await onLayerChange(cat);
    }
  });

  document.getElementById('btn-reset').addEventListener('click', async () => {
    for (const cat of LAYER_ORDER) {
      const catDef = CATEGORIES[cat];
      if (!catDef) continue;
      if (catDef.type === 'multi') {
        controlsEl.querySelectorAll(`input[data-cat="${cat}"]`).forEach(cb => { cb.checked = false; });
      } else {
        const sel = controlsEl.querySelector(`select[data-cat="${cat}"]`);
        if (sel) sel.selectedIndex = 0;
      }
      selectedLayers[cat] = [];
    }
  });

  // ── Save character ────────────────────────────────────────────────
  document.getElementById('btn-save').addEventListener('click', async () => {
    const name = document.getElementById('char-name').value.trim();
    if (!name) { showStatus('Please enter a character name', 'error'); return; }

    const sheets = await getActiveSheets();
    if (sheets.length === 0) { showStatus('Select at least one layer', 'error'); return; }

    showStatus('Saving...', 'success');

    const charId = `custom_${Date.now()}`;
    const frames = {};

    // Generate all animation frames
    for (const [animName, animDef] of Object.entries(ANIMS)) {
      for (let i = 0; i < animDef.frames; i++) {
        const frame = compositeFrame(sheets, animDef.row, i);
        // Scale up to display size
        const scaled = document.createElement('canvas');
        scaled.width = DISPLAY_W;
        scaled.height = DISPLAY_H;
        const sCtx = scaled.getContext('2d');
        sCtx.imageSmoothingEnabled = false;
        sCtx.drawImage(frame, 0, 0, DISPLAY_W, DISPLAY_H);
        frames[`${animName}_${i}`] = scaled.toDataURL('image/png');
      }
    }

    // Thumbnail from idle frame 0
    const thumbFrame = compositeFrame(sheets, 0, 0);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 64;
    thumbCanvas.height = 64;
    const tCtx = thumbCanvas.getContext('2d');
    tCtx.imageSmoothingEnabled = false;
    const ratio = Math.min(64 / FW, 64 / FH);
    const tw = FW * ratio, th = FH * ratio;
    tCtx.drawImage(thumbFrame, (64 - tw) / 2, (64 - th) / 2, tw, th);
    const thumbnail = thumbCanvas.toDataURL('image/png');

    // Build character definition
    const animMeta = {};
    for (const [animName, animDef] of Object.entries(ANIMS)) {
      animMeta[animName] = {
        frames: animDef.frames,
        frameDuration: animDef.frameDuration,
        loop: animDef.loop
      };
    }

    const definition = {
      id: charId,
      name: name,
      category: 'custom',
      tags: ['female', 'custom'],
      tier: 'free',
      thumbnail: 'thumbnail',
      display: {
        frameWidth: DISPLAY_W,
        frameHeight: DISPLAY_H,
        nativeWidth: FW,
        nativeHeight: FH,
        scale: DISPLAY_SCALE,
        groundOffset: 0,
        opacity: 1.0,
        shadow: true
      },
      animations: animMeta,
      physics: {
        baseSpeed: 1.5, runSpeed: 3.0,
        gravity: 0, jumpVelocity: -8, bounciness: 0,
        boundingBox: { x: 0.2, y: 0.1, w: 0.6, h: 0.9 }
      },
      behaviors: {
        primary: 'walk',
        secondaryMovement: 'run',
        runChance: 0.0,
        onEdge: 'idle',
        onEdgeDuration: [2000, 4000],
        afterEdge: 'turn',
        afterEdgeChain: { turn: 1.0 },
        randomActions: [],
        spawnWeight: 1.0,
        spawnDirection: 'random',
        spawnY: 'ground',
        lifetime: null,
        onDespawn: null,
        despawnDelay: 0
      },
      interactions: {
        clickable: true,
        onClick: 'idle',
        onDoubleClick: null,
        onHover: null,
        onMeet: {}
      },
      defaults: { enabled: true, speed: 1.0, size: 1.0, spawnRate: 'normal' }
    };

    // Store in chrome.storage.local
    try {
      const { custom_chars } = await chrome.storage.local.get('custom_chars');
      const chars = custom_chars || {};
      chars[charId] = { definition, frames, thumbnail };
      await chrome.storage.local.set({ custom_chars: chars });
      document.getElementById('char-name').value = '';
      showStatus(`Saved "${name}"! Enable in popup to see on pages.`, 'success');
      loadSavedCharacters();
    } catch (e) {
      showStatus(`Save failed: ${e.message}`, 'error');
    }
  });

  // ── Load & display saved characters ───────────────────────────────
  async function loadSavedCharacters() {
    const { custom_chars } = await chrome.storage.local.get('custom_chars');
    const list = document.getElementById('saved-list');
    list.innerHTML = '';

    if (!custom_chars || Object.keys(custom_chars).length === 0) return;

    for (const [id, data] of Object.entries(custom_chars)) {
      const card = document.createElement('div');
      card.className = 'saved-card';
      card.innerHTML = `
        <button class="btn-delete" data-id="${id}" title="Delete">&times;</button>
        <img src="${data.thumbnail}" alt="${data.definition.name}">
        <div class="name">${data.definition.name}</div>
      `;
      list.appendChild(card);
    }

    list.addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-delete');
      if (!btn) return;
      const id = btn.dataset.id;
      const { custom_chars } = await chrome.storage.local.get('custom_chars');
      if (custom_chars && custom_chars[id]) {
        delete custom_chars[id];
        await chrome.storage.local.set({ custom_chars });
        loadSavedCharacters();
        showStatus('Character deleted', 'success');
      }
    });
  }

  // ── Status messages ───────────────────────────────────────────────
  function showStatus(msg, type) {
    const bar = document.getElementById('status-bar');
    bar.textContent = msg;
    bar.className = type;
    if (type !== 'saving') {
      setTimeout(() => { bar.className = ''; }, 3000);
    }
  }

  // ── Init ──────────────────────────────────────────────────────────
  // Set default skin
  const skinSel = controlsEl.querySelector('select[data-cat="skin"]');
  if (skinSel && skinSel.options.length > 1) {
    skinSel.selectedIndex = 1;
    await onLayerChange('skin');
  }

  loadSavedCharacters();
  requestAnimationFrame(tick);
})();
