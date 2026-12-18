import { h, avatar, link, field, MEMBER_CATEGORY, emptyState, loading } from '../ui.js';
import { q, db } from '../api.js';
import { pageHead, wrap } from './_common.js';

export default async () => {
  const players = await q(db.from('players').select('id,display_name,first_name,last_name,country,photo,category,is_demo').eq('is_public', true).order('display_name').limit(500));
  const state = { text: '', cat: '' };
  const list = h('div', { class: 'grid cols-3' });
  const resultCount = h('p', { class: 'small dim player-result-count', role: 'status', 'aria-live': 'polite' });
  let search; let cat; let clear;
  const render = () => {
    const rows = players.filter((p) => (!state.cat || p.category === state.cat) && (p.display_name ?? '').toLowerCase().includes(state.text));
    resultCount.textContent = `${rows.length} joueur${rows.length > 1 ? 's' : ''} affiché${rows.length > 1 ? 's' : ''} sur ${players.length}`;
    clear.disabled = !state.text && !state.cat;
    list.replaceChildren(...(rows.length ? rows.map((p) => h('a', { class: 'panel row', href: `#/joueurs/${p.id}`, style: { textDecoration: 'none', color: 'inherit' } }, avatar({ photo: p.photo, name: p.display_name }), h('div', null, h('strong', p.display_name), h('div', { class: 'small', style: { color: 'var(--dim)' } }, [p.category, p.country].filter(Boolean).join(' — '))))) : [emptyState('Aucun joueur trouvé', 'Essayez un autre nom ou retirez le filtre.')]));
  };
  search = h('input', { type: 'search', 'aria-label': 'Rechercher un joueur', placeholder: 'Rechercher un joueur…', oninput: (e) => { state.text = e.target.value.trim().toLowerCase(); render(); } });
  cat = h('select', { 'aria-label': 'Catégorie', onchange: (e) => { state.cat = e.target.value; render(); } }, h('option', { value: '' }, 'Toutes les catégories'), MEMBER_CATEGORY.map((c) => h('option', { value: c }, c)));
  clear = h('button', { class: 'btn ghost', type: 'button', disabled: true, onclick: () => { state.text = ''; state.cat = ''; search.value = ''; cat.value = ''; render(); search.focus(); } }, 'Effacer les filtres');
  render();
  return wrap(pageHead('Joueurs', `${players.length} membre${players.length > 1 ? 's' : ''} du club.`), h('div', { class: 'player-controls', role: 'search', 'aria-label': 'Filtrer les joueurs' }, search, cat, clear), resultCount, list);
};
