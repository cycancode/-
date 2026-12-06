// Player car: arcade-sim handling on the terrain heightfield, wall/vehicle collisions,
// suspension pose, lights, and the chase / hood / orbit camera rig.
import * as THREE from 'three';
import { H, surfaceH, BOUNDS, collidersNear, insideCollider } from './world.js';
import { seatDriver } from './hero.js';
import { assembleCar, assembleCarGLB, hasCarAsset, blobMaterial, blobGeometry, carU } from './car.js';
import { makeGlows } from './props.js';
import { clamp, damp, lerp, smoothstep } from './util.js';

let _cookie = null;
function lowBeamCookie() {
  if (_cookie) return _cookie;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1;      // v > 0: above the beam axis (flipped below)
    // cut-off line: flat on the left, stepping up 15 degrees-ish on the right (the kerb side)
    const cut = 0.02 + 0.05 * smoothstep(0.0, 0.35, u);
    const top = 1 - smoothstep(cut - 0.025, cut + 0.025, v);
    const hot = Math.exp(-((u / 0.35) ** 2) - (((v + 0.03) / 0.1) ** 2)), wide = Math.exp(-((u / 0.7) ** 2) - (((v + 0.08) / 0.28) ** 2));
    const k = Math.min(1, top * (0.9 * hot + 0.3 * wide) * (0.25 + 0.75 * smoothstep(-0.75, -0.2, v)) * (1 - 0.65 * smoothstep(0.0, 0.04, v)));   // little light on the bonnet's own patch of road
    const i = ((S - 1 - y) * S + x) * 4, val = Math.round(255 * k);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  _cookie = new THREE.CanvasTexture(c); _cookie.colorSpace = THREE.NoColorSpace;
  return _cookie;
}

const G = 9.81;
const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _l = new THREE.Vector3(), _u = new THREE.Vector3(), _m = new THREE.Matrix4();

/** Orient matrix m so a car at (x,z) with the given heading sits on the terrain. Returns ground height. */
export function terrainPose(m, x, z, heading, halfLen = 1.35, halfWid = 0.8, yOverride = null) {
  const fx = Math.sin(heading), fz = Math.cos(heading), lx = fz, lz = -fx;
  const hF = surfaceH(x + fx * halfLen, z + fz * halfLen), hB = surfaceH(x - fx * halfLen, z - fz * halfLen);
  const hL = surfaceH(x + lx * halfWid, z + lz * halfWid), hR = surfaceH(x - lx * halfWid, z - lz * halfWid);
  _f.set(fx * 2 * halfLen, hF - hB, fz * 2 * halfLen).normalize();
  _l.set(lx * 2 * halfWid, hL - hR, lz * 2 * halfWid).normalize();
  _u.crossVectors(_f, _l).normalize();
  _l.crossVectors(_u, _f).normalize();
  const y = (hF + hB + hL + hR) / 4;
  m.makeBasis(_l, _u, _f).setPosition(x, yOverride === null ? y : yOverride, z);
  return y;
}

export class Player {
  constructor(scene) {
    const car = hasCarAsset('car_coupe') ? assembleCarGLB('car_coupe', 0x7d0f12, carU) : assembleCar('coupe', 0x7d0f12, carU);
    this.spec = car.spec;
    this.root = car.group;                  // world pose (matrix set manually)
    this.root.matrixAutoUpdate = false;
    this.body = car.body;                   // sprung mass: pitch / roll / heave
    this.wheels = car.wheels;
    this.driver = seatDriver(this.body);          // the dragon at the wheel
    const blob = new THREE.Mesh(blobGeometry(this.spec), blobMaterial()); blob.renderOrder = 2;
    this.root.add(blob);
    // headlights
    // a dipped beam, not a torch: a wide, flat fan with a sharp upper cut-off (raised a little on the kerb side),
    // brightest just under the cut-off, so it paints a long pool down the road without lighting the house fronts
    this.spot = new THREE.SpotLight(0xfff0d8, 0, 120, 0.62, 0.25, 1.1);
    this.spot.map = lowBeamCookie();
    this.spot.position.set(0, 0.75, 1.9); this.spot.target.position.set(0, 0.45, 40);
    this.root.add(this.spot, this.spot.target);
    this.glow = makeGlows([{ p: [0.74, 0.66, 2.24], c: [5, 4.7, 4.0], s: 0.6 }, { p: [-0.74, 0.66, 2.24], c: [5, 4.7, 4.0], s: 0.6 }]);
    this.root.add(this.glow);
    this.flame = makeGlows([{ p: [0.5, 0.25, -2.42], c: [3, 6, 14], s: 1.3, always: 1 }, { p: [-0.5, 0.25, -2.42], c: [3, 6, 14], s: 1.3, always: 1 }, { p: [0.5, 0.25, -2.9], c: [12, 5, 1], s: 0.9, always: 1 }, { p: [-0.5, 0.25, -2.9], c: [12, 5, 1], s: 0.9, always: 1 }]);
    this.flame.visible = false; this.root.add(this.flame);
    scene.add(this.root);

    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.heading = 0; this.steer = 0; this.yawRate = 0; this.y = 0; this.vy = 0; this.air = false;
    this.pitch = 0; this.roll = 0; this.pitchV = 0; this.rollV = 0; this.spinAngle = 0;
    this.speed = 0; this.vf = 0; this.throttle = 0; this.brake = 0; this.impact = 0; this.slip = 0; this.accel = 0;
    this.input = { steer: 0, gas: 0, brake: 0, hand: 0, boost: 0 };
    this.nitro = 1; this.boosting = false; this.airT = 0; this.airPitch = 0; this.airSpin = 0; this.stunt = null; this.inWater = 0; this.splash = false; this.lift = null; this.active = false; this.time = 0;
  }

  place(x, z, heading) {
    this.placed = true;                     // traffic makes room
    this.pos.set(x, 0, z); this.heading = heading; this.vel.set(0, 0, 0); this.vy = 0; this.y = surfaceH(x, z); this.steer = 0; this.yawRate = 0;
    this._yg = undefined; this.air = false; this.pitch = this.roll = this.pitchV = this.rollV = 0; this.airPitch = 0; this.inWater = 0; this.lift = null;
    this.update(0.001, null);
  }

  update(dt, traffic) {
    const inp = this.input;
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let vf = this.vel.x * fx + this.vel.z * fz;                 // forward speed
    let vl = this.vel.x * fz - this.vel.z * fx;                 // lateral (to the left)
    const grounded = !this.air;

    // --- longitudinal ---
    let a = 0;
    const top = 66;
    if (grounded) {
      if (inp.gas > 0) a += inp.gas * (vf >= -0.5 ? 10.5 * (1 - Math.pow(clamp(vf / top, 0, 1), 1.7)) : 16);
      // nitrous: a short, silly shove
      this.boosting = inp.boost > 0 && this.nitro > 0.02 && vf > -1;
      if (this.boosting) { a += 12 * (1 - clamp(vf / 100, 0, 1)); this.nitro = Math.max(0, this.nitro - 0.24 * dt); }
      if (inp.brake > 0) a -= inp.brake * (vf > 0.6 ? 17 : vf > -13 ? 6.5 : 0);
      a -= Math.sign(vf) * (0.3 + 0.0011 * vf * vf) * (Math.abs(vf) > 0.05 ? 1 : 0);
      if (inp.hand > 0) a -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 7.5) * inp.hand;
      // gravity along the slope
      const e = 1.2;
      const slope = (surfaceH(this.pos.x + fx * e, this.pos.z + fz * e) - surfaceH(this.pos.x - fx * e, this.pos.z - fz * e)) / (2 * e);
      a -= G * slope / Math.hypot(1, slope);
    }
    this.accel = a;
    vf += a * dt;
    if (inp.gas === 0 && inp.brake === 0 && Math.abs(vf) < 0.25 && grounded) vf *= Math.exp(-6 * dt);

    // --- steering ---
    const maxSteer = lerp(0.60, 0.065, smoothstep(0, 52, Math.abs(vf)));
    this.steer = damp(this.steer, inp.steer * maxSteer, inp.steer !== 0 ? 6.5 : 9, dt);
    let yaw = (vf / 2.68) * Math.tan(this.steer);
    const grip = inp.hand > 0 ? 7.5 : 12.5;
    const lim = grip / Math.max(Math.abs(vf), 3.5);
    yaw = clamp(yaw, -lim, lim);
    if (inp.hand > 0 && Math.abs(vf) > 6) yaw *= 1.55;
    this.yawRate = grounded ? damp(this.yawRate, yaw, 12, dt) : damp(this.yawRate, inp.steer * 2.6, 2.5, dt);
    this.heading += this.yawRate * dt;

    // --- lateral grip: velocity lags the nose, which is what a drift is ---
    const latGrip = !grounded ? 0 : inp.hand > 0 ? 1.5 : lerp(9.5, 5.2, smoothstep(18, 60, Math.abs(vf)));
    fx = Math.sin(this.heading); fz = Math.cos(this.heading);
    let nvf = this.vel.x * fx + this.vel.z * fz, nvl = this.vel.x * fz - this.vel.z * fx;
    nvf += (vf - (this.vel.x * Math.sin(this.heading - this.yawRate * dt) + this.vel.z * Math.cos(this.heading - this.yawRate * dt)));
    nvl *= Math.exp(-latGrip * dt);
    this.slip = Math.abs(nvl);
    this.vel.x = fx * nvf + fz * nvl; this.vel.z = fz * nvf - fx * nvl;
    void vl;

    // --- integrate + collide ---
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    this.impact = Math.max(0, this.impact - dt * 3);
    this.collide(traffic);
    this.vf = this.vel.x * fx + this.vel.z * fz;
    this.speed = Math.hypot(this.vel.x, this.vel.z);

    // --- vertical: stick to the road, leave it over crests ---
    let yg = terrainPose(_m, this.pos.x, this.pos.z, this.heading);
    this.time += dt;
    const sea = yg < -1.5;
    if (sea) yg = -0.5 + Math.sin(this.time * 2.2) * 0.06;            // it floats. Briefly.
    if (!this.boosting) { this.nitro = Math.min(1, this.nitro + 0.075 * dt); }
    this.flame.visible = this.boosting;
    if (this._yg === undefined) this._yg = yg;
    const vyg = dt > 0 ? (yg - this._yg) / dt : 0;
    this._yg = yg;
    if (!this.air) {
      if (vyg < this.vy - G * dt * 2.2 - 0.6 && this.speed > 9) { this.air = true; this.vy -= G * dt; this.y += this.vy * dt; this.airT = 0; this.airPitch = 0; this.airSpin = 0; this.air0 = [this.pos.x, this.pos.z, this.y]; this.airMax = 0; }
      else { this.y = yg; this.vy = vyg; }
      if (sea) { this.inWater += dt; const k = Math.exp(-3.2 * dt); this.vel.x *= k; this.vel.z *= k; } else this.inWater = 0;
    } else {
      this.vy -= G * dt; this.y += this.vy * dt;
      // air control: throttle and brake flip the car, steering spins it
      this.airT += dt; this.airPitch += (inp.gas - inp.brake) * 3.4 * dt; this.airSpin += Math.abs(this.yawRate) * dt;
      if (this.air0) this.airMax = Math.max(this.airMax, this.y - this.air0[2]);
      if (this.y <= yg) {
        if (this.air0 && this.airT > 0.55) {
          const res = Math.abs(((this.airPitch % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
          this.stunt = { t: this.airT, dist: Math.hypot(this.pos.x - this.air0[0], this.pos.z - this.air0[1]), height: this.airMax, flips: Math.round(Math.abs(this.airPitch) / (Math.PI * 2)), spins: Math.round(this.airSpin / (Math.PI * 2)), clean: res < 0.95, wet: sea };
          if (!this.stunt.clean) { this.vel.multiplyScalar(0.45); this.impact = 1; }
        }
        if (sea) this.splash = true;
        this.airPitch = 0; this.air0 = null; this.impact = Math.max(this.impact, clamp((vyg - this.vy) * 0.08, 0, 1)); this.pitchV -= (vyg - this.vy) * 0.25; this.y = yg; this.vy = vyg; this.air = false; }
    }

    // --- body motion (sprung mass) ---
    const latAcc = this.vf * this.yawRate;
    const tRoll = clamp(latAcc * 0.0065, -0.085, 0.085), tPitch = clamp(-a * 0.0042, -0.05, 0.05);
    this.rollV += ((tRoll - this.roll) * 90 - this.rollV * 11) * dt; this.roll += this.rollV * dt;
    this.pitchV += ((tPitch - this.pitch) * 80 - this.pitchV * 10) * dt; this.pitch += this.pitchV * dt;
    if (this.lift) { this.y = this.lift.y; this.vy = 0; this.air = true; this.air0 = null; this.heading += this.lift.spin; this.vel.set(0, 0, 0); this.roll = Math.sin(this.time * 2) * 0.25; }
    this.body.rotation.set(this.pitch + this.airPitch, 0, this.roll);
    this.body.position.y = -Math.abs(this.roll) * 0.25 + (this.air ? 0.05 : 0);

    terrainPose(this.root.matrix, this.pos.x, this.pos.z, this.heading, 1.35, 0.8, this.y);
    this.root.matrixWorldNeedsUpdate = true;
    this.spinAngle += (this.vf / this.spec.wheelR) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = inp.hand > 0 && !w.front ? w.spin.rotation.x : this.spinAngle;
      if (w.front) w.pivot.rotation.y = this.steer;
    }
    carU.uBrake.value = inp.brake > 0 && this.vf > 0.5 ? 1 : inp.hand > 0 ? 1 : 0;
    this.throttle = inp.gas; this.brake = inp.brake;
  }

  collide(traffic) {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading), r = 1.02;
    for (const off of [1.32, -1.25]) {
      const cx = this.pos.x + fx * off, cz = this.pos.z + fz * off;
      let px = 0, pz = 0;
      for (const [qx, qz] of [[cx - r, cz - r], [cx + r, cz - r], [cx - r, cz + r], [cx + r, cz + r]]) {
        const list = collidersNear(qx, qz);
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          const nx = clamp(cx + px, c.x0, c.x1), nz = clamp(cz + pz, c.z0, c.z1);
          let dx = cx + px - nx, dz = cz + pz - nz; const d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          if (d2 < 1e-8) {
            // centre is inside the box: leave by the nearest face
            const l = cx + px - c.x0, rr = c.x1 - cx - px, t = cz + pz - c.z0, b = c.z1 - cz - pz, m = Math.min(l, rr, t, b);
            if (m === l) px -= l + r; else if (m === rr) px += rr + r; else if (m === t) pz -= t + r; else pz += b + r;
          } else { const d = Math.sqrt(d2); px += dx / d * (r - d); pz += dz / d * (r - d); }
        }
      }
      // other vehicles
      if (traffic) {
        const near = traffic.near(cx, cz, 3.2);
        for (const o of near) {
          const dx = cx + px - o.x, dz = cz + pz - o.z, d = Math.hypot(dx, dz), rr = r + 1.25;
          if (d < rr && d > 1e-4) { px += dx / d * (rr - d); pz += dz / d * (rr - d); if (o.car) { o.car.bump = 1.2; if (this.speed > 4) this.hitCar = true; } }
        }
      }
      // world edge
      if (cx + px < BOUNDS.x0 && !this.air && this.pos.x > -31.5) px += BOUNDS.x0 - cx - px; if (cx + px > BOUNDS.x1) px += BOUNDS.x1 - cx - px;
      if (cz + pz < BOUNDS.z0) pz += BOUNDS.z0 - cz - pz; if (cz + pz > BOUNDS.z1) pz += BOUNDS.z1 - cz - pz;
      if (px !== 0 || pz !== 0) {
        const pl = Math.hypot(px, pz), nx = px / pl, nz = pz / pl;
        this.pos.x += px; this.pos.z += pz;
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) {
          this.vel.x -= nx * vn * 1.22; this.vel.z -= nz * vn * 1.22;
          this.vel.x *= 0.985; this.vel.z *= 0.985;
          this.impact = Math.max(this.impact, clamp(-vn / 14, 0, 1));
          // glancing blows swing the nose away from the wall
          const torque = (fx * off) * nz - (fz * off) * nx;
          this.heading += clamp(torque * -vn * 0.0035, -0.06, 0.06);
          this.yawRate *= 0.6;
        }
      }
    }
  }
}

/** Chase / hood / free-orbit camera. */
export class CameraRig {
  constructor(camera) {
    this.camera = camera; this.mode = 0; this.yawOff = 0; this.pitchOff = 0; this.idle = 0;
    this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.shake = 0; this.init = false; this.camHeading = 0;
  }
  snap() { this.init = false; }
  orbit(dx, dy) { this.yawOff -= dx * 0.005; this.pitchOff = clamp(this.pitchOff + dy * 0.004, -0.25, 0.9); this.idle = 0; }
  update(dt, p) {
    const cam = this.camera;
    const sf = clamp(p.speed / 60, 0, 1);
    this.idle += dt;
    if (this.idle > 1.6 && p.speed > 3) { this.yawOff = damp(this.yawOff, 0, 2.5, dt); this.pitchOff = damp(this.pitchOff, 0, 2.5, dt); }
    this.shake = Math.max(this.shake * Math.exp(-6 * dt), p.impact);
    if (this.mode === 1) {
      // hood camera
      _v.set(0, 1.02, 0.35).applyMatrix4(p.root.matrix); cam.position.copy(_v);
      _v.set(Math.sin(this.yawOff) * 30, 0.9 - this.pitchOff * 20, Math.cos(this.yawOff) * 30).applyMatrix4(p.root.matrix);
      cam.up.set(0, 1, 0); cam.lookAt(_v);
      cam.fov = damp(cam.fov, 68 + sf * 14, 4, dt);
    } else {
      const far = this.mode === 2;
      const dist = (far ? 11.5 : 6.3) + sf * 1.6, height = (far ? 3.6 : 1.95) + this.pitchOff * 6;
      // the camera heading trails the velocity direction a little: reveals the flank in corners and drifts
      const velHead = p.speed > 4 ? Math.atan2(p.vel.x, p.vel.z) : p.heading;
      let target = p.heading + clamp(angDiff(velHead, p.heading) * 0.5, -0.5, 0.5);
      if (p.vf < -2) target = p.heading;
      if (!this.init) this.camHeading = target;
      this.camHeading += angDiff(target, this.camHeading) * (1 - Math.exp(-5.5 * dt));
      const h = this.camHeading + this.yawOff;
      const tx = p.pos.x - Math.sin(h) * dist, tz = p.pos.z - Math.cos(h) * dist;
      let ty = Math.max(p.y + height, surfaceH(tx, tz) + 0.6);
      // keep the lens out of buildings
      let k = 1;
      for (let i = 1; i <= 8; i++) { const t = i / 8; if (insideCollider(lerp(p.pos.x, tx, t), lerp(p.pos.z, tz, t), 0.5)) { k = Math.max(0.12, (i - 1) / 8); break; } }
      _v.set(lerp(p.pos.x, tx, k), lerp(p.y + 1.5, ty, k), lerp(p.pos.z, tz, k));
      if (!this.init) { this.pos.copy(_v); this.init = true; }
      this.pos.x = damp(this.pos.x, _v.x, 14, dt); this.pos.z = damp(this.pos.z, _v.z, 14, dt); this.pos.y = damp(this.pos.y, _v.y, 6, dt);
      cam.position.copy(this.pos);
      this.look.set(p.pos.x + Math.sin(p.heading) * 2.2, p.y + 1.05, p.pos.z + Math.cos(p.heading) * 2.2);
      cam.up.set(0, 1, 0); cam.lookAt(this.look);
      cam.fov = damp(cam.fov, (far ? 50 : 56) + sf * 15, 3, dt);
    }
    if (this.shake > 0.005) {
      const s = this.shake * 0.22;
      cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; cam.rotation.z += (Math.random() - 0.5) * this.shake * 0.02;
    }
    if (sf > 0.5) cam.position.y += (Math.random() - 0.5) * 0.012 * (sf - 0.5) * 2;
    cam.updateProjectionMatrix();
  }
}
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
