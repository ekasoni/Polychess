import { h, api, state, run, toast, chip, empty, fmtDate, ago, PLAT, setPlayerToken, copyText, confirmDialog, playerId } from './lib.js';

export async function mePage(root) {
  if (!state.playerToken) return createProfileView(root);
  let me;
  try { me = await api('/api/me', { as: 'player' }); }
  catch (e) {
    if (e.status === 401) { setPlayerToken(''); toast('Session expirée : reconnectez-vous avec votre jeton.', true); return createProfileView(root); }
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
        h('button', { class: 'primary', onClick: async () => { if (await run(() => api(`/api/players/${pl.id}/accounts`, { method: 'POST', as: 'player', body: { platform, username: input.value.trim() } }), 'Compte trouvé : prouvez-en le contrôle.')) reload(); } }, 'Associer'),
        h('p', { class: 'hint' }, 'Nous ne demandons jamais votre mot de passe.'));
      return box;
    }
    const profileUrl = platform === 'chesscom' ? `https://www.chess.com/member/${encodeURIComponent(a.username)}` : `https://lichess.org/@/${encodeURIComponent(a.username)}`;
    box.append(h('div', { class: 'row' }, h('strong', null, a.username), a.status === 'verified' ? chip('Vérifié', 'ok') : a.status === 'pending' ? chip('Preuve à fournir', 'warn') : chip(a.status === 'not_found' ? 'Introuvable' : 'Fermé', 'bad')),
      h('p', { class: 'small' }, h('a', { href: profileUrl, target: '_blank', rel: 'noopener noreferrer' }, `Ouvrir le profil ${PLAT[platform]} ↗`)),
      h('p', { class: 'hint' }, `Dernière vérification du profil : ${ago(a.last_checked_at)} · Dernier import des parties : ${ago(a.games_synced_at)}`));
    if (a.status === 'pending') {
      box.append(h('div', { class: 'stack' },
        h('p', { class: 'small' }, `Pour prouver que ce compte est le vôtre, ajoutez ce code dans ${platform === 'chesscom' ? 'le champ « Lieu » (Location) de votre profil Chess.com' : 'la biographie de votre profil Lichess'}, enregistrez, puis cliquez sur « Vérifier ». Vous pourrez retirer le code ensuite.`),
        h('p', null, h('span', { class: 'code' }, a.verification_code), ' ', h('button', { class: 'small', onClick: () => copyText(a.verification_code) }, 'Copier')),
        platform === 'chesscom' ? h('p', { class: 'hint' }, 'Chess.com peut mettre jusqu’à 12 h à afficher la modification publiquement.') : null,
        h('button', { class: 'primary', onClick: async (e) => { e.target.disabled = true; const ok = await run(() => api(`/api/players/${pl.id}/accounts/${a.id}/verify`, { method: 'POST', as: 'player' }), 'Compte vérifié !'); if (ok) reload(); else e.target.disabled = false; } }, 'Vérifier')));
    }
    if (a.last_error) box.append(h('p', { class: 'small', style: 'color:var(--red)' }, a.last_error));
    box.append(h('div', { style: 'margin-top:.75rem' }, h('button', { class: 'danger small', onClick: async () => { if (await confirmDialog('Dissocier ce compte ?', 'Votre historique est conservé, mais le compte ne comptera plus pour votre profil. Un changement de compte en cours de saison peut vous rendre inéligible.', 'Dissocier') && await run(() => api(`/api/players/${pl.id}/accounts/${a.id}`, { method: 'DELETE', as: 'player' }), 'Compte dissocié.')) reload(); } }, 'Dissocier')));
    return box;
  };

  const kinds = state.config.kinds;
  const prefs = pl.notif_prefs ?? {};
  root.append(
    h('div', { class: 'row between' }, h('h1', null, `Bonjour ${pl.display_name}`), h('div', { class: 'row' },
      h('a', { class: 'btn', href: `#/joueur/${pl.id}` }, 'Voir mon profil public'),
      h('button', { onClick: async () => { await run(() => api(`/api/sync/${pl.id}`, { method: 'POST', as: 'player' }), 'Mise à jour du profil et import des parties demandés.'); } }, 'Synchroniser maintenant'),
      h('button', { onClick: async () => { if (await confirmDialog('Se déconnecter ?', 'Conservez votre jeton : sans lui vous ne pourrez plus gérer ce profil.', 'Se déconnecter')) { setPlayerToken(''); location.hash = '#/'; location.reload(); } } }, 'Se déconnecter'))),
    pl.status === 'suspended' ? h('div', { class: 'notice bad' }, 'Votre profil est suspendu : vous ne pouvez plus modifier vos comptes ni vous inscrire.') : null,
    h('p', { class: 'muted' }, `Identifiant PolyChess : ${pl.id}`),
    h('h2', null, 'Mes comptes'), h('div', { class: 'grid g2' }, accountCard('chesscom'), accountCard('lichess')),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', null, 'Mes inscriptions'), me.registrations.length ? h('table', null, h('tbody', null, me.registrations.map((r) => h('tr', null,
        h('td', null, h('a', { href: `#/tournoi/${r.tournament_id}` }, r.name)), h('td', null, chip(r.polyfun_status === 'registered' ? 'Inscrit PolyFun' : 'Attente', 'ok')), h('td', null, chip(r.external_status === 'confirmed' ? 'Inscrit sur la plateforme' : 'À rejoindre', r.external_status === 'confirmed' ? 'ok' : 'warn')))))) : empty('Aucune inscription.')),
      h('div', { class: 'card' }, h('h2', null, 'Préférences de notification'), h('div', { class: 'stack' }, Object.entries(kinds).map(([k, label]) => h('label', { class: 'row', style: 'font-weight:500;margin:0' }, h('input', { type: 'checkbox', checked: prefs[k] !== false, onChange: (e) => run(() => api(`/api/players/${pl.id}`, { method: 'PATCH', as: 'player', body: { notif_prefs: { ...prefs, [k]: e.target.checked } } })).then(() => { prefs[k] = e.target.checked; }) }), label))),
        h('p', { class: 'hint' }, 'Notifications internes uniquement. L’e-mail et Telegram ne sont pas encore branchés.'))),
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
        result.replaceChildren(h('div', { class: 'notice warn' }, h('p', null, h('strong', null, 'Conservez ce jeton : il ne sera plus jamais affiché.')), h('p', null, 'C’est la clé de votre profil (il remplace un mot de passe).'),
          h('p', null, h('span', { class: 'code' }, r.token)), h('div', { class: 'row' }, h('button', { type: 'button', onClick: () => copyText(r.token) }, 'Copier le jeton'), h('button', { type: 'button', class: 'primary', onClick: () => { root.replaceChildren(); mePage(root); } }, 'Continuer : associer mes comptes'))));
        e.target.querySelectorAll('input,button[type=submit]').forEach((x) => { x.disabled = true; });
      } },
        h('h2', null, 'Nouveau profil'), h('p', { class: 'small muted' }, 'Un joueur = un seul profil. Vous associerez ensuite vos comptes Chess.com et Lichess, une seule fois.'),
        h('div', { class: 'field' }, h('label', { for: 'dn' }, 'Nom affiché'), name),
        h('div', { class: 'field' }, h('label', { for: 'cc' }, 'Pays (facultatif, 2 lettres)'), country),
        h('button', { class: 'primary', type: 'submit' }, 'Créer mon profil'), result),
      h('form', { class: 'card', onSubmit: async (e) => {
        e.preventDefault(); setPlayerToken(tokenIn.value.trim());
        try { await api('/api/me', { as: 'player' }); root.replaceChildren(); mePage(root); } catch { setPlayerToken(''); toast('Jeton invalide.', true); }
      } }, h('h2', null, 'J’ai déjà un profil'), h('div', { class: 'field' }, h('label', { for: 'tk' }, 'Mon jeton'), tokenIn), h('button', { type: 'submit' }, 'Me connecter'))));
}
