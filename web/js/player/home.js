import { h, avatar, badge, field, readForm, imageField, busy, toast, emptyState, fmtRating, fmtDate, CATEGORY, PLATFORM, T_STATUS, link } from '../ui.js';
import { q, db, rpc, state, refreshState } from '../api.js';
import { countryOptions } from '../countries.js';
import { navigate } from '../router.js';
import { wrap, pageHead } from '../pages/_common.js';

const STATUS = { active: ['Actif', 'ok'], suspended: ['Suspendu', 'bad'], inactive: ['Inactif', ''] };
const COUNTRY_CODES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const regionNames = new Intl.DisplayNames(['fr'], { type: 'region' });
const flag = (code) => String.fromCodePoint(...code.toUpperCase().split('').map((c) => 127397 + c.charCodeAt(0)));
const COUNTRY_OPTIONS = [{ value: '', label: '— Choisir un pays —' }, ...COUNTRY_CODES.map((code) => ({ value: code, label: `${flag(code)}  ${regionNames.of(code)}` })).sort((a, b) => a.label.localeCompare(b.label, 'fr'))];
const countryCode = (value) => {
  if (!value) return '';
  const raw = String(value).trim().toUpperCase();
  if (COUNTRY_CODES.includes(raw)) return raw;
  const aliases = { 'RDC': 'CD', 'REPUBLIQUE DEMOCRATIQUE DU CONGO': 'CD', 'CONGO-KINSHASA': 'CD', 'ETATS-UNIS': 'US', 'ROYAUME-UNI': 'GB' };
  if (aliases[raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')]) return aliases[raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
  return COUNTRY_CODES.find((code) => regionNames.of(code)?.toLowerCase() === String(value).trim().toLowerCase()) ?? '';
};

export default async () => {
  if (!state.player) {
    const input = field({ label: 'Nom affiché', name: 'name', value: state.user?.user_metadata?.display_name ?? '', hint: 'Si le club a déjà une fiche à votre adresse e-mail confirmée, elle sera rattachée automatiquement.', maxlength: 60 });
    const country = field({ label: 'Pays', name: 'country', type: 'select', options: countryOptions(), required: true });
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); const v = readForm(form); const btn = form.querySelector('button'); const ok = await busy(btn, async () => { await rpc('claim_profile', { p_display_name: v.name }); await q(db.from('players').update({ country: v.country }).eq('user_id', state.user.id).select('id')); await refreshState(); return true; }, { success: 'Profil créé.' }); if (ok) navigate('/mon-espace'); } }, h('div', { class: 'form-grid' }, input, country), h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Créer mon profil joueur')));
    return wrap(pageHead('Mon espace', 'Une dernière étape pour apparaître dans les classements.'), h('div', { class: 'panel', style: { maxWidth: '560px' } }, form));
  }
  const p = state.player;
  const [elig, accounts, regs, ratings] = await Promise.all([
    q(db.from('player_eligibility').select('eligible,reasons').eq('player_id', p.id)),
    rpc('my_accounts'),
    q(db.from('registrations').select('tournament_id,polyfun_status').eq('player_id', p.id).in('polyfun_status', ['registered', 'waitlist'])),
    q(db.from('player_reference_ratings').select('category,rating,provisional').eq('player_id', p.id)),
  ]);
  const tournaments = regs.length ? await q(db.from('tournaments').select('id,name,slug,starts_at,status').in('id', regs.map((r) => r.tournament_id)).in('status', ['published', 'registration_open', 'registration_closed', 'in_progress']).order('starts_at')) : [];
  const e = elig[0];
  const [sl, st] = STATUS[p.status] ?? [p.status, ''];
  const selectedCountry = countryCode(p.country);
  const profileCountryOptions = [...COUNTRY_OPTIONS];
  if (p.country && !selectedCountry) profileCountryOptions.push({ value: p.country, label: `🌐  ${p.country} (ancienne valeur)` });

  const form = h('form', { onsubmit: async (ev) => {
    ev.preventDefault(); const v = readForm(form);
    const btn = form.querySelector('button[type=submit]');
    const r = await busy(btn, () => q(db.from('players').update({ display_name: v.display_name, country: v.country, bio: v.bio, photo: v.photo, is_public: v.is_public }).eq('id', p.id).select('id')), { success: 'Profil enregistré.' });
    if (r) await refreshState();
  } }, h('div', { class: 'form-grid' },
    field({ label: 'Nom affiché', name: 'display_name', value: p.display_name, required: true, maxlength: 60 }),
    field({ label: 'Pays', name: 'country', type: 'select', options: profileCountryOptions, value: selectedCountry || (p.country ?? ''), hint: 'Choisissez votre pays : le drapeau est affiché dans la liste.' }),
    field({ label: 'Présentation', name: 'bio', type: 'textarea', value: p.bio ?? '', rows: 4, wide: true, maxlength: 600 }),
    h('div', { class: 'wide' }, imageField({ label: 'Photo', name: 'photo', value: p.photo ?? '', folder: 'avatars', maxSide: 640 })),
    field({ label: 'Afficher mon profil dans les classements et la liste des joueurs', name: 'is_public', type: 'checkbox', value: p.is_public, wide: true })),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Enregistrer')));

  return wrap(
    h('div', { class: 'profile-head' }, avatar({ photo: p.photo, name: p.display_name }, 'lg'), h('div', null, h('h1', { style: { marginBottom: '4px' } }, p.display_name), h('div', { class: 'row' }, h('span', { class: `badge ${st}` }, sl), h('a', { class: 'small', href: `#/joueurs/${p.id}` }, 'Voir mon profil public')))),
    h('div', { class: 'grid cols-3', style: { margin: '24px 0' } },
      h('a', { class: 'panel account-cta', href: '#/mon-espace/comptes', style: { textDecoration: 'none', color: 'inherit' } }, h('h3', 'Lier mes comptes Chess.com / Lichess'), h('p', `${accounts.filter((a) => a.status === 'verified').length} vérifié(s) sur ${accounts.length}`), h('span', { class: 'btn sm' }, accounts.length ? 'Gérer mes comptes' : 'Ajouter mes comptes')),
      h('a', { class: 'panel', href: '#/mon-espace/tournois', style: { textDecoration: 'none', color: 'inherit' } }, h('h3', 'Mes tournois'), h('p', `${regs.length} inscription(s) à venir`)),
      h('a', { class: 'panel', href: '#/mon-espace/notifications', style: { textDecoration: 'none', color: 'inherit' } }, h('h3', 'Notifications'), h('p', state.unread ? `${state.unread} non lue(s)` : 'Tout est lu'))),
    ratings.length ? h('div', { class: 'rating-grid', style: { marginBottom: '24px' } }, ratings.map((r) => h('div', { class: 'rating-box' }, h('div', { class: 'k' }, CATEGORY[r.category]), h('div', { class: 'v' }, fmtRating(r.rating)), r.provisional ? h('div', { class: 'parts' }, 'provisoire') : null))) : null,
    e ? (e.eligible ? h('div', { class: 'alert ok' }, 'Vous êtes éligible aux récompenses du mois.') : h('div', { class: 'alert warn' }, h('strong', 'Pas encore éligible aux récompenses. '), (e.reasons ?? []).join(' · '))) : null,
    tournaments.length ? [h('h2', 'Prochains tournois'), h('ul', null, tournaments.map((t) => h('li', link(`/tournois/${t.slug}`, t.name), ` — ${fmtDate(t.starts_at)}`)))] : null,
    h('h2', 'Mon profil'), h('div', { class: 'panel' }, form));
};
