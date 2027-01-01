(() => {
  const intro = document.getElementById('cinematic-intro');
  const skip = document.getElementById('cinematic-intro-skip');
  if (!intro || !skip) return;

  const seenKey = 'polychess-cinematic-intro-seen';
  const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const cores = Number(navigator.hardwareConcurrency) || 0;
  const memory = Number(navigator.deviceMemory) || 0;
  const slowConnection = Boolean(connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || ''));
  const android = /Android/i.test(navigator.userAgent || '');
  const lowPower = slowConnection || (cores > 0 && cores <= 4) || (memory > 0 && memory <= 3) || (android && cores > 0 && cores <= 6);
  const removeIntro = () => intro.remove();

  try {
    if (sessionStorage.getItem(seenKey) === '1') {
      removeIntro();
      return;
    }
    sessionStorage.setItem(seenKey, '1');
  } catch {
    // Sans stockage fiable, ne pas risquer de rejouer une séquence bloquante.
    removeIntro();
    return;
  }

  if (motionQuery?.matches || document.hidden) {
    removeIntro();
    return;
  }

  let finished = false;
  let timer = 0;
  let exitTimer = 0;
  const duration = lowPower ? 2600 : 9000;
  const leaveDuration = lowPower ? 400 : 1000;
  const deadline = performance.now() + duration;

  const cleanup = () => {
    window.clearTimeout(timer);
    window.clearTimeout(exitTimer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    motionQuery?.removeEventListener?.('change', onMotionChange);
    motionQuery?.removeListener?.(onMotionChange);
  };

  const removeImmediately = () => {
    if (finished) return;
    finished = true;
    cleanup();
    document.documentElement.classList.remove('cinematic-intro-active');
    removeIntro();
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    document.documentElement.classList.remove('cinematic-intro-active');
    intro.classList.add('is-leaving');
    exitTimer = window.setTimeout(() => {
      cleanup();
      removeIntro();
    }, leaveDuration);
  };

  function onVisibilityChange() {
    if (document.hidden || performance.now() >= deadline) removeImmediately();
  }

  function onMotionChange(event) {
    if (event.matches) removeImmediately();
  }

  intro.hidden = false;
  intro.classList.toggle('cinematic-intro--lite', lowPower);
  document.documentElement.classList.add('cinematic-intro-active');
  skip.addEventListener('click', finish, { once: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  motionQuery?.addEventListener?.('change', onMotionChange);
  motionQuery?.addListener?.(onMotionChange);

  const logo = intro.querySelector('.cinematic-intro-logo');
  if (logo) {
    logo.addEventListener('error', removeImmediately, { once: true });
    if (logo.complete && logo.naturalWidth === 0) {
      removeImmediately();
      return;
    }
  }

  timer = window.setTimeout(finish, duration);
})();
