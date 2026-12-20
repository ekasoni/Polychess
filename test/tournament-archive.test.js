import test from 'node:test';
import assert from 'node:assert/strict';
import { TOURNAMENT_ARCHIVE } from '../web/js/pages/tournament-archive.js';

test('l’archive contient les six événements fournis pour les saisons 2025 et 2026', () => {
  assert.equal(TOURNAMENT_ARCHIVE.length, 6);
  assert.deepEqual([...new Set(TOURNAMENT_ARCHIVE.map((event) => event.season))].sort(), [2025, 2026]);
  assert.equal(TOURNAMENT_ARCHIVE.filter((event) => event.season === 2025).length, 3);
  assert.equal(TOURNAMENT_ARCHIVE.filter((event) => event.season === 2026).length, 3);
  const featured = TOURNAMENT_ARCHIVE.find((event) => event.id === 'grand8-2026');
  assert.equal(featured?.title, 'Grand 8 de PolyChess');
  assert.match(featured?.url ?? '', /^https:\/\/tornelo\.com\//);
});

test('les sources externes restent celles fournies et les événements sans lien restent sans lien', () => {
  const linked = TOURNAMENT_ARCHIVE.filter((event) => event.url);
  assert.equal(linked.length, 4);
  for (const event of linked) {
    assert.equal(new URL(event.url).protocol, 'https:');
    assert.ok(event.source);
  }
  const inPerson = TOURNAMENT_ARCHIVE.filter((event) => event.season === 2025 && event.format === 'Présentiel');
  assert.equal(inPerson.length, 2);
  assert.ok(inPerson.every((event) => !event.url && event.description.includes('PGN')));
  assert.ok(TOURNAMENT_ARCHIVE.every((event) => !('result' in event) && !('winner' in event)));
});
