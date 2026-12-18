import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newDb, MIGRATIONS_DIR } from './harness.js';

test('remédiation de vérification : cotes conservées, anciens comptes remis en attente', async () => {
  const db = await newDb({ skip: ['_cron', '20261219000001_restore_external_account_verification.sql'] });
  const { rows: [player] } = await db.query(`
    insert into players (first_name, last_name, display_name)
    values ('Maya', 'Test', 'Maya Test') returning id
  `);
  const { rows: [account] } = await db.query(`
    insert into external_accounts
      (player_id, platform, username, username_lower, external_uid, status, verified_at)
    values ($1, 'lichess', 'maya_test', 'maya_test', 'lichess-maya', 'verified', now())
    returning id
  `, [player.id]);
  await db.query(`
    insert into external_ratings (account_id, player_id, platform, category, rating, games)
    values ($1, $2, 'lichess', 'blitz', 1820, 34)
  `, [account.id, player.id]);

  const sql = readFileSync(join(MIGRATIONS_DIR, '20261219000001_restore_external_account_verification.sql'), 'utf8');
  await db.exec(sql);

  const { rows: [restored] } = await db.query(`
    select status, verification_code, verified_at
      from external_accounts where id = $1
  `, [account.id]);
  assert.equal(restored.status, 'pending');
  assert.match(restored.verification_code, /^POLYCHESS-[0-9A-F]{8}$/);
  assert.equal(restored.verified_at, null);
  const { rows: [rating] } = await db.query(`select rating from external_ratings where account_id = $1`, [account.id]);
  assert.equal(rating.rating, 1820);
  const { rows: [eligibility] } = await db.query(`select eligible, reasons from player_eligibility where player_id = $1`, [player.id]);
  assert.equal(eligibility.eligible, false);
  assert.ok(eligibility.reasons.some((reason) => reason.includes('non vérifié')));
});
