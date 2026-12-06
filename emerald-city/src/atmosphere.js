// Sky, aerial perspective, time of day and the shared material patch.
import * as THREE from 'three';
import { NOISE_GLSL, clamp, lerp, smoothstep } from './util.js';
import { makeDetailTexture } from './detail.js';

export const U = {
  uTime: { value: 0 },
  uWildR: { value: 0 },      // how far round the camera the wild forest stands as real trees (wildwood.js)
  uSeeT: { value: new THREE.Vector4(0, -1e5, 0, 0) },     // what the follow camera looks at (xyz) and whether to keep it in view (w)
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },     // true sun direction (may be below horizon)
  uMoonDir: { value: new THREE.Vector3(0.5, 0.62, -0.6).normalize() },
  uLightDir: { value: new THREE.Vector3(0, 1, 0) },   // main shadow-casting light (sun or moon)
  uLightCol: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() },
  uAmb: { value: new THREE.Color() },
  uFogCol: { value: new THREE.Color() },
  uFogSun: { value: new THREE.Color() },
  uFogP: { value: new THREE.Vector4(0.00016, 0.0022, 0.97, 6) },
  uNight: { value: 0 },
  uWet: { value: 0.35 },
  uRain: { value: 0 },
  uCar: { value: new THREE.Vector4(1e5, 0, 1e5, 0) },   // the player's car (x, ground y, z, heading): it hides what lies behind it in puddles
  uFloat: { value: new THREE.Vector4(1e5, 1e5, 0, 0) },  // the seaplane on the water (x, z, heading, how far it sits in it) for its foam and wake
  uFloatS: { value: 0 },
  uCloud: { value: 0.40 },
  uSunDisc: { value: 1 },
  tDetail: { value: makeDetailTexture() },
  tCity: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) },   // city height map (see skyvis.js)
  uCityBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uGI: { value: 0 },   // micro-detail: R asphalt, G concrete, B grass, A grain
};

const UNIFORM_DECL = /* glsl */ `
uniform float uTime, uNight, uWet, uRain, uCloud, uSunDisc;
uniform vec4 uCar, uSeeT;
uniform vec3 uSunDir, uMoonDir, uLightDir, uLightCol, uZenith, uHorizon, uGlow, uAmb, uFogCol, uFogSun;
uniform vec4 uFogP;
`;

export const ATM_GLSL = UNIFORM_DECL + NOISE_GLSL + /* glsl */ `
// one granite paver, for the promenade and the seawall: p = world xz, cid = the paver's cell, lp = position inside it
// (metres from its centre, ±0.45), fw = metres per pixel, pj = joint coverage. Each stone has its own shade and
// warmth, a speckled grain (averaged away once finer than a pixel), arrised edges catching the light, the odd gum
// spot or stain, a slight tilt of its own (so each one takes the sky a little differently) and a tread-polished face.
vec3 paverStone(vec2 p, vec2 cid, vec2 lp, float fw, float pj, inout vec3 nrmV, inout float rough){
  float h1 = hash21(cid), h2 = hash21(cid + 7.3), h3 = hash21(cid + 19.1), h4 = hash21(cid + 31.7);
  // stones cut from one quarry run differ only a little: a strong per-slab swing reads as a checkerboard of CG tiles
  vec3 c = vec3(0.30, 0.285, 0.265) * (0.88 + 0.20 * h1) * mix(vec3(1.03, 1.0, 0.96), vec3(0.97, 0.99, 1.03), h2);
  float gK = 1.0 - smoothstep(0.004, 0.02, fw);
  // the grain: two octaves on rotated lattices and left soft (sharpened value noise on the world axes drew a
  // blocky grid of squares, like a low-resolution texture, over every slab)
  vec2 pr1 = mat2(0.8, -0.6, 0.6, 0.8) * p, pr2 = mat2(0.28, 0.96, -0.96, 0.28) * p;
  float fl = vnoise(pr1 * 37.0 + cid * 5.3) * 0.55 + vnoise(pr2 * 89.0 + cid * 2.7) * 0.45;
  c *= mix(1.0, 0.78 + 0.44 * fl, gK);
  float gK2 = 1.0 - smoothstep(0.0015, 0.006, fw);
  c += vec3(0.045, 0.043, 0.04) * smoothstep(0.78, 0.9, vnoise(mat2(0.6, 0.8, -0.8, 0.6) * p * 170.0 + 3.0)) * gK2;   // pale feldspar flecks, a few mm across
  float ed = 0.45 - max(abs(lp.x), abs(lp.y));
  c *= 1.0 + 0.16 * (1.0 - smoothstep(0.012, 0.035 + fw, ed)) * (1.0 - pj) * smoothstep(0.03, 0.008, fw);   // worn arris
  // weathering across a slab: darker where water stands by the joints, a few blotches
  c *= 1.0 - 0.16 * smoothstep(0.5, 0.85, vnoise(p * 1.3 + cid * 2.1)) * h3;
  vec2 gq = p * 1.9 + 11.0; vec2 gc = floor(gq);
  // flattened gum: a few small discs of mixed size and age, not one big round spot on every other slab
  float gr = 0.018 + 0.035 * hash21(gc + 4.0);
  float gum = step(0.93, hash21(gc + 2.0)) * (1.0 - smoothstep(gr, gr + 0.012 + fw * 2.0, length(fract(gq) - 0.5 - (hash22(gc) - 0.5) * 0.6)));
  gum *= (0.35 + 0.5 * hash21(gc + 6.0)) * (1.0 - smoothstep(0.01, 0.035, fw));
  c = mix(c, vec3(0.16, 0.155, 0.15), gum);
  // the grime of foot traffic and rain lies across the slabs, not stone by stone: broad darker drifts and paler
  // scrubbed stretches running over the joints, and dirt that has bled a hand's width out of every joint
  float grime = smoothstep(0.35, 0.8, vnoise(p * 0.35 + 17.0) * 0.6 + vnoise(p * 1.1 + 5.0) * 0.4);
  c *= 1.0 - 0.22 * grime;
  c *= mix(0.86, 1.0, smoothstep(0.0, 0.09, ed) * (1.0 - smoothstep(0.004, 0.03, fw)) + smoothstep(0.004, 0.03, fw) * 0.93);
  c *= 1.0 - 0.55 * pj;
  // each slab tilts a hair, and the middle of the walk is polished by feet: lower roughness there
  vec2 tilt = (vec2(h3, h4) - 0.5) * 0.05 * (1.0 - pj);
  nrmV = normalize(nrmV + (viewMatrix * vec4(tilt.x, 0.0, tilt.y, 0.0)).xyz);
  rough = mix(0.82, 0.56, smoothstep(0.35, 0.75, vnoise(p * vec2(0.05, 0.02) + 9.0)) * (1.0 - pj)) + 0.1 * gum;
  return c;
}
vec3 fogColorDir(vec3 dir){
  float s = pow(max(dot(dir, uSunDir), 0.0), uFogP.w);
  return mix(uFogCol, uFogSun, s);
}
vec3 skyColor(vec3 dir, float q);
vec3 applyFogK(vec3 col, vec3 wpos, float k){
  vec3 v = wpos - cameraPosition; float d = length(v); vec3 dir = v / max(d, 1e-4);
  float b = uFogP.y; float dy = dir.y; if (abs(dy) < 1e-4) dy = 1e-4;
  float od = k * uFogP.x * exp(-b * max(cameraPosition.y, 0.0)) * (1.0 - exp(-b * d * dy)) / (b * dy);
  float f = min(1.0 - exp(-od), uFogP.z);
  col = mix(col, fogColorDir(dir), f);
  // the last stretch before the far plane dissolves into the sky itself, so the land has no visible rim
  float rim = smoothstep(30000.0, 56000.0, d);
  if (rim > 0.0) col = mix(col, skyColor(vec3(dir.x, 0.0, dir.z), 0.0), rim);
  // in rain the cloud is down on the hills: past a few kilometres the land goes into the sky behind it (the
  // overcast itself, not the paler fog colour, or the mountain would stand as a bright cutout against the dark)
  if (uRain > 0.01 && d > 4000.0) col = mix(col, skyColor(normalize(vec3(dir.x, max(dir.y, 0.0), dir.z)), 0.0), uRain * smoothstep(4500.0, 12000.0, d));
  return col;
}
vec3 applyFog(vec3 col, vec3 wpos){ return applyFogK(col, wpos, 1.0); }

float hash31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }

// Procedural sky. q: 0 = cheap (reflections), 1 = full.
vec3 skyColor(vec3 dir, float q){
  float y = max(dir.y, 0.0);
  float mu = dot(dir, uSunDir);
  float m = max(mu, 0.0);
  vec3 col = mix(uHorizon, uZenith, 1.0 - exp(-y * 3.4));
  col += uGlow * (pow(m, 5.0) * 0.30 * exp(-y * 3.5) + pow(m, 48.0) * 0.45 + pow(m, 600.0) * 1.2);
  // belt of Venus opposite the low sun
  col += uGlow * vec3(0.30, 0.16, 0.26) * max(-mu, 0.0) * exp(-abs(y - 0.10) * 10.0) * 0.5;
  // a city lights its own sky: after dark the air over Seattle glows a dull sodium amber toward the horizon (more so
  // under cloud and rain), drowning all but the brightest stars; it fades out away from town and up high
  float cityK = uNight * smoothstep(14000.0, 3000.0, length(cameraPosition.xz - vec2(400.0, 500.0))) * (1.0 - smoothstep(2500.0, 6000.0, cameraPosition.y));
  col += vec3(0.075, 0.048, 0.028) * cityK * (exp(-y * 5.0) * 0.8 + 0.12) * (1.0 + uRain * 1.5);

  float cov = 0.0;
  if (dir.y > 0.005) {
    vec2 p = dir.xz / (dir.y + 0.10);
    vec2 w = p * 2.3 + uTime * vec2(0.008, 0.003);
    float d, d2, dOut;
    // dOut: the density a step further out toward the horizon, which on screen is just below. Where the cloud ends
    // there, this is its underside: even a small fair-weather puff has a flat grey base under its bright top
    if (q > 0.5) { vec2 wq = w + fbm3(w * 0.6 + 4.0) * 0.7; d = fbm(wq); d2 = fbm(wq + uLightDir.xz * 0.22); dOut = fbm(wq + normalize(p + 1e-4) * 0.45); }
    else { d = fbm3(w * 1.05 + 0.35); d2 = d - 0.05; dOut = d; }
    float th = 1.0 - uCloud;
    // cumulus have crisp, billowed edges, not a soft fade: near the edge the coverage is eroded by a finer layer of
    // billows, and the edge itself is tight overhead (it widens toward the horizon, where the layer is foreshortened)
    float bilSh = 0.5;
    if (q > 0.5) {
      float edgeZ = smoothstep(th - 0.22, th + 0.12, d * 1.15) * (1.0 - smoothstep(th + 0.12, th + 0.40, d * 1.15));
      vec2 bq = w * 3.7 + vec2(9.0, 3.0) + uTime * vec2(0.012, 0.004);
      float bil = fbm(bq);
      // each billow is a lump in the light: brighter on the side toward the sun, shadowed on the far side
      bilSh = clamp(0.5 + (bil - fbm(bq + uLightDir.xz * 0.35)) * 3.0, 0.0, 1.0);
      d += (bil - 0.5) * 0.17 * edgeZ;
      d2 += (bil - 0.5) * 0.17 * edgeZ;
      // overhead the layer is close and magnified, and the octaves above run out: a finer generation of cauliflower
      // lumps (faded out where it would be under a pixel) keeps the rims crisp instead of a soft cotton blur
      float wfw = length(fwidth(w));
      float fineK = (1.0 - smoothstep(0.02, 0.08, wfw)) * edgeZ;
      if (fineK > 0.001) {
        float fn = vnoise(bq * 3.1 + 17.0) * 0.6 + vnoise(bq * 6.7 + 5.0) * 0.4;
        d += (fn - 0.5) * 0.10 * fineK;
        d2 += (vnoise(bq * 3.1 + 17.0 + uLightDir.xz * 0.3) * 0.6 + vnoise(bq * 6.7 + 5.0 + uLightDir.xz * 0.3) * 0.4 - 0.5) * 0.10 * fineK;
      }
    }
    float cw = mix(0.22, 0.065, smoothstep(0.03, 0.45, dir.y));
    cov = smoothstep(th, th + cw, d * 1.15);
    float shade = clamp(0.55 + (d - d2) * 3.5, 0.0, 1.0);
    float thick = smoothstep(th + 0.05, th + 0.45, d * 1.15);
    float ml = max(dot(dir, uLightDir), 0.0);
    vec3 lit = uLightCol * (0.16 + 0.22 * shade) + uLightCol * pow(ml, 8.0) * 0.55 * (1.0 - thick * 0.6) + uZenith * 0.55 + uHorizon * 0.40;
    vec3 dark = uZenith * 0.42 + uHorizon * 0.22 + uGlow * 0.04;
    vec3 cc = mix(lit, dark, thick * (0.75 - 0.4 * shade));
    cc *= mix(0.80, 1.12, bilSh) * mix(1.0, 0.86, thick * (1.0 - bilSh));
    // looking up into a cumulus we see its flat base, in its own shadow: a soft blue-grey core under the sunlit
    // rims, the way fair-weather clouds look from the street (toward the horizon we see their sunlit flanks instead)
    // (already from 25-30 degrees up the bases show: only a thin bright rim of sunlit billows is left round a grey core)
    float underV = smoothstep(0.08, 0.50, dir.y);
    float baseK = smoothstep(th + 0.02, th + 0.24, d * 1.15) * underV;
    cc = mix(cc, cc * vec3(0.30, 0.33, 0.40) + uZenith * 0.12, baseK * (0.95 - 0.3 * shade));
    // a rain sky is one low sheet of nimbostratus: no sunlit side to its lumps (the fair-weather shading combed it into
    // fine horizontal ripples near the horizon), only broad soft swells of lighter and darker grey, and ragged scud
    // hurrying underneath it, darker, faster
    if (uRain > 0.01) {
      float nb = fbm3(w * 0.45 + 31.0 + uTime * vec2(0.004, 0.001));
      float scud = smoothstep(0.52, 0.78, fbm3(w * 1.2 + uTime * vec2(0.035, 0.012) + 7.0)) * smoothstep(0.02, 0.30, dir.y);
      vec3 nim = (uZenith * 0.62 + uHorizon * 0.34 + uLightCol * 0.10) * (0.80 + 0.40 * nb) * (1.0 - 0.25 * scud);
      cc = mix(cc, nim, uRain * 0.88);
    }
    float lowEdge = smoothstep(0.0, 0.07, d - dOut) * smoothstep(0.04, 0.20, dir.y) * (1.0 - uRain);
    cc = mix(cc, dark * 0.95 + uLightCol * 0.04, lowEdge * (0.80 - 0.25 * shade));
    cc += vec3(0.10, 0.065, 0.04) * cityK * (0.4 + 0.6 * thick) * (1.0 + uRain);       // cloud bases lit from below by the city
    // thin high cirrus
    float ci = 0.0;
    if (q > 0.5) {
      // cirrus is hair, not blobs: long thin fibres combed out along the high wind, gathered in drifting bands,
      // with hooked tails where the fibres fray. Past where a fibre is a pixel wide it settles to its average.
      vec2 cp = p * 1.4 + uTime * vec2(0.005, 0.001);
      vec2 cr = vec2(cp.x * 0.82 + cp.y * 0.57, -cp.x * 0.57 + cp.y * 0.82);
      cr.y += (vnoise(cr * 0.35 + 21.0) - 0.5) * 1.1 + (vnoise(cr * 1.3 + 4.0) - 0.5) * 0.25;      // the jet stream bends them
      // patches of cirrus, not sky-wide sheets: small tufts so the perspective fan of parallel fibres never reads as one long streak
      float band = smoothstep(0.52, 0.80, vnoise(cr * vec2(0.55, 1.2) + 11.0)) * smoothstep(0.35, 0.65, vnoise(cr * 1.1 + 3.0));
      float warp = vnoise(cr * vec2(0.6, 2.2) + 7.0) * 1.4 + sin(cr.x * 2.1 + vnoise(cr * 0.8) * 4.0) * 0.18;   // hooked, wavy tails
      float aa = 1.0 - smoothstep(0.012, 0.05, length(fwidth(cr)));
      float fib = mix(0.5, vnoise(vec2(cr.x * 3.2, cr.y * 20.0 + warp)), aa);
      float fib2 = mix(0.5, vnoise(vec2(cr.x * 6.5, cr.y * 48.0 + warp * 1.7) + 5.0), aa * aa);
      float brk = smoothstep(0.30, 0.80, vnoise(vec2(cr.x * 5.0, cr.y * 6.0) + 13.0));           // fibres fade in and out along their length
      float veil = smoothstep(0.45, 0.85, vnoise(cr * vec2(0.9, 1.6) + 31.0)) * band;             // soft cirrostratus haze the fibres sit in
      ci = band * smoothstep(0.50, 0.90, fib * 0.62 + fib2 * 0.38 + band * 0.08) * brk * 0.22 + veil * 0.05;
      ci *= (1.0 - uRain) * smoothstep(0.06, 0.30, dir.y);   // low down the fan converges into streaks: let haze take over
    }
    float fade = smoothstep(0.005, 0.14, dir.y);
    col = mix(col, uLightCol * 0.22 + uZenith * 0.7 + uHorizon * 0.5, ci * fade * (1.0 - cov));
    col = mix(col, cc, cov * fade * 0.94);
    cov *= fade;
  }
  if (q > 0.5) {
    // stars
    if (uNight > 0.35) {
      vec3 sd = dir * 420.0; vec3 c = floor(sd);
      float h = hash31(c);
      float tw = 0.75 + 0.25 * sin(uTime * 3.0 + h * 80.0);
      float pt = smoothstep(0.42, 0.05, length(fract(sd) - 0.5));
      float dark = smoothstep(0.10, 0.03, uZenith.b);
      col += vec3(0.9, 0.95, 1.0) * step(mix(0.985, 0.996, cityK), h) * tw * (0.25 + (h - 0.985) * 90.0) * pt * dark * smoothstep(0.02, 0.25, dir.y) * (1.0 - cov) * (1.0 - uRain);
      float mm = dot(dir, uMoonDir);
      // the moon: a little over twice its true size (as films and games draw it), not a lamp three degrees across, and not
      // a blank disc: the dark maria and a soft limb, so it reads as the moon even small
      float mDisc = 0.0;
      if (mm > 0.9998) {
        vec3 mt1 = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0))), mt2 = cross(mt1, uMoonDir);
        vec2 mq = vec2(dot(dir, mt1), dot(dir, mt2)) / 0.0105;            // unit radius at the limb
        float mr = length(mq);
        float maria = smoothstep(0.45, 0.70, vnoise(mq * 2.2 + 3.7) * 0.65 + vnoise(mq * 5.0 + 1.3) * 0.35);
        mDisc = (1.0 - smoothstep(0.92, 1.0, mr)) * (1.0 - 0.38 * maria) * (1.0 - 0.25 * mr * mr);
      }
      col += vec3(0.85, 0.9, 1.0) * (mDisc * 2.2 + pow(max(mm, 0.0), 300.0) * 0.12) * (1.0 - cov * 0.9) * smoothstep(0.35, 1.0, uNight);
    }
    col += uGlow * uSunDisc * smoothstep(0.99986, 0.99996, mu) * 60.0 * (1.0 - cov);
  }
  // horizon haze melts into the fog colour so distant land and sky meet seamlessly
  vec3 fc = fogColorDir(dir);
  col = mix(col, fc, exp(-y * 15.0) * 0.96);
  if (dir.y < 0.0) col = mix(fc, fc * 0.55, smoothstep(0.0, -0.3, dir.y));
  return col;
}
`;

function strHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

/**
 * Patch a built-in material: shared atmosphere uniforms, world-space varyings,
 * analytic height fog, plus optional injected code.
 *   frag: runs before lighting; may edit diffuseColor, roughnessFactor, metalnessFactor, normal, totalEmissiveRadiance
 */
// ---------- two-cascade sun shadows ----------
// A second, colourless directional light renders a tight shadow map around the focus point. The lighting loop is
// patched so the sun reads that map near the camera and blends out to its own wide map farther away.
THREE.ShaderChunk.shadowmap_pars_fragment += /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
float cascadeShadow() {
  vec3 pn = vDirectionalShadowCoord[ 1 ].xyz / vDirectionalShadowCoord[ 1 ].w;
  vec2 e = abs( pn.xy - 0.5 ) * 2.0;
  float w = 1.0 - smoothstep( 0.80, 0.97, max( e.x, e.y ) );
  float far = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
  // the wide map ends in a square; fade its shadows out before the edge so the border never draws a line
  vec3 pf = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
  vec2 ef = abs( pf.xy - 0.5 ) * 2.0;
  far = mix( far, 1.0, smoothstep( 0.78, 0.98, max( ef.x, ef.y ) ) );
  float s = far;
  if ( w > 0.0 ) {
    float near = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
    s = mix( far, near, w );
  }
  #if NUM_DIR_LIGHT_SHADOWS > 2
  // the hero's own map: a few metres square around the player, holding only the hero (the cascades leave it out),
  // so the dragon's shadow on itself and on the street is crisp instead of a 3-cm checker; outside it reads as lit
  s = min( s, getShadow( directionalShadowMap[ 2 ], directionalLightShadows[ 2 ].shadowMapSize, directionalLightShadows[ 2 ].shadowIntensity, directionalLightShadows[ 2 ].shadowBias, directionalLightShadows[ 2 ].shadowRadius, vDirectionalShadowCoord[ 2 ] ) );
  #endif
  return s;
}
#endif
`;
{
  const before = THREE.ShaderChunk.lights_fragment_begin;
  THREE.ShaderChunk.lights_fragment_begin = before.replace(
    /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*;/,
    (m) => `#if NUM_DIR_LIGHT_SHADOWS > 1\n\t\t#if UNROLLED_LOOP_INDEX == 0\n\t\tdirectLight.color *= receiveShadow ? cascadeShadow() : 1.0;\n\t\t#endif\n\t\t#else\n\t\t${m}\n\t\t#endif`);
  if (THREE.ShaderChunk.lights_fragment_begin === before) console.warn('shadow cascade patch did not apply');
}

// fragment-only helpers: the shared detail texture and derivative bump mapping
const DETAIL_GLSL = /* glsl */ `
uniform sampler2D tDetail, tCity; uniform vec4 uCityBox; uniform float uGI;
// fraction of the sky dome visible from p: six directions, three distances each, against the city height map
float skyVis(vec3 p){
  vec2 uv = (p.xz - uCityBox.xy) * uCityBox.zw;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float occ = 0.0, y = p.y + 0.3;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0471976 + 0.35; vec2 d = vec2(cos(a), sin(a)) * uCityBox.zw;
    float t = max(max((texture2D(tCity, uv + d * 9.0).r - y) / 9.0, (texture2D(tCity, uv + d * 26.0).r - y) / 26.0), max((texture2D(tCity, uv + d * 70.0).r - y) / 70.0, 0.0));
    occ += t * t / (1.0 + t * t);
  }
  return 1.0 - occ / 6.0;
}
const mat2 DROT = mat2(0.8, -0.6, 0.6, 0.8);
const float DTEX = 1.5 / 1024.0;      // finite-difference step for detail gradients, in texture space
// two rotated scales of one channel, so the tile never reads as a repeat
vec4 detail2(vec2 p, float s){ return texture2D(tDetail, p / s) * 0.68 + texture2D(tDetail, DROT * p / (s * 3.37) + 0.37) * 0.32; }
// the same texture projected along the three world axes, for geometry without texture coordinates
vec4 triDetail(vec3 p, vec3 n, float s){ vec3 w = n * n; w /= (w.x + w.y + w.z); return texture2D(tDetail, p.zy / s) * w.x + texture2D(tDetail, p.xz / s) * w.y + texture2D(tDetail, p.xy / s) * w.z; }
// perturb a view-space normal by a height field (metres) using screen-space derivatives
vec3 bumpN(vec3 n, vec3 p, float h, float k){
  vec3 dpx = dFdx(p), dpy = dFdy(p); float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx); float det = dot(dpx, r1);
  return normalize(abs(det) * n - k * sign(det) * (hx * r1 + hy * r2));
}
`;

/** Objects on this layer cast shadows only into the hero map (the main camera must enable it to see them). */
export const HERO_LAYER = 5;
// The shadow maps' own layers. three.js tests a shadow caster's layers against the view camera's, not the shadow
// camera's, so the hero map (a 5 m square meant for the dragon alone) drew every caster whose bounding sphere touched
// it: whole 200 m patches of houses, trees and hedges, 2.6M triangles a frame for nothing. A caster the shadow
// camera's layers leave out is now skipped for that map (its draw range emptied for the one draw, then restored)
THREE.Mesh.prototype.onBeforeShadow = function (renderer, object, camera, shadowCamera, geometry) {
  if (!this.layers.test(shadowCamera.layers)) { this._shadowDR = geometry.drawRange.count; geometry.drawRange.count = 0; }
};
THREE.Mesh.prototype.onAfterShadow = function (renderer, object, camera, shadowCamera, geometry) {
  if (this._shadowDR !== undefined) { geometry.drawRange.count = this._shadowDR; this._shadowDR = undefined; }
};
const HERO_R = 2.4;

export function patch(mat, opt = {}) {
  const lit = !mat.isMeshBasicMaterial && !mat.isPointsMaterial && !mat.isLineBasicMaterial;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, opt.uniforms || {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nuniform float uTime;\n' + (opt.vertPars || ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (opt.vertBegin || ''))
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = transpose(mat3(viewMatrix)) * mvPosition.xyz + cameraPosition;\n'
        + (lit ? 'vWNrm = transpose(mat3(viewMatrix)) * transformedNormal;\n' : '') + (opt.vert || ''));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\n' + ATM_GLSL + DETAIL_GLSL + 'float gEnvOcc = 1.0; float gAmbOcc = 1.0; float gSSR = 0.0;\n' + (opt.fragPars || ''))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + (opt.frag || ''))
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + (opt.mat || ''))
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nradiance *= gEnvOcc; iblIrradiance *= gAmbOcc;\n'
        + 'if (uNight > 0.02) { vec2 cu = (vWPos.xz - uCityBox.xy) * uCityBox.zw; if (cu.x > 0.0 && cu.x < 1.0 && cu.y > 0.0 && cu.y < 1.0) { vec2 e6 = 6.0 * uCityBox.zw; float gmin = min(min(texture2D(tCity, cu + vec2(e6.x, 0.0)).r, texture2D(tCity, cu - vec2(e6.x, 0.0)).r), min(texture2D(tCity, cu + vec2(0.0, e6.y)).r, texture2D(tCity, cu - vec2(0.0, e6.y)).r)); iblIrradiance += vec3(1.0, 0.72, 0.42) * (0.17 * uNight * smoothstep(9.0, 1.5, vWPos.y - gmin)); } }\n'
        + 'if (uGI > 0.5) { float sv = skyVis(vWPos); iblIrradiance *= mix(0.5, 1.0, sv); radiance *= mix(0.6, 1.0, sv); iblIrradiance += uLightCol * vec3(1.0, 0.90, 0.78) * (0.21 * (1.0 - sv) * smoothstep(0.0, 0.3, uLightDir.y) * (1.0 - uNight)); }\n'
        // sunlight bounced off the ground: warms and lifts everything that faces sideways or down
        + 'iblIrradiance += uLightCol * vec3(1.0, 0.93, 0.84) * (0.11 * max(uLightDir.y, 0.0) * (1.0 - normalize(vWNrm).y)) * gAmbOcc * (1.0 - uNight);\n'
        // and off everything else: a street in shade is still lit by the sunlit walls and sky haze around it
        + 'iblIrradiance += uLightCol * vec3(1.0, 0.96, 0.90) * (0.075 * smoothstep(0.0, 0.3, uLightDir.y)) * (1.0 - uNight);\n'
        // the sky-only environment over-blues the shade; real shade also holds light from walls and pavement, which is grey
        + '{ float il = dot(iblIrradiance, vec3(0.30, 0.55, 0.15)); iblIrradiance = mix(iblIrradiance, vec3(il), 0.30 * (1.0 - uNight)); }\n' + (opt.post || ''))
      // a punctual sun or moon at the mirror angle of near-mirror glass gives a GGX peak in the thousands, and bloom
      // grows that one pixel into a glowing square: cap the direct highlight (a real glint is still bright enough to bloom)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(12.0));')
      .replace('#include <fog_fragment>', (opt.final || '') + '\ngl_FragColor.rgb = applyFog(gl_FragColor.rgb, vWPos);\n#ifdef OPAQUE\ngl_FragColor.a = 1.0 - gSSR;\n#endif');
  };
  const key = strHash((opt.mat || '') + (opt.vertPars || '') + (opt.vertBegin || '') + (opt.vert || '') + (opt.fragPars || '') + (opt.frag || '') + (opt.post || '') + (opt.final || '') + (opt.key || ''));
  mat.customProgramCacheKey = () => key; mat.userData.key = opt.key || mat.userData.key;
  return mat;
}

// ---------- palette keyed by sun elevation (degrees) ----------
const KEYS = [
  { el: -18, zen: [0.005, 0.009, 0.024], hor: [0.040, 0.038, 0.055], glow: [0.0, 0.0, 0.0], sun: [0, 0, 0], exp: 1.12 },
  { el: -7, zen: [0.022, 0.05, 0.15], hor: [0.17, 0.15, 0.24], glow: [0.75, 0.24, 0.06], sun: [0, 0, 0], exp: 1.12 },
  { el: -2, zen: [0.07, 0.14, 0.36], hor: [0.62, 0.36, 0.26], glow: [1.7, 0.62, 0.16], sun: [0.9, 0.3, 0.1], exp: 1.12 },
  { el: 3, zen: [0.12, 0.25, 0.58], hor: [0.95, 0.62, 0.40], glow: [1.9, 1.0, 0.40], sun: [3.6, 1.65, 0.62], exp: 1.0 },
  { el: 10, zen: [0.13, 0.30, 0.72], hor: [0.92, 0.76, 0.60], glow: [1.3, 0.9, 0.5], sun: [4.8, 3.0, 1.7], exp: 0.88 },
  { el: 25, zen: [0.11, 0.28, 0.72], hor: [0.60, 0.74, 0.92], glow: [0.55, 0.5, 0.42], sun: [5.0, 4.2, 3.3], exp: 0.72 },
  { el: 58, zen: [0.09, 0.25, 0.72], hor: [0.55, 0.72, 0.96], glow: [0.3, 0.3, 0.3], sun: [5.2, 4.8, 4.2], exp: 0.68 },
];
function samplePalette(el) {
  let i = 0;
  while (i < KEYS.length - 2 && el > KEYS[i + 1].el) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = clamp((el - a.el) / (b.el - a.el), 0, 1);
  const mix3 = (k) => [lerp(a[k][0], b[k][0], t), lerp(a[k][1], b[k][1], t), lerp(a[k][2], b[k][2], t)];
  return { zen: mix3('zen'), hor: mix3('hor'), glow: mix3('glow'), sun: mix3('sun'), exp: lerp(a.exp, b.exp, t) };
}

export class Atmosphere {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer;
    this.hour = 18.3; this.rain = 0; this.exposure = 1; this.sunEl = 0;
    this.envDirty = true; this._envKey = '';

    const skyMat = new THREE.ShaderMaterial({
      uniforms: U, side: THREE.BackSide, depthWrite: false, depthTest: true,
      vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `varying vec3 vDir;\n${ATM_GLSL}\nvoid main(){ gl_FragColor = vec4(skyColor(normalize(vDir), 1.0), 1.0); }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
    this.sky.scale.setScalar(20000); this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMat);
    envSky.scale.setScalar(50); this.envScene.add(envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(4096, 4096); s.bias = -0.00035; s.normalBias = 0.35;
    s.camera.near = 10; s.camera.far = 2600;
    this.shadowRange = 210;
    scene.add(this.sun); scene.add(this.sun.target);
    this.sun.shadow.camera.layers.enable(2);               // (see the shadow-layer gate below: layer 2 is the markers, rings and pearls)
    // near cascade: no light of its own, only a fine shadow map close to the action
    this.sunNear = new THREE.DirectionalLight(0x000000, 0);
    this.sunNear.castShadow = true;
    const sn = this.sunNear.shadow;
    sn.mapSize.set(4096, 4096); sn.bias = -0.00006; sn.normalBias = 0.06;
    sn.camera.near = 10; sn.camera.far = 2600; sn.camera.layers.enable(2);
    this.nearRange = 56;
    scene.add(this.sunNear); scene.add(this.sunNear.target);
    // hero cascade: a tiny, fine map that renders only the HERO_LAYER (the dragon), refreshed every frame
    this.sunHero = new THREE.DirectionalLight(0x000000, 0);
    this.sunHero.castShadow = true;
    const sh = this.sunHero.shadow;
    sh.mapSize.set(1024, 1024); sh.bias = -0.0003; sh.normalBias = 0.012;
    sh.camera.near = 2; sh.camera.far = 90; sh.camera.left = -HERO_R; sh.camera.right = HERO_R; sh.camera.top = HERO_R; sh.camera.bottom = -HERO_R;
    sh.camera.layers.set(HERO_LAYER); sh.camera.updateProjectionMatrix();
    scene.add(this.sunHero); scene.add(this.sunHero.target);
    this.setTime(this.hour);
  }

  setShadowQuality(size, range, nearSize = 0, nearRange = 56) {
    this.sun.shadow.mapSize.set(size, size); this.shadowRange = range;
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    const n = this.sunNear;
    n.castShadow = nearSize > 0; this.nearRange = nearRange;
    this.sunHero.castShadow = nearSize > 0;                 // shader index 2 is only ever the hero map
    if (nearSize > 0) n.shadow.mapSize.set(nearSize, nearSize);
    if (n.shadow.map) { n.shadow.map.dispose(); n.shadow.map = null; }
  }

  setTime(hour) {
    hour = ((hour % 24) + 24) % 24; this.hour = hour;
    const dayT = (hour - 6) / 13;
    let el, phi;
    if (dayT >= 0 && dayT <= 1) { phi = Math.PI * dayT; el = 58 * Math.sin(phi); }
    else { const nt = (((hour - 19) + 24) % 24) / 11; phi = Math.PI + Math.PI * nt; el = -38 * Math.sin(Math.PI * nt); }
    this.sunEl = el;
    const er = el * Math.PI / 180;
    let hx = Math.cos(phi), hz = Math.sin(phi) * 0.9 + 0.32; const hl = Math.hypot(hx, hz); hx /= hl; hz /= hl;
    U.uSunDir.value.set(hx * Math.cos(er), Math.sin(er), hz * Math.cos(er)).normalize();
    this.apply();
  }

  setWeather(rain) { this.rain = rain; this.apply(); }

  apply() {
    const el = this.sunEl, rain = this.rain;
    const P = samplePalette(el);
    const day = smoothstep(-8, 6, el);
    const grey = [0.30 * day + 0.012, 0.33 * day + 0.014, 0.37 * day + 0.02];
    const mixc = (c, g, t) => [lerp(c[0], g[0], t), lerp(c[1], g[1], t), lerp(c[2], g[2], t)];
    const zen = mixc(P.zen, grey, rain * 0.85), hor = mixc(P.hor, [grey[0] * 1.5, grey[1] * 1.5, grey[2] * 1.5], rain * 0.85);
    const glow = P.glow.map((v) => v * (1 - rain * 0.9));
    U.uZenith.value.setRGB(...zen); U.uHorizon.value.setRGB(...hor); U.uGlow.value.setRGB(...glow);
    U.uNight.value = smoothstep(4.5, -5, el);
    U.uRain.value = rain;
    U.uCloud.value = lerp(0.40, 1.05, rain);
    U.uWet.value = lerp(0.35, 1, rain);

    const moonK = smoothstep(-5, -10, el);
    if (el > -5) {
      U.uLightDir.value.copy(U.uSunDir.value);
      if (U.uLightDir.value.y < 0.035) { U.uLightDir.value.y = 0.035; U.uLightDir.value.normalize(); }
      U.uLightCol.value.setRGB(P.sun[0], P.sun[1], P.sun[2]).multiplyScalar(1 - rain * 0.9);
    } else {
      U.uLightDir.value.copy(U.uMoonDir.value);
      U.uLightCol.value.setRGB(0.10, 0.14, 0.24).multiplyScalar(moonK * (1 - rain * 0.7));
    }
    { const r = zen[0] * 0.6 + hor[0] * 0.4, g = zen[1] * 0.6 + hor[1] * 0.4, b = zen[2] * 0.6 + hor[2] * 0.4, l = (r + g + b) / 3;       // sky ambient, pulled a third of the way to grey so shade is not navy
      U.uAmb.value.setRGB(lerp(r, l, 0.38) * 1.12, lerp(g, l, 0.38) * 1.12, lerp(b, l, 0.38) * 1.12); }
    U.uFogCol.value.setRGB(hor[0] * 0.72 + zen[0] * 0.25, hor[1] * 0.72 + zen[1] * 0.25, hor[2] * 0.72 + zen[2] * 0.25);
    U.uFogSun.value.setRGB(hor[0] + glow[0] * 0.55, hor[1] + glow[1] * 0.55, hor[2] + glow[2] * 0.55);
    U.uFogP.value.x = lerp(0.00012, 0.0010, rain) * lerp(1, 1.25, U.uNight.value);
    U.uFogP.value.w = lerp(7, 3, rain);

    this.sun.color.copy(U.uLightCol.value); this.sun.intensity = 1;
    this.exposure = P.exp * lerp(1, 1.25, rain);
    const key = [el.toFixed(1), rain.toFixed(2)].join('|');
    if (key !== this._envKey) { this._envKey = key; this.envDirty = true; }
  }

  /** Rebuild the image-based lighting from the current sky (cheap; called only when the sky changed). */
  updateEnv() {
    if (!this.envDirty) return;
    this.envDirty = false;
    U.uSunDisc.value = 0;
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 200);
    U.uSunDisc.value = 1;
    this.scene.environment = rt.texture;
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
  }

  update(camera, focus) {
    this.sky.position.copy(camera.position);
    // shadow frustum follows the focus point, snapped to texels to avoid shimmer
    const d = U.uLightDir.value;
    _m.lookAt(_z.set(0, 0, 0), _t.copy(d).negate(), _up);
    _inv.copy(_m).invert();
    const place = (L, R) => {
      const cam = L.shadow.camera;
      if (cam.right !== R) { cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R; cam.updateProjectionMatrix(); }
      const texel = (2 * R) / L.shadow.mapSize.x;
      _p.copy(focus).applyMatrix4(_inv);
      _p.x = Math.round(_p.x / texel) * texel; _p.y = Math.round(_p.y / texel) * texel;
      _p.applyMatrix4(_m);
      L.target.position.copy(_p);
      L.position.copy(_p).addScaledVector(d, 1300);
      L.target.updateMatrixWorld();
    };
    // With two cascades the wide map only needs refreshing every third frame (or when the sun moves):
    // nothing in it is close enough for two frames of lag to show, and it halves the shadow workload.
    const far = this.sun.shadow, two = this.sunNear.castShadow;
    this._sf = (this._sf || 0) + 1;
    const moved = !this._ld || this._ld.distanceToSquared(d) > 1e-10;
    if (!two || moved || !far.map || this._sf % 3 === 0) {
      place(this.sun, this.shadowRange); far.autoUpdate = !two; far.needsUpdate = true;
      (this._ld || (this._ld = new THREE.Vector3())).copy(d);
    }
    if (two) place(this.sunNear, this.nearRange);
    if (this.sunHero.castShadow) {
      const L = this.sunHero, texel = (2 * HERO_R) / L.shadow.mapSize.x;
      _p.copy(focus); _p.y += 0.7; _p.applyMatrix4(_inv);
      _p.x = Math.round(_p.x / texel) * texel; _p.y = Math.round(_p.y / texel) * texel;
      _p.applyMatrix4(_m);
      L.target.position.copy(_p); L.position.copy(_p).addScaledVector(d, 40); L.target.updateMatrixWorld();
    }
  }
}
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), _z = new THREE.Vector3(), _t = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** Flat roofs of the kit buildings: a baked roof is one even colour, but from a helicopter or a tower a roof is torch-on
 *  membrane laid in metre rolls, ponding stains where it sags, walkway pads to the plant, drains and tar-patched seams.
 *  `hy` is the fragment's height above the building's base (pavement and planters at street level are left alone). */
export const roofDetail = (hy) => /* glsl */ `
  {
    vec3 rN = normalize(vWNrm);
    float roofK = smoothstep(0.92, 0.98, rN.y) * smoothstep(3.5, 5.0, ${hy});
    if (roofK > 0.0) {
      vec2 rp = vWPos.xz;
      float rd = length(vWPos - cameraPosition), rfw = length(fwidth(rp)) + 1e-4;
      // rolls run one way per roof: pick the axis from a coarse cell so neighbouring buildings differ
      float ax = step(0.5, hash21(floor(rp / 37.0) + 3.0));
      float ru = mix(rp.x, rp.y, ax), rv = mix(rp.y, rp.x, ax);
      float rollId = floor(ru / 0.96);
      float lap = abs(fract(ru / 0.96) - 0.5) * 0.96;
      // (each lap is a line: what matters is the pixel footprint across it, not the roof's worst-case footprint)
      float fu = fwidth(ru) + 1e-4, fv = fwidth(rv) + 1e-4;
      float seam = (1.0 - smoothstep(0.05, 0.05 + fu, lap)) * (1.0 - smoothstep(0.15, 0.4, fu));   // a 10 cm bitumen lap
      // end laps every few metres, staggered roll to roll
      float endL = abs(fract(rv / 9.5 + hash11(rollId) ) - 0.5) * 9.5;
      seam = max(seam, (1.0 - smoothstep(0.05, 0.05 + fv, endL)) * (1.0 - smoothstep(0.15, 0.4, fv)));
      float rollT = mix(1.0, 0.93 + 0.14 * hash11(rollId * 1.7 + 4.0), 1.0 - smoothstep(0.2, 0.6, rfw));
      // ponding: water stands in the low spots and leaves rings of silt as it dries
      float pn = vnoise(rp * 0.11 + 7.0) * 0.7 + vnoise(rp * 0.37 + 2.0) * 0.3;
      float pond = smoothstep(0.58, 0.70, pn), ring = smoothstep(0.03, 0.0, abs(pn - 0.60)) * (1.0 - smoothstep(0.08, 0.3, rfw));
      // weathering streaks and grime, and tar patches over old repairs
      float grime = vnoise(rp * 0.05 + 11.0);
      // tar patches over old repairs: squared-off strips laid along a roll (round blobs of it read as spilt ink)
      vec2 tq = vec2(ru / 0.96, rv / 2.6), tcl = floor(tq), tfr = fract(tq);
      vec2 tin = vec2(0.08 + 0.25 * hash21(tcl + 33.0), 0.06 + 0.3 * hash21(tcl + 35.0));
      float tbox = step(tin.x, tfr.x) * step(tfr.x, 1.0 - tin.x * 0.6) * step(tin.y, tfr.y) * step(tfr.y, 1.0 - tin.y);
      float tar = step(0.955, hash21(tcl + 31.0)) * tbox * (1.0 - smoothstep(0.1, 0.4, rfw));
      // pale walkway pads (60 cm squares) in a line to the plant
      vec2 pc = rp / 0.62; float padLine = abs(fract(rv / 23.0 + 0.3) - 0.5) * 23.0;
      vec2 pf = abs(fract(pc) - 0.5);
      float pad = step(padLine, 0.31) * step(max(pf.x, pf.y), 0.45) * (1.0 - smoothstep(0.12, 0.35, rfw));
      // roof drains: a dark cast-iron dome every ~15 m
      vec2 dc = floor(rp / 15.0), dq = rp - (dc + 0.3 + 0.4 * vec2(hash21(dc + 1.0), hash21(dc + 2.0))) * 15.0;
      float drain = (1.0 - smoothstep(0.16, 0.16 + rfw, length(dq))) * (1.0 - smoothstep(0.12, 0.35, rfw));
      vec3 rc = diffuseColor.rgb * rollT;
      rc *= 1.0 - 0.24 * seam;
      rc *= mix(1.0, 0.78, pond) * (1.0 - 0.12 * ring);
      rc *= 0.86 + 0.28 * grime;
      rc = mix(rc, vec3(0.06, 0.058, 0.055), tar * 0.8);
      rc = mix(rc, vec3(0.34, 0.33, 0.31), pad * 0.9);
      rc = mix(rc, vec3(0.03), drain);
      diffuseColor.rgb = mix(diffuseColor.rgb, rc, roofK);
      roughnessFactor = mix(roughnessFactor, mix(0.9, 0.55, max(tar, pond * 0.5)), roofK);
    }
  }`;
