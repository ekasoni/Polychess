import { h, fmtNum, emptyState } from '../ui.js';
import { q, db, rpc, siteSettings, mediaUrl, state } from '../api.js';
import { icon } from '../icons.js';
import { ladder, fixture, newsItem, section, publishedNews, rankingRows } from './_common.js';
import { archiveGallery } from './gallery-archive.js';
import { galleryCarousel } from './gallery-carousel.js';
import { TOURNAMENT_ARCHIVE } from './tournament-archive.js';

const CLUB_STORIES = [
  { image: 'assets/club-carousel/slide-1.webp', alt: 'Affiche du Tournoi Bingane 2025', eyebrow: 'Mémoire du club', title: 'Tournoi Bingane 2025', text: 'Une affiche qui témoigne de la vitalité des rendez-vous du club et de son ancrage dans la communauté échiquéenne de Kinshasa.' },
  { image: 'assets/club-carousel/slide-2.webp', alt: 'Deux joueurs disputent une partie dans une salle de classe', eyebrow: 'Sur l’échiquier', title: 'Chaque coup compte', text: 'Dans une salle de l’UNIKIN, les joueurs prennent le temps de calculer, de défendre leur position et de progresser ensemble.' },
  { image: 'assets/club-carousel/slide-3.webp', alt: 'Deux joueurs concentrés autour d’un échiquier', eyebrow: 'Concentration', title: 'Lire la position', text: 'Le jeu se construit dans le calme : observer, anticiper et choisir la meilleure décision, une qualité que Polychess cultive à chaque rencontre.' },
  { image: 'assets/club-carousel/slide-4.webp', alt: 'Partie d’échecs entre deux joueurs dans une salle de l’université', eyebrow: 'Vie du club', title: 'Apprendre par la pratique', text: 'Les parties en présentiel créent un espace de transmission où les joueurs confrontent leurs idées et partagent leur expérience.' },
  { image: 'assets/club-carousel/slide-5.webp', alt: 'Analyse d’une partie entre plusieurs joueurs', eyebrow: 'Esprit collectif', title: 'Analyser ensemble', text: 'Au-delà du résultat, chaque partie devient une occasion d’échanger sur les plans, les erreurs et les progrès à poursuivre.' },
  { image: 'assets/club-carousel/slide-6.webp', alt: 'Deux joueurs analysent une position aux échecs', eyebrow: 'Depuis 2014', title: 'Une passion qui se transmet', text: 'Fondé en 2014 par des passionnés, Polychess fait vivre le respect, la convivialité et la progression au cœur de la Faculté Polytechnique.' },
];

const STAT_ICON_SHAPES = {
  players: [
    ['circle', { cx: '9', cy: '8', r: '3' }],
    ['path', { d: 'M3.5 20a5.5 5.5 0 0 1 11 0' }],
    ['path', { d: 'M16 5.5a3 3 0 0 1 0 5.8M16 14.5a5 5 0 0 1 4.5 5.5' }],
  ],
  accounts: [
    ['path', { d: 'M8 7H7a4 4 0 0 0 0 8h4' }],
    ['path', { d: 'M16 17h1a4 4 0 0 0 0-8h-4' }],
    ['path', { d: 'M8 12h8' }],
  ],
  tournaments: [
    ['path', { d: 'M8 4h8v5a4 4 0 0 1-8 0zM12 13v5M8 21h8M12 18v3' }],
    ['path', { d: 'M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4' }],
  ],
};

function statIcon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'hero-stat-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const [tag, attrs] of STAT_ICON_SHAPES[kind]) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

function clubCarousel() {
  let index = 0;
  let timer;
  const image = h('img', { class: 'club-carousel-image', src: CLUB_STORIES[0].image, alt: CLUB_STORIES[0].alt, loading: 'lazy', decoding: 'async' });
  const eyebrow = h('span', { class: 'club-carousel-eyebrow' }, CLUB_STORIES[0].eyebrow);
  const title = h('h3', CLUB_STORIES[0].title);
  const text = h('p', CLUB_STORIES[0].text);
  const counter = h('span', { class: 'club-carousel-counter', 'aria-live': 'polite' }, '01 / 06');
  const dots = h('div', { class: 'club-carousel-dots', role: 'tablist', 'aria-label': 'Choisir une histoire du club' });
  const render = (next, focusDot = false) => {
    index = (next + CLUB_STORIES.length) % CLUB_STORIES.length;
    const story = CLUB_STORIES[index];
    image.src = story.image; image.alt = story.alt;
    eyebrow.textContent = story.eyebrow; title.textContent = story.title; text.textContent = story.text;
    counter.textContent = `${String(index + 1).padStart(2, '0')} / ${String(CLUB_STORIES.length).padStart(2, '0')}`;
    [...dots.children].forEach((dot, i) => { dot.setAttribute('aria-selected', String(i === index)); dot.tabIndex = i === index ? 0 : -1; });
    if (focusDot) dots.children[index]?.focus();
  };
  const stop = () => clearInterval(timer);
  const start = () => { stop(); timer = setInterval(() => render(index + 1), 6500); };
  CLUB_STORIES.forEach((story, i) => dots.append(h('button', { type: 'button', role: 'tab', 'aria-label': `Afficher ${story.title}`, 'aria-selected': String(i === 0), tabIndex: i === 0 ? 0 : -1, onclick: () => { render(i); start(); } }, String(i + 1).padStart(2, '0'))));
  const root = h('section', { class: 'club-carousel-section', 'aria-labelledby': 'club-stories-title', onmouseenter: stop, onmouseleave: start, onfocusin: stop, onfocusout: (e) => { if (!root.contains(e.relatedTarget)) start(); } },
    h('div', { class: 'wrap' },
      h('div', { class: 'section-head' },
        h('div', null, h('span', { class: 'eyebrow' }, 'Dans les archives du club'), h('h2', { id: 'club-stories-title' }, 'Polychess, en mouvement')),
        h('span', { class: 'section-rule', 'aria-hidden': 'true' })),
      h('div', { class: 'club-carousel', role: 'region', 'aria-roledescription': 'carrousel', 'aria-label': 'Histoires et photos du club' },
        h('div', { class: 'club-carousel-visual' }, image, h('div', { class: 'club-carousel-gradient', 'aria-hidden': 'true' })),
        h('div', { class: 'club-carousel-copy' }, eyebrow, title, text,
          h('div', { class: 'club-carousel-controls' },
            h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Photo précédente', onclick: () => { render(index - 1, true); start(); } }, '←'),
            counter,
            h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Photo suivante', onclick: () => { render(index + 1, true); start(); } }, '→'))),
        dots)));
  start();
  return root;
}

// Raccourcis visibles dès l'arrivée : les parcours en premier.
// Pastilles fines (liquid glass) : icône + libellé uniquement, sans sous-titre
// ni grande carte — voir css/liquid-glass.css.
const SHORTCUTS = [
  ['academie/parcours', 'graduation', 'Parcours', true],
  ['academie/puzzles', 'puzzle', 'Puzzles'],
  ['academie/analyse', 'search', 'Analyse'],
  ['academie/entrainement', 'knight', 'Jouer'],
  ['academie/videos', 'play', 'Vidéos'],
  ['tournois', 'trophy', 'Tournois'],
];
const quickAccess = () => h('nav', { class: 'wrap quick-access', 'aria-label': 'Accès rapide' }, SHORTCUTS.map(([path, iconName, title, main]) =>
  h('a', { class: main ? 'quick-card main' : 'quick-card', href: `#/${path}` }, h('span', { class: 'quick-icon' }, icon(iconName)), title)));

export default async () => {
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - 30 * 864e5);
  const [site, topResult, tournaments, news, sponsors, counts, recentProgression] = await Promise.all([
    siteSettings().catch(() => ({})),
    rankingRows({ p_limit: 8 }).catch(() => []),
    q(db.from('tournament_overview').select('*').in('status', ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results']).order('starts_at').limit(4)).catch(() => []),
    publishedNews(4).catch(() => []),
    q(db.from('sponsors').select('id,name,logo,website').eq('is_active', true).order('sort_order').limit(12)).catch(() => []),
    Promise.all([
      db.from('players').select('id', { count: 'exact', head: true }),
      db.from('tournaments').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
      db.from('external_accounts').select('id', { count: 'exact', head: true }).eq('status', 'verified'),
    ]).then(([a, b, c]) => [a.count, b.count, c.count]).catch(() => [null, null, null]),
    rpc('ranking_period_progression', { p_category: 'all', p_start: periodStart.toISOString(), p_end: periodEnd.toISOString() }).catch(() => []),
  ]);
  const rankedTop = Array.isArray(topResult) ? topResult : [];
  const top = rankedTop.length ? rankedTop : await q(db.from('players').select('id,display_name,country,photo,is_demo').eq('is_public', true).eq('status', 'active').eq('is_demo', false).order('display_name').limit(8)).then((players) => players.map((p, i) => ({ rank: i + 1, player_id: p.id, name: p.display_name, country: p.country, photo: p.photo, rating: null, games: null, provisional: false, stale: false }))).catch(() => []);
  const stats = [[counts[0], 'joueurs'], [counts[2], 'comptes associés'], [counts[1], 'tournois terminés']].filter(([n]) => n != null);
  const progressRows = (Array.isArray(recentProgression) ? recentProgression : [])
    .filter((row) => Number.isFinite(Number(row.gain))).sort((a, b) => Number(b.gain) - Number(a.gain)).slice(0, 4);
  const progression = (() => {
    if (!progressRows.length) return section('Progression récente', emptyState('Historique en préparation', 'La courbe apparaîtra quand les relevés Elo couvrent une période de 30 jours.'), h('a', { href: '#/classements' }, 'Voir les classements'));
    const max = Math.max(...progressRows.map((row) => Math.abs(Number(row.gain))), 1);
    return section('Progression récente', h('div', { class: 'home-progression-chart', 'aria-label': 'Progression Elo des 30 derniers jours' },
      progressRows.map((row) => h('a', { class: 'home-progression-row', href: '#/joueurs/' + encodeURIComponent(row.player_id) },
        h('span', { class: 'home-progression-name' }, row.name || 'Joueur'),
        h('span', { class: 'home-progression-track', 'aria-hidden': 'true' }, h('span', { class: 'home-progression-fill ' + (Number(row.gain) < 0 ? 'is-down' : ''), style: { width: Math.max(4, Math.abs(Number(row.gain)) / max * 100) + '%' } })),
        h('strong', { class: Number(row.gain) < 0 ? 'is-down' : 'is-up' }, (Number(row.gain) > 0 ? '+' : Number(row.gain) < 0 ? '−' : '') + fmtNum(Math.abs(Number(row.gain))) + ' Elo')))),
      h('a', { href: '#/classements' }, 'Explorer les périodes'));
  })();
  const accountTarget = state.player ? '/mon-espace/comptes' : '/mon-espace';
  const accountLabel = state.player ? 'Gérer mes comptes' : 'Lier Chess.com / Lichess';

  const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  const heroVideo = reduceMotion ? null : (() => {
    const video = h('video', { class: 'hero-background-video', autoplay: true, muted: true, loop: true, playsinline: true, preload: 'metadata', 'aria-hidden': 'true', tabindex: '-1' },
      h('source', { src: 'assets/chess-hero-background.mp4', type: 'video/mp4' }));
    video.muted = true;
    video.playsInline = true;
    video.addEventListener('canplay', () => { video.play().catch(() => {}); }, { once: true });
    return video;
  })();
  const hero = h('section', { class: 'hero', 'aria-labelledby': 'home-title' }, heroVideo, h('div', { class: 'wrap' },
    h('div', { class: 'hero-copy' },
      h('div', { class: 'hero-kicker' }, h('span', { class: 'hero-kicker-mark', 'aria-hidden': 'true' }, '♞'), 'Club d’échecs · Faculté Polytechnique · UNIKIN'),
      h('h1', { id: 'home-title' }, site.hero_title || 'Jouez. Progressez. Rivalisez.'),
      h('p', { class: 'lead' }, site.hero_subtitle || 'Le club d’échecs de la Faculté Polytechnique de l’UNIKIN : classements, tournois et progression des joueurs.'),
      h('div', { class: 'hero-actions' },
        h('a', { class: 'btn', href: '#/tournois' }, 'Découvrir les tournois'),
        h('a', { class: 'btn ghost', href: '#/club' }, 'Découvrir le club'),
        h('a', { class: 'hero-account-link', href: `#${accountTarget}` }, h('span', { 'aria-hidden': 'true' }, '♟'), accountLabel)),
      stats.length ? h('div', { class: 'hero-stats', 'aria-label': 'Chiffres du club' }, stats.map(([n, label]) => {
        const iconKind = label === 'joueurs' ? 'players' : label === 'comptes associés' ? 'accounts' : 'tournaments';
        return h('div', { class: 'hero-stat' }, statIcon(iconKind),
          h('div', { class: 'hero-stat-copy' }, h('b', fmtNum(n)), h('span', label)));
      })) : null),
    h('aside', { class: 'hero-ranking-card', 'aria-label': 'Classement du club' },
      h('div', { class: 'hero-ranking-head' }, h('div', null, h('span', { class: 'hero-ranking-kicker' }, 'À suivre'), h('h2', 'Le classement du club')), h('a', { class: 'hero-ranking-more', href: '#/classements' }, 'Tout voir ', h('span', { 'aria-hidden': 'true' }, '↗'))),
      top.length ? ladder(top.slice(0, 3)) : emptyState('Aucun joueur public', 'Les joueurs apparaîtront ici dès la publication de leurs profils.'))));

  const featuredEvent = TOURNAMENT_ARCHIVE.find((event) => event.id === 'grand8-2026');
  const featuredEventCard = featuredEvent ? h('section', { class: 'wrap home-featured-event', 'aria-labelledby': 'home-featured-event-title' },
    h('div', { class: 'home-featured-event-copy' },
      h('span', { class: 'home-featured-event-kicker' }, 'Tournoi passé · saison 2026'),
      h('h2', { id: 'home-featured-event-title' }, featuredEvent.title),
      h('p', featuredEvent.description),
      h('time', { class: 'home-featured-event-date' }, `Terminé le ${featuredEvent.date}`)),
    h('a', { class: 'btn home-featured-event-link', href: featuredEvent.url, target: '_blank', rel: 'noopener noreferrer' }, 'Voir le tournoi sur Tornelo', h('span', { 'aria-hidden': 'true' }, ' ↗'))) : null;

  return h('div', null, quickAccess(), hero, featuredEventCard, progression, clubCarousel(),
    section('Prochains tournois', tournaments.length ? h('ul', { class: 'fixtures' }, tournaments.map(fixture)) : emptyState('Aucun tournoi annoncé', 'Le prochain rendez-vous sera publié ici.'), h('a', { href: '#/tournois' }, 'Tous les tournois')),
    section('La vie du club en images', h('div', { class: 'home-slideshow' },
      h('p', { class: 'small home-slideshow-intro' }, 'Quelques moments du Tournoi Bingane 2025, entre concentration, compétition et convivialité.'),
      galleryCarousel(archiveGallery.photos, 'Tournoi Bingane 2025 — moments du club', { autoplayMs: 6000 })),
    h('a', { href: `#/galeries/${archiveGallery.id}` }, 'Voir l’album complet ↗')),
    news.length ? section('Actualités du club', h('div', null, news.map(newsItem)), h('a', { href: '#/actualites' }, 'Toutes les actualités')) : null,
    sponsors.length ? section('Ils soutiennent le club', h('div', { class: 'sponsors' }, sponsors.map((s) => {
      const img = mediaUrl(s.logo);
      const inner = [img ? h('img', { src: img, alt: '', loading: 'lazy' }) : null, s.name];
      return /^https?:\/\//.test(s.website ?? '') ? h('a', { href: s.website, target: '_blank', rel: 'noopener noreferrer' }, ...inner) : h('span', ...inner);
    }))) : null);
};
