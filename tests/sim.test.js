import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Aircraft, liftCoefficient, FIGHTER, G } from '../src/sim/flight.js';
import { steerToward } from '../src/sim/autopilot.js';
import { leadPoint, MUZZLE } from '../src/sim/ballistics.js';
import { heightAt, lineOfSight, setMap, valleyCenter, CORRIDOR_END } from '../src/sim/terrain.js';
import { TOWNS, surfaceAt } from '../src/sim/terrain.js';
import { erosionAt, flowAt } from '../src/sim/erosion.js';
import { buildTown } from '../src/sim/town.js';
import { transmittance, scatter } from '../src/view/sky.js';
import { TILES, amplitudes, jonswap } from '../src/view/ocean.js';
import { World } from '../src/sim/world.js';
import { MISSIONS, place } from '../src/sim/mission.js';
import { MAPS } from '../src/sim/maps.js';
import { MANEUVERS, comboFor } from '../src/sim/maneuver.js';
import { Surfaces } from '../src/sim/surfaces.js';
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

test('every map has a flyable valley from end to end, and every target stands inside it', () => {
  for (const id of Object.keys(MAPS)) {
    setMap(id);
    for (let s = 6000; s < CORRIDOR_END; s += 100) assert.ok(heightAt(valleyCenter(s), -s) < 90, `${id} blocked at ${s}`);
  }
  for (const m of MISSIONS) {
    setMap(m.map);
    for (const [i, q] of m.sectors.entries()) {
      assert.ok(i === 0 || q.start > m.sectors[i - 1].start);
      if (q.goal === 'destroy' || q.goal === 'scan') assert.ok(q.ground.some((g) => g.mark));
      for (const g of q.ground) {
        const at = place(g); assert.ok(at.s > 0 && at.s < CORRIDOR_END, `${m.id} ${g.kind}`);
        const wet = heightAt(at.x, -at.s) < 0, afloat = g.kind === 'ship' || g.kind === 'cruiser';
        assert.equal(wet, afloat, `${m.id}: ${g.kind} at ${at.s} is ${wet ? 'in the water' : 'aground'}`);
      }
    }
  }
  setMap('coast');
});

/** Fly one manoeuvre from level flight and report how it ended. */
function perform(id, speed = 270, height = 3000) {
  const w = new World({ mode: 'demo' }), p = w.player; p.pos.y = height; p.vel.setLength(speed);
  const from = p.pos.clone(), out = { alpha: 0, slowest: speed, refused: null, load: 0 };
  w.on((type, e) => { if (type === 'refused') out.refused = e.why; });
  w.step(1 / 60, { trick: id });
  for (let t = 0; p.trick && t < 30; t += 1 / 60) { w.step(1 / 60); out.alpha = Math.max(out.alpha, Math.abs(p.alpha)); out.slowest = Math.min(out.slowest, p.speed); out.load = Math.max(out.load, p.load); }
  return Object.assign(out, { p, w, turn: Math.atan2(p.vel.x, -p.vel.z) * 180 / Math.PI, climb: p.pos.y - from.y, moved: p.pos.distanceTo(from) });
}

test('each manoeuvre ends where its name says it should', () => {
  for (const speed of [200, 270, 330]) {
    for (const id of Object.keys(MANEUVERS)) {
      const m = perform(id, speed), tag = `${id} at ${speed}`;
      assert.equal(m.refused, null, tag); assert.equal(m.p.trick, null, tag);
      assert.ok(m.p.alive && m.p.up.y > 0.8, `${tag}: ends upright`); assert.ok(m.load < 12.5, `${tag}: ${m.load} g`);
      assert.equal(m.p.override, null, tag);
    }
    const loop = perform('loop', speed); assert.ok(Math.abs(loop.turn) < 15 && loop.moved < 900, `loop closes: ${loop.moved}`);
    const up = perform('immelmann', speed); assert.ok(Math.abs(up.turn) > 160 && up.climb > 500);
    const down = perform('splitS', speed); assert.ok(Math.abs(down.turn) > 160 && down.climb < -500);
    const cobra = perform('cobra', speed); assert.ok(cobra.alpha > 1.6 && cobra.p.speed < speed * 0.75 && Math.abs(cobra.turn) < 10);
    assert.ok(perform('kulbit', speed).alpha > 2.8);
    assert.ok(perform('breakLeft', speed).turn < -90 && perform('breakRight', speed).turn > 90);
    for (const id of ['jTurnLeft', 'jTurnRight']) { const j = perform(id, speed); assert.ok(Math.abs(j.turn) > 150 && j.slowest < 40 && Math.abs(j.climb) < 900, `${id} ${j.turn}`); }
  }
});

test('a manoeuvre that would hit the ground is refused, and combos are unambiguous', () => {
  assert.match(perform('splitS', 270, 500).refused, /Too low/); assert.match(perform('loop', 120).refused, /Too slow/);
  const keys = Object.values(MANEUVERS).map((m) => m.keys); assert.equal(new Set(keys).size, keys.length);
  assert.equal(comboFor('WW'), 'cobra'); assert.equal(comboFor('WA'), null);
});

test('control surfaces move the way a pilot expects', () => {
  const fly = (set) => { const ac = jet(), s = new Surfaces(); Object.assign(ac.controls, set); let a; for (let i = 0; i < 40; i++) a = s.step(ac, 1 / 60); return { ...a }; };
  const still = fly({}), right = fly({ yaw: 1 }), roll = fly({ roll: 1 }), up = fly({ pitch: 1 }), slow = fly({ brake: 1 });
  assert.ok(Math.sign(right.rudderL - still.rudderL) === Math.sign(right.rudderR - still.rudderR) && Math.abs(right.rudderL - still.rudderL) > 5);
  assert.ok((roll.aileronL - still.aileronL) * (roll.aileronR - still.aileronR) < 0);
  assert.ok(Math.sign(up.stabL) === Math.sign(up.stabR) && Math.abs(up.stabL) > 5);
  assert.ok((slow.rudderL - still.rudderL) * (slow.rudderR - still.rudderR) < 0, 'both rudders splay to brake');
});

test('the transport needs its escort', () => {
  let lost = 0;
  for (let seed = 1; seed <= 4; seed++) { // a player who circles far behind and does nothing
    const w = new World({ mission: 3, rng: seeded(seed) }); let why;
    w.on((type, e) => { if (type === 'playerDown') why = e.by; });
    for (let t = 0; t < 260 && w.status === 'flying'; t += 1 / 60) { w.player.hp = 100; w.player.pos.set(valleyCenter(2000), 4000, 0); w.player.vel.set(0, 0, -200); w.outside = 0; w.step(1 / 60); }
    lost += why === 'ward';
  }
  assert.ok(lost >= 2, `lost ${lost} of 4 when left alone`);
});

test('the valley stays open from coast to coast and hides the player from the ridges', () => {
  for (let s = 6000; s < CORRIDOR_END; s += 100) assert.ok(heightAt(valleyCenter(s), -s) < 60, `blocked at ${s}`);
  const s = 38000, x = valleyCenter(s);
  assert.equal(lineOfSight(new Vector3(x + 5000, 700, -s), new Vector3(x, 120, -s)), false);
});

test('missiles kill a target that flies straight', () => {
  const w = new World({ rng: seeded(3) });
  w.spawnFighters({ count: 1, ahead: 2500, alt: 900 }); w.wing = null;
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

// The strongest check: an ordinary bot flies every sector of the real campaign.
for (const [difficulty, tries] of [['cadet', 14], ['pilot', 40]]) for (const [mission, { title, sectors }] of MISSIONS.entries()) {
  test(`${title} can be finished on ${difficulty}`, () => {
    let sector = 0, world;
    for (let i = 0; i < tries; i++) {
      world = new World({ difficulty, mission, sector, rng: seeded(1000 + i) });
      const bot = new Bot();
      while (world.status === 'flying' && world.time < 900) world.step(1 / 60, bot.fly(world, 1 / 60));
      sector = world.sector;
      if (world.status === 'won') break;
    }
    assert.equal(world.status, 'won', `stopped in ${sectors[sector].name}`);
  });
}

test('rain carves the land without flooding, spiking or touching the towns', () => {
  setMap('coast');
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

// ---------------------------------------------------------------- balance and water

const handlers = {};
globalThis.addEventListener ??= (type, f) => { (handlers[type] ??= []).push(f); };
globalThis.document ??= { pointerLockElement: null };
if (!globalThis.navigator?.getGamepads) Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [] }, configurable: true });
const { Input } = await import('../src/ui/input.js');
const { dips } = await import('../src/sim/water.js');

/** Flies the player with real key and mouse events, and records what the jet does. */
function pilot({ keys = {}, mouse = null, seconds = 12, y = 2500, speed = 260, at = [0, 0], scheme = 'simple' }) {
  for (const k in handlers) delete handlers[k];
  const canvas = {}; document.pointerLockElement = mouse ? canvas : null;
  const input = new Input(canvas, { scheme, mouse: Boolean(mouse), invert: false, sensitivity: 1 }), w = new World({ mode: 'demo' }), p = w.player, log = [];
  const send = (type, e) => handlers[type].forEach((f) => f({ preventDefault() {}, ...e }));
  input.active = true; w.enemies.length = 0; p.pos.set(at[0], y, at[1]); p.vel.set(0, 0, -speed); input.reset(p.quat);
  for (let i = 0; i < seconds * 60 && p.alive; i++) {
    const t = i / 60;
    for (const [code, [from, to]] of Object.entries(keys)) { const want = t >= from && t < to; if (want !== input.keys.has(code)) send(want ? 'keydown' : 'keyup', { code }); }
    if (mouse && t >= 0.5 && t < 0.7) send('mousemove', { movementX: mouse[0] / 12, movementY: mouse[1] / 12 });
    const cmd = input.update(p, 1 / 60); w.step(1 / 120, cmd); w.step(1 / 120, {});
    log.push({ t, y: p.pos.y, bank: Math.atan2(-p.right.y, p.up.y) * 57.3, roll: -p.rates.z * 57.3, heading: Math.atan2(p.forward.x, -p.forward.z) * 57.3, wet: p.wet ?? 0 });
  }
  return { log, alive: p.alive, player: p };
}
const most = (log, f) => Math.max(...log.map(f));

test('letting go of the keys levels the wings and holds height and heading', () => {
  for (const keys of [{ KeyD: [0, 1] }, { ArrowUp: [0, 1] }, { ArrowDown: [0, 1.2], ArrowLeft: [0, 1.2] }]) {
    const { log } = pilot({ keys, seconds: 14 }), end = log.filter((q) => q.t > 11);
    assert.ok(most(end, (q) => Math.abs(q.bank)) < 1.5, 'wings level');
    assert.ok(most(end, (q) => q.y) - Math.min(...end.map((q) => q.y)) < 2, 'height held');
    assert.ok(most(end, (q) => q.heading) - Math.min(...end.map((q) => q.heading)) < 0.5, 'heading held');
  }
});

test('letting go in a climbing turn brings the wings level at once, not after a long hang on one side', () => {
  for (const hold of [1, 2.5]) for (const side of ['ArrowLeft', 'ArrowRight']) {
    const { log } = pilot({ keys: { [side]: [0, hold], ArrowUp: [0, hold] }, seconds: hold + 9 });
    assert.ok(most(log.filter((q) => q.t > hold + 3), (q) => Math.abs(q.bank)) < 20, `${side} for ${hold} s`);
    assert.ok(most(log.filter((q) => q.t > hold + 8), (q) => Math.abs(q.bank)) < 4, `${side} for ${hold} s, at the end`);
  }
});

test('aiming to one side always banks that way, and settles without rocking', () => {
  for (const x of [40, -100, 300, -700]) {
    const { log } = pilot({ mouse: [x, 30], seconds: 14 }), s = Math.sign(x), end = log.filter((q) => q.t > 12);
    assert.ok(most(log, (q) => -s * q.bank) < 5, `never rolls away from the aim (${x})`);
    assert.ok(most(end, (q) => Math.abs(q.bank)) < 4 && most(end, (q) => Math.abs(q.roll)) < 3, `steady at the end (${x})`);
  }
});

test('expert: hands off, the jet rolls upright by itself', () => {
  const { log } = pilot({ scheme: 'expert', keys: { KeyD: [0, 0.4] }, seconds: 7 });
  assert.ok(most(log, (q) => q.bank) > 60); assert.ok(Math.abs(log.at(-1).bank) < 2);
});

test('simple controls can skim the sea, and a turn there dips a wing without breaking the jet', () => {
  const { log, alive } = pilot({ y: 120, keys: { ArrowDown: [0, 4], KeyD: [5, 6.5], KeyA: [8, 9.5] }, seconds: 12 });
  assert.ok(alive, 'survives'); assert.ok(Math.min(...log.filter((q) => q.t > 4).map((q) => q.y)) < 8, 'gets low');
  const time = log.filter((q) => q.wet > 0).length / 60; assert.ok(time > 0.3, `a wing cuts the water (${time.toFixed(1)} s)`);
});

test('a wingtip counts as in the water only when it is, and a dive into the sea still kills', () => {
  const w = new World({ mode: 'demo' }), p = w.player; w.enemies.length = 0; p.pos.set(0, 5, 0);
  assert.ok(dips(p).every((d) => d.depth < 0));
  p.quat.setFromAxisAngle(new Vector3(0, 0, 1), -1); p.updateAxes();
  const [left, right] = dips(p); assert.ok(right.depth > 0 && left.depth < 0);
  p.quat.setFromAxisAngle(new Vector3(1, 0, 0), -0.9); p.updateAxes(); p.pos.set(0, 300, 0); p.vel.copy(p.forward).multiplyScalar(260);
  for (let i = 0; i < 240 && p.alive; i++) w.step(1 / 120, {});
  assert.ok(!p.alive);
});
