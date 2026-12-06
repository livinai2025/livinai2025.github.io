/* Livinai 3D Plan Builder: a floor plan picture becomes a furnished 3D home.
   The plan is measured and sent exactly as the Livinai app sends it (./kit is generated from the
   app's own code by scripts/build-web-plan-kit.mjs), so it builds the same home, opens in the app
   too, and can be used for a home type in the Compound Editor. */
import {
  LEGACY_SHEET_WIDTH, PLAN_PIXELS_PER_METER, SHEET_WIDTH, SHEET_HEIGHT, GRID_METERS, ROOM_TINTS, OPENING_SPECS, OPENING_VARIANTS,
  roomTintIndices, openingDefaults, variantForWidth, openingOnNearestWall, snapOpeningToNearestWall, planProblems,
  polygonCentroid, pointInPolygon, roomFloorArea,
} from './kit/planCanvas.js';
import { pixelsPerMeterForTotal, pixelsPerMeterForWidth, roomInsideSize } from './kit/roomSizes.js';
import { ROOM_TYPES, DEFAULT_ROOM_SEQUENCE, WALKTHROUGH_STYLES, HOME_PALETTES, DEFAULT_WALKTHROUGH_SETTINGS, buildLayout } from './kit/walkthroughScene.js';
import { LIVINAI_WEB_RENDERER_REVISION, CANVAS_RATIO, planReading } from './kit/app.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qs = new URLSearchParams(location.search);
const COMPOUND = (qs.get('compound') || '').match(/^[a-f0-9]{24}$/i)?.[0] || null;
const FOR = (qs.get('for') || '').match(/^(home\.\d+|villa\.\d+|vfloor\.\d+\.\d+)$/)?.[0] || null;
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const apiParam = LOCAL && qs.get('api') ? `api=${encodeURIComponent(qs.get('api'))}` : '';
const r2 = (n) => Math.round(n * 100) / 100;
const tidy = (n) => Math.round(n * 1000) / 1000;
/** The size each tool starts on: the everyday one. */
const DEFAULT_VARIANT = { door: 'Single', window: 'Standard', balcony: 'French', wallOpening: 'Cased opening' };
const KINDS = [['door', 'Door'], ['window', 'Window'], ['balcony', 'Balcony door'], ['wallOpening', 'Opening']];

const S = {
  step: 0, image: null, imgW: 0, imgH: 0, aspect: CANVAS_RATIO, frame: null, display: null,
  rooms: [], configs: [], openings: [], ppm: PLAN_PIXELS_PER_METER, scaleSource: 'estimated', scaleByPerson: false,
  sel: null, tool: 'door', variant: null, style: 'Modern', palette: DEFAULT_WALKTHROUGH_SETTINGS.palette,
  view: { cx: LEGACY_SHEET_WIDTH / 2, cy: 300, k: 1 }, clientId: null, plan: null, drawing: null,
};

let toastT;
const say = (m, ms = 3600) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); };
const veil = (text, sub = '') => { $('#veil').hidden = !text; $('#veilText').textContent = text || ''; $('#veilSub').textContent = sub; };
const wt = (path, opts = {}) => Biz.call(path, { ...opts, base: '/api/walkthrough' });

/* ── upload and detection ─────────────────────────────────────────────── */
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('A helper could not load. Check your connection.')); document.head.appendChild(s); });
async function fileToCanvas(file) {
  if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) {
    if (!window.pdfjsLib) {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await pdf.getPage(1);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(2400 / Math.max(v1.width, v1.height), 5) });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That picture could not be opened. Try a JPG, PNG or PDF.')); i.src = url; });
    const s = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
/** The photo's place on the sheet, as the app draws it: the old sheet's width, centred. */
function placePhoto(w, h) {
  S.imgW = w; S.imgH = h;
  S.aspect = Math.max(CANVAS_RATIO, Math.min(3, h / w));
  const photoHeight = Math.round(LEGACY_SHEET_WIDTH * S.aspect);
  S.frame = { x: 0, y: 0, width: LEGACY_SHEET_WIDTH, height: photoHeight };
  const s = Math.min(S.frame.width / w, S.frame.height / h);
  S.display = { x: (S.frame.width - w * s) / 2, y: (S.frame.height - h * s) / 2, w: w * s, h: h * s };
}
const segmentOf = (o) => (Array.isArray(o) && Array.isArray(o[0]) ? o.slice(0, 2) : Array.isArray(o?.points) ? o.points.slice(0, 2) : null);
async function handleFile(file) {
  if (!file) return;
  if (file.size > 40 * 1024 * 1024) { say('That file is too large. Use one under 40 MB.'); return; }
  veil('Reading your floor plan…', 'Finding the rooms takes up to a minute.');
  try {
    const canvas = await fileToCanvas(file);
    S.image = canvas.toDataURL('image/jpeg', 0.9);
    placePhoto(canvas.width, canvas.height);
    if (!S.clientId) S.clientId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if ($('#title').value === 'New 3D plan') $('#title').value = file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'New 3D plan';
    $('#drop').hidden = true; $('#zoom').hidden = false;
    fit();
    let data;
    try {
      data = await Biz.call('/detect', { method: 'POST', base: '/api/floorplans', body: { image: S.image.split(',')[1], mimeType: 'image/jpeg' } });
    } catch (e) {
      if (e.status === 401) throw e;
      S.rooms = []; S.configs = []; S.openings = [];
      say(`${e.message || 'No rooms were found.'} Draw the rooms with the Room tool instead.`, 7000);
      goStep(1); return;
    }
    const reading = planReading(data, S.frame, null);
    S.ppm = reading.pixelsPerMeter;
    S.scaleSource = data.scaleSource === 'printed' ? 'printed' : 'estimated';
    S.scaleByPerson = false;
    S.rooms = reading.rooms.map((room) => room.map((p) => p.map(tidy)));
    const labels = Array.isArray(data.roomLabels) ? data.roomLabels : [];
    S.configs = S.rooms.map((_, i) => (labels[i]?.roomType ? { name: labels[i].name || labels[i].roomType, roomType: labels[i].roomType } : { name: `Room ${i + 1}`, roomType: '' }));
    // Doors the detector found, put on the nearest wall. They are a start: check them in step 3.
    S.openings = [];
    for (const [kind, list] of [['door', data.doors], ['window', data.windows], ['balcony', data.balconies], ['wallOpening', data.wallOpenings]]) {
      for (const o of list || []) {
        const seg = segmentOf(o); if (!seg) continue;
        const placed = snapOpeningToNearestWall(seg.map(reading.toDisplay), S.rooms, kind, S.ppm);
        if (!placed) continue;
        const meters = Math.hypot(placed[1][0] - placed[0][0], placed[1][1] - placed[0][1]) / S.ppm;
        S.openings.push({ kind, points: placed, ...openingDefaults(kind, variantForWidth(kind, meters)) });
      }
    }
    say(`${S.rooms.length} rooms found. Check their names and the size.`);
    goStep(1);
  } catch (e) {
    if (e.status === 401) { Biz.signOut(); return gate('signin'); }
    say(e.message, 6000);
    if (!S.rooms.length && !S.image) { $('#drop').hidden = false; $('#zoom').hidden = true; }
  } finally { veil(null); }
}
$('#file').addEventListener('change', () => { const f = $('#file').files[0]; $('#file').value = ''; handleFile(f); });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } });

/* ── drawing ──────────────────────────────────────────────────────────── */
const svg = $('#svg'), board = $('#board');
const vb = () => { const W = board.clientWidth || 800, H = board.clientHeight || 600, k = S.view.k; return { x: S.view.cx - W / 2 / k, y: S.view.cy - H / 2 / k, w: W / k, h: H / k }; };
const toSheet = (e) => { const r = svg.getBoundingClientRect(), v = vb(); return [v.x + ((e.clientX - r.left) / r.width) * v.w, v.y + ((e.clientY - r.top) / r.height) * v.h]; };
function fit() {
  if (!S.frame) return;
  const pts = S.rooms.flat();
  let x0 = 0, x1 = S.frame.width, y0 = 0, y1 = S.frame.height;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const W = board.clientWidth || 800, H = board.clientHeight || 600;
  S.view = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: Math.min(W / (x1 - x0 + 40), H / (y1 - y0 + 40)) };
  draw();
}
new ResizeObserver(() => draw()).observe(board);
const poly = (pts) => pts.map((p) => p.join(',')).join(' ');
function draw() {
  if (!S.frame) { svg.innerHTML = ''; return; }
  const v = vb(), k = S.view.k, px = (n) => n / k, out = [];
  svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
  out.push(`<rect x="${v.x}" y="${v.y}" width="${v.w}" height="${v.h}" fill="#eef0ea"/>`);
  out.push(`<rect x="0" y="0" width="${S.frame.width}" height="${S.frame.height}" fill="#fff"/>`);
  if (S.image) out.push(`<image href="${S.image}" x="${S.display.x}" y="${S.display.y}" width="${S.display.w}" height="${S.display.h}" opacity="${S.step >= 3 ? 0.35 : 0.85}" pointer-events="none"/>`);
  const tints = roomTintIndices(S.rooms);
  S.rooms.forEach((room, i) => {
    const t = ROOM_TINTS[tints[i] % ROOM_TINTS.length], on = S.sel?.room === i;
    out.push(`<polygon points="${poly(room)}" fill="${t.fill}" stroke="${on ? '#e0b56a' : t.stroke}" stroke-width="${px(on ? 3 : 2)}" data-room="${i}" style="cursor:pointer"/>`);
    const c = polygonCentroid(room), cfg = S.configs[i] || {};
    out.push(`<text x="${c[0]}" y="${c[1]}" font-size="${px(12)}" text-anchor="middle" fill="#3a2e27" font-weight="600" pointer-events="none">${esc(cfg.name || `Room ${i + 1}`)}<tspan x="${c[0]}" dy="${px(14)}" font-weight="400" fill="#6b5d54">${r2(roomFloorArea(room, S.ppm))} m²</tspan></text>`);
    if (on && S.step === 1) room.forEach((p, j) => out.push(`<circle cx="${p[0]}" cy="${p[1]}" r="${px(6)}" fill="#fff" stroke="#8b3f21" stroke-width="${px(2)}" data-corner="${j}" style="cursor:grab"/>`));
  });
  if (S.step >= 2 || S.openings.length) S.openings.forEach((o, i) => {
    const on = S.sel?.opening === i, color = OPENING_SPECS[o.kind]?.color || '#AE6740';
    out.push(`<line x1="${o.points[0][0]}" y1="${o.points[0][1]}" x2="${o.points[1][0]}" y2="${o.points[1][1]}" stroke="${color}" stroke-width="${px(on ? 9 : 7)}" stroke-linecap="round" data-opening="${i}" style="cursor:pointer"/>`);
    if (on) out.push(`<line x1="${o.points[0][0]}" y1="${o.points[0][1]}" x2="${o.points[1][0]}" y2="${o.points[1][1]}" stroke="#e0b56a" stroke-width="${px(2)}" pointer-events="none"/>`);
  });
  if (S.drawing) { const d = S.drawing; out.push(`<rect x="${Math.min(d.a[0], d.b[0])}" y="${Math.min(d.a[1], d.b[1])}" width="${Math.abs(d.b[0] - d.a[0])}" height="${Math.abs(d.b[1] - d.a[1])}" fill="rgba(224,181,106,.25)" stroke="#a9844f" stroke-width="${px(2)}" pointer-events="none"/><text x="${Math.max(d.a[0], d.b[0]) + px(6)}" y="${Math.min(d.a[1], d.b[1]) - px(6)}" font-size="${px(11)}" fill="#76582f">${r2(Math.abs(d.b[0] - d.a[0]) / S.ppm)} × ${r2(Math.abs(d.b[1] - d.a[1]) / S.ppm)} m</text>`); }
  svg.innerHTML = out.join('');
}
const snapM = (n) => Math.round(n / (S.ppm * 0.1)) * (S.ppm * 0.1);
let drag = null;
svg.addEventListener('pointerdown', (e) => {
  if (!S.frame) return;
  try { svg.setPointerCapture(e.pointerId); } catch { /* not a real pointer */ }
  const p = toSheet(e), t = e.target;
  if (e.button === 1 || e.button === 2) { drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: S.view.cx, cy: S.view.cy }; return; }
  if (S.step === 1) {
    const corner = t.closest?.('[data-corner]');
    if (corner && S.sel?.room != null) { drag = { mode: 'corner', i: S.sel.room, j: Number(corner.dataset.corner) }; return; }
    if (S.roomTool) { drag = { mode: 'newroom' }; S.drawing = { a: [snapM(p[0]), snapM(p[1])], b: [snapM(p[0]), snapM(p[1])] }; return; }
    const room = t.closest?.('[data-room]');
    if (room) { S.sel = { room: Number(room.dataset.room) }; draw(); renderSide(); $(`[data-ri="${S.sel.room}"] input`)?.focus(); return; }
  }
  if (S.step === 2) {
    const op = t.closest?.('[data-opening]');
    if (op) { S.sel = { opening: Number(op.dataset.opening) }; drag = { mode: 'opening', i: S.sel.opening, moved: false }; draw(); renderSide(); return; }
    // Place a new door or window on the nearest wall.
    const variant = (OPENING_VARIANTS[S.tool] || []).find((x) => x.label === S.variant) || OPENING_VARIANTS[S.tool][0];
    const placed = openingOnNearestWall(p, S.rooms, variant.meters * S.ppm, S.ppm * GRID_METERS * 3);
    if (placed) { S.openings.push({ kind: S.tool, points: placed, ...openingDefaults(S.tool, variant.label) }); S.sel = { opening: S.openings.length - 1 }; draw(); renderSide(); return; }
  }
  if (S.sel) { S.sel = null; draw(); renderSide(); }
  drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: S.view.cx, cy: S.view.cy };
});
svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const p = toSheet(e);
  if (drag.mode === 'pan') { S.view.cx = drag.cx - (e.clientX - drag.sx) / S.view.k; S.view.cy = drag.cy - (e.clientY - drag.sy) / S.view.k; draw(); return; }
  if (drag.mode === 'corner') { S.rooms[drag.i][drag.j] = [tidy(snapM(p[0])), tidy(snapM(p[1]))]; draw(); return; }
  if (drag.mode === 'newroom') { S.drawing.b = [snapM(p[0]), snapM(p[1])]; draw(); return; }
  if (drag.mode === 'opening') {
    const o = S.openings[drag.i], w = Math.hypot(o.points[1][0] - o.points[0][0], o.points[1][1] - o.points[0][1]);
    const placed = openingOnNearestWall(p, S.rooms, w, S.ppm * GRID_METERS * 3, Math.max(2, S.ppm * 0.05));
    if (placed) { o.points = placed; drag.moved = true; draw(); }
  }
});
function endDrag() {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.mode === 'newroom') {
    const { a, b } = S.drawing; S.drawing = null;
    const w = Math.abs(b[0] - a[0]) / S.ppm, h = Math.abs(b[1] - a[1]) / S.ppm;
    if (w >= 1 && h >= 1) {
      const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      S.rooms.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((q) => q.map(tidy)));
      S.configs.push({ name: `Room ${S.rooms.length}`, roomType: DEFAULT_ROOM_SEQUENCE[(S.rooms.length - 1) % DEFAULT_ROOM_SEQUENCE.length] });
      S.sel = { room: S.rooms.length - 1 }; S.roomTool = false;
    } else say('Drag a bigger box: rooms are at least 1 m across.');
    draw(); renderSide();
  }
  if (d.mode === 'corner') renderSide();
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('contextmenu', (e) => e.preventDefault());
svg.addEventListener('wheel', (e) => { e.preventDefault(); const p = toSheet(e), f = Math.exp(-e.deltaY * 0.0015), k = Math.min(20, Math.max(0.1, S.view.k * f)), real = k / S.view.k; S.view.cx = p[0] + (S.view.cx - p[0]) / real; S.view.cy = p[1] + (S.view.cy - p[1]) / real; S.view.k = k; draw(); }, { passive: false });
$$('[data-zoom]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.zoom === 'fit') fit(); else { S.view.k *= b.dataset.zoom === 'in' ? 1.4 : 1 / 1.4; draw(); } }));
addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); removeSelected(); }
  if (e.key === 'Escape') { S.sel = null; S.roomTool = false; S.drawing = null; draw(); renderSide(); }
});
function removeSelected() {
  if (S.sel?.room != null) { S.rooms.splice(S.sel.room, 1); S.configs.splice(S.sel.room, 1); }
  else if (S.sel?.opening != null) S.openings.splice(S.sel.opening, 1);
  S.sel = null; draw(); renderSide();
}

/* ── checks ───────────────────────────────────────────────────────────── */
const totalArea = () => S.rooms.reduce((n, r) => n + roomFloorArea(r, S.ppm), 0);
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)); }
/** Rooms with no door or opening into them (by the same 0.5 m reach the app uses). */
function roomsWithoutWayIn() {
  const reach = S.ppm * 0.5;
  return S.rooms.map((room, i) => {
    const has = S.openings.some((o) => ['door', 'wallOpening', 'balcony'].includes(o.kind) && (() => {
      const m = [(o.points[0][0] + o.points[1][0]) / 2, (o.points[0][1] + o.points[1][1]) / 2];
      return room.some((p, j) => segDist(m, p, room[(j + 1) % room.length]) <= reach);
    })());
    return has ? -1 : i;
  }).filter((i) => i >= 0);
}
function problems() {
  const out = [];
  const { overlaps, crossed } = planProblems(S.rooms, S.ppm);
  overlaps.forEach(([a, b]) => out.push(`${S.configs[a]?.name || `Room ${a + 1}`} overlaps ${S.configs[b]?.name || `Room ${b + 1}`}.`));
  crossed.forEach((i) => out.push(`${S.configs[i]?.name || `Room ${i + 1}`} crosses itself. Move its corners.`));
  return out;
}

/* ── side panel per step ──────────────────────────────────────────────── */
function goStep(n) {
  S.step = n; S.sel = null; S.roomTool = false;
  $$('.steps [data-step]').forEach((b) => { const i = Number(b.dataset.step); b.setAttribute('aria-selected', String(i === n)); b.disabled = !S.frame || (i > 0 && !S.frame) || (i >= 2 && !S.rooms.length); });
  draw(); renderSide();
}
$$('.steps [data-step]').forEach((b) => b.addEventListener('click', () => { if (!b.disabled) goStep(Number(b.dataset.step)); }));
function hint(text) { const h = $('#hint'); h.hidden = !text; h.textContent = text || ''; }

function renderSide() {
  const side = $('#side');
  if (S.step === 0) {
    hint('');
    side.innerHTML = `<h2>Upload a floor plan</h2><p class="sub">We find the rooms and their sizes for you. Then you check them, add doors and windows, and build the 3D home.</p>
      <ol class="note" style="margin:0;padding:10px 12px 10px 28px;display:grid;gap:4px"><li>One home per picture, seen from above.</li><li>Clear walls and room names help.</li><li>Printed sizes (like 4.20 × 3.60) give exact metres.</li></ol>
      ${S.frame ? `<div class="foot"><button class="btn" type="button" data-act="replace">Use another picture</button><button class="btn primary" type="button" data-go="1">Check the rooms</button></div>` : '<div class="foot"><button class="btn primary" type="button" data-act="replace">Choose a floor plan</button></div>'}`;
    return;
  }
  if (S.step === 1) {
    hint(S.roomTool ? 'Drag a box over a room that is missing.' : S.sel?.room != null ? 'Drag the white corners to fit the walls. Delete removes the room.' : 'Click a room to select it.');
    const tints = roomTintIndices(S.rooms), probs = problems(), area = totalArea();
    side.innerHTML = `<h2>Check the rooms</h2><p class="sub">Name each room and pick what it is. The 3D home is furnished for each room's use.</p>
      <ul class="rooms">${S.rooms.map((room, i) => { const c = S.configs[i] || {}, t = ROOM_TINTS[tints[i] % ROOM_TINTS.length], size = roomInsideSize(room, S.ppm); return `<li class="room${S.sel?.room === i ? ' on' : ''}" data-ri="${i}">
        <span class="dot" style="background:${t.stroke}"></span><input data-name value="${esc(c.name)}" maxlength="40" aria-label="Room name">
        <select data-type class="${c.roomType ? '' : 'need'}" aria-label="Room type"><option value="">Choose…</option>${ROOM_TYPES.map((x) => `<option ${x === c.roomType ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <button class="x" type="button" data-del="${i}" aria-label="Remove room">×</button>
        <small>${r2(roomFloorArea(room, S.ppm))} m² · ${r2(size.width)} × ${r2(size.depth)} m inside</small></li>`; }).join('') || '<li class="note">No rooms yet. Draw them with "Add a room".</li>'}</ul>
      <div class="foot" style="margin-top:10px"><button class="btn sm" type="button" data-act="addroom">${S.roomTool ? 'Drag on the plan…' : 'Add a room'}</button></div>
      <div class="sect"><h3>Size</h3>
        <p class="sub" style="margin-bottom:8px">Total <b>${r2(area)} m²</b> · ${S.scaleByPerson ? 'set by you' : S.scaleSource === 'printed' ? 'read from the sizes on the plan' : 'estimated'}</p>
        <div class="row"><label class="f">Real total area (m²)<input data-total inputmode="decimal" placeholder="${Math.round(area)}"></label><button class="btn sm" type="button" data-act="settotal">Set</button></div>
        ${S.scaleSource !== 'printed' && !S.scaleByPerson ? '<p class="note" style="margin-top:8px">Sizes are estimated. Type the home\'s real total area so rooms and furniture are the right size.</p>' : ''}
      </div>
      ${probs.length ? `<div class="sect">${probs.map((p) => `<p class="warn">${esc(p)}</p>`).join('')}</div>` : ''}
      <div class="foot"><button class="btn" type="button" data-go="0">Back</button><button class="btn primary" type="button" data-go="2" ${S.rooms.length ? '' : 'disabled'}>Doors and windows</button></div>`;
    return;
  }
  if (S.step === 2) {
    const variants = OPENING_VARIANTS[S.tool];
    if (!variants.some((x) => x.label === S.variant)) S.variant = (variants.find((x) => x.label === DEFAULT_VARIANT[S.tool]) || variants[0]).label;
    const o = S.sel?.opening != null ? S.openings[S.sel.opening] : null;
    const missing = roomsWithoutWayIn();
    hint(o ? 'Drag it along the wall. Delete removes it.' : `Click a wall to add a ${KINDS.find((k) => k[0] === S.tool)[1].toLowerCase()}.`);
    side.innerHTML = `<h2>Doors and windows</h2><p class="sub">Click on a wall to add one. ${S.openings.length ? 'Doors we found are already there: check them.' : ''}</p>
      <div class="tools">${KINDS.map(([k, l]) => `<button type="button" data-tool="${k}" aria-pressed="${S.tool === k}"><i style="background:${OPENING_SPECS[k].color}"></i>${l}</button>`).join('')}</div>
      <div class="sect"><h3>Size</h3><div class="seg">${variants.map((x) => `<button type="button" data-variant="${esc(x.label)}" aria-pressed="${x.label === S.variant}">${esc(x.label)} · ${x.meters} m</button>`).join('')}</div></div>
      ${o ? `<div class="sect"><h3>Selected ${esc(KINDS.find((k) => k[0] === o.kind)[1].toLowerCase())}</h3><p class="sub">${esc(o.variant)} · ${r2(Math.hypot(o.points[1][0] - o.points[0][0], o.points[1][1] - o.points[0][1]) / S.ppm)} m wide</p>
        <div class="seg">${OPENING_VARIANTS[o.kind].map((x) => `<button type="button" data-resize="${esc(x.label)}" aria-pressed="${x.label === o.variant}">${esc(x.label)}</button>`).join('')}</div>
        <div class="foot" style="justify-content:flex-start"><button class="btn sm danger" type="button" data-act="delop">Remove</button></div></div>` : ''}
      <div class="sect">${missing.length ? `<p class="warn">No way into: ${missing.map((i) => esc(S.configs[i]?.name || `Room ${i + 1}`)).join(', ')}. Add a door or an opening.</p>` : '<p class="ok">Every room has a way in.</p>'}
        <p class="sub" style="margin-top:8px">${S.openings.filter((x) => x.kind === 'door').length} doors · ${S.openings.filter((x) => x.kind === 'window').length} windows · ${S.openings.filter((x) => x.kind === 'balcony').length} balcony doors · ${S.openings.filter((x) => x.kind === 'wallOpening').length} openings</p></div>
      <div class="foot"><button class="btn" type="button" data-go="1">Back</button><button class="btn primary" type="button" data-go="3">Style and 3D</button></div>`;
    return;
  }
  hint('');
  const ready = readiness();
  side.innerHTML = `<h2>Style and 3D</h2><p class="sub">Pick how the home is furnished. You can build it again in another style later.</p>
    <div class="sect" style="margin-top:0;border-top:0;padding-top:0"><h3>Style</h3><div class="styles">${WALKTHROUGH_STYLES.map((s) => `<button type="button" data-style="${esc(s)}" aria-pressed="${s === S.style}">${esc(s)}</button>`).join('')}</div></div>
    <div class="sect"><h3>Colours</h3><div class="pal">${HOME_PALETTES.map((p) => `<button type="button" data-palette="${esc(p.key)}" aria-pressed="${p.key === S.palette}"><span class="sw">${(p.swatches || []).map((c) => `<i style="background:${c}"></i>`).join('')}</span><span><b>${esc(p.key)}</b><small>${esc(p.description || '')}</small></span></button>`).join('')}</div></div>
    <div class="sect" id="buildBox">
      ${ready.length ? ready.map((r) => `<p class="warn">${esc(r)}</p>`).join('') : `<p class="note">${S.rooms.length} rooms · ${r2(totalArea())} m². Building takes a few minutes. It is included with Livinai Pro and Team, otherwise it uses 1 coin.</p>`}
      <div class="foot"><button class="btn" type="button" data-go="2">Back</button><button class="btn primary" type="button" data-act="build" ${ready.length ? 'disabled' : ''}>Build the 3D home</button></div>
    </div>
    ${S.plan ? resultHtml() : ''}`;
}
function readiness() {
  const out = [];
  if (!S.rooms.length) out.push('Add at least one room.');
  const untyped = S.configs.filter((c) => !c.roomType).length;
  if (untyped) out.push(`Pick what ${untyped === 1 ? 'one room is' : `${untyped} rooms are`} in step 2.`);
  if (problems().length) out.push('Fix the rooms that overlap in step 2.');
  const missing = roomsWithoutWayIn();
  if (missing.length) out.push(`Add a door to ${missing.length === 1 ? 'one room' : `${missing.length} rooms`} in step 3.`);
  return out;
}
function resultHtml() {
  const p = S.plan;
  return `<div class="sect result"><h3>Your 3D home</h3>
    ${p.publicUrl ? `<iframe src="/3d/?h=${encodeURIComponent(p.publicUrl.split('h=')[1] || '')}&embed=1${apiParam ? `&${apiParam}` : ''}" title="3D tour of ${esc(p.title)}" allow="fullscreen" loading="lazy"></iframe>
      <div class="row"><a class="btn sm" href="${esc(p.publicUrl)}" target="_blank" rel="noopener">Open the tour</a><button class="btn sm" type="button" data-copy="${esc(p.publicUrl)}">Copy link</button></div>`
      : '<p class="note">Built. Public tour links are part of Livinai Pro and Team. It is saved in your 3D plans and opens in the Livinai app.</p>'}
    ${S.next ? `<a class="btn primary" href="/business/plan/?compound=${COMPOUND}&for=${encodeURIComponent(S.next.path)}&name=${encodeURIComponent(S.next.name)}${apiParam ? `&${apiParam}` : ''}">Next: build the ${esc(S.next.floor)}</a>
      <p class="sub" style="margin:0">Use the same size for every floor, so they line up when buyers see the villa's floors stacked.</p>` : ''}
    ${COMPOUND ? `<a class="btn ${S.next ? '' : 'primary'}" href="/business/compound/edit/?id=${COMPOUND}${apiParam ? `&${apiParam}` : ''}#types">Back to your compound</a>` : '<a class="btn" href="/business/tours/">See all your 3D plans</a>'}
  </div>`;
}

$('#side').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.go) { goStep(Number(b.dataset.go)); return; }
  if (b.dataset.del != null) { S.sel = { room: Number(b.dataset.del) }; removeSelected(); return; }
  if (b.dataset.tool) { S.tool = b.dataset.tool; S.variant = null; S.sel = null; renderSide(); draw(); return; }
  if (b.dataset.variant) { S.variant = b.dataset.variant; renderSide(); return; }
  if (b.dataset.resize) {
    const o = S.openings[S.sel.opening], v = OPENING_VARIANTS[o.kind].find((x) => x.label === b.dataset.resize);
    const mid = [(o.points[0][0] + o.points[1][0]) / 2, (o.points[0][1] + o.points[1][1]) / 2];
    const placed = openingOnNearestWall(mid, S.rooms, v.meters * S.ppm, S.ppm * GRID_METERS * 3, Math.max(2, S.ppm * 0.05));
    if (placed) Object.assign(o, { points: placed, ...openingDefaults(o.kind, v.label) });
    draw(); renderSide(); return;
  }
  if (b.dataset.style) { S.style = b.dataset.style; renderSide(); return; }
  if (b.dataset.palette) { S.palette = b.dataset.palette; renderSide(); return; }
  if (b.dataset.copy) { try { await navigator.clipboard.writeText(b.dataset.copy); say('Link copied.'); } catch { say(b.dataset.copy); } return; }
  const act = b.dataset.act;
  if (act === 'replace') $('#file').click();
  else if (act === 'addroom') { S.roomTool = true; S.sel = null; renderSide(); }
  else if (act === 'delop') removeSelected();
  else if (act === 'settotal') {
    const total = Number(String($('[data-total]').value).replace(',', '.'));
    if (!(total > 5)) { say('Type the total floor area in square metres.'); return; }
    const ppm = pixelsPerMeterForTotal(S.rooms, total);
    if (ppm > 0) { S.ppm = ppm; S.scaleByPerson = true; draw(); renderSide(); say('Size set.'); }
  } else if (act === 'build') build();
});
$('#side').addEventListener('input', (e) => {
  const li = e.target.closest('[data-ri]'); if (!li) return;
  const i = Number(li.dataset.ri), c = S.configs[i];
  if (e.target.matches('[data-name]')) c.name = e.target.value;
  if (e.target.matches('[data-type]')) { c.roomType = e.target.value; e.target.classList.toggle('need', !c.roomType); if (!c.name || /^Room \d+$/.test(c.name)) { c.name = c.roomType; li.querySelector('[data-name]').value = c.roomType; } }
  draw();
});
$('#side').addEventListener('focusin', (e) => { const li = e.target.closest('[data-ri]'); if (li && S.sel?.room !== Number(li.dataset.ri)) { S.sel = { room: Number(li.dataset.ri) }; draw(); $$('.room').forEach((x) => x.classList.toggle('on', x === li)); } });

/* ── save and build ───────────────────────────────────────────────────── */
/** The plan as the app saves it (walkthrough.jsx planData), so it reopens in the app. */
function planData() {
  const photoHeight = S.frame.height;
  const normalize = (p) => [p[0] / LEGACY_SHEET_WIDTH, p[1] / photoHeight];
  return {
    coordinateSpace: 'normalized',
    canvasAspect: S.aspect,
    pixelsPerMeterRatio: S.ppm / LEGACY_SHEET_WIDTH,
    scaleFromPhoto: true,
    scaleSetByPerson: S.scaleByPerson,
    rooms: S.rooms.map((r) => r.map(normalize)),
    roomConfigs: S.configs.map((c) => ({ ...c })),
    openings: S.openings.map((o) => ({ ...o, points: o.points.map(normalize) })),
    columns: [],
    settings: settings(),
    furnitureEdits: {},
    furnitureRevision: LIVINAI_WEB_RENDERER_REVISION,
    selectedRoom: 0,
    stage: 2,
    renderGallery: [],
    savedAt: new Date().toISOString(),
  };
}
const settings = () => ({ ...DEFAULT_WALKTHROUGH_SETTINGS, style: S.style, palette: S.palette, useCatalog: true, freeExplore: false });
/** The build request, as the app sends it (walkthrough.jsx). */
function sessionBody(coinApproved, requestId) {
  const sheetHeight = Math.max(SHEET_HEIGHT, S.frame.height);
  const layout = buildLayout({
    rooms: S.rooms,
    doors: S.openings.filter((o) => o.kind === 'door'),
    windows: S.openings.filter((o) => o.kind === 'window'),
    balconies: S.openings.filter((o) => o.kind === 'balcony'),
    wallOpenings: S.openings.filter((o) => o.kind === 'wallOpening'),
    width: SHEET_WIDTH, height: sheetHeight, pixelsPerMeter: S.ppm,
  });
  return {
    rendererRevision: LIVINAI_WEB_RENDERER_REVISION,
    planId: S.clientId,
    coinApproved,
    clientRequestId: requestId,
    rooms: layout.rooms,
    doors: layout.doors.map((o) => o.slice(0, 2)),
    windows: layout.windows.map((o) => o.slice(0, 2)),
    balconies: layout.balconies.map((o) => o.slice(0, 2)),
    wallOpenings: layout.wallOpenings.map((o) => o.slice(0, 2)),
    columns: [],
    pixelsPerMeter: layout.pixelsPerMeter,
    roomConfigs: S.configs.map((c) => ({ ...c, style: S.style })),
    settings: settings(),
    width: 960, height: 600,
  };
}
async function savePlan() {
  const r = await wt('/plans', { method: 'POST', body: {
    clientId: S.clientId, title: $('#title').value.trim() || 'New 3D plan', source: 'upload', data: planData(),
    roomCount: S.rooms.length, openingCount: S.openings.length, areaMeters: r2(totalArea()), planImage: S.image,
  } });
  return r.plan;
}
/** The build can take minutes; if the connection drops, collect the answer by its request id. */
async function runBuild(body) {
  try { return await wt('/realtime/session', { method: 'POST', body }); }
  catch (e) {
    if (e.status !== 0 && e.status !== 502 && e.status !== 504) throw e;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 10000));
      let j;
      try { j = await Biz.call(`/${body.clientRequestId}`, { base: '/api/jobs' }); }
      catch (err) { if (err.status === 401) throw err; continue; }
      if (j?.state === 'running') continue;
      if (j?.state === 'done') {
        if (j.status >= 400) throw Object.assign(new Error(j.body?.message || 'The 3D home could not be built.'), { status: j.status, data: j.body });
        return j.body;
      }
    }
    throw new Error('The build is taking longer than usual. Check your 3D plans in a few minutes.');
  }
}
async function build() {
  const ready = readiness(); if (ready.length) { say(ready[0]); return; }
  veil('Saving your plan…');
  try {
    S.plan = await savePlan();
    veil('Building your 3D home…', 'This takes a few minutes. Keep this page open.');
    const requestId = `web${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    let result;
    try { result = await runBuild(sessionBody(false, requestId)); }
    catch (e) {
      const code = e.data?.code;
      if (code === 'COIN_REQUIRED') {
        veil(null);
        if (!confirm(`Building a new 3D home uses ${e.data.required || 1} coin. You have ${e.data.adCoins ?? 0}. Build it?`)) return;
        veil('Building your 3D home…', 'This takes a few minutes. Keep this page open.');
        result = await runBuild(sessionBody(true, `${requestId}c`));
      } else if (code === 'NOT_ENOUGH_COINS') {
        throw new Error('You need 1 coin to build this home. Get Livinai Pro or a Team plan to build homes without coins, or get coins in the Livinai app.');
      } else throw e;
    }
    void result;
    // A public link to walk through it (Livinai Pro and Team).
    try { const pub = await wt(`/plans/${S.plan.id}/public`, { method: 'POST' }); S.plan = { ...pub.plan, publicUrl: pub.url }; }
    catch { /* not on Pro: it is still saved in the account */ }
    if (COMPOUND && FOR) await linkToCompound(String(S.plan.id));
    say('Your 3D home is ready.');
    renderSide();
    $('#buildBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    if (e.status === 401) { Biz.signOut(); return gate('signin'); }
    say(e.message || 'The 3D home could not be built. Please try again.', 8000);
  } finally { veil(null); }
}
/** Put the new plan on the home or villa type it was made for. */
async function linkToCompound(planId) {
  try {
    const { compound: c } = await Biz.call(`/compounds/${COMPOUND}`);
    const [kind, i, k] = FOR.split('.');
    const homeTypes = c.homeTypes || [], villaTypes = c.villaTypes || [];
    if (kind === 'home' && homeTypes[i]) homeTypes[i].planId = planId;
    else if (kind === 'villa' && villaTypes[i]) villaTypes[i].planId = planId;
    else if (kind === 'vfloor' && villaTypes[i]?.floors?.[k]) {
      villaTypes[i].floors[k].planId = planId;
      // A villa is built floor by floor: offer the next one that has no plan yet.
      const t = villaTypes[i], j = t.floors.findIndex((f, n) => n > Number(k) && !f.planId);
      if (j >= 0) S.next = { path: `vfloor.${i}.${j}`, name: [t.name || t.id, t.floors[j].name].filter(Boolean).join(' · '), floor: t.floors[j].name };
    } else return;
    const cleanHome = ({ plan, ...t }) => t;
    const cleanVilla = ({ plan, floors, ...t }) => ({ ...t, floors: (floors || []).map((f) => ({ name: f.name, planId: f.planId ?? null })) });
    await Biz.call(`/compounds/${COMPOUND}`, { method: 'PATCH', body: { homeTypes: homeTypes.map(cleanHome), villaTypes: villaTypes.map(cleanVilla) } });
    say('Added to your compound.');
  } catch (e) { say(`Built, but it could not be added to the compound: ${e.message}`, 7000); }
}

/* ── start ────────────────────────────────────────────────────────────── */
function gate(kind) {
  const card = $('#gateCard');
  if (kind === 'signin') {
    card.innerHTML = '<h2>Sign in to build</h2><p>Use the Google account you use in the Livinai app. Your plans are saved there too.</p><div id="gBtn" style="display:flex;justify-content:center"></div>';
    $('#gate').hidden = false;
    Biz.renderSignIn($('#gBtn'), () => { $('#gate').hidden = true; });
  }
}
if (COMPOUND) {
  $('#backLink').href = `/business/compound/edit/?id=${COMPOUND}${apiParam ? `&${apiParam}` : ''}#types`;
  $('#backText').textContent = 'Compound';
}
const name = qs.get('name'); if (name) $('#title').value = name.slice(0, 80);
if (!Biz.store.get('lvb_user')) gate('signin');
goStep(0);
