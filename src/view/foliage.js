import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, noise, valleyCenter, AIRFIELD, MAP, TOWNS, TOWN_HALF } from '../sim/terrain.js';
import { CELL } from '../sim/town.js';
import { shared, SKY_FN } from './atmosphere.js';

// Trees are grown, not modelled: a branching rule per species produces the mesh,
// which is then photographed into a sprite atlas for everything beyond a few
// hundred metres. Near and far share one lighting function, so they match.

const NEAR = 320, CAP = 520, SPECIES = 4;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const inPark = (t, x, z) => t.plan.cells[Math.floor((z + t.s + TOWN_HALF) / CELL)]?.[Math.floor((x - t.x + TOWN_HALF) / CELL)]?.kind === 'park';
const seeded = (s) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

/** Sheet with four cells: needle spray, leaf cluster, dark bark, birch bark. */
function leafSheet() {
  const N = 1024, h = N / 2, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const c = cv.getContext('2d'), r = seeded(41);
  c.lineCap = 'round';
  c.save(); c.beginPath(); c.rect(0, 0, h, h); c.clip();
  const spray = (x, y, a, len, w) => {
    c.strokeStyle = '#4a3a28'; c.lineWidth = w; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); c.stroke();
    for (let i = 0; i < len / 2.1; i++) { const t = i * 2.1, px = x + Math.cos(a) * t, py = y + Math.sin(a) * t, L = (15 + r() * 9) * (1 - t / len * 0.45);
      for (const s of [-1, 1]) { const q = a + s * (0.75 + r() * 0.35), g = 105 + r() * 90; c.strokeStyle = `rgb(${g * 0.96},${g},${g * 0.9})`; c.lineWidth = 2.4; c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(q) * L, py + Math.sin(q) * L); c.stroke(); } }
  };
  spray(6, h / 2, 0, h - 40, 7);
  for (let i = 1; i < 11; i++) for (const s of [-1, 1]) spray(6 + i * 40, h / 2, s * (0.72 + r() * 0.2), (h * 0.47) * (1 - i / 13) + 30, 4);
  c.restore();
  for (let i = 0; i < 330; i++) { // leaves
    const a = r() * 6.28, q = Math.sqrt(r()) * h * 0.42, x = h * 1.5 + Math.cos(a) * q, y = h / 2 + Math.sin(a) * q, g = 130 + r() * 110;
    c.save(); c.translate(x, y); c.rotate(r() * 6.28); c.fillStyle = `rgb(${g},${g},${g * 0.86})`; c.beginPath(); c.ellipse(0, 0, 17 + r() * 8, 9 + r() * 4, 0, 0, 7); c.fill(); c.strokeStyle = 'rgba(60,50,30,.35)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(-16, 0); c.lineTo(16, 0); c.stroke(); c.restore();
  }
  c.fillStyle = '#54432f'; c.fillRect(0, h, h, h);
  for (let i = 0; i < 900; i++) { const g = r() * 90; c.fillStyle = `rgba(${g + 20},${g * 0.8 + 14},${g * 0.6 + 8},.5)`; c.fillRect(r() * h, h + r() * h, 3 + r() * 7, 20 + r() * 50); }
  c.fillStyle = '#d6d2c6'; c.fillRect(h, h, h, h);
  for (let i = 0; i < 150; i++) { c.fillStyle = `rgba(30,26,24,${0.3 + r() * 0.6})`; c.fillRect(h + r() * h, h + r() * h, 14 + r() * 70, 2 + r() * 8); }
  // Bleed colour under transparent pixels so mipmaps do not grow dark halos.
  const im = c.getImageData(0, 0, N, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { const leaf = (i / 4) % N >= h; d[i] = leaf ? 185 : 136; d[i + 1] = leaf ? 185 : 142; d[i + 2] = leaf ? 160 : 128; d[i + 3] = 1; }
  c.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const cell = (g, i, j) => { const u = g.attributes.uv; for (let k = 0; k < u.count; k++) u.setXY(k, (i + 0.01 + u.getX(k) * 0.98) / 2, (j + 0.01 + u.getY(k) * 0.98) / 2); return g; };

/** A tapering limb between two points. */
function limb(a, b, r0, r1, birch, sides = 6) {
  const L = a.distanceTo(b), g = new THREE.CylinderGeometry(r1, r0, L, sides, 1, true); cell(g, birch ? 1 : 0, 0);
  g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize())); g.translate(a.x, a.y, a.z);
  return sway(g, () => 0);
}
function sway(g, fn, centre) { // per-vertex wind weight, and rounded normals for crowns
  const p = g.attributes.position, n = g.attributes.normal, w = new Float32Array(p.count), q = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i); w[i] = fn(q, i); if (centre) { q.sub(centre).normalize(); n.setXYZ(i, q.x, q.y, q.z); } }
  g.setAttribute('sway', new THREE.BufferAttribute(w, 1));
  return g.index ? g.toNonIndexed() : g;
}

function spruce(r, height, spread, bare) {
  const out = [limb(V(0, -1, 0), V(0, height * 0.97, 0), height * 0.017, 0.03, false, 7)], rows = 17;
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1), y = height * (bare + (0.985 - bare) * t), L = spread * (1 - t) ** 0.85 + 0.45, n = t > 0.8 ? 4 : 6;
    for (let j = 0; j < n; j++) {
      const len = L * (0.8 + r() * 0.4), g = new THREE.PlaneGeometry(len, len * 0.82, 2, 1); g.rotateX(-Math.PI / 2); g.translate(len / 2, 0, 0); cell(g, 0, 1);
      const p = g.attributes.position, droop = 0.32 * (1 - t) + 0.05;
      for (let k = 0; k < p.count; k++) { const q = p.getX(k) / len; p.setY(k, p.getY(k) - droop * len * q * q + (0.35 * t) * len * q - Math.abs(p.getZ(k)) * 0.35); }
      g.rotateY(j / n * Math.PI * 2 + i * 1.1 + r() * 0.5); g.translate(0, y + (r() - 0.5) * 0.4, 0);
      out.push(sway(g, (q) => Math.hypot(q.x, q.z) * 0.09 + q.y / height * 0.35, V(0, y - spread * 0.5, 0)));
    }
  }
  return mergeGeometries(out);
}

function broadleaf(r, height, spread) {
  const out = [], tips = [];
  const grow = (a, dir, len, rad, depth) => {
    const b = a.clone().addScaledVector(dir, len); out.push(limb(a, b, rad, rad * 0.62, true, depth > 1 ? 7 : 4));
    if (depth <= 1) tips.push(b, a.clone().lerp(b, 0.55));
    if (!depth) return;
    const n = depth === 3 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const az = (i + r() * 0.7) / n * 6.283, tilt = 0.45 + r() * 0.45, d = V(Math.cos(az) * Math.sin(tilt), Math.cos(tilt), Math.sin(az) * Math.sin(tilt));
      grow(a.clone().lerp(b, 0.55 + 0.45 * (i / n)), dir.clone().multiplyScalar(0.75).add(d).normalize(), len * (0.55 + r() * 0.18), rad * 0.5, depth - 1);
    }
  };
  grow(V(0, -0.8, 0), V((r() - 0.5) * 0.16, 1, (r() - 0.5) * 0.16).normalize(), height * 0.45, height * 0.014, 3);
  const centre = V(0, height * 0.55, 0);
  for (const t of tips) {
    const s = spread * (0.4 + r() * 0.3), g = new THREE.PlaneGeometry(s, s); cell(g, 1, 1);
    g.rotateX((r() - 0.5) * 2.4); g.rotateY(r() * 6.28); g.translate(t.x, t.y, t.z);
    out.push(sway(g, (q) => 0.25 + q.y / height * 0.5, centre));
  }
  return mergeGeometries(out);
}

// A tree on a slope that faces away from the sun stands in the hill's own shade.
const SUNNY = 'varying float vSunny; attribute vec2 iLean; uniform vec3 uSunDir; float sunny(){ return smoothstep(-0.14, 0.1, dot(normalize(vec3(iLean.x, 1.0, iLean.y)), uSunDir)); }';
const LIGHT = /* glsl */`
  varying float vSunny;
  vec3 leafLight(vec3 albedo, vec3 n, vec3 v, float open) {
    float nl = dot(n, uSunDir), wrap = max(0.0, nl * 0.7 + 0.3);
    float through = pow(max(dot(-v, uSunDir), 0.0), 3.0) * 0.8 + max(0.0, -nl) * 0.3; // sunlight passing through leaves
    return albedo * (uSunLight * vSunny * (wrap + through * vec3(1.0, 0.95, 0.45)) + skyLight(n)) * mix(0.42, 1.0, open);
  }`;

export class Foliage {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer; this.tiles = new Map(); this.timer = 0;
    const r = seeded(977);
    this.map = leafSheet();
    this.kinds = [
      { geo: spruce(r, 20, 4.3, 0.1), h: 20, w: 11 }, { geo: spruce(r, 25, 3.6, 0.42), h: 25, w: 11 },
      { geo: broadleaf(r, 16, 4.6), h: 18, w: 15 }, { geo: broadleaf(r, 5, 2.6), h: 6.4, w: 7 },
    ];
    const uniforms = { ...shared, map: { value: this.map }, uNear: { value: NEAR } };
    this.nearMat = new THREE.ShaderMaterial({
      uniforms, side: THREE.DoubleSide,
      vertexShader: `${SUNNY} attribute float sway; attribute vec4 iPlace; attribute vec4 iTint; varying vec2 vUv; varying vec3 vN, vP, vTint; varying float vOpen; uniform float uTime;
        void main(){ vSunny = sunny(); vUv = uv; vTint = iTint.rgb; float c = cos(iTint.a * 6.283), s = sin(iTint.a * 6.283); mat3 R = mat3(c,0,-s, 0,1,0, s,0,c);
          vec3 p = R * position * iPlace.w; vN = R * normal; vOpen = clamp(length(position.xz) * 0.22 + position.y * 0.03, 0.0, 1.0);
          float gust = sin(uTime * 1.3 + iPlace.x * 0.02 + iPlace.z * 0.013), flutter = sin(uTime * 5.1 + position.x * 2.0 + iPlace.z);
          p.xz += sway * iPlace.w * (vec2(0.75, 0.4) * (0.35 + 0.65 * gust) + flutter * 0.09);
          p += iPlace.xyz; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vN, vP, vTint; varying float vOpen; ${SKY_FN} ${LIGHT}
        void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.42) discard; bool leaf = vUv.y > 0.5; vec3 v = normalize(cameraPosition - vP);
          vec3 c = leafLight(leaf ? t.rgb * vTint : t.rgb, normalize(vN), v, leaf ? vOpen : 0.5) * cloudShade(vP);
          gl_FragColor = vec4(aerial(c, vP, cameraPosition), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.near = this.kinds.map((k) => {
      const g = new THREE.InstancedBufferGeometry(); for (const a of ['position', 'normal', 'uv', 'sway']) g.setAttribute(a, k.geo.attributes[a]);
      g.setAttribute('iPlace', new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('iTint', new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('iLean', new THREE.InstancedBufferAttribute(new Float32Array(CAP * 2), 2).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = 0;
      const m = new THREE.Mesh(g, this.nearMat); m.frustumCulled = false; scene.add(m); return m;
    });
    this.photograph(uniforms);
  }

  /** Capture colour and normals of each species from slightly above. */
  photograph(uniforms) {
    const S = 256, make = (srgb) => new THREE.WebGLRenderTarget(S * SPECIES, S, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4, samples: 4, type: srgb ? THREE.HalfFloatType : THREE.UnsignedByteType });
    const color = make(true), normal = make(false), cam = new THREE.OrthographicCamera(), scene = new THREE.Scene(), rd = this.renderer, tilt = 0.42;
    const shot = (body) => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { map: { value: this.map } }, vertexShader: 'varying vec2 vUv; varying vec3 vN; varying float vOpen; void main(){ vUv = uv; vN = normalMatrix * normal; vOpen = clamp(length(position.xz)*0.22 + position.y*0.03, 0.0, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }', fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vN; varying float vOpen; void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.42) discard; ${body} }` });
    const mats = [[color, shot('gl_FragColor = vec4(t.rgb, vUv.y > 0.5 ? 1.0 : 0.72);')], [normal, shot('gl_FragColor = vec4(normalize(vN) * 0.5 + 0.5, vOpen);')]];
    const old = rd.getRenderTarget(), auto = rd.autoClear, cc = rd.getClearColor(new THREE.Color()), ca = rd.getClearAlpha();
    rd.autoClear = false;
    this.half = this.kinds.map((k) => Math.max(k.w, k.h) * 0.56);
    for (const [rt, m] of mats) {
      rt.scissorTest = false; rt.viewport.set(0, 0, S * SPECIES, S);
      rd.setRenderTarget(rt); rd.setClearColor(rt === color ? 0x55703c : 0x8080ff, 0); rd.clear();
      this.kinds.forEach((k, i) => {
        const mesh = new THREE.Mesh(k.geo, m), e = this.half[i], y = k.h * 0.5; scene.add(mesh);
        Object.assign(cam, { left: -e, right: e, top: e, bottom: -e, near: 1, far: 200 }); cam.updateProjectionMatrix();
        cam.position.set(0, y + Math.sin(tilt) * 80, Math.cos(tilt) * 80); cam.lookAt(0, y, 0);
        rt.viewport.set(i * S, 0, S, S); rd.setRenderTarget(rt); rd.render(scene, cam); scene.remove(mesh);
      });
    }
    rd.setRenderTarget(old); rd.autoClear = auto; rd.setClearColor(cc, ca);
    this.farMat = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uColor: { value: color.texture }, uNormal: { value: normal.texture }, uHalf: { value: this.half }, uMid: { value: this.kinds.map((k) => k.h * 0.5) } },
      vertexShader: `${SUNNY} attribute vec4 iPlace, iTint; varying vec2 vUv; varying vec3 vP, vTint, vR, vU, vF; varying float vFade; uniform float uHalf[4], uMid[4], uNear;
        void main(){ vSunny = sunny(); float kind = floor(iTint.a); int k = int(kind); float s = iPlace.w, h = uHalf[k] * s; vec3 c = iPlace.xyz + vec3(0.0, uMid[k] * s, 0.0);
          vec3 to = cameraPosition - c; float d = length(to); to /= d;
          float el = clamp(asin(to.y), 0.0, 1.15) * 0.75; vec2 f = normalize(to.xz + vec2(1e-4)); // lean back toward a high viewer
          vF = vec3(f.x * cos(el), sin(el), f.y * cos(el)); vR = normalize(cross(vec3(0,1,0), vF)); vU = cross(vF, vR);
          vFade = d; float shrink = smoothstep(5200.0, 4300.0, d); vec2 q = position.xy * vec2(fract(iTint.a) > 0.5 ? -1.0 : 1.0, 1.0);
          vec3 p = c + (vR * position.x + vU * position.y) * h * shrink; vP = p; vTint = iTint.rgb; vUv = vec2((kind + q.x * 0.5 + 0.5) / 4.0, q.y * 0.5 + 0.5);
          gl_Position = d < uNear * 0.8 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform sampler2D uColor, uNormal; uniform float uNear; varying vec2 vUv; varying vec3 vP, vTint, vR, vU, vF; varying float vFade; ${SKY_FN} ${LIGHT}
        void main(){ vec4 t = texture2D(uColor, vUv); if (t.a < 0.3) discard; float dither = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))); if (smoothstep(uNear * 0.82, uNear, vFade) < dither) discard;
          vec4 m = texture2D(uNormal, vUv); vec3 n = m.xyz * 2.0 - 1.0; n = normalize(vR * n.x + vU * n.y + vF * n.z);
          vec3 base = t.rgb / max(t.a, 0.3); vec3 c = leafLight(t.a > 0.85 ? base * vTint : base * mix(vec3(1.0), vTint, 0.5), n, normalize(cameraPosition - vP), m.a) * cloudShade(vP);
          gl_FragColor = vec4(aerial(c, vP, cameraPosition), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.quad = new THREE.PlaneGeometry(2, 2);
  }

  /** Decide where trees stand in one tile; yields so it never stalls a frame. */
  * scatter(tx, tz, size, count) {
    const L = this.look, r = seeded((Math.imul(tx, 73856093) ^ Math.imul(tz, 19349663) ^ 0x5bd1e995) >>> 0), place = [], tint = [], lean = [], clear = MAP.clear ?? [], col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      if (i % 220 === 219) yield;
      if (i > count * L.density) break;
      const x = (tx + r()) * size, z = (tz + r()) * size, a = r(), b = r(), c = r(), e = r();
      const wood = noise(x / 640 + 50, z / 640) * 0.8 + noise(x / 130, z / 130 + 9) * 0.2, thin = wood < 0.47 + b * 0.05;
      if (thin && a > 0.05 && !TOWNS.some((q) => Math.max(Math.abs(x - q.x), Math.abs(z + q.s)) < TOWN_HALF)) continue;
      if (Math.abs(x - AIRFIELD.x - 900) < AIRFIELD.halfWidth + 60 && Math.abs(-z - AIRFIELD.s) < AIRFIELD.halfLength + 60) continue;
      const town = TOWNS.find((q) => Math.max(Math.abs(x - q.x), Math.abs(z + q.s)) < TOWN_HALF + 25);
      if (town && !inPark(town, x, z)) continue;
      if (clear.some((q) => Math.hypot(x - valleyCenter(q.s) - q.off, z + q.s) < q.r + 70)) continue;
      const h = heightAt(x, z), hx = heightAt(x + 8, z) - h;
      if (h < 5 || h > L.top * (1 + a * 0.18) || Math.abs(hx) > 7.5) continue;
      const alpine = h > L.top * 0.58, grove = noise(x / 310 + 11, z / 310) > 0.6;
      const kind = b < 0.14 * L.scrub || (thin && b < 0.55 * L.scrub) ? 3 : !alpine && L.broad && (grove ? b < 0.85 : b < 0.24 * L.broad) ? 2 : b > 0.72 ? 1 : 0;
      const k = (0.95 + c * 0.7) * (alpine ? 0.75 : 1);
      const [hue, vary, sat, light] = kind < 2 ? L.conifer : L.leaf;
      col.setHSL(hue + e * vary * (kind > 1 && e > 0.6 ? 2.1 : 1), sat, light + c * 0.13);
      place.push(x, h - 0.6, z, k); tint.push(col.r, col.g, col.b, kind + 0.02 + c * 0.95); lean.push(-hx / 8, (h - heightAt(x, z + 8)) / 8);
    }
    return { place: new Float32Array(place), tint: new Float32Array(tint), lean: new Float32Array(lean) };
  }

  addTile(key, { place, tint, lean }) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', this.quad.attributes.position); g.setIndex(this.quad.index);
    g.setAttribute('iPlace', new THREE.InstancedBufferAttribute(place, 4)); g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 4)); g.setAttribute('iLean', new THREE.InstancedBufferAttribute(lean, 2)); g.instanceCount = place.length / 4;
    const box = new THREE.Box3(), p = V(0, 0, 0);
    for (let i = 0; i < place.length; i += 4) box.expandByPoint(p.set(place[i], place[i + 1], place[i + 2]));
    g.boundingSphere = box.isEmpty() ? new THREE.Sphere() : box.getBoundingSphere(new THREE.Sphere()); g.boundingSphere.radius += 40;
    const mesh = new THREE.Mesh(g, this.farMat); this.scene.add(mesh); this.tiles.set(key, { mesh, place, tint, lean, box });
  }

  dropTile(key) { const t = this.tiles.get(key); if (t) { this.scene.remove(t.mesh); t.mesh.geometry.dispose(); this.tiles.delete(key); } }

  /** Swap real geometry in around the camera. */
  update(dt, camera, detailed) {
    this.timer -= dt; if (this.timer > 0) return;
    this.timer = 0.12;
    const c = camera.position, n = [0, 0, 0, 0], reach = NEAR + 60;
    if (detailed) for (const t of this.tiles.values()) {
      if (t.box.isEmpty() || t.box.distanceToPoint(c) > reach) continue;
      for (let i = 0; i < t.place.length; i += 4) {
        const dx = t.place[i] - c.x, dy = t.place[i + 1] - c.y, dz = t.place[i + 2] - c.z;
        if (dx * dx + dy * dy + dz * dz > NEAR * NEAR) continue;
        const k = Math.floor(t.tint[i + 3]); if (n[k] >= CAP) continue;
        const g = this.near[k].geometry; g.attributes.iPlace.array.set(t.place.subarray(i, i + 4), n[k] * 4); g.attributes.iTint.array.set(t.tint.subarray(i, i + 4), n[k] * 4); g.attributes.iLean.array.set(t.lean.subarray(i / 2, i / 2 + 2), n[k] * 2); n[k]++;
      }
    }
    this.farMat.uniforms.uNear.value = detailed && Math.max(...n) < CAP ? NEAR : 0; // never leave a gap if the budget runs out
    this.near.forEach((m, k) => { const g = m.geometry; g.instanceCount = n[k]; m.visible = n[k] > 0; g.attributes.iPlace.needsUpdate = g.attributes.iLean.needsUpdate = g.attributes.iTint.needsUpdate = true; });
  }
}
