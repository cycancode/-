// Real grass around the camera on the Seattle Center lawns, the Queen Anne yards and the suburbs' lawns: a field of short, individually modelled blades,
// laid out on a 1 m grid that follows the camera, standing on the ground mesh, coloured like the turf painted
// under them, leaning with the mowing stripes (which is what makes stripes on a real lawn) and stirring in the wind.
// The lawn/paving test runs per blade in the vertex shader with the same formulas as ground.js, so no blade
// ever stands on a path, the plaza or the fountain.
import * as THREE from 'three';
import { patch } from './atmosphere.js';
import { NOISE_GLSL } from './util.js';
import { groundMeshH } from './ground.js';
import { YARD_RECTS } from './yards.js';
import { lawnAt, hamletD } from './suburbs.js';

const R = 20;                 // field radius (m)
const B_NEAR = 150, B_FAR = 56, R_NEAR = 8;   // blades per square metre, inside / outside R_NEAR
const PARK = { x0: 211.5, x1: 488.5, z0: -228.5, z1: 108.5 };
const N = { x: 350, z: -70 }, FOUNT = { x: 285, z: 30 };
// Queen Anne's front and back yards: inside the street grid, north of the slope's foot (z < YARD_Z), clear of the sidewalks
const YARD_Z = -365, GRID = { x0: -11.5, x1: 811.5, z0: -971.5, z1: 1691.5 };
const KPAD = { x0: 121, x1: 179, z0: -697.5, z1: -678.6 };     // Kerry Park's terrace (its rail stands at z -679.1): paved, no blades
const roadD = (x, z) => Math.min(Math.abs(((x + 50) % 100 + 100) % 100 - 50), Math.abs(((z + 960 + 60) % 120 + 120) % 120 - 60));
const inPark = (x, z) => x + 1 > PARK.x0 && x < PARK.x1 && z + 1 > PARK.z0 && z < PARK.z1;
const yardZone = (x, z) => x > GRID.x0 && x < GRID.x1 && z > GRID.z0 && z < YARD_Z && !inPark(x, z);

// JS twin of the ground shader's Seattle Center paving, used only to skip cells that are paved right through
function pavedJS(x, z, m) {
  const nx = x - N.x, nz = z - N.z, r = Math.hypot(nx, nz);
  if (r < 47.5 - m) return true;
  if (Math.abs(r - 96) < 3.4 - m) return true;
  if (Math.abs(nx) < 4.5 - m || Math.abs(nz) < 4.5 - m) return true;
  if (r < 400 && Math.abs(Math.abs(nx) - Math.abs(nz)) < 4.2 - m) return true;
  return Math.hypot(x - FOUNT.x, z - FOUNT.z) < 18 - m;
}

function bladePatch(B, seed) {
  // one square metre of blades; each blade is a tapered strip of three triangles bent by the vertex shader
  const T = [0, 0.55, 1], W = [1, 0.62, 0];
  const pos = [], bl = [], idx = [];
  let rs = seed; const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647);
  for (let b = 0; b < B; b++) {
    const lx = rnd(), lz = rnd(), r1 = rnd(), r2 = rnd(), base = pos.length / 3;
    for (let k = 0; k < 3; k++) for (const s of k === 2 ? [0] : [-1, 1]) { pos.push(s * W[k], T[k], 0); bl.push(lx, lz, r1, r2); }
    // verts: 0,1 | 2,3 | 4
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aB', new THREE.Float32BufferAttribute(bl, 4));
  g.setIndex(idx);
  return g;
}

const VERT_PARS = NOISE_GLSL + /* glsl */ `
attribute vec4 aB; attribute vec2 aCell; attribute vec4 aCH; attribute float aK;
varying vec2 vRoot; varying float vT, vYard, vFar, vLt;
bool gPaved(vec2 p){
  vec2 np = p - vec2(${N.x.toFixed(1)}, ${N.z.toFixed(1)}); float r = length(np);
  if (r < 47.5 || abs(r - 96.0) < 3.4 || abs(np.x) < 4.5 || abs(np.y) < 4.5) return true;
  if (r < 400.0 && abs(abs(np.x) - abs(np.y)) < 4.2) return true;
  return length(p - vec2(${FOUNT.x.toFixed(1)}, ${FOUNT.z.toFixed(1)})) < 18.0;
}
`;
const VERT_BEGIN = /* glsl */ `
  vec2 root = aCell + aB.xy;
  float ht = mix(mix(aCH.x, aCH.y, aB.x), mix(aCH.z, aCH.w, aB.x), aB.y);
  vec3 rootW = vec3(root.x, ht, root.y);
  float camD = length(rootW - cameraPosition);
  bool inP = root.x > ${PARK.x0} && root.x < ${PARK.x1} && root.y > ${PARK.z0} && root.y < ${PARK.z1};
  float rdB = min(abs(mod(root.x + 50.0, 100.0) - 50.0), abs(mod(root.y + 1020.0, 120.0) - 60.0));
  bool kerryL = root.x > 111.5 && root.x < 188.5 && root.y > -708.5 && root.y < -611.5;
  bool yard = !inP && root.y < ${YARD_Z.toFixed(1)} && rdB > 11.9 && (kerryL || fbm(root * 0.05 + 2.0) > 0.33);
  // a suburban lawn cell (suburbs.js lawnAt, tested per cell on the CPU): aK = 1 + the lot's lawn kind
  bool sub = aK > 0.5;
  bool lawn = sub || (inP && !gPaved(root)) || yard;
  // thinner with distance (fewer blades, each shrinking away) so the far edge of the field never shimmers
  float keep = step(aB.w, mix(1.0, 0.35, smoothstep(10.0, 16.0, camD)));
  float clump = vnoise(root * 0.55 + 5.0) * 0.6 + vnoise(root * 0.19 + 2.0) * 0.4;
  float h = (0.06 + 0.10 * aB.z) * (0.55 + 0.75 * smoothstep(0.2, 0.8, clump)) * (1.0 - smoothstep(${(R - 7).toFixed(1)}, ${(R - 1).toFixed(1)}, camD)) * keep * (lawn ? 1.0 : 0.0) * (sub && aK < 1.25 ? 1.6 : 1.0);
  float t = position.y;
  // mowed in stripes: the blades of each pass lie toward the mower's direction of travel
  vec2 mowD = inP ? vec2(0.7, 0.71) * (sin(dot(root, vec2(0.7, 0.71)) * 1.1) > 0.0 ? 1.0 : -1.0) : vec2(0.0);
  float yaw = aB.w * 6.2831853 + aB.z * 3.0;
  vec2 face = vec2(cos(yaw), sin(yaw));
  vec2 leanD = normalize(mowD * 0.8 + face.yx * vec2(1.0, -1.0) * 0.6);
  float wind = sin(uTime * 1.9 + dot(root, vec2(0.35, 0.21)) + aB.z * 2.0) * 0.5 + sin(uTime * 3.7 + root.x * 1.3) * 0.15;
  float bend = (0.35 + 0.35 * aB.z + 0.18 * wind) * t * t;
  vec2 off = leanD * h * bend;
  // a few metres off a blade is narrower than a pixel and would only flicker as a pale speck: widen it with distance
  float farB = smoothstep(4.0, 14.0, camD);
  float w = 0.0065 * (0.8 + 0.5 * aB.w) * (1.0 + 1.6 * farB) * (h > 0.0 ? 1.0 : 0.0);
  transformed = vec3(root.x + face.x * position.x * w + off.x, ht + h * t * (1.0 - 0.25 * bend), root.y + face.y * position.x * w + off.y);
  vRoot = root; vT = t; vYard = (yard || sub) ? 1.0 : 0.0; vFar = farB; vLt = sub ? aK - 1.0 : -1.0;
`;
const VERT = /* glsl */ `
  // lit like the lawn it stands on: mostly up, tipped a little toward the side the blade faces
  vec3 gN = normalize(vec3(face.y * 0.25, 1.0, -face.x * 0.25));
  vNormal = normalize(normalMatrix * gN); vWNrm = gN;
`;
const FRAG_PARS = /* glsl */ `varying vec2 vRoot; varying float vT, vYard, vFar, vLt;`;
const FRAG = /* glsl */ `
  {
    vec2 p = vRoot;
    float n1 = fbm(p * 0.045), n3 = vnoise(p * 9.0);
    float mow = 0.5 + 0.5 * sin(dot(p, vec2(0.7, 0.71)) * 1.1);
    vec3 g = mix(mix(vec3(0.045, 0.105, 0.022), vec3(0.075, 0.15, 0.035), mow * 0.5 + n1 * 0.6),
                 mix(vec3(0.04, 0.095, 0.02), vec3(0.07, 0.13, 0.03), n1), vYard) * (0.75 + 0.5 * n3);
    g *= mix(vec3(1.08, 1.0, 0.80), vec3(0.88, 1.0, 1.12), fbm(p * 0.018 + 7.0));
    float dry = smoothstep(0.47, 0.68, fbm(p * 0.045 + 13.0)) * (0.6 + 0.4 * vnoise(p * 0.8));
    g = mix(g, vec3(0.13, 0.12, 0.05) * (0.8 + 0.4 * n3), dry * 0.7);
    // the same broad swards and muted green as the turf under them (ground.js turf()), or the blades stood out as a
    // brighter, more saturated green than the lawn they grow from
    g *= mix(vec3(1.18, 1.05, 0.72), vec3(0.76, 0.90, 0.90), smoothstep(0.32, 0.68, fbm(p * 0.03 + 5.0)));
    g = mix(g, vec3(dot(g, vec3(0.3, 0.59, 0.11))), 0.17) * 0.93;
    // each suburban lot's own lawn, tinted as ground.js paints it: let go and straw-coloured, or watered and lush
    if (vLt >= 0.0) g *= mix(vec3(1.0), vLt < 0.25 ? vec3(1.25, 1.05, 0.70) : vLt > 0.8 ? vec3(0.85, 1.05, 0.9) : vec3(1.0), 0.8);
    // dark and dense at the root, lighter and a touch yellower at the cut tip
    // (further off, the tips stay close to the turf's own tone, so the field blends into the lawn instead of speckling it)
    diffuseColor.rgb = g * mix(0.9, mix(2.35, 1.5, vFar), vT) * mix(vec3(1.0), vec3(1.08, 1.05, 0.85), vT * vT);
    normal = normalize(vNormal);
    vec3 vd = normalize(vWPos - cameraPosition);
    totalEmissiveRadiance += diffuseColor.rgb * vec3(0.9, 1.15, 0.5) * uLightCol * pow(max(dot(vd, uLightDir), 0.0), 3.0) * 0.45 * vT * (1.0 - uNight);
    gAmbOcc = mix(0.55, 1.0, vT);
  }
`;

export function createGrass() {
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide }), {
    vertPars: VERT_PARS, vertBegin: VERT_BEGIN, vert: VERT, fragPars: FRAG_PARS, frag: FRAG, key: 'grass',
  });
  const MAXC = Math.ceil(Math.PI * (R + 1.5) * (R + 1.5)) + 8;
  // two rings: dense blades close to the camera, a thinner field beyond
  const ring = (B, seed) => {
    const geo = bladePatch(B, seed);
    const aCell = new THREE.InstancedBufferAttribute(new Float32Array(MAXC * 2), 2), aCH = new THREE.InstancedBufferAttribute(new Float32Array(MAXC * 4), 4), aK = new THREE.InstancedBufferAttribute(new Float32Array(MAXC), 1);
    aCell.setUsage(THREE.DynamicDrawUsage); aCH.setUsage(THREE.DynamicDrawUsage); aK.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aCell', aCell); geo.setAttribute('aCH', aCH); geo.setAttribute('aK', aK); geo.instanceCount = 0;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.visible = false;
    return { geo, aCell, aCH, aK, mesh, n: 0 };
  };
  const near = ring(B_NEAR, 12345), far = ring(B_FAR, 777);
  const group = new THREE.Group(); group.add(near.mesh, far.mesh);
  let lastX = 1e9, lastZ = 1e9, enabled = true;
  const hcache = new Map();
  const gh = (x, z) => { const k = x * 100003 + z; let v = hcache.get(k); if (v === undefined) { v = groundMeshH(x, z); if (hcache.size > 20000) hcache.clear(); hcache.set(k, v); } return v; };
  // cells covered by a yard slab or box, found once the yards exist
  let blocked = null;
  const yardCell = (x, z) => {
    if (!yardZone(x + 0.5, z + 0.5) || roadD(x + 0.5, z + 0.5) < 11.4) return false;
    if (x + 1 > KPAD.x0 && x < KPAD.x1 && z + 1 > KPAD.z0 && z < KPAD.z1) return false;
    if (!blocked && YARD_RECTS.length) {
      blocked = new Set();
      for (let i = 0; i < YARD_RECTS.length; i += 4) {
        const [x0, z0, x1, z1] = YARD_RECTS.slice(i, i + 4);
        for (let zz = Math.floor(z0 - 0.15); zz <= Math.floor(z1 + 0.15); zz++) for (let xx = Math.floor(x0 - 0.15); xx <= Math.floor(x1 + 0.15); xx++) blocked.add(xx * 100003 + zz);
      }
    }
    if (blocked && blocked.has(x * 100003 + z)) return false;
    const h00 = gh(x, z), h10 = gh(x + 1, z), h01 = gh(x, z + 1), h11 = gh(x + 1, z + 1);
    // not on a rockery face: the ground shader turns a bank to stone past about 33 degrees (a rise of 0.65 m per metre),
    // except on Kerry Park's own lawn banks, which stay grass however steep they are
    const kerryLawn = x > 111.5 && x < 188.5 && z > -708.5 && z < -611.5 && roadD(x + 0.5, z + 0.5) > 16.5;
    return Math.max(Math.abs(h10 - h00), Math.abs(h11 - h01), Math.abs(h01 - h00), Math.abs(h11 - h10)) < (kerryLawn ? 1.3 : 0.6);
  };
  // the suburbs' lawns: one test per square metre (lawnAt is not cheap), kept while the camera is about
  const subCache = new Map();
  const subCell = (x, z) => {
    const k = x * 100003 + z; let v = subCache.get(k);
    if (v === undefined) { v = lawnAt(x + 0.5, z + 0.5); if (subCache.size > 60000) subCache.clear(); subCache.set(k, v); }
    return v;
  };
  const inGridJS = (x, z) => x + 1 > GRID.x0 && x < GRID.x1 && z + 1 > GRID.z0 && z < GRID.z1;
  function rebuild(cx, cz) {
    near.n = 0; far.n = 0;
    const ix = Math.floor(cx), iz = Math.floor(cz);
    for (let dz = -R - 1; dz <= R; dz++) for (let dx = -R - 1; dx <= R; dx++) {
      const x = ix + dx, z = iz + dz, d2 = (x + 0.5 - cx) ** 2 + (z + 0.5 - cz) ** 2;
      if (d2 > (R + 1) ** 2) continue;
      let kind = 0;
      if (inPark(x, z)) { if (pavedJS(x + 0.5, z + 0.5, 0.75)) continue; }
      else if (inGridJS(x, z)) { if (!yardCell(x, z)) continue; }
      else { const lt = subCell(x, z); if (lt < 0) continue; kind = 1 + lt; }
      const r = d2 < R_NEAR * R_NEAR ? near : far, n = r.n;
      if (n >= MAXC) continue;
      r.aCell.array[n * 2] = x; r.aCell.array[n * 2 + 1] = z;
      r.aK.array[n] = kind;
      r.aCH.array[n * 4] = gh(x, z); r.aCH.array[n * 4 + 1] = gh(x + 1, z); r.aCH.array[n * 4 + 2] = gh(x, z + 1); r.aCH.array[n * 4 + 3] = gh(x + 1, z + 1);
      r.n++;
    }
    for (const r of [near, far]) { r.geo.instanceCount = r.n; r.aCell.needsUpdate = true; r.aCH.needsUpdate = true; r.aK.needsUpdate = true; r.mesh.visible = r.n > 0; }
  }
  const hide = () => { near.mesh.visible = far.mesh.visible = false; lastX = 1e9; };
  return {
    mesh: group,
    setEnabled(on) { enabled = on; if (!on) hide(); else lastX = 1e9; },
    update(cam) {
      if (!enabled) return;
      // nothing to draw far from the lawns or high above them
      const nearPark = !(cam.x < PARK.x0 - R || cam.x > PARK.x1 + R || cam.z < PARK.z0 - R || cam.z > PARK.z1 + R);
      const nearYard = cam.x > GRID.x0 - R && cam.x < GRID.x1 + R && cam.z > GRID.z0 - R && cam.z < YARD_Z + R;
      const nearSub = Math.hypot(cam.x - 400, cam.z - 500) < 4200 + R && (cam.x < GRID.x0 + R || cam.x > GRID.x1 - R || cam.z < GRID.z0 + R || cam.z > GRID.z1 - R);
      const nearHam = !nearSub && hamletD(cam.x, cam.z) < 90;   // a hamlet's yards, out toward Rainier
      if ((!nearPark && !nearYard && !nearSub && !nearHam) || cam.y - gh(Math.floor(cam.x), Math.floor(cam.z)) > R) { hide(); return; }
      // the near ring is re-cut every metre so its edge never shows; the far ring rides along
      if (Math.abs(cam.x - lastX) < 1 && Math.abs(cam.z - lastZ) < 1) return;
      lastX = cam.x; lastZ = cam.z; rebuild(cam.x, cam.z);
    },
  };
}
