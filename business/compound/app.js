/* Livinai Compound Explorer: camera, picking, panels and street walking. */
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildWorld } from './world.js';
import * as S from './site.js';
import { makeUnits, unitBox, floorName, money, STATUS } from './data.js';
import { planSVG, totalArea } from './plan.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const TOUR_URL = '/3d/?demo=apartment&embed=1';
const TOUR_DATA = '/3d/demo/apartment.json?v=2';

const coarse = matchMedia('(pointer: coarse)').matches;
const small = Math.min(innerWidth, innerHeight) < 760;
const Q = coarse && small
  ? { shadow: 2048, groundPPM: 5, maskPPM: 3, trees: 0.7, anisotropy: 4, dpr: Math.min(devicePixelRatio, 1.6), samples: 2 }
  : { shadow: 4096, groundPPM: 8, maskPPM: 4, trees: 1, anisotropy: 8, dpr: Math.min(devicePixelRatio, 2), samples: 4 };

const loader = $('#loader');
const setProgress = (text, p) => { $('#loaderText').textContent = text; $('#loaderBar').style.transform = `scaleX(${p})`; };

function fail(title, text) {
  loader.classList.remove('off');
  loader.innerHTML = `<div class="ld-box"><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="${esc(location.href)}">Reload</a></p></div>`;
}

async function main() {
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) return fail('3D is not available here', 'Open this page in an up-to-date Chrome, Safari, Edge or Firefox.');

  const host = $('#stage');
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Q.dpr);
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail('The 3D view stopped', 'Your device ran short of graphics memory. Reload the page to continue.'); });

  const tourPromise = fetch(TOUR_DATA).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let world;
  try {
    world = await buildWorld(renderer, Q, setProgress);
  } catch (e) {
    console.error(e);
    return fail('The compound could not be built', 'Please reload the page. If it keeps happening, try another browser.');
  }
  const tour = await tourPromise;
  const planArea = tour ? Math.round(totalArea(tour)) : 83;
  makeUnits(world.buildings, planArea);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const scene = world.scene;

  /* ── camera, controls, post ─────────────────────────────────────────── */
  const camera = new THREE.PerspectiveCamera(42, host.clientWidth / host.clientHeight, 0.3, 6000);
  camera.position.set(520, 420, 760);
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.085;
  controls.screenSpacePanning = false;
  controls.minDistance = 22;
  controls.maxDistance = 460;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(76);
  controls.zoomToCursor = true;
  controls.target.set(0, 0, 10);
  controls.addEventListener('change', () => {
    const t = controls.target;
    const cx = THREE.MathUtils.clamp(t.x, -175, 175), cz = THREE.MathUtils.clamp(t.z, -150, 235);
    if (cx !== t.x || cz !== t.z) { camera.position.x += cx - t.x; camera.position.z += cz - t.z; t.x = cx; t.z = cz; }
    if (camera.position.y < 2) camera.position.y = 2;
  });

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
    document.querySelectorAll('[data-time]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.time === name)));
    document.body.dataset.time = name;
  }
  applyTime('day');

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    camera.aspect = w / h;
    // On wide screens the side panel covers the right; centre the 3D view in the space left of it.
    const off = innerWidth > 860 ? ($('#panel').offsetWidth + 24) / 2 : 0;
    if (off) camera.setViewOffset(w, h, off, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host);
  resize();

  /* ── camera flights ─────────────────────────────────────────────────── */
  let tween = null;
  function flyTo(pos, target, dur = 1.5) {
    tween = { kind: 'look', p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), k: 0, dur };
    controls.enabled = false;
  }
  function flyToPose(pos, quat, dur, done) {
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
    const [nx, nz] = S.sideNormal[b.entry];
    const ang = Math.atan2(nx, nz) + 0.62;
    const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
    const dist = Math.max(b.H, b.w, b.d) * 1.45 + 34;
    const target = new THREE.Vector3(b.x, b.H * 0.4, b.z);
    const pos = target.clone().addScaledVector(dir, dist).setY(b.H * 0.4 + dist * 0.42);
    flyTo(pos, target, dur);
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
  const homePos = () => new THREE.Vector3(170, 175, 250).multiplyScalar(camera.aspect < 1 ? 1.3 : 1);
  const homeView = () => flyTo(homePos(), new THREE.Vector3(0, 0, 8), 1.8);

  /* ── selection state and highlights ─────────────────────────────────── */
  const state = { building: null, floor: null, unit: null };
  function updateHighlights() {
    const b = state.building && byId.get(state.building);
    world.highlight('building', b ? { x: b.x, y: (b.H + 1.3) / 2, z: b.z, sx: b.w + 1.4, sy: b.H + 1.3, sz: b.d + 1.4 } : null);
    world.highlight('floor', b && state.floor != null ? { x: b.x, y: state.floor * S.FLOOR_H + S.FLOOR_H / 2, z: b.z, sx: b.w + 3.6, sy: S.FLOOR_H - 0.1, sz: b.d + 3.6 } : null);
    const u = b && state.unit && b.units.find((x) => x.id === state.unit);
    world.highlight('unit', u ? unitBox(b, u) : null);
    pins.forEach((p, id) => p.classList.toggle('on', id === state.building));
  }
  function setHash() {
    const h = state.unit ? `#home-${state.unit}` : state.building ? `#building-${state.building}` : '';
    history.replaceState(null, '', h || location.pathname + location.search);
  }

  /* ── side panel ─────────────────────────────────────────────────────── */
  const panel = $('#panel'), body = $('#panelBody');
  const allUnits = () => world.buildings.flatMap((b) => b.units);
  const countAvail = (list) => list.filter((u) => u.status === 'available').length;
  const minPrice = (list) => Math.min(...list.filter((u) => u.status === 'available').map((u) => u.price));

  function renderHome() {
    const units = allUnits();
    body.innerHTML = `
      <header class="p-head">
        <span class="eyebrow">${esc(S.COMPOUND.tagline)} · ${esc(S.COMPOUND.city)}</span>
        <h1>${esc(S.COMPOUND.name)}</h1>
        <p class="p-sub">Pick a building on the map, or from the list.</p>
      </header>
      <div class="stats">
        <div><b>${world.buildings.length}</b><span>Buildings</span></div>
        <div><b>${units.length}</b><span>Homes</span></div>
        <div><b>${countAvail(units)}</b><span>Available</span></div>
      </div>
      <button class="cta-walk" type="button" data-act="street">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="4" r="1.8"/><path d="m7 21 3-6 3 2v4M10 15l1-6 4 3h3M11 9l-3 2-1 3"/></svg>
        <span><b>Walk the streets</b><small>See the compound at eye level</small></span>
      </button>
      <ul class="blist">${world.buildings.map((b) => {
        const a = countAvail(b.units), pct = Math.round((a / b.units.length) * 100);
        return `<li><button type="button" data-b="${b.id}">
          <span class="bnum">${b.id}</span>
          <span class="binfo"><b>Building ${b.id}</b><small>${b.floors} floors · ${b.units.length} homes${a ? ` · from ${money(minPrice(b.units))}` : ''}</small>
            <i class="meter"><i style="width:${pct}%"></i></i></span>
          <span class="bavail ${a ? '' : 'none'}">${a ? `${a} available` : 'Sold out'}</span>
        </button></li>`;
      }).join('')}</ul>`;
    body.querySelectorAll('[data-b]').forEach((el) => {
      el.addEventListener('click', () => selectBuilding(Number(el.dataset.b)));
      el.addEventListener('mouseenter', () => hoverBuilding(Number(el.dataset.b)));
      el.addEventListener('mouseleave', () => hoverBuilding(null));
    });
    body.querySelector('[data-act="street"]').addEventListener('click', () => enterStreet());
  }

  function renderBuilding(b) {
    const floors = [...Array(b.floors).keys()].reverse();
    const sel = state.floor;
    body.innerHTML = `
      <header class="p-head">
        <button class="back" type="button" data-act="home"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>All buildings</button>
        <h1>Building ${b.id}</h1>
        <p class="p-sub">${b.floors} floors · ${b.units.length} homes · ${countAvail(b.units)} available</p>
      </header>
      <div class="stack" role="grid" aria-label="Homes by floor">
        ${floors.map((f) => `<div class="srow ${sel === f ? 'on' : ''}" role="row">
          <button class="sfl" type="button" data-f="${f}" aria-label="${floorName(f)}">${floorName(f, true)}</button>
          ${b.units.filter((u) => u.floor === f).map((u) => `<button class="scell s-${u.status} ${state.unit === u.id ? 'on' : ''}" type="button" data-u="${u.id}" aria-label="Home ${u.num}, ${STATUS[u.status].label}">${u.num}</button>`).join('')}
        </div>`).join('')}
      </div>
      <div class="legend">${Object.values(STATUS).map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
      ${sel != null ? floorList(b, sel) : '<p class="hint-row">Tap a floor number to see its homes, or tap a home.</p>'}`;
    body.querySelector('[data-act="home"]').addEventListener('click', () => goHome());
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
        <span class="uname"><b>Home ${u.num}</b><small>${u.beds} bedroom · ${u.area} m² · ${u.view}</small></span>
        <span class="uright"><span class="pill s-${u.status}">${STATUS[u.status].label}</span>${u.status !== 'sold' ? `<small>${money(u.price)}</small>` : ''}</span>
      </button></li>`).join('')}</ul>`;
  }

  function renderUnit(b, u) {
    const plan = tour ? planSVG(tour, { mirror: u.mirror, title: `Floor plan of home ${u.num}` }) : '<p class="hint-row">The floor plan could not load.</p>';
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
        <button class="btn primary" type="button" data-act="tour"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/></svg>Walk inside in 3D</button>
        <button class="btn" type="button" data-act="locate">Show it on the building</button>
      </div>
      <p class="note">Sample data. In this demo every home uses the same sample plan.</p>`;
    body.querySelector('[data-act="building"]').addEventListener('click', () => selectBuilding(b.id, { keepFloor: true }));
    body.querySelector('[data-act="tour"]').addEventListener('click', () => openTour(b, u));
    body.querySelector('[data-act="locate"]').addEventListener('click', () => { if (mode === 'street') exitStreet(() => viewUnit(b, u)); else viewUnit(b, u); });
    body.querySelector('[data-act="plan"]').addEventListener('click', () => openPlan(b, u, plan));
  }

  function showPanel() { panel.classList.add('open'); }
  function goHome() {
    Object.assign(state, { building: null, floor: null, unit: null });
    updateHighlights(); setHash(); renderHome();
    if (mode === 'aerial') homeView();
  }
  function selectBuilding(id, { keepFloor = false, fly = true } = {}) {
    const b = byId.get(id);
    if (!b) return;
    const same = state.building === id;
    state.building = id;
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
    Object.assign(state, { building: b.id, floor: u.floor, unit: id });
    updateHighlights(); setHash(); renderUnit(b, u); showPanel();
    body.scrollTop = 0;
    if (fly && mode === 'aerial') viewUnit(b, u);
  }

  /* ── floor plan and 3D tour overlays ────────────────────────────────── */
  const sheet = $('#sheet'), sheetBody = $('#sheetBody');
  let paused = false, lastFocus = null;
  function openSheet(html, label) {
    lastFocus = document.activeElement;
    sheetBody.innerHTML = html;
    sheet.setAttribute('aria-label', label);
    sheet.hidden = false;
    $('#sheetClose').focus();
  }
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    sheetBody.innerHTML = '';
    paused = false;
    lastFocus?.focus?.();
  }
  $('#sheetClose').addEventListener('click', closeSheet);
  function openPlan(b, u, plan) {
    openSheet(`<div class="sheet-head"><b>Home ${esc(u.num)}</b><span>Building ${b.id} · ${floorName(u.floor)} · ${u.area} m²</span></div><div class="sheet-plan">${plan}</div>`, `Floor plan of home ${u.num}`);
  }
  function openTour(b, u) {
    paused = true;
    openSheet(`<div class="sheet-head"><b>Home ${esc(u.num)} · 3D walkthrough</b><span>Building ${b.id} · ${floorName(u.floor)} · Sample interior</span></div>
      <iframe class="tour" src="${TOUR_URL}" title="3D walkthrough of home ${esc(u.num)}" allow="fullscreen; xr-spatial-tracking" allowfullscreen></iframe>`, `3D walkthrough of home ${u.num}`);
  }

  /* ── building pins ──────────────────────────────────────────────────── */
  const pinsEl = $('#pins');
  const pins = new Map();
  for (const b of world.buildings) {
    const a = countAvail(b.units);
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pin';
    el.innerHTML = `<b>${b.id}</b><span>${a ? `${a} available` : 'Sold out'}</span>`;
    el.setAttribute('aria-label', `Building ${b.id}, ${a} homes available`);
    el.addEventListener('click', (e) => { e.stopPropagation(); selectBuilding(b.id); });
    el.addEventListener('mouseenter', () => hoverBuilding(b.id));
    el.addEventListener('mouseleave', () => hoverBuilding(null));
    pinsEl.appendChild(el);
    pins.set(b.id, el);
  }
  const v3 = new THREE.Vector3();
  function placePins() {
    const w = host.clientWidth, h = host.clientHeight;
    for (const b of world.buildings) {
      const el = pins.get(b.id);
      v3.set(b.x, b.H + 3.2, b.z);
      const dist = camera.position.distanceTo(v3);
      v3.project(camera);
      const show = v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1 && (mode === 'aerial' || dist < 130) && !(tween && tween.kind === 'pose');
      el.style.visibility = show ? 'visible' : 'hidden';
      if (show) {
        el.style.transform = `translate(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px) translate(-50%, -100%)`;
        el.style.zIndex = String(1000 - Math.round(dist));
      }
    }
  }

  /* ── picking ────────────────────────────────────────────────────────── */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hits = world.buildings.map((b) => b.hit);
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(hits, false)[0];
    const ground = new THREE.Vector3();
    const gp = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ground);
    return { building: hit ? hit.object.userData.buildingId : null, dist: hit ? hit.distance : Infinity, ground: gp ? ground : null, groundDist: gp ? ray.ray.origin.distanceTo(ground) : Infinity };
  }
  let hovered = null;
  function hoverBuilding(id) {
    if (hovered === id) return;
    hovered = id;
    const b = id && byId.get(id);
    world.highlight('hover', b && id !== state.building ? { x: b.x, y: (b.H + 1.3) / 2, z: b.z, sx: b.w + 1.2, sy: b.H + 1.3, sz: b.d + 1.2 } : null);
    renderer.domElement.style.cursor = id ? 'pointer' : '';
    pins.forEach((p, k) => p.classList.toggle('hover', k === id));
  }

  const canvas = renderer.domElement;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, lx: e.clientX, ly: e.clientY };
    if (mode === 'street' && e.pointerType !== 'mouse' || (mode === 'street' && e.button === 0)) {
      canvas.setPointerCapture(e.pointerId);
    }
    stopAutoRotate();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (mode === 'street' && down && down.id === e.pointerId) {
      walker.yaw -= (e.clientX - down.lx) * 0.0042;
      walker.pitch = THREE.MathUtils.clamp(walker.pitch - (e.clientY - down.ly) * 0.0035, -1.15, 1.15);
      down.lx = e.clientX; down.ly = e.clientY;
      return;
    }
    if (e.pointerType === 'mouse' && !down && !tween) {
      const p = pick(e);
      hoverBuilding(p.building && (mode === 'aerial' || p.dist < 140) ? p.building : null);
    }
  });
  const endPointer = (e) => {
    if (!down || down.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 450;
    down = null;
    if (moved > 7 || !quick || e.type === 'pointercancel') return;
    const p = pick(e);
    if (mode === 'aerial') {
      if (p.building) selectBuilding(p.building);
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
  const walker = { pos: new THREE.Vector3(-11.5, EYE, 134), yaw: 0, pitch: 0.02, keys: new Set(), goal: null, stick: { x: 0, y: 0 }, bob: 0, stuck: 0 };
  const R = 0.35;
  const blocked = (x, z) => {
    const G = S.GROUND;
    if (x < G.x0 + 2 || x > G.x1 - 2 || z < G.z0 + 2 || z > G.z1 - 2) return true;
    return world.colliders.some((c) => x > c.x0 - R && x < c.x1 + R && z > c.z0 - R && z < c.z1 + R);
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
  function showMarker(p) { marker.position.set(p.x, 0.06, p.z); marker.visible = true; marker.userData.t = 0; }

  function enterStreet(at) {
    if (mode === 'street') return;
    closeSheet();
    hoverBuilding(null);
    if (at) { walker.pos.set(at.x, EYE, at.z); }
    walker.goal = null;
    controls.enabled = false;
    document.body.dataset.mode = 'street';
    mode = 'street';
    world.setStreetFocus(walker.pos);
    flyToPose(walker.pos, poseQuat(), 2.2, () => {
      $('#hint').textContent = coarse ? 'Drag to look around · Use the stick to walk · Tap the ground to go there' : 'Drag to look around · W A S D or arrow keys to walk · Click the ground to go there';
      $('#hint').classList.remove('off');
      setTimeout(() => $('#hint').classList.add('off'), 7000);
    });
    syncModeButtons();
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
    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  }
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => (b.dataset.mode === 'street' ? enterStreet() : exitStreet())));
  document.querySelectorAll('[data-time]').forEach((b) => b.addEventListener('click', () => applyTime(b.dataset.time)));

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!sheet.hidden) return closeSheet();
      if (state.unit) return selectBuilding(state.building, { keepFloor: true });
      if (state.building) return goHome();
      if (mode === 'street') return exitStreet();
      return;
    }
    if (mode !== 'street' || e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', 'q', 'e'].includes(k)) {
      walker.keys.add(k);
      walker.goal = null;
      if (k.startsWith('arrow')) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => walker.keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => walker.keys.clear());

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
    mctx.fillStyle = '#164a37'; mctx.strokeStyle = '#fff'; mctx.lineWidth = 2;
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
    const run = k.has('shift') ? 2.2 : 1;
    let f = 0, s = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('a') || k.has('q')) s -= 1;
    if (k.has('d') || k.has('e')) s += 1;
    if (k.has('arrowleft')) walker.yaw += 1.9 * dt;
    if (k.has('arrowright')) walker.yaw -= 1.9 * dt;
    if (walker.stick.x || walker.stick.y) {
      f -= walker.stick.y;
      walker.yaw -= walker.stick.x * 1.5 * dt;
    }
    const fx = -Math.sin(walker.yaw), fz = -Math.cos(walker.yaw);
    const rx = Math.cos(walker.yaw), rz = -Math.sin(walker.yaw);
    let speed = 3.4 * run, mx = (fx * f + rx * s), mz = (fz * f + rz * s);
    if (walker.goal && !f && !s) {
      const dx = walker.goal.x - walker.pos.x, dz = walker.goal.z - walker.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.5) { walker.goal = null; marker.visible = false; }
      else {
        mx = dx / d; mz = dz / d; speed = Math.min(5.5, 1.5 + d * 0.6);
        // Turn smoothly to face where we are going.
        const want = Math.atan2(-mx, -mz);
        let diff = want - walker.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        walker.yaw += diff * Math.min(1, dt * 3);
      }
    }
    const len = Math.hypot(mx, mz);
    if (len > 0.01) {
      const step = (speed * dt) / Math.max(1, len);
      const ok = move(mx * step, mz * step);
      if (walker.goal) { walker.stuck = ok ? 0 : walker.stuck + dt; if (walker.stuck > 0.4) { walker.goal = null; marker.visible = false; } }
      walker.bob += speed * dt;
    }
    camera.position.set(walker.pos.x, EYE + Math.sin(walker.bob * 2.1) * 0.022, walker.pos.z);
    camera.quaternion.copy(poseQuat());
    world.setStreetFocus(walker.pos);
  }

  /* ── deep links (#building-3, #home-3-402) ──────────────────────────── */
  function fromHash() {
    const h = location.hash.slice(1);
    let m;
    if ((m = /^home-(\d+)-(\w+)$/.exec(h))) {
      const b = byId.get(Number(m[1]));
      if (b) { selectUnit(b, `${b.id}-${m[2]}`); return true; }
    } else if ((m = /^building-(\d+)$/.exec(h))) {
      if (byId.has(Number(m[1]))) { selectBuilding(Number(m[1])); return true; }
    }
    return false;
  }

  /* ── start ──────────────────────────────────────────────────────────── */
  renderHome();
  $('#mobileToggle').addEventListener('click', () => panel.classList.toggle('open'));
  let autoRotate = true;
  function stopAutoRotate() { autoRotate = false; controls.autoRotate = false; }
  controls.autoRotateSpeed = 0.35;

  loader.classList.add('off');
  setTimeout(() => loader.remove(), 900);
  const intro = () => {
    flyTo(homePos(), new THREE.Vector3(0, 0, 8), 3.4);
    const done = tween;
    const check = setInterval(() => { if (tween !== done) { clearInterval(check); if (autoRotate && mode === 'aerial' && !state.building) controls.autoRotate = true; } }, 200);
  };
  camera.lookAt(controls.target);
  if (!fromHash()) intro();
  addEventListener('hashchange', fromHash);

  const clock = new THREE.Clock();
  let time = 0;
  function frame() {
    requestAnimationFrame(frame);
    if (paused) return;
    const dt = Math.min(0.05, clock.getDelta());
    time += dt;
    stepTween(dt);
    if (mode === 'street' && !tween) { stepWalker(dt); drawMini(); }
    else if (!tween) controls.update(dt);
    if (marker.visible) { marker.userData.t += dt; marker.material.opacity = 0.55 + Math.sin(marker.userData.t * 5) * 0.35; }
    world.update(dt, time);
    composer.render(dt);
    placePins();
  }
  frame();

  // For checking in the browser console.
  window.__compound = { world, camera, controls, renderer, state, enterStreet, exitStreet, applyTime, selectBuilding, selectUnit, walker };
}

main().catch((e) => { console.error(e); fail('Something went wrong', 'Please reload the page.'); });
