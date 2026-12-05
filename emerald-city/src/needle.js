// The Space Needle, modelled from its real proportions (184 m): three pairs of
// hourglass legs, hex core, SkyLine level, halo, saucer with sunburst fins, spire.
import * as THREE from 'three';
import { MB, curve } from './util.js';
import { H, NEEDLE, addCollider } from './world.js';
import { patch } from './atmosphere.js';
import ASSETS from './assets.gen.js';
import { parseGLB, mergeByMaterial } from './glb.js';

// As-built dimensions of the Blender model (blender/needle.py), in metres above the plaza.
// Filled in from the modeller's report; the lights, elevators and colliders hang off these.
export const NEEDLE_DIMS = { rimR: 20.53, rimY: 152.12, haloR: 21.03, haloY: 151.85, roofY: 162.6, crowY: 172.2, tipY: 184.0, railR: 2.60, railAz: [Math.PI * 5 / 6, Math.PI * 3 / 2, Math.PI / 6], travel: [1.0, 147.5], cabYaw: 0, deckR: 16.3 };

function createNeedleGLB(base) {
  const G = parseGLB(ASSETS.needle), D = NEEDLE_DIMS, group = new THREE.Group();
  const U2 = { uBaseY: { value: base } };
  const flood = /* glsl */ `
      float hh = vWPos.y - uBaseY;
      float fl = 1.5 * exp(-hh / 55.0) + 0.9 * smoothstep(118.0, 150.0, hh) * (1.0 - smoothstep(154.5, 157.0, hh)) + 0.5 * smoothstep(160.0, 172.0, hh);
      // plaza projectors aim up the three legs: light pools on the legs and falls off into the shadow between them;
      // only a faint wash of city glow reaches the shaft halfway up, so the saucer floats lit above a darker stem
      float az = atan(vWPos.z - ${NEEDLE.z.toFixed(1)}, vWPos.x - ${NEEDLE.x.toFixed(1)});
      float aim = mix(0.35 + 0.65 * pow(abs(cos(az * 1.5)), 6.0), 1.0, smoothstep(110.0, 140.0, hh));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.90, 0.74) * (fl * aim * 1.25 + 0.06) * uNight * 0.78 * (0.6 + 0.4 * max(-normalize(vWNrm).y, 0.0) + 0.4 * abs(normalize(vWNrm).x));`;
  // COLOR_0 carries baked ambient occlusion (rgb) and an opacity hint for the clear deck glass (a)
  const painted = (color, rough, key, pre = '') => patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, side: THREE.DoubleSide, vertexColors: true }), { uniforms: U2, fragPars: 'uniform float uBaseY;', frag: pre + flood, key });
  // the leg footings and the pavilion plinth are board-formed concrete: the imprint of each 30 cm form board, a tone
  // per board, tie holes in a grid, rain streaks run down from the top edge and a band of grime where it meets the plaza
  const boardForm = /* glsl */ `
      {
        vec3 cn = normalize(vWNrm);
        float side = 1.0 - smoothstep(0.4, 0.7, abs(cn.y));
        vec2 tg = normalize(vec2(-cn.z, cn.x) + 1e-5);
        float u = dot(vWPos.xz, tg), v = vWPos.y - uBaseY;
        float bi = floor(v / 0.3), bf = fract(v / 0.3);
        float seg = floor(u / 2.4 + fract(bi * 0.37));
        float bh = fract(sin(dot(vec2(bi, seg), vec2(12.9898, 78.233))) * 43758.5453);
        float fwB = fwidth(v / 0.3);
        float seam = (1.0 - smoothstep(0.0, 0.04 + fwB, bf)) * (1.0 - smoothstep(0.25, 0.6, fwB));
        float grain = vnoise(vec2(u * 9.0, v * 1.2 + bi * 3.1));
        vec2 th = fract(vec2(u / 0.6, v / 0.9) + 0.5) - 0.5;
        float tie = (1.0 - smoothstep(0.03, 0.045, length(th * vec2(0.6, 0.9)))) * (1.0 - smoothstep(0.02, 0.05, fwidth(u)));
        float streak = smoothstep(0.45, 0.8, vnoise(vec2(u * 3.5, 0.0))) * smoothstep(0.0, 1.2, v) * (0.6 + 0.4 * vnoise(vec2(u * 3.5, v * 0.8)));
        float grime = 1.0 - smoothstep(0.0, 0.35, v);
        float lip = smoothstep(0.04, 0.1, bf) * (1.0 - smoothstep(0.1, 0.18, bf)) * (1.0 - smoothstep(0.25, 0.6, fwB));
        float tone = (0.86 + 0.22 * bh) * (0.92 + 0.14 * grain) * (1.0 - 0.45 * seam) * (1.0 + 0.10 * lip) * (1.0 - 0.7 * tie) * (1.0 - 0.18 * streak) * (1.0 - 0.3 * grime);
        float top = 1.0 - side;
        float agg = smoothstep(0.62, 0.8, vnoise(vWPos.xz * 23.0)) * (1.0 - smoothstep(0.01, 0.04, fwidth(vWPos.x)));
        diffuseColor.rgb *= mix(tone, 0.9 + 0.12 * vnoise(vWPos.xz * 1.7) - 0.12 * agg, top);
        roughnessFactor = min(1.0, roughnessFactor + 0.08 * seam);
      }`;
  const M = {
    needle_white: painted(0xe9e7e0, 0.46, 'nwhite'), needle_core: painted(0xcfd0cc, 0.55, 'ncore'), needle_roof: painted(0xe4e1d8, 0.5, 'nroof'), needle_concrete: painted(0x8d8b86, 0.85, 'nconc2', boardForm),
    needle_dark: patch(new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide, vertexColors: true })),
    needle_glass: patch(new THREE.MeshStandardMaterial({ color: 0x4a5c66, roughness: 0.07, metalness: 0.9, side: THREE.DoubleSide, vertexColors: true, transparent: true }), {
      uniforms: U2, fragPars: 'uniform float uBaseY;', key: 'nglass2',
      frag: /* glsl */ `
      float wn = 0.6 + 0.4 * vnoise(vec2(atan(vWPos.z - ${NEEDLE.z.toFixed(1)}, vWPos.x - ${NEEDLE.x.toFixed(1)}) * 20.0, vWPos.y * 0.4));
      float hhG = vWPos.y - uBaseY;
      // the three enclosed glass rooms (heights from the model): the pavilion at the foot, the SkyLine level, and the
      // restaurant ring under the saucer's rim, and the indoor observation level inside the open-air ring above it.
      // A ray from the eye is carried on through the glass to the room's floor, ceiling, core or far wall, so the glass
      // shows a lit interior that shifts with parallax instead of a flat black band.
      vec2 cN = vec2(${NEEDLE.x.toFixed(1)}, ${NEEDLE.z.toFixed(1)});
      float rG = length(vWPos.xz - cN);
      bool deck = hhG > 100.0, obs = hhG > 158.3 && hhG < 162.4 && rG < 17.5;
      bool inRoom = hhG < 5.8 || (hhG > 30.2 && hhG < 33.8) || (hhG > 152.3 && hhG < 156.2) || obs;
      float yF = uBaseY + (obs ? 158.5 : deck ? 152.5 : hhG > 20.0 ? 30.5 : 0.45);
      float yC = uBaseY + (obs ? 162.1 : deck ? 156.0 : hhG > 20.0 ? 33.6 : 5.5);
      float rIn = obs ? 12.8 : deck ? 15.2 : hhG > 20.0 ? 14.8 : 14.0;
      vec3 rd = normalize(vWPos - cameraPosition);
      // the open-air barrier glass hides the indoor glazing behind it (it writes depth first), so on the barrier the
      // ray is carried on to that inner wall and the room is entered from there
      vec3 P0 = vWPos; float barK = 1.0;
      bool bar = obs && rG >= 13.5;
      if (bar) {
        vec2 ob = vWPos.xz - cN; float ab = max(dot(rd.xz, rd.xz), 1e-6), bb = dot(ob, rd.xz);
        float db = bb * bb - ab * (dot(ob, ob) - 158.8), tW = db > 0.0 ? (-bb - sqrt(db)) / ab : -1.0;
        P0 = vWPos + rd * max(tW, 0.0);
        float yy = P0.y - uBaseY;
        barK = (tW > 0.0 && yy > 158.5 && yy < 162.0) ? 0.8 : 0.0;
      }
      float tH = rd.y > 0.0 ? (yC - P0.y) / max(rd.y, 1e-4) : (yF - P0.y) / min(rd.y, -1e-4);
      // where the ray meets the core (r 3.3) or leaves the room through the far glass
      vec2 o = P0.xz - cN, d2 = rd.xz; float a2 = max(dot(d2, d2), 1e-6), b2 = dot(o, d2);
      float discC = b2 * b2 - a2 * (dot(o, o) - 10.9), tCore = discC > 0.0 ? (-b2 - sqrt(discC)) / a2 : 1e9;
      float discO = b2 * b2 - a2 * (dot(o, o) - rIn * rIn - 2.0), tOut = discO > 0.0 ? (-b2 + sqrt(discO)) / a2 : 1e9;
      tCore = tCore > 0.05 ? tCore : 1e9;
      // the gift shop: a ring of waist-to-head-high shelving partway in (pavilion only)
      float discS = b2 * b2 - a2 * (dot(o, o) - 72.0), tS = discS > 0.0 ? (-b2 - sqrt(discS)) / a2 : 1e9;
      float yS = P0.y + rd.y * tS;
      tS = (hhG < 6.0 && tS > 0.05 && yS < yF + 1.9 && yS > yF) ? tS : 1e9;
      float tHit = min(min(tH, tS), min(tCore, tOut));
      vec3 q = P0 + rd * tHit;
      vec3 room;
      if (tHit == tS) {
        float sa = atan(q.z - cN.y, q.x - cN.x) * 8.49;
        float sh = fract((q.y - yF) / 0.45);
        vec2 pc = vec2(floor(sa * 6.0), floor((q.y - yF) / 0.45));
        float ph = fract(sin(dot(pc, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 prod = mix(vec3(0.55, 0.18, 0.12), vec3(0.15, 0.32, 0.55), step(0.5, ph));
        prod = mix(prod, vec3(0.75, 0.70, 0.60), step(0.78, ph));
        prod = mix(prod, vec3(0.42, 0.40, 0.37), 0.45);
        room = mix(prod * (0.35 + 0.25 * fract(sa * 6.0)), vec3(0.42, 0.40, 0.37), step(0.82, sh)) * 0.6;
        room *= 1.0 - 0.6 * step(0.92, fract(sa));
      } else if (tHit == tCore) {
        float cl = smoothstep(yF, yC, q.y);
        room = vec3(0.62, 0.60, 0.56) * (0.18 + 0.12 * cl) + vec3(1.0, 0.85, 0.6) * 0.25 * smoothstep(yC - 0.6, yC - 0.1, q.y);
      } else if (tHit == tOut) {
        // out through the far glass: the day sky, or at night the dark city with a few warm points
        room = mix(vec3(0.35, 0.42, 0.50) * (0.55 + 0.45 * smoothstep(-0.2, 0.3, rd.y)), vec3(0.02, 0.022, 0.03), uNight);
      } else if (rd.y > 0.0) {
        vec2 lg = fract(q.xz / 2.6) - 0.5;
        float lamp = 1.0 - smoothstep(0.07, 0.11, length(lg));
        float rr = length(q.xz - cN);
        float cove = smoothstep(rIn - 1.6, rIn - 0.4, rr);
        room = vec3(0.30, 0.29, 0.27) * (0.35 + 0.3 * cove) + vec3(1.0, 0.86, 0.62) * (lamp * 2.6 + cove * 0.35);
      } else {
        // polished stone floor with the lamps mirrored faintly in it, and low display tables laid out in rings
        vec2 lg = fract(q.xz / 2.6) - 0.5;
        float refl = (1.0 - smoothstep(0.05, 0.16, length(lg))) * 0.35;
        float rr = length(q.xz - cN), ang = atan(q.z - cN.y, q.x - cN.x);
        float ring = step(0.35, fract(rr / 3.4)) * step(fract(rr / 3.4), 0.75);
        float seg = step(0.3, fract(ang * 9.0 / 6.2832 + floor(rr / 3.4) * 0.37));
        float tbl = (hhG < 6.0 ? 0.0 : 1.0) * ring * seg * step(5.0, rr) * step(rr, rIn - 2.0);
        room = mix(vec3(0.20, 0.19, 0.175), vec3(0.05, 0.045, 0.04), tbl) + vec3(1.0, 0.86, 0.62) * refl * (1.0 - tbl);
        room += vec3(0.9, 0.7, 0.45) * tbl * 0.12 * step(0.6, fract(ang * 37.0));
      }
      // farther in, the room dims
      room *= 0.55 + 0.45 * exp(-tHit / 18.0);
      float fres = pow(1.0 - abs(dot(rd, normalize(vWNrm))), 4.0);
      float roomK = (1.0 - fres) * barK * (inRoom && tHit > 0.0 && tHit < 1e8 ? 1.0 : 0.0);
      // lamps and surfaces read warm at night, when nothing outside cools them
      room *= mix(vec3(1.0), vec3(1.12, 0.92, 0.70), uNight);
      totalEmissiveRadiance += mix(vec3(1.0, 0.80, 0.50) * wn * (uNight * 1.1 + 0.02), room * (0.75 + uNight * 0.6), roomK);
      diffuseColor.a = mix(diffuseColor.a, 1.0, roomK * 0.5);`,
    }),
    needle_gold: patch(new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.3, metalness: 0.85, vertexColors: true }), { frag: `totalEmissiveRadiance += vec3(1.0, 0.85, 0.55) * (0.05 + uNight * 0.6);`, key: 'ngold' }),
    needle_light: patch(new THREE.MeshBasicMaterial({ color: 0xfff2d8 })),
  };
  const hasAO = (g) => !!g.attributes.color;
  for (const [name, { geometry }] of mergeByMaterial(G, (n) => !G.nodes.some((e) => /^elevator/i.test(e.name) && G.under(n, e)))) {
    const m = new THREE.Mesh(geometry, M[name] || M.needle_white); void hasAO;
    m.castShadow = name !== 'needle_light'; m.receiveShadow = name !== 'needle_glass' && name !== 'needle_light'; group.add(m);
  }
  // one cab in the file, three on the tower
  const cabNode = G.nodes.find((n) => /^elevator/i.test(n.name)), elevators = [];
  if (cabNode) {
    const parts = [...mergeByMaterial(G, (n) => G.under(n, cabNode), (n) => new THREE.Matrix4().copy(cabNode.world).invert().multiply(n.world))];
    for (let k = 0; k < 3; k++) {
      const e = new THREE.Group(), a = D.railAz[k];
      for (const [name, { geometry }] of parts) { const m = new THREE.Mesh(geometry, M[name] || M.needle_gold); m.castShadow = true; e.add(m); }
      e.position.set(Math.cos(a) * D.railR, 50, Math.sin(a) * D.railR); e.rotation.y = -a + D.cabYaw;
      group.add(e); elevators.push(e);
    }
  }
  group.position.set(NEEDLE.x, base, NEEDLE.z);
  addCollider(NEEDLE.x - D.deckR, NEEDLE.z - D.deckR, NEEDLE.x + D.deckR, NEEDLE.z + D.deckR, base + D.roofY);
  const lights = [];
  for (let i = 0; i < 48; i++) { const a = (i + 0.5) / 48 * Math.PI * 2; lights.push({ p: [NEEDLE.x + Math.cos(a) * D.rimR, base + D.rimY + 0.15, NEEDLE.z + Math.sin(a) * D.rimR], c: [1.0, 0.86, 0.62], s: 1.5 }); }
  lights.push({ p: [NEEDLE.x, base + D.tipY + 0.2, NEEDLE.z], c: [1.0, 0.25, 0.2], s: 7, blink: 1 }, { p: [NEEDLE.x, base + D.crowY, NEEDLE.z], c: [1.0, 0.95, 0.9], s: 4 });
  const update = (t) => { for (let k = 0; k < elevators.length; k++) { const ph = (t * 0.035 + k * 0.37) % 1, tri = ph < 0.5 ? ph * 2 : 2 - ph * 2; elevators[k].position.y = D.travel[0] + (tri * tri * (3 - 2 * tri)) * (D.travel[1] - D.travel[0]); } };
  return { group, update, lights, base };
}

export function createNeedle() {
  const base = H(NEEDLE.x, NEEDLE.z);
  if (ASSETS.needle) return createNeedleGLB(base);
  const mb = new MB({ color: 3 });
  const gl = new MB();
  const WHITE = [0.90, 0.89, 0.85], CORE = [0.70, 0.71, 0.70], ROOF = [0.88, 0.86, 0.80], DARK = [0.30, 0.31, 0.32];
  const col = (c) => mb.set('color', ...c);

  // ---- legs ----
  const legR = curve([[0, 19.5], [28, 13.6], [58, 8.9], [88, 5.9], [112, 4.7], [128, 5.6], [141, 8.6], [149, 13.2], [153, 17.8]]);
  const legGap = curve([[0, 2.9], [60, 1.9], [112, 1.15], [140, 1.5], [153, 2.3]]);
  const legDepth = curve([[0, 2.9], [50, 2.0], [112, 1.25], [153, 1.0]]);
  const legWidth = curve([[0, 1.05], [112, 0.7], [153, 0.6]]);
  col(WHITE);
  for (let k = 0; k < 3; k++) {
    const phi = Math.PI / 2 + k * Math.PI * 2 / 3;
    const er = [Math.cos(phi), 0, Math.sin(phi)], et = [-Math.sin(phi), 0, Math.cos(phi)];
    for (const s of [-1, 1]) {
      const frames = [];
      for (let y = -1; y <= 153.01; y += 3.5) {
        const yy = Math.min(y, 153), r = legR(yy), g = legGap(yy) * s;
        frames.push({ p: [er[0] * r + et[0] * g, yy, er[2] * r + et[2] * g], r: er, u: et, w: legDepth(yy), h: legWidth(yy) });
      }
      mb.sweep(frames);
    }
    // web plates tying each pair together
    for (const y of [12, 26, 44, 62, 80, 98, 121, 134, 146]) {
      const r = legR(y), g = legGap(y);
      mb.matrix(new THREE.Matrix4().makeRotationY(-phi).setPosition(er[0] * r, y, er[2] * r));
      mb.box(0, 0, 0, legDepth(y) * 0.7, 1.1, g * 2);
      mb.matrix(null);
    }
    // footings
    col(DARK);
    mb.matrix(new THREE.Matrix4().makeRotationY(-phi).setPosition(er[0] * 19.6, 0.4, er[2] * 19.6));
    mb.box(0, 0, 0, 5.2, 1.6, 9.4);
    mb.matrix(null);
    col(WHITE);
  }
  // ---- bracing rings and spokes ----
  for (const y of [18, 44, 62, 80, 98, 124, 138]) {
    const pts = [];
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) {
      const phi = Math.PI / 2 + k * Math.PI * 2 / 3, r = legR(y) - legDepth(y) * 0.3, g = legGap(y) * s;
      pts.push([Math.cos(phi) * r - Math.sin(phi) * g, y, Math.sin(phi) * r + Math.cos(phi) * g]);
    }
    for (let i = 0; i < 6; i++) {
      mb.tube(pts[i], pts[(i + 1) % 6], 0.2, 6);
      const l = Math.hypot(pts[i][0], pts[i][2]);
      mb.tube(pts[i], [pts[i][0] / l * 3.0, y, pts[i][2] / l * 3.0], 0.16, 5);
    }
  }
  // ---- core ----
  col(CORE);
  mb.lathe([[3.1, -1], [3.1, 140]], 6, { flat: true });
  for (let y = 6; y < 138; y += 6) mb.lathe([[3.1, y - 0.25], [3.4, y - 0.25], [3.4, y + 0.25], [3.1, y + 0.25]], 6, { flat: true });
  col(DARK);
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + Math.PI / 3 + k * Math.PI * 2 / 3;
    mb.tube([Math.cos(a) * 3.5, 0, Math.sin(a) * 3.5], [Math.cos(a) * 3.5, 142, Math.sin(a) * 3.5], 0.22, 5);
  }
  // ---- SkyLine level ----
  col(WHITE);
  mb.lathe([[3.2, 29.5], [15.2, 29.5], [15.4, 29.8], [15.4, 30.5], [3.2, 30.5]], 48);
  mb.lathe([[15.2, 30.5], [15.2, 31.7], [15.0, 31.7], [15.0, 30.5]], 48);
  // ---- base pavilion ----
  gl.lathe([[14.2, 0.2], [14.2, 6.4]], 40);
  mb.lathe([[3, 6.4], [15.6, 6.4], [15.9, 6.7], [15.9, 7.3], [3, 7.5]], 40);
  for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2; mb.tube([Math.cos(a) * 14.3, 0, Math.sin(a) * 14.3], [Math.cos(a) * 14.3, 6.4, Math.sin(a) * 14.3], 0.09, 4); }

  // ---- top house ----
  const SEG = 72;
  col(WHITE);
  mb.lathe([[3.3, 136], [4.6, 139], [7.0, 143.2], [11.4, 147.8], [16.6, 151.4], [20.4, 153.05]], SEG);     // underside bowl
  mb.lathe([[20.4, 153.05], [21.1, 153.5], [21.1, 154.25]], SEG);                                         // rim edge
  mb.lathe([[21.1, 154.25], [19.5, 154.95], [16.3, 155.95], [15.7, 156.15]], SEG);                        // disc top
  mb.lathe([[15.7, 156.15], [15.7, 157.0], [15.5, 157.0], [15.5, 156.2], [13.85, 156.2]], SEG);           // deck parapet + floor
  gl.lathe([[13.85, 156.2], [13.25, 160.95]], SEG);                                                       // slanted observation glazing
  col(ROOF);
  mb.lathe([[13.25, 160.95], [14.1, 161.05], [14.2, 161.55]], SEG);
  mb.lathe([[14.2, 161.55], [12.3, 162.65], [8.6, 164.6], [4.6, 166.0], [2.4, 166.8]], SEG);
  col(WHITE);
  mb.lathe([[2.4, 166.8], [2.1, 170.6], [1.0, 171.6], [0.48, 172.2], [0.34, 181], [0.10, 184]], 16);
  mb.lathe([[1.5, 174], [1.5, 174.3], [0.4, 174.3]], 12);
  // glazing mullions
  for (let i = 0; i < 48; i++) {
    const a = i / 48 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    mb.tube([c * 13.9, 156.2, s * 13.9], [c * 13.3, 160.95, s * 13.3], 0.07, 4);
  }
  // sunburst fins on the disc + ribs under the bowl
  for (let i = 0; i < 96; i++) {
    const a = i / 96 * Math.PI * 2;
    mb.matrix(new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().makeRotationZ(-0.30)).setPosition(Math.cos(a) * 18.5, 155.45, Math.sin(a) * 18.5));
    mb.box(0, 0, 0, 4.9, 0.34, 0.14);
  }
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2 + 0.13, c = Math.cos(a), s = Math.sin(a);
    mb.matrix(null);
    mb.tube([c * 7.0, 143.0, s * 7.0], [c * 20.3, 152.85, s * 20.3], 0.16, 4);
  }
  mb.matrix(null);
  // halo
  const halo = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8 * Math.PI * 2; halo.push([23.4 + Math.cos(t) * 0.26, 152.0 + Math.sin(t) * 0.26]); }
  mb.lathe(halo, SEG);
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    mb.tube([c * 21.0, 153.6, s * 21.0], [c * 23.4, 152.0, s * 23.4], 0.09, 4);
  }

  const U2 = { uBaseY: { value: base } };
  const white = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.0, side: THREE.DoubleSide }), {
    uniforms: U2, fragPars: 'uniform float uBaseY;',
    frag: /* glsl */ `
      float hh = vWPos.y - uBaseY;
      diffuseColor.rgb *= 0.93 + 0.10 * vnoise(vec2(atan(vWPos.z - ${NEEDLE.z.toFixed(1)}, vWPos.x - ${NEEDLE.x.toFixed(1)}) * 14.0, hh * 0.35));
      // floodlights from the plaza and uplights under the saucer
      float flood = 1.5 * exp(-hh / 55.0) + 0.9 * smoothstep(118.0, 150.0, hh) * (1.0 - smoothstep(154.5, 157.0, hh)) + 0.5 * smoothstep(160.0, 172.0, hh);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.90, 0.74) * flood * uNight * 0.42 * (0.6 + 0.4 * max(-normalize(vWNrm).y, 0.0) + 0.4 * abs(normalize(vWNrm).x));
    `,
  });
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0x35444c, roughness: 0.08, metalness: 0.9, side: THREE.DoubleSide }), {
    frag: /* glsl */ `
      float cellA = atan(vWPos.z - ${NEEDLE.z.toFixed(1)}, vWPos.x - ${NEEDLE.x.toFixed(1)});
      float wn = 0.6 + 0.4 * vnoise(vec2(cellA * 20.0, vWPos.y * 0.4));
      totalEmissiveRadiance += vec3(1.0, 0.80, 0.50) * wn * (uNight * 1.1 + 0.02);
    `,
  });
  const group = new THREE.Group();
  const m1 = new THREE.Mesh(mb.build(), white), m2 = new THREE.Mesh(gl.build(), glass);
  m1.castShadow = m1.receiveShadow = true; m2.castShadow = true;
  group.add(m1, m2);

  // elevators riding the core
  const elevMat = patch(new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.3, metalness: 0.8 }), {
    frag: `totalEmissiveRadiance += vec3(1.0, 0.85, 0.55) * (0.15 + uNight * 2.0) * step(0.2, fract(vWPos.y * 0.5));`,
  });
  const elevGeo = new THREE.CapsuleGeometry(1.1, 2.0, 4, 10);
  const elevators = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + Math.PI / 3 + k * Math.PI * 2 / 3;
    const e = new THREE.Mesh(elevGeo, elevMat);
    e.position.set(Math.cos(a) * 4.6, 50, Math.sin(a) * 4.6); e.castShadow = true;
    group.add(e); elevators.push(e);
  }
  group.position.set(NEEDLE.x, base, NEEDLE.z);
  addCollider(NEEDLE.x - 15, NEEDLE.z - 15, NEEDLE.x + 15, NEEDLE.z + 15, base + 166.5);

  const lights = [];
  for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2; lights.push({ p: [NEEDLE.x + Math.cos(a) * 21.3, base + 153.9, NEEDLE.z + Math.sin(a) * 21.3], c: [1.0, 0.82, 0.55], s: 2.2 }); }
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; lights.push({ p: [NEEDLE.x + Math.cos(a) * 23.6, base + 152.0, NEEDLE.z + Math.sin(a) * 23.6], c: [1.0, 0.95, 0.85], s: 1.4 }); }
  lights.push({ p: [NEEDLE.x, base + 184.6, NEEDLE.z], c: [1.0, 0.25, 0.2], s: 7, blink: 1 });
  lights.push({ p: [NEEDLE.x, base + 174.6, NEEDLE.z], c: [1.0, 0.95, 0.9], s: 4 });

  const update = (t) => {
    for (let k = 0; k < 3; k++) {
      const ph = (t * 0.035 + k * 0.37) % 1;
      const tri = ph < 0.5 ? ph * 2 : 2 - ph * 2;
      elevators[k].position.y = 9 + (tri * tri * (3 - 2 * tri)) * 128;
    }
  };
  return { group, update, lights, base };
}
