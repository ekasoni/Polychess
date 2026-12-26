// Utilitaires d'interface : création de nœuds DOM (sans innerHTML : pas d'injection), formulaires, dialogues, libellés.
import { mediaUrl, initials, uploadImage, toApiError } from './api.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (['value', 'checked', 'disabled', 'selected', 'hidden', 'required', 'multiple', 'readOnly'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}
export const frag = (...kids) => { const f = document.createDocumentFragment(); kids.flat().forEach((k) => k != null && k !== false && f.append(k instanceof Node ? k : document.createTextNode(String(k)))); return f; };
/** N'accepte que http(s) / mailto : évite les liens « javascript: » saisis dans l'administration. */
export const safeUrl = (u) => (/^(https?:\/\/|mailto:)/i.test(String(u ?? '').trim()) ? String(u).trim() : null);

// ------------------------------------------------------------------ formats
const FR = 'fr-FR';
const toDate = (d) => (d instanceof Date ? d : new Date(d));
export const fmtDate = (d, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => (d ? new Intl.DateTimeFormat(FR, opts).format(toDate(d)) : '—');
export const fmtDateTime = (d) => (d ? new Intl.DateTimeFormat(FR, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(toDate(d)) : '—');
export const fmtMonth = (ym) => { const [y, m] = String(ym).split('-').map(Number); return new Intl.DateTimeFormat(FR, { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1))); };
export const fmtRating = (n) => (n == null ? '—' : String(Math.round(Number(n))));
export const fmtNum = (n, digits = 0) => (n == null ? '—' : new Intl.NumberFormat(FR, { maximumFractionDigits: digits }).format(Number(n)));
export function fmtRelative(d) {
  if (!d) return 'jamais';
  const s = (Date.now() - toDate(d).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(FR, { numeric: 'auto' });
  if (Math.abs(s) < 60) return 'à l\'instant';
  if (Math.abs(s) < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
}
export const toInputDateTime = (d) => { if (!d) return ''; const x = toDate(d); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };

// ------------------------------------------------------------------ libellés (valeurs de la base -> français)
export const CATEGORY = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapide', classical: 'Cadence longue' };
export const PLATFORM = { chesscom: 'Chess.com', lichess: 'Lichess' };
export const FORMAT = { arena: 'Arène', swiss: 'Système suisse', round_robin: 'Toutes rondes', knockout: 'Élimination directe', double_elimination: 'Double élimination', other: 'Autre' };
export const VENUE = { online: 'En ligne', in_person: 'Présentiel' };
export const SCOPE = { interne: 'Club', externe: 'Extérieur' };
export const MEMBER_CATEGORY = ['Expert', 'Compétiteur', 'Loisir'];
export const T_STATUS = {
  draft: ['Brouillon', ''], published: ['Annoncé', 'info'], registration_open: ['Inscriptions ouvertes', 'ok'], registration_closed: ['Inscriptions closes', 'warn'],
  in_progress: ['En cours', 'gold'], awaiting_results: ['Résultats attendus', 'warn'], results_review: ['Vérification des résultats', 'warn'], completed: ['Terminé', ''], cancelled: ['Annulé', 'bad'],
};
export const REG_STATUS = { registered: ['Inscrit', 'ok'], waitlist: ['Liste d\'attente', 'warn'], withdrawn: ['Désinscrit', ''], cancelled: ['Annulé', 'bad'] };
export const EXT_STATUS = { unknown: ['À confirmer', ''], confirmed: ['Présent sur la plateforme', 'ok'], absent: ['Absent de la plateforme', 'bad'], pending: ['À confirmer', 'warn'] };
export const GAME_STATUS = { confirmed: ['Validée', 'ok'], pending: ['À vérifier', 'warn'], contested: ['Contestée', 'bad'], void: ['Annulée', ''], ignored: ['Ignorée', ''] };
export const ACCOUNT_STATUS = { pending: ['Provisoire', 'warn'], verified: ['Vérifié', 'ok'], mismatch: ['Identité différente', 'bad'], closed: ['Compte fermé', 'bad'], not_found: ['Introuvable', 'bad'], revoked: ['Retiré', ''] };
export const AWARD = { mvp: 'MVP', progression: 'Meilleure progression', best_player: 'Meilleur joueur', best_participant: 'Meilleur participant', best_performance: 'Meilleure performance', win_streak: 'Plus longue série de victoires' };
export const AWARD_CATEGORY = { general: 'Toutes cadences', bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapide' };

export const badge = (map, key) => { const [label, tone] = map[key] ?? [key ?? '—', '']; return h('span', { class: `badge ${tone}` }, label); };

// ------------------------------------------------------------------ éléments récurrents
export const loading = (text = 'Chargement…') => h('div', { class: 'loading', role: 'status' }, text);
export const emptyState = (title, text, action) => h('div', { class: 'empty' }, h('strong', title), text ?? null, action ? h('div', { style: { marginTop: '12px' } }, action) : null);
export const errorBox = (e) => h('div', { class: 'alert bad', role: 'alert' }, toApiError(e).message);
export function avatar(player, size = '') {
  const src = mediaUrl(player?.photo);
  const name = player?.display_name ?? player?.name ?? '';
  return src ? h('img', { class: `avatar ${size}`, src, alt: '', loading: 'lazy' }) : h('span', { class: `avatar ${size}`, 'aria-hidden': 'true' }, initials(name));
}
export function link(href, ...kids) { return h('a', { href: `#${href}` }, ...kids); }
export function dataTable({ columns, rows, empty = 'Aucun résultat.', rowKey }) {
  if (!rows?.length) return emptyState(empty);
  return h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', h('tr', columns.map((c) => h('th', { class: c.num ? 'n' : '', scope: 'col' }, c.label)))),
    h('tbody', rows.map((r) => h('tr', rowKey ? { dataset: { key: rowKey(r) } } : null, columns.map((c) => h('td', { class: c.num ? 'n' : '' }, c.render ? c.render(r) : (r[c.key] ?? '—'))))))));
}

// ------------------------------------------------------------------ notifications, dialogues
export function toast(message, kind = '') {
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${kind}` }, message);
  box.append(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 7000 : 3800);
}
export const toastError = (e) => toast(toApiError(e).message, 'bad');

export function modal({ title, body, actions = [], wide = false }) {
  const previous = document.activeElement;
  const close = (result) => { back.remove(); document.removeEventListener('keydown', onKey); previous?.focus?.(); resolve?.(result); };
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const onKey = (e) => { if (e.key === 'Escape') close(null); };
  const box = h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h2', title), body, actions.length ? h('div', { class: 'form-actions' }, actions.map((a) => h('button', { type: 'button', class: `btn ${a.class ?? ''}`, onclick: () => (a.onClick ? a.onClick(close) : close(a.value)) }, a.label))) : null);
  const back = h('div', { class: 'modal-back', onmousedown: (e) => { if (e.target === back) close(null); } }, box);
  document.body.append(back);
  document.addEventListener('keydown', onKey);
  (box.querySelector('input,select,textarea,button.btn:not(.ghost)') ?? box).focus?.();
  return Object.assign(done, { close, el: box });
}
export const confirmDialog = (message, { confirmLabel = 'Confirmer', danger = false, title = 'Confirmation' } = {}) =>
  modal({ title, body: h('p', message), actions: [{ label: 'Annuler', class: 'ghost', value: false }, { label: confirmLabel, class: danger ? 'danger' : '', value: true }] }).then((v) => v === true);
/** Demande un texte (motif, commentaire…). Retourne la chaîne saisie ou null si annulé. */
export function promptDialog(label, { title = 'Précision requise', required = true, multiline = true, confirmLabel = 'Valider', minLength = required ? 3 : 0 } = {}) {
  const input = multiline ? h('textarea', { 'aria-label': label, rows: 3 }) : h('input', { 'aria-label': label });
  const err = h('div', { class: 'small', style: { color: 'var(--bad)' } });
  return modal({ title, body: h('div', null, h('label', label), input, err), actions: [
    { label: 'Annuler', class: 'ghost', value: null },
    { label: confirmLabel, onClick: (close) => { const v = input.value.trim(); if (v.length < minLength) { err.textContent = `Saisissez au moins ${minLength} caractères.`; return; } close(v); } },
  ] });
}

/** Exécute une action asynchrone en désactivant le bouton ; affiche l'erreur en toast. Retourne le résultat ou undefined. */
export async function busy(btn, action, { success } = {}) {
  btn?.setAttribute('aria-busy', 'true'); if (btn) btn.disabled = true;
  try { const r = await action(); if (success) toast(success, 'ok'); return r; }
  catch (e) { toastError(e); return undefined; }
  finally { btn?.removeAttribute('aria-busy'); if (btn) btn.disabled = false; }
}

// ------------------------------------------------------------------ formulaires
/** Champ de formulaire. type : text|email|tel|url|number|date|datetime-local|password|textarea|select|checkbox
 *  options (select) : [{value,label}] ou [valeurs]. */
export function field({ label, name, type = 'text', value = '', options, required = false, hint, placeholder, rows, min, max, step, maxlength, wide = false, disabled = false, autocomplete }) {
  const id = `f-${name}-${Math.random().toString(36).slice(2, 7)}`;
  let input;
  if (type === 'textarea') input = h('textarea', { id, name, rows: rows ?? 5, required, placeholder, maxlength, disabled }, value ?? '');
  else if (type === 'select') {
    input = h('select', { id, name, required, disabled }, (options ?? []).map((o) => { const v = typeof o === 'object' ? o.value : o; const l = typeof o === 'object' ? o.label : o; return h('option', { value: v ?? '', selected: String(v ?? '') === String(value ?? '') }, l); }));
  } else if (type === 'checkbox') {
    input = h('input', { id, name, type, checked: !!value, disabled });
    return h('div', { class: `field check ${wide ? 'wide' : ''}` }, h('label', { for: id }, input, label), hint ? h('div', { class: 'hint' }, hint) : null);
  } else input = h('input', { id, name, type, value: value ?? '', required, placeholder, min, max, step, maxlength, disabled, autocomplete });
  return h('div', { class: `field ${wide ? 'wide' : ''}` }, h('label', { for: id }, label, required ? ' *' : ''), input, hint ? h('div', { class: 'hint' }, hint) : null);
}
/** Lit un formulaire : cases -> booléen, nombres -> Number, champs vides -> null, dates locales -> ISO (UTC). */
export function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.type === 'file' || el.type === 'submit' || el.type === 'button' || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else {
      let v = el.value.trim();
      if (v === '') { out[el.name] = null; continue; }
      if (el.type === 'number') v = Number(v);
      else if (el.type === 'datetime-local') v = new Date(v).toISOString();
      out[el.name] = v;
    }
  }
  return out;
}
/** Champ image : fichier -> envoi dans Storage -> champ caché « name » (chemin). */
export function imageField({ label, name, value = '', folder = 'divers', maxSide = 1600, hint }) {
  const hidden = h('input', { type: 'hidden', name, value: value ?? '' });
  const preview = h('img', { class: 'thumb', alt: '', style: { display: value ? 'block' : 'none', width: '88px', height: '88px', marginBottom: '8px' }, src: value ? mediaUrl(value) : '' });
  const status = h('div', { class: 'hint' }, hint ?? 'JPEG, PNG, WebP ou GIF — 5 Mo maximum.');
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', 'aria-label': label, onchange: async (e) => {
    const file = e.target.files[0]; if (!file) return;
    status.textContent = 'Envoi en cours…';
    try { hidden.value = await uploadImage(file, { folder, maxSide }); preview.src = mediaUrl(hidden.value); preview.style.display = 'block'; status.textContent = 'Image envoyée. Enregistrez pour la conserver.'; }
    catch (err) { status.textContent = toApiError(err).message; status.style.color = 'var(--bad)'; e.target.value = ''; }
  } });
  const clear = h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { hidden.value = ''; preview.style.display = 'none'; input.value = ''; status.textContent = 'Image retirée. Enregistrez pour confirmer.'; } }, 'Retirer l\'image');
  return h('div', { class: 'field' }, h('label', label), preview, input, hidden, h('div', { class: 'row', style: { marginTop: '6px' } }, clear), status);
}
export function tabs(items, { initial = 0, onChange } = {}) {
  const panels = h('div'); const bar = h('div', { class: 'tabs', role: 'tablist' });
  const show = (i) => { [...bar.children].forEach((b, j) => b.setAttribute('aria-selected', String(i === j))); panels.replaceChildren(items[i].render()); onChange?.(i); };
  items.forEach((it, i) => bar.append(h('button', { type: 'button', role: 'tab', onclick: () => show(i) }, it.label)));
  show(initial);
  return h('div', null, bar, panels);
}
export const segmented = (options, value, onPick) => {
  const el = h('div', { class: 'seg', role: 'group' }, options.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => { [...el.children].forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v))); onPick(v); } }, l)));
  return el;
};
