'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const lib = require('../lib/library');
const play = require('../lib/play');
const { activity, presence } = require('../lib/presence');

const game = { id: 'example', title: 'The Race', installed: true, installDir: 'D:\\Games\\Race',
  sizeBytes: 1234, playtimeMinutes: 200 };
const exe = 'd:\\games\\race\\bin\\Race.exe';
const custom = { ...game, custom: true, exe: 'C:\\Desktop\\Rally.exe', id: 'custom' };
const { changeCollection } = lib;
const initial = lib.defaults();
assert.deepEqual(initial.map(c => c.name), ['Racing', 'Multiplayer', 'Story Games', 'Backlog', 'Completed']);
assert.equal(lib.gameKey({ title: 'High & Lów!' }), 'high and low');
const key = lib.gameKey(game);
let list = changeCollection(initial, { action: 'create', name: ' My list ', key });
const id = list.at(-1).id;
assert.deepEqual(list.at(-1).games, [key]);
assert.equal(initial.length, 5);
assert.throws(() => changeCollection(list, { action: 'create', name: 'MY LIST' }));
assert.throws(() => changeCollection(list, { action: 'rename', id, name: '  ' }));
list = changeCollection(list, { action: 'rename', id, name: 'My games' });
assert.equal(list.at(-1).name, 'My games');
list = changeCollection(list, { action: 'toggle', id, key });
assert.deepEqual(list.at(-1).games, []);
assert.deepEqual(changeCollection(list, { action: 'delete', id }), initial);

assert.equal(play.matchGames([game], [exe, exe]).size, 1);
assert.equal(play.matchGames([game], ['D:\\Games\\Racer\\race.exe', 'D:\\Games\\Race\\CrashReporter.exe']).size, 0);
assert.equal(play.matchGames([{ ...game, hidden: true }], [exe]).size, 0);
assert.equal(play.matchGames([custom], [exe, 'C:\\Desktop\\Other.exe']).size, 0);
assert.equal(play.matchGames([custom], [custom.exe]).size, 1);
const tracker = play.createTracker();
const history = {};
play.recordLaunch(history, game.id, 1000);
const tick = (now, files = [exe]) => tracker.tick([game], files, history, now);
assert.equal(tick(2000).current.title, game.title);
tick(17000);
tick(32000);
tick(47000);
assert.equal(tick(62000).current.start, 2000);
assert.equal(history.example.launches, 1);
assert.equal(play.minutes(game, history.example), 201);
assert.equal(play.minutes({ ...game, playtimeMinutes: 201 }, history.example), 201);
assert.equal(tick(500000, []).current, null);
assert.equal(history.example.trackedMs, 60000);
tick(502000);
assert.equal(history.example.launches, 2);
assert.equal(tick(517000, []).current, null);
assert.equal(history.example.trackedMs, 75000);
assert.equal(lib.gameFolder(custom), '');
assert.equal(lib.gameFolder({ installDir: 'C:\\' }), '');
const rows = lib.storageRows([game, { ...game, installDir: 'd:/games/race/' },
  { ...game, installDir: 'C:\\Games\\Race' }, { ...game, hidden: true, installDir: 'E:\\Race' }]);
assert.deepEqual(rows.map(r => r.drive), ['D:', 'C:']);
assert.equal(activity({ ...game, start: 10000 }).details, 'The Race with Riftline');

async function testIpc() {
  const original = net.createConnection;
  let socket, status, payload;
  try {
    net.createConnection = () => {
      socket = new EventEmitter();
      socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
      socket.write = frame => {
        const data = JSON.parse(frame.subarray(8));
        const handshake = frame.readUInt32LE() === 0;
        if (handshake) assert.equal(data.client_id, '1588836873722134560');
        else payload = data;
        const body = Buffer.from(JSON.stringify(handshake ? { evt: 'READY' } : { nonce: data.nonce }));
        const header = Buffer.alloc(8);
        header.writeUInt32LE(1);
        header.writeUInt32LE(body.length, 4);
        socket.emit('data', header);
        socket.emit('data', body);
      };
      queueMicrotask(() => socket.emit('connect'));
      return socket;
    };
    const rpc = presence(s => { status = s; });
    await rpc.sync({ ...game, start: 120000 });
    assert.equal(status, 'sharing');
    assert.equal(payload.cmd, 'SET_ACTIVITY');
    assert.equal(payload.args.activity.timestamps.start, 120);
    assert.equal(payload.args.activity.status_display_type, 2);
    assert.match(payload.args.activity.assets.large_image, /build\/logo\.png$/);
    assert.equal(JSON.stringify(payload).includes('Games'), false);
    await rpc.sync(null);
    assert.equal(socket.destroyed, true);
    assert.equal(status, 'idle');
  } finally { net.createConnection = original; }
}

async function main() {
  await testIpc();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'riftline-art-'));
  try {
    const folder = path.join(root, 'nested');
    await fs.mkdir(folder);
    const src = path.join(folder, 'test.png');
    await fs.writeFile(src, 'abc');
    assert.equal(await lib.measure(root), 3);
    const nativeImage = { createFromBuffer: () => ({
      isEmpty: () => false, getSize: () => ({ width: 100, height: 100 }), toPNG: () => Buffer.from('image'),
    }) };
    const name = await lib.saveArtwork(root, src, nativeImage);
    assert.ok(lib.isArtFile(name));
    assert.equal(lib.isArtFile('../cover.png'), false);
    assert.equal(await fs.readFile(src, 'utf8'), 'abc');
    assert.equal(await lib.measure(root), 8);
  } finally { await fs.rm(root, { force: true, recursive: true }); }
  console.log('Collections, storage, artwork, playtime and Discord tests passed');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
