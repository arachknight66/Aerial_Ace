import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared } from './atmosphere.js';

const QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const quad = (uniforms, fragmentShader) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD, fragmentShader, depthTest: false, depthWrite: false }));
export const MOVERS = 6;

/**
 * Motion blur from true motion. Each pixel's world position is projected through last
 * frame's camera to find how far it moved while the shutter was open. Pixels on an
 * aircraft use that aircraft's motion too, so the jet you follow stays sharp while the ground streaks.
 */
export class MotionBlurPass extends Pass {
  constructor(world, taps) {
    super(); this.world = world; this.last = new THREE.Matrix4(); this.primed = false;
    this.u = {
      uImage: { value: null }, uDepth: world.u.uDepth, uInvVP: { value: new THREE.Matrix4() }, uLast: { value: this.last }, uShutter: { value: 0 },
      uMover: { value: Array.from({ length: MOVERS }, () => new THREE.Vector4(0, -1e6, 0, 0)) }, uMoverLast: { value: Array.from({ length: MOVERS }, () => new THREE.Matrix4()) },
    };
    this.quad = quad(this.u, `varying vec2 vUv; uniform sampler2D uImage, uDepth; uniform mat4 uInvVP, uLast, uMoverLast[${MOVERS}]; uniform vec4 uMover[${MOVERS}]; uniform float uShutter;
      vec2 motion(vec2 uv, out float mine){ float z = texture2D(uDepth, uv).r; vec4 p = uInvVP * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0); p /= p.w; mine = -1.0;
        for (int i = 0; i < ${MOVERS}; i++) if (distance(p.xyz, uMover[i].xyz) < uMover[i].w) { p = uMoverLast[i] * p; mine = float(i); break; }
        vec4 c = uLast * p; return c.w <= 0.0 ? vec2(0.0) : (uv - (c.xy / c.w * 0.5 + 0.5)) * uShutter; }
      void main(){ float me; vec2 v = motion(vUv, me); float len = length(v); if (len > 0.045) v *= 0.045 / len;
        vec3 c = texture2D(uImage, vUv).rgb; if (len < 0.0006) { gl_FragColor = vec4(c, 1.0); return; }
        float j = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5, w = 1.0;
        for (int i = 0; i < ${taps}; i++) { vec2 q = vUv + v * ((float(i) + 0.5 + j) / float(${taps}) - 0.5); float who; motion(q, who);
          float k = who == me ? 1.0 : 0.0; c += min(texture2D(uImage, q).rgb, vec3(40.0)) * k; w += k; }
        gl_FragColor = vec4(c / w, 1.0); }`);
  }

  /** `movers`: [{ matrix, last, radius }], nearest first. */
  prepare(camera, movers, dt) {
    this.now = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.u.uInvVP.value.copy(this.now).invert();
    this.u.uShutter.value = this.primed ? Math.min(1, 0.011 / Math.max(dt, 0.004)) : 0; // about 1/90 s, whatever the frame rate
    for (let i = 0; i < MOVERS; i++) {
      const m = movers[i], at = this.u.uMover.value[i];
      if (m) { at.setFromMatrixPosition(m.matrix); at.w = m.radius; this.u.uMoverLast.value[i].copy(m.matrix).invert().premultiply(m.last); } else at.set(0, -1e6, 0, 0);
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    this.u.uImage.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    this.last.copy(this.now); this.primed = true;
  }

  dispose() { this.quad.material.dispose(); this.quad.dispose(); }
}

/**
 * An anamorphic lens: cylindrical glass squeezes the picture sideways, so bright
 * points smear into long blue horizontal streaks and out-of-focus ghosts turn oval.
 * Also draws sunbeams spreading round whatever stands in front of the sun.
 */
export class LensPass extends Pass {
  constructor(world) {
    super(); this.world = world;
    const rt = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.bright = rt(); this.streakA = rt(); this.streakB = rt(); this.beams = rt();
    const past = { value: world.past.texture };
    this.threshold = { value: 1 }; this.gain = { value: 0.5 };
    this.pick = quad({ uPast: past, uKnee: this.threshold, uPx: { value: new THREE.Vector2() } }, `varying vec2 vUv; uniform sampler2D uPast; uniform vec2 uPx; uniform float uKnee;
      void main(){ vec3 sum = vec3(0.0); for (int i = 0; i < 8; i++) { vec3 c = min(texture2D(uPast, vUv + vec2((float(i) - 3.5) / 8.0, 0.0) * uPx).rgb, vec3(30.0)); float l = max(c.r, max(c.g, c.b)); sum += c * smoothstep(4.0, 11.0, l * uKnee); } gl_FragColor = vec4(sum / 8.0, 1.0); }`);
    this.smear = quad({ uImage: { value: null }, uStep: { value: 0 } }, `varying vec2 vUv; uniform sampler2D uImage; uniform float uStep;
      void main(){ vec3 c = vec3(0.0); float w = 0.0; for (int i = -8; i <= 8; i++) { float k = exp(-abs(float(i)) * 0.32); c += texture2D(uImage, vUv + vec2(float(i) * uStep, 0.0)).rgb * k; w += k; } gl_FragColor = vec4(c / w, 1.0); }`);
    this.sun = { value: new THREE.Vector3() };
    this.shine = quad({ uPast: past, uSun: this.sun, uTint: shared.uSunColor }, `varying vec2 vUv; uniform sampler2D uPast; uniform vec3 uSun, uTint;
      void main(){ if (uSun.z <= 0.0) { gl_FragColor = vec4(0.0); return; } vec2 step = (uSun.xy - vUv) / 40.0 * 0.92, q = vUv + step * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))); float sum = 0.0, k = 1.0;
        for (int i = 0; i < 40; i++) { vec4 c = texture2D(uPast, q); vec2 e = (q - uSun.xy) * vec2(1.78, 1.0); sum += (c.a > 60000.0 ? 1.0 : 0.0) * min(dot(c.rgb, vec3(0.33)), 2.5) * exp(-dot(e, e) * 14.0) * k; k *= 0.965; q += step; }
        gl_FragColor = vec4(uTint * sum / 40.0 * uSun.z, 1.0); }`);
    this.mix = quad({ uImage: { value: null }, uStreak: { value: null }, uBright: { value: this.bright.texture }, uBeams: { value: this.beams.texture }, uSun: this.sun, uGain: this.gain }, `varying vec2 vUv; uniform sampler2D uImage, uStreak, uBright, uBeams; uniform vec3 uSun; uniform float uGain;
      vec3 ghost(vec2 uv, float s){ vec2 q = (0.5 - uv) * s + 0.5; vec2 e = smoothstep(vec2(0.0), vec2(0.25), q) * smoothstep(vec2(0.0), vec2(0.25), 1.0 - q); return max(texture2D(uBright, q).rgb - 3.0, 0.0) * e.x * e.y; }
      void main(){ vec2 d = vUv - 0.5; float r2 = dot(d, d);
        vec3 c = vec3(texture2D(uImage, vUv - d * r2 * 0.006).r, texture2D(uImage, vUv).g, texture2D(uImage, vUv + d * r2 * 0.006).b);
        vec2 row = vec2(0.0, 1.0 / float(textureSize(uStreak, 0).y)); vec3 streak = (texture2D(uStreak, vUv).rgb * 2.0 + texture2D(uStreak, vUv + row).rgb + texture2D(uStreak, vUv - row).rgb) * 0.25; c += streak / (1.0 + dot(streak, vec3(0.5))) * vec3(0.3, 0.52, 1.0) * 0.62 * uGain;
        c += uGain * (ghost(vUv, 1.6) * vec3(0.02, 0.035, 0.025) + ghost(vUv, 0.7) * vec3(0.03, 0.05, 0.11) + ghost(vUv, -0.55) * vec3(0.07, 0.04, 0.03));
        c += texture2D(uBeams, vUv).rgb * 0.16 * uGain;
        gl_FragColor = vec4(c * (1.0 - r2 * 0.42), 1.0); }`);
  }

  setSize(w, h) {
    this.bright.setSize(Math.ceil(w / 16), Math.ceil(h / 4)); this.streakA.setSize(Math.ceil(w / 16), Math.ceil(h / 4)); this.streakB.setSize(Math.ceil(w / 16), Math.ceil(h / 4));
    this.beams.setSize(Math.ceil(w / 4), Math.ceil(h / 4)); this.pick.material.uniforms.uPx.value.set(16 / w, 4 / h);
  }

  render(renderer, writeBuffer, readBuffer) {
    const cam = this.world.camera, s = this.sun.value, draw = (q, t) => { renderer.setRenderTarget(t); q.render(renderer); };
    const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld).addScaledVector(shared.uSunDir.value, 1e4).project(cam);
    s.set(p.x / 2 + 0.5, p.y / 2 + 0.5, p.z < 1 ? Math.max(0, 1 - Math.max(0, Math.max(Math.abs(p.x), Math.abs(p.y)) - 0.9) / 0.9) : 0);
    draw(this.pick, this.bright); draw(this.shine, this.beams);
    const u = this.smear.material.uniforms, w = 1 / this.bright.width;
    u.uImage.value = this.bright.texture; u.uStep.value = w; draw(this.smear, this.streakA);
    u.uImage.value = this.streakA.texture; u.uStep.value = w * 3.2; draw(this.smear, this.streakB);
    this.mix.material.uniforms.uImage.value = readBuffer.texture; this.mix.material.uniforms.uStreak.value = this.streakB.texture;
    draw(this.mix, this.renderToScreen ? null : writeBuffer);
  }

  dispose() { for (const t of [this.bright, this.streakA, this.streakB, this.beams]) t.dispose(); for (const q of [this.pick, this.smear, this.shine, this.mix]) { q.material.dispose(); q.dispose(); } }
}
