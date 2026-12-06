// Street-level dressing: hydrants, bins, benches, bus shelters, planters, pay stations, newspaper boxes,
// bollards, park lamps, utility poles with sagging wires, street-name blades, and the market sign.
import * as THREE from 'three';
import { MB, rng, lerp, splitInstanced } from './util.js';
import { H, aveX, stZ, N_AVE, N_ST, inPark, PARK, NEEDLE, AVE_NAMES, SEA_X, SHOPS, addCollider } from './world.js';
import { patch } from './atmosphere.js';
import { nearShadowPool } from './shadowpool.js';
import { ST_NAMES } from './hud.js';
import { shrubLeafGeometry, treeLeafMaterial } from './foliage.js';

const M4 = () => new THREE.Matrix4();
function furnitureMaterial() {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }), {
    vertPars: `attribute float aEm; flat varying float vEm;`, vert: `vEm = aEm;`, fragPars: `flat varying float vEm;`,
    frag: /* glsl */ `
      float em = floor(vEm + 0.5);
      if (em == 3.0) { roughnessFactor = 0.06; metalnessFactor = 0.9; }
      else if (em == 4.0) { roughnessFactor = 0.32; metalnessFactor = 1.0; }
      else if (em == 8.0) { totalEmissiveRadiance += diffuseColor.rgb * (0.25 + uNight * 3.2); }
      else if (em == 9.0) { diffuseColor.rgb *= 0.55 + 0.9 * vnoise(vWPos.xz * 7.0 + vWPos.y * 9.0); roughnessFactor = 0.9; }       // foliage
      else { diffuseColor.rgb *= 0.82 + 0.3 * vnoise(vWPos.xz * 3.0 + vWPos.y * 4.0); }
      gAmbOcc = 0.8;`,
    key: 'furniture',
  });
}
const mk = () => new MB({ color: 3, aEm: 1 });
const C = (mb, r, g, b, em = 0) => mb.set('color', r, g, b).set('aEm', em);

function hydrant() {
  const mb = mk(); C(mb, 0.72, 0.52, 0.05);
  mb.lathe([[0.17, 0], [0.17, 0.05], [0.115, 0.07], [0.105, 0.48], [0.135, 0.50], [0.135, 0.56], [0.10, 0.58], [0.085, 0.68], [0.04, 0.74], [0.0, 0.75]], 12);
  C(mb, 0.45, 0.46, 0.48, 4);
  mb.tube([0, 0.40, 0], [0.19, 0.40, 0], 0.055, 8); mb.tube([0, 0.40, 0], [-0.19, 0.40, 0], 0.055, 8); mb.tube([0, 0.36, 0], [0, 0.36, 0.2], 0.07, 8);
  mb.tube([0, 0.74, 0], [0, 0.79, 0], 0.025, 5);
  return mb.build();
}
function bin() {
  const mb = mk(); C(mb, 0.05, 0.10, 0.07);
  mb.lathe([[0.26, 0.04], [0.29, 0.10], [0.30, 0.86], [0.27, 0.90]], 14);
  C(mb, 0.03, 0.03, 0.035); mb.lathe([[0.31, 0.88], [0.32, 0.94], [0.2, 1.06], [0.0, 1.08]], 14);
  mb.lathe([[0.0, 0.0], [0.26, 0.04]], 14);
  C(mb, 0.4, 0.4, 0.42, 4); for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; mb.box(Math.cos(a) * 0.303, 0.5, Math.sin(a) * 0.303, 0.012, 0.7, 0.012); }
  return mb.build();
}
function bench() {
  const mb = mk(); C(mb, 0.24, 0.14, 0.08);
  for (let i = 0; i < 5; i++) mb.box(0, 0.46, -0.20 + i * 0.1, 1.7, 0.03, 0.085);
  for (let i = 0; i < 4; i++) { mb.matrix(M4().makeRotationX(0.22).setPosition(0, 0.60 + i * 0.105, -0.27 - i * 0.022)); mb.box(0, 0, 0, 1.7, 0.085, 0.028); mb.matrix(null); }
  C(mb, 0.035, 0.035, 0.04, 4);
  for (const x of [-0.78, 0, 0.78]) { mb.box(x, 0.22, 0.02, 0.05, 0.44, 0.05); mb.box(x, 0.22, -0.24, 0.05, 0.44, 0.05); mb.box(x, 0.44, -0.1, 0.05, 0.03, 0.44); mb.matrix(M4().makeRotationX(0.22).setPosition(x, 0.72, -0.31)); mb.box(0, 0, 0, 0.05, 0.56, 0.035); mb.matrix(null); }
  for (const x of [-0.78, 0.78]) { mb.box(x, 0.66, -0.06, 0.05, 0.03, 0.4); mb.box(x, 0.55, 0.12, 0.05, 0.22, 0.03); }
  return mb.build();
}
function shelter() {
  const mb = mk(); C(mb, 0.07, 0.075, 0.08, 4);
  for (const x of [-2.1, 2.1]) for (const z of [-0.65, 0.65]) mb.box(x, 1.3, z, 0.07, 2.6, 0.07);
  mb.box(0, 2.62, 0, 4.5, 0.08, 1.7); mb.box(0, 2.56, 0.86, 4.5, 0.14, 0.06);
  C(mb, 0.10, 0.14, 0.16, 3);
  mb.box(0, 1.35, -0.66, 4.1, 2.2, 0.025); mb.box(-2.1, 1.35, 0, 0.025, 2.2, 1.2);
  C(mb, 0.9, 0.86, 0.78, 8); mb.box(2.1, 1.35, 0, 0.09, 1.75, 1.15);                       // lit advertising panel
  C(mb, 0.24, 0.14, 0.08); mb.box(-0.5, 0.48, -0.42, 2.4, 0.05, 0.36);
  C(mb, 0.07, 0.075, 0.08, 4); for (const x of [-1.6, 0.6]) mb.box(x, 0.24, -0.42, 0.05, 0.48, 0.3);
  C(mb, 0.05, 0.22, 0.36); mb.box(-1.2, 2.82, 0.5, 0.9, 0.3, 0.04);                        // route sign
  return mb.build();
}
const PLANTER_SHRUBS = [[-0.5, 0.42], [0.05, 0.5], [0.55, 0.4]];
function planter() {
  const mb = mk(); C(mb, 0.34, 0.33, 0.31);
  mb.box(0, 0.32, 0, 1.7, 0.64, 0.8);
  C(mb, 0.05, 0.04, 0.03); mb.box(0, 0.63, 0, 1.56, 0.04, 0.66);
  C(mb, 0.022, 0.05, 0.018, 9);                    // the shrubs' dark cores: the leaf shells (createFurniture) are the lit surface
  const sph = new THREE.IcosahedronGeometry(1, 1), R = rng(5);
  for (const [x, s] of PLANTER_SHRUBS) mb.geo(sph, M4().makeScale(s * 0.85, s * 0.72, s * 0.7).setPosition(x, 0.86, 0), 0.4, R);
  C(mb, 0.5, 0.12, 0.2, 9); for (let i = 0; i < 7; i++) mb.geo(sph, M4().makeScale(0.06, 0.06, 0.06).setPosition(-0.7 + R() * 1.4, 1.02 + R() * 0.2, -0.25 + R() * 0.5));
  return mb.build();
}
function payStation() {
  const mb = mk(); C(mb, 0.05, 0.16, 0.10);
  mb.box(0, 0.5, 0, 0.12, 1.0, 0.12); mb.box(0, 1.28, 0, 0.36, 0.62, 0.24);
  C(mb, 0.35, 0.5, 0.55, 8); mb.box(0, 1.38, 0.125, 0.22, 0.16, 0.01);
  C(mb, 0.5, 0.5, 0.52, 4); mb.box(0, 1.16, 0.125, 0.16, 0.1, 0.012);
  C(mb, 0.04, 0.2, 0.42); mb.box(0, 1.9, 0, 0.3, 0.3, 0.02); mb.box(0, 1.66, 0, 0.03, 0.2, 0.03);
  return mb.build();
}
function newsBoxes() {
  const mb = mk();
  const cols = [[0.55, 0.06, 0.05], [0.05, 0.16, 0.42], [0.62, 0.48, 0.05], [0.07, 0.07, 0.08]];
  cols.forEach((c, i) => { C(mb, ...c); mb.box(i * 0.5 - 0.75, 0.62, 0, 0.44, 0.8, 0.4); C(mb, 0.03, 0.03, 0.03, 4); mb.box(i * 0.5 - 0.75, 0.11, 0, 0.08, 0.22, 0.08); C(mb, 0.1, 0.12, 0.14, 3); mb.box(i * 0.5 - 0.75, 0.74, 0.205, 0.34, 0.36, 0.01); });
  return mb.build();
}
function bollard() {
  const mb = mk(); C(mb, 0.07, 0.07, 0.075, 4);
  mb.lathe([[0.10, 0], [0.10, 0.06], [0.075, 0.08], [0.075, 0.82], [0.09, 0.84], [0.09, 0.90], [0.05, 0.96], [0, 0.97]], 10);
  C(mb, 0.75, 0.72, 0.6, 8); mb.lathe([[0.078, 0.70], [0.078, 0.76]], 10);
  return mb.build();
}
function parkLamp() {
  const mb = mk(); C(mb, 0.04, 0.045, 0.05, 4);
  mb.lathe([[0.13, 0], [0.13, 0.25], [0.07, 0.4], [0.05, 3.6], [0.09, 3.66], [0.09, 3.74]], 10);
  C(mb, 0.95, 0.88, 0.72, 8); mb.geo(new THREE.SphereGeometry(0.24, 12, 9), M4().setPosition(0, 3.98, 0));
  C(mb, 0.04, 0.045, 0.05, 4); mb.lathe([[0.26, 4.16], [0.1, 4.28], [0, 4.3]], 10);
  return mb.build();
}
function utilityPole() {
  const mb = mk(); C(mb, 0.16, 0.115, 0.08);
  mb.tube([0, 0, 0], [0, 10.6, 0], 0.17, 8, 0.11);
  mb.box(0, 9.7, 0, 2.5, 0.13, 0.11); mb.box(0, 8.7, 0, 1.8, 0.12, 0.1);
  C(mb, 0.55, 0.57, 0.6); for (const x of [-1.1, 0, 1.1]) mb.tube([x, 9.76, 0], [x, 9.98, 0], 0.045, 6);
  for (const x of [-0.8, 0.8]) mb.tube([x, 8.76, 0], [x, 8.94, 0], 0.04, 6);
  C(mb, 0.30, 0.32, 0.34, 4); mb.tube([0, 7.2, 0.34], [0, 8.2, 0.34], 0.24, 10); mb.box(0, 7.9, 0.17, 0.06, 0.06, 0.3);
  return mb.build();
}

function signAtlas() {
  const names = [...ST_NAMES, ...AVE_NAMES], rows = 32, RH = 64;
  const c = document.createElement('canvas'); c.width = 512; c.height = rows * RH;
  const g = c.getContext('2d');
  names.forEach((n, i) => {
    const y = i * RH;
    g.fillStyle = '#0a5133'; g.fillRect(0, y, 512, RH);
    g.strokeStyle = '#e9efe9'; g.lineWidth = 3; g.strokeRect(5, y + 5, 502, RH - 10);
    g.fillStyle = '#f2f5f1'; g.font = '600 38px "Barlow Semi Condensed","Arial Narrow",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(n, 256, y + RH / 2 + 2, 470);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return { tex: t, rows, index: (name) => names.indexOf(name) };
}
function marketSign(lots) {
  // the red rooftop sign and clock over the market, at 1st and Pike
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#120606'; g.fillRect(0, 0, 1024, 256);
  g.fillStyle = '#ff3b24'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '800 104px "Big Shoulders Display","Arial Narrow",Impact,sans-serif'; g.fillText('PUBLIC', 300, 84); g.fillText('MARKET', 300, 184);
  g.font = '800 64px "Big Shoulders Display","Arial Narrow",Impact,sans-serif'; g.fillText('CENTER', 760, 196);
  g.strokeStyle = '#ffd9a0'; g.lineWidth = 7; g.beginPath(); g.arc(760, 86, 62, 0, 6.283); g.stroke();
  g.lineWidth = 6; g.beginPath(); g.moveTo(760, 86); g.lineTo(760, 44); g.moveTo(760, 86); g.lineTo(792, 100); g.stroke();
  for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; g.fillStyle = '#ffd9a0'; g.fillRect(760 + Math.cos(a) * 52 - 2, 86 + Math.sin(a) * 52 - 2, 4, 4); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
  const x = 62, z = stZ(16) + 30;
  let top = H(x, z) + 14; for (const l of lots) if (x > l.x0 && x < l.x1 && z > l.z0 && z < l.z1) top = l.g + l.h;
  const grp = new THREE.Group();
  const mat = patch(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1 }), { frag: `totalEmissiveRadiance *= 0.5 + uNight * 3.0;`, key: 'market' });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(17, 4.25), mat), back = new THREE.Mesh(new THREE.PlaneGeometry(17, 4.25), mat);
  face.position.set(x + 18, top + 4.4, z); face.rotation.y = Math.PI / 2; back.position.copy(face.position); back.rotation.y = -Math.PI / 2; back.position.x -= 0.12;
  const fr = mk(); C(fr, 0.06, 0.03, 0.03, 4);
  for (let k = 0; k < 7; k++) { const zz = z - 8.2 + k * 2.73; fr.tube([x + 17.94, top, zz], [x + 17.94, top + 6.6, zz], 0.07, 5); fr.tube([x + 17.94, top + 3.4, zz], [x + 15.4, top, zz], 0.05, 5); }
  fr.box(x + 17.94, top + 2.2, z, 0.08, 0.1, 17); fr.box(x + 17.94, top + 6.6, z, 0.08, 0.1, 17);
  const frame = new THREE.Mesh(fr.build(), furnitureMaterial()); frame.castShadow = true;
  grp.add(face, back, frame);
  return grp;
}

export function createFurniture(city, glows) {
  const R = rng(1234), group = new THREE.Group(), mat = furnitureMaterial();
  const sets = { hydrant: [], bin: [], bench: [], shelter: [], planter: [], pay: [], news: [], bollard: [], plamp: [], pole: [] };
  const at = (x, z, rot = 0, s = 1) => M4().makeRotationY(rot).scale(new THREE.Vector3(s, s, s)).setPosition(x, H(x, z), z);
  const roadAt = (k, j) => !((k === 3 || k === 4) && j >= 6 && j <= 9) && !((j === 7 || j === 8) && k >= 2 && k <= 5);
  for (let k = 0; k < N_AVE; k++) for (let j = 0; j < N_ST; j++) {
    if (!roadAt(k, j)) continue;
    const x = aveX(k), z = stZ(j), urban = z > -360;
    sets.hydrant.push(at(x + 9.0, z + 13.2, R() * 6));
    if (urban || R() < 0.3) sets.bin.push(at(x - 9.3, z - 12.6));
    if (urban && R() < 0.42) sets.news.push(at(x - 10.4, z + 13.5, Math.PI / 2));
    if (urban && k > 0) for (const sx of [-1, 1]) for (const sz of [-1, 1]) if (R() < 0.5) sets.bollard.push(at(x + sx * 8.9, z + sz * 8.9));
  }
  // mid-block benches, planters and pay stations
  for (let k = 0; k < N_AVE; k++) for (let j = 0; j < N_ST - 1; j++) for (const s of [-1, 1]) {
    const x = aveX(k) + s * 10.6, zc = stZ(j) + 60;
    if (inPark(x, zc) || zc < -360 || ((k === 3 || k === 4) && j >= 6 && j <= 8)) continue;
    if (R() < 0.45) sets.bench.push(at(x, zc + (R() - 0.5) * 30, s > 0 ? -Math.PI / 2 : Math.PI / 2));
    for (const dz of [-34, -12, 14, 36]) if (R() < 0.34) sets.planter.push(at(x + s * 0.3, zc + dz + R() * 4, Math.PI / 2));
  }
  for (let j = 0; j < N_ST; j++) for (let k = 0; k < N_AVE - 1; k++) for (const s of [-1, 1]) {
    const z = stZ(j) + s * 8.9, x = aveX(k) + 50;
    if (inPark(x, z) || ((j === 7 || j === 8) && k >= 2 && k <= 4)) continue;
    if (R() < 0.7) sets.pay.push(at(x + (R() - 0.5) * 30, z, s > 0 ? Math.PI : 0));
  }
  // bus shelters down 3rd Avenue and along the waterfront
  for (const [k, list] of [[3, [3, 5, 7, 9, 11, 13]], [1, [10, 12, 14, 16, 18]], [5, [10, 13, 16]]]) for (const j of list) {
    for (const s of [-1, 1]) { const x = aveX(k) + s * 10.2, z = stZ(j) + 34 * s; sets.shelter.push(at(x, z, s > 0 ? -Math.PI / 2 : Math.PI / 2));
      glows.push({ p: [x - s * 0.9, H(x, z) + 1.5, z + 2.1 * s], c: [1.6, 1.5, 1.3], s: 1.3 }); addCollider(x - 0.9, z - 2.2, x + 0.9, z + 2.2, H(x, z) + 2.7); }
  }
  // Seattle Center: pedestrian globes along the paths and the plaza ring, bollards at the gates
  for (let i = 0; i < 28; i++) { const a = i / 28 * 6.283, x = NEEDLE.x + Math.cos(a) * 49.5, z = NEEDLE.z + Math.sin(a) * 49.5; sets.plamp.push(at(x, z)); glows.push({ p: [x, H(x, z) + 4.0, z], c: [3.2, 2.7, 1.9], s: 1.1 }); }
  for (let i = 0; i < 30; i++) { const a = i / 30 * 6.283 + 0.1, x = NEEDLE.x + Math.cos(a) * 100, z = NEEDLE.z + Math.sin(a) * 100; if (!inPark(x, z)) continue; sets.plamp.push(at(x, z)); glows.push({ p: [x, H(x, z) + 4.0, z], c: [3.2, 2.7, 1.9], s: 1.1 }); }
  for (let d = 60; d < 150; d += 22) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const o of [-5.2, 5.2]) {
    const x = NEEDLE.x + dx * d + (dz ? o : 0), z = NEEDLE.z + dz * d + (dx ? o : 0); if (!inPark(x, z)) continue;
    sets.plamp.push(at(x, z)); glows.push({ p: [x, H(x, z) + 4.0, z], c: [3.2, 2.7, 1.9], s: 1.1 });
  }
  for (let x = PARK.x0 + 20; x < PARK.x1 - 20; x += 3) if (Math.abs(x - NEEDLE.x) < 9) { sets.bollard.push(at(x, PARK.z0 + 12.2)); sets.bollard.push(at(x, PARK.z1 - 12.2)); }
  for (let z = -980; z < 1740; z += 9) sets.bollard.push(at(SEA_X + 3.2, z));
  // the promenade: benches along the railing facing the bay, between the tree beds, with a litter bin beside every
  // other one. None where a pier meets the wall, in front of the shops, or in the stunt ramp's run-up
  const PIER_Z = [-640, -250, 120, 470, 700, 905, 1130, 1380];
  for (let z0 = -987; z0 < 1728; z0 += 30) {
    const z = z0 + 19;
    if (PIER_Z.some((p) => Math.abs(z - p) < 24) || SHOPS.some((sp) => Math.abs(z - sp.z) < 18) || (z > 700 && z < 745)) continue;
    sets.bench.push(at(SEA_X + 4.6, z, -Math.PI / 2));
    if ((z0 / 30 | 0) % 2 === 0) sets.bin.push(at(SEA_X + 4.4, z + 1.6));
  }
  // Queen Anne: timber utility poles and their wires
  const wire = [];
  for (let k = 0; k < N_AVE; k++) {
    const x = aveX(k) - 9.4; let prev = null;
    for (let z = -950; z <= -390; z += 40) {
      const y = H(x, z); sets.pole.push(at(x, z));
      if (prev) for (const [ox, oy] of [[-1.1, 9.98], [0, 9.98], [1.1, 9.98], [-0.8, 8.94], [0.8, 8.94]]) {
        const sag = oy < 9 ? 0.85 : 0.55;
        for (let i = 0; i < 8; i++) {
          const t0 = i / 8, t1 = (i + 1) / 8;
          wire.push(x + ox, lerp(prev.y, y, t0) + oy - 4 * t0 * (1 - t0) * sag, lerp(prev.z, z, t0), x + ox, lerp(prev.y, y, t1) + oy - 4 * t1 * (1 - t1) * sag, lerp(prev.z, z, t1));
        }
      }
      prev = { y, z };
    }
  }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
  // a line is always a whole pixel wide, but a wire is a couple of centimetres: from a few hundred metres up every
  // span drew as a black stroke across the blocks. Fade it by how much of its pixel the real wire would cover
  const wm = patch(new THREE.LineBasicMaterial({ color: 0x0b0b0c, transparent: true, depthWrite: false }), {
    final: `gl_FragColor.a = clamp(45.0 / length(vWPos - cameraPosition), 0.06, 1.0);`, key: 'wires',
  });
  group.add(new THREE.LineSegments(wg, wm));

  const geos = { hydrant: hydrant(), bin: bin(), bench: bench(), shelter: shelter(), planter: planter(), pay: payStation(), news: newsBoxes(), bollard: bollard(), plamp: parkLamp(), pole: utilityPole() };
  for (const k in sets) {
    const m = new THREE.InstancedMesh(geos[k], mat, Math.max(sets[k].length, 1));
    sets[k].forEach((mm, i) => m.setMatrixAt(i, mm)); m.count = sets[k].length;
    m.instanceMatrix.needsUpdate = true; m.castShadow = k !== 'bollard' && k !== 'pay'; m.receiveShadow = true;
    if (!sets[k].length) continue;
    // in 200 m patches, so the view, the reflection and the shadow maps draw only the patches they see
    const parts = splitInstanced(m, 200); group.add(...parts); if (m.castShadow) nearShadowPool(group, parts);
  }
  // the planters' shrubs get the yard shrubs' leafy shell: leaf cards with a ragged outline and holes, not smooth balls
  if (sets.planter.length) {
    const li = new THREE.InstancedMesh(shrubLeafGeometry(), treeLeafMaterial(), sets.planter.length * PLANTER_SHRUBS.length), lc = new THREE.Color(), RS = rng(77);
    let n = 0;
    for (const pm of sets.planter) for (const [x, s] of PLANTER_SHRUBS) {
      const k = s * (0.92 + 0.16 * RS());
      li.setMatrixAt(n, M4().multiplyMatrices(pm, M4().makeRotationY(RS() * 6.283).scale(new THREE.Vector3(k * 1.05, k * 0.9, k * 0.85)).setPosition(x, 0.6, 0)));
      const g = 0.95 + 0.25 * RS(); li.setColorAt(n++, lc.setRGB(g * 0.92, g, g * 0.82));
    }
    li.castShadow = true; li.receiveShadow = true; li.frustumCulled = false;
    const near = new THREE.Group(); near.userData.cullDist = 110; near.add(...splitInstanced(li, 60)); group.add(near);
  }

  // street-name blades on every signal mast arm
  const atlas = signAtlas();
  const quad = new MB();
  quad.quadN([-1.15, -0.22, 0], [1.15, -0.22, 0], [1.15, 0.22, 0], [-1.15, 0.22, 0], [0, 0, -1], [[1, 0], [0, 0], [0, 1], [1, 1]]);
  quad.quadN([-1.15, -0.22, 0.03], [1.15, -0.22, 0.03], [1.15, 0.22, 0.03], [-1.15, 0.22, 0.03], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const sg = quad.build(), smats = [], rowsA = [];
  for (let k = 0; k < N_AVE; k++) for (let j = 0; j < N_ST; j++) {
    if (!roadAt(k, j)) continue;
    const x = aveX(k), z = stZ(j), y = H(x, z);
    for (const [rot, name] of [[0, ST_NAMES[j]], [Math.PI, ST_NAMES[j]], [Math.PI / 2, AVE_NAMES[k]], [-Math.PI / 2, AVE_NAMES[k]]]) {
      smats.push(M4().makeRotationY(rot).multiply(M4().makeTranslation(-7.6, 6.02, 9.4)).premultiply(M4().makeTranslation(x, y, z)));
      rowsA.push(atlas.index(name));
    }
  }
  sg.setAttribute('aRow', new THREE.InstancedBufferAttribute(new Float32Array(rowsA), 1));
  const smat = patch(new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.55 }), {
    vertPars: `attribute float aRow;`,
    vert: `#ifdef USE_MAP\n vMapUv = vec2(uv.x, 1.0 - (aRow + 1.0 - uv.y) / ${atlas.rows.toFixed(1)});\n#endif`,
    frag: `totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.35;`, key: 'blades',
  });
  const signs = new THREE.InstancedMesh(sg, smat, smats.length);
  smats.forEach((m, i) => signs.setMatrixAt(i, m)); signs.frustumCulled = false; group.add(signs);
  group.add(marketSign(city.lots));
  return group;
}
