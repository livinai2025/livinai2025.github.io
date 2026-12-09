/* Livinai Compound Explorer: homes in each building (sample data). */
import { rng } from './tex.js?v=22';
import { FLOOR_H } from './site.js?v=24';

export const STATUS = {
  available: { label: 'Available', color: '#2f7659' },
  reserved: { label: 'Reserved', color: '#b4874a' },
  sold: { label: 'Sold', color: '#9aa09b' },
};

let CURRENCY = 'USD';
export const setCurrency = (c) => { try { new Intl.NumberFormat('en-US', { style: 'currency', currency: c }); CURRENCY = c; } catch { CURRENCY = 'USD'; } };
/** A price, or "Price on request" when the developer has not set one. */
export const money = (n) => (n == null || !Number.isFinite(Number(n)) ? 'Price on request'
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: CURRENCY, maximumFractionDigits: 0 }).format(n));

export function floorName(f, short = false) {
  if (f === 0) return short ? 'G' : 'Ground floor';
  if (short) return String(f);
  const s = f % 10 === 1 && f % 100 !== 11 ? 'st' : f % 10 === 2 && f % 100 !== 12 ? 'nd' : f % 10 === 3 && f % 100 !== 13 ? 'rd' : 'th';
  return `${f}${s} floor`;
}

/** The sample compound's home types (Type A is the sample plan and 3D tour). */
const SAMPLE_TYPES = {
  A: { id: 'A', name: 'Type A · 1 bedroom', beds: 1, baths: 1, area: 83, balcony: 9, m2: 1.06 },
  B: { id: 'B', name: 'Type B · 2 bedrooms', beds: 2, baths: 2, area: 124, balcony: 12, m2: 1 },
  C: { id: 'C', name: 'Type C · 3 bedrooms', beds: 3, baths: 3, area: 168, balcony: 16, m2: 0.97 },
  T2: { id: 'T2', name: 'Type T2 · 2 bedrooms', beds: 2, baths: 2, area: 132, balcony: 14, m2: 1 },
  T3: { id: 'T3', name: 'Type T3 · 3 bedrooms', beds: 3, baths: 3, area: 178, balcony: 18, m2: 0.97 },
  P2: { id: 'P2', name: 'Penthouse · 2 bedrooms', beds: 2, baths: 2, area: 142, roof: 60, m2: 1 },
  P3: { id: 'P3', name: 'Penthouse · 3 bedrooms', beds: 3, baths: 3, area: 186, roof: 85, m2: 0.98 },
  P4: { id: 'P4', name: 'Penthouse · 4 bedrooms', beds: 4, baths: 4, area: 248, roof: 110, m2: 0.96 },
};

/**
 * Four homes per floor. Slab buildings: two each side of a central core along the long axis.
 * Towers: one in each corner.
 */
export function makeUnits(buildings, planArea = 83, compound = null) {
  if (compound) return realUnits(buildings, compound);
  const rand = rng(77);
  const park = { x: 0, z: -27 };
  for (const b of buildings) {
    b.units = [];
    const longX = b.w >= b.d;
    for (let f = 0; f < b.floors; f++) {
      for (let k = 0; k < 4; k++) {
        const sl = k % 2 === 0 ? -1 : 1;      // along the long axis
        const sa = k < 2 ? -1 : 1;            // across (which face)
        const num = f === 0 ? `G${k + 1}` : `${f}0${k + 1}`;
        // Which way the home looks.
        const nx = b.tower ? sl : longX ? 0 : sa, nz = b.tower ? sa : longX ? sa : 0;
        const toPark = Math.hypot(park.x - b.x, park.z - b.z) || 1;
        const dot = (nx * (park.x - b.x) + nz * (park.z - b.z)) / toPark;
        const view = dot > 0.3 ? 'Park view' : b.tower && nz > 0 ? 'Boulevard view' : 'Garden view';
        // A real mix: 1, 2 and 3 bedroom homes, garden homes on the ground floor, penthouses on top.
        const top = f === b.floors - 1;
        const flip = b.id % 2 === 0 ? 3 - k : k;
        const t = top ? SAMPLE_TYPES[b.tower ? (flip % 3 === 0 ? 'P4' : 'P3') : (flip % 3 === 0 ? 'P3' : 'P2')]
          : SAMPLE_TYPES[b.tower ? (flip % 3 === 0 ? 'T3' : 'T2') : ['B', 'A', 'C', 'B'][flip]];
        const area = t.id === 'A' ? planArea : t.area;
        const extra = f === 0 ? `Private garden, ${Math.round(area * 0.55)} m²` : top ? `Roof terrace, ${t.roof} m²` : `Balcony, ${t.balcony} m²`;
        // Sales follow the phases: Phase 1 (Buildings 1-2) is nearly sold out, Phase 3 (7-10) has just launched.
        const phase = b.id <= 2 ? 1 : b.id <= 6 ? 2 : 3;
        const sold = [0, 0.93, 0.6, 0.2][phase] + (view === 'Park view' ? 0.08 : 0) + (top || f === 0 ? 0.05 : 0) - f * 0.01;
        const r = rand();
        const status = r < sold ? 'sold' : r < sold + [0, 0.02, 0.04, 0.05][phase] ? 'reserved' : 'available';
        // Price a square metre: floor, view, garden or roof, tower, smaller homes cost more a metre, and each phase its own price list.
        const perM2 = 1650 * (1 + f * 0.012) * (view === 'Park view' ? 1.07 : view === 'Boulevard view' ? 1.02 : 1)
          * (f === 0 ? 1.1 : top ? 1.12 : 1) * (b.tower ? 1.05 : 1) * t.m2 * [1, 1.08, 1, 0.97][phase];
        const price = Math.round((perM2 * area) / 500) * 500;
        b.units.push({
          id: `${b.id}-${num}`, num, building: b.id, floor: f, k, sl, sa, nx, nz,
          status, view, extra, price, area, beds: t.beds, baths: t.baths,
          mirror: sl > 0, type: t.name, typeId: t.id,
        });
      }
    }
  }
}

/** Homes along each long side of a building: 2 (four a floor) unless the developer set it. */
export const colsOf = (b) => Math.min(4, Math.max(1, Math.round(b.cols || 2)));
/**
 * Where slot k sits on a floor, and which way that home looks. Slots 0 to cols-1 run along one
 * long side, the rest along the other (with 2 a side: 0 1 on one side, 2 3 on the other).
 * `sl` is how far along the long side (-1 one end, +1 the other), `sa` which side.
 */
export function slotOf(b, k) {
  const cols = colsOf(b), col = k % cols;
  const longX = b.w >= b.d;
  const sl = cols === 1 ? 0 : -1 + (2 * col) / (cols - 1), sa = k < cols ? -1 : 1;
  const nx = b.tower ? Math.sign(sl) : longX ? 0 : sa, nz = b.tower ? sa : longX ? sa : 0;
  return { sl, sa, nx, nz, col };
}

/**
 * A developer's homes. A building with homes listed shows exactly those; a building with
 * none listed yet shows four homes a floor, available, price on request.
 */
function realUnits(buildings, c) {
  const types = new Map((c.homeTypes || []).map((t) => [t.id, t]));
  const firstType = c.homeTypes?.[0] || null;
  const listed = new Map();
  for (const u of c.units || []) {
    if (!listed.has(u.building)) listed.set(u.building, []);
    listed.get(u.building).push(u);
  }
  for (const b of buildings) {
    const rows = listed.get(b.id) || [];
    const per = 2 * colsOf(b);
    const homes = rows.length ? rows : [...Array(b.floors).keys()].flatMap((f) => [...Array(per).keys()].map((slot) => ({ building: b.id, floor: f, slot })));
    b.units = homes
      .filter((u) => u.floor < b.floors)
      .sort((a, z) => a.floor - z.floor || a.slot - z.slot)
      .map((u) => {
        const t = types.get(u.type) || firstType;
        const num = u.num || (u.floor === 0 ? `G${u.slot + 1}` : `${u.floor}0${u.slot + 1}`);
        const s = slotOf(b, u.slot);
        if (b.a) { const c = Math.cos(b.a), sn = Math.sin(b.a), nx = s.nx * c - s.nz * sn, nz = s.nx * sn + s.nz * c; s.nx = nx; s.nz = nz; }
        return {
          id: `${b.id}-${num}`, num, building: b.id, floor: u.floor, k: u.slot, ...s,
          status: u.status || 'available', price: u.price ?? null, view: u.view || '',
          area: t?.area ?? t?.plan?.area ?? null, beds: t?.beds ?? null, baths: t?.baths ?? null,
          extra: t?.extra || '', mirror: s.sl > 0, type: t?.name || '', plan: t?.plan || null,
        };
      });
  }
}

/** The 3D box of one home on the outside of its building (for the highlight). */
export function unitBox(b, u) {
  const box = flatUnitBox(b, u);
  if (!b.a) return box;
  // A turned building: the home's box turns about the building's centre with it.
  const c = Math.cos(b.a), s = Math.sin(b.a), dx = box.x - b.x, dz = box.z - b.z;
  return { ...box, x: b.x + dx * c - dz * s, z: b.z + dx * s + dz * c, a: b.a };
}
function flatUnitBox(b, u) {
  const fh = b.floorH || FLOOR_H;
  const y = u.floor * fh + fh / 2, sy = fh - 0.12;
  const cols = colsOf(b);
  const col = u.col ?? Math.round(((u.sl + 1) / 2) * (cols - 1));
  if (b.tower && cols === 2) {
    return { x: b.x + u.sl * b.w / 4, y, z: b.z + u.sa * b.d / 4, sx: b.w / 2 + 0.6, sy, sz: b.d / 2 + 0.6 };
  }
  const longX = b.w >= b.d;
  const L = longX ? b.w : b.d, A = longX ? b.d : b.w;
  let cl, ul;
  if (cols === 2) {
    // Two homes a side, either side of the stair and lift core in the middle.
    const core = 4;
    ul = L / 2 - core / 2 + 0.6;
    cl = (core / 2 + ul / 2 - 0.3) * u.sl;
  } else {
    ul = L / cols + 0.3;
    cl = -L / 2 + (L / cols) * (col + 0.5);
  }
  const ua = A / 2 + 1.7, ca = (A / 4 + 0.85) * u.sa;
  return longX
    ? { x: b.x + cl, y, z: b.z + ca, sx: ul, sy, sz: ua }
    : { x: b.x + ca, y, z: b.z + cl, sx: ua, sy, sz: ul };
}

/**
 * The home at a point on a building (world x, y, z), for hovering and tapping the facade:
 * the floor from the height, then the home on that floor nearest the point.
 */
export function unitAt(b, x, y, z) {
  if (!b.units?.length) return null;
  const fh = b.floorH || FLOOR_H;
  const floor = Math.min(b.floors - 1, Math.max(0, Math.floor(y / fh)));
  let lx = x, lz = z;
  if (b.a) { const c = Math.cos(-b.a), s = Math.sin(-b.a), dx = x - b.x, dz = z - b.z; lx = b.x + dx * c - dz * s; lz = b.z + dx * s + dz * c; }
  let best = null, bd = Infinity;
  for (const u of b.units) {
    if (u.floor !== floor) continue;
    const box = flatUnitBox(b, u);
    // Inside the home's box counts as nearest; otherwise the closest box edge.
    const dx = Math.max(0, Math.abs(lx - box.x) - box.sx / 2), dz = Math.max(0, Math.abs(lz - box.z) - box.sz / 2);
    const d = Math.hypot(dx, dz) + Math.hypot(lx - box.x, lz - box.z) * 0.001;
    if (d < bd) { bd = d; best = u; }
  }
  return best;
}

/** One record per villa: availability and price (sample data). */
export function makeVillas(villas, facts, compound = null) {
  if (compound) {
    const types = new Map((compound.villaTypes || []).map((t) => [t.id, t]));
    const rec = new Map((compound.villas || []).map((v) => [v.id, v]));
    for (const v of villas) {
      const r = rec.get(v.id) || {};
      const t = types.get(r.type) || types.get(v.rowType) || compound.villaTypes?.[0] || null;
      v.vtype = t;
      v.status = r.status || 'available';
      v.price = r.price ?? null;
      v.view = r.view || '';
      v.type = t?.name || 'Villa';
      v.beds = t?.beds ?? null; v.baths = t?.baths ?? null; v.area = t?.area ?? null; v.terraces = t?.terraces ?? null;
      v.extra = t?.extra || (v.pool ? 'Private pool and garden' : 'Private garden');
    }
    return;
  }
  const rand = rng(311);
  for (const v of villas) {
    // Park-side villas sell first; about half of the villas are sold.
    const r = rand(), sold = v.row === 'A' ? 0.72 : v.row === 'D' ? 0.42 : 0.5;
    v.status = r < sold ? 'sold' : r < sold + 0.05 ? 'reserved' : 'available';
    v.type = v.pool ? 'Standalone villa · pool' : 'Standalone villa';
    v.beds = facts.beds; v.baths = facts.baths; v.area = facts.builtUp; v.terraces = facts.terraces;
    v.extra = v.pool ? 'Private pool and garden' : 'Private garden';
    v.view = v.row === 'A' ? 'Faces the park side' : v.row === 'B' || v.row === 'C' ? 'Backs onto the golf green' : 'Quiet edge, backs the wall';
    v.price = Math.round((540000 + v.plot * 120 + (v.pool ? 48000 : 0) + (v.row === 'A' ? 22000 : v.row === 'B' ? 30000 : v.row === 'C' ? 18000 : 0)) / 1000) * 1000;
  }
  // Corner plots (each end of a row) cost more; the middle of a long row a little less.
  const rows = new Map();
  for (const v of villas) { if (!rows.has(v.row)) rows.set(v.row, []); rows.get(v.row).push(v); }
  for (const list of rows.values()) list.forEach((v, i) => {
    const edge = Math.min(i, list.length - 1 - i);
    if (edge === 0) { v.price = Math.round((v.price * 1.04) / 1000) * 1000; v.extra = `Corner plot · ${v.extra.toLowerCase()}`; }
    else if (list.length > 6 && edge >= 4) v.price = Math.round((v.price * 0.985) / 1000) * 1000;
  });
}
