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

const rod = (x0, y0, z0, x1, y1, z1, r, c, sides = 5) => {
  const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), l = a.distanceTo(b), t = new THREE.CylinderGeometry(r, r, l, sides);
  t.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).divideScalar(l)));
  return paint(at(t, ...a.add(b).multiplyScalar(0.5).toArray()), c);
};
const RUBBER = 0x16171a;
/** A military truck, 2.6 m wide: cab at the front (-z), chassis, axles at the given stations. */
function truck(length, axles, c) {
  const h = length / 2, parts = [box(2.1, 0.45, length, 0, 1.05, 0, 0x23251f), box(2.5, 1.7, 2.1, 0, 2.05, -h + 1.05, c), box(2.3, 0.75, 0.12, 0, 2.35, -h + 0.02, RUBBER), box(2.54, 0.6, 1.1, 0, 2.4, -h + 1, RUBBER)];
  for (const z of axles) for (const x of [-1.08, 1.08]) { const w = new THREE.CylinderGeometry(0.6, 0.6, 0.42, 14); w.rotateZ(Math.PI / 2); parts.push(paint(at(w, x, 0.6, z), RUBBER)); }
  return parts;
}

/** Everything that stands on land, in metres, with the ground at y = 0. */
export function buildGround(kind) {
  const matte = ['tank', 'ship', 'cruiser', 'relay', 'archive', 'lamp'].includes(kind) ? steel() : concreteMat();
  const group = new THREE.Group(), parts = [];
  const olive = 0x4d5140, dark = 0x2c2e29, concrete = 0x5f5e58, earth = 0x5a5240;
  let spinner = null;
  if (kind === 'sam') { // a launcher truck with four canisters raised, on a scraped pad
    parts.push(paint(at(new THREE.CylinderGeometry(7, 13, 1.8, 24), 0, -0.86, 0), earth), ...truck(10, [-3.6, -1.6, 2, 3.6], olive), box(2.2, 0.5, 2.4, 0, 1.6, 3.2, dark));
    for (const x of [-0.42, 0.42]) for (const d of [0, 0.86]) parts.push(rod(x, 1.9 + d * 0.3, 3.4 - d, x, 7.8 + d * 0.3, 1.4 - d, 0.38, 0x5b5f4c, 12), rod(x, 7.7 + d * 0.3, 1.43 - d, x, 7.95 + d * 0.3, 1.35 - d, 0.4, 0x8d8a78, 12));
    for (const x of [-1.7, 1.7]) for (const z of [-0.4, 4.6]) parts.push(box(1.2, 0.2, 0.3, x * 0.85, 1, z, dark), rod(x, 1, z, x, 0.05, z, 0.1, dark), box(0.6, 0.1, 0.6, x, 0.08, z, dark));
  } else if (kind === 'aaa') { // a twin 35 mm mount inside sandbags
    for (let i = 0; i < 22; i++) for (const up of [0, 1, 2]) { const a = (i + up * 0.5) / 22 * Math.PI * 2; if (i === 0) continue; const b = box(1.35, 0.42, 0.6, 0, 0.1 + up * 0.38, 4.6, up % 2 ? 0x74694f : 0x6a604a); b.rotateY(a); parts.push(b); }
    parts.push(paint(at(new THREE.CylinderGeometry(4.4, 5.6, 1, 18), 0, -0.48, 0), earth), box(1.6, 0.6, 2.2, 0, 0.6, 0, olive), box(1.3, 1, 1.4, 0, 1.4, 0.2, olive), box(1.9, 1.2, 0.08, 0, 1.9, -0.7, olive));
    for (const x of [-0.5, 0.5]) parts.push(rod(x, 1.7, 0.2, x, 4.1, -3.1, 0.06, dark, 8), rod(x, 3.95, -2.9, x, 4.2, -3.25, 0.1, dark, 8), box(0.25, 0.5, 0.9, x * 1.9, 1.7, 0.3, dark));
  } else if (kind === 'radar') { // a search radar on its truck, mast up
    parts.push(paint(at(new THREE.CylinderGeometry(7, 13, 1.8, 24), 0, -0.86, 0), earth), ...truck(10.5, [-3.8, 1.6, 3.1], olive), box(2.5, 2.2, 3.4, 0, 2.4, -1.2, 0x565b47), rod(0, 1.2, 3, 0, 8.4, 3, 0.28, dark, 10));
    for (const x of [-1.9, 1.9]) parts.push(rod(x, 0, 4.6, 0, 4.4, 3, 0.07, dark), rod(x, 0, 1.6, 0, 4.4, 3, 0.07, dark));
    const face = [box(8.6, 0.16, 0.16, 0, 0, 0, dark), box(8.6, 0.16, 0.16, 0, 4, 0, dark), box(1, 0.9, 1.2, 0, 0.9, 0.7, dark)];
    for (let i = 0; i <= 12; i++) { const x = -4.3 + i * 8.6 / 12; face.push(box(0.1, 4, 0.12, x, 2, -0.35 * (1 - (x / 4.3) ** 2), 0x7b7d6c)); }
    for (let i = 1; i < 8; i++) face.push(box(8.6, 0.06, 0.1, 0, i * 0.5, -0.12, 0x7b7d6c));
    spinner = new THREE.Mesh(mergeGeometries(face), structureMaterial({ metalness: 0.4, roughness: 0.7, side: THREE.DoubleSide }));
    spinner.position.set(0, 8.4, 3);
  } else if (kind === 'tank') { // a fuel tanker with its trailer
    const drum = (z, l) => { const t = new THREE.CylinderGeometry(1.2, 1.2, l, 20); t.rotateX(Math.PI / 2); parts.push(paint(at(t, 0, 2.5, z), 0x5d6150)); for (const e of [-0.42, 0, 0.42]) { const r = new THREE.CylinderGeometry(1.23, 1.23, 0.12, 20); r.rotateX(Math.PI / 2); parts.push(paint(at(r, 0, 2.5, z + e * l), 0x43473a)); } parts.push(box(0.6, 0.25, l * 0.8, 0, 3.75, z, dark)); };
    parts.push(...truck(10.5, [-3.9, 1.9, 3.3], olive)); drum(1.5, 7);
    parts.push(box(2.1, 0.35, 7.6, 0, 1.05, 10.4, 0x23251f)); drum(10.4, 7.4); for (const z of [8, 12.4]) for (const x of [-1.08, 1.08]) { const w = new THREE.CylinderGeometry(0.6, 0.6, 0.42, 14); w.rotateZ(Math.PI / 2); parts.push(paint(at(w, x, 0.6, z), RUBBER)); }
    for (const p of parts) p.translate(0, 0, -4);
  }
  if (kind === 'ship' || kind === 'cruiser') {
    const s = warship(kind === 'ship' ? 80 : 165, kind === 'cruiser'); parts.push(...s.parts);
    spinner = new THREE.Mesh(box(kind === 'ship' ? 6 : 11, 1.6, 0.6, 0, 0, 0, 0x3a3f44), steel()); spinner.position.set(0, s.top, s.z);
  } else if (kind === 'lamp') { // a 1.5 m searchlight on a steel tower, and the beam it throws
    for (const [x, z] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { parts.push(rod(x * 1.7, -1.5, z * 1.7, x * 0.8, 12.6, z * 0.8, 0.09, dark));
      for (let i = 0; i < 5; i++) { const y = i * 2.5, a = 1.7 - 0.9 * y / 12.6, b = 1.7 - 0.9 * (y + 2.5) / 12.6; parts.push(x === z ? rod(x * a, y, z * a, -x * b, y + 2.5, z * b, 0.045, dark) : rod(x * a, y, z * a, x * b, y + 2.5, -z * b, 0.045, dark)); } }
    parts.push(box(2.4, 0.15, 2.4, 0, 12.7, 0, olive), box(0.3, 1.2, 0.3, 0, 13.2, 0.5, dark));
    const drum = new THREE.CylinderGeometry(0.82, 0.82, 1.1, 20); drum.rotateX(Math.PI / 2);
    const head = new THREE.Group(), glass = new THREE.Mesh(new THREE.CircleGeometry(0.74, 24).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 11) })); glass.position.z = -0.57;
    head.add(new THREE.Mesh(paint(drum, dark), steel()), glass, buildBeam()); head.position.y = 14; group.add(head); group.userData.head = head;
  } else if (kind === 'relay' || kind === 'archive') { // a 72 m lattice mast with drum aerials
    const wide = (y) => 3.6 - 2.9 * (y / 62), corner = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    for (const [x, z] of corner) parts.push(box(1.6, 1.4, 1.6, x * 3.6, 0, z * 3.6, concrete));
    for (let i = 0; i < 12; i++) { const y0 = 0.5 + i * 5.1, y1 = y0 + 5.1, a = wide(y0), b = wide(y1), c = i % 4 < 2 ? 0xa04433 : 0xb9b6ac;
      corner.forEach(([x, z], j) => { const [u, v] = corner[(j + 1) % 4]; parts.push(rod(x * a, y0, z * a, x * b, y1, z * b, 0.13, c), rod(x * a, y0, z * a, u * b, y1, v * b, 0.06, c), rod(x * b, y1, z * b, u * b, y1, v * b, 0.06, c)); }); }
    for (const [y, r] of [[34, 0], [41, 2.1], [48, 4.2]]) { const d = new THREE.CylinderGeometry(1.5, 1.5, 1.1, 18); d.rotateX(Math.PI / 2); d.translate(0, 0, wide(y) + 0.9); d.rotateY(r); parts.push(paint(at(d, 0, y, 0), 0xa9a89f)); }
    parts.push(rod(0, 61, 0, 0, 72, 0, 0.07, 0xa04433));
  } else if (kind === 'dome') { // Halcyon: one weathered radome, half buried, 40 m across
    const d = new THREE.IcosahedronGeometry(20, 4); d.translate(0, 2, 0); const n = d.attributes.position.count, col = new Float32Array(n * 3), A = new THREE.Color(0x69706c), B = new THREE.Color(0x5d6562);
    for (let i = 0; i < n; i++) (Math.floor(i / 3) * 7 % 5 < 2 ? A : B).toArray(col, i * 3);
    d.computeVertexNormals(); d.deleteAttribute('uv'); d.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(d, paint(at(new THREE.CylinderGeometry(20.8, 23, 2.4, 40), 0, 0.4, 0), concrete));
  }
  if (kind === 'parked') { // on its wheels
    const j = buildJet('fighter'), leg = (x, z, h) => [rod(x, 0.4, z, x * 0.8, h, z - 0.1, 0.07, 0x9a9c98, 8), paint(at(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14).rotateZ(Math.PI / 2), x, 0.36, z), RUBBER)];
    j.position.y = 2.15;
    j.userData.model.children.forEach((c) => { if (c.material === j.userData.flame) c.visible = false; });
    group.add(j, new THREE.Mesh(mergeGeometries([...leg(1.5, 1.6, 1.9), ...leg(-1.5, 1.6, 1.9), ...leg(0, -4.2, 1.8)]), steel()));
  } else group.add(new THREE.Mesh(mergeGeometries(parts), matte));
  if (kind === 'archive') group.add(beacon('amber', 72.3, 0.4)); if (kind === 'radar') group.add(beacon('red', 13, 0.18));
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
