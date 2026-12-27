// Towns laid out by wave function collapse. Every cell starts as a superposition
// of all tiles; measuring the least uncertain cell fixes it to one, and that
// choice propagates to its neighbours until nothing contradictory is left.

export const CELL = 60, SIZE = 14;
const r = 'road', k = 'kerb', f = 'front', b = 'back', g = 'green';
const MEETS = { road: [r], kerb: [f], front: [k], back: [b, g], green: [g, b] };

// Edges run north, east, south, west. Every tile is also used in its rotations.
const TILES = [
  { kind: 'street', edges: [r, k, r, k], weight: 9 }, { kind: 'bend', edges: [r, r, k, k], weight: 1.4 },
  { kind: 'tee', edges: [r, r, k, r], weight: 1.5 }, { kind: 'cross', edges: [r, r, r, r], weight: 1 },
  { kind: 'row', edges: [f, b, b, b], weight: 5 }, { kind: 'corner', edges: [f, f, b, b], weight: 4 },
  { kind: 'slab', edges: [f, b, f, b], weight: 3 }, { kind: 'tower', edges: [f, f, f, b], weight: 1.5, central: true },
  { kind: 'tower', edges: [f, f, f, f], weight: 1, central: true },
  { kind: 'works', edges: [b, b, b, b], weight: 0.6 }, { kind: 'park', edges: [g, g, g, g], weight: 0.8 },
];
const VARIANTS = [];
for (const t of TILES) {
  const seen = new Set();
  for (let turn = 0; turn < 4; turn++) {
    const edges = t.edges.map((_, i) => t.edges[(i - turn + 4) % 4]), key = edges.join();
    if (!seen.has(key)) { seen.add(key); VARIANTS.push({ ...t, edges, turn }); }
  }
}
const N = VARIANTS.length, STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const FITS = STEP.map((_, side) => VARIANTS.map((a) => VARIANTS.map((q) => MEETS[a.edges[side]].includes(q.edges[(side + 2) % 4]))));

const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Returns a grid of variants, or null if this run hit a contradiction. */
function collapse(rnd, size) {
  const open = Array.from({ length: size * size }, () => new Uint8Array(N).fill(1)), count = new Int16Array(size * size).fill(N), done = new Uint8Array(size * size);
  const queue = [];
  const ban = (c, v) => { if (!open[c][v]) return true; open[c][v] = 0; queue.push(c); return --count[c] > 0; };
  const settle = () => {
    while (queue.length) {
      const c = queue.pop(), x = c % size, y = (c / size) | 0;
      for (let side = 0; side < 4; side++) {
        const nx = x + STEP[side][0], ny = y + STEP[side][1];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const m = ny * size + nx;
        for (let v = 0; v < N; v++) {
          if (!open[m][v]) continue;
          let ok = false;
          for (let u = 0; u < N && !ok; u++) ok = open[c][u] === 1 && FITS[side][u][v];
          if (!ok && !ban(m, v)) return false;
        }
      }
    }
    return true;
  };
  // Open country surrounds the town, so no street may run off the edge.
  for (let c = 0; c < size * size; c++) {
    const x = c % size, y = (c / size) | 0, out = [y === 0, x === size - 1, y === size - 1, x === 0];
    for (let v = 0; v < N; v++) if (out.some((o, side) => o && ![b, g].includes(VARIANTS[v].edges[side])) && !ban(c, v)) return null;
  }
  if (!settle()) return null;
  for (;;) {
    let pick = -1, least = Infinity;
    for (let c = 0; c < size * size; c++) {
      if (done[c]) continue;
      let sum = 0, log = 0;
      for (let v = 0; v < N; v++) if (open[c][v]) { const w = VARIANTS[v].weight; sum += w; log += w * Math.log(w); }
      const entropy = Math.log(sum) - log / sum + rnd() * 1e-3;
      if (entropy < least) { least = entropy; pick = c; }
    }
    if (pick < 0) return open.map((o) => VARIANTS[o.indexOf(1)]);
    const x = pick % size - (size - 1) / 2, y = ((pick / size) | 0) - (size - 1) / 2, middle = Math.exp(-(x * x + y * y) / (size * 1.6));
    const weight = (v) => (open[pick][v] ? VARIANTS[v].weight * (VARIANTS[v].central ? 0.15 + 3 * middle : 1) * (VARIANTS[v].kind === 'park' ? 1.6 - middle : 1) : 0);
    let total = 0; for (let v = 0; v < N; v++) total += weight(v);
    let roll = rnd() * total, chosen = -1;
    for (let v = 0; v < N; v++) { const w = weight(v); if (!w) continue; chosen = v; if ((roll -= w) <= 0) break; }
    done[pick] = 1;
    for (let v = 0; v < N; v++) if (v !== chosen && open[pick][v] && !ban(pick, v)) return null;
    if (!settle()) return null;
  }
}

/** Buildings for one tile, in metres from the cell centre, before rotation (front faces north). */
function furnish(kind, rnd, middle) {
  const floor = 3.6, floors = (lo, hi) => (lo + Math.floor(rnd() * (hi - lo + 1))) * floor;
  const tall = 1 + middle * 1.5;
  if (kind === 'row') { const w = 25 + rnd() * 3, h = floors(3, 6) * tall; return [{ x: -w / 2 - 0.2, z: -15, w, d: 24, h }, { x: w / 2 + 0.2, z: -14, w, d: 22, h: h * (0.7 + rnd() * 0.6) }]; }
  if (kind === 'corner') { const h = floors(4, 8) * tall; return [{ x: 0, z: -15, w: 54, d: 24, h }, { x: 15, z: 12.2, w: 24, d: 30, h: h * 0.75 }]; }
  if (kind === 'slab') return [{ x: 0, z: 0, w: 46, d: 20 + rnd() * 14, h: floors(6, 11) * tall }];
  if (kind === 'tower') { const h = floors(13, 22) * (0.8 + middle * 0.7), w = 23 + rnd() * 6; return [{ x: 0, z: 0, w: 48, d: 48, h: floor * 3 }, { x: rnd() * 8 - 4, z: rnd() * 8 - 4, w, d: w * (0.8 + rnd() * 0.4), h, tower: true }]; }
  if (kind === 'works') return [{ x: -8, z: 0, w: 38, d: 50, h: 11, works: true }, { x: 21, z: -12, w: 13, d: 18, h: 7, works: true }];
  return [];
}

const cache = new Map();
/** A finished town: `cells[row][column]`, with buildings as axis-aligned boxes. */
export function buildTown(seed, size = SIZE) {
  const key = `${seed}/${size}`;
  if (cache.has(key)) return cache.get(key);
  let grid = null, tries = 0;
  while (!grid) grid = collapse(seeded(seed * 1000 + tries++), size);
  const rnd = seeded(seed + 77), cells = [];
  for (let j = 0; j < size; j++) {
    const row = [];
    for (let i = 0; i < size; i++) {
      const tile = grid[j * size + i], x = (i - (size - 1) / 2) * CELL, z = (j - (size - 1) / 2) * CELL, middle = Math.exp(-(x * x + z * z) / 45000);
      const boxes = furnish(tile.kind, rnd, middle).map((q) => {
        let { x: bx, z: bz, w, d } = q;
        for (let t = 0; t < tile.turn; t++) { [bx, bz] = [-bz, bx]; [w, d] = [d, w]; }
        return { ...q, x: x + bx, z: z + bz, w, d, seed: rnd() };
      });
      row.push({ kind: tile.kind, turn: tile.turn, edges: tile.edges, x, z, boxes });
    }
    cells.push(row);
  }
  const town = { cells, size, tries };
  cache.set(key, town);
  return town;
}

/** Height of the roof above the town's ground, 0 between buildings. */
export function roofAt(town, x, z) {
  const i = Math.floor(x / CELL + town.size / 2), j = Math.floor(z / CELL + town.size / 2), cell = town.cells[j]?.[i];
  let top = 0;
  if (cell) for (const q of cell.boxes) if (q.h > top && Math.abs(x - q.x) < q.w / 2 && Math.abs(z - q.z) < q.d / 2) top = q.h;
  return top;
}
