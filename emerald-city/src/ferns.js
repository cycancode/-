// Sword fern clumps in 3D, close round the camera in the wild forest. The ground shader paints a fern rosette on
// a jittered 4 m grid (ground.js, the forest floor); within the last few tens of metres each painted clump that lies
// on forest floor gets a real one standing on it: a dozen arching fronds, each a strip cut into pinnae by its texture.
import * as THREE from 'three';
import { groundMeshH } from './ground.js';
import { patch } from './atmosphere.js';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createSastrugi } from './sastrugi.js';
import { cliffDisp, cliffFoot } from './cliffs.js';
import { forestFloorAt, rainierMesh, wHash21 as hash21, wHash22 as hash22, wNoise as vnoise } from './wildwood.js';

// double-sided cards lit as the clump they belong to: three flips the normal on the back face, which turns every card
// seen from behind black; undo that, so both faces take the clump's soft upward normal
const bothFacesUp = (m) => { m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal *= faceDirection;'); }; return m; };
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


function barkTexture() {
  const W = 128, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = 'rgb(150,140,128)'; g.fillRect(0, 0, W, H);
  let seed = 3; const R = () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) / 4294967296;
  // furrows run along the log (texture u), cracked across now and then
  for (let i = 0; i < 70; i++) { const y = R() * H, w = 1 + R() * 2.5, sh = 60 + R() * 70; g.fillStyle = `rgba(${sh * 0.5},${sh * 0.45},${sh * 0.4},0.55)`; g.fillRect(R() * W - 20, y, 30 + R() * 90, w); }
  for (let i = 0; i < 18; i++) { g.fillStyle = 'rgba(40,34,28,0.45)'; g.fillRect(R() * W, R() * H, 1.5, 4 + R() * 10); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
// one log a unit long and a unit in radius, along x: lumpy, its ends snapped off ragged, moss over its top
function logGeometry() {
  const RS = 12, LS = 10, pos = [], nrm = [], uv = [], col = [], idx = [];
  const hn = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
  for (let k = 0; k <= LS; k++) {
    const u = k / LS, x = u - 0.5;
    for (let r = 0; r <= RS; r++) {
      const a = (r / RS) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const end = k === 0 || k === LS, rr = (1 + 0.08 * (hn(k, r % RS) - 0.5)) * (end ? 0.55 + 0.4 * hn(r % RS, k + 3) : 1);
      const xr = x + (end ? (hn(r % RS, k + 9) - 0.5) * 0.04 : 0);
      pos.push(xr, sa * rr, ca * rr); nrm.push(0, sa, ca); uv.push(u * 3, r / RS);
      // moss on the upper half (thickest along the crest), grey bark below, dark and damp where it meets the ground
      const moss = Math.max(0, Math.min(1, (sa - 0.05) * 2.2 + (hn(k * 3, r) - 0.5) * 0.6)), damp = Math.max(0, -sa);
      const b = 0.62 - 0.3 * damp;
      col.push(b * (1 - moss) + 0.30 * moss, b * (1 - moss) + 0.55 * moss, b * (1 - moss) + 0.16 * moss);
    }
  }
  for (let k = 0; k < LS; k++) for (let r = 0; r < RS; r++) { const q = k * (RS + 1) + r; idx.push(q, q + RS + 1, q + 1, q + 1, q + RS + 1, q + RS + 2); }
  // the broken ends, closed with a pale splintered core
  for (const k of [0, LS]) {
    const c = pos.length / 3, x = k / LS - 0.5;
    pos.push(x + (k ? -0.02 : 0.02), 0, 0); nrm.push(k ? 1 : -1, 0, 0); uv.push(0, 0); col.push(0.75, 0.62, 0.45);
    for (let r = 0; r < RS; r++) { const q = k * (RS + 1) + r; idx.push(...(k ? [c, q, q + 1] : [c, q + 1, q])); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
function createLogs() {
  const CAP = 140, RAD = 100, CELL = 14;
  const mat = new THREE.MeshStandardMaterial({ map: barkTexture(), vertexColors: true, roughness: 0.95, metalness: 0, color: new THREE.Color(0.46, 0.42, 0.36) });
  const im = new THREE.InstancedMesh(logGeometry(), mat, CAP);
  im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true;
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cache = new Map();
  // the painted log in cell (i, j) as the ground shader draws it (ground.js, fallen logs), if it lies in the forest
  function log(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    if (hash21(i + 61, j + 61) < 0.45) {
      const [hx, hz] = hash22(i + 63, j + 63), cx = (i + 0.2 + 0.6 * hx) * CELL, cz = (j + 0.2 + 0.6 * hz) * CELL;
      const la = hash21(i + 65, j + 65) * Math.PI, L = 3 + 4.5 * hash21(i + 67, j + 67), r = 0.3 + 0.25 * hash21(i + 69, j + 69);
      const dx = Math.cos(la), dz = Math.sin(la);
      if (Math.hypot(cx - 400, cz - 500) > 3300) {
        const ys = [];
        for (const t of [-1, 0, 1]) {
          const x = cx + dx * L * t, z = cz + dz * L * t, y0 = groundMeshH(x, z);
          const gx = (groundMeshH(x + 3, z) - groundMeshH(x - 3, z)) / 6, gz = (groundMeshH(x, z + 3) - groundMeshH(x, z - 3)) / 6;
          ys.push(forestFloorAt(x, z, y0, 1 / Math.sqrt(1 + gx * gx + gz * gz)));
        }
        if (ys.every((y) => y !== null) && Math.abs(ys[0] - ys[2]) < L * 0.8) out = { cx, cz, ya: ys[0], yb: ys[2], ym: ys[1], la, L, r };
      }
    }
    if (cache.size > 20000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), xa = new THREE.Vector3(), ya = new THREE.Vector3(), za = new THREE.Vector3();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  im.userData.update = (cam, dt) => {
    acc += dt; if (acc < 0.25) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 3 && Math.abs(cam.z - lastZ) < 3) return;
    lastX = cam.x; lastZ = cam.z;
    let n = 0;
    if (cam.y - groundMeshH(cam.x, cam.z) < 80 && Math.hypot(cam.x - 400, cam.z - 500) > 3300 - RAD) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1 && n < CAP; i++) {
        const l = log(i, j); if (!l) continue;
        if (Math.hypot(l.cx - cam.x, l.cz - cam.z) > RAD) continue;
        // lying on the ground from end to end (resting on the higher of the middle and the ends' mean), half sunk in the duff
        const yMid = Math.max(l.ym, (l.ya + l.yb) / 2);
        xa.set(Math.cos(l.la) * 2 * l.L, l.yb - l.ya, Math.sin(l.la) * 2 * l.L);
        za.set(-Math.sin(l.la), 0, Math.cos(l.la)).multiplyScalar(l.r);
        ya.crossVectors(za, xa).normalize().multiplyScalar(l.r);
        m4.makeBasis(xa, ya, za).setPosition(l.cx, yMid + l.r * 0.55, l.cz);
        im.setMatrixAt(n++, m4);
      }
    }
    im.count = n; im.instanceMatrix.needsUpdate = true;
  };
  return im;
}

function bladeTexture() {
  const W = 128, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); g.clearRect(0, 0, W, H);
  let seed = 5; const R = () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) / 4294967296;
  // a tuft of grass blades rising from the bottom centre, each its own lean and length, lighter toward the tips
  for (let i = 0; i < 46; i++) {
    const x0 = W / 2 + (R() - 0.5) * W * 0.35, lean = (R() - 0.5) * W * 0.9, h = H * (0.45 + 0.55 * R()), w = 1.2 + R() * 2.2;
    const grd = g.createLinearGradient(0, H, 0, H - h); const l = 0.75 + 0.35 * R();
    grd.addColorStop(0, `rgb(${70 * l},${105 * l},${40 * l})`); grd.addColorStop(1, `rgb(${135 * l},${170 * l},${85 * l})`);
    g.fillStyle = grd; g.beginPath(); g.moveTo(x0 - w, H); g.quadraticCurveTo(x0 + lean * 0.3, H - h * 0.6, x0 + lean, H - h); g.quadraticCurveTo(x0 + lean * 0.3 + w * 0.5, H - h * 0.6, x0 + w, H); g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// three crossed cards, a unit wide and tall
function tuftGeometry() {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI, c = Math.cos(a) * 0.5, s = Math.sin(a) * 0.5, b = pos.length / 3;
    pos.push(-c, 0, -s, c, 0, s, c, 1, s, -c, 1, -s);
    for (let q = 0; q < 4; q++) nrm.push(0, 1, 0);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}
const groveAt = (x, z) => vnoise(x * 0.022 + 5, z * 0.022 + 5) * 0.7 + vnoise(x * 0.08 + 9, z * 0.08 + 9) * 0.3;
function createTufts() {
  const CAP = 4500, RAD = 34, CELL = 1.15;
  const mat = bothFacesUp(new THREE.MeshStandardMaterial({ map: bladeTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 }));
  const im = new THREE.InstancedMesh(tuftGeometry(), mat, CAP);
  im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
  im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cache = new Map();
  function tuft(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    const [ox, oz] = hash22(i + 211, j + 211), x = (i + 0.15 + 0.7 * ox) * CELL, z = (j + 0.15 + 0.7 * oz) * CELL;
    const glade = ss(0.30, 0.14, groveAt(x, z)) * ss(0.25, 0.6, vnoise(x * 0.35 + 2, z * 0.35 + 2) + ss(0.30, 0.14, groveAt(x, z)) * 0.5);
    if (glade > 0.05 && hash21(i + 213, j + 213) < glade && Math.hypot(x - 400, z - 500) > 3300) {
      const y0 = groundMeshH(x, z), gx = (groundMeshH(x + 3, z) - groundMeshH(x - 3, z)) / 6, gz = (groundMeshH(x, z + 3) - groundMeshH(x, z - 3)) / 6;
      const y = forestFloorAt(x, z, y0, 1 / Math.sqrt(1 + gx * gx + gz * gz));
      if (y !== null) {
        const v = 0.75 + 0.5 * hash21(i + 217, j + 217), dry = hash21(i + 219, j + 219);
        out = { x, y: y - 0.03, z, s: 0.55 + 0.5 * hash21(i + 215, j + 215), a: dry * 6.283, c: [0.46 * v * (1 + 0.3 * dry), 0.58 * v, 0.30 * v] };
      }
    }
    if (cache.size > 80000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), tv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  im.userData.update = (cam, dt) => {
    acc += dt; if (acc < 0.2) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 1.5 && Math.abs(cam.z - lastZ) < 1.5) return;
    lastX = cam.x; lastZ = cam.z;
    let n = 0;
    if (cam.y - groundMeshH(cam.x, cam.z) < 40 && Math.hypot(cam.x - 400, cam.z - 500) > 3300 - RAD) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1 && n < CAP; i++) {
        const c = tuft(i, j); if (!c) continue;
        const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (d > RAD) continue;
        const grow = ss(RAD, RAD - 6, d);
        q.setFromAxisAngle(up, c.a); sv.set(c.s * 1.3 * grow, c.s * grow, c.s * 1.3 * grow); tv.set(c.x, c.y, c.z);
        im.setMatrixAt(n, m4.compose(tv, q, sv)); im.setColorAt(n, col.setRGB(c.c[0], c.c[1], c.c[2])); n++;
      }
    }
    im.count = n; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  };
  return im;
}

// the unmown fringe along the top of Queen Anne's rockeries: where a yard's lawn breaks over the edge of the wall
// (the ground shader's rockery starts where the slope's normal drops below 0.838), long grass and weeds the mower
// can't reach spill out over the top stones, leaning down the face. Without them the lawn met the wall in a ruled line.
function createSpill() {
  const CAP = 2600, RAD = 60, CELL = 0.8, NY = 0.838;
  const mat = bothFacesUp(new THREE.MeshStandardMaterial({ map: bladeTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 }));
  const im = new THREE.InstancedMesh(tuftGeometry(), mat, CAP);
  im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
  im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cache = new Map();
  const grad = (x, z, e) => [(groundMeshH(x + e, z) - groundMeshH(x - e, z)) / (2 * e), (groundMeshH(x, z + e) - groundMeshH(x, z - e)) / (2 * e)];
  const nyAt = (x, z) => { const [gx, gz] = grad(x, z, 0.5); return 1 / Math.sqrt(1 + gx * gx + gz * gz); };
  function tuft(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    const [ox, oz] = hash22(i + 411, j + 411), x = (i + 0.1 + 0.8 * ox) * CELL, z = (j + 0.1 + 0.8 * oz) * CELL;
    // Queen Anne's yards (ground.js resid), inside the grid, off the street and its sidewalk
    const dRoad = Math.min(Math.abs(((x + 50) % 100 + 100) % 100 - 50), Math.abs(((z + 1020) % 120 + 120) % 120 - 60));
    const kerry = x > 111.5 && x < 188.5 && z > -708.5 && z < -611.5;
    if (z < -340 && z > -971 && x > -11.5 && x < 811.5 && dRoad > 11.6 && !(kerry && dRoad > 15.5)) {   // (Kerry Park's block is lawn, but its street banks are rockery too)
      const ny = nyAt(x, z);
      if (ny >= NY - 0.02) {
        const [gx, gz] = grad(x, z, 1.2), gl = Math.hypot(gx, gz);
        if (gl > 0.05) {
          // the wall's top: the slope steepens past the rockery's threshold within a metre and a half downhill
          const dx = -gx / gl, dz = -gz / gl;
          let edge = -1;
          for (const t of [0.5, 1.0, 1.5]) if (nyAt(x + dx * t, z + dz * t) < NY) { edge = t; break; }
          const h1 = hash21(i + 413, j + 413);
          // in runs and gaps (a gardener strims some walls; others are let go), never an even row of little bushes
          const run = vnoise(x * 0.35 + 3, z * 0.35 + 3) * 0.7 + vnoise(x * 1.3, z * 1.3) * 0.3;
          if (edge > 0 && h1 < (run - 0.32) * 2.4) {
            const v = 0.55 + 0.4 * hash21(i + 417, j + 417), dry = hash21(i + 419, j + 419);
            const straw = dry > 0.7 ? (dry - 0.7) * 2.5 : 0;
            out = { x: x + dx * (edge - 0.35), z: z + dz * (edge - 0.35), dx, dz, s: 0.35 + 0.75 * Math.pow(hash21(i + 415, j + 415), 1.6), a: h1 * 40 + i * 0.7,
              c: [(0.42 + 0.35 * straw) * v, (0.56 + 0.08 * straw) * v, (0.27 + 0.02 * straw) * v] };
            out.y = groundMeshH(out.x, out.z) - 0.04;
          }
        }
      }
    }
    if (cache.size > 120000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), sv = new THREE.Vector3(), tv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3(), col = new THREE.Color();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  im.userData.update = (cam, dt) => {
    acc += dt; if (acc < 0.2) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 2 && Math.abs(cam.z - lastZ) < 2) return;
    lastX = cam.x; lastZ = cam.z;
    let n = 0;
    if (cam.z < -340 + RAD && cam.y - groundMeshH(cam.x, cam.z) < 60) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1 && n < CAP; i++) {
        const c = tuft(i, j); if (!c) continue;
        const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (d > RAD) continue;
        const grow = ss(RAD, RAD - 8, d);
        // leaning out over the wall: tipped about the axis along the wall's top, toward the street
        ax.set(c.dz, 0, -c.dx); q.setFromAxisAngle(ax, 0.75 + 0.35 * ((c.a * 0.37) % 1));
        q2.setFromAxisAngle(up, c.a); q.multiply(q2);
        sv.set(c.s * 1.5 * grow, c.s * grow, c.s * 1.5 * grow); tv.set(c.x, c.y, c.z);
        im.setMatrixAt(n, m4.compose(tv, q, sv)); im.setColorAt(n, col.setRGB(c.c[0], c.c[1], c.c[2])); n++;
      }
    }
    im.count = n; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  };
  return im;
}

// one boulder, a unit across: a lumpy, faceted lump of andesite, flatter than it is wide; `moss` greens its top
function boulderGeometry(seed, moss) {
  const g0 = new THREE.IcosahedronGeometry(0.5, 3); g0.deleteAttribute('normal'); g0.deleteAttribute('uv');
  const g = mergeVertices(g0), p = g.attributes.position, col = [];     // (shared vertices: smooth shading, the cleavages stay as planes)
  const hn = (a, b, c) => { const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719 + seed * 4.1) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // big planar cleavages (a few random planes shave it), then small knobs
    let r = 1 + 0.18 * (hn(Math.round(x * 3), Math.round(y * 3), Math.round(z * 3)) - 0.5);
    // seven cleavage planes cut it to a blocky, broken shape: each shaves the sphere flat beyond its plane
    for (let k = 0; k < 7; k++) {
      const nx = hn(k, 1, 2) - 0.5, ny = (hn(k, 3, 4) - 0.5) * 0.8, nz = hn(k, 5, 6) - 0.5, l = Math.hypot(nx, ny, nz);
      const d = (x * nx + y * ny + z * nz) / l, c0 = 0.26 + 0.12 * hn(k, 8, 9);
      if (d > c0) r *= c0 / d;
    }
    p.setXYZ(i, x * r, Math.max(-0.15, y * r * 0.8), z * r);
    const up = Math.max(0, y * 2);
    const m = moss ? Math.min(1, Math.max(0, up * 1.6 - 0.25 + (hn(i, 7, 8) - 0.5) * 0.5)) : 0, lich = (hn(i, 9, 2) > 0.8 ? 0.15 : 0);
    const b = 0.85 + 0.3 * hn(i, 3, 3) + lich;
    col.push(b * (1 - m) + 0.28 * m, b * (1 - m) + 0.50 * m, b * (1 - m) + 0.14 * m);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // sharp where the planes meet, smooth across each face's own curve
  return toCreasedNormals(g, 0.6);
}
function createBoulders() {
  const CAP = 900, RAD = 140, CELL = 6;
  // (they were flat-shaded grey gems: now smooth-shaded stone with its own grain and pits in bump, a pale lichen
  // crust on the tops, dust and a dark contact shadow where they sit in the scree)
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0 }), {
    vertPars: 'varying vec3 vObj;', vert: 'vObj = position;', fragPars: 'varying vec3 vObj;',
    frag: /* glsl */ `
      vec3 bq = vWPos * 1.6;
      float gr = vnoise(bq.xz + bq.y * 0.7) * 0.5 + vnoise(bq.zy * 2.7 + 3.0) * 0.3 + vnoise(bq.xy * 6.3 + bq.z) * 0.2;
      float camB = length(vWPos - cameraPosition);
      diffuseColor.rgb *= 0.74 + 0.5 * gr;
      // veins and fractures: thin darker seams through the block
      float vein = 1.0 - smoothstep(0.0, 0.035, abs(vnoise(bq.xz * 0.8 - bq.y * 1.3 + 7.0) - 0.5));
      diffuseColor.rgb *= 1.0 - 0.3 * vein * (1.0 - smoothstep(15.0, 40.0, camB));
      float lich = smoothstep(0.6, 0.72, vnoise(vWPos.xz * 3.3 + vWPos.y * 1.7)) * smoothstep(0.05, 0.35, vObj.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.47, 0.40), lich * 0.55);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.26, 0.21), (1.0 - smoothstep(-0.15, 0.05, vObj.y)) * 0.6);   // dust at the foot
      diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(-0.15, 0.1, vObj.y));
      normal = bumpN(normal, -vViewPosition, (gr * 0.05 - vein * 0.02) * (1.0 - smoothstep(10.0, 35.0, camB)), 1.0);
      gAmbOcc = mix(0.45, 1.0, smoothstep(-0.15, 0.35, vObj.y)); gEnvOcc = 0.35;`,
    key: 'boulder3' });
  const kinds = [boulderGeometry(1, false), boulderGeometry(2, false), boulderGeometry(3, true), boulderGeometry(4, true)].map((geo) => {
    const im = new THREE.InstancedMesh(geo, mat, CAP); im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true;
    im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return im;
  });
  const cache = new Map();
  // talus on Rainier's flanks between the tree line and the ice (a few big blocks among the many), and the odd
  // moss-grown glacial erratic in the lowland forest
  function rock(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    const [ox, oz] = hash22(i + 301, j + 301), x = (i + 0.15 + 0.7 * ox) * CELL, z = (j + 0.15 + 0.7 * oz) * CELL, h1 = hash21(i + 303, j + 303), h2 = hash21(i + 305, j + 305);
    const rm = rainierMesh(x, z);
    if (rm && rm[0] > groundMeshH(x, z) - 0.5) {
      // in fans and spills, not sprinkled: the field is sharper, and dense where it is on
      const hA = rm[1], talus = ss(0.27, 0.31, hA) * ss(0.46, 0.40, hA) * ss(0.5, 0.68, vnoise(x * 0.012 + 3, z * 0.012 + 3) * 0.6 + vnoise(x * 0.045, z * 0.045) * 0.4);
      const e = 3, a = rainierMesh(x + e, z), b = rainierMesh(x, z + e);
      // and heaped along the foot of each cliff wall, what has fallen off it
      const foot = a && b ? cliffFoot(x, z, rm[0], Math.hypot(a[0] - rm[0], b[0] - rm[0]) / e, hA) : 0;
      if (h1 < talus * 1.6 + foot * 1.3) {
        if (a && b) {
          let gx = (a[0] - rm[0]) / e, gz = (b[0] - rm[0]) / e;
          // on the cliff patch's carved surface (cliffs.js), and none on its walls: scree rests on the benches
          const st = Math.hypot(gx, gz), d0 = cliffDisp(x, z, rm[0], st, hA);
          gx += (cliffDisp(x + 1.5, z, rm[0] + gx * 1.5, st, hA) - d0) / 1.5; gz += (cliffDisp(x, z + 1.5, rm[0] + gz * 1.5, st, hA) - d0) / 1.5;
          if (Math.hypot(gx, gz) < Math.max(1.1, st * 1.3)) {
          // mostly small stuff, a few big blocks: scree is graded, not all the one size
          const h3 = hash21(i + 307, j + 307);
          const sz = h2 < 0.08 ? 2.6 + 2.6 * h3 : h2 < 0.35 ? 1.0 + 1.3 * h3 : 0.35 + 0.6 * h3;
          // andesite and its weathering: warm brown-grey, some rust-stained, a few pale
          const v = 0.15 + 0.08 * hash21(i + 309, j + 309), tint = hash21(i + 311, j + 311);
          const c = tint < 0.2 ? [v * 1.3, v * 1.0, v * 0.78] : tint > 0.88 ? [v * 1.25, v * 1.22, v * 1.15] : [v * 1.16, v * 1.03, v * 0.9];
          out = { x, z, y: rm[0] + d0, gx, gz, sz, kind: h2 < 0.5 ? 0 : 1, c };
          }
        }
      }
    } else if (h1 < 0.07 && Math.hypot(x - 400, z - 500) > 3300) {
      const y0 = groundMeshH(x, z), gx = (groundMeshH(x + 2, z) - groundMeshH(x - 2, z)) / 4, gz = (groundMeshH(x, z + 2) - groundMeshH(x, z - 2)) / 4;
      const y = forestFloorAt(x, z, y0, 1 / Math.sqrt(1 + gx * gx + gz * gz));
      if (y !== null) { const v = 0.24 + 0.08 * h2; out = { x, z, y, gx, gz, sz: 0.9 + 1.8 * hash21(i + 307, j + 307), kind: h2 < 0.5 ? 2 : 3, c: [v, v, v * 0.95] }; }
    }
    if (cache.size > 40000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), sv = new THREE.Vector3(), tv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), nv = new THREE.Vector3(), col = new THREE.Color();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  const g = new THREE.Group(); g.add(...kinds);
  g.userData.update = (cam, dt) => {
    acc += dt; if (acc < 0.25) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 3 && Math.abs(cam.z - lastZ) < 3) return;
    lastX = cam.x; lastZ = cam.z;
    const n = [0, 0, 0, 0];
    const rmC = rainierMesh(cam.x, cam.z), gC = Math.max(groundMeshH(cam.x, cam.z), rmC ? rmC[0] : -1e9);
    if (cam.y - gC < 120 && Math.hypot(cam.x - 400, cam.z - 500) > 3300 - RAD) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const r = rock(i, j); if (!r) continue;
        const d = Math.hypot(r.x - cam.x, r.z - cam.z); if (d > RAD || n[r.kind] >= CAP) continue;
        const grow = ss(RAD, RAD - 10, d);
        // seated on the slope (tilted part way to it) and sunk a fifth of its height into it
        nv.set(-r.gx, 1, -r.gz).normalize(); q.setFromUnitVectors(up, nv.lerp(up, 0.5).normalize());
        q2.setFromAxisAngle(up, (r.x * 0.37 + r.z * 0.71) % 6.283); q.multiply(q2);
        sv.set(r.sz * grow, r.sz * grow * (0.75 + 0.3 * ((r.x * 0.13) % 1)), r.sz * grow * (0.8 + 0.4 * ((r.z * 0.17) % 1)));
        tv.set(r.x, r.y - r.sz * 0.08, r.z);
        const im = kinds[r.kind];
        im.setMatrixAt(n[r.kind], m4.compose(tv, q, sv)); im.setColorAt(n[r.kind], col.setRGB(r.c[0], r.c[1], r.c[2])); n[r.kind]++;
      }
    }
    kinds.forEach((im, k) => { im.count = n[k]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; });
  };
  return g;
}

export function createFerns() {
  const CAP = 1400, RAD = 46, CELL = 4;
  const mat = bothFacesUp(new THREE.MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }));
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
  // the fallen logs go with them: the same forest floor, a little further out
  const g = new THREE.Group(), logsM = createLogs(), tufts = createTufts(), rocks = createBoulders(), sast = createSastrugi(), spill = createSpill();
  g.add(im, logsM, tufts, rocks, sast, spill);
  g.userData.update = (cam, dt = 0.016) => { im.userData.update(cam, dt); logsM.userData.update(cam, dt); tufts.userData.update(cam, dt); rocks.userData.update(cam, dt); sast.userData.update(cam, dt); spill.userData.update(cam, dt); };
  return g;
}
