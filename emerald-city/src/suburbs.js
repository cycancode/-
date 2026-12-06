// The rest of the city, beyond the playable streets: the ground shader paints a lattice of lots and roofs out there,
// which reads fine from far up but flat from a few hundred metres. This puts a real house (walls + pitched roof)
// on each painted roof, using the very same lattice, warp and neighbourhood colours as the shader, so seen from
// the air or across the bay the suburbs have height, eaves and shadows, and lit windows at night.
import * as THREE from 'three';
import { H } from './world.js';
import { patch } from './atmosphere.js';
import { splitInstanced, NOISE_GLSL } from './util.js';
import { nearBridge } from './bridges.js';
import { groundMeshH } from './ground.js';
import { shrubLeafGeometry, treeLeafMaterial } from './foliage.js';

// --- JS twins of the GLSL noise used by the ground shader (util.js NOISE_GLSL) ---
const fr = (x) => x - Math.floor(x);
// The hashes in float32, step for step as the GPU runs them: on inputs of a few hundred the double-precision
// version drifts from the shader's by up to 0.07 (the rounding of x * 0.1031 is amplified ~3e4 times), which put
// each hamlet's painted streets ~40 m off the houses built along them
const F = Math.fround, ff = (x) => F(x - Math.floor(x)), K1 = F(0.1031), K2 = F(0.1030), K3 = F(0.0973), K33 = F(33.33);
function hash21(x, y) {
  const a = ff(F(F(x) * K1)), b = ff(F(F(y) * K1)), c = a;
  const d = F(F(F(a * F(b + K33)) + F(b * F(c + K33))) + F(c * F(a + K33)));
  return ff(F(F(F(a + d) + F(b + d)) * F(c + d)));
}
function hash22(x, y) {
  let a = ff(F(F(x) * K1)), b = ff(F(F(y) * K2)), c = ff(F(F(x) * K3));
  const d = F(F(F(a * F(b + K33)) + F(b * F(c + K33))) + F(c * F(a + K33))); a = F(a + d); b = F(b + d); c = F(c + d);
  return [ff(F(F(a + b) * c)), ff(F(F(a + c) * b))];
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbm3(x, y) { let s = 0, a = 0.5; for (let i = 0; i < 3; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.3; a *= 0.5; } return s; }
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const ST_Z0 = -960;
const outDist = (x, z) => Math.max(Math.max(-20 - x, x - 815), Math.max(ST_Z0 - 15 - z, z - 1695));
function warp(x, z) {
  const k = 150 * sstep(0, 500, outDist(x, z));
  return [x + (fbm3(x * 0.0016 + 3, z * 0.0016 + 3) - 0.5) * k, z + (fbm3(x * 0.0016 + 19, z * 0.0016 + 19) - 0.5) * k];
}
const inGrid = (x, z) => x > -11.5 && x < 811.5 && z > -971.5 && z < 1691.5;
const roadD = (px, pz) => Math.min(Math.abs(((px + 50) % 100 + 100) % 100 - 50), Math.abs(((pz - ST_Z0 + 60) % 120 + 120) % 120 - 60));
const indusAt = (x, z) => sstep(1740, 1900, z) * (x <= 950 ? 1 : 0) * (x >= -20 ? 1 : 0);

const md = (a, n) => ((a % n) + n) % n;
/** The driveway of small lot (gx, gz), exactly as the ground shader paints it (ground.js driveOf), in warped space:
 *  a 2.9 m concrete strip from one corner of the house out to the nearest street (none for lots in mid-block, or
 *  where no house stands). u runs from the lot centre toward the street along the axis, v across it. */
export function drivewayOf(gx, gz) {
  const tx = (gx + 0.5) * 20, tz = (gz + 0.5) * 24 + 12;
  if (hash21(gx, gz) < 0.20) return null;
  const h22 = hash22(gx + 5, gz + 5), hx = (0.24 + 0.12 * h22[0]) * 20, hz = (0.22 + 0.12 * h22[1]) * 24;
  for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (roadD(tx + cx * hx, tz + cz * hz) < 9) return null;
  if (hash21(Math.floor((tx + 50) / 100) + 17, Math.floor((tz - ST_Z0 + 60) / 120) + 17) < 0.24) return null;   // parks, car parks, shops
  const ox = md(tx + 50, 100) - 50, oz = md(tz - ST_Z0 + 60, 120) - 60, hd = hash21(gx + 41, gz + 41);
  const ax = Math.abs(ox) < 35 && (Math.abs(oz) > 30 || hd < 0.5);
  if (!ax && Math.abs(oz) > 30) return null;
  const hu = ax ? hx : hz, hv = ax ? hz : hx, D = ax ? Math.abs(ox) : Math.abs(oz);
  return { ax, s: -Math.sign(ax ? ox : oz), tx, tz, hu, hv, D, vc: (hash21(gx + 43, gz + 43) < 0.5 ? -1 : 1) * (hv - 1.6) };
}
/** Warped point of a driveway at (u, v). */
const drivePt = (dw, u, v) => (dw.ax ? [dw.tx + dw.s * u, dw.tz + v] : [dw.tx + v, dw.tz + dw.s * u]);
function onDrive(wx, wz, pad) {
  const gx = Math.floor(wx / 20), gz = Math.floor((wz - 12) / 24);
  for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const dw = drivewayOf(gx + a, gz + b); if (!dw) continue;
    const qx = wx - dw.tx, qz = wz - dw.tz, u = dw.s * (dw.ax ? qx : qz), v = dw.ax ? qz : qx;
    if (Math.abs(v - dw.vc) < 1.45 + pad && u > dw.hu - 0.4 - pad && u < dw.D - 5.5 + pad) return true;
  }
  return false;
}

const SIDING = [[0.78, 0.77, 0.73], [0.62, 0.64, 0.62], [0.70, 0.66, 0.56], [0.46, 0.52, 0.56], [0.52, 0.57, 0.48], [0.80, 0.74, 0.62], [0.42, 0.40, 0.38], [0.66, 0.50, 0.40]];

/** Where a tree may stand in the drawn suburbs: not on a road or pavement, not where a house sits. */
/** The Eastside's share of town, as the ground shader paints it (ground.js \`east\`). */
export function eastAt(x, z, H) {
  const hgt = H(x, z), dx = x - 7000, dz = (z - 700) * 0.5;
  return sstep(3800, 1500, Math.hypot(dx, dz) + 1400 * (fbm3(x * 0.0007 + 31, z * 0.0007 + 31) - 0.5)) * sstep(300, 160, hgt) * sstep(1.5, 4.5, hgt);
}
/** Clear of the painted streets and roofs (same lot rule as the shader), for a far tree. */
export function lotFree(x, z) {
  const [wx, wz] = warp(x, z);
  if (roadD(wx, wz) < 9.5) return false;
  const fx = fr(wx / 20) - 0.5, fz = fr((wz - 12) / 24) - 0.5;
  return !(Math.abs(fx) < 0.40 && Math.abs(fz) < 0.38);
}
// --- hamlets out in the lowland toward Rainier: a main street, a few cross streets, houses either side in a
// clearing cut from the forest. The rule is shared with the ground shader (ground.js, rural block), which paints
// the clearing and the streets; the houses are built here. One candidate per 1800 m cell.
const HAM = 1800;
const urbanD = (x, z) => sstep(5600, 2300, Math.hypot(x - 400, z - 500) + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5));
export function hamletOf(cx, cz) {
  if (hash21(cx + 501, cz + 501) >= 0.35) return null;
  const x = (cx + 0.5 + (hash21(cx + 503, cz + 503) - 0.5) * 0.4) * HAM, z = (cz + 0.5 + (hash21(cx + 509, cz + 509) - 0.5) * 0.4) * HAM;
  if (Math.hypot(x - 400, z - 500) < 4300 || Math.hypot(x - 7000, (z - 700) * 0.5) < 4200) return null;
  if (fbm3(x * 0.0019 + 70, z * 0.0019 + 70) < 0.27) return null;
  const a = hash21(cx + 521, cz + 521) * Math.PI, L = 200 + 160 * hash21(cx + 523, cz + 523), dx = Math.cos(a), dz = Math.sin(a);
  // only out in the true country, where the ground shader paints the clearing and the streets (its rural factor):
  // in the suburban fringe it painted nothing, and the houses stood in a bare field with no street to face
  if (Math.max(urbanD(x, z), urbanD(x + dx * L, z + dz * L), urbanD(x - dx * L, z - dz * L)) > 0.02) return null;
  return { x, z, dx, dz, a, L };
}
/** JS twin of HAMLET_GLSL's painted ground: is (x, z) in a hamlet's clearing, on its country road out of town or on
 *  the log landing at the road's end (with a few metres' margin, for the trees that must keep off them)? */
export function hamletClear(x, z) {
  const cx = Math.floor(x / HAM), cz = Math.floor(z / HAM), t = hamletOf(cx, cz);
  if (!t) return false;
  const px = x - t.x, pz = z - t.z, al = px * t.dx + pz * t.dz, ac = -px * t.dz + pz * t.dx, L = t.L;
  const dS = Math.hypot(al - Math.max(-L, Math.min(L, al)), ac);
  if (dS + (vnoise(x * 0.02 + cx, z * 0.02 + cz) - 0.5) * 30 < 76) return true;
  const run = Math.abs(al) - L - 40, sg = al < 0 ? -1 : 1, ddx = t.dx * sg, ddz = t.dz * sg;
  const tbx = Math.abs(ddx) > 1e-3 ? ((ddx > 0 ? (cx + 1) * HAM : cx * HAM) - t.x) / ddx : 1e5;
  const tby = Math.abs(ddz) > 1e-3 ? ((ddz > 0 ? (cz + 1) * HAM : cz * HAM) - t.z) / ddz : 1e5;
  const endR = Math.max(120, Math.min(640, Math.min(tbx, tby) - L - 110));
  const bend = (fbm3(al * 0.004, cx + cz * 7) - 0.5) * 60 * sstep(0, 300, run);
  if (run > -10 && run < endR + 5 && Math.abs(ac - bend) < 8) return true;
  const alE = sg * (L + 40 + endR), bendE = (fbm3(alE * 0.004, cx + cz * 7) - 0.5) * 60 * sstep(0, 300, endR);
  return Math.hypot(al - alE, ac - bendE) < 28;
}
/** distance from (x, z) to the nearest hamlet's main street (capsule), or Infinity */
export function hamletD(x, z) {
  const t = hamletOf(Math.floor(x / HAM), Math.floor(z / HAM)); if (!t) return Infinity;
  const px = x - t.x, pz = z - t.z, al = px * t.dx + pz * t.dz, ac = -px * t.dz + pz * t.dx;
  const alc = Math.max(-t.L, Math.min(t.L, al));
  return Math.hypot(al - alc, ac);
}
export const HAMLET_GLSL = /* glsl */ `
float hamletMask(vec2 p, out float street, out float outRoad, out float outGravel, out vec2 hLoc) {
  street = 0.0; outRoad = 0.0; outGravel = 0.0; hLoc = vec2(1e5);
  vec2 tc = floor(p / ${HAM.toFixed(1)});
  if (hash21(tc + 501.0) >= 0.35) return 0.0;
  vec2 cen = (tc + 0.5 + (vec2(hash21(tc + 503.0), hash21(tc + 509.0)) - 0.5) * 0.4) * ${HAM.toFixed(1)};
  if (length(cen - vec2(400.0, 500.0)) < 4300.0 || length((cen - vec2(7000.0, 700.0)) * vec2(1.0, 0.5)) < 4200.0) return 0.0;
  if (fbm3(cen * 0.0019 + 70.0) < 0.27) return 0.0;
  float a = hash21(tc + 521.0) * 3.14159265, L = 200.0 + 160.0 * hash21(tc + 523.0);
  vec2 dir = vec2(cos(a), sin(a)), d = p - cen;
  // (suburbs.js hamletOf: only where the land is rural at its centre and both ends of its main street)
  vec2 q0 = cen, q1 = cen + dir * L, q2 = cen - dir * L;
  float uD = max(smoothstep(5600.0, 2300.0, length(q0 - vec2(400.0, 500.0)) + 1500.0 * (fbm3(q0 * 0.0006 + 5.0) - 0.5)),
             max(smoothstep(5600.0, 2300.0, length(q1 - vec2(400.0, 500.0)) + 1500.0 * (fbm3(q1 * 0.0006 + 5.0) - 0.5)),
                 smoothstep(5600.0, 2300.0, length(q2 - vec2(400.0, 500.0)) + 1500.0 * (fbm3(q2 * 0.0006 + 5.0) - 0.5))));
  if (uD > 0.02) return 0.0;
  float al = dot(d, dir), ac = dot(d, vec2(-dir.y, dir.x));
  hLoc = vec2(al, ac);
  float dS = length(vec2(al - clamp(al, -L, L), ac));
  float mpx = fwidth(p.x) + fwidth(p.y) + 1e-3;
  float kk = clamp(floor(al / 90.0 + 0.5), -floor(L / 90.0), floor(L / 90.0));
  float main = lineAA(abs(ac), 4.0, mpx) * step(abs(al), L + 40.0);
  float cross = lineAA(abs(al - kk * 90.0), 3.2, mpx) * step(abs(ac), 60.0);
  street = max(main, cross);
  // the main street runs on out of town both ways as a narrower country road, out to meet the logging roads
  // (it used to fade away into the trees at about 600 m. Now it goes somewhere: paved for the first stretch, then
  // gravel, ending in a log landing, a round gravel clearing where the trucks load; all of it kept inside this
  // hamlet's own cell, since the next cell never draws it)
  float run = abs(al) - L - 40.0, bend = (fbm3(vec2(al * 0.004, tc.x + tc.y * 7.0)) - 0.5) * 60.0 * smoothstep(0.0, 300.0, run);
  vec2 dd = dir * (al < 0.0 ? -1.0 : 1.0), t0 = tc * ${HAM.toFixed(1)}, t1 = t0 + ${HAM.toFixed(1)};
  float tbx = abs(dd.x) > 1e-3 ? ((dd.x > 0.0 ? t1.x : t0.x) - cen.x) / dd.x : 1e5;
  float tby = abs(dd.y) > 1e-3 ? ((dd.y > 0.0 ? t1.y : t0.y) - cen.y) / dd.y : 1e5;
  float endR = clamp(min(tbx, tby) - L - 40.0 - 70.0, 120.0, 640.0);
  float onR = step(0.0, run) * step(run, endR);
  outRoad = lineAA(abs(ac - bend), 3.0, mpx) * onR * (1.0 - smoothstep(endR * 0.5, endR * 0.5 + 25.0, run));
  outGravel = lineAA(abs(ac - bend), 2.6, mpx) * onR * smoothstep(endR * 0.5, endR * 0.5 + 25.0, run);
  float alE = (al < 0.0 ? -1.0 : 1.0) * (L + 40.0 + endR);
  float bendE = (fbm3(vec2(alE * 0.004, tc.x + tc.y * 7.0)) - 0.5) * 60.0 * smoothstep(0.0, 300.0, endR);
  float dL = length(vec2(al - alE, ac - bendE)) + (vnoise(p * 0.15 + tc) - 0.5) * 6.0;
  outGravel = max(outGravel, 1.0 - smoothstep(20.0 - mpx, 20.0 + mpx, dL));
  return 1.0 - smoothstep(48.0, 72.0, dS + (vnoise(p * 0.02 + tc) - 0.5) * 30.0);
}`;
export function hamletHouses() {
  const out = [];
  for (let cz = Math.floor(-6000 / HAM); cz <= Math.floor(16000 / HAM); cz++) for (let cx = Math.floor(-12000 / HAM); cx <= Math.floor(14000 / HAM); cx++) {
    const t = hamletOf(cx, cz); if (!t) continue;
    const h0 = H(t.x, t.z); if (h0 < 5 || h0 > 150) continue;
    let s = Math.floor(hash21(cx + 7, cz + 7) * 1e6) + 1; const R = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const put = (al, ac, faceA, front) => {
      const x = t.x + t.dx * al - t.dz * ac, z = t.z + t.dz * al + t.dx * ac, y = H(x, z);
      if (y < 4 || y > 160 || Math.abs(y - h0) > 25) return;
      if (fbm3(x * 0.0019 + 70, z * 0.0019 + 70) < 0.25) return;
      const w = 9 + R() * 5, d = 7.5 + R() * 3.5, h = R() < 0.3 ? 5.6 : 3.2 + R() * 0.6;
      const sid = [[0.78, 0.76, 0.70], [0.62, 0.66, 0.68], [0.70, 0.62, 0.50], [0.50, 0.56, 0.50], [0.80, 0.74, 0.60], [0.55, 0.45, 0.38]][Math.floor(R() * 6)];
      const rf = [[0.16, 0.16, 0.17], [0.22, 0.17, 0.14], [0.14, 0.18, 0.16], [0.28, 0.26, 0.24]][Math.floor(R() * 4)];
      out.push({ x, y: y - 0.3, z, w, d, h, rot: -faceA, sid, rf, rh: 1.8 + R() * 1.6, front });
    };
    for (let al = -t.L + 10; al <= t.L - 10; al += 19) {
      const kk = Math.max(-Math.floor(t.L / 90), Math.min(Math.floor(t.L / 90), Math.round(al / 90)));
      if (Math.abs(al - kk * 90) < 12) continue;
      for (const side of [-1, 1]) if (R() < 0.85) put(al + (R() - 0.5) * 3, side * (13.5 + R() * 4), t.a, -side);
    }
    for (let kk = -Math.floor(t.L / 90); kk <= Math.floor(t.L / 90); kk++) for (const side of [-1, 1]) for (let ac = 22; ac < 58; ac += 17) for (const sd of [-1, 1]) {
      if (R() < 0.75) put(kk * 90 + sd * (12.5 + R() * 3), side * ac, t.a + Math.PI / 2, sd);
    }
  }
  return out;
}
// the hamlet houses' wall shader, in the house's own frame: lap siding, corner boards and a frieze under the eaves,
// framed and sashed windows centred in even bays on every face, a panelled door in the middle bay of the face to the
// street, a concrete foundation where the ground falls away. (They were plain boxes with black squares on a world
// grid, the bands running straight off one wall and round the corner.)
const HAM_WALL = /* glsl */ `
      vec3 nl = normalize(vNl);
      float sideF = 1.0 - step(0.5, abs(nl.y));
      float onX = step(0.5, abs(nl.x));
      float faceLen = mix(vDim.x, vDim.z, onX), along = mix(vLoc.x, vLoc.z, onX) * (onX > 0.5 ? -sign(nl.x) : sign(nl.z));
      float hy = vLoc.y - 2.1;                                          // above the ground floor (raised 0.6 m: a stoop up to the door)
      float isFront = (1.0 - onX) * step(0.5, nl.z * vFront);
      vec2 hid = floor(vHid * 0.5 + 0.5);
      float nb = max(1.0, floor(faceLen / 2.9)), bw = faceLen / nb;
      float u = (along + faceLen * 0.5) / bw, bay = floor(u), dx = abs(fract(u) - 0.5) * bw;
      float sto = floor(hy / 2.7), sy = hy - sto * 2.7;
      float topW = vDim.y - 2.1;
      float inWall = step(0.0, hy) * step(hy, topW - 0.35) * sideF * GABLE_OFF;
      float doorB = isFront * step(abs(bay - floor(nb * 0.5)), 0.1) * step(sto, 0.1);
      float wid = hash21(vec2(bay + 13.0 * onX + 29.0 * step(0.0, nl.x + nl.z), sto) + hid);
      float blank = step(wid, 0.14) * (1.0 - doorB);
      float glass = step(dx, 0.48) * step(0.95, sy) * step(sy, 2.15) * inWall * (1.0 - blank) * (1.0 - doorB);
      float trim = step(dx, 0.60) * step(0.83, sy) * step(sy, 2.27) * inWall * (1.0 - blank) * (1.0 - doorB) - glass;
      float sill = step(dx, 0.70) * step(0.76, sy) * step(sy, 0.86) * inWall * (1.0 - blank) * (1.0 - doorB);
      float door = doorB * step(dx, 0.46) * step(sy, 2.05) * inWall;
      float doorT = doorB * step(dx, 0.58) * step(sy, 2.17) * inWall - door;
      // the sash: a meeting rail across the middle, a glazing bar up it
      float mun = (1.0 - smoothstep(0.015, 0.035, dx)) + (1.0 - smoothstep(0.02, 0.045, abs(sy - 1.55)));
      // corner boards and the frieze board under the eaves
      float corner = step(faceLen * 0.5 - 0.16, abs(along)) * sideF;
      float frieze = step(topW - 0.28, hy) * step(hy, topW) * sideF * GABLE_OFF;
      // behind the glass: a dark room, or curtains in a pale fabric drawn part-way
      float curt = step(0.5, hash21(vec2(bay, sto) + hid + 3.0)) * step(0.48 - 0.25 * hash21(hid + sto + bay), dx);
      vec3 room = mix(vec3(0.04, 0.05, 0.06), vec3(0.44, 0.40, 0.33) * (0.7 + 0.3 * wid), curt * 0.85);
      // the sky in the glass, brighter toward the top of each pane
      room += vec3(0.10, 0.13, 0.17) * smoothstep(0.95, 2.15, sy) * (1.0 - curt * 0.6);
      float lap = vWPos.y * 5.0;
      float sidK = 1.0 - smoothstep(0.25, 0.6, fwidth(lap));
      vec3 wall = diffuseColor.rgb * mix(0.95, (0.9 + 0.1 * smoothstep(0.0, 0.85, fract(lap))) * (1.0 - 0.16 * smoothstep(0.86, 1.0, fract(lap))), sidK);
      wall *= 0.94 + 0.10 * vnoise(vWPos.xz * 0.7 + vWPos.y);
      vec3 trimC = vec3(0.88, 0.87, 0.82);
      vec3 doorC = vec3[4](vec3(0.42, 0.07, 0.06), vec3(0.06, 0.15, 0.11), vec3(0.08, 0.11, 0.22), vec3(0.32, 0.21, 0.12))[int(hash21(hid + 8.0) * 3.99)];
      float cellPx = fwidth(along) / bw + fwidth(hy) / 2.7;
      float fineK = 1.0 - smoothstep(0.05, 0.14, cellPx);
      float far = smoothstep(0.12, 0.5, cellPx);
      vec3 col = mix(wall, trimC, clamp(corner + frieze, 0.0, 1.0) * fineK);
      col = mix(col, trimC * 0.96, clamp(trim + sill + doorT, 0.0, 1.0) * fineK);
      col = mix(col, mix(room, trimC, clamp(mun, 0.0, 1.0) * fineK), glass);
      // the door: four panels in a frame, a brass knob
      float dp = step(0.08, abs(fract(sy / 1.0) - 0.5)) * step(0.06, abs(dx - 0.23));
      col = mix(col, doorC * mix(0.8, 1.0, dp * fineK), door);
      col = mix(col, vec3(0.75, 0.6, 0.3), door * (1.0 - smoothstep(0.03, 0.05, length(vec2(dx - 0.36, sy - 1.0)))) * fineK);
      // far off, the windows only as a darker band
      float winA = mix(glass, 0.18 * inWall, far);
      col = mix(col, mix(wall, vec3(0.05, 0.06, 0.07), winA * 0.85), far);
      // the foundation, and the splash-back above it
      col = mix(col, vec3(0.52, 0.51, 0.48) * (0.85 + 0.15 * vnoise(vWPos.xz * 3.0 + vWPos.y)), (1.0 - step(0.0, hy)) * sideF);
      col *= mix(0.75, 1.0, smoothstep(-0.2, 0.5, hy));
      diffuseColor.rgb = col;
      roughnessFactor = mix(roughnessFactor, 0.12, glass * (1.0 - far));
      float lit = step(0.55, wid) * uNight;
      totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * winA * mix(lit * (1.0 - curt * 0.4), uNight * 0.45, far) * 1.1;
      // the porch light by the door
      totalEmissiveRadiance += vec3(1.0, 0.75, 0.45) * uNight * 2.0 * doorB * (1.0 - smoothstep(0.08, 0.13, length(vec2(dx - 0.75, sy - 1.95))));
      gAmbOcc = 0.85; gEnvOcc = 0.5;`;
const SHINGLE = /* glsl */ `
      vec3 gn = normalize(vWNrm);
      float cy = vWPos.y * 7.0, row = floor(cy);
      vec2 tdir = normalize(vec2(-gn.z, gn.x) + 1e-5);
      float ta = dot(vWPos.xz, tdir) * 1.1 + 0.5 * mod(row, 2.0);
      float tab = hash21(vec2(floor(ta), row));
      float edge = smoothstep(0.0, 0.12, fract(cy)) * (0.75 + 0.25 * smoothstep(0.0, 0.05, abs(fract(ta) - 0.5) * 2.0));
      float shing = (0.90 + 0.14 * tab) * (0.88 + 0.12 * edge);
      float mpp = fwidth(cy) + fwidth(ta);
      float top = step(0.3, gn.y);
      diffuseColor.rgb *= mix(1.0, mix(shing, 0.95, smoothstep(0.4, 1.2, mpp)) * (0.86 + 0.24 * vnoise(vWPos.xz * 0.35) + 0.06 * vnoise(vWPos.xz * 3.0)), top);
      diffuseColor.rgb *= 1.0 - 0.18 * smoothstep(0.6, 0.9, vnoise(vWPos.xz * 0.9 + 17.0)) * top;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.12, 0.06), 0.3 * smoothstep(0.6, 0.85, vnoise(vWPos.xz * 0.25)) * top);
      // the fascia and the soffit under the overhang: painted trim
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.79, 0.75), 1.0 - top);
      gAmbOcc = mix(0.6, 0.9, top); gEnvOcc = 0.5;`;
// a pitched roof slab, one unit: ridge along x at y = 1, eaves at y = 0, z from -0.5 to 0.5, with a thickness for the
// fascia and the soffit (flat-shaded)
function slabRoofGeometry() {
  const t = 0.07, P = [];
  const v = (x, z, low) => [x, (1 - Math.abs(z) * 2) - (low ? t : 0), z];
  const quad = (a, b, c, d) => P.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const sz of [-1, 1]) {
    const e = 0.5 * sz;
    const A = v(-0.5, e, 0), B = v(0.5, e, 0), C = v(0.5, 0, 0), D = v(-0.5, 0, 0);
    const a = v(-0.5, e, 1), b = v(0.5, e, 1), c = v(0.5, 0, 1), d = v(-0.5, 0, 1);
    if (sz < 0) { quad(A, D, C, B); quad(a, b, c, d); quad(A, B, b, a); quad(A, a, d, D); quad(B, C, c, b); }
    else { quad(A, B, C, D); quad(a, d, c, b); quad(A, a, b, B); quad(A, D, d, a); quad(B, b, c, C); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}
// the gable ends: the triangles of wall under the roof at each end, one unit (base z -0.5..0.5 at y 0, apex y 1)
function hamGableEndGeometry() {
  const P = [0.5, 0, -0.5, 0.5, 1, 0, 0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 1, 0, -0.5, 0, -0.5];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}
function createHamlets() {
  const list = hamletHouses(), g = new THREE.Group(); if (!list.length) return g;
  const wallMat = (gable) => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
    vertPars: `attribute float aFront; varying vec3 vLoc; varying vec3 vNl; varying vec3 vDim; varying vec2 vHid; varying float vFront;`,
    vert: `vDim = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vLoc = position * vDim;
      ${gable ? 'vLoc.y += 1000.0;' : ''}               // (the gable triangles stand above the walls: never foundation)
      vNl = normal; vHid = (modelMatrix * instanceMatrix[3]).xz; vFront = aFront;`,
    fragPars: `varying vec3 vLoc; varying vec3 vNl; varying vec3 vDim; varying vec2 vHid; varying float vFront;\n#define GABLE_OFF ${gable ? '0.0' : '1.0'}`,
    frag: HAM_WALL, key: gable ? 'hamletgable' : 'hamletwall2' });
  const N = list.length, fr = new Float32Array(N);
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wallMat(false), N);
  const ends = new THREE.InstancedMesh(hamGableEndGeometry(), wallMat(true), N);
  const roofMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), { frag: SHINGLE, key: 'hamletroof' });
  const roofs = new THREE.InstancedMesh(slabRoofGeometry(), roofMat, N);
  // chimneys and the little gabled hood over each front door
  const boxG = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const chim = new THREE.InstancedMesh(boxG, patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
    frag: `float cr = vWPos.y * 13.0; float bk = fract(cr) ; float bx = fract(dot(vWPos.xz, vec2(0.7071)) * 4.4 + 0.5 * mod(floor(cr), 2.0));
      float mort = (1.0 - step(0.12, bk)) + (1.0 - step(0.06, bx)) ; diffuseColor.rgb *= mix(1.0, mix(0.9 + 0.2 * hash21(floor(vec2(cr, dot(vWPos.xz, vec2(0.7071)) * 4.4))), 1.6, clamp(mort, 0.0, 1.0)), 1.0 - smoothstep(0.3, 0.8, fwidth(cr)));
      gAmbOcc = 0.85;`, key: 'hamletchim' }), N);
  const hood = new THREE.InstancedMesh(slabRoofGeometry(), roofMat, N);
  // the porch posts under the hood and the concrete stoop and step up to the door
  const bits = new THREE.InstancedMesh(boxG, patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), {
    frag: `diffuseColor.rgb *= 0.9 + 0.2 * vnoise(vWPos.xz * 4.0 + vWPos.y * 3.0); gAmbOcc = 0.8;`, key: 'hamletbits' }), N * 4);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  let nc = 0, nb2 = 0;
  list.forEach((hs, i) => {
    q.setFromAxisAngle(up, hs.rot);
    const cs = Math.cos(hs.rot), sn = Math.sin(hs.rot);
    const at = (lx, lz) => [hs.x + lx * cs + lz * sn, hs.z - lx * sn + lz * cs];          // the house frame to the world
    fr[i] = hs.front;
    // the walls run 1.5 m down into the ground so a sloping lot shows a foundation, not a gap
    // (and the floor stands 0.6 m up: the walls are that much taller than the house's storey height)
    const hT = hs.h + 0.6;
    walls.setMatrixAt(i, m.compose(v.set(hs.x, hs.y - 1.5, hs.z), q, sv.set(hs.w, hT + 1.5, hs.d))); walls.setColorAt(i, c.setRGB(...hs.sid));
    ends.setMatrixAt(i, m.compose(v.set(hs.x, hs.y + hT, hs.z), q, sv.set(hs.w, hs.rh, hs.d))); ends.setColorAt(i, c.setRGB(...hs.sid));
    // the roof overhangs 0.45 m at the eaves and 0.35 m at the gables, its pitch carried on down past the wall
    const oh = 0.45, k = (hs.d + 2 * oh) / hs.d;
    roofs.setMatrixAt(i, m.compose(v.set(hs.x, hs.y + hT + hs.rh * (1 - k), hs.z), q, sv.set(hs.w + 0.7, hs.rh * k, hs.d + 2 * oh))); roofs.setColorAt(i, c.setRGB(...hs.rf));
    // the hood over the door, 2.4 m up, in front of the middle bay
    const nb = Math.max(1, Math.floor(hs.w / 2.9)), bw = hs.w / nb, bx = (Math.floor(nb / 2) + 0.5) * bw - hs.w / 2;
    const [hx, hz] = at(bx * hs.front, hs.front * (hs.d / 2 + 0.55));
    q.setFromAxisAngle(up, hs.rot + Math.PI / 2);
    hood.setMatrixAt(i, m.compose(v.set(hx, hs.y + 0.6 + 2.45, hz), q, sv.set(1.3, 0.55, 2.2))); hood.setColorAt(i, c.setRGB(...hs.rf));
    q.setFromAxisAngle(up, hs.rot);
    for (const e of [-0.95, 0.95]) {
      const [px, pz] = at(bx * hs.front + e, hs.front * (hs.d / 2 + 1.05));
      bits.setMatrixAt(nb2, m.compose(v.set(px, hs.y + 0.6, pz), q, sv.set(0.14, 2.45, 0.14))); bits.setColorAt(nb2++, c.setRGB(0.86, 0.85, 0.80));
    }
    const [sx1, sz1] = at(bx * hs.front, hs.front * (hs.d / 2 + 0.6)), [sx2, sz2] = at(bx * hs.front, hs.front * (hs.d / 2 + 1.45));
    bits.setMatrixAt(nb2, m.compose(v.set(sx1, hs.y - 0.6, sz1), q, sv.set(2.1, 1.2, 1.2))); bits.setColorAt(nb2++, c.setRGB(0.55, 0.54, 0.51));
    bits.setMatrixAt(nb2, m.compose(v.set(sx2, hs.y - 0.6, sz2), q, sv.set(1.5, 1.05, 0.5))); bits.setColorAt(nb2++, c.setRGB(0.52, 0.51, 0.48));
    if (hash21(hs.x * 0.37, hs.z * 0.41) < 0.6) {
      const off = (hash21(hs.x * 0.11, hs.z * 0.13) - 0.5) * hs.w * 0.6, sd = hash21(hs.x * 0.7, hs.z * 0.9) < 0.5 ? -1 : 1;
      const [cx, cz] = at(off, sd * hs.d * 0.2);
      chim.setMatrixAt(nc, m.compose(v.set(cx, hs.y + hT, cz), q, sv.set(0.8, hs.rh * 0.6 + 1.3, 0.65)));
      chim.setColorAt(nc++, c.setRGB(...(hash21(hs.z, hs.x) < 0.6 ? [0.46, 0.24, 0.18] : [0.50, 0.49, 0.47])));
    }
  });
  chim.count = nc; bits.count = nb2;
  walls.geometry.setAttribute('aFront', new THREE.InstancedBufferAttribute(fr, 1));
  ends.geometry.setAttribute('aFront', new THREE.InstancedBufferAttribute(fr, 1));
  for (const mm of [walls, ends, roofs, chim, hood, bits]) { mm.castShadow = true; mm.receiveShadow = true; mm.computeBoundingSphere(); }
  g.add(walls, ends, roofs, chim, hood, bits); g.userData.count = list.length;
  return g;
}

export function suburbFree(x, z, H) {
  if (hamletD(x, z) < 75) return false;              // the hamlets' clearings
  const dC = Math.hypot(x - 400, z - 500), hgt = H(x, z);
  const urban = sstep(5600, 2300, dC + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * sstep(260, 110, hgt) * sstep(1.5, 4.5, hgt);
  if (urban < 0.3) return true;
  const [wx, wz] = warp(x, z);
  if (roadD(wx, wz) < 9.5) return false;
  if (indusAt(x, z) < 0.5 && onDrive(wx, wz, 1.2)) return false;
  const big = indusAt(x, z) > 0.5, lx = big ? 40 : 20, lz = big ? 48 : 24, oz = big ? 0 : 12;
  const fx = fr(wx / lx) - 0.5, fz = fr((wz - oz) / lz) - 0.5;
  return !(Math.abs(fx) < (big ? 0.46 : 0.40) && Math.abs(fz) < (big ? 0.45 : 0.38));
}

/** Is (x, z) suburban lawn, as the ground shader paints it close up (ground.js, the yards): clear of the streets,
 *  pavements and driveways, outside every house footprint, not a car park or the warehouse flats. Returns the lot's
 *  lawn kind (ground.js \`lt\`: < 0.25 let go and straw-coloured, > 0.8 lush and kept) or -1. For the 3D grass. */
// the hamlets' houses on a 30 m grid, for the lawn test below (built on first use)
let hamGrid = null;
function hamletHouseAt(x, z) {
  if (!hamGrid) {
    hamGrid = new Map();
    for (const h of hamletHouses()) {
      const r = Math.hypot(h.w, h.d) / 2 + 1;
      for (let gx = Math.floor((h.x - r) / 30); gx <= Math.floor((h.x + r) / 30); gx++) for (let gz = Math.floor((h.z - r) / 30); gz <= Math.floor((h.z + r) / 30); gz++) {
        const k = gx * 65536 + gz; let a = hamGrid.get(k); if (!a) hamGrid.set(k, (a = [])); a.push(h);
      }
    }
  }
  const a = hamGrid.get(Math.floor(x / 30) * 65536 + Math.floor(z / 30)); if (!a) return false;
  for (const h of a) {
    // (the house is rotated by rot about y: its local x along the wall of width w)
    const dx = x - h.x, dz = z - h.z, c = Math.cos(h.rot), s = Math.sin(h.rot);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (Math.abs(lx) < h.w / 2 + 0.4 && Math.abs(lz) < h.d / 2 + 0.4) return true;
    // the stoop and step in front of the door (createHamlets)
    const nb = Math.max(1, Math.floor(h.w / 2.9)), bx = ((Math.floor(nb / 2) + 0.5) * (h.w / nb) - h.w / 2) * h.front;
    const fz = lz * h.front;
    if (Math.abs(lx - bx) < 1.25 && fz > 0 && fz < h.d / 2 + 1.9) return true;
  }
  return false;
}
/** A hamlet's yards (the painted clearing round its streets), clear of the streets and the houses: a lawn kind, or -1 */
function hamletLawn(x, z) {
  const cx = Math.floor(x / HAM), cz = Math.floor(z / HAM), t = hamletOf(cx, cz);
  if (!t) return -1;
  const px = x - t.x, pz = z - t.z, al = px * t.dx + pz * t.dz, ac = -px * t.dz + pz * t.dx;
  const dS = Math.hypot(al - Math.max(-t.L, Math.min(t.L, al)), ac);
  if (dS + (vnoise(x * 0.02 + cx, z * 0.02 + cz) - 0.5) * 30 > 52) return -1;
  if (Math.abs(ac) < 4.8 && Math.abs(al) < t.L + 40) return -1;
  const kk = Math.max(-Math.floor(t.L / 90), Math.min(Math.floor(t.L / 90), Math.round(al / 90)));
  if (Math.abs(al - kk * 90) < 4.0 && Math.abs(ac) < 60) return -1;
  if (hamletHouseAt(x, z)) return -1;
  return hash21(Math.floor(al / 19) + 31, Math.floor(ac / 15) + 37);
}
/** Yard trees for the hamlets (their clearings keep the forest out): tall firs and cedars behind the houses, a maple
 *  or fruit tree in the front yards, in loose groups. [x, y, z, scale, conifer] for the canopy (foliage.js). */
export function hamletTrees() {
  const out = [];
  for (let cz = Math.floor(-6000 / HAM); cz <= Math.floor(16000 / HAM); cz++) for (let cx = Math.floor(-12000 / HAM); cx <= Math.floor(14000 / HAM); cx++) {
    const t = hamletOf(cx, cz); if (!t) continue;
    const h0 = H(t.x, t.z); if (h0 < 5 || h0 > 150) continue;
    const C = 9;
    for (let al = -t.L - 45; al <= t.L + 45; al += C) for (let ac = -52; ac <= 52; ac += C) {
      const [jx, jz] = hash22(Math.round(al / C) + cx * 977 + 3, Math.round(ac / C) + cz * 911 + 5);
      const a = al + (jx - 0.5) * C * 0.9, c = ac + (jz - 0.5) * C * 0.9;
      const x = t.x + t.dx * a - t.dz * c, z = t.z + t.dz * a + t.dx * c;
      // in groups: dense behind the houses, sparse in the front yards
      const back = Math.abs(c) > 30 || Math.abs(a) > t.L;
      const grp = vnoise(x * 0.03 + 11, z * 0.03 + 7);
      if (hash21(x * 0.31 + 1, z * 0.29 + 2) > (back ? 0.75 : 0.32) * sstep(0.3, 0.6, grp)) continue;
      if (Math.abs(c) < 9 && Math.abs(a) < t.L + 40) continue;                                   // the main street and its verge
      const kk = Math.max(-Math.floor(t.L / 90), Math.min(Math.floor(t.L / 90), Math.round(a / 90)));
      if (Math.abs(a - kk * 90) < 8 && Math.abs(c) < 62) continue;                               // the cross streets
      if (hamletLawn(x, z) < 0) continue;                                                        // out in the clearing, off a house
      let clear = true;
      for (const [ox, oz] of [[3.5, 0], [-3.5, 0], [0, 3.5], [0, -3.5]]) if (hamletHouseAt(x + ox, z + oz)) { clear = false; break; }
      if (!clear) continue;
      const y = H(x, z); if (y < 4) continue;
      const con = hash21(x * 0.7, z * 0.9) < (back ? 0.75 : 0.35);
      out.push([x, y, z, con ? 1.1 + hash21(x, z + 3) * 0.8 : 0.85 + hash21(x + 3, z) * 0.6, con]);
    }
  }
  return out;
}
export function lawnAt(x, z) {
  if (inGrid(x, z)) return -1;
  const dC = Math.hypot(x - 400, z - 500); if (dC > 4200) return dC > 4300 ? hamletLawn(x, z) : -1;
  const hgt = H(x, z); if (hgt < 2) return -1;
  const urban = sstep(5600, 2300, dC + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * sstep(260, 110, hgt) * sstep(1.5, 4.5, hgt);
  if (urban < 0.7 || indusAt(x, z) > 0.4) return -1;
  const [wx, wz] = warp(x, z);
  if (roadD(wx, wz) < 7.9) return -1;
  const bh = hash21(Math.floor((wx + 50) / 100) + 17, Math.floor((wz - ST_Z0 + 60) / 120) + 17);
  if (bh >= 0.10 && bh < 0.17) return -1;                                     // a car park
  const gx = Math.floor(wx / 20), gz = Math.floor((wz - 12) / 24);
  if (bh >= 0.10 && hash21(gx, gz) >= 0.20) {
    const tx = (gx + 0.5) * 20, tz = (gz + 0.5) * 24 + 12, h22 = hash22(gx + 5, gz + 5);
    const hx = (0.24 + 0.12 * h22[0]) * 20, hz = (0.22 + 0.12 * h22[1]) * 24;
    let built = true;
    for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (roadD(tx + cx * hx, tz + cz * hz) < 9) { built = false; break; }
    if (built && Math.abs(wx - tx) < hx + 0.3 && Math.abs(wz - tz) < hz + 0.3) return -1;
  }
  if (bh >= 0.10 && onDrive(wx, wz, 0.15)) return -1;
  return bh < 0.10 ? 0.5 : hash21(gx + 23, gz + 23);
}

/** Where a yard tree may stand: like suburbFree, but the lot is kept clear only round the house that really stands on
 *  it (its footprint and 2 m), not across the whole middle of the lot. With the old rule only a thin strip along the
 *  lot lines was left, and from the air the neighbourhoods read as bare lawns dotted with white boxes. */
export function canopyFree(x, z, H) {
  if (suburbFree(x, z, H)) return true;
  if (hamletD(x, z) < 75) return false;
  const [wx, wz] = warp(x, z);
  if (roadD(wx, wz) < 9.5 || indusAt(x, z) > 0.5) return false;
  if (onDrive(wx, wz, 1.2)) return false;
  const bh = hash21(Math.floor((wx + 50) / 100) + 17, Math.floor((wz - ST_Z0 + 60) / 120) + 17);
  if (bh >= 0.10 && bh < 0.17) return false;                                   // car parks
  const gx = Math.floor(wx / 20), gz = Math.floor((wz - 12) / 24);
  if (bh < 0.10 || hash21(gx, gz) < 0.20) return true;                         // a park, or a lot with no house
  const tx = (gx + 0.5) * 20, tz = (gz + 0.5) * 24 + 12, h22 = hash22(gx + 5, gz + 5);
  const hx = (0.24 + 0.12 * h22[0]) * 20, hz = (0.22 + 0.12 * h22[1]) * 24;
  return !(Math.abs(wx - tx) < hx + 2.0 && Math.abs(wz - tz) < hz + 2.0);
}

const placementMemo = new Map();
export function suburbPlacements(maxR = 4200) {
  if (!placementMemo.has(maxR)) placementMemo.set(maxR, placeSuburbs(maxR));
  return placementMemo.get(maxR);
}
function placeSuburbs(maxR) {
  const out = [];
  const cx = 400, cz = 500;
  for (const big of [false, true]) {
    const lx = big ? 40 : 20, lz = big ? 48 : 24;
    // lots are laid out in warped space: walk its cells and find the world point that maps onto each centre
    for (let gz = Math.floor((cz - maxR - 200) / lz); gz <= Math.ceil((cz + maxR + 200) / lz); gz++) {
      for (let gx = Math.floor((cx - maxR - 200) / lx); gx <= Math.ceil((cx + maxR + 200) / lx); gx++) {
        const tx = (gx + 0.5) * lx, tz = (gz + 0.5) * lz + (big ? 0 : 12);
        if ((tx - cx) ** 2 + (tz - cz) ** 2 > (maxR + 150) ** 2) continue;
        if (big && !(tz > 1700 && tx < 990 && tx > -60)) continue;
        // fixed point: p = target - offset(p)
        let x = tx, z = tz;
        for (let it = 0; it < 6; it++) { const [wx, wz] = warp(x, z); x += tx - wx; z += tz - wz; }
        const [wx, wz] = warp(x, z); if (Math.abs(wx - tx) > 0.5 || Math.abs(wz - tz) > 0.5) continue;
        if (inGrid(x, z) || nearBridge(x, z, 24)) continue;
        const indus = indusAt(x, z); if ((indus > 0.5) !== big) continue;
        const hgt = H(x, z);
        const dC = Math.hypot(x - cx, z - cz);
        const urban = sstep(5600, 2300, dC + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * sstep(260, 110, hgt) * sstep(1.5, 4.5, hgt);
        if (urban < 0.65 || dC > maxR) continue;
        const lh = hash21(gx, gz); if (lh < 0.20 - indus * 0.1) continue;
        const bkx = Math.floor((tx + 50) / 100), bkz = Math.floor((tz - ST_Z0 + 60) / 120), bh = hash21(bkx + 17, bkz + 17);
        const park = bh < 0.10 && !big, lot = bh >= 0.10 && bh < 0.17;
        if (park || lot) continue;
        const shops = bh >= 0.17 && bh < 0.24 && !big;
        const h22 = hash22(gx + 5, gz + 5);
        const hsx = big ? 0.42 : 0.24 + 0.12 * h22[0], hsz = big ? 0.40 : 0.22 + 0.12 * h22[1];
        // the footprint must stay clear of the painted roads and pavements; a warehouse that would reach the street
        // is built smaller rather than left out (most of the big lots touch a road, and the flats stood half empty)
        let w = 0, d = 0;
        for (const k of big ? [1, 0.8, 0.62] : [1]) {
          const ww = hsx * 2 * lx * k, dd = hsz * 2 * lz * k;
          let clear = true;
          for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) if (roadD(tx + ox * ww / 2, tz + oz * dd / 2) < 9) { clear = false; break; }
          if (clear) { w = ww; d = dd; break; }
        }
        if (!w) continue;
        // ground under the corners (the warp is near-uniform over one lot, so world footprint ~ lot footprint)
        const G = groundMeshH, hs = [G(x - w / 2, z - d / 2), G(x + w / 2, z - d / 2), G(x - w / 2, z + d / 2), G(x + w / 2, z + d / 2), G(x, z)];
        const yMin = Math.min(...hs), yMax = Math.max(...hs); if (yMax - yMin > 6) continue;
        // roof colour: the shader's neighbourhood palette, per lot
        const hoodR = fbm3(x * 0.0011 + 61, z * 0.0011 + 61);
        let rc = hoodR < 0.42 ? [0.09, 0.09, 0.10] : hoodR < 0.52 ? [0.30, 0.14, 0.10] : hoodR < 0.62 ? [0.22, 0.22, 0.23] : [0.24, 0.18, 0.12];
        const mk = hash21(gx + 7, gz + 7) * 0.55, br = 0.85 + 0.3 * hash21(gx + 11, gz + 11);
        rc = rc.map((v, i) => (v + ([0.27, 0.24, 0.21][i] - v) * mk) * br);
        if (shops) rc = [0.30, 0.30, 0.31].map((v) => v * (0.9 + 0.2 * hash21(gx + 3, gz + 3)));
        if (big) { const t = hash21(gx + 3, gz + 3); rc = [0.34 + (0.16 - 0.34) * t, 0.35 + (0.20 - 0.35) * t, 0.36 + (0.24 - 0.36) * t]; }
        const flat = shops || big;
        const sid = SIDING[Math.floor(hash21(gx + 13, gz + 13) * SIDING.length)];
        const wallH = big ? 7 + 5 * lh : shops ? 4.5 + 2 * lh : (lh > 0.75 ? 5.6 : 3.0) + 0.6 * hash21(gx + 21, gz + 21);
        const ridgeZ = hash21(gx + 1, gz + 1) > 0.5;          // the shader splits the roof tone at lf.x = 0 (ridge along z) or lf.y = 0
        out.push({ x, z, y: yMin, w, d, wallH, roofH: flat ? 0.35 : Math.min(w, d) * (0.28 + 0.12 * hash21(gx + 31, gz + 31)), ridgeZ, rc, sid: big ? [0.55, 0.54, 0.52] : shops ? [0.62, 0.58, 0.52] : sid, flat, tx, tz, gx, gz, drive: flat ? null : drivewayOf(gx, gz) });
      }
    }
  }
  return out;
}

function roofGeometry(ends = true) {
  // unit gable: footprint [-0.5,0.5]^2, ridge along z at y=1, with a little overhang (the end walls of a pitched
  // house are its own siding, gableEndGeometry; only the flat roofs' shallow ends are closed here)
  const o = 0.56, P = [
    ...(ends ? [-o, 0, -o, o, 0, -o, 0, 1, -o, o, 0, o, -o, 0, o, 0, 1, o] : []),
    -o, 0, -o, 0, 1, -o, 0, 1, o, -o, 0, -o, 0, 1, o, -o, 0, o,     // slopes
    o, 0, -o, o, 0, o, 0, 1, o, o, 0, -o, 0, 1, o, 0, 1, -o,
  ];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}

function gableEndGeometry() {
  // the two triangular end walls under a gable, flush with the walls below (unit space, ridge along z)
  const P = [-0.5, 0, -0.5, 0, 0.98, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, 0, 0.98, 0.5, -0.5, 0, 0.5];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}

function hipGeometry() {
  // unit hip: footprint [-0.5,0.5]^2 plus overhang, a short ridge along z at y=1
  const o = 0.56, r = o - 0.42, P = [
    -o, 0, -o, 0, 1, -r, o, 0, -o,                                   // end triangles
    o, 0, o, 0, 1, r, -o, 0, o,
    -o, 0, -o, -o, 0, o, 0, 1, r, -o, 0, -o, 0, 1, r, 0, 1, -r,       // side trapezoids
    o, 0, -o, 0, 1, -r, 0, 1, r, o, 0, -o, 0, 1, r, o, 0, o,
  ];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}

export function createSuburbs() {
  const group = new THREE.Group(), list = suburbPlacements();
  group.userData.count = list.length;
  if (!list.length) return group;
  const wallMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
    vertPars: `attribute vec4 aGar; varying vec4 vHouse; varying vec4 vGar;`,
    vert: `vHouse = vec4((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, length(instanceMatrix[1].xyz)); vGar = aGar;`,
    fragPars: `varying vec4 vHouse; varying vec4 vGar;`,
    frag: /* glsl */ `
      // windows in rows on each storey, a door's worth of gap now and then; lit at night, window by window
      vec3 gn = normalize(vWNrm);
      float side = 1.0 - step(0.5, abs(gn.y));
      vec2 tg = normalize(vec2(-gn.z, gn.x) + 1e-5);
      float along = dot(vWPos.xz, tg), hy = vWPos.y - vHouse.y - 3.0, top = vHouse.w - 3.0;
      float sto = floor(hy / 2.8), fy = fract(hy / 2.8), fx = fract(along / 2.6);
      float far = smoothstep(0.25, 0.9, fwidth(along) / 2.6 + fwidth(hy) / 2.8);
      vec2 hid = floor(vHouse.xz * 0.5 + 0.5);                       // stable per house: the varying jitters in its last bits
      float wid = hash21(vec2(floor(along / 2.6), sto) + hid);
      float wx = abs(fx - 0.5), inWall = step(0.0, hy) * step(hy, top - 0.3) * side;
      // which face is the front: one side of each house carries the door, in the bay nearest the middle
      vec2 fq = floor(gn.xz * 1.5 + 0.5);
      float hf = hash21(hid * 0.37 + fq * 7.0);
      float bayRel = floor((along - dot(vHouse.xz, tg)) / 2.6 + 0.5);
      float door = step(0.45, hf) * step(abs(bayRel), 0.5) * step(sto, 0.5) * step(wx, 0.17) * step(fy, 0.80) * inWall;
      float blank = step(wid, 0.12) * (1.0 - door);
      float glassA = step(wx, 0.17) * step(0.35, fy) * step(fy, 0.77) * inWall * (1.0 - blank) * (1.0 - door);
      float trimA = step(wx, 0.21) * step(0.31, fy) * step(fy, 0.81) * inWall * (1.0 - blank) * (1.0 - door) - glassA;
      float doorTrim = step(0.45, hf) * step(abs(bayRel), 0.5) * step(sto, 0.5) * step(wx, 0.21) * step(fy, 0.84) * inWall - door;
      float mun = (1.0 - smoothstep(0.006, 0.014, abs(fx - 0.5))) + (1.0 - smoothstep(0.008, 0.02, abs(fy - 0.56)));
      float shut = step(0.62, hash21(hid + 4.0)) * step(0.21, wx) * step(wx, 0.30) * step(0.33, fy) * step(fy, 0.79) * inWall * (1.0 - blank) * (1.0 - door) * (1.0 - doorTrim);
      // behind the glass: a dark room, or curtains drawn part-way in a pale fabric
      float curt = step(0.5, hash21(vec2(floor(along / 2.6), sto) + hid + 3.0)) * step(0.17 - 0.08 * hash21(hid + sto), abs(fx - 0.5) + 0.0);
      vec3 inside = mix(vec3(0.05, 0.06, 0.07), vec3(0.42, 0.38, 0.32) * (0.7 + 0.3 * wid), curt * 0.8);
      float sidK = 1.0 - smoothstep(0.25, 0.6, fwidth(hy * 5.0));                   // clapboard courses, faded once under a pixel
      vec3 wall = diffuseColor.rgb * mix(0.94, (0.9 + 0.1 * step(0.5, fract(hy * 5.0))) * (1.0 - 0.12 * smoothstep(0.75, 1.0, fract(hy * 5.0))), sidK);
      vec3 trimC = vec3(0.86, 0.85, 0.80);
      vec3 shutC = hash21(hid + 6.0) < 0.5 ? vec3(0.06, 0.12, 0.08) : vec3(0.05, 0.07, 0.12);
      vec3 doorC = vec3[4](vec3(0.40, 0.06, 0.05), vec3(0.06, 0.14, 0.10), vec3(0.08, 0.10, 0.20), vec3(0.30, 0.20, 0.12))[int(hash21(hid + 8.0) * 3.99)];
      // the fine work (frames, glazing bars, shutters) only while a window is ten pixels or more; seen edge-on it
      // would break into jagged slivers
      float cellPx = fwidth(along) / 2.6 + fwidth(hy) / 2.8;
      float fineK = 1.0 - smoothstep(0.06, 0.16, cellPx);
      mun *= fineK; shut *= fineK; trimA *= fineK; doorTrim *= fineK;
      vec3 near = wall;
      near = mix(near, shutC * (0.8 + 0.2 * step(0.5, fract(fy * 22.0))), shut);
      near = mix(near, trimC, clamp(trimA + doorTrim, 0.0, 1.0));
      near = mix(near, mix(inside, trimC, clamp(mun, 0.0, 1.0)), glassA);
      near = mix(near, doorC * (0.85 + 0.15 * step(0.12, abs(fract(fy * 3.0) - 0.5))), door);
      // the garage, where the driveway meets the house: a panelled up-and-over door in a trimmed opening
      float garM = 0.0;
      if (vGar.w > 0.5) {
        float lat = dot(vWPos.xz - vHouse.xz, vec2(abs(vGar.y), abs(vGar.x))) - vGar.z;
        float fac = step(0.9, dot(gn.xz, vGar.xy)) * side;
        float gy = hy;                                   // height above the slab
        float open = fac * step(abs(lat), 1.55) * step(gy, 2.35) * step(-0.3, gy);
        garM = fac * step(abs(lat), 1.85) * step(gy, 2.6);              // the clear zone round it: no window there
        float pane = fac * step(abs(lat), 1.35) * step(gy, 2.15);
        float pk = 1.0 - smoothstep(0.08, 0.3, fwidth(gy) / 0.53);
        float ribs = smoothstep(0.40, 0.47, abs(fract(gy / 0.53) - 0.5)) * pk;
        float cols = smoothstep(0.44, 0.48, abs(fract((lat + 1.35) / 0.675) - 0.5)) * pk;
        float bev = smoothstep(0.30, 0.40, abs(fract(gy / 0.53) - 0.5)) * pk;           // each panel's raised field and its bevel
        vec3 gd = vec3(0.80, 0.79, 0.75) * (1.0 - 0.45 * ribs - 0.25 * cols - 0.1 * bev) * mix(0.8, 1.0, smoothstep(2.15, 1.8, gy));            // in the header's shadow at the top
        near = mix(near, trimC * 0.95, open * (1.0 - pane));
        near = mix(near, gd, pane);
        near = mix(near, wall, garM * (1.0 - open) * (1.0 - step(gy, -0.3)));
        glassA *= 1.0 - garM; door *= 1.0 - garM;
      }
      float winA = mix(glassA, 0.16 * side * step(0.0, hy), far);
      diffuseColor.rgb = mix(near, mix(wall, vec3(0.05, 0.06, 0.07), winA * 0.85), far);
      diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(-2.0, 0.6, hy));          // foundation and splash-back
      roughnessFactor = mix(roughnessFactor, 0.15, winA);
      float lit = step(0.55, wid) * uNight * mix(1.0, 1.0 - curt * 0.4, 1.0 - far);
      totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * winA * mix(lit, uNight * 0.45, far) * 1.1;
      // the street lamps (sublamps.js, on the ground shader's lattice) light the house fronts that face them
      if (uNight > 0.01) {
        vec2 p = vWPos.xz;
        float oD = max(max(-20.0 - p.x, p.x - 815.0), max(-975.0 - p.y, p.y - 1695.0));
        vec2 off = (vec2(fbm3(p * 0.0016 + 3.0), fbm3(p * 0.0016 + 19.0)) - 0.5) * 150.0 * smoothstep(0.0, 500.0, oD);
        vec2 pw = p + off;
        vec3 L1 = vec3(100.0 * floor(pw.x / 100.0 + 0.5) - off.x, vHouse.y + 3.0 + 8.6, 20.0 + 40.0 * floor((p.y - 20.0) / 40.0 + 0.5));
        vec3 L2 = vec3(20.0 + 40.0 * floor((p.x - 20.0) / 40.0 + 0.5), vHouse.y + 3.0 + 8.6, 120.0 * floor(pw.y / 120.0 + 0.5) - off.y);
        vec3 d1 = L1 - vWPos, d2 = L2 - vWPos;
        float e1 = dot(d1, d1), e2 = dot(d2, d2);
        float ill = max(dot(gn, d1), 0.0) * inversesqrt(e1) * 160.0 / (e1 + 40.0) + max(dot(gn, d2), 0.0) * inversesqrt(e2) * 160.0 / (e2 + 40.0);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.70, 0.38) * min(ill, 1.5) * uNight;
      }
      gAmbOcc = 0.85; gEnvOcc = 0.5;`,
    key: 'suburbwall',
  });
  const roofMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }), {
    frag: /* glsl */ `
      // shingle courses, moss in the shade, sun-bleached on the south face
      vec3 gn = normalize(vWNrm);
      // three-tab shingles: courses 14 cm up the slope, tabs staggered half a tab each course, each tab its own shade
      float cy = vWPos.y * 7.0, row = floor(cy);
      float ta = (vWPos.x + vWPos.z) * 1.1 + 0.5 * mod(row, 2.0);
      float tab = hash21(vec2(floor(ta), row));
      float edge = smoothstep(0.0, 0.12, fract(cy)) * (0.75 + 0.25 * smoothstep(0.0, 0.05, abs(fract(ta) - 0.5) * 2.0 - 0.9 + 0.9));
      float shing = (0.90 + 0.14 * tab) * (0.88 + 0.12 * edge);
      float mpp = fwidth(cy) + fwidth(ta);
      diffuseColor.rgb *= mix(shing, 0.95, smoothstep(0.4, 1.2, mpp)) * (0.86 + 0.24 * vnoise(vWPos.xz * 0.35) + 0.06 * vnoise(vWPos.xz * 3.0));
      diffuseColor.rgb *= 1.0 - 0.18 * smoothstep(0.6, 0.9, vnoise(vWPos.xz * 0.9 + 17.0));          // streaks and weathering
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.12, 0.06), 0.3 * smoothstep(0.6, 0.85, vnoise(vWPos.xz * 0.25)) * step(gn.z, 0.0));
      gAmbOcc = 0.9; gEnvOcc = 0.5;`,
    key: 'suburbroof',
  });
  const wallGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  // every house gets a body; some a cross-gabled wing, a chimney, a porch; roofs are gabled or hipped
  const bodies = [], gables = [], hips = [], chims = [], porchRoofs = [], posts = [], dormers = [], dRoofs = [];
  const rnd = (h, k) => hash21(h.x * 0.173 + k * 7.1, h.z * 0.191 + k * 3.3);
  for (const h of list) {
    const r1 = rnd(h, 1), r2 = rnd(h, 2), r3 = rnd(h, 3), r4 = rnd(h, 4);
    const sx = h.ridgeZ ? h.w : h.d, sz = h.ridgeZ ? h.d : h.w, rot = h.ridgeZ ? 0 : Math.PI / 2;
    const dw = h.drive;
    bodies.push({ x: h.x, y: h.y - 3, z: h.z, rot, sx, sy: h.wallH + 3, sz, col: h.sid, gar: dw ? [dw.ax ? dw.s : 0, dw.ax ? 0 : dw.s, dw.vc, 1] : null });
    const hip = !h.flat && r1 < 0.32;
    (hip ? hips : gables).push({ x: h.x, y: h.y + h.wallH, z: h.z, rot, sx: sx * (h.flat ? 0.92 : 1), sy: h.roofH, sz: sz * (h.flat ? 0.92 : 1), col: h.rc, flat: h.flat, sid: h.sid });
    if (h.flat) continue;
    // ridge direction in world space
    const rx = h.ridgeZ ? 0 : 1, rz = h.ridgeZ ? 1 : 0;           // unit vector along the ridge
    const px = rz, pz = rx;                                        // across the ridge
    const along = h.ridgeZ ? h.d : h.w, across = h.ridgeZ ? h.w : h.d;
    // a dormer on the street-facing slope of a steep enough gable (a storey and a half: the bedrooms in the roof)
    if (!hip && h.roofH >= 3.0 && across >= 7.5 && rnd(h, 5) < 0.4) {
      const sgn = dw && (dw.ax === !!px) ? dw.s : (rnd(h, 6) < 0.5 ? -1 : 1);
      const fx = px * sgn, fz = pz * sgn, tf = 0.392 * across, hf = 0.3 * h.roofH;
      const aoff = (r2 < 0.45 ? (r3 < 0.5 ? 1 : -1) * 0.22 : (rnd(h, 7) - 0.5) * 0.2) * along;     // clear of the wing
      const bx = h.x + rx * aoff, bz = h.z + rz * aoff, by = h.y + h.wallH + hf - 0.5;
      const th = Math.atan2(-fz, fx), ph = Math.atan2(fx, fz), dWid = 2.5, dH = 1.9;
      dormers.push({ x: bx + fx * tf, y: by, z: bz + fz * tf, rot: th, sx: tf, sy: dH, sz: dWid, col: h.sid });
      const rr = { x: bx + fx * tf / 2, y: by + dH, z: bz + fz * tf / 2, rot: ph, sx: dWid, sy: 0.8, sz: tf, col: h.rc, sid: h.sid };
      dRoofs.push(rr);
    }
    if (r2 < 0.45) {
      // a wing, gabled across the main ridge, stepping out on one side
      const side = r3 < 0.5 ? -1 : 1, ww = along * 0.42, wd = across * 0.5 + 2.2, wh = Math.max(2.8, h.wallH - (r4 < 0.5 ? 0 : 1.2));
      const cx = h.x + rx * (along * 0.24) * side + px * (across * 0.5 + 2.2 - wd / 2) * (r4 < 0.5 ? 1 : -1) * 1.0;
      const cz = h.z + rz * (along * 0.24) * side + pz * (across * 0.5 + 2.2 - wd / 2) * (r4 < 0.5 ? 1 : -1) * 1.0;
      const wrot = rot + Math.PI / 2;
      bodies.push({ x: cx, y: h.y - 3, z: cz, rot: wrot, sx: ww, sy: wh + 3, sz: wd, col: h.sid });
      gables.push({ x: cx, y: h.y + wh, z: cz, rot: wrot, sx: ww, sy: Math.min(h.roofH, ww * 0.42), sz: wd, col: h.rc, sid: h.sid });
    } else if (r2 < 0.75) {
      // a porch along the long side: a low roof on two posts
      const side = r3 < 0.5 ? -1 : 1, pw = along * 0.55, pd = 2.0;
      const cx = h.x + px * (across / 2 + pd / 2) * side, cz = h.z + pz * (across / 2 + pd / 2) * side;
      porchRoofs.push({ x: cx, y: h.y + 2.6, z: cz, rot, sx: h.ridgeZ ? pd : pw, sy: 0.18, sz: h.ridgeZ ? pw : pd, col: h.rc });
      for (const e of [-0.45, 0.45]) posts.push({ x: cx + px * (pd * 0.4) * side + rx * pw * e, y: h.y, z: cz + pz * (pd * 0.4) * side + rz * pw * e, rot: 0, sx: 0.18, sy: 2.6, sz: 0.18, col: [0.8, 0.8, 0.78] });
    }
    if (r4 > 0.45) {
      const off = (r1 - 0.5) * 0.5;
      chims.push({ x: h.x + rx * along * off + px * across * 0.18, y: h.y + h.wallH - 0.5, z: h.z + rz * along * off + pz * across * 0.18, rot: 0, sx: 0.75, sy: h.roofH + 1.3, sz: 0.75, col: r3 < 0.5 ? [0.42, 0.22, 0.17] : [0.45, 0.44, 0.42] });
    }
  }
  // foundation planting: a row of shrubs along the street face of the house (clear of the driveway), one or two
  // bigger ones out at the lot's corners, so each house sits in its garden instead of on a bare lawn
  const shrubs = [];
  for (const h of list) {
    const dw = h.drive; if (!dw) continue;
    const rs = (k) => hash21(h.gx * 1.31 + k * 5.7, h.gz * 0.77 + k * 2.9);
    const put = (u, v, sc, k) => {
      const [wx, wz] = drivePt(dw, u, v), x = h.x + wx - h.tx, z = h.z + wz - h.tz;
      shrubs.push({ x, z, y: groundMeshH(x, z), s: sc, c: rs(k + 50), r: rs(k + 70) });
    };
    const n = 2 + Math.floor(rs(1) * 4);
    for (let i = 0; i < n; i++) {
      const v = (rs(i + 2) * 2 - 1) * (dw.hv - 0.7);
      if (Math.abs(v - dw.vc) < 2.1) continue;
      put(dw.hu + 0.6 + rs(i + 9) * 0.4, v, 0.7 + 0.55 * rs(i + 15), i);
    }
    // along the sides, toward the back
    if (rs(30) < 0.6) put(-dw.hu * (0.2 + 0.6 * rs(31)), -Math.sign(dw.vc) * (dw.hv + 0.6), 0.6 + 0.5 * rs(32), 33);
    if (rs(34) < 0.55) put(dw.hu + 2.5 + rs(35) * 3, -Math.sign(dw.vc) * (dw.hv - 0.5 - rs(36) * 2), 0.9 + 0.7 * rs(37), 38);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  if (shrubs.length) {
    const sg = new THREE.IcosahedronGeometry(1, 1);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {                                // lumpy, flat-bottomed, wider than tall
      const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i), n = 0.85 + 0.3 * hash21(Math.round(x * 50) + 3, Math.round(z * 50) + Math.round(y * 50) * 7);
      sp.setXYZ(i, x * n, Math.max(y, -0.35) * n * 0.8 + 0.3, z * n);
    }
    // round normals (a faceted shrub reads as a cut stone)
    const sn = sg.attributes.normal, nv = new THREE.Vector3();
    for (let i = 0; i < sp.count; i++) { nv.set(sp.getX(i), (sp.getY(i) - 0.3) * 1.4, sp.getZ(i)).normalize(); sn.setXYZ(i, nv.x, nv.y, nv.z); }
    const shrubMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
      vertPars: 'varying vec3 vSl;', vert: 'vSl = position;', fragPars: 'varying vec3 vSl;',
      frag: /* glsl */ `
        // leaf clumps: light on the crowns of the lumps, dark in the gaps and low down inside the plant
        vec3 base = diffuseColor.rgb;
        float fl = step(0.03, base.r - base.g);                    // a flowering one (rhododendron, azalea): green leaves, blossom on top
        float lf = vnoise(vWPos.xz * 4.0 + vWPos.y * 3.0) * 0.6 + vnoise(vWPos.xz * 11.0 - vWPos.y * 7.0) * 0.4;
        float k = 1.0 - smoothstep(0.08, 0.4, fwidth(vWPos.x) + fwidth(vWPos.z));
        float shade = mix(0.85, 0.55 + 0.8 * lf, k) * mix(0.45, 1.0, smoothstep(-0.1, 0.7, vSl.y));
        float bl = smoothstep(0.5, 0.68, vnoise(vWPos.xz * 6.0 + vWPos.y * 5.0 + 3.0)) * fl * smoothstep(0.1, 0.6, vSl.y);
        shade *= mix(0.4, 1.0, smoothstep(70.0, 115.0, length(cameraPosition - vWPos)));   // inside the leafy shell (near) it is the plant's shade
        diffuseColor.rgb = mix(mix(base, vec3(0.04, 0.085, 0.03), fl) * shade, base * (0.8 + 0.4 * lf) * mix(0.6, 1.0, smoothstep(0.1, 0.7, vSl.y)), bl);
        gAmbOcc = mix(0.5, 1.0, smoothstep(0.0, 0.8, vSl.y)); gEnvOcc = 0.35;`,
      key: 'suburbshrub',
    });
    const im = new THREE.InstancedMesh(sg, shrubMat, shrubs.length);
    const GREENS = [[0.06, 0.15, 0.04], [0.04, 0.10, 0.035], [0.09, 0.16, 0.05], [0.05, 0.12, 0.07], [0.12, 0.15, 0.05], [0.10, 0.10, 0.04]];
    const FLOW = [[0.30, 0.05, 0.16], [0.36, 0.30, 0.32], [0.33, 0.07, 0.06], [0.22, 0.10, 0.26]];
    shrubs.forEach((s, i) => {
      im.setMatrixAt(i, m.compose(v.set(s.x, s.y - 0.12, s.z), q.setFromAxisAngle(up, s.r * 6.28), sv.set(s.s * (1 + 0.4 * s.r), s.s * (0.8 + 0.5 * s.c), s.s)));
      const cc = s.c < 0.16 ? FLOW[Math.floor(s.c / 0.16 * FLOW.length)] : GREENS[Math.floor(s.r * GREENS.length)];
      im.setColorAt(i, c.setRGB(cc[0], cc[1], cc[2]));
    });
    im.castShadow = true; im.receiveShadow = true;
    const sgp = new THREE.Group(); sgp.userData.cullDist = 420; sgp.add(...splitInstanced(im, 160)); group.add(sgp);
    // near the eye, the leafy shell of the city's yard shrubs over each core (a bare core reads as a mossy stone)
    const li = new THREE.InstancedMesh(shrubLeafGeometry(), treeLeafMaterial(), shrubs.length);
    shrubs.forEach((s, i) => {
      li.setMatrixAt(i, m.compose(v.set(s.x, s.y - 0.1, s.z), q.setFromAxisAngle(up, s.r * 6.28), sv.set(s.s * (1 + 0.4 * s.r) * 0.92, s.s * (0.8 + 0.5 * s.c) * 0.82, s.s * 0.92)));
      const g = 0.95 + 0.3 * ((s.c * 13) % 1); li.setColorAt(i, c.setRGB(g, g * (0.97 + 0.08 * ((s.r * 29) % 1)), g * 0.9));
    });
    li.castShadow = false; li.receiveShadow = true;
    const lgp = new THREE.Group(); lgp.userData.cullDist = 110; lgp.add(...splitInstanced(li, 70)); group.add(lgp);
  }
  group.userData.shrubs = shrubs.length;
  // the lot lines the ground shader paints from afar, stood up: a cedar board fence or a clipped hedge round each
  // garden (same lots, same choice per side), broken for the driveway, never across the street front or a pavement
  const fences = [], hedges = [], seen = new Set();
  for (const h of list) {
    if (h.flat) continue;
    const { gx, gz, tx, tz, drive: dw } = h, isHedge = hash21(gx + 37, gz + 37) < 0.5;
    for (const [ex, side] of [[1, -1], [1, 1], [0, -1], [0, 1]]) {
      if (hash21(gx + (ex ? 32 : 31), gz + (ex ? 32 : 31)) < 0.35) continue;
      if (dw && dw.ax === !!ex && side === dw.s) continue;                       // the street front stays open
      const key = ex ? `x${gx + (side > 0 ? 1 : 0)},${gz}` : `z${gx},${gz + (side > 0 ? 1 : 0)}`;
      if (seen.has(key)) continue; seen.add(key);
      // the line in warped space, walked in pieces of about 2 m
      const len = ex ? 24 : 20, n = Math.round(len / 2);
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const a = run[0], b = run[run.length - 1], [wx0, wz0] = a, [wx1, wz1] = b;
        const x0 = h.x + wx0 - tx, z0 = h.z + wz0 - tz, x1 = h.x + wx1 - tx, z1 = h.z + wz1 - tz;
        // follow the ground: a box per piece, each set to the ground at its middle
        const pieces = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2));
        for (let k = 0; k < pieces; k++) {
          const t0 = k / pieces, t1 = (k + 1) / pieces, cx = x0 + (x1 - x0) * (t0 + t1) / 2, cz = z0 + (z1 - z0) * (t0 + t1) / 2;
          const L = Math.hypot(x1 - x0, z1 - z0) / pieces + (isHedge ? 0.3 : 0.02);
          // set to the ground at both ends and sheared between them, so neighbouring pieces meet at the same height
          const ya = groundMeshH(x0 + (x1 - x0) * t0, z0 + (z1 - z0) * t0), yb = groundMeshH(x0 + (x1 - x0) * t1, z0 + (z1 - z0) * t1);
          const y = (ya + yb) / 2, sh = (yb - ya) * L / Math.max(0.01, L - (isHedge ? 0.3 : 0.02)) * (ex ? (z1 > z0 ? 1 : -1) : (x1 > x0 ? 1 : -1));
          const rot = ex ? 0 : Math.PI / 2;
          // one hedge is one planting, clipped to one size: width, height and green are the run's, not the piece's
          if (isHedge) hedges.push({ x: cx, y: y - 0.3, z: cz, rot, sx: 0.9 + 0.25 * hash21(gx * 3 + ex, gz + 7 + side), sy: 1.45 + 0.35 * hash21(gx + ex, gz * 3 + side), sz: L, sh, col: [0.05, 0.10 + 0.03 * hash21(gx, gz + 9), 0.035] });
          else fences.push({ x: cx, y: y - 0.3, z: cz, rot, sx: 0.09, sy: 1.95, sz: L, sh, col: [0.30, 0.22, 0.15].map((v) => v * (0.75 + 0.45 * hash21(gx + 61, gz + 61))) });
        }
        run = [];
      };
      for (let i = 0; i <= n; i++) {
        const t = i / n - 0.5, wx = ex ? tx + side * 10 : tx + t * 20, wz = ex ? tz + t * 24 : tz + side * 12;
        const ok = roadD(wx, wz) > 8.6 && !onDrive(wx, wz, 0.4);
        if (ok) run.push([wx, wz]); else { if (run.length > 1) flush(); run = []; }
      }
      if (run.length > 1) flush();
    }
  }
  if (fences.length || hedges.length) {
    const fenceMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
      frag: /* glsl */ `
        // cedar boards on two rails: boards 14 cm wide with dark gaps, each its own weathered shade, the top cut ragged
        vec3 gn = normalize(vWNrm);
        float along = abs(gn.x) > 0.5 ? vWPos.z : vWPos.x;
        float bw = along / 0.14, bid = floor(bw), gp = abs(fract(bw) - 0.5);
        float k = 1.0 - smoothstep(0.2, 0.6, fwidth(bw));
        float side = 1.0 - step(0.6, abs(gn.y));
        float sh = mix(0.92, (0.80 + 0.35 * hash21(vec2(bid, 3.0))) * (1.0 - 0.6 * smoothstep(0.42, 0.48, gp)), k * side);
        diffuseColor.rgb *= sh * (0.85 + 0.3 * vnoise(vec2(along * 0.3, vWPos.y * 6.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.30, 0.29), 0.35 * smoothstep(0.4, 0.9, vnoise(vWPos.xz * 0.2 + 5.0)));   // silvered with age
        gAmbOcc = 0.85; gEnvOcc = 0.5;`,
      key: 'suburbfence',
    });
    const hedgeMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
      frag: /* glsl */ `
        // clipped leaves: fine clumps, lighter on the trimmed top, darker down near the roots
        vec3 gn = normalize(vWNrm);
        float lf = vnoise(vWPos.xz * 5.0 + vWPos.y * 4.0) * 0.6 + vnoise(vWPos.xz * 13.0 - vWPos.y * 11.0) * 0.4;
        float k = 1.0 - smoothstep(0.1, 0.5, length(fwidth(vWPos)));
        diffuseColor.rgb *= mix(0.9, 0.55 + 0.8 * lf, k) * mix(1.0, 1.25, smoothstep(0.35, 0.85, gn.y));
        // new growth on the clipped top is a fresher, yellower green; down at the roots the hedge is thin and dark
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.15, 1.12, 0.8), smoothstep(0.5, 0.9, gn.y) * smoothstep(0.35, 0.7, vnoise(vWPos.xz * 1.7 + 3.0)));
        diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.75, vHedgeH));
        float g0 = vnoise(vWPos.xz * 3.0 + vWPos.y * 3.0);
        normal = normalize(normal + (viewMatrix * vec4(vnoise(vWPos.zy * 3.0) - 0.5, vnoise(vWPos.xz * 3.0 + 7.0) - 0.5, g0 - 0.5, 0.0)).xyz * 0.9 * k);
        gAmbOcc = 0.8; gEnvOcc = 0.35;`,
      vertPars: NOISE_GLSL + 'varying float vHedgeH; attribute vec3 aDn;',
      fragPars: 'varying float vHedgeH;',
      // a clipped hedge is not a crate: its faces bulge and dip where the shears went in and out. The bumps are laid
      // in world space, so the pieces of one hedge (overlapping a little) knit into one surface
      vertBegin: `{
        mat3 im3 = mat3(modelMatrix) * mat3(instanceMatrix);
        vec3 wp = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        vec3 wn = im3 * (aDn / vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));
        wn *= 1.0 / max(length(wn), 1e-4) * step(1e-3, dot(aDn, aDn));
        float bmp = (vnoise(wp.xz * 0.9 + wp.y * 0.7 + 3.0) - 0.5) * 0.16 + (vnoise(wp.xz * 3.1 - wp.y * 2.3) - 0.5) * 0.06;
        float bot = smoothstep(0.02, 0.25, position.y);
        transformed += inverse(im3) * (wn * bmp * bot);
        vHedgeH = position.y;
      }`,
      key: 'suburbhedge',
    });
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    // the hedge's section: straight sides tapering in a little toward the top, the top corners rounded off by the
    // shears; extruded along z in short steps so the bumps above have vertices to move
    const hedgeGeo = (() => {
      const prof = [];
      prof.push([-0.5, 0]);
      for (let i = 1; i <= 3; i++) prof.push([-0.5 + 0.02 * i / 3, 0.75 * i / 3]);
      for (let i = 1; i <= 6; i++) { const a = Math.PI - (i / 7) * Math.PI; prof.push([Math.cos(a) * 0.48 * (1 - 0.12 * Math.sin(a) ** 4) * 1.0, 0.75 + Math.sin(a) * 0.25]); }
      for (let i = 3; i >= 1; i--) prof.push([0.5 - 0.02 * i / 3, 0.75 * i / 3]);
      prof.push([0.5, 0]);
      const SZ = 8, pos = [], idx = [];
      const np = prof.length;
      for (let j = 0; j <= SZ; j++) for (const [x, y] of prof) pos.push(x, y, j / SZ - 0.5);
      for (let j = 0; j < SZ; j++) for (let i = 0; i < np - 1; i++) {
        const a = j * np + i, b = a + 1, c2 = a + np, d = c2 + 1;
        idx.push(a, c2, b, b, c2, d);
      }
      const side = new THREE.BufferGeometry();
      side.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); side.setIndex(idx); side.computeVertexNormals();
      const nrm = Array.from(side.getAttribute('normal').array), dn = nrm.slice();
      // end caps: their own vertices (a hard edge), a fan from the middle of the section facing out along z
      for (const [j, nz] of [[0, -1], [SZ, 1]]) {
        const zc = j / SZ - 0.5, ci = pos.length / 3;
        pos.push(0, 0.4, zc); nrm.push(0, 0, nz); dn.push(0, 0, 0);
        prof.forEach(([x, y], i) => { pos.push(x, y, zc); nrm.push(0, 0, nz); dn.push(...nrm.slice((j * np + i) * 3, (j * np + i) * 3 + 3)); });
        for (let i = 0; i < np; i++) { const a = ci + 1 + i, b = ci + 1 + (i + 1) % np; if (nz < 0) idx.push(ci, a, b); else idx.push(ci, b, a); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('aDn', new THREE.Float32BufferAttribute(dn, 3)); g.setIndex(idx);
      return g;
    })();
    const fg = new THREE.Group(); fg.userData.cullDist = 360;
    for (const [mat, items] of [[fenceMat, fences], [hedgeMat, hedges]]) {
      if (!items.length) continue;
      const im = new THREE.InstancedMesh(mat === hedgeMat ? hedgeGeo : box, mat, items.length);
      items.forEach((it, i) => { m.compose(v.set(it.x, it.y, it.z), q.setFromAxisAngle(up, it.rot), sv.set(it.sx, it.sy, it.sz)); m.elements[9] += it.sh || 0; im.setMatrixAt(i, m); im.setColorAt(i, c.setRGB(...it.col)); });
      im.castShadow = true; im.receiveShadow = true;
      fg.add(...splitInstanced(im, 160));
    }
    group.add(fg);
  }
  group.userData.fences = fences.length; group.userData.hedges = hedges.length;
  const inst = (geo, mat, items, shadow = false) => {
    if (!items.length) return [];
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      im.setMatrixAt(i, m.compose(v.set(it.x, it.y, it.z), q.setFromAxisAngle(up, it.rot), sv.set(it.sx, it.sy, it.sz)));
      im.setColorAt(i, c.setRGB(it.col[0], it.col[1], it.col[2]));
    });
    im.castShadow = shadow; im.receiveShadow = true;
    return splitInstanced(im, 500);
  };
  const plainMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), { frag: `diffuseColor.rgb *= 0.85 + 0.3 * vnoise(vWPos.xy * vec2(3.0, 9.0) + vWPos.z); gAmbOcc = 0.85;`, key: 'suburbplain' });
  // the walls carry their garage (an instance attribute, kept per part through the split)
  const wallParts = inst(wallGeo, wallMat, bodies), garOf = new Map();
  for (const b of bodies) if (b.gar) garOf.set(Math.round(b.x * 8) * 1e6 + Math.round(b.z * 8), b.gar);
  for (const part of wallParts) {
    const a = new Float32Array(part.count * 4);
    for (let i = 0; i < part.count; i++) { part.getMatrixAt(i, m); const g = garOf.get(Math.round(m.elements[12] * 8) * 1e6 + Math.round(m.elements[14] * 8)); if (g) a.set(g, i * 4); }
    part.geometry = wallGeo.clone(); part.geometry.setAttribute('aGar', new THREE.InstancedBufferAttribute(a, 4));
  }
  // the gable ends: clapboard in the house's colour, a white rake board under the roof edge, a louvred attic vent
  const endMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide }), {
    vertPars: 'varying vec3 vGl; varying float vGh;', vert: 'vGl = position; vGh = length(instanceMatrix[1].xyz);',
    fragPars: 'varying vec3 vGl; varying float vGh;',
    frag: /* glsl */ `
      float hm = vGl.y * vGh;                                                     // metres above the eaves
      float sidK = 1.0 - smoothstep(0.25, 0.6, fwidth(hm * 5.0));
      vec3 wall = diffuseColor.rgb * mix(0.94, (0.9 + 0.1 * step(0.5, fract(hm * 5.0))) * (1.0 - 0.12 * smoothstep(0.75, 1.0, fract(hm * 5.0))), sidK);
      // distance under the roof line, in metres (the slope runs from the eave corner up to the ridge)
      float under = ((0.5 - abs(vGl.x)) * 2.0 - vGl.y) * vGh * 0.85;
      float rake = 1.0 - smoothstep(0.20, 0.20 + fwidth(under) * 1.5, under);
      vec3 trimC = vec3(0.86, 0.85, 0.80);
      // the vent: a little louvred square high in the gable, where there is room for one
      vec2 vq = vec2(abs(vGl.x) * 9.0, hm - vGh * 0.52);
      float room = step(1.6, vGh);
      float ventF = step(vq.x, 0.42) * step(abs(vq.y), 0.42) * room;
      float vent = step(vq.x, 0.34) * step(abs(vq.y), 0.34) * room;
      float lou = smoothstep(0.3, 0.5, fract(vq.y * 6.0)) * (1.0 - smoothstep(0.08, 0.2, fwidth(vq.y * 6.0)));
      vec3 c = mix(wall, trimC, max(rake, ventF));
      c = mix(c, mix(vec3(0.10, 0.10, 0.10), trimC * 0.8, lou * 0.6), vent);
      diffuseColor.rgb = c * mix(0.8, 1.0, smoothstep(0.0, 0.5, under + 0.3));      // shade right under the overhang
      gAmbOcc = 0.85; gEnvOcc = 0.5;`,
    key: 'suburbgable',
  });
  const pitched = gables.filter((g) => !g.flat).concat(dRoofs), flatG = gables.filter((g) => g.flat);
  // dormer fronts: a sash window with its trim, curtains or a lamp behind it; clapboard cheeks
  const dormMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
    vertPars: 'varying vec3 vDl; varying vec3 vDn; varying vec3 vDo;',
    vert: 'vDl = position; vDn = normal; vDo = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;',
    fragPars: 'varying vec3 vDl; varying vec3 vDn; varying vec3 vDo;',
    frag: /* glsl */ `
      float sidK = 1.0 - smoothstep(0.25, 0.6, fwidth(vWPos.y * 5.0));
      vec3 wall = diffuseColor.rgb * mix(0.94, (0.9 + 0.1 * step(0.5, fract(vWPos.y * 5.0))) * (1.0 - 0.12 * smoothstep(0.75, 1.0, fract(vWPos.y * 5.0))), sidK);
      float front = step(0.5, vDn.x);
      vec2 q = vec2(vDl.z, vDl.y);
      float glass = front * step(abs(q.x), 0.28) * step(abs(q.y - 0.6), 0.25);
      float trim = front * step(abs(q.x), 0.33) * step(abs(q.y - 0.6), 0.30) * (1.0 - glass);
      float corner = front * step(0.44, abs(q.x));                                     // corner boards
      float mun = glass * max(1.0 - smoothstep(0.006, 0.014, abs(q.x)), 1.0 - smoothstep(0.01, 0.025, abs(q.y - 0.62)));
      float hid = hash21(floor(vDo.xz * 0.5));
      float curt = step(0.5, hid) * step(0.12, abs(q.x));
      vec3 inside = mix(vec3(0.05, 0.06, 0.07), vec3(0.42, 0.38, 0.32), curt * 0.8);
      vec3 trimC = vec3(0.86, 0.85, 0.80);
      vec3 c = mix(wall, trimC, max(trim, corner));
      c = mix(c, mix(inside, trimC, mun), glass);
      diffuseColor.rgb = c;
      roughnessFactor = mix(roughnessFactor, 0.12, glass);
      totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * glass * (1.0 - mun) * step(0.45, hash21(floor(vDo.xz * 0.5) + 3.0)) * uNight * 1.1;
      gAmbOcc = 0.85; gEnvOcc = 0.5;`,
    key: 'suburbdormer',
  });
  group.add(...inst(new THREE.BoxGeometry(1, 1, 1).translate(-0.5, 0.5, 0), dormMat, dormers));
  group.add(...inst(gableEndGeometry(), endMat, pitched.map((g) => ({ ...g, col: g.sid }))));
  group.add(...wallParts, ...inst(roofGeometry(false), roofMat, pitched), ...inst(roofGeometry(true), roofMat, flatG), ...inst(hipGeometry(), roofMat, hips),
    ...inst(boxGeo, plainMat, chims), ...inst(boxGeo, roofMat, porchRoofs), ...inst(boxGeo, plainMat, posts));
  group.add(createBellevue(), createHamlets());
  group.userData.parts = { bodies: bodies.length, gables: gables.length, hips: hips.length, chims: chims.length, porches: porchRoofs.length, dormers: dormers.length };
  return group;
}

/** Bellevue across the lake: a cluster of glass and concrete towers on the Eastside, so the view east from the
 *  hills and the air has a second skyline instead of an empty shore. Seen only from kilometres away, so each tower is
 *  a box (some stepped back near the top) with a curtain-wall shader: floor slabs and mullions that average out
 *  with distance, the sky mirrored in the glass, offices lit at night. */
/** Distance into downtown Bellevue (an eroded ellipse, metres), shared with the ground shader and the tree scatter. */
const bellevueR = (x, z) => Math.hypot((x - 6150) / 1.2, (z - 1150) / 0.85) + 160 * (fbm3(x * 0.004 + 7, z * 0.004 + 7) - 0.5);
/** Inside the built-up core, on a block that has buildings (not one of the left-open park blocks). */
export function inBellevueCore(x, z) {
  if (bellevueR(x, z) > 680) return false;
  const [wx, wz] = warp(x, z);
  return hash21(Math.floor(wx / 100) + 307, Math.floor((wz - ST_Z0) / 120) + 307) >= 0.12;
}
let BEL_PLAN = null;
/** Where downtown Bellevue's towers and mid-rises stand, and the open quadrants left between them that are flat
 *  enough to be surface car parks (shared with parked.js, which fills their bays). Computed once. */
export function bellevuePlan() {
  if (BEL_PLAN) return BEL_PLAN;
  const R = (() => { let s = 91; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; })();
  const cx = 6150, cz = 1150, items = [], placed = [];
  const GL = [[0.20, 0.33, 0.42], [0.16, 0.26, 0.30], [0.10, 0.12, 0.15], [0.28, 0.32, 0.36], [0.22, 0.30, 0.28], [0.62, 0.60, 0.56], [0.55, 0.53, 0.50]];
  for (let tries = 0; tries < 400 && placed.length < 34; tries++) {
    const a = R() * 6.283, r = Math.pow(R(), 0.7) * 420, x = cx + Math.cos(a) * r * 1.2, z = cz + Math.sin(a) * r * 0.85;
    const w = 24 + R() * 22, d = 22 + R() * 20;
    if (placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 12 && Math.abs(p.z - z) < (p.d + d) / 2 + 12)) continue;
    const G = groundMeshH, hs = [G(x - w / 2, z - d / 2), G(x + w / 2, z - d / 2), G(x - w / 2, z + d / 2), G(x + w / 2, z + d / 2)];
    if (Math.min(...hs) < 4 || nearBridge(x, z, d / 2 + 6)) continue;      // the I-90 approach runs through downtown
    const core = Math.exp(-((r / 260) ** 2)), h = 30 + (60 + 120 * R()) * core + 40 * R();
    const col = GL[Math.floor(R() * GL.length)], y = Math.min(...hs) - 2;
    placed.push({ x, z, w, d });
    items.push({ x, y, z, sx: w, sy: h + 2, sz: d, col });
    if (h > 70 && R() < 0.55) items.push({ x: x + (R() - 0.5) * w * 0.2, y: y + h + 2, z: z + (R() - 0.5) * d * 0.2, sx: w * 0.68, sy: 8 + R() * 18, sz: d * 0.68, col });
  }
  // the blocks between the towers: mid-rise offices, flats and podium retail on the painted street grid (blocks of
  // 100 x 120 m in warped space, as the ground shader lays them out), so driving or flying in finds a downtown
  // rather than towers standing in empty lawn; heights fall away from the core, and some blocks stay parks
  const LOW = [[0.20, 0.30, 0.36], [0.30, 0.33, 0.35], [0.62, 0.60, 0.56], [0.55, 0.50, 0.44], [0.66, 0.64, 0.60], [0.16, 0.22, 0.26], [0.48, 0.47, 0.45]];
  for (let bz = Math.floor((cz - 900 - ST_Z0) / 120); bz <= Math.ceil((cz + 900 - ST_Z0) / 120); bz++) {
    for (let bx = Math.floor((cx - 1000) / 100); bx <= Math.ceil((cx + 1000) / 100); bx++) {
      const bh = hash21(bx + 307, bz + 307); if (bh < 0.12) continue;
      for (let q = 0; q < 4; q++) {
        const qx = q & 1, qz = q >> 1, ih = hash21(bx * 4 + q + 11, bz * 4 + q + 29);
        if (ih < 0.15) continue;
        // target footprint in warped space: one quadrant of the block interior (roads 9.5 m from the centreline)
        const x0 = bx * 100 + 10.5 + qx * 40.5, z0 = ST_Z0 + bz * 120 + 10.5 + qz * 50.5;
        const tw = 34 + 5 * hash21(bx + q, bz + 3), td = 42 + 6 * hash21(bx + 5, bz + q);
        const tx = x0 + 39.5 / 2, tz = z0 + 49.5 / 2;
        let x = tx, z = tz;
        for (let it = 0; it < 8; it++) { const [wx, wz] = warp(x, z); x += tx - wx; z += tz - wz; }
        const [wx, wz] = warp(x, z); if (Math.abs(wx - tx) > 0.5 || Math.abs(wz - tz) > 0.5) continue;
        const rr = bellevueR(x, z);
        if (rr > 640) continue;
        const w = tw * (0.78 + 0.22 * ih), d = td * (0.78 + 0.22 * hash21(bz + q, bx));
        if (placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 4 && Math.abs(p.z - z) < (p.d + d) / 2 + 4)) continue;
        const G = groundMeshH, hs = [G(x - w / 2, z - d / 2), G(x + w / 2, z - d / 2), G(x - w / 2, z + d / 2), G(x + w / 2, z + d / 2)];
        if (Math.min(...hs) < 4 || Math.max(...hs) - Math.min(...hs) > 9 || nearBridge(x, z, d / 2 + 6)) continue;
        const core = sstep(640, 120, rr), y = Math.min(...hs) - 1.5;
        const h = 11 + 9 * ih + (14 + 34 * hash21(bx + q * 7, bz + 13)) * core;
        const col = LOW[Math.floor(hash21(bx + 71, bz + q + 71) * LOW.length)];
        placed.push({ x, z, w, d });
        items.push({ x, y, z, sx: w, sy: h + 1.5, sz: d, col });
        // a setback storey or roof plant on most of them
        if (ih > 0.4) items.push({ x: x + (ih - 0.7) * w * 0.3, y: y + h + 1.5, z, sx: w * (0.45 + 0.3 * ih), sy: 3 + 4 * ih, sz: d * 0.6, col: ih > 0.75 ? col : [0.34, 0.34, 0.35] });
      }
    }
  }
  // a quadrant left without a building is not left as bare paving: where it is flat, clear of the towers and of the
  // I-90 approach, it is a surface car park (35.6 x 46 m: four rows of 2.7 m bays off two 7 m aisles)
  const lots = [];
  for (let bz = Math.floor((cz - 900 - ST_Z0) / 120); bz <= Math.ceil((cz + 900 - ST_Z0) / 120); bz++) {
    for (let bx = Math.floor((cx - 1000) / 100); bx <= Math.ceil((cx + 1000) / 100); bx++) {
      if (hash21(bx + 307, bz + 307) < 0.12) continue;
      for (let q = 0; q < 4; q++) {
        const qx = q & 1, qz = q >> 1;
        const tx = bx * 100 + 10.5 + qx * 40.5 + 39.5 / 2, tz = ST_Z0 + bz * 120 + 10.5 + qz * 50.5 + 49.5 / 2;
        let x = tx, z = tz;
        for (let it = 0; it < 8; it++) { const [wx, wz] = warp(x, z); x += tx - wx; z += tz - wz; }
        const [wx, wz] = warp(x, z); if (Math.abs(wx - tx) > 0.5 || Math.abs(wz - tz) > 0.5) continue;
        if (bellevueR(x, z) > 620) continue;
        // the whole quadrant if it is free, else either half of it (two rows of bays off one aisle)
        const seed = hash21(bx * 4 + q + 3, bz * 4 + q + 5), G = groundMeshH;
        for (const [ox, w] of [[0, 35.6], [-8.9, 17.8], [8.9, 17.8]]) {
          const lx = x + ox, d = 46;
          if (placed.some((p) => Math.abs(p.x - lx) < (p.w + w) / 2 + 2 && Math.abs(p.z - z) < (p.d + d) / 2 + 2)) continue;
          const hs = [G(lx - w / 2, z - d / 2), G(lx + w / 2, z - d / 2), G(lx - w / 2, z + d / 2), G(lx + w / 2, z + d / 2), G(lx, z)];
          if (Math.min(...hs) < 4 || Math.max(...hs) - Math.min(...hs) > 7.5 || nearBridge(lx, z, d / 2 + 6)) continue;
          lots.push({ x: lx, z, w, d, seed });
          if (w > 20) break;
        }
      }
    }
  }
  BEL_PLAN = { items, placed, lots, R };
  return BEL_PLAN;
}
/** The surface car parks in Bellevue's open quadrants: a sheet of asphalt laid over the terrain (4 m cells, lifted a
 *  few centimetres and polygon-offset so it never fights the ground), its bays, kerbs and stains drawn in the shader
 *  from the lot's own metres (aLot). Layout across the lot: bay 5.4 | aisle 7 | bay 5.4 | bay 5.4 | aisle 7 | bay 5.4;
 *  along it, twelve 2.7 m bays between 6.8 m and 39.2 m, the ends left as circulation with the entrances. */
function createBellevueLots(lots) {
  const pos = [], lot = [], idx = [];
  for (const L of lots) {
    const nx = Math.round(L.w / 4), nz = 12, x0 = L.x - L.w / 2, z0 = L.z - L.d / 2, base = pos.length / 3;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const u = (i / nx) * L.w, v = (j / nz) * L.d;
      pos.push(x0 + u, groundMeshH(x0 + u, z0 + v) + 0.07, z0 + v); lot.push(u, v, L.seed * 97.0, L.w);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aLot', new THREE.Float32BufferAttribute(lot, 4));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), {
    vertPars: 'attribute vec4 aLot; varying vec4 vLot;', vert: 'vLot = aLot;', fragPars: 'varying vec4 vLot; float lotLine(float d, float w, float px){ return clamp((w - d) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px + 0.25); }',
    frag: /* glsl */ `
      vec2 q = vLot.xy; float sd = vLot.z, W = vLot.w;
      vec2 fw = fwidth(q) + 1e-4; float px = max(fw.x, fw.y);
      float near = 1.0 - smoothstep(0.05, 0.25, px);
      // asphalt: aggregate grain up close, a resurfaced half and tired patches, a polished track down each aisle
      float n1 = vnoise(q * 0.12 + sd), n2 = vnoise(q * 1.7 + sd * 3.0), g1 = vnoise(q * 23.0);
      vec3 col = vec3(0.080, 0.079, 0.077) * (0.82 + 0.3 * n1) * mix(1.0, 0.8 + 0.4 * g1, near) * (0.92 + 0.16 * n2);
      col *= mix(1.0, 0.86, step(0.5, hash21(vec2(floor(q.y / 23.0), sd))) * step(17.8, q.x));
      float aisleX = min(abs(q.x - 8.9), abs(q.x - 26.7));
      col *= 1.0 + 0.10 * smoothstep(2.6, 1.0, aisleX) * smoothstep(0.35, 0.6, vnoise(vec2(q.x * 1.5, q.y * 0.1) + sd));
      // the bays: which row, which bay, distance from its front (aisle) edge
      float row = q.x < 5.4 ? 0.0 : q.x < 12.4 ? -1.0 : q.x < 17.8 ? 1.0 : q.x < 23.2 ? 2.0 : q.x < 30.2 ? -1.0 : 3.0;
      float inBays = step(6.8, q.y) * step(q.y, 39.2) * step(0.0, row);
      float bk = floor((q.y - 6.8) / 2.7), bz = q.y - 6.8 - bk * 2.7;
      float front = row == 0.0 ? 5.4 - q.x : row == 1.0 ? q.x - 12.4 : row == 2.0 ? 23.2 - q.x : q.x - 30.2;
      // oil drips where each car's engine sits, darker in the busy bays
      float busy = hash21(vec2(bk, row) + sd * 1.7);
      float oil = smoothstep(0.75, 0.15, length(vec2(bz - 1.35, front - 1.25) / vec2(0.75, 0.9))) * inBays * step(0.25, busy);
      col *= 1.0 - 0.45 * oil * (0.6 + 0.4 * vnoise(q * 3.0));
      // white lines: bay separators, the row ends and the divider between back-to-back rows, worn in the tyre paths
      float sep = lotLine(abs(bz - 0.0), 0.06, fw.y) + lotLine(abs(q.y - 39.2), 0.06, fw.y);
      sep *= inBays + step(0.0, row) * step(abs(q.y - 39.2), 0.2);
      float div = lotLine(abs(q.x - 17.8), 0.06, fw.x) * step(6.8, q.y) * step(q.y, 39.2) * step(20.0, W);
      float paint = clamp(max(sep, div), 0.0, 1.0);
      paint *= 0.55 + 0.45 * smoothstep(0.3, 0.7, vnoise(q * 2.3 + sd * 5.0));
      paint *= 1.0 - 0.6 * smoothstep(0.75, 0.9, vnoise(q * 9.0)) * near;
      col = mix(col, vec3(0.58, 0.58, 0.55), paint * smoothstep(1.2, 0.3, px));
      // concrete kerb round the edge, open where the two aisles meet the street at each end
      float ed = min(min(q.x, W - q.x), min(q.y, 46.0 - q.y));
      float gate = step(aisleX, 3.5) * step(min(q.y, 46.0 - q.y), 1.0);
      float kerb = (1.0 - smoothstep(0.45, 0.45 + px, ed)) * (1.0 - gate);
      col = mix(col, vec3(0.30, 0.295, 0.28) * (0.85 + 0.3 * n2), kerb);
      diffuseColor.rgb = col;
      roughnessFactor = mix(0.88, 0.7, paint);`,
    key: 'bellevuelot1',
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true; m.frustumCulled = true; m.geometry.computeBoundingSphere();
  return m;
}
function createBellevue() {
  const { items, lots, R } = bellevuePlan();
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), {
    vertPars: `varying vec3 vTw; varying float vTh; varying vec2 vSz;`,
    vert: `vTw = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vTh = length(instanceMatrix[1].xyz); vSz = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));`,
    fragPars: `varying vec3 vTw; varying float vTh; varying vec2 vSz;`,
    frag: /* glsl */ `
      vec3 gn = normalize(vWNrm);
      float side = 1.0 - step(0.5, abs(gn.y));
      vec2 tg = normalize(vec2(-gn.z, gn.x) + 1e-5);
      float along = dot(vWPos.xz, tg), hy = vWPos.y - vTw.y, top = vTh - hy;
      float stoneT = smoothstep(0.4, 0.5, dot(diffuseColor.rgb, vec3(0.33)));          // pale towers are concrete with punched windows
      float twId = hash21(floor(vTw.xz * 0.1));
      float faceId = hash21(floor(gn.xz * 1.5 + 2.0) + twId * 17.0);
      float bayW = mix(1.6, 3.0, stoneT), fh = fract(hy / 3.9), fx = fract(along / bayW);
      float cellPx = fwidth(hy) / 3.9 + fwidth(along) / bayW, k = 1.0 - smoothstep(0.25, 0.7, cellPx);
      float frameN = max(step(mix(0.80, 0.62, stoneT), fh), step(mix(0.92, 0.7, stoneT), fx));
      float frame = mix(mix(0.16, 0.42, stoneT), frameN, k);
      // a coarser rhythm that still resolves kilometres away: a deep fin every fourth bay and a spandrel band every
      // fifth floor (plant / sky-lobby floors), so distant towers keep vertical grain instead of reading as flat boxes
      float k4 = 1.0 - smoothstep(0.3, 0.8, cellPx * 0.22);
      float fin = step(0.86, fract(along / (bayW * 4.0) + twId)) * step(0.5, faceId + 0.2 * stoneT);
      float plant = step(0.86, fract(hy / 19.5 + twId * 3.0)) * step(60.0, vTh);
      frame = max(frame, max(fin, plant) * k4 * 0.6);
      // crown: the top floors are a screened mechanical band; podium: a darker retail / lobby base
      float crown = step(top, mix(5.0, 9.0, twId)) * step(45.0, vTh);
      float podium = step(hy, 9.0) * step(1.0, hy);
      vec3 vd = normalize(vWPos - cameraPosition);
      vec3 Rf = reflect(vd, gn);
      // no pane is quite flat or quite in plane with its neighbours: tilt each one's reflection a little (punched
      // windows set by hand more than a curtain wall's units), so clouds break into a mosaic across the face instead
      // of sliding over the tower as one picture. Faded out once panes are sub-pixel, where it would only shimmer
      vec2 pcl = vec2(floor(along / bayW), floor(hy / 3.9));
      vec2 ptl = vec2(hash21(pcl + twId * 31.0), hash21(pcl + 17.0 + twId * 7.0)) - 0.5;
      Rf = normalize(Rf + (vec3(tg.x, 0.0, tg.y) * ptl.x + vec3(0.0, ptl.y, 0.0)) * mix(0.07, 0.2, stoneT) * k * side);
      float fres = 0.06 + 0.94 * pow(1.0 - max(dot(-vd, gn), 0.0), 4.0);
      // near-level reflections see the surrounding towers, hills and lake rather than open sky
      vec3 land = mix(vec3(0.05, 0.065, 0.055), vec3(0.11, 0.12, 0.13), twId) * (1.0 - 0.8 * uNight);
      vec3 skyR = skyColor(normalize(vec3(Rf.x, max(Rf.y, 0.0) + 0.03, Rf.z)), 0.0);
      vec3 refl = mix(land, skyR, smoothstep(0.03 + 0.07 * faceId, 0.22, Rf.y));
      float glint = pow(max(dot(Rf, uSunDir), 0.0), 90.0) * step(0.0, uSunDir.y) * (1.0 - uNight);
      vec3 frameC = mix(vec3(0.30, 0.31, 0.33), diffuseColor.rgb * 1.2, stoneT) * (0.8 + 0.4 * faceId);
      vec3 glassC = mix(diffuseColor.rgb, vec3(0.08, 0.10, 0.12), stoneT) * (0.24 + 0.16 * faceId);
      float wid = hash21(vec2(floor(along / bayW / 3.0), floor(hy / 3.9)) + twId * 91.0);
      // a lit office: warm or fluorescent-cool, each window its own brightness, brightest under the ceiling lights and
      // falling off toward the sill, some with blinds half down (never flat white slabs)
      float lit = step(0.62, wid) * uNight;
      float wB = 0.45 + 0.55 * hash21(vec2(floor(along / bayW), floor(hy / 3.9)) + 7.0);
      vec3 wC = mix(vec3(1.0, 0.80, 0.55), vec3(0.85, 0.92, 1.0), step(0.7, hash21(vec2(floor(along / bayW / 3.0), floor(hy / 7.8)) + 3.0)));
      float blind = step(0.75, hash21(vec2(floor(along / bayW), floor(hy / 3.9)) + 19.0));
      float wGrad = mix(0.55, 1.0, smoothstep(0.0, 0.75, fh)) * (1.0 - blind * step(0.45, fh) * 0.7);
      vec3 face = mix(glassC, frameC, frame);
      face = mix(face, vec3(0.16, 0.165, 0.17) * (0.7 + 0.5 * twId), crown);
      face = mix(face, vec3(0.06, 0.065, 0.07), podium * 0.8);
      // the roof: a pale membrane laid in 1.8 m sheets, streaked and stained where water ponds, shaded along the
      // parapet's foot (the parapets and plant themselves are geometry, below)
      vec2 rp = vWPos.xz - vTw.xz;
      float rn = vnoise(vWPos.xz * 0.12 + twId * 40.0), rst = fbm(vWPos.xz * 0.07 + twId * 13.0);
      vec3 roofC = mix(vec3(0.30, 0.30, 0.29), vec3(0.50, 0.49, 0.47), rn * 0.5 + 0.5 * step(0.5, twId));
      roofC *= 0.78 + 0.3 * smoothstep(0.35, 0.7, rst);
      float sm = fract(rp.x / 1.8 + 0.5), sw = fwidth(rp.x) / 1.8;
      roofC *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.05 + sw, min(sm, 1.0 - sm))) * (1.0 - smoothstep(0.15, 0.4, sw));
      float ed = min(vSz.x * 0.5 - abs(rp.x), vSz.y * 0.5 - abs(rp.y));
      roofC *= mix(0.55, 1.0, smoothstep(0.35, 2.2, ed));
      diffuseColor.rgb = mix(roofC, face, side);
      float glassK = (1.0 - frame) * (1.0 - crown) * side;
      totalEmissiveRadiance += (refl * mix(0.22, 0.8, fres) + glint * uLightCol * 3.0) * glassK * (1.0 - 0.75 * uNight);
      // far off, single windows are sub-pixel: light whole offices (a few floors by a few bays) or leave them dark,
      // so the tower reads as dark glass with patches of lit floors, never a uniformly glowing slab
      float office = hash21(vec2(floor(along / (bayW * 7.0)), floor(hy / 7.8)) + twId * 53.0);
      float farLit = smoothstep(0.45, 0.8, office) * 0.55 + 0.04;
      totalEmissiveRadiance += mix(wC * wB * wGrad * 0.42, vec3(1.0, 0.86, 0.62) * 0.75, 1.0 - k) * mix(lit, farLit * uNight, 1.0 - k) * glassK;
      totalEmissiveRadiance += vec3(1.0, 0.82, 0.55) * podium * side * uNight * 0.32 * (1.0 - frame) * step(0.5, fh + 0.3);       // shop and lobby glazing, not a glowing plinth
      totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * crown * side * uNight * step(0.6, twId) * 0.18 * step(0.5, fract(along / 6.0)) * step(60.0, vTh);
      roughnessFactor = mix(0.9, mix(0.25, 0.8, frame), side);
      gAmbOcc = 0.9; gEnvOcc = 0.4;`,
    key: 'bellevue5',
  });
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  items.forEach((it, i) => { im.setMatrixAt(i, m.compose(v.set(it.x, it.y, it.z), q, sv.set(it.sx, it.sy, it.sz))); im.setColorAt(i, c.setRGB(...it.col)); });
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
  im.userData.count = items.length;
  // on every roof: a parapet round the edge, and the plant that a real office roof carries: air handlers, condenser
  // fans, a lift overrun / stair penthouse on the towers. Seen from the air these turn flat slabs into roofs.
  const par = [], gear = [];
  const top = (it) => it.y + it.sy;
  items.forEach((it, i) => {
    const yT = top(it), pc = it.col.map((c) => c * 0.75 + 0.12), ph = 1.1, pt = 0.35;
    par.push({ x: it.x, y: yT, z: it.z - it.sz / 2 + pt / 2, sx: it.sx, sy: ph, sz: pt, col: pc }, { x: it.x, y: yT, z: it.z + it.sz / 2 - pt / 2, sx: it.sx, sy: ph, sz: pt, col: pc },
      { x: it.x - it.sx / 2 + pt / 2, y: yT, z: it.z, sx: pt, sy: ph, sz: it.sz - 2 * pt, col: pc }, { x: it.x + it.sx / 2 - pt / 2, y: yT, z: it.z, sx: pt, sy: ph, sz: it.sz - 2 * pt, col: pc });
    // the part of this roof that another block stands on
    const cover = items.filter((o, j) => j !== i && Math.abs(o.y - yT) < 0.6 && Math.abs(o.x - it.x) < it.sx / 2 && Math.abs(o.z - it.z) < it.sz / 2);
    const free = (x, z, w, d) => Math.abs(x - it.x) < it.sx / 2 - w / 2 - 1.2 && Math.abs(z - it.z) < it.sz / 2 - d / 2 - 1.2 &&
      !cover.some((o) => Math.abs(o.x - x) < (o.sx + w) / 2 + 1 && Math.abs(o.z - z) < (o.sz + d) / 2 + 1) &&
      !gear.some((g) => g.yT === yT && Math.abs(g.x - x) < (g.sx + w) / 2 + 1.2 && Math.abs(g.z - z) < (g.sz + d) / 2 + 1.2);
    const grey = () => { const g = 0.42 + R() * 0.2; return [g, g, g * 1.02]; };
    if (!cover.length && it.sy > 40 && R() < 0.8) {
      const w = 6 + R() * 5, d = 4 + R() * 3, x = it.x + (R() - 0.5) * (it.sx - w - 4), z = it.z + (R() - 0.5) * (it.sz - d - 4);
      if (free(x, z, w, d)) gear.push({ x, y: yT, z, sx: w, sy: 3.5 + R() * 1.5, sz: d, col: it.col.map((c) => c * 0.7 + 0.1), yT });
    }
    const n = Math.round(it.sx * it.sz / 160);
    for (let k = 0; k < n * 2 && k < 24; k++) {
      const big = R() < 0.4, w = big ? 3 + R() * 3.5 : 1.0 + R() * 0.8, d = big ? 1.8 + R() * 1.2 : w, hh = big ? 1.6 + R() * 1.0 : 0.9 + R() * 0.5;
      const rot = R() < 0.5, ww = rot ? d : w, dd = rot ? w : d;
      const x = it.x + (R() - 0.5) * (it.sx - ww - 3), z = it.z + (R() - 0.5) * (it.sz - dd - 3);
      if (free(x, z, ww, dd)) gear.push({ x, y: yT, z, sx: ww, sy: hh, sz: dd, col: grey(), yT });
    }
  });
  const instBox = (list, mat2) => {
    const mm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat2, list.length);
    list.forEach((it, i) => { mm.setMatrixAt(i, m.compose(v.set(it.x, it.y, it.z), q, sv.set(it.sx, it.sy, it.sz))); mm.setColorAt(i, c.setRGB(...it.col)); });
    mm.castShadow = false; mm.receiveShadow = false; mm.computeBoundingSphere();
    return mm;
  };
  const gearMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.2 }), {
    frag: /* glsl */ `
      // louvred sides on the plant, a darker grille on top
      vec3 gn = normalize(vWNrm);
      float sideG = 1.0 - step(0.5, abs(gn.y));
      float lv = vWPos.y * 6.0, lw = fwidth(lv);
      float louv = mix(0.5, smoothstep(0.35, 0.65, fract(lv)), 1.0 - smoothstep(0.3, 0.8, lw));
      diffuseColor.rgb *= mix(0.8, 0.72 + 0.4 * louv, sideG);
      gAmbOcc = 0.85; gEnvOcc = 0.4;`,
    key: 'bellevuegear',
  });
  const parMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const g = new THREE.Group(); g.add(im, instBox(par, parMat), instBox(gear, gearMat));
  if (lots.length) g.add(createBellevueLots(lots));
  g.userData.count = items.length; g.userData.gear = gear.length; g.userData.lots = lots.length;
  return g;
}

export { bellevueR };
export { drivePt as subDrivePt, warp as subWarp, hash21 as subHash21, fbm3 as subFbm3, sstep as subStep, inGrid as subInGrid };
