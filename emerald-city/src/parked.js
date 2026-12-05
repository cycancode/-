// Cars parked in the suburban car parks (the bays painted by ground.js). Every car is a cheap box car; the few
// nearest the camera are swapped for the real low-poly model, so a walk past a car park shows proper cars.
import * as THREE from 'three';
import { H, insideCollider, inPark } from './world.js';
import { patch } from './atmosphere.js';
import { MB } from './util.js';
import { groundMeshH } from './ground.js';
import { nearBridge } from './bridges.js';
import { subWarp, subHash21, subFbm3, subStep, subInGrid, subDrivePt, suburbPlacements, bellevueR, bellevuePlan } from './suburbs.js';
import { instancedCarGLB, hasCarAsset } from './car.js';

const ST_Z0 = -960;
const md = (a, n) => ((a % n) + n) % n;
const PAINT = [0x0d0f12, 0x15171a, 0xb9bcc0, 0xd8d9d6, 0x8a8d90, 0x5b6066, 0x7a1414, 0x10284a, 0x1d3a2c, 0x6f6a5c, 0xc8c2b0, 0x23425e, 0x30343a, 0xe8e8e6];

function placements(maxR = 3200) {
  const out = [], cx = 400, cz = 500;
  for (let by = Math.floor((cz - maxR) / 120) - 2; by <= Math.ceil((cz + maxR) / 120) + 2; by++) {
    for (let bx = Math.floor((cx - maxR) / 100) - 2; bx <= Math.ceil((cx + maxR) / 100) + 2; bx++) {
      const bh = subHash21(bx + 17, by + 17);
      if (bh < 0.10 || bh >= 0.17) continue;                         // same rule as the ground shader's `lot`
      const pcx = (bx + 0.5) * 100 - 50, pcz = (by + 0.5) * 120 + ST_Z0 - 60;   // block centre in warped space
      if ((pcx - cx) ** 2 + (pcz - cz) ** 2 > maxR * maxR) continue;
      // the shader's block cell is centred on a crossroads: its bays fill the four corners round it, and the roads
      // and pavements are painted over them, so only bays clear of both (> 7.5 m from a road's centre) get a car
      for (const ry of [-39, -21, 21, 39]) {
        for (let k = Math.floor((pcx - 42) / 2.8); k <= Math.ceil((pcx + 42) / 2.8); k++) {
          const tx = (k + 0.5) * 2.8, tz = pcz + ry;
          if (Math.abs(tx - pcx) > 40 || Math.abs(tx - pcx) < 8.6) continue;
          const occ = subHash21(k * 1.7 + 3, tz * 0.37 + 11);
          if (occ > 0.42) continue;
          let x = tx, z = tz;
          for (let it = 0; it < 6; it++) { const [wx, wz] = subWarp(x, z); x += tx - wx; z += tz - wz; }
          const [wx, wz] = subWarp(x, z); if (Math.abs(wx - tx) > 0.3 || Math.abs(wz - tz) > 0.3) continue;
          if (subInGrid(x, z) || nearBridge(x, z, 30)) continue;
          const hgt = H(x, z);
          const urban = subStep(5600, 2300, Math.hypot(x - cx, z - cz) + 1500 * (subFbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * subStep(260, 110, hgt) * subStep(1.5, 4.5, hgt);
          if (urban < 0.65) continue;
          out.push({ x, z, y: groundMeshH(x, z), rot: 0, flip: subHash21(k + 5, tz) < 0.5, col: PAINT[Math.floor(subHash21(k + 9, tz + 2) * PAINT.length)] });
        }
      }
    }
  }
  // downtown: the surface lots either side of each block's alley (the ground shader's `isLot` blocks), about
  // three stalls in five taken, nose-in to the drive aisle; never inside a building's footprint
  const fr = (v) => v - Math.floor(v);
  const h21 = (x, y) => { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); };
  for (let bx = 0; bx < 8; bx++) for (let bj = 0; bj < 22; bj++) {
    const z0 = ST_Z0 + bj * 120;
    if (z0 + 120 < -330) continue;                                   // Queen Anne's blocks are yards
    if (h21(bx + 3, bj + 3) <= 0.1) continue;
    const ax = bx * 100 + 50;
    for (const sgn of [-1, 1]) for (const side of [5, 16]) {
      for (let n = 0; n < 44; n++) {
        const zl = (n + 0.5) * 2.7; if (zl < 27 || zl > 93) continue;
        const x = ax + sgn * side, z = z0 + zl;
        if (inPark(x, z) || insideCollider(x, z, 1.2) || insideCollider(x - 2.3, z, 0.5) || insideCollider(x + 2.3, z, 0.5)) continue;
        const r = h21(x * 0.37 + 5, z * 0.71 + 9); if (r > 0.6) continue;
        // nose toward the aisle (outer side of the inner row, inner side of the outer row)
        out.push({ x, z, y: groundMeshH(x, z), rot: Math.PI / 2, flip: (side === 5) === (sgn > 0), col: PAINT[Math.floor(h21(x + 9, z + 2) * PAINT.length)] });
      }
    }
  }
  // downtown Bellevue: cars parallel-parked along both kerbs of its streets (suburbs.js createBellevue), nose to
  // tail with gaps, clear of the crossings. A street runs along a warped grid line; solve back to the world
  {
    const bx0 = 6150, bz0 = 1150, R = 900;
    const solve = (alongX, target, fixed) => {
      let u = target;
      for (let it = 0; it < 8; it++) { const w = alongX ? subWarp(u, fixed) : subWarp(fixed, u); u += target - (alongX ? w[0] : w[1]); }
      const w = alongX ? subWarp(u, fixed) : subWarp(fixed, u);
      return Math.abs((alongX ? w[0] : w[1]) - target) < 0.3 ? u : null;
    };
    for (const alongX of [true, false]) {
      const pitch = alongX ? 100 : 120, off = alongX ? 0 : ST_Z0;
      for (let i = Math.floor(((alongX ? bx0 : bz0) - R - 200 - off) / pitch); i * pitch + off < (alongX ? bx0 : bz0) + R + 200; i++) {
        for (const side of [-1, 1]) {
          let k0 = Math.floor(((alongX ? bz0 : bx0) - R) / 6.3);
          for (let k = k0; k * 6.3 < (alongX ? bz0 : bx0) + R; k++) {
            const fixed = k * 6.3 + (side > 0 ? 2.1 : 0), u = solve(alongX, i * pitch + off, fixed); if (u === null) continue;
            const x = alongX ? u : fixed, z = alongX ? fixed : u;
            if (bellevueR(x, z) > 640) continue;
            if (subHash21(k * 1.3 + i * 7.1, side * 5 + (alongX ? 0 : 40)) > 0.58) continue;
            const [wx, wz] = subWarp(x, z);
            const cross = alongX ? 60 - Math.abs(md(wz - ST_Z0, 120) - 60) : 50 - Math.abs(md(wx, 100) - 50);
            if (cross < 13) continue;
            const u2 = solve(alongX, i * pitch + off, fixed + 2); if (u2 === null) continue;
            let tx = alongX ? u2 - u : 2, tz = alongX ? 2 : u2 - u; const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
            const px = x + tz * side * 3.9, pz = z - tx * side * 3.9;
            if (H(px, pz) < 3 || nearBridge(px, pz, 8)) continue;          // not on the I-90 approach where it crosses the grid
            out.push({ x: px, z: pz, y: groundMeshH(px, pz), rot: Math.atan2(tx, tz), flip: side < 0, col: PAINT[Math.floor(subHash21(k + 9, i * 3 + side) * PAINT.length)] });
          }
        }
      }
    }
  }
  // Bellevue's surface car parks (suburbs.js bellevuePlan): each lot as busy as its own seed says, cars nosed or
  // backed into the bays a hand off true
  for (const L of bellevuePlan().lots) {
    const x0 = L.x - L.w / 2, z0 = L.z - L.d / 2, fill = 0.35 + 0.55 * L.seed;
    [[2.7, 1], [15.1, -1], [20.5, 1], [32.9, -1]].slice(0, L.w > 20 ? 4 : 2).forEach(([cxL, face], row) => {
      for (let k = 0; k < 12; k++) {
        const h = subHash21(L.x * 0.37 + k * 3.1 + row * 17.3, L.z * 0.29 + row * 5.7);
        if (h > fill) continue;
        const j = subHash21(L.x + k * 1.7, L.z + row * 2.3) - 0.5;
        const x = x0 + cxL + j * 0.3, z = z0 + 6.8 + (k + 0.5) * 2.7 + j * 0.25;
        out.push({ x, z, y: groundMeshH(x, z) + 0.07, rot: Math.PI / 2 * face + j * 0.06, flip: h < fill * 0.25, col: PAINT[Math.floor(subHash21(k + 9 + row * 13, L.x * 0.1) * PAINT.length)] });
      }
    });
  }
  // and one on about half the houses' driveways, pulled up toward the house
  for (const h of suburbPlacements()) {
    const dw = h.drive; if (!dw || dw.D - 5.5 - dw.hu < 8.5) continue;
    const r = subHash21(h.gx + 51, h.gz + 51); if (r > 0.55) continue;
    const [wx, wz] = subDrivePt(dw, dw.hu + 2.6 + 2.3 + r * 1.5, dw.vc), x = h.x + wx - h.tx, z = h.z + wz - h.tz;
    out.push({ x, z, y: groundMeshH(x, z), rot: dw.ax ? Math.PI / 2 : 0, flip: r < 0.4, col: PAINT[Math.floor(subHash21(h.gx + 9, h.gz + 2) * PAINT.length)] });
  }
  return out;
}

export function createParkedCars() {
  const list = placements(), group = new THREE.Group();
  if (!list.length) return { group, update() {} };
  // far: a unit box car (body + glasshouse), length along z
  const cb = new MB({});
  cb.box(0, 0.26, 0, 1, 0.44, 1);
  cb.box(0, 0.66, -0.05, 0.86, 0.36, 0.56);
  const geo = cb.build();
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.5 }), {
    vertPars: 'varying vec3 vLoc;', vert: 'vLoc = position;', fragPars: 'varying vec3 vLoc;',
    frag: `float glass = step(0.48, vLoc.y) * (1.0 - step(0.9, abs(normalize(vWNrm).y)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.035, 0.04), glass);
      diffuseColor.rgb *= mix(0.35, 1.0, step(0.14, vLoc.y));                 // wheels and sills in shadow
      roughnessFactor = mix(roughnessFactor, 0.05, glass);`,
    key: 'parkedbox',
  });
  // bucket by 300 m cells so whole car parks are culled together; remember where each car lives
  const buckets = new Map();
  list.forEach((c, i) => { const k = Math.floor(c.x / 600) * 4096 + Math.floor(c.z / 600); let b = buckets.get(k); if (!b) buckets.set(k, (b = [])); b.push(i); });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const boxM = (c) => m.compose(p.set(c.x, c.y, c.z), q.setFromAxisAngle(up, c.rot + (c.flip ? Math.PI : 0)), s.set(1.8, 1.45, 4.5));
  const chunks = [];
  for (const idx of buckets.values()) {
    const im = new THREE.InstancedMesh(geo, mat, idx.length);
    idx.forEach((ci, j) => { const c = list[ci]; im.setMatrixAt(j, boxM(c)); im.setColorAt(j, col.set(c.col)); c.mesh = im; c.slot = j; });
    im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
    im.castShadow = false; im.receiveShadow = true;                 // far cars: their shadows would be sub-pixel
    im.computeBoundingSphere(); im.boundingSphere.radius += 3;
    chunks.push(im);
    group.add(im);
  }
  // near: a pool of real cars that follows the camera
  const NEAR = 48, zero = new THREE.Matrix4().makeScale(0, 0, 0);
  let pool = null, shown = [];
  if (hasCarAsset('car_sedan_lod')) {
    pool = instancedCarGLB('car_sedan_lod', NEAR, { uBrake: { value: 0 }, uHead: { value: 0 } });
    for (const part of pool.parts) { for (let i = 0; i < NEAR; i++) part.setMatrixAt(i, zero); part.frustumCulled = false; part.count = 0; part.visible = false; group.add(part); }
  }
  // a coarse grid for the nearest-car search
  const G = new Map(), gk = (x, z) => Math.floor(x / 100) * 4096 + Math.floor(z / 100);
  list.forEach((c, i) => { const k = gk(c.x, c.z); let b = G.get(k); if (!b) G.set(k, (b = [])); b.push(i); });
  let acc = 1;
  return {
    group, count: list.length,
    update(dt, cam) {
      acc += dt; if (acc < 0.4) return; acc = 0;
      // past ~1.4 km a parked car is under a pixel: drop whole chunks rather than draw them in every pass
      for (const im of chunks) im.visible = im.boundingSphere.center.distanceToSquared(cam) < (1400 + im.boundingSphere.radius) ** 2;
      if (!pool) return;
      const cxg = Math.floor(cam.x / 100), czg = Math.floor(cam.z / 100), near = [];
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const L = G.get((cxg + a) * 4096 + czg + b); if (L) for (const i of L) { const c = list[i], d = (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2; if (d < 160 * 160) near.push([d, i]); } }
      near.sort((u, v) => u[0] - v[0]);
      const next = near.slice(0, NEAR).map((n) => n[1]);
      for (const i of shown) if (!next.includes(i)) { const c = list[i]; c.mesh.setMatrixAt(c.slot, boxM(c)); c.mesh.instanceMatrix.needsUpdate = true; }
      // only the slots in use are drawn (unused instances would still cost their vertices in every pass)
      for (const part of pool.parts) { part.count = next.length; part.visible = next.length > 0; }
      for (let j = 0; j < next.length; j++) {
        const i = next[j];
        const c = list[i];
        c.mesh.setMatrixAt(c.slot, zero); c.mesh.instanceMatrix.needsUpdate = true;
        m.compose(p.set(c.x, c.y, c.z), q.setFromAxisAngle(up, c.rot + (c.flip ? Math.PI : 0)), s.set(1, 1, 1));
        for (const part of pool.parts) part.setMatrixAt(j, m);
        pool.paint.setColorAt(j, col.set(c.col));
      }
      for (const part of pool.parts) part.instanceMatrix.needsUpdate = true;
      if (pool.paint.instanceColor) pool.paint.instanceColor.needsUpdate = true;
      shown = next;
    },
  };
}
