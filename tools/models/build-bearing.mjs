// Builds apps/web/public/models/bearing.glb: a 6205-2RS deep groove ball bearing modelled in code (real ISO 6205 dimensions).
//
//   python -I tools/models/build-textures.py      (once, or when the textures change)
//   node tools/models/build-bearing.mjs [output.glb]
//
// Geometry is made with three.js (LatheGeometry for the rings and seals, SphereGeometry / BoxGeometry / CylinderGeometry for the
// balls and the cage) and written as a binary glTF 2.0 by hand (no browser APIs needed). The file uses KHR_mesh_quantization
// (8-bit normals, 16-bit UVs) and EXT_texture_webp to stay small; both are supported by three's GLTFLoader.
//
// Node names are the contract with apps/web/src/app/pages/home/bearing-model-parts.ts:
//   outer_ring, inner_ring, cage, ball_01 .. ball_09, seal_front, seal_back
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const out = process.argv[2] ?? join(root, 'apps/web/public/models/bearing.glb');
const three = await import(pathToFileURL(join(root, 'node_modules/three/build/three.module.js')).href);
const { mergeGeometries } = await import(pathToFileURL(join(root, 'node_modules/three/examples/jsm/utils/BufferGeometryUtils.js')).href);
const { LatheGeometry, SphereGeometry, BoxGeometry, CylinderGeometry, Vector2, Matrix4, Euler, Quaternion, Vector3 } = three;
const layout = JSON.parse(readFileSync(join(here, 'layout.json'), 'utf8'));

// ── ISO 6205 (millimetres) ────────────────────────────────────────────────────
const D_BORE = 25;
const D_OUT = 52;
const B = 15;
const BALL_D = 7.938; // 5/16"
const BALLS = 9;
const PITCH_D = 38.5;
const GROOVE_R = 0.52 * BALL_D; // raceway groove radius
const EDGE = 0.8; // edge radius of the ring corners
const R_OUT = D_OUT / 2;
const R_BORE = D_BORE / 2;
const H = B / 2;
const PITCH_R = PITCH_D / 2;
const BALL_R = BALL_D / 2;
const INNER_SHOULDER_R = 16.9;
const OUTER_SHOULDER_R = 21.85;
const SEGMENTS = 96;
const MM = 0.001;

// ── profile helpers: a profile point is [radius, y] ───────────────────────────
const arc = (cx, cy, r, a0, a1, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const mirrorRun = (run) => run.map(([r, y]) => [r, -y]).reverse();

function outerRingRuns() {
  const ec = [R_OUT - EDGE, H - EDGE];
  const gc = PITCH_R + BALL_R - GROOVE_R; // groove arc centre radius (outer raceway bottom = pitch + ball radius)
  const gy = Math.sqrt(GROOVE_R ** 2 - (OUTER_SHOULDER_R - gc) ** 2);
  const gAngle = (Math.asin(gy / GROOVE_R) * 180) / Math.PI;
  const upper = [
    { name: 'corner_od', pts: arc(ec[0], ec[1], EDGE, 0, 90, 4) },
    { name: 'face', pts: [[R_OUT - EDGE, H], [22.9, H]] },
    { name: 'chamfer', pts: [[22.9, H], [22.4, H - 0.5]] },
    { name: 'lip', pts: [[22.4, H - 0.5], [22.4, 6.3]] },
    // seal recess: a groove cut into the inside of the ring near each face
    { name: 'recess_cap', pts: [[22.4, 6.3], [23.4, 6.3]] },
    { name: 'recess_wall', pts: [[23.4, 6.3], [23.4, 5.3]] },
    { name: 'recess_floor', pts: [[23.4, 5.3], [OUTER_SHOULDER_R, 5.3]] },
    { name: 'shoulder', pts: [[OUTER_SHOULDER_R, 5.3], [OUTER_SHOULDER_R, gy]] },
  ];
  const lower = upper.map((r) => ({ name: r.name + '_b', pts: mirrorRun(r.pts) }));
  const groove = { name: 'groove', pts: arc(gc, 0, GROOVE_R, gAngle, -gAngle, 18) };
  return [{ name: 'od', pts: [[R_OUT, -(H - EDGE)], [R_OUT, H - EDGE]], slot: 'engrave' }, ...upper, ...lower, groove];
}

function innerRingRuns() {
  const gc = PITCH_R - BALL_R + GROOVE_R; // groove arc centre radius (inner raceway bottom = pitch - ball radius)
  const gy = Math.sqrt(GROOVE_R ** 2 - (gc - INNER_SHOULDER_R) ** 2);
  const upper = [
    { name: 'corner_bore', pts: arc(R_BORE + EDGE, H - EDGE, EDGE, 180, 90, 4) },
    { name: 'face', pts: [[R_BORE + EDGE, H], [INNER_SHOULDER_R - EDGE, H]] },
    { name: 'corner_shoulder', pts: arc(INNER_SHOULDER_R - EDGE, H - EDGE, EDGE, 90, 0, 4) },
    { name: 'shoulder', pts: [[INNER_SHOULDER_R, H - EDGE], [INNER_SHOULDER_R, gy]] },
  ];
  const lower = upper.map((r) => ({ name: r.name + '_b', pts: mirrorRun(r.pts) }));
  // the inner groove bulges toward the axis: r = gc - GROOVE_R * cos(t)
  const steps = 18;
  const a = Math.asin(gy / GROOVE_R);
  const groove = {
    name: 'groove',
    pts: Array.from({ length: steps + 1 }, (_, i) => {
      const t = a - (2 * a * i) / steps;
      return [gc - GROOVE_R * Math.cos(t), GROOVE_R * Math.sin(t)];
    }),
  };
  return [{ name: 'bore', pts: [[R_BORE, -(H - EDGE)], [R_BORE, H - EDGE]] }, ...upper, ...lower, groove];
}

function sealRuns() {
  // Front seal (y > 0), one closed S-shaped cross-section of moulded rubber (the steel insert inside is not modelled):
  // a thick outer bead that sits in the outer-ring recess, a thin stepped web, and an inner lip that touches the inner ring shoulder.
  return [
    {
      name: 'seal',
      pts: [
        [23.35, 5.35], [23.35, 6.2], [22.45, 6.2], [22.1, 5.95], // outer bead
        [20.6, 5.95], [20.2, 5.7], [18.0, 5.7], // web, stepped down
        [17.5, 5.95], [17.15, 5.9], [16.95, 5.55], // sealing lip, rounded
        [17.3, 5.2], [18.0, 5.3], [20.2, 5.3], [20.6, 5.55], [22.1, 5.55], [22.45, 5.35], [23.35, 5.35],
      ],
    },
  ];
}

const arcLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : s), 0);

/** A lathe surface per run, UV v remapped into the run's slot of the texture, merged into one geometry in metres. */
function latheMesh(runs, { slots }) {
  const main = slots ? layout.ringMainSlot : [0, 1];
  const mainRuns = runs.filter((r) => r.slot !== 'engrave');
  const total = mainRuns.reduce((s, r) => s + arcLength(r.pts), 0);
  let cursor = main[0];
  const parts = runs.map((run) => {
    const g = new LatheGeometry(run.pts.map(([r, y]) => new Vector2(r * MM, y * MM)), SEGMENTS);
    let v0;
    let v1;
    if (run.slot === 'engrave') [v0, v1] = layout.engraveSlot;
    else {
      v0 = cursor;
      cursor += ((main[1] - main[0]) * arcLength(run.pts)) / total;
      v1 = cursor;
    }
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
    return g;
  });
  return mergeGeometries(parts, false);
}

// ── cage: two pressed-steel ribbon halves ─────────────────────────────────────
// Each half is a thin sheet (SHEET mm) that follows a flat bridge at the mid plane and wraps a hemispherical pocket around every
// ball (clearance CLEARANCE). The halves sit back to back and are joined by one domed rivet per bridge (visible on both faces).
const SHEET = 0.7;
const CLEARANCE = 0.15;
const POCKET_R = BALL_R + CLEARANCE;
const BRIDGE_HALF = 3.0; // half width of the flat bridge between pockets
const FLARE_Y = 0.9; // the spherical pocket ends here and flares out smoothly into the flat bridge
const FLARE_START = Math.sqrt(POCKET_R ** 2 - FLARE_Y ** 2);
const FLARE_END = FLARE_START + 0.6;
const POCKET_EDGE = FLARE_END + 0.2;
const COLS_PER_BALL = 22;
const ROWS = 12;

/** Sheet height above the mid plane at distance d from a ball axis: spherical pocket, then a rounded flare down to the bridge. */
function sheetHeight(d) {
  if (d <= FLARE_START) return Math.sqrt(POCKET_R ** 2 - d * d);
  if (d >= FLARE_END) return 0;
  const t = (d - FLARE_START) / (FLARE_END - FLARE_START);
  return FLARE_Y * (1 - t * t * (3 - 2 * t));
}

function cageHalf(sign) {
  const cols = BALLS * COLS_PER_BALL;
  const ball = (i) => [Math.cos((i / BALLS) * Math.PI * 2) * PITCH_R, Math.sin((i / BALLS) * Math.PI * 2) * PITCH_R];
  const height = (x, z) => {
    let h = 0;
    for (let i = 0; i < BALLS; i++) {
      const [bx, bz] = ball(i);
      h = Math.max(h, sheetHeight(Math.hypot(x - bx, z - bz)));
    }
    return h;
  };
  /** Sheet surface height and unit normal at plane position (x, z) (normal from central differences). */
  const surface = (x, z) => {
    const e = 0.05;
    const h = height(x, z);
    const hx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const hz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const len = Math.hypot(hx, 1, hz);
    return { h, n: [-hx / len, 1 / len, -hz / len] };
  };
  const inner = [];
  const outer = [];
  for (let j = 0; j <= cols; j++) {
    const phi = ((j % cols) / cols) * Math.PI * 2;
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    // ribbon half width at this angle: the bridge band, widened by the pocket circle of the nearest ball
    let w = BRIDGE_HALF;
    for (let i = 0; i < BALLS; i++) {
      const arc = Math.abs(((((phi - (i / BALLS) * Math.PI * 2) / (Math.PI * 2)) % 1) + 1.5) % 1 - 0.5) * (Math.PI * 2 * PITCH_R);
      if (arc < POCKET_EDGE) w = Math.max(w, Math.sqrt(POCKET_EDGE ** 2 - arc ** 2));
    }
    for (let k = 0; k <= ROWS; k++) {
      const rho = PITCH_R + (-1 + (2 * k) / ROWS) * w;
      const x = c * rho;
      const z = sn * rho;
      const { h, n } = surface(x, z);
      const p = [x, sign * h, z];
      const nn = [n[0], sign * n[1], n[2]];
      inner.push(p);
      outer.push([p[0] + nn[0] * SHEET, p[1] + nn[1] * SHEET, p[2] + nn[2] * SHEET]);
    }
  }
  const verts = [];
  const push = (arr) => arr.forEach((p) => verts.push(p[0] * MM, p[1] * MM, p[2] * MM));
  push(inner);
  push(outer);
  const idx = [];
  const stride = ROWS + 1;
  const total = inner.length;
  for (let j = 0; j < cols; j++) {
    for (let k = 0; k < ROWS; k++) {
      const a = j * stride + k;
      const b = a + 1;
      const c2 = a + stride;
      const d = c2 + 1;
      idx.push(a, c2, b, b, c2, d); // inner skin
      idx.push(total + a, total + b, total + c2, total + b, total + d, total + c2); // outer skin
    }
    // edge walls (sheet thickness) along both ribbon edges
    for (const k of [0, ROWS]) {
      const a = j * stride + k;
      const c2 = a + stride;
      idx.push(a, total + a, c2, c2, total + a, total + c2);
    }
  }
  const g = new three.BufferGeometry();
  g.setAttribute('position', new three.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new three.Float32BufferAttribute(new Array((verts.length / 3) * 2).fill(0.5), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function cageMesh() {
  const parts = [cageHalf(1), cageHalf(-1)];
  for (let i = 0; i < BALLS; i++) {
    const b = ((i + 0.5) / BALLS) * Math.PI * 2;
    const x = Math.cos(b) * PITCH_R * MM;
    const z = Math.sin(b) * PITCH_R * MM;
    for (const sign of [1, -1]) {
      // domed rivet head: a small sphere cap standing 0.55 mm proud of the outer face of the sheet
      const head = new SphereGeometry(1.05 * MM, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2);
      const m = new Matrix4().makeTranslation(x, sign * (SHEET - 0.5) * MM, z);
      if (sign < 0) m.multiply(new Matrix4().makeRotationX(Math.PI));
      head.applyMatrix4(m);
      parts.push(head);
    }
    // rivet shank through both sheets
    const shank = new CylinderGeometry(0.6 * MM, 0.6 * MM, 2 * SHEET * MM, 10, 1, true);
    shank.applyMatrix4(new Matrix4().makeTranslation(x, 0, z));
    parts.push(shank);
  }
  const merged = mergeGeometries(parts, false);
  return merged;
}

// ── glb writer ────────────────────────────────────────────────────────────────
const bin = [];
let binLength = 0;
const bufferViews = [];
const accessors = [];
function pushView(buffer, extra = {}) {
  const pad = (4 - (binLength % 4)) % 4;
  if (pad) {
    bin.push(Buffer.alloc(pad));
    binLength += pad;
  }
  bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: buffer.length, ...extra });
  bin.push(buffer);
  binLength += buffer.length;
  return bufferViews.length - 1;
}

/** Writes a BufferGeometry as quantised glTF accessors and returns the primitive attributes + indices. */
function writeGeometry(geo) {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const n = pos.count;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const pbuf = Buffer.alloc(n * 12);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const v = pos.array[i * 3 + k];
      pbuf.writeFloatLE(v, i * 12 + k * 4);
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    }
  }
  const nbuf = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) nbuf.writeInt8(Math.max(-127, Math.min(127, Math.round(nor.array[i * 3 + k] * 127))), i * 4 + k);
  const ubuf = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    ubuf.writeUInt16LE(Math.max(0, Math.min(65535, Math.round(uv.array[i * 2] * 65535))), i * 4);
    ubuf.writeUInt16LE(Math.max(0, Math.min(65535, Math.round(uv.array[i * 2 + 1] * 65535))), i * 4 + 2);
  }
  const idx = geo.getIndex();
  const wide = n > 65535;
  const ibuf = Buffer.alloc(idx.count * (wide ? 4 : 2));
  for (let i = 0; i < idx.count; i++) (wide ? ibuf.writeUInt32LE(idx.array[i], i * 4) : ibuf.writeUInt16LE(idx.array[i], i * 2));

  const acc = (view, componentType, count, type, extra = {}) => {
    accessors.push({ bufferView: view, componentType, count, type, ...extra });
    return accessors.length - 1;
  };
  return {
    attributes: {
      POSITION: acc(pushView(pbuf, { target: 34962 }), 5126, n, 'VEC3', { min, max }),
      NORMAL: acc(pushView(nbuf, { target: 34962, byteStride: 4 }), 5120, n, 'VEC3', { normalized: true }),
      TEXCOORD_0: acc(pushView(ubuf, { target: 34962, byteStride: 4 }), 5123, n, 'VEC2', { normalized: true }),
    },
    indices: acc(pushView(ibuf, { target: 34963 }), wide ? 5125 : 5123, idx.count, 'SCALAR'),
    triangles: idx.count / 3,
    vertices: n,
  };
}

const texDir = join(here, 'textures');
const textureFiles = ['ring_metal_rough.webp', 'ring_normal.webp', 'ball_metal_rough.webp', 'seal_normal.webp'];
for (const f of textureFiles) if (!existsSync(join(texDir, f))) throw new Error(`missing ${f}: run python -I tools/models/build-textures.py first`);
const images = textureFiles.map((f) => ({ bufferView: pushView(readFileSync(join(texDir, f))), mimeType: 'image/webp' }));
const textures = images.map((_, i) => ({ extensions: { EXT_texture_webp: { source: i } }, sampler: 0 }));

const materials = [
  { name: 'ring_steel', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.36, 0.375, 0.4, 1], metallicFactor: 1, roughnessFactor: 0.85, metallicRoughnessTexture: { index: 0 } }, normalTexture: { index: 1, scale: 1 } },
  { name: 'ball_steel', pbrMetallicRoughness: { baseColorFactor: [0.78, 0.8, 0.83, 1], metallicFactor: 1, roughnessFactor: 3.2, metallicRoughnessTexture: { index: 2 } } },
  // pressed steel: the same family as the rings, darker and more matte (it carries a roughness texture so the scene keeps this material)
  { name: 'cage_steel', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.3, 0.31, 0.33, 1], metallicFactor: 1, roughnessFactor: 1.1, metallicRoughnessTexture: { index: 0 } } },
  { name: 'seal_rubber', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.03, 0.03, 0.033, 1], metallicFactor: 0, roughnessFactor: 0.95 }, normalTexture: { index: 3, scale: 0.8 } },
];

const meshes = [];
const nodes = [];
const stats = [];
function addMesh(name, geo, material) {
  const w = writeGeometry(geo);
  meshes.push({ name, primitives: [{ attributes: w.attributes, indices: w.indices, material }] });
  stats.push(`${name}: ${w.vertices} vertices, ${w.triangles} triangles`);
  return meshes.length - 1;
}

const outerMesh = addMesh('outer_ring', latheMesh(outerRingRuns(), { slots: true }), 0);
const innerMesh = addMesh('inner_ring', latheMesh(innerRingRuns(), { slots: true }), 0);
const cage = addMesh('cage', cageMesh(), 2);
const ballMesh = addMesh('ball', new SphereGeometry(BALL_R * MM, 32, 24), 1);
const sealMesh = addMesh('seal', latheMesh(sealRuns(), { slots: false }), 3);

const children = [];
const node = (n) => {
  nodes.push(n);
  children.push(nodes.length); // index is shifted by the root node at 0
};
// DEBUG_PARTS=cage builds a file without the rings and seals, to inspect the cage (never ship it)
const only = process.env.DEBUG_PARTS === 'cage';
if (!only) node({ name: 'outer_ring', mesh: outerMesh });
if (!only) node({ name: 'inner_ring', mesh: innerMesh });
node({ name: 'cage', mesh: cage });
for (let i = 0; i < BALLS; i++) {
  const a = (i / BALLS) * Math.PI * 2;
  node({ name: `ball_${String(i + 1).padStart(2, '0')}`, mesh: ballMesh, translation: [Math.cos(a) * PITCH_R * MM, 0, Math.sin(a) * PITCH_R * MM] });
}
if (!only) node({ name: 'seal_front', mesh: sealMesh });
if (!only) node({ name: 'seal_back', mesh: sealMesh, scale: [1, -1, 1] }); // mirrored copy of the same mesh

const json = {
  asset: { version: '2.0', generator: 'tools/models/build-bearing.mjs', copyright: 'Rodalaser (generated, ISO 6205 dimensions)' },
  extensionsUsed: ['KHR_mesh_quantization', 'EXT_texture_webp'],
  extensionsRequired: ['KHR_mesh_quantization', 'EXT_texture_webp'],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'bearing_6205_2rs', children }, ...nodes],
  meshes,
  materials,
  textures,
  images,
  samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
  accessors,
  bufferViews,
  buffers: [{ byteLength: binLength }],
};

const pad = (b, byte) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, byte)]);
const jsonChunk = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
const binChunk = pad(Buffer.concat(bin), 0);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
const chunkHeader = (len, type) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(len, 0);
  h.writeUInt32LE(type, 4);
  return h;
};
const glb = Buffer.concat([header, chunkHeader(jsonChunk.length, 0x4e4f534a), jsonChunk, chunkHeader(binChunk.length, 0x004e4942), binChunk]);
writeFileSync(out, glb);
console.log(stats.join('\n'));
console.log(`wrote ${out}: ${(glb.length / 1024).toFixed(0)} KB (geometry ${((binLength - images.reduce((s, _, i) => s + readFileSync(join(texDir, textureFiles[i])).length, 0)) / 1024).toFixed(0)} KB, textures ${(images.reduce((s, _, i) => s + readFileSync(join(texDir, textureFiles[i])).length, 0) / 1024).toFixed(0)} KB)`);
