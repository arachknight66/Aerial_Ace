import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL } from '../sim/town.js';
import { TOWNS, TOWN_HALF } from '../sim/terrain.js';
import { aerialMaterial } from './atmosphere.js';
import { surfaces } from './pbr.js';

// Draws the towns that wave function collapse laid out. Windows use interior
// mapping: the shader follows your line of sight through the glass into a box-shaped
// room and works out which wall, floor or lamp it hits. The rooms have real parallax
// as you fly past, yet not one of them exists as geometry.

const WALLS = [0xc9bda9, 0xd8c8a8, 0xa8a39b, 0xe0d8c8, 0x9a9896, 0xb98468, 0xa9b4bb, 0xc79a6a].map((h) => new THREE.Color(h));
const WIN = '3.4', FLOOR = '3.6';

function tag(geometry, color, info) { // info: seed, style (0 plain, 1 windows, 2 curtain wall), width, height
  const g = geometry.index ? geometry.toNonIndexed() : geometry, n = g.attributes.position.count, c = new Float32Array(n * 3), f = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { color.toArray(c, i * 3); f.set(info, i * 4); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('info', new THREE.BufferAttribute(f, 4));
  return g;
}

/** A box whose side UVs run in metres along each wall. */
function block(q, base, style, color, seed) {
  const g = new THREE.BoxGeometry(q.w, q.h, q.d), uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) { const wide = Math.abs(n.getX(i)) > 0.5 ? q.d : q.w; uv.setXY(i, uv.getX(i) * wide, uv.getY(i) * q.h + base); }
  g.translate(q.x, base + q.h / 2, q.z);
  const out = tag(g, color, [seed, style, 0, base + q.h]), info = out.attributes.info, N = out.attributes.normal;
  for (let i = 0; i < info.count; i++) { info.setZ(i, Math.abs(N.getX(i)) > 0.5 ? q.d : q.w); if (Math.abs(N.getY(i)) > 0.5) info.setY(i, 0); }
  return out;
}

function facade() {
  return aerialMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }), {
    uniforms: { uWall: { value: surfaces().concrete } },
    vertexCommon: 'attribute vec4 info; varying vec4 vInfo; varying vec2 vWall; varying vec3 vFace;',
    vertex: 'vInfo = info; vWall = uv; vFace = normal;',
    common: `varying vec4 vInfo; varying vec2 vWall; varying vec3 vFace; uniform sampler2D uWall; uniform float uLit; float glass = 0.0; vec3 room = vec3(0.0);
      float h1(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      /** Where does this line of sight end inside a room w x h x deep? */
      vec3 interior(vec2 at, vec3 ray, vec3 size, vec3 id, out float lamp) {
        vec3 p = vec3(at, 0.0), t = (step(vec3(0.0), ray) * size - p) / (abs(ray) + 1e-4) * sign(ray + 1e-6); t = abs(t);
        float a = h1(id + 1.0), b = h1(id + 7.0); vec3 paint = mix(vec3(0.62, 0.55, 0.44), mix(vec3(0.42, 0.5, 0.52), vec3(0.6, 0.42, 0.34), b), a * a), c;
        float k = min(t.x, min(t.y, t.z)); vec3 q = p + ray * k; lamp = 0.0;
        if (k == t.z) { c = paint; vec2 door = abs(q.xy - vec2(size.x * (0.25 + 0.5 * b), 1.05)); if (door.x < 0.45 && door.y < 1.05) c *= 0.4; vec2 art = abs(q.xy - vec2(size.x * (0.75 - 0.5 * b), 1.9)); if (art.x < 0.5 && art.y < 0.35) c = vec3(b, a, 0.4) * 0.5; }
        else if (k == t.x) c = paint * 0.8; else if (ray.y < 0.0) c = mix(vec3(0.28, 0.19, 0.12), vec3(0.2, 0.21, 0.23), step(0.5, b)); else { c = vec3(0.7); vec2 l = abs(q.xz - size.xz * 0.5); lamp = step(l.x, 0.75) * step(l.y, 0.3); }
        // A flat layer halfway in stands for furniture.
        float m = (size.z * (0.35 + 0.3 * a)) / max(ray.z, 1e-4); vec3 s = p + ray * m; if (m < k && s.x > size.x * 0.2 * b && s.x < size.x * (0.45 + 0.4 * a) && s.y < 0.75 + 0.5 * step(0.6, b)) { c = mix(vec3(0.16, 0.1, 0.07), vec3(0.2, 0.24, 0.3), a); lamp = 0.0; q = s; }
        return c * (1.0 - 0.45 * q.z / size.z);
      }`,
    color: `{
      vec4 wall = texture2D(uWall, (abs(vFace.y) > 0.5 ? vWorldP.xz : vWall) / 9.0); diffuseColor.rgb *= 0.6 + 0.65 * wall.a;
      if (vInfo.y > 0.5 && abs(vFace.y) < 0.5) {
        float curtain = step(1.5, vInfo.y), count = max(1.0, floor(vInfo.z / ${WIN})), wide = vInfo.z / count; vec2 g = vec2(vWall.x / wide, vWall.y / ${FLOOR}), id = floor(g), f = fract(g), px = fwidth(g);
        vec2 lo = mix(vec2(0.17, 0.24), vec2(0.035, 0.06), curtain), hi = mix(vec2(0.83, 0.84), vec2(0.965, 0.97), curtain);
        vec2 in01 = smoothstep(lo - px, lo + px, f) * (1.0 - smoothstep(hi - px, hi + px, f)); float inside = step(vWall.y, vInfo.w - 0.9), sharp = 1.0 - smoothstep(0.35, 0.9, max(px.x, px.y));
        glass = mix((hi.x - lo.x) * (hi.y - lo.y), in01.x * in01.y, sharp) * inside;
        diffuseColor.rgb *= 1.0 - 0.35 * (1.0 - glass) * step(f.y, 0.1);                  // floor lines
        vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), vFace)), D = normalize(vWorldP - cameraPosition), ray = vec3(dot(D, T), D.y, max(-dot(D, vFace), 1e-3)), who = vec3(id, floor(vInfo.x * 999.0));
        float lamp, lit = step(1.0 - uLit, h1(who + 3.0)), blind = step(0.72, h1(who + 11.0)) * step(1.0 - 0.75 * h1(who + 13.0), (f.y - lo.y) / (hi.y - lo.y));
        vec3 seen = interior(vec2(f.x * wide, f.y * ${FLOOR}), ray, vec3(wide, ${FLOOR}, 5.5), who, lamp), glow = mix(vec3(1.0, 0.62, 0.3), vec3(0.85, 0.93, 1.0), step(0.7, h1(who + 5.0)));
        vec3 day = skyLight(vFace) * 0.9 + uSunLight * max(dot(vFace, uSunDir), 0.0) * 0.35;
        room = seen * (day * 0.5 + lit * glow * 0.75) + lamp * lit * glow * 5.0; room = mix(room, vec3(0.62, 0.58, 0.5) * (day * 0.6 + lit * glow * 0.4), blind);
        room = mix(vec3(0.16, 0.13, 0.1) * (day + 0.38 * glow), room, sharp);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.016, 0.018), glass);
      }
    }`,
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.07, glass);',
    emissive: '{ float facing = max(dot(normalize(cameraPosition - vWorldP), vFace), 0.0); totalEmissiveRadiance += room * glass * (1.0 - 0.9 * pow(1.0 - facing, 4.0)) * 0.85; }',
  });
}

/** Streets, pavements and yards for a whole town, painted once from its tiles. */
function streets(town) {
  const cv = document.createElement('canvas'), S = 2048, k = S / (TOWN_HALF * 2); cv.width = cv.height = S;
  const c = cv.getContext('2d'); c.fillStyle = '#6b685f'; c.fillRect(0, 0, S, S);
  c.scale(k, k); c.translate(TOWN_HALF, TOWN_HALF);
  for (const row of town.plan.cells) for (const cell of row) {
    c.save(); c.translate(cell.x, cell.z);
    const H = CELL / 2, box = (color, x, y, w, h) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
    if (cell.kind === 'park') { box('#4c5533', -H, -H, CELL, CELL); c.strokeStyle = '#8b8069'; c.lineWidth = 2.4; c.beginPath(); c.arc(0, 0, 17, 0, 7); c.moveTo(-H, 0); c.lineTo(H, 0); c.moveTo(0, -H); c.lineTo(0, H); c.stroke(); }
    else if (cell.edges.includes('road')) {
      box('#77746c', -H, -H, CELL, CELL); const on = cell.edges.map((e) => e === 'road'), W = 9;
      const arm = (color, w, from) => on.forEach((o, i) => { if (!o) return; c.save(); c.rotate(i * Math.PI / 2); box(color, -w, -H, w * 2, H - from); c.restore(); });
      arm('#8d897e', W + 4.5, -W - 4.5); arm('#35363a', W, -W);
      on.forEach((o, i) => { if (!o) return; c.save(); c.rotate(i * Math.PI / 2); for (let y = -H + 2; y < (on.filter(Boolean).length > 2 ? -W - 6 : -2); y += 7) box('#c9c5b4', -0.22, y, 0.44, 3.6); if (on.filter(Boolean).length > 2) for (let x = -W + 1; x < W; x += 2) box('#c4c1b6', x, -W - 4.5, 1, 3.4); c.restore(); });
    } else { box('#716e64', -H, -H, CELL, CELL); for (let i = 0; i < 7; i++) box(['#5d5b54', '#7c786c', '#585e41'][i % 3], Math.sin(i * 9 + cell.x) * 22, Math.cos(i * 7 + cell.z) * 22, 6, 4); }
    c.restore();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Returns the wall material, which outlives any one map. */
let wallMaterial;
export function buildCities(scene, paving) {
  const walls = wallMaterial ??= facade(), beacon = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.5, 0.25) });
  for (const town of TOWNS) {
    const parts = [], lights = [];
    for (const row of town.plan.cells) for (const cell of row) for (const q of cell.boxes) {
      const color = WALLS[Math.floor(q.seed * WALLS.length)].clone().multiplyScalar(0.75 + 0.4 * ((q.seed * 13) % 1)), base = -4;
      parts.push(block({ ...q, h: q.h + 4 }, base, q.works ? 0 : q.tower ? 2 : 1, color, q.seed));
      const lip = color.clone().multiplyScalar(0.8); // parapet and rooftop plant
      for (const [x, z, w, d] of [[0, q.d / 2 - 0.3, q.w, 0.6], [0, -q.d / 2 + 0.3, q.w, 0.6], [q.w / 2 - 0.3, 0, 0.6, q.d], [-q.w / 2 + 0.3, 0, 0.6, q.d]]) parts.push(block({ x: q.x + x, z: q.z + z, w, d, h: 1.1 }, q.h - 0.1, 0, lip, 0));
      for (let i = 0; i < 2 + Math.floor(q.seed * 3); i++) { const a = (q.seed * (17 + i * 31)) % 1, b = (q.seed * (29 + i * 53)) % 1; parts.push(block({ x: q.x + (a - 0.5) * q.w * 0.6, z: q.z + (b - 0.5) * q.d * 0.6, w: 2 + a * 4, d: 2 + b * 3, h: 1.4 + a * 2 }, q.h, 0, new THREE.Color(0x8b8d8c), 0)); }
      if (q.works) { const g = new THREE.CylinderGeometry(1.3, 1.9, 22, 10); g.translate(q.x + q.w * 0.35, q.h + 6, q.z); parts.push(tag(g, new THREE.Color(0x8a5a48), [0, 0, 0, 0])); }
      if (q.tower) { const g = new THREE.CylinderGeometry(0.12, 0.3, 14, 5); g.translate(q.x, q.h + 7, q.z); parts.push(tag(g, new THREE.Color(0x55585a), [0, 0, 0, 0])); lights.push([q.x, q.h + 14.2, q.z]); }
    }
    const group = new THREE.Group(); group.position.set(town.x, town.height, -town.s);
    group.add(new THREE.Mesh(mergeGeometries(parts), walls));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(TOWN_HALF * 2, TOWN_HALF * 2).rotateX(-Math.PI / 2), paving({ map: streets(town), polygonOffsetFactor: -3, polygonOffsetUnits: -30 })); floor.position.y = 0.4; group.add(floor);
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 8, 6), beacon, lights.length), m = new THREE.Matrix4(); lights.forEach((p, i) => lamps.setMatrixAt(i, m.makeTranslation(...p))); group.add(lamps);
    scene.add(group);
  }
  return walls;
}
