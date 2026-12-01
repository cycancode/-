// Mount Rainier (a real displaced mesh with glaciers) plus the Olympic and Cascade ranges on the horizon.
import * as THREE from 'three';
import { RAINIER } from './world.js';
import { U, ATM_GLSL } from './atmosphere.js';
import { fbm, ridged, smoothstep } from './util.js';

const mountainMat = (extra = '') => new THREE.ShaderMaterial({
  uniforms: { ...U, uPeak: { value: RAINIER.h }, uHazeK: { value: 1 } },
  vertexShader: /* glsl */ `
    varying vec3 vW; varying vec3 vN; varying float vH;
    attribute float aH;
    void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vH = aH;
      gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */ `
    varying vec3 vW; varying vec3 vN; varying float vH;
    uniform float uPeak, uHazeK;
    ${ATM_GLSL}
    void main(){
      vec3 n = normalize(vN);
      vec2 p = vW.xz;
      float h = vH;                       // 0..1 of summit height
      float slope = 1.0 - n.y;
      float dn = fbm(p * 0.0022) ;
      float fine = vnoise(p * 0.02);
      // perturb the normal with fine ridges so the flanks catch raking light
      vec3 nn = normalize(n + vec3(vnoise(p * 0.006) - 0.5, 0.0, vnoise(p * 0.006 + 40.0) - 0.5) * 0.55);
      float snowLine = 0.34 + (dn - 0.5) * 0.22 ${extra};
      float snow = smoothstep(snowLine - 0.03, snowLine + 0.06, h - slope * 0.20 + (fine - 0.5) * 0.08);
      // dark cleavers and rock bands breaking through the ice
      float crag = smoothstep(0.42, 0.62, vnoise(p * 0.0042 + 2.0) * vnoise(p * 0.0125 + 7.0) * 2.4 + slope * 0.9) * (1.0 - smoothstep(0.80, 0.97, h));
      snow *= 1.0 - crag * 0.85;
      float tree = smoothstep(0.20, 0.13, h + (dn - 0.5) * 0.1);
      vec3 rock = mix(vec3(0.10, 0.095, 0.105), vec3(0.17, 0.15, 0.14), fine);
      vec3 forest = mix(vec3(0.014, 0.034, 0.022), vec3(0.03, 0.06, 0.03), dn);
      vec3 alb = mix(rock, forest, tree);
      // glaciers: blue ice in the crevassed zones
      vec3 snowC = mix(vec3(0.86, 0.90, 0.96), vec3(0.62, 0.74, 0.90), smoothstep(0.55, 0.8, vnoise(p * 0.004 + 9.0)) * 0.5);
      alb = mix(alb, snowC, snow);
      float ndl = max(dot(nn, uLightDir), 0.0);
      float wrap = max(dot(nn, uLightDir) * 0.5 + 0.5, 0.0);
      vec3 col = alb * (uLightCol * (ndl * 0.85 + wrap * wrap * 0.10 * snow) / 3.14159 * 2.6 + uAmb * (0.55 + 0.45 * nn.y));
      // city glow never reaches here; moonlit snow stays faintly visible
      col = applyFogK(col, vW, uHazeK);
      gl_FragColor = vec4(col, 1.0);
    }`,
});

function rainierHeight(px, pz) {
  const R = RAINIER.r, r = Math.hypot(px, pz) / R;
  if (r >= 1) return 0;
  const th = Math.atan2(pz, px);
  let h = 0.60 * Math.exp(-Math.pow(r / 0.19, 1.65)) + 0.40 * Math.exp(-Math.pow(r / 0.5, 2.0));
  // flattened triple summit
  h = h > 0.93 ? 0.93 + (h - 0.93) * 0.35 : h;
  h += 0.035 * Math.exp(-((px - 500) ** 2 + (pz + 300) ** 2) / (420 * 420));
  h += 0.028 * Math.exp(-((px + 620) ** 2 + (pz - 250) ** 2) / (380 * 380));
  const flank = smoothstep(0.03, 0.14, r) * (1 - smoothstep(0.45, 0.95, r));
  // radial cleavers and glacial valleys
  const rad = ridged(th * 2.6 + 5, r * 2.2 + 1, 4) - 0.45;
  h += rad * 0.17 * flank;
  h += (ridged(px * 0.00055 + 9, pz * 0.00055 + 3, 5) - 0.5) * 0.15 * flank;
  // Little Tahoma on the eastern shoulder
  h += 0.15 * Math.exp(-((px - 1900) ** 2 + (pz + 400) ** 2) / (520 * 520));
  // forested foothills
  const foot = smoothstep(0.22, 0.6, r);
  h += foot * 0.17 * ridged(px * 0.00042 + 50, pz * 0.00042 + 20, 5);
  h *= 1 - smoothstep(0.82, 1.0, r);
  return Math.max(h, 0) * RAINIER.h;
}

function buildRainier() {
  const N = 260, S = RAINIER.r * 2;
  const pos = new Float32Array(N * N * 3), aH = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i / (N - 1) - 0.5) * S, z = (j / (N - 1) - 0.5) * S;
    const k = j * N + i, h = rainierHeight(x, z);
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z; aH[k] = h / RAINIER.h;
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let k = 0;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mountainMat());
  m.position.set(RAINIER.x, -30, RAINIER.z);
  m.frustumCulled = false;
  return m;
}

// A jagged range drawn as a displaced band of terrain along an arc around the city.
function buildRange({ cx, cz, radius, a0, a1, height, depth, seed, snow }) {
  const NA = 420, ND = 14;
  const pos = [], aH = [], idx = [];
  for (let i = 0; i <= NA; i++) {
    const t = i / NA, a = a0 + (a1 - a0) * t;
    const ends = smoothstep(0, 0.07, t) * (1 - smoothstep(0.93, 1, t));
    const crest = (0.35 + 0.65 * ridged(t * 9 + seed, seed * 1.7, 5)) * (0.55 + 0.6 * fbm(t * 2.2 + seed * 3, 1.5, 3)) * ends;
    for (let j = 0; j <= ND; j++) {
      const s = j / ND;                         // 0 near edge, 1 far edge
      const r = radius + (s - 0.45) * depth;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const prof = Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.05)), 0.8);
      const rough = 0.72 + 0.5 * ridged(x * 0.0005 + seed, z * 0.0005, 4);
      const h = height * crest * prof * rough;
      pos.push(x, h - 20, z); aH.push((h / height) * snow);
    }
  }
  for (let i = 0; i < NA; i++) for (let j = 0; j < ND; j++) {
    const a = i * (ND + 1) + j, b = a + 1, c = a + ND + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = mountainMat();
  mat.side = THREE.DoubleSide;
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

export function createMountains() {
  const grp = new THREE.Group();
  grp.add(buildRainier());
  const P = Math.PI;
  // Olympics: across the Sound to the west (-X), snowy and serrated
  grp.add(buildRange({ cx: 400, cz: 400, radius: 17500, a0: P * 0.62, a1: P * 1.42, height: 1900, depth: 7000, seed: 3.1, snow: 0.78 }));
  // Cascades: the long wall to the east (+X)
  grp.add(buildRange({ cx: 400, cz: 400, radius: 18500, a0: -P * 0.47, a1: P * 0.40, height: 1500, depth: 8000, seed: 8.4, snow: 0.62 }));
  // nearer forested ridges for depth layering
  grp.add(buildRange({ cx: 400, cz: 400, radius: 11000, a0: -P * 0.40, a1: P * 0.30, height: 520, depth: 5000, seed: 14.2, snow: 0.2 }));
  grp.add(buildRange({ cx: 400, cz: 400, radius: 9500, a0: P * 0.70, a1: P * 1.30, height: 380, depth: 4000, seed: 21.7, snow: 0.15 }));
  return grp;
}
