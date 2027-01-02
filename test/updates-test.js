'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdates } = require('../lib/updates');

async function test() {
  const updater = new EventEmitter();
  const phases = [];
  const info = { version: '2.1.0', files: [{ url: 'Riftline-Setup.exe', sha512: 'fixture' }] };
  let checks = 0;
  let downloads = 0;
  let installs = 0;
  updater.checkForUpdates = async () => {
    ++checks;
    return { isUpdateAvailable: checks > 1, updateInfo: info };
  };
  updater.downloadUpdate = async () => {
    downloads++;
    updater.emit('download-progress', { percent: 40.2 });
    updater.emit('update-downloaded', info);
  };
  updater.quitAndInstall = () => { installs++; };
  const updates = createUpdates(updater, true, status => phases.push(status));
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.autoDownload, false);
  assert.equal((await updates.check()).phase, 'current');
  updates.restart();
  assert.equal(installs, 0);
  const check = updates.check();
  assert.equal(updates.check(), check);
  assert.equal((await check).phase, 'ready');
  assert.ok(phases.some(p => p.progress === 40));
  assert.equal((await updates.check()).phase, 'ready');
  assert.equal(downloads, 1);
  updates.restart();
  updates.restart();
  assert.equal(installs, 1);

  const portable = new EventEmitter();
  portable.checkForUpdates = updater.checkForUpdates;
  const zip = createUpdates(portable, false, () => {});
  assert.equal((await zip.check()).phase, 'portable');
  assert.equal(portable.autoInstallOnAppQuit, false);
  zip.restart();
  assert.equal(zip.status().phase, 'portable');

  const failing = new EventEmitter();
  const retry = createUpdates(failing, true, () => {});
  failing.checkForUpdates = async () => { throw new Error('offline'); };
  assert.equal((await retry.check()).phase, 'error');
  failing.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { files: [{ url: 'other.exe' }] } });
  assert.equal((await retry.check()).phase, 'error');
  failing.checkForUpdates = async () => ({ isUpdateAvailable: false });
  assert.equal((await retry.check()).phase, 'current');
  console.log('updates-test: all checks passed');
}

test().catch(err => { console.error(err); process.exitCode = 1; });
