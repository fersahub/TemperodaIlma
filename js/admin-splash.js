(() => {
  const splash = document.getElementById('admin-splash');
  if (!splash) return;
  const remove = () => {
    splash.classList.add('is-leaving');
    window.setTimeout(() => splash.remove(), 560);
  };
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) { splash.remove(); return; }
  try {
    if (sessionStorage.getItem('tempero_admin_splash_seen') === '1') {
      splash.remove();
      return;
    }
    sessionStorage.setItem('tempero_admin_splash_seen', '1');
  } catch (error) {
    // A animação continua funcionando mesmo quando o navegador bloqueia sessionStorage.
  }
  const logo = splash.querySelector('img');
  let started = false;
  const startExit = () => {
    if (started) return;
    started = true;
    window.setTimeout(remove, 1750);
  };
  if (logo && !logo.complete) {
    logo.addEventListener('load', startExit, { once: true });
    logo.addEventListener('error', startExit, { once: true });
    window.setTimeout(startExit, 850);
  } else {
    startExit();
  }
})();
