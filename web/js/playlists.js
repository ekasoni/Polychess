import { h } from './ui.js';
import { icon } from './icons.js';

// [identifiant de playlist YouTube, titre, thème, langue, vidéo d'aperçu optionnelle pour la vignette]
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
// Présentation alignée sur la vidéothèque Netflix : carte 16/9, lecture au survol,
// rangée horizontale défilante. Les playlists YouTube n'ont pas de vignette stable :
// on conserve le damier PolyChess en fond, avec le titre en surimpression.
const playlist = ([id, title, theme, lang]) => {
  const slot = h('div', { class: 'nf-playlist-media' },
    h('div', { class: 'playlist-thumb nf-playlist-thumb', 'aria-hidden': 'true' }, h('span', title)),
    h('span', { class: 'nf-card-play', 'aria-hidden': 'true' }, icon('play')));
  const playBtn = h('button', { class: 'btn sm', type: 'button' }, 'Regarder la playlist');
  playBtn.addEventListener('click', () => {
    playBtn.remove();
    slot.replaceChildren(h('iframe', {
      src: `https://www.youtube-nocookie.com/embed/videoseries?list=${id}&playsinline=1&rel=0`,
      title, allow: 'fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin', style: { width: '100%', height: '100%', border: '0' },
    }));
    slot.classList.add('nf-playlist-live');
  });
  return h('article', { class: 'nf-card nf-playlist-card' }, slot,
    h('div', { class: 'nf-card-copy' },
      h('span', { class: 'nf-card-level' }, 'Playlist'),
      h('strong', title),
      h('span', { class: 'nf-card-channel' }, `${theme} · ${lang}`),
      h('div', { class: 'row' }, playBtn)));
};
export const playlists = () => h('section', { class: 'nf-row nf-playlists-row' },
  h('div', { class: 'nf-row-head' }, h('h2', 'Chaînes et playlists')),
  h('div', { class: 'nf-viewport' },
    h('div', { class: 'nf-track', tabindex: '0', 'aria-label': 'Chaînes et playlists' }, ...PLAYLISTS.map(playlist))));
