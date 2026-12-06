// A small moving reflection probe: the hero car mirrors the street it is actually in (towers, sky gaps, sunlit
// facades) instead of an open sky. One cube face is refreshed per frame, so the cost is a sixth of a tiny extra view.
import * as THREE from 'three';

export class ReflectionProbe {
  constructor(renderer, scene, size = 128) {
    this.renderer = renderer; this.scene = scene;
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    // (out to 900 m: further off the city is in the haze, nearly the sky's own colour, and the sky is drawn on the far
    // plane whatever it is; at 6 km every face drew the whole of the canopy and the hills for a few blurred pixels)
    this.cam = new THREE.CubeCamera(0.6, 900, this.rt);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.env = null; this.face = -1; this.mats = []; this.on = false;
    this.far = []; this.farAge = 1e9; this.farPos = new THREE.Vector3(1e9, 0, 0); this._v = new THREE.Vector3();
  }
  // the scene's static instanced chunks (trees, crowns, shrubs, houses, props: each a patch of copies with its own
  // bounding sphere), with their world-space centres and radii, refreshed now and then as LOD swaps add new ones
  scanFar(pos) {
    this.far.length = 0;
    this.scene.traverse((o) => {
      if (o.userData.probeSkip) { this.far.push({ o, c: null, r: 0, d: 0 }); return; }
      // big single meshes the renderer never culls (the mountain ranges, Rainier) are sent whole to every face from tens of
      // kilometres away, though nothing of them lies inside the probe's 900 m: leave out each whose nearest vertex is
      // past that, with a margin for its cell size and for how far the car goes before the next scan
      if (o.isMesh && !o.isInstancedMesh && !o.frustumCulled && o.geometry.attributes.position.count > 5000) {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const P = o.geometry.attributes.position, n = P.count, a = P.array, e = o.matrixWorld.elements;
        if (o.matrixWorld.getMaxScaleOnAxis() !== 1 || e[0] !== 1 || e[10] !== 1) return;     // only untransformed (rotation or scale would need each vertex mapped)
        const lx = pos.x - e[12], ly = pos.y - e[13], lz = pos.z - e[14];
        let m = Infinity;
        for (let i = 0; i < n * 3; i += 12) {     // every fourth vertex (the margin allows for the gaps)
           const dx = a[i] - lx, dy = a[i + 1] - ly, dz = a[i + 2] - lz, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; }
        const cellR = 4 * 3.6 * o.geometry.boundingSphere.radius / Math.sqrt(n);
        if (Math.sqrt(m) - cellR - 350 > this.cam.children[0].far) this.far.push({ o, c: null, r: 0, d: 0 });
        return;
      }
      if (!o.isInstancedMesh || !o.frustumCulled || o.count === 0) return;
      if (!o.boundingSphere) o.computeBoundingSphere();
      const c = o.boundingSphere.center.clone().applyMatrix4(o.matrixWorld), r = o.boundingSphere.radius;
      // how far off a copy still spans a pixel or two of a 128-pixel face: a bench or a shrub (a metre or so) is gone
      // past ~40 m, a house past ~200, a big tree at the 250 m cap
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      // (and the patches are 200 m across, so for the smallest things, benches, bins, shrubs, the patch round the car
      // would be drawn whole for the sake of the few copies near it: those stay out of the reflection altogether)
      // (copy size: the geometry's radius times the copies' own scale, as some patches are unit boxes stretched into walls)
      let sc = 0; const n = Math.min(o.count, 8), e = o.instanceMatrix.array;
      for (let i = 0; i < n; i++) { const b = i * 16; sc += Math.max(Math.hypot(e[b], e[b + 1], e[b + 2]), Math.hypot(e[b + 4], e[b + 5], e[b + 6]), Math.hypot(e[b + 8], e[b + 9], e[b + 10])); }
      const gr = o.geometry.boundingSphere.radius * sc / n, d = gr < 1.6 ? -1e9 : Math.min(250, gr * 28);
      if (r < 400) this.far.push({ o, c, r, d });
    });
    this.farAge = 0;
  }
  /** Every standard material under `root` will use the probe. */
  attach(root) { root.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !this.mats.includes(o.material)) this.mats.push(o.material); }); }
  clear() { if (!this.on) return; this.on = false; this.face = -1; for (const m of this.mats) { m.envMap = null; m.needsUpdate = true; } }
  /** Refresh from `pos`, with `hide` (the car itself) left out of the picture. */
  update(pos, hide) {
    const r = this.renderer, vis = hide.map((o) => o.visible), auto = r.shadowMap.autoUpdate, prev = r.getRenderTarget();
    hide.forEach((o) => { o.visible = false; });
    // a 128-pixel cube face has no use for whole patches of trees and houses a few hundred metres off (they are a few
    // pixels in it, and cost more triangles than the main view's own city): each patch drops out once its copies would
    // be a pixel or two across, and past 250 m only the buildings, the ground and the sky go into the reflection
    if (++this.farAge > 90 || this.farPos.distanceToSquared(pos) > 200 * 200) { this.scanFar(pos); this.farPos.copy(pos); }
    const culled = [];
    for (const f of this.far) if (f.o.visible && (!f.c || f.c.distanceTo(pos) - f.r > f.d)) { f.o.visible = false; culled.push(f.o); }
    r.shadowMap.autoUpdate = false;                 // reuse this frame's shadow maps
    this.cam.position.copy(pos);
    let full = false;
    if (this.face < 0) { this.cam.update(r, this.scene); this.face = 0; full = true; }       // first time: all six faces
    else {
      this.cam.updateMatrixWorld();
      r.setRenderTarget(this.rt, this.face); r.render(this.scene, this.cam.children[this.face]);
      this.face = (this.face + 1) % 6; full = this.face === 0;
    }
    r.setRenderTarget(prev); r.shadowMap.autoUpdate = auto;
    hide.forEach((o, i) => { o.visible = vis[i]; });
    for (const o of culled) o.visible = true;
    if (full) {
      this.env = this.pmrem.fromCubemap(this.rt.texture, this.env);
      r.setRenderTarget(prev);
      if (!this.on) { this.on = true; for (const m of this.mats) { m.envMap = this.env.texture; m.needsUpdate = true; } }
    }
  }
}
