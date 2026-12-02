/* Livinai Compound Explorer: textures drawn in the browser (no image downloads). */
import * as THREE from 'three';

export function rng(seed) {
  let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function periodicNoise(period, rand) {
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** Tileable fractal noise for a size×size image. Returns f(px, py) in about 0..1. */
export function fbm(size, seed, { base = 4, octaves = 5, gain = 0.5 } = {}) {
  const rand = rng(seed);
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push({ n: periodicNoise(base << o, rand), f: (base << o) / size });
  return (x, y) => {
    let v = 0, amp = 1, total = 0;
    for (const l of layers) { v += l.n(x * l.f, y * l.f) * amp; total += amp; amp *= gain; }
    return v / total;
  };
}

export function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Fill a canvas pixel by pixel. fn(x, y, out) writes r, g, b (0..255) into out. */
function pixels(size, fn) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data, out = [0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      fn(x, y, out);
      const i = (y * size + x) * 4;
      d[i] = out[0]; d[i + 1] = out[1]; d[i + 2] = out[2]; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function colorTexture(c, { repeat = true, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

/**
 * One RGBA "detail" texture used by the ground: R = paving joints, G = asphalt grain,
 * B = grass blades, A = soft general variation. 0.5 means "no change".
 */
export function groundDetail(size = 512) {
  const data = new Uint8Array(size * size * 4);
  const rand = rng(7);
  const asph = fbm(size, 21, { base: 16, octaves: 3 });
  const grassLo = fbm(size, 33, { base: 8, octaves: 3 });
  const gen = fbm(size, 45, { base: 4, octaves: 5 });
  // Pavers: 6 across × 12 rows in one tile (tile = 1.2 m → 20 × 10 cm stones).
  const pw = size / 6, ph = size / 12;
  const stoneTone = [];
  const r2 = rng(99);
  for (let i = 0; i < 6 * 12; i++) stoneTone.push(0.44 + r2() * 0.14);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / ph);
    const off = (row % 2) * pw * 0.5;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const xx = (x + off) % size;
      const col = Math.floor(xx / pw);
      const ex = Math.min(xx - col * pw, (col + 1) * pw - xx);
      const ey = Math.min(y - row * ph, (row + 1) * ph - y);
      const edge = Math.min(ex, ey);
      let pav = stoneTone[(row * 6 + col) % stoneTone.length] + (rand() - 0.5) * 0.05;
      if (edge < 1.6) pav = 0.27; else if (edge < 3) pav -= 0.05;
      data[i] = clamp255(pav * 255);
      let a = 0.5 + (asph(x, y) - 0.5) * 0.22 + (rand() - 0.5) * 0.16;
      if (rand() < 0.012) a += 0.18;
      data[i + 1] = clamp255(a * 255);
      // Grass: streaky blades plus clumps.
      const blade = (rand() - 0.5) * 0.28;
      data[i + 2] = clamp255((0.5 + (grassLo(x, y) - 0.5) * 0.35 + blade) * 255);
      data[i + 3] = clamp255((0.5 + (gen(x, y) - 0.5) * 0.4 + (rand() - 0.5) * 0.05) * 255);
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Smooth render plaster (tile = 3 m). */
export function plasterTexture(size = 512) {
  const n = fbm(size, 5, { base: 4, octaves: 6 });
  const rand = rng(6);
  return pixels(size, (x, y, o) => {
    const v = 0.93 + (n(x, y) - 0.5) * 0.12 + (rand() - 0.5) * 0.03;
    o[0] = clamp255(v * 255); o[1] = clamp255(v * 252); o[2] = clamp255(v * 246);
  });
}

/** Travertine-like stone cladding, 60 × 120 cm panels (tile = 2.4 m). */
export function stoneTexture(size = 512) {
  const n = fbm(size, 8, { base: 8, octaves: 5 });
  const vein = fbm(size, 9, { base: 4, octaves: 3 });
  const rand = rng(10);
  const cols = 4, rows = 2, pw = size / cols, ph = size / rows;
  const tones = Array.from({ length: cols * rows * 2 }, () => 0.9 + rand() * 0.12);
  return pixels(size, (x, y, o) => {
    const row = Math.floor(y / ph), off = (row % 2) * pw * 0.5;
    const xx = (x + off) % size, col = Math.floor(xx / pw);
    const ex = Math.min(xx - col * pw, (col + 1) * pw - xx), ey = Math.min(y - row * ph, (row + 1) * ph - y);
    let v = tones[(row * cols + col) % tones.length] + (n(x, y) - 0.5) * 0.12 + (rand() - 0.5) * 0.04;
    v -= Math.max(0, Math.sin(vein(x, y) * 40) - 0.9) * 0.6;
    if (Math.min(ex, ey) < 1.5) v *= 0.72;
    o[0] = clamp255(v * 214); o[1] = clamp255(v * 196); o[2] = clamp255(v * 166);
  });
}

/**
 * Grey versions of the facade materials, to be tinted with a colour from the developer's photos
 * (the material's colour multiplies them, so they stay near white). Tiles: plaster and concrete
 * 3 m, stone 2.4 m, brick 1.2 m, wood 2 m, metal 3 m.
 */
export function shadeTexture(kind, size = 512) {
  const n = fbm(size, 5 + kind.length, { base: 4, octaves: 6 });
  const rand = rng(40 + kind.length);
  if (kind === 'stone') {
    const cols = 4, rows = 2, pw = size / cols, ph = size / rows;
    const tones = Array.from({ length: cols * rows * 2 }, () => 0.9 + rand() * 0.1);
    return pixels(size, (x, y, o) => {
      const row = Math.floor(y / ph), off = (row % 2) * pw * 0.5, xx = (x + off) % size, col = Math.floor(xx / pw);
      const e = Math.min(xx - col * pw, (col + 1) * pw - xx, y - row * ph, (row + 1) * ph - y);
      let v = tones[(row * cols + col) % tones.length] + (n(x, y) - 0.5) * 0.12 + (rand() - 0.5) * 0.04;
      if (e < 1.5) v *= 0.74;
      o[0] = o[1] = o[2] = clamp255(v * 255);
    });
  }
  if (kind === 'brick') {
    // 24 x 7.5 cm bricks: 5 across, 16 rows in 1.2 m.
    const cols = 5, rows = 16, pw = size / cols, ph = size / rows;
    const tones = Array.from({ length: cols * rows }, () => 0.8 + rand() * 0.2);
    return pixels(size, (x, y, o) => {
      const row = Math.floor(y / ph), off = (row % 2) * pw * 0.5, xx = (x + off) % size, col = Math.floor(xx / pw);
      const e = Math.min(xx - col * pw, (col + 1) * pw - xx, y - row * ph, (row + 1) * ph - y);
      const v = e < 2 ? 1.05 : tones[(row * cols + col) % tones.length] + (n(x, y) - 0.5) * 0.1 + (rand() - 0.5) * 0.06;
      o[0] = o[1] = o[2] = clamp255(v * 240);
    });
  }
  if (kind === 'wood') {
    const boards = 8, tone = Array.from({ length: boards }, () => 0.85 + rand() * 0.2);
    return pixels(size, (x, y, o) => {
      const b = Math.floor((y / size) * boards);
      let v = tone[b] + Math.sin((x / size) * 60 + n(x, y * 0.2) * 18) * 0.06 + (rand() - 0.5) * 0.05;
      if ((y % (size / boards)) < 1.2) v *= 0.6;
      o[0] = o[1] = o[2] = clamp255(v * 245);
    });
  }
  if (kind === 'concrete' || kind === 'metal') {
    // Concrete: 1.5 x 1 m panels with fine joints. Metal: standing seams every 50 cm.
    const metal = kind === 'metal';
    return pixels(size, (x, y, o) => {
      let v = (metal ? 0.95 : 0.92) + (n(x, y) - 0.5) * (metal ? 0.04 : 0.14) + (rand() - 0.5) * (metal ? 0.01 : 0.05);
      if (metal ? x % (size / 6) < 2 : x % (size / 2) < 1.5 || y % (size / 3) < 1.5) v *= metal ? 0.7 : 0.8;
      o[0] = o[1] = o[2] = clamp255(v * 255);
    });
  }
  return pixels(size, (x, y, o) => {
    const v = 0.94 + (n(x, y) - 0.5) * 0.12 + (rand() - 0.5) * 0.03;
    o[0] = o[1] = o[2] = clamp255(v * 255);
  });
}

/** Warm wood boards for louvres and soffits (tile = 2 m). */
export function woodTexture(size = 256) {
  const n = fbm(size, 12, { base: 2, octaves: 4 });
  const rand = rng(13);
  const boards = 8;
  const tone = Array.from({ length: boards }, () => 0.85 + rand() * 0.3);
  return pixels(size, (x, y, o) => {
    const b = Math.floor((y / size) * boards);
    const grain = Math.sin((x / size) * 60 + n(x, y * 0.2) * 18) * 0.06;
    let v = tone[b] + grain + (rand() - 0.5) * 0.05;
    if ((y % (size / boards)) < 1.2) v *= 0.55;
    o[0] = clamp255(v * 150); o[1] = clamp255(v * 102); o[2] = clamp255(v * 66);
  });
}

/** Palm bark rings, wrapped round the trunk. */
export function barkTexture(size = 256) {
  const n = fbm(size, 14, { base: 4, octaves: 4 });
  const rand = rng(15);
  return pixels(size, (x, y, o) => {
    const ring = (y % 16) / 16;
    let v = 0.62 + (n(x, y) - 0.5) * 0.3 + (rand() - 0.5) * 0.08;
    v *= 0.78 + 0.22 * Math.sin(ring * Math.PI);
    o[0] = clamp255(v * 150); o[1] = clamp255(v * 124); o[2] = clamp255(v * 96);
  });
}

/** Pool mosaic tiles (tile = 1 m). */
export function poolTileTexture(size = 256) {
  const rand = rng(16);
  const cells = 20, cs = size / cells;
  const tones = Array.from({ length: cells * cells }, () => rand());
  return pixels(size, (x, y, o) => {
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    const t = tones[cy * cells + cx];
    const edge = Math.min(x % cs, y % cs) < 1;
    const v = edge ? 0.86 : 1;
    o[0] = clamp255((120 + t * 50) * v); o[1] = clamp255((200 + t * 30) * v); o[2] = clamp255((222 + t * 25) * v);
  });
}

/** Normal map for rippling water. */
export function waterNormals(size = 256) {
  const n = fbm(size, 17, { base: 4, octaves: 5, gain: 0.55 });
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = n(x, y);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * 6, ny = (u - d) * 6, nz = 1;
      const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      data[i] = (nx * 0.5 + 0.5) * 255; data[i + 1] = (ny * 0.5 + 0.5) * 255; data[i + 2] = (nz * 0.5 + 0.5) * 255; data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A clump of leaves on a transparent card (for tree crowns and shrubs). */
export function leafCard(size = 256, seed = 18, palette = [[62, 96, 40], [84, 120, 50], [48, 78, 34], [104, 136, 60]]) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const rand = rng(seed);
  for (let i = 0; i < 260; i++) {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * size * 0.42;
    const x = size / 2 + Math.cos(a) * r, y = size / 2 + Math.sin(a) * r;
    const p = palette[Math.floor(rand() * palette.length)];
    const shade = 0.75 + rand() * 0.45;
    ctx.fillStyle = `rgb(${clamp255(p[0] * shade)},${clamp255(p[1] * shade)},${clamp255(p[2] * shade)})`;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI * 2);
    ctx.beginPath();
    const L = size * (0.035 + rand() * 0.03);
    ctx.ellipse(0, 0, L, L * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A palm frond: a rib with many thin leaflets, on a transparent strip. */
export function frondTexture(w = 128, h = 512) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const rand = rng(19);
  ctx.lineCap = 'round';
  for (let y = 6; y < h - 4; y += 3.2) {
    const t = y / h;
    const len = (w * 0.48) * Math.sin(Math.min(1, t * 1.15) * Math.PI) * (0.85 + rand() * 0.2) + 6;
    for (const s of [-1, 1]) {
      const g = 0.78 + rand() * 0.35;
      ctx.strokeStyle = `rgb(${clamp255(70 * g)},${clamp255(104 * g)},${clamp255(46 * g)})`;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(w / 2, y);
      ctx.quadraticCurveTo(w / 2 + s * len * 0.6, y + 6, w / 2 + s * len, y + 18 + t * 10);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = 'rgb(120,116,70)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Soft round glow, for street-light pools on the ground at night. */
export function glowTexture(size = 128) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Text on a transparent card (signs and building numbers). */
export function textTexture(text, { font = '600 120px Fraunces, Georgia, serif', color = '#3a2c1c', w = 1024, h = 192 } = {}) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
