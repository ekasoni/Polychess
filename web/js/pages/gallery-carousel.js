import { h } from '../ui.js';

export function galleryCarousel(photos, label, { autoplayMs = 0 } = {}) {
  let index = 0;
  let touchStartX = null;
  let timer = null;
  const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  let isPlaying = autoplayMs > 0 && !reduceMotion;
  const image = h('img', { class: 'gallery-carousel-image', src: '', alt: '', draggable: 'false' });
  const caption = h('figcaption', { class: 'gallery-carousel-caption', 'aria-live': 'polite' });
  const position = h('span', { class: 'gallery-carousel-position', 'aria-live': 'polite' });
  const previous = h('button', { class: 'gallery-carousel-control', type: 'button', 'aria-label': 'Photo précédente', onclick: () => move(-1) }, '←');
  const next = h('button', { class: 'gallery-carousel-control', type: 'button', 'aria-label': 'Photo suivante', onclick: () => move(1) }, '→');
  const playback = autoplayMs > 0 ? h('button', {
    class: 'gallery-carousel-playback',
    type: 'button',
    'aria-label': 'Mettre le diaporama en pause',
    'aria-pressed': 'true',
    onclick: togglePlayback,
  }, 'Pause') : null;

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
  function togglePlayback() {
    isPlaying = !isPlaying;
    updatePlayback();
  }
  function updatePlayback() {
    if (!playback) return;
    playback.textContent = isPlaying ? 'Pause' : 'Lecture';
    playback.setAttribute('aria-label', isPlaying ? 'Mettre le diaporama en pause' : 'Lancer le diaporama');
    playback.setAttribute('aria-pressed', String(isPlaying));
    if (timer) clearInterval(timer);
    timer = isPlaying ? setInterval(() => {
      if (!carousel.isConnected) { clearInterval(timer); timer = null; return; }
      if (!document.hidden) move(1);
    }, Math.max(autoplayMs, 3000)) : null;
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
  playback ? h('div', { class: 'gallery-carousel-toolbar' }, playback) : null,
  caption);
  render();
  updatePlayback();
  return carousel;
}
