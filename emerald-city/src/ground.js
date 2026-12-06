// Terrain mesh with a fully procedural street-grid shader: asphalt, lane paint,
// crosswalks, sidewalks, puddles, lawns, and analytically reflected street lamps.
import * as THREE from 'three';
import { H, WORLD_GLSL, SHOPS, setGroundMeshH } from './world.js';
import { approachGLSL } from './bridges.js';
import { HAMLET_GLSL } from './suburbs.js';
import { patch } from './atmosphere.js';
import { carU } from './car.js';

function axis(lo, hi, step, far) {
  const a = [];
  for (let v = lo; v <= hi + 0.01; v += step) a.push(v);
  // grow gently and cap the cell size: distant country must not turn into kilometre-wide facets
  let s = step, v = lo;
  // past 24 km the haze has the land: cells can grow large again, out to the far plane, so the world has no edge
  const cap = (v) => (Math.abs(v) > 24000 ? 2400 : Math.abs(v) < 5600 ? 60 : 320);   // fine out to the lake and the suburbs: houses and bridges sit on it
  while (v > -far) { s = Math.min(s * 1.22, cap(v)); v -= s; a.unshift(v); }
  s = step; v = hi;
  while (v < far) { s = Math.min(s * 1.22, cap(v)); v += s; a.push(v); }
  return a;
}

let AXES = null;
function groundAxes() {
  if (AXES) return AXES;
  const xs = axis(-180, 1000, 7, 62000), zs = axis(-1200, 1900, 7, 62000);
  // the seawall drops 25 m in 9 m: give it its own 1 m rows so the promenade stays flat right up to the wall
  for (let x = -42; x <= -24; x += 1) if (!xs.some((v) => Math.abs(v - x) < 0.4)) xs.push(x);
  // rows for the sidewalk edge and the rockery face behind it along every avenue (see H)
  for (let c = 0; c <= 800; c += 100) for (const o of [8.3, 11.5, 11.9, 12.5, 13.2, 14.0, 14.8, 16.0]) for (const x of [c - o, c + o]) if (!xs.some((v) => Math.abs(v - x) < 0.25)) xs.push(x);
  // Kerry Park's terrace and the banks either side of it
  for (const x of [116, 119, 121.5, 124, 128, 172, 176, 178.5, 181, 184]) if (!xs.some((v) => Math.abs(v - x) < 0.25)) xs.push(x);
  for (const z of [-704, -700, -698, -696, -692, -688, -684, -680, -676, -674, -672, -668]) if (!zs.some((v) => Math.abs(v - z) < 0.25)) zs.push(z);
  zs.sort((a, b) => a - b);
  xs.sort((a, b) => a - b);
  return (AXES = { xs, zs });
}
let VH = null;
const findCell = (a, v) => { let lo = 0, hi = a.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; } return lo; };
/** Height of the ground mesh as drawn (its triangles, not the smooth H): for things that must sit on it. */
export function groundMeshH(x, z) {
  const { xs, zs } = groundAxes();
  const i = findCell(xs, x), j = findCell(zs, z);
  const fx = (x - xs[i]) / (xs[i + 1] - xs[i]), fz = (z - zs[j]) / (zs[j + 1] - zs[j]);
  // (the corners' heights cached: cars and the walker ask this several times a frame each)
  if (!VH) { VH = new Float32Array(xs.length * zs.length).fill(NaN); }
  const vh = (a, b) => { const k = b * xs.length + a; let v = VH[k]; if (v !== v) v = VH[k] = H(xs[a], zs[b]); return v; };
  const ha = vh(i, j), hb = vh(i + 1, j), hc = vh(i, j + 1), hd = vh(i + 1, j + 1);
  // triangles (a, c, b) and (b, c, d): the diagonal runs from b to c
  return fx + fz <= 1 ? ha + (hb - ha) * fx + (hc - ha) * fz : hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fz);
}
setGroundMeshH(groundMeshH);

// Night: the light each lit shop window throws out across the sidewalk to the kerb. A metre-a-pixel map over the
// street grid, painted from the storefront bays buildings.js places (basekit.js draws them): bright in front of a
// lit shop or lobby, nothing in front of a closed one, a stone bay or a garage door. Which shops are open is the shop
// glass shader's own per-bay draw, so the window that glows is the one that lights the pavement.
const SPILL = { x0: -40, z0: -1000, w: 900, h: 2720 };
const spillTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RedFormat);
spillTex.needsUpdate = true;
const fr = (x) => x - Math.floor(x);
function hash21(x, y) { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); }
/** the per-bay draw the shop glass shader makes (basekit.js): is this shop open tonight? */
export const shopOpen = (open) => open > 0.35;
export function setStorefrontSpill(placements) {
  const { x0, z0, w, h } = SPILL;
  let data = new Uint8Array(w * h);
  for (const p of placements) {
    if (p.type !== 0 && p.type !== 1 && p.type !== 2) continue;          // lobby, retail, glazed bay
    const nx = Math.round(Math.sin(p.rot)), nz = Math.round(Math.cos(p.rot));
    const half = 3 * p.sx, band = Math.floor((p.y + 2.5) / 50);
    for (let u = -half + 0.25; u < half; u += 0.5) {
      // the glass shader picks its shop per 6 m of frontage from the fragment's own position, not per placement, so
      // take the same key here, column by column: a pool of light lands exactly under a lit window and nowhere else
      const fx = p.x - nz * u, fz = p.z + nx * u;
      const along = nx !== 0 ? fz * Math.sign(nx) : -fx * Math.sign(nz), bay = Math.floor(along / 6);
      if (!shopOpen(hash21(bay * 7.31 + 41, band * 3.17 + 41))) continue;
      const lit = 0.75 + 0.5 * hash21(bay + 3, band + 3);
      for (let t = 0; t < 7; t += 0.5) {
        // brightest at the glass, gone a lane out from the kerb (the facade stands 3.5 m back from it)
        const v = lit * Math.exp(-t / 2.6) * (0.3 + 0.7 * Math.min(1, t / 0.6 + 0.3));
        const i = Math.floor(fx + nx * t - x0), j = Math.floor(fz + nz * t - z0);
        if (i < 0 || j < 0 || i >= w || j >= h) continue;
        const q = j * w + i, nv = Math.min(255, Math.round(v * 320));
        if (nv > data[q]) data[q] = nv;
      }
    }
  }
  // light spreads: two passes of a 5-texel box blur each way soften the bay ends into each other and the dark gaps
  const tmp = new Uint8Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let sum = 0; for (let k = -2; k <= 2; k++) { const ii = Math.min(w - 1, Math.max(0, i + k)); sum += data[j * w + ii]; } tmp[j * w + i] = sum / 5; }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let sum = 0; for (let k = -2; k <= 2; k++) { const jj = Math.min(h - 1, Math.max(0, j + k)); sum += tmp[jj * w + i]; } data[j * w + i] = sum / 5; }
  }
  spillTex.image = { data, width: w, height: h };
  spillTex.magFilter = spillTex.minFilter = THREE.LinearFilter;
  spillTex.needsUpdate = true;
}

export function createGround() {
  const { xs, zs } = groundAxes();
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), nrm = new Float32Array(nx * nz * 3), snm = new Float32Array(nx * nz * 3);
  let k = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = xs[i], z = zs[j];
    const h = H(x, z), e = 1.5;
    const hx = H(x + e, z) - H(x - e, z), hz = H(x, z + e) - H(x, z - e);
    const l = Math.hypot(hx, 2 * e, hz);
    pos[k] = x; pos[k + 1] = h; pos[k + 2] = z;
    nrm[k] = -hx / l; nrm[k + 1] = 2 * e / l; nrm[k + 2] = -hz / l;
    // the lie of the land over the mesh's own scale: the bluffs read their steepness and fall line from this, not from
    // the facets (which flipped clay and scrub triangle by triangle) nor the 1.5 m normal (which sees every bump)
    const E = 22, sx = H(x + E, z) - H(x - E, z), sz = H(x, z + E) - H(x, z - E), sl = Math.hypot(sx, 2 * E, sz);
    snm[k] = -sx / sl; snm[k + 1] = 2 * E / sl; snm[k + 2] = -sz / sl;
    k += 3;
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  k = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aSN', new THREE.BufferAttribute(snm, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  patch(mat, {
    uniforms: { uBrake: carU.uBrake, tSpill: { value: spillTex } },
    vertPars: `attribute vec3 aSN; varying vec3 vSN;`, vert: `vSN = aSN;`,
    fragPars: `varying vec3 vSN;\n` + WORLD_GLSL + approachGLSL() + /* glsl */ `
uniform float uBrake;
uniform sampler2D tSpill;
float aaStripe(float d, float w){ float fw = fwidth(d) * 0.75 + 1e-4; return 1.0 - smoothstep(w - fw, w + fw, abs(d)); }
// turf: lush and thin clumps, sun-bleached patches, clover drifts. base = (dark, light) grass colours, k = how much of the variation to use
vec3 turf(vec2 p, vec3 lo, vec3 hi, float n1, float n3, float gd, float camD){
  // metres per pixel: noise finer than a few pixels is averaged away rather than left to alias, and seen at a grazing
  // angle the metre-scale clumps squash into horizontal bands like ripples on water, so they fade out with distance
  float fpT = length(fwidth(p));
  vec3 g = mix(lo, hi, n1) * (1.0 + 0.5 * (n3 - 0.5) * (1.0 - smoothstep(0.03, 0.1, fpT)));
  g *= mix(vec3(1.08, 1.0, 0.80), vec3(0.88, 1.0, 1.12), fbm(p * 0.018 + 7.0));          // broad hue drift: yellower / bluer swards
  float clump = vnoise(p * 0.55 + 5.0) * 0.6 + vnoise(p * 0.19 + 2.0) * 0.4;
  g *= 1.0 + 0.8 * (smoothstep(0.2, 0.8, clump) - 0.5) * mix(1.0, 0.3, smoothstep(0.06, 0.25, fpT));   // lush and thin clumps
  float dry = smoothstep(0.47, 0.68, fbm(p * 0.045 + 13.0)) * (0.6 + 0.4 * vnoise(p * 0.8));
  g = mix(g, vec3(0.13, 0.12, 0.05) * (0.8 + 0.4 * n3), dry * 0.7);                     // sun-bleached patches
  float clov = smoothstep(0.62, 0.78, vnoise(p * 1.9 + 1.0)) * smoothstep(70.0, 20.0, camD);
  g *= mix(vec3(1.0), vec3(0.70, 0.90, 0.78), clov * 0.7);                               // clover drifts
  // seen low across a lawn the eye meets the blades' sides, not the dark soil between them: grazing views read a
  // lighter, yellower green (and the sward's texture is the blades, so it holds its tone rather than going flat)
  vec3 vdT = normalize(cameraPosition - vWPos);
  float graze = 1.0 - smoothstep(0.08, 0.55, dot(vdT, normalize(vWNrm)));
  g *= mix(vec3(1.0), vec3(1.30, 1.26, 1.02), graze * smoothstep(4.0, 15.0, camD));
  vec3 o = mix(g * 0.30, g * vec3(1.75, 1.6, 1.25), gd);
  // a lawn is never one even green: swards tens of metres across, lusher blue-green where it's damp, thinner and
  // yellower where it's not, and the whole a touch less saturated than paint (every bank and verge read as felt)
  o *= mix(vec3(1.18, 1.05, 0.72), vec3(0.76, 0.90, 0.90), smoothstep(0.32, 0.68, fbm(p * 0.03 + 5.0)));
  return mix(o, vec3(dot(o, vec3(0.3, 0.59, 0.11))), 0.17) * 0.93;
}
// coverage of a thin line: d = distance to its centre, w = half width, px = world units per pixel.
// Sub-pixel lines fade instead of breaking into dashes.
float lineAA(float d, float w, float px){ return clamp((w - d) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px + 0.25); }
// the driveway of small suburban lot c (suburbs.js drivewayOf, the same rule): a concrete strip from one corner of the
// house out to the nearest street. x = coverage, y = metres along it from the house wall, z = metres off its centre line
vec4 driveOf(vec2 pw, vec2 c, float mpp){
  if (hash21(c) < 0.20) return vec4(0.0);
  vec2 cen = (c + 0.5) * vec2(20.0, 24.0) + vec2(0.0, 12.0);
  vec2 hh = (vec2(0.24, 0.22) + 0.12 * hash22(c + 5.0)) * vec2(20.0, 24.0);
  vec4 cx4 = vec4(cen.x - hh.x, cen.x + hh.x, cen.x - hh.x, cen.x + hh.x), cz4 = vec4(cen.y - hh.y, cen.y - hh.y, cen.y + hh.y, cen.y + hh.y);
  vec4 rdc = min(abs(mod(cx4 + 50.0, 100.0) - 50.0), abs(mod(cz4 - ST_Z0 + 60.0, 120.0) - 60.0));
  if (min(min(rdc.x, rdc.y), min(rdc.z, rdc.w)) < 9.0) return vec4(0.0);
  if (hash21(floor((cen + vec2(50.0, -ST_Z0 + 60.0)) / vec2(100.0, 120.0)) + 17.0) < 0.24) return vec4(0.0);
  float ox = mod(cen.x + 50.0, 100.0) - 50.0, oz = mod(cen.y - ST_Z0 + 60.0, 120.0) - 60.0;
  bool ax = abs(ox) < 35.0 && (abs(oz) > 30.0 || hash21(c + 41.0) < 0.5);
  if (!ax && abs(oz) > 30.0) return vec4(0.0);
  vec2 q = pw - cen;
  float u = ax ? -sign(ox) * q.x : -sign(oz) * q.y, v = ax ? q.y : q.x;
  float hu = ax ? hh.x : hh.y, hv = ax ? hh.y : hh.x, D = ax ? abs(ox) : abs(oz);
  float vc = (hash21(c + 43.0) < 0.5 ? -1.0 : 1.0) * (hv - 1.6);
  float m = (1.0 - smoothstep(1.45, 1.45 + mpp, abs(v - vc))) * smoothstep(hu - 0.4, hu - 0.4 + mpp, u) * (1.0 - smoothstep(D - 5.5, D - 5.5 + mpp, u));
  // and the planting bed along that face of the house (where suburbs.js sets its shrubs): bark mulch, 1.5 m deep
  float bed = (1.0 - smoothstep(1.6, 1.6 + mpp, abs(u - hu - 0.6 + 0.2 * sin(v * 1.7)) * 2.0)) * (1.0 - smoothstep(hv, hv + mpp, abs(v))) * smoothstep(1.6, 1.6 + mpp, abs(v - vc)) * step(hu - 0.5, u);
  return vec4(m, u - hu, v - vc, bed);
}
// joints of a square grid of pitch s, measured with a continuous triangle wave (no fract() seam on the line itself)
float gridJoint(vec2 q, float s, float w){
  vec2 d = abs(fract(q / s + 0.5) - 0.5) * s; vec2 px = fwidth(q) + 1e-5;
  return max(lineAA(d.x, w, px.x), lineAA(d.y, w, px.y));
}
// offset from the nearest lamp in the regular lamp lattice to point q (xz); vec2(1e4) if none.
// o picks the road: only lamps lining the avenue / street that o stands on count (houses hide the others)
vec2 lampVecOn(vec2 q, vec2 o, bool aveOnly, bool stOnly){
  vec2 best = vec2(1e4);
  if (!inGridW(q)) return best;
  // along avenues
  float kx = floor(o.x / 100.0 + 0.5);
  float sx = q.x - kx * 100.0 < 0.0 ? -1.0 : 1.0;
  // the light hangs from the end of a 2.6 m arm over the road, not above the pole
  vec2 la = vec2(kx * 100.0 + sx * (LAMP.x - 2.6), 20.0 + 40.0 * floor((q.y - 20.0) / 40.0 + 0.5));
  if (!stOnly && !inParkW(la) && la.y > -961.0 && la.y < 1681.0) best = q - la;
  // along streets
  float kz = floor((o.y - ST_Z0) / 120.0 + 0.5);
  float zc = ST_Z0 + kz * 120.0;
  float sz = q.y - zc < 0.0 ? -1.0 : 1.0;
  vec2 lb = vec2(25.0 + 50.0 * floor((q.x - 25.0) / 50.0 + 0.5), zc + sz * (LAMP.x - 2.6));
  if (!aveOnly && !inParkW(lb) && lb.x > 24.0 && lb.x < 776.0 && dot(q - lb, q - lb) < dot(best, best)) best = q - lb;
  return best;
}
vec2 lampVec(vec2 q){ return lampVecOn(q, q, false, false); }
float lampDist2(vec2 q){ vec2 d = lampVec(q); return dot(d, d); }
// road lettering, as laid in thermoplastic: letters 0.6 m across and stretched 2.4 m along the lane so they read
// foreshortened from a driver's seat; strokes 12 cm. Distance (m) from q (in a letter's box, y forward) to the glyph's
// stroke centreline. 0 B, 1 U, 2 S, 3 O, 4 N, 5 L, 6 Y
float rdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
float rdGlyph(int c, vec2 q){
  float d = 9.0;
  if (c == 0) {                                     // B: stem and two bowls (half-stadiums)
    d = rdSeg(q, vec2(0.0, 0.0), vec2(0.0, 2.4));
    for (int k = 0; k < 2; k++) {
      float y0 = k == 0 ? 0.0 : 1.2, y1 = y0 + 1.2;
      d = min(d, q.x < 0.3 ? min(rdSeg(q, vec2(0.0, y0), vec2(0.3, y0)), rdSeg(q, vec2(0.0, y1), vec2(0.3, y1)))
                           : abs(rdSeg(q, vec2(0.3, y0 + 0.3), vec2(0.3, y1 - 0.3)) - 0.3));
    }
  } else if (c == 1) {                              // U
    d = min(rdSeg(q, vec2(0.0, 2.4), vec2(0.0, 0.3)), rdSeg(q, vec2(0.6, 2.4), vec2(0.6, 0.3)));
    if (q.y < 0.3) d = min(d, abs(length(q - vec2(0.3)) - 0.3));
  } else if (c == 2) {                              // S: a cap over each end, joined by a long diagonal
    d = min(rdSeg(q, vec2(0.0, 2.1), vec2(0.0, 1.55)), rdSeg(q, vec2(0.6, 0.85), vec2(0.6, 0.3)));
    d = min(d, rdSeg(q, vec2(0.0, 1.55), vec2(0.6, 0.85)));
    d = min(d, min(rdSeg(q, vec2(0.6, 2.1), vec2(0.6, 1.95)), rdSeg(q, vec2(0.0, 0.3), vec2(0.0, 0.45))));
    if (q.y > 2.1) d = min(d, abs(length(q - vec2(0.3, 2.1)) - 0.3));
    if (q.y < 0.3) d = min(d, abs(length(q - vec2(0.3, 0.3)) - 0.3));
  } else if (c == 3) {                              // O
    d = abs(rdSeg(q, vec2(0.3, 0.3), vec2(0.3, 2.1)) - 0.3);
  } else if (c == 4) {                              // N
    d = min(min(rdSeg(q, vec2(0.0, 0.0), vec2(0.0, 2.4)), rdSeg(q, vec2(0.0, 2.4), vec2(0.6, 0.0))), rdSeg(q, vec2(0.6, 0.0), vec2(0.6, 2.4)));
  } else if (c == 5) {                              // L
    d = min(rdSeg(q, vec2(0.0, 0.0), vec2(0.0, 2.4)), rdSeg(q, vec2(0.0, 0.0), vec2(0.6, 0.0)));
  } else {                                          // Y
    d = min(min(rdSeg(q, vec2(0.0, 2.4), vec2(0.3, 1.3)), rdSeg(q, vec2(0.6, 2.4), vec2(0.3, 1.3))), rdSeg(q, vec2(0.3, 1.3), vec2(0.3, 0.0)));
  }
  return d;
}
// "BUS" then, a metre on, "ONLY" (read from the near word on, as a driver meets them). uv: x across the lane from its
// centre (driver's left to right), y forward from the start of the legend
float busOnly(vec2 uv){
  if (uv.y < -0.2 || uv.y > 6.0 || abs(uv.x) > 1.8) return 9.0;
  bool first = uv.y < 2.9;
  float n = first ? 3.0 : 4.0, x0 = -(n * 0.6 + (n - 1.0) * 0.25) * 0.5;
  float li = clamp(floor((uv.x - x0) / 0.85), 0.0, n - 1.0);
  vec2 q = vec2(uv.x - x0 - li * 0.85, uv.y - (first ? 0.0 : 3.4));
  int c = first ? int(li) : (li < 0.5 ? 3 : li < 1.5 ? 4 : li < 2.5 ? 5 : 6);
  return rdGlyph(c, q);
}
` + HAMLET_GLSL,
    frag: /* glsl */ `
{
  vec2 p = vWPos.xz;
  float lakeM = 0.0;
  float camD = length(vWPos - cameraPosition);
  float n1 = fbm(p * 0.045);
  float n2 = vnoise(p * 1.7);
  float n3 = vnoise(p * 9.0);
  vec3 col; float rough = 0.9; float wetAmt = 0.0; float pud = 0.0; float soak = 0.0; vec3 emis = vec3(0.0);
  float bump = 0.0; vec3 nOff = vec3(0.0);
  // sampled outside the branches so the mip level is well defined everywhere
  vec2 duv = p / 1.5;
  vec4 d0 = texture2D(tDetail, duv);
  vec4 dT = d0 * 0.68 + texture2D(tDetail, DROT * p / 5.05 + 0.37) * 0.32;
  // analytic slope of the fine layer (per pixel, so it stays crisp where derivatives would go blocky)
  vec4 dgx = texture2D(tDetail, duv + vec2(DTEX, 0.0)) - d0, dgz = texture2D(tDetail, duv + vec2(0.0, DTEX)) - d0;
  // only while the texture is close to its full resolution: coarse mips would turn the slope into slow waves
  float dres = 1.0 - smoothstep(0.7, 2.6, (fwidth(duv.x) + fwidth(duv.y)) * 512.0);
  dgx *= dres; dgz *= dres;
  float aggT = dT.r, concT = dT.g, grassT = dT.b;
  vec2 slope = vec2(0.0);

  bool grid = inGridW(p);
  float ax = abs(mod(p.x + 50.0, 100.0) - 50.0);
  float szd = abs(mod(p.y - ST_Z0 + 60.0, 120.0) - 60.0);
  bool park = inParkW(p);
  if (park) { ax = 1e3; szd = 1e3; }
  float dRoad = min(ax, szd);

  if (grid && dRoad < 11.5) {
    if (dRoad < 8.0) {
      // ---------- asphalt ----------
      float patchN = smoothstep(0.42, 0.6, fbm(p * 0.11 + 31.0));
      float agg = aggT;                       // crushed-stone aggregate, mip-mapped
      float v = 0.058 + 0.022 * n1 + 0.016 * n2 * n3 - 0.014 * patchN;       // weathered asphalt is mid-grey, not black
      v *= 0.50 + 1.0 * agg;
      col = vec3(v * 1.02, v, v * 0.98);
      // from a height the road is not the near-black binder: its sheen of reflected sky and the pale dust and worn
      // aggregate it carries all blur into one mid-grey, as streets read in an aerial photo
      col *= mix(1.0, 1.6, smoothstep(150.0, 800.0, camD));
      slope = vec2(dgx.r, dgz.r) * 1.5;
      // long repair strips
      float strip = smoothstep(0.75, 0.8, vnoise(vec2(p.x * 0.31, p.y * 0.012) + 3.0)) + smoothstep(0.78, 0.82, vnoise(vec2(p.x * 0.012, p.y * 0.31) + 9.0));
      col *= 1.0 - 0.22 * clamp(strip, 0.0, 1.0);
      // tyre-polished wheel tracks
      bool onAve = ax < szd;
      float lat = onAve ? p.x - floor(p.x / 100.0 + 0.5) * 100.0 : p.y - (ST_Z0 + floor((p.y - ST_Z0) / 120.0 + 0.5) * 120.0);
      float lon = onAve ? p.y : p.x;
      float other = onAve ? szd : ax;
      // utility cuts: rectangles of newer asphalt let into the old, edged by a thin glossy line of tar sealant along
      // the saw cut. The saw wanders a little, and the new surface has none of the old one's cracks
      float cutIn = 0.0, cutSeam = 0.0, cutTone = 0.0;
      if (other > 12.6) {
        vec2 cq = vec2(lon / 9.0, (lat + 21.0) / 3.5);
        vec2 ch = hash22(floor(cq) + 17.0);
        if (ch.x > 0.95) {
          vec2 fq = fract(cq), lo = 0.06 + ch * 0.22, hi = 0.94 - ch.yx * 0.28;
          float e = min(min(fq.x - lo.x, hi.x - fq.x) * 9.0, min(fq.y - lo.y, hi.y - fq.y) * 3.5) + (vnoise(p * 1.7 + 4.0) - 0.5) * 0.05;
          float ew = fwidth(e) + 1e-4;
          cutIn = clamp(e / ew + 0.5, 0.0, 1.0);
          cutSeam = 1.0 - smoothstep(0.035, 0.035 + ew, abs(e + 0.01));
          cutTone = ch.y;
        }
      }
      // tar seams and cracks
      float cn = vnoise(p * 0.35 + 7.0 + (vec2(vnoise(p * 3.1), vnoise(p * 3.1 + 7.0)) - 0.5) * 0.5);
      float crack = (1.0 - smoothstep(0.008, 0.008 + fwidth(cn), abs(cn - 0.5))) * smoothstep(0.5, 0.7, vnoise(p * 0.07 + 3.0)) * smoothstep(0.4, 0.55, vnoise(p * 0.6 + 2.0));
      col *= 1.0 - 0.45 * crack * smoothstep(120.0, 20.0, camD) * (1.0 - cutIn);
      float al = abs(lat);
      float track = exp(-pow((mod(al, 3.5) - 1.75) / 0.55, 2.0)) ;
      // each lane: a dark oil-drip line down its middle, and two wheel paths either side polished pale
      float lnc = mod(al, 3.5) - 1.75;
      float oil = exp(-pow(lnc / 0.32, 2.0)) * smoothstep(0.42, 0.78, vnoise(vec2(lon * 0.45, lnc * 2.5) + 9.0)) * step(12.6, other);
      float tyre = exp(-pow((abs(lnc) - 0.85) / 0.28, 2.0)) * step(12.6, other);
      col *= (1.0 - 0.38 * oil) * (1.0 + 0.12 * tyre);
      // the pale stones of the aggregate, where the binder has worn off them
      float near = smoothstep(40.0, 6.0, camD);
      col *= mix(1.0, 0.6 + 0.8 * smoothstep(0.35, 0.75, agg), near * 0.6);
      col += vec3(0.020, 0.019, 0.017) * step(0.78, agg) * near * (1.0 - oil);
      rough = 0.86 - 0.12 * track - 0.22 * (agg - 0.5) - 0.18 * oil - 0.08 * tyre;
      bump = (n3 - 0.5) * 0.5;
      // the street is resurfaced a block at a time and sun-faded unevenly: broad lighter and darker stretches
      col *= 0.86 + 0.28 * vnoise(p * 0.028 + 50.0);
      // the cut: a shade darker and more even (its binder is fresh, its stones not yet exposed), the sealant black and shiny
      col = mix(col, mix(col, vec3(dot(col, vec3(0.333))), 0.35) * (0.86 + 0.10 * cutTone), cutIn);
      col *= 1.0 - 0.45 * cutSeam;
      rough += 0.05 * cutIn - 0.3 * cutSeam;
      // tar snakes: wandering lines of crack sealant, black and shiny
      // they follow the cracks: mostly running down the lane or straight across it, jagged, in broken runs
      vec2 sq = vec2(lon, lat) + (vec2(vnoise(p * 2.7 + 3.0), vnoise(p * 2.7 + 11.0)) - 0.5) * 0.22;
      float nL = vnoise(vec2(sq.x * 0.07, sq.y * 0.85) + 21.0), nT = vnoise(vec2(sq.x * 0.85, sq.y * 0.05) + 37.0);
      float lnL = 1.0 - smoothstep(0.010, 0.010 + fwidth(nL) * 1.2, abs(nL - 0.5));
      float lnT = 1.0 - smoothstep(0.010, 0.010 + fwidth(nT) * 1.2, abs(nT - 0.5));
      float runs = smoothstep(0.38, 0.5, vnoise(sq * vec2(0.35, 0.6) + 4.0));
      float snake = max(lnL, lnT * step(0.55, vnoise(vec2(sq.x * 0.11, 2.0)))) * runs * smoothstep(0.45, 0.62, vnoise(p * 0.05 + 8.0)) * smoothstep(90.0, 15.0, camD);
      snake *= 1.0 - cutIn;
      col *= 1.0 - 0.5 * snake;
      rough -= 0.08 * snake;
      float wear = 0.55 + 0.45 * smoothstep(0.25, 0.7, vnoise(p * 0.9 + 5.0));
      float paint = 0.0; vec3 pc = vec3(0.62);
      if (other > 12.6) {
        float yl = aaStripe(al - 0.17, 0.065);
        float dash = aaStripe(al - 3.5, 0.075) * step(fract(lon / 9.0), 0.34);
        float edge = aaStripe(al - 7.25, 0.06);
        paint = max(dash, edge);
        if (yl > paint) { paint = yl; pc = vec3(0.70, 0.46, 0.04); }
      } else if (other > 8.4 && other < 11.4) {
        // zebra crossing
        paint = step(fract(lat / 1.3 + 0.25), 0.5) * step(al, 7.6) * aaStripe(other - 9.9, 1.45);
      } else if (other >= 11.9 && other <= 12.6) {
        // stop line on the approach side only
        float along = onAve ? p.y - (ST_Z0 + floor((p.y - ST_Z0) / 120.0 + 0.5) * 120.0) : p.x - floor(p.x / 100.0 + 0.5) * 100.0;
        float side = lat * along * (onAve ? 1.0 : -1.0);
        paint = step(0.0, side) * step(0.35, al) * step(al, 7.3) * aaStripe(other - 12.25, 0.22);
      }
      // transit and bike lanes: red bus lanes on 3rd Ave, a green bike lane on 2nd Ave
      float kAve = floor(p.x / 100.0 + 0.5);
      if (onAve && other > 12.6) {
        float bus = step(2.5, kAve) * step(kAve, 3.5) * step(120.0, p.y) * smoothstep(3.7, 3.8, al) * (1.0 - smoothstep(7.05, 7.15, al));
        // red-pigmented surfacing: a deep brick red, ground grey in the wheel tracks and flaking off at the seams
        // about as dark as the asphalt beside it, only red: brighter paint reads as salmon pink in the sun
        // (the wear is not blotches: a metre-wide noise there broke the lane into dark maroon stains. It is laid a block
        // at a time, each block its own age, square-ended at the joint; worn pale down the two wheel paths; flaked off
        // the tops of the stones up close; and scuffed in narrow streaks running with the traffic)
        float busAge = hash21(vec2(floor((p.y + 7.0) / 120.0), step(0.0, lat)) + 61.0);
        float busChip = smoothstep(0.62, 0.8, agg + 0.55 * (vnoise(p * 1.9 + 4.0) - 0.5)) * smoothstep(60.0, 10.0, camD);
        float busScuff = smoothstep(0.6, 0.8, vnoise(p * vec2(1.2, 0.12) + 21.0));
        float busWorn = 0.12 + 0.38 * busAge + 0.65 * tyre + 0.7 * busChip + 0.3 * busScuff + 0.3 * oil;
        vec3 busC = vec3(0.125, 0.030, 0.024) * (0.88 + 0.24 * n2) * (0.7 + 0.6 * agg);
        // at night the street is lit by sodium lamps, a narrow band of yellow-orange: under it colours lose most of their
        // saturation, and the red lanes read as dark rust, not (as they did) strips of red neon down the road
        busC = mix(busC, vec3(dot(busC, vec3(0.3, 0.59, 0.11))) * 1.4, 0.5 * uNight) * mix(1.0, 0.8, uNight);
        col = mix(col, busC, bus * (0.95 - 0.8 * clamp(busWorn, 0.0, 1.0)));
        // BUS ONLY laid in white a little way into each block, facing the traffic on that side (right-hand traffic: the
        // lane west of the crown runs north, +z)
        if (bus > 0.0) {
          float sb = mod(p.y - ST_Z0, 120.0), fwd = lat < 0.0 ? sb - 22.0 : 98.0 - sb;
          vec2 tuv = vec2(lat < 0.0 ? -(lat + 5.4) : (lat - 5.4), fwd);
          float td = busOnly(tuv), tfw = length(fwidth(p)) * 0.6;
          paint = max(paint, 1.0 - smoothstep(0.06 - tfw, 0.06 + tfw, td));
        }
        float bikeL = step(1.5, kAve) * step(kAve, 2.5) * smoothstep(5.55, 5.65, al) * (1.0 - smoothstep(7.05, 7.15, al)) * step(lat, 0.0);
        // green thermoplastic, as laid and as lived with: worn grey down the line the tyres take, flaking where the
        // aggregate pokes through it, scuffed in long patches, and darkened by grime from the traffic lane beside it
        float bikeWorn = smoothstep(0.42, 0.75, vnoise(p * vec2(0.5, 0.06) + 33.0)) * 0.7 + exp(-pow((al - 6.35) / 0.16, 2.0)) * 0.5
          + smoothstep(0.5, 0.8, agg + 0.6 * (vnoise(p * 2.3 + 9.0) - 0.5)) * 0.8 * smoothstep(80.0, 15.0, camD);
        vec3 bikeC = vec3(0.036, 0.132, 0.072) * (0.75 + 0.45 * n2) * (0.6 + 0.8 * agg) * mix(0.75, 1.0, smoothstep(5.6, 6.0, al));
        col = mix(col, bikeC, bikeL * (0.92 - 0.62 * clamp(bikeWorn, 0.0, 1.0)) * (0.7 + 0.3 * wear));
        paint = max(paint, aaStripe(al - 5.5, 0.06) * step(1.5, kAve) * step(kAve, 2.5) * step(lat, 0.0));
        // and every block or so the white bicycle stencil with an arrow, lying along the lane
        vec2 bq = vec2(al - 6.35, mod(p.y + 7.0, 48.0) - 24.0);
        if (bikeL > 0.5 && abs(bq.y) < 1.8) {
          float bfw = length(fwidth(p)) + 1e-4;
          vec2 rh = vec2(-0.12, -0.55), fh = vec2(-0.12, 0.45), cr = vec2(-0.08, -0.08), st = vec2(0.30, -0.22), hd = vec2(0.32, 0.32);
          float bd = min(abs(length(bq - rh) - 0.25), abs(length(bq - fh) - 0.25));
          vec2 sg[7] = vec2[7](rh, cr, st, rh, st, hd, cr);
          vec2 sg2[7] = vec2[7](cr, st, rh, rh, hd, fh, hd);
          for (int i = 0; i < 7; i++) { vec2 a = sg[i], b = sg2[i] - a; float t = clamp(dot(bq - a, b) / max(dot(b, b), 1e-4), 0.0, 1.0); bd = min(bd, length(bq - a - b * t)); }
          bd = min(bd, length(bq - vec2(0.42, -0.24)) - 0.03);          // saddle
          vec2 aq = vec2(abs(bq.x), bq.y - 1.15);                         // arrow ahead of it
          float ar = max(abs(aq.y + aq.x * 1.1) - 0.05, aq.x - 0.3);
          float sym = max(1.0 - smoothstep(0.035, 0.035 + bfw, bd), 1.0 - smoothstep(0.0, bfw, ar));
          paint = max(paint, sym * 0.9 * (1.0 - 0.5 * smoothstep(0.6, 0.85, vnoise(bq * 9.0 + p.y))));
        }
      }
      // parking bay ticks along the cross streets
      if (!onAve && other > 16.0) paint = max(paint, aaStripe(mod(lon, 6.9) - 3.45, 0.05) * smoothstep(4.5, 4.6, al) * (1.0 - smoothstep(7.2, 7.3, al)));
      paint *= wear * smoothstep(900.0, 250.0, camD);
      // thermoplastic lines do not wear evenly: up close they flake away in chips and ragged-edged gaps, and the
      // traffic leaves them a dirty cream rather than freshly painted white
      {
        float pfw = length(fwidth(p));
        float fl = vnoise(p * 5.0 + 13.0) * 0.55 + vnoise(p * 19.0 + 5.0) * 0.30 + vnoise(p * 61.0 + 2.0) * 0.15;
        float flake = smoothstep(0.26 + 0.18 * (1.0 - wear), 0.42 + 0.18 * (1.0 - wear), fl);
        paint *= mix(1.0, flake, 0.85 * (1.0 - smoothstep(0.02, 0.08, pfw)));
        pc *= mix(0.74, 0.96, vnoise(p * vec2(0.6, 0.25) + 70.0));
      }
      paint *= mix(1.0, smoothstep(0.80, 0.42, agg), 0.25 + 0.5 * (1.0 - wear));      // paint wears off the tops of the stones first
      col = mix(col, pc * (0.8 + 0.2 * n2), paint * 0.92);
      // storm drains at the kerb
      float drain = (1.0 - smoothstep(0.0, 0.03, max(abs(al - 7.72) - 0.2, abs(mod(lon, 40.0) - 31.0) - 0.45))) * step(12.6, other);
      col = mix(col, vec3(0.012), drain * (0.6 + 0.4 * step(0.5, fract(lon * 9.0))));
      rough = mix(rough, 0.6, paint);
      // manhole covers
      vec2 mc = floor(p / 37.0); vec2 mp = (hash22(mc) * 0.6 + 0.2) * 37.0 + mc * 37.0;
      float mh = smoothstep(0.48, 0.42, length(p - mp));
      col = mix(col, vec3(0.05, 0.045, 0.04), mh * 0.8); rough = mix(rough, 0.45, mh);
      // puddles gather toward the gutters
      // (and in the wheel ruts; the crown of the road sheds water, so standing water never spans the carriageway, and
      // its edges are ragged rather than one smooth outline: a whole-road mirror read as a white sheet at a low angle)
      // (the crown sheds water: the middle of the carriageway holds the fewest; and paint stands proud of the film,
      // so the crossings and lines still read through a wet road)
      pud = smoothstep(0.65, 0.73, fbm(p * 0.09 + 12.0) + 0.17 * smoothstep(4.5, 7.8, al) + 0.10 * track + 0.07 * (vnoise(p * 0.9 + 4.0) - 0.5) - 0.07 * smoothstep(3.0, 0.5, al)) * (1.0 - paint * 0.85);
      wetAmt = 1.0;
    } else {
      // ---------- sidewalk ----------
      float curb = smoothstep(8.0, 8.06, dRoad) * (1.0 - smoothstep(8.28, 8.34, dRoad));
      float joint = gridJoint(p, 1.6, 0.022);
      float slabTone = hash21(floor(p / 1.6)) * 0.085;
      float conc = concT;
      float v = (0.29 + 0.06 * n1 + slabTone + 0.03 * n3) * (0.66 + 0.68 * conc);
      col = vec3(v, v * 0.985, v * 0.95);
      col *= 1.0 - 0.60 * joint * smoothstep(160.0, 30.0, camD);
      // trowelled edge beside each joint, and the odd replaced slab
      col *= 1.0 + 0.07 * gridJoint(p, 1.6, 0.12) * (1.0 - joint);
      col *= 1.0 + 0.16 * step(0.93, hash21(floor(p / 1.6) + 5.0));
      slope = vec2(dgx.g, dgz.g) * 0.9;
      // up close every slab is its own pour: exposed aggregate grain, a faint broom texture, a settle tilt that catches
      // the sky differently from its neighbour, dirt silted along the joints and the odd chipped corner
      {
        vec2 sc = floor(p / 1.6), sf = fract(p / 1.6);
        float sfw = length(fwidth(p));
        float nearS = smoothstep(40.0, 6.0, camD);
        float gK = 1.0 - smoothstep(0.006, 0.03, sfw);
        float grain = vnoise(p * 47.0) * 0.6 + vnoise(p * 113.0) * 0.4;
        col *= mix(1.0, 0.82 + 0.36 * grain, gK);
        float spk = smoothstep(0.80, 0.9, vnoise(p * 71.0 + 3.0)) * gK;          // pale quartz flecks
        col = mix(col, col * 1.35, spk * 0.5);
        float broomO = step(0.5, hash21(sc + 2.0));
        float broom = vnoise(vec2(mix(p.x, p.y, broomO) * 60.0, mix(p.y, p.x, broomO) * 2.0 + sc.x * 3.0));
        col *= mix(1.0, 0.94 + 0.10 * broom, gK * 0.8);
        // silt and moss-dark dirt in the joints, spreading a hand's width onto the slab
        vec2 ed = min(sf, 1.0 - sf) * 1.6;
        float jd = min(ed.x, ed.y);
        float silt = (1.0 - smoothstep(0.0, 0.09 + 0.06 * vnoise(p * 3.1), jd)) * (0.5 + 0.5 * vnoise(p * 1.7 + 9.0));
        col *= 1.0 - 0.22 * silt * nearS;
        // Seattle concrete is never clean: the joints grow a line of moss, thickest on the shaded side by the lawns and
        // away from the walking line, and the slabs carry the grey-brown bloom of years of rain run off the planting strip
        float side = smoothstep(9.2, 10.9, dRoad);
        float mossJ = (1.0 - smoothstep(0.0, 0.035 + 0.05 * vnoise(p * 5.3 + 1.0), jd)) * smoothstep(0.30, 0.65, vnoise(p * 0.9 + 4.0) * 0.7 + side * 0.45);
        col = mix(col, col * vec3(0.55, 0.68, 0.40), mossJ * smoothstep(50.0, 8.0, camD) * 0.85);
        float bloom = smoothstep(0.35, 0.75, fbm(p * vec2(0.55, 0.22) + 21.0) + 0.25 * side);
        col *= mix(vec3(1.0), vec3(0.80, 0.80, 0.77), bloom);
        col *= 0.88;
        // a settled slab now and then is cracked across: a wandering hairline from edge to edge
        float hasCrk = step(0.82, hash21(sc + 61.0));
        float cAx = step(0.5, hash21(sc + 71.0));
        float cu = mix(sf.x, sf.y, cAx), cv = mix(sf.y, sf.x, cAx);
        float cLine = 0.25 + 0.5 * hash21(sc + 83.0) + 0.12 * (vnoise(vec2(cu * 6.0, sc.x + sc.y * 3.0)) - 0.5) + 0.25 * (cu - 0.5) * (hash21(sc + 91.0) - 0.5);
        float cw = 0.004 + 0.003 * vnoise(vec2(cu * 9.0, 3.0));
        float crack = hasCrk * (1.0 - smoothstep(cw, cw + sfw * 0.7, abs(cv - cLine) * 1.6)) * smoothstep(0.004, 0.0, sfw * 0.08);
        col *= 1.0 - 0.55 * crack * nearS;
        // chipped corners where four slabs meet
        vec2 cd = min(sf, 1.0 - sf) * 1.6;
        float chip = (1.0 - smoothstep(0.035, 0.05, length(cd) - 0.04 * hash21(sc + floor(sf + 0.5) * 3.7 + 11.0))) * step(0.55, hash21(sc + floor(sf + 0.5) + 17.0));
        col *= 1.0 - 0.35 * chip * nearS;
        rough = mix(rough, 0.92, chip);
        // settlement: each slab tipped a little, so the sheen breaks slab by slab
        nOff += vec3(hash21(sc + 23.1) - 0.5, 0.0, hash21(sc + 41.3) - 0.5) * 0.035 * (1.0 - curb) * smoothstep(60.0, 10.0, camD);
      }
      col = mix(col, vec3(0.36, 0.355, 0.34), curb);
      col *= mix(0.45, 1.0, smoothstep(7.95, 8.12, dRoad));            // gutter grime
      col *= mix(1.0, 0.72, smoothstep(10.6, 11.5, dRoad));            // contact shadow at facades
      // gum and stains
      // flattened gum: small dark discs scattered thickest along the walking line, not big smooth stains; and a soft,
      // broken grime mottle where feet and weather have worked on the concrete
      {
        vec2 gc = floor(p * 2.2), gq = fract(p * 2.2);
        vec2 go = hash22(gc + 40.0) * 0.6 + 0.2;
        // thickest along the walking line down the middle of the walk and in clusters (bus stops, doorways, benches)
        float gDens = mix(0.03, 0.12, smoothstep(-200.0, 300.0, p.y)) + mix(0.15, 0.55, smoothstep(-200.0, 300.0, p.y)) * exp(-pow((dRoad - 9.6) / 0.9, 2.0)) * (0.35 + 0.9 * smoothstep(0.4, 0.75, vnoise(p * 0.12 + 7.0)));
        float gr = (0.025 + 0.045 * hash21(gc + 3.0)) * step(1.0 - gDens, hash21(gc + 9.0));
        float gfw = fwidth(p.x) * 2.2 + 1e-4;
        float gum = 1.0 - smoothstep(gr - gfw, gr + gfw, length(gq - go));
        gum *= smoothstep(70.0, 15.0, camD);
        col = mix(col, col * vec3(0.52, 0.51, 0.50), gum);
        rough = mix(rough, 0.5, gum);
        float grime = fbm(p * 0.45 + 40.0) + (vnoise(p * 6.0) - 0.5) * 0.18;
        col *= 1.0 - 0.10 * smoothstep(0.45, 0.75, grime);
      }
      // kerb-ramp tactile paving at every crossing
      float pad = min(aaStripe(ax - 8.75, 0.5), aaStripe(szd - 9.9, 1.0)) + min(aaStripe(szd - 8.75, 0.5), aaStripe(ax - 9.9, 1.0));
      vec2 dq = fract(p / 0.16) - 0.5;
      col = mix(col, vec3(0.62, 0.44, 0.04) * (0.75 + 0.5 * smoothstep(0.38, 0.2, length(dq))), clamp(pad, 0.0, 1.0) * smoothstep(300.0, 120.0, camD));
      // cast-iron tree grates
      float gz = max(abs(ax - 9.9), abs(mod(p.y + 20.0, 40.0) - 20.0)), gx = max(abs(szd - 9.9), abs(mod(p.x + 25.0, 50.0) - 25.0));
      float grate = (1.0 - smoothstep(0.72, 0.76, min(gz, gx))) * step(16.0, max(ax, szd));
      col = mix(col, vec3(0.035, 0.03, 0.028) * (0.6 + 0.8 * step(0.5, fract(length(fract(p / 1.0) - 0.5) * 9.0))), grate);
      rough = mix(0.82, 0.55, grate); bump = (n3 - 0.5) * 0.25;
      // anti-aliased kerb line: fade into the gutter over a pixel instead of a hard shader edge
      float kpx = fwidth(dRoad) + 1e-5, kw = clamp((dRoad - 8.0) / kpx, 0.0, 1.0);
      float gv = 0.040 * (0.5 + aggT) * 0.45;
      col = mix(vec3(gv), col, kw); rough = mix(0.86, rough, kw);
      // damp concrete dries unevenly: ragged, mottled edges and a lighter hand, not smooth rounded stains
      pud = smoothstep(0.68, 0.80, fbm(p * 0.13 + 3.0) + (vnoise(p * 3.7) - 0.5) * 0.10 + (vnoise(p * 11.0) - 0.5) * 0.05) * 0.5 * (1.0 - grate);
      // in a downpour the slabs soak dark and take a sheen that mirrors the shopfronts (it was only damp before)
      wetAmt = 0.92; soak = 1.0;
    }
  } else if (grid && park) {
    // ---------- Seattle Center ----------
    vec2 np = p - vec2(350.0, -70.0);
    float r = length(np);
    // the plaza ends at a granite kerb, a hard edge (a metre and a half of soft blend read as grey smeared into the
    // lawn); the blades start just outside it (grass.js gPaved, r < 47.5)
    float rw = fwidth(r) + 1e-4;
    float plaza = 1.0 - smoothstep(47.5 - rw, 47.5 + rw, r);
    float kerb = plaza * smoothstep(46.95 - rw, 46.95 + rw, r);
    float ring = aaStripe(r - 96.0, 3.4);
    float pathA = aaStripe(np.x, 4.5) + aaStripe(np.y, 4.5) + aaStripe(abs(np.x) - abs(np.y), 4.2) * step(r, 400.0);
    float fountain = 1.0 - smoothstep(17.0, 18.0, length(p - vec2(285.0, 30.0)));
    float paved = clamp(max(max(plaza, ring), max(clamp(pathA, 0.0, 1.0), fountain)), 0.0, 1.0);
    // lawn with mowing stripes
    float mow = 0.5 + 0.5 * sin(dot(p, vec2(0.7, 0.71)) * 1.1);
    float gd = grassT, cd = concT;
    vec3 grass = turf(p, vec3(0.045, 0.105, 0.022), vec3(0.075, 0.15, 0.035), mow * 0.25 + n1 * 0.6, n3, gd, camD);
    // a big public lawn is never one even green: tens-of-metres patches of lusher blue-green and thinner yellow-green
    // (soil, shade, irrigation), sun-scorched dry patches by late summer, and the whole a touch less saturated than paint
    {
      float dry = smoothstep(0.58, 0.74, fbm(p * 0.055 + 21.0) + (vnoise(p * 0.7) - 0.5) * 0.06);
      grass = mix(grass, vec3(0.115, 0.105, 0.055) * (0.8 + 0.4 * n3), dry * 0.6);
    }
    // the groundskeepers' mowing stripes: the mower lays the blades over one way down a pass and the other way back,
    // so the lawn shows broad bands, pale where the blades lean away from the eye (their sheen) and dark where they
    // lean toward it (their shaded undersides). It flips as you walk round, and it fades out across the lawn's far
    // reaches where the bands squeeze under a pixel
    {
      vec2 mdir = normalize(vec2(0.7, 0.71)), mperp = vec2(-mdir.y, mdir.x);
      float u = dot(p - vec2(350.0, -70.0), mperp) / 2.6, uf = fwidth(u) + 1e-4;
      u += (vnoise(p * vec2(0.09, 0.11) + 31.0) - 0.5) * 0.18;          // a mower never runs a ruled line
      float sgn = smoothstep(-0.06 - uf, 0.06 + uf, abs(fract(u) - 0.5) - 0.25) * 2.0 - 1.0;
      vec2 vdm = normalize(p - cameraPosition.xz + 1e-3);
      float lean = dot(vdm, mdir) * sgn * (1.0 - smoothstep(0.25, 0.9, uf));
      grass *= 1.0 + 0.2 * lean * smoothstep(3.0, 0.8, length(fwidth(p)));
    }
    float ang = atan(np.y, np.x);
    // the footpath nearest this point, as (distance from its centre line, distance along it, half width)
    float ax = abs(np.x), ay = abs(np.y);
    vec3 pq = vec3(ax, np.y, 4.5);
    if (ay * pq.z < pq.x * 4.5) pq = vec3(ay, np.x, 4.5);
    float dgn = abs(ax - ay) * 0.7071;
    if (r < 400.0 && dgn * pq.z < pq.x * 2.97) pq = vec3(dgn, (ax + ay) * 0.7071, 2.97);
    if (abs(r - 96.0) * pq.z < pq.x * 3.4) pq = vec3(abs(r - 96.0), ang * 96.0, 3.4);
    float pxw = length(fwidth(p)) + 1e-5;
    // the lawn either side is trodden to bare soil along the path edge, raggedly
    float edgeD = pq.x - pq.z;
    float worn = (1.0 - smoothstep(0.0, 0.35 + 0.6 * vnoise(p * 1.1 + 4.0), edgeD)) * step(0.0, edgeD) * (1.0 - plaza);
    grass = mix(grass, vec3(0.095, 0.075, 0.05) * (0.75 + 0.5 * n3), worn * 0.7 * smoothstep(0.3, 0.7, vnoise(p * 3.0 + 9.0) + 0.35));
    float tile = step(0.5, fract(r / 3.0)) * 0.5 + step(0.5, fract(ang * 9.549)) * 0.5;
    vec3 pav = mix(vec3(0.30, 0.285, 0.26), vec3(0.22, 0.21, 0.20), plaza * tile) * (0.9 + 0.2 * n2) * (0.66 + 0.68 * cd);
    // the Needle's plaza: granite setts laid in concentric courses, each course broken into stones staggered against
    // the next, every few courses a darker band; mortar joints, a tone per stone and a hair of tilt, grain up close
    if (plaza > 0.0) {
      float cw = 0.6, ci = floor(r / cw), arc = ang * r;
      float sl = 0.95 + 0.3 * hash11(ci + 3.0), sa = arc / sl + hash11(ci + 11.0);
      vec2 sid = vec2(ci, floor(sa));
      float fwJ = pxw;
      float dR = abs(fract(r / cw + 0.5) - 0.5) * cw, dA = abs(fract(sa + 0.5) - 0.5) * sl;
      float pj = max(lineAA(dR, 0.009, fwJ), lineAA(dA, 0.009, fwJ)) * smoothstep(140.0, 25.0, camD);
      float resolved = 1.0 - smoothstep(0.08, 0.35, pxw);                   // stones bigger than a few pixels
      // the darker courses, filtered by how many pixels a course spans: stepped per course they were one or two pixel
      // rows across the plaza at a walker's eye height, and drew as jagged stair-steps; past that they blend to their mean
      float cu = r / cw, fu = fwidth(cu) + 1e-4;
      float bd0 = 1.0 - smoothstep(0.5 - fu, 0.5 + fu, abs(mod(cu - 0.5 + 3.5, 7.0) - 3.5));
      float bd3 = 1.0 - smoothstep(0.5 - fu, 0.5 + fu, abs(mod(cu - 3.5 + 3.5, 7.0) - 3.5));
      float bandC = mix(bd0 + bd3 * 0.5, 1.5 / 7.0, smoothstep(0.35, 0.9, fu));
      vec3 gr = mix(vec3(0.325, 0.315, 0.295), vec3(0.205, 0.20, 0.195), clamp(bandC, 0.0, 1.0));
      float stoneT = mix(1.0, 0.84 + 0.32 * hash21(sid + 5.3), resolved);
      float grain = (smoothstep(0.62, 0.8, vnoise(p * 47.0)) * 0.20 - smoothstep(0.66, 0.84, vnoise(p * 29.0 + 3.0)) * 0.16) * smoothstep(22.0, 4.0, camD);
      vec3 sett = gr * stoneT * (1.0 + grain) * (0.9 + 0.2 * n2) * (0.72 + 0.56 * cd) * (1.0 - 0.5 * pj);
      // people wear a path to the doors: the stones there are polished paler, and grime collects toward the rim
      sett *= 1.0 + 0.10 * smoothstep(30.0, 8.0, r) - 0.12 * smoothstep(36.0, 46.0, r) * (0.5 + 0.5 * vnoise(p * 0.6));
      nOff += vec3(hash21(sid + 19.1) - 0.5, 0.0, hash21(sid + 31.7) - 0.5) * 0.04 * (1.0 - pj) * resolved * plaza;
      pav = mix(pav, sett, plaza);
      // the kerb: long pale dressed stones, a joint every metre and a half, the top's arris catching the light
      float ka = ang * 47.2, kj = lineAA(abs(fract(ka / 1.5 + 0.5) - 0.5) * 1.5, 0.006, pxw);
      vec3 kc = vec3(0.40, 0.39, 0.37) * (0.9 + 0.2 * hash11(floor(ka / 1.5) + 7.0)) * (0.92 + 0.16 * n3) * (1.0 - 0.45 * kj);
      kc *= 1.0 + 0.15 * (1.0 - smoothstep(0.0, 0.06 + rw, abs(r - 47.0)));
      pav = mix(pav, kc, kerb);
    }
    pav = mix(pav, vec3(0.16, 0.18, 0.2), fountain * 0.7);
    // footpaths: poured concrete in 2 m slabs with saw-cut joints, a smoother border band along each edge, every
    // slab its own shade, exposed aggregate up close, gum spots and drip stains
    {
      float pathW = clamp(max(clamp(pathA, 0.0, 1.0), ring), 0.0, 1.0) * (1.0 - plaza) * (1.0 - fountain);
      float jd = abs(fract(pq.y / 2.0 + 0.5) - 0.5) * 2.0;
      float bandIn = pq.z - 0.55;
      float joints = max(max(lineAA(jd, 0.012, pxw) * step(pq.x, bandIn), lineAA(abs(pq.x - bandIn), 0.012, pxw)), lineAA(pq.x, 0.012, pxw) * step(4.0, pq.z));
      float band = smoothstep(bandIn - pxw, bandIn + pxw, pq.x);
      float slabT = 0.9 + 0.2 * hash21(vec2(floor(pq.y / 2.0), floor(pq.x / max(pq.z * 0.5, 0.1)) + pq.z * 7.0));
      float near = smoothstep(26.0, 5.0, camD);
      float agg = (smoothstep(0.66, 0.8, vnoise(p * 41.0)) * 0.22 - smoothstep(0.7, 0.85, vnoise(p * 33.0 + 7.0)) * 0.18) * near;
      float gum = smoothstep(0.9, 0.93, vnoise(p * 12.0 + 3.0)) * 0.7 * smoothstep(0.5, 0.7, vnoise(p * 1.7)) * near;
      float stain = smoothstep(0.45, 0.75, fbm(p * 0.25 + 17.0));
      vec3 pc = pav * mix(slabT, 0.86, band) * (1.0 + agg) * (1.0 - 0.45 * joints) * (1.0 - 0.18 * stain) * (1.0 - 0.5 * gum);
      pav = mix(pav, pc, pathW);
    }
    float tr = length(p - vec2(285.0, 30.0));
    float rings = aaStripe(tr - 15.0, 0.9) + aaStripe(tr - 9.5, 0.8) + (1.0 - smoothstep(3.6, 3.8, tr));
    pav = mix(pav, mix(vec3(0.75, 0.16, 0.03), vec3(0.8, 0.78, 0.72), aaStripe(tr - 9.5, 0.8)), clamp(rings, 0.0, 1.0) * 0.9);
    // the lawn's own edge against the kerb: a finger's width of soil and shade where the turf is trimmed back
    grass *= 1.0 - 0.45 * (1.0 - smoothstep(47.5, 47.75 + rw, r)) * (1.0 - plaza);
    col = mix(grass, pav, paved);
    rough = mix(0.95, 0.72, paved); bump = mix((n3 - 0.5) * 1.2, (n3 - 0.5) * 0.2, paved);
    slope = mix(vec2(dgx.b, dgz.b) * 2.2, vec2(dgx.g, dgz.g) * 0.9, paved);
    wetAmt = paved * 0.8; pud = paved * smoothstep(0.6, 0.74, fbm(p * 0.1 + 9.0));
  } else if (grid) {
    // ---------- block interior ----------
    float resid = smoothstep(-330.0, -400.0, p.y);       // Queen Anne yards
    float joint = gridJoint(p, 2.4, 0.018);
    float gd = grassT, cd = concT;
    vec3 pav = vec3(0.20, 0.195, 0.19) * (0.85 + 0.3 * n1) * (1.0 - 0.3 * joint * smoothstep(150.0, 30.0, camD)) * (0.66 + 0.68 * cd);
    // downtown forecourts and plazas: not one grey sheet but poured slabs, each its own shade, with finer saw-cut
    // joints between the 2.4 m bands, the aggregate showing where feet have worn it, broad soft stains, flattened gum
    if (resid < 0.99) {
      float nearP = smoothstep(90.0, 10.0, camD);
      vec2 sc = floor(p / 1.2);
      pav *= mix(1.0, 0.86 + 0.28 * hash21(sc + 7.0), nearP);
      pav *= 1.0 - 0.22 * gridJoint(p, 1.2, 0.010) * nearP;
      float aggP = (smoothstep(0.70, 0.8, vnoise(p * 55.0)) * 0.10 - smoothstep(0.72, 0.85, vnoise(p * 47.0 + 7.0)) * 0.07) * smoothstep(14.0, 3.0, camD);
      pav *= 1.0 + aggP;
      pav *= 1.0 - 0.20 * smoothstep(0.5, 0.82, fbm(p * 0.18 + 13.0)) - 0.08 * smoothstep(0.55, 0.8, vnoise(p * 1.3 + 5.0));
      vec2 gq = fract(p * 1.8) - 0.5, gc = floor(p * 1.8);
      float gumP = (1.0 - smoothstep(0.035, 0.05, length(gq - (hash22(gc + 9.0) - 0.5) * 0.6))) * step(0.86, hash21(gc + 21.0)) * smoothstep(40.0, 8.0, camD);
      pav = mix(pav, pav * 0.5, gumP);
      // the middle of a downtown block is not an empty plaza: a Seattle block is split by an alley running with the
      // avenues, and the land either side of it behind the buildings is mostly surface parking, striped and oil-stained
      {
        float midK = smoothstep(26.0, 30.0, ax) * smoothstep(20.0, 24.0, szd) * (1.0 - resid);
        float alleyK = smoothstep(26.0, 30.0, ax) * step(11.5, szd) * (1.0 - resid);     // the alley runs out to both streets
        if (alleyK > 0.0) {
          vec2 blk = vec2(floor(p.x / 100.0), floor((p.y - ST_Z0) / 120.0));
          float pxw = length(fwidth(p)) + 1e-4;
          float lineK = 1.0 - smoothstep(0.08, 0.35, pxw);
          vec3 asph = vec3(0.075, 0.074, 0.072) * (0.70 + 0.6 * aggT) * (0.85 + 0.3 * vnoise(p * 0.06 + 31.0));
          float zl = mod(p.y - ST_Z0, 120.0);            // 0..120 across the block, streets at either end
          // alley: 5 m of worn asphalt, a concrete gutter down the middle, patched and stained
          float alley = 1.0 - smoothstep(2.5 - pxw * 0.5, 2.5 + pxw * 0.5, 50.0 - ax);
          vec3 al = asph * (0.9 + 0.25 * smoothstep(0.55, 0.8, vnoise(p * vec2(0.3, 0.05) + 3.0)));
          al = mix(al, vec3(0.16, 0.155, 0.15) * (0.8 + 0.3 * n1), (1.0 - smoothstep(0.30, 0.30 + pxw, 50.0 - ax)) * lineK);
          al *= 1.0 - 0.35 * smoothstep(0.62, 0.8, vnoise(p * 0.5 + 9.0));              // oil and grime
          // lots: rows of 2.7 m stalls nose-in to a drive aisle, about nine blocks in ten; the rest keep their paving
          float isLot = step(0.1, hash21(blk + 3.0));
          float side = 50.0 - ax;                          // metres from the alley centre
          float stallD = abs(side - 2.5 - 8.0);            // drive aisle centre 8 m out from the alley edge
          float inStall = step(3.0, stallD) * step(stallD, 8.0);
          // box-filtered lines: a painted line thinner than a pixel still shows, as a fainter line, from the air
          #define COVL(d, hw) (max(0.0, min((d) + pxw * 0.5, hw) - max((d) - pxw * 0.5, -(hw))) / pxw)
          float tick = mix(COVL(abs(fract(zl / 2.7) - 0.5) * 2.7, 0.06), 0.044, smoothstep(0.9, 1.8, pxw));
          float stall = inStall * clamp(tick + COVL(abs(stallD - 8.0), 0.06), 0.0, 1.0) * step(8.0, zl) * step(zl, 112.0);
          vec3 lot = asph * (1.0 - 0.3 * smoothstep(0.6, 0.85, vnoise(p * 0.7 + 1.0)) * inStall);   // drips where cars stand
          // a darker oil patch in the middle of each stall
          float oilS = inStall * smoothstep(1.4, 0.4, length(vec2((fract(zl / 2.7) - 0.5) * 2.7, stallD - 5.0) * vec2(1.0, 0.7))) * step(0.3, hash21(floor(vec2(zl / 2.7, side)) + blk));
          lot *= 1.0 - 0.35 * oilS * lineK;
          lot = mix(lot, vec3(0.62, 0.61, 0.58) * (0.75 + 0.25 * aggT), stall * 0.9 * (0.55 + 0.45 * smoothstep(0.3, 0.6, vnoise(p * 2.0 + 5.0))));
          vec3 mid = mix(pav, lot, isLot);
          pav = mix(pav, mid, midK);
          pav = mix(pav, al, alley * alleyK);
        }
      }
    }
    vec3 grass = turf(p, vec3(0.04, 0.095, 0.02), vec3(0.07, 0.13, 0.03), n1, n3, gd, camD);
    // every Queen Anne lot keeps its own lawn (the lots as buildings.js lays them out: two across a block, six along
    // it): some watered lush and blue-green, some let go straw-brown by August, most in between; the kept ones show
    // their owner's mowing stripes up close, run along or across the lot
    if (resid > 0.01) {
      float zl2 = mod(p.y - ST_Z0, 120.0);
      vec2 lid = vec2(floor(p.x / 50.0), floor((p.y - ST_Z0) / 120.0) * 8.0 + floor((zl2 - 11.5) / 16.1667));
      float lt = hash21(lid + 23.0), lh = hash21(lid + 7.0);
      vec3 tint = lt < 0.24 ? mix(vec3(1.30, 1.08, 0.66), vec3(1.55, 1.18, 0.58), lh) : lt > 0.82 ? vec3(0.78, 1.08, 0.96) : vec3(0.92 + 0.16 * lh, 0.95 + 0.1 * lh, 0.92 + 0.06 * lh);
      grass *= mix(vec3(1.0), tint, resid * 0.85);
      // the let-go lots are summer straw, not just a warmer green: blend toward it, patchily
      float dryL = step(lt, 0.24) * (0.55 + 0.4 * lh) * smoothstep(0.25, 0.6, vnoise(p * 0.35 + lid * 3.1) + 0.3);
      grass = mix(grass, vec3(0.19, 0.155, 0.075) * (0.8 + 0.4 * n3), dryL * resid);
      float kept = step(0.24, lt) * step(hash21(lid + 13.0), 0.6);
      float alongZ = step(0.5, hash21(lid + 5.0));
      float u = mix(p.x, p.y, alongZ) / 0.95, uf = fwidth(u) + 1e-4;
      float sg = smoothstep(-0.05 - uf, 0.05 + uf, abs(fract(u) - 0.5) - 0.25) * 2.0 - 1.0;
      vec2 vdm = normalize(p - cameraPosition.xz + 1e-3);
      float lean = dot(vdm, alongZ > 0.5 ? vec2(0.0, 1.0) : vec2(1.0, 0.0)) * sg * (1.0 - smoothstep(0.25, 0.9, uf));
      grass *= 1.0 + 0.16 * lean * kept * resid;
    }
    slope = mix(vec2(dgx.g, dgz.g) * 0.9, vec2(dgx.b, dgz.b) * 2.2, resid);
    float kerryLawn = step(111.5, p.x) * step(p.x, 188.5) * step(-708.5, p.y) * step(p.y, -611.5);   // Kerry Park's block is all lawn
    // (on the slope's foot, where the grid's paved forecourts give way to the yards, the change wanders; inside
    // Queen Anne itself every lot is lawn: the noise used to leave great irregular slabs of concrete in back gardens)
    col = mix(pav, grass, max(resid * mix(smoothstep(0.25, 0.4, fbm(p * 0.05 + 2.0)), 1.0, smoothstep(0.5, 0.95, resid)), kerryLawn));
    col *= 0.8;
    rough = 0.85; wetAmt = 0.6 * (1.0 - resid);
    // Seattle rockery: where Queen Anne's banks drop steeply to the sidewalk, a dry-stacked wall of rounded basalt boulders
    // holds the yard up, mossy in the joints, with ivy and grass spilling over its ragged top
    vec3 gNb = normalize(vWNrm);
    bool faceX = abs(gNb.x) > abs(gNb.z);                 // a wall facing east or west runs along z
    float alongA = faceX ? p.y : p.x;
    float rn = vnoise(vec2(alongA * 0.5, vWPos.y * 0.8));
    // the wall stops at a line, not over a band: blending stone into lawn across the whole change of slope smeared the
    // top courses into a grey-green blur. Cut it at one slope, a pixel wide (the spill fringe below dresses the edge)
    float rkV = gNb.y + 0.06 * rn, rkW = fwidth(rkV) + 0.002;
    float rk = resid * (1.0 - smoothstep(0.838 - rkW, 0.838 + rkW, rkV)) * (1.0 - kerryLawn * smoothstep(15.0, 16.0, dRoad));   // Kerry's own banks are lawn
    if (rk > 0.0) {
      vec2 rq = vec2(alongA, vWPos.y * 1.2) / 0.78;
      // the cells are found in a gently warped copy of the wall, so the joints wander and bow round each boulder
      // instead of running as the straight sides of polygons (which read as cartoon crazy paving)
      vec2 rqw = rq + (vec2(vnoise(rq * 1.7 + 3.0), vnoise(rq * 1.7 + 11.0)) - 0.5) * 0.34 + (vec2(vnoise(rq * 4.3 + 7.0), vnoise(rq * 4.3 + 19.0)) - 0.5) * 0.07;
      vec2 ri = floor(rqw), rf = fract(rqw);
      // additively weighted cells: a big boulder claims more of the wall than its neighbours and the joints between
      // them curve, so the wall reads as stacked rounded stones of mixed size, not as crazy paving
      float F1 = 9.0, F2 = 9.0, rw = 0.0, rD = 9.0; vec2 rid = vec2(0.0), rd1 = vec2(0.0);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 o = vec2(float(i), float(j));
        vec2 c = o + 0.05 + 0.9 * hash22(ri + o) - rf;
        float w = 0.58 * pow(hash21(ri + o + 5.0), 1.35);     // mostly middling stones, a few big ones, some chinking
        float dr = length(c * vec2(1.0, 1.25)), d = dr - w;
        if (d < F1) { F2 = F1; F1 = d; rid = ri + o; rd1 = c; rw = w; rD = dr; } else if (d < F2) F2 = d;
      }
      float rpx = length(fwidth(rq));
      float rAA = 1.0 - smoothstep(0.25, 0.6, rpx);
      float edge = F2 - F1;
      // the joints open and close along their length, and where three round boulders fail to meet there is a deep
      // black pocket between them
      float gw = 0.02 + 0.08 * pow(vnoise(rq * 1.3 + 5.0), 2.0);      // most boulders sit tight; a few joints gape
      float pocket = smoothstep(0.60 + rw, 0.66 + rw + rpx, rD);
      float gap = max(1.0 - smoothstep(gw, gw + 0.025 + rpx, edge), pocket) * rAA;
      float rh = hash21(rid + 17.0), rh2 = hash21(rid + 41.0);
      // dark basalt, each boulder its own shade: blue-grey, brown-grey, a few weathered pale ones
      vec3 stone = mix(mix(vec3(0.120, 0.125, 0.132), vec3(0.165, 0.150, 0.128), rh), vec3(0.23, 0.225, 0.21), step(0.86, rh2) * 0.7);
      stone *= 0.72 + 0.4 * hash21(rid + 3.0);
      // quarried basalt weathers unevenly: some boulders rust-brown with iron staining, some cold blue-grey, a few
      // split faces still fresh and dark
      float rh3 = hash21(rid + 53.0);
      stone *= rh3 < 0.22 ? vec3(1.10, 0.98, 0.87) : rh3 < 0.42 ? vec3(0.90, 0.96, 1.06) : rh3 > 0.92 ? vec3(0.62) : vec3(1.0);
      // a hand of soil splash and silt at the foot of the wall, where rain off the face hits the planting strip
      stone *= mix(0.6, 1.0, smoothstep(11.85, 12.45, dRoad + 0.15 * vnoise(rq * 2.0)));
      float pit = vnoise(rq * 9.0 + rid * 3.1) * 0.6 + vnoise(rq * 23.0) * 0.4;
      stone *= mix(1.0, 0.78 + 0.42 * pit, rAA * (1.0 - smoothstep(0.08, 0.2, rpx)));       // pitted, grainy surface
      // weathering blotches and mineral banding across each face, at the scale of a hand: a boulder is never one flat tone
      float blot = vnoise(rq * 3.1 + rid * 5.7) * 0.65 + vnoise(rq * 6.3 + rid * 2.3) * 0.35;
      float band = sin(dot(rq, normalize(hash22(rid + 91.0) - 0.5 + 1e-3)) * 9.0 + blot * 4.0) * 0.5 + 0.5;
      stone *= mix(1.0, (0.74 + 0.5 * blot) * (0.92 + 0.12 * band), rAA * (1.0 - smoothstep(0.15, 0.4, rpx)));
      float joint = 1.0 - smoothstep(0.0, 0.22, edge);
      float rmoss = smoothstep(0.62, 0.95, vnoise(rq * 1.7 + 2.0) + 0.45 * joint);
      stone = mix(stone, vec3(0.05, 0.075, 0.03) * (0.8 + 0.4 * n3), rmoss * 0.55);
      // lichen: crusty rosettes made of speckle, not smooth pale blobs
      stone = mix(stone, vec3(0.26, 0.26, 0.22), smoothstep(0.66, 0.86, vnoise(rq * 2.6 + 7.0)) * mix(0.5, step(0.55, hash21(floor(rq * 48.0))), 1.0 - smoothstep(0.012, 0.03, rpx)) * 0.3 * rAA);   // lichen: a fine crust of dots, its average where they are sub-pixel
      // rounded boulders: occluded toward the joints, and (below) a real dome normal lit by the sun
      float rsz = 0.40 + rw + 0.12 * hash21(rid + 29.0);
      stone *= mix(1.0, 0.72 + 0.28 * smoothstep(rsz * 1.15, rsz * 0.45, rD), rAA);       // rounded: the flanks turn away into shade
      // rain runs down the face from the yard above: dark streaks under the joints
      stone *= 1.0 - 0.38 * smoothstep(0.55, 0.85, vnoise(vec2(alongA * 1.7, vWPos.y * 0.10 + 3.0))) * (0.6 + 0.4 * joint);
      // deep occlusion into the joints: a boulder's flank curls away under its neighbour, so the stone darkens all the way
      // down into a void rather than meeting a band of grey grout
      // (narrow, and its own width per stone: one even dark rim round every boulder read as a cartoon outline)
      stone *= mix(1.0, 0.30 + 0.70 * smoothstep(0.0, 0.10 + 0.14 * rh2, edge), rAA);
      // each boulder's underside faces the ground and sits in the shade of the course above it; its crown catches the sky
      float under = clamp(rd1.y * 1.25 / rsz, -1.0, 1.0);
      stone *= mix(1.0, 1.0 - 0.38 * smoothstep(0.0, 0.85, under) + 0.10 * smoothstep(0.0, -0.8, under), rAA);
      // a tight joint is only a shaded crease; just the open joints and the pockets go black
      stone = mix(stone, vec3(0.010, 0.011, 0.008), gap * mix(0.55, 0.97, max(pocket, smoothstep(0.03, 0.07, gw))));
      // sword fern and moss take root in some of the pockets: a tuft of dark fronds, lit at their tips
      float fernP = step(0.55, hash21(floor(rq * 1.0) + 83.0)) * pocket * rAA;
      float frond = smoothstep(0.35, 0.75, vnoise(vec2(atan(rd1.y, rd1.x) * 4.0, rD * 3.0) + rid * 7.0));
      stone = mix(stone, mix(vec3(0.012, 0.03, 0.010), vec3(0.05, 0.10, 0.03), frond) * (0.8 + 0.4 * n3), fernP * 0.9);
      // ivy and long grass spill over the top course only
      // a ragged fringe of blades: the edge gets a fine vertical comb, not a soft blur
      float blades = (vnoise(vec2(alongA * 14.0, vWPos.y * 2.0)) - 0.5) * 0.05 * rAA;
      float spill = max(smoothstep(0.815, 0.835, gNb.y + 0.06 * (vnoise(rq * 1.3) - 0.5) + blades), smoothstep(14.0, 14.6, dRoad + 0.9 * (vnoise(rq * 1.3) - 0.5)) * step(0.6, gNb.y));
      stone = mix(stone, vec3(0.035, 0.075, 0.025) * (0.7 + 0.6 * n3), spill);
      col = mix(col, mix(vec3(0.16, 0.155, 0.14), stone, rAA), rk);
      // each boulder bulges: tilt the normal across it along the wall
      vec3 rT = faceX ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 rB = normalize(vec3(0.0, 1.0, 0.0) - gNb * gNb.y + 1e-4);
      vec2 dome = clamp(-rd1 * vec2(1.0, 1.25) / rsz, -1.0, 1.0);
      // quarried basalt is blocky, not pillowy: each boulder shows two or three broken faces set at their own angles
      // (split by a random line across the stone), with only a little rounding where the faces meet
      vec2 sdir = normalize(hash22(rid + 71.0) - 0.5 + 1e-3);
      float sideF = dot(-rd1, sdir) + 0.12 * (hash21(rid + 73.0) - 0.5);
      vec2 tiltA = (hash22(rid + 61.0) - 0.5) * 0.6, tiltB = (hash22(rid + 67.0) - 0.5) * 0.6 + sdir * 0.2;
      vec2 facet = mix(tiltA, tiltB, smoothstep(-0.03, 0.03, sideF));
      float crease = 1.0 - smoothstep(0.0, 0.05 + rpx, abs(sideF));
      stone *= mix(1.0, 0.84, crease * rAA);
      // rough relief over the faces: the gradient of a hand-scale noise, fading before it can shimmer
      vec2 rgq = rq * 4.0 + rid * 3.3;
      vec2 rough2 = vec2(vnoise(rgq + vec2(0.35, 0.0)) - vnoise(rgq - vec2(0.35, 0.0)), vnoise(rgq + vec2(0.0, 0.35)) - vnoise(rgq - vec2(0.0, 0.35)));
      vec2 fN = dome * 0.6 + facet + rough2 * 0.9 * (1.0 - smoothstep(0.1, 0.3, rpx));
      nOff = (rT * fN.x + rB * fN.y) * (1.0 - gap) * rAA * rk * (1.0 - spill);
      slope *= 1.0 - rk;
      bump = mix(bump, 0.0, rk);
      rough = mix(rough, 0.92, rk); wetAmt = max(wetAmt, 0.7 * rk);
    }
  } else {
    // ---------- open country, shore, seabed ----------
    float hgt = vWPos.y;
    // ---- the rest of the city, seen from the air: streets, lots, roofs, yards, street trees ----
    float dC = length(p - vec2(400.0, 500.0));
    float urban = smoothstep(5600.0, 2300.0, dC + 1500.0 * (fbm3(p * 0.0006 + 5.0) - 0.5)) * smoothstep(260.0, 110.0, hgt) * smoothstep(1.5, 4.5, hgt);
    // the Eastside: Bellevue and Kirkland spread up the hills beyond the lake
    float east = smoothstep(3800.0, 1500.0, length((p - vec2(7000.0, 700.0)) * vec2(1.0, 0.5)) + 1400.0 * (fbm3(p * 0.0007 + 31.0) - 0.5)) * smoothstep(300.0, 160.0, hgt) * smoothstep(1.5, 4.5, hgt);
    urban = max(urban, east * 0.9);
    vec3 forest = mix(vec3(0.016, 0.042, 0.022), vec3(0.035, 0.075, 0.028), fbm(p * 0.012)) * (0.7 + 0.6 * vnoise(p * 0.11));
    // country seen from altitude: valleys of pasture, clear-cuts, darker stands, lakes
    float macroN = fbm3(p * 0.00035 + 2.0), patchN = fbm3(p * 0.0013 + 11.0);
    forest *= 0.72 + 0.6 * macroN;
    // the forest floor, close in: needle duff and moss carpets under the stands, sword fern in clumps, the odd fallen log
    // furred with moss, all in the dapple of the crowns overhead (from further off the stand's own tone is all that
    // reads; the openings, roads, fields and hamlets painted below cover it where they are)
    float floorK = (1.0 - smoothstep(110.0, 280.0, camD)) * step(3250.0, length(p - vec2(400.0, 500.0)));
    if (floorK > 0.01) {
      float fpx = fwidth(p.x) + fwidth(p.y);
      vec3 duff = mix(vec3(0.060, 0.045, 0.030), vec3(0.040, 0.052, 0.024), smoothstep(0.35, 0.65, vnoise(p * 0.18 + 3.0)));
      duff *= 0.75 + 0.5 * vnoise(p * 1.7) * (1.0 - smoothstep(0.4, 1.2, fpx)) + 0.25 * smoothstep(0.4, 1.2, fpx);
      duff = mix(duff, vec3(0.036, 0.068, 0.018) * (0.8 + 0.4 * vnoise(p * 3.0)), smoothstep(0.55, 0.75, vnoise(p * 0.07 + 9.0)) * 0.8);
      // sword fern: clumps a metre or two across on a jittered grid, each a rosette of arching fronds, thick in the damp
      // patches and sparse on the drier ground
      // (each clump kept well inside its cell, shade and all, so no clump is ever cut off square at a cell edge)
      vec2 fq = p / 4.0, fi = floor(fq), fo = hash22(fi + 41.0);
      vec2 fd = (fract(fq) - 0.38 - 0.24 * fo) * 4.0;
      float frr = length(fd), fRad = 0.8 + 0.5 * hash21(fi + 43.0);
      // a rosette of a dozen or so narrow fronds, each its own length, arching out from the crown
      float nF = floor(7.0 + 6.0 * hash21(fi + 51.0)), fa = atan(fd.y, fd.x) + hash21(fi + 47.0) * 6.28;
      float fidx = floor(fa / 6.28318 * nF + 0.5);
      float flen = 0.6 + 0.4 * hash21(fi + fidx * 3.7 + 53.0);
      float lobe = pow(abs(cos(fa * nF * 0.5)), 1.4);
      float fronds = mix(0.25 + 0.75 * lobe * flen, 0.7, smoothstep(0.06, 0.25, fpx));
      float fern = (1.0 - smoothstep(0.0, 0.12 + fpx, frr / fRad - fronds)) * step(hash21(fi + 45.0), 0.2 + 0.55 * smoothstep(0.3, 0.65, vnoise(p * 0.05 + 21.0)));
      fern *= smoothstep(0.0, 0.15, frr);
      vec3 fernC = mix(vec3(0.026, 0.058, 0.018), vec3(0.058, 0.105, 0.030), smoothstep(0.1, 1.0, frr / fRad)) * (0.8 + 0.4 * hash21(fi + 49.0)) * (0.85 + 0.3 * vnoise(p * 9.0));
      vec3 floorC = mix(duff, fernC, fern * 0.95);
      floorC *= 1.0 - 0.3 * (1.0 - smoothstep(fRad * 0.4, fRad * 1.15, frr)) * (1.0 - fern) * step(hash21(fi + 45.0), 0.6);   // the shade under each clump
      // fallen logs: one in three 14 m cells, lying any which way, grey bark furred green along the top
      vec2 li = floor(p / 14.0);
      float lh = hash21(li + 61.0);
      if (lh < 0.45) {
        vec2 lc = (li + 0.2 + 0.6 * hash22(li + 63.0)) * 14.0;
        float la = hash21(li + 65.0) * 3.14159;
        vec2 ld = vec2(cos(la), sin(la)), lq = p - lc;
        float al = dot(lq, ld), ac = dot(lq, vec2(-ld.y, ld.x));
        float lL = 3.0 + 4.5 * hash21(li + 67.0), lr = 0.3 + 0.25 * hash21(li + 69.0);
        float ldist = length(vec2(al - clamp(al, -lL, lL), ac));
        float lg = 1.0 - smoothstep(lr - fpx * 0.5, lr + fpx * 0.5, ldist);
        float lg3 = smoothstep(80.0, 95.0, camD);   // (closer in, ferns.js lays the log itself on its shadow)
        floorC *= 1.0 - 0.45 * (1.0 - smoothstep(lr, lr + 0.7, ldist)) * (1.0 - lg * lg3);                       // its shadow and the damp under it
        vec3 bark = vec3(0.14, 0.12, 0.10) * (0.75 + 0.35 * vnoise(vec2(al * 2.0, ac * 14.0)));
        float mossy = smoothstep(0.65, 0.15, abs(ac) / lr + (vnoise(vec2(al * 1.3, 3.0)) - 0.5) * 0.6) * smoothstep(0.25, 0.55, hash21(li + 71.0) + 0.3);
        vec3 logC = mix(bark, vec3(0.05, 0.10, 0.025) * (0.8 + 0.4 * vnoise(p * 6.0)), mossy) * mix(0.6, 1.05, smoothstep(lr, 0.0, abs(ac)));
        floorC = mix(floorC, logC, lg * lg3);
      }
      // the dapple: the crowns keep most of the sun off the floor, which takes it in scattered flecks
      float dap = smoothstep(0.42, 0.7, vnoise(p * 0.22 + 77.0) * 0.65 + vnoise(p * 0.8 + 5.0) * 0.35);
      // the glades between the groves (wildwood.js thins its trees by the same noise): open to the sky, grassed over
      // in a sunlit green with the duff showing through, and no dapple (ferns.js grows the tufts on them)
      float grove = vnoise(p * 0.022 + 5.0) * 0.7 + vnoise(p * 0.08 + 9.0) * 0.3;
      float glade = smoothstep(0.30, 0.14, grove);
      vec3 gladeC = mix(vec3(0.050, 0.085, 0.022), vec3(0.085, 0.115, 0.040), vnoise(p * 0.6 + 13.0)) * (0.8 + 0.4 * vnoise(p * 3.1));
      floorC = mix(floorC, gladeC, glade * smoothstep(0.25, 0.6, vnoise(p * 0.35 + 2.0) + glade * 0.5) * 0.9);
      dap = mix(dap, 1.0, glade * 0.8);
      floorC *= mix(0.5, 1.0, dap);
      forest = mix(forest, floorC, floorK);
    }
    forest = mix(forest, vec3(0.075, 0.10, 0.045), smoothstep(0.56, 0.66, patchN) * smoothstep(0.55, 0.35, macroN) * 0.85);
    forest = mix(forest, vec3(0.10, 0.085, 0.06), smoothstep(0.70, 0.74, fbm3(p * 0.004 + 40.0)) * 0.6);
    // the working forest from the air is a patchwork of blocks cut and replanted in different years: old stands
    // dark, young ones a brighter green, fresh clear-cuts tan with slash and stumps. Without it the lowland toward the
    // mountain read as one flat grey-green under the haze
    float hamK = 0.0;                        // a hamlet's clearing here (the farmland below keeps off it)
    {
      vec2 cq = (p + (vec2(fbm3(p * 0.0011 + 81.0), fbm3(p * 0.0011 + 93.0)) - 0.5) * 360.0) / vec2(380.0, 290.0);
      vec2 cid = floor(cq);
      float ch = hash21(cid + 131.0), age = hash21(cid + 7.0);
      // each cut its own size and place in its cell, skewed off the grid, with a ragged edge where the fallers
      // followed the ground rather than a survey line
      vec2 cc = (hash22(cid + 3.0) - 0.5) * 0.25, ce = 0.22 + 0.2 * hash22(cid + 9.0);
      vec2 cl = fract(cq) - 0.5 - cc; cl += cl.yx * vec2(1.0, -1.0) * (hash21(cid + 23.0) - 0.5) * 0.6;
      vec2 cf = abs(cl) / ce;
      float cellIn = 1.0 - smoothstep(0.85, 1.0, max(cf.x, cf.y) + (fbm(p * 0.012 + cid * 7.0) - 0.5) * 0.7);
      float stand = mix(0.6, 1.45, hash21(cid + 19.0));
      float rural = step(3200.0, length(p - vec2(400.0, 500.0))) * (1.0 - smoothstep(0.03, 0.2, urban));
      forest *= mix(1.0, stand, cellIn * rural);
      vec3 cutC = mix(vec3(0.21, 0.18, 0.12), vec3(0.09, 0.15, 0.05), age) * (0.8 + 0.4 * vnoise(p * 0.06 + 3.0));
      cutC *= 0.75 + 0.5 * vnoise(p * 0.35 + 5.0);                                                  // slash piles, skid trails
      cutC = mix(cutC, vec3(0.02, 0.045, 0.022), smoothstep(0.78, 0.9, vnoise(p * 0.22 + 17.0)) * 0.8);   // the few trees left standing
      forest = mix(forest, cutC, step(ch, 0.24) * cellIn * rural * 0.9);
      // gravel logging roads winding through it, following the lie of the land (isolines of a slow noise), a main
      // haul road and the fainter spurs off it, each with a pale cleared verge either side
      float rn1 = fbm3(p * 0.0009 + 101.0), rn2 = fbm3(p * 0.0024 + 211.0);
      float rw1 = abs(rn1 - 0.5) / (fwidth(rn1) + 1e-6), rw2 = abs(rn2 - 0.5) / (fwidth(rn2) + 1e-6);
      float mpR = fwidth(p.x) + fwidth(p.y);
      // half-widths in metres -> pixels: 3.5 m haul road, 2.5 m spur (spurs only where the haul road is near enough)
      float hw1 = 4.0 / max(mpR, 1e-3), hw2 = 3.0 / max(mpR, 1e-3);
      // a closed contour round a low hill or hollow of the noise is a little ring of road to nowhere. Step R metres either
      // way across the road (along the field's gradient): a through road has the field on opposite sides of 0.5 at the two
      // ends, a ring narrower than 2R has the same side at both, so drop it
      vec2 eR = vec2(6.0, 0.0);
      vec2 gv1 = vec2(fbm3((p + eR.xy) * 0.0009 + 101.0) - fbm3((p - eR.xy) * 0.0009 + 101.0), fbm3((p + eR.yx) * 0.0009 + 101.0) - fbm3((p - eR.yx) * 0.0009 + 101.0));
      vec2 gv2 = vec2(fbm3((p + eR.xy) * 0.0024 + 211.0) - fbm3((p - eR.xy) * 0.0024 + 211.0), fbm3((p + eR.yx) * 0.0024 + 211.0) - fbm3((p - eR.yx) * 0.0024 + 211.0));
      vec2 n1 = gv1 / (length(gv1) + 1e-9) * 150.0, n2 = gv2 / (length(gv2) + 1e-9) * 75.0;
      float thru1 = smoothstep(0.0002, -0.0005, (fbm3((p + n1) * 0.0009 + 101.0) - 0.5) * (fbm3((p - n1) * 0.0009 + 101.0) - 0.5));
      float thru2 = smoothstep(0.0002, -0.0005, (fbm3((p + n2) * 0.0024 + 211.0) - 0.5) * (fbm3((p - n2) * 0.0024 + 211.0) - 0.5));
      float road1 = clamp(hw1 - rw1 + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw1 + 0.3) * thru1;
      float road2 = clamp(hw2 - rw2 + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw2 + 0.3) * smoothstep(0.62, 0.5, fbm3(p * 0.0007 + 307.0)) * thru2;
      float verge = max(clamp(hw1 * 2.4 - rw1 + 0.5, 0.0, 1.0) * thru1, clamp(hw2 * 2.2 - rw2 + 0.5, 0.0, 1.0) * thru2 * smoothstep(0.62, 0.5, fbm3(p * 0.0007 + 307.0)));
      vec3 gravel = vec3(0.175, 0.16, 0.13) * (0.85 + 0.3 * vnoise(p * 0.5));
      float rk = rural * smoothstep(0.88, 0.95, normalize(vWNrm).y);                                // not up a steep slope
      forest = mix(forest, vec3(0.085, 0.10, 0.05), verge * rk * 0.7);
      forest = mix(forest, gravel, max(road1, road2) * rk);
      // a hamlet (suburbs.js hamletOf, which builds its houses): a clearing of yards and lawns, asphalt streets
      float hStreet, hOk, hGr; vec2 hLoc;
      float hClear = hamletMask(p, hStreet, hOk, hGr, hLoc) * rural * smoothstep(170.0, 140.0, hgt) * smoothstep(3.0, 6.0, hgt);
      hamK = hClear;
      if (hClear > 0.0) {
        // the yards are lawn like the city's (they were one flat dark green past the blades): each lot its own, as
        // suburbs.js hamletLawn tells the 3D grass (let go and straw-coloured, watered and lush, most in between),
        // the kept ones mown in stripes along the street, a few bare and gravel patches
        vec3 yard = turf(p, vec3(0.04, 0.09, 0.022), vec3(0.075, 0.13, 0.035), fbm(p * 0.045), n3, grassT, camD);
        // (the lot lines wander: nobody's lawn stops on a surveyed edge)
        vec2 hL = hLoc + (vec2(vnoise(p * 0.2 + 3.0), vnoise(p * 0.2 + 8.0)) - 0.5) * 5.0;
        vec2 lotI = vec2(floor(hL.x / 19.0) + 31.0, floor(hL.y / 15.0) + 37.0);
        float lt = hash21(lotI), lh = hash21(lotI + 7.0);
        yard *= mix(vec3(1.0), lt < 0.25 ? vec3(1.25, 1.05, 0.70) : lt > 0.8 ? vec3(0.85, 1.05, 0.9) : vec3(1.0), 0.8);
        float dryL = step(lt, 0.25) * (0.25 + 0.25 * lh) * smoothstep(0.3, 0.7, vnoise(p * 0.35 + lotI * 3.1) + 0.2);
        yard = mix(yard, vec3(0.15, 0.14, 0.065) * (0.8 + 0.4 * n3), dryL);
        float mu = hLoc.x / 0.95 + 0.5 * step(0.5, lh), muf = fwidth(mu) + 1e-4;
        float sg = smoothstep(-0.05 - muf, 0.05 + muf, abs(fract(mu) - 0.5) - 0.25) * 2.0 - 1.0;
        yard *= 1.0 + 0.09 * sg * step(0.25, lt) * step(lh, 0.7) * (1.0 - smoothstep(0.25, 0.9, muf));
        yard = mix(yard, vec3(0.13, 0.12, 0.09) * (0.85 + 0.3 * vnoise(p * 0.9)), smoothstep(0.74, 0.86, vnoise(p * 0.15 + 4.0)) * 0.5);      // bare patches
        forest = mix(forest, yard, hClear);
        // the streets: old country asphalt, its two wheel tracks polished darker, the edge crumbling into a gravel
        // shoulder, sealed cracks and patches, a faded dashed centre line on the main street
        float onMain = step(abs(hLoc.y), 4.6);
        float kkH = floor(hLoc.x / 90.0 + 0.5);
        float acr = mix(hLoc.x - kkH * 90.0, hLoc.y, onMain), alg = mix(hLoc.y, hLoc.x, onMain), hw = mix(3.2, 4.0, onMain);
        float mpH = fwidth(p.x) + fwidth(p.y) + 1e-3;
        vec3 asp = vec3(0.078, 0.077, 0.079) * (0.86 + 0.28 * vnoise(p * 0.3)) * (0.93 + 0.14 * vnoise(p * 2.3 + 5.0));
        float trk = 0.0; for (int k = 0; k < 2; k++) { float c0 = (k == 0 ? -1.0 : 1.0) * hw * 0.5; trk += exp(-pow((abs(acr - c0) - 0.85) / 0.35, 2.0)); }
        asp *= 1.0 - 0.13 * trk * (1.0 - smoothstep(0.3, 1.5, mpH));
        float ptc = step(0.78, hash21(floor(vec2(alg / 7.0, acr / 2.2)) + 61.0)) * (1.0 - smoothstep(0.8, 2.0, mpH));
        asp = mix(asp, vec3(0.055, 0.056, 0.06), ptc * 0.8);                                                  // patched squares, newer and darker
        float cr = abs(vnoise(vec2(alg * 0.35, acr * 0.9) + 13.0) - 0.5) + 0.06 * vnoise(p * 3.0);
        asp *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.012 + mpH * 0.3, cr - 0.035)) * (1.0 - smoothstep(0.15, 0.5, mpH));   // sealed cracks
        float edgeR = abs(acr) - hw + 0.25 + (vnoise(vec2(alg * 0.6, 3.0)) - 0.5) * 0.5;
        asp = mix(asp, vec3(0.16, 0.145, 0.12) * (0.8 + 0.4 * vnoise(p * 1.7)), smoothstep(-0.25, 0.1, edgeR));   // gravel shoulder
        float dash = onMain * lineAA(abs(acr), 0.06, mpH) * step(0.55, fract(alg / 9.0)) * (0.55 + 0.45 * vnoise(p * 0.8));
        asp = mix(asp, vec3(0.34, 0.27, 0.07), dash * 0.8);
        forest = mix(forest, asp, hStreet * hClear);
      }
      forest = mix(forest, vec3(0.085, 0.084, 0.082) * (0.85 + 0.3 * vnoise(p * 0.3)), hOk * rk * smoothstep(3.0, 6.0, hgt));
      forest = mix(forest, vec3(0.175, 0.16, 0.13) * (0.85 + 0.3 * vnoise(p * 0.5)), hGr * rural * smoothstep(3.0, 6.0, hgt) * smoothstep(0.8, 0.9, normalize(vWNrm).y));
    }
    // lakes: only in level valley floors, hundreds of metres across rather than kilometres, with a muddy shore
    float lakeF = fbm3(p * 0.0019 + 70.0) + (vnoise(p * 0.02) - 0.5) * 0.012;
    float flatK = smoothstep(0.990, 0.998, normalize(vWNrm).y);
    float lake = smoothstep(0.235, 0.226, lakeF) * flatK * smoothstep(170.0, 90.0, hgt) * step(3000.0, length(p - vec2(400.0, 500.0))) * (1.0 - smoothstep(0.05, 0.3, east));
    float lakeShore = smoothstep(0.250, 0.236, lakeF) * flatK * smoothstep(170.0, 90.0, hgt) * (1.0 - lake);
    forest = mix(forest, vec3(0.085, 0.075, 0.055), lakeShore * 0.8);
    forest = mix(forest, vec3(0.012, 0.03, 0.038), lake);
    lakeM = lake * (1.0 - urban);
    // farmland in the valleys: a quilt of pasture, crops and fallow, bent by the same drift
    vec2 fq = (p + (vec2(fbm3(p * 0.0009 + 41.0), fbm3(p * 0.0009 + 57.0)) - 0.5) * 420.0) / vec2(210.0, 150.0);
    float fh = hash21(floor(fq)), farm = smoothstep(0.50, 0.62, fbm3(p * 0.00028 + 23.0)) * smoothstep(210.0, 90.0, hgt) * (1.0 - lake) * (1.0 - hamK);
    vec3 fieldC = fh < 0.4 ? vec3(0.07, 0.115, 0.04) : fh < 0.65 ? vec3(0.115, 0.125, 0.05) : fh < 0.85 ? vec3(0.15, 0.125, 0.07) : vec3(0.05, 0.09, 0.045);
    vec2 ff = abs(fract(fq) - 0.5);
    fieldC *= (0.9 + 0.2 * step(0.5, fract((fq.x + fq.y * (fh - 0.5) * 3.0) * 9.0))) * (1.0 - 0.35 * smoothstep(0.47, 0.5, max(ff.x, ff.y)));
    forest = mix(forest, fieldC, farm * 0.85);
    float mpp = fwidth(p.x) + fwidth(p.y);
    // away from the playable streets the grid loosens: blocks bend and drift the way real neighbourhoods do
    float outD = max(max(-20.0 - p.x, p.x - 815.0), max(ST_Z0 - 15.0 - p.y, p.y - 1695.0));
    vec2 pw = p + (vec2(fbm3(p * 0.0016 + 3.0), fbm3(p * 0.0016 + 19.0)) - 0.5) * 150.0 * smoothstep(0.0, 500.0, outD);
    float ax2 = abs(mod(pw.x + 50.0, 100.0) - 50.0), sz2 = abs(mod(pw.y - ST_Z0 + 60.0, 120.0) - 60.0);
    float rd2 = min(ax2, sz2);
    float roadM = 1.0 - smoothstep(5.0, 5.0 + mpp, rd2);
    float walkM = (1.0 - smoothstep(7.5, 7.5 + mpp, rd2)) * (1.0 - roadM);
    float indus = smoothstep(1740.0, 1900.0, p.y) * step(p.x, 950.0) * step(-20.0, p.x);          // warehouse flats south of downtown
    vec2 lotS = mix(vec2(20.0, 24.0), vec2(40.0, 48.0), step(0.5, indus));
    vec2 lotO = vec2(0.0, 12.0) * (1.0 - step(0.5, indus));             // small lots straddle the streets, so the road runs through lot centres
    vec2 lc = floor((pw - lotO) / lotS), lf = fract((pw - lotO) / lotS) - 0.5;
    float lh = hash21(lc);
    vec2 hs = mix(vec2(0.24, 0.22) + 0.12 * hash22(lc + 5.0), vec2(0.42, 0.40), indus);
    float inRoof = 1.0 - smoothstep(0.0, mpp / lotS.x + 0.004, max(abs(lf.x) - hs.x, abs(lf.y) - hs.y));
    float roofM = inRoof * step(0.20 - indus * 0.1, lh) * step(9.0, rd2);
    // only whole roofs, clear of the roads, at the lots where suburbs.js stands a house (same rule as there)
    vec2 lcen = (lc + 0.5) * lotS + lotO, hh = hs * lotS;
    vec4 cx4 = vec4(lcen.x - hh.x, lcen.x + hh.x, lcen.x - hh.x, lcen.x + hh.x), cz4 = vec4(lcen.y - hh.y, lcen.y - hh.y, lcen.y + hh.y, lcen.y + hh.y);
    vec4 rdc = min(abs(mod(cx4 + 50.0, 100.0) - 50.0), abs(mod(cz4 - ST_Z0 + 60.0, 120.0) - 60.0));
    roofM *= step(9.0, min(min(rdc.x, rdc.y), min(rdc.z, rdc.w))) * step(0.65, urban);
    // each neighbourhood has its own roofs (dark composition, red tile, grey, cedar), and each block can be something else:
    // a park, a school field, a parking lot, a strip of shops
    float hoodR = fbm3(p * 0.0011 + 61.0);
    vec3 roofA = hoodR < 0.42 ? vec3(0.09, 0.09, 0.10) : hoodR < 0.52 ? vec3(0.30, 0.14, 0.10) : hoodR < 0.62 ? vec3(0.22, 0.22, 0.23) : vec3(0.24, 0.18, 0.12);
    vec3 roofC = mix(roofA, vec3(0.27, 0.24, 0.21), hash21(lc + 7.0) * 0.55) * (0.85 + 0.3 * hash21(lc + 11.0));
    vec2 bk = floor((pw + vec2(50.0, -ST_Z0 + 60.0)) / vec2(100.0, 120.0)); float bh = hash21(bk + 17.0);
    float park = step(bh, 0.10) * (1.0 - indus), lot = step(0.10, bh) * step(bh, 0.17), shops = step(0.17, bh) * step(bh, 0.24) * (1.0 - indus);
    roofM *= (1.0 - park) * (1.0 - lot);
    roofC = mix(roofC, vec3(0.30, 0.30, 0.31) * (0.9 + 0.2 * hash21(lc + 3.0)), shops);
    roofC = mix(roofC, mix(vec3(0.34, 0.35, 0.36), vec3(0.16, 0.20, 0.24), hash21(lc + 3.0)), indus);
    roofC *= 0.78 + 0.44 * step(0.0, (hash21(lc + 1.0) > 0.5 ? lf.x : lf.y));                      // two pitches, two tones
    vec3 yard = mix(vec3(0.04, 0.085, 0.028), vec3(0.085, 0.125, 0.04), vnoise(p * 0.07));
    // close up, each lot is its own lawn: kept or let go, greener or browner, with a hedge or fence on the lot line
    float nearY = 1.0 - smoothstep(0.6, 2.2, mpp);
    if (nearY > 0.01) {
      float lt = hash21(lc + 23.0);
      vec3 lawn = turf(p, vec3(0.04, 0.09, 0.022), vec3(0.075, 0.13, 0.035), n1, n3, grassT, camD);
      lawn *= mix(vec3(1.0), lt < 0.25 ? vec3(1.25, 1.05, 0.70) : lt > 0.8 ? vec3(0.85, 1.05, 0.9) : vec3(1.0), 0.8);
      vec2 le = (0.5 - abs(lf)) * lotS;                                                     // metres to the lot line
      float hedge = (1.0 - smoothstep(0.35, 0.35 + mpp, min(le.x, le.y))) * step(0.35, hash21(lc + 31.0 + step(le.x, le.y)))
        * smoothstep(260.0, 400.0, camD);          // nearer, suburbs.js stands the real fence or hedge on the line
      vec3 hedgeC = hash21(lc + 37.0) < 0.5 ? vec3(0.018, 0.045, 0.02) * (0.7 + 0.6 * vnoise(p * 2.0)) : vec3(0.20, 0.15, 0.10);
      lawn = mix(lawn, hedgeC, hedge);
      yard = mix(yard, lawn, nearY * (1.0 - indus));
    }
    yard = mix(yard, vec3(0.15, 0.145, 0.14), indus * 0.85);
    // painted canopies stand in for street trees from altitude; close up they would read as flat dark discs
    vec2 tq = pw / 9.0; float canopy = smoothstep(0.36, 0.24, length(fract(tq) - 0.5 - (hash22(floor(tq)) - 0.5) * 0.35)) * step(0.42, hash21(floor(tq) + 2.0)) * (1.0 - indus) * smoothstep(0.9, 2.6, mpp);
    vec3 sub = mix(yard, vec3(0.020, 0.048, 0.024) * (0.7 + 0.6 * hash21(floor(tq))), canopy * (1.0 - roofM));
    sub = mix(sub, sub * 0.72 + vec3(0.03), roofM * smoothstep(1.2, 0.3, mpp));                     // a house stands here (suburbs.js): leave only its shade
    sub = mix(sub, roofC, roofM * smoothstep(0.6, 2.5, mpp));                                    // far off, where the houses are sub-pixel, the painted roof stands in
    // driveways: each house's concrete strip out to the street (it may run on through the empty lot by the road)
    if (indus < 0.5 && mpp < 3.0 && urban > 0.65) {
      vec3 dv = vec3(0.0); float bed = 0.0;
      for (int i = 0; i < 5; i++) {
        vec4 d = driveOf(pw, lc + vec2(float(i == 1) - float(i == 2), float(i == 3) - float(i == 4)), mpp);
        if (d.x > dv.x) dv = d.xyz;
        bed = max(bed, d.w);
      }
      sub = mix(sub, vec3(0.075, 0.05, 0.035) * (0.75 + 0.5 * vnoise(pw * 3.0)), bed * (1.0 - smoothstep(0.8, 2.5, mpp)) * 0.9);
      if (dv.x > 0.0) {
        vec3 dc = vec3(0.20, 0.195, 0.18) * (0.85 + 0.3 * vnoise(pw * 0.4 + 9.0));
        if (nearY > 0.01) {
          vec3 dn = dc * (0.75 + 0.45 * concT);
          // control joints every three metres and down the middle, tyre tracks, the oil drip where the car stands
          float jt = lineAA(abs(fract(dv.y / 3.0 + 0.5) - 0.5) * 3.0, 0.02, mpp) + lineAA(abs(dv.z), 0.02, mpp);
          dn *= 1.0 - 0.35 * clamp(jt, 0.0, 1.0);
          dn *= 1.0 - 0.14 * smoothstep(0.5, 0.2, abs(abs(dv.z) - 0.78));
          dn *= 1.0 - 0.35 * smoothstep(1.0, 0.2, length(vec2(dv.z, dv.y - 4.9) / vec2(0.7, 1.5)));
          // moss and grass creeping in from the lawn along the edges
          dn = mix(dn, vec3(0.05, 0.08, 0.03), smoothstep(1.2, 1.45, abs(dv.z) + 0.15 * vnoise(pw * 3.0)) * 0.6);
          dc = mix(dc, dn, nearY);
        }
        sub = mix(sub, dc, dv.x);
      }
    }
    vec2 bf = fract((pw + vec2(50.0, -ST_Z0 + 60.0)) / vec2(100.0, 120.0)) - 0.5;
    float field = smoothstep(0.30, 0.28, length(bf * vec2(1.0, 1.25))) * step(0.5, hash21(bk + 4.0));
    vec3 parkC = mix(vec3(0.05, 0.11, 0.035), vec3(0.11, 0.17, 0.06), field) * (0.85 + 0.3 * vnoise(p * 0.05));
    if (nearY > 0.01 && park > 0.5) {
      // a mown sports field in stripes, rougher grass round it, worn paths cutting the corners
      vec3 pt = turf(p, vec3(0.045, 0.10, 0.025), vec3(0.08, 0.15, 0.04), n1, n3, grassT, camD);
      pt *= mix(1.0, 0.9 + 0.2 * step(0.5, fract(bf.x * 10.0)), field);
      float path = smoothstep(1.2, 0.6, abs(bf.x * 100.0 - bf.y * 120.0 * 0.8 + (vnoise(p * 0.03) - 0.5) * 20.0)) * (1.0 - field);
      pt = mix(pt, vec3(0.16, 0.14, 0.11) * (0.8 + 0.4 * n3), path * 0.85);
      parkC = mix(parkC, pt, nearY);
    }
    sub = mix(sub, parkC, park * (1.0 - canopy * 0.6));
    vec3 lotC = vec3(0.16, 0.16, 0.165) * (1.0 - 0.35 * step(0.82, fract(pw.x / 2.8)) * step(abs(bf.y), 0.35));
    if (nearY > 0.01 && lot > 0.5) {
      // surface car park: asphalt, white bay lines in rows back to back, an oil stain where each car stands
      vec3 la = vec3(0.085, 0.084, 0.082) * (0.55 + 0.95 * aggT) * (0.85 + 0.3 * n1) * (0.88 + 0.24 * vnoise(pw * 0.03 + 50.0));
      float row = bf.y * 120.0, bayX = pw.x / 2.8;
      float inRow = step(abs(mod(row + 30.0, 30.0) - 15.0), 10.6) * step(abs(bf.y), 0.40) * step(abs(bf.x), 0.42);
      float bayL = lineAA(abs(fract(bayX + 0.5) - 0.5) * 2.8, 0.06, mpp) * inRow * step(0.6, abs(mod(row + 30.0, 30.0) - 15.0));
      float rowL = lineAA(abs(mod(row + 30.0, 30.0) - 15.0), 0.06, mpp) * step(abs(bf.y), 0.40) * step(abs(bf.x), 0.42);
      float oil = smoothstep(0.7, 0.2, length(vec2((fract(bayX) - 0.5) * 2.8, abs(mod(row + 30.0, 30.0) - 15.0) - 6.0) / vec2(0.9, 1.6))) * step(0.3, hash21(floor(vec2(bayX, row / 15.0)) + 9.0)) * inRow;
      la *= 1.0 - 0.35 * oil;
      la = mix(la, vec3(0.55, 0.55, 0.52) * (0.75 + 0.25 * aggT), max(bayL, rowL) * 0.85);
      lotC = mix(lotC, la, nearY);
    }
    sub = mix(sub, lotC, lot);
    // downtown Bellevue (suburbs.js createBellevue): the blocks between the towers are paved plazas, forecourts and
    // service yards, with planting strips and tree pits, except the blocks it leaves open as parks
    float belR = length((p - vec2(6150.0, 1150.0)) / vec2(1.2, 0.85)) + 160.0 * (fbm3(p * 0.004 + 7.0) - 0.5);
    float belK = smoothstep(700.0, 640.0, belR) * (1.0 - step(hash21(floor(vec2(pw.x / 100.0, (pw.y - ST_Z0) / 120.0)) + 307.0), 0.12));
    if (belK > 0.0) {
      vec2 bq = vec2(mod(pw.x, 100.0), mod(pw.y - ST_Z0, 120.0));        // metres into the block from its corner
      float pv = hash21(floor(pw / vec2(1.2, 0.6)) + 5.0);
      vec3 plaza = mix(vec3(0.24, 0.235, 0.22), vec3(0.30, 0.29, 0.27), hash21(floor(pw / 25.0) + 61.0)) * (0.88 + 0.24 * pv * nearY + 0.12 * (1.0 - nearY));
      plaza *= 1.0 - 0.25 * lineAA(abs(fract(pw.x / 1.2 + 0.5) - 0.5) * 1.2, 0.02, mpp) * nearY;
      plaza *= 1.0 - 0.25 * lineAA(abs(fract(pw.y / 0.6 + 0.5) - 0.5) * 0.6, 0.02, mpp) * nearY;
      // grime toward the building lines (the quadrant footprints), and the planted strip down the block's spine
      float spineX = abs(bq.x - 50.0), spineZ = abs(bq.y - 60.0);
      float strip = step(spineX, 2.2) * step(0.55, hash21(floor(vec2(pw.x / 100.0, (pw.y - ST_Z0) / 120.0)) + 19.0));
      vec3 bed = mix(vec3(0.03, 0.06, 0.02), vec3(0.06, 0.10, 0.035), vnoise(p * 0.5));
      plaza = mix(plaza, bed, strip);
      // tree pits every 8 m along the kerb, a dark crown seen from the air
      vec2 tp = vec2(mod(min(bq.x, 100.0 - bq.x) < min(bq.y, 120.0 - bq.y) ? pw.y : pw.x, 8.0) - 4.0, min(min(bq.x, 100.0 - bq.x), min(bq.y, 120.0 - bq.y)) - 7.2);
      float pit = smoothstep(0.9 + mpp, 0.9, max(abs(tp.x), abs(tp.y)));
      plaza = mix(plaza, vec3(0.05, 0.045, 0.035), pit * 0.9);
      plaza *= 1.0 - 0.18 * smoothstep(3.0, 0.0, min(spineZ, spineX)) * (1.0 - strip);
      sub = mix(sub, plaza, belK * (1.0 - walkM - roadM));
    }
    // up close the suburban streets are real surfaces: concrete pavement in slabs, and worn, patched asphalt
    vec3 walkC = vec3(0.20, 0.195, 0.185), roadC = vec3(0.055, 0.055, 0.06);
    float subRough = 0.9;
    if (nearY > 0.01) {
      float along = ax2 < sz2 ? pw.y : pw.x;
      float slab = lineAA(abs(fract(along / 1.5 + 0.5) - 0.5) * 1.5, 0.025, mpp);
      walkC *= (0.70 + 0.55 * concT) * (0.9 + 0.2 * hash21(floor(vec2(along / 1.5, rd2)) + 3.0)) * (1.0 - 0.4 * slab);
      float rp = smoothstep(0.55, 0.6, fbm(pw * 0.09 + 31.0));
      vec3 asph = vec3(0.075, 0.074, 0.072) * (0.55 + 0.95 * aggT) * (0.85 + 0.3 * n1) * (1.0 - 0.3 * rp) * (0.88 + 0.24 * vnoise(pw * 0.03 + 50.0));
      // hairline cracks, broken into short runs, only in the tired stretches
      float crk = smoothstep(0.016, 0.0, abs(vnoise(pw * 0.9 + 7.0) - 0.5)) * smoothstep(0.62, 0.8, vnoise(pw * 0.07 + 3.0)) * smoothstep(0.35, 0.6, vnoise(pw * 0.6 + 2.0));
      asph *= 1.0 - 0.3 * crk * smoothstep(60.0, 10.0, camD);
      // two lanes of light traffic wear a residential street too: pale polished wheel paths and a dark oil-drip line
      // down the middle of each lane, square patches over old utility trenches edged in shiny sealant, tar snakes
      // over the cracks, and an edge that crumbles into grit and leaf litter where there is no kerb to hold it
      float sl = ax2 < sz2 ? mod(pw.x + 50.0, 100.0) - 50.0 : mod(pw.y - ST_Z0 + 60.0, 120.0) - 60.0;
      float sid = ax2 < sz2 ? floor((pw.x + 50.0) / 100.0) : floor((pw.y - ST_Z0 + 60.0) / 120.0) + 57.0;
      float sOn = step(6.5, max(ax2, sz2));
      float slc = rd2 - 2.5;
      float sOil = exp(-pow(slc / 0.34, 2.0)) * smoothstep(0.45, 0.8, vnoise(vec2(along * 0.4, sl * 2.0) + 9.0)) * sOn;
      float sTyre = exp(-pow((abs(slc) - 0.85) / 0.3, 2.0)) * sOn;
      asph *= (1.0 - 0.34 * sOil) * (1.0 + 0.16 * sTyre);
      float sCut = 0.0, sSeam = 0.0;
      {
        vec2 cq = vec2(along / 11.0, (sl + 5.0) / 2.5);
        vec2 ch = hash22(floor(cq) + sid * 13.7 + 41.0);
        if (ch.x > 0.94 && abs(sl) < 4.6) {
          vec2 fq = fract(cq), lo = 0.08 + ch * 0.25, hi = 0.92 - ch.yx * 0.3;
          float e = min(min(fq.x - lo.x, hi.x - fq.x) * 11.0, min(fq.y - lo.y, hi.y - fq.y) * 2.5) + (vnoise(pw * 1.7 + 4.0) - 0.5) * 0.05;
          float ew = fwidth(e) + 1e-4;
          sCut = clamp(e / ew + 0.5, 0.0, 1.0);
          sSeam = 1.0 - smoothstep(0.035, 0.035 + ew, abs(e + 0.01));
          asph = mix(asph, mix(asph, vec3(dot(asph, vec3(0.333))), 0.5) * (0.9 + 0.12 * ch.y) * (0.94 + 0.12 * aggT), sCut);
          asph *= 1.0 - 0.32 * sSeam;
        }
      }
      vec2 sq = vec2(along, sl) + (vec2(vnoise(pw * 2.7 + 3.0), vnoise(pw * 2.7 + 11.0)) - 0.5) * 0.22;
      float nL = vnoise(vec2(sq.x * 0.08, sq.y * 0.9) + 21.0), nT = vnoise(vec2(sq.x * 0.9, sq.y * 0.06) + 37.0);
      float lnL = 1.0 - smoothstep(0.011, 0.011 + fwidth(nL) * 1.2, abs(nL - 0.5));
      float lnT = 1.0 - smoothstep(0.011, 0.011 + fwidth(nT) * 1.2, abs(nT - 0.5));
      float sSnake = max(lnL, lnT * step(0.5, vnoise(vec2(sq.x * 0.11, sid)))) * smoothstep(0.36, 0.5, vnoise(sq * vec2(0.3, 0.6) + 4.0))
                   * smoothstep(0.4, 0.58, vnoise(pw * 0.05 + 8.0)) * smoothstep(80.0, 12.0, camD) * (1.0 - sCut);
      asph *= 1.0 - 0.5 * sSnake;
      float sEdge = smoothstep(4.2, 4.95, rd2 + (vnoise(pw * 1.3 + 2.0) - 0.5) * 0.7 + (vnoise(pw * 0.2 + 6.0) - 0.5) * 0.5) * sOn;
      asph = mix(asph, vec3(0.105, 0.098, 0.085) * (0.6 + 0.8 * vnoise(pw * 5.0 + 1.0)), sEdge * 0.7);
      subRough = 0.86 - 0.12 * sTyre - 0.18 * sOil - 0.3 * sSeam - 0.1 * sSnake + 0.06 * sEdge;
      walkC = mix(vec3(0.20, 0.195, 0.185), walkC, nearY);
      roadC = mix(roadC, asph, nearY);
    }
    sub = mix(sub, walkC, walkM);
    sub = mix(sub, roadC * mix(1.0, 1.6, smoothstep(150.0, 800.0, camD)), roadM);
    // the centre line: yellow, dashed up close, broken at every junction. (It used to widen with the pixel footprint
    // instead of fading, so at a low angle it smeared into a broad white band down the middle of the road.)
    {
      float cAlong = ax2 < sz2 ? pw.y : pw.x;
      float cl = lineAA(rd2, 0.08, mpp * 0.7) * step(6.5, max(ax2, sz2));
      float dashK = smoothstep(1.2, 0.3, mpp);
      cl *= mix(0.4, step(fract(cAlong / 9.0), 0.4), dashK);
      // up close the paint is chipped: the tops of the stones show through, worst where the tyres cross it
      cl *= mix(1.0, smoothstep(0.2, 0.42, 0.65 * vnoise(pw * 16.0 + 3.0) + 0.35 * vnoise(pw * 41.0 + 1.0) + 0.25 * (vnoise(pw * 0.5 + 8.0) - 0.5)) * (0.8 + 0.2 * vnoise(pw * 0.4 + 8.0)), smoothstep(30.0, 4.0, camD) * 0.85);
      sub = mix(sub, vec3(0.50, 0.40, 0.10), roadM * cl * smoothstep(8.0, 2.0, mpp) * 0.85);
    }
    // the lake bridges' approach roads, running inland from each end
    // the shade under the viaduct over Bellevue's grid: the deck and its girder 7 m up keep the sky off the street
    sub *= 1.0 - 0.55 * viaShade(p);
    float blz; float brM = bridgeRoad(p, blz);
    if (brM > 0.5) {
      float hw = blz < 14.0 ? 1.0 : 0.0;
      vec3 bc = vec3(0.065, 0.065, 0.07) * (0.85 + 0.3 * vnoise(p * 0.4));
      float lines = smoothstep(0.15 + mpp, 0.15, abs(blz - 1.4)) + smoothstep(0.15 + mpp, 0.15, abs(blz - 12.0)) * step(0.5, fract(p.x / 12.0));
      bc += vec3(0.55, 0.53, 0.48) * clamp(lines, 0.0, 1.0) * smoothstep(3.0, 0.5, mpp);
      vec3 shoulderC = vec3(0.18, 0.18, 0.17);
      sub = mix(mix(shoulderC, sub, smoothstep(17.0, 19.0, blz)), bc, smoothstep(15.5, 14.5, blz));
    }
    // from far away: neighbourhood-scale mottling and the arterial grid still read
    float hood = fbm3(p * 0.0021 + 9.0);
    vec3 subAvg = mix(vec3(0.085, 0.10, 0.075), vec3(0.165, 0.16, 0.15), smoothstep(0.35, 0.65, hood));
    subAvg = mix(subAvg, vec3(0.035, 0.07, 0.035), smoothstep(0.62, 0.72, fbm3(p * 0.0012 + 31.0)));          // parks and greenbelts
    subAvg = mix(subAvg, vec3(0.20, 0.20, 0.20), indus * 0.7);
    float art = 1.0 - smoothstep(0.0, mpp * 0.8 + 6.0, min(abs(mod(p.x + 200.0, 400.0) - 200.0), abs(mod(p.y - ST_Z0 + 240.0, 480.0) - 240.0)));
    subAvg = mix(subAvg, vec3(0.10, 0.10, 0.105), art * 0.7 * smoothstep(120.0, 30.0, mpp));
    sub = mix(sub, subAvg, smoothstep(5.0, 26.0, mpp));
    col = mix(forest, sub, urban);
    rough = mix(rough, subRough, roadM * urban * nearY * (1.0 - smoothstep(5.0, 26.0, mpp)));
    // steep ground is never built on: the bluffs over the Sound (Magnolia, Duwamish Head) are sandy glacial clay,
    // banded by its layers, bare where it has slumped and scored by runoff down the fall line, with alder and
    // blackberry holding on wherever it eases off. Without this the street grid was painted up the cliff face.
    {
      // (the facet normal says how steep this triangle is; the smoothed slope says which way the land falls and how
      // steep the bluff is as a whole, so clay, scrub and the fall-line gullies run on across the facet edges)
      vec3 gF = normalize(cross(dFdx(vWPos), dFdy(vWPos))); gF *= sign(gF.y + 1e-6);
      vec3 gN = normalize(vSN);
      float steepK = max(smoothstep(0.95, 0.84, gN.y), smoothstep(0.86, 0.74, gF.y)) * smoothstep(1.5, 5.0, hgt) * smoothstep(110.0, 70.0, hgt);   // shore bluffs, not every forested hillside
      if (steepK > 0.0) {
        vec2 fl = normalize(gN.xz + 1e-4), ct = vec2(-fl.y, fl.x);
        float along = dot(p, ct);
        float layer = vnoise(vec2(along * 0.004, hgt * 0.32)) * 0.6 + vnoise(vec2(along * 0.02, hgt * 0.45)) * 0.4;
        vec3 clay = mix(vec3(0.15, 0.125, 0.09), vec3(0.26, 0.225, 0.16), layer);
        float gully = smoothstep(0.55, 0.85, vnoise(vec2(along * 0.12, hgt * 0.03 + 7.0)));
        clay *= 1.0 - 0.35 * gully;
        // a sand bluff is scored top to bottom by rain: fine rills down the fall line, a few deeper ravines cut back
        // into it, and the darker damp seep lines where a clay layer holds the water up (fade before they alias)
        float bfw = fwidth(along);
        float rill = vnoise(vec2(along * 0.45, hgt * 0.012)) * (1.0 - smoothstep(0.5, 1.6, bfw));
        float rav = smoothstep(0.66, 0.9, vnoise(vec2(along * 0.035, hgt * 0.008 + 21.0)));
        float seep = smoothstep(0.72, 0.9, vnoise(vec2(along * 0.01, hgt * 0.22 + 4.0))) * (0.5 + 0.5 * vnoise(vec2(along * 0.2, hgt)));
        clay *= (0.80 + 0.32 * rill) * (1.0 - 0.45 * rav) * (1.0 - 0.3 * seep);
        // scrub: thickest on the gentler benches and in the gullies, patchy everywhere, its edges ragged clumps rather
        // than smooth tongues, and each clump shaded darker underneath where it overhangs the sand
        float scrub = smoothstep(0.38, 0.62, fbm(p * 0.03 + 3.0) + (gN.y - 0.66) * 0.9 + gully * 0.25 + rav * 0.35 + (vnoise(vec2(along * 0.3, hgt * 0.3)) - 0.5) * 0.35);
        float clump = vnoise(vec2(along * 0.5, hgt * 0.5) + 3.0);
        vec3 brush = mix(vec3(0.030, 0.055, 0.022), vec3(0.06, 0.085, 0.03), vnoise(p * 0.2)) * (0.7 + 0.6 * vnoise(p * 1.3 + 5.0));
        brush *= (0.65 + 0.6 * clump) * vec3(0.62, 0.62, 0.58);       // bluff scrub is a dusty, darker green than a lawn
        brush = mix(brush, vec3(0.085, 0.085, 0.05), smoothstep(0.75, 0.9, vnoise(vec2(along * 0.08, hgt * 0.05) + 40.0)) * 0.6);   // dry grass patches
        vec3 face = mix(clay, brush, scrub);
        // at the foot, slumped sand and a talus of fallen clay blocks, pale and grey, with drift logs at the tide line
        float toe = 1.0 - smoothstep(4.0, 10.0 + 6.0 * vnoise(vec2(along * 0.05, 2.0)), hgt);
        vec3 talus = mix(vec3(0.24, 0.22, 0.18), vec3(0.32, 0.30, 0.26), vnoise(p * 0.6)) * (0.8 + 0.3 * vnoise(p * 2.3));
        face = mix(face, talus, toe * (1.0 - scrub * 0.6));
        col = mix(col, face, steepK);
        // along the crest the woods come right to the edge and lean out over it: a ragged dark band of crowns where
        // the slope eases off the face high up, so the bluff has a tree line instead of a bare lawn edge
        float lip = smoothstep(0.80, 0.90, gN.y) * (1.0 - smoothstep(0.93, 0.985, gN.y)) * smoothstep(25.0, 45.0, hgt) * smoothstep(0.35, 0.55, fbm(p * 0.02 + 61.0) + (vnoise(p * 0.15) - 0.5) * 0.3);
        vec3 crowns = mix(vec3(0.020, 0.045, 0.024), vec3(0.045, 0.07, 0.03), vnoise(p * 0.12)) * (0.7 + 0.6 * vnoise(p * 0.5 + 3.0));
        col = mix(col, crowns, lip * 0.9);
        urban *= 1.0 - steepK;                          // no street lights up a cliff at night either
      }
    }
    // across the Sound the far shore is a pale thread of beach and bulkhead under the dark trees, with houses strung
    // along it: the beach band holds about a pixel at any distance instead of vanishing below one, and the cottages
    // and their lawns crowd the first few dozen metres up from the water
    float farS = clamp(mpp * 0.5, 0.0, 22.0) * step(2500.0, length(p - vec2(400.0, 500.0)));
    vec3 shore = mix(vec3(0.16, 0.15, 0.13), vec3(0.08, 0.085, 0.08), n1);
    shore = mix(shore, vec3(0.30, 0.28, 0.24), smoothstep(4.0, 12.0, farS) * 0.7);
    {
      vec2 hc = floor(p / vec2(26.0, 26.0));
      float hsh = hash21(hc + 91.0);
      float band = smoothstep(2.0, 6.0, hgt) * (1.0 - smoothstep(30.0, 60.0, hgt)) * step(2500.0, length(p - vec2(400.0, 500.0))) * (1.0 - urban);
      // far off a cell-by-cell pattern only aliases: blend over to the smooth density of houses (strung in hamlets)
      float dens = smoothstep(0.42, 0.72, vnoise(p * 0.0065 + 13.0)) * smoothstep(0.5, 0.7, fbm3(p * 0.0008 + 13.0) + 0.2);
      float home = mix(step(0.55, hsh), 0.55, smoothstep(6.0, 18.0, mpp)) * band * dens;
      // sub-pixel at range: the average of white siding, roofs and clearing, a lighter, warmer speckle
      vec3 homeC = mix(vec3(0.22, 0.21, 0.19), vec3(0.32, 0.30, 0.27), hash21(hc + 7.0));
      col = mix(col, homeC, home * smoothstep(3.0, 12.0, mpp) * 0.75);
    }
    col = mix(shore, col, smoothstep(1.0, 5.0 + farS, hgt));
    col = mix(vec3(0.02, 0.04, 0.045), col, smoothstep(-6.0, 0.5, hgt));
    // the waterfront promenade: stone pavers in a running bond, darker bands every few metres
    float prom = step(p.x, -11.4) * smoothstep(-36.5, -35.5, p.x) * step(-1012.0, p.y) * step(p.y, 1740.0) * smoothstep(1.0, 2.0, hgt);
    if (prom > 0.0) {
      vec2 pq = vec2(p.x + 0.45 * step(0.5, fract(p.y / 1.8)), p.y);
      float pj = max(lineAA(abs(fract(pq.x / 0.9 + 0.5) - 0.5) * 0.9, 0.011, fwidth(p.x) + 1e-5), lineAA(abs(fract(pq.y / 0.9 + 0.5) - 0.5) * 0.9, 0.011, fwidth(p.y) + 1e-5));
      vec2 pcid = floor(pq / 0.9);
      // darker granite bands, but only some of them, and soft: from the air a regular comb of stripes reads as a texture
      float band = smoothstep(0.42, 0.46, abs(fract(p.y / 7.2) - 0.5)) * step(0.55, hash11(floor(p.y / 7.2) + 3.0));
      pj *= smoothstep(140.0, 25.0, camD);
      vec3 pvN = vec3(0.0, 0.0, 1.0); float pvR = 0.8;
      vec3 pv = paverStone(p, pcid, (fract(pq / 0.9) - 0.5) * 0.9, length(fwidth(p)), pj, pvN, pvR) * mix(1.0, 0.75, band) * (0.8 + 0.4 * concT);
      nOff += vec3(hash21(pcid + 19.1) - 0.5, 0.0, hash21(pcid + 31.7) - 0.5) * 0.05 * (1.0 - pj) * prom * smoothstep(60.0, 10.0, camD);
      // weathering at street scale: damp patches and sun-bleached stretches, so the long promenade is not one flat grey
      pv *= 0.88 + 0.24 * vnoise(p * vec2(0.09, 0.03) + 4.0);
      pv *= mix(0.7, 1.0, smoothstep(-35.5, -33.5, p.x));                 // damp edge at the seawall
      float fwP = fwidth(p.x) + 1e-5;
      // the two-way bike path on the city side: dark asphalt, white edge lines, a dashed centre line
      float bl = smoothstep(-15.9 - fwP, -15.9 + fwP, p.x) * (1.0 - smoothstep(-12.3 - fwP, -12.3 + fwP, p.x));
      if (bl > 0.0) {
        // fine-graded asphalt: pale stones of its aggregate showing where tyres have worn the binder (the two wheel
        // lines of each direction), crack sealant here and there, and the odd green-painted conflict zone at a driveway
        float bfw = length(fwidth(p)), bgK = 1.0 - smoothstep(0.006, 0.03, bfw);
        vec3 bc = vec3(0.112, 0.113, 0.116) * (0.8 + 0.4 * concT) * (0.9 + 0.2 * vnoise(p * 0.4));
        float bwear = exp(-pow((abs(p.x + 14.1) - 0.9) / 0.35, 2.0));
        bc *= 1.0 + 0.22 * bwear;
        bc *= mix(1.0, 0.86 + 0.28 * (vnoise(p * 61.0) * 0.6 + vnoise(p * 23.0) * 0.4), bgK);
        bc += vec3(0.05) * step(0.8, vnoise(p * 57.0 + 5.0)) * bgK * (0.4 + 0.6 * bwear);
        float bsn = vnoise(vec2(p.x * 1.7, p.y * 0.09) + vec2(vnoise(p * 2.3) * 0.4, 0.0));
        bc *= 1.0 - 0.5 * (1.0 - smoothstep(0.01, 0.01 + fwidth(bsn) * 1.2, abs(bsn - 0.5))) * smoothstep(0.55, 0.7, vnoise(p * 0.06 + 4.0)) * smoothstep(60.0, 10.0, camD);
        // tone at the scale of a few metres (resurfaced runs, sun-bleached stretches), grit gathered along both edges,
        // and rectangular cut-and-patch repairs in newer, darker asphalt with a sealed seam round them
        bc *= 0.84 + 0.32 * fbm(p * vec2(0.45, 0.12) + 21.0);
        float bEdge = max(min(p.x + 15.9, -12.3 - p.x), 0.0);           // (outside the lane, where a far pixel's footprint reaches, it must not go negative)
        bc *= 1.0 - 0.22 * exp(-bEdge / 0.22) * (0.6 + 0.4 * vnoise(p * vec2(3.0, 0.7)));
        float pcell = floor(p.y / 23.0), ph1 = hash11(pcell + 41.0), ph2 = hash11(pcell + 57.0);
        float pyc = mod(p.y, 23.0) - (5.0 + 13.0 * ph2), plen = 0.8 + 1.6 * hash11(pcell + 63.0);
        float pxc = p.x + (ph1 > 0.5 ? 13.2 : 15.0), pw2 = ph1 > 0.8 ? 1.75 : 0.85;
        if (ph1 > 0.5) pxc = p.x + 14.1 + (ph1 > 0.8 ? 0.0 : (ph2 > 0.5 ? 0.85 : -0.85));
        float pd = max(abs(pyc) - plen, abs(pxc) - pw2);
        float pIn = step(0.45, hash11(pcell + 71.0)) * (1.0 - smoothstep(-fwP, fwP, pd));
        bc = mix(bc, bc * vec3(0.62, 0.63, 0.66), pIn);
        bc *= 1.0 - 0.4 * step(0.45, hash11(pcell + 71.0)) * (1.0 - smoothstep(0.0, 0.035 + fwP, abs(pd))) * smoothstep(80.0, 15.0, camD);
        float gz = step(0.82, hash11(floor(p.y / 40.0) + 7.0)) * step(abs(mod(p.y, 40.0) - 20.0), 4.0);
        bc = mix(bc, vec3(0.06, 0.20, 0.10) * (0.75 + 0.4 * vnoise(p * 3.0)) * (0.8 + 0.4 * concT), gz * 0.9);
        float ln = max(max(lineAA(abs(p.x + 15.65), 0.07, fwP), lineAA(abs(p.x + 12.55), 0.07, fwP)), lineAA(abs(p.x + 14.1), 0.06, fwP) * step(0.55, fract(p.y / 4.5)));
        // the paint is worn: tyres scuff it through to the asphalt in patches, and up close it flakes
        float lnW = smoothstep(0.60, 0.70, vnoise(vec2(p.x * 3.0, p.y * 0.35) + 13.0) * 0.75 + vnoise(p * vec2(9.0, 2.2)) * 0.25) * 0.8;
        lnW = max(lnW, step(0.70, vnoise(p * 18.0 + 3.0)) * 0.7 * bgK * step(0.5, vnoise(vec2(p.x, p.y * 0.3) + 8.0)));
        ln *= 1.0 - lnW * (1.0 - pIn);
        ln *= 1.0 - pIn * 0.9;                                                              // and a patch is not repainted
        bc = mix(bc, vec3(0.62, 0.62, 0.60) * (0.8 + 0.3 * concT), ln * smoothstep(400.0, 120.0, camD));
        pv = mix(pv, bc, bl);
      }
      // planting beds under a row of street trees (the same layout drives the trees in foliage.js)
      float bz = mod(p.y - 3.0, 30.0);
      float bc6 = p.y - bz + 6.0;                                                         // the bed's centre: beds are kept or dropped whole
      float shopGap = 1.0${SHOPS.map((s) => ` * step(16.0, abs(bc6 - ${s.z.toFixed(1)}))`).join('')};
      vec2 bd = vec2(min(p.x + 20.8, -18.2 - p.x), min(bz, 12.0 - bz));                  // distance inside the bed
      float bedOut = min(bd.x, bd.y);
      if (bedOut > -0.3 && shopGap > 0.0) {
        float curb = smoothstep(-0.3 - fwP, -0.3 + fwP, bedOut) * (1.0 - smoothstep(-fwP, fwP, bedOut));
        float soil = smoothstep(-fwP, fwP, bedOut);
        float gc = smoothstep(0.35, 0.7, vnoise(p * 1.3) * 0.7 + vnoise(p * 5.0) * 0.3);
        vec3 bedC = mix(vec3(0.075, 0.055, 0.04), vec3(0.06, 0.10, 0.035) * (0.8 + 0.4 * vnoise(p * 9.0)), gc);
        pv = mix(pv, vec3(0.40, 0.39, 0.37) * (0.8 + 0.3 * concT), curb);
        pv = mix(pv, bedC * (0.8 + 0.4 * concT), soil);
      }
      col = mix(col, pv, prom); rough = mix(rough, pvR, prom); wetAmt = max(wetAmt, 0.8 * prom);
    }
    // close up: turf where it is green, gravel and packed earth where it is not
    float veg = smoothstep(0.0, 0.025, col.g - col.r) * smoothstep(0.5, 2.5, hgt) * (1.0 - prom);
    col *= mix(0.55 + 0.9 * mix(concT, grassT, veg), 1.0, prom);
    slope = mix(vec2(dgx.g, dgz.g) * 0.9, vec2(dgx.b, dgz.b) * 2.2, veg);
    rough = 0.95;
    // far-off neighbourhoods light up at night
    // street lamps along the suburban grid: small warm pools, one every forty metres
    float fw = fwidth(p.x) + fwidth(p.y);
    float la = abs(fract(p.y / 40.0) - 0.5) * 40.0, lb = abs(fract(p.x / 40.0) - 0.5) * 40.0;
    float spark = max(exp(-(ax2 * ax2 + la * la) / 16.0), exp(-(sz2 * sz2 + lb * lb) / 16.0));
    // and a lit window or porch on some lots
    spark = max(spark, 0.8 * step(0.55, hash21(lc + 9.0)) * exp(-dot(lf - 0.18, lf - 0.18) * lotS.x * lotS.x / 14.0) * step(9.0, rd2)
                     * smoothstep(300.0, 700.0, camD));          // a stand-in for far-off houses: near, the real houses' own windows light up
    float lights = mix(spark, 0.042, smoothstep(5.0, 38.0, fw)) * (0.10 + urban * 1.3) * smoothstep(1.0, 6.0, hgt);
    emis += mix(vec3(1.0, 0.64, 0.30), vec3(1.0, 0.82, 0.6), hash21(lc + 3.0) * 0.6) * lights * uNight * 0.55 * smoothstep(0.03, 0.22, -normalize(vWPos - cameraPosition).y);
  }

  // ---------- wetness ----------
  float wet = uWet * wetAmt;
  // standing water only once it has rained: on a dry day (uWet at its 0.35 floor) the puddle mask left the same fbm
  // blobs half-glossy (roughness ~0.6), and they read from the car as pale sheen worms and dark smears across the lanes.
  // Dry, those hollows are just a shade darker where the last rain is still drying out of them
  float damp = pud * wetAmt * (1.0 - smoothstep(0.45, 0.8, uWet));
  pud *= uWet * wetAmt;
  pud = clamp(pud * (0.6 + 0.9 * uWet), 0.0, 1.0) * smoothstep(0.38, 0.7, uWet);
  col *= 1.0 - 0.38 * wet - 0.22 * pud - 0.12 * damp;
  // pale concrete soaks much darker than asphalt does, so a rain-wet walk is no longer a bright cream ribbon
  col *= 1.0 - 0.45 * soak * smoothstep(0.5, 0.95, uWet);
  rough = mix(rough, 0.34, wet * 0.75);
  rough = mix(rough, 0.035, pud);
  bump *= 1.0 - pud;
  // rain rings on standing water
  float ripple = 0.0;
  if (uRain > 0.01 && camD < 90.0) {
    vec2 rc = floor(p * 1.4); vec2 rf = fract(p * 1.4) - 0.5;
    float ph = fract(uTime * 1.3 + hash21(rc) * 7.0);
    ripple = sin((length(rf) - ph * 0.5) * 60.0) * smoothstep(0.5, 0.0, abs(length(rf) - ph * 0.5) * 8.0) * (1.0 - ph) * uRain;
  }
  vec3 wn = normalize(vWNrm + nOff + vec3(bump * 0.12, 0.0, (n2 - 0.5) * bump * 0.2) + vec3(ripple * 0.10 * pud, 0.0, 0.0) - vec3(slope.x, 0.0, slope.y) * (1.0 - pud));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  diffuseColor.rgb = col;
  // lakes are water: smooth, level, and they mirror the sky
  if (lakeM > 0.0) { rough = mix(rough, 0.05, lakeM); normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), lakeM)); }
  roughnessFactor = rough;
  // the environment is sky only, but a street's low horizon is houses, trees and parked cars: a wet road or a puddle
  // at a glancing angle mirrors them, not the bright band of overcast at the horizon (which laid a white sheet down
  // the road in the rain). Hold the near-horizontal reflections down, raggedly, as a broken roadside skyline would
  {
    vec3 rgv = reflect(normalize(vWPos - cameraPosition), wn);
    float skyl = 0.06 + 0.10 * vnoise(vec2(atan(rgv.z, rgv.x) * 7.0, 5.0)) * vnoise(vec2(atan(rgv.z, rgv.x) * 23.0, 9.0) + p * 0.01);
    float lowR = smoothstep(skyl + 0.04, skyl - 0.04, rgv.y) * (1.0 - lakeM);
    gEnvOcc = min(gEnvOcc, mix(1.0, 0.35, lowR * clamp(max(wet, pud) * 1.3, 0.0, 1.0)));
  }

  // ---------- street lamps: light pools + mirror reflections on wet ground ----------
  if (uNight > 0.01 && grid) {
    vec3 lampCol = vec3(1.0, 0.70, 0.38);
    float d2 = lampDist2(p);
    // a point source 8.6 m up: irradiance falls as cos^3 over the distance squared, so the pool is bright under the
    // head, still lights the lanes between lamps, and fades on the far kerb
    float hh2 = LAMP.y * LAMP.y, pool = hh2 * LAMP.y / pow(hh2 + d2, 1.5);
    // a cobra head has a house-side shield: it throws its light along the street and onto the sidewalk, and hardly
    // anything past the back of the walk, so banks, lawns and yards behind it fall away into the dark
    // (the cut-off starts just behind the pole, 8.7 m out: the back of the walk is in the head's own shadow, and the
    // rockery or bank behind it gets only stray light, not the daylight-bright wash it got when the fall began at 12.5 m)
    pool *= mix(1.0, 0.10, smoothstep(9.5, 14.0, dRoad + 1.5 * (vnoise(p * 0.3) - 0.5)));
    // (plus the light the pool's own neighbours add: a downtown street is lit from both kerbs, so the lanes between the
    // heads never fall to black, they read as an orange-grey wash)
    emis += col * lampCol * (pool * 4.6 + 0.75 * smoothstep(12.0, 6.0, dRoad) * step(-360.0, p.y)) * uNight;
    // storefront spill: each lit shop window throws a warm wash out across the sidewalk to the kerb, bay by bay (see
    // setStorefrontSpill); a closed shop, a stone bay or a garage door leaves its stretch of pavement to the street lamps
    float spill = texture2D(tSpill, (p - vec2(${SPILL.x0.toFixed(1)}, ${SPILL.z0.toFixed(1)})) / vec2(${SPILL.w.toFixed(1)}, ${SPILL.h.toFixed(1)})).r;
    float onWalk = smoothstep(7.7, 8.3, dRoad) * step(dRoad, 11.6);
    emis += col * vec3(1.0, 0.74, 0.46) * spill * uNight * (3.2 * onWalk + 0.45 * (1.0 - smoothstep(7.7, 8.3, dRoad)));   // and a little onto the parking lane
    vec3 vdir = normalize(vWPos - cameraPosition);
    float rnA = vnoise(p * 0.7 + 1.0) - 0.5, rnB = vnoise(p * 0.7 + 17.0) - 0.5;
    // long soft streak, broken into sparkle by the aggregate rather than into metre-wide blobs
    vec3 rn = normalize(vWNrm + vec3(rnA, 0.0, rnB) * mix(0.004, 0.002, pud) - vec3(slope.x, 0.0, slope.y) * 0.07 * (1.0 - pud));
    vec3 R = reflect(vdir, rn);
    // on a hill the lamps stand on the slope, not on this fragment's level: lift the lamp plane with the terrain
    // gradient (from the ground mesh normal), so a lamp on a climbing street still lands its streak under itself
    vec3 gn = normalize(vWNrm); vec2 tg = -gn.xz / max(gn.y, 0.3);
    float ry = R.y - dot(tg, R.xz);
    if (R.y > 0.02 && ry > 0.02) {
      float t = LAMP.y / ry;
      vec3 q = vWPos + R * t;
      // a wet road stretches each lamp into a streak running toward the eye: long along the view, narrow across it
      // each streak runs a long way down the view, further than half the 40 m between lamps: taking only the nearest
      // lamp cut every streak off square where the next lamp took over. Sum it with the lamps either side along the view
      bool aveO = ax < 13.0 && szd > 13.0, stO = szd < 13.0 && ax > 13.0;
      vec2 vh = normalize(vdir.xz + 1e-5);
      vec2 lc0 = lampVecOn(q.xz, p, aveO, stO);
      vec2 lc1 = lampVecOn(q.xz + vh * 22.0, p, aveO, stO) - vh * 22.0;
      vec2 lc2 = lampVecOn(q.xz - vh * 22.0, p, aveO, stO) + vh * 22.0;
      float sigA = 0.8 + t * mix(0.34, 0.20, pud), sigC = 0.20 + t * mix(0.010, 0.006, pud);
      float spec = 0.0;
      for (int li = 0; li < 3; li++) {
        vec2 ld = li == 0 ? lc0 : li == 1 ? lc1 : lc2;
        bool dup = (li > 0 && dot(ld - lc0, ld - lc0) < 1.0) || (li == 2 && dot(ld - lc1, ld - lc1) < 1.0);
        if (dup || ld.x > 5e3) continue;
        float lAl = dot(ld, vh), lAc = ld.x * vh.y - ld.y * vh.x;
        spec += exp(-0.5 * (lAl * lAl / (sigA * sigA) + lAc * lAc / (sigC * sigC)));
      }
      if (min(ax, szd) > 13.0) spec = 0.0;
      spec /= 1.0 + t * t * 0.0004;
      spec *= 0.55 + 0.9 * aggT * (1.0 - pud);
      // the parked or driven car stands in front of the lamps behind it: its body blocks their streaks
      {
        vec3 co = vWPos - vec3(uCar.x, uCar.y + 0.72, uCar.z);
        vec2 cf = vec2(cos(uCar.w), -sin(uCar.w)), cs = vec2(-cf.y, cf.x);
        vec3 lo3 = vec3(dot(co.xz, cs) / 2.45, co.y / 0.78, dot(co.xz, cf) / 1.05);   // cs runs along the car, cf across it
        vec3 ld3 = vec3(dot(R.xz, cs) / 2.45, R.y / 0.78, dot(R.xz, cf) / 1.05);
        float ca = dot(ld3, ld3), cb = dot(lo3, ld3), cc = dot(lo3, lo3) - 1.0;
        float disc = cb * cb - ca * cc;
        float s1 = (-cb - sqrt(max(disc, 0.0))) / ca;
        spec *= 1.0 - step(0.0, disc) * step(0.0, s1) * step(s1, t) * smoothstep(0.0, 0.08, disc / (ca * ca));
      }         // the stones of the asphalt glint, a puddle is a clean mirror
      float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-vdir, rn), 0.0), 5.0);
      // even dry, worn asphalt is glossy at a grazing angle: its polished stones lay a dull amber sheen down the lane
      emis += lampCol * spec * fres * 0.9 * (1.0 - clamp(wet * 2.0, 0.0, 1.0)) * step(dRoad, 8.0) * uNight;
      emis += lampCol * spec * fres * (wet * 0.55 + pud * 1.5) * 11.0 * (0.12 + 0.88 * smoothstep(0.4, 0.85, uWet)) * uNight * (0.75 + 0.5 * n2);
    }
  }
  // the car's tail lights spill red onto the road behind it after dark (and a little under the rear bumper)
  if (uNight > 0.01 || uBrake > 0.01) {
    vec3 tco = vWPos - uCar.xyz;
    vec2 tcs = vec2(sin(uCar.w), cos(uCar.w)), tcf = vec2(tcs.y, -tcs.x);
    float behind = -dot(tco.xz, tcs) - 2.2, tac = dot(tco.xz, tcf);
    float tg = smoothstep(-0.4, 0.5, behind) * exp(-max(behind, 0.0) / 1.7) * exp(-tac * tac / 1.2) * step(abs(tco.y), 1.5);
    emis += (col * 1.7 + vec3(0.012)) * vec3(1.0, 0.07, 0.03) * tg * (uNight + uBrake * (0.2 + 0.9 * uNight)) * (1.0 + 2.0 * max(wetAmt, pud) * uWet);
  }
  totalEmissiveRadiance += emis;
  // mirror-like only once it has actually rained; a merely damp street keeps its soft sky reflection
  gSSR = max(clamp(wetAmt * step(0.9, wetAmt) * 0.30 + soak * 0.12 + pud * 0.62, 0.0, 0.92) * smoothstep(0.42, 0.9, uWet) * smoothstep(900.0, 250.0, camD), lakeM * 0.7);
}
`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
