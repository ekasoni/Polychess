import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { playerAction } from '../supabase/functions/_shared/actions.js';

const migration=await readFile(new URL('../supabase/migrations/20261231000001_lichess_stockfish_academy.sql',import.meta.url),'utf8');

test('OAuth Lichess valide le profil réel et persiste uniquement son identifiant',async()=>{
  const calls=[];
  const result=await playerAction({action:'link_lichess_oauth',userId:'auth-user',params:{accessToken:'private-token-value-long'}},{
    store:{async getPlayerByUser(id){assert.equal(id,'auth-user');return{id:'player-1'};},async rpc(name,args){calls.push({name,args});return{accountId:17,username:'JoueurLichess',verified:true};}},
    connectors:{lichess:{async fetchOAuthAccount(token){assert.equal(token,'private-token-value-long');return{uid:'playeruid',username:'JoueurLichess'};}}},
  });
  assert.deepEqual(result,{accountId:17,username:'JoueurLichess',verified:true});
  assert.deepEqual(calls,[{name:'account_link_oauth',args:{p_player:'player-1',p_username:'JoueurLichess',p_uid:'playeruid'}}]);
  assert.ok(!JSON.stringify(calls).includes('private-token-value'));
});

test('l’action OAuth refuse les jetons absents avant toute association',async()=>{
  await assert.rejects(playerAction({action:'link_lichess_oauth',userId:'u',params:{}},{store:{async getPlayerByUser(){return{id:'p'};}},connectors:{lichess:{}}}),/jeton Lichess/i);
});

test('les solutions restent privées et les exercices enregistrent leur validation côté SQL',()=>{
  assert.match(migration,/create or replace function public\.submit_exercise_attempt/);
  assert.match(migration,/grant execute on function public\.submit_exercise_attempt\(uuid,text,bigint\) to authenticated/);
  assert.match(migration,/solution_uci/);
  assert.match(migration,/create table public\.chess_analyses/);
  assert.match(migration,/create policy chess_analyses_own[\s\S]*user_id=auth\.uid\(\)/);
});

test('la migration sépare XP pédagogique et Elo officiel',()=>{
  assert.match(migration,/learning_profiles/);
  assert.match(migration,/learning_level/);
  assert.doesNotMatch(migration,/update public\.players[\s\S]{0,250}elo/i);
});
