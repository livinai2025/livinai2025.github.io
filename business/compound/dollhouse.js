/* Livinai Compound Explorer: a villa in 3D, floor by floor, built from its floor plans. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VILLA_FLOORS, STAIR } from './villa-plan.js?v=22';
import { wallSegments } from './plan.js?v=23';
import { VILLA_FURNITURE, BUILDER_CEILING } from './villa-furniture.js?v=2';

const STOREY = 3.2, WALL_H = 2.75, SLAB = 0.22, GAP = 3.4;
const KIND = (n) => (/bath|wc|en-suite|laundry|shower/i.test(n) ? 'wet' : /kitchen/i.test(n) ? 'kitchen' : /hall|stair|landing/i.test(n) ? 'hall' : /balcon|terrace/i.test(n) ? 'out' : 'wood');
const FLOOR_COL = { wood: 0xcaa780, wet: 0xdfe5e6, kitchen: 0xe6e1d8, hall: 0xe4dccd, out: 0xb79a76 };

/*
 * Real furniture: the pieces of the sample apartment's 3D tour (furniture.glb holds one of each,
 * cut from /3d/demo/apartment-v2.glb). Each piece is moved back to its own origin using the tour's
 * placement (pivot and yaw), so it can be set down anywhere. A piece's back is its +z side.
 */
const FURNITURE_GLB = new URL('./furniture.glb?v=1', import.meta.url).href;
const TOUR_JSON = '/3d/demo/apartment.json?v=2';
const MODEL = [
  [/l-shaped sofa|outdoor sofa/, 0], [/coffee table|side table/, 1], [/armchair/, 3], [/rug/, 4],
  [/sideboard/, 5], [/dining table|^desk$/, 6], [/chair/, 7], [/console/, 12], [/bed/, 13],
  [/wardrobe/, 15], [/nightstand/, 17], [/kitchen run/, 20], [/kitchen counter/, 21], [/fridge/, 22],
  [/shower/, 23], [/vanity/, 24], [/toilet/, 26],
];
let library = null;
export function loadFurniture(onProgress) {
  if (library) return library;
  library = (async () => {
    const [gltf, tour] = await Promise.all([
      new GLTFLoader().loadAsync(FURNITURE_GLB, (e) => e.total && onProgress?.(e.loaded / e.total)),
      fetch(TOUR_JSON).then((r) => r.json()),
    ]);
    const placed = new Map(tour.scene.furniture.map((f) => [f.index, f]));
    const pieces = new Map();
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = /^furniture_(\d{3})_/.exec(o.name) || /^furniture_(\d{3})_/.exec(o.parent?.name || '');
      const f = m && placed.get(Number(m[1]));
      if (!f) return;
      // Plain floats, so moving the geometry can't clip the packed (quantized) values.
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(o.geometry.attributes)) {
        const out = new Float32Array(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
        g.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize));
      }
      if (o.geometry.index) g.setIndex(o.geometry.index.clone());
      g.applyMatrix4(o.matrixWorld);
      g.translate(-f.pivot[0], 0, -f.pivot[2]);
      g.rotateY(-(f.yaw || 0));
      g.computeBoundingBox();
      if (!pieces.has(f.index)) pieces.set(f.index, { group: new THREE.Group(), w: f.width, d: f.depth });
      const mesh = new THREE.Mesh(g, o.material);
      mesh.castShadow = true; mesh.receiveShadow = true;
      pieces.get(f.index).group.add(mesh);
    });
    return pieces;
  })();
  library.catch(() => { library = null; });
  return library;
}

/*
 * Each floor furnished by the Livinai walkthrough builder, with the same placement rules as the
 * app's 3D walkthroughs (clearances, bed walls, kitchen triangle, bath fixtures, lighting). The
 * models are cut from the builder's output and stay in plan metres, so they drop straight in.
 */
const villaFurniture = [];
export function loadVillaFurniture(i) {
  const spec = VILLA_FURNITURE[i];
  if (!spec) return Promise.resolve(null);
  if (!villaFurniture[i]) {
    villaFurniture[i] = Promise.all(spec.files.map((file) => new GLTFLoader().loadAsync(new URL(`./${file}`, import.meta.url).href)))
      .then((list) => {
        const group = new THREE.Group();
        for (const gltf of list) {
          gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
          group.add(gltf.scene);
        }
        group.userData.shared = true;
        return group;
      });
    villaFurniture[i].catch(() => { villaFurniture[i] = null; });
  }
  return villaFurniture[i];
}
/** A copy of floor `i`'s builder furniture (shared geometry), pendants lifted to `ceiling` or hidden. */
function villaFurnitureCopy(src, ceiling) {
  const copy = src.clone();
  copy.userData.shared = true;
  copy.traverse((o) => {
    if (!/^overhead_/.test(o.name)) return;
    if (ceiling == null) o.visible = false;
    else o.position.y += ceiling - BUILDER_CEILING;
  });
  return copy;
}
/*
 * Rooms the builder leaves bare keep their hand-placed set: the roof terrace (pergola, outdoor
 * dining, loungers, planters), the laundry (washer, dryer), the dressing room and the entrance hall.
 */
function keptRooms(i) {
  const polys = VILLA_FLOORS[i].rooms.filter((r) => /terrace|laundry|dressing|entrance/i.test(r.name)).map((r) => r.poly);
  return polys.length ? (fu) => polys.some((p) => insidePoly(p, fu.pivot[0], fu.pivot[2])) : null;
}
const sharedMesh = (o) => { for (let p = o; p; p = p.parent) if (p.userData.shared) return true; return false; };

function realPiece(fu, pieces) {
  const l = fu.label.toLowerCase();
  const hit = MODEL.find(([re]) => re.test(l));
  const piece = hit && pieces?.get(hit[1]);
  if (!piece) return null;
  const inst = piece.group.clone();
  // Fit the model to the size on the plan (a king bed is a wider bed, a desk a smaller table).
  inst.scale.set(fu.width / piece.w, /side table/.test(l) ? 0.75 : 1, fu.depth / piece.d);
  return inst;
}

function furnitureStyle(label) {
  const l = label.toLowerCase();
  if (/rug/.test(l)) return { h: 0.015, c: 0xd9c4a3 };
  if (/pergola/.test(l)) return { pergola: true };
  if (/washer|dryer/.test(l)) return { h: 0.85, c: 0xf4f3ef, washer: true };
  if (/lounger/.test(l)) return { lounger: true };
  if (/king|double|bed(?! )/.test(l) && !/sofa/.test(l)) return { h: 0.5, c: 0xf1ede5, bed: true };
  if (/sofa/.test(l)) return { h: 0.78, c: 0x8c9a8a, seat: 0.42 };
  if (/armchair|outdoor chair/.test(l)) return { h: 0.8, c: 0xb4874a, seat: 0.42 };
  if (/chair/.test(l)) return { h: 0.85, c: 0x6b5a48, seat: 0.46 };
  if (/lounger/.test(l)) return { h: 0.35, c: 0xf2f0ea };
  if (/wardrobe|fridge/.test(l)) return { h: 2.1, c: 0xe9e4da };
  if (/counter/.test(l)) return { h: 0.9, c: 0xf3f1ec, top: 0x3b3f42 };
  if (/table|desk|console/.test(l)) return { h: 0.75, c: 0x9c7a55, round: /round/.test(l) };
  if (/nightstand|washer|dryer/.test(l)) return { h: 0.55, c: 0xefebe3 };
  if (/bathtub/.test(l)) return { h: 0.55, c: 0xffffff };
  if (/shower/.test(l)) return { h: 0.05, c: 0xd8dde0, glass: true };
  if (/toilet|basin/.test(l)) return { h: 0.45, c: 0xffffff };
  if (/planter/.test(l)) return { h: 0.6, c: 0x7b6a58, plant: true };
  return { h: 0.6, c: 0xcfc6b8 };
}

/** Texture coordinates in metres (one tile = `s` m), so stone and wood keep their real size. */
function worldUV(geo, s) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let k = 0; k < p.count; k++) {
    const ax = Math.abs(n.getX(k)), ay = Math.abs(n.getY(k)), az = Math.abs(n.getZ(k));
    if (ay >= ax && ay >= az) uv.setXY(k, p.getX(k) / s, p.getZ(k) / s);
    else if (ax >= az) uv.setXY(k, p.getZ(k) / s, p.getY(k) / s);
    else uv.setXY(k, p.getX(k) / s, p.getY(k) / s);
  }
  return geo;
}

function insidePoly(poly, x, z) {
  let hit = false;
  for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
    const [xa, za] = poly[a], [xb, zb] = poly[b];
    if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) hit = !hit;
  }
  return hit;
}

function buildFloor(i, mats, walkable = false) {
  const f = VILLA_FLOORS[i];
  const g = new THREE.Group();
  const polys = f.rooms.map((r) => r.poly);
  const names = f.rooms.map((r) => r.name);
  const indoor = f.rooms.filter((r) => KIND(r.name) !== 'out').map((r) => r.poly);
  const isIndoor = (x, z) => indoor.some((p) => insidePoly(p, x, z));
  const CEIL = 2.94;
  const obstacles = [];
  const box = (mat, x0, y0, z0, x1, y1, z1, cast = true) => {
    const geo = new THREE.BoxGeometry(Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0), Math.max(0.01, z1 - z0));
    const m = new THREE.Mesh(geo, mat);
    if (walkable) {
      // Walked through up close: stone and wood tile at their real size instead of stretching.
      geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      worldUV(geo, 2.4);
    } else m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    m.castShadow = cast; m.receiveShadow = true;
    g.add(m);
    if (walkable && y0 < 1.15 && y1 > 0.44 && cast) obstacles.push([x0, z0, x1, z1]);
    return m;
  };
  if (walkable) g.userData.obstacles = obstacles;
  // Floors (and the slab under them), but not where the stairs go through.
  f.rooms.forEach((r, ri) => {
    if (/stair/i.test(r.name) && f.stairs.down) {
      // The stair hall has a floor where the flights start and end; the hole is only above the
      // flights coming up from below.
      const zs = r.poly.map((p) => p[1]);
      if (STAIR.zFoot - Math.min(...zs) > 0.02) box(mats.floor.hall || mats.slab, STAIR.x0, -SLAB, Math.min(...zs), STAIR.x1, 0.004, STAIR.zFoot, false);
      return;
    }
    const shape = new THREE.Shape(r.poly.map(([x, z]) => new THREE.Vector2(x, -z)));
    const slab = new THREE.ExtrudeGeometry(shape, { depth: SLAB, bevelEnabled: false });
    slab.rotateX(-Math.PI / 2); slab.translate(0, -SLAB, 0);
    const sm = new THREE.Mesh(slab, mats.slab); sm.receiveShadow = true; sm.castShadow = true; g.add(sm);
    const top = new THREE.ShapeGeometry(shape); top.rotateX(-Math.PI / 2); top.translate(0, 0.004, 0);
    if (walkable) {
      const ps = top.attributes.position, uv = top.attributes.uv;
      for (let v = 0; v < uv.count; v++) uv.setXY(v, ps.getX(v) / 2.4, -ps.getZ(v) / 2.4);
    }
    const tm = new THREE.Mesh(top, mats.floor[KIND(r.name)]); tm.receiveShadow = true; g.add(tm);
    void ri;
  });
  // Walls, with door, window and arch openings cut out of them.
  for (const w of wallSegments(polys, names)) {
    const horiz = Math.abs(w.a[1] - w.b[1]) < 1e-6;
    const t = w.rail ? 0.06 : w.ext ? 0.24 : 0.12;
    const h = w.rail ? 1.05 : walkable ? 2.95 : WALL_H;
    const lo = horiz ? Math.min(w.a[0], w.b[0]) : Math.min(w.a[1], w.b[1]);
    const hi = horiz ? Math.max(w.a[0], w.b[0]) : Math.max(w.a[1], w.b[1]);
    const fixed = horiz ? w.a[1] : w.a[0];
    const holes = [];
    for (const o of f.openings) {
      const [[ax, az], [bx, bz]] = o.points;
      const oh = Math.abs(az - bz) < 1e-6;
      if (oh !== horiz) continue;
      if (Math.abs((oh ? az : ax) - fixed) > 0.02) continue;
      const a = oh ? Math.min(ax, bx) : Math.min(az, bz), b = oh ? Math.max(ax, bx) : Math.max(az, bz);
      if (b <= lo + 0.01 || a >= hi - 0.01) continue;
      holes.push({ a: Math.max(a, lo), b: Math.min(b, hi), o });
    }
    holes.sort((p, q) => p.a - q.a);
    // An outside wall walked past indoors: stone only on its outer face, painted plaster inside.
    let extMat = mats.ext;
    if (walkable && w.ext && !w.rail) {
      const mid = (lo + hi) / 2;
      const plus = horiz ? isIndoor(mid, fixed + 0.3) : isIndoor(fixed + 0.3, mid);
      const minus = horiz ? isIndoor(mid, fixed - 0.3) : isIndoor(fixed - 0.3, mid);
      if (plus !== minus) {
        extMat = Array(6).fill(mats.wall);
        // BoxGeometry faces: +x, -x, +y, -y, +z, -z. The outer face is the one away from the rooms.
        extMat[horiz ? (plus ? 5 : 4) : (plus ? 1 : 0)] = mats.ext;
      }
    }
    const piece = (a, b, y0, y1, mat = w.rail ? mats.rail : w.ext ? extMat : mats.wall, depth = t, cast = true) => {
      if (b - a < 0.005 || y1 - y0 < 0.005) return;
      if (horiz) box(mat, a, y0, fixed - depth / 2, b, y1, fixed + depth / 2, cast);
      else box(mat, fixed - depth / 2, y0, a, fixed + depth / 2, y1, b, cast);
    };
    const glazing = (a, b, bottom, top, open) => {
      if (!walkable) { piece(a, b, bottom, top, mats.glass); return; }
      piece(a, b, bottom, bottom + 0.047, mats.frame, 0.08);
      piece(a, b, top - 0.044, top, mats.frame, 0.08);
      const count = Math.max(1, Math.round((b - a) / 1.45));
      const step = (b - a) / count;
      for (let k = 0; k <= count; k++) {
        const seam = a + step * k;
        piece(seam - 0.023, seam + 0.023, bottom, top, mats.frame, 0.084);
        // Leave one sliding panel open from the living room to the pool terrace.
        if (k < count && !(open && k === 1)) {
          piece(seam + 0.023, seam + step - 0.023, bottom, top, mats.glass, 0.024, false);
          obstacles.push(horiz
            ? [seam, fixed - 0.05, seam + step, fixed + 0.05]
            : [fixed - 0.05, seam, fixed + 0.05, seam + step]);
        }
      }
    };
    let at = lo;
    for (const { a, b, o } of holes) {
      piece(at, a, 0, h);
      if (o.type === 'window') {
        const sill = o.small ? 1.45 : 0.85;
        piece(a, b, 0, sill); piece(a, b, 2.3, h);
        glazing(a, b, sill, 2.3, false);
      } else if (o.type === 'slide') {
        const top = walkable ? 2.74 : 2.45;
        piece(a, b, top, h); glazing(a, b, 0, top, a < 4 && horiz && fixed === 0);
      } else if (o.type === 'door') {
        piece(a, b, walkable && o.entrance ? 2.64 : 2.1, h);
        if (walkable && o.entrance) {
          // The front door stands open against its hinge-side wall.
          box(mats.door, a - 0.038, 0.03, fixed - 1.16, a + 0.038, 2.61, fixed - 0.045);
        }
      } else {
        piece(a, b, 2.45, h);
      }
      at = b;
    }
    piece(at, hi, 0, h);
  }
  // Stairs: two flights and the half landing, up to the next floor.
  if (f.stairs.up) {
    const s = STAIR, rise = STOREY / (s.risers * 2), go = (s.zLanding - s.zFoot) / s.risers;
    for (let k = 0; k < s.risers; k++) {
      box(mats.stair, s.x0 + 0.05, 0, s.zFoot + k * go, s.mid - 0.03, rise * (k + 1), s.zFoot + (k + 1) * go);
      const y = STOREY / 2 + rise * (k + 1);
      // Walking inside, the upper flight disappears into the ceiling like a real stair.
      if (walkable && y - 0.16 >= CEIL) continue;
      box(mats.stair, s.mid + 0.03, y - 0.16, s.zLanding - (k + 1) * go, s.x1 - 0.05, walkable ? Math.min(y, CEIL) : y, s.zLanding - k * go);
    }
    box(mats.stair, s.x0 + 0.05, STOREY / 2 - 0.2, s.zLanding, s.x1 - 0.05, STOREY / 2, s.z1 - 0.12);
    if (walkable) {
      // A plastered wall between the two flights (no floating glass), with a dark metal handrail.
      box(mats.wall, s.mid - 0.05, 0, s.zFoot, s.mid + 0.05, CEIL, s.zLanding);
      const rod = (x, y0, z0, y1, z1) => {
        const len = Math.hypot(y1 - y0, z1 - z0);
        const geo = new THREE.CylinderGeometry(0.022, 0.022, len, 12);
        geo.rotateX(Math.atan2(z1 - z0, y1 - y0));
        geo.translate(x, (y0 + y1) / 2, (z0 + z1) / 2);
        const m = new THREE.Mesh(geo, mats.frame); m.castShadow = true; g.add(m);
      };
      rod(s.mid - 0.1, 0.9, s.zFoot - 0.25, STOREY / 2 + 0.9, s.zLanding);
      rod(s.mid + 0.1, STOREY / 2 + 0.9, s.zLanding, Math.min(STOREY + 0.9, CEIL - 0.05), s.zLanding - (s.zLanding - s.zFoot) * ((CEIL - 0.05 - STOREY / 2 - 0.9) / (STOREY / 2)));
    } else box(mats.rail, s.mid - 0.03, STOREY / 2, s.zFoot, s.mid + 0.03, STOREY / 2 + 0.95, s.zLanding);
  }
  if (f.stairs.down && !f.stairs.up) {
    // Top floor: a glass rail along the open edge of the stair opening, beside where you arrive.
    box(mats.rail, STAIR.x0, 0, STAIR.zFoot - 0.03, STAIR.mid, 1.0, STAIR.zFoot + 0.03);
  }
  return g;
}

/** Puts the furniture in: the real models where there is one, simple shapes for the rest. */
function furnishFloor(i, g, mats, pieces, only = null) {
  const f = VILLA_FLOORS[i];
  for (const fu of f.furniture) {
    if (only && !only(fu)) continue;
    const grp = new THREE.Group();
    grp.position.set(fu.pivot[0], 0, fu.pivot[2]);
    grp.rotation.y = fu.yaw || 0;
    grp.userData.furniture = true;
    const real = realPiece(fu, pieces);
    if (real) { grp.add(real); g.add(grp); continue; }
    const st = furnitureStyle(fu.label);
    const mat = mats.get(st.c);
    const add = (geo, m, y) => { const mesh = new THREE.Mesh(geo, m); mesh.position.y = y; mesh.castShadow = true; mesh.receiveShadow = true; grp.add(mesh); return mesh; };
    if (st.round) add(new THREE.CylinderGeometry(fu.width / 2, fu.width / 2, st.h, 28), mat, st.h / 2);
    else if (st.seat) {
      add(new THREE.BoxGeometry(fu.width, st.seat, fu.depth), mat, st.seat / 2);
      const back = add(new THREE.BoxGeometry(fu.width, st.h - st.seat, 0.18), mat, st.seat + (st.h - st.seat) / 2);
      back.position.z = fu.depth / 2 - 0.09;
    } else if (st.bed) {
      add(new THREE.BoxGeometry(fu.width, 0.32, fu.depth), mats.get(0x8a7a66), 0.16);
      add(new THREE.BoxGeometry(fu.width - 0.06, 0.2, fu.depth - 0.25), mat, 0.42).position.z = -0.1;
      add(new THREE.BoxGeometry(fu.width + 0.06, 1.0, 0.08), mats.get(0x6e5c49), 0.5).position.z = fu.depth / 2;
      for (const s of [-1, 1]) add(new THREE.BoxGeometry(fu.width / 2 - 0.15, 0.14, 0.38), mats.get(0xffffff), 0.58).position.set(s * fu.width / 4, 0.58, fu.depth / 2 - 0.3);
    } else if (/bathtub/i.test(fu.label)) {
      // A built-in tub: white shell, a sunken basin and a little water.
      const W = fu.width, D = fu.depth;
      add(new THREE.BoxGeometry(W, 0.56, D), mats.get(0xfbfbf9), 0.28);
      add(new THREE.BoxGeometry(W - 0.14, 0.02, D - 0.14), mats.get(0xe8eef0), 0.565);
      add(new THREE.BoxGeometry(W - 0.2, 0.01, D - 0.2), mats.glass, 0.54);
      add(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 10), mats.get(0xb8bcc0), 0.67).position.x = W / 2 - 0.12;
    } else if (st.washer) {
      add(new THREE.BoxGeometry(fu.width, st.h, fu.depth), mat, st.h / 2);
      const door = add(new THREE.CylinderGeometry(0.19, 0.19, 0.03, 28), mats.get(0x4b5258), 0.45);
      door.rotation.x = Math.PI / 2; door.position.z = -fu.depth / 2 - 0.01;
      add(new THREE.BoxGeometry(fu.width - 0.06, 0.08, 0.02), mats.get(0xd9d8d3), st.h - 0.08).position.z = -fu.depth / 2 - 0.005;
    } else if (st.lounger) {
      const wood = mats.get(0x9c7a55), cushion = mats.get(0xf2efe7);
      add(new THREE.BoxGeometry(fu.width, 0.08, fu.depth * 0.7), wood, 0.3).position.z = -fu.depth * 0.15;
      add(new THREE.BoxGeometry(fu.width - 0.06, 0.06, fu.depth * 0.68), cushion, 0.37).position.z = -fu.depth * 0.15;
      const back = add(new THREE.BoxGeometry(fu.width - 0.06, 0.07, fu.depth * 0.36), cushion, 0.55);
      back.rotation.x = 0.7; back.position.z = fu.depth * 0.33;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new THREE.BoxGeometry(0.05, 0.28, 0.05), wood, 0.14).position.set(sx * (fu.width / 2 - 0.05), 0.14, sz * (fu.depth / 2 - 0.08));
    } else if (st.pergola) {
      const wood = mats.get(0x8a6a4a), metal = mats.get(0x33373a);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new THREE.BoxGeometry(0.1, 2.6, 0.1), metal, 1.3).position.set(sx * (fu.width / 2 - 0.05), 1.3, sz * (fu.depth / 2 - 0.05));
      for (let k = 0; k <= 10; k++) add(new THREE.BoxGeometry(0.06, 0.16, fu.depth), wood, 2.62).position.x = -fu.width / 2 + (k * fu.width) / 10;
    } else if (st.plant) {
      add(new THREE.BoxGeometry(fu.width, 0.55, fu.depth), mats.get(0x6f655b), 0.275);
      const leaf = mats.get(0x5d7d43);
      const n = Math.max(2, Math.round(Math.max(fu.width, fu.depth) / 0.45));
      for (let k = 0; k < n; k++) {
        const t = n === 1 ? 0 : k / (n - 1) - 0.5;
        const b = add(new THREE.IcosahedronGeometry(0.28 + (k % 2) * 0.06, 1), leaf, 0.78 + (k % 3) * 0.06);
        if (fu.width >= fu.depth) b.position.x = t * (fu.width - 0.3); else b.position.z = t * (fu.depth - 0.3);
      }
    } else {
      add(new THREE.BoxGeometry(fu.width, st.h, fu.depth), st.glass ? mats.glass : mat, st.h / 2);
      if (st.top) add(new THREE.BoxGeometry(fu.width + 0.02, 0.04, fu.depth + 0.02), mats.get(st.top), st.h + 0.02);
    }
    g.add(grp);
  }
  return g;
}

/** Opens the villa in `host`. Returns { setFloor(i | 'all'), dispose() }. */
/** The sample villa's ground floor as a room-scale part of the outdoor world. */
export function buildWalkableVilla(materials) {
  const std = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...opts });
  const oak = std(0xc4a58b, { map: materials.wood.map, normalMap: materials.wood.normalMap });
  const stone = std(0xf5eadd, { map: materials.stone.map, normalMap: materials.stone.normalMap });
  const colors = new Map();
  // Painted walls and ceiling get a little light of their own: the daylight bounced off the floor and
  // garden that a real-time scene leaves out, which otherwise turns white paint grey.
  const BOUNCE = 0.15;
  const paint = std(0xf3ede3, { roughness: 0.92, emissive: 0xf3ede3, emissiveIntensity: BOUNCE });
  const mats = {
    slab: materials.stone, wall: paint, ext: materials.plasterA, rail: materials.rail,
    glass: materials.interiorGlass, stair: oak, frame: materials.frame, door: materials.wood,
    floor: { wood: oak, wet: stone, kitchen: stone, hall: stone, out: stone },
    get(color) {
      if (!colors.has(color)) colors.set(color, std(color));
      return colors.get(color);
    },
  };
  const floor = buildFloor(0, mats, true);
  const ceilingPaint = std(0xf7f3ec, { roughness: 0.95, emissive: 0xf7f3ec, emissiveIntensity: BOUNCE * 1.6 });
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(13, 11), ceilingPaint);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(6.5, 2.94, 5.5);
  ceiling.receiveShadow = true;
  floor.add(ceiling);
  // Concealed ceiling wash and small downlights keep the back of the room legible as the sun changes.
  const lights = [];
  const can = new THREE.CircleGeometry(0.055, 12).rotateX(Math.PI / 2);
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffddb0 });
  for (const [x, z] of [[3.9, 3.1], [10.3, 3.0], [6.6, 8.9]]) {
    const visible = new THREE.Mesh(can, lamp);
    visible.position.set(x, 2.93, z);
    floor.add(visible);
    const fill = new THREE.SpotLight(0xffdeb8, 10, 5.4, 0.85, 0.85, 2);
    fill.position.set(x, 2.89, z);
    fill.target.position.set(x, 0.1, z);
    lights.push(fill);
    floor.add(fill, fill.target);
  }
  const oldObstacles = () => {
    for (const { label, pivot, width, depth, yaw } of VILLA_FLOORS[0].furniture) {
      if (!/sofa|chair|table|wardrobe|sideboard|kitchen|bed|fridge|vanity|toilet/i.test(label)) continue;
      const rotated = Math.abs(Math.sin(yaw)) > 0.7;
      const w = rotated ? depth : width, d = rotated ? width : depth;
      floor.userData.obstacles.push([pivot[0] - w / 2, pivot[2] - d / 2, pivot[0] + w / 2, pivot[2] + d / 2]);
    }
  };
  // The builder's furnished ground floor; the old hand-placed pieces only if it cannot load.
  const furnitureReady = loadVillaFurniture(0).then((src) => {
    if (!src) throw new Error('no builder furniture');
    floor.add(villaFurnitureCopy(src, 2.94));
    floor.userData.obstacles.push(...VILLA_FURNITURE[0].blocks);
    const only = keptRooms(0);
    return only ? loadFurniture().catch(() => null).then((pieces) => furnishFloor(0, floor, mats, pieces, only)) : floor;
  }).catch((error) => {
    console.warn('Builder furniture could not load; using the simple set.', error);
    oldObstacles();
    return loadFurniture().catch(() => null).then((pieces) => furnishFloor(0, floor, mats, pieces));
  });
  // Less bounce at dusk and none at night, when the downlights take over.
  const setNight = (n) => {
    paint.emissiveIntensity = BOUNCE * (1 - n);
    ceilingPaint.emissiveIntensity = BOUNCE * 1.6 * (1 - n);
  };
  return { floor, lights, obstacles: floor.userData.obstacles, furnitureReady, setNight };
}

export function openDollhouse(host, { mirror = false, onReady, onStatus, onPick } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeef0ea);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9a98f, 1.25));
  const sun = new THREE.DirectionalLight(0xfff3e0, 2.2);
  sun.position.set(-12, 22, -8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 70 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  const root = new THREE.Group();
  sun.target = root;
  scene.add(sun, root);

  const cache = new Map();
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const mats = {
    slab: std({ color: 0xe9e5dd, roughness: 0.9 }),
    wall: std({ color: 0xf7f4ee, roughness: 0.92 }),
    ext: std({ color: 0xf0e6d4, roughness: 0.92 }),
    rail: std({ color: 0xbcd3da, roughness: 0.05, transparent: true, opacity: 0.35, depthWrite: false }),
    glass: std({ color: 0xa9c6d2, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }),
    stair: std({ color: 0xd9cbb4, roughness: 0.7 }),
    floor: Object.fromEntries(Object.entries(FLOOR_COL).map(([k, c]) => [k, std({ color: c, roughness: 0.82 })])),
    get(c) { if (!cache.has(c)) cache.set(c, std({ color: c, roughness: 0.75 })); return cache.get(c); },
  };
  // Mirror the whole house for villas built the other way round.
  const house = new THREE.Group();
  if (mirror) { house.scale.x = -1; house.position.x = 13; }
  root.add(house);
  root.position.set(-6.5, 0, -5);
  const floors = VILLA_FLOORS.map((_, i) => { const g = buildFloor(i, mats); house.add(g); return g; });
  // The rooms show at once; the real furniture follows as soon as it has loaded.
  let disposed = false;
  onStatus?.('Loading the furniture…');
  let left = floors.length;
  floors.forEach((g, i) => {
    loadVillaFurniture(i)
      .then((src) => {
        if (!src) throw new Error('no builder furniture');
        if (disposed) return null;
        g.add(villaFurnitureCopy(src, null));
        const only = keptRooms(i);
        if (!only) return null;
        return loadFurniture().catch(() => null).then((pieces) => { if (!disposed) furnishFloor(i, g, mats, pieces, only); });
      })
      .catch((e) => {
        console.warn(`Builder furniture for floor ${i} could not load; using simple shapes.`, e);
        return loadFurniture().catch(() => null).then((pieces) => { if (!disposed) furnishFloor(i, g, mats, pieces); });
      })
      .finally(() => { if (--left === 0 && !disposed) onStatus?.(null); });
  });

  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), std({ color: 0x9fb07f, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -SLAB - 0.01; ground.receiveShadow = true;
  scene.add(ground);

  const camera = new THREE.PerspectiveCamera(38, host.clientWidth / host.clientHeight, 0.1, 300);
  // Start over the garden side, where the big rooms are, high enough to see into every room.
  camera.position.set(-10, 24, -17);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 8;
  controls.maxDistance = 60;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
  controls.target.set(0, 2, 0);

  // Where each floor sits: stacked as built, or pulled apart to show every floor.
  let want = { show: 3, spread: true }, cur = floors.map((_, i) => i * (STOREY + GAP)), targetY = 4.5;
  function setFloor(which) {
    if (which === 'all') { want = { show: 3, spread: true }; targetY = 4.5 + GAP; }
    else { want = { show: which + 1, spread: false }; targetY = which * STOREY + 1.2; }
  }
  setFloor('all');

  // A click (not a drag) on a floor shows that floor on its own.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY }; };
  const onUp = (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
    down = null;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(floors.filter((g) => g.visible), true)[0];
    if (!hit) return;
    let o = hit.object;
    while (o && !floors.includes(o)) o = o.parent;
    if (o) onPick?.(floors.indexOf(o));
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);

  const ro = new ResizeObserver(() => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  });
  ro.observe(host);

  let raf = 0, last = performance.now(), first = true;
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const k = 1 - Math.exp(-dt * 7);
    floors.forEach((g, i) => {
      const y = i * (STOREY + (want.spread ? GAP : 0));
      cur[i] += (y - cur[i]) * k;
      g.position.y = cur[i];
      g.visible = i < want.show;
    });
    controls.target.y += (targetY - controls.target.y) * k;
    controls.update();
    renderer.render(scene, camera);
    if (first) { first = false; onReady?.(); }
  };
  raf = requestAnimationFrame(loop);

  return {
    setFloor,
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => { if (o.isMesh && !o.parent?.parent?.userData.furniture && !sharedMesh(o)) o.geometry.dispose(); });
      Object.values(mats.floor).forEach((m) => m.dispose());
      cache.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
    },
  };
}
