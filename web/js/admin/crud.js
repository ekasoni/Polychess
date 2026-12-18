// Gabarit d'administration piloté par configuration : liste + recherche + formulaire (modale) + suppression.
import { h, dataTable, emptyState, loading, errorBox, field, readForm, imageField, modal, confirmDialog, busy, toast, toastError, avatar } from '../ui.js';
import { q, db, mediaUrl } from '../api.js';

/** cfg : { title, lead, table, select, orderBy:[col, asc], columns:[{label, render}], fields:[{name,label,type,options,imageFolder,required,hint,wide,rows}],
 *          searchKeys:[col], rowName(row), defaults, beforeSave(values,row), pk='id', reorder:'sort_order' } */
export default function crudPage(cfg) {
  const pk = cfg.pk ?? 'id';
  const root = h('div', { class: 'stack' });
  const list = h('div', null, loading());
  let rows = []; let text = '';
  const search = cfg.searchKeys ? h('input', { type: 'search', 'aria-label': 'Rechercher', placeholder: 'Rechercher…', oninput: (e) => { text = e.target.value.trim().toLowerCase(); draw(); } }) : null;

  async function load() {
    try { rows = await q(db.from(cfg.table).select(cfg.select ?? '*').order(cfg.orderBy?.[0] ?? pk, { ascending: cfg.orderBy?.[1] ?? false }).limit(500)); draw(); }
    catch (e) { list.replaceChildren(errorBox(e)); }
  }
  function draw() {
    const shown = rows.filter((r) => !text || cfg.searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(text)));
    const columns = [...cfg.columns, { label: '', render: (r) => h('div', { class: 'row' },
      cfg.reorder ? [h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Monter', onclick: () => move(r, -1) }, '↑'), h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Descendre', onclick: () => move(r, 1) }, '↓')] : null,
      cfg.rowActions?.(r, load) ?? null,
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => edit(r) }, 'Modifier'),
      h('button', { class: 'btn danger sm', type: 'button', onclick: () => remove(r) }, 'Supprimer')) }];
    list.replaceChildren(dataTable({ columns, rows: shown, empty: text ? 'Aucun résultat pour cette recherche.' : (cfg.empty ?? 'Rien à afficher pour le moment.') }));
  }
  async function move(r, dir) {
    const k = cfg.reorder; const sorted = [...rows].sort((a, b) => (a[k] ?? 0) - (b[k] ?? 0)); const i = sorted.findIndex((x) => x[pk] === r[pk]); const j = i + dir;
    if (j < 0 || j >= sorted.length) return;
    try { await Promise.all([q(db.from(cfg.table).update({ [k]: j }).eq(pk, sorted[i][pk])), q(db.from(cfg.table).update({ [k]: i }).eq(pk, sorted[j][pk]))]); await load(); } catch (e) { toastError(e); }
  }
  async function remove(r) {
    if (!(await confirmDialog(`Supprimer « ${cfg.rowName?.(r) ?? r[pk]} » ? Cette action est définitive.`, { confirmLabel: 'Supprimer', danger: true }))) return;
    const ok = await busy(null, () => q(db.from(cfg.table).delete().eq(pk, r[pk])), { success: 'Supprimé.' }); if (ok !== undefined) load();
  }
  function edit(row) {
    const isNew = !row; const v = row ?? cfg.defaults ?? {};
    const form = h('form', { class: 'form-grid' }, cfg.fields.map((f) => f.type === 'image' ? h('div', { class: 'wide' }, imageField({ label: f.label, name: f.name, value: v[f.name] ?? '', folder: f.imageFolder ?? cfg.table, maxSide: f.maxSide ?? 1600 })) : field({ ...f, value: v[f.name] ?? (f.type === 'checkbox' ? false : '') })));
    const m = modal({ title: isNew ? `Ajouter — ${cfg.title}` : `Modifier — ${cfg.rowName?.(row) ?? ''}`, wide: true, body: form, actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Enregistrer', onClick: async (close) => {
        if (!form.reportValidity()) return;
        let values = readForm(form); if (cfg.beforeSave) values = cfg.beforeSave(values, row) ?? values;
        const res = await busy(null, () => (isNew ? q(db.from(cfg.table).insert(values).select()) : q(db.from(cfg.table).update(values).eq(pk, row[pk]).select())), { success: 'Enregistré.' });
        if (res !== undefined) { close(true); load(); } } }] });
  }
  root.append(h('div', { class: 'toolbar' }, search, h('button', { class: 'btn', type: 'button', onclick: () => edit(null) }, cfg.addLabel ?? 'Ajouter')), list);
  load();
  return h('div', null, h('div', { class: 'page-head' }, h('div', null, h('h1', cfg.title), cfg.lead ? h('p', { class: 'lead' }, cfg.lead) : null)), root);
}
export const thumbCell = (v) => (v ? h('img', { class: 'thumb', src: mediaUrl(v), alt: '' }) : '—');
export const yesNo = (v) => h('span', { class: `badge ${v ? 'ok' : ''}` }, v ? 'Oui' : 'Non');
