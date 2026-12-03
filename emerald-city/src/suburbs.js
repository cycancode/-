// The rest of the city, beyond the playable streets: the ground shader paints a lattice of lots and roofs out there,
// which reads fine from far up but flat from a few hundred metres. This puts a real house (walls + pitched roof)
// on each painted roof, using the very same lattice, warp and neighbourhood colours as the shader, so seen from
// the air or across the bay the suburbs have height, eaves and shadows, and lit windows at night.
import * as THREE from 'three';
import { H } from './world.js';
import { patch } from './atmosphere.js';
import { splitInstanced } from './util.js';
import { nearBridge } from './bridges.js';

// --- JS twins of the GLSL noise used by the ground shader (util.js NOISE_GLSL) ---
const fr = (x) => x - Math.floor(x);
function hash21(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d;
  return fr((a + b) * c);
}
function hash22(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1030), c = fr(x * 0.0973);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d;
  return [fr((a + b) * c), fr((a + c) * b)];
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbm3(x, y) { let s = 0, a = 0.5; for (let i = 0; i < 3; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.3; a *= 0.5; } return s; }
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const ST_Z0 = -960;
const outDist = (x, z) => Math.max(Math.max(-20 - x, x - 815), Math.max(ST_Z0 - 15 - z, z - 1695));
function warp(x, z) {
  const k = 150 * sstep(0, 500, outDist(x, z));
  return [x + (fbm3(x * 0.0016 + 3, z * 0.0016 + 3) - 0.5) * k, z + (fbm3(x * 0.0016 + 19, z * 0.0016 + 19) - 0.5) * k];
}
const inGrid = (x, z) => x > -11.5 && x < 811.5 && z > -971.5 && z < 1691.5;
const roadD = (px, pz) => Math.min(Math.abs(((px + 50) % 100 + 100) % 100 - 50), Math.abs(((pz - ST_Z0 + 60) % 120 + 120) % 120 - 60));
const indusAt = (x, z) => sstep(1740, 1900, z) * (x <= 950 ? 1 : 0) * (x >= -20 ? 1 : 0);

const SIDING = [[0.78, 0.77, 0.73], [0.62, 0.64, 0.62], [0.70, 0.66, 0.56], [0.46, 0.52, 0.56], [0.52, 0.57, 0.48], [0.80, 0.74, 0.62], [0.42, 0.40, 0.38], [0.66, 0.50, 0.40]];

export function suburbPlacements(maxR = 4200) {
  const out = [];
  const cx = 400, cz = 500;
  for (const big of [false, true]) {
    const lx = big ? 40 : 20, lz = big ? 48 : 24;
    // lots are laid out in warped space: walk its cells and find the world point that maps onto each centre
    for (let gz = Math.floor((cz - maxR - 200) / lz); gz <= Math.ceil((cz + maxR + 200) / lz); gz++) {
      for (let gx = Math.floor((cx - maxR - 200) / lx); gx <= Math.ceil((cx + maxR + 200) / lx); gx++) {
        const tx = (gx + 0.5) * lx, tz = (gz + 0.5) * lz + (big ? 0 : 12);
        if ((tx - cx) ** 2 + (tz - cz) ** 2 > (maxR + 150) ** 2) continue;
        if (big && !(tz > 1700 && tx < 990 && tx > -60)) continue;
        // fixed point: p = target - offset(p)
        let x = tx, z = tz;
        for (let it = 0; it < 6; it++) { const [wx, wz] = warp(x, z); x += tx - wx; z += tz - wz; }
        const [wx, wz] = warp(x, z); if (Math.abs(wx - tx) > 0.5 || Math.abs(wz - tz) > 0.5) continue;
        if (inGrid(x, z) || nearBridge(x, z, 24)) continue;
        const indus = indusAt(x, z); if ((indus > 0.5) !== big) continue;
        const hgt = H(x, z);
        const dC = Math.hypot(x - cx, z - cz);
        const urban = sstep(5600, 2300, dC + 1500 * (fbm3(x * 0.0006 + 5, z * 0.0006 + 5) - 0.5)) * sstep(260, 110, hgt) * sstep(1.5, 4.5, hgt);
        if (urban < 0.65 || dC > maxR) continue;
        const lh = hash21(gx, gz); if (lh < 0.20 - indus * 0.1) continue;
        const bkx = Math.floor((tx + 50) / 100), bkz = Math.floor((tz - ST_Z0 + 60) / 120), bh = hash21(bkx + 17, bkz + 17);
        const park = bh < 0.10 && !big, lot = bh >= 0.10 && bh < 0.17;
        if (park || lot) continue;
        const shops = bh >= 0.17 && bh < 0.24 && !big;
        const h22 = hash22(gx + 5, gz + 5);
        const hsx = big ? 0.42 : 0.24 + 0.12 * h22[0], hsz = big ? 0.40 : 0.22 + 0.12 * h22[1];
        const w = hsx * 2 * lx, d = hsz * 2 * lz;
        // the footprint must stay clear of the painted roads and pavements
        let clear = true;
        for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) if (roadD(tx + ox * w / 2, tz + oz * d / 2) < 9) { clear = false; break; }
        if (!clear) continue;
        // ground under the corners (the warp is near-uniform over one lot, so world footprint ~ lot footprint)
        const hs = [H(x - w / 2, z - d / 2), H(x + w / 2, z - d / 2), H(x - w / 2, z + d / 2), H(x + w / 2, z + d / 2)];
        const yMin = Math.min(...hs), yMax = Math.max(...hs); if (yMax - yMin > 6) continue;
        // roof colour: the shader's neighbourhood palette, per lot
        const hoodR = fbm3(x * 0.0011 + 61, z * 0.0011 + 61);
        let rc = hoodR < 0.42 ? [0.09, 0.09, 0.10] : hoodR < 0.52 ? [0.30, 0.14, 0.10] : hoodR < 0.62 ? [0.22, 0.22, 0.23] : [0.24, 0.18, 0.12];
        const mk = hash21(gx + 7, gz + 7) * 0.55, br = 0.85 + 0.3 * hash21(gx + 11, gz + 11);
        rc = rc.map((v, i) => (v + ([0.27, 0.24, 0.21][i] - v) * mk) * br);
        if (shops) rc = [0.30, 0.30, 0.31].map((v) => v * (0.9 + 0.2 * hash21(gx + 3, gz + 3)));
        if (big) { const t = hash21(gx + 3, gz + 3); rc = [0.34 + (0.16 - 0.34) * t, 0.35 + (0.20 - 0.35) * t, 0.36 + (0.24 - 0.36) * t]; }
        const flat = shops || big;
        const sid = SIDING[Math.floor(hash21(gx + 13, gz + 13) * SIDING.length)];
        const wallH = big ? 7 + 5 * lh : shops ? 4.5 + 2 * lh : (lh > 0.75 ? 5.6 : 3.0) + 0.6 * hash21(gx + 21, gz + 21);
        const ridgeZ = hash21(gx + 1, gz + 1) > 0.5;          // the shader splits the roof tone at lf.x = 0 (ridge along z) or lf.y = 0
        out.push({ x, z, y: yMin, w, d, wallH, roofH: flat ? 0.35 : Math.min(w, d) * (0.28 + 0.12 * hash21(gx + 31, gz + 31)), ridgeZ, rc, sid: big ? [0.55, 0.54, 0.52] : shops ? [0.62, 0.58, 0.52] : sid, flat });
      }
    }
  }
  return out;
}

function roofGeometry() {
  // unit gable: footprint [-0.5,0.5]^2, ridge along z at y=1, with a little overhang
  const o = 0.56, P = [
    -o, 0, -o, o, 0, -o, 0, 1, -o,                  // gable ends
    o, 0, o, -o, 0, o, 0, 1, o,
    -o, 0, -o, 0, 1, -o, 0, 1, o, -o, 0, -o, 0, 1, o, -o, 0, o,     // slopes
    o, 0, -o, o, 0, o, 0, 1, o, o, 0, -o, 0, 1, o, 0, 1, -o,
  ];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}

export function createSuburbs() {
  const group = new THREE.Group(), list = suburbPlacements();
  group.userData.count = list.length;
  if (!list.length) return group;
  const wallMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
    vertPars: `varying vec4 vHouse;`,
    vert: `vHouse = vec4((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, length(instanceMatrix[1].xyz));`,
    fragPars: `varying vec4 vHouse;`,
    frag: /* glsl */ `
      // windows in rows on each storey, a door's worth of gap now and then; lit at night, window by window
      vec3 gn = normalize(vWNrm);
      float side = 1.0 - step(0.5, abs(gn.y));
      vec2 tg = normalize(vec2(-gn.z, gn.x) + 1e-5);
      float along = dot(vWPos.xz, tg), hy = vWPos.y - vHouse.y - 3.0, top = vHouse.w - 3.0;
      float sto = floor(hy / 2.8), fy = fract(hy / 2.8), fx = fract(along / 2.6);
      float win = step(abs(fx - 0.5), 0.2) * step(0.32, fy) * step(fy, 0.8) * step(0.0, hy) * step(hy, top - 0.3) * side;
      float far = smoothstep(0.25, 0.9, fwidth(along) / 2.6 + fwidth(hy) / 2.8);
      float wid = hash21(vec2(floor(along / 2.6), sto) + vHouse.xz);
      float winA = mix(win, 0.16 * side * step(0.0, hy), far);
      diffuseColor.rgb = mix(diffuseColor.rgb * (0.9 + 0.1 * step(0.5, fract(hy * 5.0))), vec3(0.05, 0.06, 0.07), winA * 0.85);
      diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(-2.0, 0.6, hy));          // foundation and splash-back
      roughnessFactor = mix(roughnessFactor, 0.15, winA);
      float lit = step(0.55, wid) * uNight;
      totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * winA * mix(lit, uNight * 0.45, far) * 1.1;
      gAmbOcc = 0.85; gEnvOcc = 0.5;`,
    key: 'suburbwall',
  });
  const roofMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }), {
    frag: /* glsl */ `
      // shingle courses, moss in the shade, sun-bleached on the south face
      vec3 gn = normalize(vWNrm);
      float course = 0.85 + 0.15 * step(0.5, fract(vWPos.y * 4.5 + (vWPos.x + vWPos.z) * 0.02));
      float mpp = fwidth(vWPos.y * 4.5);
      diffuseColor.rgb *= mix(course, 0.92, smoothstep(0.3, 0.8, mpp)) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.4));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.12, 0.06), 0.3 * smoothstep(0.6, 0.85, vnoise(vWPos.xz * 0.25)) * step(gn.z, 0.0));
      gAmbOcc = 0.9; gEnvOcc = 0.5;`,
    key: 'suburbroof',
  });
  const wallGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const roofGeo = roofGeometry();
  const walls = new THREE.InstancedMesh(wallGeo, wallMat, list.length), roofs = new THREE.InstancedMesh(roofGeo, roofMat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  list.forEach((h, i) => {
    q.setFromAxisAngle(up, h.ridgeZ ? 0 : Math.PI / 2);
    const sx = h.ridgeZ ? h.w : h.d, sz = h.ridgeZ ? h.d : h.w;
    m.compose(v.set(h.x, h.y - 3, h.z), q, s.set(sx, h.wallH + 3, sz)); walls.setMatrixAt(i, m);
    walls.setColorAt(i, c.setRGB(h.sid[0], h.sid[1], h.sid[2]));
    m.compose(v.set(h.x, h.y + h.wallH, h.z), q, s.set(sx * (h.flat ? 0.92 : 1), h.roofH, sz * (h.flat ? 0.92 : 1))); roofs.setMatrixAt(i, m);
    roofs.setColorAt(i, c.setRGB(h.rc[0], h.rc[1], h.rc[2]));
  });
  walls.castShadow = roofs.castShadow = false; walls.receiveShadow = roofs.receiveShadow = true;
  group.add(...splitInstanced(walls, 500), ...splitInstanced(roofs, 500));
  return group;
}
