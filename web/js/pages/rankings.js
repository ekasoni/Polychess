import { h, loading, errorBox, fmtMonth, fmtRating, fmtNum, fmtDateTime, avatar, PLATFORM } from '../ui.js';
import { q, db, rpc } from '../api.js';
import { wrap } from './_common.js';
import { countryLabel } from '../countries.js';
import { filterRankingRows, paginateRankingRows, sortRankingRows } from '../rankings-model.js';

const TABS = [
  { value: 'all', label: 'Général' },
  { value: 'bullet', label: 'Bullet' },
  { value: 'blitz', label: 'Blitz' },
  { value: 'rapid', label: 'Rapide' },
  { value: 'mvp', label: 'MVP' },
];
const SOURCE_LABELS = {
  multi: 'Plusieurs sources', both: 'Chess.com + Lichess', chesscom: 'Chess.com',
  lichess: 'Lichess', competitif: 'Tournois PolyChess',
};
const PAGE_SIZE = 25;
const CURRENT_REFRESH_MS = 60_000;
const currentMonth = () => new Date().toISOString().slice(0, 7);
const monthStart = (month) => `${month}-01`;
const optional = async (promise, fallback) => { try { return await promise; } catch { return fallback; } };
const deltaElo = (value) => value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value) > 0 ? '+' : Number(value) < 0 ? '−' : ''}${fmtNum(Math.abs(Number(value)))} Elo`;
const platformRating = (value) => value == null ? 'Indisponible' : fmtRating(value);
const PLATFORM_ICON = {
  chesscom: 'assets/community/chessdotcom.svg',
  lichess: 'assets/community/lichess.svg',
};
function platformMark(platform, value) {
  const label = `${PLATFORM[platform]} : ${platformRating(value)}`;
  return h('span', { class: 'rank-v2-platform-mark', role: 'img', title: label, 'aria-label': label },
    h('img', { src: PLATFORM_ICON[platform], alt: '', 'aria-hidden': 'true' }),
    h('strong', fmtRating(value)));
}

function freshnessLabel(date) {
  if (!date) return 'Aucune synchronisation connue';
  const hours = (Date.now() - new Date(date).getTime()) / 3_600_000;
  if (hours <= 48) return `Données fraîches · ${fmtDateTime(date)}`;
  return `Données à actualiser · ${fmtDateTime(date)}`;
}

function rankMovement(row) {
  const delta = row.positionChange;
  if (delta === 'new') return h('span', { class: 'rank-v2-movement rank-v2-movement--new', 'aria-label': 'Nouveau dans le classement' }, 'Nouveau');
  if (delta == null) return h('span', { class: 'rank-v2-movement rank-v2-movement--same', 'aria-label': 'Aucun rang précédent disponible' }, '—');
  if (delta > 0) return h('span', { class: 'rank-v2-movement rank-v2-movement--up', 'aria-label': `A gagné ${delta} places` }, `↑ ${delta}`);
  if (delta < 0) return h('span', { class: 'rank-v2-movement rank-v2-movement--down', 'aria-label': `A perdu ${Math.abs(delta)} places` }, `↓ ${Math.abs(delta)}`);
  return h('span', { class: 'rank-v2-movement rank-v2-movement--same', 'aria-label': 'Position inchangée' }, '—');
}

function renderRankingTable(rows, status) {
  if (!rows.length) return h('div', { class: 'rank-v2-empty', role: 'status' },
    h('strong', status === 'archive' ? 'Aucune archive disponible pour ce mois' : 'Aucun joueur ne correspond à ces filtres'),
    h('p', status === 'archive'
      ? 'Les archives mensuelles commencent après l’activation de la capture; aucun classement ancien n’est reconstitué à partir des Elo actuels.'
      : 'Modifiez la recherche ou les filtres, ou consultez une autre cadence.'));
  return h('div', { class: 'rank-v2-table-wrap' },
    h('table', { class: 'rank-v2-table', 'aria-label': 'Classement PolyChess' },
      h('thead', h('tr',
        h('th', { scope: 'col' }, 'Rang'),
        h('th', { scope: 'col' }, 'Joueur'),
        h('th', { scope: 'col', class: 'rank-v2-platform' }, 'Chess.com'),
        h('th', { scope: 'col', class: 'rank-v2-platform' }, 'Lichess'),
        h('th', { scope: 'col', class: 'rank-v2-elo' }, 'Elo PolyChess'),
        h('th', { scope: 'col', class: 'rank-v2-points' }, 'Points PolyFun'),
        h('th', { scope: 'col', class: 'rank-v2-gain-heading' }, 'Elo depuis le 1er du mois'))),
      h('tbody', rows.map((row) => h('tr', { class: row.rank <= 3 ? `rank-v2-row rank-v2-row--${row.rank}` : 'rank-v2-row' },
        h('td', { class: 'rank-v2-position' },
          h('strong', String(row.rank).padStart(2, '0')),
          rankMovement(row)),
        h('td', { class: 'rank-v2-player-cell' },
          h('a', { class: 'rank-v2-player', href: `#/joueurs/${encodeURIComponent(row.player_id)}` },
            avatar({ photo: row.photo, name: row.name }),
            h('span', null,
              h('strong', row.name ?? 'Joueur PolyChess'),
              h('small', `${row.countryLabel || 'Pays non renseigné'}${row.username ? ` · @${row.username}` : ''}`),
              h('small', { class: 'rank-v2-mobile-sources', 'aria-label': 'Cotes sur les plateformes' },
                platformMark('chesscom', row.chesscom_rating),
                platformMark('lichess', row.lichess_rating)))),
          row.stale ? h('small', { class: 'rank-v2-tag rank-v2-tag--warn' }, 'À actualiser') : row.provisional ? h('small', { class: 'rank-v2-tag' }, 'Provisoire') : null),
        h('td', { class: 'rank-v2-platform', 'data-label': 'Chess.com' }, platformRating(row.chesscom_rating)),
        h('td', { class: 'rank-v2-platform', 'data-label': 'Lichess' }, platformRating(row.lichess_rating)),
        h('td', { class: 'rank-v2-elo', 'data-label': 'Elo PolyChess' }, fmtRating(row.rating)),
        h('td', { class: 'rank-v2-points', 'data-label': 'Points PolyFun' }, row.points == null ? '—' : fmtNum(row.points, 1)),
        h('td', { class: 'rank-v2-gain', 'data-label': 'Elo depuis le 1er du mois' },
          h('span', { class: Number(row.gain) > 0 ? 'rank-v2-up' : Number(row.gain) < 0 ? 'rank-v2-down' : '' }, deltaElo(row.gain))))))));
}

function awardCard(award, player, period) {
  const details = award.details ?? {};
  const category = award.category === 'general' ? 'MVP général' : `MVP ${({ bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapide' })[award.category] ?? award.category}`;
  const performance = [];
  if (details.D != null) performance.push(['Départ', fmtRating(details.D)]);
  if (details.P != null) performance.push(['Pic observé', fmtRating(details.P)]);
  if (details.F != null) performance.push(['Fin', fmtRating(details.F)]);
  if (details.games != null) performance.push(['Parties', fmtNum(details.games)]);
  if (details.candidates != null) performance.push(['Candidats éligibles', fmtNum(details.candidates)]);
  const categoryScores = Array.isArray(details.perCategory) ? details.perCategory : [];
  return h('article', { class: 'rank-v2-mvp-card' },
    h('div', { class: 'rank-v2-mvp-kicker' }, category),
    player ? h('a', { class: 'rank-v2-mvp-player', href: `#/joueurs/${encodeURIComponent(player.id)}` },
      avatar({ photo: player.photo, name: player.display_name }, 'lg'),
      h('span', null, h('strong', player.display_name), h('small', countryLabel(player.country) || 'Joueur PolyChess')))
      : h('strong', 'Joueur non disponible'),
    h('div', { class: 'rank-v2-mvp-score' }, h('span', 'Score MVP enregistré'), h('strong', fmtNum(award.value, 2))),
    performance.length ? h('dl', { class: 'rank-v2-mvp-stats' }, performance.flatMap(([label, value]) => [h('dt', label), h('dd', value)])) : null,
    details.formula ? h('p', { class: 'rank-v2-method-note' }, `Méthode : ${details.formula}.`) : null,
    details.method ? h('p', { class: 'rank-v2-method-note' }, `Méthode : ${details.method}.`) : null,
    categoryScores.length ? h('p', { class: 'rank-v2-method-note' }, `Scores standardisés par cadence : ${categoryScores.map((x) => `${x.c} ${fmtNum(x.z, 2)}`).join(' · ')}.`) : null,
    h('p', { class: 'rank-v2-method-note' }, `Distinction calculée pour ${fmtMonth(period)} à partir des données disponibles; elle n’est pas déduite de l’Elo le plus élevé.`));
}

function renderMvp(rows, playersById, period) {
  if (!rows.length) return h('div', { class: 'rank-v2-empty', role: 'status' },
    h('strong', 'Aucun MVP enregistré pour cette période'),
    h('p', `Le résultat n’apparaîtra qu’après le calcul réel des récompenses de ${fmtMonth(period)}.`));
  return h('div', { class: 'rank-v2-mvp-grid' }, rows.map((award) => awardCard(award, playersById[award.player_id], period)));
}

function methodDetails() {
  return h('details', { class: 'rank-v2-method' },
    h('summary', 'Méthodologie et définitions'),
    h('div', { class: 'rank-v2-method-body' },
      h('p', null, h('strong', 'Elo PolyChess de référence : '), 'moyenne des cotes Chess.com et Lichess disponibles pour la cadence sélectionnée. Une donnée absente est indiquée « — »; une cote provisoire ou ancienne reste signalée. La vue Général reprend l’agrégat des cadences calculé par le RPC existant; Bullet, Blitz et Rapide restent consultables séparément.'),
      h('p', null, h('strong', 'Points PolyFun : '), 'crédits distincts de l’Elo, attribués selon le barème des tournois validés. Ils ne servent pas à calculer la colonne Elo.'),
      h('p', null, h('strong', 'Évolution Elo du mois : '), 'points Elo gagnés ou perdus depuis le début du mois, calculés depuis les snapshots réels par la fonction de progression existante. Le chiffre est actualisé toutes les 60 secondes tant que cette page reste ouverte et visible; « — » signifie que les snapshots ne permettent pas encore de calculer une variation fiable.'),
      h('p', null, h('strong', 'Mouvements de rang : '), 'variation de rang comparée aux relevés antérieurs disponibles.'),
      h('p', null, h('strong', 'MVP : '), 'résultat sauvegardé par le calcul mensuel PolyChess. Par cadence, le score existant est S = 0,4 × (pic − départ) + 0,6 × (fin − départ), avec seuil minimal de parties et contrôle d’éligibilité. Le MVP général utilise une moyenne de scores standardisés par cadence. Aucun indicateur de régularité n’est inventé.'),
      h('p', null, h('strong', 'Archives : '), 'un mois n’est proposé que si son snapshot de classement est conservé. Les archives ne sont pas reconstituées à partir des cotes actuelles.')));
}

export default () => {
  const state = { category: 'all', mode: 'ranking', period: 'current', year: 'all', query: '', country: '', position: 'all', movement: 'all', sort: 'position', page: 1 };
  const root = wrap();
  root.classList.add('rank-page');
  let requestToken = 0;
  let allRows = [];
  let archiveMonths = [];
  let archiveReady = false;
  if (!document.getElementById('polychess-rank-fonts')) {
    const fonts = h('link', { id: 'polychess-rank-fonts', rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap' });
    document.head.append(fonts);
  }

  const heroStats = h('div', { class: 'rank-v2-meta' });
  const yearSelect = h('select', { id: 'rank-year', 'aria-label': 'Année du classement', onchange: (event) => { state.year = event.target.value; state.period = 'current'; state.page = 1; refreshPeriods().then(load); } });
  const periodSelect = h('select', { id: 'rank-period', 'aria-label': 'Période du classement', onchange: (event) => { state.period = event.target.value; state.page = 1; load(); } });
  const tabs = h('div', { class: 'rank-v2-tabs', role: 'tablist', 'aria-label': 'Catégorie de classement' });
  const countrySelect = h('select', { 'aria-label': 'Filtrer par pays', onchange: (event) => { state.country = event.target.value; state.page = 1; render(); } });
  const positionSelect = h('select', { 'aria-label': 'Filtrer par position', onchange: (event) => { state.position = event.target.value; state.page = 1; render(); } });
  const movementSelect = h('select', { 'aria-label': 'Filtrer par progression de rang', onchange: (event) => { state.movement = event.target.value; state.page = 1; render(); } });
  const sortSelect = h('select', { 'aria-label': 'Trier le classement', onchange: (event) => { state.sort = event.target.value; state.page = 1; render(); } });
  const search = h('input', { type: 'search', placeholder: 'Nom ou pseudonyme…', autocomplete: 'off', 'aria-label': 'Rechercher par nom ou pseudonyme', oninput: (event) => { state.query = event.target.value; state.page = 1; render(); } });
  const board = h('div', { class: 'rank-v2-board', 'aria-live': 'polite' });
  const filters = h('div', { class: 'rank-v2-filters' });
  const footer = h('div', { class: 'rank-v2-pagination' });
  const periodNote = h('p', { class: 'rank-v2-note' });

  function setSelectOptions(node, options, selected) {
    node.replaceChildren(...options.map(([value, label]) => h('option', { value, selected: value === selected }, label)));
    if (options.some(([value]) => value === selected)) node.value = selected;
  }

  function buildTabs() {
    tabs.replaceChildren(...TABS.map((tab) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': (state.mode === 'mvp' ? tab.value === 'mvp' : tab.value === state.category),
      class: (state.mode === 'mvp' ? tab.value === 'mvp' : tab.value === state.category) ? 'is-active' : '',
      onclick: () => {
        state.mode = tab.value === 'mvp' ? 'mvp' : 'ranking';
        if (tab.value !== 'mvp') state.category = tab.value;
        state.period = 'current'; state.page = 1;
        refreshPeriods().then(load);
      },
    }, tab.label)));
  }

  function buildFilters() {
    filters.replaceChildren(
      h('label', { class: 'rank-v2-search' }, h('span', 'Recherche'), search),
      h('label', null, h('span', 'Pays'), countrySelect),
      h('label', null, h('span', 'Position'), positionSelect),
      h('label', null, h('span', 'Mouvement'), movementSelect),
      h('label', null, h('span', 'Tri'), sortSelect));
  }

  async function refreshPeriods() {
    const current = currentMonth();
    let months = [];
    archiveReady = false;
    if (state.mode === 'mvp') {
      const awards = await optional(q(db.from('monthly_awards').select('month').eq('award', 'mvp').order('month', { ascending: false }).limit(60)), []);
      months = [...new Set((awards ?? []).map((row) => row.month).filter((month) => month && month < current))];
      archiveReady = true;
    } else {
      const archived = await optional(rpc('monthly_ranking_months', { p_scope: 'reference', p_category: state.category }), null);
      if (Array.isArray(archived)) {
        months = [...new Set(archived.map((row) => String(row.period_month).slice(0, 7)).filter((month) => month < current))];
        archiveReady = true;
      }
    }
    archiveMonths = months.sort((a, b) => b.localeCompare(a));
    const years = [...new Set([current.slice(0, 4), ...archiveMonths.map((month) => month.slice(0, 4))])].sort((a, b) => b.localeCompare(a));
    const yearOptions = [['all', 'Toutes les années'], ...years.map((year) => [year, year])];
    if (!yearOptions.some(([value]) => value === state.year)) state.year = 'all';
    setSelectOptions(yearSelect, yearOptions, state.year);
    const visibleMonths = state.year === 'all' ? archiveMonths : archiveMonths.filter((month) => month.startsWith(state.year));
    const options = [
      ...(state.year === 'all' || state.year === current.slice(0, 4) ? [['current', `Actuel · ${fmtMonth(current)}`]] : []),
      ...visibleMonths.map((month) => [month, fmtMonth(month)]),
    ];
    if (!options.some(([value]) => value === state.period)) state.period = options.find(([value]) => value !== 'current')?.[0] ?? 'current';
    if (!options.some(([value]) => value === state.period)) state.period = 'current';
    setSelectOptions(periodSelect, options, state.period);
  }

  function updateHero(total, lastSync, isArchive) {
    const period = state.period === 'current' ? currentMonth() : state.period;
    heroStats.replaceChildren(
      h('div', null, h('span', 'Joueurs classés'), h('strong', fmtNum(total))),
      h('div', null, h('span', 'Période'), h('strong', fmtMonth(period))),
      h('div', null, h('span', isArchive ? 'Données du snapshot' : 'Dernière synchronisation'), h('strong', isArchive ? 'Archive mensuelle' : freshnessLabel(lastSync))));
  }

  function renderPagination(pageInfo) {
    footer.replaceChildren(
      h('span', `${fmtNum(pageInfo.total)} résultat${pageInfo.total === 1 ? '' : 's'} · page ${pageInfo.page} / ${pageInfo.totalPages}`),
      h('div', null,
        h('button', { type: 'button', class: 'rank-v2-page-btn', disabled: pageInfo.page <= 1, onclick: () => { state.page -= 1; render(); } }, 'Précédent'),
        h('button', { type: 'button', class: 'rank-v2-page-btn', disabled: pageInfo.page >= pageInfo.totalPages, onclick: () => { state.page += 1; render(); } }, 'Suivant')));
  }

  function render() {
    if (state.mode === 'mvp') return;
    const countries = [...new Set(allRows.map((row) => row.country).filter(Boolean))].sort((a, b) => countryLabel(a).localeCompare(countryLabel(b), 'fr'));
    const countryOptions = [['', 'Tous les pays'], ...countries.map((code) => [code, countryLabel(code)])];
    if (!countryOptions.some(([value]) => value === state.country)) state.country = '';
    setSelectOptions(countrySelect, countryOptions, state.country);
    setSelectOptions(positionSelect, [['all','Toutes les positions'],['10','Top 10'],['25','Top 25'],['50','Top 50'],['100','Top 100']], state.position);
    setSelectOptions(movementSelect, [['all','Tous les mouvements'],['up','En hausse'],['down','En baisse'],['same','Stable'],['new','Nouveau']], state.movement);
    setSelectOptions(sortSelect, [['position','Rang'],['rating','Elo PolyChess'],['points','Points PolyFun'],['progression','Elo depuis le 1er du mois']], state.sort);
    const filtered = filterRankingRows(allRows, { query: state.query, country: state.country, position: state.position, movement: state.movement });
    const sorted = sortRankingRows(filtered, state.sort);
    const pageInfo = paginateRankingRows(sorted, state.page, PAGE_SIZE);
    board.replaceChildren(renderRankingTable(pageInfo.rows, state.period === 'current' ? 'current' : 'archive'));
    renderPagination(pageInfo);
  }

  async function loadCurrent(token) {
    const cat = state.category;
    const month = currentMonth();
    const args = (scope) => ({ p_scope: scope, p_category: cat, p_eligible_only: false, p_limit: 500 });
    const [reference, chesscom, lichess, progress, movements, polyfun, accounts, latest] = await Promise.all([
      rpc('rankings', args('reference')),
      optional(rpc('rankings', args('chesscom')), []),
      optional(rpc('rankings', args('lichess')), []),
      optional(rpc('rankings', { ...args('progression'), p_month: month }), []),
      optional(rpc('ranking_movements', { p_category: cat }), []),
      optional(rpc('polyfun_rankings', { p_scope: 'general', p_category: cat === 'all' ? null : cat, p_limit: 500 }), []),
      optional(q(db.from('external_accounts').select('player_id,platform,username,status').neq('status','revoked')), []),
      optional(q(db.from('external_ratings').select('collected_at').order('collected_at', { ascending: false }).limit(1)), []),
    ]);
    if (token !== requestToken) return;
    const byId = (rows) => new Map((Array.isArray(rows) ? rows : []).map((row) => [row.player_id, row]));
    const ccById = byId(chesscom), liById = byId(lichess), gainById = byId(progress), moveById = byId(movements), pointsById = byId(polyfun);
    const handles = new Map();
    for (const account of accounts ?? []) if (account.username) handles.set(account.player_id, [...(handles.get(account.player_id) ?? []), account.username]);
    const accountById = new Map((accounts ?? []).map((account) => [`${account.player_id}:${account.platform}`, account.username]));
    allRows = (Array.isArray(reference) ? reference : []).filter((row) => !row.is_demo).map((row) => {
      const previous = moveById.get(row.player_id);
      const previousRank = Number(previous?.previous_rank);
      const historyKnown = previous?.history_available === true;
      const gainRow = gainById.get(row.player_id);
      const cc = ccById.get(row.player_id);
      const li = liById.get(row.player_id);
      const pointsRow = pointsById.get(row.player_id);
      const names = handles.get(row.player_id) ?? [];
      const posDelta = !historyKnown ? null : Number.isInteger(previousRank) && previousRank > 0 ? previousRank - Number(row.rank) : 'new';
      const result = {
        ...row,
        chesscom_rating: cc?.rating ?? null,
        lichess_rating: li?.rating ?? null,
        username: [accountById.get(`${row.player_id}:chesscom`), accountById.get(`${row.player_id}:lichess`)].filter(Boolean).join(' / '),
        countryLabel: row.country ? countryLabel(row.country) : '',
        points: pointsRow?.points ?? null,
        gain: gainRow?.gain ?? null,
        positionChange: posDelta,
        searchText: [row.name, ...names, row.country ? countryLabel(row.country) : '', row.rank, row.rating, cc?.rating, li?.rating, pointsRow?.points, SOURCE_LABELS[row.source]].join(' '),
      };
      return result;
    });
    const lastSync = latest?.[0]?.collected_at ?? null;
    updateHero(allRows.length, lastSync, false);
    const archiveStatus = archiveReady ? '' : ' Les archives mensuelles ne sont pas encore disponibles; le classement courant reste consultable.';
    periodNote.textContent = (cat === 'all'
      ? 'Général : synthèse fournie par le classement PolyChess existant. Les trois cadences restent consultables séparément; tiret = donnée indisponible.'
      : `${TABS.find((tab) => tab.value === cat)?.label ?? cat} : cotes de cette cadence uniquement. Points PolyFun comptabilisés séparément des Elo.`)
      + (state.period === 'current' ? ' Elo du mois = points gagnés/perdus depuis le 1er; actualisation automatique chaque minute tant que la page est visible.' : '')
      + archiveStatus;
    render();
  }

  async function loadArchive(token) {
    const period = state.period;
    const cat = state.category;
    const archivedCategory = cat === 'all' ? 'all' : cat;
    const pointsCategory = cat === 'all' ? 'general' : cat;
    if (!archiveReady) {
      allRows = [];
      periodNote.textContent = 'Le service d’archives mensuelles n’est pas encore disponible. Les classements courants restent consultables.';
      updateHero(0, null, true);
      render();
      return;
    }
    const get = (scope, category = archivedCategory) => optional(rpc('monthly_ranking_archive', {
      p_scope: scope, p_category: category, p_month: monthStart(period),
    }), []);
    const [reference, chesscom, lichess, points, progression] = await Promise.all([
      get('reference'), get('chesscom'), get('lichess'), get('polyfun', pointsCategory), get('progression'),
    ]);
    if (token !== requestToken) return;
    const previousMonthDate = new Date(`${period}-01T00:00:00Z`);
    previousMonthDate.setUTCMonth(previousMonthDate.getUTCMonth() - 1);
    const hasPreviousArchive = archiveMonths.includes(previousMonthDate.toISOString().slice(0, 7));
    const mapRows = (rows) => new Map((rows ?? []).map((row) => [row.player_id, row]));
    const ccById = mapRows(chesscom), liById = mapRows(lichess), ptsById = mapRows(points), progById = mapRows(progression);
    allRows = (reference ?? []).map((row) => {
      const previousRank = Number(row.previous_rank);
      const hasPrevious = Number.isInteger(previousRank) && previousRank > 0;
      const deltaRating = row.previous_rating == null || row.rating == null ? null : Number(row.rating) - Number(row.previous_rating);
      const prog = progById.get(row.player_id);
      const cc = ccById.get(row.player_id), li = liById.get(row.player_id), pts = ptsById.get(row.player_id);
      const posDelta = hasPrevious ? previousRank - Number(row.rank_position) : hasPreviousArchive ? 'new' : null;
      const countryText = row.country ? countryLabel(row.country) : '';
      return {
        player_id: row.player_id, name: row.player_name, country: row.country, countryLabel: countryText,
        photo: row.photo, rank: row.rank_position, rating: row.rating,
        chesscom_rating: row.chesscom_rating ?? cc?.rating ?? null,
        lichess_rating: row.lichess_rating ?? li?.rating ?? null,
        points: pts?.points ?? null, gain: prog?.gain ?? deltaRating,
        previous_rank: row.previous_rank, positionChange: posDelta,
        provisional: row.provisional, stale: row.stale, source: row.source,
        searchText: [row.player_name,countryText,row.rank_position,row.rating,cc?.rating,li?.rating,pts?.points].join(' '),
      };
    });
    updateHero(allRows.length, null, true);
    periodNote.textContent = `Archive conservée de ${fmtMonth(period)}. Elle est calculée à partir des relevés réellement datés avant la clôture; aucune cote actuelle n’est reportée dans le passé.`;
    render();
  }

  async function loadMvp(token) {
    const period = state.period === 'current' ? currentMonth() : state.period;
    const awards = await q(db.from('monthly_awards').select('month,award,category,player_id,value,details,computed_at').eq('month', period).eq('award', 'mvp').order('category'));
    const ids = [...new Set((awards ?? []).map((row) => row.player_id))];
    const people = ids.length ? await q(db.from('players').select('id,display_name,country,photo').in('id', ids)) : [];
    if (token !== requestToken) return;
    const peopleById = Object.fromEntries((people ?? []).map((person) => [person.id, person]));
    updateHero(awards?.length ?? 0, awards?.[0]?.computed_at ?? null, state.period !== 'current');
    periodNote.textContent = `Récompenses réellement enregistrées pour ${fmtMonth(period)}. Une récompense du mois en cours n’apparaît qu’après le calcul officiel.`;
    board.replaceChildren(renderMvp(awards ?? [], peopleById, period));
    footer.replaceChildren();
  }

  async function load({ silent = false } = {}) {
    const token = ++requestToken;
    const isMvp = state.mode === 'mvp';
    search.disabled = isMvp;
    countrySelect.disabled = positionSelect.disabled = movementSelect.disabled = sortSelect.disabled = isMvp;
    if (isMvp) footer.replaceChildren();
    if (!silent) {
      board.replaceChildren(loading());
      buildTabs();
    }
    try {
      if (state.mode === 'mvp') await loadMvp(token);
      else if (state.period !== 'current') await loadArchive(token);
      else await loadCurrent(token);
      if (token !== requestToken) return;
    } catch (error) {
      if (token !== requestToken) return;
      if (!silent) {
        allRows = [];
        heroStats.replaceChildren();
        board.replaceChildren(errorBox(error));
      }
    }
  }

  root.append(
    h('header', { class: 'rank-v2-hero' },
      h('div', { class: 'rank-v2-eyebrow' }, 'POLYCHESS · PERFORMANCE'),
      h('h1', 'Classement PolyChess'),
      h('p', 'Découvrez la hiérarchie des joueurs et suivez l’évolution des performances au sein du club.'),
      heroStats),
    h('div', { class: 'rank-v2-toolbar' },
      tabs,
      h('div', { class: 'rank-v2-period-controls' },
        h('label', { class: 'rank-v2-period' }, h('span', 'Année'), yearSelect),
        h('label', { class: 'rank-v2-period' }, h('span', 'Mois'), periodSelect))),
    periodNote,
    filters,
    h('section', { class: 'rank-v2-results', 'aria-label': 'Résultats du classement' }, board, footer),
    methodDetails());
  buildTabs();
  buildFilters();
  setSelectOptions(positionSelect, [['all','Toutes les positions']], 'all');
  setSelectOptions(movementSelect, [['all','Tous les mouvements']], 'all');
  setSelectOptions(sortSelect, [['position','Rang'],['rating','Elo PolyChess'],['points','Points PolyFun'],['progression','Elo depuis le 1er du mois']], 'position');
  refreshPeriods().then(load);
  const refreshCurrentPeriod = () => {
    if (!root.isConnected) {
      window.clearInterval(refreshTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      return;
    }
    if (document.visibilityState === 'visible' && state.mode === 'ranking' && state.period === 'current') load({ silent: true });
  };
  const onVisibilityChange = () => { if (!document.hidden) refreshCurrentPeriod(); };
  const refreshTimer = window.setInterval(refreshCurrentPeriod, CURRENT_REFRESH_MS);
  document.addEventListener('visibilitychange', onVisibilityChange);
  return root;
};
