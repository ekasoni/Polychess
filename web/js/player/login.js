import { h, tabs, field, readForm, busy, toast } from '../ui.js';
import { db, state, refreshState, toApiError } from '../api.js';
import { navigate } from '../router.js';
import { wrap } from '../pages/_common.js';

const AUTH_ERRORS = [
  [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'], [/email not confirmed/i, 'Confirmez d\'abord votre adresse e-mail : ouvrez le message que nous vous avons envoyé.'],
  [/already registered|already been registered/i, 'Un compte existe déjà avec cette adresse. Connectez-vous ou réinitialisez votre mot de passe.'],
  [/password.*(short|weak|least)|weak password/i, 'Mot de passe trop faible : utilisez au moins 8 caractères.'], [/rate limit|too many/i, 'Trop de tentatives. Patientez une minute puis réessayez.'],
  [/invalid email|unable to validate email/i, 'Adresse e-mail invalide.'], [/invalid.*(otp|token)|otp.*(invalid|expired)/i, 'Code de vérification invalide ou expiré. Demandez un nouveau code.'], [/signups not allowed|disabled/i, 'Les inscriptions sont désactivées pour le moment.'],
];
const frMsg = (e) => { const m = e?.message ?? ''; return AUTH_ERRORS.find(([re]) => re.test(m))?.[1] ?? toApiError(e).message; };

export default ({ query }) => {
  const next = query.next && query.next.startsWith('/') ? query.next : '/mon-espace';
  if (state.user) { navigate(next); return h('div'); }
  const redirectTo = location.origin + location.pathname;
  const msg = h('div', { role: 'status', 'aria-live': 'polite' });
  const say = (text, tone = 'ok') => msg.replaceChildren(text ? h('div', { class: `alert ${tone}` }, text) : '');
  const form = (fields, label, onSubmit) => {
    const f = h('form', { novalidate: false, onsubmit: async (e) => { e.preventDefault(); say(''); const btn = f.querySelector('button[type=submit]'); btn.disabled = true; try { const next = await onSubmit(readForm(f)); if (next?.nodeType === 1) f.replaceWith(next); } catch (err) { say(frMsg(err), 'bad'); } finally { btn.disabled = false; } } }, ...fields, h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, label)));
    return f;
  };
  const afterSignIn = async () => { await refreshState(); toast('Connexion réussie.', 'ok'); navigate(next); };

  const signIn = () => form([field({ label: 'Adresse e-mail', name: 'email', type: 'email', required: true, autocomplete: 'email' }), field({ label: 'Mot de passe', name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
    h('p', { class: 'small' }, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); const email = prompt('Adresse e-mail du compte :'); if (!email) return; const { error } = await db.auth.resetPasswordForEmail(email.trim(), { redirectTo }); say(error ? frMsg(error) : 'Si cette adresse existe, un lien de réinitialisation vient d\'être envoyé.', error ? 'bad' : 'ok'); } }, 'Mot de passe oublié ?'))],
  'Se connecter', async (v) => { const { error } = await db.auth.signInWithPassword({ email: v.email, password: v.password }); if (error) throw error; await afterSignIn(); });

  const signUp = () => form([field({ label: 'Nom affiché', name: 'name', required: true, hint: 'Visible dans les classements. Vous pourrez le modifier.', maxlength: 60 }), field({ label: 'Adresse e-mail', name: 'email', type: 'email', required: true, autocomplete: 'email' }),
    field({ label: 'Mot de passe', name: 'password', type: 'password', required: true, hint: '8 caractères minimum.', autocomplete: 'new-password' })],
  'Créer mon compte', async (v) => {
    if ((v.password ?? '').length < 8) throw new Error('Weak password: au moins 8 caractères');
    const { data, error } = await db.auth.signUp({ email: v.email, password: v.password, options: { data: { display_name: v.name }, emailRedirectTo: redirectTo } });
    if (error) throw error;
    if (data.session) { await afterSignIn(); return; }
    say('Compte créé. Saisissez le code de vérification reçu par e-mail pour activer votre compte.');
    return form([
      field({ label: 'Adresse e-mail', name: 'email', type: 'email', value: v.email, required: true, autocomplete: 'email' }),
      field({ label: 'Code de vérification', name: 'otp', required: true, hint: 'Code reçu dans votre boîte e-mail.' }),
    ], 'Vérifier mon adresse', async (code) => {
      const { error: verifyError } = await db.auth.verifyOtp({ email: code.email, token: code.otp.trim(), type: 'signup' });
      if (verifyError) throw verifyError;
      await afterSignIn();
    });
  });



  return wrap(h('div', { class: 'panel', style: { maxWidth: '520px', margin: '0 auto' } }, h('h1', { style: { fontSize: '1.8rem' } }, 'Connexion'),
    tabs([{ label: 'Connexion', render: signIn }, { label: 'Créer un compte', render: signUp }]), msg));
};
