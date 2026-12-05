// HDR post chain: MSAA scene -> bloom -> light shafts, lens, filmic tone map, grade, grain.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { U as GU } from './atmosphere.js';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, uExposure: { value: 1 }, uTime: { value: 0 },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.5) }, uShafts: { value: 0 }, uShaftCol: { value: new THREE.Color(1, 0.8, 0.6) },
    uAspect: { value: 1.6 }, uRain: { value: 0 }, uSpeed: { value: 0 }, uFade: { value: 1 }, uGrain: { value: 1 },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) }, uSharp: { value: 0.6 },
    tDepth: { value: null }, tRainRef: { value: null }, uRainRef: { value: 0 }, uMB: { value: 0 }, uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse; uniform float uExposure, uTime, uShafts, uAspect, uRain, uSpeed, uFade, uGrain;
    uniform vec2 uSunScreen, uTexel; uniform vec3 uShaftCol; uniform float uSharp;
    uniform sampler2D tDepth, tRainRef; uniform float uMB, uRainRef; uniform mat4 uInvVP, uPrevVP;
    vec3 tm(vec3 c){ return c / (1.0 + max(max(c.r, c.g), c.b)); }
    varying vec2 vUv;
    float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c){
      const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      c = inM * c; c = RRTAndODTFit(c); c = outM * c; return clamp(c, 0.0, 1.0);
    }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      // out-of-focus drops just in front of the lens: the scene seen through each one
      float rainCov = 0.0;
      if (uRainRef > 0.5) { vec3 rr = texture2D(tRainRef, uv).xyz; uv = clamp(uv + rr.xy * uTexel, 0.001, 0.999); rainCov = min(rr.z, 1.0); }
      // rain beads on the lens
      if (uRain > 0.01) {
        vec2 g = uv * vec2(uAspect, 1.0) * 9.0; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
        float hh = h21(id); vec2 o = (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.6;
        float life = fract(uTime * 0.12 + hh);
        float drop = smoothstep(0.16 * hh + 0.03, 0.0, length(f - o)) * step(0.55, hh) * (1.0 - life);
        uv += (f - o) * drop * 0.35 * uRain;
      }
      // a trace of radial chromatic aberration, only toward the corners
      float ca = 0.0012 + uSpeed * 0.0035;
      vec3 cc = texture2D(tDiffuse, uv).rgb;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * r2 * ca).r;
      col.g = cc.g;
      col.b = texture2D(tDiffuse, uv - c * r2 * ca).b;
      // camera motion blur: where was this point on screen last frame? smear along the way it travelled
      if (uMB > 0.001) {
        vec4 wp = uInvVP * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0); wp /= wp.w;
        vec4 pp = uPrevVP * wp; vec2 puv = pp.xy / pp.w * 0.5 + 0.5;
        vec2 vel = (uv - puv) * uMB;
        float vl = length(vel * vec2(uAspect, 1.0));
        vel *= min(1.0, 0.04 / max(vl, 1e-5));
        if (pp.w > 0.0 && vl > 0.0015) {
          float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 acc = vec3(0.0);
          for (int i = 0; i < 16; i++) acc += texture2D(tDiffuse, clamp(uv - vel * ((float(i) + j) / 16.0 - 0.5), 0.001, 0.999)).rgb;
          col = acc / 16.0; cc = col;
        }
      }
      // contrast-adaptive sharpening, done in a tone-mapped space so highlights do not ring
      if (uSharp > 0.001) {
        vec3 m = tm(cc);
        vec3 a = tm(texture2D(tDiffuse, uv + vec2(0.0, -uTexel.y)).rgb), b = tm(texture2D(tDiffuse, uv + vec2(-uTexel.x, 0.0)).rgb);
        vec3 d = tm(texture2D(tDiffuse, uv + vec2(uTexel.x, 0.0)).rgb), e = tm(texture2D(tDiffuse, uv + vec2(0.0, uTexel.y)).rgb);
        vec3 mn = min(m, min(min(a, b), min(d, e))), mx = max(m, max(max(a, b), max(d, e)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
        vec3 wgt = amp * (-1.0 / mix(8.0, 5.0, uSharp));
        vec3 sh = clamp((m + (a + b + d + e) * wgt) / (1.0 + 4.0 * wgt), 0.0, 0.998);
        col = max(col + sh / (1.0 - max(max(sh.r, sh.g), sh.b)) - cc, 0.0);
      }
      // crepuscular light shafts: march toward the sun, gather unoccluded sky
      if (uShafts > 0.001) {
        const int N = 36;
        vec2 d = (uSunScreen - uv);
        float dl = length(d * vec2(uAspect, 1.0));
        vec2 stp = d / float(N) * min(1.0, 0.75 / max(dl, 1e-3));
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));     // interleaved gradient noise: far less visible than white noise
        vec2 p = uv + stp * j; vec3 acc = vec3(0.0); float w = 1.0, ws = 0.0;
        for (int i = 0; i < N; i++) {
          vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb;
          float l = max(max(s.r, s.g), s.b);
          acc += s * smoothstep(1.6, 5.0, l) * w; ws += w; w *= 0.965; p += stp;
        }
        col += min(acc / ws * uShaftCol * uShafts, vec3(0.9)) * smoothstep(1.0, 0.1, dl);
      }
      col *= 1.0 + rainCov * 0.10;
      col *= uExposure;
      col = aces(col * 1.05);
      // grade: gentle S-curve, teal shadows / warm highlights, a touch more colour
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.10);
      col = col * col * (3.0 - 2.0 * col) * 0.35 + col * 0.65;
      // a tint, not an offset: added in linear light, a fixed teal shift wiped the red out of every dark pixel and turned shade navy
      col *= mix(vec3(0.93, 1.0, 1.07), vec3(1.0), smoothstep(0.0, 0.45, l));
      col *= mix(vec3(1.0), vec3(1.04, 1.01, 0.965), smoothstep(0.45, 1.0, l));
      // vignette
      col *= mix(1.0, 0.80, smoothstep(0.14, 0.66, r2 * (0.9 + 0.3 / uAspect)));
      // sRGB encode
      col = clamp(col, 0.0, 1.0);
      col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
      // film grain (applied in display space, stronger in the shadows)
      float gr = h21(gl_FragCoord.xy + fract(uTime * 7.31) * 100.0) - 0.5;
      col += gr * 0.012 * uGrain * (1.0 - l * 0.6);
      gl_FragColor = vec4(col * uFade, 1.0);
    }`,
};

// Ambient occlusion from the depth buffer, at half resolution: the soft darkening where things meet (under cars,
// at the foot of walls, between houses, inside foliage). A 4x4 rotation pattern here is averaged out by the 4x4
// box filter in the composite, so the result is smooth without a separate blur pass.
const AOShader = {
  uniforms: { tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDepth; uniform mat4 uProj, uProjInv; uniform vec2 uTexel;
    varying vec2 vUv;
    vec3 viewPos(vec2 uv){ vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
    void main(){
      float d = texture2D(tDepth, vUv).x;
      if (d >= 0.99995) { gl_FragColor = vec4(1.0); return; }
      vec3 P = viewPos(vUv);
      if (-P.z > 420.0) { gl_FragColor = vec4(1.0); return; }
      // geometric normal from the nearer of each pair of neighbours (keeps edges clean)
      vec3 xa = viewPos(vUv + vec2(uTexel.x, 0.0)) - P, xb = P - viewPos(vUv - vec2(uTexel.x, 0.0));
      vec3 ya = viewPos(vUv + vec2(0.0, uTexel.y)) - P, yb = P - viewPos(vUv - vec2(0.0, uTexel.y));
      vec3 N = normalize(cross(abs(xa.z) < abs(xb.z) ? xa : xb, abs(ya.z) < abs(yb.z) ? ya : yb));
      if (dot(N, P) > 0.0) N = -N;
      vec3 T = normalize(cross(N, abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), B = cross(N, T);
      float R = clamp(-P.z * 0.07, 0.4, 2.2);
      vec2 ip = mod(floor(gl_FragCoord.xy), 4.0);
      float ang = (ip.x + ip.y * 4.0) / 16.0 * 6.2831853, occ = 0.0;
      const int NS = 10;
      for (int i = 0; i < NS; i++) {
        float fi = float(i), a = ang + fi * 2.399963, r = sqrt((fi + 0.5) / float(NS));
        vec3 h = (T * cos(a) + B * sin(a)) * r + N * (sqrt(1.0 - r * r) * 0.85 + 0.15);
        vec3 S = P + h * R * mix(0.25, 1.0, (fi + 1.0) / float(NS));
        vec4 c = uProj * vec4(S, 1.0); vec2 s = c.xy / c.w * 0.5 + 0.5;
        float sz = viewPos(s).z;
        occ += step(S.z + 0.04 + R * 0.02, sz) * smoothstep(0.0, 1.0, R / max(abs(P.z - sz), 1e-3));
      }
      float ao = 1.0 - occ / float(NS);
      ao = mix(1.0, ao * ao, smoothstep(420.0, 220.0, -P.z));
      gl_FragColor = vec4(vec3(ao), 1.0);
    }`,
};
// the 4x4 rotation pattern is removed at half resolution by a sliding 4x4 box (four bilinear taps on texel corners):
// every texel gets its own window, so the result upsamples smoothly. Snapping a box to the 2-pixel grid at full
// resolution instead left a fine checker wherever the occlusion changes quickly (under a chin, between legs)
const AOBlurShader = {
  uniforms: { tAO: { value: null }, uTexel: { value: new THREE.Vector2() } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tAO; uniform vec2 uTexel; varying vec2 vUv;
    void main(){
      gl_FragColor = vec4(vec3(0.25 * (texture2D(tAO, vUv + uTexel * vec2(-1.5, -1.5)).r + texture2D(tAO, vUv + uTexel * vec2(0.5, -1.5)).r
                                     + texture2D(tAO, vUv + uTexel * vec2(-1.5, 0.5)).r + texture2D(tAO, vUv + uTexel * vec2(0.5, 0.5)).r)), 1.0);
    }`,
};
class AOPass extends Pass {
  constructor(w, h) {
    super(); this.needsSwap = false;
    const o = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rt = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), o);
    this.rtBlur = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), o);
    this.material = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(AOShader.uniforms), vertexShader: AOShader.vertexShader, fragmentShader: AOShader.fragmentShader, depthTest: false, depthWrite: false });
    this.blur = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(AOBlurShader.uniforms), vertexShader: AOBlurShader.vertexShader, fragmentShader: AOBlurShader.fragmentShader, depthTest: false, depthWrite: false });
    this.blur.uniforms.tAO.value = this.rt.texture;
    this.quad = new FullScreenQuad(this.material); this.blurQuad = new FullScreenQuad(this.blur);
  }
  get texture() { return this.rtBlur.texture; }
  setSize(w, h) {
    for (const rt of [this.rt, this.rtBlur]) rt.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.material.uniforms.uTexel.value.set(2 / w, 2 / h); this.blur.uniforms.uTexel.value.set(1 / Math.max(1, w >> 1), 1 / Math.max(1, h >> 1));
  }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDepth.value = readBuffer.depthTexture;
    renderer.setRenderTarget(this.rt); this.quad.render(renderer);
    renderer.setRenderTarget(this.rtBlur); this.blurQuad.render(renderer);
  }
}

// Screen-space reflections for the surfaces that ask for them. A material asks by writing (1 - reflectivity) into
// the alpha of the HDR target: wet asphalt, puddles and the bay do; everything else leaves alpha at 1.
const SSRShader = {
  uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, tAO: { value: null }, uAOTexel: { value: new THREE.Vector2() }, uAO: { value: 0.8 }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uTime: { value: 0 }, uAmount: { value: 1 }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uViewInv: { value: new THREE.Matrix4() }, uRain: { value: 0 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse, tDepth, tAO; uniform mat4 uProj, uProjInv, uViewInv; uniform float uTime, uAmount, uAO, uRain; uniform vec2 uAOTexel; uniform vec3 uUp;
    varying vec2 vUv;
    vec3 viewPos(vec2 uv){ vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
    float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    // raindrops landing in a puddle: each 0.6 m cell gets a drop at its own moment, and a ring spreads and dies
    // (returns the ring's slope, in world xz)
    vec2 ripples(vec2 x, float t){
      vec2 g = vec2(0.0), c0 = floor(x / 0.6);
      for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
        vec2 c = c0 + vec2(float(i), float(j)); float h = h21(c);
        vec2 ctr = (c + 0.2 + 0.6 * vec2(h, h21(c + 7.31))) * 0.6;
        float ph = fract(t * 1.1 + h * 5.0), r = ph * 0.45;
        vec2 d = x - ctr; float L = length(d), q = L - r;
        g += d / max(L, 1e-3) * sin(q * 48.0) * exp(-q * q * 220.0) * (1.0 - ph) * (1.0 - ph);
      }
      return g;
    }
    void main(){
      vec4 src = texture2D(tDiffuse, vUv);
      float mask = clamp(1.0 - src.a, 0.0, 1.0) * uAmount;
      vec3 col = src.rgb;
      if (uAO > 0.0) {
        // the half-resolution occlusion, already freed of its pattern (each texel's window is centred half a texel
        // up and right of it, hence the offset), lighter on anything that glows
        float ao = texture2D(tAO, vUv + uAOTexel * 0.5).r;
        float lum = max(max(col.r, col.g), col.b);
        col *= mix(1.0, ao, uAO * (1.0 - smoothstep(1.2, 4.0, lum)));
      }
      if (mask > 0.04) {
        vec3 P = viewPos(vUv);
        // out on the bay at a grazing angle the depth buffer has only a few levels left per hundred metres: the rebuilt
        // water surface comes back in terraces, and every reflection drawn from it in horizontal slabs. The sea is the
        // plane y = 0, so where this is the sea, put the point exactly on it along the view ray
        float seaFw;
        {
          vec3 camW = uViewInv[3].xyz, dW = mat3(uViewInv) * normalize(P), Wd = (uViewInv * vec4(P, 1.0)).xyz;
          float tp = -camW.y / min(dW.y, -1e-4), lp = length(P);
          seaFw = length(fwidth((camW + dW * tp).xz));          // metres of sea per pixel
          float onSea = step(dW.y, -1e-4) * step(Wd.x, -36.0) * (1.0 - step(2.0, abs(Wd.y))) * step(abs(tp - lp), 0.06 * lp + 2.0);
          P = mix(P, normalize(P) * tp, onSea);
        }
        vec3 N = normalize(cross(dFdx(P), dFdy(P))); if (dot(N, P) > 0.0) N = -N;     // face the camera (N.z alone flips a road seen edge-on)
        // far off, depth is too coarse to rebuild a clean normal; level surfaces (water, streets) are level, so say so
        // and past a few hundred metres the rebuilt normal is mostly depth noise, which scatters a calm bay into dots
        float nu = dot(N, uUp);
        N = normalize(mix(N, uUp, max(smoothstep(0.85, 0.97, nu), smoothstep(180.0, 700.0, -P.z) * smoothstep(0.3, 0.6, nu))));
        vec3 V = normalize(P);
        // rougher (less reflective) surfaces scatter the ray a little
        // stable interleaved-gradient jitter: with no temporal accumulation a per-frame hash only sparkles
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 R = reflect(V, N);                                 // no per-pixel scatter: with no temporal filter it only stipples the rims
        // in the rain, rings and the rain-beaten surface tilt the reflecting normal before the ray is marched, so a
        // reflection's own outline (where rays start or stop hitting a lamp, a sign, a car) wavers instead of being ruled
        vec2 rg = vec2(0.0);
        if (uRain > 0.02 && mask > 0.15) {
          vec3 Wp = (uViewInv * vec4(P, 1.0)).xyz;
          // (the rain-beaten chop is several crossing trains at unrelated angles: one pair of sines alone scalloped every
          // reflected window edge into a regular row of identical waves)
          vec2 chopRG = vec2(sin(Wp.x * 23.0 + Wp.z * 7.0 + uTime * 6.0) + 0.7 * sin(Wp.x * 13.7 - Wp.z * 17.3 + uTime * 4.3 + 1.7) + 0.5 * sin(Wp.x * 31.1 + Wp.z * 29.9 - uTime * 7.1),
                            sin(Wp.z * 19.0 - Wp.x * 5.0 + uTime * 5.0) + 0.7 * sin(Wp.z * 11.3 + Wp.x * 21.7 - uTime * 3.9 + 0.6) + 0.5 * sin(Wp.z * 37.1 - Wp.x * 27.3 + uTime * 6.3)) / 2.2;
          rg = (ripples(Wp.xz, uTime) + chopRG * 0.08) * uRain * smoothstep(0.15, 0.5, mask);      // (strong regular chop zigzagged every reflected edge)
          vec3 wx = vec3(uViewInv[0][0], uViewInv[1][0], uViewInv[2][0]), wz = vec3(uViewInv[0][2], uViewInv[1][2], uViewInv[2][2]);
          R = reflect(V, normalize(N + (wx * rg.x + wz * rg.y) * 0.035));
        }
        if (R.z < 0.35) {                                      // rays coming back at the camera have nothing on screen to hit
          float stepLen = max(0.25, -P.z * 0.035), thick = max(1.0, -P.z * 0.012);
          // no per-pixel start jitter: the bisection below already hides the steps, and jitter stipples every rim
          vec3 p = P + R * stepLen * 0.875, prev = P; vec2 hit = vec2(-1.0); float travelled = 0.0, conf = 1.0;
          for (int i = 0; i < 30; i++) {
            vec4 c = uProj * vec4(p, 1.0);
            if (c.w <= 0.0) break;
            vec2 s = c.xy / c.w * 0.5 + 0.5;
            if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
            float sz = viewPos(s).z;
            if (p.z < sz) {
              // a hit on the sky dome is no hit: the surface's own shader already reflects the sky, and marching out
              // that far only lands in coarse steps that draw the clouds as comb-like streaks
              if (sz - p.z < thick + stepLen * 1.5 && sz > -9000.0) {
                // a hit at the far edge of the thickness is a guess: fade it, so a reflection's rim dissolves instead of stippling
                conf = 1.0 - smoothstep(thick * 0.5, thick + stepLen * 1.5, sz - p.z);
                // refine between the last point in front and this one behind, so the image does not band or sparkle
                vec3 a = prev, b = p;
                for (int k = 0; k < 5; k++) { vec3 m = (a + b) * 0.5; vec4 cm = uProj * vec4(m, 1.0); vec2 sm = cm.xy / cm.w * 0.5 + 0.5; if (m.z < viewPos(sm).z) b = m; else a = m; }
                vec4 cb = uProj * vec4(b, 1.0); hit = cb.xy / cb.w * 0.5 + 0.5;
                // a flat bay cannot see itself: a ray that grazes back into the same plane further off has hit nothing
                vec3 Ph = viewPos(hit);
                if (abs(dot(Ph - P, N)) < 0.008 * length(Ph - P) + 0.3) hit = vec2(-1.0);
                break;
              }
              // behind something far nearer than the ray (a lamp arm, a rail, a mast): the ray passes behind it, keep going
            }
            prev = p; travelled += stepLen; p += R * stepLen; stepLen *= 1.13;
          }
          if (hit.x >= 0.0) {
            hit += rg * (0.02 / max(-P.z, 1.0));   // and the image inside it ripples too
            // open water is never a flat mirror: the swell sways a reflected tower from side to side, row by row, and lifts and
            // drops it, so the image breaks into wavering bands (which also hides the march's own stair-steps) and a
            // fine structure like the wheel's spokes shimmers apart instead of standing in the bay as a crisp wireframe
            {
              vec3 Ww = (uViewInv * vec4(P, 1.0)).xyz;
              float wk = smoothstep(0.97, 0.995, nu) * step(Ww.x, -36.0) * (1.0 - smoothstep(1.5, 3.0, abs(Ww.y)));
              if (wk > 0.0) {
                // each swell train only where it spans a few pixels: finer than that it aliases, and every row of the bay
                // then jumps on its own and the reflected towers come apart into stacked horizontal slabs
                #define AAW(k) (1.0 - smoothstep(0.12, 0.35, (k) * seaFw / 6.2832))
                float sw = sin(Ww.z * 0.31 + Ww.x * 0.11 + uTime * 1.1) * 0.55 * AAW(0.33) + sin(Ww.z * 0.83 - Ww.x * 0.29 + uTime * 1.9) * 0.30 * AAW(0.88) + sin(Ww.z * 2.1 + Ww.x * 0.9 - uTime * 2.7) * 0.15 * AAW(2.28);
                float lw = sin(Ww.x * 0.47 + Ww.z * 0.13 - uTime * 1.4) * 0.6 * AAW(0.49) + sin(Ww.x * 1.3 - Ww.z * 0.4 + uTime * 2.2) * 0.4 * AAW(1.36);
                float near = 30.0 / max(-P.z, 30.0);
                hit += vec2(sw * 0.007 * (0.4 + 0.6 * near), lw * 0.012 * (0.5 + 0.5 * near)) * wk;
              }
            }
            // a rain-beaten puddle blurs what it mirrors: the countless small rings scatter the image rather than bend it
            float rr = (0.0025 + 0.012 * (1.0 - mask)) * 0.8 * (1.0 + 1.8 * uRain * smoothstep(0.15, 0.5, mask));
            vec3 rc = (texture2D(tDiffuse, hit).rgb * 2.0 + texture2D(tDiffuse, hit + vec2(rr, 0.0)).rgb + texture2D(tDiffuse, hit - vec2(rr, 0.0)).rgb
                     + texture2D(tDiffuse, hit + vec2(0.0, rr * 1.6)).rgb + texture2D(tDiffuse, hit - vec2(0.0, rr * 0.6)).rgb) / 6.0;
            // wet asphalt is not a mirror: its micro-relief stretches every reflection into a vertical streak, longer the
            // further the reflected thing stands from the road (calm water and glass keep their sharp image)
            float streak = smoothstep(0.85, 0.98, nu) * (0.6 + 0.4 * smoothstep(0.0, 0.25, abs(hit.y - vUv.y))) * (0.016 + 0.040 * (1.0 - mask * 0.6));
            if (streak > 0.0005) {
              vec3 sacc = rc * 2.0; float sw = 2.0;
              // eight taps each way with a soft fall-off: a lamp head becomes a tapering column of light, not a block
              for (int k = 1; k <= 8; k++) { float o = streak * float(k) / 8.0 * 1.7; float wk = exp(-float(k * k) / 22.0);
                sacc += (texture2D(tDiffuse, clamp(hit + vec2(0.0, o), 0.001, 0.999)).rgb + texture2D(tDiffuse, clamp(hit - vec2(0.0, o * 0.55), 0.001, 0.999)).rgb) * wk; sw += 2.0 * wk; }
              rc = sacc / sw;
            }
            float F = 0.06 + 0.94 * pow(1.0 - max(dot(-V, N), 0.0), 5.0);
            vec2 e = smoothstep(vec2(0.0), vec2(0.08), hit) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - hit);
            float w = mask * (0.30 + 0.70 * F) * e.x * e.y * smoothstep(0.35, 0.1, R.z) * conf;
            // on rough wet asphalt a lamp head is drawn by the ground's own analytic streaks; here it would only be a
            // hard-edged block where the rays happen to hit the lamp, so very bright hits are held down there
            float cap = mix(0.8, 3.5, smoothstep(0.5, 0.9, mask));
            // the bay already mirrors the sky in its own shader: where a tower stands in the way, its image replaces that
            // sky rather than adding to it (added, the skyline came back as pale milky ghosts on the water)
            vec3 Wq = (uViewInv * vec4(P, 1.0)).xyz;
            float wat = smoothstep(0.97, 0.995, nu) * step(Wq.x, -36.0) * (1.0 - smoothstep(1.5, 3.0, abs(Wq.y)));
            col = mix(col + min(rc, vec3(cap)) * w, mix(col, min(rc, vec3(cap)), clamp(w * 1.1, 0.0, 1.0)), wat);
          }
        }
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
};
class SSRPass extends ShaderPass {
  render(renderer, writeBuffer, readBuffer, dt, mask) { this.uniforms.tDepth.value = readBuffer.depthTexture; super.render(renderer, writeBuffer, readBuffer, dt, mask); }
}

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const samples = renderer.capabilities.maxSamples >= 4 ? 4 : 0;
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(1);
    const self = this;
    // remember where the scene's depth landed: the final pass needs it for motion blur
    class DepthRenderPass extends RenderPass { render(r, w, readBuffer, dt, m) { super.render(r, w, readBuffer, dt, m); self.sceneDepth = readBuffer.depthTexture; } }
    this.composer.addPass(new DepthRenderPass(scene, camera));
    this.prevVP = new THREE.Matrix4(); this.curVP = new THREE.Matrix4(); this.hasPrev = false; this.prevPos = new THREE.Vector3(); this._m = new THREE.Matrix4();
    // scene depth, for reflections
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) { t.depthTexture = new THREE.DepthTexture(size.x, size.y); t.depthTexture.type = THREE.UnsignedIntType; }
    // near rain drops, drawn as screen-space refraction offsets against the scene's depth
    this.rainRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
    this.rainScene = new THREE.Scene(); this.rainMesh = null;
    class RainRefPass extends Pass {
      constructor() { super(); this.needsSwap = false; this.enabled = false; }
      render(r) {
        const m = self.rainMesh, u = self.u;
        u.uRainRef.value = 0;
        if (!m || !self.sceneDepth) return;
        m.material.uniforms.tDepth.value = self.sceneDepth;
        const ac = r.autoClear, cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
        r.setRenderTarget(self.rainRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
        r.autoClear = false; r.render(self.rainScene, camera); r.autoClear = ac;
        r.setClearColor(cc, ca);
        u.tRainRef.value = self.rainRT.texture; u.uRainRef.value = 1;
      }
    }
    this.rainPass = new RainRefPass(); this.composer.addPass(this.rainPass);
    this.ao = new AOPass(size.x, size.y); this.composer.addPass(this.ao);
    this.ssr = new SSRPass(SSRShader); this.camera = camera;
    this.ssr.uniforms.tAO.value = this.ao.texture;
    this.composer.addPass(this.ssr);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.2, 0.55, 1.25);
    // a single NaN or infinite pixel from the scene would be smeared by the blur chain into a black slab covering
    // much of the frame: the bloom's input is made finite first
    const hp = this.bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', `vec4 texel = texture2D( tDiffuse, vUv );
      if (any(isnan(texel)) || any(isinf(texel)) || !(texel.r == texel.r && texel.g == texel.g && texel.b == texel.b)) texel = vec4(0.0);
      texel.rgb = clamp(texel.rgb, 0.0, 64.0);`);
    hp.needsUpdate = true;
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.final);
    this.u = this.final.uniforms; this.aoStrength = 0.85;
    this.setSize(size.x, size.y);
  }
  setRainRefract(mesh) { this.rainMesh = mesh; this.rainScene.add(mesh); mesh.material.uniforms.uRes.value.set(this.rainRT.width, this.rainRT.height); }
  setSize(w, h) {
    this.composer.setSize(w, h);
    this.rainRT.setSize(w, h); if (this.rainMesh) this.rainMesh.material.uniforms.uRes.value.set(w, h);
    this.u.uAspect.value = w / h; this.u.uTexel.value.set(1 / w, 1 / h);
    this.ssr.uniforms.uAOTexel.value.set(1 / (w >> 1), 1 / (h >> 1));
  }
  /** 2: ambient occlusion and reflections; 1: occlusion only; 0: neither. */
  setScreenSpace(level) { this.ao.enabled = level > 0; this.ssr.enabled = level > 0; this.ssr.uniforms.uAmount.value = level > 1 ? 1 : 0; }
  setSamples(n) {
    n = Math.min(n, this.renderer.capabilities.maxSamples);
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) if (rt.samples !== n) { rt.samples = n; rt.dispose(); }
  }
  render(dt) {
    if (this.ssr.enabled) {
      const u = this.ssr.uniforms, a = this.ao.material.uniforms; u.uProj.value.copy(this.camera.projectionMatrix); u.uProjInv.value.copy(this.camera.projectionMatrixInverse); u.uTime.value = this.u.uTime.value; u.uUp.value.set(0, 1, 0).transformDirection(this.camera.matrixWorldInverse); u.uViewInv.value.copy(this.camera.matrixWorld); u.uRain.value = GU.uRain.value;
      a.uProj.value.copy(u.uProj.value); a.uProjInv.value.copy(u.uProjInv.value); u.uAO.value = this.ao.enabled ? this.aoStrength : 0;
    }
    const u = this.u;
    if (u.uMB.value > 0) {
      this.camera.updateMatrixWorld();     // the renderer would refresh the view matrix only inside render: do it now
      this.curVP.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      u.uInvVP.value.copy(this.curVP).invert();
      // blur only for where the camera has moved, not for how it has turned: a banking, panning camera would otherwise
      // smear the far skyline and the mountain, which hardly move against each other and should stay crisp
      if (this.hasPrev) { this._m.copy(this.camera.matrixWorld).setPosition(this.prevPos).invert(); u.uPrevVP.value.multiplyMatrices(this.camera.projectionMatrix, this._m); }
      else u.uPrevVP.value.copy(this.curVP);
      u.tDepth.value = this.sceneDepth || null;
    }
    if (!this.rainPass.enabled) u.uRainRef.value = 0;
    this.composer.render(dt);
    if (u.uMB.value > 0) { this.prevVP.copy(this.curVP); this.prevPos.setFromMatrixPosition(this.camera.matrixWorld); this.hasPrev = true; } else this.hasPrev = false;
  }
}
