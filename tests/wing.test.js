// Ash, the quiet mission, and game controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { World } from '../src/sim/world.js';
import { MISSIONS } from '../src/sim/mission.js';
import { GROUND, WING } from '../src/sim/config.js';
import { surfaceAt, setMap } from '../src/sim/terrain.js';
import { PAD_DEFAULTS, Pad, padMake, shapeStick } from '../src/ui/gamepad.js';
import { Bot } from './bot.js';

const QUIET = MISSIONS.findIndex((m) => m.stealth), DT = 1 / 60;
const seeded = (a) => () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
const heard = (w) => { const log = []; w.on((type, e) => log.push({ type, ...e })); return log; };

// ---------------------------------------------------------------- Ash

test('Ash flies in every mission, and keeps up through a whole first sector', () => {
  for (const mission of MISSIONS.keys()) {
    const w = new World({ mission, rng: seeded(7) }), bot = new Bot(); let far = 0, n = 0;
    assert.ok(w.wing, MISSIONS[mission].title);
    for (let t = 0; t < 40 && w.status === 'flying'; t += DT) { w.player.hp = 100; w.step(DT, bot.fly(w, DT)); if (!w.wing.alive) break; n++; far += w.wing.pos.distanceTo(w.player.pos) > 6000; }
    assert.ok(far / n < 0.1, `${MISSIONS[mission].title}: out of reach ${(100 * far / n).toFixed(0)}% of the time`);
  }
});

test('with nobody to fight, Ash changes places, on both sides and never behind you', () => {
  const w = new World({ mission: 0, rng: seeded(2) }), p = w.player; w.enemies.length = 0; w.ground.length = 0; w.stepMission = () => {};
  p.pos.y = 1800; w.wing.pos.copy(p.pos).add(new Vector3(500, 100, 900));
  let n = 0, front = 0, left = 0, right = 0; const gaps = [], d = new Vector3();
  for (let t = 0; t < 150; t += DT) { w.step(DT, {}); if (t < 30) continue; d.subVectors(w.wing.pos, p.pos); gaps.push(d.length()); n++; front += d.dot(p.forward) > 0; left += d.dot(p.right) < -20; right += d.dot(p.right) > 20; }
  assert.ok(Math.max(...gaps) < 450 && Math.min(...gaps) > 20, `${Math.min(...gaps).toFixed(0)} to ${Math.max(...gaps).toFixed(0)} m`);
  assert.ok(front / n > 0.9, `in front ${(100 * front / n).toFixed(0)}% of the time`); assert.ok(left / n > 0.2 && right / n > 0.2, `left ${left / n}, right ${right / n}`);
});

test('Ash shoots down enemies alone, for half the points and none of your kills', () => {
  let kills = 0;
  for (let seed = 1; seed <= 10; seed++) { // the player only flies wide circles over one spot
    const w = new World({ mission: 0, rng: seeded(seed) }), p = w.player, { x, z } = p.pos; w.stepMission = () => {}; w.enemies.length = 0; p.pos.y = 2200;
    w.spawnFighters({ count: 3, ahead: 2600, alt: 1500 });
    for (let t = 0; t < 80 && w.livingEnemies.length; t += DT) {
      const a = t * 0.12; p.hp = 100; p.pos.set(x + 2000 * Math.sin(a), 2200, z - 2000 * Math.cos(a)); p.vel.set(240 * Math.cos(a), 0, 240 * Math.sin(a)); w.step(DT, {});
    }
    kills += w.wing.kills; assert.equal(w.kills, 0);
  }
  assert.ok(kills >= 5, `${kills} of 30`);
});

test('Ash takes real damage, breaks off when badly hurt, and can be shot down for good', () => {
  const w = new World({ mission: 0, rng: seeded(4) }), log = heard(w), ash = w.wing; w.enemies.length = 0; w.stepMission = () => {}; w.player.pos.y = ash.pos.y = 2000;
  w.damage(ash, 40, 'them'); assert.ok(ash.hp < 75 && ash.hp > 50); const hurt = ash.hp;
  for (let t = 0; t < 10; t += DT) w.step(DT, {}); assert.equal(ash.hp, hurt); // nothing heals in the air
  ash.hp = WING.limp - 1; w.spawnFighters({ count: 1, ahead: 2500, alt: 1500 }); w.step(DT, {}); assert.ok(ash.pilot.limping && !ash.pilot.quarry); w.enemies.length = 0;
  w.resupply(true); assert.equal(ash.hp, WING.hp); assert.equal(ash.pilot.flares, WING.flares);
  w.damage(ash, 500, 'them'); assert.ok(!ash.alive && !ash.gone);
  for (let t = 0; t < 8; t += DT) w.step(DT, { order: true }); assert.ok(ash.gone); assert.equal(w.status, 'flying');
  w.resupply(true); assert.ok(!ash.alive); assert.ok(log.some((e) => e.type === 'wingDown')); assert.ok(log.filter((e) => e.type === 'explosion').length >= 2);
  assert.ok(new World({ mission: 0 }).wing.alive);
});

test('enemies and ground guns go after Ash too', () => {
  const w = new World({ mission: 0, rng: seeded(8) }), log = heard(w), ash = w.wing, p = w.player; w.enemies.length = 0; w.stepMission = () => {}; w.stepWing = () => {};
  w.spawnFighters({ count: 2, ahead: 2500, alt: 1500 }); const [, e] = w.enemies; ash.pos.copy(e.pos).add(new Vector3(0, 0, 900)); e.pilot.pickWing(); assert.ok(e.pilot.onWing); assert.equal(e.pilot.prey, ash);
  w.enemies.length = 0; w.ground.length = 0; w.placeGround(1); const sam = w.ground.find((g) => g.kind === 'sam'); w.ground = [sam]; p.pos.set(sam.pos.x, 1500, sam.pos.z + 5000); ash.pos.set(sam.pos.x, 1500, sam.pos.z + 2500); ash.danger = 0;
  for (let t = 0; t < 12 && !log.some((x) => x.type === 'launch'); t += DT) { p.pos.z = sam.pos.z + 5000; w.step(DT, {}); }
  assert.equal(w.missiles[0]?.target, ash);
});

test('one button walks Ash through three orders', () => {
  const w = new World({ mission: 0, rng: seeded(3) }), ash = w.wing.pilot; w.spawnFighters({ count: 2, ahead: 2500, alt: 900 });
  const [a, b] = w.enemies.slice(-2); w.player.target = b;
  assert.equal(ash.order, 'free'); w.step(DT, { order: true }); assert.equal(ash.order, 'strike'); assert.equal(ash.focus, w.player.target ?? b);
  assert.equal(ash.pickQuarry(), ash.focus); assert.ok(a);
  w.step(DT, { order: true }); assert.equal(ash.order, 'close'); w.step(DT, { order: true }); assert.equal(ash.order, 'free');
});

// ---------------------------------------------------------------- not being seen

/** The quiet mission with only the sensors a test asks for, and the player somewhere exact. */
function quiet({ keep = () => false, difficulty = 'pilot' } = {}) {
  const w = new World({ mission: QUIET, difficulty, rng: seeded(5) }); w.enemies.length = 0; w.wing = null;
  w.ground = w.ground.filter(keep); return w;
}
const above = (w, g, d, agl) => { const p = w.player; p.pos.set(g.pos.x, 0, g.pos.z + d); p.pos.y = surfaceAt(p.pos.x, p.pos.z) + agl; p.vel.set(0, 0, -240); p.quat.identity(); p.updateAxes(); return p; };

test('radar sees a jet up high, and not the same jet below its floor', () => {
  const w = quiet({ keep: (g) => g.kind === 'radar' }), g = w.ground[0];
  above(w, g, 1500, 900); w.watch.look(); assert.ok(g.sees && w.watch.rate > 0); assert.equal(w.watch.by, 'RADAR');
  above(w, g, 1500, GROUND.radar.floor - 60); w.watch.look(); assert.ok(!g.sees); assert.equal(w.watch.rate, 0);
});

test('radar reach follows the radar equation: range as the fourth root of cross-section', () => {
  const w = quiet({ keep: (g) => g.kind === 'radar' }), g = w.ground[0], p = above(w, g, 2000, 30); g.pos.copy(p.pos).add(new Vector3(0, 0, -2000));
  const nose = w.watch.radarRange(g), s0 = w.watch.crossSection(g.pos);
  p.quat.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2); p.updateAxes(); // belly on
  const belly = w.watch.radarRange(g), s1 = w.watch.crossSection(g.pos);
  assert.ok(s1 > s0 * 4); assert.ok(Math.abs((belly / nose) ** 4 - s1 / s0) < 1e-6);
});

test('the afterburner is seen from further, and dark ground hides a low jet', () => {
  const w = quiet(), v = w.watch; v.heat = 1; v.low = false; const plain = v.patrolRange();
  v.low = true; assert.ok(v.patrolRange() < plain * 0.6);
  v.low = false; w.player.controls.burner = 1; v.step(DT); assert.ok(v.heat > 2);
});

test('a searchlight sees only what is in its beam', () => {
  const w = quiet({ keep: (g) => g.kind === 'lamp' }), g = w.ground[0], p = w.player, at = g.home;
  p.pos.set(g.pos.x + 700 * Math.sin(at), 0, g.pos.z - 700 * Math.cos(at)); p.pos.y = Math.max(g.pos.y, surfaceAt(p.pos.x, p.pos.z)) + 120;
  g.aim = at; w.watch.look(); assert.ok(g.sees); assert.equal(w.watch.by, 'SEARCHLIGHT');
  g.aim = at + 0.4; w.watch.look(); assert.ok(!g.sees);
});

test('being sure takes time: exposure fades when hidden, and a full bar raises the alarm', () => {
  const w = quiet(), v = w.watch, log = heard(w); v.look = () => {};
  v.rate = 0.5; for (let t = 0; t < 1; t += DT) v.step(DT); const half = v.exposure; assert.ok(half > 0.4 && half < 0.6);
  v.rate = 0; for (let t = 0; t < 1; t += DT) v.step(DT); assert.ok(v.exposure < half);
  v.rate = 0.6; for (let t = 0; t < 2; t += DT) v.step(DT);
  assert.ok(v.alarm); assert.equal(v.alarms, 1); assert.equal(w.livingEnemies.length, 2); assert.equal(w.status, 'flying');
  w.enemies.length = 0; v.rate = 0; for (let t = 0; t < 5; t += DT) v.step(DT);
  assert.ok(!v.alarm && log.some((e) => e.type === 'allClear'));
  while (w.status === 'flying') { v.alarm = false; v.raise(); w.enemies.length = 0; }
  assert.equal(v.alarms, w.diff.alarms + 1); assert.equal(log.at(-1).by, 'seen');
});

test('nobody fires, Ash included, until the alarm goes up', () => {
  const w = new World({ mission: QUIET, rng: seeded(6) }), log = heard(w);
  w.watch.step = () => {}; // sensors off
  for (let t = 0; t < 25; t += DT) { w.player.hp = 100; w.player.pos.y = Math.max(w.player.pos.y, surfaceAt(w.player.pos.x, w.player.pos.z) + 120); w.step(DT, {}); }
  assert.equal(log.filter((e) => e.type === 'launch' || e.type === 'gun').length, 0);
  assert.equal(w.wing.pilot.pickQuarry(), null);
});

test('holding an archive in view for two seconds copies it, and looking away does not', () => {
  const w = quiet({ keep: (g) => g.spec.archive }), g = w.ground[0], log = heard(w); w.sector = g.sector;
  const p = above(w, g, 900, 90); w.watch.read(1); assert.equal(w.watch.reading, g); assert.ok(!g.scanned);
  p.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI); p.updateAxes(); w.watch.read(5); assert.ok(!g.scanned);
  p.quat.identity(); p.updateAxes(); w.watch.read(1.01); assert.ok(g.scanned && log.some((e) => e.type === 'scanned')); setMap('coast');
});

// ---------------------------------------------------------------- controllers

const device = (over = {}) => ({ index: 0, id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), ...over });
const press = (d, ...on) => d.buttons.forEach((b, i) => { b.pressed = on.includes(i); b.value = b.pressed ? 1 : 0; });
function plug(...devices) { Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => devices }, configurable: true }); }

test('a stick has a round dead zone, a soft start and a full end', () => {
  assert.deepEqual(shapeStick(0.1, 0.09), [0, 0]); assert.deepEqual(shapeStick(1, 0), [1, 0]);
  assert.ok(shapeStick(0.25, 0)[0] < 0.12 && shapeStick(0.25, 0)[0] > 0);
  const [x, y] = shapeStick(-0.5, 0.5); assert.ok(Math.abs(x + y) < 1e-12 && x < 0);
});

test('buttons are named as they are printed on the controller', () => {
  assert.equal(padMake('Sony DualSense (Vendor: 054c)'), 'playstation'); assert.equal(padMake('Pro Controller (Vendor: 057e)'), 'nintendo'); assert.equal(padMake('Xbox Wireless Controller'), 'xbox');
  const pad = new Pad({}); plug(device({ id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c)' })); pad.poll();
  assert.equal(pad.label('gun'), 'Cross'); assert.equal(pad.label('burner'), 'R2'); assert.equal(pad.name, 'DualSense Wireless Controller');
});

test('a press fires once, a remapped button does its new job, and a hushed one waits to be let go', () => {
  const settings = { pad: {} }, pad = new Pad(settings), d = device(); plug(d); pad.poll();
  press(d, PAD_DEFAULTS.missile); pad.poll(); assert.ok(pad.hit('missile')); pad.poll(); assert.ok(!pad.hit('missile') && pad.down('missile'));
  settings.pad = { missile: 5 }; press(d, 5); pad.poll(); assert.ok(pad.hit('missile'));
  pad.hush(); pad.poll(); assert.ok(!pad.down('missile')); press(d); pad.poll(); press(d, 5); pad.poll(); assert.ok(pad.hit('missile'));
});

test('analogue triggers, a hat-style directional pad and unplugging all work', () => {
  const pad = new Pad({}), d = device(); d.buttons[7].value = 0.7; plug(d); pad.poll(); assert.ok(pad.down('burner') && pad.inUse);
  const old = device({ mapping: '', id: 'Generic USB Joystick', axes: Array(10).fill(0) }); old.axes[9] = 3.28; plug(old); pad.poll(); assert.equal(pad.direction(0), null);
  old.axes[9] = -1; pad.poll(); assert.equal(pad.direction(0.01), 'up'); old.axes[9] = 1 / 7; pad.poll(); assert.equal(pad.direction(0.01), 'down');
  plug(); pad.poll(); assert.ok(!pad.connected && !pad.inUse && pad.x === 0);
});
