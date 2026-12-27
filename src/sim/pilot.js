import { Vector3 } from 'three';
import { steerToward } from './autopilot.js';
import { leadPoint } from './ballistics.js';
import { surfaceAt, valleyCenter } from './terrain.js';

const to = new Vector3(), aim = new Vector3(), dir = new Vector3(), side = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Enemy fighter pilot: decides at ~8 Hz, flies every step. */
export class Pilot {
  constructor(ac, world, { ace = false } = {}) {
    this.ac = ac; this.world = world; this.ace = ace;
    const base = world.diff.skill;
    this.skill = ace ? Math.min(1.1, base + 0.25) : base * (0.88 + world.rng() * 0.18);
    this.state = 'intercept';
    this.think = world.rng() * 0.12;
    this.timer = 0;
    this.burst = 0; this.gunCool = 0;
    this.lock = 0;
    this.flares = ace ? 8 : 2;
    this.flareCool = 0;
    this.offset = new Vector3((world.rng() - 0.5) * 900, 200 + world.rng() * 500, (world.rng() - 0.5) * 900);
    this.jink = world.rng() * 10;
    this.goal = ac.forward.clone();
  }

  step(dt, attacking) {
    const { ac, world } = this, player = world.player;
    this.timer -= dt; this.gunCool -= dt; this.flareCool -= dt; this.jink += dt;
    const c = ac.controls;

    if (!player.alive) {
      this.goal.set(ac.forward.x, 0.05, ac.forward.z);
      c.burner = 0; c.brake = 0;
      this.avoidGround();
      steerToward(ac, this.goal, { aggression: 0.5 });
      return;
    }

    to.subVectors(player.pos, ac.pos);
    const range = to.length();
    to.divideScalar(range);
    const off = Math.acos(Math.min(1, Math.max(-1, to.dot(ac.forward))));
    const playerNose = -to.dot(player.forward); // 1 when the player points straight at us

    this.think -= dt;
    if (this.think <= 0) {
      this.think = 0.12;
      this.decide(range, off, playerNose, attacking);
    }

    switch (this.state) {
      case 'evade': {
        const m = this.threat;
        if (!m || m.dead) { this.state = 'intercept'; break; }
        // Beam the missile: turn perpendicular to its line of sight to force it to pull lead.
        side.subVectors(m.pos, ac.pos).normalize();
        dir.copy(ac.forward).addScaledVector(side, -ac.forward.dot(side));
        if (dir.lengthSq() < 0.05) dir.crossVectors(side, UP);
        this.goal.copy(dir).normalize();
        this.goal.y -= 0.25;
        c.burner = 1; c.brake = 0;
        if (this.flares > 0 && this.flareCool <= 0 && m.pos.distanceTo(ac.pos) < 1100 && world.rng() < world.diff.enemyFlare * dt * 4) {
          this.flares--; this.flareCool = 2;
          world.dropFlares(ac);
        }
        break;
      }
      case 'break': {
        // Defensive turn into the attacker, with a slow vertical weave.
        this.goal.copy(to);
        this.goal.y += Math.sin(this.jink * 1.7) * 0.7;
        c.burner = 1; c.brake = 0;
        break;
      }
      case 'extend': {
        this.goal.copy(ac.forward);
        this.goal.y = 0.12 + Math.sin(this.jink) * 0.08;
        c.burner = 1; c.brake = 0;
        break;
      }
      case 'support': {
        // Not our turn: orbit wide and high, ready to come back in.
        side.crossVectors(to, UP).normalize();
        const k = range < 1800 ? -0.6 : range > 3200 ? 0.8 : 0.1;
        this.goal.copy(side).addScaledVector(to, k);
        this.goal.y = (player.pos.y + 450 - ac.pos.y) / 1500;
        c.burner = 0; c.brake = 0;
        break;
      }
      default: {
        const t = leadPoint(ac, player, aim);
        if (range < 1500 && t !== null) {
          this.goal.subVectors(aim, ac.pos);
          // Imperfect tracking: aim wanders with skill.
          const err = range * (1.15 - this.skill) * 0.035;
          this.goal.x += Math.sin(this.jink * 2.1) * err;
          this.goal.y += Math.cos(this.jink * 1.6) * err;
        } else {
          this.goal.copy(player.pos).addScaledVector(player.vel, Math.min(4, range / 900)).sub(ac.pos);
        }
        const slow = ac.speed < 190, closing = range < 900 && ac.speed > player.speed + 25;
        c.burner = !closing && (range > 1700 || slow || off > 0.7) ? 1 : 0;
        c.brake = closing && off < 0.6 && ac.speed > 180 ? 1 : 0;
      }
    }

    this.stayInCorridor();
    this.avoidGround();
    this.avoidCollision(range);
    steerToward(ac, this.goal, { aggression: Math.min(1, 0.45 + 0.5 * this.skill) });
    this.fight(dt, range, off, attacking);
  }

  decide(range, off, playerNose, attacking) {
    const { ac, world } = this;
    this.threat = world.incomingFor(ac, 2600);
    if (this.threat && this.skill > 0.4) { this.state = 'evade'; return; }
    if (this.state === 'evade') this.state = 'intercept';
    if ((this.state === 'break' || this.state === 'extend') && this.timer > 0) return;

    if (playerNose > 0.96 && range < 1300 && off > 1.2) {
      this.state = 'break'; this.timer = 2.5 + world.rng() * 2;
    } else if (this.state === 'break' || (range < 260 && off > 0.8)) {
      this.state = 'extend'; this.timer = 1.6 + world.rng() * 1.8;
    } else {
      this.state = attacking ? 'intercept' : 'support';
    }
  }

  avoidGround() {
    const { ac } = this;
    let push = 0;
    for (const t of [1, 2.2, 3.6]) {
      const x = ac.pos.x + ac.vel.x * t, z = ac.pos.z + ac.vel.z * t;
      const clearance = ac.pos.y + ac.vel.y * t - surfaceAt(x, z);
      const need = 170 + 25 * t;
      if (clearance < need) push = Math.max(push, Math.min(1.6, (need - clearance) / 160));
    }
    if (push > 0) {
      const flat = Math.hypot(ac.vel.x, ac.vel.z) || 1;
      this.goal.normalize().multiplyScalar(Math.max(0, 1 - push));
      this.goal.x += (ac.vel.x / flat) * push;
      this.goal.z += (ac.vel.z / flat) * push;
      this.goal.y = Math.max(this.goal.y, 0) + push * 1.3;
    }
  }

  /** Drag the fight back toward the valley so it never drifts off the map. */
  stayInCorridor() {
    if (this.world.mode !== 'campaign') return;
    const drift = this.ac.pos.x - valleyCenter(-this.ac.pos.z);
    if (Math.abs(drift) < 5500) return;
    this.goal.normalize();
    this.goal.x -= Math.sign(drift) * Math.min(2, (Math.abs(drift) - 5500) / 1000);
  }

  avoidCollision(range) {
    if (range > 330) return;
    const { ac, world } = this;
    side.subVectors(world.player.vel, ac.vel);
    to.subVectors(world.player.pos, ac.pos);
    if (to.dot(side) < 0) this.goal.normalize().addScaledVector(ac.up, 0.8);
  }

  fight(dt, range, off, attacking) {
    const { ac, world } = this;
    const offensive = this.state === 'intercept';
    if (this.burst > 0) {
      this.burst -= dt;
      world.fireGun(ac, dt, (1.25 - this.skill) * 0.022);
    } else if (offensive && attacking && range < 950 && this.gunCool <= 0) {
      if (leadPoint(ac, world.player, aim) !== null) {
        dir.subVectors(aim, ac.pos).normalize();
        if (dir.dot(ac.forward) > Math.cos(0.045)) {
          this.burst = 0.35 + 0.5 * this.skill;
          this.gunCool = 1.7 - this.skill * 0.8;
        }
      }
    }

    const canLock = offensive && attacking && off < 0.4 && range > 700 && range < 3300;
    this.lock = canLock ? this.lock + dt : Math.max(0, this.lock - dt * 2);
    if (this.lock > 1.8 && world.enemyMayLaunch()) {
      this.lock = -3;
      world.launch(ac, world.player, 'enemy');
    }
  }
}
