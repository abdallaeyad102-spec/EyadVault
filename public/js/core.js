/* EyadVault renderer — shared core helpers, state, toasts and image hydration. */
(function () {
  'use strict';

  const GV = (window.GV = window.GV || {});
  const API = window.eyadvault;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const svg = window.icon;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const enc = encodeURIComponent;
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const LAUNCHER_FALLBACK = {
    steam: { name: 'Steam', color: '#66c0f4' },
    epic: { name: 'Epic Games', color: '#f1f5f9' },
    gog: { name: 'GOG', color: '#b07cff' },
    ea: { name: 'EA app', color: '#ff7a3d' },
    ubisoft: { name: 'Ubisoft Connect', color: '#4d8dff' },
    battlenet: { name: 'Battle.net', color: '#3fa9ff' },
    riot: { name: 'Riot Games', color: '#ff4655' },
    xbox: { name: 'Xbox', color: '#4ade80' },
    rockstar: { name: 'Rockstar Games', color: '#fbbf24' },
    itch: { name: 'itch.io', color: '#fa5c5c' },
    other: { name: 'Other', color: '#f59e0b' },
    custom: { name: 'Custom', color: '#a3e635' },
  };

  const FILTER_LABELS = {
    all: 'All games',
    installed: 'Installed',
    favorites: 'Favorites',
    recent: 'Recently played',
    uninstalled: 'Not installed',
  };

  const NAV_ITEMS = [
    { id: 'all', label: 'All games', icon: 'library' },
    { id: 'installed', label: 'Installed', icon: 'drive' },
    { id: 'favorites', label: 'Favorites', icon: 'heart' },
    { id: 'recent', label: 'Recent', icon: 'clock' },
    { id: 'uninstalled', label: 'Not installed', icon: 'archive' },
  ];

  GV.$ = $;
  GV.$$ = $$;
  GV.svg = svg;
  GV.esc = esc;
  GV.enc = enc;
  GV.delay = delay;
  GV.LAUNCHER_FALLBACK = LAUNCHER_FALLBACK;
  GV.FILTER_LABELS = FILTER_LABELS;
  GV.NAV_ITEMS = NAV_ITEMS;

  GV.state = null;
  GV.scanning = false;
  GV.launchBusy = new Set();
  GV.errors = [];
  GV.raf = 0;
  GV.ui = {
    filter: 'all',
    search: '',
    sort: 'recent',
    view: 'grid',
    modal: null,
    detailId: null,
    details: {},
    detailLoading: {},
    renaming: false,
    renameValue: '',
    add: null,
  };

  /* ------------------------------------------------------------------ */
  /*  Error collection                                                   */
  /* ------------------------------------------------------------------ */

  window.addEventListener('error', (e) => {
    GV.errors.push(String((e && (e.message || e.error)) || 'error'));
  });
  window.addEventListener('unhandledrejection', (e) => {
    GV.errors.push('Unhandled rejection: ' + ((e.reason && e.reason.message) || e.reason));
  });
  const nativeConsoleError = console.error.bind(console);
  console.error = (...args) => {
    GV.errors.push(args.map((a) => (a && a.message) || String(a)).join(' '));
    nativeConsoleError(...args);
  };

  /* ------------------------------------------------------------------ */
  /*  Formatting helpers                                                 */
  /* ------------------------------------------------------------------ */

  function plural(n, one, many) {
    return n === 1 ? one : (many || one + 's');
  }
  GV.plural = plural;

  function fmtBytes(n) {
    const v = Number(n) || 0;
    if (v <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let x = v;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    if (i === 0) return `${Math.round(x)} B`;
    if (x >= 100) return `${Math.round(x)} ${units[i]}`;
    if (x >= 10) return `${x.toFixed(1)} ${units[i]}`;
    return `${x.toFixed(2)} ${units[i]}`;
  }
  GV.fmtBytes = fmtBytes;

  function fmtPlaytime(min) {
    const m = Number(min);
    if (!Number.isFinite(m) || m <= 0) return '';
    if (m < 60) return `${Math.round(m)}m`;
    const h = m / 60;
    if (h >= 100) return `${Math.round(h)}h`;
    return `${h.toFixed(1).replace(/\.0$/, '')}h`;
  }
  GV.fmtPlaytime = fmtPlaytime;

  function timeAgo(ts) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const diff = Date.now() - t;
    if (diff < 0) return 'just now';
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d ago`;
    const date = new Date(t);
    const now = new Date();
    const opts = { month: 'short', day: 'numeric' };
    if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return date.toLocaleDateString('en-US', opts);
  }
  GV.timeAgo = timeAgo;

  function initials(name) {
    const parts = String(name || '').trim().split(/[\s._-]+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  GV.initials = initials;

  function firstLetter(title) {
    const m = String(title || '').trim().match(/[A-Za-z0-9]/);
    return m ? m[0].toUpperCase() : '★';
  }
  GV.firstLetter = firstLetter;

  function baseName(p) {
    const parts = String(p || '').split(/[\\/]/);
    return parts.pop() || String(p || '');
  }
  GV.baseName = baseName;

  function prettifyName(filePath) {
    const parts = String(filePath || '').split(/[\\/]/);
    const file = parts.pop() || '';
    let base = file.replace(/\.(exe|bat|cmd|lnk|url)$/i, '');
    base = base.replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
    if (!base || /^(game|launcher|client|start|play|main|application|app|.*win64.*shipping|.*win32.*shipping)$/i.test(base)) {
      const parent = (parts.pop() || '').replace(/[-_]+/g, ' ').trim();
      if (parent) base = parent;
    }
    return base.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  GV.prettifyName = prettifyName;

  /* ------------------------------------------------------------------ */
  /*  Library selectors                                                  */
  /* ------------------------------------------------------------------ */

  function launchers() {
    return (GV.state && GV.state.library && GV.state.library.launchers) || [];
  }

  GV.launchers = launchers;

  function lcInfo(id) {
    const found = launchers().find((l) => l.id === id);
    const fb = LAUNCHER_FALLBACK[id] || { name: id || 'Other', color: '#f59e0b' };
    return { id, name: (found && found.name) || fb.name, color: (found && found.color) || fb.color };
  }
  GV.lcInfo = lcInfo;

  function allGames() {
    return (GV.state && GV.state.library && GV.state.library.games) || [];
  }
  GV.allGames = allGames;

  function visibleBase() {
    return allGames().filter((g) => !g.hidden);
  }
  GV.visibleBase = visibleBase;

  function applyFilter(list, filter) {
    switch (filter) {
      case 'installed': return list.filter((g) => g.installed);
      case 'favorites': return list.filter((g) => g.favorite);
      case 'recent': return list.filter((g) => Boolean(g.lastPlayed));
      case 'uninstalled': return list.filter((g) => !g.installed);
      default:
        if (typeof filter === 'string' && filter.startsWith('launcher:')) {
          const id = filter.slice('launcher:'.length);
          return list.filter((g) => g.launcher === id);
        }
        return list;
    }
  }
  GV.applyFilter = applyFilter;

  function sortList(list, sort) {
    const arr = list.slice();
    const byName = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
    switch (sort) {
      case 'name-asc': arr.sort(byName); break;
      case 'name-desc': arr.sort((a, b) => byName(b, a)); break;
      case 'size-desc': arr.sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0) || byName(a, b)); break;
      case 'size-asc': arr.sort((a, b) => (a.sizeBytes || 0) - (b.sizeBytes || 0) || byName(a, b)); break;
      case 'playtime-desc': arr.sort((a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0) || (b.lastPlayed || 0) - (a.lastPlayed || 0) || byName(a, b)); break;
      case 'recent':
      default:
        arr.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || byName(a, b));
    }
    return arr;
  }
  GV.sortList = sortList;

  function searchList(list, query) {
    const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return list;
    return list.filter((g) => {
      const hay = `${g.title} ${g.launcherName || ''} ${g.source || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  function filteredGames() {
    const ui = GV.ui;
    let list = applyFilter(visibleBase(), ui.filter);
    list = searchList(list, ui.search);
    return sortList(list, ui.sort);
  }
  GV.filteredGames = filteredGames;

  function pickHero() {
    const base = visibleBase();
    const byRecent = base.filter((g) => g.installed && g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
    if (byRecent.length) return byRecent[0];
    const favInstalled = base.filter((g) => g.installed && g.favorite);
    if (favInstalled.length) return favInstalled[0];
    const installed = base.filter((g) => g.installed).sort((a, b) => a.title.localeCompare(b.title));
    if (installed.length) return installed[0];
    return base[0] || null;
  }
  GV.pickHero = pickHero;

  function recentsList() {
    return visibleBase().filter((g) => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 12);
  }
  GV.recentsList = recentsList;

  function filterLabel(filter) {
    if (typeof filter === 'string' && filter.startsWith('launcher:')) {
      const id = filter.slice('launcher:'.length);
      return lcInfo(id).name;
    }
    return FILTER_LABELS[filter] || 'All games';
  }
  GV.filterLabel = filterLabel;

  function currentDetailGame() {
    const id = GV.ui.detailId;
    if (!id) return null;
    return allGames().find((g) => g.id === id) || null;
  }
  GV.currentDetailGame = currentDetailGame;

  /* ------------------------------------------------------------------ */
  /*  Toasts                                                             */
  /* ------------------------------------------------------------------ */

  function toast(kind, message, opts) {
    const wrap = $('#toasts');
    if (!wrap || !message) return;
    const k = kind === 'ok' || kind === 'err' ? kind : 'info';
    const el = document.createElement('div');
    el.className = `toast ${k}`;
    const ico = k === 'ok' ? 'check' : k === 'err' ? 'alert' : 'info';
    el.innerHTML = `<span class="toast-ico">${svg(ico)}</span><span class="toast-msg">${esc(message)}</span>`;
    wrap.appendChild(el);
    while (wrap.children.length > 4) wrap.firstElementChild.remove();
    const ttl = (opts && opts.ttl) || (k === 'err' ? 5600 : 3600);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 240);
    }, ttl);
  }
  GV.toast = toast;

  /* ------------------------------------------------------------------ */
  /*  Image loading through the gvcover:// protocol                      */
  /* ------------------------------------------------------------------ */

  function imgSrc(id, kind) {
    return `gvcover://game/${enc(id)}/${kind}`;
  }
  GV.imgSrc = imgSrc;

  function fallbackPosterHTML(game, lc) {
    const color = (lc || lcInfo(game.launcher)).color;
    const art = game.artCandidates && game.artCandidates.length
      ? `<img class="pf-art" data-img="art" data-id="${esc(game.id)}" data-lazy="1" alt="">`
      : '';
    return `<div class="pf" style="--lc:${color}">${art}`
      + '<div class="pf-top"><div class="pf-icon">'
      + `<img data-img="icon" data-id="${esc(game.id)}" data-lazy="1" alt="">`
      + `<span class="icon-fallback" hidden>${esc(firstLetter(game.title))}</span>`
      + '</div></div>'
      + '<div class="pf-bottom">'
      + `<div class="pf-kicker"><span class="dot"></span>${esc(lc.name)}</div>`
      + `<div class="pf-title">${esc(game.title)}</div>`
      + '</div></div>';
  }
  GV.fallbackPosterHTML = fallbackPosterHTML;

  function handleImgFail(img, kind) {
    img.classList.add('is-failed');
    if (kind === 'hero') {
      const host = img.closest('.hero, .detail-hero');
      if (host) {
        host.classList.add('no-art');
        hydrateImages(host, true);
      }
      return;
    }
    if (kind === 'cover') {
      const host = img.closest('.poster-card, .detail-cover, .list-row, .list-thumb');
      if (host) {
        host.classList.add('no-cover');
        hydrateImages(host, true);
      }
      return;
    }
    if (kind === 'icon') {
      img.hidden = true;
      const fb = img.parentElement && img.parentElement.querySelector('.icon-fallback');
      if (fb) fb.hidden = false;
    }
  }

  function hydrateImages(root, includeLazy) {
    $$('img[data-img]', root || document).forEach((img) => {
      if (img.dataset.hydrated) return;
      if (img.dataset.lazy && !includeLazy) return;
      img.dataset.hydrated = '1';
      const id = img.dataset.id;
      const kind = img.dataset.img;
      img.addEventListener('load', () => {
        img.classList.add('is-loaded');
        if (kind === 'icon') {
          const fb = img.parentElement && img.parentElement.querySelector('.icon-fallback');
          if (fb) fb.hidden = true;
        }
        if (kind === 'cover') {
          const card = img.closest('.poster-card');
          if (card) card.classList.add('has-cover');
        }
      }, { once: true });
      img.addEventListener('error', () => handleImgFail(img, kind), { once: true });
      try { img.src = imgSrc(id, kind); } catch (e) { handleImgFail(img, kind); }
    });
  }
  GV.hydrateImages = hydrateImages;

  function bindAvatars(root) {
    $$('img[data-avatar]', root || document).forEach((img) => {
      if (img.dataset.bound) return;
      img.dataset.bound = '1';
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = img.dataset.src;
    });
  }
  GV.bindAvatars = bindAvatars;

  /* ------------------------------------------------------------------ */
  /*  State updates                                                      */
  /* ------------------------------------------------------------------ */

  function setState(next) {
    if (!next || typeof next !== 'object') return;
    GV.state = next;
    scheduleRender();
  }
  GV.setState = setState;

  function scheduleRender() {
    if (GV.raf) return;
    GV.raf = requestAnimationFrame(() => {
      GV.raf = 0;
      if (GV.renderAll) GV.renderAll();
    });
  }
  GV.scheduleRender = scheduleRender;

  GV.API = API;
})();
