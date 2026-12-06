// Queen Anne yards: what makes a row of houses a neighbourhood. White picket fences and front paths on the street
// side; cedar board fences enclosing the back gardens; patios, sheds, raised beds and shrubs behind them.
// Everything is flat quads with the detail drawn in the shader (pickets and board gaps are cut out analytically).
import * as THREE from 'three';
import { nearShadowPool } from './shadowpool.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { H, addCollider, insideCollider, inGrid, inPark, AVE_PITCH, ST_PITCH, ST_Z0, SHOPS } from './world.js';
import { groundMeshH } from './ground.js';
import { patch } from './atmosphere.js';
import { rng, lerp, splitInstanced, MB } from './util.js';
import { shrubLeafGeometry, treeLeafMaterial } from './foliage.js';

// footprints of everything flat or boxy laid on the lawns (paths, patios, sheds, beds): the grass blades keep off them
export const YARD_RECTS = [];
export const YARDS_STATS = {};

export function createYards(placements) {
  const R = rng(1962), P = [], N = [], U = [], K = [], I = [], SZ = [];
  const quad = (a, b, c, d, uv, kind, sz = [0, 0]) => {
    const k = P.length / 3, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c, d]) { P.push(p[0], p[1], p[2]); N.push(nx, ny, nz); K.push(kind); SZ.push(sz[0], sz[1]); }
    U.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]);
    I.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // a fence run following the ground, in panels of about two metres
  const fence = (x0, z0, x1, z1, h, kind, solid = true) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 2.2)); if (len < 0.4) return;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, ax = lerp(x0, x1, t0), az = lerp(z0, z1, t0), bx = lerp(x0, x1, t1), bz = lerp(z0, z1, t1), ay = Math.min(H(ax, az), groundMeshH(ax, az)) - 0.05, by = Math.min(H(bx, bz), groundMeshH(bx, bz)) - 0.05;
      quad([ax, ay, az], [bx, by, bz], [bx, by + h + 0.05, bz], [ax, ay + h + 0.05, az], [t0 * len, -0.05, t1 * len, h], kind);
    }
    if (solid) addCollider(Math.min(x0, x1) - 0.08, Math.min(z0, z1) - 0.08, Math.max(x0, x1) + 0.08, Math.max(z0, z1) + 0.08, Math.max(H(x0, z0), H(x1, z1)) + h);
  };
  // a slab lying on the ground (paths, patios), following the slope
  const slab = (x0, z0, x1, z1, kind, lift = 0.035) => {
    YARD_RECTS.push(x0, z0, x1, z1);
    // laid in pieces about a metre across on the ground mesh as drawn, so no part of it sinks under a bulging triangle
    const y = (x, z) => groundMeshH(x, z) + lift;
    const nx = Math.max(1, Math.ceil((x1 - x0) / 1.0)), nz = Math.max(1, Math.ceil((z1 - z0) / 1.0));
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      const sx0 = lerp(x0, x1, a / nx), sx1 = lerp(x0, x1, (a + 1) / nx), sz0 = lerp(z0, z1, b / nz), sz1 = lerp(z0, z1, (b + 1) / nz);
      quad([sx0, y(sx0, sz1), sz1], [sx1, y(sx1, sz1), sz1], [sx1, y(sx1, sz0), sz0], [sx0, y(sx0, sz0), sz0], [sx0 - x0, z1 - sz1, sx1 - x0, z1 - sz0], kind, [x1 - x0, z1 - z0]);
    }
  };

  const box = (cx, cz, w, d, y0, h, sideKind, topKind) => {
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    YARD_RECTS.push(x0, z0, x1, z1);
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, w, h], sideKind); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, w, h], sideKind);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [0, 0, d, h], sideKind); quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [0, 0, d, h], sideKind);
    if (topKind >= 0) quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 0, w, d], topKind);
  };
  const shrubs = [], patios = [];
  const done = new Set();
  for (const p of placements) {
    const L = p.lot; if (!L) continue;
    const f = p.face, xF = f < 0 ? L.x0 : L.x1, xB = f < 0 ? L.x1 : L.x0, hf = p.x + f * 6.3;     // street edge, back edge, house front line
    const fx = xF - f * 0.35;
    // picket fence along the street with a gate gap at the path, and short returns to the house line
    fence(fx, L.z0 + 0.15, fx, p.z - 0.85, 0.98, 0); fence(fx, p.z + 0.85, fx, L.z1 - 0.15, 0.98, 0);
    for (const [line, z] of [[L.z0, L.z0 + 0.12], [L.z1, L.z1 - 0.12]]) {
      const key = Math.round(xF * 4) + ':' + Math.round(line * 4); if (done.has(key)) continue; done.add(key);
      fence(fx, z, hf, z, 0.98, 0);
      fence(hf, z, xB, z, 1.75, 1);                                  // cedar boards from the house line back
    }
    if (f < 0) fence(xB, L.z0, xB, L.z1, 1.75, 1);                   // rear fence shared with the lot behind
    // front path and a patio behind the house
    slab(Math.min(xF, hf), p.z - 0.65, Math.max(xF, hf), p.z + 0.65, 2);
    const bx = p.x - f * 6.3, pw = lerp(3.2, 4.6, R()), pd = lerp(4, 6.5, R()), pz0 = p.z + (R() - 0.5) * 3;
    slab(Math.min(bx, bx - f * pw), pz0 - pd / 2, Math.max(bx, bx - f * pw), pz0 + pd / 2, 2);
    { const cx = bx - f * pw / 2; patios.push({ x: cx, z: pz0, y: groundMeshH(cx, pz0) + 0.035, rot: (f < 0 ? 0 : Math.PI) + (R() - 0.5) * 0.5, set: Math.floor(R() * 3.999), c: R() }); }
    // garden shed, raised beds
    if (R() < 0.42 && !p.cottage) {
      const sx = xB + f * lerp(2.4, 4.5, R()), sz = R() < 0.5 ? L.z0 + 2.6 : L.z1 - 2.6, y0 = Math.min(H(sx - 1.3, sz - 1.6), H(sx + 1.3, sz + 1.6)) - 0.1, w = 2.6, d = 3.2, h = 2.1;
      box(sx, sz, w, d, y0, h + 0.1, 5, -1);
      // pitched roof, ridge along z
      const e = 0.2, yr = y0 + h + 0.1, rp = 0.7;
      quad([sx - w / 2 - e, yr, sz + d / 2 + e], [sx, yr + rp, sz + d / 2 + e], [sx, yr + rp, sz - d / 2 - e], [sx - w / 2 - e, yr, sz - d / 2 - e], [0, 0, 1.6, d], 6);
      quad([sx, yr + rp, sz + d / 2 + e], [sx + w / 2 + e, yr, sz + d / 2 + e], [sx + w / 2 + e, yr, sz - d / 2 - e], [sx, yr + rp, sz - d / 2 - e], [0, 0, 1.6, d], 6);
      addCollider(sx - w / 2, sz - d / 2, sx + w / 2, sz + d / 2, yr + rp * 0.5);
    }
    if (R() < 0.6) {
      const n = 1 + Math.floor(R() * 3);
      for (let i = 0; i < n; i++) { const cx = p.x - f * lerp(10.5, 13.5, R()), cz = lerp(L.z0 + 2.5, L.z1 - 2.5, (i + 0.5) / n); box(cx, cz, 1.2, 2.6, H(cx, cz) - 0.15, 0.48, 3, 4); }
    }
    // shrubs along the front of the house, by the gate and in the back corners
    const sh = (x, z, s) => shrubs.push({ x, z, s, c: R() });
    for (let i = 0; i < 3; i++) if (R() < 0.8) { const z = p.z + (R() < 0.5 ? -1 : 1) * lerp(2.0, 5.2, R()); sh(hf + f * lerp(0.6, 1.1, R()), z, lerp(0.55, 1.0, R())); }
    if (R() < 0.5) sh(fx - f * 0.9, p.z + (R() < 0.5 ? -1.9 : 1.9), lerp(0.5, 0.75, R()));
    if (R() < 0.7) sh(xB + f * lerp(1.2, 2.2, R()), lerp(L.z0 + 1.5, L.z1 - 1.5, R()), lerp(0.9, 1.5, R()));
    if (R() < 0.5) sh(p.x - f * lerp(8, 16, R()), R() < 0.5 ? L.z0 + 1.2 : L.z1 - 1.2, lerp(0.7, 1.2, R()));
  }

  // the sloping banks and open lawns between the sidewalks and the lots are planted too: drifts of shrubs (rhododendron,
  // salal, a few in flower) clumped along the slope, thinning out into lawn, never on a lot or anything built
  const lotCells = new Map(), LC = 50;
  for (const p of placements) { const L = p.lot; if (!L) continue; for (let cx = Math.floor(L.x0 / LC); cx <= Math.floor(L.x1 / LC); cx++) for (let cz = Math.floor(L.z0 / LC); cz <= Math.floor(L.z1 / LC); cz++) { const k = cx * 4096 + cz; if (!lotCells.has(k)) lotCells.set(k, []); lotCells.get(k).push(L); } }
  const inLot = (x, z) => (lotCells.get(Math.floor(x / LC) * 4096 + Math.floor(z / LC)) || []).some((L) => x > L.x0 - 0.8 && x < L.x1 + 0.8 && z > L.z0 - 0.8 && z < L.z1 + 0.8);
  const RB = rng(4417);
  let banks = 0;
  for (let x = -10; x < 810; x += 2.2) for (let z = ST_Z0 - 10; z < 1690; z += 2.2) {
    const jx = x + (RB() - 0.5) * 1.8, jz = z + (RB() - 0.5) * 1.8, r = RB(), rs = RB();
    const dA = Math.abs(jx - Math.round(jx / AVE_PITCH) * AVE_PITCH), dS = Math.abs(jz - ST_Z0 - Math.round((jz - ST_Z0) / ST_PITCH) * ST_PITCH);
    const dRoad = Math.min(dA, dS);
    if (dRoad < 15.2 || dRoad > 48 || !inGrid(jx, jz) || inPark(jx, jz)) continue;
    if (jx > 106 && jx < 194 && jz > -716 && jz < -604 && (jx > 140 || jz < -655)) continue;   // Kerry Park's lawn stays open below the view (bar the strip by the avenue)
    const gx = H(jx + 1, jz) - H(jx - 1, jz), gz = H(jx, jz + 1) - H(jx, jz - 1), g = Math.hypot(gx, gz) / 2;
    if (g < 0.18) continue;
    const clump = Math.sin(jx * 0.13 + Math.sin(jz * 0.07) * 2.3) * Math.sin(jz * 0.11 + jx * 0.04 + 1.7) + 0.35 * Math.sin(jx * 0.41 - jz * 0.37);
    if (clump < 0.12 || r > 0.75 * Math.min(1, (g - 0.1) * 3)) continue;
    if (inLot(jx, jz) || insideCollider(jx, jz, 1.2)) continue;
    shrubs.push({ x: jx, z: jz, s: lerp(0.7, 1.45, rs) * (0.8 + 0.4 * Math.min(1, clump)), c: 0.3 + 0.7 * RB() });
    banks++;
  }
  // the promenade's tree beds (laid out as in ground.js and foliage.js): low ornamental planting round the two trunks
  for (let z0 = -987; z0 < 1728; z0 += 30) {
    if (SHOPS.some((sp) => Math.abs(z0 + 6 - sp.z) < 16)) continue;
    for (let dz = 0.6; dz < 11.5; dz += lerp(0.45, 0.8, RB())) {
      const x = lerp(-20.4, -18.6, RB()), z = z0 + dz;
      if (Math.abs(z - (z0 + 3)) < 0.9 || Math.abs(z - (z0 + 9)) < 0.9) continue;
      shrubs.push({ x, z, s: lerp(0.38, 0.62, RB()), c: RB() });
    }
  }
  YARDS_STATS.banks = banks; YARDS_STATS.shrubs = shrubs.length;
  const group = new THREE.Group(); if (!P.length) return group;
  group.userData.cullDist = 300;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(U, 2)); geo.setAttribute('aKind', new THREE.Float32BufferAttribute(K, 1)); geo.setAttribute('aSz', new THREE.Float32BufferAttribute(SZ, 2)); geo.setIndex(I);
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), {
    vertPars: `attribute vec2 aUv; attribute float aKind; attribute vec2 aSz; varying vec2 vQ; flat varying float vKind; flat varying vec2 vSz;`,
    vert: `vQ = aUv; vKind = aKind; vSz = aSz;`,
    // the whole district is one mesh, so its cull distance never bites: from across town every side fence on the
    // hill faced the eye and they stacked into a tan wall of boards. Past a couple of hundred metres the fences sink
    // smoothly into the ground (seen from there they are a pixel tall, hidden among the yards and trees anyway)
    vertBegin: `if (aKind < 1.5) { vec3 fw0 = (modelMatrix * vec4(transformed, 1.0)).xyz; transformed.y -= smoothstep(200.0, 300.0, length(fw0 - cameraPosition)) * max(aUv.y + 0.08, 0.0); }`,
    fragPars: `varying vec2 vQ; flat varying float vKind; flat varying vec2 vSz;`,
    frag: /* glsl */ `
      float k = floor(vKind + 0.5); vec2 q = vQ; vec3 c = vec3(0.5); float rg = 0.8;
      float near = smoothstep(90.0, 20.0, length(vWPos - cameraPosition));
      if (k < 0.5) {
        // white pickets with pointed tops on two rails
        float pk = fract(q.x / 0.15) / 0.62;
        bool rail = abs(q.y - 0.30) < 0.045 || abs(q.y - 0.72) < 0.045;
        // far away a picket is thinner than a pixel: stop cutting gaps and let the fence read as a pale band
        float far = smoothstep(0.035, 0.10, fwidth(q.x));
        if (q.y > 0.98 - abs(min(pk, 1.0) - 0.5) * 0.18 * (1.0 - far) - 0.03 * far || (pk > 1.0 && !rail && far < 0.5)) discard;
        float pid = floor(q.x / 0.15);
        c = vec3(0.80, 0.80, 0.76) * (0.90 + 0.10 * hash11(pid * 3.7)) * (pk > 1.0 ? 0.72 : 0.84 + 0.16 * smoothstep(0.0, 0.2, min(pk, 1.0 - pk)));
        c *= mix(0.72, 1.0, smoothstep(0.0, 0.22, q.y));                    // splash-back grime
        c = mix(c, vec3(0.47, 0.49, 0.44), far);
        rg = 0.6;
      } else if (k < 1.5) {
        // cedar boards, dog-eared, each its own tone, grain running up
        float b = floor(q.x / 0.14), bf = fract(q.x / 0.14), h1 = hash11(b * 7.31);
        float ear = max(0.0, abs(bf - 0.5) - 0.34) * 0.5;
        if (q.y > 1.75 - 0.02 * h1 - ear) discard;
        c = mix(vec3(0.27, 0.17, 0.10), vec3(0.44, 0.31, 0.19), h1) * (0.72 + 0.56 * vnoise(vec2(q.x * 26.0 + h1 * 9.0, q.y * 1.7)));
        c = mix(c, vec3(0.34, 0.34, 0.32), 0.35 * hash11(b * 2.3 + 5.0));     // weathered silver here and there
        c *= mix(0.45, 1.0, smoothstep(0.0, 0.07, min(bf, 1.0 - bf)) * near + 1.0 - near);
        c *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.012, abs(q.y - 1.45))) * near;   // nail line
        c *= mix(0.7, 1.0, smoothstep(0.0, 0.3, q.y));
        rg = 0.9;
      } else if (k < 2.5) {
        // concrete paths and patios
        // every garden laid its own: weathered concrete gone grey-green, brick pavers, a cedar deck or flagstones,
        // all with moss in the cracks (one style per slab, picked from its corner)
        float sty = floor(hash21(floor(vec2(vWPos.x - q.x, vWPos.z + q.y) + 0.5) * 0.37 + 5.0) * 4.0);
        float dt = detail2(vWPos.xz, 1.3).g, pf = length(fwidth(q)) + 1e-4;
        float moss = smoothstep(0.45, 0.75, vnoise(q * 1.7 + 3.0));
        if (sty < 0.5) {
          float j = 1.0 - smoothstep(0.0, 0.02 + pf, abs(fract(q.x / 1.2 + 0.5) - 0.5) * 1.2) * smoothstep(0.0, 0.02 + pf, abs(fract(q.y / 1.2 + 0.5) - 0.5) * 1.2);
          c = vec3(0.25, 0.25, 0.235) * (0.66 + 0.68 * dt) * (1.0 - 0.35 * smoothstep(0.5, 0.8, vnoise(q * 0.6 + 9.0)));
          c = mix(c, vec3(0.06, 0.09, 0.035), j * near * (0.4 + 0.5 * moss));
          rg = 0.85;
        } else if (sty < 1.5) {
          vec2 bq = vec2(q.x / 0.2 + 0.5 * floor(q.y / 0.1), q.y / 0.1); vec2 bf = abs(fract(bq) - 0.5);
          // (joints about 8 mm: 0.04 of a brick's length, 0.08 of its width; the old test had every pixel as joint
          // but a thin strip, so the paving read as grey grout with a few red specks)
          float gap = max(smoothstep(0.455, 0.475, bf.x), smoothstep(0.41, 0.45, bf.y));
          vec3 brick = mix(vec3(0.24, 0.12, 0.085), vec3(0.32, 0.20, 0.145), hash21(floor(bq))) * (0.8 + 0.4 * dt) * (1.0 - 0.25 * moss);
          c = mix(brick, mix(vec3(0.16, 0.15, 0.13), vec3(0.06, 0.09, 0.035), moss), gap * (1.0 - smoothstep(0.03, 0.08, pf)));
          rg = 0.88;
        } else if (sty < 2.5) {
          float bd = fract(q.x / 0.145), bid = floor(q.x / 0.145);
          float gapD = 1.0 - smoothstep(0.0, 0.06 + pf * 7.0, min(bd, 1.0 - bd));
          c = mix(vec3(0.20, 0.15, 0.10), vec3(0.30, 0.27, 0.23), 0.5 + 0.5 * hash11(bid * 1.3)) * (0.85 + 0.3 * vnoise(vec2(bid * 3.0, q.y * 0.8)));
          c *= 1.0 - 0.6 * gapD * near;
          rg = 0.8;
        } else {
          // flagstones: cells of irregular stone with soil and moss between
          vec2 fq = q / 0.55, fi = floor(fq), ff = fract(fq); float d1 = 9.0, d2 = 9.0; vec2 id = fi;
          for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) { vec2 o = vec2(float(a), float(b)); vec2 r = o + hash22(fi + o) * 0.8 + 0.1 - ff; float d = dot(r, r); if (d < d1) { d2 = d1; d1 = d; id = fi + o; } else if (d < d2) d2 = d; }
          float edge = sqrt(d2) - sqrt(d1);
          vec3 stone = mix(vec3(0.27, 0.25, 0.22), vec3(0.36, 0.33, 0.28), hash21(id)) * (0.8 + 0.4 * dt);
          c = mix(mix(vec3(0.07, 0.055, 0.04), vec3(0.06, 0.10, 0.035), moss), stone, smoothstep(0.08, 0.14 + pf * 3.0, edge));
          rg = 0.9;
        }
        // every patio is finished at its edge, so it sits in the lawn as something built rather than a rug laid on it:
        // concrete with a chipped, darker arris; brick with a soldier course of bricks set across the edge; a deck with
        // a rim board round it; flagstones with a ragged margin where the lawn creeps between the outer stones
        if (vSz.x > 0.0) {
          vec2 eq = min(q, vSz - q); float ed = min(eq.x, eq.y);
          if (sty < 0.5) {
            float chip = vnoise(vec2(q.x + q.y, q.y - q.x) * 9.0) * 0.035;
            c *= mix(0.72, 1.0, smoothstep(0.015, 0.05 + pf, ed - chip));
          } else if (sty < 1.5) {
            float along = eq.x < eq.y ? q.y : q.x;
            float sb = step(ed, 0.2), sj = abs(fract(along / 0.1) - 0.5);
            vec3 sold = mix(vec3(0.22, 0.11, 0.08), vec3(0.30, 0.18, 0.13), hash11(floor(along / 0.1) * 3.7 + (eq.x < eq.y ? 1.0 : 0.0))) * (0.8 + 0.4 * dt);
            sold = mix(sold, vec3(0.15, 0.14, 0.12), smoothstep(0.43, 0.48, sj) * (1.0 - smoothstep(0.03, 0.08, pf)));
            sold = mix(sold, vec3(0.15, 0.14, 0.12), (1.0 - smoothstep(0.0, 0.012 + pf, abs(ed - 0.2))) * (1.0 - smoothstep(0.03, 0.08, pf)));
            c = mix(c, sold, sb);
            c *= mix(0.75, 1.0, smoothstep(0.0, 0.03 + pf, ed));
          } else if (sty < 2.5) {
            float rim = 1.0 - smoothstep(0.14 - pf, 0.14 + pf, ed);
            c = mix(c, vec3(0.18, 0.125, 0.08) * (0.85 + 0.3 * vnoise(vec2(q.x + q.y, 0.0) * 1.3)), rim);
            c *= mix(1.0, 0.6, (1.0 - smoothstep(0.0, 0.018 + pf, abs(ed - 0.14))) * near);
            c *= mix(0.7, 1.0, smoothstep(0.0, 0.03 + pf, ed));
          } else {
            float rag = vnoise(q * 2.3 + 11.0) * 0.32 + vnoise(q * 7.0) * 0.08;
            if (ed < rag) discard;
          }
        }
      } else if (k < 3.5) {
        c = mix(vec3(0.20, 0.13, 0.08), vec3(0.30, 0.21, 0.13), vnoise(vec2(q.x * 3.0, q.y * 30.0)));                 // sleepers round a raised bed
        c *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.012, abs(fract(q.y / 0.16) - 0.5) * 0.16));
      } else if (k < 4.5) {
        // soil and rows of greens
        float row = smoothstep(0.25, 0.1, abs(fract(q.x / 0.4) - 0.5)) * step(0.3, vnoise(vec2(floor(q.x / 0.4) * 3.1, q.y * 3.0)));
        float lf = detail2(vWPos.xz, 0.7).b;
        c = mix(vec3(0.07, 0.05, 0.035) * (0.6 + 0.8 * detail2(vWPos.xz, 0.9).r), mix(vec3(0.05, 0.16, 0.03), vec3(0.20, 0.36, 0.08), lf), row * smoothstep(0.3, 0.55, lf + 0.2));
        rg = 0.95;
      } else if (k < 5.5) {
        // shed: painted lap siding, a door on the long side
        float lap = fract(q.y / 0.16);
        c = vec3(0.50, 0.52, 0.48) * (0.80 + 0.20 * lap) * (0.9 + 0.2 * vnoise(q * vec2(2.0, 9.0)));
        float door = step(abs(q.x - 1.3), 0.45) * step(q.y, 1.85) * step(2.9, q.x + 1.7);
        c = mix(c, vec3(0.20, 0.25, 0.22), door);
      } else {
        // shed roof: three-tab shingles
        vec2 sq = vec2(q.y / 0.3 + 0.5 * floor(q.x / 0.14), q.x / 0.14); vec2 sf = fract(sq);
        c = vec3(0.085, 0.085, 0.09) * (0.75 + 0.5 * hash21(floor(sq))) * (0.7 + 0.3 * smoothstep(0.0, 0.25, sf.y)) * (0.8 + 0.2 * smoothstep(0.0, 0.06, sf.x));
        rg = 0.95;
      }
      diffuseColor.rgb = c; roughnessFactor = rg; gAmbOcc = 0.85; gEnvOcc = 0.5;`,
    key: 'yards',
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = true;
  group.add(mesh);
  if (patios.length) group.add(patioFurniture(patios));

  // shrubs: lumpy mounds, some in flower
  if (shrubs.length) {
    const sg = new THREE.IcosahedronGeometry(1, 3), sp = sg.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < sp.count; i++) {
      v.fromBufferAttribute(sp, i); const n = v.clone().normalize();
      const d = 1 + 0.16 * Math.sin(n.x * 7.1 + n.y * 3.3) * Math.cos(n.z * 6.3 + n.y * 2.1) + 0.10 * Math.sin(n.x * 13.0 + n.z * 11.0 + n.y * 9.0);
      v.copy(n).multiplyScalar(d * 0.86); v.y = v.y * 0.78 + 0.55; if (v.y < 0) v.y = 0; sp.setXYZ(i, v.x, v.y, v.z);
    }
    // (the icosahedron comes unindexed: weld it first, or every facet is lit flat and the shrub reads as low-poly)
    const sgW = mergeVertices(sg.deleteAttribute('normal').deleteAttribute('uv') && sg); sgW.computeVertexNormals();
    const sm = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
      vertPars: `varying vec3 vLp; flat varying vec3 vTint;`, vertBegin: `vLp = position; vTint = instanceColor;`,
      fragPars: `varying vec3 vLp; flat varying vec3 vTint;`,
      frag: /* glsl */ `
        vec3 wn = normalize(vWNrm);
        vec4 d = triDetail(vWPos, wn, 0.45);
        float lf = d.b, cl = vnoise(vWPos.xz * 5.0 + vWPos.y * 4.0);
        vec3 c = mix(vec3(0.018, 0.055, 0.016), vec3(0.11, 0.24, 0.05), lf * (0.55 + 0.6 * cl));
        // flowers: clusters toward the top, in the plant's own colour (green tint means none)
        float bloom = step(0.25, vTint.r + vTint.b - vTint.g) * smoothstep(0.62, 0.74, triDetail(vWPos, wn, 0.9).a * 0.6 + 0.4 * vnoise(vWPos.xz * 9.0 + vWPos.y * 7.0)) * smoothstep(0.2, 0.7, vLp.y);
        c = mix(c, vTint, bloom);
        c *= mix(0.35, 1.0, smoothstep(0.0, 0.9, vLp.y)) * 0.7;                 // dark inside and underneath (the leaf shell is the lit surface)
        // a shrub is a mass of leaf clumps with dark holes between them, not a smooth dome: clumps catch the light,
        // the gaps fall into the plant's own shade
        float camDs = length(cameraPosition - vWPos);
        float nearS = smoothstep(70.0, 12.0, camDs);
        vec4 d2 = triDetail(vWPos, wn, 0.20);
        float gaps = smoothstep(0.42, 0.22, d2.a) * nearS;
        c *= mix(1.0, 0.32, gaps);
        c *= mix(1.0, 0.85 + 0.35 * d2.b, nearS);
        normal = normalize(normal + (vec3(lf, cl, d.a) - 0.5) * 0.9);
        diffuseColor.rgb = c; gAmbOcc = mix(0.45, 1.0, smoothstep(0.0, 1.0, vLp.y)); gEnvOcc = 0.3;`,
      key: 'shrub',
    });
    const im = new THREE.InstancedMesh(sgW, sm, shrubs.length), m = new THREE.Matrix4(), col = new THREE.Color();
    const FLOWERS = [[0.55, 0.12, 0.42], [0.30, 0.32, 0.75], [0.80, 0.70, 0.75], [0.75, 0.25, 0.20], [0.85, 0.75, 0.25]];
    shrubs.forEach((s, i) => {
      m.makeRotationY(s.c * 40).scale(new THREE.Vector3(s.s * (0.9 + 0.3 * ((s.c * 7) % 1)), s.s, s.s)).setPosition(s.x, H(s.x, s.z) - 0.08, s.z); im.setMatrixAt(i, m);
      const fl = s.c < 0.45 ? FLOWERS[Math.floor(s.c / 0.45 * FLOWERS.length)] : [0.1, 0.3, 0.1]; im.setColorAt(i, col.setRGB(fl[0], fl[1], fl[2]));
    });
    im.castShadow = true; im.receiveShadow = true;
    { const parts = splitInstanced(im, 220); group.add(...parts); nearShadowPool(group, parts); }
    // the leafy shell over each core: the tree crowns' own leaf cards, so the shrubs share their ragged outline and
    // light (the core underneath fills the holes with the plant's dark interior and carries the flowers)
    const lg = shrubLeafGeometry(), li = new THREE.InstancedMesh(lg, treeLeafMaterial(), shrubs.length);
    shrubs.forEach((s, i) => {
      m.makeRotationY(s.c * 40).scale(new THREE.Vector3(s.s * (0.9 + 0.3 * ((s.c * 7) % 1)), s.s, s.s)).setPosition(s.x, H(s.x, s.z) - 0.08, s.z); li.setMatrixAt(i, m);
      const g = 0.98 + 0.3 * ((s.c * 13) % 1); li.setColorAt(i, col.setRGB(g, g * (0.97 + 0.08 * ((s.c * 29) % 1)), g * 0.9));
    });
    // only near the eye (beyond a hundred metres the leaves are under a pixel and the core alone reads the same),
    // in small cells so the culling is tight; the core casts the shadow
    li.castShadow = false; li.receiveShadow = true; li.frustumCulled = false;
    const near = new THREE.Group(); near.userData.cullDist = 110;
    near.add(...splitInstanced(li, 70)); group.add(near);
  }
  return group;
}

// what people leave out on a back patio: a teak table with chairs under a parasol, a black bistro set, a kettle grill
// and a pair of Adirondack chairs. Each patio gets one set, turned to face the garden; the parasol canvas takes the
// patio's own colour.
function patioFurniture(patios) {
  const group = new THREE.Group(); group.userData.cullDist = 160;
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0 }), {
    frag: `diffuseColor.rgb *= 0.85 + 0.3 * vnoise(vWPos.xz * 9.0 + vWPos.y * 13.0); gAmbOcc = 0.8; gEnvOcc = 0.45;`, key: 'patiofurn' });
  const chair = (mb, x, z, a, teak) => {
    const c = Math.cos(a), s = Math.sin(a), P = (u, w) => [x + c * u - s * w, z + s * u + c * w];
    if (teak) mb.set('color', 0.36, 0.24, 0.14); else mb.set('color', 0.05, 0.055, 0.06);
    for (const [u, w] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) { const [px, pz] = P(u, w); mb.box(px, 0.22, pz, 0.04, 0.44, 0.04); }
    for (let i = 0; i < 4; i++) { const [px, pz] = P(0, -0.18 + i * 0.12); mb.matrix(new THREE.Matrix4().makeRotationY(-a).setPosition(px, 0.45, pz)); mb.box(0, 0, 0, 0.46, 0.025, 0.09); mb.matrix(null); }
    // the back rises behind the seat (away from the table), on two posts carried up from the back legs
    for (const u of [-0.2, 0.2]) { const [px, pz] = P(u, -0.235); mb.matrix(new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().makeRotationX(-0.16)).setPosition(px, 0.46, pz)); mb.box(0, 0.22, 0, 0.04, 0.46, 0.035); mb.matrix(null); }
    for (let i = 0; i < 3; i++) { const [px, pz] = P(0, -0.25 - i * 0.022); mb.matrix(new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().makeRotationX(-0.16)).setPosition(px, 0.6 + i * 0.13, pz)); mb.box(0, 0, 0, 0.44, 0.08, 0.022); mb.matrix(null); }
  };
  const sets = [
    (mb) => {                                                                  // teak dining set
      mb.set('color', 0.38, 0.25, 0.15);
      for (let i = 0; i < 7; i++) mb.box(0, 0.74, -0.42 + i * 0.14, 1.5, 0.03, 0.12);
      for (const [x, z] of [[-0.68, -0.4], [0.68, -0.4], [-0.68, 0.4], [0.68, 0.4]]) mb.box(x, 0.37, z, 0.06, 0.74, 0.06);
      chair(mb, -0.4, -0.75, 0, true); chair(mb, 0.4, -0.75, 0, true); chair(mb, -0.4, 0.75, Math.PI, true); chair(mb, 0.4, 0.75, Math.PI, true);
    },
    (mb) => {                                                                  // black bistro set
      mb.set('color', 0.05, 0.055, 0.06);
      mb.lathe([[0.0, 0.72], [0.36, 0.72], [0.36, 0.74], [0.0, 0.745]], 18);
      mb.tube([0, 0, 0], [0, 0.72, 0], 0.025, 6);
      for (let i = 0; i < 3; i++) { const a = i / 3 * 6.283; mb.tube([0, 0.05, 0], [Math.cos(a) * 0.3, 0.0, Math.sin(a) * 0.3], 0.018, 5); }
      chair(mb, 0, -0.65, 0, false); chair(mb, 0.1, 0.65, Math.PI + 0.3, false);
    },
    (mb) => {                                                                  // kettle grill and two Adirondack chairs
      mb.set('color', 0.03, 0.03, 0.032);
      mb.lathe([[0.0, 0.55], [0.22, 0.58], [0.29, 0.68], [0.3, 0.8], [0.29, 0.84], [0.25, 0.94], [0.15, 1.0], [0.0, 1.02]], 16, { cx: -0.9, cz: 0.2 });
      for (let i = 0; i < 3; i++) { const a = i / 3 * 6.283 + 0.4; mb.tube([-0.9 + Math.cos(a) * 0.12, 0.6, 0.2 + Math.sin(a) * 0.12], [-0.9 + Math.cos(a) * 0.3, 0.0, 0.2 + Math.sin(a) * 0.3], 0.015, 5); }
      for (const [x, a] of [[0.0, 0.2], [0.85, -0.25]]) {
        const col = x ? [0.62, 0.62, 0.58] : [0.16, 0.30, 0.36];
        mb.set('color', ...col);
        mb.matrix(new THREE.Matrix4().makeRotationY(a).setPosition(x, 0, -0.1));
        for (let i = 0; i < 5; i++) { mb.matrix(new THREE.Matrix4().makeRotationY(a).setPosition(x, 0, -0.1).multiply(new THREE.Matrix4().makeRotationX(0.12).setPosition(-0.26 + i * 0.13, 0.36, 0))); mb.box(0, 0, 0, 0.1, 0.025, 0.6); }
        mb.matrix(new THREE.Matrix4().makeRotationY(a).setPosition(x, 0, -0.1));
        for (const sx of [-0.36, 0.36]) { mb.box(sx, 0.3, -0.05, 0.04, 0.6, 0.04); mb.box(sx, 0.62, 0.05, 0.12, 0.025, 0.7); mb.box(sx, 0.2, 0.3, 0.04, 0.4, 0.04); }
        for (let i = 0; i < 5; i++) { mb.matrix(new THREE.Matrix4().makeRotationY(a).setPosition(x, 0, -0.1).multiply(new THREE.Matrix4().makeRotationX(-0.42).setPosition(-0.24 + i * 0.12, 0.75, 0.38))); mb.box(0, 0, 0, 0.1, 0.8 - Math.abs(i - 2) * 0.08, 0.025); }
        mb.matrix(null);
      }
    },
  ];
  const parasol = () => {
    const mb = new MB({ color: 3 });
    mb.set('color', 0.85, 0.85, 0.85);
    mb.lathe([[0.0, 2.42], [0.5, 2.3], [1.0, 2.12], [1.35, 2.0], [1.35, 1.92]], 32);
    // ribs under the canvas, from the runner on the pole out to each corner of the hem
    mb.set('color', 0.5, 0.5, 0.48);
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283 + 0.2; mb.tube([0, 2.38, 0], [Math.cos(a) * 1.33, 1.99, Math.sin(a) * 1.33], 0.008, 4); mb.tube([0, 1.85, 0], [Math.cos(a) * 0.7, 2.18, Math.sin(a) * 0.7], 0.007, 4); }
    mb.set('color', 0.55, 0.55, 0.52); mb.tube([0, 0, 0], [0, 2.45, 0], 0.022, 6); mb.lathe([[0.0, 0.0], [0.22, 0.0], [0.22, 0.06], [0.0, 0.07]], 12);
    return mb.build();
  };
  const m = new THREE.Matrix4(), col = new THREE.Color();
  sets.forEach((build, si) => {
    const list = patios.filter((p) => p.set % 3 === si); if (!list.length) return;
    const mb = new MB({ color: 3 }); build(mb);
    const im = new THREE.InstancedMesh(mb.build(), mat, list.length);
    list.forEach((p, i) => { m.makeRotationY(p.rot).setPosition(p.x, p.y, p.z); im.setMatrixAt(i, m); });
    im.castShadow = true; im.receiveShadow = true;
    { const parts = splitInstanced(im, 160); group.add(...parts); nearShadowPool(group, parts); }
  });
  // a parasol over most of the teak sets and some of the bistro sets
  const under = patios.filter((p) => (p.set % 3 === 0 && p.c < 0.75) || (p.set % 3 === 1 && p.c < 0.35));
  if (under.length) {
    const CANVAS = [[0.86, 0.84, 0.76], [0.20, 0.36, 0.30], [0.62, 0.16, 0.12], [0.18, 0.26, 0.44], [0.80, 0.62, 0.24]];
    const pm = new THREE.InstancedMesh(parasol(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), {
      frag: `diffuseColor.rgb *= 0.9 + 0.2 * vnoise(vWPos.xz * 3.0); gAmbOcc = 0.85;`, key: 'parasol' }), under.length);
    under.forEach((p, i) => { m.makeRotationY(p.rot).setPosition(p.x, p.y, p.z); pm.setMatrixAt(i, m); const k = CANVAS[Math.floor(p.c * 97) % CANVAS.length]; pm.setColorAt(i, col.setRGB(k[0], k[1], k[2])); });
    pm.castShadow = true; pm.receiveShadow = true;
    { const parts = splitInstanced(pm, 160); group.add(...parts); nearShadowPool(group, parts); }
  }
  return group;
}
