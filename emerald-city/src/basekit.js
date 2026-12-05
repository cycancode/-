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
          // plain clear shop glass: no tint, no metal coating, only a dielectric's Fresnel sheen (as a dark tinted mirror
          // every shopfront under its awning read as a navy panel with the shop barely behind it)
          diffuseColor.rgb = vec3(0.02); metalnessFactor = 0.0; roughnessFactor = 0.04;
          // behind the glass, a shop: one of the painted interiors, picked per bay, lit warm
          vec3 gn = normalize(vWNrm); float along = abs(gn.x) > abs(gn.z) ? vWPos.z * sign(gn.x) : -vWPos.x * sign(gn.z);
          float bay = floor(along / 6.0), cell = hash21(vec2(bay, floor(vWPos.y / 50.0)) + 3.0), id = floor(cell * 7.999);
          // the shop is a room behind the glass, not a picture on it: trace the view ray into the room (5 m deep,
          // 4.2 m high, open along the frontage so neighbouring bays read as one shop) and shade what it meets: the
          // painted interior on the back wall, the floor, or the lit ceiling
          vec3 aDir = abs(gn.x) > abs(gn.z) ? vec3(0.0, 0.0, sign(gn.x)) : vec3(-sign(gn.z), 0.0, 0.0);
          vec3 vv = normalize(vWPos - cameraPosition);
          float va = dot(vv, aDir), vy = vv.y, vz = max(dot(vv, -gn), 0.04);
          float ry = clamp(vWPos.y - vBase, 0.0, 4.2);
          float tB = 5.0 / vz, tF = vy < 0.0 ? ry / max(-vy, 1e-4) : (4.2 - ry) / max(vy, 1e-4);
          float tH = min(tB, tF);
          float hA = along + va * tH, hY = ry + vy * tH, dep = tH * vz;
          float hid = floor(hash21(vec2(floor(hA / 6.0), floor(vWPos.y / 50.0)) + 3.0) * 7.999);
          vec2 iuv = vec2((mod(hid, 4.0) + clamp(fract(hA / 6.0), 0.02, 0.98)) * 0.25, 0.5 - floor(hid / 4.0) * 0.5 + clamp(hY / 4.2, 0.01, 0.99) * 0.39);
          vec3 shop = texture2D(tShops, iuv).rgb;
          if (tF < tB) {
            vec3 avg = texture2D(tShops, vec2((mod(hid, 4.0) + 0.5) * 0.25, 0.5 - floor(hid / 4.0) * 0.5 + 0.2), 5.0).rgb;
            shop = vy < 0.0 ? avg * 0.5 * (0.85 + 0.3 * step(0.5, fract(hA * 0.8) + 0.0 * dep))     // floor boards
                            : avg * 0.55 + vec3(0.55, 0.50, 0.42) * step(0.55, fract(hA / 2.0)) * step(0.5, fract(dep / 1.8));   // ceiling panels
          }
          shop *= 1.0 - 0.3 * smoothstep(0.5, 5.0, dep);                          // light falls off toward the back
          // at night most shops are open and lit up bright; the rest have shut, only a dim security light left on (the same
          // draw as the pavement's spill in ground.js, setStorefrontSpill)
          float openK = step(0.35, hash21(vec2(bay, floor(vWPos.y / 50.0)) * vec2(7.31, 3.17) + 41.0));   // (its own draw: consecutive bays' cell values cluster)
          totalEmissiveRadiance += shop * (0.42 + uNight * mix(-0.34, 0.6, openK)) * (0.75 + 0.5 * cell);
          gEnvOcc = 0.6;`, key: 'baseglass2', uniforms: { tShops: { value: shopAtlas() } },
        vertPars: `flat varying float vBase;`, vert: `vBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;`, fragPars: `uniform sampler2D tShops; flat varying float vBase;`,
      } : {
        frag: `gAmbOcc = 0.8; gEnvOcc = 0.45; diffuseColor.rgb *= 0.9 + 0.2 * triDetail(vWPos, normalize(vWNrm), 1.1).a;
          float hyB = vWPos.y - vBase;
          // the clipped shrubs in the door planters and window boxes (green in the bake) are stacked eight-sided rings:
          // break them into leaf clumps with dark holes and a churned normal, so they read as foliage, not as facets
          float plantK = smoothstep(1.25, 1.7, diffuseColor.g / max(max(diffuseColor.r, diffuseColor.b), 1e-3)) * (1.0 - smoothstep(0.26, 0.34, diffuseColor.g));   // (not the bright green signal lens)
          if (plantK > 0.0) {
            vec3 wn = normalize(vWNrm);
            vec4 pd = triDetail(vWPos, wn, 2.4), pd2 = triDetail(vWPos, wn, 1.0);
            float pc = vnoise(vWPos.xz * 23.0 + vWPos.y * 19.0);
            vec3 leafC = mix(vec3(0.016, 0.045, 0.014), vec3(0.10, 0.20, 0.045), pd.b * (0.55 + 0.6 * pc));
            leafC *= mix(1.0, 0.3, smoothstep(0.45, 0.22, pd2.a));
            leafC *= mix(0.6, 1.0, smoothstep(-0.5, 0.6, wn.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, leafC, plantK);
            normal = normalize(normal + (vec3(pd.b, pc, pd2.a) - 0.5) * 1.6 * plantK);
            roughnessFactor = mix(roughnessFactor, 0.85, plantK); gEnvOcc = mix(gEnvOcc, 0.3, plantK);
          }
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
