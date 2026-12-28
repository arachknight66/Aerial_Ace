import { Vector3 } from 'three';
import { GROUND } from './config.js';
import { lineOfSight, surfaceAt, valleyCenter } from './terrain.js';

// Being unseen. Every sensor turns what it can see of you into a rate, and the rates
// add up to one number, `exposure`. At 1 somebody is sure, and the alarm goes up.
// Radar obeys the radar equation: returned power goes as cross-section / range^4, so
// the range at which you are noticed goes as the fourth root of the area you show.

const los = new Vector3(), eye = new Vector3(), beam = new Vector3();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const PATROL = { range: 2300, cone: Math.cos(52 * Math.PI / 180), near: 450 };
export const LAMP = { half: 0.11, top: 0.42 };
const SCAN = { range: 1800, cone: Math.cos(50 * Math.PI / 180), time: 2 };
const FORGET = 0.15, HIDE = 12;

export class Watch {
  constructor(world) {
    this.world = world; this.exposure = 0; this.alarm = false; this.alarms = 0; this.cold = 0;
    this.rate = 0; this.by = null; this.timer = 0; this.section = 1; this.heat = 1;
  }

  get limit() { return this.world.diff.alarms; }

  /** Radar cross-section toward a point, 1 for a clean head-on view: bellies, backs and open air brakes are what shine. */
  crossSection(from) {
    const p = this.world.player; los.subVectors(from, p.pos).normalize();
    return 1 + 5 * los.dot(p.up) ** 2 + 2 * los.dot(p.right) ** 2 + (p.controls.brake ? 1.5 : 0);
  }

  radarRange(g) { return g.spec.range * (this.crossSection(g.pos) ** 0.25) * this.world.diff.keen; }
  /** A pilot looking down at dark ground sees much less than one looking along the sky; a burner shows at any height. */
  patrolRange() { return PATROL.range * Math.sqrt(this.heat) * (this.low ? 0.55 : 1) * this.world.diff.keen; }

  /** Sudden things people notice: a launch, a burst, a fireball. */
  noise(amount) { if (!this.alarm && this.world.status === 'flying') { this.exposure += amount; this.by = 'GUNFIRE'; } }

  step(dt) {
    const { world } = this, p = world.player;
    if (!p.alive) return;
    this.heat = p.controls.burner ? 2.6 : 1;
    for (const g of world.ground) if (g.kind === 'lamp' && g.alive) this.sweep(g, dt);
    this.timer -= dt;
    if (this.timer <= 0) { this.timer = 0.1; this.look(); }
    this.read(dt);
    if (this.alarm) this.hunt(dt);
    else {
      this.exposure = clamp(this.exposure + (this.rate > 0 ? this.rate * world.diff.keen : -FORGET) * dt, 0, 1);
      if (this.exposure >= 1) this.raise();
    }
  }

  /** A searchlight swings to and fro, and follows anything it has caught. */
  sweep(g, dt) {
    g.phase += dt * g.pace;
    let want = g.home + Math.sin(g.phase) * g.swing;
    if (g.sees || this.alarm && g.pos.distanceTo(this.world.player.pos) < g.spec.range) { const p = this.world.player; want = Math.atan2(p.pos.x - g.pos.x, -(p.pos.z - g.pos.z)); }
    const d = Math.atan2(Math.sin(want - g.aim), Math.cos(want - g.aim)), most = (g.sees ? 0.1 : 0.6) * dt;
    g.aim += clamp(d, -most, most);
  }

  look() {
    const { world } = this, p = world.player, agl = p.pos.y - surfaceAt(p.pos.x, p.pos.z);
    this.rate = 0; this.by = null; this.low = agl < GROUND.radar.floor;
    const add = (rate, by) => { if (rate > this.rate) { this.rate = rate; this.by = by; } };
    for (const g of world.ground) {
      if (g.kind !== 'radar' && g.kind !== 'lamp') continue;
      g.sees = false; const d = g.pos.distanceTo(p.pos);
      if (!g.alive || d > 9000) continue;
      eye.copy(g.pos); eye.y += 9;
      if (g.kind === 'radar') {
        const reach = this.radarRange(g);
        if (d < reach && agl > g.spec.floor && lineOfSight(eye, p.pos)) { g.sees = true; add(0.16 + 0.5 * (1 - d / reach), 'RADAR'); }
      } else if (d < g.spec.range) {
        beam.subVectors(p.pos, eye); const flat = Math.hypot(beam.x, beam.z), off = Math.atan2(beam.x, -beam.z) - g.aim;
        if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < LAMP.half && Math.atan2(beam.y, flat) < LAMP.top && lineOfSight(eye, p.pos)) { g.sees = true; add(0.55 * (1 - 0.4 * d / g.spec.range), 'SEARCHLIGHT'); }
      }
    }
    const reach = this.patrolRange();
    for (const e of world.livingEnemies) {
      los.subVectors(p.pos, e.pos); const d = los.length(); e.sees = false;
      if (d > reach || (d > PATROL.near && los.dot(e.forward) / d < PATROL.cone) || !lineOfSight(e.pos, p.pos)) continue;
      e.sees = true; add(0.25 + 0.6 * (1 - d / reach), 'PATROL');
    }
  }

  raise() {
    const { world } = this;
    this.alarm = true; this.alarms++; this.cold = 0; this.exposure = 1;
    const over = this.alarms > this.limit;
    world.emit('alarm', { count: this.alarms, limit: this.limit, over });
    if (over) { world.status = 'dead'; world.emit('playerDown', { by: 'seen' }); return; }
    world.spawnFighters({ count: 2, ahead: 5600, alt: 900 });
  }

  /** The alarm lasts until nobody has seen you for a while. */
  hunt(dt) {
    const { world } = this, p = world.player;
    const chased = world.livingEnemies.some((e) => e.pos.distanceTo(p.pos) < 2600);
    this.cold = this.rate > 0 || chased ? Math.max(0, this.cold - dt) : this.cold + dt;
    if (this.cold < HIDE && (world.livingEnemies.length || this.cold < 4)) return;
    this.alarm = false; this.exposure = 0.25; this.cold = 0;
    for (const e of world.livingEnemies) e.pilot.beat ??= { s: [-e.pos.z, -e.pos.z + 9000], off: 0, alt: 700, i: 1 };
    world.emit('allClear');
  }

  /** Copying an archive: hold its mast somewhere ahead of you, near enough, with nothing in between. */
  read(dt) {
    const { world } = this, p = world.player;
    this.reading = null;
    for (const g of world.ground) {
      if (!g.mark || g.scanned || g.sector !== world.sector || !g.spec.archive) continue;
      los.subVectors(g.pos, p.pos); const d = los.length();
      if (d > SCAN.range || los.dot(p.forward) / d < SCAN.cone || !lineOfSight(p.pos, eye.copy(g.pos).setY(g.pos.y + 20))) continue;
      this.reading = g; g.scan = (g.scan ?? 0) + dt / SCAN.time;
      if (g.scan >= 1) { g.scanned = true; this.reading = null; world.emit('scanned', { entity: g, left: world.marksLeft() }); }
    }
  }
}

/** Where a patrol is heading: back and forth along the valley between two distances. */
export function beatPoint(beat, out) {
  const s = beat.s[beat.i], x = valleyCenter(s) + beat.off;
  return out.set(x, surfaceAt(x, -s) + beat.alt, -s);
}
