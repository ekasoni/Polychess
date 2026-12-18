import { h, badge, field, readForm, busy, toast, confirmDialog, emptyState, fmtRelative, fmtRating, ACCOUNT_STATUS, PLATFORM, CATEGORY } from '../ui.js';
import { q, db, rpc, fn } from '../api.js';
import { wrap, pageHead } from '../pages/_common.js';

export default async function page() {
  const root = wrap(pageHead('Comptes de jeu', 'Connectez vos identifiants publics Chess.com et Lichess pour importer vos classements Bullet, Blitz et Rapide.'));
  const body = h('div', { class: 'stack' }); root.append(body);
  async function render() {
    const accounts = await rpc('my_accounts');
    const ids = accounts.filter((a) => a.status === 'pending' || a.status === 'verified').map((a) => a.id);
    const ratings = ids.length ? await q(db.from('latest_external_ratings').select('account_id,category,rating,provisional').in('account_id', ids)) : [];
    const refresh = async () => { try { await render(); } catch { /* busy affiche l'erreur */ } };

    const link = h('form', { class: 'panel stack', onsubmit: async (e) => {
      e.preventDefault();
      const v = readForm(link);
      const b = link.querySelector('button[type=submit]');
      const r = await busy(b, () => fn('player-api', { action: 'link', platform: v.platform, username: v.username }));
      if (r) {
        toast(r.initialImport?.synced ? 'Cotes importées immédiatement.' : (r.initialImport?.error ?? 'Compte ajouté ; nouvel essai d’import prévu.'), r.initialImport?.synced ? 'ok' : 'warn');
        refresh();
      }
    } },
      h('h2', 'Ajouter un compte'), h('p', 'Vous pouvez associer un compte Chess.com, un compte Lichess ou les deux. Pour confirmer que le profil vous appartient, vous ajouterez un code temporaire dans sa biographie publique.'),
      h('div', { class: 'form-grid' },
        field({ label: 'Plateforme', name: 'platform', type: 'select', options: [{ value: 'chesscom', label: '♟ Chess.com' }, { value: 'lichess', label: '♞ Lichess.org' }], required: true }),
        field({ label: 'Nom d’utilisateur', name: 'username', required: true, maxlength: 40, placeholder: 'Votre identifiant public' })),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Ajouter ce compte')));

    const cards = accounts.map((a) => {
      const mine = ratings.filter((r) => r.account_id === a.id);
      const actions = h('div', { class: 'row' });
      if (a.status === 'pending') actions.append(h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { const r = await busy(e.currentTarget, () => fn('player-api', { action: 'verify', accountId: a.id })); if (r) { toast('Compte vérifié : vous pouvez maintenant prétendre aux récompenses.', 'ok'); refresh(); } } }, 'Vérifier maintenant'));
      if (a.status === 'verified' || a.status === 'pending') actions.append(h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => { const r = await busy(e.currentTarget, () => fn('player-api', { action: 'sync' })); if (r) { toast(a.status === 'pending' ? 'Cotes provisoires actualisées.' : 'Classements actualisés.', 'ok'); refresh(); } } }, 'Synchroniser'));
      actions.append(h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { if (!(await confirmDialog(`Retirer le compte ${PLATFORM[a.platform]} « ${a.username} » ? Il disparaîtra des classements.`, { confirmLabel: 'Retirer', danger: true }))) return; const r = await busy(null, () => rpc('unlink_account', { p_account: a.id }), { success: 'Compte retiré.' }); if (r !== undefined) refresh(); } }, 'Retirer'));
      const proofPlace = a.platform === 'chesscom' ? 'le champ « Lieu » (Location) de votre profil Chess.com' : 'la biographie de votre profil Lichess';
      const proof = a.verification_code ? h('div', { class: 'alert warn' },
        h('p', `Ajoutez ce code dans ${proofPlace}, enregistrez votre profil, puis cliquez sur « Vérifier maintenant ». Vous pourrez le supprimer après confirmation.`),
        h('div', { class: 'row' }, h('code', { class: 'code' }, a.verification_code),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(a.verification_code); toast('Code copié.', 'ok'); } catch { toast('Copiez le code à la main.', 'warn'); } } }, 'Copier le code'))) : null;
      return h('div', { class: 'panel stack' },
        h('div', { class: 'row' }, h('strong', `${PLATFORM[a.platform]} — ${a.username}`), badge(ACCOUNT_STATUS, a.status), h('span', { class: 'small', style: { color: 'var(--dim)' } }, a.last_checked_at ? `contrôlé ${fmtRelative(a.last_checked_at)}` : '')),
        proof,
        a.last_error ? h('div', { class: 'alert warn' }, a.last_error) : null,
        mine.length ? h('div', { class: 'rating-grid' }, mine.map((r) => h('div', { class: 'rating-box' }, h('div', { class: 'k' }, CATEGORY[r.category]), h('div', { class: 'v' }, fmtRating(r.rating))))) : null, actions);
    });
    body.replaceChildren(h('div', { class: 'account-platforms' }, h('a', { href: 'https://www.chess.com/member', target: '_blank', rel: 'noopener noreferrer' }, 'Chess.com'), h('a', { href: 'https://lichess.org/@/me', target: '_blank', rel: 'noopener noreferrer' }, 'Lichess.org')), ...(cards.length ? cards : [emptyState('Aucun compte associé', 'Ajoutez votre identifiant Chess.com ou Lichess ci-dessus pour être classé.')]), link);
  }
  try { await render(); } catch (e) { body.replaceChildren(h('div', { class: 'alert bad' }, e.message)); }
  return root;
}
