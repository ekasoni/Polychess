// Icônes SVG fines (trait 1.8, coins arrondis), dans le même esprit que les
// hero-stat-icon de la page d'accueil. Remplacent les émojis décoratifs de
// l'interface. Les glyphes d'échecs (♞, ♟…) et les drapeaux des pays restent
// du contenu texte : ils ne sont pas des émojis d'interface.
const NS = 'http://www.w3.org/2000/svg';

const SHAPES = {
  // mortarboard : plateau + bandeau + gland
  graduation: [
    ['path', { d: 'M2.5 9 12 4l9.5 5L12 14 2.5 9Z' }],
    ['path', { d: 'M6.5 11.5V16c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-4.5' }],
    ['path', { d: 'M21.5 9v5' }],
  ],
  // pièce de puzzle
  puzzle: [
    ['path', { d: 'M9 4h6v3.2a2.3 2.3 0 1 0 0 4.6H21V17h-3.2a2.3 2.3 0 1 0-4.6 0H9v-5.2a2.3 2.3 0 1 0 0-4.6H9V4Z' }],
  ],
  // loupe
  search: [
    ['circle', { cx: '10.5', cy: '10.5', r: '6.5' }],
    ['path', { d: 'm15.5 15.5 5 5' }],
  ],
  // cavalier d'échecs stylisé (même famille que les glyphes du plateau)
  knight: [
    ['path', { d: 'M6 20v-2.2c0-1 .3-1.9.8-2.6L9 12.6c.8-.9 1.2-2 1.2-3.2V6.8L8.6 5.2a1 1 0 0 1 .4-1.7l.8-.2 1.4-1.6a.8.8 0 0 1 1.3.1l1.7 2.4c2.2.7 3.8 2.6 3.8 5v1.6l2.3 1.9c.6.5.2 1.5-.6 1.5h-2.9c-.8 0-1.6.3-2.2.8l-1.9 1.8c-.7.7-1 1.6-1 2.5V20' }],
    ['path', { d: 'M4.5 20h15' }],
    ['circle', { cx: '14.6', cy: '8.6', r: '.4', fill: 'currentColor', stroke: 'none' }],
  ],
  // bouton lecture
  play: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'M10 8.8v6.4L15.5 12 10 8.8Z', fill: 'currentColor', stroke: 'none' }],
  ],
  // coupe
  trophy: [
    ['path', { d: 'M8 4h8v5a4 4 0 0 1-8 0V4Z' }],
    ['path', { d: 'M8 6H4.5v2a3.5 3.5 0 0 0 3.6 3.5M16 6h3.5v2A3.5 3.5 0 0 1 15.9 11.5' }],
    ['path', { d: 'M12 13v3M8.5 20h7M12 16v4' }],
  ],
  // globe (repli pays inconnu, dans les menus déroulants)
  globe: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'M3.5 12h17M12 3.5c2.5 2.3 3.8 5.2 3.8 8.5s-1.3 6.2-3.8 8.5c-2.5-2.3-3.8-5.2-3.8-8.5S9.5 5.8 12 3.5Z' }],
  ],
  // calendrier
  calendar: [
    ['rect', { x: '3.5', y: '5', width: '17', height: '15.5', rx: '2.5' }],
    ['path', { d: 'M3.5 9.5h17M8 3v4M16 3v4' }],
  ],
  // horloge
  clock: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'M12 7.5V12l3 2' }],
  ],
  // épingle de lieu
  pin: [
    ['path', { d: 'M12 21s6.5-5.4 6.5-10.2A6.5 6.5 0 0 0 12 4a6.5 6.5 0 0 0-6.5 6.8C5.5 15.6 12 21 12 21Z' }],
    ['circle', { cx: '12', cy: '10.8', r: '2.3' }],
  ],
  // participants
  users: [
    ['circle', { cx: '9', cy: '8', r: '3.2' }],
    ['path', { d: 'M3.5 19.5a5.5 5.5 0 0 1 11 0' }],
    ['path', { d: 'M16 5.4a3.2 3.2 0 0 1 0 5.9M15.8 14.2a5.5 5.5 0 0 1 4.7 5.3' }],
  ],
  // flèche vers la droite
  arrowRight: [
    ['path', { d: 'M4 12h15M14 6l6 6-6 6' }],
  ],
};

/** Crée une icône SVG décorative (`aria-hidden`). `name` = clé de SHAPES. */
export function icon(name, className = 'icon') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const [tag, attrs] of SHAPES[name] ?? []) {
    const shape = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

export const ICON_NAMES = Object.keys(SHAPES);
