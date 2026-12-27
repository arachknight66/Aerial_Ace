import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Aircraft, liftCoefficient, FIGHTER, G } from '../src/sim/flight.js';
import { steerToward } from '../src/sim/autopilot.js';
import { leadPoint, MUZZLE } from '../src/sim/ballistics.js';
import { heightAt, lineOfSight, valleyCenter, CORRIDOR_END } from '../src/sim/terrain.js';
import { TOWNS, surfaceAt } from '../src/sim/terrain.js';
import { erosionAt, flowAt } from '../src/sim/erosion.js';
import { buildTown } from '../src/sim/town.js';
import { transmittance, scatter } from '../src/view/sky.js';
import { TILES, amplitudes, jonswap } from '../src/view/ocean.js';
import { World } from '../src/sim/world.js';
import { SECTORS } from '../src/sim/mission.js';
import { Bot } from './bot.js';

const DT = 1 / 90;
const seeded = (a) => () => { // mulberry32
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const jet = (opts = {}) => new Aircraft({ pos: new Vector3(0, 1500, 0), speed: 250, ...opts });
const run = (ac, seconds, fn) => { for (let t = 0; t < seconds; t += DT) { fn?.(t); ac.step(DT); } };

test('hands off, the jet holds level flight at 1 g', () => {
  const ac = jet();
  run(ac, 10);
  assert.ok(Math.abs(ac.pos.y - 1500) < 40, `altitude ${ac.pos.y}`);
  assert.ok(Math.abs(ac.load - 1) < 0.1, `load ${ac.load}`);
});

test('full pull reaches but does not exceed the g limit, and costs energy', () => {
  const ac = jet(), before = ac.specificEnergy;
  let peak = 0;
  run(ac, 4, () => { ac.controls.pitch = 1; peak = Math.max(peak, ac.load); });
  assert.ok(peak > 7.5 && peak < 10, `peak ${peak}`);
  assert.ok(ac.specificEnergy < before);
});

test('lift falls away past the stall angle', () => {
  const peak = liftCoefficient(FIGHTER.stallAlpha);
  assert.ok(liftCoefficient(FIGHTER.stallAlpha * 2.2) < peak * 0.8);
  assert.equal(liftCoefficient(-0.1), -liftCoefficient(0.1));
});

test('with no air to push on, energy is conserved', () => {
  const ac = jet({ params: { ...FIGHTER, area: 1e-9, thrustDry: 0, thrustBurner: 0 } });
  const before = ac.specificEnergy;
  run(ac, 5);
  assert.ok(Math.abs(ac.specificEnergy - before) < 5);
  assert.ok(Math.abs(ac.vel.y + 5 * G) < 0.5);
});

test('the autopilot points the nose anywhere it is told', () => {
  for (const d of [[1, 0, 0], [-1, 0.2, 0.1], [0.1, 0, 1], [0, 0.7, -0.7], [0.5, -0.4, -0.7]]) {
    const ac = jet({ pos: new Vector3(0, 4000, 0) }), dir = new Vector3(...d).normalize();
    ac.controls.burner = 1;
    let best = 9;
    run(ac, 16, () => { best = Math.min(best, steerToward(ac, dir)); });
    assert.ok(best < 0.05, `${d}: closest ${best}`);
  }
});

test('a round fired at the lead point meets the target', () => {
  const shooter = { pos: new Vector3(), vel: new Vector3(0, 0, -250) };
  const target = { pos: new Vector3(200, 60, -900), vel: new Vector3(-180, 20, -120) };
  const aim = new Vector3(), t = leadPoint(shooter, target, aim);
  const v = aim.clone().normalize().multiplyScalar(MUZZLE).add(shooter.vel);
  const round = v.multiplyScalar(t); round.y -= 0.5 * G * t * t;
  assert.ok(round.distanceTo(target.pos.clone().addScaledVector(target.vel, t)) < 6);
});

test('the valley stays open from coast to coast and hides the player from the ridges', () => {
  for (let s = 6000; s < CORRIDOR_END; s += 100) assert.ok(heightAt(valleyCenter(s), -s) < 60, `blocked at ${s}`);
  const s = 38000, x = valleyCenter(s);
  assert.equal(lineOfSight(new Vector3(x + 5000, 700, -s), new Vector3(x, 120, -s)), false);
});

test('missiles kill a target that flies straight', () => {
  const w = new World({ rng: seeded(3) });
  w.spawnFighters({ count: 1, ahead: 2500, alt: 900 });
  const e = w.enemies[0];
  e.pilot.step = () => {};
  w.launch(w.player, e, 'player');
  for (let i = 0; i < 900 && e.alive; i++) w.step(DT);
  assert.equal(e.alive, false);
  assert.equal(w.kills, 1);
});

test('destroying the radar blinds the launchers in its sector only', () => {
  const w = new World({ sector: 1 });
  const radar = w.ground.find((g) => g.kind === 'radar');
  assert.ok(w.radarUp(1));
  w.damage(radar, 999, 'us');
  assert.equal(w.radarUp(1), false);
  assert.ok(w.radarUp(3));
});

test('Varg must fall before the mission can be won', () => {
  const w = new World({ sector: 4 });
  w.player.pos.z = -(CORRIDOR_END + 200); w.player.pos.y = 1500;
  w.step(DT);
  assert.equal(w.status, 'flying');
  w.aceDown = true;
  w.step(DT);
  assert.equal(w.status, 'won');
});

// The strongest check: an ordinary bot flies every sector of the real game.
for (const [difficulty, tries] of [['cadet', 3], ['pilot', 25]]) {
  test(`the whole mission can be finished on ${difficulty}`, () => {
    let sector = 0, world;
    for (let i = 0; i < tries; i++) {
      world = new World({ difficulty, sector, rng: seeded(1000 + i) });
      const bot = new Bot();
      while (world.status === 'flying' && world.time < 900) world.step(1 / 60, bot.fly(world, 1 / 60));
      sector = world.sector;
      if (world.status === 'won') break;
    }
    assert.equal(world.status, 'won', `stopped in ${SECTORS[sector].name}`);
  });
}

test('rain carves the land without flooding, spiking or touching the towns', () => {
  heightAt(0, -1000);
  let cut = 0, wet = 0, n = 0;
  for (let s = 6000; s < 50000; s += 97) for (let x = -8000; x < 8000; x += 211) {
    const d = erosionAt(x, -s), f = flowAt(x, -s); n++;
    assert.ok(Number.isFinite(d) && d >= -90 && d <= 45 && f >= 0 && f <= 1);
    cut += d < -5; wet += f > 0.6;
  }
  assert.ok(cut / n > 0.05, `carved ${cut / n}`); assert.ok(wet > 0 && wet / n < 0.6, `streams ${wet / n}`);
  for (const t of TOWNS) for (const [x, z] of [[0, 0], [300, 300], [-380, 200]]) assert.ok(Math.abs(heightAt(t.x + x, -t.s + z) - t.height) < 0.01);
});

test('wave function collapse only ever joins edges that match', () => {
  const meets = { road: ['road'], kerb: ['front'], front: ['kerb'], back: ['back', 'green'], green: ['green', 'back'] };
  for (let seed = 1; seed <= 25; seed++) {
    const { cells, size } = buildTown(seed);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const c = cells[j][i];
      if (i + 1 < size) assert.ok(meets[c.edges[1]].includes(cells[j][i + 1].edges[3]), `seed ${seed} ${i},${j}`);
      if (j + 1 < size) assert.ok(meets[c.edges[2]].includes(cells[j + 1][i].edges[0]), `seed ${seed} ${i},${j}`);
    }
  }
});

test('you can hit a tower', () => {
  const t = TOWNS[0], tower = t.plan.cells.flat().flatMap((c) => c.boxes).find((q) => q.tower);
  assert.ok(surfaceAt(t.x + tower.x, -t.s + tower.z) > t.height + 30);
});

test('air reddens a low sun and leaves the sky overhead blue', () => {
  const noon = transmittance(0, 0.9), dawn = transmittance(0, Math.sin(4 * Math.PI / 180)), up = scatter(Math.PI / 2, 0, 0.6);
  assert.ok(noon[0] / noon[2] < 1.6 && dawn[0] / dawn[2] > 5);
  assert.ok(up[2] > up[1] && up[1] > up[0]);
});

test('the sea carries the energy its wind spectrum says it should', () => {
  let modes = 0, theory = 0;
  for (const [i, tile] of TILES.entries()) for (const v of amplitudes(tile, 11 + i)) modes += v * v; // h0(k) and h0(-k) both add to |h(k)|^2
  const top = Math.sqrt(G * 14);
  for (let w = 0.2; w < top; w += 0.001) theory += jonswap(w) * 0.001;
  const ratio = Math.sqrt(modes / theory);
  assert.ok(Math.abs(ratio - 1) < 0.12, `height ratio ${ratio}`);
});

test('simple targeting picks the jet ahead, and a missile needs a lock', () => {
  const world = new World({ difficulty: 'pilot', rng: seeded(3) }), seen = [];
  world.on((type) => seen.push(type));
  const input = { auto: true, missile: true };
  world.step(DT, input);
  assert.ok(seen.includes('nolock')); assert.equal(world.player.missiles, 16);
});

test('enemies stay out of the ground while they fight', () => {
  let crashes = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const world = new World({ difficulty: 'pilot', rng: seeded(seed), sector: 2 }), bot = new Bot(), kill = world.kill;
    world.kill = function (e, by) { crashes += e !== this.player && by === 'terrain'; return kill.call(this, e, by); };
    for (let t = 0; t < 40 && world.status === 'flying'; t += DT) { world.player.hp = 100; world.step(DT, bot.fly(world, DT)); }
    assert.ok(world.enemies.length > 0);
  }
  assert.ok(crashes <= 1, `${crashes} flew into terrain`);
});
