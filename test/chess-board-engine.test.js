import test from 'node:test';
import assert from 'node:assert/strict';
import { pieceGlyph } from '../web/js/chess-board.js';
import { parseUciInfo } from '../web/js/stockfish.js';

test('toutes les pièces blanches et noires ont un glyphe embarqué', () => {
  for (const color of ['w', 'b']) {
    for (const type of ['k', 'q', 'r', 'b', 'n', 'p']) {
      assert.ok(pieceGlyph({ color, type }), `glyphe manquant: ${color}${type}`);
    }
  }
  assert.equal(pieceGlyph({ color: 'w', type: 'k' }), '♔');
  assert.equal(pieceGlyph({ color: 'b', type: 'p' }), '♟');
});

test('le parseur UCI récupère score, profondeur et variante', () => {
  assert.deepEqual(parseUciInfo('info depth 18 multipv 1 score cp 34 pv e2e4 e7e5'), {
    depth: 18, multipv: 1, score: { type: 'cp', value: 34 }, pv: ['e2e4', 'e7e5'],
  });
  assert.deepEqual(parseUciInfo('info depth 22 score mate -3 pv e2e4'), {
    depth: 22, multipv: 1, score: { type: 'mate', value: -3 }, pv: ['e2e4'],
  });
});
