'use strict';

/**
 * Offline checks for live install-progress tracking:
 *   node test/installs-test.js
 * Uses temporary fixture folders/files only; never touches a real launcher,
 * never starts or stops an install.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ins = require('../lib/installs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eyadvault-installs-'));
let caseNo = 0;

function tmpDir(label) {
  caseNo += 1;
  const dir = path.join(TMP, `${caseNo}-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function writeManifest(steamapps, appId, fields) {
  const state = {
    appid: String(appId),
    name: fields.name || `Game ${appId}`,
    StateFlags: String(fields.stateFlags != null ? fields.stateFlags : 4),
    installdir: fields.installdir || `Game ${appId}`,
    SizeOnDisk: String(fields.sizeOnDisk || 0),
    BytesToDownload: String(fields.bytesToDownload || 0),
    BytesDownloaded: String(fields.bytesDownloaded || 0),
    BytesToStage: String(fields.bytesToStage || 0),
    BytesStaged: String(fields.bytesStaged || 0),
    LastUpdated: String(fields.lastUpdated || 1798850000),
    TargetBuildID: String(fields.targetBuildId || 100),
  };
  const text = '"AppState"\n{\n' + Object.entries(state).map(([k, v]) => `\t"${k}"\t\t"${v}"`).join('\n') + '\n}\n';
  write(path.join(steamapps, `appmanifest_${appId}.acf`), text);
}

function testSteamManifestParsing() {
  const m = ins.parseAppManifest(`
    "AppState"
    {
      "appid" "1422450"
      "name" "Deadlock"
      "StateFlags" "1026"
      "installdir" "Deadlock"
      "BytesToDownload" "40000000000"
      "BytesDownloaded" "10000000000"
      "BytesToStage" "46000000000"
      "BytesStaged" "0"
      "SizeOnDisk" "0"
      "LastUpdated" "1798850000"
    }
  `, '1422450');
  assert.equal(m.appId, 1422450);
  assert.equal(m.name, 'Deadlock');
  assert.equal(m.stateFlags, 1026);
  assert.equal(m.bytesToDownload, 40000000000);
  assert.equal(m.bytesDownloaded, 10000000000);
  assert.equal(m.lastUpdated, 1798850000000);
  assert.equal(ins.isSteamManifestActive(m), true);
  assert.equal(ins.isSteamManifestInstalled(m), false);
  const item = ins.steamItemFromManifest(m);
  assert.equal(item.key, 'steam:1422450');
  assert.equal(item.status, 'downloading');
  assert.equal(item.basis, 'download');
  assert.equal(item.doneBytes, 10000000000);
  assert.equal(item.totalBytes, 40000000000);
  assert.equal(item.progress, 0.25);
}

function testSteamScanAndStatuses() {
  const steamRoot = tmpDir('steam');
  const steamapps = path.join(steamRoot, 'steamapps');
  const lib2 = tmpDir('steam-lib2');
  const steamapps2 = path.join(lib2, 'steamapps');
  fs.mkdirSync(steamapps, { recursive: true });
  fs.mkdirSync(steamapps2, { recursive: true });
  const escapedLib2 = lib2.replace(/\\/g, '\\\\');
  write(path.join(steamapps, 'libraryfolders.vdf'), `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steamRoot.replace(/\\/g, '\\\\')}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${escapedLib2}"\n\t}\n}\n`);

  // Fully installed game in the primary library (ignored for active installs).
  writeManifest(steamapps, 1000, { name: 'Ready Game', stateFlags: 4, sizeOnDisk: 1000, bytesToDownload: 500, bytesDownloaded: 500, bytesToStage: 500, bytesStaged: 500 });
  // Download in progress in the second library.
  writeManifest(steamapps2, 2000, {
    name: 'Downloading Game', stateFlags: 1026, bytesToDownload: 1000, bytesDownloaded: 250,
    bytesToStage: 1200, bytesStaged: 0, installdir: 'Downloading Game',
  });
  // Paused update of an already-installed game.
  writeManifest(steamapps, 3000, {
    name: 'Paused Game', stateFlags: 4 | 2 | 512, bytesToDownload: 800, bytesDownloaded: 400,
    bytesToStage: 800, bytesStaged: 800,
  });
  // Download complete, writing/staging files.
  writeManifest(steamapps, 4000, {
    name: 'Finalizing Game', stateFlags: 4 | 2 | 256 | 1024, bytesToDownload: 600, bytesDownloaded: 600,
    bytesToStage: 900, bytesStaged: 300,
  });
  // Fresh install still preparing (no byte counters yet).
  writeManifest(steamapps, 5000, {
    name: 'Preparing Game', stateFlags: 2 | 1024 | 524288, bytesToDownload: 0, bytesDownloaded: 0,
    bytesToStage: 0, bytesStaged: 0,
  });
  // Uninstalling / uninstalled manifests are not active installs.
  writeManifest(steamapps, 6000, { name: 'Removing Game', stateFlags: 4 | 2048 });
  // Redistributable noise is skipped.
  writeManifest(steamapps, 228980, { name: 'Steamworks Common Redistributables', stateFlags: 4 | 2 | 1024, bytesToDownload: 100, bytesDownloaded: 50 });

  const res = ins.scanSteamInstallState({ steamRoot });
  const byKey = new Map(res.active.map((it) => [it.key, it]));
  assert.equal(res.active.length, 4);
  assert.equal(byKey.has('steam:1000'), false);
  assert.equal(byKey.has('steam:6000'), false);
  assert.equal(byKey.has('steam:228980'), false);
  assert.ok(res.installed.has('steam:1000'));
  assert.equal(res.installed.has('steam:3000'), false); // actively updating
  assert.equal(res.installed.has('steam:2000'), false);

  const downloading = byKey.get('steam:2000');
  assert.equal(downloading.status, 'downloading');
  assert.equal(downloading.progress, 0.25);
  assert.ok(downloading.installDir.toLowerCase().includes(lib2.toLowerCase()));

  const paused = byKey.get('steam:3000');
  assert.equal(paused.status, 'paused');
  assert.equal(paused.progress, 0.5);

  const finalizing = byKey.get('steam:4000');
  assert.equal(finalizing.status, 'finalizing');
  assert.equal(finalizing.basis, 'stage');
  assert.equal(finalizing.doneBytes, 300);
  assert.equal(finalizing.totalBytes, 900);
  assert.ok(Math.abs(finalizing.progress - 300 / 900) < 1e-9);

  const preparing = byKey.get('steam:5000');
  assert.equal(preparing.status, 'preparing');
  assert.equal(preparing.progress, null);
}

function epicFixtureRoot() {
  const root = tmpDir('epic');
  fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
  return root;
}

function writeEpicLog(root, name, lines) {
  write(path.join(root, 'logs', name), lines.join('\n') + '\n');
}

function epicStarted(ts, app, opts = {}) {
  const totalInstall = opts.totalInstall != null ? opts.totalInstall : 1000;
  const totalDownload = opts.totalDownload != null ? opts.totalDownload : 800;
  return `${ts} EVENT eglv2_lib::telemetry::track: event Download.Started category=Download.Started app_name="${app}" attempt_id="a1" build_id="b" bytes=11 item_id="${opts.itemId || 'item1'}" namespace_id="${opts.namespace || 'ns1'}" total_download_bytes=${totalDownload}.0 total_install_bytes=${totalInstall}.0 trigger="user"`;
}

function epicPaused(ts, app, bytes, opts = {}) {
  return `${ts} EVENT pause_download: event Download.Paused category=Download.Paused app_name="${app}" attempt_id="a1" bytes_transferred=${bytes} item_id="${opts.itemId || 'item1'}" namespace_id="${opts.namespace || 'ns1'}" total_download_bytes=${opts.totalDownload != null ? opts.totalDownload : 800}.0 total_install_bytes=${opts.totalInstall != null ? opts.totalInstall : 1000}.0 reason="user"`;
}

function epicEnded(ts, app, outcome, bytes) {
  return `${ts} EVENT eglv2_lib::telemetry::track: event Download.Ended category=Download.Ended app_name="${app}" attempt_id="a1" bytes_transferred=${bytes} outcome="${outcome}" item_id="item1" namespace_id="ns1" total_download_bytes=800.0 total_install_bytes=1000.0`;
}

function writeInstallations(root, entries) {
  const lines = [JSON.stringify({ version: 1, writtenAt: '2027-01-02T01:00:00Z', entries: entries.length })];
  for (const e of entries) {
    lines.push(JSON.stringify({
      installationId: e.installationId || 'inst-' + e.artifactId,
      complete: e.complete,
      dir: e.dir,
      platform: 'Windows',
      namespace: e.namespace || 'ns1',
      itemId: e.itemId || 'item1',
      artifactId: e.artifactId,
      writtenAt: '2027-01-02T01:00:00Z',
    }));
  }
  write(path.join(root, 'installations.jsonl'), lines.join('\n') + '\n');
}

function testEpicEventsAndCancellation() {
  const line = epicStarted('2027-01-02T01:04:56.363305Z', 'app-a', { totalInstall: 1000, totalDownload: 800 });
  const ev = ins.parseDownloadEventLine(line);
  assert.equal(ev.event, 'Download.Started');
  assert.equal(ev.fields.app_name, 'app-a');
  assert.equal(ev.fields.total_install_bytes, '1000.0');
  assert.equal(Number(ev.fields.total_install_bytes), 1000);
  assert.ok(ev.ts > 0);

  // Active download: log Started, incomplete installation, dir size at 40%.
  const root = epicFixtureRoot();
  writeEpicLog(root, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [epicStarted('2027-01-02T01:04:56.000Z', 'app-a')]);
  writeInstallations(root, [{ artifactId: 'app-a', complete: false, dir: 'C:\\Games\\Alpha' }]);
  let res = ins.scanEpicInstallState({ root, dirSize: () => 400 });
  assert.equal(res.active.length, 1);
  const active = res.active[0];
  assert.equal(active.key, 'epic:app-a');
  assert.equal(active.status, 'downloading');
  assert.equal(active.basis, 'epic-dir');
  assert.equal(active.doneBytes, 400);
  assert.equal(active.totalBytes, 1000);
  assert.ok(Math.abs(active.progress - 0.4) < 1e-9);
  assert.ok(active.installDir.toLowerCase().endsWith('games\\alpha'));

  // Paused state keeps progress.
  const rootPaused = epicFixtureRoot();
  writeEpicLog(rootPaused, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    epicStarted('2027-01-02T01:04:56.000Z', 'app-a'),
    epicPaused('2027-01-02T01:05:45.000Z', 'app-a', 320),
  ]);
  writeInstallations(rootPaused, [{ artifactId: 'app-a', complete: false, dir: 'C:\\Games\\Alpha' }]);
  res = ins.scanEpicInstallState({ root: rootPaused, dirSize: () => 400 });
  assert.equal(res.active.length, 1);
  assert.equal(res.active[0].status, 'paused');
  assert.equal(res.active[0].progress, 0.4);

  // Cancelled: the incomplete installations.jsonl entry remains on disk, but
  // the log's Download.Ended outcome=cancelled must clear it (regression guard).
  const rootCancelled = epicFixtureRoot();
  writeEpicLog(rootCancelled, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    epicStarted('2027-01-02T01:04:56.000Z', 'app-a'),
    epicPaused('2027-01-02T01:05:45.000Z', 'app-a', 320),
    epicEnded('2027-01-02T01:05:46.000Z', 'app-a', 'cancelled', 330),
  ]);
  writeInstallations(rootCancelled, [{ artifactId: 'app-a', complete: false, dir: 'C:\\Games\\Alpha' }]);
  res = ins.scanEpicInstallState({ root: rootCancelled, dirSize: () => 500 });
  assert.equal(res.active.length, 0);
  assert.equal(res.installed.has('epic:app-a'), false);

  // Completed log event counts as installed and removes any active entry.
  const rootDone = epicFixtureRoot();
  writeEpicLog(rootDone, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    epicStarted('2027-01-02T01:04:56.000Z', 'app-b'),
    epicEnded('2027-01-02T01:06:00.000Z', 'app-b', 'completed', 800),
  ]);
  writeInstallations(rootDone, [{ artifactId: 'app-b', complete: false, dir: 'C:\\Games\\Beta' }]);
  res = ins.scanEpicInstallState({ root: rootDone, dirSize: () => 900 });
  assert.equal(res.active.length, 0);
  assert.ok(res.installed.has('epic:app-b'));

  // Old Started log line + complete installation entry: installed, never active.
  const rootComplete = epicFixtureRoot();
  writeEpicLog(rootComplete, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    epicStarted('2027-01-02T01:04:56.000Z', 'app-c'),
    epicEnded('2027-01-02T01:05:40.000Z', 'app-c', 'completed', 800),
  ]);
  writeInstallations(rootComplete, [{ artifactId: 'app-c', complete: true, dir: 'C:\\Games\\Gamma' }]);
  res = ins.scanEpicInstallState({ root: rootComplete, dirSize: () => 100 });
  assert.equal(res.active.length, 0);
  assert.ok(res.installed.has('epic:app-c'));

  // Update to an already-installed game: complete entry stays, newer Started
  // event without an Ended shows the update as active while still installed.
  const rootUpdate = epicFixtureRoot();
  writeEpicLog(rootUpdate, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [epicStarted('2027-01-02T01:04:56.000Z', 'app-c')]);
  writeInstallations(rootUpdate, [{ artifactId: 'app-c', complete: true, dir: 'C:\\Games\\Gamma' }]);
  res = ins.scanEpicInstallState({ root: rootUpdate, dirSize: () => 400 });
  assert.equal(res.active.length, 1);
  assert.equal(res.active[0].key, 'epic:app-c');
  assert.equal(res.active[0].status, 'downloading');
  assert.equal(res.active[0].progress, 0.4);
  assert.ok(res.installed.has('epic:app-c'));
}

function testEpicFallbacksAndFileEventOrder() {
  // No total in the log/size cache -> progress stays null but item shows up;
  // dir size still reports bytes downloaded.
  const root = epicFixtureRoot();
  writeEpicLog(root, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    `${'2027-01-02T01:04:56.000Z'} EVENT eglv2_lib::telemetry::track: event Download.Started category=Download.Started app_name="app-z" attempt_id="a1" item_id="itemz" namespace_id="nsz"`,
  ]);
  writeInstallations(root, [{ artifactId: 'app-z', complete: false, dir: 'C:\\Games\\Zeta', namespace: 'nsz', itemId: 'itemz' }]);
  // Whole-build size cache fallback keyed namespace:item:artifact.
  write(path.join(root, 'cache', 'prod', 'whole-build-size-cache.json'), JSON.stringify({
    schemaVersion: 1,
    entries: { 'nsz:itemz:app-z': { downloadSize: 500, installSize: 700 } },
  }));
  let res = ins.scanEpicInstallState({ root, dirSize: () => 350 });
  assert.equal(res.active.length, 1);
  assert.equal(res.active[0].totalBytes, 700);
  assert.equal(res.active[0].progress, 0.5);

  // Fallback to bytes_transferred / download size when the install dir is unknown.
  writeInstallations(root, []);
  writeEpicLog(root, 'EpicGamesLauncher_2027-01-02_00-00-00.log', [
    epicStarted('2027-01-02T01:04:56.000Z', 'app-y', { totalInstall: 0, totalDownload: 400 }),
    epicPaused('2027-01-02T01:05:45.000Z', 'app-y', 100, { totalInstall: 0, totalDownload: 400 }),
  ]);
  res = ins.scanEpicInstallState({ root, dirSize: () => null });
  assert.equal(res.active.length, 1);
  assert.equal(res.active[0].status, 'paused');
  assert.equal(res.active[0].basis, 'epic-bytes');
  assert.equal(res.active[0].progress, 0.25);

  // Newer log file wins over older file; Ended in newer log clears active.
  const root2 = epicFixtureRoot();
  writeEpicLog(root2, 'EpicGamesLauncher_2027-01-01_10-00-00.log', [epicStarted('2027-01-01T10:00:00.000Z', 'app-m')]);
  const newer = path.join(root2, 'logs', 'EpicGamesLauncher_2027-01-02_10-00-00.log');
  write(newer, [epicEnded('2027-01-02T10:05:00.000Z', 'app-m', 'cancelled', 100)].join('\n') + '\n');
  // Make sure mtimes order matches the names.
  const oldTime = new Date('2027-01-01T10:00:00Z');
  const newTime = new Date('2027-01-02T10:05:00Z');
  fs.utimesSync(path.join(root2, 'logs', 'EpicGamesLauncher_2027-01-01_10-00-00.log'), oldTime, oldTime);
  fs.utimesSync(newer, newTime, newTime);
  writeInstallations(root2, [{ artifactId: 'app-m', complete: false, dir: 'C:\\Games\\M' }]);
  res = ins.scanEpicInstallState({ root: root2, dirSize: () => 100 });
  assert.equal(res.active.length, 0);
}

function testDirSizeAndCache() {
  const dir = tmpDir('size');
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true });
  write(path.join(dir, 'a.bin'), Buffer.alloc(100));
  write(path.join(dir, 'nested', 'b.bin'), Buffer.alloc(250));
  assert.equal(ins.measureDirSize(dir), 350);
  assert.equal(ins.measureDirSize(path.join(dir, 'missing')), null);

  let clock = 1000;
  let calls = 0;
  const cached = ins.createCachedDirSize({ ttlMs: 4000, now: () => clock, measure: () => { calls++; return calls * 100; } });
  assert.equal(cached(dir), 100);
  assert.equal(cached(dir), 100);
  clock += 1000;
  assert.equal(cached(dir), 100);
  assert.equal(calls, 1);
  clock += 4000;
  assert.equal(cached(dir), 200);
  assert.equal(calls, 2);
}

function testTrackerWaitingSpeedEtaAndCompletion() {
  const job = {
    key: 'steam:2000', gameId: 'steam:2000', launcher: 'steam', title: 'Alpha', appId: 2000, startedAt: 100000,
  };
  let jobs = [job];
  let installed = new Set();
  let steamActive = [];
  let now = 102000;
  let currentJobs = jobs;
  let saveCount = 0;
  const tracker = new ins.InstallTracker({
    scanSteam: () => ({ active: steamActive, installed }),
    scanEpic: () => ({ active: [], installed: new Set() }),
    getJobs: () => currentJobs,
    setJobs: (next) => { currentJobs = next; saveCount++; },
    isGameInstalled: (id) => installed.has(id),
    resolveTitle: (item, j) => (j && j.title) || item.title || '',
    missToleranceMs: 5000,
    waitingExpireMs: 60000,
    completedTtlMs: 30000,
  });

  // Waiting before Steam reports the manifest.
  let res = tracker.poll(now);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].status, 'waiting');
  assert.equal(res.items[0].tracked, true);
  assert.equal(res.items[0].canDismiss, true);
  assert.equal(res.items[0].title, 'Alpha');
  assert.equal(res.changed, true);
  assert.equal(res.items[0].startedAt, 100000);

  // Detected download: first sample has no speed yet.
  const makeItem = (downloaded) => ({
    key: 'steam:2000', gameId: 'steam:2000', launcher: 'steam', appId: 2000, title: 'Alpha',
    status: 'downloading', basis: 'download', doneBytes: downloaded, totalBytes: 1000000,
    progress: downloaded / 1000000, detected: true, canDismiss: false,
  });
  steamActive = [makeItem(200000)];
  now = 104000;
  res = tracker.poll(now);
  assert.equal(res.items[0].status, 'downloading');
  assert.equal(res.items[0].tracked, true);
  assert.equal(res.items[0].speedBps, null);
  assert.equal(res.items[0].etaSeconds, null);

  // Four seconds later, +200KB/s -> ETA = remaining / speed.
  steamActive = [makeItem(400000)];
  now = 108000;
  res = tracker.poll(now);
  assert.equal(Math.round(res.items[0].speedBps), 50000);
  assert.equal(res.items[0].etaSeconds, Math.round(600000 / 50000));
  assert.ok(res.items[0].etaSeconds > 0);

  // Paused clears speed/ETA but keeps progress.
  steamActive = [{ ...makeItem(400000), status: 'paused' }];
  now = 110000;
  res = tracker.poll(now);
  assert.equal(res.items[0].status, 'paused');
  assert.equal(res.items[0].speedBps, 0);
  assert.equal(res.items[0].etaSeconds, null);
  assert.equal(res.items[0].progress, 0.4);

  // Resume clears the old sample window so the paused gap does not skew speed.
  steamActive = [makeItem(400000)];
  now = 112000;
  res = tracker.poll(now);
  assert.equal(res.items[0].speedBps, null);
  steamActive = [makeItem(420000)];
  now = 114000;
  res = tracker.poll(now);
  assert.equal(Math.round(res.items[0].speedBps), 10000);
  assert.equal(res.items[0].etaSeconds, 58);

  // Missing for a short time -> kept in grace period.
  steamActive = [];
  now = 116000;
  res = tracker.poll(now);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].key, 'steam:2000');

  // Past grace and still not installed -> dropped; tracked job removed.
  now = 122000;
  res = tracker.poll(now);
  assert.equal(res.items.length, 0);
  assert.equal(currentJobs.length, 0);
  assert.ok(saveCount >= 1);

  // New tracking cycle -> completion when the manifest/game reports installed.
  currentJobs = [{ ...job, startedAt: now }];
  steamActive = [makeItem(500000)];
  now = 124000;
  res = tracker.poll(now);
  assert.ok(res.items.length === 1);
  installed = new Set(['steam:2000']);
  steamActive = [];
  now = 126000;
  res = tracker.poll(now);
  // First missing poll keeps the snapshot; completion needs a second poll so a
  // single unreadable manifest/log write cannot report a false finish.
  assert.equal(res.items.length, 1);
  assert.equal(res.completedNow.length, 0);
  now = 128000;
  res = tracker.poll(now);
  assert.equal(res.items.length, 0);
  assert.equal(res.completedNow.length, 1);
  assert.equal(res.completedNow[0].title, 'Alpha');
  assert.equal(res.completedNow[0].status, 'completed');
  assert.equal(currentJobs.length, 0);
  assert.equal(res.completed.length, 1);
  // Completed stays visible briefly, then expires.
  now = 160000;
  res = tracker.poll(now);
  assert.equal(res.completed.length, 0);
}

function testTrackerWaitingExpiryAndDismiss() {
  let jobs = [{ key: 'epic:app-a', gameId: 'epic:app-a', launcher: 'epic', title: 'Epic Game', appName: 'app-a', namespace: 'ns1', itemId: 'item1', startedAt: 1000 }];
  let currentJobs = jobs;
  const tracker = new ins.InstallTracker({
    scanEpic: () => ({ active: [], installed: new Set() }),
    getJobs: () => currentJobs,
    setJobs: (next) => { currentJobs = next; },
    resolveTitle: (item, j) => (j && j.title) || item.title || '',
    waitingExpireMs: 5000,
  });
  let res = tracker.poll(2000);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].status, 'waiting');

  // Expires after waitingExpireMs without any launcher signal.
  res = tracker.poll(8000);
  assert.equal(res.items.length, 0);
  assert.equal(currentJobs.length, 0);

  // Dismiss clears a waiting job's visible item immediately.
  currentJobs = [{ key: 'steam:9', gameId: 'steam:9', launcher: 'steam', title: 'Dismiss Me', startedAt: 9000 }];
  res = tracker.poll(9500);
  assert.equal(res.items.length, 1);
  assert.equal(tracker.dismiss('steam:9'), true);
  assert.equal(tracker.getState().items.length, 0);

  // Tracked Epic job matches a detected Epic install via appName.
  currentJobs = [{ key: 'epic:app-a', gameId: 'epic:app-a', launcher: 'epic', title: 'Epic Game', appName: 'app-a', namespace: 'ns1', itemId: 'item1', startedAt: 10000 }];
  const tracker2 = new ins.InstallTracker({
    scanEpic: () => ({
      active: [{
        key: 'epic:app-a', gameId: 'epic:app-a', launcher: 'epic', appName: 'app-a', namespace: 'ns1', itemId: 'item1',
        title: '', status: 'downloading', basis: 'epic-dir', doneBytes: 50, totalBytes: 100, progress: 0.5, detected: true,
      }],
      installed: new Set(),
    }),
    getJobs: () => currentJobs,
    setJobs: (next) => { currentJobs = next; },
    resolveTitle: (item, j) => (j && j.title) || item.title || '',
  });
  res = tracker2.poll(11000);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].tracked, true);
  assert.equal(res.items[0].title, 'Epic Game');
}

(function main() {
  try {
    testSteamManifestParsing();
    testSteamScanAndStatuses();
    testEpicEventsAndCancellation();
    testEpicFallbacksAndFileEventOrder();
    testDirSizeAndCache();
    testTrackerWaitingSpeedEtaAndCompletion();
    testTrackerWaitingExpiryAndDismiss();
    console.log('installs-test: all checks passed');
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
})();
