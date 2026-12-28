(async () => {
  const $ = s => document.querySelector(s);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stage = $('.stage'), canvas = $('#bus3d'), shout = $('.shout'), cta = $('.lead .button');
  let mx = 0, my = 0;
  const count = $('#metricLines');
  new MutationObserver(() => $('.metric-grid').classList.toggle('on', count.textContent !== '--')).observe(count, { childList: true });

  if (!calm && matchMedia('(pointer: fine)').matches) addEventListener('pointermove', e => {
    mx = e.clientX / innerWidth - .5; my = e.clientY / innerHeight - .5;
    const hit = e.target.closest?.('.button,.upload-button');
    document.querySelectorAll('.button,.upload-button').forEach(b => {
      const r = b.getBoundingClientRect();
      const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
      const near = !b.disabled && (b === hit || (b === cta && Math.hypot(dx, dy) < 160));
      b.style.setProperty('--tx', near ? dx * .12 + 'px' : '0px');
      b.style.setProperty('--ty', near ? dy * .2 + 'px' : '0px');
      b.style.setProperty('--mx', e.clientX - r.left + 'px');
      b.style.setProperty('--my', e.clientY - r.top + 'px');
    });
  });

  const progress = () => calm ? 0 : Math.min(1, Math.max(0, scrollY / (stage.offsetHeight - innerHeight || 1)));
  const headline = () => shout.style.transform = `translate3d(${-mx * 24}px,${progress() * 22}svh,0)`;
  addEventListener('scroll', headline, { passive: true }); addEventListener('pointermove', headline);

  try {
    const T = await import('./three.module.min.js');
    const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, .1, 200), bus = new T.Group();
    scene.add(bus);

    // HDR studio: softboxes far brighter than white, baked into an environment map
    const studio = new T.Scene(); studio.background = new T.Color(0x0a0a0a);
    const softbox = (w, h, pos, color, power) => {
      const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide }));
      m.position.set(...pos); m.lookAt(0, 0, 0); studio.add(m);
    };
    softbox(12, 3, [0, 9, 3], 0xffffff, 7); softbox(2, 10, [-9, 2, 4], 0xffffff, 4);
    softbox(1, 9, [9, 1, 2], 0xffd400, 5); softbox(14, 1, [0, 1, 10], 0xffffff, 2); softbox(8, 4, [3, 3, -10], 0xffffff, 1.5);
    scene.environment = new T.PMREMGenerator(renderer).fromScene(studio, .02).texture;

    const mat = (color, metalness, roughness) => new T.MeshStandardMaterial({ color, metalness, roughness });
    const steel = mat(0xdddddd, 1, .2), glass = mat(0x080808, .9, .05), yellow = mat(0xffd400, .75, .28), rubber = mat(0x111111, .1, .75);
    const lamp = new T.MeshBasicMaterial({ color: 0xffffff });
    const slab = (w, h, d, r, m) => {
      const s = new T.Shape(), x = -w / 2, y = -h / 2;
      s.moveTo(x + r, y); s.lineTo(-x - r, y); s.quadraticCurveTo(-x, y, -x, y + r); s.lineTo(-x, -y - r);
      s.quadraticCurveTo(-x, -y, -x - r, -y); s.lineTo(x + r, -y); s.quadraticCurveTo(x, -y, x, -y - r);
      s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
      const g = new T.ExtrudeGeometry(s, { depth: d - .06, bevelThickness: .03, bevelSize: .02, bevelSegments: 3 });
      g.center(); return new T.Mesh(g, m);
    };
    const parts = [];
    const add = (o, at, away) => { o.position.set(...at); bus.add(o); parts.push([o, new T.Vector3(...at), new T.Vector3(...away)]); };
    add(slab(2.2, .24, 1.4, .1, steel), [-.6, 1.34, 0], [0, 2, 0]);
    add(slab(6, .2, 2.2, .09, steel), [0, 1.12, 0], [0, 1.25, 0]);
    add(slab(5.8, .8, 2.08, .12, glass), [0, .62, 0], [0, .55, 0]);
    for (let i = -2; i <= 2; i++) add(slab(.09, .82, 2.14, .03, steel), [i * 1.18, .62, 0], [i * .4, .55, 0]);
    add(slab(6.04, .14, 2.24, .03, yellow), [0, .14, 0], [0, .12, 0]);
    add(slab(6, .92, 2.2, .22, steel), [0, -.39, 0], [0, -.4, 0]);
    add(slab(5.6, .18, 1.9, .05, rubber), [0, -.92, 0], [0, -1.15, 0]);
    add(slab(.1, 1.2, 1.96, .04, glass), [3.02, .34, 0], [1.6, .2, 0]);
    add(slab(.1, .24, 1.3, .04, yellow), [3.04, 1.02, 0], [1.9, 1.1, 0]);
    for (const z of [-.75, .75]) add(slab(.1, .16, .34, .05, lamp), [3.05, -.5, z], [2, -.4, z]);
    for (const x of [-1.9, 1.95]) for (const s of [-1, 1]) {
      const wheel = new T.Group();
      const tyre = new T.Mesh(new T.CylinderGeometry(.48, .48, .32, 40), rubber);
      const hub = new T.Mesh(new T.CylinderGeometry(.27, .27, .36, 40), steel);
      tyre.rotation.x = hub.rotation.x = Math.PI / 2; wheel.add(tyre, hub);
      add(wheel, [x, -.95, s * 1.08], [x * .25, -.7, s * 1.5]);
    }

    let wide = true;
    const resize = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight; wide = w > 720;
      renderer.setSize(w, h, false); camera.aspect = w / h;
      camera.position.set(0, 2.2, Math.max(15, 15.5 / camera.aspect));
      camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
    };
    addEventListener('resize', resize); resize();
    let p = progress();
    renderer.setAnimationLoop(() => {
      if (scrollY > stage.offsetHeight) return;
      p += (progress() - p) * .1;
      const e = p * p * (3 - 2 * p);
      parts.forEach(([o, at, away]) => o.position.copy(at).addScaledVector(away, e));
      bus.position.set(wide ? 1.7 * (1 - e * .6) : .3, wide ? -.5 : -1, 0);
      bus.scale.setScalar(1 - e * .14);
      bus.rotation.set(my * .12, -.65 + e * .55 + mx * .3, 0);
      renderer.render(scene, camera);
    });
    document.documentElement.classList.add('has3d');
  } catch (err) { console.warn('3D nicht verfügbar', err); }
})();
