import { h, avatar } from '../ui.js';
import { q, db } from '../api.js';
import crudPage from './crud.js';

export default async () => {
  const players = await q(db.from('players').select('id,display_name,photo').order('display_name').limit(500));
  const by = Object.fromEntries(players.map((p) => [p.id, p]));
  return crudPage({
    title: 'Équipe dirigeante', lead: 'Les membres affichés sur la page « Le club ». Chaque membre est un joueur du club.', table: 'team_members', orderBy: ['sort_order', true], reorder: 'sort_order', rowName: (r) => by[r.player_id]?.display_name ?? 'membre', addLabel: 'Ajouter un membre', defaults: { sort_order: 0 },
    columns: [{ label: 'Membre', render: (r) => h('span', { class: 'row' }, avatar({ photo: by[r.player_id]?.photo, name: by[r.player_id]?.display_name }), by[r.player_id]?.display_name ?? '—') }, { label: 'Rôle', render: (r) => r.role_title }],
    fields: [{ name: 'player_id', label: 'Joueur', type: 'select', required: true, options: [{ value: '', label: 'Choisir…' }, ...players.map((p) => ({ value: p.id, label: p.display_name }))] }, { name: 'role_title', label: 'Rôle', required: true, placeholder: 'Président, Trésorier…' }, { name: 'bio', label: 'Présentation', type: 'textarea', rows: 3, wide: true }, { name: 'sort_order', label: 'Ordre', type: 'number', min: 0 }],
  });
};
