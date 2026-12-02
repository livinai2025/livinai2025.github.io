/* Import a developer's own 3D model into the Compound Editor.
   Any common format in (GLB, glTF, FBX, OBJ + MTL, DAE from SketchUp, 3DS, or a ZIP with the model
   and its textures), one small GLB out: real metres, standing on the ground, centred, its front
   facing +z, textures shrunk until the file is under 9.5 MB. All of this runs in the browser; the
   server only stores the finished file. openImporter(opts) resolves to the saved model or null. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { TDSLoader } from 'three/addons/loaders/TDSLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const TARGET_BYTES = 9.5 * 1024 * 1024;
const FORMATS = ['glb', 'gltf', 'fbx', 'dae', 'obj', '3ds'];
const UNITS = [['auto', 'Find out'], ['m', 'Metres'], ['cm', 'Centimetres'], ['mm', 'Millimetres'], ['ft', 'Feet'], ['in', 'Inches']];
const UNIT_M = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ext = (name) => (name.split('.').pop() || '').toLowerCase();
const base = (url) => decodeURIComponent(String(url).split(/[?#]/)[0].split(/[\\/]/).pop() || '').toLowerCase();
const r1 = (n) => Math.round(n * 10) / 10;
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('A helper could not load. Check your connection.')); document.head.appendChild(s); });

/** Files in, one main model file and every other file by name (for textures and .mtl/.bin). */
async function gather(files) {
  const byName = new Map();
  for (const f of files) {
    if (ext(f.name) === 'zip') {
      if (!window.JSZip) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
      const zip = await window.JSZip.loadAsync(f);
      for (const entry of Object.values(zip.files)) {
        if (entry.dir || /(^|\/)(__MACOSX|\.)/.test(entry.name)) continue;
        byName.set(base(entry.name), new File([await entry.async('blob')], base(entry.name)));
      }
    } else byName.set(base(f.name), f);
  }
  let main = null;
  for (const e of FORMATS) { main = [...byName.values()].find((f) => ext(f.name) === e); if (main) break; }
  if (!main) throw new Error('No 3D model found. Use GLB, glTF, FBX, OBJ, DAE or 3DS, or a ZIP with one of them.');
  return { main, byName };
}

/** Load the model with the right reader, finding its textures among the files given. */
async function loadModel({ main, byName }) {
  const urls = new Map([...byName].map(([n, f]) => [n, URL.createObjectURL(f)]));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (url.startsWith('blob:') || url.startsWith('data:') ? url : urls.get(base(url)) || url));
  const url = urls.get(base(main.name)), kind = ext(main.name);
  try {
    if (kind === 'glb' || kind === 'gltf') {
      const l = new GLTFLoader(manager);
      const draco = new DRACOLoader(); draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.169.0/examples/jsm/libs/draco/gltf/'); l.setDRACOLoader(draco); l.setMeshoptDecoder(MeshoptDecoder);
      return { root: (await l.loadAsync(url)).scene, kind };
    }
    if (kind === 'fbx') return { root: await new FBXLoader(manager).loadAsync(url), kind };
    if (kind === 'dae') return { root: (await new ColladaLoader(manager).loadAsync(url)).scene, kind };
    if (kind === '3ds') { const l = new TDSLoader(manager); l.setResourcePath(''); return { root: await l.loadAsync(url), kind }; }
    const obj = new OBJLoader(manager);
    const mtl = [...byName.values()].find((f) => ext(f.name) === 'mtl');
    if (mtl) { const mats = await new MTLLoader(manager).loadAsync(urls.get(base(mtl.name))); mats.preload(); obj.setMaterials(mats); }
    return { root: await obj.loadAsync(url), kind };
  } catch (e) {
    throw new Error(`That ${kind.toUpperCase()} file could not be read${e?.message ? ` (${e.message})` : ''}. Try exporting it as GLB or FBX.`);
  }
}

/**
 * The file's unit, guessed from its size: the unit that makes it the size of a real building or
 * villa (about 8 to 300 m across) wins. GLB and glTF are metres by definition unless that is absurd.
 */
function guessUnit(size, kind) {
  const big = Math.max(size.x, size.y, size.z);
  if ((kind === 'glb' || kind === 'gltf') && big >= 2 && big <= 2000) return 'm';
  let best = 'm', score = Infinity;
  for (const [u, f] of Object.entries(UNIT_M)) {
    const m = big * f;
    const s = Math.abs(Math.log(m / 45)) + (m < 6 || m > 400 ? 3 : 0) + (u === 'm' ? 0 : 0.15);
    if (s < score) { score = s; best = u; }
  }
  return best;
}

export function openImporter({ api, compoundId, token, title = 'Add your 3D model', name = '', fitDefault = false }) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'imp';
    box.innerHTML = `<div class="imp-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <button class="imp-x" type="button" aria-label="Close">×</button>
      <h2>${esc(title)}</h2>
      <p class="imp-sub">GLB, glTF, FBX, OBJ, DAE or 3DS, or a ZIP with the model and its textures. From SketchUp, export DAE or FBX. From Revit, 3ds Max or Archicad, export FBX.</p>
      <div class="imp-body">
        <div class="imp-view"><label class="imp-drop"><input type="file" multiple hidden accept=".glb,.gltf,.fbx,.obj,.mtl,.dae,.3ds,.zip,.bin,.png,.jpg,.jpeg,.tga,.bmp,.webp"><b>Drop your 3D model here</b><span>or click to choose files</span></label><canvas hidden></canvas><div class="imp-busy" hidden><div class="spin"></div><b></b></div></div>
        <div class="imp-side" hidden>
          <label class="f">Name<input data-i="name" maxlength="60" value="${esc(name)}"></label>
          <div class="imp-size"><b data-i="size"></b><small>Width × depth × height, in metres</small></div>
          <label class="f">The file's units<select data-i="unit">${UNITS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
          <div class="imp-row"><button class="btn sm" type="button" data-i="up">Stand it up</button><button class="btn sm" type="button" data-i="turn">Turn front ↻</button></div>
          <p class="keys">Lying on its side? Press "Stand it up". The gold arrow is the front: the lobby side of a building, the street side of a villa.</p>
          <label class="check"><input type="checkbox" data-i="fit" ${fitDefault ? 'checked' : ''}>Stretch it to the footprint I drew</label>
          <p class="keys" data-i="stats"></p>
          <div class="imp-row"><button class="btn" type="button" data-i="other">Use another file</button><button class="btn primary" type="button" data-i="save">Save model</button></div>
        </div>
      </div></div>`;
    document.body.appendChild(box);
    const $ = (s) => box.querySelector(s), I = (k) => box.querySelector(`[data-i="${k}"]`);
    const canvas = box.querySelector('canvas'), view = box.querySelector('.imp-view');
    let renderer, scene, camera, controls, holder, model, arrow, raw = null, kindLoaded = '', unit = 'auto', upright = 0, front = 0, closed = false;

    const busy = (text) => { $('.imp-busy').hidden = !text; $('.imp-busy b').textContent = text || ''; };
    const close = (result) => {
      if (closed) return; closed = true;
      renderer?.setAnimationLoop(null); renderer?.dispose();
      box.remove(); resolve(result);
    };
    $('.imp-x').addEventListener('click', () => close(null));
    box.addEventListener('click', (e) => { if (e.target === box) close(null); });

    function setupView() {
      if (renderer) return;
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      scene = new THREE.Scene(); scene.background = new THREE.Color(0xeef0ea);
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.add(new THREE.HemisphereLight(0xffffff, 0xb9a98c, 0.7));
      const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(20, 40, 25); scene.add(sun);
      camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
      controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
      holder = new THREE.Group(); scene.add(holder);
      const resize = () => { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
      new ResizeObserver(resize).observe(view); resize();
      renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
    }

    /** Apply units, standing up and the front turn, then centre on the ground. */
    function arrange(frame = false) {
      if (!raw) return;
      holder.clear();
      model = new THREE.Group();
      const inner = raw.clone(true);
      model.add(inner);
      inner.rotation.set(upright, 0, 0);
      inner.updateMatrixWorld(true);
      const pre = new THREE.Box3().setFromObject(inner).getSize(new THREE.Vector3());
      const u = unit === 'auto' ? guessUnit(pre, kindLoaded) : unit;
      if (unit === 'auto') I('unit').value = 'auto';
      I('unit').options[0].textContent = `Find out (${UNITS.find((x) => x[0] === u)[1].toLowerCase()})`;
      inner.scale.setScalar(UNIT_M[u]);
      model.rotation.y = front;
      model.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(model), c = bb.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -bb.min.y, -c.z);
      holder.add(model);
      const size = bb.getSize(new THREE.Vector3());
      I('size').textContent = `${r1(size.x)} × ${r1(size.z)} × ${r1(size.y)} m`;
      // The front arrow, just outside the +z face.
      arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.2, size.z / 2 + 0.5), Math.max(2, size.z * 0.25), 0xc9a25a, 1.2, 0.8);
      holder.add(arrow);
      const grid = new THREE.GridHelper(Math.max(size.x, size.z) * 1.6, 20, 0xb8b0a0, 0xd8d2c6); holder.add(grid);
      let tris = 0; model.traverse((n) => { if (n.isMesh) tris += (n.geometry.index ? n.geometry.index.count : n.geometry.attributes.position.count) / 3; });
      I('stats').textContent = `${Math.round(tris).toLocaleString()} triangles.${tris > 600000 ? ' This is very detailed and may be slow on phones. A lighter export works best.' : ''}`;
      if (frame) {
        const r = Math.max(size.x, size.y, size.z);
        camera.position.set(r * 1.1, r * 0.8, r * 1.3); controls.target.set(0, size.y * 0.4, 0); camera.near = r / 200; camera.far = r * 50; camera.updateProjectionMatrix();
      }
      model.userData.size = size;
    }

    async function open(files) {
      busy('Reading your model…');
      try {
        const found = await gather(files);
        const { root, kind } = await loadModel(found);
        root.traverse((n) => { if (n.isLight || n.isCamera) n.visible = false; });
        raw = root; kindLoaded = kind; unit = 'auto'; front = 0;
        // Some tools save models lying down (z up); the preview shows it and "Stand it up" fixes it.
        upright = 0;
        if (!I('name').value) I('name').value = found.main.name.replace(/\.[^.]+$/, '').slice(0, 60);
        setupView();
        $('.imp-drop').hidden = true; canvas.hidden = false; $('.imp-side').hidden = false;
        arrange(true);
      } catch (e) { alert(e.message); }
      finally { busy(null); }
    }
    const input = box.querySelector('input[type=file]');
    input.addEventListener('change', () => { const f = [...input.files]; input.value = ''; if (f.length) open(f); });
    const drop = $('.imp-drop');
    ['dragenter', 'dragover'].forEach((ev) => view.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => view.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    view.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) open([...e.dataTransfer.files]); });
    I('unit').addEventListener('change', () => { unit = I('unit').value; arrange(true); });
    I('up').addEventListener('click', () => { upright = upright ? 0 : -Math.PI / 2; arrange(true); });
    I('turn').addEventListener('click', () => { front = (front + Math.PI / 2) % (Math.PI * 2); arrange(); });
    I('other').addEventListener('click', () => input.click());

    /**
     * Make the GLB small: merge repeated parts and vertices, simplify very detailed meshes, then
     * compress the geometry (meshopt, decoded by the 3D viewer). glTF-Transform runs in the browser.
     */
    let kit = null;
    async function compress(buffer, tris, ratio = 1) {
      kit ||= await Promise.all([
        import('https://cdn.jsdelivr.net/npm/@gltf-transform/core@4.1.1/+esm'),
        import('https://cdn.jsdelivr.net/npm/@gltf-transform/functions@4.1.1/+esm'),
        import('https://cdn.jsdelivr.net/npm/@gltf-transform/extensions@4.1.1/+esm'),
        import('https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/+esm'),
      ]);
      const [{ WebIO }, F, { ALL_EXTENSIONS }, { MeshoptEncoder, MeshoptSimplifier }] = kit;
      await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
      const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
      const doc = await io.readBinary(new Uint8Array(buffer));
      await doc.transform(F.dedup(), F.instance({ min: 2 }), F.weld(), F.prune());
      // Keep phones smooth: at most about 350k triangles.
      const keep = Math.min(1, 350000 / Math.max(1, tris)) * ratio;
      if (keep < 0.98) await doc.transform(F.simplify({ simplifier: MeshoptSimplifier, ratio: Math.max(0.05, keep), error: 0.002 }));
      await doc.transform(F.meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
      return io.writeBinary(doc);
    }

    /** Export as GLB, shrinking textures (and then detail) until it fits. JPEG where nothing is see-through. */
    async function exportGlb() {
      const out = new THREE.Group();
      const copy = model.clone(true);
      out.add(copy);
      copy.traverse((n) => {
        if (!n.isMesh) return;
        for (const m of [].concat(n.material)) {
          for (const k of ['map', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'aoMap']) {
            const t = m?.[k];
            if (t?.isTexture && !(k === 'map' && m.transparent)) t.userData.mimeType = 'image/jpeg';
          }
        }
      });
      const exporter = new GLTFExporter();
      let tris = 0; copy.traverse((n) => { if (n.isMesh) tris += (n.geometry.index ? n.geometry.index.count : n.geometry.attributes.position.count) / 3; });
      for (const [maxTextureSize, ratio] of [[2048, 1], [1024, 1], [1024, 0.6], [512, 0.5], [512, 0.3], [256, 0.2]]) {
        busy(`Shrinking your model… (${maxTextureSize} px pictures)`);
        const raw = await exporter.parseAsync(out, { binary: true, onlyVisible: true, maxTextureSize });
        const glb = await compress(raw, tris, ratio);
        if (glb.byteLength <= TARGET_BYTES) return { glb, maxTextureSize };
      }
      throw new Error('This model is too detailed to use as it is, even with small textures. Export a lighter version (fewer polygons) and try again.');
    }
    I('save').addEventListener('click', async () => {
      if (!model) return;
      I('save').disabled = true;
      try {
        busy('Shrinking your model…');
        const { glb } = await exportGlb();
        busy(`Uploading ${(glb.byteLength / 1048576).toFixed(1)} MB…`);
        const res = await fetch(`${api}/api/business/compounds/${compoundId}/models`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: glb });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data.message || 'The model could not be saved. Please try again.');
        const s = model.userData.size;
        close({ name: I('name').value.trim() || 'My model', url: data.url, bytes: data.bytes || glb.byteLength, size: { w: r1(s.x), d: r1(s.z), h: r1(s.y) }, front: 0, fit: I('fit').checked });
      } catch (e) { alert(e.message); I('save').disabled = false; }
      finally { busy(null); }
    });
  });
}
