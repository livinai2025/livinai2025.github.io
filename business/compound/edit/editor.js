/* Livinai Compound Editor: draw a compound on its masterplan, set home types, homes and prices.
   Everything is in metres on the compound's ground plan (x east, z south), the same numbers the
   3D Compound Explorer reads (../site.js). Saves to /api/business/compounds/:id as you work. */

import { openImporter } from './importer.js?v=4';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;
const snap = (n, step = 0.5) => Math.round(n / step) * step;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const qs = new URLSearchParams(location.search);
const ID = (qs.get('id') || '').match(/^[a-f0-9]{24}$/i)?.[0] || null;
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const apiParam = LOCAL && qs.get('api') ? `&api=${encodeURIComponent(qs.get('api'))}` : '';

/* Villa sizes, as in the explorer (site.js). */
const VILLA_W = 13, VILLA_D = 11, MIN_LOT = 14, MIN_ROW_DEPTH = 26;
const STATUSES = [['available', 'Available'], ['reserved', 'Reserved'], ['sold', 'Sold']];
const SIDES = { N: 'North', E: 'East', S: 'South', W: 'West' };

const S = {
  c: null, layout: null, plans: [], tab: 'layout', tool: 'select', sel: null, vsel: null,
  view: { cx: 0, cz: 0, k: 2 }, undo: [], redo: [], draft: null, homesMode: 'apartments', building: null, picked: new Set(),
  // The home or villa picked in the inspector's sales grid: { b, floor, slot } or a villa id.
  home: null, villa: null,
};

/* ── toast and saving ─────────────────────────────────────────────────── */
let toastT;
function say(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
const api = (path, opts = {}) => Biz.call(path, opts);

const pending = {};
let saveT = null, saving = null;
function setState(text, err = false) { const el = $('#saveState'); el.textContent = text; el.classList.toggle('err', err); }
function queueSave(fields, delay = 900) {
  Object.assign(pending, fields);
  queueMicrotask(() => renderSteps());
  setState('Unsaved changes');
  clearTimeout(saveT);
  saveT = setTimeout(flushSave, delay);
}
async function flushSave() {
  clearTimeout(saveT);
  if (saving) { await saving.catch(() => {}); }
  const body = { ...pending };
  if (!Object.keys(body).length) return;
  for (const k of Object.keys(body)) delete pending[k];
  setState('Saving…');
  saving = (async () => {
    try {
      const r = await api(`/compounds/${ID}`, { method: 'PATCH', body });
      // The server drops homes on floors or buildings that no longer exist.
      if ('layout' in body && !('units' in body) && !pending.units) S.c.units = r.compound.units;
      S.c.published = r.compound.published;
      setState(Object.keys(pending).length ? 'Unsaved changes' : 'All changes saved');
      renderPublish();
    } catch (e) {
      Object.assign(pending, body, pending);
      setState('Not saved', true);
      say(e.message, 6000);
      throw e;
    }
  })();
  return saving.finally(() => { saving = null; });
}
addEventListener('beforeunload', (e) => { if (Object.keys(pending).length || saving) { e.preventDefault(); e.returnValue = ''; } });
const saveLayout = () => queueSave({ layout: { ...S.layout, custom: true } });
const saveUnits = () => queueSave({ units: S.c.units });
const saveVillas = () => queueSave({ villas: S.c.villas });

/* ── layout model ─────────────────────────────────────────────────────── */
const KIND = {
  wall: { key: 'wall', single: true, shape: 'edges', label: 'Compound wall', min: [60, 60] },
  gate: { key: 'gate', single: true, shape: 'gate', label: 'Main gate' },
  building: { key: 'buildings', shape: 'center', label: 'Building', min: [6, 6], turns: true },
  villaRow: { key: 'villaRows', shape: 'row', label: 'Villa row', min: [MIN_LOT, MIN_ROW_DEPTH], turns: true },
  road: { key: 'roads', shape: 'poly', label: 'Road' },
  path: { key: 'paths', shape: 'poly', label: 'Footpath' },
  pool: { key: 'pools', shape: 'center', label: 'Pool', min: [3, 3], turns: true },
  court: { key: 'courts', shape: 'edges', label: 'Padel court', fixed: [10, 20] },
  clubhouse: { key: 'clubhouse', single: true, shape: 'center', label: 'Clubhouse', min: [14, 8], turns: true },
  playground: { key: 'playground', single: true, shape: 'edges', label: 'Playground', min: [12, 10] },
  roundabout: { key: 'roundabout', single: true, shape: 'point', label: 'Roundabout' },
};
const L = () => S.layout;
const itemOf = (sel) => (!sel ? null : KIND[sel.kind].single ? L()[KIND[sel.kind].key] : L()[KIND[sel.kind].key]?.[sel.i]);
/** A building drawn as an outline has corner points like a road; everything else keeps its kind's shape. */
const shapeOf = (kind, it) => (kind === 'building' && it?.poly ? 'outline' : KIND[kind].shape);
const ptsOf = (it) => it.poly || it.pts;
const isPoly = (kind, it) => ['poly', 'outline'].includes(shapeOf(kind, it));
/** Turning: degrees, clockwise on the plan, about the item's centre. */
const turnRad = (it) => ((it?.rot || 0) * Math.PI) / 180;
const rot2 = (x, z, cx, cz, a) => { const c = Math.cos(a), s = Math.sin(a), dx = x - cx, dz = z - cz; return [cx + dx * c - dz * s, cz + dx * s + dz * c]; };
const centreOf = (kind, it) => { const r = rectOf(kind, it); return [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2]; };
/** The box an item covers on the plan, turned or not (for checks). */
function boundsOf(kind, it) {
  if (shapeOf(kind, it) === 'outline') { const xs = it.poly.map((p) => p[0]), zs = it.poly.map((p) => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }; }
  const r = rectOf(kind, it), a = turnRad(it);
  if (!a) return r;
  const [cx, cz] = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
  const pts = [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].map(([x, z]) => rot2(x, z, cx, cz, a));
  return { x0: Math.min(...pts.map((p) => p[0])), x1: Math.max(...pts.map((p) => p[0])), z0: Math.min(...pts.map((p) => p[1])), z1: Math.max(...pts.map((p) => p[1])) };
}
const turnAttr = (kind, it) => { if (!it?.rot) return ''; const [cx, cz] = centreOf(kind, it); return ` transform="rotate(${it.rot} ${cx} ${cz})"`; };
function rectOf(kind, it) {
  const sh = KIND[kind].shape;
  if (kind === 'building' && it.poly) { const xs = it.poly.map((p) => p[0]), zs = it.poly.map((p) => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }; }
  if (sh === 'center') return { x0: it.x - it.w / 2, x1: it.x + it.w / 2, z0: it.z - it.d / 2, z1: it.z + it.d / 2 };
  if (sh === 'edges') return { x0: it.x0, x1: it.x1, z0: it.z0, z1: it.z1 };
  if (sh === 'row') return { x0: it.spans[0][0], x1: it.spans[0][1], z0: Math.min(it.front, it.back), z1: Math.max(it.front, it.back) };
  if (sh === 'point') return { x0: it.x - 15, x1: it.x + 15, z0: it.z - 15, z1: it.z + 15 };
  return null;
}
function setRect(kind, it, r) {
  const sh = KIND[kind].shape;
  const x0 = r1(Math.min(r.x0, r.x1)), x1 = r1(Math.max(r.x0, r.x1)), z0 = r1(Math.min(r.z0, r.z1)), z1 = r1(Math.max(r.z0, r.z1));
  if (sh === 'center') Object.assign(it, { x: r1((x0 + x1) / 2), z: r1((z0 + z1) / 2), w: r1(x1 - x0), d: r1(z1 - z0) });
  else if (sh === 'edges') Object.assign(it, { x0, x1, z0, z1 });
  else if (sh === 'row') { it.spans = [[x0, x1]]; if (it.face === 'S') { it.front = z1; it.back = z0; } else { it.front = z0; it.back = z1; } }
  else if (sh === 'point') Object.assign(it, { x: r1((x0 + x1) / 2), z: r1((z0 + z1) / 2) });
}
const villaCount = (row) => { const w = row.spans[0][1] - row.spans[0][0]; return row.count || Math.max(1, Math.round(w / 18.4)); };
/** The villas of a row, as the explorer places them. */
function villasOf(row) {
  const out = [];
  const inward = row.face === 'S' ? -1 : 1;
  let n = 0;
  for (const [x0, x1] of row.spans) {
    const count = row.count && row.spans.length === 1 ? row.count : Math.max(1, Math.round((x1 - x0) / 18.4));
    const lw = (x1 - x0) / count;
    for (let i = 0; i < count; i++) {
      n++;
      out.push({ id: `${row.id}${n}`, row: row.id, street: row.street, x: x0 + lw * i + lw / 2, z: row.front + inward * ((row.setback ?? 5.5) + VILLA_D / 2), lx0: x0 + lw * i, lx1: x0 + lw * (i + 1) });
    }
  }
  return out;
}
const allVillas = () => (L()?.villaRows || []).flatMap(villasOf);
const buildingLabel = (b) => b.name || `Building ${b.id}`;

/* ── homes on each floor ──────────────────────────────────────────────────
   A floor has up to 8 homes: `cols` along one long side (positions 1..cols), the same along the
   other. The 3D explorer places them the same way (../data.js slotOf). */
const colsOfB = (b) => clamp(Math.round(b.cols || 2), 1, 4);
/** Positions for n homes a floor: one side filled first, then the other. */
function slotsFor(n) {
  const cols = Math.ceil(n / 2), out = [];
  for (let k = 0; k < cols; k++) out.push(k);
  for (let k = 0; k < n - cols; k++) out.push(cols + k);
  return { cols, slots: out };
}
const unitsOf = (b) => (S.c?.units || []).filter((u) => u.building === b.id);
/** Homes a floor as buyers see them: the most listed on any floor, or the default when none are. */
function perFloorOf(b) {
  const list = unitsOf(b);
  if (!list.length) return 2 * colsOfB(b);
  const n = new Map();
  for (const u of list) n.set(u.floor, (n.get(u.floor) || 0) + 1);
  return Math.max(...n.values());
}
/** Where position `slot` sits, in words a developer recognises. */
const slotName = (b, slot) => { const c = colsOfB(b); return `${slot < c ? 'Side A' : 'Side B'} · ${(slot % c) + 1}`; };
/**
 * List the homes of a building with exactly n a floor. Homes already set (status, price, type)
 * keep their place where it still exists; new places start available.
 */
function fillBuilding(b, n) {
  const { cols, slots } = slotsFor(n), oldCols = colsOfB(b);
  const keep = new Map();
  for (const u of unitsOf(b)) {
    const side = u.slot < oldCols ? 0 : 1, col = u.slot % oldCols, ns = side * cols + col;
    if (col < cols && slots.includes(ns)) keep.set(`${u.floor}:${ns}`, { ...u, slot: ns });
  }
  b.cols = cols;
  const homes = [];
  for (let fl = 0; fl < b.floors; fl++) for (const sl of slots) homes.push(keep.get(`${fl}:${sl}`) || { building: b.id, floor: fl, slot: sl, num: homeNumber('num', b, fl, sl), type: S.c.homeTypes[0]?.id || '', status: 'available', price: null, view: '' });
  S.c.units = [...S.c.units.filter((u) => u.building !== b.id), ...homes];
}

function blankLayout() {
  return { custom: true, wall: { x0: -150, x1: 150, z0: -150, z1: 150 }, gate: { x: 0 }, buildings: [], villaRows: [], roads: [], paths: [], pools: [], courts: [], clubhouse: null, playground: null, roundabout: null, masterplan: null };
}
function normaliseLayout(l) {
  const b = blankLayout();
  const out = { ...b, ...(l || {}) };
  for (const k of ['buildings', 'villaRows', 'roads', 'paths', 'pools', 'courts']) out[k] = Array.isArray(out[k]) ? out[k] : [];
  out.wall = out.wall?.x0 != null ? out.wall : b.wall;
  out.gate = out.gate?.x != null ? out.gate : { x: (out.wall.x0 + out.wall.x1) / 2 };
  out.custom = true;
  return out;
}

/* undo */
const snapshot = () => JSON.stringify(S.layout);
function mark() { S.undo.push(snapshot()); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
function undo() { if (!S.undo.length) return; S.redo.push(snapshot()); S.layout = JSON.parse(S.undo.pop()); afterHistory(); }
function redo() { if (!S.redo.length) return; S.undo.push(snapshot()); S.layout = JSON.parse(S.redo.pop()); afterHistory(); }
function afterHistory() { if (S.sel && !itemOf(S.sel)) S.sel = null; pruneUnits(); draw(); renderInspector(); if (S.tab === 'look') renderLooks(); saveLayout(); }

/** Drop homes that no longer fit (a building deleted or made lower). */
function pruneUnits() {
  if (!S.c) return;
  const byId = new Map(L().buildings.map((b) => [b.id, b]));
  const before = S.c.units.length;
  S.c.units = S.c.units.filter((u) => { const b = byId.get(u.building); return b && u.floor < b.floors && u.slot < 2 * colsOfB(b); });
  if (S.c.units.length !== before) saveUnits();
}

/* ── tools ────────────────────────────────────────────────────────────── */
const I = {
  select: '<path d="M5 3l14 8-6 1.5L10 19Z"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
  tower: '<rect x="7" y="2" width="10" height="20" rx="1"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  outline: '<path d="M4 4h10v6h6v10H4Z"/><circle cx="4" cy="4" r="1.3"/><circle cx="14" cy="4" r="1.3"/><circle cx="20" cy="20" r="1.3"/>',
  villaRow: '<path d="M3 11l4-4 4 4v8H3zM13 11l4-4 4 4v8h-8z"/>',
  road: '<path d="M7 21 10 3M17 21 14 3M12 6v2M12 11v2M12 16v2"/>',
  path: '<path d="M5 20c3-5 9-3 10-9s4-6 4-6"/>',
  pool: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M6 12c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0"/>',
  court: '<rect x="6" y="2" width="12" height="20"/><path d="M6 12h12M12 5v14"/>',
  clubhouse: '<path d="M3 10 12 4l9 6v10H3Z"/><path d="M9 20v-6h6v6"/>',
  playground: '<path d="M4 20V8l4-4 4 4v12M12 12h6l2 8M4 14h8"/>',
  roundabout: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  masterplan: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/>',
  measure: '<path d="m3 17 14-14 4 4L7 21Z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
};
const TOOLS = [
  ['select', 'Select and move (V)', 'v'], null,
  ['building', 'Apartment building (B)', 'b'], ['tower', 'Tower (T)', 't'], ['outline', 'Building of any shape (L)', 'l'], ['villaRow', 'Row of villas (R)', 'r'], null,
  ['road', 'Road (D)', 'd'], ['path', 'Footpath (F)', 'f'], ['roundabout', 'Roundabout (O)', 'o'], null,
  ['pool', 'Pool (P)', 'p'], ['court', 'Padel court (C)', 'c'], ['clubhouse', 'Clubhouse (H)', 'h'], ['playground', 'Playground (G)', 'g'], null,
  ['masterplan', 'Move the masterplan (M)', 'm'], ['measure', 'Set the scale: click two points (S)', 's'], null,
  ['undo', 'Undo (Ctrl+Z)'], ['redo', 'Redo (Ctrl+Shift+Z)'],
];
const HINTS = {
  building: 'Drag to draw a building, or click to place one.',
  tower: 'Drag to draw a tower, or click to place one.',
  outline: 'Click each corner of the building. Double-click or press Enter to close it. Hold Shift for straight walls.',
  villaRow: 'Drag over the plots of one row of villas. The street side is set in the panel.',
  road: 'Click to add road points. Double-click or press Enter to finish. Hold Shift for straight lines.',
  path: 'Click to add footpath points. Double-click or press Enter to finish.',
  pool: 'Drag to draw a pool, or click to place one.',
  court: 'Click to place a padel court (10 × 20 m).',
  clubhouse: 'Drag to draw the clubhouse, or click to place it.',
  playground: 'Drag to draw the playground, or click to place it.',
  roundabout: 'Click the middle of the roundabout.',
  masterplan: 'Drag to move the masterplan under your drawing.',
  measure: 'Click two points on the masterplan whose real distance you know.',
};
function renderRail() {
  $('#rail').innerHTML = TOOLS.map((t) => (t ? `<button type="button" data-tool="${t[0]}" aria-label="${esc(t[1])}" title="${esc(t[1])}" aria-pressed="${S.tool === t[0]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[t[0]]}</svg></button>` : '<hr>')).join('');
}
function setTool(t) {
  if (t === 'undo') return undo();
  if (t === 'redo') return redo();
  if ((t === 'masterplan' || t === 'measure') && !L().masterplan) { say('Upload a masterplan first.'); return; }
  S.tool = t; S.draft = null;
  $$('#rail [data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  const svg = $('#svg');
  svg.classList.toggle('draw', t !== 'select' && t !== 'masterplan');
  svg.classList.toggle('pan', t === 'select' || t === 'masterplan');
  const h = $('#hint');
  h.hidden = !HINTS[t]; h.textContent = HINTS[t] || '';
  draw();
}
$('#rail').addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });

/* ── drawing ──────────────────────────────────────────────────────────── */
const svg = $('#svg'), board = $('#board');
function viewBox() {
  const W = board.clientWidth || 800, H = board.clientHeight || 600, k = S.view.k;
  return { x: S.view.cx - W / 2 / k, y: S.view.cz - H / 2 / k, w: W / k, h: H / k, W, H };
}
function toWorld(e) {
  const r = svg.getBoundingClientRect(), vb = viewBox();
  return { x: vb.x + ((e.clientX - r.left) / r.width) * vb.w, z: vb.y + ((e.clientY - r.top) / r.height) * vb.h };
}
function fit() {
  const w = L().wall, mp = L().masterplan;
  let x0 = w.x0, x1 = w.x1, z0 = w.z0, z1 = w.z1;
  if (mp) { const h = mp.w * mp.aspect; x0 = Math.min(x0, mp.x - mp.w / 2); x1 = Math.max(x1, mp.x + mp.w / 2); z0 = Math.min(z0, mp.z - h / 2); z1 = Math.max(z1, mp.z + h / 2); }
  const W = board.clientWidth || 800, H = board.clientHeight || 600;
  S.view = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, k: Math.min(W / (x1 - x0 + 60), H / (z1 - z0 + 60)) };
  S.fitted = board.clientWidth > 0;
  draw();
}
function zoomAt(f, px, pz) {
  const k = clamp(S.view.k * f, 0.15, 40);
  const real = k / S.view.k;
  if (px != null) { S.view.cx = px + (S.view.cx - px) / real; S.view.cz = pz + (S.view.cz - pz) / real; }
  S.view.k = k; draw();
}
const poly = (pts) => pts.map((p) => p.join(',')).join(' ');
const ST_FILL = { available: '#fbf6ec', reserved: '#f1d9a6', sold: '#cfd1cc' };

function draw() {
  if (!S.layout) return;
  const vb = viewBox(), k = S.view.k, px = (n) => n / k;
  const lay = L(), sel = S.sel;
  const fs = px(12);
  const out = [];
  out.push(`<defs><pattern id="grid" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="rgba(40,60,40,.08)" stroke-width="${px(1)}"/></pattern></defs>`);
  out.push(`<rect x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}" fill="url(#grid)"/>`);
  const mp = lay.masterplan;
  if (mp) {
    const h = mp.w * mp.aspect;
    out.push(`<image href="${esc(mp.url)}" x="${mp.x - mp.w / 2}" y="${mp.z - h / 2}" width="${mp.w}" height="${h}" opacity="${mp.opacity}" transform="rotate(${mp.rot} ${mp.x} ${mp.z})" preserveAspectRatio="none" pointer-events="none"/>`);
  }
  // wall and gate
  const w = lay.wall, gx = lay.gate.x;
  out.push(`<rect x="${w.x0}" y="${w.z0}" width="${w.x1 - w.x0}" height="${w.z1 - w.z0}" fill="rgba(107,138,69,${mp ? 0.08 : 0.22})" stroke="#4f6a35" stroke-width="${px(2)}" stroke-dasharray="${px(8)} ${px(5)}" pointer-events="none"/>`);
  out.push(`<rect x="${w.x0}" y="${w.z0}" width="${w.x1 - w.x0}" height="${w.z1 - w.z0}" fill="none" stroke="transparent" stroke-width="${px(12)}" data-k="wall" pointer-events="stroke" style="cursor:pointer"/>`);
  // roads under everything
  lay.roads.forEach((r, i) => {
    out.push(`<polyline points="${poly(r.pts)}" fill="none" stroke="#d8cdb8" stroke-width="${(r.w || 8) + 4.8}" stroke-linejoin="round" pointer-events="none"/>`);
    out.push(`<polyline points="${poly(r.pts)}" fill="none" stroke="#5d6166" stroke-width="${r.w || 8}" stroke-linejoin="round" data-k="road" data-i="${i}" style="cursor:pointer"/>`);
  });
  lay.paths.forEach((r, i) => out.push(`<polyline points="${poly(r.pts)}" fill="none" stroke="#cdbea2" stroke-width="${Math.max(r.w || 2.4, px(4))}" stroke-linejoin="round" stroke-linecap="round" data-k="path" data-i="${i}" style="cursor:pointer"/>`));
  if (lay.roundabout) {
    const R = lay.roundabout;
    out.push(`<circle cx="${R.x}" cy="${R.z}" r="11" fill="none" stroke="#5d6166" stroke-width="8" data-k="roundabout" style="cursor:pointer"/><circle cx="${R.x}" cy="${R.z}" r="7" fill="#7f9a5a" pointer-events="none"/>`);
  }
  // villa rows
  lay.villaRows.forEach((row, i) => {
    const r = rectOf('villaRow', row);
    out.push(`<g${turnAttr('villaRow', row)}>`);
    out.push(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="rgba(243,234,217,.85)" stroke="#b49a6c" stroke-width="${px(1.2)}" data-k="villaRow" data-i="${i}" style="cursor:move"/>`);
    const fz = row.front;
    out.push(`<line x1="${r.x0}" y1="${fz}" x2="${r.x1}" y2="${fz}" stroke="#8a6a3a" stroke-width="${px(3)}" pointer-events="none"/>`);
    const rec = new Map((S.c?.villas || []).map((x) => [x.id, x]));
    for (const v of villasOf(row)) {
      const st = rec.get(v.id)?.status || 'available', picked = S.villa === v.id && sel?.kind === 'villaRow' && sel.i === i;
      out.push(`<line x1="${v.lx0}" y1="${r.z0}" x2="${v.lx0}" y2="${r.z1}" stroke="#c9b48c" stroke-width="${px(1)}" pointer-events="none"/>`);
      out.push(`<rect x="${v.x - VILLA_W / 2}" y="${v.z - VILLA_D / 2}" width="${VILLA_W}" height="${VILLA_D}" fill="${ST_FILL[st]}" stroke="${picked ? '#8b3f21' : '#8a6a3a'}" stroke-width="${px(picked ? 3 : 1)}" pointer-events="none"/>`);
      if (k > 0.9) out.push(`<text x="${v.x}" y="${v.z}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" fill="#5a4026" font-weight="600" pointer-events="none">${esc(v.id)}</text>`);
    }
    out.push('</g>');
  });
  // amenities
  lay.pools.forEach((p, i) => out.push(`<rect x="${p.x - p.w / 2}" y="${p.z - p.d / 2}" width="${p.w}" height="${p.d}" rx="${Math.min(2.5, p.w / 4, p.d / 4)}" fill="#5fb6c4" stroke="#2e7f8f" stroke-width="${px(1.2)}" data-k="pool" data-i="${i}" style="cursor:move"${turnAttr('pool', p)}/>`));
  lay.courts.forEach((c, i) => out.push(`<rect x="${c.x0}" y="${c.z0}" width="${c.x1 - c.x0}" height="${c.z1 - c.z0}" fill="#2c6a9c" stroke="#37794c" stroke-width="${px(2)}" data-k="court" data-i="${i}" style="cursor:move"/><line x1="${c.x0}" y1="${(c.z0 + c.z1) / 2}" x2="${c.x1}" y2="${(c.z0 + c.z1) / 2}" stroke="#fff" stroke-width="${px(1)}" pointer-events="none"/>`));
  if (lay.playground) { const g = lay.playground; out.push(`<rect x="${g.x0}" y="${g.z0}" width="${g.x1 - g.x0}" height="${g.z1 - g.z0}" fill="#c06a4f" stroke="#8a3a2c" stroke-width="${px(1.2)}" data-k="playground" style="cursor:move"/>`); }
  if (lay.clubhouse) { const c = lay.clubhouse; out.push(`<rect x="${c.x - c.w / 2}" y="${c.z - c.d / 2}" width="${c.w}" height="${c.d}" fill="#e7d8bf" stroke="#76582f" stroke-width="${px(1.5)}" data-k="clubhouse" style="cursor:move"${turnAttr('clubhouse', c)}/>`); if (k > 0.8) out.push(`<text x="${c.x}" y="${c.z}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" fill="#5a4026" pointer-events="none">Clubhouse</text>`); }
  // buildings
  lay.buildings.forEach((b, i) => {
    const fill = b.tower ? '#efe3cf' : '#f6efe2';
    let cx = b.x, cz = b.z;
    if (b.poly) {
      out.push(`<polygon points="${poly(b.poly)}" fill="${fill}" stroke="#5a4026" stroke-width="${px(1.5)}" stroke-linejoin="round" data-k="building" data-i="${i}" style="cursor:move"/>`);
      [cx, cz] = centreOf('building', b);
    } else {
      out.push(`<g${turnAttr('building', b)}><rect x="${b.x - b.w / 2}" y="${b.z - b.d / 2}" width="${b.w}" height="${b.d}" fill="${fill}" stroke="#5a4026" stroke-width="${px(1.5)}" data-k="building" data-i="${i}" style="cursor:move"/>`);
      const [nx, nz] = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[b.entry || 'S'];
      out.push(`<line x1="${b.x + nx * b.w / 2 - Math.abs(nz) * 2.5}" y1="${b.z + nz * b.d / 2 - Math.abs(nx) * 2.5}" x2="${b.x + nx * b.w / 2 + Math.abs(nz) * 2.5}" y2="${b.z + nz * b.d / 2 + Math.abs(nx) * 2.5}" stroke="#a9844f" stroke-width="${px(4)}" pointer-events="none"/></g>`);
    }
    if (k > 0.5) {
      const list = unitsOf(b), left = list.filter((u) => u.status === 'available').length;
      const sales = !list.length ? '' : left ? ` · ${left} free` : ' · sold out';
      out.push(`<text x="${cx}" y="${cz}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" fill="#3a2e27" font-weight="600" pointer-events="none">${esc(b.name || b.id)}<tspan x="${cx}" dy="${fs * 1.2}" font-weight="400" fill="${list.length && !left ? '#8a3a2c' : '#6b5d54'}">${b.floors} fl.${sales}</tspan></text>`);
    }
  });
  // gate marker
  out.push(`<g data-k="gate" style="cursor:ew-resize"><rect x="${gx - 13}" y="${w.z1 - px(7)}" width="26" height="${px(14)}" fill="#a9844f" rx="${px(3)}"/><text x="${gx}" y="${w.z1 + px(20)}" font-size="${fs}" text-anchor="middle" fill="#76582f" font-weight="600">Main gate</text></g>`);
  // selection
  if (sel && itemOf(sel)) {
    const it = itemOf(sel), K = KIND[sel.kind];
    if (isPoly(sel.kind, it)) {
      const pts = ptsOf(it), tag = shapeOf(sel.kind, it) === 'outline' ? 'polygon' : 'polyline';
      out.push(`<${tag} points="${poly(pts)}" fill="none" stroke="#e0b56a" stroke-width="${px(2)}" stroke-dasharray="${px(6)} ${px(4)}" pointer-events="none"/>`);
      pts.forEach((p, j) => out.push(`<circle cx="${p[0]}" cy="${p[1]}" r="${px(S.vsel === j ? 7 : 5.5)}" fill="${S.vsel === j ? '#e0b56a' : '#fff'}" stroke="#8b3f21" stroke-width="${px(2)}" data-v="${j}" style="cursor:grab"/>`));
    } else if (K.shape !== 'gate') {
      const r = rectOf(sel.kind, it);
      out.push(`<g${turnAttr(sel.kind, it)}>`);
      out.push(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="none" stroke="#e0b56a" stroke-width="${px(2)}" pointer-events="none"/>`);
      if (K.turns) {
        // The turn handle: drag it round the centre.
        const cx = (r.x0 + r.x1) / 2, hz = r.z0 - px(28);
        out.push(`<line x1="${cx}" y1="${r.z0}" x2="${cx}" y2="${hz}" stroke="#8b3f21" stroke-width="${px(1.5)}" pointer-events="none"/><circle cx="${cx}" cy="${hz}" r="${px(7)}" fill="#8b3f21" stroke="#fff" stroke-width="${px(2)}" data-rot="1" style="cursor:grab"><title>Drag to turn</title></circle>`);
      }
      if (!K.fixed && K.shape !== 'point') for (const [h, x, z] of [['nw', r.x0, r.z0], ['ne', r.x1, r.z0], ['sw', r.x0, r.z1], ['se', r.x1, r.z1]]) {
        out.push(`<rect x="${x - px(6)}" y="${z - px(6)}" width="${px(12)}" height="${px(12)}" fill="#fff" stroke="#8b3f21" stroke-width="${px(2)}" data-h="${h}" style="cursor:${h === 'nw' || h === 'se' ? 'nwse' : 'nesw'}-resize"/>`);
      }
      if (k > 0.4) out.push(`<text x="${r.x1 + px(8)}" y="${r.z0 - px(6)}" font-size="${px(11)}" fill="#76582f">${r1(r.x1 - r.x0)} × ${r1(r.z1 - r.z0)} m${it.rot ? ` · ${r1(it.rot)}°` : ''}</text>`);
      out.push('</g>');
    }
  }
  // drawing in progress
  const d = S.draft;
  if (d?.rect) { const r = d.rect; out.push(`<rect x="${Math.min(r.x0, r.x1)}" y="${Math.min(r.z0, r.z1)}" width="${Math.abs(r.x1 - r.x0)}" height="${Math.abs(r.z1 - r.z0)}" fill="rgba(224,181,106,.25)" stroke="#a9844f" stroke-width="${px(2)}" pointer-events="none"/><text x="${Math.max(r.x0, r.x1) + px(8)}" y="${Math.min(r.z0, r.z1) - px(6)}" font-size="${px(11)}" fill="#76582f">${r1(Math.abs(r.x1 - r.x0))} × ${r1(Math.abs(r.z1 - r.z0))} m</text>`); }
  if (d?.pts) {
    const pts = d.hover ? [...d.pts, d.hover] : d.pts;
    if (S.tool === 'outline') out.push(`<polygon points="${poly(pts)}" fill="rgba(246,239,226,.7)" stroke="#5a4026" stroke-width="${px(2)}" stroke-linejoin="round" pointer-events="none"/>`);
    else out.push(`<polyline points="${poly(pts)}" fill="none" stroke="${S.tool === 'road' ? '#5d6166' : '#cdbea2'}" stroke-opacity=".7" stroke-width="${S.tool === 'road' ? 8 : 2.4}" stroke-linejoin="round" pointer-events="none"/>`);
    d.pts.forEach((p) => out.push(`<circle cx="${p[0]}" cy="${p[1]}" r="${px(4)}" fill="#fff" stroke="#8b3f21" stroke-width="${px(2)}" pointer-events="none"/>`));
  }
  if (d?.measure) {
    const [a, b] = [d.measure[0], d.measure[1] || d.hover];
    out.push(`<circle cx="${a[0]}" cy="${a[1]}" r="${px(5)}" fill="#e0b56a" pointer-events="none"/>`);
    if (b) out.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#e0b56a" stroke-width="${px(3)}" pointer-events="none"/><text x="${(a[0] + b[0]) / 2}" y="${(a[1] + b[1]) / 2 - px(8)}" font-size="${px(12)}" text-anchor="middle" fill="#76582f" font-weight="600">${r1(Math.hypot(b[0] - a[0], b[1] - a[1]))} m</text>`);
  }
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  svg.innerHTML = out.join('');
  // scale bar
  const target = 120 / k, nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((n) => n >= target * 0.6) || 1000;
  $('#scalebar').innerHTML = `<span>${nice} m</span><i style="width:${nice * k}px"></i>`;
}
new ResizeObserver(() => (S.layout && !S.fitted ? fit() : draw())).observe(board);

/* ── pointer handling ─────────────────────────────────────────────────── */
let drag = null, spaceDown = false;
const nextBuildingId = () => Math.max(0, ...L().buildings.map((b) => b.id)) + 1;
const nextRowId = () => { for (let c = 65; c < 91; c++) { const id = String.fromCharCode(c); if (!L().villaRows.some((r) => r.id === id)) return id; } return `R${L().villaRows.length + 1}`; };
/** Snap a road point to a nearby road end or bend, so roads join. */
function snapPoint(p, skip = null) {
  const lim = 10 / S.view.k;
  for (const [ri, r] of [...L().roads.entries(), ...L().paths.entries()]) {
    for (const [j, q] of r.pts.entries()) {
      if (skip && skip.r === r && skip.j === j) continue;
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < lim) return [q[0], q[1]];
    }
  }
  return [snap(p[0]), snap(p[1])];
}
function create(kind, r, click) {
  const lay = L();
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const size = (dw, dd) => (click ? { x0: r.x0 - dw / 2, x1: r.x0 + dw / 2, z0: r.z0 - dd / 2, z1: r.z0 + dd / 2 } : r);
  mark();
  let sel;
  if (kind === 'building' || kind === 'tower') {
    const b = { id: nextBuildingId(), name: '', x: 0, z: 0, w: 0, d: 0, floors: kind === 'tower' ? 14 : 7, entry: 'S', tower: kind === 'tower' };
    setRect('building', b, size(kind === 'tower' ? 20 : 34, kind === 'tower' ? 20 : 15));
    b.w = Math.max(6, b.w); b.d = Math.max(6, b.d);
    lay.buildings.push(b); sel = { kind: 'building', i: lay.buildings.length - 1 };
  } else if (kind === 'villaRow') {
    const id = nextRowId();
    const row = { id, street: `${id} Street`, face: 'N', front: 0, back: 0, spans: [[0, 0]], setback: 5.5, pool: false, type: L().villaTypes?.[0]?.id || '' };
    const rr = size(110, 32);
    if (rr.z1 - rr.z0 < MIN_ROW_DEPTH) rr.z1 = rr.z0 + MIN_ROW_DEPTH;
    if (rr.x1 - rr.x0 < MIN_LOT) rr.x1 = rr.x0 + MIN_LOT;
    setRect('villaRow', row, rr);
    lay.villaRows.push(row); sel = { kind: 'villaRow', i: lay.villaRows.length - 1 };
  } else if (kind === 'pool') {
    const p = { x: 0, z: 0, w: 0, d: 0 }; setRect('pool', p, size(25, 12)); p.w = Math.max(3, p.w); p.d = Math.max(3, p.d);
    lay.pools.push(p); sel = { kind: 'pool', i: lay.pools.length - 1 };
  } else if (kind === 'court') {
    lay.courts.push({ x0: r1(snap(r.x0 - 5)), x1: r1(snap(r.x0 - 5) + 10), z0: r1(snap(r.z0 - 10)), z1: r1(snap(r.z0 - 10) + 20) }); sel = { kind: 'court', i: lay.courts.length - 1 };
  } else if (kind === 'clubhouse') {
    if (lay.clubhouse) say('Moved the clubhouse. A compound has one.');
    const c = { x: 0, z: 0, w: 0, d: 0 }; setRect('clubhouse', c, size(30, 14)); c.w = Math.max(14, c.w); c.d = Math.max(8, c.d);
    lay.clubhouse = c; sel = { kind: 'clubhouse' };
  } else if (kind === 'playground') {
    if (lay.playground) say('Moved the playground. A compound has one.');
    const g = {}; setRect('playground', g, size(18, 14)); if (g.x1 - g.x0 < 12) g.x1 = g.x0 + 12; if (g.z1 - g.z0 < 10) g.z1 = g.z0 + 10;
    lay.playground = g; sel = { kind: 'playground' };
  } else if (kind === 'roundabout') {
    lay.roundabout = { x: r1(snap(cx)), z: r1(snap(cz)) }; sel = { kind: 'roundabout' };
  }
  S.sel = sel; S.vsel = null;
  setTool('select');
  renderInspector(); saveLayout();
}
function finishPoly() {
  const d = S.draft;
  if (!d?.pts) return;
  if (S.tool === 'outline') {
    if (d.pts.length >= 3) {
      mark();
      const xs = d.pts.map((q) => q[0]), zs = d.pts.map((q) => q[1]);
      L().buildings.push({ id: nextBuildingId(), name: '', poly: d.pts, floors: 7, entry: 'S', tower: false, rot: 0,
        x: r1((Math.min(...xs) + Math.max(...xs)) / 2), z: r1((Math.min(...zs) + Math.max(...zs)) / 2), w: r1(Math.max(6, Math.max(...xs) - Math.min(...xs))), d: r1(Math.max(6, Math.max(...zs) - Math.min(...zs))) });
      S.sel = { kind: 'building', i: L().buildings.length - 1 };
      saveLayout();
    } else say('A building needs at least 3 corners.');
    S.draft = null; setTool('select'); renderInspector(); return;
  }
  if (d.pts.length >= 2) {
    mark();
    const kind = S.tool === 'road' ? 'road' : 'path';
    if (kind === 'road') { L().roads.push({ id: `r${Date.now().toString(36)}`, pts: d.pts, w: 8 }); S.sel = { kind, i: L().roads.length - 1 }; }
    else { L().paths.push({ pts: d.pts, w: 2.4 }); S.sel = { kind, i: L().paths.length - 1 }; }
    saveLayout();
  }
  S.draft = null;
  setTool('select');
  renderInspector();
}

svg.addEventListener('pointerdown', (e) => {
  if (!S.layout) return;
  const p = toWorld(e);
  svg.setPointerCapture(e.pointerId);
  // Pan: middle or right button, Space held, or the select tool on empty ground.
  const t = e.target;
  const hitK = t.closest?.('[data-k]'), hitH = t.closest?.('[data-h]'), hitV = t.closest?.('[data-v]');
  if (e.button === 1 || e.button === 2 || spaceDown) { drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: S.view.cx, cz: S.view.cz }; svg.classList.add('panning'); return; }
  if (S.tool === 'masterplan') { mark(); drag = { mode: 'mp', p, x: L().masterplan.x, z: L().masterplan.z }; return; }
  if (S.tool === 'measure') {
    const m = S.draft?.measure || [];
    m.push([p.x, p.z]);
    S.draft = { measure: m };
    if (m.length === 2) finishMeasure(m);
    draw();
    return;
  }
  if (S.tool === 'road' || S.tool === 'path' || S.tool === 'outline') {
    const q = S.tool === 'outline' ? [snap(p.x), snap(p.z)] : snapPoint([p.x, p.z]);
    const d = S.draft || (S.draft = { pts: [] });
    let pt = q;
    if (e.shiftKey && d.pts.length) { const a = d.pts[d.pts.length - 1]; pt = Math.abs(q[0] - a[0]) > Math.abs(q[1] - a[1]) ? [q[0], a[1]] : [a[0], q[1]]; }
    if (e.detail >= 2) { finishPoly(); return; }
    d.pts.push(pt);
    draw();
    return;
  }
  if (S.tool !== 'select') {
    const x = snap(p.x), z = snap(p.z);
    drag = { mode: 'create', kind: S.tool, start: { x, z } };
    S.draft = { rect: { x0: x, z0: z, x1: x, z1: z } };
    return;
  }
  // select tool
  const hitR = t.closest?.('[data-rot]');
  if (hitR && S.sel) { mark(); drag = { mode: 'rotate', c: centreOf(S.sel.kind, itemOf(S.sel)) }; return; }
  if (hitV && S.sel) { mark(); S.vsel = Number(hitV.dataset.v); drag = { mode: 'vertex', j: S.vsel }; draw(); renderInspector(); return; }
  if (hitH && S.sel) { const it0 = itemOf(S.sel); mark(); drag = { mode: 'resize', h: hitH.dataset.h, r0: rectOf(S.sel.kind, it0), c0: centreOf(S.sel.kind, it0), a: turnRad(it0) }; return; }
  if (hitK) {
    const sel = { kind: hitK.dataset.k, i: hitK.dataset.i != null ? Number(hitK.dataset.i) : undefined };
    const same = S.sel && S.sel.kind === sel.kind && S.sel.i === sel.i;
    S.sel = sel; if (!same) { S.vsel = null; S.home = null; }
    if (sel.kind === 'villaRow') S.villa = villaAt(itemOf(sel), p)?.id || null;
    // Double-click on a road adds a bend there.
    if (e.detail >= 2 && isPoly(sel.kind, itemOf(sel))) { addVertex(sel, p); renderInspector(); return; }
    if (sel.kind === 'gate') { mark(); drag = { mode: 'gate' }; }
    else if (sel.kind !== 'wall') { mark(); drag = { mode: 'move', p, orig: JSON.parse(JSON.stringify(itemOf(sel))) }; }
    draw(); renderInspector();
    return;
  }
  // empty ground: deselect and pan
  if (S.sel) { S.sel = null; S.vsel = null; S.home = null; S.villa = null; renderInspector(); }
  drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: S.view.cx, cz: S.view.cz }; svg.classList.add('panning');
  draw();
});
svg.addEventListener('contextmenu', (e) => e.preventDefault());
svg.addEventListener('pointermove', (e) => {
  if (!S.layout) return;
  const p = toWorld(e);
  if (!drag) {
    if (S.draft?.pts) { S.draft.hover = snapPoint([p.x, p.z]); draw(); }
    if (S.draft?.measure?.length === 1) { S.draft.hover = [p.x, p.z]; draw(); }
    return;
  }
  if (drag.mode === 'pan') {
    const k = S.view.k; S.view.cx = drag.cx - (e.clientX - drag.sx) / k; S.view.cz = drag.cz - (e.clientY - drag.sy) / k; draw(); return;
  }
  if (drag.mode === 'mp') { const mp = L().masterplan; mp.x = r1(drag.x + p.x - drag.p.x); mp.z = r1(drag.z + p.z - drag.p.z); drag.moved = true; draw(); return; }
  if (drag.mode === 'create') { S.draft.rect.x1 = snap(p.x); S.draft.rect.z1 = snap(p.z); draw(); return; }
  const it = itemOf(S.sel); if (!it) return;
  drag.moved = true;
  if (drag.mode === 'gate') { const w = L().wall; L().gate.x = r1(clamp(snap(p.x), w.x0 + 20, w.x1 - 20)); draw(); return; }
  if (drag.mode === 'rotate') {
    const step = e.shiftKey ? 15 : 1;
    let deg = Math.round(((Math.atan2(p.x - drag.c[0], -(p.z - drag.c[1])) * 180) / Math.PI) / step) * step;
    if (deg > 180) deg -= 360;
    it.rot = deg; drag.moved = true; draw(); return;
  }
  if (drag.mode === 'vertex') { ptsOf(it)[drag.j] = it.poly ? [snap(p.x), snap(p.z)] : snapPoint([p.x, p.z], { r: it, j: drag.j }); if (it.poly) syncOutline(it); draw(); return; }
  if (drag.mode === 'move') {
    const dx = snap(p.x - drag.p.x), dz = snap(p.z - drag.p.z), o = drag.orig, K = KIND[S.sel.kind];
    if (isPoly(S.sel.kind, o)) { const key = o.poly ? 'poly' : 'pts'; it[key] = o[key].map(([x, z]) => [r1(x + dx), r1(z + dz)]); if (it.poly) syncOutline(it); }
    else { const r = rectOf(S.sel.kind, o); setRect(S.sel.kind, it, { x0: r.x0 + dx, x1: r.x1 + dx, z0: r.z0 + dz, z1: r.z1 + dz }); }
    void K; draw(); return;
  }
  if (drag.mode === 'resize') {
    const r = { ...drag.r0 }, K = KIND[S.sel.kind];
    // A turned item is resized in its own frame, so the corner across from the handle stays put.
    const [lx, lz] = drag.a ? rot2(p.x, p.z, drag.c0[0], drag.c0[1], -drag.a) : [p.x, p.z];
    const x = snap(lx), z = snap(lz);
    if (drag.h.includes('w')) r.x0 = Math.min(x, r.x1 - K.min[0]); else r.x1 = Math.max(x, r.x0 + K.min[0]);
    if (drag.h.includes('n')) r.z0 = Math.min(z, r.z1 - K.min[1]); else r.z1 = Math.max(z, r.z0 + K.min[1]);
    if (S.sel.kind === 'wall') { r.x1 = Math.max(r.x1, r.x0 + 60); r.z1 = Math.max(r.z1, r.z0 + 60); }
    if (drag.a) {
      const lc = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2], wc = rot2(lc[0], lc[1], drag.c0[0], drag.c0[1], drag.a);
      const dx = wc[0] - lc[0], dz = wc[1] - lc[1];
      r.x0 += dx; r.x1 += dx; r.z0 += dz; r.z1 += dz;
    }
    setRect(S.sel.kind, it, r);
    if (S.sel.kind === 'villaRow' && it.count && (r.x1 - r.x0) / it.count < MIN_LOT) it.count = Math.max(1, Math.floor((r.x1 - r.x0) / MIN_LOT));
    if (S.sel.kind === 'wall') L().gate.x = clamp(L().gate.x, r.x0 + 20, r.x1 - 20);
    draw(); return;
  }
});
function endDrag(e) {
  if (!drag) return;
  const d = drag; drag = null;
  svg.classList.remove('panning');
  if (d.mode === 'create') {
    const r = S.draft.rect, click = Math.abs(r.x1 - r.x0) < 2 && Math.abs(r.z1 - r.z0) < 2;
    S.draft = null;
    create(d.kind, { x0: Math.min(r.x0, r.x1), x1: Math.max(r.x0, r.x1), z0: Math.min(r.z0, r.z1), z1: Math.max(r.z0, r.z1) }, click);
    return;
  }
  if (d.mode === 'pan') return;
  if (d.moved) { saveLayout(); renderInspector(); } else S.undo.pop();
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('wheel', (e) => { e.preventDefault(); const p = toWorld(e); zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.z); }, { passive: false });
svg.addEventListener('dblclick', (e) => { if (S.draft?.pts) { e.preventDefault(); finishPoly(); } });
$$('[data-zoom]').forEach((b) => b.addEventListener('click', () => (b.dataset.zoom === 'fit' ? fit() : zoomAt(b.dataset.zoom === 'in' ? 1.4 : 1 / 1.4))));

/** The villa of a row under a point on the plan (the row may be turned). */
function villaAt(row, p) {
  const r = rectOf('villaRow', row), [cx, cz] = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
  const [x] = row.rot ? rot2(p.x, p.z, cx, cz, -turnRad(row)) : [p.x];
  return villasOf(row).find((v) => x >= v.lx0 && x < v.lx1) || null;
}

/** Keep an outline building's box (centre and size) in step with its corners. */
function syncOutline(b) {
  const xs = b.poly.map((q) => q[0]), zs = b.poly.map((q) => q[1]);
  b.x = r1((Math.min(...xs) + Math.max(...xs)) / 2); b.z = r1((Math.min(...zs) + Math.max(...zs)) / 2);
  b.w = r1(Math.max(6, Math.max(...xs) - Math.min(...xs))); b.d = r1(Math.max(6, Math.max(...zs) - Math.min(...zs)));
}
function addVertex(sel, p) {
  const it = itemOf(sel), pts = ptsOf(it), closed = Boolean(it.poly); let best = 0, bd = Infinity;
  for (let j = 0; j < pts.length - (closed ? 0 : 1); j++) {
    const [a, b] = [pts[j], pts[(j + 1) % pts.length]], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
    const t = clamp(((p.x - a[0]) * dx + (p.z - a[1]) * dz) / L2, 0, 1), d = Math.hypot(a[0] + dx * t - p.x, a[1] + dz * t - p.z);
    if (d < bd) { bd = d; best = j; }
  }
  mark();
  pts.splice(best + 1, 0, [snap(p.x), snap(p.z)]);
  if (it.poly) syncOutline(it);
  S.vsel = best + 1; draw(); saveLayout();
}
function finishMeasure([a, b]) {
  const measured = Math.hypot(b[0] - a[0], b[1] - a[1]);
  S.draft = null;
  if (measured < 0.5) { say('Click two points further apart.'); return; }
  const answer = prompt(`On your drawing these points are ${r1(measured)} m apart. What is the real distance in metres?`, String(r1(measured)));
  const real = Number(String(answer || '').replace(',', '.'));
  if (!(real > 0)) { setTool('select'); return; }
  const f = real / measured, mp = L().masterplan;
  mark();
  mp.w = r1(mp.w * f); mp.x = r1(a[0] + (mp.x - a[0]) * f); mp.z = r1(a[1] + (mp.z - a[1]) * f);
  saveLayout(); setTool('select'); renderInspector();
  say('Scale set. Now draw on top of the masterplan.');
}

/* keyboard */
const typing = (e) => e.target.closest?.('input,select,textarea,[contenteditable]');
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !typing(e)) { spaceDown = true; svg.classList.add('pan'); if (S.tab === 'layout') e.preventDefault(); }
  if (S.tab !== 'layout' || typing(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd' && S.sel) { e.preventDefault(); duplicate(); return; }
  if (e.key === 'Escape') { if (S.draft) { S.draft = null; setTool('select'); } else { S.sel = null; S.vsel = null; draw(); renderInspector(); } return; }
  if (e.key === 'Enter' && S.draft?.pts) { finishPoly(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); removeSelected(); return; }
  if (e.key.startsWith('Arrow') && S.sel && !['wall', 'gate'].includes(S.sel.kind)) {
    e.preventDefault();
    const step = e.shiftKey ? 5 : 0.5, dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    mark(); nudge(dx, dz); return;
  }
  if (!mod && !e.altKey) { const t = TOOLS.find((x) => x && x[2] === e.key.toLowerCase()); if (t) setTool(t[0]); }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; svg.classList.toggle('pan', S.tool === 'select'); } });
function nudge(dx, dz) {
  const it = itemOf(S.sel);
  if (isPoly(S.sel.kind, it)) { const key = it.poly ? 'poly' : 'pts'; it[key] = it[key].map(([x, z]) => [r1(x + dx), r1(z + dz)]); if (it.poly) syncOutline(it); }
  else { const r = rectOf(S.sel.kind, it); setRect(S.sel.kind, it, { x0: r.x0 + dx, x1: r.x1 + dx, z0: r.z0 + dz, z1: r.z1 + dz }); }
  draw(); saveLayout();
}
function removeSelected() {
  const sel = S.sel, K = KIND[sel.kind];
  if (sel.kind === 'wall' || sel.kind === 'gate') { say('The wall and gate stay. Drag their edges to change them.'); return; }
  mark();
  if (isPoly(sel.kind, itemOf(sel)) && S.vsel != null && ptsOf(itemOf(sel)).length > (itemOf(sel).poly ? 3 : 2)) { ptsOf(itemOf(sel)).splice(S.vsel, 1); if (itemOf(sel).poly) syncOutline(itemOf(sel)); S.vsel = null; }
  else {
    if (K.single) L()[K.key] = null; else L()[K.key].splice(sel.i, 1);
    S.sel = null; S.vsel = null;
    if (sel.kind === 'building') pruneUnits();
  }
  draw(); renderInspector(); saveLayout();
}
function duplicate() {
  const sel = S.sel, K = KIND[sel.kind];
  if (K.single) { say(`A compound has one ${K.label.toLowerCase()}.`); return; }
  mark();
  const copy = JSON.parse(JSON.stringify(itemOf(sel)));
  if (isPoly(sel.kind, copy)) { const key = copy.poly ? 'poly' : 'pts'; copy[key] = copy[key].map(([x, z]) => [x + 10, z + 10]); if (copy.poly) syncOutline(copy); }
  else { const r = rectOf(sel.kind, copy); setRect(sel.kind, copy, { x0: r.x0 + 10, x1: r.x1 + 10, z0: r.z0 + 10, z1: r.z1 + 10 }); }
  if (sel.kind === 'building') copy.id = nextBuildingId();
  if (sel.kind === 'villaRow') { copy.id = nextRowId(); copy.street = `${copy.id} Street`; }
  L()[K.key].push(copy);
  S.sel = { kind: sel.kind, i: L()[K.key].length - 1 };
  draw(); renderInspector(); saveLayout();
}

/* ── reading the masterplan with AI ──────────────────────────────────────────
   The server finds the boundary, gate, buildings, villas, roads, pools, courts and playground
   (in picture pixels, with a scale). Here that becomes shapes: the plan is turned so the gate is
   at the bottom (south), villas are grouped into rows facing their street, and every building's
   lobby faces its nearest road. It is a draft: everything stays editable and Ctrl+Z undoes it. */
const v2 = { add: (a, b) => [a[0] + b[0], a[1] + b[1]], sub: (a, b) => [a[0] - b[0], a[1] - b[1]], mul: (a, k) => [a[0] * k, a[1] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1], len: (a) => Math.hypot(a[0], a[1]) };
const unit = (a) => { const l = v2.len(a) || 1; return [a[0] / l, a[1] / l]; };
function nearestOnRoads(p, roads) {
  let best = null;
  for (const r of roads) for (let i = 0; i < r.pts.length - 1; i++) {
    const a = r.pts[i], b = r.pts[i + 1], ab = v2.sub(b, a), L2 = v2.dot(ab, ab) || 1;
    const t = clamp(v2.dot(v2.sub(p, a), ab) / L2, 0, 1), q = v2.add(a, v2.mul(ab, t)), d = v2.len(v2.sub(p, q));
    if (!best || d < best.d) best = { d, q };
  }
  return best;
}
/** A 4-corner footprint as centre, width, depth and turn (degrees, width along the first edge). */
function boxOf(pts) {
  const c = [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length];
  const e1 = v2.sub(pts[1], pts[0]), e2 = v2.sub(pts[2], pts[1]);
  let w = v2.len(e1), d = v2.len(e2), rot = (Math.atan2(e1[1], e1[0]) * 180) / Math.PI;
  while (rot > 90) rot -= 180; while (rot < -90) rot += 180;
  if (Math.abs(rot) > 45) { [w, d] = [d, w]; rot += rot > 0 ? -90 : 90; }
  return { x: r1(c[0]), z: r1(c[1]), w: r1(w), d: r1(d), rot: Math.round(rot) };
}
const isBoxy = (pts) => {
  if (pts.length !== 4) return false;
  for (let i = 0; i < 4; i++) { const a = unit(v2.sub(pts[(i + 1) % 4], pts[i])), b = unit(v2.sub(pts[(i + 2) % 4], pts[(i + 1) % 4])); if (Math.abs(v2.dot(a, b)) > 0.26) return false; }
  return true;
};
/** The smallest turned rectangle round any outline (rounded pools, odd clubhouses), as boxOf gives it. */
function fitRect(pts) {
  if (pts.length === 4 && isBoxy(pts)) return boxOf(pts);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const e = unit(v2.sub(pts[(i + 1) % pts.length], pts[i])), f = [-e[1], e[0]];
    if (!e[0] && !e[1]) continue;
    const us = pts.map((p) => v2.dot(p, e)), ws = pts.map((p) => v2.dot(p, f));
    const u0 = Math.min(...us), u1 = Math.max(...us), w0 = Math.min(...ws), w1 = Math.max(...ws), area = (u1 - u0) * (w1 - w0);
    if (!best || area < best.area - 1e-6) best = { area, corners: [v2.add(v2.mul(e, u0), v2.mul(f, w0)), v2.add(v2.mul(e, u1), v2.mul(f, w0)), v2.add(v2.mul(e, u1), v2.mul(f, w1)), v2.add(v2.mul(e, u0), v2.mul(f, w1))] };
  }
  return best ? boxOf(best.corners) : null;
}

function draftFromDetection(det, mpNow) {
  const W = det.width, H = det.height, mpp = det.metersPerPixel;
  // Which side is the gate on? Turn the plan so it is at the bottom.
  const bpts = det.boundary || [[0, 0], [W, 0], [W, H], [0, H]];
  const bx0 = Math.min(...bpts.map((p) => p[0])), bx1 = Math.max(...bpts.map((p) => p[0])), by0 = Math.min(...bpts.map((p) => p[1])), by1 = Math.max(...bpts.map((p) => p[1]));
  let rot = 0;
  const gate = det.gates?.[0];
  if (gate) {
    const dist = { bottom: Math.abs(gate[1] - by1), top: Math.abs(gate[1] - by0), left: Math.abs(gate[0] - bx0), right: Math.abs(gate[0] - bx1) };
    const side = Object.entries(dist).sort((a, b) => a[1] - b[1])[0][0];
    rot = { bottom: 0, top: 180, left: -90, right: 90 }[side];
  }
  const cx = mpNow?.x ?? 0, cz = mpNow?.z ?? 0, a = (rot * Math.PI) / 180;
  const toW = ([px, py]) => { const lx = (px - W / 2) * mpp, lz = (py - H / 2) * mpp; return rot2(cx + lx, cz + lz, cx, cz, a).map(r1); };
  const lay = normaliseLayout(null);
  lay.masterplan = { ...(mpNow || {}), x: cx, z: cz, w: r1(W * mpp), aspect: H / W, rot, opacity: mpNow?.opacity ?? 0.75 };
  // Wall round the boundary, gate where the plan has it.
  const wb = bpts.map(toW);
  lay.wall = { x0: r1(Math.min(...wb.map((p) => p[0]))), x1: r1(Math.max(...wb.map((p) => p[0]))), z0: r1(Math.min(...wb.map((p) => p[1]))), z1: r1(Math.max(...wb.map((p) => p[1]))) };
  lay.gate = { x: r1(clamp(gate ? toW(gate)[0] : (lay.wall.x0 + lay.wall.x1) / 2, lay.wall.x0 + 20, lay.wall.x1 - 20)) };
  lay.roads = det.roads.map((r, i) => ({ id: `r${i + 1}`, pts: r.points.map(toW), w: r1(clamp(r.widthPx * mpp, 5, 30)) })).filter((r) => r.pts.length >= 2);
  // Buildings and the clubhouse.
  const sides = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
  let id = 0, club = null;
  for (const b of det.buildings) {
    const pts = b.polygon.map(toW);
    if (b.kind === 'clubhouse') { const bx = fitRect(pts); if (bx && (!club || bx.w * bx.d > club.w * club.d)) club = bx; continue; }
    const floors = b.floors || (b.kind === 'tower' ? 14 : b.kind === 'commercial' || b.kind === 'other' ? 2 : 7);
    const base = { id: ++id, name: b.label || '', floors, tower: b.kind === 'tower', entry: 'S' };
    if (isBoxy(pts)) {
      const bx = boxOf(pts);
      // Lobby on the side nearest a road.
      let bestSide = 'S', bestD = Infinity;
      for (const [k, [nx, nz]] of Object.entries(sides)) {
        const [mx, mz] = rot2(bx.x + (nx * bx.w) / 2, bx.z + (nz * bx.d) / 2, bx.x, bx.z, (bx.rot * Math.PI) / 180);
        const near = nearestOnRoads([mx, mz], lay.roads);
        if (near && near.d < bestD) { bestD = near.d; bestSide = k; }
      }
      lay.buildings.push({ ...base, ...bx, w: Math.max(6, bx.w), d: Math.max(6, bx.d), entry: bestSide });
    } else {
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      lay.buildings.push({ ...base, poly: pts, rot: 0, x: r1((Math.min(...xs) + Math.max(...xs)) / 2), z: r1((Math.min(...zs) + Math.max(...zs)) / 2), w: r1(Math.max(6, Math.max(...xs) - Math.min(...xs))), d: r1(Math.max(6, Math.max(...zs) - Math.min(...zs))) });
    }
  }
  if (club) lay.clubhouse = { x: club.x, z: club.z, w: Math.max(14, club.w), d: Math.max(8, club.d), rot: club.rot };
  // Villas: first find the rows (houses lined up along one of their own edges, close together),
  // then turn the whole row to face the road most of its houses are next to.
  const vs = det.villas.map((v) => {
    const pts = v.polygon.map(toW), c = [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length];
    const e = pts.length >= 3 ? unit(v2.sub(pts[1], pts[0])) : [1, 0];
    return { c, axes: [e, [-e[1], e[0]]], type: v.type };
  });
  const grow = (seed, t, free) => {
    const n = [-t[1], t[0]], items = [seed];
    for (let added = true; added;) {
      added = false;
      for (const u of free) {
        if (items.includes(u) || Math.abs(v2.dot(v2.sub(u.c, seed.c), n)) >= 7) continue;
        if (Math.max(Math.abs(v2.dot(u.axes[0], t)), Math.abs(v2.dot(u.axes[1], t))) < 0.97) continue;
        if (items.some((o) => v2.len(v2.sub(o.c, u.c)) < 40)) { items.push(u); added = true; }
      }
    }
    return items;
  };
  const rows = [], free = new Set(vs);
  for (const v of vs) {
    if (!free.has(v)) continue;
    const opts = v.axes.map((t) => ({ t, items: grow(v, t, free) })).sort((p, q) => q.items.length - p.items.length);
    let { t, items } = opts[0];
    // Which side is the street? Vote: each house looks at its nearest road.
    let vote = [0, 0];
    for (const o of items) { const near = nearestOnRoads(o.c, lay.roads); if (near && near.d > 0.5) vote = v2.add(vote, v2.mul(unit(v2.sub(o.c, near.q)), 1 / (1 + near.d / 20))); }
    if (items.length === 1) {
      // A house on its own: its row runs along the edge that faces away from the road.
      const a0 = Math.abs(v2.dot(vote, v.axes[0])), a1 = Math.abs(v2.dot(vote, v.axes[1]));
      t = a0 > a1 ? v.axes[1] : v.axes[0];
    }
    let n = [-t[1], t[0]];
    if (v2.dot(vote, n) < 0 || (!vote[0] && !vote[1] && n[1] < 0)) n = v2.mul(n, -1);
    items.forEach((o) => free.delete(o));
    rows.push({ n, items });
  }
  rows.forEach((row, i) => {
    const n = row.n, t = [-n[1], n[0]];
    const ss = row.items.map((o) => v2.dot(o.c, t)).sort((p, q) => p - q), dd = row.items.map((o) => v2.dot(o.c, n));
    const gaps = ss.slice(1).map((s2, k) => s2 - ss[k]).filter((g) => g > 1);
    const count = row.items.length, lot = Math.max(MIN_LOT, gaps.length ? gaps.sort((p, q) => p - q)[Math.floor(gaps.length / 2)] : 18);
    const L = Math.max(count * MIN_LOT, ss[ss.length - 1] - ss[0] + lot);
    const sMid = (ss[0] + ss[ss.length - 1]) / 2, dMid = dd.reduce((p, q) => p + q, 0) / dd.length;
    // The row's own frame: x along the street (t), z away from it (n) means doors face north.
    const turn = Math.atan2(t[1], t[0]);
    const zAxis = [-Math.sin(turn), Math.cos(turn)];
    const face = v2.dot(n, zAxis) > 0 ? 'N' : 'S';
    const mid = v2.add(v2.mul(t, sMid), v2.mul(n, dMid));
    const P = v2.add(mid, v2.mul(zAxis, face === 'N' ? 5 : -5));
    const D = 32, rid = String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '');
    lay.villaRows.push({ id: rid, street: `${rid} Street`, face, front: r1(face === 'N' ? P[1] - D / 2 : P[1] + D / 2), back: r1(face === 'N' ? P[1] + D / 2 : P[1] - D / 2), spans: [[r1(P[0] - L / 2), r1(P[0] + L / 2)]], setback: 5.5, pool: false, type: '', count, rot: Math.round((turn * 180) / Math.PI) });
  });
  // Pools, courts and the playground.
  lay.pools = det.pools.map((pp) => fitRect(pp.map(toW))).filter(Boolean).map((b) => ({ ...b, w: Math.max(3, b.w), d: Math.max(3, b.d) }));
  lay.courts = det.courts.map((pp) => fitRect(pp.map(toW))).filter(Boolean).map((b) => { const hw = clamp(b.w, 8, 40) / 2, hd = clamp(b.d, 8, 40) / 2; return { x0: r1(b.x - hw), x1: r1(b.x + hw), z0: r1(b.z - hd), z1: r1(b.z + hd) }; });
  if (det.playgrounds[0]) { const pts = det.playgrounds[0].map(toW), xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]); lay.playground = { x0: r1(Math.min(...xs)), x1: r1(Math.max(Math.min(...xs) + 12, Math.max(...xs))), z0: r1(Math.min(...zs)), z1: r1(Math.max(Math.min(...zs) + 10, Math.max(...zs))) }; }
  return { lay, rows: rows.length, villas: vs.length };
}

async function readWithAi() {
  const mp = L()?.masterplan;
  if (!mp) { say('Upload your masterplan first.'); return; }
  const drawn = L().buildings.length + L().villaRows.length + L().roads.length;
  if (drawn && !confirm('Replace your drawing with what the AI finds on the masterplan? You can undo it with Ctrl+Z.')) return;
  await flushSave().catch(() => {});
  const veil = document.createElement('div'); veil.className = 'busy-veil';
  veil.innerHTML = '<div style="text-align:center;max-width:360px"><div class="spin"></div><p><b>Reading your masterplan…</b><br>Finding buildings, villas, roads and pools. This takes about a minute.</p></div>';
  board.appendChild(veil);
  try {
    const { detection } = await api(`/compounds/${ID}/read-masterplan`, { method: 'POST', body: {} });
    const { lay, rows, villas } = draftFromDetection(detection, mp);
    mark();
    S.layout = lay; S.sel = null;
    pruneUnits(); fit(); renderInspector(); saveLayout();
    const wide = Math.round(detection.width * detection.metersPerPixel);
    say(`Found ${lay.buildings.length} buildings, ${villas} villas in ${rows} rows and ${lay.roads.length} roads. Scale ${detection.scaleSource === 'estimate' ? 'estimated' : `from the ${detection.scaleSource}`}: the plan is ${wide} m wide. Check each shape and drag to fix it. Ctrl+Z undoes all of it.`, 12000);
    if (detection.scaleSource === 'estimate') setTimeout(() => say('The scale is an estimate. Use "Set the scale" with two points you know to make every size exact.', 9000), 12500);
  } catch (e) { say(e.message, 8000); }
  finally { veil.remove(); }
}

/* ── the developer's own 3D models ─────────────────────────────────────────
   A model is uploaded once (importer.js) and can be used on any building, villa type or the
   clubhouse. `target` says where: "building.3", "clubhouse", "villaType.0". */
const targetOf = (t) => { const [kind, i] = t.split('.'); return kind === 'building' ? L().buildings[i] : kind === 'clubhouse' ? L().clubhouse : S.c.villaTypes[i]; };
function modelBox(target) {
  const it = targetOf(target), models = S.c.models || [], m = models.find((x) => x.id === it?.model);
  const what = target.startsWith('villaType') ? 'every villa of this type' : 'this building';
  return `<div class="mdl"><b>3D model</b>
    ${m ? `<small>${esc(m.name)} · ${m.size.w} × ${m.size.d} × ${m.size.h} m${m.fit ? ' · stretched to fit' : ''}</small>
      <div class="acts" style="margin:0"><button class="btn sm" type="button" data-model-add="${target}">Replace</button><button class="btn sm" type="button" data-model-fit="${m.id}">${m.fit ? 'Use its real size' : 'Stretch to fit'}</button><button class="btn sm danger" type="button" data-model-del="${target}">Remove</button></div>`
      : `<small>Upload your own 3D model and buyers see ${what} exactly as designed.</small>
      <button class="btn sm primary" type="button" data-model-add="${target}">Add your 3D model</button>`}
    ${models.length && !m ? `<select data-model-pick="${target}" aria-label="Use a model you uploaded"><option value="">Or use a model you uploaded…</option>${models.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} · ${x.size.w} × ${x.size.d} m</option>`).join('')}</select>` : ''}
  </div>`;
}
const saveModelsAndTarget = (target) => {
  const fields = { models: S.c.models };
  if (target.startsWith('villaType')) fields.villaTypes = S.c.villaTypes; else { mark(); fields.layout = { ...S.layout, custom: true }; }
  queueSave(fields, 300);
};
async function modelAction(e) {
  const add = e.target.closest('[data-model-add]'), del = e.target.closest('[data-model-del]'), fit = e.target.closest('[data-model-fit]');
  if (!add && !del && !fit) return false;
  e.preventDefault();
  if (fit) { const m = S.c.models.find((x) => x.id === fit.dataset.modelFit); m.fit = !m.fit; queueSave({ models: S.c.models }, 300); refreshModelViews(); return true; }
  const target = (add || del).dataset.modelAdd || (add || del).dataset.modelDel, it = targetOf(target);
  if (del) { delete it.model; saveModelsAndTarget(target); refreshModelViews(); return true; }
  await flushSave().catch(() => {});
  const label = target === 'clubhouse' ? 'Clubhouse' : target.startsWith('building') ? buildingLabel(it) : it.name || 'Villa';
  const model = await openImporter({ api: Biz.API, compoundId: ID, token: Biz.store.get('lvb_user'), title: `3D model: ${label}`, name: label });
  if (!model) return true;
  S.c.models ||= [];
  let n = S.c.models.length + 1; while (S.c.models.some((x) => x.id === `M${n}`)) n++;
  const saved = { id: `M${n}`, ...model };
  S.c.models.push(saved);
  it.model = saved.id;
  saveModelsAndTarget(target);
  refreshModelViews();
  say('Model saved. Open "Preview in 3D" to see it in the compound.');
  return true;
}
function refreshModelViews() { if (S.tab === 'types') renderTypes(); else { draw(); renderInspector(); } }
document.addEventListener('change', (e) => {
  const sel = e.target.closest?.('[data-model-pick]'); if (!sel || !sel.value) return;
  const target = sel.dataset.modelPick; targetOf(target).model = sel.value;
  saveModelsAndTarget(target); refreshModelViews();
});
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-model-add],[data-model-del],[data-model-fit]')) modelAction(e); });

/* ── inspector ────────────────────────────────────────────────────────── */
const field = (label, input, cls = '') => `<label class="f ${cls}">${label}${input}</label>`;
const num = (name, v, min, max, step = 0.5) => `<input type="number" data-f="${name}" value="${esc(v ?? '')}" min="${min}" max="${max}" step="${step}" inputmode="decimal">`;
const txt = (name, v, max = 40, ph = '') => `<input data-f="${name}" value="${esc(v ?? '')}" maxlength="${max}" placeholder="${esc(ph)}">`;
const segBtns = (name, value, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-seg="${name}" data-v="${v}" aria-pressed="${String(value) === String(v)}">${esc(l)}</button>`).join('')}</div>`;

function warnings() {
  const lay = L(), out = [], w = lay.wall;
  const items = [];
  lay.buildings.forEach((b, i) => items.push({ kind: 'building', i, name: buildingLabel(b), r: boundsOf('building', b), turned: Boolean(b.rot || b.poly) }));
  lay.villaRows.forEach((r, i) => items.push({ kind: 'villaRow', i, name: `Villa row ${r.id}`, r: boundsOf('villaRow', r), turned: Boolean(r.rot) }));
  lay.pools.forEach((p, i) => items.push({ kind: 'pool', i, name: `Pool ${i + 1}`, r: boundsOf('pool', p), turned: Boolean(p.rot) }));
  lay.courts.forEach((c, i) => items.push({ kind: 'court', i, name: `Court ${i + 1}`, r: c }));
  if (lay.clubhouse) items.push({ kind: 'clubhouse', name: 'Clubhouse', r: boundsOf('clubhouse', lay.clubhouse), turned: Boolean(lay.clubhouse.rot) });
  if (lay.playground) items.push({ kind: 'playground', name: 'Playground', r: lay.playground });
  const over = (a, b) => a.x0 < b.x1 - 0.2 && a.x1 > b.x0 + 0.2 && a.z0 < b.z1 - 0.2 && a.z1 > b.z0 + 0.2;
  for (const it of items) if (it.r.x0 < w.x0 || it.r.x1 > w.x1 || it.r.z0 < w.z0 || it.r.z1 > w.z1) out.push({ ...it, text: `${it.name} is outside the wall.` });
  // Turned shapes are checked by the box round them, so only straight ones are flagged as overlapping.
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) if (!items[a].turned && !items[b].turned && over(items[a].r, items[b].r)) out.push({ ...items[a], text: `${items[a].name} overlaps ${items[b].name}.` });
  lay.villaRows.forEach((r, i) => {
    const depth = Math.abs(r.back - r.front), width = r.spans[0][1] - r.spans[0][0];
    if (depth < MIN_ROW_DEPTH) out.push({ kind: 'villaRow', i, text: `Villa row ${r.id} is ${r1(depth)} m deep. Villas need ${MIN_ROW_DEPTH} m.` });
    if (width / villaCount(r) < MIN_LOT) out.push({ kind: 'villaRow', i, text: `Villa row ${r.id} is too short for ${villaCount(r)} villas.` });
  });
  const ids = new Set(); lay.buildings.forEach((b, i) => { if (ids.has(b.id)) out.push({ kind: 'building', i, text: `Two buildings use number ${b.id}.` }); ids.add(b.id); });
  if (!lay.roads.length && (lay.buildings.length || lay.villaRows.length)) out.push({ text: 'No roads yet. Draw the streets with the Road tool (D).' });
  return out.slice(0, 12);
}
function siteInspector() {
  const lay = L(), mp = lay.masterplan, w = lay.wall;
  const homes = lay.buildings.reduce((n, b) => n + b.floors * perFloorOf(b), 0), villas = allVillas().length;
  const warns = warnings();
  return `<h3>Your compound</h3><p class="sub">Select something on the drawing to change it.</p>
    <div class="counts"><div><b>${lay.buildings.length}</b><span>Buildings</span></div><div><b>${villas}</b><span>Villas</span></div><div><b>${lay.roads.length}</b><span>Roads</span></div></div>
    <div class="sect"><h4>Masterplan</h4>
      ${mp ? `<div class="fields">
        ${field('Width in metres', num('mp.w', mp.w, 20, 8000, 1))}
        ${field('Turn (degrees)', num('mp.rot', mp.rot, -180, 180, 0.5))}
        ${field('How strong the picture shows', `<input type="range" data-f="mp.opacity" min="0.1" max="1" step="0.05" value="${mp.opacity}">`, 'full')}
        <label class="check"><input type="checkbox" data-f="mp.ground" ${mp.ground ? 'checked' : ''}>Use it as the ground in 3D (your own gardens, paving and roads)</label>
        ${mp.ground ? `<label class="check"><input type="checkbox" data-f="mp.trees" ${mp.trees !== false ? 'checked' : ''}>Add 3D trees on the lawns</label>` : ''}
      </div>
      <div class="acts"><button class="btn sm primary" type="button" data-act="readai">Read it with AI</button></div>
      <p class="keys">AI finds the buildings, villas, roads, pools and scale for you, as a draft to check.</p>
      <div class="acts"><button class="btn sm" type="button" data-act="measure">Set the scale</button><button class="btn sm" type="button" data-act="mpmove">Move it</button><button class="btn sm" type="button" data-act="upload">Replace</button><button class="btn sm danger" type="button" data-act="mpremove">Remove</button></div>
      <p class="keys">Set the scale: click two points you know the distance between, like the ends of a road, then type the real metres.</p>`
      : `<p class="keys">Upload your masterplan to trace over it. A picture or a PDF.</p><div class="acts"><button class="btn sm primary" type="button" data-act="upload">Upload masterplan</button></div>`}
    </div>
    <div class="sect"><h4>Outside look</h4><p class="keys">${(lay.looks || []).length ? `${lay.looks.length} look${lay.looks.length > 1 ? 's' : ''} set from your photos.` : 'Add a photo of your buildings and AI matches their colours, materials, windows and roof in 3D.'}</p>
      <div class="acts"><button class="btn sm${(lay.looks || []).length ? '' : ' primary'}" type="button" data-goto="look">${(lay.looks || []).length ? 'Change the look' : 'Match my buildings'}</button></div></div>
    <div class="sect"><h4>Wall and gate</h4><div class="fields">
      ${field('Width (m)', num('wall.w', r1(w.x1 - w.x0), 60, 5000, 1))}${field('Depth (m)', num('wall.d', r1(w.z1 - w.z0), 60, 5000, 1))}
      ${field('Gate on the south side (m from the left)', num('gate.x', r1(lay.gate.x - w.x0), 20, w.x1 - w.x0 - 20, 0.5), 'full')}
    </div><p class="keys">Click the dashed wall to resize it, or drag the gold gate.</p></div>
    <div class="sect"><h4>Checks</h4><ul class="warns">${warns.length ? warns.map((x, j) => `<li data-warn="${j}">${esc(x.text)}</li>`).join('') : '<li class="ok">Everything fits.</li>'}</ul></div>
    <div class="sect"><h4>Shortcuts</h4><p class="keys"><kbd>V</kbd> select · <kbd>B</kbd> building · <kbd>T</kbd> tower · <kbd>R</kbd> villas · <kbd>D</kbd> road<br><kbd>Space</kbd> + drag or right-drag to move around · wheel to zoom<br><kbd>Del</kbd> delete · <kbd>Ctrl</kbd>+<kbd>D</kbd> copy · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo · arrows nudge</p></div>
    <p class="keys">${homes ? `${homes} apartments and ${villas} villas. To mark homes sold or reserved, click a building or a villa row.` : ''}</p>`;
}
const ST_BTNS = [['available', 'Available'], ['reserved', 'Reserved'], ['sold', 'Sold']];
const stSeg = (attr, cur) => `<div class="seg st-seg" role="group">${ST_BTNS.map(([v, l]) => `<button type="button" ${attr}="${v}" class="sb-${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
const tally = (list) => {
  const n = (st) => list.filter((x) => (x.status || 'available') === st).length;
  return `<div class="tally"><span class="t-available"><b>${n('available')}</b> available</span><span class="t-reserved"><b>${n('reserved')}</b> reserved</span><span class="t-sold"><b>${n('sold')}</b> sold</span></div>`;
};
/** A building's homes floor by floor: click one to set its status and price. */
function buildingSales(b) {
  const list = unitsOf(b), per = perFloorOf(b), cols = colsOfB(b), places = 2 * cols;
  const at = new Map(list.map((u) => [`${u.floor}:${u.slot}`, u]));
  const { slots } = slotsFor(per);
  const pick = S.home?.b === b.id ? at.get(`${S.home.floor}:${S.home.slot}`) : null;
  const rows = [...Array(b.floors).keys()].reverse().map((fl) => `<div class="bg-row" style="grid-template-columns:30px repeat(${places},minmax(0,1fr))"><span class="bg-fl">${fl === 0 ? 'G' : fl}</span>${[...Array(places).keys()].map((sl) => {
    const u = at.get(`${fl}:${sl}`);
    if (!u && list.length) return `<button type="button" class="bg-cell none" data-home="${fl}:${sl}" title="No home listed here · click to add one">+</button>`;
    if (!u && !slots.includes(sl)) return '<span class="bg-cell none off"></span>';
    const st = u?.status || 'available', name = u?.num || homeNumber('num', b, fl, sl);
    return `<button type="button" class="bg-cell c-${st}${pick === u && u ? ' on' : ''}" data-home="${fl}:${sl}" title="Home ${esc(name)} · ${st[0].toUpperCase() + st.slice(1)}">${esc(name)}</button>`;
  }).join('')}</div>`).join('');
  return `<div class="sect"><h4>Homes and sales</h4>
    <div class="fields">${field('Homes a floor', `<select data-per>${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option ${n === per ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
      ${field('Floor height (m)', `<input type="number" data-f="floorH" value="${esc(b.floorH ?? '')}" min="2.8" max="4.5" step="0.05" placeholder="3.2" inputmode="decimal">`)}</div>
    ${list.length ? tally(list) : `<p class="keys">No homes listed yet: buyers see ${per} a floor, all available. Click a home to set it.</p>`}
    <div class="bgrid" role="group" aria-label="Homes by floor">${rows}</div>
    ${pick ? `<div class="pick"><b>Home ${esc(pick.num)}</b><small>${pick.floor === 0 ? 'Ground floor' : `Floor ${pick.floor}`} · ${esc(slotName(b, pick.slot))}</small>
      ${stSeg('data-hs', pick.status)}
      <div class="fields">${field(`Price (${esc(S.c.currency)})`, `<input data-hprice value="${fmtPrice(pick.price)}" inputmode="decimal" placeholder="On request">`)}${field('Type', `<select data-htype>${typeOptions(S.c.homeTypes, pick.type)}</select>`)}</div></div>`
      : '<p class="keys">Click a home above to mark it available, reserved or sold.</p>'}
    <div class="acts all-st"><span>Whole building:</span>${ST_BTNS.map(([v, l]) => `<button class="btn sm sb-${v}" type="button" data-all-st="${v}">${l}</button>`).join('')}</div>
  </div>`;
}
/** A row's villas: click one (here or on the drawing) to set its status and price. */
function rowSales(row) {
  const rec = new Map(S.c.villas.map((x) => [x.id, x])), vs = villasOf(row);
  const list = vs.map((v) => ({ ...v, status: rec.get(v.id)?.status || 'available' }));
  const pick = S.villa && vs.some((v) => v.id === S.villa) ? villaRecord(S.villa) : null;
  return `<div class="sect"><h4>Villas and sales</h4>${tally(list)}
    <div class="vg">${list.map((v) => `<button type="button" class="bg-cell c-${v.status}${pick?.id === v.id ? ' on' : ''}" data-villa="${esc(v.id)}" title="Villa ${esc(v.id)}">${esc(v.id)}</button>`).join('')}</div>
    ${pick ? `<div class="pick"><b>Villa ${esc(pick.id)}</b><small>${esc(row.street)}</small>
      ${stSeg('data-vs', pick.status)}
      <div class="fields">${field(`Price (${esc(S.c.currency)})`, `<input data-vprice value="${fmtPrice(pick.price)}" inputmode="decimal" placeholder="On request">`)}${field('Type', `<select data-vtype>${typeOptions(S.c.villaTypes, pick.type)}</select>`)}</div></div>`
      : '<p class="keys">Click a villa, here or on the drawing, to mark it available, reserved or sold.</p>'}
    <div class="acts all-st"><span>Whole row:</span>${ST_BTNS.map(([v, l]) => `<button class="btn sm sb-${v}" type="button" data-row-st="${v}">${l}</button>`).join('')}</div>
  </div>`;
}
function renderInspector() {
  const box = $('#insp');
  if (!S.layout) { box.innerHTML = ''; return; }
  const sel = S.sel, it = itemOf(sel);
  if (!it) { box.innerHTML = siteInspector(); return; }
  const K = KIND[sel.kind];
  let body = '';
  const acts = (dup = true) => `<div class="acts">${dup && !K.single ? '<button class="btn sm" type="button" data-act="dup">Copy</button>' : ''}<button class="btn sm danger" type="button" data-act="del">Delete</button></div>`;
  if (sel.kind === 'building') {
    const homes = S.c.units.filter((u) => u.building === it.id).length;
    body = `<h3>${esc(buildingLabel(it))}</h3><p class="sub">${it.tower ? 'Tower' : 'Apartment building'} · ${homes ? `${homes} homes listed` : 'no homes listed yet'}</p>
      <div class="fields">${field('Name', txt('name', it.name, 40, `Building ${it.id}`), 'full')}${field('Number', num('id', it.id, 1, 9999, 1))}${field('Floors', num('floors', it.floors, 1, 60, 1))}
      ${it.poly ? `<p class="keys" style="grid-column:1/-1">Drawn outline with ${it.poly.length} corners. Drag a corner to move it, double-click a wall to add one.</p>`
        : `${field('Width (m)', num('w', it.w, 6, 120))}${field('Depth (m)', num('d', it.d, 6, 120))}${field('Turn (°)', num('rot', it.rot || 0, -180, 180, 1))}`}
      <label class="check"><input type="checkbox" data-f="tower" ${it.tower ? 'checked' : ''}>Tower (one home in each corner)</label>
      ${it.poly ? '' : `<div class="f full">Lobby side${segBtns('entry', it.entry || 'S', Object.entries(SIDES))}</div>`}</div>
      ${buildingSales(it)}
      <p class="keys">Every home in a table, and Excel import: <a href="#" data-goto="homes">Homes and prices</a>.</p>
      ${lookPick('apartments', it.look)}${modelBox(`building.${sel.i}`)}${acts()}`;
  } else if (sel.kind === 'villaRow') {
    const width = it.spans[0][1] - it.spans[0][0], depth = Math.abs(it.back - it.front), n = villaCount(it);
    const types = S.c.villaTypes || [];
    body = `<h3>Villa row ${esc(it.id)}</h3><p class="sub">${n} villas · ${r1(width / n)} m plots · ${r1(depth)} m deep</p>
      <div class="fields">${field('Row letter', txt('id', it.id, 8))}${field('Villas', num('count', it.count || n, 1, Math.max(1, Math.floor(width / MIN_LOT)), 1))}
      ${field('Street name', txt('street', it.street, 40), 'full')}
      <div class="f full">The street is on the${segBtns('face', it.face, [['N', 'North side'], ['S', 'South side']])}</div>
      ${field('Front garden (m)', num('setback', it.setback ?? 5.5, 2, 20))}${field('Turn (°)', num('rot', it.rot || 0, -180, 180, 1))}
      ${field('Villa type', `<select data-f="type"><option value="">${types.length ? 'Choose' : 'Add one in Home types'}</option>${types.map((t) => `<option value="${esc(t.id)}" ${t.id === it.type ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`)}
      <label class="check"><input type="checkbox" data-f="pool" ${it.pool ? 'checked' : ''}>Private pools in the back gardens</label></div>
      <p class="keys">The thick line is the street side, where the front doors are. Drag the round handle to turn the row.</p>
      ${rowSales(it)}
      ${lookPick('villas', it.look)}${acts()}`;
  } else if (sel.kind === 'road' || sel.kind === 'path') {
    body = `<h3>${K.label}</h3><p class="sub">${it.pts.length} points${S.vsel != null ? ` · point ${S.vsel + 1} selected` : ''}</p>
      <div class="fields">${field('Width (m)', num('w', it.w ?? (sel.kind === 'road' ? 8 : 2.4), sel.kind === 'road' ? 5 : 1, sel.kind === 'road' ? 30 : 6))}</div>
      <p class="keys">Drag a point to move it. Double-click the ${sel.kind} to add a bend. Select a point and press <kbd>Del</kbd> to remove it.</p>${acts()}`;
  } else if (['pool', 'clubhouse'].includes(sel.kind)) {
    body = `<h3>${K.label}</h3><div class="fields">${field('Width (m)', num('w', it.w, K.min[0], 200))}${field('Depth (m)', num('d', it.d, K.min[1], 200))}${field('Turn (°)', num('rot', it.rot || 0, -180, 180, 1))}</div><p class="keys">Drag the round handle above it to turn it. Hold Shift for 15° steps.</p>${sel.kind === 'clubhouse' ? lookPick('club', it.look) + modelBox('clubhouse') : ''}${acts()}`;
  } else if (sel.kind === 'playground') {
    body = `<h3>Playground</h3><p class="sub">${r1(it.x1 - it.x0)} × ${r1(it.z1 - it.z0)} m. Drag a corner to resize.</p>${acts(false)}`;
  } else if (sel.kind === 'court') {
    body = `<h3>Padel court</h3><p class="sub">10 × 20 m. Drag to move.</p>${acts()}`;
  } else if (sel.kind === 'roundabout') {
    body = `<h3>Roundabout</h3><p class="sub">30 m across with a fountain. Drag to move.</p>${acts(false)}`;
  } else if (sel.kind === 'wall' || sel.kind === 'gate') {
    box.innerHTML = siteInspector(); return;
  }
  box.innerHTML = body;
}
$('#insp').addEventListener('focusin', (e) => { if (e.target.matches('[data-f]')) mark(); });
// Price and type of the picked home or villa, and how many homes a floor.
$('#insp').addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches('[data-hprice]') && S.home) {
    const u = S.c.units.find((x) => x.building === S.home.b && x.floor === S.home.floor && x.slot === S.home.slot);
    if (u) { u.price = parsePrice(el.value); saveUnits(); }
  } else if (el.matches('[data-vprice]') && S.villa) { villaRecord(S.villa).price = parsePrice(el.value); saveVillas(); }
});
$('#insp').addEventListener('change', (e) => {
  const el = e.target, it = itemOf(S.sel);
  if (el.matches('[data-htype]') && S.home) {
    const u = S.c.units.find((x) => x.building === S.home.b && x.floor === S.home.floor && x.slot === S.home.slot);
    if (u) { u.type = el.value; saveUnits(); }
  } else if (el.matches('[data-vtype]') && S.villa) { villaRecord(S.villa).type = el.value; saveVillas(); }
  else if (el.matches('[data-per]') && S.sel?.kind === 'building') {
    const n = Number(el.value), had = unitsOf(it).length;
    if (had && n < perFloorOf(it) && !confirm(`Change ${buildingLabel(it)} to ${n} homes a floor? Homes in places that go are removed.`)) { el.value = perFloorOf(it); return; }
    mark();
    fillBuilding(it, n); S.home = null;
    saveUnits(); saveLayout(); draw(); renderInspector();
  }
});
$('#insp').addEventListener('input', (e) => {
  const el = e.target.closest('[data-f]'); if (!el) return;
  const f = el.dataset.f, lay = L();
  const v = el.type === 'checkbox' ? el.checked : el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value;
  if (el.type === 'number' && !Number.isFinite(v)) return;
  if (f.startsWith('mp.')) { lay.masterplan[f.slice(3)] = v; draw(); saveLayout(); if (f === 'mp.ground') renderInspector(); return; }
  if (f === 'wall.w') { const w = lay.wall, c = (w.x0 + w.x1) / 2; w.x0 = r1(c - v / 2); w.x1 = r1(c + v / 2); lay.gate.x = clamp(lay.gate.x, w.x0 + 20, w.x1 - 20); draw(); saveLayout(); return; }
  if (f === 'wall.d') { const w = lay.wall; w.z0 = r1(w.z1 - v); draw(); saveLayout(); return; }
  if (f === 'gate.x') { lay.gate.x = r1(clamp(lay.wall.x0 + v, lay.wall.x0 + 20, lay.wall.x1 - 20)); draw(); saveLayout(); return; }
  const it = itemOf(S.sel); if (!it) return;
  const K = KIND[S.sel.kind];
  if (S.sel.kind === 'building' && f === 'id') {
    const id = Math.round(v);
    if (id < 1 || lay.buildings.some((b) => b !== it && b.id === id)) { el.setCustomValidity('That number is taken'); el.reportValidity(); return; }
    el.setCustomValidity('');
    S.c.units.forEach((u) => { if (u.building === it.id) u.building = id; });
    it.id = id; saveUnits();
  } else if (S.sel.kind === 'building' && f === 'floors') {
    const was = it.floors;
    it.floors = clamp(Math.round(v), 1, 60);
    // A listed building gets its new floors listed too, the same homes a floor.
    if (it.floors > was && unitsOf(it).length) { fillBuilding(it, perFloorOf(it)); saveUnits(); } else pruneUnits();
  } else if (S.sel.kind === 'building' && f === 'floorH') { if (el.value === '') delete it.floorH; else if (v >= 2.8 && v <= 4.5) it.floorH = Math.round(v * 100) / 100; else return; }
  else if ((f === 'w' || f === 'd') && K.shape === 'center') it[f] = Math.max(K.min?.[f === 'w' ? 0 : 1] || 1, v);
  else if (S.sel.kind === 'villaRow' && f === 'face') return;
  else if (S.sel.kind === 'villaRow' && f === 'id') { const id = String(v).replace(/[^A-Za-z0-9]/g, '').slice(0, 8); if (!id || lay.villaRows.some((r) => r !== it && r.id === id)) return; it.id = id; }
  else if (S.sel.kind === 'villaRow' && f === 'count') { const width = it.spans[0][1] - it.spans[0][0]; it.count = clamp(Math.round(v), 1, Math.max(1, Math.floor(width / MIN_LOT))); }
  else if (f === 'look') { if (v) it.look = v; else delete it.look; }
  else it[f] = v;
  draw(); saveLayout();
  if (f === 'tower' || f === 'name') { const sub = $('#insp h3'); if (sub && f === 'name') sub.textContent = buildingLabel(it); }
});
$('#insp').addEventListener('click', (e) => {
  const it0 = itemOf(S.sel);
  const home = e.target.closest('[data-home]');
  if (home && S.sel?.kind === 'building') {
    const [floor, slot] = home.dataset.home.split(':').map(Number);
    // The first click on a building with no homes listed lists them, so each one can be set.
    if (!unitsOf(it0).length) { fillBuilding(it0, perFloorOf(it0)); saveUnits(); saveLayout(); }
    else if (!unitsOf(it0).some((u) => u.floor === floor && u.slot === slot)) {
      mark();
      S.c.units.push({ building: it0.id, floor, slot, num: homeNumber('num', it0, floor, slot), type: S.c.homeTypes[0]?.id || '', status: 'available', price: null, view: '' });
      saveUnits(); draw();
    }
    S.home = { b: it0.id, floor, slot };
    renderInspector(); return;
  }
  const hs = e.target.closest('[data-hs]');
  if (hs && S.home) {
    const u = S.c.units.find((x) => x.building === S.home.b && x.floor === S.home.floor && x.slot === S.home.slot);
    if (u) { u.status = hs.dataset.hs; saveUnits(); draw(); renderInspector(); }
    return;
  }
  const allSt = e.target.closest('[data-all-st]');
  if (allSt && S.sel?.kind === 'building') {
    const st = allSt.dataset.allSt, label = { available: 'available', reserved: 'reserved', sold: 'sold' }[st];
    if (!confirm(`Mark every home in ${buildingLabel(it0)} as ${label}?`)) return;
    if (!unitsOf(it0).length) { fillBuilding(it0, perFloorOf(it0)); saveLayout(); }
    for (const u of unitsOf(it0)) u.status = st;
    saveUnits(); draw(); renderInspector(); say(`${buildingLabel(it0)}: every home ${label}.`); return;
  }
  const vb = e.target.closest('[data-villa]');
  if (vb && S.sel?.kind === 'villaRow') { S.villa = vb.dataset.villa; draw(); renderInspector(); return; }
  const vs = e.target.closest('[data-vs]');
  if (vs && S.villa) { villaRecord(S.villa).status = vs.dataset.vs; saveVillas(); draw(); renderInspector(); return; }
  const rowSt = e.target.closest('[data-row-st]');
  if (rowSt && S.sel?.kind === 'villaRow') {
    const st = rowSt.dataset.rowSt;
    if (!confirm(`Mark every villa in row ${it0.id} as ${st}?`)) return;
    for (const v of villasOf(it0)) villaRecord(v.id).status = st;
    saveVillas(); draw(); renderInspector(); say(`Row ${it0.id}: every villa ${st}.`); return;
  }
  const seg = e.target.closest('[data-seg]');
  if (seg) {
    const it = itemOf(S.sel); if (!it) return;
    mark();
    if (seg.dataset.seg === 'face') { const r = rectOf('villaRow', it); it.face = seg.dataset.v; setRect('villaRow', it, r); }
    else it[seg.dataset.seg] = seg.dataset.v;
    draw(); renderInspector(); saveLayout(); return;
  }
  const g = e.target.closest('[data-goto]'); if (g) { e.preventDefault(); if (S.sel?.kind === 'building') S.building = itemOf(S.sel).id; showTab(g.dataset.goto); return; }
  const w = e.target.closest('[data-warn]');
  if (w) { const x = warnings()[Number(w.dataset.warn)]; if (x?.kind) { S.sel = { kind: x.kind, i: x.i }; const r = rectOf(x.kind, itemOf(S.sel)); if (r) { S.view.cx = (r.x0 + r.x1) / 2; S.view.cz = (r.z0 + r.z1) / 2; } draw(); renderInspector(); } return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act;
  if (act === 'del') removeSelected();
  else if (act === 'dup') duplicate();
  else if (act === 'upload') $('#mpFile').click();
  else if (act === 'measure') setTool('measure');
  else if (act === 'readai') readWithAi();
  else if (act === 'mpmove') setTool('masterplan');
  else if (act === 'mpremove') { if (confirm('Remove the masterplan picture? Your drawing stays.')) { mark(); L().masterplan = null; draw(); renderInspector(); saveLayout(); } }
});

/* ── masterplan upload (picture or PDF) ───────────────────────────────── */
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('A helper could not load. Check your connection.')); document.head.appendChild(s); });
async function pdfToCanvas(file) {
  if (!window.pdfjsLib) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const page = await pdf.getPage(1);
  const v1 = page.getViewport({ scale: 1 });
  const scale = Math.min(4096 / Math.max(v1.width, v1.height), 6);
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}
async function imageToCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That picture could not be opened. Try a JPG, PNG or PDF.')); i.src = url; });
    const s = Math.min(1, 4096 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
$('#mpFile').addEventListener('change', async () => {
  const file = $('#mpFile').files[0]; $('#mpFile').value = '';
  if (!file) return;
  if (file.size > 60 * 1024 * 1024) { say('That file is too large. Use one under 60 MB.'); return; }
  const veil = document.createElement('div'); veil.className = 'busy-veil'; veil.innerHTML = '<div><div class="spin"></div><p>Uploading your masterplan…</p></div>';
  board.appendChild(veil);
  try {
    const canvas = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfToCanvas(file) : await imageToCanvas(file);
    let q = 0.88, image = canvas.toDataURL('image/jpeg', q);
    while (image.length > 14e6 && q > 0.5) { q -= 0.12; image = canvas.toDataURL('image/jpeg', q); }
    const r = await api(`/compounds/${ID}/masterplan`, { method: 'POST', body: { image } });
    if (!S.layout) startLayout();
    const lay = L();
    const answer = prompt('How wide is the land on this masterplan, left to right, in metres? A rough number is fine: you can set the exact scale after.', String(r1(lay.wall.x1 - lay.wall.x0)));
    const guess = Number(String(answer || '').replace(',', '.'));
    const w = guess > 20 ? guess : lay.wall.x1 - lay.wall.x0;
    mark();
    const cx = (lay.wall.x0 + lay.wall.x1) / 2, cz = (lay.wall.z0 + lay.wall.z1) / 2, aspect = r.height / r.width;
    lay.masterplan = { url: r.url, x: cx, z: cz, w, aspect, rot: 0, opacity: 0.75 };
    // On a fresh drawing, start the wall on the picture's edges, a little inside.
    const drawn = lay.buildings.length || lay.villaRows.length || lay.roads.length;
    if (!drawn) lay.wall = { x0: r1(cx - w / 2 + w * 0.04), x1: r1(cx + w / 2 - w * 0.04), z0: r1(cz - w * aspect / 2 + w * 0.04), z1: r1(cz + w * aspect / 2 - w * 0.04) };
    lay.gate.x = clamp(lay.gate.x, lay.wall.x0 + 20, lay.wall.x1 - 20);
    if (drawn) { lay.masterplan.x = (lay.wall.x0 + lay.wall.x1) / 2; lay.masterplan.z = (lay.wall.z0 + lay.wall.z1) / 2; }
    $('#start').hidden = true;
    fit(); renderInspector(); saveLayout();
    // A fresh drawing: let AI draw the draft straight away (Ctrl+Z undoes it).
    if (!drawn) { readWithAi(); return; }
    say('Masterplan added. Use "Set the scale" for exact metres, then drag the wall to your boundary.', 6000);
  } catch (e) { say(e.message, 6000); }
  finally { veil.remove(); }
});
function startLayout() {
  S.layout = normaliseLayout(null);
  $('#start').hidden = true;
  fit(); renderInspector(); saveLayout();
}
$('#start').addEventListener('click', (e) => {
  const b = e.target.closest('[data-start]'); if (!b) return;
  if (b.dataset.start === 'blank') startLayout();
  else if (b.dataset.start === 'dfy') openDfy();
  else $('#mpFile').click();
});

/* ── tabs ─────────────────────────────────────────────────────────────── */
function showTab(t) {
  S.tab = t;
  $$('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  $$('[data-page]').forEach((p) => { p.hidden = p.dataset.page !== t; });
  if (t === 'layout') requestAnimationFrame(draw);
  if (t === 'types') renderTypes();
  if (t === 'homes') renderHomes();
  if (t === 'details') renderDetails();
  if (t === 'look') renderLooks();
  if (t === 'buyers') renderBuyers();
  renderSteps();
  history.replaceState(null, '', `?id=${ID}${apiParam}#${t}`);
}
$$('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

/* ── outside look ─────────────────────────────────────────────────────── */
/* A look is how buildings of one kind look outside: colours, materials, windows, balconies and
   roof. AI reads it from a photo or render (POST /compounds/:id/read-look); the developer can
   change any of it. The explorer builds every building of that kind with the first look for its
   kind, or the one a building, villa row or the clubhouse picks. */
const LOOK_KINDS = [['apartments', 'Apartment buildings'], ['villas', 'Villas'], ['club', 'Clubhouse']];
const LOOK_OPTS = {
  wallMat: [['plaster', 'Plaster'], ['stone', 'Stone'], ['brick', 'Brick'], ['concrete', 'Concrete'], ['wood', 'Wood'], ['metal', 'Metal panels']],
  accentWhere: [['none', 'Not used'], ['corners', 'Corners'], ['verticals', 'Vertical strips'], ['ground', 'Ground floor'], ['top', 'Top floor'], ['frames', 'Round windows']],
  windows: [['punched', 'Separate windows'], ['tall', 'Floor-to-ceiling'], ['ribbon', 'Long strips'], ['curtain', 'All glass']],
  balconies: [['none', 'None'], ['some', 'Some'], ['most', 'Most windows']],
  railing: [['glass', 'Glass'], ['metal', 'Metal bars'], ['solid', 'Solid wall']],
  glass: [['blue', 'Blue'], ['clear', 'Clear'], ['dark', 'Dark'], ['green', 'Green'], ['bronze', 'Bronze']],
  fins: [['none', 'None'], ['wood', 'Wood shutters'], ['metal', 'Metal fins']],
  roof: [['flat', 'Flat'], ['pitched', 'Sloped tiles']],
};
const LOOK_COLORS = [['wall', 'Walls'], ['accent', 'Second colour'], ['trim', 'Bands and edges'], ['frame', 'Window frames'], ['roofColor', 'Roof tiles']];
const newLook = (kind) => ({ for: kind, wall: '#efe6d6', wallMat: 'plaster', accent: '#d8c3a0', accentMat: 'stone', accentWhere: 'corners', trim: '#f5f1e8', frame: '#2b2e30', glass: 'blue', windows: 'punched', balconies: 'some', railing: 'glass', bands: true, fins: 'none', roof: 'flat', roofColor: '#9a5b3e', summary: '' });
/** A look's name, or its kind ("Villas", "Villas 2" when there are several). */
function lookName(l) {
  if (l.name) return l.name;
  const base = LOOK_KINDS.find(([k]) => k === l.for)?.[1] || 'Look', same = (L()?.looks || []).filter((o) => o.for === l.for), n = same.indexOf(l);
  return same.length > 1 && n >= 0 ? `${base} ${n + 1}` : base;
}
/** Which drawn things use a look (by default the first look of a kind is used by all of that kind). */
function lookUsers(l) {
  const lay = L(), mine = (x) => (x.look && lay.looks.some((o) => o.id === x.look && o.for === l.for) ? x.look === l.id : lay.looks.find((o) => o.for === l.for) === l);
  if (l.for === 'apartments') { const b = lay.buildings.filter(mine); return b.length === lay.buildings.length && b.length ? 'All buildings' : b.map(buildingLabel).join(', ') || 'No buildings yet'; }
  if (l.for === 'villas') { const r = lay.villaRows.filter(mine); return r.length === lay.villaRows.length && r.length ? 'All villas' : r.map((x) => `Row ${x.id}`).join(', ') || 'No villas yet'; }
  return lay.clubhouse ? (mine(lay.clubhouse) ? 'The clubhouse' : 'Not used') : 'No clubhouse yet';
}
function lookPick(kind, cur) {
  const list = (L()?.looks || []).filter((l) => l.for === kind);
  if (list.length < 2) return list.length ? `<p class="keys">Outside look: ${esc(lookName(list[0]))}. <a href="#" data-goto="look">Change it</a></p>` : `<p class="keys"><a href="#" data-goto="look">Match the outside look to your photos</a></p>`;
  return `<div class="fields">${field('Outside look', `<select data-f="look">${list.map((l, i) => `<option value="${i ? esc(l.id) : ''}" ${(cur ? cur === l.id : !i) ? 'selected' : ''}>${esc(lookName(l))}</option>`).join('')}</select>`, 'full')}</div>`;
}
const opt = (list, cur) => list.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
function lookCard(l, i) {
  const pick = (k, label) => field(label, `<select data-lk="${i}.${k}">${opt(LOOK_OPTS[k], l[k])}</select>`);
  const colors = LOOK_COLORS.filter(([k]) => k !== 'roofColor' || l.roof === 'pitched').filter(([k]) => k !== 'accent' || l.accentWhere !== 'none');
  return `<article class="card look" data-look="${i}">
    <div class="look-top">
      <span class="look-photo" style="${l.photo ? `background-image:url('${esc(l.photo)}')` : ''}">${l.photo ? '' : 'No photo'}</span>
      <div style="min-width:0;flex:1"><input class="look-name" data-lk="${i}.name" value="${esc(l.name || '')}" maxlength="40" placeholder="${esc(lookName({ for: l.for }))}" aria-label="Look name">
        <p class="keys" style="margin:2px 0 0">${esc(l.summary || 'Set by hand')}</p><p class="keys" style="margin:0"><b>Used by:</b> ${esc(lookUsers(l))}</p></div>
    </div>
    <div class="swatches">${colors.map(([k, label]) => `<label class="sw"><input type="color" data-lk="${i}.${k}" value="${esc(l[k] || '#cccccc')}"><span>${label}</span></label>`).join('')}</div>
    <div class="fields">
      ${pick('wallMat', 'Walls are')}${pick('accentWhere', 'Second colour on')}
      ${l.accentWhere !== 'none' ? field('Second material', `<select data-lk="${i}.accentMat">${opt(LOOK_OPTS.wallMat, l.accentMat)}</select>`) : ''}
      ${pick('windows', 'Windows')}${l.for !== 'club' ? pick('balconies', 'Balconies') : ''}${pick('railing', 'Railings')}${pick('glass', 'Glass')}
      ${l.for === 'apartments' ? pick('fins', 'Shutters or fins') : ''}${l.for !== 'club' ? pick('roof', 'Roof') : ''}
      ${l.for === 'apartments' ? field('Floor height (m)', `<input type="number" data-lk="${i}.floorH" value="${esc(l.floorH ?? 3.2)}" min="2.8" max="4.5" step="0.05">`) : ''}
      <label class="check"><input type="checkbox" data-lk="${i}.bands" ${l.bands ? 'checked' : ''}>A band at every floor</label>
    </div>
    <div class="acts"><button class="btn sm" type="button" data-look-photo="${i}">Read another photo</button><button class="btn sm danger" type="button" data-look-del="${i}">Delete</button></div>
  </article>`;
}
function renderLooks() {
  const v = $('#lookView');
  if (!S.layout) { v.innerHTML = '<h2 class="h">Outside look</h2><div class="card empty">Draw your compound in Layout first, then come back to match its look.</div>'; return; }
  const looks = L().looks || [];
  v.innerHTML = `<h2 class="h">Outside look</h2>
    <p class="lede">Add a photo or render of your buildings. AI reads the colours, materials, windows and roof, and your 3D compound is built to look the same. Change anything after, then open Preview in 3D.</p>
    ${LOOK_KINDS.map(([kind, label]) => {
      const mine = looks.map((l, i) => [l, i]).filter(([l]) => l.for === kind);
      const has = kind === 'apartments' ? L().buildings.length : kind === 'villas' ? L().villaRows.length : L().clubhouse;
      return `<section class="look-kind"><h3 class="h3">${label}${has ? '' : ' <small>(none drawn yet)</small>'}</h3>
        <div class="types">${mine.map(([l, i]) => lookCard(l, i)).join('')}
          <div class="card look-add" data-kind="${kind}"><b>${mine.length ? 'Another look' : `Match your ${label.toLowerCase()}`}</b>
            <p class="keys">${mine.length ? 'For buildings that look different. Pick it on each one in Layout.' : 'A clear daytime photo or render of the outside works best.'}</p>
            <div class="acts"><button class="btn sm primary" type="button" data-look-add="${kind}">Add a photo</button><button class="btn sm" type="button" data-look-hand="${kind}">Set it by hand</button></div></div>
        </div></section>`;
    }).join('')}`;
}
const lookId = () => { const used = new Set((L().looks || []).map((l) => l.id)); for (let n = 1; ; n++) if (!used.has(`look${n}`)) return `look${n}`; };
let lookTarget = null;
$('#lookView').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const lay = L(); lay.looks ||= [];
  if (b.dataset.lookAdd || b.dataset.lookPhoto != null) {
    if (lay.looks.length >= 12 && !b.dataset.lookPhoto) { say('A compound can have up to 12 looks.'); return; }
    lookTarget = b.dataset.lookAdd ? { kind: b.dataset.lookAdd } : { i: Number(b.dataset.lookPhoto), kind: lay.looks[Number(b.dataset.lookPhoto)].for };
    $('#lookFile').click();
  } else if (b.dataset.lookHand) {
    if (lay.looks.length >= 12) { say('A compound can have up to 12 looks.'); return; }
    mark(); lay.looks.push({ id: lookId(), ...newLook(b.dataset.lookHand) }); renderLooks(); saveLayout();
  } else if (b.dataset.lookDel != null) {
    const l = lay.looks[Number(b.dataset.lookDel)];
    if (!confirm(`Delete the look "${lookName(l)}"? Buildings using it go back to the standard look.`)) return;
    mark(); lay.looks.splice(Number(b.dataset.lookDel), 1);
    for (const x of [...lay.buildings, ...lay.villaRows, lay.clubhouse].filter(Boolean)) if (x.look === l.id) delete x.look;
    renderLooks(); saveLayout();
  }
});
$('#lookView').addEventListener('focusin', (e) => { if (e.target.matches('[data-lk]')) mark(); });
$('#lookView').addEventListener('input', (e) => {
  const el = e.target.closest('[data-lk]'); if (!el) return;
  const [i, k] = el.dataset.lk.split('.'), l = L().looks[Number(i)]; if (!l) return;
  if (el.type === 'checkbox') l[k] = el.checked;
  else if (el.type === 'number') { const n = Number(el.value); if (!Number.isFinite(n)) return; l[k] = clamp(n, 2.8, 4.5); }
  else l[k] = el.value;
  saveLayout();
  if (['roof', 'accentWhere'].includes(k)) renderLooks();
});
$('#lookFile').addEventListener('change', async () => {
  const file = $('#lookFile').files[0]; $('#lookFile').value = '';
  const target = lookTarget; lookTarget = null;
  if (!file || !target) return;
  if (file.size > 40 * 1024 * 1024) { say('That photo is too large. Use one under 40 MB.'); return; }
  const card = target.i != null ? $(`[data-look="${target.i}"]`) : $(`.look-add[data-kind="${target.kind}"]`);
  const veil = document.createElement('div'); veil.className = 'look-busy'; veil.innerHTML = '<div class="spin"></div><p>Reading your photo…</p>';
  card?.appendChild(veil);
  try {
    const big = await imageToCanvas(file);
    const s = Math.min(1, 1600 / Math.max(big.width, big.height));
    const c = document.createElement('canvas'); c.width = Math.round(big.width * s); c.height = Math.round(big.height * s);
    c.getContext('2d').drawImage(big, 0, 0, c.width, c.height);
    const r = await api(`/compounds/${ID}/read-look`, { method: 'POST', body: { image: c.toDataURL('image/jpeg', 0.86), kind: target.kind } });
    const lay = L(); lay.looks ||= [];
    const { floors, ...look } = r.look;
    mark();
    if (target.i != null && lay.looks[target.i]) { const old = lay.looks[target.i]; lay.looks[target.i] = { ...look, id: old.id, name: old.name, for: old.for, ...(old.floorH ? { floorH: old.floorH } : {}) }; }
    else lay.looks.push({ ...look, id: lookId(), for: target.kind });
    saveLayout(); renderLooks();
    say(`Done. ${look.summary || 'Look read from your photo.'} Open Preview in 3D to see it.`, 8000);
  } catch (e) { say(e.message, 6000); }
  finally { veil.remove(); }
});

/* ── home types ───────────────────────────────────────────────────────── */
/** The plan builder, set to put the new plan on this home or villa type. */
function planBuilderLink(path) {
  const [kind, i] = path.split('.'), t = kind === 'home' ? S.c.homeTypes[i] : S.c.villaTypes[i];
  const floor = kind === 'vfloor' ? t?.floors?.[path.split('.')[2]]?.name : '';
  const name = [t?.name || t?.id, floor].filter(Boolean).join(' · ');
  return `/business/plan/?compound=${ID}&for=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}${apiParam}`;
}
function planSelect(path, planId) {
  const ready = S.plans.filter((p) => p.access === 'owner' || !p.access);
  const cur = ready.find((p) => String(p.id) === String(planId));
  return `<div class="planpick"><span class="th" style="${cur?.thumbnail ? `background-image:url('${esc(cur.thumbnail)}')` : ''}"></span>
    <span style="flex:1;min-width:0"><select data-plan="${esc(path)}" aria-label="3D plan"><option value="">No 3D plan</option>${ready.map((p) => `<option value="${esc(p.id)}" ${String(p.id) === String(planId) ? 'selected' : ''}>${esc(p.title)}${p.areaMeters ? ` · ${Math.round(p.areaMeters)} m²` : ''}${p.has3d === false ? ' · needs 3D' : ''}</option>`).join('')}</select>
    <small>${cur ? (cur.has3d === false ? 'Not built in 3D yet. Open it in the plan builder or the Livinai app.' : 'Buyers see its floor plan and can walk inside.') : 'Pick a 3D plan, or make one from a floor plan.'} <a href="${planBuilderLink(path)}">Make one from a floor plan</a></small></span></div>`;
}
function renderTypes() {
  const c = S.c;
  const homeCard = (t, i) => `<article class="card type" data-ht="${i}">
    <div class="type-top"><b>${esc(t.name || 'Home type')}</b><button class="btn sm danger" type="button" data-del-ht="${i}">Delete</button></div>
    <div class="fields">${field('Code', `<input data-t="id" value="${esc(t.id)}" maxlength="24">`)}${field('Name', `<input data-t="name" value="${esc(t.name)}" maxlength="40" placeholder="2-bed corner">`)}
      ${field('Bedrooms', `<input type="number" data-t="beds" value="${esc(t.beds ?? '')}" min="0" max="20">`)}${field('Bathrooms', `<input type="number" data-t="baths" value="${esc(t.baths ?? '')}" min="0" max="20">`)}
      ${field('Size (m²)', `<input type="number" data-t="area" value="${esc(t.area ?? '')}" min="0" max="5000" step="0.5">`)}${field('Outdoor', `<input data-t="extra" value="${esc(t.extra || '')}" maxlength="80" placeholder="Balcony, 12 m²">`)}</div>
    ${planSelect(`home.${i}`, t.planId)}</article>`;
  const villaCard = (t, i) => `<article class="card type" data-vt="${i}">
    <div class="type-top"><b>${esc(t.name || 'Villa type')}</b><button class="btn sm danger" type="button" data-del-vt="${i}">Delete</button></div>
    <div class="fields">${field('Code', `<input data-t="id" value="${esc(t.id)}" maxlength="24">`)}${field('Name', `<input data-t="name" value="${esc(t.name)}" maxlength="40" placeholder="Twin house">`)}
      ${field('Bedrooms', `<input type="number" data-t="beds" value="${esc(t.beds ?? '')}" min="0" max="30">`)}${field('Bathrooms', `<input type="number" data-t="baths" value="${esc(t.baths ?? '')}" min="0" max="30">`)}
      ${field('Built-up (m²)', `<input type="number" data-t="area" value="${esc(t.area ?? '')}" min="0" max="20000">`)}${field('Terraces (m²)', `<input type="number" data-t="terraces" value="${esc(t.terraces ?? '')}" min="0" max="5000">`)}
      ${field('Outdoor', `<input data-t="extra" value="${esc(t.extra || '')}" maxlength="80" placeholder="Private garden and pool">`, 'full')}</div>
    <div class="floors"><b style="font-size:.8rem">Floors</b>${(t.floors || []).map((f, k) => `<div class="floor-row"><input data-fl="${k}" value="${esc(f.name)}" maxlength="30" aria-label="Floor name">${planSelect(`vfloor.${i}.${k}`, f.planId)}<button class="btn sm" type="button" data-del-fl="${k}" aria-label="Remove floor">×</button></div>`).join('')}
      ${(t.floors || []).length < 6 ? '<button class="btn sm" type="button" data-add-fl>Add a floor</button>' : ''}</div>
    <div><b style="font-size:.8rem">Whole villa in 3D (optional)</b>${planSelect(`villa.${i}`, t.planId)}</div>
    ${modelBox(`villaType.${i}`)}</article>`;
  $('#typesView').innerHTML = `
    <h2 class="h">Home types</h2>
    <p class="lede">A home type is one floor plan: its size, rooms and 3D walkthrough. Each home in a building uses a type.</p>
    ${S.plans.length ? '' : `<p class="note">Your 3D plans appear here. Draw or upload a floor plan in the 3D Walkthrough of the Livinai app, then come back. <a href="${Biz.stores.ios}" rel="noopener">App Store</a> · <a href="${Biz.stores.android}" rel="noopener">Google Play</a></p>`}
    <div class="types">${(c.homeTypes || []).map(homeCard).join('') || '<div class="card empty">No home types yet.</div>'}</div>
    <button class="btn primary" type="button" data-add-ht>Add a home type</button>
    <h2 class="h" style="margin-top:36px">Villa types</h2>
    <p class="lede">A villa type has a plan for each floor. Buyers switch floors and walk inside each one.</p>
    <div class="types">${(c.villaTypes || []).map(villaCard).join('') || '<div class="card empty">No villa types yet.</div>'}</div>
    <button class="btn primary" type="button" data-add-vt>Add a villa type</button>`;
}
const typeCode = (list, base) => { for (let n = 1; ; n++) { const id = `${base}${n}`; if (!list.some((t) => t.id === id)) return id; } };
$('#typesView').addEventListener('click', (e) => {
  const c = S.c, b = e.target.closest('button'); if (!b) return;
  if (b.matches('[data-add-ht]')) { c.homeTypes.push({ id: typeCode(c.homeTypes, 'T'), name: '', beds: 2, baths: 1, area: null, extra: '', planId: null }); }
  else if (b.matches('[data-add-vt]')) { c.villaTypes.push({ id: typeCode(c.villaTypes, 'V'), name: '', beds: 4, baths: 3, area: null, terraces: null, extra: '', floors: [{ name: 'Ground floor', planId: null }, { name: 'First floor', planId: null }], planId: null }); }
  else if (b.dataset.delHt != null) {
    const t = c.homeTypes[Number(b.dataset.delHt)], used = c.units.filter((u) => u.type === t.id).length;
    if (!confirm(used ? `${used} homes use "${t.name || t.id}". Delete it anyway? They will show the first type.` : `Delete "${t.name || t.id}"?`)) return;
    c.homeTypes.splice(Number(b.dataset.delHt), 1);
  } else if (b.dataset.delVt != null) { if (!confirm('Delete this villa type?')) return; c.villaTypes.splice(Number(b.dataset.delVt), 1); }
  else if (b.matches('[data-add-fl]')) { const t = c.villaTypes[Number(b.closest('[data-vt]').dataset.vt)]; t.floors.push({ name: t.floors.length === 1 ? 'First floor' : t.floors.length === 2 ? 'Roof' : `Floor ${t.floors.length}`, planId: null }); }
  else if (b.dataset.delFl != null) { const t = c.villaTypes[Number(b.closest('[data-vt]').dataset.vt)]; t.floors.splice(Number(b.dataset.delFl), 1); }
  else return;
  renderTypes(); queueSave({ homeTypes: c.homeTypes, villaTypes: c.villaTypes });
});
$('#typesView').addEventListener('input', (e) => {
  const c = S.c, el = e.target;
  const ht = el.closest('[data-ht]'), vt = el.closest('[data-vt]');
  const t = ht ? c.homeTypes[Number(ht.dataset.ht)] : vt ? c.villaTypes[Number(vt.dataset.vt)] : null;
  if (!t) return;
  if (el.dataset.plan) return;
  if (el.dataset.fl != null) { t.floors[Number(el.dataset.fl)].name = el.value; }
  else if (el.dataset.t) {
    const k = el.dataset.t;
    if (k === 'id') {
      const id = el.value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24); const list = ht ? c.homeTypes : c.villaTypes;
      if (!id || list.some((x) => x !== t && x.id === id)) { el.setCustomValidity('Use a code no other type has'); el.reportValidity(); return; }
      el.setCustomValidity('');
      if (ht) c.units.forEach((u) => { if (u.type === t.id) u.type = id; });
      else { c.villas.forEach((v) => { if (v.type === t.id) v.type = id; }); L()?.villaRows.forEach((r) => { if (r.type === t.id) r.type = id; }); if (S.layout) saveLayout(); }
      t.id = id;
      if (ht) saveUnits(); else saveVillas();
    } else t[k] = el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value;
    if (k === 'name') { const b = (ht || vt).querySelector('.type-top b'); b.textContent = el.value || (ht ? 'Home type' : 'Villa type'); }
  }
  queueSave({ homeTypes: c.homeTypes, villaTypes: c.villaTypes });
});
$('#typesView').addEventListener('change', (e) => {
  const el = e.target; if (!el.dataset.plan) return;
  const [kind, i, k] = el.dataset.plan.split('.'), c = S.c, v = el.value || null;
  if (kind === 'home') c.homeTypes[i].planId = v;
  else if (kind === 'villa') c.villaTypes[i].planId = v;
  else c.villaTypes[i].floors[k].planId = v;
  renderTypes(); queueSave({ homeTypes: c.homeTypes, villaTypes: c.villaTypes });
});

/* ── homes and prices ─────────────────────────────────────────────────── */
const floorLabel = (f) => (f === 0 ? 'Ground' : `Floor ${f}`);
const fmtPrice = (n) => (n == null ? '' : String(n));
const parsePrice = (v) => { const n = Number(String(v).replace(/[^\d.]/g, '')); return String(v).trim() === '' || !Number.isFinite(n) ? null : n; };
function homeNumber(style, b, floor, slot) {
  if (style === 'letter') return `${floor === 0 ? 'G' : floor}${'ABCDEFGH'[slot]}`;
  if (style === 'building') return `${b.id}-${floor === 0 ? 'G' : floor}0${slot + 1}`;
  return floor === 0 ? `G0${slot + 1}` : `${floor}0${slot + 1}`;
}
function summary(list, priced = true) {
  const by = (s) => list.filter((u) => u.status === s).length;
  const prices = list.map((u) => u.price).filter((p) => p != null);
  return `<div class="sum"><span><b>${list.length}</b> total</span><span class="st-available"><b>${by('available')}</b> available</span><span class="st-reserved"><b>${by('reserved')}</b> reserved</span><span class="st-sold"><b>${by('sold')}</b> sold</span>${priced && prices.length ? `<span>${Math.min(...prices).toLocaleString()} – ${Math.max(...prices).toLocaleString()} ${esc(S.c.currency)}</span>` : ''}</div>`;
}
const typeOptions = (list, cur) => `<option value="">—</option>${list.map((t) => `<option value="${esc(t.id)}" ${t.id === cur ? 'selected' : ''}>${esc(t.name || t.id)}</option>`).join('')}`;
const statusOptions = (cur) => STATUSES.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
function bulkBar(kind) {
  if (!S.picked.size) return '';
  const types = kind === 'v' ? S.c.villaTypes : S.c.homeTypes;
  return `<div class="bulk"><b>${S.picked.size} selected</b>
    <select data-bulk="status"><option value="">Set status…</option>${statusOptions('')}</select>
    <select data-bulk="type"><option value="">Set type…</option>${types.map((t) => `<option value="${esc(t.id)}">${esc(t.name || t.id)}</option>`).join('')}</select>
    <input data-bulk="price" placeholder="Set price" inputmode="decimal" style="width:120px">
    <input data-bulk="pct" placeholder="Change %" inputmode="decimal" style="width:100px">
    <button class="btn sm" type="button" data-bulk-apply>Apply</button>
    ${kind === 'a' ? '<button class="btn sm danger" type="button" data-bulk-del>Remove</button>' : ''}
    <button class="btn sm" type="button" data-bulk-clear>Clear</button></div>`;
}
function renderHomes() {
  const lay = S.layout, c = S.c, v = $('#homesView');
  const buildings = lay?.buildings || [];
  const villas = lay ? allVillas() : [];
  const mode = S.homesMode;
  const head = `<h2 class="h">Homes and prices</h2>
    <p class="lede">Set each home's type, status and price. Buyers see these in 3D straight away after you publish. You can also import a sheet from Excel.</p>
    <div class="homes-bar">
      ${segBtns('homesMode', mode, [['apartments', `Apartments (${c.units.length})`], ['villas', `Villas (${villas.length})`]])}
      <span class="spacer" style="flex:1"></span>
      <button class="btn sm" type="button" data-import>Import Excel or CSV</button>
      <button class="btn sm" type="button" data-export>Download CSV</button>
    </div>`;
  if (!lay) { v.innerHTML = head + '<div class="card empty">Draw your buildings and villa rows in Layout first.</div>'; return; }
  if (mode === 'villas') {
    const rec = new Map(c.villas.map((x) => [x.id, x]));
    const rows = villas.map((x) => ({ ...x, ...(rec.get(x.id) || { status: 'available', price: null, type: '', view: '' }) }));
    v.innerHTML = head + (rows.length ? `${summary(rows)}${bulkBar('v')}
      <div class="tbl-wrap"><table><thead><tr><th><input type="checkbox" data-all aria-label="Select all"></th><th>Villa</th><th>Street</th><th>Type</th><th>Status</th><th>Price (${esc(c.currency)})</th><th>View</th></tr></thead><tbody>
      ${rows.map((x) => `<tr data-vid="${esc(x.id)}" class="${S.picked.has(x.id) ? 'sel' : ''}"><td><input type="checkbox" data-pick="${esc(x.id)}" ${S.picked.has(x.id) ? 'checked' : ''} aria-label="Select villa ${esc(x.id)}"></td><td class="n"><b>${esc(x.id)}</b></td><td class="n">${esc(x.street)}</td>
        <td><select data-c="type">${typeOptions(c.villaTypes, x.type)}</select></td><td><select data-c="status" class="st-${x.status}">${statusOptions(x.status)}</select></td>
        <td><input data-c="price" value="${fmtPrice(x.price)}" inputmode="decimal" placeholder="On request"></td><td><input data-c="view" value="${esc(x.view)}" maxlength="40" placeholder="Garden view"></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="card empty">No villas yet. Draw villa rows in Layout.</div>');
    return;
  }
  if (!buildings.length) { v.innerHTML = head + '<div class="card empty">No buildings yet. Draw them in Layout.</div>'; return; }
  if (!buildings.some((b) => b.id === S.building)) S.building = buildings[0].id;
  const b = buildings.find((x) => x.id === S.building);
  const list = c.units.filter((u) => u.building === b.id).sort((a, z) => z.floor - a.floor || a.slot - z.slot);
  v.innerHTML = head + `
    <div class="homes-bar">${field('Building', `<select data-building>${buildings.map((x) => `<option value="${x.id}" ${x.id === b.id ? 'selected' : ''}>${esc(buildingLabel(x))} · ${c.units.filter((u) => u.building === x.id).length} homes</option>`).join('')}</select>`)}</div>
    <form class="card gen" data-gen>
      <b>Fill ${esc(buildingLabel(b))} (${b.floors} floors)</b>
      <div class="fields">
        ${field('Homes a floor', `<select name="per">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option ${n === perFloorOf(b) ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
        ${field('Numbers', '<select name="style"><option value="num">G01, 101, 102</option><option value="letter">GA, 1A, 1B</option><option value="building">1-G01, 1-101</option></select>')}
        ${field('Type', `<select name="type">${typeOptions(c.homeTypes, c.homeTypes[0]?.id)}</select>`)}
        ${field('Status', `<select name="status">${statusOptions('available')}</select>`)}
        ${field(`Price (${esc(c.currency)})`, '<input name="price" inputmode="decimal" placeholder="On request">')}
        ${field('Price rise a floor (%)', '<input name="rise" inputmode="decimal" placeholder="0">')}
      </div>
      <div><button class="btn sm primary" type="submit">${list.length ? 'Replace the homes in this building' : 'Fill this building'}</button></div>
    </form>
    ${summary(list)}${bulkBar('a')}
    ${list.length ? `<div class="tbl-wrap"><table><thead><tr><th><input type="checkbox" data-all aria-label="Select all"></th><th>Home</th><th>Floor</th><th>Position</th><th>Type</th><th>Status</th><th>Price (${esc(c.currency)})</th><th>View</th><th></th></tr></thead><tbody>
      ${list.map((u) => { const key = `${u.building}:${u.floor}:${u.slot}`; return `<tr data-key="${key}" class="${S.picked.has(key) ? 'sel' : ''}"><td><input type="checkbox" data-pick="${key}" ${S.picked.has(key) ? 'checked' : ''} aria-label="Select home ${esc(u.num)}"></td>
        <td><input data-c="num" value="${esc(u.num)}" maxlength="12" style="min-width:64px"></td><td class="n">${floorLabel(u.floor)}</td>
        <td><select data-c="slot">${[...Array(2 * colsOfB(b)).keys()].map((s) => `<option value="${s}" ${s === u.slot ? 'selected' : ''}>${esc(slotName(b, s))}</option>`).join('')}</select></td>
        <td><select data-c="type">${typeOptions(c.homeTypes, u.type)}</select></td><td><select data-c="status" class="st-${u.status}">${statusOptions(u.status)}</select></td>
        <td><input data-c="price" value="${fmtPrice(u.price)}" inputmode="decimal" placeholder="On request"></td><td><input data-c="view" value="${esc(u.view)}" maxlength="40" placeholder="Park view"></td>
        <td><button class="btn sm" type="button" data-rm="${key}" aria-label="Remove home ${esc(u.num)}">×</button></td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="card empty">No homes in this building yet. Fill it above, or import a sheet.</div>'}
    <p class="keys" style="margin-top:10px">Position is where the home sits on its floor: side A is one long side of the building, side B the other, numbered from the same end. Towers with 4 a floor have one home in each corner.</p>`;
}
const unitByKey = (key) => { const [b, f, s] = key.split(':').map(Number); return S.c.units.find((u) => u.building === b && u.floor === f && u.slot === s); };
$('#homesView').addEventListener('click', (e) => {
  const seg = e.target.closest('[data-seg="homesMode"]'); if (seg) { S.homesMode = seg.dataset.v; S.picked.clear(); renderHomes(); return; }
  if (e.target.closest('[data-import]')) { $('#sheetFile').click(); return; }
  if (e.target.closest('[data-export]')) { exportCsv(); return; }
  const rm = e.target.closest('[data-rm]');
  if (rm) { const u = unitByKey(rm.dataset.rm); S.c.units = S.c.units.filter((x) => x !== u); renderHomes(); saveUnits(); return; }
  if (e.target.closest('[data-bulk-clear]')) { S.picked.clear(); renderHomes(); return; }
  if (e.target.closest('[data-bulk-del]')) { if (!confirm(`Remove ${S.picked.size} homes?`)) return; S.c.units = S.c.units.filter((u) => !S.picked.has(`${u.building}:${u.floor}:${u.slot}`)); S.picked.clear(); renderHomes(); saveUnits(); return; }
  if (e.target.closest('[data-bulk-apply]')) {
    const val = (k) => $(`[data-bulk="${k}"]`).value.trim();
    const st = val('status'), ty = val('type'), pr = parsePrice(val('price')), pct = Number(val('pct').replace(',', '.'));
    const villas = S.homesMode === 'villas';
    for (const key of S.picked) {
      const u = villas ? villaRecord(key) : unitByKey(key); if (!u) continue;
      if (st) u.status = st; if (ty) u.type = ty; if (pr != null) u.price = pr;
      if (val('pct') && Number.isFinite(pct) && u.price != null) u.price = Math.round(u.price * (1 + pct / 100));
    }
    renderHomes(); villas ? saveVillas() : saveUnits(); say('Updated.'); return;
  }
});
function villaRecord(id) {
  let r = S.c.villas.find((x) => x.id === id);
  if (!r) { const row = L().villaRows.find((x) => id.startsWith(x.id)); r = { id, type: row?.type || '', status: 'available', price: null, view: '' }; S.c.villas.push(r); }
  return r;
}
$('#homesView').addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches('[data-building]')) { S.building = Number(el.value); S.picked.clear(); renderHomes(); return; }
  if (el.matches('[data-all]')) {
    const keys = $$('#homesView [data-pick]').map((x) => x.dataset.pick);
    keys.forEach((k) => (el.checked ? S.picked.add(k) : S.picked.delete(k))); renderHomes(); return;
  }
  if (el.matches('[data-pick]')) { el.checked ? S.picked.add(el.dataset.pick) : S.picked.delete(el.dataset.pick); renderHomes(); return; }
  if (el.dataset.c) editCell(el, true);
});
$('#homesView').addEventListener('input', (e) => { if (e.target.dataset.c && e.target.tagName === 'INPUT') editCell(e.target, false); });
function editCell(el, committed) {
  const k = el.dataset.c, tr = el.closest('tr');
  if (tr.dataset.vid) {
    const r = villaRecord(tr.dataset.vid);
    r[k] = k === 'price' ? parsePrice(el.value) : el.value;
    if (k === 'status') el.className = `st-${el.value}`;
    saveVillas(); return;
  }
  const u = unitByKey(tr.dataset.key); if (!u) return;
  if (k === 'slot') {
    const s = Number(el.value);
    if (S.c.units.some((x) => x !== u && x.building === u.building && x.floor === u.floor && x.slot === s)) { say('Another home on this floor is in that position.'); el.value = u.slot; return; }
    u.slot = s; if (committed) renderHomes();
  } else u[k] = k === 'price' ? parsePrice(el.value) : el.value;
  if (k === 'status') el.className = `st-${el.value}`;
  saveUnits();
  if (k === 'status') draw();
}
$('#homesView').addEventListener('submit', (e) => {
  if (!e.target.matches('[data-gen]')) return;
  e.preventDefault();
  const f = new FormData(e.target), b = L().buildings.find((x) => x.id === S.building);
  const existing = S.c.units.filter((u) => u.building === b.id).length;
  if (existing && !confirm(`Replace the ${existing} homes listed in ${buildingLabel(b)}?`)) return;
  const per = Number(f.get('per')), base = parsePrice(f.get('price')), rise = Number(String(f.get('rise') || '0').replace(',', '.')) || 0;
  const { cols, slots } = slotsFor(per);
  if (b.cols !== cols) { b.cols = cols; saveLayout(); }
  const homes = [];
  for (let fl = 0; fl < b.floors; fl++) for (const s of slots) homes.push({ building: b.id, floor: fl, slot: s, num: homeNumber(f.get('style'), b, fl, s), type: f.get('type') || '', status: f.get('status'), price: base == null ? null : Math.round(base * (1 + (rise / 100) * fl)), view: '' });
  S.c.units = [...S.c.units.filter((u) => u.building !== b.id), ...homes];
  S.picked.clear(); renderHomes(); saveUnits();
  say(`${homes.length} homes added to ${buildingLabel(b)}.`);
});

/* import / export */
function csvParse(text) {
  const rows = []; let row = [], cell = '', q = false;
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim()));
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportCsv() {
  const c = S.c, typeName = (list, id) => list.find((t) => t.id === id)?.name || id || '';
  const slug = (c.name || 'compound').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (S.homesMode === 'villas') {
    const rec = new Map(c.villas.map((x) => [x.id, x]));
    const lines = [['villa', 'street', 'type', 'status', 'price', 'view'], ...allVillas().map((v) => { const r = rec.get(v.id) || {}; return [v.id, v.street, typeName(c.villaTypes, r.type), r.status || 'available', r.price ?? '', r.view || '']; })];
    download(`${slug}-villas.csv`, lines.map((l) => l.map(csvCell).join(',')).join('\n'));
  } else {
    const name = (id) => buildingLabel(L().buildings.find((b) => b.id === id) || { id });
    const lines = [['building', 'floor', 'position', 'home', 'type', 'status', 'price', 'view'], ...[...c.units].sort((a, z) => a.building - z.building || a.floor - z.floor || a.slot - z.slot).map((u) => [name(u.building), u.floor === 0 ? 'G' : u.floor, u.slot + 1, u.num, typeName(c.homeTypes, u.type), u.status, u.price ?? '', u.view || ''])];
    if (lines.length === 1) lines.push(['Building 1', 'G', 1, 'G01', '', 'available', '', '']);
    download(`${slug}-homes.csv`, lines.map((l) => l.map(csvCell).join(',')).join('\n'));
  }
}
async function readSheet(file) {
  if (/\.xlsx?$/i.test(file.name)) {
    if (!window.XLSX) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
  }
  return csvParse(await file.text());
}
const HEAD = {
  building: /^(building|bldg|block|tower|bloc)/i, floor: /^(floor|level|storey|story)/i, slot: /^(position|slot|pos)/i,
  num: /^(home|unit|apartment|apt|number|no\.?|unit ?no|villa|id)$/i, type: /^(type|model|layout|home ?type|unit ?type)/i,
  status: /^(status|availability|state)/i, price: /^(price|amount|cost)/i, view: /^(view|orientation|faces)/i,
};
const statusOf = (v) => { const s = String(v).toLowerCase(); return /sold/.test(s) ? 'sold' : /reserv|hold|book|option/.test(s) ? 'reserved' : 'available'; };
$('#sheetFile').addEventListener('change', async () => {
  const file = $('#sheetFile').files[0]; $('#sheetFile').value = '';
  if (!file) return;
  try {
    const rows = await readSheet(file);
    if (rows.length < 2) throw new Error('The sheet is empty.');
    const head = rows[0].map((h) => String(h).trim()), col = {};
    for (const [k, re] of Object.entries(HEAD)) { const i = head.findIndex((h) => re.test(h)); if (i >= 0 && !Object.values(col).includes(i)) col[k] = i; }
    const get = (r, k) => (col[k] == null ? '' : String(r[col[k]] ?? '').trim());
    const c = S.c;
    const typeId = (list, v) => { if (!v) return ''; const t = list.find((x) => x.id.toLowerCase() === v.toLowerCase() || (x.name || '').toLowerCase() === v.toLowerCase()); return t ? t.id : ''; };
    if (S.homesMode === 'villas' || (col.num != null && /villa/i.test(head[col.num]) && col.building == null)) {
      const ids = new Set(allVillas().map((v) => v.id)); let n = 0; const skipped = [];
      for (const r of rows.slice(1)) {
        const id = get(r, 'num').toUpperCase().replace(/\s/g, '');
        if (!ids.has(id)) { skipped.push(id || '?'); continue; }
        const rec = villaRecord(id);
        if (col.type != null) rec.type = typeId(c.villaTypes, get(r, 'type')) || rec.type;
        if (col.status != null) rec.status = statusOf(get(r, 'status'));
        if (col.price != null) rec.price = parsePrice(get(r, 'price'));
        if (col.view != null) rec.view = get(r, 'view').slice(0, 40);
        n++;
      }
      S.homesMode = 'villas'; renderHomes(); saveVillas();
      say(`Updated ${n} villas.${skipped.length ? ` ${skipped.length} rows skipped (villa not on the drawing: ${skipped.slice(0, 4).join(', ')}).` : ''}`, 7000);
      return;
    }
    if (col.building == null || col.floor == null) throw new Error('The sheet needs "building" and "floor" columns. Download the CSV to see the format.');
    const bs = L().buildings;
    const findB = (v) => bs.find((b) => String(b.id) === v || buildingLabel(b).toLowerCase() === v.toLowerCase() || (b.name || '').toLowerCase() === v.toLowerCase() || `building ${b.id}` === v.toLowerCase());
    // Each row updates the home with the same number in that building (or the same floor and
    // position), or adds a new home. Homes not in the sheet stay as they are.
    const units = c.units.map((u) => ({ ...u }));
    const skipped = [], touched = new Set();
    let added = 0, updated = 0;
    for (const [n, r] of rows.slice(1).entries()) {
      const b = findB(get(r, 'building'));
      const fv = get(r, 'floor').toLowerCase(); const floor = /^(g|gf|ground|0)$/.test(fv) ? 0 : parseInt(fv, 10);
      if (!b || !Number.isFinite(floor) || floor < 0 || floor >= b.floors) { skipped.push(n + 2); continue; }
      const num = get(r, 'num').slice(0, 12);
      let slot = parseInt(get(r, 'slot'), 10) - 1;
      let u = units.find((x) => x.building === b.id && ((num && x.num === num) || (!num && slot >= 0 && x.floor === floor && x.slot === slot)));
      const taken = new Set(units.filter((x) => x !== u && x.building === b.id && x.floor === floor).map((x) => x.slot));
      const places = [...Array(2 * colsOfB(b)).keys()];
      if (!(slot >= 0 && slot < places.length) || taken.has(slot)) slot = u && u.floor === floor && !taken.has(u.slot) ? u.slot : places.find((x) => !taken.has(x));
      if (slot == null) { skipped.push(n + 2); continue; }
      if (!u) { u = { building: b.id, floor, slot, num: num || homeNumber('num', b, floor, slot), type: '', status: 'available', price: null, view: '' }; units.push(u); added++; } else updated++;
      Object.assign(u, { floor, slot });
      if (col.type != null) u.type = typeId(c.homeTypes, get(r, 'type')) || u.type;
      if (col.status != null) u.status = statusOf(get(r, 'status'));
      if (col.price != null) u.price = parsePrice(get(r, 'price'));
      if (col.view != null) u.view = get(r, 'view').slice(0, 40);
      touched.add(b.id);
    }
    if (!added && !updated) throw new Error('No rows matched your buildings. Check the building names or numbers.');
    if (!confirm(`Update ${updated} homes and add ${added} new ones? Homes not in the sheet stay as they are.${skipped.length ? `
${skipped.length} rows will be skipped (rows ${skipped.slice(0, 6).join(', ')}).` : ''}`)) return;
    c.units = units;
    S.homesMode = 'apartments'; S.building = [...touched][0]; S.picked.clear(); renderHomes(); saveUnits();
    say(`Updated ${updated} homes, added ${added}.`);
  } catch (e) { say(e.message, 7000); }
});

/* ── details ──────────────────────────────────────────────────────────── */
const CURRENCIES = ['USD', 'EGP', 'AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'EUR', 'GBP'];
function renderDetails() {
  const c = S.c, ct = c.contact || {};
  const link = `${Biz.SITE}compound/?id=${ID}`;
  $('#detailsView').innerHTML = `<h2 class="h">Details</h2><p class="lede">What buyers see at the top of the compound, and how they reach your sales team.</p>
    <form class="card details" data-details>
      <div class="fields">
        ${field('Project name', `<input name="name" value="${esc(c.name)}" maxlength="80" required>`)}
        ${field('City', `<input name="city" value="${esc(c.city)}" maxlength="80">`)}
        ${field('Phase or tagline', `<input name="tagline" value="${esc(c.tagline)}" maxlength="80" placeholder="Phase 1">`)}
        ${field('Currency', `<select name="currency">${[...new Set([c.currency, ...CURRENCIES])].map((x) => `<option ${x === c.currency ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
      </div>
      <b>Sales contact</b>
      <div class="fields">
        ${field('Name or team', `<input name="cname" value="${esc(ct.name || '')}" maxlength="80" placeholder="Sales office">`)}
        ${field('Email', `<input name="email" type="email" value="${esc(ct.email || '')}" maxlength="254">`)}
        ${field('Phone', `<input name="phone" value="${esc(ct.phone || '')}" maxlength="30" placeholder="+20 100 000 0000">`)}
        ${field('WhatsApp', `<input name="whatsapp" value="${esc(ct.whatsapp || '')}" maxlength="30" placeholder="+20 100 000 0000">`)}
      </div>
      <p class="keys">Buyers see Call, WhatsApp and Email buttons on every home.</p>
    </form>
    <div class="card details" style="margin-top:14px"><b>Share</b>
      <p class="keys">${c.published ? 'Your compound is published.' : 'Publish to turn this link on.'}</p>
      <div class="fields"><label class="f full">Link<input readonly value="${esc(link)}"></label>
      <label class="f full">Website code<input readonly value="${esc(`<iframe src="${link}" width="100%" height="640" style="border:0;border-radius:16px" allow="fullscreen" loading="lazy"></iframe>`)}"></label></div>
    </div>`;
}
$('#detailsView').addEventListener('input', (e) => {
  const form = e.target.closest('[data-details]'); if (!form) return;
  const f = new FormData(form), c = S.c;
  if (!String(f.get('name')).trim()) return;
  Object.assign(c, { name: String(f.get('name')), city: String(f.get('city')), tagline: String(f.get('tagline')), currency: String(f.get('currency')) });
  c.contact = { name: String(f.get('cname')), email: String(f.get('email')).trim(), phone: String(f.get('phone')), whatsapp: String(f.get('whatsapp')) };
  $('#title').textContent = c.name;
  if (c.contact.email && !e.target.form?.elements.email.checkValidity()) return;
  queueSave({ name: c.name, city: c.city, tagline: c.tagline, currency: c.currency, contact: c.contact }, 1200);
});
$('#detailsView').addEventListener('focusin', (e) => { if (e.target.readOnly) e.target.select(); });

/* ── publish and preview ──────────────────────────────────────────────── */
function renderPublish() {
  renderSteps();
  const b = $('#publishBtn');
  b.textContent = S.c.published ? 'Published' : 'Publish';
  b.classList.toggle('primary', !S.c.published);
  b.title = S.c.published ? 'Click to unpublish' : 'Turn the public link on';
}
$('#publishBtn').addEventListener('click', async () => {
  const to = !S.c.published;
  if (!to && !confirm('Unpublish? The link stops working until you publish again.')) return;
  try {
    await flushSave();
    const r = await api(`/compounds/${ID}`, { method: 'PATCH', body: { published: to } });
    S.c.published = r.compound.published; renderPublish();
    say(to ? 'Published. Share the link from Details.' : 'Unpublished.');
  } catch (e) { say(e.message, 6000); }
});
$('#previewBtn').addEventListener('click', () => { flushSave().catch(() => {}); });

/* ── setup steps: the five things that make a compound ready ──────────── */
const STEPS_KEY = () => `lvb_steps_hidden_${ID}`;
function stepsState() {
  const lay = S.layout, c = S.c;
  const drawn = Boolean(lay && (lay.buildings.length || lay.villaRows.length));
  const priced = c.units.some((u) => u.price != null) || c.villas.some((v) => v.price != null);
  return [
    { id: 'mp', label: 'Masterplan', done: Boolean(lay?.masterplan || drawn), tip: 'Upload your masterplan (picture or PDF).' },
    { id: 'draw', label: 'Buildings and villas', done: drawn, tip: lay?.masterplan ? 'Let AI draw them from your masterplan, then check each one.' : 'Draw your buildings, villa rows and roads.' },
    { id: 'look', label: 'Outside look', done: Boolean(lay?.looks?.length), tip: 'Add a photo of your buildings so the 3D matches them.' },
    { id: 'homes', label: 'Homes and prices', done: priced, tip: 'Add prices and what is still available (paste or import your price list).' },
    { id: 'pub', label: 'Publish', done: Boolean(c.published), tip: 'Publish and share the link with buyers.' },
  ];
}
function renderSteps() {
  const nav = $('#steps');
  if (!nav || !S.c) return;
  let hidden = false; try { hidden = localStorage.getItem(STEPS_KEY()) === '1'; } catch { /* private mode */ }
  const steps = stepsState(), next = steps.find((x) => !x.done);
  if (hidden || !next) { nav.hidden = true; return; }
  nav.hidden = false;
  nav.innerHTML = `<ol>${steps.map((x, i) => `<li><button type="button" data-step="${x.id}" class="${x.done ? 'done' : x === next ? 'next' : ''}" ${x === next ? 'aria-current="step"' : ''}><span class="n">${x.done ? '✓' : i + 1}</span>${x.label}</button></li>`).join('')}</ol>
    <p class="steps-tip"><b>Next:</b> ${esc(next.tip)}</p>
    <button class="btn sm${dfySent() ? '' : ' primary'}" type="button" data-step="dfy">${dfySent() ? 'Send more files' : 'We build it for you'}</button>
    <button class="steps-x" type="button" data-step="hide" aria-label="Hide the steps" title="Hide">×</button>`;
}
$('#steps').addEventListener('click', (e) => {
  const b = e.target.closest('[data-step]'); if (!b) return;
  const id = b.dataset.step;
  if (id === 'hide') { try { localStorage.setItem(STEPS_KEY(), '1'); } catch { /* private mode */ } renderSteps(); say('Steps hidden. Your compound list shows what is left.'); return; }
  if (id === 'dfy') return openDfy();
  if (id === 'mp') { showTab('layout'); $('#mpFile').click(); }
  else if (id === 'draw') { showTab('layout'); if (L()?.masterplan && !(L().buildings.length || L().villaRows.length)) readWithAi(); else say('Pick a tool on the left: B for a building, R for a row of villas, D for a road.', 6000); }
  else if (id === 'look') showTab('look');
  else if (id === 'homes') showTab('homes');
  else if (id === 'pub') $('#publishBtn').click();
});

/* ── we build it for you ──────────────────────────────────────────────── */
const DFY_KEY = () => `lvb_dfy_sent_${ID}`;
function dfySent() { try { return localStorage.getItem(DFY_KEY()) === '1'; } catch { return false; } }
function renderStart() {
  $('#start').hidden = Boolean(S.layout);
  $('#startChoose').hidden = dfySent();
  $('#startSent').hidden = !dfySent();
}
const DFY_TYPES = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.csv,.zip,.rar,.7z,.dwg,.dxf,.skp,.rvt,.glb,.gltf,.fbx,.obj,.3ds,.ppt,.pptx,.doc,.docx,.txt';
let dfyFiles = [];
function openDfy() {
  const d = $('#dfy'), ct = S.c.contact || {};
  dfyFiles = [];
  d.innerHTML = `<form method="dialog" class="dfy">
    <h2 class="h">We build it for you</h2>
    <p class="lede">Send us what you have: masterplan, renders or photos, price list, floor plans, 3D models. Our team builds the compound, matches the look and adds your homes and prices. We email you when it's ready to check.</p>
    <label class="drop" id="dfyDrop"><input type="file" id="dfyPick" multiple accept="${DFY_TYPES}" hidden>
      <b>Add files</b><span>Drop them here or click. PDF, pictures, Excel, CAD, 3D or zip, up to 25 MB each.</span></label>
    <ul class="dfy-files" id="dfyList"></ul>
    <label class="f full">Notes and links<textarea id="dfyNote" rows="4" maxlength="2000" placeholder="Links to bigger files (Google Drive, WeTransfer), which render shows which building, anything we should know."></textarea></label>
    <div class="fields">${field('Email for updates', `<input id="dfyEmail" type="email" maxlength="254" value="${esc(ct.email || '')}" placeholder="you@company.com">`)}${field('Phone or WhatsApp', `<input id="dfyPhone" maxlength="40" value="${esc(ct.whatsapp || ct.phone || '')}">`)}</div>
    <p class="keys" id="dfyMsg"></p>
    <div class="acts"><button class="btn primary" type="button" id="dfySend">Send to our team</button><button class="btn" value="close">Cancel</button></div>
  </form>`;
  d.showModal();
  const list = () => { $('#dfyList').innerHTML = dfyFiles.map((f, i) => `<li><span>${esc(f.file.name)}</span><small>${(f.file.size / 1048576).toFixed(1)} MB${f.state ? ` · ${esc(f.state)}` : ''}</small>${f.state ? '' : `<button type="button" data-rm="${i}" aria-label="Remove">×</button>`}</li>`).join(''); };
  const add = (files) => { for (const file of files) { if (dfyFiles.length >= 30) break; if (file.size > 25 * 1048576) { say(`${file.name} is over 25 MB. Add a link to it in the notes instead.`, 6000); continue; } dfyFiles.push({ file }); } list(); };
  $('#dfyPick').addEventListener('change', (e) => { add(e.target.files); e.target.value = ''; });
  const drop = $('#dfyDrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
  $('#dfyList').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { dfyFiles.splice(Number(b.dataset.rm), 1); list(); } });
  $('#dfySend').addEventListener('click', async () => {
    const note = $('#dfyNote').value.trim(), msg = $('#dfyMsg'), btn = $('#dfySend');
    if (!dfyFiles.length && note.length < 10) { msg.textContent = 'Add your files, or a note with a link to them.'; return; }
    if ($('#dfyEmail').value && !$('#dfyEmail').checkValidity()) { msg.textContent = 'Check the email address.'; return; }
    btn.disabled = true;
    try {
      const sent = [];
      for (const f of dfyFiles) {
        if (f.url) { sent.push({ url: f.url, name: f.file.name }); continue; }
        f.state = 'sending…'; list();
        const res = await fetch(`${Biz.API}/api/business/compounds/${ID}/files`, { method: 'POST', headers: { Authorization: `Bearer ${Biz.store.get('lvb_user')}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.file.name) }, body: f.file });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { f.state = ''; list(); throw new Error(data.message || `${f.file.name} could not be sent.`); }
        f.url = data.file.url; f.state = 'sent'; list();
        sent.push({ url: f.url, name: f.file.name });
      }
      await api(`/compounds/${ID}/setup-request`, { method: 'POST', body: { files: sent, message: note, email: $('#dfyEmail').value.trim(), phone: $('#dfyPhone').value.trim() } });
      try { localStorage.setItem(DFY_KEY(), '1'); } catch { /* private mode */ }
      renderStart(); renderSteps();
      $('#dfy').innerHTML = `<div class="dfy"><h2 class="h">Thank you</h2><p class="lede">We have your files. Our team will build your compound and email you${$('#dfyEmail').value ? ` at ${esc($('#dfyEmail').value)}` : ''} when it's ready to check. You can keep working here in the meantime.</p><div class="acts"><button class="btn primary" type="button" onclick="this.closest('dialog').close()">Done</button></div></div>`;
    } catch (e) { msg.textContent = e.message; btn.disabled = false; }
  });
}

/* ── buyers: what people look at and ask about ────────────────────────── */
async function renderBuyers() {
  const v = $('#buyersView');
  v.innerHTML = '<h2 class="h">Buyers</h2><div class="card empty"><div class="spin"></div></div>';
  let s;
  try { s = await api(`/compounds/${ID}/stats?days=30`); } catch (e) { v.innerHTML = `<h2 class="h">Buyers</h2><div class="card empty">${esc(e.message)}</div>`; return; }
  const max = Math.max(1, ...s.days.map((d) => d.views));
  const W = 600, H = 120, bw = W / s.days.length;
  const top = 12, hOf = (n) => (n / max) * (H - top);
  const bars = s.days.map((d, i) => `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - hOf(d.views)).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${hOf(d.views).toFixed(1)}" rx="2" fill="var(--green)"><title>${d.day}: ${d.views} visits, ${d.asks} enquiries</title></rect>${d.asks ? `<circle cx="${(i * bw + bw / 2).toFixed(1)}" cy="${(H - hOf(d.views) - 6).toFixed(1)}" r="4" fill="#c9a24a"/>` : ''}`).join('');
  const status = { available: 'Available', reserved: 'Reserved', sold: 'Sold' };
  v.innerHTML = `<h2 class="h">Buyers</h2>
    <p class="lede">The last 30 days on your public 3D compound. Your own visits are not counted.${s.published ? '' : ' <b>Publish</b> it and share the link to start seeing buyers here.'}</p>
    <div class="stat-cards">
      <div class="card"><b>${s.totals.views.toLocaleString()}</b><span>Visits</span></div>
      <div class="card"><b>${s.totals.opens.toLocaleString()}</b><span>Homes opened</span></div>
      <div class="card"><b>${s.totals.asks.toLocaleString()}</b><span>Enquiries</span><small>WhatsApp, call or email taps</small></div>
      <div class="card"><b>${s.totals.allTimeViews.toLocaleString()}</b><span>Visits since the start</span></div>
    </div>
    <div class="card chart"><b>Visits per day</b><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Visits per day for 30 days">${bars}</svg>
      <div class="chart-x"><span>${s.days[0].day.slice(5)}</span><span>Gold dot: a day with enquiries</span><span>Today</span></div></div>
    <h3 class="h3" style="margin-top:24px">Homes buyers like most</h3>
    ${s.top.length ? `<div class="card tbl-wrap"><table class="tbl"><thead><tr><th>Home</th><th>Opened</th><th>Enquiries</th><th>Status</th></tr></thead><tbody>
      ${s.top.map((h) => `<tr><td>${esc(h.label)}</td><td>${h.views}</td><td>${h.asks || ''}</td><td>${h.status ? `<span class="st st-${h.status}">${status[h.status] || h.status}</span>` : '<span class="keys">Not listed</span>'}</td></tr>`).join('')}
    </tbody></table></div><p class="keys">Homes many buyers open but nobody asks about may need a better price or a floor plan.</p>`
      : '<div class="card empty">No homes opened yet.</div>'}`;
}

/* ── start ────────────────────────────────────────────────────────────── */
function gate(html) { $('#gate').innerHTML = `<div class="card">${html}</div>`; $('#gate').hidden = false; }
async function main() {
  if (!ID) return gate('<h2 class="h">No compound chosen</h2><p class="lede">Open a compound from your list.</p><a class="btn primary" href="/business/tours/#compounds">Your compounds</a>');
  if (!Biz.store.get('lvb_user')) return gate('<h2 class="h">Sign in to edit</h2><p class="lede">Sign in with your Livinai account on the 3D tours page, then open this compound again.</p><a class="btn primary" href="/business/tours/#compounds">Sign in</a>');
  try {
    const [r, plans] = await Promise.all([api(`/compounds/${ID}`), Biz.call('/plans', { base: '/api/walkthrough' }).catch(() => ({ plans: [] }))]);
    S.c = r.compound; S.plans = plans.plans || [];
  } catch (e) {
    if (e.status === 401) { Biz.signOut(); return gate('<h2 class="h">Please sign in again</h2><p class="lede">Your session ended.</p><a class="btn primary" href="/business/tours/#compounds">Sign in</a>'); }
    return gate(`<h2 class="h">This compound could not open</h2><p class="lede">${esc(e.message)}</p><a class="btn" href="/business/tours/#compounds">Your compounds</a>`);
  }
  const c = S.c;
  c.homeTypes ||= []; c.villaTypes ||= []; c.units ||= []; c.villas ||= [];
  $('#title').textContent = c.name;
  document.title = `${c.name} · Compound Editor`;
  $('#previewBtn').href = `/business/compound/?id=${ID}${apiParam}`;
  renderPublish();
  renderRail();
  if (c.layout?.custom) S.layout = normaliseLayout(c.layout);
  renderStart();
  $('#gate').hidden = true;
  setState('All changes saved');
  if (S.layout) requestAnimationFrame(() => requestAnimationFrame(fit));
  renderInspector();
  setTool('select');
  const t = location.hash.slice(1);
  showTab(['layout', 'look', 'types', 'homes', 'details', 'buyers'].includes(t) ? t : 'layout');
  if (t === 'build') { history.replaceState(null, '', location.pathname + location.search); openDfy(); }
}
main();
