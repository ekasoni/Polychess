import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from './harness.js';
test('migrations 001-007 s\'appliquent', async () => {
  const db = await newDb();
  const r = await db.query("select count(*)::int n from information_schema.tables where table_schema='public'");
  assert.ok(r.rows[0].n > 25);
});
