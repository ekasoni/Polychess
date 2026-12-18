import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTRY_COUNT, countryLabel, countryOptions } from '../web/js/countries.js';

test('la liste de pays comporte 249 codes ISO uniques et des libellés avec drapeaux', () => {
  const options = countryOptions().slice(1);
  const codes = options.map(({ value }) => value);
  assert.equal(COUNTRY_COUNT, 249);
  assert.equal(options.length, COUNTRY_COUNT);
  assert.equal(new Set(codes).size, COUNTRY_COUNT);
  assert.ok(codes.every((code) => /^[A-Z]{2}$/.test(code)));
  assert.match(options[0].label, /^🇨🇩 /);
  assert.match(options[1].label, /^🇨🇬 /);
});

test('le menu conserve les codes ISO attendus par la base et place la RDC en tête', () => {
  const options = countryOptions();
  assert.deepEqual(options[0], { value: '', label: 'Choisir un pays…' });
  assert.deepEqual(options[1], { value: 'CD', label: '🇨🇩 République démocratique du Congo' });
  assert.equal(countryLabel('cd'), '🇨🇩 République démocratique du Congo');
});

test('une valeur actuelle hors catalogue reste sélectionnable au lieu d’être perdue', () => {
  const options = countryOptions('XK');
  assert.deepEqual(options[1], { value: 'XK', label: '🌐 XK — pays actuel' });
  assert.equal(countryLabel('XK'), '🌐 XK');
});
