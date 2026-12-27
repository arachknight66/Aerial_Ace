import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { heightAt, landAt, CORRIDOR_END } from '../sim/terrain.js';
import { shared, SKY_FN } from './atmosphere.js';

// A sea synthesised from the JONSWAP wind-wave spectrum. Each tile sums plane waves
// that obey the deep-water dispersion relation w^2 = g k, so long swells really do
// outrun short chop. Three tiles of unrelated size overlap to hide repetition.

const G = 9.81, WIND = 13, FETCH = 90e3, WAVES = 44, RES = 256;
const TILES = [{ size: 1193, from: 45, to: 400 }, { size: 227, from: 9, to: 45 }, { size: 41, from: 1.6, to: 9 }];

const PEAK = 22 * ((G * G) / (WIND * FETCH)) ** (1 / 3);
function jonswap(w) {
  const alpha = 0.076 * ((WIND * WIND) / (FETCH * G)) ** 0.22, sigma = w <= PEAK ? 0.07 : 0.09;
  const r = Math.exp(-((w - PEAK) ** 2) / (2 * sigma * sigma * PEAK * PEAK));
  return alpha * G * G / w ** 5 * Math.exp(-1.25 * (PEAK / w) ** 4) * 3.3 ** r;
}

/** Picks waves that fit the tile exactly, then scales them to carry the band's energy. */
function chooseWaves({ size, from, to }, seed) {
  let s = seed;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const w0 = Math.sqrt(G * 2 * Math.PI / to), w1 = Math.sqrt(G * 2 * Math.PI / from), waves = [];
  let band = 0;
  for (let i = 0; i < 400; i++) band += jonswap(w0 + (w1 - w0) * (i + 0.5) / 400) * (w1 - w0) / 400;
  for (let i = 0; i < WAVES; i++) {
    const w = w0 + (w1 - w0) * (i + rnd()) / WAVES, k = w * w / G;
    const angle = 0.9 + (rnd() + rnd() + rnd() - 1.5) * 1.5;
    const unit = 2 * Math.PI / size, a = Math.round(Math.cos(angle) * k / unit), b = Math.round(Math.sin(angle) * k / unit);
    if (!a && !b) continue;
    const kx = a * unit, kz = b * unit, len = Math.hypot(kx, kz), ww = Math.sqrt(G * len);
    waves.push({ kx, kz, w: ww, a: Math.sqrt(jonswap(ww)), p: rnd() * 6.283 });
  }
  const norm = Math.sqrt(2 * band / waves.reduce((t, q) => t + q.a * q.a, 0));
  for (const q of waves) q.a *= norm;
  return waves;
}

/** Terrain height and sea exposure, for depth colour, shoaling and shore foam. */
function shoreMap() {
  const W = 384, H = 900, x0 = -15000, x1 = 15000, s0 = -3000, s1 = CORRIDOR_END + 3000, d = new Uint16Array(W * H * 2);
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) / W * (x1 - x0), z = -(s0 + (j + 0.5) / H * (s1 - s0));
    d[(j * W + i) * 2] = half(Math.min(80, heightAt(x, z))); d[(j * W + i) * 2 + 1] = half(1 - landAt(x, z));
  }
  const t = new THREE.DataTexture(d, W, H, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { t, box: new THREE.Vector4(x0, s0, 1 / (x1 - x0), 1 / (s1 - s0)) };
}

export class Ocean {
  constructor(scene, renderer) {
    this.renderer = renderer; this.t = 0;
    this.cascades = TILES.map((tile, i) => {
      const waves = chooseWaves(tile, 7 + i * 31);
      const rt = new THREE.WebGLRenderTarget(RES, RES, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 8 });
      return { ...tile, waves, rt, data: Array.from({ length: WAVES }, () => new THREE.Vector4()) };
    });
    this.sum = new FullScreenQuad(new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
      uniforms: { waves: { value: this.cascades[0].data }, size: { value: 1 } },
      vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; in vec2 vUv; uniform vec4 waves[${WAVES}]; uniform float size;
        layout(location = 0) out vec4 oShift; layout(location = 1) out vec4 oSlope;
        void main(){ vec2 p = vUv * size; vec3 d = vec3(0.0); vec2 s = vec2(0.0); float xx = 0.0, zz = 0.0, xz = 0.0;
          for (int i = 0; i < ${WAVES}; i++) { vec4 w = waves[i]; if (w.z == 0.0) continue; float k = length(w.xy), a = dot(w.xy, p) - w.w, c = cos(a) * w.z, n = sin(a) * w.z; vec2 h = w.xy / k;
            d += vec3(-h.x * n, c, -h.y * n); s -= w.xy * n; xx -= h.x * w.x * c; zz -= h.y * w.y * c; xz -= h.x * w.y * c; }
          oShift = vec4(d, 1.0); oSlope = vec4(s, (1.0 + xx) * (1.0 + zz) - xz * xz, 1.0); }`, // z = Jacobian: below 0 the crest folds over
    }));

    const shore = shoreMap(), u = this.uniforms = { ...shared, uShore: { value: shore.t }, uShoreBox: { value: shore.box }, uSizes: { value: new THREE.Vector3(...TILES.map((t) => t.size)) } };
    this.cascades.forEach((c, i) => { u[`uShift${i}`] = { value: c.rt.textures[0] }; u[`uSlope${i}`] = { value: c.rt.textures[1] }; });
    const head = `uniform sampler2D uShore, uShift0, uShift1, uShift2, uSlope0, uSlope1, uSlope2; uniform vec4 uShoreBox; uniform vec3 uSizes;
      vec2 shore(vec2 p){ vec2 q = vec2(p.x - uShoreBox.x, -p.y - uShoreBox.y) * uShoreBox.zw; vec2 e = step(vec2(0.0), q) * step(q, vec2(1.0)); return mix(vec2(-60.0, 1.0), texture2D(uShore, q).rg, e.x * e.y); }`;
    this.mesh = new THREE.Mesh(this.grid(), new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: `${head} varying vec3 vP; varying vec2 vQ; varying float vLift;
        void main(){ vec3 p = (modelMatrix * vec4(position, 1.0)).xyz; vQ = p.xz; vec2 sh = shore(p.xz); float d = distance(p, cameraPosition);
          float amp = sh.y * smoothstep(0.0, 34.0, -sh.x);
          vec3 s = texture2D(uShift0, vQ / uSizes.x).xyz * smoothstep(16000.0, 7000.0, d) + texture2D(uShift1, vQ / uSizes.y).xyz * smoothstep(3500.0, 1200.0, d) + texture2D(uShift2, vQ / uSizes.z).xyz * smoothstep(500.0, 120.0, d);
          p += s * amp; vLift = s.y * amp; p.y -= smoothstep(9000.0, 30000.0, d) * 4.0; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `${head} varying vec3 vP; varying vec2 vQ; varying float vLift; ${SKY_FN}
        void main(){ vec3 V = cameraPosition - vP; float dist = length(V); V /= dist;
          vec2 sh = shore(vQ); float open = sh.y * smoothstep(0.0, 34.0, -sh.x), calm = mix(0.05, 1.0, open);
          vec3 a = texture2D(uSlope0, vQ / uSizes.x).xyz, b = texture2D(uSlope1, vQ / uSizes.y).xyz, c = texture2D(uSlope2, vQ / uSizes.z).xyz;
          vec2 slope = a.xy * open + b.xy * calm + c.xy * mix(0.22, 1.0, open);
          vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
          float NV = max(dot(N, V), 0.02);
          // Slopes too small to resolve still scatter light: fold them into roughness.
          float rough = mix(0.09, 0.3, smoothstep(150.0, 9000.0, dist)) * mix(0.55, 1.0, open);
          float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0) / (1.0 + 2.5 * rough);
          vec3 R = reflect(-V, N); R.y = abs(R.y) + rough * 0.25; vec3 sky = skyColor(normalize(R));

          // Beer-Lambert: red dies first, so shallow water is green and deep water blue.
          float depth = max(0.0, vLift - sh.x); vec3 T = exp(-vec3(0.36, 0.085, 0.062) * depth * (1.0 + 1.0 / NV) * 0.6);
          vec3 light = uSunLight * max(uSunDir.y, 0.05) + uFill;
          vec3 body = light * vec3(0.006, 0.034, 0.045), bed = light * vec3(0.30, 0.27, 0.19);
          float glow = pow(max(dot(V, -normalize(uSunDir - vec3(0.0, uSunDir.y * 0.6, 0.0))), 0.0), 3.0) * clamp(vLift * 0.35 + 0.25, 0.0, 1.4) * open;
          body += uSunLight * vec3(0.012, 0.085, 0.07) * glow;
          vec3 color = mix(mix(body, bed, T), sky, F);

          vec3 H = normalize(V + uSunDir); float NH = max(dot(N, H), 0.0), al = rough * rough + 0.002, q = NH * NH * (al * al - 1.0) + 1.0;
          float D = al * al / (3.1416 * q * q), Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
          color += uSunLight * 3.1416 * min(D * Fs / (4.0 * max(NV, 0.15)), 12.0) * smoothstep(-0.02, 0.05, uSunDir.y);

          float web = vnoise(vQ * 0.32 + uTime * 0.1) * 0.55 + vnoise(vQ * 1.1 - uTime * 0.17) * 0.45;
          float fold = (1.0 - a.z) * 0.9 + (1.0 - b.z) * 0.9 + (1.0 - c.z) * 0.3;
          float caps = smoothstep(0.5, 1.0, fold + web * 0.35) * open;
          float surf = sh.y * smoothstep(-9.0, -1.0, sh.x) * smoothstep(0.35, 0.8, web + 0.35 * sin(sh.x * 1.3 + uTime * 0.9));
          float foam = clamp(caps * (0.45 + web * 0.7) + surf * 0.8, 0.0, 1.0) * mix(1.0, 0.45, smoothstep(1500.0, 9000.0, dist));
          color = mix(color, (uSunLight * max(uSunDir.y, 0.12) + uFill) * 0.72, foam);
          color = aerial(color * mix(1.0, cloudShade(vP), 0.7), vP, cameraPosition);
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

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
    const old = this.renderer.getRenderTarget(), m = this.sum.material;
    for (const c of this.cascades) {
      c.waves.forEach((w, i) => c.data[i].set(w.kx, w.kz, w.a, (w.w * this.t + w.p) % 6.2831853));
      m.uniforms.waves.value = c.data; m.uniforms.size.value = c.size;
      this.renderer.setRenderTarget(c.rt); this.sum.render(this.renderer);
    }
    this.renderer.setRenderTarget(old);
  }
}
