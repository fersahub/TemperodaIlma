(() => {
  const splash = document.getElementById('admin-splash');
  if (!splash) return;
  const remove = () => {
    splash.classList.add('is-leaving');
    window.setTimeout(() => splash.remove(), 560);
  };
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const logo = splash.querySelector('img');
  let started = false;
  const startExit = () => {
    if (started) return;
    started = true;
    window.setTimeout(remove, reducedMotion ? 250 : 1750);
  };
  if (reducedMotion) { startExit(); return; }
  if (logo && !logo.complete) {
    logo.addEventListener('load', startExit, { once: true });
    logo.addEventListener('error', startExit, { once: true });
    window.setTimeout(startExit, 850);
  } else {
    startExit();
  }
})();
