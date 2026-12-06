// Street furniture, vegetation, light sprites, monorail, waterfront, ferry, rain.
import * as THREE from 'three';
import { MB, rng, lerp, smoothstep, splitInstanced } from './util.js';
import { nearShadowPool } from './shadowpool.js';
import { H, aveX, stZ, N_AVE, N_ST, inPark, inGrid, insideCollider, addCollider, PARK, NEEDLE, KERRY, WHEEL, LAMP_OFF, LAMP_H, SEA_X, BLOCK_INSET } from './world.js';
import { U, patch, ATM_GLSL } from './atmosphere.js';
import { createTrees, createCanopy } from './foliage.js';
import { groundMeshH } from './ground.js';
import { createFurniture } from './furniture.js';
import { createHouses } from './houses.js';
import { createShops } from './cafe.js';
import { createBlocks } from './blocks.js';
import { createBaseKit } from './basekit.js';
import { createYards } from './yards.js';

// ---------- additive light sprites ----------
export const glowU = { uPx: { value: 800 } };
export function makeGlows(list) {
  const n = list.length;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), kind = new Float32Array(n);
  list.forEach((l, i) => {
    pos.set(l.p, i * 3); col.set(l.c, i * 3); size[i] = l.s; kind[i] = l.blink ? (l.blink >= 4 ? l.blink : 1 + (l.blink === 2 ? 1 : 0)) : l.always ? 3 : 0;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, ...glowU }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 color; attribute float aSize, aKind; uniform float uPx, uNight, uTime; uniform vec4 uFogP; varying vec3 vC;
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * w; float d = -mv.z;
        float px = aSize * uPx / max(d, 1.0);
        float k = aKind < 2.5 ? uNight : 1.0;
        float bk = aKind > 3.5 ? aKind - 3.0 : aKind;                 // kinds 4/5: blink day and night (emergency lights)
        if (bk > 0.5 && bk < 2.5) k *= aKind > 3.5 ? step(0.0, sin(uTime * 11.0 + bk * 3.1416)) : 0.25 + 0.75 * smoothstep(0.55, 0.75, sin(uTime * 2.4 + position.x * 0.31 + bk * 2.0) * 0.5 + 0.5);
        // keep distant lights alive as at-least-2px sparkles, conserving energy
        float minPx = 2.2; float e = px < minPx ? (px * px) / (minPx * minPx) : 1.0;
        // the sprite below is a tight core and a faint halo; far off, where it is a sparkle of a few pixels, it keeps
        // the light it always gave (the wide, flat-topped shape this replaced held three times the energy)
        e *= mix(3.0, 1.0, smoothstep(2.5, 12.0, px));
        gl_PointSize = clamp(max(px, minPx), 0.0, 220.0);
        float fog = exp(-d * uFogP.x * 1.4);
        vC = color * k * e * fog;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        // a lamp seen at a street's length is a small white-hot core in a soft halo, not a lit disc: the old shape
        // saturated over half the sprite and every lamp down the hill read as a full moon
        float a = exp(-r2 * 30.0) * 2.0 + exp(-r2 * 5.0) * 0.12;
        a *= smoothstep(1.0, 0.7, r2);
        gl_FragColor = vec4(vC * a, 1.0); }`,
  });
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 5;
  return p;
}

function instanced(geo, mat, mats, shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, mats.length);
  for (let i = 0; i < mats.length; i++) m.setMatrixAt(i, mats[i]);
  m.instanceMatrix.needsUpdate = true; m.castShadow = shadow; m.receiveShadow = true;
  // city-wide, so in 200 m patches: one mesh for the whole grid was drawn whole into the view, the car's reflection
  // and every shadow cascade wherever you were
  const g = new THREE.Group(), parts = splitInstanced(m, 200); g.add(...parts); if (shadow) nearShadowPool(g, parts);
  return g;
}
const M4 = () => new THREE.Matrix4();

// ---------- street lamps ----------
function lampPositions() {
  const out = [];
  for (let k = 0; k < N_AVE; k++) for (const s of [-1, 1]) for (let m = -26; m <= 44; m++) {
    const x = aveX(k) + s * LAMP_OFF, z = 20 + 40 * m;
    if (!inGrid(x, z) || inPark(x, z) || z < -960 || z > 1680) continue;
    out.push({ x, z, rot: s > 0 ? Math.PI : 0 });      // arm points toward the road
  }
  for (let j = 0; j < N_ST; j++) for (const s of [-1, 1]) for (let m = 0; m < 16; m++) {
    const x = 25 + 50 * m, z = stZ(j) + s * LAMP_OFF;
    if (!inGrid(x, z) || inPark(x, z)) continue;
    out.push({ x, z, rot: s > 0 ? Math.PI / 2 : -Math.PI / 2 });
  }
  return out;
}
function createLamps(glows) {
  const mb = new MB();
  mb.tube([0, 0, 0], [0, 1.0, 0], 0.14, 8, 0.09);
  mb.tube([0, 1.0, 0], [0, LAMP_H - 0.5, 0], 0.075, 8, 0.055);
  mb.tube([0, LAMP_H - 0.5, 0], [0.9, LAMP_H + 0.1, 0], 0.06, 6);
  mb.tube([0.9, LAMP_H + 0.1, 0], [2.3, LAMP_H + 0.15, 0], 0.055, 6);
  mb.box(2.6, LAMP_H + 0.12, 0, 1.0, 0.16, 0.34);
  const head = new MB();
  head.box(2.6, LAMP_H + 0.02, 0, 0.8, 0.05, 0.26);
  // galvanized steel, as Seattle's are: a dark painted metal pole with no sky to reflect read as a black stroke
  // even at noon. Mottled zinc spangle, a duller weathered patch here and there, road spray and grime at the foot
  const pole = patch(new THREE.MeshStandardMaterial({ color: 0x8c9194, roughness: 0.55, metalness: 0.3 }), {
    vertPars: `varying float vLY;`, vert: `vLY = position.y;`, fragPars: `varying float vLY;`,
    frag: /* glsl */ `
      float sp = vnoise(vec2(vWPos.x + vWPos.z, vWPos.y) * 26.0) * 0.5 + vnoise(vec2(vWPos.x - vWPos.z, vWPos.y * 0.35) * 3.0) * 0.5;
      diffuseColor.rgb *= 0.78 + 0.34 * sp;
      roughnessFactor = mix(0.42, 0.78, sp);
      diffuseColor.rgb *= mix(vec3(0.42, 0.40, 0.37), vec3(1.0), smoothstep(0.05, 1.6, vLY));
      diffuseColor.rgb *= 1.0 - 0.25 * smoothstep(0.6, 0.9, vnoise(vec2(vWPos.x + vWPos.z, vLY * 0.25) * 2.0));`,
    key: 'lamppole',
  });
  const lens = patch(new THREE.MeshStandardMaterial({ color: 0x999999, roughness: 0.4 }), { frag: `totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * (uNight * 14.0);` });
  const list = lampPositions(), mats = [];
  for (const l of list) {
    const y = H(l.x, l.z);
    mats.push(M4().makeRotationY(l.rot).setPosition(l.x, y, l.z));
    const dx = Math.cos(l.rot) * 2.6, dz = -Math.sin(l.rot) * 2.6;
    glows.push({ p: [l.x + dx, y + LAMP_H - 0.1, l.z + dz], c: [5.0, 3.4, 1.8], s: 1.5 });
  }
  const g = new THREE.Group();
  g.add(instanced(mb.build(), pole, mats), instanced(head.build(), lens, mats, false));
  return g;
}

// ---------- traffic signals ----------
export const signalMats = {};
function createSignals() {
  const mb = new MB();
  mb.tube([-9.4, 0, 9.4], [-9.4, 6.6, 9.4], 0.14, 8, 0.10);
  mb.tube([-9.4, 6.4, 9.4], [-2.6, 6.7, 9.4], 0.08, 6, 0.06);
  for (const x of [-5.6, -2.6]) mb.box(x, 6.15, 9.4, 0.36, 1.05, 0.30);
  mb.box(-9.4, 2.9, 9.15, 0.34, 0.9, 0.26);
  // a real head: a backplate behind the mast-arm heads so they read against a bright sky, and a hood over every
  // lamp, open underneath, that shades the lens and throws it into a dark tunnel
  for (const x of [-5.6, -2.6]) mb.box(x, 6.15, 9.575, 0.66, 1.36, 0.025);
  const hood = (cx, cy, z0, r, len) => {
    const c = new THREE.CylinderGeometry(r, r, len, 14, 1, true, Math.PI / 2 - 0.55, Math.PI + 1.1);
    c.rotateX(Math.PI / 2); c.translate(cx, cy, z0 - len / 2); mb.geo(c);
  };
  for (const x of [-5.6, -2.6]) for (const o of [0.33, 0, -0.33]) hood(x, 6.15 + o, 9.25, 0.135, 0.24);
  for (const o of [0.33, 0, -0.33]) hood(-9.4, 2.9 + o * 0.8, 9.02, 0.12, 0.18);
  // round lenses, not square tiles
  const disc = (m, cx, cy, z, r) => { const c = new THREE.CircleGeometry(r, 20); c.rotateY(Math.PI); c.translate(cx, cy, z); m.geo(c); };
  const lensGeo = (yOff) => { const m = new MB(); for (const x of [-5.6, -2.6]) disc(m, x, 6.15 + yOff, 9.24, 0.105); disc(m, -9.4, 2.9 + yOff * 0.8, 9.01, 0.095); return m.build(); };
  const mats = { A: [], B: [] };
  for (let k = 0; k < N_AVE; k++) for (let j = 0; j < N_ST; j++) {
    const x = aveX(k), z = stZ(j);
    if ((k === 3 || k === 4) && j >= 6 && j <= 9) continue;
    if ((j === 7 || j === 8) && k >= 2 && k <= 5) continue;
    const y = H(x, z);
    mats.A.push(M4().makeRotationY(0).setPosition(x, y, z), M4().makeRotationY(Math.PI).setPosition(x, y, z));
    mats.B.push(M4().makeRotationY(Math.PI / 2).setPosition(x, y, z), M4().makeRotationY(-Math.PI / 2).setPosition(x, y, z));
  }
  const g = new THREE.Group();
  const body = patch(new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }));   // the hoods are open shells
  g.add(instanced(mb.build(), body, [...mats.A, ...mats.B]));
  const cols = { r: [1, 0.08, 0.04], y: [1, 0.6, 0.05], g: [0.1, 1, 0.45] }, offs = { r: 0.33, y: 0, g: -0.33 };
  for (const grp of ['A', 'B']) for (const c of ['r', 'y', 'g']) {
    const m = new THREE.MeshBasicMaterial({ color: 0x000000 });
    m.userData.on = new THREE.Color(...cols[c]).multiplyScalar(9); m.userData.off = new THREE.Color(...cols[c]).multiplyScalar(0.05);
    patch(m);
    signalMats[grp + c] = m;
    g.add(instanced(lensGeo(offs[c]), m, mats[grp], false));
  }
  return g;
}
/** phase: 0 avenues green, 1 avenues yellow, 2 streets green, 3 streets yellow */
export function setSignalPhase(ph) {
  const set = (k, on) => { const m = signalMats[k]; if (m) m.color.copy(on ? m.userData.on : m.userData.off); };
  set('Ag', ph === 0); set('Ay', ph === 1); set('Ar', ph >= 2);
  set('Bg', ph === 2); set('By', ph === 3); set('Br', ph < 2);
}

// ---------- monorail ----------
function createMonorail(glows) {
  const X = 500, Z0 = -60, Z1 = 880, RISE = 7.2;
  const mb = new MB({ color: 3 });
  mb.set('color', 0.52, 0.51, 0.49);
  const frames = [];
  for (let z = Z0; z <= Z1; z += 10) frames.push({ p: [X, H(X, z) + RISE, z], r: [1, 0, 0], u: [0, 1, 0], w: 1.5, h: 1.5 });
  mb.sweep(frames);
  // the steel conductor rail along the east flank, on brackets
  mb.set('color', 0.16, 0.16, 0.17);
  mb.sweep(frames.map((f) => ({ ...f, p: [f.p[0] + 0.86, f.p[1] + 0.15, f.p[2]], w: 0.12, h: 0.22 })));
  for (let z = Z0; z <= Z1; z += 3) mb.box(X + 0.8, H(X, z) + RISE + 0.15, z, 0.14, 0.08, 0.08);
  mb.set('color', 0.52, 0.51, 0.49);
  for (let z = Z0; z <= Z1; z += 30) {
    const y = H(X, z);
    // a round column, slightly tapered, under a flared cap with bearing pads
    mb.tube([X, y - 0.5, z], [X, y + RISE - 1.6, z], 0.78, 14, 0.66);
    mb.box(X, y - 0.35, z, 2.2, 0.4, 2.2);
    mb.box(X, y + RISE - 1.35, z, 1.9, 0.5, 1.9);
    mb.box(X, y + RISE - 0.95, z, 2.8, 0.35, 2.0);
    mb.set('color', 0.18, 0.18, 0.19); mb.box(X, y + RISE - 0.72, z, 1.2, 0.1, 1.4);
    mb.set('color', 0.52, 0.51, 0.49);
    addCollider(X - 0.75, z - 1.0, X + 0.75, z + 1.0, y + RISE + 0.8);
  }
  // station platforms
  for (const z of [Z0 + 12, Z1 - 12]) { mb.box(X + 3.6, H(X, z) + RISE - 0.1, z, 4.5, 0.5, 30); mb.box(X + 3.6, H(X, z) + RISE + 3.4, z, 5.2, 0.3, 32); for (const dz of [-13, 0, 13]) mb.box(X + 5.4, H(X, z) + RISE / 2 + 1.6, z + dz, 0.5, RISE + 3.4, 0.5); }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), { frag: `
    diffuseColor.rgb *= 0.86 + 0.2 * vnoise(vWPos.xz * 0.9 + vWPos.y);
    // the guideway beam: precast spans with an expansion joint at every column, faint formwork lines, and rain
    // streaks weeping down its flanks
    vec3 Nm = normalize(vWNrm);
    if (abs(vWPos.x - ${X.toFixed(1)}) < 0.8 && abs(Nm.x) > 0.6) {
      float zq = vWPos.z - ${Z0.toFixed(1)}, zpx = fwidth(zq) + 1e-4;
      float joint = 1.0 - smoothstep(0.03, 0.03 + zpx, abs(fract(zq / 30.0 + 0.5) - 0.5) * 30.0);
      float form = 1.0 - smoothstep(0.015, 0.015 + zpx, abs(fract(zq / 2.4 + 0.5) - 0.5) * 2.4);
      float streak = smoothstep(0.55, 0.85, vnoise(vec2(zq * 1.6, 3.0))) * 0.5;
      diffuseColor.rgb *= (1.0 - 0.55 * joint) * (1.0 - 0.06 * form) * (1.0 - 0.18 * streak);
    }`, key: 'monobeam' });
  const beam = new THREE.Mesh(mb.build(), mat); beam.castShadow = beam.receiveShadow = true;

  const tb = new MB({ color: 3 });
  const carLen = 13.5;
  for (const off of [-carLen / 2 - 0.3, carLen / 2 + 0.3]) {
    const pr = [];   // rounded body cross-section swept along Z
    const sec = [[-1.45, 0.3], [-1.55, 1.2], [-1.45, 2.5], [-1.0, 3.05], [1.0, 3.05], [1.45, 2.5], [1.55, 1.2], [1.45, 0.3]];
    for (let s = 0; s <= 10; s++) {
      const t = s / 10, z = off + (t - 0.5) * carLen, nose = 1 - Math.pow(Math.abs(t - 0.5) * 2, 5) * 0.45;
      pr.push(sec.map(([x, y]) => [x * nose, 0.3 + (y - 0.3) * (0.75 + 0.25 * nose), z]));
    }
    for (let s = 0; s < 10; s++) for (let e = 0; e < sec.length; e++) {
      const e1 = (e + 1) % sec.length;
      const isWin = e === 1 || e === 5, isRoof = e === 2 || e === 3 || e === 4;
      tb.set('color', ...(isWin ? [0.03, 0.04, 0.05] : isRoof ? [0.82, 0.82, 0.80] : e === 7 ? [0.1, 0.1, 0.1] : [0.62, 0.06, 0.05]));
      tb.quadN(pr[s][e], pr[s][e1], pr[s + 1][e1], pr[s + 1][e], null);
    }
    tb.set('color', 0.03, 0.04, 0.05);
    tb.quadN(...[0, 2, 5, 7].map((e) => pr[0][e]), null); tb.quadN(...[0, 2, 5, 7].map((e) => pr[10][e]), null);
  }
  const tmat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide }), {
    frag: `float win = step(diffuseColor.g, 0.045);
      totalEmissiveRadiance += vec3(1.0, 0.9, 0.7) * win * uNight * 1.6 * step(0.25, fract(vWPos.z * 0.45));
      roughnessFactor = mix(roughnessFactor, 0.06, win); metalnessFactor = mix(metalnessFactor, 0.9, win);`,
  });
  const train = new THREE.Mesh(tb.build(), tmat); train.castShadow = true;
  const grp = new THREE.Group(); grp.add(beam, train);
  void glows;
  const update = (t) => {
    const span = Z1 - Z0 - 60, period = span / 12 + 8;
    const ph = (t % (period * 2)) / period, k = ph < 1 ? ph : 2 - ph;
    const u = smoothstep(0.06, 0.94, k), z = Z0 + 30 + u * span;
    const y = H(X, z) + RISE + 0.55, y2 = H(X, z + 4) + RISE + 0.55;
    train.position.set(X, y, z); train.rotation.x = -Math.atan2(y2 - y, 4);
  };
  return { group: grp, update };
}


// the container terminal's own surfaces (waterfront material, parts 2-5)
const HARBOUR_GLSL = /* glsl */ `
      if (vPart > 1.5) {
        vec3 Nh = normalize(vWNrm);
        vec2 fwh = fwidth(vWPos.xz) + fwidth(vWPos.y) + 1e-4;
        if (vPart < 2.5) {
          // a shipping container: corrugated sides, a steel frame with corner castings, doors at one end, faded and rust-streaked
          float lz = mod(vWPos.z - 1850.0 + 6.3, 12.6) - 6.3, ly = mod(vWPos.y - 3.8, 2.6), lx = mod(vWPos.x - ${(SEA_X - 6).toFixed(1)} + 1.5, 3.0) - 1.5;
          float cid = hash21(vec2(floor((vWPos.z - 1850.0 + 6.3) / 12.6), floor((vWPos.x + 200.0) / 3.0) * 7.0 + floor((vWPos.y - 3.8) / 2.6)));
          float onSide = step(0.5, abs(Nh.x)), onEnd = step(0.5, abs(Nh.z));
          float rib = 0.5 + 0.5 * sin(lz * 6.2832 / 0.28);
          float ribAA = 1.0 - smoothstep(0.08, 0.2, fwh.x);
          diffuseColor.rgb *= mix(1.0, 0.82 + 0.3 * rib, onSide * ribAA * (1.0 - step(5.95, abs(lz))));
          float ribE = 0.5 + 0.5 * sin(lx * 6.2832 / 0.3);
          diffuseColor.rgb *= mix(1.0, 0.85 + 0.25 * ribE, onEnd * ribAA * step(Nh.z, 0.0));
          // doors (at the +z end): two leaves, four locking bars
          float door = onEnd * step(0.0, Nh.z);
          float bars = (1.0 - smoothstep(0.03, 0.03 + fwh.x, abs(abs(abs(lx) - 0.6) - 0.22))) * step(0.25, ly) * step(ly, 2.35);
          float split = 1.0 - smoothstep(0.015, 0.015 + fwh.x, abs(lx));
          diffuseColor.rgb *= 1.0 - door * max(bars * 0.45, split * 0.6);
          // the frame: top and bottom rails, corner posts, darker and scuffed
          float frame = max(max(1.0 - smoothstep(0.12, 0.12 + fwh.y, ly), smoothstep(2.46 - fwh.y, 2.46, ly)), max(step(5.92, abs(lz)) * onSide, step(1.08, abs(lx)) * onEnd));
          diffuseColor.rgb *= 1.0 - 0.3 * frame;
          float corner = step(5.85, abs(lz)) * max(1.0 - step(0.3, ly), step(2.3, ly));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.075, 0.07), corner * 0.8);
          // a faded panel and rust weeping down from the roof seam
          diffuseColor.rgb *= 0.82 + 0.3 * cid;
          float weep = smoothstep(0.62, 0.85, vnoise(vec2(lz * 2.0 + cid * 40.0, 0.0))) * smoothstep(0.6, 2.5, ly);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.15, 0.07), weep * 0.35);
          // a white company mark on some sides
          float logo = onSide * step(0.55, cid) * step(abs(lz - 1.0), 2.2) * step(abs(ly - 1.45), 0.32) * step(0.45, vnoise(vec2(lz * 3.0, ly * 6.0) + cid * 9.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75), logo * ribAA);
          roughnessFactor = 0.6; metalnessFactor = 0.25;
        } else if (vPart < 3.5) {
          // the apron: worn concrete slabs, container bays and lanes painted on
          if (Nh.y > 0.7) {
            vec2 q = vWPos.xz;
            diffuseColor.rgb = vec3(0.30, 0.295, 0.285) * (0.82 + 0.18 * vnoise(q * 0.15) + 0.08 * vnoise(q * 1.7)) * (0.93 + 0.1 * hash21(floor(q / vec2(6.0, 6.3))));
            vec2 sj = abs(fract(q / vec2(6.0, 6.3) + 0.5) - 0.5) * vec2(6.0, 6.3);
            diffuseColor.rgb *= 1.0 - 0.12 * max(1.0 - smoothstep(0.02, 0.02 + fwh.x, sj.x), 1.0 - smoothstep(0.02, 0.02 + fwh.y, sj.y)) * (1.0 - smoothstep(0.05, 0.15, fwh.x));
            float bayL = (1.0 - smoothstep(0.06, 0.06 + fwh.y, abs(mod(q.y - 1850.0 + 6.3, 12.6) - 6.3 - 6.2) )) * step(q.x, ${(SEA_X - 4.0).toFixed(1)}) * step(${(SEA_X - 20.5).toFixed(1)}, q.x);
            float lane = (1.0 - smoothstep(0.08, 0.08 + fwh.x, abs(q.x - ${(SEA_X - 28.0).toFixed(1)}))) * step(0.5, fract(q.y / 6.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.74, 0.70), bayL * 0.8);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.62, 0.10), lane * 0.85);
            diffuseColor.rgb *= 1.0 - 0.25 * smoothstep(0.55, 0.8, vnoise(q * 0.05 + 3.0));     // oil and tyre grime
          }
          roughnessFactor = 0.85; metalnessFactor = 0.0;
        } else {
          // crane steel: painted, a little chalky, grime on the undersides; the cab has its glass
          diffuseColor.rgb *= 0.9 + 0.12 * vnoise(vWPos.xy * vec2(0.4, 0.15) + vWPos.z * 0.3);
          diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(-0.6, 0.3, Nh.y));
          roughnessFactor = 0.55; metalnessFactor = 0.2;
          if (vPart > 4.5) {
            float gl = step(abs(Nh.y), 0.5) * smoothstep(54.9, 55.0, vWPos.y) * (1.0 - smoothstep(56.4, 56.5, vWPos.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04, 0.06, 0.07), gl); roughnessFactor = mix(roughnessFactor, 0.06, gl);
            totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * gl * uNight * 0.8;
          }
        }
      }`;


/** The name boards over the pier sheds' street doors: painted lettering on a cream board, lit after dark. */
function pierBoards(boards) {
  const W = 512, Hh = 96, cv = document.createElement('canvas'); cv.width = W; cv.height = Hh * boards.length;
  const g = cv.getContext('2d');
  boards.forEach((b, i) => {
    const y0 = i * Hh;
    g.fillStyle = '#d9ceaa'; g.fillRect(0, y0, W, Hh);
    g.strokeStyle = '#25483b'; g.lineWidth = 6; g.strokeRect(8, y0 + 8, W - 16, Hh - 16);
    g.fillStyle = '#1f3d32'; g.font = 'bold 60px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('PIER ' + b.n, W / 2, y0 + Hh / 2 + 3);
  });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mat = patch(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }), {
    frag: `totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.55;`, key: 'pierboard',
  });
  const grp = new THREE.Group();
  boards.forEach((b, i) => {
    const geo = new THREE.PlaneGeometry(b.w, 1.5); const uv = geo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - (i + 1 - uv.getY(k)) / boards.length);
    const m = new THREE.Mesh(geo, mat); m.position.set(b.x, b.y, b.z); m.rotation.y = Math.PI / 2; grp.add(m);
  });
  return grp;
}

// ---------- waterfront: piers, sheds, the great wheel, cranes ----------
function createWaterfront(glows) {
  const mb = new MB({ color: 3, part: 1 });
  const R = rng(5);
  // seawall promenade edge + railing
  mb.set('color', 0.27, 0.265, 0.25);
  mb.box(SEA_X, 1.2, 380, 6, 4.4, 2760);                              // runs on to meet the promenade: only a low step shows
  // the tide line: a band of weed and wet stain where the bay laps the wall
  mb.set('color', 0.055, 0.07, 0.05);
  mb.box(SEA_X - 3.02, 0.35, 380, 0.06, 1.3, 2760);
  mb.set('color', 0.12, 0.13, 0.14);
  mb.box(SEA_X - 2.6, 4.0, 380, 0.08, 0.08, 2740);
  for (let z = -980; z < 1740; z += 4) mb.box(SEA_X - 2.6, 3.7, z, 0.07, 1.0, 0.07);
  // stainless cable infill between the posts, and a bottom rail
  mb.set('color', 0.42, 0.43, 0.44);
  for (let k = 0; k < 6; k++) mb.box(SEA_X - 2.6, 3.52 + k * 0.08, 380, 0.012, 0.012, 2740);
  mb.set('color', 0.12, 0.13, 0.14);
  mb.box(SEA_X - 2.6, 3.43, 380, 0.05, 0.05, 2740);
  const piers = [[-640, 34, 0], [-250, 30, 1], [120, 36, 2], [470, 34, 1], [700, 30, 0], [WHEEL.z, 30, 3], [1130, 38, 2], [1380, 34, 0]];
  // the piers are numbered as on the real waterfront, falling from north to south (the wheel stands on 57)
  const PIER_NO = { [-640]: 70, [-250]: 69, 120: 66, 470: 62, 700: 59, [WHEEL.z]: 57, 1130: 55, 1380: 54 }, boards = [];
  for (const [z, w, kind] of piers) {
    const len = kind === 3 ? 132 : lerp(95, 150, R()), x1 = SEA_X - 2, x0 = x1 - len;
    mb.set('color', 0.20, 0.17, 0.14);
    mb.box((x0 + x1) / 2, 2.3, z, len, 1.0, w);
    // a timber pier stands on a forest of creosoted piles: a bent every 4.5 m, a pile every 3 m or so across it, each
    // bent capped by a beam under the deck. Below the tide line the wood is dark and slimed green-black with weed
    const nAcross = Math.max(3, Math.round((w - 2.4) / 3.1) + 1);
    for (let x = x0 + 2; x < x1; x += 4.5) {
      for (let i = 0; i < nAcross; i++) {
        const dz = -w / 2 + 1.2 + (w - 2.4) * i / (nAcross - 1), jx = (R() - 0.5) * 0.35, r = 0.26 + R() * 0.06;
        mb.set('color', 0.045, 0.05, 0.035); mb.tube([x + jx, -6, z + dz], [x + jx, 0.7 + R() * 0.3, z + dz], r, 6);
        mb.set('color', 0.10, 0.085, 0.07); mb.tube([x + jx, 0.7, z + dz], [x + jx, 1.85, z + dz], r * 0.97, 6);
      }
      mb.set('color', 0.085, 0.072, 0.06); mb.box(x, 1.7, z, 0.45, 0.4, w - 1.2);
    }
    // the open faces: fender piles stand proud of the deck edge every 2.4 m from the mud to above the curb, tied by two
    // horizontal wales; a weathered fascia board hides the deck's raw edge behind them, and a dark band of weed and
    // wet marks where the tide reaches up each fender
    const faces = [[0, -1], [0, 1], [1, 0]];
    for (const [ax, s] of faces) {
      const L = ax ? w : len, n = Math.floor((L - 1) / 2.4);
      const at = (u, off) => (ax ? [x0 - off, z - w / 2 + u] : [x0 + u, z + s * (w / 2 + off)]);
      mb.set('color', 0.16, 0.135, 0.11);
      const fc = at(L / 2, 0.06); mb.box(fc[0], 2.25, fc[1], ax ? 0.1 : L, 0.95, ax ? L : 0.1);
      for (let k = 0; k <= n; k++) {
        const u = 0.5 + (L - 1) * k / n, [px, pz] = at(u, 0.32), r = 0.17 + R() * 0.03, top = 3.15 + R() * 0.25;
        mb.set('color', 0.04, 0.045, 0.032); mb.tube([px, -4, pz], [px, 0.95 + R() * 0.25, pz], r, 6);
        mb.set('color', 0.13, 0.11, 0.09); mb.tube([px, 0.95, pz], [px, top, pz], r * 0.98, 6);
      }
      for (const [y, hh] of [[2.5, 0.3], [1.15, 0.26]]) {
        const [wx, wz] = at(L / 2, 0.55); mb.set('color', y > 2 ? 0.17 : 0.07, y > 2 ? 0.145 : 0.065, y > 2 ? 0.115 : 0.05);
        mb.box(wx, y, wz, ax ? 0.22 : L, hh, ax ? L : 0.22);
      }
    }
    addCollider(x0, z - w / 2, x1, z + w / 2, kind === 3 ? 2.8 : 13.5);
    // deck edge: a timber curb, railing posts and a top rail round the three open sides; iron bollards for mooring
    mb.set('color', 0.15, 0.125, 0.10);
    for (const sz of [-1, 1]) {
      const ez = z + sz * (w / 2 - 0.25);
      mb.box((x0 + x1) / 2, 2.95, ez, len, 0.3, 0.3);
      mb.box((x0 + x1) / 2, 3.95, ez, len, 0.1, 0.12);
      for (let x = x0 + 0.5; x < x1; x += 2.5) mb.box(x, 3.4, ez, 0.12, 1.0, 0.12);
    }
    mb.box(x0 + 0.25, 3.95, z, 0.12, 0.1, w);
    for (let dz = -w / 2 + 0.5; dz < w / 2; dz += 2.5) mb.box(x0 + 0.25, 3.4, z + dz, 0.12, 1.0, 0.12);
    mb.set('color', 0.06, 0.06, 0.065);
    for (let x = x0 + 8; x < x1 - 4; x += 16) for (const sz of [-1, 1]) { mb.box(x, 3.05, z + sz * (w / 2 - 1.1), 0.45, 0.5, 0.45); mb.box(x, 3.35, z + sz * (w / 2 - 1.1), 0.6, 0.12, 0.6); }
    if (kind === 3) continue;
    // pier shed with clerestory roof
    const sw = w - 9, sx0 = x0 + 6, sx1 = x1 - 14, wallH = 7.5;
    const wallC = [[0.62, 0.58, 0.48], [0.50, 0.22, 0.16], [0.36, 0.44, 0.46]][kind];
    mb.set('color', ...wallC);
    const pts = [[sx0, z - sw / 2], [sx1, z - sw / 2], [sx1, z], [sx1, z + sw / 2], [sx0, z + sw / 2], [sx0, z]].reverse();      // wound so the walls face out
    mb.prism(pts, 2.8, (x, zz) => (Math.abs(zz - z) < 0.01 ? 2.8 + wallH + 4.5 : 2.8 + wallH), { cap: false });
    mb.set('color', 0.16, 0.22, 0.20);
    const rq = (a, b, c, d) => mb.quadN(d, c, b, a, null);      // wound to face up and out
    rq([sx0 - 0.6, 2.6 + wallH, z - sw / 2 - 0.6], [sx1 + 0.6, 2.6 + wallH, z - sw / 2 - 0.6], [sx1 + 0.6, 2.8 + wallH + 4.5, z], [sx0 - 0.6, 2.8 + wallH + 4.5, z]);
    rq([sx0 - 0.6, 2.6 + wallH, z + sw / 2 + 0.6], [sx0 - 0.6, 2.8 + wallH + 4.5, z], [sx1 + 0.6, 2.8 + wallH + 4.5, z], [sx1 + 0.6, 2.6 + wallH, z + sw / 2 + 0.6]);
    // standing seams down the copper roof, a ridge vent along the top
    mb.set('color', 0.12, 0.17, 0.155);
    for (let x = sx0; x <= sx1 + 0.01; x += 1.5) for (const sz of [-1, 1]) mb.tube([x, 2.72 + wallH, z + sz * (sw / 2 + 0.6)], [x, 2.94 + wallH + 4.5, z], 0.07, 4);
    mb.set('color', 0.20, 0.25, 0.23);
    mb.box((sx0 + sx1) / 2, 2.8 + wallH + 5.1, z, (sx1 - sx0) * 0.8, 1.2, 2.4);
    mb.set('color', 0.08, 0.09, 0.09);
    mb.box((sx0 + sx1) / 2, 2.8 + wallH + 4.9, z, (sx1 - sx0) * 0.8 - 0.4, 0.7, 2.5);
    // the long walls: pilasters every six metres, a clerestory band of small-paned windows, and big roll-up doors
    const trimC = wallC.map((c) => c * 0.62), doorC = [0.30, 0.32, 0.30];
    for (const sz of [-1, 1]) {
      const wz = z + sz * (sw / 2);
      mb.set('color', ...trimC);
      for (let x = sx0; x <= sx1 + 0.01; x += 6) mb.box(x, 2.8 + wallH / 2, wz + sz * 0.2, 0.6, wallH, 0.4);
      mb.box((sx0 + sx1) / 2, 2.8 + wallH - 0.2, wz + sz * 0.25, sx1 - sx0 + 0.6, 0.4, 0.5);   // cornice
      mb.box((sx0 + sx1) / 2, 3.0, wz + sz * 0.22, sx1 - sx0 + 0.6, 0.4, 0.44);                // plinth
      for (let x = sx0 + 3, i = 0; x < sx1 - 2; x += 6, i++) {
        if (i % 4 === 1) {                                   // roll-up door, ribbed
          mb.set('color', ...doorC);
          mb.box(x, 2.8 + 2.4, wz + sz * 0.06, 4.2, 4.8, 0.1);
          mb.set('color', 0.22, 0.24, 0.22);
          for (let k = 0; k < 8; k++) mb.box(x, 3.1 + k * 0.6, wz + sz * 0.12, 4.2, 0.05, 0.04);
        }
        mb.set('color', 0.05, 0.065, 0.075);                 // upper windows, dark glass split by mullions
        mb.box(x, 2.8 + wallH - 1.9, wz + sz * 0.06, 4.4, 1.6, 0.08);
        mb.set('color', ...trimC);
        for (const dx of [-1.1, 0, 1.1]) mb.box(x + dx, 2.8 + wallH - 1.9, wz + sz * 0.11, 0.08, 1.6, 0.06);
        mb.box(x, 2.8 + wallH - 1.9, wz + sz * 0.11, 4.4, 0.08, 0.06);
      }
    }
    // the street end: a parapet gable with a lit name board over a wide door
    mb.set('color', ...trimC);
    mb.box(sx1 + 0.25, 2.8 + wallH + 2.6, z, 0.5, 5.4, sw * 0.55);
    mb.set('color', 0.85, 0.80, 0.62);
    mb.box(sx1 + 0.55, 2.8 + wallH + 1.4, z, 0.12, 1.5, sw * 0.42);
    mb.set('color', ...doorC);
    mb.box(sx1 + 0.06, 2.8 + 2.7, z, 0.1, 5.4, 7.0);
    boards.push({ x: sx1 + 0.62, y: 2.8 + wallH + 1.4, z, w: sw * 0.42, n: PIER_NO[z] });
    glows.push({ p: [sx1 + 1.4, 2.8 + wallH + 1.4, z], c: [4, 3.4, 2.2], s: 2.2 });
    for (let x = sx0 + 6; x < sx1; x += 12) glows.push({ p: [x, 2.8 + wallH - 0.6, z + sw / 2 + 0.5], c: [3.5, 2.6, 1.5], s: 1.1 }, { p: [x, 2.8 + wallH - 0.6, z - sw / 2 - 0.5], c: [3.5, 2.6, 1.5], s: 1.1 });
  }
  // container cranes at the south harbour: ship-to-shore gantries, each a braced portal frame on rail bogies, a
  // twin-girder boom over the water with its trolley and cab, an A-frame apex with fore- and backstays, and the
  // machinery house at the back
  const CR = [0.72, 0.22, 0.07];
  for (let i = 0; i < 6; i++) {
    const z = 1880 + i * 95, x = SEA_X - 28;
    mb.set('part', 4).set('color', ...CR);
    for (const dx of [-12, 12]) for (const dz of [-9, 9]) mb.box(x + dx, 29, z + dz, 1.6, 54, 1.6);
    for (const dz of [-9, 9]) {
      mb.box(x, 56, z + dz, 26, 2.2, 1.6); mb.box(x, 30, z + dz, 26, 1.2, 1.2);
      // sill beam and bogies on the rails
      mb.box(x - 12, 2.9, z + dz, 2.2, 1.4, 7); mb.box(x + 12, 2.9, z + dz, 2.2, 1.4, 7);
      mb.set('color', 0.12, 0.12, 0.12);
      for (const ex of [-12, 12]) for (const ez of [-2.6, 2.6]) mb.box(x + ex, 2.15, z + dz + ez, 1.4, 0.7, 1.6);
      mb.set('color', ...CR);
      // X-bracing in the side frames
      mb.tube([x - 11.2, 31, z + dz], [x + 11.2, 55, z + dz], 0.28, 5); mb.tube([x + 11.2, 31, z + dz], [x - 11.2, 55, z + dz], 0.28, 5);
    }
    for (const dx of [-12, 12]) { mb.box(x + dx, 56, z, 1.6, 2.2, 18); mb.box(x + dx, 30, z, 1.2, 1.2, 18); mb.tube([x + dx, 31, z - 8.2], [x + dx, 55, z + 8.2], 0.24, 5); }
    // the boom: two box girders with cross ties and a walkway between
    for (const bz of [-1.9, 1.9]) mb.box(x - 26, 60, z + bz, 96, 3, 0.9);
    for (let bx = -72; bx <= 20; bx += 6) mb.box(x + bx, 61.3, z, 0.5, 0.4, 3.0);
    mb.set('color', 0.3, 0.3, 0.3); mb.box(x - 26, 58.6, z, 96, 0.15, 2.9);
    // A-frame apex and its stays
    mb.set('color', ...CR);
    for (const bz of [-1.9, 1.9]) { mb.tube([x - 14, 61.5, z + bz], [x - 6, 88, z], 0.6, 6); mb.tube([x + 2, 61.5, z + bz], [x - 6, 88, z], 0.6, 6); }
    mb.box(x - 6, 88, z, 2.2, 1.4, 2.2);
    for (const bz of [-1.9, 1.9]) { mb.tube([x - 6, 88, z], [x - 70, 61.5, z + bz], 0.22, 5); mb.tube([x - 6, 88, z], [x - 40, 61.5, z + bz], 0.18, 5); mb.tube([x - 6, 88, z], [x + 20, 61.5, z + bz], 0.22, 5); }
    // machinery house on the back of the boom, and the trolley with the operator's cab hung under it
    mb.set('color', 0.86, 0.85, 0.82); mb.box(x + 13, 64.2, z, 14, 5, 7.5);
    mb.set('color', ...CR); mb.box(x - 38, 58.0, z, 5, 1.6, 5);
    mb.set('part', 5).set('color', 0.86, 0.85, 0.82); mb.box(x - 37, 55.6, z + 1.6, 3.2, 2.8, 2.8);
    // the spreader hanging on its ropes over the apron
    mb.set('part', 4).set('color', 0.2, 0.2, 0.2);
    for (const rz of [-1.2, 1.2]) mb.tube([x - 38, 57.2, z + rz], [x - 38, 22, z + rz], 0.05, 4);
    mb.set('color', 0.75, 0.6, 0.1); mb.box(x - 38, 21.6, z, 2.6, 0.8, 12.4);
    glows.push({ p: [x - 6, 89, z], c: [6, 0.8, 0.5], s: 3, blink: 1 }, { p: [x - 72, 62, z], c: [6, 0.8, 0.5], s: 2.5, blink: 2 });
    for (let k = 0; k < 4; k++) glows.push({ p: [x - 50 + k * 22, 58, z], c: [4, 3.8, 3.2], s: 2.2 });
  }
  mb.set('part', 3).set('color', 0.25, 0.24, 0.23);
  mb.box(SEA_X - 40, 2.0, 2180, 84, 3.6, 700);                         // container apron
  // crane rails along the apron
  mb.set('part', 4).set('color', 0.16, 0.15, 0.14);
  for (const rx of [SEA_X - 40, SEA_X - 16]) mb.box(rx, 3.86, 2180, 0.35, 0.12, 700);
  const CC = [[0.55, 0.14, 0.10], [0.12, 0.28, 0.42], [0.16, 0.36, 0.24], [0.6, 0.45, 0.12], [0.45, 0.45, 0.46], [0.75, 0.74, 0.70], [0.48, 0.10, 0.22]];
  mb.set('part', 2);
  for (let i = 0; i < 260; i++) {
    const x = SEA_X - 6 - Math.floor(R() * 5) * 3.0, z = 1850 + Math.floor(R() * 52) * 12.6, n = 1 + Math.floor(R() * 4);
    for (let k = 0; k < n; k++) { mb.set('color', ...CC[Math.floor(R() * CC.length)]); mb.box(x, 5.1 + k * 2.6, z, 2.5, 2.6, 12.2); }
  }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.1 }), {
    vertPars: `attribute float part; varying float vPart;`, vert: `vPart = part;`, fragPars: `varying float vPart;`,
    frag: /* glsl */ `
      if (vPart < 1.5) diffuseColor.rgb *= 0.78 + 0.35 * vnoise(vWPos.xz * 0.5 + vWPos.y * 0.7);
      vec3 Nw = normalize(vWNrm);
      // the seawall's top is the outer strip of the promenade: the same stone pavers, then a granite coping at the edge
      if (vWPos.x > ${(SEA_X - 3.1).toFixed(1)} && vWPos.x < ${(SEA_X + 3.1).toFixed(1)} && vWPos.y > 2.0 && vWPos.y < 3.45 && vWPos.z > -1000.0 && vWPos.z < 1760.0) {
        vec2 fwq = fwidth(vWPos.xz) + 1e-5;
        if (Nw.y > 0.7) {
          vec2 pq = vec2(vWPos.x + 0.45 * step(0.5, fract(vWPos.z / 1.8)), vWPos.z);
          vec2 jd = abs(fract(pq / 0.9 + 0.5) - 0.5) * 0.9;
          float pj = max(1.0 - smoothstep(0.011, 0.011 + fwq.x * 1.5, jd.x), 1.0 - smoothstep(0.011, 0.011 + fwq.y * 1.5, jd.y));
          vec2 cid = floor(pq / 0.9);
          vec3 pv = paverStone(vWPos.xz, cid, (fract(pq / 0.9) - 0.5) * 0.9, max(fwq.x, fwq.y), pj, normal, roughnessFactor);
          pv *= 0.88 + 0.24 * vnoise(vWPos.xz * vec2(0.09, 0.03) + 4.0);
          // coping: long dressed granite blocks along the wall's lip, paler, with their own joints
          float cop = 1.0 - smoothstep(${(SEA_X - 2.25).toFixed(2)} - fwq.x, ${(SEA_X - 2.25).toFixed(2)} + fwq.x, vWPos.x);
          float cj = 1.0 - smoothstep(0.008, 0.008 + fwq.y * 1.5, abs(fract(vWPos.z / 1.6 + 0.5) - 0.5) * 1.6);
          vec3 cc = vec3(0.36, 0.35, 0.33) * (0.9 + 0.2 * hash21(vec2(floor(vWPos.z / 1.6), 5.0))) * (1.0 - 0.45 * cj);
          cc *= 0.8 + 0.2 * smoothstep(${(SEA_X - 3.0).toFixed(1)}, ${(SEA_X - 2.6).toFixed(1)}, vWPos.x);   // spray-darkened outer edge
          diffuseColor.rgb = mix(pv, cc, cop);
          roughnessFactor = mix(roughnessFactor, 0.85, cop); metalnessFactor = 0.0;
        } else if (Nw.x > 0.7) {
          // the low step up from the promenade: a granite kerb face, coursed
          float cj = 1.0 - smoothstep(0.008, 0.008 + fwq.y * 1.5, abs(fract(vWPos.z / 1.6 + 0.5) - 0.5) * 1.6);
          diffuseColor.rgb = vec3(0.26, 0.255, 0.24) * (0.85 + 0.25 * hash21(vec2(floor(vWPos.z / 1.6), 9.0))) * (1.0 - 0.45 * cj);
          metalnessFactor = 0.0;
        }
      }
      ${HARBOUR_GLSL}
      if (vPart < 1.5 && abs(Nw.y) < 0.3 && vWPos.x < ${(SEA_X - 6).toFixed(1)} && vWPos.y > 3.0 && vWPos.y < 15.0 && diffuseColor.g > 0.14) {
        float u = abs(Nw.x) > 0.5 ? vWPos.z : vWPos.x;
        diffuseColor.rgb *= 0.88 + 0.12 * step(0.5, fract(u * 2.2));                 // board-and-batten siding
        float win = step(0.30, fract(u / 4.4)) * step(fract(u / 4.4), 0.70) * step(6.2, vWPos.y) * step(vWPos.y, 8.6);
        float door = step(0.2, fract(u / 13.2)) * step(fract(u / 13.2), 0.42) * step(vWPos.y, 6.0);
        // old industrial sash: small panes in a painted frame, a few panes dull or patched, the door planked
        float wu = fract(u / 4.4), wpx = fwidth(u) + 1e-4;
        float paneU = abs(fract((wu - 0.30) / 0.4 * 4.0) - 0.5) * 0.4 * 4.4 / 4.0, paneV = abs(fract((vWPos.y - 6.2) / 2.4 * 3.0) - 0.5) * 0.8;
        float bar = max(1.0 - smoothstep(0.04, 0.04 + wpx, 0.55 * 0.5 - paneU), 1.0 - smoothstep(0.04, 0.04 + wpx, 0.4 - paneV));
        float edge = max(1.0 - smoothstep(0.08, 0.08 + wpx, min(wu - 0.30, 0.70 - wu) * 4.4), 1.0 - smoothstep(0.08, 0.08 + wpx, min(vWPos.y - 6.2, 8.6 - vWPos.y)));
        float frameW = win * max(bar, edge);
        float pid = hash21(vec2(floor(u / 4.4 * 4.0), floor((vWPos.y - 6.2) / 0.8)) + 3.0);
        vec3 glassC = mix(vec3(0.05, 0.06, 0.07), vec3(0.16, 0.17, 0.16), step(0.86, pid));
        vec3 wallBase = diffuseColor.rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, glassC, win);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.78, 0.72) * 0.85, frameW);
        vec3 plank = vec3(0.20, 0.15, 0.11) * (0.8 + 0.3 * step(0.5, fract(u * 4.0))) * (1.0 - 0.3 * (1.0 - smoothstep(0.04, 0.04 + wpx, abs(fract((fract(u / 13.2) - 0.2) / 0.22 * 2.0) - 0.5) * 0.22 * 13.2 / 2.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb, plank, door * (1.0 - win));
        win *= 1.0 - frameW;
        roughnessFactor = mix(roughnessFactor, 0.15, win);
        totalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * win * uNight * 0.7 * step(0.4, vnoise(vec2(floor(u / 4.4), 3.0)));
      }`,
  });
  const mesh = new THREE.Mesh(mb.build(), mat); mesh.castShadow = mesh.receiveShadow = true;
  mesh.add(pierBoards(boards));

  // ---- the great wheel ----
  const wb = new MB({ color: 3 });
  const RW = 25, HUB = 31;
  wb.set('color', 0.86, 0.86, 0.84);
  for (const dz of [-1.3, 1.3]) {
    for (let i = 0; i < 48; i++) {
      const a0 = i / 48 * Math.PI * 2, a1 = (i + 1) / 48 * Math.PI * 2;
      wb.tube([Math.cos(a0) * RW, Math.sin(a0) * RW, dz], [Math.cos(a1) * RW, Math.sin(a1) * RW, dz], 0.22, 5);
      wb.tube([Math.cos(a0) * (RW - 2.6), Math.sin(a0) * (RW - 2.6), dz], [Math.cos(a1) * (RW - 2.6), Math.sin(a1) * (RW - 2.6), dz], 0.12, 4);
    }
    for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; wb.tube([0, 0, dz * 0.4], [Math.cos(a) * RW, Math.sin(a) * RW, dz], 0.07, 4); }
  }
  for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; wb.tube([Math.cos(a) * RW, Math.sin(a) * RW, -1.3], [Math.cos(a + 0.065) * (RW - 2.6), Math.sin(a + 0.065) * (RW - 2.6), 1.3], 0.06, 3); }
  wb.tube([0, 0, -2.4], [0, 0, 2.4], 1.1, 12);
  const wheelMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3 }), {
    frag: `
      // the boarding station's glazed walls, lit inside after dark
      vec3 bn = normalize(vWNrm);
      float stn = step(length(vWPos.xz - vec2(${WHEEL.x.toFixed(1)}, ${WHEEL.z.toFixed(1)})), 11.5) * step(abs(bn.y), 0.5) * smoothstep(3.1, 3.15, vWPos.y) * (1.0 - smoothstep(4.85, 4.9, vWPos.y));
      stn *= 1.0 - step(0.88, fract((vWPos.x + vWPos.z) / 1.8));
      if (stn > 0.5) { diffuseColor.rgb = vec3(0.05, 0.07, 0.085); roughnessFactor = 0.05; metalnessFactor = 0.3; totalEmissiveRadiance += vec3(1.0, 0.86, 0.65) * uNight * 0.6; }
      else totalEmissiveRadiance += diffuseColor.rgb * (0.5 + 0.5 * cos(6.2831 * (uTime * 0.05 + vec3(0.0, 0.33, 0.67)))) * uNight * 1.1 * step(4.0, vWPos.y);`,
  });
  const wheel = new THREE.Mesh(wb.build(), wheelMat); wheel.castShadow = true;
  // gondolas: rounded glass capsules hung from a pivot arm, a white roof and a dark floor
  const gb = new MB({ color: 3 });
  gb.set('color', 0.88, 0.89, 0.90);
  gb.matrix(new THREE.Matrix4().makeScale(1.0, 1.0, 0.82).setPosition(0, -2.2, 0));
  gb.lathe([[0.0, -1.05], [0.75, -1.02], [1.05, -0.85], [1.22, -0.45], [1.25, 0.1], [1.18, 0.6], [0.95, 0.92], [0.5, 1.05], [0.0, 1.08]], 20);
  gb.matrix(null);
  gb.tube([0, 0, -0.95], [0, -1.15, -0.95], 0.09, 6); gb.tube([0, 0, 0.95], [0, -1.15, 0.95], 0.09, 6); gb.tube([0, 0, -1.0], [0, 0, 1.0], 0.12, 6);
  const gondGeo = gb.build();
  const gondMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.4 }), {
    vertPars: `varying vec3 vGL;`, vert: `vGL = position;`, fragPars: `varying vec3 vGL;`,
    frag: `
      float gy = vGL.y + 2.2, ga = atan(vGL.z / 0.82, vGL.x);
      float gpx = fwidth(gy) + 1e-4;
      float band = smoothstep(-0.55, -0.55 + gpx, gy) * (1.0 - smoothstep(0.62 - gpx, 0.62, gy)) * step(abs(vGL.z), 1.2);
      float mull = 1.0 - smoothstep(0.03, 0.03 + fwidth(ga) * 1.5, abs(fract(ga / 0.785 + 0.5) - 0.5) * 0.785);
      float glassG = band * (1.0 - mull);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.07, 0.09), glassG);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.12, 0.13), (1.0 - smoothstep(-0.9, -0.8, gy)) * step(gy, -0.5));
      roughnessFactor = mix(roughnessFactor, 0.05, glassG); metalnessFactor = mix(metalnessFactor, 0.2, glassG);
      totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * glassG * uNight * 0.9;`,
    key: 'gondola2',
  });
  const gond = new THREE.InstancedMesh(gondGeo, gondMat, 24); gond.castShadow = true; gond.frustumCulled = false;
  const sb = new MB({ color: 3 });
  sb.set('color', 0.86, 0.86, 0.84);
  for (const dz of [-3.2, 3.2]) for (const dx of [-13, 13]) sb.tube([dx, 0, dz * 1.6], [0, HUB, dz * 0.8], 0.5, 8, 0.4);
  sb.box(0, 1.2, 0, 20, 2.4, 9);
  // the boarding deck on the station roof (the gondolas come down to it), with a rail round it
  sb.set('color', 0.30, 0.31, 0.33); sb.box(0, 2.48, 0, 20.4, 0.16, 9.4);
  sb.set('color', 0.86, 0.86, 0.84);
  for (const [ax, az, bx, bz] of [[-10, -4.6, 10, -4.6], [-10, 4.6, -3, 4.6], [3, 4.6, 10, 4.6], [-10, -4.6, -10, 4.6], [10, -4.6, 10, 4.6]]) { sb.tube([ax, 3.55, az], [bx, 3.55, bz], 0.05, 5); for (let k = 0; k <= 6; k++) { const t = k / 6; sb.tube([ax + (bx - ax) * t, 2.56, az + (bz - az) * t], [ax + (bx - ax) * t, 3.55, az + (bz - az) * t], 0.035, 4); } }
  const support = new THREE.Mesh(sb.build(), wheelMat); support.castShadow = true;
  const wg = new THREE.Group();
  wg.position.set(WHEEL.x, 2.8, WHEEL.z);
  wheel.position.y = HUB; wg.add(support, wheel, gond);
  // LED rim as light sprites that ride with the wheel
  const rim = [];
  for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; const c = new THREE.Color().setHSL(i / 72, 1, 0.55); rim.push({ p: [Math.cos(a) * RW, Math.sin(a) * RW, 1.5], c: [c.r * 5, c.g * 5, c.b * 5], s: 1.5 }); }
  const rimGlow = makeGlows(rim); wheel.add(rimGlow);
  const tmp = M4();
  const update = (t) => {
    const a = t * 0.07;
    wheel.rotation.z = a;
    for (let i = 0; i < 24; i++) { const b = a + i / 24 * Math.PI * 2; tmp.makeTranslation(Math.cos(b) * RW, HUB + Math.sin(b) * RW, 0); gond.setMatrixAt(i, tmp); }
    gond.instanceMatrix.needsUpdate = true;
  };
  const grp = new THREE.Group(); grp.add(mesh, wg);
  return { group: grp, update };
}

// ---------- ferry ----------
function createFerry() {
  // a double-ended car ferry: green hull, white decks; open car deck below, a band of saloon windows above it, the
  // upper deck, and a pilot house at each end. Detail lives in object space (vLoc), so it rides with the boat.
  const mb = new MB({ color: 3, part: 1 });
  const hull = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20, x = (t - 0.5) * 104, w = 11 * Math.pow(Math.sin(Math.PI * Math.min(Math.max(t, 0.02), 0.98)), 0.38); hull.push([x, w]); }
  const outline = [...hull.map(([x, w]) => [x, -w]), ...hull.slice().reverse().map(([x, w]) => [x, w])];
  const inset = (k, s) => outline.map(([x, z]) => [x * k, z * s]);
  mb.set('part', 1).set('color', 0.05, 0.16, 0.11); mb.prism(outline, -1, 2.2);
  mb.set('part', 0).set('color', 0.86, 0.86, 0.83); mb.prism(outline, 2.2, 6.2);
  mb.set('color', 0.84, 0.84, 0.81); mb.prism(inset(0.86, 0.92), 6.2, 9.4);
  mb.set('color', 0.88, 0.88, 0.85); mb.prism(inset(0.62, 0.8), 9.4, 12.2);
  mb.set('part', 1).set('color', 0.05, 0.16, 0.11); mb.prism(inset(0.63, 0.82), 12.2, 12.6);
  // pilot houses spanning the beam, with a sun visor roof, and a radar mast on each
  for (const x of [-28, 28]) {
    mb.set('part', 4).set('color', 0.86, 0.86, 0.83); mb.box(x, 14.4, 0, 6, 3.6, 15);
    mb.set('part', 0).set('color', 0.80, 0.80, 0.78); mb.box(x, 16.35, 0, 6.8, 0.3, 15.8);
    mb.set('part', 2).set('color', 0.85, 0.85, 0.83);
    mb.tube([x, 16.5, 0], [x, 20.5, 0], 0.12, 6); mb.tube([x, 19.6, -1.8], [x, 19.6, 1.8], 0.07, 5);
    mb.set('color', 0.15, 0.15, 0.16); mb.box(x, 20.1, 0, 0.3, 0.2, 2.6);
  }
  // stacks: white, a green band, a black cap
  for (const x of [-7, 7]) {
    mb.set('part', 3).set('color', 0.86, 0.86, 0.83); mb.tube([x, 12.4, 0], [x, 17.2, 0], 1.5, 14, 1.35);
    mb.set('color', 0.05, 0.16, 0.11); mb.tube([x, 17.2, 0], [x, 18.2, 0], 1.36, 14, 1.33);
    mb.set('color', 0.05, 0.05, 0.05); mb.tube([x, 18.2, 0], [x, 19.0, 0], 1.34, 14, 1.3);
  }
  // life-raft canisters along the upper deck edges
  mb.set('part', 2).set('color', 0.92, 0.92, 0.9);
  for (const sz of [-1, 1]) for (let x = -18; x <= 18; x += 4.5) { const z = sz * 7.3; mb.tube([x - 0.7, 12.95, z], [x + 0.7, 12.95, z], 0.42, 8); }
  // railings round each open deck edge: top rail, mid rail and posts
  const rail = (pts, y, k) => {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n], L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
      mb.tube([ax * k, y + 1.05, az * k], [bx * k, y + 1.05, bz * k], 0.045, 4);
      mb.tube([ax * k, y + 0.55, az * k], [bx * k, y + 0.55, bz * k], 0.03, 4);
      const np = Math.max(1, Math.round(L / 1.6));
      for (let j = 0; j < np; j++) { const t = j / np, px = (ax + (bx - ax) * t) * k, pz = (az + (bz - az) * t) * k; mb.tube([px, y, pz], [px, y + 1.05, pz], 0.035, 4); }
    }
  };
  mb.set('part', 2).set('color', 0.9, 0.9, 0.88);
  rail(outline, 6.2, 0.985); rail(inset(0.86, 0.92), 9.4, 0.985); rail(inset(0.63, 0.82), 12.6, 0.97);
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), {
    vertPars: `attribute float part; varying float vPart; varying vec3 vLoc; varying vec3 vLN;`,
    vert: `vPart = part; vLoc = position; vLN = normal;`,
    fragPars: `varying float vPart; varying vec3 vLoc; varying vec3 vLN;`,
    frag: /* glsl */ `
      vec3 L = vLoc, Nl = normalize(vLN);
      float side = 1.0 - step(0.6, abs(Nl.y));
      float px = max(fwidth(L.x), fwidth(L.y));
      float glass = 0.0, portal = 0.0;
      if (vPart < 0.5) {
        // car deck: wide open portals between the frames, the deck's dark interior behind
        float fx = fract(L.x / 7.4 + 0.5);
        portal = side * smoothstep(0.10, 0.10 + px / 7.4 * 1.5, fx) * (1.0 - smoothstep(0.90 - px / 7.4 * 1.5, 0.90, fx)) * smoothstep(2.8, 2.8 + px, L.y) * (1.0 - smoothstep(5.4 - px, 5.4, L.y));
        // the passenger saloon: one long band of big windows; the upper deck a shorter row
        float wB = smoothstep(6.95, 6.95 + px, L.y) * (1.0 - smoothstep(8.75 - px, 8.75, L.y));
        float mul = smoothstep(0.05, 0.05 + px / 2.4, fract(L.x / 2.4)) * (1.0 - smoothstep(0.95 - px / 2.4, 0.95, fract(L.x / 2.4)));
        float wU = smoothstep(10.0, 10.0 + px, L.y) * (1.0 - smoothstep(11.35 - px, 11.35, L.y)) * step(abs(L.x), 26.0);
        float mulU = smoothstep(0.12, 0.12 + px / 1.9, fract(L.x / 1.9)) * (1.0 - smoothstep(0.88 - px / 1.9, 0.88, fract(L.x / 1.9)));
        glass = side * max(wB * mul * step(abs(L.x), 40.0), wU * mulU);
        // plating: faint vertical seams, rust weeping from the portal corners, a shadow line under every deck lip
        float seam = (1.0 - smoothstep(0.0, 0.02 + px, abs(fract(L.x / 3.0) - 0.5) * 3.0 - 1.47)) * side;
        diffuseColor.rgb *= 1.0 - 0.06 * seam;
        float weep = side * smoothstep(0.55, 0.8, vnoise(vec2(L.x * 1.3, 0.0))) * smoothstep(5.4, 3.6, L.y) * step(2.3, L.y) * (1.0 - portal);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.30, 0.20), weep * 0.22 * (0.6 + 0.4 * vnoise(L.xy * vec2(2.0, 0.4))));
        float lip = side * (smoothstep(5.7, 6.2, L.y) * step(L.y, 6.2) + smoothstep(8.9, 9.4, L.y) * step(L.y, 9.4) + smoothstep(11.7, 12.2, L.y) * step(L.y, 12.2));
        diffuseColor.rgb *= 1.0 - 0.18 * lip;
        diffuseColor.rgb *= 0.94 + 0.06 * vnoise(L.xy * vec2(0.5, 2.0));
      } else if (vPart < 1.5) {
        // green hull: a dark boot-top at the waterline and a white rub rail along the sheer
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.05, 0.04), (1.0 - smoothstep(0.15, 0.25, L.y)) * step(L.y, 2.3) * side);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.86, 0.83), smoothstep(1.75, 1.8, L.y) * (1.0 - smoothstep(2.0, 2.05, L.y)) * side);
        diffuseColor.rgb *= 0.9 + 0.1 * vnoise(L.xy * vec2(0.3, 3.0));
        roughnessFactor = 0.45;
      } else if (vPart < 2.5) {
        metalnessFactor = 0.2; roughnessFactor = 0.4;
      } else if (vPart < 3.5) {
        roughnessFactor = 0.5;
      } else {
        // pilot house: wraparound windows, slightly raked
        glass = side * smoothstep(15.0, 15.0 + px, L.y) * (1.0 - smoothstep(16.0 - px, 16.0, L.y)) * smoothstep(0.06, 0.12, fract(L.z / 1.6 + L.x / 1.6));
      }
      // inside the car deck: rows of parked cars and trucks under strip lights, in the gloom
      vec3 inside = mix(vec3(0.018, 0.02, 0.022), vec3(0.045, 0.042, 0.04), smoothstep(2.8, 5.4, L.y));
      float cc = floor(L.x / 4.7 + 0.3), ch = hash21(vec2(cc, sign(L.z) * 3.0));
      float carTop = mix(4.05, 4.6, step(0.8, ch));
      float carF = smoothstep(0.08, 0.14, fract(L.x / 4.7 + 0.3)) * (1.0 - smoothstep(0.86, 0.92, fract(L.x / 4.7 + 0.3))) * step(L.y, carTop) * step(0.18, ch);
      vec3 carC = ch < 0.35 ? vec3(0.42, 0.42, 0.44) : ch < 0.5 ? vec3(0.04, 0.04, 0.045) : ch < 0.62 ? vec3(0.32, 0.05, 0.04) : ch < 0.72 ? vec3(0.06, 0.10, 0.20) : vec3(0.55, 0.55, 0.54);
      carC = mix(carC, vec3(0.03, 0.035, 0.04), smoothstep(carTop - 0.75, carTop - 0.6, L.y) * (1.0 - smoothstep(carTop - 0.15, carTop - 0.05, L.y)));   // its windows
      inside = mix(inside, carC * 0.55, carF);
      float strip = smoothstep(5.12, 5.16, L.y) * (1.0 - smoothstep(5.26, 5.3, L.y)) * step(0.5, fract(L.x / 2.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, inside, portal);
      roughnessFactor = mix(roughnessFactor, 0.95, portal);
      totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * portal * strip * mix(0.35, 1.2, uNight) + vec3(1.0, 0.9, 0.75) * portal * uNight * 0.10 * (1.0 - 0.8 * carF) * smoothstep(2.6, 5.4, L.y);   // lit from above: the cars stand dark against it
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.045, 0.055), glass);
      roughnessFactor = mix(roughnessFactor, 0.06, glass); metalnessFactor = mix(metalnessFactor, 0.35, glass);
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.6) * glass * uNight * 1.6 * (0.6 + 0.4 * step(0.3, hash21(vec2(floor(L.x / 2.4), floor(L.y / 3.0)))));`,
    key: 'ferry2',
  });
  const m = new THREE.Mesh(mb.build(), mat); m.castShadow = true;
  const lights = makeGlows([{ p: [0, 21, 0], c: [5, 5, 4.5], s: 2.5 }, { p: [-50, 7, 0], c: [0.5, 5, 1], s: 2 }, { p: [50, 7, 0], c: [5, 0.5, 0.4], s: 2 }]);
  m.add(lights);
  const update = (t) => {
    const period = 520, ph = (t % period) / period, k = ph < 0.5 ? ph * 2 : 2 - ph * 2, u = smoothstep(0.03, 0.97, k);
    m.position.set(lerp(-330, -3800, u), 0.2 + Math.sin(t * 0.6) * 0.12, lerp(1240, 500, u) + Math.sin(u * 3.1) * 240);
    m.rotation.y = 0.2;
    m.rotation.z = Math.sin(t * 0.5) * 0.008;
  };
  return { mesh: m, update };
}

// ---------- Kerry Park ----------
function createKerryPark() {
  const mb = new MB({ color: 3 });
  const z = KERRY.z + 9;
  mb.set('color', 0.30, 0.29, 0.27);
  const y0 = H(150, z);
  mb.box(150, y0 - 1.2, z - 4, 50, 3.0, 12);                      // viewing terrace
  mb.set('color', 0.10, 0.11, 0.12);
  mb.box(150, y0 + 1.35, z + 1.9, 50, 0.09, 0.09); mb.box(150, y0 + 0.8, z + 1.9, 50, 0.05, 0.05);
  for (let x = 125; x <= 175; x += 2) mb.box(x, y0 + 0.85, z + 1.9, 0.07, 1.1, 0.07);
  // the steel sculpture
  mb.set('color', 0.12, 0.10, 0.09);
  // two weathering-steel frames, each a slab with a square opening, one standing across the other's top
  const frame = (cx, cy, cz, w, h, t, ow, oh, alongZ) => {
    const b = (dx, dy, sw, sh) => alongZ ? mb.box(cx, cy + dy, cz + dx, t, sh, sw) : mb.box(cx + dx, cy + dy, cz, sw, sh, t);
    const side = (w - ow) / 2, top = (h - oh) / 2;
    b(-(ow + side) / 2, 0, side, h); b((ow + side) / 2, 0, side, h);
    b(0, (oh + top) / 2, ow, top); b(0, -(oh + top) / 2, ow, top);
  };
  mb.set('color', 0.15, 0.075, 0.045);
  mb.box(172, y0 + 0.36, z - 5, 3.6, 0.12, 0.9);                       // steel base plate
  frame(172, y0 + 2.5, z - 5, 3.2, 4.2, 0.32, 1.3, 1.7, false);
  frame(172.4, y0 + 5.65, z - 5, 2.6, 2.1, 0.32, 1.0, 0.8, true);
  // slatted park benches on cast-iron ends, facing the view
  for (const bx of [128, 140, 160]) {
    const base = new THREE.Matrix4().makeTranslation(bx, y0 + 0.3, z - 3);
    mb.matrix(base);
    for (let i = 0; i < 5; i++) { mb.set('color', 0.19 * (0.9 + 0.2 * ((i * 7) % 3) / 2), 0.11, 0.065); mb.box(0, 0.46, -0.20 + i * 0.1, 2.0, 0.03, 0.085); }
    for (let i = 0; i < 4; i++) { mb.matrix(base.clone().multiply(new THREE.Matrix4().makeRotationX(0.22).setPosition(0, 0.60 + i * 0.105, -0.27 - i * 0.022))); mb.box(0, 0, 0, 2.0, 0.085, 0.028); }
    mb.matrix(base); mb.set('color', 0.035, 0.035, 0.04);
    for (const x of [-0.92, 0, 0.92]) {
      mb.box(x, 0.22, 0.04, 0.05, 0.44, 0.05); mb.box(x, 0.22, -0.24, 0.05, 0.44, 0.05); mb.box(x, 0.44, -0.1, 0.05, 0.03, 0.5);
      mb.matrix(base.clone().multiply(new THREE.Matrix4().makeRotationX(0.22).setPosition(x, 0.75, -0.33))); mb.box(0, 0, 0, 0.05, 0.5, 0.03); mb.matrix(base);
    }
    for (const x of [-0.92, 0.92]) { mb.box(x, 0.66, -0.05, 0.05, 0.03, 0.42); mb.box(x, 0.55, 0.14, 0.05, 0.22, 0.03); }
    mb.matrix(null);
  }
  addCollider(125, z + 1.5, 175, z + 2.4, y0 + 1.4);
  addCollider(125, z - 10, 175, z + 2, y0 + 0.3);                   // the terrace itself: something to stand on
  const mesh = new THREE.Mesh(mb.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }), {
    // board-formed concrete on the terrace: grain, pour lines, panel joints, rain streaks under the coping
    frag: /* glsl */ `
      float conc = step(0.2, diffuseColor.r) * step(diffuseColor.r - diffuseColor.b, 0.06);
      // the bench slats: oiled hardwood, grain along the slat, weathered paler on top
      float wood_ = step(0.06, diffuseColor.r - diffuseColor.b) * step(diffuseColor.r, 0.22) * step(0.09, diffuseColor.g);
      if (wood_ > 0.5) {
        float gr_ = vnoise(vec2(vWPos.x * 1.5, (vWPos.y + vWPos.z) * 60.0)) * 0.6 + vnoise(vec2(vWPos.x * 7.0, (vWPos.y + vWPos.z) * 140.0)) * 0.4;
        diffuseColor.rgb *= (0.72 + 0.5 * gr_) * mix(1.0, 1.25, step(0.7, normalize(vWNrm).y));
        roughnessFactor = 0.62;
      }
      // weathering steel: rust bloom and darker streaks running down
      float rust_ = step(0.13, diffuseColor.r) * step(diffuseColor.r, 0.17) * step(diffuseColor.b, 0.05);
      if (rust_ > 0.5) {
        float rs_ = vnoise(vWPos.xz * 3.0 + vWPos.y * 2.5) * 0.5 + vnoise(vec2(vWPos.x + vWPos.z, vWPos.y * 0.6) * 4.0) * 0.5;
        diffuseColor.rgb = mix(vec3(0.09, 0.045, 0.03), vec3(0.22, 0.10, 0.045), rs_);
        roughnessFactor = 0.85; metalnessFactor = 0.0;
      }
      vec3 wn_ = normalize(vWNrm); float wall_ = 1.0 - abs(wn_.y);
      vec4 dt_ = triDetail(vWPos, wn_, 1.4);
      float along_ = abs(wn_.x) > abs(wn_.z) ? vWPos.z : vWPos.x;
      float lineH = 1.0 - smoothstep(0.006, 0.006 + fwidth(vWPos.y) * 1.5, abs(fract(vWPos.y / 0.75 + 0.5) - 0.5) * 0.75);
      float lineV = 1.0 - smoothstep(0.008, 0.008 + fwidth(along_) * 1.5, abs(fract(along_ / 2.4 + 0.5) - 0.5) * 2.4);
      float streak_ = vnoise(vec2(along_ * 1.3, vWPos.y * 0.12)) * vnoise(vec2(along_ * 0.21, 3.0));
      vec3 cc_ = diffuseColor.rgb * (0.66 + 0.68 * dt_.g) * (1.0 - 0.34 * max(lineH, lineV) * wall_) * (1.0 - 0.45 * streak_ * wall_);
      cc_ *= 0.86 + 0.28 * vnoise(vec2(floor(along_ / 2.4), floor(vWPos.y / 0.75)) * 7.3);
      // the top is paved
      if (wn_.y > 0.7) {
        // exposed-aggregate concrete in 3 m panels with thin saw-cut joints; a band of brick pavers along the railing
        vec2 wp_ = vWPos.xz, px_ = fwidth(wp_) + 1e-5;
        vec2 fq = abs(fract(wp_ / 3.0 + 0.5) - 0.5) * 3.0;
        float jt = max(1.0 - smoothstep(0.006, 0.006 + px_.x * 1.5, fq.x), 1.0 - smoothstep(0.006, 0.006 + px_.y * 1.5, fq.y));
        float agg = (hash21(floor(wp_ * 45.0)) - 0.5) * (1.0 - smoothstep(0.02, 0.05, max(px_.x, px_.y)));
        vec3 pc = vec3(0.235, 0.228, 0.215) * (0.9 + 0.2 * hash21(floor(wp_ / 3.0 + 0.5))) * (1.0 + 0.35 * agg) * (1.0 - 0.3 * jt);
        pc *= 0.82 + 0.3 * vnoise(wp_ * 0.35);                                              // damp patches, sun-faded stretches
        // the band runs the last metre before the railing (railing at z + 1.9 of the terrace line)
        float zr_ = ${(KERRY.z + 9 + 1.9).toFixed(2)};
        float edge = smoothstep(zr_ - 1.25, zr_ - 1.2, wp_.y);
        vec2 bq = vec2(wp_.x / 0.2 + 0.5 * step(0.5, fract(wp_.y / 0.1 * 0.5)), wp_.y / 0.1);
        vec2 bf = abs(fract(bq) - 0.5);
        float bjt = smoothstep(0.40, 0.47, max(bf.x, bf.y)) * (1.0 - smoothstep(0.01, 0.03, px_.x));
        vec3 brick = vec3(0.23, 0.11, 0.075) * (0.8 + 0.4 * hash21(floor(bq))) * (1.0 - 0.45 * bjt);
        cc_ = mix(pc, brick, edge);
      }
      diffuseColor.rgb = mix(diffuseColor.rgb, cc_, conc); roughnessFactor = mix(roughnessFactor, 0.9, conc); metalnessFactor *= 1.0 - conc;`,
    key: 'kerry',
  }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---------- rain ----------
// Each drop is a thin camera-facing strip (not a 1-pixel line): a few millimetres wide, soft across, brightest at
// its head and fading up its tail, never thinner than a pixel (a far drop widens and dims instead of flickering).
// Drops show where light falls through them: under the street lamps and in the car's beam.
export function createRain() {
  const N = 5000;
  const pos = new Float32Array(N * 4 * 3), corner = new Float32Array(N * 4 * 2), seed = new Float32Array(N * 4), idx = new Uint32Array(N * 6);
  const R = rng(3);
  for (let i = 0; i < N; i++) {
    const x = R(), y = R(), z = R(), s = R();
    for (let k = 0; k < 4; k++) { pos.set([x, y, z], (i * 4 + k) * 3); corner.set([k & 1 ? 1 : -1, k >> 1], (i * 4 + k) * 2); seed[i * 4 + k] = s; }
    idx.set([i * 4, i * 4 + 1, i * 4 + 3, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const LO = (LAMP_OFF - 2.6).toFixed(2);
  const mat = new THREE.ShaderMaterial({
    // additive in colour only (the frame's alpha is the wet road's reflection mask: see the splashes below)
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: /* glsl */ `
      attribute vec2 aCorner; attribute float aSeed; uniform float uTime, uRain, uNight; uniform vec4 uCar;
      varying float vA; varying vec3 vLit; varying vec2 vC;
      void main(){
        vec3 box = vec3(46.0, 34.0, 46.0);
        vec3 c = position * box;
        float sp = 24.0 + aSeed * 10.0;
        c.y -= uTime * sp; c.x += uTime * 3.0;
        c = mod(c - cameraPosition, box) - box * 0.5 + cameraPosition;
        float len = 0.7 + aSeed * 0.6;
        vec3 tail = vec3(0.10, 1.0, 0.0) * len;
        vec3 lit = vec3(0.0);
        if (uNight > 0.02) {
          vec2 q = c.xz;
          if (q.x > -11.5 && q.x < 811.5 && q.y > -971.5 && q.y < 1691.5) {
            float kx = floor(q.x / 100.0 + 0.5), sx = q.x - kx * 100.0 < 0.0 ? -1.0 : 1.0;
            vec2 la = vec2(kx * 100.0 + sx * ${LO}, 20.0 + 40.0 * floor((q.y - 20.0) / 40.0 + 0.5));
            float kz = floor((q.y + 960.0) / 120.0 + 0.5), zc = -960.0 + kz * 120.0, sz = q.y - zc < 0.0 ? -1.0 : 1.0;
            vec2 lb = vec2(25.0 + 50.0 * floor((q.x - 25.0) / 50.0 + 0.5), zc + sz * ${LO});
            float dl2 = min(dot(q - la, q - la), dot(q - lb, q - lb));
            lit += vec3(1.0, 0.70, 0.38) * exp(-dl2 / 7.0) * 2.6;
          }
          vec3 hd = c - vec3(uCar.x, uCar.y + 0.75, uCar.z); vec2 fw = vec2(sin(uCar.w), cos(uCar.w));
          float al = dot(hd.xz, fw), lat = abs(hd.x * fw.y - hd.z * fw.x);
          float beam = smoothstep(1.0, 2.5, al) * (1.0 - smoothstep(0.30 * al, 0.30 * al + 1.2, lat)) * (1.0 - smoothstep(0.0, 0.6, hd.y)) / (1.0 + al * al * 0.006);
          lit += vec3(1.0, 0.96, 0.88) * beam * 5.0;
          lit *= uNight;
        }
        // the strip: from the head (c) up the tail, widened across the screen direction of the streak
        vec4 ha = viewMatrix * vec4(c, 1.0), hb = viewMatrix * vec4(c + tail, 1.0);
        vec4 mv = mix(ha, hb, aCorner.y);
        vec2 dir = hb.xy / max(-hb.z, 0.1) - ha.xy / max(-ha.z, 0.1);
        vec2 side = normalize(vec2(-dir.y, dir.x) + 1e-6);
        float px = -mv.z * 2.0 / (projectionMatrix[1][1] * 720.0);        // metres per pixel at this depth
        float wPhys = 0.004 + 0.003 * aSeed, w = max(wPhys, px * 0.9);
        mv.xy += side * aCorner.x * w;
        vA = uRain * smoothstep(1.0, 4.0, -mv.z) * smoothstep(26.0, 12.0, -mv.z) * step((1.0 - uRain) * 0.7, aSeed + 0.0001) * sqrt(wPhys / w);
        vLit = lit; vC = aCorner;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `varying float vA; varying vec3 vLit; varying vec2 vC; uniform vec3 uAmb, uLightCol; uniform float uNight;
      void main(){
        float across = exp(-vC.x * vC.x * 3.0), along = (1.0 - vC.y) * (1.0 - vC.y) * 0.85 + 0.15;
        float a = vA * across * along * smoothstep(0.0, 0.08, vC.y + 0.02);
        gl_FragColor = vec4((uAmb * 1.4 + uLightCol * 0.12 + vec3(0.5, 0.42, 0.3) * uNight * 0.35 + vLit) * a * 0.85, 10.0);
      }`,
  });
  const l = new THREE.Mesh(g, mat); l.frustumCulled = false; l.renderOrder = 6;
  l.userData.refract = createRainRefract();
  return l;
}

// The drops right in front of the lens: out of focus, wide and nearly clear, they are seen only by what they bend.
// Drawn into their own buffer as a screen-space offset (pixels) plus coverage; the final pass reads the scene through it.
function createRainRefract() {
  const N = 900, R = rng(23);
  const pos = new Float32Array(N * 4 * 3), corner = new Float32Array(N * 4 * 2), seed = new Float32Array(N * 4), idx = new Uint32Array(N * 6);
  for (let i = 0; i < N; i++) {
    const x = R(), y = R(), z = R(), s = R();
    for (let k = 0; k < 4; k++) { pos.set([x, y, z], (i * 4 + k) * 3); corner.set([k & 1 ? 1 : -1, k >> 1], (i * 4 + k) * 2); seed[i * 4 + k] = s; }
    idx.set([i * 4, i * 4 + 1, i * 4 + 3, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const uniforms = { uTime: U.uTime, uRain: U.uRain, tDepth: { value: null }, uRes: { value: new THREE.Vector2(1280, 720) } };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec2 aCorner; attribute float aSeed; uniform float uTime, uRain; uniform vec2 uRes;
      varying vec2 vC, vSide; varying float vAmp, vA;
      void main(){
        vec3 box = vec3(7.0, 9.0, 7.0);
        vec3 c = position * box;
        c.y -= uTime * (24.0 + aSeed * 10.0); c.x += uTime * 3.0;
        c = mod(c - cameraPosition, box) - box * 0.5 + cameraPosition;
        vec3 tail = vec3(0.10, 1.0, 0.0) * (0.40 + aSeed * 0.25);        // about a 1/60 s exposure
        vec4 ha = viewMatrix * vec4(c, 1.0), hb = viewMatrix * vec4(c + tail, 1.0);
        vec4 mv = mix(ha, hb, aCorner.y);
        float z = max(-mv.z, 0.05);
        vec2 dir = hb.xy / max(-hb.z, 0.05) - ha.xy / max(-ha.z, 0.05);
        vec2 side = normalize(vec2(-dir.y, dir.x) + 1e-6);
        float px = z * 2.0 / (projectionMatrix[1][1] * uRes.y);           // metres per pixel at this depth
        float coc = 15.0 * uRes.y / 720.0 / z;                                 // defocus: the lens is focused far away
        float w = max(0.0025, 0.5 * coc * px);
        mv.xy += side * aCorner.x * w;
        vSide = side; vC = aCorner;
        vAmp = min(w / px * 0.9, 9.0 * uRes.y / 720.0);
        vA = smoothstep(0.30, 0.75, -ha.z) * smoothstep(4.5, 2.5, -ha.z) * step(aSeed * 1.25, uRain) * step(0.0, -hb.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDepth; uniform vec2 uRes; varying vec2 vC, vSide; varying float vAmp, vA;
      void main(){
        if (vA < 0.001 || gl_FragCoord.z > texture2D(tDepth, gl_FragCoord.xy / uRes).x) discard;
        float x = vC.x, body = 1.0 - x * x;
        float along = smoothstep(0.0, 0.3, vC.y) * smoothstep(1.0, 0.55, vC.y) * vA;
        // a cylinder of water: each side shows what lies across from it, and the whole drop gathers light from above
        vec2 off = (-vSide * x * body * 1.7 + vec2(0.0, 0.9) * body) * vAmp * along;
        gl_FragColor = vec4(off, body * along, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false;
  return m;
}

// ---------- rain splashes ----------
// Where the drops land: a field of tiny crowns round the camera, each a thin cup of water thrown up for a fraction of
// a second with a few beads flung out of its rim, lit like the rain itself (ambient, street lamps, the car's beam).
export function createSplashes() {
  const N = 1400, R = rng(11);
  const pos = new Float32Array(N * 4 * 3), corner = new Float32Array(N * 4 * 2), site = new Float32Array(N * 4 * 4), idx = new Uint32Array(N * 6);
  const life = new Float32Array(N), seedA = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    life[i] = 0.22 + 0.2 * R(); const sd = R();
    for (let k = 0; k < 4; k++) { corner.set([k & 1 ? 1 : -1, k >> 1], (i * 4 + k) * 2); seedA[i * 4 + k] = sd; site[(i * 4 + k) * 4 + 3] = -1e3; }
    idx.set([i * 4, i * 4 + 1, i * 4 + 3, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
  const siteAttr = new THREE.BufferAttribute(site, 4); siteAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aSite', siteAttr);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const LO = (LAMP_OFF - 2.6).toFixed(2);
  // additive in colour only: the frame's alpha carries the wet road's reflection mask, and plain additive blending
  // would write each card's whole quad into it, cutting a rectangle out of the reflection round every splash
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: /* glsl */ `
      attribute vec2 aCorner; attribute float aSeed; attribute vec4 aSite; uniform float uTime, uRain, uNight; uniform vec4 uCar;
      varying float vA, vAge, vSeed; varying vec3 vLit; varying vec2 vC;
      void main(){
        vec3 c = aSite.xyz;
        float lifeT = 0.22 + 0.2 * aSeed;
        float age = (uTime - aSite.w) / lifeT;
        vec3 lit = vec3(0.0);
        if (uNight > 0.02) {
          vec2 q = c.xz;
          if (q.x > -11.5 && q.x < 811.5 && q.y > -971.5 && q.y < 1691.5) {
            float kx = floor(q.x / 100.0 + 0.5), sx = q.x - kx * 100.0 < 0.0 ? -1.0 : 1.0;
            vec2 la = vec2(kx * 100.0 + sx * ${LO}, 20.0 + 40.0 * floor((q.y - 20.0) / 40.0 + 0.5));
            float kz = floor((q.y + 960.0) / 120.0 + 0.5), zc = -960.0 + kz * 120.0, sz = q.y - zc < 0.0 ? -1.0 : 1.0;
            vec2 lb = vec2(25.0 + 50.0 * floor((q.x - 25.0) / 50.0 + 0.5), zc + sz * ${LO});
            float dl2 = min(dot(q - la, q - la), dot(q - lb, q - lb));
            lit += vec3(1.0, 0.70, 0.38) * exp(-dl2 / 7.0) * 2.6;
          }
          vec3 hd = c - vec3(uCar.x, uCar.y + 0.75, uCar.z); vec2 fw = vec2(sin(uCar.w), cos(uCar.w));
          float al = dot(hd.xz, fw), lat = abs(hd.x * fw.y - hd.z * fw.x);
          float beam = smoothstep(1.0, 2.5, al) * (1.0 - smoothstep(0.30 * al, 0.30 * al + 1.2, lat)) * (1.0 - smoothstep(0.0, 0.6, hd.y)) / (1.0 + al * al * 0.006);
          lit += vec3(1.0, 0.96, 0.88) * beam * 5.0;
          lit *= uNight;
        }
        // an upright card facing the eye, its foot on the ground
        vec3 vd = c - cameraPosition; vec3 rt = normalize(vec3(-vd.z, 0.0, vd.x) + 1e-5);
        float sz = 0.55 + 0.45 * aSeed;
        vec3 wp = c + rt * aCorner.x * 0.09 * sz + vec3(0.0, aCorner.y * 0.12 * sz - 0.01, 0.0);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        float d = -mv.z;
        vA = uRain * step(0.0, age) * (1.0 - step(1.0, age)) * smoothstep(0.8, 2.0, d) * smoothstep(22.0, 12.0, d) * step((1.0 - uRain) * 0.7, aSeed + 0.0001);
        vAge = clamp(age, 0.0, 1.0); vSeed = aSeed; vLit = lit; vC = vec2(aCorner.x, aCorner.y);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `varying float vA, vAge, vSeed; varying vec3 vLit; varying vec2 vC; uniform vec3 uAmb, uLightCol; uniform float uNight;
      void main(){
        if (vA <= 0.0) discard;
        float a = vAge;
        // every feature is at least about a pixel wide: a far splash softens into a faint fleck instead of aliasing
        vec2 pxv = fwidth(vC); float px = max(pxv.x, pxv.y);
        // the impact: a low soft flash of broken water at the foot, spreading and fading
        float r = 0.15 + 0.55 * sqrt(a);
        float bh = max(0.08, px * 0.8), bw = max(r, px);
        float base = exp(-vC.y * vC.y / (bh * bh) - vC.x * vC.x / (bw * bw)) * (0.08 / bh) * (1.0 - a) * 0.7;
        // beads flung from the rim on little arcs
        float beads = 0.0;
        for (int i = 0; i < 5; i++) {
          float fi = float(i), h1 = fract(sin(vSeed * 91.7 + fi * 13.1) * 4375.5), h2 = fract(sin(vSeed * 37.3 + fi * 7.7) * 1934.2);
          float bx = (h1 - 0.5) * 2.0 * (0.25 + 0.75 * a);
          float by = (0.5 + 0.6 * h2) * 2.6 * a - 2.6 * a * a;
          vec2 dv = vC - vec2(bx, by);
          float s2 = 0.006 + 0.004 * h2, e2 = max(s2, px * px * 0.6);
          beads += exp(-dot(dv, dv) / e2) * (s2 / e2) * step(0.0, by);
        }
        float al = vA * min(base + beads * 0.55, 1.0) * (1.0 - a * a) * 0.3;
        gl_FragColor = vec4((uAmb * 1.15 + uLightCol * 0.1 + vec3(0.5, 0.42, 0.3) * uNight * 0.35 + vLit) * al * 0.9, 0.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 6;
  let last = -1;
  const update = (cam, t) => {
    if (!mesh.visible) return;
    let dirty = false;
    for (let i = 0; i < N; i++) {
      const b = site[i * 16 + 3];
      const lf = 0.22 + 0.2 * seedA[i * 4];
      if (t - b < lf && b <= t) continue;
      // respawn: anywhere in a disc round the camera, denser near it; staggered so they never fire in step
      const r = 1.2 + 21 * Math.pow(Math.random(), 1.25), th = Math.random() * 6.2832;
      const x = cam.x + Math.cos(th) * r, z = cam.z + Math.sin(th) * r;
      const y = Math.max(groundMeshH(x, z), 0.02);
      const nb = last < 0 ? t - Math.random() * lf : t + Math.random() * 0.12;
      for (let k = 0; k < 4; k++) site.set([x, y, z, nb], (i * 4 + k) * 4);
      dirty = true;
    }
    last = t;
    if (dirty) siteAttr.needsUpdate = true;
  };
  return { mesh, update };
}

export function createProps(city, needle) {
  const group = new THREE.Group();
  const glows = [...needle.lights];
  for (const b of city.beacons) glows.push({ p: b, c: [7, 0.5, 0.35], s: 3.2, blink: 1 + (Math.round(b[0]) % 2) });
  const trees = createTrees(city.yards);
  const canopy = createCanopy();
  group.add(createLamps(glows), createSignals(), trees, canopy, createKerryPark());
  const mono = createMonorail(glows), wf = createWaterfront(glows), ferry = createFerry();
  for (const g of city.glows || []) glows.push(g);
  group.add(createFurniture(city, glows), createShops(glows));
  if (city.blockPlacements.length) group.add(createBlocks(city.blockPlacements));
  if (city.basePlacements.length) group.add(createBaseKit(city.basePlacements));
  if (city.housePlacements.length) group.add(createHouses(city.housePlacements, glows), createYards(city.housePlacements));
  group.add(mono.group, wf.group, ferry.mesh, makeGlows(glows));
  const update = (t) => { mono.update(t); wf.update(t); ferry.update(t); };
  const setTreeShadows = (v) => trees.children.forEach((m) => { if (m.isLOD) m.levels[0].object.children.forEach((c) => { c.castShadow = v; }); else m.castShadow = v; });   // (the near level of each patch; its far crowns never cast)
  return { group, update, trees, canopy, setTreeShadows, ferry: ferry.mesh };
}
void ATM_GLSL; void BLOCK_INSET;
