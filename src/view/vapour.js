import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared, SKY_FN } from './atmosphere.js';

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

/** Draws the scene, marches the clouds against its depth, then layers effects on top. */
export class WorldPass extends Pass {
  constructor(scene, camera, noise, { steps, height, samples }) {
    super();
    this.scene = scene; this.camera = camera; this.rows = height; this.volumes = new THREE.Scene();
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.cloudRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.u = { ...shared, uDepth: { value: this.rt.depthTexture }, uNoise: { value: noise }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector2() } };
    this.march = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: this.u, depthTest: false, depthWrite: false, vertexShader: QUAD,
      fragmentShader: `precision highp sampler3D; varying vec2 vUv; uniform sampler2D uDepth; uniform sampler3D uNoise; uniform mat4 uInvProj, uCamWorld; uniform vec3 uCam; ${SKY_FN} ${PHASE}
        const float LO = 2250.0, HI = 3650.0;
        float density(vec3 p, bool fine) {
          float h = (p.y - LO) / (HI - LO); if (h <= 0.0 || h >= 1.0) return 0.0;
          float cover = smoothstep(0.42, 0.82, coverage(p.xz)); if (cover <= 0.01) return 0.0;
          float shape = smoothstep(0.0, 0.09, h) * smoothstep(1.0, 0.25 + 0.5 * cover, h);   // flat base, domed top
          vec3 q = p + vec3(uTime * 9.0, 0.0, 0.0);
          float d = texture(uNoise, q / 3100.0).r - (1.0 - cover * shape) * 0.72 - 0.1;
          if (d <= 0.0) return 0.0;
          if (fine) d -= texture(uNoise, q / 640.0).g * 0.16 * (1.0 - d) + texture(uNoise, q / 173.0).g * 0.055;
          return clamp(d * 3.4, 0.0, 1.0);
        }
        float sunlight(vec3 p) { float s = 0.0, l = 55.0; for (int i = 0; i < 5; i++) { p += uSunDir * l; s += density(p, false) * l; l *= 1.75; } return s; }
        void main(){
          float z = texture2D(uDepth, vUv).r; vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); v.xyz /= v.w;
          vec4 far = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize(mat3(uCamWorld) * (far.xyz / far.w));
          float limit = z >= 0.99999 ? 1e9 : length(v.xyz);
          float a = (LO - uCam.y) / d.y, b = (HI - uCam.y) / d.y, t0 = min(a, b), t1 = max(a, b);
          if (abs(d.y) < 1e-4) { bool inside = uCam.y > LO && uCam.y < HI; t0 = inside ? 0.0 : 1e9; t1 = 1e9; }
          t0 = max(t0, 0.0); t1 = min(min(t1, limit), min(t0 + 11000.0, 34000.0));
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); if (t1 <= t0) return;
          float dt = max(38.0, (t1 - t0) / float(${steps})), jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float t = t0 + dt * jitter, T = 1.0, mu = dot(d, uSunDir), mean = 0.0, wsum = 0.0; vec3 L = vec3(0.0);
          float phase = mix(hg(mu, 0.72), hg(mu, -0.2), 0.45) * 12.566;
          for (int i = 0; i < ${steps}; i++) { if (t > t1 || T < 0.015) break; vec3 p = uCam + d * t; float s = density(p, true);
            if (s > 0.004) {
              float ext = s * 0.011, tau = sunlight(p) * 0.011, h = (p.y - LO) / (HI - LO);
              // Beer term plus a softer octave standing in for multiple scattering.
              float direct = exp(-tau) * 0.8 + exp(-tau * 0.22) * 0.32, powder = 1.0 - 0.6 * exp(-s * 5.0);
              vec3 S = uSunLight * direct * powder * (0.35 + 0.65 * phase) + (uZenith * 0.5 + uFill * 0.45) * (0.4 + 0.6 * h);
              float e = exp(-ext * dt), w = T * (1.0 - e); L += S * w; mean += t * w; wsum += w; T *= e;
            } t += dt; }
          if (wsum > 0.0) L = aerial(L / wsum, uCam + d * (mean / wsum), uCam) * wsum;
          float fade = smoothstep(34000.0, 20000.0, t0); gl_FragColor = vec4(L * fade, mix(1.0, T, fade));
        }`,
    }));
    this.compose = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { uScene: { value: this.rt.texture }, uDepth: this.u.uDepth, uCloud: { value: this.cloudRT.texture }, uPx: { value: new THREE.Vector2() } },
      depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true, vertexShader: QUAD,
      fragmentShader: `varying vec2 vUv; uniform sampler2D uScene, uDepth, uCloud; uniform vec2 uPx;
        float far(float z){ return step(0.9999, z); }
        void main(){ float z = texture2D(uDepth, vUv).r, me = 1.0 / max(1e-6, 1.0 - z); vec4 c = vec4(0.0); float w = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { // depth-aware blur removes the march's dither
            vec2 q = vUv + vec2(x, y) * uPx * 1.1; float k = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / (0.02 + abs(1.0 / max(1e-6, 1.0 - texture2D(uDepth, q).r) - me) / me);
            c += texture2D(uCloud, q) * k; w += k; }
          c /= w; gl_FragColor = vec4(texture2D(uScene, vUv).rgb * c.a + c.rgb, 1.0); gl_FragDepth = z; }`,
    }));
  }

  setSize(w, h) {
    this.rt.setSize(w, h); this.u.uSize.value.set(w, h);
    const rows = Math.min(this.rows, Math.round(h / 2)), cols = Math.round(rows * w / h);
    this.cloudRT.setSize(cols, rows); this.compose.material.uniforms.uPx.value.set(1 / cols, 1 / rows);
  }

  render(renderer, writeBuffer) {
    const cam = this.camera;
    this.u.uInvProj.value.copy(cam.projectionMatrixInverse); this.u.uCamWorld.value.copy(cam.matrixWorld); this.u.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    cam.layers.set(0); renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(this.scene, cam);
    renderer.setRenderTarget(this.cloudRT); this.march.render(renderer);
    renderer.setRenderTarget(writeBuffer); renderer.clear(); this.compose.render(renderer);
    const auto = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate; renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
    renderer.render(this.volumes, cam);
    cam.layers.set(FX_LAYER); renderer.render(this.scene, cam);
    renderer.autoClear = auto; renderer.shadowMap.autoUpdate = shadows; cam.layers.enableAll();
  }

  dispose() { this.rt.depthTexture.dispose(); this.rt.dispose(); this.cloudRT.dispose(); this.march.dispose(); this.compose.dispose(); }
}

const HALF = new THREE.Vector3(9.5, 5, 13);

/**
 * Condensation around one jet, marched in its own frame. Air expanding over a
 * loaded wing cools below its dew point; near Mach 1 the same happens in a cone
 * that ends sharply at the shock.
 */
export class JetVapour {
  constructor(pass) {
    this.pass = pass;
    this.u = { ...pass.u, uLift: { value: 0 }, uCone: { value: 0 }, uFlow: { value: 0 }, uInv: { value: new THREE.Matrix4() }, uSunLocal: { value: new THREE.Vector3() } };
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(HALF.x * 2, HALF.y * 2, HALF.z * 2), new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: 'varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `precision highp sampler3D; varying vec3 vL; uniform sampler2D uDepth; uniform sampler3D uNoise; uniform mat4 uInvProj, uInv; uniform vec3 uCam, uSunLocal; uniform vec2 uSize; uniform float uLift, uCone, uFlow; ${SKY_FN} ${PHASE}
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
            float s = (p.z + 3.6) / 5.4, r = length(vec2(p.x * 0.72, p.y)), R = 0.9 + 3.3 * pow(clamp(s, 0.0, 1.0), 0.8);
            d += uCone * smoothstep(0.0, 0.25, s) * smoothstep(1.0, 0.965, s) * exp(-pow((r - R) / (0.32 + 0.5 * s), 2.0)) * (0.55 + 0.8 * n) * 1.5;
          }
          return d;
        }
        void main(){
          vec3 o = (uInv * vec4(uCam, 1.0)).xyz, ray = vL - o; float unit = 1.0 / length(ray); vec3 dir = ray * unit, inv = 1.0 / dir;
          vec3 a = (-B - o) * inv, b = (B - o) * inv, lo = min(a, b), hi = max(a, b); float t0 = max(max(lo.x, lo.y), max(lo.z, 0.0)), t1 = min(hi.x, min(hi.y, hi.z));
          vec2 uv = gl_FragCoord.xy / uSize; vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(uDepth, uv).r * 2.0 - 1.0, 1.0);
          t1 = min(t1, length(v.xyz / v.w) * length(mat3(uInv) * vec3(1.0, 0.0, 0.0))); if (t1 <= t0) discard;
          float dt = (t1 - t0) / 40.0, t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), T = 1.0; vec3 L = vec3(0.0);
          float phase = 0.45 + 0.55 * min(3.0, hg(dot(dir, uSunLocal), 0.55) * 12.566);
          for (int i = 0; i < 40; i++) { vec3 p = o + dir * t; float s = density(p);
            if (s > 0.01) { float tau = (density(p + uSunLocal * 0.45) + density(p + uSunLocal * 1.1)) * 0.6; float e = exp(-s * 0.75 * dt), w = T * (1.0 - e);
              L += w * (uSunLight * exp(-tau) * phase + uFill * 0.9 + uHorizon * 0.12); T *= e; if (T < 0.02) break; } t += dt; }
          gl_FragColor = vec4(L, 1.0 - T); }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false;
    pass.volumes.add(this.mesh);
  }

  update(ac, dt, scale) {
    const humid = Math.exp(-Math.max(0, ac.pos.y - 200) / 2600), ease = 1 - Math.exp(-dt * 5);
    const lift = Math.min(1, Math.max(0, (Math.abs(ac.load) - 4.6) / 3.6)) * (0.45 + 0.55 * humid);
    const cone = Math.exp(-(((ac.mach - 0.97) / 0.028) ** 2)) * humid * (ac.controls.burner ? 1 : 0.5);
    this.u.uLift.value += (lift - this.u.uLift.value) * ease; this.u.uCone.value += (cone - this.u.uCone.value) * ease;
    this.u.uFlow.value = (this.u.uFlow.value + ac.speed * 0.35 * dt) % (9 * 37);
    this.mesh.visible = ac.alive && (this.u.uLift.value > 0.03 || this.u.uCone.value > 0.03);
    this.mesh.position.copy(ac.pos); this.mesh.quaternion.copy(ac.quat); this.mesh.scale.setScalar(scale); this.mesh.updateMatrixWorld();
    this.u.uInv.value.copy(this.mesh.matrixWorld).invert();
    this.u.uSunLocal.value.copy(shared.uSunDir.value).applyQuaternion(ac.quat.clone().invert());
  }

  dispose() { this.pass.volumes.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
