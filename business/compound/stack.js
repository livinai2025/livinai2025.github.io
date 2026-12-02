/* A home with several floors, in 3D: each floor is its own built 3D plan (the Livinai builder
   makes one floor at a time). This loads every floor's model, hides the ceilings, lines the
   floors up over each other and stacks them like a dollhouse. Pick a floor to look inside it.

   openStack(host, { floors: [{ name, token }], api, onWalk(index), onStatus(text) })
     -> { setFloor(index | 'all'), dispose() } */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const SLAB = 0.3, GAP_ALL = 2.2;
const HIDE = /^(ceiling_|overhead_)/;

async function floorScene(api, token) {
  const res = await fetch(`${api}/api/walkthrough/public/${encodeURIComponent(token)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'A floor could not be opened.');
  return data;
}

export function openStack(host, { floors, api, onWalk = () => {}, onStatus = () => {} }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(new THREE.HemisphereLight(0xfff6e8, 0xb9a98c, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(14, 26, 10);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
  controls.minDistance = 4;
  controls.maxDistance = 120;

  // One group per floor: its model, moved so all floors share one centre.
  const groups = floors.map(() => new THREE.Group());
  groups.forEach((g) => scene.add(g));
  const heights = floors.map(() => 3.0);
  let focus = 'all', disposed = false, loaded = 0, tween = null;

  function layout() {
    let y = 0;
    groups.forEach((g, i) => {
      const above = focus !== 'all' && i > focus;
      g.visible = !above;
      g.position.y = y;
      y += heights[i] + SLAB + (focus === 'all' ? GAP_ALL : 0);
    });
  }
  function frame(animate = true) {
    const box = new THREE.Box3();
    groups.forEach((g, i) => { if (g.visible && g.children.length && (focus === 'all' || i === focus)) box.expandByObject(g); });
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    const r = Math.max(s.x, s.z, s.y) * (focus === 'all' ? 1.35 : 0.95) + 4;
    const target = focus === 'all' ? c : new THREE.Vector3(c.x, box.min.y + 0.8, c.z);
    const pos = target.clone().add(new THREE.Vector3(r * 0.75, r * (focus === 'all' ? 0.62 : 0.95), r * 0.85));
    if (!animate) { camera.position.copy(pos); controls.target.copy(target); return; }
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, k: 0 };
  }

  const loader = new GLTFLoader();
  onStatus(`Opening ${floors.length} floor${floors.length === 1 ? '' : 's'}…`);
  const ready = floors.map(async (f, i) => {
    if (!f.token) return;
    const data = await floorScene(api, f.token);
    let url = data.scene.modelUrl;
    if (location.protocol === 'https:') url = url.replace(/^http:/, 'https:');
    let gltf;
    try { gltf = await loader.loadAsync(`${url}${url.includes('?') ? '&' : '?'}part=base`); }
    catch { gltf = await loader.loadAsync(url); }
    if (disposed) return;
    const model = gltf.scene;
    model.traverse((n) => {
      if (HIDE.test(n.name || '')) n.visible = false;
      if (n.isMesh) { n.castShadow = false; n.receiveShadow = true; }
    });
    // Centre the floor on its own footprint, standing on y = 0.
    const box = new THREE.Box3();
    model.traverse((n) => { if (n.isMesh && n.visible && !HIDE.test(n.name || '')) box.expandByObject(n); });
    const c = box.getCenter(new THREE.Vector3());
    model.position.set(-c.x, -box.min.y, -c.z);
    heights[i] = Math.min(4.5, Math.max(2.4, box.max.y - box.min.y));
    groups[i].add(model);
    groups[i].userData.floor = i;
    loaded += 1;
    onStatus(loaded < floors.filter((x) => x.token).length ? `Opened ${loaded} of ${floors.length} floors…` : '');
    layout(); frame(loaded === 1 ? false : true);
  });
  Promise.allSettled(ready).then((all) => {
    const failed = all.filter((r) => r.status === 'rejected');
    if (failed.length === all.length) onStatus(failed[0]?.reason?.message || 'These floors could not be opened.');
    else if (failed.length) onStatus(`${failed.length} floor${failed.length === 1 ? '' : 's'} could not be opened.`);
  });

  // Click a floor to look inside it; double-click walks it.
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  let down = null;
  const pick = (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(groups.filter((g) => g.visible), true).find((h) => h.object.visible);
    let o = hit?.object; while (o && o.userData.floor == null) o = o.parent;
    return o ? o.userData.floor : null;
  };
  renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    const i = pick(e); if (i == null) return;
    if (focus === i) onWalk(i); else api_.setFloor(i);
  });

  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize();
  camera.position.set(20, 18, 22);
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta());
    if (tween) {
      tween.k = Math.min(1, tween.k + dt / 1.1);
      const e = ease(tween.k);
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      controls.target.lerpVectors(tween.t0, tween.t1, e);
      if (tween.k >= 1) tween = null;
    }
    controls.update();
    renderer.render(scene, camera);
  });

  const api_ = {
    setFloor(i) { focus = i === 'all' ? 'all' : Number(i); layout(); frame(); },
    dispose() {
      disposed = true; ro.disconnect(); renderer.setAnimationLoop(null); controls.dispose();
      scene.traverse((n) => { n.geometry?.dispose?.(); [].concat(n.material || []).forEach((m) => { Object.values(m).forEach((v) => v?.isTexture && v.dispose()); m.dispose?.(); }); });
      pmrem.dispose(); renderer.dispose(); renderer.domElement.remove();
    },
  };
  return api_;
}
