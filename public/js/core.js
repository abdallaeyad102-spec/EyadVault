/* Riftline renderer - shared core helpers, state, toasts and image hydration. */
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
    view: 'focus',
    modal: null,
    detailId: null,
    focusKey: '',
    details: {},
    detailLoading: {},
    noteDrafts: Object.create(null),
    renaming: false,
    renameValue: '',
    add: null,
    palette: { query: '', index: 0 },
    shot: null,
    stats: null,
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
    if (m < 0.5) return '<1m';
    if (m < 60) return `${Math.round(m)}m`;
    const h = m / 60;
    if (h >= 100) return `${Math.round(h)}h`;
    return `${h.toFixed(1).replace(/\.0$/, '')}h`;
  }
  GV.fmtPlaytime = fmtPlaytime;

  function fmtTotalPlaytime(min) {
    const m = Math.round(Number(min) || 0);
    if (m <= 0) return '0h';
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const rest = m % 60;
    if (h >= 1000) return `${(h / 1000).toFixed(1).replace(/\.0$/, '')}k h`;
    return rest ? `${h}h ${rest}m` : `${h}h`;
  }
  GV.fmtTotalPlaytime = fmtTotalPlaytime;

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

  function fmtDateTime(ts) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const d = new Date(t);
    const now = new Date();
    const opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    const date = d.toLocaleDateString('en-US', opts);
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${date} at ${time}`;
  }
  GV.fmtDateTime = fmtDateTime;

  /* ------------------------------------------------------------------ */
  /*  Install progress helpers                                           */
  /* ------------------------------------------------------------------ */

  function installState() {
    const st = GV.state && GV.state.installs;
    return st && typeof st === 'object' ? st : { items: [], completed: [] };
  }
  GV.installState = installState;

  function installItems() {
    const st = installState();
    return Array.isArray(st.items) ? st.items : [];
  }
  GV.installItems = installItems;

  function installCompleted() {
    const st = installState();
    return Array.isArray(st.completed) ? st.completed : [];
  }
  GV.installCompleted = installCompleted;

  function installForGame(g) {
    if (!g) return null;
    const items = installItems();
    if (!items.length) return null;
    const chosenInstall = items.find(it => it && (it.gameId === g.id || it.key === g.id));
    if (chosenInstall || g.installed) return chosenInstall || null;
    const ids = new Set();
    if (g.id) ids.add(g.id);
    if (g.groupKey) ids.add(g.groupKey);
    if (Array.isArray(g.variants)) {
      for (const v of g.variants) if (v && v.id) ids.add(v.id);
    }
    if (!ids.size) return null;
    return items.find((it) => it && ((it.gameId && ids.has(it.gameId)) || (it.key && ids.has(it.key)))) || null;
  }
  GV.installForGame = installForGame;

  function installPercent(item) {
    if (!item) return null;
    if (item.progress == null) return null;
    const p = Number(item.progress);
    if (!Number.isFinite(p)) return null;
    return Math.max(0, Math.min(100, Math.round(p * 100)));
  }
  GV.installPercent = installPercent;

  const INSTALL_STATUS_LABELS = {
    waiting: 'Waiting for launcher',
    downloading: 'Downloading',
    paused: 'Paused',
    preparing: 'Preparing',
    verifying: 'Verifying files',
    finalizing: 'Finalizing',
    queued: 'Queued',
    installing: 'Installing',
    completed: 'Installed',
  };

  function installStatusLabel(item) {
    return INSTALL_STATUS_LABELS[(item && item.status) || ''] || 'Installing';
  }
  GV.installStatusLabel = installStatusLabel;

  function fmtEta(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || s <= 0) return '';
    if (s < 45) return 'less than a minute left';
    const mins = Math.round(s / 60);
    if (mins < 60) return `about ${mins} min left`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `about ${h} hr ${m} min left` : `about ${h} hr left`;
  }
  GV.fmtEta = fmtEta;

  function fmtSpeed(bps) {
    const v = Number(bps);
    if (!Number.isFinite(v) || v <= 0) return '';
    return `${fmtBytes(v)}/s`;
  }
  GV.fmtSpeed = fmtSpeed;

  function installEtaText(item) {
    if (!item) return '';
    if (item.status === 'waiting') return 'Waiting for launcher';
    if (item.status === 'paused') return 'Paused';
    if (item.status === 'preparing' || item.status === 'queued') return installStatusLabel(item);
    if (item.etaSeconds) return fmtEta(item.etaSeconds);
    if (item.status === 'downloading') {
      if (item.speedBps == null) return 'Estimating time left';
      if (Number(item.speedBps) <= 0) return 'Stalled';
    }
    if (item.status === 'finalizing' && item.speedBps == null) return 'Finalizing';
    return '';
  }
  GV.installEtaText = installEtaText;

  function installStatusSentence(item) {
    if (!item) return '';
    const pct = installPercent(item);
    switch (item.status) {
      case 'waiting':
        return 'Confirm the install in the launcher to start the download.';
      case 'paused':
        return pct != null ? `Download paused at ${pct}%. Resume it in the launcher.` : 'Download paused. Resume it in the launcher.';
      case 'verifying':
        return 'Checking game files before installation continues.';
      case 'preparing':
        return 'Getting the download ready...';
      case 'finalizing':
        return 'Writing and finalizing game files...';
      case 'queued':
        return 'Waiting its turn in the download queue.';
      case 'downloading':
        if (item.speedBps == null) return 'Measuring download speed...';
        if (Number(item.speedBps) <= 0) return 'Waiting for data from the launcher...';
        return '';
      default:
        return '';
    }
  }
  GV.installStatusSentence = installStatusSentence;

  function installMetricsText(item) {
    if (!item) return '';
    const bits = [];
    if (item.totalBytes > 0 && item.doneBytes != null) bits.push(`${fmtBytes(item.doneBytes) || '0 B'} of ${fmtBytes(item.totalBytes)}`);
    else if (item.totalBytes > 0) bits.push(fmtBytes(item.totalBytes));
    else if (item.doneBytes > 0) bits.push(fmtBytes(item.doneBytes));
    if (item.speedBps > 0) bits.push(fmtSpeed(item.speedBps));
    const eta = installEtaText(item);
    if (eta && item.status !== 'waiting') bits.push(eta);
    return bits.join(' \u00B7 ');
  }
  GV.installMetricsText = installMetricsText;

  function installSummary() {
    const items = installItems();
    if (!items.length) return null;
    // Weight each measurable transfer by size, including paused downloads.
    let doneBytes = 0;
    let totalBytes = 0;
    let measured = 0;
    const active = items.filter(it => it.status !== 'paused' && it.status !== 'waiting');
    for (const it of items) {
      const size = Number(it.totalBytes);
      if (!Number.isFinite(size) || size <= 0 || it.status === 'waiting') continue;
      const done = it.doneBytes == null ? (it.progress == null ? NaN : size * it.progress) : Number(it.doneBytes);
      if (!Number.isFinite(done)) continue;
      totalBytes += size;
      doneBytes += Math.min(size, Math.max(0, done));
      measured++;
    }
    const percent = totalBytes ? Math.round(100 * doneBytes / totalBytes)
      : items.length === 1 ? installPercent(items[0]) : null;
    const etaSeconds = active.length && active.every(it => Number.isFinite(it.etaSeconds) && it.etaSeconds > 0)
      ? Math.max(...active.map(it => it.etaSeconds)) : null;
    return {
      count: items.length,
      active: active.length,
      paused: items.filter((it) => it.status === 'paused').length,
      waiting: items.filter((it) => it.status === 'waiting').length,
      percent,
      etaSeconds,
      partial: measured > 0 && measured < items.length,
      doneBytes,
      totalBytes,
    };
  }
  GV.installSummary = installSummary;

  function todayLabel(ts) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const d = new Date(t);
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-US', opts);
  }
  GV.todayLabel = todayLabel;

  function initials(name) {
    const parts = String(name || '').trim().split(/[\s._-]+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  GV.initials = initials;

  function firstLetter(title) {
    const m = String(title || '').trim().match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '#';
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

  function installLabel() {
    return 'Install';
  }
  GV.installLabel = installLabel;

  function rawAllGames() {
    return (GV.state && GV.state.library && GV.state.library.games) || [];
  }
  GV.rawAllGames = rawAllGames;

  function titleKey(title) {
    return String(title || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2018\u2019`]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }
  GV.titleKey = titleKey;

  function settingsObj() {
    return (GV.state && GV.state.settings) || {};
  }

  function ratingKey(g) {
    return (g && (g.groupKey || titleKey(g.title))) || '';
  }

  function gameRating(g) {
    const ratings = settingsObj().ratings || {};
    const r = Number(ratings[ratingKey(g)]);
    return Number.isFinite(r) ? r : 0;
  }
  GV.gameRating = gameRating;

  function gameNote(g) {
    const notes = settingsObj().notes || {};
    return Object.hasOwn(notes, ratingKey(g)) ? String(notes[ratingKey(g)]) : '';
  }
  GV.gameNote = gameNote;
  GV.noteStatus = (g, value) => value !== gameNote(g) ? 'Unsaved changes' : value ? 'Saved' : 'No note yet';
  GV.saveLayout = () => {
    try { localStorage.setItem('riftline.layout', JSON.stringify({ view: GV.ui.view, sort: GV.ui.sort })); }
    catch { /* Layout preferences are optional. */ }
  };

  /**
   * Combines every copy of the same game (same normalized title across sources)
   * into one library entry. The chosen version is persisted per group in
   * settings.preferredVersions; by default an installed copy wins.
   */
  // Full state messages replace the snapshots. Progress ticks reuse them.
  let index;
  function mergedGames() {
    const raws = rawAllGames();
    const settings = settingsObj();
    if (index && index.raws === raws && index.settings === settings) return index.list;
    const prefs = settings.preferredVersions || {};
    const ratings = settings.ratings || {};
    const notes = settings.notes || {};
    const groups = new Map();
    for (const g of raws) {
      const k = titleKey(g.title) || `id:${g.id}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(g);
    }
    const out = [];
    for (const [key, all] of groups) {
      const visible = all.filter((v) => !v.hidden);
      const pool = visible.length ? visible : all;
      const variants = pool.slice().sort((a, b) => {
        if (Boolean(a.installed) !== Boolean(b.installed)) return a.installed ? -1 : 1;
        return 0;
      });
      const chosen = variants.find((v) => v.id === prefs[key])
        || variants.find((v) => v.installed)
        || variants[0];
      const sessions = [...new Set(all.flatMap((v) => (Array.isArray(v.playSessions) ? v.playSessions : [])))]
        .sort((a, b) => b - a);
      const launches = all.reduce((sum, v) => sum + (Number(v.launches) || 0), 0);
      out.push({
        ...chosen,
        groupKey: key,
        variants,
        versionCount: variants.length,
        favorite: all.some((v) => v.favorite),
        hidden: visible.length === 0,
        lastPlayed: Math.max(0, ...all.map(v => Number(v.lastPlayed) || 0), sessions[0] || 0) || null,
        playtimeMinutes: all.reduce((sum, v) => sum + (Number(v.playtimeMinutes) || 0), 0),
        trackedMs: all.reduce((total, v) => total + (Number(v.trackedMs) || 0), 0),
        playSessions: sessions,
        launches,
        rating: Number(ratings[key]) || 0,
        note: Object.hasOwn(notes, key) ? String(notes[key]) : '',
      });
    }
    const byId = new Map();
    const byKey = new Map();
    for (const game of out) {
      byKey.set(game.groupKey, game);
      for (const variant of game.variants) byId.set(variant.id, game);
    }
    index = { raws, settings, list: out, byId, byKey };
    return out;
  }

  function allGames() {
    return mergedGames().slice();
  }
  GV.allGames = allGames;

  function mergedGameForId(id) {
    if (!id) return null;
    mergedGames();
    return index.byId.get(id) || null;
  }
  GV.mergedGameForId = mergedGameForId;

  function mergedGameForKey(key) {
    if (!key) return null;
    mergedGames();
    return index.byKey.get(key) || null;
  }
  GV.mergedGameForKey = mergedGameForKey;

  function visibleBase() {
    return allGames().filter((g) => !g.hidden);
  }
  GV.visibleBase = visibleBase;

  function applyFilter(list, filter) {
    if (filter?.startsWith('collection:')) {
      const members = new Set(GV.collection(filter)?.games);
      return list.filter(g => members.has(g.groupKey));
    }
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
      case 'rating-desc': arr.sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0) || byName(a, b)); break;
      case 'recent':
      default:
        arr.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || byName(a, b));
    }
    return arr;
  }
  GV.sortList = sortList;

  function editDistance(a, b) {
    const s = String(a || '');
    const t = String(b || '');
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
    const prev = new Array(t.length + 1);
    const cur = new Array(t.length + 1);
    for (let j = 0; j <= t.length; j++) prev[j] = j;
    for (let i = 1; i <= s.length; i++) {
      cur[0] = i;
      for (let j = 1; j <= t.length; j++) {
        const cost = s[i - 1] === t[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= t.length; j++) prev[j] = cur[j];
    }
    return prev[t.length];
  }

  function tokenMatches(token, text) {
    if (!token) return true;
    if (text.includes(token)) return true;
    if (token.length < 4) return false;
    const words = text.split(' ');
    const maxDist = token.length >= 6 ? 2 : 1;
    for (const word of words) {
      if (Math.abs(word.length - token.length) > maxDist) continue;
      if (editDistance(word, token) <= maxDist) return true;
    }
    return false;
  }

  function searchList(list, query) {
    const tokens = titleKey(query).split(/\s+/).filter(Boolean);
    if (!tokens.length) return list;
    return list.filter((g) => {
      const hay = titleKey(g.title);
      return tokens.every((t) => tokenMatches(t, hay));
    });
  }
  GV.searchList = searchList;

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
    if (filter?.startsWith('collection:')) return GV.collection(filter)?.name || 'Collection';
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
    return mergedGameForId(id);
  }
  GV.currentDetailGame = currentDetailGame;

  /* ------------------------------------------------------------------ */
  /*  Details loader (shared by Focus workspace and detail modal)        */
  /* ------------------------------------------------------------------ */

  function ensureDetails(game) {
    if (!game || (!game.steamAppId && game.launcher !== 'epic')) return;
    const ui = GV.ui;
    if (ui.details[game.id] || ui.detailLoading[game.id]) return;
    ui.detailLoading[game.id] = true;
    API.getDetails(game.id).then((d) => {
      ui.details[game.id] = d || { description: '' };
    }).catch((err) => {
      ui.details[game.id] = { description: '', error: String((err && err.message) || err) };
    }).finally(() => {
      ui.detailLoading[game.id] = false;
      if (ui.modal === 'detail') {
        if (GV.updateDetailDynamic) GV.updateDetailDynamic();
      } else if (!ui.modal && ui.view === 'focus') {
        scheduleRender();
      }
    });
  }
  GV.ensureDetails = ensureDetails;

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
    const key = mergedGameForId(id)?.groupKey;
    const file = GV.state?.settings?.artwork?.[key]?.[kind];
    return `gvcover://game/${enc(id)}/${kind}` + (file ? '?v=' + enc(file) : '');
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
      + `<div class="pf-title">${esc(game.title)}</div>`
      + '</div></div>';
  }
  GV.fallbackPosterHTML = fallbackPosterHTML;

  function handleImgFail(img, kind) {
    img.classList.add('is-failed');
    if (kind === 'hero' && img.closest('.feature-art')) {
      img.dataset.img = 'art';
      img.classList.remove('is-failed');
      img.addEventListener('error', () => img.classList.add('is-failed'), { once: true });
      img.src = imgSrc(img.dataset.id, 'art');
      return;
    }
    if (kind === 'hero') {
      const host = img.closest('.hero, .detail-hero');
      if (host) {
        host.classList.add('no-art');
        hydrateImages(host, true);
      }
      return;
    }
    if (kind === 'cover') {
      const host = img.closest('.poster-card, .detail-cover, .list-row, .list-thumb, .focus-cover, .shelf-cover, .recent-card, .mini-thumb, .shot-card');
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
        GV.sampleAccent(img);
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
      if (kind === 'cover' || kind === 'hero') img.crossOrigin = 'anonymous';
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

  function notifyInstallCompletions(prev, next) {
    if (!prev || !next) return;
    const seen = new Set(
      (((prev.installs && prev.installs.completed) || [])).map((c) => `${c.key}:${c.completedAt}`)
    );
    const fresh = ((next.installs && next.installs.completed) || [])
      .filter((c) => c && !seen.has(`${c.key}:${c.completedAt}`));
    for (const c of fresh) {
      if (c.title) toast('ok', `${c.title} finished installing.`, { ttl: 5200 });
    }
  }

  function setState(next) {
    if (!next || typeof next !== 'object') return;
    const prev = GV.state;
    if (next.installsOnly) {
      if (!prev) return;
      const merged = {
        ...prev,
        installs: next.installs || { items: [], completed: [], updatedAt: 0 },
      };
      notifyInstallCompletions(prev, merged);
      GV.state = merged;
      if (GV.refreshInstallUI) GV.refreshInstallUI();
      else scheduleRender();
      return;
    }
    notifyInstallCompletions(prev, next);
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
