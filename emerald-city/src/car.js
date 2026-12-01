// Parametric lofted car bodies (coupe / sedan / SUV). One smooth skin is split into
// paint, glazing, light bars and trim, so reflections flow across the whole shape.
import * as THREE from 'three';
import { MB, curve, smoothstep, lerp } from './util.js';
import { patch } from './atmosphere.js';

const SPECS = {
  coupe: {
    L: 4.56, W: 1.94, wheelR: 0.345, axF: 1.38, axR: -1.30, clr: 0.17,
    belt: [[-1, 0.78], [-0.93, 0.875], [-0.62, 0.895], [-0.2, 0.86], [0.3, 0.83], [0.62, 0.755], [0.9, 0.66], [1, 0.50]],
    roof: [[-0.74, 0.90], [-0.5, 1.085], [-0.25, 1.235], [-0.02, 1.27], [0.12, 1.21], [0.25, 1.04], [0.39, 0.845]],
    roofW: 0.60, ws: [0.04, 0.37], rw: [-0.70, -0.27],
  },
  sedan: {
    L: 4.82, W: 1.86, wheelR: 0.33, axF: 1.45, axR: -1.42, clr: 0.20,
    belt: [[-1, 0.74], [-0.94, 0.93], [-0.6, 0.965], [0.4, 0.92], [0.7, 0.86], [0.93, 0.74], [1, 0.54]],
    roof: [[-0.64, 0.975], [-0.5, 1.26], [-0.3, 1.42], [0.0, 1.45], [0.14, 1.37], [0.29, 1.13], [0.42, 0.93]],
    roofW: 0.62, ws: [0.07, 0.40], rw: [-0.62, -0.36],
  },
  suv: {
    L: 4.72, W: 1.95, wheelR: 0.38, axF: 1.42, axR: -1.38, clr: 0.27,
    belt: [[-1, 0.90], [-0.96, 1.07], [0.44, 1.06], [0.7, 1.0], [0.93, 0.86], [1, 0.60]],
    roof: [[-0.975, 1.09], [-0.92, 1.52], [-0.6, 1.70], [0.0, 1.72], [0.17, 1.63], [0.33, 1.31], [0.45, 1.08]],
    roofW: 0.70, ws: [0.10, 0.43], rw: [-0.97, -0.90],
  },
};

function wheelInto(mb, R, x, z, side, detail, tag) {
  const seg = detail ? 22 : 10, k = R / 0.345, w = 0.135;
  const m = new THREE.Matrix4().makeRotationZ(-side * Math.PI / 2).setPosition(x, R, z);
  mb.matrix(m);
  mb.set('color', 0.018, 0.018, 0.02); tag(0);
  mb.lathe([[0.215 * k, -w], [0.305 * k, -w * 1.02], [0.336 * k, -w * 0.78], [0.345 * k, -w * 0.35], [0.345 * k, w * 0.35], [0.336 * k, w * 0.78], [0.305 * k, w * 1.02], [0.215 * k, w]], seg);
  mb.set('color', 0.05, 0.05, 0.055);
  mb.lathe([[0.215 * k, w], [0.215 * k, -w]], seg);                 // inner barrel
  mb.lathe([[0.0, w * 0.2], [0.215 * k, w * 0.55]], seg);           // dished face
  mb.set('color', 0.55, 0.56, 0.58); tag(4);
  mb.lathe([[0.2 * k, w * 0.9], [0.228 * k, w * 0.98], [0.228 * k, w * 0.6]], seg);  // rim lip
  if (detail) {
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2;
      const sm = new THREE.Matrix4().makeRotationY(a).setPosition(0, w * 0.72, 0);
      mb.matrix(m.clone().multiply(sm));
      mb.box(0.11 * k, 0, 0, 0.2 * k, 0.03, 0.05 * k);
      mb.box(0.11 * k, 0, 0.035 * k, 0.2 * k, 0.03, 0.02 * k);
    }
    mb.matrix(m);
  }
  mb.lathe([[0.0, w * 0.86], [0.055 * k, w * 0.84], [0.06 * k, w * 0.6]], 10);
  mb.set('color', 0.22, 0.22, 0.23);
  mb.lathe([[0.19 * k, w * 0.2], [0.05 * k, w * 0.25]], seg);       // brake disc
  mb.matrix(null); tag(0);
}

export function buildCar(type = 'coupe', detail = true) {
  const S = SPECS[type], half = S.L / 2, Wh = S.W / 2;
  const belt = curve(S.belt), roofC = curve(S.roof);
  const r0 = S.roof[0][0], r1 = S.roof[S.roof.length - 1][0];
  const NS = detail ? 60 : 30, RING = 16;
  const pos = [], zs = [];
  const Ra = S.wheelR + 0.085;
  for (let s = 0; s <= NS; s++) {
    const u = s / NS * 2 - 1;
    const zn = Math.sign(u) * (1 - Math.pow(1 - Math.abs(u), 1.9));
    zs.push(zn);
    const z = zn * half;
    const w = Wh * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(zn), 8)), 0.25) * (1 - 0.035 * Math.pow(Math.abs(zn), 2));
    let b = S.clr + 0.06 * smoothstep(0.86, 1, Math.abs(zn));
    for (const ax of [S.axF, S.axR]) { const dz = z - ax; if (Math.abs(dz) < Ra) b = Math.max(b, S.wheelR + Math.sqrt(Ra * Ra - dz * dz)); }
    const t = belt(zn);
    b = Math.min(b, t - 0.05);
    const yr = zn > r0 && zn < r1 ? Math.max(roofC(zn), t + 0.02) : t + 0.02;
    const g = smoothstep(0.0, 0.2, yr - t);
    const wr = lerp(w * 0.88, Math.min(S.roofW, w), g);
    const hp = [
      [0, b], [w * 0.80, b], [w * 0.99, b + 0.11], [w, lerp(b, t, 0.55)], [w * 0.985, t - 0.07], [w * 0.935, t],
      [lerp(w * 0.86, wr + 0.035, g), lerp(t + 0.012, yr - 0.045, g)], [wr * 0.84, lerp(t + 0.018, yr - 0.006, g)], [0, lerp(t + 0.022, yr + 0.012, g)],
    ];
    for (let k = 0; k < RING; k++) {
      const h = k <= 8 ? hp[k] : hp[16 - k];
      pos.push(k <= 8 ? h[0] : -h[0], h[1], z);
    }
  }
  // smooth normals over the whole skin
  const nrm = new Float32Array(pos.length);
  const quads = [];
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let s = 0; s < NS; s++) for (let e = 0; e < RING; e++) {
    const a = s * RING + e, b = s * RING + (e + 1) % RING, c = (s + 1) * RING + (e + 1) % RING, d = (s + 1) * RING + e;
    const pa = P(a), pb = P(b), pc = P(c), pd = P(d);
    const ux = pc[0] - pa[0], uy = pc[1] - pa[1], uz = pc[2] - pa[2], vx = pd[0] - pb[0], vy = pd[1] - pb[1], vz = pd[2] - pb[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c, d]) { nrm[i * 3] += nx; nrm[i * 3 + 1] += ny; nrm[i * 3 + 2] += nz; }
    const zm = (zs[s] + zs[s + 1]) / 2;
    const seg = e < 8 ? e : 15 - e;      // mirrored ring segment id 0..7
    let kind = 'paint';
    const gAt = (zz) => (zz > r0 && zz < r1 ? smoothstep(0, 0.2, Math.max(roofC(zz), belt(zz) + 0.02) - belt(zz)) : 0);
    const gm = gAt(zm);
    if (seg === 7 && gm > 0.3 && ((zm > S.ws[0] && zm < S.ws[1] - 0.012) || (zm > S.rw[0] + 0.012 && zm < S.rw[1]))) kind = 'glass';
    else if (seg === 5 && gm > 0.7 && zm > S.rw[0] + 0.05 && zm < S.ws[1] - 0.07 && Math.abs(zm - (S.ws[0] - 0.13)) > 0.016) kind = 'glass';
    else if (seg === 0 || seg === 1) kind = 'trim';
    else if (seg === 4 && zm > 0.885 && zm < 0.978) kind = 'head';
    else if (seg === 3 && zm > 0.975) kind = 'trim';                     // grille
    else if (seg === 4 && zm < -0.955) kind = 'tail';
    else if (seg === 3 && zm < -0.975) kind = 'trim';
    quads.push({ a, b, c, d, kind });
  }
  // orient consistently outward
  let flip = false;
  { const q = quads[Math.floor(NS / 2) * RING + 3]; const p = P(q.a); flip = nrm[q.a * 3] * p[0] < 0; }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = (Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1) * (flip ? -1 : 1);
    nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
  }
  const paint = new MB(), rest = new MB({ color: 3, aEm: 1 });
  const tag = (v) => rest.set('aEm', v);
  for (let i = 0; i < pos.length / 3; i++) paint.v(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
  const KC = { glass: [[0.035, 0.045, 0.055], 3], trim: [[0.025, 0.026, 0.028], 0], head: [[0.55, 0.56, 0.58], 1], tail: [[0.5, 0.02, 0.02], 2] };
  for (const q of quads) {
    if (q.kind === 'paint') { if (flip) paint.i.push(q.a, q.c, q.b, q.a, q.d, q.c); else paint.i.push(q.a, q.b, q.c, q.a, q.c, q.d); continue; }
    const [c, em] = KC[q.kind]; rest.set('color', ...c); tag(em);
    const ids = [q.a, q.b, q.c, q.d].map((i) => rest.v(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]));
    if (flip) rest.i.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]); else rest.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  // mirrors
  const mz = (S.ws[1] - 0.06) * half, my = belt(S.ws[1] - 0.06) + 0.10;
  for (const sx of [-1, 1]) { paint.box(sx * (Wh + 0.07), my, mz, 0.2, 0.11, 0.13); paint.box(sx * (Wh - 0.03), my - 0.03, mz + 0.02, 0.12, 0.05, 0.06); }
  // underbody, plate, exhausts
  tag(0); rest.set('color', 0.012, 0.012, 0.014);
  rest.box(0, (S.clr + S.wheelR + Ra) / 2 + 0.02, 0, S.W * 0.62, S.wheelR + Ra - S.clr, S.L * 0.86);
  rest.set('color', 0.75, 0.75, 0.72); rest.box(0, belt(-1) - 0.16, -half - 0.004, 0.46, 0.115, 0.02);
  rest.set('color', 0.3, 0.3, 0.31); tag(4);
  for (const sx of [-0.52, 0.52]) rest.tube([sx, S.clr + 0.07, -half + 0.12], [sx, S.clr + 0.07, -half - 0.03], 0.05, 8);
  tag(0);
  const wheelPos = [[Wh - 0.14, S.axF, 1], [-(Wh - 0.14), S.axF, -1], [Wh - 0.14, S.axR, 1], [-(Wh - 0.14), S.axR, -1]];
  let wheelGeo = null;
  if (detail) { const wm = new MB({ color: 3, aEm: 1 }); wheelInto(wm, S.wheelR, 0, 0, 1, true, (v) => wm.set('aEm', v)); wheelGeo = wm.build(); wheelGeo.translate(0, -S.wheelR, 0); }
  else for (const [x, z, sd] of wheelPos) wheelInto(rest, S.wheelR, x, z, sd, false, tag);
  return { paint: paint.build(), rest: rest.build(), wheelGeo, wheelPos, spec: S };
}

export const carU = { uBrake: { value: 0 }, uHead: { value: 1 } };
export function paintMaterial(color = 0x9a1c1c) {
  return patch(new THREE.MeshPhysicalMaterial({ color, metalness: 0.6, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.03 }), {
    frag: `gEnvOcc = 0.92; gAmbOcc = 0.95;`, key: 'paint',
  });
}
export function restMaterial(uniforms = carU) {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 }), {
    uniforms,
    vertPars: `attribute float aEm; flat varying float vEm;`, vert: `vEm = aEm;`,
    fragPars: `flat varying float vEm; uniform float uBrake, uHead;`,
    frag: /* glsl */ `
      float em = floor(vEm + 0.5);
      if (em == 3.0) { roughnessFactor = 0.05; metalnessFactor = 0.95; gEnvOcc = 0.85; }
      else if (em == 4.0) { roughnessFactor = 0.26; metalnessFactor = 1.0; }
      else if (em == 1.0) { totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * (1.1 + uNight * 6.0) * uHead; roughnessFactor = 0.2; }
      else if (em == 2.0) { totalEmissiveRadiance += vec3(1.0, 0.04, 0.02) * (0.3 + uNight * 2.2 + uBrake * 7.0); roughnessFactor = 0.2; }`,
    key: 'carrest',
  });
}

let _blobTex = null;
export function blobTexture() {
  if (_blobTex) return _blobTex;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 64, 4, 32, 64, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.78)'); grd.addColorStop(0.55, 'rgba(0,0,0,0.5)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.setTransform(1, 0, 0, 2, 0, -64); g.fillStyle = grd; g.fillRect(0, 0, 64, 128);
  _blobTex = new THREE.CanvasTexture(c);
  return _blobTex;
}
export function blobMaterial() {
  return patch(new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}
export function blobGeometry(S) {
  const g = new THREE.PlaneGeometry(S.W * 1.32, S.L * 1.22); g.rotateX(-Math.PI / 2); g.translate(0, 0.035, 0); return g;
}
