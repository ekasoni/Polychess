import { h } from '../ui.js';

export function galleryCarousel(photos, label) {
  let index = 0;
  let touchStartX = null;
  const image = h('img', { class: 'gallery-carousel-image', src: '', alt: '', draggable: 'false' });
  const caption = h('figcaption', { class: 'gallery-carousel-caption', 'aria-live': 'polite' });
  const position = h('span', { class: 'gallery-carousel-position', 'aria-live': 'polite' });
  const previous = h('button', { class: 'gallery-carousel-control', type: 'button', 'aria-label': 'Photo précédente', onclick: () => move(-1) }, '←');
  const next = h('button', { class: 'gallery-carousel-control', type: 'button', 'aria-label': 'Photo suivante', onclick: () => move(1) }, '→');

  function render() {
    const photo = photos[index];
    image.src = photo.src;
    image.alt = photo.caption || `${label} — photo ${index + 1}`;
    caption.textContent = photo.caption || '';
    position.textContent = `${index + 1} / ${photos.length}`;
    previous.disabled = photos.length < 2;
    next.disabled = photos.length < 2;
  }
  function move(step) {
    if (photos.length < 2) return;
    index = (index + step + photos.length) % photos.length;
    render();
  }

  const carousel = h('section', {
    class: 'gallery-carousel',
    role: 'region',
    'aria-label': `${label} : carrousel de ${photos.length} photos`,
    'aria-roledescription': 'carrousel',
    tabindex: '0',
    onkeydown: (event) => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); move(1); }
    },
    ontouchstart: (event) => { touchStartX = event.changedTouches[0]?.clientX ?? null; },
    ontouchend: (event) => {
      if (touchStartX == null) return;
      const delta = (event.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
      if (Math.abs(delta) > 45) move(delta > 0 ? -1 : 1);
      touchStartX = null;
    },
  },
  h('div', { class: 'gallery-carousel-frame' }, image,
    h('div', { class: 'gallery-carousel-controls' }, previous, position, next)),
  caption);
  render();
  return carousel;
}
