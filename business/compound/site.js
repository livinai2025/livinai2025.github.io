/* Livinai Compound Explorer: the compound's layout (metres; x = east, z = south).
   The values below are the sample compound. A developer's compound replaces them with
   applySite() before the 3D world is built; any part it leaves out stays as the sample. */

/* ── turning ─────────────────────────────────────────────────────────────
   Buildings, villa rows, the clubhouse and pools can be turned. A turn is stored in degrees,
   clockwise as seen on the plan (north up), about the thing's own centre (a villa row turns
   about the middle of its plots). Everything is still laid out unturned, then turned. */
export const rad = (deg) => ((Number(deg) || 0) * Math.PI) / 180;
/** Turn a point (x, z) about (cx, cz) by `a` radians, clockwise on the plan. */
export function rotXZ(x, z, cx, cz, a) {
  if (!a) return [x, z];
  const c = Math.cos(a), s = Math.sin(a), dx = x - cx, dz = z - cz;
  return [cx + dx * c - dz * s, cz + dx * s + dz * c];
}
/** The other way: a world point into the turned thing's own frame. */
export const unrotXZ = (x, z, cx, cz, a) => rotXZ(x, z, cx, cz, -a);
/** A villa's own point (laid out unturned) on the ground. */
export const villaPoint = (v, x, z) => (v.rot ? rotXZ(x, z, v.pivot.x, v.pivot.z, v.rot) : [x, z]);
/** Is (x, z) inside a turned rectangle (centre, half sizes, angle), with margin m? */
export function inTurnedRect(x, z, cx, cz, hw, hd, a, m = 0) {
  const [lx, lz] = unrotXZ(x, z, cx, cz, a);
  return Math.abs(lx - cx) < hw + m && Math.abs(lz - cz) < hd + m;
}
/** Point in polygon ([[x, z], ...]). */
export function inPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
/** Is (x, z) on a building's footprint (turned box or drawn outline), with margin m? */
export function inBuildingFoot(b, x, z, m = 0) {
  if (b.poly) {
    if (inPoly(x, z, b.poly)) return true;
    if (!m) return false;
    for (let i = 0; i < b.poly.length; i++) {
      const [ax, az] = b.poly[i], [bx, bz] = b.poly[(i + 1) % b.poly.length];
      const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < m) return true;
    }
    return false;
  }
  return inTurnedRect(x, z, b.x, b.z, b.w / 2, b.d / 2, b.a || 0, m);
}

export let COMPOUND = {
  name: 'Livinai Gardens',
  tagline: 'Sample compound',
  city: 'New Cairo',
};

// Perimeter wall and the gate in its south side.
export let WALL = { x0: -140, x1: 140, z0: -296, z1: 110, gate: [-13, 13], h: 2.6 };

// The painted ground covers this area; beyond it is open desert.
export let GROUND = { x0: -160, x1: 160, z0: -316, z1: 215 };

/*
 * The golf green in the middle of the villa quarter, between the back gardens of Palm Street (B) and
 * Olive Street (C). Two short holes on rolling ground: mounds, raised greens, sunken bunkers, a pond.
 * Heights come from golfHeight(); they fade to 0 at the edge so the rest of the ground stays flat.
 */
export const GOLF = {
  x0: -111.5, x1: 111.5, z0: -229, z1: -171,
  fairways: [{ x: -56, z: -199, rx: 44, rz: 10.5, a: 0.07 }, { x: 56, z: -201, rx: 44, rz: 10.5, a: -0.07 }],
  greens: [{ x: -7, z: -205, rx: 8, rz: 6.5, h: 1.6 }, { x: 7, z: -195, rx: 8, rz: 6.5, h: 1.6 }],
  tees: [{ x: -102, z: -194, h: 0.9 }, { x: 102, z: -206, h: 0.9 }],
  bunkers: [{ x: 1, z: -214, rx: 4.2, rz: 2.3, a: 0.3 }, { x: -19, z: -212, rx: 3.4, rz: 1.9, a: -0.2 },
    { x: -1, z: -186, rx: 4.2, rz: 2.3, a: -0.3 }, { x: 19, z: -188, rx: 3.4, rz: 1.9, a: 0.2 },
    { x: -58, z: -186, rx: 5.5, rz: 2.1, a: 0.07 }, { x: 58, z: -214, rx: 5.5, rz: 2.1, a: -0.07 }],
  pond: { x: -36, z: -219, rx: 10, rz: 4 },
  mounds: [{ x: -88, z: -181, r: 8, h: 2.4 }, { x: -30, z: -180, r: 9, h: 1.8 }, { x: 34, z: -219, r: 9, h: 2.0 },
    { x: 88, z: -219, r: 8, h: 2.4 }, { x: -80, z: -220, r: 9, h: 2.2 }, { x: 82, z: -180, r: 9, h: 2.1 },
    { x: 0, z: -200, r: 4.5, h: 0.6 }, { x: -104, z: -213, r: 6, h: 1.6 }, { x: 104, z: -186, r: 6, h: 1.6 }],
  path: [[-108, -175.5], [-50, -176.5], [0, -176], [50, -176.5], [108, -175.5]],
};

const smooth01 = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** How far (x, z) is into an oval: under 1 inside it. */
export function ovalDist(o, x, z) {
  const c = Math.cos(-(o.a || 0)), s = Math.sin(-(o.a || 0));
  const dx = x - o.x, dz = z - o.z;
  const u = dx * c - dz * s, v = dx * s + dz * c;
  return Math.hypot(u / o.rx, v / o.rz);
}
function golfBase(x, z) {
  let h = 0.9 + 0.9 * Math.sin(x * 0.05 + 0.7) * Math.sin(z * 0.13 + 1.3) + 0.4 * Math.sin(x * 0.11 - z * 0.07);
  for (const m of GOLF.mounds) h += 2.1 * m.h * Math.exp(-(((x - m.x) / m.r) ** 2 + ((z - m.z) / m.r) ** 2));
  return h;
}
/** Height of the ground (metres) at (x, z): rolling on the golf green, flat everywhere else. */
export function golfHeight(x, z) {
  if (CUSTOM) return 0;
  const G = GOLF;
  if (x <= G.x0 || x >= G.x1 || z <= G.z0 || z >= G.z1) return 0;
  const edge = Math.min(x - G.x0, G.x1 - x, z - G.z0, G.z1 - z);
  let h = golfBase(x, z);
  // Fairways are mown smoother: halfway to a gentle average.
  for (const f of G.fairways) { const w = 0.5 * (1 - smooth01(0.8, 1.25, ovalDist(f, x, z))); h += (golfBase(f.x, f.z) * 0.6 + h * 0.4 - h) * w; }
  // Raised, flat greens and tees.
  for (const g of G.greens) { const w = 1 - smooth01(0.85, 1.9, ovalDist(g, x, z)); h += (golfBase(g.x, g.z) + g.h - h) * w; }
  for (const t of G.tees) { const w = 1 - smooth01(4.5, 7.5, Math.max(Math.abs(x - t.x), Math.abs(z - t.z) * 1.33)); h += (golfBase(t.x, t.z) + t.h - h) * w; }
  // Bunkers sunk in, with a little raised lip.
  for (const b of G.bunkers) {
    const e = ovalDist(b, x, z);
    h += -0.9 * (1 - smooth01(0.55, 1.1, e)) + 0.45 * smooth01(0.95, 1.2, e) * (1 - smooth01(1.2, 1.9, e));
  }
  const pe = ovalDist(G.pond, x, z);
  h += (-1.8 - h) * (1 - smooth01(0.7, 1.45, pe));
  return h * smooth01(0, 12, edge);
}

export const ROAD_W = 8;
export const SIDEWALK = 2.4;
/** The boulevard's planted median, as [from, to] along z: clear of the ring road and the highway. */
export const MEDIAN = [[47, 84], [96, 186]];
export const inMedian = (z, m = 0) => MEDIAN.some(([a, b]) => z > a + m && z < b - m);
export const VILLA_ROAD_W = 7;

/** Roads as centre lines with widths. `ring` is drawn with rounded corners. */
export let ROADS = [
  { id: 'ring', ring: { x: 120, z: 90, r: 16 }, w: 9 },
  { id: 'blvdW', pts: [[-5.75, 207], [-5.75, 44]], w: 7, oneWay: true },
  { id: 'blvdE', pts: [[5.75, 207], [5.75, 44]], w: 7, oneWay: true },
  { id: 'west', pts: [[-50, -90], [-50, 90]], w: ROAD_W },
  { id: 'east', pts: [[50, -90], [50, 90]], w: ROAD_W },
  { id: 'crossW', pts: [[-120, 0], [-50, 0]], w: ROAD_W },
  { id: 'crossE', pts: [[50, 0], [120, 0]], w: ROAD_W },
  { id: 'linkW', pts: [[-50, 36], [-11, 36]], w: ROAD_W },
  { id: 'linkE', pts: [[11, 36], [50, 36]], w: ROAD_W },
  { id: 'highway', pts: [[-170, 200], [170, 200]], w: 18, outside: true },
  // The villa quarter, north of the apartments: two streets in a loop, joined to the ring.
  { id: 'palm', pts: [[-118, -140], [118, -140]], w: VILLA_ROAD_W, villa: true, loop: true },
  { id: 'olive', pts: [[-118, -260], [118, -260]], w: VILLA_ROAD_W, villa: true, loop: true },
  { id: 'loopW', pts: [[-118, -140], [-118, -260]], w: VILLA_ROAD_W, villa: true, loop: true },
  { id: 'loopE', pts: [[118, -140], [118, -260]], w: VILLA_ROAD_W, villa: true, loop: true },
  { id: 'vlinkW', pts: [[-50, -90], [-50, -140]], w: VILLA_ROAD_W, villa: true },
  { id: 'vlinkE', pts: [[50, -90], [50, -140]], w: VILLA_ROAD_W, villa: true },
];
export let ROUNDABOUT = { x: 0, z: 36, r: 11, w: 8, island: 7 };
// The villa loop is painted as one street with round corners (radius of its centre line).
const VILLA_LOOP = { x0: -118, x1: 118, z0: -260, z1: -140, r: 13 };
/*
 * Round kerbs where one street meets another: [x, z of the crossing, side (sx, sz), half width of the
 * street along x (a), half width of the street along z (b)]. Each corner gets a quarter-circle fillet.
 */
const FILLETS = [];
for (const sx of [-1, 1]) for (const x of [-50, 50]) {
  FILLETS.push([x, -140, sx, 1, VILLA_ROAD_W / 2, VILLA_ROAD_W / 2]);   // villa link into the loop
  FILLETS.push([x, -90, sx, -1, 4.5, VILLA_ROAD_W / 2]);                // villa link out of the ring
  FILLETS.push([x, -90, sx, 1, 4.5, ROAD_W / 2]);                       // ring into the main street
}
const FILLET_R = 7;
function fillets(ctx, off) {
  for (const [x, z, sx, sz, a, b] of FILLETS) {
    const cx = x + sx * (b + off), cz = z + sz * (a + off), rr = FILLET_R - off;
    if (rr <= 0.2) continue;
    ctx.beginPath();
    ctx.moveTo(cx + sx * rr, cz);
    ctx.arcTo(cx, cz, cx, cz + sz * rr, rr);
    ctx.lineTo(cx, cz);
    ctx.closePath();
    ctx.fill();
  }
}

// Junctions (no parked cars or trees right at them).
export let JUNCTIONS = [
  [-50, -90], [50, -90], [-50, 90], [50, 90], [-50, 0], [50, 0], [-120, 0], [120, 0],
  [-50, 36], [50, 36], [0, 90], [0, 36], [0, 110], [0, 200],
  [-120, -90], [120, -90], [-120, 90], [120, 90],
  [-50, -140], [50, -140], [-118, -140], [118, -140], [-118, -260], [118, -260],
];

/** Residential buildings. `entry` is the side with the lobby door. */
export let BUILDINGS = [
  { id: 1, x: -98, z: -45, w: 16, d: 34, floors: 7, entry: 'S' },
  { id: 2, x: -72, z: -45, w: 16, d: 34, floors: 7, entry: 'S' },
  { id: 3, x: 85, z: -66, w: 36, d: 15, floors: 7, entry: 'N' },
  { id: 4, x: 85, z: -26, w: 36, d: 15, floors: 7, entry: 'S' },
  { id: 5, x: -85, z: 26, w: 36, d: 15, floors: 7, entry: 'N' },
  { id: 6, x: -85, z: 66, w: 36, d: 15, floors: 7, entry: 'S' },
  { id: 7, x: 72, z: 45, w: 16, d: 34, floors: 7, entry: 'N' },
  { id: 8, x: 98, z: 45, w: 16, d: 34, floors: 7, entry: 'N' },
  { id: 9, x: -30, z: 68, w: 20, d: 20, floors: 10, entry: 'N', tower: true },
  { id: 10, x: 30, z: 68, w: 20, d: 20, floors: 10, entry: 'N', tower: true },
];
export const sideNormal = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
export const FLOOR_H = 3.2;

/* ── villas ────────────────────────────────────────────────────────────── */

/** Every villa uses the same plan, 13 m wide and 11 m deep (see villa-plan.js). */
export const VILLA_W = 13, VILLA_D = 11;
/** Floor levels of a villa (top of each floor slab), metres above the ground. */
export const VILLA_LEVELS = [0.35, 3.55, 6.75];
export const VILLA_STOREY = 3.2;

/**
 * Four rows of villas on two streets. `face` is the side the front door looks to (the street).
 * `front` and `back` are the lot edges (z); `spans` the lot runs along the street (x).
 */
export let VILLA_ROWS = [
  { id: 'A', street: 'Palm Street', face: 'N', front: -134.1, back: -96.9, spans: [[-110, -55.9], [-44.1, 44.1], [55.9, 110]], setback: 6, pool: true },
  { id: 'B', street: 'Palm Street', face: 'S', front: -145.9, back: -170, spans: [[-112.1, 112.1]], setback: 5.5, pool: false },
  { id: 'C', street: 'Olive Street', face: 'N', front: -254.1, back: -230, spans: [[-112.1, 112.1]], setback: 5.5, pool: false },
  { id: 'D', street: 'Olive Street', face: 'S', front: -265.9, back: -296, spans: [[-112.1, 112.1]], setback: 5.5, pool: true },
];

export let VILLAS = [];
/** The point a villa row turns about: the middle of its plots. */
export function rowPivot(row) {
  const x0 = Math.min(...row.spans.map((s) => s[0])), x1 = Math.max(...row.spans.map((s) => s[1]));
  return { x: (x0 + x1) / 2, z: (row.front + row.back) / 2 };
}
/** Label, angle and, for a drawn outline, the box around it (homes and the camera use the box). */
function prepBuilding(b) {
  b.label = b.name || `Building ${b.id}`;
  b.a = rad(b.rot);
  // Floor height: the building's own, else its look's (a developer's own 3D model sets its own later).
  const lk = lookFor('apartments', b.look);
  if (!(b.floorH > 0) && lk?.floorH) b.floorH = lk.floorH;
  if (Array.isArray(b.poly) && b.poly.length >= 3) {
    const xs = b.poly.map((p) => p[0]), zs = b.poly.map((p) => p[1]);
    b.x = (Math.min(...xs) + Math.max(...xs)) / 2; b.z = (Math.min(...zs) + Math.max(...zs)) / 2;
    b.w = Math.max(6, Math.max(...xs) - Math.min(...xs)); b.d = Math.max(6, Math.max(...zs) - Math.min(...zs));
    b.a = 0;
  } else b.poly = null;
}
function villaList() {
  const out = [];
  for (const row of VILLA_ROWS) {
    const [, nz] = sideNormal[row.face];
    const inward = -nz;
    let n = 0;
    for (const [x0, x1] of row.spans) {
      const count = row.count && row.spans.length === 1 ? row.count : Math.max(1, Math.round((x1 - x0) / 18.4));
      const lw = (x1 - x0) / count;
      for (let i = 0; i < count; i++) {
        const lx0 = x0 + lw * i, lx1 = lx0 + lw;
        n++;
        const x = (lx0 + lx1) / 2, z = row.front + inward * (row.setback + VILLA_D / 2);
        const a = rad(row.rot), pivot = rowPivot(row);
        const [wx, wz] = rotXZ(x, z, pivot.x, pivot.z, a);
        out.push({
          id: `${row.id}${n}`, row: row.id, street: row.street, face: row.face, pool: row.pool, rowType: row.type || '', look: row.look || '',
          x, z, wx, wz, rot: a, pivot,
          lot: { x0: lx0, x1: lx1, front: row.front, back: row.back }, mirror: n % 2 === 0,
          plot: Math.round(lw * Math.abs(row.back - row.front)),
        });
      }
    }
  }
  return out;
}
VILLAS = villaList();

/** True when the layout was drawn in the compound editor (nothing is taken from the sample). */
export let CUSTOM = false;
/** Editor only: pools (rectangles) and footpaths (lines). */
export let POOLS = [];
export let PATHS = [];
/** The developer's masterplan picture, when they chose it as the ground ({ url, x, z, w, aspect, rot, trees }). */
export let MASTERPLAN = null;
/** The developer's own 3D models by id ({ url, size: { w, d, h }, front, fit }), from the compound. */
export let MODELS = new Map();
export const setModels = (list) => { MODELS = new Map((list || []).filter((m) => m?.url).map((m) => [m.id, m])); };
/** Outside looks (colours, materials, windows, roof), from the compound's layout. */
export let LOOKS = [];
/** The look a building, villa row or the clubhouse uses: its own pick, else the first for its kind. */
export function lookFor(kind, id) {
  return (id && LOOKS.find((l) => l.id === id)) || LOOKS.find((l) => l.for === kind) || null;
}
/** Its loaded image (world.js loads it before painting). */
export let GROUND_PHOTO = null;
export const setGroundPhoto = (img) => { GROUND_PHOTO = img; };

/** Layout keys a compound may send, and the value each replaces. */
const KEYS = {
  wall: 'WALL', ground: 'GROUND', roads: 'ROADS', roundabout: 'ROUNDABOUT', junctions: 'JUNCTIONS',
  buildings: 'BUILDINGS', villaRows: 'VILLA_ROWS', park: 'PARK', clubhouse: 'CLUBHOUSE', poolDeck: 'POOL_DECK',
  pool: 'POOL', kidsPool: 'KIDS_POOL', playground: 'PLAYGROUND', courts: 'COURTS', gate: 'GATE',
};
const setters = {
  WALL: (v) => { WALL = v; }, GROUND: (v) => { GROUND = v; }, ROADS: (v) => { ROADS = v; }, ROUNDABOUT: (v) => { ROUNDABOUT = v; },
  JUNCTIONS: (v) => { JUNCTIONS = v; }, BUILDINGS: (v) => { BUILDINGS = v; }, VILLA_ROWS: (v) => { VILLA_ROWS = v; }, PARK: (v) => { PARK = v; },
  CLUBHOUSE: (v) => { CLUBHOUSE = v; }, POOL_DECK: (v) => { POOL_DECK = v; }, POOL: (v) => { POOL = v; }, KIDS_POOL: (v) => { KIDS_POOL = v; },
  PLAYGROUND: (v) => { PLAYGROUND = v; }, COURTS: (v) => { COURTS = v; }, GATE: (v) => { GATE = v; },
};

/**
 * Use a developer's compound instead of the sample: `layout` from the server (any part
 * may be missing) and `info` = { name, city, tagline }. Call before buildWorld().
 */
export function applySite(layout, info = {}) {
  COMPOUND = { name: info.name || COMPOUND.name, tagline: info.tagline || 'New project', city: info.city || '' };
  LOOKS = Array.isArray(layout?.looks) ? layout.looks.filter((l) => l?.id) : [];
  if (layout?.custom) return applyCustom(layout);
  for (const [k, name] of Object.entries(KEYS)) if (layout && layout[k] != null) setters[name](layout[k]);
  // Road ends are junctions unless the layout lists them.
  if (layout?.roads && !layout.junctions) {
    const ends = [];
    for (const r of ROADS) if (r.pts?.length) ends.push(r.pts[0], r.pts[r.pts.length - 1]);
    JUNCTIONS = ends;
  }
  for (const b of BUILDINGS) prepBuilding(b);
  if (CLUBHOUSE) CLUBHOUSE.a = rad(CLUBHOUSE.rot);
  for (const p of POOLS) p.a = rad(p.rot);
  VILLAS = villaList();
}
for (const b of BUILDINGS) b.label = `Building ${b.id}`;

/** Where two road segments cross, if they do. */
function crossing([a, b], [c, d]) {
  const r = [b[0] - a[0], b[1] - a[1]], q = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * q[1] - r[1] * q[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
}

/** A layout drawn in the editor: only what the developer placed, nothing from the sample. */
function applyCustom(L) {
  CUSTOM = true;
  const w = L.wall || { x0: -150, x1: 150, z0: -150, z1: 150 };
  const gx = Math.min(w.x1 - 20, Math.max(w.x0 + 20, L.gate?.x ?? (w.x0 + w.x1) / 2));
  WALL = { x0: w.x0, x1: w.x1, z0: w.z0, z1: w.z1, gate: [gx - 13, gx + 13], h: 2.6 };
  GATE = { x: gx, z: w.z1, canopy: { w: 26, d: 10, h: 6.4 } };
  GROUND = { x0: w.x0 - 45, x1: w.x1 + 45, z0: w.z0 - 45, z1: w.z1 + 60 };
  ROADS = (L.roads || []).filter((r) => r.pts?.length >= 2).map((r, i) => ({ id: r.id || `r${i}`, pts: r.pts, w: r.w || ROAD_W }));
  PATHS = (L.paths || []).filter((r) => r.pts?.length >= 2);
  POOLS = L.pools || [];
  ROUNDABOUT = L.roundabout ? { r: 11, w: 8, island: 7, ...L.roundabout } : null;
  BUILDINGS = L.buildings || [];
  VILLA_ROWS = L.villaRows || [];
  CLUBHOUSE = L.clubhouse || null;
  PLAYGROUND = L.playground || null;
  COURTS = L.courts || [];
  PARK = null; POOL = null; KIDS_POOL = null; POOL_DECK = null;
  MASTERPLAN = L.masterplan?.url && L.masterplan.ground ? L.masterplan : null;
  // Junctions: road ends, crossings and the roundabout.
  const segs = [];
  for (const r of ROADS) for (let i = 0; i < r.pts.length - 1; i++) segs.push([r.pts[i], r.pts[i + 1]]);
  const js = ROADS.flatMap((r) => [r.pts[0], r.pts[r.pts.length - 1]]);
  for (let i = 0; i < segs.length; i++) for (let k = i + 2; k < segs.length; k++) { const p = crossing(segs[i], segs[k]); if (p) js.push(p); }
  if (ROUNDABOUT) js.push([ROUNDABOUT.x, ROUNDABOUT.z]);
  JUNCTIONS = js;
  for (const b of BUILDINGS) prepBuilding(b);
  if (CLUBHOUSE) CLUBHOUSE.a = rad(CLUBHOUSE.rot);
  for (const p of POOLS) p.a = rad(p.rot);
  VILLAS = villaList();
}

/**
 * Plan point (px across the front, pz from the back garden (0) to the front door (VILLA_D)) to world x/z.
 * The plan's front faces the villa's street.
 */
export function villaToWorld(v, px, pz) {
  const [, nz] = sideNormal[v.face];
  const qx = v.mirror ? VILLA_W - px : px;
  // Looking at the villa from its street, plan x runs left to right.
  const tx = nz < 0 ? -1 : 1;
  return [v.x + tx * (qx - VILLA_W / 2), v.z + nz * (pz - VILLA_D / 2)];
}
/** An axis-aligned world rectangle for a plan rectangle. */
export function villaRect(v, px0, pz0, px1, pz1) {
  const [ax, az] = villaToWorld(v, px0, pz0), [bx, bz] = villaToWorld(v, px1, pz1);
  return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz) };
}
/** Where things go on a villa's lot, in plan coordinates (pz < 0 is the back garden). */
export function villaLot(v) {
  const [, nz] = sideNormal[v.face];
  const frontDepth = Math.abs(v.lot.front - (v.z + nz * VILLA_D / 2));
  const backDepth = Math.abs(v.lot.back - (v.z - nz * VILLA_D / 2));
  const side = (v.lot.x1 - v.lot.x0 - VILLA_W) / 2;
  return {
    frontDepth, backDepth, side,
    drive: { px0: 9.4, px1: 12.8, pz0: VILLA_D, pz1: VILLA_D + frontDepth },
    path: { px0: 5.9, px1: 7.5, pz0: VILLA_D, pz1: VILLA_D + frontDepth },
    terrace: { px0: -0.4, px1: VILLA_W + 0.4, pz0: -3.2, pz1: 0 },
    pool: v.pool ? { px0: 2.0, px1: 11.0, pz0: -8.2, pz1: -4.4 } : null,
  };
}

// The central park and what is in it.
export let PARK = { x0: -43.6, x1: 43.6, z0: -83.1, z1: 29.6 };
export let CLUBHOUSE = { x: 0, z: -72, w: 32, d: 13 };
export let POOL_DECK = { x0: -21, x1: 21, z0: -54, z1: -24 };
export let POOL = { x: 0, z: -40, w: 28, d: 10, r: 2.5 };
export let KIDS_POOL = { x: -14, z: -29.5, r: 3.4 };
export let PLAYGROUND = { x0: -36, x1: -18, z0: -17, z1: -3 };
export let COURTS = [{ x0: 15, x1: 25, z0: -16, z1: 4 }, { x0: 27, x1: 37, z0: -16, z1: 4 }];
export let GATE = { z: 110, canopy: { w: 26, d: 10, h: 6.4 } };


/** Where a building's lobby door is, and the point on the street it walks out to. */
export function entryPoint(b) {
  const [ux, uz] = sideNormal[b.entry || 'S'];
  const a = b.a || 0;
  const [x, z] = rotXZ(b.x + ux * (b.w / 2), b.z + uz * (b.d / 2), b.x, b.z, a);
  const [nx, nz] = rotXZ(ux, uz, 0, 0, a);
  return { x, z, nx, nz };
}
/** Run `draw` with the canvas turned about (cx, cz) by `a` radians. */
export function turned(ctx, cx, cz, a, draw) {
  if (!a) return draw();
  ctx.save(); ctx.translate(cx, cz); ctx.rotate(a); ctx.translate(-cx, -cz); draw(); ctx.restore();
}

/** Straight road segments (for cars, lamps and trees), as {a:[x,z], b:[x,z], w}. */
export function roadSegments() {
  const segs = [];
  for (const r of ROADS) {
    if (r.ring) {
      const { x, z } = r.ring;
      segs.push({ id: r.id + 'N', a: [-x, -z], b: [x, -z], w: r.w, ring: 'N' });
      segs.push({ id: r.id + 'S', a: [-x, z], b: [x, z], w: r.w, ring: 'S' });
      segs.push({ id: r.id + 'W', a: [-x, -z], b: [-x, z], w: r.w, ring: 'W' });
      segs.push({ id: r.id + 'E', a: [x, -z], b: [x, z], w: r.w, ring: 'E' });
    } else {
      for (let i = 0; i < r.pts.length - 1; i++) segs.push({ id: r.id, a: r.pts[i], b: r.pts[i + 1], w: r.w, outside: r.outside, oneWay: r.oneWay, villa: r.villa });
    }
  }
  return segs;
}

export function nearJunction(x, z, dist = 14) {
  return JUNCTIONS.some(([jx, jz]) => Math.hypot(x - jx, z - jz) < dist);
}

/** Paint the compound's ground. `paint` decides what each surface looks like. */
export function drawLayout(ctx, paint) {
  if (CUSTOM) return drawCustomLayout(ctx, paint);
  const P = (kind) => paint(kind);
  const ring = ROADS.find((r) => r.ring)?.ring;

  // Everything starts as desert sand; inside the wall it is lawn.
  ctx.fillStyle = P('sand');
  ctx.fillRect(GROUND.x0, GROUND.z0, GROUND.x1 - GROUND.x0, GROUND.z1 - GROUND.z0);
  ctx.fillStyle = P('grass');
  ctx.fillRect(WALL.x0, WALL.z0, WALL.x1 - WALL.x0, WALL.z1 - WALL.z0);
  drawGolf(ctx, P);
  // A paved strip along the inside of the wall, and outside the gate.
  ctx.strokeStyle = P('gravel');
  ctx.lineWidth = 2.2;
  ctx.strokeRect(WALL.x0 + 1.4, WALL.z0 + 1.4, WALL.x1 - WALL.x0 - 2.8, WALL.z1 - WALL.z0 - 2.8);
  ctx.fillStyle = P('paving');
  ctx.fillRect(-40, 110, 80, 14);

  // Building plazas, lobby paths.
  for (const b of BUILDINGS) {
    ctx.fillStyle = P('paving');
    roundRect(ctx, b.x - b.w / 2 - 3.2, b.z - b.d / 2 - 3.2, b.w + 6.4, b.d + 6.4, 1.5);
    ctx.fill();
    const e = entryPoint(b);
    ctx.lineWidth = 4;
    ctx.strokeStyle = P('paving');
    ctx.beginPath();
    ctx.moveTo(e.x, e.z);
    ctx.lineTo(e.x + e.nx * 30, e.z + e.nz * 30);
    ctx.stroke();
  }

  // Villa lots: driveway, front path, back terrace and pool.
  for (const v of VILLAS) {
    const L = villaLot(v);
    const fill = (r, k) => { const w = villaRect(v, r.px0, r.pz0, r.px1, r.pz1); ctx.fillStyle = P(k); ctx.fillRect(w.x0, w.z0, w.x1 - w.x0, w.z1 - w.z0); };
    fill(L.drive, 'paving'); fill(L.path, 'paving'); fill(L.terrace, 'paving');
    fill({ px0: -0.3, px1: VILLA_W + 0.3, pz0: 0, pz1: VILLA_D + 0.3 }, 'paving');
    if (L.pool) { fill({ px0: L.pool.px0 - 0.9, px1: L.pool.px1 + 0.9, pz0: L.pool.pz0 - 0.9, pz1: 0 }, 'paving'); fill(L.pool, 'poolTile'); }
  }

  // Park: promenade, cross path, deck, courts, playground, curvy paths.
  ctx.strokeStyle = P('paving');
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(0, 22); ctx.lineTo(0, -24); ctx.stroke();
  ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.moveTo(-46, 7); ctx.lineTo(46, 7); ctx.stroke();
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(-40, -60); ctx.bezierCurveTo(-34, -40, -40, -24, -26, -12); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(40, -60); ctx.bezierCurveTo(34, -40, 42, -26, 34, -20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-40, 26); ctx.bezierCurveTo(-30, 12, -14, 18, -4, 12); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(40, 26); ctx.bezierCurveTo(30, 12, 14, 18, 4, 12); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-21, -58); ctx.lineTo(-40, -60); ctx.moveTo(21, -58); ctx.lineTo(40, -60); ctx.stroke();
  ctx.fillStyle = P('paving');
  ctx.fillRect(POOL_DECK.x0, POOL_DECK.z0, POOL_DECK.x1 - POOL_DECK.x0, POOL_DECK.z1 - POOL_DECK.z0);
  ctx.fillRect(CLUBHOUSE.x - CLUBHOUSE.w / 2 - 4, CLUBHOUSE.z - CLUBHOUSE.d / 2 - 3, CLUBHOUSE.w + 8, CLUBHOUSE.d + 8);
  ctx.fillRect(-6, -58, 12, 6);
  ctx.fillStyle = P('rubber');
  ctx.fillRect(PLAYGROUND.x0, PLAYGROUND.z0, PLAYGROUND.x1 - PLAYGROUND.x0, PLAYGROUND.z1 - PLAYGROUND.z0);
  ctx.fillStyle = P('rubber2');
  ctx.beginPath(); ctx.arc(-27, -10, 4, 0, Math.PI * 2); ctx.fill();
  for (const c of COURTS) {
    ctx.fillStyle = P('courtOut');
    ctx.fillRect(c.x0 - 0.6, c.z0 - 0.6, c.x1 - c.x0 + 1.2, c.z1 - c.z0 + 1.2);
    ctx.fillStyle = P('court');
    ctx.fillRect(c.x0, c.z0, c.x1 - c.x0, c.z1 - c.z0);
  }

  // Roads: sidewalk, curb, asphalt.
  const roadPath = (r, extra) => {
    ctx.lineWidth = r.w + extra;
    ctx.beginPath();
    if (r.ring) {
      roundRect(ctx, -r.ring.x, -r.ring.z, r.ring.x * 2, r.ring.z * 2, r.ring.r);
    } else if (r.loop) {
      if (r.id !== 'palm') return;
      const L = VILLA_LOOP;
      roundRect(ctx, L.x0, L.z0, L.x1 - L.x0, L.z1 - L.z0, L.r);
    } else {
      ctx.moveTo(...r.pts[0]);
      for (const p of r.pts.slice(1)) ctx.lineTo(...p);
    }
    ctx.stroke();
  };
  const roundabout = (extra) => {
    ctx.lineWidth = ROUNDABOUT.w + extra;
    ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.r, 0, Math.PI * 2); ctx.stroke();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.strokeStyle = P('paving');
  for (const r of ROADS) if (!r.outside) roadPath(r, SIDEWALK * 2);
  roundabout(SIDEWALK * 2);
  ctx.fillStyle = P('paving'); fillets(ctx, SIDEWALK);
  // Boulevard median is planted; draw both carriageways' sidewalks only on the outer sides.
  ctx.strokeStyle = P('curb');
  for (const r of ROADS) roadPath(r, 0.5);
  roundabout(0.5);
  ctx.fillStyle = P('curb'); fillets(ctx, 0.25);
  ctx.strokeStyle = P('asphalt');
  for (const r of ROADS) roadPath(r, 0);
  roundabout(0);
  ctx.fillStyle = P('asphalt'); fillets(ctx, 0);
  // Median between the boulevard carriageways, and the roundabout island.
  // It breaks where the ring road crosses (z 85.5-94.5) and stops short of the highway
  // (z 191-209), so the traffic never drives over it.
  for (const [z0, z1] of MEDIAN) {
    ctx.fillStyle = P('curb');
    ctx.fillRect(-2.5, z0, 5, z1 - z0);
    ctx.fillStyle = P('grass');
    ctx.fillRect(-2.1, z0 + 0.4, 4.2, z1 - z0 - 0.8);
  }
  ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.island + 0.25, 0, Math.PI * 2);
  ctx.fillStyle = P('curb'); ctx.fill();
  ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.island, 0, Math.PI * 2);
  ctx.fillStyle = P('grass'); ctx.fill();
  // Gate apron.
  ctx.fillStyle = P('asphalt');
  ctx.fillRect(-9.3, 104, 18.6, 12);

  if (paint.markings) paint.markings(ctx);
}

/** The ground of an editor layout: lawn inside the wall, then paving, villa lots, amenities and roads. */
function drawCustomLayout(ctx, paint) {
  const P = (kind) => paint(kind);
  ctx.fillStyle = P('sand');
  ctx.fillRect(GROUND.x0, GROUND.z0, GROUND.x1 - GROUND.x0, GROUND.z1 - GROUND.z0);
  // The developer's own masterplan as the ground: their gardens, paving and roads exactly.
  // Only the colour picture uses it; the hidden map that places trees and lamps is still drawn.
  if (paint.photo && MASTERPLAN && GROUND_PHOTO) {
    const m = MASTERPLAN, h = m.w * m.aspect;
    turned(ctx, m.x, m.z, rad(m.rot), () => ctx.drawImage(GROUND_PHOTO, m.x - m.w / 2, m.z - h / 2, m.w, h));
    return;
  }
  ctx.fillStyle = P('grass');
  ctx.fillRect(WALL.x0, WALL.z0, WALL.x1 - WALL.x0, WALL.z1 - WALL.z0);
  ctx.strokeStyle = P('gravel');
  ctx.lineWidth = 2.2;
  ctx.strokeRect(WALL.x0 + 1.4, WALL.z0 + 1.4, WALL.x1 - WALL.x0 - 2.8, WALL.z1 - WALL.z0 - 2.8);
  const gx = GATE.x;
  // Forecourt outside the gate, and the drive in.
  ctx.fillStyle = P('paving');
  ctx.fillRect(gx - 40, WALL.z1, 80, 14);
  ctx.fillStyle = P('asphalt');
  ctx.fillRect(gx - 9.3, WALL.z1 - 6, 18.6, 30);

  for (const b of BUILDINGS) {
    ctx.fillStyle = P('paving');
    if (b.poly) {
      // A paved strip round a drawn outline.
      ctx.lineJoin = 'round'; ctx.strokeStyle = P('paving'); ctx.lineWidth = 6.4;
      ctx.beginPath(); b.poly.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z))); ctx.closePath(); ctx.stroke(); ctx.fill();
    } else turned(ctx, b.x, b.z, b.a, () => { roundRect(ctx, b.x - b.w / 2 - 3.2, b.z - b.d / 2 - 3.2, b.w + 6.4, b.d + 6.4, 1.5); ctx.fill(); });
  }
  for (const v of VILLAS) {
    const L = villaLot(v);
    const fill = (r, k) => { const w = villaRect(v, r.px0, r.pz0, r.px1, r.pz1); ctx.fillStyle = P(k); ctx.fillRect(w.x0, w.z0, w.x1 - w.x0, w.z1 - w.z0); };
    turned(ctx, v.pivot.x, v.pivot.z, v.rot, () => {
      fill(L.drive, 'paving'); fill(L.path, 'paving'); fill(L.terrace, 'paving');
      fill({ px0: -0.3, px1: VILLA_W + 0.3, pz0: 0, pz1: VILLA_D + 0.3 }, 'paving');
      if (L.pool) { fill({ px0: L.pool.px0 - 0.9, px1: L.pool.px1 + 0.9, pz0: L.pool.pz0 - 0.9, pz1: 0 }, 'paving'); fill(L.pool, 'poolTile'); }
    });
  }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = P('paving');
  for (const p of PATHS) { ctx.lineWidth = p.w || 2.4; ctx.beginPath(); ctx.moveTo(...p.pts[0]); for (const q of p.pts.slice(1)) ctx.lineTo(...q); ctx.stroke(); }
  ctx.fillStyle = P('paving');
  for (const p of POOLS) turned(ctx, p.x, p.z, p.a, () => ctx.fillRect(p.x - p.w / 2 - 4, p.z - p.d / 2 - 4, p.w + 8, p.d + 8));
  if (CLUBHOUSE) turned(ctx, CLUBHOUSE.x, CLUBHOUSE.z, CLUBHOUSE.a, () => ctx.fillRect(CLUBHOUSE.x - CLUBHOUSE.w / 2 - 4, CLUBHOUSE.z - CLUBHOUSE.d / 2 - 3, CLUBHOUSE.w + 8, CLUBHOUSE.d + 8));
  if (PLAYGROUND) {
    ctx.fillStyle = P('rubber');
    ctx.fillRect(PLAYGROUND.x0, PLAYGROUND.z0, PLAYGROUND.x1 - PLAYGROUND.x0, PLAYGROUND.z1 - PLAYGROUND.z0);
  }
  for (const c of COURTS) {
    ctx.fillStyle = P('courtOut');
    ctx.fillRect(c.x0 - 0.6, c.z0 - 0.6, c.x1 - c.x0 + 1.2, c.z1 - c.z0 + 1.2);
    ctx.fillStyle = P('court');
    ctx.fillRect(c.x0, c.z0, c.x1 - c.x0, c.z1 - c.z0);
  }
  // Roads: sidewalk, curb, asphalt.
  ctx.lineCap = 'butt';
  const road = (r, extra) => { ctx.lineWidth = r.w + extra; ctx.beginPath(); ctx.moveTo(...r.pts[0]); for (const q of r.pts.slice(1)) ctx.lineTo(...q); ctx.stroke(); };
  const ring = (extra) => { if (!ROUNDABOUT) return; ctx.lineWidth = ROUNDABOUT.w + extra; ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.r, 0, Math.PI * 2); ctx.stroke(); };
  ctx.strokeStyle = P('paving'); for (const r of ROADS) road(r, SIDEWALK * 2); ring(SIDEWALK * 2);
  ctx.strokeStyle = P('curb'); for (const r of ROADS) road(r, 0.5); ring(0.5);
  ctx.strokeStyle = P('asphalt'); for (const r of ROADS) road(r, 0); ring(0);
  if (ROUNDABOUT) {
    ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.island + 0.25, 0, Math.PI * 2); ctx.fillStyle = P('curb'); ctx.fill();
    ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.island, 0, Math.PI * 2); ctx.fillStyle = P('grass'); ctx.fill();
  }
  if (paint.markings) paint.markings(ctx);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
export { roundRect };

/** The golf green: striped fairways, greens, bunkers, a pond and the cart path. */
function drawGolf(ctx, P) {
  const G = GOLF;
  const oval = (o, grow = 0) => { ctx.beginPath(); ctx.ellipse(o.x, o.z, o.rx + grow, o.rz + grow, o.a || 0, 0, Math.PI * 2); };
  // Lighter, mown rough round each fairway, then the fairway with mowing stripes.
  for (const f of G.fairways) { ctx.fillStyle = P('rough'); oval(f, 4); ctx.fill(); }
  for (const g of G.greens) { ctx.fillStyle = P('rough'); oval(g, 4); ctx.fill(); }
  for (const f of G.fairways) {
    ctx.fillStyle = P('fairway'); oval(f); ctx.fill();
    ctx.save(); oval(f); ctx.clip();
    ctx.fillStyle = P('fairway2');
    for (let x = f.x - f.rx; x < f.x + f.rx; x += 9) ctx.fillRect(x, f.z - f.rz - 2, 4.5, f.rz * 2 + 4);
    ctx.restore();
  }
  for (const t of G.tees) { ctx.fillStyle = P('green'); roundRect(ctx, t.x - 4, t.z - 3, 8, 6, 1.2); ctx.fill(); }
  for (const g of G.greens) {
    ctx.fillStyle = P('fringe'); oval(g, 1.4); ctx.fill();
    ctx.fillStyle = P('green'); oval(g); ctx.fill();
  }
  for (const b of G.bunkers) { ctx.fillStyle = P('bunkerEdge'); oval(b, 0.35); ctx.fill(); ctx.fillStyle = P('bunker'); oval(b); ctx.fill(); }
  ctx.fillStyle = P('bunkerEdge'); oval(G.pond, 0.8); ctx.fill();
  ctx.fillStyle = P('pond'); oval(G.pond); ctx.fill();
  // Cart path behind the Palm Street gardens, with spurs to the tees and between the greens.
  ctx.save();
  ctx.strokeStyle = P('paving'); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.4;
  ctx.beginPath();
  G.path.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
  ctx.moveTo(-102, -175.7); ctx.lineTo(-102, -190);
  ctx.moveTo(102, -175.7); ctx.quadraticCurveTo(108, -192, 102, -202);
  ctx.moveTo(0, -176); ctx.lineTo(0, -193);
  ctx.stroke();
  ctx.restore();
}

/** Road markings, crossings and parking lines, drawn on the colour map only. */
export function drawMarkings(ctx) {
  if (CUSTOM) {
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.strokeStyle = 'rgba(240,236,222,0.85)';
    ctx.lineWidth = 0.15;
    ctx.setLineDash([3, 4]);
    for (const r of ROADS) { if (r.w < 6) continue; ctx.beginPath(); ctx.moveTo(...r.pts[0]); for (const p of r.pts.slice(1)) ctx.lineTo(...p); ctx.stroke(); }
    if (ROUNDABOUT) { ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
    return;
  }
  const ring = ROADS.find((r) => r.ring)?.ring;
  ctx.save();
  ctx.lineCap = 'butt';
  // Centre dashes.
  ctx.strokeStyle = 'rgba(240,236,222,0.85)';
  ctx.lineWidth = 0.15;
  ctx.setLineDash([3, 4]);
  if (ring) {
    ctx.beginPath();
    roundRect(ctx, -ring.x, -ring.z, ring.x * 2, ring.z * 2, ring.r);
    ctx.stroke();
  }
  ctx.beginPath();
  roundRect(ctx, VILLA_LOOP.x0, VILLA_LOOP.z0, VILLA_LOOP.x1 - VILLA_LOOP.x0, VILLA_LOOP.z1 - VILLA_LOOP.z0, VILLA_LOOP.r);
  ctx.stroke();
  for (const r of ROADS) {
    if (r.ring || r.oneWay || r.loop) continue;
    ctx.beginPath(); ctx.moveTo(...r.pts[0]); for (const p of r.pts.slice(1)) ctx.lineTo(...p); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(ROUNDABOUT.x, ROUNDABOUT.z, ROUNDABOUT.r, 0, Math.PI * 2); ctx.stroke();
  // Boulevard lane lines.
  ctx.beginPath(); ctx.moveTo(-5.75, 207); ctx.lineTo(-5.75, 50); ctx.moveTo(5.75, 207); ctx.lineTo(5.75, 50); ctx.stroke();
  // Highway: double yellow and lane dashes.
  ctx.beginPath(); ctx.moveTo(-170, 195.5); ctx.lineTo(170, 195.5); ctx.moveTo(-170, 204.5); ctx.lineTo(170, 204.5); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(226,182,72,0.9)';
  ctx.beginPath(); ctx.moveTo(-170, 199.85); ctx.lineTo(170, 199.85); ctx.moveTo(-170, 200.15); ctx.lineTo(170, 200.15); ctx.stroke();
  // Edge lines on the highway.
  ctx.strokeStyle = 'rgba(240,236,222,0.8)';
  ctx.beginPath(); ctx.moveTo(-170, 191.6); ctx.lineTo(170, 191.6); ctx.moveTo(-170, 208.4); ctx.lineTo(170, 208.4); ctx.stroke();

  // Zebra crossings near junctions.
  ctx.fillStyle = 'rgba(244,241,232,0.9)';
  const zebra = (x, z, horizontal, width) => {
    for (let i = -width / 2 + 0.3; i < width / 2 - 0.3; i += 1) {
      if (horizontal) ctx.fillRect(x - 1.5, z + i, 3, 0.5); else ctx.fillRect(x + i, z - 1.5, 0.5, 3);
    }
  };
  for (const s of [-1, 1]) {
    zebra(s * 50, -90 + 8, false, 8); zebra(s * 50, 90 - 8, false, 8);
    zebra(s * 50, -8, false, 8); zebra(s * 50, 8, false, 8);
    zebra(s * 50, 36 + 8, false, 8); zebra(s * 50, 36 - 8, false, 8);
    zebra(s * 58, 0, true, 8); zebra(s * 112, 0, true, 9);
    zebra(s * 5.75, 98, false, 7);
  }
  zebra(0, 7, true, 0.01);
  // Gate stop lines.
  ctx.fillRect(-9.2, 113.5, 7, 0.4); ctx.fillRect(2.2, 106, 7, 0.4);
  ctx.restore();
}

/** Points along a segment every `step` metres, with the unit direction. */
export function along(seg, step, offset = 0) {
  const [ax, az] = seg.a, [bx, bz] = seg.b;
  const len = Math.hypot(bx - ax, bz - az);
  const dx = (bx - ax) / len, dz = (bz - az) / len;
  const out = [];
  for (let t = offset; t <= len; t += step) out.push({ x: ax + dx * t, z: az + dz * t, dx, dz });
  return out;
}
