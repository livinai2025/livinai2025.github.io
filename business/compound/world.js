/* Livinai Compound Explorer: builds the 3D compound (ground, buildings, park, trees, cars, sky, light). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as T from './tex.js?v=22';
import * as S from './site.js?v=24';
import { VILLA_FLOORS } from './villa-plan.js?v=22';

const FH = S.FLOOR_H;
const SHOW_VILLA_ID = 'A4';
const tick = () => new Promise((r) => setTimeout(r, 0));

/* ── geometry helpers ─────────────────────────────────────────────────── */

function worldUV(g, s) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv.setXY(i, u / s, v / s);
  }
  return g;
}

class Parts {
  constructor() { this.map = new Map(); this.frame = null; }
  /** Pieces added while `frame` is set are moved by it (used to turn a building or a villa row). */
  add(key, g) { if (this.frame) g.applyMatrix4(this.frame); let a = this.map.get(key); if (!a) this.map.set(key, (a = [])); a.push(g); return g; }
  /** Add pieces with `draw()` as if unturned, turned about (cx, cz) by `a` radians (clockwise on the plan). */
  turned(cx, cz, a, draw) {
    if (!a) return draw();
    const prev = this.frame;
    this.frame = new THREE.Matrix4().makeTranslation(cx, 0, cz)
      .multiply(new THREE.Matrix4().makeRotationY(-a))
      .multiply(new THREE.Matrix4().makeTranslation(-cx, 0, -cz));
    if (prev) this.frame.premultiply(prev);
    try { return draw(); } finally { this.frame = prev; }
  }
  box(key, cx, cy, cz, sx, sy, sz, uv = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(cx, cy, cz);
    if (uv) worldUV(g, uv);
    return this.add(key, g);
  }
  build(mats, parent, { cast = true } = {}) {
    const meshes = {};
    for (const [key, list] of this.map) {
      const anyFlat = list.some((g) => !g.index);
      const geos = anyFlat ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list;
      const merged = mergeGeometries(geos, false);
      list.forEach((g) => g.dispose());
      const mat = mats[key];
      if (!mat) { console.warn('No material', key); continue; }
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = cast && !mat.transparent && key !== 'glow';
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      parent.add(m);
      meshes[key] = m;
    }
    this.map.clear();
    return meshes;
  }
}

/** A box in a facade's frame: `along` the wall, `out` away from it, pushed `off` outwards. */
function facadeBox(P, key, side, px, py, pz, along, h, out, off) {
  const [nx, nz] = S.sideNormal[side];
  const cx = px + nx * off, cz = pz + nz * off;
  if (nz !== 0) P.box(key, cx, py, cz, along, h, out); else P.box(key, cx, py, cz, out, h, along);
}

function roundedRectShape(cx, cz, w, d, r, shape = new THREE.Shape()) {
  // Shape space is (x, -z) so that rotateX(-90°) lands it on the ground.
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = -(cz + d / 2), y1 = -(cz - d / 2);
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x1 - r, y0); shape.quadraticCurveTo(x1, y0, x1, y0 + r);
  shape.lineTo(x1, y1 - r); shape.quadraticCurveTo(x1, y1, x1 - r, y1);
  shape.lineTo(x0 + r, y1); shape.quadraticCurveTo(x0, y1, x0, y1 - r);
  shape.lineTo(x0, y0 + r); shape.quadraticCurveTo(x0, y0, x0 + r, y0);
  return shape;
}
function circleShape(cx, cz, r, shape = new THREE.Shape()) { shape.absarc(cx, -cz, r, 0, Math.PI * 2, false); return shape; }
function toPath(shape) { const p = new THREE.Path(); p.setFromPoints(shape.getPoints(24).reverse()); return p; }

/* ── materials ────────────────────────────────────────────────────────── */

function makeMaterials(q) {
  const an = q.anisotropy;
  const tx = (c, rep = 1) => { const t = T.colorTexture(c, { anisotropy: an }); t.repeat.set(rep, rep); return t; };
  const plaster = tx(T.plasterTexture());
  const stone = tx(T.stoneTexture());
  const wood = tx(T.woodTexture());
  const bark = T.colorTexture(T.barkTexture(), { anisotropy: an }); bark.repeat.set(1, 6);
  const poolTile = tx(T.poolTileTexture());
  const waterN = T.waterNormals();
  waterN.repeat.set(0.12, 0.12);
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    plasterA: std({ color: 0xf1e6d2, map: plaster, roughness: 0.92 }),
    plasterB: std({ color: 0xe6d2b4, map: plaster, roughness: 0.92 }),
    stone: std({ color: 0xffffff, map: stone, roughness: 0.78 }),
    trim: std({ color: 0xf5f1e8, roughness: 0.7 }),
    roof: std({ color: 0xb4aea4, map: plaster, roughness: 0.96 }),
    glass: std({ color: 0xa9bcc6, metalness: 0.88, roughness: 0.05, envMapIntensity: 1.7 }),
    glassLit: std({ color: 0xa9bcc6, metalness: 0.88, roughness: 0.05, envMapIntensity: 1.7, emissive: 0xffc98a, emissiveIntensity: 0 }),
    frame: std({ color: 0x2b2e30, metalness: 0.55, roughness: 0.42 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xc6dde4, metalness: 0.2, roughness: 0.04, transparent: true, opacity: 0.32, depthWrite: false }),
    mesh: new THREE.MeshStandardMaterial({ color: 0x1d2420, roughness: 0.8, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }),
    metal: std({ color: 0x7f8488, metalness: 0.85, roughness: 0.35 }),
    darkMetal: std({ color: 0x33373a, metalness: 0.7, roughness: 0.45 }),
    wood: std({ color: 0xffffff, map: wood, roughness: 0.66 }),
    solar: std({ color: 0x1f2c44, metalness: 0.6, roughness: 0.18 }),
    white: std({ color: 0xf2f0ea, roughness: 0.55 }),
    fabric: std({ color: 0xeee3cf, roughness: 0.85, side: THREE.DoubleSide }),
    bronze: std({ color: 0x8a6a44, metalness: 0.85, roughness: 0.32 }),
    red: std({ color: 0xb8312a, roughness: 0.5 }),
    yellow: std({ color: 0xe2b23c, roughness: 0.5 }),
    teal: std({ color: 0x2f7f75, roughness: 0.55 }),
    net: std({ color: 0x1b1b1b, roughness: 0.9, transparent: true, opacity: 0.7 }),
    poolTile: std({ color: 0xffffff, map: poolTile, roughness: 0.3, side: THREE.DoubleSide }),
    water: new THREE.MeshPhysicalMaterial({
      color: 0x58c4cf, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.62,
      normalMap: waterN, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.6,
      emissive: 0x0b6f86, emissiveIntensity: 0, depthWrite: false,
    }),
    distant: std({ color: 0xd8c9ae, roughness: 1 }),
    hidden: new THREE.MeshBasicMaterial({ visible: false }),
    lampHead: std({ color: 0xe9e4d6, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.4 }),
    glow: new THREE.MeshBasicMaterial({ map: T.glowTexture(), color: 0xffc27a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    bark: std({ color: 0xffffff, map: bark, roughness: 0.9 }),
    trunk: std({ color: 0x6b5a48, roughness: 0.9 }),
    leaves: std({ color: 0xffffff, map: T.leafCard(256, 18), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.82 }),
    shrub: std({ color: 0xffffff, map: T.leafCard(128, 22, [[46, 82, 36], [64, 102, 44], [38, 66, 30], [80, 118, 52]]), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 }),
    flowers: std({ color: 0xffffff, map: T.leafCard(128, 23, [[196, 40, 116], [222, 72, 150], [62, 100, 44], [176, 32, 100], [232, 110, 170]]), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }),
    frond: std({ color: 0xffffff, map: T.frondTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.78 }),
    carPaint: new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 }),
    carGlass: std({ color: 0x1a2228, metalness: 0.9, roughness: 0.06 }),
    tyre: std({ color: 0x1c1c1c, roughness: 0.85 }),
  };
  if (q.sample) {
    // Slightly weathered glazing and warm frames read as an exterior at street level.
    for (const glass of [M.glass, M.glassLit]) {
      glass.color.setHex(0x6e877f);
      glass.metalness = 0.6;
      glass.roughness = 0.19;
      glass.envMapIntensity = 1.65;
    }
    M.frame.color.setHex(0x3b3228);
    M.water.color.setHex(0x439aa3);
    M.water.roughness = 0.09;
    M.water.normalScale.set(0.25, 0.25);
    M.windowShade = std({ color: 0x615c4e, roughness: 0.92 });
    M.windowLinen = std({ color: 0xb8a995, roughness: 0.96, emissive: 0xffbf88, emissiveIntensity: 0 });
  }
  return M;
}

/* ── the ground ───────────────────────────────────────────────────────── */

const SURFACE = {
  sand: '#d6c19c', grass: '#64824a', gravel: '#c7baa2', paving: '#cdbea2', curb: '#d6d3cb',
  asphalt: '#46484b', poolTile: '#3f8fa0', rubber: '#b0553c', rubber2: '#3d7a66', court: '#2c6a9c', courtOut: '#37794c',
  rough: '#6c8c4c', fairway: '#7fa452', fairway2: '#769b4c', green: '#8cbb5c', fringe: '#7aa653', bunker: '#e4d6b2', bunkerEdge: '#c9bd99', pond: '#3d7f86',
};
const MASK = {
  sand: '#000000', grass: '#0000ff', gravel: '#ff0000', paving: '#ff0000', curb: '#ff0000',
  asphalt: '#00ff00', poolTile: '#000000', rubber: '#000000', rubber2: '#000000', court: '#000000', courtOut: '#000000',
  // Golf: fine grass grain, but no scattered trees (blue under 200 is not "lawn" for planting).
  rough: '#0000c8', fairway: '#0000a0', fairway2: '#0000a0', green: '#000060', fringe: '#000080', bunker: '#000000', bunkerEdge: '#000000', pond: '#000000',
};

function paintGround(q, trees, mask) {
  const G = S.GROUND, W = G.x1 - G.x0, H = G.z1 - G.z0;
  const draw = (ppm, palette, extra, shade) => {
    const c = T.canvas(Math.round(W * ppm), Math.round(H * ppm));
    const ctx = c.getContext('2d');
    ctx.setTransform(ppm, 0, 0, ppm, -G.x0 * ppm, -G.z0 * ppm);
    const paint = (k) => palette[k];
    if (extra) paint.markings = (ctx2) => { extra(ctx2, ppm); shade?.(ctx2, ppm); };
    // The colour picture may be the developer's masterplan (site.js); shadows still go on it.
    if (shade) { paint.photo = true; paint.shade = (ctx2) => shade(ctx2, ppm); }
    S.drawLayout(ctx, paint);
    if (paint.photo && S.MASTERPLAN && S.GROUND_PHOTO) shade?.(ctx, ppm);
    return c;
  };
  const color = draw(q.groundPPM, SURFACE, (ctx, ppm) => {
    S.drawMarkings(ctx);
    // Padel court lines.
    ctx.strokeStyle = 'rgba(245,245,240,0.95)';
    ctx.lineWidth = 0.07;
    for (const c of S.COURTS) {
      const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2;
      ctx.strokeRect(c.x0 + 0.05, c.z0 + 0.05, c.x1 - c.x0 - 0.1, c.z1 - c.z0 - 0.1);
      ctx.beginPath();
      ctx.moveTo(c.x0, cz - 6.95); ctx.lineTo(c.x1, cz - 6.95);
      ctx.moveTo(c.x0, cz + 6.95); ctx.lineTo(c.x1, cz + 6.95);
      ctx.moveTo(cx, cz - 6.95); ctx.lineTo(cx, cz + 6.95);
      ctx.stroke();
    }
  }, (ctx, ppm) => {
    // Soft contact shadow (ambient occlusion) round buildings, walls and big objects.
    ctx.save();
    ctx.fillStyle = 'rgb(40,34,26)';
    ctx.shadowColor = 'rgba(30,24,16,0.5)';
    ctx.shadowBlur = 3.2 * ppm;
    for (const b of S.BUILDINGS) {
      if (b.poly) { ctx.beginPath(); b.poly.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z))); ctx.closePath(); ctx.fill(); }
      else S.turned(ctx, b.x, b.z, b.a, () => ctx.fillRect(b.x - b.w / 2 - 0.3, b.z - b.d / 2 - 0.3, b.w + 0.6, b.d + 0.6));
    }
    if (q.sample) {
      ctx.shadowBlur = 1.6 * ppm;
      for (const v of S.VILLAS) {
        const r = S.villaRect(v, 0, 0, S.VILLA_W, S.VILLA_D);
        S.turned(ctx, v.pivot.x, v.pivot.z, v.rot, () => ctx.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0));
      }
    }
    const cl = S.CLUBHOUSE;
    if (cl) S.turned(ctx, cl.x, cl.z, cl.a, () => ctx.fillRect(cl.x - cl.w / 2, cl.z - cl.d / 2, cl.w, cl.d));
    ctx.shadowBlur = 1.2 * ppm;
    ctx.fillRect(S.WALL.x0 - 0.2, S.WALL.z0 - 0.2, S.WALL.x1 - S.WALL.x0 + 0.4, 0.4);
    ctx.fillRect(S.WALL.x0 - 0.2, S.WALL.z0, 0.4, S.WALL.z1 - S.WALL.z0);
    ctx.fillRect(S.WALL.x1 - 0.2, S.WALL.z0, 0.4, S.WALL.z1 - S.WALL.z0);
    ctx.fillRect(S.WALL.x0, S.WALL.z1 - 0.2, S.WALL.gate[0] - S.WALL.x0, 0.4);
    ctx.fillRect(S.WALL.gate[1], S.WALL.z1 - 0.2, S.WALL.x1 - S.WALL.gate[1], 0.4);
    ctx.restore();
    // Darker ground under tree crowns.
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    for (const t of trees) {
      const r = t.crown;
      const g = ctx.createRadialGradient(t.x, t.z, 0, t.x, t.z, r);
      g.addColorStop(0, 'rgba(120,112,96,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(t.x - r, t.z - r, r * 2, r * 2);
    }
    ctx.restore();
  });
  // On the developer's masterplan the ground keeps its own look: no grass or asphalt grain over it.
  if (S.MASTERPLAN && S.GROUND_PHOTO) { const blank = T.canvas(4, 4); return { color, mask: blank }; }
  return { color, mask };
}

function detailShader(mat, { mask, detail, grain, ground = true }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = { value: detail };
    if (mask) sh.uniforms.uMask = { value: mask };
    if (grain) sh.uniforms.uGrain = { value: grain };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    const body = ground ? `
      vec3 gm = texture2D(uMask, vMapUv).rgb;
      float rest = clamp(1.0 - gm.r - gm.g - gm.b, 0.0, 1.0);
      float dPav = texture2D(uDetail, vWXZ / 1.2).r;
      float dAsp = texture2D(uDetail, vWXZ / 2.7).g;
      float dGrs = texture2D(uDetail, vWXZ / 1.9).b;
      float dGen = texture2D(uDetail, vWXZ / 5.0).a;
      float macro = texture2D(uDetail, vWXZ / 41.0).a;
      float macro2 = texture2D(uDetail, vWXZ / 13.0 + 0.37).a;
      diffuseColor.rgb *= (dPav * gm.r + dAsp * gm.g + dGrs * gm.b + dGen * rest) * 2.0;
      diffuseColor.rgb *= mix(0.86, 1.14, macro);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.14, 1.08, 0.78), gm.b * smoothstep(0.52, 0.68, macro2));
      diffuseColor.rgb *= mix(1.0, mix(0.86, 1.1, macro2), gm.g);
      ${grain ? `
        float pavers = texture2D(uGrain, vWXZ / 3.0).r - 0.5;
        float asphalt = texture2D(uGrain, vWXZ / 5.2).g - 0.5;
        float lawn = texture2D(uGrain, vWXZ / 3.4).b - 0.5;
        float groundGrain = dot(vec3(pavers, asphalt, lawn), gm);
        float closeDetail = 1.0 - smoothstep(38.0, 170.0, length(vViewPosition));
        diffuseColor.rgb *= 1.0 + groundGrain * closeDetail * 1.2;
      ` : ''}
    ` : `
      float dGen = mix(texture2D(uDetail, vWXZ / 5.0).a, 0.5, smoothstep(60.0, 320.0, length(vViewPosition)));
      float macro = texture2D(uDetail, vWXZ / 41.0).a;
      float macro3 = texture2D(uDetail, vWXZ / 190.0).a;
      diffuseColor.rgb *= dGen * 2.0 * mix(0.86, 1.14, macro) * mix(0.9, 1.1, macro3);
    `;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uDetail;\n${mask ? 'uniform sampler2D uMask;' : ''}\n${grain ? 'uniform sampler2D uGrain;' : ''}\nvarying vec2 vWXZ;`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${body}`);
  };
}

/** Corner radius of a drawn pool. */
const poolR = (p) => Math.min(2.5, p.w / 4, p.d / 4);
/** A drawn pool's outline (grown by `grow`), turned. Shape space is (x, -z). */
function poolShape(p, grow = 0) {
  const base = roundedRectShape(p.x, p.z, p.w + grow * 2, p.d + grow * 2, poolR(p) + grow);
  if (!p.a) return base;
  return new THREE.Shape(base.getPoints(12).map((v) => { const [x, z] = S.rotXZ(v.x, -v.y, p.x, p.z, p.a); return new THREE.Vector2(x, -z); }));
}

function makeGround(q, M, trees, detail, maskCanvas, grain) {
  const G = S.GROUND, W = G.x1 - G.x0, H = G.z1 - G.z0;
  const { color, mask } = paintGround(q, trees, maskCanvas);
  const colorTex = T.colorTexture(color, { repeat: false, anisotropy: q.anisotropy });
  colorTex.wrapS = colorTex.wrapT = THREE.ClampToEdgeWrapping;
  const maskTex = new THREE.CanvasTexture(mask);
  maskTex.colorSpace = THREE.NoColorSpace;

  // Ground with holes for the two pools.
  const shape = new THREE.Shape();
  shape.moveTo(G.x0, -G.z0); shape.lineTo(G.x0, -G.z1); shape.lineTo(G.x1, -G.z1); shape.lineTo(G.x1, -G.z0); shape.closePath();
  if (S.CUSTOM) for (const p of S.POOLS) shape.holes.push(toPath(poolShape(p)));
  else {
    const pool = roundedRectShape(S.POOL.x, S.POOL.z, S.POOL.w, S.POOL.d, S.POOL.r);
    const kids = circleShape(S.KIDS_POOL.x, S.KIDS_POOL.z, S.KIDS_POOL.r);
    shape.holes.push(toPath(pool), toPath(kids));
    // The golf green is its own, hilly piece of ground (below); leave a hole for it.
    const GF = S.GOLF, gh = new THREE.Path();
    gh.moveTo(GF.x0, -GF.z0); gh.lineTo(GF.x1, -GF.z0); gh.lineTo(GF.x1, -GF.z1); gh.lineTo(GF.x0, -GF.z1); gh.closePath();
    shape.holes.push(gh);
    const showVilla = q.sample && S.VILLAS.find((v) => v.id === SHOW_VILLA_ID);
    if (showVilla) {
      const p = S.villaLot(showVilla).pool;
      const r = S.villaRect(showVilla, p.px0, p.pz0, p.px1, p.pz1);
      shape.holes.push(toPath(roundedRectShape((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0, r.z1 - r.z0, 0.01)));
    }
  }
  const geo = new THREE.ShapeGeometry(shape, 12);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - G.x0) / W, 1 - (pos.getZ(i) - G.z0) / H);
  const mat = new THREE.MeshStandardMaterial({ map: colorTex, roughness: 0.93 });
  detailShader(mat, { mask: maskTex, detail, grain });
  const ground = new THREE.Mesh(geo, mat);
  ground.receiveShadow = true;
  if (!S.CUSTOM) {
    // Golf: a fine grid lifted by golfHeight, painted with the same ground picture. Its edge is at
    // height 0, so it meets the flat ground with no step. A pond of water sits in the dip.
    const GF = S.GOLF, gw = GF.x1 - GF.x0, gd = GF.z1 - GF.z0;
    const gg = new THREE.PlaneGeometry(gw, gd, Math.round(gw / 0.7), Math.round(gd / 0.7));
    gg.rotateX(-Math.PI / 2);
    gg.translate((GF.x0 + GF.x1) / 2, 0, (GF.z0 + GF.z1) / 2);
    const gp = gg.attributes.position, gu = gg.attributes.uv;
    for (let i = 0; i < gp.count; i++) {
      const x = gp.getX(i), z = gp.getZ(i);
      gp.setY(i, S.golfHeight(x, z));
      gu.setXY(i, (x - G.x0) / W, 1 - (z - G.z0) / H);
    }
    gg.computeVertexNormals();
    const golf = new THREE.Mesh(gg, mat);
    golf.receiveShadow = true; golf.castShadow = true;
    ground.add(golf);
    const pd = GF.pond, wg = new THREE.CircleGeometry(1, 48);
    wg.rotateX(-Math.PI / 2);
    wg.scale(pd.rx + 2, 1, pd.rz + 2);
    const uvw = wg.attributes.uv; for (let i = 0; i < uvw.count; i++) uvw.setXY(i, uvw.getX(i) * (pd.rx + 2) * 2, uvw.getY(i) * (pd.rz + 2) * 2);
    const water = new THREE.Mesh(wg, M.water);
    water.position.set(pd.x, -0.7, pd.z);
    water.renderOrder = 1;
    ground.add(water);
  }

  // Desert beyond, with a hole where the painted ground is.
  const outer = new THREE.Shape();
  outer.moveTo(-3000, 3000); outer.lineTo(3000, 3000); outer.lineTo(3000, -3000); outer.lineTo(-3000, -3000); outer.closePath();
  // The hole is the painted ground plus, for the sample, the highway running out on both sides:
  // the highway then sits in the desert instead of on top of it (two surfaces 2 cm apart flicker).
  const HW = { z0: 200 - 9.25, z1: 200 + 9.25, len: 2000 };
  const pts = S.CUSTOM
    ? [[G.x0, G.z0], [G.x1, G.z0], [G.x1, G.z1], [G.x0, G.z1]]
    : [[G.x0, G.z0], [G.x1, G.z0], [G.x1, HW.z0], [G.x1 + HW.len, HW.z0], [G.x1 + HW.len, HW.z1], [G.x1, HW.z1], [G.x1, G.z1],
      [G.x0, G.z1], [G.x0, HW.z1], [G.x0 - HW.len, HW.z1], [G.x0 - HW.len, HW.z0], [G.x0, HW.z0]];
  const hole = new THREE.Path();
  pts.forEach(([x, z], i) => (i ? hole.lineTo(x, -z) : hole.moveTo(x, -z)));
  hole.closePath();
  outer.holes.push(hole);
  const og = new THREE.ShapeGeometry(outer);
  og.rotateX(-Math.PI / 2);
  const omat = new THREE.MeshStandardMaterial({ color: SURFACE.sand, roughness: 1 });
  detailShader(omat, { detail, ground: false });
  const desert = new THREE.Mesh(og, omat);
  desert.receiveShadow = true;
  // The highway carries on past the painted ground.
  // Its paint matches the painted part: edge lines, lane dashes and the double yellow.
  const PPM = 8, TL = 16, TW = HW.z1 - HW.z0;
  const hc = T.canvas(TL * PPM, Math.round(TW * PPM));
  {
    const x = hc.getContext('2d');
    x.setTransform(PPM, 0, 0, PPM, 0, (TW / 2) * PPM);
    x.fillStyle = SURFACE.asphalt; x.fillRect(0, -TW / 2, TL, TW);
    x.lineWidth = 0.15;
    x.strokeStyle = 'rgba(240,236,222,0.8)';
    x.beginPath(); x.moveTo(0, -8.4); x.lineTo(TL, -8.4); x.moveTo(0, 8.4); x.lineTo(TL, 8.4); x.stroke();
    x.strokeStyle = 'rgba(240,236,222,0.75)';
    x.beginPath(); for (const z of [-4.5, 4.5]) { x.moveTo(1, z); x.lineTo(7, z); x.moveTo(9, z); x.lineTo(15, z); } x.stroke();
    x.strokeStyle = 'rgba(226,182,72,0.9)'; x.lineWidth = 0.12;
    x.beginPath(); x.moveTo(0, -0.15); x.lineTo(TL, -0.15); x.moveTo(0, 0.15); x.lineTo(TL, 0.15); x.stroke();
  }
  const hmap = T.colorTexture(hc, { anisotropy: q.anisotropy });
  hmap.repeat.set(HW.len / TL, 1);
  const hmat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: hmap, roughness: 0.9 });
  detailShader(hmat, { detail, ground: false });
  for (const s of S.CUSTOM ? [] : [-1, 1]) {
    const hg = new THREE.PlaneGeometry(HW.len, HW.z1 - HW.z0); hg.rotateX(-Math.PI / 2);
    const hw = new THREE.Mesh(hg, hmat);
    hw.position.set(s > 0 ? G.x1 + HW.len / 2 : G.x0 - HW.len / 2, 0, (HW.z0 + HW.z1) / 2);
    hw.receiveShadow = true;
    desert.add(hw);
  }
  return { ground, desert, color };
}

/* ── buildings ────────────────────────────────────────────────────────── */

/* ── looks: the developer's own colours, materials, windows and roofs ───── */

const V3 = THREE.Vector3;
/** Texture tile size in metres, by material. */
const TILE = { plaster: 3, stone: 2.4, brick: 1.2, concrete: 3, wood: 2, metal: 3 };
// Glass: tint, metalness, roughness. Less mirror-like than the sample's glass so the tint reads
// as it does in photos instead of reflecting the brown ground.
const GLASS_TINT = { blue: [0x5f8199, 0.3, 0.12], clear: [0x93a9b1, 0.3, 0.1], dark: [0x35414b, 0.3, 0.12], green: [0x5f867b, 0.3, 0.12], bronze: [0x6f5e4a, 0.3, 0.12] };
/** No look chosen: the sample compound's own style. */
const BASE_LOOK = { accentWhere: 'corners', windows: 'punched', balconies: 'some', railing: 'glass', bands: true, fins: 'sparse', roof: 'flat' };

/** Materials for each look (L0wall, L0accent, ...): grey textures tinted with the look's colours. */
function addLookMaterials(M, looks, q) {
  const maps = new Map();
  const map = (kind) => { if (!maps.has(kind)) maps.set(kind, T.colorTexture(T.shadeTexture(kind), { anisotropy: q.anisotropy })); return maps.get(kind); };
  // Metals stay mostly matt: shiny dark metal mirrors the warm ground and reads brown.
  const rough = { plaster: 0.92, stone: 0.78, brick: 0.88, concrete: 0.85, wood: 0.66, metal: 0.5 };
  const surface = (kind, color) => new THREE.MeshStandardMaterial({ color, map: map(kind), roughness: rough[kind] ?? 0.9, metalness: kind === 'metal' ? 0.2 : 0 });
  looks.forEach((l, i) => {
    const k = `L${i}`, [gc, gm, gr] = GLASS_TINT[l.glass] || GLASS_TINT.blue;
    M[`${k}wall`] = surface(l.wallMat, l.wall);
    M[`${k}accent`] = surface(l.accentMat, l.accent);
    M[`${k}trim`] = new THREE.MeshStandardMaterial({ color: l.trim, roughness: 0.7 });
    M[`${k}frame`] = new THREE.MeshStandardMaterial({ color: l.frame, metalness: 0.15, roughness: 0.5 });
    M[`${k}glass`] = new THREE.MeshStandardMaterial({ color: gc, metalness: gm, roughness: gr, envMapIntensity: 1.7 });
    M[`${k}glassLit`] = new THREE.MeshStandardMaterial({ color: gc, metalness: gm, roughness: gr, envMapIntensity: 1.7, emissive: 0xffc98a, emissiveIntensity: 0 });
    M[`${k}pitch`] = new THREE.MeshStandardMaterial({ color: l.roofColor, roughness: 0.82 });
    M[`${k}bars`] = new THREE.MeshStandardMaterial({ color: l.frame, metalness: 0.15, roughness: 0.6, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
  });
}

/** Material keys for a building, villa or clubhouse: its look's, or the sample's (with `wall` as its plaster). */
function keysFor(kind, id, wall) {
  const look = S.lookFor(kind, id), i = look ? S.LOOKS.indexOf(look) : -1;
  if (!look) return { lk: BASE_LOOK, own: false, wall, accent: 'stone', trim: 'trim', frame: 'frame', glass: 'glass', glassLit: 'glassLit', pitch: 'roof', bars: 'mesh', rail: 'rail', fin: 'wood', wallUV: 3, accentUV: 2.4 };
  const k = `L${i}`;
  return {
    lk: look, own: true, wall: `${k}wall`, accent: `${k}accent`, trim: `${k}trim`, frame: `${k}frame`, glass: `${k}glass`, glassLit: `${k}glassLit`,
    pitch: `${k}pitch`, bars: `${k}bars`, rail: 'rail', fin: look.fins === 'metal' ? `${k}frame` : 'wood', wallUV: TILE[look.wallMat] || 3, accentUV: TILE[look.accentMat] || 3,
  };
}

/** A hipped roof over a rectangle, from height y, rising h. */
function hipRoof(x0, x1, z0, z1, y, h) {
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const A = [x0, y, z0], B = [x1, y, z0], C = [x1, y, z1], D = [x0, y, z1];
  const r0 = w >= d ? [x0 + d / 2, y + h, cz] : [cx, y + h, z0 + w / 2], r1 = w >= d ? [x1 - d / 2, y + h, cz] : [cx, y + h, z1 - w / 2];
  const tris = w >= d ? [[A, B, r1], [A, r1, r0], [C, D, r0], [C, r0, r1], [D, A, r0], [B, C, r1]]
    : [[A, B, r0], [B, C, r1], [B, r1, r0], [C, D, r1], [D, A, r0], [D, r0, r1]];
  const pos = [];
  for (let [p, a, b] of tris) {
    // Face every slope outwards.
    const u = [a[0] - p[0], a[1] - p[1], a[2] - p[2]], v = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const m = [(p[0] + a[0] + b[0]) / 3 - cx, (p[2] + a[2] + b[2]) / 3 - cz];
    if (n[0] * m[0] + n[2] * m[1] < 0 || (Math.abs(n[0]) + Math.abs(n[2]) < 1e-9 && n[1] < 0)) [a, b] = [b, a];
    pos.push(...p, ...a, ...b);
  }
  pos.push(...A, ...B, ...C, ...A, ...C, ...D); // the underside of the eaves
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return worldUV(g, 2);
}

/** A balcony railing across the front (at out 1.5) and both sides. */
function railing(P, K, t, y0, bl) {
  const r = K.lk.railing;
  if (r === 'solid') {
    P.box(K.wall, t, y0 + 0.55, 1.49, bl, 1.0, 0.12, K.wallUV);
    for (const s of [-1, 1]) P.box(K.wall, t + s * (bl / 2 - 0.06), y0 + 0.55, 0.78, 0.12, 1.0, 1.45, K.wallUV);
    P.box(K.trim, t, y0 + 1.08, 1.49, bl + 0.04, 0.06, 0.18);
    return;
  }
  const panel = r === 'metal' ? K.bars : K.rail;
  P.box(panel, t, y0 + 0.6, 1.5, bl - 0.1, 1.05, 0.03);
  for (const s of [-1, 1]) P.box(panel, t + s * (bl / 2 - 0.06), y0 + 0.6, 0.78, 0.03, 1.05, 1.45);
  P.box(r === 'metal' ? K.frame : 'metal', t, y0 + 1.13, 1.5, bl - 0.1, 0.05, 0.07);
}

/**
 * One outside wall of an apartment building, built in the wall's own frame `Wm` (x along the
 * wall from its middle, y up, z out of it): parapet, base, floor bands, the look's accents,
 * then bay by bay the lobby, balconies and windows.
 * o = { L, H, fh, ph, floors, long, tower, lobby, ends }.
 */
function facadeWall(P, K, b, o, rand, Wm) {
  const lk = K.lk, { L, H, fh, ph, floors } = o;
  const prev = P.frame;
  P.frame = prev ? prev.clone().multiply(Wm) : Wm;
  const at = (t, y, out) => new V3(t, y, out).applyMatrix4(Wm);
  try {
    const where = lk.accentWhere;
    P.box(where === 'top' ? K.accent : K.trim, 0, H + ph / 2, -0.14, L + 0.1, ph, 0.28, where === 'top' ? K.accentUV : 0);
    P.box(K.trim, 0, H + ph + 0.05, -0.04, L + 0.34, 0.1, 0.48);
    P.box(where === 'none' ? K.trim : K.accent, 0, 0.35, 0.05, L + 0.34, 0.7, 0.12, K.accentUV);
    if (lk.bands || lk.windows === 'curtain') for (let f = 1; f <= floors; f++) P.box(K.trim, 0, f * fh - 0.12, 0.08, L + 0.34, 0.26, 0.16);
    if (where === 'ground') P.box(K.accent, 0, (0.7 + fh - 0.25) / 2, 0.03, L + 0.12, fh - 0.95, 0.06, K.accentUV);
    if (where === 'top' && floors > 1) P.box(K.accent, 0, (floors - 1) * fh + fh / 2, 0.03, L + 0.12, fh, 0.06, K.accentUV);
    const pw = o.ends;
    if (where === 'corners' && L > 2 * pw + 1) for (const s of [-1, 1]) P.box(K.accent, s * (L / 2 - pw / 2 + 0.15), (H + ph) / 2, 0.15 - pw / 2, pw, H + ph, pw, K.accentUV);
    const strip = o.tower && where === 'corners';
    if (strip) P.box(K.accent, 0, (H + ph) / 2, 0.12, 1.0, H + ph, 0.3, K.accentUV);
    const usable = L - 2 * pw - 0.4;
    if (usable < 1.2) return;
    const bays = Math.max(1, Math.round(usable / 4.2)), bw = usable / bays, mid = Math.floor(bays / 2);
    if (where === 'verticals') for (let k = 0; k <= bays; k++) P.box(K.accent, -usable / 2 + bw * k, (H + 0.7) / 2, 0.15, 0.6, H - 0.7, 0.3, K.accentUV);
    const W = lk.windows;
    for (let f = 0; f < floors; f++) {
      const y0 = f * fh;
      for (let k = 0; k < bays; k++) {
        const t = -usable / 2 + bw * (k + 0.5), lit = rand() < 0.42 ? K.glassLit : K.glass;
        if (strip && k === mid && bays % 2 === 1) continue;
        if (f === 0 && o.lobby && k === mid) {
          // Lobby: tall glass doors and a canopy with the building's name.
          const dw = Math.min(bw - 0.4, 3.4);
          P.box(K.frame, t, 1.45, 0.04, dw + 0.16, 2.9, 0.1);
          P.box(K.glassLit, t, 1.4, 0.09, dw, 2.75, 0.06);
          P.box(K.trim, t, 2.95, 1.4, dw + 2.4, 0.5, 2.8);
          P.box('wood', t, 2.69, 1.4, dw + 2.2, 0.03, 2.6);
          const s = at(t, 0, 2.82), n = new V3(0, 0, 1).transformDirection(Wm);
          b.sign = { x: s.x, z: s.z, y: 2.95, nx: n.x, nz: n.z, w: dw + 2.2 };
          continue;
        }
        const bal = f >= 1 && bw > 2.4 && (lk.balconies === 'most' || (lk.balconies === 'some' && o.long && (o.tower ? k === 0 || k === bays - 1 : k % 2 === 0)));
        if (bal) {
          const bl = bw - 0.3, dh = Math.min(2.36, fh - 0.6);
          P.box(K.trim, t, y0 - 0.05, 0.78, bl, 0.24, 1.55);
          railing(P, K, t, y0, bl);
          if (where === 'frames') P.box(K.accent, t, y0 + 0.15 + dh / 2, 0.03, bw - 0.5, dh + 0.5, 0.06, K.accentUV);
          P.box(K.frame, t, y0 + 0.14 + dh / 2, 0.04, bw - 0.96, dh + 0.14, 0.1);
          P.box(lit, t, y0 + 0.12 + dh / 2, 0.08, bw - 1.1, dh, 0.06);
          if (rand() < 0.35) {
            // A planter on some balconies.
            P.box('wood', t + bl / 2 - 0.5, y0 + 0.3, 1.05, 0.6, 0.45, 0.6);
            const p = at(t + bl / 2 - 0.5, 0, 1.05);
            (b.balconyPlants ||= []).push({ x: p.x, y: y0 + 0.65, z: p.z });
          }
          continue;
        }
        if (W === 'curtain' || W === 'ribbon') {
          // Glass from bay to bay: a curtain wall, or one long strip per floor.
          const gh = W === 'curtain' ? fh - 0.4 : 1.6, yc = W === 'curtain' ? y0 + 0.1 + gh / 2 : y0 + 0.95 + gh / 2;
          P.box(K.frame, t, yc, 0.04, bw + 0.01, gh + 0.14, 0.1);
          P.box(lit, t, yc, 0.09, bw - 0.12, gh, 0.06);
          const n = Math.max(1, Math.round(bw / 1.4));
          for (let m = 1; m < n; m++) P.box(K.frame, t - bw / 2 + (bw * m) / n, yc, 0.12, 0.07, gh, 0.06);
          if (W === 'ribbon') P.box(K.trim, t, y0 + 0.9, 0.12, bw + 0.01, 0.07, 0.28);
          continue;
        }
        const tall = W === 'tall';
        const ww = tall ? Math.min(bw - 1.2, 2.4) : Math.min(o.long ? 1.9 : 1.5, bw - 0.5), wh = tall ? Math.min(2.4, fh - 0.7) : 1.95;
        if (ww < 0.6) continue;
        const yc = tall ? y0 + 0.15 + wh / 2 : y0 + 0.9 + wh / 2;
        if (where === 'frames') P.box(K.accent, t, yc, 0.03, ww + 0.6, wh + 0.6, 0.06, K.accentUV);
        P.box(K.frame, t, yc, 0.04, ww + 0.14, wh + 0.14, 0.1);
        P.box(lit, t, yc, 0.08, ww, wh, 0.06);
        if (tall) P.box(lk.railing === 'metal' ? K.bars : K.rail, t, y0 + 0.6, 0.16, ww, 0.9, 0.03);
        else P.box(K.trim, t, y0 + 0.86, 0.12, ww + 0.3, 0.07, 0.28);
        if (lk.fins === 'sparse' ? o.long && k % 4 === 1 : lk.fins !== 'none') {
          for (const s of [-1, 1]) {
            if (lk.fins === 'metal') P.box(K.fin, t + s * (ww / 2 + 0.3), yc, 0.32, 0.08, wh + 0.5, 0.6);
            else P.box('wood', t + s * (ww / 2 + 0.42), y0 + 1.55, 0.1, 0.45, Math.min(2.75, fh - 0.4), 0.12);
          }
        }
      }
    }
  } finally { P.frame = prev; }
}

/** The wall frame for an outside wall: centre (mx, mz), outward normal (nx, nz). */
const wallFrame = (mx, mz, nx, nz) => new THREE.Matrix4().makeBasis(new V3(nz, 0, -nx), new V3(0, 1, 0), new V3(nx, 0, nz)).setPosition(mx, 0, mz);

function addBuilding(P, b, rand) {
  const { x, z, w, d, floors } = b;
  const K = keysFor('apartments', b.look, b.tower || b.id % 2 === 0 ? 'plasterB' : 'plasterA'), lk = K.lk;
  const fh = b.floorH || FH, H = floors * fh, pitched = lk.roof === 'pitched', ph = pitched ? 0.35 : 1.15;
  P.box(K.wall, x, H / 2, z, w, H, d, K.wallUV);
  if (!pitched) P.box('roof', x, H + 0.03, z, w - 0.3, 0.06, d - 0.3, 4);
  for (const side of ['N', 'S', 'E', 'W']) {
    const [nx, nz] = S.sideNormal[side], L = side === 'N' || side === 'S' ? w : d;
    facadeWall(P, K, b, { L, H, fh, ph, floors, long: L >= 25 || b.tower, tower: b.tower, lobby: side === b.entry, ends: lk.accentWhere === 'corners' ? 1.4 : 0.6 }, rand, wallFrame(x + (nx * w) / 2, z + (nz * d) / 2, nx, nz));
  }
  b.H = H;
  if (pitched) {
    P.add(K.pitch, hipRoof(x - w / 2 - 0.5, x + w / 2 + 0.5, z - d / 2 - 0.5, z + d / 2 + 0.5, H + ph, Math.min(5, Math.min(w, d) * 0.28)));
    return;
  }
  // Roof: stair and lift room, solar water heaters, AC units.
  const rw = Math.min(7, w - 5), rd = Math.min(4.6, d - 5);
  P.box(K.wall, x, H + 1.7, z, rw, 3.4, rd, K.wallUV);
  P.box(K.trim, x, H + 3.45, z, rw + 0.3, 0.12, rd + 0.3);
  const ns = w > d;
  for (let k = 0; k < 6; k++) {
    const along = (k - 2.5) * 2.2;
    const sx = x + (ns ? along : (d > w ? -w / 4 : 0)), sz = z + (ns ? d / 4 : along);
    if (Math.abs(sx - x) < rw / 2 + 1.2 && Math.abs(sz - z) < rd / 2 + 1.2) continue;
    const panel = new THREE.BoxGeometry(1.0, 0.05, 1.9);
    panel.rotateX(0.55); panel.translate(sx, H + 0.75, sz + 0.2);
    P.add('solar', panel);
    const tank = new THREE.CylinderGeometry(0.28, 0.28, 1.5, 10);
    tank.rotateZ(Math.PI / 2); tank.translate(sx, H + 1.35, sz - 0.6);
    P.add('white', tank);
    P.box('metal', sx, H + 0.5, sz - 0.2, 0.9, 0.04, 1.8);
  }
  for (let k = 0; k < 5; k++) {
    const ax = x + (rand() - 0.5) * (w - 3), az = z + (rand() - 0.5) * (d - 3);
    if (Math.abs(ax - x) < rw / 2 + 0.8 && Math.abs(az - z) < rd / 2 + 0.8) continue;
    P.box('white', ax, H + 0.4, az, 0.9, 0.65, 0.4);
  }
}

/**
 * A building of any shape, from the outline the developer drew: the walls rise from the outline,
 * with the look's facade along every wall, a parapet and a roof room.
 */
function addPolyBuilding(P, b, rand) {
  const pts = b.poly, floors = b.floors;
  const K = keysFor('apartments', b.look, b.tower || b.id % 2 === 0 ? 'plasterB' : 'plasterA'), lk = K.lk;
  const fh = b.floorH || FH, H = floors * fh, ph = 1.15;
  // The mass: the outline pushed up to the roof (shape space is x, -z).
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const mass = new THREE.ExtrudeGeometry(shape, { depth: H, bevelEnabled: false });
  mass.rotateX(-Math.PI / 2);
  P.add(K.wall, worldUV(mass, K.wallUV));
  const roof = new THREE.ShapeGeometry(shape); roof.rotateX(-Math.PI / 2); roof.translate(0, H + 0.03, 0);
  P.add('roof', worldUV(roof, 4));
  // Which side of each wall is outside.
  const area = pts.reduce((n, p, i) => { const q = pts[(i + 1) % pts.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0);
  const outSign = area > 0 ? -1 : 1;
  let longest = 0, lobbyWall = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > longest) { longest = L; lobbyWall = i; } });
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1.5) return;
    // x along the wall, chosen so (x, up, out) is right-handed and nothing is built mirrored.
    const ux = ((q[0] - p[0]) / L) * outSign, uz = ((q[1] - p[1]) / L) * outSign;
    facadeWall(P, K, b, { L, H, fh, ph, floors, long: L >= 18 || b.tower, tower: false, lobby: i === lobbyWall, ends: lk.accentWhere === 'corners' ? 1.2 : 0.6 }, rand, wallFrame((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, -uz, ux));
  });
  // Stair and lift room on the roof, near the middle of the outline.
  const cx = b.x, cz = b.z;
  if (S.inPoly(cx, cz, pts)) { P.box(K.wall, cx, H + 1.7, cz, Math.min(7, b.w - 5), 3.4, Math.min(4.6, b.d - 5), K.wallUV); P.box(K.trim, cx, H + 3.45, cz, Math.min(7, b.w - 5) + 0.3, 0.12, Math.min(4.6, b.d - 5) + 0.3); }
  b.H = H;
}

/* ── villas ───────────────────────────────────────────────────────────── */

/** A box given in villa plan coordinates (px across, pz back to front) and heights. */
function vbox(P, key, v, px0, pz0, px1, pz1, y0, y1, uv = 0) {
  const r = S.villaRect(v, px0, pz0, px1, pz1);
  return P.box(key, (r.x0 + r.x1) / 2, (y0 + y1) / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0, y1 - y0, r.z1 - r.z0, uv);
}

/** Exterior wall strips around the plan's openings, with a sill and a shadowed room behind the glass. */
function addSampleVillaWalls(P, v, floor, walls, accent, random) {
  const W = S.VILLA_W, D = S.VILLA_D, LV = S.VILLA_LEVELS;
  const base = LV[floor], top = LV[floor + 1] - 0.25;
  for (const { alongX, fixed, end, out } of [
    { alongX: true, fixed: 0, end: W, out: -1 }, { alongX: true, fixed: D, end: W, out: 1 },
    { alongX: false, fixed: 0, end: D, out: -1 }, { alongX: false, fixed: W, end: D, out: 1 },
  ]) {
    const openings = [];
    for (const opening of VILLA_FLOORS[floor].openings) {
      const axis = alongX ? 1 : 0, run = 1 - axis;
      const [a, b] = opening.points;
      if (opening.type === 'opening' || Math.abs(a[axis] - fixed) > 0.01 || Math.abs(b[axis] - fixed) > 0.01) continue;
      openings.push({ opening, start: Math.min(a[run], b[run]), end: Math.max(a[run], b[run]) });
    }
    openings.sort((a, b) => a.start - b.start);
    const strip = (key, a, b, y0, y1, setback = 0, depth = 0.30, uv = 0) => {
      if (b - a < 0.008 || y1 - y0 < 0.008) return;
      const mid = fixed - out * setback;
      if (alongX) vbox(P, key, v, a, mid - depth / 2, b, mid + depth / 2, y0, y1, uv);
      else vbox(P, key, v, mid - depth / 2, a, mid + depth / 2, b, y0, y1, uv);
    };
    const wall = (a, b, y0, y1) => strip(alongX && fixed === D && (a + b) / 2 < 3.6 ? accent : walls, a, b, y0, y1, 0.15, 0.3, 2.4);
    let at = 0;
    for (const { opening, start, end: endOpening } of openings) {
      const tall = opening.type === 'door' || opening.type === 'slide' || opening.tall;
      const low = base + (tall ? 0.025 : opening.small ? 1.44 : 0.81);
      const high = base + (tall ? 2.68 : 2.38);
      wall(at, start, base, top);
      wall(start, endOpening, base, low);
      wall(start, endOpening, high, top);
      strip('frame', start, start + 0.053, low, high, 0.18, 0.08);
      strip('frame', endOpening - 0.053, endOpening, low, high, 0.18, 0.08);
      strip('frame', start, endOpening, low, low + 0.043, 0.18, 0.08);
      strip('frame', start, endOpening, high - 0.047, high, 0.18, 0.08);
      if (opening.entrance) {
        strip('wood', start + 0.045, endOpening - 0.045, low, high - 0.038, 0.21, 0.072, 2);
        strip('bronze', endOpening - 0.16, endOpening - 0.135, base + 0.90, base + 1.63, 0.148, 0.036);
      } else {
        // The recessed window reads as glass, with a mid-tone or shadowed room beyond it.
        strip('interiorGlass', start + 0.046, endOpening - 0.046, low + 0.044, high - 0.044, 0.225, 0.024);
        const lit = random() > 0.62;
        strip(lit ? 'windowLinen' : 'windowShade', start - 0.10, endOpening + 0.10, low - 0.08, high + 0.08, 0.62, 0.04);
        const panes = Math.ceil((endOpening - start) / 1.52);
        for (let pane = 1; pane < panes; pane++) {
          const x = start + (endOpening - start) * pane / panes;
          strip('frame', x - 0.022, x + 0.022, low, high, 0.17, 0.07);
        }
        if (!tall && !opening.small) strip('stone', start - 0.11, endOpening + 0.11, low - 0.075, low, -0.007, 0.32, 2.4);
      }
      at = endOpening;
    }
    wall(at, end, base, top);
  }
  // The floor bands close the shells, and a slab keeps views through upper windows from seeing the roof.
  vbox(P, 'trim', v, 0.15, 0.15, W - 0.15, D - 0.15, base, base + 0.06);
}

function addVilla(P, v, rand, sample) {
  const W = S.VILLA_W, D = S.VILLA_D, LV = S.VILLA_LEVELS;
  const K = keysFor('villas', v.look, v.row === 'A' || v.row === 'C' ? 'plasterA' : 'plasterB'), lk = K.lk;
  const walls = K.wall, wUV = K.wallUV, where = lk.accentWhere, pitched = lk.roof === 'pitched';
  const accent = where === 'none' ? walls : K.accent, aUV = where === 'none' ? wUV : K.accentUV;
  // On a two-storey villa "top" is its crown (parapet and roof room), not half the house.
  const lower = where === 'ground' ? K.accent : walls, upper = walls, crown = where === 'top' ? K.accent : walls;
  const lowerUV = where === 'ground' ? K.accentUV : wUV, upperUV = wUV, crownUV = where === 'top' ? K.accentUV : wUV;
  // Plinth, the two closed storeys and the floor bands between them.
  vbox(P, where === 'none' ? K.trim : K.accent, v, -0.15, -0.15, W + 0.15, D + 0.15, 0, LV[0], K.accentUV);
  if (sample) {
    if (!v.walkable) addSampleVillaWalls(P, v, 0, lower, accent, rand);
    addSampleVillaWalls(P, v, 1, upper, accent, rand);
  } else {
    vbox(P, lower, v, 0, 0, W, D, LV[0], LV[1] - 0.25, lowerUV);
    vbox(P, upper, v, 0, 0, W, D, LV[1], LV[2] - 0.25, upperUV);
  }
  if (lk.bands) {
    vbox(P, K.trim, v, -0.25, -0.25, W + 0.25, D + 0.25, LV[1] - 0.25, LV[1], 0);
    vbox(P, K.trim, v, -0.25, -0.25, W + 0.25, D + 0.25, LV[2] - 0.25, LV[2], 0);
  } else {
    vbox(P, lower, v, 0, 0, W, D, LV[1] - 0.25, LV[1], lowerUV);
    vbox(P, upper, v, 0, 0, W, D, LV[2] - 0.25, LV[2], upperUV);
  }
  // Feature wall (stone in the sample) on the guest-room side of the front.
  if (!sample) vbox(P, accent, v, -0.12, D - 0.02, 3.7, D + 0.14, LV[0], LV[1] - 0.25, aUV);
  if (sample) {
    // Shadow reveals, stone fascia and timber fins add depth to the entry at eye level.
    vbox(P, 'stone', v, -0.18, D - 0.22, W + 0.18, D + 0.8, LV[1] - 0.38, LV[1] + 0.03, 2.4);
    vbox(P, 'wood', v, -0.10, D + 0.05, W + 0.10, D + 0.74, LV[1] - 0.402, LV[1] - 0.38, 1.7);
    for (const x of [5.45, 7.55]) vbox(P, 'stone', v, x, D - 0.02, x + 0.25, D + 0.64, LV[0], LV[1] - 0.38, 2.4);
    for (let x = 3.25; x <= 3.93; x += 0.12) {
      vbox(P, 'wood', v, x, D + 0.15, x + 0.046, D + 0.29, LV[0], LV[1] - 0.39, 2);
    }
    for (let x = 6.25; x <= 7.4; x += 0.15) {
      vbox(P, 'wood', v, x, D + 0.025, x + 0.055, D + 0.20, LV[1] + 0.04, LV[2] - 0.26, 2);
    }
    for (let i = 0; i < 3; i++) {
      const end = D + (3 - i) * 0.29;
      vbox(P, 'stone', v, 5.52, D, 7.61, end, 0, (i + 1) * LV[0] / 3, 2.4);
    }
  }
  // Balcony off the main bedroom.
  vbox(P, K.trim, v, 0, -1.6, 5.6, 0, LV[1] - 0.22, LV[1], 0);
  const rail = lk.railing === 'solid' ? walls : lk.railing === 'metal' ? K.bars : K.rail;
  vbox(P, rail, v, 0.05, -1.6, 5.55, -1.55 + (lk.railing === 'solid' ? 0.1 : 0), LV[1], LV[1] + 1.05, lk.railing === 'solid' ? wUV : 0);
  vbox(P, rail, v, 0.0, -1.6, 0.05 + (lk.railing === 'solid' ? 0.07 : 0), 0, LV[1], LV[1] + 1.05, lk.railing === 'solid' ? wUV : 0);
  vbox(P, rail, v, 5.55 - (lk.railing === 'solid' ? 0.07 : 0), -1.6, 5.6, 0, LV[1], LV[1] + 1.05, lk.railing === 'solid' ? wUV : 0);
  if (pitched) {
    // A hipped tile roof instead of the roof terrace.
    vbox(P, K.trim, v, -0.55, -0.55, W + 0.55, D + 0.55, LV[2] - 0.1, LV[2] + 0.12, 0);
    const r = S.villaRect(v, -0.55, -0.55, W + 0.55, D + 0.55);
    P.add(K.pitch, hipRoof(r.x0, r.x1, r.z0, r.z1, LV[2] + 0.12, 2.5));
  } else {
    // Roof: deck, parapet, the roof room with an overhanging canopy, pergola.
    vbox(P, 'wood', v, 0.25, 0.25, W - 0.25, D - 0.25, LV[2], LV[2] + 0.03, 2);
    vbox(P, crown, v, 0, 0, W, 0.25, LV[2], LV[2] + 1.0, crownUV);
    vbox(P, crown, v, 0, D - 0.25, 3.2, D, LV[2], LV[2] + 1.0, crownUV);
    vbox(P, crown, v, 0, 0, 0.25, D, LV[2], LV[2] + 1.0, crownUV);
    vbox(P, crown, v, W - 0.25, 0, W, 5.6, LV[2], LV[2] + 1.0, crownUV);
    vbox(P, K.trim, v, -0.05, -0.05, W + 0.05, 0.3, LV[2] + 1.0, LV[2] + 1.08);
    vbox(P, K.own ? crown : 'plasterA', v, 3.2, 5.6, W, D, LV[2], LV[2] + 2.85, K.own ? crownUV : 3);
    vbox(P, K.trim, v, 3.0, 4.2, W + 0.2, D + 0.2, LV[2] + 2.85, LV[2] + 3.1);
    vbox(P, 'wood', v, 3.05, 4.25, W + 0.15, 5.6, LV[2] + 2.83, LV[2] + 2.86, 2);
    for (let k = 0; k < 9; k++) vbox(P, 'wood', v, 7 + k * 0.48, 0.6, 7.12 + k * 0.48, 4.2, LV[2] + 2.6, LV[2] + 2.78);
    for (const [px, pz] of [[7, 0.6], [11.1, 0.6]]) vbox(P, 'darkMetal', v, px, pz, px + 0.12, pz + 0.12, LV[2], LV[2] + 2.6);
  }
  // Windows and doors, straight from the floor plans so the outside matches the inside.
  VILLA_FLOORS.forEach((f, li) => {
    if (sample && li < 2) return;
    const y = LV[li];
    for (const o of f.openings) {
      if (o.type === 'opening') continue;
      const [[ax, az], [bx, bz]] = o.points;
      const on = (q) => Math.abs(q) < 0.01;
      let side = null;
      if (on(az) && on(bz)) side = 'back';
      else if (on(az - D) && on(bz - D)) side = 'front';
      else if (on(ax) && on(bx)) side = 'left';
      else if (on(ax - W) && on(bx - W)) side = 'right';
      else if (li === 2 && !pitched) side = on(az - bz) ? 'roomz' : 'roomx'; // the roof room's own walls
      else continue;
      // Roof-room openings on the terrace side face the back (-z); the side window faces left (-x).
      const along = side === 'back' || side === 'front' || side === 'roomz';
      const out = side === 'front' || side === 'right' ? 1 : -1;
      const tall = o.type === 'slide' || o.tall, door = o.type === 'door';
      const y0 = y + (tall || door ? 0.03 : o.small ? 1.45 : 0.85), y1 = y + (tall || door ? 2.45 : 2.3);
      const len = Math.abs(bx - ax) + Math.abs(bz - az);
      const p0 = along ? [Math.min(ax, bx), az] : [ax, Math.min(az, bz)];
      const box = (key, off, depth, inset, ya, yb) => (along
        ? vbox(P, key, v, p0[0] + inset, p0[1] + out * off - depth / 2, p0[0] + len - inset, p0[1] + out * off + depth / 2, ya, yb)
        : vbox(P, key, v, p0[0] + out * off - depth / 2, p0[1] + inset, p0[0] + out * off + depth / 2, p0[1] + len - inset, ya, yb));
      if (li === 2 && pitched) continue;
      if (where === 'frames') box(K.accent, 0, 0.06, -0.35, y0 - 0.3, y1 + 0.3);
      box(K.frame, 0.02, 0.1, -0.07, y0 - 0.07, y1 + 0.07);
      if (o.entrance) {
        box('wood', 0.07, 0.06, 0, y0, y1);
        box(K.trim, 0.8, 1.6, -0.9, y1 + 0.35, y1 + 0.55);
      } else {
        box(rand() < 0.45 ? K.glassLit : K.glass, 0.07, 0.05, 0, y0, y1);
        if (!tall && !door && !o.small) box(K.trim, 0.12, 0.24, -0.12, y0 - 0.1, y0 - 0.04);
      }
    }
  });
  // Low front wall with gaps for the drive and the path.
  const L = S.villaLot(v), fd = D + L.frontDepth - 0.3, sd = L.side;
  for (const [a, b] of [[-sd + 0.2, L.path.px0], [L.path.px1, L.drive.px0], [L.drive.px1, W + sd - 0.2]]) {
    if (b - a <= 0.3) continue;
    vbox(P, accent, v, a, fd - 0.15, b, fd + 0.15, 0, 0.75, aUV);
    if (sample) vbox(P, 'stone', v, a - 0.045, fd - 0.21, b + 0.045, fd + 0.21, 0.73, 0.82, 2.4);
  }
  // Carport canopy over the drive.
  vbox(P, K.trim, v, L.drive.px0 - 0.2, D, L.drive.px1 + 0.2, D + 4.6, 2.7, 2.9);
  vbox(P, 'wood', v, L.drive.px0 - 0.1, D + 0.05, L.drive.px1 + 0.1, D + 4.5, 2.66, 2.7, 2);
  for (const px of [L.drive.px0 - 0.1, L.drive.px1 - 0.02]) vbox(P, 'darkMetal', v, px, D + 4.3, px + 0.12, D + 4.42, 0, 2.7);
  // Pool coping and loungers.
  if (L.pool) {
    const pl = L.pool;
    vbox(P, 'white', v, pl.px0 - 0.4, pl.pz0 - 0.4, pl.px1 + 0.4, pl.pz0, 0, 0.06);
    vbox(P, 'white', v, pl.px0 - 0.4, pl.pz1, pl.px1 + 0.4, pl.pz1 + 0.4, 0, 0.06);
    vbox(P, 'white', v, pl.px0 - 0.4, pl.pz0, pl.px0, pl.pz1, 0, 0.06);
    vbox(P, 'white', v, pl.px1, pl.pz0, pl.px1 + 0.4, pl.pz1, 0, 0.06);
    for (const px of [3.2, 4.4]) {
      if (!v.walkable) { vbox(P, 'white', v, px, -2.9, px + 0.7, -1.2, 0.1, 0.35); continue; }
      vbox(P, 'wood', v, px, -3.04, px + 0.77, -1.09, 0.25, 0.34, 2);
      for (const x of [px + 0.07, px + 0.65]) for (const z of [-2.94, -1.23]) {
        vbox(P, 'wood', v, x, z, x + 0.06, z + 0.07, 0.06, 0.26, 2);
      }
      // Soft cushions with rounded edges, not hard slabs.
      const [sx, sz] = S.villaToWorld(v, px + 0.385, -2.3975);
      const seat = new RoundedBoxGeometry(0.72, 0.09, 1.235, 3, 0.035);
      seat.translate(sx, 0.385, sz);
      P.add('fabric', seat);
      const [x, z] = S.villaToWorld(v, px + 0.385, -1.47);
      const back = new RoundedBoxGeometry(0.72, 0.09, 0.71, 3, 0.035);
      back.rotateX(-S.sideNormal[v.face][1] * 0.51);
      back.translate(x, 0.565, z);
      P.add('fabric', back);
    }
    if (v.walkable) {
      vbox(P, 'poolTile', v, pl.px0, pl.pz0, pl.px1, pl.pz1, -1.25, -1.19, 0.9);
      vbox(P, 'poolTile', v, pl.px0 - 0.07, pl.pz0, pl.px0, pl.pz1, -1.22, 0, 0.9);
      vbox(P, 'poolTile', v, pl.px1, pl.pz0, pl.px1 + 0.07, pl.pz1, -1.22, 0, 0.9);
      vbox(P, 'poolTile', v, pl.px0, pl.pz0 - 0.07, pl.px1, pl.pz0, -1.22, 0, 0.9);
      vbox(P, 'poolTile', v, pl.px0, pl.pz1, pl.px1, pl.pz1 + 0.07, -1.22, 0, 0.9);
      vbox(P, 'stone', v, -0.4, -3.2, W + 0.4, 0, -0.03, 0.06, 2.4);
      vbox(P, 'stone', v, -sd + 0.34, -L.backDepth + 0.34, W + sd - 0.34, -L.backDepth + 0.56, 0, 1.28, 2.4);
      vbox(P, 'wood', v, -0.1, -2.05, 7.55, -0.04, 2.72, 2.88, 1.8);
      vbox(P, 'stone', v, -0.23, -2.24, 7.77, 0.25, 2.88, 3.05, 2.4);
      for (const x of [-0.13, 7.48]) vbox(P, 'frame', v, x, -2.13, x + 0.1, -2.03, 0.06, 2.89);
    }
  }
  // Outdoor sofa on the back terrace.
  vbox(P, 'fabric', v, 8.6, -2.6, 11.4, -1.8, 0.05, 0.5);
}

function addClubhouse(P) {
  const c = S.CLUBHOUSE;
  if (!c) return;
  const h1 = 4.4;
  const K = keysFor('club', c.look, 'plasterA'), upperBox = K.own ? K.wall : 'wood', upperUV = K.own ? K.wallUV : 2;
  P.box(K.own && K.lk.accentWhere === 'none' ? K.trim : K.accent, c.x, 0.15, c.z, c.w + 1.5, 0.3, c.d + 1.5, K.accentUV);
  P.box(K.glassLit, c.x, h1 / 2 + 0.2, c.z, c.w - 1, h1 - 0.2, c.d - 1);
  for (let t = -c.w / 2 + 0.5; t <= c.w / 2 - 0.5; t += 1.6) {
    P.box(K.frame, c.x + t, h1 / 2 + 0.2, c.z - c.d / 2 + 0.5, 0.09, h1 - 0.2, 0.14);
    P.box(K.frame, c.x + t, h1 / 2 + 0.2, c.z + c.d / 2 - 0.5, 0.09, h1 - 0.2, 0.14);
  }
  for (let t = -c.d / 2 + 0.5; t <= c.d / 2 - 0.5; t += 1.6) {
    P.box(K.frame, c.x - c.w / 2 + 0.5, h1 / 2 + 0.2, c.z + t, 0.14, h1 - 0.2, 0.09);
    P.box(K.frame, c.x + c.w / 2 - 0.5, h1 / 2 + 0.2, c.z + t, 0.14, h1 - 0.2, 0.09);
  }
  P.box(K.trim, c.x, h1 + 0.2, c.z, c.w + 4, 0.45, c.d + 4);
  P.box('wood', c.x, h1 - 0.04, c.z, c.w + 3.8, 0.03, c.d + 3.8, 2);
  // Upper floor: wood-clad box with a glass ribbon.
  P.box(upperBox, c.x - 3, h1 + 2.3, c.z, c.w - 10, 3.8, c.d - 2, upperUV);
  P.box(K.glassLit, c.x - 3, h1 + 2.4, c.z + (c.d - 2) / 2 + 0.03, c.w - 12, 2.2, 0.06);
  P.box(K.glassLit, c.x - 3, h1 + 2.4, c.z - (c.d - 2) / 2 - 0.03, c.w - 12, 2.2, 0.06);
  P.box(K.trim, c.x - 3, h1 + 4.35, c.z, c.w - 8, 0.35, c.d);
  // Roof terrace pergola and rail.
  for (let t = 0; t < 8; t++) P.box('wood', c.x + 9 + t * 0.8 - 2.8, h1 + 3.2, c.z, 0.12, 0.25, c.d - 2);
  for (const s of [-1, 1]) for (const e of [-1, 1]) P.box('darkMetal', c.x + 6.2 + (e + 1) * 2.8, h1 + 1.6, c.z + s * (c.d / 2 - 1.5), 0.15, 3, 0.15);
  P.box(K.rail, c.x + 9, h1 + 0.95, c.z + c.d / 2 + 1.9, 13, 1.05, 0.04);
  P.box(K.rail, c.x + 9, h1 + 0.95, c.z - c.d / 2 - 1.9, 13, 1.05, 0.04);
}

function addPools(group, M) {
  const add = (geo, mat, cast = false) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.castShadow = cast; group.add(m); return m; };
  const basin = (shape, depth) => {
    const walls = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 16 });
    walls.rotateX(-Math.PI / 2); walls.translate(0, -depth, 0);
    worldUV(walls, 1);
    add(walls, [M.hidden, M.poolTile]);
    const floor = new THREE.ShapeGeometry(shape, 16); floor.rotateX(-Math.PI / 2); floor.translate(0, -depth + 0.01, 0);
    worldUV(floor, 1);
    add(floor, M.poolTile);
    const water = new THREE.ShapeGeometry(shape, 16); water.rotateX(-Math.PI / 2); water.translate(0, -0.14, 0);
    const pos = water.attributes.position, uv = water.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i), pos.getZ(i));
    const wm = add(water, M.water);
    wm.renderOrder = 2;
  };
  // White stone coping round a pool.
  const coping = (outer, inner) => {
    outer.holes.push(toPath(inner));
    const g = new THREE.ExtrudeGeometry(outer, { depth: 0.06, bevelEnabled: false, curveSegments: 16 });
    g.rotateX(-Math.PI / 2);
    add(g, M.white);
  };
  if (S.CUSTOM) {
    for (const p of S.POOLS) {
      basin(poolShape(p), Math.min(p.w, p.d) < 6 ? 0.6 : 1.6);
      coping(poolShape(p, 0.5), poolShape(p));
    }
    return;
  }
  basin(roundedRectShape(S.POOL.x, S.POOL.z, S.POOL.w, S.POOL.d, S.POOL.r), 1.6);
  basin(circleShape(S.KIDS_POOL.x, S.KIDS_POOL.z, S.KIDS_POOL.r), 0.6);
  coping(roundedRectShape(S.POOL.x, S.POOL.z, S.POOL.w + 1, S.POOL.d + 1, S.POOL.r + 0.5), roundedRectShape(S.POOL.x, S.POOL.z, S.POOL.w, S.POOL.d, S.POOL.r));
  coping(circleShape(S.KIDS_POOL.x, S.KIDS_POOL.z, S.KIDS_POOL.r + 0.5), circleShape(S.KIDS_POOL.x, S.KIDS_POOL.z, S.KIDS_POOL.r));
}

/** Editor layouts: loungers by each pool, courts, the playground, the roundabout fountain. */
function addCustomParkThings(P) {
  const lounger = (x, z, facing) => {
    P.box('white', x, 0.25, z, 0.72, 0.12, 1.4);
    const back = new THREE.BoxGeometry(0.72, 0.1, 0.7);
    back.rotateX(facing * 0.75); back.translate(x, 0.48, z - facing * 0.75);
    P.add('white', back);
  };
  for (const p of S.POOLS) {
    if (p.w < 8) continue;
    P.turned(p.x, p.z, p.a, () => { for (let x = p.x - p.w / 2 + 1.2; x <= p.x + p.w / 2 - 1.2; x += 2.4) lounger(x, p.z - p.d / 2 - 2.1, -1);
    for (let x = p.x - p.w / 2 + 2; x <= p.x + p.w / 2 - 2; x += 4.8) {
      P.box('metal', x, 1.2, p.z - p.d / 2 - 3, 0.05, 2.4, 0.05);
      const top = new THREE.ConeGeometry(1.5, 0.45, 8); top.translate(x, 2.45, p.z - p.d / 2 - 3);
      P.add('fabric', top);
    } });
  }
  for (const c of S.COURTS) {
    const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2, L = c.z1 - c.z0, Wd = c.x1 - c.x0;
    for (const z of [c.z0, c.z1]) P.box('rail', cx, 1.5, z, Wd, 3, 0.05);
    for (const x of [c.x0, c.x1]) {
      P.box('mesh', x, 2, cz, 0.02, 4, L - 4);
      for (let t = 0; t <= L; t += 2.5) P.box('darkMetal', x, 2, c.z0 + t, 0.08, 4, 0.08);
    }
    P.box('net', cx, 0.45, cz, Wd, 0.9, 0.03);
  }
  if (S.PLAYGROUND) {
    const G = S.PLAYGROUND, px = (G.x0 + G.x1) / 2, pz = (G.z0 + G.z1) / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.box('teal', px + 4 + sx * 1.2, 1.6, pz + sz * 1.2, 0.14, 3.2, 0.14);
    P.box('wood', px + 4, 1.5, pz, 2.6, 0.12, 2.6);
    const roof = new THREE.ConeGeometry(2.1, 1.1, 4); roof.rotateY(Math.PI / 4); roof.translate(px + 4, 3.75, pz);
    P.add('red', roof);
    const slide = new THREE.BoxGeometry(0.8, 0.08, 3.6); slide.rotateX(0.42); slide.translate(px + 4, 0.8, pz + 2.9);
    P.add('yellow', slide);
    for (const s of [-1, 1]) { const a = new THREE.CylinderGeometry(0.06, 0.06, 2.8, 6); a.rotateZ(s * 0.25); a.translate(px - 4 + s * 1.7, 1.35, pz); P.add('teal', a); }
    P.box('teal', px - 4, 2.65, pz, 3.8, 0.1, 0.1);
  }
  const R = S.ROUNDABOUT;
  if (R) {
    const ring = new THREE.CylinderGeometry(4.6, 4.8, 0.65, 48, 1, true); ring.translate(R.x, 0.32, R.z);
    P.add('stone', worldUV(ring, 2.4));
    const plinth = new THREE.CylinderGeometry(1.1, 1.3, 1.2, 24); plinth.translate(R.x, 0.6, R.z);
    P.add('stone', worldUV(plinth, 2.4));
    const obelisk = new THREE.CylinderGeometry(0.18, 0.55, 6.5, 4); obelisk.rotateY(Math.PI / 4); obelisk.translate(R.x, 4.45, R.z);
    P.add('bronze', obelisk);
  }
}

function addParkThings(P, rand) {
  if (S.CUSTOM) return addCustomParkThings(P);
  // Sun loungers and parasols along the pool.
  const lounger = (x, z, facing) => {
    P.box('white', x, 0.25, z, 0.72, 0.12, 1.4);
    P.box('white', x - 0.3, 0.12, z, 0.06, 0.24, 1.3);
    P.box('white', x + 0.3, 0.12, z, 0.06, 0.24, 1.3);
    const back = new THREE.BoxGeometry(0.72, 0.1, 0.7);
    back.rotateX(facing * 0.75); back.translate(x, 0.48, z - facing * 0.75);
    P.add('white', back);
  };
  for (let x = -12; x <= 12; x += 2.4) lounger(x, -50.6, -1);
  for (let x = -6; x <= 14; x += 2.4) lounger(x, -29.6, 1);
  for (let x = -10.8; x <= 13; x += 4.8) {
    for (const z of [-51.5, -28.8]) {
      P.box('metal', x, 1.2, z, 0.05, 2.4, 0.05);
      const top = new THREE.ConeGeometry(1.5, 0.45, 8);
      top.translate(x, 2.45, z);
      P.add('fabric', top);
    }
  }
  // Benches along the promenade.
  for (let z = -18; z <= 16; z += 8.5) for (const s of [-1, 1]) {
    P.box('wood', s * 3.8, 0.45, z, 0.5, 0.08, 1.8);
    P.box('darkMetal', s * 3.8, 0.22, z - 0.7, 0.45, 0.44, 0.08);
    P.box('darkMetal', s * 3.8, 0.22, z + 0.7, 0.45, 0.44, 0.08);
  }
  // Padel courts: glass ends, mesh sides, net.
  for (const c of S.COURTS) {
    const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2, L = c.z1 - c.z0, Wd = c.x1 - c.x0;
    for (const z of [c.z0, c.z1]) P.box('rail', cx, 1.5, z, Wd, 3, 0.05);
    for (const x of [c.x0, c.x1]) {
      P.box('mesh', x, 2, cz, 0.02, 4, L - 4);
      for (let t = 0; t <= L; t += 2.5) P.box('darkMetal', x, 2, c.z0 + t, 0.08, 4, 0.08);
    }
    P.box('net', cx, 0.45, cz, Wd, 0.9, 0.03);
  }
  // Playground: climbing frame, slide, swings.
  const px = -27, pz = -10;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.box('teal', px + 4 + sx * 1.2, 1.6, pz + sz * 1.2, 0.14, 3.2, 0.14);
  P.box('wood', px + 4, 1.5, pz, 2.6, 0.12, 2.6);
  const roof = new THREE.ConeGeometry(2.1, 1.1, 4); roof.rotateY(Math.PI / 4); roof.translate(px + 4, 3.75, pz);
  P.add('red', roof);
  const slide = new THREE.BoxGeometry(0.8, 0.08, 3.6); slide.rotateX(0.42); slide.translate(px + 4, 0.8, pz + 2.9);
  P.add('yellow', slide);
  for (const s of [-1, 1]) {
    const a = new THREE.CylinderGeometry(0.06, 0.06, 2.8, 6); a.rotateZ(s * 0.25); a.translate(px - 4 + s * 1.7, 1.35, pz);
    P.add('teal', a);
  }
  P.box('teal', px - 4, 2.65, pz, 3.8, 0.1, 0.1);
  for (const s of [-0.7, 0.7]) { P.box('darkMetal', px - 4 + s, 1.7, pz, 0.02, 1.9, 0.02); P.box('red', px - 4 + s, 0.65, pz, 0.5, 0.05, 0.25); }
  // Fountain with a bronze sculpture in the roundabout.
  const R = S.ROUNDABOUT;
  const ring = new THREE.CylinderGeometry(4.6, 4.8, 0.65, 48, 1, true); ring.translate(R.x, 0.32, R.z);
  P.add('stone', worldUV(ring, 2.4));
  const lip = new THREE.TorusGeometry(4.65, 0.18, 6, 48); lip.rotateX(Math.PI / 2); lip.translate(R.x, 0.65, R.z);
  P.add('white', lip);
  const plinth = new THREE.CylinderGeometry(1.1, 1.3, 1.2, 24); plinth.translate(R.x, 0.6, R.z);
  P.add('stone', worldUV(plinth, 2.4));
  const obelisk = new THREE.CylinderGeometry(0.18, 0.55, 6.5, 4); obelisk.rotateY(Math.PI / 4); obelisk.translate(R.x, 4.45, R.z);
  P.add('bronze', obelisk);
}

function addGateAndWall(P, rand) {
  const W = S.WALL, h = W.h;
  const wallRun = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, horiz = z0 === z1;
    P.box('plasterB', cx, h / 2, cz, horiz ? len : 0.35, h, horiz ? 0.35 : len, 3);
    P.box('trim', cx, h + 0.06, cz, horiz ? len : 0.5, 0.12, horiz ? 0.5 : len);
    const n = Math.round(len / 8);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      P.box('stone', x0 + (x1 - x0) * t, (h + 0.35) / 2, z0 + (z1 - z0) * t, 0.75, h + 0.35, 0.75, 2.4);
    }
  };
  wallRun(W.x0, W.z0, W.x1, W.z0);
  wallRun(W.x0, W.z0, W.x0, W.z1);
  wallRun(W.x1, W.z0, W.x1, W.z1);
  wallRun(W.x0, W.z1, W.gate[0], W.z1);
  wallRun(W.gate[1], W.z1, W.x1, W.z1);
  // Gate canopy over both lanes, gatehouse on the median, barriers.
  const g = S.GATE.canopy, gz = S.GATE.z, gx = S.GATE.x || 0;
  for (const x of [-11.3, 11.3, -1.6, 1.6]) for (const z of [gz - 3.6, gz + 3.6]) P.box('stone', gx + x, g.h / 2, z, 0.9, g.h, 0.9, 2.4);
  P.box('trim', gx, g.h + 0.4, gz, g.w, 0.8, g.d);
  P.box('wood', gx, g.h - 0.02, gz, g.w - 0.4, 0.04, g.d - 0.4, 2);
  P.box('glassLit', gx, 1.4, gz, 2.4, 2.6, 4.2);
  P.box('plasterA', gx, 2.85, gz, 2.8, 0.3, 4.6, 3);
  for (const s of [-1, 1]) {
    P.box('white', gx + s * 2.6, 0.55, gz + s * 2.4, 0.35, 1.1, 0.35);
    P.box('red', gx + s * 5.7, 1.0, gz + s * 2.4, 6.2, 0.1, 0.1);
  }
  // Name walls outside the gate.
  for (const s of [-1, 1]) {
    P.box('stone', gx + s * 26, 1.3, gz + 8, 18, 2.6, 0.9, 2.4);
    P.box('trim', gx + s * 26, 2.65, gz + 8, 18.3, 0.1, 1.0);
  }
}

/* ── trees and planting ───────────────────────────────────────────────── */

function radialNormals(g, cx, cy, cz, blendUp = 0.25) {
  const p = g.attributes.position, n = g.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - cx, (p.getY(i) - cy) + blendUp, p.getZ(i) - cz).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
}

function broadleafGeometry(seed) {
  const rand = T.rng(seed);
  const parts = [];
  const t = new THREE.CylinderGeometry(0.13, 0.24, 3.4, 7); t.translate(0, 1.7, 0); parts.push(t);
  for (let k = 0; k < 4; k++) {
    const b = new THREE.CylinderGeometry(0.05, 0.11, 2, 5); b.translate(0, 1, 0); b.rotateZ(0.55 + rand() * 0.3); b.rotateY(k * 1.6 + rand()); b.translate(0, 2.9, 0);
    parts.push(b);
  }
  const trunk = mergeGeometries(parts);
  const cards = [];
  const c = new THREE.Vector3(0, 4.8, 0);
  for (let i = 0; i < 64; i++) {
    const u = rand() * Math.PI * 2, v = Math.acos(2 * rand() - 1), r = 0.55 + 0.45 * Math.sqrt(rand());
    const px = Math.sin(v) * Math.cos(u) * 2.5 * r, py = Math.cos(v) * 1.8 * r, pz = Math.sin(v) * Math.sin(u) * 2.5 * r;
    const g = new THREE.PlaneGeometry(1.8, 1.8);
    g.rotateX(rand() * Math.PI); g.rotateY(rand() * Math.PI * 2); g.rotateZ(rand() * Math.PI);
    g.translate(px, c.y + py, pz);
    cards.push(g);
  }
  const leaves = mergeGeometries(cards);
  radialNormals(leaves, 0, c.y - 0.6, 0, 0.4);
  return { trunk, leaves };
}

function shrubGeometry(seed) {
  const rand = T.rng(seed);
  const cards = [];
  for (let i = 0; i < 16; i++) {
    const g = new THREE.PlaneGeometry(0.8, 0.8);
    g.rotateX(rand() * Math.PI); g.rotateY(rand() * Math.PI * 2);
    g.translate((rand() - 0.5) * 0.8, 0.45 + rand() * 0.35, (rand() - 0.5) * 0.8);
    cards.push(g);
  }
  const g = mergeGeometries(cards);
  radialNormals(g, 0, 0.1, 0, 0.5);
  return g;
}

function palmGeometry(seed, h = 9, makeCrown) {
  const rand = T.rng(seed);
  const bend = 0.5 + rand() * 0.6;
  const trunk = new THREE.CylinderGeometry(0.19, 0.3, h, 9, 14);
  trunk.translate(0, h / 2, 0);
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + bend * (y / h) ** 2); }
  trunk.computeVertexNormals();
  const top = new THREE.Vector3(bend, h, 0);
  const boot = new THREE.CylinderGeometry(0.42, 0.25, 0.9, 9); boot.translate(top.x, h - 0.1, 0);
  const trunkAll = mergeGeometries([trunk, boot]);
  if (makeCrown) return { trunk: trunkAll, crown: makeCrown(seed, h) };
  const fronds = [];
  const N = 17;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2 + rand() * 0.3;
    const e0 = k % 3 === 0 ? 0.75 : k % 3 === 1 ? 0.35 : 0.05;
    const Lf = 3.4 + rand() * 0.8, droop = 1.3 + rand() * 0.6, seg = 12, width = 1.5;
    const pos = [], uv = [], idx = [];
    const dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz, pz = dx;
    for (let s = 0; s <= seg; s++) {
      const t = s / seg;
      const hd = t * Lf * Math.cos(e0), vy = t * Lf * Math.sin(e0) - droop * t * t * Lf * 0.45;
      const cx = top.x + dx * hd, cy = top.y + vy + 0.2, cz = top.z + dz * hd;
      const wdt = width * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.3 + 0.1) * Math.PI * 0.95)) * 0.5;
      const fold = 0.18 * wdt;
      pos.push(cx - px * wdt, cy - fold, cz - pz * wdt, cx + px * wdt, cy - fold, cz + pz * wdt);
      uv.push(0, t, 1, t);
      if (s < seg) { const i = s * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) { const ny = Math.abs(n.getY(i)); n.setXYZ(i, n.getX(i) * 0.4, 0.6 + ny * 0.4, n.getZ(i) * 0.4); }
    fronds.push(g);
  }
  const crown = mergeGeometries(fronds);
  crown.normalizeNormals();
  return { trunk: trunkAll, crown };
}

function instanced(geo, mat, list, { colors, cast = true } = {}) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const o = new THREE.Object3D();
  list.forEach((t, i) => {
    o.position.set(t.x, t.y || 0, t.z);
    o.rotation.set(0, t.rot || 0, 0);
    o.scale.setScalar(t.s || 1);
    if (t.sy) o.scale.y = t.sy;
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    if (colors) m.setColorAt(i, colors(t, i));
  });
  m.count = list.length;
  m.castShadow = cast;
  m.receiveShadow = true;
  m.frustumCulled = false;
  return m;
}

function plantVillaBorders(villas, density) {
  const random = T.rng(95);
  const patches = [];
  for (const villa of villas) {
    const L = S.villaLot(villa);
    for (const [left, right] of [[0.25, 4.9], [7.9, 9.1]]) {
      const count = Math.ceil((right - left) * 2.1 * density);
      for (let i = 0; i < count; i++) {
        const px = THREE.MathUtils.lerp(left, right, (i + 0.2 + random() * 0.6) / count);
        const pz = S.VILLA_D + L.frontDepth - (1.32 + random() * 0.9);
        const [x, z] = S.villaToWorld(villa, px, pz);
        const [wx, wz] = S.rotXZ(x, z, villa.pivot.x, villa.pivot.z, villa.rot);
        patches.push({ x: wx, z: wz, rot: random() * Math.PI * 2, s: 0.65 + random() * 0.75 });
      }
    }
  }
  return patches;
}

/** Decide where every tree, shrub, lamp and parked car goes. */
function planPlanting(maskCanvas, q, rand) {
  const G = S.GROUND, ppm = q.maskPPM;
  const mctx = maskCanvas.getContext('2d');
  const md = mctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  const at = (x, z) => {
    const px = Math.floor((x - G.x0) * ppm), pz = Math.floor((z - G.z0) * ppm);
    if (px < 0 || pz < 0 || px >= maskCanvas.width || pz >= maskCanvas.height) return [0, 0, 0];
    const i = (pz * maskCanvas.width + px) * 4;
    return [md[i], md[i + 1], md[i + 2]];
  };
  const isGrass = (x, z, r = 0) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([a, b]) => at(x + a, z + b)[2] > 200);
  const inBuilding = (x, z, m = 0) => S.BUILDINGS.some((b) => S.inBuildingFoot(b, x, z, m))
    || S.VILLAS.some((v) => { const [lx, lz] = S.unrotXZ(x, z, v.pivot.x, v.pivot.z, v.rot); return lx > v.lot.x0 - 0.5 && lx < v.lot.x1 + 0.5 && lz > Math.min(v.lot.front, v.lot.back) - 0.5 && lz < Math.max(v.lot.front, v.lot.back) + 0.5; });
  const inRect = (x, z, r, m = 0) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;
  const poolRect = (p) => ({ x0: p.x - p.w / 2 - 4, x1: p.x + p.w / 2 + 4, z0: p.z - p.d / 2 - 4, z1: p.z + p.d / 2 + 4 });
  const busy = (x, z, m) => inBuilding(x, z, m) || (S.POOL_DECK && inRect(x, z, S.POOL_DECK, 1)) || S.COURTS.some((c) => inRect(x, z, c, 1.5)) || (S.PLAYGROUND && inRect(x, z, S.PLAYGROUND, 1))
    || S.POOLS.some((p) => S.inTurnedRect(x, z, p.x, p.z, p.w / 2 + 4, p.d / 2 + 4, p.a, 1))
    || (S.CLUBHOUSE && S.inTurnedRect(x, z, S.CLUBHOUSE.x, S.CLUBHOUSE.z, S.CLUBHOUSE.w / 2 + 4, S.CLUBHOUSE.d / 2 + 4, S.CLUBHOUSE.a))
    || (S.ROUNDABOUT && Math.hypot(x - S.ROUNDABOUT.x, z - S.ROUNDABOUT.z) < S.ROUNDABOUT.r + 6);
  const gx = S.GATE.x || 0, gz = S.GATE.z;

  const broad = [], palms = [], shrubs = [], flowers = [], lamps = [], cars = [];
  const placed = [];
  const free = (x, z, d) => placed.every((p) => Math.hypot(p.x - x, p.z - z) > d);
  const addBroad = (x, z, s = 0.85 + rand() * 0.4) => { broad.push({ x, z, rot: rand() * 6.28, s, crown: 2.6 * s }); placed.push({ x, z }); };
  const addPalm = (x, z, s = 0.9 + rand() * 0.45, tall = false) => { palms.push({ x, z, rot: rand() * 6.28, s, tall, crown: 2.6 * s }); placed.push({ x, z }); };

  const segs = S.roadSegments();
  // A point on another road's carriageway (a street running into the highway): nothing stands there.
  const onRoad = (x, z, self) => segs.some((o) => {
    if (o === self || !o.a || !o.b) return false;
    const dx = o.b[0] - o.a[0], dz = o.b[1] - o.a[1], L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - o.a[0]) * dx + (z - o.a[1]) * dz) / L2));
    return Math.hypot(x - (o.a[0] + t * dx), z - (o.a[1] + t * dz)) < o.w / 2 + 0.8;
  });
  for (const seg of segs) {
    const off = seg.w / 2;
    for (const p of S.along(seg, 13, 6.5)) {
      for (const side of [-1, 1]) {
        const nx = -p.dz * side, nz = p.dx * side;
        const x = p.x + nx * (off + 1.6), z = p.z + nz * (off + 1.6);
        if (S.nearJunction(x, z, 13) || inBuilding(x, z, 3.5) || onRoad(x, z, seg)) continue;
        if (seg.oneWay && Math.abs(x) < 3) continue;
        if (Math.abs(x - gx) < 16 && z > gz - 10 && z < gz + 12) continue;
        if (seg.outside) { if (rand() < 0.6) addPalm(x, z, 1.1 + rand() * 0.3, true); continue; }
        if (seg.villa) continue;
        if (!free(x, z, 6)) continue;
        if (seg.ring && side === (seg.ring === 'N' || seg.ring === 'E' ? -1 : 1)) addPalm(x, z); else addBroad(x, z, 0.75 + rand() * 0.3);
      }
    }
    // Street lamps near the curb, every 26 m.
    for (const [i, p] of S.along(seg, q.sample && seg.villa ? 23 : 26, 2).entries()) {
      const sides = q.sample && seg.villa ? [i % 2 ? -1 : 1] : seg.outside ? [-1, 1] : [1, -1];
      for (const side of sides) {
        if (seg.oneWay && ((seg.id === 'blvdW' && side === 1) || (seg.id === 'blvdE' && side === -1))) continue;
        const nx = -p.dz * side, nz = p.dx * side;
        const x = p.x + nx * (off + 0.6), z = p.z + nz * (off + 0.6);
        if (S.nearJunction(x, z, 9) || (Math.abs(x - gx) < 16 && z > gz - 8 && z < gz + 8) || onRoad(x, z, seg)) continue;
        lamps.push({ x, z, rot: Math.atan2(nz, -nx) });
      }
    }
    // Parked cars along the curb of the inner streets and the ring.
    if (!seg.outside && !seg.oneWay && !seg.villa) {
      for (const p of S.along(seg, 6.2, 3)) {
        for (const side of seg.ring ? [seg.ring === 'N' || seg.ring === 'E' ? 1 : -1] : [-1, 1]) {
          const nx = -p.dz * side, nz = p.dx * side;
          const x = p.x + nx * (off - 1.15), z = p.z + nz * (off - 1.15);
          if (S.nearJunction(x, z, 15) || rand() > 0.55) continue;
          cars.push({ x, z, rot: Math.atan2(-p.dz, p.dx) + (rand() < 0.5 ? Math.PI : 0) });
        }
      }
    }
  }
  // Villa gardens: hedges on the lot lines, a tree out front and one in the back garden, the family car.
  for (const v of S.VILLAS) {
    const L = S.villaLot(v);
    // Everything here is placed on the villa's own (unturned) lot, then turned with its row.
    const at = (o) => { const [x, z] = S.villaPoint(v, o.x, o.z); o.x = x; o.z = z; if (o.rot != null && v.rot) o.rot -= v.rot; return o; };
    const shrubs0 = shrubs.length, flowers0 = flowers.length, cars0 = cars.length, broad0 = broad.length, palms0 = palms.length, placed0 = placed.length;
    const zf = v.lot.front, zb = v.lot.back, dz = Math.sign(zb - zf);
    for (const x of [v.lot.x0 + 0.5, v.lot.x1 - 0.5]) {
      for (let z = zf + dz * 0.8; dz > 0 ? z < zb - 0.4 : z > zb + 0.4; z += dz * 1.1) shrubs.push({ x: x + (rand() - 0.5) * 0.2, z, rot: rand() * 6.28, s: 1.25 + rand() * 0.3, sy: 1.6 });
    }
    for (let x = v.lot.x0 + 1; x < v.lot.x1 - 1; x += 1.1) shrubs.push({ x, z: zb - dz * 0.6, rot: rand() * 6.28, s: 1.2 + rand() * 0.3, sy: 1.5 });
    const [fx, fz] = S.villaToWorld(v, 2.2, S.VILLA_D + L.frontDepth * 0.5);
    const palm = rand() < (q.sample ? 0.67 : 0.5);
    (palm || (q.sample && v.id === SHOW_VILLA_ID) ? addPalm : addBroad)(fx, fz);
    const [bx, bz] = S.villaToWorld(v, v.pool ? 12.2 : 1.6, -L.backDepth + 2.4);
    if (L.backDepth > 6) (rand() < 0.5 ? addPalm : addBroad)(bx, bz);
    for (let px = 0.4; px < 5.6; px += 0.9) { const [x, z] = S.villaToWorld(v, px, S.VILLA_D + 0.7); flowers.push({ x, z, rot: rand() * 6.28, s: 0.8 }); }
    if (rand() < 0.8) {
      const [cx, cz] = S.villaToWorld(v, (L.drive.px0 + L.drive.px1) / 2, S.VILLA_D + 2.6);
      cars.push({ x: cx, z: cz, rot: Math.PI / 2 + (rand() < 0.5 ? Math.PI : 0) });
    }
    if (v.rot) for (const [list, from] of [[shrubs, shrubs0], [flowers, flowers0], [cars, cars0], [broad, broad0], [palms, palms0], [placed, placed0]]) for (let k = from; k < list.length; k++) if (list !== placed || !list[k].moved) { at(list[k]); list[k].moved = true; }
  }
  // Tall palms down the boulevard median, and round the roundabout.
  if (!S.CUSTOM) for (let z = 52; z < 186; z += 9) if (Math.abs(z - 110) > 7 && S.inMedian(z, 2)) addPalm(0, z, 1.25 + rand() * 0.25, true);
  if (S.ROUNDABOUT && !S.CUSTOM) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; addPalm(S.ROUNDABOUT.x + Math.cos(a) * 5.6, S.ROUNDABOUT.z + Math.sin(a) * 5.6, 0.95); }
  // A green screen of trees inside the wall.
  const W = S.WALL;
  for (let t = W.x0 + 4; t <= W.x1 - 4; t += 6.5) {
    if (free(t, W.z0 + 5, 4)) addBroad(t, W.z0 + 5 + rand(), 0.9 + rand() * 0.3);
    if (Math.abs(t - gx) > 18 && free(t, W.z1 - 5, 4)) addBroad(t, W.z1 - 5 - rand(), 0.9 + rand() * 0.3);
  }
  for (let t = W.z0 + 10; t <= W.z1 - 10; t += 6.5) {
    for (const x of [W.x0 + 5, W.x1 - 5]) if (free(x, t, 4)) addBroad(x + (rand() - 0.5), t, 0.9 + rand() * 0.3);
  }
  if (S.CUSTOM) {
    // Editor layouts: palms round each pool deck, then trees and shrubs on every lawn inside the wall.
    for (const p of S.POOLS) {
      const D = poolRect(p);
      for (let x = D.x0; x <= D.x1; x += 7) for (const z of [D.z0 - 1.5, D.z1 + 1.5]) if (isGrass(x, z, 0.8) && free(x, z, 4)) addPalm(x, z);
    }
    // On the developer's own masterplan, 3D trees are optional (it often has its own planting).
    const area = S.MASTERPLAN && S.MASTERPLAN.trees === false ? 0 : (W.x1 - W.x0) * (W.z1 - W.z0);
    for (const [n, tree] of [[area / 420, true], [area / 260, false]]) {
      let tries = 0, made = 0;
      while (made < n * q.trees && tries++ < n * 12) {
        const x = W.x0 + 6 + rand() * (W.x1 - W.x0 - 12), z = W.z0 + 6 + rand() * (W.z1 - W.z0 - 12);
        if (tree) {
          if (!isGrass(x, z, 1.8) || busy(x, z, 4) || !free(x, z, 6.5)) continue;
          if (rand() < 0.3) addPalm(x, z); else addBroad(x, z);
        } else {
          if (!isGrass(x, z, 1) || busy(x, z, 2)) continue;
          (rand() < 0.25 ? flowers : shrubs).push({ x, z, rot: rand() * 6.28, s: 0.8 + rand() * 0.8 });
        }
        made++;
      }
    }
  } else {
  // Palms ringing the pool deck.
  const D = S.POOL_DECK;
  for (let x = D.x0; x <= D.x1; x += 7) { addPalm(x, D.z0 - 1.5); addPalm(x, D.z1 + 1.5); }
  for (let z = D.z0 + 5; z <= D.z1 - 5; z += 7) { addPalm(D.x0 - 1.5, z); addPalm(D.x1 + 1.5, z); }
  // Trees framing the golf holes (never on the fairways or greens).
  for (const [x, z, palm] of [[-88, -181, 0], [-84, -184, 1], [-30, -180, 0], [-26, -178, 1], [34, -219, 0], [30, -222, 1],
    [88, -219, 0], [92, -222, 1], [-80, -221, 0], [-76, -224, 0], [82, -181, 1], [78, -178, 0], [-104, -214, 1], [104, -186, 1],
    [-44, -224, 1], [-28, -223, 1]]) {
    if (free(x, z, 3.5)) (palm ? addPalm : addBroad)(x, z);
  }
  // Palms along the promenade.
  for (let z = -18; z <= 18; z += 8.5) for (const s of [-1, 1]) addPalm(s * 5.6, z + 4, 0.85);
  // Scattered trees on lawns (park and building gardens).
  const zones = [{ x0: S.PARK.x0, x1: S.PARK.x1, z0: S.PARK.z0, z1: S.PARK.z1, n: 70 },
    { x0: -116, x1: -56, z0: -86, z1: -6, n: 34 }, { x0: 56, x1: 116, z0: -86, z1: -6, n: 34 },
    { x0: -116, x1: -56, z0: 6, z1: 86, n: 34 }, { x0: 56, x1: 116, z0: 6, z1: 86, n: 34 },
    { x0: -44, x1: -12, z0: 46, z1: 86, n: 18 }, { x0: 12, x1: 44, z0: 46, z1: 86, n: 18 }];
  for (const zn of zones) {
    let tries = 0, made = 0;
    while (made < zn.n * q.trees && tries++ < 600) {
      const x = zn.x0 + rand() * (zn.x1 - zn.x0), z = zn.z0 + rand() * (zn.z1 - zn.z0);
      if (!isGrass(x, z, 1.8) || busy(x, z, 4) || !free(x, z, 6.5)) continue;
      if (rand() < 0.3) addPalm(x, z); else addBroad(x, z);
      made++;
    }
  }
  }
  // Shrubs round the building plazas, along the median and in the park.
  for (const b of S.BUILDINGS) {
    const m = 4.3;
    const ring = [];
    if (b.poly) {
      // Along each wall of a drawn outline, just outside the paving.
      const area = b.poly.reduce((n, p, i) => { const q = b.poly[(i + 1) % b.poly.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0);
      const out = area > 0 ? -1 : 1;
      b.poly.forEach((p, i) => {
        const q = b.poly[(i + 1) % b.poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const ux = (q[0] - p[0]) / L, uz = (q[1] - p[1]) / L, nx = -uz * out, nz = ux * out;
        for (let t = 0; t <= L; t += 1.5) ring.push([p[0] + ux * t + nx * m, p[1] + uz * t + nz * m]);
      });
    } else {
      for (let t = -b.w / 2 - 1; t <= b.w / 2 + 1; t += 1.5) ring.push([b.x + t, b.z - b.d / 2 - m], [b.x + t, b.z + b.d / 2 + m]);
      for (let t = -b.d / 2 - 1; t <= b.d / 2 + 1; t += 1.5) ring.push([b.x - b.w / 2 - m, b.z + t], [b.x + b.w / 2 + m, b.z + t]);
      if (b.a) ring.forEach((pt, i) => { ring[i] = S.rotXZ(pt[0], pt[1], b.x, b.z, b.a); });
    }
    for (const [x, z] of ring) if (isGrass(x, z, 0.5)) (rand() < 0.16 ? flowers : shrubs).push({ x, z, rot: rand() * 6.28, s: 0.9 + rand() * 0.5 });
  }
  if (!S.CUSTOM) {
    for (let z = 50; z < 186; z += 2.2) if (Math.abs(z - 110) > 7 && S.inMedian(z, 1) && rand() < 0.85) (rand() < 0.3 ? flowers : shrubs).push({ x: (rand() - 0.5) * 2.4, z, rot: rand() * 6.28, s: 0.8 + rand() * 0.4 });
    for (let i = 0; i < 380 * q.trees; i++) {
      const x = S.PARK.x0 + rand() * (S.PARK.x1 - S.PARK.x0), z = S.PARK.z0 + rand() * (S.PARK.z1 - S.PARK.z0);
      if (!isGrass(x, z, 1) || busy(x, z, 2)) continue;
      (rand() < 0.25 ? flowers : shrubs).push({ x, z, rot: rand() * 6.28, s: 0.8 + rand() * 0.8 });
    }
  }
  // Dry desert scrub outside the wall.
  const scrub = [];
  const cx = (W.x0 + W.x1) / 2, cz = (W.z0 + W.z1) / 2, sx = W.x1 - W.x0 + 620, sz = W.z1 - W.z0 + 450;
  for (let i = 0; i < 520 * q.trees; i++) {
    const x = S.CUSTOM ? cx + (rand() - 0.5) * sx : (rand() - 0.5) * 900, z = S.CUSTOM ? cz + (rand() - 0.5) * sz : (rand() - 0.5) * 800 + 40;
    if (x > S.WALL.x0 - 6 && x < S.WALL.x1 + 6 && z > S.WALL.z0 - 6 && z < S.WALL.z1 + 14) continue;
    if (S.CUSTOM) {
      if (Math.abs(x - gx) < 40 && z > gz && z < gz + 40) continue;
    } else {
      if (z > 186 && z < 214) continue;
      if (Math.abs(x) < 20 && z > 100 && z < 214) continue;
      if (Math.abs(x) < 40 && z > 110 && z < 126) continue;
    }
    scrub.push({ x, z, rot: rand() * 6.28, s: 0.5 + rand() * 0.9, sy: 0.4 + rand() * 0.5 });
  }
  return { broad, palms, shrubs, flowers, lamps, cars, scrub };
}

/* ── cars ─────────────────────────────────────────────────────────────── */

function carGeometries() {
  // Side profiles (x = length, y = height), extruded across the car's width.
  const extrude = (pts, width, bevel) => {
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
    g.translate(0, 0, -width / 2);
    return g;
  };
  const lower = extrude([[-2.2, 0.3], [2.2, 0.3], [2.28, 0.55], [2.2, 0.8], [1.05, 0.96], [-1.85, 0.98], [-2.22, 0.88], [-2.28, 0.58]], 1.66, 0.08);
  const roof = new THREE.BoxGeometry(1.5, 0.06, 1.42); roof.translate(-0.48, 1.47, 0);
  const paint = mergeGeometries([lower, roof.toNonIndexed()]);
  const glass = extrude([[-1.78, 0.96], [1.02, 0.96], [0.32, 1.44], [-1.26, 1.46]], 1.42, 0.05);
  const wheels = [];
  for (const sx of [-1.42, 1.38]) for (const sz of [-0.8, 0.8]) {
    const w = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12); w.rotateX(Math.PI / 2); w.translate(sx, 0.33, sz); wheels.push(w);
  }
  return { paint, glass, wheels: mergeGeometries(wheels) };
}
const CAR_COLORS = [0xf2f2f0, 0xf2f2f0, 0xc9ccce, 0x9da2a6, 0x1b1d20, 0x2c3138, 0x1f3550, 0x7a1f22, 0xd7c9b0, 0x4b5b4a, 0xe9e7e1, 0x55595e];

class Path {
  constructor(pts, closed) {
    this.pts = closed ? [...pts, pts[0]] : pts;
    this.len = [0];
    for (let i = 1; i < this.pts.length; i++) this.len.push(this.len[i - 1] + Math.hypot(this.pts[i][0] - this.pts[i - 1][0], this.pts[i][1] - this.pts[i - 1][1]));
    this.total = this.len[this.len.length - 1];
  }
  at(d) {
    d = ((d % this.total) + this.total) % this.total;
    let i = 1;
    while (i < this.len.length - 1 && this.len[i] < d) i++;
    const a = this.pts[i - 1], b = this.pts[i];
    const t = (d - this.len[i - 1]) / (this.len[i] - this.len[i - 1] || 1);
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: b[0] - a[0], dz: b[1] - a[1] };
  }
}
function roundedRectPath(hx, hz, r, off) {
  const pts = [];
  const X = hx + off, Z = hz + off, R = r + off;
  const corner = (cx, cz, a0) => { for (let k = 0; k <= 6; k++) { const a = a0 + (k / 6) * (Math.PI / 2); pts.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]); } };
  corner(X - R, Z - R, 0); corner(-X + R, Z - R, Math.PI / 2); corner(-X + R, -Z + R, Math.PI); corner(X - R, -Z + R, Math.PI * 1.5);
  return pts;
}

/* ── the world ────────────────────────────────────────────────────────── */

/** Stretching a model to its footprint: width and depth to fit, height by the same proportion. */
function fitScale(m, w, d) {
  if (!m.fit) return { x: 1, y: 1, z: 1 };
  const x = w / m.size.w, z = d / m.size.d;
  return { x, y: Math.sqrt(x * z), z };
}

/**
 * Put the developer's models in place. Each model was saved centred, standing on the ground,
 * with its front facing +z. A building's front is its lobby side, a villa's is its street,
 * and `fit` stretches a model to the drawn footprint instead of its real size.
 */
function placeModels(scene, renderer, buildings, villas, clubModel) {
  const uses = [];
  const ENTRY = { S: 0, N: Math.PI, E: Math.PI / 2, W: -Math.PI / 2 };
  for (const b of buildings) {
    if (!b.mdl) continue;
    const side = b.poly ? 'S' : b.entry || 'S', across = side === 'E' || side === 'W';
    uses.push({ m: b.mdl, x: b.x, z: b.z, turn: -(b.a || 0) + ENTRY[side], w: across ? b.d : b.w, d: across ? b.w : b.d });
  }
  for (const v of villas) {
    if (!v.mdl) continue;
    const [x, z] = S.villaPoint(v, v.x, v.z);
    uses.push({ m: v.mdl, x, z, turn: -(v.rot || 0) + (v.face === 'N' ? Math.PI : 0), w: S.VILLA_W, d: S.VILLA_D });
  }
  const cl = S.CLUBHOUSE;
  if (clubModel) uses.push({ m: clubModel, x: cl.x, z: cl.z, turn: -(cl.a || 0), w: cl.w, d: cl.d });
  if (!uses.length) return Promise.resolve(0);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), files = new Map();
  const load = (url) => { if (!files.has(url)) files.set(url, loader.loadAsync(url).then((g) => g.scene)); return files.get(url); };
  return Promise.allSettled(uses.map(async (u) => {
    const src = await load(u.m.url);
    const o = src.clone(true);
    o.traverse((n) => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; } });
    const k = fitScale(u.m, u.w, u.d);
    o.scale.set(k.x, k.y, k.z);
    const g = new THREE.Group();
    g.add(o);
    g.position.set(u.x, 0, u.z);
    g.rotation.y = u.turn + ((u.m.front || 0) * Math.PI) / 180;
    scene.add(g);
    renderer.shadowMap.needsUpdate = true;
  })).then((all) => all.filter((r) => r.status === 'fulfilled').length);
}

/** Editor layouts: a few cars driving each road, one lane each way. */
function customLanes() {
  const lanes = [];
  const shift = (pts, off) => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / L) * off, p[1] + (dx / L) * off];
  });
  for (const r of S.ROADS) {
    const len = r.pts.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]), 0);
    if (len < 60 || r.w < 6) continue;
    const n = Math.max(1, Math.min(6, Math.round(len / 70)));
    lanes.push({ path: new Path(shift(r.pts, r.w / 4)), n, speed: 8 });
    lanes.push({ path: new Path(shift([...r.pts].reverse(), r.w / 4)), n, speed: 8 });
  }
  return lanes;
}

/** Low-rise context outside the sample boundary. Use a few merged meshes for the whole district. */
function addCityContext(scene, M) {
  const random = T.rng(52);
  const P = new Parts();
  const facade = M.distant.clone();
  const shade = new THREE.MeshStandardMaterial({ color: 0x8b8779, roughness: 0.95 });
  const masonry = new THREE.MeshStandardMaterial({ color: 0xc9b89d, roughness: 1 });
  for (let z = -760; z <= 105; z += 47) for (let x = -580; x <= 580; x += 47) {
    if ((Math.abs(x) < 215 && z > -370) || random() < 0.43) continue;
    const px = x + (random() - 0.5) * 17, pz = z + (random() - 0.5) * 15;
    const w = 15 + random() * 22, d = 10 + random() * 18;
    const floors = 2 + Math.floor(random() ** 1.5 * 5), h = floors * 2.94;
    P.box('site', px, 0.035, pz, w + 10, 0.08, d + 8);
    P.box('wall', px, h / 2, pz, w, h, d);
    for (let f = 1; f <= floors; f++) {
      const y = f * 2.94 - 1.0;
      for (const direction of [-1, 1]) {
        P.box('window', px, y, pz + direction * d / 2, w - 3.1, 0.9, 0.065);
        P.box('window', px + direction * w / 2, y, pz, 0.065, 0.9, d - 3.1);
      }
    }
    P.box('wall', px, h + 0.2, pz, w + 0.36, 0.45, d + 0.36);
    P.box('site', px + 1.4, h + 0.85, pz + 0.7, w * 0.27, 1.1, d * 0.31);
  }
  P.build({ wall: facade, window: shade, site: masonry }, scene, { cast: false });
}

export async function buildWorld(renderer, q, progress = () => {}) {
  // A big compound gets fewer ground pixels per metre so the ground picture stays within memory.
  {
    const G0 = S.GROUND, m2 = (G0.x1 - G0.x0) * (G0.z1 - G0.z0);
    const cap = (ppm, px) => Math.max(1.5, Math.min(ppm, Math.sqrt(px / m2), 15000 / Math.max(G0.x1 - G0.x0, G0.z1 - G0.z0)));
    q = { ...q, groundPPM: cap(q.groundPPM, 12e6), maskPPM: cap(q.maskPPM, 4e6) };
  }
  const scene = new THREE.Scene();
  const rand = T.rng(2026);
  const M = makeMaterials(q);
  addLookMaterials(M, S.LOOKS, q);
  let sampleVisuals, assets;
  const foliage = {};
  if (q.sample) {
    progress('Loading the architectural materials…', 0.06);
    sampleVisuals = await import('./sample-visuals.js?v=1');
    assets = await sampleVisuals.loadSampleVisuals(q.anisotropy);
    // Keep the crisp drawn foliage for the bird view: from far away the photo leaves blur into soft
    // grey-green blobs. The photo leaves are only for walking at street level.
    for (const k of ['leaves', 'shrub']) {
      const m = M[k];
      foliage[k] = { air: { map: m.map, color: m.color.getHex(), alphaTest: m.alphaTest, emissive: m.emissive.getHex(), emissiveMap: m.emissiveMap, alphaToCoverage: m.alphaToCoverage } };
    }
    sampleVisuals.applySampleMaterials(M, assets, q.samples > 0);
    for (const k of ['leaves', 'shrub']) {
      const m = M[k];
      foliage[k].street = { map: m.map, color: m.color.getHex(), alphaTest: m.alphaTest, emissive: m.emissive.getHex(), emissiveMap: m.emissiveMap, alphaToCoverage: m.alphaToCoverage };
    }
  }
  const detail = T.groundDetail(512);
  progress('Laying out streets and gardens…', 0.1);
  await tick();

  // Mask first (cheap) so planting can read it; then the full colour ground with shadows under trees.
  const G = S.GROUND;
  const maskOnly = T.canvas(Math.round((G.x1 - G.x0) * q.maskPPM), Math.round((G.z1 - G.z0) * q.maskPPM));
  {
    const ctx = maskOnly.getContext('2d');
    ctx.setTransform(q.maskPPM, 0, 0, q.maskPPM, -G.x0 * q.maskPPM, -G.z0 * q.maskPPM);
    S.drawLayout(ctx, (k) => MASK[k]);
  }
  // The developer's masterplan picture as the ground (when chosen): load it before painting.
  if (S.MASTERPLAN) {
    progress('Laying your masterplan…', 0.18);
    const img = await new Promise((resolve) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = S.MASTERPLAN.url; });
    S.setGroundPhoto(img);
  }
  const plan = planPlanting(maskOnly, q, rand);
  // Trees and shrubs on the golf hills stand on the ground, not at 0.
  for (const list of [plan.broad, plan.palms, plan.shrubs, plan.flowers]) for (const t of list || []) { const h = S.golfHeight(t.x, t.z); if (h) t.y = (t.y || 0) + h; }
  progress('Painting the ground…', 0.25);
  await tick();
  const { ground, desert, color: groundCanvas } = makeGround(q, M, [...plan.broad, ...plan.palms], detail, maskOnly, assets?.['ground-grain']);
  scene.add(ground, desert);

  progress('Raising the buildings…', 0.45);
  await tick();
  const P = new Parts();
  const buildings = S.BUILDINGS.map((b) => ({ ...b }));
  // A building, villa or clubhouse with the developer's own 3D model is not generated: the model
  // is loaded in its place below (placeModels). Its height drives the highlights.
  const modelOf = (id) => (id ? S.MODELS.get(id) : null);
  for (const b of buildings) {
    const mdl = modelOf(b.model);
    if (mdl) {
      b.mdl = mdl;
      const across = !b.poly && (b.entry === 'E' || b.entry === 'W');
      b.H = mdl.size.h * fitScale(mdl, across ? b.d : b.w, across ? b.w : b.d).y;
      b.floorH = Math.min(4.5, Math.max(2.6, (b.H - 1) / b.floors));
      continue;
    }
    if (b.poly) { addPolyBuilding(P, b, rand); continue; }
    P.turned(b.x, b.z, b.a, () => addBuilding(P, b, rand));
    if (b.a) {
      // The sign and balcony plants were placed unturned: turn them too.
      if (b.sign) { const [x, z] = S.rotXZ(b.sign.x, b.sign.z, b.x, b.z, b.a), [nx, nz] = S.rotXZ(b.sign.nx, b.sign.nz, 0, 0, b.a); Object.assign(b.sign, { x, z, nx, nz }); }
      (b.balconyPlants || []).forEach((p) => { const [x, z] = S.rotXZ(p.x, p.z, b.x, b.z, b.a); p.x = x; p.z = z; });
    }
  }
  const villas = S.VILLAS.map((v) => ({ ...v }));
  for (const v of villas) {
    const mdl = modelOf(v.modelId);
    if (mdl) { v.mdl = mdl; v.mdlH = mdl.size.h * fitScale(mdl, S.VILLA_W, S.VILLA_D).y; continue; }
    v.walkable = q.sample && v.id === SHOW_VILLA_ID;
    P.turned(v.pivot.x, v.pivot.z, v.rot, () => addVilla(P, v, rand, q.sample));
  }
  const clubModel = S.CLUBHOUSE && modelOf(S.CLUBHOUSE.model);
  if (S.CLUBHOUSE && !clubModel) P.turned(S.CLUBHOUSE.x, S.CLUBHOUSE.z, S.CLUBHOUSE.a, () => addClubhouse(P));
  addParkThings(P, rand);
  if (!S.CUSTOM) for (const g of S.GOLF.greens) {
    const fx = g.x + 2, fz = g.z - 1, fy = S.golfHeight(fx, fz);
    P.box('white', fx, fy + 1.15, fz, 0.05, 2.3, 0.05);
    P.box('red', fx + 0.38, fy + 2.05, fz, 0.72, 0.44, 0.02);
  }
  addGateAndWall(P, rand);
  const statics = new THREE.Group();
  P.build(M, statics);
  scene.add(statics);
  if (q.sample) addCityContext(scene, M);
  const showVilla = villas.find((villa) => villa.walkable);
  let showHome;
  if (showVilla) {
    const { buildWalkableVilla } = await import('./dollhouse.js?v=28');
    showHome = buildWalkableVilla(M);
    const toWorld = (px, pz) => {
      const [x, z] = S.villaToWorld(showVilla, px, pz);
      return S.villaPoint(showVilla, x, z);
    };
    const [x, z] = toWorld(0, 0), [xx, xz] = toWorld(1, 0), [zx, zz] = toWorld(0, 1);
    showHome.floor.matrixAutoUpdate = false;
    showHome.floor.matrix.set(xx - x, 0, zx - x, x, 0, 1, 0, S.VILLA_LEVELS[0], xz - z, 0, zz - z, z, 0, 0, 0, 1);
    scene.add(showHome.floor);
    showHome.furnitureReady.then(() => { renderer.shadowMap.needsUpdate = true; });
    showHome.villa = showVilla;
    showHome.toWorld = toWorld;
    showHome.toPlan = (wx, wz) => {
      const dx = wx - x, dz = wz - z;
      return [dx * (xx - x) + dz * (xz - z), dx * (zx - x) + dz * (zz - z)];
    };
  }
  addPools(scene, M);
  // Villa pools: a water surface over the painted pool floor.
  for (const v of villas) {
    const pl = S.villaLot(v).pool;
    if (!pl) continue;
    const r = S.villaRect(v, pl.px0, pl.pz0, pl.px1, pl.pz1);
    const g = new THREE.PlaneGeometry(r.x1 - r.x0, r.z1 - r.z0); g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (r.x1 - r.x0), uv.getY(i) * (r.z1 - r.z0));
    const [wx, wz] = S.villaPoint(v, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    const w = new THREE.Mesh(g, M.water); w.position.set(wx, v.walkable ? -0.065 : 0.035, wz); w.rotation.y = -(v.rot || 0); w.renderOrder = 2;
    if (q.sample) w.receiveShadow = true;
    scene.add(w);
  }


  // Signs: building names on lobby canopies, compound name at the gate.
  await document.fonts?.load?.('600 120px Fraunces').catch(() => {});
  const signMat = (text, opts) => new THREE.MeshStandardMaterial({ map: T.textTexture(text, opts), transparent: true, alphaTest: 0.3, metalness: 0.6, roughness: 0.35, color: 0xffffff });
  for (const b of buildings) {
    if (!b.sign) continue;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.45), signMat(b.label || `Building ${b.id}`, { color: '#6b5232' }));
    m.position.set(b.sign.x + b.sign.nx * 0.02, b.sign.y, b.sign.z + b.sign.nz * 0.02);
    m.rotation.y = Math.atan2(b.sign.nx, b.sign.nz);
    scene.add(m);
  }
  {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(14, 14 * (192 / 1024)), signMat(S.COMPOUND.name, { color: '#5a4026' }));
    m.position.set((S.GATE.x || 0) - 26, 1.45, S.GATE.z + 8.47);
    scene.add(m);
    const m2 = new THREE.Mesh(new THREE.PlaneGeometry(14, 14 * (192 / 1024)), signMat('Residences', { color: '#5a4026', font: '500 104px Fraunces, Georgia, serif' }));
    m2.position.set((S.GATE.x || 0) + 26, 1.45, S.GATE.z + 8.47);
    scene.add(m2);
  }

  progress('Planting trees…', 0.65);
  await tick();
  const bl = broadleafGeometry(41);
  const tint = () => { const k = 0.82 + rand() * 0.36; return new THREE.Color(k * (0.92 + rand() * 0.16), k, k * (0.8 + rand() * 0.25)); };
  scene.add(instanced(bl.trunk, M.trunk, plan.broad));
  scene.add(instanced(bl.leaves, M.leaves, plan.broad, { colors: tint }));
  const shortPalm = palmGeometry(52, 7.5, sampleVisuals?.datePalmCrown), tallPalm = palmGeometry(53, 11.5, sampleVisuals?.datePalmCrown);
  const tallList = plan.palms.filter((p) => p.tall), shortList = plan.palms.filter((p) => !p.tall);
  const palmTint = () => { const k = 0.85 + rand() * 0.3; return new THREE.Color(k * (0.95 + rand() * 0.15), k, k * 0.9); };
  scene.add(instanced(shortPalm.trunk, M.bark, shortList));
  scene.add(instanced(shortPalm.crown, M.palmLeaf || M.frond, shortList, { colors: palmTint }));
  scene.add(instanced(tallPalm.trunk, M.bark, tallList));
  scene.add(instanced(tallPalm.crown, M.palmLeaf || M.frond, tallList, { colors: palmTint }));
  const sg = shrubGeometry(61);
  const balconyPlants = buildings.flatMap((b) => (b.balconyPlants || []).map((p) => ({ ...p, s: 0.7, rot: rand() * 6.28 })));
  scene.add(instanced(sg, M.shrub, [...plan.shrubs, ...balconyPlants], { cast: q.shadow >= 4096 }));
  scene.add(instanced(sg, M.flowers, plan.flowers, { cast: false }));
  if (M.ornamental) {
    const patches = plantVillaBorders(villas, q.trees);
    const cards = [0, Math.PI / 3, Math.PI * 2 / 3].map((az) =>
      new THREE.PlaneGeometry(0.95, 0.65).rotateY(az).translate(0, 0.31, 0));
    const tuft = mergeGeometries(cards);
    cards.forEach((card) => card.dispose());
    scene.add(instanced(tuft, M.ornamental, patches, { colors: tint }));
  }
  const dry = () => { const k = 0.8 + rand() * 0.3; return new THREE.Color(k * 2.3, k * 1.95, k * 1.2); };
  scene.add(instanced(sg, M.shrub, plan.scrub, { colors: dry, cast: false }));

  progress('Parking the cars…', 0.8);
  await tick();
  const cg = carGeometries();
  const carColor = () => new THREE.Color(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]).convertSRGBToLinear();
  scene.add(instanced(cg.paint, M.carPaint, plan.cars, { colors: carColor }));
  scene.add(instanced(cg.glass, M.carGlass, plan.cars));
  scene.add(instanced(cg.wheels, M.tyre, plan.cars));
  // Traffic: cars that drive round the ring and along the highway.
  const lanes = S.CUSTOM ? customLanes() : [
    { path: new Path(roundedRectPath(120, 90, 16, 1.9), true), n: 5, speed: 8.5 },
    { path: new Path([[-1200, 197.5], [1200, 197.5]]), n: 18, speed: 19, wrap: true },
    { path: new Path([[1200, 202.5], [-1200, 202.5]]), n: 18, speed: 18, wrap: true },
    { path: new Path([[-1200, 193.8], [1200, 193.8]]), n: 10, speed: 23, wrap: true },
    { path: new Path([[1200, 206.2], [-1200, 206.2]]), n: 10, speed: 22, wrap: true },
  ];
  const movers = [];
  for (const lane of lanes) for (let i = 0; i < lane.n; i++) movers.push({ lane, d: (i / lane.n) * lane.path.total + rand() * 20, v: lane.speed * (0.85 + rand() * 0.3) });
  const moverMesh = [cg.paint, cg.glass, cg.wheels].map((g, k) => {
    const m = instanced(g, [M.carPaint, M.carGlass, M.tyre][k], movers.map(() => ({ x: 0, z: 0 })), k === 0 ? { colors: carColor } : {});
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = false;
    scene.add(m);
    return m;
  });

  // Street lamps (lit at dusk) and the pools of light they throw.
  const lampPole = mergeGeometries([
    (() => { const g = new THREE.CylinderGeometry(0.07, 0.11, 7.4, 8); g.translate(0, 3.7, 0); return g; })(),
    (() => { const g = new THREE.BoxGeometry(1.5, 0.07, 0.07); g.translate(0.72, 7.3, 0); return g; })(),
    (() => { const g = new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8); g.translate(0, 0.25, 0); return g; })(),
  ]);
  const lampHead = new THREE.BoxGeometry(0.7, 0.14, 0.32); lampHead.translate(1.45, 7.24, 0);
  scene.add(instanced(lampPole, M.darkMetal, plan.lamps));
  scene.add(instanced(lampHead, M.lampHead, plan.lamps, { cast: false }));
  const pools = new THREE.PlaneGeometry(13, 13); pools.rotateX(-Math.PI / 2);
  const glowList = plan.lamps.map((l) => ({ x: l.x + Math.cos(l.rot) * 1.45, z: l.z - Math.sin(l.rot) * 1.45, y: 0.04 }));
  const glows = instanced(pools, M.glow, glowList, { cast: false });
  glows.receiveShadow = false;
  glows.visible = false;
  glows.renderOrder = 3;
  scene.add(glows);

  progress('Lighting the scene…', 0.9);
  await tick();

  // Sky, sun and reflections.
  const daySky = await assets?.sky;
  const sky = new Sky();
  sky.scale.setScalar(4000);
  scene.add(sky);
  const envScene = new THREE.Scene();
  const envSky = new Sky(); envSky.scale.setScalar(1000);
  envScene.add(envSky);
  const envGround = new THREE.Mesh(new THREE.CircleGeometry(900, 32), new THREE.MeshBasicMaterial({ color: 0x8c7a5e }));
  envGround.rotation.x = -Math.PI / 2; envGround.position.y = -5;
  envScene.add(envGround);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null;

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(q.shadow, q.shadow);
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = q.sample ? 0.024 : 0.045;
  const sc = sun.shadow.camera;
  sc.near = 10; sc.far = 900;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xcfe0ff, 0xa08b6a, 0.4);
  scene.add(hemi);
  scene.fog = new THREE.FogExp2(0xcdd7de, 0.0011);

  const PRESETS = {
    day: { elev: 50, az: -38, turb: 2.6, ray: 2.4, mie: 0.003, g: 0.8, exposure: 0.5, sun: 0xfff0dc, sunI: 3.4, hemiSky: 0xd4e2f5, hemiGnd: 0xa38c6b, hemiI: 0.55, env: 0.55, fog: 0xc7d3dc, fogD: 0.0009, night: 0, bloom: 0.1, envGround: 0x9a8566 },
    sunset: { elev: 5, az: -112, turb: 8, ray: 2.4, mie: 0.006, g: 0.85, exposure: 0.42, sun: 0xffa868, sunI: 3.0, hemiSky: 0x9fb2d6, hemiGnd: 0x7f6244, hemiI: 0.45, env: 0.6, fog: 0xc9a487, fogD: 0.0012, night: 0.35, bloom: 0.25, envGround: 0x6a5238 },
    night: { elev: -3.2, az: -100, turb: 2, ray: 3, mie: 0.005, g: 0.8, exposure: 1.1, sun: 0x9db4ff, sunI: 0.35, hemiSky: 0x33456e, hemiGnd: 0x1a1712, hemiI: 0.3, env: 1.0, fog: 0x1b2235, fogD: 0.0014, night: 1, bloom: 0.5, envGround: 0x15130f, moon: true },
  };
  // From the air the clear, sunny shader sky keeps the compound crisp and colourful; the photo sky
  // and softer daylight below are only for walking at street level.
  PRESETS.dayAerial = { ...PRESETS.day };
  if (q.sample) {
    // Keep daylight neutral, lengthen the sunset shadows, and retain a blue sky at dusk.
    Object.assign(PRESETS.day, { elev: 37.9, az: 83, exposure: 0.72, sun: 0xffecd1, sunI: 2.78, hemiI: 0.70, env: 0.60, fog: 0xcbd2cf, fogD: 0.0009 });
    Object.assign(PRESETS.sunset, { elev: 12, az: -33, turb: 4.4, exposure: 0.59, sun: 0xffcf9f, sunI: 2.5, hemiSky: 0xc5d0e0, hemiGnd: 0x9a896c, hemiI: 0.74, env: 0.75, fog: 0xcabbad, fogD: 0.0011, bloom: 0.18 });
    Object.assign(PRESETS.night, { elev: -2.4, exposure: 1.2, hemiSky: 0x465c91, fog: 0x272e46, bloom: 0.33 });
  }
  const sunDir = new THREE.Vector3();
  let current = 'day', currentName = 'day', streetFocus = null;
  const W0 = S.WALL;
  const overview = S.CUSTOM
    ? { focus: new THREE.Vector3((W0.x0 + W0.x1) / 2, 0, (W0.z0 + W0.z1) / 2), span: Math.max(W0.x1 - W0.x0, W0.z1 - W0.z0) * 0.62 + 20 }
    : { focus: new THREE.Vector3(0, 0, -75), span: 265 };
  let shadowAt = null;
  function fitShadow(force = true) {
    const focus = streetFocus || overview.focus;
    // Shadows are cached; redraw them only when the light or the walker's area changes.
    if (!force && shadowAt && shadowAt.distanceTo(focus) < 12) return;
    shadowAt = focus.clone();
    renderer.shadowMap.needsUpdate = true;
    const span = streetFocus ? (q.sample ? 54 : 70) : overview.span;
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span;
    sc.updateProjectionMatrix();
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, 450);
    sun.target.updateMatrixWorld();
  }
  function setTime(name) {
    currentName = name;
    if (name === 'day' && !streetFocus) name = 'dayAerial';
    const p = PRESETS[name] || PRESETS.day;
    if (scene.environment && name === current) return p;
    current = name;
    const phi = THREE.MathUtils.degToRad(90 - p.elev), theta = THREE.MathUtils.degToRad(p.az);
    const skyDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    for (const s of [sky, envSky]) {
      const u = s.material.uniforms;
      u.turbidity.value = p.turb; u.rayleigh.value = p.ray; u.mieCoefficient.value = p.mie; u.mieDirectionalG.value = p.g;
      u.sunPosition.value.copy(skyDir);
    }
    // At night the light comes from the moon, high in the other half of the sky.
    if (p.moon) sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(60)); else sunDir.copy(skyDir);
    sun.color.set(p.sun); sun.intensity = p.sunI;
    hemi.color.set(p.hemiSky); hemi.groundColor.set(p.hemiGnd); hemi.intensity = p.hemiI;
    renderer.toneMappingExposure = p.exposure;
    scene.fog.color.set(p.fog); scene.fog.density = p.fogD;
    envGround.material.color.set(p.envGround);
    const photoSky = name === 'day' && daySky;
    sky.visible = !photoSky;
    scene.background = photoSky || null;
    scene.backgroundIntensity = 1.35;
    scene.backgroundRotation.y = photoSky ? theta - THREE.MathUtils.degToRad(54.1) : 0;
    scene.environmentRotation.copy(scene.backgroundRotation);
    if (envRT) { envRT.dispose(); envRT = null; }
    if (photoSky) scene.environment = daySky;
    else {
      envRT = pmrem.fromScene(envScene, 0, 0.1, 2000);
      scene.environment = envRT.texture;
    }
    scene.environmentIntensity = p.env;
    if (q.sample) {
      M.palmLeaf.emissiveIntensity = p.night > 0.5 ? 0.015 : 0.16;
      M.leaves.emissiveIntensity = M.shrub.emissiveIntensity = p.night > 0.5 ? 0.028 : 0.16;
      M.windowLinen.emissiveIntensity = p.night * 0.65;
      if (M.ornamental) M.ornamental.emissiveIntensity = p.night > 0.5 ? 0.018 : 0.18;
      if (showHome) { for (const light of showHome.lights) light.intensity = 8 + p.night * 25; showHome.setNight?.(p.night); }
    }
    for (const [k, m] of Object.entries(M)) if (k.endsWith('glassLit')) m.emissiveIntensity = p.night * 1.5;
    M.lampHead.emissiveIntensity = p.night > 0.5 ? 6 : p.night * 6;
    M.water.emissiveIntensity = p.night * 1.2;
    glows.visible = p.night > 0.3;
    M.glow.opacity = p.night > 0.5 ? 0.55 : 0.25;
    fitShadow();
    return p;
  }

  // Click targets (invisible boxes round each building).
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  for (const b of buildings) {
    const hit = new THREE.Mesh(new THREE.BoxGeometry(b.w + 2, b.H + 1.6, b.d + 2), hitMat);
    hit.position.set(b.x, (b.H + 1.6) / 2, b.z);
    hit.rotation.y = -(b.a || 0);
    hit.userData.buildingId = b.id;
    scene.add(hit);
    b.hit = hit;
  }

  const villaTop = S.VILLA_LEVELS[2] + 3.1;
  for (const v of villas) {
    const r = S.villaRect(v, -0.3, -1.8, S.VILLA_W + 0.3, S.VILLA_D + 0.3);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, villaTop + 0.6, r.z1 - r.z0), hitMat);
    const [hx, hz] = S.villaPoint(v, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    hit.position.set(hx, (villaTop + 0.6) / 2, hz);
    hit.rotation.y = -(v.rot || 0);
    hit.userData.villaId = v.id;
    scene.add(hit);
    v.hit = hit;
    v.H = v.mdl ? v.mdlH : villaTop;
  }

  // Highlight boxes for a building, a floor and a home.
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const edges = new THREE.EdgesGeometry(unitBox);
  const makeHL = (color, fill, line = 1) => {
    const g = new THREE.Group();
    const f = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: fill, depthWrite: false, toneMapped: false }));
    const l = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color, transparent: true, opacity: line, toneMapped: false }));
    f.renderOrder = 5; l.renderOrder = 6;
    g.add(f, l);
    g.visible = false;
    g.userData = { f, l, fill };
    scene.add(g);
    return g;
  };
  const HL = { hover: makeHL(0xffffff, 0.06, 0.55), uhover: makeHL(0xffffff, 0.42, 1), building: makeHL(0xe0b56a, 0.08, 0.95), floor: makeHL(0xe0b56a, 0.32, 1), unit: makeHL(0x7fe0a8, 0.55, 1) };
  const place = (g, box) => {
    if (!box) { g.visible = false; return; }
    g.visible = true;
    g.position.set(box.x, box.y, box.z);
    g.scale.set(box.sx, box.sy, box.sz);
    g.rotation.y = -(box.a || 0);
  };

  // Colliders for walking (axis-aligned boxes in x/z).
  const colliders = [];
  // A box, unturned or turned about `pivot` by `a` (the walker turns its position the other way to test).
  let turn = null;
  const rect = (x0, z0, x1, z1) => colliders.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), ...(turn || {}) });
  const turnedRects = (cx, cz, a, fn) => { turn = a ? { a, px: cx, pz: cz } : null; fn(); turn = null; };
  for (const b of buildings) {
    if (b.poly) { colliders.push({ poly: b.poly, x0: b.x - b.w / 2 - 2, x1: b.x + b.w / 2 + 2, z0: b.z - b.d / 2 - 2, z1: b.z + b.d / 2 + 2 }); continue; }
    turnedRects(b.x, b.z, b.a, () => rect(b.x - b.w / 2 - 1.7, b.z - b.d / 2 - 1.7, b.x + b.w / 2 + 1.7, b.z + b.d / 2 + 1.7));
  }
  for (const v of villas) turnedRects(v.pivot.x, v.pivot.z, v.rot, () => {
    const L = S.villaLot(v), fd = S.VILLA_D + L.frontDepth - 0.3;
    if (v.walkable) {
      const insert = (a, b, c, d) => {
        const r = S.villaRect(v, a, b, c, d);
        rect(r.x0, r.z0, r.x1, r.z1);
      };
      for (const bounds of showHome.obstacles) insert(...bounds);
      const pool = L.pool;
      insert(pool.px0 - 0.15, pool.pz0 - 0.15, pool.px1 + 0.15, pool.pz1 + 0.15);
      insert(-L.side + 0.34, -L.backDepth + 0.34, S.VILLA_W + L.side - 0.34, -L.backDepth + 0.56);
    } else {
      const r = S.villaRect(v, -0.3, -1.7, S.VILLA_W + 0.3, S.VILLA_D + 0.3);
      rect(r.x0 - 0.3, r.z0 - 0.3, r.x1 + 0.3, r.z1 + 0.3);
    }
    for (const [a, b] of [[-L.side + 0.2, L.path.px0], [L.path.px1, L.drive.px0], [L.drive.px1, S.VILLA_W + L.side - 0.2]]) {
      if (b - a < 0.3) continue;
      const w = S.villaRect(v, a, fd - 0.15, b, fd + 0.15); rect(w.x0, w.z0, w.x1, w.z1);
    }
    for (const x of [v.lot.x0 + 0.5, v.lot.x1 - 0.5]) rect(x - 0.45, Math.min(v.lot.front, v.lot.back) + 0.4, x + 0.45, Math.max(v.lot.front, v.lot.back) - 0.4);
  });
  const cl = S.CLUBHOUSE;
  if (cl) turnedRects(cl.x, cl.z, cl.a, () => rect(cl.x - cl.w / 2 - 0.6, cl.z - cl.d / 2 - 0.6, cl.x + cl.w / 2 + 0.6, cl.z + cl.d / 2 + 0.6));
  if (S.POOL) rect(S.POOL.x - S.POOL.w / 2 - 0.3, S.POOL.z - S.POOL.d / 2 - 0.3, S.POOL.x + S.POOL.w / 2 + 0.3, S.POOL.z + S.POOL.d / 2 + 0.3);
  if (S.KIDS_POOL) rect(S.KIDS_POOL.x - S.KIDS_POOL.r, S.KIDS_POOL.z - S.KIDS_POOL.r, S.KIDS_POOL.x + S.KIDS_POOL.r, S.KIDS_POOL.z + S.KIDS_POOL.r);
  for (const p of S.POOLS) turnedRects(p.x, p.z, p.a, () => rect(p.x - p.w / 2 - 0.3, p.z - p.d / 2 - 0.3, p.x + p.w / 2 + 0.3, p.z + p.d / 2 + 0.3));
  if (S.ROUNDABOUT) rect(S.ROUNDABOUT.x - 5, S.ROUNDABOUT.z - 5, S.ROUNDABOUT.x + 5, S.ROUNDABOUT.z + 5);
  for (const c of S.COURTS) rect(c.x0, c.z0, c.x1, c.z1);
  const W = S.WALL, t = 0.4;
  rect(W.x0, W.z0 - t, W.x1, W.z0 + t); rect(W.x0 - t, W.z0, W.x0 + t, W.z1); rect(W.x1 - t, W.z0, W.x1 + t, W.z1);
  rect(W.x0, W.z1 - t, W.gate[0], W.z1 + t); rect(W.gate[1], W.z1 - t, W.x1, W.z1 + t);
  const gx = S.GATE.x || 0;
  rect(gx - 1.5, S.GATE.z - 2.4, gx + 1.5, S.GATE.z + 2.4);
  for (const s of [-1, 1]) rect(gx + s * 17, S.GATE.z + 7.4, gx + s * 35, S.GATE.z + 8.6);
  for (const c of plan.cars) {
    const along = Math.abs(Math.cos(c.rot)) > 0.5;
    rect(c.x - (along ? 2.3 : 1), c.z - (along ? 1 : 2.3), c.x + (along ? 2.3 : 1), c.z + (along ? 1 : 2.3));
  }

  // Mini map: the painted ground with building roofs and numbers.
  const mapW = 300, mapH = Math.round(mapW * (G.z1 - G.z0) / (G.x1 - G.x0));
  const minimap = T.canvas(mapW, mapH);
  {
    const ctx = minimap.getContext('2d');
    ctx.drawImage(groundCanvas, 0, 0, mapW, mapH);
    const k = mapW / (G.x1 - G.x0);
    ctx.setTransform(k, 0, 0, k, -G.x0 * k, -G.z0 * k);
    ctx.fillStyle = '#f4ede0'; ctx.strokeStyle = 'rgba(60,45,30,.55)'; ctx.lineWidth = 0.8;
    for (const b of buildings) {
      if (b.poly) { ctx.beginPath(); b.poly.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z))); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      else S.turned(ctx, b.x, b.z, b.a, () => { ctx.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); ctx.strokeRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); });
    }
    if (cl) S.turned(ctx, cl.x, cl.z, cl.a, () => ctx.fillRect(cl.x - cl.w / 2, cl.z - cl.d / 2, cl.w, cl.d));
    ctx.fillStyle = '#3a2c1c'; ctx.font = '600 9px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const b of buildings) ctx.fillText(String(b.id), b.x, b.z);
    ctx.fillStyle = '#efe6d6';
    for (const v of villas) S.turned(ctx, v.pivot.x, v.pivot.z, v.rot, () => { const r = S.villaRect(v, 0, 0, S.VILLA_W, S.VILLA_D); ctx.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0); ctx.strokeRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0); });
    ctx.fillStyle = '#3a2c1c'; ctx.font = '600 6px Inter, sans-serif';
    for (const v of villas) ctx.fillText(v.id, v.wx ?? v.x, v.wz ?? v.z);
  }

  setTime('day');
  progress('Ready', 1);

  // See-through things (water, glass rails, nets, lamp glows) get a fixed drawing order. Sorted by
  // distance instead, these big merged meshes swap places as the camera moves and flicker.
  scene.traverse((o) => {
    const m = o.material;
    if (!o.isMesh || !m || Array.isArray(m) || !m.transparent || o.renderOrder) return;
    o.renderOrder = m === M.water ? 1 : m === M.glow ? 3 : 2;
  });

  const dummy = new THREE.Object3D();
  function update(dt, time) {
    const n = M.water.normalMap;
    n.offset.x = time * 0.012; n.offset.y = time * 0.008;
    movers.forEach((m, i) => {
      m.d += m.v * dt;
      const p = m.lane.path.at(m.d);
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, Math.atan2(-p.dz, p.dx), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      for (const mesh of moverMesh) mesh.setMatrixAt(i, dummy.matrix);
    });
    for (const mesh of moverMesh) mesh.instanceMatrix.needsUpdate = true;
  }
  /** Photo leaves at street level, crisp drawn leaves from the air. */
  function setFoliage(street) {
    for (const [k, f] of Object.entries(foliage)) {
      const m = M[k], v = street ? f.street : f.air;
      const recompile = !!m.emissiveMap !== !!v.emissiveMap || m.alphaToCoverage !== v.alphaToCoverage;
      m.map = v.map; m.color.setHex(v.color); m.alphaTest = v.alphaTest; m.emissive.setHex(v.emissive);
      m.emissiveMap = v.emissiveMap; m.alphaToCoverage = v.alphaToCoverage;
      if (recompile) m.needsUpdate = true;
    }
  }
  setFoliage(false);
  function setStreetFocus(v) {
    const was = streetFocus; streetFocus = v ? v.clone().setY(0) : null;
    // Going down to the street or back up to the air switches between the two daylights and leaves.
    if (!was !== !streetFocus) setFoliage(!!streetFocus);
    if (!was !== !streetFocus && currentName === 'day') setTime('day');
    fitShadow(!was !== !streetFocus);
  }
  function walkHeight(x, z) {
    if (showHome) {
      const [px, pz] = showHome.toPlan(x, z);
      const floor = S.VILLA_LEVELS[0];
      if (px >= 0 && px <= S.VILLA_W && pz >= 0 && pz <= S.VILLA_D) return floor;
      if (px > 5.52 && px < 7.61 && pz > S.VILLA_D && pz < S.VILLA_D + 0.87) {
        return Math.ceil((S.VILLA_D + 0.87 - pz) / 0.29) * floor / 3;
      }
      if (px >= -0.4 && px <= S.VILLA_W + 0.4 && pz < 0 && pz > -3.2) return 0.06;
    }
    return S.golfHeight(x, z);
  }

  // The developer's own 3D models, loaded after the world is up (each file once, copied per use).
  const modelsReady = placeModels(scene, renderer, buildings, villas, clubModel);
  return {
    modelsReady,
    scene, buildings, villas, colliders, minimap, mapBounds: G, setTime, update, setStreetFocus, walkHeight, showHome,
    highlight: (key, box) => place(HL[key], box), get time() { return current; },
    stats: { trees: plan.broad.length + plan.palms.length, cars: plan.cars.length, lamps: plan.lamps.length },
  };
}
