import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterRankingRows, normalizeRankingText, paginateRankingRows, sortRankingRows } from '../web/js/rankings-model.js';

const rows = [
  { name: 'Élodie A', username: 'elodie_a', country: 'CD', countryLabel: '🇨🇩 RD Congo', rank: 1, rating: 2100, points: 30, gain: 18, positionChange: 2, searchText: 'Élodie A elodie_a RD Congo 1 2100' },
  { name: 'Jean B', username: 'jb', country: 'CD', countryLabel: '🇨🇩 RD Congo', rank: 2, rating: 2000, points: 42, gain: -4, positionChange: -1, searchText: 'Jean B jb RD Congo 2 2000' },
  { name: 'Maya C', username: 'maya_c', country: 'FR', countryLabel: '🇫🇷 France', rank: 3, rating: null, points: null, gain: null, positionChange: 'new', searchText: 'Maya C maya_c France 3' },
];

test('la recherche ignore les accents et les filtres pays, position et mouvement se combinent', () => {
  assert.equal(normalizeRankingText('ÉLOdie'), 'elodie');
  const filtered = filterRankingRows(rows, { query: 'ELodie', country: 'CD', position: '10', movement: 'up' });
  assert.deepEqual(filtered.map((row) => row.name), ['Élodie A']);
  assert.equal(filterRankingRows(rows, { country: 'CD', movement: 'down' }).length, 1);
  assert.equal(filterRankingRows(rows, { movement: 'new' }).length, 1);
  assert.equal(filterRankingRows([{ name: 'Historique manquant', positionChange: null }], { movement: 'new' }).length, 0);
});

test('le tri place les valeurs absentes à la fin et trie les métriques décroissantes', () => {
  assert.deepEqual(sortRankingRows(rows, 'points').map((row) => row.name), ['Jean B', 'Élodie A', 'Maya C']);
  assert.deepEqual(sortRankingRows(rows, 'progression').map((row) => row.name), ['Élodie A', 'Jean B', 'Maya C']);
});

test('la pagination découpe les résultats et borne les pages demandées', () => {
  const many = Array.from({ length: 53 }, (_, i) => ({ name: `J${i}` }));
  assert.deepEqual(paginateRankingRows(many, 2, 25), {
    rows: many.slice(25, 50), page: 2, pageSize: 25, totalPages: 3, total: 53,
  });
  assert.equal(paginateRankingRows(many, 99, 25).page, 3);
  assert.equal(paginateRankingRows([], 1, 25).totalPages, 1);
});
