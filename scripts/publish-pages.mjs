import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

// 1. Rename dist/app.html -> dist/index.html
const distAppHtml = path.join(distDir, 'app.html');
const distIndexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(distAppHtml)) {
  fs.renameSync(distAppHtml, distIndexHtml);
}

// 2. Sync compiled production files to root for direct GitHub Pages branch hosting
if (fs.existsSync(distIndexHtml)) {
  fs.copyFileSync(distIndexHtml, path.join(rootDir, 'index.html'));
}

const distManifest = path.join(distDir, 'manifest.json');
if (fs.existsSync(distManifest)) {
  fs.copyFileSync(distManifest, path.join(rootDir, 'manifest.json'));
}

const distSw = path.join(distDir, 'sw.js');
if (fs.existsSync(distSw)) {
  fs.copyFileSync(distSw, path.join(rootDir, 'sw.js'));
}

const rootAssetsDir = path.join(rootDir, 'assets');
const distAssetsDir = path.join(distDir, 'assets');
if (fs.existsSync(rootAssetsDir)) {
  fs.rmSync(rootAssetsDir, { recursive: true, force: true });
}
if (fs.existsSync(distAssetsDir)) {
  fs.cpSync(distAssetsDir, rootAssetsDir, { recursive: true });
}

console.log('Synced production bundle (index.html, assets/, manifest.json) for GitHub Pages!');
