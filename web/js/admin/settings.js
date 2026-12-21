import { h, tabs, field, readForm, busy, toast, loading, errorBox } from '../ui.js';
import { q, db, siteSettings } from '../api.js';

const SITE = [['site_name', 'Nom du club'], ['tagline', 'Slogan'], ['hero_title', 'Titre de l\'accueil'], ['hero_subtitle', 'Sous-titre de l\'accueil', 'textarea'], ['site_email', 'E-mail de contact', 'email'], ['site_phone', 'Téléphone'], ['site_address', 'Adresse'],
  ['facebook_url', 'Facebook', 'url'], ['instagram_url', 'Instagram', 'url'], ['twitter_url', 'X / Twitter', 'url'], ['youtube_url', 'YouTube', 'url'], ['discord_url', 'Discord', 'url']];
const APP = { elo_start: ['Elo de départ', 'points'], elo_k_provisional: ['Facteur K (joueur provisoire)', ''], elo_k_standard: ['Facteur K (standard)', ''], elo_provisional_games: ['Parties avant Elo définitif', 'parties'],
  stale_after_hours: ['Elo considéré périmé après', 'heures'], sync_account_minutes: ['Synchro automatique des comptes et de leur Elo toutes les', 'minutes'], sync_games_hours: ['Synchro des parties tous les', 'heures'], sync_max_attempts: ['Tentatives maximum par tâche', ''],
  sync_backoff_seconds: ['Délai avant nouvelle tentative', 'secondes'], suspicious_rating_jump: ['Saut d\'Elo suspect', 'points'], mvp_min_games: ['Parties minimum pour le MVP', 'parties'], mvp_weight_peak: ['Poids du pic (MVP)', '0 à 1'],
  mvp_weight_final: ['Poids de la fin de mois (MVP)', '0 à 1'], mvp_baseline_days: ['Jours de référence de départ', 'jours'], collect_retry_minutes: ['Nouvel essai de collecte tous les', 'minutes'], collect_giveup_hours: ['Abandon de la collecte après', 'heures'] };

export default async () => {
  const [site, app] = await Promise.all([siteSettings(true), q(db.from('app_settings').select('key,value,description'))]);
  const appMap = Object.fromEntries(app.map((r) => [r.key, r]));
  const siteTab = () => {
    const f = h('form', { onsubmit: async (e) => { e.preventDefault(); const v = readForm(f); const b = f.querySelector('button'); const r = await busy(b, () => q(db.from('site_settings').upsert(Object.entries(v).map(([key, value]) => ({ key, value: value ?? '' })))), { success: 'Paramètres du site enregistrés.' }); if (r !== undefined) siteSettings(true); } },
      h('div', { class: 'form-grid' }, SITE.map(([k, l, t]) => field({ label: l, name: k, type: t ?? 'text', value: site[k] ?? '', wide: t === 'textarea' }))), h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Enregistrer')));
    return h('div', { class: 'panel' }, f);
  };
  const appTab = () => {
    const f = h('form', { onsubmit: async (e) => { e.preventDefault(); const v = readForm(f); const rows = []; for (const [k, val] of Object.entries(v)) { if (val == null || Number.isNaN(val) || val < 0 || (k === 'sync_account_minutes' && (!Number.isInteger(val) || val < 1))) return toast(`Valeur invalide pour « ${APP[k][0]} ».`, 'bad'); rows.push({ key: k, value: val }); }
      if (v.mvp_weight_peak > 1 || v.mvp_weight_final > 1) return toast('Les poids du MVP doivent être compris entre 0 et 1.', 'bad');
      const b = f.querySelector('button'); await busy(b, () => q(db.from('app_settings').upsert(rows)), { success: 'Paramètres de compétition enregistrés.' }); } },
      h('div', { class: 'alert' }, 'La fréquence des comptes/Elo est lue par le planificateur chaque minute; les classements publics reflètent les dernières cotes enregistrées. La collecte des parties garde sa cadence distincte. Les autres réglages s\'appliquent aux prochains calculs.'),
      h('div', { class: 'form-grid' }, Object.entries(APP).map(([k, [l, unit]]) => field({ label: `${l}${unit ? ` (${unit})` : ''}`, name: k, type: 'number', step: k === 'sync_account_minutes' ? 1 : 'any', min: k === 'sync_account_minutes' ? 1 : 0, value: appMap[k]?.value ?? '' }))), h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Enregistrer')));
    return h('div', { class: 'panel' }, f);
  };
  const adminTab = () => h('div', { class: 'panel stack' }, h('p', 'Les administrateurs sont les comptes listés dans la table « admins ». Pour en ajouter un, exécutez dans l\'éditeur SQL de Supabase :'), h('pre', { class: 'json' }, "insert into public.admins (user_id)\nselect id from auth.users where email = 'adresse@exemple.com';"), h('p', { class: 'small' }, 'La personne doit avoir créé son compte avant. Elle verra le menu « Administration » à sa prochaine connexion.'));
  return h('div', null, h('div', { class: 'page-head' }, h('h1', 'Paramètres')), tabs([{ label: 'Site', render: siteTab }, { label: 'Compétition', render: appTab }, { label: 'Administrateurs', render: adminTab }]));
};
