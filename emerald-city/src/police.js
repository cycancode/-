// A light wanted system: knock people over or ram traffic and Seattle's finest come looking.
// Cruisers keep to the street grid until they have you in sight, then drive straight at you.
import * as THREE from 'three';
import { rng, clamp, damp } from './util.js';
import { aveX, stZ, N_AVE, N_ST, inPark } from './world.js';
import { assembleCar } from './car.js';
import { terrainPose } from './vehicle.js';
import { makeGlows } from './props.js';
import { MB } from './util.js';
import { patch } from './atmosphere.js';

export class Police {
  constructor(scene) {
    this.heat = 0; this.stars = 0; this.cops = []; this.R = rng(911); this.busted = 0; this.calm = 0; this.sirenOn = false;
    for (let i = 0; i < 3; i++) {
      const own = { uBrake: { value: 0 }, uHead: { value: 1 } };
      const car = assembleCar('sedan', 0x0c1420, own);
      // light bar and push bumper
      const mb = new MB({ color: 3 });
      mb.set('color', 0.03, 0.03, 0.035); mb.box(0, 1.50, -0.15, 1.15, 0.05, 0.3); mb.box(0, 0.5, 2.47, 1.2, 0.36, 0.07); mb.box(0.45, 0.5, 2.44, 0.06, 0.5, 0.12); mb.box(-0.45, 0.5, 2.44, 0.06, 0.5, 0.12);
      mb.set('color', 0.9, 0.9, 0.88); mb.box(0, 0.86, 0.1, 1.92, 0.42, 1.5);        // white door band (sits just proud of the paint)
      const kit = new THREE.Mesh(mb.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2 })));
      const bar = new MB({ color: 3 });
      bar.set('color', 1, 0.05, 0.03); bar.box(0.33, 1.56, -0.15, 0.5, 0.09, 0.26); bar.set('color', 0.05, 0.15, 1); bar.box(-0.33, 1.56, -0.15, 0.5, 0.09, 0.26);
      const barMesh = new THREE.Mesh(bar.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2 }), {
        frag: `float side = step(0.0, vWPos.x - cameraPosition.x) ; float fl = step(0.0, sin(uTime * 11.0 + step(diffuseColor.b, 0.5) * 3.1416)); totalEmissiveRadiance += diffuseColor.rgb * fl * 9.0; (void(side));`.replace('(void(side));', ''), key: 'lightbar' }));
      const glow = makeGlows([{ p: [0.33, 1.62, -0.15], c: [9, 0.4, 0.3], s: 2.4, blink: 4 }, { p: [-0.33, 1.62, -0.15], c: [0.4, 1.2, 9], s: 2.4, blink: 5 }]);
      car.body.add(kit, barMesh, glow);
      car.group.matrixAutoUpdate = false; car.group.visible = false; scene.add(car.group);
      this.cops.push({ car, x: 0, z: 0, heading: 0, v: 0, on: false, axis: 'z', stuck: 0, spin: 0 });
    }
  }
  addHeat(v) { this.heat = Math.min(3, this.heat + v); this.calm = 0; }
  clear() { this.heat = 0; this.stars = 0; for (const c of this.cops) { c.on = false; c.car.group.visible = false; } }
  spawn(c, p) {
    // an intersection 150-230 m away, preferably ahead of the player
    for (let tries = 0; tries < 30; tries++) {
      const k = Math.floor(this.R() * N_AVE), j = Math.floor(this.R() * N_ST), x = aveX(k), z = stZ(j), d = Math.hypot(x - p.pos.x, z - p.pos.z);
      if (d < 150 || d > 240 || inPark(x, z) || ((k === 3 || k === 4) && j >= 6 && j <= 9) || ((j === 7 || j === 8) && k >= 2 && k <= 5)) continue;
      c.x = x; c.z = z; c.v = 12; c.on = true; c.stuck = 0; c.axis = Math.abs(p.pos.x - x) > Math.abs(p.pos.z - z) ? 'x' : 'z'; c.heading = c.axis === 'x' ? (p.pos.x > x ? Math.PI / 2 : -Math.PI / 2) : (p.pos.z > z ? 0 : Math.PI);
      c.car.group.visible = true; return;
    }
  }
  /** returns 'busted' when they have you */
  update(dt, p, active) {
    if (!active) { this.heat = Math.max(0, this.heat - dt * 0.4); if (this.heat === 0) this.clear(); this.stars = Math.ceil(this.heat - 0.02); return null; }
    let nearest = 1e9;
    this.stars = Math.ceil(this.heat - 0.02);
    for (let i = 0; i < this.cops.length; i++) {
      const c = this.cops[i];
      if (i < this.stars && !c.on) this.spawn(c, p);
      if (i >= this.stars && c.on && Math.hypot(c.x - p.pos.x, c.z - p.pos.z) > 120) { c.on = false; c.car.group.visible = false; }
      if (!c.on) continue;
      const dx = p.pos.x - c.x, dz = p.pos.z - c.z, d = Math.hypot(dx, dz); nearest = Math.min(nearest, d);
      // grid pursuit until close and on the same street, then direct
      const k = Math.round(c.x / 100), j = Math.round((c.z - stZ(0)) / 120), onAve = Math.abs(c.x - aveX(k)) < 9, onSt = Math.abs(c.z - stZ(j)) < 9;
      const direct = d < 55 && ((Math.abs(dx) < 14 && onAve) || (Math.abs(dz) < 14 && onSt) || d < 22);
      let want;
      if (direct) want = Math.atan2(dx, dz);
      else {
        if (onAve && onSt) { const preferX = Math.abs(dx) > Math.abs(dz); const blockedX = (j === 7 || j === 8) && ((dx > 0 && k >= 2 && k < 5) || (dx < 0 && k > 2 && k <= 5)); const blockedZ = (k === 3 || k === 4) && ((dz > 0 && j >= 6 && j < 9) || (dz < 0 && j > 6 && j <= 9)); c.axis = (preferX && !blockedX) || blockedZ ? 'x' : 'z'; }
        else if (onAve && !onSt) c.axis = 'z'; else if (onSt && !onAve) c.axis = 'x';
        if (c.axis === 'x') want = Math.atan2(dx >= 0 ? 1 : -1, (stZ(j) - c.z) * 0.15); else want = Math.atan2((aveX(k) - c.x) * 0.15, dz >= 0 ? 1 : -1);
      }
      let dh = want - c.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
      c.heading += clamp(dh, -2.4 * dt, 2.4 * dt);
      const vmax = (direct ? 30 : 26) + this.stars * 3, slow = Math.abs(dh) > 0.6 ? 0.45 : 1;
      c.v = damp(c.v, d < 7 ? Math.min(p.speed, 6) : vmax * slow, 1.6, dt);
      c.x += Math.sin(c.heading) * c.v * dt; c.z += Math.cos(c.heading) * c.v * dt;
      // contact with the player
      if (d < 3.4) { const nx = dx / (d || 1), nz = dz / (d || 1); p.vel.x += nx * 5 * dt * 10; p.vel.z += nz * 5 * dt * 10; p.impact = Math.max(p.impact, 0.5); c.v *= 0.6; c.x -= nx * (3.4 - d); c.z -= nz * (3.4 - d); }
      if (d < 7 && p.speed < 3.5) this.busted += dt * 0.5;
      if (d > 420) { c.on = false; c.car.group.visible = false; continue; }
      terrainPose(c.car.group.matrix, c.x, c.z, c.heading); c.car.group.matrixWorldNeedsUpdate = true;
      c.spin += c.v / 0.335 * dt; for (const w of c.car.wheels) { w.spin.rotation.x = c.spin; if (w.front) w.pivot.rotation.y = clamp(dh, -0.5, 0.5); }
    }
    this.sirenOn = this.stars > 0 && nearest < 260;
    // lose them by breaking contact
    if (this.stars > 0 && nearest > 170) { this.calm += dt; if (this.calm > 6) this.heat = Math.max(0, this.heat - dt * 0.35); } else this.calm = 0;
    if (this.stars === 0) { this.busted = 0; for (const c of this.cops) if (c.on && Math.hypot(c.x - p.pos.x, c.z - p.pos.z) > 90) { c.on = false; c.car.group.visible = false; } }
    this.busted = Math.max(0, this.busted - dt * 0.2);
    if (this.busted > 1.2 && this.stars > 0) { this.busted = 0; this.clear(); return 'busted'; }
    return null;
  }
}
