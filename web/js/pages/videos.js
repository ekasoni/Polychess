// Vidéothèque — catalogue façon Netflix : vidéo à la une en hero plein
// écran, rangées horizontales défilantes par thème et par niveau, cartes
// avec badges (niveau, durée) et bouton de lecture au survol. La recherche
// et les filtres basculent le catalogue en grille de résultats.
import { playlists } from '../playlists.js';
import { db, q } from '../api.js';
import { h, emptyState, loading, errorBox } from '../ui.js';
import { icon } from '../icons.js';

const LEVEL = { beginner: 'Débutant', intermediate: 'Intermédiaire', advanced: 'Avancé', expert: 'Expert' };
const thumb = (v) => v.thumbnail_url || `https://i.ytimg.com/vi/${v.youtube_video_id}/hqdefault.jpg`;
const fmtDuration = (s) => {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  const m = Math.floor(n / 60), sec = Math.floor(n % 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m}:${String(sec).padStart(2, '0')}`;
};

function videoCard(v, { rank = null } = {}) {
  const duration = fmtDuration(v.duration_seconds);
  return h('a', { class: 'nf-card', href: `#/academie/videos/${v.id}` },
    h('span', { class: 'nf-card-media' },
      h('img', { src: thumb(v), alt: '', loading: 'lazy' }),
      rank != null ? h('span', { class: 'nf-card-rank', 'aria-hidden': 'true' }, String(rank)) : null,
      h('span', { class: 'nf-card-play', 'aria-hidden': 'true' }, icon('play')),
      duration ? h('span', { class: 'nf-card-duration' }, icon('clock'), ' ', duration) : null),
    h('span', { class: 'nf-card-copy' },
      LEVEL[v.level] ? h('span', { class: 'nf-card-level' }, LEVEL[v.level]) : null,
      h('strong', v.title),
      h('span', { class: 'nf-card-channel' }, v.channel_title || 'PolyChess')));
}

function hero(v) {
  if (!v) return null;
  const duration = fmtDuration(v.duration_seconds);
  return h('section', { class: 'nf-hero', 'aria-label': 'À la une' },
    h('img', { class: 'nf-hero-bg', src: thumb(v), alt: '' }),
    h('div', { class: 'nf-hero-shade', 'aria-hidden': 'true' }),
    h('div', { class: 'nf-hero-content' },
      h('span', { class: 'nf-eyebrow' }, 'À la une'),
      h('h1', v.title),
      h('div', { class: 'nf-hero-meta' },
        LEVEL[v.level] ? h('span', { class: 'nf-badge nf-badge-level' }, LEVEL[v.level]) : null,
        duration ? h('span', { class: 'nf-badge' }, icon('clock'), ' ', duration) : null,
        v.channel_title ? h('span', { class: 'nf-hero-channel' }, v.channel_title) : null),
      v.description ? h('p', { class: 'nf-hero-desc' }, v.description) : null,
      h('div', { class: 'nf-hero-actions' },
        h('a', { class: 'nf-btn-play', href: `#/academie/videos/${v.id}` }, icon('play'), ' Regarder'),
        h('a', { class: 'nf-btn-info', href: `#/academie/videos/${v.id}` }, 'Plus d’infos'))));
}

function row(title, items, { ranked = false } = {}) {
  if (!items.length) return null;
  const track = h('div', { class: 'nf-track', tabindex: '0', 'aria-label': title },
    ...items.map((v, i) => videoCard(v, { rank: ranked ? i + 1 : null })));
  const scrollBy = (dir) => track.scrollBy({ left: dir * Math.max(320, track.clientWidth * 0.85), behavior: 'smooth' });
  return h('section', { class: 'nf-row' },
    h('div', { class: 'nf-row-head' },
      h('h2', title),
      h('span', { class: 'nf-row-nav' },
        h('button', { class: 'nf-nav-btn', type: 'button', 'aria-label': `Faire défiler ${title} vers la gauche`, onclick: () => scrollBy(-1) }, '‹'),
        h('button', { class: 'nf-nav-btn', type: 'button', 'aria-label': `Faire défiler ${title} à droite`, onclick: () => scrollBy(1) }, '›'))),
    h('div', { class: 'nf-viewport' }, track));
}

async function videosPage({ query }) {
  const root = h('div', { class: 'nf-page' });
  root.append(
    h('header', { class: 'nf-top wrap' },
      h('span', { class: 'academy-kicker' }, 'ACADÉMIE POLYCHESS'),
      h('h1', 'Vidéothèque'),
      h('p', 'Des cours vidéo sélectionnés pour progresser à chaque étape.')),
    h('nav', { class: 'academy-tabs wrap' },
      h('a', { href: '#/academie' }, 'Académie'),
      h('a', { href: '#/academie/videos', 'aria-current': 'page' }, 'Vidéothèque'),
      h('a', { href: '#/academie/parcours' }, 'Parcours'),
      h('a', { href: '#/academie/exercices' }, 'Exercices')));
  root.append(h('div', { class: 'wrap' }, loading('Chargement de la vidéothèque…')));
  try {
    const [videos, cats] = await Promise.all([
      q(db.from('educational_videos').select('id,youtube_video_id,title,description,channel_title,thumbnail_url,level,category_id,duration_seconds,published_at').eq('is_published', true).order('published_at', { ascending: false })),
      q(db.from('video_categories').select('id,name').order('sort_order')),
    ]);
    root.lastChild.remove();
    const catName = Object.fromEntries((cats ?? []).map((c) => [c.id, c.name]));
    const featured = videos?.find((v) => v.youtube_video_id) ?? videos?.[0] ?? null;

    const search = h('input', { type: 'search', placeholder: 'Rechercher une vidéo, un thème…', 'aria-label': 'Rechercher une vidéo' });
    const category = h('select', { 'aria-label': 'Filtrer par thème' },
      h('option', { value: '' }, 'Tous les thèmes'),
      ...(cats ?? []).map((c) => h('option', { value: c.id }, c.name)));
    if (query.category) category.value = query.category;
    const level = h('select', { 'aria-label': 'Filtrer par niveau' },
      h('option', { value: '' }, 'Tous les niveaux'),
      ...Object.entries(LEVEL).map(([v, l]) => h('option', { value: v }, l)));
    const filters = h('div', { class: 'academy-filters nf-filters wrap' }, search, category, level);

    const browse = h('div', { class: 'nf-browse' });
    const results = h('div', { class: 'wrap section nf-results' });
    const count = h('p', { class: 'dim small nf-count wrap' });

    const renderBrowse = () => {
      const byCat = new Map();
      for (const v of videos ?? []) {
        const key = v.category_id ?? 'divers';
        if (!byCat.has(key)) byCat.set(key, []);
        byCat.get(key).push(v);
      }
      const orderedCats = [...(cats ?? [])].filter((c) => byCat.has(c.id)).map((c) => c.id);
      for (const key of byCat.keys()) if (!orderedCats.includes(key)) orderedCats.push(key);
      const byLevel = (lvl) => (videos ?? []).filter((v) => v.level === lvl);
      browse.replaceChildren(...[
        hero(featured),
        row('Reprendre par niveau — Débutant', byLevel('beginner')),
        ...orderedCats.map((id) => row(catName[id] ?? 'Autres cours', byCat.get(id) ?? [])),
        row('Tendances du moment', [...(videos ?? [])].slice(0, 10), { ranked: true }),
        row('Pour aller plus loin — Avancé & Expert', [...byLevel('advanced'), ...byLevel('expert')]),
        (videos ?? []).length ? null : emptyState('Aucune vidéo pour le moment', 'La vidéothèque se remplira dès la publication des premiers cours.'),
      ].filter(Boolean));
    };

    const renderResults = () => {
      const term = search.value.trim().toLocaleLowerCase();
      const filtered = (videos ?? []).filter((v) => (!term || [v.title, v.description, v.channel_title].join(' ').toLocaleLowerCase().includes(term)) && (!category.value || v.category_id === category.value) && (!level.value || v.level === level.value));
      const searching = Boolean(term || category.value || level.value);
      browse.hidden = searching;
      results.hidden = !searching;
      count.hidden = !searching;
      if (!searching) return;
      count.textContent = `${filtered.length} ressource(s)`;
      results.replaceChildren(
        h('h2', 'Résultats'),
        filtered.length
          ? h('div', { class: 'nf-grid' }, ...filtered.map((v) => videoCard(v)))
          : emptyState('Aucune vidéo trouvée.', 'Essayez un autre mot-clé ou un autre filtre.'));
    };

    const render = () => { renderBrowse(); renderResults(); };
    [search, category, level].forEach((el) => el.addEventListener(el === search ? 'input' : 'change', renderResults));
    render();
    root.append(filters, count, browse, results);
  } catch (e) {
    root.lastChild.replaceWith(h('div', { class: 'wrap section' }, errorBox(e)));
  }
  return root;
}

export default async function videos(context) {
  const page = await videosPage(context);
  page.append(playlists());
  return page;
}
