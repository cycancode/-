// A single-engine floatplane (the kind that works Elliott Bay and Lake Union every day):
// lofted airframe, radial engine, three-blade prop, twin floats, plus a compact flight model.
import * as THREE from 'three';
import { MB, curve, clamp, lerp, smoothstep, damp } from './util.js';
import { patch } from './atmosphere.js';
import { H, groundHeight, colliderAt } from './world.js';
import { makeGlows } from './props.js';

const WING_Y = 1.07, WING_LE = 1.28, CHORD = 1.62, SPAN = 7.3;
export const KEEL = 2.75;          // metres from the reference point down to the float keels

function airfoil(K = 9, t = 0.14, camber = 0.02) {
  const pts = [];
  for (let i = 0; i <= 2 * K; i++) {
    const up = i <= K, x = up ? 0.5 * (1 + Math.cos(Math.PI * i / K)) : 0.5 * (1 - Math.cos(Math.PI * (i - K) / K));
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = camber * 4 * x * (1 - x);
    pts.push([x, up ? yc + yt : yc - yt]);
  }
  pts.pop();
  return pts;       // closed loop, starts at the trailing edge, runs over the top to the leading edge and back underneath
}

function buildAirframe() {
  const mb = new MB({ aPart: 1 });
  const part = (p) => mb.set('aPart', p);
  // ---------------- fuselage ----------------
  const top = curve([[-5.95, 0.60], [-5.5, 0.62], [-4.6, 0.66], [-3.5, 0.74], [-2.2, 0.90], [-1.2, 0.99], [0.3, 1.02], [1.0, 1.01], [1.34, 0.985], [1.6, 0.80], [1.92, 0.61], [2.3, 0.63], [2.8, 0.63], [3.1, 0.60], [3.32, 0.52]]);
  const bot = curve([[-5.95, 0.26], [-5.5, 0.16], [-4.6, -0.02], [-3.5, -0.22], [-2.2, -0.50], [-1.2, -0.66], [0.3, -0.71], [1.0, -0.70], [1.92, -0.66], [2.3, -0.65], [2.8, -0.64], [3.1, -0.61], [3.32, -0.52]]);
  const hw = curve([[-5.95, 0.05], [-5.5, 0.12], [-4.6, 0.22], [-3.5, 0.36], [-2.2, 0.52], [-1.2, 0.62], [0.3, 0.665], [1.0, 0.66], [1.6, 0.645], [1.92, 0.635], [2.3, 0.645], [2.8, 0.645], [3.1, 0.615], [3.32, 0.53]]);
  const sq = curve([[-5.95, 2.1], [-3.5, 2.5], [-1.2, 3.6], [1.3, 3.8], [1.9, 2.6], [2.3, 2.05], [3.32, 2.0]]);
  const zs = [3.32, 3.27, 3.1, 2.8, 2.5, 2.31, 2.29, 2.1, 1.92, 1.76, 1.6, 1.45, 1.34, 1.15, 0.9, 0.5, 0.1, -0.4, -0.9, -1.4, -2.0, -2.7, -3.5, -4.2, -4.9, -5.5, -5.95];
  const M = 40, rings = [];
  for (const z of zs) {
    const t = top(z), b = bot(z), w = hw(z) * (z > 2.3 ? 1.0 : z > 2.28 ? 0.965 : 1), n = sq(z), cy = (t + b) / 2, hh = (t - b) / 2, r = [];
    for (let k = 0; k < M; k++) {
      const a = k / M * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      r.push([w * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), cy + hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / n), z]);
    }
    rings.push(r);
  }
  part(0); mb.loft(rings, { capEnd: true });
  // cowl lip, engine bay, cylinders
  const circ = (r, z, y = 0) => { const o = []; for (let k = 0; k < M; k++) { const a = k / M * Math.PI * 2; o.push([Math.cos(a) * r, y + Math.sin(a) * r, z]); } return o; };
  part(4); mb.loft([circ(0.53, 3.32), circ(0.50, 3.36), circ(0.455, 3.355), circ(0.43, 3.30)]);
  part(5); mb.loft([circ(0.43, 3.30), circ(0.43, 3.02), circ(0.02, 3.02)], { out: [0, 0, 1] });
  part(6);
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    mb.tube([c * 0.14, s * 0.14, 3.10], [c * 0.40, s * 0.40, 3.10], 0.075, 8);
    mb.tube([c * 0.16, s * 0.16, 3.19], [c * 0.38, s * 0.38, 3.13], 0.012, 4);
  }
  mb.tube([0, 0, 3.0], [0, 0, 3.22], 0.16, 14);
  // ---------------- wing ----------------
  const af = airfoil(10, 0.15, 0.025);
  const wingRing = (x, chord, le, thick, dy) => af.map(([cx, cy]) => [x, WING_Y + Math.abs(x) * 0.022 + dy + cy * chord * thick, le - cx * chord]);
  const wx = [-7.32, -7.27, -7.15, -6.9, -6.2, -5, -3.9, -2.6, -1.3, -0.5, 0, 0.5, 1.3, 2.6, 3.9, 5, 6.2, 6.9, 7.15, 7.27, 7.32];
  const wr = wx.map((x) => {
    const e = clamp((Math.abs(x) - 6.9) / 0.42, 0, 1), k = Math.sqrt(1 - e * e * 0.86);
    return wingRing(x, CHORD * (0.45 + 0.55 * k), WING_LE - (1 - k) * 0.42, 0.55 + 0.45 * k, (1 - k) * 0.02);
  });
  part(1); mb.loft(wr, { capStart: true, capEnd: true });
  // ---------------- tail ----------------
  const afT = airfoil(8, 0.09, 0);
  const sx = [-2.42, -2.36, -2.2, -1.5, -0.7, 0, 0.7, 1.5, 2.2, 2.36, 2.42];
  part(2);
  mb.loft(sx.map((x) => { const e = clamp((Math.abs(x) - 2.2) / 0.22, 0, 1), k = Math.sqrt(1 - e * e * 0.8), ch = lerp(1.28, 0.86, Math.abs(x) / 2.42) * (0.5 + 0.5 * k);
    return afT.map(([cx, cy]) => [x, 0.66 + cy * ch, -4.72 - Math.abs(x) * 0.10 - (1 - k) * 0.3 - cx * ch]); }), { capStart: true, capEnd: true });
  const fy = [0.50, 0.9, 1.4, 1.9, 2.25, 2.42, 2.50];
  mb.loft(fy.map((y) => { const u = (y - 0.5) / 2.0, e = clamp((y - 2.25) / 0.25, 0, 1), k = Math.sqrt(1 - e * e * 0.82), ch = lerp(1.78, 0.98, u) * (0.45 + 0.55 * k);
    return afT.map(([cx, cy]) => [cy * ch * 1.1, y, -4.30 - u * 0.78 - (1 - k) * 0.35 - cx * ch]); }), { capEnd: true });
  // dorsal fillet
  mb.loft([[-2.6, 0.80], [-3.3, 0.95], [-4.0, 1.25], [-4.5, 1.6]].map(([z, y]) => [[-0.045, top(z) - 0.03, z], [0, y, z], [0.045, top(z) - 0.03, z]]), { closed: false, out: [1, 0, 0] });
  // ---------------- floats ----------------
  const FS = [[3.56, 0.02, -2.20, -2.16], [3.42, 0.12, -2.33, -2.08], [3.15, 0.24, -2.50, -2.04], [2.7, 0.335, -2.63, -2.025], [2.0, 0.40, -2.72, -2.02], [0.8, 0.415, -2.75, -2.02],
    [-0.34, 0.41, -2.75, -2.02], [-0.36, 0.41, -2.665, -2.02], [-1.3, 0.385, -2.59, -2.02], [-2.3, 0.33, -2.46, -2.025], [-3.1, 0.24, -2.32, -2.035], [-3.6, 0.14, -2.22, -2.05], [-3.78, 0.04, -2.16, -2.07]];
  part(3);
  for (const fx of [-1.42, 1.42]) {
    mb.loft(FS.map(([z, w, k, d]) => {
      const ch = k + (d - k) * 0.40;
      return [[0, k], [w * 0.55, k + (ch - k) * 0.62], [w, ch], [w * 1.0, ch + (d - ch) * 0.55], [w * 0.93, d - 0.035], [w * 0.6, d + 0.005], [0, d + 0.022],
        [-w * 0.6, d + 0.005], [-w * 0.93, d - 0.035], [-w, ch + (d - ch) * 0.55], [-w, ch], [-w * 0.55, k + (ch - k) * 0.62]].map(([x, y]) => [fx + x, y, z]);
    }), { capStart: true, capEnd: true });
  }
  return mb.build();
}

function buildBits() {
  const mb = new MB({ color: 3, aEm: 1 });
  const col = (r, g, b, em = 0) => mb.set('color', r, g, b).set('aEm', em);
  const strut = (a, b, r = 0.042) => mb.tube(a, b, r, 8);
  // wing struts (V) and jury struts
  col(0.84, 0.84, 0.81);
  for (const s of [-1, 1]) {
    const wy = WING_Y + 3.3 * 0.022 - 0.09;
    strut([s * 0.63, -0.42, 0.98], [s * 3.3, wy, 0.80], 0.05); strut([s * 0.63, -0.42, 0.05], [s * 3.3, wy, -0.02], 0.05);
    strut([s * 2.05, 0.32, 0.86], [s * 2.05, wy + 0.02, 0.6], 0.02); strut([s * 2.05, 0.32, 0.02], [s * 2.05, wy + 0.02, 0.1], 0.02);
  }
  // float gear: N-struts, spreaders, bracing wires, steps
  col(0.60, 0.61, 0.63, 4);
  for (const s of [-1, 1]) {
    strut([s * 1.42, -2.03, 1.58], [s * 0.60, -0.52, 1.78], 0.048); strut([s * 1.42, -2.03, -0.78], [s * 0.60, -0.52, -0.55], 0.048);
    strut([s * 1.42, -2.03, 1.58], [s * 0.60, -0.52, -0.55], 0.03);
    mb.box(s * 1.05, -1.52, 1.66, 0.34, 0.03, 0.16); mb.box(s * 0.86, -1.08, 1.71, 0.30, 0.03, 0.16);     // boarding steps
    for (const z of [2.9, -2.9]) { mb.box(s * 1.42, -1.99, z, 0.05, 0.05, 0.16); }
    mb.box(s * 1.42, -2.35, -3.84, 0.025, 0.42, 0.26);                                                // water rudder
  }
  for (const z of [1.58, -0.78]) strut([-1.42, -2.09, z], [1.42, -2.09, z], 0.04);
  strut([-1.42, -2.06, 1.58], [1.42, -2.06, -0.78], 0.008); strut([1.42, -2.06, 1.58], [-1.42, -2.06, -0.78], 0.008);
  // exhaust, pitot, antennas, door handles, wing tie-downs
  col(0.18, 0.15, 0.13, 4); mb.tube([0.42, -0.60, 2.2], [0.50, -0.72, 1.55], 0.045, 10); mb.tube([0.50, -0.72, 1.55], [0.52, -0.76, 1.2], 0.045, 10);
  col(0.7, 0.7, 0.72, 4); mb.tube([4.6, WING_Y + 0.02, WING_LE - 0.2], [4.6, WING_Y - 0.14, WING_LE - 0.1], 0.012, 5); mb.tube([4.6, WING_Y - 0.14, WING_LE - 0.1], [4.6, WING_Y - 0.14, WING_LE + 0.22], 0.012, 5);
  col(0.9, 0.9, 0.9); mb.tube([0, 1.02, -0.6], [0, 1.42, -0.85], 0.012, 5); mb.box(0, 1.10, 0.35, 0.02, 0.16, 0.22);
  col(0.6, 0.6, 0.62, 4); for (const s of [-1, 1]) mb.box(s * 0.672, 0.02, 0.44, 0.02, 0.03, 0.11);
  // tail wheel-less: mooring ring + ventral fin
  col(0.84, 0.84, 0.81); mb.box(0, 0.02, -5.2, 0.03, 0.34, 0.9);
  return mb.build();
}

function buildProp() {
  const mb = new MB({ color: 3, aEm: 1 });
  mb.set('aEm', 4).set('color', 0.72, 0.73, 0.75);
  mb.matrix(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  mb.lathe([[0.16, 0.0], [0.17, 0.06], [0.15, 0.2], [0.10, 0.34], [0.045, 0.44], [0.0, 0.47]], 20);
  mb.matrix(null);
  for (let b = 0; b < 3; b++) {
    const rot = new THREE.Matrix4().makeRotationZ(b / 3 * Math.PI * 2);
    const rings = [];
    for (let i = 0; i <= 12; i++) {
      const u = i / 12, r = lerp(0.12, 1.31, u);
      const chord = lerp(0.085, 0.2, smoothstep(0, 0.4, u)) * (1 - 0.55 * smoothstep(0.75, 1, u)), th = lerp(0.05, 0.012, u), beta = lerp(1.15, 0.36, Math.pow(u, 0.7));
      const ring = [];
      for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2, px = Math.cos(a) * chord * 0.5, pz = Math.sin(a) * th * 0.5;
        ring.push(new THREE.Vector3(px * Math.cos(beta) - pz * Math.sin(beta), r, px * Math.sin(beta) + pz * Math.cos(beta) + 0.14).applyMatrix4(rot).toArray()); }
      rings.push(ring);
    }
    mb.set('aEm', 0).set('color', 0.025, 0.025, 0.028);
    mb.loft(rings.slice(0, 11), {});
    mb.set('color', 0.85, 0.62, 0.05);
    mb.loft(rings.slice(10), { capEnd: true });
  }
  return mb.build();
}

const AIRFRAME_FRAG = /* glsl */ `
{
  vec3 L = vLocal; float part = floor(vPart + 0.5); float ax = abs(L.x);
  float el = fwidth(L.z) + fwidth(L.y) + fwidth(L.x) + 8e-4;
  vec3 white = vec3(0.80, 0.80, 0.77), teal = vec3(0.012, 0.115, 0.125), gold = vec3(0.70, 0.44, 0.07);
  vec3 col = white; float rough = 0.30, metal = 0.0; vec3 emis = vec3(0.0); float glass = 0.0;
  // a panel seam is a few millimetres: once it is thinner than a pixel, keep its coverage (fainter), not its darkness
  #define PLINE(d) ((1.0 - smoothstep(0.004, 0.004 + el, abs(d))) * clamp(0.010 / el, 0.15, 1.0))
  if (part == 0.0) {
    float yl = -0.17 + smoothstep(-1.2, -5.6, L.z) * 0.62 - smoothstep(1.9, 3.3, L.z) * 0.10;
    col = mix(teal, white, smoothstep(yl - el, yl + el, L.y));
    col = mix(col, gold, (1.0 - smoothstep(0.03, 0.03 + el, abs(L.y - (yl + 0.065)))));
    col = mix(col, teal, smoothstep(2.30, 2.30 + el, L.z) * (1.0 - smoothstep(yl + 0.16, yl + 0.16 + el, L.y)));
    // skin panels + rivet rows
    float pl = PLINE(fract(L.z / 0.64 + 0.5) * 0.64 - 0.32) * step(L.z, 2.25) + PLINE(L.z - 2.30) + PLINE(L.z - 2.86) + PLINE(L.y - 0.10) * step(L.z, 1.3) * step(-4.5, L.z);
    float rivet = step(0.72, fract(L.y * 28.0)) * (1.0 - smoothstep(0.012, 0.016, abs(fract(L.z / 0.64 + 0.56) * 0.64 - 0.32))) * step(L.z, 2.2);
    col *= 1.0 - 0.38 * pl - 0.12 * rivet;
    // cabin glazing: three windows a side, rounded
    #define WIN(zc, hw2) (max(abs(L.z - (zc)) - ((hw2) - 0.07), abs(L.y - 0.44) - 0.165))
    float d = min(min(WIN(0.78, 0.36), WIN(-0.02, 0.33)), WIN(-0.78, 0.30));
    d = length(max(vec2(d, 0.0), 0.0)) + min(d, 0.0) - 0.07;
    float sideMask = step(0.36, ax);
    glass = (1.0 - smoothstep(0.0, el, d)) * sideMask;
    float frame = (1.0 - smoothstep(0.022, 0.022 + el, abs(d - 0.011))) * sideMask;
    // windscreen: the sloped panel ahead of the wing, split by a centre post
    float wy = mix(0.985, 0.60, clamp((L.z - 1.34) / 0.58, 0.0, 1.0));
    float ws = smoothstep(1.37, 1.37 + el, L.z) * (1.0 - smoothstep(1.90 - el, 1.90, L.z)) * smoothstep(wy - 0.50, wy - 0.50 + el, L.y) * step(0.0, wy - L.y + 0.06);
    ws *= smoothstep(0.022, 0.022 + el, ax);
    float wsSide = smoothstep(1.16, 1.16 + el, L.z) * (1.0 - smoothstep(1.33, 1.33 + el, L.z)) * smoothstep(0.30, 0.30 + el, L.y) * (1.0 - smoothstep(0.86, 0.86 + el, L.y)) * sideMask;
    glass = max(glass, max(ws, wsSide));
    // door outline + handle
    float door = max(PLINE(L.z - 0.36), PLINE(L.z - 1.20)) * step(-0.52, L.y) * step(L.y, 0.70) * sideMask + PLINE(L.y + 0.52) * step(0.36, L.z) * step(L.z, 1.20) * sideMask;
    col *= 1.0 - 0.6 * door;
    col = mix(col, vec3(0.02), frame);
    // polished cowl nose ring
    float ring = smoothstep(3.20, 3.20 + el, L.z);
    col = mix(col, vec3(0.75), ring); metal = mix(metal, 1.0, ring); rough = mix(rough, 0.18, ring);
  } else if (part == 1.0) {
    float cf = (${WING_LE.toFixed(2)} - L.z) / ${CHORD.toFixed(2)};
    float tip = smoothstep(6.55, 6.55 + el, ax);
    col = mix(white, teal, tip);
    col = mix(col, gold, (1.0 - smoothstep(0.035, 0.035 + el, abs(ax - 6.47))));
    float boot = 1.0 - smoothstep(0.045, 0.05, cf);
    col = mix(col, vec3(0.02), boot * (1.0 - tip)); rough = mix(rough, 0.6, boot);
    float ribs = PLINE(fract(L.x / 0.56 + 0.5) * 0.56 - 0.28) * step(0.06, cf);
    float hinge = PLINE(cf * ${CHORD.toFixed(2)} - 1.20) * step(0.95, ax) * step(ax, 6.95);
    float cuts = (PLINE(ax - 3.95) + PLINE(ax - 0.95) + PLINE(ax - 6.95)) * step(0.74, cf);
    col *= 1.0 - 0.28 * ribs - 0.65 * max(hinge, cuts);
    float rv = step(0.7, fract(cf * 30.0)) * (1.0 - smoothstep(0.012, 0.016, abs(fract(L.x / 0.56 + 0.54) * 0.56 - 0.28)));
    col *= 1.0 - 0.10 * rv;
    // landing light in the port leading edge
    float ll = (1.0 - smoothstep(0.10, 0.11, length(vec2(L.x - 4.2, (L.y - ${WING_Y.toFixed(2)} - 0.09) * 1.6)))) * (1.0 - smoothstep(0.03, 0.06, cf));
    col = mix(col, vec3(0.6), ll); emis += vec3(1.0, 0.95, 0.85) * ll * (0.3 + uNight * 6.0); rough = mix(rough, 0.05, ll);
  } else if (part == 2.0) {
    float fin = step(0.15, 1.0 - abs(normalize(vWNrmL).y));        // vertical surfaces
    bool isFin = ax < 0.14 && L.y > 0.82;
    col = isFin ? teal : white;
    if (isFin) { float st = (1.0 - smoothstep(0.05, 0.05 + el, abs(L.y - 1.55 - (L.z + 5.2) * 0.25))); col = mix(col, gold, st); col = mix(col, white, (1.0 - smoothstep(0.035, 0.035 + el, abs(L.y - 1.72 - (L.z + 5.2) * 0.25)))); }
    float hinge = isFin ? PLINE(L.z + 5.42 + (L.y - 0.5) * 0.30) : PLINE(L.z + 5.52 + ax * 0.06) * step(ax, 2.3);
    col *= 1.0 - 0.6 * hinge;
    float ribs = isFin ? PLINE(fract(L.y / 0.45) * 0.45 - 0.22) : PLINE(fract(L.x / 0.45 + 0.5) * 0.45 - 0.22);
    col *= 1.0 - 0.22 * ribs; (void(fin));
  } else if (part == 3.0) {
    // weathered aluminium floats, satin not mirror (a polished float just showed the bay back at us and vanished
    // into it), with the deck painted in the livery's dark green so they read against the water
    col = vec3(0.58, 0.59, 0.60); metal = 0.55; rough = 0.52;
    float deckP = smoothstep(-2.16, -2.12, L.y);
    col = mix(col, vec3(0.03, 0.17, 0.16), deckP); metal = mix(metal, 0.0, deckP); rough = mix(rough, 0.45, deckP);
    float frames = PLINE(fract(L.z / 0.62) * 0.62 - 0.31);
    float chine = PLINE(L.y + 2.44) * step(-3.0, L.z) * step(L.z, 2.4);
    col *= 1.0 - 0.38 * frames - 0.3 * chine;
    col *= 1.0 - 0.10 * step(0.7, fract(L.y * 26.0)) * (1.0 - smoothstep(0.012, 0.016, abs(fract(L.z / 0.62 + 0.06) * 0.62 - 0.31)));
    float walk = (1.0 - smoothstep(0.17, 0.18, abs(ax - 1.42))) * step(-2.045, L.y) * step(-1.6, L.z) * step(L.z, 2.6);
    col = mix(col, vec3(0.03), walk); rough = mix(rough, 0.85, walk); metal = mix(metal, 0.0, walk);
    float wl = 1.0 - smoothstep(-2.56, -2.54, L.y);
    col = mix(col, col * vec3(0.55, 0.6, 0.62), wl);                // waterline staining
    col = mix(col, vec3(0.6, 0.08, 0.05), step(3.2, L.z) * step(-2.3, L.y) * 0.0);
  } else if (part == 4.0) { col = vec3(0.78); metal = 1.0; rough = 0.16; }
  else if (part == 5.0) { col = vec3(0.012); rough = 0.8; }
  else { col = vec3(0.22, 0.22, 0.23); metal = 0.8; rough = 0.45; }
  // glass: dark, mirror-smooth, lit cabin after dark
  col = mix(col, vec3(0.02, 0.026, 0.03), glass); rough = mix(rough, 0.035, glass); metal = mix(metal, 0.0, glass);
  emis += vec3(1.0, 0.75, 0.45) * glass * uNight * 0.12;
  // weathering: exhaust soot down the starboard side, grime in the lee of the wing root
  float soot = smoothstep(0.5, 0.0, abs(L.y + 0.62)) * smoothstep(2.2, 1.0, L.z) * smoothstep(-2.5, 0.8, L.z) * step(0.3, L.x) * step(part, 0.5);
  col = mix(col, vec3(0.03), soot * 0.5 * (0.5 + 0.5 * vnoise(L.zy * 6.0)));
  col *= 0.93 + 0.12 * vnoise(L.zy * 2.2 + L.x);
  gCC = 1.0 - smoothstep(2.5, 3.5, part) * (1.0 - step(3.5, part)) * 0.0 - step(4.5, part);
  diffuseColor.rgb = col; roughnessFactor = rough; metalnessFactor = metal; totalEmissiveRadiance += emis;
  gEnvOcc = 0.95;
}
`;

export function createAircraftModel() {
  const group = new THREE.Group();
  const skin = patch(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.08 }), {
    vertPars: `attribute float aPart; flat varying float vPart; varying vec3 vLocal; varying vec3 vWNrmL;`,
    vertBegin: `vPart = aPart; vLocal = position; vWNrmL = normal;`,
    fragPars: `flat varying float vPart; varying vec3 vLocal; varying vec3 vWNrmL; float gCC = 1.0;`,
    frag: AIRFRAME_FRAG.replace('(void(fin));', ''),
    mat: `#ifdef USE_CLEARCOAT\n material.clearcoat *= gCC;\n#endif`, key: 'airframe',
  });
  const bitsMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0 }), {
    vertPars: `attribute float aEm; flat varying float vEm;`, vert: `vEm = aEm;`, fragPars: `flat varying float vEm;`,
    frag: `if (vEm > 3.5) { metalnessFactor = 0.9; roughnessFactor = 0.3; }`, key: 'planebits',
  });
  const frame = new THREE.Mesh(buildAirframe(), skin), bits = new THREE.Mesh(buildBits(), bitsMat);
  frame.castShadow = bits.castShadow = true; frame.receiveShadow = true;
  const prop = new THREE.Mesh(buildProp(), bitsMat); prop.position.z = 3.30; prop.castShadow = true;
  // spinning-disc blur
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 64);
  gr.addColorStop(0, 'rgba(40,40,44,0)'); gr.addColorStop(0.12, 'rgba(30,30,34,0.5)'); gr.addColorStop(0.55, 'rgba(26,26,30,0.26)'); gr.addColorStop(0.88, 'rgba(60,50,20,0.20)'); gr.addColorStop(0.93, 'rgba(210,160,30,0.24)'); gr.addColorStop(1, 'rgba(210,160,30,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const discMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.33, 48), discMat); disc.position.z = 3.50; disc.renderOrder = 4;
  const lights = makeGlows([
    { p: [SPAN, WING_Y + SPAN * 0.022, WING_LE - 0.6], c: [5, 0.3, 0.2], s: 0.22, always: 1 }, { p: [-SPAN, WING_Y + SPAN * 0.022, WING_LE - 0.6], c: [0.2, 5, 0.9], s: 0.22, always: 1 },
    { p: [0, 0.75, -6.0], c: [4, 4, 3.6], s: 0.2, always: 1 }, { p: [0, 2.56, -5.4], c: [9, 0.5, 0.4], s: 0.4, blink: 1 },
    { p: [4.2, WING_Y + 0.09, WING_LE + 0.02], c: [8, 7.6, 6.6], s: 0.6 },
  ]);
  group.add(frame, bits, prop, disc, lights);
  return { group, prop, disc, discMat };
}

// ---------------------------------------------------------------------------------------
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _l = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const KL = 0.0074, KD0 = 0.00045, KDI = 0.0008;

export class Aircraft {
  constructor(scene) {
    const m = createAircraftModel();
    this.model = m; this.root = m.group; scene.add(this.root);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.quat = new THREE.Quaternion(); this.w = new THREE.Vector3();
    this.throttle = 0; this.rpm = 0; this.propAngle = 0; this.onWater = false; this.crashed = 0; this.auto = false; this.stall = 0; this.alpha = 0;
    this.input = { pitch: 0, roll: 0, yaw: 0, thr: 0 };
    this.speed = 0; this.vs = 0; this.heading = 0; this.impact = 0; this.spray = 0;
    this.root.visible = false;
  }
  /** kind: 'water' (moored in Elliott Bay), 'air', or explicit state */
  spawn(kind = 'water', o = {}) {
    this.root.visible = true; this.crashed = 0; this.auto = false; this.w.set(0, 0, 0); this.impact = 0;
    if (kind === 'water') { this.pos.set(-330, KEEL - 0.2, -520); this.quat.setFromEuler(_e.set(0, 0.06, 0)); this.vel.set(0, 0, 0); this.throttle = 0; }
    else {
      this.pos.set(o.x ?? -700, o.y ?? 420, o.z ?? -900);
      const h = o.heading ?? 0.75; this.quat.setFromEuler(_e.set(0, h, 0)); const s = o.speed ?? 58;
      this.vel.set(Math.sin(h) * s, 0, Math.cos(h) * s); this.throttle = o.throttle ?? 0.75;
    }
    this.sync();
  }
  sync() { this.root.position.copy(this.pos); this.root.quaternion.copy(this.quat); }

  update(dt, sound) {
    if (!this.root.visible) return;
    const inp = this.input, q = this.quat;
    if (this.auto) {
      // hands-off: hold a lazy left-hand orbit at constant height
      _e.setFromQuaternion(q, 'YXZ');
      inp.roll = clamp((-0.30 - _e.z) * 1.2, -0.5, 0.5); inp.pitch = clamp(-this.vs * 0.03, -0.3, 0.3); inp.yaw = 0; inp.thr = (0.68 - this.throttle) * 2;
    }
    this.throttle = clamp(this.throttle + inp.thr * 0.5 * dt, 0, 1);
    _f.set(0, 0, 1).applyQuaternion(q); _u.set(0, 1, 0).applyQuaternion(q); _l.set(1, 0, 0).applyQuaternion(q);
    const v = this.vel;
    const vF = v.dot(_f), vU = v.dot(_u), vL = v.dot(_l), sp = v.length();
    const alpha = Math.atan2(-vU, Math.max(vF, 2)), beta = Math.atan2(vL, Math.max(vF, 2));
    this.alpha = alpha;
    const qd = vF > 0 ? vF * vF : 0;
    let CL = 0.32 + 5.2 * alpha;
    const st = smoothstep(0.26, 0.42, alpha);
    CL = lerp(CL, 0.75, st); CL = Math.max(CL, -0.9);
    this.stall = st;
    const lift = KL * CL * qd, drag = (KD0 + KDI * CL * CL + 0.004 * st) * sp;
    const thrust = this.throttle * 7.4 * Math.max(0, 1 - Math.max(vF, 0) / 112);
    _v.copy(_u).multiplyScalar(lift).addScaledVector(_f, thrust).addScaledVector(v, -drag);
    _v.y -= 9.81;
    _v.addScaledVector(_l, -vL * 2.6);                       // the keel area of fuselage and fin resists sideslip

    // ---- water ----
    const keelY = this.pos.y - KEEL, overWater = H(this.pos.x, this.pos.z) < -1.5;
    const wasOn = this.onWater; this.onWater = false; this.spray = 0;
    if (overWater && keelY < 0.12) {
      const depth = clamp(0.12 - keelY, 0, 1.2);
      if (!wasOn && (v.y < -9.5 || Math.abs(_l.y) > 0.45 || _f.y < -0.26)) { this.crash('落水太猛'); return; }
      this.onWater = true;
      _v.y += depth * 46 - v.y * 7.5;
      const hs = Math.hypot(v.x, v.z), plane = smoothstep(9, 24, hs);
      const wd = (lerp(0.20, 0.02, plane) + 0.0004 * hs) * clamp(depth / 0.2, 0.12, 1) + (this.throttle < 0.05 ? 0.22 : 0);
      _v.x -= v.x * wd; _v.z -= v.z * wd;
      this.spray = clamp(hs / 30, 0, 1);
      // the floats level the aircraft and let it weathercock with the rudder
      _e.setFromQuaternion(q, 'YXZ');
      const lvl = 1 - smoothstep(0.0, 0.3, depth) * 0 ;
      this.w.z += (-_e.z * 9 - this.w.z * 4) * dt * lvl;
      this.w.x += ((-_e.x - 0.02) * 5 - this.w.x * 3) * dt * (inp.pitch > 0.1 && hs > 20 ? 0.15 : 1);
    }
    // ground effect: the last few metres over water cushion the descent, so a sensible approach ends in a greaser
    if (overWater && keelY < 14 && keelY > 0 && v.y < -1.2) _v.y += (-v.y - 1.2) * 2.4 * (1 - keelY / 14);
    v.addScaledVector(_v, dt);
    this.pos.addScaledVector(v, dt);

    // ---- attitude ----
    const auth = clamp(vF / 42, 0.12 + this.throttle * 0.12, 1.35);
    // fixed trim (1 g at ~52 m/s): speed-stable like a real aeroplane, so power sets climb and the nose hunts for airspeed
    const trim = lerp(0.0327, clamp((9.81 / Math.max(KL * qd, 0.5) - 0.32) / 5.2, -0.03, 0.12), 0.6);
    _e.setFromQuaternion(q, 'YXZ');
    const upright = Math.max(0, Math.cos(_e.x)) ** 2, bankLoad = clamp(1 / Math.max(Math.cos(_e.z), 0.5) - 1, 0, 1);
    // in a bank the trim asks for the extra lift the turn needs, so a banked turn holds its height
    const trimB = lerp(trim, ((0.32 + 5.2 * trim) / Math.max(Math.cos(_e.z), 0.45) - 0.32) / 5.2, upright);
    let wx = -inp.pitch * 1.0 * auth + (alpha - trimB) * 2.2 * auth + st * 0.9; void bankLoad;
    let wz = inp.roll * 1.15 * auth;
    let wy = -inp.yaw * 0.65 * auth + beta * 2.2 * auth;
    if (inp.roll === 0 && !this.onWater) wz += -_e.z * 0.75 * auth * upright;   // wing-leveller
    wy += -Math.sin(_e.z) * 0.10 * auth * upright;                          // coordinated turns
    if (this.onWater) { wy = -inp.yaw * 0.8 * (0.25 + Math.min(1, sp / 12)); wz *= 0.25; }
    const k = 1 - Math.exp(-5.5 * dt);
    this.w.x += (wx - this.w.x) * k; this.w.y += (wy - this.w.y) * k; this.w.z += (wz - this.w.z) * k;
    _q.setFromEuler(_e.set(this.w.x * dt, this.w.y * dt, this.w.z * dt, 'XYZ'));
    q.multiply(_q).normalize();

    // ---- terrain and buildings ----
    const gh = groundHeight(this.pos.x, this.pos.z);
    if (gh > -1.2 && this.pos.y - KEEL < gh) { this.crash('撞山了'); return; }
    const c = colliderAt(this.pos.x, this.pos.z);
    if (c && this.pos.y - 1.6 < c.top) { this.crash('撞楼了'); return; }
    // soft edge of the world
    const r = Math.hypot(this.pos.x - 400, this.pos.z - 4000);
    if (r > 21000) { this.pos.x -= (this.pos.x - 400) / r * (r - 21000); this.pos.z -= (this.pos.z - 4000) / r * (r - 21000); }
    if (this.pos.y > 4600) { this.pos.y = 4600; if (v.y > 0) v.y = 0; }

    this.speed = sp; this.vs = v.y; this.heading = Math.atan2(_f.x, _f.z);
    this.rpm = damp(this.rpm, 0.32 + this.throttle * 0.68, 2.5, dt);
    this.propAngle += this.rpm * 95 * dt;
    this.model.prop.rotation.z = this.propAngle;
    this.model.discMat.opacity = smoothstep(0.2, 0.6, this.rpm) * 0.85;
    this.model.prop.visible = true;
    this.sync();
    void sound; void _w;
  }
  crash(why) { this.crashed = 1; this.why = why; this.impact = 1; this.vel.set(0, 0, 0); }
}

/** Chase / nose / wide cameras for flight. */
export class FlightCam {
  constructor(camera) { this.camera = camera; this.mode = 0; this.pos = new THREE.Vector3(); this.up = new THREE.Vector3(0, 1, 0); this.init = false; this.yawOff = 0; this.pitchOff = 0; this.idle = 9; }
  snap() { this.init = false; }
  orbit(dx, dy) { this.yawOff -= dx * 0.005; this.pitchOff = clamp(this.pitchOff + dy * 0.004, -1.2, 1.2); this.idle = 0; }
  update(dt, a) {
    const cam = this.camera;
    _f.set(0, 0, 1).applyQuaternion(a.quat); _u.set(0, 1, 0).applyQuaternion(a.quat);
    this.idle += dt;
    if (this.idle > 2.5) { this.yawOff = damp(this.yawOff, 0, 2, dt); this.pitchOff = damp(this.pitchOff, 0, 2, dt); }
    if (this.mode === 1) {
      _v.set(0, 1.18, 1.05).applyQuaternion(a.quat).add(a.pos); cam.position.copy(_v);
      cam.up.copy(_u); _v.copy(a.pos).addScaledVector(_f, 40).addScaledVector(_u, 0.8 - this.pitchOff * 20); cam.lookAt(_v);
      cam.fov = damp(cam.fov, 72, 4, dt);
    } else {
      const dist = this.mode === 2 ? 34 : 19, hgt = this.mode === 2 ? 7 : 4.6;
      // trail the velocity vector more than the nose, so the aircraft visibly pitches and banks in frame
      _w.copy(a.vel); if (_w.lengthSq() < 25) _w.copy(_f); _w.normalize().lerp(_f, 0.45).normalize();
      const yaw = Math.atan2(_w.x, _w.z) + this.yawOff, pit = Math.asin(clamp(_w.y, -1, 1)) * 0.75 - this.pitchOff;
      _v.set(-Math.sin(yaw) * Math.cos(pit), -Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)).multiplyScalar(dist).add(a.pos);
      _v.y += hgt;
      _v.y = Math.max(_v.y, Math.max(groundHeight(_v.x, _v.z), 0) + 1.2);
      if (!this.init) { this.pos.copy(_v); this.init = true; }
      const k = 1 - Math.exp(-7 * dt); this.pos.lerp(_v, k);
      // never fall behind at speed
      const d = this.pos.distanceTo(a.pos); if (d > dist * 1.6) this.pos.lerp(a.pos, 1 - dist * 1.6 / d);
      cam.position.copy(this.pos);
      this.up.lerp(_w.set(0, 1, 0).lerp(_u, 0.28), 1 - Math.exp(-4 * dt)).normalize();
      cam.up.copy(this.up);
      _v.copy(a.pos).addScaledVector(_f, 6).addScaledVector(_u, 0.6); cam.lookAt(_v);
      cam.fov = damp(cam.fov, 58 + clamp(a.speed / 90, 0, 1) * 10, 3, dt);
    }
    if (a.impact > 0.01 || a.spray > 0.3) { const s = a.impact * 0.6 + a.spray * 0.03; cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; }
    cam.updateProjectionMatrix();
  }
}
