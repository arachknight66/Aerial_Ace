import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { heightAt, swellAt, CORRIDOR_END } from '../sim/terrain.js';
import { shared, SKY_FN, SSR_FN } from './atmosphere.js';
import { WAKE_FN } from './wake.js';

// A sea synthesised by inverse Fourier transform (Tessendorf's method). Each wave
// vector k gets a random amplitude from the JONSWAP wind-sea spectrum and turns at
// its own rate w = sqrt(g k); a 256 x 256 FFT on the graphics card then sums all
// 65,536 of them at every point, for three patches covering different wavelengths.

const G = 9.81, WIND = 13, FETCH = 90e3, WIND_ANGLE = 0.9;
export const RES = 256;
// `low` and `high` bound the wavenumbers each patch carries, so none is counted twice.
export const TILES = [{ size: 1193, low: 0, high: 0.221 }, { size: 227, low: 0.221, high: 1.226 }, { size: 41, low: 1.226, high: 14 }];

const PEAK = 22 * ((G * G) / (WIND * FETCH)) ** (1 / 3);
export function jonswap(w) {
  const alpha = 0.076 * ((WIND * WIND) / (FETCH * G)) ** 0.22, sigma = w <= PEAK ? 0.07 : 0.09;
  const r = Math.exp(-((w - PEAK) ** 2) / (2 * sigma * sigma * PEAK * PEAK));
  return alpha * G * G / w ** 5 * Math.exp(-1.25 * (PEAK / w) ** 4) * 3.3 ** r;
}

/** Initial amplitudes h0(k), and h0*(-k) beside them so the summed surface is real. */
export function amplitudes({ size, low, high }, seed) {
  let s = seed;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const dk = 2 * Math.PI / size, h0 = new Float32Array(RES * RES * 2), out = new Float32Array(RES * RES * 4);
  const signed = (i) => (i < RES / 2 ? i : i - RES);
  for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
    const r = Math.sqrt(-2 * Math.log(rnd())), a = rnd() * 2 * Math.PI, kx = signed(i) * dk, kz = signed(j) * dk, k = Math.hypot(kx, kz);
    if (k <= low || k > high || i === RES / 2 || j === RES / 2) continue;
    const w = Math.sqrt(G * k), along = Math.cos(Math.atan2(kz, kx) - WIND_ANGLE);
    // cos^2 spreading downwind, with a trace of waves running the other way.
    const spread = (along > 0 ? 0.94 : 0.06) * 2 / Math.PI * along * along;
    const density = jonswap(w) * (G / (2 * w)) / k * spread, amp = Math.sqrt(density / 4) * dk;
    h0[(j * RES + i) * 2] = r * Math.cos(a) * amp; h0[(j * RES + i) * 2 + 1] = r * Math.sin(a) * amp;
  }
  for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
    const a = (j * RES + i), b = ((RES - j) % RES) * RES + (RES - i) % RES;
    out.set([h0[a * 2], h0[a * 2 + 1], h0[b * 2], -h0[b * 2 + 1]], a * 4);
  }
  return out;
}

const FULL = 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, body, targets = 2) => new FullScreenQuad(new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms, vertexShader: FULL,
  fragmentShader: `precision highp float; precision highp int; ${targets === 2 ? 'layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB;' : 'layout(location = 0) out vec4 oA;'}\n${body}`,
}));

/** The three patches share one 768 x 256 atlas, so one set of passes transforms them all. */
class Fourier {
  constructor(renderer) {
    this.renderer = renderer;
    const data = new Float32Array(RES * 3 * RES * 4);
    TILES.forEach((tile, t) => { const a = amplitudes(tile, 7 + t * 31); for (let j = 0; j < RES; j++) data.set(a.subarray(j * RES * 4, (j + 1) * RES * 4), (j * RES * 3 + t * RES) * 4); });
    const start = new THREE.DataTexture(data, RES * 3, RES, THREE.RGBAFormat, THREE.FloatType); start.needsUpdate = true;
    const target = () => new THREE.WebGLRenderTarget(RES * 3, RES, { count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.a = target(); this.b = target();
    // Two real fields ride in each complex channel pair: transform F + iG, read F and G back.
    this.evolve = pass({ start: { value: start }, t: { value: 0 } }, `uniform sampler2D start; uniform float t;
      vec2 mul(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
      void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int tile = q.x / ${RES}; ivec2 n = ivec2(q.x % ${RES}, q.y); n -= ${RES} * ivec2(greaterThanEqual(n, ivec2(${RES / 2})));
        float size = tile == 0 ? ${TILES[0].size}.0 : tile == 1 ? ${TILES[1].size}.0 : ${TILES[2].size}.0;
        vec2 k = vec2(n) * 6.283185307 / size; float len = max(length(k), 1e-5), w = sqrt(${G} * len) * t; vec2 u = k / len; vec4 s = texelFetch(start, q, 0);
        vec2 e = vec2(cos(w), sin(w)), h = mul(s.xy, vec2(e.x, -e.y)) + mul(s.zw, e), ih = vec2(-h.y, h.x);
        oA = vec4(u.x * ih - u.y * h, h + -u.x * u.y * len * ih);            // sideways x, z | height, d(x)/dz
        oB = vec4(k.x * ih - k.y * h, -u.x * u.x * len * h - u.y * u.y * len * ih); } // slopes x, z | d(x)/dx, d(z)/dz
      `);
    this.butterfly = pass({ A: { value: null }, B: { value: null }, span: { value: 1 }, vertical: { value: 0 } }, `uniform sampler2D A, B; uniform int span, vertical;
      vec4 spin(vec4 v, vec2 w){ return vec4(v.x*w.x - v.y*w.y, v.x*w.y + v.y*w.x, v.z*w.x - v.w*w.y, v.z*w.y + v.w*w.x); }
      void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int tile = q.x / ${RES} * ${RES}, i = vertical == 1 ? q.y : q.x % ${RES}, j = i % (2 * span), from = i / (2 * span) * span + j % span;
        float a = 3.14159265359 * float(j) / float(span); vec2 w = vec2(cos(a), sin(a));
        ivec2 p = vertical == 1 ? ivec2(q.x, from) : ivec2(tile + from, q.y), r = vertical == 1 ? ivec2(q.x, from + ${RES / 2}) : ivec2(tile + from + ${RES / 2}, q.y);
        oA = texelFetch(A, p, 0) + spin(texelFetch(A, r, 0), w); oB = texelFetch(B, p, 0) + spin(texelFetch(B, r, 0), w); }`);
    this.unpack = pass({ A: { value: null }, B: { value: null }, tile: { value: 0 } }, `uniform sampler2D A, B; uniform int tile;
      void main(){ ivec2 q = ivec2(gl_FragCoord.xy) + ivec2(tile * ${RES}, 0); vec4 a = texelFetch(A, q, 0), b = texelFetch(B, q, 0);
        oA = vec4(a.x, a.z, a.y, 1.0); oB = vec4(b.xy, (1.0 + b.z) * (1.0 + b.w) - a.w * a.w, 1.0); }`); // z = Jacobian: below 0 the crest folds over
  }

  run(t, outputs) {
    const r = this.renderer, draw = (quad, target) => { r.setRenderTarget(target); quad.render(r); };
    this.evolve.material.uniforms.t.value = t; draw(this.evolve, this.a);
    const u = this.butterfly.material.uniforms;
    for (let v = 0; v < 2; v++) for (let span = 1; span < RES; span *= 2) {
      u.A.value = this.a.textures[0]; u.B.value = this.a.textures[1]; u.span.value = span; u.vertical.value = v;
      draw(this.butterfly, this.b); [this.a, this.b] = [this.b, this.a];
    }
    const f = this.unpack.material.uniforms; f.A.value = this.a.textures[0]; f.B.value = this.a.textures[1];
    outputs.forEach((o, i) => { f.tile.value = i; draw(this.unpack, o); });
  }
}

/** Terrain height and sea exposure, for depth colour, shoaling and shore foam. */
function shoreMap(old) {
  const W = 384, H = 900, x0 = -15000, x1 = 15000, s0 = -3000, s1 = CORRIDOR_END + 3000, d = new Uint16Array(W * H * 2);
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) / W * (x1 - x0), z = -(s0 + (j + 0.5) / H * (s1 - s0));
    d[(j * W + i) * 2] = half(Math.min(80, heightAt(x, z))); d[(j * W + i) * 2 + 1] = half(swellAt(x, z));
  }
  if (old) { old.t.image.data.set(d); old.t.needsUpdate = true; old.box.set(x0, s0, 1 / (x1 - x0), 1 / (s1 - s0)); return old; }
  const t = new THREE.DataTexture(d, W, H, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { t, box: new THREE.Vector4(x0, s0, 1 / (x1 - x0), 1 / (s1 - s0)) };
}

export class Ocean {
  constructor(scene, renderer) {
    this.renderer = renderer; this.t = 0;
    this.cascades = TILES.map(() => new THREE.WebGLRenderTarget(RES, RES, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 8 }));
    this.fourier = new Fourier(renderer);

    const shore = this.shore = shoreMap(), u = this.uniforms = { ...shared, uShore: { value: shore.t }, uShoreBox: { value: shore.box }, uSizes: { value: new THREE.Vector3(...TILES.map((t) => t.size)) } };
    this.cascades.forEach((c, i) => { u[`uShift${i}`] = { value: c.textures[0] }; u[`uSlope${i}`] = { value: c.textures[1] }; });
    const head = `${WAKE_FN} uniform sampler2D uShore, uShift0, uShift1, uShift2, uSlope0, uSlope1, uSlope2; uniform vec4 uShoreBox; uniform vec3 uSizes;
      vec2 shore(vec2 p){ vec2 q = vec2(p.x - uShoreBox.x, -p.y - uShoreBox.y) * uShoreBox.zw; vec2 e = step(vec2(0.0), q) * step(q, vec2(1.0)); return mix(vec2(-60.0, 1.0), texture2D(uShore, q).rg, e.x * e.y); }`;
    this.mesh = new THREE.Mesh(this.grid(), new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: `${head} varying vec3 vP; varying vec2 vQ; varying float vLift;
        void main(){ vec3 p = (modelMatrix * vec4(position, 1.0)).xyz; vQ = p.xz; vec2 sh = shore(p.xz); float d = distance(p, cameraPosition);
          float amp = sh.y * smoothstep(0.0, 34.0, -sh.x);
          vec3 s = texture2D(uShift0, vQ / uSizes.x).xyz * smoothstep(16000.0, 7000.0, d) + texture2D(uShift1, vQ / uSizes.y).xyz * smoothstep(3500.0, 1200.0, d) + texture2D(uShift2, vQ / uSizes.z).xyz * smoothstep(500.0, 120.0, d);
          s.y = s.y * amp + wakeAt(vQ).x; s.xz *= amp; p += s; vLift = s.y; p.y -= smoothstep(9000.0, 30000.0, d) * 4.0; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `${head} varying vec3 vP; varying vec2 vQ; varying float vLift; ${SKY_FN} ${SSR_FN}
        void main(){ vec3 V = cameraPosition - vP; float dist = length(V); V /= dist;
          vec2 sh = shore(vQ); float open = sh.y * smoothstep(0.0, 34.0, -sh.x), calm = mix(0.05, 1.0, open);
          vec3 a = texture2D(uSlope0, vQ / uSizes.x).xyz, b = texture2D(uSlope1, vQ / uSizes.y).xyz, c = texture2D(uSlope2, vQ / uSizes.z).xyz;
          vec2 slope = a.xy * open + b.xy * calm + c.xy * mix(0.22, 1.0, open);
          vec4 wake = wakeAt(vQ); if (uWakeOn > 0.5) slope += vec2(wakeAt(vQ + vec2(1.0, 0.0)).x - wakeAt(vQ - vec2(1.0, 0.0)).x, wakeAt(vQ + vec2(0.0, 1.0)).x - wakeAt(vQ - vec2(0.0, 1.0)).x) * 0.5;
          vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
          float NV = max(dot(N, V), 0.02);
          // Slopes too small to resolve still scatter light: fold them into roughness.
          float rough = mix(0.09, 0.3, smoothstep(150.0, 9000.0, dist)) * mix(0.55, 1.0, open);
          float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0) / (1.0 + 2.5 * rough);
          vec3 R = reflect(-V, N); R.y = abs(R.y) + rough * 0.25; vec3 sky = skyColor(normalize(R));
          // Mirror what is on screen; the far surface is an average of many facets, so aim flatter there.
          vec3 calmN = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.55 + 0.35 * smoothstep(100.0, 3000.0, dist))), Rs = reflect(-V, calmN); Rs.y = max(Rs.y, 0.01);
          vec4 mirror = reflectScreen(vP + vec3(0.0, 0.4, 0.0), normalize(Rs), max(1.5, dist * 0.02), 9000.0);
          sky = mix(sky, mirror.rgb, mirror.a * (1.0 - 0.35 * open));

          // Beer-Lambert: red dies first, so shallow water is green and deep water blue.
          float depth = max(0.0, vLift - sh.x); vec3 T = exp(-vec3(0.36, 0.085, 0.062) * depth * (1.0 + 1.0 / NV) * 0.6);
          vec3 light = uSunLight * max(uSunDir.y, 0.05) + skyLight(vec3(0.0, 1.0, 0.0));
          vec3 body = light * vec3(0.006, 0.034, 0.045), bed = light * vec3(0.30, 0.27, 0.19);
          float glow = pow(max(dot(V, -normalize(uSunDir - vec3(0.0, uSunDir.y * 0.6, 0.0))), 0.0), 3.0) * clamp(vLift * 0.35 + 0.25, 0.0, 1.4) * open;
          body += uSunLight * vec3(0.012, 0.085, 0.07) * glow;
          vec3 color = mix(mix(body, bed, T), sky, F);

          vec3 H = normalize(V + uSunDir); float NH = max(dot(N, H), 0.0), al = rough * rough + 0.002, q = NH * NH * (al * al - 1.0) + 1.0;
          float D = al * al / (3.1416 * q * q), Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
          color += uSunLight * 3.1416 * min(D * Fs / (4.0 * max(NV, 0.15)), 2.6) * smoothstep(-0.02, 0.05, uSunDir.y);

          float web = vnoise(vQ * 0.32 + uTime * 0.1) * 0.55 + vnoise(vQ * 1.1 - uTime * 0.17) * 0.45;
          float fold = (1.0 - a.z) * 0.9 + (1.0 - b.z) * 0.9 + (1.0 - c.z) * 0.3;
          float caps = smoothstep(0.5, 1.0, fold + web * 0.35) * open;
          float surf = sh.y * smoothstep(-9.0, -1.0, sh.x) * smoothstep(0.35, 0.8, web + 0.35 * sin(sh.x * 1.3 + uTime * 0.9));
          float foam = clamp(caps * (0.45 + web * 0.7) + surf * 0.8, 0.0, 1.0) * mix(1.0, 0.45, smoothstep(1500.0, 9000.0, dist));
          foam = max(foam, smoothstep(0.08, 0.75, wake.z * (0.3 + 1.45 * web)) * 0.95);
          color = mix(color, (uSunLight * max(uSunDir.y, 0.12) + skyLight(vec3(0.0, 1.0, 0.0))) * 0.72, foam);
          color = aerial(color * mix(1.0, cloudShade(vP), 0.7), vP, cameraPosition);
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /** A new map has a new coastline; the texture stays the same object, because the particles read it too. */
  reshore() { shoreMap(this.shore); }

  /** Rings that widen with distance: triangles stay about the same size on screen. */
  grid() {
    const RINGS = 190, SEG = 288, pos = [0, 0, 0], idx = [];
    for (let j = 0; j < RINGS; j++) { const r = 0.012 * (Math.exp(j / RINGS * 11.6) - 1) + j * 0.02 + 0.02; for (let i = 0; i < SEG; i++) { const a = (i + (j % 2) * 0.5) / SEG * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); } }
    for (let i = 0; i < SEG; i++) idx.push(0, 1 + (i + 1) % SEG, 1 + i);
    for (let j = 0; j < RINGS - 1; j++) for (let i = 0; i < SEG; i++) { const a = 1 + j * SEG + i, b = 1 + j * SEG + (i + 1) % SEG, c = a + SEG, d = b + SEG; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    this.reach = 0.012 * Math.exp(11.6);
    return g;
  }

  update(dt, camera) {
    this.t += dt;
    const p = camera.position, scale = Math.max(1, 45000 / this.reach);
    this.mesh.position.set(p.x, 0, p.z); this.mesh.scale.set(scale, 1, scale);
    const old = this.renderer.getRenderTarget();
    this.fourier.run(this.t, this.cascades);
    this.renderer.setRenderTarget(old);
  }
}
