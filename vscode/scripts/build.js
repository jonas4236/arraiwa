'use strict';
// Copies the shared UI from the desktop app (../src, ../assets) into media/,
// so the extension and the desktop app always use the same UI code.
// Runs automatically before `vsce package` / `vsce publish` (vscode:prepublish).

const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ext = path.resolve(__dirname, '..');
const root = path.resolve(ext, '..');
const media = path.join(ext, 'media');

// 1. build Tailwind CSS from the desktop app's source (scans ../src for classes)
execSync('npm run build:css', { cwd: root, stdio: 'inherit' });

// 2. copy shared files
const files = [
  ['src/index.html', 'index.html'],
  ['src/output.css', 'output.css'],
  ['src/editor.js', 'editor.js'],
  ['src/ui.js', 'ui.js'],
  ['src/renderer.js', 'renderer.js'],
  ['assets/logo-light.png', 'logo-light.png'],
  ['assets/icon.png', 'icon.png'],
];
fs.rmSync(media, { recursive: true, force: true });
fs.mkdirSync(media, { recursive: true });
for (const [from, to] of files) {
  fs.copyFileSync(path.join(root, from), path.join(media, to));
}
console.log(`Copied ${files.length} shared UI files into vscode/media`);
