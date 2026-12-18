import { newDb } from './harness.js';
export async function addPlayer(db, name, accounts = {}) {
  const { rows: [p] } = await db.query(`insert into players (first_name,last_name,display_name) values ($1,'Test',$1) returning id`, [name]);
  for (const [platform, cfg] of Object.entries(accounts)) {
    const { rows: [{ r: link }] } = await db.query(`select account_link($1,$2,$3,$4,$3) r`, [p.id, platform, cfg.name, cfg.uid ?? 'uid-' + cfg.name]);
    await db.query(`select account_verify_apply($1,$2,$3::jsonb)`, [p.id, link.accountId, JSON.stringify({ uid: cfg.uid ?? 'uid-' + cfg.name, status: 'active', proofText: link.verification_code })]);
    await db.query(`select account_save_ratings($1,$2,$3::jsonb)`, [link.accountId, cfg.uid ?? 'uid-' + cfg.name, JSON.stringify(cfg.ratings ?? {})]);
    cfg.accountId = link.accountId;
  }
  return p.id;
}
export const rt = (rating, games = 100) => ({ rating, games, wins: 40, losses: 40, draws: games - 80, best: rating + 50, provisional: false });
