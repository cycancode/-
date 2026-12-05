// Sword fern clumps in 3D, close round the camera in the wild forest. The ground shader paints a fern rosette on
// a jittered 4 m grid (ground.js, the forest floor); within the last few tens of metres each painted clump that lies
// on forest floor gets a real one standing on it: a dozen arching fronds, each a strip cut into pinnae by its texture.
import * as THREE from 'three';
import { groundMeshH } from './ground.js';
import { forestFloorAt, wHash21 as hash21, wHash22 as hash22, wNoise as vnoise } from './wildwood.js';

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function frondTexture() {
  const W = 64, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  // v (canvas y) runs base (bottom) to tip (top); pinnae slant toward the tip and shorten along the frond
  const N = 30;
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N, y = H * (1 - u), len = (W * 0.5 - 2) * (u < 0.12 ? 0.45 + u * 4 : 1 - 0.78 * Math.pow((u - 0.12) / 0.88, 1.3));
    const shade = 0.82 + 0.18 * Math.sin(i * 2.1);
    g.fillStyle = `rgb(${Math.round(150 * shade)},${Math.round(205 * shade)},${Math.round(110 * shade)})`;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(W / 2, y + 3);
      g.quadraticCurveTo(W / 2 + side * len * 0.55, y + 2, W / 2 + side * len, y - 5);
      g.quadraticCurveTo(W / 2 + side * len * 0.5, y - 5, W / 2, y - 3);
      g.closePath(); g.fill();
    }
  }
  g.fillStyle = 'rgb(120,150,70)'; g.fillRect(W / 2 - 1, 0, 2, H);            // the rachis
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// one clump, a unit across: fronds of their own length, angle and droop, arching out from the crown
function clumpGeometry() {
  const pos = [], nrm = [], uv = [], idx = [];
  let seed = 7; const R = () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) / 4294967296;
  const NF = 13, S = 7;
  for (let f = 0; f < NF; f++) {
    const a = (f / NF) * Math.PI * 2 + (R() - 0.5) * 0.4, L = 0.75 + 0.3 * R(), elev = 0.75 + 0.45 * R(), droop = 0.55 + 0.35 * R();
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, base = pos.length / 3;
    for (let k = 0; k <= S; k++) {
      const u = k / S, r = u * L * Math.cos(elev * 0.55), y = Math.sin(elev) * u * L * 0.75 - droop * u * u * L * 0.55;
      const w = 0.11 * L * (u < 0.1 ? 0.6 + u * 4 : 1 - 0.6 * u);
      const cx = dx * r, cz = dz * r, tilt = 0.25 * w;          // the blade folds a little along the rachis, a shallow V
      pos.push(cx - px * w, y + tilt, cz - pz * w, cx + px * w, y + tilt, cz + pz * w);
      // soft, mostly-up normals (a clump lit like one volume, not like a dozen flat strips)
      for (const s of [-1, 1]) { const nx = dx * 0.35 * u + px * s * 0.25, ny = 1, nz = dz * 0.35 * u + pz * s * 0.25, l = Math.hypot(nx, ny, nz); nrm.push(nx / l, ny / l, nz / l); }
      uv.push(0, u, 1, u);
      if (k < S) { const q = base + k * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function createFerns() {
  const CAP = 1400, RAD = 46, CELL = 4;
  const mat = new THREE.MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  const im = new THREE.InstancedMesh(clumpGeometry(), mat, CAP);
  im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
  im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cache = new Map();
  // the painted clump in cell (i, j), as the ground shader places it, or null where there is none or it isn't forest
  function clump(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    if (Math.hypot(i * CELL - 400, j * CELL - 500) > 3250) {
      const list = [];
      // the painted clump, then (in the damp patches) a second one the paint doesn't show: a real understory is
      // thick with them, more than the floor texture can draw without turning to green felt
      const damp = ss(0.3, 0.65, vnoise((i * CELL) * 0.05 + 21, (j * CELL) * 0.05 + 21));
      const [ox, oz] = hash22(i + 41, j + 41);
      if (hash21(i + 45, j + 45) < 0.2 + 0.55 * damp) list.push([(i + 0.38 + 0.24 * ox) * CELL, (j + 0.38 + 0.24 * oz) * CELL, 0.8 + 0.5 * hash21(i + 43, j + 43)]);
      if (hash21(i + 145, j + 145) < 0.6 * damp) { const [px, pz] = hash22(i + 141, j + 141); list.push([(i + (ox < 0.5 ? 0.8 : 0.05) + 0.15 * px) * CELL, (j + 0.1 + 0.8 * pz) * CELL, 0.6 + 0.5 * hash21(i + 143, j + 143)]); }
      for (const [x, z, rad] of list) {
        const y0 = groundMeshH(x, z), gx = (groundMeshH(x + 3, z) - groundMeshH(x - 3, z)) / 6, gz = (groundMeshH(x, z + 3) - groundMeshH(x, z - 3)) / 6;
        const y = forestFloorAt(x, z, y0, 1 / Math.sqrt(1 + gx * gx + gz * gz));
        if (y === null) continue;
        const v = 0.8 + 0.4 * hash21(Math.floor(x) + 49, Math.floor(z) + 49);
        (out = out || []).push({ x, y: y - 0.05, z, s: rad * 1.45, a: hash21(Math.floor(x) + 47, Math.floor(z) + 47) * 6.283, c: [0.17 * v, 0.27 * v, 0.10 * v] });
      }
    }
    if (cache.size > 40000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), tv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  im.userData.update = (cam, dt = 0.016) => {
    acc += dt; if (acc < 0.2) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 2 && Math.abs(cam.z - lastZ) < 2) return;
    lastX = cam.x; lastZ = cam.z;
    // (nothing to stand on round the city, or from up in the air)
    const alt = cam.y - groundMeshH(cam.x, cam.z);
    let n = 0;
    if (alt < 60 && Math.hypot(cam.x - 400, cam.z - 500) > 3250 - RAD) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1 && n < CAP; j++) for (let i = i0; i <= i1 && n < CAP; i++) {
        const cs = clump(i, j); if (!cs) continue;
        for (const c of cs) {
        const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (d > RAD || n >= CAP) continue;
        const grow = ss(RAD, RAD - 8, d);                 // the outermost ring grows in rather than popping
        q.setFromAxisAngle(up, c.a); sv.set(c.s * grow, c.s * grow, c.s * grow); tv.set(c.x, c.y, c.z);
        im.setMatrixAt(n, m4.compose(tv, q, sv)); im.setColorAt(n, col.setRGB(c.c[0], c.c[1], c.c[2])); n++;
        }
      }
    }
    im.count = n; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  };
  return im;
}
