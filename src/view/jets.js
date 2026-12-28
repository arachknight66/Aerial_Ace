import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Skin } from './pbr.js';
import { Surfaces } from '../sim/surfaces.js';

// Aircraft built from aerodynamic parts: airfoil-section surfaces, lofted bodies,
// and separate hinged controls that move with the flight model.
// Model axes match the simulation: +X right, +Y up, -Z nose. Units are metres.

const V = (a) => new THREE.Vector3(...a);
const lerp = (a, b, t) => a + (b - a) * t;
const SCALE = 1.25; // slightly over life size so shapes read at dogfight ranges

// ------------------------------------------------------------------ geometry

/** Grid of points [row][col] -> smooth indexed surface facing away from `inside(p)`. */
function sheet(rows, facing) {
  const pos = [], idx = [], w = rows[0].length;
  for (const r of rows) for (const p of r) pos.push(p.x, p.y, p.z);
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < w - 1; i++) {
    const a = j * w + i; idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const n = g.attributes.normal, p = new THREE.Vector3(), q = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i < n.count; i++) sum += q.fromBufferAttribute(n, i).dot(facing(p.fromBufferAttribute(g.attributes.position, i)));
  if (sum < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    g.setIndex(idx); g.computeVertexNormals();
  }
  return g;
}

const thickness = (c) => 5 * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1036 * c ** 4); // NACA four-digit

/**
 * A slice of a tapered airfoil surface. `c` and `s` select chord and span ranges,
 * so a wing box, its slat and its flap come from the same section and fit exactly.
 */
export function foil({ le0, ch0, le1, ch1, t, n, c = [0, 1], s = [0, 1], nc = 12, ns = 5 }) {
  const a = V(le0), b = V(le1), N = V(n).normalize();
  const at = (sv, cv, side) => {
    const chord = lerp(ch0, ch1, sv), th = t * chord * (cv > 0.999 ? 0.0 : thickness(cv)) + 0.004;
    return a.clone().lerp(b, sv).add(new THREE.Vector3(0, 0, cv * chord)).addScaledVector(N, side * th);
  };
  const S = Array.from({ length: ns + 1 }, (_, i) => lerp(s[0], s[1], i / ns));
  const C = Array.from({ length: nc + 1 }, (_, i) => { const u = i / nc; return lerp(c[0], c[1], c[0] === 0 ? u * u * 0.6 + u * 0.4 : u); });
  const out = [];
  for (const side of [1, -1]) out.push(sheet(S.map((sv) => C.map((cv) => at(sv, cv, side))), () => N.clone().multiplyScalar(side)));
  const span = b.clone().sub(a).normalize();
  for (const [sv, d] of [[s[0], -1], [s[1], 1]]) out.push(sheet([1, -1].map((k) => C.map((cv) => at(sv, cv, k))), () => span.clone().multiplyScalar(d)));
  for (const [cv, d] of [[c[0], -1], [c[1], 1]]) if (cv > 0 && cv < 1) out.push(sheet([1, -1].map((k) => S.map((sv) => at(sv, cv, k))), () => new THREE.Vector3(0, 0, d)));
  return out;
}

/** Catmull-Rom through sparse stations so bodies are smooth, not faceted. */
function densify(st, per) {
  const out = [];
  for (let i = 0; i < st.length - 1; i++) {
    const p = [st[Math.max(0, i - 1)], st[i], st[i + 1], st[Math.min(st.length - 1, i + 2)]];
    for (let j = 0; j < per; j++) {
      const t = j / per;
      out.push(p[1].map((_, k) => {
        const [a, b, c, d] = p.map((q) => q[k]);
        if (k === 0) return lerp(b, c, t);
        const m1 = (c - a) / Math.max(1e-6, p[2][0] - p[0][0]) * (p[2][0] - p[1][0]), m2 = (d - b) / Math.max(1e-6, p[3][0] - p[1][0]) * (p[2][0] - p[1][0]);
        const t2 = t * t, t3 = t2 * t, v = (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * c + (t3 - t2) * m2;
        return Math.min(Math.max(b, c) * 1.02 + 0.01, Math.max(Math.min(b, c) * 0.98 - 0.01, v));
      }));
    }
  }
  out.push(st[st.length - 1]);
  return out;
}

/** Body through stations [z, halfWidth, top, bottom, y, eTop, eBottom, rake]; superellipse sections. */
export function body(stations, { sides = 40, x = 0, per = 5, inward = false } = {}) {
  const st = densify(stations.map((s) => [s[0], s[1], s[2], s[3] ?? s[2], s[4] ?? 0, s[5] ?? 2, s[6] ?? s[5] ?? 2, s[7] ?? 0]), per);
  const pos = [], idx = [];
  for (const [z, w, ht, hb, y, et, eb, rake] of st) for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = s >= 0 ? et : eb, h = s >= 0 ? ht : hb;
    const py = h * Math.sign(s) * Math.abs(s) ** (2 / e);
    pos.push(x + w * Math.sign(c) * Math.abs(c) ** (2 / e), y + py, z + rake * py);
  }
  for (let j = 0; j < st.length - 1; j++) for (let i = 0; i < sides; i++) {
    const a = j * sides + i, b = j * sides + ((i + 1) % sides), c = a + sides, d = b + sides;
    if (inward) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

const clean = (g) => { const f = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(f.attributes)) if (!['position', 'normal'].includes(k)) f.deleteAttribute(k); return f; };

export function mirrored(geos) {
  return geos.map((g) => {
    const m = clean(g.clone()), p = m.attributes.position, n = m.attributes.normal;
    for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); }
    for (let i = 0; i < p.count; i += 3) for (const at of [p, n]) for (let k = 0; k < 3; k++) {
      const t = at.array[i * 3 + k]; at.array[i * 3 + k] = at.array[(i + 1) * 3 + k]; at.array[(i + 1) * 3 + k] = t;
    }
    return m;
  });
}

/** Assign each triangle to the atlas region it faces, then merge. */
function skinned(geos, skin) {
  const list = geos.map(clean);
  for (const g of list) {
    const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i += 3) {
      let nx = 0, ny = 0;
      for (let k = 0; k < 3; k++) { nx += n.getX(i + k); ny += n.getY(i + k); }
      const flat = Math.abs(ny) >= Math.abs(nx) * 0.85;
      const region = flat ? (ny >= 0 ? 'top' : 'bottom') : nx >= 0 ? 'right' : 'left';
      for (let k = 0; k < 3; k++) uv.set(skin.uv(region, p.getZ(i + k), flat ? p.getX(i + k) : p.getY(i + k)), (i + k) * 2);
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  return mergeGeometries(list);
}

function tinted(g, fn) {
  const f = clean(g), p = f.attributes.position, arr = new Float32Array(p.count * 3), c = new THREE.Color(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) (typeof fn === 'function' ? fn(v.fromBufferAttribute(p, i), c) : c.set(fn)).toArray(arr, i * 3);
  f.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return f;
}

/** Ring of overlapping exhaust petals; radius set by `r1` so it can morph open. */
function petals(x, y, z0, z1, r0, r1, count, inner) {
  const geos = [], w = (Math.PI * 2) / count;
  for (let i = 0; i < count; i++) {
    const a0 = i * w, lift = i % 2 ? 0.014 : 0;
    const rows = Array.from({ length: 5 }, (_, j) => {
      const t = j / 4, r = lerp(r0, r1, t * t * 0.55 + t * 0.45) + (inner ? -0.05 * (1 - t * 0.7) : lift);
      return Array.from({ length: 4 }, (_, k) => { const a = a0 + w * (k / 3) * 1.06; return new THREE.Vector3(x + Math.cos(a) * r, y + Math.sin(a) * r, lerp(z0, z1, t)); });
    });
    const mid = new THREE.Vector3(Math.cos(a0 + w / 2), Math.sin(a0 + w / 2), 0).multiplyScalar(inner ? -1 : 1);
    geos.push(sheet(rows, () => mid));
  }
  return mergeGeometries(geos.map(clean));
}

// ------------------------------------------------------------------ shared materials

let mats;
function materials() {
  return mats ??= {
    titanium: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.95, roughness: 0.54 }),
    dark: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.75 }),
    cloth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
    // Gold-tinted polycarbonate: a thin conductive film gives canopies their amber sheen.
    canopy: new THREE.MeshPhysicalMaterial({ color: 0x6b4a1c, transparent: true, opacity: 0.34, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.5, iridescenceIOR: 1.6, envMapIntensity: 2, depthWrite: false }),
  };
}

export const flameMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { power: { value: 0 }, time: { value: 0 } },
  vertexShader: `varying float vT; varying vec3 vN; varying vec3 vV; uniform float power; uniform float time;
    void main(){ vT = position.z; vec3 p = position; float wob = 1.0 + 0.06*sin(time*70.0 + position.z*9.0);
      p.z *= (0.25 + power)*wob; p.xy *= 0.75 + 0.25*power;
      vec4 mv = modelViewMatrix*vec4(p,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `varying float vT; varying vec3 vN; varying vec3 vV; uniform float power;
    void main(){ float t = clamp(vT/6.0,0.0,1.0); float core = pow(abs(dot(vN,vV)),1.5);
      float shock = 0.65 + 0.5*pow(abs(sin(t*15.0)),4.0)*(1.0-t);
      vec3 c = mix(vec3(0.55,0.75,1.6), vec3(2.2,0.75,0.2), smoothstep(0.0,0.75,t));
      gl_FragColor = vec4(c*shock*core*(1.0-t)*(0.06+power*1.0), 1.0); }`,
});

// ------------------------------------------------------------------ missile

let missileGeo;
export function missileGeometry() {
  if (missileGeo) return missileGeo;
  const parts = [tinted(body([[-1.75, 0.01, 0.01], [-1.7, 0.05, 0.05], [-1.5, 0.075, 0.075], [-1.2, 0.085, 0.085], [1.45, 0.085, 0.085], [1.5, 0.07, 0.07]], { sides: 14, per: 3 }),
    (p, c) => c.set(p.z < -1.55 ? 0x15181c : p.z < -1.35 ? 0x8a8d8f : Math.abs(p.z + 0.75) < 0.05 ? 0xc9a227 : Math.abs(p.z - 0.35) < 0.05 ? 0x7a4a20 : 0xd9dad6))];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0], 0];
    for (const [z, ch, tip, sp] of [[-1.15, 0.28, 0.08, 0.2], [0.98, 0.48, 0.26, 0.27]]) {
      parts.push(...foil({ le0: [d[0] * 0.07, d[1] * 0.07, z], ch0: ch, le1: [d[0] * (0.07 + sp), d[1] * (0.07 + sp), z + ch - tip], ch1: tip, t: 0.06, n, nc: 3, ns: 1 }).map((g) => tinted(g, 0xb9bbb8)));
    }
  }
  return missileGeo = mergeGeometries(parts);
}
let missileMat;
export function buildMissile() {
  missileMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.1 });
  return new THREE.Mesh(missileGeometry(), missileMat);
}

// ------------------------------------------------------------------ player: twin-engine fighter

const HERON = {
  wing: { le0: [1.62, 0.06, -2.1], ch0: 7.0, le1: [6.35, -0.1, 2.55], ch1: 1.75, t: 0.052, n: [0.02, 1, 0] },
  tail: { le0: [1.72, 0.0, 5.2], ch0: 3.5, le1: [4.35, -0.06, 7.55], ch1: 1.25, t: 0.045, n: [0, 1, 0] },
  fin: { le0: [1.62, 0.5, 3.0], ch0: 4.1, le1: [2.72, 3.45, 6.05], ch1: 1.65, t: 0.045, n: [0.937, -0.35, 0] },
  engineX: 1.3,
};
const planform = (w, [a, b] = [0, 1], [c0, c1] = [0, 1], y = 0) => { // corners as (z, x or y)
  const p = (s, c) => [lerp(w.le0[2], w.le1[2], s) + c * lerp(w.ch0, w.ch1, s), lerp(w.le0[y], w.le1[y], s)];
  return [p(a, c0), p(b, c0), p(b, c1), p(a, c1)];
};
const flip = (pts) => pts.map(([z, a]) => [z, -a]);

/** Spars, ribs and hatches that follow a surface's own geometry. */
function panelWing(k, regions, w, { spars = [0.18, 0.42, 0.74], ribs = [0.16, 0.36, 0.56, 0.78], axis = 0, both = true } = {}) {
  for (const side of both ? [1, -1] : [1]) {
    const at = (s, c) => { const [q] = planform(w, [s, s], [c, c], axis); return [q[0], q[1] * side]; };
    for (const c of spars) { k.seam(regions, [at(0.02, c), at(0.98, c)]); k.rivets(regions, [at(0.02, c), at(0.98, c)], 0.09, 0.05); k.rivets(regions, [at(0.02, c), at(0.98, c)], 0.09, -0.05); }
    for (const s of ribs) { k.seam(regions, [at(s, 0.03), at(s, 0.97)], { w: 0.018 }); k.rivets(regions, [at(s, 0.05), at(s, 0.74)], 0.1, 0.045); }
    k.wear(regions, [at(0, 0.004), at(1, 0.006)]);
  }
}

/** Two of these fly: Ember's in amber, and Ash's in pale blue so the two are never confused. */
const HERONS = { player: { flash: '#d8902c', number: '207', name: 'EMBER' }, wingman: { flash: '#5fb4d8', number: '212', name: 'ASH' } };

function paintHeron(width, { flash, number, name }) {
  const k = new Skin(width), all = ['top', 'bottom', 'left', 'right'], TB = ['top', 'bottom'], LR = ['left', 'right'];
  const block = [[-11, -8], [11, -8], [11, 8], [-11, 8]];
  k.fill(['top', 'left', 'right'], block, { color: '#7b8791', rough: 0.52 });
  k.fill(['bottom'], block, { color: '#98a3ab', rough: 0.55 });
  // Soft-edged darker field over the back, countershading against the ground.
  for (const [z, a, rz, ra] of [[-4.5, 0, 3.4, 1.0], [0, 1.6, 3.2, 2.0], [0.5, -2.3, 3.6, 1.8], [4.6, 0, 3.6, 2.1], [3.8, 4.8, 1.5, 1.5], [3.6, -5.1, 1.4, 1.2], [7.6, 3, 1.4, 1.2], [7.4, -3.3, 1.5, 1.1]]) k.blob(['top'], z, a, rz, ra, '#56626d', 0.85);
  for (const [z, a, rz, ra] of [[5, 2.4, 2.0, 1.1], [-4, 0.75, 3.2, 0.42], [1.5, 0.5, 2.6, 0.4], [7, 3.4, 1.2, 0.8]]) k.blob(LR, z, a, rz, ra, '#56626d', 0.8);
  k.streaks(all, 190, { alpha: 0.13 }); k.streaks(['top', 'left', 'right'], 90, { color: '215,222,226', alpha: 0.1, len: 1.8 });

  // Radome: unpainted dielectric, smoother than the skin around it.
  const nose = [[-11, -1.5], [-8.05, -1.5], [-8.05, 1.5], [-11, 1.5]];
  k.fill(all, nose, { color: '#565e66', rough: 0.4 });
  k.seam(all, [[-8.05, -1.5], [-8.05, 1.5]], { w: 0.035, depth: 0.35 }); k.rivets(all, [[-7.97, -1], [-7.97, 1]], 0.07);

  // Fuselage frames, longerons and hatches.
  for (const z of [-7.0, -6.35, -5.1, -3.7, -2.55, -1.2, 0.35, 1.9, 3.3, 4.7, 6.1]) {
    k.seam(TB, [[z, -1.7], [z, 1.7]]); k.seam(LR, [[z, -1.2], [z, 1.15]]);
    k.rivets(TB, [[z, -1.6], [z, 1.6]], 0.085, 0.05); k.rivets(LR, [[z, -1.1], [z, 1.1]], 0.085, 0.05);
  }
  for (const x of [-1.55, -0.62, 0.62, 1.55]) k.seam(TB, [[-3.4, x], [7.2, x]]);
  for (const y of [-0.35, 0.42]) k.seam(LR, [[-7.6, y], [7.2, y]]);
  const r = k.rnd;
  for (let i = 0; i < 46; i++) { const z = -6.8 + r() * 13, w = 0.25 + r() * 0.55; k.hatch(TB, z, (r() - 0.5) * 2.6, w, 0.18 + r() * 0.3); }
  for (let i = 0; i < 34; i++) k.hatch(LR, -7.2 + r() * 13.5, -0.8 + r() * 1.4, 0.22 + r() * 0.5, 0.14 + r() * 0.22);
  // Weapon bay and gear doors with saw-tooth ends.
  const saw = (z0, z1, x0, x1) => { const p = [[z0, x0]], n = 4; for (let i = 0; i < n; i++) p.push([z0 - 0.14, lerp(x0, x1, (i + 0.5) / n)], [z0, lerp(x0, x1, (i + 1) / n)]); for (let i = n; i > 0; i--) p.push([z1, lerp(x0, x1, i / n)], [z1 + 0.14, lerp(x0, x1, (i - 0.5) / n)]); return p; };
  for (const [a, b, c, d] of [[-2.2, 1.7, 0.03, 0.6], [-2.2, 1.7, -0.6, -0.03], [-6.2, -4.6, -0.3, 0.3], [2.4, 4.3, 0.85, 1.7], [2.4, 4.3, -1.7, -0.85]]) k.seam(['bottom'], saw(a, b, c, d), { w: 0.03, depth: 0.32, dirt: 0.65, close: true });

  panelWing(k, TB, HERON.wing); panelWing(k, TB, HERON.tail, { spars: [0.3, 0.68], ribs: [0.33, 0.66] });
  panelWing(k, LR, HERON.fin, { spars: [0.2, 0.66], ribs: [0.3, 0.62, 0.84], axis: 1, both: false });
  for (let i = 0; i < 26; i++) { const s = 0.1 + r() * 0.72, c = 0.22 + r() * 0.42, sd = r() < 0.5 ? -1 : 1, [q] = planform(HERON.wing, [s, s], [c, c]); k.hatch(TB, q[0], q[1] * sd, 0.2 + r() * 0.4, 0.12 + r() * 0.2); }

  // Squadron colour: tips, fin caps, one spine flash.
  const amber = { color: flash, rough: 0.36 };
  for (const f of [(p) => p, flip]) { k.fill(TB, f(planform(HERON.wing, [0.93, 1])), amber); k.fill(TB, f(planform(HERON.tail, [0.9, 1])), amber); }
  k.fill(LR, planform(HERON.fin, [0.84, 1], [0, 1], 1), amber); k.fill(LR, planform(HERON.fin, [0.78, 0.81], [0, 1], 1), { color: '#1c2024' });
  // Moving panels are a shade darker, with a bright trailing edge, so their motion reads from the chase camera.
  k.fill(LR, planform(HERON.fin, [0.105, 0.875], [0.7, 1], 1), { color: '#46525d', rough: 0.5 }); k.fill(LR, planform(HERON.fin, [0.105, 0.875], [0.955, 1], 1), amber);
  for (const f of [(p) => p, flip]) for (const w of [HERON.wing]) { k.fill(TB, f(planform(w, [0.075, 0.94], [0.765, 1])), { color: '#5a6670', rough: 0.5 }); k.fill(TB, f(planform(w, [0.51, 0.94], [0.95, 1])), amber); }
  for (const s of [1, -1]) k.fill(['top'], [[-3.0, 0.7 * s], [1.6, 1.42 * s], [1.6, 1.54 * s], [-3.0, 0.78 * s]], amber);

  // Heat-stained bare metal around the engines, soot at the gun port.
  for (const [reg, a, b] of [[TB, -2.05, 2.05], [LR, -1.5, 0.7]]) k.fill(reg, [[6.5, a], [9.5, a], [9.5, b], [6.5, b]], { metal: '#c0c0c0', rough: 0.62, color: '#77706a', alpha: 0.9 });
  for (const z of [6.5, 6.85, 7.2]) { k.seam(TB, [[z, -2.05], [z, 2.05]], { w: 0.03, dirt: 0.7 }); k.seam(LR, [[z, -1.5], [z, 0.7]], { w: 0.03, dirt: 0.7 }); }
  k.blob(all, 7.3, 0, 0.9, 0.75, '#4a3a4e', 0.4);
  k.fill(['left'], [[-3.55, 0.5], [-3.1, 0.5], [-3.1, 0.62], [-3.55, 0.62]], { color: '#0b0c0d', height: 0.1 });
  k.blob(['left'], -2.6, 0.55, 0.9, 0.12, '#1c1a18', 0.6);

  // Markings.
  for (const [reg, z, a, s] of [['left', 5.55, 1.75, 1], ['right', 5.55, 1.75, 1]]) { emblem(k, reg, z, a, 0.36 * s); k.text(reg, number, z + 0.35, a - 0.75, 0.46, '#20262b', { alpha: 0.9 }); }
  for (const s of [1, -1]) emblem(k, 'top', 2.4, 3.9 * s, 0.55);
  emblem(k, 'bottom', 2.4, 3.9, 0.55);
  k.text('left', number, -6.3, -0.2, 0.3, '#20262b'); k.text('right', number, -6.3, -0.2, 0.3, '#20262b');
  k.text('left', name, -5.2, -0.2, 0.15, '#20262b'); k.text('right', name, -5.2, -0.2, 0.13, '#20262b');
  for (const reg of LR) { k.fill([reg], [[-4.5, -0.3], [-4.26, -0.3], [-4.38, -0.08]], { color: '#b5302a' }); k.text(reg, 'RESCUE', -4.02, -0.2, 0.09, '#d9c23a'); k.text(reg, 'DANGER', -3.05, -0.12, 0.13, '#b5302a'); }
  for (const s of [1, -1]) for (const [a, c] of [[0.05, 0.13], [0.05, 0.77]]) {
    const [p] = planform(HERON.wing, [a, a], [c, c]), [q] = planform(HERON.wing, [0.9, 0.9], [c, c]);
    k.on('color', 'top', (x) => { x.setLineDash([0.22, 0.12]); x.strokeStyle = 'rgba(24,28,32,0.75)'; x.lineWidth = 0.035; k.trace(x, [[p[0], p[1] * s], [q[0], q[1] * s]]); x.stroke(); });
  }
  for (const [z, x] of [[3.5, 2.6], [3.5, -2.6], [4.3, 4.2], [4.3, -4.2]]) k.text('top', 'NO STEP', z, x, 0.11, '#20262b', { turn: Math.PI / 2 });
  return k;
}

function emblem(k, region, z, a, r) { // chevron in a ring: an invented insignia
  k.on('color', region, (c) => {
    c.translate(z, a); c.globalAlpha = 0.92;
    c.strokeStyle = '#1d2329'; c.lineWidth = r * 0.18; c.beginPath(); c.arc(0, 0, r, 0, 7); c.stroke();
    c.fillStyle = '#d8902c'; k.trace(c, [[-0.72, 0], [0.1, 0.66], [0.55, 0.66], [-0.15, 0], [0.55, -0.66], [0.1, -0.66]].map(([x, y]) => [x * r, y * r]), true); c.fill();
  });
}

const turn = (m, degrees) => m.quaternion.setFromAxisAngle(m.userData.axis, degrees * Math.PI / 180);

/** Wraps geometry so it rotates about the hinge line a->b (positive drops the trailing edge). */
function hinged(geos, a, b, skin, material, axisSign = 1) {
  const g = skinned(geos, skin).translate(-a.x, -a.y, -a.z), m = new THREE.Mesh(g, material);
  m.position.copy(a);
  m.userData.axis = b.clone().sub(a).normalize().multiplyScalar(axisSign);
  return m;
}
/** A hydraulic ram between the airframe and a horn on a moving surface. It really telescopes. */
class Ram {
  constructor(root, surface, anchor, horn, size = 1) {
    this.surface = surface; this.anchor = anchor; this.horn = horn.clone().sub(surface.position); this.tip = new THREE.Vector3();
    const M = materials(), rod = (r, len, color, metal) => { const g = new THREE.CylinderGeometry(r, r, len, 10); g.rotateX(Math.PI / 2); g.translate(0, 0, len / 2); return new THREE.Mesh(tinted(g, color), metal ? M.titanium : M.dark); };
    this.reach = anchor.distanceTo(horn);
    this.body = rod(0.034 * size, this.reach * 0.62, 0x353a3e, false); this.piston = rod(0.017 * size, 1, 0xd9dcde, true);
    const eye = new THREE.SphereGeometry(0.036 * size, 10, 8); this.eye = new THREE.Mesh(tinted(eye, 0x8a8d8f), M.titanium);
    this.group = new THREE.Group(); this.group.position.copy(anchor); this.group.add(this.body, this.piston); root.add(this.group, this.eye);
    this.update();
  }

  update() {
    this.tip.copy(this.horn).applyQuaternion(this.surface.quaternion).add(this.surface.position); this.eye.position.copy(this.tip);
    const d = this.tip.sub(this.anchor), len = d.length(); this.group.quaternion.setFromUnitVectors(FORE, d.divideScalar(len)); this.piston.scale.z = len;
  }
}
const FORE = new THREE.Vector3(0, 0, 1);

const hingeAt = (w, s, c) => new THREE.Vector3(lerp(w.le0[0], w.le1[0], s), lerp(w.le0[1], w.le1[1], s), lerp(w.le0[2], w.le1[2], s) + c * lerp(w.ch0, w.ch1, s));

function buildHeron(quality, livery) {
  // The wingman is never as close to the camera, so half the texture size is plenty and saves a lot of graphics memory.
  const skin = paintHeron((quality === 'high' ? 4096 : 2048) / (livery === HERONS.player ? 1 : 2), livery), maps = skin.finish();
  const paint = new THREE.MeshStandardMaterial({ ...maps, roughness: 1, metalness: 1, aoMapIntensity: 0.9 });
  const M = materials(), root = new THREE.Group(), fixed = [], fixed2 = [], dark = [], metal = [], cloth = [];
  const W = HERON.wing, X = HERON.engineX, neg = (v) => v.clone().setX(-v.x);

  // Forebody chine blends into the centre section between the engines.
  fixed.push(body([[-9.95, 0.02, 0.02, 0.02, -0.14], [-9.3, 0.19, 0.15, 0.15, -0.11, 1.9, 2], [-8.2, 0.44, 0.34, 0.33, -0.06, 1.7, 2], [-7.0, 0.66, 0.5, 0.48, 0, 1.6, 2], [-5.6, 0.86, 0.68, 0.62, 0.05, 1.6, 2.1], [-4.2, 1.0, 0.78, 0.7, 0.08, 1.7, 2.3], [-2.8, 1.12, 0.84, 0.72, 0.08, 1.9, 2.6], [-1.0, 1.35, 0.8, 0.7, 0.07, 2.1, 3], [1.5, 1.6, 0.72, 0.64, 0.04, 2.3, 3], [4.5, 1.5, 0.58, 0.52, 0.02, 2.4, 2.6], [6.6, 1.0, 0.38, 0.34, 0.02], [8.4, 0.34, 0.16, 0.14, 0.04], [9.3, 0.06, 0.05, 0.05, 0.05]], { sides: 56 }));
  fixed.push(body([[-3.3, 0.36, 0.26, 0.3, 0.95], [-2.0, 0.44, 0.34, 0.4, 0.88], [0, 0.4, 0.3, 0.4, 0.78], [3, 0.28, 0.2, 0.3, 0.62], [6.2, 0.1, 0.06, 0.1, 0.4]], { sides: 24 }));
  // Engine nacelles behind raked intakes, with a rounded lip and a real duct.
  const intake = [-3.5, 0.6, 0.56, 0.62, -0.34, 5, 5, -0.34];
  const nac = [intake, [-3.3, 0.655, 0.61, 0.68, -0.34, 5, 5, -0.34], [-1.6, 0.7, 0.66, 0.74, -0.32, 4, 4, -0.1], [1.2, 0.76, 0.72, 0.76, -0.24, 3], [4, 0.76, 0.74, 0.74, -0.12, 2.3], [6.2, 0.71, 0.7, 0.7, -0.04, 2], [7.35, 0.63, 0.63, 0.63, -0.03, 2]];
  const duct = body([[-3.5, 0.6, 0.56, 0.62, -0.34, 5, 5, -0.34], [-3.2, 0.55, 0.52, 0.57, -0.34, 5, 5, -0.3], [-1.5, 0.52, 0.5, 0.52, -0.28, 3, 3], [0.6, 0.5, 0.5, 0.5, -0.2, 2, 2]], { x: X, inward: true, sides: 28 });
  const nacelle = body(nac, { x: X, sides: 36 });
  const ductTint = (p, c) => c.set(0x9aa0a2).multiplyScalar(Math.max(0.05, Math.min(1, (-p.z - 0.9) / 2.6)) ** 1.5);
  fixed.push(nacelle, ...mirrored([nacelle]));
  dark.push(tinted(duct, ductTint), tinted(mirrored([duct])[0], ductTint));
  for (const s of [1, -1]) {
    for (let i = 0; i < 18; i++) { const b = new THREE.BoxGeometry(0.05, 0.48, 0.05); b.translate(0, 0.25, 0); b.rotateY(0.6); b.rotateZ((i / 18) * Math.PI * 2); b.translate(s * X, -0.2, 0.3); metal.push(tinted(b, 0x3c4044)); }
    const splitter = new THREE.BoxGeometry(0.03, 1.02, 1.5); splitter.translate(s * 0.68, -0.3, -3.25); dark.push(tinted(splitter, 0x59636b));
  }
  // Leading-edge extensions.
  const lex = foil({ le0: [0.7, 0.12, -6.6], ch0: 6, le1: [1.72, 0.08, -2.6], ch1: 3.4, t: 0.02, n: [0, 1, 0], ns: 8 });
  fixed.push(...lex, ...mirrored(lex));

  // Main wing box; slats and flaps are cut out of the same airfoil below.
  const box = [...foil({ ...W, c: [0.115, 0.76], ns: 10, nc: 16 }), ...foil({ ...W, s: [0.945, 1], c: [0, 1], ns: 2, nc: 14 }), ...foil({ ...W, s: [0, 0.07], ns: 1, nc: 14 })];
  fixed.push(...box, ...mirrored(box));
  const finBox = [...foil({ ...HERON.fin, c: [0, 0.685], ns: 8 }), ...foil({ ...HERON.fin, s: [0.88, 1], ns: 2 }), ...foil({ ...HERON.fin, s: [0, 0.1], ns: 1 })];
  fixed.push(...finBox, ...mirrored(finBox));
  // Wingtip rails and underwing pylons.
  const rail = body([[1.7, 0.02, 0.03], [2.0, 0.06, 0.08], [4.6, 0.06, 0.08], [4.9, 0.02, 0.03]], { x: 6.42, sides: 12, per: 2 }).translate(0, -0.1, 0);
  const pylons = [3.0, 4.5].flatMap((x) => { const z = lerp(W.le0[2], W.le1[2], (x - 1.62) / 4.73) + 0.7; return foil({ le0: [x, -0.02, z], ch0: 2.3, le1: [x, -0.42, z + 0.25], ch1: 1.9, t: 0.05, n: [1, 0, 0], ns: 1 }); });
  fixed.push(rail, ...pylons, ...mirrored([rail, ...pylons]));

  const hull = new THREE.Mesh(skinned(fixed, skin), paint); root.add(hull);

  // --- moving surfaces
  const moving = {};
  const surface = (name, w, s, c, hingeC, up) => {
    const geos = foil({ ...w, s, c, ns: 4, nc: 8 }), a = hingeAt(w, s[0], hingeC), b = hingeAt(w, s[1], hingeC);
    moving[`${name}R`] = hinged(geos, a, b, skin, paint);
    moving[`${name}L`] = hinged(mirrored(geos), neg(a), neg(b), skin, paint, up ? 1 : -1);
    root.add(moving[`${name}R`], moving[`${name}L`]);
  };
  surface('slat', W, [0.075, 0.94], [0, 0.112], 0.112);
  surface('flap', W, [0.075, 0.5], [0.765, 1], 0.765);
  surface('aileron', W, [0.51, 0.94], [0.765, 1], 0.765);
  surface('stab', HERON.tail, [0, 1], [0, 1], 0.45);
  // Rudder in three pieces so a servo tab can move inside its trailing edge.
  const F = HERON.fin, RUD = [0.105, 0.875], TAB = [0.2, 0.52], TC = 0.905;
  { const geos = [[RUD, [0.7, TC]], [[RUD[0], TAB[0]], [TC, 1]], [[TAB[1], RUD[1]], [TC, 1]]].flatMap(([s, c]) => foil({ ...F, s, c, ns: 4, nc: 6 }));
    const a = hingeAt(F, RUD[0], 0.7), b = hingeAt(F, RUD[1], 0.7), tab = foil({ ...F, s: [TAB[0] + 0.006, TAB[1] - 0.006], c: [TC + 0.006, 1], ns: 2, nc: 3 }), ta = hingeAt(F, TAB[0], TC), tb = hingeAt(F, TAB[1], TC);
    for (const [k, f, m] of [['R', (v) => v, (g) => g], ['L', neg, mirrored]]) {
      const A = f(a), rud = moving[`rudder${k}`] = hinged(m(geos), A, f(b), skin, paint), t = moving[`tab${k}`] = hinged(m(tab), f(ta), f(tb), skin, paint);
      t.position.sub(A); rud.add(t); root.add(rud);
    } }
  for (const k of ['stabR', 'stabL']) moving[k].userData.axis.set(1, 0, 0);
  const brakeGeo = body([[0.4, 0.3, 0.03, 0.02, 1.075, 6], [2.5, 0.24, 0.03, 0.02, 0.9, 6]], { sides: 20, per: 2 });
  moving.brake = hinged([brakeGeo], new THREE.Vector3(0, 1.05, 0.4), new THREE.Vector3(1, 1.05, 0.4), skin, paint); root.add(moving.brake);

  // --- what makes them move: rams, horns, hinge brackets, dark gaps and static wicks
  const rams = [], N = V(F.n).normalize(), skinAt = (w, s, c, n, out) => hingeAt(w, s, c).addScaledVector(n, out + w.t * lerp(w.ch0, w.ch1, s) * thickness(c));
  const both = (fn) => { fn((v) => v, 'R'); fn(neg, 'L'); };
  both((f, k) => {
    const into = N.clone().negate(), rud = moving[`rudder${k}`];
    for (const s of [0.3, 0.66]) { // rudder rams on the inboard face, where the chase view can see them
      const horn = f(skinAt(F, s, 0.77, into, 0.13)), foot = f(skinAt(F, s, 0.775, into, 0)), base = f(skinAt(F, s, 0.5, into, 0.06));
      rams.push(new Ram(root, rud, base, horn, 1.15));
      const arm = new THREE.CylinderGeometry(0.022, 0.05, horn.distanceTo(foot) + 0.04, 8); arm.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), horn.clone().sub(foot).normalize()));
      const m = new THREE.Mesh(tinted(arm, 0x5b6167), M.titanium); m.position.copy(horn).add(foot).multiplyScalar(0.5).sub(rud.position); rud.add(m);
      const boot = body([[-0.34, 0.02, 0.02], [-0.2, 0.07, 0.06], [0.1, 0.085, 0.07], [0.3, 0.06, 0.05]], { sides: 12, per: 3 }).translate(...base.toArray()); fixed2.push(boot);
    }
    for (const s of [0.16, 0.48, 0.82]) for (const side of [1, -1]) { // hinge knuckles
      const g = new THREE.CapsuleGeometry(0.026, 0.13, 4, 8), at = f(skinAt(F, s, 0.7, N, side > 0 ? 0.006 : -0.006 - 2 * F.t * lerp(F.ch0, F.ch1, s) * thickness(0.7)));
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), f(hingeAt(F, 1, 0.7).sub(hingeAt(F, 0, 0.7)).normalize()))); g.translate(...at.toArray()); metal.push(tinted(g, 0x5b6167));
    }
    for (const [w, s0, s1, c] of [[F, 0.105, 0.875, 0.688], [W, 0.075, 0.94, 0.762]]) { // shadowed cove ahead of each hinge
      const g = foil({ ...w, t: w.t * 0.72, s: [s0, s1], c: [c - 0.02, c + 0.012], ns: 2, nc: 1 }); dark.push(...(k === 'R' ? g : mirrored(g)).map((x) => tinted(x, 0x0b0c0d)));
    }
    const down = new THREE.Vector3(0, -1, 0); // flap and aileron rams under the wing, in fairings
    for (const [name, s] of [['flap', 0.22], ['flap', 0.42], ['aileron', 0.6], ['aileron', 0.84]]) {
      const base = f(skinAt(W, s, 0.6, down, 0.07)); rams.push(new Ram(root, moving[name + k], base, f(skinAt(W, s, 0.84, down, 0.1)), 1));
      fixed2.push(body([[-0.75, 0.01, 0.01], [-0.4, 0.07, 0.08], [0.05, 0.095, 0.1], [0.45, 0.06, 0.06], [0.6, 0.04, 0.03]], { sides: 12, per: 3 }).translate(...base.toArray()));
    }
    rams.push(new Ram(root, moving.brake, f(new THREE.Vector3(0.14, 0.72, 1.0)), f(new THREE.Vector3(0.14, 1.0, 1.7)), 1.3));
    const spindle = new THREE.CylinderGeometry(0.11, 0.13, 0.12, 16); spindle.rotateZ(Math.PI / 2); spindle.translate(...f(hingeAt(HERON.tail, 0, 0.45)).toArray()); metal.push(tinted(spindle, 0x4b5056));
    // Static wicks bleed charge off the trailing edges and trail wherever the surface goes.
    const wick = (parent, at) => { const g = new THREE.CylinderGeometry(0.004, 0.009, 0.24, 5); g.rotateX(Math.PI / 2); g.translate(0, 0, 0.12); const m = new THREE.Mesh(tinted(g, 0x15181c), M.dark); m.position.copy(at).sub(parent.position); parent.add(m); };
    for (const s of [0.6, 0.72, 0.84]) wick(rud, f(hingeAt(F, s, 0.998)));
    for (const s of [0.6, 0.75, 0.9]) wick(moving[`aileron${k}`], f(hingeAt(W, s, 0.998)));
    for (const s of [0.55, 0.8]) wick(moving[`stab${k}`], f(hingeAt(HERON.tail, s, 0.998)));
  });
  root.add(new THREE.Mesh(skinned(fixed2, skin), paint));

  // --- engines: petals morph between dry thrust and full burner
  const heat = (p, c) => { const t = (p.z - 7.3) / 1.35; return c.setRGB(0.30, 0.27, 0.25).lerp(new THREE.Color(0.42, 0.30, 0.17), Math.max(0, 1 - Math.abs(t - 0.45) * 4)).lerp(new THREE.Color(0.17, 0.2, 0.34), Math.max(0, 1 - Math.abs(t - 0.78) * 5)); };
  const nozzles = [];
  for (const s of [1, -1]) for (const inner of [false, true]) {
    const make = (r) => tinted(petals(s * X, -0.03, 7.3, 8.65, 0.63, r, 20, inner), inner ? 0x4a4038 : heat);
    const shut = make(0.4), open = make(0.62);
    shut.morphAttributes.position = [open.attributes.position];
    const m = new THREE.Mesh(shut, inner ? new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.7, emissive: 0xff5a18, emissiveIntensity: 0 }) : M.titanium);
    m.userData.inner = inner; nozzles.push(m); root.add(m);
  }
  const glow = new THREE.MeshBasicMaterial({ color: 0x000000 });
  for (const s of [1, -1]) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.56, 28), glow); disc.position.set(s * X, -0.03, 7.35); root.add(disc);
    for (const r of [0.2, 0.38, 0.52]) { const t = new THREE.TorusGeometry(r, 0.022, 6, 28); t.translate(s * X, -0.03, 7.42); metal.push(tinted(t, 0x241d18)); }
    for (let i = 0; i < 10; i++) { const b = new THREE.BoxGeometry(0.03, 0.5, 0.05); b.translate(0, 0.27, 0); b.rotateZ(i * Math.PI / 5); b.translate(s * X, -0.03, 7.42); metal.push(tinted(b, 0x241d18)); }
  }

  // --- cockpit
  const seat = new THREE.BoxGeometry(0.42, 0.75, 0.14); seat.rotateX(-0.3); seat.translate(0, 1.02, -3.72);
  const headrest = new THREE.BoxGeometry(0.26, 0.24, 0.12); headrest.translate(0, 1.38, -3.62);
  const coaming = body([[-5.7, 0.05, 0.03, 0.05, 0.78], [-5.3, 0.3, 0.13, 0.1, 0.8], [-4.75, 0.36, 0.2, 0.2, 0.8], [-4.68, 0.3, 0.12, 0.2, 0.8]], { sides: 20 });
  const tub = body([[-5.6, 0.1, 0.02, 0.1, 0.74], [-5, 0.4, 0.05, 0.2, 0.8], [-3.6, 0.44, 0.05, 0.2, 0.86], [-2.7, 0.3, 0.04, 0.1, 0.9]], { sides: 20 });
  cloth.push(tinted(seat, 0x23262a), tinted(headrest, 0x6a2a22), tinted(coaming, 0x121416), tinted(tub, 0x0d0f11));
  const torso = body([[-0.2, 0.05, 0.06], [-0.1, 0.21, 0.13], [0.12, 0.25, 0.15], [0.3, 0.12, 0.1], [0.34, 0.07, 0.07]], { sides: 16 }); torso.rotateX(-Math.PI / 2 - 0.25); torso.translate(0, 0.98, -4.02);
  const helmet = new THREE.SphereGeometry(0.155, 20, 14); helmet.scale(0.95, 1, 1.12); helmet.translate(0, 1.4, -4.08);
  const mask = body([[-0.1, 0.045, 0.05], [0, 0.07, 0.08], [0.1, 0.07, 0.08]], { sides: 12 }); mask.translate(0, 1.32, -4.22);
  const hose = new THREE.TorusGeometry(0.12, 0.02, 6, 12, 2.4); hose.rotateY(Math.PI / 2); hose.translate(0, 1.2, -4.2);
  cloth.push(tinted(torso, 0x4c5239), tinted(helmet, 0xd4d2c8), tinted(mask, 0x1a1c1e), tinted(hose, 0x2a2c2e));
  for (const s of [1, -1]) { const arm = new THREE.CapsuleGeometry(0.06, 0.42, 4, 8); arm.rotateX(1.15); arm.translate(s * 0.27, 0.93, -4.28); cloth.push(tinted(arm, 0x4c5239)); }
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 10, 0, Math.PI, 1.05, 0.72).rotateY(Math.PI).scale(0.95, 1, 1.12).translate(0, 1.4, -4.085), new THREE.MeshStandardMaterial({ color: 0x120c06, metalness: 0.9, roughness: 0.08, side: THREE.DoubleSide }));
  const hudGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.26), new THREE.MeshStandardMaterial({ color: 0x8cffc0, transparent: true, opacity: 0.14, roughness: 0.02, side: THREE.DoubleSide, depthWrite: false })); hudGlass.position.set(0, 1.14, -4.95); hudGlass.rotation.x = -0.6;
  const shell = [[-6.35, 0.03, 0.02, 0.05, 0.62], [-5.8, 0.31, 0.28, 0.2, 0.66, 2], [-5.0, 0.45, 0.62, 0.25, 0.72, 2], [-4.1, 0.49, 0.84, 0.25, 0.77, 2.1], [-3.2, 0.44, 0.66, 0.2, 0.84, 2], [-2.35, 0.22, 0.3, 0.1, 0.9, 2]];
  const canopy = new THREE.Mesh(body(shell, { sides: 40, per: 6 }), M.canopy); canopy.renderOrder = 3;
  const grown = densify(shell, 12), bow = (z0, z1) => body(grown.filter((q) => q[0] >= z0 && q[0] <= z1).map((q) => [q[0], q[1] + 0.012, q[2] + 0.012, q[3], q[4], q[5] || 2, 2]), { sides: 40, per: 1 });
  dark.push(tinted(bow(-5.35, -5.22), 0x3e474f), tinted(bow(-3.36, -3.2), 0x3e474f));
  root.add(visor, hudGlass, canopy);

  // --- probes and antennas
  const pitot = new THREE.CylinderGeometry(0.012, 0.03, 1.1, 8); pitot.rotateX(-Math.PI / 2); pitot.translate(0, -0.14, -10.4); metal.push(tinted(pitot, 0x8c8f90));
  for (const s of [1, -1]) { const p = new THREE.CylinderGeometry(0.01, 0.018, 0.5, 6); p.rotateX(-Math.PI / 2); p.translate(s * 0.45, -0.18, -8.3); metal.push(tinted(p, 0x8c8f90)); }
  const ball = new THREE.SphereGeometry(0.12, 16, 12); ball.translate(0.0, 0.68, -6.35); metal.push(tinted(ball, 0x15181c));
  for (const [y, z, d] of [[1.05, 1.4, 1], [-0.68, -2.6, -1], [-0.6, 3.6, -1]]) dark.push(...foil({ le0: [0, y - 0.08 * d, z], ch0: 0.42, le1: [0, y + 0.3 * d, z + 0.24], ch1: 0.2, t: 0.09, n: [1, 0, 0], ns: 1, nc: 5 }).map((g) => tinted(g, 0x4b555d)));

  root.add(new THREE.Mesh(mergeGeometries(dark), M.dark), new THREE.Mesh(mergeGeometries(metal), M.titanium), new THREE.Mesh(mergeGeometries(cloth), M.cloth));

  // --- stores: the missiles you can see are the ones you have left
  const stores = [];
  const hang = (x, y, z) => { const m = buildMissile(); m.position.set(x, y, z); m.rotation.z = Math.PI / 4; m.scale.setScalar(1.05); root.add(m); stores.push(m); };
  hang(6.62, -0.1, 3.1); hang(-6.62, -0.1, 3.1);
  for (const x of [3.0, -3.0, 4.5, -4.5]) hang(x, -0.62, lerp(-2.1, 2.55, (Math.abs(x) - 1.62) / 4.73) + 1.7);

  // --- lights
  const lamp = (color, x, y, z, r = 0.055) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color })); m.position.set(x, y, z); root.add(m); return m; };
  lamp(new THREE.Color(0.2, 7, 1.2), 6.4, 0.02, 2.75); lamp(new THREE.Color(8, 0.4, 0.2), -6.4, 0.02, 2.75);
  const strobe = lamp(new THREE.Color(10, 10, 10), 0, 0.14, 9.3, 0.07);

  const flame = flameMaterial();
  addFlames(root, flame, [[X, -0.03, 8.1], [-X, -0.03, 8.1]], 1);

  const st = { open: 0, heat: 0, t: 0 }, controls = new Surfaces();
  root.userData.moving = moving;
  root.userData.animate = (ac, dt) => {
    const slow = 1 - Math.exp(-dt * 3), at = controls.step(ac, dt);
    st.t += dt;
    st.open += (Math.min(1, Math.max(0, (ac.spool - 0.85) / 0.6)) - st.open) * slow;
    st.heat += (Math.max(0, ac.spool - 0.78) - st.heat) * slow;
    for (const k in moving) turn(moving[k], k.startsWith('slat') || k === 'brake' ? -at[k] : at[k]);
    for (const r of rams) r.update();
    for (const n of nozzles) { n.morphTargetInfluences[0] = st.open; if (n.userData.inner) n.material.emissiveIntensity = st.heat * 2.2; }
    glow.color.setRGB(0.05 + st.heat * 3.2, 0.012 + st.heat * 1.0, st.heat * 0.3);
    strobe.visible = st.t % 1.1 < 0.06;
    if (ac.rails) stores.forEach((m, i) => { m.visible = i < 2 ? ac.rails[i] <= 0 && ac.missiles > i : ac.missiles > 2 + (i - 2) * 3; });
  };
  root.userData.flame = flame; root.userData.wingtip = [6.45, -0.1, 4.3];
  return root;
}

function addFlames(root, flame, at, k) {
  const cone = new THREE.CylinderGeometry(0.03, 0.44, 6, 18, 10, true); cone.rotateX(Math.PI / 2); cone.translate(0, 0, 3);
  for (const p of at) { const f = new THREE.Mesh(cone, flame); f.position.set(...p); f.scale.setScalar(k); f.renderOrder = 4; root.add(f); }
}

// ------------------------------------------------------------------ enemy: single-engine canard delta

const SHRIKE = {
  wing: { le0: [0.85, -0.15, -2.4], ch0: 8.3, le1: [5.25, -0.32, 4.1], ch1: 1.45, t: 0.045, n: [0, 1, 0] },
  canard: { le0: [0.72, 0.42, -4.6], ch0: 1.9, le1: [2.75, 0.56, -2.75], ch1: 0.7, t: 0.05, n: [0, 1, 0] },
  fin: { le0: [0, 0.6, 1.7], ch0: 5.0, le1: [0, 3.8, 5.55], ch1: 1.6, t: 0.05, n: [1, 0, 0] },
};
const LIVERY = {
  fighter: { base: '#6e6250', belly: '#8d8778', splinter: ['#4a4a38', '#3a342c', '#857456'], accent: '#a83428', ink: '#d8cfb8' },
  ace: { base: '#2a2d34', belly: '#33363d', splinter: ['#1b1d22', '#23262c', '#3a3e47'], accent: '#d3a92f', ink: '#e6dcc2' },
};

function paintShrike(kind, width) {
  const L = LIVERY[kind], k = new Skin(width), all = ['top', 'bottom', 'left', 'right'], TB = ['top', 'bottom'], LR = ['left', 'right'], r = k.rnd;
  const block = [[-11, -8], [11, -8], [11, 8], [-11, 8]];
  k.fill(['top', 'left', 'right'], block, { color: L.base, rough: 0.56 }); k.fill(['bottom'], block, { color: L.belly, rough: 0.6 });
  for (let i = 0; i < 26; i++) { // hard-edged splinter camouflage
    const z = -9 + r() * 17, a = -5 + r() * 10, p = Array.from({ length: 4 }, (_, j) => { const t = j * Math.PI / 2 + r(), q = 0.7 + r() * 1.5; return [z + Math.cos(t) * q * 1.3, a + Math.sin(t) * q]; });
    k.fill(i % 3 ? ['top'] : LR, p, { color: L.splinter[i % 3] });
  }
  k.streaks(all, 150, { alpha: 0.18 });
  k.fill(all, [[-11, -1.5], [-7.4, -1.5], [-7.4, 1.5], [-11, 1.5]], { color: kind === 'ace' ? '#17191d' : '#3b3932', rough: 0.42 });
  for (const z of [-7.4, -6.2, -4.9, -3.4, -1.8, 0, 1.8, 3.6, 5.2, 6.3]) { k.seam(TB, [[z, -1.1], [z, 1.1]]); k.seam(LR, [[z, -1.1], [z, 1.1]]); k.rivets(all, [[z, -1], [z, 1]], 0.09, 0.05); }
  for (const a of [-0.55, 0.55]) k.seam(all, [[-7, a], [6.5, a]]);
  for (let i = 0; i < 40; i++) k.hatch(i % 2 ? TB : LR, -6.5 + r() * 12, -0.8 + r() * 1.4, 0.25 + r() * 0.5, 0.15 + r() * 0.25);
  panelWing(k, TB, SHRIKE.wing); panelWing(k, TB, SHRIKE.canard, { spars: [0.4], ribs: [0.5] }); panelWing(k, LR, SHRIKE.fin, { axis: 1, both: false, ribs: [0.3, 0.6] });
  const paint = { color: L.accent, rough: 0.4 };
  for (const f of [(p) => p, flip]) { k.fill(TB, f(planform(SHRIKE.wing, [0.86, 1])), paint); if (kind === 'ace') k.fill(['top'], f(planform(SHRIKE.wing, [0, 1], [0, 0.05])), { color: L.ink }); }
  k.fill(LR, planform(SHRIKE.fin, [0.8, 1], [0, 1], 1), paint);
  k.fill(all, [[6.2, -1.2], [9, -1.2], [9, 1.2], [6.2, 1.2]], { metal: '#d0d0d0', rough: 0.4, color: '#6b625a' });
  for (const reg of LR) { k.text(reg, kind === 'ace' ? '01' : '34', -4.3, 0.1, 0.5, L.ink); if (kind === 'ace') k.text(reg, 'VARG', 4.9, 1.75, 0.5, L.accent); }
  for (const s of [1, -1]) k.on('color', 'top', (c) => { c.translate(3.6, 3.0 * s); c.fillStyle = L.accent; k.trace(c, [[-0.6, 0], [0, 0.42], [0.6, 0], [0, -0.42]], true); c.fill(); c.strokeStyle = L.ink; c.lineWidth = 0.07; c.stroke(); });
  return k;
}

function shrikeTemplate(kind, quality) {
  const skin = paintShrike(kind, quality === 'high' ? 2048 : 1024), M = materials();
  const paint = new THREE.MeshStandardMaterial({ ...skin.finish(3.2), roughness: 1, metalness: 1 });
  const fixed = [], dark = [], metal = [];
  fixed.push(body([[-9, 0.02, 0.02, 0.02, -0.12], [-8.2, 0.2, 0.19, 0.18, -0.08], [-7, 0.42, 0.42, 0.4, -0.02], [-5.4, 0.64, 0.62, 0.58, 0.04], [-3, 0.86, 0.94, 0.86, 0.05, 2.2, 2.6], [0, 1.02, 1.0, 0.92, 0, 2.3, 2.8], [3.5, 1.0, 0.94, 0.88, 0, 2.2], [6.0, 0.82, 0.82, 0.8], [6.9, 0.7, 0.7, 0.7]], { sides: 32 }));
  const nac = body([[-3.4, 0.34, 0.5, 0.5, -0.12, 3], [-3.2, 0.38, 0.55, 0.55, -0.12, 3], [-1, 0.44, 0.58, 0.58, -0.12, 3], [2.8, 0.14, 0.22, 0.22, -0.05]], { x: 0.98, sides: 20 });
  const duct = tinted(body([[-3.4, 0.34, 0.5, 0.5, -0.12, 3], [-2.4, 0.28, 0.42, 0.42, -0.12, 3], [-1.6, 0.03, 0.03, 0.03, -0.12]], { x: 0.98, sides: 20, inward: true }), 0x0c0d0f);
  const S = SHRIKE.wing, C = 0.86, w = [...foil({ ...S, c: [0, C - 0.006], ns: 8, nc: 14 }), ...foil({ ...S, s: [0, 0.12], ns: 1, nc: 14 }), ...foil({ ...S, s: [0.93, 1], ns: 1, nc: 14 })];
  const parts = [], part = (name, geos, a, b) => {
    const add = (k, g, p, q, sign) => parts.push({ name: name + k, geo: skinned(g, skin).translate(-p.x, -p.y, -p.z), at: p, axis: q.clone().sub(p).normalize().multiplyScalar(sign) }), neg = (v) => v.clone().setX(-v.x);
    if (name === 'rudder') return add('R', geos, a, b, 1);
    add('R', geos, a, b, 1); add('L', mirrored(geos), neg(a), neg(b), -1);
  };
  for (const [name, s] of [['flap', [0.13, 0.5]], ['aileron', [0.51, 0.92]]]) part(name, foil({ ...S, s, c: [C, 1], ns: 3, nc: 4 }), hingeAt(S, s[0], C), hingeAt(S, s[1], C));
  part('canard', foil({ ...SHRIKE.canard, ns: 3, nc: 8 }), hingeAt(SHRIKE.canard, 0, 0.45), hingeAt(SHRIKE.canard, 0, 0.45).setX(9));
  part('rudder', foil({ ...SHRIKE.fin, s: [0.08, 0.86], c: [0.72, 1], ns: 4, nc: 5 }), hingeAt(SHRIKE.fin, 0.08, 0.72), hingeAt(SHRIKE.fin, 0.86, 0.72));
  const fin = [...foil({ ...SHRIKE.fin, c: [0, 0.712], ns: 6 }), ...foil({ ...SHRIKE.fin, s: [0, 0.075], ns: 1 }), ...foil({ ...SHRIKE.fin, s: [0.865, 1], ns: 2 })];
  fixed.push(nac, ...w, ...mirrored([nac, ...w]), ...fin);
  dark.push(duct, ...mirrored([duct]).map((g) => tinted(g, 0x0c0d0f)));
  metal.push(tinted(petals(0, 0, 6.85, 8.1, 0.7, 0.56, 18, false), 0x4d443d), tinted(petals(0, 0, 6.85, 8.1, 0.7, 0.56, 18, true), 0x1a1512));
  const canopy = body([[-6, 0.03, 0.02, 0.05, 0.45], [-5.3, 0.3, 0.3, 0.2, 0.55], [-4.3, 0.42, 0.6, 0.2, 0.68], [-3.2, 0.36, 0.42, 0.2, 0.82], [-1.7, 0.12, 0.12, 0.1, 0.9]], { sides: 28 });
  const helmet = new THREE.SphereGeometry(0.16, 12, 8); helmet.translate(0, 1.02, -4.2);
  const tub = body([[-5.4, 0.1, 0.02, 0.1, 0.6], [-4.4, 0.36, 0.08, 0.2, 0.68], [-3.2, 0.3, 0.05, 0.2, 0.84]], { sides: 14 });
  dark.push(tinted(helmet, kind === 'ace' ? 0xd3a92f : 0x9a9a90), tinted(tub, 0x0d0f11));
  return { parts, hull: skinned(fixed, skin), paint, dark: mergeGeometries(dark), metal: mergeGeometries(metal), canopy, M };
}

function instanceShrike(t) {
  const root = new THREE.Group(), flame = flameMaterial(), canopy = new THREE.Mesh(t.canopy, t.M.canopy); canopy.renderOrder = 3;
  root.add(new THREE.Mesh(t.hull, t.paint), new THREE.Mesh(t.dark, t.M.dark), new THREE.Mesh(t.metal, t.M.titanium), canopy);
  // Delta wing: the whole trailing edge pitches and rolls the jet, helped by the canards.
  const moving = t.parts.map(({ name, geo, at, axis }) => { const m = new THREE.Mesh(geo, t.paint); m.position.copy(at); m.userData = { axis, name }; root.add(m); return m; }), controls = new Surfaces();
  root.userData.animate = (ac, dt) => {
    const a = controls.step(ac, dt), lift = { R: a.stabR, L: a.stabL };
    for (const m of moving) { const k = m.userData.name, side = k.at(-1); turn(m, k.startsWith('flap') ? lift[side] * 0.9 : k.startsWith('aileron') ? a[k] * 0.6 + lift[side] * 0.6 : k.startsWith('canard') ? -a[k] : a[k]); }
  };
  addFlames(root, flame, [[0, 0, 7.7]], 1.3);
  root.userData.flame = flame; root.userData.wingtip = [5.25, -0.32, 5.4];
  return root;
}

// ------------------------------------------------------------------ public

const cache = new Map();

/** Paint and build every aircraft once, so nothing hitches mid-fight. */
export function prepareJets(quality) {
  cache.clear();
  for (const kind of ['player', 'wingman']) cache.set(kind, buildHeron(quality, HERONS[kind]));
  for (const kind of ['fighter', 'ace']) cache.set(kind, shrikeTemplate(kind, quality));
}

export function buildJet(kind) {
  if (!cache.size) prepareJets('high');
  const group = new THREE.Group(), model = kind in HERONS ? cache.get(kind) : instanceShrike(cache.get(kind));
  group.add(model);
  group.scale.setScalar(SCALE);
  if (kind === 'player') model.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = true; });
  group.userData = { flame: model.userData.flame, animate: model.userData.animate, model, wingtip: model.userData.wingtip.map((v) => v * SCALE) };
  return group;
}
