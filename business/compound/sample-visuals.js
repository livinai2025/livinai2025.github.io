import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { rng } from './tex.js?v=22';

// CC0 textures from ambientCG (Travertine001) and Poly Haven (oak_wood_planks,
// palm_tree_bark, concrete_pavement_02, asphalt_02, grass_ground, shrub_01,
// grass_medium_01 and kloofendal_38d_partly_cloudy_puresky).
const detailURL = (file) => new URL(`./detail/${file}`, import.meta.url).href;

export async function loadSampleVisuals(anisotropy) {
  const loader = new THREE.TextureLoader();
  const color = ['travertine', 'wood', 'bark', 'shrubs', 'grass'];
  const data = ['travertine-normal', 'wood-normal', 'bark-normal', 'ground-grain'];
  const sky = new RGBELoader().loadAsync(detailURL('day-sky.hdr')).then((texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    return texture;
  }).catch(() => null);
  const textures = await Promise.all([...color, ...data].map(async (key) => {
    try {
      const texture = await loader.loadAsync(detailURL(`${key}.webp`));
      texture.colorSpace = color.includes(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = anisotropy;
      if (key !== 'shrubs' && key !== 'grass') texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      return [key, texture];
    } catch (error) {
      console.warn(`Compound texture ${key} could not load.`, error);
      return [key, null];
    }
  }));
  return { ...Object.fromEntries(textures), sky };
}

export function applySampleMaterials(M, assets, multisampled) {
  const surface = (material, key, color, normal) => {
    if (assets[key]) {
      material.map = assets[key];
      material.color.setHex(color);
      material.normalMap = assets[`${key}-normal`];
      material.normalScale.setScalar(normal);
    }
  };
  surface(M.stone, 'travertine', 0xfff2de, 0.85);
  surface(M.plasterA, 'travertine', 0xfaf2e7, 0.32);
  surface(M.plasterB, 'travertine', 0xe6d6bf, 0.36);
  surface(M.wood, 'wood', 0x765946, 0.7);
  surface(M.bark, 'bark', 0xf1dcc1, 0.85);
  if (assets.bark) {
    assets.bark.repeat.set(1.5, 2.5);
    if (M.bark.normalMap) M.bark.normalMap.repeat.copy(assets.bark.repeat);
  }
  M.palmLeaf = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.8, vertexColors: true, side: THREE.DoubleSide,
    emissive: 0x3d4b23, emissiveIntensity: 0.16,
  });
  if (assets.shrubs) {
    for (const mat of [M.leaves, M.shrub]) {
      mat.map = assets.shrubs;
      mat.color.setHex(0xc9dbc3);
      mat.alphaTest = 0.34;
      mat.alphaToCoverage = multisampled;
      mat.emissive.setHex(0x61754c);
      mat.emissiveMap = assets.shrubs;
      mat.emissiveIntensity = 0.16;
    }
  }
  if (assets.grass) {
    M.ornamental = new THREE.MeshStandardMaterial({
      map: assets.grass, color: 0xffebbc, side: THREE.DoubleSide, roughness: 1,
      alphaTest: 0.35, alphaToCoverage: multisampled, emissive: 0x434320, emissiveIntensity: 0.18,
    });
  }
  M.interiorGlass = new THREE.MeshPhysicalMaterial({
    color: 0xc8e0dc, metalness: 0.08, roughness: 0.18, transparent: true, opacity: 0.13,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.55, clearcoat: 0.22, specularIntensity: 0.35,
  });
}

/** Each leaflet is actual two-sided curved geometry so crowns hold up during a close walk. */
export function datePalmCrown(seed, h) {
  const random = rng(seed);
  const position = [], color = [], index = [];
  const length = 3.6 + (h - 7.5) * 0.055;
  const bend = 0.5 + rng(seed)() * 0.6; // The same bend as the trunk.
  const light = new THREE.Color(), shade = new THREE.Color();
  const layers = [
    { count: 8, pitch: 0.32, fall: 2.4, size: 1.1, hue: 0.19 },
    { count: 9, pitch: 0.74, fall: 1.65, size: 1, hue: 0.23 },
    { count: 6, pitch: 1.16, fall: 1.1, size: 0.8, hue: 0.24 },
  ];
  for (const layer of layers) for (let i = 0; i < layer.count; i++) {
    const az = (i + random() * 0.55) * 2 * Math.PI / layer.count + layer.pitch;
    const x = Math.cos(az), z = Math.sin(az), nx = -z, nz = x;
    const len = length * layer.size * (0.89 + random() * 0.24);
    const run = len * Math.cos(layer.pitch);
    const rise = len * Math.sin(layer.pitch);
    const center = (t) => [bend + run * x * t, h + 0.14 + rise * t - layer.fall * t * t, run * z * t];
    const add = (point, tint) => { position.push(...point); color.push(tint.r, tint.g, tint.b); };
    for (let j = 0; j < 21; j++) {
      const t = 0.06 + j / 23;
      for (const side of [-1, 1]) {
        const root = center(t + random() * 0.013);
        const leaflet = (0.19 + 0.66 * Math.sin(t * Math.PI)) * (0.89 + random() * 0.34) * (1.13 - t * 0.61);
        const sideLength = leaflet * side;
        const tip = [root[0] + nx * sideLength + x * leaflet * 0.54,
          root[1] - leaflet * (0.43 + random() * 0.33), root[2] + nz * sideLength + z * leaflet * 0.54];
        const width = 0.033 + (1 - t) * 0.022;
        light.setHSL(layer.hue + random() * 0.025, 0.31 + random() * 0.18, 0.28 + random() * 0.12);
        shade.copy(light).multiplyScalar(0.77);
        const mid = root.map((v, k) => THREE.MathUtils.lerp(v, tip[k], 0.46));
        const start = position.length / 3;
        add(root, shade);
        add([mid[0] - x * width, mid[1] + 0.03, mid[2] - z * width], light);
        add([mid[0] + x * width, mid[1] - 0.045, mid[2] + z * width], shade);
        add(tip, light);
        index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
      }
    }
    shade.setHex(layer.pitch < 0.5 ? 0x846b39 : 0x7e9146);
    const start = position.length / 3;
    for (let j = 0; j <= 10; j++) {
      const t = j / 10;
      const [cx, cy, cz] = center(t);
      const w = 0.043 * (1.03 - t);
      add([cx + nx * w, cy + 0.01, cz + nz * w], shade);
      add([cx - nx * w, cy + 0.01, cz - nz * w], shade);
      if (j < 10) {
        const p = start + j * 2;
        index.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
      }
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  mesh.setIndex(index);
  mesh.computeVertexNormals();
  return mesh;
}
