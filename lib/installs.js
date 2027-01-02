'use strict';

/**
 * Live install/update progress tracking for Steam and Epic Games Launcher.
 *
 * EyadVault never downloads games itself: installs are handed to the launcher
 * that owns the game. This module reads the launchers' own on-disk progress
 * data (read-only) so EyadVault can show what is installing, how far along it
 * is, how fast it is moving and roughly how much longer it will take.
 *
 *  - Steam: appmanifest_<appid>.acf in every library folder
 *    (StateFlags, BytesToDownload/BytesDownloaded, BytesToStage/BytesStaged).
 *  - Epic Games Launcher (EGLv2): installations.jsonl (complete flags + install
 *    dir), logs/EpicGamesLauncher_*.log (Download.Started / Paused / Resumed /
 *    Ended events with total sizes) and the install folder size on disk for
 *    live progress between events, with cache/prod/whole-build-size-cache.json
 *    as a fallback size source.
 *
 * The tracker merges detected launcher activity with jobs started from
 * EyadVault, computes speed and ETA from consecutive samples, and reports when
 * an install finishes so the library can be rescanned.
 */

const fs = require('node:fs');
const path = require('node:path');
const { parseVDF } = require('./vdf');

/* -------------------------------------------------------------------------- */
/*  Steam                                                                      */
/* -------------------------------------------------------------------------- */

// EAppState bits used in appmanifest_<appid>.acf.
const STEAM_FLAGS = {
  UNINSTALLED: 1,
  UPDATE_REQUIRED: 2,
  FULLY_INSTALLED: 4,
  DATA_ENCRYPTED: 8,
  LOCKED: 16,
  FILES_MISSING: 32,
  SHARED_ONLY: 64,
  FILES_CORRUPT: 128,
  UPDATE_RUNNING: 256,
  UPDATE_PAUSED: 512,
  UPDATE_STARTED: 1024,
  UNINSTALLING: 2048,
  BACKUP_RUNNING: 4096,
  RECONFIGURING: 65536,
  VALIDATING: 131072,
  ADDING_FILES: 262144,
  PREALLOCATING: 524288,
  COMMITTING: 4194304,
  UPDATE_STOPPING: 8388608,
};

const STEAM_UPDATE_ACTIVE_BITS =
  STEAM_FLAGS.UPDATE_RUNNING
  | STEAM_FLAGS.UPDATE_PAUSED
  | STEAM_FLAGS.UPDATE_STARTED
  | STEAM_FLAGS.RECONFIGURING
  | STEAM_FLAGS.VALIDATING
  | STEAM_FLAGS.ADDING_FILES
  | STEAM_FLAGS.PREALLOCATING
  | STEAM_FLAGS.COMMITTING
  | STEAM_FLAGS.UPDATE_STOPPING;

const DEFAULT_SKIP_STEAM_APPIDS = new Set([228980]); // Steamworks Common Redistributables
const DEFAULT_SKIP_STEAM_NAME = /\b(steamworks common redistributables|proton|steam linux runtime)\b/i;

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}

function readJson(file) {
  try {
    return JSON.parse(readText(file));
  } catch {
    return null;
  }
}

function cleanDir(value) {
  let s = String(value == null ? '' : value).trim().replace(/^"+|"+$/g, '');
  if (!s) return '';
  try { s = path.win32.normalize(s); } catch { /* keep raw */ }
  if (s.length > 3) s = s.replace(/\\+$/, '');
  if (/^[a-z]:/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseAppManifest(text, fallbackAppId) {
  if (!text) return null;
  let parsed;
  try { parsed = parseVDF(text); } catch { return null; }
  const state = (parsed && parsed.AppState) || parsed || {};
  if (!state || typeof state !== 'object') return null;
  const appId = Number(state.appid) || Number(fallbackAppId) || 0;
  if (!appId) return null;
  return {
    appId,
    name: String(state.name || '').trim(),
    stateFlags: toNumber(state.StateFlags),
    bytesToDownload: toNumber(state.BytesToDownload),
    bytesDownloaded: toNumber(state.BytesDownloaded),
    bytesToStage: toNumber(state.BytesToStage),
    bytesStaged: toNumber(state.BytesStaged),
    sizeOnDisk: toNumber(state.SizeOnDisk),
    installDirName: String(state.installdir || '').trim(),
    lastUpdated: toNumber(state.LastUpdated) * 1000 || 0,
    targetBuildId: toNumber(state.TargetBuildID),
  };
}

/** Every Steam library root (primary + libraryfolders.vdf entries). */
function steamLibraries(steamRoot) {
  const roots = [];
  const add = (value) => {
    const dir = cleanDir(value);
    if (!dir) return;
    if (roots.some((r) => r.toLowerCase() === dir.toLowerCase())) return;
    roots.push(dir);
  };
  if (!steamRoot) return roots;
  add(steamRoot);
  for (const rel of [path.join('steamapps', 'libraryfolders.vdf'), path.join('config', 'libraryfolders.vdf')]) {
    const text = readText(path.join(steamRoot, rel));
    if (!text) continue;
    let parsed;
    try { parsed = parseVDF(text); } catch { continue; }
    const folders = (parsed && (parsed.libraryfolders || parsed.LibraryFolders)) || {};
    for (const [key, value] of Object.entries(folders)) {
      if (key === 'contentstatsid' || key === 'time_last_update_verified') continue;
      if (typeof value === 'string' && /^[A-Za-z]:[\\/]/.test(value)) add(value);
      else if (value && typeof value === 'object' && value.path) add(value.path);
    }
  }
  return roots;
}

function isSteamManifestActive(m) {
  if (!m) return false;
  const f = m.stateFlags;
  if (!f) return false;
  if (f & (STEAM_FLAGS.UNINSTALLED | STEAM_FLAGS.UNINSTALLING | STEAM_FLAGS.BACKUP_RUNNING | STEAM_FLAGS.SHARED_ONLY)) return false;
  if (f & STEAM_UPDATE_ACTIVE_BITS) return true;
  if (!(f & STEAM_FLAGS.FULLY_INSTALLED)) {
    return Boolean(f & (STEAM_FLAGS.UPDATE_REQUIRED | STEAM_FLAGS.FILES_MISSING | STEAM_FLAGS.FILES_CORRUPT));
  }
  return false;
}

function isSteamManifestInstalled(m) {
  if (!m) return false;
  const f = m.stateFlags;
  if (!(f & STEAM_FLAGS.FULLY_INSTALLED)) return false;
  if (f & (STEAM_FLAGS.UNINSTALLED | STEAM_FLAGS.UNINSTALLING | STEAM_FLAGS.BACKUP_RUNNING)) return false;
  if (f & STEAM_UPDATE_ACTIVE_BITS) return false;
  return true;
}

function steamItemFromManifest(m) {
  const f = m.stateFlags;
  let status;
  if (f & STEAM_FLAGS.UPDATE_PAUSED) status = 'paused';
  else if (f & STEAM_FLAGS.VALIDATING) status = 'verifying';
  else if (f & (STEAM_FLAGS.RECONFIGURING | STEAM_FLAGS.PREALLOCATING | STEAM_FLAGS.ADDING_FILES)) status = 'preparing';
  else if (f & STEAM_FLAGS.COMMITTING) status = 'finalizing';
  else if (m.bytesToDownload > 0 && m.bytesDownloaded < m.bytesToDownload) status = 'downloading';
  else if (m.bytesToStage > 0 && m.bytesStaged < m.bytesToStage) status = 'finalizing';
  else if (!(f & STEAM_FLAGS.FULLY_INSTALLED)) {
    if (f & (STEAM_FLAGS.UPDATE_STARTED | STEAM_FLAGS.UPDATE_RUNNING)) status = 'preparing';
    else status = (f & STEAM_FLAGS.UPDATE_REQUIRED) ? 'queued' : 'preparing';
  } else status = 'finalizing';

  let basis = 'none';
  let doneBytes = null;
  let totalBytes = 0;

  if (m.bytesToDownload > 0 && m.bytesDownloaded < m.bytesToDownload) {
    basis = 'download';
    doneBytes = Math.max(0, m.bytesDownloaded);
    totalBytes = m.bytesToDownload;
  } else if (m.bytesToStage > 0 && m.bytesStaged < m.bytesToStage) {
    basis = 'stage';
    doneBytes = Math.max(0, m.bytesStaged);
    totalBytes = m.bytesToStage;
  } else if (m.bytesToDownload > 0 && (f & (STEAM_FLAGS.COMMITTING | STEAM_FLAGS.UPDATE_RUNNING | STEAM_FLAGS.UPDATE_STARTED))) {
    basis = 'download';
    doneBytes = Math.max(0, m.bytesDownloaded);
    totalBytes = m.bytesToDownload;
  }

  const progress = totalBytes > 0 && doneBytes != null
    ? Math.max(0, Math.min(1, doneBytes / totalBytes))
    : null;

  return {
    key: `steam:${m.appId}`,
    gameId: `steam:${m.appId}`,
    launcher: 'steam',
    appId: m.appId,
    title: m.name || '',
    status,
    basis,
    doneBytes,
    totalBytes,
    progress,
    installDir: m.installDir || '',
    downloadingDir: m.downloadingDir || '',
    detected: true,
    canDismiss: false,
  };
}

/**
 * Reads every appmanifest_*.acf across all Steam libraries.
 * Returns { active: Item[], installed: Set<gameId>, manifests: [] }.
 */
function scanSteamInstallState(opts = {}) {
  const steamRoot = opts.steamRoot || '';
  const skipAppIds = opts.skipAppIds instanceof Set ? opts.skipAppIds : DEFAULT_SKIP_STEAM_APPIDS;
  const skipNameRe = opts.skipNameRe instanceof RegExp ? opts.skipNameRe : DEFAULT_SKIP_STEAM_NAME;
  const installed = new Set();
  const active = [];
  const manifests = [];
  if (!steamRoot) return { active, installed, manifests };

  for (const libRoot of steamLibraries(steamRoot)) {
    const steamapps = path.join(libRoot, 'steamapps');
    let entries = [];
    try { entries = fs.readdirSync(steamapps, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile() || !/^appmanifest_\d+\.acf$/i.test(ent.name)) continue;
      const idMatch = ent.name.match(/(\d+)/);
      const manifestPath = path.join(steamapps, ent.name);
      const text = readText(manifestPath);
      const parsed = parseAppManifest(text, idMatch ? idMatch[1] : '');
      if (!parsed) continue;
      if (skipAppIds.has(parsed.appId) || (parsed.name && skipNameRe.test(parsed.name))) continue;
      const installDir = parsed.installDirName ? path.win32.join(steamapps, 'common', parsed.installDirName) : '';
      const downloadingDir = path.win32.join(steamapps, 'downloading', String(parsed.appId));
      const manifest = { ...parsed, manifestPath, libraryRoot: libRoot, steamapps, installDir, downloadingDir };
      manifests.push(manifest);
      const gameId = `steam:${manifest.appId}`;
      if (isSteamManifestInstalled(manifest)) installed.add(gameId);
      if (isSteamManifestActive(manifest)) {
        const item = steamItemFromManifest(manifest);
        active.push(item);
      }
    }
  }
  return { active, installed, manifests };
}

/* -------------------------------------------------------------------------- */
/*  Epic Games Launcher (EGLv2)                                                */
/* -------------------------------------------------------------------------- */

const EPIC_EVENT_LINE_RE = /event (Download\.[A-Za-z]+) category=(Download\.[A-Za-z]+)/;

function readTailText(file, maxBytes) {
  let fd = null;
  try {
    const stat = fs.statSync(file);
    const size = stat.size;
    const start = Math.max(0, size - (maxBytes || size));
    const length = size - start;
    if (length <= 0) return '';
    const buf = Buffer.allocUnsafe(length);
    fd = fs.openSync(file, 'r');
    const read = fs.readSync(fd, buf, 0, length, start);
    return buf.toString('utf8', 0, read);
  } catch {
    return '';
  } finally {
    if (fd != null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function parseDownloadEventLine(line) {
  if (!line || line.indexOf('category=Download.') === -1) return null;
  const match = line.match(EPIC_EVENT_LINE_RE);
  if (!match) return null;
  const tsMatch = line.match(/^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)/);
  const ts = tsMatch ? Date.parse(tsMatch[1]) : 0;
  const fields = {};
  const re = /([A-Za-z_][A-Za-z0-9_]*)=("([^"]*)"|[^\s]+)/g;
  let m;
  while ((m = re.exec(line))) {
    const key = m[1];
    let value = m[3] !== undefined ? m[3] : m[2];
    if (value === 'null') value = '';
    fields[key] = value;
  }
  return { event: match[1], category: match[2], ts: Number.isFinite(ts) ? ts : 0, fields };
}

function epicEventKind(eventName) {
  const short = String(eventName || '').replace(/^Download\./i, '').toLowerCase();
  if (short === 'started' || short === 'resumed' || short === 'start' || short === 'resume') return 'started';
  if (short === 'paused' || short === 'pause') return 'paused';
  if (short === 'ended' || short === 'completed' || short === 'finished' || short === 'complete') return 'ended';
  if (short === 'cancelled' || short === 'canceled' || short === 'failed' || short === 'error') return 'failed';
  return '';
}

function readEpicLogEvents(root, opts = {}) {
  if (!root) return [];
  const maxFiles = opts.maxLogFiles || 2;
  const maxBytes = opts.maxLogBytes || 4 * 1024 * 1024;
  const logDirs = [path.join(root, 'logs'), path.join(root, 'Saved', 'Logs')];
  const files = [];
  for (const dir of logDirs) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile() || !/\.log$/i.test(ent.name)) continue;
      const file = path.join(dir, ent.name);
      try {
        const st = fs.statSync(file);
        files.push({ file, mtimeMs: st.mtimeMs, size: st.size });
      } catch { /* ignore */ }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const chosen = files.slice(0, maxFiles).sort((a, b) => a.mtimeMs - b.mtimeMs);
  const events = [];
  let order = 0;
  for (const f of chosen) {
    const text = readTailText(f.file, maxBytes);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      if (line.indexOf('category=Download.') === -1) continue;
      const ev = parseDownloadEventLine(line);
      if (!ev) continue;
      ev.order = order++;
      ev.file = f.file;
      events.push(ev);
    }
  }
  events.sort((a, b) => {
    if (a.ts && b.ts && a.ts !== b.ts) return a.ts - b.ts;
    if (a.ts && !b.ts) return 1;
    if (!a.ts && b.ts) return -1;
    return a.order - b.order;
  });
  return events;
}

/** Latest state of every Epic installation entry from installations.jsonl. */
function readEpicInstallations(root) {
  const latest = new Map();
  if (root) {
    const text = readText(path.join(root, 'installations.jsonl'));
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || typeof entry !== 'object') continue;
      const appName = String(entry.artifactId || entry.appName || '').trim();
      if (!entry.installationId && !appName) continue; // header line
      const key = entry.installationId || `${entry.namespace || ''}:${entry.itemId || ''}:${appName}`;
      latest.set(key, entry);
    }
  }
  const incomplete = new Map();
  const complete = new Map();
  const entries = [];
  for (const entry of latest.values()) {
    if (!entry || entry.deleted === true) continue;
    if (entry.parentInstallationId) continue;
    if (entry.platform && !/windows/i.test(String(entry.platform))) continue;
    const appName = String(entry.artifactId || entry.appName || '').trim();
    if (!appName) continue;
    const key = appName.toLowerCase();
    const norm = {
      installationId: entry.installationId || '',
      appName,
      namespace: String(entry.namespace || '').trim(),
      itemId: String(entry.itemId || '').trim(),
      dir: cleanDir(entry.dir || entry.installLocation || ''),
      complete: entry.complete !== false,
      writtenAt: Date.parse(entry.writtenAt || '') || 0,
    };
    entries.push(norm);
    if (norm.complete) {
      if (!complete.has(key)) complete.set(key, norm);
    } else if (!incomplete.has(key)) {
      incomplete.set(key, norm);
    }
  }
  return { incomplete, complete, entries };
}

function readWholeBuildSizes(root) {
  const out = new Map();
  if (!root) return out;
  const data = readJson(path.join(root, 'cache', 'prod', 'whole-build-size-cache.json'));
  const entries = data && data.entries && typeof data.entries === 'object' ? data.entries : {};
  for (const [key, value] of Object.entries(entries)) {
    if (!value || typeof value !== 'object') continue;
    const parts = key.split(':');
    const artifact = parts.length >= 3 ? parts[parts.length - 1].toLowerCase() : '';
    const item = { downloadSize: toNumber(value.downloadSize), installSize: toNumber(value.installSize) };
    if (artifact) out.set(artifact, item);
  }
  return out;
}

function measureDirSize(dir) {
  const root = cleanDir(dir);
  if (!root) return null;
  let stat;
  try { stat = fs.statSync(root); } catch { return null; }
  if (!stat.isDirectory()) return stat.isFile() ? stat.size : null;
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) { stack.push(full); continue; }
      if (!ent.isFile()) continue;
      try { total += fs.statSync(full).size; } catch { /* file vanished mid-scan */ }
    }
  }
  return total;
}

/** Cached directory size reader so polling does not rescan a big folder every tick. */
function createCachedDirSize(opts = {}) {
  const ttlMs = opts.ttlMs != null ? opts.ttlMs : 4000;
  const now = opts.now || (() => Date.now());
  const measure = opts.measure || measureDirSize;
  const cache = new Map();
  return (dir) => {
    const key = cleanDir(dir);
    if (!key) return null;
    const at = now();
    const hit = cache.get(key.toLowerCase());
    if (hit && at - hit.at < ttlMs) return hit.size;
    const size = measure(key);
    cache.set(key.toLowerCase(), { at, size });
    return size;
  };
}

/**
 * Detects Epic Games Launcher downloads from its logs + installations.jsonl.
 * Returns { active: Item[], installed: Set<gameId> }.
 * A cancelled/paused-then-cancelled download (latest Download.Ended with a
 * cancelled outcome) is ignored even when installations.jsonl still has an
 * incomplete entry, which is how EGLv2 leaves cancelled installs behind.
 */
function scanEpicInstallState(opts = {}) {
  const root = opts.root || '';
  const installed = new Set();
  const active = [];
  if (!root) return { active, installed };
  const dirSize = typeof opts.dirSize === 'function' ? opts.dirSize : measureDirSize;
  const installations = readEpicInstallations(root);
  for (const entry of installations.complete.values()) {
    installed.add(`epic:${entry.appName}`);
  }
  const buildSizes = readWholeBuildSizes(root);
  const events = readEpicLogEvents(root, opts);
  const apps = new Map();
  for (const ev of events) {
    const kind = epicEventKind(ev.event);
    if (!kind) continue;
    const f = ev.fields || {};
    const appName = String(f.app_name || f.artifact_id || f.artifactId || '').trim();
    if (!appName) continue;
    const key = appName.toLowerCase();
    let rec = apps.get(key);
    if (!rec) {
      rec = { appName, namespace: '', itemId: '', state: '', totals: {}, bytesTransferred: null, ts: 0 };
      apps.set(key, rec);
    }
    if (f.namespace_id || f.namespace) rec.namespace = String(f.namespace_id || f.namespace);
    if (f.item_id || f.itemId) rec.itemId = String(f.item_id || f.itemId);
    if (f.total_download_bytes != null) rec.totals.totalDownloadBytes = toNumber(f.total_download_bytes);
    if (f.total_install_bytes != null) rec.totals.totalInstallBytes = toNumber(f.total_install_bytes);
    if (f.bytes_transferred != null) rec.bytesTransferred = toNumber(f.bytes_transferred);
    rec.ts = ev.ts || rec.ts;

    if (kind === 'started') {
      rec.state = 'active';
      rec.completedAt = 0;
      rec.cancelledAt = 0;
    } else if (kind === 'paused') {
      rec.state = 'paused';
    } else if (kind === 'failed') {
      rec.state = 'cancelled';
      rec.cancelledAt = ev.ts || 0;
    } else if (kind === 'ended') {
      const outcome = String(f.outcome || '').toLowerCase();
      if (/cancel|fail|error|abort/.test(outcome)) {
        rec.state = 'cancelled';
        rec.cancelledAt = ev.ts || 0;
      } else {
        rec.state = 'completed';
        rec.completedAt = ev.ts || 0;
        installed.add(`epic:${rec.appName}`);
      }
    }
    ev.kind = kind;
  }

  for (const rec of apps.values()) {
    if (rec.state === 'completed') {
      installed.add(`epic:${rec.appName}`);
      continue;
    }
    if (rec.state !== 'active' && rec.state !== 'paused') continue;
    const appKey = rec.appName.toLowerCase();
    // An update to an already-installed game keeps its complete installation
    // entry; the latest log activity (Started/Resumed without Ended) still
    // tells us the update is live. Stale logs from past completed installs end
    // with Download.Ended (outcome completed) and are skipped above.
    const inc = installations.incomplete.get(appKey)
      || installations.complete.get(appKey)
      || null;
    const appName = rec.appName;
    const gameId = `epic:${appName}`;
    const dir = inc ? inc.dir : '';
    const namespace = (inc && inc.namespace) || rec.namespace || '';
    const itemId = (inc && inc.itemId) || rec.itemId || '';
    const sizeInfo = buildSizes.get(appKey) || {};
    const totalInstall = rec.totals.totalInstallBytes || sizeInfo.installSize || 0;
    const totalDownload = rec.totals.totalDownloadBytes || sizeInfo.downloadSize || 0;
    const dirBytes = dir ? dirSize(dir) : null;

    let basis = 'none';
    let doneBytes = null;
    let totalBytes = 0;
    if (dirBytes != null && totalInstall > 0) {
      basis = 'epic-dir';
      doneBytes = Math.min(dirBytes, totalInstall);
      totalBytes = totalInstall;
    } else if (dirBytes != null) {
      basis = 'epic-dir';
      doneBytes = dirBytes;
      totalBytes = 0;
    } else if (rec.bytesTransferred != null && totalDownload > 0) {
      basis = 'epic-bytes';
      doneBytes = Math.min(rec.bytesTransferred, totalDownload);
      totalBytes = totalDownload;
    } else if (totalInstall > 0 || totalDownload > 0) {
      totalBytes = totalInstall || totalDownload;
    }
    const progress = totalBytes > 0 && doneBytes != null
      ? Math.max(0, Math.min(1, doneBytes / totalBytes))
      : null;
    let status;
    if (rec.state === 'paused') status = 'paused';
    else if (totalBytes > 0 && doneBytes != null && doneBytes >= totalBytes) status = 'finalizing';
    else if (doneBytes == null || doneBytes <= 0) status = 'preparing';
    else status = 'downloading';

    active.push({
      key: gameId,
      gameId,
      launcher: 'epic',
      appName,
      namespace,
      itemId,
      title: '',
      status,
      basis,
      doneBytes,
      totalBytes,
      progress,
      installDir: dir,
      detected: true,
      canDismiss: false,
    });
  }
  return { active, installed };
}

/* -------------------------------------------------------------------------- */
/*  Tracker                                                                    */
/* -------------------------------------------------------------------------- */

const SPEED_WINDOW_MS = 10000;
const DEFAULT_MISS_TOLERANCE_MS = 15000;
const DEFAULT_WAITING_EXPIRE_MS = 20 * 60 * 1000;
const DEFAULT_COMPLETED_TTL_MS = 2 * 60 * 1000;

function stripVolatile(item) {
  if (!item) return item;
  const copy = { ...item };
  delete copy.updatedAt;
  return copy;
}

class InstallTracker {
  constructor(options = {}) {
    this.scanSteam = options.scanSteam || (() => ({ active: [], installed: new Set() }));
    this.scanEpic = options.scanEpic || (() => ({ active: [], installed: new Set() }));
    this.getJobs = options.getJobs || (() => []);
    this.setJobs = options.setJobs || (() => {});
    this.isGameInstalled = options.isGameInstalled || (() => false);
    this.resolveTitle = options.resolveTitle || ((item, job) => (item && item.title) || (job && job.title) || '');
    this.now = options.now || (() => Date.now());
    this.missToleranceMs = options.missToleranceMs != null ? options.missToleranceMs : DEFAULT_MISS_TOLERANCE_MS;
    this.waitingExpireMs = options.waitingExpireMs != null ? options.waitingExpireMs : DEFAULT_WAITING_EXPIRE_MS;
    this.completedTtlMs = options.completedTtlMs != null ? options.completedTtlMs : DEFAULT_COMPLETED_TTL_MS;
    this.speedWindowMs = options.speedWindowMs != null ? options.speedWindowMs : SPEED_WINDOW_MS;
    this.items = [];
    this.completed = [];
    this.updatedAt = 0;
    this.snapshots = new Map();
    this.waiting = new Map();
    this.samples = new Map();
    this.serialized = '';
  }

  findJobIndex(jobs, key, gameId, item) {
    return jobs.findIndex((job) => {
      if (!job) return false;
      if (job.key && (job.key === key || job.gameId === gameId)) return true;
      if (item && item.launcher === 'epic' && job.launcher === 'epic') {
        const ja = String(job.appName || '').toLowerCase();
        const ia = String(item.appName || '').toLowerCase();
        if (ja && ia && ja === ia) return true;
        if (job.namespace && job.itemId && item.namespace && item.itemId
          && String(job.namespace).toLowerCase() === String(item.namespace).toLowerCase()
          && String(job.itemId).toLowerCase() === String(item.itemId).toLowerCase()) return true;
      }
      return false;
    });
  }

  removeJob(jobs, key) {
    const idx = jobs.findIndex((j) => j && j.key === key);
    if (idx >= 0) { jobs.splice(idx, 1); return true; }
    return false;
  }

  probe(fn) {
    try {
      const res = fn();
      if (!res || typeof res !== 'object') return { active: [], installed: new Set() };
      return {
        active: Array.isArray(res.active) ? res.active : [],
        installed: res.installed instanceof Set ? res.installed : new Set(Array.isArray(res.installed) ? res.installed : []),
      };
    } catch {
      return { active: [], installed: new Set() };
    }
  }

  enrichWithSpeed(item, now) {
    const base = { ...item, updatedAt: now };
    if (!item || item.status === 'waiting' || item.doneBytes == null || !item.basis || item.basis === 'none' || item.basis === 'waiting') {
      base.speedBps = item && item.status === 'paused' ? 0 : null;
      base.etaSeconds = null;
      return base;
    }
    const sampleKey = `${item.key}|${item.basis}`;
    if (item.status === 'paused') {
      this.samples.delete(sampleKey);
      base.speedBps = 0;
      base.etaSeconds = null;
      return base;
    }
    let arr = this.samples.get(sampleKey) || [];
    arr.push({ at: now, bytes: toNumber(item.doneBytes) });
    arr = arr.filter((s) => now - s.at <= this.speedWindowMs);
    if (arr.length > 16) arr = arr.slice(-16);
    if (arr.length >= 2 && arr[arr.length - 1].bytes < arr[arr.length - 2].bytes) {
      arr = [arr[arr.length - 1]]; // new phase / reset
    }
    this.samples.set(sampleKey, arr);
    let speedBps = null;
    if (arr.length >= 2) {
      const first = arr[0];
      const last = arr[arr.length - 1];
      const dt = (last.at - first.at) / 1000;
      if (dt >= 0.8) speedBps = Math.max(0, (last.bytes - first.bytes) / dt);
    }
    let etaSeconds = null;
    const total = toNumber(item.totalBytes);
    const remaining = total > 0 ? Math.max(0, total - toNumber(item.doneBytes)) : 0;
    if (speedBps != null && speedBps > 1024 && remaining > 0 && item.status !== 'paused') {
      etaSeconds = Math.max(1, Math.round(remaining / speedBps));
    }
    base.speedBps = speedBps;
    base.etaSeconds = etaSeconds;
    return base;
  }

  poll(now = this.now()) {
    const steam = this.probe(this.scanSteam);
    const epic = this.probe(this.scanEpic);
    const installed = new Set([...steam.installed, ...epic.installed]);
    const detected = new Map();
    for (const item of [...steam.active, ...epic.active]) {
      if (!item || !item.key) continue;
      if (!detected.has(item.key)) detected.set(item.key, item);
    }
    const jobs = (Array.isArray(this.getJobs()) ? this.getJobs() : []).filter((j) => j && j.key).map((j) => ({ ...j }));
    let jobsDirty = false;
    const completedNow = [];
    const out = [];
    const seenDetected = new Set();

    // 1. Detected launcher downloads.
    for (const [key, det] of detected) {
      seenDetected.add(key);
      const gameId = det.gameId || key;
      const jobIdx = this.findJobIndex(jobs, key, gameId, det);
      const job = jobIdx >= 0 ? jobs[jobIdx] : null;
      const prevSnap = this.snapshots.get(key);
      const firstSeenAt = prevSnap ? prevSnap.firstSeenAt : now;
      const base = {
        ...det,
        key,
        gameId,
        tracked: Boolean(job) || Boolean(det.tracked),
        startedAt: (job && job.startedAt) || (prevSnap && prevSnap.item.startedAt) || firstSeenAt,
        canDismiss: false,
        detected: true,
      };
      const resolved = this.resolveTitle(base, job);
      if (resolved) base.title = resolved;
      else if (!base.title) base.title = '';
      const enriched = this.enrichWithSpeed(base, now);
      this.snapshots.set(key, { item: enriched, lastSeenAt: now, firstSeenAt });
      this.waiting.delete(key);
      out.push(enriched);
    }

    // 2. Snapshots missing from this poll: completion or grace period.
    for (const [key, snap] of [...this.snapshots.entries()]) {
      if (seenDetected.has(key)) continue;
      const item = snap.item;
      const gameId = item.gameId || key;
      const jobIdx = this.findJobIndex(jobs, key, gameId, item);
      const job = jobIdx >= 0 ? jobs[jobIdx] : null;
      const done = installed.has(gameId) || installed.has(key)
        || (job && installed.has(job.gameId));
      if (snap.missingSince == null) snap.missingSince = now;
      // Require two consecutive missing polls before treating a launcher item
      // as finished; a single unreadable manifest/log write is not completion.
      if (done && now > snap.missingSince) {
        completedNow.push({ ...item, status: 'completed', progress: 1, etaSeconds: null, detected: false });
        this.snapshots.delete(key);
        if (jobIdx >= 0) { jobs.splice(jobIdx, 1); jobsDirty = true; }
        continue;
      }
      if (now - snap.lastSeenAt <= this.missToleranceMs) {
        out.push(item);
        continue;
      }
      // Vanished without finishing: the launcher cancelled or stopped it.
      this.snapshots.delete(key);
      this.samples.delete(`${key}|${item.basis}`);
      if (jobIdx >= 0) { jobs.splice(jobIdx, 1); jobsDirty = true; }
    }

    // 3. Tracked jobs that are not currently reported by a launcher.
    for (const job of jobs.slice()) {
      if (!job || !job.key) continue;
      if (this.snapshots.has(job.key)) continue;
      if (out.some((it) => it.key === job.key || it.gameId === job.gameId)) continue;
      const gameId = job.gameId || job.key;
      const done = installed.has(gameId) || installed.has(job.key)
        || this.isGameInstalled(gameId) || this.isGameInstalled(job.key);
      if (done) {
        const title = job.title || this.resolveTitle({ ...job }, null) || gameId;
        completedNow.push({
          key: job.key,
          gameId,
          launcher: job.launcher || '',
          title,
          appId: job.appId,
          appName: job.appName,
          status: 'completed',
          basis: 'completed',
          doneBytes: null,
          totalBytes: 0,
          progress: 1,
          speedBps: 0,
          etaSeconds: null,
          startedAt: toNumber(job.startedAt) || now,
          tracked: true,
          detected: false,
          canDismiss: false,
          updatedAt: now,
        });
        this.removeJob(jobs, job.key);
        jobsDirty = true;
        continue;
      }
      const startedAt = toNumber(job.startedAt) || now;
      if (now - startedAt > this.waitingExpireMs) {
        this.removeJob(jobs, job.key);
        jobsDirty = true;
        this.waiting.delete(job.key);
        continue;
      }
      if (!this.waiting.has(job.key)) this.waiting.set(job.key, now);
      const title = job.title || this.resolveTitle({ ...job }, null) || gameId;
      out.push({
        key: job.key,
        gameId,
        launcher: job.launcher || '',
        title,
        appId: job.appId,
        appName: job.appName,
        namespace: job.namespace,
        itemId: job.itemId,
        status: 'waiting',
        basis: 'waiting',
        doneBytes: null,
        totalBytes: 0,
        progress: null,
        speedBps: null,
        etaSeconds: null,
        tracked: true,
        detected: false,
        canDismiss: true,
        startedAt,
        updatedAt: now,
      });
    }

    // Drop waiting markers whose job is gone.
    for (const key of [...this.waiting.keys()]) {
      if (!jobs.some((j) => j && j.key === key)) this.waiting.delete(key);
    }

    // 4. Recently completed (shown briefly in the installs panel).
    for (const done of completedNow) {
      this.completed.push({ ...done, completedAt: now, updatedAt: now });
    }
    this.completed = this.completed
      .filter((c) => now - c.completedAt <= this.completedTtlMs)
      .slice(-6);

    // Prune speed samples for items no longer present.
    const outKeys = new Set(out.map((it) => it.key));
    for (const sampleKey of [...this.samples.keys()]) {
      const itemKey = sampleKey.split('|')[0];
      if (!outKeys.has(itemKey)) this.samples.delete(sampleKey);
    }

    if (jobsDirty) this.setJobs(jobs);
    this.items = out;
    this.updatedAt = now;
    const serialized = JSON.stringify({
      items: out.map(stripVolatile),
      completed: this.completed.map((c) => ({ key: c.key, title: c.title, completedAt: c.completedAt, status: c.status })),
    });
    const changed = serialized !== this.serialized;
    this.serialized = serialized;
    return { items: out, completed: this.completed, completedNow, changed, updatedAt: now };
  }

  dismiss(key) {
    let removed = false;
    if (this.waiting.delete(key)) removed = true;
    if (this.snapshots.delete(key)) removed = true;
    for (const sampleKey of [...this.samples.keys()]) {
      if (sampleKey.startsWith(`${key}|`)) this.samples.delete(sampleKey);
    }
    if (removed) {
      this.items = this.items.filter((it) => it.key !== key);
      this.serialized = JSON.stringify({
        items: this.items.map(stripVolatile),
        completed: this.completed.map((c) => ({ key: c.key, title: c.title, completedAt: c.completedAt, status: c.status })),
      });
    }
    return removed;
  }

  getState() {
    return {
      items: this.items,
      completed: this.completed,
      updatedAt: this.updatedAt,
    };
  }
}

module.exports = {
  STEAM_FLAGS,
  InstallTracker,
  parseAppManifest,
  steamLibraries,
  isSteamManifestActive,
  isSteamManifestInstalled,
  steamItemFromManifest,
  scanSteamInstallState,
  parseDownloadEventLine,
  readEpicLogEvents,
  readEpicInstallations,
  scanEpicInstallState,
  measureDirSize,
  createCachedDirSize,
  _internal: {
    cleanDir,
    toNumber,
    epicEventKind,
    readWholeBuildSizes,
    readTailText,
    stripVolatile,
  },
};
