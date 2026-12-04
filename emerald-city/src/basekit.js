// The first five metres of every tower: bays modelled in Blender (blender/base_kit.py -> assets/base_kit.glb) and
// lined up along each street face — lobby entrances, shopfronts, glazed bays, stone bays, garage doors, corner piers.
import * as THREE from 'three';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import { patch } from './atmosphere.js';
import { splitInstanced } from './util.js';
import { shopAtlas } from './shopatlas.js';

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
          // behind the glass, a shop: one of the painted interiors, picked per bay, lit warm
          vec3 gn = normalize(vWNrm); float along = abs(gn.x) > abs(gn.z) ? vWPos.z * sign(gn.x) : -vWPos.x * sign(gn.z);
          float bay = floor(along / 6.0), cell = hash21(vec2(bay, floor(vWPos.y / 50.0)) + 3.0), id = floor(cell * 7.999);
          vec2 iuv = vec2((mod(id, 4.0) + clamp(fract(along / 6.0), 0.02, 0.98)) * 0.25, 0.5 - floor(id / 4.0) * 0.5 + clamp((vWPos.y - vBase) / 4.2, 0.01, 0.99) * 0.39);
          vec3 shop = texture2D(tShops, iuv).rgb;
          totalEmissiveRadiance += shop * (0.20 + 0.55 * uNight) * (0.75 + 0.5 * cell);
          gEnvOcc = 0.6;`, key: 'baseglass', uniforms: { tShops: { value: shopAtlas() } },
        vertPars: `flat varying float vBase;`, vert: `vBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;`, fragPars: `uniform sampler2D tShops; flat varying float vBase;`,
      } : {
        frag: `gAmbOcc = 0.8; gEnvOcc = 0.45; diffuseColor.rgb *= 0.9 + 0.2 * triDetail(vWPos, normalize(vWNrm), 1.1).a;
          float hyB = vWPos.y - vBase;
          // the foot of the wall: rain splash and street grime darken the bottom hand-span, and where the street slopes
          // the foundation below the bay's base line shows as the same dark plinth instead of a pale sliver of texture
          diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(-0.02, 0.35, hyB)) * mix(0.85, 1.0, smoothstep(0.2, 0.9, hyB + 0.25 * triDetail(vWPos * 0.3, normalize(vWNrm), 1.0).a));
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.74, 0.48) * uNight * (0.16 * exp(-hyB / 6.0) + 0.10 * exp(-hyB / 1.8) + 0.02);`,
        vertPars: `flat varying float vBase;`, vert: `vBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;`, fragPars: `flat varying float vBase;`,
        key: 'basebody' });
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
