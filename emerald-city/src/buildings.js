// Procedural city: massing generator + one facade shader (curtain wall, ribbon, punched,
// brick, fins, houses) with interior mapping, lit rooms, storefronts and fake skyline reflections.
import * as THREE from 'three';
import { MB, rng, rectPts, chamferPts, ellipsePts, roundRectPts, smoothstep, lerp } from './util.js';
import { H, aveX, stZ, N_AVE, N_ST, BLOCK_INSET, addCollider } from './world.js';
import { patch } from './atmosphere.js';

const FACADE_PARS = /* glsl */ `
varying vec2 vFuv; flat varying vec4 vInfo; flat varying vec3 vTint; flat varying vec3 vGlass; flat varying float vTop;
float aaStep(float e, float x){ float fw = fwidth(x) * 0.7 + 1e-5; return smoothstep(e - fw, e + fw, x); }
float box2(vec2 p, vec2 lo, vec2 hi){ return aaStep(lo.x, p.x) * (1.0 - aaStep(hi.x, p.x)) * aaStep(lo.y, p.y) * (1.0 - aaStep(hi.y, p.y)); }
`;

const FACADE_FRAG = /* glsl */ `
{
  vec3 Nw = normalize(vWNrm);
  float seed = floor(vInfo.x + 0.5), style = floor(vInfo.y + 0.5), floorH = vInfo.z, bayW = vInfo.w;
  vec3 vdir = normalize(vWPos - cameraPosition);
  float camD = length(vWPos - cameraPosition);
  float near = smoothstep(260.0, 40.0, camD);
  if (Nw.y > 0.2) {
    // ---------- roofs ----------
    float n = vnoise(vWPos.xz * 0.7), n2 = vnoise(vWPos.xz * 6.0);
    vec3 rc = style > 4.5 ? vGlass * (0.8 + 0.25 * step(0.5, fract(vWPos.y * 2.2 + n2 * 0.3)))
                          : mix(vec3(0.10, 0.10, 0.105), vec3(0.36, 0.35, 0.33), pow(hash11(seed * 7.3), 2.2));
    diffuseColor.rgb = rc * (0.75 + 0.4 * n) * (0.9 + 0.2 * n2);
    roughnessFactor = 0.92; metalnessFactor = 0.0;
    gAmbOcc = 0.9;
  } else {
    float v = vFuv.y, u = vFuv.x;
    float g0 = style > 4.5 ? 0.0 : floorH * 1.4;
    bool store = v < g0;
    float fl = store ? 0.0 : floor((v - g0) / floorH) + 1.0;
    float fy = store ? clamp(v / g0, 0.0, 1.0) : fract((v - g0) / floorH);
    float bw = store ? bayW * 2.0 : bayW;
    float bx = u / bw; float bay = floor(bx); float fx = fract(bx);
    vec2 wid = vec2(bay, fl) + seed * 17.0;
    float h1 = hash21(wid), h2 = hash21(wid + 31.7);
    // cells per pixel -> blend toward averages far away to avoid shimmer
    float lod = smoothstep(0.30, 1.1, fwidth(u) / bw + fwidth(v) / floorH);

    float glass = 0.0, spandrel = 0.0, recess = 0.0;
    vec2 lo = vec2(0.0), hi = vec2(1.0);
    vec3 wall = vTint; float wallRough = 0.78; float wallMetal = 0.0;
    float streak = vnoise(vec2(u * 0.9 + seed, v * 0.045));
    float panel = hash21(vec2(bay, fl) + seed * 3.0);
    if (store) {
      lo = vec2(0.05, 0.10); hi = vec2(0.95, 0.76);
      wall = mix(vTint * 0.55, vec3(0.06), 0.5);
    } else if (style < 0.5) {            // glass curtain wall
      lo = vec2(0.03, 0.0); hi = vec2(0.97, 1.0);
      spandrel = 1.0 - aaStep(0.26, fy);
      wall = vTint; wallRough = 0.35; wallMetal = 0.9;
    } else if (style < 1.5) {            // ribbon windows
      lo = vec2(0.015, 0.36); hi = vec2(0.985, 0.88);
      wall *= 0.92 + 0.08 * panel;
    } else if (style < 2.5) {            // punched masonry grid
      lo = vec2(0.17, 0.20); hi = vec2(0.83, 0.84);
      wall *= 0.90 + 0.10 * panel;
      wall *= 1.0 - 0.10 * (aaStep(0.97, fx) + 1.0 - aaStep(0.03, fx));       // pilaster joints
    } else if (style < 3.5) {            // brick
      lo = vec2(0.25, 0.20); hi = vec2(0.75, 0.82);
      vec2 bq = vec2(u / 0.30 + 0.5 * floor(v / 0.10), v / 0.10); vec2 bf = fract(bq);
      float mortar = 1.0 - box2(bf, vec2(0.05, 0.12), vec2(0.95, 0.88));
      wall *= mix(1.0, 0.72 + 0.5 * hash21(floor(bq) + seed), near * 0.8 + 0.2);
      wall = mix(wall, vec3(0.36, 0.34, 0.31), mortar * 0.5 * near);
      // stone lintel + sill
      float lint = box2(vec2(fx, fy), vec2(0.21, 0.82), vec2(0.79, 0.90)) + box2(vec2(fx, fy), vec2(0.21, 0.14), vec2(0.79, 0.20));
      wall = mix(wall, vec3(0.50, 0.47, 0.42), clamp(lint, 0.0, 1.0));
      wallRough = 0.9;
    } else if (style < 4.5) {            // dark glass with vertical fins
      lo = vec2(0.13, 0.0); hi = vec2(0.87, 1.0);
      spandrel = 1.0 - aaStep(0.20, fy);
      wall = vTint; wallRough = 0.4; wallMetal = 0.6;
    } else {                             // houses: lap siding
      lo = vec2(0.28, 0.32); hi = vec2(0.72, 0.80);
      wall *= 0.86 + 0.14 * aaStep(0.5, fract(v / 0.2));
      wall *= 0.9 + 0.2 * streak;
    }
    glass = box2(vec2(fx, fy), lo, hi);
    if (style > 4.5) glass *= step(0.30, h1);
    vec2 wuv = clamp((vec2(fx, fy) - lo) / (hi - lo), 0.0, 1.0);
    recess = (smoothstep(0.86, 1.0, wuv.y) * 0.6 + smoothstep(0.10, 0.0, wuv.x) * 0.35) * step(1.5, style) * (1.0 - float(store));

    // weathering + contact darkening on the solid parts
    wall *= 0.86 + 0.20 * streak;
    wall *= mix(0.72, 1.0, smoothstep(0.0, 7.0, v));

    // ---------- glass ----------
    vec3 gcol = (style > 4.5 ? vec3(0.16, 0.20, 0.24) : vGlass) * (0.82 + 0.36 * h2);
    gcol = mix(gcol, vGlass * 0.6 + vTint * 0.25, spandrel);
    float see = glass * (1.0 - spandrel);             // transparent vision glass
    // blinds pulled part-way down
    float blindLvl = max(0.0, h1 - 0.45) * 1.3 * step(0.5, style) * (1.0 - float(store));
    float blind = see * step(1.0 - blindLvl, wuv.y) * (1.0 - lod);

    // ---------- interior mapping: a lit room behind every pane ----------
    vec3 T = normalize(cross(Nw, vec3(0.0, 1.0, 0.0)));
    vec3 vt = vec3(dot(vdir, T), vdir.y, max(-dot(vdir, Nw), 1e-3));
    float roomW = store ? 1.0 : 2.0;
    vec2 rid = vec2(floor(bx / roomW), fl) + seed * 5.0;
    float rh = hash21(rid), rh2 = hash21(rid + 9.1);
    vec3 ro = vec3(fract(bx / roomW), fy, 0.0);
    vec3 rd = vt / vec3(roomW * bw, store ? g0 : floorH, store ? 9.0 : 5.5);
    vec3 tm = (step(0.0, rd) - ro) / (rd + sign(rd) * 1e-5 + 1e-6);
    float tt = min(min(tm.x, tm.y), tm.z);
    vec3 hp = ro + rd * tt;
    float isBack = step(tm.z, min(tm.x, tm.y));
    float isCeil = (1.0 - isBack) * step(tm.y, tm.x) * step(0.0, rd.y);
    float isFloor = (1.0 - isBack) * step(tm.y, tm.x) * (1.0 - step(0.0, rd.y));
    float isSide = (1.0 - isBack) * (1.0 - step(tm.y, tm.x));
    float ceilLight = 0.55 + 0.9 * step(0.5, fract(hp.x * 3.0)) * step(0.3, fract(hp.z * 2.0 + 0.2));
    float backDetail = 0.55 + 0.30 * step(0.5, hash21(floor(hp.xy * vec2(4.0, 2.0)) + rid)) - 0.25 * step(hp.y, 0.38) * step(0.3, hash21(floor(hp.xx * 5.0) + rid));
    float shadeR = isBack * backDetail + isCeil * ceilLight + isFloor * 0.28 + isSide * 0.42;
    shadeR *= 1.0 - 0.35 * hp.z;
    vec3 roomTint = mix(vec3(1.0, 0.78, 0.52), vec3(0.78, 0.90, 1.0), step(0.62, rh2));
    roomTint = mix(roomTint, vec3(0.55, 0.7, 1.0) * 0.8, step(0.93, rh2) * step(4.5, style));
    float officeHours = store ? 0.92 : mix(0.34, 0.62, hash11(seed * 1.7));
    float lit = step(rh, officeHours) * uNight;
    float litAvg = officeHours * uNight;
    float shop = 0.6 + 0.5 * step(0.5, fract(hp.x * 2.0 + rh)) * step(hp.y, 0.55) + 0.4 * step(0.72, hp.y);
    vec3 interior = roomTint * shadeR * (lit * (store ? 0.62 * shop : 0.60) + (uAmb.g * 0.9 + uLightCol.g * 0.04) * 0.35);
    vec3 interiorAvg = roomTint * 0.5 * (litAvg * 1.5 + uAmb.g * 0.3);
    interior = mix(interior, interiorAvg, lod);
    float F = 0.06 + 0.94 * pow(1.0 - max(dot(-vdir, Nw), 0.0), 5.0);
    totalEmissiveRadiance += interior * see * (1.0 - blind) * (1.0 - F) * (1.0 - recess * 0.5);
    totalEmissiveRadiance += vec3(1.0, 0.86, 0.66) * blind * lit * 0.55;

    // ---------- storefront signage ----------
    if (store && style < 4.5) {
      float sb = box2(vec2(fx, fy), vec2(0.10, 0.80), vec2(0.90, 0.95)) * step(0.42, h1);
      vec3 sc = 0.5 + 0.5 * cos(6.2831 * (h2 + vec3(0.0, 0.33, 0.67)));
      sc = mix(sc, vec3(1.0, 0.9, 0.75), step(0.7, h1));
      float letters = step(0.35, vnoise(vec2(u * 2.2, bay * 3.0))) * step(0.18, abs(fract(u * 0.9) - 0.5));
      wall = mix(wall, sc * 0.25, sb);
      totalEmissiveRadiance += sc * sb * (0.25 + 0.75 * letters) * uNight * 1.9 * (1.0 - lod * 0.5);
      // awning shadow line
      wall *= 1.0 - 0.3 * box2(vec2(fx, fy), vec2(0.0, 0.76), vec2(1.0, 0.80));
    }

    // ---------- compose surface ----------
    diffuseColor.rgb = mix(wall, gcol, glass);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.58, 0.50), blind);
    diffuseColor.rgb *= 1.0 - recess * glass * 0.5;
    roughnessFactor = mix(wallRough, 0.13 + 0.07 * h2, glass * (1.0 - blind));
    metalnessFactor = mix(wallMetal, 0.92, glass * (1.0 - blind));
    // every pane sits at a slightly different angle: breaks reflections up like real glazing
    normal = normalize(normal + (hash32(wid) - 0.5) * 0.045 * glass * (1.0 - lod));

    // reflections: street-level occlusion + a fake skyline in the mirror
    vec3 R = reflect(vdir, Nw);
    float az = atan(R.z, R.x);
    float sil = (0.06 + 0.42 * vnoise(vec2(az * 6.0 + seed, seed * 0.37)) * vnoise(vec2(az * 23.0, 1.0 + seed))) * (1.0 - smoothstep(30.0, 220.0, v));
    float occl = smoothstep(sil + 0.025, sil - 0.025, R.y);
    gEnvOcc = mix(1.0, 0.16, occl) * mix(0.55, 1.0, smoothstep(0.0, 60.0, v));
    gAmbOcc = mix(0.42, 1.0, smoothstep(0.0, 45.0, v));
    // lit windows of the mirrored skyline at night
    totalEmissiveRadiance += vec3(1.0, 0.8, 0.55) * occl * glass * uNight * 0.05 * smoothstep(0.55, 0.7, vnoise(vec2(az * 40.0, R.y * 60.0))) * (1.0 - lod);

    // street-level light bounce after dark
    totalEmissiveRadiance += diffuseColor.rgb * (1.0 - metalnessFactor) * vec3(1.0, 0.74, 0.48) * uNight * (0.14 * exp(-v / 22.0) + 0.025);
    // architectural crown lighting
    float crown = smoothstep(vTop - 5.5, vTop - 4.5, v) * step(0.55, hash11(seed * 3.1)) * step(60.0, vTop);
    vec3 cc = mix(vec3(0.75, 0.9, 1.0), 0.5 + 0.5 * cos(6.2831 * (hash11(seed * 9.0) + vec3(0.0, 0.33, 0.67))), 0.6);
    totalEmissiveRadiance += cc * crown * uNight * 2.2 * (1.0 - glass * 0.5);
  }
}
`;

function facadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0 });
  return patch(m, {
    vertPars: /* glsl */ `attribute vec4 aInfo; attribute vec3 aTint; attribute vec3 aGlass; attribute float aTop;
      varying vec2 vFuv; flat varying vec4 vInfo; flat varying vec3 vTint; flat varying vec3 vGlass; flat varying float vTop;`,
    vert: /* glsl */ `vFuv = uv; vInfo = aInfo; vTint = aTint; vGlass = aGlass; vTop = aTop;`,
    fragPars: FACADE_PARS, frag: FACADE_FRAG,
  });
}

const GLASS = [[0.24, 0.40, 0.52], [0.20, 0.38, 0.40], [0.09, 0.11, 0.14], [0.34, 0.25, 0.16], [0.45, 0.50, 0.56], [0.16, 0.28, 0.42], [0.30, 0.42, 0.38]];
const STONE = [[0.52, 0.50, 0.47], [0.66, 0.61, 0.52], [0.20, 0.20, 0.22], [0.74, 0.73, 0.70], [0.42, 0.40, 0.38], [0.58, 0.52, 0.46]];
const BRICK = [[0.30, 0.13, 0.09], [0.36, 0.26, 0.19], [0.26, 0.11, 0.085], [0.40, 0.33, 0.26], [0.20, 0.14, 0.12]];
const SIDING = [[0.62, 0.64, 0.62], [0.30, 0.38, 0.42], [0.55, 0.50, 0.38], [0.24, 0.30, 0.26], [0.68, 0.62, 0.52], [0.42, 0.24, 0.20], [0.76, 0.76, 0.72]];
const ROOFS = [[0.10, 0.10, 0.11], [0.16, 0.13, 0.11], [0.12, 0.14, 0.13], [0.22, 0.20, 0.19]];

export function cityHeight(x, z) {
  const core = Math.exp(-(((x - 430) / 250) ** 2) - ((z - 1010) / 400) ** 2);
  const bell = Math.exp(-(((x - 430) / 300) ** 2) - ((z - 350) / 250) ** 2);
  let h = 14 + 240 * core + 80 * bell;
  h *= 0.30 + 0.70 * smoothstep(40, 260, x);
  h *= 1 - 0.6 * smoothstep(1380, 1560, z);
  return h;
}

export function createCity() {
  const mb = new MB({ aInfo: 4, aTint: 3, aGlass: 3, aTop: 1 });
  const rf = new MB();
  const R = rng(206);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const beacons = [], lots = [], yards = [];

  const setStyle = (style, tint, glass, floorH, bayW, top) => {
    mb.set('aInfo', Math.floor(R() * 997), style, floorH, bayW).set('aTint', ...tint).set('aGlass', ...glass).set('aTop', top);
  };
  const lotGround = (l) => {
    const a = H(l.x0, l.z0), b = H(l.x1, l.z0), c = H(l.x0, l.z1), d = H(l.x1, l.z1);
    return [Math.min(a, b, c, d), Math.max(a, b, c, d)];
  };
  const footprint = (x0, z0, x1, z1, kind) => {
    const w = x1 - x0, d = z1 - z0, m = Math.min(w, d);
    if (kind === 1) return chamferPts(x0, z0, x1, z1, m * 0.16);
    if (kind === 2) return roundRectPts(x0, z0, x1, z1, m * 0.28, 6);
    if (kind === 3) return ellipsePts((x0 + x1) / 2, (z0 + z1) / 2, w / 2, d / 2, 32);
    return rectPts(x0, z0, x1, z1);
  };
  const roofKit = (x0, z0, x1, z1, y, amount) => {
    const w = x1 - x0, d = z1 - z0;
    // parapet
    const t = 0.35, ph = 0.9;
    rf.box((x0 + x1) / 2, y + ph / 2, z0 + t / 2, w, ph, t); rf.box((x0 + x1) / 2, y + ph / 2, z1 - t / 2, w, ph, t);
    rf.box(x0 + t / 2, y + ph / 2, (z0 + z1) / 2, t, ph, d); rf.box(x1 - t / 2, y + ph / 2, (z0 + z1) / 2, t, ph, d);
    const n = Math.floor(amount * (1 + R() * 3));
    for (let i = 0; i < n; i++) {
      const bw = lerp(2.5, Math.max(3, w * 0.4), R()), bd = lerp(2.5, Math.max(3, d * 0.4), R()), bh = lerp(1.6, 5, R() * R());
      const bx = lerp(x0 + bw / 2 + 1.5, x1 - bw / 2 - 1.5, R()), bz = lerp(z0 + bd / 2 + 1.5, z1 - bd / 2 - 1.5, R());
      if (w > bw + 4 && d > bd + 4) rf.box(bx, y + bh / 2, bz, bw, bh, bd);
    }
  };

  function tower(l, h, o = {}) {
    const [g, gmax] = lotGround(l);
    const base = g - 2.5, top = g + h;
    const tall = h > 55;
    let style = o.style;
    if (style === undefined) {
      const r = R();
      if (h > 95) style = r < 0.45 ? 0 : r < 0.72 ? 4 : r < 0.88 ? 1 : 2;
      else if (h > 32) style = r < 0.28 ? 0 : r < 0.48 ? 1 : r < 0.72 ? 2 : r < 0.84 ? 4 : 3;
      else style = r < 0.42 ? 3 : r < 0.72 ? 2 : r < 0.88 ? 1 : 0;
    }
    const glass = o.glass || pick(GLASS);
    let tint = o.tint || (style === 3 ? pick(BRICK) : style === 0 ? glass.map((v) => v * 0.55 + 0.08) : style === 4 ? [0.07, 0.075, 0.085] : pick(STONE));
    if (style === 4 && R() < 0.4) tint = [0.5, 0.5, 0.52];
    const floorH = style === 3 ? 3.4 : lerp(3.7, 4.3, R());
    const bayW = style === 0 ? lerp(1.5, 2.6, R()) : style === 4 ? lerp(1.3, 2.0, R()) : style === 1 ? lerp(3, 6, R()) : style === 3 ? lerp(2.6, 3.4, R()) : lerp(2.8, 4.2, R());
    setStyle(style, tint, glass, floorH, bayW, h);
    addCollider(l.x0, l.z0, l.x1, l.z1);
    lots.push({ ...l, h, g });
    if (!tall) {
      const ins = R() * 1.2;
      const x0 = l.x0 + ins, x1 = l.x1 - ins, z0 = l.z0 + ins, z1 = l.z1 - ins;
      const sb = h > 22 && R() < 0.4 ? h * lerp(0.6, 0.85, R()) : h;
      mb.prism(rectPts(x0, z0, x1, z1), base, g + sb, { vBase: g });
      roofKit(x0, z0, x1, z1, g + sb, 0.8);
      if (sb < h) {
        const i2 = lerp(2.5, 6, R());
        mb.prism(rectPts(x0 + i2, z0 + i2, x1 - i2, z1 - i2), g + sb, top, { vBase: g });
        roofKit(x0 + i2, z0 + i2, x1 - i2, z1 - i2, top, 1);
      }
      if (style === 3 && R() < 0.3) {
        // rooftop water tank
        const tx = lerp(x0 + 4, x1 - 4, R()), tz = lerp(z0 + 4, z1 - 4, R());
        rf.lathe([[1.5, g + sb + 2.2], [1.6, g + sb + 5.4], [0.1, g + sb + 6.6]], 10, { cx: tx, cz: tz });
        for (const [ox, oz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) rf.box(tx + ox, g + sb + 1.1, tz + oz, 0.2, 2.2, 0.2);
      }
      return;
    }
    // podium + tower (+ setback, crown)
    const w = l.x1 - l.x0, d = l.z1 - l.z0;
    const ph = floorH * 1.4 + floorH * Math.floor(1 + R() * 4);
    mb.prism(rectPts(l.x0, l.z0, l.x1, l.z1), base, g + ph, { vBase: g });
    roofKit(l.x0, l.z0, l.x1, l.z1, g + ph, 0.3);
    const ix = w * lerp(0.07, 0.2, R()), iz = d * lerp(0.07, 0.2, R());
    const ox = (R() - 0.5) * ix, oz = (R() - 0.5) * iz;
    let x0 = l.x0 + ix + ox, x1 = l.x1 - ix + ox, z0 = l.z0 + iz + oz, z1 = l.z1 - iz + oz;
    // keep slender proportions on very tall towers
    const maxW = 30 + h * 0.14;
    if (x1 - x0 > maxW) { const c = (x0 + x1) / 2; x0 = c - maxW / 2; x1 = c + maxW / 2; }
    if (z1 - z0 > maxW * 1.25) { const c = (z0 + z1) / 2; z0 = c - maxW * 0.62; z1 = c + maxW * 0.62; }
    const kr = R();
    const kind = o.kind !== undefined ? o.kind : kr < 0.56 ? 0 : kr < 0.80 ? 1 : kr < 0.94 ? 2 : 3;
    const crown = R();
    const hs = R() < 0.5 ? h * lerp(0.70, 0.9, R()) : h;
    let yTop = g + hs;
    const slant = crown < 0.28 && hs === h;
    if (slant) {
      const ax = R() < 0.5, sgn = R() < 0.5 ? 1 : -1, rise = lerp(8, 22, R());
      const c0 = ax ? (x0 + x1) / 2 : (z0 + z1) / 2, half = ax ? (x1 - x0) / 2 : (z1 - z0) / 2;
      mb.prism(footprint(x0, z0, x1, z1, kind), g + ph - 0.5, (x, z) => top + sgn * rise * ((ax ? x : z) - c0) / half * 0.5 - rise * 0.5, { vBase: g });
    } else {
      mb.prism(footprint(x0, z0, x1, z1, kind), g + ph - 0.5, yTop, { vBase: g });
      if (hs < h) {
        const i2 = lerp(3, 7, R());
        x0 += i2; x1 -= i2; z0 += i2; z1 -= i2;
        mb.prism(footprint(x0, z0, x1, z1, kind), yTop, top, { vBase: g });
        yTop = top;
      }
      if (kind === 0 || kind === 1) roofKit(x0, z0, x1, z1, yTop, 1.2);
      // mechanical penthouse
      const mx = (x1 - x0) * 0.5, mz = (z1 - z0) * 0.5, mh = lerp(4, 9, R());
      rf.box((x0 + x1) / 2, yTop + mh / 2, (z0 + z1) / 2, mx, mh, mz);
      if (crown > 0.72) {
        const sh = lerp(14, 40, R()) * (h > 150 ? 1.4 : 1);
        rf.tube([(x0 + x1) / 2, yTop + mh, (z0 + z1) / 2], [(x0 + x1) / 2, yTop + mh + sh, (z0 + z1) / 2], 0.5, 6, 0.08);
        if (h > 110) beacons.push([(x0 + x1) / 2, yTop + mh + sh + 0.3, (z0 + z1) / 2]);
      }
    }
    if (h > 120) { beacons.push([x0 + 1, top + 1.2, z0 + 1], [x1 - 1, top + 1.2, z1 - 1]); }
  }

  function house(l) {
    const [g] = lotGround(l);
    const w = l.x1 - l.x0, d = l.z1 - l.z0;
    const eave = lerp(5.5, 8.5, R()), ridge = lerp(2.2, 4, R());
    const tint = pick(SIDING), roofC = pick(ROOFS);
    setStyle(5, tint, roofC, 3.0, lerp(2.2, 3.2, R()), eave);
    addCollider(l.x0, l.z0, l.x1, l.z1);
    lots.push({ ...l, h: eave + ridge, g });
    const base = g - 2.5, ye = g + eave, yr = ye + ridge;
    const alongX = R() < 0.5;
    const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    const ov = 0.5;
    if (alongX) {
      // ridge runs along X; gables face +/-X
      const pts = [[l.x0, l.z0], [l.x1, l.z0], [l.x1, cz], [l.x1, l.z1], [l.x0, l.z1], [l.x0, cz]];
      mb.prism(pts, base, (x, z) => (Math.abs(z - cz) < 0.01 ? yr : ye), { vBase: g, cap: false });
      mb.quadN([l.x0 - ov, ye - 0.25, l.z0 - ov], [l.x1 + ov, ye - 0.25, l.z0 - ov], [l.x1 + ov, yr, cz], [l.x0 - ov, yr, cz], null);
      mb.quadN([l.x0 - ov, ye - 0.25, l.z1 + ov], [l.x0 - ov, yr, cz], [l.x1 + ov, yr, cz], [l.x1 + ov, ye - 0.25, l.z1 + ov], null);
    } else {
      const pts = [[l.x0, l.z0], [cx, l.z0], [l.x1, l.z0], [l.x1, l.z1], [cx, l.z1], [l.x0, l.z1]];
      mb.prism(pts, base, (x) => (Math.abs(x - cx) < 0.01 ? yr : ye), { vBase: g, cap: false });
      mb.quadN([l.x0 - ov, ye - 0.25, l.z0 - ov], [cx, yr, l.z0 - ov], [cx, yr, l.z1 + ov], [l.x0 - ov, ye - 0.25, l.z1 + ov], null);
      mb.quadN([l.x1 + ov, ye - 0.25, l.z0 - ov], [l.x1 + ov, ye - 0.25, l.z1 + ov], [cx, yr, l.z1 + ov], [cx, yr, l.z0 - ov], null);
    }
    void w; void d;
  }

  // ---------- signature towers ----------
  const SPECIAL = new Map();
  const concave = (cx, cz, w, d, sag, seg = 12) => {
    const p = [], x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    p.push([x0, z0]);
    for (let i = 0; i <= seg; i++) { const t = i / seg; p.push([x1 - Math.sin(Math.PI * t) * sag, lerp(z0, z1, t)]); }
    for (let i = 0; i <= seg; i++) { const t = i / seg; p.push([x0 + Math.sin(Math.PI * t) * sag, lerp(z1, z0, t)]); }
    p.pop();
    return p;
  };
  SPECIAL.set('4,18', (l) => {          // the black three-tiered giant
    const [g] = lotGround(l); const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    addCollider(l.x0, l.z0, l.x1, l.z1); lots.push({ ...l, h: 284, g });
    setStyle(2, [0.30, 0.29, 0.30], [0.10, 0.12, 0.15], 4.2, 3.5, 12);
    mb.prism(rectPts(l.x0, l.z0, l.x1, l.z1), g - 3, g + 12, { vBase: g });
    setStyle(4, [0.035, 0.038, 0.045], [0.085, 0.10, 0.125], 3.9, 1.5, 284);
    mb.prism(concave(cx, cz - 20, 46, 34, 7), g + 11, g + 198, { vBase: g, smooth: false });
    mb.prism(concave(cx + 3, cz + 18, 44, 34, 7), g + 11, g + 240, { vBase: g });
    mb.prism(concave(cx - 2, cz, 40, 38, 6), g + 11, g + 284, { vBase: g });
    rf.box(cx - 2, g + 288, cz, 16, 8, 14);
    rf.tube([cx - 6, g + 292, cz - 3], [cx - 6, g + 318, cz - 3], 0.4, 6, 0.08);
    rf.tube([cx + 3, g + 292, cz + 3], [cx + 3, g + 312, cz + 3], 0.4, 6, 0.08);
    beacons.push([cx - 6, g + 318.5, cz - 3], [cx + 3, g + 312.5, cz + 3], [cx - 20, g + 285, cz - 16], [cx + 18, g + 285, cz + 16]);
  });
  SPECIAL.set('2,16', (l) => {          // rose-granite tower with a stepped pyramid crown
    const [g] = lotGround(l); const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    addCollider(l.x0, l.z0, l.x1, l.z1); lots.push({ ...l, h: 235, g });
    setStyle(2, [0.50, 0.40, 0.37], [0.16, 0.30, 0.36], 4.0, 3.2, 235);
    mb.prism(rectPts(l.x0 + 2, l.z0 + 2, l.x1 - 2, l.z1 - 2), g - 3, g + 22, { vBase: g });
    let s = 23;
    mb.prism(chamferPts(cx - s, cz - s, cx + s, cz + s, 5), g + 21, g + 190, { vBase: g });
    let y = g + 190;
    for (let k = 0; k < 5; k++) { s -= 3.6; mb.prism(chamferPts(cx - s, cz - s, cx + s, cz + s, 3), y, y + 8, { vBase: g }); y += 8; }
    rf.lathe([[s, y], [0.3, y + 16]], 4, { cx, cz, flat: true, a0: Math.PI / 4, a1: Math.PI * 2 + Math.PI / 4 });
    beacons.push([cx, y + 16.6, cz]);
  });
  SPECIAL.set('5,11', (l) => {          // twin cylindrical hotel towers
    const [g] = lotGround(l); const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    addCollider(l.x0, l.z0, l.x1, l.z1); lots.push({ ...l, h: 140, g });
    setStyle(1, [0.60, 0.58, 0.54], [0.20, 0.26, 0.30], 4.0, 4.5, 20);
    mb.prism(rectPts(l.x0, l.z0, l.x1, l.z1), g - 3, g + 20, { vBase: g });
    roofKit(l.x0, l.z0, l.x1, l.z1, g + 20, 0.4);
    setStyle(1, [0.72, 0.70, 0.66], [0.22, 0.28, 0.33], 3.1, 3.3, 138);
    mb.prism(ellipsePts(cx, cz - 25, 16.5, 16.5, 40), g + 19, g + 122, { vBase: g, smooth: true });
    mb.prism(ellipsePts(cx, cz + 25, 16.5, 16.5, 40), g + 19, g + 138, { vBase: g, smooth: true });
    rf.lathe([[10, g + 122], [10, g + 126], [0.1, g + 127]], 20, { cx, cz: cz - 25 });
    rf.lathe([[10, g + 138], [10, g + 142], [0.1, g + 143]], 20, { cx, cz: cz + 25 });
    beacons.push([cx, g + 144, cz + 25]);
  });
  SPECIAL.set('1,20', (l) => {          // the old white terracotta tower
    const [g] = lotGround(l); const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    addCollider(l.x0, l.z0, l.x1, l.z1); lots.push({ ...l, h: 140, g });
    setStyle(2, [0.74, 0.72, 0.67], [0.14, 0.17, 0.19], 3.5, 2.6, 46);
    mb.prism(rectPts(cx - 20, l.z0 + 6, cx + 20, l.z1 - 6), g - 3, g + 46, { vBase: g });
    roofKit(cx - 20, l.z0 + 6, cx + 20, l.z1 - 6, g + 46, 0.3);
    setStyle(2, [0.78, 0.76, 0.71], [0.14, 0.17, 0.19], 3.5, 2.5, 110);
    mb.prism(rectPts(cx - 8.5, cz - 8.5, cx + 8.5, cz + 8.5), g + 45, g + 110, { vBase: g });
    setStyle(5, [0.78, 0.76, 0.71], [0.62, 0.60, 0.56], 3.5, 2.5, 110);
    mb.lathe([[9.6, g + 110], [0.4, g + 136]], 4, { cx, cz, flat: true, a0: Math.PI / 4, a1: Math.PI * 2 + Math.PI / 4 });
    rf.tube([cx, g + 136, cz], [cx, g + 146, cz], 0.25, 5, 0.05);
    beacons.push([cx, g + 146.4, cz]);
  });

  // ---------- fill the grid ----------
  for (let i = 0; i < N_AVE - 1; i++) for (let j = 0; j < N_ST - 1; j++) {
    const x0 = aveX(i) + BLOCK_INSET, x1 = aveX(i + 1) - BLOCK_INSET, z0 = stZ(j) + BLOCK_INSET, z1 = stZ(j + 1) - BLOCK_INSET;
    if (i >= 2 && i <= 4 && j >= 6 && j <= 8) continue;      // Seattle Center
    if (i === 1 && j === 2) continue;                        // Kerry Park
    const sp = SPECIAL.get(i + ',' + j);
    if (sp) { sp({ x0, z0, x1, z1 }); continue; }
    const cz = (z0 + z1) / 2;
    if (j <= 4) {
      // Queen Anne: detached houses with yards
      const rows = 2, cols = 5;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const lw = (x1 - x0) / rows, ld = (z1 - z0) / cols;
        const lx0 = x0 + r * lw, lz0 = z0 + c * ld;
        yards.push({ x0: lx0, z0: lz0, x1: lx0 + lw, z1: lz0 + ld });
        if (R() < 0.08) continue;
        const hw = lerp(9, 12.5, R()), hd = lerp(9.5, Math.min(13, ld - 4), R());
        const hx = r === 0 ? lx0 + 5 : lx0 + lw - 5 - hw, hz = lz0 + (ld - hd) / 2 + (R() - 0.5) * 2;
        if (j === 3 && i === 1 && R() < 0.5) continue;      // keep the Kerry Park view corridor airy
        house({ x0: hx, z0: hz, x1: hx + hw, z1: hz + hd });
      }
      continue;
    }
    // alley split, then lots along Z
    const alley = 5, xm = (x0 + x1) / 2;
    const whole = R() < 0.16 && cz > 500 && cz < 1400 && i >= 2;
    const halves = whole ? [[x0, x1]] : [[x0, xm - alley / 2], [xm + alley / 2, x1]];
    for (const [hx0, hx1] of halves) {
      const n = whole ? 1 : 1 + Math.floor(R() * 2.6);
      let z = z0;
      for (let k = 0; k < n; k++) {
        const zEnd = k === n - 1 ? z1 : z + (z1 - z0) / n * lerp(0.75, 1.25, R());
        const l = { x0: hx0, z0: z + (k > 0 ? 0.6 : 0), x1: hx1, z1: Math.min(zEnd, z1) };
        z = zEnd;
        if (l.z1 - l.z0 < 14) continue;
        const pot = cityHeight((l.x0 + l.x1) / 2, (l.z0 + l.z1) / 2);
        let h = pot * lerp(0.35, 1.12, R());
        if (R() < 0.10) h = lerp(9, 16, R());
        if (j === 5) h = lerp(12, 22, R());
        if (j >= 20) h = Math.min(h, lerp(14, 30, R()));
        h = Math.max(h, 9);
        const brickBias = (j === 5 || j >= 20 || aveX(i) < 150) && h < 34 && R() < 0.75;
        tower(l, h, brickBias ? { style: 3 } : {});
      }
    }
  }

  const mesh = new THREE.Mesh(mb.build(), facadeMaterial());
  mesh.castShadow = true; mesh.receiveShadow = true;
  const roofMat = patch(new THREE.MeshStandardMaterial({ color: 0x6a6c70, roughness: 0.75, metalness: 0.2 }), {
    frag: `diffuseColor.rgb *= 0.8 + 0.4 * vnoise(vWPos.xz * 0.8 + vWPos.y);`,
  });
  const roofMesh = new THREE.Mesh(rf.build(), roofMat);
  roofMesh.castShadow = true; roofMesh.receiveShadow = true;
  const group = new THREE.Group(); group.add(mesh, roofMesh);
  return { group, beacons, lots, yards };
}
