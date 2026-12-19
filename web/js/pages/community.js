import { h, fmtDateTime, fmtNum } from '../ui.js';

const CLUBS = [
  { key: 'lichess', name: 'PolyChess / UNIKIN', platform: 'Lichess', url: 'https://lichess.org/team/polychessunikin', joinLabel: 'Rejoindre sur Lichess', description: 'L’équipe officielle PolyChess / UNIKIN sur Lichess.' },
  { key: 'chesscom', name: 'PolyChess Kinshasa', platform: 'Chess.com', url: 'https://www.chess.com/club/polychess-kinshasa/join', joinLabel: 'Rejoindre sur Chess.com', description: 'Le club officiel PolyChess Kinshasa sur Chess.com.' },
];

function clubCard(club, stats) {
  const details = h('div', { class: 'community-stats', 'aria-live': 'polite' }, h('p', { class: 'small community-loading' }, 'Lecture des statistiques publiques…'));
  const join = h('a', { class: 'btn', href: club.url, target: '_blank', rel: 'noopener noreferrer' }, club.joinLabel);
  return {
    node: h('article', { class: 'community-card' },
      h('div', { class: 'community-card-top' }, h('span', { class: 'community-platform' }, club.platform), h('h3', club.name)),
      h('p', { class: 'small community-description' }, club.description),
      details,
      h('div', { class: 'community-actions' }, join)),
    update(data) {
      if (!data?.available || !Number.isInteger(data.members) || data.members < 0) {
        details.replaceChildren(h('p', { class: 'small community-unavailable' }, 'Statistiques publiques indisponibles pour le moment.'));
        return;
      }
      const items = [h('div', { class: 'community-stat' }, h('strong', fmtNum(data.members)), h('span', 'membres'))];
      if (club.key === 'chesscom' && Number.isFinite(data.averageDailyRating)) {
        items.push(h('div', { class: 'community-stat' }, h('strong', fmtNum(data.averageDailyRating)), h('span', 'Elo quotidien moyen')));
      }
      details.replaceChildren(h('div', { class: 'community-stat-row' }, items), data.retrievedAt ? h('p', { class: 'small community-updated' }, `Donnée publique vérifiée le ${fmtDateTime(data.retrievedAt)}.`) : null);
    },
  };
}

export function communitySection() {
  const cards = CLUBS.map((club) => clubCard(club));
  const section = h('section', { class: 'panel community-section', id: 'communaute' },
    h('div', { class: 'community-heading' }, h('div', { class: 'hero-kicker' }, 'Le club en ligne'), h('h2', 'Communauté'), h('p', { class: 'small' }, 'Retrouvez les clubs officiels PolyChess sur vos plateformes de jeu. Les chiffres sont affichés uniquement lorsqu’ils proviennent des données publiques officielles.')),
    h('div', { class: 'community-grid' }, cards.map((card) => card.node)),
    h('div', { class: 'community-profile-link' }, h('p', { class: 'small' }, 'Vous jouez sur les deux plateformes ? Associez vos deux pseudos au même profil PolyChess.'), h('a', { class: 'btn ghost', href: '#/mon-espace/comptes' }, 'Associer mes comptes au profil PolyChess')));

  fetch('/api/community', { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(12_000) })
    .then((response) => { if (!response.ok) throw new Error('Statistiques indisponibles'); return response.json(); })
    .then((payload) => cards.forEach((card, i) => card.update(payload?.clubs?.[CLUBS[i].key])))
    .catch(() => cards.forEach((card) => card.update(null)));

  return section;
}
