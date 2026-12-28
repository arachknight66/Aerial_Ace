import * as THREE from 'three';
import { SKY_FN, shared } from './atmosphere.js';
import { FX_LAYER } from './vapour.js';

// Snow, or blown dust, hanging in the air you fly through. A box of flecks wraps
// round the camera for ever; each is drawn as a streak along its motion relative to
// the lens, so at 900 km/h snowflakes become lines, which is what a pilot sees.

const COUNT = 5000, SIZE = 90;
const KINDS = {
  snow: { fall: [1.5, -1.6, 0.6], size: 0.035, tint: [1, 1, 1], alpha: 0.75, share: 1 },
  dust: { fall: [6, 0.2, 2.5], size: 0.03, tint: [0.9, 0.66, 0.42], alpha: 0.35, share: 0.4 },
};

export class Air {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry(), seed = new Float32Array(COUNT * 4);
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    this.drift = new THREE.Vector3(); this.last = new THREE.Vector3(); this.move = new THREE.Vector3();
    this.u = { ...shared, uDrift: { value: this.drift }, uStreak: { value: this.move }, uSize: { value: 0.03 }, uTint: { value: new THREE.Vector4() } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 seed; uniform vec3 uDrift, uStreak; uniform float uSize; varying float vA; varying vec2 vQ;
        void main(){ vec3 p = cameraPosition + mod(seed.xyz * ${SIZE}.0 + uDrift - cameraPosition, ${SIZE}.0) - ${SIZE / 2}.0;
          vec3 a = (viewMatrix * vec4(p, 1.0)).xyz, b = (viewMatrix * vec4(p + uStreak, 1.0)).xyz; float d = -a.z;
          vA = smoothstep(${SIZE / 2}.0, 18.0, length(a)) * smoothstep(4.0, 10.0, d) * smoothstep(0.5, 2.0, -b.z); vQ = position.xy;
          vec2 along = b.xy / max(0.1, -b.z) - a.xy / max(0.1, d); float len = length(along); along = len > 1e-5 ? along / len : vec2(1.0, 0.0);
          float w = uSize * (0.5 + seed.w); vA *= mix(1.0, 0.3, smoothstep(0.0, 0.12, len));
          vec3 q = mix(a, b, position.x); q.xy += (vec2(-along.y, along.x) * position.y + along * (position.x * 2.0 - 1.0)) * w; gl_Position = projectionMatrix * vec4(q, 1.0); }`,
      fragmentShader: `uniform vec4 uTint; varying float vA; varying vec2 vQ; ${SKY_FN}
        void main(){ float e = vQ.x * 2.0 - 1.0, a = vA * uTint.a * (1.0 - vQ.y * vQ.y) * (1.0 - e * e); if (a < 0.01) discard; gl_FragColor = vec4((uFill * 1.1 + uSunLight * 0.35) * uTint.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.layers.set(FX_LAYER); this.mesh.visible = false; scene.add(this.mesh);
  }

  set(kind) {
    const k = this.kind = KINDS[kind]; this.mesh.visible = Boolean(k); if (!k) return;
    this.mesh.geometry.instanceCount = COUNT * k.share; this.u.uSize.value = k.size; this.u.uTint.value.set(...k.tint, k.alpha);
  }

  update(dt, camera) {
    if (!this.kind) return;
    const [x, y, z] = this.kind.fall; this.drift.x += x * dt; this.drift.y += y * dt; this.drift.z += z * dt;
    // Streak: how far a fleck moves past the camera in 1/60 s of shutter.
    this.move.subVectors(this.last, camera.position); this.last.copy(camera.position);
    if (this.move.length() > 60) this.move.set(0, 0, 0); else this.move.multiplyScalar(Math.min(1, 1 / 60 / Math.max(dt, 1e-3))).clampLength(0, 9);
  }
}
