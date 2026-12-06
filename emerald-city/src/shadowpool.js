// The near shadow cascade covers a hundred-odd metres round the player, but the things that cast into it (houses,
// street trees, hedges) are instanced in patches 200 m across, and three.js culls a whole patch or none of it: every
// frame the near map drew every instance of every patch it touched, ~4M triangles to shadow a few dozen of them.
// Here each such patch keeps out of the near map, and a pool per mesh casts it instead, holding only the instances
// whose bounds reach the near map's frustum. The pool lives on a layer only the near map's camera takes, so the view,
// the reflection probe and the wide cascade never draw it (the gate in atmosphere.js honours the shadow camera's layers).
import * as THREE from 'three';

export const NEAR_POOL_LAYER = 6;
let nearLight = null;
const pools = [], fr = new THREE.Frustum(), pm = new THREE.Matrix4(), sph = new THREE.Sphere(), m4 = new THREE.Matrix4();
const lastPos = new THREE.Vector3(1e9, 0, 0), lastDir = new THREE.Vector3();
const CELL = 50;

export function setNearShadowLight(light) {
  nearLight = light;
  light.shadow.camera.layers.enable(NEAR_POOL_LAYER);
}

// a patch skips the near map (and any map whose layers leave it out); atmosphere.js's onAfterShadow restores it
function skipNear(renderer, object, camera, shadowCamera, geometry) {
  if ((nearLight && shadowCamera === nearLight.shadow.camera) || !this.layers.test(shadowCamera.layers)) { this._shadowDR = geometry.drawRange.count; geometry.drawRange.count = 0; }
}

/** Hand the near shadow map's casting of these instanced patches (one geometry and material, static instances) to a pool. */
export function nearShadowPool(scene, chunks) {
  chunks = chunks.filter((c) => c.isInstancedMesh && c.count > 0);
  if (!chunks.length) return;
  const geo = chunks[0].geometry, mat = chunks[0].material;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  for (const c of chunks) c.onBeforeShadow = skipNear;
  const p = { chunks, geo, mat, pool: null, cap: 0, inst: null, grid: null };
  grow(p, 64); scene.add(p.pool);
  pools.push(p);
}

function grow(p, cap) {
  const old = p.pool;
  const pool = new THREE.InstancedMesh(p.geo, p.mat, cap);
  pool.layers.set(NEAR_POOL_LAYER); pool.castShadow = true; pool.receiveShadow = false; pool.frustumCulled = false; pool.count = 0;
  pool.customDepthMaterial = p.chunks[0].customDepthMaterial; pool.customDistanceMaterial = p.chunks[0].customDistanceMaterial;
  pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (old) { pool.instanceMatrix.array.set(old.instanceMatrix.array); old.parent.add(pool); old.parent.remove(old); old.dispose(); }
  p.pool = pool; p.cap = cap;
}

// every instance in world space, with a bounding sphere, binned on a coarse grid (built on first use: by then the
// patches have their world matrices)
function index(p) {
  const bs = p.geo.boundingSphere, list = [];
  for (const c of p.chunks) {
    c.updateWorldMatrix(true, false);
    for (let i = 0; i < c.count; i++) {
      c.getMatrixAt(i, m4); m4.premultiply(c.matrixWorld);
      const e = m4.elements, s = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
      const ctr = bs.center.clone().applyMatrix4(m4);
      list.push({ c, m: Float32Array.from(e), x: ctr.x, y: ctr.y, z: ctr.z, r: bs.radius * s });
    }
  }
  const grid = new Map();
  for (const it of list) { const k = Math.floor(it.x / CELL) * 65536 + Math.floor(it.z / CELL); let b = grid.get(k); if (!b) grid.set(k, (b = [])); b.push(it); }
  p.inst = list; p.grid = grid;
}

/** Refill the pools for where the near map is now (call after the shadow cameras have been placed for the frame). */
export function updateNearShadowPools() {
  if (!nearLight || !pools.length) return;
  if (!nearLight.castShadow) { for (const p of pools) p.pool.count = 0; return; }
  const sh = nearLight.shadow, cam = sh.camera;
  nearLight.updateMatrixWorld(); nearLight.target.updateMatrixWorld(); sh.updateMatrices(nearLight);
  const tx = nearLight.target.position.x, tz = nearLight.target.position.z;
  // only when the map has moved a few metres or the sun has turned (the margin below covers the moves in between)
  const dir = nearLight.position.clone().sub(nearLight.target.position).normalize();
  if (Math.hypot(tx - lastPos.x, tz - lastPos.z) < 4 && dir.distanceToSquared(lastDir) < 1e-8) return;
  lastPos.set(tx, 0, tz); lastDir.copy(dir);
  fr.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  // a tree or house well outside the map's square can still throw its shadow into it under a low sun
  const reach = cam.right + 220, c0 = Math.floor((tx - reach) / CELL), c1 = Math.floor((tx + reach) / CELL), r0 = Math.floor((tz - reach) / CELL), r1 = Math.floor((tz + reach) / CELL);
  for (const p of pools) {
    if (!p.inst) index(p);
    let n = 0;
    for (let a = c0; a <= c1; a++) for (let b = r0; b <= r1; b++) {
      const L = p.grid.get(a * 65536 + b); if (!L) continue;
      for (const it of L) {
        if (!it.c.castShadow || !it.c.visible) continue;
        sph.center.set(it.x, it.y, it.z); sph.radius = it.r + 6;
        if (!fr.intersectsSphere(sph)) continue;
        if (n >= p.cap) grow(p, p.cap * 2);
        p.pool.instanceMatrix.array.set(it.m, n * 16); n++;
      }
    }
    p.pool.count = n; p.pool.instanceMatrix.needsUpdate = true;
  }
}
