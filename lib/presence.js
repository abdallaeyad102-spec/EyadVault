'use strict';

// Discord desktop IPC, limited to the public Riftline application and SET_ACTIVITY.
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const APP_ID = '1588836873722134560';
const LOGO = 'https://raw.githubusercontent.com/abdallaeyad102-spec/EyadVault/main/build/logo.png';

function activity(game) {
  const title = Array.from(game.title).slice(0, 108).join('');
  return {
    type: 0, status_display_type: 2, details: title + ' with Riftline',
    timestamps: { start: Math.floor(game.start / 1000) },
    assets: { large_image: LOGO, large_text: 'Riftline' },
  };
}

function frame(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function connect(index = 0) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection('\\\\?\\pipe\\discord-ipc-' + index);
    let pending = Buffer.alloc(0);
    let ready = false;
    let waiting;
    const fail = () => {
      clearTimeout(timeout);
      if (waiting) waiting(false);
      if (!ready) reject(new Error('Discord desktop unavailable'));
    };
    const timeout = setTimeout(() => socket.destroy(), 4000);
    socket.on('error', () => socket.destroy());
    socket.once('close', fail);
    socket.once('connect', () => socket.write(frame(0, { v: 1, client_id: APP_ID })));
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8) {
        const op = pending.readUInt32LE();
        const size = pending.readUInt32LE(4);
        if (size > 1024 * 1024) return socket.destroy();
        if (pending.length < size + 8) return;
        let payload;
        try { payload = JSON.parse(pending.subarray(8, size + 8)); }
        catch { return socket.destroy(); }
        pending = pending.subarray(size + 8);
        if (op === 2) return socket.destroy();
        if (op === 3) { socket.write(frame(4, payload)); continue; }
        if (!ready && payload.evt === 'READY') {
          ready = true;
          clearTimeout(timeout);
          resolve({
            socket,
            send: data => new Promise(done => {
              const nonce = randomUUID();
              const timer = setTimeout(() => socket.destroy(), 6000);
              waiting = ok => { clearTimeout(timer); waiting = null; done(ok); };
              waiting.nonce = nonce;
              socket.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: data }, nonce }));
            }),
          });
        } else if (waiting && payload.nonce === waiting.nonce) waiting(payload.evt !== 'ERROR');
      }
    });
  }).catch(err => {
    if (index >= 9) throw err;
    return connect(index + 1);
  });
}

function presence(onStatus) {
  let client, desired, sent, busy = false;
  function close() {
    desired = null;
    sent = null;
    client?.socket.destroy();
    client = null;
    onStatus('idle');
  }
  async function sync(game) {
    if (!game) return close();
    desired = game;
    if (busy || (client && !client.socket.destroyed && sent === game.id)) return;
    busy = true;
    try {
      if (!client || client.socket.destroyed) {
        onStatus('connecting');
        client = await connect();
        if (!desired) return close();
      }
      const current = desired;
      const ok = await client.send(activity(current));
      if (!desired) return;
      sent = ok ? current.id : null;
      onStatus(ok ? 'sharing' : 'error');
    } catch { if (desired) onStatus('offline'); }
    finally { busy = false; }
  }
  return { sync, close };
}

module.exports = { activity, connect, presence };
