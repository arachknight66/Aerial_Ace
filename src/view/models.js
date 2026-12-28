import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildJet, body, foil, mirrored, flameMaterial } from './jets.js';
import { structureMaterial } from './pbr.js';
import { FX_LAYER } from './vapour.js';
import { LAMP } from '../sim/stealth.js';
import { GROUND } from '../sim/config.js';

// Ground targets, built from code like everything else. Aircraft live in jets.js.

const paint = (geo, hex) => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
};

// ------------------------------------------------------------------ ground targets

const at = (g, x, y, z) => g.translate(x, y, z);
const box = (w, h, d, x, y, z, c) => paint(at(new THREE.BoxGeometry(w, h, d), x, y, z), c);

/** A hull from its deck outline: half-breadth at stations bow to stern, drawn in towards the waterline. */
function hull(length, beam, depth, c) {
  const h = length / 2, half = [[-h, 0.02], [-h * 0.8, 0.36], [-h * 0.5, 0.8], [-h * 0.15, 1], [h * 0.7, 0.96], [h, 0.8]], shape = new THREE.Shape();
  half.forEach(([z, b], i) => shape[i ? 'lineTo' : 'moveTo'](b * beam / 2, z)); [...half].reverse().forEach(([z, b]) => shape.lineTo(-b * beam / 2, z));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }); g.rotateX(Math.PI / 2); // deck at y = 0, keel below
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i), low = p.getY(i) < -depth / 2, bow = Math.max(0, -z / h - 0.35); if (low) p.setX(i, p.getX(i) * 0.72); p.setY(i, p.getY(i) + bow * bow * depth * 0.9); if (low && z < -h * 0.7) p.setZ(i, z + length * 0.045); }
  g.computeVertexNormals();
  return paint(g, c);
}

function warship(L, big) {
  const grey = 0x6f767c, light = 0x868d92, dark = 0x2b2f33, deck = big ? 9 : 6, k = L / 80, parts = [paint(at(hull(L, L * 0.13, deck + 5, grey), 0, deck, 0), grey)];
  const b = (w, h, d, y, z, c = light) => parts.push(box(w, h, d, 0, deck + y + h / 2, z, c)), tube = (r0, r1, h, x, y, z, c) => parts.push(paint(at(new THREE.CylinderGeometry(r0, r1, h, 12), x, deck + y + h / 2, z), c));
  b(8 * k * 0.8, 4, 34 * k, 0, 2 * k); b(7 * k * 0.8, 3.4, 13 * k, 4, -8 * k); b(6 * k * 0.8, 0.9, 13.2 * k, 5.6, -8 * k, dark); b(5 * k * 0.8, 3, 7 * k, 7.4, -7 * k);
  tube(0.4, 1.3 * k, 13, 0, 9, -4 * k, grey); b(6 * k, 0.4, 0.5, 17, -4 * k, dark); b(3.4 * k, 0.4, 0.5, 20, -4 * k, dark); // mast and yards
  b(4 * k * 0.8, 6, 6 * k, 3.6, 6 * k); b(3 * k * 0.8, 1, 5 * k, 9.5, 6 * k, dark); // funnel
  const gun = (z, way) => { b(3.4 * k, 2.4, 4.4 * k, 0, z); const t = new THREE.CylinderGeometry(0.16 * k, 0.22 * k, 6 * k, 8); t.rotateX(Math.PI / 2 - 0.2 * way); parts.push(paint(at(t, 0, deck + 2, z - way * 4.6 * k), dark)); };
  gun(-24 * k, 1);
  if (big) { gun(-31 * k + 18 * k, 1); b(6 * k, 5, 15 * k, 3, 17 * k); b(3.6 * k, 3, 3.6 * k, 8, 17 * k, dark); gun(29 * k, -1); for (const x of [-1, 1]) for (const z of [-4, 0, 4]) parts.push(box(1.3 * k, 1.3 * k, 3.6 * k, x * 3.9 * k, deck + 6, 12 * k + z * k, dark)); }
  else for (const x of [-1, 1]) { const t = box(1.6, 1.6, 8, 0, 0, 0, dark); t.rotateX(0.2); t.rotateY(x * 0.35); parts.push(at(t, x * 2.4, deck + 5.4, 13)); }
  parts.push(box(6 * k, 0.25, 11 * k, 0, deck + 0.15, 33 * k, 0x3c4146)); // flight deck
  return { parts, top: deck + 22, z: -4 * k };
}

let steelMat, matteMat;
const steel = () => (steelMat ??= structureMaterial({ metalness: 0.2, roughness: 0.85, scale: 0.05 }));
const concreteMat = () => (matteMat ??= structureMaterial());

let beamMat;
/** A searchlight's beam: dusty air lit from inside, brightest near the lamp. Its shape is the one the game tests against. */
function buildBeam() {
  const L = GROUND.lamp.range, g = new THREE.ConeGeometry(1, 1, 40, 12, true); g.translate(0, -0.5, 0); g.rotateX(Math.PI / 2); // apex at the origin, opening towards -z
  g.scale(Math.tan(LAMP.half) * L, Math.tan(LAMP.top / 2) * L, L); g.rotateX(LAMP.top / 2 - 0.02);
  beamMat ??= new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN, vP; varying float vZ; void main(){ vZ = length(position) / ' + L.toFixed(1) + '; vN = mat3(modelMatrix) * normal; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vN, vP; varying float vZ;
      void main(){ float rim = abs(dot(normalize(vN), normalize(cameraPosition - vP)));
        float a = pow(max(0.0, 1.0 - vZ), 1.6) * (0.05 + 0.6 * exp(-vZ * 14.0)) * smoothstep(0.0, 0.55, rim) * smoothstep(3.0, 60.0, distance(cameraPosition, vP));
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.8) * a, a); }`,
  });
  const beam = new THREE.Mesh(g, beamMat); beam.layers.set(FX_LAYER); beam.renderOrder = 5;
  return beam;
}

const beaconMat = {};
const beacon = (color, y, r = 0.9) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), beaconMat[color] ??= new THREE.MeshBasicMaterial({ color: new THREE.Color(...{ red: [6, 0.4, 0.25], amber: [6, 3, 0.7] }[color]) })); m.position.y = y; return m; };

export function buildGround(kind) {
  const matte = ['hangar', 'tank', 'ship', 'cruiser', 'relay', 'archive', 'lamp'].includes(kind) ? steel() : concreteMat();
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
    spinner = new THREE.Mesh(paint(at(dish, 0, 0, -5), 0xb9b6a8), structureMaterial({ metalness: 0.55, roughness: 0.6, side: THREE.DoubleSide }));
    spinner.position.y = 13;
  } else if (kind === 'tank') {
    parts.push(paint(at(new THREE.CylinderGeometry(13, 13, 15, 24), 0, 1, 0), 0xb7b2a4), paint(at(new THREE.CylinderGeometry(13.2, 13.2, 1.4, 24), 0, 5, 0), 0xa4442f));
  } else if (kind === 'hangar') {
    const roof = new THREE.CylinderGeometry(24, 24, 60, 20, 1, false, 0, Math.PI); roof.rotateZ(Math.PI / 2); roof.rotateY(Math.PI / 2); roof.rotateX(0);
    const arch = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2); arch.scale(24, 17, 34);
    parts.push(paint(at(arch, 0, -5, 0), 0x6c7068), box(26, 11, 4, 0, 0, 32, dark), box(56, 3, 74, 0, -6, 0, concrete));
  }
  if (kind === 'ship' || kind === 'cruiser') {
    const s = warship(kind === 'ship' ? 80 : 165, kind === 'cruiser'); parts.push(...s.parts);
    spinner = new THREE.Mesh(box(kind === 'ship' ? 6 : 11, 1.6, 0.6, 0, 0, 0, 0x3a3f44), steel()); spinner.position.set(0, s.top, s.z);
  } else if (kind === 'lamp') { // a drum light on a post, and the beam it throws
    parts.push(box(9, 10, 9, 0, -3, 0, concrete), box(4, 7, 4, 0, 5, 0, olive));
    const drum = new THREE.CylinderGeometry(2.6, 2.6, 4, 20); drum.rotateX(Math.PI / 2);
    const head = new THREE.Group(), glass = new THREE.Mesh(new THREE.CircleGeometry(2.3, 24).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 11) })); glass.position.z = -2.05;
    head.add(new THREE.Mesh(paint(drum, dark), steel()), glass, buildBeam()); head.position.y = 10.5; group.add(head); group.userData.head = head;
  } else if (kind === 'relay' || kind === 'archive') { // lattice mast with drum aerials
    parts.push(box(16, 6, 16, 0, -1, 0, concrete), box(9, 4, 6, 11, 2, 0, 0x8d8b80));
    const bar = (x0, y0, z0, x1, y1, z1, r, c) => { const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), l = a.distanceTo(b), t = new THREE.CylinderGeometry(r, r, l, 5); t.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).divideScalar(l))); parts.push(paint(at(t, ...a.add(b).multiplyScalar(0.5).toArray()), c)); };
    const wide = (y) => 5.5 - 4.6 * (y / 62), corner = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    for (let i = 0; i < 8; i++) { const y0 = 2 + i * 7.5, y1 = y0 + 7.5, a = wide(y0), b = wide(y1), c = i % 2 ? 0xd8d4c8 : 0xb23a28;
      corner.forEach(([x, z], j) => { const [u, v] = corner[(j + 1) % 4]; bar(x * a, y0, z * a, x * b, y1, z * b, 0.34, c); bar(x * a, y0, z * a, u * b, y1, v * b, 0.17, c); bar(x * b, y1, z * b, u * b, y1, v * b, 0.17, c); }); }
    for (const [y, r] of [[30, 0], [38, 2.1], [46, 4.2]]) { const d = new THREE.CylinderGeometry(3, 3, 2, 18); d.rotateX(Math.PI / 2); d.translate(0, 0, wide(y) + 1.6); d.rotateY(r); parts.push(paint(at(d, 0, y, 0), 0xc9c8c0)); }
    bar(0, 60, 0, 0, 72, 0, 0.2, 0xb23a28);
  } else if (kind === 'dome') { // Halcyon: a pale faceted dome on a ring of buildings
    const d = new THREE.IcosahedronGeometry(36, 4); d.translate(0, 12, 0); const n = d.attributes.position.count, col = new Float32Array(n * 3), A = new THREE.Color(0x9fb9bd), B = new THREE.Color(0x7f9ca2);
    for (let i = 0; i < n; i++) (Math.floor(i / 3) * 7 % 5 < 2 ? A : B).toArray(col, i * 3);
    d.computeVertexNormals(); d.deleteAttribute('uv'); d.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(d);
    parts.push(paint(at(new THREE.CylinderGeometry(52, 54, 14, 32), 0, 3, 0), 0x8b8a86), paint(at(new THREE.CylinderGeometry(52.3, 52.3, 2, 32), 0, 7.5, 0), 0x25292c));
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, b = box(16, 20, 12, 0, 6, 62, 0x7b7a76); b.rotateY(a); parts.push(b); }
  }
  if (kind === 'parked') {
    const j = buildJet('fighter');
    j.position.y = -2.6;
    j.userData.model.children.forEach((c) => { if (c.material === j.userData.flame) c.visible = false; });
    group.add(j);
  } else group.add(new THREE.Mesh(mergeGeometries(parts), matte));
  if (kind === 'archive') group.add(beacon('amber', 73, 1.3)); if (kind === 'radar') group.add(beacon('red', 21));
  if (spinner) { group.add(spinner); group.userData.spinner = spinner; }
  return group;
}

// ------------------------------------------------------------------ Heron Two: a high-wing twin-jet transport

export function buildCourier() {
  const white = 0xd9dcdc, blue = 0x2f5f86, dark = 0x1a1d20, root = new THREE.Group(), flame = flameMaterial();
  const wing = { le0: [1.4, 2.3, -4.5], ch0: 5.6, le1: [17, 1.4, 0.2], ch1: 2, t: 0.12, n: [0, 1, 0] }, tail = { le0: [0, 8.2, 13.6], ch0: 3.4, le1: [6, 8.3, 15.6], ch1: 1.7, t: 0.09, n: [0, 1, 0] };
  const fuselage = body([[-16, 0.05, 0.05, 0.05, -0.6], [-15, 0.9, 0.8, 0.8, -0.45], [-13, 1.75, 1.7, 1.6, -0.1], [-10.5, 2.1, 2.3, 2.1, 0, 2.2], [4, 2.1, 2.3, 2.1, 0, 2.2], [9, 1.8, 2.1, 1.3, 0.4], [14, 0.9, 1.3, 0.6, 1.2], [17, 0.15, 0.3, 0.2, 1.9]]);
  const engine = body([[-6.6, 0.95, 0.95, 0.95, 0.4], [-6, 1.15, 1.15, 1.15, 0.4], [-3, 1.1, 1.1, 1.1, 0.4], [-1.6, 0.7, 0.7, 0.7, 0.45]], { x: 5.6, sides: 24 }), mouth = body([[-6.5, 0.9, 0.9, 0.9, 0.4], [-5.6, 0.2, 0.2, 0.2, 0.4]], { x: 5.6, sides: 20, inward: true });
  const pylon = box(0.3, 1.4, 3, 5.6, 1.5, -2.8, white), fin = foil({ le0: [0, 1.9, 9.5], ch0: 5.6, le1: [0, 8.3, 13.4], ch1: 3.6, t: 0.1, n: [1, 0, 0] });
  const both = (g) => [...g, ...mirrored(g)], parts = [paint(fuselage, white)];
  parts.push(...both(foil(wing)).map((g) => paint(g, white)), ...both(foil(tail)).map((g) => paint(g, blue)), ...fin.map((g) => paint(g, blue)), ...both([engine]).map((g) => paint(g, blue)), ...both([mouth]).map((g) => paint(g, dark)), ...both([pylon]).map((g) => paint(g, white)));
  parts.push(box(2.7, 0.55, 0.8, 0, 1.15, -13.5, dark), box(4.26, 0.3, 17, 0, 0.55, -2.5, blue));
  root.add(new THREE.Mesh(mergeGeometries(parts), structureMaterial({ metalness: 0.35, roughness: 0.45, scale: 0.05 })));
  root.userData = { flame, wingtip: [17, 1.4, 2], animate: null };
  return root;
}
