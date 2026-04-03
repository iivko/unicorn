// background.js — Service worker
// Always reset category toggles on load to ensure defaults
chrome.storage.sync.get('categoryToggles', (result) => {
  const existing = result.categoryToggles || {};
  // Only set defaults for keys that don't exist yet
  const defaults = {
    free_girls: true,
    custom: true
  };
  const merged = { ...defaults, ...existing };
  chrome.storage.sync.set({ categoryToggles: merged });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set({
    global: {
      enabled: true,
      spawnRate: 'normal',
      maxCharacters: 3
    },
    categoryToggles: {
      free_girls: true,
    custom: true
    }
  });
});
