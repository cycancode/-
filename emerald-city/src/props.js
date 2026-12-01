// Street furniture, vegetation, light sprites, monorail, waterfront, ferry, rain.
import * as THREE from 'three';
import { MB, rng, lerp, smoothstep } from './util.js';
import { H, aveX, stZ, N_AVE, N_ST, inPark, inGrid, insideCollider, addCollider, PARK, NEEDLE, KERRY, WHEEL, LAMP_OFF, LAMP_H, SEA_X, BLOCK_INSET } from './world.js';
import { U, patch, ATM_GLSL } from './atmosphere.js';

// ---------- additive light sprites ----------
export const glowU = { uPx: { value: 800 } };
export function makeGlows(list) {
  const n = list.length;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), kind = new Float32Array(n);
  list.forEach((l, i) => {
    pos.set(l.p, i * 3); col.set(l.c, i * 3); size[i] = l.s; kind[i] = l.blink ? 1 + (l.blink === 2 ? 1 : 0) : l.always ? 3 : 0;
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
        if (aKind > 0.5 && aKind < 2.5) k *= 0.25 + 0.75 * smoothstep(0.55, 0.75, sin(uTime * 2.4 + position.x * 0.31 + aKind * 2.0) * 0.5 + 0.5);
        // keep distant lights alive as at-least-2px sparkles, conserving energy
        float minPx = 2.2; float e = px < minPx ? (px * px) / (minPx * minPx) : 1.0;
        gl_PointSize = clamp(max(px, minPx), 0.0, 220.0);
        float fog = exp(-d * uFogP.x * 1.4);
        vC = color * k * e * fog;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        float a = exp(-r2 * 9.0) * 1.6 + exp(-r2 * 2.2) * 0.22;
        a *= smoothstep(1.0, 0.6, r2);
        gl_FragColor = vec4(vC * a, 1.0); }`,
  });
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 5;
  return p;
}

function instanced(geo, mat, mats, shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, mats.length);
  for (let i = 0; i < mats.length; i++) m.setMatrixAt(i, mats[i]);
  m.instanceMatrix.needsUpdate = true; m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
  return m;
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
  const pole = patch(new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.5, metalness: 0.7 }));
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
  const lensGeo = (yOff) => { const m = new MB(); for (const x of [-5.6, -2.6]) m.box(x, 6.15 + yOff, 9.23, 0.22, 0.22, 0.06); m.box(-9.4, 2.9 + yOff * 0.8, 8.99, 0.2, 0.2, 0.06); return m.build(); };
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
  const body = patch(new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.6, metalness: 0.5 }));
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

// ---------- trees ----------
function treeGeometries() {
  const R = rng(77);
  const dec = new MB({ color: 3 });
  dec.set('color', 0.055, 0.042, 0.034);
  dec.tube([0, 0, 0], [0.1, 3.4, 0], 0.24, 6, 0.15);
  dec.tube([0.1, 3.2, 0], [0.9, 5.0, 0.4], 0.12, 5, 0.06);
  dec.tube([0.1, 3.0, 0], [-0.8, 4.8, -0.5], 0.12, 5, 0.06);
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const blobs = [[0, 5.7, 0, 2.3], [1.5, 4.9, 0.6, 1.7], [-1.4, 4.8, -0.7, 1.7], [0.3, 4.6, -1.6, 1.5], [-0.4, 4.7, 1.6, 1.6], [0.2, 7.1, 0.1, 1.6],
    [1.2, 6.3, -0.9, 1.4], [-1.2, 6.2, 0.9, 1.4], [0.9, 6.0, 1.3, 1.3], [-1.0, 5.9, -1.2, 1.3], [2.1, 5.5, -0.3, 1.1], [-2.0, 5.4, 0.2, 1.1]];
  for (const [x, y, z, r] of blobs) {
    const base = dec.count;
    dec.geo(ico, new THREE.Matrix4().makeRotationY(R() * 6.28).scale(new THREE.Vector3(r, r * 0.82, r)).setPosition(x, y, z), 0.5, R);
    const start = dec.ex.color.length - (dec.count - base) * 3;
    for (let i = base; i < dec.count; i++) {
      const py = dec.p[i * 3 + 1], sh = 0.45 + 0.55 * smoothstep(3.2, 7.8, py), v = 0.85 + R() * 0.3, k = start + (i - base) * 3;
      dec.ex.color[k] = 0.085 * sh * v; dec.ex.color[k + 1] = 0.165 * sh * v; dec.ex.color[k + 2] = 0.04 * sh * v;
    }
  }
  const con = new MB({ color: 3 });
  con.set('color', 0.07, 0.05, 0.04);
  con.tube([0, 0, 0], [0, 6, 0], 0.32, 6, 0.2);
  const tiers = 8;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), y0 = 3.2 + f * 15.5, r0 = lerp(4.1, 0.9, Math.pow(f, 0.85)), hgt = lerp(4.6, 3.0, f);
    const seg = 9, base = con.count;
    for (let s = 0; s < seg; s++) {
      const a0 = s / seg * Math.PI * 2, a1 = (s + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      const j0 = 0.8 + R() * 0.4, j1 = 0.8 + R() * 0.4;
      const p0 = [Math.cos(a0) * r0 * j0, y0 - R() * 0.7, Math.sin(a0) * r0 * j0], p1 = [Math.cos(a1) * r0 * j1, y0 - R() * 0.7, Math.sin(a1) * r0 * j1], top = [0, y0 + hgt, 0];
      const ny = r0 / Math.hypot(r0, hgt), nr = hgt / Math.hypot(r0, hgt);
      const sh = 0.5 + 0.5 * f;
      con.set('color', 0.035 * sh, 0.085 * sh, 0.045 * sh);
      const ia = con.v(...p0, Math.cos(a0) * nr, ny, Math.sin(a0) * nr), ib = con.v(...p1, Math.cos(a1) * nr, ny, Math.sin(a1) * nr);
      con.set('color', 0.06 * sh, 0.13 * sh, 0.065 * sh);
      const ic = con.v(...top, Math.cos(am) * nr, ny, Math.sin(am) * nr);
      con.tri(ia, ic, ib);
    }
    void base;
  }
  return { dec: dec.build(), con: con.build() };
}
function createTrees(yards) {
  const R = rng(9);
  const { dec, con } = treeGeometries();
  const decM = [], conM = [], decC = [], conC = [];
  const put = (arr, cols, x, z, s, tint) => {
    arr.push(M4().makeRotationY(R() * 6.28).scale(new THREE.Vector3(s * (0.85 + R() * 0.3), s * (0.85 + R() * 0.35), s * (0.85 + R() * 0.3))).setPosition(x, H(x, z) - 0.15, z));
    const v = 0.78 + R() * 0.44; cols.push(new THREE.Color(v * tint[0], v * tint[1], v * tint[2]));
  };
  const G = [1, 1, 1], AUT = [2.2, 1.15, 0.5], AUT2 = [2.6, 0.7, 0.45];
  const leaf = () => (R() < 0.12 ? AUT : R() < 0.06 ? AUT2 : G);
  // street trees
  for (let k = 0; k < N_AVE; k++) for (const s of [-1, 1]) for (let m = -24; m <= 42; m++) {
    const x = aveX(k) + s * 9.9, z = 40 * m;
    const dz = Math.abs(((z - stZ(0)) % 120 + 120) % 120); if (dz < 16 || dz > 104) continue;
    if (!inGrid(x, z) || inPark(x, z) || z < -955 || z > 1675 || R() < 0.3) continue;
    put(decM, decC, x, z, lerp(0.75, 1.15, R()), leaf());
  }
  for (let j = 0; j < N_ST; j++) for (const s of [-1, 1]) for (let m = 0; m < 16; m++) {
    const x = 50 * m + 50, z = stZ(j) + s * 9.9;
    const dx = Math.abs(x % 100); if (dx < 16 || dx > 84) continue;
    if (!inGrid(x, z) || inPark(x, z) || R() < 0.45) continue;
    put(decM, decC, x, z, lerp(0.7, 1.05, R()), leaf());
  }
  // Seattle Center lawns
  for (let i = 0; i < 420; i++) {
    const x = lerp(PARK.x0 + 16, PARK.x1 - 16, R()), z = lerp(PARK.z0 + 16, PARK.z1 - 16, R());
    const nx = x - NEEDLE.x, nz = z - NEEDLE.z, r = Math.hypot(nx, nz);
    if (r < 52 || Math.abs(r - 96) < 6 || Math.abs(nx) < 7 || Math.abs(nz) < 7 || (Math.abs(Math.abs(nx) - Math.abs(nz)) < 7 && r < 150) || Math.hypot(x - 285, z - 30) < 24) continue;
    if (R() < 0.35) put(conM, conC, x, z, lerp(0.7, 1.2, R()), G); else put(decM, decC, x, z, lerp(0.9, 1.6, R()), leaf());
  }
  // Queen Anne yards
  for (const y of yards) for (let t = 0; t < 2; t++) {
    const x = lerp(y.x0 + 1.5, y.x1 - 1.5, R()), z = lerp(y.z0 + 1.5, y.z1 - 1.5, R());
    if (insideCollider(x, z, 2.2)) continue;
    if (z > -640 && x < 320 && R() < 0.6) continue;     // keep the viewpoint's sightline clear
    if (R() < 0.38) put(conM, conC, x, z, lerp(0.55, 1.1, R()), G); else put(decM, decC, x, z, lerp(0.8, 1.3, R()), leaf());
  }
  // Kerry Park edges
  for (let i = 0; i < 16; i++) {
    const x = lerp(112, 188, R()), z = lerp(-712, -700, R());
    put(R() < 0.5 ? conM : decM, R() < 0.5 ? conC : decC, x, z, lerp(0.8, 1.3, R()), G);
  }
  // evergreen country beyond the grid
  for (let i = 0; i < 5200; i++) {
    let x, z;
    const side = R();
    if (side < 0.5) { x = lerp(835, 1750, Math.pow(R(), 1.5)); z = lerp(-1700, 2400, R()); }
    else if (side < 0.78) { x = lerp(-20, 1500, R()); z = lerp(-1010, -1900, Math.pow(R(), 1.4)); }
    else { x = lerp(-20, 1500, R()); z = lerp(1730, 2700, Math.pow(R(), 1.4)); }
    if (H(x, z) < 2) continue;
    if (R() < 0.82) put(conM, conC, x, z, lerp(0.8, 1.7, R()), G); else put(decM, decC, x, z, lerp(1.0, 1.8, R()), leaf());
  }
  const mat = () => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide }), {
    vertBegin: /* glsl */ `
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
        float sway = smoothstep(2.0, 9.0, transformed.y);
        transformed.x += sin(uTime * 1.3 + ph) * 0.10 * sway + sin(uTime * 3.1 + ph * 1.7 + transformed.y) * 0.03 * sway;
        transformed.z += cos(uTime * 1.1 + ph * 1.3) * 0.08 * sway;
      #endif`,
    frag: /* glsl */ `
      vec3 vd = normalize(vWPos - cameraPosition);
      float leafy = step(diffuseColor.r * 1.25, diffuseColor.g);
      // erode the silhouette with leaf-scale noise so crowns read as foliage, not blobs
      vec3 Nw = normalize(vWNrm);
      float facing = abs(dot(Nw, vd));
      float camD = length(vWPos - cameraPosition);
      float ln = vnoise(vWPos.xz * 3.1 + vWPos.y * 2.3) * 0.6 + vnoise(vWPos.xy * 7.0 + vWPos.z * 5.0) * 0.4;
      if (leafy > 0.5 && camD < 420.0 && ln > 0.30 + facing * 1.5) discard;
      float cl = vnoise(vWPos.xz * 5.0 + vWPos.y * 6.0);
      diffuseColor.rgb *= mix(1.0, 0.45 + 1.0 * cl * cl, leafy) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.35));
      normal = normalize(normal + (vec3(vnoise(vWPos.yz * 6.0), vnoise(vWPos.xz * 6.0), vnoise(vWPos.xy * 6.0)) - 0.5) * 0.9 * leafy);
      float back = pow(max(dot(vd, uLightDir), 0.0), 3.0);
      totalEmissiveRadiance += diffuseColor.rgb * uLightCol * back * 0.45 * leafy;
      gAmbOcc = 0.7; gEnvOcc = 0.35;`,
    key: 'tree',
  });
  const g = new THREE.Group();
  const a = instanced(dec, mat(), decM), b = instanced(con, mat(), conM);
  decC.forEach((c, i) => a.setColorAt(i, c)); conC.forEach((c, i) => b.setColorAt(i, c));
  a.instanceColor.needsUpdate = true; b.instanceColor.needsUpdate = true;
  g.add(a, b);
  return g;
}

// ---------- monorail ----------
function createMonorail(glows) {
  const X = 500, Z0 = -60, Z1 = 880, RISE = 7.2;
  const mb = new MB({ color: 3 });
  mb.set('color', 0.52, 0.51, 0.49);
  const frames = [];
  for (let z = Z0; z <= Z1; z += 10) frames.push({ p: [X, H(X, z) + RISE, z], r: [1, 0, 0], u: [0, 1, 0], w: 1.5, h: 1.5 });
  mb.sweep(frames);
  for (let z = Z0; z <= Z1; z += 30) {
    const y = H(X, z);
    mb.box(X, y + (RISE - 0.7) / 2 - 0.5, z, 1.2, RISE + 0.3, 1.8);
    mb.box(X, y + RISE - 1.0, z, 3.4, 0.9, 2.0);
    addCollider(X - 0.75, z - 1.0, X + 0.75, z + 1.0);
  }
  // station platforms
  for (const z of [Z0 + 12, Z1 - 12]) { mb.box(X + 3.6, H(X, z) + RISE - 0.1, z, 4.5, 0.5, 30); mb.box(X + 3.6, H(X, z) + RISE + 3.4, z, 5.2, 0.3, 32); for (const dz of [-13, 0, 13]) mb.box(X + 5.4, H(X, z) + RISE / 2 + 1.6, z + dz, 0.5, RISE + 3.4, 0.5); }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), { frag: `diffuseColor.rgb *= 0.8 + 0.3 * vnoise(vWPos.xz * 0.9 + vWPos.y);` });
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

// ---------- waterfront: piers, sheds, the great wheel, cranes ----------
function createWaterfront(glows) {
  const mb = new MB({ color: 3 });
  const R = rng(5);
  // seawall promenade edge + railing
  mb.set('color', 0.33, 0.32, 0.30);
  mb.box(SEA_X - 0.5, 1.2, 380, 5, 4.4, 2760);
  mb.set('color', 0.12, 0.13, 0.14);
  mb.box(SEA_X - 2.6, 4.0, 380, 0.08, 0.08, 2740);
  for (let z = -980; z < 1740; z += 4) mb.box(SEA_X - 2.6, 3.7, z, 0.07, 1.0, 0.07);
  const piers = [[-640, 34, 0], [-250, 30, 1], [120, 36, 2], [470, 34, 1], [700, 30, 0], [WHEEL.z, 30, 3], [1130, 38, 2], [1380, 34, 0]];
  for (const [z, w, kind] of piers) {
    const len = kind === 3 ? 132 : lerp(95, 150, R()), x1 = SEA_X - 2, x0 = x1 - len;
    mb.set('color', 0.20, 0.17, 0.14);
    mb.box((x0 + x1) / 2, 2.3, z, len, 1.0, w);
    mb.set('color', 0.10, 0.085, 0.07);
    for (let x = x0 + 3; x < x1; x += 9) for (const dz of [-w / 2 + 1.2, 0, w / 2 - 1.2]) mb.tube([x, -6, z + dz], [x, 2, z + dz], 0.35, 6);
    addCollider(x0, z - w / 2, x1, z + w / 2);
    if (kind === 3) continue;
    // pier shed with clerestory roof
    const sw = w - 9, sx0 = x0 + 6, sx1 = x1 - 14, wallH = 7.5;
    const wallC = [[0.62, 0.58, 0.48], [0.50, 0.22, 0.16], [0.36, 0.44, 0.46]][kind];
    mb.set('color', ...wallC);
    const pts = [[sx0, z - sw / 2], [sx1, z - sw / 2], [sx1, z], [sx1, z + sw / 2], [sx0, z + sw / 2], [sx0, z]];
    mb.prism(pts, 2.8, (x, zz) => (Math.abs(zz - z) < 0.01 ? 2.8 + wallH + 4.5 : 2.8 + wallH), { cap: false });
    mb.set('color', 0.16, 0.22, 0.20);
    mb.quadN([sx0 - 0.6, 2.6 + wallH, z - sw / 2 - 0.6], [sx1 + 0.6, 2.6 + wallH, z - sw / 2 - 0.6], [sx1 + 0.6, 2.8 + wallH + 4.5, z], [sx0 - 0.6, 2.8 + wallH + 4.5, z], null);
    mb.quadN([sx0 - 0.6, 2.6 + wallH, z + sw / 2 + 0.6], [sx0 - 0.6, 2.8 + wallH + 4.5, z], [sx1 + 0.6, 2.8 + wallH + 4.5, z], [sx1 + 0.6, 2.6 + wallH, z + sw / 2 + 0.6], null);
    for (let x = sx0 + 6; x < sx1; x += 12) glows.push({ p: [x, 2.8 + wallH - 0.6, z + sw / 2 + 0.5], c: [3.5, 2.6, 1.5], s: 1.1 }, { p: [x, 2.8 + wallH - 0.6, z - sw / 2 - 0.5], c: [3.5, 2.6, 1.5], s: 1.1 });
  }
  // container cranes at the south harbour
  for (let i = 0; i < 6; i++) {
    const z = 1880 + i * 95, x = SEA_X - 28;
    mb.set('color', 0.70, 0.22, 0.07);
    for (const dx of [-12, 12]) for (const dz of [-9, 9]) mb.box(x + dx, 28, z + dz, 1.6, 56, 1.6);
    mb.box(x, 56, z - 9, 26, 2.2, 1.6); mb.box(x, 56, z + 9, 26, 2.2, 1.6); mb.box(x, 30, z - 9, 26, 1.2, 1.2); mb.box(x, 30, z + 9, 26, 1.2, 1.2);
    mb.box(x - 26, 60, z, 96, 3, 4);                                   // boom over the water
    mb.box(x - 6, 74, z, 2, 28, 2); mb.tube([x - 6, 88, z], [x - 70, 61.5, z], 0.35, 5); mb.tube([x - 6, 88, z], [x + 20, 61.5, z], 0.35, 5);
    mb.box(x - 30, 57, z, 7, 4, 6);
    glows.push({ p: [x - 6, 89, z], c: [6, 0.8, 0.5], s: 3, blink: 1 }, { p: [x - 72, 62, z], c: [6, 0.8, 0.5], s: 2.5, blink: 2 });
    for (let k = 0; k < 4; k++) glows.push({ p: [x - 50 + k * 22, 58, z], c: [4, 3.8, 3.2], s: 2.2 });
  }
  mb.set('color', 0.25, 0.24, 0.23);
  mb.box(SEA_X - 40, 2.0, 2180, 84, 3.6, 700);                         // container apron
  const CC = [[0.55, 0.14, 0.10], [0.12, 0.28, 0.42], [0.16, 0.36, 0.24], [0.6, 0.45, 0.12], [0.45, 0.45, 0.46]];
  for (let i = 0; i < 260; i++) {
    const x = SEA_X - 6 - Math.floor(R() * 5) * 3.0, z = 1850 + Math.floor(R() * 52) * 12.6, n = 1 + Math.floor(R() * 4);
    for (let k = 0; k < n; k++) { mb.set('color', ...CC[Math.floor(R() * CC.length)]); mb.box(x, 5.1 + k * 2.6, z, 2.5, 2.6, 12.2); }
  }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.1 }), {
    frag: /* glsl */ `
      diffuseColor.rgb *= 0.78 + 0.35 * vnoise(vWPos.xz * 0.5 + vWPos.y * 0.7);
      vec3 Nw = normalize(vWNrm);
      if (abs(Nw.y) < 0.3 && vWPos.x < ${(SEA_X - 6).toFixed(1)} && vWPos.y > 3.0 && vWPos.y < 15.0 && diffuseColor.g > 0.14) {
        float u = abs(Nw.x) > 0.5 ? vWPos.z : vWPos.x;
        diffuseColor.rgb *= 0.88 + 0.12 * step(0.5, fract(u * 2.2));                 // board-and-batten siding
        float win = step(0.30, fract(u / 4.4)) * step(fract(u / 4.4), 0.70) * step(6.2, vWPos.y) * step(vWPos.y, 8.6);
        float door = step(0.2, fract(u / 13.2)) * step(fract(u / 13.2), 0.42) * step(vWPos.y, 6.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.07), max(win, door * 0.8));
        roughnessFactor = mix(roughnessFactor, 0.15, win);
        totalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * win * uNight * 0.7 * step(0.4, vnoise(vec2(floor(u / 4.4), 3.0)));
      }`,
  });
  const mesh = new THREE.Mesh(mb.build(), mat); mesh.castShadow = mesh.receiveShadow = true;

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
    frag: `totalEmissiveRadiance += diffuseColor.rgb * (0.5 + 0.5 * cos(6.2831 * (uTime * 0.05 + vec3(0.0, 0.33, 0.67)))) * uNight * 1.1;`,
  });
  const wheel = new THREE.Mesh(wb.build(), wheelMat); wheel.castShadow = true;
  const gb = new MB({ color: 3 });
  gb.set('color', 0.80, 0.82, 0.84); gb.box(0, -1.5, 0, 2.2, 2.2, 2.0);
  gb.set('color', 0.05, 0.07, 0.09); gb.box(0, -1.3, 0, 2.25, 1.1, 1.7);
  const gondGeo = gb.build();
  const gondMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.5 }), { frag: `totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * step(diffuseColor.g, 0.08) * uNight * 1.2;` });
  const gond = new THREE.InstancedMesh(gondGeo, gondMat, 24); gond.castShadow = true; gond.frustumCulled = false;
  const sb = new MB({ color: 3 });
  sb.set('color', 0.86, 0.86, 0.84);
  for (const dz of [-3.2, 3.2]) for (const dx of [-13, 13]) sb.tube([dx, 0, dz * 1.6], [0, HUB, dz * 0.8], 0.5, 8, 0.4);
  sb.box(0, 1.2, 0, 20, 2.4, 9);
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
  const mb = new MB({ color: 3 });
  const hull = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20, x = (t - 0.5) * 104, w = 11 * Math.pow(Math.sin(Math.PI * Math.min(Math.max(t, 0.02), 0.98)), 0.38); hull.push([x, w]); }
  const outline = [...hull.map(([x, w]) => [x, -w]), ...hull.slice().reverse().map(([x, w]) => [x, w])];
  mb.set('color', 0.05, 0.16, 0.11); mb.prism(outline, -1, 2.2);
  mb.set('color', 0.86, 0.86, 0.83); mb.prism(outline, 2.2, 6.2);
  const inset = (k, s) => outline.map(([x, z]) => [x * k, z * s]);
  mb.set('color', 0.84, 0.84, 0.81); mb.prism(inset(0.86, 0.92), 6.2, 9.4);
  mb.set('color', 0.88, 0.88, 0.85); mb.prism(inset(0.62, 0.8), 9.4, 12.2);
  mb.set('color', 0.05, 0.16, 0.11); mb.prism(inset(0.63, 0.82), 12.2, 12.6);
  for (const x of [-28, 28]) { mb.set('color', 0.86, 0.86, 0.83); mb.box(x, 14.6, 0, 7, 4, 7); }
  for (const x of [-7, 7]) { mb.set('color', 0.07, 0.07, 0.07); mb.tube([x, 12.4, 0], [x, 19, 0], 1.5, 10, 1.3); }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), {
    frag: /* glsl */ `
      float band = step(3.0, vWPos.y) * step(vWPos.y, 12.0) * step(0.35, fract(vWPos.y / 3.1)) * step(fract(vWPos.y / 3.1), 0.72) * step(0.5, diffuseColor.g);
      float win = band * step(0.35, fract((vWPos.x + vWPos.z) * 0.33));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.07, 0.09), win);
      roughnessFactor = mix(roughnessFactor, 0.1, win);
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.6) * win * uNight * 1.8;`,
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
  mb.box(150, y0 - 1.2, z - 4, 74, 3.0, 12);                      // viewing terrace
  mb.set('color', 0.10, 0.11, 0.12);
  mb.box(150, y0 + 1.35, z + 1.9, 74, 0.09, 0.09); mb.box(150, y0 + 0.8, z + 1.9, 74, 0.05, 0.05);
  for (let x = 113; x <= 187; x += 2) mb.box(x, y0 + 0.85, z + 1.9, 0.07, 1.1, 0.07);
  // the steel sculpture
  mb.set('color', 0.12, 0.10, 0.09);
  mb.box(172, y0 + 2.4, z - 5, 3.2, 4.2, 0.5); mb.box(172, y0 + 5.0, z - 5, 0.5, 2.4, 3.0);
  for (const bx of [128, 140, 160]) { mb.set('color', 0.22, 0.15, 0.10); mb.box(bx, y0 + 0.75, z - 3, 2.0, 0.1, 0.6); mb.box(bx, y0 + 1.1, z - 3.3, 2.0, 0.6, 0.08); mb.set('color', 0.1, 0.1, 0.1); mb.box(bx - 0.8, y0 + 0.5, z - 3, 0.1, 0.5, 0.5); mb.box(bx + 0.8, y0 + 0.5, z - 3, 0.1, 0.5, 0.5); }
  addCollider(113, z + 1.5, 187, z + 2.4);
  const mesh = new THREE.Mesh(mb.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 })));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---------- rain ----------
export function createRain() {
  const N = 5000;
  const pos = new Float32Array(N * 6), seed = new Float32Array(N * 4);
  const R = rng(3);
  for (let i = 0; i < N; i++) {
    const x = R(), y = R(), z = R(), s = R();
    pos.set([x, y, z, x, y, z], i * 6); seed.set([s, 0, s, 1], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec2 aSeed; uniform float uTime, uRain; varying float vA;
      void main(){
        vec3 box = vec3(46.0, 34.0, 46.0);
        vec3 p = position * box;
        float sp = 24.0 + aSeed.x * 10.0;
        p.y -= uTime * sp; p.x += uTime * 3.0;
        p = mod(p - cameraPosition, box) - box * 0.5 + cameraPosition;
        p += vec3(0.10, 1.0, 0.0) * aSeed.y * (0.7 + aSeed.x * 0.6);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vA = uRain * (1.0 - aSeed.y * 0.6) * smoothstep(1.0, 4.0, -mv.z) * smoothstep(26.0, 12.0, -mv.z) * step(0.0 + (1.0 - uRain) * 0.7, aSeed.x + 0.0001);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `varying float vA; uniform vec3 uAmb, uLightCol; uniform float uNight;
      void main(){ gl_FragColor = vec4((uAmb * 1.4 + uLightCol * 0.12 + vec3(0.5, 0.42, 0.3) * uNight) * vA * 0.5, 1.0); }`,
  });
  const l = new THREE.LineSegments(g, mat); l.frustumCulled = false; l.renderOrder = 6;
  return l;
}

export function createProps(city, needle) {
  const group = new THREE.Group();
  const glows = [...needle.lights];
  for (const b of city.beacons) glows.push({ p: b, c: [7, 0.5, 0.35], s: 3.2, blink: 1 + (Math.round(b[0]) % 2) });
  const trees = createTrees(city.yards);
  group.add(createLamps(glows), createSignals(), trees, createKerryPark());
  const mono = createMonorail(glows), wf = createWaterfront(glows), ferry = createFerry();
  group.add(mono.group, wf.group, ferry.mesh, makeGlows(glows));
  const update = (t) => { mono.update(t); wf.update(t); ferry.update(t); };
  return { group, update, trees };
}
void ATM_GLSL; void BLOCK_INSET;
