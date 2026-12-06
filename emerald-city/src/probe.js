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
    this.far = []; this.farAge = 1e9; this._v = new THREE.Vector3();
  }
  // the scene's static instanced chunks (trees, crowns, shrubs, houses, props: each a patch of copies with its own
  // bounding sphere), with their world-space centres and radii, refreshed now and then as LOD swaps add new ones
  scanFar() {
    this.far.length = 0;
    this.scene.traverse((o) => {
      if (o.userData.probeSkip) { this.far.push({ o, c: null, r: 0 }); return; }
      if (!o.isInstancedMesh || !o.frustumCulled || o.count === 0) return;
      if (!o.boundingSphere) o.computeBoundingSphere();
      const c = o.boundingSphere.center.clone().applyMatrix4(o.matrixWorld), r = o.boundingSphere.radius;
      if (r < 400) this.far.push({ o, c, r });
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
    // pixels in it, and cost more triangles than the main view's own city): past 250 m only the buildings, the
    // ground and the sky go into the reflection
    if (++this.farAge > 90) this.scanFar();
    const culled = [];
    for (const f of this.far) if (f.o.visible && (!f.c || f.c.distanceTo(pos) - f.r > 250)) { f.o.visible = false; culled.push(f.o); }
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
