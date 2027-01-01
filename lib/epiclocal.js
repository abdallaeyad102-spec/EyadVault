'use strict';

/**
 * Local Epic Games library discovery (no API key and no running launcher needed).
 *
 * The Epic Games Launcher caches everything needed to show a player's library:
 *  - cache/prod/account/<accountId>/library-cache.json: owned entitlements
 *    (namespace, catalog item id, app name, title, genre tags).
 *  - cache/prod/catalog-cache.json: titles, descriptions, developers, genres
 *    and key images for every catalog item.
 *  - cache/prod/account/<accountId>/playtime-cache.json: total playtime in seconds.
 *  - cache/prod/account/<accountId>/platform-availability-cache.json: availability.
 *  - images/<md5>.<ext>: locally cached cover art (DieselGameBoxTall key image).
 *  - images/heroes/<sha1(url)>.<ext>: locally cached hero art (DieselGameBox key image).
 *  - installations.jsonl: the new (EGLv2) launcher's installed-games log.
 *  - auth/auth.json: the signed-in account's display name.
 *
 * Only catalog entries typed as base games are returned; engines, software,
 * DLC/add-ons and plugins are skipped. Art is resolved to local cache files when
 * available, with the Epic CDN URL kept as a fallback.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const EXTRA_CATEGORIES = new Set(['addons', 'digitalextras', 'engines', 'plugins', 'assets']);
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', trade: '™', reg: '®', copy: '©',
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function decodeEpicText(input) {
  let s = String(input || '');
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '');
  s = s.replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
    try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
  });
  s = s.replace(/&#(\d+);/g, (_, dec) => {
    try { return String.fromCodePoint(Number(dec)); } catch { return ''; }
  });
  s = s.replace(/&([a-z][a-z0-9]+);/gi, (m, name) => (
    NAMED_ENTITIES[name.toLowerCase()] !== undefined ? NAMED_ENTITIES[name.toLowerCase()] : m
  ));
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return '';
    return u.href;
  } catch {
    return '';
  }
}

function sha1(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex');
}

/** Returns { id, displayName } for the signed-in Epic account, when available. */
function readAuthAccount(root) {
  const auth = readJson(path.join(root, 'auth', 'auth.json'));
  if (!auth || typeof auth !== 'object') return { id: '', displayName: '' };
  const prod = auth.prod && typeof auth.prod === 'object' ? auth.prod : auth;
  const info = (prod && prod.account_info) || auth.account_info || {};
  const displayName = cleanText(info.display_name || '');
  const id = cleanText(info.account_id || info.accountId || info.account_id_string || '');
  return { id, displayName };
}

/** Map of lower-case file basename (no extension) -> absolute file path. */
function readImageIndex(dir) {
  const out = new Map();
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const ent of entries) {
    if (!ent.isFile() || !/\.(jpe?g|png|webp|avif)$/i.test(ent.name)) continue;
    out.set(ent.name.replace(/\.[^.]+$/, '').toLowerCase(), path.join(dir, ent.name));
  }
  return out;
}

function readPlaytime(file) {
  const out = new Map();
  const data = readJson(file);
  const items = data && Array.isArray(data.items) ? data.items : [];
  for (const it of items) {
    if (!it || !it.artifactId) continue;
    const sec = Number(it.totalTime) || 0;
    if (sec <= 0) continue;
    const key = String(it.artifactId);
    out.set(key, (out.get(key) || 0) + sec);
  }
  return out;
}

function readAvailability(file) {
  const out = new Map();
  const data = readJson(file);
  const statuses = data && data.statuses && typeof data.statuses === 'object' ? data.statuses : {};
  for (const [key, value] of Object.entries(statuses)) {
    if (value && typeof value === 'object' && value.status) out.set(key, String(value.status));
  }
  return out;
}

/** Reads every local Epic account cache that has a library-cache.json. */
function readAccountCaches(root) {
  const out = [];
  const accountRoot = path.join(root, 'cache', 'prod', 'account');
  let dirs = [];
  try {
    dirs = fs.readdirSync(accountRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return out;
  }
  for (const id of dirs) {
    const dir = path.join(accountRoot, id);
    const library = readJson(path.join(dir, 'library-cache.json'));
    if (!library || !Array.isArray(library.items)) continue;
    out.push({
      id,
      items: library.items,
      playtime: readPlaytime(path.join(dir, 'playtime-cache.json')),
      statuses: readAvailability(path.join(dir, 'platform-availability-cache.json')),
    });
  }
  return out;
}

function pickKeyImages(catalogItem) {
  const images = Array.isArray(catalogItem && catalogItem.keyImages) ? catalogItem.keyImages : [];
  const entries = [];
  for (const im of images) {
    if (!im || typeof im !== 'object') continue;
    const rawUrl = typeof im.url === 'string' ? im.url : '';
    const url = normalizeUrl(rawUrl);
    if (!url) continue;
    entries.push({
      type: String(im.type || ''),
      rawUrl,
      url,
      md5: String(im.md5 || '').toLowerCase(),
      area: (Number(im.width) || 0) * (Number(im.height) || 0),
    });
  }
  const pick = (...patterns) => {
    for (const re of patterns) {
      const hits = entries.filter((e) => re.test(e.type));
      if (hits.length) {
        hits.sort((a, b) => b.area - a.area);
        return hits[0];
      }
    }
    return null;
  };
  const cover = pick(/^dieselgameboxtall$/i, /dieselgameboxtall/i, /^offerimagewide$/i, /^featured$/i);
  const art = pick(/^dieselgamebox$/i, /dieselgamebox/i, /^offerimagewide$/i, /^featured$/i);
  const hero = art || cover;
  return { cover, hero, art: art || cover };
}

function epicArtFor(catalogItem, coverFiles, heroFiles) {
  const picks = pickKeyImages(catalogItem);
  const cover = picks.cover;
  const hero = picks.hero;
  const art = picks.art;
  const localArt = {};
  if (cover && cover.md5) {
    const file = coverFiles.get(cover.md5);
    if (file) localArt.cover = file;
  }
  if (hero) {
    const file = heroFiles.get(sha1(hero.rawUrl)) || (hero.md5 ? heroFiles.get(hero.md5) : '');
    if (file) {
      localArt.hero = file;
      localArt.art = file;
    }
  }
  return {
    coverCandidates: cover ? [cover.url] : [],
    heroCandidates: hero ? [hero.url] : [],
    artCandidates: art ? [art.url] : [],
    localArt: Object.keys(localArt).length ? localArt : null,
  };
}

function epicUri(namespace, catalogItemId, appName, action) {
  const ident = `${encodeURIComponent(namespace)}%3A${encodeURIComponent(catalogItemId)}%3A${encodeURIComponent(appName)}`;
  return `com.epicgames.launcher://apps/${ident}?action=${encodeURIComponent(action)}&silent=true`;
}

/** Best-effort default location of the Epic launcher data directory. */
function findEpicDataRoot(localAppData) {
  const base = localAppData || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  for (const name of ['com.epicgames.eglv2', 'EpicGamesLauncher']) {
    const candidate = path.join(base, name);
    try { if (fs.statSync(candidate).isDirectory()) return candidate; } catch { /* keep looking */ }
  }
  return '';
}

/**
 * Reads the owned Epic library from the launcher caches.
 * Returns { root, account, accounts, games, details }.
 * `games` includes every owned catalog game (installed or not); callers filter
 * out installed app names. `details` is keyed by lower-case app name for the
 * detail modal.
 */
function readLocalEpicLibrary(root) {
  const out = { root: root || '', account: null, accounts: [], games: [], details: {} };
  if (!root) return out;

  const catalog = readJson(path.join(root, 'cache', 'prod', 'catalog-cache.json'));
  const catalogItems = catalog && catalog.items && typeof catalog.items === 'object' ? catalog.items : {};
  const accounts = readAccountCaches(root);
  const auth = readAuthAccount(root);
  const coverFiles = readImageIndex(path.join(root, 'images'));
  const heroFiles = readImageIndex(path.join(root, 'images', 'heroes'));

  out.accounts = accounts.map((a, index) => ({
    id: a.id,
    count: a.items.length,
    active: index === 0,
    displayName: accounts.length === 1 ? auth.displayName : '',
  }));
  if (accounts.length) {
    out.account = { id: accounts[0].id, displayName: auth.displayName || '' };
  } else if (auth.displayName || auth.id) {
    out.account = { id: auth.id || '', displayName: auth.displayName || '' };
  }

  const playtimeByApp = new Map();
  const availabilityByKey = new Map();
  for (const acct of accounts) {
    for (const [k, v] of acct.playtime) playtimeByApp.set(k, (playtimeByApp.get(k) || 0) + v);
    for (const [k, v] of acct.statuses) availabilityByKey.set(k, v);
  }

  const seen = new Map();
  for (const acct of accounts) {
    for (const it of acct.items) {
      if (!it || typeof it !== 'object' || it.owned === false) continue;
      const app = it.appId || {};
      const appName = cleanText(app.appName || it.appName || '');
      const itemId = cleanText(app.itemId || it.itemId || '');
      if (!appName || !itemId) continue;

      const catEntry = catalogItems[itemId];
      const catItem = catEntry && (catEntry.item || catEntry);
      if (!catItem || typeof catItem !== 'object') continue;
      if (catItem.mainGameItem && catItem.mainGameItem.id) continue;

      const categories = (Array.isArray(catItem.categories) ? catItem.categories : [])
        .map((c) => String((c && c.path) || '').toLowerCase());
      if (!categories.includes('games')) continue;
      if (categories.some((c) => EXTRA_CATEGORIES.has(c))) continue;

      const title = cleanText(catItem.title || it.title || appName);
      if (!title) continue;
      const namespace = cleanText(app.namespaceId || it.namespaceId || catItem.namespace || '') || appName;

      const key = appName.toLowerCase();
      const statusKey = `${namespace}:${itemId}:${appName}`;
      const status = availabilityByKey.get(statusKey) || '';
      const available = !status || status === 'available';
      if (seen.has(key) && (seen.get(key).available || !available)) continue;

      const genres = [];
      for (const tag of Array.isArray(it.tags) ? it.tags : []) {
        if (!tag || !/^genre$/i.test(String(tag.groupName || ''))) continue;
        const name = cleanText(tag.name);
        if (name && !genres.includes(name)) genres.push(name);
      }
      const totalSec = playtimeByApp.get(appName) || 0;
      const playMinutes = totalSec > 0 ? Math.round(totalSec / 60) : 0;
      const description = decodeEpicText(catItem.description || catItem.longDescription || '');
      const developer = cleanText(catItem.developer || '');
      const art = epicArtFor(catItem, coverFiles, heroFiles);

      seen.set(key, {
        appName,
        namespace,
        catalogItemId: itemId,
        title,
        playtimeMinutes: playMinutes > 0 ? playMinutes : null,
        available,
        ...art,
        launchUrl: epicUri(namespace, itemId, appName, 'launch'),
        installUrl: epicUri(namespace, itemId, appName, 'install'),
        fallbackUrl: `com.epicgames.launcher://apps/${encodeURIComponent(appName)}?action=launch&silent=true`,
      });
      out.details[key] = {
        description,
        developers: developer ? [developer] : [],
        publishers: [],
        releaseDate: '',
        genres,
      };
    }
  }

  out.games = [...seen.values()].sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
  return out;
}

/**
 * Reads installations.jsonl written by the new Epic Games Launcher (EGLv2).
 * The file is an append-only log; the last line for each installationId wins.
 * Returns complete, non-deleted, Windows base-game installs.
 */
function readInstallations(root) {
  if (!root) return [];
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'installations.jsonl'), 'utf8'); } catch { return []; }
  const latest = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry !== 'object') continue;
    if (!entry.installationId && !entry.artifactId && !entry.appName) continue; // header line
    const key = entry.installationId || `${entry.namespace || ''}:${entry.itemId || ''}:${entry.artifactId || entry.appName || ''}`;
    latest.set(key, entry);
  }
  const out = [];
  for (const entry of latest.values()) {
    if (entry.deleted === true) continue;
    if (entry.complete === false) continue;
    if (entry.parentInstallationId) continue; // add-on / DLC
    if (entry.platform && !/windows/i.test(String(entry.platform))) continue;
    const appName = cleanText(entry.artifactId || entry.appName || '');
    const rawDir = String(entry.dir || entry.installLocation || '').trim().replace(/^"+|"+$/g, '');
    if (!appName || !rawDir) continue;
    let dir = rawDir;
    try { dir = path.win32.normalize(rawDir); } catch { /* keep raw */ }
    if (dir.length > 3) dir = dir.replace(/\\+$/, '');
    if (/^[a-z]:/.test(dir)) dir = dir[0].toUpperCase() + dir.slice(1);
    out.push({
      appName,
      namespace: cleanText(entry.namespace || ''),
      itemId: cleanText(entry.itemId || ''),
      dir,
      launchExecutable: cleanText(entry.launchExecutable || ''),
      sizeBytes: Number(entry.sizeBytes || entry.installSize) || 0,
    });
  }
  return out;
}

module.exports = {
  findEpicDataRoot,
  readLocalEpicLibrary,
  readInstallations,
  epicUri,
  _internal: { decodeEpicText, pickKeyImages, normalizeUrl },
};
