'use strict';

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');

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

function gameKey(g) { return titleKey(g.title) || 'id:' + g.id; }
function isArtFile(name) { return typeof name === 'string' && /^[0-9a-f-]{36}\.png$/.test(name); }

function defaults() {
  return ['Racing', 'Multiplayer', 'Story Games', 'Backlog', 'Completed']
    .map(name => ({ id: randomUUID(), name, games: [] }));
}

function changeCollection(collections, { action, id, name, key }) {
  const list = collections.map(c => ({ ...c, games: c.games.slice() }));
  const item = list.find(c => c.id === id);
  if (action !== 'create' && !item) throw new Error('Collection no longer exists.');
  if (action === 'create' || action === 'rename') {
    const label = String(name || '').trim().replace(/\s+/g, ' ');
    if (!label || label.length > 40) throw new Error('Choose a name of 1 to 40 characters.');
    if (list.some(c => (action === 'create' || c !== item) && c.name.toLowerCase() === label.toLowerCase())) {
      throw new Error('That name is already in use.');
    }
    if (action === 'create') list.push({ id: randomUUID(), name: label, games: key ? [key] : [] });
    else item.name = label;
  } else if (action === 'delete') return list.filter(c => c !== item);
  else if (action === 'toggle' && key) {
    item.games = item.games.includes(key) ? item.games.filter(k => k !== key) : [...item.games, key];
  } else throw new Error('Choose a collection or game.');
  return list;
}

function normalize(file) {
  return file ? path.win32.normalize(file).replace(/\\+$/, '').toLowerCase() : '';
}

// Never recursively measure the parent of a user-selected file or shortcut.
function gameFolder(game) {
  if (game.custom || !game.installDir) return '';
  const dir = normalize(game.installDir);
  if (!/^[a-z]:\\.+/.test(dir)) return '';
  if (/^[a-z]:\\(windows|program files( \(x86\))?|users(\\[^\\]+)?|games|xboxgames|programdata|steamapps\\common)$/i.test(dir)) return '';
  return dir;
}

function storageRows(games) {
  const paths = new Map();
  for (const game of games) {
    if (!game.installed || game.hidden) continue;
    const dir = gameFolder(game);
    const location = dir || normalize(game.exe || game.installDir);
    const key = location || 'unknown-' + game.id;
    const size = Math.max(0, Number(game.sizeBytes) || 0);
    const row = paths.get(key);
    if (row) {
      row.bytes = Math.max(row.bytes, size);
      continue;
    }
    paths.set(key, {
      id: game.id, name: game.title, launcher: game.launcherName || game.launcher,
      drive: /^[a-z]:/.test(location) ? location.slice(0, 2).toUpperCase() : 'Other',
      bytes: size, dir, canMeasure: Boolean(dir), location: game.installDir || game.exe || '',
    });
  }
  return [...paths.values()];
}

async function measure(root) {
  const stack = [root];
  let bytes = 0;
  try {
    while (stack.length) {
      const folder = stack.pop();
      const stat = await fs.lstat(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      const entries = await fs.readdir(folder, { withFileTypes: true });
      for (const entry of entries) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) stack.push(file);
        else if (entry.isFile()) bytes += (await fs.stat(file)).size;
      }
    }
    return bytes;
  } catch { return null; }
}

async function storage(games, measureMissing = false) {
  const rows = storageRows(games);
  const names = new Set(rows.map(row => row.drive));
  // Probe drive roots only. Include available drives even if they have no games.
  const drives = await Promise.all(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', async letter => {
    const name = letter + ':';
    try {
      const stat = await fs.statfs(name + '\\');
      if (stat.blocks) return { name, total: stat.blocks * stat.bsize, free: stat.bavail * stat.bsize };
    } catch { /* Not mounted or unavailable. */ }
    return names.has(name) ? { name } : null;
  }));
  if (names.has('Other')) drives.push({ name: 'Other' });
  if (measureMissing) {
    for (const row of rows) {
      if (row.bytes || !row.dir) continue;
      row.bytes = await measure(row.dir);
      row.measured = row.bytes != null;
    }
  }
  rows.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return { drives: drives.filter(Boolean), rows };
}

async function saveArtwork(root, source, nativeImage) {
  const input = await fs.stat(source);
  if (!input.isFile() || input.size > 25 * 1024 * 1024) throw new Error('Choose an image under 25 MB.');
  let image = nativeImage.createFromBuffer(await fs.readFile(source));
  if (image.isEmpty()) throw new Error('Choose a valid PNG or JPEG image.');
  const { width, height } = image.getSize();
  if (Math.max(width, height) > 2560) image = image.resize(width > height ? { width: 2560 } : { height: 2560 });
  const name = randomUUID() + '.png';
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, name), image.toPNG(), { flag: 'wx' });
  return name;
}

module.exports = { gameKey, isArtFile, defaults, changeCollection, normalize, gameFolder, storageRows, storage, measure, saveArtwork };
