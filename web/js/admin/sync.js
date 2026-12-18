import { h, badge, busy, toast, dataTable, loading, errorBox, fmtDateTime, fmtRelative, PLATFORM, tabs } from '../ui.js';
import { q, db, rpc } from '../api.js';

const JOB = { queued: ['En attente', 'info'], running: ['En cours', 'gold'], done: ['Terminée', 'ok'], failed: ['En échec', 'warn'], dead: ['Abandonnée', 'bad'] };
const TYPE = { sync_account: 'Mise à jour d\'un compte', sync_games: 'Collecte des parties', collect_tournament: 'Collecte d\'un tournoi', compute_awards: 'Calcul des récompenses', announce: 'Annonce Discord' };

export default async () => {
  const root = h('div');
  async function render() {
    try {
      const [ov, jobs, logs] = await Promise.all([rpc('sync_overview'), q(db.from('sync_jobs').select('id,type,platform,status,attempts,run_after,last_error,created_at,finished_at').order('id', { ascending: false }).limit(100)), q(db.from('sync_logs').select('id,level,platform,message,http_status,created_at').order('id', { ascending: false }).limit(100))]);
      const k = (label, v) => h('div', { class: 'kpi' }, h('b', String(v ?? 0)), h('span', label));
      const jobsTab = () => dataTable({ rows: jobs, empty: 'Aucune tâche.', columns: [{ label: '#', num: true, render: (j) => j.id }, { label: 'Type', render: (j) => TYPE[j.type] ?? j.type }, { label: 'Plateforme', render: (j) => PLATFORM[j.platform] ?? '—' }, { label: 'Statut', render: (j) => badge(JOB, j.status) }, { label: 'Essais', num: true, render: (j) => j.attempts }, { label: 'Prochain essai', render: (j) => (j.status === 'queued' || j.status === 'failed' ? fmtRelative(j.run_after) : '—') }, { label: 'Dernière erreur', render: (j) => j.last_error ?? '' },
        { label: '', render: (j) => ['failed', 'dead'].includes(j.status) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => rpc('requeue_job', { p_job: j.id }), { success: 'Tâche relancée.' }); if (ok !== undefined) render(); } }, 'Relancer') : '' }] });
      const logsTab = () => dataTable({ rows: logs, empty: 'Aucune entrée.', columns: [{ label: 'Date', render: (l) => fmtDateTime(l.created_at) }, { label: 'Niveau', render: (l) => h('span', { class: `badge ${l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}` }, l.level) }, { label: 'Plateforme', render: (l) => PLATFORM[l.platform] ?? '—' }, { label: 'HTTP', num: true, render: (l) => l.http_status ?? '' }, { label: 'Message', render: (l) => l.message }] });
      root.replaceChildren(
        h('div', { class: 'kpis' }, k('Tâches en attente', ov.queuedJobs), k('Anomalies ouvertes', ov.openAnomalies), k('Parties à vérifier', ov.pendingGames), k('Erreurs sur 24 h', Object.values(ov.errors24h ?? {}).reduce((a, b) => a + Number(b), 0))),
        h('p', { class: 'small', style: { color: 'var(--dim)' } }, ['chesscom', 'lichess'].map((p) => `${PLATFORM[p]} : dernière synchro ${ov.lastSuccess?.[p] ? fmtRelative(ov.lastSuccess[p]) : 'jamais'}`).join(' · ')),
        h('div', { class: 'row', style: { margin: '16px 0' } }, h('button', { class: 'btn', type: 'button', onclick: async (e) => { const n = await busy(e.currentTarget, () => rpc('admin_sync_now')); if (n != null) { toast(`${n} synchronisation(s) planifiée(s).`, 'ok'); render(); } } }, 'Synchroniser tous les comptes'), h('button', { class: 'btn ghost', type: 'button', onclick: render }, 'Actualiser')),
        tabs([{ label: 'Tâches', render: jobsTab }, { label: 'Journal technique', render: logsTab }]));
    } catch (e) { root.replaceChildren(errorBox(e)); }
  }
  render();
  return h('div', null, h('div', { class: 'page-head' }, h('div', null, h('h1', 'Synchronisation'), h('p', { class: 'lead' }, 'Les comptes Chess.com et Lichess sont mis à jour automatiquement par des tâches en arrière-plan.'))), root);
};
