'use strict';

const {
  app, BrowserWindow, Menu, ipcMain, shell, dialog, protocol, net,
  safeStorage, session, nativeImage,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

const { scanAll, steamArt, LAUNCHER_META, STEAM_SKIP_APPIDS, STEAM_SKIP_RE } = require('./lib/scanner');
const meta = require('./lib/meta');
const epicfree = require('./lib/epicfree');
const epiclocal = require('./lib/epiclocal');
const installs = require('./lib/installs');

const libraryTools = require('./lib/library');
const play = require('./lib/play');
const APP_NAME = 'Riftline';
const WINDOWS_APP_ID = 'com.eyadvault.app';
const APP_VERSION = require('./package.json').version;
const SMOKE_SHOT = process.env.GV_SHOT || '';
const SMOKE_ACTION = process.env.GV_SMOKE_ACTION || '';
const SMOKE_MODE = Boolean(SMOKE_SHOT || SMOKE_ACTION);

app.setName(APP_NAME);
// Preserve the original profile and singleton lock across the display-name change.
const profile = SMOKE_MODE && process.env.GV_SMOKE_PROFILE
  ? path.resolve(process.env.GV_SMOKE_PROFILE)
  : path.join(app.getPath('appData'), 'EyadVault');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gvcover',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

// ---------------------------------------------------------------------------
// Paths + tiny helpers
// ---------------------------------------------------------------------------

let USER_DATA = '';
let IMG_DIR = '';
let ICON_DIR = '';
let META_CACHE_PATH = '';
let STORE_PATH = '';
let LIBRARY_CACHE_PATH = '';

function initPaths() {
  USER_DATA = app.getPath('userData');
  IMG_DIR = path.join(USER_DATA, 'img-cache');
  ICON_DIR = path.join(USER_DATA, 'icon-cache');
  META_CACHE_PATH = path.join(USER_DATA, 'meta-cache.json');
  STORE_PATH = path.join(USER_DATA, 'settings.json');
  LIBRARY_CACHE_PATH = path.join(USER_DATA, 'library-cache.json');
  fs.mkdirSync(IMG_DIR, { recursive: true });
  fs.mkdirSync(ICON_DIR, { recursive: true });
}

const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const isFileSync = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDirSync = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function cleanTitle(title) {
  return String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function splitArgs(str) {
  const out = [];
  const re = /[^\s"]+|"([^"]*)"/g;
  let m;
  while ((m = re.exec(String(str || '')))) out.push(m[1] !== undefined ? m[1] : m[0]);
  return out;
}

// ---------------------------------------------------------------------------
// Persistent store (settings, favourites, play history, custom games)
// ---------------------------------------------------------------------------

const DEFAULT_STORE = () => ({
  collections: libraryTools.defaults(),
  artwork: {},
  trackTime: true,
  autoAccent: true,
  discord: false,
  favorites: [],
  hidden: [],
  customGames: [],
  playHistory: {},
  steam: { steamId: '', apiKeyEnc: '', showUninstalled: true },
  steamProfiles: {},
  steamOwnedCache: null,
  lastSyncError: '',
  scanOnStartup: true,
  matchTitles: true,
  startWithWindows: false,
  preferredVersions: {},
  ratings: {},
  notes: {},
  installJobs: [],
  epicFree: {
    autoClaim: false,
    refreshTokenEnc: '',
    accountId: '',
    displayName: '',
    country: 'US',
    lastChecked: 0,
    lastStatus: '',
    lastError: '',
    claimed: {},
  },
});

let store = DEFAULT_STORE();

function loadStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    store = { ...DEFAULT_STORE(), ...raw };
    store.steam = { ...DEFAULT_STORE().steam, ...(raw.steam || {}) };
    if (!Array.isArray(store.collections)) store.collections = libraryTools.defaults();
    store.collections = store.collections.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.games));
    if (!store.artwork || typeof store.artwork !== 'object' || Array.isArray(store.artwork)) store.artwork = {};
    if (!Array.isArray(store.favorites)) store.favorites = [];
    if (!Array.isArray(store.hidden)) store.hidden = [];
    if (!Array.isArray(store.customGames)) store.customGames = [];
    if (!store.playHistory || typeof store.playHistory !== 'object') store.playHistory = {};
    if (!store.steamProfiles || typeof store.steamProfiles !== 'object') store.steamProfiles = {};
    if (!store.preferredVersions || typeof store.preferredVersions !== 'object' || Array.isArray(store.preferredVersions)) store.preferredVersions = {};
    if (!store.ratings || typeof store.ratings !== 'object' || Array.isArray(store.ratings)) store.ratings = {};
    if (!store.notes || typeof store.notes !== 'object' || Array.isArray(store.notes)) store.notes = {};
    if (!Array.isArray(store.installJobs)) store.installJobs = [];
    store.installJobs = store.installJobs
      .filter((j) => j && typeof j === 'object' && j.key && (j.gameId || j.key))
      .slice(0, 50)
      .map((j) => ({
        key: String(j.key),
        gameId: String(j.gameId || j.key),
        launcher: j.launcher ? String(j.launcher) : '',
        title: cleanTitle(j.title || ''),
        appId: j.appId != null ? Number(j.appId) || undefined : undefined,
        appName: j.appName ? String(j.appName) : undefined,
        namespace: j.namespace ? String(j.namespace) : undefined,
        itemId: j.itemId ? String(j.itemId) : undefined,
        startedAt: Number(j.startedAt) || Date.now(),
      }));
    store.epicFree = { ...DEFAULT_STORE().epicFree, ...(store.epicFree || {}) };
    if (!store.epicFree.claimed || typeof store.epicFree.claimed !== 'object' || Array.isArray(store.epicFree.claimed)) store.epicFree.claimed = {};
  } catch {
    store = DEFAULT_STORE();
  }
}

function saveStore() {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = STORE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
    return true;
  } catch (err) {
    console.warn('[store] save failed:', err && err.message);
    return false;
  }
}

function encryptSecret(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(plain).toString('base64');
    }
  } catch { /* fall through */ }
  throw new Error('Windows encryption is unavailable. No new credentials were stored.');
}

function decryptSecret(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('plain:')) return Buffer.from(stored.slice(6), 'base64').toString('utf8');
  } catch { /* ignore */ }
  return '';
}

function getSteamApiKey() {
  return decryptSecret(store.steam.apiKeyEnc).trim();
}

function sanitizeSettings() {
  return {
    collections: store.collections,
    artwork: store.artwork,
    autoAccent: store.autoAccent,
    trackTime: store.trackTime,
    discord: store.discord,
    favorites: store.favorites,
    hidden: store.hidden,
    customGames: store.customGames,
    playHistory: store.playHistory,
    scanOnStartup: store.scanOnStartup,
    matchTitles: store.matchTitles !== false,
    startWithWindows: store.startWithWindows,
    preferredVersions: store.preferredVersions || {},
    ratings: store.ratings || {},
    notes: store.notes || {},
    steam: {
      steamId: store.steam.steamId || '',
      hasApiKey: Boolean(getSteamApiKey()),
      showUninstalled: store.steam.showUninstalled !== false,
    },
    steamProfiles: store.steamProfiles,
  };
}

// ---------------------------------------------------------------------------
// Library state
// ---------------------------------------------------------------------------

let rawScan = null; // raw output from scanAll() + custom matching, kept so we can re-compose quickly
let library = null;
let gamesById = new Map();
const iconsById = new Map();
let scanPromise = null;
let syncPromise = null;
let mainWindow = null;
let lastScanAt = 0;
let pendingRefreshAt = 0;
let rescanTimer = null;

function effectiveSteamId() {
  if (store.steam.steamId) return store.steam.steamId;
  const steam = rawScan && rawScan.accounts && rawScan.accounts.steam;
  return (steam && steam.currentAccountId) || '';
}

function localSteamArt(appid) {
  const idx = rawScan && rawScan.localSteam && rawScan.localSteam.artIndex;
  return (idx && idx[appid]) || null;
}

function epicLocalDetails(appName) {
  const details = rawScan && rawScan.localEpic && rawScan.localEpic.details;
  if (!details || !appName) return null;
  return details[String(appName).toLowerCase()] || null;
}

function applyOwnedSteam(lib, cache) {
  const existing = new Map(lib.games.filter((g) => g.launcher === 'steam').map((g) => [g.steamAppId, g]));
  for (const og of cache.games || []) {
    const appid = Number(og.appid);
    if (!appid || !og.name || STEAM_SKIP_APPIDS.has(appid) || STEAM_SKIP_RE.test(og.name)) continue;
    const found = existing.get(appid);
    if (found) {
      found.owned = true;
      found.playtimeMinutes = og.playtime_forever || 0;
      found.playtimeTwoWeeks = og.playtime_2weeks || 0;
      continue;
    }
    const art = steamArt(appid);
    lib.games.push({
      id: `steam:${appid}`,
      title: og.name,
      launcher: 'steam',
      launcherName: 'Steam',
      installed: false,
      owned: true,
      steamAppId: appid,
      installDir: '',
      exe: null,
      launch: { type: 'steam', appId: appid, installOnly: true },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: og.playtime_forever || 0,
      playtimeTwoWeeks: og.playtime_2weeks || 0,
      canInstall: true,
      account: null,
      localArt: localSteamArt(appid),
      ...art,
    });
  }
}

/**
 * Adds the Steam games found in this PC's library cache that aren't installed.
 * Used when no Steam Web API key has been added, so owned-but-uninstalled games
 * still show up out of the box.
 */
function applyLocalSteam(lib, localSteam) {
  const existing = new Set(lib.games.filter((g) => g.launcher === 'steam').map((g) => g.steamAppId));
  for (const a of (localSteam && localSteam.apps) || []) {
    const appid = Number(a && a.appid);
    const name = cleanTitle(a && a.name);
    if (!appid || !name || existing.has(appid)) continue;
    if (STEAM_SKIP_APPIDS.has(appid) || STEAM_SKIP_RE.test(name)) continue;
    existing.add(appid);
    const art = steamArt(appid);
    lib.games.push({
      id: `steam:${appid}`,
      title: name,
      launcher: 'steam',
      launcherName: 'Steam',
      installed: false,
      owned: true,
      steamAppId: appid,
      installDir: '',
      exe: null,
      launch: { type: 'steam', appId: appid, installOnly: true },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: null,
      playtimeTwoWeeks: 0,
      canInstall: true,
      account: null,
      localArt: (a && a.art) || localSteamArt(appid),
      ...art,
    });
  }
}

/**
 * Adds the Epic games found in this PC's local Epic Launcher caches that aren't
 * installed, so owned-but-uninstalled Epic titles show up without an API key.
 */
function applyLocalEpic(lib, localEpic) {
  const existing = new Set(lib.games
    .filter((g) => g.launcher === 'epic')
    .map((g) => String(g.epicAppName || g.id.replace(/^epic:/i, '')).toLowerCase()));
  for (const a of (localEpic && localEpic.games) || []) {
    const appName = String((a && a.appName) || '').trim();
    const title = cleanTitle(a && a.title);
    if (!appName || !title) continue;
    const key = appName.toLowerCase();
    if (existing.has(key)) continue;
    existing.add(key);
    const ns = a.namespace || appName;
    const itemId = a.catalogItemId || appName;
    const idPart = `${encodeURIComponent(ns)}%3A${encodeURIComponent(itemId)}%3A${encodeURIComponent(appName)}`;
    const launchUrl = a.launchUrl || `com.epicgames.launcher://apps/${idPart}?action=launch&silent=true`;
    const installUrl = a.installUrl || `com.epicgames.launcher://apps/${idPart}?action=install&silent=true`;
    lib.games.push({
      id: `epic:${appName}`,
      title,
      launcher: 'epic',
      launcherName: 'Epic Games',
      installed: false,
      owned: true,
      steamAppId: null,
      epicAppName: appName,
      installDir: '',
      exe: null,
      launch: {
        type: 'epic',
        url: launchUrl,
        installUrl,
        fallbackUrl: a.fallbackUrl || `com.epicgames.launcher://apps/${encodeURIComponent(appName)}?action=launch&silent=true`,
        appName,
        namespace: ns,
        catalogItemId: itemId,
        installOnly: true,
      },
      installUrl,
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: a.playtimeMinutes || null,
      playtimeTwoWeeks: 0,
      canInstall: true,
      account: null,
      localArt: (a && a.localArt) || null,
      coverCandidates: (a && a.coverCandidates) || [],
      heroCandidates: (a && a.heroCandidates) || [],
      artCandidates: (a && a.artCandidates) || [],
    });
  }
}

function composeFromRaw(raw) {
  const lib = {
    scannedAt: raw.scannedAt,
    games: raw.games.map((g) => ({ ...g })),
    launchers: raw.launchers.map((l) => ({ ...l })),
    accounts: JSON.parse(JSON.stringify(raw.accounts || {})),
  };

  // Custom games added manually
  for (const c of store.customGames) {
    if (!c || !c.path) continue;
    const dir = path.win32.dirname(c.path);
    lib.games.push({
      id: c.id,
      title: c.title || path.win32.basename(c.path),
      launcher: 'custom',
      launcherName: 'Custom',
      source: 'Custom',
      custom: true,
      installed: isFileSync(c.path),
      owned: true,
      steamAppId: null,
      installDir: dir,
      exe: c.path,
      launch: { type: 'exe', exe: c.path, args: splitArgs(c.args || ''), cwd: dir },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: null,
      canInstall: false,
      coverCandidates: [],
      heroCandidates: [],
      artCandidates: [],
      customPath: c.path,
      addedAt: c.addedAt || 0,
    });
  }

  // Steam owned library cache
  const steamAccounts = (lib.accounts.steam && lib.accounts.steam.accounts) || [];
  const sid = effectiveSteamId();
  const owned = store.steamOwnedCache;
  const showUninstalled = store.steam.showUninstalled !== false;
  const apiOwnedValid = Boolean(owned && owned.steamId === sid && Array.isArray(owned.games) && owned.games.length);
  if (showUninstalled) {
    if (apiOwnedValid) applyOwnedSteam(lib, owned);
    else if (raw.localSteam && Array.isArray(raw.localSteam.apps)) applyLocalSteam(lib, raw.localSteam);
    if (raw.localEpic && Array.isArray(raw.localEpic.games)) applyLocalEpic(lib, raw.localEpic);
  }
  const localUninstalledCount = lib.games.filter((g) => g.launcher === 'steam' && !g.installed && g.localArt).length;
  const epicUninstalledCount = lib.games.filter((g) => g.launcher === 'epic' && !g.installed).length;
  lib.epicSync = {
    account: (lib.accounts.epic && lib.accounts.epic.account) || null,
    ownedCount: ((lib.accounts.epic && lib.accounts.epic.accounts) || []).reduce((sum, a) => sum + (Number(a.count) || 0), 0),
    localUninstalledCount: epicUninstalledCount,
  };

  // Favourites, hidden games, play history
  const fav = new Set(store.favorites);
  const hidden = new Set(store.hidden);
  for (const g of lib.games) {
    g.favorite = fav.has(g.id);
    g.hidden = hidden.has(g.id);
    const h = store.playHistory[g.id];
    if (h) {
      if (h.lastPlayed && (!g.lastPlayed || h.lastPlayed > g.lastPlayed)) g.lastPlayed = h.lastPlayed;
      g.launches = h.launches || 0;
      g.trackedMs = h.trackedMs || 0;
      g.playtimeMinutes = play.minutes(g, h);
      g.playSessions = Array.isArray(h.sessions) ? h.sessions.slice() : [];
    }
    if (g.iconFile === undefined && iconsById.has(g.id)) g.iconFile = iconsById.get(g.id);
  }

  // Steam profiles (avatars / current persona names)
  if (!lib.accounts.steam) lib.accounts.steam = { accounts: [], currentAccountId: '', root: '' };
  lib.accounts.steam.accounts = steamAccounts.map((a) => {
    const prof = store.steamProfiles[a.steamId] || {};
    return {
      ...a,
      personaName: prof.personaName || a.personaName,
      avatarUrl: prof.avatarUrl || '',
      active: a.steamId === sid,
    };
  });
  lib.accounts.steam.effectiveAccountId = sid;
  const activeProfile = lib.accounts.steam.accounts.find((a) => a.steamId === sid) || lib.accounts.steam.accounts[0] || null;

  const steamLauncher = lib.launchers.find((l) => l.id === 'steam');
  if (steamLauncher && activeProfile) {
    steamLauncher.account = activeProfile.personaName;
    steamLauncher.avatarUrl = activeProfile.avatarUrl || '';
  }
  const bnLauncher = lib.launchers.find((l) => l.id === 'battlenet');
  if (bnLauncher) bnLauncher.account = (lib.accounts.battlenet && lib.accounts.battlenet.account) || bnLauncher.account || '';

  // Art for non-Steam games matched to a Steam store app
  for (const g of lib.games) {
    if (g.steamAppId && g.launcher !== 'steam' && (!g.coverCandidates || !g.coverCandidates.length)) {
      const art = steamArt(g.steamAppId);
      g.coverCandidates = art.coverCandidates;
      g.heroCandidates = art.heroCandidates;
      g.artCandidates = art.artCandidates;
    }
  }

  lib.steamSync = {
    steamId: sid,
    currentAccountId: (lib.accounts.steam && lib.accounts.steam.currentAccountId) || '',
    hasApiKey: Boolean(getSteamApiKey()),
    lastSyncAt: apiOwnedValid ? owned.fetchedAt : 0,
    ownedCount: apiOwnedValid ? (owned.games || []).length : localUninstalledCount,
    ownedSource: apiOwnedValid ? 'api' : (localUninstalledCount ? 'local' : ''),
    localUninstalledCount,
    lastSyncError: store.lastSyncError || '',
    syncing: Boolean(syncPromise),
  };

  return lib;
}

/* -------------------------------------------------------------------------- */
/*  Epic free games (auto-claim)                                               */
/* -------------------------------------------------------------------------- */

const epicFreeRuntime = {
  busy: false,
  loaded: false,
  entries: [],
  upcoming: [],
  errors: [],
};

function sanitizeEpicFree() {
  const ef = store.epicFree || DEFAULT_STORE().epicFree;
  return {
    connected: Boolean(decryptSecret(ef.refreshTokenEnc)),
    accountName: ef.displayName || '',
    country: ef.country || 'US',
    autoClaim: ef.autoClaim !== false,
    lastChecked: ef.lastChecked || 0,
    lastStatus: ef.lastStatus || '',
    lastError: ef.lastError || '',
    claimed: ef.claimed || {},
    busy: epicFreeRuntime.busy,
    loaded: epicFreeRuntime.loaded,
    entries: epicFreeRuntime.entries,
    upcoming: epicFreeRuntime.upcoming,
    errors: epicFreeRuntime.errors,
  };
}

function saveEpicTokens(tokens) {
  const ef = store.epicFree;
  if (tokens && tokens.refreshToken) ef.refreshTokenEnc = encryptSecret(tokens.refreshToken);
  if (tokens && tokens.accountId) ef.accountId = tokens.accountId;
  if (tokens && tokens.displayName) ef.displayName = tokens.displayName;
  if (tokens && tokens.country) ef.country = tokens.country;
  saveStore();
  broadcastState();
}

function epicFreeClient() {
  const ef = store.epicFree || {};
  const refreshToken = decryptSecret(ef.refreshTokenEnc);
  if (!refreshToken) throw new Error('Connect Epic Games in Settings first.');
  return new epicfree.EpicClient({
    refreshToken,
    onTokens: async (tokens) => saveEpicTokens(tokens),
  });
}

function handleEpicFreeError(err) {
  const message = String((err && err.message) || err);
  store.epicFree.lastError = message;
  if (epicfree.isSessionExpired(err)) {
    store.epicFree.refreshTokenEnc = '';
    store.epicFree.accountId = '';
    store.epicFree.lastStatus = 'expired';
    epicFreeRuntime.entries = [];
    epicFreeRuntime.upcoming = [];
    epicFreeRuntime.errors = [];
    epicFreeRuntime.loaded = false;
  } else {
    store.epicFree.lastStatus = 'error';
  }
  saveStore();
  return message;
}

function epicFreeEntryUpdate(game, outcome) {
  const entry = epicFreeRuntime.entries.find((e) => e.game && e.game.id === game.id);
  if (!entry) return;
  if (outcome.state === 'claimed' || outcome.state === 'unconfirmed') entry.availability = { state: 'owned' };
  else if (outcome.state === 'not_free') entry.availability = { state: 'not_free', detail: outcome.detail || '' };
}

function recordEpicClaim(game, outcome) {
  store.epicFree.claimed[game.id] = {
    state: outcome.state,
    orderId: outcome.orderId || '',
    detail: outcome.detail || '',
    title: game.title,
    at: Date.now(),
  };
  epicFreeEntryUpdate(game, outcome);
  if (outcome.state === 'claimed' || outcome.state === 'unconfirmed') {
    store.epicFree.lastChecked = Date.now();
    runScan().catch(() => {});
  }
  saveStore();
}

async function epicFreeRefresh(auto) {
  if (epicFreeRuntime.busy) return { ok: false, error: 'Epic free games are already being checked.', state: getState() };
  if (!decryptSecret(store.epicFree.refreshTokenEnc)) return { ok: false, error: 'Connect Epic Games in Settings first.', state: getState() };
  epicFreeRuntime.busy = true;
  store.epicFree.lastError = '';
  broadcastState();
  try {
    const client = epicFreeClient();
    if (auto) {
      const result = await client.autoClaim({ pollAttempts: 8, pollIntervalMs: 2500 });
      epicFreeRuntime.entries = result.report.active;
      epicFreeRuntime.upcoming = result.report.upcoming;
      epicFreeRuntime.errors = result.report.errors;
      epicFreeRuntime.loaded = true;
      for (const claim of result.claims) recordEpicClaim(claim.game, claim.outcome);
      store.epicFree.lastChecked = Date.now();
      store.epicFree.lastStatus = 'ok';
      store.epicFree.lastError = '';
      saveStore();
      return { ok: true, state: getState(), claims: result.claims.length };
    }
    const report = await client.check();
    epicFreeRuntime.entries = report.active;
    epicFreeRuntime.upcoming = report.upcoming;
    epicFreeRuntime.errors = report.errors;
    epicFreeRuntime.loaded = true;
    store.epicFree.lastChecked = Date.now();
    store.epicFree.lastStatus = 'ok';
    store.epicFree.lastError = '';
    saveStore();
    return { ok: true, state: getState() };
  } catch (err) {
    return { ok: false, error: handleEpicFreeError(err), state: getState() };
  } finally {
    epicFreeRuntime.busy = false;
    saveStore();
    broadcastState();
  }
}

async function epicFreeConnect() {
  if (epicFreeRuntime.busy) return { ok: false, error: 'Epic free games are already busy.', state: getState() };
  epicFreeRuntime.busy = true;
  store.epicFree.lastError = '';
  broadcastState();
  try {
    const session = await epicfree.loginFromLauncher();
    saveEpicTokens(session);
    const client = epicFreeClient();
    const auto = store.epicFree.autoClaim !== false;
    if (auto) {
      const result = await client.autoClaim({ pollAttempts: 8, pollIntervalMs: 2500 });
      epicFreeRuntime.entries = result.report.active;
      epicFreeRuntime.upcoming = result.report.upcoming;
      epicFreeRuntime.errors = result.report.errors;
      epicFreeRuntime.loaded = true;
      for (const claim of result.claims) recordEpicClaim(claim.game, claim.outcome);
    } else {
      const report = await client.check();
      epicFreeRuntime.entries = report.active;
      epicFreeRuntime.upcoming = report.upcoming;
      epicFreeRuntime.errors = report.errors;
      epicFreeRuntime.loaded = true;
    }
    store.epicFree.lastChecked = Date.now();
    store.epicFree.lastStatus = 'ok';
    store.epicFree.lastError = '';
    saveStore();
    return { ok: true, state: getState() };
  } catch (err) {
    return { ok: false, error: handleEpicFreeError(err), state: getState() };
  } finally {
    epicFreeRuntime.busy = false;
    saveStore();
    broadcastState();
  }
}

function epicFreeDisconnect() {
  if (epicFreeRuntime.busy) return { ok: false, error: 'Epic free games are busy right now.', state: getState() };
  store.epicFree.refreshTokenEnc = '';
  store.epicFree.accountId = '';
  store.epicFree.lastError = '';
  store.epicFree.lastStatus = '';
  store.epicFree.lastChecked = 0;
  epicFreeRuntime.entries = [];
  epicFreeRuntime.upcoming = [];
  epicFreeRuntime.errors = [];
  epicFreeRuntime.loaded = false;
  saveStore();
  broadcastState();
  return { ok: true, state: getState() };
}

function epicFreeSetAuto(value) {
  store.epicFree.autoClaim = Boolean(value);
  saveStore();
  broadcastState();
  if (store.epicFree.autoClaim && decryptSecret(store.epicFree.refreshTokenEnc) && !epicFreeRuntime.busy) {
    epicFreeRefresh(true).catch(() => {});
  }
  return { ok: true, state: getState() };
}

async function epicFreeClaimOne(offerId) {
  if (epicFreeRuntime.busy) return { ok: false, error: 'Epic free games are already busy.', state: getState() };
  const entry = epicFreeRuntime.entries.find((e) => e.game && e.game.id === offerId && e.availability && e.availability.state === 'claimable');
  if (!entry) return { ok: false, error: 'That game is not available to claim right now.', state: getState() };
  epicFreeRuntime.busy = true;
  store.epicFree.lastError = '';
  broadcastState();
  try {
    const client = epicFreeClient();
    const outcome = await client.claim(entry.game, { pollAttempts: 8, pollIntervalMs: 2500 });
    recordEpicClaim(entry.game, outcome);
    if (outcome.state === 'failed' || outcome.state === 'rejected') store.epicFree.lastError = outcome.detail || '';
    return { ok: outcome.state !== 'failed', outcome, state: getState() };
  } catch (err) {
    return { ok: false, error: handleEpicFreeError(err), state: getState() };
  } finally {
    epicFreeRuntime.busy = false;
    store.epicFree.lastChecked = Date.now();
    saveStore();
    broadcastState();
  }
}

function epicFreeAutoRunIfDue() {
  if (SMOKE_MODE || epicFreeRuntime.busy) return;
  if (store.epicFree.autoClaim === false) return;
  if (!decryptSecret(store.epicFree.refreshTokenEnc)) return;
  const last = Number(store.epicFree.lastChecked) || 0;
  if (last && Date.now() - last < 6 * 3600 * 1000) return;
  epicFreeRefresh(true).catch(() => {});
}

function epicFreeStartupCheckIfIdle() {
  if (SMOKE_MODE || epicFreeRuntime.busy) return;
  if (!decryptSecret(store.epicFree.refreshTokenEnc)) return;
  if (store.epicFree.autoClaim !== false) { epicFreeAutoRunIfDue(); return; }
  const last = Number(store.epicFree.lastChecked) || 0;
  if (last && Date.now() - last < 6 * 3600 * 1000) return;
  epicFreeRefresh(false).catch(() => {});
}

function scheduleEpicFreeJobs() {
  if (SMOKE_MODE) return;
  const startup = setTimeout(() => epicFreeStartupCheckIfIdle(), 15000);
  if (startup.unref) startup.unref();
  const periodic = setInterval(() => {
    if (store.epicFree.autoClaim !== false) epicFreeAutoRunIfDue();
  }, 60 * 60 * 1000);
  if (periodic.unref) periodic.unref();
}

function epicFreeSmokeFixture() {
  const end = '2027-01-07T16:00:00.000Z';
  const start = '2027-01-08T16:00:00.000Z';
  const game = (id, title, seller, price) => ({
    id,
    namespace: `ns-${id}`,
    title,
    offerType: 'BASE_GAME',
    seller,
    slug: id,
    url: `https://store.epicgames.com/en-US/p/${id}`,
    image: null,
    wideImage: null,
    originalPrice: price,
    currency: 'USD',
    startDate: start,
    endDate: end,
  });
  return {
    connected: true,
    accountName: 'Fixture Player',
    country: 'US',
    autoClaim: true,
    lastChecked: Date.now() - 120000,
    lastStatus: 'ok',
    lastError: '',
    claimed: {},
    busy: false,
    loaded: true,
    entries: [
      { game: game('fixture-control', 'Control Ultimate Edition', 'Remedy Entertainment', 3999), availability: { state: 'claimable' }, catalogItemIds: [] },
      { game: game('fixture-death', "Death Stranding Director's Cut", '505 Games', 3999), availability: { state: 'owned' }, catalogItemIds: [] },
      { game: game('fixture-sniper', 'Sniper Elite 5', 'Rebellion', 3999), availability: { state: 'not_free', detail: 'Not free right now (19.99 USD instead of 39.99 USD)' }, catalogItemIds: [] },
    ],
    upcoming: [
      game('fixture-evil', 'The Evil Within 2', 'Bethesda Softworks', 1999),
      game('fixture-fallout', 'Fallout 76', 'Bethesda Softworks', 3999),
    ],
    errors: [],
  };
}

/* -------------------------------------------------------------------------- */
/*  Live install progress                                                      */
/* -------------------------------------------------------------------------- */

let installsTracker = null;
let installPollTimer = null;
const epicDirSizeReader = installs.createCachedDirSize({ ttlMs: 4000 });

function currentSteamRoot() {
  const steam = rawScan && rawScan.accounts && rawScan.accounts.steam;
  if (steam && steam.root) return steam.root;
  const launcher = rawScan && Array.isArray(rawScan.launchers)
    ? rawScan.launchers.find((l) => l && l.id === 'steam')
    : null;
  return (launcher && launcher.path) || '';
}

function currentEpicRoot() {
  const local = rawScan && rawScan.localEpic;
  if (local && local.root) return local.root;
  try {
    return epiclocal.findEpicDataRoot(process.env.LOCALAPPDATA || process.env.APPDATA || '');
  } catch {
    return '';
  }
}

function resolveInstallTitle(item, job) {
  const ids = [
    item && item.gameId, item && item.key,
    job && job.gameId, job && job.key,
  ].filter(Boolean);
  for (const id of ids) {
    const g = gamesById.get(id);
    if (g && g.title) return g.title;
  }
  if (item && item.title) return item.title;
  if (job && job.title) return job.title;
  const appName = String((item && item.appName) || (job && job.appName) || '').toLowerCase();
  if (appName) {
    const localGames = rawScan && rawScan.localEpic && Array.isArray(rawScan.localEpic.games)
      ? rawScan.localEpic.games
      : [];
    const hit = localGames.find((g) => String((g && g.appName) || '').toLowerCase() === appName);
    if (hit && hit.title) return hit.title;
  }
  return ids[0] ? String(ids[0]).replace(/^steam:/i, '').replace(/^epic:/i, '') : 'Unknown game';
}

function createInstallTracker() {
  return new installs.InstallTracker({
    scanSteam: () => {
      const root = currentSteamRoot();
      if (!root) return { active: [], installed: new Set() };
      return installs.scanSteamInstallState({
        steamRoot: root,
        skipAppIds: STEAM_SKIP_APPIDS,
        skipNameRe: STEAM_SKIP_RE,
      });
    },
    scanEpic: () => {
      const root = currentEpicRoot();
      if (!root) return { active: [], installed: new Set() };
      return installs.scanEpicInstallState({ root, dirSize: epicDirSizeReader });
    },
    getJobs: () => store.installJobs || [],
    setJobs: (jobs) => {
      store.installJobs = Array.isArray(jobs) ? jobs : [];
      saveStore();
    },
    isGameInstalled: (gameId) => {
      const g = gamesById.get(String(gameId || ''));
      return Boolean(g && g.installed);
    },
    resolveTitle: (item, job) => resolveInstallTitle(item, job),
  });
}

function pollInstallTracker() {
  if (!installsTracker) return null;
  let res = null;
  try {
    res = installsTracker.poll();
  } catch (err) {
    console.warn('[installs] poll failed:', err && err.message);
    return null;
  }
  if (res && res.completedNow && res.completedNow.length) {
    if (scanPromise) queueRefresh(1500);
    else runScan().catch(() => {});
  }
  if (res && res.changed) broadcastInstallsState();
  return res;
}

function startInstallPolling() {
  if (SMOKE_MODE) return;
  installsTracker = createInstallTracker();
  pollInstallTracker();
  installPollTimer = setInterval(() => {
    if (!installsTracker) return;
    pollInstallTracker();
  }, 2000);
  if (installPollTimer.unref) installPollTimer.unref();
}

function trackInstallJob(game) {
  if (SMOKE_MODE || !game || !game.id) return '';
  const launch = game.launch || {};
  let job = null;
  if (launch.type === 'steam' && (game.steamAppId || launch.appId)) {
    const appId = Number(game.steamAppId || launch.appId) || 0;
    if (!appId) return '';
    job = {
      key: `steam:${appId}`,
      gameId: String(game.id).startsWith('steam:') ? game.id : `steam:${appId}`,
      launcher: 'steam',
      title: game.title || '',
      appId,
      startedAt: Date.now(),
    };
  } else if (launch.type === 'epic') {
    const appName = String(launch.appName || game.epicAppName || String(game.id || '').replace(/^epic:/i, '') || '').trim();
    if (!appName) return '';
    job = {
      key: `epic:${appName}`,
      gameId: String(game.id).startsWith('epic:') ? game.id : `epic:${appName}`,
      launcher: 'epic',
      title: game.title || '',
      appName,
      namespace: launch.namespace || '',
      itemId: launch.catalogItemId || '',
      startedAt: Date.now(),
    };
  }
  if (!job) return '';
  if (!Array.isArray(store.installJobs)) store.installJobs = [];
  const idx = store.installJobs.findIndex((j) => j && j.key === job.key);
  if (idx >= 0) {
    store.installJobs[idx] = {
      ...store.installJobs[idx],
      ...job,
      startedAt: store.installJobs[idx].startedAt || job.startedAt,
    };
  } else {
    store.installJobs.push(job);
  }
  saveStore();
  pollInstallTracker();
  return job.key;
}

function activeInstallForGame(game) {
  if (!game) return null;
  const ids = new Set([game.id].filter(Boolean));
  if (Array.isArray(game.variants)) {
    for (const v of game.variants) if (v && v.id) ids.add(v.id);
  }
  const items = installsTracker ? installsTracker.getState().items : [];
  const live = items.find((it) => ids.has(it.gameId) || ids.has(it.key));
  if (live) return live;
  for (const job of store.installJobs || []) {
    if (job && ids.has(job.gameId)) return { ...job, status: 'waiting', tracked: true };
  }
  return null;
}

function dismissInstallJob(key) {
  const k = String(key || '');
  if (!k) return { ok: false, error: 'No installation selected.' };
  let removed = false;
  if (Array.isArray(store.installJobs)) {
    const before = store.installJobs.length;
    store.installJobs = store.installJobs.filter((j) => !(j && j.key === k));
    if (store.installJobs.length !== before) {
      removed = true;
      saveStore();
    }
  }
  if (installsTracker && installsTracker.dismiss(k)) removed = true;
  pollInstallTracker();
  broadcastState();
  return { ok: true, removed, state: getState() };
}

function findEpicLauncherExe() {
  const launcher = rawScan && Array.isArray(rawScan.launchers)
    ? rawScan.launchers.find((l) => l && l.id === 'epic')
    : null;
  const candidates = [];
  if (launcher && launcher.path) candidates.push(launcher.path);
  const local = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  if (local) candidates.push(path.join(local, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'));
  candidates.push(
    path.join(pf, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'),
    path.join(pf86, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe')
  );
  for (const p of candidates) {
    if (p && isFileSync(p)) return p;
  }
  return '';
}

async function openInstallLauncher(key) {
  const k = String(key || '');
  if (!k) return { ok: false, error: 'No installation selected.' };
  let launcher = '';
  const items = installsTracker ? installsTracker.getState().items : [];
  const item = items.find((it) => it && (it.key === k || it.gameId === k));
  if (item && item.launcher) launcher = item.launcher;
  if (!launcher) {
    const job = (store.installJobs || []).find((j) => j && j.key === k);
    if (job && job.launcher) launcher = job.launcher;
  }
  if (!launcher) launcher = /^steam:/i.test(k) ? 'steam' : /^epic:/i.test(k) ? 'epic' : '';
  try {
    if (launcher === 'steam') {
      await shell.openExternal('steam://open/downloads');
      return { ok: true, message: 'Opening downloads in Steam...' };
    }
    if (launcher === 'epic') {
      const exe = findEpicLauncherExe();
      if (exe) {
        await openExeOrFile(exe);
        return { ok: true, message: 'Opening Epic Games Launcher...' };
      }
      await shell.openExternal('com.epicgames.launcher://apps');
      return { ok: true, message: 'Opening Epic Games Launcher...' };
    }
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
  return { ok: false, error: 'No launcher is available for this installation.' };
}

function smokeInstallFixture() {
  const now = Date.now();
  const lib = library && Array.isArray(library.games) ? library.games : [];
  const idFor = (title, fallback) => {
    const hit = lib.find((g) => g && String(g.title || '').toLowerCase() === String(title).toLowerCase());
    return hit ? hit.id : fallback;
  };
  const deadlock = idFor('Deadlock', 'steam:1422450');
  const payday = idFor('PAYDAY 3', 'epic:00afc6ee6c3b4f78a72b4d4472fef355');
  const firstLight = idFor('007 First Light', 'steam:3768760');
  const inLib = (gameId) => lib.some((g) => g && g.id === gameId);
  const base = {
    updatedAt: now,
    completed: [],
    fixture: true,
  };
  return {
    ...base,
    items: [
      {
        key: deadlock,
        gameId: deadlock,
        launcher: 'steam',
        title: 'Deadlock',
        status: 'downloading',
        basis: 'download',
        doneBytes: 16800000000,
        totalBytes: 39409559495,
        progress: 0.4263,
        speedBps: 48234496,
        etaSeconds: 469,
        startedAt: now - 8 * 60000,
        tracked: true,
        detected: true,
        canDismiss: false,
        updatedAt: now,
        inLibrary: inLib(deadlock),
      },
      {
        key: payday,
        gameId: payday,
        launcher: 'epic',
        title: 'PAYDAY 3',
        status: 'paused',
        basis: 'epic-dir',
        doneBytes: 2185459696,
        totalBytes: 46149847275,
        progress: 0.04735,
        speedBps: 0,
        etaSeconds: null,
        startedAt: now - 15 * 60000,
        tracked: false,
        detected: true,
        canDismiss: false,
        updatedAt: now,
        inLibrary: inLib(payday),
      },
      {
        key: firstLight,
        gameId: firstLight,
        launcher: 'steam',
        title: '007 First Light',
        status: 'waiting',
        basis: 'waiting',
        doneBytes: null,
        totalBytes: 0,
        progress: null,
        speedBps: null,
        etaSeconds: null,
        startedAt: now - 22000,
        tracked: true,
        detected: false,
        canDismiss: true,
        updatedAt: now,
        inLibrary: inLib(firstLight),
      },
    ],
  };
}

function buildInstallsState() {
  if (SMOKE_MODE && process.env.GV_SMOKE_INSTALL_FIXTURE === '1') return smokeInstallFixture();
  const base = installsTracker ? installsTracker.getState() : { items: [], completed: [], updatedAt: 0 };
  const mapItem = (it) => {
    if (!it) return it;
    const title = it.title || resolveInstallTitle(it, null);
    const inLibrary = Boolean((it.gameId && gamesById.get(it.gameId)) || (it.key && gamesById.get(it.key)));
    return { ...it, title, inLibrary };
  };
  const completed = (base.completed || []).map((it) => mapItem({
    ...it,
    title: it.title || resolveInstallTitle(it, null),
  }));
  return {
    items: (base.items || []).map(mapItem),
    completed,
    updatedAt: base.updatedAt || 0,
  };
}

function getState() {
  const epicFree = sanitizeEpicFree();
  if (SMOKE_MODE && process.env.GV_SMOKE_EPIC_FREE_FIXTURE === '1') Object.assign(epicFree, epicFreeSmokeFixture());
  return {
    library,
    settings: sanitizeSettings(),
    epicFree,
    installs: buildInstallsState(),
    version: APP_VERSION,
    playing, discordStatus,
    appUpdate: updates?.status() || { phase: 'idle' },
    packaged: app.isPackaged,
  };
}

function broadcastState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try { mainWindow.webContents.send('gv:state', getState()); } catch { /* ignore */ }
}

function broadcastInstallsState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('gv:state', { installsOnly: true, installs: buildInstallsState() });
  } catch { /* ignore */ }
}

async function refreshAfterStoreChange() {
  if (!rawScan) { broadcastState(); return; }
  library = composeFromRaw(rawScan);
  gamesById = new Map(library.games.map((g) => [g.id, g]));
  broadcastState();
}

async function ensureIcons(games) {
  const jobs = [];
  for (const g of games) {
    if (g.launcher === 'steam' && !g.exe) continue;
    const exe = g.exe || (g.launcher === 'custom' ? g.customPath : '');
    if (!exe || !isFileSync(exe)) continue;
    if (/\.(bat|cmd|lnk|url)$/i.test(exe)) continue;
    const file = path.join(ICON_DIR, sha1(g.id + '|' + exe) + '.png');
    if (isFileSync(file)) { iconsById.set(g.id, file); continue; }
    jobs.push((async () => {
      try {
        const img = await app.getFileIcon(exe, { size: 'large' });
        if (img && !img.isEmpty()) {
          fs.writeFileSync(file, img.toPNG());
          iconsById.set(g.id, file);
        }
      } catch { /* ignore */ }
    })());
  }
  await Promise.all(jobs);
}

async function refreshSteamProfiles(raw) {
  const accounts = (raw && raw.accounts && raw.accounts.steam && raw.accounts.steam.accounts) || [];
  let changed = false;
  await Promise.all(accounts.map(async (a) => {
    const cached = store.steamProfiles[a.steamId];
    if (cached && cached.avatarUrl && Date.now() - (cached.fetchedAt || 0) < 7 * 864e5) return;
    try {
      const res = await meta.fetchWithTimeout(`https://steamcommunity.com/profiles/${a.steamId}/?xml=1`, {}, 8000);
      if (!res.ok) return;
      const xml = await res.text();
      const pick = (tag) => {
        const m = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`));
        return m ? m[1].trim() : '';
      };
      const avatar = pick('avatarFull') || pick('avatarMedium') || pick('avatarIcon');
      const persona = pick('steamID') || a.personaName;
      if (avatar) {
        store.steamProfiles[a.steamId] = { avatarUrl: avatar, personaName: persona, fetchedAt: Date.now() };
        changed = true;
      }
    } catch { /* offline is fine */ }
  }));
  if (changed) saveStore();
  return changed;
}

async function syncSteamOwned({ force = true } = {}) {
  const key = getSteamApiKey();
  const sid = effectiveSteamId();
  if (!key) return { ok: false, error: 'Add a Steam Web API key first.' };
  if (!sid) return { ok: false, error: 'No Steam account found.' };
  if (syncPromise) return syncPromise;

  const cache = store.steamOwnedCache;
  if (!force && cache && cache.steamId === sid && Date.now() - cache.fetchedAt < 5 * 60 * 1000) {
    return { ok: true, count: (cache.games || []).length, cached: true };
  }

  syncPromise = (async () => {
    try {
      const url = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/'
        + `?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(sid)}`
        + '&include_appinfo=true&include_played_free_games=true&format=json';
      const res = await meta.fetchWithTimeout(url, {}, 20000);
      if (!res.ok) {
        throw new Error(res.status === 403 ? 'Steam rejected the API key (403).' : `Steam API HTTP ${res.status}`);
      }
      const data = await res.json();
      const list = data && data.response && Array.isArray(data.response.games) ? data.response.games : [];
      if (!list.length) {
        throw new Error('Steam returned no games. Check the API key and make sure your profile game details are public.');
      }
      const games = list
        .filter((g) => g && g.appid && g.name)
        .map((g) => ({
          appid: Number(g.appid),
          name: String(g.name),
          playtime_forever: Number(g.playtime_forever) || 0,
          playtime_2weeks: Number(g.playtime_2weeks) || 0,
        }));
      store.steamOwnedCache = { steamId: sid, fetchedAt: Date.now(), games };
      store.lastSyncError = '';
      saveStore();
      syncPromise = null;
      await refreshAfterStoreChange();
      return { ok: true, count: games.length };
    } catch (err) {
      const message = String((err && err.message) || err);
      store.lastSyncError = message;
      saveStore();
      syncPromise = null;
      await refreshAfterStoreChange();
      return { ok: false, error: message };
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

function afterScanTasks(raw, { backgroundSync = true } = {}) {
  // Store search for cover art of non-Steam games
  if (store.matchTitles) {
    meta.enrichLibraryMeta(raw.games, META_CACHE_PATH, () => store.matchTitles && rawScan === raw)
      .then(async (changed) => {
        if (changed > 0 && rawScan === raw) await refreshAfterStoreChange();
      })
      .catch(() => {});
  }

  refreshSteamProfiles(raw)
    .then(async (changed) => {
      if (changed && rawScan === raw) await refreshAfterStoreChange();
    })
    .catch(() => {});

  if (backgroundSync && getSteamApiKey() && effectiveSteamId()) {
    const cache = store.steamOwnedCache;
    const sid = effectiveSteamId();
    const stale = !cache || cache.steamId !== sid || Date.now() - cache.fetchedAt > 15 * 60 * 1000;
    if (stale) syncSteamOwned({ force: false }).catch(() => {});
  }
}

async function runScan() {
  if (scanPromise) return scanPromise;
  scanPromise = (async () => {
    const raw = await scanAll();
    rawScan = raw;
    lastScanAt = Date.now();
    pendingRefreshAt = 0;
    if (rescanTimer) { clearTimeout(rescanTimer); rescanTimer = null; }
    try {
      fs.writeFileSync(LIBRARY_CACHE_PATH, JSON.stringify(raw), 'utf8');
    } catch { /* cache is best-effort */ }
    await ensureIcons(raw.games);
    library = composeFromRaw(raw);
    gamesById = new Map(library.games.map((g) => [g.id, g]));
    broadcastState();
    afterScanTasks(raw, { backgroundSync: true });
    return getState();
  })();
  try {
    return await scanPromise;
  } finally {
    scanPromise = null;
  }
}

// ---------------------------------------------------------------------------
// Cover / hero / icon protocol (gvcover://) with disk cache
// ---------------------------------------------------------------------------

const UA_IMG = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const inflightImg = new Map();
const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif',
};

function extForContentType(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('png')) return 'png';
  if (t.includes('webp')) return 'webp';
  if (t.includes('avif')) return 'avif';
  if (t.includes('gif')) return 'gif';
  return 'jpg';
}

function findCachedImage(key) {
  for (const ext of ['jpg', 'png', 'webp', 'avif', 'gif']) {
    const file = path.join(IMG_DIR, `${key}.${ext}`);
    if (isFileSync(file)) return { file, ext };
  }
  return null;
}

async function fetchImage(url) {
  if (!/^https:\/\//i.test(url)) return null;
  const key = sha1(url);
  const cached = findCachedImage(key);
  if (cached) return cached;
  if (inflightImg.has(key)) return inflightImg.get(key);
  const job = (async () => {
    try {
      const res = await net.fetch(url, {
        headers: { 'User-Agent': UA_IMG, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const type = res.headers.get('content-type') || '';
      if (!/^image\//i.test(type)) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 25 * 1024 * 1024) return null;
      const ext = extForContentType(type);
      fs.mkdirSync(IMG_DIR, { recursive: true });
      fs.writeFileSync(path.join(IMG_DIR, `${key}.${ext}`), buf);
      return { key, ext, buf };
    } catch {
      return null;
    } finally {
      inflightImg.delete(key);
    }
  })();
  inflightImg.set(key, job);
  return job;
}

function imageResponse(image) {
  if (!image) return new Response('', { status: 404 });
  const mime = EXT_MIME[image.ext] || 'image/jpeg';
  const headers = { 'access-control-allow-origin': '*', 'content-type': mime, 'cache-control': 'public, max-age=31536000, immutable' };
  if (image.buf) return new Response(image.buf, { status: 200, headers });
  try {
    return new Response(fs.readFileSync(image.file), { status: 200, headers });
  } catch {
    return new Response('', { status: 404 });
  }
}

function decodeGameId(encoded) {
  try { return decodeURIComponent(encoded); } catch { return encoded; }
}

function registerCoverProtocol() {
  protocol.handle('gvcover', async (request) => {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/').filter(Boolean);
      if (!parts.length) return new Response('', { status: 404 });
      const id = decodeGameId(parts[0]);
      const kind = parts[1] || 'cover';
      const game = gamesById.get(id);
      if (!game) return new Response('', { status: 404 });

      if (kind === 'hero' || kind === 'cover') {
        const name = store.artwork[libraryTools.gameKey(game)]?.[kind];
        if (libraryTools.isArtFile(name)) {
          const input = await fs.promises.readFile(path.join(USER_DATA, 'artwork', name)).catch(() => null);
          if (input) return new Response(input, { headers: {
            'content-type': 'image/png', 'cache-control': 'no-store', 'access-control-allow-origin': '*',
          } });
        }
      }

      if (kind === 'icon') {
        const iconFile = game.iconFile || iconsById.get(id);
        if (iconFile && isFileSync(iconFile)) {
          return new Response(fs.readFileSync(iconFile), {
            status: 200,
            headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
          });
        }
        return new Response('', { status: 404 });
      }

      let candidates = [];
      if (kind === 'cover') candidates = game.coverCandidates || [];
      else if (kind === 'hero') candidates = game.heroCandidates || [];
      else if (kind === 'art') candidates = game.artCandidates || [];
      else return new Response('', { status: 404 });

      // Steam keeps high-quality box art / hero art on disk for every game in
      // the local library. Prefer it: it works offline and covers brand-new
      // releases that have no legacy CDN artwork yet.
      const localFile = game.localArt && game.localArt[kind];
      if (localFile && isFileSync(localFile)) {
        try {
          const ext = path.extname(localFile).slice(1).toLowerCase();
          return new Response(fs.readFileSync(localFile), {
            status: 200,
            headers: {
              'access-control-allow-origin': '*',
              'content-type': EXT_MIME[ext] || 'image/jpeg',
              'cache-control': 'public, max-age=86400',
            },
          });
        } catch { /* fall back to remote art */ }
      }

      // Newer Steam releases (2025+) moved artwork to hashed store asset URLs that
      // appdetails exposes; use those for wide art / heroes (and as a fallback for art).
      // Try the local cache and existing hero URL before fetching store metadata.
      const tryImages = async (urls) => {
        for (const url of urls) {
          const image = await fetchImage(url);
          if (image) return imageResponse(image);
        }
        return null;
      };
      if (kind !== 'art') {
        const response = await tryImages(candidates);
        if (response) return response;
      }
      if ((kind === 'hero' || kind === 'art') && game.steamAppId) {
        const extra = await meta.extraArtCandidates(game.steamAppId, kind).catch(() => []);
        const response = await tryImages(extra);
        if (response) return response;
      }
      if (kind === 'art') {
        const response = await tryImages(candidates);
        if (response) return response;
      }
      return new Response('', { status: 404 });
    } catch {
      return new Response('', { status: 404 });
    }
  });
}

// ---------------------------------------------------------------------------
// Launching games
// ---------------------------------------------------------------------------

function spawnDetached(exe, args = [], cwd) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe, args, {
        cwd: cwd || path.win32.dirname(exe),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}

async function openExeOrFile(exe, args = [], cwd) {
  if (!exe) throw new Error('No executable is known for this game.');
  if (!isFileSync(exe)) throw new Error(`Executable not found: ${exe}`);
  if (/\.(lnk|url|bat|cmd)$/i.test(exe)) {
    const err = await shell.openPath(exe);
    if (err) throw new Error(err);
    return;
  }
  await spawnDetached(exe, args, cwd || path.win32.dirname(exe));
}

async function launchGame(id) {
  const game = gamesById.get(id);
  if (!game) return { ok: false, error: 'That game is no longer in your library.' };
  const launch = game.launch || {};
  let message = `Launching ${game.title}…`;
  try {
    if (launch.type === 'steam') {
      if (!game.installed) {
        const active = activeInstallForGame(game);
        if (active) {
          return { ok: true, installing: true, message: `${game.title} is already being installed. Progress is shown in Riftline.`, installKey: active.key || active.gameId };
        }
        await shell.openExternal(`steam://install/${launch.appId}`);
        const installKey = trackInstallJob(game);
        queueRefresh(9000);
        return { ok: true, message: `Starting the installation of ${game.title}… Progress will show in Riftline.`, installOnly: true, installKey };
      }
      await shell.openExternal(`steam://rungameid/${launch.appId}`);
      message = `Launching ${game.title}…`;
    } else if (launch.type === 'epic') {
      if (!game.installed) {
        const active = activeInstallForGame(game);
        if (active) {
          return { ok: true, installing: true, message: `${game.title} is already being installed. Progress is shown in Riftline.`, installKey: active.key || active.gameId };
        }
        const url = game.installUrl || launch.installUrl || launch.url;
        await shell.openExternal(url);
        const installKey = trackInstallJob(game);
        queueRefresh(9000);
        return { ok: true, message: `Starting the installation of ${game.title}… Progress will show in Riftline.`, installOnly: true, installKey };
      }
      try {
        await shell.openExternal(launch.url);
      } catch {
        if (!launch.exe) throw new Error('Could not open the Epic Games launcher.');
        await openExeOrFile(launch.exe);
      }
      message = `Launching ${game.title}…`;
    } else if (launch.type === 'appsfolder') {
      if (launch.appId) {
        await new Promise((resolve, reject) => {
          let child;
          try {
            child = spawn('explorer.exe', [`shell:AppsFolder\\${launch.appId}`], { detached: true, stdio: 'ignore' });
          } catch (err) { reject(err); return; }
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
      } else if (launch.exe) {
        await openExeOrFile(launch.exe);
      } else {
        throw new Error('No launch target was found for this game.');
      }
      message = `Launching ${game.title}…`;
    } else if (launch.type === 'battlenet') {
      try {
        await shell.openExternal(launch.url);
      } catch {
        await openExeOrFile(launch.exe);
      }
      message = `Launching ${game.title}…`;
    } else if (launch.type === 'uplay') {
      try {
        await shell.openExternal(launch.url);
      } catch {
        await openExeOrFile(launch.exe);
      }
      message = `Launching ${game.title}…`;
    } else if (launch.type === 'riot') {
      if (launch.clientExe && isFileSync(launch.clientExe)) {
        await spawnDetached(
          launch.clientExe,
          [`--launch-product=${launch.product}`, `--launch-patchline=${launch.patchline || 'live'}`],
          path.win32.dirname(launch.clientExe)
        );
      } else {
        await openExeOrFile(launch.exe);
      }
      message = `Launching ${game.title}…`;
    } else {
      await openExeOrFile(launch.exe || game.exe, launch.args || [], launch.cwd);
    }

    if (!tracker.active.has(id)) play.recordLaunch(store.playHistory, id, Date.now());
    saveStore();
    await refreshAfterStoreChange();
    return { ok: true, message };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function queueRefresh(delayMs = 8000) {
  // Steam installs/uninstalls run asynchronously in the background; refresh the
  // library soon after, and again when the user comes back to the Riftline window.
  pendingRefreshAt = Date.now();
  if (rescanTimer) clearTimeout(rescanTimer);
  rescanTimer = setTimeout(() => {
    rescanTimer = null;
    runScan().catch(() => {});
  }, delayMs);
  if (rescanTimer.unref) rescanTimer.unref();
}

async function installGame(id) {
  const game = gamesById.get(id);
  if (!game) return { ok: false, error: 'That game is no longer in your library.' };
  if (game.installed) return { ok: false, error: `${game.title} is already installed.` };
  const active = activeInstallForGame(game);
  if (active) {
    return { ok: true, installing: true, message: `${game.title} is already being installed. Progress is shown in Riftline.`, installKey: active.key || active.gameId };
  }
  try {
    if (game.launch && game.launch.type === 'steam' && (game.steamAppId || game.launch.appId)) {
      const appId = game.steamAppId || game.launch.appId;
      await shell.openExternal(`steam://install/${appId}`);
      const installKey = trackInstallJob(game);
      queueRefresh(9000);
      return { ok: true, message: `Opening Steam to install ${game.title}… Progress will show in Riftline.`, installOnly: true, installKey };
    }
    if (game.launch && game.launch.type === 'epic') {
      const url = game.installUrl || game.launch.installUrl || (game.launch.installOnly ? game.launch.url : '');
      if (url) {
        await shell.openExternal(url);
        const installKey = trackInstallJob(game);
        queueRefresh(9000);
        return { ok: true, message: `Starting the installation of ${game.title}… Progress will show in Riftline.`, installOnly: true, installKey };
      }
    }
    return { ok: false, error: 'This game can only be installed from its own launcher.' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

let uninstallEntriesCache = null;
let uninstallEntriesAt = 0;

/** Reads registered Windows uninstallers (HKLM/HKCU, 64- and 32-bit views). */
function queryUninstallEntries() {
  if (uninstallEntriesCache && Date.now() - uninstallEntriesAt < 5 * 60 * 1000) return Promise.resolve(uninstallEntriesCache);
  return new Promise((resolve) => {
    const script = [
      "$paths = @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
      "$rows = @(Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.UninstallString -and -not $_.SystemComponent } | Select-Object DisplayName, InstallLocation, UninstallString, QuietUninstallString)",
      "ConvertTo-Json -InputObject $rows -Compress -Depth 3",
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout) => {
      if (err) { resolve([]); return; }
      try {
        const parsed = JSON.parse(String(stdout || '').replace(/^\uFEFF/, '').trim() || '[]');
        const list = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
        uninstallEntriesCache = list.filter((e) => e && e.UninstallString);
        uninstallEntriesAt = Date.now();
        resolve(uninstallEntriesCache);
      } catch { resolve([]); }
    });
  });
}

function normWinPath(p) {
  return String(p || '').trim().replace(/\//g, '\\').replace(/^"+|"+$/g, '').replace(/\\+$/, '').toLowerCase();
}

function cmdFirstToken(cmd) {
  const m = String(cmd || '').trim().match(/^"([^"]+)"|^'([^']+)'|^(\S+)/);
  return m ? (m[1] || m[2] || m[3] || '') : '';
}

/** Finds a registered uninstaller that lives in the game's install folder (or matches its name). */
function matchUninstallEntry(entries, game) {
  const dir = normWinPath(game.installDir);
  const title = String(game.title || '').trim().toLowerCase();
  if (dir) {
    const byFolder = entries.find((e) => {
      const loc = normWinPath(e.InstallLocation);
      if (loc && loc === dir) return true;
      const exe = normWinPath(cmdFirstToken(e.UninstallString).replace(/"/g, ''));
      return Boolean(exe && /^[a-z]:\\/.test(exe) && (exe === dir || exe.startsWith(dir + '\\')));
    });
    if (byFolder) return byFolder;
  }
  if (title) {
    return entries.find((e) => String(e.DisplayName || '').trim().toLowerCase() === title) || null;
  }
  return null;
}

async function uninstallGame(id) {
  const game = gamesById.get(id);
  if (!game) return { ok: false, error: 'That game is no longer in your library.' };
  if (!game.installed) return { ok: false, error: `${game.title} is not installed.` };
  const launch = game.launch || {};
  try {
    if (game.launcher === 'steam' && game.steamAppId) {
      await shell.openExternal(`steam://uninstall/${game.steamAppId}`);
      queueRefresh(6000);
      return { ok: true, message: `Starting the uninstall of ${game.title}…`, pending: true };
    }
    if (launch.type === 'epic' && typeof launch.url === 'string' && launch.url.includes('com.epicgames.launcher://')) {
      const url = launch.url.replace(/([?&])action=launch/, '$1action=uninstall');
      if (url !== launch.url) {
        await shell.openExternal(url);
        queueRefresh(6000);
        return { ok: true, message: `Starting the uninstall of ${game.title}…`, pending: true };
      }
    }
    if (process.platform === 'win32' && !game.custom) {
      const entry = matchUninstallEntry(await queryUninstallEntries(), game);
      if (entry) {
        const parts = splitArgs(entry.UninstallString);
        if (parts.length) {
          let exe = parts[0];
          if (/^msiexec(\.exe)?$/i.test(exe)) {
            exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe');
          }
          await spawnDetached(exe, parts.slice(1), exe.includes('\\') ? path.win32.dirname(exe) : undefined);
          queueRefresh(6000);
          return { ok: true, message: `Starting the uninstall of ${game.title}…`, pending: true };
        }
      }
    }
    return {
      ok: false,
      error: `Riftline couldn't find an uninstaller for ${game.title}. Uninstall it from its launcher or from Windows Settings → Apps → Installed apps.`,
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function openGameFolder(id) {
  const game = gamesById.get(id);
  if (!game) return { ok: false, error: 'Game not found.' };
  try {
    if (game.installDir && isDirSync(game.installDir)) {
      const err = await shell.openPath(game.installDir);
      return err ? { ok: false, error: err } : { ok: true };
    }
    if (game.exe && isFileSync(game.exe)) {
      shell.showItemInFolder(game.exe);
      return { ok: true };
    }
    return { ok: false, error: 'This game is not installed, so there is no folder to open.' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// ---------------------------------------------------------------------------
// Custom games / favourite / hide
// ---------------------------------------------------------------------------

function prettifyExeName(filePath) {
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

async function addCustomGame({ path: exePath, title, args }) {
  const clean = path.win32.normalize(String(exePath || '').trim());
  if (!clean || !isFileSync(clean)) return { ok: false, error: 'That file could not be found.' };
  if (!/\.(exe|bat|cmd|lnk|url)$/i.test(clean)) return { ok: false, error: 'Pick an .exe (or a shortcut) to add.' };
  const id = 'custom:' + sha1(clean.toLowerCase()).slice(0, 10);
  const finalTitle = cleanTitle(title) || prettifyExeName(clean);
  const finalArgs = String(args || '').trim().slice(0, 300);
  const existing = store.customGames.find((c) => c.id === id);
  if (existing) {
    existing.title = finalTitle;
    existing.path = clean;
    existing.args = finalArgs;
  } else {
    store.customGames.push({ id, title: finalTitle, path: clean, args: finalArgs, addedAt: Date.now() });
  }
  // If the game had been hidden, un-hide it when it is explicitly added again.
  store.hidden = store.hidden.filter((x) => x !== id);
  saveStore();
  await refreshAfterStoreChange();
  return { ok: true, id, title: finalTitle, state: getState() };
}

async function removeCustomGame(id) {
  const before = store.customGames.length;
  store.customGames = store.customGames.filter((c) => c.id !== id);
  store.favorites = store.favorites.filter((x) => x !== id);
  store.hidden = store.hidden.filter((x) => x !== id);
  delete store.playHistory[id];
  if (store.customGames.length !== before) saveStore();
  await refreshAfterStoreChange();
  return { ok: true, state: getState() };
}

async function renameCustomGame(id, title) {
  const c = store.customGames.find((x) => x.id === id);
  const clean = cleanTitle(title);
  if (!c || !clean) return { ok: false, error: 'Enter a name for the game.' };
  c.title = clean;
  saveStore();
  await refreshAfterStoreChange();
  return { ok: true, state: getState() };
}

async function toggleFavorite(id) {
  const set = new Set(store.favorites);
  if (set.has(id)) set.delete(id); else set.add(id);
  store.favorites = [...set];
  saveStore();
  await refreshAfterStoreChange();
  return { ok: true, favorite: set.has(id), state: getState() };
}

async function toggleHidden(id) {
  const set = new Set(store.hidden);
  if (set.has(id)) set.delete(id); else set.add(id);
  store.hidden = [...set];
  if (set.has(id) && playing?.id === id) {
    playing = null;
    presence.close();
  }
  saveStore();
  await refreshAfterStoreChange();
  return { ok: true, hidden: set.has(id), state: getState() };
}

function setPreferredVersion(key, id) {
  const cleanKey = cleanTitle(String(key || '')).toLowerCase().slice(0, 200);
  const gameId = String(id || '').trim().slice(0, 240);
  if (!cleanKey || !gameId) return { ok: false, error: 'Choose a version to use.' };
  const next = { ...(store.preferredVersions || {}) };
  next[cleanKey] = gameId;
  store.preferredVersions = next;
  saveStore();
  broadcastState();
  return { ok: true, state: getState() };
}

async function setGroupIds(field, ids, value) {
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!cleanIds.length) return { ok: false, error: 'No games selected.' };
  const set = new Set(store[field] || []);
  if (value) for (const id of cleanIds) set.add(id);
  else for (const id of cleanIds) set.delete(id);
  store[field] = [...set];
  saveStore();
  await refreshAfterStoreChange();
  return { ok: true, value: Boolean(value), state: getState() };
}

async function setGroupMeta(key, patch = {}) {
  const k = String(key || '').trim().toLowerCase().slice(0, 240);
  if (!k) return { ok: false, error: 'No game selected.' };
  const prevNotes = store.notes;
  const prevRatings = store.ratings;
  store.notes = { ...prevNotes };
  store.ratings = { ...prevRatings };
  if ('rating' in patch) {
    const raw = Number(patch.rating);
    if (!Number.isFinite(raw) || raw <= 0) {
      delete store.ratings[k];
    } else {
      const rating = Math.max(0.5, Math.min(5, Math.round(raw * 2) / 2));
      store.ratings[k] = rating;
    }
  }
  if ('note' in patch) {
    const note = String(patch.note == null ? '' : patch.note)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .slice(0, 4000);
    if (note.trim()) store.notes[k] = note;
    else delete store.notes[k];
  }
  if (!saveStore()) {
    store.notes = prevNotes;
    store.ratings = prevRatings;
    return { ok: false, error: 'Could not save changes. Check your disk space and try again.' };
  }
  broadcastState();
  return { ok: true, state: getState() };
}

async function saveSettingsPatch(patch = {}) {
  let needsRefresh = false;
  let triggerSync = false;
  const previous = { ...store, steam: { ...store.steam } };

  if ('steamId' in patch) {
    const v = String(patch.steamId || '').trim();
    if (v === '' || /^\d{17}$/.test(v)) {
      if (store.steam.steamId !== v) {
        store.steam.steamId = v;
        store.lastSyncError = '';
        needsRefresh = true;
        triggerSync = true;
      }
    }
  }
  if ('steamApiKey' in patch) {
    const key = String(patch.steamApiKey || '').trim();
    if (key) {
      try { store.steam.apiKeyEnc = encryptSecret(key); }
      catch (err) { store = previous; return { ok: false, error: err.message }; }
      store.lastSyncError = '';
      triggerSync = true;
    }
  }
  if (patch.clearSteamKey) {
    store.steam.apiKeyEnc = '';
    store.steamOwnedCache = null;
    store.lastSyncError = '';
    needsRefresh = true;
  }
  if ('showUninstalled' in patch) {
    store.steam.showUninstalled = Boolean(patch.showUninstalled);
    needsRefresh = true;
  }
  for (const option of ['autoAccent', 'trackTime', 'discord']) {
    if (Object.hasOwn(patch, option)) store[option] = Boolean(patch[option]);
  }
  if (!store.trackTime) store.discord = false;
  if ('matchTitles' in patch) store.matchTitles = Boolean(patch.matchTitles);
  if ('scanOnStartup' in patch) store.scanOnStartup = Boolean(patch.scanOnStartup);
  if ('startWithWindows' in patch) {
    store.startWithWindows = Boolean(patch.startWithWindows);
  }
  if (!saveStore()) {
    store = previous;
    return { ok: false, error: 'Could not save settings. Check your disk space and try again.' };
  }
  if ('trackTime' in patch || 'discord' in patch) {
    if (!store.discord || !store.trackTime) presence.close();
    sampleGames();
  }
  if ('startWithWindows' in patch) applyAutoStart(store.startWithWindows);
  if (needsRefresh) await refreshAfterStoreChange(); else broadcastState();
  if (triggerSync && getSteamApiKey() && effectiveSteamId()) {
    syncSteamOwned({ force: true }).catch(() => {});
  }
  return { ok: true, state: getState() };
}

function applyAutoStart(enabled) {
  try {
    if (process.platform !== 'win32') return;
    if (app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: process.execPath, args: ['--autostart'] });
    } else {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: process.execPath, args: [app.getAppPath(), '--autostart'] });
    }
  } catch (err) {
    console.warn('[autostart] failed:', err && err.message);
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

let updates;
function startAppUpdates() {
  if (!app.isPackaged || SMOKE_MODE || process.platform !== 'win32') return;
  const installed = isFileSync(path.join(path.dirname(process.execPath), 'Uninstall Riftline.exe'));
  const { autoUpdater } = require('electron-updater');
  updates = require('./lib/updates').createUpdates(autoUpdater, installed, status => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('gv:update-status', status);
  });
  setTimeout(updates.check, 8000).unref();
  const periodic = setInterval(updates.check, 6 * 60 * 60 * 1000);
  periodic.unref();
  app.once('before-quit', () => clearInterval(periodic));
}

const tracker = play.createTracker();
let playing = null;
let discordStatus = 'idle';
const presence = require('./lib/presence').presence(status => {
  if (discordStatus === status) return;
  discordStatus = status;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('gv:presence', status);
});
let pendingSample = false;
let closing = false;

async function sampleGames() {
  if (SMOKE_MODE || closing || pendingSample || !library) return;
  pendingSample = true;
  try {
    const watch = store.trackTime && library.games.some(g => g.installed && !g.hidden);
    const paths = watch ? await play.runningPaths() : [];
    if (closing) return;
    const result = tracker.tick(library.games, store.trackTime ? paths : [], store.playHistory, Date.now());
    playing = result.current;
    presence.sync(store.discord && store.trackTime ? playing : null);
    if (result.changed) {
      saveStore();
      await refreshAfterStoreChange();
    }
  } catch {
    // Skip the unobserved interval and stop sharing until the next good sample.
    for (const session of tracker.active.values()) session.tick = null;
    presence.close();
  } finally { pendingSample = false; }
}

function startGameTracking() {
  if (SMOKE_MODE || process.platform !== 'win32') return;
  const timer = setInterval(sampleGames, 15000);
  timer.unref();
  setTimeout(sampleGames, 2500).unref();
  app.once('before-quit', () => {
    closing = true;
    clearInterval(timer);
    presence.close();
    if (tracker.active.size) {
      tracker.tick([], [], store.playHistory, Date.now());
      saveStore();
    }
  });
}

function persistLibraryField(field, next) {
  const previous = store[field];
  store[field] = next;
  if (!saveStore()) {
    store[field] = previous;
    throw new Error('Could not save to disk. Check your free space.');
  }
  broadcastState();
}

async function changeArtwork({ id, kind, reset }) {
  const game = gamesById.get(id);
  if (!game || !['cover', 'hero'].includes(kind)) throw new Error('Choose a game and artwork type.');
  const key = libraryTools.gameKey(game);
  const root = path.join(USER_DATA, 'artwork');
  let name;
  if (!reset) {
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: kind === 'cover' ? 'Choose a game cover' : 'Choose a background',
      properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (pick.canceled || !pick.filePaths.length) return { canceled: true };
    name = await libraryTools.saveArtwork(root, pick.filePaths[0], nativeImage);
  }
  const current = { ...store.artwork[key] };
  const old = current[kind];
  if (name) current[kind] = name;
  else delete current[kind];
  const next = { ...store.artwork, [key]: current };
  if (!Object.keys(current).length) delete next[key];
  persistLibraryField('artwork', next);
  if (libraryTools.isArtFile(old)) fs.promises.unlink(path.join(root, old)).catch(() => {});
  return { ok: true, state: getState() };
}

let storageJob;
function registerLibraryIpc() {
  ipcMain.handle('gv:artwork', async (_e, data) => {
    try { return await changeArtwork(data); }
    catch (err) { return { error: err.message }; }
  });
  ipcMain.handle('gv:collections', (_e, data = {}) => {
    try {
      const game = gamesById.get(data.gameId);
      const key = game ? libraryTools.gameKey(game) : '';
      const next = libraryTools.changeCollection(store.collections, { ...data, key });
      persistLibraryField('collections', next);
      return { ok: true, state: getState() };
    } catch (err) { return { error: err.message }; }
  });
  ipcMain.handle('gv:storage', async (_e, measure) => {
    if (!storageJob) {
      storageJob = libraryTools.storage(library?.games || [], measure === true).finally(() => { storageJob = null; });
    }
    return storageJob;
  });
}

function registerIpc() {
  registerLibraryIpc();
  ipcMain.handle('gv:check-updates', () => updates?.check() || { phase: 'development' });
  ipcMain.handle('gv:apply-update', async () => {
    if (updates?.status().phase === 'portable') {
      return shell.openExternal('https://github.com/abdallaeyad102-spec/EyadVault/releases/latest');
    }
    updates?.restart();
  });
  ipcMain.handle('gv:get-state', () => getState());

  ipcMain.handle('gv:scan', async (_e, opts = {}) => {
    const state = await runScan();
    if (opts && opts.forceSync && getSteamApiKey() && effectiveSteamId()) {
      const syncResult = await syncSteamOwned({ force: true });
      return { ...getState(), syncResult };
    }
    return state;
  });

  ipcMain.handle('gv:launch', async (_e, id) => launchGame(String(id || '')));
  ipcMain.handle('gv:install', async (_e, id) => installGame(String(id || '')));
  ipcMain.handle('gv:install-dismiss', async (_e, key) => dismissInstallJob(String(key || '')));
  ipcMain.handle('gv:install-open-launcher', async (_e, key) => openInstallLauncher(String(key || '')));
  ipcMain.handle('gv:uninstall', async (_e, id) => uninstallGame(String(id || '')));
  ipcMain.handle('gv:open-folder', async (_e, id) => openGameFolder(String(id || '')));

  ipcMain.handle('gv:pick-exe', async () => {
    if (!mainWindow) return { ok: false };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Add a game to Riftline',
      buttonLabel: 'Choose game',
      properties: ['openFile'],
      filters: [
        { name: 'Game launchers & shortcuts', extensions: ['exe', 'lnk', 'bat', 'cmd', 'url'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
    const picked = res.filePaths[0];
    return { ok: true, path: picked, suggestedTitle: prettifyExeName(picked) };
  });

  ipcMain.handle('gv:add-custom', async (_e, data) => addCustomGame(data || {}));
  ipcMain.handle('gv:remove-custom', async (_e, id) => removeCustomGame(String(id || '')));
  ipcMain.handle('gv:rename-custom', async (_e, data) => renameCustomGame(String((data || {}).id || ''), (data || {}).title));
  ipcMain.handle('gv:toggle-favorite', async (_e, id) => toggleFavorite(String(id || '')));
  ipcMain.handle('gv:toggle-hidden', async (_e, id) => toggleHidden(String(id || '')));
  ipcMain.handle('gv:set-preferred-version', async (_e, payload) => {
    const p = payload || {};
    return setPreferredVersion(p.key, p.id);
  });
  ipcMain.handle('gv:set-group-favorite', async (_e, payload) => {
    const p = payload || {};
    return setGroupIds('favorites', p.ids, Boolean(p.value));
  });
  ipcMain.handle('gv:set-group-hidden', async (_e, payload) => {
    const p = payload || {};
    return setGroupIds('hidden', p.ids, Boolean(p.value));
  });
  ipcMain.handle('gv:set-group-meta', async (_e, payload) => {
    const p = payload || {};
    return setGroupMeta(p.key, p.meta || {});
  });

  ipcMain.handle('gv:save-settings', async (_e, patch) => saveSettingsPatch(patch || {}));
  ipcMain.handle('gv:sync-steam', async () => {
    const syncResult = await syncSteamOwned({ force: true });
    return { ...syncResult, state: getState() };
  });
  ipcMain.handle('gv:epic-free-connect', async () => epicFreeConnect());
  ipcMain.handle('gv:epic-free-disconnect', async () => epicFreeDisconnect());
  ipcMain.handle('gv:epic-free-check', async () => epicFreeRefresh(false));
  ipcMain.handle('gv:epic-free-claim-all', async () => epicFreeRefresh(true));
  ipcMain.handle('gv:epic-free-claim', async (_e, id) => epicFreeClaimOne(String(id || '')));
  ipcMain.handle('gv:epic-free-set-auto', async (_e, value) => epicFreeSetAuto(Boolean(value)));

  ipcMain.handle('gv:game-details', async (_e, id) => {
    const game = gamesById.get(String(id || ''));
    if (!game) return { error: 'Game not found.' };
    if (game.launcher === 'epic') {
      return epicLocalDetails(game.epicAppName) || { description: '' };
    }
    if (!game.steamAppId) return { description: '' };
    try {
      const d = await meta.fetchSteamDetails(game.steamAppId);
      return d || { description: '' };
    } catch (err) {
      return { description: '', error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('gv:open-external', async (_e, url) => {
    try {
      const parsed = new URL(String(url || ''));
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false };
      await shell.openExternal(parsed.href);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.on('gv:smoke-ready', async (_e, payload) => {
    if (!SMOKE_MODE) return;
    const info = payload || {};
    if (info.errors && info.errors.length) {
      console.log('SMOKE_RENDERER_ERRORS', JSON.stringify(info.errors));
    } else {
      console.log('SMOKE_RENDERER_OK', JSON.stringify(info.info || {}));
    }
    if (SMOKE_SHOT) {
      try {
        await new Promise((r) => setTimeout(r, 700));
        const image = await mainWindow.webContents.capturePage();
        const out = path.resolve(SMOKE_SHOT);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, image.toPNG());
        console.log('SMOKE_SHOT_SAVED', out);
      } catch (err) {
        console.log('SMOKE_SHOT_FAILED', String((err && err.message) || err));
      }
    }
    setTimeout(() => app.quit(), 200);
  });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow() {
  const smokeQuery = SMOKE_MODE ? { smoke: SMOKE_ACTION || '1' } : undefined;
  // Windows Explorer cannot resolve an icon inside Electron's app.asar.
  const taskbarIcon = app.isPackaged
    ? path.join(process.resourcesPath, 'Riftline.ico')
    : path.join(__dirname, 'build', 'icon.ico');
  const icon = isFileSync(taskbarIcon) ? taskbarIcon : path.join(__dirname, 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#101113',
    title: APP_NAME,
    icon,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#101113', symbolColor: '#c5c6c8', height: 54 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      offscreen: SMOKE_MODE,
    },
  });

  if (process.platform === 'win32' && app.isPackaged) {
    mainWindow.setAppDetails({
      appId: WINDOWS_APP_ID,
      appIconPath: isFileSync(taskbarIcon) ? taskbarIcon : process.execPath,
      appIconIndex: 0,
      relaunchCommand: '"' + process.execPath + '"',
      relaunchDisplayName: APP_NAME,
    });
  }

  mainWindow.once('ready-to-show', () => {
    if (!SMOKE_MODE) mainWindow.show();
  });

  mainWindow.on('page-title-updated', (e) => e.preventDefault());

  // After an install/uninstall through Steam, refresh once the user returns to
  // Riftline (the launcher installs asynchronously while the user is away).
  mainWindow.on('focus', () => {
    if (SMOKE_MODE || !pendingRefreshAt || scanPromise) return;
    if (Date.now() - pendingRefreshAt < 2500) return;
    if (lastScanAt && Date.now() - lastScanAt < 4000) return;
    runScan().catch(() => {});
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href);
    } catch { /* ignore */ }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  if (smokeQuery) {
    mainWindow.loadFile(path.join(__dirname, 'public', 'index.html'), { query: smokeQuery });
  } else {
    mainWindow.loadFile(path.join(__dirname, 'public', 'index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    initPaths();
    loadStore();
    // Upgrade legacy values in place only when Windows can encrypt them.
    for (const [owner, field] of [[store.steam, 'apiKeyEnc'], [store.epicFree, 'refreshTokenEnc']]) {
      if (typeof owner[field] !== 'string' || !owner[field].startsWith('plain:')) continue;
      try {
        const value = decryptSecret(owner[field]);
        if (value) { owner[field] = encryptSecret(value); saveStore(); }
      } catch { /* Retain the old value and retry on next startup. */ }
    }
    registerCoverProtocol();
    registerIpc();

    // Show the last known library instantly; a fresh scan runs in the background.
    try {
      const cached = JSON.parse(fs.readFileSync(LIBRARY_CACHE_PATH, 'utf8'));
      if (cached && Array.isArray(cached.games) && Array.isArray(cached.launchers)) {
        rawScan = cached;
        ensureIcons(cached.games).then(() => {
          library = composeFromRaw(rawScan);
          gamesById = new Map(library.games.map((g) => [g.id, g]));
          broadcastState();
        }).catch(() => {});
        library = composeFromRaw(cached);
        gamesById = new Map(library.games.map((g) => [g.id, g]));
      }
    } catch { /* no cache yet */ }

    try {
      session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    } catch { /* ignore */ }

    if (!SMOKE_MODE && store.startWithWindows) applyAutoStart(true);

    startInstallPolling();
    startAppUpdates();
    startGameTracking();
    createWindow();
    scheduleEpicFreeJobs();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
