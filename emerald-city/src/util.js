import * as THREE from 'three';

// ---------- scalar helpers ----------
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; }
  return s;
}
export function ridged(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(2 * vnoise(x * f + i * 13.7, y * f - i * 7.1) - 1);
    s += a * n * n; f *= 2.07; a *= 0.5;
  }
  return s;
}

// Catmull-Rom through sorted [x, y] control points
export function curve(pts) {
  return (x) => {
    const n = pts.length;
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (i < n - 2 && x > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n - 1)];
    const t = (x - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * (p2[0] - p1[0]);
    const m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * (p2[0] - p1[0]);
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

// ---------- GLSL noise ----------
export const NOISE_GLSL = /* glsl */ `
float hash11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3 += dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3 += dot(p3,p3.yxz+33.33); return fract((p3.xxy+p3.yzz)*p3.zyx); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),u.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),u.x),u.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.1,9.3); a*=.5;} return s; }
float fbm3(vec2 p){ float s=0.,a=.5; for(int i=0;i<3;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.1,9.3); a*=.5;} return s; }
`;

// ---------- mesh builder ----------
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();

export class MB {
  constructor(extra = {}) {
    this.p = []; this.n = []; this.uv = []; this.i = [];
    this.ex = {}; this.cur = {}; this.exSize = extra;
    for (const k in extra) { this.ex[k] = []; this.cur[k] = new Array(extra[k]).fill(0); }
    this.count = 0; this.m = null;
  }
  set(k, ...v) { this.cur[k] = v; return this; }
  matrix(m) { this.m = m; if (m) _nm.getNormalMatrix(m); return this; }
  v(x, y, z, nx, ny, nz, u = 0, w = 0) {
    if (this.m) {
      _v.set(x, y, z).applyMatrix4(this.m); x = _v.x; y = _v.y; z = _v.z;
      _nm.getNormalMatrix(this.m);
      _n.set(nx, ny, nz).applyMatrix3(_nm).normalize(); nx = _n.x; ny = _n.y; nz = _n.z;
    }
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, w);
    for (const k in this.ex) { const c = this.cur[k]; for (let j = 0; j < c.length; j++) this.ex[k].push(c[j]); }
    return this.count++;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  // quad with explicit normal; winding fixed to face along the normal
  quadN(p0, p1, p2, p3, n, uvs) {
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    let nn = n;
    if (!nn) { const l = Math.hypot(cx, cy, cz) || 1; nn = [cx / l, cy / l, cz / l]; }
    const flip = cx * nn[0] + cy * nn[1] + cz * nn[2] < 0;
    const u = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const a = this.v(p0[0], p0[1], p0[2], nn[0], nn[1], nn[2], u[0][0], u[0][1]);
    const b = this.v(p1[0], p1[1], p1[2], nn[0], nn[1], nn[2], u[1][0], u[1][1]);
    const c = this.v(p2[0], p2[1], p2[2], nn[0], nn[1], nn[2], u[2][0], u[2][1]);
    const d = this.v(p3[0], p3[1], p3[2], nn[0], nn[1], nn[2], u[3][0], u[3][1]);
    if (flip) this.i.push(a, c, b, a, d, c); else this.i.push(a, b, c, a, c, d);
  }
  box(cx, cy, cz, sx, sy, sz) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quadN([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0]);
    this.quadN([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    this.quadN([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
    this.quadN([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    this.quadN([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    this.quadN([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]);
  }
  /**
   * Extrude a footprint polygon ([x,z] pairs) from y0 to y1 (number or fn(x,z)).
   * Wall uv = (arclength in metres, height above vBase). Normals outward.
   */
  prism(pts, y0, y1, { smooth = false, cap = true, vBase = y0, bottom = false } = {}) {
    let area = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) pts = pts.slice().reverse();
    const top = typeof y1 === 'function' ? y1 : () => y1;
    const en = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      en.push([dz / l, 0, -dx / l, l]);
    }
    let u = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], e = en[i];
      let na = e, nb = e;
      if (smooth) {
        const ep = en[(i + n - 1) % n], enx = en[(i + 1) % n];
        const l1 = Math.hypot(ep[0] + e[0], ep[2] + e[2]) || 1, l2 = Math.hypot(enx[0] + e[0], enx[2] + e[2]) || 1;
        na = [(ep[0] + e[0]) / l1, 0, (ep[2] + e[2]) / l1];
        nb = [(enx[0] + e[0]) / l2, 0, (enx[2] + e[2]) / l2];
      }
      const ta = top(a[0], a[1]), tb = top(b[0], b[1]);
      const i0 = this.v(a[0], y0, a[1], na[0], 0, na[2], u, y0 - vBase);
      const i1 = this.v(a[0], ta, a[1], na[0], 0, na[2], u, ta - vBase);
      const i2 = this.v(b[0], tb, b[1], nb[0], 0, nb[2], u + e[3], tb - vBase);
      const i3 = this.v(b[0], y0, b[1], nb[0], 0, nb[2], u + e[3], y0 - vBase);
      this.i.push(i0, i1, i2, i0, i2, i3);
      u += e[3];
    }
    if (cap) {
      const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        const P = t.map((k) => [pts[k][0], top(pts[k][0], pts[k][1]), pts[k][1]]);
        const ax = P[1][0] - P[0][0], ay = P[1][1] - P[0][1], az = P[1][2] - P[0][2];
        const bx = P[2][0] - P[0][0], by = P[2][1] - P[0][1], bz = P[2][2] - P[0][2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        const flip = ny < 0; if (flip) { nx = -nx; ny = -ny; nz = -nz; }
        const ids = P.map((p) => this.v(p[0], p[1], p[2], nx, ny, nz, p[0], p[2]));
        if (flip) this.i.push(ids[0], ids[2], ids[1]); else this.i.push(ids[0], ids[1], ids[2]);
      }
      if (bottom) {
        for (const t of tris) {
          const ids = t.map((k) => this.v(pts[k][0], y0, pts[k][1], 0, -1, 0, pts[k][0], pts[k][1]));
          this.i.push(ids[0], ids[1], ids[2]);
          this.i.push(ids[0], ids[2], ids[1]);
        }
      }
    }
  }
  /** Surface of revolution around Y from [r, y] profile points (smooth normals unless flat). */
  lathe(profile, seg = 32, { cx = 0, cz = 0, flat = false, a0 = 0, a1 = Math.PI * 2 } = {}) {
    const m = profile.length;
    const nr = [];
    for (let j = 0; j < m; j++) {
      const p = profile[Math.max(j - 1, 0)], q = profile[Math.min(j + 1, m - 1)];
      const dr = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dr, dy) || 1;
      nr.push([dy / l, -dr / l]);
    }
    if (flat) {
      for (let s = 0; s < seg; s++) {
        const t0 = a0 + (a1 - a0) * s / seg, t1 = a0 + (a1 - a0) * (s + 1) / seg;
        for (let j = 0; j < m - 1; j++) {
          const A = profile[j], B = profile[j + 1];
          this.quadN(
            [cx + A[0] * Math.cos(t0), A[1], cz + A[0] * Math.sin(t0)], [cx + B[0] * Math.cos(t0), B[1], cz + B[0] * Math.sin(t0)],
            [cx + B[0] * Math.cos(t1), B[1], cz + B[0] * Math.sin(t1)], [cx + A[0] * Math.cos(t1), A[1], cz + A[0] * Math.sin(t1)], null);
        }
      }
      return;
    }
    const base = this.count;
    for (let s = 0; s <= seg; s++) {
      const t = a0 + (a1 - a0) * s / seg, c = Math.cos(t), sn = Math.sin(t);
      for (let j = 0; j < m; j++) {
        this.v(cx + profile[j][0] * c, profile[j][1], cz + profile[j][0] * sn, nr[j][0] * c, nr[j][1], nr[j][0] * sn, s / seg, j / (m - 1));
      }
    }
    for (let s = 0; s < seg; s++) for (let j = 0; j < m - 1; j++) {
      const a = base + s * m + j, b = base + (s + 1) * m + j;
      this.i.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  /** Sweep a rectangular section along a path of frames {p:[x,y,z], r:[x,y,z] (right), u:[x,y,z] (up), w, h}. */
  sweep(frames, capEnds = true) {
    const corner = (f, sx, sy) => [
      f.p[0] + f.r[0] * f.w * sx + f.u[0] * f.h * sy,
      f.p[1] + f.r[1] * f.w * sx + f.u[1] * f.h * sy,
      f.p[2] + f.r[2] * f.w * sx + f.u[2] * f.h * sy];
    const S = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (let k = 0; k < frames.length - 1; k++) {
      const a = frames[k], b = frames[k + 1];
      for (let e = 0; e < 4; e++) {
        const s0 = S[e], s1 = S[(e + 1) % 4];
        const p0 = corner(a, s0[0], s0[1]), p1 = corner(a, s1[0], s1[1]), p2 = corner(b, s1[0], s1[1]), p3 = corner(b, s0[0], s0[1]);
        // outward hint: from section centre
        const mx = (s0[0] + s1[0]), my = (s0[1] + s1[1]);
        const hint = [a.r[0] * mx + a.u[0] * my, a.r[1] * mx + a.u[1] * my, a.r[2] * mx + a.u[2] * my];
        const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
        const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
        this.quadN(p0, p1, p2, p3, [nx, ny, nz]);
      }
    }
    if (capEnds) {
      for (const [f, sgn] of [[frames[0], -1], [frames[frames.length - 1], 1]]) {
        const c = S.map((s) => corner(f, s[0], s[1]));
        this.quadN(c[0], c[1], c[2], c[3], null);
        void sgn;
      }
    }
  }
  /**
   * Skin a stack of rings (each an array of [x,y,z]) with smooth normals.
   * uv = (ring index / (n-1), point index / m). Faces are oriented away from each ring's centroid,
   * or along `out` for open sheets.
   */
  loft(rings, { closed = true, out = null, capStart = false, capEnd = false } = {}) {
    const n = rings.length, m = rings[0].length, mm = closed ? m : m - 1;
    const N = new Float32Array(n * m * 3);
    const cen = rings.map((r) => { let x = 0, y = 0, z = 0; for (const p of r) { x += p[0]; y += p[1]; z += p[2]; } return [x / m, y / m, z / m]; });
    let vote = 0; const quads = [];
    for (let s = 0; s < n - 1; s++) for (let e = 0; e < mm; e++) {
      const e1 = (e + 1) % m, A = rings[s][e], B = rings[s][e1], C = rings[s + 1][e1], D = rings[s + 1][e];
      const ux = C[0] - A[0], uy = C[1] - A[1], uz = C[2] - A[2], vx = D[0] - B[0], vy = D[1] - B[1], vz = D[2] - B[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [s * m + e, s * m + e1, (s + 1) * m + e1, (s + 1) * m + e]) { N[k * 3] += nx; N[k * 3 + 1] += ny; N[k * 3 + 2] += nz; }
      vote += out ? nx * out[0] + ny * out[1] + nz * out[2] : nx * (A[0] - cen[s][0]) + ny * (A[1] - cen[s][1]) + nz * (A[2] - cen[s][2]);
      quads.push(s * m + e, s * m + e1, (s + 1) * m + e1, (s + 1) * m + e);
    }
    const sg = vote < 0 ? -1 : 1, base = this.count;
    for (let s = 0; s < n; s++) for (let e = 0; e < m; e++) {
      const k = (s * m + e) * 3, l = (Math.hypot(N[k], N[k + 1], N[k + 2]) || 1) * sg, p = rings[s][e];
      this.v(p[0], p[1], p[2], N[k] / l, N[k + 1] / l, N[k + 2] / l, s / (n - 1), e / m);
    }
    for (let q = 0; q < quads.length; q += 4) {
      const a = base + quads[q], b = base + quads[q + 1], c = base + quads[q + 2], d = base + quads[q + 3];
      if (sg > 0) this.i.push(a, b, c, a, c, d); else this.i.push(a, c, b, a, d, c);
    }
    for (const [on, s, dir] of [[capStart, 0, -1], [capEnd, n - 1, 1]]) {
      if (!on) continue;
      const r = rings[s], c = cen[s], o = rings[s === 0 ? 1 : n - 2], co = cen[s === 0 ? 1 : n - 2];
      let nx = c[0] - co[0], ny = c[1] - co[1], nz = c[2] - co[2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const ci = this.v(c[0], c[1], c[2], nx, ny, nz, 0.5, 0.5), ids = r.map((p) => this.v(p[0], p[1], p[2], nx, ny, nz, 0, 0));
      for (let e = 0; e < m; e++) {
        const a = r[e], b = r[(e + 1) % m];
        const tx = (a[1] - c[1]) * (b[2] - c[2]) - (a[2] - c[2]) * (b[1] - c[1]), ty = (a[2] - c[2]) * (b[0] - c[0]) - (a[0] - c[0]) * (b[2] - c[2]), tz = (a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0]);
        if (tx * nx + ty * ny + tz * nz > 0) this.i.push(ci, ids[e], ids[(e + 1) % m]); else this.i.push(ci, ids[(e + 1) % m], ids[e]);
      }
      void o; void dir;
    }
  }
  /** Cylinder between two points. */
  tube(a, b, r, seg = 8, r2 = r) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length(); d.normalize();
    const up = Math.abs(d.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const x = new THREE.Vector3().crossVectors(up, d).normalize(), y = new THREE.Vector3().crossVectors(d, x);
    const base = this.count;
    for (let s = 0; s <= seg; s++) {
      const t = s / seg * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t);
      const nx = x.x * c + y.x * sn, ny = x.y * c + y.y * sn, nz = x.z * c + y.z * sn;
      this.v(a[0] + nx * r, a[1] + ny * r, a[2] + nz * r, nx, ny, nz, s / seg, 0);
      this.v(b[0] + nx * r2, b[1] + ny * r2, b[2] + nz * r2, nx, ny, nz, s / seg, len);
    }
    for (let s = 0; s < seg; s++) { const k = base + s * 2; this.i.push(k, k + 2, k + 3, k, k + 3, k + 1); }
  }
  /** Append a three BufferGeometry (optionally transformed). */
  geo(g, m = null, jitter = 0, rnd = Math.random) {
    const P = g.attributes.position, N = g.attributes.normal, base = this.count;
    const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
    if (m) nm.getNormalMatrix(m);
    const cache = new Map();
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i);
      if (jitter) {
        const key = Math.round(v.x * 100) + ',' + Math.round(v.y * 100) + ',' + Math.round(v.z * 100);
        let j = cache.get(key); if (!j) { j = 1 + (rnd() - 0.5) * jitter; cache.set(key, j); }
        v.multiplyScalar(j);
      }
      if (m) { v.applyMatrix4(m); n.applyMatrix3(nm).normalize(); }
      const sm = this.m; this.m = null;
      this.v(v.x, v.y, v.z, n.x, n.y, n.z, 0, 0);
      this.m = sm;
    }
    if (g.index) { const I = g.index; for (let i = 0; i < I.count; i++) this.i.push(base + I.getX(i)); }
    else for (let i = 0; i < P.count; i++) this.i.push(base + i);
  }
  build(doubleCheck = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    for (const k in this.ex) g.setAttribute(k, new THREE.Float32BufferAttribute(this.ex[k], this.exSize[k]));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    void doubleCheck;
    return g;
  }
}

export function rectPts(x0, z0, x1, z1) { return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]; }
export function chamferPts(x0, z0, x1, z1, c) {
  return [[x0 + c, z0], [x1 - c, z0], [x1, z0 + c], [x1, z1 - c], [x1 - c, z1], [x0 + c, z1], [x0, z1 - c], [x0, z0 + c]];
}
export function ellipsePts(cx, cz, rx, rz, seg = 28) {
  const p = [];
  for (let i = 0; i < seg; i++) { const t = i / seg * Math.PI * 2; p.push([cx + Math.cos(t) * rx, cz + Math.sin(t) * rz]); }
  return p;
}
export function roundRectPts(x0, z0, x1, z1, r, seg = 5) {
  const p = [];
  const corners = [[x1 - r, z1 - r, 0], [x0 + r, z1 - r, 1], [x0 + r, z0 + r, 2], [x1 - r, z0 + r, 3]];
  for (const [cx, cz, q] of corners) for (let i = 0; i <= seg; i++) {
    const t = (q + i / seg) * Math.PI / 2; p.push([cx + Math.cos(t) * r, cz + Math.sin(t) * r]);
  }
  return p;
}

/**
 * Split a static InstancedMesh into one mesh per map cell, each with its own bounding sphere, so the renderer can
 * cull whole neighbourhoods from the view and from the tight shadow cascade. Returns the pieces.
 */
export function splitInstanced(mesh, cell = 240) {
  const m = new THREE.Matrix4(), c = new THREE.Color(), buckets = new Map();
  for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); const k = Math.floor(m.elements[12] / cell) * 4096 + Math.floor(m.elements[14] / cell); let b = buckets.get(k); if (!b) buckets.set(k, (b = [])); b.push(i); }
  const out = [];
  for (const list of buckets.values()) {
    const part = new THREE.InstancedMesh(mesh.geometry, mesh.material, list.length);
    list.forEach((src, i) => { mesh.getMatrixAt(src, m); part.setMatrixAt(i, m); if (mesh.instanceColor) { mesh.getColorAt(src, c); part.setColorAt(i, c); } });
    part.instanceMatrix.needsUpdate = true; if (part.instanceColor) part.instanceColor.needsUpdate = true;
    part.castShadow = mesh.castShadow; part.receiveShadow = mesh.receiveShadow; part.renderOrder = mesh.renderOrder;
    part.customDepthMaterial = mesh.customDepthMaterial; part.customDistanceMaterial = mesh.customDistanceMaterial;
    part.computeBoundingSphere(); part.boundingSphere.radius += 3; part.frustumCulled = true;
    out.push(part);
  }
  mesh.dispose();
  return out;
}
