/* Livinai Compound Explorer: homes in each building (sample data). */
import { rng } from './tex.js?v=7';
import { FLOOR_H } from './site.js?v=7';

export const STATUS = {
  available: { label: 'Available', color: '#2f7659' },
  reserved: { label: 'Reserved', color: '#b4874a' },
  sold: { label: 'Sold', color: '#9aa09b' },
};

export const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

export function floorName(f, short = false) {
  if (f === 0) return short ? 'G' : 'Ground floor';
  if (short) return String(f);
  const s = f % 10 === 1 && f % 100 !== 11 ? 'st' : f % 10 === 2 && f % 100 !== 12 ? 'nd' : f % 10 === 3 && f % 100 !== 13 ? 'rd' : 'th';
  return `${f}${s} floor`;
}

/**
 * Four homes per floor. Slab buildings: two each side of a central core along the long axis.
 * Towers: one in each corner.
 */
export function makeUnits(buildings, planArea = 83) {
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
        const r = rand();
        const soldBias = 0.08 + f * 0.035;
        const status = r < soldBias + 0.22 ? 'sold' : r < soldBias + 0.36 ? 'reserved' : 'available';
        const extra = f === 0 ? 'Private garden, 38 m²' : f === b.floors - 1 ? 'Roof terrace, 46 m²' : 'Balcony, 9 m²';
        const price = Math.round((158000 * (1 + f * 0.018) * (view === 'Park view' ? 1.07 : 1) * (f === 0 || f === b.floors - 1 ? 1.06 : 1) * (b.tower ? 1.05 : 1)) / 500) * 500;
        b.units.push({
          id: `${b.id}-${num}`, num, building: b.id, floor: f, k, sl, sa, nx, nz,
          status, view, extra, price, area: planArea, beds: 1, baths: 1,
          mirror: sl > 0, type: 'Type A',
        });
      }
    }
  }
}

/** The 3D box of one home on the outside of its building (for the highlight). */
export function unitBox(b, u) {
  const y = u.floor * FLOOR_H + FLOOR_H / 2, sy = FLOOR_H - 0.12;
  if (b.tower) {
    return { x: b.x + u.sl * b.w / 4, y, z: b.z + u.sa * b.d / 4, sx: b.w / 2 + 0.6, sy, sz: b.d / 2 + 0.6 };
  }
  const longX = b.w >= b.d;
  const L = longX ? b.w : b.d, A = longX ? b.d : b.w;
  const core = 4;
  const ul = L / 2 - core / 2 + 0.6, ua = A / 2 + 1.7;
  const cl = (core / 2 + ul / 2 - 0.3) * u.sl, ca = (A / 4 + 0.85) * u.sa;
  return longX
    ? { x: b.x + cl, y, z: b.z + ca, sx: ul, sy, sz: ua }
    : { x: b.x + ca, y, z: b.z + cl, sx: ua, sy, sz: ul };
}

/** One record per villa: availability and price (sample data). */
export function makeVillas(villas, facts) {
  const rand = rng(311);
  for (const v of villas) {
    const r = rand();
    v.status = r < 0.3 ? 'sold' : r < 0.44 ? 'reserved' : 'available';
    v.type = 'Villa · 3 floors';
    v.beds = facts.beds; v.baths = facts.baths; v.area = facts.builtUp; v.terraces = facts.terraces;
    v.extra = v.pool ? 'Private pool and garden' : 'Private garden';
    v.view = v.row === 'A' ? 'Faces the park side' : v.row === 'D' ? 'Quiet edge, backs the wall' : 'Garden street';
    v.price = Math.round((540000 + v.plot * 120 + (v.pool ? 48000 : 0) + (v.row === 'A' ? 22000 : 0)) / 1000) * 1000;
  }
}
