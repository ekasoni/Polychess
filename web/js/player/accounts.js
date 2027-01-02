import { h, badge, field, readForm, busy, toast, confirmDialog, emptyState, fmtRelative, fmtRating, ACCOUNT_STATUS, PLATFORM, CATEGORY } from '../ui.js';
import { q, db, rpc, fn } from '../api.js';
import { wrap, pageHead } from '../pages/_common.js';

export default async function page() {
  const root = wrap(pageHead('Mes comptes Chess.com et Lichess', 'Associez vos pseudos publics à ce profil PolyChess unique : vous pouvez ajouter un compte par plateforme sans créer de profil en double.'), h('a', { class: 'small', href: '#/mon-espace' }, '← Retour à Mon espace'));
  const body = h('div', { class: 'stack' }); root.append(body);
  async function render() {
    const accounts = (await rpc('my_accounts')).sort((a, b) => (a.platform === 'chesscom' ? 0 : 1) - (b.platform === 'chesscom' ? 0 : 1));
    const ids = accounts.filter((a) => a.status === 'pending' || a.status === 'verified').map((a) => a.id);
    const ratings = ids.length ? await q(db.from('latest_external_ratings').select('account_id,category,rating,provisional').in('account_id', ids)) : [];
    const refresh = async () => { try { await render(); } catch { /* busy affiche l'erreur */ } };

    const link = h('form', { class: 'panel stack', onsubmit: async (e) => {
      e.preventDefault();
      const v = readForm(link);
      const b = link.querySelector('button[type=submit]');
      const r = await busy(b, () => fn('player-api', { action: 'link', platform: v.platform, username: v.username }));
      if (r) {
        const ok = !!r.initialImport?.synced;
        const games = r.initialImport?.games?.added ?? 0;
        const warning = r.initialImport?.error ?? r.initialImport?.gamesError;
        toast(warning ? `Compte ajouté ; synchronisation partielle : ${warning}` : ok ? `Compte ajouté : classements actualisés, ${games} partie(s) importée(s).` : 'Compte ajouté ; synchronisation en attente.', warning ? 'warn' : 'ok');
        refresh();
      }
    } },
      h('h2', 'Ajouter un compte'),
      h('p', { class: 'small' }, 'Choisissez Chess.com ou Lichess, puis saisissez votre pseudo public. Aucun mot de passe ni code n’est nécessaire pour importer les cotes publiques.'),
      h('div', { class: 'form-grid' },
        field({ label: 'Plateforme', name: 'platform', type: 'select', options: [{ value: 'chesscom', label: '♟ Chess.com' }, { value: 'lichess', label: '♞ Lichess.org' }], required: true }),
        field({ label: 'Nom d’utilisateur', name: 'username', required: true, maxlength: 40, placeholder: 'Votre identifiant public' })),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Ajouter ce compte')));

    const cards = accounts.map((a) => {
      const mine = ratings.filter((r) => r.account_id === a.id);
      const actions = h('div', { class: 'row' });
      if (a.status === 'verified' || a.status === 'pending') actions.append(h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => {
        const r = await busy(e.currentTarget, () => fn('player-api', { action: 'sync' }));
        if (r) {
          const rows = r.accounts ?? [];
          const errors = rows.flatMap((x) => [x.error, x.gamesError].filter(Boolean));
          const games = rows.reduce((sum, x) => sum + Number(x.games?.added ?? 0), 0);
          const updated = rows.filter((x) => x.synced).length;
          toast(errors.length ? `Synchronisation partielle : ${errors[0]}` : `${updated} compte(s) actualisé(s), ${games} nouvelle(s) partie(s) importée(s). Chess.com traité en priorité.`, errors.length ? 'warn' : 'ok');
          refresh();
        }
      } }, 'Synchroniser'));
      actions.append(h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { if (!(await confirmDialog(`Retirer le compte ${PLATFORM[a.platform]} « ${a.username} » ? Il disparaîtra des classements.`, { confirmLabel: 'Retirer', danger: true }))) return; const r = await busy(null, () => rpc('unlink_account', { p_account: a.id }), { success: 'Compte retiré.' }); if (r !== undefined) refresh(); } }, 'Retirer'));
      return h('div', { class: 'panel stack' },
        h('div', { class: 'row' }, h('strong', `${PLATFORM[a.platform]} — ${a.username}`), badge(ACCOUNT_STATUS, a.status), h('span', { class: 'small', style: { color: 'var(--dim)' } }, a.platform === 'chesscom' ? 'Source prioritaire' : 'Source secondaire'), h('span', { class: 'small', style: { color: 'var(--dim)' } }, a.last_checked_at ? `contrôlé ${fmtRelative(a.last_checked_at)}` : 'Jamais synchronisé')),
        a.last_error ? h('div', { class: 'alert warn' }, a.last_error) : null,
        mine.length ? h('div', { class: 'rating-grid' }, mine.map((r) => h('div', { class: 'rating-box' }, h('div', { class: 'k' }, CATEGORY[r.category]), h('div', { class: 'v' }, fmtRating(r.rating))))) : null, actions);
    });
    body.replaceChildren(
      h('div', { class: 'account-platforms' }, h('a', { href: 'https://www.chess.com/member', target: '_blank', rel: 'noopener noreferrer' }, 'Chess.com'), h('a', { href: 'https://lichess.org/@/me', target: '_blank', rel: 'noopener noreferrer' }, 'Lichess.org')),
      h('div', { class: 'alert info' }, 'Chess.com est la source prioritaire pour les classements et les parties. Lichess reste actif comme source complémentaire et solution de repli.'),
      ...(cards.length ? cards : [emptyState('Aucun compte associé', 'Ajoutez votre identifiant Chess.com ou Lichess ci-dessus pour être classé.')]), link);
  }
  try { await render(); } catch (e) { body.replaceChildren(h('div', { class: 'alert bad' }, e.message)); }
  return root;
}
