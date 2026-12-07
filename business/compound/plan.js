/* Livinai Compound Explorer: draws a home's 2D floor plan as SVG from its 3D tour data. */

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f2 = (n) => Math.round(n * 1000) / 1000;

function area(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s / 2);
}
function centroid(poly) {
  let x = 0, y = 0, a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], c = p[0] * q[1] - q[0] * p[1];
    x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; a += c;
  }
  if (Math.abs(a) < 1e-6) return poly[0];
  return [x / (3 * a), y / (3 * a)];
}
function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function onSeg(p, a, b, eps = 0.03) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  if (!L2) return false;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  if (t < -0.001 || t > 1.001) return false;
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < eps;
}

function kind(name) {
  const n = String(name).toLowerCase();
  if (/bath|wc|toilet|shower|laundry/.test(n)) return 'wet';
  if (/kitchen/.test(n)) return 'kitchen';
  if (/hall|corridor|entr|lobby|passage|stair|landing/.test(n)) return 'hall';
  if (/balcon|terrace/.test(n)) return 'out';
  return 'wood';
}
const FILL = { wood: 'url(#pl-wood)', wet: 'url(#pl-tile)', kitchen: 'url(#pl-tile2)', hall: '#f3efe7', out: '#eef1ea' };

/** Returns SVG markup. Coordinates are metres. */
export function planSVG(tour, { mirror = false, title = '', bounds = null } = {}) {
  const sc = tour.scene;
  const raw = sc.roomPolygons.map((p) => {
    const q = p.slice();
    const a = q[0], b = q[q.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) q.pop();
    return q;
  });
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  raw.flat().forEach(([x, z]) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); });
  // This floor's own size, for the measurements; `bounds` only keeps floors in the same place.
  const own = { minX, maxX, minZ, maxZ };
  if (bounds) ({ minX, maxX, minZ, maxZ } = bounds);
  const W = maxX - minX, H = maxZ - minZ;
  const T = ([x, z]) => [mirror ? maxX - x : x - minX, z - minZ];
  const polys = raw.map((p) => p.map(T));
  const names = tour.roomNames || [];

  const walls = wallSegments(polys, names);

  const BG = '#fbf9f5';
  const out = [];
  out.push(`<defs>
    <pattern id="pl-wood" width="1.2" height="0.18" patternUnits="userSpaceOnUse"><rect width="1.2" height="0.18" fill="#efe3cf"/><path d="M0 0.18H1.2M0.55 0V0.18" stroke="#e0d0b6" stroke-width="0.012"/></pattern>
    <pattern id="pl-tile" width="0.3" height="0.3" patternUnits="userSpaceOnUse"><rect width="0.3" height="0.3" fill="#e7eef0"/><path d="M0 0.3H0.3V0" fill="none" stroke="#d3dee2" stroke-width="0.012"/></pattern>
    <pattern id="pl-tile2" width="0.6" height="0.6" patternUnits="userSpaceOnUse"><rect width="0.6" height="0.6" fill="#ecebe6"/><path d="M0 0.6H0.6V0" fill="none" stroke="#dcdad3" stroke-width="0.014"/></pattern>
  </defs>`);
  polys.forEach((p, i) => {
    out.push(`<polygon points="${p.map((v) => v.map(f2).join(',')).join(' ')}" fill="${FILL[kind(names[i])]}" data-room="${i}"/>`);
  });

  // Furniture outlines.
  for (const f of sc.furniture || []) {
    if (!f.pivot || !f.width || !f.depth) continue;
    const [px, pz] = T([f.pivot[0], f.pivot[2]]);
    const ang = ((mirror ? f.yaw : -f.yaw) * 180) / Math.PI;
    const w = f.width, d = f.depth, l = String(f.label || '').toLowerCase();
    const tr = `translate(${f2(px)} ${f2(pz)}) rotate(${f2(ang)})`;
    if (/rug|pergola/.test(l)) {
      out.push(`<rect transform="${tr}" x="${f2(-w / 2)}" y="${f2(-d / 2)}" width="${f2(w)}" height="${f2(d)}" rx="0.05" fill="rgba(180,135,74,.08)" stroke="#cdb18a" stroke-width="0.02" stroke-dasharray="0.08 0.06"/>`);
      continue;
    }
    let extra = '';
    // A piece's back is its +z side, as in the 3D tours: pillows and sofa backs are drawn there.
    if (/bed/.test(l) && !/side|table/.test(l)) {
      extra = `<rect x="${f2(-w / 2 + 0.1)}" y="${f2(d / 2 - 0.4)}" width="${f2(w / 2 - 0.15)}" height="0.32" rx="0.06" fill="#f4f1ea" stroke="#b9bdb8" stroke-width="0.015"/>
        <rect x="${f2(0.05)}" y="${f2(d / 2 - 0.4)}" width="${f2(w / 2 - 0.15)}" height="0.32" rx="0.06" fill="#f4f1ea" stroke="#b9bdb8" stroke-width="0.015"/>
        <path d="M${f2(-w / 2)} ${f2(d / 2 - 0.55)}H${f2(w / 2)}" stroke="#b9bdb8" stroke-width="0.015"/>`;
    } else if (/sofa|armchair|chair/.test(l)) {
      extra = `<path d="M${f2(-w / 2 + 0.04)} ${f2(d / 2 - 0.2)}H${f2(w / 2 - 0.04)}" stroke="#b9bdb8" stroke-width="0.015"/>`;
    }
    const round = /round|coffee/.test(l) && Math.abs(w - d) < 0.1;
    out.push(`<g transform="${tr}">${round
      ? `<circle r="${f2(w / 2)}" fill="#ffffff" stroke="#9fa5a0" stroke-width="0.022"/>`
      : `<rect x="${f2(-w / 2)}" y="${f2(-d / 2)}" width="${f2(w)}" height="${f2(d)}" rx="0.05" fill="#ffffff" stroke="#9fa5a0" stroke-width="0.022"/>`}${extra}</g>`);
  }

  // Walls.
  const line = (a, b, wdt, col, cap = 'square') => `<line x1="${f2(a[0])}" y1="${f2(a[1])}" x2="${f2(b[0])}" y2="${f2(b[1])}" stroke="${col}" stroke-width="${wdt}" stroke-linecap="${cap}"/>`;
  for (const w of walls) if (!w.ext) out.push(line(w.a, w.b, 0.12, '#3a403c'));
  for (const w of walls) if (w.ext && !w.rail) out.push(line(w.a, w.b, 0.26, '#232826'));
  // Terrace and balcony edges: a parapet / glass rail, drawn lighter.
  for (const w of walls) if (w.rail) out.push(line(w.a, w.b, 0.12, '#7d857f'));

  // Stairs: treads, the half landing and which way is up.
  const st = sc.stairs;
  if (st) {
    const sx = (x) => (mirror ? maxX - x : x - minX), sz = (z) => z - minZ;
    const run = (x0, x1, label, upward) => {
      const step = (st.zLanding - st.zFoot) / st.risers;
      for (let k = 0; k <= st.risers; k++) out.push(line([sx(x0), sz(st.zFoot + k * step)], [sx(x1), sz(st.zFoot + k * step)], 0.015, '#8d938e', 'butt'));
      const cx = sx((x0 + x1) / 2);
      const a = upward ? [cx, sz(st.zFoot + 0.25)] : [cx, sz(st.zLanding - 0.25)], b = upward ? [cx, sz(st.zLanding - 0.2)] : [cx, sz(st.zFoot + 0.3)];
      out.push(line(a, b, 0.03, '#b4874a', 'round'));
      const d = upward ? 1 : -1;
      out.push(`<path d="M${f2(b[0] - 0.16)} ${f2(b[1] - d * 0.2)}L${f2(b[0])} ${f2(b[1])}L${f2(b[0] + 0.16)} ${f2(b[1] - d * 0.2)}" fill="none" stroke="#b4874a" stroke-width="0.03" stroke-linecap="round"/>`);
      out.push(`<text x="${f2(cx)}" y="${f2(sz(upward ? st.zFoot + 0.05 : st.zFoot + 0.05) - 0.06)}" font-size="0.2" font-weight="600" fill="#8a6a3c" text-anchor="middle">${label}</text>`);
    };
    out.push(line([sx(st.x0), sz(st.zLanding)], [sx(st.x1), sz(st.zLanding)], 0.02, '#8d938e', 'butt'));
    out.push(line([sx(st.mid), sz(st.zFoot)], [sx(st.mid), sz(st.zLanding)], 0.03, '#6f7671', 'butt'));
    if (st.up) run(st.x0, st.mid, 'UP', true);
    if (st.down) run(st.mid, st.x1, 'DOWN', false);
    else out.push(line([sx(st.mid), sz(st.zFoot + 1.2)], [sx(st.x1), sz(st.zFoot + 0.7)], 0.02, '#8d938e', 'butt'));
  }

  // Doors and windows.
  for (const o of sc.openings || []) {
    const a = T(o.points[0]), b = T(o.points[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (!len) continue;
    out.push(line(a, b, 0.3, BG, 'butt'));
    if (o.type === 'opening' || o.noLeaf) continue;
    if (o.type === 'slide' || o.type === 'balcony') {
      const nx = -dy / len, ny = dx / len, h = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      out.push(line([a[0] + nx * 0.05, a[1] + ny * 0.05], [h[0] + dx * 0.04 / len + nx * 0.05, h[1] + dy * 0.04 / len + ny * 0.05], 0.035, '#5c7380', 'butt'));
      out.push(line([h[0] - dx * 0.04 / len - nx * 0.05, h[1] - dy * 0.04 / len - ny * 0.05], [b[0] - nx * 0.05, b[1] - ny * 0.05], 0.035, '#5c7380', 'butt'));
      continue;
    }
    if (o.type === 'window') {
      const nx = -dy / len, ny = dx / len;
      for (const s of [-0.09, 0, 0.09]) out.push(line([a[0] + nx * s, a[1] + ny * s], [b[0] + nx * s, b[1] + ny * s], 0.022, '#5c7380', 'butt'));
      out.push(line(a, [a[0] + nx * 0.001, a[1] + ny * 0.001], 0.001, BG));
      continue;
    }
    // Swing the door into the first room it belongs to.
    const room = polys[o.roomIndices?.[0] ?? 0];
    let nx = -dy / len, ny = dx / len;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (room && !inside([mid[0] + nx * 0.3, mid[1] + ny * 0.3], room)) { nx = -nx; ny = -ny; }
    const leaf = [a[0] + nx * len, a[1] + ny * len];
    const v1 = [leaf[0] - a[0], leaf[1] - a[1]], v2 = [b[0] - a[0], b[1] - a[1]];
    const sweep = v1[0] * v2[1] - v1[1] * v2[0] > 0 ? 1 : 0;
    out.push(`<path d="M${f2(leaf[0])} ${f2(leaf[1])}A${f2(len)} ${f2(len)} 0 0 ${sweep} ${f2(b[0])} ${f2(b[1])}" fill="none" stroke="#8d938e" stroke-width="0.018" stroke-dasharray="0.05 0.04"/>`);
    out.push(line(a, leaf, 0.04, '#3a403c', 'butt'));
    if (o.entrance || (!('entrance' in o) && (o.roomIndices || []).length === 1)) {
      const ax = mid[0] - nx * 0.75, ay = mid[1] - ny * 0.75;
      out.push(`<g transform="translate(${f2(ax)} ${f2(ay)}) rotate(${f2((Math.atan2(ny, nx) * 180) / Math.PI)})"><path d="M-0.22 -0.2L0.14 0L-0.22 0.2" fill="none" stroke="#b4874a" stroke-width="0.06" stroke-linecap="round" stroke-linejoin="round"/></g>`);
      out.push(`<text x="${f2(mid[0] - nx * 1.1)}" y="${f2(mid[1] - ny * 1.1 + 0.08)}" font-size="0.24" fill="#8a6a3c" text-anchor="middle" font-weight="600" letter-spacing="0.02">ENTRANCE</text>`);
    }
  }

  // Room names and sizes.
  polys.forEach((p, i) => {
    const [cx, cy] = centroid(p);
    const a = area(p), small = a < 6;
    out.push(`<text x="${f2(cx)}" y="${f2(cy - (small ? 0.02 : 0.06))}" text-anchor="middle" font-size="${small ? 0.26 : 0.34}" font-weight="600" fill="#1f2622">${esc(names[i] || `Room ${i + 1}`)}</text>`);
    out.push(`<text x="${f2(cx)}" y="${f2(cy + (small ? 0.3 : 0.38))}" text-anchor="middle" font-size="${small ? 0.22 : 0.27}" fill="#6b5d54">${a.toFixed(1)} m²</text>`);
  });

  // Overall dimensions.
  const dim = (x1, y1, x2, y2, text, vertical) => {
    const tick = vertical ? `M${x1 - 0.12} ${y1}H${x1 + 0.12}M${x2 - 0.12} ${y2}H${x2 + 0.12}` : `M${x1} ${y1 - 0.12}V${y1 + 0.12}M${x2} ${y2 - 0.12}V${y2 + 0.12}`;
    const tx = vertical ? `<text transform="translate(${f2(x1 - 0.22)} ${f2((y1 + y2) / 2)}) rotate(-90)" text-anchor="middle" font-size="0.26" fill="#6b5d54">${text}</text>`
      : `<text x="${f2((x1 + x2) / 2)}" y="${f2(y1 - 0.2)}" text-anchor="middle" font-size="0.26" fill="#6b5d54">${text}</text>`;
    return `<path d="M${f2(x1)} ${f2(y1)}L${f2(x2)} ${f2(y2)}${tick}" stroke="#8a918b" stroke-width="0.02" fill="none"/>${tx}`;
  };
  const ox = [T([own.minX, 0])[0], T([own.maxX, 0])[0]].sort((p, q) => p - q), oz = [own.minZ - minZ, own.maxZ - minZ];
  out.push(dim(ox[0], oz[0] - 0.75, ox[1], oz[0] - 0.75, `${(own.maxX - own.minX).toFixed(2)} m`, false));
  out.push(dim(ox[0] - 0.75, oz[0], ox[0] - 0.75, oz[1], `${(own.maxZ - own.minZ).toFixed(2)} m`, true));

  const m = 1.25;
  return `<svg class="plan-svg" viewBox="${f2(-m)} ${f2(-m)} ${f2(W + m * 2)} ${f2(H + m * 2)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title || 'Floor plan')}" font-family="Inter, system-ui, sans-serif">${out.join('')}</svg>`;
}

/** Wall pieces: outside walls are thicker than inside ones; edges only a terrace has are rails. */
export function wallSegments(polys, names = []) {
  const edges = [];
  polys.forEach((p, pi) => p.forEach((a, i) => edges.push({ a, b: p[(i + 1) % p.length], pi })));
  const verts = polys.flat();
  const walls = [];
  for (const e of edges) {
    const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], L2 = dx * dx + dy * dy;
    const ts = [0, 1];
    for (const v of verts) if (onSeg(v, e.a, e.b)) { const t = ((v[0] - e.a[0]) * dx + (v[1] - e.a[1]) * dy) / L2; if (t > 0.001 && t < 0.999) ts.push(t); }
    ts.sort((x, y) => x - y);
    for (let i = 0; i < ts.length - 1; i++) {
      if (ts[i + 1] - ts[i] < 1e-3) continue;
      const a = [e.a[0] + dx * ts[i], e.a[1] + dy * ts[i]], b = [e.a[0] + dx * ts[i + 1], e.a[1] + dy * ts[i + 1]];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const other = edges.find((o) => o.pi !== e.pi && onSeg(mid, o.a, o.b));
      if (other && other.pi < e.pi) continue; // each shared wall once
      const outside = (pi) => kind(names[pi]) === 'out';
      const rail = !other ? outside(e.pi) : false;
      walls.push({ a, b, ext: !other || outside(e.pi) !== outside(other.pi), rail, rooms: other ? [e.pi, other.pi] : [e.pi] });
    }
  }
  return walls;
}

export function totalArea(tour) {
  return tour.scene.roomPolygons.reduce((s, p) => s + area(p.slice(0, p.length - 1)), 0);
}
