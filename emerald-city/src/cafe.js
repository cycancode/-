// Pudding's Boba: a small pavilion on the waterfront promenade that you can actually walk into. Glass front, a
// counter with a barista behind it, a menu board, tables, pendant lamps. It is the one real interior in the city.
import * as THREE from 'three';
import { H, addCollider, SHOPS } from './world.js';
import { patch } from './atmosphere.js';
import { MB } from './util.js';

function board(lines, w, h, bg, fg, accent) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  lines.forEach((l) => { g.font = l.font; g.fillStyle = l.accent ? accent : fg; g.textAlign = l.align || 'left'; g.textBaseline = 'middle'; g.fillText(l.text, l.x, l.y); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

const v3 = (c) => `vec3(${c.map((x) => x.toFixed(3)).join(', ')})`;
// what each shop on the promenade sells, and in what colours (positions come from SHOPS in world.js)
const THEMES = [
  { sign: "PUDDING'S BOBA", signBg: '#0c1e1b', signFg: '#ffd66b', paint: [0.045, 0.11, 0.095], tileA: [0.74, 0.70, 0.60], tileB: [0.10, 0.22, 0.20], dado: [0.07, 0.24, 0.20],
    goods: [[0.93, 0.78, 0.62], [0.55, 0.36, 0.22], [0.80, 0.62, 0.86], [0.62, 0.84, 0.60], [0.96, 0.70, 0.30], [0.95, 0.60, 0.66]], item: [0.13, 0.2, 0.13], n: 26, pitch: 0.52,
    head: 'TODAY', menu: ['BROWN SUGAR BOBA  5', 'TARO SLUSH  6', 'OAT MATCHA  6', 'MANGO GREEN TEA  5', 'EGG TARTS  3', 'DRAGONS DRINK FREE'] },
  { sign: 'EMERALD BOOKS', signBg: '#24100f', signFg: '#f1e2c4', paint: [0.15, 0.045, 0.045], tileA: [0.70, 0.64, 0.52], tileB: [0.30, 0.10, 0.08], dado: [0.20, 0.12, 0.07],
    goods: [[0.55, 0.12, 0.10], [0.10, 0.25, 0.42], [0.80, 0.70, 0.45], [0.12, 0.34, 0.22], [0.75, 0.40, 0.12], [0.30, 0.22, 0.40], [0.85, 0.82, 0.74]], item: [0.2, 0.27, 0.05], n: 150, pitch: 0.09,
    head: 'STAFF PICKS', menu: ['A FIELD GUIDE TO SASQUATCH  18', 'RAIN: A LOCAL HISTORY  22', 'FLOATPLANES FOR BEGINNERS  25', 'THE NEEDLE AT SIXTY  30', 'BOBA: A MEMOIR  16', 'DRAGONS READ FREE'] },
  { sign: 'RAINIER RECORDS', signBg: '#0b1022', signFg: '#ff8a5c', paint: [0.04, 0.055, 0.14], tileA: [0.82, 0.82, 0.80], tileB: [0.05, 0.05, 0.06], dado: [0.62, 0.42, 0.08],
    goods: [[0.90, 0.30, 0.20], [0.15, 0.55, 0.60], [0.95, 0.80, 0.25], [0.60, 0.25, 0.60], [0.10, 0.12, 0.16], [0.92, 0.90, 0.85], [0.25, 0.60, 0.30]], item: [0.03, 0.31, 0.31], n: 44, pitch: 0.31,
    head: 'NEW IN', menu: ['GRUNGE IS NOT DEAD (LP)  28', 'FERRY HORN AMBIENT  21', 'SOUNDS OF THE SOUND  24', 'SPACE NEEDLE LOUNGE  26', 'RAIN TAPES VOL. 9  19', 'DRAGONS LISTEN FREE'] },
];

/** The warm room light, shared: it sits in whichever shop the player is nearest to. */
export const shopLight = new THREE.PointLight(0xffd9a6, 13, 13, 1.6);
const lampSpots = [];
export function updateShopLight(pos) {
  let best = null, bd = 1e9; for (const l of lampSpots) { const d = Math.hypot(pos.x - l.x, pos.z - l.z); if (d < bd) { bd = d; best = l; } }
  if (best) { shopLight.position.copy(best); shopLight.visible = bd < 160; }
}

export function createShops(glows) { const g = new THREE.Group(); SHOPS.forEach((at, i) => g.add(createShop(glows, at, THEMES[i % THEMES.length]))); g.add(shopLight); return g; }

function createShop(glows, at, S) {
  const CX = at.x, CZ = at.z, D = 8, L = 13, [PR, PG, PB] = S.paint;                         // depth along X (front faces +X, the street), length along Z
  let y0 = -1e9; for (const [dx, dz] of [[-4, -6.5], [4, -6.5], [-4, 6.5], [4, 6.5], [0, 0]]) y0 = Math.max(y0, H(CX + dx, CZ + dz)); y0 += 0.16;
  const mb = new MB({ color: 3, aK: 1 });
  const K = (k, r, g, b) => { mb.set('aK', k); mb.set('color', r, g, b); };
  const B = (x, y, z, sx, sy, sz) => mb.box(CX + x, y0 + y, CZ + z, sx, sy, sz);
  // 0 painted structure, 1 floor tiles, 2 plaster, 3 counter, 4 wood, 5 lamp, 6 roof, 7 foliage, 8 cups, 9 steel
  K(0, PR, PG, PB); B(0, -0.45, 0, D + 0.5, 0.9, L + 0.5);                                     // plinth
  K(1, 0.6, 0.57, 0.5); B(0, 0.005, 0, D, 0.012, L);                                                   // tiled floor
  // back and side walls: paint outside, plaster inside
  K(0, PR, PG, PB); B(-D / 2 - 0.06, 1.65, 0, 0.12, 3.3, L + 0.24); B(0, 1.65, -L / 2 - 0.06, D, 3.3, 0.12); B(0, 1.65, L / 2 + 0.06, D, 3.3, 0.12);
  K(2, 0.80, 0.74, 0.62); B(-D / 2 + 0.03, 1.65, 0, 0.06, 3.3, L); B(0, 1.65, -L / 2 + 0.03, D, 3.3, 0.06); B(0, 1.65, L / 2 - 0.03, D, 3.3, 0.06);
  // glass front: knee wall, posts, transom, a 2.4 m doorway in the middle
  K(0, PR, PG, PB);
  for (const s of [-1, 1]) { B(D / 2, 0.25, s * (1.2 + (L / 2 - 1.2) / 2), 0.16, 0.5, L / 2 - 1.2); for (const z of [1.2, 3.85, L / 2]) B(D / 2, 1.65, s * z, 0.14, 3.3, 0.14); }
  B(D / 2, 3.1, 0, 0.16, 0.4, L + 0.14);
  // roof slab with a deep overhang, and the sign standing on it
  K(6, 0.07, 0.075, 0.08); B(0.5, 3.45, 0, D + 1.8, 0.3, L + 1.4);
  K(0, PR, PG, PB); B(D / 2 + 0.75, 4.2, 0, 0.14, 1.25, 7.4);
  // counter along the back, shelves, machines, cups
  K(3, 0.34, 0.2, 0.11); B(-2.3, 0.52, -1.6, 0.75, 1.04, 7.2);
  K(9, 0.55, 0.57, 0.6); B(-2.3, 1.07, -1.6, 0.86, 0.06, 7.3);
  for (const z of [-4.2, -2.9, 0.6]) { K(9, 0.6, 0.62, 0.65); B(-2.3, 1.4, z, 0.5, 0.6, 0.55); K(0, 0.05, 0.05, 0.055); B(-2.02, 1.3, z, 0.06, 0.3, 0.4); }
  K(4, 0.30, 0.19, 0.10); for (const y of [1.55, 2.1]) B(-3.78, y, -1.6, 0.34, 0.05, 7.0);
  const CUPS = S.goods;
  for (let i = 0; i < S.n; i++) { const c = CUPS[(i * 7 + (i >> 2)) % CUPS.length]; K(8, c[0], c[1], c[2]); B(-3.78, (i % 2 ? 1.55 : 2.1) + 0.03 + S.item[1] / 2, -4.9 + (i >> 1) * S.pitch + (i % 2) * S.pitch * 0.4, S.item[0], S.item[1] * (0.86 + 0.14 * ((i * 13) % 5) / 4), S.item[2]); }
  // tables and stools
  const table = (x, z) => {
    K(4, 0.42, 0.28, 0.16); B(x, 0.75, z, 0.85, 0.05, 0.85); K(0, 0.05, 0.05, 0.055); B(x, 0.37, z, 0.09, 0.72, 0.09); B(x, 0.02, z, 0.5, 0.04, 0.5);
    for (const [dx, dz] of [[0.75, 0], [-0.75, 0]]) { K(4, 0.36, 0.23, 0.13); B(x + dx, 0.46, z + dz, 0.36, 0.05, 0.36); K(0, 0.05, 0.05, 0.055); B(x + dx, 0.22, z + dz, 0.06, 0.44, 0.06); }
    addCollider(CX + x - 0.43, CZ + z - 0.43, CX + x + 0.43, CZ + z + 0.43, y0 + 0.78);
  };
  table(1.2, 3.4); table(1.2, 5.3); table(2.2, -4.4); table(0.2, -4.6);
  // planters by the door
  for (const s of [-1, 1]) { K(0, 0.16, 0.15, 0.14); B(D / 2 + 0.55, 0.3, s * 1.75, 0.5, 0.6, 0.5); mb.set('aK', 7); mb.set('color', 0.06, 0.2, 0.05); mb.geo(new THREE.IcosahedronGeometry(0.42, 2), new THREE.Matrix4().makeScale(1, 1.25, 1).setPosition(CX + D / 2 + 0.55, y0 + 0.95, CZ + s * 1.75)); }
  // pendant lamps
  const lamps = [[-1.0, -4.2], [-1.0, -1.6], [-1.0, 1.0], [1.2, 3.4], [1.2, 5.3], [1.4, -4.5]];
  for (const [x, z] of lamps) {
    K(0, 0.05, 0.05, 0.055); B(x, 2.9, z, 0.02, 0.8, 0.02);
    mb.set('aK', 5); mb.set('color', 1.0, 0.82, 0.55); mb.geo(new THREE.SphereGeometry(0.14, 14, 10), new THREE.Matrix4().makeTranslation(CX + x, y0 + 2.42, CZ + z));
    glows.push({ p: [CX + x, y0 + 2.42, CZ + z], c: [2.4, 1.8, 1.0], s: 0.7 });
  }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), {
    vertPars: `attribute float aK; flat varying float vK;`, vert: `vK = aK;`, fragPars: `flat varying float vK;`,
    frag: /* glsl */ `
      float k = floor(vK + 0.5); vec3 wn = normalize(vWNrm); vec3 c = diffuseColor.rgb; float rg = 0.7, mt = 0.0;
      vec4 dt = triDetail(vWPos, wn, 0.9);
      if (k < 0.5) { c *= 0.8 + 0.4 * dt.a; rg = 0.45; }                                              // enamel paint
      else if (k < 1.5) {                                                                             // encaustic floor tiles
        vec2 q = vWPos.xz / 0.3; vec2 f = fract(q); float chk = mod(floor(q.x) + floor(q.y), 2.0);
        c = mix(${v3(S.tileA)}, ${v3(S.tileB)}, chk) * (0.85 + 0.3 * dt.g);
        c *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.03, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y))));
        rg = 0.35;
      } else if (k < 2.5) {                                                                           // plaster over a green tile dado
        float dado = step(vWPos.y, ${(y0 + 1.15).toFixed(2)});
        vec2 tq = vec2(vWPos.x + vWPos.z, vWPos.y) / vec2(0.2, 0.1); vec2 tf = fract(tq + vec2(0.5 * floor(tq.y), 0.0));
        vec3 tile = ${v3(S.dado)} * (0.85 + 0.3 * hash21(floor(tq + vec2(0.5 * floor(tq.y), 0.0)))) * (1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.06, min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y)))));
        c = mix(c * (0.9 + 0.2 * dt.g), tile, dado);
        rg = mix(0.85, 0.25, dado);
      } else if (k < 3.5) { c = mix(vec3(0.22, 0.12, 0.06), vec3(0.42, 0.26, 0.14), vnoise(vec2(vWPos.z * 2.0, vWPos.y * 26.0))) * (0.8 + 0.4 * dt.a); c *= 1.0 - 0.35 * step(0.96, fract(vWPos.z / 0.6)); rg = 0.5; }
      else if (k < 4.5) { c *= 0.75 + 0.5 * vnoise(vec2(vWPos.x * 3.0 + vWPos.z * 3.0, vWPos.y * 30.0)); rg = 0.55; }
      else if (k < 5.5) { totalEmissiveRadiance += vec3(1.0, 0.78, 0.45) * (1.6 + 5.0 * uNight); }
      else if (k < 6.5) { c *= 0.7 + 0.6 * dt.r; rg = 0.9; }
      else if (k < 7.5) { c = mix(vec3(0.02, 0.07, 0.02), vec3(0.12, 0.28, 0.06), dt.b); rg = 0.85; }
      else if (k < 8.5) { rg = 0.4; }
      else { mt = 1.0; rg = 0.32; }
      diffuseColor.rgb = c; roughnessFactor = rg; metalnessFactor = mt;
      // the room is lit by its own lamps: a warm fill on everything under the roof
      float inside = step(abs(vWPos.x - ${CX.toFixed(2)}), ${(D / 2 + 0.2).toFixed(2)}) * step(abs(vWPos.z - ${CZ.toFixed(2)}), ${(L / 2 + 0.2).toFixed(2)}) * step(vWPos.y, ${(y0 + 3.31).toFixed(2)});
      totalEmissiveRadiance += c * (1.0 - mt) * vec3(1.0, 0.84, 0.62) * inside * (0.22 + 0.45 * uNight);
      gAmbOcc = mix(1.0, 0.6, inside);`,
    key: 'shop' + CX + CZ,
  });
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(mb.build(), mat); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
  // glass
  const gm = patch(new THREE.MeshPhysicalMaterial({ color: 0x9fc4c0, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }), { frag: `gEnvOcc = 0.8;`, key: 'cafeglass' });
  const gb = new MB({});
  for (const s of [-1, 1]) for (const [a, b] of [[1.27, 3.78], [3.92, L / 2 - 0.07]]) gb.box(CX + D / 2, y0 + 1.7, CZ + s * (a + b) / 2, 0.03, 2.4, b - a);
  group.add(new THREE.Mesh(gb.build(), gm));
  // sign on the roof, menu behind the counter
  const F = '"Big Shoulders Display","Arial Narrow",Arial,sans-serif', T = '"Barlow Semi Condensed","Arial Narrow",Arial,sans-serif';
  const sign = board([{ text: S.sign, font: `900 150px ${F}`, x: 740, y: 118, align: 'center' }], 1480, 230, S.signBg, S.signFg, S.signFg);
  const menu = board([{ text: S.head, font: `700 54px ${F}`, x: 40, y: 50, accent: true },
    ...S.menu.map((text, k) => (S.menu.some((m) => m.length > 21)
      ? { text, font: `600 31px ${T}`, x: [40, 790][k % 2], y: [106, 150, 194][k >> 1], accent: k === 5 }          // long titles: two columns
      : { text, font: `600 36px ${T}`, x: [40, 540, 1040][k >> 1], y: k % 2 ? 178 : 122, accent: k === 5 }))], 1500, 230, '#15120f', '#f3ead8', '#ffb454');
  const flat = (tex, w, h, x, y, z, glow) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), patch(new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow, roughness: 0.6 }), { key: 'cafeboard' }));
    m.position.set(CX + x, y0 + y, CZ + z); m.rotation.y = Math.PI / 2; group.add(m);
  };
  flat(sign, 7.2, 1.1, D / 2 + 0.83, 4.2, 0, 0.9);
  flat(menu, 6.6, 1.0, -D / 2 + 0.07, 2.78, -1.6, 0.55);
  // one real lamp, so whoever walks in is lit by the room and not left a silhouette
  lampSpots.push(new THREE.Vector3(CX + 0.3, y0 + 2.5, CZ));
  // walls you cannot walk through, a floor you can stand on, a counter you can climb if you must
  const X0 = CX - D / 2, X1 = CX + D / 2, Z0 = CZ - L / 2, Z1 = CZ + L / 2, top = y0 + 3.6;
  addCollider(X0 - 0.25, Z0 - 0.25, X1 + 0.25, Z1 + 0.25, y0);
  addCollider(X0 - 0.14, Z0 - 0.14, X0 + 0.06, Z1 + 0.14, top); addCollider(X0, Z0 - 0.14, X1, Z0 + 0.06, top); addCollider(X0, Z1 - 0.06, X1, Z1 + 0.14, top);
  addCollider(X1 - 0.09, Z0, X1 + 0.09, CZ - 1.2, top); addCollider(X1 - 0.09, CZ + 1.2, X1 + 0.09, Z1, top);
  addCollider(CX - 2.7, CZ - 5.2, CX - 1.9, CZ + 2.0, y0 + 1.1);
  return group;
}
