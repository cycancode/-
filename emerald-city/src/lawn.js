// Grass in 3D on the suburban lawns and Seattle Center's lawn, close round the camera. Far off the ground shader's turf reads as grass; within
// the last twenty metres a flat lawn at your feet reads as green felt. Here each square metre of lawn (suburbs.js
// lawnAt, the same rule as the painted yards) gets a tile of real blades: thin tapered triangles leaning every which
// way, dark down among the roots and lit at the tips, swaying a little in the wind, and shrinking into the painted
// turf with distance so there is no edge where they stop.
import * as THREE from 'three';
import { groundMeshH } from './ground.js';
import { lawnAt } from './suburbs.js';
import { patch } from './atmosphere.js';
import { colliderAt } from './world.js';

const fr = (x) => x - Math.floor(x);
const h21 = (x, y) => fr(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

const BLADES = 170, R = 22;

/** Seattle Center's lawn, as the ground shader paints it (ground.js, Seattle Center): inside the superblock, clear of
 *  the Needle's plaza, the ring path, the cross and diagonal paths and the fountain, and of every building standing on
 *  the grass. Returns a lawn kind like suburbs.js lawnAt (0.5 = an ordinary kept lawn, 0.9 = lush), or -1. */
function parkLawnAt(x, z) {
  if (!(x > 211.5 && x < 488.5 && z > -228.5 && z < 108.5)) return -1;
  const nx = x - 350, nz = z + 70, r = Math.hypot(nx, nz), ax = Math.abs(nx), az = Math.abs(nz);
  if (r < 48.2 || Math.abs(r - 96) < 3.9 || ax < 5 || az < 5 || (Math.abs(ax - az) < 4.7 && r < 400)) return -1;
  if (Math.hypot(x - 285, z - 30) < 18.6) return -1;
  if (colliderAt(x, z) || colliderAt(x + 0.6, z) || colliderAt(x - 0.6, z) || colliderAt(x, z + 0.6) || colliderAt(x, z - 0.6)) return -1;
  return 0.9;
}

// one metre square of blades. y of each vertex is 0 at the root and the blade height at the tip; the colour
// attribute carries the root-to-tip shading (the shade among the blades, then the light catching the tips)
function tileGeometry() {
  const pos = [], col = [], nrm = [], tip = [];
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let b = 0; b < BLADES; b++) {
    const x = rnd() - 0.5, z = rnd() - 0.5, a = rnd() * Math.PI, w = 0.010 + 0.008 * rnd();
    const h = 0.055 + 0.075 * rnd() * rnd() + 0.02 * rnd();
    const lean = 0.25 + 0.55 * rnd(), la = rnd() * 6.283;
    const ca = Math.cos(a) * w * 0.5, sa = Math.sin(a) * w * 0.5;
    const tx = x + Math.cos(la) * lean * h, tz = z + Math.sin(la) * lean * h;
    const shade = 0.8 + 0.4 * rnd(), dry = rnd() < 0.12 ? 1 : 0;
    pos.push(x - ca, 0, z - sa, x + ca, 0, z + sa, tx, h, tz);
    const root = [0.62 * shade, 0.62 * shade, 0.62 * shade];
    const t = dry ? [1.55 * shade, 1.35 * shade, 0.95 * shade] : [1.2 * shade, 1.3 * shade, 1.05 * shade];
    col.push(...root, ...root, ...t);
    nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    tip.push(0, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aTip', new THREE.Float32BufferAttribute(tip, 1));
  return g;
}

export function createLawn() {
  const CAP = 2300;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  // how far out the blades reach and how many of each tile's blades are drawn: set from the quality preset
  const uLawnR = { value: R };
  patch(mat, {
    uniforms: { uLawnR },
    vertPars: 'attribute float aTip; uniform float uLawnR;',
    // shrink into the painted turf with distance (per vertex, so a tile fades across itself), and sway the tips
    vertBegin: `{
      vec4 wq = modelMatrix * instanceMatrix * vec4(position.x, 0.0, position.z, 1.0);
      float fd = length(wq.xyz - cameraPosition);
      float k = smoothstep(uLawnR, uLawnR * 0.5, fd);
      transformed.y *= k;
      transformed.xz = mix(position.xz, transformed.xz, k);
      float gust = sin(uTime * 1.7 + wq.x * 0.45 + wq.z * 0.3) * 0.6 + sin(uTime * 3.1 + wq.x * 1.3 - wq.z * 0.9) * 0.4;
      transformed.xz += vec2(0.7, 0.4) * gust * 0.018 * aTip * k;
    }`,
  });
  const onc = mat.onBeforeCompile;
  // both faces lit as the lawn they stand in (three flips the normal on the back face of a double-sided triangle)
  mat.onBeforeCompile = (sh, r) => { onc(sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal *= faceDirection;'); };
  const im = new THREE.InstancedMesh(tileGeometry(), mat, CAP);
  im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
  im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const cache = new Map();
  function tile(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    const x = i + 0.5, z = j + 0.5;
    let out = null;
    const park = parkLawnAt(x, z), lt = park >= 0 ? park : lawnAt(x, z);
    if (lt >= 0) {
      const y = groundMeshH(x, z), gx = (groundMeshH(x + 0.6, z) - groundMeshH(x - 0.6, z)) / 1.2, gz = (groundMeshH(x, z + 0.6) - groundMeshH(x, z - 0.6)) / 1.2;
      // the lawn's colour as ground.js turf() paints it: dark and light greens, drifting; a let-go lot is longer and straw-tinted
      const n = 0.5 * (Math.sin(x * 0.07 + 1.3) * Math.sin(z * 0.063 + 0.4)) + 0.5;
      const v = 0.85 + 0.3 * h21(i + 3, j + 3);
      let c = park >= 0 ? [0.045 + 0.03 * n, 0.105 + 0.045 * n, 0.022 + 0.013 * n] : [0.04 + 0.035 * n, 0.09 + 0.04 * n, 0.022 + 0.013 * n];
      const tint = lt < 0.25 ? [1.25, 1.05, 0.70] : lt > 0.8 ? [0.85, 1.05, 0.9] : [1, 1, 1];
      c = c.map((q, k) => q * (1 + (tint[k] - 1) * 0.8) * v);
      const hS = (lt < 0.25 ? 1.9 : lt > 0.8 ? 0.8 : 1.0) * (0.85 + 0.3 * h21(i + 5, j + 5));
      out = { x, z, y: y - 0.008, gx, gz, a: h21(i + 7, j + 7) * 6.283, hS, c };
    }
    if (cache.size > 60000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  let lastX = 1e9, lastZ = 1e9, acc = 1, rad = R;
  const DETAIL = { Ultra: [26, 1], High: [22, 1], Medium: [16, 0.75], Low: [0, 0] };
  im.userData.setDetail = (name) => {
    const [r, f] = DETAIL[name] || DETAIL.High;
    rad = r; uLawnR.value = Math.max(r, 1); im.visible = r > 0;
    im.geometry.setDrawRange(0, Math.round(BLADES * f) * 3);
    lastX = 1e9;
  };
  im.userData.update = (cam, dt = 0.016) => {
    if (!im.visible) return;
    acc += dt; if (acc < 0.15) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 0.8 && Math.abs(cam.z - lastZ) < 0.8) return;
    lastX = cam.x; lastZ = cam.z;
    // the grass only matters close to the ground: from a plane or a rooftop it would be invisible anyway
    const hy = cam.y - groundMeshH(cam.x, cam.z);
    let n = 0;
    if (hy < 40) {
      const ci = Math.floor(cam.x), cj = Math.floor(cam.z);
      const list = [];
      for (let j = cj - rad; j <= cj + rad; j++) for (let i = ci - rad; i <= ci + rad; i++) {
        const d2 = (i + 0.5 - cam.x) ** 2 + (j + 0.5 - cam.z) ** 2; if (d2 > rad * rad) continue;
        const t = tile(i, j); if (t) list.push([d2, t]);
      }
      list.sort((a, b) => a[0] - b[0]);
      for (const [, t] of list) {
        if (n >= CAP) break;
        const c = Math.cos(t.a), s = Math.sin(t.a);
        // rotate the tile about y, stretch the blades, and shear it onto the slope of the ground
        m4.set(c, 0, -s, t.x,
          t.gx * c + t.gz * s, t.hS, -t.gx * s + t.gz * c, t.y,
          s, 0, c, t.z,
          0, 0, 0, 1);
        im.setMatrixAt(n, m4); im.setColorAt(n, col.setRGB(t.c[0] * 2.3, t.c[1] * 2.1, t.c[2] * 2.2)); n++;
      }
    }
    im.count = n;
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  };
  return im;
}
