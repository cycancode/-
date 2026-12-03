// Time trials: drive into a white beam to start, then through the rings in order. Best times are kept on this device.
import * as THREE from 'three';
import { H } from './world.js';
import { U } from './atmosphere.js';

const ROUTES = [
  { name: '市中心冲刺', start: [298.25, 330], gates: [[300, 480], [300, 720], [400, 720], [500, 720], [500, 480], [500, 240], [400, 240], [300, 240]] },
  { name: '下山到港口', start: [98.25, -760], gates: [[100, -480], [100, -240], [100, 0], [100, 240], [0, 240], [0, 480], [0, 720], [0, 900]] },
  { name: '先锋广场环线', start: [401.75, 1560], gates: [[400, 1440], [400, 1200], [300, 1200], [200, 1200], [200, 960], [200, 720], [300, 720], [400, 720], [400, 960]] },
];
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const load = (i) => { try { return parseFloat(localStorage.getItem('ec-race-' + i)) || 0; } catch { return 0; } };
const save = (i, t) => { try { localStorage.setItem('ec-race-' + i, t.toFixed(2)); } catch { /* private window: best time lasts for the session only */ } };

export class Races {
  constructor(scene) {
    this.active = -1; this.gate = 0; this.t = 0; this.best = ROUTES.map((r, i) => load(i));
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uNight: U.uNight },
      vertexShader: `varying vec2 vUv; varying float vFace, vFade, vFar; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFace = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        float dd = length(mv.xyz); vFade = mix(1.0, 0.12, smoothstep(90.0, 420.0, dd)); vFar = smoothstep(200.0, 70.0, dd);
        gl_Position = projectionMatrix * mv; }`,
      // a cyan light tube in the colour of the race rings: a crisp bright rim and a dim core, so up close it reads as a
      // marker you drive into rather than a white haze over the street. The chequered start line is a band around its foot.
      fragmentShader: `uniform float uNight; varying vec2 vUv; varying float vFace, vFade, vFar; void main(){
        float h = vUv.y;
        float chk = step(0.5, fract(vUv.x * 18.0)) == step(0.5, fract(h * 48.0)) ? 1.0 : 0.08;
        float band = step(h, 0.12);
        float rim = pow(1.0 - vFace, 3.0), core = 0.10 * vFace;
        float rise = exp(-h * 2.8) * 0.9 + 0.06;                                  // bright at the foot, a thin thread at the top
        float scan = 0.85 + 0.15 * step(0.5, fract(h * 40.0));
        vec3 glow = vec3(0.30, 0.85, 1.0) * (rim * 1.3 + core) * rise * scan * (1.0 - band) * vFade * mix(1.0, 0.38, uNight);
        gl_FragColor = vec4(glow + vec3(1.3) * chk * band * vFar * mix(1.0, 0.5, uNight), 1.0); }`,
    });
    const beamGeo = new THREE.CylinderGeometry(2.4, 2.4, 16, 36, 1, true).translate(0, 8, 0);      // a marker, not a landmark: the minimap finds it from afar
    this.starts = ROUTES.map((r) => { const m = new THREE.Mesh(beamGeo, beamMat); m.position.set(r.start[0], H(r.start[0], r.start[1]), r.start[1]); m.frustumCulled = false; scene.add(m); return m; });
    const ringGeo = new THREE.TorusGeometry(6.2, 0.32, 10, 56);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 2.0, 2.6) }));
    this.next = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 2.0, 2.6), transparent: true, opacity: 0.28 }));
    this.ring.visible = this.next.visible = false; scene.add(this.ring, this.next);
  }
  place(mesh, r, i) {
    const g = r.gates[i], p = i > 0 ? r.gates[i - 1] : r.start;
    mesh.position.set(g[0], H(g[0], g[1]) + 4.6, g[1]); mesh.rotation.set(0, Math.atan2(g[0] - p[0], g[1] - p[1]), 0); mesh.visible = true;
  }
  show() {
    const r = ROUTES[this.active];
    this.place(this.ring, r, this.gate);
    if (this.gate + 1 < r.gates.length) this.place(this.next, r, this.gate + 1); else this.next.visible = false;
  }
  stop() { this.active = -1; this.ring.visible = this.next.visible = false; for (const s of this.starts) s.visible = true; }
  target() { return this.active >= 0 ? ROUTES[this.active].gates[this.gate] : null; }
  status() { const r = ROUTES[this.active]; return `${r.name} ${fmt(this.t)} · ${this.gate + 1}/${r.gates.length}`; }
  /** car: the Player while driving, else null. Returns { say, secs, good } when something happens. */
  update(dt, car) {
    if (this.active < 0) {
      if (!car) return null;
      for (let i = 0; i < ROUTES.length; i++) {
        const s = ROUTES[i].start;
        if (Math.hypot(car.pos.x - s[0], car.pos.z - s[1]) < 3.2) {
          this.active = i; this.gate = 0; this.t = 0; for (const m of this.starts) m.visible = false; this.show();
          return { say: `${ROUTES[i].name} · ${ROUTES[i].gates.length} 个光环 · ${this.best[i] ? '最佳 ' + fmt(this.best[i]) : '还没有成绩'} · 开始！`, secs: 5, good: true };
        }
      }
      return null;
    }
    if (!car) { this.stop(); return { say: '比赛放弃了', secs: 3 }; }
    this.t += dt;
    const r = ROUTES[this.active], g = r.gates[this.gate];
    if (Math.hypot(car.pos.x - g[0], car.pos.z - g[1]) < 8.5) {
      this.gate++;
      if (this.gate >= r.gates.length) {
        const i = this.active, t = this.t, old = this.best[i], rec = !old || t < old;
        if (rec) { this.best[i] = t; save(i, t); }
        this.stop();
        return { say: `${r.name} 完成，用时 ${fmt(t)}${rec ? (old ? ` · 新纪录，快了 ${(old - t).toFixed(1)} 秒` : ' · 第一次上榜') : ` · 最佳是 ${fmt(old)}`}`, secs: 8, good: true };
      }
      this.show();
      return { say: '', good: true };
    }
    if (this.t > 300) { this.stop(); return { say: '比赛超时', secs: 3 }; }
    return null;
  }
}
