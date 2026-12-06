// Small things in the air: tyre smoke when the car slides, spray off a wet road, dust where the dragon lands,
// splashes, float-plane wake. One pooled point cloud, soft round sprites lit by the time of day.
import * as THREE from 'three';
import { U } from './atmosphere.js';

const MAX = 700;
export class Particles {
  constructor(scene) {
    this.n = 0; this.p = new Float32Array(MAX * 3); this.v = new Float32Array(MAX * 3); this.life = new Float32Array(MAX); this.span = new Float32Array(MAX);
    this.info = new Float32Array(MAX * 4);           // size0, growth, alpha, shade (0 dark smoke .. 1 white spray)
    this.aInfo = new Float32Array(MAX * 4); this.aAge = new Float32Array(MAX); this.seed = new Float32Array(MAX); this.aSeed = new Float32Array(MAX);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aInfo', new THREE.BufferAttribute(this.aInfo, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAge', new THREE.BufferAttribute(this.aAge, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSeed', new THREE.BufferAttribute(this.aSeed, 1).setUsage(THREE.DynamicDrawUsage));
    this.uPx = { value: 800 };
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uPx: this.uPx, uLightCol: U.uLightCol, uAmb: U.uAmb, uNight: U.uNight },
      vertexShader: /* glsl */ `attribute vec4 aInfo; attribute float aAge; attribute float aSeed; uniform float uPx; varying float vA; varying float vShade; varying float vSeed;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = min((aInfo.x + aInfo.y * aAge) * uPx / max(-mv.z, 0.1), 420.0);
          vA = aInfo.z * smoothstep(0.0, 0.08, aAge) * (1.0 - aAge) * (1.0 - aAge); vShade = aInfo.w; vSeed = aSeed; }`,
      fragmentShader: /* glsl */ `uniform vec3 uLightCol, uAmb; uniform float uNight; varying float vA; varying float vShade; varying float vSeed;
        void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (r > 1.0) discard;
          float soft = (1.0 - r * r); soft *= soft;
          // a puff is never a clean disc: break it into clumps, each puff its own (turned and shifted by its seed, so
          // a cloud of them does not line up into one repeating pattern)
          float sa = vSeed * 6.2832; vec2 cq = mat2(cos(sa), sin(sa), -sin(sa), cos(sa)) * q * 6.0 + vSeed * 37.0;
          soft *= 0.68 + 0.32 * sin(cq.x * 1.7 + sin(cq.y * 2.3)) * sin(cq.y * 1.9 + sin(cq.x * 1.3));
          vec3 lit = uAmb * 1.6 + uLightCol * 0.16 * (1.0 - uNight) + vec3(0.06, 0.05, 0.04) * uNight;
          gl_FragColor = vec4(mix(vec3(0.55, 0.53, 0.50), vec3(1.0), vShade) * lit, vA * soft); }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; this.points.renderOrder = 8; g.setDrawRange(0, 0);
    scene.add(this.points);
  }
  /** One puff. o: { size, grow, alpha, shade, life } */
  emit(x, y, z, vx, vy, vz, o) {
    let i = this.n; if (i >= MAX) i = Math.floor(Math.random() * MAX); else this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z; this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = 0; this.span[i] = o.life; this.info[i * 4] = o.size; this.info[i * 4 + 1] = o.grow; this.info[i * 4 + 2] = o.alpha; this.info[i * 4 + 3] = o.shade; this.seed[i] = Math.random();
  }
  burst(n, x, y, z, spread, up, o) { for (let k = 0; k < n; k++) { const a = Math.random() * 6.283, s = spread * (0.3 + 0.7 * Math.random()); this.emit(x, y, z, Math.cos(a) * s, up * (0.4 + 0.6 * Math.random()), Math.sin(a) * s, o); } }
  update(dt, pxScale) {
    this.uPx.value = pxScale;
    let n = this.n; const p = this.p, v = this.v;
    for (let i = 0; i < n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.span[i]) {                                // swap the last live particle into this slot
        n--; if (i !== n) { for (let k = 0; k < 3; k++) { p[i * 3 + k] = p[n * 3 + k]; v[i * 3 + k] = v[n * 3 + k]; } for (let k = 0; k < 4; k++) this.info[i * 4 + k] = this.info[n * 4 + k]; this.life[i] = this.life[n]; this.seed[i] = this.seed[n]; this.span[i] = this.span[n]; }
        i--; continue;
      }
      const grav = this.info[i * 4 + 3] > 0.8 ? -7.5 : 0.35, drag = Math.exp(-dt * 1.6);
      v[i * 3] *= drag; v[i * 3 + 2] *= drag; v[i * 3 + 1] = v[i * 3 + 1] * drag + grav * dt;
      p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt;
    }
    this.n = n;
    for (let i = 0; i < n; i++) { this.aAge[i] = this.life[i] / this.span[i]; this.aSeed[i] = this.seed[i]; for (let k = 0; k < 4; k++) this.aInfo[i * 4 + k] = this.info[i * 4 + k]; }
    const g = this.points.geometry; g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true; g.attributes.aInfo.needsUpdate = true; g.attributes.aAge.needsUpdate = true; g.attributes.aSeed.needsUpdate = true;
  }
}
