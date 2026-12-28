// The heightfield is a pure function of position, so physics, AI, radar
// line-of-sight and the renderer all agree without sharing any state.
// Progress along the mission corridor is s = -z (metres).

import { erode, erosionAt } from './erosion.js';
import { buildTown, roofAt, CELL, SIZE } from './town.js';
import { MAPS } from './maps.js';

export const TOWN_HALF = (CELL * SIZE) / 2;

// The map in play. These are live bindings: every importer sees the change setMap makes.
export let MAP, CORRIDOR_END, AIRFIELD, TOWNS;

/** Switch to another map. Cheap by itself; the first height asked for brings the rain, which is not. */
export function setMap(id) {
  if (MAP?.id === id) return MAP;
  if (!MAPS[id]) throw new Error(`no map called ${id}`);
  MAP = { id, ...MAPS[id] }; CORRIDOR_END = MAP.length; AIRFIELD = MAP.airfield; weathered = false;
  TOWNS = MAP.towns.map((t) => ({ ...t, x: t.off == null ? t.x : Math.round(valleyCenter(t.s)) + t.off, plan: buildTown(t.seed) }));
  return MAP;
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

function hash(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise in [0, 1] with quintic interpolation. */
export function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash(ix, iz), b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Ridged multifractal in roughly [0, 1]: sharp crests, smooth basins. */
function ridged(x, z) {
  let sum = 0, amp = 0.5, weight = 1;
  for (let i = 0; i < 6; i++) {
    let n = 1 - Math.abs(noise(x, z) * 2 - 1);
    n *= n;
    sum += n * amp * weight;
    weight = clamp01(n * 1.6);
    const rx = x * 1.62 - z * 1.18 + 17.3; // rotate each octave to hide the lattice
    z = x * 1.18 + z * 1.62 - 9.1;
    x = rx;
    amp *= 0.5;
  }
  return sum;
}

/** Piecewise-linear profile lookup: [[s, value], ...] */
function profile(table, s) {
  if (s <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (s < table[i][0]) {
      const [s0, a] = table[i - 1], [s1, b] = table[i];
      return lerp(a, b, smoothstep(s0, s1, s));
    }
  }
  return table[table.length - 1][1];
}

/** Lateral centre of the river valley, i.e. the low-level route. */
export function valleyCenter(s) {
  const [a, la, pa, b, lb, pb] = MAP.path, c = MAP.calm;
  const calm = c ? 1 - 0.85 * smoothstep(c[0], c[1], s) * (1 - smoothstep(c[2], c[3], s)) : 1;
  return (a * Math.sin(s / la + pa) + b * Math.sin(s / lb + pb)) * calm;
}

export const valleyWidth = (s) => profile(MAP.valley, s);

/** 0 over open sea, 1 inland. */
export function landAt(x, z) {
  if (!MAP.coast) return 1;
  const s = -z, coast = (noise(x / 1900 + 40, z / 1900) - 0.5) * 2600, c = MAP.coast;
  return smoothstep(c[0], c[1], s + coast) * (1 - smoothstep(c[2], c[3], s + coast));
}

/** How much of the open sea's swell reaches a point: 1 offshore, a little inside a fjord, 0 on a lake. */
export const swellAt = (x, z) => Math.max(1 - landAt(x, z), MAP.swell ?? 0);

/** Hard and soft beds of rock wear at different rates: cliffs, then ledges. */
function terrace(h, step) {
  const n = h / step, k = Math.floor(n), f = n - k;
  return (k + 0.22 * f + 0.78 * smoothstep(0.34, 0.6, f)) * step;
}

/** Wind-blown sand: long gentle windward slopes and steep lee faces. */
function dune(x, z) {
  const bend = noise(x / 900, z / 900) * 5 + noise(x / 260, z / 260) * 0.9, a = (x * 0.8 + z * 0.35) / 330 + bend, f = a - Math.floor(a);
  return (f < 0.72 ? smoothstep(0, 0.72, f) : 1 - smoothstep(0.72, 1, f)) * noise(x / 700 + 9, z / 700);
}

/** The land before rain, and how free it is to erode (0 on the river, runway and streets). */
function form(x, z) {
  const s = -z, land = landAt(x, z);
  free = 0;
  if (land <= 0) return -60;

  const d = Math.abs(x - valleyCenter(s));
  const w = profile(MAP.valley, s), F = MAP.floor;
  const rise = smoothstep(w * 0.45, w * 1.7 + 350, d);
  const rough = (noise(x / 160, z / 160) * 16 + noise(x / 47 + 9, z / 47) * 5) * F.rough;
  let floor = F.base + rough + noise(x / 900, z / 900) * F.hills;
  if (MAP.dunes) floor += dune(x, z) * MAP.dunes;
  if (MAP.islands) floor += smoothstep(0.66, 0.86, noise(x / 760 + 5, z / 760)) * (90 + rough * 5) * smoothstep(260, 620, d);
  const river = 1 - smoothstep(60 * MAP.river.width, 170 * MAP.river.width, d + (noise(x / 300, z / 300) - 0.5) * 70);
  floor = lerp(floor, MAP.river.bed, river);

  let h = floor;
  if (rise > 0) {
    let high = ridged(x / 5200 + 3.7 + MAP.shift, z / 5200 + 1.3) * profile(MAP.peaks, s);
    if (MAP.mesa) high = terrace(high * 1.15, MAP.mesa) * (0.94 + 0.12 * noise(x / 210, z / 210));
    h += (high + rough - (F.base < 0 ? F.base * 1.3 : 0)) * rise;
  }

  // The enemy airfield sits on a graded plateau.
  const px = Math.abs(x - AIRFIELD.x - 900) - AIRFIELD.halfWidth;
  const ps = Math.abs(s - AIRFIELD.s) - AIRFIELD.halfLength;
  const pad = 1 - smoothstep(0, 420, Math.max(px, ps));
  h = lerp(h, AIRFIELD.height, pad);

  let built = pad;
  for (const t of TOWNS) {
    if (Math.abs(s - t.s) > 1100) continue;
    const g = 1 - smoothstep(0, 380, Math.max(Math.abs(x - t.x), Math.abs(s - t.s)) - TOWN_HALF);
    h = lerp(h, t.height, g); built = Math.max(built, g);
  }
  free = land * (1 - river) * (1 - built) * smoothstep(0, 0.12, rise);
  return lerp(-60, h, land);
}
let free = 0;

/** Rain on the whole map. Takes a second or two, once per map; anything asking for a height triggers it. */
export function weather() {
  if (weathered) return;
  weathered = true;
  erode(MAP.id, form, (x, z) => { form(x, z); return free; });
}
let weathered = false;

export function heightAt(x, z) {
  if (!weathered) weather();
  const h = form(x, z);
  return free > 0 ? h + erosionAt(x, z) : h;
}

/** Whatever a falling aircraft meets first: ground, sea or a roof. */
export function surfaceAt(x, z) {
  for (const t of TOWNS) {
    const dx = x - t.x, dz = z + t.s;
    if (Math.abs(dx) < TOWN_HALF && Math.abs(dz) < TOWN_HALF) return t.height + roofAt(t.plan, dx, dz);
  }
  return Math.max(0, heightAt(x, z));
}

/** True when the straight segment a-b clears the terrain. */
export function lineOfSight(a, b, samples = 14) {
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    if (surfaceAt(lerp(a.x, b.x, t), lerp(a.z, b.z, t)) > lerp(a.y, b.y, t)) return false;
  }
  return true;
}

setMap('coast');
