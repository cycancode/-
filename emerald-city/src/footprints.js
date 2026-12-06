// Footprints in the snow. On Rainier's snowfields every footfall of the dragon presses a print: a rounded pad with
// three toe dents, the hollow in blue shade with its sun-facing wall lit, a little crushed rim, and the trail fading
// out after a minute or so. Drawn as small ground-hugging cards that darken the snow under them (multiply blend), so
// they take the snow's own lighting, fog and colour.
import * as THREE from 'three';
import { U } from './atmosphere.js';
import { rainierMesh } from './wildwood.js';

const CAP = 160, LIFE = 75;

export function createFootprints() {
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const aT = new THREE.InstancedBufferAttribute(new Float32Array(CAP).fill(-1e4), 1), aS = new THREE.InstancedBufferAttribute(new Float32Array(CAP), 1);
  aT.setUsage(THREE.DynamicDrawUsage); aS.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aT', aT); geo.setAttribute('aS', aS);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime, uLightDir: U.uLightDir, uNight: U.uNight },
    vertexShader: /* glsl */ `
      attribute float aT, aS;
      uniform float uTime; uniform vec3 uLightDir;
      varying vec2 vUv; varying float vA; varying vec2 vSun;
      void main() {
        vUv = (uv - 0.5) * 2.0; vUv.x *= aS; vUv.y = -vUv.y;          // toes toward +z (the plane's uv runs the other way); mirrored for the left foot
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        float age = uTime - aT;
        vec3 cam = cameraPosition - wp.xyz;
        vA = (1.0 - smoothstep(${(LIFE * 0.6).toFixed(1)}, ${LIFE.toFixed(1)}, age)) * step(0.0, age) * (1.0 - smoothstep(30.0, 45.0, length(cam)));
        // the sun in the print's own frame (x across the foot, y toward the toes)
        vec2 rt = normalize(instanceMatrix[0].xz), fw = normalize(instanceMatrix[2].xz);
        vec2 s = normalize(uLightDir.xz + 1e-4);
        vSun = vec2(dot(s, rt) * aS, dot(s, fw)) * smoothstep(0.0, 0.25, uLightDir.y);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying vec2 vUv; varying float vA; varying vec2 vSun;
      // signed distance to the print: a rounded heel pad and three toe dents at the front
      float sdE(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return (length(q) - 1.0) * min(r.x, r.y); }
      float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
      void main() {
        vec2 p = vUv;
        float d = sdE(p, vec2(0.0, -0.18), vec2(0.50, 0.58));
        d = smin(d, sdE(p, vec2(-0.40, 0.52), vec2(0.17, 0.24)), 0.08);
        d = smin(d, sdE(p, vec2(0.0, 0.66), vec2(0.18, 0.26)), 0.08);
        d = smin(d, sdE(p, vec2(0.40, 0.52), vec2(0.17, 0.24)), 0.08);
        float aa = fwidth(d) + 0.01;
        float inside = 1.0 - smoothstep(-aa, aa, d);
        float depth = smoothstep(0.0, -0.22, d);
        // the hollow's walls: the one facing the sun catches it, the one with its back to the sun is in shade
        vec2 g = normalize(vec2(dFdx(d), dFdy(d)) + 1e-5);
        vec2 gp = normalize(vec2(sdE(p + vec2(0.02, 0.0), vec2(0.0, -0.18), vec2(0.50, 0.58)) - sdE(p - vec2(0.02, 0.0), vec2(0.0, -0.18), vec2(0.50, 0.58)),
                                 sdE(p + vec2(0.0, 0.02), vec2(0.0, -0.18), vec2(0.50, 0.58)) - sdE(p - vec2(0.0, 0.02), vec2(0.0, -0.18), vec2(0.50, 0.58))) + 1e-5);
        float wall = smoothstep(0.0, -0.12, d) * (1.0 - smoothstep(-0.12, -0.3, d));
        float lit = dot(gp, -vSun);
        vec3 shade = mix(vec3(0.80, 0.86, 0.97), vec3(0.62, 0.71, 0.88), depth);          // blue shade in the hollow
        shade = mix(shade, vec3(1.0), clamp(lit, 0.0, 1.0) * wall * 0.8);                  // the lit wall
        shade = mix(shade, vec3(0.55, 0.64, 0.82), clamp(-lit, 0.0, 1.0) * wall * 0.5);   // the shaded wall
        // crushed snow just outside the edge: a faint grey ring of broken crust
        float rim = smoothstep(0.12, 0.0, d) * smoothstep(-0.02, 0.03, d);
        shade = mix(shade, vec3(0.90, 0.92, 0.96), rim * (1.0 - inside));
        float k = max(inside, rim * 0.6) * vA * mix(1.0, 0.5, uNight);
        gl_FragColor = vec4(mix(vec3(1.0), shade, k), 1.0);
      }`,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const im = new THREE.InstancedMesh(geo, mat, CAP);
  im.count = CAP; im.frustumCulled = false; im.renderOrder = 3;
  const m4 = new THREE.Matrix4(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < CAP; i++) im.setMatrixAt(i, zero);
  let next = 0, side = 1;
  const hAt = (x, z) => { const r = rainierMesh(x, z); return r ? r[0] : null; };
  /** A footfall at the walker's position: leaves a print if this is Rainier's snow. */
  im.userData.step = (pos, heading) => {
    const r = rainierMesh(pos.x, pos.z); if (!r || r[1] < 0.45) return;
    side = -side;
    const s = Math.sin(heading), c = Math.cos(heading);                 // heading: 0 faces +z
    const x = pos.x + c * 0.17 * side, z = pos.z - s * 0.17 * side;
    const y0 = hAt(x, z), yx = hAt(x + 0.3, z), yz = hAt(x, z + 0.3); if (y0 === null || yx === null || yz === null) return;
    const gx = (yx - y0) / 0.3, gz = (yz - y0) / 0.3;
    // across (x), up (y) and along (z) the foot, the card sheared onto the slope
    const W = 0.30, L = 0.40;
    m4.set(c * W, 0, s * L, x,
      (gx * c - gz * s) * W, 1, (gx * s + gz * c) * L, y0 + 0.02,
      -s * W, 0, c * L, z,
      0, 0, 0, 1);
    im.setMatrixAt(next, m4); im.instanceMatrix.needsUpdate = true;
    aT.array[next] = U.uTime.value; aT.needsUpdate = true;
    aS.array[next] = side; aS.needsUpdate = true;
    next = (next + 1) % CAP;
  };
  return im;
}
