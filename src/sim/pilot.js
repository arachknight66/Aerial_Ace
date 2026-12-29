import { Vector3 } from 'three';
import { steerToward, terrainPush } from './autopilot.js';
import { leadPoint } from './ballistics.js';
import { airDensity, liftCoefficient, dragCoefficient, speedOfSound, G } from './flight.js';
import { surfaceAt, valleyCenter } from './terrain.js';
import { beatPoint } from './stealth.js';

// An enemy pilot thinks by simulation. Several times a second it imagines flying
// each manoeuvre in its book for the next few seconds against two guesses about the
// player (keeps turning, or turns to fight), scores where it would end up, and flies
// the best. It uses the same lift, drag and thrust as the real aircraft, so it only
// ever plans what it can actually do.

const UP = new Vector3(0, 1, 0);
const to = new Vector3(), aim = new Vector3(), dir = new Vector3(), side = new Vector3(), goal = new Vector3();
const p = new Vector3(), v = new Vector3(), hat = new Vector3(), los = new Vector3(), turn = new Vector3(), acc = new Vector3();
const STEP = 0.3, STEPS = 11;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Manoeuvre book. `aim(out, s)` writes the wanted flight direction; s = { p, v, tp, tv, los, range }. */
const BOOK = {
  pursue: { burner: 1, aim: (o, s) => o.copy(s.tp).addScaledVector(s.tv, Math.min(2, s.range / 900)).sub(s.p) },
  lag: { burner: 0, aim: (o, s) => o.copy(s.tp).addScaledVector(s.tv, -1.1).sub(s.p) },
  brakeLag: { brake: 1, aim: (o, s) => o.copy(s.tp).addScaledVector(s.tv, -0.7).sub(s.p) },
  // Trade speed for height to tighten the turn without overshooting, or height for speed to catch up.
  highYoyo: { burner: 1, aim: (o, s) => { o.copy(s.tp).addScaledVector(s.tv, -0.6).sub(s.p).normalize().addScaledVector(UP, 0.75); } },
  lowYoyo: { burner: 1, aim: (o, s) => { o.copy(s.tp).addScaledVector(s.tv, 1.2).sub(s.p).normalize().addScaledVector(UP, -0.45); } },
  breakIn: { burner: 1, defend: true, aim: (o, s) => o.copy(s.los) },
  breakHigh: { burner: 1, defend: true, aim: (o, s) => { o.copy(s.los).addScaledVector(UP, 0.9); } },
  breakLow: { burner: 1, defend: true, aim: (o, s) => { o.copy(s.los).addScaledVector(UP, -0.6); } },
  scissors: { brake: 1, defend: true, aim: (o, s) => { side.crossVectors(s.v, UP).normalize(); o.copy(s.v).normalize().addScaledVector(side, Math.sign(side.dot(s.los)) * 1.6); } },
  extend: { burner: 1, defend: true, aim: (o, s) => { o.copy(s.v).normalize().addScaledVector(s.los, -0.5); o.y = -0.08; } },
  climb: { burner: 1, aim: (o, s) => { o.copy(s.v).setY(0).normalize().addScaledVector(UP, 0.9); } },
};
const NAMES = Object.keys(BOOK);

const angle = (a, b) => Math.acos(clamp(a.dot(b) / (a.length() * b.length() || 1), -1, 1));

export class Pilot {
  constructor(ac, world, { ace = false, slot = 0, beat = null } = {}) {
    this.ac = ac; this.world = world; this.ace = ace; this.slot = slot; this.beat = beat; this.missile = 'enemy';
    const base = world.diff.skill;
    this.skill = ace ? Math.min(1.1, base + 0.25) : base * (0.9 + world.rng() * 0.16);
    this.state = 'fight'; // fight | bracket | evade | regroup
    this.plan = 'pursue';
    this.think = world.rng() * 0.2;
    this.timer = 0; this.burst = 0; this.gunCool = 0; this.lock = 0;
    this.flares = ace ? 10 : 3; this.flareCool = 0;
    this.jink = world.rng() * 10;
    this.goal = ac.forward.clone();
    this.track = [0, 1].map(() => Array.from({ length: STEPS + 1 }, () => ({ p: new Vector3(), v: new Vector3() })));
  }

  step(dt, attacking) {
    const { ac, world } = this, player = this.prey, c = ac.controls;
    this.timer -= dt; this.gunCool -= dt; this.flareCool -= dt; this.jink += dt; this.think -= dt;
    if (this.beat && world.watch && !world.watch.alarm) return this.walk(dt);
    if (!player.alive) {
      this.goal.set(ac.forward.x, 0.05, ac.forward.z); c.burner = c.brake = 0;
      terrainPush(ac, this.goal);
      steerToward(ac, this.goal, { aggression: 0.5 });
      return;
    }

    to.subVectors(player.pos, ac.pos);
    const range = to.length(); to.divideScalar(range);
    const off = angle(to, ac.forward);
    let nose = -1; // 1: somebody points straight at us
    for (const h of this.hunters()) {
      side.subVectors(ac.pos, h.pos); const reach = side.length();
      if (h === player || reach < 2500) nose = Math.max(nose, side.dot(h.forward) / (reach || 1));
    }
    if (this.think <= 0) { this.think = 0.34 - 0.16 * this.skill; this.decide(range, nose, attacking); }

    if (this.state === 'evade') this.evade(dt);
    else if (this.state === 'bracket') this.bracket(range);
    else if (this.state === 'regroup') { // hurt or slow: dive away for speed and come back
      this.goal.copy(ac.forward).addScaledVector(to, -0.8); this.goal.y = ac.pos.y - surfaceAt(ac.pos.x, ac.pos.z) > 700 ? -0.25 : 0.02;
      c.burner = 1; c.brake = 0;
    } else {
      const move = BOOK[this.plan];
      move.aim(this.goal, { p: ac.pos, v: ac.vel, tp: player.pos, tv: player.vel, los: to, range });
      c.burner = move.burner ?? 0; c.brake = move.brake ?? 0;
      if (move.defend && nose > 0.93 && range < 1300) this.weave(0.55);
      else if (!move.defend && range < 1400 && off < 0.6 && leadPoint(ac, player, aim) !== null) {
        // In the gun envelope: fly the pipper, with a hand that shakes less the better the pilot.
        const err = range * (1.18 - this.skill) * 0.03;
        this.goal.subVectors(aim, ac.pos);
        this.goal.x += Math.sin(this.jink * 2.1) * err; this.goal.y += Math.cos(this.jink * 1.6) * err;
        const closing = ac.speed - player.speed;
        if (range < 700 && closing > 25) { c.brake = 1; c.burner = 0; } else if (closing < 10) c.burner = 1;
      }
    }

    this.keepClear(range);
    steerToward(ac, this.goal, { aggression: Math.min(1, 0.5 + 0.5 * this.skill) });
    this.fight(dt, range, off, attacking);
  }

  /** Unaware on a quiet mission: up and down the same stretch of valley, at an easy speed. */
  walk() {
    const { ac, beat } = this, c = ac.controls;
    beatPoint(beat, this.goal).sub(ac.pos);
    if (Math.abs(this.goal.z) < 500) beat.i = 1 - beat.i;
    this.state = 'fight'; this.burst = 0; this.lock = 0;
    c.burner = 0; c.brake = ac.speed > 215 ? 0.6 : 0; c.throttle = ac.speed < 190 ? 0.9 : 0.5;
    terrainPush(ac, this.goal, { margin: 190, perSecond: 32 });
    steerToward(ac, this.goal, { aggression: 0.45 });
  }

  /** Who might be behind us. */
  hunters() { const { player, wing } = this.world; return wing?.alive ? [player, wing] : [player]; }
  mayLaunch() { return this.world.enemyMayLaunch(this.prey); }
  launch() { this.lock = -3; this.world.launch(this.ac, this.prey, this.missile); }

  /** Whom to hunt. With a transport to kill, every second pilot goes for it, unless the player is on them. A wingman on our tail comes first. */
  get prey() {
    const { world } = this;
    if (this.onWing && world.wing?.alive) return world.wing;
    return world.ward?.alive && (this.slot % 2 === 0 || !world.player.alive) ? world.ward : world.player;
  }

  // ---------------------------------------------------------------- deciding

  decide(range, nose, attacking) {
    const { ac, world } = this, hurt = ac.hp < 24 && !this.ace;
    this.threat = world.incomingFor(ac, 3200);
    if (ac.side === 'them') this.pickWing();
    if (this.threat && this.skill > 0.4) { this.state = 'evade'; return; }
    if (this.state === 'regroup' && this.timer > 0) return;
    const hunted = nose > 0.94 && range < 1500;
    const slow = ac.speed < 130 && range > 900;
    if ((hurt || slow) && !hunted && this.timer < -9) { this.state = 'regroup'; this.timer = 3.5; return; }
    if (hunted && ac.side === 'them') world.callForHelp(ac);
    if (!attacking && !hunted) { this.state = 'bracket'; return; }
    this.state = 'fight';
    this.choose(hunted);
  }

  /** Every second pilot goes for the wingman, and so does anybody the wingman is hunting, until the player is clearly the nearer danger. */
  pickWing() {
    const { ac, world } = this, w = world.wing, p = world.player;
    if (!w?.alive || this.ace || (w.pilot.quarry !== ac && (this.slot % 2 === 0 || world.ward?.alive))) { this.onWing = false; return; }
    this.onWing = w.pos.distanceTo(ac.pos) < Math.min(3500, p.pos.distanceTo(ac.pos) * (this.onWing ? 1.4 : 1.1));
  }

  /** Predict the player twice, fly every manoeuvre against both, keep the best. */
  choose(hunted) {
    const { ac, world } = this, player = this.prey;
    this.predict(player);
    let best = -Infinity, pick = this.plan;
    for (const name of NAMES) {
      const move = BOOK[name];
      if (move.defend && !hunted && name !== 'extend') continue;
      let s = 0.65 * this.imagine(move, this.track[0]) + 0.35 * this.imagine(move, this.track[1]);
      if (name === this.plan) s += 0.2; // changing your mind costs time
      s += (world.rng() - 0.5) * Math.max(0, 1.12 - this.skill) * 0.7;
      if (s > best) { best = s; pick = name; }
    }
    this.plan = pick;
  }

  predict(player) {
    const { ac } = this;
    // Guess one: the turn in progress continues. Angular velocity of the flight path is v x a / v^2.
    acc.copy(player.up).multiplyScalar(player.load * G).addScaledVector(UP, -G);
    turn.crossVectors(player.vel, acc).divideScalar(Math.max(1, player.vel.lengthSq()));
    const w = turn.length(); if (w > 1e-4) turn.divideScalar(w);
    // Guess two: the player pulls hard to point at us.
    const rate = (6.5 * G) / Math.max(120, player.speed);
    this.track.forEach((path, guess) => {
      path[0].p.copy(player.pos); path[0].v.copy(player.vel);
      for (let i = 1; i <= STEPS; i++) {
        const a = path[i - 1], b = path[i];
        b.v.copy(a.v);
        if (guess === 0) { if (w > 1e-4) b.v.applyAxisAngle(turn, w * STEP * 0.9 ** i); } else bend(b.v, los.copy(ac.pos).addScaledVector(ac.vel, STEP * i * 0.6).sub(a.p), rate * STEP);
        b.p.copy(a.p).addScaledVector(b.v, STEP);
      }
    });
  }

  /** Point-mass flight with the real drag polar, scored like a fighter pilot would. */
  imagine(move, path) {
    const { ac, world } = this, f = ac.params, campaign = world.mode === 'campaign';
    p.copy(ac.pos); v.copy(ac.vel);
    let score = 0;
    const s = { p, v, los };
    for (let i = 0; i < STEPS; i++) {
      const t = path[i], V = Math.max(60, v.length());
      los.subVectors(t.p, p); const R = los.length(); los.divideScalar(R || 1);
      s.tp = t.p; s.tv = t.v; s.range = R;
      move.aim(goal, s);
      const qS = 0.5 * airDensity(p.y) * V * V * f.area, weight = f.mass * G;
      const limit = Math.min(f.gMax * (0.6 + 0.4 * Math.min(1, this.skill)), (qS * liftCoefficient(f.stallAlpha * 0.9, f)) / weight);
      const need = Math.min(limit, 1 + (angle(goal, v) / STEP) * V / G);
      bend(v, goal, (Math.max(0.2, need - 0.4) * G / V) * STEP);
      const cd = dragCoefficient((need * weight) / qS, 0.1, V / speedOfSound(p.y), move.brake ?? 0, f);
      const thrust = move.brake ? 0.1 * f.thrustDry : move.burner ? f.thrustBurner : 0.75 * f.thrustDry;
      hat.copy(v).normalize();
      v.addScaledVector(hat, ((thrust - cd * qS) / f.mass - G * hat.y) * STEP);
      p.addScaledVector(v, STEP);

      const next = path[i + 1];
      los.subVectors(next.p, p); const range = los.length();
      const off = angle(v, los), aspect = angle(next.v, los); // aspect 0: we are dead astern
      const near = Math.exp(-Math.abs(range - 600) / 1800), late = 0.6 + (0.8 * i) / STEPS;
      score += (1 - (1.25 * off + 0.75 * aspect) / Math.PI) * near * late;
      if (off < 0.09 && range < 1000) score += 1.3;
      if (Math.PI - aspect < 0.16 && range < 1200) score -= 1.1; // in front of their gun
      if (range < 90) score -= 2.5;
      const speed = v.length();
      if (speed < 150) score -= (150 - speed) * 0.012;
      if (i % 3 === 2) {
        const clear = p.y - surfaceAt(p.x, p.z);
        if (clear < 160) score -= clear < 30 ? 9 : (160 - clear) * 0.02;
        if (campaign) score -= Math.max(0, Math.abs(p.x - valleyCenter(-p.z)) - 5500) * 0.0008;
      }
    }
    const mine = p.y + v.lengthSq() / (2 * G), theirs = path[STEPS].p.y + path[STEPS].v.lengthSq() / (2 * G);
    return score / STEPS * 3 + clamp((mine - theirs) / 2500, -0.6, 0.35);
  }

  // ---------------------------------------------------------------- flying

  /** Far missile: turn across its path so it must keep pulling. Close: flares and a hard barrel. */
  evade(dt) {
    const { ac, world } = this, c = ac.controls, m = this.threat;
    if (!m || m.dead || m.target !== ac) { this.state = 'fight'; this.think = 0; return; }
    side.subVectors(m.pos, ac.pos); const d = side.length(); side.divideScalar(d);
    dir.copy(ac.forward).addScaledVector(side, -ac.forward.dot(side));
    if (dir.lengthSq() < 0.05) dir.crossVectors(side, UP);
    this.goal.copy(dir).normalize();
    this.goal.y -= d > 1300 ? 0.35 : 0;
    if (d < 1000) { this.weave(0.7); c.burner = 0; } else c.burner = 1;
    c.brake = 0;
    if (this.flares > 0 && this.flareCool <= 0 && d < 1300 && world.rng() < world.diff.enemyFlare * dt * 4.5) { this.flares--; this.flareCool = 1.6; world.dropFlares(ac); }
  }

  /** Not our turn: get round to the side the player is not looking at, high, and wait. */
  bracket(range) {
    const { ac } = this, player = this.prey, c = ac.controls;
    side.copy(player.right).setY(0).normalize();
    const flank = this.slot % 2 ? 1 : -1;
    aim.copy(player.pos).addScaledVector(player.vel, 2.5).addScaledVector(side, flank * (1300 + 350 * this.slot)).addScaledVector(player.forward, -900);
    aim.y = Math.max(player.pos.y + 350 + 130 * this.slot, surfaceAt(aim.x, aim.z) + 350);
    this.goal.subVectors(aim, ac.pos);
    const far = this.goal.length();
    if (far < 500) this.goal.copy(player.vel); // on station: match course
    c.burner = far > 1400 || ac.speed < 200 ? 1 : 0; c.brake = range < 500 && ac.speed > player.speed + 40 ? 1 : 0;
  }

  /** Unpredictable out-of-plane motion: a gun solution assumes you hold still in phase space. */
  weave(size) {
    const { ac } = this, a = this.jink * 2.6 + Math.sin(this.jink * 1.3) * 1.4;
    this.goal.normalize().addScaledVector(ac.right, Math.sin(a) * size).addScaledVector(UP, Math.cos(a) * size);
  }

  keepClear(range) {
    const { ac, world } = this;
    if (world.mode === 'campaign') { // drag the fight back toward the valley
      const drift = ac.pos.x - valleyCenter(-ac.pos.z);
      if (Math.abs(drift) > 5500) { this.goal.normalize(); this.goal.x -= Math.sign(drift) * Math.min(2, (Math.abs(drift) - 5500) / 1000); }
    }
    for (const o of ac.side === 'us' ? [...world.enemies, world.player] : world.enemies) {
      if (o === ac || !o.alive) continue;
      side.subVectors(ac.pos, o.pos); const d = side.length();
      if (d < 260 && d > 0) this.goal.normalize().addScaledVector(side, (0.9 * (1 - d / 260)) / d);
    }
    if (range < 340) {
      side.subVectors(this.prey.vel, ac.vel); los.subVectors(this.prey.pos, ac.pos);
      if (los.dot(side) < 0) this.goal.normalize().addScaledVector(ac.up, 0.8);
    }
    terrainPush(ac, this.goal, { margin: 190, perSecond: 32, ahead: [0.6, 1.4, 2.4, 3.6, 5] });
  }

  fight(dt, range, off, attacking) {
    const { ac, world } = this, offensive = this.state === 'fight' && !BOOK[this.plan].defend;
    if (this.burst > 0) {
      this.burst -= dt;
      world.fireGun(ac, dt, (1.25 - this.skill) * 0.022);
    } else if (offensive && attacking && range < 950 && this.gunCool <= 0 && leadPoint(ac, this.prey, aim) !== null) {
      dir.subVectors(aim, ac.pos).normalize();
      if (dir.dot(ac.forward) > Math.cos(0.045)) { this.burst = 0.35 + 0.5 * this.skill; this.gunCool = 1.7 - this.skill * 0.8; }
    }
    // Missiles go only when geometry favours them: a target crossing fast or too close wastes the shot.
    const crossing = Math.abs(this.prey.forward.dot(to));
    const canLock = offensive && attacking && off < 0.4 && range > 700 && range < 3300 && (crossing > 0.35 || this.skill < 0.7);
    this.lock = canLock ? this.lock + dt : Math.max(0, this.lock - dt * 2);
    if (this.lock > 1.8 && this.mayLaunch()) this.launch();
  }
}

const axis = new Vector3();
/** Rotate a velocity toward a direction by at most `most` radians. */
function bend(vel, toward, most) {
  axis.crossVectors(vel, toward);
  const s = axis.length();
  if (s < 1e-6) return;
  vel.applyAxisAngle(axis.divideScalar(s), Math.min(most, angle(vel, toward)));
}
