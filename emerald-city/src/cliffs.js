// Cliff bands on Rainier's flanks. The mountain mesh is ~33 m a cell on the flanks, far too coarse to hold a cliff,
// so its steep rock read as a smooth painted slope. Near the camera a fine patch (mountains.js) takes the mesh's
// surface and terraces it here: on steep rock the flows of lava stack into benches and risers, each band 18-32 m,
// the bench a near-level shelf and the riser a near-vertical wall, with the lines wandering off the contours. The walker
// and the scree stand on the same carved surface.
import { rainierMesh, wNoise as vn } from './wildwood.js';

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The carving at (x, z), given the mesh's height y there, its slope st (rise per metre) and height fraction h01. */
export function cliffDisp(x, z, y, st, h01) {
  if (h01 < 0.18 || h01 > 0.74 || st < 0.42) return 0;
  const k = ss(0.42, 0.8, st) * ss(0.18, 0.26, h01) * ss(0.74, 0.62, h01)
    * ss(0.32, 0.5, vn(x * 0.006 + 31, z * 0.006 + 17) * 0.7 + vn(x * 0.02 + 3, z * 0.02 + 5) * 0.3);
  if (k <= 0) return 0;
  const Hb = 18 + 14 * vn(x * 0.004 + 7, z * 0.004 + 3);
  const t = (y + 9 * (vn(x * 0.02 + 1, z * 0.02 + 2) - 0.5)) / Hb, f = t - Math.floor(t);
  // the bench takes 12 % of the band's height over four fifths of its run, the riser the rest (a wall 4-5 times the slope)
  const g = f < 0.8 ? f * 0.12 / 0.8 : 0.12 + (f - 0.8) / 0.2 * 0.88;
  const rough = (vn(x * 0.4 + 5, z * 0.4 + 9) - 0.5) * (f > 0.76 ? 2.2 : 0.5) + (vn(x * 0.13 + 2, z * 0.13 + 8) - 0.5) * 1.5;
  return ((g - f) * Hb + rough) * k;
}

/** How far the cliffs move Rainier's drawn surface at (x, z) (0 off the mountain or off its steep rock). */
export function cliffAt(x, z) {
  const rm = rainierMesh(x, z); if (!rm) return 0;
  const e = 3, a = rainierMesh(x + e, z), b = rainierMesh(x, z + e); if (!a || !b) return 0;
  return cliffDisp(x, z, rm[0], Math.hypot(a[0] - rm[0], b[0] - rm[0]) / e, rm[1]);
}
