import { h, modal, busy, confirmDialog, field, emptyState, toast, toastError, readForm } from '../ui.js';
import { q, db, mediaUrl, uploadImage } from '../api.js';
import crudPage, { thumbCell } from './crud.js';

async function manage(g, reload) {
  const grid = h('div', { class: 'photo-grid' });
  const draw = async () => {
    const photos = await q(db.from('photos').select('id,file,caption,sort_order').eq('gallery_id', g.id).order('sort_order').order('id'));
    grid.replaceChildren(...(photos.length ? photos.map((p) => h('figure', { style: { margin: 0 } }, h('img', { src: mediaUrl(p.file), alt: p.caption ?? '', style: { width: '100%', aspectRatio: '4/3', objectFit: 'cover' } }),
      h('div', { class: 'row', style: { marginTop: '6px' } },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { const r = await busy(null, () => q(db.from('galleries').update({ cover: p.file }).eq('id', g.id)), { success: 'Photo de couverture définie.' }); if (r !== undefined) reload(); } }, 'Couverture'),
        h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { if (!(await confirmDialog('Supprimer cette photo ?', { danger: true, confirmLabel: 'Supprimer' }))) return; const r = await busy(null, () => q(db.from('photos').delete().eq('id', p.id))); if (r !== undefined) draw(); } }, 'Supprimer')))) : [emptyState('Aucune photo', 'Ajoutez-en avec le champ ci-dessus.')]));
  };
  const status = h('div', { class: 'hint' });
  const input = h('input', { type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp,image/gif', 'aria-label': 'Ajouter des photos', onchange: async (e) => {
    const files = [...e.target.files]; let ok = 0;
    for (const [i, f] of files.entries()) { status.textContent = `Envoi ${i + 1} / ${files.length}…`; try { const path = await uploadImage(f, { folder: 'galleries' }); await q(db.from('photos').insert({ gallery_id: g.id, file: path, sort_order: i })); ok++; } catch (err) { toastError(err); } }
    status.textContent = `${ok} photo(s) ajoutée(s).`; input.value = ''; draw();
  } });
  modal({ title: `Photos — ${g.title}`, wide: true, body: h('div', null, h('div', { class: 'field' }, h('label', 'Ajouter des photos'), input, status), grid), actions: [{ label: 'Fermer', class: 'ghost', value: null }] });
  draw();
}
export default () => crudPage({
  title: 'Galeries', table: 'galleries', orderBy: ['created_on', false], searchKeys: ['title'], rowName: (r) => r.title, addLabel: 'Nouvelle galerie',
  columns: [{ label: '', render: (r) => thumbCell(r.cover) }, { label: 'Titre', render: (r) => r.title }, { label: 'Catégorie', render: (r) => r.category ?? '—' }],
  fields: [{ name: 'title', label: 'Titre', required: true }, { name: 'category', label: 'Catégorie' }, { name: 'description', label: 'Description', type: 'textarea', rows: 3, wide: true }, { name: 'cover', label: 'Couverture', type: 'image', imageFolder: 'galleries' }],
  beforeSave: (v) => v,
  rowActions: (r, reload) => h('button', { class: 'btn ghost sm', type: 'button', onclick: () => manage(r, reload) }, 'Photos'),
});
