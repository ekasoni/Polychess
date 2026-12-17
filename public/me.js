import { h, api, state, run, toast, chip, empty, fmtDate, ago, PLAT, setPlayerToken, copyText, confirmDialog, playerId } from './lib.js';

export async function mePage(root) {
  if (!state.playerToken) return createProfileView(root);
  let me;
  try { me = await api('/api/me', { as: 'player' }); }
  catch (e) {
    if (e.status === 401) { setPlayerToken(''); toast('Votre accès a expiré. Reconnectez-vous avec votre code d’accès.', true); return createProfileView(root); }
    throw e;
  }
  const reload = () => { root.replaceChildren(); mePage(root); };
  const pl = me.player;

  const accountCard = (platform) => {
    const a = me.accounts.find((x) => x.platform === platform);
    const box = h('div', { class: 'card' }, h('h3', null, PLAT[platform]));
    if (!a) {
      const input = h('input', { id: `u-${platform}`, autocomplete: 'off', placeholder: 'Pseudonyme' });
      box.append(h('div', { class: 'field' }, h('label', { for: `u-${platform}` }, `Pseudonyme ${PLAT[platform]}`), input),
        h('button', { class: 'primary', onClick: async () => { if (await run(() => api(`/api/players/${pl.id}/accounts`, { method: 'POST', as: 'player', body: { platform, username: input.value.trim() } }), 'Pseudo associé. L’import des données publiques est lancé.')) reload(); } }, 'Importer ce pseudo'),
        h('p', { class: 'hint' }, 'Les notes et parties publiques sont importées dès l’ajout du pseudo.'));
      return box;
    }
    const profileUrl = platform === 'chesscom' ? `https://www.chess.com/member/${encodeURIComponent(a.username)}` : `https://lichess.org/@/${encodeURIComponent(a.username)}`;
    box.append(h('div', { class: 'row' }, h('strong', null, a.username), a.status === 'verified' ? chip('Confirmé', 'ok') : a.status === 'pending' ? chip('Pseudo importé', 'info') : chip(a.status === 'not_found' ? 'Introuvable' : 'Compte fermé', 'bad')),
      h('p', { class: 'small' }, h('a', { href: profileUrl, target: '_blank', rel: 'noopener noreferrer' }, `Ouvrir le profil ${PLAT[platform]} ↗`)),
      h('p', { class: 'hint' }, `Données actualisées ${ago(a.games_synced_at ?? a.last_checked_at)}`));
    if (a.status === 'pending') box.append(h('p', { class: 'small muted' }, 'Les données restent visibles sans confirmation. La confirmation est réservée aux récompenses officielles.'));
    box.append(h('div', { style: 'margin-top:.75rem' }, h('button', { class: 'danger small', onClick: async () => { if (await confirmDialog('Dissocier ce compte ?', 'Votre historique est conservé. Un changement de compte pendant une saison peut affecter votre accès aux récompenses.', 'Dissocier') && await run(() => api(`/api/players/${pl.id}/accounts/${a.id}`, { method: 'DELETE', as: 'player' }), 'Compte dissocié.')) reload(); } }, 'Dissocier')));
    return box;
  };

  const kinds = state.config.kinds;
  const prefs = pl.notif_prefs ?? {};
  root.append(
    h('div', { class: 'row between' }, h('h1', null, `Bonjour ${pl.display_name}`), h('div', { class: 'row' },
      h('a', { class: 'btn', href: `#/joueur/${pl.id}` }, 'Voir mon profil public'),
      h('button', { onClick: async () => { await run(() => api(`/api/sync/${pl.id}`, { method: 'POST', as: 'player' }), 'Import demandé. Les données apparaîtront après actualisation.'); } }, 'Actualiser mes données'),
      h('button', { onClick: async () => { if (await confirmDialog('Se déconnecter ?', 'Gardez votre code d’accès pour retrouver ce profil.', 'Se déconnecter')) { setPlayerToken(''); location.hash = '#/'; location.reload(); } } }, 'Se déconnecter'))),
    pl.status === 'suspended' ? h('div', { class: 'notice bad' }, 'Votre profil est suspendu : vous ne pouvez plus modifier vos comptes ni vous inscrire.') : null,
    h('h2', null, 'Mes comptes'), h('div', { class: 'grid g2' }, accountCard('chesscom'), accountCard('lichess')),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', null, 'Mes inscriptions'), me.registrations.length ? h('table', null, h('tbody', null, me.registrations.map((r) => h('tr', null,
        h('td', null, h('a', { href: `#/tournoi/${r.tournament_id}` }, r.name)), h('td', null, chip(r.polyfun_status === 'registered' ? 'Inscrit PolyFun' : 'Attente', 'ok')), h('td', null, chip(r.external_status === 'confirmed' ? 'Inscrit sur la plateforme' : 'À rejoindre', r.external_status === 'confirmed' ? 'ok' : 'warn')))))) : empty('Aucune inscription.')),
      h('div', { class: 'card' }, h('h2', null, 'Préférences de notification'), h('div', { class: 'stack' }, Object.entries(kinds).map(([k, label]) => h('label', { class: 'row', style: 'font-weight:500;margin:0' }, h('input', { type: 'checkbox', checked: prefs[k] !== false, onChange: (e) => run(() => api(`/api/players/${pl.id}`, { method: 'PATCH', as: 'player', body: { notif_prefs: { ...prefs, [k]: e.target.checked } } })).then(() => { prefs[k] = e.target.checked; }) }), label))),
        null)),
    h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', null, 'Notifications'), me.notifications.some((n) => !n.read_at) ? h('button', { class: 'small', onClick: async () => { await run(() => api('/api/notifications/read', { method: 'POST', as: 'player' })); reload(); } }, 'Tout marquer comme lu') : null),
      me.notifications.length ? h('ul', { style: 'list-style:none;padding:0;margin:0' }, me.notifications.map((n) => h('li', { style: 'padding:.5rem 0;border-bottom:1px solid var(--line)' }, h('div', { class: 'row between' }, h('strong', null, n.title), h('span', { class: 'small muted' }, fmtDate(n.created_at), n.read_at ? '' : ' · nouveau')), n.body ? h('div', { class: 'small muted' }, n.body) : null))) : empty('Aucune notification.')));
}

function createProfileView(root) {
  const name = h('input', { id: 'dn', required: true, minlength: 2, maxlength: 40, autocomplete: 'nickname' });
  const country = h('input', { id: 'cc', maxlength: 2, placeholder: 'CD', style: 'width:5rem;text-transform:uppercase' });
  const tokenIn = h('input', { id: 'tk', type: 'password', autocomplete: 'off', placeholder: 'PC-XXXXXX.…' });
  const result = h('div');
  root.append(h('h1', null, 'Rejoindre PolyChess'),
    h('div', { class: 'grid g2' },
      h('form', { class: 'card', onSubmit: async (e) => {
        e.preventDefault();
        const r = await run(() => api('/api/players', { method: 'POST', body: { display_name: name.value, country: country.value || null } }));
        if (!r) return;
        setPlayerToken(r.token);
        result.replaceChildren(h('div', { class: 'notice warn' }, h('p', null, h('strong', null, 'Gardez ce code d’accès en lieu sûr. Nous ne pourrons pas le récupérer.')),
          h('p', null, h('span', { class: 'code' }, r.token)), h('div', { class: 'row' }, h('button', { type: 'button', onClick: () => copyText(r.token) }, 'Copier le code'), h('button', { type: 'button', class: 'primary', onClick: () => { root.replaceChildren(); mePage(root); } }, 'Continuer'))));
        e.target.querySelectorAll('input,button[type=submit]').forEach((x) => { x.disabled = true; });
      } },
        h('h2', null, 'Nouveau profil'), h('p', { class: 'small muted' }, 'Vous pourrez ajouter vos pseudos Chess.com et Lichess pour importer vos notes et vos parties.'),
        h('div', { class: 'field' }, h('label', { for: 'dn' }, 'Nom affiché'), name),
        h('div', { class: 'field' }, h('label', { for: 'cc' }, 'Pays (facultatif, 2 lettres)'), country),
        h('button', { class: 'primary', type: 'submit' }, 'Créer mon profil'), result),
      h('form', { class: 'card', onSubmit: async (e) => {
        e.preventDefault(); setPlayerToken(tokenIn.value.trim());
        try { await api('/api/me', { as: 'player' }); root.replaceChildren(); mePage(root); } catch { setPlayerToken(''); toast('Code d’accès invalide.', true); }
      } }, h('h2', null, 'J’ai déjà un profil'), h('div', { class: 'field' }, h('label', { for: 'tk' }, 'Mon code d’accès'), tokenIn), h('button', { type: 'submit' }, 'Me connecter'))));
}
