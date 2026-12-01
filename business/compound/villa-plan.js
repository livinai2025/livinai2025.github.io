/* Livinai Compound Explorer: the sample villa, floor by floor (metres).
 *
 * Plan space: x runs 0..13 across the front, z runs from the back garden (0) to the
 * front door (11). Furniture follows the 3D tours: a piece's back is its +z side and `yaw` turns it
 * (rotation about y), so yaw 0 puts the back against a wall at larger z. Every floor shares the same stair core (x 8..10.2, z 6.4..11), so
 * the stairs line up from the ground floor to the roof.
 */

const R = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const F = (label, x, z, width, depth, yaw = 0) => ({ label, pivot: [x, 0, z], width, depth, yaw });
const PI = Math.PI;

/** The two flights of every storey: up from z 6.9 to 10 (x 8..9.1), landing, back from 10 to 6.9 (x 9.1..10.2). */
export const STAIR = { x0: 8, x1: 10.2, mid: 9.1, zFoot: 6.9, zLanding: 10, z1: 11, risers: 9 };

export const VILLA_FLOORS = [
  {
    name: 'Ground floor', short: 'Ground',
    rooms: [
      { name: 'Living room', poly: R(0, 0, 7.6, 6.4) },
      { name: 'Dining room', poly: R(7.6, 0, 13, 6.4) },
      { name: 'Kitchen', poly: R(10.2, 6.4, 13, 11) },
      { name: 'Entrance hall', poly: [[3.6, 6.4], [8, 6.4], [8, 11], [5.4, 11], [5.4, 8.8], [3.6, 8.8]] },
      { name: 'Guest room', poly: R(0, 6.4, 3.6, 11) },
      { name: 'Guest WC', poly: R(3.6, 8.8, 5.4, 11) },
      { name: 'Stairs', poly: R(8, 6.4, 10.2, 11) },
    ],
    openings: [
      { type: 'door', points: [[6.1, 11], [7.3, 11]], roomIndices: [3], entrance: true },
      { type: 'opening', points: [[4.4, 6.4], [6.8, 6.4]], roomIndices: [3, 0] },
      { type: 'door', points: [[3.6, 7.0], [3.6, 7.9]], roomIndices: [4, 3] },
      { type: 'door', points: [[4.1, 8.8], [4.9, 8.8]], roomIndices: [5, 3] },
      { type: 'opening', points: [[8, 6.7], [8, 7.9]], roomIndices: [6, 3] },
      { type: 'opening', points: [[7.6, 0.5], [7.6, 5.9]], roomIndices: [0, 1] },
      { type: 'opening', points: [[10.7, 6.4], [12.6, 6.4]], roomIndices: [2, 1] },
      { type: 'slide', points: [[0.8, 0], [6.8, 0]], roomIndices: [0], tall: true },
      { type: 'slide', points: [[8.4, 0], [12.2, 0]], roomIndices: [1], tall: true },
      { type: 'window', points: [[0, 1.4], [0, 5.0]] },
      { type: 'window', points: [[13, 1.4], [13, 5.0]] },
      { type: 'window', points: [[0.8, 11], [2.8, 11]] },
      { type: 'window', points: [[0, 7.4], [0, 10.2]] },
      { type: 'window', points: [[10.8, 11], [12.4, 11]] },
      { type: 'window', points: [[13, 7.4], [13, 10.2]] },
      { type: 'window', points: [[4.0, 11], [4.8, 11]], small: true },
    ],
    furniture: [
      F('Rug', 3.8, 3.0, 3.0, 2.2),
      F('L-shaped sofa', 3.8, 4.6, 2.65, 1.59),
      F('Coffee table', 3.8, 2.7, 0.72, 0.72),
      F('Armchair', 1.3, 2.7, 0.98, 0.9, -PI / 2),
      F('Armchair', 6.3, 2.7, 0.98, 0.9, PI / 2),
      F('Sideboard', 2.0, 6.15, 1.8, 0.48),
      F('Dining table', 10.3, 3.1, 2.0, 0.95),
      F('Dining chair', 9.6, 2.3, 0.47, 0.54, PI), F('Dining chair', 10.3, 2.3, 0.47, 0.54, PI), F('Dining chair', 11.0, 2.3, 0.47, 0.54, PI),
      F('Dining chair', 9.6, 3.9, 0.47, 0.54), F('Dining chair', 10.3, 3.9, 0.47, 0.54), F('Dining chair', 11.0, 3.9, 0.47, 0.54),
      F('Sideboard', 9.1, 6.16, 1.6, 0.45),
      F('Kitchen run', 12.69, 8.95, 4.0, 0.62, PI / 2),
      F('Kitchen counter', 11.25, 10.68, 1.66, 0.64),
      F('Fridge', 10.56, 7.2, 0.72, 0.7, -PI / 2),
      F('Double bed', 1.03, 8.9, 1.4, 1.95, -PI / 2),
      F('Nightstand', 0.22, 7.85, 0.5, 0.4, -PI / 2), F('Nightstand', 0.22, 9.95, 0.5, 0.4, -PI / 2),
      F('Wardrobe', 2.5, 6.7, 2.0, 0.56, PI),
      F('Toilet', 4.5, 10.69, 0.38, 0.58),
      F('Vanity', 5.14, 9.6, 0.9, 0.48, PI / 2),
      F('Console', 7.83, 9.6, 0.78, 0.3, PI / 2),
    ],
    stairs: { up: true },
  },
  {
    name: 'First floor', short: 'First',
    rooms: [
      { name: 'Main bedroom', poly: R(0, 0, 5.6, 5.6) },
      { name: 'Bedroom 2', poly: R(5.6, 0, 9.4, 5.6) },
      { name: 'Bedroom 3', poly: R(9.4, 0, 13, 5.6) },
      { name: 'En-suite', poly: R(0, 5.6, 3.2, 8.6) },
      { name: 'Dressing room', poly: R(0, 8.6, 3.2, 11) },
      { name: 'Bathroom', poly: R(3.2, 8.4, 5.6, 11) },
      { name: 'Landing', poly: [[3.2, 5.6], [10.2, 5.6], [10.2, 6.6], [8, 6.6], [8, 11], [5.6, 11], [5.6, 8.4], [3.2, 8.4]] },
      { name: 'Stairs', poly: R(8, 6.6, 10.2, 11) },
      { name: 'Study', poly: R(10.2, 5.6, 13, 11) },
      { name: 'Balcony', poly: R(0, -1.6, 5.6, 0) },
    ],
    openings: [
      { type: 'door', points: [[4.4, 5.6], [5.2, 5.6]], roomIndices: [0, 6] },
      { type: 'door', points: [[0.2, 5.6], [1.0, 5.6]], roomIndices: [3, 0] },
      { type: 'door', points: [[2.2, 8.6], [3.0, 8.6]], roomIndices: [4, 3] },
      { type: 'door', points: [[6.0, 5.6], [6.8, 5.6]], roomIndices: [1, 6] },
      { type: 'door', points: [[9.45, 5.6], [10.15, 5.6]], roomIndices: [2, 6] },
      { type: 'door', points: [[3.9, 8.4], [4.7, 8.4]], roomIndices: [5, 6] },
      { type: 'door', points: [[10.2, 5.7], [10.2, 6.5]], roomIndices: [8, 6] },
      { type: 'opening', points: [[8.05, 6.6], [10.15, 6.6]], roomIndices: [7, 6] },
      { type: 'slide', points: [[2.6, 0], [4.8, 0]], roomIndices: [9, 0], tall: true },
      { type: 'window', points: [[0.6, 0], [2.2, 0]] },
      { type: 'window', points: [[0, 1.2], [0, 4.4]] },
      { type: 'window', points: [[6.4, 0], [8.6, 0]] },
      { type: 'window', points: [[10.0, 0], [12.4, 0]] },
      { type: 'window', points: [[13, 1.2], [13, 4.4]] },
      { type: 'window', points: [[0, 6.4], [0, 7.8]], small: true },
      { type: 'window', points: [[0.8, 11], [2.4, 11]] },
      { type: 'window', points: [[4.0, 11], [4.9, 11]], small: true },
      { type: 'window', points: [[6.2, 11], [7.4, 11]] },
      { type: 'window', points: [[10.8, 11], [12.4, 11]] },
      { type: 'window', points: [[13, 6.4], [13, 10.2]] },
    ],
    furniture: [
      F('Rug', 2.75, 3.1, 2.4, 2.0),
      F('King bed', 2.75, 4.58, 1.8, 2.0),
      F('Nightstand', 1.55, 5.37, 0.5, 0.4), F('Nightstand', 3.95, 5.37, 0.5, 0.4),
      F('Armchair', 4.8, 1.2, 0.98, 0.9, PI / 2),
      F('Double bed', 6.6, 2.8, 1.4, 1.95, -PI / 2),
      F('Nightstand', 5.82, 1.6, 0.5, 0.4, -PI / 2),
      F('Wardrobe', 9.12, 3.0, 2.0, 0.56, PI / 2),
      F('Double bed', 11.6, 4.6, 1.4, 1.95),
      F('Nightstand', 12.6, 5.38, 0.5, 0.4), F('Nightstand', 10.6, 5.38, 0.5, 0.4),
      F('Desk', 10.8, 0.33, 1.2, 0.6, PI),
      F('Desk chair', 10.8, 0.95, 0.47, 0.54),
      F('Bathtub', 0.4, 7.6, 1.7, 0.72, PI / 2),
      F('Vanity', 2.95, 6.3, 0.9, 0.48, PI / 2),
      F('Toilet', 1.6, 8.3, 0.38, 0.58),
      F('Wardrobe', 1.5, 10.7, 2.6, 0.56),
      F('Wardrobe', 0.3, 9.6, 1.4, 0.56, -PI / 2),
      F('Shower', 5.1, 10.5, 0.92, 0.92),
      F('Toilet', 3.6, 10.69, 0.38, 0.58),
      F('Vanity', 3.45, 9.55, 0.9, 0.48, -PI / 2),
      F('Desk', 11.6, 10.65, 1.4, 0.65),
      F('Desk chair', 11.6, 10.0, 0.47, 0.54, PI),
      F('Day bed', 12.5, 7.6, 0.9, 1.95, PI),
      F('Rug', 6.6, 7.2, 1.8, 1.2),
      F('Outdoor chair', 1.2, -0.9, 0.47, 0.54), F('Outdoor chair', 2.4, -0.9, 0.47, 0.54),
      F('Side table', 1.8, -0.9, 0.42, 0.42),
    ],
    stairs: { up: true, down: true },
  },
  {
    name: 'Roof floor', short: 'Roof',
    rooms: [
      { name: 'Roof lounge', poly: [[3.2, 5.6], [10.2, 5.6], [10.2, 6.6], [8, 6.6], [8, 11], [3.2, 11]] },
      { name: 'Stairs', poly: R(8, 6.6, 10.2, 11) },
      { name: 'Laundry', poly: R(10.2, 5.6, 13, 8) },
      { name: 'Bathroom', poly: R(10.2, 8, 13, 11) },
      { name: 'Roof terrace', poly: [[0, 0], [13, 0], [13, 5.6], [3.2, 5.6], [3.2, 11], [0, 11]] },
    ],
    openings: [
      { type: 'slide', points: [[4.0, 5.6], [7.2, 5.6]], roomIndices: [4, 0], tall: true },
      { type: 'door', points: [[10.2, 5.7], [10.2, 6.5]], roomIndices: [2, 0] },
      { type: 'door', points: [[11.2, 5.6], [12.0, 5.6]], roomIndices: [2, 4] },
      { type: 'door', points: [[10.8, 8], [11.6, 8]], roomIndices: [3, 2] },
      { type: 'opening', points: [[8.05, 6.6], [10.15, 6.6]], roomIndices: [1, 0] },
      { type: 'window', points: [[3.2, 7.0], [3.2, 10.0]] },
      { type: 'window', points: [[4.0, 11], [7.4, 11]] },
      { type: 'window', points: [[10.8, 11], [12.4, 11]], small: true },
      { type: 'window', points: [[13, 8.6], [13, 10.4]] },
      { type: 'window', points: [[13, 6.2], [13, 7.4]], small: true },
    ],
    furniture: [
      F('Rug', 5.6, 8.4, 2.6, 2.0),
      F('L-shaped sofa', 5.6, 10.1, 2.65, 1.59),
      F('Coffee table', 5.6, 8.5, 0.72, 0.72),
      F('Armchair', 3.9, 8.4, 0.98, 0.9, -PI / 2),
      F('Washer', 12.68, 6.35, 0.6, 0.6, PI / 2), F('Dryer', 12.68, 7.0, 0.6, 0.6, PI / 2),
      F('Shower', 12.5, 10.5, 0.92, 0.92),
      F('Toilet', 10.65, 10.69, 0.38, 0.58),
      F('Vanity', 12.74, 8.9, 0.9, 0.48, PI / 2),
      F('Pergola', 9.0, 2.4, 4.2, 3.6),
      F('Outdoor dining table', 9.0, 2.4, 1.8, 0.9),
      F('Outdoor chair', 8.55, 1.7, 0.47, 0.54, PI), F('Outdoor chair', 9.45, 1.7, 0.47, 0.54, PI),
      F('Outdoor chair', 8.55, 3.1, 0.47, 0.54), F('Outdoor chair', 9.45, 3.1, 0.47, 0.54),
      F('Outdoor sofa', 1.07, 2.8, 2.65, 1.59, -PI / 2),
      F('Coffee table', 2.6, 2.8, 0.72, 0.72),
      F('Sun lounger', 4.8, 1.3, 0.7, 1.9), F('Sun lounger', 5.8, 1.3, 0.7, 1.9),
      F('Planter', 0.6, 8.3, 0.6, 4.6),
      F('Planter', 12.4, 0.6, 0.7, 0.7),
    ],
    stairs: { down: true },
  },
];

const area = (poly) => Math.abs(poly.reduce((s, p, i, a) => { const q = a[(i + 1) % a.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const outdoor = (name) => /balcon|terrace/i.test(name);

/** One floor in the same shape as a 3D tour, so the floor plan drawing can use it. */
export function villaTour(i) {
  const f = VILLA_FLOORS[i];
  return {
    roomNames: f.rooms.map((r) => r.name),
    scene: { roomPolygons: f.rooms.map((r) => r.poly), openings: f.openings, furniture: f.furniture, stairs: { ...STAIR, ...f.stairs } },
  };
}

/** Same frame for every floor, so switching floors keeps the house in place. */
export const VILLA_BOUNDS = (() => {
  const pts = VILLA_FLOORS.flatMap((f) => f.rooms.flatMap((r) => r.poly));
  return { minX: Math.min(...pts.map((p) => p[0])), maxX: Math.max(...pts.map((p) => p[0])), minZ: Math.min(...pts.map((p) => p[1])), maxZ: Math.max(...pts.map((p) => p[1])) };
})();

export const VILLA_FACTS = (() => {
  const floors = VILLA_FLOORS.map((f) => ({
    name: f.name,
    inside: Math.round(f.rooms.filter((r) => !outdoor(r.name)).reduce((s, r) => s + area(r.poly), 0)),
    outside: Math.round(f.rooms.filter((r) => outdoor(r.name)).reduce((s, r) => s + area(r.poly), 0)),
  }));
  return {
    floors,
    builtUp: floors.reduce((s, f) => s + f.inside, 0),
    terraces: floors.reduce((s, f) => s + f.outside, 0),
    beds: 4, baths: 4,
  };
})();
