import { Vector3 } from 'three';
import { flyToward, steerToward } from '../src/sim/autopilot.js';
import { leadPoint } from '../src/sim/ballistics.js';
import { surfaceAt, valleyCenter } from '../src/sim/terrain.js';

/** A competent, not superhuman, stand-in player used to prove the game can be finished. */
export class Bot {
  constructor() { this.shot = 0; this.goal = new Vector3(); this.aim = new Vector3(); }

  fly(world, dt) {
    const p = world.player, g = this.goal, c = p.controls;
    this.shot -= dt; if (this.leaving > 0) this.leaving -= dt;
    this.diving = false;
    const input = {};
    if (world.watch && !world.watch.alarm) return this.sneak(world, input);
    const foe = world.livingEnemies.sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
    const threat = world.incomingFor(p, 1500), mark = this.nextMark(world);
    c.burner = p.speed < 260 ? 1 : 0; c.brake = 0;

    if (threat) {
      if (world.rng() < dt * 1.5) input.flare = true;
      const los = threat.pos.clone().sub(p.pos).normalize();
      g.copy(p.forward).addScaledVector(los, -p.forward.dot(los)).normalize();
      c.burner = 1;
    } else if (foe && foe.pos.distanceTo(p.pos) < 7000) {
      p.target = foe;
      const range = foe.pos.distanceTo(p.pos);
      if (range < 1300 && leadPoint(p, foe, this.aim) !== null) g.copy(this.aim).sub(p.pos);
      else g.copy(foe.pos).sub(p.pos);
      g.normalize();
      const off = g.angleTo(p.forward);
      input.gun = range < 1000 && off < 0.03;
      if (p.lock >= 1 && this.shot <= 0 && range > 500) { input.missile = true; this.shot = 3.5; }
    } else if (mark && !mark.spec.archive) this.strike(world, mark, input);
    else if (world.ward?.alive && world.ward.pos.distanceTo(p.pos) > 1500) g.copy(world.ward.pos).sub(p.pos).setY(200).normalize(); // stay with the transport
    else {
      const s = (world.goalMet() || world.mission?.sectors[world.sector].goal !== 'hold' ? world.progress : 26000) + 1600, x = valleyCenter(s);
      g.set(x, Math.max(700, surfaceAt(x, -s) + 500), -s).sub(p.pos).normalize();
    }

    let push = 0;
    const need = this.diving && mark ? 70 : 200;
    for (const t of this.diving && mark ? [1, 2, 3] : [1, 2, 3.5, 5]) {
      const clear = p.pos.y + p.vel.y * t - surfaceAt(p.pos.x + p.vel.x * t, p.pos.z + p.vel.z * t);
      push = Math.max(push, Math.min(1.5, (need - clear) / 150));
    }
    if (push > 0) { g.multiplyScalar(Math.max(0, 1 - push)); g.x += p.forward.x * push * 0.6; g.z += p.forward.z * push * 0.6; g.y = Math.max(0, g.y) + push; }
    steerToward(p, g);
    return input;
  }

  /** Quiet missions: hug the ground along the valley, look at each archive on the way past, never touch the burner. */
  sneak(world, input) {
    const p = world.player, g = this.goal, c = p.controls, mark = this.nextMark(world), s = world.progress;
    const near = mark && Math.abs(-mark.pos.z - s) < 1800, light = world.ground.filter((g) => g.kind === 'lamp' && -g.pos.z > s - 200 && -g.pos.z < s + 2200)[0];
    let x = near ? mark.pos.x + Math.sign(valleyCenter(s) - mark.pos.x) * 140 : valleyCenter(s + 900);
    if (!near && light) x -= Math.sign(light.pos.x - valleyCenter(-light.pos.z)) * 300; // the far side of the canyon from a light
    c.burner = 0; c.brake = 0; c.throttle = 1;
    let climb = -0.35; // the steepest slope that clears the ground ahead by 70 m
    for (const t of [0.8, 1.5, 2.5, 3.5]) climb = Math.max(climb, (surfaceAt(p.pos.x + p.vel.x * t, p.pos.z + p.vel.z * t) + 70 - p.pos.y) / (p.speed * t));
    const back = mark && -mark.pos.z < s - 300 ? -1 : 1;
    g.set((x - p.pos.x) / 900, 0, -back).normalize().setY(Math.min(0.6, climb));
    flyToward(p, g, { path: 1 });
    return input;
  }

  nextMark(world) {
    const p = world.player;
    return world.ground.filter((g) => g.mark && !g.scanned && g.alive && g.sector === world.sector).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
  }

  /** Attack run: line up from a distance, shoot, pull out, and come round again if it still stands. */
  strike(world, mark, input) {
    const p = world.player, g = this.goal, flat = Math.hypot(mark.pos.x - p.pos.x, mark.pos.z - p.pos.z), height = p.pos.y - surfaceAt(p.pos.x, p.pos.z);
    p.target = mark;
    if (flat < 700 || height < 110) { this.leaving = this.leaving > 0 ? this.leaving : 7; }
    this.diving = !(this.leaving > 0) && flat < 4500;
    if (this.leaving > 0) { g.copy(p.vel).setY(0).normalize(); g.y = p.pos.y < 900 ? 0.4 : 0; return; }
    g.copy(mark.pos).sub(p.pos); if (flat > 4500) g.y = 900 - p.pos.y; g.normalize();
    const off = g.angleTo(p.forward);
    input.gun = flat < 1400 && off < 0.04;
    if (p.lock >= 1 && this.shot <= 0) { input.missile = true; this.shot = 3; }
  }
}
