// Utilitaires d'interface : construction DOM sûre (jamais d'innerHTML avec des données), API, dialogues.
// Les méthodes natives append/prepend/replaceChildren écrivent « null » pour un argument null :
// on les enveloppe pour ignorer null, undefined et false (rendus conditionnels).
for (const m of ['append', 'prepend', 'replaceChildren']) {
  const native = Element.prototype[m];
  Element.prototype[m] = function (...nodes) {
    return native.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false));
  };
}

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'open') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  children.forEach(add);
  return el;
}
export const svg = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  children.forEach((c) => c != null && el.append(c instanceof Node ? c : document.createTextNode(c)));
  return el;
};

export const state = { adminToken: sessionStorage.getItem('pc_admin') || '', playerToken: localStorage.getItem('pc_player') || '', config: null };
export function setPlayerToken(t) { state.playerToken = t || ''; t ? localStorage.setItem('pc_player', t) : localStorage.removeItem('pc_player'); }
export function setAdminToken(t) { state.adminToken = t || ''; t ? sessionStorage.setItem('pc_admin', t) : sessionStorage.removeItem('pc_admin'); }
export const playerId = () => (state.playerToken ? state.playerToken.split('.')[0] : null);

export async function api(path, { method = 'GET', body, as = 'public' } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  const token = as === 'admin' ? state.adminToken : as === 'player' ? state.playerToken : '';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try { res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('Serveur injoignable. Vérifiez votre connexion.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data?.error?.message ?? `Erreur ${res.status}`); e.status = res.status; e.code = data?.error?.code; throw e; }
  return data;
}

export function toast(msg, err = false) {
  const t = h('div', { class: `toast${err ? ' err' : ''}` }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), err ? 7000 : 4000);
}
/** Exécute une action, affiche un message de succès ou l'erreur lisible. */
export async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); return undefined; }
}

const dfmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const dayfmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });
export const fmtDate = (ms) => (ms ? dfmt.format(new Date(ms)) : '—');
export const fmtDay = (ms) => (ms ? dayfmt.format(new Date(ms)) : '—');
export const elo = (n) => (n == null ? '—' : Math.round(n).toLocaleString('fr-FR'));
export const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n))}`;
export function ago(ms) {
  if (!ms) return 'jamais';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return 'à l’instant';
  if (s < 5400) return `il y a ${Math.round(s / 60)} min`;
  if (s < 129600) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}
export const CAT = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', all: 'Toutes' };
export const PLAT = { chesscom: 'Chess.com', lichess: 'Lichess' };
export const flag = (cc) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0))) : '');

export const chip = (text, kind = '') => h('span', { class: `chip ${kind}` }, text);
export function demoChip(demo) { return demo ? chip('démo', 'warn') : null; }

export function empty(msg) { return h('div', { class: 'empty' }, msg); }
export function segmented(options, current, onChange, label) {
  const wrap = h('div', { class: 'seg', role: 'group', 'aria-label': label });
  for (const [value, text] of options) {
    wrap.append(h('button', { type: 'button', 'aria-pressed': String(value === current), onClick: () => onChange(value) }, text));
  }
  return wrap;
}
/** Boîte de dialogue avec motif obligatoire. Retourne le texte saisi, ou null si annulé. */
export function askReason(title, { label = 'Motif (obligatoire)', min = 3, extra = null, confirm = 'Confirmer' } = {}) {
  return new Promise((resolve) => {
    const ta = h('textarea', { required: true, 'aria-label': label });
    const err = h('p', { class: 'small', style: 'color:var(--red)' });
    const dlg = h('dialog', null,
      h('form', { method: 'dialog', class: 'stack' },
        h('h3', null, title), extra,
        h('div', { class: 'field' }, h('label', null, label), ta, err),
        h('div', { class: 'row' },
          h('button', { class: 'primary', type: 'submit', onClick: (e) => { if (ta.value.trim().length < min) { e.preventDefault(); err.textContent = `Saisissez au moins ${min} caractères.`; } else dlg.dataset.ok = ta.value.trim(); } }, confirm),
          h('button', { type: 'button', onClick: () => dlg.close() }, 'Annuler'))));
    dlg.addEventListener('close', () => { const v = dlg.dataset.ok ?? null; dlg.remove(); resolve(v); });
    document.body.append(dlg); dlg.showModal(); ta.focus();
  });
}
export async function confirmDialog(title, text, confirm = 'Confirmer') {
  return new Promise((resolve) => {
    const dlg = h('dialog', null, h('form', { method: 'dialog', class: 'stack' }, h('h3', null, title), h('p', null, text),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit', onClick: () => { dlg.dataset.ok = '1'; } }, confirm), h('button', { type: 'button', onClick: () => dlg.close() }, 'Annuler'))));
    dlg.addEventListener('close', () => { const v = dlg.dataset.ok === '1'; dlg.remove(); resolve(v); });
    document.body.append(dlg); dlg.showModal();
  });
}
export async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copié.'); } catch { toast('Copie impossible : sélectionnez le texte manuellement.', true); } }

/** Graphique d'historique en SVG (aucune dépendance). series: [{label, color, points:[{t,v}]}] */
export function lineChart(series, { width = 720, height = 260 } = {}) {
  const all = series.flatMap((s) => s.points);
  if (all.length < 2) return empty('Pas encore assez de données pour tracer une courbe.');
  const pad = { l: 46, r: 12, t: 12, b: 24 };
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  let v0 = Math.min(...all.map((p) => p.v)), v1 = Math.max(...all.map((p) => p.v));
  const margin = Math.max(10, (v1 - v0) * 0.1); v0 -= margin; v1 += margin;
  const x = (t) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (width - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - v0) / (v1 - v0 || 1)) * (height - pad.t - pad.b);
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart', role: 'img', 'aria-label': 'Historique des Elo' });
  for (let i = 0; i <= 4; i++) {
    const v = v0 + ((v1 - v0) * i) / 4;
    root.append(svg('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), stroke: 'var(--line)' }), svg('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(Math.round(v))));
  }
  const dfmtShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  for (const t of [t0, (t0 + t1) / 2, t1]) root.append(svg('text', { x: x(t), y: height - 6, 'text-anchor': t === t0 ? 'start' : t === t1 ? 'end' : 'middle' }, dfmtShort.format(new Date(t))));
  for (const s of series) {
    if (s.points.length < 2) continue;
    root.append(svg('path', { d: s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' '), fill: 'none', stroke: s.color, 'stroke-width': s.width ?? 2, 'stroke-linejoin': 'round', 'stroke-dasharray': s.dash ?? '' }));
  }
  const legend = h('div', { class: 'legend' }, series.filter((s) => s.points.length > 1).map((s) => h('span', null, h('i', { style: `background:${s.color}` }), s.label)));
  return h('div', null, root, legend);
}
