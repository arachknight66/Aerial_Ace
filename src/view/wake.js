import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared } from './atmosphere.js';

// Disturbances on the sea. A square of water around the camera carries its own height
// field, stepped with the wave equation h'' = c^2 lap(h), plus a foam density that
// decays. Anything that touches the water is drawn in as a line segment, since a jet
// covers several cells a frame. The square wraps like a torus, so it follows the
// camera without copying: a cell is wiped when it comes round to stand for new water.

const N = 768, MARKS = 12, REACH = N; // one cell is a metre

export class Wake {
  constructor(renderer) {
    this.renderer = renderer; this.marks = []; this.idle = 99; this.now = new THREE.Vector2(); this.clean = true;
    const target = () => new THREE.WebGLRenderTarget(N, N, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.a = target(); this.b = target();
    const vec = () => Array.from({ length: MARKS }, () => new THREE.Vector4());
    this.u = { P: { value: null }, uNow: { value: new THREE.Vector2() }, uWas: { value: new THREE.Vector2(1e6, 1e6) }, dt: { value: 0 }, uLine: { value: vec() }, uInk: { value: vec() }, uCount: { value: 0 } };
    this.sim = new FullScreenQuad(new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: this.u, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; layout(location = 0) out vec4 o; uniform sampler2D P; uniform vec2 uNow, uWas; uniform float dt; uniform int uCount; uniform vec4 uLine[${MARKS}], uInk[${MARKS}];
        vec4 at(ivec2 q){ return texelFetch(P, (q + ${N}) % ${N}, 0); }
        void main(){ ivec2 q = ivec2(gl_FragCoord.xy); vec2 cell = gl_FragCoord.xy, w = cell + ${REACH}.0 * round((uNow - cell) / ${REACH}.0), was = cell + ${REACH}.0 * round((uWas - cell) / ${REACH}.0);
          vec4 s = vec4(0.0);
          if (distance(w, was) < 1.0) { s = at(q); vec4 e = at(q + ivec2(1, 0)), f = at(q - ivec2(1, 0)), g = at(q + ivec2(0, 1)), h = at(q - ivec2(0, 1)), sum = e + f + g + h;
            s.y += (30.0 * (sum.x - 4.0 * s.x) + 1.5 * (sum.y - 4.0 * s.y)) * dt; s.y *= exp(-0.2 * dt); s.x = (s.x + s.y * dt) * exp(-0.05 * dt);
            s.z = mix(s.z, sum.z * 0.25, 0.6 * dt) * exp(-dt / 11.0); }
          for (int i = 0; i < uCount; i++) { vec2 a = uLine[i].xy, ab = uLine[i].zw - a; float l = max(dot(ab, ab), 1e-4), d = distance(w, a + ab * clamp(dot(w - a, ab) / l, 0.0, 1.0)), r = uInk[i].x, k = d * d / (r * r);
            s.x += uInk[i].y * (1.4 * k - 1.0) * exp(-k); s.z = max(s.z, uInk[i].z * (1.0 - smoothstep(0.4, 1.5, d / r))); }
          vec2 off = abs(w - uNow) / ${REACH / 2}.0; float edge = 1.0 - smoothstep(0.9, 0.99, max(off.x, off.y));
          o = vec4(clamp(s.x, -1.8, 1.8) * edge, clamp(s.y, -30.0, 30.0) * edge, s.z * edge, 1.0); }`,
    }));
  }

  /** Something moved through the water from a to b: `radius` m wide, pushing it down `dig` m and leaving `foam` (0 to 1). */
  mark(a, b, radius, dig, foam) { if (this.marks.length < 60) this.marks.push([a.x, a.z, b.x, b.z, radius, dig, foam]); this.idle = 0; }

  update(dt, camera) {
    this.idle += dt;
    const on = this.idle < 25; shared.uWakeOn.value = on ? 1 : 0;
    if (!on) { this.marks.length = 0; if (!this.clean) { this.clean = true; this.u.uWas.value.set(1e6, 1e6); } return; }
    this.clean = false;
    const r = this.renderer, old = r.getRenderTarget(), u = this.u, batch = this.marks.splice(0, MARKS);
    batch.forEach((m, i) => { u.uLine.value[i].set(m[0], m[1], m[2], m[3]); u.uInk.value[i].set(m[4], m[5], m[6], 0); });
    u.uCount.value = batch.length; u.uNow.value.set(camera.position.x, camera.position.z); u.dt.value = Math.min(dt, 0.033); u.P.value = this.a.texture;
    r.setRenderTarget(this.b); this.sim.render(r); r.setRenderTarget(old);
    [this.a, this.b] = [this.b, this.a]; u.uWas.value.copy(u.uNow.value);
    shared.uWake.value = this.a.texture; shared.uWakeAt.value.copy(u.uNow.value);
  }

  forget() { this.marks.length = 0; this.idle = 99; }
}

export const WAKE_FN = /* glsl */`
  uniform sampler2D uWake; uniform vec2 uWakeAt; uniform float uWakeOn;
  /** Height of the disturbed water (x) and foam (z); nothing outside the simulated square. */
  vec4 wakeAt(vec2 p) { vec2 e = abs(p - uWakeAt); return uWakeOn > 0.5 && max(e.x, e.y) < ${(REACH / 2).toFixed(1)} ? texture2D(uWake, p / ${REACH}.0) : vec4(0.0); }`;
