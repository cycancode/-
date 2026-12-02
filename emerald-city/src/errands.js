// Errands: something to do. Pudding runs bubble tea across town against the clock, by car or on foot.
// A gold beam marks a shop with an order waiting; a green beam marks where it has to go.
import * as THREE from 'three';
import { H } from './world.js';
import { rng } from './util.js';

const PLACES = [
  { name: 'Kerry Park', x: 106, z: -668 }, { name: 'the Space Needle', x: 206, z: -160 }, { name: 'Belltown', x: 206, z: 300 },
  { name: 'Pike Place Market', x: 94, z: 596 }, { name: 'the Great Wheel', x: 6, z: 905 }, { name: 'Westlake', x: 406, z: 540 },
  { name: 'the Financial District', x: 306, z: 1020 }, { name: 'Pioneer Square', x: 194, z: 1500 }, { name: 'First Hill', x: 706, z: 900 },
  { name: 'South Lake Union', x: 606, z: 60 }, { name: 'Lower Queen Anne', x: 94, z: -300 }, { name: 'the ferry terminal', x: 6, z: 1260 },
  { name: 'Denny Way', x: 506, z: 180 }, { name: 'Capitol Hill', x: 794, z: 420 }, { name: 'the stadiums', x: 394, z: 1620 },
];
const ORDERS = ['three brown-sugar bobas', 'a taro slush, extra pearls', 'two oat-milk matchas', 'one enormous mango tea', 'a dozen egg tarts', 'four lychee sodas'];

function beam(color) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uCol: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `varying vec2 vUv; uniform vec3 uCol; uniform float uTime;
      void main(){
        float h = vUv.y, base = exp(-h * 9.0) * 1.6 + exp(-h * 2.2) * 0.35;
        float bands = 0.75 + 0.25 * sin(h * 60.0 - uTime * 4.0);
        gl_FragColor = vec4(uCol * 2.6 * base * bands, 1.0);
      }`,
  });
  const g = new THREE.Group();
  const col = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 46, 40, 1, true).translate(0, 23, 0), mat); col.frustumCulled = false;
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.6, 48).rotateX(-Math.PI / 2).translate(0, 0.06, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  g.add(col, ring); g.visible = false; g.userData.mat = mat; return g;
}

export class Errands {
  constructor(scene) {
    this.R = rng(4242); this.cash = 0; this.done = 0; this.state = 'offer'; this.t = 0; this.limit = 0; this.from = null; this.to = null; this.order = '';
    this.pick = beam(0xffb326); this.drop = beam(0x35e08a); scene.add(this.pick, this.drop);
    this.next(null);
  }
  next(near) {
    // offer the next job somewhere else, not too far from where the last one ended
    let best = null, tries = 0;
    while (tries++ < 30) { const p = PLACES[Math.floor(this.R() * PLACES.length)]; if (p === this.from || p === this.to) continue; const d = near ? Math.hypot(p.x - near.x, p.z - near.z) : 300; if (d > 120 && (!best || d < best.d)) best = { p, d }; if (best && tries > 6) break; }
    this.from = (best || { p: PLACES[0] }).p; this.state = 'offer'; this.place(this.pick, this.from); this.drop.visible = false;
  }
  place(b, p) { b.position.set(p.x, H(p.x, p.z), p.z); b.visible = true; }
  /** Where the radar should point, or null. */
  target() { const p = this.state === 'carry' ? this.to : this.from; return p ? [p.x, p.z] : null; }
  /** pos = { x, z }, speed in m/s. Returns a message for the HUD when something happens. */
  update(dt, t, pos, speed) {
    this.pick.userData.mat.uniforms.uTime.value = t; this.drop.userData.mat.uniforms.uTime.value = t;
    if (!pos) return null;
    if (this.state === 'offer') {
      if (Math.hypot(pos.x - this.from.x, pos.z - this.from.z) < 3.4 && speed < 9) {
        let to = null, guard = 0; while ((!to || to === this.from || Math.hypot(to.x - this.from.x, to.z - this.from.z) < 260) && guard++ < 40) to = PLACES[Math.floor(this.R() * PLACES.length)];
        this.to = to; this.order = ORDERS[Math.floor(this.R() * ORDERS.length)];
        const dist = Math.abs(to.x - this.from.x) + Math.abs(to.z - this.from.z);
        this.limit = Math.round(22 + dist / 11.5); this.t = this.limit; this.state = 'carry'; this.pick.visible = false; this.place(this.drop, to);
        return { say: `Order up: ${this.order} for ${to.name} · ${this.limit} s before the ice melts`, secs: 6 };
      }
    } else if (this.state === 'carry') {
      this.t -= dt;
      if (Math.hypot(pos.x - this.to.x, pos.z - this.to.z) < 3.6 && speed < 9) {
        const tip = Math.round(8 + Math.max(0, this.t) * 0.9), pay = 12 + tip; this.cash += pay; this.done++;
        const where = this.to; this.next(where);
        return { say: `Delivered with ${Math.max(0, this.t).toFixed(0)} s to spare · $${pay} · next order at ${this.from.name}`, secs: 6, paid: pay };
      }
      if (this.t <= 0) { const where = this.to; this.next(where); return { say: `The ice melted. Pudding drank it. Next order at ${this.from.name}`, secs: 6, failed: true }; }
    }
    return null;
  }
  /** One-line status for the HUD. */
  status() {
    const cash = `$${this.cash}`;
    if (this.state === 'carry') { const s = Math.max(0, Math.ceil(this.t)); return `${cash}   BOBA ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
    return `${cash}   ORDER WAITING`;
  }
}
