import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = readFileSync(resolve(root, 'web/js/pages/home.js'), 'utf8');
const styles = readFileSync(resolve(root, 'web/css/polish.css'), 'utf8');

test('la vidéo fournie est intégrée en arrière-plan du hero et respecte la réduction du mouvement', () => {
  assert.ok(existsSync(resolve(root, 'web/assets/chess-hero-background.mp4')));
  assert.match(home, /prefers-reduced-motion: reduce/);
  assert.match(home, /assets\/chess-hero-background\.mp4/);
  assert.match(home, /autoplay:\s*true/);
  assert.match(home, /muted:\s*true/);
  assert.match(home, /video\.muted\s*=\s*true/);
  assert.match(home, /video\.play\(\)\.catch/);
  assert.match(home, /loop:\s*true/);
  assert.match(styles, /\.hero-background-video[\s\S]*?object-fit:\s*cover/);
  assert.match(styles, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.hero-background-video\s*\{\s*display:\s*none/);
});
