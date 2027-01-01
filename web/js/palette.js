// Choix de la palette, mémorisé sur l'appareil.
(() => {
  const root = document.documentElement;
  let current = 'a';
  try { current = localStorage.getItem('polychess-palette') || 'a'; } catch { /* stockage bloqué */ }
  if (!['a', 'b', 'c'].includes(current)) current = 'a';
  root.dataset.palette = current;

  const picker = document.createElement('select');
  picker.className = 'palette-picker';
  picker.setAttribute('aria-label', 'Palette de couleurs');
  [['a', 'Thème : Nuit et or'], ['b', 'Thème : Campus'], ['c', 'Thème : Tournoi']].forEach(([v, t]) => picker.add(new Option(t, v, false, v === current)));
  picker.addEventListener('change', () => {
    root.dataset.palette = picker.value;
    try { localStorage.setItem('polychess-palette', picker.value); } catch { /* choix valable pour cette visite */ }
  });

  const mount = () => {
    const nav = document.querySelector('.nav');
    if (!nav) return;
    // Replacé si le menu est reconstruit (connexion, changement de page).
    const add = () => { if (!nav.contains(picker)) nav.append(picker); };
    add();
    new MutationObserver(add).observe(nav, { childList: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
