/* Delayed, viewport-gated Three.js loader. Planner remains usable without WebGL. */
(() => {
  'use strict';
  const canvas = document.getElementById('bus3d');
  const stage = document.getElementById('busStage');
  if (!canvas || !stage) return;

  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const weak = (navigator.hardwareConcurrency && navigator.hardwareConcurrency < 6) ||
    (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType);
  if (reduced || weak) return;

  let loaded = false;
  const start = () => {
    if (loaded || document.visibilityState !== 'visible') return;
    loaded = true;
    const idle = window.requestIdleCallback || (callback => setTimeout(callback, 350));
    idle(async () => {
      try {
        const scene = await import('./bus-scene.js');
        await scene.initBusScene({ canvas, stage, title: document.getElementById('heroTitle') });
      } catch (error) {
        canvas.hidden = true;
        console.info('3D-Bus deaktiviert; statische Darstellung bleibt sichtbar.', error);
      }
    }, { timeout: 1800 });
  };

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio > .35)) {
        observer.disconnect();
        setTimeout(start, 1100);
      }
    }, { threshold: [.35, .6] });
    observer.observe(stage);
  } else {
    setTimeout(start, 1600);
  }
})();
