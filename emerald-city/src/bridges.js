// Floating bridges over Lake Washington: a low concrete deck on pontoons, two carriageways with a median barrier,
// railings, and lamp standards that light up at night. One crosses by the island (I-90), one further north (SR 520).
import * as THREE from 'three';
import { H, lakeAt } from './world.js';
import { MB } from './util.js';
import { patch } from './atmosphere.js';

const CROSSINGS = [{ z: 1000, w: 30 }, { z: -4000, w: 24 }];

export function bridgeSpans() {
  const out = [];
  for (const c of CROSSINGS) {
    let a = null, b = null;
    for (let x = 2400; x < 6800; x += 10) if (H(x, c.z) < 0) { if (a === null) a = x; b = x; }
    if (a === null) continue;
    out.push({ ...c, x0: a - 70, x1: b + 70 });
  }
  return out;
}
let SPANS = null;
export const spans = () => SPANS || (SPANS = bridgeSpans());
/** GLSL: distance-like mask for the bridge approaches painted on the ground (1 on the approach road). */
export function approachGLSL() {
  const S = spans();
  return `float bridgeRoad(vec2 p, out float lz){ lz = 1e3; float m = 0.0;\n` + S.map((s) =>
    `  if (abs(p.y - ${s.z.toFixed(1)}) < ${(s.w / 2 + 4).toFixed(1)} && ((p.x > ${(s.x0 - 900).toFixed(1)} && p.x < ${(s.x0 + 20).toFixed(1)}) || (p.x > ${(s.x1 - 20).toFixed(1)} && p.x < ${(s.x1 + 900).toFixed(1)}))) { lz = abs(p.y - ${s.z.toFixed(1)}); m = 1.0; }`).join('\n') + `\n  return m; }\n`;
}
/** Is (x, z) on a bridge or its approach corridor (kept clear of houses)? */
export const nearBridge = (x, z, pad = 14) => spans().some((s) => Math.abs(z - s.z) < s.w / 2 + pad && x > s.x0 - 920 && x < s.x1 + 920);
const deckY = (x, z) => Math.max(3.4, H(x, z) + 0.25);

export function createBridges() {
  const group = new THREE.Group();
  const deck = new MB({}), struct = new MB({ color: 3 }), lamps = new MB({});
  for (const s of spans()) {
    const step = 10, hw = s.w / 2;
    for (let x = s.x0; x < s.x1; x += step) {
      const y = (deckY(x, s.z) + deckY(x + step, s.z)) / 2, xc = x + step / 2;
      deck.box(xc, y - 0.6, s.z, step + 0.05, 1.2, s.w);
      struct.set('color', 0.42, 0.42, 0.40);
      struct.box(xc, y + 0.45, s.z - hw + 0.25, step + 0.05, 0.9, 0.5);           // parapets
      struct.box(xc, y + 0.45, s.z + hw - 0.25, step + 0.05, 0.9, 0.5);
      struct.box(xc, y + 0.40, s.z, step + 0.05, 0.8, 0.7);                       // median barrier
      struct.set('color', 0.55, 0.56, 0.56);
      struct.box(xc, y + 1.05, s.z - hw + 0.25, step + 0.05, 0.08, 0.12);          // top rails
      struct.box(xc, y + 1.05, s.z + hw - 0.25, step + 0.05, 0.08, 0.12);
      // pontoons below the waterline where it floats, piers where it crosses land
      const ground = H(xc, s.z);
      struct.set('color', 0.20, 0.21, 0.21);
      if (ground < 0) struct.box(xc, y - 2.6, s.z, step + 0.05, 2.8, s.w + 3);
      else if (y - ground > 2.2) for (const dz of [-hw + 3, hw - 3]) struct.box(xc, (y + ground) / 2 - 0.6, s.z + dz, 1.4, y - ground, 1.4);
    }
    // lamp standards on the median, every 60 m, with a head over each carriageway
    for (let x = s.x0 + 30; x < s.x1; x += 60) {
      const y = deckY(x, s.z);
      struct.set('color', 0.30, 0.31, 0.32);
      struct.box(x, y + 5.4, s.z, 0.35, 10, 0.35);
      struct.box(x, y + 10.3, s.z, 0.25, 0.25, 7.5);
      for (const dz of [-3.6, 3.6]) lamps.box(x, y + 10.1, s.z + dz, 0.9, 0.22, 0.45);
    }
  }
  const XA = (spans().find((q) => q.z > 0)?.x0 ?? 0).toFixed(1), XB = (spans().find((q) => q.z < 0)?.x0 ?? 0).toFixed(1);
  const deckMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), {
    frag: /* glsl */ `
      // asphalt with lane lines on top, bare concrete on the sides
      vec3 gn = normalize(vWNrm);
      float top = step(0.7, gn.y);
      float zc = vWPos.z < -1500.0 ? -4000.0 : 1000.0;
      float lz = abs(vWPos.z - zc);
      float px = fwidth(vWPos.z) + 1e-4;
      float edge = smoothstep(0.12 + px, 0.12, abs(lz - (zc > 0.0 ? 13.6 : 10.6))) + smoothstep(0.12 + px, 0.12, abs(lz - 1.4));
      float dash = step(0.5, fract(vWPos.x / 12.0)) * (smoothstep(0.08 + px, 0.08, abs(lz - 5.0)) + smoothstep(0.08 + px, 0.08, abs(lz - 9.0)) * step(10.0, zc));
      float a = 0.07 + 0.03 * vnoise(vWPos.xz * 1.3) + 0.02 * vnoise(vWPos.xz * 0.1);
      vec3 asph = vec3(a) + vec3(0.65, 0.63, 0.58) * clamp(edge + dash * (1.0 - smoothstep(0.12, 0.4, px)), 0.0, 1.0) * mix(1.0, 0.35, smoothstep(0.1, 0.5, px));
      asph *= 1.0 - 0.25 * smoothstep(0.55, 0.8, vnoise(vec2(vWPos.x * 0.05, lz * 1.6)));      // wheel tracks
      vec3 conc = vec3(0.36, 0.36, 0.34) * (0.8 + 0.3 * vnoise(vWPos.xy * vec2(0.3, 2.0)));
      diffuseColor.rgb = mix(conc, asph, top);
      float x0 = zc > 0.0 ? ${XA} : ${XB};
      float lp = abs(fract((vWPos.x - x0 - 30.0) / 60.0 + 0.5) - 0.5) * 60.0;
      float pool = exp(-(lp * lp) / 90.0) * exp(-pow(abs(lz - 3.6) , 2.0) / 40.0) * top;
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.8, 0.55) * uNight * (6.0 * pool + 0.4 * top);
      roughnessFactor = mix(0.85, 0.75, top);
      gAmbOcc = 0.9;`,
    key: 'bridgedeck',
  });
  const structMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
    frag: `diffuseColor.rgb *= 0.85 + 0.3 * vnoise(vWPos.xy * vec2(0.2, 1.5)); diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 1.2, vWPos.y)); gAmbOcc = 0.85;`,
    key: 'bridgestruct',
  });
  const lampMat = patch(new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.5 }), {
    frag: `totalEmissiveRadiance += vec3(1.0, 0.78, 0.5) * uNight * 6.0 * step(normalize(vWNrm).y, -0.5);`,
    key: 'bridgelamp',
  });
  const mDeck = new THREE.Mesh(deck.build(), deckMat), mStruct = new THREE.Mesh(struct.build(), structMat), mLamp = new THREE.Mesh(lamps.build(), lampMat);
  mDeck.receiveShadow = mStruct.receiveShadow = true; mDeck.castShadow = mStruct.castShadow = false;
  group.add(mDeck, mStruct, mLamp);
  return group;
}
