// Downtown's low-rise streets come from Blender (blender/blocks.py -> assets/block_*.glb): brick and stone
// commercial buildings with real reveals, cornices, storefronts and fire escapes. A low-rise lot becomes a row of
// them, each stretched a little to fit and given its own brick colour.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch } from './atmosphere.js';
import { splitInstanced } from './util.js';

export const blockTypes = () => ['block_a', 'block_b', 'block_c'].filter((n) => ASSETS[n]);
export const hasBlockAssets = () => blockTypes().length > 0;
export const BLOCK = { w: 24, d: 20, h: [11.5, 15, 18.5] };          // model footprint and parapet heights

const BRICKS = [[0.56, 0.24, 0.17], [0.50, 0.29, 0.21], [0.66, 0.50, 0.34], [0.40, 0.20, 0.16], [0.60, 0.36, 0.24], [0.47, 0.26, 0.20], [0.70, 0.58, 0.44], [0.34, 0.25, 0.22]];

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
          diffuseColor.rgb = vec3(0.09, 0.12, 0.15);
          // shops glow all evening, some flats above them too
          float lit = step(0.45, hash21(floor(vWPos.xz * 0.4) + floor(vWPos.y * 0.3)));
          totalEmissiveRadiance += vec3(1.0, 0.76, 0.46) * lit * uNight * 1.4;
          // by day the shop floor shows a lit interior: a soft vertical falloff with shelf-height bands
          float shopH = smoothstep(4.6, 3.4, vWPos.y - vBaseY);
          float band = 0.75 + 0.25 * step(0.5, fract(vWPos.y * 1.6)) ;
          totalEmissiveRadiance += vec3(0.95, 0.80, 0.58) * 0.10 * shopH * band * (0.6 + 0.8 * hash21(floor(vWPos.xz * 0.3))) * (1.0 - uNight);
          gEnvOcc = 0.6;`, key: 'blockglass',
        vertPars: `flat varying float vBaseY;`, vert: `vBaseY = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;`, fragPars: `flat varying float vBaseY;`,
      } : { frag: `gAmbOcc = 0.88; gEnvOcc = 0.5; diffuseColor.rgb *= 0.9 + 0.2 * triDetail(vWPos, normalize(vWNrm), 1.1).a;`, key: 'blockbody' });
      const m = new THREE.InstancedMesh(geometry, mat, list.length), mm = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      list.forEach((p, i) => {
        mm.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), s.set(p.sx, 1, p.sz)); m.setMatrixAt(i, mm);
        if (tint) { const k = BRICKS[p.paint % BRICKS.length]; m.setColorAt(i, c.setRGB(Math.min(1, k[0] * 1.35), Math.min(1, k[1] * 1.35), Math.min(1, k[2] * 1.35))); }
      });
      m.castShadow = !glass; m.receiveShadow = true; m.frustumCulled = false;
      group.add(...splitInstanced(m, 200));
    }
  });
  return group;
}
