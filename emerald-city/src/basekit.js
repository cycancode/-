// The first five metres of every tower: bays modelled in Blender (blender/base_kit.py -> assets/base_kit.glb) and
// lined up along each street face — lobby entrances, shopfronts, glazed bays, stone bays, garage doors, corner piers.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch } from './atmosphere.js';
import { splitInstanced } from './util.js';

export const BASE = { w: 6, h: 5.4, names: ['base_lobby', 'base_retail', 'base_glass', 'base_stone', 'base_garage', 'base_corner'] };
export const hasBaseKit = () => !!ASSETS.base_kit;

/** placements: [{ x, y, z, rot, sx, sy, type (index into BASE.names), tint: [r, g, b] }] */
export function createBaseKit(placements) {
  const group = new THREE.Group(); if (!hasBaseKit() || !placements.length) return group;
  group.userData.cullDist = 140;          // street furniture for the eye: not drawn from across town
  const G = parseGLB(ASSETS.base_kit);
  BASE.names.forEach((name, ti) => {
    const list = placements.filter((p) => p.type === ti); if (!list.length) return;
    const node = G.nodes.find((n) => n.name === name); if (!node) return;
    for (const [mname, { geometry, material }] of mergeByMaterial(G, (n) => G.under(n, node))) {
      const glass = /glass/.test(mname), tint = /tint/.test(mname);
      const base = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: glass ? 0.08 : 0.8, metalness: glass ? 0.9 : 0, map: glass ? null : material.map, normalMap: glass ? null : material.normalMap });
      if (base.normalMap) base.normalScale.set(1.4, 1.4);
      const mat = patch(base, glass ? {
        frag: /* glsl */ `
          diffuseColor.rgb = vec3(0.07, 0.10, 0.13);
          // lobbies and shops stay lit: warm by night, a dim glow by day
          float cell = hash21(floor(vWPos.xz / 6.0));
          totalEmissiveRadiance += mix(vec3(1.0, 0.78, 0.50), vec3(0.85, 0.92, 1.0), step(0.7, cell)) * (0.17 * (0.6 + 0.8 * cell) + uNight * (0.7 + 0.9 * cell));
          gEnvOcc = 0.6;`, key: 'baseglass',
      } : { frag: `gAmbOcc = 0.8; gEnvOcc = 0.45; diffuseColor.rgb *= 0.9 + 0.2 * triDetail(vWPos, normalize(vWNrm), 1.1).a;`, key: 'basebody' });
      const m = new THREE.InstancedMesh(geometry, mat, list.length), mm = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      list.forEach((p, i) => {
        mm.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), s.set(p.sx, p.sy, 1)); m.setMatrixAt(i, mm);
        if (tint) m.setColorAt(i, c.setRGB(Math.min(1, p.tint[0] * 1.5 + 0.03), Math.min(1, p.tint[1] * 1.5 + 0.03), Math.min(1, p.tint[2] * 1.5 + 0.03)));
      });
      m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false;        // they stand against a tower wall that already casts the shadow
      group.add(...splitInstanced(m, 140));
    }
  });
  return group;
}
