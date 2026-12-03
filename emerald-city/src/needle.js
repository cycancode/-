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
  const painted = (color, rough, key) => patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, side: THREE.DoubleSide, vertexColors: true }), { uniforms: U2, fragPars: 'uniform float uBaseY;', frag: flood, key });
  const M = {
    needle_white: painted(0xe9e7e0, 0.46, 'nwhite'), needle_core: painted(0xcfd0cc, 0.55, 'ncore'), needle_roof: painted(0xe4e1d8, 0.5, 'nroof'), needle_concrete: painted(0x8d8b86, 0.85, 'nconc'),
    needle_dark: patch(new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide, vertexColors: true })),
    needle_glass: patch(new THREE.MeshStandardMaterial({ color: 0x4a5c66, roughness: 0.07, metalness: 0.9, side: THREE.DoubleSide, vertexColors: true, transparent: true }), {
      frag: `float wn = 0.6 + 0.4 * vnoise(vec2(atan(vWPos.z - ${NEEDLE.z.toFixed(1)}, vWPos.x - ${NEEDLE.x.toFixed(1)}) * 20.0, vWPos.y * 0.4)); totalEmissiveRadiance += vec3(1.0, 0.80, 0.50) * wn * (uNight * 1.1 + 0.02);`, key: 'nglass' }),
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
