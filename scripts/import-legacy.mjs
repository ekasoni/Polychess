#!/usr/bin/env node
// Convertit une sauvegarde mysqldump de l'ancien site PHP en un fichier SQL à exécuter dans Supabase (éditeur SQL).
// Usage : node scripts/import-legacy.mjs <sauvegarde.sql> [sortie.sql]
// Le script ne se connecte à rien : il lit le fichier et écrit du SQL que VOUS relisez puis exécutez.
// Données reprises : membres (+ e-mail/téléphone privés), équipe, actualités, galeries, photos, partenaires, textes « à propos », tournois du club.
// À exécuter UNE seule fois (les photos et partenaires n'ont pas de clé unique). Non repris : Elo saisis à la main (le nouveau système calcule l'Elo depuis Chess.com/Lichess), journaux, comptes administrateurs (à recréer dans Supabase Auth).
import fs from 'node:fs';

/** Découpe les valeurs d'un INSERT mysqldump : 'texte', NULL, nombres ; gère '' et \' \n \\ dans les chaînes. */
export function parseValues(s) {
  const out = []; let i = 0;
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === ',') i++;
    if (i >= s.length) break;
    if (s[i] === "'") {
      let v = ''; i++;
      while (i < s.length) {
        const c = s[i];
        if (c === '\\') { const n = s[i + 1]; v += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n === '0' ? '\0' : n; i += 2; }
        else if (c === "'" && s[i + 1] === "'") { v += "'"; i += 2; }
        else if (c === "'") { i++; break; }
        else { v += c; i++; }
      }
      out.push(v);
    } else { let j = i; while (j < s.length && s[j] !== ',') j++; const t = s.slice(i, j).trim(); out.push(/^null$/i.test(t) ? null : t); i = j; }
  }
  return out;
}
export function parseDump(text) {
  const tables = {}; const re = /INSERT INTO `(\w+)` \(([^)]*)\) VALUES \((.*)\);\s*$/;
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line); if (!m) continue;
    const cols = m[2].split(',').map((c) => c.trim().replace(/`/g, '')); const vals = parseValues(m[3]);
    (tables[m[1]] ??= []).push(Object.fromEntries(cols.map((c, k) => [c, vals[k] ?? null])));
  }
  return tables;
}

const q = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''").replace(/\0/g, '')}'`);
const date = (v) => (v && !/^0000/.test(v) ? q(v) : 'null');
const num = (v, d = 'null') => (v != null && v !== '' && !Number.isNaN(Number(v)) ? String(Number(v)) : d);
const bool = (v) => (v === '1' || v === 1 ? 'true' : 'false');
const slug = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sans-titre';
const file = (dir, v) => (!v ? null : /^https?:\/\//.test(v) ? v : `legacy/${dir}/${String(v).replace(/^.*[\\/]/, '')}`);

export function convert(t) {
  const sql = []; const files = new Set(); const warn = [];
  const f = (dir, v) => { const p = file(dir, v); if (p && !/^https?:/.test(p)) files.add(p); return p; };
  sql.push('-- Import de l\'ancien site PolyChess (généré par scripts/import-legacy.mjs). À relire avant exécution.', 'begin;');

  const members = (t.membres ?? []).filter((m) => (m.prenom || m.nom));
  for (const m of members) {
    const name = [m.prenom, m.nom].filter(Boolean).join(' ').trim();
    const cat = ['Expert', 'Compétiteur', 'Loisir'].includes(m.categorie) ? m.categorie : 'Loisir';
    sql.push(`with p as (insert into public.players (first_name, last_name, display_name, photo, category, status, is_public, joined_at) select ${q(m.prenom)}, ${q(m.nom)}, ${q(name)}, ${q(f('membres', m.photo))}, ${q(cat)}, ${m.actif === '0' ? "'inactive'" : "'active'"}, ${m.actif === '0' ? 'false' : 'true'}, ${date(m.date_inscription)} where not exists (select 1 from public.players where display_name = ${q(name)}) returning id)`,
      `insert into public.player_private (player_id, email, phone, birth_date) select id, ${q((m.email ?? '').toLowerCase() || null)}, ${q(m.telephone)}, ${date(m.date_naissance)} from p;`);
    if (m.chess_com_pseudo || m.lichess_pseudo) warn.push(`${name} : pseudos ${[m.chess_com_pseudo && `Chess.com « ${m.chess_com_pseudo} »`, m.lichess_pseudo && `Lichess « ${m.lichess_pseudo} »`].filter(Boolean).join(', ')} — le joueur devra les associer et les vérifier lui-même.`);
  }
  const byOldId = Object.fromEntries(members.map((m) => [m.id, m]));
  for (const e of t.equipe_dirigeante ?? []) {
    const m = byOldId[e.membre_id]; if (!m || !m.email) { warn.push(`Équipe : membre ${e.membre_id} introuvable ou sans e-mail, ligne ignorée.`); continue; }
    sql.push(`insert into public.team_members (player_id, role_title, sort_order, bio, facebook, twitter, linkedin) select p.player_id, ${q(e.poste)}, ${num(e.ordre, '0')}, ${q(e.bio)}, ${q(e.facebook)}, ${q(e.twitter)}, ${q(e.linkedin)} from public.player_private p where lower(p.email) = ${q(m.email.toLowerCase())} limit 1;`);
  }
  for (const n of t.actualites ?? []) {
    sql.push(`insert into public.news (title, slug, content, excerpt, image, category, views, is_published, published_at) values (${q(n.titre)}, ${q(n.slug || slug(n.titre))}, ${q(n.contenu ?? '')}, ${q(n.extrait)}, ${q(f('actualites', n.image))}, ${q(n.categorie)}, ${num(n.vues, '0')}, ${bool(n.est_publie)}, ${date(n.date_publication) === 'null' ? 'now()' : date(n.date_publication)}) on conflict (slug) do nothing;`);
  }
  for (const g of t.galeries ?? []) {
    const gs = g.slug || slug(g.titre);
    sql.push(`insert into public.galleries (title, slug, description, cover, category, created_on) values (${q(g.titre)}, ${q(gs)}, ${q(g.description)}, ${q(f('galeries', g.couverture))}, ${q(g.categorie)}, ${date(g.date_creation) === 'null' ? 'now()' : date(g.date_creation)}) on conflict (slug) do nothing;`);
    for (const p of (t.photos ?? []).filter((x) => x.galerie_id === g.id)) sql.push(`insert into public.photos (gallery_id, file, caption, sort_order) select id, ${q(f('galeries', p.fichier))}, ${q(p.legende)}, ${num(p.ordre, '0')} from public.galleries where slug = ${q(gs)};`);
  }
  for (const s of t.sponsors ?? []) sql.push(`insert into public.sponsors (name, logo, description, website, category, sort_order, is_active) values (${q(s.nom)}, ${q(f('sponsors', s.logo))}, ${q(s.description)}, ${q(s.site_web)}, ${q(s.categorie)}, ${num(s.ordre, '0')}, ${bool(s.actif)});`);
  for (const a of t.about_content ?? []) {
    if (!a.section) continue;
    sql.push(`insert into public.about_sections (section, title, content, image) values (${q(a.section)}, ${q(a.titre ?? a.section)}, ${q(a.contenu ?? '')}, ${q(f('about', a.image))}) on conflict (section) do update set title = excluded.title, content = excluded.content, image = excluded.image;`);
  }
  for (const to of t.tournois ?? []) {
    const start = to.date_debut; if (!start || /^0000/.test(start)) { warn.push(`Tournoi « ${to.nom} » sans date de début : ignoré.`); continue; }
    const minutes = to.date_fin && !/^0000/.test(to.date_fin) ? Math.max(5, Math.round((Date.parse(to.date_fin) - Date.parse(start)) / 60000) || 240) : 240;
    const status = /term|fini|clos/i.test(to.statut ?? '') ? 'completed' : /cours/i.test(to.statut ?? '') ? 'in_progress' : /annul/i.test(to.statut ?? '') ? 'cancelled' : 'published';
    const ts = to.slug || slug(to.nom);
    sql.push(`insert into public.tournaments (slug, name, description, image, venue, location, platform, category, format, scope, starts_at, duration_minutes, status, rated_internally) values (${q(ts)}, ${q(to.nom)}, ${q(to.description)}, ${q(f('tournois', to.image))}, 'in_person', 'Club', null, null, 'other', 'interne', ${q(start)}, ${minutes}, ${q(status)}, false) on conflict (slug) do nothing;`);
    if (status === 'completed' && to.vainqueur) sql.push(`insert into public.tournament_standings (tournament_id, username, rank, score, source) select id, ${q(to.vainqueur)}, 1, 0, 'manuel' from public.tournaments where slug = ${q(ts)};`);
  }
  sql.push('commit;');
  return { sql: sql.join('\n') + '\n', files: [...files].sort(), warnings: warn };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [input, output = 'import-legacy.sql'] = process.argv.slice(2);
  if (!input) { console.error('Usage : node scripts/import-legacy.mjs <sauvegarde.sql> [sortie.sql]'); process.exit(1); }
  const r = convert(parseDump(fs.readFileSync(input, 'utf8')));
  fs.writeFileSync(output, r.sql, { mode: 0o600 });
  console.log(`SQL écrit dans ${output} (contient des données personnelles : ne le partagez pas).`);
  if (r.files.length) console.log(`\nImages à envoyer dans le bucket « media » (dossier indiqué) :\n  ${r.files.join('\n  ')}`);
  if (r.warnings.length) console.log(`\nÀ savoir :\n  - ${r.warnings.join('\n  - ')}`);
}
