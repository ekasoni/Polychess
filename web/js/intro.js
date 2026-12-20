(() => {
  const intro = document.getElementById('cinematic-intro');
  const skip = document.getElementById('cinematic-intro-skip');
  if (!intro || !skip) return;

  const seenKey = 'polychess-cinematic-intro-seen';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const connection = navigator.connection;
  const lowPower = reducedMotion || connection?.saveData || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2);
  let finished = false;

  try {
    if (sessionStorage.getItem(seenKey) === '1') return;
  } catch { /* sessionStorage peut être désactivé : l’intro reste disponible. */ }

  intro.hidden = false;
  intro.classList.toggle('cinematic-intro--lite', Boolean(lowPower));
  document.documentElement.classList.add('cinematic-intro-active');

  const finish = () => {
    if (finished) return;
    finished = true;
    try { sessionStorage.setItem(seenKey, '1'); } catch { /* lecture unique non bloquante. */ }
    intro.classList.add('is-leaving');
    document.documentElement.classList.remove('cinematic-intro-active');
    window.setTimeout(() => { intro.hidden = true; intro.remove(); }, lowPower ? 120 : 520);
  };

  skip.addEventListener('click', finish, { once: true });
  intro.querySelector('.cinematic-intro-logo')?.addEventListener('error', finish, { once: true });
  window.setTimeout(finish, lowPower ? 1400 : 10000);
})();
