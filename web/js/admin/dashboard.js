import { h, link, badge, busy, toast, loading, emptyState, fmtRelative, fmtDateTime, T_STATUS, dataTable } from '../ui.js';
import { q, qc, db, rpc } from '../api.js';

export default async () => {
  const cnt = (t, f) => { let b = db.from(t).select('id', { count: 'exact', head: true }); return f ? f(b) : b; };
  const [players, accounts, openT, anomalies, failed, pendingGames, toDo, audit] = await Promise.all([
    cnt('players'), cnt('external_accounts', (b) => b.eq('status', 'verified')), cnt('tournaments', (b) => b.in('status', ['registration_open', 'in_progress'])),
    cnt('anomalies', (b) => b.eq('status', 'open')), cnt('sync_jobs', (b) => b.in('status', ['failed', 'dead'])), cnt('tournament_games', (b) => b.in('status', ['pending', 'contested'])),
    q(db.from('tournaments').select('id,name,status,starts_at').in('status', ['awaiting_results', 'results_review']).order('starts_at')),
    q(db.from('audit_logs').select('id,actor,action,entity,created_at').order('created_at', { ascending: false }).limit(8)),
  ]);
  const kpi = (label, res, href) => h('a', { class: 'kpi', href: `#${href}`, style: { textDecoration: 'none', color: 'inherit' } }, h('b', String(res.count ?? 0)), h('span', label));
  const month = (() => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  return h('div', null, h('div', { class: 'page-head' }, h('h1', 'Tableau de bord')),
    h('div', { class: 'kpis' }, kpi('Joueurs', players, '/admin/joueurs'), kpi('Comptes vérifiés', accounts, '/admin/joueurs'), kpi('Tournois ouverts ou en cours', openT, '/admin/tournois'), kpi('Anomalies à traiter', anomalies, '/admin/anomalies'), kpi('Tâches en échec', failed, '/admin/synchronisation'), kpi('Parties à vérifier', pendingGames, '/admin/tournois')),
    h('div', { class: 'row', style: { margin: '20px 0' } },
      h('a', { class: 'btn', href: '#/admin/tournois?nouveau=1' }, 'Nouveau tournoi'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { const n = await busy(e.currentTarget, () => rpc('admin_sync_now')); if (n != null) toast(`${n} synchronisation(s) planifiée(s).`, 'ok'); } }, 'Synchroniser maintenant'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { const r = await busy(e.currentTarget, () => rpc('admin_compute_awards', { p_month: month }), { success: `Calcul des récompenses de ${month} planifié.` }); } }, 'Calculer les récompenses du mois dernier')),
    h('h2', 'À traiter'), toDo.length ? h('ul', null, toDo.map((t) => h('li', link(`/admin/tournois/${t.id}`, t.name), ' ', badge(T_STATUS, t.status)))) : emptyState('Rien en attente', 'Aucun tournoi n\'attend ses résultats.'),
    h('h2', 'Activité récente'), dataTable({ rows: audit, empty: 'Aucune activité.', columns: [{ label: 'Quand', render: (r) => fmtRelative(r.created_at) }, { label: 'Acteur', render: (r) => r.actor }, { label: 'Action', render: (r) => r.action }, { label: 'Objet', render: (r) => r.entity ?? '' }] }));
};
