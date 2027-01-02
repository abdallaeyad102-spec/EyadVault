'use strict';

/**
 * EyadVault library scanner.
 *
 * Pure Node.js (no Electron APIs) so it can be tested from the command line.
 * Detects installed games from Steam, Epic Games, GOG, EA app, Ubisoft Connect,
 * Battle.net, Riot Client, Xbox / Microsoft Store and a few popular standalone
 * games, plus any custom folders the user adds.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { parseVDF } = require('./vdf');
const steamlocal = require('./steamlocal');
const epiclocal = require('./epiclocal');

const PF = process.env.ProgramFiles || 'C:\\Program Files';
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const PROGRAM_DATA = process.env.ProgramData || 'C:\\ProgramData';
const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const USER_PROFILE = process.env.USERPROFILE || os.homedir();

const LAUNCHER_META = {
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

const STEAM_SKIP_APPIDS = new Set([
  228980, // Steamworks Common Redistributables
  1070560, 1391110, 1628350, 2180100, 1887720, 1493710, 858280, // runtimes / Proton
]);
const STEAM_SKIP_RE = /^(Steamworks Common Redistributables|Steam Linux Runtime|Proton \d|SteamVR|Steam Link|Steam Controller Configs)/i;

/* -------------------------------------------------------------------------- */
/*  Small filesystem / process helpers                                         */
/* -------------------------------------------------------------------------- */

function cleanPath(p) {
  if (!p) return '';
  let n = path.win32.normalize(String(p).trim().replace(/^"+|"+$/g, '').replace(/\//g, '\\'));
  if (n.length > 3) n = n.replace(/\\+$/, '');
  if (/^[a-z]:/.test(n)) n = n[0].toUpperCase() + n.slice(1);
  return n;
}

function exists(p) {
  try { return fs.existsSync(p); } catch { return false; }
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}
function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function readDirSafe(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; }
}
function baseName(p) {
  return path.win32.basename(cleanPath(p));
}

function execFileP(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 12000, maxBuffer: 16 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stdout, stderr }));
      else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/* -------------------------------------------------------------------------- */
/*  Registry helpers                                                           */
/* -------------------------------------------------------------------------- */

function parseRegValueLine(line) {
  const trimmed = line.replace(/\s+$/, '');
  if (!trimmed) return null;
  const m = trimmed.match(/^\s+(\S.*?)\s{2,}(REG_[A-Z0-9_]+)\s{2,}(.*)$/);
  if (m) return { name: m[1].trim(), type: m[2], data: m[3].replace(/\s+$/, '') };
  const m2 = trimmed.match(/^\s+(\S.*?)\s{2,}(REG_[A-Z0-9_]+)\s*$/);
  if (m2) return { name: m2[1].trim(), type: m2[2], data: '' };
  return null;
}

async function regQuery(key) {
  try {
    const { stdout } = await execFileP('reg.exe', ['query', key], { encoding: 'utf8' });
    const values = {};
    const subkeys = [];
    let first = true;
    for (const raw of stdout.split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      if (!line) continue;
      if (/^HKEY_/.test(line)) {
        if (!first) subkeys.push(line);
        first = false;
        continue;
      }
      const v = parseRegValueLine(line);
      if (v) values[v.name] = v.data;
    }
    if (!Object.keys(values).length && !subkeys.length) return null;
    return values;
  } catch {
    return null;
  }
}

async function regDumpTree(rootKey) {
  try {
    const { stdout } = await execFileP('reg.exe', ['query', rootKey, '/s'], { encoding: 'utf8' });
    const map = new Map();
    let current = null;
    for (const raw of stdout.split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      if (!line) continue;
      if (/^HKEY_/.test(line)) {
        current = {};
        map.set(line, current);
        continue;
      }
      if (!current) continue;
      const v = parseRegValueLine(line);
      if (v) current[v.name] = v.data;
    }
    return map;
  } catch {
    return null;
  }
}

function directChildren(tree, rootKey) {
  const out = [];
  if (!tree) return out;
  const prefix = rootKey.toLowerCase() + '\\';
  for (const [key, values] of tree) {
    const lower = key.toLowerCase();
    if (!lower.startsWith(prefix)) continue;
    const rest = key.slice(rootKey.length + 1);
    if (rest.includes('\\')) continue;
    out.push({ key, name: rest, values });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Executable discovery (for launchers that only give us a folder)            */
/* -------------------------------------------------------------------------- */

const BAD_EXE_RE = /^(unins\d+|uninstall.*|vcredist.*|vc_redist.*|dxsetup|dxwebsetup|dotnet.*|directx.*|eac.*|easyanticheat.*|crashreport.*|crashhandler.*|crashpad.*|notification_helper|createdump|setup|install|update|updater|cleanup|repair|ue4prereqsetup.*|ueprereqsetup.*|.*crashhandler.*|.*crashreporter.*|.*errorreporter.*|.*helper\.exe|.*eac_launcher.*)\.exe$/i;

function collectExes(rootDir, maxDepth = 2, limit = 400) {
  const out = [];
  if (!isDir(rootDir)) return out;
  const skipDirs = /^(redist|redistributables|_commonredist|__installer|installers?|directx|dotnet|vcredist|easyanticheat|eac|anticheat|engine|tools?|sdk|crashreportclient|crashreporter|logs?|cache|saves?|data|support|thirdparty|locales?|content)$/i;
  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length && out.length < limit) {
    const { dir, depth } = queue.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (out.length >= limit) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth && !skipDirs.test(ent.name)) queue.push({ dir: full, depth: depth + 1 });
      } else if (/\.exe$/i.test(ent.name) && !BAD_EXE_RE.test(ent.name)) {
        let size = 0;
        try { size = fs.statSync(full).size; } catch { /* ignore */ }
        out.push({ path: full, name: ent.name, rel: path.relative(rootDir, full), size });
      }
    }
  }
  return out;
}

function pickMainExe(dir, hints = []) {
  if (!dir || !isDir(dir)) return null;
  const exes = collectExes(dir, 2);
  if (!exes.length) return null;
  const tokens = hints
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !['the', 'and', 'edition', 'remastered', 'definitive', 'demo', 'launcher', 'game', 'pc', 'steam'].includes(t));
  let best = null;
  let bestScore = -Infinity;
  for (const x of exes) {
    const nameLower = x.name.toLowerCase();
    let score = 0;
    for (const t of tokens) if (nameLower.includes(t)) score += 50;
    score += Math.min(30, Math.log10(x.size + 1) * 3);
    if (/shipping\.exe$/i.test(x.name)) score += 10;
    if (/launcher\.exe$/i.test(x.name)) score -= 18;
    const depth = x.rel.split(path.sep).length;
    if (depth > 2) score -= 6;
    if (score > bestScore) { bestScore = score; best = x; }
  }
  return best ? best.path : null;
}

/* -------------------------------------------------------------------------- */
/*  Steam                                                                      */
/* -------------------------------------------------------------------------- */

function steamArt(appid) {
  return {
    coverCandidates: [`https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`],
    heroCandidates: [
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_hero.jpg`,
    ],
    artCandidates: [
      `https://store.akamai.steamstatic.com/images/storepagebackground/app/${appid}`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_hero.jpg`,
    ],
  };
}

async function scanSteam(ctx) {
  const foundRoots = [];
  const hkcu = await ctx.reg('HKCU\\Software\\Valve\\Steam');
  if (hkcu && hkcu.SteamPath) foundRoots.push(cleanPath(hkcu.SteamPath));
  const hklm = await ctx.reg('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam');
  if (hklm && hklm.InstallPath) foundRoots.push(cleanPath(hklm.InstallPath));
  foundRoots.push(path.win32.join(PF86, 'Steam'), path.win32.join(PF, 'Steam'));

  const root = foundRoots.find((p) => p && isDir(path.join(p, 'steamapps')));
  if (!root) return { detected: false, root: '', accounts: [], currentAccount: null, games: [] };

  // Accounts
  const accounts = [];
  const loginText = readText(path.join(root, 'config', 'loginusers.vdf'));
  if (loginText) {
    const users = parseVDF(loginText).users || {};
    for (const [steamId, v] of Object.entries(users)) {
      if (!v || typeof v !== 'object') continue;
      accounts.push({
        steamId,
        accountName: v.AccountName || '',
        personaName: v.PersonaName || v.AccountName || 'Steam user',
        autoLogin: v.AutoLogin === '1',
        timestamp: parseInt(v.timestamp || '0', 10) * 1000 || 0,
      });
    }
    accounts.sort((a, b) => (Number(b.autoLogin) - Number(a.autoLogin)) || (b.timestamp - a.timestamp));
  }
  const currentAccount = accounts.find((a) => a.autoLogin) || accounts[0] || null;

  // Library folders
  const libraryPaths = new Set([cleanPath(root)]);
  for (const rel of [path.join('config', 'libraryfolders.vdf'), path.join('steamapps', 'libraryfolders.vdf')]) {
    const text = readText(path.join(root, rel));
    if (!text) continue;
    const parsed = parseVDF(text).libraryfolders || {};
    for (const [key, val] of Object.entries(parsed)) {
      if (key === 'contentstatsid' || key === 'time_last_update_verified') continue;
      if (typeof val === 'string' && /^[A-Za-z]:[\\/]/.test(val)) libraryPaths.add(cleanPath(val));
      else if (val && typeof val === 'object' && val.path) libraryPaths.add(cleanPath(val.path));
    }
  }

  // Installed games from app manifests
  const games = [];
  const seen = new Set();
  for (const lib of libraryPaths) {
    const appsDir = path.win32.join(lib, 'steamapps');
    if (!isDir(appsDir)) continue;
    for (const ent of readDirSafe(appsDir)) {
      if (!ent.isFile() || !/^appmanifest_\d+\.acf$/i.test(ent.name)) continue;
      const text = readText(path.join(appsDir, ent.name));
      if (!text) continue;
      const state = parseVDF(text).AppState || parseVDF(text);
      const appid = String(state.appid || ent.name.match(/\d+/)[0]);
      const name = state.name || '';
      if (!name || STEAM_SKIP_APPIDS.has(Number(appid)) || STEAM_SKIP_RE.test(name)) continue;
      if (seen.has(appid)) continue;
      const installDir = path.win32.join(appsDir, 'common', state.installdir || '');
      const flags = parseInt(state.StateFlags || '0', 10);
      if (flags & (1 | 2048)) continue; // uninstalled / uninstalling
      const fullyInstalled = !flags || Boolean(flags & 4);
      const dirExists = Boolean(state.installdir) && isDir(installDir);
      if (!fullyInstalled) {
        // First-time install still in progress: keep the entry in the library
        // as not installed; EyadVault's install tracker shows live progress.
        seen.add(appid);
        games.push({
          id: `steam:${appid}`,
          title: name,
          launcher: 'steam',
          launcherName: 'Steam',
          installed: false,
          owned: true,
          steamAppId: Number(appid),
          installDir: dirExists ? installDir : '',
          exe: null,
          launch: { type: 'steam', appId: Number(appid), installOnly: true },
          sizeBytes: 0,
          lastPlayed: null,
          playtimeMinutes: null,
          canInstall: true,
          stateFlags: flags,
          account: currentAccount ? currentAccount.personaName : null,
          localArt: steamlocal.findLocalSteamArt(root, appid),
          ...steamArt(appid),
        });
        continue;
      }
      if (!dirExists) continue;
      // Guard against empty/stub folders that are not really installed.
      let entries = readDirSafe(installDir);
      if (!entries.length) continue;
      seen.add(appid);
      const size = parseInt(state.SizeOnDisk || '0', 10) || 0;
      const lastPlayed = parseInt(state.LastPlayed || '0', 10) * 1000 || null;
      games.push({
        id: `steam:${appid}`,
        title: name,
        launcher: 'steam',
        launcherName: 'Steam',
        installed: true,
        owned: true,
        steamAppId: Number(appid),
        installDir,
        exe: null,
        launch: { type: 'steam', appId: Number(appid) },
        sizeBytes: size,
        lastPlayed,
        playtimeMinutes: null,
        canInstall: false,
        stateFlags: flags,
        account: currentAccount ? currentAccount.personaName : null,
        localArt: steamlocal.findLocalSteamArt(root, appid),
        ...steamArt(appid),
      });
    }
  }

  // Owned-but-not-installed games from Steam's local library cache.
  let localSteam = { apps: [], artIndex: {} };
  try {
    const local = steamlocal.readLocalSteamLibrary(root);
    const appids = local.apps
      .filter((a) => !seen.has(String(a.appid))
        && !STEAM_SKIP_APPIDS.has(a.appid)
        && !STEAM_SKIP_RE.test(a.name))
      .map((a) => ({ appid: a.appid, name: a.name, art: a.art }));
    // Only keep art for apps that actually exist in the local library cache; this
    // also covers installed titles that Steam hasn't exposed through the CDN.
    localSteam = { apps: appids, artIndex: local.artIndex };
  } catch { /* local uninstalled discovery is best-effort */ }

  await ctx.recordLauncher('steam', { detected: true, path: root, account: currentAccount ? currentAccount.personaName : '' });
  return { detected: true, root, accounts, currentAccount, games, localSteam };
}

/* -------------------------------------------------------------------------- */
/*  Epic Games                                                                 */
/* -------------------------------------------------------------------------- */

function readEpicManifest(file) {
  const data = readJson(file);
  if (!data || typeof data !== 'object') return null;
  const installLocation = cleanPath(data.InstallLocation);
  const appName = data.AppName || data.MainGameAppName || '';
  const displayName = data.DisplayName || '';
  if (!appName || !displayName || !installLocation || !isDir(installLocation)) return null;
  if (data.bIsIncompleteInstall) return null;
  const launchExe = data.LaunchExecutable ? cleanPath(path.win32.join(installLocation, data.LaunchExecutable)) : '';
  const exe = launchExe && isFile(launchExe) ? launchExe : pickMainExe(installLocation, [displayName, appName]);
  if (!exe) return null;
  // DLC entries share the base game's install folder and have no launch executable.
  if (data.MainGameAppName && data.MainGameAppName !== data.AppName && !launchExe) return null;
  return {
    appName,
    displayName: displayName.replace(/\s*\(.*?\)\s*$/, (m) => m), // keep title as-is
    catalogNamespace: data.CatalogNamespace || data.CatalogItemId || '',
    catalogItemId: data.CatalogItemId || '',
    mainGameAppName: data.MainGameAppName || data.AppName || appName,
    installLocation,
    exe,
    sizeBytes: parseInt(data.InstallSize || '0', 10) || 0,
  };
}

async function scanEpic(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(LOCAL_APP_DATA, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'),
    path.join(PF, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'),
    path.join(PF86, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  if (!launcherPath) {
    const un = await ctx.uninstall;
    const hit = un.find((e) => /^Epic Games Launcher$/i.test(e.name));
    if (hit && hit.installLocation && isDir(hit.installLocation)) {
      launcherPath = path.join(hit.installLocation, 'EpicGamesLauncher.exe');
    }
  }

  // Epic launcher data: new EGLv2 root, registry override, then legacy location.
  let dataRoot = epiclocal.findEpicDataRoot(LOCAL_APP_DATA);
  if (!dataRoot) {
    try {
      const reg = await ctx.reg('HKCU\\Software\\Epic Games\\EpicGamesLauncher');
      const regPath = reg && reg.AppDataPath ? cleanPath(reg.AppDataPath) : '';
      if (regPath && isDir(regPath)) dataRoot = regPath;
    } catch { /* registry lookup is optional */ }
  }
  if (!dataRoot) {
    for (const p of [
      path.join(LOCAL_APP_DATA, 'com.epicgames.eglv2'),
      path.join(LOCAL_APP_DATA, 'EpicGamesLauncher'),
    ]) {
      if (isDir(p)) { dataRoot = p; break; }
    }
  }

  let localEpicData = { root: dataRoot, account: null, accounts: [], games: [], details: {} };
  try {
    localEpicData = epiclocal.readLocalEpicLibrary(dataRoot);
  } catch { /* local Epic cache is best-effort */ }
  const localByApp = new Map();
  const localByItem = new Map();
  for (const g of localEpicData.games || []) {
    if (g.appName) localByApp.set(String(g.appName).toLowerCase(), g);
    if (g.catalogItemId) localByItem.set(String(g.catalogItemId).toLowerCase(), g);
  }

  const manifestDirs = [
    path.join(PROGRAM_DATA, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'),
    path.join(LOCAL_APP_DATA, 'EpicGamesLauncher', 'Saved', 'Manifests'),
    path.join(LOCAL_APP_DATA, 'Epic Games', 'Launcher', 'Saved', 'Manifests'),
  ];
  const maps = new Map();

  for (const dir of manifestDirs) {
    for (const ent of readDirSafe(dir)) {
      if (!ent.isFile() || !/\.item$/i.test(ent.name)) continue;
      const m = readEpicManifest(path.join(dir, ent.name));
      if (!m) continue;
      const existing = maps.get(m.appName);
      // Prefer the manifest that points at the real game (not a DLC).
      if (!existing || (m.catalogNamespace && m.catalogItemId && (!existing.catalogItemId))) maps.set(m.appName, m);
    }
  }

  // LauncherInstalled.dat is written by the Epic launcher for every installed title.
  const installedDatPaths = [
    path.join(PROGRAM_DATA, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'),
    path.join(LOCAL_APP_DATA, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'),
  ];
  for (const datPath of installedDatPaths) {
    const dat = readJson(datPath);
    const list = dat && Array.isArray(dat.InstallationList) ? dat.InstallationList : [];
    for (const item of list) {
      if (!item || !item.AppName) continue;
      const installLocation = cleanPath(item.InstallLocation);
      if (!installLocation || !isDir(installLocation) || maps.has(item.AppName)) continue;
      const exe = pickMainExe(installLocation, [item.AppName]);
      if (!exe) continue;
      maps.set(item.AppName, {
        appName: item.AppName,
        displayName: item.AppName === 'Fortnite' ? 'Fortnite' : item.AppName.replace(/[_-]+/g, ' ').trim(),
        catalogNamespace: '',
        catalogItemId: '',
        mainGameAppName: item.AppName,
        installLocation,
        exe,
        sizeBytes: 0,
      });
    }
  }

  // New Epic Games Launcher (EGLv2) keeps its installed games in installations.jsonl.
  try {
    for (const inst of epiclocal.readInstallations(dataRoot)) {
      if (!inst.dir || !isDir(inst.dir)) continue;
      const local = localByApp.get(inst.appName.toLowerCase())
        || (inst.itemId && localByItem.get(inst.itemId.toLowerCase()))
        || null;
      const appName = inst.appName;
      if (!appName || maps.has(appName)) continue;
      const names = [local && local.title, inst.appName].filter(Boolean);
      let exe = inst.launchExecutable ? cleanPath(path.win32.join(inst.dir, inst.launchExecutable)) : '';
      if (!exe || !isFile(exe)) exe = pickMainExe(inst.dir, names);
      if (!exe) continue;
      maps.set(appName, {
        appName,
        displayName: (local && local.title) || path.win32.basename(inst.dir) || inst.appName.replace(/[_-]+/g, ' ').trim(),
        catalogNamespace: inst.namespace || (local && local.namespace) || '',
        catalogItemId: inst.itemId || (local && local.catalogItemId) || '',
        mainGameAppName: appName,
        installLocation: inst.dir,
        exe,
        sizeBytes: inst.sizeBytes || 0,
      });
    }
  } catch { /* installations.jsonl is best-effort */ }

  // Fallback: .egstore folders for games installed without any manifest.
  const epicRoots = new Set([
    path.join(PF, 'Epic Games'),
    path.join(PF86, 'Epic Games'),
    path.join(USER_PROFILE, 'Epic Games'),
  ]);
  for (const root of epicRoots) {
    for (const ent of readDirSafe(root)) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(root, ent.name);
      if (!isDir(path.join(dir, '.egstore'))) continue;
      const knownName = ent.name === 'Fortnite' ? 'Fortnite' : ent.name;
      if ([...maps.values()].some((m) => cleanPath(m.installLocation).toLowerCase() === cleanPath(dir).toLowerCase())) continue;
      const exe = ent.name === 'Fortnite'
        ? path.join(dir, 'FortniteGame', 'Binaries', 'Win64', 'FortniteClient-Win64-Shipping.exe')
        : pickMainExe(dir, [ent.name]);
      if (!isFile(exe)) continue;
      maps.set(knownName, {
        appName: knownName,
        displayName: knownName,
        catalogNamespace: knownName === 'Fortnite' ? 'fn' : '',
        catalogItemId: knownName === 'Fortnite' ? '4fe75bbc5a674f4f9b356b5c90567da5' : '',
        mainGameAppName: knownName,
        installLocation: dir,
        exe,
        sizeBytes: 0,
      });
    }
  }

  const games = [];
  const installedApps = new Set();
  for (const m of maps.values()) {
    const local = localByApp.get(String(m.appName || '').toLowerCase())
      || (m.catalogItemId && localByItem.get(String(m.catalogItemId).toLowerCase()))
      || null;
    const appName = m.appName || (local && local.appName) || '';
    if (!appName) continue;
    const ns = m.catalogNamespace || (local && local.namespace) || appName;
    const itemId = m.catalogItemId || (local && local.catalogItemId) || appName;
    const launchUrl = epiclocal.epicUri(ns, itemId, appName, 'launch');
    const fallbackUrl = `com.epicgames.launcher://apps/${encodeURIComponent(appName)}?action=launch&silent=true`;
    installedApps.add(String(appName).toLowerCase());
    games.push({
      id: `epic:${appName}`,
      title: (local && local.title) || m.displayName || appName,
      launcher: 'epic',
      launcherName: 'Epic Games',
      installed: true,
      owned: true,
      steamAppId: null,
      epicAppName: appName,
      installDir: m.installLocation,
      exe: m.exe,
      launch: {
        type: 'epic',
        url: launchUrl,
        fallbackUrl,
        exe: m.exe,
        appName,
        namespace: ns,
        catalogItemId: itemId,
      },
      sizeBytes: m.sizeBytes,
      lastPlayed: null,
      playtimeMinutes: local ? local.playtimeMinutes : null,
      playtimeTwoWeeks: 0,
      canInstall: false,
      coverCandidates: (local && local.coverCandidates) || [],
      heroCandidates: (local && local.heroCandidates) || [],
      artCandidates: (local && local.artCandidates) || [],
      localArt: (local && local.localArt) || null,
    });
  }

  const uninstalled = (localEpicData.games || [])
    .filter((g) => !installedApps.has(String(g.appName || '').toLowerCase()));
  const localEpic = {
    root: dataRoot,
    account: localEpicData.account || null,
    accounts: localEpicData.accounts || [],
    games: uninstalled,
    details: localEpicData.details || {},
  };

  const detected = Boolean(launcherPath) || Boolean(dataRoot)
    || isDir(path.join(PROGRAM_DATA, 'Epic')) || games.length > 0;
  await ctx.recordLauncher('epic', {
    detected,
    path: launcherPath,
    account: (localEpic.account && localEpic.account.displayName) || '',
  });
  return { detected, path: launcherPath, games, localEpic };
}

/* -------------------------------------------------------------------------- */
/*  GOG                                                                        */
/* -------------------------------------------------------------------------- */

async function scanGog(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(PF86, 'GOG Galaxy', 'GalaxyClient.exe'),
    path.join(PF, 'GOG Galaxy', 'GalaxyClient.exe'),
    path.join(LOCAL_APP_DATA, 'Programs', 'GOG Galaxy', 'GalaxyClient.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }

  const games = [];
  const seen = new Set();
  const trees = [
    await ctx.regTree('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games'),
    await ctx.regTree('HKCU\\Software\\GOG.com\\Games'),
  ];
  for (const tree of trees) {
    if (!tree) continue;
    for (const [key, values] of tree) {
      const id = key.split('\\').pop();
      if (!id || id.toLowerCase() === 'galaxy_client' || seen.has(id)) continue;
      const dir = cleanPath(values.path || values.workingDir || '');
      if (!dir || !isDir(dir)) continue;
      const exeName = values.exe || '';
      let exe = exeName ? path.win32.join(dir, exeName) : '';
      if (!exe || !isFile(exe)) exe = pickMainExe(dir, [values.gameName || id]);
      if (!exe) continue;
      seen.add(id);
      games.push({
        id: `gog:${id}`,
        title: values.gameName || id,
        launcher: 'gog',
        launcherName: 'GOG',
        installed: true,
        owned: true,
        installDir: dir,
        exe,
        launch: { type: 'exe', exe, args: [], cwd: path.win32.dirname(exe) },
        sizeBytes: 0,
        lastPlayed: null,
        playtimeMinutes: null,
        canInstall: false,
        coverCandidates: [],
        heroCandidates: [],
        artCandidates: [],
        gogId: id,
      });
    }
  }

  const detected = Boolean(launcherPath) || games.length > 0;
  await ctx.recordLauncher('gog', { detected, path: launcherPath, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  EA app                                                                     */
/* -------------------------------------------------------------------------- */

async function scanEa(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(LOCAL_APP_DATA, 'Electronic Arts', 'EA Desktop', 'EA Desktop.exe'),
    path.join(LOCAL_APP_DATA, 'Electronic Arts', 'EA Desktop', 'EA Desktop', 'EA Desktop.exe'),
    path.join(PF, 'Electronic Arts', 'EA Desktop', 'EA Desktop.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  if (!launcherPath) {
    for (const key of ['HKLM\\SOFTWARE\\WOW6432Node\\Electronic Arts\\EA Desktop', 'HKLM\\SOFTWARE\\Electronic Arts\\EA Desktop']) {
      const reg = await ctx.reg(key);
      const candidate = reg && (reg.ClientPath || reg.DesktopAppPath || (reg.InstallLocation ? path.join(reg.InstallLocation, 'EA Desktop.exe') : ''));
      if (candidate && isFile(candidate)) { launcherPath = candidate; break; }
    }
  }
  if (!launcherPath) {
    const un = await ctx.uninstall;
    if (un.some((e) => /^(EA app|EA Desktop|Origin)$/i.test(e.name))) {
      launcherPath = path.join(PF, 'Electronic Arts', 'EA Desktop', 'EA Desktop', 'EADesktop.exe');
    }
  }

  const games = [];
  const seen = new Set();
  const add = (title, dir, exe, extra = {}) => {
    if (!title || !dir || !isDir(dir)) return;
    const key = cleanPath(dir).toLowerCase();
    if (seen.has(key)) return;
    const finalExe = exe && isFile(exe) ? exe : pickMainExe(dir, [title]);
    if (!finalExe) return;
    seen.add(key);
    games.push({
      id: `ea:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title,
      launcher: 'ea',
      launcherName: 'EA app',
      installed: true,
      owned: true,
      installDir: dir,
      exe: finalExe,
      launch: { type: 'exe', exe: finalExe, args: [], cwd: path.win32.dirname(finalExe) },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: null,
      canInstall: false,
      coverCandidates: [],
      heroCandidates: [],
      artCandidates: [],
      ...extra,
    });
  };

  // Classic EA Games / Origin registry keys
  for (const root of ['HKLM\\SOFTWARE\\WOW6432Node\\EA Games', 'HKLM\\SOFTWARE\\EA Games', 'HKLM\\SOFTWARE\\WOW6432Node\\Origin Games', 'HKLM\\SOFTWARE\\Origin Games']) {
    const tree = await ctx.regTree(root);
    for (const child of directChildren(tree, root)) {
      const v = child.values;
      const title = v.DisplayName || v.displayName || child.name;
      const dir = cleanPath(v['Install Dir'] || v.InstallDir || v.InstallLocation || '');
      if (!dir) continue;
      if (/^EA (Core|Desktop|app|Updater)/i.test(title) || /EA Desktop|Origin$/i.test(dir)) continue;
      add(title, dir, '');
    }
  }

  // Uninstall entries published by EA (covers newer EA app installs)
  const un = await ctx.uninstall;
  for (const e of un) {
    if (!/^(Electronic Arts|EA Sports|EA Origin|EA)$/i.test(e.publisher) && !/^Electronic Arts/i.test(e.publisher)) continue;
    if (/EA app|Origin|EA Desktop|EA Core|AntiCheat|EABackgroundService/i.test(e.name)) continue;
    const dir = e.installLocation || (e.displayIcon ? path.win32.dirname(cleanPath(e.displayIcon.split(',')[0])) : '');
    if (!dir) continue;
    add(e.name, cleanPath(dir), '');
  }

  // Default install folders
  for (const root of [path.join(PF, 'EA Games'), path.join(PF86, 'Origin Games'), path.join(PF86, 'EA Games')]) {
    for (const ent of readDirSafe(root)) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(root, ent.name);
      add(ent.name.replace(/[™®]/g, '').trim(), dir, '');
    }
  }

  const detected = Boolean(launcherPath) || games.length > 0;
  await ctx.recordLauncher('ea', { detected, path: launcherPath, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  Ubisoft Connect                                                            */
/* -------------------------------------------------------------------------- */

async function scanUbisoft(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(PF86, 'Ubisoft', 'Ubisoft Game Launcher', 'UbisoftConnect.exe'),
    path.join(PF86, 'Ubisoft', 'Ubisoft Game Launcher', 'upc.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  const un = await ctx.uninstall;
  if (un.some((e) => /^Ubisoft Connect$/i.test(e.name))) {
    if (!launcherPath) launcherPath = path.join(PF86, 'Ubisoft', 'Ubisoft Game Launcher', 'UbisoftConnect.exe');
  }

  const games = [];
  const seen = new Set();

  // Registry installs written by Ubisoft Connect (HKLM\...\Ubisoft\Launcher\Installs\<id>)
  const installsRoot = 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs';
  const tree = await ctx.regTree(installsRoot);
  for (const child of directChildren(tree, installsRoot)) {
    const installId = child.name;
    const dir = cleanPath(child.values.InstallDir || child.values.InstallDir32 || '');
    if (!dir || !isDir(dir)) continue;
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    const exe = pickMainExe(dir, []);
    if (!exe) continue;
    // Try to find the marketing title from an uninstall entry with the same location.
    const match = un.find((e) => e.installLocation && cleanPath(e.installLocation).toLowerCase() === key && !/Ubisoft/i.test(e.name));
    const title = (match && match.name) || path.win32.basename(dir);
    seen.add(key);
    games.push({
      id: `ubisoft:${installId}`,
      title,
      launcher: 'ubisoft',
      launcherName: 'Ubisoft Connect',
      installed: true,
      owned: true,
      installDir: dir,
      exe,
      launch: { type: 'uplay', url: `uplay://launch/${installId}/0`, exe },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: null,
      canInstall: false,
      coverCandidates: [],
      heroCandidates: [],
      artCandidates: [],
      ubisoftId: installId,
    });
  }

  // Fallback: uninstall entries from Ubisoft (excluding the launcher / anti-cheat)
  for (const e of un) {
    if (!/ubisoft/i.test(e.publisher)) continue;
    if (/Ubisoft Connect|Ubisoft Game Launcher|Anti-Cheat|Ubisoft Connect Launcher|Ubisoft Connect Core/i.test(e.name)) continue;
    const dir = cleanPath(e.installLocation || '');
    if (!dir || !isDir(dir) || seen.has(dir.toLowerCase())) continue;
    const exe = pickMainExe(dir, [e.name]);
    if (!exe) continue;
    seen.add(dir.toLowerCase());
    games.push({
      id: `ubisoft:${e.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: e.name,
      launcher: 'ubisoft',
      launcherName: 'Ubisoft Connect',
      installed: true,
      owned: true,
      installDir: dir,
      exe,
      launch: { type: 'exe', exe, args: [], cwd: path.win32.dirname(exe) },
      sizeBytes: 0,
      lastPlayed: null,
      playtimeMinutes: null,
      canInstall: false,
      coverCandidates: [],
      heroCandidates: [],
      artCandidates: [],
    });
  }

  const detected = Boolean(launcherPath) || isDir(path.join(PF86, 'Ubisoft')) || games.length > 0;
  await ctx.recordLauncher('ubisoft', { detected, path: launcherPath, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  Battle.net                                                                 */
/* -------------------------------------------------------------------------- */

async function scanBattleNet(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(PF86, 'Battle.net', 'Battle.net Launcher.exe'),
    path.join(PF, 'Battle.net', 'Battle.net Launcher.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  if (!launcherPath) {
    const un = await ctx.uninstall;
    const hit = un.find((e) => /^Battle\.net$/i.test(e.name));
    if (hit && hit.installLocation) launcherPath = path.join(cleanPath(hit.installLocation), 'Battle.net Launcher.exe');
  }

  // Saved Battle.net account (local launcher config)
  let account = '';
  const cfg = readText(path.join(APPDATA, 'Battle.net', 'Battle.net.config'));
  if (cfg) {
    const json = (() => { try { return JSON.parse(cfg); } catch { return null; } })();
    if (json && json.Client && json.Client.SavedAccountNames) {
      const raw = String(json.Client.SavedAccountNames);
      account = raw.split(/[,;]/)[0].trim();
    }
  }

  const games = [];
  const bases = [PF86, PF, 'C:\\Games', 'D:\\Games', 'D:\\Program Files (x86)', 'D:\\Program Files'];
  const defs = [
    { title: 'Overwatch 2', product: 'Pro', dirs: ['Overwatch'], exes: ['_retail_\\Overwatch.exe'] },
    { title: 'World of Warcraft', product: 'WoW', dirs: ['World of Warcraft'], exes: ['_retail_\\Wow.exe', '_retail_\\WowClassic.exe', 'Wow.exe'] },
    { title: 'Diablo IV', product: 'Fen', dirs: ['Diablo IV'], exes: ['Diablo IV.exe', '_retail_\\Diablo IV.exe'] },
    { title: 'Diablo III', product: 'D3', dirs: ['Diablo III', 'Diablo III\\x64'], exes: ['Diablo III.exe', 'Diablo III64.exe'] },
    { title: 'Hearthstone', product: 'WTCG', dirs: ['Hearthstone'], exes: ['Hearthstone.exe'] },
    { title: 'StarCraft II', product: 'S2', dirs: ['StarCraft II'], exes: ['StarCraft II.exe', 'Support64\\SC2_x64.exe'] },
    { title: "Heroes of the Storm", product: 'Hero', dirs: ["Heroes of the Storm"], exes: ["Heroes of the Storm.exe", "Heroes of the Storm_x64.exe"] },
  ];
  for (const def of defs) {
    for (const base of bases) {
      for (const d of def.dirs) {
        const dir = path.win32.join(base, d);
        if (!isDir(dir)) continue;
        let exe = '';
        for (const rel of def.exes) {
          const candidate = path.win32.join(dir, rel);
          if (isFile(candidate)) { exe = candidate; break; }
        }
        if (!exe) continue;
        games.push({
          id: `battlenet:${def.product}`,
          title: def.title,
          launcher: 'battlenet',
          launcherName: 'Battle.net',
          installed: true,
          owned: true,
          installDir: dir,
          exe,
          launch: { type: 'battlenet', url: `battlenet://${def.product}`, exe },
          sizeBytes: 0,
          lastPlayed: null,
          playtimeMinutes: null,
          canInstall: false,
          coverCandidates: [],
          heroCandidates: [],
          artCandidates: [],
          account,
        });
        break;
      }
      if (games.some((g) => g.id === `battlenet:${def.product}`)) break;
    }
  }

  const detected = Boolean(launcherPath) || isDir(path.join(PF86, 'Battle.net')) || games.length > 0;
  await ctx.recordLauncher('battlenet', { detected, path: launcherPath, account });
  return { detected, games, account };
}

/* -------------------------------------------------------------------------- */
/*  Riot Games                                                                 */
/* -------------------------------------------------------------------------- */

async function scanRiot(ctx) {
  let riotRoot = '';
  for (const p of ['C:\\Riot Games', path.join(PF, 'Riot Games'), path.join(PF86, 'Riot Games')]) {
    if (isDir(path.join(p, 'Riot Client'))) { riotRoot = p; break; }
  }
  const clientDir = riotRoot ? path.join(riotRoot, 'Riot Client') : '';
  const clientExe = clientDir ? path.join(clientDir, 'RiotClientServices.exe') : '';
  const hasClient = Boolean(clientExe) && isFile(clientExe);

  const games = [];
  if (hasClient && riotRoot) {
    const defs = [
      { title: 'VALORANT', product: 'valorant', dirs: ['VALORANT'], exes: ['live\\VALORANT.exe', 'live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe'] },
      { title: 'League of Legends', product: 'league_of_legends', dirs: ['League of Legends'], exes: ['LeagueClient.exe', 'Game\\League of Legends.exe'] },
      { title: 'Legends of Runeterra', product: 'bacon', dirs: ['Legends of Runeterra'], exes: ['Legends of Runeterra.exe'] },
    ];
    for (const def of defs) {
      for (const d of def.dirs) {
        const dir = path.win32.join(riotRoot, d);
        if (!isDir(dir)) continue;
        let exe = '';
        for (const rel of def.exes) {
          const cand = path.win32.join(dir, rel);
          if (isFile(cand)) { exe = cand; break; }
        }
        if (!exe) continue;
        games.push({
          id: `riot:${def.product}`,
          title: def.title,
          launcher: 'riot',
          launcherName: 'Riot Games',
          installed: true,
          owned: true,
          installDir: dir,
          exe,
          launch: {
            type: 'riot',
            clientExe,
            product: def.product,
            patchline: 'live',
            exe,
          },
          sizeBytes: 0,
          lastPlayed: null,
          playtimeMinutes: null,
          canInstall: false,
          coverCandidates: [],
          heroCandidates: [],
          artCandidates: [],
        });
        break;
      }
    }
  }

  const detected = hasClient || isDir('C:\\Riot Games');
  await ctx.recordLauncher('riot', { detected, path: clientDir, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  Xbox / Microsoft Store (GDK installs under C:\XboxGames)                   */
/* -------------------------------------------------------------------------- */

function parseMicrosoftGameConfig(xml) {
  if (!xml) return null;
  const name = (xml.match(/<Identity[^>]*\bName="([^"]+)"/) || [])[1] || '';
  const displayName = (xml.match(/DefaultDisplayName="([^"]+)"/) || [])[1] || '';
  const exe = (xml.match(/<Executable[^>]*\bName="([^"]+)"/) || [])[1] || '';
  return { name, displayName, exe };
}

async function scanXbox(ctx) {
  const roots = ['C:\\XboxGames', 'D:\\XboxGames', 'E:\\XboxGames', path.join(PF, 'XboxGames'), path.join(PF86, 'XboxGames')].filter(isDir);
  const games = [];
  if (!roots.length) {
    await ctx.recordLauncher('xbox', { detected: false, path: '', account: '' });
    return { detected: false, games };
  }

  const startApps = await ctx.startApps();
  for (const root of roots) {
    for (const ent of readDirSafe(root)) {
      if (!ent.isDirectory()) continue;
      const folderName = ent.name;
      if (/^GameSave$/i.test(folderName)) continue;
      if (/DLC|Stub|Add-?on/i.test(folderName)) continue;
      const dir = path.join(root, folderName);
      const contentDir = path.join(dir, 'Content');
      const cfgPath = path.join(contentDir, 'MicrosoftGame.Config');
      if (!exists(cfgPath)) continue; // preloads / leftover folders have no launch config
      const cfg = parseMicrosoftGameConfig(readText(cfgPath));
      if (!cfg || !cfg.name) continue;
      const exePath = cfg.exe ? path.join(contentDir, cfg.exe) : '';
      if (exePath && !isFile(exePath)) continue;

      const appMatch = startApps.find((a) => String(a.AppID || '').toLowerCase().startsWith((cfg.name + '_').toLowerCase()));
      const appId = appMatch ? appMatch.AppID : '';

      let title = cfg.displayName || folderName.replace(/-\s+/g, ': ');
      let source = 'Xbox';
      if (cfg.name === 'Microsoft.4297127D64EC6') { title = 'Minecraft'; source = 'Minecraft Launcher'; }

      const launch = appId
        ? { type: 'appsfolder', appId, exe: exePath }
        : { type: 'exe', exe: exePath, args: [], cwd: contentDir };

      const isMinecraft = cfg.name === 'Microsoft.4297127D64EC6';
      games.push({
        id: `xbox:${cfg.name}`,
        title,
        launcher: isMinecraft ? 'other' : 'xbox',
        launcherName: isMinecraft ? 'Other' : 'Xbox',
        source,
        installed: true,
        owned: true,
        installDir: dir,
        exe: exePath || null,
        launch,
        sizeBytes: 0,
        lastPlayed: null,
        playtimeMinutes: null,
        canInstall: false,
        coverCandidates: [],
        heroCandidates: [],
        artCandidates: [],
        xboxAppId: appId,
      });
    }
  }

  await ctx.recordLauncher('xbox', { detected: true, path: roots[0], account: '' });
  return { detected: true, games };
}

/* -------------------------------------------------------------------------- */
/*  Rockstar Games                                                             */
/* -------------------------------------------------------------------------- */

async function scanRockstar(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(PF, 'Rockstar Games', 'Launcher', 'Launcher.exe'),
    path.join(PF86, 'Rockstar Games', 'Launcher', 'Launcher.exe'),
    path.join(PF, 'Rockstar Games', 'Launcher', 'LauncherPatcher.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  if (!launcherPath) {
    const un = await ctx.uninstall;
    if (un.some((e) => /^Rockstar Games Launcher$/i.test(e.name))) launcherPath = path.join(PF, 'Rockstar Games', 'Launcher', 'Launcher.exe');
  }

  const games = [];
  const seen = new Set();
  const addGame = (title, dir, played) => {
    if (!title || !dir || !isDir(dir)) return;
    const key = cleanPath(dir).toLowerCase();
    if (seen.has(key)) return;
    const exe = pickMainExe(dir, [title]);
    if (!exe) return;
    seen.add(key);
    games.push({
      id: `rockstar:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title,
      launcher: 'rockstar',
      launcherName: 'Rockstar Games',
      installed: true,
      owned: true,
      installDir: cleanPath(dir),
      exe,
      launch: { type: 'exe', exe, args: [], cwd: path.win32.dirname(exe) },
      sizeBytes: 0,
      lastPlayed: played || null,
      playtimeMinutes: null,
      canInstall: false,
      coverCandidates: [],
      heroCandidates: [],
      artCandidates: [],
    });
  };

  for (const base of [path.join(PF, 'Rockstar Games'), path.join(PF86, 'Rockstar Games')]) {
    const tree = await ctx.regTree('HKLM\\SOFTWARE\\WOW6432Node\\Rockstar Games');
    for (const child of directChildren(tree, 'HKLM\\SOFTWARE\\WOW6432Node\\Rockstar Games')) {
      if (/^(Launcher|Social Club|Rockstar Games Social Club|Redistributables)$/i.test(child.name)) continue;
      const v = child.values;
      const dir = cleanPath(v.InstallFolder || v.InstallFolderSteam || v.InstallLocation || v.InstallDir || '');
      const played = parseInt(v.LastPlayed || '0', 10) * 1000 || null;
      if (dir) addGame(child.name, dir, played);
      else if (isDir(base)) {
        // The registry key exists but may not hold the path; check the default folder.
        const guess = path.join(base, child.name);
        if (isDir(guess)) addGame(child.name, guess, played);
      }
    }
    for (const ent of readDirSafe(base)) {
      if (!ent.isDirectory()) continue;
      if (/^(Launcher|Social Club|Redistributables|Rockstar Games Social Club)$/i.test(ent.name)) continue;
      addGame(ent.name, path.join(base, ent.name), null);
    }
  }

  // Uninstall entries by Rockstar (excluding launcher / SDK)
  const un = await ctx.uninstall;
  for (const e of un) {
    if (!/rockstar/i.test(e.publisher)) continue;
    if (/Launcher|SDK|Social Club/i.test(e.name)) continue;
    const dir = cleanPath(e.installLocation || '');
    if (dir) addGame(e.name, dir, null);
  }

  const detected = Boolean(launcherPath) || games.length > 0;
  await ctx.recordLauncher('rockstar', { detected, path: launcherPath, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  itch.io                                                                    */
/* -------------------------------------------------------------------------- */

async function scanItch(ctx) {
  let launcherPath = '';
  for (const p of [
    path.join(LOCAL_APP_DATA, 'itch', 'itch.exe'),
    path.join(PF, 'itch', 'itch.exe'),
    path.join(PF86, 'itch', 'itch.exe'),
  ]) {
    if (isFile(p)) { launcherPath = p; break; }
  }
  const games = [];
  const dirs = [path.join(APPDATA, 'itch', 'apps'), path.join(LOCAL_APP_DATA, 'itch', 'apps')];
  for (const root of dirs) {
    for (const ent of readDirSafe(root)) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(root, ent.name);
      const exe = pickMainExe(dir, []);
      if (!exe) continue;
      const title = ent.name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
      games.push({
        id: `itch:${ent.name}`,
        title,
        launcher: 'itch',
        launcherName: 'itch.io',
        installed: true,
        owned: true,
        installDir: dir,
        exe,
        launch: { type: 'exe', exe, args: [], cwd: path.win32.dirname(exe) },
        sizeBytes: 0,
        lastPlayed: null,
        playtimeMinutes: null,
        canInstall: false,
        coverCandidates: [],
        heroCandidates: [],
        artCandidates: [],
      });
    }
  }
  const detected = Boolean(launcherPath) || games.length > 0;
  await ctx.recordLauncher('itch', { detected, path: launcherPath, account: '' });
  return { detected, games };
}

/* -------------------------------------------------------------------------- */
/*  Standalone games (Roblox, FiveM, Lunar Client, osu!, ...)                  */
/* -------------------------------------------------------------------------- */

async function scanStandalone(ctx) {
  const games = [];
  const add = (g) => games.push({
    coverCandidates: [], heroCandidates: [], artCandidates: [],
    installed: true, owned: true, sizeBytes: 0, lastPlayed: null, playtimeMinutes: null, canInstall: false,
    launcher: 'other', launcherName: 'Other', launch: { type: 'exe', exe: g.exe, args: [], cwd: path.win32.dirname(g.exe) },
    ...g,
  });

  // Roblox (newest installed player build)
  const robloxRoot = path.join(LOCAL_APP_DATA, 'Roblox', 'Versions');
  let bestRoblox = null;
  let bestTime = 0;
  for (const ent of readDirSafe(robloxRoot)) {
    if (!ent.isDirectory()) continue;
    const exe = path.join(robloxRoot, ent.name, 'RobloxPlayerBeta.exe');
    if (!isFile(exe)) continue;
    let t = 0;
    try { t = fs.statSync(path.join(robloxRoot, ent.name)).mtimeMs; } catch { /* ignore */ }
    if (t > bestTime) { bestTime = t; bestRoblox = exe; }
  }
  if (bestRoblox) {
    add({ id: 'other:roblox', title: 'Roblox', source: 'Roblox', exe: bestRoblox, installDir: path.win32.dirname(bestRoblox) });
  }

  // FiveM (GTA V multiplayer)
  const fiveMExe = path.join(LOCAL_APP_DATA, 'FiveM', 'FiveM.exe');
  if (isFile(fiveMExe) && isDir(path.join(LOCAL_APP_DATA, 'FiveM', 'FiveM.app'))) {
    add({ id: 'other:fivem', title: 'FiveM', source: 'FiveM', exe: fiveMExe, installDir: path.join(LOCAL_APP_DATA, 'FiveM') });
  }

  // Lunar Client (Minecraft)
  const lunarExe = path.join(LOCAL_APP_DATA, 'Programs', 'Lunar Client', 'Lunar Client.exe');
  if (isFile(lunarExe)) {
    add({ id: 'other:lunar-client', title: 'Minecraft (Lunar Client)', source: 'Lunar Client', exe: lunarExe, installDir: path.win32.dirname(lunarExe) });
  }

  // osu!
  const osuExe = path.join(LOCAL_APP_DATA, 'osu!', 'osu!.exe');
  if (isFile(osuExe)) {
    add({ id: 'other:osu', title: 'osu!', source: 'osu!', exe: osuExe, installDir: path.win32.dirname(osuExe) });
  }

  await ctx.recordLauncher('other', { detected: games.length > 0, path: '', account: '' });
  return { detected: games.length > 0, games };
}

/* -------------------------------------------------------------------------- */
/*  Orchestrator                                                               */
/* -------------------------------------------------------------------------- */

async function scanAll() {
  const launcherRecords = new Map();

  const startAppsCache = { value: null };
  const ctx = {
    reg: regQuery,
    regTree: regDumpTree,
    get uninstall() {
      if (!this._uninstall) this._uninstall = buildUninstallIndex(this);
      return this._uninstall;
    },
    async startApps() {
      if (startAppsCache.value) return startAppsCache.value;
      let apps = [];
      try {
        const { stdout } = await execFileP(
          'powershell.exe',
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'],
          { timeout: 15000, encoding: 'utf8' }
        );
        const parsed = JSON.parse(stdout.trim() || '[]');
        apps = Array.isArray(parsed) ? parsed : [parsed];
      } catch { apps = []; }
      startAppsCache.value = apps.filter((a) => a && a.AppID);
      return startAppsCache.value;
    },
    async recordLauncher(id, info) {
      launcherRecords.set(id, { id, ...LAUNCHER_META[id], ...info, count: 0 });
    },
  };

  async function buildUninstallIndex(c) {
    const roots = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ];
    const list = [];
    for (const root of roots) {
      const map = await c.regTree(root);
      if (!map) continue;
      for (const child of directChildren(map, root)) {
        const v = child.values;
        if (!v.DisplayName) continue;
        list.push({
          name: v.DisplayName,
          publisher: v.Publisher || '',
          installLocation: v.InstallLocation || '',
          displayIcon: v.DisplayIcon || '',
          uninstallString: v.UninstallString || '',
        });
      }
    }
    return list;
  }

  const scanners = [
    ['steam', scanSteam],
    ['epic', scanEpic],
    ['gog', scanGog],
    ['ea', scanEa],
    ['ubisoft', scanUbisoft],
    ['battlenet', scanBattleNet],
    ['riot', scanRiot],
    ['xbox', scanXbox],
    ['rockstar', scanRockstar],
    ['itch', scanItch],
    ['other', scanStandalone],
  ];

  const results = {};
  await Promise.all(scanners.map(async ([id, fn]) => {
    try {
      const res = await fn(ctx);
      results[id] = res || { detected: false, games: [] };
    } catch (err) {
      const message = String((err && err.stack) || err);
      results[id] = { detected: false, games: [], error: message };
      await ctx.recordLauncher(id, { detected: false, path: '', account: '', error: message });
    }
  }));

  const games = [];
  const seenIds = new Set();
  for (const [id, fn] of scanners) {
    const res = results[id];
    for (const g of res.games || []) {
      if (!g || !g.id || seenIds.has(g.id)) continue;
      seenIds.add(g.id);
      games.push(g);
    }
  }

  // Fill per-launcher counts + ensure records exist (detected or not) for settings screen
  for (const [id] of scanners) {
    if (!launcherRecords.has(id)) await ctx.recordLauncher(id, { detected: false, path: '', account: '' });
  }
  for (const rec of launcherRecords.values()) {
    rec.count = games.filter((g) => g.launcher === rec.id).length;
  }

  const steam = results.steam || { accounts: [], currentAccount: null, root: '' };
  const launchers = [...launcherRecords.values()].sort((a, b) => {
    const order = ['steam', 'epic', 'xbox', 'battlenet', 'riot', 'ea', 'ubisoft', 'gog', 'rockstar', 'itch', 'other', 'custom'];
    return order.indexOf(a.id) - order.indexOf(b.id);
  });

  return {
    scannedAt: Date.now(),
    games,
    launchers,
    accounts: {
      steam: {
        root: steam.root || '',
        accounts: steam.accounts || [],
        currentAccountId: steam.currentAccount ? steam.currentAccount.steamId : '',
      },
      battlenet: { account: (results.battlenet && results.battlenet.account) || '' },
      epic: {
        account: (results.epic && results.epic.localEpic && results.epic.localEpic.account) || null,
        accounts: (results.epic && results.epic.localEpic && results.epic.localEpic.accounts) || [],
      },
    },
    localSteam: {
      root: steam.root || '',
      apps: (results.steam && results.steam.localSteam && results.steam.localSteam.apps) || [],
      artIndex: (results.steam && results.steam.localSteam && results.steam.localSteam.artIndex) || {},
    },
    localEpic: {
      root: (results.epic && results.epic.localEpic && results.epic.localEpic.root) || '',
      account: (results.epic && results.epic.localEpic && results.epic.localEpic.account) || null,
      accounts: (results.epic && results.epic.localEpic && results.epic.localEpic.accounts) || [],
      games: (results.epic && results.epic.localEpic && results.epic.localEpic.games) || [],
      details: (results.epic && results.epic.localEpic && results.epic.localEpic.details) || {},
    },
  };
}

module.exports = {
  scanAll,
  LAUNCHER_META,
  STEAM_SKIP_APPIDS,
  STEAM_SKIP_RE,
  steamArt,
  // exported for unit tests
  _internal: { cleanPath, parseRegValueLine, pickMainExe, parseMicrosoftGameConfig, regQuery, regDumpTree },
};
