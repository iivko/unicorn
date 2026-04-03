// popup.js — Settings UI with character management, keyboard control, and fight mode
(async function () {
  const settings = await chrome.storage.sync.get(null);
  const global = settings.global || { enabled: true, spawnRate: 'normal', maxCharacters: 3 };

  // ── Global controls ────────────────────────────────────────────────
  const enabledEl = document.getElementById('enabled');
  enabledEl.checked = global.enabled;

  enabledEl.addEventListener('change', async () => {
    await chrome.storage.sync.set({ global: { enabled: enabledEl.checked } });
  });

  // ── Load characters ────────────────────────────────────────────────
  let allDefs = [];
  try {
    const manifest = await fetch(chrome.runtime.getURL('assets/characters/manifest.json')).then(r => r.json());
    for (const charId of manifest.characters) {
      const def = await fetch(chrome.runtime.getURL(`assets/characters/${charId}/character.json`)).then(r => r.json());
      allDefs.push(def);
    }
  } catch (e) {
    document.getElementById('character-list').innerHTML = '<p class="loading">No characters found.</p>';
    return;
  }

  // ── Build character list ───────────────────────────────────────────
  const categories = {};
  for (const def of allDefs) {
    const cat = def.category || 'other';
    if (!categories[cat]) categories[cat] = [];
    categories[cat].push(def);
  }

  const container = document.getElementById('character-list');
  container.innerHTML = '';
  const charSettings = settings.characters || {};

  // Load custom characters from storage
  const customThumbs = {};
  try {
    const { custom_chars } = await chrome.storage.local.get('custom_chars');
    if (custom_chars) {
      for (const [id, data] of Object.entries(custom_chars)) {
        allDefs.push(data.definition);
        customThumbs[id] = data.thumbnail;
      }
    }
  } catch (e) { /* no custom chars */ }

  // Rebuild categories with custom chars
  for (const def of allDefs) {
    const cat = def.category || 'other';
    if (!categories[cat]) categories[cat] = [];
    if (!categories[cat].find(d => d.id === def.id)) categories[cat].push(def);
  }

  const CATEGORY_LABELS = {
    free_girls: 'Free Girls',
    custom: 'My Characters'
  };

  const categoryToggles = settings.categoryToggles || {};

  for (const [category, chars] of Object.entries(categories)) {
    const section = document.createElement('div');
    section.className = 'char-category';

    const label = CATEGORY_LABELS[category] || category.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    const catDefault = category === 'free_girls';
    const catEnabled = categoryToggles[category] ?? catDefault;

    section.innerHTML = `
      <div class="cat-header">
        <h2>${label}</h2>
        <label class="toggle-switch">
          <input type="checkbox" data-cat="${category}" ${catEnabled ? 'checked' : ''}>
          <span class="toggle-slider"></span>
        </label>
      </div>
    `;

    const charContainer = document.createElement('div');
    charContainer.className = 'cat-chars';
    if (!catEnabled) charContainer.classList.add('cat-disabled');

    for (const def of chars) {
      const cs = { ...def.defaults, ...(charSettings[def.id] || {}) };
      const card = document.createElement('div');
      card.className = 'char-card';

      const thumbUrl = customThumbs[def.id] || chrome.runtime.getURL(`assets/characters/${def.id}/thumbnail.png`);
      const canControl = Object.keys(def.animations).length > 2;
      const animCount = Object.keys(def.animations).length;
      const animLabel = `${animCount} anim${animCount !== 1 ? 's' : ''}`;

      card.innerHTML = `
        <img class="thumb" src="${thumbUrl}" alt="${def.name}">
        <div class="char-info">
          <div class="char-header">
            <strong>${def.name}</strong>
            <span class="tier-badge">${animLabel}</span>
          </div>
          <div class="char-controls">
            <label>
              <input type="checkbox" data-id="${def.id}" data-field="enabled"
                     ${cs.enabled ? 'checked' : ''}>
              Enabled
            </label>
            <label>Speed <input type="range" data-id="${def.id}" data-field="speed" min="0.5" max="3" step="0.1" value="${cs.speed || 1}"></label>
            ${canControl ? `<button class="btn-control" data-id="${def.id}">Control</button>` : ''}
          </div>
        </div>
      `;
      charContainer.appendChild(card);
    }

    section.appendChild(charContainer);
    container.appendChild(section);
  }

  // Category toggle handler
  container.addEventListener('change', async (e) => {
    const toggle = e.target;
    if (!toggle.dataset.cat) return;

    const cat = toggle.dataset.cat;
    const enabled = toggle.checked;

    const charContainer = toggle.closest('.char-category').querySelector('.cat-chars');
    charContainer.classList.toggle('cat-disabled', !enabled);

    const current = await chrome.storage.sync.get('categoryToggles');
    const toggles = current.categoryToggles || {};
    toggles[cat] = enabled;
    await chrome.storage.sync.set({ categoryToggles: toggles });
  });

  // ── Per-character settings ─────────────────────────────────────────
  container.addEventListener('input', async (e) => {
    const input = e.target;
    const charId = input.dataset.id;
    const field = input.dataset.field;
    if (!charId || !field) return;

    const current = await chrome.storage.sync.get('characters');
    const chars = current.characters || {};
    if (!chars[charId]) chars[charId] = {};
    chars[charId][field] = input.type === 'checkbox' ? input.checked : parseFloat(input.value);
    await chrome.storage.sync.set({ characters: chars });
  });

  // ── Keyboard control buttons ───────────────────────────────────────
  let controlledId = null;

  container.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-control');
    if (!btn) return;

    const charId = btn.dataset.id;

    if (controlledId === charId) {
      sendToContent({ type: 'releaseControlled' });
      btn.textContent = 'Control';
      btn.classList.remove('active');
      controlledId = null;
    } else {
      if (controlledId) {
        const prevBtn = container.querySelector(`.btn-control.active`);
        if (prevBtn) { prevBtn.textContent = 'Control'; prevBtn.classList.remove('active'); }
        sendToContent({ type: 'releaseControlled' });
      }
      sendToContent({ type: 'spawnControlled', charId });
      btn.textContent = 'Release';
      btn.classList.add('active');
      controlledId = charId;
    }
  });

  // ── Editor button ───────────────────────────────────────────────────
  document.getElementById('btn-editor')?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') });
  });

  // ── Blocklist ──────────────────────────────────────────────────────
  const blocklistEl = document.getElementById('blocklist');
  const savedBlocklist = settings.blocklist || [];
  blocklistEl.value = savedBlocklist.join('\n');

  document.getElementById('btn-save-blocklist')?.addEventListener('click', async () => {
    const domains = blocklistEl.value.split('\n').map(d => d.trim().toLowerCase()).filter(Boolean);
    await chrome.storage.sync.set({ blocklist: domains });
    document.getElementById('btn-save-blocklist').textContent = 'Saved!';
    setTimeout(() => { document.getElementById('btn-save-blocklist').textContent = 'Save Blocklist'; }, 1500);
  });

  function sendToContent(payload) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, payload);
    });
  }
})();
