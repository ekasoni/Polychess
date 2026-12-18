import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { newDb } from './harness.js';
import { parseDump, parseValues, convert } from '../../scripts/import-legacy.mjs';

test('parseValues gère les apostrophes, NULL et les retours à la ligne', () => {
  assert.deepEqual(parseValues("'a\\'b', NULL, '12', 'l1\\nl2', 'x''y'"), ["a'b", null, '12', 'l1\nl2', "x'y"]);
});

test('le SQL généré à partir d\'une ancienne sauvegarde s\'exécute sur le nouveau schéma', async () => {
  const r = convert(parseDump(fs.readFileSync(new URL('../fixtures/legacy-sample.sql', import.meta.url), 'utf8')));
  assert.ok(r.files.includes('legacy/membres/a.png'));
  assert.ok(r.warnings.some((w) => /aline_cc/.test(w)));
  const db = await newDb({ skip: ['_cron'] });
  await db.exec(r.sql);
  const n = async (t) => (await db.query(`select count(*)::int n from public.${t}`)).rows[0].n;
  assert.equal(await n('players'), 2);
  assert.equal(await n('player_private'), 2);
  assert.equal(await n('team_members'), 1);
  assert.equal(await n('news'), 1);
  assert.equal(await n('photos'), 1);
  assert.equal(await n('tournaments'), 1);
  assert.equal(await n('tournament_standings'), 1);
  const p = (await db.query(`select p.display_name, p.status, pp.birth_date from public.players p join public.player_private pp on pp.player_id = p.id order by p.display_name`)).rows;
  assert.equal(p[0].display_name, "Aline O'Brien"); assert.equal(p[0].birth_date, null); assert.equal(p[1].status, 'inactive');
  const t = (await db.query(`select venue, rated_internally, status, duration_minutes from public.tournaments`)).rows[0];
  assert.deepEqual(t, { venue: 'in_person', rated_internally: false, status: 'completed', duration_minutes: 480 });
});
