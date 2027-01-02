'use strict';

const path = require('node:path').win32;
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { normalize, gameFolder } = require('./library');

// No command lines, window titles or process list are saved.
async function runningPaths() {
  const command = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId',
    'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } | ForEach-Object { if ($_.Path) { $_.Path } }',
  ].join('; ');
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await promisify(execFile)(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: 12000, maxBuffer: 4 * 1024 * 1024 });
  const files = stdout.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (!files.length) throw new Error('Could not read active game paths');
  return new Set(files);
}

const helper = /^(?:steam|steamwebhelper|epicgameslauncher|epicwebhelper|galaxyclient|riotclientservices|upc|ubisoftconnect|eadesktop|battle\.net|unitycrashhandler\d*|crashreportclient|easyanticheat.*|beservice.*|unins\d*|uninstall.*|setup|dxsetup|vc_redist.*|cefsharp\.browsersubprocess|riftline)\.exe$/i;

function matchGames(games, files) {
  const matches = new Map();
  const exact = new Map();
  const folders = new Map();
  for (const g of games) {
    if (!g.installed || g.hidden) continue;
    const exe = normalize(g.exe || g.launch?.exe);
    const dir = gameFolder(g);
    if (exe.endsWith('.exe') && !exact.has(exe)) exact.set(exe, g);
    if (dir && !folders.has(dir)) folders.set(dir, g);
  }
  for (const file of files) {
    const exe = normalize(file);
    const base = path.basename(exe);
    if (!base.endsWith('.exe') || helper.test(base)) continue;
    let game = exact.get(exe);
    if (!game && !/(crash|redist|updater|unins|anticheat|launcher|helper|overlay|reporter|service)/i.test(base)) {
      let dir = path.dirname(exe);
      while (dir !== path.dirname(dir)) {
        game = folders.get(dir);
        if (game) break;
        dir = path.dirname(dir);
      }
    }
    if (game) matches.set(game.id, game);
  }
  return matches;
}

function recordLaunch(history, id, now, inApp = true) {
  const prev = history[id] || {};
  history[id] = { ...prev, pendingLaunch: inApp ? now : null, lastPlayed: now, launches: (prev.launches || 0) + 1,
    sessions: [...(Array.isArray(prev.sessions) ? prev.sessions.slice(-29) : []), now] };
}

// Keep launcher totals and local observations separate. An imported total may
// already include a tracked session, so it must never be summed a second time.
function minutes(game, h) {
  return Math.max(game.playtimeMinutes || 0, (h?.baseMinutes || 0) + (h?.trackedMs || 0) / 60000);
}

function createTracker() {
  const active = new Map();
  let lastWrite = 0;
  function tick(games, paths, history, now) {
    const playing = matchGames(games, paths);
    let changed = false;
    for (const [id, session] of active) {
      const delta = session.tick == null ? 0 : now - session.tick;
      const h = history[id];
      if (h && delta > 0 && delta < 45000) {
        h.trackedMs = (h.trackedMs || 0) + delta;
        h.lastPlayed = now;
      }
      session.tick = now;
      if (!playing.has(id)) {
        active.delete(id);
        changed = true;
      }
    }
    for (const [id, g] of playing) {
      if (active.has(id)) continue;
      const pending = history[id]?.pendingLaunch;
      if (!pending || now < pending || now - pending > 90000) recordLaunch(history, id, now, false);
      const h = history[id];
      delete h.pendingLaunch;
      h.baseMinutes = Math.max(h.baseMinutes || 0, (g.playtimeMinutes || 0) - (h.trackedMs || 0) / 60000);
      active.set(id, { id, title: g.title, start: now, tick: now });
      changed = true;
    }
    if (active.size && now - lastWrite >= 60000) changed = true;
    if (changed) lastWrite = now;
    return { changed, current: [...active.values()].at(-1) || null };
  }
  return { tick, active };
}

module.exports = { runningPaths, matchGames, createTracker, recordLaunch, minutes };
