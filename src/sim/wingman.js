import { Vector3 } from 'three';
import { Pilot } from './pilot.js';
import { steerToward, terrainPush } from './autopilot.js';
import { leadPoint } from './ballistics.js';
import { WING } from './config.js';
import { lineOfSight, surfaceAt } from './terrain.js';

// Ash, who flies with you. In a fight Ash thinks exactly like an enemy pilot, by
// simulating manoeuvres, so this file only holds what is different: whom to fight,
// how to hold formation, and when to break off. Ash can be shot down.

const goal = new Vector3(), gap = new Vector3(), ahead = new Vector3(), side = new Vector3(), aim = new Vector3();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Places to fly, in metres from Ember: across (right is positive), ahead, above. */
const POSTS = [[50, 90, 2], [-50, 90, 3], [35, 260, 8], [-110, 200, 32], [100, 330, 14]];

export const ORDERS = { free: 'Engaging at will', strike: 'On your target', close: 'On your wing' };
const LINES = {
  strike: ['Your target is mine.', 'On it.', 'Taking that one.'], close: ['Closing up on your wing.', 'With you.'], free: ['Cleared to engage. Thank you.', 'Off the leash.'],
  cover: ['One on your tail. I have him.', 'Break, Ember. He is behind you and I am behind him.'], kill: ['Splash one.', 'That one is down.', 'Got him. Next.'], raid: ['Launcher is gone.', 'One less looking up.'],
  hurt: ['I am hit and it is bad. Keep them off me.', 'Losing pressure. I need a minute without anybody shooting.'], down: ['That is it. Ejecting.', 'She is gone. I am getting out.'], none: ['Nothing to shoot at. Point at something first.'],
};

export class Wingman extends Pilot {
  constructor(ac, world) {
    super(ac, world, { slot: 1 });
    this.skill = world.diff.wing; this.missile = 'ally'; this.flares = WING.flares;
    this.order = 'free'; this.quarry = null; this.look = 0; this.reload = 6; this.away = 0; this.saidAt = -99;
    this.course = ac.vel.clone().setY(0).normalize(); this.side = 1; this.post = 0; this.shift = 9;
  }

  get prey() { return this.quarry; }
  hunters() { return this.world.livingEnemies; }
  mayLaunch() { return this.reload <= 0; }
  launch() { this.reload = 10; this.world.launch(this.ac, this.quarry, this.missile); }

  say(kind, always) {
    const { world } = this, lines = LINES[kind];
    if (world.mode === 'demo' || !always && world.time - this.saidAt < 14) return;
    this.saidAt = world.time;
    world.emit('radio', { who: this.ac.name, text: lines[Math.floor(world.rng() * lines.length)], chatter: true });
  }

  /** One button walks through the orders: attack what I am looking at, stay close, do as you like. */
  command() {
    const t = this.world.player.target;
    if (this.order === 'strike') this.order = 'close';
    else if (this.order === 'close') this.order = 'free';
    else if (t?.alive) { this.order = 'strike'; this.focus = t; }
    else { this.order = 'close'; }
    this.look = 0; this.say(this.order, true);
  }

  /** The most useful fight: whoever is on Ember's tail, then whoever Ember is not already busy with. */
  pickQuarry() {
    const { world, ac } = this, p = world.player;
    if (world.watch && !world.watch.alarm) return null; // on a quiet mission, weapons stay cold
    if (this.order === 'strike') {
      if (this.focus?.alive && this.focus.pos.distanceTo(p.pos) < 9000) return this.focus;
      this.order = 'free'; this.focus = null;
    }
    let best = null, least = Infinity;
    for (const e of world.livingEnemies) {
      const d = e.pos.distanceTo(p.pos); if (d > 6500) continue;
      side.subVectors(p.pos, e.pos).normalize();
      const chasing = e.pilot.prey === p && d < 1900 && side.dot(e.forward) > 0.8 && side.dot(p.forward) > 0.2;
      if (this.order === 'close' && !chasing) continue;
      const cost = e.pos.distanceTo(ac.pos) - (chasing ? 3000 : 0) - (e.pilot.prey === world.ward ? 1800 : 0) + (e === p.target ? 1500 : 0) - (e === this.quarry ? 700 : 0);
      if (cost < least) { least = cost; best = e; this.saving = chasing; }
    }
    if (best || this.order === 'close' || ac.pos.distanceTo(p.pos) > 2600) return best;
    for (const g of world.ground) { // nothing in the air: clear the launchers and guns ahead
      if (!g.alive || g.mark || !g.spec.role) continue;
      const d = g.pos.distanceTo(p.pos), cost = d - (g === this.quarry ? 900 : 0);
      if (d < 4200 && side.subVectors(g.pos, p.pos).dot(p.forward) > 300 && cost < least) { least = cost; best = g; }
    }
    return best;
  }

  step(dt) {
    const { ac, world } = this, p = world.player;
    this.reload -= dt; this.look -= dt; this.away -= dt;
    if (ac.hp < WING.limp) { if (!this.limping) this.say('hurt', true); this.limping = true; return this.retreat(dt); }
    this.limping = false;
    if (this.look <= 0 || (this.quarry && !this.quarry.alive)) {
      this.look = 0.5; const was = this.quarry; this.quarry = p.alive ? this.pickQuarry() : null;
      if (this.quarry !== was) { this.think = 0; this.lock = 0; this.away = 0; if (this.saving && this.quarry && !this.quarry.isGround) this.say('cover'); }
    }
    ac.controls.throttle = 0.7; ac.boost = this.quarry ? 1 : 1.3;
    ac.push = this.quarry ? 1 : clamp(ac.pos.distanceTo(p.pos) / 400, 1, 5); // rejoining, the engines give what they have
    if (!this.quarry) { this.burst = 0; this.dodge(dt) || this.formation(dt); } else if (this.quarry.isGround) this.dodge(dt) || this.raid(dt); else super.step(dt, true);
  }

  /** Out of a dogfight, a missile still needs an answer. */
  dodge(dt) {
    this.threat = this.world.incomingFor(this.ac, 2600); if (!this.threat) return false;
    this.jink += dt; this.flareCool -= dt; this.evade(dt); terrainPush(this.ac, this.goal); steerToward(this.ac, this.goal);
    return true;
  }

  /** Ash moves between posts, all of them where Ember can see: abreast on either side, out in front, and high. Low down, tuck in so that both fit the valley. */
  formation(dt) {
    const { ac, world } = this, p = world.player, c = ac.controls, low = p.pos.y - surfaceAt(p.pos.x, p.pos.z) < 260;
    this.shift -= dt;
    if (this.shift <= 0 && ac.pos.distanceTo(p.pos) < 600) { this.post = (this.post + 1) % POSTS.length; this.shift = 14 + world.rng() * 10; this.side = Math.sign(POSTS[this.post][0]); }
    const [across, front, above] = this.order === 'close' ? POSTS[this.post % 2] : POSTS[this.post], k = low ? 0.75 : 1;
    this.course.lerp(ahead.copy(p.vel).setY(0).normalize(), Math.min(1, dt * 0.9)); // where Ember is going, not every twitch on the way
    ahead.copy(this.course).normalize(); side.set(-ahead.z, 0, ahead.x);
    goal.copy(p.pos).addScaledVector(side, across * k).addScaledVector(ahead, front * k); goal.y += low ? 3 : above;
    gap.subVectors(goal, ac.pos);
    const along = gap.dot(ahead), want = clamp(p.speed + along * 0.3, 130, 520);
    this.goal.copy(gap).multiplyScalar(0.45).clampLength(0, Math.max(90, p.speed * 0.8)).add(p.vel);
    if (gap.length() > 700) this.goal.copy(gap).addScaledVector(p.vel, Math.min(6, gap.length() / 450)); // cut the corner to where Ember will be
    if (this.goal.dot(ac.forward) < 0 && gap.length() < 500) this.goal.copy(p.vel);
    c.burner = want > ac.speed + 14 ? 1 : 0; c.brake = want < ac.speed - 12 ? 1 : 0; c.throttle = clamp(0.7 + (want - ac.speed) * 0.03, 0.1, 1);
    terrainPush(ac, this.goal, { margin: 34, perSecond: 14, ahead: [0.7, 1.5, 2.6], softness: 70 });
    steerToward(ac, this.goal, { aggression: 0.8 });
  }

  /** One pass at something on the ground: line up, shoot, pull off, come round. */
  raid(dt) {
    const { ac, world } = this, t = this.quarry, c = ac.controls;
    gap.subVectors(t.pos, ac.pos); const range = gap.length(), flat = Math.hypot(gap.x, gap.z);
    c.burner = ac.speed < 230 ? 1 : 0; c.brake = 0;
    if (flat < 800) this.away = Math.max(this.away, 6);
    if (this.away > 0) { this.goal.copy(ac.vel).setY(0).normalize().setY(0.18); }
    else { this.goal.copy(gap); if (flat > 3200) this.goal.y = surfaceAt(ac.pos.x, ac.pos.z) + 700 - ac.pos.y; }
    const off = this.goal.angleTo(ac.forward);
    terrainPush(ac, this.goal, { margin: 90, perSecond: 22 }); steerToward(ac, this.goal);
    if (this.away > 0) return;
    if (this.reload <= 0 && off < 0.2 && range > 900 && range < 3400 && lineOfSight(ac.pos, aim.copy(t.pos).setY(t.pos.y + 6))) this.launch();
    if (range < 1300 && leadPoint(ac, t, aim) !== null && aim.sub(ac.pos).angleTo(ac.forward) < 0.05) world.fireGun(ac, dt, 0.006);
  }

  /** Too badly hit to fight, not to run: stay ahead of Ember and high, dodge what comes, and hope for the next checkpoint. */
  retreat(dt) {
    const { ac, world } = this, p = world.player, c = ac.controls;
    this.quarry = null; this.burst = 0; ac.push = 1;
    if (this.dodge(dt)) return;
    goal.copy(p.pos).addScaledVector(ahead.copy(p.vel).setY(0).normalize(), 700); goal.y = Math.max(goal.y, surfaceAt(goal.x, goal.z)) + 500;
    this.goal.subVectors(goal, ac.pos); if (this.goal.length() < 300) this.goal.copy(p.vel);
    c.burner = ac.speed < 260 || ac.pos.distanceTo(p.pos) > 1500 ? 1 : 0; c.brake = 0; c.throttle = 0.9;
    terrainPush(ac, this.goal); steerToward(ac, this.goal, { aggression: 0.7 });
  }
}
