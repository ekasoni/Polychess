import { h, busy, toast } from '../ui.js';
import { rpc } from '../api.js';

export default () => h('div', null, h('div', { class: 'page-head' }, h('h1', 'Sauvegarde')),
  h('div', { class: 'panel stack' }, h('p', 'Télécharge toutes les données du site dans un fichier JSON : joueurs, tournois, parties, actualités, paramètres.'),
    h('div', { class: 'alert warn' }, 'Le fichier contient des données personnelles (e-mails, téléphones). Gardez-le dans un endroit sûr et ne le partagez pas.'),
    h('div', null, h('button', { class: 'btn', type: 'button', onclick: async (e) => { const d = await busy(e.currentTarget, () => rpc('export_backup')); if (!d) return;
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })), download: `polychess-sauvegarde-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Sauvegarde téléchargée.', 'ok'); } }, 'Télécharger la sauvegarde')),
    h('p', { class: 'small', style: { color: 'var(--dim)' } }, 'Supabase conserve aussi des sauvegardes automatiques de la base (selon votre formule).')));
