import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'web');
const engineDir = join(web, 'assets', 'stockfish');
const vendorDir = join(web, 'js', 'vendor');
await mkdir(engineDir, { recursive: true });
await mkdir(vendorDir, { recursive: true });

const engineFiles = [
  ['stockfish-18-lite-single.js', '5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391'],
  ['stockfish-18-lite-single.wasm', 'a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1'],
];
for (const [name, expected] of engineFiles) {
  const destination = join(engineDir, name);
  try {
    const bytes = await readFile(destination);
    if (createHash('sha256').update(bytes).digest('hex') === expected) continue;
  } catch { /* installation or cache is incomplete */ }
  const url = `https://unpkg.com/stockfish@18.0.8/bin/${name}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Téléchargement Stockfish impossible (${name}, HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== expected) throw new Error(`Empreinte Stockfish inattendue pour ${name}; le fichier n’a pas été installé.`);
  await writeFile(destination, bytes);
}

// Stockfish.js resolves its companion WASM as `stockfish.wasm` by default.
// Keep this compatibility filename in sync with the versioned asset on every install/build.
await copyFile(join(engineDir, 'stockfish-18-lite-single.wasm'), join(engineDir, 'stockfish.wasm'));

let chess;
for (const candidate of [join(root, 'node_modules', 'chess.js'), join(web, 'node_modules', 'chess.js')]) {
  try { await access(join(candidate, 'dist', 'esm', 'chess.js')); chess = candidate; break; } catch { /* try the other install root */ }
}
if (!chess) throw new Error('La bibliothèque chess.js n’a pas été installée.');
await copyFile(join(chess, 'dist', 'esm', 'chess.js'), join(vendorDir, 'chess.js'));
let chessLicense = '';
for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
  try { chessLicense = await readFile(join(chess, name), 'utf8'); break; } catch { /* try the next common name */ }
}
if (chessLicense) await writeFile(join(engineDir, 'chess.js-LICENSE.txt'), chessLicense);
const licenseUrl = 'https://unpkg.com/stockfish@18.0.8/Copying.txt';
const licenseResponse = await fetch(licenseUrl, { signal: AbortSignal.timeout(30_000) });
if (!licenseResponse.ok) throw new Error(`Licence Stockfish indisponible (HTTP ${licenseResponse.status}).`);
const license = await licenseResponse.text();
if (!license.includes('GNU GENERAL PUBLIC LICENSE')) throw new Error('Le texte de licence Stockfish reçu est invalide.');
await writeFile(join(engineDir, 'COPYING.txt'), license);
await writeFile(join(engineDir, 'SOURCE.txt'), [
  'Stockfish.js 18.0.8, single-threaded lite WASM build.',
  'Package: https://www.npmjs.com/package/stockfish/v/18.0.8',
  'JavaScript/WASM source: https://github.com/nmrugg/stockfish.js/tree/v18.0.8',
  'Stockfish source: https://github.com/official-stockfish/Stockfish/tree/sf_18',
  'The paired JS and WASM files are fetched at install time and SHA-256 checked.',
].join('\n') + '\n');
console.log('Moteur Stockfish 18 lite single-thread et notices de licence installés.');
