// Queen Anne's houses come from Blender (blender/houses.py -> assets/house_*.glb): low-poly shells with
// baked siding, shingles, trim and occlusion. The game instances them and repaints the siding per house.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch } from './atmosphere.js';
import { rng, splitInstanced } from './util.js';
import { nearShadowPool } from './shadowpool.js';

export const houseTypes = () => ['house_a', 'house_b', 'house_c'].filter((n) => ASSETS[n]);
export const hasHouseAssets = () => houseTypes().length > 0;

const PAINTS = [[0.80, 0.82, 0.80], [0.36, 0.47, 0.52], [0.72, 0.66, 0.48], [0.30, 0.38, 0.33], [0.86, 0.80, 0.68], [0.55, 0.30, 0.25], [0.93, 0.93, 0.90], [0.42, 0.44, 0.50], [0.62, 0.70, 0.62], [0.78, 0.60, 0.42], [0.25, 0.30, 0.40], [0.70, 0.50, 0.50]];

/** placements: [{ x, y, z, rot, type }] */
export function createHouses(placements, glows) {
  const group = new THREE.Group(), R = rng(606), HOUSE_TYPES = houseTypes();
  HOUSE_TYPES.forEach((name, ti) => {
    const list = placements.filter((p) => p.type % HOUSE_TYPES.length === ti);
    if (!list.length) return;
    const G = parseGLB(ASSETS[name]);
    for (const [mname, { geometry, material }] of mergeByMaterial(G)) {
      const glass = /glass/.test(mname), siding = /siding/.test(mname);
      const base = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: glass ? 0.08 : 0.85, metalness: glass ? 0.9 : 0, map: glass ? null : material.map, normalMap: glass ? null : material.normalMap });
      if (base.normalMap) base.normalScale.set(1.6, 1.6);
      const mat = patch(base, glass ? {
        frag: /* glsl */ `
          diffuseColor.rgb = vec3(0.10, 0.13, 0.16);
          // some rooms are lit after dark
          float lit = step(0.52, hash21(floor(vWPos.xz * 0.55) + floor(vWPos.y * 0.4)));
          totalEmissiveRadiance += vec3(1.0, 0.74, 0.42) * lit * uNight * 1.3;
          gEnvOcc = 0.7;`, key: 'houseglass',
      } : /body/.test(mname) ? {
        // on a steep lot the downhill side stands on a tall foundation: board-formed concrete (horizontal form lines,
        // tie holes, run-off stains, splash grime at the foot) with daylight-basement windows. Whatever part of this is
        // underground the terrain hides, so the windows can be laid out without knowing where the ground is
        vertPars: `varying vec3 vObj;`, vert: `vObj = position;`, fragPars: `varying vec3 vObj; float lineAA(float d, float w, float px){ return clamp((w - d) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px + 0.25); }`,
        frag: /* glsl */ `
          gAmbOcc = 0.9; gEnvOcc = 0.5;
          vec3 on = normalize(vWNrm);
          if (vObj.y < -0.02 && abs(on.y) < 0.5) {
            float al = abs(on.x) > abs(on.z) ? vWPos.z : vWPos.x;
            float yy = vObj.y;
            float form = lineAA(abs(fract(yy / 0.3 + 0.5) - 0.5) * 0.3, 0.006, fwidth(yy) + 1e-4) * 0.5 + lineAA(abs(fract(al / 2.4 + 0.5) - 0.5) * 2.4, 0.008, fwidth(al) + 1e-4) * 0.35;
            vec2 tq = vec2(al / 0.6, yy / 0.6); float tie = smoothstep(0.06, 0.03, length(fract(tq) - 0.5)) * step(0.5, fract(tq.y * 0.5));
            float stain = smoothstep(0.35, 0.8, vnoise(vec2(al * 1.6, yy * 0.18) + 3.0)) * smoothstep(-2.4, 0.0, yy) * 0.35;
            vec3 cc = vec3(0.50, 0.49, 0.46) * (0.82 + 0.3 * vnoise(vec2(al, yy) * 0.9) + 0.08 * vnoise(vec2(al, yy) * 7.0));
            cc *= (1.0 - 0.35 * form) * (1.0 - 0.5 * tie) * (1.0 - stain);
            // basement windows: one bay in three or so, at a fixed band below the floor line
            float bay = floor(al / 3.2), bx = fract(al / 3.2) * 3.2;
            float hasW = step(0.55, hash21(vec2(bay, floor(vWPos.y / 40.0)) + floor(on.x * 2.0 + on.z * 5.0) * 3.1));
            float wx = step(1.0, bx) * step(bx, 2.2), wy = step(-1.55, yy) * step(yy, -0.75);
            float frame = hasW * wx * wy * (1.0 - step(1.07, bx) * step(bx, 2.13) * step(-1.48, yy) * step(yy, -0.82));
            float pane = hasW * wx * wy - frame;
            cc = mix(cc, vec3(0.86, 0.85, 0.80), frame);
            cc = mix(cc, vec3(0.05, 0.065, 0.08), pane);
            diffuseColor.rgb = cc;
            totalEmissiveRadiance += vec3(1.0, 0.74, 0.42) * pane * step(0.6, hash21(vec2(bay, 7.0) + vWPos.xz * 0.01)) * uNight * 0.9;
            roughnessFactor = mix(roughnessFactor, 0.1, pane);
          }`,
        key: 'housefound',
      } : { frag: `gAmbOcc = 0.9; gEnvOcc = 0.5;`, key: 'housebody' });
      const m = new THREE.InstancedMesh(geometry, mat, list.length), mm = new THREE.Matrix4(), c = new THREE.Color();
      list.forEach((p, i) => {
        const sc = p.s || 1; mm.makeRotationY(p.rot).scale(new THREE.Vector3(sc, sc, sc)).setPosition(p.x, p.y, p.z); m.setMatrixAt(i, mm);
        if (siding) { const k = PAINTS[p.paint % PAINTS.length]; m.setColorAt(i, c.setRGB(Math.min(1, k[0] * 1.2), Math.min(1, k[1] * 1.2), Math.min(1, k[2] * 1.2))); }      // the bake is a little under neutral: lift the paint
      });
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;     // glass too: the shells are hollow behind it, so without it a low sun shone through whole buildings
      const parts = splitInstanced(m, 200); group.add(...parts); nearShadowPool(group, parts);
    }
  });
  // porch lights
  for (const p of placements) if (R() < 0.7) { const sc = p.s || 1; glows.push({ p: [p.x + Math.sin(p.rot) * 4.6 * sc, p.y + 2.5 * sc, p.z + Math.cos(p.rot) * 4.6 * sc], c: [2.2, 1.7, 1.0], s: 0.9 * sc }); }
  return group;
}
