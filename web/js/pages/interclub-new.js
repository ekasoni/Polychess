// Création d'une rencontre interclubs en présentiel : deux clubs, date,
// lieu, format (échiquiers, titulaires, remplaçants, manches), cadence,
// règlement et arbitre. L'invitation est créée en brouillon ; le club
// adverse confirme ensuite depuis la page de la rencontre.
import { h, link, emptyState, field, readForm, busy, toast } from '../ui.js';
import { q, db, rpc, state } from '../api.js';
import { pageHead, section, wrap, rankingRows } from './_common.js';

export default async ({ query }) => {
  if (!state.user) return wrap(h('h1', 'Connexion requise'), h('p', 'Connectez-vous pour organiser une rencontre.'), link('/connexion', 'Se connecter'));
  const [clubs, players, ranks] = await Promise.all([
    q(db.from('clubs').select('id,name,slug').order('name').limit(200)).catch(() => []),
    q(db.from('players').select('id,display_name').eq('is_public', true).eq('status', 'active').order('display_name').limit(300)).catch(() => []),
    rankingRows({ p_limit: 300 }).catch(() => []),
  ]);
  const clubList = clubs ?? [];
  if (clubList.length < 2) {
    return wrap(pageHead('Organiser une rencontre', 'Il faut au moins deux clubs inscrits pour créer une confrontation.'),
      emptyState('Clubs insuffisants', 'Créez d\'abord les clubs participants depuis la page Interclubs.', link('/interclubs', 'Aller aux interclubs')));
  }
  const presetHome = query.club && clubList.some((c) => String(c.id) === String(query.club)) ? query.club : null;
  const clubOptions = clubList.map((c) => ({ value: String(c.id), label: c.name }));
  const elo = Object.fromEntries((Array.isArray(ranks) ? ranks : []).map((r) => [r.player_id, r.rating]));
  const refereeOptions = [{ value: '', label: 'Aucun arbitre désigné' },
    ...(players ?? []).map((p) => ({ value: p.id, label: `${p.display_name}${elo[p.id] != null ? ` (${elo[p.id]})` : ''}` }))];

  const form = h('form', { class: 'form-grid interclub-form' },
    field({ label: 'Club recevant', name: 'home', type: 'select', options: clubOptions, value: presetHome ?? clubOptions[0].value, required: true }),
    field({ label: 'Club visiteur', name: 'away', type: 'select', options: clubOptions, value: presetHome ? clubOptions.find((c) => c.value !== String(presetHome))?.value : clubOptions[1].value, required: true }),
    field({ label: 'Compétition', name: 'competition', placeholder: 'Ex. Championnat interclubs — phase aller' }),
    field({ label: 'Date et heure', name: 'scheduled_at', type: 'datetime-local' }),
    field({ label: 'Lieu', name: 'location', placeholder: 'Salle, adresse…' }),
    field({ label: 'Cadence', name: 'time_control', placeholder: 'Ex. 1 h + 30 s/coup' }),
    field({ label: 'Nombre d\'échiquiers', name: 'boards', type: 'number', value: '4', required: true }),
    field({ label: 'Titulaires par équipe', name: 'starters', type: 'number', value: '4', required: true }),
    field({ label: 'Remplaçants par équipe', name: 'reserves', type: 'number', value: '2' }),
    field({ label: 'Nombre de manches', name: 'rounds', type: 'number', value: '1', required: true }),
    field({ label: 'Arbitre', name: 'referee', type: 'select', options: refereeOptions }),
    field({ label: 'Règlement particulier', name: 'rules', type: 'textarea', rows: 4, wide: true, placeholder: 'Barème, délais de forfait, conditions particulières…' }),
    h('p', { class: 'small dim', wide: true }, 'La rencontre est créée en brouillon. Le club visiteur recevra l\'invitation et devra la confirmer depuis la page de la rencontre. Seuls les responsables d\'un des deux clubs (ou un administrateur) peuvent la créer.'));

  const submit = h('button', { class: 'btn', type: 'button' }, 'Créer la rencontre');
  submit.addEventListener('click', async () => {
    if (!form.reportValidity()) return;
    const v = readForm(form);
    if (String(v.home) === String(v.away)) { toast('Les deux clubs doivent être différents.', 'warn'); return; }
    if (Number(v.starters) > Number(v.boards)) { toast('Le nombre de titulaires ne peut pas dépasser le nombre d\'échiquiers.', 'warn'); return; }
    const id = await busy(submit, () => rpc('club_match_create', {
      p_home: Number(v.home), p_away: Number(v.away),
      p_scheduled_at: v.scheduled_at, p_location: v.location,
      p_boards: Number(v.boards), p_starters: Number(v.starters),
      p_reserves: Number(v.reserves ?? 0), p_rounds: Number(v.rounds),
      p_time_control: v.time_control, p_rules: v.rules,
      p_referee_player: v.referee || null, p_competition: v.competition,
    }), { success: 'Rencontre créée.' });
    if (id != null) location.hash = `#/interclubs/${id}`;
  });

  return wrap(
    pageHead('Organiser une rencontre interclubs', 'Créez la confrontation, puis composez les équipes et générez les appariements depuis la page de la rencontre.', link('/interclubs', '← Tous les interclubs')),
    section('Détails de la confrontation', h('div', { class: 'panel stack' }, form, h('div', { class: 'row' }, submit))));
}
