// Sastrugi: the wind-carved snow ridges on Rainier's summit dome. Up close the dome's painted relief has to fade out
// (normal-mapped ridges underfoot read as dug tracks), which left the landing spot a flat white plain. These are the
// real thing in 3D around the walker: long low ridges lying along the prevailing wind, each with a blunt, steep prow
// facing into it and a tail tapering away downwind, in fields with bare wind-scoured snow between. They take the
// mountain shader's own snow lighting (sunlit faces white, the lee in sky-blue shade, the sheen at a grazing sun), so
// they sit in the snowfield rather than on it.
import * as THREE from 'three';
import { U, ATM_GLSL } from './atmosphere.js';
import { rainierMesh, wHash21 as hash21, wHash22 as hash22, wNoise as vnoise } from './wildwood.js';

const CAP = 1600, RAD = 85, CELL = 3.2;
const WIND = Math.atan2(0.80, 0.60);              // the mountain shader's wind (0.80, 0.60) in x, z, as a heading from +z

// a ridge one unit long (z, prow at -z), one wide (x) and one high: a sharp crest off centre, the prow a steep blunt
// wall, the tail a long ramp, and the windward flank fluted with small scallops
function ridgeGeometry(seed) {
  const NU = 22, NV = 10, pos = [], idx = [];
  const hs = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233 + seed * 3.7) * 43758.5453; return v - Math.floor(v); };
  const crestOff = (hs(1, 2) - 0.5) * 0.3, bend = (hs(3, 4) - 0.5) * 0.5;
  for (let j = 0; j <= NU; j++) {
    const u = j / NU;
    // prow: up in the first 12 %, then a long fall with a shoulder; the plan narrows toward both ends
    const a = Math.pow(Math.min(1, u / 0.12), 0.6) * Math.pow(1 - u, 1.1) * (1 + 0.25 * Math.sin(u * 9 + seed));
    const w = (0.55 + 0.45 * Math.sin(Math.min(1, u * 1.6) * Math.PI * 0.5)) * (1 - 0.55 * u * u);
    const cx = crestOff + bend * u * u;
    for (let i = 0; i <= NV; i++) {
      const v = i / NV * 2 - 1;
      // the windward (here -x) flank is steeper and fluted, the lee side a smoother slope
      const t = v < 0 ? Math.abs(v) : v, c = Math.pow(1 - t, v < 0 ? 1.25 : 1.8);
      const flute = v < 0 ? 0.08 * Math.sin(u * 40 + seed * 2) * t * (1 - t) : 0;
      const y = a * c * (1 + flute) * (0.9 + 0.2 * hs(j, i));
      pos.push(cx * w + v * 0.5 * w, i === 0 || i === NV || j === 0 || j === NU ? -0.06 : y, u - 0.5);
    }
  }
  for (let j = 0; j < NU; j++) for (let i = 0; i < NV; i++) {
    const a = j * (NV + 1) + i, b = a + 1, c = a + NV + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createSastrugi() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uHazeK: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying float vFade;
      uniform float uTime;
      void main() {
        // one right at the camera would stand as a white wall across the lens: it settles into the snow as you come up
        vec3 o = (modelMatrix * instanceMatrix[3]).xyz;
        float dO = length(cameraPosition.xz - o.xz), sq = smoothstep(2.0, 6.0, dO);
        // and further off each sinks back into the snow: seen low across the dome from a few dozen metres, a ridge
        // brighter than the snowfield round it read as a white dash, a field of them as scraps of paper
        float sink = 1.0 - smoothstep(30.0, ${(RAD - 8).toFixed(1)}, dO);
        vec4 w = modelMatrix * instanceMatrix * vec4(position.x, position.y * sq * sink, position.z, 1.0);
        w.y -= (1.0 - sink) * 0.25;
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * transpose(inverse(mat3(instanceMatrix))) * normal);   // (the ridge is scaled very unevenly)
        vFade = 1.0 - smoothstep(${(RAD - 25).toFixed(1)}, ${RAD.toFixed(1)}, length(cameraPosition.xz - w.xz));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying float vFade;
      uniform float uHazeK;
      ${ATM_GLSL}
      void main() {
        vec3 nn = normalize(vN);
        // fade out by sinking the relief into the dome's own shading: far ridges flatten toward its normal
        nn = normalize(mix(vec3(0.0, 1.0, 0.0), nn, vFade));
        vec3 toCam = cameraPosition - vW; float cd = length(toCam); vec3 vdir = toCam / cd;
        // wind-polished crust: the same pale blue-white as the snowfield, a touch brighter where it is fresh at the crest
        vec3 alb = vec3(0.80, 0.84, 0.90) * (0.97 + 0.06 * nn.y);
        // the crust's own mottling, as on the snowfield around it (a plain white solid read as plaster)
        vec2 q = vW.xz * 1.7 + vW.y; vec2 qi = floor(q), qf = fract(q); qf = qf * qf * (3.0 - 2.0 * qf);
        float mn = mix(mix(hash21(qi), hash21(qi + vec2(1, 0)), qf.x), mix(hash21(qi + vec2(0, 1)), hash21(qi + vec2(1, 1)), qf.x), qf.y);
        alb *= 0.93 + 0.07 * mn;
        float ndl = max(dot(nn, uLightDir), 0.0);
        float wrap = max(dot(nn, uLightDir) * 0.5 + 0.5, 0.0);
        vec3 ambS = uAmb * vec3(0.88, 0.97, 1.14) * (0.42 + 0.48 * nn.y);
        vec3 col = alb * (uLightCol * (ndl * 0.85 + wrap * wrap * 0.10) / 3.14159 * 2.6 + ambS);
        float nv = max(dot(nn, vdir), 0.0);
        float sheen = pow(max(dot(reflect(-uLightDir, nn), vdir), 0.0), 6.0) * (0.06 + 0.94 * pow(1.0 - nv, 4.0));
        col += uLightCol * sheen * 0.32 * (1.0 - uNight);
        float glint = step(0.993, hash21(floor(vW.xz * 9.0 + vW.y * 5.0))) * pow(max(dot(reflect(-uLightDir, nn), vdir), 0.0), 10.0);
        col += uLightCol * glint * 0.5 * (1.0 - smoothstep(10.0, 30.0, cd));
        col = applyFogK(col, vW, uHazeK);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const kinds = [1, 2, 3].map((s) => {
    const im = new THREE.InstancedMesh(ridgeGeometry(s), mat, CAP);
    im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return im;
  });
  const cache = new Map();
  // the ridge in cell (i, j), or null: only on the gentle snow of the upper dome, in fields between scoured patches
  function ridge(i, j) {
    const key = i * 100003 + j;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    const [ox, oz] = hash22(i + 701, j + 701), x = (i + 0.1 + 0.8 * ox) * CELL, z = (j + 0.1 + 0.8 * oz) * CELL;
    const rm = rainierMesh(x, z);
    if (rm && rm[1] > 0.62) {
      const field = vnoise(x * 0.035 + 7, z * 0.035 + 3) * 0.7 + vnoise(x * 0.11, z * 0.11) * 0.3;
      if (hash21(i + 703, j + 703) < (field - 0.3) * 2.2) {
        const e = 2, a = rainierMesh(x + e, z), b = rainierMesh(x, z + e);
        if (a && b) {
          const gx = (a[0] - rm[0]) / e, gz = (b[0] - rm[0]) / e;
          if (gx * gx + gz * gz < 0.16) {
            const s = hash21(i + 705, j + 705), big = hash21(i + 707, j + 707) < 0.15;
            const L = (big ? 3.5 : 1.4) + (big ? 3.0 : 2.0) * s;
            out = { x, z, y: rm[0], gx, gz, L, W: L * (0.18 + 0.1 * hash21(i + 709, j + 709)), H: L * (0.032 + 0.026 * hash21(i + 711, j + 711)) * (0.6 + 0.6 * field),
              hd: WIND + (hash21(i + 713, j + 713) - 0.5) * 0.45 + (vnoise(x * 0.02, z * 0.02) - 0.5) * 0.6, kind: (i * 7 + j * 13) % 3 };
          }
        }
      }
    }
    if (cache.size > 40000) cache.clear();
    cache.set(key, out);
    return out;
  }
  const m4 = new THREE.Matrix4();
  let lastX = 1e9, lastZ = 1e9, acc = 1;
  const g = new THREE.Group(); g.add(...kinds);
  g.userData.update = (cam, dt) => {
    acc += dt; if (acc < 0.25) return; acc = 0;
    if (Math.abs(cam.x - lastX) < 3 && Math.abs(cam.z - lastZ) < 3) return;
    lastX = cam.x; lastZ = cam.z;
    const n = [0, 0, 0];
    const rmC = rainierMesh(cam.x, cam.z);
    if (rmC && rmC[1] > 0.55 && cam.y - rmC[0] < 150) {
      const i0 = Math.floor((cam.x - RAD) / CELL), i1 = Math.floor((cam.x + RAD) / CELL), j0 = Math.floor((cam.z - RAD) / CELL), j1 = Math.floor((cam.z + RAD) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const r = ridge(i, j); if (!r) continue;
        if (Math.hypot(r.x - cam.x, r.z - cam.z) > RAD || n[r.kind] >= CAP) continue;
        // local axes: across (x), up and along the wind (z), the card sheared onto the slope so it sits flush
        const s = Math.sin(r.hd), c = Math.cos(r.hd);
        const ax = c * r.W, az = -s * r.W, lx = s * r.L, lz = c * r.L;
        m4.set(ax, 0, lx, r.x,
          r.gx * ax + r.gz * az, r.H, r.gx * lx + r.gz * lz, r.y - 0.02,
          az, 0, lz, r.z,
          0, 0, 0, 1);
        kinds[r.kind].setMatrixAt(n[r.kind]++, m4);
      }
    }
    kinds.forEach((im, k) => { im.count = n[k]; im.instanceMatrix.needsUpdate = true; });
  };
  return g;
}
