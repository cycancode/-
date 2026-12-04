// Parametric car bodies. One smooth, dense skin per car; glazing, lamps, grilles, shut lines,
// handles and trim are drawn by the skin shader, so every edge stays crisp at any distance.
import * as THREE from 'three';
import { MB, curve, smoothstep, lerp } from './util.js';
import { patch } from './atmosphere.js';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';

const SPECS = {
  coupe: {
    L: 4.58, W: 1.95, wheelR: 0.35, axF: 1.39, axR: -1.31, clr: 0.155,
    belt: [[-1, 0.80], [-0.94, 0.885], [-0.66, 0.905], [-0.2, 0.865], [0.3, 0.835], [0.60, 0.77], [0.86, 0.685], [0.96, 0.60], [1, 0.50]],
    roof: [[-0.76, 0.905], [-0.52, 1.085], [-0.27, 1.235], [-0.03, 1.275], [0.10, 1.225], [0.24, 1.065], [0.40, 0.84]],
    roofW: 0.585, ws: [0.045, 0.385], rw: [-0.73, -0.285], side: [-0.62, 0.375], bp: -0.115, door: [-0.13, 0.36], cowl: 0.405, deck: -0.75, fuel: -0.33,
  },
  sedan: {
    L: 4.84, W: 1.87, wheelR: 0.335, axF: 1.46, axR: -1.42, clr: 0.19,
    belt: [[-1, 0.78], [-0.95, 0.94], [-0.6, 0.97], [0.4, 0.925], [0.7, 0.865], [0.9, 0.77], [0.97, 0.66], [1, 0.55]],
    roof: [[-0.66, 0.975], [-0.52, 1.25], [-0.32, 1.415], [0.0, 1.45], [0.13, 1.385], [0.29, 1.14], [0.43, 0.93]],
    roofW: 0.61, ws: [0.06, 0.415], rw: [-0.645, -0.375], side: [-0.57, 0.40], bp: -0.02, door: [-0.36, 0.38], cowl: 0.43, deck: -0.67, fuel: -0.5,
  },
  suv: {
    L: 4.74, W: 1.96, wheelR: 0.385, axF: 1.43, axR: -1.39, clr: 0.26,
    belt: [[-1, 0.92], [-0.965, 1.07], [0.44, 1.06], [0.7, 1.0], [0.9, 0.90], [0.97, 0.76], [1, 0.62]],
    roof: [[-0.98, 1.09], [-0.93, 1.50], [-0.62, 1.70], [0.0, 1.72], [0.16, 1.64], [0.33, 1.32], [0.46, 1.08]],
    roofW: 0.69, ws: [0.09, 0.445], rw: [-0.975, -0.915], side: [-0.86, 0.43], bp: -0.03, door: [-0.38, 0.40], cowl: 0.46, deck: -0.99, fuel: -0.55,
  },
};

function wheelInto(mb, R, x, z, side, detail, tag) {
  const seg = detail ? 40 : 12, k = R / 0.35, w = 0.14;
  const m = new THREE.Matrix4().makeRotationZ(-side * Math.PI / 2).setPosition(x, R, z);
  const sub = (mm) => mb.matrix(m.clone().multiply(mm));
  mb.matrix(m);
  mb.set('color', 0.016, 0.016, 0.018); tag(5);
  // tyre: rounded shoulders, slightly bulged sidewalls
  mb.lathe([[0.232 * k, -w * 0.92], [0.262 * k, -w * 1.03], [0.305 * k, -w * 1.06], [0.333 * k, -w * 0.94], [0.347 * k, -w * 0.62], [0.350 * k, -w * 0.25],
    [0.350 * k, w * 0.25], [0.347 * k, w * 0.62], [0.333 * k, w * 0.94], [0.305 * k, w * 1.06], [0.262 * k, w * 1.03], [0.232 * k, w * 0.92]], seg);
  tag(0); mb.set('color', 0.03, 0.03, 0.033);
  mb.lathe([[0.232 * k, w * 0.9], [0.232 * k, -w * 0.9]], seg);                       // barrel
  mb.lathe([[0.232 * k, -w * 0.9], [0.0, -w * 0.9]], seg);                            // back plate
  // rim
  mb.set('color', 0.62, 0.63, 0.66); tag(4);
  mb.lathe([[0.205 * k, w * 0.55], [0.222 * k, w * 0.86], [0.236 * k, w * 0.95], [0.236 * k, w * 0.80]], seg);
  if (detail) {
    // five split spokes
    for (let i = 0; i < 5; i++) for (const off of [-0.16, 0.16]) {
      const a = i / 5 * Math.PI * 2 + off;
      sub(new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(0.16)).setPosition(Math.cos(a) * 0.128 * k, w * 0.66, -Math.sin(a) * 0.128 * k));
      mb.box(0, 0, 0, 0.175 * k, 0.022, 0.026 * k);
    }
    mb.matrix(m);
    mb.lathe([[0.0, w * 0.80], [0.035 * k, w * 0.80], [0.058 * k, w * 0.72], [0.062 * k, w * 0.5]], 18);   // hub
    mb.set('color', 0.25, 0.25, 0.26);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + 0.3; mb.tube([Math.cos(a) * 0.043 * k, w * 0.68, Math.sin(a) * 0.043 * k], [Math.cos(a) * 0.043 * k, w * 0.76, Math.sin(a) * 0.043 * k], 0.008, 6); }
    // brake disc + caliper
    mb.set('color', 0.36, 0.36, 0.38); tag(4);
    mb.lathe([[0.07 * k, w * 0.22], [0.195 * k, w * 0.22], [0.195 * k, w * 0.10], [0.07 * k, w * 0.10]], 36);
    mb.set('color', 0.62, 0.05, 0.03); tag(0);
    sub(new THREE.Matrix4().makeRotationY(-0.9).setPosition(Math.cos(0.9) * 0.155 * k, w * 0.2, Math.sin(0.9) * 0.155 * k));
    mb.box(0, 0, 0, 0.075 * k, 0.11, 0.14 * k);
    mb.matrix(m);
  } else {
    mb.lathe([[0.0, w * 0.62], [0.205 * k, w * 0.55]], seg);
    mb.set('color', 0.2, 0.2, 0.21);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; sub(new THREE.Matrix4().makeRotationY(a).setPosition(Math.cos(a) * 0.11 * k, w * 0.64, -Math.sin(a) * 0.11 * k)); mb.box(0, 0, 0, 0.19 * k, 0.02, 0.05 * k); }
    mb.matrix(m);
  }
  mb.matrix(null); tag(0);
}

export function buildCar(type = 'coupe', detail = true) {
  const S = SPECS[type], half = S.L / 2, Wh = S.W / 2;
  const belt = curve(S.belt), roofC = curve(S.roof);
  const r0 = S.roof[0][0], r1 = S.roof[S.roof.length - 1][0];
  const NS = detail ? 110 : 44, SUB = detail ? 5 : 2, HALF = 8 * SUB, RING = HALF * 2;
  const Ra = S.wheelR + 0.075;
  const pos = [], skin = [];
  const cr = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  };
  for (let s = 0; s <= NS; s++) {
    const u = s / NS * 2 - 1;
    const zn = Math.sign(u) * (1 - Math.pow(1 - Math.abs(u), 1.75));
    const z = zn * half;
    let w = Wh * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(zn), 7)), 0.27) * (1 - 0.04 * zn * zn);
    w *= 1 + 0.012 * Math.exp(-(((z - S.axF) / 0.5) ** 2)) + 0.022 * Math.exp(-(((z - S.axR) / 0.55) ** 2)) - 0.02 * Math.exp(-((z / 0.6) ** 2));
    let b = S.clr + 0.07 * smoothstep(0.84, 1, Math.abs(zn));
    for (const ax of [S.axF, S.axR]) { const dz = z - ax; if (Math.abs(dz) < Ra) b = Math.max(b, S.wheelR + Math.sqrt(Ra * Ra - dz * dz)); }
    const t = belt(zn);
    b = Math.min(b, t - 0.045);
    const yr = zn > r0 && zn < r1 ? Math.max(roofC(zn), t + 0.02) : t + 0.02;
    const g = smoothstep(0.0, 0.2, yr - t);
    const wr = lerp(w * 0.86, Math.min(S.roofW, w), g);
    const hp = [
      [0, b], [w * 0.80, b], [w * 0.985, b + Math.min(0.10, (t - b) * 0.28)], [w, lerp(b, t, 0.56)], [w * 0.988, t - Math.min(0.085, (t - b) * 0.22)], [w * 0.928, t - 0.006],
      [lerp(w * 0.80, wr + 0.03, g), lerp(t + 0.014, yr - 0.05, g)], [lerp(w * 0.5, wr * 0.82, g), lerp(t + 0.03, yr - 0.008, g)], [0, lerp(t + 0.04, yr + 0.012, g)],
    ];
    const at = (k) => (k < 0 ? [-hp[-k][0], hp[-k][1]] : k > 8 ? [-hp[16 - k][0], hp[16 - k][1]] : hp[k]);
    const half_ring = [];
    for (let k = 0; k < 8; k++) for (let i = 0; i < SUB; i++) {
      const tt = i / SUB, p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
      // keep the rocker corner and the beltline tight; let everything else flow
      const tight = k === 1 || k === 4;
      const x = tight ? lerp(lerp(p1[0], p2[0], tt), cr(p0[0], p1[0], p2[0], p3[0], tt), 0.45) : cr(p0[0], p1[0], p2[0], p3[0], tt);
      const y = tight ? lerp(lerp(p1[1], p2[1], tt), cr(p0[1], p1[1], p2[1], p3[1], tt), 0.45) : cr(p0[1], p1[1], p2[1], p3[1], tt);
      half_ring.push([Math.max(x, 0), y, k + tt]);
    }
    half_ring.push([0, hp[8][1], 8]);
    for (let k = 0; k < RING; k++) {
      const h = k <= HALF ? half_ring[k] : half_ring[RING - k];
      pos.push(k <= HALF ? h[0] : -h[0], h[1], z);
      skin.push(zn, h[2], g);
    }
  }
  const nrm = new Float32Array(pos.length), idx = [];
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let s = 0; s < NS; s++) for (let e = 0; e < RING; e++) {
    const a = s * RING + e, b = s * RING + (e + 1) % RING, c = (s + 1) * RING + (e + 1) % RING, d = (s + 1) * RING + e;
    const pa = P(a), pb = P(b), pc = P(c), pd = P(d);
    const ux = pc[0] - pa[0], uy = pc[1] - pa[1], uz = pc[2] - pa[2], vx = pd[0] - pb[0], vy = pd[1] - pb[1], vz = pd[2] - pb[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c, d]) { nrm[i * 3] += nx; nrm[i * 3 + 1] += ny; nrm[i * 3 + 2] += nz; }
    idx.push(a, b, c, a, c, d);
  }
  const probe = Math.floor(NS / 2) * RING + Math.floor(HALF * 0.4);
  const flip = nrm[probe * 3] * pos[probe * 3] < 0;
  for (let i = 0; i < nrm.length; i += 3) {
    const l = (Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1) * (flip ? -1 : 1);
    nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
  }
  if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  body.setAttribute('aSkin', new THREE.Float32BufferAttribute(skin, 3));
  body.setIndex(idx);
  body.computeBoundingSphere();

  // ---- everything that is not skin ----
  const rest = new MB({ color: 3, aEm: 1 });
  const tag = (v) => rest.set('aEm', v);
  tag(0); rest.set('color', 0.012, 0.012, 0.014);
  rest.box(0, S.clr + 0.17, 0, S.W * 0.60, 0.30, S.L * 0.80);          // underbody mass
  // door mirrors: stalk + shaped housing + glass
  const mzn = S.ws[1] - 0.075, mz = mzn * half, my = belt(mzn) + 0.105;
  const sph = new THREE.SphereGeometry(1, 14, 10);
  for (const sx of [-1, 1]) {
    tag(6);
    rest.geo(sph, new THREE.Matrix4().makeScale(0.105, 0.058, 0.07).setPosition(sx * (Wh + 0.05), my, mz));
    tag(0); rest.set('color', 0.015, 0.015, 0.017);
    rest.box(sx * (Wh - 0.02), my - 0.045, mz + 0.02, 0.13, 0.03, 0.07);
    tag(3); rest.set('color', 0.3, 0.33, 0.36);
    rest.box(sx * (Wh + 0.05), my, mz - 0.052, 0.16, 0.08, 0.012);
    tag(0); rest.set('color', 0.012, 0.012, 0.014);
  }
  // licence plates
  rest.set('color', 0.82, 0.83, 0.80); tag(7);
  rest.box(0, S.clr + 0.335, -half - 0.006, 0.52, 0.13, 0.016);
  rest.box(0, S.clr + 0.20, half + 0.004, 0.36, 0.11, 0.016);
  // exhaust finishers
  tag(4); rest.set('color', 0.5, 0.5, 0.52);
  for (const sx of [-0.50, 0.50]) { rest.tube([sx, S.clr + 0.085, -half + 0.10], [sx, S.clr + 0.085, -half - 0.035], 0.055, 14); }
  tag(0); rest.set('color', 0.01, 0.01, 0.01);
  for (const sx of [-0.50, 0.50]) rest.tube([sx, S.clr + 0.085, -half + 0.10], [sx, S.clr + 0.085, -half - 0.03], 0.044, 12);
  // roof antenna fin
  tag(6);
  rest.geo(sph, new THREE.Matrix4().makeScale(0.03, 0.045, 0.11).setPosition(0, roofC(Math.max(S.rw[1] - 0.02, r0 + 0.3)) + 0.02, (S.rw[1] + 0.03) * half));
  tag(0);
  const wheelPos = [[Wh - 0.155, S.axF, 1], [-(Wh - 0.155), S.axF, -1], [Wh - 0.155, S.axR, 1], [-(Wh - 0.155), S.axR, -1]];
  let wheelGeo = null;
  if (detail) { const wm = new MB({ color: 3, aEm: 1 }); wheelInto(wm, S.wheelR, 0, 0, 1, true, (v) => wm.set('aEm', v)); wheelGeo = wm.build(); wheelGeo.translate(0, -S.wheelR, 0); }
  else for (const [x, z, sd] of wheelPos) wheelInto(rest, S.wheelR, x, z, sd, false, tag);
  const skinU = {
    uDims: { value: new THREE.Vector4(half, Wh, S.clr, belt(0)) },
    uWs: { value: new THREE.Vector2(...S.ws) }, uRw: { value: new THREE.Vector2(...S.rw) }, uSide: { value: new THREE.Vector2(...S.side) },
    uLines: { value: new THREE.Vector4(S.door[0] * half, S.door[1] * half, S.cowl * half, S.deck * half) },
    uMisc: { value: new THREE.Vector4(S.bp, belt(0.95), belt(-0.975), S.fuel * half) },
  };
  return { body, rest: rest.build(), wheelGeo, wheelPos, spec: S, skinU };
}

export const carU = { uBrake: { value: 0 }, uHead: { value: 1 } };

const SKIN_FRAG = /* glsl */ `
{
  vec3 L = vLocal; float zn = vSkin.x, rv = vSkin.y, g = vSkin.z;
  float ax = abs(L.x), hl = uDims.x, Wh = uDims.y, clr = uDims.z;
  float ez = fwidth(zn) * 1.2 + 1e-4, ev = fwidth(rv) * 1.2 + 1e-4, el = fwidth(L.z) + fwidth(L.y) + 5e-4;
  vec3 paint = diffuseColor.rgb;
  vec3 col = paint; float rough = 0.27, metal = 0.55; gCC = 1.0;
  vec3 emis = vec3(0.0);
  // metallic flake + faint orange peel
  float fl = hash21(floor(L.zy * 1400.0) + floor(L.x * 1400.0) * 7.0);
  col *= 0.94 + 0.12 * fl;
  normal = normalize(normal + (vec3(fl, hash21(floor(L.zy * 1400.0) + 3.0), 0.5) - 0.5) * 0.035);
  // road film low on the body
  float dirt = smoothstep(0.62, 0.22, L.y) * (0.35 + 0.65 * vnoise(L.zy * 9.0)) * 0.30;
  col = mix(col, vec3(0.10, 0.09, 0.075), dirt); rough = mix(rough, 0.55, dirt);

  // ---------- shut lines ----------
  #define SLINE(d) (1.0 - smoothstep(0.0035, 0.0035 + el, abs(d)))
  float sideZone = smoothstep(1.78, 1.84, rv) * (1.0 - smoothstep(4.98, 5.04, rv));
  float gap = max(SLINE(L.z - uLines.x), SLINE(L.z - uLines.y)) * sideZone;
  gap = max(gap, (1.0 - smoothstep(0.03, 0.03 + ev, abs(rv - 1.81))) * step(uLines.x, L.z) * step(L.z, uLines.y));
  float topZone = smoothstep(5.02, 5.10, rv);
  float hoodSeam = (1.0 - smoothstep(0.03, 0.03 + ev, abs(rv - 5.55))) * step(uLines.z, L.z) * step(L.z, hl - 0.34);
  gap = max(gap, max(SLINE(L.z - uLines.z) * topZone * step(rv, 9.0) * (1.0 - smoothstep(0.0, 0.3, g)), hoodSeam));
  float deckSeam = (1.0 - smoothstep(0.03, 0.03 + ev, abs(rv - 5.55))) * step(L.z, uLines.w) * step(-hl + 0.22, L.z);
  gap = max(gap, max(SLINE(L.z - uLines.w) * topZone * (1.0 - smoothstep(0.0, 0.3, g)), deckSeam));
  float fuel = (1.0 - smoothstep(0.003, 0.003 + el, abs(length(vec2(L.z - uMisc.w, L.y - (uDims.w - 0.20))) - 0.072))) * step(L.x, 0.0) * sideZone;
  gap = max(gap, fuel);
  // flush door handles
  vec2 hd = abs(vec2(L.z - (uLines.x + 0.19), L.y - (uDims.w - 0.115))) - vec2(0.085, 0.012);
  float handle = (1.0 - smoothstep(0.0, el, max(hd.x, hd.y))) * sideZone;

  // ---------- lower cladding, splitter, diffuser ----------
  float clad = 1.0 - smoothstep(1.52 - ev, 1.52 + ev, rv);
  float nose = smoothstep(hl - 0.42, hl - 0.36, L.z), tail = 1.0 - smoothstep(-hl + 0.30, -hl + 0.36, L.z);
  float lowBand = 1.0 - smoothstep(clr + 0.19, clr + 0.20 + el, L.y);
  clad = max(clad, max(nose, tail) * lowBand);

  // ---------- glazing ----------
  float ws = smoothstep(uWs.x, uWs.x + ez, zn) * (1.0 - smoothstep(uWs.y - 0.012 - ez, uWs.y - 0.012, zn));
  float rw = smoothstep(uRw.x + 0.012, uRw.x + 0.012 + ez, zn) * (1.0 - smoothstep(uRw.y - ez, uRw.y, zn));
  float centre = smoothstep(6.93 - ev, 6.93 + ev, rv);
  float glassTop = centre * max(ws, rw) * smoothstep(0.22, 0.34, g);
  float sideG = smoothstep(5.14, 5.14 + ev, rv) * (1.0 - smoothstep(5.90 - ev, 5.90, rv))
              * smoothstep(uSide.x, uSide.x + ez, zn) * (1.0 - smoothstep(uSide.y - ez, uSide.y, zn)) * smoothstep(0.45, 0.6, g);
  float pillar = (1.0 - smoothstep(0.011, 0.011 + ez, abs(zn - uMisc.x))) * sideG;
  float glass = max(glassTop, sideG);
  // gloss-black daylight opening + rubber seals
  float dlo = smoothstep(5.02, 5.02 + ev, rv) * (1.0 - smoothstep(6.02 - ev, 6.02, rv)) * smoothstep(uSide.x - 0.02, uSide.x - 0.02 + ez, zn) * (1.0 - smoothstep(uSide.y + 0.01 - ez, uSide.y + 0.01, zn)) * smoothstep(0.3, 0.45, g);
  float brightStrip = (1.0 - smoothstep(0.035, 0.035 + ev, abs(rv - 5.08))) * smoothstep(uSide.x - 0.02, uSide.x, zn) * (1.0 - smoothstep(uSide.y - 0.01, uSide.y + 0.01, zn)) * smoothstep(0.3, 0.45, g);

  // ---------- front fascia ----------
  float lampY = uMisc.y;
  float hBand = smoothstep(lampY - 0.118, lampY - 0.118 + el, L.y) * (1.0 - smoothstep(lampY - 0.038, lampY - 0.038 + el, L.y));
  float head = hBand * smoothstep(hl - 0.56, hl - 0.52, L.z) * smoothstep(Wh * 0.40, Wh * 0.44, ax);
  float drl = head * smoothstep(lampY - 0.066, lampY - 0.060, L.y);
  float grilleY = smoothstep(clr + 0.215, clr + 0.225, L.y) * (1.0 - smoothstep(lampY - 0.16, lampY - 0.15, L.y));
  float grille = grilleY * smoothstep(hl - 0.20, hl - 0.16, L.z) * (1.0 - smoothstep(Wh * 0.50, Wh * 0.54, ax));
  float intake = smoothstep(clr + 0.215, clr + 0.225, L.y) * (1.0 - smoothstep(clr + 0.36, clr + 0.37, L.y)) * smoothstep(hl - 0.34, hl - 0.30, L.z) * smoothstep(Wh * 0.60, Wh * 0.63, ax) * (1.0 - smoothstep(Wh * 0.90, Wh * 0.93, ax));
  float emblem = 1.0 - smoothstep(0.034, 0.038, length(vec2(L.x, L.y - (lampY - 0.075)))); emblem *= step(hl - 0.1, L.z);
  // ---------- rear fascia ----------
  float tailY = uMisc.z;
  float tBand = smoothstep(tailY - 0.118, tailY - 0.118 + el, L.y) * (1.0 - smoothstep(tailY - 0.052, tailY - 0.052 + el, L.y));
  float tailL = tBand * (1.0 - smoothstep(-hl + 0.40, -hl + 0.44, L.z));
  float plateWell = (1.0 - smoothstep(0.0, el, max(abs(L.x) - 0.31, abs(L.y - (clr + 0.335)) - 0.095))) * (1.0 - smoothstep(-hl + 0.10, -hl + 0.14, L.z));
  float chmsl = centre * (1.0 - smoothstep(0.0, 0.012, abs(zn - (uRw.x + 0.03)))) * step(7.55, rv) * smoothstep(0.22, 0.34, g);
  float diffFin = tail * lowBand * step(0.55, fract(L.x * 7.0 + 0.5)) * step(ax, Wh * 0.62);
  float sideMarker = (1.0 - smoothstep(0.0, el, max(abs(L.z - (hl - 0.78)) - 0.06, abs(L.y - (lampY - 0.02)) - 0.012))) * step(Wh * 0.8, ax);

  // ---------- compose ----------
  col = mix(col, vec3(0.006), gap * 0.9);
  col = mix(col, vec3(0.012), handle); rough = mix(rough, 0.2, handle);
  col = mix(col, vec3(0.022, 0.023, 0.025), clad); rough = mix(rough, 0.62, clad); metal = mix(metal, 0.0, clad); gCC *= 1.0 - clad;
  col = mix(col, vec3(0.045, 0.047, 0.05), diffFin * 0.8);
  col = mix(col, vec3(0.008), dlo); rough = mix(rough, 0.12, dlo); metal = mix(metal, 0.0, dlo);
  col = mix(col, vec3(0.75, 0.76, 0.78), brightStrip * 0.85); metal = mix(metal, 1.0, brightStrip); rough = mix(rough, 0.16, brightStrip);
  // glass: near-black body, mirror clear-coat; a hint of cabin through the side panes
  vec3 cabin = vec3(0.02, 0.022, 0.026) + vec3(0.05, 0.045, 0.04) * smoothstep(0.3, 0.0, abs(fract(zn * 3.3 + 0.2) - 0.5)) * step(rv, 6.5) * smoothstep(5.2, 5.6, rv) * (1.0 - smoothstep(5.6, 5.9, rv));
  col = mix(col, cabin, glass); rough = mix(rough, 0.03, glass); metal = mix(metal, 0.0, glass);
  col = mix(col, vec3(0.006), pillar);
  col = mix(col, vec3(0.012), grille); rough = mix(rough, 0.5, grille); gCC *= 1.0 - grille * 0.8;
  float slat = step(0.5, fract(L.y * 46.0)) * grille + intake * step(0.4, fract(L.y * 30.0));
  col = mix(col, vec3(0.05, 0.05, 0.055), slat * 0.7);
  col = mix(col, vec3(0.012), intake); rough = mix(rough, 0.6, intake);
  col = mix(col, vec3(0.78, 0.78, 0.80), emblem); metal = mix(metal, 1.0, emblem); rough = mix(rough, 0.14, emblem);
  col = mix(col, vec3(0.012), plateWell); rough = mix(rough, 0.5, plateWell);
  // lamps
  col = mix(col, vec3(0.03, 0.032, 0.036), head); rough = mix(rough, 0.05, head); metal = mix(metal, 0.0, head);
  float proj = head * (1.0 - drl) * smoothstep(0.045, 0.02, abs(fract(ax * 9.0 + L.z * 4.0) - 0.5));
  col = mix(col, vec3(0.5, 0.52, 0.55), proj * 0.6);
  emis += vec3(1.0, 0.96, 0.90) * drl * (1.6 + uNight * 3.5) * uHead;
  emis += vec3(1.0, 0.95, 0.86) * proj * uNight * 9.0 * uHead;
  col = mix(col, vec3(0.20, 0.008, 0.008), tailL); rough = mix(rough, 0.06, tailL); metal = mix(metal, 0.0, tailL);
  float led = 0.65 + 0.35 * step(0.35, fract((ax + max(-hl + 0.40 - L.z, 0.0) * 0.0) * 34.0));
  emis += vec3(1.0, 0.035, 0.02) * tailL * led * (0.55 + uNight * 2.0 + uBrake * 8.0);
  emis += vec3(1.0, 0.03, 0.02) * chmsl * (0.2 + uBrake * 10.0);
  col = mix(col, vec3(0.9, 0.35, 0.02), sideMarker); emis += vec3(1.0, 0.4, 0.03) * sideMarker * uNight * 1.5;
  gCC *= 1.0 - gap * 0.8;
  diffuseColor.rgb = col; roughnessFactor = rough; metalnessFactor = metal;
  totalEmissiveRadiance += emis;
  gEnvOcc = 0.95; gAmbOcc = mix(0.55, 1.0, smoothstep(clr, clr + 0.5, L.y));
}
`;

export function skinMaterial(skinU, color = 0x7d0f12, shared = carU) {
  const m = new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.27, clearcoat: 1, clearcoatRoughness: 0.03 });
  return patch(m, {
    uniforms: { ...skinU, ...shared },
    vertPars: `attribute vec3 aSkin; varying vec3 vSkin; varying vec3 vLocal;`,
    vertBegin: `vSkin = aSkin; vLocal = position;`,
    fragPars: `varying vec3 vSkin; varying vec3 vLocal; uniform vec4 uDims, uLines, uMisc; uniform vec2 uWs, uRw, uSide; uniform float uBrake, uHead; float gCC = 1.0;`,
    frag: SKIN_FRAG,
    mat: `#ifdef USE_CLEARCOAT\n material.clearcoat *= gCC;\n#endif`,
    key: 'carskin',
  });
}

export function restMaterial(uniforms = carU, paint = 0x7d0f12) {
  const u = { ...uniforms, uPaint: { value: new THREE.Color(paint) } };
  const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 }), {
    uniforms: u,
    vertPars: `attribute float aEm; flat varying float vEm; varying vec3 vLocal;`, vert: `vEm = aEm;`, vertBegin: `vLocal = position;`,
    fragPars: `flat varying float vEm; varying vec3 vLocal; uniform float uBrake, uHead; uniform vec3 uPaint;`,
    frag: /* glsl */ `
      float em = floor(vEm + 0.5);
      if (em == 3.0) { roughnessFactor = 0.04; metalnessFactor = 1.0; }
      else if (em == 4.0) { roughnessFactor = 0.24; metalnessFactor = 1.0; }
      else if (em == 5.0) {            // tyre: tread blocks + sidewall ribs
        float ang = atan(vLocal.y, vLocal.z), rr = length(vLocal.yz);
        float tread = step(0.5, fract(ang * 21.0 + vLocal.x * 14.0)) * step(0.33, rr);
        diffuseColor.rgb *= 0.7 + 0.5 * tread; roughnessFactor = 0.82 + 0.12 * tread;
        diffuseColor.rgb *= 0.85 + 0.3 * step(0.5, fract(rr * 90.0)) * (1.0 - step(0.33, rr));
      }
      else if (em == 6.0) { diffuseColor.rgb = uPaint; roughnessFactor = 0.25; metalnessFactor = 0.55; }
      else if (em == 7.0) {            // number plate: embossed characters
        vec2 q = vec2(vLocal.x * 13.0, vLocal.y * 13.0);
        float ch = step(0.22, fract(q.x)) * step(fract(q.x), 0.85) * step(abs(vLocal.x), 0.2) * step(0.3, hash21(floor(q.xx) + 3.0) + 0.3) * step(0.25, fract(vLocal.y * 9.0 + 0.2)) * step(fract(vLocal.y * 9.0 + 0.2), 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.06, 0.2), ch * 0.9); roughnessFactor = 0.4;
      }`,
    key: 'carrest',
  });
  m.userData.uPaint = u.uPaint;
  return m;
}

/** A complete detailed car: sprung body + four steerable, spinnable wheels. */
export function assembleCar(type = 'coupe', color = 0x7d0f12, uniforms = carU) {
  const car = buildCar(type, true);
  const group = new THREE.Group(), body = new THREE.Group();
  const skinMat = skinMaterial(car.skinU, color, uniforms), restMat = restMaterial(uniforms, color);
  const a = new THREE.Mesh(car.body, skinMat), b = new THREE.Mesh(car.rest, restMat);
  a.castShadow = b.castShadow = true; a.receiveShadow = true;
  body.add(a, b); group.add(body);
  const wheels = car.wheelPos.map(([x, z, side]) => {
    const pivot = new THREE.Group(); pivot.position.set(x, car.spec.wheelR, z);
    const w = new THREE.Mesh(car.wheelGeo, restMat); w.castShadow = true;
    if (side < 0) w.rotation.y = Math.PI;
    const spin = new THREE.Group(); spin.add(w); pivot.add(spin); group.add(pivot);
    return { pivot, spin, front: z > 0, side };
  });
  return { group, body, wheels, spec: car.spec, skinMat, restMat };
}

let _blobTex = null;
export function blobTexture() {
  if (_blobTex) return _blobTex;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 64, 4, 32, 64, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.82)'); grd.addColorStop(0.55, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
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

// ------------------------------------------------------------------------------------------
// Blender-authored cars (assets/car_*.glb). Materials are matched by name and replaced with the
// game's own shaders, so the models carry no textures.
export const hasCarAsset = (name) => !!ASSETS[name];
export const carSpec = (type) => SPECS[type];
const _glb = new Map();
const glb = (name) => { if (!_glb.has(name)) _glb.set(name, parseGLB(ASSETS[name])); return _glb.get(name); };

// Licence plates: the Blender plates are bare quads, so they get UVs here and a plate drawn on a canvas.
// A generic design (no real state's plate): pale reflective sheet, embossed dark-blue characters, a green city band.
const _plates = new Map();
function plateTexture(text) {
  if (_plates.has(text)) return _plates.get(text);
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, 128); bg.addColorStop(0, '#f2f1ea'); bg.addColorStop(1, '#d9d8cf');
  g.fillStyle = bg; g.fillRect(0, 0, 256, 128);
  g.strokeStyle = '#1d2b52'; g.lineWidth = 5; g.strokeRect(4, 4, 248, 120);
  g.fillStyle = '#1f6b45'; g.fillRect(8, 8, 240, 22);
  g.fillStyle = '#f2f1ea'; g.font = 'bold 16px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('EMERALD CITY', 128, 20);
  g.save(); g.translate(128, 80); g.scale(0.78, 1);
  g.font = 'bold 66px sans-serif';
  // embossed: a pale lower-right highlight under the ink
  g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillText(text, 2, 3);
  g.fillStyle = '#1d2b52'; g.fillText(text, 0, 0);
  g.restore();
  g.fillStyle = '#6a6a66'; for (const x of [34, 222]) { g.beginPath(); g.arc(x, 112, 4, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  _plates.set(text, t); return t;
}
function plateUV(geometry) {
  const p = geometry.attributes.position, n = geometry.attributes.normal, uv = new Float32Array(p.count * 2);
  const box = { [-1]: [1e9, -1e9, 1e9, -1e9], [1]: [1e9, -1e9, 1e9, -1e9] };
  const sd = (i) => (n ? n.getZ(i) : p.getZ(i)) < 0 ? -1 : 1;
  for (let i = 0; i < p.count; i++) { const b = box[sd(i)]; b[0] = Math.min(b[0], p.getX(i)); b[1] = Math.max(b[1], p.getX(i)); b[2] = Math.min(b[2], p.getY(i)); b[3] = Math.max(b[3], p.getY(i)); }
  for (let i = 0; i < p.count; i++) {
    const s = sd(i), b = box[s], u = (p.getX(i) - b[0]) / Math.max(b[1] - b[0], 1e-4);
    uv[i * 2] = s > 0 ? u : 1 - u;              // seen from behind, +x is on the viewer's left
    uv[i * 2 + 1] = (p.getY(i) - b[2]) / Math.max(b[3] - b[2], 1e-4);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function carMaterials(color = 0x7d0f12, uniforms = carU, lod = false, plateText = '8KTR 214') {
  const std = (o, opt) => patch(new THREE.MeshStandardMaterial(o), opt || { frag: `gAmbOcc = 0.85;`, key: 'carpart' });
  const lamp = (frag, key) => patch(new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.15 }), { uniforms, fragPars: `uniform float uBrake, uHead;`, frag, key });
  const M = {
    paint: patch(new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.27, clearcoat: 1, clearcoatRoughness: 0.03 }), {
      vertPars: `varying vec3 vLocal;`, vertBegin: `vLocal = position;`, fragPars: `varying vec3 vLocal;`,
      frag: /* glsl */ `
        // metallic flake, only where a flake is bigger than a pixel (it shimmers otherwise)
        float flk = smoothstep(9.0, 2.5, length(vViewPosition));
        float fl = mix(0.5, hash21(floor(vLocal.zy * 1400.0) + floor(vLocal.x * 1400.0) * 7.0), flk);
        diffuseColor.rgb *= 0.94 + 0.12 * fl;
        normal = normalize(normal + (vec3(fl, mix(0.5, hash21(floor(vLocal.zy * 1400.0) + 3.0), flk), 0.5) - 0.5) * 0.03);
        float dirt = smoothstep(0.55, 0.18, vLocal.y) * (0.35 + 0.65 * vnoise(vLocal.zy * 9.0)) * 0.28;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.09, 0.075), dirt); roughnessFactor = mix(roughnessFactor, 0.55, dirt);
        gEnvOcc = 0.95; gAmbOcc = mix(0.55, 1.0, smoothstep(0.15, 0.65, vLocal.y));`,
      // the environment is a sky: a door panel would mirror a bright horizon under the car's own waistline and read
      // as silver. Below the horizon it should mirror the dark street, so the flanks keep their colour low down
      post: /* glsl */ `{
        vec3 rW = reflect(normalize(vWPos - cameraPosition), normalize(transpose(mat3(viewMatrix)) * normal));
        float below = smoothstep(0.06, -0.22, rW.y);
        radiance *= mix(1.0, 0.3, below);
        #ifdef USE_CLEARCOAT
        clearcoatRadiance *= mix(1.0, 0.3, below);
        #endif
      }`,
      key: 'glbpaint',
    }),
    glass: lod ? std({ color: 0x06080a, roughness: 0.04, metalness: 0.9 })
      : patch(new THREE.MeshPhysicalMaterial({ color: 0x0b1014, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.52, depthWrite: false, side: THREE.DoubleSide }), { frag: `gEnvOcc = 1.0;`, key: 'glbglass' }),
    lamp_glass: patch(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.14, depthWrite: false }), { frag: `gEnvOcc = 1.0;`, key: 'glblamp' }),
    trim_black: std({ color: 0x08090a, roughness: 0.5 }),
    chrome: std({ color: 0xd8dadd, roughness: 0.12, metalness: 1 }),
    rubber: std({ color: 0x0a0a0b, roughness: 0.88 }),
    rim: std({ color: 0xa9acb2, roughness: 0.24, metalness: 1 }),
    brake_disc: std({ color: 0x77797d, roughness: 0.4, metalness: 1 }),
    caliper: std({ color: 0x9c1410, roughness: 0.4 }),
    interior: std({ color: 0x1b1612, roughness: 0.75 }, { frag: `gAmbOcc = 0.55; gEnvOcc = 0.3;`, key: 'carint' }),
    plate: std({ color: 0xffffff, map: plateTexture(plateText), roughness: 0.38 }),
    headlight: lamp(`diffuseColor.rgb = vec3(0.55, 0.56, 0.58); totalEmissiveRadiance += vec3(1.0, 0.96, 0.90) * (1.5 + uNight * 6.0) * uHead;`, 'glbhead'),
    taillight: lamp(`diffuseColor.rgb = vec3(0.22, 0.01, 0.01); totalEmissiveRadiance += vec3(1.0, 0.035, 0.02) * (0.55 + uNight * 2.0 + uBrake * 8.0);`, 'glbtail'),
    indicator: lamp(`diffuseColor.rgb = vec3(0.6, 0.25, 0.02); totalEmissiveRadiance += vec3(1.0, 0.4, 0.03) * uNight * 1.2;`, 'glbind'),
  };
  M.paint.clearcoat = 1;
  return (name) => M[name] || M.trim_black;
}

/** Hero car from the Blender model: sprung body + four wheel pivots. */
export function assembleCarGLB(name = 'car_coupe', color = 0x7d0f12, uniforms = carU) {
  const G = glb(name), mats = carMaterials(color, uniforms, false, 'PUDDING'), group = new THREE.Group(), body = new THREE.Group();
  const isWheel = (n) => /^wheel_/i.test(n.name);
  // which top-level branch a node belongs to
  const wheelNodes = G.nodes.filter(isWheel);
  const inWheel = (n) => wheelNodes.some((w) => G.under(n, w));
  for (const [mname, { geometry }] of mergeByMaterial(G, (n) => !inWheel(n))) { if (mname === 'plate') plateUV(geometry); const m = new THREE.Mesh(geometry, mats(mname)); m.castShadow = !/glass/.test(mname); m.receiveShadow = mname === 'paint'; if (/glass/.test(mname)) m.renderOrder = mname === 'glass' ? 3 : 4; body.add(m); }
  group.add(body);
  const wheels = wheelNodes.map((w) => {
    const pos = new THREE.Vector3().setFromMatrixPosition(w.world), pivot = new THREE.Group(), spin = new THREE.Group();
    pivot.position.copy(pos);
    const back = new THREE.Matrix4().makeTranslation(-pos.x, -pos.y, -pos.z);
    for (const [mname, { geometry }] of mergeByMaterial(G, (n) => G.under(n, w), (n) => back.clone().multiply(n.world))) { const m = new THREE.Mesh(geometry, mats(mname)); m.castShadow = true; spin.add(m); }
    pivot.add(spin); group.add(pivot);
    return { pivot, spin, front: pos.z > 0, side: pos.x > 0 ? 1 : -1 };
  });
  return { group, body, wheels, spec: SPECS.coupe, skinMat: mats('paint'), restMat: mats('trim_black') };
}

/** Traffic: one InstancedMesh per material of a low-poly Blender car. `paint` takes instance colours. */
export function instancedCarGLB(name, count, uniforms) {
  const G = glb(name), mats = carMaterials(0xffffff, uniforms, true), parts = []; let paint = null;
  for (const [mname, { geometry }] of mergeByMaterial(G)) {
    if (mname === 'plate') plateUV(geometry);
    const m = new THREE.InstancedMesh(geometry, mats(mname), count);
    m.castShadow = mname === 'paint' || mname === 'rubber' || mname === 'trim_black'; m.receiveShadow = mname === 'paint';
    if (mname === 'paint') paint = m; parts.push(m);
  }
  return { parts, paint: paint || parts[0] };
}
