// Procedural city: massing generator + one facade shader (curtain wall, ribbon, punched,
// brick, fins, houses) with interior mapping, lit rooms, storefronts and fake skyline reflections.
import * as THREE from 'three';
import { shopAtlas } from './shopatlas.js';
import { hasBlockAssets, BLOCK } from './blocks.js';
import { hasBaseKit, BASE } from './basekit.js';
import { MB, rng, rectPts, chamferPts, ellipsePts, roundRectPts, smoothstep, lerp, clamp } from './util.js';
import { H, aveX, stZ, N_AVE, N_ST, BLOCK_INSET, addCollider } from './world.js';
import { patch, roofDetail } from './atmosphere.js';
import { hasHouseAssets } from './houses.js';

const FACADE_PARS = /* glsl */ `
varying vec2 vFuv; flat varying vec4 vInfo; flat varying vec3 vTint; flat varying vec3 vGlass; flat varying float vTop;
// fwidth spikes where a fract() cell coordinate wraps (every floor line, every bay edge): cap it, or the 2x2 quads
// straddling the seam draw a dashed line of half-windows. Far away the facade LOD takes over anyway.
float aaStep(float e, float x){ float fw = min(fwidth(x) * 0.7, 0.12) + 1e-5; return smoothstep(e - fw, e + fw, x); }
float box2(vec2 p, vec2 lo, vec2 hi){ return aaStep(lo.x, p.x) * (1.0 - aaStep(hi.x, p.x)) * aaStep(lo.y, p.y) * (1.0 - aaStep(hi.y, p.y)); }

`;

const FACADE_FRAG = /* glsl */ `
{
  vec3 Nw = normalize(vWNrm);
  float seed = floor(vInfo.x + 0.5), style = floor(vInfo.y + 0.5), floorH = vInfo.z, bayW = vInfo.w;
  vec3 vdir = normalize(vWPos - cameraPosition);
  float camD = length(vWPos - cameraPosition);
  float near = smoothstep(260.0, 40.0, camD);
  vec2 guv = vec2(vFuv.x + seed * 0.37, vFuv.y) / 1.7;
  float g0a = texture2D(tDetail, guv).a;
  float grainT = g0a * 0.68 + texture2D(tDetail, DROT * guv / 3.37 + 0.37).a * 0.32 - 0.5, roofT = detail2(vWPos.xz, 2.1).r - 0.5;
  vec2 grainG = (vec2(texture2D(tDetail, guv + vec2(DTEX, 0.0)).a, texture2D(tDetail, guv + vec2(0.0, DTEX)).a) - g0a) * (1.0 - smoothstep(0.7, 2.6, (fwidth(guv.x) + fwidth(guv.y)) * 512.0));
  if (Nw.y > 0.2) {
    // ---------- roofs ----------
    float n = vnoise(vWPos.xz * 0.7), n2 = vnoise(vWPos.xz * 6.0);
    vec3 rc = style > 4.5 ? vGlass * (0.8 + 0.25 * step(0.5, fract(vWPos.y * 2.2 + n2 * 0.3)))
                          : (hash11(seed * 7.3) < 0.35 ? vec3(0.46, 0.46, 0.44)            // aged white single-ply membrane
                           : hash11(seed * 7.3) < 0.7 ? vec3(0.25, 0.24, 0.225)           // grey gravel ballast
                           : vec3(0.12, 0.115, 0.11)) * (0.9 + 0.2 * hash11(seed * 3.1));   // dark modified bitumen
    // (the roofs were almost all near-black, so from the hills downtown read as dark slabs and every seam, pond ring
    // and walkway pad below was lost in them)
    diffuseColor.rgb = rc * (0.75 + 0.4 * n) * (0.9 + 0.2 * n2);
    if (style < 4.5) {
      // membrane seams, ponding stains and ballast grain
      float seam = 1.0 - aaStep(0.02, abs(fract(vWPos.x / 3.0 + 0.5 * step(0.5, fract(seed * 0.37))) - 0.5) * 3.0);
      float nearR = smoothstep(180.0, 30.0, camD);
      diffuseColor.rgb *= 1.0 - 0.22 * seam * nearR;
      diffuseColor.rgb *= 1.0 - 0.30 * smoothstep(0.62, 0.8, vnoise(vWPos.xz * 0.16 + seed)) ;
      diffuseColor.rgb *= 1.0 + roofT * 0.9 * nearR;
      ${roofDetail('10.0')}
    }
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
    float lod = smoothstep(0.18, 0.62, fwidth(u) / bw + fwidth(v) / floorH);
    float fine = near * (1.0 - smoothstep(0.004, 0.03, fwidth(u) + fwidth(v)));      // sub-centimetre detail is resolvable
    float bumpH = 0.0;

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
      // precast panel joints at every floor line and bay, and a drip stain under each sill
      float jn = max(1.0 - aaStep(0.012, min(fy, 1.0 - fy) * floorH), 1.0 - aaStep(0.012, min(fx, 1.0 - fx) * bw));
      wall *= 1.0 - 0.34 * jn * (1.0 - lod); bumpH -= jn * 0.006;
      wall *= 1.0 - 0.10 * smoothstep(0.36, 0.20, fy) * smoothstep(0.0, 0.2, fy) * vnoise(vec2(u * 3.0, seed));
    } else if (style < 2.5) {            // punched masonry grid
      lo = vec2(0.17, 0.20); hi = vec2(0.83, 0.84);
      wall *= 0.90 + 0.10 * panel;
      wall *= 1.0 - 0.10 * (aaStep(0.97, fx) + 1.0 - aaStep(0.03, fx));       // pilaster joints
      // coursed stone: ashlar blocks with tooled joints
      vec2 sq = vec2(u / 1.2 + 0.5 * floor(v / 0.6), v / 0.6); vec2 sf = fract(sq);
      // joints and block-to-block shading fade out once a block is a few pixels, before they alias into dashes
      float sK = near * (1.0 - smoothstep(0.025, 0.09, fwidth(sq.x) + fwidth(sq.y)));
      float sj = 1.0 - box2(sf, vec2(0.012, 0.022), vec2(0.988, 0.978));
      wall *= mix(1.0, 0.90 + 0.2 * hash21(floor(sq) + seed), sK);
      wall *= 1.0 - 0.30 * sj * sK; bumpH -= sj * 0.008 * sK;
    } else if (style < 3.5) {            // brick
      lo = vec2(0.25, 0.20); hi = vec2(0.75, 0.82);
      vec2 bq = vec2(u / 0.30 + 0.5 * floor(v / 0.10), v / 0.10); vec2 bf = fract(bq);
      float mortar = 1.0 - box2(bf, vec2(0.05, 0.12), vec2(0.95, 0.88));
      wall *= mix(1.0, 0.72 + 0.5 * hash21(floor(bq) + seed), near * 0.8 + 0.2);
      wall = mix(wall, vec3(0.36, 0.34, 0.31), mortar * 0.5 * near);
      bumpH -= mortar * 0.007; bumpH += (hash21(floor(bq) + seed * 2.0) - 0.5) * 0.004;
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
    // once a window is smaller than a pixel, draw the facade's average glazing instead of an aliased lattice
    glass = mix(glass, (hi.x - lo.x) * (hi.y - lo.y) * (store ? 0.92 : 1.0), lod);
    spandrel = mix(spandrel, style < 0.5 ? 0.26 : style > 3.5 && style < 4.5 ? 0.20 : 0.0, lod);
    if (style > 4.5) {
      glass *= step(0.16, h1);
      // painted casings and sills around house windows
      float trim = box2(vec2(fx, fy), lo - vec2(0.045, 0.035), hi + vec2(0.045, 0.035)) * step(0.16, h1) * (1.0 - glass);
      wall = mix(wall, vec3(0.66, 0.66, 0.63), trim);
      float sash = glass * max(1.0 - smoothstep(0.0, 0.03, abs(fy - mix(lo.y, hi.y, 0.5))), 1.0 - smoothstep(0.0, 0.02, abs(fx - 0.5)));
      wall = mix(wall, vec3(0.66, 0.66, 0.63), sash); glass *= 1.0 - sash;
    }
    // every pane sits in a metal frame: mullions, transoms and a dark gasket line
    float frame = 0.0;
    if (style < 4.5) {
      float cellH = store ? g0 : floorH;
      float ex = min(fx - lo.x, hi.x - fx) * bw, ey = min(fy - lo.y, hi.y - fy) * cellH;
      // in a punched opening the frame stands at the glass, back in the reveal: measure from the reveal's inner edge
      // (what the view can see of the opening), so the jamb shows outside the frame, not inside it
      if (style > 1.5 && style < 3.5 && !store) {
        vec3 Tf = normalize(cross(Nw, vec3(0.0, 1.0, 0.0)));
        float vzf = max(-dot(vdir, Nw), 0.08), rsx = dot(vdir, Tf) / vzf * 0.32, rsy = vdir.y / vzf * 0.32;
        ex = min((fx - lo.x) * bw - max(-rsx, 0.0), (hi.x - fx) * bw - max(rsx, 0.0));
        ey = min((fy - lo.y) * cellH - max(-rsy, 0.0), (hi.y - fy) * cellH - max(rsy, 0.0));
      }
      bool cw = style < 0.5 || style > 3.5;
      float fwid = store ? 0.075 : cw ? 0.05 : 0.065;
      float fd = min(ex, ey);
      if (cw && !store) fd = min(fd, abs(fy - (style < 0.5 ? 0.26 : 0.20)) * cellH + 0.02);     // transom at the spandrel line
      if (!cw && !store && bw > 2.6) fd = min(fd, abs(fx - 0.5) * bw + 0.02);                    // centre mullion in wide openings
      if (store) fd = min(fd, min(min(fract(fx * 3.0), 1.0 - fract(fx * 3.0)) * bw / 3.0 + 0.5 * step(0.5, h1), abs(fy - 0.62) * cellH) + 0.03);
      frame = glass * (1.0 - aaStep(fwid, fd)) * (1.0 - lod);
      float gasket = glass * (1.0 - aaStep(fwid + 0.018, fd)) * (1.0 - lod) - frame;
      vec3 fcol = mix(vec3(0.045, 0.047, 0.05), vec3(0.50, 0.51, 0.53), step(0.62, hash11(seed * 5.3)));
      if (style > 0.5 && style < 3.5) fcol = mix(fcol, vTint * 0.35, 0.5);
      wall = mix(wall, fcol, frame); wall = mix(wall, vec3(0.012), max(gasket, 0.0));
      wallRough = mix(wallRough, 0.36, frame); wallMetal = mix(wallMetal, 0.85, frame);
      glass *= 1.0 - frame - max(gasket, 0.0);
      bumpH += frame * 0.02;
    }
    vec2 wuv = clamp((vec2(fx, fy) - lo) / (hi - lo), 0.0, 1.0);
    recess = (smoothstep(0.86, 1.0, wuv.y) * 0.6 + smoothstep(0.10, 0.0, wuv.x) * 0.35) * step(1.5, style) * (1.0 - float(store));
    // punched openings are set back in the wall: seen at an angle, the jamb on the far side, the soffit of the head
    // (looking up) or the sill (looking down) shows inside the opening and hides that strip of glass. Traced against
    // the reveal's depth, so the strip widens as the view grows more oblique, as a real reveal does
    if (style > 1.5 && style < 3.5 && !store) {
      vec3 Tj = normalize(cross(Nw, vec3(0.0, 1.0, 0.0)));
      float vz = max(-dot(vdir, Nw), 0.08);
      float sx = dot(vdir, Tj) / vz, sy = vdir.y / vz, dR = 0.32;
      float eL = (fx - lo.x) * bw, eR = (hi.x - fx) * bw, eB = (fy - lo.y) * floorH, eT = (hi.y - fy) * floorH;
      float inOpen = box2(vec2(fx, fy), lo, hi);
      float jamb = inOpen * max(step(eR, sx * dR), step(eL, -sx * dR));
      float head = inOpen * step(eT, sy * dR);
      float sill = inOpen * step(eB, -sy * dR);
      float rev = max(jamb, max(head, sill)) * (1.0 - lod);
      vec3 revC = vTint * mix(0.55, 0.9, 1.0 - near * 0.3);
      revC = mix(revC, vTint * 0.28, head);                         // the soffit faces down, into shadow
      revC = mix(revC, vTint * 1.05, sill * (1.0 - head));          // the sill faces the sky
      wall = mix(wall, revC, rev);
      wallMetal = mix(wallMetal, 0.0, rev); wallRough = mix(wallRough, 0.9, rev);      // stone, not the frame's metal
      glass *= 1.0 - rev;
      frame *= 1.0 - rev;
      // and a projecting stone sill under each opening, catching the light on its top
      float sillP = box2(vec2(fx, fy), vec2(lo.x - 0.03, lo.y - 0.05), vec2(hi.x + 0.03, lo.y)) * (1.0 - lod);
      wall = mix(wall, vec3(0.52, 0.50, 0.46) * (0.9 + 0.2 * h2), sillP * (1.0 - inOpen));
    }

    // weathering + contact darkening on the solid parts
    wall *= 0.86 + 0.20 * streak;
    wall *= mix(0.72, 1.0, smoothstep(0.0, 7.0, v));
    // masonry and precast weather in streaks: rain sheets off every sill and carries soot down in narrow runs under
    // the window above, and off the parapet coping in longer ones; the piers between stay paler
    if (style > 0.5 && style < 3.5 && !store) {
      float dS = fy < lo.y ? (lo.y - fy) * floorH : fy > hi.y ? (1.0 - fy + lo.y) * floorH : 1e3;
      float under = smoothstep(lo.x - 0.02, lo.x + 0.04, fx) * smoothstep(hi.x + 0.02, hi.x - 0.04, fx);
      float cols = smoothstep(0.35, 0.75, vnoise(vec2(u * 6.5, seed + fl * 0.37)) * 0.7 + vnoise(vec2(u * 23.0, seed)) * 0.3);
      float L = 0.35 + 1.3 * hash21(vec2(floor(u * 4.0), fl) + seed);
      float drip = under * cols * exp(-dS / L) * (fy > hi.y ? step(fl + 1.0, floor((vTop - g0) / floorH)) : 1.0);
      float fromTop = max(vTop - v, 0.0);
      float runs = smoothstep(0.40, 0.80, vnoise(vec2(u * 1.7, seed * 3.0)) * 0.65 + vnoise(vec2(u * 8.0, seed + 5.0)) * 0.35);
      float coping = runs * exp(-fromTop / (1.2 + 5.0 * vnoise(vec2(u * 0.8, seed + 9.0)))) + 0.35 * exp(-fromTop / 0.5);
      float dirt = clamp(drip * 0.55 + coping * 0.5, 0.0, 0.7) * (1.0 - glass) * mix(0.35, 1.0, near);
      wall *= 1.0 - dirt * 0.55;
    }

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
    vec3 rd = vt / vec3(roomW * bw, store ? g0 : floorH, store ? 4.2 : 5.5);
    vec3 tm = (step(0.0, rd) - ro) / (rd + sign(rd) * 1e-5 + 1e-6);
    float tt = min(min(tm.x, tm.y), tm.z);
    vec3 hp = ro + rd * tt;
    float isBack = step(tm.z, min(tm.x, tm.y));
    float isCeil = (1.0 - isBack) * step(tm.y, tm.x) * step(0.0, rd.y);
    float isFloor = (1.0 - isBack) * step(tm.y, tm.x) * (1.0 - step(0.0, rd.y));
    float isSide = (1.0 - isBack) * (1.0 - step(tm.y, tm.x));
    float rh0 = hash21(rid), rh1 = hash21(rid + 9.1);
    // recessed ceiling panels: only in rooms with the lights on, laid out differently room to room, and small
    float fixture = step(0.62, fract(hp.x * 3.0 + rh0 * 0.7)) * step(0.55, fract(hp.z * 2.0 + rh1));
    float ceilLight = 0.55 + 0.6 * fixture * step(rh0, store ? 0.92 : mix(0.34, 0.62, hash11(seed * 1.7)));
    float backDetail = 0.55 + 0.30 * step(0.5, hash21(floor(hp.xy * vec2(4.0, 2.0)) + rid)) - 0.25 * step(hp.y, 0.38) * step(0.3, hash21(floor(hp.xx * 5.0) + rid));
    float shadeR = isBack * backDetail + isCeil * ceilLight + isFloor * 0.28 + isSide * 0.42;
    shadeR *= 1.0 - 0.35 * hp.z;
    // shops are fitted out: shelves of goods on the back wall, a counter, a tiled floor, posters on the side walls
    vec3 fit = vec3(1.0);
    float shopId = floor(hash21(rid + 4.0) * 7.999); vec2 shopCell = vec2(mod(shopId, 4.0), floor(shopId / 4.0));
    vec2 shopGx = vec2(dFdx(u) / (roomW * bw) * 0.25, dFdx(v) / max(g0, 1.0) * 0.39), shopGy = vec2(dFdy(u) / (roomW * bw) * 0.25, dFdy(v) / max(g0, 1.0) * 0.39);
    if (store) {
      // the back wall is one of eight painted shops (shelves, stock, counter, lamps)
      vec2 iuv = vec2((shopCell.x + clamp(hp.x, 0.012, 0.988)) * 0.25, 0.5 - shopCell.y * 0.5 + clamp(hp.y, 0.01, 0.99) * 0.39);
      vec3 backC = textureGrad(tShops, iuv, shopGx, shopGy).rgb * 1.15;
      vec3 floorC = vec3(0.62, 0.56, 0.48) * (0.72 + 0.28 * step(0.5, fract(hp.x * 5.0 + 0.5 * floor(hp.z * 9.0)))) * (0.8 + 0.2 * step(0.5, fract(hp.z * 9.0)));
      // side walls carry the same shop's shelving, seen end-on
      vec3 sideC = textureGrad(tShops, vec2((shopCell.x + clamp(0.1 + hp.z * 0.8, 0.012, 0.988)) * 0.25, 0.5 - shopCell.y * 0.5 + clamp(hp.y, 0.01, 0.99) * 0.39), shopGx, shopGy).rgb * 0.9;
      fit = backC * 2.0 * isBack + floorC * 1.8 * isFloor + sideC * 1.8 * isSide + vec3(1.0) * isCeil;
    }
    vec3 roomTint = mix(vec3(1.0, 0.78, 0.52), vec3(0.78, 0.90, 1.0), step(0.62, rh2));
    roomTint = mix(roomTint, vec3(0.55, 0.7, 1.0) * 0.8, step(0.93, rh2) * step(4.5, style));
    float officeHours = store ? 0.92 : style > 1.5 && style < 3.5 ? mix(0.45, 0.68, hash11(seed * 1.7)) : mix(0.34, 0.62, hash11(seed * 1.7));   // brick and stone: flats, people home in the evening
    // shops keep their lights on all day; offices do too, a little
    float dayLit = store ? 0.62 : 0.26;
    float lit = step(rh, officeHours) * max(uNight, dayLit) * mix(0.32, 1.0, hash21(rid + 7.0));
    float litAvg = officeHours * max(uNight, dayLit);
    float shop = 0.6 + 0.5 * step(0.5, fract(hp.x * 2.0 + rh)) * step(hp.y, 0.55) + 0.4 * step(0.72, hp.y);
    vec3 interior = roomTint * shadeR * fit * (lit * (store ? 0.40 * shop : style > 1.5 && style < 3.5 ? 0.78 : 0.42) + (uAmb.g * 0.9 + uLightCol.g * 0.04) * 0.35);       // (flats behind brick: lamps nearer the glass)
    // far away a tower is not evenly lit: whole floors and corners of floors are on or off, in patches larger than a pixel
    // ...and they go on in rectangles: a floor, or a section of a floor between cores, never a soft blob across storeys
    // (smooth noise here read as camouflage). Once a storey is under a pixel or so, settle to the average.
    float cpp = fwidth(u) / bw + fwidth(v) / floorH;
    float flr = floor(v / floorH), sec = floor(u / (bw * (3.0 + floor(hash11(seed * 2.3) * 3.0))));
    float floorOn = hash21(vec2(flr, seed * 3.7));                          // some companies keep whole floors lit
    float secOn = hash21(vec2(sec, flr) + seed * 13.0);
    float patchQ = max(step(0.80, floorOn), step(0.66, secOn)) * (0.3 + 0.7 * hash21(vec2(sec, flr) + seed * 5.0));
    // inside a lit strip the windows still differ (blinds, desks, a dark meeting room), as long as a window is near a pixel
    patchQ *= mix(0.45 + 0.75 * hash21(vec2(floor(u / bw), flr) + seed), 1.0, smoothstep(0.5, 1.4, cpp));
    // past where a storey is a pixel the floors merge, but a lit tower seen from the air is still patchy: offices on
    // a run of storeys lit, the next run dark. Carry that on in runs of three storeys by ten bays (same odds, so the same average
    // light) until even those blocks shrink under a pixel or two
    float flr4 = floor(v / (floorH * 3.0)), sec4 = floor(u / (bw * 10.0));
    float patchQ4 = max(step(0.80, hash21(vec2(flr4, seed * 5.3))), step(0.66, hash21(vec2(sec4, flr4) + seed * 17.0))) * (0.3 + 0.7 * hash21(vec2(sec4, flr4) + seed * 7.0));
    float patchLit = mix(patchQ, mix(patchQ4, 0.31, smoothstep(3.0, 6.0, cpp)), smoothstep(0.9, 2.2, cpp));
    // three colour temperatures: warm tungsten, neutral LED, cool fluorescent office light
    float tq = hash21(vec2(sec, flr) + seed * 3.0);
    vec3 tintAvg = tq < 0.4 ? vec3(1.0, 0.70, 0.40) : tq < 0.75 ? vec3(1.0, 0.88, 0.70) : vec3(0.74, 0.88, 1.0);
    // a far tower is still built of floors: the dark spandrel band between storeys (and, fainter, the mullions between
    // bays) stays drawn while a storey is a couple of pixels tall, so the lit patches read as strips of windows
    // rather than a mosaic of glowing tiles; past that it settles to its average
    float fpxV = fwidth(v) / floorH, fpxU = fwidth(u) / bw;
    float frV = fract(v / floorH), frU = fract(u / bw);
    float wV = fpxV * 0.7 + 1e-4, wU = fpxU * 0.7 + 1e-4;
    float bandV = smoothstep(0.24 - wV, 0.24 + wV, frV) * (1.0 - smoothstep(0.93 - wV, 0.93 + wV, frV));
    float bandU = mix(1.0, smoothstep(0.05 - wU, 0.05 + wU, frU) * (1.0 - smoothstep(0.95 - wU, 0.95 + wU, frU)), 0.6);
    float frameF = mix(bandV, 0.69, smoothstep(0.3, 0.6, fpxV)) * mix(bandU, 0.94, smoothstep(0.3, 0.6, fpxU)) / (0.69 * 0.94);
    vec3 interiorAvg = tintAvg * 0.5 * (litAvg * mix(0.12, 3.0, patchLit) * frameF * mix(1.0, 0.85, uNight) + uAmb.g * 0.3);
    interior = mix(interior, interiorAvg, lod);
    float F = 0.06 + 0.94 * pow(1.0 - max(dot(-vdir, Nw), 0.0), 5.0);
    totalEmissiveRadiance += interior * see * (1.0 - blind) * (1.0 - F) * (1.0 - recess * 0.5);
    totalEmissiveRadiance += vec3(1.0, 0.86, 0.66) * blind * lit * 0.28;

    // ---------- storefront signage ----------
    if (store && style < 4.5) {
      float sb = box2(vec2(fx, fy), vec2(0.10, 0.80), vec2(0.90, 0.95)) * step(0.42, h1);
      // the fascia carries the shop's name, lit after dark
      vec2 suv = vec2((shopCell.x + mix(0.98, 0.02, clamp((fx - 0.10) / 0.80, 0.0, 1.0))) * 0.25, 0.5 - shopCell.y * 0.5 + 0.39 + mix(0.008, 0.102, clamp((fy - 0.80) / 0.15, 0.0, 1.0)));
      vec3 sc = textureGrad(tShops, suv, shopGx * 1.3, shopGy * 0.3).rgb;
      wall = mix(wall, sc * 0.85, sb);
      totalEmissiveRadiance += sc * sb * uNight * 1.25 * (1.0 - lod * 0.5);
      // awning shadow line
      wall *= 1.0 - 0.3 * box2(vec2(fx, fy), vec2(0.0, 0.76), vec2(1.0, 0.80));
    }

    // ---------- compose surface ----------
    diffuseColor.rgb = mix(wall, gcol, glass);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.58, 0.50), blind);
    diffuseColor.rgb *= 1.0 - recess * glass * 0.5;
    // close up every pane sits a hair out of true and breaks the sun's glint into a patchwork (the normal tilt below);
    // once panes are under a pixel that tilt is gone, and a whole curtain wall flared into one blank white slab at a low
    // sun. The unresolved tilts widen the glint instead: a broader, dimmer lobe, varying a little from bay to bay
    roughnessFactor = mix(wallRough, 0.13 + 0.07 * h2 + lod * (0.10 + 0.08 * hash11(floor(u / (bw * 4.0)) + seed * 7.0)), glass * (1.0 - blind));
    metalnessFactor = mix(wallMetal, 0.92, glass * (1.0 - blind));
    // every pane sits at a slightly different angle: breaks reflections up like real glazing
    normal = normalize(normal + (hash32(wid) - 0.5) * 0.045 * glass * (1.0 - lod));
    // surface relief on the solid parts: joints, courses and the grain of concrete, stone and metal
    {
      float gt = grainT;
      normal = bumpN(normal, -vViewPosition, bumpH * fine, 1.0);
      vec3 gw = (T * grainG.x + vec3(0.0, 1.0, 0.0) * grainG.y) * (wallMetal > 0.5 ? 0.25 : 1.3) * (1.0 - glass) * near;
      normal = normalize(normal - mat3(viewMatrix) * gw);
      diffuseColor.rgb *= 1.0 + gt * 0.42 * near * (1.0 - glass) * (1.0 - wallMetal);
    }

    // reflections: street-level occlusion + a fake skyline in the mirror
    // each pane is glazed a hair out of true, so each mirrors a slightly different slice of the street opposite
    vec3 R = reflect(vdir, normalize(Nw + (hash32(wid) - 0.5) * 0.11 * glass * (1.0 - lod)));
    float az = atan(R.z, R.x);
    float sil = (0.06 + 0.42 * vnoise(vec2(az * 6.0 + seed, seed * 0.37)) * vnoise(vec2(az * 23.0, 1.0 + seed))) * (1.0 - smoothstep(30.0, 220.0, v));
    float occl = smoothstep(sil + 0.025, sil - 0.025, R.y);
    gEnvOcc = mix(1.0, 0.16, occl) * mix(0.55, 1.0, smoothstep(0.0, 60.0, v));
    gAmbOcc = mix(0.60, 1.0, smoothstep(0.0, 45.0, v));
    // lit windows of the mirrored skyline at night
    // by day the mirror shows the buildings across the street: sunlit stone and a grid of their windows
    // the facades across the street alternate stone and glass, but softly: a hard switch, jittered pane by pane, breaks a
    // curtain wall into camouflage blotches from a distance
    float oz = fract(az * 3.0 + seed * 0.61);
    float oppoK = smoothstep(0.30, 0.50, oz) * smoothstep(0.98, 0.80, oz);
    vec3 oppo = mix(vec3(0.40, 0.375, 0.345), vec3(0.24, 0.27, 0.31), mix(oppoK, 0.5, lod * 0.7)) * (uLightCol * 0.30 * smoothstep(-0.05, 0.25, uLightDir.y) + uAmb * 0.45);
    float ogrid = 0.93 + 0.07 * smoothstep(0.25, 0.4, abs(fract(az * 61.0) - 0.5)) * smoothstep(0.2, 0.35, abs(fract(R.y * 47.0) - 0.5)) * (1.0 - lod);
    oppo *= mix(0.72 + 0.56 * vnoise(vec2(az * 5.0 + seed, R.y * 2.0)), 1.0, lod * 0.6);
    // shop glass is clear: it shows the shop, with only a ghost of the street on it
    totalEmissiveRadiance += oppo * ogrid * occl * glass * (1.0 - blind) * (gcol * 1.4 + F) * smoothstep(-0.35, 0.0, R.y) * (store ? 0.22 : 1.0);
    // after dark the buildings across the street mirror as rows of lit windows: rectangles in the reflected direction,
    // some on, some off (thresholded smooth noise here read as pale oval blotches on every pane)
    vec2 rwc = vec2(az * 48.0 + seed, R.y * 22.0);
    vec2 rwf = fract(rwc);
    float rwOn = step(0.62, hash21(floor(rwc) + 3.0)) * (0.5 + 0.5 * hash21(floor(rwc) + 9.0));
    float rwPx = fwidth(rwc.x) + fwidth(rwc.y);
    float rwin = mix(rwOn * step(0.18, rwf.x) * step(rwf.x, 0.82) * step(0.25, rwf.y) * step(rwf.y, 0.85), 0.38 * 0.5 * 0.4, smoothstep(0.3, 0.9, rwPx));
    totalEmissiveRadiance += vec3(1.0, 0.8, 0.55) * occl * glass * (1.0 - blind) * uNight * 0.06 * rwin * (1.0 - lod);

    // street-level light bounce after dark
    // it pools near the street and fades within a storey or two (a brick wall is dark higher up, only its windows
    // lit), brighter where a lamp stands and dimmer between them
    float lampPool = 0.45 + 1.0 * smoothstep(0.35, 0.8, vnoise(vec2((vWPos.x + vWPos.z) * 0.075, 3.0)));
    totalEmissiveRadiance += diffuseColor.rgb * (1.0 - metalnessFactor) * vec3(1.0, 0.74, 0.48) * uNight * ((0.13 * exp(-v / 7.0) + 0.06 * exp(-v / 2.2)) * lampPool + 0.006);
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
    fragPars: FACADE_PARS + 'uniform sampler2D tShops;\n', frag: FACADE_FRAG, uniforms: { tShops: { value: shopAtlas() } },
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
  const rf = new MB({ color: 3, aEm: 1 });
  const rc = (r, g, b, em = 0) => rf.set('color', r, g, b).set('aEm', em);
  rc(0.40, 0.41, 0.43);
  const glows = [];
  const M4 = () => new THREE.Matrix4();
  const lit = (c, k) => c.map((v) => Math.min(1, v * k));
  const AWN = [[0.05, 0.16, 0.10], [0.30, 0.05, 0.06], [0.05, 0.08, 0.20], [0.04, 0.04, 0.045], [0.45, 0.30, 0.08], [0.50, 0.50, 0.46]];
  // a band of boxes hugging a footprint: cornices, belt courses, crown rails
  const ring = (x0, z0, x1, z1, y, hgt, out, col) => {
    rc(...col); const w = x1 - x0, d = z1 - z0;
    rf.box((x0 + x1) / 2, y, z0 - out / 2 + 0.03, w + out * 2, hgt, out); rf.box((x0 + x1) / 2, y, z1 + out / 2 - 0.03, w + out * 2, hgt, out);
    rf.box(x0 - out / 2 + 0.03, y, (z0 + z1) / 2, out, hgt, d); rf.box(x1 + out / 2 - 0.03, y, (z0 + z1) / 2, out, hgt, d);
    rc(0.40, 0.41, 0.43);
  };
  // entrances and awnings on the faces that meet a sidewalk
  // Blender-built base bays along the street faces of a tower (see basekit.js)
  const KIT = hasBaseKit(), basePlacements = [], cornerDone = new Map();
  const baseBays = (l, blk, tint, floorH) => {
    const sy = clamp(floorH * 1.4 / BASE.h, 0.85, 1.15);
    const faces = [[-1, 0, l.x0 - blk.x0], [1, 0, blk.x1 - l.x1], [0, -1, l.z0 - blk.z0], [0, 1, blk.z1 - l.z1]];
    let lobbyDone = false;
    for (const [dx, dz, gap] of faces) {
      const street = gap < 1.6, alley = !street && dx !== 0 && gap > 20;             // the far side of an avenue lot faces the alley
      if (!street && !alley) continue;
      const a0 = dx ? l.z0 : l.x0, a1 = dx ? l.z1 : l.x1, len = a1 - a0, n = Math.max(1, Math.round(len / BASE.w)), bw = len / n, sx = bw / BASE.w;
      if (sx < 0.72 || sx > 1.3) continue;
      const f = dx ? (dx < 0 ? l.x0 : l.x1) : (dz < 0 ? l.z0 : l.z1), rot = dx ? dx * Math.PI / 2 : (dz > 0 ? 0 : Math.PI);
      const lobbyAt = street && !lobbyDone && n >= 3 ? Math.floor(n / 2) : -1; if (lobbyAt >= 0) lobbyDone = true;
      const garageAt = alley ? Math.floor(R() * n) : street && n >= 5 && R() < 0.3 ? (R() < 0.5 ? 0 : n - 1) : -1;
      for (let b = 0; b < n; b++) {
        const c = a0 + bw * (b + 0.5), x = dx ? f : c, z = dx ? c : f, y = H(x + dx * 0.6, z + dz * 0.6) + 0.02;
        const type = b === lobbyAt ? 0 : b === garageAt ? 4 : alley ? 3 : (() => { const r = R(); return r < 0.5 ? 1 : r < 0.8 ? 2 : 3; })();
        basePlacements.push({ x, y, z, rot, sx, sy, type, tint });
      }
      // corner piers at both ends of a street face
      if (street) for (const e of [a0, a1]) {
        const sg = Math.sign(e - (a0 + a1) / 2), x = dx ? f + dx * 0.05 : e + sg * 0.05, z = dx ? e + sg * 0.05 : f + dz * 0.05;
        // one pier per corner: two towers sharing a party wall each end their frontage there, 0.1 m apart, and two piers
        // that close interpenetrate and fight over every pixel (the stone flickered into blue staircase patterns)
        const gx = Math.floor(x / 2), gz = Math.floor(z / 2);
        let near = false;
        for (let i = -1; i <= 1 && !near; i++) for (let j = -1; j <= 1 && !near; j++) for (const [cx, cz] of cornerDone.get((gx + i) + ':' + (gz + j)) || []) if (Math.hypot(cx - x, cz - z) < 1.2) { near = true; break; }
        if (near) continue;
        const ck = gx + ':' + gz; if (!cornerDone.has(ck)) cornerDone.set(ck, []); cornerDone.get(ck).push([x, z]);
        basePlacements.push({ x, y: Math.min(H(x, z), H(x + dx, z + dz)) + 0.02, z, rot, sx: 1, sy, type: 5, tint });
      }
    }
  };
  const dressStreet = (l, blk, grand) => {
    if (!blk) return;
    if (KIT) return;                       // the base kit brings its own canopies and awnings
    const faces = [];
    if (l.x0 - blk.x0 < 0.7) faces.push([-1, 0]); if (blk.x1 - l.x1 < 0.7) faces.push([1, 0]);
    if (l.z0 - blk.z0 < 0.7) faces.push([0, -1]); if (blk.z1 - l.z1 < 0.7) faces.push([0, 1]);
    for (const [dx, dz] of faces) {
      const along = dx ? l.z1 - l.z0 : l.x1 - l.x0, mid = dx ? (l.z0 + l.z1) / 2 : (l.x0 + l.x1) / 2;
      const fx = dx < 0 ? l.x0 : l.x1, fz = dz < 0 ? l.z0 : l.z1;
      if (along < 12) continue;
      if (grand || R() < 0.22) {
        const c = mid + (R() - 0.5) * along * 0.3, px = dx ? fx + dx * 1.55 : c, pz = dz ? fz + dz * 1.55 : c, gy = H(px, pz);
        rc(0.085, 0.088, 0.095, 4);
        if (dx) { rf.box(px, gy + 4.3, c, 3.1, 0.16, 6.6); rf.box(fx + dx * 0.14, gy + 2.15, c - 2.3, 0.28, 4.3, 0.3); rf.box(fx + dx * 0.14, gy + 2.15, c + 2.3, 0.28, 4.3, 0.3); rf.tube([fx, gy + 6.4, c - 2.6], [px + dx * 1.2, gy + 4.4, c - 2.6], 0.03, 4); rf.tube([fx, gy + 6.4, c + 2.6], [px + dx * 1.2, gy + 4.4, c + 2.6], 0.03, 4); }
        else { rf.box(c, gy + 4.3, pz, 6.6, 0.16, 3.1); rf.box(c - 2.3, gy + 2.15, fz + dz * 0.14, 0.3, 4.3, 0.28); rf.box(c + 2.3, gy + 2.15, fz + dz * 0.14, 0.3, 4.3, 0.28); rf.tube([c - 2.6, gy + 6.4, fz], [c - 2.6, gy + 4.4, pz + dz * 1.2], 0.03, 4); rf.tube([c + 2.6, gy + 6.4, fz], [c + 2.6, gy + 4.4, pz + dz * 1.2], 0.03, 4); }
        rc(0.85, 0.78, 0.62, 8);
        if (dx) rf.box(px, gy + 4.2, c, 2.5, 0.04, 5.8); else rf.box(c, gy + 4.2, pz, 5.8, 0.04, 2.5);
        glows.push({ p: [px, gy + 3.8, pz], c: [2.4, 2.0, 1.45], s: 1.7 });
      } else {
        const n = 1 + Math.floor(R() * 3), col = pick(AWN);
        for (let i = 0; i < n; i++) {
          const len = along * lerp(0.16, 0.28, R()), c = mid - along / 2 + along * (i + 0.5) / n + (R() - 0.5) * 2;
          const px = dx ? fx + dx * 0.86 : c, pz = dz ? fz + dz * 0.86 : c, gy = H(px, pz);
          rc(...col);
          const m = M4().makeTranslation(px, gy + 3.3, pz).multiply(dx ? M4().makeRotationZ(-dx * 0.34) : M4().makeRotationX(dz * 0.34));
          rf.matrix(m); if (dx) rf.box(0, 0, 0, 1.8, 0.07, len); else rf.box(0, 0, 0, len, 0.07, 1.8);
          rf.matrix(null);
          rc(col[0] * 0.8, col[1] * 0.8, col[2] * 0.8);
          if (dx) rf.box(fx + dx * 1.7, gy + 2.93, c, 0.05, 0.3, len); else rf.box(c, gy + 2.93, fz + dz * 1.7, len, 0.3, 0.05);
        }
      }
    }
    rc(0.40, 0.41, 0.43);
  };
  const R = rng(206);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const beacons = [], lots = [], yards = [], housePlacements = [], blockPlacements = [], BLK = hasBlockAssets();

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
    if (w < 9 || d < 9) return;
    const n = Math.floor(amount * (2 + R() * 4));
    for (let i = 0; i < n; i++) {
      const bx = lerp(x0 + 3.5, x1 - 3.5, R()), bz = lerp(z0 + 3.5, z1 - 3.5, R()), kind = R();
      if (kind < 0.34) {                 // packaged air handler on a kerb, fans on top
        const bw = lerp(2.0, 4.2, R()), bd = lerp(1.8, 3.0, R()), bh = lerp(1.2, 2.0, R());
        rc(0.50, 0.51, 0.53, 5); rf.box(bx, y + 0.35 + bh / 2, bz, bw, bh, bd);
        rc(0.22, 0.22, 0.23); rf.box(bx, y + 0.18, bz, bw * 0.9, 0.36, bd * 0.9);
      } else if (kind < 0.50) {          // cooling tower
        const r = lerp(1.1, 1.9, R()), hh = lerp(2.4, 3.6, R());
        rc(0.46, 0.47, 0.46); rf.lathe([[r, y + 0.4], [r, y + hh], [r * 0.82, y + hh + 0.25], [r * 0.82, y + hh + 0.5]], 14, { cx: bx, cz: bz });
        rc(0.05, 0.05, 0.055); rf.lathe([[0, y + hh + 0.42], [r * 0.82, y + hh + 0.42]], 14, { cx: bx, cz: bz });
        rc(0.3, 0.3, 0.31); for (const [ox, oz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) rf.box(bx + ox * r * 0.6, y + 0.2, bz + oz * r * 0.6, 0.18, 0.4, 0.18);
      } else if (kind < 0.62) {          // stair bulkhead with a door
        rc(0.36, 0.36, 0.37); rf.box(bx, y + 1.4, bz, 3.0, 2.8, 4.2);
        rc(0.10, 0.11, 0.12); rf.box(bx + 1.51, y + 1.05, bz + 0.8, 0.04, 2.1, 0.95);
      } else if (kind < 0.76) {          // duct run
        const along = R() < 0.5, len = lerp(5, Math.min(w, d) * 0.6, R());
        rc(0.56, 0.57, 0.58, 4); if (along) rf.box(bx, y + 0.75, bz, len, 0.5, 0.7); else rf.box(bx, y + 0.75, bz, 0.7, 0.5, len);
        rc(0.28, 0.28, 0.29); for (const t of [-0.4, 0, 0.4]) { if (along) rf.box(bx + t * len, y + 0.25, bz, 0.12, 0.5, 0.9); else rf.box(bx, y + 0.25, bz + t * len, 0.9, 0.5, 0.12); }
      } else if (kind < 0.88) {          // skylight bank
        const m = 2 + Math.floor(R() * 4);
        for (let k = 0; k < m; k++) { rc(0.30, 0.31, 0.32); rf.box(bx + k * 2.4 - m * 1.2, y + 0.25, bz, 2.0, 0.5, 3.2); rc(0.14, 0.19, 0.22, 3); rf.box(bx + k * 2.4 - m * 1.2, y + 0.52, bz, 1.8, 0.06, 3.0); }
      } else if (kind < 0.95) {          // satellite dish
        rc(0.62, 0.63, 0.64); rf.tube([bx, y, bz], [bx, y + 1.4, bz], 0.06, 5);
        rf.matrix(M4().makeTranslation(bx, y + 1.5, bz).multiply(M4().makeRotationY(R() * 6)).multiply(M4().makeRotationX(0.9))); rf.lathe([[0.02, 0], [0.5, 0.12], [0.85, 0.36]], 12); rf.lathe([[0.85, 0.36], [0.5, 0.12], [0.02, 0]], 12); rf.matrix(null);
      } else { rc(0.5, 0.5, 0.5, 4); rf.tube([bx, y, bz], [bx, y + lerp(4, 9, R()), bz], 0.05, 5, 0.02); }
    }
    rc(0.40, 0.41, 0.43);
  };

  // A tower's podium roof is rarely bare in Seattle: either a sedum green roof laid in trays, or a terrace for the
  // offices above, with planters, shrubs and a few tables. Fills the ring of roof around the tower (tx0..tz1).
  const RD = rng(4242);                                  // its own stream: decks must not reshuffle the city
  const podiumDeck = (l, tx0, tz0, tx1, tz1, y) => {
    const r = RD();
    if (r < 0.15) return;
    const green = r < 0.6, m = 0.9, gap = 0.8, cell = 2.8;
    const out = (x, z, pad) => x < tx0 - pad || x > tx1 + pad || z < tz0 - pad || z > tz1 + pad;
    const SEDUM = [[0.13, 0.19, 0.07], [0.20, 0.20, 0.08], [0.24, 0.15, 0.09], [0.10, 0.17, 0.08]];
    const pitch = cell + (green ? 0.04 : 0.35);                            // sedum trays are laid edge to edge
    for (let x = l.x0 + m + cell / 2; x < l.x1 - m - cell / 2 + 0.01; x += pitch) for (let z = l.z0 + m + cell / 2; z < l.z1 - m - cell / 2 + 0.01; z += pitch) {
      if (!out(x, z, gap + cell / 2)) continue;
      if (green) {
        // trays of sedum, a gravel margin left at the parapet and round the tower; the drifts of colour are painted
        // across the trays by the shader (a tray-by-tray pick reads as a patchwork quilt from the floors above)
        RD(); const k = SEDUM[0], v = 0.95 + RD() * 0.1;                     // (two draws, as before: the deck stream must not shift)
        rc(k[0] * v, k[1] * v, k[2] * v, 9); rf.box(x, y + 0.09, z, cell, 0.18, cell);
      } else {
        const t = RD();
        rc(0.47, 0.45, 0.42); rf.box(x, y + 0.05, z, cell + 0.36, 0.1, cell + 0.36);  // pale pavers over the membrane, laid edge to edge
        if (t < 0.22) {                                                          // a planter with a shrub
          rc(0.30, 0.29, 0.28); rf.box(x, y + 0.45, z, 1.9, 0.8, 1.9);
          rc(0.07, 0.13, 0.05, 9); rf.lathe([[0.85, y + 0.85], [1.0, y + 1.35], [0.7, y + 1.9], [0.05, y + 2.15]], 9, { cx: x, cz: z });
        } else if (t < 0.36) {                                                   // a small tree in a deep planter
          rc(0.30, 0.29, 0.28); rf.box(x, y + 0.5, z, 1.8, 1.0, 1.8);
          rc(0.18, 0.13, 0.09); rf.tube([x, y + 1.0, z], [x, y + 2.6, z], 0.09, 5);
          rc(0.08, 0.15, 0.05, 9); rf.lathe([[0.3, y + 2.2], [1.4, y + 2.9], [1.3, y + 3.8], [0.05, y + 4.4]], 10, { cx: x, cz: z });
        } else if (t < 0.48) {                                                   // a table and four chairs
          rc(0.12, 0.12, 0.13, 4); rf.tube([x, y + 0.1, z], [x, y + 0.75, z], 0.04, 5); rf.lathe([[0.0, y + 0.76], [0.5, y + 0.76], [0.5, y + 0.8], [0.0, y + 0.8]], 10, { cx: x, cz: z });
          for (const [ox, oz] of [[0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]]) rf.box(x + ox, y + 0.45, z + oz, 0.42, 0.06, 0.42);
        }
      }
    }
    rc(0.40, 0.41, 0.43);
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
    lots.push({ ...l, h, g });
    if (!tall) {
      const ins = R() * 1.2;
      const x0 = l.x0 + ins, x1 = l.x1 - ins, z0 = l.z0 + ins, z1 = l.z1 - ins;
      const sb = h > 22 && R() < 0.4 ? h * lerp(0.6, 0.85, R()) : h;
      addCollider(l.x0, l.z0, l.x1, l.z1, g + sb);
      mb.prism(rectPts(x0, z0, x1, z1), base, g + sb, { vBase: g });
      roofKit(x0, z0, x1, z1, g + sb, 0.8);
      if (sb < h) {
        const i2 = lerp(2.5, 6, R());
        mb.prism(rectPts(x0 + i2, z0 + i2, x1 - i2, z1 - i2), g + sb, top, { vBase: g });
        addCollider(x0 + i2, z0 + i2, x1 - i2, z1 - i2, top);
        roofKit(x0 + i2, z0 + i2, x1 - i2, z1 - i2, top, 1);
      }
      if (style === 3 && R() < 0.3) {
        // rooftop water tank
        const tx = lerp(x0 + 4, x1 - 4, R()), tz = lerp(z0 + 4, z1 - 4, R());
        rc(0.30, 0.22, 0.15); rf.lathe([[1.5, g + sb + 2.2], [1.6, g + sb + 5.4], [0.1, g + sb + 6.6]], 10, { cx: tx, cz: tz });
        rc(0.12, 0.12, 0.13, 4); for (const [ox, oz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) rf.box(tx + ox, g + sb + 1.1, tz + oz, 0.2, 2.2, 0.2);
      }
      const stone = style === 2 || style === 3;
      ring(x0, z0, x1, z1, g + sb + 0.5, 1.0, stone ? 0.42 : 0.14, stone ? lit(tint, 1.15) : [0.085, 0.088, 0.095]);
      if (stone) {
        ring(x0, z0, x1, z1, g + sb - 0.55, 0.3, 0.22, lit(tint, 0.85));
        ring(x0, z0, x1, z1, g + floorH * 1.4 + 0.1, 0.36, 0.24, lit(tint, 1.12));
        rc(...lit(tint, 0.94));
        for (const [cx2, cz2] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) rf.box(cx2 + (cx2 === x0 ? 0.3 : -0.3), (base + g + sb) / 2, cz2 + (cz2 === z0 ? 0.3 : -0.3), 1.0, g + sb - base, 1.0);
        // fire escape on older walk-ups
        if (style === 3 && sb > 12 && sb < 34 && R() < 0.5) {
          const fzc = lerp(z0 + 4, z1 - 4, R()), nfl = Math.floor((sb - floorH * 1.4) / floorH);
          rc(0.05, 0.05, 0.055, 4);
          for (let f = 1; f <= nfl; f++) { const yy = g + floorH * 1.4 + (f - 1) * floorH + 0.2; rf.box(x1 + 0.55, yy, fzc, 1.1, 0.06, 3.6); rf.box(x1 + 1.08, yy + 0.5, fzc, 0.04, 1.0, 3.6); rf.box(x1 + 0.55, yy + 0.5, fzc - 1.8, 1.1, 1.0, 0.04); rf.box(x1 + 0.55, yy + 0.5, fzc + 1.8, 1.1, 1.0, 0.04);
            if (f < nfl) { rf.matrix(M4().makeTranslation(x1 + 0.75, yy + floorH / 2, fzc).multiply(M4().makeRotationX(Math.atan2(floorH, 2.6)))); rf.box(0, 0, 0, 0.5, 0.05, Math.hypot(floorH, 2.6)); rf.matrix(null); } }
        }
      }
      rc(0.40, 0.41, 0.43);
      if (KIT && o.blk) baseBays({ x0, z0, x1, z1 }, o.blk, tint, floorH);
      dressStreet({ x0, z0, x1, z1 }, o.blk, false);
      return;
    }
    // podium + tower (+ setback, crown)
    const w = l.x1 - l.x0, d = l.z1 - l.z0;
    const ph = floorH * 1.4 + floorH * Math.floor(1 + R() * 4);
    mb.prism(rectPts(l.x0, l.z0, l.x1, l.z1), base, g + ph, { vBase: g });
    addCollider(l.x0, l.z0, l.x1, l.z1, g + ph);
    roofKit(l.x0, l.z0, l.x1, l.z1, g + ph, 0.3);
    ring(l.x0, l.z0, l.x1, l.z1, g + ph + 0.35, 0.7, 0.2, style === 2 || style === 3 ? lit(tint, 1.12) : [0.085, 0.088, 0.095]);
    ring(l.x0, l.z0, l.x1, l.z1, g + floorH * 1.4 + 0.05, 0.3, 0.16, style === 2 || style === 3 ? lit(tint, 1.1) : [0.10, 0.10, 0.11]);
    if (KIT && o.blk) baseBays(l, o.blk, tint, floorH);
    dressStreet(l, o.blk, true);
    const ix = w * lerp(0.07, 0.2, R()), iz = d * lerp(0.07, 0.2, R());
    const ox = (R() - 0.5) * ix, oz = (R() - 0.5) * iz;
    let x0 = l.x0 + ix + ox, x1 = l.x1 - ix + ox, z0 = l.z0 + iz + oz, z1 = l.z1 - iz + oz;
    // keep slender proportions on very tall towers
    const maxW = 30 + h * 0.14;
    if (x1 - x0 > maxW) { const c = (x0 + x1) / 2; x0 = c - maxW / 2; x1 = c + maxW / 2; }
    if (z1 - z0 > maxW * 1.25) { const c = (z0 + z1) / 2; z0 = c - maxW * 0.62; z1 = c + maxW * 0.62; }
    podiumDeck(l, x0, z0, x1, z1, g + ph);
    const kr = R();
    const kind = o.kind !== undefined ? o.kind : kr < 0.56 ? 0 : kr < 0.80 ? 1 : kr < 0.94 ? 2 : 3;
    const crown = R();
    const hs = R() < 0.5 ? h * lerp(0.70, 0.9, R()) : h;
    addCollider(x0, z0, x1, z1, g + hs);
    let yTop = g + hs;
    const slant = crown < 0.28 && hs === h;
    if (slant) {
      const ax = R() < 0.5, sgn = R() < 0.5 ? 1 : -1, rise = lerp(8, 22, R());
      const c0 = ax ? (x0 + x1) / 2 : (z0 + z1) / 2, half = ax ? (x1 - x0) / 2 : (z1 - z0) / 2;
      mb.prism(footprint(x0, z0, x1, z1, kind), g + ph - 0.5, (x, z) => top + sgn * rise * ((ax ? x : z) - c0) / half * 0.5 - rise * 0.5, { vBase: g });
    } else {
      mb.prism(footprint(x0, z0, x1, z1, kind), g + ph - 0.5, yTop, { vBase: g });
      if ((style === 1 || style === 2) && kind === 0 && R() < 0.55) {
        // residential stacks: slab balconies with glass rails, floor by floor
        const axB = R() < 0.5, nf = Math.floor((hs - ph) / floorH), cB = axB ? (z0 + z1) / 2 : (x0 + x1) / 2, lenB = (axB ? z1 - z0 : x1 - x0) * lerp(0.5, 0.86, R());
        for (let f = 1; f < nf; f++) for (const s of [-1, 1]) {
          const yy = g + ph + f * floorH, e = axB ? (s < 0 ? x0 : x1) : (s < 0 ? z0 : z1);
          rc(0.46, 0.46, 0.45); if (axB) rf.box(e + s * 0.62, yy, cB, 1.24, 0.14, lenB); else rf.box(cB, yy, e + s * 0.62, lenB, 0.14, 1.24);
          rc(0.10, 0.15, 0.17, 3); if (axB) rf.box(e + s * 1.22, yy + 0.58, cB, 0.03, 1.02, lenB); else rf.box(cB, yy + 0.58, e + s * 1.22, lenB, 1.02, 0.03);
        }
        rc(0.40, 0.41, 0.43);
      }
      if (hs < h) {
        const i2 = lerp(3, 7, R());
        x0 += i2; x1 -= i2; z0 += i2; z1 -= i2;
        mb.prism(footprint(x0, z0, x1, z1, kind), yTop, top, { vBase: g });
        addCollider(x0, z0, x1, z1, top);
        yTop = top;
      }
      if (kind === 0 || kind === 1) roofKit(x0, z0, x1, z1, yTop, 1.2);
      // mechanical penthouse behind a louvred screen
      const mx = (x1 - x0) * 0.5, mz = (z1 - z0) * 0.5, mh = lerp(4, 9, R());
      const pcx = (x0 + x1) / 2, pcz = (z0 + z1) / 2;
      rc(0.30, 0.31, 0.33, 6); rf.box(pcx, yTop + mh / 2, pcz, mx, mh, mz);
      if (kind === 0 || kind === 1) ring(x0, z0, x1, z1, yTop + 0.7, 1.4, 0.16, [0.085, 0.088, 0.095]);
      if (h > 120 && crown <= 0.72 && R() < 0.55) {
        // helipad on a steel deck
        const hy = yTop + mh + 0.9, hr = Math.min(mx, mz) * 0.5 + 2.2;
        rc(0.16, 0.17, 0.18); rf.lathe([[0, hy - 0.5], [hr, hy - 0.5], [hr, hy], [0, hy]], 20, { cx: pcx, cz: pcz });
        rc(0.75, 0.60, 0.06); rf.lathe([[hr * 0.62, hy + 0.02], [hr * 0.70, hy + 0.02]], 24, { cx: pcx, cz: pcz });
        rc(0.8, 0.8, 0.78); rf.box(pcx - hr * 0.22, hy + 0.02, pcz, 0.3, 0.02, hr * 0.7); rf.box(pcx + hr * 0.22, hy + 0.02, pcz, 0.3, 0.02, hr * 0.7); rf.box(pcx, hy + 0.02, pcz, hr * 0.44, 0.02, 0.3);
        for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283; glows.push({ p: [pcx + Math.cos(a) * hr, hy + 0.2, pcz + Math.sin(a) * hr], c: [0.3, 2.6, 0.9], s: 0.9 }); }
      } else if (h > 100) {
        // window-washing rig parked on the roof
        rc(0.70, 0.46, 0.06); rf.box(x0 + 2.2, yTop + 1.0, pcz, 1.8, 1.4, 2.6);
        rc(0.2, 0.2, 0.21, 4); rf.tube([x0 + 2.2, yTop + 1.7, pcz], [x0 - 1.4, yTop + 3.4, pcz], 0.12, 6); rf.tube([x0 - 1.4, yTop + 3.4, pcz], [x0 - 1.4, yTop - 2.5, pcz], 0.015, 3);
        rc(0.55, 0.56, 0.58, 4); rf.box(x0 - 1.4, yTop - 3.0, pcz, 0.8, 1.0, 3.0);
      }
      rc(0.40, 0.41, 0.43);
      if (crown > 0.72) {
        const sh = lerp(14, 40, R()) * (h > 150 ? 1.4 : 1);
        rf.tube([(x0 + x1) / 2, yTop + mh, (z0 + z1) / 2], [(x0 + x1) / 2, yTop + mh + sh, (z0 + z1) / 2], 0.5, 6, 0.08);
        if (h > 110) beacons.push([(x0 + x1) / 2, yTop + mh + sh + 0.3, (z0 + z1) / 2]);
      }
    }
    if (h > 120) { beacons.push([x0 + 1, top + 1.2, z0 + 1], [x1 - 1, top + 1.2, z1 - 1]); }
  }

  function house(l, face = 1) {
    const [g] = lotGround(l);
    const w = l.x1 - l.x0, d = l.z1 - l.z0;
    const eave = lerp(5.5, 8.5, R()), ridge = lerp(2.2, 4, R());
    const tint = pick(SIDING), roofC = pick(ROOFS);
    setStyle(5, tint, roofC, eave / 2, lerp(2.3, 3.1, R()), eave);
    addCollider(l.x0, l.z0, l.x1, l.z1, g + eave + ridge * 0.6);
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
    // porch, steps, door, chimney, front hedge
    const fxp = face < 0 ? l.x0 : l.x1, pw = Math.min(d * 0.6, 5.5), pz0 = cz - pw / 2 + (R() - 0.5) * 2, gyp = H(fxp + face * 1.2, cz);
    rc(0.62, 0.62, 0.60); rf.box(fxp + face * 1.1, gyp + 0.3, pz0 + pw / 2, 2.2, 0.6, pw);
    rc(0.74, 0.74, 0.72); for (const zz of [pz0 + 0.15, pz0 + pw - 0.15]) rf.box(fxp + face * 2.05, gyp + 1.75, zz, 0.14, 2.4, 0.14);
    rf.box(fxp + face * 2.05, gyp + 1.05, pz0 + pw / 2, 0.06, 0.08, pw); for (let zz = pz0 + 0.4; zz < pz0 + pw - 0.2; zz += 0.28) rf.box(fxp + face * 2.05, gyp + 0.82, zz, 0.04, 0.46, 0.04);
    rc(...roofC.map((v) => v * 1.1));
    rf.matrix(M4().makeTranslation(fxp + face * 1.2, gyp + 3.05, pz0 + pw / 2).multiply(M4().makeRotationZ(-face * 0.22))); rf.box(0, 0, 0, 2.7, 0.1, pw + 0.5); rf.matrix(null);
    rc(0.5, 0.5, 0.48); for (let k = 0; k < 3; k++) rf.box(fxp + face * (2.35 + k * 0.3), gyp + 0.5 - k * 0.2, pz0 + pw / 2, 0.3, 0.2, 1.4);
    rc(...pick([[0.30, 0.08, 0.06], [0.06, 0.12, 0.2], [0.07, 0.07, 0.07], [0.5, 0.42, 0.1]])); rf.box(fxp + face * 0.04, gyp + 1.65, pz0 + pw / 2, 0.08, 2.1, 0.95);
    rc(0.30, 0.13, 0.10); rf.box(cx + (alongX ? (R() - 0.5) * w * 0.5 : 0), yr - 0.6, cz + (alongX ? 0 : (R() - 0.5) * d * 0.5), 0.75, 2.6, 0.75);
    if (R() < 0.6) { rc(0.04, 0.09, 0.035, 9); rf.box(fxp + face * 4.3, H(fxp + face * 4.3, cz) + 0.5, cz, 0.7, 1.05, d + 4); }
    rc(0.40, 0.41, 0.43);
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
    addCollider(l.x0, l.z0, l.x1, l.z1, g + 12); addCollider(cx - 23, cz - 37, cx + 23, cz - 3, g + 198); addCollider(cx - 19, cz + 1, cx + 25, cz + 35, g + 240); addCollider(cx - 22, cz - 19, cx + 18, cz + 19, g + 284); lots.push({ ...l, h: 284, g });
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
    addCollider(l.x0, l.z0, l.x1, l.z1, g + 22); addCollider(cx - 23, cz - 23, cx + 23, cz + 23, g + 190); addCollider(cx - 9, cz - 9, cx + 9, cz + 9, g + 230); lots.push({ ...l, h: 235, g });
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
    addCollider(l.x0, l.z0, l.x1, l.z1, g + 20); addCollider(cx - 15, cz - 40, cx + 15, cz - 10, g + 126); addCollider(cx - 15, cz + 10, cx + 15, cz + 40, g + 142); lots.push({ ...l, h: 140, g });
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
    addCollider(cx - 20, l.z0 + 6, cx + 20, l.z1 - 6, g + 46); addCollider(cx - 8.5, cz - 8.5, cx + 8.5, cz + 8.5, g + 112); lots.push({ ...l, h: 140, g });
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
      // Queen Anne: detached houses with yards, six to a block face (Seattle lots are narrow, the houses close together).
      // The main stream is first drawn exactly as the old five-lot layout drew it, so every building placed after
      // Queen Anne stays where it was; the houses themselves come from their own stream
      for (let n = 0; n < 10; n++) { if (R() < 0.08) continue; R(); R(); R(); if (j === 3 && i === 1 && R() < 0.5) continue; if (hasHouseAssets()) { R(); R(); } }
      const QR = rng(9001 + i * 31 + j * 7);
      const rows = 2, cols = 6;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const lw = (x1 - x0) / rows, ld = (z1 - z0) / cols;
        const lx0 = x0 + r * lw, lz0 = z0 + c * ld;
        yards.push({ x0: lx0, z0: lz0, x1: lx0 + lw, z1: lz0 + ld });
        if (QR() < 0.08) continue;
        const hw = lerp(9, 12.5, QR()), hd = lerp(9.5, Math.min(13, ld - 4), QR());
        const hx = r === 0 ? lx0 + 5 : lx0 + lw - 5 - hw, hz = lz0 + (ld - hd) / 2 + (QR() - 0.5) * 2;
        if (hasHouseAssets()) {
          // Blender house: centred on the lot, porch toward its avenue
          const face = r === 0 ? -1 : 1, px = r === 0 ? lx0 + 11.5 : lx0 + lw - 11.5, pz = lz0 + ld / 2;
          const gy = (H(px + face * -5, pz - 4) + H(px + face * -5, pz + 4)) / 2;
          housePlacements.push({ x: px, y: Math.max(gy, H(px, pz) - 0.6), z: pz, rot: face * Math.PI / 2, type: Math.floor(QR() * 3), paint: Math.floor(QR() * 12), face, lot: { x0: lx0, z0: lz0, x1: lx0 + lw, z1: lz0 + ld } });
          addCollider(px - 6.3, pz - 5.6, px + 6.3, pz + 5.6, gy + 7.5); lots.push({ x0: px - 6.3, z0: pz - 5.6, x1: px + 6.3, z1: pz + 5.6, h: 8, g: gy });
          // a backyard cottage on nearly half the lots: Seattle has been filling its deep rear yards with them, so the
          // view down over Queen Anne is roofs among gardens rather than terraces of empty lawn
          if (QR() < 0.45) {
            const cs = 0.68, cx = (r === 0 ? lx0 + lw : lx0) + face * 6.2, czc = pz + (QR() - 0.5) * Math.max(0, ld - 10);
            const hx = 6.3 * cs, hz = 5.6 * cs;
            const cg = Math.min(H(cx - hx, czc - hz), H(cx + hx, czc - hz), H(cx - hx, czc + hz), H(cx + hx, czc + hz));
            housePlacements[housePlacements.length - 1].cottage = true;
            housePlacements.push({ x: cx, y: Math.max(cg, H(cx, czc) - 0.6), z: czc, rot: face * Math.PI / 2, s: cs, type: Math.floor(QR() * 3), paint: Math.floor(QR() * 12), face });
            addCollider(cx - hx, czc - hz, cx + hx, czc + hz, cg + 7.5 * cs); lots.push({ x0: cx - hx, z0: czc - hz, x1: cx + hx, z1: czc + hz, h: 8 * cs, g: cg });
          }
          continue;
        }
        house({ x0: hx, z0: hz, x1: hx + hw, z1: hz + hd }, r === 0 ? -1 : 1);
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
        // low-rise lots: a row of Blender-built street buildings facing the avenue, when the assets are there
        // (about a third of them go to the procedural builder instead: three models in a row down every street read as
        // a kit, and its brick and stone low-rises bring their own heights, cornices and window rhythms)
        if (BLK && h < 23 && !whole && (Math.abs(Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + hx0 * 0.13) * 43758.5453) % 1) > 0.33) {
          const len = l.z1 - l.z0, nb = Math.max(1, Math.round(len / BLOCK.w)), bw = len / nb, sx = bw / BLOCK.w;
          const west = hx0 === x0, depth = Math.min(hx1 - hx0, BLOCK.d * 1.2), sz = depth / BLOCK.d;
          if (sx > 0.72 && sx < 1.3) {
            for (let b = 0; b < nb; b++) {
              const type = Math.floor(R() * 3), bz = l.z0 + bw * (b + 0.5), bx = west ? hx0 + depth / 2 : hx1 - depth / 2;
              const bx0 = bx - depth / 2, bx1 = bx + depth / 2, bz0 = bz - bw / 2, bz1 = bz + bw / 2;
              const gy = Math.max(H(bx0, bz0), H(bx1, bz0), H(bx0, bz1), H(bx1, bz1)), gmin = Math.min(H(bx0, bz0), H(bx1, bz0), H(bx0, bz1), H(bx1, bz1));
              // the shop floor meets the pavement at the middle of the frontage; the uphill end digs in, the downhill end stands on a footing
              const xf = west ? bx0 : bx1, yf = (H(xf, bz0) + H(xf, bz1)) / 2 + 0.02;
              blockPlacements.push({ x: bx, y: yf, z: bz, rot: west ? -Math.PI / 2 : Math.PI / 2, sx, sz, type, paint: Math.floor(R() * 14) });
              if (yf - gmin > 0.05) { setStyle(2, [0.30, 0.29, 0.28], [0.10, 0.12, 0.15], 9, 9, 1); mb.prism(rectPts(bx0 + 0.05, bz0 + 0.05, bx1 - 0.05, bz1 - 0.05), gmin - 1.5, yf, { vBase: gmin - 30 }); }
              addCollider(bx0, bz0, bx1, bz1, yf + BLOCK.h[type]); lots.push({ x0: bx0, z0: bz0, x1: bx1, z1: bz1, h: BLOCK.h[type], g: yf });
            }
            continue;
          }
        }
        tower(l, h, brickBias ? { style: 3, blk: { x0, z0, x1, z1 } } : { blk: { x0, z0, x1, z1 } });
      }
    }
  }

  const mesh = new THREE.Mesh(mb.build(), facadeMaterial());
  mesh.castShadow = true; mesh.receiveShadow = true;
  const roofMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.0 }), {
    vertPars: `attribute float aEm; flat varying float vEm;`, vert: `vEm = aEm;`, fragPars: `flat varying float vEm;`,
    frag: /* glsl */ `
      float em = floor(vEm + 0.5); vec3 Nw = normalize(vWNrm);
      diffuseColor.rgb *= 0.8 + 0.4 * vnoise(vWPos.xz * 0.8 + vWPos.y);
      if (em == 3.0) { roughnessFactor = 0.08; metalnessFactor = 0.9; totalEmissiveRadiance += vec3(1.0, 0.8, 0.55) * uNight * 0.35 * step(0.4, vnoise(floor(vWPos.xz * 0.4))); }
      else if (em == 4.0) { roughnessFactor = 0.35; metalnessFactor = 0.9; }
      else if (em == 5.0) {              // air handlers: fan rings on top, louvres on the sides
        if (Nw.y > 0.8) { vec2 q = fract(vWPos.xz / 1.25) - 0.5; float fr = length(q); float fan = smoothstep(0.42, 0.40, fr); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03), fan * (0.6 + 0.4 * step(0.5, fract(atan(q.y, q.x) * 1.9)))); }
        else diffuseColor.rgb *= 0.7 + 0.3 * step(0.5, fract(vWPos.y * 9.0));
        roughnessFactor = 0.5; metalnessFactor = 0.6;
      }
      else if (em == 6.0) { diffuseColor.rgb *= 0.65 + 0.35 * step(0.45, fract(vWPos.y * 3.5)); roughnessFactor = 0.55; metalnessFactor = 0.5; }     // louvred screens
      else if (em == 8.0) { totalEmissiveRadiance += diffuseColor.rgb * (0.15 + uNight * 2.6); }
      else if (em == 9.0) {
        if (Nw.y > 0.7) {
          // sedum: low clumps in a few species, drifting across the roof in broad patches (green, rust-red, yellow-green),
          // the odd flowering spot, and the thin aluminium lip of each tray
          vec2 q = vWPos.xz; float fq = length(fwidth(q));
          float drift = vnoise(q * 0.13 + 3.0) * 0.65 + vnoise(q * 0.45 + 9.0) * 0.35;
          vec3 sc = diffuseColor.rgb;
          sc = mix(sc, sc * vec3(1.75, 0.72, 1.0), smoothstep(0.58, 0.78, drift));
          sc = mix(sc, sc * vec3(1.35, 1.18, 0.75), smoothstep(0.38, 0.2, drift) * 0.8);
          float cl = vnoise(q * 3.5) * 0.5 + mix(0.15, vnoise(q * 11.0) * 0.3 + vnoise(q * 29.0) * 0.2, 1.0 - smoothstep(0.03, 0.12, fq));
          sc *= 0.55 + 0.9 * cl;
          sc = mix(sc, vec3(0.75, 0.42, 0.55), step(0.82, vnoise(q * 17.0 + 4.0)) * step(0.62, vnoise(q * 0.3 + 1.0)) * 0.6 * (1.0 - smoothstep(0.03, 0.1, fq)));
          vec2 tr = abs(fract((q - 0.0) / 2.84 + 0.5) - 0.5) * 2.84;
          float lip = (1.0 - smoothstep(0.0, 0.03 + fq, min(tr.x, tr.y))) * (1.0 - smoothstep(0.1, 0.3, fq));
          diffuseColor.rgb = mix(sc, vec3(0.30, 0.30, 0.29), lip * 0.6);
        } else diffuseColor.rgb *= 0.5 + 1.0 * vnoise(vWPos.xz * 6.0 + vWPos.y * 8.0);
        roughnessFactor = 0.92;
      }
      // awnings and street-level pieces sit in the canyon's shade
      gAmbOcc = mix(0.55, 1.0, smoothstep(0.0, 30.0, vWPos.y - 20.0));`,
    key: 'roofkit',
  });
  const roofMesh = new THREE.Mesh(rf.build(), roofMat);
  roofMesh.castShadow = true; roofMesh.receiveShadow = true;
  const group = new THREE.Group(); group.add(mesh, roofMesh);
  return { group, beacons, lots, yards, glows, housePlacements, blockPlacements, basePlacements };
}
