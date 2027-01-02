import { h, fmtNum, fmtDate, fmtDateTime, emptyState, link, T_STATUS, FORMAT, VENUE, CATEGORY, PLATFORM } from '../ui.js';
import { q, db, rpc, siteSettings, mediaUrl, state } from '../api.js';
import { icon } from '../icons.js';
import { ladder, section, publishedNews, rankingRows } from './_common.js';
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
  const root = h('section', { class: 'club-carousel-section home-reveal', 'aria-labelledby': 'club-stories-title', onmouseenter: stop, onmouseleave: start, onfocusin: stop, onfocusout: (e) => { if (!root.contains(e.relatedTarget)) start(); } },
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

/* ---------- composants éditoriaux de la refonte ---------- */

const metaLine = (...items) => h('div', { class: 'home-meta-line' }, items.filter(Boolean));

const newsMeta = (n) => metaLine(
  n.category ? h('span', { class: 'home-category' }, n.category) : null,
  h('span', null, icon('calendar'), fmtDate(n.published_at ?? n.created_at)));

function announceMain(n) {
  const img = mediaUrl(n.image);
  return h('a', { class: 'home-announce-main', href: `#/actualites/${n.slug}` },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : null,
    h('div', { class: 'home-announce-main-body' },
      newsMeta(n),
      h('h3', n.title),
      n.excerpt ? h('p', n.excerpt) : null));
}

function announceItem(n) {
  const img = mediaUrl(n.image);
  return h('a', { class: 'home-announce-item', href: `#/actualites/${n.slug}` },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : h('div', { class: 'home-announce-ph', 'aria-hidden': 'true' }),
    h('div', null, newsMeta(n), h('h3', n.title)));
}

function newsCard(n) {
  const img = mediaUrl(n.image);
  return h('a', { class: 'home-news-card', href: `#/actualites/${n.slug}` },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : h('div', { class: 'home-news-ph', 'aria-hidden': 'true' }),
    h('div', { class: 'home-news-card-body' },
      newsMeta(n),
      h('h3', n.title),
      n.excerpt ? h('p', n.excerpt) : null));
}

/* ---------- vidéothèque : aperçu sur l'accueil ---------- */

const VIDEO_LEVEL = { beginner: 'Débutant', intermediate: 'Intermédiaire', advanced: 'Avancé', expert: 'Expert' };
const videoThumb = (v) => v.thumbnail_url || (v.youtube_video_id ? `https://i.ytimg.com/vi/${v.youtube_video_id}/hqdefault.jpg` : null);
const fmtVideoDuration = (s) => {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  const m = Math.floor(n / 60), sec = Math.floor(n % 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m}:${String(sec).padStart(2, '0')}`;
};

function videoCard(v) {
  const thumb = videoThumb(v);
  const duration = fmtVideoDuration(v.duration_seconds);
  return h('a', { class: 'home-video-card', href: `#/academie/videos/${v.id}` },
    h('span', { class: 'home-video-media' },
      thumb ? h('img', { src: thumb, alt: '', loading: 'lazy' }) : h('span', { class: 'home-video-ph', 'aria-hidden': 'true' }),
      h('span', { class: 'home-video-play', 'aria-hidden': 'true' }, icon('play')),
      duration ? h('span', { class: 'home-video-duration' }, icon('clock'), ' ', duration) : null),
    h('span', { class: 'home-video-card-body' },
      metaLine(
        VIDEO_LEVEL[v.level] ? h('span', { class: 'home-category' }, VIDEO_LEVEL[v.level]) : null,
        v.channel_title ? h('span', null, v.channel_title) : null),
      h('h3', v.title),
      v.description ? h('p', v.description) : null));
}

function videosCta() {
  return h('a', { class: 'home-video-cta', href: '#/academie/videos' },
    h('span', { class: 'home-video-cta-icon', 'aria-hidden': 'true' }, icon('play')),
    h('span', { class: 'home-video-cta-copy' },
      h('strong', 'La vidéothèque se prépare'),
      h('span', 'Cours vidéo, tactiques et finales pour progresser à chaque étape — explorez les chaînes et playlists sélectionnées.')),
    h('span', { class: 'home-video-cta-link' }, 'Ouvrir la vidéothèque', icon('arrowRight')));
}

const tournamentMeta = (t) => metaLine(
  t.starts_at ? h('span', null, icon('calendar'), fmtDateTime(t.starts_at)) : null,
  t.location ? h('span', null, icon('pin'), t.location) : (t.venue ? h('span', null, icon('pin'), VENUE[t.venue] ?? t.venue) : null),
  (t.format_label || t.format) ? h('span', null, t.format_label || FORMAT[t.format]) : null,
  t.category ? h('span', null, CATEGORY[t.category] ?? t.category) : null,
  t.platform ? h('span', null, PLATFORM[t.platform] ?? t.platform) : null);

const placesLine = (t) => {
  if (t.registered == null && !t.max_participants) return null;
  return h('span', { class: 'home-places' }, icon('users'), t.max_participants ? `${t.registered ?? 0} / ${t.max_participants} inscrits` : `${t.registered ?? 0} inscrits`);
};

function tournamentFeatured(t) {
  const img = mediaUrl(t.image);
  const [lbl, tone] = T_STATUS[t.status] ?? [t.status, ''];
  const pct = t.max_participants ? Math.min(100, Math.round(((t.registered ?? 0) / t.max_participants) * 100)) : null;
  return h('article', { class: 'home-tournament-featured' },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : null,
    h('div', { class: 'home-tournament-featured-body' },
      h('span', { class: 'home-featured-badge' }, icon('trophy'), 'Prochain grand événement'),
      h('h3', null, link(`/tournois/${t.slug}`, t.name)),
      tournamentMeta(t),
      t.description ? h('p', t.description) : null,
      pct != null ? h('div', { class: 'home-progress', 'aria-hidden': 'true' }, h('span', { style: { width: pct + '%' } })) : null,
      h('div', { class: 'home-card-foot' },
        h('span', { class: `badge ${tone}` }, lbl),
        placesLine(t),
        h('a', { class: 'home-card-link', href: `#/tournois/${t.slug}` }, 'Détails et inscriptions', icon('arrowRight')))));
}

function tournamentCard(t) {
  const img = mediaUrl(t.image);
  const [lbl, tone] = T_STATUS[t.status] ?? [t.status, ''];
  return h('article', { class: 'home-tournament-card' },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : null,
    h('div', { class: 'home-tournament-card-body' },
      h('h3', null, link(`/tournois/${t.slug}`, t.name)),
      tournamentMeta(t),
      t.description ? h('p', t.description) : null,
      h('div', { class: 'home-card-foot' },
        h('span', { class: `badge ${tone}` }, lbl),
        placesLine(t),
        h('a', { class: 'home-card-link', href: `#/tournois/${t.slug}` }, 'Détails', icon('arrowRight')))));
}

function resultCard(t, podium) {
  const rows = podium ?? [];
  return h('article', { class: 'home-result-card' },
    h('h3', null, link(`/tournois/${t.slug}`, t.name)),
    metaLine(
      (t.completed_at || t.starts_at) ? h('span', null, icon('calendar'), fmtDate(t.completed_at ?? t.starts_at)) : null,
      (t.format_label || t.format) ? h('span', null, t.format_label || FORMAT[t.format]) : null,
      t.registered != null ? h('span', null, icon('users'), `${t.registered} participants`) : null),
    t.winner ? h('p', { class: 'home-winner' }, icon('trophy'), `Vainqueur : ${t.winner}`) : null,
    rows.length ? h('ol', { class: 'home-podium' }, rows.map((r) => h('li', null,
      h('span', { class: 'home-podium-rank' }, r.rank),
      h('strong', r.username ?? 'Joueur'),
      r.score != null ? h('span', { class: 'home-podium-score' }, `${fmtNum(r.score, 1)} pts`) : null))) : null,
    h('div', { class: 'home-card-foot' },
      h('span', { class: 'badge' }, 'Terminé'),
      h('a', { class: 'home-card-link', href: `#/tournois/${t.slug}` }, 'Classement complet', icon('arrowRight'))));
}

const archiveRow = (event) => h('li', null,
  h('span', { class: 'home-archive-title' }, event.title),
  h('span', { class: 'home-archive-meta' }, [event.season ? `Saison ${event.season}` : null, event.date ?? null, event.format ?? null, event.source ?? null].filter(Boolean).join(' · ')),
  event.url ? h('a', { class: 'home-archive-link', href: event.url, target: '_blank', rel: 'noopener noreferrer' }, `Voir sur ${event.source ?? 'la plateforme'}`, icon('arrowRight')) : null);

const homeSection = (eyebrow, title, body, moreHref, moreLabel) => {
  const s = section(title, body, moreHref ? h('a', { class: 'home-more-link', href: moreHref }, moreLabel, icon('arrowRight')) : null);
  s.classList.add('home-section', 'home-reveal');
  const head = s.querySelector('.section-head h2');
  if (head && eyebrow) {
    const block = h('div', { class: 'home-section-title' }, h('span', { class: 'home-eyebrow' }, eyebrow), head);
    s.querySelector('.section-head').prepend(block);
  }
  return s;
};

function observeReveals(root) {
  const els = root.querySelectorAll('.home-reveal:not(.is-visible)');
  if (!els.length || !('IntersectionObserver' in globalThis)) { els.forEach((el) => el.classList.add('is-visible')); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); }
  }, { threshold: 0.08 });
  els.forEach((el) => io.observe(el));
}

export default async () => {
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - 30 * 864e5);
  const [site, topResult, upcoming, finished, news, sponsors, counts, recentProgression, videos] = await Promise.all([
    siteSettings().catch(() => ({})),
    rankingRows({ p_limit: 8 }).catch(() => []),
    q(db.from('tournament_overview').select('*').in('status', ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results']).order('starts_at').limit(7)).catch(() => []),
    q(db.from('tournament_overview').select('*').eq('status', 'completed').order('completed_at', { ascending: false, nullsFirst: false }).order('starts_at', { ascending: false }).limit(3)).catch(() => []),
    publishedNews(7).catch(() => []),
    q(db.from('sponsors').select('id,name,logo,website').eq('is_active', true).order('sort_order').limit(12)).catch(() => []),
    Promise.all([
      db.from('players').select('id', { count: 'exact', head: true }),
      db.from('tournaments').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
      db.from('external_accounts').select('id', { count: 'exact', head: true }).eq('status', 'verified'),
    ]).then(([a, b, c]) => [a.count, b.count, c.count]).catch(() => [null, null, null]),
    rpc('ranking_period_progression', { p_category: 'all', p_start: periodStart.toISOString(), p_end: periodEnd.toISOString() }).catch(() => []),
    q(db.from('educational_videos').select('id,youtube_video_id,title,description,channel_title,thumbnail_url,level,duration_seconds,published_at').eq('is_published', true).order('published_at', { ascending: false, nullsFirst: false }).limit(3)).catch(() => []),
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
  progression.classList.add('home-reveal');
  const accountTarget = state.player ? '/mon-espace/comptes' : '/mon-espace';
  const accountLabel = state.player ? 'Gérer mes comptes' : 'Lier Chess.com / Lichess';

  // Podiums réels des tournois terminés (requête par tournoi, masqués si absents).
  const podiums = {};
  await Promise.all((finished ?? []).map(async (t) => {
    podiums[t.id] = await q(db.from('tournament_standings').select('rank,username,score').eq('tournament_id', t.id).order('rank').limit(3)).catch(() => []);
  }));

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
      h('div', { class: 'hero-kicker' },
        h('span', { class: 'hero-kicker-mark', 'aria-hidden': 'true' }, icon('knight')),
        h('span', { class: 'hero-kicker-text' },
          h('span', { class: 'hero-kicker-place' }, 'Faculté Polytechnique — UNIKIN'),
          h('span', { class: 'hero-kicker-sep', 'aria-hidden': 'true' }, '·'),
          h('span', { class: 'hero-kicker-sub' }, 'Club d’échecs'))),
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

  const upcomingList = upcoming ?? [];
  const featuredTournament = upcomingList.find((t) => t.status === 'registration_open') ?? upcomingList[0] ?? null;
  const otherTournaments = upcomingList.filter((t) => t !== featuredTournament).slice(0, 6);

  const tournamentsSection = upcomingList.length
    ? homeSection('À venir', 'Prochains tournois',
        h('div', null,
          featuredTournament ? tournamentFeatured(featuredTournament) : null,
          otherTournaments.length ? h('div', { class: 'home-tournament-grid' }, otherTournaments.map(tournamentCard)) : null),
        '#/tournois', 'Tous les tournois')
    : homeSection('À venir', 'Prochains tournois', emptyState('Aucun tournoi annoncé', 'Le prochain rendez-vous sera publié ici.'), '#/tournois', 'Tous les tournois');

  const finishedList = finished ?? [];
  const archivesBody = h('div', null,
    finishedList.length ? h('div', { class: 'home-tournament-grid' }, finishedList.map((t) => resultCard(t, podiums[t.id]))) : null,
    TOURNAMENT_ARCHIVE.length ? h('ul', { class: 'home-archive-list', 'aria-label': 'Archives des saisons précédentes' }, TOURNAMENT_ARCHIVE.map(archiveRow)) : null,
    !finishedList.length && !TOURNAMENT_ARCHIVE.length ? emptyState('Aucun résultat pour le moment', 'Les tournois terminés apparaîtront ici.') : null);
  const resultsSection = homeSection('Archives', 'Derniers résultats', archivesBody, '#/tournois', 'Toutes les archives');

  const announceList = news ?? [];
  const announceMainItem = announceList[0] ?? null;
  const announceSide = announceList.slice(1, 3);
  const newsList = announceList.slice(3, 6);
  const announcesSection = announceMainItem
    ? homeSection('Annonces', 'À la une du club',
        h('div', { class: 'home-announces' },
          announceMain(announceMainItem),
          announceSide.length ? h('div', { class: 'home-announce-list' }, announceSide.map(announceItem)) : null),
        '#/actualites', 'Toutes les annonces')
    : null;
  const newsSection = newsList.length
    ? homeSection('Actualités', 'Actualités du club',
        h('div', { class: 'home-news-grid' }, newsList.map(newsCard)),
        '#/actualites', 'Toutes les actualités')
    : null;

  const videoList = (Array.isArray(videos) ? videos : []).filter((v) => v && v.id);
  const videosSection = homeSection('Académie', 'Vidéothèque',
    videoList.length
      ? h('div', { class: 'home-video-grid' }, videoList.map(videoCard))
      : videosCta(),
    '#/academie/videos', 'Toute la vidéothèque');

  const root = h('div', null, hero, quickAccess(),
    announcesSection,
    tournamentsSection,
    resultsSection,
    progression,
    clubCarousel(),
    section('La vie du club en images', h('div', { class: 'home-slideshow' },
      h('p', { class: 'small home-slideshow-intro' }, 'Quelques moments du Tournoi Bingane 2025, entre concentration, compétition et convivialité.'),
      galleryCarousel(archiveGallery.photos, 'Tournoi Bingane 2025 — moments du club', { autoplayMs: 6000 })),
    h('a', { href: `#/galeries/${archiveGallery.id}` }, 'Voir l’album complet ↗')),
    videosSection,
    newsSection,
    sponsors.length ? section('Ils soutiennent le club', h('div', { class: 'sponsors' }, sponsors.map((s) => {
      const img = mediaUrl(s.logo);
      const inner = [img ? h('img', { src: img, alt: '', loading: 'lazy' }) : null, s.name];
      return /^https?:\/\//.test(s.website ?? '') ? h('a', { href: s.website, target: '_blank', rel: 'noopener noreferrer' }, ...inner) : h('span', ...inner);
    }))) : null);
  root.querySelectorAll('.section').forEach((el) => el.classList.add('home-reveal'));
  observeReveals(root);
  return root;
};
