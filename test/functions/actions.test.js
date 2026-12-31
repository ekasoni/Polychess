import test from 'node:test';
import assert from 'node:assert/strict';
import { adminAction, playerAction } from '../../supabase/functions/_shared/actions.js';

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


test('l’association Lichess OAuth valide le jeton et n’envoie au stockage que l’identité', async () => {
  const calls=[];
  const linked=await playerAction({action:'link_lichess_oauth',userId:'u1',params:{accessToken:'opaque-test-token-value-long-enough'}},{
    store:{async getPlayerByUser(){return{id:'p1'};},async rpc(name,args){calls.push({name,args});return{verified:true};}},
    connectors:{lichess:{async fetchOAuthAccount(token){assert.equal(token,'opaque-test-token-value-long-enough');return{uid:'lichess-uid',username:'JoueurLichess'};}}},
  });
  assert.deepEqual(linked,{verified:true});
  assert.deepEqual(calls,[{name:'account_link_oauth',args:{p_player:'p1',p_username:'JoueurLichess',p_uid:'lichess-uid'}}]);
});

test('l’association Lichess OAuth refuse un jeton absent', async () => {
  await assert.rejects(playerAction({action:'link_lichess_oauth',userId:'u1',params:{}},{
    store:{async getPlayerByUser(){return{id:'p1'};}},connectors:{lichess:{}},
  }),/Jeton Lichess/);
});
