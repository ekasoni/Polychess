import { h, segmented, loading, errorBox, CATEGORY, fmtMonth, fmtRating, fmtNum, avatar } from '../ui.js';
import { q, db, rpc } from '../api.js';
import { pageHead, wrap } from './_common.js';
import { countryLabel } from '../countries.js';

const SCOPES = [['reference', 'Général'], ['chesscom', 'Chess.com'], ['lichess', 'Lichess'], ['competitif', 'Club'], ['progression', 'Progression']];
const CATS = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapide']];
const SOURCE_LABELS = {
  multi: 'Chess.com + Lichess', both: 'Chess.com + Lichess',
  chesscom: 'Chess.com', lichess: 'Lichess', competitif: 'Classement du club', progression: 'Progression du mois',
};

function signedElo(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const rounded = Math.round(Number(value));
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `${sign}${Math.abs(rounded)} Elo`;
}

function normalizeSearch(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
}

function filterRankingRows(rows, query) {
  const term = normalizeSearch(query).trim();
  if (!term) return rows;
  return rows.filter((player) => [
    player.name,
    player.country ? countryLabel(player.country) : '',
    SOURCE_LABELS[player.source],
    player.rank,
    player.rating,
  ].some((value) => normalizeSearch(value).includes(term)));
}

function stat(label, value, detail = '') {
  return h('div', { class: 'rank-stat' }, h('span', label), h('strong', value), detail ? h('small', detail) : null);
}

function spotlight(label, player, value, detail, tone) {
  return h('article', { class: `rank-spotlight rank-spotlight--${tone}` },
    h('span', { class: 'rank-spotlight-label' }, label),
    player ? h('a', { class: 'rank-spotlight-player', href: `#/joueurs/${encodeURIComponent(player.player_id)}` }, avatar(player, 'sm'), h('strong', player.name)) : h('strong', 'En attente'),
    h('b', value), h('small', detail));
}

function renderSpotlights(node, rows, scope) {
  const ranked = rows.filter((player) => player.rating != null || player.points != null);
  const leader = ranked[0];
  const mover = [...ranked].sort((a, b) => Number(b.gain ?? -Infinity) - Number(a.gain ?? -Infinity)).find((player) => Number(player.gain) > 0);
  const newcomer = ranked.find((player) => player.history_available && (!Number.isInteger(Number(player.previous_rank)) || Number(player.previous_rank) <= 0));
  node.replaceChildren(
    spotlight('Leader actuel', leader, leader ? (scope === 'competitif' ? `${fmtNum(leader.points, 1)} pts` : fmtRating(leader.rating)) : '—', leader?.name ?? 'Le classement se construit', 'leader'),
    spotlight('Plus forte progression', mover, mover ? signedElo(mover.gain) : '—', mover ? 'sur la période sélectionnée' : 'Aucune progression disponible', 'up'),
    spotlight('Nouvel entrant', newcomer, newcomer ? `#${newcomer.rank}` : '—', newcomer?.name ?? 'Historique en attente', 'new'),
  );
}

function playerRow(player, { scope, showGain }) {
  const country = countryLabel(player.country);
  const source = SOURCE_LABELS[player.source] ?? (scope === 'competitif' ? 'Tournois PolyChess' : 'Compte associé');
  const meta = [country, source].filter(Boolean).join(' · ');
  const rank = Number(player.rank);
  const rankClass = rank <= 3 ? ` rank-line--top rank-line--${rank}` : '';
  const previousRank = Number(player.previous_rank);
  const movement = Number.isInteger(previousRank) && previousRank > 0
    ? previousRank - rank
    : player.history_available && player.rating != null ? null : 0;
  const movementLabel = movement === null ? 'Nouveau' : movement > 0 ? `▲ ${movement}` : movement < 0 ? `▼ ${Math.abs(movement)}` : '—';
  const movementClass = movement === null ? 'rank-movement--new' : movement > 0 ? 'rank-movement--up' : movement < 0 ? 'rank-movement--down' : 'rank-movement--flat';
  const identity = h('a', { class: 'rank-player', href: `#/joueurs/${encodeURIComponent(player.player_id)}` },
    avatar(player),
    h('span', { class: 'rank-player-copy' }, h('strong', player.name), h('small', meta || 'Joueur PolyChess')));

  let detail;
  if (showGain) {
    const gain = Number(player.gain ?? 0);
    const gainClass = gain > 0 ? ' rank-trend--up' : gain < 0 ? ' rank-trend--down' : ' rank-trend--flat';
    const games = Number(player.games ?? 0);
    detail = h('div', { class: 'rank-detail' },
      h('span', { class: `rank-trend${gainClass}`, 'aria-label': `Évolution : ${signedElo(player.gain)}` }, gain > 0 ? '↗ ' : gain < 0 ? '↘ ' : '• ', signedElo(player.gain)),
      h('small', `${fmtNum(games)} partie${games === 1 ? '' : 's'} sur la période`));
  } else if (scope === 'competitif') {
    const points = player.points == null ? '—' : fmtNum(player.points, 1);
    const games = Number(player.games ?? 0);
    detail = h('div', { class: 'rank-detail' },
      h('strong', `${points} point${Number(player.points) === 1 ? '' : 's'}`),
      h('small', `${fmtNum(games)} partie${games === 1 ? '' : 's'} validée${games === 1 ? '' : 's'}`));
  } else if (player.rating == null) {
    detail = h('span', { class: 'rank-tag rank-tag--soft' }, 'En attente de cote');
  } else if (player.stale) {
    detail = h('span', { class: 'rank-tag rank-tag--warn' }, 'À actualiser');
  } else if (player.provisional) {
    detail = h('span', { class: 'rank-tag rank-tag--soft' }, 'Cote provisoire');
  } else {
    detail = h('span', { class: 'rank-tag rank-tag--ok' }, 'Cote disponible');
  }

  return h('tr', { class: `rank-line${rankClass}` },
    h('td', { class: 'rank-position-cell' },
      h('div', { class: 'rank-position-wrap' },
        h('span', { class: 'rank-position', 'aria-label': `Rang ${rank}` }, String(rank).padStart(2, '0')),
        h('span', { class: `rank-movement ${movementClass}`, 'aria-label': movement === null ? 'Nouvel entrant' : movement > 0 ? `A gagné ${movement} places` : movement < 0 ? `A perdu ${Math.abs(movement)} places` : 'Position stable' }, movementLabel))),
    h('td', { class: 'rank-player-cell' }, identity),
    h('td', { class: 'rank-rating-cell n' }, h('strong', fmtRating(player.rating)),
      showGain ? h('small', `Départ ${fmtRating(player.start_rating)}`) : null),
    h('td', { class: 'rank-detail-cell' }, detail));
}

function rankingTable(rows, options) {
  if (!rows.length) return h('div', { class: 'rank-empty' },
    h('span', { class: 'rank-empty-mark', 'aria-hidden': 'true' }, '♙'),
    h('strong', options.searchTerm ? 'Aucun joueur trouvé' : 'Le classement se construit ici'),
    h('p', options.searchTerm ? 'Essayez un autre nom, pays, rang ou numéro de cote.' : 'Les joueurs apparaîtront dès que leurs premières cotes et parties auront été importées.'));
  const detailHeading = options.showGain ? 'Évolution du mois' : options.scope === 'competitif' ? 'Résultats' : 'État de la cote';
  return h('div', { class: 'rank-table-wrap' }, h('table', { class: 'rank-table', 'aria-label': 'Classement des joueurs PolyChess' },
    h('thead', h('tr',
      h('th', { scope: 'col' }, 'Rang'),
      h('th', { scope: 'col' }, 'Joueur'),
      h('th', { scope: 'col', class: 'n' }, 'Elo'),
      h('th', { scope: 'col' }, detailHeading))),
    h('tbody', rows.map((player) => playerRow(player, options)))));
}

export default ({ query }) => {
  const st = {
    scope: SCOPES.some(([value]) => value === query.scope) ? query.scope : 'reference',
    category: CATS.some(([value]) => value === query.cat) ? query.cat : 'blitz',
    eligible: false,
    search: '',
  };
  const body = h('div');
  const overview = h('div', { class: 'rank-overview', 'aria-live': 'polite' });
  const spotlights = h('div', { class: 'rank-spotlights', 'aria-label': 'Repères du classement' });
  const note = h('p', { class: 'rank-note' });
  const searchStatus = h('span', { class: 'rank-search-status', 'aria-live': 'polite' });
  let currentRows = [];

  function renderRows() {
    const filteredRows = filterRankingRows(currentRows, st.search);
    searchStatus.textContent = st.search.trim()
      ? `${fmtNum(filteredRows.length)} résultat${filteredRows.length === 1 ? '' : 's'} sur ${fmtNum(currentRows.length)}`
      : `${fmtNum(currentRows.length)} joueur${currentRows.length === 1 ? '' : 's'}`;
    body.replaceChildren(rankingTable(filteredRows, {
      scope: st.scope,
      showGain: st.scope === 'progression',
      searchTerm: st.search.trim(),
    }));
  }

  function renderOverview(rows, month) {
    const showGain = st.scope === 'progression';
    const leader = rows[0];
    const scopeName = SCOPES.find(([value]) => value === st.scope)?.[1] ?? 'Général';
    const title = showGain ? 'La progression du mois' : st.scope === 'competitif' ? 'Le classement du club' : 'Le tableau des joueurs';
    const subtitle = showGain
      ? `Variation d’Elo depuis le début de ${fmtMonth(month)}.`
      : `${scopeName} · ${CATEGORY[st.category]} · les meilleurs Elo en tête.`;
    overview.replaceChildren(
      h('div', { class: 'rank-overview-copy' },
        h('span', { class: 'rank-eyebrow' }, `POLYCHESS / ${scopeName.toUpperCase()}`),
        h('h2', title), h('p', subtitle)),
      h('div', { class: 'rank-stat-grid' },
        stat('Joueurs classés', fmtNum(rows.length), CATEGORY[st.category]),
        stat(showGain ? 'Gain du leader' : 'Meilleur Elo', showGain ? signedElo(leader?.gain) : fmtRating(leader?.rating),
          showGain ? fmtMonth(month) : leader?.name ?? 'En attente des premiers joueurs')));
  }

  async function load() {
    currentRows = [];
    searchStatus.textContent = 'Chargement…';
    body.replaceChildren(loading());
    try {
      const month = new Date().toISOString().slice(0, 7);
      const args = { p_scope: st.scope, p_category: st.category, p_eligible_only: st.eligible, p_limit: 100 };
      if (st.scope === 'progression') args.p_month = month;
      const result = await rpc('rankings', args);
      let rows = (Array.isArray(result) ? result : []).filter((player) => !player.is_demo);
      let rosterFallback = false;
      if (!rows.length && st.scope === 'reference' && !st.eligible) {
        const players = await q(db.from('players').select('id,display_name,country,photo,is_demo').eq('is_public', true).eq('status', 'active').eq('is_demo', false).order('display_name').limit(100));
        rows = players.map((p, i) => ({ rank: i + 1, player_id: p.id, name: p.display_name, country: p.country, photo: p.photo, is_demo: p.is_demo, rating: null, source: null, provisional: false, stale: false, games: 0 }));
        rosterFallback = rows.length > 0;
      }
      if (st.scope === 'reference') {
        try {
          const movements = await rpc('ranking_movements', { p_category: st.category });
          const byPlayer = new Map((Array.isArray(movements) ? movements : []).map((item) => [item.player_id, item]));
          rows = rows.map((player) => ({ ...player, ...(byPlayer.get(player.player_id) ?? {}) }));
        } catch {
          rows = rows.map((player) => ({ ...player, history_available: false }));
        }
      }
      const showGain = st.scope === 'progression';
      currentRows = rows;
      renderOverview(rows, month);
      renderSpotlights(spotlights, rows, st.scope);
      note.textContent = rosterFallback
        ? 'Aucune cote Elo importée pour le moment. Les profils publics sont affichés sans leur attribuer de classement fictif.'
        : showGain
        ? `Écart entre la cote de départ et la cote atteinte en ${fmtMonth(month)} ; seuls les joueurs qualifiés apparaissent si le filtre est activé.`
        : st.scope === 'reference'
          ? 'Les flèches indiquent les places gagnées ou perdues depuis le dernier relevé du mois précédent. « Nouveau » signale une première apparition dans le classement historique. La cote combine Chess.com et Lichess lorsqu’ils sont associés.'
          : st.scope === 'competitif'
            ? 'Elo calculé à partir des résultats validés des tournois en ligne du club.'
            : `Cotes issues des comptes ${SOURCE_LABELS[st.scope] ?? st.scope} associés aux profils publics.`;
      renderRows();
    } catch (error) {
      overview.replaceChildren();
      searchStatus.textContent = '';
      body.replaceChildren(errorBox(error));
    }
  }

  const searchInput = h('input', {
    id: 'ranking-search',
    type: 'search',
    'aria-label': 'Rechercher dans le classement',
    placeholder: 'Nom, pays, plateforme, rang ou cote…',
    autocomplete: 'off',
    oninput: (event) => { st.search = event.target.value; renderRows(); },
  });

  const root = wrap(
    pageHead('Classements', 'Les rangs, les cotes et la progression des joueurs du club, par cadence et par source.'),
    overview,
    spotlights,
    h('div', { class: 'rank-controls' },
      h('div', { class: 'rank-filter' }, h('span', { class: 'rank-filter-label' }, 'Classement'),
        segmented(SCOPES, st.scope, (value) => { st.scope = value; load(); })),
      h('div', { class: 'rank-filter rank-filter--cadence' }, h('span', { class: 'rank-filter-label' }, 'Cadence'),
        segmented(CATS, st.category, (value) => { st.category = value; load(); }))),
    h('div', { class: 'field check rank-eligibility' }, h('label', null,
      h('input', { type: 'checkbox', onchange: (event) => { st.eligible = event.target.checked; load(); } }),
      'Joueurs éligibles aux récompenses')),
    h('div', { class: 'rank-search', role: 'search', 'aria-label': 'Rechercher un joueur dans le classement' },
      h('label', { class: 'rank-filter-label', for: 'ranking-search' }, 'Rechercher un joueur'),
      searchInput,
      searchStatus),
    note, body);
  load();
  return root;
};
