import { h, tabs, field, readForm, busy, toast } from '../ui.js';
import { db, state, refreshState, toApiError } from '../api.js';
import { navigate } from '../router.js';
import { wrap } from '../pages/_common.js';

const AUTH_ERRORS = [
  [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'], [/email not confirmed/i, 'Confirmez d\'abord votre adresse e-mail : ouvrez le message que nous vous avons envoyé.'],
  [/already registered|already been registered/i, 'Un compte existe déjà avec cette adresse. Connectez-vous ou réinitialisez votre mot de passe.'],
  [/password.*(short|weak|least)|weak password/i, 'Mot de passe trop faible : utilisez au moins 8 caractères.'], [/rate limit|too many/i, 'Trop de demandes en peu de temps. Patientez quelques minutes puis réessayez. Si plusieurs adresses sont touchées, le responsable doit vérifier les limites Auth et le service d’e-mails Supabase.'],
  [/invalid email|unable to validate email/i, 'Adresse e-mail invalide.'], [/signups not allowed|disabled/i, 'Les inscriptions sont désactivées pour le moment.'],
];
const AUTH_CODES = {
  over_email_send_rate_limit: 'Les e-mails de confirmation sont temporairement limités. Si plusieurs nouvelles adresses sont touchées, le quota d’envoi du projet est probablement atteint : le responsable doit configurer un SMTP personnalisé dans Supabase. Le SMTP intégré est limité à 2 e-mails par heure.',
  over_request_rate_limit: 'Trop de demandes depuis ce réseau en peu de temps. Patientez quelques minutes puis réessayez.',
  email_address_not_authorized: 'L’envoi vers cette adresse est bloqué par le SMTP de test Supabase. Le responsable doit configurer un SMTP personnalisé pour permettre les inscriptions publiques.',
};
const frMsg = (e) => AUTH_CODES[e?.code] ?? AUTH_ERRORS.find(([re]) => re.test(e?.message ?? ''))?.[1] ?? toApiError(e).message;

export default ({ query }) => {
  const next = query.next && query.next.startsWith('/') ? query.next : '/mon-espace';
  if (state.user) { navigate(next); return h('div'); }
  const redirectTo = location.origin + location.pathname;
  const msg = h('div', { role: 'status', 'aria-live': 'polite' });
  const say = (text, tone = 'ok') => msg.replaceChildren(text ? h('div', { class: `alert ${tone}` }, text) : '');
  const form = (fields, label, onSubmit) => {
    const f = h('form', { novalidate: false, onsubmit: async (e) => { e.preventDefault(); say(''); const btn = f.querySelector('button[type=submit]'); btn.disabled = true; try { await onSubmit(readForm(f)); } catch (err) { say(frMsg(err), 'bad'); } finally { btn.disabled = false; } } }, ...fields, h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit' }, label)));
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
    if (data.session) { await afterSignIn(); } else say('Compte créé. Ouvrez le message de confirmation envoyé à votre adresse, puis revenez vous connecter.');
  });

  const magic = () => form([field({ label: 'Adresse e-mail', name: 'email', type: 'email', required: true, hint: 'Nous vous envoyons un lien de connexion, sans mot de passe.' })], 'Recevoir un lien',
    async (v) => { const { error } = await db.auth.signInWithOtp({ email: v.email, options: { emailRedirectTo: redirectTo } }); if (error) throw error; say('Lien envoyé. Ouvrez votre boîte mail sur cet appareil.'); });

  return wrap(h('div', { class: 'panel', style: { maxWidth: '520px', margin: '0 auto' } }, h('h1', { style: { fontSize: '1.8rem' } }, 'Connexion'),
    tabs([{ label: 'Connexion', render: signIn }, { label: 'Créer un compte', render: signUp }, { label: 'Lien par e-mail', render: magic }]), msg));
};
