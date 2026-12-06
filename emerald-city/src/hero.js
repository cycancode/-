// Pudding, the hero: a chubby baby dragon. Rigid parts (body, head, limbs, tail, wings, eyelids) come from
// assets/dragon.glb when it is present and are animated here in code; a simple built-in stand-in is used otherwise.
// Also the on-foot controller (walk, run, jump, flutter-glide, swim, getting knocked over) and its camera.
import * as THREE from 'three';
import { patch } from './atmosphere.js';
import { parseGLB } from './glb.js';
import ASSETS from './assets.gen.js';
import { H, surfaceH, groundHeight, collidersNear, insideCollider, dynamicAt } from './world.js';
import { groundMeshH } from './ground.js';
import { cliffAt } from './cliffs.js';
import { clamp, damp, lerp, smoothstep } from './util.js';
import { blobMaterial } from './car.js';

const PART_NAMES = ['body', 'head', 'arm_L', 'arm_R', 'leg_L', 'leg_R', 'tail', 'wing_L', 'wing_R', 'lid_L', 'lid_R'];
const LOOK = {
  dragon_skin: { color: 0xf0c440, roughness: 0.46, clearcoat: 0.35, clearcoatRoughness: 0.45, sheen: 0.5 },
  dragon_belly: { color: 0xfbeebf, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5, sheen: 0.4 },
  dragon_horn: { color: 0x9c4a17, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 },
  dragon_spine: { color: 0xb5571b, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.4 },
  dragon_wing: { color: 0xd8742a, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.5, side: THREE.DoubleSide },
  dragon_eye: { color: 0x0b0a0d, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03 },
  dragon_glint: { color: 0xffffff, roughness: 0.3, emissive: 0xffffff, emissiveIntensity: 0.55 },
  dragon_mouth: { color: 0x3a1a12, roughness: 0.6 },
  dragon_blush: { color: 0xf58f7c, roughness: 0.6 },
  dragon_tooth: { color: 0xffffff, roughness: 0.3, clearcoat: 0.6 },
  dragon_claw: { color: 0xf3e3bd, roughness: 0.4, clearcoat: 0.4 },
};
// skin: fine pebbled scales (a cellular relief in the part's own space, so they ride along with each limb),
// grooves a shade darker, the bumps fading out before they are small enough on screen to shimmer
const SKIN_VP = 'varying vec3 vObjP; attribute float aAO; varying float vAO;';
const SKIN_FP = `varying vec3 vObjP; varying float vAO;
vec3 skH3(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
// nearest and second-nearest feature distance, plus the offset from the nearest feature (for an analytic slope)
vec2 skCell(vec3 p, out vec3 toC){ vec3 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0; toC = vec3(0.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(x, y, z), r = f - (g + skH3(i + g) * 0.8 + 0.1); float d = length(r);
    if (d < d1) { d2 = d1; d1 = d; toC = r; } else if (d < d2) d2 = d; }
  return vec2(d1, d2); }`;
const SKIN_F = (freq, amp) => `{
  vec3 q = vObjP * ${freq.toFixed(1)};
  vec3 qx = dFdx(q), qy = dFdy(q);
  float k = (1.0 - smoothstep(0.18, 0.45, max(length(qx), length(qy)))) * ${amp.toFixed(2)};
  if (k > 0.001) {
    vec3 toC; vec2 c = skCell(q, toC);
    float edge = smoothstep(0.0, 0.24, c.y - c.x);            // 0 in the groove between two scales
    diffuseColor.rgb *= mix(1.0, 0.97 + 0.03 * edge, k) * (1.0 + 0.05 * k * (skH3(floor(q) + 3.0).x - 0.5));
    roughnessFactor = clamp(roughnessFactor + 0.06 * k * (1.0 - edge), 0.0, 1.0);
    // a soft dome per scale, h = 1 - d^2: its slope is analytic, so there are no 2x2-pixel steps
    vec3 g = -2.0 * toC;
    vec2 dh = vec2(dot(g, qx), dot(g, qy)) * ${(0.055 / freq).toFixed(5)} * k;
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
    normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
  }
}`;
// soft-body light: a plush character is not hard plastic, light scatters a little way through it. The terminator
// glows a warmer, deeper orange instead of going grey, and the side away from the sun stays a saturated yellow
const SKIN_WARM = `{
  diffuseColor.rgb *= vAO;
  vec3 Lv = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
  float ndl = dot(normal, Lv);
  float term = smoothstep(-0.35, 0.10, ndl) * (1.0 - smoothstep(0.10, 0.55, ndl));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.78, 0.52), term * 0.55 * (1.0 - uNight));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.96, 0.84, 0.60), (1.0 - smoothstep(-0.45, 0.15, ndl)) * 0.45);
}`;
// eyes: a glossy black disc gets a dark amber iris ring, lighter at the bottom where the street light bounces in,
// with faint radial fibres; the pupil and rim stay black so it still reads as a cartoon eye
const EYE_F = `{
  float r = length(vEye), aa = max(fwidth(r), 0.004);
  float iris = smoothstep(0.40 - aa, 0.40 + aa, r) * (1.0 - smoothstep(0.80 - aa, 0.80 + aa, r));
  float a = atan(vEye.y, vEye.x);
  float fib = 0.75 + 0.25 * sin(a * 23.0 + sin(a * 7.0) * 2.0) * sin(a * 11.0 + 1.3);
  vec3 ic = mix(vec3(0.10, 0.045, 0.02), vec3(0.42, 0.20, 0.06), smoothstep(0.15, -0.75, vEye.y)) * fib * (0.7 + 0.5 * smoothstep(0.45, 0.75, r));
  diffuseColor.rgb = mix(diffuseColor.rgb, ic, iris);
}`;
// per-vertex coordinates across each eye's face (0 at its centre, 1 at its rim), measured in the plane facing away
// from the middle of the head, so the iris shader does not depend on how the asset placed the eyes
function eyeCoords(group) {
  const meshes = []; group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  let headBox = null, best = 0;
  for (const m of meshes) { if (m.material.userData.look !== 'dragon_skin') continue; const b = new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position); const v = b.getSize(new THREE.Vector3()).lengthSq(); if (v > best) { best = v; headBox = b; } }
  if (!headBox) return;
  const hc = headBox.getCenter(new THREE.Vector3()), up = new THREE.Vector3(0, 1, 0);
  for (const m of meshes) {
    if (m.material.userData.look !== 'dragon_eye') continue;
    const pos = m.geometry.attributes.position, n = pos.count, out = new Float32Array(n * 2), p = new THREE.Vector3();
    for (const side of [1, -1]) {
      const box = new THREE.Box3(); let any = false;
      for (let i = 0; i < n; i++) { p.fromBufferAttribute(pos, i); if ((p.x - hc.x) * side >= 0) { box.expandByPoint(p); any = true; } }
      if (!any) continue;
      const c = box.getCenter(new THREE.Vector3()), f = c.clone().sub(hc).normalize(), u = new THREE.Vector3().crossVectors(up, f).normalize(), v = new THREE.Vector3().crossVectors(f, u);
      let rad = 1e-4; const d = new THREE.Vector3();
      for (let i = 0; i < n; i++) { p.fromBufferAttribute(pos, i); if ((p.x - hc.x) * side < 0) continue; d.subVectors(p, c); rad = Math.max(rad, Math.hypot(d.dot(u), d.dot(v))); }
      for (let i = 0; i < n; i++) { p.fromBufferAttribute(pos, i); if ((p.x - hc.x) * side < 0) continue; d.subVectors(p, c); out[i * 2] = d.dot(u) / rad; out[i * 2 + 1] = d.dot(v) / rad; }
    }
    m.geometry.setAttribute('aEye', new THREE.BufferAttribute(out, 2));
  }
}
let matCache = null;
function heroMaterial(name, src, hasColor) {
  matCache = matCache || new Map();
  const key = name + (hasColor ? 'c' : '');
  if (matCache.has(key)) return matCache.get(key);
  const L = LOOK[name] || {};
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.5, metalness: 0, vertexColors: !!hasColor, ...L });
  // the GLB's own base colour wins when the asset provides one that is not plain white
  // colours are art-directed here; the asset's own base colour is only used for materials this table does not know
  if (!L.color && src && src.color) m.color.setRGB(src.color[0], src.color[1], src.color[2]);
  m.envMapIntensity = 1.0; m.userData.look = name;
  const skin = name === 'dragon_skin' || name === 'dragon_belly';
  if (name === 'dragon_eye') patch(m, { key: 'hero-eye', vertPars: 'attribute vec2 aEye; varying vec2 vEye;', vert: 'vEye = aEye;', fragPars: 'varying vec2 vEye;', frag: EYE_F });
  else patch(m, skin ? { key: 'hero-' + name, vertPars: SKIN_VP, vert: 'vObjP = position; vAO = aAO;', fragPars: SKIN_FP, frag: (name === 'dragon_skin' ? SKIN_F(62.0, 1.0) : SKIN_F(40.0, 0.35)) + SKIN_WARM } : { key: 'hero' });
  matCache.set(key, m); return m;
}

let parsed = null;
export const hasHeroAsset = () => !!ASSETS.dragon;

function standIn() {
  // a round placeholder with the same part names and pivots, so the game runs without the Blender asset
  const sph = (r, sx, sy, sz, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), heroMaterial(mat)); m.scale.set(sx, sy, sz); m.position.set(x, y, z); return m; };
  const P = {};
  const grp = (name, pivot, ...meshes) => { const g = new THREE.Group(); g.position.fromArray(pivot); for (const m of meshes) g.add(m); P[name] = { group: g, pivot: new THREE.Vector3().fromArray(pivot) }; return g; };
  grp('body', [0, 0.30, 0], sph(0.30, 1, 1.12, 0.95, 'dragon_skin', 0, 0.16, 0), sph(0.26, 0.9, 1.0, 0.5, 'dragon_belly', 0, 0.14, 0.17));
  grp('head', [0, 0.66, 0.02], sph(0.27, 1.05, 0.95, 1, 'dragon_skin', 0, 0.22, 0.02), sph(0.12, 1.2, 0.8, 1, 'dragon_skin', 0, 0.15, 0.24),
    sph(0.05, 1, 1.15, 0.5, 'dragon_eye', 0.13, 0.25, 0.235), sph(0.05, 1, 1.15, 0.5, 'dragon_eye', -0.13, 0.25, 0.235),
    sph(0.045, 0.7, 1.6, 0.7, 'dragon_horn', 0.12, 0.47, -0.02), sph(0.045, 0.7, 1.6, 0.7, 'dragon_horn', -0.12, 0.47, -0.02));
  for (const s of [1, -1]) {
    const n = s > 0 ? 'L' : 'R';
    grp('arm_' + n, [0.25 * s, 0.56, 0.03], sph(0.075, 1, 2.0, 1, 'dragon_skin', 0.07 * s, -0.11, 0));
    grp('leg_' + n, [0.13 * s, 0.24, 0], sph(0.10, 1, 1.4, 1, 'dragon_skin', 0, -0.10, 0), sph(0.10, 1.05, 0.55, 1.5, 'dragon_skin', 0, -0.19, 0.05));
    grp('wing_' + n, [0.10 * s, 0.66, -0.22], sph(0.11, 1.5, 1, 0.12, 'dragon_wing', 0.13 * s, 0.05, -0.02));
    grp('lid_' + n, [0.13 * s, 0.91, 0.255], sph(0.054, 1, 1.15, 0.5, 'dragon_skin', 0, 0, 0));
  }
  grp('tail', [0, 0.30, -0.24], sph(0.11, 0.9, 0.8, 2.2, 'dragon_skin', 0, 0.02, -0.2), sph(0.08, 1.3, 0.5, 1, 'dragon_spine', 0, 0.06, -0.43));
  return { P, height: 1.15 };
}

function fromGLB() {
  parsed = parsed || parseGLB(ASSETS.dragon);
  const P = {}; let top = 0;
  for (const name of PART_NAMES) {
    const n = parsed.nodes.find((q) => q.name === name); if (!n) continue;
    const g = new THREE.Group(), pivot = new THREE.Vector3().setFromMatrixPosition(n.world);
    g.position.copy(pivot);
    for (const q of parsed.nodes) {
      if (!parsed.under(q, n)) continue;
      // bake each primitive into the part's pivot frame (rotation and scale included, translation removed)
      const rel = new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z).multiply(q.world);
      for (const pr of q.primitives) {
        const geo = pr.geometry.clone().applyMatrix4(rel); geo.computeBoundingBox();
        top = Math.max(top, geo.boundingBox.max.y + pivot.y);
        const mesh = new THREE.Mesh(geo, heroMaterial(pr.material.name, pr.material, !!geo.attributes.color));
        mesh.castShadow = true; mesh.receiveShadow = true; g.add(mesh);
      }
    }
    P[name] = { group: g, pivot };
  }
  return { P, height: top || 1.15 };
}

// Contact occlusion baked per vertex: every part is a round occluder for the others, so the creases where the head
// sits on the body, the arms hang against it and the legs meet the belly darken the way a real soft toy's do
// (a screen-space pass cannot see into gaps this small). Computed once in the rest pose; the limbs only swing a little.
function bakeAO(P) {
  const occ = [], tmp = new THREE.Matrix4();
  for (const [name, { group }] of Object.entries(P)) {
    group.updateMatrix();
    for (const m of group.children) {
      if (!m.isMesh) continue;
      m.updateMatrix(); tmp.multiplyMatrices(group.matrix, m.matrix);
      const box = new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position).applyMatrix4(tmp);
      const sz = box.getSize(new THREE.Vector3()), r = (sz.x + sz.y + sz.z) / 6;
      if (r > 0.05) occ.push({ part: name, c: box.getCenter(new THREE.Vector3()), r: r * 0.92 });
    }
  }
  const pv = new THREE.Vector3(), nv = new THREE.Vector3(), d = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const [name, { group }] of Object.entries(P)) {
    for (const m of group.children) {
      if (!m.isMesh) continue;
      m.updateMatrix(); tmp.multiplyMatrices(group.matrix, m.matrix); nm.getNormalMatrix(tmp);
      const pos = m.geometry.attributes.position, nrm = m.geometry.attributes.normal, n = pos.count, ao = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        pv.fromBufferAttribute(pos, i).applyMatrix4(tmp);
        if (nrm) nv.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize(); else nv.set(0, 1, 0);
        let s = 0;
        for (const o of occ) {
          if (o.part === name) continue;
          d.subVectors(o.c, pv); const L = Math.max(d.length(), 1e-4);
          const cos = d.dot(nv) / L; if (cos <= 0) continue;
          const k = Math.min(1, (o.r * o.r) / (L * L)); s += cos * k * k * k;            // concentrated at the contact
        }
        ao[i] = Math.max(0.45, 1 - 0.75 * s);
      }
      m.geometry.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
    }
  }
}

/** One animated dragon. `pose(dt, s)` drives every joint from a small state object. */
export function createHero() {
  const { P, height } = hasHeroAsset() ? fromGLB() : standIn();
  bakeAO(P);
  if (P.head) eyeCoords(P.head.group);
  const root = new THREE.Group();                       // origin at the feet, facing +Z
  const hip = new THREE.Group(); root.add(hip);         // whole-body bob, lean and tumble happen here
  const part = (n) => (P[n] ? P[n].group : new THREE.Group());
  const body = part('body'), head = part('head'), tail = part('tail');
  const armL = part('arm_L'), armR = part('arm_R'), legL = part('leg_L'), legR = part('leg_R');
  const wingL = part('wing_L'), wingR = part('wing_R'), lidL = part('lid_L'), lidR = part('lid_R');
  const bp = P.body ? P.body.pivot.clone() : new THREE.Vector3(0, 0.3, 0);
  hip.position.copy(bp);
  // everything hangs off the pelvis; the head carries its eyelids
  const rel = (g, parentPivot) => { g.position.sub(parentPivot); return g; };
  body.position.set(0, 0, 0); hip.add(body);
  for (const g of [head, tail, armL, armR, wingL, wingR, legL, legR]) hip.add(rel(g, bp));
  const hp = P.head ? P.head.pivot.clone() : new THREE.Vector3(0, 0.66, 0);
  for (const g of [lidL, lidR]) head.add(rel(g, hp));
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const rest = new Map(); for (const g of [body, head, tail, armL, armR, wingL, wingR, legL, legR]) rest.set(g, g.position.clone());

  const a = { phase: 0, blinkT: 2, blink: 0, sit: 0, air: 0, glide: 0, swim: 0, tumble: 0, dance: 0, fall: 0, moveK: 0, turn: 0, t: 0, squash: 0, roar: 0 };
  /**
   * s: { speed (m/s over ground), run 0..1, air bool, vy, glide bool, swim bool, sit 0..1, tumble 0..1 (spin angle supplied in tumbleA),
   *      dance bool, turn (rad/s), freefall 0..1, canopy 0..1, roar 0..1, land (impulse 0..1) }
   */
  function pose(dt, s) {
    a.t += dt;
    const sp = s.speed || 0, k = (target, cur, rate = 10) => damp(cur, target, rate, dt);
    a.moveK = k(clamp(sp / 2.2, 0, 1), a.moveK, 9);
    a.air = k(s.air ? 1 : 0, a.air, 14); a.glide = k(s.glide ? 1 : 0, a.glide, 12); a.swim = k(s.swim ? 1 : 0, a.swim, 8);
    a.sit = k(s.sit || 0, a.sit, 10); a.dance = k(s.dance ? 1 : 0, a.dance, 8); a.turn = k(clamp(s.turn || 0, -4, 4), a.turn, 8);
    a.fall = k(s.freefall || 0, a.fall, 8); a.roar = k(s.roar || 0, a.roar, 16);
    a.squash = Math.max(0, a.squash - dt * 4.5); if (s.land) a.squash = Math.max(a.squash, s.land);
    const runK = clamp((sp - 3.6) / 3.5, 0, 1), can = s.canopy || 0;
    // stride: short legs, quick steps
    a.phase += dt * (5.2 + sp * 1.55) * (a.swim > 0.5 ? 0.7 : 1) * (sp > 0.15 || a.swim > 0.5 ? 1 : 0);
    const ph = a.phase, sw = Math.sin(ph), cw = Math.cos(ph), T = a.t;
    const g = (1 - a.air) * (1 - a.sit) * (1 - a.swim) * (1 - a.fall) * (1 - can);      // weight of ground locomotion
    const amp = a.moveK * g * lerp(0.55, 0.95, runK);
    const idle = (1 - a.moveK) * g;
    const breath = Math.sin(T * 2.1);
    const dn = a.dance * (1 - a.air), beat = T * 7.4;

    // ---- pelvis: bob, waddle, lean, squash on landing ----
    const bob = Math.abs(sw) * 0.035 * amp + breath * 0.006 * idle + Math.abs(Math.sin(beat)) * 0.07 * dn;
    hip.position.set(bp.x, bp.y + bob - a.sit * 0.02 - a.squash * 0.06, bp.z);
    hip.rotation.set(
      amp * (0.10 + 0.20 * runK) + a.glide * 0.75 + a.swim * 0.8 - a.sit * 0.10 + a.fall * 0.0 + can * 0.05,
      cw * 0.10 * amp + Math.sin(beat * 0.5) * 0.5 * dn,
      -sw * 0.11 * amp - a.turn * 0.05 * a.moveK + Math.sin(beat) * 0.10 * dn, 'YXZ');
    const sq = 1 - a.squash * 0.16; hip.scale.set(1 + a.squash * 0.10, sq, 1 + a.squash * 0.10);

    // ---- legs ----
    const legA = sw * 0.85 * amp, tuck = a.air * (1 - a.glide) * 0.55;
    const kick = Math.sin(T * 9.0) * 0.5 * a.swim, splay = a.fall * 0.5 + a.glide * 0.9;
    legL.rotation.set(-legA - tuck - a.sit * 1.45 + kick + splay + can * -0.25 + Math.max(0, Math.sin(beat)) * 0.35 * dn, 0, a.fall * 0.45 + a.sit * 0.12 + can * 0.08);
    legR.rotation.set(legA - tuck - a.sit * 1.45 - kick + splay + can * -0.25 + Math.max(0, -Math.sin(beat)) * 0.35 * dn, 0, -a.fall * 0.45 - a.sit * 0.12 - can * 0.08);
    // lift the stepping foot a little by shortening its reach
    legL.position.copy(rest.get(legL)); legR.position.copy(rest.get(legR));
    legL.position.y += Math.max(0, cw) * 0.035 * amp; legR.position.y += Math.max(0, -cw) * 0.035 * amp;

    // ---- arms: counter-swing, flail in the air, reach for the wheel when seated ----
    const armA = sw * 0.75 * amp, up = a.air * (1 - a.glide) * 1.25 + a.fall * 1.25 + a.glide * 0.55 + can * 1.75;
    const flail = Math.sin(T * 17) * 0.22 * a.air * (1 - a.glide) + Math.sin(T * 11) * 0.12 * a.fall;
    const paddle = Math.sin(T * 9.0 + 1.5) * 0.7 * a.swim;
    const wave = dn * (0.9 + 0.5 * Math.sin(beat));
    armL.rotation.set(armA - a.sit * 1.15 - paddle - a.swim * 0.9 - a.roar * 0.5, 0, up + flail + wave + runK * amp * 0.25 + idle * breath * 0.03);
    armR.rotation.set(-armA - a.sit * 1.15 + paddle - a.swim * 0.9 - a.roar * 0.5, 0, -up + flail - dn * (0.9 - 0.5 * Math.sin(beat)) - runK * amp * 0.25 - idle * breath * 0.03);

    // ---- head: steadies itself, looks into turns, bobs to the beat ----
    head.rotation.set(-(amp * 0.10 + a.glide * 0.32 + a.swim * 0.6) + breath * 0.02 * idle - a.roar * 0.35 + a.fall * -0.5 + Math.sin(beat) * 0.10 * dn + can * 0.25,
      -cw * 0.06 * amp + clamp(a.turn * 0.16, -0.5, 0.5) + Math.sin(T * 0.6) * 0.20 * idle, sw * 0.05 * amp + Math.sin(beat * 0.5) * 0.14 * dn, 'YXZ');
    head.scale.setScalar(1 + a.roar * 0.05);

    // ---- tail: follows the hips late, wags when idle or happy ----
    tail.rotation.set(0.10 * amp + a.glide * 0.5 + a.air * 0.3 + a.sit * 0.75 + a.fall * 0.5 + Math.sin(T * 1.7) * 0.05 * idle,
      Math.sin(ph - 1.1) * 0.45 * amp + Math.sin(T * 2.6) * 0.30 * idle + Math.sin(beat) * 0.6 * dn + a.turn * 0.12 + Math.sin(T * 9) * 0.35 * a.swim, 0, 'YXZ');

    // ---- wings: far too small, they try anyway ----
    const flap = Math.sin(T * 46) * (0.42 * a.glide + 0.38 * a.air * (1 - a.glide) + 0.3 * a.fall) + Math.sin(T * 30) * 0.3 * runK * amp + Math.sin(T * 3.1) * 0.10 * idle + Math.sin(beat * 2) * 0.4 * dn;
    wingL.rotation.set(0, -0.15 - flap * 0.4, 0.12 + flap * 0.8); wingR.rotation.set(0, 0.15 + flap * 0.4, -0.12 - flap * 0.8);

    // ---- blink ----
    a.blinkT -= dt; if (a.blinkT < 0) { a.blink = 0.13; a.blinkT = 1.6 + Math.random() * 3.8; }
    a.blink = Math.max(0, a.blink - dt);
    const shut = a.blink > 0 || (s.tumble || 0) > 0.05 || a.squash > 0.5;
    lidL.visible = lidR.visible = shut;
  }
  pose(0.016, { speed: 0 });
  return { root, hip, pose, height, anim: a, parts: { body, head, tail, armL, armR, legL, legR, wingL, wingR } };
}

/** Put a seated dragon behind the wheel of a car body group. `at` = [x, y, z, scale] in car coordinates. */
export function seatDriver(body, at = []) {
  const h = createHero();
  h.root.position.set(at[0] || 0.37, at[1] || 0.30, at[2] || -0.38); h.root.scale.setScalar(at[3] || 0.74);
  for (let i = 0; i < 40; i++) h.pose(1 / 30, { sit: 1 });
  body.add(h.root);
  return h;
}

/**
 * The same dragon as a skydiver: drop-in for the jumper model the Skydiver class poses
 * (root, setPose({ box, track, arch, canopy, brake, stand }), uni.uFlut).
 */
export function createHeroJumper() {
  const h = createHero(), root = new THREE.Group(); root.add(h.root);
  const strapMat = patch(new THREE.MeshStandardMaterial({ color: 0x1b1c21, roughness: 0.8 }), { key: 'strap' });
  const straps = [1, -1].map(() => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 1, 6).translate(0, 0.5, 0), strapMat); m.castShadow = true; m.visible = false; root.add(m); return m; });
  // the far end of each arm is the hand that holds the riser
  const tips = [h.parts.armL, h.parts.armR].map((arm) => {
    const far = new THREE.Vector3(); let best = -1;
    arm.traverse((o) => { if (!o.isMesh) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i += 7) { _t.fromBufferAttribute(p, i).multiply(o.scale).add(o.position); const d = _t.lengthSq(); if (d > best) { best = d; far.copy(_t); } } });
    return far.multiplyScalar(0.88);
  });
  const st = { speed: 0, air: false, freefall: 0, canopy: 0 }, up = new THREE.Vector3(0, 1, 0);
  function setPose(w) {
    const ff = (w.box || 0) + (w.track || 0) + (w.arch || 0), can = (w.canopy || 0) + (w.brake || 0), stand = w.stand || 0, sum = ff + can + stand || 1;
    st.freefall = ff / sum; st.canopy = can / sum;
    h.root.position.y = (ff * -0.55 + can * -0.70 + stand * -0.98) / sum;
    h.pose(1 / 60, st);
    const show = can / sum > 0.35;
    if (show) root.updateWorldMatrix(true, true);
    straps.forEach((m, i) => {
      m.visible = show; if (!show) return;
      const arm = i === 0 ? h.parts.armL : h.parts.armR, s = i === 0 ? 1 : -1;
      _t.copy(tips[i]); arm.localToWorld(_t); root.worldToLocal(_t);
      m.position.set(s * 0.16, 0.52, 0); _t.sub(m.position);
      const len = _t.length(); m.scale.set(1, len, 1); m.quaternion.setFromUnitVectors(up, _t.multiplyScalar(1 / len));
    });
  }
  setPose({ stand: 1 });
  return { root, setPose, uni: { uFlut: { value: 0 } }, hands: [], mat: null };
}

// ---------------------------------------------------------------------------------------------------------------
const WALK = 2.5, RUN = 6.6, RADIUS = 0.36, STEP = 0.55, GRAV = 23;
const SAY_OUCH = ['咚。', '没事，我是龙。', '是那辆车的错。', '咻——哎哟。', '五星好评，还想再弹一次。', '我的尾巴！'];

const _up = new THREE.Vector3(0, 1, 0), _bn = new THREE.Vector3();
export class Walker {
  constructor(scene) {
    this.hero = createHero(); this.root = this.hero.root; this.root.visible = false; scene.add(this.root);
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.25).rotateX(-Math.PI / 2), blobMaterial()); this.blob.renderOrder = 2; this.blob.visible = false; scene.add(this.blob);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.heading = 0; this.y = 0;
    this.onGround = true; this.jumps = 0; this.gliding = false; this.swimming = false; this.dance = false;
    this.tumble = 0; this.tumbleA = 0; this.tumbleAxis = new THREE.Vector3(1, 0, 0); this.air = 0; this.peakFall = 0;
    this.input = { mx: 0, mz: 0, run: 0, jump: false, hold: false };
    this.speed = 0; this.turnRate = 0; this.event = null; this.roar = 0; this.landK = 0; this.ride = null; this.active = false; this.said = 0;
  }
  place(x, z, heading = 0, y = null) {
    this.pos.set(x, y === null ? this.floor(x, z, 1e9).h : y, z); this.vel.set(0, 0, 0); this.heading = heading; this.onGround = y === null; this.tumble = 0; this.jumps = 0; this.gliding = false;
    this.root.visible = true; this.sync(0.016);
  }
  /** Highest thing under (x, z) that the feet at height `feet` can stand on. */
  floor(x, z, feet) {
    // stand on the ground as drawn: out in the country the terrain mesh is coarse and lies up to a metre off H, which
    // sank the dragon to its horns in the hamlets (Rainier's dome has its own surface, above H)
    const gh = groundHeight(x, z);
    let h = gh > H(x, z) + 0.01 ? gh + cliffAt(x, z) : groundMeshH(x, z), kind = 'ground', ride = null;
    const sh = surfaceH(x, z); if (sh > h) h = sh;
    const list = collidersNear(x, z);
    for (let i = 0; i < list.length; i++) { const c = list[i]; if (c.top < 1e8 && !c.trunk && x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1 && c.top <= feet + STEP && c.top > h) { h = c.top; kind = 'roof'; } }
    const d = dynamicAt(x, z); if (d && d.top <= feet + STEP && d.top > h) { h = d.top; kind = 'dyn'; ride = d; }
    if (h < -0.62) { h = -0.62; kind = 'water'; }
    return { h, kind, ride };
  }
  update(dt, traffic, car) {
    if (!this.active) return;
    const inp = this.input, p = this.pos, v = this.vel;
    // carried by whatever we stand on (ferry, duck, saucer)
    if (this.ride) { const d = this.ride.d; p.x += d.x - this.ride.x; p.z += d.z - this.ride.z; this.ride.x = d.x; this.ride.z = d.z; }
    const tumbling = this.tumble > 0;
    let mx = inp.mx, mz = inp.mz; const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
    if (tumbling || this.dance && ml < 0.1) { mx = mz = 0; } else if (ml > 0.1) this.dance = false;
    const top = this.swimming ? 2.1 : lerp(WALK, RUN, inp.run) * (this.gliding ? 1.25 : 1);
    const acc = this.onGround ? 34 : this.gliding ? 10 : 7;
    if (!tumbling) {
      const tx = mx * top, tz = mz * top, dvx = tx - v.x, dvz = tz - v.z, dl = Math.hypot(dvx, dvz), st = acc * dt;
      if (this.onGround || ml > 0.05) { if (dl <= st) { v.x = tx; v.z = tz; } else { v.x += dvx / dl * st; v.z += dvz / dl * st; } }
      if (ml > 0.1) { const want = Math.atan2(mx, mz); let d = want - this.heading; d = Math.atan2(Math.sin(d), Math.cos(d)); const turn = d * Math.min(1, dt * 13); this.heading += turn; this.turnRate = turn / Math.max(dt, 1e-4); } else this.turnRate = 0;
    } else { this.turnRate = 0; if (this.onGround) { v.x *= Math.exp(-dt * 2.2); v.z *= Math.exp(-dt * 2.2); } }
    // jump, flutter-jump, glide
    if (inp.jump && !tumbling) {
      if (this.onGround || this.swimming) { v.y = this.swimming ? 6.2 : 8.3; this.onGround = false; this.jumps = 1; this.event = 'jump'; this.ride = null; }
      else if (this.jumps < 2) { v.y = Math.max(v.y, 0) * 0.3 + 7.4; this.jumps = 2; this.event = 'flap'; }
    }
    inp.jump = false;
    this.gliding = !this.onGround && !tumbling && inp.hold && v.y < -0.5 && this.jumps >= 1;
    v.y -= GRAV * dt;
    if (this.gliding) v.y = Math.max(v.y, -2.4);
    if (!this.onGround) this.peakFall = Math.max(this.peakFall, -v.y);
    p.x += v.x * dt; p.z += v.z * dt; p.y += v.y * dt;

    // walls: push a circle out of every box whose top is above stepping height
    for (let it = 0; it < 2; it++) {
      const list = collidersNear(p.x, p.z);
      for (let i = 0; i < list.length; i++) {
        const c = list[i]; if (c.top <= p.y + STEP) continue;
        const nx = clamp(p.x, c.x0, c.x1), nz = clamp(p.z, c.z0, c.z1); let dx = p.x - nx, dz = p.z - nz; const d2 = dx * dx + dz * dz;
        if (d2 >= RADIUS * RADIUS) continue;
        if (d2 < 1e-8) { const l = p.x - c.x0, r = c.x1 - p.x, t = p.z - c.z0, b = c.z1 - p.z, m = Math.min(l, r, t, b); if (m === l) p.x = c.x0 - RADIUS; else if (m === r) p.x = c.x1 + RADIUS; else if (m === t) p.z = c.z0 - RADIUS; else p.z = c.z1 + RADIUS; }
        else { const d = Math.sqrt(d2); dx /= d; dz /= d; p.x += dx * (RADIUS - d); p.z += dz * (RADIUS - d); const vn = v.x * dx + v.z * dz; if (vn < 0) { v.x -= dx * vn * (tumbling ? 1.6 : 1); v.z -= dz * vn * (tumbling ? 1.6 : 1); } }
      }
    }
    // the parked hero car is solid; moving traffic sends the dragon flying
    if (car) for (const off of [1.3, -1.2, 0]) {
      const cx = car.pos.x + Math.sin(car.heading) * off, cz = car.pos.z + Math.cos(car.heading) * off, dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz), rr = RADIUS + 0.98;
      if (d < rr && d > 1e-4 && p.y < car.y + 1.2) { p.x += dx / d * (rr - d); p.z += dz / d * (rr - d); }
    }
    if (traffic && !tumbling && p.y < H(p.x, p.z) + 1.6) {
      for (const o of traffic.near(p.x, p.z, 2.4)) {
        const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz), rr = RADIUS + 1.05;
        if (d >= rr || d < 1e-4) continue;
        const cs = o.car ? Math.abs(o.car.v || 0) : 0;
        if (cs > 2.5) {
          const ax = o.car.lane.axis === 'z' ? 0 : o.car.lane.dir, az = o.car.lane.axis === 'z' ? o.car.lane.dir : 0;
          this.knock(ax * cs * 0.9 + dx / d * 2.5, 5.5 + cs * 0.28, az * cs * 0.9 + dz / d * 2.5); this.event = 'hit'; o.car.bump = 1.2; break;
        } else { p.x += dx / d * (rr - d); p.z += dz / d * (rr - d); }
      }
    }

    // ground, roofs, moving decks, water
    const f = this.floor(p.x, p.z, p.y); this.floorH = f.h;
    const wasAir = !this.onGround;
    if (p.y <= f.h) {
      if (wasAir) {
        const hard = this.peakFall;
        if (f.kind === 'water') { if (hard > 3) this.event = 'splash'; }
        else if (tumbling && hard > 5 && this.bounces < 2) { this.bounces++; v.y = hard * 0.42; p.y = f.h + 0.01; this.event = 'bounce'; this.peakFall = 0; }
        else { this.landK = clamp(hard / 14, 0.15, 1); this.event = hard > 15 && !this.wasGliding ? 'thud' : 'land'; }
      }
      if (!(tumbling && v.y > 0)) { p.y = f.h; v.y = 0; this.onGround = true; this.jumps = 0; this.peakFall = 0; this.ride = f.ride ? { d: f.ride, x: f.ride.x, z: f.ride.z } : null; }
    } else if (p.y > f.h + 0.12) { if (this.onGround) { this.jumps = 1; this.peakFall = 0; } this.onGround = false; this.ride = null; }
    else if (this.onGround) { p.y = f.h; v.y = 0; }      // hug gentle slopes and kerbs
    this.wasGliding = this.gliding;
    this.swimming = f.kind === 'water' && this.onGround;
    this.surface = f.kind;
    if (tumbling) {
      this.tumble -= dt; this.tumbleA += dt * (this.onGround ? 4 : 11);
      if (this.tumble <= 0 && !this.onGround) this.tumble = 0.05;
      if (this.tumble <= 0) { this.tumble = 0; this.tumbleA = 0; this.event = 'up'; }
    }
    this.speed = Math.hypot(v.x, v.z); this.air = this.onGround ? 0 : this.air + dt;
    this.roar = Math.max(0, this.roar - dt * 2.2);
    this.sync(dt);
  }
  /** Sent flying: by traffic, by the hero car, by anything with momentum. */
  knock(vx, vy, vz) { this.vel.set(vx, vy, vz); this.onGround = false; this.tumble = 1.7; this.tumbleA = 0; this.bounces = 0; this.peakFall = 0; this.jumps = 2; this.dance = false; this.ride = null; this.tumbleAxis.set(vz, 0, -vx).normalize(); if (!isFinite(this.tumbleAxis.x)) this.tumbleAxis.set(1, 0, 0); }
  ouch() { this.said = (this.said + 1) % SAY_OUCH.length; return SAY_OUCH[this.said]; }
  sync(dt) {
    const r = this.root, h = this.hero;
    r.position.copy(this.pos); if (this.swimming) r.position.y += Math.sin(performance.now() * 0.004) * 0.03;
    // contact shadow on whatever is underneath, fading and spreading with height
    { const fh = this.floorH === undefined ? this.pos.y : this.floorH, up = Math.max(0, this.pos.y - fh), k = 1 + up * 0.25; this.blob.visible = r.visible && !this.swimming && up < 14; this.blob.position.set(this.pos.x, fh + 0.04, this.pos.z); this.blob.scale.set(k, 1, k); this.blob.material.opacity = 1 / (1 + up * 0.6);
      // lie on the slope: a flat card on a hillside sinks half into it, and the ground cuts the shadow along a hard line
      // (a step such as a kerb is not a slope: ignore a sample that jumps)
      if (this.blob.visible) {
        const e = 0.5, hx0 = this.floor(this.pos.x - e, this.pos.z, fh + 1).h, hx1 = this.floor(this.pos.x + e, this.pos.z, fh + 1).h;
        const hz0 = this.floor(this.pos.x, this.pos.z - e, fh + 1).h, hz1 = this.floor(this.pos.x, this.pos.z + e, fh + 1).h;
        const gx = Math.abs(hx1 - hx0) < 0.6 ? (hx1 - hx0) / (2 * e) : 0, gz = Math.abs(hz1 - hz0) < 0.6 ? (hz1 - hz0) / (2 * e) : 0;
        _bn.set(-gx, 1, -gz).normalize(); this.blob.quaternion.setFromUnitVectors(_up, _bn);
      } }
    r.rotation.set(0, this.heading, 0);
    if (this.tumble > 0) { _q.setFromAxisAngle(this.tumbleAxis, this.tumbleA); r.quaternion.premultiply(_q); r.position.y += 0.45; }
    h.pose(dt, { speed: this.speed, run: this.input.run, air: !this.onGround && this.air > 0.06, vy: this.vel.y, glide: this.gliding, swim: this.swimming, dance: this.dance, turn: this.turnRate, tumble: this.tumble, roar: this.roar, land: this.landK });
    this.landK = 0;
    // footfalls: one per half stride
    const st = Math.floor(h.anim.phase / Math.PI); if (st !== this.stepN) { this.stepN = st; if (this.onGround && this.speed > 1 && !this.swimming && this.tumble <= 0) this.stepped = true; }
  }
}
const _q = new THREE.Quaternion();

/** Third-person camera: drag to orbit, drifts back behind the dragon while it moves, never goes through walls. */
export class WalkCam {
  constructor(camera) { this.camera = camera; this.yaw = Math.PI; this.pitch = 0.1; this.dist = 4.4; this.cur = 4.4; this.target = new THREE.Vector3(); this.idle = 9; this.fov = 52; }
  orbit(dx, dy) { this.yaw -= dx * 0.0055; this.pitch = clamp(this.pitch + dy * 0.004, -0.5, 1.25); this.idle = 0; }
  zoom(k) { this.dist = clamp(this.dist * k, 2.2, 11); }
  snap(w) { this.yaw = w.heading + Math.PI; this.pitch = 0.1; this.target.copy(w.pos).y += 1.15; this.cur = this.dist; this.idle = 9; }
  /** Direction the stick's "forward" maps to, on the ground plane. */
  forward(out) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  update(dt, w) {
    this.idle += dt;
    // settle behind the dragon when it is going somewhere and the player is not steering the camera
    if (this.idle > 1.6 && w.speed > 1.2 && w.tumble <= 0) { let d = w.heading + Math.PI - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * 1.4); }
    _t.copy(w.pos); _t.y += 1.15 + (w.tumble > 0 ? 0.3 : 0);
    this.target.x = damp(this.target.x, _t.x, 16, dt); this.target.z = damp(this.target.z, _t.z, 16, dt); this.target.y = damp(this.target.y, _t.y, w.onGround ? 9 : 14, dt);
    const cp = Math.cos(this.pitch), dx = Math.sin(this.yaw) * cp, dy = Math.sin(this.pitch), dz = Math.cos(this.yaw) * cp;
    // pull in when a wall or the ground is in the way
    let want = this.dist * (w.gliding ? 1.35 : 1) * (1 + smoothstep(4, 9, w.speed) * 0.12);
    for (let i = 1; i <= 10; i++) {
      const t = i / 10 * want, x = this.target.x + dx * t, y = this.target.y + dy * t, z = this.target.z + dz * t;
      if (blocked(x, Math.max(y, groundHeight(x, z) + 0.3), z)) { want = Math.max(0.9, (i - 1) / 10 * want); break; }
    }
    this.cur = want < this.cur ? want : damp(this.cur, want, 3.5, dt);
    const c = this.camera;
    c.position.set(this.target.x + dx * this.cur, this.target.y + dy * this.cur, this.target.z + dz * this.cur);
    const gy = Math.max(groundHeight(c.position.x, c.position.z), groundMeshH(c.position.x, c.position.z), -0.3) + 0.22; if (c.position.y < gy) c.position.y = gy;
    // when the boom is lying on the ground, look up past the dragon rather than into its back
    const lift = Math.max(0, c.position.y - (this.target.y + dy * this.cur)) + Math.max(0, -this.pitch) * 2.2;
    c.up.set(0, 1, 0); c.lookAt(this.target.x - dx * lift * 1.5, this.target.y + 0.12 + lift * 1.6, this.target.z - dz * lift * 1.5);
    const fov = this.fov + smoothstep(4, 8, w.speed) * 5 + (w.gliding ? 6 : 0);
    if (Math.abs(c.fov - fov) > 0.02) { c.fov = damp(c.fov, fov, 5, dt); c.updateProjectionMatrix(); }
  }
}
const _t = new THREE.Vector3();
function blocked(x, y, z) {
  const list = collidersNear(x, z);
  for (let i = 0; i < list.length; i++) { const c = list[i]; if (!c.trunk && x > c.x0 - 0.25 && x < c.x1 + 0.25 && z > c.z0 - 0.25 && z < c.z1 + 0.25 && y < c.top + 0.2) return true; }   // trunks are screened open instead (foliage.js)
  return false;
}
void insideCollider;
