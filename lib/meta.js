'use strict';

/**
 * Online metadata helpers: Steam store search (for cover art of non-Steam games)
 * and Steam appdetails (descriptions). All results are cached on disk where it
 * makes sense so repeated scans stay offline-friendly.
 */

const fs = require('node:fs');
const path = require('node:path');
const { steamArt } = require('./scanner');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Titles that should never be fuzzy-matched to a Steam store page.
const SKIP_MATCH_RE = /^(minecraft|roblox|fivem|osu!|lunar client|fortnite|league of legends|valorant|legends of runeterra|minecraft \(lunar client\))/i;

const EXTRA_OK_WORDS = new Set([
  '2', '3', '4', '5', 'ii', 'iii', 'iv', 'vi', 'vii', 'remastered', 'remake', 'edition',
  'definitive', 'complete', 'deluxe', 'gold', 'enhanced', 'goty', 'game', 'of', 'the', 'year',
  'hd', 'vr', 'classic', 'steam', 'demo', 'beta', 'test', 'preview', 'online', 'definitive',
]);

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Returns true if the Steam store candidate is a plausible match for our title. */
function titlesMatch(query, candidate) {
  const q = normalizeTitle(query).split(' ').filter((t) => t && t !== 'the');
  const c = normalizeTitle(candidate).split(' ').filter((t) => t && t !== 'the');
  if (!q.length || !c.length) return false;
  const cset = new Set(c);
  const qset = new Set(q);
  const qInC = q.every((t) => cset.has(t));
  if (qInC) {
    const extra = c.filter((t) => !qset.has(t));
    return extra.every((t) => EXTRA_OK_WORDS.has(t));
  }
  // Allow small prefix differences such as "Tom Clancy's Rainbow Six Siege" -> "Rainbow Six Siege".
  const extraC = c.filter((t) => !qset.has(t));
  const extraQ = q.filter((t) => !cset.has(t));
  if (!extraC.length && extraQ.length && extraQ.every((t) => ['tom', 'clancys', 'clancy', 's'].includes(t))) return true;
  return false;
}

async function fetchWithTimeout(url, options = {}, ms = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { 'User-Agent': UA, ...(options.headers || {}) },
    });
  } finally {
    clearTimeout(timer);
  }
}

function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function writeJsonSafe(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  } catch { /* ignore cache write errors */ }
}

async function searchSteamApp(title) {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=us&l=en`;
  const res = await fetchWithTimeout(url, {}, 8000);
  if (!res.ok) throw new Error(`Steam search HTTP ${res.status}`);
  const data = await res.json();
  const items = Array.isArray(data && data.items) ? data.items : [];
  for (const item of items) {
    if (item.type && item.type !== 'app') continue;
    if (titlesMatch(title, item.name)) {
      return { appid: Number(item.id), name: item.name };
    }
  }
  return null;
}

function applySteamMatch(game, appid) {
  game.steamAppId = Number(appid);
  const art = steamArt(appid);
  game.coverCandidates = [...art.coverCandidates, ...(game.coverCandidates || [])];
  game.heroCandidates = [...art.heroCandidates, ...(game.heroCandidates || [])];
  game.artCandidates = [...art.artCandidates, ...(game.artCandidates || [])];
}

const inflight = new Map();

/**
 * Matches non-Steam games to Steam store pages so they get real cover art,
 * heroes and descriptions. Returns the number of games that were updated.
 */
async function enrichLibraryMeta(games, cachePath, shouldContinue = () => true) {
  const cache = readJsonSafe(cachePath) || {};
  let cacheDirty = false;
  let changed = 0;

  const targets = games.filter((g) => g.launcher !== 'steam' && !g.steamAppId && !SKIP_MATCH_RE.test(g.title));
  for (const game of targets) {
    if (!shouldContinue()) break;
    const key = normalizeTitle(game.title);
    if (!key) continue;
    let entry = cache[key];
    const fresh = entry && (Date.now() - (entry.ts || 0) < 21 * 864e5);
    if (!entry || !fresh) {
      // A cached negative result (null appid) stays valid for 21 days.
      if (!inflight.has(key)) {
        inflight.set(key, searchSteamApp(game.title).then((m) => m).catch((err) => ({ error: String((err && err.message) || err) })));
      }
      const found = await inflight.get(key);
      inflight.delete(key);
      if (found && found.error) continue; // network hiccup - retry later without caching
      entry = { appid: found ? found.appid : null, name: found ? found.name : null, ts: Date.now() };
      cache[key] = entry;
      cacheDirty = true;
    }
    if (entry.appid) {
      applySteamMatch(game, entry.appid);
      changed++;
    }
  }

  if (cacheDirty) writeJsonSafe(cachePath, cache);
  return changed;
}

const detailsCache = new Map();

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', trade: '™', reg: '®', copy: '©' };

/** Turns Steam store descriptions (HTML entities / light markup) into plain text. */
function decodeStoreText(input) {
  let s = String(input || '');
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '');
  s = s.replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
    try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
  });
  s = s.replace(/&#(\d+);/g, (_, dec) => {
    try { return String.fromCodePoint(Number(dec)); } catch { return ''; }
  });
  s = s.replace(/&([a-z][a-z0-9]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] !== undefined ? NAMED_ENTITIES[name.toLowerCase()] : m);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}

async function fetchSteamDetails(appid) {
  const id = Number(appid);
  if (!id) return null;
  if (detailsCache.has(id)) return detailsCache.get(id);
  const url = `https://store.steampowered.com/api/appdetails?appids=${id}&l=en&cc=us`;
  const res = await fetchWithTimeout(url, {}, 9000);
  if (!res.ok) throw new Error(`Steam store HTTP ${res.status}`);
  const data = await res.json();
  const entry = data && data[String(id)];
  if (!entry || !entry.success || !entry.data) throw new Error('No Steam store data for this game');
  const d = entry.data;
  const details = {
    name: d.name || '',
    description: decodeStoreText(d.short_description),
    developers: Array.isArray(d.developers) ? d.developers : [],
    publishers: Array.isArray(d.publishers) ? d.publishers : [],
    releaseDate: (d.release_date && d.release_date.date) || '',
    genres: Array.isArray(d.genres) ? d.genres.map((g) => g.description).filter(Boolean) : [],
    headerImage: d.header_image || '',
    backgroundRaw: d.background_raw || d.background || '',
    capsuleImage: d.capsule_image || '',
    screenshots: Array.isArray(d.screenshots) ? d.screenshots.slice(0, 6).map((s) => s.path_full).filter(Boolean) : [],
  };
  detailsCache.set(id, details);
  return details;
}

/** Candidates to try when the static art candidates do not exist (newer Steam releases). */
async function extraArtCandidates(appid, kind) {
  if (!appid) return [];
  try {
    const d = await fetchSteamDetails(appid);
    if (!d) return [];
    const list = [];
    if (kind === 'art' || kind === 'hero') {
      if (d.backgroundRaw) list.push(d.backgroundRaw);
      if (d.headerImage) list.push(d.headerImage);
      if (d.capsuleImage) list.push(d.capsuleImage);
    }
    return list;
  } catch {
    return [];
  }
}

module.exports = {
  normalizeTitle,
  titlesMatch,
  searchSteamApp,
  enrichLibraryMeta,
  fetchSteamDetails,
  extraArtCandidates,
  fetchWithTimeout,
  readJsonSafe,
  writeJsonSafe,
  SKIP_MATCH_RE,
};
