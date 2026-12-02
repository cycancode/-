// Queen Anne's houses come from Blender (blender/houses.py -> assets/house_*.glb): low-poly shells with
// baked siding, shingles, trim and occlusion. The game instances them and repaints the siding per house.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch } from './atmosphere.js';
import { rng, splitInstanced } from './util.js';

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
      } : { frag: `gAmbOcc = 0.9; gEnvOcc = 0.5;`, key: 'housebody' });
      const m = new THREE.InstancedMesh(geometry, mat, list.length), mm = new THREE.Matrix4(), c = new THREE.Color();
      list.forEach((p, i) => {
        mm.makeRotationY(p.rot).setPosition(p.x, p.y, p.z); m.setMatrixAt(i, mm);
        if (siding) { const k = PAINTS[p.paint % PAINTS.length]; m.setColorAt(i, c.setRGB(Math.min(1, k[0] * 1.2), Math.min(1, k[1] * 1.2), Math.min(1, k[2] * 1.2))); }      // the bake is a little under neutral: lift the paint
      });
      m.castShadow = !glass; m.receiveShadow = true; m.frustumCulled = false;
      group.add(...splitInstanced(m, 200));
    }
  });
  // porch lights
  for (const p of placements) if (R() < 0.7) glows.push({ p: [p.x + Math.sin(p.rot) * 4.6, p.y + 2.5, p.z + Math.cos(p.rot) * 4.6], c: [2.2, 1.7, 1.0], s: 0.9 });
  return group;
}
