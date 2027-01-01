'use strict';

/**
 * Generates the app icons from build/logo.png (the source logo):
 *   build/icon.png            256x256 (README / window)
 *   build/icon.ico            multi-size Windows icon (16..256)
 *   public/assets/logo.png    256x256 in-app brand mark
 *   public/assets/favicon.png 64x64 favicon
 * Run with Electron:  npx electron tools/icon.js
 */

const { app, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

function resized(source, size) {
  return source.resize({ width: size, height: size, quality: 'best' });
}

function buildIco(frames) {
  // ICO container with one PNG image per size (supported since Vista).
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const entries = [];
  const payloads = [];
  let offset = 6 + 16 * frames.length;
  for (const { size, png } of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height (0 = 256)
    entry.writeUInt8(0, 2); // palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    payloads.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...payloads]);
}

app.whenReady().then(() => {
  const root = path.join(__dirname, '..');
  const sourcePath = path.join(root, 'build', 'logo.png');
  const source = nativeImage.createFromPath(sourcePath);
  if (source.isEmpty()) throw new Error(`could not read ${sourcePath}`);
  const writePng = (rel, image) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const png = image.toPNG();
    fs.writeFileSync(file, png);
    const { width, height } = image.getSize();
    console.log(`${rel}: ${width}x${height} (${png.length} bytes)`);
  };
  writePng('build/icon.png', resized(source, 256));
  writePng('public/assets/logo.png', resized(source, 256));
  writePng('public/assets/favicon.png', resized(source, 64));
  const frames = ICO_SIZES.map((size) => ({ size, png: resized(source, size).toPNG() }));
  const ico = buildIco(frames);
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), ico);
  console.log(`build/icon.ico: ${ICO_SIZES.join(', ')} (${ico.length} bytes)`);
  app.quit();
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
