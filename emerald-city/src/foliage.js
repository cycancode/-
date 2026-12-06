// Trees built the way games build them: real trunks and limbs, crowns made of alpha-tested
// cards carrying procedurally painted leaf clusters and fir fronds.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MB, rng, lerp, smoothstep, splitInstanced } from './util.js';
import { suburbFree, canopyFree, eastAt, lotFree, inBellevueCore, hamletTrees } from './suburbs.js';
import { H, aveX, stZ, N_AVE, N_ST, inPark, inGrid, insideCollider, addTrunk, PARK, NEEDLE, SHOPS, WORLD_GLSL } from './world.js';
import { createWildwood } from './wildwood.js';
import { createFerns } from './ferns.js';
import { patch, U } from './atmosphere.js';
import { groundMeshH } from './ground.js';
import { nearShadowPool } from './shadowpool.js';

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.generateMipmaps = true;
  return t;
}
function leafTexture() {
  // 512 px so a leaf seen from under its own tree still has an edge, a stalk and a vein, not a dozen blurred texels
  return canvasTex(512, 512, (g, S) => {
    const R = rng(11), k = S / 256;
    // the leaves hang in sprays off their twigs, with daylight between the sprays: a card packed edge to edge with
    // leaves read as a solid disc, and a crown built of them as a ball of crumpled paper with no sky through it
    const sprays = [];
    for (let i = 0; i < 10; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * S * 0.33; sprays.push([S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r * 0.94, (0.075 + R() * 0.05) * S]); }
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 88; i++) {
      let x, y;
      if (R() < 0.12) { const a = R() * 6.283, r = Math.pow(R(), 0.62) * S * 0.44; x = S / 2 + Math.cos(a) * r; y = S / 2 + Math.sin(a) * r * 0.94; }
      else { const sp = sprays[Math.floor(R() * sprays.length)], a = R() * 6.283, r = Math.sqrt(R()) * sp[2]; x = sp[0] + Math.cos(a) * r; y = sp[1] + Math.sin(a) * r; }
      const size = (9 + R() * 8) * k, lum = [8, 14, 21][pass] + R() * 7, hue = 84 + R() * 30;
      g.save(); g.translate(x, y); g.rotate(R() * 6.283);
      // a leaf: pointed tip, a slightly serrated, asymmetric blade, lighter towards the tip, and a stalk
      const lg = g.createLinearGradient(-size, 0, size, 0);
      lg.addColorStop(0, `hsl(${hue},${30 + R() * 16}%,${lum * 0.85}%)`); lg.addColorStop(1, `hsl(${hue - 4},${34 + R() * 16}%,${lum * 1.15}%)`);
      g.fillStyle = lg;
      const w1 = 0.56 + R() * 0.12, w2 = 0.56 + R() * 0.12;
      g.beginPath(); g.moveTo(-size, 0);
      g.bezierCurveTo(-size * 0.4, -size * w1, size * 0.45, -size * w1 * 0.8, size, 0);
      g.bezierCurveTo(size * 0.45, size * w2 * 0.8, -size * 0.4, size * w2, -size, 0); g.fill();
      g.strokeStyle = `hsla(${hue + 8},35%,${lum + 11}%,0.55)`; g.lineWidth = 0.9 * k;
      g.beginPath(); g.moveTo(-size * 1.25, 0); g.lineTo(size * 0.9, 0); g.stroke();
      g.lineWidth = 0.5 * k; g.beginPath();
      for (let v = -0.5; v <= 0.55; v += 0.27) { g.moveTo(size * v, 0); g.lineTo(size * (v + 0.22), -size * 0.3); g.moveTo(size * v, 0); g.lineTo(size * (v + 0.22), size * 0.3); }
      g.stroke();
      g.restore();
    }
  });
}
function firTexture() {
  // left half: whole-tree silhouette; right half: a single frond, stem running bottom to top
  return canvasTex(512, 512, (g0) => {
    const R = rng(23);
    // drawn in 256-px units on a 512-px canvas, so a frond seen from under the tree keeps its needles
    const g = g0; g.scale(2, 2);
    const needle = (x, y, ang, len, lum) => { g.strokeStyle = `hsl(${138 + R() * 26},${30 + R() * 16}%,${lum}%)`; g.lineWidth = 1.5 + R() * 1.3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke(); };
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 2300; i++) {
      const t = Math.pow(R(), 0.8), y = 6 + t * 246, layer = (t * 15) % 1;
      const w = (4 + t * 58) * (0.55 + 0.45 * layer), side = R() < 0.5 ? -1 : 1, u = Math.pow(R(), 0.7);
      const x = 64 + side * u * w, droop = 0.25 + u * 0.5;
      needle(x, y + u * 7, side > 0 ? droop : Math.PI - droop, 5 + R() * 6, (pass ? 13 : 7) + R() * 7 - u * 3);
    }
    g.fillStyle = '#1c130c'; g.fillRect(62, 226, 4, 30);
    // frond: a stem with side twigs angled toward the tip, needles in two rows along every twig (dark at the
    // base, lighter at the point), pale new growth at the twig ends, and daylight between the twigs
    const stemTop = 12, stemBot = 256;
    g.lineCap = 'round';
    g.strokeStyle = '#2b2015'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(192, stemBot); g.lineTo(192, stemTop); g.stroke();
    // irregular on purpose: twigs curve, vary in length and spacing, a few are broken off, and needles sit at
    // uneven angles with some missing, so a frond seen close up never reads as a printed herringbone
    const TW = 24, tw = [];
    for (let i = 0; i < TW; i++) for (const side of [-1, 1]) {
      const t = (i + 0.2 + R() * 0.6) / TW;
      const broken = R() < 0.08, len = (1 - t * 0.78) * 60 * (0.62 + R() * 0.55) * (broken ? 0.45 : 1);
      tw.push({ t, side, len, a: 0.98 - t * 0.25 + (R() - 0.5) * 0.4, bend: (R() - 0.3) * 0.5, seed: R() * 1e6, broken });
    }
    for (let pass = 0; pass < 2; pass++) for (const w of tw) {
      const { t, side, len } = w, y0 = stemBot - 6 - t * (stemBot - stemTop - 10);
      const RR = rng(Math.floor(w.seed) + pass * 7);
      // the twig curls along its length: heading at fraction s is a + bend*s
      const at = (sk) => { let x = 192, y = y0; const st = 8; for (let j = 0; j < st; j++) { const an = w.a + w.bend * (j + 0.5) / st * sk; x += side * Math.sin(an) * len * sk / st; y -= Math.cos(an) * len * sk / st; } return [x, y, w.a + w.bend * sk]; };
      if (pass === 0) { g.strokeStyle = '#2d2a16'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(192, y0); for (let j = 1; j <= 6; j++) { const [x, y] = at(j / 6); g.lineTo(x, y); } g.stroke(); }
      const n = Math.max(4, Math.floor(len / (2.0 + RR() * 0.8)));
      for (let k = 0; k < n; k++) {
        const sk = (k + 0.2 + RR() * 0.6) / n, [px, py, an] = at(sk), dx = side * Math.sin(an), dy = -Math.cos(an);
        const fresh = (w.broken ? 0 : smoothstep(0.7, 1.0, sk) * 0.8) + smoothstep(0.8, 1.0, t) * 0.5;
        for (const q of [-1, 1]) {
          if (RR() < 0.12) continue;
          const na = Math.atan2(dy, dx) + q * (0.8 + RR() * 0.55) * (1 - sk * 0.2), nl = (4.5 + RR() * 3.5) * (1 - sk * 0.35);
          const hue = 140 - fresh * 45 + RR() * 12, lum = (pass ? 15 : 9) + RR() * 7 + fresh * 14, sat = 30 + RR() * 14 + fresh * 18;
          const ex = px + Math.cos(na) * nl, ey = py + Math.sin(na) * nl;
          const gr = g.createLinearGradient(px, py, ex, ey);
          gr.addColorStop(0, `hsl(${hue},${sat}%,${lum * 0.7}%)`); gr.addColorStop(1, `hsl(${hue - 6},${sat + 6}%,${lum * 1.25}%)`);
          g.strokeStyle = gr; g.lineWidth = (pass ? 1.0 : 1.3) + RR() * 0.35; g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke();
        }
      }
    }
  });
}

function cardInto(mb, c, right, up, uv, nrm) {
  const p = (sx, sy) => [c[0] + right[0] * sx + up[0] * sy, c[1] + right[1] * sx + up[1] * sy, c[2] + right[2] * sx + up[2] * sy];
  const P = [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], U = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
  const ids = P.map((q, i) => { const n = nrm(q); return mb.v(q[0], q[1], q[2], n[0], n[1], n[2], U[i][0], U[i][1]); });
  mb.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
}
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function treeGeometries() {
  const R = rng(77);
  // ---------- broadleaf ----------
  const bark = new MB({ color: 3 }); bark.set('color', 0.085, 0.066, 0.052);
  // each limb starts a little inside its parent so no wedge of daylight shows at the joint; limbs get enough sides that
  // a bough a few metres off is round, not a strip of facets
  const limb = (a, b, r0, r1, seg = 7) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz) || 1, o = 0.06 / l; bark.tube([a[0] - dx * o, a[1] - dy * o, a[2] - dz * o], b, r0, seg, r1); };
  // root flare, then a trunk round enough to stand next to
  limb([0, -0.3, 0], [0.01, 0.28, 0], 0.40, 0.275, 16); limb([0.01, 0.28, 0], [0.06, 1.6, 0.02], 0.275, 0.2, 16); limb([0.06, 1.6, 0.02], [0.14, 3.5, -0.04], 0.2, 0.15, 14);
  const forks = [];
  // scaffold limbs leave the leader one at a time, spiralling round it at staggered heights (not all from one
  // crotch like a candelabra); each sweeps up steeply, then bends outward, and throws a side branch
  const axis = (y) => y < 3.5 ? [0.06 + (y - 1.6) / 1.9 * 0.08, y, 0.02 - (y - 1.6) / 1.9 * 0.06] : [0.14 + (y - 3.5) / 2.9 * 0.06, y, -0.04 + (y - 3.5) / 2.9 * 0.09];
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4 + R() * 0.5, h = i / 5, len = (2.6 + R() * 0.9) * (1.08 - h * 0.3), y0 = 2.55 + h * 2.6 + R() * 0.25;
    const ca = Math.cos(a), sa = Math.sin(a), r0 = 0.12 - h * 0.045;
    const b0 = axis(y0);
    const pt = (out, up) => [b0[0] + ca * out, b0[1] + up, b0[2] + sa * out];
    const bm = pt(len * 0.22, len * (0.42 - h * 0.1)), b1 = pt(len * 0.55, len * (0.68 - h * 0.12) + R() * 0.2);
    const b2 = pt(len * 0.98, len * (0.82 - h * 0.2) + 0.25 + R() * 0.3);
    limb(b0, bm, r0, r0 * 0.78, 11); limb(bm, b1, r0 * 0.78, r0 * 0.55, 10); limb(b1, b2, r0 * 0.55, 0.025, 8); forks.push(b1, b2);
    const a2 = a + (R() < 0.5 ? -1 : 1) * (0.7 + R() * 0.6), b3 = [b1[0] + Math.cos(a2) * 1.15, b1[1] + 0.75 + R() * 0.3, b1[2] + Math.sin(a2) * 1.15];
    const b3m = [(b1[0] + b3[0]) / 2 + Math.cos(a2) * 0.1, (b1[1] + b3[1]) / 2 + 0.12, (b1[2] + b3[2]) / 2 + Math.sin(a2) * 0.1];
    limb(b1, b3m, r0 * 0.42, r0 * 0.3, 8); limb(b3m, b3, r0 * 0.3, 0.015, 6); forks.push(b3);
    // and a few twigs off the outer half, into the leaf mass
    for (let k = 0; k < 2; k++) { const f = 0.6 + k * 0.25, q = [b1[0] + (b2[0] - b1[0]) * f, b1[1] + (b2[1] - b1[1]) * f, b1[2] + (b2[2] - b1[2]) * f], at = a + (k ? 1 : -1) * (0.9 + R() * 0.5);
      limb(q, [q[0] + Math.cos(at) * 0.7, q[1] + 0.45 + R() * 0.3, q[2] + Math.sin(at) * 0.7], 0.022, 0.008, 4); }
  }
  limb([0.14, 3.5, -0.04], [0.2, 6.4, 0.05], 0.13, 0.04, 11); forks.push([0.2, 6.4, 0.05]);
  const leaf = new MB({ color: 3 });
  // the crown is a handful of leaf masses, each borne on a limb tip, not one ball: every mass shades as its own
  // rounded form (normals blended between the mass and the whole crown), darkens underneath and inside, and
  // daylight shows between them, so the silhouette breaks up the way a real broadleaf's does
  const cc = [0.15, 6.0, 0], rad = [3.4, 2.8, 3.4];
  const clumps = [];
  for (let i = 0; i < 6; i++) { const t = forks[i * 3 + 1], o = norm([t[0] - cc[0], 0.0, t[2] - cc[2]]); clumps.push({ c: [t[0] + o[0] * 0.25, t[1] + 0.45, t[2] + o[2] * 0.25], r: 1.45 + R() * 0.45 }); }
  for (let i = 0; i < 6; i += 2) { const t = forks[i * 3 + 2]; clumps.push({ c: [t[0], t[1] + 0.35, t[2]], r: 1.05 + R() * 0.3 }); }
  clumps.push({ c: [0.2, 7.3, 0.05], r: 2.1 }, { c: [0.0 + (R() - 0.5), 8.7, (R() - 0.5)], r: 1.35 });
  const crownN = (q) => norm([(q[0] - cc[0]) / rad[0], (q[1] - cc[1] + 1.0) / rad[1], (q[2] - cc[2]) / rad[2]]);
  for (const k of clumps) {
    const kc = k.c, kr = k.r, tone = 0.9 + R() * 0.2;
    const nrm = (q) => { const a = norm([q[0] - kc[0], (q[1] - kc[1]) * 1.15 + 0.25, q[2] - kc[2]]), b = crownN(q); return norm([a[0] * 0.6 + b[0] * 0.4, a[1] * 0.6 + b[1] * 0.4, a[2] * 0.6 + b[2] * 0.4]); };
    const n = Math.round(6.5 * kr * kr);
    for (let i = 0; i < n; i++) {
      const th = R() * 6.283, ph = Math.acos(lerp(-0.6, 1, R())), r = lerp(0.3, 1.0, Math.pow(R(), 0.5)) * kr;
      const c = [kc[0] + Math.sin(ph) * Math.cos(th) * r, kc[1] + Math.cos(ph) * r * 0.82, kc[2] + Math.sin(ph) * Math.sin(th) * r];
      const d = norm([c[0] - kc[0] + (R() - 0.5) * 1.6, c[1] - kc[1] + (R() - 0.2) * 1.6, c[2] - kc[2] + (R() - 0.5) * 1.6]);
      const rt = norm(cross(d, [R() - 0.5, 1, R() - 0.5])), up = cross(rt, d), size = (0.8 + R() * 0.45) * Math.min(1, 0.55 + kr * 0.3);
      const relK = r / kr, under = Math.cos(ph), relC = Math.hypot((c[0] - cc[0]) / rad[0], (c[1] - cc[1]) / rad[1], (c[2] - cc[2]) / rad[2]);
      const sh = (0.5 + 0.5 * smoothstep(0.2, 0.95, relK)) * (0.62 + 0.38 * smoothstep(-0.7, 0.6, under)) * (0.7 + 0.3 * smoothstep(0.3, 1.0, relC)) * (0.68 + 0.32 * smoothstep(4.0, 8.8, c[1])) * tone * (0.9 + R() * 0.2) * 1.12;
      leaf.set('color', sh, sh, sh);
      cardInto(leaf, c, rt.map((v) => v * size), up.map((v) => v * size), [0, 0, 1, 1], nrm);
    }
  }
  // ---------- fir ----------
  const fbark = new MB({ color: 3 }); fbark.set('color', 0.075, 0.055, 0.045);
  fbark.tube([0, -0.4, 0], [0, 0.5, 0], 0.50, 14, 0.36); fbark.tube([0, 0.5, 0], [0, 9, 0], 0.36, 14, 0.22); fbark.tube([0, 9, 0], [0, 21.5, 0], 0.22, 6, 0.03);
  const fir = new MB({ color: 3 });
  const TOP = 22.2;
  const firN = (q) => norm([q[0] * 1.0, 1.4 + (q[1] - 12) * 0.03, q[2] * 1.0]);
  for (let k = 0; k < 3; k++) {                                   // whole-tree silhouette cards
    const a = k / 3 * Math.PI + 0.3, rt = [Math.cos(a) * 4.3, 0, Math.sin(a) * 4.3];     // a little inside the limbs, so they draw the outline
    fir.set('color', 0.8, 0.8, 0.8);
    cardInto(fir, [0, 2.6 + (TOP - 2.6) / 2, 0], rt, [0, (TOP - 2.6) / 2, 0], [0, 0, 0.5, 1], firN);
  }
  // a Douglas fir is not a stacked Christmas tree: whorls at uneven heights, limbs of very different length (some
  // broken short, a few reaching well past the rest), gaps where the sky shows through, and every limb sags from the
  // trunk and then sweeps its tip back up
  // (dense enough that, from under the tree or beside it once the silhouette cards have faded, it is a crown of
  // boughs and not a pole hung with a few fronds)
  const tiers = 26;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), y = lerp(3.4, 20.8, f) + (R() - 0.5) * 0.5 * (1 - f), len = lerp(5.2, 0.8, Math.pow(f, 0.85)), n = f > 0.8 ? 5 : 7;
    const tierK = 0.8 + R() * 0.4;                                   // whole whorls longer or shorter: a lumpy profile
    for (let b = 0; b < n; b++) {
      if (f < 0.85 && R() < 0.08) continue;                          // a gap
      const a = b / n * 6.283 + t * 1.3 + (R() - 0.5) * 0.9, droop = lerp(0.45, 0.12, f) + R() * 0.14;
      const r = R(), L = len * tierK * (r < 0.15 ? 0.45 + R() * 0.2 : r > 0.88 ? 1.25 + R() * 0.25 : 0.75 + R() * 0.35);
      const tilt = (b % 2 ? 1 : -1) * (0.45 + R() * 0.35), sh = (0.55 + 0.45 * f) * (0.85 + R() * 0.3);
      const card = (c0, dir, L2, wK) => {
        let side = norm(cross(dir, [0, 1, 0])); const upv = cross(side, dir);
        side = [side[0] * Math.cos(tilt) + upv[0] * Math.sin(tilt), side[1] * Math.cos(tilt) + upv[1] * Math.sin(tilt), side[2] * Math.cos(tilt) + upv[2] * Math.sin(tilt)];
        fir.set('color', sh, sh, sh);
        cardInto(fir, [c0[0] + dir[0] * L2 * 0.5, c0[1] + dir[1] * L2 * 0.5, c0[2] + dir[2] * L2 * 0.5], side.map((v) => v * L * wK), dir.map((v) => v * L2 * 0.5), [0.5, 0, 1, 1], firN);
      };
      const d1 = norm([Math.cos(a), -droop, Math.sin(a)]);
      if (L < 2.2) { card([0, y, 0], d1, L, 0.42); continue; }
      // inner two thirds sag, the outer third turns up
      const L1 = L * 0.62, L2 = L * 0.45, mid = [d1[0] * L1 * 0.92, y + d1[1] * L1 * 0.92, d1[2] * L1 * 0.92];
      card([0, y, 0], d1, L1, 0.40);
      card(mid, norm([Math.cos(a), 0.10 + R() * 0.18 - droop * 0.2, Math.sin(a)]), L2, 0.26);
      // and the sprays that hang off the bough's middle, sideways and down: they fill the crown in from below
      if (L > 3.0) { const sa = a + (R() < 0.5 ? 0.5 : -0.5); card([d1[0] * L1 * 0.45, y + d1[1] * L1 * 0.45, d1[2] * L1 * 0.45], norm([Math.cos(sa), -0.55 - R() * 0.3, Math.sin(sa)]), L * 0.38, 0.3); }
    }
  }
  return { bark: bark.build(), leaf: leaf.build(), fbark: fbark.build(), fir: fir.build() };
}

const WIND = /* glsl */ `
  #ifdef USE_INSTANCING
    float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
  #else
    float ph = 0.0;
  #endif
  float sway = smoothstep(1.5, 9.0, transformed.y);
  transformed.x += (sin(uTime * 1.25 + ph) * 0.11 + sin(uTime * 3.3 + ph * 1.7 + transformed.y * 0.8) * 0.035) * sway;
  transformed.z += cos(uTime * 1.05 + ph * 1.3) * 0.09 * sway;`;


// street lamps light the crowns and trunks near them at night (same lattice the lamps are placed on)
const TREE_LAMP = WORLD_GLSL + /* glsl */ `
varying float vTreeBase;
float treeLamp(vec3 w, float gy){
  vec2 q = w.xz; if (!inGridW(q)) return 0.0;
  float kx = floor(q.x / 100.0 + 0.5), sx = q.x - kx * 100.0 < 0.0 ? -1.0 : 1.0;
  vec2 la = vec2(kx * 100.0 + sx * LAMP.x, 20.0 + 40.0 * floor((q.y - 20.0) / 40.0 + 0.5));
  float kz = floor((q.y - ST_Z0) / 120.0 + 0.5), zc = ST_Z0 + kz * 120.0, sz = q.y - zc < 0.0 ? -1.0 : 1.0;
  vec2 lb = vec2(25.0 + 50.0 * floor((q.x - 25.0) / 50.0 + 0.5), zc + sz * LAMP.x);
  float hy = w.y - gy - LAMP.y + 1.0;
  return exp(-length(vec3(q - la, hy)) / 5.0) + exp(-length(vec3(q - lb, hy)) / 5.0);
}
`;
const TREE_BASE_V = `
  #ifdef USE_INSTANCING
    vTreeBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
  #else
    vTreeBase = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
  #endif`;
const TREE_LAMP_FRAG = `totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.78, 0.5) * uNight * (1.6 * treeLamp(vWPos, vTreeBase) + 0.05 + (inGridW(vWPos.xz) ? 0.22 * exp(-(vWPos.y - vTreeBase) / 4.0) : 0.0));   // + lit pavement bouncing up into the crown`;

// a trunk or crown between the follow camera and what it follows is screened open (a stable dither, thinning to
// nothing on the line of sight), instead of the camera jumping in front of every tree
const SEE_THROUGH = `
  if (uSeeT.w > 0.5) {
    // a window that widens toward the hero and is taller than wide, so the whole body shows, not just the head;
    // fully open in the middle (no leftover dots) and only dithered along its soft rim
    vec3 sa = cameraPosition, sb = uSeeT.xyz - sa; float st = clamp(dot(vWPos - sa, sb) / max(dot(sb, sb), 1e-4), 0.0, 1.0);
    vec3 sdv = vWPos - sa - sb * st; sdv.y *= sdv.y > 0.0 ? 1.5 : 0.6;   // the hero hangs below the look-at point
    float sd = length(sdv), srad = mix(0.3, 0.95, st);
    // (the dithered rim narrows toward the camera: a fixed 0.22 m right in front of the lens is a band across a third
    // of the screen, and a trunk beside the camera turned into a wall of dots)
    // and never wider than a couple of pixels on screen: a trunk a few metres off the lens took even a 9 cm rim as a
    // band of checkerboard dots tens of pixels wide
    float srim = min(0.03 + 0.19 * st, 2.5 * fwidth(sd) + 1e-4);
    float occ = (1.0 - smoothstep(srad, srad + srim, sd)) * (1.0 - smoothstep(0.9, 0.98, st));
    float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (dith < occ * 1.02) discard;
  }`;
export function treeMaterials() {
  const mk = (map, tone) => {
    const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.36, side: THREE.DoubleSide, vertexColors: true, roughness: 0.82, metalness: 0 });
    m.alphaToCoverage = true;
    return patch(m, {
      vertBegin: WIND + `\n transformed += normal * sin(uTime * 2.3 + position.x * 3.0 + position.y * 2.0 + ph) * 0.05;`,
      frag: /* glsl */ `
        // living foliage is an olive, part-grey green, not a pure one: pull the paint toward its own grey and warm it
        { float lumF = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          // ...but autumn crowns (orange, red, gold) keep their colour: greyed, they only read as dead
          float warmF = smoothstep(1.0, 1.35, diffuseColor.r / max(diffuseColor.g, 1e-3));
          diffuseColor.rgb = mix(vec3(lumF), diffuseColor.rgb, mix(${tone < 0.4 ? '0.78' : '0.58'}, 1.08, warmF)) * mix(vec3(1.1, 1.0, 1.0), vec3(1.05, 0.98, 0.9), warmF) + vec3(0.0, 0.0, lumF * 0.12 * (1.0 - warmF)); }
        ${tone < 0.4 ? `
        // a Douglas fir is dark, but not a black cut-out against a sunlit lawn: its needles are a deep blue-green
        // that the sun picks out, lighter toward the outer tips of each bough where the new growth is
        diffuseColor.rgb *= vec3(1.30, 1.40, 1.38) * (1.0 + 0.25 * smoothstep(0.55, 0.95, vMapUv.y) * step(0.5, vMapUv.x));` : ''}
        normal = normalize(vNormal);                       // crown-shaped normals on both faces: soft, volumetric shading
        vec3 vd = normalize(vWPos - cameraPosition);
        float back = pow(max(dot(vd, uLightDir), 0.0), 2.5);
        totalEmissiveRadiance += diffuseColor.rgb * uLightCol * back * ${tone.toFixed(2)};
        // looking up into a crown: daylight comes through the leaves as a warm yellow-green, so an underside is
        // never a black slab (strongest toward the sun, but the open sky alone lights it too)
        float upv = smoothstep(0.0, 0.5, vd.y) * mix(0.3, 1.0, smoothstep(50.0, 10.0, length(vWPos - cameraPosition)));
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 1.08, 0.62) * upv * uLightCol * (0.55 + 1.2 * pow(max(dot(vd, uLightDir), 0.0), 2.0)) * (1.0 - uNight);
        diffuseColor.rgb *= 0.86 + 0.28 * vnoise(vWPos.xz * 0.6 + vWPos.y * 0.4);
        gAmbOcc = 0.8; gEnvOcc = 0.25;
        ${tone < 0.4 ? '' : `
        // the shadow map darkens a broadleaf crown by its own cards, outer leaves and all, so a tree in full sun went a
        // dull grey-green from above. The sunward side of the crown (its crown-shaped normal facing the sun) gets back
        // the light its outermost leaves catch and scatter, warm and yellow-green; the far side stays in shade
        {
          vec3 Lv = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
          float sunF = smoothstep(0.0, 0.8, dot(normal, Lv));
          totalEmissiveRadiance += diffuseColor.rgb * uLightCol * vec3(1.0, 1.04, 0.80) * sunF * 0.32 * (1.0 - uNight);
        }`}
        ${tone < 0.4 ? `
        // a fir frond is arched across its width and its twigs stand off the stem: tilt the shading normal with
        // that shape (and a little with each twig), so one side of a bough catches the sun and the other falls away
        if (vMapUv.x > 0.5) {
          float fu = (vMapUv.x - 0.75) * 4.0;
          float fh = (1.0 - fu * fu) * 0.22 + (sampledDiffuseColor.g - 0.1) * 0.05;
          normal = bumpN(normal, -vViewPosition, fh * smoothstep(40.0, 8.0, length(vWPos - cameraPosition)), 1.0);
          gAmbOcc = mix(0.55, 0.9, 1.0 - abs(fu));
        }` : ''}
        // the camera never looks through a wall of leaves: within three metres they thin out (alpha to coverage),
        // and a fir's flat whole-tree cards give way to its fronds before they are close enough to look like cards
        {
          float cdist = length(vWPos - cameraPosition);
          float fadeK = smoothstep(1.2, 3.2, cdist) * (vMapUv.x < 0.5 && ${tone < 0.4 ? 'true' : 'false'} ? smoothstep(9.0, 20.0, cdist) : 1.0);
          // erode rather than dissolve: each leaf shrinks from its edges and stays opaque, so a card never turns
          // into a sheet of tinted glass
          float er = sampledDiffuseColor.a - (1.0 - fadeK) * 1.05;
          ${tone < 0.4 ? `
          // a frond card seen edge-on squeezes a whole bough of twigs and gaps into a few texels and turns into a
          // dark solid flap: thin it away as it turns side-on (the boughs around it, at other angles, fill in)
          if (vMapUv.x > 0.5) {
            vec3 gN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
            er -= (1.0 - smoothstep(0.1, 0.42, abs(dot(gN, vd)))) * 0.75;
          }` : `
          // a leaf card turned edge-on smears its leaves into streaks along the view: let it shrink away as it turns
          // (only near the camera, where a streak is wide enough to see; the crown is many cards at other angles)
          {
            vec3 gN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
            er -= (1.0 - smoothstep(0.08, 0.35, abs(dot(gN, vd)))) * 0.7 * smoothstep(30.0, 8.0, cdist);
          }`}
          float ew = max(fwidth(sampledDiffuseColor.a), 0.02);
          diffuseColor.a = min(diffuseColor.a, smoothstep(0.36 - ew, 0.36 + ew, er));
          if (diffuseColor.a < 0.02) discard;
          ${SEE_THROUGH}
        }
        ${TREE_LAMP_FRAG}`,
      vertPars: 'varying float vTreeBase;', vert: TREE_BASE_V, fragPars: TREE_LAMP,
      key: 'leafcards' + tone,
    });
  };
  const bark = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), {
    vertBegin: WIND,
    // furrowed bark: long vertical ridges, plates and grain, with relief
    frag: /* glsl */ `
      float ang = atan(vWNrm.z, vWNrm.x);
      // plates of bark split by deep, wandering vertical furrows; finer splits inside the plates; every octave fades
      // out once it would be finer than a pixel, so the trunk never boils into grain
      float yb = vWPos.y;
      vec2 bq = vec2(ang * 6.0, yb * 0.9 + vnoise(vec2(ang * 3.0, yb * 0.35)) * 0.9);
      float n1b = vnoise(bq), fw1 = fwidth(n1b);
      float furrow = (1.0 - smoothstep(0.035, 0.11 + fw1, abs(n1b - 0.5))) * (1.0 - smoothstep(0.25, 0.5, fw1));
      vec2 bq2 = bq * vec2(2.3, 2.9) + 5.0;
      float n2b = vnoise(bq2), fw2 = fwidth(n2b);
      float split = (1.0 - smoothstep(0.03, 0.08 + fw2, abs(n2b - 0.5))) * (1.0 - smoothstep(0.12, 0.3, fw2));
      float tex = vnoise(vec2(ang * 30.0, yb * 26.0)), fw3 = fwidth(tex);
      tex = mix(tex, 0.5, smoothstep(0.08, 0.3, fw3));
      float plate = vnoise(floor(bq * vec2(1.0, 1.0)) + 3.0);                 // each plate weathered its own shade
      float ridge = 1.0 - max(furrow, split * 0.6);
      // the furrows are laid out round a vertical trunk; on a thin, leaning limb they wrap round it as rings and the
      // bough reads as rope. Thin bark is smooth: estimate the radius from how fast the normal turns per metre
      // (curvature = 1 / r) and calm the furrows away on anything thinner than a wrist
      float kc = length(fwidth(vWNrm)) / max(length(fwidth(vWPos)), 1e-5);
      float thinB = smoothstep(5.5, 9.0, kc);
      // and wherever the bark faces up or down (the top and underside of a leaning bough) the angle round the vertical
      // is undefined: it flips from pixel to pixel and the furrows ran along every limb's crest as a dotted zipper
      thinB = max(thinB, 1.0 - smoothstep(0.35, 0.75, length(vWNrm.xz) / max(length(vWNrm), 1e-4)));
      ridge = mix(ridge, 0.9, thinB); tex = mix(tex, 0.5, thinB * 0.7); furrow *= 1.0 - thinB;
      // the plate shade, the moss and the relief are also laid out by that angle, so they get the same calm
      plate = mix(plate, 0.5, thinB);
      float gr = triDetail(vWPos, normalize(vWNrm), 0.55).a;
      diffuseColor.rgb *= (0.30 + 0.85 * ridge) * (0.78 + 0.44 * tex) * (0.75 + 0.5 * plate) * (0.8 + 0.4 * gr) * 1.9;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.16, 0.14), 0.25 * smoothstep(0.6, 0.85, plate) * ridge);   // pale lichen-grey plates
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.13, 0.06), 0.35 * smoothstep(0.55, 0.8, vnoise(vec2(ang * 2.0, yb * 0.5 + 9.0))) * (1.0 - furrow) * (1.0 - thinB));
      // relief from the broad furrows only: a derivative bump of the fine octaves turns into 2x2-pixel blocks
      normal = bumpN(normal, -vViewPosition, 0.012 * smoothstep(0.0, 0.05, (n1b - 0.5) * (n1b - 0.5)) * smoothstep(60.0, 12.0, length(vWPos - cameraPosition)) * (1.0 - thinB), 1.0);
      gAmbOcc = 0.62 + 0.3 * ridge;
      ${SEE_THROUGH}
      ${TREE_LAMP_FRAG}`,
    vertPars: 'varying float vTreeBase;', vert: TREE_BASE_V, fragPars: TREE_LAMP,
    key: 'bark',
  });
  return { leaf: mk(leafTexture(), 0.55), fir: mk(firTexture(), 0.30), bark };
}

let _assets = null;
const assets = () => (_assets ||= { G: treeGeometries(), M: treeMaterials() });
export const treeLeafMaterial = () => assets().M.leaf;
/** A shrub's leafy shell: leaf cards scattered over a low dome (unit radius, the same shape as the yard shrubs' core),
 *  so the plant has a ragged leafy outline and real holes, darker inside and underneath like the tree crowns. */
export function shrubLeafGeometry() {
  const R = rng(91), leaf = new MB({ color: 3 });
  const dome = (q) => norm([q[0], (q[1] - 0.45) * 1.25, q[2]]);
  for (let i = 0; i < 70; i++) {
    const th = R() * 6.283, ph = Math.acos(lerp(-0.25, 1, R())), r = lerp(0.72, 1.12, Math.pow(R(), 0.6));
    const c = [Math.sin(ph) * Math.cos(th) * r, 0.55 + Math.cos(ph) * r * 0.78, Math.sin(ph) * Math.sin(th) * r];
    if (c[1] < 0.08) continue;
    const d = norm([c[0] + (R() - 0.5) * 1.2, c[1] - 0.4 + (R() - 0.3) * 1.2, c[2] + (R() - 0.5) * 1.2]);
    const rt = norm(cross(d, [R() - 0.5, 1, R() - 0.5])), up = cross(rt, d), size = 0.30 + R() * 0.16;
    const sh = (0.55 + 0.45 * smoothstep(0.0, 1.2, c[1])) * (0.7 + 0.3 * smoothstep(0.75, 1.1, r)) * (0.9 + R() * 0.2);
    leaf.set('color', sh, sh, sh);
    cardInto(leaf, c, rt.map((v) => v * size), up.map((v) => v * size), [0, 0, 1, 1], dome);
  }
  return leaf.build();
}
/** Firs at arbitrary positions: [{x, y, z, s}] (used on the mountain). */
export function firInstances(list) {
  const { G, M } = assets(), R = rng(31), g = new THREE.Group();
  const a = new THREE.InstancedMesh(G.fbark, M.bark, list.length), b = new THREE.InstancedMesh(G.fir, M.fir, list.length), m = new THREE.Matrix4(), c = new THREE.Color();
  list.forEach((p, i) => { m.makeRotationY(R() * 6.283).scale(new THREE.Vector3(p.s, p.s * (0.9 + R() * 0.3), p.s)).setPosition(p.x, p.y, p.z); a.setMatrixAt(i, m); b.setMatrixAt(i, m); const v = 0.8 + R() * 0.4; b.setColorAt(i, c.setRGB(v, v, v)); });
  for (const x of [a, b]) { x.castShadow = false; x.receiveShadow = true; }
  // in patches a kilometre and a half across, each culled to the view and dropped past 7 km: from the city (every
  // patch is further than that) these were 2.2 M triangles a frame of trees under a pixel, over the mountain shader's
  // own painted forest, which is what carries the flanks from that far
  const parts = [splitInstanced(a, 1500), splitInstanced(b, 1500)];
  for (let k = 0; k < parts[0].length; k++) {
    const lod = new THREE.LOD(), pg = new THREE.Group();
    const c1 = parts[1][k].boundingSphere.center;
    pg.add(parts[0][k], parts[1][k]);
    lod.position.copy(c1); pg.position.copy(c1).negate();
    lod.addLevel(pg, 0); lod.addLevel(new THREE.Object3D(), 7000);
    g.add(lod);
  }
  return g;
}

const withTrunk = (crown, h, r) => {
  const t = new THREE.CylinderGeometry(r * 0.7, r, h, 6, 1, true).translate(0, h / 2 - 0.3, 0).toNonIndexed();
  const c = crown.index ? crown.toNonIndexed() : crown;
  c.setAttribute('aTrunk', new THREE.Float32BufferAttribute(new Float32Array(c.attributes.position.count), 1));
  t.setAttribute('aTrunk', new THREE.Float32BufferAttribute(new Float32Array(t.attributes.position.count).fill(1), 1));
  return mergeGeometries([c, t]);
};

export function createTrees(yards) {
  const R = rng(9);
  const { G, M } = assets();
  const dec = { m: [], c: [] }, con = { m: [], c: [] }, trunks = [];
  const put = (set, x, z, s, tint) => {
    const sy = s * (0.85 + R() * 0.35), sx = s * (0.85 + R() * 0.3);
    trunks.push([x, z, sx * (set === con ? 0.34 : 0.27)]);
    set.m.push(new THREE.Matrix4().makeRotationY(R() * 6.283).scale(new THREE.Vector3(sx, sy, sx)).setPosition(x, H(x, z) - 0.1, z));
    const v = 0.82 + R() * 0.36; set.c.push(new THREE.Color(v * tint[0], v * tint[1], v * tint[2]));
  };
  const GR = [1, 1, 1], AUT = [1.9, 1.25, 0.55], AUT2 = [2.2, 0.75, 0.45], YEL = [1.7, 1.6, 0.6];
  const leaf = () => { const r = R(); return r < 0.09 ? AUT : r < 0.14 ? AUT2 : r < 0.2 ? YEL : GR; };
  for (let k = 0; k < N_AVE; k++) for (const s of [-1, 1]) for (let m = -24; m <= 42; m++) {
    const x = aveX(k) + s * 9.9, z = 40 * m;
    const dz = Math.abs(((z - stZ(0)) % 120 + 120) % 120); if (dz < 16 || dz > 104) continue;
    if (!inGrid(x, z) || inPark(x, z) || z < -955 || z > 1675 || R() < 0.22) continue;
    put(dec, x, z, lerp(0.72, 1.12, R()), leaf());
  }
  for (let j = 0; j < N_ST; j++) for (const s of [-1, 1]) for (let m = 0; m < 16; m++) {
    const x = 50 * m + 25, z = stZ(j) + s * 9.9;
    if (!inGrid(x, z) || inPark(x, z) || R() < 0.4) continue;
    put(dec, x, z, lerp(0.68, 1.02, R()), leaf());
  }
  for (let i = 0; i < 460; i++) {
    const x = lerp(PARK.x0 + 16, PARK.x1 - 16, R()), z = lerp(PARK.z0 + 16, PARK.z1 - 16, R());
    const nx = x - NEEDLE.x, nz = z - NEEDLE.z, r = Math.hypot(nx, nz);
    if (r < 52 || Math.abs(r - 96) < 6 || Math.abs(nx) < 7 || Math.abs(nz) < 7 || (Math.abs(Math.abs(nx) - Math.abs(nz)) < 7 && r < 400) || Math.hypot(x - 285, z - 30) < 26) continue;
    if (R() < 0.32) put(con, x, z, lerp(0.6, 1.05, R()), GR); else put(dec, x, z, lerp(0.95, 1.6, R()), leaf());
  }
  // Seattle's residential streets sit under their trees: seen from the air, a lot with one sapling reads as bare lawn
  for (const y of yards) for (let t = 0; t < 4; t++) {
    const x = lerp(y.x0 + 1.5, y.x1 - 1.5, R()), z = lerp(y.z0 + 1.5, y.z1 - 1.5, R());
    if (insideCollider(x, z, 2.4)) continue;
    if (z > -640 && x < 320 && R() < 0.6) continue;     // keep the viewpoint's sightline clear
    if (R() < 0.36) put(con, x, z, lerp(0.5, 0.95, R()), GR); else put(dec, x, z, lerp(0.8, 1.3, R()), leaf());
  }
  // the waterfront promenade's tree row: two trees in every planting bed (beds drawn in ground.js, every 30 m from z = 3)
  for (let z0 = -987; z0 < 1728; z0 += 30) {
    if (SHOPS.some((s) => Math.abs(z0 + 6 - s.z) < 16)) continue;
    for (const dz of [3, 9]) if (R() > 0.08) put(dec, -19.5 + (R() - 0.5) * 0.6, z0 + dz + (R() - 0.5), lerp(0.8, 1.15, R()), R() < 0.12 ? AUT : GR);
  }
  for (let i = 0; i < 16; i++) { const x = lerp(112, 188, R()), z = lerp(-712, -700, R()); put(R() < 0.5 ? con : dec, x, z, lerp(0.8, 1.2, R()), GR); }
  // the fill under the viewpoint's west end is a planted bank, not bare lawn: a stand of trees on it and a few
  // along the foot of the north bank, kept to the left of the view toward downtown and the Needle
  for (let i = 0; i < 9; i++) { const x = lerp(114, 123, R()), z = lerp(-704, -662, R()); put(R() < 0.45 ? con : dec, x, z, lerp(0.75, 1.15, R()), leaf()); }
  for (let i = 0; i < 4; i++) { const x = lerp(125, 138, R()), z = lerp(-668, -660, R()); put(dec, x, z, lerp(0.6, 0.85, R()), leaf()); }
  for (let i = 0; i < 5200; i++) {
    let x, z; const side = R();
    if (side < 0.5) { x = lerp(835, 1750, Math.pow(R(), 1.5)); z = lerp(-1700, 2400, R()); }
    else if (side < 0.78) { x = lerp(-20, 1500, R()); z = lerp(-1010, -1900, Math.pow(R(), 1.4)); }
    else { x = lerp(-20, 1500, R()); z = lerp(1730, 2700, Math.pow(R(), 1.4)); }
    if (H(x, z) < 2 || !canopyFree(x, z, H)) continue;
    if (R() < 0.78) put(con, x, z, lerp(0.75, 1.5, R()), GR); else put(dec, x, z, lerp(1.0, 1.8, R()), leaf());
  }
  // the Magnolia bluff's crest: the park woods come right out to the edge, so a line of real trees stands along it
  // (and clings a little way down the face), giving the cliff a ragged tree line seen from the water
  for (let i = 0, n = 0; i < 90000 && n < 1600; i++) {
    const a = R() * Math.PI * 2, r = Math.sqrt(R()) * 1.35, x = -1500 + Math.cos(a) * 650 * r * 1.6, z = -2700 + Math.sin(a) * 900 * r * 1.6;
    const h = H(x, z); if (h < 18) continue;
    let drop = 0; for (const [dx, dz] of [[18, 0], [-18, 0], [0, 18], [0, -18]]) drop = Math.max(drop, h - H(x + dx, z + dz));
    if (drop < 7 || !suburbFree(x, z, H)) continue;
    n++;
    if (R() < 0.6) put(con, x, z, lerp(1.0, 1.9, R()), GR); else put(dec, x, z, lerp(1.1, 1.9, R()), leaf());
  }
  const inst = (geo, mat, set, tint) => {
    const m = new THREE.InstancedMesh(geo, mat, set.m.length);
    set.m.forEach((mm, i) => { m.setMatrixAt(i, mm); if (tint) m.setColorAt(i, set.c[i]); });
    m.instanceMatrix.needsUpdate = true; if (tint) m.instanceColor.needsUpdate = true;
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    return m;
  };
  const group = new THREE.Group();
  // far off, each 260 m patch of them draws a canopy crown per tree instead (a ball or a cone on a trunk, ~90
  // triangles, shaded like the suburbs' canopy round them) in place of the ~1000 of branches and leaf cards: the
  // city's eleven thousand trees were most of the frame's triangles, from wherever you looked
  const crownMat = crownMaterial('treelod');
  const ballF = withTrunk(new THREE.IcosahedronGeometry(1, 1).scale(4.9, 3.3, 4.9).translate(0, 7.0, 0), 4.2, 0.24);
  const coneF = withTrunk(new THREE.ConeGeometry(5.6, 19, 9, 2).translate(0, 11.6, 0), 2.4, 0.32);
  const m4 = new THREE.Matrix4(), cc = new THREE.Color();
  for (const [bark, leaf, set, base] of [[inst(G.bark, M.bark, dec, false), inst(G.leaf, M.leaf, dec, true), dec, [0.068, 0.108, 0.038]], [inst(G.fbark, M.bark, con, false), inst(G.fir, M.fir, con, true), con, [0.058, 0.108, 0.068]]]) {
    const bp = splitInstanced(bark, 260), lp = splitInstanced(leaf, 260);
    nearShadowPool(group, bp); nearShadowPool(group, lp);
    for (let k = 0; k < lp.length; k++) {
      const part = lp[k], far = new THREE.InstancedMesh(set === dec ? ballF : coneF, crownMat, part.count);
      for (let i = 0; i < part.count; i++) {
        part.getMatrixAt(i, m4); far.setMatrixAt(i, m4); part.getColorAt(i, cc);
        // (the leaf cards' colour is a tint on their texture; a crown's is the leaf colour itself)
        far.setColorAt(i, cc.setRGB(cc.r * base[0], cc.g * base[1], cc.b * base[2]));
      }
      far.castShadow = false; far.receiveShadow = false;
      far.boundingSphere = part.boundingSphere.clone(); far.frustumCulled = true;
      const lod = new THREE.LOD(), ctr = part.boundingSphere.center, a = new THREE.Group(), b = new THREE.Group();
      a.add(part); if (bp[k]) a.add(bp[k]); b.add(far);
      a.position.copy(ctr).negate(); b.position.copy(ctr).negate(); lod.position.copy(ctr);
      lod.addLevel(a, 0); lod.addLevel(b, 800);
      group.add(lod);
    }
    for (let k = lp.length; k < bp.length; k++) group.add(bp[k]);
  }
  // trunks are solid (added last, so the placement tests above only ever saw the buildings)
  for (const [x, z, r] of trunks) addTrunk(x, z, r, H(x, z) + 6);
  return group;
}

/** Stand-alone trees for the model viewer. */
export function viewerTree(kind) {
  const { G, M } = assets(), g = new THREE.Group();
  const a = new THREE.Mesh(kind === 'fir' ? G.fbark : G.bark, M.bark), b = new THREE.Mesh(kind === 'fir' ? G.fir : G.leaf, kind === 'fir' ? M.fir : M.leaf);
  a.castShadow = b.castShadow = true; g.add(a, b);
  return g;
}

/** The far suburbs' tree cover: Seattle's neighbourhoods sit under a canopy, so beyond the hand-placed trees every
 *  suburb carries a far-detail one: low crowns (a lumpy ball for a broadleaf, a cone for a fir), shaded with leafy
 *  noise and darkened underneath, cheap enough to plant tens of thousands. They stay well back from anywhere the
 *  player can stand, so they are only ever seen from the air or across the water. */
/** The low-poly crowns' material (the canopy over the suburbs, the wild forest beyond them): a lumpy, clumped crown
 *  shaded round, with a dark trunk under it. `vertExtra` runs after the crown's jitter (in the instance's own space). */
export function crownMaterial(key = 'canopylod', vertExtra = '', uniforms) {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    vertPars: 'attribute float aTrunk; varying float vTrunk;', vert: 'vTrunk = aTrunk;', fragPars: 'varying float vTrunk;',
    vertBegin: `transformed *= mix(0.84 + 0.3 * fract(sin(dot(floor(position * 9.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453), 1.0, aTrunk);` + vertExtra,
    frag: /* glsl */ `
      vec3 q = vWPos * 0.8;
      float ln = vnoise(q.xz + q.y * 1.7) * 0.55 + vnoise(q.xz * 2.6 - q.y * 2.3 + 5.0) * 0.45;
      diffuseColor.rgb *= 0.62 + 0.7 * ln;
      float ny = normalize(vWNrm).y;
      diffuseColor.rgb *= mix(0.55, 1.08, smoothstep(-0.6, 0.8, ny));
      // clumps of leaves: each catches the light on its own crown and falls into shade at its edges
      vec3 cq = vWPos * 0.55;
      float c0 = vnoise(cq.xz + cq.y * 1.3), cxg = vnoise(cq.xz + vec2(0.25, 0.0) + cq.y * 1.3) - c0, czg = vnoise(cq.xz + vec2(0.0, 0.25) + cq.y * 1.3) - c0;
      float clk = 1.0 - smoothstep(0.5, 2.0, length(fwidth(vWPos)));
      normal = normalize(normal + (viewMatrix * vec4(cxg, 0.0, czg, 0.0)).xyz * 3.5 * clk);
      diffuseColor.rgb *= mix(1.0, 0.7 + 0.5 * smoothstep(0.25, 0.75, c0), clk);
      if (vTrunk > 0.5) diffuseColor.rgb = vec3(0.075, 0.06, 0.045) * (0.7 + 0.5 * vnoise(vWPos.xz * 9.0 + vWPos.y * 4.0));
      vec3 vd = normalize(vWPos - cameraPosition);
      totalEmissiveRadiance += diffuseColor.rgb * uLightCol * pow(max(dot(vd, uLightDir), 0.0), 2.5) * 0.4;
      gAmbOcc = mix(0.5, 0.95, smoothstep(-0.6, 0.8, ny)); gEnvOcc = 0.25;`,
    key, uniforms,
  });
}
export function createCanopy() {
  const R = rng(5), cx = 400, cz = 500, maxR = 4300, step = 10;
  const outD = (x, z) => Math.max(Math.max(-20 - x, x - 815), Math.max(-975 - z, z - 1695));
  const dec = [], con = [];
  for (let z = cz - maxR; z < cz + maxR; z += step) for (let x = cx - maxR; x < cx + maxR; x += step) {
    const px = x + (R() - 0.5) * step * 0.9, pz = z + (R() - 0.5) * step * 0.9;
    // (in to 60 m of the playable grid: further out it left a bare band of white roofs round the city from the air)
    if ((px - cx) ** 2 + (pz - cz) ** 2 > maxR * maxR || outD(px, pz) < 60) continue;
    // canopy is patchy: leafy streets and ravines, then open blocks
    let dens = 0.22 + 0.75 * smoothstep(0.34, 0.62, vn(px * 0.004 + 3, pz * 0.004 + 3) * 0.6 + vn(px * 0.017, pz * 0.017) * 0.4);
    // the Magnolia headland is mostly park woodland (fir, maple and madrona right out to the bluff's edge), not a
    // street of gardens: there the canopy closes, opening only in the odd meadow
    const mag = 1 - smoothstep(700, 1100, Math.hypot((px + 1500) / 0.75, pz + 2700));
    dens = Math.max(dens, mag * (0.55 + 0.4 * smoothstep(0.3, 0.5, vn(px * 0.006 + 51, pz * 0.006 + 51))));
    if (R() > dens) continue;
    const y = H(px, pz); if (y < 2.5 || y > 330 || !canopyFree(px, pz, H)) continue;
    (R() < 0.4 ? con : dec).push([px, y, pz, 1.0 + R() * 0.7]);
  }
  // the hamlets' yard trees, out in the country (the forest is kept off their clearings)
  for (const [x, y, z, sc, isCon] of hamletTrees()) (isCon ? con : dec).push([x, y, z, sc]);
  // the Eastside across the lake: its neighbourhoods sit under as much canopy as Seattle's, but it is only ever
  // seen kilometres off, so its crowns are coarser (the same material, fewer facets) and a little sparser
  const decE = [], conE = [];
  for (let z = -6900; z < 8300; z += 13) for (let x = 3200; x < 10800; x += 13) {
    const px = x + (R() - 0.5) * 12, pz = z + (R() - 0.5) * 12;
    // in groves and along leafy streets, not sprinkled evenly (evenly spread single crowns read as pepper from the air)
    const dens = 0.03 + 0.9 * smoothstep(0.50, 0.68, vn(px * 0.006 + 9, pz * 0.006 + 9) * 0.55 + vn(px * 0.022, pz * 0.022) * 0.45);
    if (R() > dens) continue;
    if (Math.hypot(px - 6150, pz - 1150) < 520) continue;                 // Bellevue's towers stand on paved blocks
    const e = eastAt(px, pz, H); if (e < 0.35 || R() > e || inBellevueCore(px, pz)) continue;
    const y = H(px, pz); if (y < 2.5 || (!lotFree(px, pz) && R() < 0.6)) continue;     // a crown may overhang a roof
    (R() < 0.45 ? conE : decE).push([px, y, pz, 1.2 + R() * 0.7]);
  }
  const g = new THREE.Group(), m = new THREE.Matrix4(), c = new THREE.Color();
  const ballE = new THREE.IcosahedronGeometry(1, 0); ballE.scale(3.6, 2.9, 3.6); ballE.translate(0, 5.2, 0);
  const coneE = new THREE.ConeGeometry(2.6, 11, 5, 1); coneE.translate(0, 6.6, 0);
  let ball = new THREE.IcosahedronGeometry(1, 1); ball.scale(3.6, 2.9, 3.6); ball.translate(0, 5.2, 0);
  let cone = new THREE.ConeGeometry(2.6, 11, 9, 2); cone.translate(0, 6.6, 0);
  // shaded as the round crowns they stand for, not as faceted gems: the normals of the smooth ellipsoid (the lumpy
  // outline is the vertex jitter's; the clumps of leaves are the shader's)
  for (const [gg, cy, rx, ry] of [[ball, 5.2, 3.6, 2.9], [ballE, 5.2, 3.6, 2.9]]) {
    const P = gg.attributes.position, N = gg.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) { v.set(P.getX(i) / (rx * rx), (P.getY(i) - cy) / (ry * ry), P.getZ(i) / (rx * rx)).normalize(); N.setXYZ(i, v.x, v.y, v.z); }
  }
  // the nearer crowns stand on trunks (seen from a low flight a crown with nothing under it floats); the far
  // Eastside ones are never close enough to need one
  ball = withTrunk(ball, 3.6, 0.26); cone = withTrunk(cone, 1.8, 0.3);
  for (const gg of [ballE, coneE]) gg.setAttribute('aTrunk', new THREE.Float32BufferAttribute(new Float32Array(gg.attributes.position.count), 1));
  const mat = crownMaterial();
  const wild = createWildwood(crownMaterial, { ball, cone, ballE, coneE }); g.add(wild);
  const ferns = createFerns(); g.add(ferns);
  const AUT = [[0.24, 0.13, 0.04], [0.25, 0.08, 0.04], [0.2, 0.19, 0.06]];
  const TINT = [[1.9, 1.25, 0.55], [2.2, 0.75, 0.45], [1.7, 1.6, 0.6]];
  const swap = [], byKey = new Map(), keyOf = (x, z) => Math.round(x * 4) * 131071 + Math.round(z * 4);
  for (const [geo, list, conifer, near] of [[ball, dec, false, true], [cone, con, true, true], [ballE, decE, false, false], [coneE, conE, true, false]]) {
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, y, z, s], i) => {
      const ry = R() * 6.283, sy = s * (0.85 + R() * 0.35);
      m.makeRotationY(ry).scale(new THREE.Vector3(s, sy, s)).setPosition(x, y - 0.3, z); im.setMatrixAt(i, m);
      const v = 0.8 + R() * 0.4, a = R();
      const au = conifer ? -1 : a < 0.06 ? 0 : a < 0.1 ? 1 : a < 0.15 ? 2 : -1;
      const base = conifer ? [0.058, 0.108, 0.068] : au >= 0 ? AUT[au] : [0.068, 0.108, 0.038];
      im.setColorAt(i, c.setRGB(base[0] * v, base[1] * v, base[2] * v));
      if (near) { const e = { x, y, z, s, sy, ry, conifer, tint: au >= 0 ? TINT[au].map((t) => t * v) : [v, v, v], lod: m.clone() }; swap.push(e); byKey.set(keyOf(x, z), e); }
    });
    im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
    const parts = splitInstanced(im, near ? 800 : 2000);
    if (near) for (const part of parts) for (let i = 0; i < part.count; i++) { part.getMatrixAt(i, m); const e = byKey.get(keyOf(m.elements[12], m.elements[14])); if (e) { e.part = part; e.idx = i; } }
    if (!near) { g.add(...parts); continue; }
    // the near crowns (trunk and all, 92 triangles) only where they can be told apart: a patch whose centre is more
    // than 1.3 km off draws the coarse Eastside crown instead, half the triangles, with no trunk to see at that range
    const coarse = conifer ? coneE : ballE;
    for (const part of parts) {
      const far = new THREE.InstancedMesh(coarse, mat, part.count);
      for (let i = 0; i < part.count; i++) { part.getMatrixAt(i, m); far.setMatrixAt(i, m); part.getColorAt(i, c); far.setColorAt(i, c); }
      far.castShadow = false; far.receiveShadow = false;
      far.boundingSphere = part.boundingSphere.clone(); far.frustumCulled = true;
      const lod = new THREE.LOD(), ctr = part.boundingSphere.center;
      const a = new THREE.Group(), b = new THREE.Group(); a.add(part); b.add(far);
      a.position.copy(ctr).negate(); b.position.copy(ctr).negate(); lod.position.copy(ctr);
      lod.addLevel(a, 0); lod.addLevel(b, 1300);
      g.add(lod);
    }
  }
  // their shadows: the crowns are far too many for the shadow map (which only covers the player's surroundings), so
  // each casts a soft ellipse on the ground, thrown away from the sun by the crown's height (a ball's shadow
  // stretches as the sun drops). From the air a suburb then sits under its trees instead of beside them.
  {
    const all = [];
    for (const [list, isCon] of [[dec, false], [con, true], [decE, false], [conE, true]]) for (const [x, , z, sc] of list) all.push(x, groundMeshH(x, z), z, sc * (isCon ? -1 : 1));     // on the ground as drawn
    const qg = new THREE.InstancedBufferGeometry();
    qg.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
    qg.setIndex([0, 2, 1, 0, 3, 2]);
    qg.setAttribute('aT', new THREE.InstancedBufferAttribute(new Float32Array(all), 4));
    qg.instanceCount = all.length / 4;
    const sm = new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: /* glsl */ `
        attribute vec4 aT; uniform vec3 uLightDir; varying vec2 vQ; varying float vFade;
        void main(){
          float con = step(aT.w, 0.0), s = abs(aT.w);
          vec3 L = normalize(uLightDir); float ly = max(L.y, 0.16);
          vec2 a = normalize(-L.xz + 1e-5), b = vec2(-a.y, a.x);
          float hc = (con > 0.5 ? 5.5 : 5.2) * s, r = (con > 0.5 ? 2.2 : 3.4) * s;
          // the crown's shadow, plus the trunk's dark foot at the base
          vec2 c = aT.xz + a * (hc / ly) * length(L.xz);
          float ext = r / ly + hc * 0.15;
          vec2 w = c + a * position.x * ext + b * position.z * r;
          vQ = position.xz * vec2(1.0, 1.0);
          vec3 wp = vec3(w.x, aT.y + 0.4, w.y);
          vFade = smoothstep(150.0, 220.0, length(wp - cameraPosition)) * (1.0 - smoothstep(5000.0, 9000.0, length(wp - cameraPosition)));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uNight, uRain; varying vec2 vQ; varying float vFade;
        void main(){
          float e = 1.0 - smoothstep(0.55, 1.0, length(vQ));
          float a = e * 0.42 * vFade * (1.0 - uNight) * (1.0 - 0.8 * uRain);
          if (a < 0.003) discard;
          gl_FragColor = vec4(0.0, 0.01, 0.0, a);
        }`,
    });
    const shm = new THREE.Mesh(qg, sm); shm.frustumCulled = false; shm.renderOrder = 1; shm.userData.probeSkip = true;     // soft blobs: nothing a car reflection shows
    g.add(shm);
  }
  // close to the eye (a low flight, a drive out past the grid) the nearest crowns become real trees: the same
  // leaf-card broadleaves and firs as the city's streets, sized to the crown they replace
  const { G, M } = assets();
  const top = (geo) => { geo.computeBoundingBox(); return geo.boundingBox.max.y; };
  const tDec = top(G.leaf), tCon = top(G.fir);
  const NP = 320, zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const pool = (geos, mats, tinted) => geos.map((geo, k) => {
    const im = new THREE.InstancedMesh(geo, mats[k], NP); im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true;
    if (tinted[k]) im.setColorAt(0, c.setRGB(1, 1, 1));
    g.add(im); return im;
  });
  const pDec = pool([G.bark, G.leaf], [M.bark, M.leaf], [false, true]), pCon = pool([G.fbark, G.fir], [M.bark, M.fir], [false, true]);
  const cell = new Map(), ck = (x, z) => Math.floor(x / 100) * 4096 + Math.floor(z / 100);
  for (const e of swap) { if (!e.part) continue; const k = ck(e.x, e.z); let b = cell.get(k); if (!b) cell.set(k, (b = [])); b.push(e); }
  let shown = new Set(), acc = 1, lastX = 1e9, lastZ = 1e9;
  const tm = new THREE.Matrix4(), sv = new THREE.Vector3();
  g.userData.near = (cam, dt = 0.016) => {
    wild.userData.update(cam, dt);
    ferns.userData.update(cam, dt);
    acc += dt; if (acc < 0.3) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 4 && Math.abs(cam.z - lastZ) < 4) return;
    lastX = cam.x; lastZ = cam.z;
    const near = [], gx = Math.floor(cam.x / 100), gz = Math.floor(cam.z / 100);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const L = cell.get((gx + a) * 4096 + gz + b); if (L) for (const e of L) { const d = (e.x - cam.x) ** 2 + (e.z - cam.z) ** 2 + (e.y - cam.y) ** 2 * 0.5; if (d < 170 * 170) near.push([d, e]); } }
    for (const de of wild.userData.nearList(cam, 170)) near.push(de);
    near.sort((u, w) => u[0] - w[0]);
    const nd = [], nc = [];
    for (const [, e] of near) { const L = e.conifer ? nc : nd; if (L.length < NP) L.push(e); }
    const next = new Set([...nd, ...nc]);
    const dirty = new Set();
    for (const e of shown) if (!next.has(e)) { if (e.wild) wild.userData.hide(e, 0); else { e.part.setMatrixAt(e.idx, e.lod); dirty.add(e.part); } }
    for (const e of next) if (!shown.has(e)) { if (e.wild) wild.userData.hide(e, 1); else { e.part.setMatrixAt(e.idx, zero); dirty.add(e.part); } }
    wild.userData.flush();
    for (const p of dirty) p.instanceMatrix.needsUpdate = true;
    for (const [P, L, T] of [[pDec, nd, tDec], [pCon, nc, tCon]]) {
      L.forEach((e, j) => {
        // the crown it replaces: broadleaf top at 8.1 m x scale, fir at 12.1 m
        const k = ((e.conifer ? 12.1 : 8.1) * e.sy) / T, kx = k * (e.s / e.sy) * (e.conifer ? 1.0 : 1.15);
        tm.makeRotationY(e.ry).scale(sv.set(kx, k, kx)).setPosition(e.x, e.y - 0.15, e.z);
        for (const im of P) im.setMatrixAt(j, tm);
        P[1].setColorAt(j, c.setRGB(e.tint[0], e.tint[1], e.tint[2]));
      });
      for (const im of P) { im.count = L.length; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
    }
    shown = next;
  };
  g.userData.count = dec.length + con.length + decE.length + conE.length; g.userData.east = decE.length + conE.length;
  return g;
}
// value noise (JS) for canopy density
function vn(x, y) {
  const h = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return (h(ix, iy) * (1 - u) + h(ix + 1, iy) * u) * (1 - v) + (h(ix, iy + 1) * (1 - u) + h(ix + 1, iy + 1) * u) * v;
}
