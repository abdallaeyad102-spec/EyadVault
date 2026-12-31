'use strict';

/**
 * Minimal reader for Steam's local app metadata cache.
 *
 * New Steam clients (Nov 2026+) shard app info into appcache/appinfo/appinfo_XX.vdf
 * files (format magic 0x0756442A). Older clients keep a single appinfo.vdf
 * (magic 0x07564429) with a shared string table. Both are binary KeyValues;
 * the sharded format replaces keys with indexes into a per-file key table.
 *
 * We only need a few fields per app (name, type, parent, ...) to turn Steam's
 * local library asset cache into a list of games the user owns.
 */

const fs = require('node:fs');
const path = require('node:path');

const SHARD_MAGIC = 0x0756442a;
const STRING_TABLE_MAGIC = 0x07564429;

class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos || 0;
  }
  remaining() { return this.buf.length - this.pos; }
  u8() {
    if (this.pos >= this.buf.length) throw new Error('EOF');
    return this.buf[this.pos++];
  }
  u32() {
    if (this.pos + 4 > this.buf.length) throw new Error('EOF');
    const v = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  i32() {
    if (this.pos + 4 > this.buf.length) throw new Error('EOF');
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  f32() {
    if (this.pos + 4 > this.buf.length) throw new Error('EOF');
    const v = this.buf.readFloatLE(this.pos);
    this.pos += 4;
    return v;
  }
  u64() {
    if (this.pos + 8 > this.buf.length) throw new Error('EOF');
    const v = this.buf.readBigUInt64LE(this.pos);
    this.pos += 8;
    return v;
  }
  skip(n) {
    this.pos += n;
    if (this.pos > this.buf.length) throw new Error('EOF');
  }
  cstring() {
    const end = this.buf.indexOf(0, this.pos);
    if (end < 0) throw new Error('EOF');
    const s = this.buf.toString('utf8', this.pos, end);
    this.pos = end + 1;
    return s;
  }
  /** Key is a uint32 index into a string table, or an inline cstring when no table is used. */
  key(useTable) {
    if (useTable) return useTable(this.u32());
    return this.cstring();
  }
  /** Reads a binary KeyValues value of a known type byte. Objects are returned as plain objects. */
  value(type, useTable, depth = 0) {
    if (depth > 64) throw new Error('KV too deep');
    switch (type) {
      case 0x00: return this.object(useTable, depth + 1);
      case 0x01: return this.cstring();
      case 0x02: return this.i32();
      case 0x03: return this.f32();
      case 0x04: return this.u32();
      case 0x05: {
        // UTF-16LE null-terminated string
        let end = this.pos;
        while (end + 1 < this.buf.length && (this.buf[end] !== 0 || this.buf[end + 1] !== 0)) end += 2;
        const s = this.buf.toString('utf16le', this.pos, end);
        this.pos = end + 2;
        return s;
      }
      case 0x06: return this.u32(); // colour
      case 0x07: return this.u64();
      case 0x08: return undefined; // end marker (handled by object loop)
      case 0x09: this.skip(8); return undefined;
      case 0x0a: this.skip(8); return undefined;
      default:
        throw new Error('Unknown KV type 0x' + type.toString(16));
    }
  }
  /** Reads key/value pairs until a 0x08 end marker. Returns a plain object. */
  object(useTable, depth = 0) {
    const out = {};
    for (;;) {
      const type = this.u8();
      if (type === 0x08) return out;
      if (type === 0x00) {
        const k = this.key(useTable);
        out[k] = this.object(useTable, depth + 1);
      } else {
        const k = this.key(useTable);
        const v = this.value(type, useTable, depth + 1);
        if (v !== undefined) out[k] = v;
      }
    }
  }
}

function splitStrings(buf) {
  const out = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      out.push(buf.toString('utf8', start, i));
      start = i + 1;
    }
  }
  return out;
}

function readKvBlob(buf, start, end, lookup) {
  const r = new Reader(buf, start);
  const type = r.u8();
  if (type === 0x00) {
    // Root object's key ("appinfo") is present in the stream but we only need its contents.
    r.key(lookup);
    const obj = r.object(lookup, 0);
    return { obj, pos: r.pos };
  }
  // Rare: root may be a self-describing wrapper; fall back to the generic value reader.
  r.pos = start;
  const v = r.value(type, lookup, 0);
  return { obj: v && typeof v === 'object' ? v : {}, pos: r.pos };
}

/** Parses a single shard file (magic 0x0756442A). Returns [{appid, obj}] */
function parseShard(buf) {
  if (buf.length < 44 || buf.readUInt32LE(0) !== SHARD_MAGIC) return [];
  const appCount = buf.readUInt32LE(16);
  const indexSize = buf.readUInt32LE(20);
  const keyCount = buf.readUInt32LE(24);
  const keyTableSize = buf.readUInt32LE(28);
  const keysStart = 44 + indexSize;
  const dataStart = keysStart + keyTableSize;
  if (dataStart > buf.length || appCount > 100000) return [];
  const keys = [];
  {
    let p = keysStart;
    for (let i = 0; i < keyCount && p < keysStart + keyTableSize; i++) {
      const end = buf.indexOf(0, p);
      if (end < 0) break;
      keys.push(buf.toString('utf8', p, end));
      p = end + 1;
    }
  }
  const useTable = (idx) => (idx < keys.length ? keys[idx] : '');
  const entries = [];
  let pos = 44;
  for (let i = 0; i < appCount; i++) {
    if (pos + 16 > 44 + indexSize) break;
    const appid = buf.readUInt32LE(pos);
    const dataOffset = buf.readUInt32LE(pos + 4);
    const dataSize = buf.readUInt32LE(pos + 8);
    const summarySize = buf.readUInt32LE(pos + 12);
    pos += 16 + summarySize;
    const start = dataStart + dataOffset + 20; // skip the binary VDF SHA-1
    const end = Math.min(buf.length, dataStart + dataOffset + dataSize);
    if (start >= end) continue;
    try {
      const { obj } = readKvBlob(buf, start, end, useTable);
      const root = obj && obj.appinfo && typeof obj.appinfo === 'object' ? obj.appinfo : obj;
      if (root && typeof root === 'object') entries.push({ appid, obj: root });
    } catch { /* skip malformed entries */ }
  }
  return entries;
}

/** Parses a legacy single appinfo.vdf (magic 0x07564429, with string table). Returns [{appid, obj}] */
function parseLegacy(buf) {
  if (buf.length < 16 || buf.readUInt32LE(0) !== STRING_TABLE_MAGIC) return [];
  const tableOffset = Number(buf.readBigInt64LE(8));
  let keys = null;
  if (tableOffset > 16 && tableOffset + 4 <= buf.length) {
    const count = buf.readUInt32LE(tableOffset);
    const rest = buf.subarray(tableOffset + 4);
    keys = splitStrings(rest).slice(0, count);
  }
  const useTable = keys ? (idx) => (idx < keys.length ? keys[idx] : '') : null;
  const entries = [];
  let pos = 16;
  for (let n = 0; n < 500000 && pos + 8 <= buf.length; n++) {
    const appid = buf.readUInt32LE(pos);
    if (appid === 0) break;
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    const end = Math.min(buf.length, start + size);
    pos = start + size;
    // Each app blob: state(4) updated(4) token(8) sha1(20) change(4) binSha1(20) then binary VDF
    const kvStart = start + 4 + 4 + 8 + 20 + 4 + 20;
    if (kvStart >= end) continue;
    try {
      const { obj } = readKvBlob(buf, kvStart, end, useTable);
      const root = obj && obj.appinfo && typeof obj.appinfo === 'object' ? obj.appinfo : obj;
      if (root && typeof root === 'object') entries.push({ appid, obj: root });
    } catch { /* skip */ }
  }
  return entries;
}

/**
 * Reads every appinfo shard under `<steamRoot>/appcache/appinfo/` (or the legacy
 * `appcache/appinfo.vdf`). Returns a Map appid -> { name, type, parent, oslist, releaseState, exfgls }.
 */
function readSteamAppInfo(steamRoot) {
  const apps = new Map();
  const dir = path.join(steamRoot, 'appcache', 'appinfo');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /^appinfo_[0-9a-f]+\.vdf$/i.test(f));
  } catch { files = []; }
  const add = (entries) => {
    for (const { appid, obj } of entries) {
      if (obj.appid !== undefined && !appid) appid = Number(obj.appid);
      const common = obj.common && typeof obj.common === 'object' ? obj.common : {};
      apps.set(Number(appid), {
        appid: Number(appid),
        name: typeof common.name === 'string' ? common.name : '',
        type: typeof common.type === 'string' ? common.type : '',
        parent: common.parent !== undefined ? Number(common.parent) : 0,
        oslist: typeof common.oslist === 'string' ? common.oslist : '',
        releaseState: common.ReleaseState !== undefined ? Number(common.ReleaseState) : null,
        exfgls: common.exfgls !== undefined ? Number(common.exfgls) : 0,
        sectionType: obj.section_type !== undefined ? Number(obj.section_type) : 0,
      });
    }
  };
  for (const f of files) {
    try {
      add(parseShard(fs.readFileSync(path.join(dir, f))));
    } catch { /* skip bad shard */ }
  }
  if (!apps.size) {
    try {
      const legacy = path.join(steamRoot, 'appcache', 'appinfo.vdf');
      if (fs.existsSync(legacy)) add(parseLegacy(fs.readFileSync(legacy)));
    } catch { /* ignore */ }
  }
  return apps;
}

module.exports = { readSteamAppInfo, parseShard, parseLegacy, splitStrings };
