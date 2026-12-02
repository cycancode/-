// Golden pearls: twelve of them, sitting where it takes a little nerve to get to. Rooftops, the top of the Space
// Needle, the summit of Rainier. Walk, glide, parachute or fly into one to take it.
import * as THREE from 'three';
import { colliderAt, groundHeight, NEEDLE, KERRY, WHEEL } from './world.js';

export class Pearls {
  constructor(scene, summit) {
    const spots = [
      ['the roof of the Space Needle', NEEDLE.x + 5, NEEDLE.z + 2], ['Kerry Park', KERRY.x - 33, KERRY.z + 3], ['the Great Wheel', WHEEL.x + 14, WHEEL.z],
      ['the bullseye at Seattle Center', 285, 30], ['a Belltown rooftop', 370, 300], ['a Westlake rooftop', 470, 660], ['the financial district skyline', 330, 1020],
      ['a First Hill rooftop', 670, 900], ['a Pioneer Square rooftop', 170, 1500], ['the waterfront promenade', -26, 300], ['a South Lake Union rooftop', 630, 60],
    ];
    this.items = spots.map(([name, x, z]) => { const c = colliderAt(x, z); return { name, x, z, y: (c && c.top < 1e8 ? c.top : Math.max(groundHeight(x, z), 0)) + 1.3, got: false }; });
    if (summit) this.items.push({ name: 'the summit of Mount Rainier', x: summit[0] + 4, z: summit[2] + 4, y: summit[1] + 2.2, got: false });
    this.total = this.items.length; this.found = 0;
    const geo = new THREE.SphereGeometry(0.34, 24, 16);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffc23a, emissive: 0xff9a1a, emissiveIntensity: 1.3, roughness: 0.25, metalness: 0.6 });
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; void main(){ gl_FragColor = vec4(vec3(1.0, 0.72, 0.2) * 0.30 * pow(1.0 - vUv.y, 2.0), 1.0); }`,
    });
    const beamGeo = new THREE.CylinderGeometry(0.11, 0.11, 26, 10, 1, true).translate(0, 13, 0);
    this.group = new THREE.Group();
    for (const it of this.items) {
      it.mesh = new THREE.Mesh(geo, mat); it.beam = new THREE.Mesh(beamGeo, beamMat);
      it.mesh.position.set(it.x, it.y, it.z); it.beam.position.set(it.x, it.y, it.z); it.beam.frustumCulled = false;
      this.group.add(it.mesh, it.beam);
    }
    scene.add(this.group);
  }
  /** pos: Vector3 of whoever is playing; reach in metres. Returns the pearl just taken, or null. */
  update(t, pos, reach = 2.0) {
    let took = null;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]; if (it.got) continue;
      it.mesh.position.y = it.y + Math.sin(t * 2.2 + i) * 0.18; it.mesh.rotation.y = t * 1.5 + i;
      if (pos && Math.abs(pos.x - it.x) < reach && Math.abs(pos.z - it.z) < reach && Math.abs(pos.y - it.y) < reach + 1.2) { it.got = true; it.mesh.visible = it.beam.visible = false; this.found++; took = it; }
    }
    return took;
  }
}
