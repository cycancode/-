// A small moving reflection probe: the hero car mirrors the street it is actually in (towers, sky gaps, sunlit
// facades) instead of an open sky. One cube face is refreshed per frame, so the cost is a sixth of a tiny extra view.
import * as THREE from 'three';

export class ReflectionProbe {
  constructor(renderer, scene, size = 128) {
    this.renderer = renderer; this.scene = scene;
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cam = new THREE.CubeCamera(0.6, 6000, this.rt);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.env = null; this.face = -1; this.mats = []; this.on = false;
  }
  /** Every standard material under `root` will use the probe. */
  attach(root) { root.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !this.mats.includes(o.material)) this.mats.push(o.material); }); }
  clear() { if (!this.on) return; this.on = false; this.face = -1; for (const m of this.mats) { m.envMap = null; m.needsUpdate = true; } }
  /** Refresh from `pos`, with `hide` (the car itself) left out of the picture. */
  update(pos, hide) {
    const r = this.renderer, vis = hide.map((o) => o.visible), auto = r.shadowMap.autoUpdate, prev = r.getRenderTarget();
    hide.forEach((o) => { o.visible = false; });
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
    if (full) {
      this.env = this.pmrem.fromCubemap(this.rt.texture, this.env);
      r.setRenderTarget(prev);
      if (!this.on) { this.on = true; for (const m of this.mats) { m.envMap = this.env.texture; m.needsUpdate = true; } }
    }
  }
}
