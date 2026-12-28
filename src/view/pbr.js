import * as THREE from 'three';

// Physically based texture sets, computed at load time. Every surface is described
// by what light needs to know: base colour, micro-normal, roughness, metalness, AO.

const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Value noise that repeats every `period` cells, so textures tile without seams. */
function tileNoise(period, seed) {
  const g = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let i = 0; i < g.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; g[i] = s / 4294967296; }
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(x - xi), v = smooth(y - yi);
    const m = (a) => ((a % period) + period) % period;
    const a = m(xi), b = m(xi + 1), c = m(yi) * period, d = m(yi + 1) * period;
    return (g[c + a] * (1 - u) + g[c + b] * u) * (1 - v) + (g[d + a] * (1 - u) + g[d + b] * u) * v;
  };
}

function octaves(base, n, seed, shape = (v) => v) {
  const layers = Array.from({ length: n }, (_, i) => ({ f: base * 2 ** i, noise: tileNoise(base * 2 ** i, seed + i * 7919), a: 0.5 ** (i + 1) }));
  const total = layers.reduce((t, l) => t + l.a, 0);
  return (u, v) => { let s = 0; for (const l of layers) s += shape(l.noise(u * l.f, v * l.f)) * l.a; return s / total; };
}

/** Packs a height function into one RGBA map: normal.xy, roughness, height. */
function surfaceMap(size, strength, height, rough) {
  const H = new Float32Array(size * size), out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = height(x / size, y / size);
  for (let y = 0; y < size; y++) {
    const up = ((y + size - 1) % size) * size, dn = ((y + 1) % size) * size, row = y * size;
    for (let x = 0; x < size; x++) {
      const nx = (H[row + ((x + size - 1) % size)] - H[row + ((x + 1) % size)]) * strength;
      const ny = (H[up + x] - H[dn + x]) * strength, k = 1 / Math.hypot(nx, ny, 1), h = H[row + x], i = (row + x) * 4;
      out[i] = 127.5 + 127.5 * nx * k; out[i + 1] = 127.5 + 127.5 * ny * k;
      out[i + 2] = 255 * Math.min(1, Math.max(0.04, rough(h))); out[i + 3] = 255 * Math.min(1, Math.max(0, h));
    }
  }
  const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

let sets;
export function surfaces() {
  if (sets) return sets;
  const ridge = (v) => 1 - Math.abs(v * 2 - 1);
  const crag = octaves(5, 6, 11, ridge), grain = octaves(24, 3, 23), clump = octaves(9, 5, 37), pit = octaves(40, 2, 51), stain = octaves(4, 4, 67);
  sets = {
    rock: surfaceMap(512, 7, (u, v) => crag(u, v) * 0.82 + grain(u, v) * 0.18, (h) => 0.94 - h * 0.28),
    soil: surfaceMap(512, 6, (u, v) => clump(u, v) * 0.65 + grain(u, v) * 0.35, (h) => 0.98 - h * 0.12),
    concrete: surfaceMap(512, 3.2, (u, v) => {
      const joint = Math.min(Math.abs(((u * 4) % 1) - 0.5), Math.abs(((v * 4) % 1) - 0.5)) < 0.488 ? 0 : 0.35;
      return 0.62 + (pit(u, v) - 0.5) * 0.35 + (stain(u, v) - 0.5) * 0.3 - joint;
    }, (h) => 0.98 - h * 0.35),
  };
  return sets;
}

/** Projects a surface map along all three axes, so nothing needs UVs. World-aligned normals. */
export const TRIPLANAR = /* glsl */`
  void triplanar(sampler2D map, vec3 p, vec3 n, out vec3 bump, out float rough, out float height) {
    vec3 w = pow(abs(n), vec3(5.0)); w /= w.x + w.y + w.z;
    vec4 a = texture2D(map, p.zy), b = texture2D(map, p.xz), c = texture2D(map, p.xy);
    vec2 na = a.xy * 2.0 - 1.0, nb = b.xy * 2.0 - 1.0, nc = c.xy * 2.0 - 1.0;
    bump = vec3(0.0, na.y, na.x) * w.x + vec3(nb.x, 0.0, nb.y) * w.y + vec3(nc.x, nc.y, 0.0) * w.z;
    rough = dot(vec3(a.z, b.z, c.z), w); height = dot(vec3(a.w, b.w, c.w), w);
  }`;

/** Weathered paint, concrete and steel for buildings and vehicles, in object space. */
export function structureMaterial({ metalness = 0, scale = 0.09, roughness = 1, bump = 0.9, ...rest } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness, roughness, ...rest });
  m.onBeforeCompile = (s) => {
    s.uniforms.uDetail = { value: surfaces().concrete };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj, vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vObj, vObjN; uniform sampler2D uDetail; uniform mat4 modelViewMatrix;\n${TRIPLANAR}\nvec3 dBump; float dRough, dHeight;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        triplanar(uDetail, vObj * ${scale.toFixed(3)}, normalize(vObjN), dBump, dRough, dHeight);
        diffuseColor.rgb *= (0.55 + 0.75 * dHeight) * mix(0.72, 1.0, smoothstep(-6.0, 5.0, vObj.y));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= dRough;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nnormal = normalize(normal + mat3(modelViewMatrix) * dBump * ${bump.toFixed(2)});`);
  };
  return m;
}

// ------------------------------------------------------------------ jet atlas

const LEN = 20, SPAN = 14, TALL = 6, Z0 = -10.2, Y1 = 4.2; // metres covered by the atlas

/**
 * Paints one aircraft's skin. Coordinates are model metres, not pixels: `top` and
 * `bottom` take (z, x), `left` and `right` take (z, y). Each stroke writes the
 * colour, height, roughness and metalness layers together so they always agree.
 */
export class Skin {
  constructor(width) {
    this.W = width; this.H = width / 2; this.k = width / 2 / LEN;
    this.layer = {};
    for (const [name, fill] of [['color', '#888'], ['height', '#808080'], ['rough', '#8a8a8a'], ['metal', '#000']]) {
      const cv = document.createElement('canvas'); cv.width = this.W; cv.height = this.H;
      const c = cv.getContext('2d', { willReadFrequently: true });
      c.fillStyle = fill; c.fillRect(0, 0, this.W, this.H); c.lineJoin = 'round';
      this.layer[name] = c;
    }
    let s = 20261227;
    this.rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  uv(region, z, a) {
    const u = (z - Z0) / LEN / 2 + (region === 'bottom' || region === 'right' ? 0.5 : 0);
    const py = region === 'top' || region === 'bottom' ? (a + SPAN / 2) / LEN : (SPAN + (Y1 - a)) / LEN;
    return [u, 1 - py];
  }

  /** Runs `draw(ctx)` on one layer with metre units, clipped to one region. */
  on(name, region, draw) {
    const c = this.layer[name], k = this.k, flat = region === 'top' || region === 'bottom';
    const ox = region === 'bottom' || region === 'right' ? this.W / 2 : 0;
    c.save();
    c.beginPath(); c.rect(ox, flat ? 0 : SPAN * k, this.W / 2, (flat ? SPAN : TALL) * k); c.clip();
    if (flat) c.transform(k, 0, 0, k, ox - Z0 * k, (SPAN / 2) * k);
    else c.transform(k, 0, 0, -k, ox - Z0 * k, (SPAN + Y1) * k);
    draw(c); c.restore();
  }

  trace(c, pts, close) { c.beginPath(); pts.forEach(([z, a], i) => c[i ? 'lineTo' : 'moveTo'](z, a)); if (close) c.closePath(); }

  /** Fill a polygon on any mix of layers: { color, height, rough, metal, alpha }. */
  fill(regions, pts, { alpha = 1, ...paint }) {
    for (const r of regions) for (const [name, style] of Object.entries(paint)) {
      this.on(name, r, (c) => { c.globalAlpha = alpha; c.fillStyle = typeof style === 'number' ? grey(style) : style; this.trace(c, pts, true); c.fill(); });
    }
  }

  /** A panel gap: recessed, dirty and rough. */
  seam(regions, pts, { w = 0.015, depth = 0.24, dirt = 0.36, close = false } = {}) {
    for (const r of regions) {
      this.on('color', r, (c) => {
        c.strokeStyle = `rgba(14,16,20,${dirt * 0.13})`; c.lineWidth = w * 9; this.trace(c, pts, close); c.stroke();
        c.strokeStyle = `rgba(10,12,15,${dirt})`; c.lineWidth = w; this.trace(c, pts, close); c.stroke();
      });
      this.on('height', r, (c) => { c.strokeStyle = grey(0.5 - depth); c.lineWidth = w; this.trace(c, pts, close); c.stroke(); });
      this.on('rough', r, (c) => { c.strokeStyle = grey(0.85); c.lineWidth = w * 1.6; this.trace(c, pts, close); c.stroke(); });
    }
  }

  rivets(regions, pts, gap = 0.085, inset = 0) {
    for (const r of regions) for (const [name, style] of [['height', grey(0.62)], ['color', 'rgba(20,24,28,0.28)']]) {
      this.on(name, r, (c) => {
        c.fillStyle = style;
        for (let i = 1; i < pts.length; i++) {
          const [z0, a0] = pts[i - 1], [z1, a1] = pts[i], L = Math.hypot(z1 - z0, a1 - a0), n = Math.floor(L / gap);
          const oz = -(a1 - a0) / L * inset, oa = (z1 - z0) / L * inset;
          for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; c.beginPath(); c.arc(z0 + (z1 - z0) * t + oz, a0 + (a1 - a0) * t + oa, 0.013, 0, 7); c.fill(); }
        }
      });
    }
  }

  /** An access hatch: its own seam, fasteners and a slightly different paint batch. */
  hatch(regions, z, a, w, h) {
    const p = [[z, a], [z + w, a], [z + w, a + h], [z, a + h]], tone = this.rnd();
    this.fill(regions, p, { color: tone > 0.5 ? '#fff' : '#000', alpha: 0.05 + 0.05 * this.rnd() });
    this.fill(regions, p, { rough: 0.42 + 0.25 * tone });
    this.seam(regions, p, { w: 0.012, depth: 0.16, dirt: 0.26, close: true });
    this.rivets(regions, [...p, p[0]], 0.075, 0.035);
  }

  text(region, str, z, a, size, color, { alpha = 1, bold = true, turn = 0 } = {}) {
    this.on('color', region, (c) => {
      c.translate(z, a);
      // Undo each region's mirroring so lettering reads correctly from outside.
      if (region === 'left') c.scale(1, -1); else if (region === 'right') c.scale(-1, -1); else if (region === 'bottom') c.scale(1, -1);
      c.rotate(turn); c.scale(0.01, 0.01);
      c.globalAlpha = alpha; c.fillStyle = color; c.font = `${bold ? 700 : 400} ${size * 100}px B612, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(str, 0, 0);
    });
  }

  blob(regions, z, a, rz, ra, color, alpha) {
    for (const r of regions) this.on('color', r, (c) => {
      c.translate(z, a); c.scale(rz, ra);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, color); g.addColorStop(0.72, color); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = alpha; c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1, 0, 7); c.fill();
    });
  }

  /** Fluid and soot dragged aft by the airstream. */
  streaks(regions, n, { z = [-7, 7], a = [-6, 6], len = 1.2, color = '20,18,16', alpha = 0.16 } = {}) {
    for (const r of regions) this.on('color', r, (c) => {
      for (let i = 0; i < n; i++) {
        const z0 = z[0] + (z[1] - z[0]) * this.rnd(), a0 = a[0] + (a[1] - a[0]) * this.rnd(), L = len * (0.3 + this.rnd()), w = 0.02 + 0.05 * this.rnd();
        const g = c.createLinearGradient(z0, 0, z0 + L, 0);
        g.addColorStop(0, `rgba(${color},${alpha * (0.4 + this.rnd() * 0.6)})`); g.addColorStop(1, `rgba(${color},0)`);
        c.fillStyle = g; c.fillRect(z0, a0, L, w);
      }
    });
  }

  /** Bare metal showing through worn paint along an edge. */
  wear(regions, pts, density = 38) {
    for (const [name, style] of [['color', '#9ea2a4'], ['metal', '#e8e8e8'], ['rough', grey(0.32)], ['height', grey(0.44)]]) {
      const keep = this.rnd; let s = 99 + Math.round(pts[0][0] * 1000);
      const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); // same chips in every layer
      for (const r of regions) this.on(name, r, (c) => {
        c.fillStyle = style; c.globalAlpha = 0.85;
        for (let i = 1; i < pts.length; i++) {
          const [z0, a0] = pts[i - 1], [z1, a1] = pts[i], n = Math.hypot(z1 - z0, a1 - a0) * density;
          for (let j = 0; j < n; j++) { const t = rnd(), q = 0.005 + 0.013 * rnd() ** 4; c.beginPath(); c.ellipse(z0 + (z1 - z0) * t + rnd() ** 4 * 0.1, a0 + (a1 - a0) * t, q * 1.8, q, 0, 0, 7); c.fill(); }
        }
      });
      this.rnd = keep;
    }
  }

  /** Bakes the layers into the three maps a MeshStandardMaterial reads. */
  finish(bump = 2.6) {
    const { W, H } = this, read = (n) => this.layer[n].getImageData(0, 0, W, H);
    const color = read('color'), height = read('height').data, rough = read('rough').data, metal = read('metal').data;
    const N = 512, mottle = octaves(8, 5, 5), tile = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) tile[y * N + x] = mottle(x / N, y / N) - 0.5;
    const normal = this.layer.height.createImageData(W, H), orm = this.layer.rough.createImageData(W, H);
    const n = normal.data, o = orm.data, c = color.data, s = bump / 255 * (W / 4096), row = W * 4;
    for (let y = 0; y < H; y++) {
      const up = y ? row : 0, dn = y < H - 1 ? row : 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, m = tile[(y & 511) * N + (x & 511)], big = tile[((y >> 2) & 511) * N + ((x >> 2) & 511)];
        const l = x ? 4 : 0, r = x < W - 1 ? 4 : 0;
        const nx = (height[i - l] - height[i + r]) * s, ny = (height[i + dn] - height[i - up]) * s, k = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
        n[i] = 127.5 + nx * k; n[i + 1] = 127.5 + ny * k; n[i + 2] = 127.5 + k; n[i + 3] = 255;
        o[i] = 255 * Math.min(1, 0.35 + height[i] / 190); // seams self-occlude
        o[i + 1] = Math.min(255, Math.max(12, rough[i] + big * 95 + m * 30)); o[i + 2] = metal[i]; o[i + 3] = 255;
        const f = 1 + big * 0.2 + m * 0.07;
        c[i] *= f; c[i + 1] *= f; c[i + 2] *= f; // Uint8ClampedArray clamps for us
      }
    }
    const tex = (name, data, srgb) => {
      const ctx = this.layer[name]; ctx.putImageData(data, 0, 0);
      const t = new THREE.CanvasTexture(ctx.canvas);
      t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const ormTex = tex('rough', orm);
    this.layer.metal.canvas.width = 1; // release memory
    return { map: tex('color', color, true), normalMap: tex('height', normal), roughnessMap: ormTex, metalnessMap: ormTex, aoMap: ormTex };
  }
}

const grey = (v) => { const n = Math.round(255 * Math.min(1, Math.max(0, v))); return `rgb(${n},${n},${n})`; };
