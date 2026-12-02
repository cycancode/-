// One tileable micro-detail texture, generated at start-up and shared by every patched material:
//   R  asphalt aggregate      G  cast concrete      B  grass blades      A  generic mineral grain
// Each channel is centred on 0.5, so mip-mapping fades it to "no change" in the distance instead of shimmering,
// and anisotropic filtering keeps it crisp on surfaces seen at a grazing angle (roads, pavements, lawns).
import * as THREE from 'three';
import { rng } from './util.js';

export function makeDetailTexture(N = 1024) {
  const M = N - 1, n2 = N * N, r = rng(90210);
  const A = new Float32Array(n2), C = new Float32Array(n2), G = new Float32Array(n2), F = new Float32Array(n2);

  // tileable value noise on a lattice of `cells` cells across the tile
  const noise = (cells) => {
    const tab = new Float32Array(cells * cells); for (let i = 0; i < tab.length; i++) tab[i] = r();
    const k = cells / N, cm = cells - 1, pow2 = (cells & cm) === 0;
    const w = (i) => (pow2 ? i & cm : ((i % cells) + cells) % cells);
    return (x, y) => {
      const fx = x * k, fy = y * k, ix = Math.floor(fx), iy = Math.floor(fy);
      let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const x0 = w(ix), x1 = w(ix + 1), y0 = w(iy) * cells, y1 = w(iy + 1) * cells;
      const a = tab[y0 + x0], b = tab[y0 + x1], c = tab[y1 + x0], d = tab[y1 + x1];
      return a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty;
    };
  };
  const n4 = noise(4), n16 = noise(16), n64 = noise(64), n256 = noise(256), n512 = noise(512), m32 = noise(32), m128 = noise(128);

  // ---- base fields ----
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const hi = n512(x, y), md = n256(x, y), lo = n64(x, y), vl = n16(x, y);
    A[i] = 0.16 + 0.10 * hi + 0.06 * md;                                         // bitumen binder
    C[i] = 0.50 + 0.16 * (hi - 0.5) + 0.14 * (md - 0.5) + 0.12 * (lo - 0.5) + 0.10 * (vl - 0.5) + 0.06 * (n4(x, y) - 0.5);
    C[i] += 0.07 * (n256(x * 0.07, y * 3.1) - 0.5);                              // broom finish, drawn across the slab
    G[i] = 0.14 + 0.10 * lo + 0.06 * md;                                         // thatch and soil between the blades
    F[i] = 0.50 + 0.22 * (hi - 0.5) + 0.20 * (m128(x, y) - 0.5) + 0.16 * (m32(x, y) - 0.5) + 0.10 * (vl - 0.5);
  }

  // ---- asphalt: crushed stone of mixed size and brightness pressed into the binder ----
  const stone = (cx, cy, rx, ry, rot, b) => {
    const R = Math.ceil(Math.max(rx, ry)) + 1, ca = Math.cos(rot), sa = Math.sin(rot);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const u = (dx * ca + dy * sa) / rx, v = (-dx * sa + dy * ca) / ry, d = u * u + v * v;
      if (d >= 1) continue;
      const i = ((Math.round(cy) + dy) & M) * N + ((Math.round(cx) + dx) & M);
      const val = b * (0.72 + 0.28 * (1 - d));                                    // rounded top
      if (val > A[i]) A[i] = val;
    }
  };
  for (let k = 0; k < 9000; k++) stone(r() * N, r() * N, 2.6 + r() * 2.8, 2.0 + r() * 2.2, r() * 3.14, 0.34 + 0.5 * Math.pow(r(), 1.6));
  for (let k = 0; k < 46000; k++) stone(r() * N, r() * N, 1.0 + r() * 1.5, 0.9 + r() * 1.2, r() * 3.14, 0.30 + 0.62 * Math.pow(r(), 2.2));
  for (let k = 0; k < 2600; k++) stone(r() * N, r() * N, 1.2 + r() * 1.6, 1.0 + r() * 1.2, r() * 3.14, 0.92 + 0.08 * r());   // pale quartz flecks

  // ---- concrete: air pits, exposed sand, hairline crazing ----
  for (let k = 0; k < 9000; k++) {
    const cx = r() * N, cy = r() * N, rad = 0.7 + r() * r() * 2.4, R = Math.ceil(rad), dk = 0.10 + 0.22 * r();
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const d = Math.hypot(dx, dy) / rad; if (d >= 1) continue;
      C[((Math.round(cy) + dy) & M) * N + ((Math.round(cx) + dx) & M)] -= dk * (1 - d * d);
    }
  }
  for (let k = 0; k < 30000; k++) C[(Math.floor(r() * N) & M) * N + (Math.floor(r() * N) & M)] += (r() - 0.35) * 0.30;
  for (let k = 0; k < 70; k++) {                                                 // wandering hairline cracks
    let x = r() * N, y = r() * N, a = r() * 6.283; const len = 60 + r() * 260;
    for (let s = 0; s < len; s++) { a += (r() - 0.5) * 0.6; x += Math.cos(a); y += Math.sin(a); C[(Math.round(y) & M) * N + (Math.round(x) & M)] -= 0.16; }
  }

  // ---- grass: tens of thousands of blades seen from above, lighter toward the tip ----
  for (let k = 0; k < 120000; k++) {
    let x = r() * N, y = r() * N; const a = r() * 6.283, len = 5 + r() * 15, b = 0.30 + 0.70 * Math.pow(r(), 1.4), bend = (r() - 0.5) * 0.09;
    let ang = a;
    for (let s = 0; s < len; s++) {
      ang += bend; x += Math.cos(ang); y += Math.sin(ang);
      const i = (Math.round(y) & M) * N + (Math.round(x) & M), val = b * (0.45 + 0.55 * s / len);
      if (val > G[i]) G[i] = val;
    }
  }

  // ---- generic grain: sparse pits and flecks ----
  for (let k = 0; k < 40000; k++) F[(Math.floor(r() * N) & M) * N + (Math.floor(r() * N) & M)] += (r() - 0.5) * 0.45;

  // centre every channel on 0.5 and pack
  const data = new Uint8Array(n2 * 4);
  [A, C, G, F].forEach((ch, c) => {
    let mean = 0; for (let i = 0; i < n2; i++) mean += ch[i]; mean /= n2;
    const off = 0.5 - mean;
    for (let i = 0; i < n2; i++) { const v = (ch[i] + off) * 255; data[i * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v; }
  });
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 16; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}
