// Downtown's low-rise streets come from Blender (blender/blocks.py -> assets/block_*.glb): brick and stone
// commercial buildings with real reveals, cornices, storefronts and fire escapes. A low-rise lot becomes a row of
// them, each stretched a little to fit and given its own brick colour.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch, roofDetail } from './atmosphere.js';
import { splitInstanced } from './util.js';
import { shopAtlas } from './shopatlas.js';

export const blockTypes = () => ['block_a', 'block_b', 'block_c'].filter((n) => ASSETS[n]);
export const hasBlockAssets = () => blockTypes().length > 0;
export const BLOCK = { w: 24, d: 20, h: [11.5, 15, 18.5] };          // model footprint and parapet heights

// common red and brown brick, then the rest of a Seattle street: buff and cream brick, and brick painted over in
// white, grey, slate and sage (with only the reds, every block read the same orange under a low sun)
const BRICKS = [[0.56, 0.24, 0.17], [0.50, 0.29, 0.21], [0.66, 0.50, 0.34], [0.40, 0.20, 0.16], [0.60, 0.36, 0.24], [0.47, 0.26, 0.20], [0.70, 0.58, 0.44], [0.34, 0.25, 0.22],
  [0.62, 0.57, 0.47], [0.70, 0.69, 0.64], [0.40, 0.41, 0.42], [0.25, 0.29, 0.32], [0.44, 0.47, 0.39], [0.52, 0.44, 0.36]];

/** placements: [{ x, y, z, rot, sx, sz, type, paint }] */
export function createBlocks(placements) {
  const group = new THREE.Group(), types = blockTypes();
  types.forEach((name, ti) => {
    const list = placements.filter((p) => p.type % types.length === ti);
    if (!list.length) return;
    const G = parseGLB(ASSETS[name]);
    for (const [mname, { geometry, material }] of mergeByMaterial(G)) {
      const glass = /glass/.test(mname), tint = /tint/.test(mname);
      const base = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: glass ? 0.08 : 0.86, metalness: glass ? 0.9 : 0, map: glass ? null : material.map, normalMap: glass ? null : material.normalMap });
      if (base.normalMap) base.normalScale.set(1.5, 1.5);
      const mat = patch(base, glass ? {
        frag: /* glsl */ `
          diffuseColor.rgb = vec3(0.06, 0.08, 0.10);
          // interior mapping: every pane opens onto a room. The view ray is followed through the glass to the
          // nearest of back wall, floor or ceiling; the shop floor shows one of the painted shop interiors,
          // the flats above get a plain room with a blind half down here and there.
          vec3 gn = normalize(vWNrm), V = normalize(vWPos - cameraPosition);
          float cosI = max(dot(V, -gn), 0.05);
          // a horizontal face (the box's cap) has no tangent: normalizing (0,0) gives NaN, which bloom turns into a
          // glowing square. Give it a fixed one, and let it show no room at all
          vec2 tg0 = vec2(-gn.z, gn.x); float vert = step(1e-3, dot(tg0, tg0));
          vec2 tg = vert > 0.5 ? normalize(tg0) : vec2(1.0, 0.0);
          float hy = vWPos.y - vBaseY;
          bool shopF = hy < 4.6;
          float lvl = shopF ? 0.0 : 4.6 + floor((hy - 4.6) / 3.6) * 3.6, lvlH = shopF ? 4.4 : 3.3;
          float depth = shopF ? 3.4 : 4.2;
          float tB = depth / cosI;
          float tF = V.y < 0.0 ? (vBaseY + lvl + 0.02 - vWPos.y) / V.y : 1e5;
          float tC = V.y > 0.0 ? (vBaseY + lvl + lvlH - vWPos.y) / V.y : 1e5;
          float along0 = dot(vWPos.xz, tg);
          float bayW = shopF ? 6.0 : 3.2, bay = floor(along0 / bayW);
          // side walls between bays: the room is a box, not a picture
          float Va = dot(V.xz, tg);
          float tS = abs(Va) > 1e-4 ? ((Va > 0.0 ? (bay + 1.0) * bayW : bay * bayW) - along0) / Va : 1e5;
          float t = clamp(min(min(tB, tS), min(tF, tC)), 0.0, 60.0);
          vec3 hit = vWPos + V * t;
          float along = dot(hit.xz, tg), ly = hit.y - vBaseY - lvl, dIn = t * cosI;
          float cell = hash21(vec2(bay, floor(vBaseY * 0.37 + lvl)) + 3.0);
          vec3 room;
          if (shopF) {
            float id = floor(cell * 7.999);
            vec2 iuv = vec2((mod(id, 4.0) + clamp(fract(along / bayW), 0.02, 0.98)) * 0.25, 0.5 - floor(id / 4.0) * 0.5 + clamp(ly / 4.2, 0.01, 0.99) * 0.39);
            room = texture2D(tShops, iuv).rgb * 1.1 * (0.55 + 0.45 * smoothstep(0.2, 2.6, ly));
            room *= 0.62 + 0.5 * smoothstep(0.5, 0.05, abs(fract(along / bayW) - 0.5));              // pools of light under the lamps, dimmer between
            room = t == tF ? vec3(0.20, 0.15, 0.11) * (0.8 + 0.4 * hash21(floor(hit.xz * vec2(4.0, 1.0)))) : room;     // plank floor
            room = t == tC ? vec3(0.55, 0.52, 0.48) * (0.6 + 0.9 * smoothstep(0.5, 0.0, length(fract(hit.xz / 2.0) - 0.5))) : room;   // ceiling, downlights
            vec3 sideC = texture2D(tShops, vec2((mod(id, 4.0) + (Va > 0.0 ? 0.985 : 0.015)) * 0.25, 0.5 - floor(id / 4.0) * 0.5 + clamp(ly / 4.2, 0.01, 0.99) * 0.39)).rgb;
            room = t == tS ? sideC * (0.45 + 0.35 * dIn / depth) * (1.0 - 0.25 * step(0.5, fract(dIn / 0.9)) * step(0.4, ly) * step(ly, 2.4)) : room;   // side wall with shelf bays
            // a counter or display table standing proud of the back wall
            float tN = 1.3 / cosI;
            if (tN < t) {
              vec3 hn = vWPos + V * tN; float an = fract(dot(hn.xz, tg) / bayW), lyN = hn.y - vBaseY;
              float c0 = 0.12 + 0.4 * hash21(vec2(bay, 7.0));
              if (lyN < 1.0 && an > c0 && an < c0 + 0.38) room = vec3(0.16, 0.11, 0.075) * (0.7 + 0.5 * smoothstep(0.85, 1.0, lyN)) * (0.85 + 0.15 * step(0.5, fract(an * bayW / 0.6)));
            }
            room *= 0.75 + 0.25 * smoothstep(depth, 0.5, dIn);
          } else {
            vec3 wallC = cell < 0.3 ? vec3(0.62, 0.56, 0.46) : cell < 0.55 ? vec3(0.50, 0.52, 0.52) : cell < 0.8 ? vec3(0.58, 0.47, 0.38) : vec3(0.42, 0.47, 0.52);
            room = wallC * (0.55 + 0.45 * smoothstep(0.0, 2.5, ly));
            float pic = step(abs(fract(along / bayW) - 0.5 + (cell - 0.5) * 0.3), 0.12) * step(abs(ly - 1.6), 0.3) * step(0.4, cell);
            room = mix(room, vec3(0.25, 0.20, 0.16) * (0.5 + cell), pic * float(t == tB));                                 // a picture or shelf
            room = t == tF ? vec3(0.16, 0.11, 0.08) : room;
            room = t == tC ? wallC * 0.95 : room;
            room = t == tS ? wallC * (0.6 + 0.25 * dIn / depth) : room;
            room *= 0.35 + 0.65 * exp(-0.12 * (t * cosI));
          }
          // blinds and curtains on the glass itself, no parallax
          float bl = hash21(vec2(bay, lvl) + 11.0), gy = hy - lvl;
          float blind = shopF ? 0.0 : step(lvlH * (1.0 - bl * 0.8), gy) * step(0.45, bl);
          float slat = 0.85 + 0.15 * step(0.5, fract(gy * 18.0));
          room = mix(room, vec3(0.78, 0.74, 0.66) * slat, blind);
          float fres = pow(1.0 - cosI, 5.0);
          // shops glow all evening, some flats above them too
          float lit = shopF ? 1.0 : step(0.45, hash21(vec2(bay, lvl) + floor(vBaseY)));
          float dayK = shopF ? 0.30 : 0.14 + 0.06 * blind;
          // a shop window is plain clear glass: no tint, no metal coating, just the Fresnel sheen of a dielectric. As a
          // dark tinted mirror every storefront under its awning read as a navy panel with the shop barely behind it
          if (shopF) { diffuseColor.rgb = vec3(0.02); metalnessFactor = 0.0; roughnessFactor = 0.04; }
          room = clamp(room, 0.0, 2.0) * vert;
          totalEmissiveRadiance += room * (dayK * (1.0 - uNight) + uNight * lit * (shopF ? 0.32 : 0.34)) * (1.0 - 0.85 * fres);
          gEnvOcc = 0.6;`, key: 'blockglass', uniforms: { tShops: { value: shopAtlas() } },
        vertPars: `flat varying float vBaseY;`, vert: `vBaseY = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;`, fragPars: `uniform sampler2D tShops; flat varying float vBaseY;`,
      } : {
        frag: /* glsl */ `gAmbOcc = 0.88; gEnvOcc = 0.5; diffuseColor.rgb *= 0.9 + 0.2 * triDetail(vWPos, normalize(vWNrm), 1.1).a;
          // at night: street lamps and shop windows wash the lower storeys, fading up the facade
          float hyB = vWPos.y - vBaseY;
          // the dark granite bulkheads under the shop windows: polished stone, not a matt black band. Speckled with
          // feldspar, lifted a little, and smooth enough to mirror the street and the sky (it read as a void in shade)
          {
            float lumB = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            float chB = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b);
            // (grey only, not the brown of a door)
            float gran = (1.0 - smoothstep(0.10, 0.16, lumB)) * (1.0 - smoothstep(0.015, 0.03, chB)) * (1.0 - smoothstep(0.9, 1.1, hyB)) * step(0.3, abs(normalize(vWNrm).x) + abs(normalize(vWNrm).z));
            float camDg = length(vWPos - cameraPosition);
            float spk = smoothstep(0.68, 0.9, vnoise(vWPos.xz * 140.0 + vWPos.y * 131.0)) * smoothstep(12.0, 3.0, camDg);
            vec3 granC = vec3(0.075, 0.072, 0.074) * (0.85 + 0.3 * vnoise(vWPos.xz * 7.0 + vWPos.y * 5.0)) + vec3(0.06, 0.055, 0.05) * spk;
            diffuseColor.rgb = mix(diffuseColor.rgb, granC, gran);
            roughnessFactor = mix(roughnessFactor, 0.16, gran);
            gEnvOcc = mix(gEnvOcc, 0.85, gran);
          }
          // the roof: the bake gave every block the same near-black membrane, so from the hills downtown's low-rise was
          // a field of dark slabs. Each roof gets its own covering (aged white single-ply, grey ballast or dark
          // bitumen), then laps, ponding, patches, walkway pads and drains (roofDetail)
          {
            vec3 rN0 = normalize(vWNrm);
            float lumR = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            float roofM = smoothstep(0.9, 0.97, rN0.y) * step(6.0, hyB) * (1.0 - smoothstep(0.12, 0.2, lumR));
            if (roofM > 0.0) {
              vec2 rid = floor(vOrg.xz * 0.5);
              float rk = hash21(rid + 41.0);
              vec3 rcol = rk < 0.35 ? vec3(0.46, 0.46, 0.44) : rk < 0.7 ? vec3(0.25, 0.24, 0.225) : vec3(0.13, 0.125, 0.12);
              rcol *= (0.9 + 0.2 * hash21(rid + 7.0)) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.3 + rk * 50.0));
              diffuseColor.rgb = mix(diffuseColor.rgb, rcol, roofM);
              roughnessFactor = mix(roughnessFactor, 0.9, roofM);
              ${roofDetail('hyB')}
            }
          }
          float upFace = smoothstep(0.6, 0.2, normalize(vWNrm).y);
          // only the ground floor or two: higher up a brick wall is dark at night and only its windows are lit; the
          // wash is brighter where a lamp stands and fades between them
          float lampPool = 0.45 + 1.0 * smoothstep(0.35, 0.8, vnoise(vec2((vWPos.x + vWPos.z) * 0.075, 3.0)));
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.74, 0.48) * uNight * ((0.14 * exp(-hyB / 3.5) + 0.10 * exp(-hyB / 1.5)) * lampPool + 0.004) * upFace;`,
        vertPars: `flat varying float vBaseY; flat varying vec3 vOrg;`, vert: `vOrg = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vBaseY = vOrg.y;`, fragPars: `flat varying float vBaseY; flat varying vec3 vOrg;`,
        key: 'blockbody2' });
      const m = new THREE.InstancedMesh(geometry, mat, list.length), mm = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      list.forEach((p, i) => {
        mm.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), s.set(p.sx, 1, p.sz)); m.setMatrixAt(i, mm);
        if (tint) { const k = BRICKS[p.paint % BRICKS.length]; m.setColorAt(i, c.setRGB(Math.min(1, k[0] * 1.35), Math.min(1, k[1] * 1.35), Math.min(1, k[2] * 1.35))); }
      });
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;     // glass too: the shells are hollow behind it, so without it a low sun shone through whole buildings
      group.add(...splitInstanced(m, 130));
    }
  });
  return group;
}
