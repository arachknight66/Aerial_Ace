import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildJet } from './jets.js';
import { structureMaterial } from './pbr.js';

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

let steelMat, matteMat;
const steel = () => (steelMat ??= structureMaterial({ metalness: 0.6, roughness: 0.6, scale: 0.05 }));
const concreteMat = () => (matteMat ??= structureMaterial());

export function buildGround(kind) {
  const matte = kind === 'hangar' || kind === 'tank' ? steel() : concreteMat();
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
  if (kind === 'parked') {
    const j = buildJet('fighter');
    j.position.y = -2.6;
    j.userData.model.children.forEach((c) => { if (c.material === j.userData.flame) c.visible = false; });
    group.add(j);
  } else group.add(new THREE.Mesh(mergeGeometries(parts), matte));
  if (spinner) { group.add(spinner); group.userData.spinner = spinner; }
  return group;
}
