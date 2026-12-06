// The wild forest out in the country (the lowland toward Rainier, the hills round the city): real crowns standing on
// the ground, streamed in tiles round the camera. Seen from a flight it used to be the ground's painted green alone,
// flat as felt under the trees' own shading; now the stands have height, their crowns catch the sun on one side and
// fall into shade on the other, and the clear-cuts, the logging roads, the lakes, the farms and the hamlets read as
// openings cut into a real forest.
//
// Where a tree may stand is the ground shader's own rule (ground.js, the open-country block), run here in JS with the
// same noise: no crown stands on a logging road or its verge, in a fresh clear-cut, a lake, a field or a hamlet.
// Each tile's trees are worked out once, the first time the camera comes near, and kept.
import * as THREE from 'three';
import { U } from './atmosphere.js';
import { groundMeshH } from './ground.js';
import { hamletClear } from './suburbs.js';
import { nearBridge } from './bridges.js';
import { RAINIER, rainierSurface, rainierHeight } from './world.js';

const fr = (x) => x - Math.floor(x);
function hash21(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d;
  return fr((a + b) * c);
}
function hash22(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1030), c = fr(x * 0.0973);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d;
  return [fr((a + b) * c), fr((a + c) * b)];
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbmN(x, y, n) { let s = 0, a = 0.5; for (let i = 0; i < n; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.3; a *= 0.5; } return s; }
const fbm3 = (x, y) => fbmN(x, y, 3), fbm5 = (x, y) => fbmN(x, y, 5);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// distance (m) to a logging road: the 0.5 isoline of fbm3(p * f + o), or Infinity when it is a ring to nowhere (the
// shader's through-road test) or plainly far
function roadDist(x, z, f, o, quick, R) {
  const dv = fbm3(x * f + o, z * f + o) - 0.5;
  if (Math.abs(dv) > quick) return Infinity;
  const e = 6;
  const gx = fbm3((x + e) * f + o, z * f + o) - fbm3((x - e) * f + o, z * f + o), gz = fbm3(x * f + o, (z + e) * f + o) - fbm3(x * f + o, (z - e) * f + o);
  const gl = Math.hypot(gx, gz) + 1e-9;
  const nx = gx / gl * R, nz = gz / gl * R;
  if ((fbm3((x + nx) * f + o, (z + nz) * f + o) - 0.5) * (fbm3((x - nx) * f + o, (z - nz) * f + o) - 0.5) > -0.00015) return Infinity;
  return Math.abs(dv) / (gl / (2 * e));
}

// Rainier's own mesh (mountains.js buildRainier: a 520 x 520 grid warped to crowd toward the summit), interpolated
// exactly as the GPU draws it, so a tree's foot is on the slope you see. Vertex heights are worked out once and kept.
const RN = 520, rVert = new Map();
function rVertex(i, j) {
  const key = j * RN + i;
  let v = rVert.get(key);
  if (!v) {
    const u = i / (RN - 1) * 2 - 1, w = j / (RN - 1) * 2 - 1, k = Math.pow(Math.max(Math.abs(u), Math.abs(w)), 0.72);
    const x = u * k * RAINIER.r, z = w * k * RAINIER.r;
    v = [rainierSurface(x, z), rainierHeight(x, z) / RAINIER.h];
    rVert.set(key, v);
  }
  return v;
}
/** [height of the drawn mountain surface, its 0..1 height attribute] at world (x, z), or null off the mesh */
export function rainierMesh(x, z) {
  const px = (x - RAINIER.x) / RAINIER.r, pz = (z - RAINIER.z) / RAINIER.r, m = Math.max(Math.abs(px), Math.abs(pz));
  if (m >= 0.999) return null;
  const sUV = Math.pow(m, 1 / 1.72), k = Math.pow(sUV, 0.72) || 1e-6;
  const fi = (px / k + 1) / 2 * (RN - 1), fj = (pz / k + 1) / 2 * (RN - 1);
  const i = Math.min(RN - 2, Math.floor(fi)), j = Math.min(RN - 2, Math.floor(fj)), fx = fi - i, fz = fj - j;
  const a = rVertex(i, j), b = rVertex(i + 1, j), c = rVertex(i, j + 1), d = rVertex(i + 1, j + 1);
  // triangles (a, c, b) and (b, c, d), as the index buffer lays them
  const lerp3 = (q) => (fx + fz <= 1 ? a[q] + (b[q] - a[q]) * fx + (c[q] - a[q]) * fz : d[q] + (c[q] - d[q]) * (1 - fx) + (b[q] - d[q]) * (1 - fz));
  return [lerp3(0), lerp3(1)];
}
// the forest up Rainier's flanks: the mountain shader's own tree line (mountains.js: tree = smoothstep(0.31, 0.19,
// h + noise + slope * 0.10)), thinning out toward it, with the odd avalanche meadow left open
function mountainTreeAt(x, z, R, ym, hA) {
  const e = 6, hx = rainierMesh(x + e, z), hz = rainierMesh(x, z + e);
  if (!hx || !hz) return null;
  const gx = (hx[0] - ym) / e, gz = (hz[0] - ym) / e, ny = 1 / Math.sqrt(1 + gx * gx + gz * gz);
  if (ny < 0.66) return null;
  const arg = hA + (1 - ny) * 0.10 + (vnoise(x * 0.004 + 3, z * 0.004 + 3) - 0.5) * 0.06;
  if (R() > ss(0.31, 0.22, arg)) return null;
  if (vnoise(x * 0.0035 + 5, z * 0.0035 + 5) > 0.74) return null;
  const k = 0.7 + 0.4 * ss(0.29, 0.15, arg), v = 0.75 + R() * 0.4;
  const con = R() < 0.9;
  return { y: ym, k, c: con ? [0.046 * v, 0.090 * v, 0.060 * v] : [0.064 * v, 0.104 * v, 0.036 * v], con };
}

/** Does a wild tree stand at (x, z)? Returns null, or { y, k: size, c: tint, con: conifer } */
export { hash21 as wHash21, hash22 as wHash22, vnoise as wNoise };
/** the height of the forest floor here (under a stand or a hedgerow, on the lowland or Rainier's own flanks), or null
 *  for a field, road, clearing, lake or the city */
export const forestFloorAt = (x, z, y, ny) => { const t = treeAt(x, z, () => 0.99, y, ny); return t ? t.y : null; };
function treeAt(x, z, R, y, ny) {
  const dC = Math.hypot(x - 400, z - 500);
  if (dC < 3250) return null;
  // round Rainier the mountain's own mesh rises through the lowland: where it is the surface, the trees stand on it
  if (Math.abs(x - RAINIER.x) < RAINIER.r && Math.abs(z - RAINIER.z) < RAINIER.r) {
    const rm = rainierMesh(x, z);
    if (rm && rm[0] > y - 0.5) return rm[0] > y + 1.5 ? mountainTreeAt(x, z, R, rm[0], rm[1]) : null;
  }
  if (y < 4) return null;
  // how steep (the shore bluffs are bare clay and scrub, and nothing roots in a cliff)
  if (ny < 0.74 || (ny < 0.9 && y < 110)) return null;
  // the city and the Eastside (their own canopy is foliage.js's)
  const urban = ss(5600, 2300, dC + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * ss(260, 110, y);
  const east = ss(3800, 1500, Math.hypot(x - 7000, (z - 700) * 0.5) + 1400 * (fbm3(x * 0.0007 + 31, z * 0.0007 + 31) - 0.5)) * ss(300, 160, y);
  const urb = Math.max(urban, east * 0.9);
  if (urb > 0.03 && R() < urb * 8) return null;
  // pasture and bare ground
  const macroN = fbm3(x * 0.00035 + 2, z * 0.00035 + 2), patchN = fbm3(x * 0.0013 + 11, z * 0.0013 + 11);
  if (ss(0.56, 0.66, patchN) * ss(0.55, 0.35, macroN) > 0.5) return null;
  if (fbm3(x * 0.004 + 40, z * 0.004 + 40) > 0.725) return null;
  // lakes and their muddy shores, on the level valley floors
  // (the shader's test is on the smoothed vertex normal, which out here can be flatter than the facets, so be generous)
  if (ny > 0.96 && y < 175) {
    const lakeF = fbm3(x * 0.0019 + 70, z * 0.0019 + 70) + (vnoise(x * 0.02, z * 0.02) - 0.5) * 0.012;
    if (lakeF < 0.252) return null;
  }
  if (hamletClear(x, z) || nearBridge(x, z, 12)) return null;
  // farmland in the valleys: open fields, but a hedgerow of alder and maple along many of the field edges
  if (ss(0.50, 0.62, fbm3(x * 0.00028 + 23, z * 0.00028 + 23)) * ss(210, 90, y) > 0.4) {
    const qx = (x + (fbm3(x * 0.0009 + 41, z * 0.0009 + 41) - 0.5) * 420) / 210, qz = (z + (fbm3(x * 0.0009 + 57, z * 0.0009 + 57) - 0.5) * 420) / 150;
    const ex = (0.5 - Math.abs(fr(qx) - 0.5)) * 210, ez = (0.5 - Math.abs(fr(qz) - 0.5)) * 150;
    const side = ex < ez ? [Math.round(qx), Math.floor(qz) + 0.5] : [Math.floor(qx) + 0.5, Math.round(qz)];
    if (Math.min(ex, ez) > 4.5 || hash21(side[0] * 3.1 + 401, side[1] * 3.1 + 401) < 0.4 || R() < 0.3) return null;
    const v = 0.8 + R() * 0.4;
    return { y, k: 0.75 + 0.3 * R(), c: [0.066 * v, 0.104 * v, 0.036 * v], con: R() < 0.25 };
  }
  // the logging roads and their cleared verges: a 3.5 m haul road, the 2.5 m spurs off it
  if (roadDist(x, z, 0.0009, 101, 0.03, 150) < 11.5) return null;
  if (fbm3(x * 0.0007 + 307, z * 0.0007 + 307) < 0.56 && roadDist(x, z, 0.0024, 211, 0.06, 75) < 8.5) return null;
  // the clear-cut blocks: fresh ones bare but for a few trees left standing, replanted ones a crop of saplings, the
  // rest stands of their own age (young ones shorter and brighter, old ones tall and dark)
  const wx = (fbm3(x * 0.0011 + 81, z * 0.0011 + 81) - 0.5) * 360, wz = (fbm3(x * 0.0011 + 93, z * 0.0011 + 93) - 0.5) * 360;
  const qx = (x + wx) / 380, qz = (z + wz) / 290, ix = Math.floor(qx), iz = Math.floor(qz);
  const ch = hash21(ix + 131, iz + 131), age = hash21(ix + 7, iz + 7);
  const [ccx, ccz] = hash22(ix + 3, iz + 3), [cex, cez] = hash22(ix + 9, iz + 9);
  let lx = fr(qx) - 0.5 - (ccx - 0.5) * 0.25, lz = fr(qz) - 0.5 - (ccz - 0.5) * 0.25;
  const sk = (hash21(ix + 23, iz + 23) - 0.5) * 0.6; [lx, lz] = [lx + lz * sk, lz - lx * sk];
  const cellIn = 1 - ss(0.85, 1, Math.max(Math.abs(lx) / (0.22 + 0.2 * cex), Math.abs(lz) / (0.22 + 0.2 * cez)) + (fbm5(x * 0.012 + ix * 7, z * 0.012 + iz * 7) - 0.5) * 0.7);
  const stand = 0.6 + 0.85 * hash21(ix + 19, iz + 19);
  let k = 1, tone = 1 + (stand - 1) * cellIn * 0.6;
  if (ch < 0.24 && cellIn > 0.3) {
    if (vnoise(x * 0.22 + 17, z * 0.22 + 17) > 0.84) k = 0.9;                         // left standing
    else if (age > 0.55 && R() < (age - 0.45) * 1.4) { k = 0.18 + 0.3 * (age - 0.55); tone = 1.35; }   // the replanting
    else return null;
  } else k *= 1.12 - 0.42 * ss(0.6, 1.45, stand) * cellIn;
  // Douglas fir, cedar and hemlock mostly; alder and maple in the damp hollows and along the openings
  const con = R() < 0.62 + 0.3 * macroN;
  const v = (0.78 + R() * 0.4) * tone;
  const c = con ? [0.050 * v, 0.096 * v, 0.060 * v] : [0.064 * v, 0.104 * v, 0.036 * v];
  return { y, k, c, con };
}

export function createWildwood(crownMaterial, geos) {
  const TILE = 150, SP = 8.5;
  const uWildR = U.uWildR; uWildR.value = 1500;
  const mat = crownMaterial('wildwood1', /* glsl */ `
    { vec2 io = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
      transformed *= smoothstep(uWildR, uWildR * 0.86, length(io - cameraPosition.xz)); }`, { uWildR });
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => { prev(sh, r); sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWildR;'); };
  const g = new THREE.Group();
  // near: the crowns with trunks and more facets; far: the coarse ones
  const CAP = [7000, 3500, 60000, 24000];
  const meshes = [geos.cone, geos.ball, geos.coneE, geos.ballE].map((geo, i) => {
    const im = new THREE.InstancedMesh(geo, mat, CAP[i]); im.count = 0; im.frustumCulled = false;
    im.setColorAt(0, new THREE.Color(1, 1, 1));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.instanceColor.setUsage(THREE.DynamicDrawUsage);
    g.add(im); return im;
  });
  // (the far forest, 430 m and more away, has no business in the car's little reflection cube: see probe.js)
  meshes[2].userData.probeSkip = meshes[3].userData.probeSkip = true;
  const tiles = new Map();
  const tileKey = (i, j) => i * 65536 + j;
  function buildTile(i, j) {
    let seed = (i * 73856093) ^ (j * 19349663);
    const R = () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) / 4294967296;
    const out = [];
    if (Math.hypot((i + 0.5) * TILE - 400, (j + 0.5) * TILE - 500) < 3250 - TILE) return new Float32Array(0);
    // the ground as drawn, on a 10 m grid over the tile (the mesh is 60 to 320 m facets out here, so this is exact
    // enough), for each tree's foot and the slope under it
    const G = 10, n = TILE / G + 3, x0 = i * TILE - G, z0 = j * TILE - G, hg = new Float32Array(n * n);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) hg[b * n + a] = groundMeshH(x0 + a * G, z0 + b * G);
    const hAt = (x, z) => {
      const u = Math.min(n - 1.001, Math.max(0, (x - x0) / G)), v = Math.min(n - 1.001, Math.max(0, (z - z0) / G)), a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b, q = b * n + a;
      return (hg[q] * (1 - fu) + hg[q + 1] * fu) * (1 - fv) + (hg[q + n] * (1 - fu) + hg[q + n + 1] * fu) * fv;
    };
    for (let z = j * TILE; z < (j + 1) * TILE; z += SP) for (let x = i * TILE; x < (i + 1) * TILE; x += SP) {
      const px = x + (R() - 0.5) * SP * 0.95, pz = z + (R() - 0.5) * SP * 0.95;
      const gx = (hAt(px + 5, pz) - hAt(px - 5, pz)) / 10, gz = (hAt(px, pz + 5) - hAt(px, pz - 5)) / 10;
      const t = treeAt(px, pz, R, hAt(px, pz), 1 / Math.sqrt(1 + gx * gx + gz * gz));
      if (!t) continue;
      // a wild stand is not a plantation: trees crowd into groves and leave glades between them, and among the
      // canopy trees stand the odd old veteran half as big again and young ones coming up underneath
      const grove = vnoise(px * 0.022 + 5, pz * 0.022 + 5) * 0.7 + vnoise(px * 0.08 + 9, pz * 0.08 + 9) * 0.3;
      if (R() > 0.5 + 0.9 * grove) continue;
      const ra = R(), age = ra < 0.06 ? 1.45 + 0.35 * R() : ra < 0.2 ? 0.5 + 0.25 * R() : 0.85 + 0.3 * R();
      const s = (t.con ? (1.75 + R() * 0.8) * t.k : (1.3 + R() * 0.5) * t.k) * age;
      out.push(px, t.y - 0.4, pz, s * (t.con ? 0.72 : 1) * (0.9 + R() * 0.2), s, R() * 6.283, t.c[0], t.c[1], t.c[2], t.con ? 0 : 1);
    }
    return new Float32Array(out);
  }
  let acc = 1, lastKey = null, dirty = false, frames = 0;
  // one tree's matrix and colour into typed arrays at slot q
  function put(e, col, q, a, o, grow) {
    const c = Math.cos(a[o + 5]), s = Math.sin(a[o + 5]), sx = a[o + 3] * grow, sy = a[o + 4] * Math.sqrt(grow), m = q * 16, k = q * 3;
    e[m] = c * sx; e[m + 1] = 0; e[m + 2] = -s * sx; e[m + 3] = 0;
    e[m + 4] = 0; e[m + 5] = sy; e[m + 6] = 0; e[m + 7] = 0;
    e[m + 8] = s * sx; e[m + 9] = 0; e[m + 10] = c * sx; e[m + 11] = 0;
    e[m + 12] = a[o]; e[m + 13] = a[o + 1]; e[m + 14] = a[o + 2]; e[m + 15] = 1;
    col[k] = a[o + 6]; col[k + 1] = a[o + 7]; col[k + 2] = a[o + 8];
  }
  // far off, every second or third tree, its crown spread to cover for the ones left out. A tile's far instances are
  // worked out once per thinning level and kept, so re-laying the far forest is a copy of ready-made blocks
  const thin = (d) => (d < 1000 ? 1 : d < 1700 ? 2 : 3);
  function farChunk(t, every) {
    t.far = t.far || {};
    if (t.far[every]) return t.far[every];
    const a = t.data, grow = [1, 1.3, 1.55][every - 1], out = [];
    for (let kind = 0; kind < 2; kind++) {
      let n = 0;
      for (let o = 0, idx = 0; o < a.length; o += 10, idx++) if (idx % every === 0 && a[o + 9] === kind) n++;
      const m = new Float32Array(n * 16), c = new Float32Array(n * 3);
      let q = 0;
      for (let o = 0, idx = 0; o < a.length; o += 10, idx++) if (idx % every === 0 && a[o + 9] === kind) put(m, c, q++, a, o, grow);
      out.push({ m, c, n });
    }
    return (t.far[every] = out);
  }
  function rebuildFar() {
    const n = [0, 0];
    for (const t of tiles.values()) {
      if (!t.live || t.d < 430) continue;
      const ch = farChunk(t, thin(t.d));
      for (let kind = 0; kind < 2; kind++) {
        const im = meshes[2 + kind], b = ch[kind];
        if (!b.n || n[kind] + b.n > CAP[2 + kind]) continue;
        im.instanceMatrix.array.set(b.m, n[kind] * 16); im.instanceColor.array.set(b.c, n[kind] * 3);
        n[kind] += b.n;
      }
    }
    for (let kind = 0; kind < 2; kind++) { const im = meshes[2 + kind]; im.count = n[kind]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
  }
  // the near ring (crowns with trunks) is small, and changes whenever a crown is swapped for a real tree
  function rebuildNear() {
    const n = [0, 0];
    for (const t of tiles.values()) {
      if (!t.live || t.d >= 430) continue;
      const a = t.data;
      for (let o = 0, idx = 0; o < a.length; o += 10, idx++) {
        if (t.hid && t.hid[idx]) continue;
        const kind = a[o + 9], im = meshes[kind];
        if (n[kind] >= CAP[kind]) continue;
        put(im.instanceMatrix.array, im.instanceColor.array, n[kind]++, a, o, 1);
      }
    }
    for (let kind = 0; kind < 2; kind++) { const im = meshes[kind]; im.count = n[kind]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
  }
  // close in, foliage.js swaps the nearest crowns for real trees (the same broadleaves and firs as the city's): it asks
  // for the wild trees near the camera, then hides the crowns it has replaced
  let swapDirty = false;
  g.userData.nearList = (cam, R) => {
    const out = [];
    for (const t of tiles.values()) {
      if (!t.live || t.d > R + TILE * 0.71) continue;
      const a = t.data;
      for (let o = 0, idx = 0; o < a.length; o += 10, idx++) {
        const d = (a[o] - cam.x) ** 2 + (a[o + 2] - cam.z) ** 2 + (a[o + 1] - cam.y) ** 2 * 0.5;
        if (d > R * R) continue;
        t.ents = t.ents || [];
        let e = t.ents[idx];
        if (!e) {
          const con = a[o + 9] < 0.5, v = Math.min(1.5, a[o + 7] / (con ? 0.096 : 0.104));
          e = t.ents[idx] = { x: a[o], y: a[o + 1] + 0.25, z: a[o + 2], s: a[o + 3], sy: a[o + 4], ry: a[o + 5], conifer: con, tint: [v, v, v], wild: t, idx };
        }
        out.push([d, e]);
      }
    }
    return out;
  };
  g.userData.hide = (e, on) => { const t = e.wild; t.hid = t.hid || new Uint8Array(t.data.length / 10); if (t.hid[e.idx] !== on) { t.hid[e.idx] = on; swapDirty = true; } };
  g.userData.flush = () => { if (swapDirty) { swapDirty = false; rebuildNear(); } };
  g.userData.update = (cam, dt = 0.016) => {
    // (every frame while tiles are still owed, else four times a second)
    frames++; acc += dt; if (acc < 0.25 && !dirty) return; acc = 0;
    // from high up the far ring would be a tiny disc of trees in a painted country; the stream reaches further the
    // higher the camera (and nothing is built while the camera is over the city itself)
    const alt = Math.max(0, cam.y - groundMeshH(cam.x, cam.z));
    const RAD = Math.min(2600, 1300 + alt * 1.2);
    uWildR.value = RAD;
    const ci = Math.floor(cam.x / TILE), cj = Math.floor(cam.z / TILE), rT = Math.ceil(RAD / TILE) + 1;
    const want = [];
    for (let a = -rT; a <= rT; a++) for (let b = -rT; b <= rT; b++) {
      const i = ci + a, j = cj + b, d = Math.hypot((i + 0.5) * TILE - cam.x, (j + 0.5) * TILE - cam.z);
      if (d > RAD + TILE * 0.71) continue;
      if (Math.hypot((i + 0.5) * TILE - 400, (j + 0.5) * TILE - 500) < 3250 - TILE) continue;
      want.push([d, i, j]);
    }
    want.sort((u, w) => u[0] - w[0]);
    const key = `${ci},${cj},${Math.round(RAD / 100)}`;
    let missing = 0;
    for (const [, i, j] of want) if (!tiles.has(tileKey(i, j))) missing++;
    if (key === lastKey && !missing && !dirty) return;
    // while the game is starting up the whole ring is filled at once (it is loading anyway); after that, a few
    // milliseconds of tiles a frame, nearest first, so a jump or a climb fills in over a few frames instead of stalling
    const budget = frames < 40 ? 1e9 : 4;
    const t0 = performance.now();
    for (const t of tiles.values()) { t.wasLive = t.live; t.prevD = t.d; t.live = false; }
    dirty = false;
    let nearChanged = false, farChanged = false;
    for (const [d, i, j] of want) {
      let t = tiles.get(tileKey(i, j));
      if (!t) {
        if (performance.now() - t0 > budget) { dirty = true; continue; }
        t = { data: buildTile(i, j) }; tiles.set(tileKey(i, j), t);
      }
      t.live = true; t.d = d;
      const wasNear = t.wasLive && t.prevD < 430, isNear = d < 430;
      if (isNear || wasNear) { if (!t.wasLive || wasNear !== isNear) nearChanged = true; }
      if (!isNear && (!t.wasLive || wasNear || thin(t.prevD) !== thin(d))) farChanged = true;
    }
    for (const t of tiles.values()) if (t.wasLive && !t.live) { if (t.prevD < 430) nearChanged = true; else farChanged = true; }
    // forget tiles long left behind
    if (tiles.size > want.length * 3) for (const [k, t] of tiles) if (!t.live) tiles.delete(k);
    lastKey = key;
    if (nearChanged) rebuildNear();
    if (farChanged) rebuildFar();
  };
  return g;
}
