// The skydiver: an articulated jumper (helmet, jumpsuit, rig, harness), a nine-cell ram-air
// canopy with suspension lines, and the freefall / canopy / landing simulation.
import * as THREE from 'three';
import { MB, clamp, lerp, smoothstep, damp } from './util.js';
import { patch } from './atmosphere.js';
import { H, groundHeight, colliderAt, dynamicAt } from './world.js';
import { createHeroJumper } from './hero.js';

const ORANGE = [0.80, 0.21, 0.03], BLACK = [0.022, 0.022, 0.026], TEAL = [0.02, 0.19, 0.20], WHITE = [0.78, 0.78, 0.75], GOLD = [0.78, 0.50, 0.06];
const LEN = { ua: 0.30, fa: 0.27, th: 0.44, sh: 0.44 };
const JOINT = { shL: [0.212, 0.515, 0], shR: [-0.212, 0.515, 0], hipL: [0.097, -0.03, 0], hipR: [-0.097, -0.03, 0] };

// limb directions in the body frame (X left, Y head, Z chest). Right side is mirrored in X.
const POSES = {
  box: { ua: [0.86, 0.22, -0.34], fa: [0.10, 0.92, -0.20], th: [0.26, -0.86, -0.28], sh: [0.06, -0.42, -0.90], head: -0.55 },
  track: { ua: [0.30, -0.93, -0.10], fa: [0.16, -0.96, 0.06], th: [0.11, -0.99, -0.02], sh: [0.08, -0.99, -0.04], head: -0.25 },
  arch: { ua: [0.92, 0.30, -0.42], fa: [0.30, 0.80, -0.42], th: [0.42, -0.72, -0.40], sh: [0.10, -0.20, -0.97], head: -0.7 },
  canopy: { ua: [0.34, 0.80, 0.30], fa: [0.02, 0.96, 0.16], th: [0.10, -0.93, 0.34], sh: [0.04, -0.98, -0.18], head: 0.12 },
  brake: { ua: [0.42, -0.25, 0.30], fa: [0.10, -0.80, 0.55], th: [0.10, -0.90, 0.42], sh: [0.04, -0.99, -0.05], head: 0.2 },
  stand: { ua: [0.20, -0.97, 0.03], fa: [0.10, -0.97, 0.20], th: [0.07, -1.0, 0.02], sh: [0.03, -1.0, -0.02], head: 0.0 },
};

function ringXZ(y, rx, rz, cx = 0, cz = 0, n = 16) { const r = []; for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2; r.push([cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz]); } return r; }

function limbGeo(len, radii, color, extras) {
  const mb = new MB({ color: 3, aEm: 1 }); mb.set('color', ...color).set('aEm', 0);
  const rings = radii.map(([u, rx, rz]) => ringXZ(-u * len, rx, rz, 0, 0, 14));
  mb.loft(rings, { capStart: true, capEnd: true });
  const sph = new THREE.SphereGeometry(1, 12, 9);
  mb.geo(sph, new THREE.Matrix4().makeScale(radii[0][1] * 1.02, radii[0][1] * 1.02, radii[0][2] * 1.02));
  if (extras) extras(mb, sph);
  return mb.build();
}

export function createSkydiver() {
  const uni = { uFlut: { value: 0 } };
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }), {
    uniforms: uni,
    vertPars: `attribute float aEm; flat varying float vEm; varying vec3 vLocal; uniform float uFlut;`,
    vertBegin: /* glsl */ `vLocal = position;
      float fl = uFlut * step(aEm, 0.5);
      transformed += normal * (sin(position.y * 55.0 + uTime * 46.0 + position.x * 31.0) * 0.006 + sin(position.y * 23.0 - uTime * 31.0) * 0.004) * fl;`,
    vert: `vEm = aEm;`,
    fragPars: `flat varying float vEm; varying vec3 vLocal;`,
    frag: /* glsl */ `
      float em = floor(vEm + 0.5);
      if (em == 3.0) { roughnessFactor = 0.05; metalnessFactor = 1.0; }                 // visor / lenses
      else if (em == 4.0) { roughnessFactor = 0.3; metalnessFactor = 1.0; }            // hardware
      else if (em == 2.0) { roughnessFactor = 0.32; }                                   // helmet shell
      else {
        // woven nylon: fine weave, soft wrinkles, stitched seams
        float weave = vnoise(vLocal.xy * 420.0) * vnoise(vLocal.zy * 420.0);
        diffuseColor.rgb *= 0.86 + 0.28 * weave;
        float wr = vnoise(vec2(vLocal.y * 38.0 + vLocal.x * 9.0, vLocal.z * 14.0));
        normal = normalize(normal + vec3(wr - 0.5, 0.0, vnoise(vLocal.yx * 30.0) - 0.5) * 0.35);
        diffuseColor.rgb *= 0.92 + 0.16 * wr;
      }`,
    key: 'jumper',
  });
  const root = new THREE.Group();          // pelvis; orientation = body attitude
  const sph = new THREE.SphereGeometry(1, 16, 12);
  // ---------------- torso, rig, harness ----------------
  const tb = new MB({ color: 3, aEm: 1 }); tb.set('color', ...ORANGE).set('aEm', 0);
  tb.loft([[-0.10, 0.13, 0.095], [-0.03, 0.172, 0.118], [0.08, 0.160, 0.112], [0.17, 0.150, 0.106], [0.30, 0.172, 0.118], [0.42, 0.190, 0.126], [0.50, 0.192, 0.112], [0.55, 0.150, 0.092], [0.585, 0.068, 0.064]]
    .map(([y, rx, rz]) => ringXZ(y, rx, rz, 0, y > 0.25 ? 0.008 : 0, 18)), { capStart: true, capEnd: true });
  tb.set('color', ...BLACK);
  for (const s of [-1, 1]) {                                       // side panels and shoulder caps
    tb.geo(sph, new THREE.Matrix4().makeScale(0.03, 0.26, 0.085).setPosition(s * 0.158, 0.22, 0.0));
    tb.geo(sph, new THREE.Matrix4().makeScale(0.064, 0.056, 0.064).setPosition(s * 0.205, 0.515, 0));
  }
  tb.loft([0.555, 0.60, 0.64].map((y) => ringXZ(y, 0.058, 0.056, 0, 0.004, 12)), {});      // neck sock
  // container: reserve tray over main tray
  tb.set('color', ...TEAL);
  const rr = (y, w, d, cz) => { const r = []; for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); r.push([w * Math.sign(c) * Math.pow(Math.abs(c), 0.5), y, cz + d * Math.sign(s) * Math.pow(Math.abs(s), 0.5)]); } return r; };
  tb.loft([[0.03, 0.11, 0.035], [0.07, 0.165, 0.062], [0.26, 0.172, 0.070], [0.30, 0.160, 0.058]].map(([y, w, d]) => rr(y, w, d, -0.165)), { capStart: true, capEnd: true });
  tb.loft([[0.30, 0.150, 0.050], [0.34, 0.160, 0.062], [0.50, 0.150, 0.058], [0.555, 0.10, 0.032]].map(([y, w, d]) => rr(y, w, d, -0.158)), { capStart: true, capEnd: true });
  tb.set('color', ...BLACK);
  tb.box(0, 0.30, -0.228, 0.20, 0.012, 0.012); tb.box(0, 0.165, -0.238, 0.012, 0.24, 0.008);       // flap edges, pin cover
  tb.box(0.09, 0.40, -0.222, 0.012, 0.16, 0.008); tb.box(-0.09, 0.40, -0.222, 0.012, 0.16, 0.008);
  // harness: main lift webs, chest strap, laterals, hip rings
  for (const s of [-1, 1]) {
    tb.matrix(new THREE.Matrix4().makeRotationX(-0.07).setPosition(s * 0.108, 0.27, 0.118)); tb.box(0, 0, 0, 0.045, 0.56, 0.012); tb.matrix(null);
    tb.matrix(new THREE.Matrix4().makeRotationX(-1.15).setPosition(s * 0.108, 0.555, 0.03)); tb.box(0, 0, 0, 0.045, 0.22, 0.012); tb.matrix(null);
    tb.matrix(new THREE.Matrix4().makeRotationY(s * 1.1).setPosition(s * 0.158, 0.06, 0.02)); tb.box(0, 0, 0, 0.012, 0.04, 0.26); tb.matrix(null);
  }
  tb.box(0, 0.405, 0.132, 0.26, 0.035, 0.012);
  tb.set('aEm', 4).set('color', 0.7, 0.7, 0.72);
  tb.box(0.0, 0.405, 0.142, 0.045, 0.045, 0.012);                                                     // chest buckle
  for (const s of [-1, 1]) { tb.matrix(new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * 0.165, 0.02, 0.05)); tb.lathe([[0.026, -0.004], [0.034, -0.004], [0.034, 0.004], [0.026, 0.004]], 12); tb.matrix(null); }
  tb.box(0.108, 0.47, 0.128, 0.03, 0.06, 0.012);                                                      // three-ring release
  tb.box(0.108, 0.33, 0.132, 0.05, 0.075, 0.016);                                                     // reserve handle
  tb.set('aEm', 0).set('color', 0.75, 0.05, 0.04); tb.box(-0.108, 0.33, 0.134, 0.05, 0.07, 0.022);    // cutaway pillow
  const torso = new THREE.Mesh(tb.build(), mat); root.add(torso);

  // ---------------- head ----------------
  const hb = new MB({ color: 3, aEm: 1 }); hb.set('color', ...WHITE).set('aEm', 2);
  hb.geo(sph, new THREE.Matrix4().makeScale(0.112, 0.128, 0.128).setPosition(0, 0.125, 0.008));
  hb.geo(sph, new THREE.Matrix4().makeScale(0.098, 0.07, 0.075).setPosition(0, 0.05, 0.062));        // chin bar
  hb.set('color', ...TEAL);
  hb.geo(sph, new THREE.Matrix4().makeScale(0.114, 0.035, 0.13).setPosition(0, 0.185, 0.0));         // crown stripe
  hb.set('color', 0.02, 0.025, 0.03).set('aEm', 3);
  hb.geo(new THREE.SphereGeometry(1, 18, 10, Math.PI * 0.22, Math.PI * 0.56, Math.PI * 0.30, Math.PI * 0.27), new THREE.Matrix4().makeScale(0.116, 0.132, 0.134).setPosition(0, 0.125, 0.008));
  hb.set('color', ...BLACK).set('aEm', 0);
  hb.box(0, 0.265, 0.02, 0.07, 0.035, 0.085); hb.box(0, 0.262, 0.07, 0.045, 0.045, 0.02);             // helmet camera
  hb.set('aEm', 3).set('color', 0.05, 0.06, 0.09); hb.geo(sph, new THREE.Matrix4().makeScale(0.016, 0.016, 0.008).setPosition(0, 0.262, 0.082));
  const head = new THREE.Mesh(hb.build(), mat); head.position.set(0, 0.60, 0); root.add(head);

  // ---------------- limbs ----------------
  const grip = (mb, y, r) => { mb.set('color', ...BLACK); mb.loft([y - 0.055, y - 0.04, y, y + 0.04, y + 0.055].map((yy, i) => ringXZ(yy, r * (i === 0 || i === 4 ? 1.02 : 1.22), r * (i === 0 || i === 4 ? 1.02 : 1.22), 0, 0, 14)), {}); };
  const uaGeo = limbGeo(LEN.ua, [[0, 0.060, 0.058], [0.35, 0.058, 0.060], [0.8, 0.050, 0.052], [1, 0.046, 0.046]], ORANGE, (mb) => grip(mb, -0.17, 0.052));
  const faGeo = limbGeo(LEN.fa, [[0, 0.047, 0.047], [0.3, 0.048, 0.050], [0.85, 0.036, 0.038], [1, 0.034, 0.034]], ORANGE, (mb, s) => {
    mb.set('color', ...BLACK);
    mb.geo(s, new THREE.Matrix4().makeScale(0.04, 0.06, 0.022).setPosition(0, -LEN.fa - 0.055, 0));                // glove palm
    mb.geo(s, new THREE.Matrix4().makeScale(0.036, 0.045, 0.018).setPosition(0, -LEN.fa - 0.115, 0.006));          // fingers
    mb.geo(s, new THREE.Matrix4().makeScale(0.014, 0.034, 0.014).setPosition(0.036, -LEN.fa - 0.06, 0.012));       // thumb
    mb.loft([-LEN.fa + 0.05, -LEN.fa + 0.01, -LEN.fa - 0.02].map((y) => ringXZ(y, 0.040, 0.040, 0, 0, 12)), {});    // cuff
  });
  const faGeoL = faGeo.clone();
  { // wrist altimeter on the left arm only
    const mb = new MB({ color: 3, aEm: 1 }); mb.set('color', ...BLACK).set('aEm', 0);
    mb.matrix(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, -LEN.fa + 0.03, -0.043)); mb.lathe([[0.0, 0.016], [0.034, 0.016], [0.036, 0.0]], 16);
    mb.set('color', 0.85, 0.85, 0.8); mb.lathe([[0.0, 0.0165], [0.028, 0.0165]], 16); mb.matrix(null);
    const g = mb.build(); const merged = mergeGeo([faGeoL, g]); faGeoL.copy(merged);
  }
  const thGeo = limbGeo(LEN.th, [[0, 0.086, 0.090], [0.3, 0.082, 0.088], [0.8, 0.062, 0.066], [1, 0.056, 0.058]], ORANGE, (mb) => {
    mb.set('color', ...BLACK);
    mb.loft([-0.07, -0.085, -0.10].map((y, i) => ringXZ(y, 0.092 + (i === 1 ? 0.004 : 0), 0.096 + (i === 1 ? 0.004 : 0), 0, 0, 14)), {});   // leg strap
    grip(mb, -0.30, 0.066);
  });
  const shGeo = limbGeo(LEN.sh, [[0, 0.058, 0.060], [0.25, 0.060, 0.064], [0.8, 0.044, 0.046], [1, 0.042, 0.042]], ORANGE, (mb, s) => {
    mb.set('color', ...BLACK);
    mb.loft([-LEN.sh + 0.10, -LEN.sh + 0.02, -LEN.sh - 0.02].map((y) => ringXZ(y, 0.047, 0.050, 0, 0, 12)), {});                    // boot shaft
    mb.geo(s, new THREE.Matrix4().makeScale(0.05, 0.045, 0.125).setPosition(0, -LEN.sh - 0.055, 0.055));                         // boot
    mb.geo(s, new THREE.Matrix4().makeScale(0.046, 0.04, 0.05).setPosition(0, -LEN.sh - 0.05, -0.03));                           // heel
    mb.set('color', 0.01, 0.01, 0.01); mb.box(0, -LEN.sh - 0.098, 0.045, 0.09, 0.014, 0.26);                                     // sole
  });
  const mk = (g) => { const m = new THREE.Mesh(g, mat); m.castShadow = true; root.add(m); return m; };
  const limbs = { uaL: mk(uaGeo), uaR: mk(uaGeo), faL: mk(faGeoL), faR: mk(faGeo), thL: mk(thGeo), thR: mk(thGeo), shL: mk(shGeo), shR: mk(shGeo) };
  torso.castShadow = head.castShadow = true;

  const o = new THREE.Vector3(), d = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), m4 = new THREE.Matrix4(), hands = { L: new THREE.Vector3(), R: new THREE.Vector3() };
  const aim = (mesh, origin, dir, hx, hy, hz) => {
    y.copy(dir).negate(); z.set(hx, hy, hz).addScaledVector(y, -(hx * y.x + hy * y.y + hz * y.z));
    if (z.lengthSq() < 1e-4) z.set(1, 0, 0).addScaledVector(y, -y.x);
    z.normalize(); x.crossVectors(y, z);
    mesh.quaternion.setFromRotationMatrix(m4.makeBasis(x, y, z)); mesh.position.copy(origin);
  };
  /** weights: {box, track, arch, canopy, brake, stand}; asym: left/right brake difference (-1..1) */
  const setPose = (w, asym = 0) => {
    let headRot = 0;
    for (const side of [1, -1]) {
      const S = side > 0 ? 'L' : 'R';
      const blend = (key, out) => {
        out.set(0, 0, 0);
        for (const name in w) { let wt = w[name]; if (!wt) continue;
          if (name === 'brake') wt = clamp(wt + asym * side * 0.9, 0, 1.2);
          if (name === 'canopy' && w.brake !== undefined) wt = clamp(wt - asym * side * 0.9, 0.05, 1.2);
          const p = POSES[name][key]; out.x += p[0] * side * wt; out.y += p[1] * wt; out.z += p[2] * wt; }
        return out.normalize();
      };
      o.set(...JOINT['sh' + S]); blend('ua', d); aim(limbs['ua' + S], o, d, 0, 0, 1);
      o.addScaledVector(d, LEN.ua); blend('fa', d); aim(limbs['fa' + S], o, d, 0, 0, 1);
      hands[S].copy(o).addScaledVector(d, LEN.fa + 0.06);
      o.set(...JOINT['hip' + S]); blend('th', d); aim(limbs['th' + S], o, d, 0, 0, 1);
      o.addScaledVector(d, LEN.th); blend('sh', d); aim(limbs['sh' + S], o, d, 0, 0.35, 1);
    }
    let tw = 0; for (const name in w) { headRot += POSES[name].head * w[name]; tw += w[name]; }
    head.rotation.x = headRot / Math.max(tw, 1e-3);
  };
  setPose({ stand: 1 });
  return { root, setPose, mat, hands, uni };
}

function mergeGeo(list) {
  const out = new THREE.BufferGeometry(); const attrs = {}; let idx = [], base = 0;
  for (const g of list) {
    for (const k in g.attributes) { (attrs[k] ||= { a: [], s: g.attributes[k].itemSize }).a.push(...g.attributes[k].array); }
    for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    base += g.attributes.position.count;
  }
  for (const k in attrs) out.setAttribute(k, new THREE.Float32BufferAttribute(attrs[k].a, attrs[k].s));
  out.setIndex(idx); out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------------------------------
const CAN = { R: 6.2, half: 0.62, C: 3.3, T: 0.42, drop: 5.6, cells: 9 };
export function createCanopy() {
  const mb = new MB({ color: 3 });
  const pattern = [TEAL, TEAL, WHITE, GOLD, WHITE, GOLD, WHITE, TEAL, TEAL];
  const P = (s, c, surf) => {            // surf: 1 top, -1 bottom
    const th = s * CAN.half, taper = 1 - 0.22 * Math.pow(Math.abs(s), 3.5), C = CAN.C * taper;
    const cellF = (s * 0.5 + 0.5) * CAN.cells, bulge = Math.pow(Math.abs(Math.sin(Math.PI * cellF)), 0.6);
    const mouth = 0.12 * (1 - smoothstep(0, 0.07, c));
    let h = surf > 0 ? CAN.T * Math.sqrt(Math.max(c, 0)) * (1 - c) * 2.5 * taper + 0.085 * bulge * (1 - c * 0.7) + mouth
      : -CAN.T * 0.14 * Math.sin(Math.PI * c) - 0.03 * bulge * Math.sin(Math.PI * c) - mouth;
    const r = CAN.R + h;
    const zz = C * (0.30 - c);
    return [Math.sin(th) * r, Math.cos(th) * r - CAN.R - zz * 0.13, zz];
  };
  const NC = 14, PER = 6;
  for (let cell = 0; cell < CAN.cells; cell++) {
    mb.set('color', ...pattern[cell]);
    for (const surf of [1, -1]) {
      const rings = [];
      for (let i = 0; i <= PER; i++) { const s = ((cell + i / PER) / CAN.cells) * 2 - 1, ring = []; for (let k = 0; k <= NC; k++) ring.push(P(s, Math.pow(k / NC, 1.3), surf)); rings.push(ring); }
      mb.loft(rings, { closed: false, out: [0, surf, 0] });
    }
    // open cell mouths
    mb.set('color', 0.015, 0.016, 0.02);
    const mr = []; for (let i = 0; i <= PER; i++) { const s = ((cell + i / PER) / CAN.cells) * 2 - 1; const a = P(s, 0, 1), b = P(s, 0, -1); mr.push([[a[0], a[1], a[2] - 0.05], [b[0], b[1], b[2] - 0.05]]); }
    mb.loft(mr, { closed: false, out: [0, 0, 1] });
  }
  // stabiliser panels at the tips
  for (const s of [-1, 1]) {
    mb.set('color', ...TEAL);
    const a = P(s, 0.1, -1), b = P(s, 0.9, -1), m = P(s, 0.45, -1);
    mb.quadN(a, b, [m[0] * 0.985, m[1] - 0.62, m[2] - 0.2], [a[0] * 0.99, a[1] - 0.3, a[2] - 0.1], null);
  }
  const uni = { uBrakeL: { value: 0 }, uBrakeR: { value: 0 } };
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide }), {
    uniforms: uni,
    vertPars: `uniform float uBrakeL, uBrakeR; varying vec3 vLocal;`,
    vertBegin: /* glsl */ `vLocal = position;
      float cc = clamp(0.30 - position.z / ${CAN.C.toFixed(2)}, 0.0, 1.0);
      float br = mix(uBrakeR, uBrakeL, step(0.0, position.x));
      transformed.y -= br * smoothstep(0.60, 1.0, cc) * 0.62 * (0.45 + 0.55 * smoothstep(0.3, 2.6, abs(position.x)));
      transformed.y += sin(uTime * 5.5 + position.x * 1.9) * 0.022 * (1.0 - cc * 0.4) + sin(uTime * 13.0 + position.z * 5.0 + position.x * 3.0) * 0.008 * cc;`,
    fragPars: `varying vec3 vLocal;`,
    frag: /* glsl */ `
      // ripstop grid, rib seams, sunlight glowing through the nylon
      float cellF = (asin(clamp(vLocal.x / ${CAN.R.toFixed(1)}, -1.0, 1.0)) / ${CAN.half.toFixed(2)} * 0.5 + 0.5) * ${CAN.cells.toFixed(1)};
      float seam = 1.0 - smoothstep(0.0, 0.035, abs(fract(cellF + 0.5) - 0.5));
      float rip = max(step(0.94, fract(vLocal.x * 14.0)), step(0.94, fract(vLocal.z * 14.0)));
      diffuseColor.rgb *= (1.0 - 0.45 * seam) * (1.0 - 0.10 * rip);
      vec3 vd = normalize(vWPos - cameraPosition);
      totalEmissiveRadiance += diffuseColor.rgb * uLightCol * (0.10 + 0.28 * pow(max(dot(vd, uLightDir), 0.0), 2.0));
      roughnessFactor = 0.6;`,
    key: 'canopy',
  });
  const mesh = new THREE.Mesh(mb.build(), mat); mesh.castShadow = true;
  // suspension lines: four per loaded rib to the risers, plus steering lines to the toggles
  const lp = [];
  const riser = (side, rear) => [side * 0.20, -CAN.drop, rear ? -0.10 : 0.12];
  for (let rib = 0; rib <= CAN.cells; rib++) {
    const s = rib / CAN.cells * 2 - 1, side = s < 0 ? -1 : 1;
    if (rib === 0 || rib === CAN.cells || rib % 2 === 1 || true) [0.06, 0.30, 0.56, 0.80].forEach((c, i) => { const a = P(s, c, -1), cas = [lerp(a[0], riser(side, i > 1)[0], 0.55), lerp(a[1], -CAN.drop, 0.55), lerp(a[2], riser(side, i > 1)[2], 0.55)];
      lp.push(...a, ...cas, ...cas, ...riser(side, i > 1)); });
  }
  const tog = { L: [0.26, -CAN.drop + 0.25, -0.16], R: [-0.26, -CAN.drop + 0.25, -0.16] };
  const brakeIdx = { L: [], R: [] };
  for (const side of [1, -1]) for (const k of [0.25, 0.5, 0.75, 1.0]) {
    const a = P(side * k, 1.0, -1), j = [side * 1.1, -2.9, -1.6], t = tog[side > 0 ? 'L' : 'R'];
    lp.push(...a, ...j); if (k === 0.5) { brakeIdx[side > 0 ? 'L' : 'R'].push(lp.length / 3); lp.push(...j, ...t); }
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  const lines = new THREE.LineSegments(lg, patch(new THREE.LineBasicMaterial({ color: 0x9a9a92 })));
  // risers, slider, pilot chute
  const rb = new MB({ color: 3 }); rb.set('color', ...BLACK);
  for (const side of [-1, 1]) for (const rear of [0, 1]) { const r = riser(side, rear); rb.tube([side * 0.16, -CAN.drop - 0.52, 0.0], r, 0.014, 5); }
  rb.set('color', ...TEAL); rb.box(0, -CAN.drop + 0.3, 0.0, 0.62, 0.012, 0.5);
  rb.set('color', ...GOLD);
  for (const side of [-1, 1]) rb.box(side * 0.26, -CAN.drop + 0.22, -0.16, 0.03, 0.09, 0.03);                                       // toggles
  rb.set('color', ...ORANGE);
  rb.matrix(new THREE.Matrix4().makeRotationX(-0.9).setPosition(0, 1.9, -3.3)); rb.lathe([[0.0, 0.16], [0.22, 0.12], [0.34, 0.0], [0.30, -0.02]], 12); rb.matrix(null);
  const rig = new THREE.Mesh(rb.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })));
  const bridle = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0.35, -1.9, 0, 1.9, -3.3], 3)), lines.material);
  const group = new THREE.Group(); group.add(mesh, lines, rig, bridle);
  return { group, mat, mesh, uni };
}

// ---------------------------------------------------------------------------------------
const _e = new THREE.Euler(), _v = new THREE.Vector3();
export class Skydiver {
  constructor(scene) {
    this.m = createHeroJumper(); this.c = createCanopy();
    this.root = new THREE.Group(); this.root.add(this.m.root);
    this.canopyPivot = new THREE.Group(); this.canopyPivot.add(this.c.group); this.root.add(this.canopyPivot);
    // canopy hangs CAN.drop + 0.52 above the shoulders
    this.c.group.position.set(0, 0.52 + CAN.drop + 0.52, 0);
    this.root.visible = false; scene.add(this.root);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.heading = 0;
    this.state = 'idle'; this.t = 0; this.track = 0; this.arch = 0; this.brakeL = 0; this.brakeR = 0; this.open = 0; this.flareT = 0;
    this.bank = 0; this.pitch = Math.PI / 2; this.swing = 0; this.input = { fwd: 0, turn: 0, deploy: false };
    this.landing = null; this.impact = 0; this.speed = 0; this.agl = 0; this.aad = false; this.freefallTime = 0;
  }
  start(pos, vel, heading) {
    this.pos.copy(pos); this.vel.copy(vel); this.heading = heading; this.state = 'freefall'; this.t = 0; this.open = 0; this.track = this.arch = 0;
    this.brakeL = this.brakeR = 0; this.landing = null; this.ride = null; this.aad = false; this.freefallTime = 0; this.pitch = Math.PI / 2; this.bank = 0; this.flareT = 0;
    this.root.visible = true; this.canopyPivot.visible = false; this.sync(0);
  }
  surface() {
    const x = this.pos.x, z = this.pos.z;
    let s = Math.max(groundHeight(x, z), 0), kind = H(x, z) < -1 && s <= 0.01 ? 'water' : 'ground';
    const c = colliderAt(x, z);
    return { s, kind, c };
  }
  update(dt) {
    if (this.state === 'idle') return;
    const inp = this.input, v = this.vel; this.t += dt;
    this.impact = Math.max(0, this.impact - dt * 2.5);
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const sf = this.surface();
    let floor = sf.s, roof = false;
    if (sf.c) {
      const feet = this.pos.y - 1.0;
      if (feet > sf.c.top - 3.0 || this.state === 'landed') { floor = Math.max(floor, sf.c.top); roof = true; }
      else {
        // into a wall: slide off the nearest face
        const c = sf.c, l = this.pos.x - c.x0, r = c.x1 - this.pos.x, t = this.pos.z - c.z0, b = c.z1 - this.pos.z, m = Math.min(l, r, t, b);
        if (m === l) { this.pos.x = c.x0 - 0.3; v.x = Math.min(v.x, 0); } else if (m === r) { this.pos.x = c.x1 + 0.3; v.x = Math.max(v.x, 0); }
        else if (m === t) { this.pos.z = c.z0 - 0.3; v.z = Math.min(v.z, 0); } else { this.pos.z = c.z1 + 0.3; v.z = Math.max(v.z, 0); }
        this.impact = Math.max(this.impact, 0.4);
      }
    }
    // moving things you can stand on: the ferry, the duck, the saucer
    const dyn = dynamicAt(this.pos.x, this.pos.z); let dynHit = null;
    if (dyn && this.pos.y - 1.0 > dyn.top - 3.5) { if (dyn.top > floor) { floor = dyn.top; roof = true; dynHit = dyn; } }
    if (this.ride) { this.pos.x += this.ride.d.x - this.ride.x; this.pos.z += this.ride.d.z - this.ride.z; this.ride.x = this.ride.d.x; this.ride.z = this.ride.d.z; if (this.state !== 'landed') this.ride = null; }
    this.agl = this.pos.y - floor;

    if (this.state === 'freefall') {
      this.freefallTime += dt;
      this.track = damp(this.track, Math.max(0, inp.fwd), 2.2, dt); this.arch = damp(this.arch, Math.max(0, -inp.fwd), 2.2, dt);
      this.heading += inp.turn * 1.5 * dt;
      this.bank = damp(this.bank, -inp.turn * 0.5, 4, dt);
      const vt = 53 + 17 * this.track - 7 * this.arch;
      v.y += (-9.81 + 9.81 * (v.y * v.y) / (vt * vt) * (v.y < 0 ? 1 : -1)) * dt;
      const tg = this.track * 37 + 1.5, k = (0.5 + 0.7 * this.track) * dt;
      v.x += (fx * tg - v.x) * k; v.z += (fz * tg - v.z) * k;
      this.pitch = damp(this.pitch, Math.PI / 2 + 0.42 * this.track - 0.16 * this.arch, 3, dt);
      if (inp.deploy && this.t > 0.6) this.deploy();
      if (this.agl < 270 && v.y < -25) { this.aad = true; this.deploy(); }
    } else if (this.state === 'opening' || this.state === 'canopy') {
      this.open = Math.min(1, this.open + dt / 1.9);
      const both = clamp(Math.max(0, -inp.fwd), 0, 1), dive = clamp(Math.max(0, inp.fwd), 0, 1);
      this.brakeL = damp(this.brakeL, clamp(both + Math.max(0, inp.turn), 0, 1), 5, dt);
      this.brakeR = damp(this.brakeR, clamp(both + Math.max(0, -inp.turn), 0, 1), 5, dt);
      this.flareT = both > 0.8 ? this.flareT + dt : Math.max(0, this.flareT - dt * 2);
      const o = smoothstep(0, 1, this.open);
      this.heading += inp.turn * 0.95 * dt * o * (1 - 0.35 * both);
      let fwd = lerp(12.5, 5.5, both) + dive * 4.5, sink = lerp(5.0, 2.9, both) + Math.abs(inp.turn) * (1 - both) * 3.4 + dive * 5.5;
      if (both > 0.8) sink = this.flareT < 4.5 ? lerp(0.8, 2.6, this.flareT / 4.5) : 3.8;       // flare, then mush
      const kr = (this.state === 'opening' ? 2.4 : 1.6) * dt;
      v.x += (fx * fwd * o - v.x) * kr; v.z += (fz * fwd * o - v.z) * kr;
      v.y += (-lerp(18, sink, o) - v.y) * (this.state === 'opening' ? 2.2 : 2.6) * dt;
      this.bank = damp(this.bank, -inp.turn * 0.42 * (1 - both * 0.5), 2.5, dt);
      this.pitch = damp(this.pitch, 0.10 - 0.08 * both, 3.5, dt);
      this.swing = Math.sin(this.t * 1.9) * 0.03 * (1 - both);
      if (this.open >= 1 && this.state === 'opening') this.state = 'canopy';
    } else if (this.state === 'landed') {
      v.set(0, 0, 0); this.open = Math.max(0, this.open - dt / 1.6);
      this.pitch = damp(this.pitch, 0, 6, dt); this.bank = damp(this.bank, 0, 6, dt);
      this.brakeL = damp(this.brakeL, 0, 3, dt); this.brakeR = damp(this.brakeR, 0, 3, dt);
      this.pos.y = damp(this.pos.y, floor + (this.landing.kind === 'water' ? -0.45 + Math.sin(this.t * 1.6) * 0.05 : 0.975), 9, dt);
    }
    this.pos.addScaledVector(v, dt);
    this.speed = v.length();

    // touchdown
    if (this.state !== 'landed') {
      const feet = this.pos.y - (this.state === 'freefall' ? 0.25 : 0.98);
      if (feet <= floor) {
        const dx = this.pos.x, dz = this.pos.z;
        if (dynHit) this.ride = { d: dynHit, x: dynHit.x, z: dynHit.z };
        this.landing = { name: dynHit ? dynHit.name : '', kind: dynHit ? 'dyn' : roof ? 'roof' : sf.kind, sink: -v.y, speed: this.speed, x: dx, z: dz, y: floor, freefall: this.state === 'freefall', top: sf.c ? sf.c.top : 0 };
        this.impact = clamp(-v.y / 12, 0.15, 1); this.state = 'landed'; this.t = 0; this.pos.y = floor + 0.98;
      }
    }
    this.sync(dt);
  }
  deploy() { if (this.state !== 'freefall') return; this.state = 'opening'; this.open = 0; this.t = 0; this.canopyPivot.visible = true; this.impact = 0.7; }
  sync() {
    const m = this.m;
    this.root.position.copy(this.pos);
    _e.set(this.pitch, this.heading, this.bank, 'YXZ'); m.root.quaternion.setFromEuler(_e);
    const st = this.state;
    if (st === 'freefall') {
      const b = 1 - this.track - this.arch * 0.9;
      m.setPose({ box: Math.max(b, 0.05), track: this.track, arch: this.arch });
    } else if (st === 'landed') {
      const k = smoothstep(0, 0.6, this.t);
      m.setPose({ canopy: 1 - k, stand: k + 0.001 });
    } else {
      const both = Math.min(this.brakeL, this.brakeR), asym = this.brakeL - this.brakeR, k = smoothstep(0.1, 0.8, this.open);
      m.setPose({ box: 1 - k, canopy: k * (1 - both), brake: k * both + 0.0001 }, asym * k);
    }
    m.uni.uFlut.value = st === 'freefall' ? 1 : st === 'landed' ? 0 : 0.25;
    // canopy: streamer -> inflated; rides above the shoulders whatever the body is doing
    const o = this.open, e = 1 - Math.pow(1 - o, 3);
    this.canopyPivot.visible = o > 0.001;
    this.canopyPivot.rotation.set(0, this.heading, this.bank * 1.6 + this.swing, 'YXZ');
    const sx = lerp(0.10, 1, smoothstep(0.25, 1, e)) * (1 + 0.06 * Math.sin(this.t * 9) * (1 - o)), sy = lerp(0.55, 1, e);
    this.c.group.scale.set(sx, sy, lerp(0.35, 1, smoothstep(0.15, 0.9, e)));
    if (st === 'landed') { this.canopyPivot.rotation.x = -(1 - o) * 1.25; this.c.group.scale.set(lerp(0.5, 1, o), lerp(0.25, 1, o), 1); }
    this.c.uni.uBrakeL.value = this.brakeL; this.c.uni.uBrakeR.value = this.brakeR;
  }
}

/** Camera that sells the fall: looks down past the jumper in freefall, trails the canopy afterwards. */
export class DiveCam {
  constructor(camera) { this.camera = camera; this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.init = false; this.yawOff = 0; this.pitchOff = 0; this.idle = 9; this.k = 0; }
  snap() { this.init = false; }
  orbit(dx, dy) { this.yawOff -= dx * 0.005; this.pitchOff = clamp(this.pitchOff + dy * 0.004, -0.9, 0.9); this.idle = 0; }
  update(dt, d) {
    const cam = this.camera; this.idle += dt;
    if (this.idle > 3 && d.state !== 'landed') { this.yawOff = damp(this.yawOff, 0, 1.5, dt); this.pitchOff = damp(this.pitchOff, 0, 1.5, dt); }
    if (d.state === 'landed') this.yawOff += dt * 0.25;
    const canopy = d.state !== 'freefall';
    this.k = damp(this.k, canopy ? 1 : 0, 1.6, dt);
    const h = d.heading + this.yawOff, fx = Math.sin(h), fz = Math.cos(h), k = this.k;
    const back = lerp(4.4, 12.5, k), up = lerp(4.6, 2.0, k) + this.pitchOff * 8;
    _v.set(d.pos.x - fx * back, d.pos.y + up, d.pos.z - fz * back);
    _v.y = Math.max(_v.y, Math.max(groundHeight(_v.x, _v.z), 0) + 0.8);
    if (!this.init) { this.pos.copy(_v); this.init = true; }
    this.pos.lerp(_v, 1 - Math.exp(-(canopy ? 4 : 9) * dt));
    const dist = this.pos.distanceTo(d.pos); if (dist > back * 2.2) this.pos.lerp(d.pos, 1 - back * 2.2 / dist);
    cam.position.copy(this.pos);
    _v.set(d.pos.x + fx * lerp(3.5, 4, k), d.pos.y + lerp(-5.5, 2.6, k), d.pos.z + fz * lerp(3.5, 4, k));
    if (!this.look.lengthSq() || this.look.distanceTo(_v) > 80) this.look.copy(_v);
    this.look.lerp(_v, 1 - Math.exp(-8 * dt));
    cam.up.set(0, 1, 0); cam.lookAt(this.look);
    cam.fov = damp(cam.fov, lerp(78, 62, k) + clamp((d.speed - 50) * 0.25, 0, 8), 3, dt);
    const sh = d.impact * 0.25 + (d.state === 'freefall' ? clamp(d.speed / 60, 0, 1) * 0.035 : 0);
    if (sh > 0.002) { cam.position.x += (Math.random() - 0.5) * sh; cam.position.y += (Math.random() - 0.5) * sh; cam.rotation.z += (Math.random() - 0.5) * sh * 0.05; }
    cam.updateProjectionMatrix();
  }
}
export { CAN };
