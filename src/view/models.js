import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Every aircraft and building is built from code: no model or texture files to load.

const paint = (geo, hex) => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
};

/** Skin a fuselage through superellipse stations: [z, halfWidth, halfHeight, centreY, exponent]. */
function loft(stations, sides = 22, x = 0) {
  const pos = [], idx = [];
  for (const [z, w, h, y, e = 2] of stations) {
    for (let i = 0; i < sides; i++) {
      const t = (i / sides) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      pos.push(x + w * Math.sign(c) * Math.abs(c) ** (2 / e), y + h * Math.sign(s) * Math.abs(s) ** (2 / e), z);
    }
  }
  for (let j = 0; j < stations.length - 1; j++) {
    for (let i = 0; i < sides; i++) {
      const a = j * sides + i, b = j * sides + ((i + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A flying surface with a diamond section: leading/trailing edge points at root and tip. */
function panel(rootLE, rootTE, tipLE, tipTE, thickness, normal = [0, 1, 0]) {
  const V = (a) => new THREE.Vector3(...a), n = V(normal).normalize();
  const mid = (a, b, k) => V(a).lerp(V(b), 0.42).addScaledVector(n, k);
  const rU = mid(rootLE, rootTE, thickness), rD = mid(rootLE, rootTE, -thickness);
  const tU = mid(tipLE, tipTE, thickness * 0.35), tD = mid(tipLE, tipTE, -thickness * 0.35);
  const [a, b, c, d] = [rootLE, rootTE, tipLE, tipTE].map(V);
  const quads = [[a, rU, tU, c], [rU, b, d, tU], [a, c, tD, rD], [rD, tD, d, b], [c, tU, d, tD], [a, rD, b, rU]];
  const pos = [];
  const centre = a.clone().add(b).add(c).add(d).multiplyScalar(0.25);
  for (const [p, q, r, s] of quads) {
    for (const tri of [[p, q, r], [p, r, s]]) {
      const nn = tri[1].clone().sub(tri[0]).cross(tri[2].clone().sub(tri[0]));
      const out = tri[0].clone().add(tri[1]).add(tri[2]).divideScalar(3).sub(centre);
      if (nn.dot(out) < 0) tri.reverse(); // keep faces outward for mirrored panels
      for (const v of tri) pos.push(v.x, v.y, v.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const mirror = (p) => [-p[0], p[1], p[2]];
function pair(rootLE, rootTE, tipLE, tipTE, th, normal = [0, 1, 0]) {
  return [panel(rootLE, rootTE, tipLE, tipTE, th, normal), panel(...[rootLE, rootTE, tipLE, tipTE].map(mirror), th, [-normal[0], normal[1], normal[2]])];
}

/** Panel lines and grime, evaluated in object space so no UVs are needed. */
function skinMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.25 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 cell = abs(fract(vec3(vObj.x / 1.3, vObj.y / 0.9 + 0.2, vObj.z / 1.75)) - 0.5);
        vec3 px = fwidth(vObj) / vec3(1.3, 0.9, 1.75);
        float line = max(smoothstep(0.492 - px.x, 0.5, cell.x), smoothstep(0.492 - px.z, 0.5, cell.z));
        line *= 1.0 - smoothstep(0.02, 0.09, max(px.x, px.z));
        float grime = 0.94 + 0.06 * sin(vObj.z * 2.1 + sin(vObj.x * 3.7) * 1.4);
        diffuseColor.rgb *= grime * (1.0 - 0.42 * line);`);
  };
  return m;
}

const glass = new THREE.MeshStandardMaterial({ color: 0x1a1208, roughness: 0.06, metalness: 0.95, envMapIntensity: 1.6 });
let skin;

const flameMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { power: { value: 0 }, time: { value: 0 } },
  vertexShader: `varying float vT; varying vec3 vN; varying vec3 vV; uniform float power; uniform float time;
    void main(){ vT = position.z; vec3 p = position; float wob = 1.0 + 0.06*sin(time*70.0 + position.z*9.0);
      p.z *= (0.25 + power*1.0)*wob; p.xy *= 0.75 + 0.25*power;
      vec4 mv = modelViewMatrix*vec4(p,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `varying float vT; varying vec3 vN; varying vec3 vV; uniform float power;
    void main(){ float t = clamp(vT/6.0,0.0,1.0); float core = pow(abs(dot(vN,vV)),1.5);
      float shock = 0.65 + 0.5*pow(abs(sin(t*15.0)),4.0)*(1.0-t);
      vec3 c = mix(vec3(0.55,0.75,1.6), vec3(2.2,0.75,0.2), smoothstep(0.0,0.75,t));
      gl_FragColor = vec4(c*shock*core*(1.0-t)*(0.25+power*2.0), 1.0); }`,
});

const LIVERY = {
  player: { base: 0x7f8c99, dark: 0x56626f, edge: 0xb9c2c9, accent: 0xe8a33d },
  fighter: { base: 0x5a5148, dark: 0x37332f, edge: 0x7b6f60, accent: 0xb5342a },
  ace: { base: 0x23262d, dark: 0x15171b, edge: 0xd9d2c0, accent: 0xd8b13a },
};

/** Twin-engine, twin-tail air-superiority layout for the player. */
function heron(c) {
  const parts = [];
  parts.push(paint(loft([[-9.4, 0.02, 0.02, -0.05], [-8.6, 0.24, 0.2, -0.03], [-7.2, 0.5, 0.46, 0.02], [-5.4, 0.74, 0.72, 0.1, 2.2], [-3.2, 0.95, 0.88, 0.12, 2.4], [-1, 1.25, 0.82, 0.05, 2.8], [2, 1.6, 0.72, 0, 3], [5, 1.5, 0.6, 0, 3], [7, 0.7, 0.34, 0.05, 2.4], [8, 0.2, 0.12, 0.08]]), c.base));
  for (const sx of [-1, 1]) {
    parts.push(paint(loft([[-3.3, 0.55, 0.62, -0.28, 5], [-1, 0.66, 0.74, -0.3, 4], [3, 0.74, 0.74, -0.18, 2.8], [6.4, 0.68, 0.68, -0.05, 2.1], [7.7, 0.55, 0.55, -0.03, 2]], 20, sx * 1.28), c.dark));
    const lip = new THREE.CircleGeometry(0.6, 4, Math.PI / 4); lip.scale(0.85, 1, 1); lip.rotateY(Math.PI); lip.translate(sx * 1.28, -0.28, -3.34);
    parts.push(paint(lip, 0x050505));
    const nozzle = new THREE.CylinderGeometry(0.56, 0.44, 0.9, 16, 1, true); nozzle.rotateX(-Math.PI / 2); nozzle.translate(sx * 1.28, -0.03, 8);
    parts.push(paint(nozzle, 0x2b2622));
    const plug = new THREE.CircleGeometry(0.5, 16); plug.translate(sx * 1.28, -0.03, 7.72);
    parts.push(paint(plug, 0x120d0a));
  }
  for (const g of pair([1.0, 0.12, -5.0], [1.6, 0.1, -0.6], [1.9, 0.08, -1.6], [2.0, 0.08, -0.6], 0.07)) parts.push(paint(g, c.base));
  for (const g of pair([1.5, 0.08, -1.7], [1.6, 0.05, 5.0], [6.4, -0.06, 2.8], [6.4, -0.06, 4.6], 0.17)) parts.push(paint(g, c.base));
  for (const g of pair([6.2, -0.05, 2.65], [6.2, -0.05, 4.65], [6.6, -0.06, 2.9], [6.6, -0.06, 4.6], 0.09)) parts.push(paint(g, c.accent));
  for (const g of pair([1.5, 0, 5.6], [1.5, 0, 8.4], [4.2, -0.04, 7.6], [4.2, -0.04, 9.0], 0.09)) parts.push(paint(g, c.dark));
  const cant = [0.94, -0.34, 0];
  for (const g of pair([1.45, 0.4, 3.4], [1.45, 0.4, 7.4], [2.45, 3.3, 6.5], [2.45, 3.3, 7.9], 0.09, cant)) parts.push(paint(g, c.base));
  for (const g of pair([2.32, 2.9, 6.05], [2.32, 2.9, 7.85], [2.47, 3.36, 6.5], [2.47, 3.36, 7.92], 0.075, cant)) parts.push(paint(g, c.accent));
  const spine = loft([[-3.4, 0.3, 0.3, 0.75], [-1.5, 0.42, 0.34, 0.72], [2, 0.3, 0.22, 0.62], [5, 0.1, 0.08, 0.55]]);
  parts.push(paint(spine, c.dark));
  const canopy = loft([[-6.2, 0.05, 0.05, 0.62], [-5.4, 0.36, 0.38, 0.72], [-4.4, 0.47, 0.55, 0.82], [-3.4, 0.42, 0.44, 0.86], [-2.4, 0.2, 0.18, 0.85]]);
  return { body: parts, canopy, nozzles: [[-1.28, -0.03, 8.35], [1.28, -0.03, 8.35]], wingtip: [6.6, -0.06, 4.2] };
}

/** Single-engine canard delta for the opposition: a different silhouette at a glance. */
function shrike(c) {
  const parts = [];
  parts.push(paint(loft([[-8.6, 0.02, 0.02, -0.1], [-7.6, 0.27, 0.25, -0.06], [-5.8, 0.58, 0.58, 0.02], [-3, 0.86, 0.92, 0.05, 2.3], [0, 1.02, 1.0, 0, 2.5], [4, 0.98, 0.92, 0, 2.2], [6.6, 0.74, 0.74, 0, 2]]), c.base));
  for (const sx of [-1, 1]) {
    parts.push(paint(loft([[-3.2, 0.34, 0.5, -0.1, 3], [-1, 0.42, 0.55, -0.1, 3], [2.5, 0.16, 0.24, -0.05]], 14, sx * 0.98), c.dark));
    const hole = new THREE.CircleGeometry(0.36, 12); hole.scale(0.8, 1.25, 1); hole.rotateY(Math.PI); hole.translate(sx * 0.98, -0.1, -3.23);
    parts.push(paint(hole, 0x050505));
  }
  const nozzle = new THREE.CylinderGeometry(0.72, 0.56, 1, 18, 1, true); nozzle.rotateX(-Math.PI / 2); nozzle.translate(0, 0, 7);
  const plug = new THREE.CircleGeometry(0.66, 16); plug.translate(0, 0, 6.65);
  parts.push(paint(nozzle, 0x2b2622), paint(plug, 0x120d0a));
  for (const g of pair([0.9, -0.15, -2.0], [0.9, -0.15, 5.9], [5.2, -0.3, 4.3], [5.2, -0.3, 5.5], 0.15)) parts.push(paint(g, c.base));
  for (const g of pair([3.9, -0.25, 2.45], [3.9, -0.25, 5.65], [5.25, -0.3, 4.3], [5.25, -0.3, 5.55], 0.1)) parts.push(paint(g, c.accent));
  for (const g of pair([0.7, 0.4, -4.4], [0.8, 0.4, -2.7], [2.7, 0.55, -2.7], [2.7, 0.55, -2.0], 0.05)) parts.push(paint(g, c.edge));
  parts.push(paint(panel([0, 0.7, 1.8], [0, 0.7, 6.7], [0, 3.7, 5.6], [0, 3.7, 7.1], 0.09, [1, 0, 0]), c.base));
  parts.push(paint(panel([0, 3.0, 4.72], [0, 3.0, 7.0], [0, 3.75, 5.6], [0, 3.75, 7.13], 0.08, [1, 0, 0]), c.accent));
  const canopy = loft([[-5.6, 0.05, 0.05, 0.5], [-4.8, 0.34, 0.34, 0.66], [-3.8, 0.43, 0.48, 0.8], [-2.8, 0.36, 0.36, 0.86], [-1.6, 0.14, 0.12, 0.86]]);
  return { body: parts, canopy, nozzles: [[0, 0, 7.4]], wingtip: [5.2, -0.3, 5.2] };
}

const cache = new Map();
const SCALE = 1.25; // slightly over life size so shapes read at dogfight ranges

export function buildJet(kind) {
  if (!cache.has(kind)) {
    const j = (kind === 'player' ? heron : shrike)(LIVERY[kind]);
    cache.set(kind, { ...j, body: mergeGeometries(j.body) });
  }
  const spec = cache.get(kind);
  skin ??= skinMaterial();
  const group = new THREE.Group();
  const body = new THREE.Mesh(spec.body, skin), canopy = new THREE.Mesh(spec.canopy, glass);
  body.castShadow = body.receiveShadow = kind === 'player';
  const flame = flameMaterial();
  const cone = new THREE.CylinderGeometry(0.03, 0.42, 6, 14, 8, true);
  cone.rotateX(Math.PI / 2); cone.translate(0, 0, 3);
  for (const [x, y, z] of spec.nozzles) {
    const f = new THREE.Mesh(cone, flame);
    f.position.set(x, y, z);
    if (spec.nozzles.length === 1) f.scale.setScalar(1.3);
    group.add(f);
  }
  group.add(body, canopy);
  group.scale.setScalar(SCALE);
  group.userData = { flame, wingtip: spec.wingtip.map((v) => v * SCALE) };
  return group;
}

export function buildMissile() {
  const parts = [];
  const tube = new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8); tube.rotateX(Math.PI / 2);
  const nose = new THREE.ConeGeometry(0.14, 0.6, 8); nose.rotateX(-Math.PI / 2); nose.translate(0, 0, -1.9);
  parts.push(paint(tube, 0xd8d8d4), paint(nose, 0x333333));
  for (const n of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    parts.push(paint(panel([n[0] * 0.1, n[1] * 0.1, 0.7], [n[0] * 0.1, n[1] * 0.1, 1.6], [n[0] * 0.55, n[1] * 0.55, 1.3], [n[0] * 0.55, n[1] * 0.55, 1.6], 0.02, [n[1], n[0], 0]), 0x9a9a96));
  }
  const g = mergeGeometries(parts);
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
}

// ------------------------------------------------------------------ ground targets

const at = (g, x, y, z) => g.translate(x, y, z);
const box = (w, h, d, x, y, z, c) => paint(at(new THREE.BoxGeometry(w, h, d), x, y, z), c);

export function buildGround(kind) {
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const group = new THREE.Group(), parts = [];
  const olive = 0x4d5140, dark = 0x2c2e29, concrete = 0x7f7d76;
  let spinner = null;
  if (kind === 'sam') {
    parts.push(box(16, 10, 16, 0, -5.5, 0, concrete), box(9, 2, 5, 0, 0.6, 0, olive), box(4, 2.5, 4, 0, 2.2, 0, dark));
    for (const x of [-1.6, 0, 1.6]) { const t = new THREE.CylinderGeometry(0.5, 0.5, 8, 8); t.rotateX(0.65); parts.push(paint(at(t, x, 5, 0), 0xc9c8bf)); }
  } else if (kind === 'aaa') {
    const pit = new THREE.CylinderGeometry(6, 7.5, 9, 10); parts.push(paint(at(pit, 0, -4, 0), 0x6f6652), box(3, 2.4, 3, 0, 1.6, 0, olive));
    for (const x of [-0.8, 0.8]) { const t = new THREE.CylinderGeometry(0.18, 0.22, 7, 6); t.rotateX(0.8); parts.push(paint(at(t, x, 4, 2), dark)); }
  } else if (kind === 'radar') {
    parts.push(box(20, 12, 20, 0, -5, 0, concrete), box(8, 5, 8, 0, 3, 0, 0x8d8b80), box(1.6, 8, 1.6, 0, 8, 0, dark));
    const dish = new THREE.SphereGeometry(7, 18, 8, 0, Math.PI * 2, 0, 0.75);
    dish.rotateX(Math.PI / 2); dish.scale(1.2, 0.8, 1);
    spinner = new THREE.Mesh(paint(at(dish, 0, 0, -5), 0xb9b6a8), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }));
    spinner.position.y = 13;
  } else if (kind === 'tank') {
    parts.push(paint(at(new THREE.CylinderGeometry(13, 13, 15, 24), 0, 1, 0), 0xb7b2a4), paint(at(new THREE.CylinderGeometry(13.2, 13.2, 1.4, 24), 0, 5, 0), 0xa4442f));
  } else if (kind === 'hangar') {
    const roof = new THREE.CylinderGeometry(24, 24, 60, 20, 1, false, 0, Math.PI); roof.rotateZ(Math.PI / 2); roof.rotateY(Math.PI / 2); roof.rotateX(0);
    const arch = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2); arch.scale(24, 17, 34);
    parts.push(paint(at(arch, 0, -5, 0), 0x6c7068), box(26, 11, 4, 0, 0, 32, dark), box(56, 3, 74, 0, -6, 0, concrete));
  }
  if (kind === 'parked') {
    const j = buildJet('fighter');
    j.position.y = -2.6;
    j.children.forEach((c) => { if (c.material === j.userData.flame) c.visible = false; });
    group.add(j);
  } else group.add(new THREE.Mesh(mergeGeometries(parts), matte));
  if (spinner) { group.add(spinner); group.userData.spinner = spinner; }
  return group;
}
