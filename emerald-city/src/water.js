// Elliott Bay / Puget Sound: analytic sky reflections, sun glitter, city-light streaks.
import * as THREE from 'three';
import { U, ATM_GLSL } from './atmosphere.js';

export function createWater() {
  // tessellated: as two vast triangles the depth interpolated across them was metres off near the camera, and the
  // sea drew over the seaplane's floats and anything else standing a little above the waterline
  const g = new THREE.PlaneGeometry(130000, 130000, 256, 256);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW;
      ${ATM_GLSL}
      uniform vec4 uFloat; uniform float uFloatS;
      vec2 waveGrad(vec2 p, float t, float fp){
        // sum of directional sine waves; each one fades out once it is smaller than a couple of pixels
        vec2 g = vec2(0.0);
        float a = 1.0, f = 1.0;
        for (int i = 0; i < 5; i++) {
          float fi = float(i);
          vec2 d = normalize(vec2(cos(fi * 1.7 + 0.6), sin(fi * 1.7 + 0.6)));
          // each wave train wanders: a slow noise in its phase keeps the swell from lining up into straight stripes
          float ph = dot(p, d) * 0.11 * f + t * (0.9 + fi * 0.37) * sqrt(f) + vnoise(p * 0.0045 + fi * 7.3) * 9.0;
          g += d * cos(ph) * a * (0.55 + 0.9 * vnoise(p * 0.006 - fi * 3.1)) * (1.0 - smoothstep(0.12, 0.35, fp * 0.11 * f / 6.2832));
          a *= 0.62; f *= 1.9;
        }
        return g;
      }
      // ripples of wavelength L (metres), as a slope; stretched across the wind
      vec2 rip(vec2 p, float L, float t){
        vec2 q = p / L * vec2(1.0, 0.5) + vec2(t * 0.06, t * 0.03) + L * 0.37;
        float n = vnoise(q);
        return vec2(vnoise(q + vec2(0.35, 0.0)) - n, (vnoise(q + vec2(0.0, 0.35)) - n) * 0.5) / 0.35;
      }
      void main(){
        vec2 p = vW.xz;
        vec3 vv = cameraPosition - vW; float dist = length(vv); vec3 V = vv / dist;
        float t = uTime;
        float e = 0.6;
        // small chop, stretched across the wind: isotropic noise here reads as crumpled foil from a low camera
        vec2 cs = vec2(0.13, 0.30);
        float n0 = fbm(p * cs + vec2(t * 0.11, t * 0.07));
        vec2 ng = vec2(fbm((p + vec2(e, 0.0)) * cs + vec2(t * 0.11, t * 0.07)) - n0, fbm((p + vec2(0.0, e)) * cs + vec2(t * 0.11, t * 0.07)) - n0) / e;
        float chop = mix(0.10, 0.26, uRain);
        float farFade = 1.0 / (1.0 + dist * 0.0012);
        // metres per pixel here: ripples finer than that cannot be drawn, only aliased into sparkle
        float fp = length(fwidth(p));
        float hf = 1.0 - smoothstep(0.25, 0.9, fp * 0.16);
        float hg = 1.0 - smoothstep(0.012, 0.05, fp);          // the glitter is finer still: it fades sooner
        // far off the swell flattens toward a mirror: seen from height, a calm bay reflects the clouds whole instead of in combs
        vec2 grad = waveGrad(p, t, fp) * 0.055 * farFade * farFade + ng * chop * mix(0.25, 1.0, farFade) * hf;
        // from any height the open water is not one mirror: the wind lays ruffled patches and lanes on it, with glassy
        // slicks between, and their ripples are drawn at whatever wavelength is a few pixels here (two octaves
        // cross-faded by the pixel footprint), so they neither vanish into a mirror nor alias into sparkle
        float wind = smoothstep(0.36, 0.66, fbm(vec2(p.x * 0.0011, p.y * 0.0026) + vec2(t * 0.004, 0.0) + vnoise(p * 0.004) * 0.7));
        float farK = smoothstep(120.0, 800.0, dist);
        float lv = log2(max(fp * 5.0, 0.5)), lf = floor(lv), lt = lv - lf;
        vec2 rg = rip(p, exp2(lf), t) * (1.0 - lt) + rip(p, exp2(lf + 1.0), t) * lt;
        grad += rg * farK * mix(0.004, 0.03, wind);
        vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
        vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.002; R = normalize(R);
        float ndv = max(dot(N, V), 0.0);
        float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
        vec3 refl = skyColor(R, 0.0);
        // and where the wind has ruffled it, the countless unresolved wavelets blur that reflection: average it over a
        // lobe (spread sideways and up), so the clouds soften into a sheen and the patches read against the slicks
        // close in, the chop itself is a few centimetres of slope per pixel: no cloud edge survives it crisp
        float rough = max(wind * farK, 0.65 * (1.0 - farK));
        if (rough > 0.02) {
          vec3 sd1 = normalize(vec3(-R.z, 0.0, R.x));
          float spr = mix(0.05, 0.16, farK);                     // near, a narrower lobe: wide taps there ghost the clouds
          vec3 rb = skyColor(normalize(R + sd1 * spr + vec3(0.0, spr * 0.3, 0.0)), 0.0) + skyColor(normalize(R - sd1 * spr + vec3(0.0, spr * 0.3, 0.0)), 0.0) + skyColor(normalize(R + vec3(0.0, spr * 0.75, 0.0)), 0.0);
          refl = mix(refl, (refl + rb) * 0.25 * 0.93, rough);
        }
        vec3 deep = vec3(0.012, 0.045, 0.055) * (uAmb * 1.6 + uLightCol * 0.10) ;
        // subsurface scatter toward the light on wave faces
        deep += vec3(0.02, 0.09, 0.08) * uLightCol * 0.06 * max(dot(N.xz, -normalize(uLightDir.xz + 1e-4)), 0.0);
        vec3 col = mix(deep, refl, fres);
        // sun / moon glitter path
        float sd = max(dot(R, uLightDir), 0.0);
        // the ripples that were faded out still roughen the sea: the glint widens with them, keeping its energy
        float gn = mix(70.0, 900.0, hf);
        // the broad sheen is not a smooth blob: it is countless wavelet faces each flashing the sun at the eye
        // (each glint is a wavelet face a few centimetres across, so the sparkles are fine points, not blotches)
        vec2 gp = p * vec2(13.0, 17.0) + vec2(t * 1.6, -t * 1.1);
        float glit = vnoise(gp) * vnoise(gp * 1.9 + 5.1 - t * 0.9) * vnoise(gp * 0.37 + 2.3);
        glit = smoothstep(0.13, 0.30, glit);
        glit = mix(0.20, glit * 2.6, hg);                     // past where a wavelet is a pixel wide, keep its average
        // water reflects only a few percent looking straight down: from a plane or a parachute the sun's glitter path is a
        // silvery sheen on the bay, not a white-out; at a low angle across the water it is the full blaze
        float sunF = mix(clamp(fres * 6.0, 0.12, 1.0), 1.0, hf);    // (where the wavelets are resolved, their own tilted faces do the glinting)
        col += uLightCol * ((pow(sd, gn) * 28.0 * (gn + 2.0) / 902.0 + pow(sd, 18.0) * 0.05) * sunF + pow(sd, 70.0) * 0.55 * glit * mix(0.6, 1.0, sunF)) * (1.0 - uRain);   // (the sparkles are steep wavelet faces: more of their light survives)
        // night: the waterfront's lights, mirrored. Follow the reflected ray to the shoreline and ask whether it meets
        // the lit city there (a window in the skyline, or the promenade's lamps at the water's edge): the waves then
        // stretch every light into a column running down the water toward the eye, as real reflections do
        if (uNight > 0.01 && R.x > 0.02 && vW.x < -30.0) {
          float tS = (-30.0 - vW.x) / R.x;
          vec3 hs = vW + R * tS;
          // where along the shore a light sits is fixed by the calm-water mirror (so each window stays one steady column
          // on screen); the ripples only smear it up and down. Taking the rippled hit point for both made neighbouring
          // pixels land windows apart and the reflection broke into salt-and-pepper speckle
          vec3 R0 = vec3(-V.x, abs(V.y) + 0.002, -V.z);
          vec3 hs0 = R0.x > 0.02 ? vW + R0 * ((-30.0 - vW.x) / R0.x) : hs;
          float zz = mix(hs0.z, hs.z, 0.12), yy = hs.y;
          float calm = 1.0 - smoothstep(0.4, 1.2, abs(hs.y - hs0.y) / 3.9);   // ripple smear under a storey: windows stay distinct
          float inCity = smoothstep(-1300.0, -900.0, zz) * smoothstep(2100.0, 1650.0, zz);
          float skyline = 10.0 + 190.0 * exp(-pow((zz - 1010.0) / 420.0, 2.0)) + 60.0 * exp(-pow((zz - 350.0) / 300.0, 2.0));
          float under = smoothstep(skyline, skyline * 0.75, yy) * step(4.0, yy);
          // window by window (a bay wide, a storey tall), each lit one mirrored as a narrow column: the waves smear it
          // up and down into the streaks a lit window really makes on water, instead of blobs of light
          vec2 wc = vec2(zz / 3.2, yy / 3.9);
          float winOn = step(0.6, hash21(floor(wc) + floor(zz / 37.0) * 3.1)) * (0.6 + 0.4 * hash21(floor(wc) + 7.0));
          float fwc = fwidth(wc.x);
          // smeared over several storeys, a column shows its average: some window columns of a tower lit more than others
          float colOn = 0.12 + 0.45 * hash21(vec2(floor(wc.x), floor(zz / 37.0)) + 13.0);
          // and where a column is under a pixel, only whole towers (one brighter, one dimmer) can be told apart
          colOn = mix(colOn, 0.18 + 0.32 * hash21(vec2(floor(zz / 37.0), 5.0)), smoothstep(0.07, 0.25, fwc));
          winOn = mix(colOn, winOn, calm);
          // where a storey shrinks under a pixel the on/off pattern can only flicker into dashes: keep its average
          winOn = mix(winOn, 0.32, smoothstep(0.25, 0.8, max(fwidth(wc.y) * calm, fwc)));
          float wx = smoothstep(0.18, 0.32, fract(wc.x)) * (1.0 - smoothstep(0.68, 0.82, fract(wc.x)));
          float win = winOn * mix(wx, 0.5, smoothstep(0.05, 0.2, fwc)) * 1.6;
          // a lamp's column on water is as long as the waves are steep: every facet tilted a few degrees toward the
          // light flashes it, so the farther the shore the taller the band of reflected heights that still catch it
          // (from a plane the waterfront lights pour long gold columns across the bay, not a thin line at the wall)
          float tol = 3.0 + tS * (0.05 + 0.10 * wind);
          float lamps = exp(-max(yy - 4.0, 0.0) / tol) * sqrt(3.0 / tol) * step(0.0, yy) * smoothstep(0.35, 0.8, vnoise(vec2(zz * 0.06, 7.0)));
          lamps *= 0.2 + 1.4 * smoothstep(0.35, 0.8, vnoise(vec2(vW.x * 0.45, vW.z * 0.12) + vec2(t * 0.4, 0.0)));     // broken across by the swell
          // right under the eye the screen-space pass mirrors the real waterfront, so the traced stand-in fades out there
          float lights = inCity * win * under * 0.5 * smoothstep(15.0, 90.0, dist) * exp(-tS / 1200.0);
          // the facets that send a lamp to the eye are steep, so they reflect it at a grazing angle: far more than
          // the flat-water Fresnel term would let through
          float lampL = inCity * lamps * 1.2 * exp(-tS / 1500.0);
          // mostly warm; a cool office floor here and there (window by window, not whole districts of pale blue)
          vec3 lc = mix(vec3(1.0, 0.66, 0.34), vec3(0.80, 0.86, 0.95), step(0.82, hash21(floor(vec2(zz * 0.11, yy * 0.16)))) * 0.7);
          col += lc * lights * uNight * (0.12 + fres) * 0.80;
          col += vec3(1.0, 0.70, 0.38) * lampL * uNight * (0.35 + 0.5 * fres) * 1.25;
        }
        // the seaplane's floats sit in the water, not on a mirror: a ragged collar of foam where each hull cuts the
        // surface, the water round it stirred dark, and once it moves, white water off the sterns and the two arms of a
        // wake opening behind at the classic ~19 degrees, fading as they spread
        float foamM = 0.0;
        if (uFloat.w > 0.01) {
          vec2 dp = p - uFloat.xy; float ch = cos(uFloat.z), sh = sin(uFloat.z);
          vec2 lp = vec2(dot(dp, vec2(ch, -sh)), dot(dp, vec2(sh, ch)));     // across, along the hull (forward +)
          if (dot(lp, lp) < 220.0 * 220.0) {
            float sp = uFloatS, mv = smoothstep(0.5, 4.0, sp), foam = 0.0, stir = 0.0;
            for (int k = 0; k < 2; k++) {
              vec2 q = vec2(lp.x - (k == 0 ? -1.42 : 1.42), lp.y);
              float d = length(vec2(q.x, q.y - clamp(q.y, -3.6, 3.1))) - 0.30;
              float ad = max(d, 0.0);
              foam += exp(-ad / (0.10 + 0.22 * mv)) * (1.0 + mv * smoothstep(2.0, 3.4, q.y));   // bow wave piles up
              stir += exp(-ad / 1.4);
              float b = -3.6 - q.y;                               // metres astern of this float
              if (b > 0.0) {
                // (a taxiing float leaves thin, broken lines, not painted stripes: narrow arms that thin out within a
                // few lengths, and a short boil of white water off the step)
                float arm = exp(-pow((abs(q.x) - 0.36 * b - 0.2) / (0.12 + 0.025 * b), 2.0)) * exp(-b / (5.0 + 0.7 * sp));
                float trail = exp(-pow(q.x / (0.22 + 0.04 * b), 2.0)) * exp(-b / (2.5 + 0.5 * sp));
                foam += (arm * 0.75 + trail * 1.2) * mv;
                stir += trail * mv;
              }
            }
            // foam is never a smooth smear: lace of bubbles torn by the chop, drifting slowly
            float lace = vnoise(p * 2.3 + vec2(t * 0.35, -t * 0.2)) * 0.5 + vnoise(p * 6.1 - vec2(t * 0.5, 0.0)) * 0.3 + vnoise(p * 17.0 + t * 0.8) * 0.2;
            float lw = fwidth(foam * lace) + 0.02;
            // dense right at the hull, opening into veins and holes as it trails away
            foamM = smoothstep(0.45 - lw, 0.85 + lw, foam * (0.15 + 1.5 * lace)) * min(foam, 1.0) * uFloat.w * (1.0 - smoothstep(60.0, 220.0, dist));
            col *= 1.0 - 0.3 * clamp(stir, 0.0, 1.0) * uFloat.w * (1.0 - foamM);
            vec3 foamC = vec3(0.70, 0.75, 0.77) * (uAmb + uLightCol * max(uLightDir.y, 0.0) * 0.8);
            col = mix(col, foamC, foamM * 0.8);
          }
        }
        col = applyFog(col, vW);
        // ask the reflection pass for the skyline, the ferry and the wheel, strongest at grazing angles
        gl_FragColor = vec4(col, mix(1.0 - clamp(fres * 1.1, 0.0, 0.8) * smoothstep(2600.0, 500.0, length(vW - cameraPosition)), 1.0, foamM));
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}
