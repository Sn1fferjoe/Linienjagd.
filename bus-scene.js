import * as THREE from './three.module.min.js';

function makeStudioEnvironment(renderer) {
  // Procedural floating-point equirectangular studio HDR map. No remote HDRI or asset request.
  const width = 512, height = 256;
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      let r = .035 + (1 - v) * .065;
      let g = .04 + (1 - v) * .07;
      let b = .05 + (1 - v) * .085;
      const keyPanel = u > .12 && u < .31 && v > .10 && v < .20;
      const fillPanel = u > .47 && u < .56 && v > .05 && v < .33;
      const rimPanel = u > .72 && u < .91 && v > .19 && v < .28;
      const floorStrip = v > .77 && v < .82 && (u < .24 || (u > .58 && u < .82));
      const yellowPanel = u > .35 && u < .43 && v > .15 && v < .29;
      if (keyPanel) { r += 5.2; g += 5.4; b += 5.8; }
      if (fillPanel) { r += 2.1; g += 2.3; b += 2.5; }
      if (rimPanel) { r += 3.4; g += 3.7; b += 4.1; }
      if (floorStrip) { r += 1.1; g += 1.15; b += 1.2; }
      if (yellowPanel) { r += 4.3; g += 3.25; b += .24; }
      const i = (y * width + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 1;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(texture).texture;
  texture.dispose();
  pmrem.dispose();
  return env;
}

export async function initBusScene({ canvas, stage, title }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
  renderer.setSize(canvas.clientWidth || stage.clientWidth, canvas.clientHeight || stage.clientHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.environment = makeStudioEnvironment(renderer);
  const camera = new THREE.PerspectiveCamera(34, 1, .1, 100);
  camera.position.set(10.5, 5.6, 10.5);
  camera.lookAt(.05, 1.15, 0);
  scene.add(new THREE.HemisphereLight(0xf0f3f7, 0x171819, 1.7));
  const key = new THREE.DirectionalLight(0xffffff, 3.0); key.position.set(-3, 9, 8); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffd400, 2.1); rim.position.set(4, 4, -7); scene.add(rim);
  const front = new THREE.PointLight(0xffffff, 18, 18); front.position.set(8, 4, 6); scene.add(front);

  const bus = new THREE.Group(); scene.add(bus);
  const parts = [];
  const yellow = new THREE.MeshPhysicalMaterial({ color: 0xffd400, metalness: .58, roughness: .25, clearcoat: .78, clearcoatRoughness: .19, envMapIntensity: 1.7 });
  const yellowDark = new THREE.MeshPhysicalMaterial({ color: 0xb99200, metalness: .72, roughness: .33, envMapIntensity: 1.3 });
  const black = new THREE.MeshPhysicalMaterial({ color: 0x080a0b, metalness: .63, roughness: .27, envMapIntensity: 1.4 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1d2b34, metalness: .35, roughness: .12, transmission: .12, transparent: true, opacity: .96, envMapIntensity: 2.2, clearcoat: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x090a0b, roughness: .82, metalness: .06 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0x92999f, metalness: .9, roughness: .23 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff4c1, emissive: 0xffd75c, emissiveIntensity: 1.8, metalness: .2, roughness: .2 });

  const add = (geometry, material, position, rotation = [0, 0, 0], explode = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position); mesh.rotation.set(...rotation); mesh.castShadow = true; mesh.receiveShadow = true;
    bus.add(mesh); parts.push({ mesh, base: mesh.position.clone(), baseRotation: mesh.rotation.clone(), explode: new THREE.Vector3(...explode) });
    return mesh;
  };
  const box = (material, size, pos, rot, explode) => add(new THREE.BoxGeometry(...size), material, pos, rot, explode);
  const cyl = (material, radius, depth, pos, rot, explode) => add(new THREE.CylinderGeometry(radius, radius, depth, 24), material, pos, rot, explode);

  // Low-floor city bus body, doors, glazing and front cap.
  box(black, [8.15, .43, 2.52], [0, .48, 0], [0, 0, 0], [0, -.7, 0]);
  box(yellow, [7.86, 2.12, 2.42], [0, 1.57, 0], [0, 0, 0], [0, 0, 0]);
  box(yellowDark, [7.5, .13, 2.3], [0, 2.72, 0], [0, 0, 0], [0, .65, 0]);
  box(black, [7.28, .11, 2.34], [0, 2.84, 0], [0, 0, 0], [0, .85, 0]);
  // Large continuous side window band on both sides.
  box(glass, [6.86, .88, .035], [-.05, 2.15, 1.226], [0, 0, 0], [-.2, 0, .75]);
  box(glass, [6.86, .88, .035], [-.05, 2.15, -1.226], [0, 0, 0], [-.2, 0, -.75]);
  // Window dividers.
  for (let x = -3.05; x <= 2.65; x += .83) {
    box(black, [.045, .9, .065], [x, 2.15, 1.247], [0, 0, 0], [0, 0, .18]);
    box(black, [.045, .9, .065], [x, 2.15, -1.247], [0, 0, 0], [0, 0, -.18]);
  }
  // Front windshield and front face point towards +X.
  box(glass, [.045, 1.42, 2.08], [3.94, 2.03, 0], [0, 0, 0], [.55, .1, 0]);
  box(yellow, [.12, .7, 2.42], [3.96, .94, 0], [0, 0, 0], [.45, -.1, 0]);
  box(black, [.18, .23, 2.48], [4.03, .48, 0], [0, 0, 0], [.55, -.3, 0]);
  // Rear window and destination sign.
  box(glass, [.05, 1.15, 1.95], [-3.96, 2.04, 0], [0, 0, 0], [-.7, .12, 0]);
  box(black, [.12, .31, 1.5], [3.97, 2.88, 0], [0, 0, 0], [.55, .4, 0]);
  const signCanvas = document.createElement('canvas');
  signCanvas.width = 512; signCanvas.height = 128;
  const signContext = signCanvas.getContext('2d');
  signContext.fillStyle = '#050607'; signContext.fillRect(0, 0, 512, 128);
  signContext.fillStyle = '#ffd400'; signContext.font = '900 70px Arial, sans-serif';
  signContext.textBaseline = 'middle'; signContext.fillText('12  CITY LINE', 18, 66);
  const signTexture = new THREE.CanvasTexture(signCanvas);
  signTexture.colorSpace = THREE.SRGBColorSpace; signTexture.needsUpdate = true;
  const signMaterial = new THREE.MeshBasicMaterial({ map: signTexture, toneMapped: false });
  add(new THREE.PlaneGeometry(1.34, .24), signMaterial, [4.045, 2.88, 0], [0, Math.PI / 2, 0], [.75, .55, 0]);
  // Side passenger doors, door glass and yellow grab/edge strips.
  for (const z of [-1.252, 1.252]) {
    box(black, [1.05, 1.78, .055], [.92, 1.56, z], [0, 0, 0], [0, -.45, z > 0 ? .75 : -.75]);
    box(glass, [.42, 1.15, .025], [.66, 2.02, z * 1.025], [0, 0, 0], [0, -.4, z > 0 ? .8 : -.8]);
    box(glass, [.42, 1.15, .025], [1.17, 2.02, z * 1.025], [0, 0, 0], [0, -.4, z > 0 ? .8 : -.8]);
    box(yellowDark, [.035, 1.75, .07], [.92, 1.56, z * 1.02], [0, 0, 0], [0, .15, 0]);
  }
  // Refined yellow LED signature: thin emissive strips, not oversized neon tubes.
  const neon = new THREE.MeshStandardMaterial({
    color: 0xffd400, emissive: 0xffd400, emissiveIntensity: 2.4,
    metalness: .22, roughness: .24, toneMapped: false
  });
  // Lower side trim and controlled underbody light lines on both sides.
  box(black, [7.7, .075, 2.47], [0, .84, 0], [0, 0, 0], [0, -.3, 0]);
  box(neon, [6.65, .018, .026], [-.08, .93, 1.255], [0, 0, 0], [-.24, -.16, .48]);
  box(neon, [6.65, .018, .026], [-.08, .93, -1.255], [0, 0, 0], [-.24, -.16, -.48]);
  // A slim daytime-running-light bar across the front bumper.
  box(neon, [.022, .022, 1.58], [4.125, .68, 0], [0, 0, 0], [.58, -.16, 0]);
  for (const z of [-.94, .94]) {
    box(lamp, [.06, .22, .42], [4.05, .95, z], [0, 0, 0], [.6, -.05, z > 0 ? .3 : -.3]);
    box(yellowDark, [.065, .1, .28], [4.055, .69, z], [0, 0, 0], [.75, -.15, 0]);
  }
  // Wheels and hubs, with separate pieces so the scroll breakup has real parts.
  for (const x of [-2.62, 2.55]) for (const z of [-1.29, 1.29]) {
    cyl(rubber, .49, .23, [x, .52, z], [Math.PI / 2, 0, 0], [x < 0 ? -.45 : .45, -.25, z > 0 ? .75 : -.75]);
    cyl(alloy, .265, .245, [x, .52, z + (z > 0 ? .13 : -.13)], [Math.PI / 2, 0, 0], [x < 0 ? -.55 : .55, -.25, z > 0 ? .85 : -.85]);
    cyl(black, .075, .25, [x, .52, z + (z > 0 ? .14 : -.14)], [Math.PI / 2, 0, 0], [x < 0 ? -.6 : .6, -.25, z > 0 ? .9 : -.9]);
  }

  // Camera framing and device-specific bus size.
  const mobile = window.matchMedia('(max-width: 680px)').matches;
  camera.position.set(mobile ? 10.8 : 10.5, mobile ? 5.7 : 5.6, mobile ? 12.8 : 10.5);
  camera.fov = mobile ? 39 : 34;
  camera.updateProjectionMatrix();
  bus.rotation.y = mobile ? -.14 : -.28;
  bus.scale.setScalar(mobile ? .76 : 1);

  const resize = () => {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  };
  let visible = true;
  let lastScrollProgress = -1;
  function render() {
    if (!visible) return;
    renderer.render(scene, camera);
  }
  function updateScroll() {
    if (!visible) return;
    const rect = stage.getBoundingClientRect();
    const progress = Math.min(1, Math.max(0, -rect.top / Math.max(220, stage.clientHeight * .34)));
    if (Math.abs(progress - lastScrollProgress) < .008) return;
    lastScrollProgress = progress;
    for (const part of parts) {
      const p = progress * progress;
      part.mesh.position.copy(part.base).addScaledVector(part.explode, p);
      part.mesh.rotation.set(
        part.baseRotation.x + part.explode.x * .055 * p,
        part.baseRotation.y + part.explode.y * .055 * p,
        part.baseRotation.z + part.explode.z * .055 * p
      );
    }
    // The headline drifts more slowly than the vehicle: parallax without a frame loop.
    if (title) title.style.transform = `translate3d(0, ${progress * 18}px, 0)`;
    render();
  }
  const observer = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    if (visible) { resize(); updateScroll(); }
  }, { threshold: .02 });
  observer.observe(stage);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(stage);
  window.addEventListener('scroll', updateScroll, { passive: true });
  render();
  stage.classList.add('has-3d');
}
