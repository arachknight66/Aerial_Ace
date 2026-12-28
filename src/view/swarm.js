import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared, SKY_FN } from './atmosphere.js';
import { FX_LAYER } from './vapour.js';

// Particles simulated on the graphics card. Two textures hold every particle's
// position and velocity; a shader integrates gravity, drag, buoyancy, wind and
// divergence-free turbulence, and bounces them off the terrain and the sea.

export const SPARK = 0, EMBER = 1, SPRAY = 2, DUST = 3;
const EMITTERS = 24;

export class Swarm {
  constructor(scene, renderer, shore, side = 160) {
    this.renderer = renderer; this.side = side; this.count = side * side; this.next = 0; this.queue = []; this.scene = scene; this.t = 0;
    const target = () => new THREE.WebGLRenderTarget(side, side, { count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.a = target(); this.b = target();
    const vec = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    this.u = { P: { value: null }, V: { value: null }, dt: { value: 0 }, t: { value: 0 }, uShore: { value: shore.t }, uShoreBox: { value: shore.box }, uFrom: { value: vec(EMITTERS) }, uMove: { value: vec(EMITTERS) }, uSpec: { value: vec(EMITTERS) }, uTrail: { value: vec(EMITTERS) }, uCount: { value: 0 } };
    this.sim = new FullScreenQuad(new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: this.u, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; layout(location = 0) out vec4 oP; layout(location = 1) out vec4 oV;
        uniform sampler2D P, V, uShore; uniform vec4 uShoreBox, uFrom[${EMITTERS}], uMove[${EMITTERS}], uSpec[${EMITTERS}], uTrail[${EMITTERS}]; uniform float dt, t; uniform int uCount;
        vec4 hash(float n){ return fract(sin(vec4(n, n + 1.7, n + 3.1, n + 5.9)) * vec4(43758.5453, 22578.145, 19642.349, 31415.926)); }
        float ground(vec2 p){ vec2 q = vec2(p.x - uShoreBox.x, -p.y - uShoreBox.y) * uShoreBox.zw; return max(0.0, texture(uShore, q).r); }
        // Curl of a vector potential has no divergence, so the turbulence swirls without bunching particles up.
        vec3 curl(vec3 p){ p *= 0.11; vec3 a = p + vec3(0.0, t * 0.35, 0.0), b = p * 2.3 + vec3(t * 0.5, 0.0, 0.0);
          return vec3(cos(a.y) - sin(a.z), cos(a.z) - sin(a.x), cos(a.x) - sin(a.y)) + 0.6 * vec3(cos(b.y) - sin(b.z), cos(b.z) - sin(b.x), cos(b.x) - sin(b.y)); }
        void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int id = q.y * ${side} + q.x; vec4 p = texelFetch(P, q, 0), v = texelFetch(V, q, 0);
          for (int i = 0; i < uCount; i++) { int first = int(uSpec[i].x), n = int(uSpec[i].y), k = (id - first + ${this.count}) % ${this.count};
            if (k < n) { vec4 r = hash(float(id) * 0.137 + t * 61.7), s = hash(float(id) * 0.071 + t * 23.1 + 9.0); vec3 dir = normalize(r.xyz * 2.0 - 1.0 + 1e-3);
              p = vec4(uFrom[i].xyz + dir * s.y * 1.5 - uTrail[i].xyz * s.w, uFrom[i].w * (0.45 + 0.75 * r.w)); v = vec4(uMove[i].xyz + dir * uMove[i].w * (0.25 + 0.75 * s.x), uSpec[i].z + 0.05 + 0.9 * s.z); } }
          if (p.w > 0.0) { int kind = int(v.w); float drag = kind == 0 ? 0.7 : kind == 1 ? 1.6 : kind == 2 ? 1.1 : 2.2, fall = kind == 0 ? 9.8 : kind == 1 ? -1.2 : kind == 2 ? 7.5 : 1.0, swirl = kind == 0 ? 4.0 : kind == 1 ? 22.0 : kind == 2 ? 6.0 : 14.0;
            v.xyz += (curl(p.xyz) * swirl + vec3(3.0, 0.0, 1.0) * drag * 0.6 - v.xyz * drag - vec3(0.0, fall, 0.0)) * dt; p.xyz += v.xyz * dt; p.w -= dt;
            float g = ground(p.xz); if (p.y < g && g - p.y < 60.0) { p.y = g + 0.05; v.xyz *= vec3(0.5, -0.38, 0.5); if (kind == 2) p.w = 0.0; } }
          oP = p; oV = v; }`,
    }));
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.PlaneGeometry(1, 1).attributes.position); g.setIndex(new THREE.PlaneGeometry(1, 1).index); g.instanceCount = this.count;
    this.draw = { ...shared, P: { value: null }, V: { value: null } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.draw, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `uniform sampler2D P, V; varying vec2 vQ; varying vec4 vC; ${SKY_FN}
        void main(){ ivec2 q = ivec2(gl_InstanceID % ${side}, gl_InstanceID / ${side}); vec4 p = texelFetch(P, q, 0), v = texelFetch(V, q, 0); vQ = position.xy * 2.0;
          if (p.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec4(0.0); return; }
          int kind = int(v.w); float seed = fract(v.w), d = distance(p.xyz, cameraPosition), fade = smoothstep(0.0, 0.35, p.w) * smoothstep(2.0, 9.0, d);
          float size = kind == 0 ? 0.09 : kind == 1 ? 0.13 : kind == 2 ? (seed < 0.62 ? 0.1 + 0.12 * seed : 0.35 + 1.3 / (0.4 + p.w)) : 1.1; size *= 0.6 + seed; size = max(size, d * 0.0007);
          float speed = length(v.xyz); vec3 along = speed > 0.1 ? v.xyz / speed : vec3(0.0, 1.0, 0.0), view = normalize(cameraPosition - p.xyz), side = normalize(cross(along, view) + 1e-5), up = cross(view, side);
          float stretch = kind == 3 ? 0.0 : min(speed * (kind == 0 ? 0.022 : 0.012), 5.0);
          vec3 w = p.xyz + side * position.x * size + (stretch > size ? along : up) * position.y * (size + stretch); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
          float heat = clamp(p.w * 1.1, 0.0, 1.0); vec3 light = uSunLight * 0.5 + uFill;
          if (kind < 2) vC = vec4(vec3(9.0, 4.2 * heat, 1.3 * heat * heat) * (0.35 + 0.9 * heat) * (0.6 + 0.4 * sin(uTime * 30.0 + seed * 50.0)), 0.0) * fade;
          else vC = vec4(light * (kind == 2 ? vec3(0.95) : vec3(0.36, 0.3, 0.23)), 1.0) * fade * (kind == 2 ? (seed < 0.62 ? 0.55 : 0.085) : 0.22); if (kind == 2) vC.rgb *= seed < 0.62 ? 1.25 : 1.0 + 0.4 * fract(seed * 37.0); }`,
      fragmentShader: `varying vec2 vQ; varying vec4 vC; void main(){ float a = 1.0 - smoothstep(0.35, 1.0, length(vQ)); if (a * max(vC.a, vC.r) < 0.004) discard; gl_FragColor = vC * a;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.layers.set(FX_LAYER);
    scene.add(this.mesh);
  }

  /** Releases `n` particles of one kind from a point, moving with `vel` plus up to `spread` m/s any way. `trail` is how far the source moved this frame, so a fast one leaves a sheet, not clumps. */
  emit(kind, pos, vel, n, spread, life, trail) { if (this.queue.length < 200) this.queue.push([kind, pos.x, pos.y, pos.z, vel.x, vel.y, vel.z, n, spread, life, trail?.x ?? 0, trail?.y ?? 0, trail?.z ?? 0]); }

  update(dt) {
    this.t += dt; if (this.t > 600) this.t -= 600;
    const u = this.u, r = this.renderer, old = r.getRenderTarget(), batch = this.queue.splice(0, EMITTERS);
    batch.forEach(([kind, x, y, z, vx, vy, vz, n, spread, life, tx, ty, tz], i) => {
      u.uFrom.value[i].set(x, y, z, life); u.uMove.value[i].set(vx, vy, vz, spread); u.uSpec.value[i].set(this.next, n, kind, 0); u.uTrail.value[i].set(tx, ty, tz, 0);
      this.next = (this.next + n) % this.count;
    });
    u.uCount.value = batch.length; u.dt.value = Math.min(dt, 0.04); u.t.value = this.t; u.P.value = this.a.textures[0]; u.V.value = this.a.textures[1];
    r.setRenderTarget(this.b); this.sim.render(r); r.setRenderTarget(old);
    [this.a, this.b] = [this.b, this.a];
    this.draw.P.value = this.a.textures[0]; this.draw.V.value = this.a.textures[1];
  }
}
