// The suburbs' street lights. The ground shader lays a warm pool on the road every forty metres along every
// suburban street (ground.js, "street lamps along the suburban grid"); at night those pools hung from nothing.
// This stands a lamp over each one: a wooden utility pole on the pavement with a cobra-head on a steel arm
// reaching out over the road, its lens lit at night.
import * as THREE from 'three';
import { H } from './world.js';
import { patch } from './atmosphere.js';
import { MB, splitInstanced } from './util.js';
import { groundMeshH } from './ground.js';
import { makeGlows } from './props.js';
import { nearBridge } from './bridges.js';
import { subWarp, subHash21, subFbm3, subStep, subInGrid, bellevueR } from './suburbs.js';

const md = (a, n) => ((a % n) + n) % n;

function placements() {
  const out = [];
  gen(400, 500, 4200, null, out);
  // downtown Bellevue's streets (suburbs.js createBellevue), beyond the suburbs' reach
  gen(6150, 1150, 900, (x, z) => bellevueR(x, z) < 660, out);
  return out;
}
function gen(cx, cz, maxR, keep, out) {
  const urbanAt = (x, z) => {
    const hgt = H(x, z);
    return subStep(5600, 2300, Math.hypot(x - cx, z - cz) + 1500 * (subFbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * subStep(260, 110, hgt) * subStep(1.5, 4.5, hgt);
  };
  // solve the world point on a road line: along x-roads (warped x = 100 i) at a fixed world z, or z-roads
  // (warped z = 120 j) at a fixed world x
  const solve = (alongX, target, fixed) => {
    let u = target;
    for (let it = 0; it < 8; it++) { const w = alongX ? subWarp(u, fixed) : subWarp(fixed, u); u += target - (alongX ? w[0] : w[1]); }
    const w = alongX ? subWarp(u, fixed) : subWarp(fixed, u);
    return Math.abs((alongX ? w[0] : w[1]) - target) < 0.3 ? u : null;
  };
  for (const alongX of [true, false]) {
    const pitch = alongX ? 100 : 120;
    for (let i = Math.floor((alongX ? cx : cz) - maxR - 300) / pitch | 0; i * pitch < (alongX ? cx : cz) + maxR + 300; i++) {
      for (let k = Math.floor(((alongX ? cz : cx) - maxR) / 40); k * 40 < (alongX ? cz : cx) + maxR; k++) {
        const fixed = k * 40 + 20, u = solve(alongX, i * pitch, fixed); if (u === null) continue;     // the shader's pools: 20 m off the 40 m lattice
        const x = alongX ? u : fixed, z = alongX ? fixed : u;
        if ((x - cx) ** 2 + (z - cz) ** 2 > maxR * maxR) continue;
        if (subInGrid(x, z) || nearBridge(x, z, 40) || (keep ? !keep(x, z) : urbanAt(x, z) < 0.65)) continue;
        // not in a crossing: the cross street's centre must be well away
        const [wx, wz] = subWarp(x, z);
        const cross = alongX ? 60 - Math.abs(md(wz, 120) - 60) : 50 - Math.abs(md(wx, 100) - 50);
        if (cross < 12) continue;
        // the road's direction here, and which kerb the pole stands on
        const u2 = solve(alongX, i * pitch, fixed + 2); if (u2 === null) continue;
        let tx = alongX ? u2 - u : 2, tz = alongX ? 2 : u2 - u; const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
        const side = subHash21(i * 3.1 + (alongX ? 0 : 50), k * 1.7) < 0.5 ? -1 : 1;
        const nx = tz * side, nz = -tx * side;                                  // from the road's centre to the pole
        const px = x + nx * 6.4, pz = z + nz * 6.4;
        const y = groundMeshH(px, pz);
        if (H(px, pz) < 3) continue;
        out.push({ x: px, y, z: pz, rot: Math.atan2(nz, -nx) });                // local +x (the arm) toward the road
      }
    }
  }
  return out;
}

function lampGeometry() {
  const b = new MB({ part: 1 });
  b.set('part', 0); b.tube([0, -0.6, 0], [0, 9.4, 0], 0.16, 7, 0.115);
  b.box(0, 9.0, 0, 0.09, 0.09, 1.5);                                  // a short crossarm for the wires
  b.set('part', 1); b.tube([0.05, 8.35, 0], [4.15, 8.78, 0], 0.045, 5); b.tube([0.05, 7.55, 0], [1.5, 8.5, 0], 0.03, 4);
  b.set('part', 2); b.box(4.45, 8.76, 0, 0.78, 0.2, 0.34); b.box(4.1, 8.78, 0, 0.12, 0.14, 0.18);
  b.set('part', 3); b.box(4.5, 8.6, 0, 0.56, 0.13, 0.26); b.box(4.5, 8.53, 0, 0.42, 0.05, 0.18);   // the drop refractor, seen from the side too
  return b.build();
}

export function createSubLamps() {
  const list = placements(), group = new THREE.Group();
  group.userData.count = list.length;
  if (!list.length) return group;
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), {
    vertPars: 'attribute float part; varying float vPart;', vert: 'vPart = part;', fragPars: 'varying float vPart;',
    frag: /* glsl */ `
      vec3 c;
      if (vPart < 0.5) {
        // creosoted fir pole: dark, with long grain, darker still at the foot
        c = vec3(0.16, 0.12, 0.085) * (0.75 + 0.4 * vnoise(vec2(atan(vWNrm.z, vWNrm.x) * 6.0, vWPos.y * 0.4)) );
        roughnessFactor = 0.9;
      } else if (vPart < 2.5) {
        c = vec3(0.42, 0.43, 0.44) * (0.85 + 0.2 * vnoise(vWPos.xz * 3.0)); roughnessFactor = 0.55; metalnessFactor = 0.4;
      } else {
        // the lens: frosted glass, lit sodium-warm at night
        c = vec3(0.55, 0.55, 0.52); roughnessFactor = 0.3;
        // (the light that carries far is the round glow sprite below: boosting the lens itself with distance, to keep a
        // sub-pixel lens bright, made one pixel so hot that bloom spread it into a square box round every lamp)
        totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * 9.0 * uNight * (1.0 + min(length(cameraPosition - vWPos), 60.0) / 35.0);
      }
      diffuseColor.rgb = c;
      gAmbOcc = 0.9; gEnvOcc = 0.5;`,
    key: 'sublamp',
  });
  const im = new THREE.InstancedMesh(lampGeometry(), mat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  list.forEach((l, i) => im.setMatrixAt(i, m.compose(v.set(l.x, l.y, l.z), q.setFromAxisAngle(up, l.rot), s)));
  im.castShadow = true; im.receiveShadow = true;
  group.userData.cullDist = 700;
  group.add(...splitInstanced(im, 300));
  // each lens's light as seen from afar: the same additive glow as the city's street lights
  group.add(makeGlows(list.map((l) => ({ p: [l.x + Math.cos(l.rot) * 4.5, l.y + 8.5, l.z - Math.sin(l.rot) * 4.5], c: [5.0, 3.4, 1.8], s: 1.5 }))));
  return group;
}
