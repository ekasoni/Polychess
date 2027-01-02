import { h } from './ui.js';

// [identifiant de playlist YouTube, titre, thème, langue]
const PLAYLISTS = [
  ['UUcXH6W9ey_h8LEx2lFxp5fg', 'Chaîne Blitzstream (@videosechecs)', 'Tous les thèmes', 'Français'],
  ['UUwBtfnsZ-z5d0kCY1_szv-Q', 'Chaîne Marc Quenehen', 'Stratégie et ouvertures', 'Français'],
  ['PLrkH1SE3m-XyP6VG6ZuMMIJ5r7Wc4WTTN', 'Débuter aux échecs', 'Initiation', 'Français'],
  ['PLrkH1SE3m-Xyz_SrO2otgYVJIDGhoB581', 'Les échecs de A à Z', 'Tous les thèmes', 'Français'],
  ['PLSpkAPccqwXDmfQ9MfOfTHNkyhLQa0_zB', 'Leçons de grands maîtres français', 'Tous les thèmes', 'Français'],
  ['PL9RQPxG_e-LlwrRs1AbpHiQ4sAdERLfIf', 'Italian Game', 'Ouvertures', 'Anglais'],
  ['PL9RQPxG_e-Ln7LKSgIniZQNV0gflmcK5K', 'Queen\'s Gambit basics', 'Ouvertures', 'Anglais'],
  ['PL3L-WRar1qhsBWPExXR10N7SRcMH1gEiO', 'Chess Basics for Beginners', 'Initiation', 'Anglais'],
];
// Le lecteur n'est chargé qu'à l'ouverture, pour épargner la connexion.
const playlist = ([id, title, theme, lang]) => {
  const slot = h('div');
  slot.append(h('div', { class: 'playlist-thumb', 'aria-hidden': 'true' }, h('span', title)));
  return h('div', { class: 'panel' }, slot, h('h3', title), h('p', `${theme} · ${lang}`), h('button', { class: 'btn sm', type: 'button', onclick: (e) => {
    e.currentTarget.remove();
    slot.replaceChildren();
    slot.append(h('iframe', { src: `https://www.youtube-nocookie.com/embed/videoseries?list=${id}&playsinline=1&rel=0`, title, allow: 'fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', style: { width: '100%', aspectRatio: '16/9', border: '0' } }));
  } }, 'Regarder la playlist'));
};
export const playlists = () => h('div', { class: 'wrap section' }, h('h2', 'Chaînes et playlists'), h('div', { class: 'grid' }, PLAYLISTS.map(playlist)));
