/* Livinai Compound Explorer: floor plans for the sample compound's home types (sample data).
 * Type A is the sample home with a 3D tour, so its plan comes from the tour. The other types are
 * drawn here in the same shape planSVG reads: rooms (metres), doors and windows, and furniture.
 * Each plan's rooms add up to the type's size; balconies and roof terraces are extra. */

const PI = Math.PI;
const BACK = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };
const yawOf = ([dx, dz]) => Math.atan2(dx, dz);

/** A plan in the making. sx stretches it across (for the larger versions of a layout). */
function maker(sx = 1) {
  const names = [], polys = [], rects = [], openings = [], furniture = [];
  const X = (x) => Math.round(x * sx * 1000) / 1000;
  const room = (name, ...pts) => {
    const p = pts.length === 4 && typeof pts[0] === 'number'
      ? [[X(pts[0]), pts[1]], [X(pts[2]), pts[1]], [X(pts[2]), pts[3]], [X(pts[0]), pts[3]]]
      : pts.map(([x, z]) => [X(x), z]);
    names.push(name); polys.push([...p, p[0]]);
    rects.push(pts.length === 4 && typeof pts[0] === 'number' ? { x0: X(pts[0]), z0: pts[1], x1: X(pts[2]), z1: pts[3] } : null);
    return names.length - 1;
  };
  /** An outdoor room given in real metres (not stretched): a balcony or roof terrace. */
  const outdoor = (name, x0, z0, x1, z1) => {
    names.push(name); polys.push([[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]]);
    rects.push({ x0, z0, x1, z1 });
    return names.length - 1;
  };
  /** Door, window, slide or opening on a wall: along x (z fixed) or along z (x fixed). */
  const hole = (type, rooms, wall) => {
    const pts = 'z' in wall ? [[X(wall.a), wall.z], [X(wall.b), wall.z]] : [[X(wall.x), wall.a], [X(wall.x), wall.b]];
    const o = { type, points: pts, roomIndices: rooms };
    if (wall.entrance) o.entrance = true;
    openings.push(o);
  };
  /** The main rectangle of an L-shaped room, for placing furniture against its walls. */
  const main = (i, x0, z0, x1, z1) => { rects[i] = { x0: X(x0), z0, x1: X(x1), z1 }; };
  const piece = (label, cx, cz, w, d, yaw) => furniture.push({ label, pivot: [cx, 0, cz], width: w, depth: d, yaw });
  /** A piece with its back to one wall of room i. t: where along that wall (0 to 1). inset: gap from the wall. */
  const wall = (i, side, t, label, w, d, inset = 0.04) => {
    const r = rects[i], [bx, bz] = BACK[side];
    let cx, cz;
    if (side === 'N' || side === 'S') { cx = r.x0 + t * (r.x1 - r.x0); cz = side === 'N' ? r.z0 + d / 2 + inset : r.z1 - d / 2 - inset; }
    else { cz = r.z0 + t * (r.z1 - r.z0); cx = side === 'W' ? r.x0 + d / 2 + inset : r.x1 - d / 2 - inset; }
    piece(label, cx, cz, w, d, yawOf([bx, bz]));
    return { cx, cz, n: [-bx, -bz], a: [-bz, bx] };
  };

  /* Furniture sets. */
  const living = (i, side, t = 0.5, inset = 0.04) => {
    const s = wall(i, side, t, 'L-shaped sofa', 2.65, 1.59, inset);
    const at = (k, m = 0) => [s.cx + s.n[0] * k + s.a[0] * m, s.cz + s.n[1] * k + s.a[1] * m];
    const yaw = yawOf([-s.n[0], -s.n[1]]);
    piece('Rug', ...at(1.5), 2.6, 1.9, yaw);
    piece('Coffee table', ...at(1.6), 0.72, 0.72, yaw);
    const [ax, az] = at(2.05, -1.55);
    piece('Armchair', ax, az, 0.9, 0.86, yawOf([-s.a[0], -s.a[1]]));
    const opp = { N: 'S', S: 'N', W: 'E', E: 'W' }[side];
    if (inset < 0.5) wall(i, opp, t, 'TV unit', 1.8, 0.42);
    return s;
  };
  const dining = (i, seats = 6, sideboard = null) => {
    const r = rects[i], cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const along = r.x1 - r.x0 >= r.z1 - r.z0;
    const w = seats >= 6 ? 1.8 : 1.4, d = 0.92;
    piece('Dining table', cx, cz, w, d, along ? 0 : PI / 2);
    const offs = seats >= 6 ? [-0.6, 0, 0.6] : [-0.35, 0.35];
    for (const o of offs) for (const s of [-1, 1]) {
      if (along) piece('Dining chair', cx + o, cz + s * (d / 2 + 0.22), 0.47, 0.54, s > 0 ? 0 : PI);
      else piece('Dining chair', cx + s * (d / 2 + 0.22), cz + o, 0.47, 0.54, s > 0 ? PI / 2 : -PI / 2);
    }
    if (sideboard) wall(i, sideboard, 0.5, 'Sideboard', 1.6, 0.45);
  };
  const bed = (i, side, t, w, wardrobe = null) => {
    const s = wall(i, side, t, 'Bed', w, 2.05);
    for (const k of [-1, 1]) {
      const m = k * (w / 2 + 0.3);
      piece('Nightstand', s.cx + s.a[0] * m + s.n[0] * (0.2 - 1.025), s.cz + s.a[1] * m + s.n[1] * (0.2 - 1.025), 0.5, 0.4, yawOf([-s.n[0], -s.n[1]]));
    }
    if (wardrobe) wall(i, wardrobe[0], wardrobe[1], 'Wardrobe', wardrobe[2] || 2, 0.6);
  };
  const run = (i, side, t, len) => wall(i, side, t, 'Kitchen cabinet run', len, 0.62);
  const bath = (i, parts) => {
    for (const [what, side, t] of parts) {
      if (what === 'vanity') wall(i, side, t, 'Vanity', 0.8, 0.48);
      if (what === 'basin') wall(i, side, t, 'Vanity', 0.5, 0.4);
      if (what === 'toilet') wall(i, side, t, 'Toilet', 0.38, 0.6);
      if (what === 'shower') wall(i, side, t, 'Shower', 0.9, 0.9);
      if (what === 'tub') wall(i, side, t, 'Bathtub', 1.7, 0.75);
    }
  };
  /** Chairs and a small table on a balcony, or a lounge, dining and sun beds on a roof terrace. */
  const outside = (i, big) => {
    const r = rects[i], dz = r.z1 - r.z0, mz = (r.z0 + r.z1) / 2;
    if (!big) {
      piece('Round table', r.x0 + 1.4, mz, 0.6, 0.6, 0);
      piece('Armchair', r.x0 + 0.65, mz, 0.62, 0.62, -PI / 2);
      piece('Armchair', r.x0 + 2.15, mz, 0.62, 0.62, PI / 2);
      return;
    }
    const z = r.z0 + 0.15;
    piece('Sofa', r.x0 + 2.2, z + 0.45, 2.2, 0.85, PI);
    piece('Coffee table', r.x0 + 2.2, z + 1.55, 1.1, 0.6, PI);
    piece('Pergola', r.x1 - 3.0, mz, 3.4, Math.min(3.4, dz - 0.4), 0);
    piece('Dining table', r.x1 - 3.0, mz, 1.6, 0.9, 0);
    for (const o of [-0.4, 0.4]) for (const s of [-1, 1]) piece('Dining chair', r.x1 - 3.0 + o, mz + s * 0.68, 0.47, 0.5, s > 0 ? 0 : PI);
    if (r.x1 - r.x0 > 15) for (const k of [0, 1]) piece('Sun lounger', r.x0 + 6.2 + k * 1.0, r.z0 + 1.15, 0.7, 1.9, PI);
  };
  const done = () => ({ roomNames: names, scene: { roomPolygons: polys, openings, furniture } });
  return { room, outdoor, main, hole, piece, wall, living, dining, bed, run, bath, outside, done, X };
}

/** Two bedrooms, two bathrooms (124 m²; wider for the tower and penthouse versions). */
function twoBed({ sx = 1, out = 'Balcony', outArea = 12, roof = false }) {
  const P = maker(sx), { room, hole } = P;
  const L = room('Living room', 0, 0, 7.0, 5.0);
  const D = room('Dining room', 0, 5.0, 4.4, 9.1);
  const K = room('Kitchen', 4.4, 5.0, 7.0, 9.1);
  const H = room('Hallway', 7.0, 0, 8.4, 9.1);
  const M = room('Master bedroom', 8.4, 0, 13.6, 4.0);
  const B = room('Bathroom', 8.4, 4.0, 10.6, 6.0);
  const E = room('En-suite', 10.6, 4.0, 13.6, 6.0);
  const B2 = room('Bedroom 2', 8.4, 6.0, 13.6, 9.1);
  const W = P.X(roof ? 13.6 : 7.0), depth = Math.round((outArea / W) * 100) / 100;
  const O = P.outdoor(out, 0, -depth, W, 0);
  hole('door', [H], { z: 9.1, a: 7.25, b: 8.15, entrance: true });
  hole('opening', [L, H], { x: 7.0, a: 1.0, b: 2.8 });
  hole('opening', [L, D], { z: 5.0, a: 0.4, b: 4.0 });
  hole('door', [K, H], { x: 7.0, a: 5.4, b: 6.3 });
  hole('door', [K, D], { x: 4.4, a: 7.7, b: 8.55 });
  hole('door', [M, H], { x: 8.4, a: 1.2, b: 2.1 });
  hole('door', [B, H], { x: 8.4, a: 4.6, b: 5.4 });
  hole('door', [E, M], { z: 4.0, a: 11.6, b: 12.4 });
  hole('door', [B2, H], { x: 8.4, a: 6.6, b: 7.5 });
  hole('slide', [L, O], { z: 0, a: 1.2, b: 4.8 });
  hole(roof ? 'slide' : 'window', [M, ...(roof ? [O] : [])], { z: 0, a: 9.6, b: 12.4 });
  hole('window', [D], { z: 9.1, a: 0.8, b: 3.6 });
  hole('window', [K], { z: 9.1, a: 5.0, b: 6.4 });
  hole('window', [B2], { z: 9.1, a: 9.6, b: 12.4 });
  hole('window', [E], { x: 13.6, a: 4.5, b: 5.5 });
  P.living(L, 'E', 0.5, 1.15);
  P.wall(L, 'W', 0.5, 'TV unit', 1.8, 0.42);
  P.dining(D, 6, 'W');
  P.run(K, 'S', 0.5, 2.4 * sx);
  P.run(K, 'W', 0.38, 2.2);
  P.wall(K, 'E', 0.55, 'Fridge', 0.72, 0.7);
  P.wall(H, 'W', 0.86, 'Entry drawer storage', 0.78, 0.3);
  P.bed(M, 'E', 0.5, 1.6, ['S', 0.25, 2.0]);
  P.bath(B, [['vanity', 'N', 0.4], ['toilet', 'E', 0.35], ['shower', 'S', 0.72]]);
  P.bath(E, [['tub', 'S', 0.5], ['vanity', 'E', 0.35], ['toilet', 'W', 0.4]]);
  P.bed(B2, 'E', 0.5, 1.4, ['N', 0.4, 1.8]);
  P.outside(O, roof);
  return P.done();
}

/** Three bedrooms, three bathrooms with a guest WC (168 m²; wider for the tower and penthouse versions).
 *  wing: the 4-bedroom penthouse's guest suite, family room and maid's room on the far side of the reception. */
function threeBed({ sx = 1, out = 'Balcony', outArea = 16, roof = false, wing = 0 }) {
  const P = maker(sx), { room, hole } = P;
  const L = room('Living room', 0, 0, 7.6, 5.2);
  const D = room('Dining room', 0, 5.2, 4.6, 10);
  const LA = room('Laundry', 4.6, 5.2, 6.0, 6.6);
  const WC = room('Guest WC', 6.0, 5.2, 7.6, 6.6);
  const K = room('Kitchen', 4.6, 6.6, 7.6, 10);
  const H = room('Hallway', [7.6, 0], [9.0, 0], [9.0, 4.4], [13.6, 4.4], [13.6, 5.6], [9.0, 5.6], [9.0, 10], [7.6, 10]);
  const B2 = room('Bedroom 2', 9.0, 0, 12.6, 4.4);
  const M = room('Master bedroom', [12.6, 0], [16.8, 0], [16.8, 5.6], [13.6, 5.6], [13.6, 4.4], [12.6, 4.4]);
  const B = room('Bathroom', 9.0, 5.6, 11.2, 8.0);
  const B3 = room('Bedroom 3', [11.2, 5.6], [14.4, 5.6], [14.4, 10], [9.0, 10], [9.0, 8.0], [11.2, 8.0]);
  const E = room('En-suite', 14.4, 5.6, 16.8, 10);
  P.main(M, 12.6, 0, 16.8, 4.4);
  P.main(B3, 11.2, 5.6, 14.4, 10);
  let G = null, GE = null, F = null, MD = null;
  if (wing) {
    const w = -wing / sx;
    G = room('Bedroom 4', w, 0, 0, 4.8);
    GE = room('En-suite 4', w, 4.8, w + wing / sx * 0.49, 7.4);
    F = room('Family room', w + wing / sx * 0.49, 4.8, 0, 10);
    MD = room("Maid's room", w, 7.4, w + wing / sx * 0.49, 10);
  }
  const x0 = wing ? -wing : 0, W = P.X(roof ? 16.8 : 7.6) - (roof ? x0 : 0), depth = Math.round((outArea / W) * 100) / 100;
  const O = P.outdoor(out, roof ? x0 : 0, -depth, P.X(roof ? 16.8 : 7.6), 0);
  hole('door', [H], { z: 10, a: 7.85, b: 8.75, entrance: true });
  hole('opening', [L, H], { x: 7.6, a: 1.2, b: 3.4 });
  hole('opening', [L, D], { z: 5.2, a: 0.4, b: 4.2 });
  hole('door', [WC, H], { x: 7.6, a: 5.5, b: 6.25 });
  hole('door', [LA, K], { z: 6.6, a: 4.8, b: 5.55 });
  hole('door', [K, H], { x: 7.6, a: 7.2, b: 8.1 });
  hole('door', [B2, H], { z: 4.4, a: 9.4, b: 10.3 });
  hole('door', [M, H], { z: 4.4, a: 12.7, b: 13.5 });
  hole('door', [B, H], { x: 9.0, a: 6.4, b: 7.2 });
  hole('door', [B3, H], { z: 5.6, a: 12.3, b: 13.2 });
  hole('door', [E, M], { z: 5.6, a: 15.0, b: 15.8 });
  hole('slide', [L, O], { z: 0, a: 1.0, b: 5.0 });
  hole(roof ? 'slide' : 'window', [B2, ...(roof ? [O] : [])], { z: 0, a: 9.8, b: 11.8 });
  hole(roof ? 'slide' : 'window', [M, ...(roof ? [O] : [])], { z: 0, a: 13.6, b: 15.8 });
  hole('window', [D], { z: 10, a: 0.8, b: 3.8 });
  hole('window', [K], { z: 10, a: 5.2, b: 7.0 });
  hole('window', [B3], { z: 10, a: 10.0, b: 13.0 });
  hole('window', [E], { x: 16.8, a: 7.4, b: 8.8 });
  P.living(L, 'E', 0.5, 1.3);
  P.wall(L, 'W', 0.5, 'TV unit', 1.8, 0.42);
  P.dining(D, 6, 'W');
  P.run(K, 'S', 0.5, 2.8 * sx);
  P.run(K, 'W', 0.5, 2.0);
  P.wall(K, 'N', 0.47, 'Fridge', 0.72, 0.7);
  P.wall(LA, 'W', 0.5, 'Washer', 0.6, 0.6);
  P.bath(WC, [['toilet', 'N', 0.3], ['basin', 'W', 0.72]]);
  P.piece('Entry drawer storage', P.X(9.0) - 0.19, 8.3, 0.78, 0.3, PI / 2);
  P.bed(B2, 'E', 0.45, 1.4, ['W', 0.32, 2.0]);
  P.bed(M, 'E', 0.39, 1.8, ['W', 0.32, 2.2]);
  P.bath(B, [['vanity', 'N', 0.55], ['toilet', 'E', 0.35], ['shower', 'S', 0.7]]);
  P.bed(B3, 'S', 0.6, 1.4, ['E', 0.45, 2.2]);
  P.piece('Desk', P.X(9.0) + 0.34, 9.0, 1.2, 0.6, -PI / 2);
  P.bath(E, [['tub', 'S', 0.5], ['shower', 'W', 0.45], ['vanity', 'E', 0.35], ['toilet', 'W', 0.78]]);
  if (wing) {
    const w = -wing;
    hole('opening', [F, D], { x: 0, a: 6.0, b: 9.2 });
    hole('door', [G, F], { z: 4.8, a: (w * 0.2) / sx, b: (w * 0.2 + 0.9) / sx });
    hole('door', [GE, G], { z: 4.8, a: (w + 0.4) / sx, b: (w + 1.2) / sx });
    hole('door', [F, MD], { x: (w + wing * 0.49) / sx, a: 8.4, b: 9.2 });
    hole('slide', [G, O], { z: 0, a: (w + 1.0) / sx, b: (w + 4.0) / sx });
    hole('window', [MD], { x: w / sx, a: 8.2, b: 9.4 });
    hole('window', [F], { z: 10, a: (w * 0.4) / sx, b: (w * 0.1) / sx });
    P.bed(G, 'W', 0.45, 1.6, ['E', 0.4, 2.0]);
    P.bath(GE, [['shower', 'W', 0.5], ['vanity', 'E', 0.4], ['toilet', 'S', 0.7]]);
    P.wall(F, 'W', 0.32, 'Sofa', 2.0, 0.9);
    P.bed(MD, 'W', 0.5, 0.9);
  }
  P.outside(O, roof);
  return P.done();
}

const PLANS = {
  B: (o) => twoBed({ ...o }),
  T2: (o) => twoBed({ ...o, sx: 132 / 124, outArea: o.outArea ?? 14 }),
  P2: (o) => twoBed({ ...o, sx: 142 / 124, roof: true }),
  C: (o) => threeBed({ ...o }),
  T3: (o) => threeBed({ ...o, sx: 178 / 168, outArea: o.outArea ?? 18 }),
  P3: (o) => threeBed({ ...o, sx: 186 / 168, roof: true }),
  P4: (o) => threeBed({ ...o, sx: 1.15, roof: true, wing: 5.48 }),
};

/** The plan of a sample home, or null for Type A (its plan comes from the 3D tour). */
export function samplePlan(u) {
  const make = PLANS[u.typeId];
  if (!make) return null;
  const m = String(u.extra || '').match(/(\d+)\s*m²/), area = m ? Number(m[1]) : undefined;
  const roof = /^P/.test(u.typeId);
  const out = roof ? 'Roof terrace' : u.floor === 0 ? 'Garden terrace' : 'Balcony';
  // A ground floor home's garden is bigger than its terrace: draw the terrace by the living room.
  return make({ out, outArea: roof ? area : u.floor === 0 ? undefined : area });
}

/** Each type's 3D walkthrough in /3d/demo/ (built by tools/compound-tours/build.mjs in the app repo). */
export const TOURS = { A: 'apartment', B: 'type-b', C: 'type-c', T2: 'type-t2', T3: 'type-t3', P2: 'penthouse-2', P3: 'penthouse-3', P4: 'penthouse-4' };
