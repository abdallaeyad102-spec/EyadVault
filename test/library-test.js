'use strict';

// Exercise the actual renderer helpers with no Electron, account or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const window = { addEventListener() {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/core.js'), 'utf8'), {
  window, console: { error() {} },
});
const gv = window.GV;
gv.refreshInstallUI = () => {};
const games = [
  { id: 'a', title: 'Café Racer', installed: true, playtimeMinutes: 5, lastPlayed: 11, playSessions: [11] },
  { id: 'b', title: 'Cafe Racer', favorite: true, playtimeMinutes: 12, lastPlayed: 22, playSessions: [22, 11] },
  { id: 'c', title: 'Cafe Racer 2', installed: true },
  { id: 'd', title: 'Hidden', hidden: true },
  { id: 'e', title: '星の旅' },
];
gv.state = { library: { games }, settings: { notes: { 'cafe racer': 'Try the short route' } } };
assert.equal(gv.visibleBase().length, 3);
const group = gv.mergedGameForId('b');
assert.equal(group.id, 'a');
assert.equal(group.versionCount, 2);
assert.equal(group.playtimeMinutes, 17);
assert.equal(group.lastPlayed, 22);
assert.deepEqual(Array.from(group.playSessions), [22, 11]);
assert.equal(group.favorite, true);
assert.equal(gv.gameNote(group), 'Try the short route');
assert.equal(gv.noteStatus(group, ''), 'Unsaved changes');
assert.equal(gv.searchList(gv.visibleBase(), 'cafe racr').length, 2);
assert.equal(gv.searchList(gv.visibleBase(), '星の旅')[0].id, 'e');
assert.equal(gv.firstLetter('星の旅'), '星');
gv.setState({ installsOnly: true, installs: { items: [{ gameId: 'b', status: 'waiting' }] } });
assert.equal(gv.mergedGameForKey('cafe racer'), group);
assert.equal(gv.installForGame(group), null);
gv.state = { ...gv.state, settings: { preferredVersions: { 'cafe racer': 'b' } } };
assert.equal(gv.mergedGameForId('a').id, 'b');
assert.equal(gv.installForGame(gv.mergedGameForId('b')).gameId, 'b');

function summary(...items) {
  gv.state.installs = { items };
  return gv.installSummary();
}
const small = { totalBytes: 1e9, doneBytes: 9e8, progress: 0.9, etaSeconds: 10, status: 'downloading' };
const large = { totalBytes: 99e9, doneBytes: 9.9e9, progress: 0.1, etaSeconds: 120, status: 'downloading' };
const combined = summary(small, large);
assert.equal(combined.percent, 11);
assert.equal(combined.doneBytes, 10.8e9);
assert.equal(combined.etaSeconds, 120);
assert.equal(combined.partial, false);
const waiting = { status: 'waiting', progress: null, totalBytes: 0 };
assert.equal(summary(small, waiting).partial, true);
assert.equal(summary(small, waiting).percent, 90);
assert.equal(summary(waiting).percent, null);
assert.equal(summary({ progress: 0.36 }).percent, 36);
assert.equal(summary({ totalBytes: 5, doneBytes: 8 }).percent, 100);
assert.equal(summary({ totalBytes: 10, doneBytes: 0 }).percent, 0);
assert.equal(summary(small, { ...large, etaSeconds: null }).etaSeconds, null);
assert.equal(summary(small, { ...large, status: 'paused' }).etaSeconds, 10);
assert.equal(summary(), null);
console.log('library-test: all checks passed');
