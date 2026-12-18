// Espace joueur — registre des routes. Chaque page : `export default ({ params, query }) => Node | Promise<Node>`.
export const playerRoutes = [
  { path: '/connexion',               title: 'Connexion',          load: () => import('./login.js') },
  { path: '/mon-espace',              title: 'Mon espace',         guard: 'auth', load: () => import('./home.js') },
  { path: '/mon-espace/comptes',      title: 'Mes comptes',        guard: 'auth', load: () => import('./accounts.js') },
  { path: '/mon-espace/tournois',     title: 'Mes tournois',       guard: 'auth', load: () => import('./registrations.js') },
  { path: '/mon-espace/notifications', title: 'Notifications',     guard: 'auth', load: () => import('./notifications.js') },
];
