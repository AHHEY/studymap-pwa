import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'www');

const ITEMS = [
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js',
  'js',
  'data',
  'icons',
];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const item of ITEMS) {
  const src = path.join(rootDir, item);
  const dst = path.join(outDir, item);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing runtime asset: ${item}`);
  }
  fs.cpSync(src, dst, { recursive: true });
}

console.log(`Prepared ${outDir} with ${ITEMS.length} runtime entries.`);
