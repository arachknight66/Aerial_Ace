import { Vector3, Quaternion } from 'three';
import { Aircraft, G } from './flight.js';
import { Pilot } from './pilot.js';
import { Wingman } from './wingman.js';
import { Watch, beatPoint } from './stealth.js';
import { leadPoint, closestApproach, proportionalNavigation, MUZZLE } from './ballistics.js';
import { surfaceAt, lineOfSight, valleyCenter, setMap, CORRIDOR_END, CLEARED } from './terrain.js';
import { Maneuver } from './maneuver.js';
import { steerToward } from './autopilot.js';
import { overWater, skim } from './water.js';
import { DIFFICULTY, PLAYER, WING, GUN, MISSILE, GROUND } from './config.js';
import { openMission, place, sectorAt } from './mission.js';

const FWD = new Vector3(0, 0, -1), UP = new Vector3(0, 1, 0);
const a = new Vector3(), b = new Vector3(), rel = new Vector3(), move = new Vector3(), acc = new Vector3();
let nextId = 1;

/**
 * The whole game simulation, with no rendering, audio or DOM. It reports what
 * happened through `emit`, so it runs identically in the browser and in tests.
 */
export class World {
  constructor({ difficulty = 'pilot', mode = 'campaign', mission = 0, map = null, hour, from = null, sector = 0, rng = Math.random, score = 0, kills = 0 } = {}) {
    this.diff = DIFFICULTY[difficulty];
    this.mode = mode; this.rng = rng;
    this.missionIndex = mission; this.hour = hour; this.from = from; this.mission = mode === 'campaign' ? openMission(mission) : null;
    if (this.mission) this.hour = this.mission.hour; else if (map) setMap(map);
    this.sectors = this.mission?.sectors ?? []; this.exit = this.mission?.exit ?? CORRIDOR_END;
    CLEARED.length = 0; for (const sector of this.sectors) for (const g of sector.ground) { const at = place(g); CLEARED.push([at.x, -at.s]); }
    this.ward = null; this.goalAt = null; this.wardCool = 7;
    this.listeners = [];
    this.time = 0; this.score = score; this.kills = kills;
    this.shots = 0; this.hits = 0;
    this.enemies = []; this.ground = []; this.missiles = []; this.bullets = []; this.flares = [];
    this.status = 'flying'; // flying | dead | won
    this.launchCool = 6; this.outside = 0;
    this.sector = sector; this.sectorTime = 0; this.spawned = new Set(); this.radioSent = new Set();
    this.wave = 0; this.waveTimer = 3;
    this.aceDown = false; this.samTimer = 0;
    this.watch = this.mission?.stealth ? new Watch(this) : null; // on a quiet mission, being seen is the danger
    this.spawnPlayer(); this.spawnWing();
    for (let i = sector; i < this.sectors.length; i++) this.placeGround(i);
    if (this.sectors[sector]?.ward) this.spawnWard();
    this.spawnPatrols(sector);
  }

  on(fn) { this.listeners.push(fn); }
  emit(type, data = {}) { for (const fn of this.listeners) fn(type, data); }

  get progress() { return -this.player.pos.z; }
  get livingEnemies() { return this.enemies.filter((e) => e.alive); }

  // ---------------------------------------------------------------- setup

  spawnPlayer() {
    const s = this.from ?? (this.mode === 'endless' ? 27000 : this.sector || this.sectors[0]?.start ? this.sectors[this.sector].start + 150 : -600);
    const x = valleyCenter(s);
    const y = this.watch ? surfaceAt(x, -s) + 130 : Math.max(650, surfaceAt(x, -s) + 500);
    const p = new Aircraft({ pos: new Vector3(x, y, -s), speed: 270 });
    Object.assign(p, {
      id: nextId++, kind: 'player', side: 'us', alive: true, hp: PLAYER.hp, radius: 6,
      gunAmmo: PLAYER.gunAmmo, missiles: PLAYER.missiles, rails: Array(PLAYER.rails).fill(0),
      flareCount: PLAYER.flares, flareCool: 0, gunTimer: 0, target: null, lock: 0, sinceHit: 99, trick: null,
    });
    this.player = p;
  }

  /** Ash. Can be shot down like anybody else, and is then gone until the next mission or a retry from a checkpoint. */
  spawnWing() {
    const p = this.player, pos = p.pos.clone(); pos.x += 58; pos.z -= 34; pos.y = Math.max(pos.y, surfaceAt(pos.x, pos.z) + 60);
    const w = new Aircraft({ pos, speed: p.speed });
    Object.assign(w, { id: nextId++, kind: 'wingman', side: 'us', name: 'ASH', alive: true, hp: WING.hp, maxHp: WING.hp, radius: 6, gunTimer: 0, dying: 0, kills: 0, danger: 4 });
    w.pilot = new Wingman(w, this); this.wing = w;
  }

  stepWing(dt) {
    const w = this.wing, p = this.player; if (!w || w.gone) return;
    if (!w.alive) { this.wreck(w, dt); return; }
    w.danger -= dt;
    w.pilot.step(dt); w.step(dt);
    const floor = surfaceAt(w.pos.x, w.pos.z) + 9; // Ash knows this ground better than the autopilot does
    if (w.pos.y < floor) { w.pos.y = floor; w.vel.y = Math.max(w.vel.y, 12); }
    const far = a.subVectors(w.pos, p.pos).length();
    if (far > 7500 || (far > 1500 && !w.pilot.quarry && !w.pilot.threat && a.dot(p.forward) < 0.3 * far)) { // left behind and out of sight: rejoin abreast, just outside the view
      a.copy(p.vel).setY(0).normalize(); w.pos.copy(p.pos).addScaledVector(a, 350); w.pos.x += -a.z * 900 * w.pilot.side; w.pos.z += a.x * 900 * w.pilot.side; w.pos.y = Math.max(w.pos.y, surfaceAt(w.pos.x, w.pos.z)) + 120;
      w.vel.copy(p.vel); w.quat.copy(p.quat); w.updateAxes(); w.moved = true; // the vapour trail must not stretch across the sky
    }
  }

  spawnPatrols(index) {
    for (const beat of this.sectors[index]?.patrols ?? []) for (let i = 0; i < (beat.count ?? 1); i++) {
      const own = { s: beat.s, off: (beat.off ?? 0) + i * 160, alt: beat.alt + i * 60, i: 1 }, pos = beatPoint({ ...own, i: 0 }, new Vector3()); pos.z -= i * 120;
      const quat = new Quaternion().setFromUnitVectors(FWD, b.set(0, 0, Math.sign(beat.s[0] - beat.s[1])));
      this.addFighter({ pos, quat, speed: 200, slot: i, beat: own });
    }
  }

  placeGround(index) {
    for (const g of this.sectors[index].ground) {
      const spec = GROUND[g.kind], at = place(g);
      const z = -at.s;
      this.ground.push({
        id: nextId++, kind: g.kind, mark: Boolean(g.mark), side: 'them', sector: index, alive: true, isGround: true,
        hp: spec.hp, radius: spec.radius, spec, vel: new Vector3(),
        pos: new Vector3(at.x, surfaceAt(at.x, z) + (spec.lift ?? 5), z), yaw: -Math.atan((valleyCenter(at.s + 60) - valleyCenter(at.s - 60)) / 120),
        lock: 0, cool: 2 + this.rng() * 3, burst: 0, gunTimer: 0,
        ...(g.kind === 'lamp' && { home: g.face ?? Math.PI, aim: g.face ?? Math.PI, swing: g.swing ?? 1.1, pace: g.pace ?? 0.45, phase: g.phase ?? this.rng() * 6 }),
      });
    }
  }

  /** The transport the escort mission protects: slow, unarmed, on rails of its own making. */
  spawnWard() {
    const s = this.sectors[this.sector].start + 1000, x = valleyCenter(s), y = Math.max(480, surfaceAt(x, -s) + 420);
    const w = new Aircraft({ pos: new Vector3(x, y, -s), speed: 190 });
    Object.assign(w, { id: nextId++, kind: 'courier', side: 'us', name: 'HERON TWO', alive: true, hp: 200, maxHp: 200, radius: 9, gunTimer: 0, flareCool: 0, flareCount: 8 });
    this.ward = w;
  }

  stepWard(dt) {
    const w = this.ward; if (!w?.alive) return;
    const s = -w.pos.z + 1500, x = valleyCenter(s); let floor = 0;
    for (const k of [700, 1500, 2600]) floor = Math.max(floor, surfaceAt(valleyCenter(-w.pos.z + k), w.pos.z - k));
    a.set(x, Math.max(480, floor + 380), -s).sub(w.pos).normalize();
    steerToward(w, a, { aggression: 0.35 });
    w.controls.throttle = w.speed < 190 ? 0.85 : 0.3; w.controls.burner = 0; w.controls.brake = w.speed > 215 ? 0.6 : 0;
    w.step(dt); w.flareCool -= dt; this.wardCool -= dt;
    const m = this.incomingFor(w, 1100);
    if (m && w.flareCool <= 0 && w.flareCount > 0) { w.flareCool = 5; w.flareCount--; this.dropFlares(w); }
    if (w.pos.y - surfaceAt(w.pos.x, w.pos.z) < 3) this.kill(w, 'terrain');
  }

  spawnFighters({ count, ahead, alt, ace = false }) {
    const p = this.ward?.alive ? this.ward : this.player, goal = this.sectors[this.sector]?.goal;
    a.set(p.vel.x, 0, p.vel.z);
    if (this.mode === 'campaign' && goal !== 'hold') a.set(0, 0, -1); // always from the north
    else if (a.lengthSq() < 1) a.set(0, 0, -1);
    a.normalize();
    for (let i = 0; i < count; i++) {
      const isAce = ace && i === 0;
      const x = p.pos.x + a.x * ahead + -a.z * (i - (count - 1) / 2) * 420;
      const z = p.pos.z + a.z * ahead + a.x * (i - (count - 1) / 2) * 420;
      const y = Math.max(alt, surfaceAt(x, z) + 450) + i * 60;
      const quat = new Quaternion().setFromUnitVectors(FWD, b.copy(a).negate());
      this.addFighter({ pos: new Vector3(x, y, z), quat, speed: 250, ace: isAce, slot: i });
    }
  }

  addFighter({ pos, quat, speed, ace = false, slot = 0, beat = null }) {
    const e = new Aircraft({ pos, quat, speed });
    Object.assign(e, {
      id: nextId++, kind: ace ? 'ace' : 'fighter', side: 'them', alive: true, dying: 0,
      name: ace ? 'VARG' : beat ? 'PATROL' : 'BANDIT', hp: ace ? 230 : 55, radius: 11, gunTimer: 0,
    });
    e.pilot = new Pilot(e, this, { ace, slot, beat });
    this.enemies.push(e);
    this.emit('spawn', { entity: e });
  }

  // ---------------------------------------------------------------- weapons

  /** Fires as many rounds as `dt` allows; `spread` widens the cone (radians). */
  fireGun(ac, dt, spread = GUN.spread) {
    ac.gunTimer += dt;
    while (ac.gunTimer >= GUN.interval) {
      ac.gunTimer -= GUN.interval;
      a.copy(ac.forward);
      if (ac === this.player) {
        if (ac.gunAmmo <= 0) return;
        ac.gunAmmo--; this.shots++;
        this.assistAim(ac, a); this.watch?.noise(0.012);
      } else if (leadPoint(ac, ac.pilot?.prey ?? this.player, b) !== null) {
        b.sub(ac.pos).normalize();
        if (b.dot(a) > Math.cos(0.06)) a.copy(b);
      }
      a.x += (this.rng() - 0.5) * 2 * spread;
      a.y += (this.rng() - 0.5) * 2 * spread;
      a.z += (this.rng() - 0.5) * 2 * spread;
      a.normalize();
      this.addBullet(ac.side, b.copy(ac.pos).addScaledVector(ac.forward, 9), a, ac.vel, GUN.damage, ac === this.wing ? 'wing' : ac.side);
      this.emit('gun', { entity: ac });
    }
  }

  assistAim(ac, dir) {
    const t = ac.target;
    if (!t || !t.alive || leadPoint(ac, t, b) === null) return;
    b.sub(ac.pos).normalize();
    if (b.dot(dir) > Math.cos(this.diff.aimAssist * Math.PI / 180)) dir.copy(b);
  }

  addBullet(side, pos, dir, carrierVel, damage, by = side) {
    this.bullets.push({
      side, by, damage, life: GUN.life, pos: pos.clone(),
      vel: dir.clone().multiplyScalar(MUZZLE).add(carrierVel),
    });
  }

  launch(from, target, kind) {
    const spec = MISSILE[kind];
    const dir = from.isGround ? a.subVectors(target.pos, from.pos).normalize().add(UP).normalize() : a.copy(from.forward);
    const m = {
      id: nextId++, kind, spec, side: from.side, by: from === this.wing ? 'wing' : from.side, target, age: 0, dead: false,
      pos: from.pos.clone().addScaledVector(from.isGround ? UP : from.up, from.isGround ? 6 : -2.5),
      vel: from.vel.clone().addScaledVector(dir, 35), dir: dir.clone(),
    };
    this.missiles.push(m);
    if (from === this.player) this.watch?.noise(0.45);
    if (target && target === this.wing) this.wing.danger = this.diff.missileGap;
    if (target === this.player) this.launchCool = this.diff.missileGap; else if (target && target === this.ward) this.wardCool = this.diff.missileGap;
    this.emit('launch', { missile: m, from });
    return m;
  }

  enemyMayLaunch(at = this.player) {
    if ((at === this.player ? this.launchCool : at === this.wing ? at.danger : this.wardCool) > 0) return false;
    return this.missiles.filter((m) => m.target === at && !m.dead).length < this.diff.missilesInFlight;
  }

  incomingFor(target, range = Infinity) {
    let best = null, bestD = range;
    for (const m of this.missiles) {
      if (m.dead || m.target !== target) continue;
      const d = m.pos.distanceTo(target.pos);
      if (d < bestD) { best = m; bestD = d; }
    }
    return best;
  }

  /**
   * A flare only works if the seeker sees it beside the jet: too far out and the
   * missile re-acquires, and a jet flying across the seeker's view drops out of
   * its gate faster than one flying straight away.
   */
  dropFlares(ac) {
    for (let i = 0; i < 6; i++) {
      this.flares.push({
        pos: ac.pos.clone(), life: 2.6 + this.rng(),
        vel: ac.vel.clone().multiplyScalar(0.75).addScaledVector(ac.up, -8 - this.rng() * 26).addScaledVector(ac.right, (i - 2.5) * 13 + (this.rng() - 0.5) * 14).addScaledVector(ac.forward, (this.rng() - 0.5) * 50),
      });
    }
    const decoy = this.flares[this.flares.length - 3];
    for (const m of this.missiles) {
      if (m.dead || m.target !== ac) continue;
      rel.subVectors(m.pos, ac.pos);
      const range = rel.length();
      if (range > 2400) continue;
      const beam = 1 - Math.abs(rel.normalize().dot(a.copy(ac.vel).normalize()));
      const chance = 0.45 + 0.4 * beam + (range < 1300 ? 0.12 : 0);
      if (this.rng() < chance) { m.target = decoy; m.decoyed = true; this.emit('decoyed', { missile: m, from: ac }); }
    }
    this.emit('flares', { entity: ac });
  }

  // ---------------------------------------------------------------- damage

  damage(entity, amount, by) {
    if (!entity.alive) return;
    if (entity === this.player) {
      amount *= this.diff.damage;
      entity.sinceHit = 0;
    }
    if (entity === this.ward) amount *= by === 'us' ? 0.2 : this.diff.damage * 0.8;
    if (entity === this.wing) amount *= this.diff.damage * WING.frail; // the same guns and missiles, a slightly weaker jet
    if (by === 'wing' && entity.kind === 'ace') amount *= 0.3; // Varg is yours
    entity.hp -= amount;
    this.emit('hit', { entity, amount, by });
    if (entity.hp <= 0) this.kill(entity, by);
  }

  kill(entity, by) {
    if (!entity.alive) return;
    entity.alive = false; entity.hp = 0;
    if (entity === this.ward) {
      this.status = 'dead';
      this.emit('explosion', { pos: entity.pos.clone(), size: 2.4 });
      this.emit('playerDown', { by: 'ward' });
      return;
    }
    if (entity === this.player) {
      this.status = 'dead';
      this.emit('explosion', { pos: entity.pos.clone(), size: 2 });
      this.emit('playerDown', { by });
      return;
    }
    if (entity === this.wing) {
      entity.dying = 2.5 + this.rng() * 3; entity.spin = this.rng() < 0.5 ? -0.8 : 0.8;
      this.emit('explosion', { pos: entity.pos.clone(), size: 0.9 });
      entity.pilot.say('down', true); this.emit('wingDown', { by });
      this.emit('radio', { who: 'LANTERN', text: 'Ash is down. Good chute, rescue is on the way. You are on your own, Ember.' });
      return;
    }
    if (entity.isGround) {
      this.emit('explosion', { pos: entity.pos.clone(), size: entity.kind === 'tank' ? 2.4 : 1.8, ground: true });
    } else {
      entity.dying = 1.2 + this.rng() * 2.6;
      entity.spin = (this.rng() - 0.5) * 2;
      if (by === 'wing') this.wing.kills++; else this.kills++;
      this.emit('explosion', { pos: entity.pos.clone(), size: 0.9 });
      if (entity.kind === 'ace') this.aceDown = true;
    }
    const base = entity.isGround ? entity.spec.score : entity.kind === 'ace' ? 5000 : 1000;
    const points = by === 'us' || by === 'wing' ? Math.round(base * this.diff.score * (by === 'wing' ? 0.5 : 1)) : 0;
    this.score += points;
    this.emit('kill', { entity, points, by });
    if (by === 'wing') this.wing.pilot.say(entity.isGround ? 'raid' : 'kill');
    this.watch?.noise(0.45);
    if (entity.mark && this.marksLeft()) this.emit('radio', { who: 'LANTERN', text: `${entity.spec.label[0]}${entity.spec.label.slice(1).toLowerCase()} destroyed. ${['', 'One', 'Two', 'Three'][this.marksLeft()] ?? this.marksLeft()} left.` });
    if (entity.kind === 'radar') this.emit('radio', { who: 'LANTERN', text: 'Radar is down. Launchers in this sector are blind.' });
    if (this.player.target === entity) this.cycleTarget(true);
  }

  // ---------------------------------------------------------------- targeting

  candidates() {
    const p = this.player;
    return [...this.enemies, ...this.ground].filter((e) => e.alive && !e.spec?.archive && e.pos.distanceTo(p.pos) < (e.mark ? 6500 : e.isGround ? 5000 : 9000));
  }

  /** Prefers what is near the nose; `nearest` picks the most pressing fighter instead. */
  cycleTarget(nearest = false) {
    const p = this.player;
    const scored = this.candidates().map((e) => {
      rel.subVectors(e.pos, p.pos);
      const range = rel.length();
      const off = Math.acos(Math.min(1, Math.max(-1, rel.dot(p.forward) / range)));
      return { e, score: range * (1 + off * 1.6) * (e.isGround ? (nearest ? 5 : 1.6) : 1) };
    }).sort((m, n) => m.score - n.score);
    let pick = scored[0]?.e ?? null;
    if (!nearest && pick === p.target && scored[1]) pick = scored[1].e;
    if (pick !== p.target) { p.target = pick; p.lock = 0; }
  }

  /** Simple controls: whatever the nose is pointed at becomes the target. */
  autoTarget() {
    const p = this.player;
    let best = null, least = 0.45;
    for (const e of this.candidates()) {
      rel.subVectors(e.pos, p.pos); const range = rel.length();
      if (range > PLAYER.lockRange * 1.3) continue;
      const off = Math.acos(Math.min(1, Math.max(-1, rel.dot(p.forward) / range))) * (e.isGround ? 1.5 : 1) - (e === p.target ? 0.12 : 0);
      if (off < least) { least = off; best = e; }
    }
    if (best && best !== p.target) { p.target = best; p.lock = 0; }
  }

  // ---------------------------------------------------------------- stepping

  step(dt, input = {}) {
    this.time += dt; this.sectorTime += dt; this.launchCool -= dt;
    if (this.player.alive) this.stepPlayer(dt, input);
    this.stepWard(dt); this.stepWing(dt);
    this.stepEnemies(dt);
    this.stepGround(dt);
    this.stepMissiles(dt);
    this.stepBullets(dt);
    for (const f of this.flares) {
      f.life -= dt;
      f.vel.multiplyScalar(1 - 0.9 * dt); f.vel.y -= G * 0.5 * dt;
      f.pos.addScaledVector(f.vel, dt);
    }
    this.flares = this.flares.filter((f) => f.life > 0);
    if (this.status === 'flying') { this.watch?.step(dt); this.stepMission(dt); }
  }

  /** Start a set-piece manoeuvre, or say why not. A new one replaces one in progress. */
  perform(id) {
    const p = this.player;
    if (p.trick) this.breakOff();
    const why = Maneuver.refuse(id, p);
    if (why) { this.emit('refused', { why }); return; }
    p.trick = new Maneuver(id, p); this.emit('trick', { id, name: p.trick.name });
  }

  breakOff() { if (!this.player.trick) return; this.player.trick.stop(); this.player.trick = null; this.emit('trickOver'); }

  /** Never fly a program into the ground: hand control back while there is still room to pull out. */
  stepTrick(dt) {
    const p = this.player, m = p.trick, sink = -p.vel.y;
    if (!m.step(dt)) { p.trick = null; this.emit('trickOver'); return; }
    if (m.flares && p.flareCount > 0) { p.flareCount--; p.flareCool = 1; this.dropFlares(p); }
    const room = (sink > 0 ? sink * sink / (2 * 6 * G) * 0.9 : 0) + 60;
    if (sink > 25 && p.up.y > 0.2 && p.pos.y - surfaceAt(p.pos.x + p.vel.x, p.pos.z + p.vel.z) < room) this.breakOff();
  }

  stepPlayer(dt, input) {
    const p = this.player;
    if (input.trick) this.perform(input.trick);
    if (input.stopTrick) this.breakOff();
    if (input.order && this.wing?.alive) this.wing.pilot.command();
    if (p.trick) this.stepTrick(dt);
    p.step(dt);
    p.sinceHit += dt; p.flareCool -= dt;
    if (p.sinceHit > PLAYER.regenDelay && p.hp < PLAYER.regenCap) p.hp = Math.min(PLAYER.regenCap, p.hp + PLAYER.regenRate * dt);
    p.rails = p.rails.map((r) => Math.max(0, r - dt));

    const wet = p.wet > 0, sank = skim(p, dt);
    if (p.wet > 0 && !wet) this.emit('skim', { pos: p.pos.clone() });
    if (sank || p.pos.y - surfaceAt(p.pos.x, p.pos.z) < (p.pos.y < 9 && overWater(p.pos.x, p.pos.z) ? 0.5 : 3)) { this.crash = true; p.hp = 0; this.kill(p, 'terrain'); return; }

    if (!p.target || !p.target.alive || p.target.pos.distanceTo(p.pos) > 10000) this.cycleTarget(true);
    if (input.nextTarget) { this.cycleTarget(); this.chosen = this.time + 6; }
    else if (input.auto && this.time > (this.chosen ?? 0) && !input.gun) this.autoTarget();

    const t = p.target;
    let inCone = false;
    if (t) {
      rel.subVectors(t.pos, p.pos);
      const range = rel.length();
      inCone = range < PLAYER.lockRange && rel.dot(p.forward) / range > Math.cos(PLAYER.lockCone);
    }
    p.lock = inCone ? Math.min(1, p.lock + dt / PLAYER.lockTime) : Math.max(0, p.lock - dt * 2);

    p.firing = Boolean(input.gun && p.gunAmmo > 0);
    if (p.firing) this.fireGun(p, dt); else p.gunTimer = 0;
    if (input.missile) {
      const rail = p.rails.findIndex((r) => r <= 0);
      if (p.missiles <= 0 || rail < 0) this.emit('dry');
      else if (input.auto && p.lock < 1) this.emit('nolock');
      else {
        p.rails[rail] = PLAYER.railReload; p.missiles--;
        this.launch(p, p.lock >= 1 ? t : null, 'player');
      }
    }
    const save = input.auto && this.diff.autoFlares && p.flareCount > 0 && p.flareCool <= 0 && this.incomingFor(p, 1100); // Cadet has help
    if ((input.flare || save) && p.flareCool <= 0) {
      if (p.flareCount > 0) { p.flareCount--; p.flareCool = 1; this.dropFlares(p); } else this.emit('dry');
    }
  }

  /** The attack goes to whoever is best placed: close, and out of the player's sight. Current attackers keep a small edge. */
  pickAttackers() {
    const p = this.player;
    const cost = new Map(this.livingEnemies.map((e) => {
      rel.subVectors(e.pos, p.pos); const d = rel.length();
      const seen = rel.dot(p.forward) / (d || 1);
      return [e, d * (1 + 0.45 * seen) * (e.pressing ? 0.75 : 1) + (e.pilot.state === 'evade' || e.pilot.state === 'regroup' || e.pilot.onWing ? 4000 : 0)];
    }));
    const list = [...cost.keys()].sort((m, n) => cost.get(m) - cost.get(n)).slice(0, this.diff.attackers);
    for (const e of cost.keys()) e.pressing = list.includes(e);
    return list;
  }

  /** A pilot with the player on its tail says so; you hear the team react. */
  callForHelp(e) {
    if (this.livingEnemies.length < 2 || this.time < (this.helpAt ?? 0)) return;
    this.helpAt = this.time + 16;
    const lines = e.kind === 'ace' ? ['Good. Stay on me. Look at nothing else.'] : ['He is on my tail. Get him off me.', 'Breaking. Take him from the side.', 'Cannot shake him. Cover me.'];
    this.emit('radio', { who: e.name, text: lines[Math.floor(this.rng() * lines.length)] });
  }

  stepEnemies(dt) {
    const p = this.player;
    const pressing = this.pickAttackers();
    let onAsh = 0; // Ash faces no more at once than you do
    for (const e of this.enemies) if (e.alive && (e.kind === 'ace' || e.pilot.prey !== p) && !pressing.includes(e) && !(e.pilot.onWing && ++onAsh > this.diff.attackers)) pressing.push(e);

    for (const e of this.enemies) {
      if (e.alive) {
        e.pilot.step(dt, pressing.includes(e));
        e.step(dt);
        if (e.pos.y - surfaceAt(e.pos.x, e.pos.z) < 4) { e.hp = 0; this.kill(e, 'terrain'); e.dying = 0.01; }
        const d = e.pos.distanceTo(p.pos);
        if (p.alive && d < 13) { this.damage(e, 200, 'us'); this.damage(p, 60, 'collision'); }
        if (d > 13000 && e.kind !== 'ace' && !e.pilot.beat && !(this.ward?.alive && e.pos.distanceTo(this.ward.pos) < 13000)) { e.gone = true; e.alive = false; }
      } else if (!e.gone) this.wreck(e, dt);
    }
    this.enemies = this.enemies.filter((e) => !e.gone);
  }

  /** Shot down: ballistic, tumbling and burning until it hits something. */
  wreck(e, dt) {
    e.dying -= dt;
    e.controls.pitch = -0.1; e.controls.roll = e.spin; e.controls.burner = 0; e.controls.throttle = 0;
    e.step(dt);
    e.vel.y -= 14 * dt;
    this.emit('burning', { entity: e, dt });
    const surface = surfaceAt(e.pos.x, e.pos.z);
    if (e.dying <= 0 || e.pos.y < surface + 4) {
      e.gone = true;
      this.emit('explosion', { pos: e.pos.clone(), size: 1.7, ground: e.pos.y < surface + 30 });
    }
  }

  radarUp(sector) {
    return !this.ground.some((g) => g.kind === 'radar' && g.sector === sector && !g.alive);
  }

  stepGround(dt) {
    this.samTimer -= dt;
    const scan = this.samTimer <= 0;
    if (scan) this.samTimer = 0.2;
    this.samTracking = false;
    for (const g of this.ground) {
      if (!g.alive || !this.player.alive || !g.spec.role) continue;
      if (this.watch && !this.watch.alarm) { g.lock = 0; continue; } // nobody has given the order to fire
      const p = this.wing?.alive && this.wing.pos.distanceTo(g.pos) < this.player.pos.distanceTo(g.pos) * (g.foe === this.wing ? 1.15 : 0.85) ? this.wing : this.player; // whichever of you is nearer
      if (g.foe !== p) { g.foe = p; g.lock = 0; g.sees = false; }
      const range = g.pos.distanceTo(p.pos);
      g.cool -= dt;
      if (range > g.spec.range) { g.lock = 0; g.sees = false; continue; }
      if (scan) {
        const agl = p.pos.y - surfaceAt(p.pos.x, p.pos.z);
        a.copy(g.pos); a.y += 8;
        g.sees = (g.spec.role === 'gun' || (agl > g.spec.floor && this.radarUp(g.sector))) && lineOfSight(a, p.pos);
      }
      if (g.spec.role === 'missile') {
        g.lock = g.sees ? g.lock + dt : Math.max(0, g.lock - dt * 2);
        if (g.lock > 0.3 && p === this.player) this.samTracking = true;
        if (g.lock > 2.6 && g.cool <= 0 && this.enemyMayLaunch(p)) {
          g.lock = 0; g.cool = 9;
          this.launch(g, p, 'sam');
        }
      } else if (g.sees) {
        if (g.burst <= 0 && g.cool <= 0) { g.burst = 1.3; g.cool = 2.6; }
        if (g.burst > 0) {
          g.burst -= dt; g.gunTimer += dt;
          if (g.gunTimer > 0.11 && leadPoint(g, p, b) !== null) {
            g.gunTimer = 0;
            const err = 0.03 * (1.35 - this.diff.skill);
            a.subVectors(b, g.pos).normalize();
            a.x += (this.rng() - 0.5) * 2 * err; a.y += (this.rng() - 0.5) * 2 * err; a.z += (this.rng() - 0.5) * 2 * err;
            b.copy(g.pos); b.y += 4;
            this.addBullet('them', b, a.normalize(), g.vel, 5);
            this.bullets[this.bullets.length - 1].life = 2.3;
            this.emit('gun', { entity: g });
          }
        }
      }
    }
  }

  stepMissiles(dt) {
    for (const m of this.missiles) {
      const { spec } = m;
      m.age += dt;
      const V = Math.max(1, m.vel.length());
      m.dir.copy(m.vel).divideScalar(V);

      // Seeker: flares burn out, and anything outside the gimbal limit is lost.
      if (m.target) {
        rel.subVectors(m.target.pos, m.pos);
        const gone = m.target.life !== undefined ? m.target.life <= 0 : !m.target.alive;
        if (gone || (m.age > 0.8 && rel.dot(m.dir) < 0.35 * rel.length())) m.target = null;
      }

      acc.set(0, 0, 0);
      if (m.target && m.age > 0.25) {
        proportionalNavigation(m.pos, m.vel, m.target.pos, m.target.vel, spec.nav, acc);
        // Pure pursuit helps while the motor is still building speed.
        rel.subVectors(m.target.pos, m.pos).normalize().addScaledVector(m.dir, -rel.dot(m.dir));
        if (m.age < 1.6) acc.addScaledVector(rel, V * 1.6);
        acc.clampLength(0, spec.maxG * G * Math.min(1, V / 420));
      }
      const pull = acc.length();
      acc.addScaledVector(m.dir, (m.age < spec.burn ? spec.thrust : 0) - spec.drag * V * V - pull * 0.12);
      m.vel.addScaledVector(acc, dt);

      move.copy(m.vel).multiplyScalar(dt);
      if (m.target) {
        rel.subVectors(m.pos, m.target.pos);
        const relMove = a.copy(m.vel).sub(m.target.vel).multiplyScalar(dt);
        const c = closestApproach(rel, relMove);
        if (c.dist < spec.fuze) {
          m.pos.addScaledVector(move, c.t);
          m.dead = true;
          this.emit('explosion', { pos: m.pos.clone(), size: 0.7 });
          if (m.target.hp !== undefined) this.damage(m.target, spec.damage, m.by);
          continue;
        }
      }
      m.pos.add(move);
      if (m.age > spec.life) { m.dead = true; this.emit('fizzle', { missile: m }); }
      else if (m.pos.y < surfaceAt(m.pos.x, m.pos.z)) {
        m.dead = true;
        this.emit('explosion', { pos: m.pos.clone(), size: 0.8, ground: true });
      }
    }
    this.missiles = this.missiles.filter((m) => !m.dead);
  }

  stepBullets(dt) {
    const p = this.player;
    const targets = [...this.enemies.filter((e) => e.alive), ...this.ground.filter((g) => g.alive && Math.abs(g.pos.z - p.pos.z) < 4000)];
    for (const s of this.bullets) {
      s.life -= dt;
      s.vel.y -= G * dt;
      const pool = s.side === 'us' ? targets : [p, this.ward, this.wing].filter((t) => t?.alive);
      for (const t of pool) {
        rel.subVectors(s.pos, t.pos);
        if (rel.lengthSq() > 4e4) continue; // more than 200 m away
        a.copy(s.vel).sub(t.vel).multiplyScalar(dt);
        if (closestApproach(rel, a).dist < t.radius) {
          s.life = 0;
          if (s.by === 'us') this.hits++;
          this.emit('spark', { pos: s.pos.clone(), entity: t });
          this.damage(t, s.damage, s.by);
          break;
        }
      }
      s.pos.addScaledVector(s.vel, dt);
      if (s.life > 0 && s.pos.y < surfaceAt(s.pos.x, s.pos.z)) { s.life = 0; this.emit('dust', { pos: s.pos.clone() }); }
    }
    this.bullets = this.bullets.filter((s) => s.life > 0);
  }

  // ---------------------------------------------------------------- mission flow

  resupply(full) {
    const p = this.player;
    p.hp = full ? PLAYER.hp : Math.min(PLAYER.hp, p.hp + 50);
    const w = this.wing; if (w?.alive) { w.hp = full ? w.maxHp : Math.min(w.maxHp, w.hp + 50); w.pilot.flares = WING.flares; }
    p.gunAmmo = PLAYER.gunAmmo; p.missiles = PLAYER.missiles; p.flareCount = PLAYER.flares;
    this.emit('resupply');
  }

  stepMission(dt) {
    if (this.mode === 'demo') return; // menu backdrop
    if (this.mode === 'endless') return this.stepEndless(dt);
    const s = this.progress, lead = this.ward ? -this.ward.pos.z : s;
    let now = this.sector;
    const here = this.sectors[now], next = this.sectors[now + 1], met = this.goalMet();
    if (met && this.goalAt === null) {
      this.goalAt = this.time;
      if (here.goal) { this.emit('goal', { sector: here }); (here.done ?? []).forEach(([who, text]) => this.emit('radio', { who, text })); }
    }
    if (next && met && (here.goal === 'hold' || here.goal === 'duel' ? this.time - this.goalAt > 6 : lead >= next.start)) now = here.goal ? now + 1 : Math.max(now + 1, this.reachable(sectorAt(this.mission, s)));
    if (now !== this.sector) {
      this.goalAt = null;
      this.sector = now; this.sectorTime = 0; this.radioSent.clear(); this.spawnPatrols(now);
      if (this.watch) this.watch.alarms = 0;
      this.score += Math.round(500 * this.diff.score);
      this.resupply(true);
      this.emit('sector', { index: now, sector: this.sectors[now] });
      if (this.ward) this.ward.hp = Math.min(this.ward.maxHp, this.ward.hp + 70);
    }
    const sector = this.sectors[this.sector];
    sector.radio.forEach(([t, who, text], i) => {
      if (this.sectorTime > t && !this.radioSent.has(i)) { this.radioSent.add(i); if (who !== 'ASH' || this.wing?.alive) this.emit('radio', { who, text }); }
    });
    sector.fighters.forEach((wave, i) => {
      const key = `${this.sector}:${i}`;
      if ((wave.t !== undefined ? this.sectorTime > wave.t : lead > wave.at) && !this.spawned.has(key)) { this.spawned.add(key); this.spawnFighters(wave); }
    });

    const lateral = Math.abs(this.player.pos.x - valleyCenter(s));
    const strayed = lateral > 9000 || s < -4000 || (s > CORRIDOR_END + 1500 && !(met && !next)) || this.player.pos.y > 9500;
    this.outside = strayed ? this.outside + dt : 0;
    if (this.outside > 20) { this.outside = 0; this.player.hp = 0; this.kill(this.player, 'strayed'); }

    const last = !this.sectors[this.sector + 1];
    if (last && this.goalMet() && (sector.last ? this.time - (this.goalAt ?? this.time) > sector.last : lead > this.exit)) {
      this.status = 'won';
      this.score += Math.round(2500 * this.diff.score);
      this.emit('won');
    }
  }

  /** Skipping over a sector is fine unless one on the way has a goal. */
  reachable(target) {
    let i = this.sector + 1;
    while (i < target && !this.sectors[i].goal) i++;
    return i;
  }

  marksLeft() { return this.ground.filter((g) => g.mark && g.alive && !g.scanned && g.sector === this.sector).length; }

  goalMet() {
    const sector = this.sectors[this.sector];
    if (sector.goal === 'destroy' || sector.goal === 'scan') return this.marksLeft() === 0;
    if (sector.goal === 'duel') return this.aceDown;
    if (sector.goal === 'escort') return Boolean(this.ward?.alive);
    if (sector.goal === 'hold') return sector.fighters.every((_, i) => this.spawned.has(`${this.sector}:${i}`)) && !this.livingEnemies.length;
    return true;
  }

  stepEndless(dt) {
    if (this.livingEnemies.length) return;
    this.waveTimer -= dt;
    if (this.waveTimer > 0) return;
    this.wave++; this.waveTimer = 4;
    if (this.wave > 1) this.resupply(false);
    if (this.wing?.gone) this.spawnWing(); // over open country a fresh jet comes up with every wave
    this.emit('wave', { wave: this.wave });
    this.spawnFighters({ count: Math.min(6, 1 + Math.ceil(this.wave / 1.5)), ahead: 5000, alt: 1300, ace: this.wave % 5 === 0 });
  }
}
