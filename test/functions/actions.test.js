import test from 'node:test';
import assert from 'node:assert/strict';
import { adminAction } from '../../supabase/functions/_shared/actions.js';

test('l’action admin liste l’équipe Lichess officielle en lecture seule', async () => {
  let requested;
  const event = { id: 'ARENA001', format: 'arena' };
  const result = await adminAction({ action: 'list_club_tournaments', actor: 'admin:test' }, {
    store: {},
    connectors: { lichess: {
      capabilities: { listClubTournaments: true },
      async fetchClubTournaments(teamId, options) { requested = { teamId, options }; return [event]; },
    } },
  });
  assert.deepEqual(requested, { teamId: 'polychessunikin', options: { max: 40 } });
  assert.deepEqual(result, { platform: 'lichess', teamId: 'polychessunikin', tournaments: [event] });
});

test('l’action refuse une plateforme sans adaptateur de découverte de tournois', async () => {
  await assert.rejects(adminAction({ action: 'list_club_tournaments' }, {
    store: {}, connectors: { lichess: { capabilities: { listClubTournaments: false } } },
  }), /pas disponible sur cette plateforme/i);
});
