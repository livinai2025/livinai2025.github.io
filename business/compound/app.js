/* Livinai Compound Explorer: camera, picking, panels and street walking. */
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildWorld } from './world.js?v=31';
import * as S from './site.js?v=24';
import { makeUnits, makeVillas, unitBox, unitAt, colsOf, floorName, money, setCurrency, STATUS } from './data.js?v=24';
import { planSVG, totalArea } from './plan.js?v=23';
import { samplePlan, TOURS } from './sample-plans.js?v=2';
import { VILLA_FLOORS, VILLA_BOUNDS, VILLA_FACTS, villaTour } from './villa-plan.js?v=22';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** A home type's 3D walkthrough (Type A: the sample apartment). */
const tourUrlOf = (u) => `/3d/?demo=${TOURS[u.typeId] || 'apartment'}&embed=1`;
const TOUR_DATA = '/3d/demo/apartment.json?v=2';

// A developer's compound opens with ?id=…; without it this is the sample compound.
const qs = new URLSearchParams(location.search);
const COMPOUND_ID = (qs.get('id') || '').match(/^[a-f0-9]{24}$/i)?.[0] || null;
const SAMPLE_SCENE = COMPOUND_ID ? null : qs.get('scene');
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const API = (LOCAL && qs.get('api')) || 'https://ai-interior-design-g5oc.onrender.com';
const tourUrl = (token) => `/3d/?h=${encodeURIComponent(token)}&embed=1${LOCAL && qs.get('api') ? `&api=${encodeURIComponent(qs.get('api'))}` : ''}`;

/** A published compound, or the owner's own one while they are signed in on this site. */
async function loadCompound(id) {
  const headers = {};
  try { const t = localStorage.getItem('lvb_user'); if (t) headers.Authorization = `Bearer ${t}`; } catch { /* private mode */ }
  let res;
  try { res = await fetch(`${API}/api/business/compounds/public/${id}`, { headers }); }
  catch { throw new Error('We could not reach Livinai. Check your connection and reload.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.compound) throw new Error(data.message || 'This compound could not be opened.');
  return data.compound;
}

/**
 * Tell the developer's stats what buyers look at: a home opened (once per visit) or an enquiry
 * tapped. Fire and forget; the owner's own visits are not counted (the server knows them).
 */
const opened = new Set();
function track(type, home) {
  if (!COMPOUND_ID || !home) return;
  const k = JSON.stringify(home);
  if (type === 'open') { if (opened.has(k)) return; opened.add(k); }
  const headers = { 'Content-Type': 'application/json' };
  try { const t = localStorage.getItem('lvb_user'); if (t) headers.Authorization = `Bearer ${t}`; } catch { /* private mode */ }
  try { fetch(`${API}/api/business/compounds/public/${COMPOUND_ID}/event`, { method: 'POST', keepalive: true, headers, body: JSON.stringify({ type, home }) }).catch(() => {}); } catch { /* never mind */ }
}

const coarse = matchMedia('(pointer: coarse)').matches;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const small = Math.min(innerWidth, innerHeight) < 760;
const Q = coarse && small
  ? { shadow: 2048, groundPPM: 5, maskPPM: 3, trees: 0.7, anisotropy: 4, dpr: Math.min(devicePixelRatio, 1.6), samples: 2 }
  : { shadow: 4096, groundPPM: 8, maskPPM: 4, trees: 1, anisotropy: 8, dpr: Math.min(devicePixelRatio, 2), samples: 4 };

const loader = $('#loader');
const setProgress = (text, p) => { $('#loaderText').textContent = text; $('#loaderBar').style.transform = `scaleX(${p})`; };

function fail(title, text) {
  if (!loader.isConnected) $('#explorer').appendChild(loader);
  loader.classList.remove('off');
  loader.innerHTML = `<div class="ld-box"><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="${esc(location.href)}">Reload</a>${COMPOUND_ID ? '' : ' <a href="?view=film">Photo tour</a>'}</p></div>`;
}

async function main() {
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) return fail('3D is not available here', 'Open this page in an up-to-date Chrome, Safari, Edge or Firefox.');

  const host = $('#stage');
  // A logarithmic depth buffer keeps surfaces centimetres apart (trims, frames, road paint) from
  // flickering at any distance, at eye level as well as from the air.
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Q.dpr);
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail('The 3D view stopped', 'Your device ran short of graphics memory. Reload the page to continue.'); });

  let C = null;
  if (COMPOUND_ID) {
    $('#loader h1').textContent = 'Opening the compound';
    $('#loader p').textContent = 'Built in 3D';
    try { C = await loadCompound(COMPOUND_ID); }
    catch (e) { return fail('This compound is not available', e.message); }
    S.applySite(C.layout || {}, C);
    setCurrency(C.currency || 'USD');
    // The developer's own 3D models, and which villas use one (through their villa type).
    S.setModels(C.models);
    const vtypes = new Map((C.villaTypes || []).map((t) => [t.id, t]));
    const vrec = new Map((C.villas || []).map((v) => [v.id, v]));
    for (const v of S.VILLAS) {
      const t = vtypes.get(vrec.get(v.id)?.type) || vtypes.get(v.rowType) || C.villaTypes?.[0];
      if (t?.model) v.modelId = t.model;
    }
    document.title = `${C.name} · Compound Explorer`;
    $('#loader h1').textContent = C.name;
    $('#loader p').textContent = [C.city, 'built in 3D'].filter(Boolean).join(' · ');
  }
  const tourPromise = C ? Promise.resolve(null) : fetch(TOUR_DATA).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let world;
  try {
    world = await buildWorld(renderer, { ...Q, sample: !C }, setProgress);
  } catch (e) {
    console.error(e);
    return fail('The compound could not be built', 'Please reload the page. If it keeps happening, try another browser.');
  }
  const tour = await tourPromise;
  const planArea = tour ? Math.round(totalArea(tour)) : 83;
  makeUnits(world.buildings, planArea, C);
  makeVillas(world.villas, VILLA_FACTS, C);
  const SAMPLE = !C;
  // Each home type's built walkthrough: its floor plan is drawn from it, so plan and 3D match.
  const typeTours = {};
  if (SAMPLE) for (const [id, slug] of Object.entries(TOURS)) if (id !== 'A') fetch(`/3d/demo/${slug}.json?v=2`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) typeTours[id] = j; }).catch(() => {});
  /** The plan of a sample home: its type's walkthrough (a ground floor home's balcony is its garden terrace). */
  const typePlan = (u) => {
    const j = typeTours[u.typeId];
    if (!j) return samplePlan(u);
    return u.floor === 0 ? { ...j, roomNames: j.roomNames.map((n) => (n === 'Balcony' ? 'Garden terrace' : n)) } : j;
  };
  const side = (r) => {
    // Which side of its street the row sits on, after the row's own turn.
    const [x, z] = S.rotXZ(0, r.face === 'N' ? 1 : -1, 0, 0, ((r.rot || 0) * Math.PI) / 180);
    return Math.abs(z) >= Math.abs(x) ? (z > 0 ? 'south' : 'north') : (x > 0 ? 'east' : 'west');
  };
  const facts = (list) => list.filter(([, v]) => v != null && v !== '').map(([k, v, wide]) => `<div${wide ? ' class="wide"' : ''}><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  const m2 = (n) => (n == null ? null : `${Math.round(n)} m²`);
  const priceOf = (u) => (u.status === 'sold' ? 'Sold' : money(u.price));
  const planImg = (plan, alt) => (plan?.image ? `<img class="plan-img" src="${esc(plan.image)}" alt="${esc(alt)}" loading="lazy">` : '');

  /* ── Building photos (sample compound) ─────────────────────────────────
   * AI photos of each kind of building, made once offline (tools/tour-styles/
   * capture-buildings.mjs in the app repo) and listed in photos/photos.json.
   * One photo at a time, with arrows, a "1 / 2" count and swipe. */
  let PHOTOS = null;
  const photoAt = {};
  const PHOTO_LABEL = { day: 'Day', evening: 'Evening' };
  const kindOf = (b) => (b.tower ? 'tower' : 'apartments');
  const photosOf = (kind) => Object.entries(PHOTOS?.kinds?.[kind]?.photos || {})
    .map(([time, file]) => ({ src: `photos/${file}`, label: PHOTO_LABEL[time] || time, what: PHOTOS.kinds[kind].label }));
  const ARROW = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  function photoBlock(kind, big = false) {
    const list = photosOf(kind);
    if (!list.length) return '';
    const i = Math.min(photoAt[kind] || 0, list.length - 1), p = list[i];
    const many = list.length > 1;
    return `<div class="photos${big ? ' big' : ''}" data-kind="${kind}" role="group" aria-roledescription="carousel" aria-label="Photos of the ${esc(p.what.toLowerCase())}">
      <button class="ph-img" type="button"${big ? ' tabindex="-1"' : ' data-act="photo" aria-label="Open the photo larger"'}><img src="${esc(p.src)}" alt="${esc(`${p.what}, ${p.label.toLowerCase()}`)}" draggable="false"></button>
      ${many ? `<button class="ph-nav prev" type="button" data-step="-1" aria-label="Previous photo">${ARROW('m15 18-6-6 6-6')}</button>
      <button class="ph-nav next" type="button" data-step="1" aria-label="Next photo">${ARROW('m9 18 6-6-6-6')}</button>
      <span class="ph-count" aria-live="polite">${i + 1} / ${list.length}</span>` : ''}
      <span class="ph-tag">${esc(p.label)}</span>
    </div>`;
  }
  function bindPhotos(root) {
    root.querySelectorAll('.photos').forEach((el) => {
      const kind = el.dataset.kind, list = photosOf(kind), img = el.querySelector('img');
      list.forEach((p) => { new Image().src = p.src; });
      const show = (i) => {
        photoAt[kind] = i;
        const p = list[i];
        img.src = p.src;
        img.alt = `${p.what}, ${p.label.toLowerCase()}`;
        el.querySelector('.ph-tag').textContent = p.label;
        const count = el.querySelector('.ph-count');
        if (count) count.textContent = `${i + 1} / ${list.length}`;
      };
      el._show = show;
      const step = (d) => {
        if (list.length < 2) return;
        const i = ((photoAt[kind] || 0) + d + list.length) % list.length;
        show(i);
        // The big view and the panel stay on the same photo.
        document.querySelectorAll(`.photos[data-kind="${kind}"]`).forEach((o) => { if (o !== el) o._show?.(i); });
      };
      el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => step(Number(b.dataset.step))));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(e.key === 'ArrowLeft' ? -1 : 1); }
      });
      // Swipe on phones; a swipe is not a tap.
      const pic = el.querySelector('.ph-img');
      let x0 = null, swiped = false;
      pic.addEventListener('pointerdown', (e) => { x0 = e.clientX; swiped = false; });
      pic.addEventListener('pointerup', (e) => {
        if (x0 == null) return;
        const dx = e.clientX - x0;
        x0 = null;
        if (Math.abs(dx) > 40) { swiped = true; step(dx < 0 ? 1 : -1); }
      });
      pic.addEventListener('click', (e) => {
        if (swiped) { e.preventDefault(); swiped = false; return; }
        if (pic.dataset.act === 'photo') openPhotos(kind);
      });
    });
  }
  function openPhotos(kind) {
    const what = PHOTOS.kinds[kind].label;
    openSheet(`<div class="sheet-head"><b>${esc(what)}</b><span>AI impression · ${esc(S.COMPOUND.name)}</span></div><div class="sheet-photo">${photoBlock(kind, true)}</div>`, `Photos of the ${what.toLowerCase()}`);
    bindPhotos(sheetBody);
  }
  if (SAMPLE) fetch('photos/photos.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j) return;
    PHOTOS = j;
    // A panel already open gets its photos now.
    if (state.villa) renderVilla(villaById.get(state.villa));
    else if (state.building && !state.unit) renderBuilding(byId.get(state.building));
  }).catch(() => {});
  /** "Ask about this home": the developer's own email, phone or WhatsApp. */
  function enquiry(what) {
    const ct = C?.contact;
    if (!ct && SAMPLE) return `<div class="ask"><b>Ask about ${esc(what)}</b><small>In your compound, buyers reach your sales team from here by WhatsApp, phone or email, and you see every enquiry in your stats.</small><div class="ask-acts"><a class="btn" href="/business/#demo">Get this for your compound</a></div></div>`;
    if (!ct) return '';
    const msg = `Hello, I'm interested in ${what} at ${C.name}.`;
    const links = [];
    if (ct.whatsapp) links.push(`<a class="btn" href="https://wa.me/${esc(ct.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a>`);
    if (ct.phone) links.push(`<a class="btn" href="tel:${esc(ct.phone)}">Call</a>`);
    if (ct.email) links.push(`<a class="btn" href="mailto:${esc(ct.email)}?subject=${encodeURIComponent(`${what} at ${C.name}`)}&body=${encodeURIComponent(msg)}">Email</a>`);
    return `<div class="ask"><b>Ask about ${esc(what)}</b>${ct.name ? `<small>${esc(ct.name)}</small>` : ''}<div class="ask-acts">${links.join('')}</div></div>`;
  }
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const villaById = new Map(world.villas.map((v) => [v.id, v]));
  const rowVillas = (r) => world.villas.filter((v) => v.row === r);
  const scene = world.scene;

  /* ── camera, controls, post ─────────────────────────────────────────── */
  const camera = new THREE.PerspectiveCamera(42, host.clientWidth / host.clientHeight, 0.3, 6000);
  if (SAMPLE) camera.position.set(325, 310, 510);
  else camera.position.set(520, 420, 760);
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.screenSpacePanning = false;
  controls.minDistance = 18;
  controls.maxDistance = 560;
  controls.minPolarAngle = THREE.MathUtils.degToRad(4);
  controls.maxPolarAngle = THREE.MathUtils.degToRad(78);
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.5;
  controls.panSpeed = 1;
  controls.zoomSpeed = 1.2;
  // Left-drag moves over the map any way (handled below, in dragMove); Shift-drag or right-drag
  // turns and tilts. The wheel zooms towards the mouse, double-click flies
  // there, the compass tilts. Right-drag still slides the map. On touch: one finger moves, two pinch and turn.
  controls.mouseButtons = { LEFT: -1, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  // Where the compound is and how big: the sample's numbers, or the drawn wall.
  const WL = S.WALL, size = Math.max(WL.x1 - WL.x0, WL.z1 - WL.z0);
  const CENTER = S.CUSTOM ? new THREE.Vector3((WL.x0 + WL.x1) / 2, 0, (WL.z0 + WL.z1) / 2) : new THREE.Vector3(0, 0, -70);
  const SCALE = S.CUSTOM ? Math.max(0.45, size / 346) : 1;
  controls.maxDistance = 560 * Math.max(1, SCALE);
  controls.target.copy(CENTER);
  if (S.CUSTOM) camera.position.set(CENTER.x + 520 * SCALE, 420 * SCALE, CENTER.z + 760 * SCALE);
  // Keep the view over the compound; never under the ground.
  const BOUND = S.CUSTOM ? { x0: WL.x0 - 15, x1: WL.x1 + 15, z0: WL.z0 - 15, z1: WL.z1 + 60 } : { x0: -150, x1: 150, z0: -305, z1: 210 };
  function keepInside() {
    const t = controls.target;
    const cx = THREE.MathUtils.clamp(t.x, BOUND.x0, BOUND.x1), cz = THREE.MathUtils.clamp(t.z, BOUND.z0, BOUND.z1), cy = THREE.MathUtils.clamp(t.y, 0, 40);
    if (cx !== t.x || cz !== t.z || cy !== t.y) { camera.position.x += cx - t.x; camera.position.y += cy - t.y; camera.position.z += cz - t.z; t.set(cx, cy, cz); }
    if (camera.position.y < 4) camera.position.y = 4;
  }
  controls.addEventListener('change', keepInside);
  /*
   * Zooming in stops at the closest distance to the point being looked at. Past that, keep
   * moving: the wheel (or the + key) then flies forward towards the mouse, over the ground, so
   * you can travel from one end of the compound to the other without dragging.
   */
  const fwdRay = new THREE.Raycaster(), fwdNdc = new THREE.Vector2();
  function forwardTo(clientX, clientY, metres) {
    const r = renderer.domElement.getBoundingClientRect();
    fwdNdc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    fwdRay.setFromCamera(fwdNdc, camera);
    const dir = fwdRay.ray.direction.clone().setY(0);
    if (dir.lengthSq() < 1e-6) dir.subVectors(controls.target, camera.position).setY(0);
    dir.normalize().multiplyScalar(metres);
    camera.position.add(dir); controls.target.add(dir);
    keepInside();
  }
  // Touching the view during a camera flight hands control back at once (no waiting for it to land).
  const takeOver = () => {
    if (tween?.kind !== 'look' || mode !== 'aerial') return;
    tween = null;
    controls.enabled = true;
    controls.update();
  };
  host.addEventListener('pointerdown', (e) => { if (e.target === renderer.domElement) takeOver(); }, { capture: true });
  host.addEventListener('wheel', (e) => {
    if (e.target === renderer.domElement) takeOver();
    if (mode !== 'aerial' || tween || e.deltaY >= 0) return;
    const dist = camera.position.distanceTo(controls.target);
    if (dist > controls.minDistance * 1.03) return;
    e.preventDefault(); e.stopPropagation();
    stopAutoRotate();
    forwardTo(e.clientX, e.clientY, Math.min(12, Math.max(1.5, Math.abs(e.deltaY) * (e.deltaMode ? 3 : 0.06))));
  }, { capture: true, passive: false });

  const rt = new THREE.WebGLRenderTarget(host.clientWidth * Q.dpr, host.clientHeight * Q.dpr, { type: THREE.HalfFloatType, samples: Q.samples });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(Q.dpr);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(host.clientWidth / 2, host.clientHeight / 2), 0.1, 0.45, 2);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function applyTime(name) {
    const p = world.setTime(name);
    bloom.strength = p.bloom;
    bloom.threshold = p.night > 0.5 ? 0.9 : 1.6;
    bloom.enabled = p.bloom > 0.15;
    document.querySelectorAll('button[data-time]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.time === name)));
    document.body.dataset.time = name;
  }
  applyTime(SAMPLE_SCENE === 'apartment' ? 'night' : 'day');

  // On phones the open sheet covers the bottom of the screen; the 3D view slides up with it so what
  // you picked stays in sight above the sheet.
  let lift = 0, liftRaf = 0;
  function sheetLift() {
    const p = $('#panel');
    if (innerWidth > 860 || !p.classList.contains('open') || document.body.classList.contains('viewing')) return 0;
    return Math.max(0, (p.offsetHeight - 120) / 2);
  }
  function applyOffset() {
    const w = host.clientWidth, h = host.clientHeight;
    // On wide screens the side panel covers the right; centre the 3D view in the space left of it.
    const panelWidth = $('#panel').offsetWidth;
    const off = innerWidth > 860 && panelWidth ? (panelWidth + 24) / 2 : 0;
    if (off || lift) camera.setViewOffset(w, h, off, lift, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  function moveLift() {
    const from = lift, to = sheetLift();
    cancelAnimationFrame(liftRaf);
    if (Math.abs(to - from) < 1 || reducedMotion.matches) { lift = to; applyOffset(); return; }
    const t0 = performance.now(), ease = (x) => 1 - Math.pow(1 - x, 3);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 450);
      lift = from + (to - from) * ease(k); applyOffset();
      if (k < 1) liftRaf = requestAnimationFrame(step);
    };
    liftRaf = requestAnimationFrame(step);
  }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    camera.aspect = w / h;
    lift = sheetLift();
    applyOffset();
  }
  new ResizeObserver(resize).observe(host);
  new MutationObserver(moveLift).observe($('#panel'), { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(moveLift).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new ResizeObserver(moveLift).observe($('#panel'));
  resize();

  /* ── camera flights ─────────────────────────────────────────────────── */
  let tween = null;
  function flyTo(pos, target, dur = 1.5) {
    if (SAMPLE && reducedMotion.matches) {
      tween = null;
      camera.position.copy(pos);
      controls.target.copy(target);
      controls.enabled = mode === 'aerial';
      controls.update();
      return;
    }
    tween = { kind: 'look', p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), k: 0, dur };
    controls.enabled = false;
  }
  function flyToPose(pos, quat, dur, done) {
    if (SAMPLE && reducedMotion.matches) {
      tween = null;
      camera.position.copy(pos);
      camera.quaternion.copy(quat);
      done?.();
      return;
    }
    tween = { kind: 'pose', p0: camera.position.clone(), q0: camera.quaternion.clone(), p1: pos.clone(), q1: quat.clone(), k: 0, dur, done };
    controls.enabled = false;
  }
  function stepTween(dt) {
    if (!tween) return;
    tween.k = Math.min(1, tween.k + dt / tween.dur);
    const e = ease(tween.k);
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    if (tween.kind === 'look') {
      // Arc a little higher in the middle of long flights.
      const lift = Math.sin(e * Math.PI) * Math.min(60, tween.p0.distanceTo(tween.p1) * 0.15);
      camera.position.y += lift;
      controls.target.lerpVectors(tween.t0, tween.t1, e);
      camera.lookAt(controls.target);
    } else {
      camera.quaternion.slerpQuaternions(tween.q0, tween.q1, e);
    }
    if (tween.k >= 1) {
      const t = tween;
      tween = null;
      if (t.kind === 'look' && mode === 'aerial') controls.enabled = true;
      t.done?.();
    }
  }

  function viewBuilding(b, dur = 1.5) {
    // A three-quarter view of the lobby side.
    const { nx, nz } = S.entryPoint(b);
    const ang = Math.atan2(nx, nz) + 0.62;
    const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
    const dist = Math.max(b.H, b.w, b.d) * 1.45 + 34;
    const target = new THREE.Vector3(b.x, b.H * 0.4, b.z);
    const pos = target.clone().addScaledVector(dir, dist).setY(b.H * 0.4 + dist * 0.42);
    flyTo(pos, target, dur);
  }
  // Villas may sit in a turned row: views are worked out in the row's own frame, then turned.
  const turnVec = (v, x, z) => S.rotXZ(x, z, 0, 0, v.rot || 0);
  function viewVilla(v, dur = 1.4) {
    const [, nz] = S.sideNormal[v.face];
    const target = new THREE.Vector3(v.wx ?? v.x, 4, v.wz ?? v.z);
    const [ox, oz] = turnVec(v, 14, nz * 34);
    flyTo(target.clone().add(new THREE.Vector3(ox, 22, oz)), target, dur);
  }
  function viewRow(r, dur = 1.5) {
    const list = rowVillas(r);
    const x0 = Math.min(...list.map((v) => v.x)), x1 = Math.max(...list.map((v) => v.x));
    const [, nz] = S.sideNormal[list[0].face];
    const [tx, tz] = S.villaPoint(list[0], (x0 + x1) / 2, list[0].z);
    const target = new THREE.Vector3(tx, 2, tz);
    const span = x1 - x0 + 30;
    const [ox, oz] = turnVec(list[0], span * 0.15, nz * span * 0.7);
    flyTo(target.clone().add(new THREE.Vector3(ox, span * 0.5, oz)), target, dur);
  }
  function viewUnit(b, u) {
    const box = unitBox(b, u);
    const n = new THREE.Vector3(u.nx, 0, u.nz).normalize();
    const target = new THREE.Vector3(box.x, box.y, box.z);
    const pos = target.clone().addScaledVector(n, 34).add(new THREE.Vector3(n.z * 12, 9, -n.x * 12));
    pos.y = Math.max(pos.y, 6);
    flyTo(pos, target, 1.4);
  }
  // The whole compound: further back on tall (phone) screens so it still fits.
  const HOME_T = S.CUSTOM ? CENTER.clone() : new THREE.Vector3(0, 0, -80);
  // The opening bird view: close enough to read the buildings and gardens sharply.
  const homePos = () => new THREE.Vector3(200, 250, 240).multiplyScalar((camera.aspect < 1 ? 1.35 : 1) * SCALE).add(HOME_T);
  const homeView = () => flyTo(homePos(), HOME_T, 1.8);

  /* ── selection state and highlights ─────────────────────────────────── */
  let viewing = null; // looking out from a home ("See the view")
  const state = { building: null, floor: null, unit: null, row: null, villa: null, vfloor: 0, find: null };
  const villaBox = (v, f = null) => {
    const r = S.villaRect(v, -0.4, -1.8, S.VILLA_W + 0.4, S.VILLA_D + 0.4);
    const y0 = f == null ? 0 : S.VILLA_LEVELS[f] - 0.1, y1 = f == null ? v.H + 0.6 : S.VILLA_LEVELS[f] + (f === 2 ? 3.0 : 2.95);
    const [x, z] = S.villaPoint(v, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    return { x, y: (y0 + y1) / 2, z, a: v.rot || 0, sx: r.x1 - r.x0 + (f == null ? 0.4 : 1.2), sy: y1 - y0, sz: r.z1 - r.z0 + (f == null ? 0.4 : 1.2) };
  };
  function updateHighlights() {
    state.find = null;
    paintStatus();
    const v = state.villa && villaById.get(state.villa);
    if (v || state.row) {
      world.highlight('building', v ? villaBox(v) : null);
      world.highlight('floor', v ? villaBox(v, state.vfloor) : null);
      world.highlight('unit', null);
      pins.forEach((p, id) => p.classList.toggle('on', id === `row-${state.row}`));
      return;
    }
    const b = state.building && byId.get(state.building);
    world.highlight('building', b ? buildingBox(b, 1.4) : null);
    const fh = b?.floorH || S.FLOOR_H;
    world.highlight('floor', b && state.floor != null ? { x: b.x, y: state.floor * fh + fh / 2, z: b.z, a: b.a || 0, sx: b.w + 3.6, sy: fh - 0.1, sz: b.d + 3.6 } : null);
    const u = b && state.unit && b.units.find((x) => x.id === state.unit);
    world.highlight('unit', u ? unitBox(b, u) : null);
    pins.forEach((p, id) => p.classList.toggle('on', id === `b-${state.building}`));
  }
  function setHash() {
    const h = state.villa ? `#villa-${encodeURIComponent(state.villa)}` : state.row ? `#villas-${encodeURIComponent(state.row)}` : state.unit ? `#home-${encodeURIComponent(state.unit)}` : state.building ? `#building-${state.building}` : '';
    history.replaceState(null, '', h || location.pathname + location.search);
  }

  /* ── side panel ─────────────────────────────────────────────────────── */
  const panel = $('#panel'), body = $('#panelBody');
  // The home on screen, for the stats: { villa } or { building, floor, slot }.
  let shownHome = null;
  body.addEventListener('click', (e) => { if (e.target.closest('.ask-acts a')) track('ask', shownHome); });
  const allUnits = () => [...world.buildings.flatMap((b) => b.units), ...world.villas];
  const countAvail = (list) => list.filter((u) => u.status === 'available').length;
  const minPrice = (list) => { const p = list.filter((u) => u.status === 'available' && u.price != null).map((u) => u.price); return p.length ? Math.min(...p) : null; };
  const fromPrice = (list) => { const p = minPrice(list); return p == null ? '' : ` · from ${money(p)}`; };

  function renderHome() {
    const units = allUnits();
    body.innerHTML = `
      <header class="p-head">
        <span class="eyebrow">${esc([S.COMPOUND.tagline, S.COMPOUND.city].filter(Boolean).join(' · '))}</span>
        <h1>${esc(S.COMPOUND.name)}</h1>
        <p class="p-sub">Pick a building or a villa on the map, or from the lists.</p>
      </header>
      <div class="stats">
        <div><b>${world.buildings.length}</b><span>Buildings</span></div>
        <div><b>${world.villas.length}</b><span>Villas</span></div>
        <div><b>${countAvail(units)}</b><span>Available</span></div>
      </div>
      <button class="cta-walk" type="button" data-act="street">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="4" r="1.8"/><path d="m7 21 3-6 3 2v4M10 15l1-6 4 3h3M11 9l-3 2-1 3"/></svg>
        <span><b>Walk the streets</b><small>See the compound at eye level</small></span>
      </button>
      ${world.showHome ? '<a class="btn show-home" href="?scene=villa">Walk inside the show villa</a>' : ''}
      <button class="cta-find" type="button" data-act="find">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span><b>Find a home</b><small>By budget, view and size. Matches light up on the map.</small></span>
      </button>
      ${world.villas.length ? `<h2 class="p-h2 sec-h">Villas <small>${world.villas.length} villas${SAMPLE ? ' · 3 floors each' : ''}</small></h2>
      <ul class="blist">${S.VILLA_ROWS.filter((r) => rowVillas(r.id).length).map((r) => {
        const list = rowVillas(r.id), a = countAvail(list), pct = Math.round((a / list.length) * 100);
        return `<li><button type="button" data-row="${r.id}">
          <span class="bnum v">${r.id}</span>
          <span class="binfo"><b>${esc(r.street)} · ${side(r)} side</b><small>${list.length} villas${r.pool ? ' with pools' : ''}${a ? fromPrice(list) : ''}</small>
            <i class="meter"><i style="width:${pct}%"></i></i></span>
          <span class="bavail ${a ? '' : 'none'}">${a ? `${a} available` : 'Sold out'}</span>
        </button></li>`;
      }).join('')}</ul>` : ''}
      ${world.buildings.length ? `<h2 class="p-h2 sec-h">Apartment buildings <small>${world.buildings.reduce((n, b) => n + b.units.length, 0)} homes</small></h2>
      <ul class="blist">${world.buildings.map((b) => {
        const a = countAvail(b.units), pct = Math.round((a / (b.units.length || 1)) * 100);
        return `<li><button type="button" data-b="${b.id}">
          <span class="bnum">${b.id}</span>
          <span class="binfo"><b>${esc(b.label)}</b><small>${b.floors} floors · ${b.units.length} homes${a ? fromPrice(b.units) : ''}</small>
            <i class="meter"><i style="width:${pct}%"></i></i></span>
          <span class="bavail ${a ? '' : 'none'}">${a ? `${a} available` : 'Sold out'}</span>
        </button></li>`;
      }).join('')}</ul>` : ''}`;
    body.querySelectorAll('[data-b]').forEach((el) => {
      el.addEventListener('click', () => selectBuilding(Number(el.dataset.b)));
      el.addEventListener('mouseenter', () => hoverBuilding(Number(el.dataset.b)));
      el.addEventListener('mouseleave', () => hoverBuilding(null));
    });
    body.querySelectorAll('[data-row]').forEach((el) => {
      el.addEventListener('click', () => selectRow(el.dataset.row));
      el.addEventListener('mouseenter', () => hoverVillas(el.dataset.row));
      el.addEventListener('mouseleave', () => hoverVillas(null));
    });
    body.querySelector('[data-act="street"]').addEventListener('click', () => enterStreet());
    body.querySelector('.show-home')?.addEventListener('click', (event) => { event.preventDefault(); walkShowHome(); });
    body.querySelector('[data-act="find"]').addEventListener('click', () => renderFind());
  }

  /* ── find a home ───────────────────────────────────────────────────── */
  const finder = { type: 'all', max: null, view: 'any', beds: 'any', avail: true };
  function renderFind() {
    const homes = [
      ...world.buildings.flatMap((b) => b.units.map((u) => ({ home: u, b }))),
      ...world.villas.map((v) => ({ home: v, v })),
    ];
    const priced = homes.map((h) => h.home.price).filter((p) => p != null && Number.isFinite(Number(p)));
    const lo = priced.length ? Math.min(...priced) : 0, hi = priced.length ? Math.max(...priced) : 0;
    const stepP = Math.max(500, Math.pow(10, Math.floor(Math.log10(Math.max(1, (hi - lo) / 40)))));
    if (finder.max == null || finder.max > hi || finder.max < lo) finder.max = hi;
    const views = [...new Set(homes.map((h) => h.home.view).filter(Boolean))];
    const beds = [...new Set(homes.map((h) => h.home.beds).filter((x) => x != null))].sort((a, b) => a - b);
    const chips = (key, list) => list.map(([v, label]) => `<button type="button" data-f="${key}" data-v="${esc(v)}" aria-pressed="${String(finder[key]) === String(v)}">${esc(label)}</button>`).join('');
    const match = (h) => (finder.type === 'all' || (finder.type === 'flat') === !!h.b)
      && (!finder.avail || h.home.status === 'available')
      && (h.home.price == null || h.home.price <= finder.max)
      && (finder.view === 'any' || h.home.view === finder.view)
      && (finder.beds === 'any' || String(h.home.beds) === String(finder.beds));
    const draw = () => {
      const found = homes.filter(match).sort((a, b) => (a.home.price ?? Infinity) - (b.home.price ?? Infinity));
      state.find = new Set(found.map((h) => h.home));
      paintStatus();
      const list = found.slice(0, 40).map((h, i) => {
        const x = h.home;
        const name = h.b ? `Home ${x.num}` : `Villa ${x.id}`;
        const where = h.b ? [h.b.label, floorName(x.floor), x.view].filter(Boolean).join(' · ') : [x.street, x.beds != null ? `${x.beds} bedrooms` : '', x.view].filter(Boolean).join(' · ');
        return `<li><button type="button" data-i="${i}"><span class="fl"><b>${esc(name)}</b><small>${esc(where)}</small></span><span class="fp">${esc(priceOf(x))}</span></button></li>`;
      }).join('');
      body.querySelector('.fcount').textContent = found.length ? `${found.length} home${found.length === 1 ? '' : 's'} match` : 'No homes match. Try a higher budget.';
      body.querySelector('.flist').innerHTML = list + (found.length > 40 ? '<li class="note">Showing the 40 lowest prices.</li>' : '');
      body.querySelectorAll('.flist [data-i]').forEach((el) => el.addEventListener('click', () => {
        const h = found[Number(el.dataset.i)];
        if (h.b) selectUnit(h.b, h.home.id); else selectVilla(h.home.id);
      }));
      const mv = body.querySelector('#fMaxV');
      if (mv) mv.textContent = finder.max >= hi ? 'Any' : `Up to ${money(finder.max)}`;
    };
    body.innerHTML = `
      <header class="p-head">
        ${backBtn('home', 'Compound')}
        <h1>Find a home</h1>
        <p class="p-sub">Matching homes light up green on the map.</p>
      </header>
      ${world.villas.length && world.buildings.length ? `<div class="fgrp"><span>Type</span><div class="chips">${chips('type', [['all', 'All'], ['flat', 'Apartments'], ['villa', 'Villas']])}</div></div>` : ''}
      ${hi > lo ? `<div class="fgrp"><span>Budget <b id="fMaxV"></b></span><input type="range" id="fMax" min="${lo}" max="${hi}" step="${stepP}" value="${finder.max}" aria-label="Highest price"></div>` : ''}
      ${views.length > 1 ? `<div class="fgrp"><span>View</span><div class="chips">${chips('view', [['any', 'Any'], ...views.map((v) => [v, v])])}</div></div>` : ''}
      ${beds.length > 1 ? `<div class="fgrp"><span>Bedrooms</span><div class="chips">${chips('beds', [['any', 'Any'], ...beds.map((n) => [n, String(n)])])}</div></div>` : ''}
      <label class="fcheck"><input type="checkbox" id="fAvail"${finder.avail ? ' checked' : ''}> Available homes only</label>
      <p class="fcount" aria-live="polite"></p>
      <ul class="flist"></ul>`;
    body.querySelector('[data-act="home"]').addEventListener('click', () => goHome());
    body.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('click', () => {
      finder[el.dataset.f] = el.dataset.v;
      body.querySelectorAll(`[data-f="${el.dataset.f}"]`).forEach((c) => c.setAttribute('aria-pressed', String(c === el)));
      draw();
    }));
    body.querySelector('#fMax')?.addEventListener('input', (e) => { finder.max = Number(e.target.value); draw(); });
    body.querySelector('#fAvail').addEventListener('change', (e) => { finder.avail = e.target.checked; draw(); });
    draw();
    showPanel();
    body.scrollTop = 0;
    if (mode === 'aerial' && !tween) homeView();
  }

  /* ── villas: a row, and one villa ──────────────────────────────────── */
  const backBtn = (act, label) => `<button class="back" type="button" data-act="${act}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>${esc(label)}</button>`;
  function renderRow(r) {
    const row = S.VILLA_ROWS.find((x) => x.id === r), list = rowVillas(r);
    body.innerHTML = `
      <header class="p-head">
        ${backBtn('home', 'Compound')}
        <h1>${esc(row.street)}</h1>
        <p class="p-sub">${list.length} villas · ${countAvail(list)} available${row.pool ? ' · private pools' : ''}</p>
      </header>
      <div class="vgrid" role="group" aria-label="Villas on this street">${list.map((v) => `<button class="scell s-${v.status}" type="button" data-v="${v.id}" aria-label="Villa ${v.id}, ${STATUS[v.status].label}">${v.id}</button>`).join('')}</div>
      <div class="legend">${Object.values(STATUS).map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
      <ul class="ulist">${list.map((v) => `
        <li><button type="button" data-v="${v.id}">
          <span class="uname"><b>Villa ${v.id}</b><small>${[v.beds != null ? `${v.beds} bedrooms` : '', m2(v.area), `plot ${v.plot} m²`, v.pool ? 'pool' : ''].filter(Boolean).join(' · ')}</small></span>
          <span class="uright"><span class="pill s-${v.status}">${STATUS[v.status].label}</span>${v.status !== 'sold' ? `<small>${money(v.price)}</small>` : ''}</span>
        </button></li>`).join('')}</ul>`;
    body.querySelector('[data-act="home"]').addEventListener('click', () => goHome());
    body.querySelectorAll('[data-v]').forEach((el) => {
      const v = villaById.get(el.dataset.v);
      el.addEventListener('click', () => selectVilla(v.id));
      el.addEventListener('mouseenter', () => world.highlight('unit', villaBox(v)));
      el.addEventListener('mouseleave', () => world.highlight('unit', null));
    });
  }
  const villaPlan = (v, f, title) => planSVG(villaTour(f), { mirror: v.mirror, bounds: VILLA_BOUNDS, title });
  const floorTabs = (cur) => `<div class="ftabs" role="tablist" aria-label="Floors">${VILLA_FLOORS.map((f, i) => `<button type="button" role="tab" data-vf="${i}" aria-selected="${i === cur}">${esc(f.short)}</button>`).join('')}</div>`;
  /** A developer's villa: their type's facts, floor plans and 3D tour. */
  function renderRealVilla(v) {
    const t = v.vtype, floors = t?.floors || [];
    const f = Math.min(state.vfloor, Math.max(0, floors.length - 1)), fl = floors[f];
    const tourToken = fl?.plan?.tour || t?.plan?.tour || null;
    // Floors with their own 3D plan: walked one at a time, or seen stacked together.
    const walkable = floors.map((x, i) => ({ name: x.name, token: x.plan?.tour || null, i })).filter((x) => x.token);
    body.innerHTML = `
      <header class="p-head">
        ${backBtn('row', S.VILLA_ROWS.find((x) => x.id === v.row).street)}
        <div class="u-title"><h1>Villa ${esc(v.id)}</h1><span class="pill s-${v.status}">${STATUS[v.status].label}</span></div>
        <p class="p-sub">${esc([v.street, t?.name].filter(Boolean).join(' · '))}</p>
      </header>
      <div class="facts">${facts([
        ['Built-up area', m2(v.area)], ['Plot', m2(v.plot)],
        ['Bedrooms', v.beds], ['Bathrooms', v.baths], ['Terraces', m2(v.terraces)], ['View', v.view],
        ['Outdoor', v.extra, true], ['Price', priceOf(v), true],
      ])}</div>
      ${floors.length > 1 ? `<div class="ftabs" role="tablist" aria-label="Floors">${floors.map((x, i) => `<button type="button" role="tab" data-vf="${i}" aria-selected="${i === f}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      ${fl?.plan?.image || t?.plan?.image ? `<button class="plan" type="button" data-act="plan" aria-label="Open the plan larger">${planImg(fl?.plan || t.plan, `${fl?.name || 'Floor'} plan of villa ${v.id}`)}<span class="plan-zoom">Tap to enlarge</span></button>` : '<p class="hint-row">Floor plans are coming soon.</p>'}
      <div class="u-actions">
        ${walkable.length > 1 ? `<button class="btn primary" type="button" data-act="stack"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/></svg>See every floor in 3D</button>` : ''}
        ${tourToken ? `<button class="btn ${walkable.length > 1 ? '' : 'primary'}" type="button" data-act="tour"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="4" r="1.8"/><path d="m7 21 3-6 3 2v4M10 15l1-6 4 3h3M11 9l-3 2-1 3"/></svg>Walk inside${fl && floors.length > 1 ? ` · ${esc(fl.name)}` : ''}</button>` : ''}
      </div>
      ${enquiry(`villa ${v.id}`)}`;
    body.querySelector('[data-act="row"]').addEventListener('click', () => selectRow(v.row, { fly: false }));
    body.querySelectorAll('[data-vf]').forEach((el) => el.addEventListener('click', () => { state.vfloor = Number(el.dataset.vf); updateHighlights(); renderVilla(v); body.querySelector(`[data-vf="${state.vfloor}"]`)?.focus(); }));
    body.querySelector('[data-act="plan"]')?.addEventListener('click', () => openImagePlan(`Villa ${v.id}${fl ? ` · ${fl.name}` : ''}`, v.street, fl?.plan || t.plan));
    body.querySelector('[data-act="tour"]')?.addEventListener('click', () => (fl?.plan?.tour && walkable.length > 1
      ? openFloorWalk(`Villa ${v.id}`, v.street, walkable, walkable.findIndex((x) => x.i === f))
      : openTourSheet(`Villa ${v.id} · 3D walkthrough`, [v.street, fl?.name].filter(Boolean).join(' · '), tourUrl(tourToken))));
    body.querySelector('[data-act="stack"]')?.addEventListener('click', () => openFloorStack(`Villa ${v.id}`, v.street, walkable));
  }
  function renderVilla(v) {
    if (!SAMPLE) return renderRealVilla(v);
    const f = state.vfloor, fl = VILLA_FACTS.floors[f];
    body.innerHTML = `
      <header class="p-head">
        ${backBtn('row', S.VILLA_ROWS.find((x) => x.id === v.row).street)}
        <div class="u-title"><h1>Villa ${esc(v.id)}</h1><span class="pill s-${v.status}">${STATUS[v.status].label}</span></div>
        <p class="p-sub">${esc(v.street)} · Ground, first and roof floor</p>
      </header>
      ${photoBlock('villa')}
      <div class="facts">
        <div><span>Built-up area</span><b>${v.area} m²</b></div>
        <div><span>Plot</span><b>${v.plot} m²</b></div>
        <div><span>Bedrooms</span><b>${v.beds} + study</b></div>
        <div><span>Bathrooms</span><b>3 + guest WC</b></div>
        <div><span>Terraces</span><b>${v.terraces} m²</b></div>
        <div><span>Outdoor</span><b>${esc(v.extra)}</b></div>
        <div class="wide"><span>Price</span><b>${v.status === 'sold' ? 'Sold' : money(v.price)}</b></div>
      </div>
      ${floorTabs(f)}
      <p class="fl-sub">${esc(fl.name)} · ${fl.inside} m² inside${fl.outside ? ` · ${fl.outside} m² outside` : ''}</p>
      <button class="plan" type="button" data-act="plan" aria-label="Open the ${esc(fl.name.toLowerCase())} plan larger">${villaPlan(v, f, `${fl.name} plan of villa ${v.id}`)}<span class="plan-zoom">Tap to enlarge</span></button>
      <div class="u-actions">
        ${v.walkable ? '<button class="btn" type="button" data-act="walkvilla">Walk inside in 3D</button>' : ''}
        <button class="btn primary" type="button" data-act="house"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/></svg>See every floor in 3D</button>
      </div>
      ${enquiry(`villa ${v.id}`)}
      <p class="note">Sample data. Every villa here uses the same three-floor plan; some are built mirrored.</p>`;
    body.querySelector('[data-act="row"]').addEventListener('click', () => selectRow(v.row, { fly: false }));
    bindPhotos(body);
    body.querySelectorAll('[data-vf]').forEach((el) => el.addEventListener('click', () => { state.vfloor = Number(el.dataset.vf); updateHighlights(); renderVilla(v); body.querySelector(`[data-vf="${state.vfloor}"]`)?.focus(); }));
    body.querySelector('[data-act="plan"]').addEventListener('click', () => openVillaPlan(v, state.vfloor));
    body.querySelector('[data-act="house"]').addEventListener('click', () => openHouse(v));
    body.querySelector('[data-act="walkvilla"]')?.addEventListener('click', () => walkShowHome());
  }
  function selectRow(r, { fly = true } = {}) {
    Object.assign(state, { building: null, floor: null, unit: null, row: r, villa: null, vfloor: 0 });
    updateHighlights(); setHash(); renderRow(r); showPanel();
    body.scrollTop = 0;
    if (fly && mode === 'aerial') viewRow(r);
  }
  function selectVilla(id, { fly = true } = {}) {
    const v = villaById.get(id);
    if (!v) return;
    Object.assign(state, { building: null, floor: null, unit: null, row: v.row, villa: id, vfloor: 0 });
    updateHighlights(); setHash(); renderVilla(v); showPanel();
    shownHome = { villa: id }; if (C) track('open', shownHome);
    body.scrollTop = 0;
    if (fly && mode === 'aerial') viewVilla(v);
  }

  function renderBuilding(b) {
    const floors = [...Array(b.floors).keys()].reverse();
    const sel = state.floor;
    const per = Math.max(2 * colsOf(b), ...b.units.map((u) => u.k + 1));
    body.innerHTML = `
      <header class="p-head">
        <button class="back" type="button" data-act="home"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>All buildings</button>
        <h1>${esc(b.label)}</h1>
        <p class="p-sub">${b.floors} floors · ${b.units.length} homes · ${countAvail(b.units)} available</p>
      </header>
      ${photoBlock(kindOf(b))}
      <div class="stack" role="grid" aria-label="Homes by floor">
        ${floors.map((f) => `<div class="srow ${sel === f ? 'on' : ''}" role="row" style="grid-template-columns:36px repeat(${per},minmax(0,1fr))">
          <button class="sfl" type="button" data-f="${f}" aria-label="${floorName(f)}">${floorName(f, true)}</button>
          ${[...Array(per).keys()].map((k) => { const u = b.units.find((x) => x.floor === f && x.k === k); return u ? `<button class="scell s-${u.status} ${state.unit === u.id ? 'on' : ''}" type="button" data-u="${esc(u.id)}" aria-label="Home ${esc(u.num)}, ${STATUS[u.status].label}" title="Home ${esc(u.num)} · ${STATUS[u.status].label}">${esc(u.num)}</button>` : '<span class="scell none" aria-hidden="true"></span>'; }).join('')}
        </div>`).join('')}
      </div>
      <div class="legend">${Object.values(STATUS).map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
      ${sel != null ? floorList(b, sel) : '<p class="hint-row">Tap a floor number to see its homes, or tap a home.</p>'}`;
    body.querySelector('[data-act="home"]').addEventListener('click', () => goHome());
    bindPhotos(body);
    body.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('click', () => selectFloor(b, Number(el.dataset.f))));
    body.querySelectorAll('[data-u]').forEach((el) => {
      el.addEventListener('click', () => selectUnit(b, el.dataset.u));
      el.addEventListener('mouseenter', () => { const u = b.units.find((x) => x.id === el.dataset.u); world.highlight('unit', unitBox(b, u)); });
      el.addEventListener('mouseleave', () => updateHighlights());
    });
  }
  function floorList(b, f) {
    return `<h2 class="p-h2">${floorName(f)}</h2><ul class="ulist">${b.units.filter((u) => u.floor === f).map((u) => `
      <li><button type="button" data-u="${u.id}">
        <span class="uname"><b>Home ${u.num}</b><small>${esc([u.beds != null ? `${u.beds} bedroom${u.beds === 1 ? '' : 's'}` : '', m2(u.area), u.view].filter(Boolean).join(' · '))}</small></span>
        <span class="uright"><span class="pill s-${u.status}">${STATUS[u.status].label}</span>${u.status !== 'sold' ? `<small>${money(u.price)}</small>` : ''}</span>
      </button></li>`).join('')}</ul>`;
  }

  function renderRealUnit(b, u) {
    const t = u.plan;
    body.innerHTML = `
      <header class="p-head">
        ${backBtn('building', b.label)}
        <div class="u-title"><h1>Home ${esc(u.num)}</h1><span class="pill s-${u.status}">${STATUS[u.status].label}</span></div>
        <p class="p-sub">${esc([b.label, floorName(u.floor), u.type].filter(Boolean).join(' · '))}</p>
      </header>
      <div class="facts">${facts([
        ['Size', m2(u.area)], ['Bedrooms', u.beds], ['Bathrooms', u.baths], ['View', u.view],
        ['Outdoor space', u.extra, true], ['Price', priceOf(u), true],
      ])}</div>
      ${t?.image ? `<button class="plan" type="button" data-act="plan" aria-label="Open the floor plan larger">${planImg(t, `Floor plan of home ${u.num}`)}<span class="plan-zoom">Tap to enlarge</span></button>` : '<p class="hint-row">The floor plan is coming soon.</p>'}
      <div class="u-actions">
        <button class="btn" type="button" data-act="view"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>See the view from this home</button>
        ${t?.tour ? `<button class="btn primary" type="button" data-act="tour"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/></svg>Walk inside in 3D</button>` : ''}
      </div>
      ${enquiry(`home ${u.num} in ${b.label}`)}`;
    body.querySelector('[data-act="building"]').addEventListener('click', () => selectBuilding(b.id, { keepFloor: true }));
    body.querySelector('[data-act="plan"]')?.addEventListener('click', () => openImagePlan(`Home ${u.num}`, [b.label, floorName(u.floor), m2(u.area)].filter(Boolean).join(' · '), t));
    body.querySelector('[data-act="tour"]')?.addEventListener('click', () => openTourSheet(`Home ${u.num} · 3D walkthrough`, `${b.label} · ${floorName(u.floor)}`, tourUrl(t.tour)));
    body.querySelector('[data-act="view"]').addEventListener('click', () => viewFromHome(b, u));
  }
  function renderUnit(b, u) {
    if (!SAMPLE) return renderRealUnit(b, u);
    const own = typePlan(u);
    const plan = own || tour ? planSVG(own || tour, { mirror: u.mirror, title: `Floor plan of home ${u.num}` }) : '<p class="hint-row">The floor plan could not load.</p>';
    body.innerHTML = `
      <header class="p-head">
        <button class="back" type="button" data-act="building"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>Building ${b.id}</button>
        <div class="u-title"><h1>Home ${u.num}</h1><span class="pill s-${u.status}">${STATUS[u.status].label}</span></div>
        <p class="p-sub">Building ${b.id} · ${floorName(u.floor)} · ${u.type}</p>
      </header>
      <div class="facts">
        <div><span>Size</span><b>${u.area} m²</b></div>
        <div><span>Bedrooms</span><b>${u.beds}</b></div>
        <div><span>Bathrooms</span><b>${u.baths}</b></div>
        <div><span>View</span><b>${u.view}</b></div>
        <div class="wide"><span>Outdoor space</span><b>${u.extra}</b></div>
        <div class="wide"><span>Price</span><b>${u.status === 'sold' ? 'Sold' : money(u.price)}</b></div>
      </div>
      <button class="plan" type="button" data-act="plan" aria-label="Open the floor plan larger">${plan}<span class="plan-zoom">Tap to enlarge</span></button>
      <div class="u-actions">
        <button class="btn" type="button" data-act="view"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>See the view from this home</button>
        <button class="btn primary" type="button" data-act="tour"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/></svg>Walk inside in 3D</button>
      </div>
      ${enquiry(`home ${u.num} in Building ${b.id}`)}
      <p class="note">Sample data.</p>`;
    body.querySelector('[data-act="building"]').addEventListener('click', () => selectBuilding(b.id, { keepFloor: true }));
    body.querySelector('[data-act="tour"]').addEventListener('click', () => openTour(b, u));
    body.querySelector('[data-act="plan"]').addEventListener('click', () => openPlan(b, u, plan));
    body.querySelector('[data-act="view"]').addEventListener('click', () => viewFromHome(b, u));
  }

  function showPanel() {
    if (SAMPLE && mode === 'street') setStreetPanel(true);
    else panel.classList.add('open');
  }
  function goHome() {
    Object.assign(state, { building: null, floor: null, unit: null, row: null, villa: null, vfloor: 0 });
    updateHighlights(); setHash(); renderHome();
    if (mode === 'aerial') homeView();
  }
  function selectBuilding(id, { keepFloor = false, fly = true } = {}) {
    const b = byId.get(id);
    if (!b) return;
    const same = state.building === id;
    state.building = id;
    state.row = state.villa = null;
    if (!keepFloor || !same) state.floor = null;
    state.unit = null;
    updateHighlights(); setHash(); renderBuilding(b); showPanel();
    body.scrollTop = 0;
    if (fly && mode === 'aerial' && !(keepFloor && same)) viewBuilding(b);
  }
  function selectFloor(b, f) {
    state.floor = state.floor === f ? null : f;
    state.unit = null;
    updateHighlights(); setHash(); renderBuilding(b);
  }
  function selectUnit(b, id, { fly = true } = {}) {
    const u = b.units.find((x) => x.id === id);
    if (!u) return;
    Object.assign(state, { building: b.id, floor: u.floor, unit: id, row: null, villa: null });
    hovered = undefined; world.highlight('uhover', null);
    updateHighlights(); setHash(); renderUnit(b, u); showPanel();
    shownHome = { building: b.id, floor: u.floor, slot: u.k }; if (C) track('open', shownHome);
    body.scrollTop = 0;
    if (fly && mode === 'aerial') viewUnit(b, u);
  }

  /* ── the view from a home ──────────────────────────────────────────── */
  const viewBar = $('#viewBar');
  function viewFromHome(b, u) {
    if (mode === 'street') return exitStreet(() => viewFromHome(b, u));
    const box = unitBox(b, u);
    // The home's outward side, turned with its building.
    const c = Math.cos(b.a || 0), s = Math.sin(b.a || 0);
    const lx = u.nx || 0, lz = u.nz || 0;
    const n = new THREE.Vector3(lx * c - lz * s, 0, lx * s + lz * c);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    n.normalize();
    // From the home's middle to its outside face along n (corner homes look out diagonally).
    const ln = new THREE.Vector2(lx, lz).normalize();
    const half = Math.min(Math.abs(ln.x) > 1e-3 ? box.sx / 2 / Math.abs(ln.x) : Infinity, Math.abs(ln.y) > 1e-3 ? box.sz / 2 / Math.abs(ln.y) : Infinity);
    const eye = new THREE.Vector3(box.x, box.y - box.sy / 2 + 1.65, box.z).addScaledVector(n, (Number.isFinite(half) ? half : 6) + 1.8);
    const look = new THREE.PerspectiveCamera(); // a camera's lookAt faces -Z, like the real one
    look.position.copy(eye);
    look.lookAt(eye.clone().addScaledVector(n, 20).add(new THREE.Vector3(0, -2.2, 0)));
    const back = { pos: camera.position.clone(), target: controls.target.clone() };
    tip.hidden = true;
    ['unit', 'floor', 'building', 'uhover', 'hover'].forEach((k) => world.highlight(k, null));
    flyToPose(eye, look.quaternion, 2.2, () => {
      viewing = { b, u, back, euler: new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ') };
      viewing.yaw0 = viewing.euler.y;
      $('#viewTitle').textContent = `The view from Home ${u.num} · ${floorName(u.floor)}`;
      viewBar.hidden = false;
      document.body.classList.add('viewing');
      if (innerWidth <= 860) panel.classList.remove('open');
      $('#viewBack').focus();
    });
  }
  function leaveView() {
    if (!viewing) return;
    const { back, b, u } = viewing;
    viewing = null;
    viewBar.hidden = true;
    document.body.classList.remove('viewing');
    updateHighlights();
    flyTo(back.pos, back.target, 1.8);
    if (state.unit !== u.id) selectUnit(b, u.id, { fly: false });
  }
  $('#viewBack').addEventListener('click', leaveView);

  /* ── floor plan and 3D tour overlays ────────────────────────────────── */
  const sheet = $('#sheet'), sheetBody = $('#sheetBody');
  let paused = false, lastFocus = null;
  function openSheet(html, label) {
    // A 3D view already in the sheet (a stack of floors) goes before the sheet is reused.
    house?.dispose(); house = null;
    if (sheet.hidden) lastFocus = document.activeElement;
    sheetBody.innerHTML = html;
    sheet.setAttribute('aria-label', label);
    sheet.hidden = false;
    $('#sheetClose').focus();
  }
  let house = null;
  function closeSheet() {
    if (sheet.hidden) return;
    house?.dispose(); house = null;
    sheet.hidden = true;
    sheetBody.innerHTML = '';
    paused = false;
    lastFocus?.focus?.();
  }
  $('#sheetClose').addEventListener('click', closeSheet);
  function openImagePlan(title, sub, plan) {
    openSheet(`<div class="sheet-head"><b>${esc(title)}</b><span>${esc(sub || '')}</span></div><div class="sheet-plan">${planImg(plan, `${title} plan`)}</div>`, `${title} plan`);
  }
  /** Walk one floor of a home with several floors, and switch floors without leaving. */
  function openFloorWalk(title, sub, floors, start = 0) {
    paused = true;
    const tabs = `<div class="ftabs" role="tablist" aria-label="Floors">${floors.map((x, i) => `<button type="button" role="tab" data-wf="${i}" aria-selected="${i === start}">${esc(x.name)}</button>`).join('')}</div>`;
    openSheet(`<div class="sheet-head"><b>${esc(title)} · 3D walkthrough</b><span>${esc(sub || '')}</span>${tabs}</div>
      <iframe class="tour" src="${esc(tourUrl(floors[start].token))}" title="${esc(`${title}, ${floors[start].name}`)}" allow="fullscreen; xr-spatial-tracking"></iframe>`, `${title} 3D walkthrough`);
    const frame = sheetBody.querySelector('iframe.tour');
    frame.addEventListener('load', () => frame.focus());
    sheetBody.querySelectorAll('[data-wf]').forEach((el) => el.addEventListener('click', () => {
      const i = Number(el.dataset.wf);
      sheetBody.querySelectorAll('[data-wf]').forEach((x) => x.setAttribute('aria-selected', String(x === el)));
      frame.src = tourUrl(floors[i].token); frame.title = `${title}, ${floors[i].name}`;
    }));
  }
  /** Every floor of a home stacked in 3D (stack.js). Click a floor to look inside, again to walk it. */
  async function openFloorStack(title, sub, floors) {
    paused = true;
    openSheet(`<div class="sheet-head"><b>${esc(title)} · every floor in 3D</b><span>Drag to turn · Scroll or pinch to zoom · Pick a floor to look inside</span>
      <div class="ftabs" role="tablist" aria-label="Floors"><button type="button" role="tab" data-sf="all" aria-selected="true">All floors</button>${floors.map((x, i) => `<button type="button" role="tab" data-sf="${i}" aria-selected="false">${esc(x.name)}</button>`).join('')}</div></div>
      <div class="house" id="house"><div class="house-wait">Opening the floors…</div><button class="btn primary stack-walk" type="button" data-act="walkfloor" hidden>Walk this floor</button></div>`, `${title} in 3D`);
    const { openStack } = await import('./stack.js?v=5');
    if (sheet.hidden) return;
    const host = $('#house');
    const note = document.createElement('div'); note.className = 'house-note'; note.style.bottom = '72px'; host.appendChild(note);
    let current = 'all';
    const walkBtn = host.querySelector('[data-act="walkfloor"]');
    const choose = (i) => {
      current = i;
      sheetBody.querySelectorAll('[data-sf]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.sf === String(i))));
      walkBtn.hidden = i === 'all';
      if (i !== 'all') walkBtn.textContent = `Walk inside · ${floors[i].name}`;
      house?.setFloor(i);
    };
    house = openStack(host, {
      floors, api: API,
      onWalk: (i) => openFloorWalk(title, sub, floors, i),
      onStatus: (t) => { host.querySelector('.house-wait')?.remove(); note.textContent = t || ''; note.hidden = !t; },
    });
    const setFloor = house.setFloor;
    house.setFloor = (i) => { setFloor(i); if (current !== i) { current = i; sheetBody.querySelectorAll('[data-sf]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.sf === String(i)))); walkBtn.hidden = i === 'all'; if (i !== 'all') walkBtn.textContent = `Walk inside · ${floors[i].name}`; } };
    sheetBody.querySelectorAll('[data-sf]').forEach((el) => el.addEventListener('click', () => choose(el.dataset.sf === 'all' ? 'all' : Number(el.dataset.sf))));
    walkBtn.addEventListener('click', () => { if (current !== 'all') openFloorWalk(title, sub, floors, current); });
  }
  function openTourSheet(title, sub, url) {
    paused = true;
    openSheet(`<div class="sheet-head"><b>${esc(title)}</b><span>${esc(sub || '')}</span></div>
      <iframe class="tour" src="${esc(url)}" title="${esc(title)}" allow="fullscreen; xr-spatial-tracking"></iframe>`, title);
    const frame = sheetBody.querySelector('iframe.tour');
    frame.addEventListener('load', () => frame.focus());
    frame.focus();
  }
  function openPlan(b, u, plan) {
    openSheet(`<div class="sheet-head"><b>Home ${esc(u.num)}</b><span>${esc(b.label)} · ${floorName(u.floor)} · ${u.area} m²</span></div><div class="sheet-plan">${plan}</div>`, `Floor plan of home ${u.num}`);
  }
  function openVillaPlan(v, f) {
    const draw = (k) => {
      const fl = VILLA_FACTS.floors[k];
      sheetBody.innerHTML = `<div class="sheet-head"><b>Villa ${esc(v.id)} · ${esc(fl.name)}</b><span>${esc(v.street)} · ${fl.inside} m² inside${fl.outside ? ` · ${fl.outside} m² terrace` : ''}</span>${floorTabs(k)}</div><div class="sheet-plan">${villaPlan(v, k, `${fl.name} plan of villa ${v.id}`)}</div>`;
      sheetBody.querySelectorAll('[data-vf]').forEach((el) => el.addEventListener('click', () => { draw(Number(el.dataset.vf)); sheetBody.querySelector(`[data-vf="${el.dataset.vf}"]`)?.focus(); }));
    };
    openSheet('', `Floor plans of villa ${v.id}`);
    draw(f);
  }
  async function openHouse(v) {
    paused = true;
    openSheet(`<div class="sheet-head"><b>Villa ${esc(v.id)} · every floor in 3D</b><span>Drag to turn · Scroll or pinch to zoom · Click a floor to look inside</span>
      <div class="ftabs" role="tablist" aria-label="Floors"><button type="button" role="tab" data-hf="all" aria-selected="true">All floors</button>${VILLA_FLOORS.map((f, i) => `<button type="button" role="tab" data-hf="${i}" aria-selected="false">${esc(f.short)}</button>`).join('')}</div></div>
      <div class="house" id="house"><div class="house-wait">Building the villa…</div></div>`, `Villa ${v.id} in 3D`);
    const { openDollhouse } = await import('./dollhouse.js?v=29');
    if (sheet.hidden) return;
    const host = $('#house');
    const note = document.createElement('div');
    note.className = 'house-note';
    host.appendChild(note);
    house = openDollhouse(host, {
      mirror: v.mirror,
      onReady: () => host.querySelector('.house-wait')?.remove(),
      onStatus: (t) => { note.textContent = t || ''; note.hidden = !t; },
      onPick: (i) => sheetBody.querySelector(`[data-hf="${i}"]`)?.click(),
    });
    sheetBody.querySelectorAll('[data-hf]').forEach((el) => el.addEventListener('click', () => {
      sheetBody.querySelectorAll('[data-hf]').forEach((x) => x.setAttribute('aria-selected', String(x === el)));
      house?.setFloor(el.dataset.hf === 'all' ? 'all' : Number(el.dataset.hf));
    }));
  }
  function openTour(b, u) {
    paused = true;
    const url = world.time === 'night' ? `${tourUrlOf(u)}&light=evening` : tourUrlOf(u);
    openSheet(`<div class="sheet-head"><b>Home ${esc(u.num)} · 3D walkthrough</b><span>${esc(b.label)} · ${floorName(u.floor)} · Sample interior</span></div>
      <iframe class="tour" src="${url}" title="3D walkthrough of home ${esc(u.num)}" allow="fullscreen; xr-spatial-tracking"></iframe>`, `3D walkthrough of home ${u.num}`);
    // Arrow keys walk inside the tour, so it takes the keyboard as soon as it loads.
    const frame = sheetBody.querySelector('iframe.tour');
    frame.addEventListener('load', () => frame.focus());
    frame.focus();
  }

  /* ── building pins ──────────────────────────────────────────────────── */
  const pinsEl = $('#pins');
  const pins = new Map();
  const pinItems = [
    ...world.buildings.map((b) => ({ key: `b-${b.id}`, x: b.x, y: b.H + 3.2, z: b.z, label: String(b.id), units: b.units, aria: b.label, go: () => selectBuilding(b.id), hover: (on) => hoverBuilding(on ? b.id : null) })),
    ...S.VILLA_ROWS.map((r) => {
      const list = rowVillas(r.id), x0 = Math.min(...list.map((v) => v.x)), x1 = Math.max(...list.map((v) => v.x));
      if (!list.length) return null;
      const [px, pz] = S.villaPoint(list[0], (x0 + x1) / 2, list[0].z);
      return { key: `row-${r.id}`, x: px, y: 13, z: pz, label: r.id, villa: true, units: list, aria: `Villas on ${r.street}`, go: () => selectRow(r.id), hover: (on) => hoverVillas(on ? r.id : null) };
    }).filter(Boolean),
  ];
  for (const it of pinItems) {
    const a = countAvail(it.units);
    const el = document.createElement('button');
    el.type = 'button';
    el.className = it.villa ? 'pin villa' : 'pin';
    el.innerHTML = `<b>${esc(it.label)}</b><span>${it.villa ? 'Villas · ' : ''}${a ? `${a} available` : 'Sold out'}</span>`;
    el.setAttribute('aria-label', `${it.aria}, ${a} available`);
    el.addEventListener('click', (e) => { e.stopPropagation(); it.go(); });
    el.addEventListener('mouseenter', () => it.hover(true));
    el.addEventListener('mouseleave', () => it.hover(false));
    pinsEl.appendChild(el);
    pins.set(it.key, el);
  }
  const v3 = new THREE.Vector3();
  /*
   * Labels never sit on top of each other: they used to overlap and swap in front of one another
   * every frame as the camera moved, which flickered. Now the chosen and nearest labels go first;
   * a label that would overlap one already placed shows only its number, and if even that would
   * overlap it fades out. A little slack (hysteresis) keeps a label from blinking at the edge, and
   * the stacking order only follows that ranking, so nothing swaps while the camera moves.
   */
  const pinState = new Map(); // key -> 'full' | 'compact' | 'hid'
  const pinW = new Map();
  const placed = [];
  const overlaps = (r, slack) => placed.some((q) => r.x0 < q.x1 + slack && r.x1 > q.x0 - slack && r.y0 < q.y1 + slack && r.y1 > q.y0 - slack);
  function placePins() {
    const w = host.clientWidth, h = host.clientHeight;
    const list = [];
    for (const b of pinItems) {
      const el = pins.get(b.key);
      v3.set(b.x, b.y, b.z);
      const dist = camera.position.distanceTo(v3);
      v3.project(camera);
      const show = v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1 && (mode === 'aerial' || dist < 130) && !(tween && tween.kind === 'pose') && !viewing;
      if (!show) { el.style.visibility = 'hidden'; continue; }
      const on = el.classList.contains('on') || el.classList.contains('hover');
      list.push({ b, el, dist, on, x: Math.round(((v3.x + 1) / 2) * w), y: Math.round(((1 - v3.y) / 2) * h) });
    }
    list.sort((a, b) => (b.on - a.on) || (a.dist - b.dist));
    placed.length = 0;
    list.forEach((p, i) => {
      const { el } = p;
      if (!pinW.has(p.b.key)) { el.classList.remove('compact'); pinW.set(p.b.key, el.offsetWidth || 120); }
      const was = pinState.get(p.b.key) || 'full';
      const rect = (wd) => ({ x0: p.x - wd / 2, x1: p.x + wd / 2, y0: p.y - 38, y1: p.y });
      const full = rect(pinW.get(p.b.key)), small = rect(32);
      // Staying as it is needs less room than changing (no blinking at the edge).
      const slack = (state) => (was === state ? 2 : 10);
      let next;
      if (p.on || !overlaps(full, slack('full'))) next = 'full';
      else if (!overlaps(small, slack('compact'))) next = 'compact';
      else next = 'hid';
      if (next !== 'hid') placed.push(next === 'full' ? full : small);
      if (next !== was) {
        pinState.set(p.b.key, next);
        el.classList.toggle('compact', next === 'compact');
        el.classList.toggle('hid', next === 'hid');
      }
      el.style.visibility = 'visible';
      el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
      el.style.zIndex = String(100 - i);
    });
  }

  /* ── availability in 3D ──────────────────────────────────────────────
     Every home as a coloured block on its building: green available, gold reserved, grey sold.
     Shown for the building or villa street being looked at, or for the whole compound with the
     "Availability" button. */
  const SCOL = { available: 0x3f9a72, reserved: 0xd9a24a, sold: 0x8a8f8b };
  const homesAll = [...world.buildings.flatMap((b) => b.units.map((u) => ({ b, u }))), ...world.villas.map((v) => ({ v }))];
  const stMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false }), Math.max(1, homesAll.length));
  stMesh.renderOrder = 4; stMesh.frustumCulled = false;
  scene.add(stMesh);
  let showAll = false;
  const stM = new THREE.Matrix4(), stQ = new THREE.Quaternion(), stP = new THREE.Vector3(), stS = new THREE.Vector3(), stC = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0);
  function paintStatus() {
    homesAll.forEach((h, i) => {
      const home = h.u || h.v;
      stMesh.setColorAt(i, stC.setHex(SCOL[home.status] || SCOL.available));
      // Only the Availability button and Find a home tint homes; a picked building stays plain
      // (its homes light up one at a time when hovered in the list).
      const on = state.find ? state.find.has(home) : showAll;
      if (!on) { stMesh.setMatrixAt(i, stM.makeScale(0, 0, 0)); return; }
      const box = h.b ? unitBox(h.b, h.u) : villaBox(h.v);
      // A little smaller than the home, so the hover and selection outlines stay readable.
      stQ.setFromAxisAngle(UP, -(box.a || 0));
      stMesh.setMatrixAt(i, stM.compose(stP.set(box.x, box.y, box.z), stQ, stS.set(box.sx - 0.3, Math.max(0.5, box.sy - 0.3), box.sz - 0.3)));
    });
    stMesh.instanceMatrix.needsUpdate = true;
    if (stMesh.instanceColor) stMesh.instanceColor.needsUpdate = true;
  }
  const availBtn = $('#availBtn'), availKey = $('#availKey');
  availBtn?.addEventListener('click', () => {
    showAll = !showAll;
    availBtn.setAttribute('aria-pressed', String(showAll));
    availKey.hidden = !showAll;
    paintStatus();
  });

  /* ── picking ────────────────────────────────────────────────────────── */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hits = [...world.buildings.map((b) => b.hit), ...world.villas.map((v) => v.hit)];
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(hits, false).find((candidate) => {
      if (mode !== 'street' || !world.showHome || candidate.object !== world.showHome.villa.hit) return true;
      const [px, pz] = world.showHome.toPlan(walker.pos.x, walker.pos.z);
      return px < -2 || px > S.VILLA_W + 2 || pz < -8 || pz > S.VILLA_D + 3;
    });
    const ground = new THREE.Vector3();
    const gp = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ground);
    return { building: hit ? hit.object.userData.buildingId ?? null : null, villa: hit ? hit.object.userData.villaId ?? null : null, point: hit ? hit.point : null, dist: hit ? hit.distance : Infinity, ground: gp ? ground : null, groundDist: gp ? ray.ray.origin.distanceTo(ground) : Infinity };
  }
  /**
   * The home under the pointer: on the selected building (or any building seen up close) the
   * apartment the pointer is on; elsewhere null, and the whole building is picked instead.
   */
  function homeUnder(p) {
    if (!p.building || !p.point) return null;
    const b = byId.get(p.building);
    if (!b || (state.building !== b.id && p.dist > 75)) return null;
    // Above the top floor (the roof room, the parapet) is the building, not a home.
    if (p.point.y > b.floors * (b.floorH || S.FLOOR_H) + 0.2) return null;
    const u = unitAt(b, p.point.x, p.point.y, p.point.z);
    return u ? { b, u } : null;
  }
  let hovered = null;
  const tip = $('#tip');
  /** The little label next to the mouse: what is under it, and what a click does. */
  function showTip(e, html) {
    if (!html || coarse) { tip.hidden = true; return; }
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    // Below and to the right of the pointer, so the home under it stays in sight.
    let x = e.clientX + 18, y = e.clientY + 20;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 18;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    tip.style.transform = `translate(${x}px, ${y}px)`;
  }
  const tipStatus = (u) => `<span class="tp s-${u.status}">${STATUS[u.status].label}</span>`;
  function tipUnit(b, u) {
    const bits = [u.beds != null ? `${u.beds} bed${u.beds === 1 ? '' : 's'}` : '', u.area ? m2(u.area) : '', u.view].filter(Boolean).join(' · ');
    return `<span class="tp-top"><b>Home ${esc(u.num)}</b>${tipStatus(u)}</span><small>${esc(b.label)} · ${esc(floorName(u.floor))}${bits ? ` · ${esc(bits)}` : ''}</small><small class="tp-price">${u.status === 'sold' ? 'Sold' : esc(money(u.price))}</small>`;
  }
  function tipBuilding(b) {
    const a = countAvail(b.units);
    return `<span class="tp-top"><b>${esc(b.label)}</b></span><small>${b.floors} floors · ${a ? `${a} of ${b.units.length} homes available` : 'Sold out'}</small><small class="tp-hint">Click to see its homes</small>`;
  }
  function tipVilla(v) {
    return `<span class="tp-top"><b>Villa ${esc(v.id)}</b>${tipStatus(v)}</span><small>${esc(v.street)}</small><small class="tp-price">${v.status === 'sold' ? 'Sold' : esc(money(v.price))}</small>`;
  }
  const buildingBox = (b, pad = 1.2) => ({ x: b.x, y: (b.H + 1.3) / 2, z: b.z, a: b.a || 0, sx: b.w + pad, sy: b.H + 1.3, sz: b.d + pad });
  function hoverUnit(b, u) {
    const key = u ? `u${u.id}` : null;
    if (hovered === key) return;
    hovered = key;
    pins.forEach((p, k) => p.classList.toggle('hover', k === `b-${b.id}`));
    world.highlight('hover', null);
    world.highlight('uhover', u && u.id !== state.unit ? unitBox(b, u) : null);
    renderer.domElement.style.cursor = u ? 'pointer' : '';
  }
  function hoverVillas(r) {
    world.highlight('hover', null);
    if (!r) return world.highlight('unit', null);
    const list = rowVillas(r), a = villaBox(list[0]), z = villaBox(list[list.length - 1]);
    world.highlight('unit', { x: (a.x + z.x) / 2, y: a.y, z: a.z, sx: Math.abs(z.x - a.x) + a.sx, sy: a.sy, sz: a.sz });
  }
  function hoverVilla(id) {
    if (hovered === 'v' + id) return;
    hovered = id ? 'v' + id : null;
    world.highlight('uhover', null);
    const v = id && villaById.get(id);
    world.highlight('hover', v && id !== state.villa ? villaBox(v) : null);
    renderer.domElement.style.cursor = id ? 'pointer' : '';
  }
  function hoverBuilding(id) {
    if (hovered === id) return;
    hovered = id;
    world.highlight('uhover', null);
    const b = id && byId.get(id);
    world.highlight('hover', b && id !== state.building ? buildingBox(b) : null);
    renderer.domElement.style.cursor = id ? 'pointer' : '';
    pins.forEach((p, k) => p.classList.toggle('hover', k === `b-${id}`));
  }

  const canvas = renderer.domElement;
  let down = null;
  /* Bird view: drag in the middle of the screen to move, drag in the band round the edge to turn.
     The band lights up softly (and the cursor changes) when the mouse is in it. */
  const edgeHint = document.createElement('div');
  edgeHint.id = 'edgeHint';
  edgeHint.innerHTML = '<span class="l">⟲</span><span class="r">⟳</span>';
  host.appendChild(edgeHint);
  function inEdge(e) {
    const r = canvas.getBoundingClientRect(), b = Math.max(70, Math.min(r.width, r.height) * 0.15);
    edgeHint.style.setProperty('--band', b + 'px');
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return x < b || y < b || x > r.width - b || y > r.height - b;
  }
  const showEdge = (on) => document.body.classList.toggle('edge-turn', on);
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, lx: e.clientX, ly: e.clientY, btn: e.button, mouse: e.pointerType === 'mouse' };
    down.turn = mode === 'aerial' && down.mouse && e.button === 0 && !viewing && inEdge(e);
    if (viewing || (mode === 'aerial' && down.mouse && e.button === 0)) canvas.setPointerCapture(e.pointerId);
    if (mode === 'street' && e.pointerType !== 'mouse' || (mode === 'street' && e.button === 0)) {
      canvas.setPointerCapture(e.pointerId);
    }
    stopAutoRotate();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (viewing) {
      if (down && down.id === e.pointerId) {
        const eu = viewing.euler;
        eu.y = THREE.MathUtils.clamp(eu.y + (e.clientX - down.lx) * 0.0035, viewing.yaw0 - 1.7, viewing.yaw0 + 1.7);
        eu.x = THREE.MathUtils.clamp(eu.x + (e.clientY - down.ly) * 0.003, -0.8, 0.45);
        camera.quaternion.setFromEuler(eu);
        down.lx = e.clientX; down.ly = e.clientY;
      }
      return;
    }
    if (mode === 'street' && down && down.id === e.pointerId) {
      // Drag the street view like a 360 photo: drag right and the street slides right.
      walker.yaw += (e.clientX - down.lx) * 0.0042;
      walker.pitch = THREE.MathUtils.clamp(walker.pitch + (e.clientY - down.ly) * 0.0035, -1.15, 1.15);
      down.lx = e.clientX; down.ly = e.clientY;
      return;
    }
    if (mode === 'aerial' && down && down.id === e.pointerId && down.mouse && down.btn === 0) {
      let dx = e.clientX - down.lx, dy = e.clientY - down.ly;
      down.lx = e.clientX; down.ly = e.clientY;
      showTip(e, null);
      // Middle of the screen: drag moves over the map any way. Edge band (or Shift-drag): turn and tilt.
      if (tween || !(dx || dy)) return;
      if (down.turn || e.shiftKey || e.ctrlKey) {
        const h = canvas.clientHeight || 800;
        orbit((-dx / h) * Math.PI * 1.2, (-dy / h) * 2, 1);
        controls.dispatchEvent({ type: 'change' });
      } else dragMove(dx, dy, true);
      return;
    }
    if (e.pointerType === 'mouse' && !down) showEdge(mode === 'aerial' && !viewing && inEdge(e));
    if (e.pointerType === 'mouse' && !down && !tween) {
      const p = pick(e);
      const near = mode === 'aerial' || p.dist < 140;
      const home = near ? homeUnder(p) : null;
      if (p.villa && near) { hoverVilla(p.villa); showTip(e, tipVilla(villaById.get(p.villa))); }
      else if (home) { hoverUnit(home.b, home.u); showTip(e, tipUnit(home.b, home.u)); }
      else {
        if (/^[vu]/.test(String(hovered))) { hovered = undefined; world.highlight('hover', null); world.highlight('uhover', null); }
        hoverBuilding(p.building && near ? p.building : null);
        showTip(e, p.building && near ? tipBuilding(byId.get(p.building)) : null);
      }
    } else if (down) showTip(e, null);
  });
  canvas.addEventListener('pointerleave', () => { if (!down) showEdge(false); tip.hidden = true; if (!down) { hovered = undefined; world.highlight('hover', null); world.highlight('uhover', null); hoverBuilding(null); } });
  const endPointer = (e) => {
    if (!down || down.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 450;
    down = null;
    if (viewing || moved > 7 || !quick || e.type === 'pointercancel') return;
    const p = pick(e);
    tip.hidden = true;
    const home = homeUnder(p);
    if (mode === 'aerial') {
      if (p.villa) selectVilla(p.villa);
      else if (home) selectUnit(home.b, home.u.id);
      else if (p.building) selectBuilding(p.building);
    } else if (p.villa && p.dist < p.groundDist && p.dist < 140) {
      selectVilla(p.villa, { fly: false });
    } else if (home && p.dist < p.groundDist && p.dist < 140) {
      selectUnit(home.b, home.u.id, { fly: false });
    } else if (p.building && p.dist < p.groundDist && p.dist < 140) {
      selectBuilding(p.building, { fly: false });
    } else if (p.ground && p.groundDist < 120) {
      walker.goal = p.ground.clone();
      showMarker(p.ground);
    }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  /* ── street walking ─────────────────────────────────────────────────── */
  let mode = 'aerial';
  const EYE = 1.65;
  const streetStart = world.showHome && new THREE.Vector3(world.showHome.villa.x - 14.5, EYE, -138.7);
  const startAt = streetStart?.clone() || (S.CUSTOM
    ? new THREE.Vector3(S.GATE.x - 4.6, EYE, S.GATE.z + 16)
    : new THREE.Vector3(-5.75, EYE, 142));
  const streetYaw = -Math.PI / 2 - 0.38;
  const walker = { pos: startAt, yaw: streetStart ? streetYaw : 0, pitch: streetStart ? -0.035 : 0.02, keys: new Set(), goal: null, stick: { x: 0, y: 0 }, bob: 0, stuck: 0, vel: new THREE.Vector2(), run: false };
  const WALK = SAMPLE ? 3.0 : 4.2, RUN = SAMPLE ? 11 : 14;
  const blocked = (x, z) => {
    const R = SAMPLE ? 0.24 : 0.35;
    const G = S.GROUND;
    if (x < G.x0 + 2 || x > G.x1 - 2 || z < G.z0 + 2 || z > G.z1 - 2) return true;
    return world.colliders.some((c) => {
      if (c.poly) return x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1 && S.inBuildingFoot({ poly: c.poly }, x, z, R + 0.6);
      const [lx, lz] = c.a ? S.unrotXZ(x, z, c.px, c.pz, c.a) : [x, z];
      return lx > c.x0 - R && lx < c.x1 + R && lz > c.z0 - R && lz < c.z1 + R;
    });
  };
  function move(dx, dz) {
    let moved = false;
    if (dx && !blocked(walker.pos.x + dx, walker.pos.z)) { walker.pos.x += dx; moved = true; }
    if (dz && !blocked(walker.pos.x, walker.pos.z + dz)) { walker.pos.z += dz; moved = true; }
    return moved;
  }
  const poseQuat = () => new THREE.Quaternion().setFromEuler(new THREE.Euler(walker.pitch, walker.yaw, 0, 'YXZ'));

  const marker = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  scene.add(marker);
  function showMarker(p) { marker.position.set(p.x, world.walkHeight(p.x, p.z) + 0.06, p.z); marker.visible = true; marker.userData.t = 0; }

  const streetHomes = $('#streetHomes');
  function setStreetPanel(open) {
    panel.classList.toggle('open', open);
    document.body.classList.toggle('street-wide', SAMPLE && mode === 'street' && !open);
    streetHomes.setAttribute('aria-expanded', String(open));
    resize();
  }
  streetHomes.addEventListener('click', () => setStreetPanel(streetHomes.getAttribute('aria-expanded') !== 'true'));
  function enterStreet(at, { immediate = false, yaw = walker.yaw } = {}) {
    if (mode === 'street' && !at) return;
    closeSheet();
    hoverBuilding(null);
    if (at) walker.pos.set(at.x, EYE, at.z);
    walker.yaw = yaw;
    walker.pos.y = EYE + world.walkHeight(walker.pos.x, walker.pos.z);
    walker.vel.set(0, 0);
    walker.goal = null;
    controls.enabled = false;
    document.body.dataset.mode = 'street';
    mode = 'street';
    if (SAMPLE) {
      camera.fov = 52;
      setStreetPanel(false);
    }
    world.setStreetFocus(walker.pos);
    const arrived = () => {
      showHint(coarse ? 'Drag to look around · Use the stick to walk · Tap Run to go faster · Tap the ground to go there' : 'Drag to look · W A S D or arrows to walk · Hold Shift to run · Click the ground to go there · Esc for the bird view', 8000);
    };
    if (immediate) {
      tween = null;
      camera.position.copy(walker.pos);
      camera.quaternion.copy(poseQuat());
      arrived();
    } else {
      flyToPose(walker.pos, poseQuat(), 2.2, arrived);
    }
    syncModeButtons();
  }
  function walkShowHome() {
    const { toWorld } = world.showHome;
    const [x, z] = toWorld(6.95, 5.76);
    const [lookX, lookZ] = toWorld(3.45, -0.9);
    walker.pitch = -0.035;
    enterStreet({ x, z }, { immediate: true, yaw: Math.atan2(x - lookX, z - lookZ) });
  }
  function exitStreet(after) {
    if (mode !== 'street') return;
    const target = new THREE.Vector3(walker.pos.x, 0, walker.pos.z);
    const back = new THREE.Vector3(Math.sin(walker.yaw), 0, Math.cos(walker.yaw)).multiplyScalar(130);
    const pos = target.clone().add(back).setY(120);
    const look = new THREE.Matrix4().lookAt(pos, target, new THREE.Vector3(0, 1, 0));
    const quat = new THREE.Quaternion().setFromRotationMatrix(look);
    mode = 'aerial';
    document.body.dataset.mode = 'aerial';
    if (SAMPLE) {
      camera.fov = 42;
      setStreetPanel(false);
    }
    world.setStreetFocus(null);
    marker.visible = false;
    flyToPose(pos, quat, 1.8, () => {
      controls.target.copy(target);
      controls.enabled = true;
      controls.update();
      after?.();
    });
    syncModeButtons();
  }
  function syncModeButtons() {
    document.querySelectorAll('button[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    streetHomes.hidden = !SAMPLE || mode !== 'street';
  }
  document.querySelectorAll('button[data-mode]').forEach((b) => b.addEventListener('click', () => (b.dataset.mode === 'street' ? enterStreet() : exitStreet())));
  document.querySelectorAll('button[data-time]').forEach((b) => b.addEventListener('click', () => applyTime(b.dataset.time)));

  /** One step back: close what is open, go up from a home to its building or row, leave the street. */
  function stepBack() {
    if (!sheet.hidden) { closeSheet(); return true; }
    if (viewing) { leaveView(); return true; }
    if (state.villa) { selectRow(state.row, { fly: false }); return true; }
    if (state.row) { goHome(); return true; }
    if (state.unit) { selectBuilding(state.building, { keepFloor: true }); return true; }
    if (state.building) { goHome(); return true; }
    if (mode === 'street') { exitStreet(); return true; }
    return false;
  }
  // The Back button steps back inside the explorer; from the whole-compound view it leaves the page.
  $('#backBtn').addEventListener('click', () => {
    if (stepBack()) return;
    let fromSite = false;
    try { fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch { /* no referrer */ }
    if (fromSite && history.length > 1) history.back();
    else location.href = '/business/';
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { stepBack(); return; }
    if (mode !== 'street' || e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', 'q', 'e'].includes(k)) {
      walker.keys.add(k);
      if (k !== 'shift') walker.goal = null;
      if (k.startsWith('arrow')) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => { walker.keys.delete(e.key.toLowerCase()); if (e.key === 'Shift') walker.keys.delete('shift'); });
  addEventListener('blur', () => { walker.keys.clear(); aerialKeys.clear(); });
  const runBtn = $('#runBtn');
  runBtn.addEventListener('click', () => { walker.run = !walker.run; runBtn.setAttribute('aria-pressed', String(walker.run)); });

  // Touch stick.
  const stick = $('#stick'), knob = $('#stickKnob');
  let stickId = null;
  stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); walker.goal = null; });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
  const endStick = (e) => { if (e.pointerId !== stickId) return; stickId = null; walker.stick.x = walker.stick.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', endStick);
  stick.addEventListener('pointercancel', endStick);
  function moveStick(e) {
    const r = stick.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    walker.stick.x = x; walker.stick.y = y;
    knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
  }

  // Mini map (street mode).
  const mini = $('#mini'), mctx = mini.getContext('2d');
  mini.width = world.minimap.width; mini.height = world.minimap.height;
  const GB = world.mapBounds;
  const toMap = (x, z) => [((x - GB.x0) / (GB.x1 - GB.x0)) * mini.width, ((z - GB.z0) / (GB.z1 - GB.z0)) * mini.height];
  function drawMini() {
    mctx.drawImage(world.minimap, 0, 0);
    const [mx, my] = toMap(walker.pos.x, walker.pos.z);
    mctx.save();
    mctx.translate(mx, my);
    mctx.rotate(-walker.yaw);
    mctx.fillStyle = 'rgba(224,181,106,0.28)';
    mctx.beginPath(); mctx.moveTo(0, 0); mctx.arc(0, 0, 26, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); mctx.closePath(); mctx.fill();
    mctx.fillStyle = '#8b3f21'; mctx.strokeStyle = '#fff'; mctx.lineWidth = 2;
    mctx.beginPath(); mctx.moveTo(0, -8); mctx.lineTo(6, 6); mctx.lineTo(0, 3); mctx.lineTo(-6, 6); mctx.closePath(); mctx.fill(); mctx.stroke();
    mctx.restore();
  }
  mini.addEventListener('click', (e) => {
    const r = mini.getBoundingClientRect();
    const x = GB.x0 + ((e.clientX - r.left) / r.width) * (GB.x1 - GB.x0), z = GB.z0 + ((e.clientY - r.top) / r.height) * (GB.z1 - GB.z0);
    // Jump to the nearest free spot.
    for (let rad = 0; rad < 30; rad += 1.5) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
        const px = x + Math.cos(a) * rad, pz = z + Math.sin(a) * rad;
        if (!blocked(px, pz)) { walker.pos.set(px, EYE, pz); walker.goal = null; return; }
        if (rad === 0) break;
      }
    }
  });

  function stepWalker(dt) {
    const k = walker.keys;
    const running = k.has('shift') || walker.run;
    let f = 0, s = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('a') || k.has('q')) s -= 1;
    if (k.has('d') || k.has('e')) s += 1;
    const turn = running ? 2.4 : 1.9;
    if (k.has('arrowleft')) walker.yaw += turn * dt;
    if (k.has('arrowright')) walker.yaw -= turn * dt;
    if (walker.stick.x || walker.stick.y) {
      f -= walker.stick.y;
      walker.yaw -= walker.stick.x * 1.5 * dt;
    }
    const fx = -Math.sin(walker.yaw), fz = -Math.cos(walker.yaw);
    const rx = Math.cos(walker.yaw), rz = -Math.sin(walker.yaw);
    const indoors = SAMPLE && walker.pos.y > EYE + 0.24 && !!world.showHome
      && Math.abs(walker.pos.x - world.showHome.villa.x) < 8;
    let speed = indoors ? (running ? 3.2 : 1.7) : (running ? RUN : WALK);
    let mx = (fx * f + rx * s), mz = (fz * f + rz * s);
    if (walker.goal && !f && !s) {
      const dx = walker.goal.x - walker.pos.x, dz = walker.goal.z - walker.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.5) { walker.goal = null; marker.visible = false; }
      else {
        mx = dx / d; mz = dz / d; speed = Math.min(indoors ? speed : running ? RUN : 7, 1.5 + d * 0.8);
        // Turn smoothly to face where we are going.
        const want = Math.atan2(-mx, -mz);
        let diff = want - walker.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        walker.yaw += diff * Math.min(1, dt * 3);
      }
    }
    // Ease into and out of moving instead of jumping to full speed.
    const len = Math.hypot(mx, mz);
    const want = len > 0.01 ? new THREE.Vector2(mx, mz).multiplyScalar(speed / Math.max(1, len)) : new THREE.Vector2();
    walker.vel.lerp(want, 1 - Math.exp(-(len > 0.01 ? 7 : 11) * dt));
    if (walker.vel.lengthSq() > 0.0004) {
      const ok = move(walker.vel.x * dt, walker.vel.y * dt);
      if (!ok) walker.vel.multiplyScalar(0.5);
      if (walker.goal) { walker.stuck = ok ? 0 : walker.stuck + dt; if (walker.stuck > 0.4) { walker.goal = null; marker.visible = false; } }
      walker.bob += Math.min(walker.vel.length(), 6) * dt;
    } else walker.vel.set(0, 0);
    const y = EYE + world.walkHeight(walker.pos.x, walker.pos.z);
    walker.pos.y += (y - walker.pos.y) * (1 - Math.exp(-dt * 13));
    const bob = SAMPLE && reducedMotion.matches ? 0 : Math.sin(walker.bob * 2.1) * (SAMPLE ? 0.013 : 0.022);
    camera.position.set(walker.pos.x, walker.pos.y + bob, walker.pos.z);
    camera.quaternion.copy(poseQuat());
    world.setStreetFocus(walker.pos);
  }

  /* ── bird view: keys and buttons ───────────────────────────────────── */
  const aerialKeys = new Set();
  addEventListener('keydown', (e) => {
    if (mode !== 'aerial' || tween || !sheet.hidden || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e', '+', '=', '-', '_', 'r', 'f', 'shift'].includes(k)) {
      aerialKeys.add(k);
      stopAutoRotate();
      if (k.startsWith('arrow')) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => { aerialKeys.delete(e.key.toLowerCase()); if (e.key === 'Shift') aerialKeys.delete('shift'); });
  const offset = new THREE.Vector3(), sph = new THREE.Spherical();
  function orbit(dTheta, dPhi, zoom) {
    offset.copy(camera.position).sub(controls.target);
    sph.setFromVector3(offset);
    sph.theta += dTheta;
    sph.phi = THREE.MathUtils.clamp(sph.phi + dPhi, controls.minPolarAngle, controls.maxPolarAngle);
    sph.radius = THREE.MathUtils.clamp(sph.radius * zoom, controls.minDistance, controls.maxDistance);
    camera.position.copy(controls.target).add(offset.setFromSpherical(sph));
  }
  /* Left-drag in bird view: sideways turns round the point in the middle, up/down moves forward and
     back over the ground (drag down = go forward, like pulling the map towards you). Shift: slide. */
  function dragMove(dx, dy, slide) {
    const h = canvas.clientHeight || 800;
    const dist = camera.position.distanceTo(controls.target);
    const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const k = (dist * 1.5) / h;
    const move = fwd.multiplyScalar(dy * k);
    if (slide) move.add(right.multiplyScalar(-dx * k));
    else orbit((-dx / h) * Math.PI * 1.2, 0, 1);
    camera.position.add(move); controls.target.add(move);
    controls.dispatchEvent({ type: 'change' });
  }
  function stepAerialKeys(dt) {
    const k = aerialKeys;
    if (!k.size) return;
    const fast = k.has('shift') ? 3 : 1;
    const dist = camera.position.distanceTo(controls.target);
    let f = 0, s = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('a') || k.has('arrowleft')) s -= 1;
    if (k.has('d') || k.has('arrowright')) s += 1;
    if (f || s) {
      const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const move = fwd.multiplyScalar(f).add(right.multiplyScalar(s)).multiplyScalar(dist * 0.6 * fast * dt);
      camera.position.add(move); controls.target.add(move);
    }
    const turn = (k.has('q') ? 1 : 0) - (k.has('e') ? 1 : 0);
    const tilt = (k.has('r') ? -1 : 0) + (k.has('f') ? 1 : 0);
    const zoom = (k.has('-') || k.has('_') ? 1 : 0) - (k.has('+') || k.has('=') ? 1 : 0);
    if (zoom < 0 && dist <= controls.minDistance * 1.03) {
      const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize().multiplyScalar(14 * fast * dt);
      camera.position.add(fwd); controls.target.add(fwd);
    } else if (zoom) orbit(0, 0, Math.exp(zoom * 1.4 * fast * dt));
    if (turn || tilt) orbit(turn * 1.1 * fast * dt, tilt * 0.8 * dt, 1);
    controls.dispatchEvent({ type: 'change' });
  }
  let viewAnim = null;
  function animateOrbit(dTheta, dPhi, zoom, dur = 0.45) { viewAnim = { dTheta, dPhi, zoom: Math.log(zoom), t: 0, dur }; stopAutoRotate(); }
  function stepViewAnim(dt) {
    if (!viewAnim) return;
    const a = viewAnim, k0 = ease(a.t / a.dur);
    a.t = Math.min(a.dur, a.t + dt);
    const k = ease(a.t / a.dur) - k0;
    orbit(a.dTheta * k, a.dPhi * k, Math.exp(a.zoom * k));
    controls.dispatchEvent({ type: 'change' });
    if (a.t >= a.dur) viewAnim = null;
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    if (mode !== 'aerial') return;
    const act = b.dataset.view;
    if (act === 'in') animateOrbit(0, 0, 1 / 1.6);
    else if (act === 'out') animateOrbit(0, 0, 1.6);
    else if (act === 'left') animateOrbit(Math.PI / 4, 0, 1);
    else if (act === 'right') animateOrbit(-Math.PI / 4, 0, 1);
    else if (act === 'tilt') {
      sph.setFromVector3(offset.copy(camera.position).sub(controls.target));
      animateOrbit(0, (sph.phi > 0.5 ? controls.minPolarAngle : THREE.MathUtils.degToRad(55)) - sph.phi, 1, 0.7);
    } else if (act === 'home') { stopAutoRotate(); goHome(); homeView(); }
  }));
  renderer.domElement.addEventListener('wheel', () => stopAutoRotate(), { passive: true });

  /* Compass: shows where north is; click to face north, drag it to turn (left/right) and tilt (up/down). */
  const compass = $('#compass'), needle = compass.querySelector('svg');
  let cDrag = null;
  compass.addEventListener('pointerdown', (e) => {
    if (mode !== 'aerial' || viewing) return;
    cDrag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY };
    compass.setPointerCapture(e.pointerId);
    stopAutoRotate(); takeOver();
  });
  compass.addEventListener('pointermove', (e) => {
    if (!cDrag) return;
    orbit(-(e.clientX - cDrag.lx) * 0.012, -(e.clientY - cDrag.ly) * 0.008, 1);
    controls.dispatchEvent({ type: 'change' });
    cDrag.lx = e.clientX; cDrag.ly = e.clientY;
  });
  compass.addEventListener('pointerup', (e) => {
    if (!cDrag) return;
    const moved = Math.hypot(e.clientX - cDrag.x, e.clientY - cDrag.y);
    cDrag = null;
    if (moved > 4) return;
    sph.setFromVector3(offset.copy(camera.position).sub(controls.target));
    let d = -sph.theta; d = Math.atan2(Math.sin(d), Math.cos(d));
    animateOrbit(d, 0, 1, 0.7);
  });
  compass.addEventListener('pointercancel', () => { cDrag = null; });
  function turnNeedle() {
    sph.setFromVector3(offset.copy(camera.position).sub(controls.target));
    needle.style.transform = `rotate(${(sph.theta * 180) / Math.PI}deg)`;
  }

  /* Double-click (or double-tap) the ground to fly in closer there. */
  renderer.domElement.addEventListener('dblclick', (e) => {
    if (mode !== 'aerial' || viewing || tween) return;
    const p = pick(e);
    if (p.building || p.villa || !p.ground) return;
    stopAutoRotate();
    const t = new THREE.Vector3(THREE.MathUtils.clamp(p.ground.x, BOUND.x0, BOUND.x1), 0, THREE.MathUtils.clamp(p.ground.z, BOUND.z0, BOUND.z1));
    const off = camera.position.clone().sub(controls.target);
    const dist = Math.max(controls.minDistance * 1.6, off.length() * 0.45);
    flyTo(t.clone().add(off.setLength(dist)), t, 0.9);
  });
  function showHint(text, ms = 6500) {
    const h = $('#hint');
    h.textContent = text;
    h.classList.remove('off');
    clearTimeout(showHint.t);
    showHint.t = setTimeout(() => h.classList.add('off'), ms);
  }

  /* ── deep links (#building-3, #home-3-402, #villa-A4) ──────────────── */
  function fromHash() {
    let h = location.hash.slice(1);
    try { h = decodeURIComponent(h); } catch { /* a broken link: use it as it is */ }
    let m;
    if ((m = /^home-(\d+)-(.+)$/.exec(h))) {
      const b = byId.get(Number(m[1]));
      if (b?.units.some((u) => u.id === `${b.id}-${m[2]}`)) { selectUnit(b, `${b.id}-${m[2]}`); return true; }
    } else if ((m = /^villa-(.+)$/.exec(h))) {
      if (villaById.has(m[1])) { selectVilla(m[1]); return true; }
    } else if ((m = /^villas-(.+)$/.exec(h))) {
      if (rowVillas(m[1]).length) { selectRow(m[1]); return true; }
    } else if ((m = /^building-(\d+)$/.exec(h))) {
      if (byId.has(Number(m[1]))) { selectBuilding(Number(m[1])); return true; }
    }
    return false;
  }

  function openSampleScene() {
    if (SAMPLE_SCENE === 'street' && streetStart) {
      enterStreet(streetStart, { immediate: true, yaw: streetYaw });
      return true;
    }
    if (SAMPLE_SCENE === 'villa' && world.showHome) {
      walkShowHome();
      return true;
    }
    let openInterior;
    if (SAMPLE_SCENE === 'apartment') {
      const building = byId.get(10);
      const unit = building?.units.find((home) => home.num === '904');
      if (unit) openInterior = () => {
        selectUnit(building, unit.id);
        openTour(building, unit);
      };
    }
    if (!openInterior) return false;
    const url = new URL(location.href);
    url.searchParams.delete('scene');
    history.replaceState(null, '', url);
    // Render the map once before opening the interior, which pauses the map.
    requestAnimationFrame(openInterior);
    return true;
  }

  /* ── start ──────────────────────────────────────────────────────────── */
  renderHome();
  $('#mobileToggle').addEventListener('click', () => {
    if (SAMPLE && mode === 'street') setStreetPanel(!panel.classList.contains('open'));
    else panel.classList.toggle('open');
  });
  let autoRotate = !SAMPLE || !reducedMotion.matches;
  function stopAutoRotate() { autoRotate = false; controls.autoRotate = false; }
  controls.autoRotateSpeed = 0.35;

  loader.classList.add('off');
  setTimeout(() => loader.remove(), 900);
  const intro = () => {
    flyTo(homePos(), HOME_T, 3.4);
    const done = tween;
    const check = setInterval(() => { if (tween !== done) { clearInterval(check); if (autoRotate && mode === 'aerial' && !state.building) controls.autoRotate = true; } }, 200);
  };
  camera.lookAt(controls.target);
  if (!fromHash() && !openSampleScene()) intro();
  setTimeout(() => { if (mode === 'aerial') showHint(coarse ? 'Drag to move · Pinch to zoom · Turn two fingers or drag the compass to turn · Tap a building or villa' : 'Drag in the middle to move · Drag near the edge of the screen to turn · Scroll to zoom · Double-click to fly there', 8000); }, 3600);
  addEventListener('hashchange', fromHash);

  /* ── live availability from the Developer Suite demo (demo.livinai.app), when it shows this
     sample compound in a frame: it sends { type: 'livinai-demo-status', statuses: { id: status } } ── */
  const DEMO_ORIGINS = ['https://demo.livinai.app', 'http://localhost:8790'];
  if (SAMPLE && parent !== window) {
    addEventListener('message', (e) => {
      if (!DEMO_ORIGINS.includes(e.origin) || e.data?.type !== 'livinai-demo-status' || typeof e.data.statuses !== 'object') return;
      let changed = false;
      const apply = (home, id) => { const s = e.data.statuses[id]; if (s && STATUS[s] && home.status !== s) { home.status = s; changed = true; } };
      for (const b of world.buildings) for (const u of b.units) apply(u, u.id);
      for (const v of world.villas) apply(v, v.id);
      if (!changed) return;
      paintStatus();
      if (state.villa) selectVilla(state.villa, { fly: false });
      else if (state.unit && byId.has(state.building)) selectUnit(byId.get(state.building), state.unit, { fly: false });
      else if (state.building) selectBuilding(state.building, { keepFloor: true, fly: false });
      else if (state.row) selectRow(state.row, { fly: false });
      else renderHome();
    });
    for (const o of DEMO_ORIGINS) { try { parent.postMessage({ type: 'livinai-explorer-ready' }, o); } catch { /* another site framed us */ } }
  }

  const clock = new THREE.Clock();
  let time = 0;
  function frame() {
    requestAnimationFrame(frame);
    if (paused) return;
    const dt = Math.min(0.05, clock.getDelta());
    time += dt;
    stepTween(dt);
    if (mode === 'street' && !tween) { stepWalker(dt); drawMini(); }
    else if (!tween && !viewing) { stepAerialKeys(dt); stepViewAnim(dt); controls.update(dt); }
    if (marker.visible) { marker.userData.t += dt; marker.material.opacity = 0.55 + Math.sin(marker.userData.t * 5) * 0.35; }
    stMesh.visible = (mode === 'aerial' || showAll) && !viewing;
    // Depth precision: keep the near plane as far out as the view allows. From the air nothing is
    // within metres of the camera, and a near plane of 0.3 m there makes trims, frames and road
    // markings a few centimetres apart flicker. At eye level (street, a home's view) it stays close.
    const close = mode === 'street' || viewing || (tween && tween.kind === 'pose');
    const wantNear = close ? 0.3 : THREE.MathUtils.clamp(Math.min(camera.position.y, camera.position.distanceTo(controls.target)) * 0.06, 0.3, 8);
    if (Math.abs(camera.near - wantNear) > camera.near * 0.12) { camera.near = wantNear; camera.updateProjectionMatrix(); }
    world.update(dt, time);
    composer.render(dt);
    placePins();
    if (mode === 'aerial') turnNeedle();
  }
  frame();

  // For checking in the browser console.
  window.__compound = { world, camera, controls, renderer, state, enterStreet, exitStreet, applyTime, selectBuilding, selectUnit, selectVilla, selectRow, walker };
}

main().catch((e) => { console.error(e); fail('Something went wrong', 'Please reload the page.'); });
