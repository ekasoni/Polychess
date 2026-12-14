import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createServer } from '../src/server.js';
import { fakeConnectors, rt } from './helpers.js';

async function boot() {
  const config = loadConfig({ DISABLE_SCHEDULER: '1', ADMIN_TOKEN: 'admin-secret', REQUEST_GAP_MS: '0' });
  const fake = fakeConnectors();
  const { server, ctx } = createServer({ config, db: openDb(':memory:'), connectors: fake.connectors });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, token } = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  return { server, ctx, fake, call, close: () => new Promise((r) => server.close(r)) };
}

test('API de bout en bout : profil, comptes, classement, tournoi, permissions', async () => {
  const { ctx, fake, call, close } = await boot();
  try {
    // création de profil + jeton unique
    const created = await call('POST', '/api/players', { body: { display_name: 'Josh' } });
    assert.equal(created.status, 201);
    const tok = created.body.token; const id = created.body.id;
    assert.equal((await call('POST', '/api/players', { body: { display_name: 'josh' } })).status, 409);
    assert.equal((await call('POST', '/api/players', { body: { display_name: 'x' } })).status, 400);

    // un autre joueur ne peut pas agir sur ce profil
    const other = (await call('POST', '/api/players', { body: { display_name: 'Autre' } })).body;
    fake.state.lichess.users.josh_li = { uid: 'josh_li', ratings: { blitz: rt(1800) }, proof: '' };
    assert.equal((await call('POST', `/api/players/${id}/accounts`, { token: other.token, body: { platform: 'lichess', username: 'josh_li' } })).status, 403);
    assert.equal((await call('POST', `/api/players/${id}/accounts`, { body: { platform: 'lichess', username: 'josh_li' } })).status, 401);

    const link = await call('POST', `/api/players/${id}/accounts`, { token: tok, body: { platform: 'lichess', username: 'josh_li' } });
    assert.equal(link.status, 201);
    assert.equal((await call('POST', `/api/players/${id}/accounts/${link.body.accountId}/verify`, { token: tok })).status, 422); // pas de preuve
    fake.state.lichess.users.josh_li.proof = link.body.verification_code;
    assert.equal((await call('POST', `/api/players/${id}/accounts/${link.body.accountId}/verify`, { token: tok })).body.status, 'verified');
    await ctx.sync.drain();

    const manual = await call('POST', `/api/sync/${id}`, { token: tok });
    assert.equal(manual.status, 202);
    assert.equal(manual.body.queued.sync_account.length, 1);
    assert.equal(manual.body.queued.sync_games.length, 1);
    assert.equal((await call('POST', `/api/sync/${id}`, { token: tok })).status, 429);

    const prof = await call('GET', `/api/players/${id}`);
    assert.equal(prof.body.ratings.blitz.reference.rating, 1800);
    assert.equal(prof.body.ratings.blitz.reference.provisional, true);
    assert.equal(JSON.stringify(prof.body).includes('token'), false); // aucune fuite de secret
    assert.equal(JSON.stringify(prof.body).includes(link.body.verification_code), false);

    const rk = await call('GET', '/api/rankings?scope=reference&category=blitz');
    assert.equal(rk.body.rows[0].name, 'Josh');
    assert.equal((await call('GET', '/api/rankings?scope=nimporte')).status, 400);

    // routes d'administration protégées
    const body = { name: 'Arena API', platform: 'lichess', category: 'blitz', format: 'arena', starts_at: new Date(Date.now() + 86_400_000 * 2).toISOString(), duration_minutes: 60 };
    assert.equal((await call('POST', '/api/tournaments', { body })).status, 401);
    assert.equal((await call('POST', '/api/tournaments', { token: tok, body })).status, 403);
    const t = await call('POST', '/api/tournaments', { token: 'admin-secret', body });
    assert.equal(t.status, 201);
    assert.equal((await call('GET', '/api/tournaments')).body.length, 0); // brouillon invisible au public
    assert.equal((await call('GET', `/api/tournaments/${t.body.id}`)).status, 404);
    for (const to of ['published', 'registration_open']) assert.equal((await call('POST', `/api/tournaments/${t.body.id}/transition`, { token: 'admin-secret', body: { to } })).status, 200);
    const reg = await call('POST', `/api/tournaments/${t.body.id}/register`, { token: tok });
    assert.equal(reg.status, 201); assert.equal(reg.body.polyfun_status, 'registered'); assert.equal(reg.body.external_status, 'pending');
    assert.equal((await call('POST', `/api/tournaments/${t.body.id}/register`, { token: tok })).status, 409);
    const me = await call('GET', '/api/me', { token: tok });
    assert.equal(me.body.registrations.length, 1);
    assert.ok(me.body.accounts[0].games_synced_at);
    assert.ok(me.body.notifications.some((n) => n.kind === 'registration'));

    // supervision
    assert.equal((await call('GET', '/api/admin/sync-status')).status, 401);
    const ov = await call('GET', '/api/admin/overview', { token: 'admin-secret' });
    assert.equal(ov.body.players, 2);
    const audit = await call('GET', '/api/admin/audit', { token: 'admin-secret' });
    assert.ok(audit.body.some((a) => a.action === 'tournament.create' && a.actor === 'admin'));

    // statique et sécurité
    const home = await call('GET', '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await call('GET', '/..%2Fpackage.json')).status, 404);
    assert.equal((await call('GET', '/api/inconnue')).status, 404);
  } finally { await close(); }
});
