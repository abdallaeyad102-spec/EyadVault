'use strict';

/**
 * Local Steam library discovery (no Web API key required).
 *
 * Steam keeps two useful caches on disk:
 *  - appcache/appinfo/appinfo_XX.vdf (or legacy appcache/appinfo.vdf): every app
 *    Steam knows about, with its display name and type (Game, DLC, Tool...).
 *  - appcache/librarycache/<appid>/...: box art / hero art Steam downloaded for
 *    the apps in the libraries on this PC.
 *
 * Every app that has artwork in librarycache and is typed as a game is treated
 * as a Steam library game. Installed ones are already found from appmanifest
 * files; the rest become "owned, not installed" entries that can be installed
 * through steam://install/<appid>.
 *
 * We also parse userdata/<id>/config/licensecache + appcache/packageinfo.vdf to
 * expose which packages each local account holds. That data is optional: the
 * library fallback above works even when licensecache is missing or locked.
 */

const fs = require('node:fs');
const path = require('node:path');
const { readSteamAppInfo } = require('./appinfo');

const EXTRA_SKIP_RE = /\b(test server|public test|staging branch|experimental|playtest|benchmark|dedicated server|soundtrack)\b/i;

/* -------------------------------------------------------------------------- */
/*  Steam license cache decryption + protobuf (package ids only)               */
/* -------------------------------------------------------------------------- */

const NTAB = 32;
const IA = 16807;
const IM = 2147483647;
const IQ = 127773;
const IR = 2836;
const NDIV = 1 + Math.floor((IM - 1) / NTAB);
const MAX_RANDOM_RANGE = 0x7fffffff;

/** Valve's C random stream (RandomStream in tier1) used to obfuscate licensecache. */
function makeSteamRandom(seed) {
  let idum = seed < 0 ? seed : -seed;
  let iy = 0;
  const iv = new Array(NTAB).fill(0);
  const gen = () => {
    if (idum <= 0 || !iy) {
      if (-idum < 1) idum = 1; else idum = -idum;
      for (let j = NTAB + 7; j >= 0; j--) {
        const k = Math.trunc(idum / IQ);
        idum = IA * (idum - k * IQ) - IR * k;
        if (idum < 0) idum += IM;
        if (j < NTAB) iv[j] = idum;
      }
      iy = iv[0];
    }
    const k = Math.trunc(idum / IQ);
    idum = IA * (idum - k * IQ) - IR * k;
    if (idum < 0) idum += IM;
    let j = Math.trunc(iy / NDIV);
    if (j >= NTAB || j < 0) j = (j % NTAB) & 0x7fffffff;
    iy = iv[j];
    iv[j] = idum;
    return iy;
  };
  const randomInt = (lo, hi) => {
    const x = hi - lo + 1;
    if (x <= 1 || MAX_RANDOM_RANGE < x - 1) return lo;
    const maxAcceptable = MAX_RANDOM_RANGE - ((MAX_RANDOM_RANGE + 1) % x);
    let n;
    do { n = gen(); } while (n > maxAcceptable);
    return lo + (n % x);
  };
  return () => randomInt(32, 126);
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  let i = pos;
  for (;;) {
    if (i >= buf.length) throw new Error('varint EOF');
    const byte = buf[i++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) break;
    shift += 7n;
    if (shift > 63n) throw new Error('varint too long');
  }
  return [result, i];
}

function safeNumber(big) {
  return big <= MAX_SAFE ? Number(big) : big;
}

function protobufFields(buf) {
  const out = [];
  let p = 0;
  while (p < buf.length) {
    let rawTag;
    [rawTag, p] = readVarint(buf, p);
    const tag = Number(rawTag);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      let v;
      [v, p] = readVarint(buf, p);
      out.push({ field, wire, value: safeNumber(v) });
    } else if (wire === 1) {
      out.push({ field, wire, value: buf.subarray(p, p + 8) });
      p += 8;
    } else if (wire === 2) {
      let len;
      [len, p] = readVarint(buf, p);
      const n = Number(len);
      if (!Number.isFinite(n) || n < 0 || p + n > buf.length) throw new Error('protobuf length out of range');
      out.push({ field, wire, value: buf.subarray(p, p + n) });
      p += n;
    } else if (wire === 5) {
      if (p + 4 > buf.length) throw new Error('protobuf fixed32 EOF');
      out.push({ field, wire, value: buf.readUInt32LE(p) });
      p += 4;
    } else {
      throw new Error('unsupported protobuf wire type ' + wire);
    }
  }
  return out;
}

/**
 * Parses a decrypted CMsgClientLicenseList blob. Older Steam builds omit the
 * field wrapper in some places, so both field 2 and field 4 are treated as
 * license entries and anything with a plausible package_id is kept.
 */
function parseLicenseBlob(decrypted) {
  const body = decrypted.length > 4 ? decrypted.subarray(0, decrypted.length - 4) : decrypted;
  const fields = protobufFields(body);
  const licenseFields = new Set([2, 4]);
  const ids = [];
  for (const f of fields) {
    if (!licenseFields.has(f.field) || f.wire !== 2) continue;
    let sub;
    try { sub = protobufFields(f.value); } catch { continue; }
    const pkg = sub.find((x) => x.field === 1 && x.wire === 0);
    if (pkg && Number.isFinite(pkg.value) && pkg.value >= 0) ids.push(pkg.value);
  }
  // Fallback: a single License message encoded at top level.
  if (!ids.length) {
    const pkg = fields.find((x) => x.field === 1 && x.wire === 0);
    if (pkg && Number.isFinite(pkg.value) && pkg.value > 0) ids.push(pkg.value);
  }
  return ids;
}

/** Returns Map steamId32 -> packageIds[] for every local Steam account. */
function readSteamLicenses(steamRoot) {
  const out = new Map();
  const ud = path.join(steamRoot, 'userdata');
  let dirs = [];
  try {
    dirs = fs.readdirSync(ud, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d+$/.test(d.name));
  } catch { return out; }
  for (const d of dirs) {
    const uid = Number(d.name);
    if (!uid) continue;
    try {
      const file = path.join(ud, d.name, 'config', 'licensecache');
      const st = fs.statSync(file);
      if (!st.isFile() || !st.size) continue;
      const enc = fs.readFileSync(file);
      const rand = makeSteamRandom(uid);
      const dec = Buffer.alloc(enc.length);
      for (let i = 0; i < enc.length; i++) dec[i] = enc[i] ^ rand();
      let ids = [];
      try { ids = parseLicenseBlob(dec); } catch { ids = []; }
      out.set(uid, ids);
    } catch { /* skip unreadable account */ }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  packageinfo.vdf (package id -> appids)                                     */
/* -------------------------------------------------------------------------- */

function readPackageInfo(steamRoot) {
  const packages = new Map();
  let buf;
  try { buf = fs.readFileSync(path.join(steamRoot, 'appcache', 'packageinfo.vdf')); } catch { return packages; }
  if (buf.length < 8) return packages;
  const magic = buf.readUInt32LE(0);
  let header = 0;
  if (magic === 0x06565528) header = 36; // package id + sha1 + change + token
  else if (magic === 0x06565527) header = 28; // package id + sha1 + change
  else return packages;

  let pos = 8;
  const cstr = (p) => {
    const end = buf.indexOf(0, p);
    if (end < 0) throw new Error('EOF');
    return [buf.toString('utf8', p, end), end + 1];
  };
  const value = (type) => {
    if (type === 0x00) return object();
    if (type === 0x01) { const [v, np] = cstr(pos); pos = np; return v; }
    if (type === 0x02) { const v = buf.readInt32LE(pos); pos += 4; return v; }
    if (type === 0x03) { const v = buf.readFloatLE(pos); pos += 4; return v; }
    if (type === 0x04 || type === 0x06) { const v = buf.readUInt32LE(pos); pos += 4; return v; }
    if (type === 0x07 || type === 0x0a) { const v = buf.readBigUInt64LE(pos); pos += 8; return Number(v); }
    if (type === 0x05) {
      let e = pos;
      while (e + 1 < buf.length && (buf[e] !== 0 || buf[e + 1] !== 0)) e += 2;
      const v = buf.toString('utf16le', pos, e);
      pos = e + 2;
      return v;
    }
    throw new Error('KV type ' + type);
  };
  const object = () => {
    const out = {};
    for (;;) {
      if (pos >= buf.length) throw new Error('EOF');
      const type = buf[pos++];
      if (type === 0x08) return out;
      const [key, np] = cstr(pos);
      pos = np;
      out[key] = value(type);
    }
  };

  for (let n = 0; n < 200000 && pos + header + 4 <= buf.length; n++) {
    const pkgId = buf.readUInt32LE(pos);
    if (pkgId === 0xffffffff) break;
    pos += header;
    let obj;
    try { obj = object(); } catch { break; }
    const block = obj[String(pkgId)] || obj;
    const appids = block && block.appids && typeof block.appids === 'object' ? block.appids : null;
    if (pkgId !== 0 && appids) {
      const list = [];
      for (const v of Object.values(appids)) {
        const id = Number(v);
        if (Number.isInteger(id) && id > 0) list.push(id);
      }
      if (list.length) packages.set(pkgId, { appids: list });
    }
  }
  return packages;
}

/**
 * App ids reachable from the licenses of every account signed in on this PC.
 * Returned per-account as Map steamId32 -> Set<appid>, plus a union map.
 */
function readLicensedApps(steamRoot) {
  const licenses = readSteamLicenses(steamRoot);
  const packages = readPackageInfo(steamRoot);
  const perAccount = new Map();
  const all = new Set();
  for (const [uid, pkgIds] of licenses) {
    const set = new Set();
    for (const pid of pkgIds) {
      if (!pid) continue;
      const pkg = packages.get(pid);
      if (!pkg) continue;
      for (const appid of pkg.appids) { set.add(appid); all.add(appid); }
    }
    perAccount.set(uid, set);
  }
  return { perAccount, all };
}

/* -------------------------------------------------------------------------- */
/*  Local library cache artwork + app list                                     */
/* -------------------------------------------------------------------------- */

function walkFiles(dir, depth, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isFile()) out.push({ name: ent.name.toLowerCase(), full });
    else if (ent.isDirectory() && depth > 0) walkFiles(full, depth - 1, out);
  }
}

function pickArt(files) {
  // Prefer the highest-quality variants Steam keeps on disk.
  const order = {
    cover: ['library_600x900.jpg', 'library_capsule.jpg', 'library_header.jpg', 'header.jpg'],
    hero: ['library_hero.jpg', 'library_header.jpg', 'header.jpg'],
    art: ['library_hero.jpg', 'library_hero_blur.jpg', 'library_header.jpg', 'header.jpg'],
  };
  const byName = new Map();
  for (const f of files) if (!byName.has(f.name)) byName.set(f.name, f.full);
  const out = {};
  for (const kind of Object.keys(order)) {
    for (const name of order[kind]) {
      if (byName.has(name)) { out[kind] = byName.get(name); break; }
    }
  }
  if (!out.art && out.hero) out.art = out.hero;
  if (!out.cover && out.art) out.cover = out.art;
  if (!out.hero && out.art) out.hero = out.art;
  if (!Object.keys(out).length) return null;
  return out;
}

function readAppArt(appDir) {
  const files = [];
  walkFiles(appDir, 1, files);
  return pickArt(files);
}

/** Artwork for one app from appcache/librarycache/<appid>. */
function findLocalSteamArt(steamRoot, appid) {
  if (!steamRoot || !appid) return null;
  try {
    const dir = path.join(steamRoot, 'appcache', 'librarycache', String(appid));
    if (!fs.existsSync(dir)) return null;
    return readAppArt(dir);
  } catch { return null; }
}

/**
 * Reads every game in this PC's Steam library cache.
 * Returns { apps: [{ appid, name, art }], artIndex: { [appid]: art } }.
 */
function readLocalSteamLibrary(steamRoot) {
  const apps = [];
  const artIndex = {};
  if (!steamRoot) return { apps, artIndex };
  const cacheDir = path.join(steamRoot, 'appcache', 'librarycache');
  let dirs = [];
  try {
    dirs = fs.readdirSync(cacheDir, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d+$/.test(d.name));
  } catch { return { apps, artIndex }; }
  let info = new Map();
  try { info = readSteamAppInfo(steamRoot); } catch { info = new Map(); }

  for (const d of dirs) {
    const appid = Number(d.name);
    if (!appid) continue;
    const art = readAppArt(path.join(cacheDir, d.name));
    if (!art) continue;
    artIndex[appid] = art;
  }

  for (const d of dirs) {
    const appid = Number(d.name);
    const a = info.get(appid);
    if (!a || !a.name) continue;
    if (!/^game$/i.test(a.type || '')) continue; // games only, not DLC/tools/demos/software
    if (a.parent) continue; // demo / beta of another app
    if (a.oslist && !/windows/i.test(a.oslist)) continue;
    const name = String(a.name).replace(/\s+/g, ' ').trim();
    if (!name) continue;
    if (EXTRA_SKIP_RE.test(name)) continue;
    const art = artIndex[appid];
    if (!art) continue; // Steam downloads art for the games its library shows
    apps.push({ appid, name, art });
  }
  apps.sort((x, y) => x.name.localeCompare(y.name, 'en', { sensitivity: 'base' }));
  return { apps, artIndex };
}

module.exports = {
  readSteamLicenses,
  readPackageInfo,
  readLicensedApps,
  findLocalSteamArt,
  readLocalSteamLibrary,
  _internal: { makeSteamRandom, parseLicenseBlob, protobufFields },
};
