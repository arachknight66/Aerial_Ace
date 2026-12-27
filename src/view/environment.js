import * as THREE from 'three';
import { aerialMaterial, shared, SKY_FN } from './atmosphere.js';
import { surfaces, TRIPLANAR } from './pbr.js';
import { Ocean } from './ocean.js';
import { Foliage } from './foliage.js';
import { heightAt, noise, smoothstep, AIRFIELD, CORRIDOR_END } from '../sim/terrain.js';

// The sortie starts before sunrise and ends in full daylight, so the light tells
// you how far through you are.
const LIGHT = [
  { t: 0.0, zenith: 0x14264a, horizon: 0xe08a5b, sun: 0xff9a52, power: 2.4, fill: 0x6d7fae, fillPower: 1.5, elevation: 5, fog: 0.000062 },
  { t: 0.2, zenith: 0x244a7a, horizon: 0xf0b27c, sun: 0xffb673, power: 3.2, fill: 0x8195bd, fillPower: 1.4, elevation: 11, fog: 0.000068 },
  { t: 0.42, zenith: 0x2b66a3, horizon: 0xdcd6c4, sun: 0xffe2b8, power: 3.7, fill: 0x9db2cf, fillPower: 1.3, elevation: 21, fog: 0.00006 },
  { t: 0.68, zenith: 0x4d7391, horizon: 0xb9c6cc, sun: 0xfff0dc, power: 2.9, fill: 0xa9bac6, fillPower: 1.6, elevation: 30, fog: 0.000082 },
  { t: 0.85, zenith: 0x2264ac, horizon: 0xd3dfe2, sun: 0xfff4e2, power: 3.8, fill: 0xa6bdd6, fillPower: 1.4, elevation: 36, fog: 0.00006 },
].map((k) => ({ ...k, zenith: new THREE.Color(k.zenith), horizon: new THREE.Color(k.horizon), sun: new THREE.Color(k.sun), fill: new THREE.Color(k.fill) }));

const TILE = 2000;
const LODS = [{ d: 1, n: 100 }, { d: 2, n: 50 }, { d: 4, n: 26 }, { d: 99, n: 12 }];
const indexCache = new Map();

function gridIndex(n) {
  if (indexCache.has(n)) return indexCache.get(n);
  const idx = [], w = n + 3; // one ring of skirt vertices hides cracks between LODs
  for (let j = 0; j < n + 2; j++) for (let i = 0; i < n + 2; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const attr = new THREE.BufferAttribute(new Uint16Array(idx), 1);
  indexCache.set(n, attr);
  return attr;
}

const C = (h) => new THREE.Color(h);
const PAL = { sand: C(0x8f8468), moss: C(0x5d6137), rust: C(0x8a5a30), pine: C(0x3a4230), rock: C(0x5b5a5c), darkRock: C(0x55565b), snow: C(0xe9eef2), concrete: C(0x6e6d68) };
const col = new THREE.Color();

function groundColor(x, z, h, ny) {
  const n1 = noise(x / 420 + 7, z / 420), n2 = noise(x / 90, z / 90 + 5);
  col.copy(PAL.moss).lerp(PAL.rust, smoothstep(0.45, 0.8, n1 * 0.65 + n2 * 0.35));
  col.lerp(PAL.pine, smoothstep(0.52, 0.7, noise(x / 640 + 50, z / 640)) * 0.75);
  col.lerp(PAL.sand, 1 - smoothstep(2, 16, h));
  col.lerp(PAL.rock, smoothstep(300, 800, h + n1 * 250) * 0.7);
  col.lerp(PAL.darkRock, 1 - smoothstep(0.62, 0.84, ny + (n2 - 0.5) * 0.12));
  col.lerp(PAL.snow, smoothstep(620, 900, h + (n1 - 0.5) * 420 + (n2 - 0.5) * 120) * smoothstep(0.55, 0.78, ny));
  const px = Math.abs(x - AIRFIELD.x - 900), ps = Math.abs(-z - AIRFIELD.s);
  if (px < AIRFIELD.halfWidth && ps < AIRFIELD.halfLength) col.lerp(PAL.concrete, 0.45);
  return col;
}

/** Builds one terrain tile as a generator so the work spreads across frames. */
function* buildTile(tx, tz, n) {
  const step = TILE / n, w = n + 3, x0 = tx * TILE, z0 = tz * TILE;
  const H = new Float32Array(w * w);
  for (let j = 0; j < w; j++) {
    for (let i = 0; i < w; i++) H[j * w + i] = heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);
    if (j % 4 === 3) yield;
  }
  const pos = new Float32Array(w * w * 3), nor = new Float32Array(w * w * 3), color = new Float32Array(w * w * 3);
  const clampI = (v) => Math.min(n + 1, Math.max(1, v));
  for (let j = 0; j < w; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i, ci = clampI(i), cj = clampI(j), src = cj * w + ci;
      const skirt = i !== ci || j !== cj;
      const gx = (H[src + 1] - H[src - 1]) / (2 * step), gz = (H[src + w] - H[src - w]) / (2 * step);
      const inv = 1 / Math.hypot(gx, 1, gz);
      const x = x0 + (ci - 1) * step, z = z0 + (cj - 1) * step;
      pos.set([x - x0, H[src] - (skirt ? step * 1.2 + 10 : 0), z - z0], k * 3);
      nor.set([-gx * inv, inv, -gz * inv], k * 3);
      groundColor(x, z, H[src], inv).toArray(color, k * 3);
    }
    if (j % 6 === 5) yield;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(gridIndex(n));
  g.computeBoundingSphere();
  return g;
}

/** Rock, soil and snow under one lit surface. Slope and height decide which shows. */
function groundMaterial() {
  const { rock, soil } = surfaces();
  return aerialMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.6 }), {
    uniforms: { uRock: { value: rock }, uSoil: { value: soil } },
    common: `uniform sampler2D uRock, uSoil; ${TRIPLANAR}
      vec3 gN, gBump; float gRough;`,
    color: `{
      gN = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
      float far = distance(vWorldP, cameraPosition), n = vnoise(vWorldP.xz * 0.045) * 0.6 + vnoise(vWorldP.xz * 0.19 + 7.0) * 0.4;
      float snow = smoothstep(0.42, 0.66, min(vColor.r, min(vColor.g, vColor.b)));
      float cliff = (1.0 - smoothstep(0.7, 0.88, gN.y + (n - 0.5) * 0.16)) * (1.0 - snow * 0.6);
      vec3 b1, b2, b3; float r1, r2, r3, h1, h2, h3;
      triplanar(uRock, vWorldP / vec3(61.0, 43.0, 61.0), gN, b1, r1, h1);
      triplanar(uRock, vWorldP / 11.0, gN, b2, r2, h2);
      triplanar(uSoil, vWorldP / 7.3, gN, b3, r3, h3);
      float near = 1.0 - smoothstep(400.0, 2600.0, far);
      cliff = clamp(cliff + (h2 - 0.5) * 0.7 * near * (1.0 - snow), 0.0, 1.0) * step(0.02, cliff + 0.001);
      float height = mix(mix(h3, h1, 0.35), h1 * 0.6 + h2 * 0.4, cliff);
      gBump = mix(b3 * 0.55 + b1 * 0.35, b1 * 1.5 + b2 * 0.9, cliff) * mix(1.0, 0.35, snow);
      gRough = mix(mix(r3, mix(r1, r2, 0.5), cliff), 0.62, snow);
      float wet = (1.0 - smoothstep(0.6, 4.5, vWorldP.y + (n - 0.5) * 2.0)) * (1.0 - snow);
      diffuseColor.rgb *= mix(mix(0.66, 1.25, n) * mix(0.4, 1.75, height), 0.93 + 0.1 * height, snow) * mix(1.0, 0.45, wet);
      gRough = mix(gRough, 0.24, wet * 0.85);
    }`,
    roughness: 'roughnessFactor = gRough;',
    normal: 'normal = normalize((viewMatrix * vec4(normalize(gN + gBump), 0.0)).xyz);',
  });
}

/** Flat paving with joints, stains and pits; `map` adds paint. */
function pavingMaterial(options) {
  return aerialMaterial(new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, envMapIntensity: 0.35, polygonOffset: true, ...options }), {
    uniforms: { uPave: { value: surfaces().concrete } },
    common: 'uniform sampler2D uPave; vec4 pave;',
    color: 'pave = texture2D(uPave, vWorldP.xz / 26.0); diffuseColor.rgb *= 0.55 + 0.75 * pave.a;',
    roughness: 'roughnessFactor *= pave.b;',
    normal: '{ vec2 b = (pave.xy * 2.0 - 1.0) * 0.6; normal = normalize((viewMatrix * vec4(normalize(vec3(b.x, 1.0, b.y)), 0.0)).xyz); }',
  });
}

export class Environment {
  constructor(scene, renderer, { quality }) {
    this.scene = scene; this.renderer = renderer;
    this.tiles = new Map(); this.queue = [];
    this.light = { ...LIGHT[0] };

    this.plainGround = aerialMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      color: `{
        float near = 1.0 - smoothstep(300.0, 2600.0, distance(vWorldP, cameraPosition));
        float n = vnoise(vWorldP.xz * 0.045) * 0.5 + vnoise(vWorldP.xz * 0.19 + 7.0) * 0.32 + vnoise(vWorldP.xz * 0.71 + 3.0) * 0.18 * near;
        float strata = vnoise(vec2(vWorldP.y * 0.09, dot(vWorldP.xz, vec2(0.004))));
        diffuseColor.rgb *= 0.62 + 0.68 * n + 0.1 * strata;
      }`,
    });

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 120 });
    this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.06;
    this.fill = new THREE.HemisphereLight(0xffffff, 0x57503f, 1);
    scene.add(this.sun, this.sun.target, this.fill);

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: shared,
      vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position * 1000.0, 1.0); gl_Position = p; }',
      fragmentShader: `varying vec3 vD; ${SKY_FN}
        void main(){ vec3 d = normalize(vD); vec3 c = skyColor(d);
          c += uSunColor * smoothstep(0.99985, 0.99995, dot(d, uSunDir)) * 14.0;
          vec2 q = d.xz / (d.y + 0.12) * vec2(1.3, 3.2); // high cirrus streaks
          float ci = smoothstep(0.52, 0.95, vnoise(q + uTime*0.002) * 0.6 + vnoise(q*3.1) * 0.3 + vnoise(q*7.0)*0.1);
          c = mix(c, uHorizon * 0.7 + uSunColor * 0.35, ci * 0.5 * smoothstep(0.04, 0.3, d.y));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.water = new THREE.Mesh(new THREE.PlaneGeometry(70000, 70000, 40, 40).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: 'varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vP; ${SKY_FN}
        float waves(vec2 p){ return vnoise(p*0.011 + uTime*0.12) * 2.4 + vnoise(p*0.043 - uTime*0.21) * 0.9 + vnoise(p*0.16 + uTime*0.5) * 0.28; }
        void main(){ vec3 v = normalize(cameraPosition - vP); float dist = distance(cameraPosition, vP);
          float e = 1.0 + dist * 0.002; float k = 1.0 / (1.0 + dist * 0.00035);
          float h = waves(vP.xz); vec3 n = normalize(vec3((h - waves(vP.xz + vec2(e,0)))/e * k, 1.0, (h - waves(vP.xz + vec2(0,e)))/e * k));
          float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
          vec3 r = reflect(-v, n); r.y = abs(r.y);
          vec3 deep = uZenith * 0.32 + vec3(0.004, 0.02, 0.026);
          vec3 c = mix(deep, skyColor(r), min(fres, 0.85));
          c += uSunColor * pow(max(dot(r, uSunDir), 0.0), 220.0) * 5.0;
          c = aerial(c, vP, cameraPosition);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    scene.add(this.water);

    this.buildClouds();
    this.buildAirfield();
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envAt = -1;
    this.setQuality(quality);
  }

  setQuality(q) {
    if (q === this.quality) return;
    this.quality = q;
    const rich = q !== 'low'; // low keeps flat water, sprite clouds and no trees
    if (rich) {
      this.richGround ??= groundMaterial();
      this.richGround.envMap = this.envRT?.texture ?? null;
      this.ocean ??= new Ocean(this.scene, this.renderer);
      this.foliage ??= new Foliage(this.scene, this.renderer);
    }
    if (this.ocean) this.ocean.mesh.visible = rich;
    this.water.visible = this.clouds.visible = !rich;
    shared.uCloudShade.value = rich ? 0.4 : 0;
    this.ground = rich ? this.richGround : this.plainGround;
    this.radius = q === 'low' ? 6 : q === 'medium' ? 8 : 9;
    this.trees = q === 'low' ? 0 : q === 'medium' ? 5000 : 12000;
    this.clearTiles();
  }

  clearTiles() {
    for (const [key, t] of this.tiles) { this.dropTile(t); this.foliage?.dropTile(key); }
    this.tiles.clear(); this.queue = []; this.job = null;
  }

  dropTile(t) {
    if (t.mesh) { this.scene.remove(t.mesh); t.mesh.geometry.dispose(); }
  }

  buildAirfield() {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 2048;
    const c = cv.getContext('2d');
    c.fillStyle = '#34353a'; c.fillRect(0, 0, 64, 2048);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '150,150,150'},0.06)`; c.fillRect(Math.random() * 64, Math.random() * 2048, 12, 60); }
    c.fillStyle = '#d9d8d0';
    for (let y = 120; y < 1930; y += 48) c.fillRect(30.5, y, 3, 26);
    for (const y of [20, 1968]) for (let x = 6; x < 60; x += 8) c.fillRect(x, y, 4, 60);
    c.fillRect(2, 0, 1.5, 2048); c.fillRect(60.5, 0, 1.5, 2048);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(70, 2600).rotateX(-Math.PI / 2), pavingMaterial({ map: tex, polygonOffsetFactor: -4, polygonOffsetUnits: -40 }));
    strip.position.set(AIRFIELD.x + 900, AIRFIELD.height + 0.6, -AIRFIELD.s);
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(230, 1300).rotateX(-Math.PI / 2), pavingMaterial({ color: 0x5e5e60, polygonOffsetFactor: -3, polygonOffsetUnits: -30 }));
    apron.position.set(AIRFIELD.x + 900 + 260, AIRFIELD.height + 0.5, -AIRFIELD.s);
    this.scene.add(strip, apron);
  }

  buildClouds() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.28, r = Math.random() * 26, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r * 0.8, s = 18 + Math.random() * 20;
      const g = c.createRadialGradient(x, y, 0, x, y, s); g.addColorStop(0, 'rgba(255,255,255,0.2)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    }
    const CELLS = 58, PUFFS = 15, n = CELLS * PUFFS;
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    const off = new Float32Array(n * 4), aux = new Float32Array(n * 2);
    for (let i = 0; i < CELLS; i++) {
      const cx = Math.random() * 26000, cz = Math.random() * 26000, cy = 2300 + Math.random() * 900, big = 0.6 + Math.random();
      for (let j = 0; j < PUFFS; j++) {
        const up = Math.random();
        off.set([cx + (Math.random() + Math.random() - 1) * 1150 * big, cy + up * 210 * big, cz + (Math.random() + Math.random() - 1) * 800 * big, (1150 + Math.random() * 1000) * big * (1 - up * 0.4)], (i * PUFFS + j) * 4);
        aux.set([Math.random() * 6.28, up], (i * PUFFS + j) * 2);
      }
    }
    g.setAttribute('off', new THREE.InstancedBufferAttribute(off, 4));
    g.setAttribute('aux', new THREE.InstancedBufferAttribute(aux, 2));
    g.instanceCount = n;
    this.clouds = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared, map: { value: new THREE.CanvasTexture(cv) } },
      vertexShader: `attribute vec4 off; attribute vec2 aux; varying vec2 vUv; varying float vA; varying vec3 vP; varying float vUp;
        void main(){ vUv = uv; vUp = aux.y + (uv.y - 0.5) * 0.8;
          vec3 c = off.xyz; c.xz = cameraPosition.xz + mod(c.xz - cameraPosition.xz, 26000.0) - 13000.0;
          float d = distance(c, cameraPosition);
          vA = smoothstep(13000.0, 9000.0, d) * smoothstep(200.0, 1600.0, d);
          vec4 mv = viewMatrix * vec4(c, 1.0); float s = sin(aux.x), k = cos(aux.x);
          mv.xy += mat2(k, s, -s, k) * position.xy * off.w * vec2(1.0, 1.0); vP = c;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying float vA; varying vec3 vP; varying float vUp; ${SKY_FN}
        void main(){ float a = texture2D(map, vUv).a; a = a * a * (3.0 - 2.0 * a) * 0.62 * vA; if (a < 0.004) discard;
          float mu = max(dot(normalize(vP - cameraPosition), uSunDir), 0.0);
          vec3 c = mix(uZenith * 0.75 + uHorizon * 0.25, uHorizon * 0.75 + uSunColor * 0.35, clamp(vUp, 0.0, 1.0)) + uSunColor * 0.35 * pow(mu, 6.0);
          gl_FragColor = vec4(aerial(c, vP, cameraPosition), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.clouds.frustumCulled = false; this.clouds.renderOrder = 2;
    this.scene.add(this.clouds);
  }

  /** Schedule missing or wrong-resolution tiles, nearest first. */
  refreshTiles(cam) {
    const cx = Math.floor(cam.x / TILE), cz = Math.floor(cam.z / TILE), R = this.radius, want = new Set();
    this.queue = [];
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const dist = Math.hypot(i, j);
      if (dist > R + 0.5) continue;
      const tx = cx + i, tz = cz + j, key = `${tx},${tz}`;
      const s = -(tz + 0.5) * TILE;
      if (s < 1000 || s > CORRIDOR_END + 1000) continue; // open sea
      const n = LODS.find((l) => Math.max(Math.abs(i), Math.abs(j)) <= l.d).n;
      want.add(key);
      const t = this.tiles.get(key);
      if (!t || t.n !== n) this.queue.push({ key, tx, tz, n, dist });
    }
    for (const [key, t] of this.tiles) if (!want.has(key)) { this.dropTile(t); this.foliage?.dropTile(key); this.tiles.delete(key); }
    this.queue.sort((a, b) => a.dist - b.dist);
    if (this.job && !want.has(this.job.key)) this.job = null;
  }

  /** Terrain first, then the forest standing on it. Trees survive a change of terrain detail. */
  * work(job) {
    const geometry = yield* buildTile(job.tx, job.tz, job.n);
    const wooded = job.n >= 50 && this.trees && !this.foliage.tiles.has(job.key);
    return { geometry, forest: wooded ? yield* this.foliage.scatter(job.tx, job.tz, TILE, this.trees) : null };
  }

  finish(job, { geometry, forest }) {
    const old = this.tiles.get(job.key);
    if (old) this.dropTile(old);
    const mesh = new THREE.Mesh(geometry, this.ground);
    mesh.position.set(job.tx * TILE, 0, job.tz * TILE);
    mesh.updateMatrixWorld(); mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.tiles.set(job.key, { mesh, n: job.n });
    if (forest) this.foliage.addTile(job.key, forest);
    else if (job.n < 50) this.foliage?.dropTile(job.key);
  }

  pump(budgetMs) {
    const end = performance.now() + budgetMs;
    while (performance.now() < end) {
      if (!this.job) {
        const next = this.queue.shift();
        if (!next) return true;
        this.job = { ...next, gen: this.work(next) };
      }
      const r = this.job.gen.next();
      if (r.done) { this.finish(this.job, r.value); this.job = null; }
    }
    return false;
  }

  updateLight(progress) {
    const t = Math.min(1, Math.max(0, progress / CORRIDOR_END));
    let i = 0;
    while (i < LIGHT.length - 2 && t > LIGHT[i + 1].t) i++;
    const a = LIGHT[i], b = LIGHT[i + 1], k = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    const mix = (x, y) => x + (y - x) * k;
    shared.uZenith.value.copy(a.zenith).lerp(b.zenith, k);
    shared.uHorizon.value.copy(a.horizon).lerp(b.horizon, k);
    shared.uSunColor.value.copy(a.sun).lerp(b.sun, k);
    shared.uFog.value = mix(a.fog, b.fog);
    const el = mix(a.elevation, b.elevation) * Math.PI / 180, az = 0.75;
    shared.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.sun.color.copy(shared.uSunColor.value); this.sun.intensity = mix(a.power, b.power);
    this.fill.color.copy(a.fill).lerp(b.fill, k); this.fill.intensity = mix(a.fillPower, b.fillPower);
    shared.uSunLight.value.copy(this.sun.color).multiplyScalar(this.sun.intensity / Math.PI);
    shared.uFill.value.copy(this.fill.color).multiplyScalar(this.fill.intensity / Math.PI);

    if (Math.abs(t - this.envAt) > 0.08 || this.envAt < 0) { // refresh reflections as the light changes
      this.envAt = t;
      const s = new THREE.Scene();
      const dome = new THREE.Mesh(this.sky.geometry, new THREE.ShaderMaterial({
        side: THREE.BackSide, uniforms: shared,
        vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position*50.0,1.0); }',
        fragmentShader: `varying vec3 vD; ${SKY_FN} void main(){ vec3 d = normalize(vD); vec3 c = d.y > 0.0 ? skyColor(d) : mix(uHorizon*0.45, vec3(0.06,0.07,0.06), min(1.0,-d.y*5.0)); gl_FragColor = vec4(c,1.0); }`,
      }));
      s.add(dome);
      const rt = this.pmrem.fromScene(s, 0, 0.1, 100);
      this.envRT?.dispose(); this.envRT = rt;
      this.scene.environment = rt.texture;
      if (this.richGround) this.richGround.envMap = rt.texture;
      this.scene.environmentIntensity = 0.65;
      dome.material.dispose();
    }
  }

  update(dt, camera, focus, progress, budget = 4) {
    shared.uTime.value += dt;
    this.updateLight(progress);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(shared.uSunDir.value, 60);
    this.water.position.set(Math.round(camera.position.x / 1000) * 1000, 0, Math.round(camera.position.z / 1000) * 1000);
    if (this.quality !== 'low') { this.ocean.update(dt, camera); this.foliage.update(dt, camera, this.quality === 'high'); }
    this.timer = (this.timer ?? 0) - dt;
    if (this.timer <= 0) { this.timer = 0.4; this.refreshTiles(camera.position); }
    this.pump(budget);
  }

  /** Block until everything in view exists; used behind the loading screen. */
  async preload(position, onProgress) {
    this.refreshTiles(position);
    const total = this.queue.length || 1;
    while (!this.pump(24)) {
      onProgress?.(1 - this.queue.length / total);
      await new Promise((r) => setTimeout(r, 0));
    }
    onProgress?.(1);
  }
}
