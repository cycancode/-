// A height map of the whole city (ground plus every building's roof line), sampled by every lit material to
// estimate how much sky a point can see. Open plazas keep their sky light; street canyons lose it and pick up
// warm light bounced off sunlit walls instead. It is a cheap stand-in for global illumination.
import * as THREE from 'three';
import { H, colliders } from './world.js';
import { U } from './atmosphere.js';

export function buildCityHeights() {
  const x0 = -80, x1 = 920, z0 = -1060, z1 = 1780, W = 256, Hh = 768, sx = (x1 - x0) / W, sz = (z1 - z0) / Hh;
  const h = new Float32Array(W * Hh);
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) h[j * W + i] = Math.max(H(x0 + (i + 0.5) * sx, z0 + (j + 0.5) * sz), 0);
  for (const c of colliders) {
    if (c.top > 1e8 || (c.x1 - c.x0) * (c.z1 - c.z0) < 12) continue;                  // open-topped walls and small props do not shade the street
    const i0 = Math.max(0, Math.floor((c.x0 - x0) / sx)), i1 = Math.min(W - 1, Math.floor((c.x1 - x0) / sx)), j0 = Math.max(0, Math.floor((c.z0 - z0) / sz)), j1 = Math.min(Hh - 1, Math.floor((c.z1 - z0) / sz));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (c.top > h[j * W + i]) h[j * W + i] = c.top;
  }
  const data = new Uint16Array(W * Hh); for (let k = 0; k < h.length; k++) data[k] = THREE.DataUtils.toHalfFloat(h[k]);
  const t = new THREE.DataTexture(data, W, Hh, THREE.RedFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  U.tCity.value = t; U.uCityBox.value.set(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
}
