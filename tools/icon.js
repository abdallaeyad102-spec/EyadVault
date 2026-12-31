'use strict';

/**
 * Generates build/icon.png (256x256) and build/icon.ico from an inline SVG.
 * Run with Electron:  electron tools/icon.js
 */

const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const SIZE = 256;

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#9585ff"/>
      <stop offset="0.5" stop-color="#5b8cff"/>
      <stop offset="1" stop-color="#27c9ff"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="play" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#dfe7ff"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#1b1e6b" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="58" fill="#0b0d17"/>
  <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#bg)"/>
  <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#shine)"/>
  <circle cx="196" cy="60" r="86" fill="#ffffff" opacity="0.1"/>
  <circle cx="52" cy="212" r="70" fill="#1c1a78" opacity="0.22"/>
  <g filter="url(#shadow)">
    <path d="M102 78.5c0-7.2 8-11.6 14.2-7.8l70 43.6c5.9 3.7 5.9 12.3 0 16L116.2 174c-6.2 3.8-14.2-.6-14.2-7.8V78.5Z" fill="url(#play)"/>
  </g>
  <path d="M64 104c-8 15-8 36 0 51" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" opacity="0.55"/>
  <path d="M44 90c-13 24-13 59 0 83" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" opacity="0.28"/>
  <circle cx="102" cy="77" r="7" fill="#ffffff" opacity="0.0"/>
</svg>`;

function buildIco(png) {
  // ICO container with a single 256x256 PNG image (supported since Vista).
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); // width 256
  entry.writeUInt8(0, 1); // height 256
  entry.writeUInt8(0, 2); // palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12);
  return Buffer.concat([header, entry, png]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true },
  });
  const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body>${svg}</body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 500));
  const image = await win.webContents.capturePage();
  const outDir = path.join(__dirname, '..', 'build');
  fs.mkdirSync(outDir, { recursive: true });
  const png = image.toPNG();
  // capturePage returns a DIP-sized image; resize to exactly 256 for the ICO.
  const png256 = image.resize({ width: SIZE, height: SIZE, quality: 'best' }).toPNG();
  fs.writeFileSync(path.join(outDir, 'icon.png'), png256);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), buildIco(png256));
  console.log('icon written:', png256.length, 'bytes (capture', png.length, ')');
  app.quit();
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
