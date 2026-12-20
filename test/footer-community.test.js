import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(resolve(root, 'web/index.html'), 'utf8');

const links = [
  ['https://chat.whatsapp.com/BTIbQdT3p0e1nFEMjkftJf?s=cl&amp;p=a&amp;iam=2', 'whatsapp.svg'],
  ['https://discord.gg/88XCbbgaF', 'discord.svg'],
  ['https://lichess.org/team/polychessunikin', 'lichess.svg'],
  ['https://www.chess.com/club/polychess-kinshasa/join', 'chessdotcom.svg'],
];

test('le footer expose les quatre communautés avec une icône locale décorative', () => {
  for (const [href, icon] of links) {
    const start = html.indexOf(`<a class="footer-community-link" href="${href}"`);
    assert.notEqual(start, -1, `lien communautaire manquant : ${href}`);
    const end = html.indexOf('</a>', start);
    assert.notEqual(end, -1, `lien communautaire incomplet : ${href}`);
    const anchor = html.slice(start, end + '</a>'.length);
    assert.ok(anchor.includes(`src="assets/community/${icon}"`));
    assert.ok(anchor.includes('alt="" aria-hidden="true"'));
    assert.ok(existsSync(resolve(root, 'web/assets/community', icon)), `icône absente : ${icon}`);
  }
});
