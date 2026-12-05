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
    `  if (abs(p.y - ${s.z.toFixed(1)}) < ${(s.w / 2 + 4).toFixed(1)} && ((p.x > ${(s.x0 - 900).toFixed(1)} && p.x < ${(s.x0 + 20).toFixed(1)}) || (p.x > ${(s.x1 - 20).toFixed(1)} && p.x < ${(s.x1 + VIA.up0 + 90).toFixed(1)}) || (p.x > ${(s.x1 + VIA.dn0 + 50).toFixed(1)} && p.x < ${(s.x1 + 900).toFixed(1)}))) { lz = abs(p.y - ${s.z.toFixed(1)}); m = 1.0; }`).join('\n') + `\n  return m; }\n` +
    // under the viaduct: 0..1, how deep in its shade a point on the ground lies
    `float viaShade(vec2 p){ float k = 0.0;\n` + S.map((s) =>
    `  if (p.x > ${(s.x1 + VIA.up0 + 60).toFixed(1)} && p.x < ${(s.x1 + VIA.dn0 + 80).toFixed(1)}) k = max(k, 1.0 - smoothstep(${(s.w / 2 - 2).toFixed(1)}, ${(s.w / 2 + 6).toFixed(1)}, abs(p.y - ${s.z.toFixed(1)})));`).join('\n') + `\n  return k; }\n`;
}
/** Is (x, z) on a bridge or its approach corridor (kept clear of houses)? */
export const nearBridge = (x, z, pad = 14) => spans().some((s) => Math.abs(z - s.z) < s.w / 2 + pad && x > s.x0 - 920 && x < s.x1 + 920);
const deckY = (x, z) => Math.max(3.4, H(x, z) + 0.25);
// East of the lake the approach used to be painted on the ground, crossing every street of Bellevue (and Medina) at
// grade. It is a viaduct now: up a ramp off the end of the floating span, 7.5 m over the street grid, and back down
// before it runs out. Shared by the deck, its traffic and the ground shader (which keeps the streets under it).
const VIA = { up0: 40, up1: 200, dn0: 760, dn1: 900, h: 7.5 };
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const viaLift = (s, x) => VIA.h * ss(s.x1 + VIA.up0, s.x1 + VIA.up1, x) * (1 - ss(s.x1 + VIA.dn0, s.x1 + VIA.dn1, x));
export const approachY = (s, x) => (x > s.x1 ? H(x, s.z) + 0.25 + viaLift(s, x) : deckY(x, s.z));

// a box whose ends stand at different heights (ya at xa, yb at xb), so a deck on a grade is one smooth slab rather
// than a staircase of level boxes. dy: centre offset from the running height, sy: thickness, cz/sz: across
function slope(mb, xa, xb, ya, yb, dy, sy, cz, sz) {
  const z0 = cz - sz / 2, z1 = cz + sz / 2, a0 = ya + dy - sy / 2, a1 = ya + dy + sy / 2, b0 = yb + dy - sy / 2, b1 = yb + dy + sy / 2;
  mb.quadN([xa, a1, z0], [xb, b1, z0], [xb, b1, z1], [xa, a1, z1], null);       // top
  mb.quadN([xa, a0, z0], [xa, a0, z1], [xb, b0, z1], [xb, b0, z0], null);       // bottom
  mb.quadN([xa, a0, z1], [xb, b0, z1], [xb, b1, z1], [xa, a1, z1], [0, 0, 1]);
  mb.quadN([xa, a0, z0], [xa, a1, z0], [xb, b1, z0], [xb, b0, z0], [0, 0, -1]);
}
export function createBridges() {
  const group = new THREE.Group();
  const deck = new MB({}), struct = new MB({ color: 3 }), lamps = new MB({});
  for (const s of spans()) {
    const step = 10, hw = s.w / 2;
    for (let x = s.x0; x < s.x1 + VIA.dn1; x += step) {
      if (x >= s.x1 && viaLift(s, x) < 0.3 && viaLift(s, x + step) < 0.3) continue;      // on the ground there: painted
      const y = (approachY(s, x) + approachY(s, x + step)) / 2, xc = x + step / 2;
      if (x >= s.x1) {
        // the viaduct climbs with the hill: sloped slabs, and its own piers (below)
        const ya = approachY(s, x), yb = approachY(s, x + step), xa = x, xb = x + step + 0.02;
        slope(deck, xa, xb, ya, yb, -0.6, 1.2, s.z, s.w);
        struct.set('color', 0.42, 0.42, 0.40);
        for (const dz of [-hw + 0.25, hw - 0.25]) slope(struct, xa, xb, ya, yb, 0.45, 0.9, s.z + dz, 0.5);
        slope(struct, xa, xb, ya, yb, 0.40, 0.8, s.z, 0.7);
        struct.set('color', 0.55, 0.56, 0.56);
        for (const dz of [-hw + 0.25, hw - 0.25]) slope(struct, xa, xb, ya, yb, 1.05, 0.08, s.z + dz, 0.12);
        struct.set('color', 0.40, 0.40, 0.38);
        slope(struct, xa, xb, ya, yb, -1.7, 1.0, s.z, s.w - 4);
        if (Math.round(x / step) % 4 === 0 && y - H(xc, s.z) > 3.0) {
          const gl = Math.min(H(xc, s.z - hw + 4), H(xc, s.z + hw - 4)) - 0.5;
          struct.box(xc, y - 2.6, s.z, 1.8, 0.9, s.w - 2);
          for (const dz of [-hw + 6, hw - 6]) struct.box(xc, (y - 3.0 + gl) / 2, s.z + dz, 1.6, y - 3.0 - gl, 1.6);
        }
        continue;
      }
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
    for (let x = s.x0 + 30; x < s.x1 + VIA.dn0; x += 60) {
      if (x >= s.x1 && viaLift(s, x) < 2) continue;
      const y = approachY(s, x);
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
      // lines drawn by coverage: once one is thinner than a pixel it keeps its average brightness (a faint line, as the
      // eye sees a lane marking far off) instead of fading out, which left the deck a blank ribbon from the air
      #define LAA(d, w) (clamp(((w) - (d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * (w) / px + 0.25))
      float edge = LAA(abs(lz - (zc > 0.0 ? 13.6 : 10.6)), 0.12) + LAA(abs(lz - 1.4), 0.12);
      float pxX = fwidth(vWPos.x) + 1e-4;
      float dashOn = mix(step(0.5, fract(vWPos.x / 12.0)), 0.5, smoothstep(2.0, 6.0, pxX));
      float dash = dashOn * (LAA(abs(lz - 5.0), 0.08) + LAA(abs(lz - 9.0), 0.08) * step(10.0, zc));
      float a = 0.07 + 0.03 * vnoise(vWPos.xz * 1.3) + 0.02 * vnoise(vWPos.xz * 0.1);
      vec3 asph = vec3(a) + vec3(0.65, 0.63, 0.58) * clamp(edge + dash, 0.0, 1.0);
      asph *= 1.0 - 0.25 * smoothstep(0.55, 0.8, vnoise(vec2(vWPos.x * 0.05, lz * 1.6)));      // wheel tracks
      vec3 conc = vec3(0.36, 0.36, 0.34) * (0.8 + 0.3 * vnoise(vWPos.xy * vec2(0.3, 2.0)));
      diffuseColor.rgb = mix(conc, asph, top);
      float x0 = zc > 0.0 ? ${XA} : ${XB};
      float lp = abs(fract((vWPos.x - x0 - 30.0) / 60.0 + 0.5) - 0.5) * 60.0;
      float pool = exp(-(lp * lp) / 90.0) * exp(-pow(abs(lz - 3.6) , 2.0) / 40.0) * top;
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.8, 0.55) * uNight * (6.0 * pool + 0.4 * top);
      roughnessFactor = mix(0.85, 0.75, top);
      gAmbOcc = 0.9;`,
    key: 'bridgedeck2',
  });
  const structMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
    frag: /* glsl */ `diffuseColor.rgb *= 0.85 + 0.3 * vnoise(vWPos.xy * vec2(0.2, 1.5)); diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 1.2, vWPos.y));
      // weathered concrete on the land spans: rain off the parapet runs down the fascia in dark streaks, the girder
      // is cast in 10 m pours with a joint between each, and the soffit and the faces under the deck sit in shade
      vec3 sn = normalize(vWNrm);
      float vert = 1.0 - step(0.5, abs(sn.y)), land = step(${(spans()[0]?.x1 ?? 1e9).toFixed(1)}, vWPos.x) + step(vWPos.x, -1e8);
      land = max(land, step(${(spans()[1]?.x1 ?? 1e9).toFixed(1)}, vWPos.x) * step(vWPos.z, -1500.0));
      land *= step(-1500.0, vWPos.z) + step(vWPos.z, -1500.0);
      float jx = abs(fract(vWPos.x / 10.0 + 0.5) - 0.5) * 10.0, jpx = fwidth(vWPos.x) + 1e-3;
      float joint = (1.0 - smoothstep(0.03, 0.03 + jpx, jx)) * (1.0 - smoothstep(0.4, 1.5, jpx));
      float streak = smoothstep(0.45, 0.85, vnoise(vec2(vWPos.x * 1.3, vWPos.y * 0.12) + 3.0)) * (0.6 + 0.4 * vnoise(vWPos.xy * vec2(0.2, 3.0)));
      float pour = 0.9 + 0.2 * hash21(vec2(floor(vWPos.x / 10.0), floor(vWPos.y)));
      diffuseColor.rgb *= mix(1.0, pour * (1.0 - 0.32 * streak) * (1.0 - 0.5 * joint), vert * land);
      diffuseColor.rgb *= mix(1.0, 0.55, step(sn.y, -0.5) * land);
      gAmbOcc = 0.85;`,
    key: 'bridgestruct2',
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

// ---- traffic on the bridges: cars and the odd truck in every lane, each lane its own pace; lights at night ----
const PAINT = [[0.55, 0.56, 0.58], [0.08, 0.08, 0.09], [0.82, 0.82, 0.80], [0.40, 0.06, 0.05], [0.10, 0.17, 0.30], [0.30, 0.31, 0.33], [0.62, 0.60, 0.55], [0.12, 0.22, 0.16]];
export function createBridgeTraffic() {
  const group = new THREE.Group(), cars = [];
  let seed = 7;
  const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const s of spans()) {
    const lanes = s.w > 26 ? [3.2, 7.0, 11.3] : [3.2, 7.8];
    const len = s.x1 - s.x0 + 600;                                // cars run on past the ends, out of sight down the approach
    const yAt = []; for (let x = s.x0 - 300; x <= s.x1 + 300; x += 10) yAt.push(Math.max(3.4, H(x, s.z) + 0.25) * (x >= s.x0 && x <= s.x1 ? 1 : 0) + (x < s.x0 ? H(x, s.z) + 0.05 : 0) + (x > s.x1 ? H(x, s.z) + 0.05 + viaLift(s, x) : 0));
    for (const dir of [-1, 1]) for (const lz of lanes) {
      const speed = (lz < 4 ? 31 : lz < 8 ? 27 : 23) * (0.95 + 0.1 * R());
      const n = Math.floor(len / (45 + 50 * R()));
      for (let k = 0; k < n; k++) {
        const truck = lz > 6 && R() < 0.12;
        cars.push({ s, dir, z: s.z + dir * lz, speed: speed * (truck ? 0.85 : 1), phase: (k + R() * 0.6) / n * len, len, yAt, truck, col: PAINT[Math.floor(R() * PAINT.length)] });
      }
    }
  }
  // a car in one unit box, nose at +x: its side profile (bonnet, raked screen, roof, fastback) carried across the
  // width, wheels in the arches; a truck is a cab and a box trailer. Scaled per instance to real size.
  const toZ = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  const wheel = (cb, x, sx, sy) => { const w = new THREE.CylinderGeometry(1, 1, 1, 12); w.rotateX(Math.PI / 2); for (const z of [-0.47, 0.47]) cb.geo(w, new THREE.Matrix4().makeTranslation(x, sy, z).scale(new THREE.Vector3(sx, sy, 0.1))); };
  const cb = new MB({});
  cb.matrix(toZ);
  cb.prism([[-0.5, 0.13], [0.5, 0.13], [0.5, 0.30], [0.47, 0.40], [0.30, 0.46], [0.12, 0.50], [-0.04, 0.79], [-0.26, 0.81], [-0.42, 0.63], [-0.49, 0.50], [-0.5, 0.38]].map(([x, y]) => [x, y]), -0.46, 0.46, { bottom: true });
  cb.matrix(null);
  for (const x of [-0.31, 0.32]) wheel(cb, x, 0.072, 0.19);
  const carGeo = cb.build();
  const tb = new MB({});
  tb.matrix(toZ);
  tb.prism([[0.27, 0.13], [0.5, 0.13], [0.5, 0.55], [0.45, 0.78], [0.29, 0.80], [0.27, 0.80]], -0.45, 0.45, { bottom: true });
  tb.prism([[-0.5, 0.17], [0.25, 0.17], [0.25, 1.0], [-0.5, 1.0]], -0.5, 0.5, { bottom: true });
  tb.matrix(null);
  for (const x of [-0.42, -0.3, 0.38]) wheel(tb, x, 0.04, 0.15);
  const truckGeo = tb.build();
  const mkMat = (truck) => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.5 }), {
    vertPars: 'varying vec3 vLoc;', vert: 'vLoc = position;', fragPars: 'varying vec3 vLoc;',
    frag: /* glsl */ `
      vec3 Nc = normalize(vWNrm);
      float side = 1.0 - step(0.85, abs(Nc.y));
      ${truck
        ? 'float glass = side * step(0.5, vLoc.y) * step(vLoc.y, 0.74) * step(0.29, vLoc.x) * step(abs(vLoc.z), 0.452);'
        : 'float glass = side * step(0.505, vLoc.y) * step(vLoc.y, 0.78) * step(vLoc.x, 0.13) * step(-0.47, vLoc.x) * (1.0 - step(0.95, fract((vLoc.x + 0.47) / 0.3) ) * step(abs(vLoc.z), 0.44));'}
      float tyre = step(abs(vLoc.z), 0.53) * step(0.455, abs(vLoc.z)) * step(vLoc.y, 0.38);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), tyre);
      ${truck ? 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.78, 0.76), step(vLoc.x, 0.26) * step(0.18, vLoc.y));' : ''}
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.025, 0.03, 0.035), glass);
      diffuseColor.rgb *= 1.0 - 0.5 * (1.0 - smoothstep(0.13, 0.17, vLoc.y)) * (1.0 - tyre);       // sills and bumpers darker
      roughnessFactor = mix(roughnessFactor, 0.04, glass); metalnessFactor = mix(metalnessFactor, 0.2, glass + tyre);
      float lampsF = step(0.27, vLoc.y) * step(vLoc.y, 0.37) * step(0.24, abs(vLoc.z)) * step(abs(vLoc.z), 0.44);
      float lampsR = step(${truck ? '0.2' : '0.36'}, vLoc.y) * step(vLoc.y, ${truck ? '0.3' : '0.47'}) * step(0.22, abs(vLoc.z));
      float head = step(0.49, vLoc.x) * lampsF, tail = step(vLoc.x, -0.49) * lampsR;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.8, 0.78), head);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.03, 0.02), tail);
      totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * head * (0.2 + 6.0 * uNight) + vec3(1.0, 0.08, 0.04) * tail * (0.2 + 3.0 * uNight);`,
    key: truck ? 'bridgetrucks' : 'bridgecars2',
  });
  const nTruck = cars.filter((c) => c.truck).length;
  const imC = new THREE.InstancedMesh(carGeo, mkMat(false), cars.length - nTruck), imT = new THREE.InstancedMesh(truckGeo, mkMat(true), Math.max(nTruck, 1));
  imT.count = nTruck;
  const c = new THREE.Color();
  let ic = 0, it = 0;
  for (const cr of cars) { cr.im = cr.truck ? imT : imC; cr.idx = cr.truck ? it++ : ic++; cr.im.setColorAt(cr.idx, c.setRGB(cr.col[0], cr.col[1], cr.col[2])); }
  for (const im of [imC, imT]) { im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; group.add(im); }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const qa = new THREE.Quaternion().setFromAxisAngle(up, 0), qb = new THREE.Quaternion().setFromAxisAngle(up, Math.PI);
  return {
    group,
    update(t) {
      cars.forEach((cr, i) => {
        const d = ((cr.phase + t * cr.speed) % cr.len + cr.len) % cr.len;
        const x = cr.dir > 0 ? cr.s.x0 - 300 + d : cr.s.x1 + 300 - d;
        const fi = (x - (cr.s.x0 - 300)) / 10, i0 = Math.max(0, Math.min(cr.yAt.length - 2, Math.floor(fi))), f = fi - i0;
        const y = cr.yAt[i0] * (1 - f) + cr.yAt[i0 + 1] * f;
        if (cr.truck) sv.set(12, 3.8, 2.5); else sv.set(4.6, 1.75, 1.85);
        m.compose(v.set(x, y + 0.05, cr.z), cr.dir > 0 ? qa : qb, sv); cr.im.setMatrixAt(cr.idx, m);
      });
      imC.instanceMatrix.needsUpdate = true; imT.instanceMatrix.needsUpdate = true;
    },
  };
}
