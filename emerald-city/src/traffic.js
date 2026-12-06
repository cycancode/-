// Ambient traffic (signal-obeying, car-following) and parked cars, all instanced.
import * as THREE from 'three';
import { rng, lerp, clamp } from './util.js';
import { aveX, stZ, N_AVE, N_ST, ST_Z0, inPark, PARK } from './world.js';
import { buildCar, skinMaterial, restMaterial, blobMaterial, blobGeometry, hasCarAsset, instancedCarGLB } from './car.js';
import { terrainPose } from './vehicle.js';
import { setSignalPhase, makeGlows } from './props.js';

const PAINTS = [0x0d0f12, 0x15171a, 0xb9bcc0, 0xd8d9d6, 0x8a8d90, 0x5b6066, 0x7a1414, 0x10284a, 0x1d3a2c, 0x6f6a5c, 0xc8c2b0, 0x23425e, 0x30343a, 0x9a5a12, 0xe8e8e6];
const TYPES = ['sedan', 'suv', 'coupe', 'sedan', 'suv'];
const _m = new THREE.Matrix4(), _c = new THREE.Color(), _v = new THREE.Vector3();

export class Traffic {
  constructor(scene, density = 1) {
    const R = rng(4242);
    this.cars = []; this.parked = []; this.lanes = [];
    // ---- lanes ----
    // roads that run into Seattle Center are two separate stretches, one either side of the park
    const fullZ = stZ(N_ST - 1) - ST_Z0 - 12;
    for (let k = 0; k < N_AVE; k++) {
      const spans = k === 3 || k === 4 ? [[ST_Z0 + 6, PARK.z0 - 12], [PARK.z1 + 12, stZ(N_ST - 1) - 6]] : [[ST_Z0 + 6, stZ(N_ST - 1) - 6]];
      for (const [a0, a1] of spans) for (const dir of [1, -1]) for (const off of [1.75, 5.25]) {
        if (k === 0 && off > 3) continue;
        this.lanes.push({ axis: 'z', line: aveX(k) - dir * off, dir, a0, a1, n: Math.max(1, Math.round((off < 3 ? 5 : 3) * density * (a1 - a0) / fullZ)), speed: off < 3 ? 13 : 10.5 });
      }
    }
    for (let j = 0; j < N_ST; j++) {
      const spans = j === 7 || j === 8 ? [[4, PARK.x0 - 12], [PARK.x1 + 12, 796]] : [[4, 796]];
      for (const [a0, a1] of spans) for (const dir of [1, -1]) this.lanes.push({ axis: 'x', line: stZ(j) + dir * 1.75, dir, a0, a1, n: Math.max(1, Math.round(2 * density * (a1 - a0) / 792)), speed: 11 });
    }
    for (const lane of this.lanes) {
      lane.cars = [];
      for (let i = 0; i < lane.n; i++) {
        const car = { lane, s: lerp(lane.a0, lane.a1, (i + R() * 0.7) / lane.n), v: lane.speed, vmax: lane.speed * lerp(0.85, 1.15, R()), type: Math.floor(R() * TYPES.length), color: PAINTS[Math.floor(R() * PAINTS.length)], bump: 0, x: 0, z: 0, braking: 0 };
        lane.cars.push(car); this.cars.push(car);
      }
    }
    // ---- parked cars on the cross streets ----
    for (let j = 0; j < N_ST; j++) for (const side of [1, -1]) for (let k = 0; k < N_AVE - 1; k++) for (let sl = 0; sl < 10; sl++) {
      if (R() > 0.16 * density) continue;
      const x = aveX(k) + 19 + sl * 6.9 + (R() - 0.5) * 0.5, z = stZ(j) + side * (6.05 + (R() - 0.5) * 0.25);
      if ((j === 7 || j === 8) && x > PARK.x0 - 10 && x < PARK.x1 + 10) continue;
      if (inPark(x, z)) continue;
      this.parked.push({ x, z, heading: side > 0 ? Math.PI / 2 : -Math.PI / 2, type: Math.floor(R() * TYPES.length), color: PAINTS[Math.floor(R() * PAINTS.length)] });
    }
    // ---- instanced meshes per body type ----
    const multi = (parts) => ({ setMatrixAt: (i, m) => { for (const p of parts) p.setMatrixAt(i, m); }, instanceMatrix: { set needsUpdate(v) { for (const p of parts) p.instanceMatrix.needsUpdate = v; } } });
    // Two levels of detail per body type: the light mesh for cars across town, a mid-detail mesh (when the asset
    // exists) for the ones around the camera. Instances are re-packed every frame, so far-away cars cost nothing.
    const white = new THREE.Color(1, 1, 1);
    this.sets = TYPES.map((t, ti) => {
      const car = buildCar(t, false);
      const n = Math.max(1, this.cars.filter((c) => c.type === ti).length + this.parked.filter((c) => c.type === ti).length);
      const own = { uBrake: { value: 0 }, uHead: { value: 1 } };
      const level = (name, cap) => {
        let paint, all;
        if (name && hasCarAsset(name)) { const I = instancedCarGLB(name, cap, own); paint = I.paint; all = I.parts; }
        else if (name) return null;
        else {
          paint = new THREE.InstancedMesh(car.body, skinMaterial(car.skinU, 0xffffff, own), cap);
          const r = new THREE.InstancedMesh(car.rest, restMaterial(own, 0x0b0b0c), cap); r.castShadow = true;
          paint.castShadow = true; paint.receiveShadow = true; all = [paint, r];
        }
        paint.setColorAt(0, white);
        for (const m of all) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; scene.add(m); }
        paint.instanceColor.setUsage(THREE.DynamicDrawUsage);
        return { paint, rest: multi(all.filter((p) => p !== paint)), all, n: 0, cap };
      };
      const far = level(hasCarAsset(`car_${t}_lod`) ? `car_${t}_lod` : null, n), mid = level(`car_${t}_mid`, 10);
      // far cars keep only their soft blob shadow: casting into the shadow map doubled the cost of the whole fleet
      for (const m of far.all) m.castShadow = false;
      const blob = new THREE.InstancedMesh(blobGeometry(car.spec), blobMaterial(), n); blob.renderOrder = 2; blob.frustumCulled = false; blob.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(blob);
      return { far, mid, blob, bn: 0 };
    });
    for (const list of [this.parked, this.cars]) for (const c of list) { c.m = new THREE.Matrix4(); c.col = new THREE.Color(c.color); }
    for (const p of this.parked) terrainPose(p.m, p.x, p.z, p.heading);
    // headlight / taillight sprites for moving traffic
    const gl = [];
    for (let i = 0; i < this.cars.length; i++) gl.push({ p: [0, 0, 0], c: [4.5, 4.2, 3.6], s: 1.0 }, { p: [0, 0, 0], c: [4.0, 0.25, 0.12], s: 0.9 });
    this.glows = makeGlows(gl); scene.add(this.glows);
    this.phase = -1; this.time = 0;
    // parked-car spatial hash for collisions
    this.grid = new Map();
    for (const p of this.parked) { const k = Math.floor(p.x / 12) * 8192 + Math.floor(p.z / 12); let a = this.grid.get(k); if (!a) this.grid.set(k, (a = [])); a.push(p); }
    this._near = [];
    this.draw(null);
  }

  /** Vehicles (as circles) near a point, for player collision. */
  near(x, z, r) {
    const out = this._near; out.length = 0;
    const cx = Math.floor(x / 12), cz = Math.floor(z / 12);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = this.grid.get((cx + i) * 8192 + cz + j); if (!a) continue;
      for (const p of a) if (Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) {
        const ox = Math.sin(p.heading) * 1.15, oz = Math.cos(p.heading) * 1.15;
        out.push({ x: p.x + ox, z: p.z + oz }, { x: p.x - ox, z: p.z - oz });
      }
    }
    for (const c of this.cars) if (Math.abs(c.x - x) < r + 1 && Math.abs(c.z - z) < r + 1) {
      const ax = c.lane.axis === 'z' ? 0 : 1.15, az = c.lane.axis === 'z' ? 1.15 : 0;
      out.push({ x: c.x + ax, z: c.z + az, car: c }, { x: c.x - ax, z: c.z - az, car: c });
    }
    return out;
  }

  update(dt, player, cam) {
    this.time += dt;
    const T = 28, ph = this.time % T;
    const phase = ph < 12 ? 0 : ph < 14 ? 1 : ph < 26 ? 2 : 3;
    if (phase !== this.phase) { this.phase = phase; setSignalPhase(phase); }
    // the hero car has just been put down somewhere: make room rather than share the spot
    if (player && player.placed) {
      player.placed = false; let k = 0;
      for (const c of this.cars) {
        const isZ = c.lane.axis === 'z', pa = isZ ? player.pos.z : player.pos.x, pl = isZ ? player.pos.x : player.pos.z;
        if (Math.abs(pl - c.lane.line) < 3.2 && Math.abs(c.s - pa) < 16) { c.s = clamp(pa - c.lane.dir * (20 + 9 * k++), c.lane.a0, c.lane.a1); c.v = 0; }
      }
    }
    // keep the traffic where the player is: cars far out of town drift back in, out of sight, round the camera
    this.recycleT = (this.recycleT || 0) + dt;
    if (cam && this.recycleT > 0.2) { this.recycleT = 0; this.recycle(cam); }
    const gp = this.glows.geometry.attributes.position;
    let gi = 0;
    for (const lane of this.lanes) {
      const cars = lane.cars, isZ = lane.axis === 'z', dir = lane.dir, pitch = isZ ? 120 : 100, base = isZ ? ST_Z0 : 0;
      const green = isZ ? phase === 0 : phase === 2;
      cars.sort((a, b) => (a.s - b.s) * dir);
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        let target = c.vmax;
        // signal: stop line of the next intersection ahead
        const jn = dir > 0 ? Math.ceil((c.s + 13 - base) / pitch) : Math.floor((c.s - 13 - base) / pitch);
        const stop = base + jn * pitch - dir * 13.5, dist = (stop - c.s) * dir;
        if (!green && dist > -0.5 && dist < 34) target = Math.min(target, Math.sqrt(Math.max(0, 2 * 3.2 * (dist - 0.8))));
        // the car ahead
        if (i < cars.length - 1) { const gap = (cars[i + 1].s - c.s) * dir - 5.4; target = Math.min(target, Math.max(0, gap - 1.6) * 1.1); }
        // the player
        if (player) {
          const pa = isZ ? player.pos.z : player.pos.x, pl = isZ ? player.pos.x : player.pos.z;
          const gap = (pa - c.s) * dir - 5.0;
          if (Math.abs(pl - lane.line) < 2.3 && gap > -3.5 && gap < 22) target = Math.min(target, Math.max(0, gap - 1.5) * 1.1);
        }
        if (c.bump > 0) { c.bump -= dt; target = 0; }
        const dv = target - c.v;
        c.braking = dv < -0.5 ? 1 : 0;
        c.v += clamp(dv, -7.5 * dt, 2.6 * dt);
        if (c.v < 0.02 && target === 0) c.v = 0;
        c.s += c.v * dir * dt;
        if (dir > 0 && c.s > lane.a1) c.s = lane.a0; else if (dir < 0 && c.s < lane.a0) c.s = lane.a1;
        c.x = isZ ? lane.line : c.s; c.z = isZ ? c.s : lane.line;
        const heading = isZ ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
        const y = terrainPose(_m, c.x, c.z, heading);
        c.m.copy(_m);
        const fx = Math.sin(heading), fz = Math.cos(heading);
        gp.setXYZ(gi++, c.x + fx * 2.3, y + 0.72, c.z + fz * 2.3);
        gp.setXYZ(gi++, c.x - fx * 2.35, y + 0.82, c.z - fz * 2.35);
      }
    }
    gp.needsUpdate = true;
    this.draw(cam);
  }
  /** Move a few cars that are far from the camera onto lanes near it, where it is not looking, with room to fit:
   *  the fleet stays the same size but the streets round the player are busy, the way open-world traffic works. */
  recycle(cam) {
    const cx = cam.position.x, cz = cam.position.z;
    cam.getWorldDirection(_v); const fl = Math.hypot(_v.x, _v.z) || 1, fx = _v.x / fl, fz = _v.z / fl;
    const near = this.lanes.filter((l) => { const isZ = l.axis === 'z', pl = isZ ? cx : cz, pa = isZ ? cz : cx; return Math.abs(l.line - pl) < 380 && pa > l.a0 - 380 && pa < l.a1 + 380; });
    if (!near.length) return;
    const N = this.cars.length; let moved = 0;
    for (let n = 0; n < N && moved < 12; n++) {
      const c = this.cars[(this.recycleI = ((this.recycleI || 0) + 1) % N)];
      const dx = c.x - cx, dz = c.z - cz;
      if (dx * dx + dz * dz < 600 * 600) continue;
      for (let tries = 0; tries < 4; tries++) {
        const lane = near[Math.floor(Math.random() * near.length)], isZ = lane.axis === 'z';
        const s = (isZ ? cz : cx) + (Math.random() < 0.5 ? -1 : 1) * (140 + 240 * Math.random());
        if (s < lane.a0 + 5 || s > lane.a1 - 5) continue;
        const px = isZ ? lane.line : s, pz = isZ ? s : lane.line, ex = px - cx, ez = pz - cz, d = Math.hypot(ex, ez);
        if (d < 130 || d > 390) continue;
        if ((ex * fx + ez * fz) / d > 0.72 && d < 330) continue;                 // in view: would pop in
        if (lane.cars.some((o) => Math.abs(o.s - s) < 14)) continue;
        const old = c.lane.cars; old.splice(old.indexOf(c), 1);
        c.lane = lane; lane.cars.push(c); c.s = s; c.x = px; c.z = pz;
        c.vmax = lane.speed * (0.85 + 0.3 * Math.random()); c.v = c.vmax * 0.8; c.bump = 0;
        moved++; break;
      }
    }
  }
  /** Pack the visible cars into the instance buffers: nearest in mid detail, the rest light, the far ones not at all. */
  draw(cam) {
    const cx = cam ? cam.position.x : 0, cy = cam ? cam.position.y : 0, cz = cam ? cam.position.z : 0;
    for (const s of this.sets) { s.far.n = 0; if (s.mid) s.mid.n = 0; s.bn = 0; }
    // the far cars (every model is one instanced batch across town, so three.js cannot cull them) are left out when
    // they are behind or beside the camera; the near ones stay, for their shadows and the car's reflection
    const fr = this._fr || (this._fr = new THREE.Frustum()), sph = this._sph || (this._sph = new THREE.Sphere(new THREE.Vector3(), 9));
    // (a generous sphere: the camera may still move after this, so a car must not pop in at the edge of a fast turn)
    if (cam) fr.setFromProjectionMatrix(this._pm = (this._pm || new THREE.Matrix4()).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (let pass = 0; pass < 2; pass++) {
      const list = pass ? this.cars : this.parked, lim = pass ? 400 : 260;
      for (let i = 0; i < list.length; i++) {
        const c = list[i], s = this.sets[c.type], dx = c.x - cx, dz = c.z - cz;
        const d2 = cam ? dx * dx + dz * dz + cy * cy * 0.25 : 1e6;
        if (cam && dx * dx + dz * dz > lim * lim) continue;
        // the chase camera can end up inside a car stopped right behind the player: seen from within, only its
        // wheels and mirrors would float in the frame, so a car the camera is inside is not drawn
        if (cam && dx * dx + dz * dz < 3.4 * 3.4 && cy - c.m.elements[13] < 2.4) continue;
        if (cam && dx * dx + dz * dz > 40 * 40) { sph.center.set(c.m.elements[12], c.m.elements[13] + 0.8, c.m.elements[14]); if (!fr.intersectsSphere(sph)) continue; }
        const L = s.mid && d2 < 36 * 36 && s.mid.n < s.mid.cap ? s.mid : s.far, k = L.n++;
        L.paint.setMatrixAt(k, c.m); L.rest.setMatrixAt(k, c.m); L.paint.setColorAt(k, c.col);
        if (d2 < 260 * 260) s.blob.setMatrixAt(s.bn++, c.m);
      }
    }
    for (const s of this.sets) {
      for (const L of [s.far, s.mid]) { if (!L) continue; for (const m of L.all) m.count = L.n; L.paint.instanceMatrix.needsUpdate = true; L.rest.instanceMatrix.needsUpdate = true; L.paint.instanceColor.needsUpdate = true; }
      s.blob.count = s.bn; s.blob.instanceMatrix.needsUpdate = true;
    }
  }
}
