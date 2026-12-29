import * as THREE from 'three';
import { FX_LAYER } from './vapour.js';

const MAX = 6000;
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

/**
 * One pooled draw call for all smoke and fire. With premultiplied alpha a
 * particle with alpha 0 is purely additive, so flame and soot share a batch.
 */
export class Particles {
  constructor(scene) {
    this.n = 0;
    this.p = Array.from({ length: MAX }, () => ({ life: 0 }));
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.rot = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('ipos', this.pos); g.setAttribute('icol', this.col); g.setAttribute('irot', this.rot);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 ipos, icol; attribute float irot; varying vec4 vC; varying vec2 vUv; varying float vR;
        void main(){ vC = icol * smoothstep(2.0, 5.0 + ipos.w * 0.9, distance(ipos.xyz, cameraPosition)); vUv = uv; vR = irot; vec4 mv = viewMatrix * vec4(ipos.xyz, 1.0);
          float c = cos(irot), s = sin(irot); mv.xy += mat2(c, s, -s, c) * position.xy * ipos.w; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec4 vC; varying vec2 vUv; varying float vR;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ vec2 q = vUv - 0.5; float r = length(q) * 2.0; float e = n(vUv*4.0 + vR*7.0)*0.6 + n(vUv*9.0 - vR*3.0)*0.4;
          float a = smoothstep(1.0, 0.15, r + (e - 0.5) * 0.7) ; if (a < 0.01) discard;
          gl_FragColor = vec4(vC.rgb * a, vC.a * a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    this.mesh.layers.set(FX_LAYER);
    scene.add(this.mesh);
  }

  /** fire: 0 = opaque smoke, 1 = pure light. Colours are linear RGB. */
  add(pos, vel, { life, size, grow = 0, color, alpha = 1, fire = 0, drag = 0.6, rise = 0 }) {
    const p = this.p[this.n = (this.n + 1) % MAX];
    p.x = pos.x; p.y = pos.y; p.z = pos.z; p.vx = vel.x; p.vy = vel.y; p.vz = vel.z;
    p.life = p.max = life; p.size = size; p.grow = grow; p.r = color[0]; p.g = color[1]; p.b = color[2];
    p.a = alpha; p.fire = fire; p.drag = drag; p.rise = rise; p.rot = Math.random() * 6.28; p.spin = rnd(0.6);
  }

  update(dt, ambient) {
    let k = 0;
    const P = this.pos.array, C = this.col.array, R = this.rot.array;
    // Walk oldest to newest so fresh fire draws over old smoke.
    for (let i = 1; i <= MAX; i++) {
      const p = this.p[(this.n + i) % MAX];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;
      const f = 1 - p.drag * dt;
      p.vx *= f; p.vy = p.vy * f + p.rise * dt; p.vz *= f;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.size += p.grow * dt; p.rot += p.spin * dt;
      const t = p.life / p.max, fade = Math.min(1, (1 - t) * 12) * Math.min(1, t * 1.6), a = p.a * fade;
      P[k * 4] = p.x; P[k * 4 + 1] = p.y; P[k * 4 + 2] = p.z; P[k * 4 + 3] = p.size;
      const lr = p.fire + (1 - p.fire) * ambient.r, lg = p.fire + (1 - p.fire) * ambient.g, lb = p.fire + (1 - p.fire) * ambient.b;
      const cool = p.fire ? t : 1; // black-body-ish: flame reddens as it cools
      C[k * 4] = p.r * lr * a; C[k * 4 + 1] = p.g * lg * a * (0.35 + 0.65 * cool); C[k * 4 + 2] = p.b * lb * a * (0.15 + 0.85 * cool); C[k * 4 + 3] = a * (1 - p.fire);
      R[k] = p.rot; k++;
    }
    this.mesh.geometry.instanceCount = k;
    for (const at of [this.pos, this.col, this.rot]) { at.clearUpdateRanges(); at.addUpdateRange(0, k * at.itemSize); at.needsUpdate = true; }
  }

  /** `close` tames blasts right beside the camera so they never white out the screen. */
  explosion(pos, size = 1, ground = false, close = false) {
    if (close) size *= 0.45;
    const v = new THREE.Vector3();
    const V = (s, up = 0) => v.set(rnd(s), rnd(s) + up, rnd(s));
    const zero = new THREE.Vector3();
    if (!close) this.add(pos, zero, { life: 0.16, size: 34 * size, grow: 130, color: [2.6, 1.9, 1.2], fire: 1 });
    for (let i = 0; i < 16 * size; i++) this.add(pos, V(26 * size, ground ? 17 : 0), { life: 0.5 + Math.random() * 0.7, size: 6 * size, grow: 14 * size, color: [2.4, 0.95, 0.26], fire: 1, drag: 2 });
    for (let i = 0; i < 18 * size; i++) this.add(pos, V(15 * size, ground ? 15 : 3), { life: 2 + Math.random() * 3.5, size: 8 * size, grow: 6.5 * size, color: [0.1, 0.09, 0.085], alpha: 0.85, drag: 1.1, rise: 4 });
    for (let i = 0; i < (close ? 7 : 22); i++) this.add(pos, V(130, ground ? 70 : 10), { life: 0.6 + Math.random() * 1.1, size: 1.3, color: [6, 3, 1], fire: 1, drag: 0.5, rise: -30 });
  }
}

/** Camera-facing ribbon for wingtip vortices. */
export class Ribbon {
  constructor(scene, { length = 44, width = 0.2 } = {}) {
    this.scene = scene; this.length = length; this.width = width; this.pts = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(length * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(length * 2), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('edge', new THREE.BufferAttribute(Float32Array.from({ length: length * 2 }, (_, i) => (i % 2 ? 1 : -1)), 1));
    const idx = [];
    for (let i = 0; i < length - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'attribute float alpha, edge; varying float vA, vE; void main(){ vE = edge; vA = alpha * smoothstep(20.0, 110.0, distance(position, cameraPosition)); gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying float vA, vE; void main(){ gl_FragColor = vec4(vec3(0.95), vA * (1.0 - vE * vE)); // a thin core with soft sides
          #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(FX_LAYER);
    scene.add(this.mesh);
  }

  update(dt, point, strength, camera) {
    for (const p of this.pts) p.age += dt;
    this.pts.unshift({ v: point.clone(), s: strength, age: 0 });
    if (this.pts.length > this.length) this.pts.pop();
    const P = this.mesh.geometry.attributes.position, A = this.mesh.geometry.attributes.alpha;
    const dir = new THREE.Vector3(), side = new THREE.Vector3(), view = new THREE.Vector3();
    for (let i = 0; i < this.length; i++) {
      const p = this.pts[Math.min(i, this.pts.length - 1)], q = this.pts[Math.min(i + 1, this.pts.length - 1)];
      dir.subVectors(p.v, q.v); view.subVectors(camera.position, p.v);
      side.crossVectors(dir, view).setLength(this.width * (0.5 + p.age * 1.2) || 0);
      if (!Number.isFinite(side.x)) side.set(0, 0, 0);
      P.setXYZ(i * 2, p.v.x + side.x, p.v.y + side.y, p.v.z + side.z);
      P.setXYZ(i * 2 + 1, p.v.x - side.x, p.v.y - side.y, p.v.z - side.z);
      const a = p.s * Math.max(0, 1 - p.age / 0.8) * (i ? 1 : 0.3);
      A.setX(i * 2, a); A.setX(i * 2 + 1, a);
    }
    P.needsUpdate = A.needsUpdate = true;
  }

  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
