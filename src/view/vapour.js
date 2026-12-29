import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared, SKY_FN } from './atmosphere.js';
import { MAP, noise } from '../sim/terrain.js';

// Ray-marched water vapour. Two things condense in this sky: the cloud deck, and
// air that a jet has just expanded (over a hard-working wing, or behind the shock
// near Mach 1). Both integrate extinction along the view ray, with Beer-Lambert
// absorption and a forward-peaked phase function.

/** Layer drawn after the clouds: smoke, fire, tracers. */
export const FX_LAYER = 1;

function lattice(n, seed) { let s = seed; const g = new Float32Array(n * n * n * 3); for (let i = 0; i < g.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; g[i] = s / 4294967296; } return g; }

/** Tiling 3D noise: R = billowy base shape, G = fine cellular erosion. */
export function vapourNoise(N = 64) {
  const out = new Uint8Array(N * N * N * 2);
  const smooth = (n, seed) => { const g = lattice(n, seed), at = (x, y, z) => g[(((z % n) * n + (y % n)) * n + (x % n)) * 3]; return (u, v, w) => { const x = u * n, y = v * n, z = w * n, i = x | 0, j = y | 0, k = z | 0; let a = x - i, b = y - j, c = z - k; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c); const m = (p, q, t) => p + (q - p) * t; return m(m(m(at(i, j, k), at(i + 1, j, k), a), m(at(i, j + 1, k), at(i + 1, j + 1, k), a), b), m(m(at(i, j, k + 1), at(i + 1, j, k + 1), a), m(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), a), b), c); }; };
  const cells = (n, seed) => { const g = lattice(n, seed); return (u, v, w) => { const x = u * n, y = v * n, z = w * n, i = x | 0, j = y | 0, k = z | 0; let d = 9; for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const q = (((k + c + n) % n * n + (j + b + n) % n) * n + (i + a + n) % n) * 3, p = i + a + g[q] - x, r = j + b + g[q + 1] - y, s = k + c + g[q + 2] - z, e = p * p + r * r + s * s; if (e < d) d = e; } return 1 - Math.min(1, Math.sqrt(d)); }; };
  const n1 = smooth(4, 3), n2 = smooth(8, 5), n3 = smooth(16, 7), w1 = cells(4, 11), w2 = cells(8, 13), w3 = cells(16, 17);
  for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, w = z / N, p = n1(u, v, w) * 0.55 + n2(u, v, w) * 0.3 + n3(u, v, w) * 0.15, c1 = w1(u, v, w), c2 = w2(u, v, w);
    out[o++] = 255 * Math.min(1, Math.max(0, p * 0.55 + c1 * 0.45 + 0.02)); out[o++] = 255 * (c2 * 0.62 + w3(u, v, w) * 0.38);
  }
  const t = new THREE.Data3DTexture(out, N, N, N); t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

/** Tiling 2D map of where clouds gather. */
export function weatherMap(N = 256) {
  const d = new Uint8Array(N * N * 4), L = [[4, 0.5], [8, 0.28], [16, 0.14], [32, 0.08]].map(([n, a], i) => ({ n, a, g: lattice(n, 90 + i) }));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    for (const { n, a, g } of L) { const u = x / N * n, v = y / N * n, i = u | 0, j = v | 0; let p = u - i, q = v - j; p = p * p * (3 - 2 * p); q = q * q * (3 - 2 * q); const at = (b, c) => g[((c % n) * n + (b % n)) * 3]; s += a * ((at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q); }
    d[(y * N + x) * 4] = 255 * s; d[(y * N + x) * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

const PHASE = 'float hg(float mu, float g){ return (1.0 - g*g) / (12.566 * pow(1.0 + g*g - 2.0*g*mu, 1.5)); }';
const QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const JITTER = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588 * mod(uFrame, 64.0), vec2(0.06711056, 0.00583715))))';
const quad = (uniforms, fragmentShader, options = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD, fragmentShader, depthTest: false, depthWrite: false, ...options }));

/**
 * Draws a frame: the solid scene; ambient occlusion from its depth; clouds and light
 * shafts marched through the air in front of it; then smoke, fire and wing vapour.
 * Keeps a small copy of the result, with distances, for the next frame's reflections.
 */
export class WorldPass extends Pass {
  constructor(scene, camera, noise, { steps, height, samples, occlusion }) {
    super();
    this.scene = scene; this.camera = camera; this.rows = height; this.volumes = new THREE.Scene(); this.occlusion = occlusion; this.frame = 0;
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.aoRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    this.cloudRT = new THREE.WebGLRenderTarget(4, 4, hdr); this.calm = new THREE.WebGLRenderTarget(4, 4, hdr); this.calmPast = new THREE.WebGLRenderTarget(4, 4, hdr);
    this.past = new THREE.WebGLRenderTarget(4, 4, hdr);
    this.u = {
      ...shared, uDepth: { value: this.rt.depthTexture }, uNoise: { value: noise }, uInvProj: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uCam: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector2() }, uFrame: { value: 0 }, uNear: { value: 1 }, uLastVP: { value: new THREE.Matrix4() },
    };
    this.march = quad(this.u, `precision highp sampler3D; varying vec2 vUv; uniform sampler2D uDepth; uniform sampler3D uNoise; uniform mat4 uInvProj, uCamWorld; uniform vec3 uCam; uniform float uFrame; ${SKY_FN} ${PHASE}
        const float LO = 2250.0, HI = 4050.0;
        float density(vec3 p, bool fine) {
          float h = (p.y - LO) / (HI - LO); if (h <= 0.0 || h >= 1.0) return 0.0;
          float cover = smoothstep(0.42, 0.82, coverage(p.xz)); if (cover <= 0.01) return 0.0;
          float tower = mix(0.45, 1.0, cover * cover);                                       // busier air builds taller clouds
          float shape = smoothstep(0.0, 0.07, h) * smoothstep(tower, tower * 0.3, h);        // flat base, domed top
          vec3 q = p + vec3(uTime * 9.0, 0.0, 0.0);
          float d = texture(uNoise, q / 3100.0).r - (1.0 - cover * shape) * 0.72 - 0.1;
          if (d <= 0.0) return 0.0;
          if (fine) {
            float e1 = texture(uNoise, q / 640.0).g, e2 = texture(uNoise, q / 173.0 + 0.3).g;
            d -= mix(1.0 - e1, e1, smoothstep(0.1, 0.35, h)) * 0.17 * (1.0 - d) + e2 * 0.06; // wisps at the base, billows above
          }
          return clamp(d * 3.6, 0.0, 1.0);
        }
        float sunlight(vec3 p) { float s = 0.0, l = 45.0; for (int i = 0; i < 6; i++) { p += uSunDir * l; s += density(p, i < 2) * l; l *= 1.7; } return s; }
        void main(){
          float z = texture2D(uDepth, vUv).r; vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); v.xyz /= v.w;
          vec4 far = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize(mat3(uCamWorld) * (far.xyz / far.w));
          float limit = z >= 0.99999 ? 1e9 : length(v.xyz), jitter = ${JITTER}, mu = dot(d, uSunDir);

          // Crepuscular rays: sunlight reaching each stretch of haze below the clouds, or not.
          vec3 shafts = vec3(0.0);
          { float end = min(limit, 15000.0), s = end / 14.0, sum = 0.0;
            for (int i = 0; i < 14; i++) { vec3 p = uCam + d * (float(i) + jitter) * s; if (p.y > LO) continue;
              sum += (cloudShade(p) - (1.0 - uCloudShade * 0.62)) * exp(-p.y / 1500.0) * exp(-length(p - uCam) * 5e-5) * s; }
            shafts = uSunLight * max(sum, 0.0) * 1.1e-4 * (0.12 + min(hg(mu, 0.66), 0.42) * 1.8); }

          float a = (LO - uCam.y) / d.y, b = (HI - uCam.y) / d.y, t0 = min(a, b), t1 = max(a, b);
          if (abs(d.y) < 1e-4) { bool inside = uCam.y > LO && uCam.y < HI; t0 = inside ? 0.0 : 1e9; t1 = 1e9; }
          t0 = max(t0, 0.0); t1 = min(min(t1, limit), min(t0 + 12000.0, 36000.0));
          gl_FragColor = vec4(shafts, 1.0); if (t1 <= t0) return;
          float dt = max(34.0, (t1 - t0) / float(${steps})), t = t0 + dt * jitter, T = 1.0, mean = 0.0, wsum = 0.0; vec3 L = vec3(0.0);
          vec3 above = skyLight(vec3(0.0, 1.0, 0.0)), below = skyLight(vec3(0.0, -1.0, 0.0));
          for (int i = 0; i < ${steps}; i++) { if (t > t1 || T < 0.015) break; vec3 p = uCam + d * t; float s = density(p, true);
            if (s > 0.004) {
              float ext = s * 0.012, tau = sunlight(p) * 0.012, h = (p.y - LO) / (HI - LO);
              // Light that has scattered n times is dimmer, travels further and forgets its direction: sum three such orders.
              float direct = 0.0, loss = 1.0, gain = 1.0, sharp = 0.76;
              for (int n = 0; n < 3; n++) { direct += gain * exp(-tau * loss) * min(mix(hg(mu, sharp), hg(mu, -0.25 * sharp), 0.35) * 12.566, 3.2); gain *= 0.5; loss *= 0.28; sharp *= 0.45; }
              float powder = 1.0 - 0.55 * exp(-s * 6.0) * (1.0 - max(mu, 0.0));
              vec3 S = uSunLight * direct * powder * 0.62 + mix(below, above, smoothstep(0.0, 0.7, h)) * (0.55 + 0.45 * h);
              float e = exp(-ext * dt), w = T * (1.0 - e); L += S * w; mean += t * w; wsum += w; T *= e;
            } t += dt; }
          if (wsum > 0.0) L = aerial(L / wsum, uCam + d * (mean / wsum), uCam) * wsum;
          float fade = smoothstep(36000.0, 21000.0, t0); gl_FragColor = vec4(L * fade + shafts * mix(1.0, T, 0.5), mix(1.0, T, fade));
        }`);
    // Reuse earlier frames: look up where this air was on screen last time, but never trust a value outside what is there now.
    this.settle = quad({ ...this.u, uNow: { value: null }, uThen: { value: null }, uPx: { value: new THREE.Vector2() }, uKeep: { value: 0 } }, `varying vec2 vUv; uniform sampler2D uNow, uThen; uniform vec2 uPx; uniform mat4 uInvProj, uCamWorld, uLastVP; uniform vec3 uCam; uniform float uKeep;
        void main(){ vec4 now = texture2D(uNow, vUv), lo = now, hi = now; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec4 q = texture2D(uNow, vUv + vec2(x, y) * uPx); lo = min(lo, q); hi = max(hi, q); }
          vec4 f = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize(mat3(uCamWorld) * (f.xyz / f.w)); float t = clamp((3000.0 - uCam.y) / (abs(d.y) < 0.02 ? 0.02 : d.y), 1500.0, 20000.0);
          vec4 c = uLastVP * vec4(uCam + d * t, 1.0); vec2 q = c.xy / c.w * 0.5 + 0.5; bool seen = c.w > 0.0 && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0;
          gl_FragColor = mix(now, clamp(texture2D(uThen, q), lo, hi), seen ? uKeep : 0.0); }`);

    // Ambient occlusion: how much of the sky each point can see past its neighbours' horizons.
    this.ao = quad(this.u, `varying vec2 vUv; uniform sampler2D uDepth; uniform mat4 uInvProj, uProj; uniform float uNear;
        vec3 at(vec2 uv){ vec4 v = uInvProj * vec4(vec3(uv, texture2D(uDepth, uv).r) * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
        void main(){ float z = texture2D(uDepth, vUv).r; if (z > 0.99999) { gl_FragColor = vec4(1.0); return; }
          vec3 p = at(vUv); float dist = -p.z; vec2 px = 1.0 / vec2(textureSize(uDepth, 0));
          vec3 r = at(vUv + vec2(px.x, 0.0)) - p, l = p - at(vUv - vec2(px.x, 0.0)), u = at(vUv + vec2(0.0, px.y)) - p, d = p - at(vUv - vec2(0.0, px.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float R = clamp(dist * 0.035, 1.1, 16.0), err = dist * dist / (uNear * 1.6e7), trust = 1.0 - smoothstep(0.001, 0.008, err / R); // depth is coarse far away
          if (trust <= 0.0) { gl_FragColor = vec4(1.0); return; } vec2 reach = min(R / dist * 0.5 * vec2(uProj[0][0], uProj[1][1]), vec2(0.12));
          float spin = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) * 6.283, sum = 0.0;
          for (int i = 0; i < 6; i++) { float a = spin + float(i) * 1.0472; vec2 dir = vec2(cos(a), sin(a)); float horizon = 0.0;
            for (int j = 1; j <= 3; j++) { float k = (float(j) - 0.5 * fract(spin * 3.7)) / 3.0; vec3 v = at(vUv + dir * reach * k * k) - p; float len = length(v);
              horizon = max(horizon, ((dot(v, n) - err * 2.0) / max(len, 1e-3) - 0.12) * smoothstep(R * 1.6, R * 0.4, len)); }
            sum += horizon; }
          gl_FragColor = vec4(vec3(clamp(1.0 - sum / 6.0 * 1.5 * trust, 0.0, 1.0)), 1.0); }`);

    this.compose = quad({ uScene: { value: this.rt.texture }, uDepth: this.u.uDepth, uCloud: { value: null }, uAO: { value: this.aoRT.texture }, uPx: { value: new THREE.Vector2() }, uAPx: { value: new THREE.Vector2() }, uAOOn: { value: occlusion ? 1 : 0 } },
      `varying vec2 vUv; uniform sampler2D uScene, uDepth, uCloud, uAO; uniform vec2 uPx, uAPx; uniform float uAOOn;
        float dist(vec2 q){ return 1.0 / max(1e-6, 1.0 - texture2D(uDepth, q).r); }
        void main(){ float z = texture2D(uDepth, vUv).r, me = dist(vUv); vec4 c = vec4(0.0); float w = 0.0, ao = 0.0, wa = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { // depth-aware blur: soft inside a surface, sharp at its edge
            vec2 q = vUv + vec2(x, y) * uPx; float g = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0), k = g / (0.02 + abs(dist(q) - me) / me);
            c += texture2D(uCloud, q) * k; w += k;
            q = vUv + vec2(x, y) * uAPx * 1.5; k = 1.0 / (0.01 + abs(dist(q) - me) / me); ao += texture2D(uAO, q).r * k; wa += k; }
          c /= w; vec3 color = texture2D(uScene, vUv).rgb; if (uAOOn > 0.5) color *= mix(1.0, ao / wa, 0.85);
          gl_FragColor = vec4(color * c.a + c.rgb, 1.0); gl_FragDepth = z; }`, { depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true });
    this.keep = quad({ ...this.u, uFrameRT: { value: null } }, `varying vec2 vUv; uniform sampler2D uFrameRT, uDepth; uniform mat4 uInvProj;
        void main(){ float z = texture2D(uDepth, vUv).r; vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); gl_FragColor = vec4(min(texture2D(uFrameRT, vUv).rgb, vec3(60.0)), z > 0.99999 ? 65000.0 : min(-v.z / v.w, 64000.0)); }`);
  }

  setSize(w, h) {
    this.rt.setSize(w, h); this.u.uSize.value.set(w, h);
    const rows = Math.min(this.rows, Math.round(h / 2)), cols = Math.round(rows * w / h), hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    for (const t of [this.cloudRT, this.calm, this.calmPast]) t.setSize(cols, rows);
    this.aoRT.setSize(hw, hh); this.past.setSize(hw, hh);
    this.compose.material.uniforms.uPx.value.set(1 / cols, 1 / rows); this.settle.material.uniforms.uPx.value.set(1 / cols, 1 / rows); this.compose.material.uniforms.uAPx.value.set(1 / hw, 1 / hh);
    this.forget();
  }

  /** Call after a cut: nothing on the previous frame relates to this one. */
  forget() { this.fresh = true; shared.uPastOn.value = 0; }

  render(renderer, writeBuffer) {
    const cam = this.camera, u = this.u, draw = (q, target) => { renderer.setRenderTarget(target); q.render(renderer); };
    u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uProj.value.copy(cam.projectionMatrix); u.uCamWorld.value.copy(cam.matrixWorld); u.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    u.uNear.value = cam.near; u.uFrame.value = this.frame++ % 1024; u.uLastVP.value.copy(shared.uPastVP.value);
    cam.layers.set(0); renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(this.scene, cam);
    if (this.occlusion) draw(this.ao, this.aoRT);
    draw(this.march, this.cloudRT);
    const s = this.settle.material.uniforms; s.uNow.value = this.cloudRT.texture; s.uThen.value = this.calmPast.texture; s.uKeep.value = this.fresh ? 0 : 0.88;
    draw(this.settle, this.calm); this.compose.material.uniforms.uCloud.value = this.calm.texture;
    [this.calm, this.calmPast] = [this.calmPast, this.calm];
    renderer.setRenderTarget(writeBuffer); renderer.clear(); this.compose.render(renderer);
    const auto = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate; renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
    renderer.render(this.volumes, cam);
    cam.layers.set(FX_LAYER); renderer.render(this.scene, cam);
    renderer.autoClear = auto; renderer.shadowMap.autoUpdate = shadows; cam.layers.enableAll();
    this.keep.material.uniforms.uFrameRT.value = writeBuffer.texture; draw(this.keep, this.past);
    shared.uPast.value = this.past.texture; shared.uPastOn.value = 1; shared.uPastVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.fresh = false;
  }

  dispose() {
    shared.uPastOn.value = 0; shared.uPast.value = null;
    this.rt.depthTexture.dispose(); for (const t of [this.rt, this.aoRT, this.cloudRT, this.calm, this.calmPast, this.past]) t.dispose();
    for (const q of [this.march, this.settle, this.ao, this.compose, this.keep]) { q.material.dispose(); q.dispose(); }
  }
}

const HALF = new THREE.Vector3(10, 7.5, 12);

/**
 * Condensation around one jet, marched in its own frame. Air expanding over a
 * loaded wing cools below its dew point. Near Mach 1 the whole flow round the jet
 * expands until a shock recompresses it: water condenses wherever the cooling beats
 * the dryness of the air, so the cloud swells backwards and stops dead at the shock.
 */
export class JetVapour {
  constructor(pass) {
    this.pass = pass;
    this.u = { ...pass.u, uLift: { value: 0 }, uCone: { value: 0 }, uShock: { value: 3 }, uFlow: { value: 0 }, uInv: { value: new THREE.Matrix4() }, uSunLocal: { value: new THREE.Vector3() } };
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(HALF.x * 2, HALF.y * 2, HALF.z * 2), new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: 'varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `precision highp sampler3D; varying vec3 vL; uniform sampler2D uDepth; uniform sampler3D uNoise; uniform mat4 uInvProj, uInv; uniform vec3 uCam, uSunLocal; uniform vec2 uSize; uniform float uLift, uCone, uFlow, uShock; ${SKY_FN} ${PHASE}
        const vec3 B = vec3(${HALF.x.toFixed(1)}, ${HALF.y.toFixed(1)}, ${HALF.z.toFixed(1)});
        float density(vec3 p) {
          float x = abs(p.x), d = 0.0; vec3 q = vec3(p.xy, p.z - uFlow);
          float n = texture(uNoise, q / 9.0).r * 0.65 + texture(uNoise, q / 3.7).g * 0.45;
          if (uLift > 0.0) {
            float le = -2.1 + (x - 1.6) * 0.98, aft = p.z - le, span = smoothstep(1.0, 2.0, x) * smoothstep(6.9, 6.0, x), chord = 7.0 - (x - 1.6) * 1.1;
            float top = 0.15 + 0.6 * uLift * smoothstep(0.0, 3.0, aft);
            float sheet = span * smoothstep(0.3, 1.6, aft) * smoothstep(chord + 3.5 * uLift, chord * 0.45, aft) * smoothstep(-0.05, 0.12, p.y) * smoothstep(top, top * 0.35, p.y);
            vec2 core = vec2(1.45 + max(0.0, p.z + 3.0) * 0.07, 0.55 + max(0.0, p.z + 3.0) * 0.13); float r = 0.16 + max(0.0, p.z + 4.0) * 0.05; // leading-edge vortex
            float vortex = exp(-dot(vec2(x, p.y) - core, vec2(x, p.y) - core) / (r * r)) * smoothstep(-5.2, -3.4, p.z) * smoothstep(9.0, 1.0, p.z);
            d += (sheet * 0.75 * smoothstep(0.3, 0.75, n + 0.12 * uLift) + vortex * 1.5 * smoothstep(0.2, 0.6, n + 0.2 * uLift)) * uLift;
          }
          if (uCone > 0.0) {
            // Cooling falls off away from the jet and builds towards the shock; cloud is what exceeds the dew-point deficit.
            vec3 k = vec3(p.x * 0.8, (p.y - 0.2) * 1.08, 0.0); float r = length(k), ang = atan(k.y, k.x);
            float streak = texture(uNoise, vec3(cos(ang) * 0.42, sin(ang) * 0.42, (p.z - uFlow) / 34.0) + r * 0.012).g, puff = texture(uNoise, q / vec3(7.0, 7.0, 17.0)).r;
            float ahead = uShock - 0.018 * r * r + (streak - 0.5) * 0.7 - p.z;               // metres in front of the shock
            float cool = exp(-r / 5.8) * pow(clamp(1.0 - ahead / (8.0 + r * 0.3), 0.0, 1.0), 1.25) * (0.72 + 0.62 * puff);
            float over = cool - mix(0.8, 0.2, uCone);
            d += smoothstep(0.0, 0.42, over) * smoothstep(0.0, 0.45, ahead) * (0.25 + 0.95 * streak) * 0.42;
            float hood = uShock - 5.2 - 0.3 * (p.y - 1.0) - p.z;                             // a second, small one behind the canopy
            d += uCone * 0.3 * smoothstep(0.0, 0.3, hood) * smoothstep(2.1, 0.4, hood) * smoothstep(0.7, 1.0, p.y) * smoothstep(2.3, 1.1, length(vec2(p.x * 1.5, p.y))) * (0.4 + puff);
          }
          return d;
        }
        void main(){
          vec3 o = (uInv * vec4(uCam, 1.0)).xyz, ray = vL - o; float unit = 1.0 / length(ray); vec3 dir = ray * unit, inv = 1.0 / dir;
          vec3 a = (-B - o) * inv, b = (B - o) * inv, lo = min(a, b), hi = max(a, b); float t0 = max(max(lo.x, lo.y), max(lo.z, 0.0)), t1 = min(hi.x, min(hi.y, hi.z));
          vec2 uv = gl_FragCoord.xy / uSize; vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(uDepth, uv).r * 2.0 - 1.0, 1.0);
          t1 = min(t1, length(v.xyz / v.w) * length(mat3(uInv) * vec3(1.0, 0.0, 0.0))); if (t1 <= t0) discard;
          float dt = (t1 - t0) / 48.0, t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), T = 1.0; vec3 L = vec3(0.0);
          float phase = 0.45 + 0.55 * min(3.0, hg(dot(dir, uSunLocal), 0.55) * 12.566);
          for (int i = 0; i < 48; i++) { vec3 p = o + dir * t; float s = density(p);
            if (s > 0.01) { float tau = (density(p + uSunLocal * 0.45) + density(p + uSunLocal * 1.1)) * 0.6; float e = exp(-s * 0.75 * dt), w = T * (1.0 - e);
              L += w * (uSunLight * exp(-tau) * phase + uFill * 1.1); T *= e; if (T < 0.02) break; } t += dt; }
          gl_FragColor = vec4(L, 1.0 - T); }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false;
    pass.volumes.add(this.mesh);
  }

  update(ac, dt) {
    const humid = Math.exp(-Math.max(0, ac.pos.y - 200) / 2600) * (MAP.dry ? 0.35 : 1), ease = 1 - Math.exp(-dt * 5);
    const lift = Math.min(1, Math.max(0, (Math.abs(ac.load) - 4.6) / 3.6)) * (0.45 + 0.55 * humid);
    // The Mach window is narrow and the air is patchy, so the cloud flashes on for a second or two and is gone.
    const moist = Math.min(1, Math.max(0, (noise(ac.pos.x / 700 + 31, ac.pos.z / 700) - 0.34) / 0.3)), near = Math.exp(-(((ac.mach - 0.968) / 0.016) ** 2));
    this.age = (this.age ?? 0) + dt;
    const cone = near * humid * moist * (0.86 + 0.14 * Math.sin(this.age * 23) * Math.sin(this.age * 9.1));
    this.u.uShock.value = 1.6 + 2.6 * Math.min(1, Math.max(0, (ac.mach - 0.94) / 0.05)); // the shock walks aft as the jet speeds up
    this.u.uLift.value += (lift - this.u.uLift.value) * ease; this.u.uCone.value += (cone - this.u.uCone.value) * (1 - Math.exp(-dt * 9));
    this.u.uFlow.value = (this.u.uFlow.value + ac.speed * 0.35 * dt) % (9 * 37);
    this.mesh.visible = ac.alive && (this.u.uLift.value > 0.03 || this.u.uCone.value > 0.03);
    this.mesh.position.copy(ac.pos); this.mesh.quaternion.copy(ac.quat); this.mesh.updateMatrixWorld();
    this.u.uInv.value.copy(this.mesh.matrixWorld).invert();
    this.u.uSunLocal.value.copy(shared.uSunDir.value).applyQuaternion(ac.quat.clone().invert());
  }

  dispose() { this.pass.volumes.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
