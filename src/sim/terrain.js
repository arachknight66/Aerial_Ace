// The heightfield is a pure function of position, so physics, AI, radar
// line-of-sight and the renderer all agree without sharing any state.
// Progress along the mission corridor is s = -z (metres).

import { erode, erosionAt } from './erosion.js';
import { buildTown, roofAt, CELL, SIZE } from './town.js';

export const CORRIDOR_END = 56000;
export const AIRFIELD = { s: 26800, x: 0, halfLength: 1500, halfWidth: 620, height: 34 };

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

const PEAKS = [[4000, 500], [9000, 1300], [16000, 1900], [21500, 1300], [24000, 900], [30000, 1000], [34000, 2300], [42000, 2300], [47000, 900], [53000, 350]];
const VALLEY = [[4000, 1500], [9000, 850], [18000, 800], [23500, 2600], [30500, 2600], [34500, 430], [42000, 430], [46500, 2200], [53000, 3000]];

/** Lateral centre of the river valley, i.e. the low-level route. */
export function valleyCenter(s) {
  const calm = 1 - 0.85 * smoothstep(21000, 24500, s) * (1 - smoothstep(30000, 33500, s));
  return (1300 * Math.sin(s / 4300) + 420 * Math.sin(s / 1700 + 1)) * calm;
}

export const valleyWidth = (s) => profile(VALLEY, s);

/** 0 over open sea, 1 inland. */
export function landAt(x, z) {
  const s = -z, coast = (noise(x / 1900 + 40, z / 1900) - 0.5) * 2600;
  return smoothstep(3600, 5400, s + coast) * (1 - smoothstep(50200, 52400, s + coast));
}

/** The land before rain, and how free it is to erode (0 on the river, runway and streets). */
function form(x, z) {
  const s = -z, land = landAt(x, z);
  free = 0;
  if (land <= 0) return -60;

  const d = Math.abs(x - valleyCenter(s));
  const w = profile(VALLEY, s);
  const rise = smoothstep(w * 0.45, w * 1.7 + 350, d);
  const rough = noise(x / 160, z / 160) * 16 + noise(x / 47 + 9, z / 47) * 5;
  let floor = 16 + rough + noise(x / 900, z / 900) * 40;
  const river = 1 - smoothstep(60, 170, d + (noise(x / 300, z / 300) - 0.5) * 70);
  floor = lerp(floor, -14, river);

  let h = floor;
  if (rise > 0) h += (ridged(x / 5200 + 3.7, z / 5200 + 1.3) * profile(PEAKS, s) + rough) * rise;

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

/** Rain on the whole map. Takes a second or two, once; anything asking for a height triggers it. */
export function weather() {
  if (weathered) return;
  weathered = true;
  erode(form, (x, z) => { form(x, z); return free; });
}
let weathered = false;

export function heightAt(x, z) {
  if (!weathered) weather();
  const h = form(x, z);
  return free > 0 ? h + erosionAt(x, z) : h;
}

export const TOWN_HALF = (CELL * SIZE) / 2;
export const TOWNS = [
  { name: 'Karsk', s: 29800, x: -900, height: 26, seed: 4 },
  { name: 'Norhavn', s: 48300, x: Math.round(valleyCenter(48300)) + 1250, height: 22, seed: 11 },
].map((t) => ({ ...t, plan: buildTown(t.seed) }));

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
