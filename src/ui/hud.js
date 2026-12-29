import { Vector3 } from 'three';
import { leadPoint } from '../sim/ballistics.js';
import { surfaceAt, valleyCenter, valleyWidth, CORRIDOR_END } from '../sim/terrain.js';
import { MANEUVERS, Maneuver } from '../sim/maneuver.js';
import { PLAYER, GUN, GROUND } from '../sim/config.js';
import { LAMP, PATROL } from '../sim/stealth.js';
import { ORDERS } from '../sim/wingman.js';

const INK = '#a9ffc4', DIM = '#8fd3a6', FOE = '#ff7a5c', ALLY = '#8fd0ff', AMBER = '#ffc46b', SHADE = 'rgba(4,14,16,0.75)';
const ENEMY_VOICES = new Set(['VARG', 'HALCYON', 'BANDIT']);
const v = new Vector3(), lead = new Vector3(), dir = new Vector3();
const DEG = 180 / Math.PI;
const km = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);

export class Hud {
  constructor(canvas) {
    this.canvas = canvas; this.c = canvas.getContext('2d');
    this.log = []; this.toast = null; this.hurt = 0; this.hitMark = 0; this.radio = [];
    this.resize(); addEventListener('resize', () => this.resize());
  }

  resize() {
    const r = Math.min(2, devicePixelRatio);
    this.canvas.width = innerWidth * r; this.canvas.height = innerHeight * r;
    this.r = r;
    this.k = Math.min(1.35, Math.max(0.72, Math.min(innerHeight / 860, innerWidth / 1250)));
    this.W = innerWidth / this.k; this.H = innerHeight / this.k;
  }

  reset() { this.log = []; this.toast = null; this.radio = []; this.hurt = 0; this.hitMark = 0; this.trick = null; }
  note(text, t = 2.5) { this.log.unshift({ text, pts: '', t }); this.log.length = Math.min(4, this.log.length); }
  announce(title, sub) { this.toast = { title, sub, t: 5 }; }

  event(type, e, world) {
    if (type === 'radio') { if (!e.chatter || !this.radio.length) this.radio.push({ ...e, t: 0 }); }
    else if (type === 'alarm') { if (!e.over) this.announce(`Alarm ${e.count} of ${e.limit}`, `They have seen you. Shoot down the fighters or stay out of sight until it passes.${e.count === e.limit ? ' One more and it is over.' : ''}`); }
    else if (type === 'wingDown') this.note('Ash is down', 5);
    else if (type === 'allClear') this.announce('Lost them', 'They have stopped looking. Go dark again.');
    else if (type === 'scanned') { if (e.left) this.announce('Archive read', `${e.left} left. Nobody noticed.`); }
    else if (type === 'kill' && e.points) {
      const what = e.entity.isGround ? e.entity.spec.label : e.entity.name;
      this.log.unshift({ text: e.by === 'wing' ? `Ash: ${what} destroyed` : `${what} destroyed`, pts: `+${e.points}`, t: 4 });
      this.log.length = Math.min(4, this.log.length);
    } else if (type === 'hit') {
      if (e.entity === world.player) this.hurt = Math.min(1, this.hurt + 0.2 + e.amount / 40);
      else if (e.by === 'us') this.hitMark = 0.18;
    } else if (type === 'sector') this.announce(e.sector.name, `${e.sector.brief} Checkpoint reached. Jet repaired and rearmed.`);
    else if (type === 'wave') this.announce(`Wave ${e.wave}`, e.wave % 5 === 0 ? 'Varg is leading this one.' : e.wave > 1 ? 'Rearmed and partly repaired.' : 'Clear skies. Hold as long as you can.');
    else if (type === 'nolock') this.note('No lock yet: point at them a moment longer', 2);
    else if (type === 'decoyed' && e.from === world.player) this.note('Missile decoyed');
    else if (type === 'refused') this.note(e.why, 3);
    else if (type === 'trick') this.trick = e.name;
    else if (type === 'trickOver') this.trick = null;
    else if (type === 'goal' && world.sectors[world.sector + 1]) this.announce({ destroy: 'All targets destroyed', scan: 'All archives read', hold: 'Sky clear', duel: 'Varg is down' }[e.sector.goal] ?? 'Clear', e.sector.goal === 'destroy' || e.sector.goal === 'scan' ? 'Continue north.' : '');
  }

  project(p, camera) {
    v.copy(p).project(camera);
    return { x: (v.x + 1) / 2 * this.W, y: (1 - v.y) / 2 * this.H, front: v.z < 1 };
  }

  font(px, bold, mono = true) { this.c.font = `${bold ? 700 : 400} ${px}px ${mono ? '"B612 Mono"' : 'B612'}, monospace`; }

  text(s, x, y, { size = 14, color = INK, align = 'left', bold = false, mono = true } = {}) {
    const c = this.c;
    this.font(size, bold, mono); c.textAlign = align; c.textBaseline = 'middle';
    c.lineWidth = Math.max(2, size * 0.2); c.lineJoin = 'round'; c.strokeStyle = SHADE; c.strokeText(s, x, y);
    c.fillStyle = color; c.fillText(s, x, y);
  }

  /** Stroke a path twice: dark casing, then ink, so it reads over snow and sky alike. */
  stroke(path, color = INK, width = 1.6) {
    const c = this.c;
    c.lineCap = 'round';
    for (const [col, w] of [[SHADE, width + 2.2], [color, width]]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); path(c); c.stroke(); }
  }

  draw(dt, world, camera, { alerts, mode, input, paused }) {
    const c = this.c, p = world.player, { W, H } = this;
    c.setTransform(this.r * this.k, 0, 0, this.r * this.k, 0, 0);
    c.clearRect(0, 0, W, H);
    this.t = (this.t ?? 0) + dt; this.quiet = Boolean(world.watch && !world.watch.alarm);
    this.pad = input.pads; this.hurt = Math.max(0, this.hurt - dt * 1.4); this.hitMark -= dt;
    this.vignette(p);
    if (paused) return;
    this.comms(dt);
    if (!p.alive) return;

    this.markers(world, camera, input);
    if (mode !== 'back') this.sights(world, camera, input);
    this.tapes(p);
    this.heading(p);
    this.stores(p); if (world.wing) this.wingman(world, input);
    if (world.watch) this.exposure(world.watch, p);
    this.radar(world);
    this.objective(world);
    this.warnings(world, alerts);
    this.killLog(dt);
    this.combos(p, input);
    this.banner(dt, world.watch ? 40 : 0);
    if (input.settings.mouse && !input.locked && !input.pads.inUse) this.text(input.simple ? 'Click to fly with the mouse, or steer with the arrow keys' : 'Click to fly with the mouse, or press M for keyboard flight', this.W / 2, this.H * 0.68, { size: 15, align: 'center', color: '#fff' });
  }

  vignette(p) {
    const c = this.c, { W, H } = this;
    this.gee = (this.gee ?? 0) + ((p.alive && p.load > 7.2 ? (p.load - 7.2) / 2.2 : 0) - (this.gee ?? 0)) * 0.02;
    const fill = (rgb, a) => {
      if (a < 0.01) return;
      const g = c.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, Math.hypot(W, H) * 0.52);
      g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(1, `rgba(${rgb},${a})`);
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    };
    fill('0,0,0', 0.28 + Math.min(0.6, this.gee));
    fill('200,40,20', this.hurt * 0.55 + (p.alive && p.hp < 30 ? 0.16 + 0.08 * Math.sin((this.t ?? 0) * 5) : 0));
  }

  markers(world, camera) {
    const p = world.player, { W, H } = this;
    if (world.ward?.alive) this.friend(world.ward, p, camera);
    if (world.wing?.alive) this.friend(world.wing, p, camera, true);
    const marks = world.ground.filter((g) => g.mark && !g.scanned && g.alive && g.sector === world.sector), nearest = marks.sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
    for (const e of [...world.enemies, ...world.ground]) {
      if (!e.alive || e.scanned) continue;
      const range = e.pos.distanceTo(p.pos);
      if (range > (e.mark ? (e.sector === world.sector ? 16000 : 5200) : e.isGround ? 5200 : 10000)) continue;
      const s = this.project(e.pos, camera), locked = e === p.target;
      const on = s.front && s.x > 20 && s.x < W - 20 && s.y > 20 && s.y < H - 20;
      if (on) {
        const color = e.kind === 'ace' || e.mark ? AMBER : FOE;
        const b = locked ? 17 : e.mark ? 12 : e.isGround ? 8 : 11;
        if (e.isGround) this.stroke((c) => { c.moveTo(s.x, s.y - b); c.lineTo(s.x + b, s.y); c.lineTo(s.x, s.y + b); c.lineTo(s.x - b, s.y); c.closePath(); }, color, locked ? 2 : 1.2);
        else this.stroke((c) => { const k = b * 0.45; for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.moveTo(s.x + i * b, s.y + j * (b - k)); c.lineTo(s.x + i * b, s.y + j * b); c.lineTo(s.x + i * (b - k), s.y + j * b); } }, color, locked ? 2.2 : 1.4);
        if (locked) {
          this.text(e.isGround ? e.spec.label : e.name, s.x + b + 8, s.y - 7, { size: 13, color, bold: true });
          this.text(km(range), s.x + b + 8, s.y + 9, { size: 13, color });
          const max = e.kind === 'ace' ? 230 : e.isGround ? e.spec.hp : 55, f = e.hp / max;
          if (f < 1) this.stroke((c) => { c.moveTo(s.x - b, s.y + b + 7); c.lineTo(s.x - b + 2 * b * f, s.y + b + 7); }, color, 2.5);
          if (p.lock > 0.02) { // seeker diamond closes on the target
            const d = b + 5 + (1 - p.lock) * 55, solid = p.lock >= 1;
            this.stroke((c) => { c.moveTo(s.x, s.y - d); c.lineTo(s.x + d, s.y); c.lineTo(s.x, s.y + d); c.lineTo(s.x - d, s.y); c.closePath(); }, solid ? AMBER : INK, solid ? 2.4 : 1.2);
            if (solid) this.text('LOCK', s.x, s.y - d - 11, { size: 13, color: AMBER, align: 'center', bold: true });
          }
        } else if (!e.isGround || e.mark) this.text(km(range), s.x, s.y + b + 10, { size: 11, color, align: 'center' });
        if (e.scan > 0) this.stroke((c) => { c.arc(s.x, s.y, b + 9, -Math.PI / 2, -Math.PI / 2 + Math.min(1, e.scan) * 2 * Math.PI); }, INK, 3.4);
        if (world.watch && e.sees) this.text('SEES YOU', s.x, s.y - b - 12, { size: 11, color: '#ff5a45', align: 'center', bold: true });
      } else if (locked || e === nearest || (!e.isGround && range < 2500)) this.edgeArrow(e.pos, camera, locked || e.mark ? AMBER : FOE, locked || e.mark ? km(range) : '');
    }
    for (const m of world.missiles) if (m.target === p) {
      const s = this.project(m.pos, camera);
      if (s.front && s.x > 0 && s.x < W && s.y > 0 && s.y < H) {
        this.stroke((c) => { c.moveTo(s.x, s.y - 12); c.lineTo(s.x + 10, s.y + 7); c.lineTo(s.x - 10, s.y + 7); c.closePath(); }, '#ff3b2f', 2.2);
        this.text(km(m.pos.distanceTo(p.pos)), s.x, s.y + 20, { size: 12, color: '#ff3b2f', align: 'center', bold: true });
      } else this.edgeArrow(m.pos, camera, '#ff3b2f', 'MSL');
    }
  }

  friend(ac, p, camera, quiet = false) {
    const { W, H } = this, s = this.project(ac.pos, camera), blue = ALLY, hull = `${Math.ceil((ac.hp / ac.maxHp) * 100)}%`;
    if (!(s.front && s.x > 20 && s.x < W - 20 && s.y > 20 && s.y < H - 20)) { if (!quiet) this.edgeArrow(ac.pos, camera, blue, km(ac.pos.distanceTo(p.pos))); return; }
    if (quiet && ac.pos.distanceTo(p.pos) < 260) { this.text(ac.name, s.x, s.y - 26, { size: 12, color: blue, align: 'center', bold: true }); return; } // close by, the jet speaks for itself
    this.stroke((c) => { c.moveTo(s.x + 15, s.y); c.arc(s.x, s.y, 15, 0, 7); }, blue, 1.6);
    this.text(ac.name, s.x + 22, s.y - 7, { size: 13, color: blue, bold: true });
    this.text(`${km(ac.pos.distanceTo(p.pos))}  ${hull}`, s.x + 22, s.y + 9, { size: 13, color: ac.hp < ac.maxHp * 0.4 ? '#ff5a45' : blue });
  }

  /** Ash: condition, what they are doing, and the button that changes it. */
  wingman(world, input) {
    const w = world.wing, x = 34, y = this.H - 34 - 176 - 44, quiet = world.watch && !world.watch.alarm;
    const doing = !w.alive ? 'Shot down' : w.pilot.limping ? 'Badly hit, needs cover' : quiet ? 'Weapons cold, on your wing' : ORDERS[w.pilot.order];
    this.text('ASH', x, y, { size: 15, bold: true, color: ALLY }); if (w.alive) this.text(`${Math.ceil(w.hp)}%`, x + 42, y, { size: 13, color: w.hp < 40 ? AMBER : ALLY });
    this.text(doing, x, y + 20, { size: 13, mono: false, color: !w.alive ? FOE : w.pilot.limping ? AMBER : INK });
    if (!quiet && w.alive && world.time < 40) this.text(`${input.pads.inUse ? input.pads.label('order') : 'G'}: change orders`, x, y - 20, { size: 12, mono: false, color: DIM });
  }

  /** How sure they are that somebody is here, who is looking, and whether the ground is hiding you. */
  exposure(watch, p) {
    const x = this.W / 2, y = 78, w = 230, f = watch.exposure, seen = watch.rate > 0, color = watch.alarm || f > 0.66 ? '#ff5a45' : f > 0.05 || seen ? AMBER : INK;
    this.stroke((c) => { c.moveTo(x - w / 2, y); c.lineTo(x + w / 2, y); }, 'rgba(169,255,196,0.28)', 6);
    if (f > 0.005) this.stroke((c) => { c.moveTo(x - w * f / 2, y); c.lineTo(x + w * f / 2, y); }, color, 6);
    const say = watch.alarm ? `ALARM: ${watch.cold > 0.5 ? `hidden for ${Math.floor(watch.cold)} of 12 s` : 'they can see you'}` : seen ? `SEEN BY ${watch.by}` : watch.low ? 'UNSEEN' : 'TOO HIGH FOR RADAR COVER';
    this.text(say, x, y + 18, { size: 13, align: 'center', bold: true, color: !seen && !watch.alarm && !watch.low ? AMBER : color });
    if (p.controls.burner && !watch.alarm) this.text('AFTERBURNER SHOWS', x, y - 14, { size: 11, align: 'center', color: AMBER });
  }

  /** While the manoeuvre key is held: what each run of taps does, and which are open to you now. */
  combos(p, input) {
    const { W, H } = this, box = 19;
    if (this.trick) { this.text(this.trick, W / 2, H * 0.72, { size: 22, align: 'center', bold: true, mono: false, color: '#fff' }); this.text('Steer to take over', W / 2, H * 0.72 + 23, { size: 12, align: 'center', color: DIM }); }
    if (!input.combo.open && !(input.combo.pad > 0 && input.combo.taps)) return;
    const list = Object.entries(MANEUVERS), rows = Math.ceil(list.length / 2), x0 = W / 2 - 290, y0 = H * 0.6, c = this.c;
    c.fillStyle = 'rgba(6,20,22,0.74)'; c.fillRect(x0 - 22, y0 - 26, 624, rows * 27 + 26);
    list.forEach(([id, m], i) => {
      const x = x0 + Math.floor(i / rows) * 300, y = y0 + (i % rows) * 27, why = Maneuver.refuse(id, p), on = m.keys.startsWith(input.combo.taps), color = why || !on ? 'rgba(170,215,185,0.62)' : INK;
      [...m.keys].forEach((k, j) => {
        const lit = on && j < input.combo.taps.length;
        this.stroke((g) => g.rect(x + j * (box + 3), y - box / 2, box, box), lit ? AMBER : color, lit ? 2 : 1.1);
        this.text(k, x + j * (box + 3) + box / 2, y + 1, { size: 12, align: 'center', bold: true, color: lit ? AMBER : color });
      });
      const side = /Left$/.test(id) ? ' left' : /Right$/.test(id) ? ' right' : '';
      this.text(why ? why.replace(/:.*/, '') : `${m.name}${side}`, x + 76, y + 1, { size: 13, mono: false, color });
    });
  }

  edgeArrow(pos, camera, color, label) {
    const { W, H } = this;
    v.copy(pos).applyMatrix4(camera.matrixWorldInverse);
    const a = Math.atan2(-v.y, v.x), R = Math.min(W, H) * 0.34;
    const x = W / 2 + Math.cos(a) * R, y = H / 2 + Math.sin(a) * R, s = 11;
    this.stroke((c) => { c.moveTo(x + Math.cos(a) * s, y + Math.sin(a) * s); c.lineTo(x + Math.cos(a + 2.5) * s, y + Math.sin(a + 2.5) * s); c.lineTo(x + Math.cos(a - 2.5) * s, y + Math.sin(a - 2.5) * s); c.closePath(); }, color, 2.2);
    if (label) this.text(label, x - Math.cos(a) * 26, y - Math.sin(a) * 20, { size: 12, color, align: 'center' });
  }

  sights(world, camera, input) {
    const p = world.player;
    const at = (d, range = 1200) => this.project(dir.copy(d).setLength(range).add(p.pos), camera);

    const vec = at(p.vel);
    if (vec.front) this.stroke((c) => { c.moveTo(vec.x + 6, vec.y); c.arc(vec.x, vec.y, 6, 0, 7); c.moveTo(vec.x - 6, vec.y); c.lineTo(vec.x - 15, vec.y); c.moveTo(vec.x + 6, vec.y); c.lineTo(vec.x + 15, vec.y); c.moveTo(vec.x, vec.y - 6); c.lineTo(vec.x, vec.y - 12); }, DIM, 1.4);

    const n = at(p.forward);
    if (n.front) {
      this.stroke((c) => { for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { c.moveTo(n.x + a * 7, n.y + b * 7); c.lineTo(n.x + a * 16, n.y + b * 16); } c.moveTo(n.x + 1, n.y); c.arc(n.x, n.y, 1, 0, 7); }, INK, 1.8);
      if (this.hitMark > 0) this.stroke((c) => { for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.moveTo(n.x + a * 11, n.y + b * 11); c.lineTo(n.x + a * 20, n.y + b * 20); } }, '#ffffff', 2.4);
      this.ladder(p, camera);
    }
    if (input.mouseFlight) {
      const a = at(dir.set(0, 0, -1).applyQuaternion(input.look).clone());
      if (a.front) this.stroke((c) => { c.moveTo(a.x + 21, a.y); c.arc(a.x, a.y, 21, 0, 7); }, 'rgba(255,255,255,0.75)', 1.3);
    }
    const t = p.target;
    if (t?.alive) {
      const tof = leadPoint(p, t, lead);
      if (tof !== null && tof < GUN.life * 0.92) {
        const s = this.project(lead, camera), tp = this.project(t.pos, camera);
        if (s.front) {
          const near = Math.hypot(s.x - n.x, s.y - n.y) < 15, color = near ? AMBER : FOE;
          this.stroke((c) => { c.moveTo(tp.x, tp.y); c.lineTo(s.x, s.y); }, 'rgba(255,122,92,0.5)', 1);
          this.stroke((c) => { c.moveTo(s.x + 9, s.y); c.arc(s.x, s.y, 9, 0, 7); c.moveTo(s.x + 1.5, s.y); c.arc(s.x, s.y, 1.5, 0, 7); }, color, near ? 2.8 : 1.8);
          if (near) this.text('FIRE', s.x, s.y + 22, { size: 12, color, align: 'center', bold: true });
        }
      }
    }
  }

  ladder(p, camera) {
    const flat = Math.hypot(p.forward.x, p.forward.z);
    if (flat < 0.1) return;
    const fx = p.forward.x / flat, fz = p.forward.z / flat, pitch = Math.asin(p.forward.y) * DEG;
    for (let deg = -80; deg <= 80; deg += 10) {
      if (Math.abs(deg - pitch) > 13) continue;
      const y = Math.sin(deg / DEG), h = Math.cos(deg / DEG);
      const pt = (side) => this.project(dir.set(fx * h - fz * side, y, fz * h + fx * side).multiplyScalar(1500).add(p.pos), camera);
      const w0 = deg === 0 ? 0.07 : 0.055, w1 = deg === 0 ? 0.24 : 0.115;
      for (const s of [-1, 1]) {
        const a = pt(s * w0), b = pt(s * w1);
        if (!a.front || !b.front) continue;
        this.c.setLineDash(deg < 0 ? [6, 5] : []);
        this.stroke((c) => { c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); }, DIM, 1.2);
        this.c.setLineDash([]);
        if (deg) this.text(String(Math.abs(deg)), b.x + s * 13, b.y, { size: 11, color: DIM, align: 'center' });
      }
    }
  }

  tapes(p) {
    const { W, H } = this, cy = H / 2, x0 = W / 2 - Math.min(330, W * 0.3), x1 = W / 2 + Math.min(330, W * 0.3);
    const box = (x, val, align, label) => {
      const w = 84;
      this.stroke((c) => { c.rect(align < 0 ? x - w : x, cy - 16, w, 32); }, INK, 1.5);
      this.text(val, align < 0 ? x - 8 : x + w - 8, cy + 1, { size: 19, align: 'right', bold: true });
      this.text(label, align < 0 ? x - w : x, cy - 28, { size: 11, color: DIM });
    };
    const agl = Math.max(0, p.pos.y - surfaceAt(p.pos.x, p.pos.z));
    box(x0, String(Math.round(p.speed * 3.6)), -1, 'km/h');
    box(x1, String(Math.round(p.pos.y)), 1, 'alt m');
    const L = x0 - 84;
    this.text(`M ${p.mach.toFixed(2)}`, L, cy + 34, { size: 13 });
    this.text(`G ${p.load.toFixed(1)}`, L, cy + 52, { size: 13, color: p.load > 7.5 ? AMBER : INK });
    this.text(`α ${(p.alpha * DEG).toFixed(0)}°`, L, cy + 70, { size: 13, color: p.stalled ? AMBER : INK });
    this.text(`AGL ${Math.round(agl)}`, x1, cy + 34, { size: 13, color: (this.quiet ? agl > 150 : agl < 150) ? AMBER : INK });
    // Energy height and its rate: is this turn paying for itself?
    const es = p.specificEnergy;
    const rate = this.lastEs === undefined ? 0 : (es - this.lastEs) / Math.max(1e-3, this.t - this.lastT);
    this.lastEs = es; this.lastT = this.t;
    if (Number.isFinite(rate) && Math.abs(rate) < 2000) this.ps = (this.ps ?? 0) + (rate - (this.ps ?? 0)) * 0.05;
    this.text(`E ${Math.round(es)}`, x1, cy + 52, { size: 13 });
    this.text(`${(this.ps ?? 0) >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(this.ps ?? 0))} m/s`, x1, cy + 70, { size: 13, color: (this.ps ?? 0) < -60 ? AMBER : INK });
    // Engine
    const f = Math.min(1, p.spool / 1.6), y0 = cy + 70, hh = 140;
    this.stroke((c) => { c.moveTo(L - 14, y0); c.lineTo(L - 14, y0 - hh); }, DIM, 1.2);
    this.stroke((c) => { c.moveTo(L - 14, y0); c.lineTo(L - 14, y0 - hh * f); }, p.spool > 1.05 ? AMBER : INK, 4);
    if (p.controls.burner) this.text('AB', L - 14, y0 - hh - 13, { size: 12, color: AMBER, align: 'center', bold: true });
    if (p.controls.brake) this.text('BRK', L - 14, y0 + 14, { size: 12, color: AMBER, align: 'center', bold: true });
  }

  heading(p) {
    const { W } = this, y = 34, hdg = (Math.atan2(p.forward.x, -p.forward.z) * DEG + 360) % 360, span = 60, w = 380, c = this.c;
    c.save(); c.beginPath(); c.rect(W / 2 - w / 2, 0, w, 62); c.clip();
    for (let d = Math.ceil((hdg - span / 2) / 5) * 5; d <= hdg + span / 2; d += 5) {
      const x = W / 2 + ((d - hdg) / span) * w, major = d % 15 === 0, n = (d + 360) % 360;
      this.stroke((g) => { g.moveTo(x, y + 14); g.lineTo(x, y + (major ? 6 : 10)); }, DIM, 1.3);
      if (major) this.text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? String(n).padStart(3, '0'), x, y - 6, { size: 13, align: 'center', color: n % 90 ? DIM : INK });
    }
    c.restore();
    this.stroke((g) => { g.moveTo(W / 2, y + 17); g.lineTo(W / 2 - 6, y + 26); g.lineTo(W / 2 + 6, y + 26); g.closePath(); }, INK, 1.5);
  }

  stores(p) {
    const { W, H } = this, x = W - 34, y = H - 40;
    const line = (label, val, i, warn) => {
      this.text(label, x - 128, y - i * 27, { size: 13, color: DIM });
      this.text(val, x, y - i * 27, { size: 19, align: 'right', bold: true, color: warn ? AMBER : INK });
    };
    line('FLARES', String(p.flareCount), 0, p.flareCount < 3);
    line('GUN', String(p.gunAmmo), 1, p.gunAmmo < 200);
    line('MISSILES', String(p.missiles), 2, p.missiles < 4);
    p.rails.forEach((r, i) => {
      const f = 1 - r / PLAYER.railReload, bx = x - 128 + i * 66, by = y - 82;
      this.stroke((c) => { c.moveTo(bx, by); c.lineTo(bx + 60, by); }, 'rgba(169,255,196,0.25)', 5);
      this.stroke((c) => { c.moveTo(bx, by); c.lineTo(bx + 60 * Math.max(0.02, p.missiles > i ? f : 0), by); }, f >= 1 ? INK : AMBER, 5);
    });
    const f = p.hp / PLAYER.hp, bx = x - 128, by = y - 106;
    this.text('HULL', bx, by, { size: 13, color: DIM });
    this.text(`${Math.ceil(p.hp)}%`, x, by, { size: 19, align: 'right', bold: true, color: f < 0.35 ? '#ff5a45' : f < 0.65 ? AMBER : INK });
  }

  radar(world) {
    const { H } = this, R = 88, cx = 34 + R, cy = H - 34 - R, c = this.c, p = world.player, range = 7000;
    const a = Math.atan2(p.forward.x, -p.forward.z), cs = Math.cos(a), sn = Math.sin(a);
    const map = (x, z) => { const dx = x - p.pos.x, dz = z - p.pos.z; return [cx + ((dx * cs + dz * sn) / range) * R, cy + ((-dx * sn + dz * cs) / range) * R]; };
    c.save();
    c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fillStyle = 'rgba(6,20,22,0.58)'; c.fill(); c.clip();
    if (world.mode === 'campaign') { // the valley: your cover from radar
      c.beginPath();
      const s0 = world.progress, edge = [];
      for (let i = -7; i <= 7; i++) { const s = s0 + i * 1000; edge.push([s, valleyCenter(s), valleyWidth(s) * 0.75]); }
      edge.forEach(([s, x, w], i) => c[i ? 'lineTo' : 'moveTo'](...map(x - w, -s)));
      edge.reverse().forEach(([s, x, w]) => c.lineTo(...map(x + w, -s)));
      c.closePath(); c.fillStyle = 'rgba(169,255,196,0.14)'; c.fill();
    }
    for (const g of world.ground) {
      if (!g.alive || g.pos.distanceTo(p.pos) > range * 1.8) continue;
      const [x, y] = map(g.pos.x, g.pos.z);
      const sweep = (reach, seen, from = 0, to = 7) => { c.beginPath(); if (to < 7) c.moveTo(x, y); c.arc(x, y, (reach / range) * R, from, to); c.closePath(); c.fillStyle = seen ? 'rgba(255,90,60,0.4)' : 'rgba(255,196,107,0.17)'; c.fill(); };
      if (world.watch && g.kind === 'radar') sweep(world.watch.radarRange(g), g.sees); // it grows as you show it more of the jet
      if (g.kind === 'lamp') sweep(GROUND.lamp.range, g.sees, g.aim - a - LAMP.half - Math.PI / 2, g.aim - a + LAMP.half - Math.PI / 2);
      if (g.spec.role === 'missile' && !this.quiet && world.radarUp(g.sector)) { c.beginPath(); c.arc(x, y, (g.spec.range / range) * R, 0, 7); c.strokeStyle = g.sees ? 'rgba(255,90,60,0.8)' : 'rgba(255,122,92,0.28)'; c.lineWidth = 1; c.stroke(); }
      const m = g.mark && !g.scanned && g.sector === world.sector ? 3.5 : 2; c.fillStyle = m > 2 ? AMBER : FOE; c.fillRect(x - m, y - m, m * 2, m * 2);
    }
    for (const e of world.enemies) if (e.alive) {
      let [x, y] = map(e.pos.x, e.pos.z);
      const d = Math.hypot(x - cx, y - cy); if (d > R - 5) { x = cx + ((x - cx) / d) * (R - 5); y = cy + ((y - cy) / d) * (R - 5); }
      const h = Math.atan2(e.forward.x, -e.forward.z) - a;
      if (this.quiet) { const half = Math.acos(PATROL.cone), reach = (world.watch.patrolRange() / range) * R; c.beginPath(); c.moveTo(x, y); c.arc(x, y, reach, h - half - Math.PI / 2, h + half - Math.PI / 2); c.closePath(); c.fillStyle = e.sees ? 'rgba(255,90,60,0.4)' : 'rgba(255,122,92,0.2)'; c.fill(); }
      c.save(); c.translate(x, y); c.rotate(h); c.beginPath(); c.moveTo(0, -7); c.lineTo(4.5, 5); c.lineTo(-4.5, 5); c.closePath();
      c.fillStyle = e === p.target ? AMBER : FOE; c.fill(); c.restore();
    }
    if (world.ward?.alive) { const [x, y] = map(world.ward.pos.x, world.ward.pos.z); c.fillStyle = '#8fd0ff'; c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); }
    if (world.wing?.alive) { const [x, y] = map(world.wing.pos.x, world.wing.pos.z); c.save(); c.translate(x, y); c.rotate(Math.atan2(world.wing.forward.x, -world.wing.forward.z) - a); c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 5); c.lineTo(-4, 5); c.closePath(); c.fillStyle = ALLY; c.fill(); c.restore(); }
    for (const m of world.missiles) { const [x, y] = map(m.pos.x, m.pos.z); c.fillStyle = m.side === 'us' ? INK : (this.t * 8) % 2 < 1 ? '#ff3b2f' : '#fff'; c.beginPath(); c.arc(x, y, 2.4, 0, 7); c.fill(); }
    c.restore();
    this.stroke((g) => { g.moveTo(cx + R, cy); g.arc(cx, cy, R, 0, 7); }, DIM, 1.4);
    this.stroke((g) => { g.moveTo(cx, cy - 6); g.lineTo(cx + 4, cy + 5); g.lineTo(cx - 4, cy + 5); g.closePath(); }, INK, 1.4);
  }

  objective(world) {
    const x = 34;
    if (world.mode === 'endless') {
      this.text(`Wave ${Math.max(1, world.wave)}`, x, 34, { size: 18, bold: true, mono: false });
      this.text(`${world.livingEnemies.length} hostile · ${world.kills} shot down · ${world.score}`, x, 57, { size: 13, color: DIM });
      return;
    }
    const s = world.sectors[world.sector], hostile = world.livingEnemies.length, next = world.sectors[world.sector + 1], met = world.goalMet();
    this.text(`${world.sector + 1}. ${s.name}`, x, 34, { size: 18, bold: true, mono: false });
    this.text(this.goalText(world, s, next, met), x, 58, { size: 14, color: s.goal && !met ? AMBER : INK });
    this.text(`${hostile ? `${hostile} hostile · ` : ''}${world.score}`, x, 79, { size: 13, color: DIM });
    const w = 190, y = 100, a = world.sectors[0].start, span = Math.max(1, world.exit - a), at = (q) => x + Math.min(1, Math.max(0, (q - a) / span)) * w;
    if (s.goal === 'hold' || s.goal === 'duel' && s.last) return; // these are fought in one place
    this.stroke((c) => { c.moveTo(x, y); c.lineTo(x + w, y); }, 'rgba(169,255,196,0.3)', 2);
    for (const q of world.sectors) this.stroke((c) => { c.moveTo(at(q.start), y - 3); c.lineTo(at(q.start), y + 3); }, DIM, 1);
    if (world.ward) this.stroke((c) => { const t = at(-world.ward.pos.z); c.moveTo(t, y - 6); c.lineTo(t, y + 6); }, '#8fd0ff', 2.4);
    this.stroke((c) => { const t = at(world.progress); c.moveTo(t, y - 6); c.lineTo(t, y + 6); }, AMBER, 2.4);
  }

  goalText(world, s, next, met) {
    const north = (to) => km(Math.max(0, to - world.progress));
    if (s.goal === 'escort') return `Protect Heron Two: ${km(Math.max(0, (next?.start ?? world.exit) + world.ward.pos.z))} to go`;
    if (!met) {
      if (s.goal === 'duel') return 'Shoot down Varg';
      if (s.goal === 'hold') return 'Clear the sky';
      const n = world.marksLeft(); if (s.goal === 'scan') return `${n} ${n === 1 ? 'archive' : 'archives'} to read, marked in amber`;
      return `${n} ${n === 1 ? 'target' : 'targets'} left, marked in amber`;
    }
    if (s.last || s.goal === 'hold') return 'Sky clear';
    return next ? `Checkpoint ${north(next.start)} north` : `Way out ${north(world.exit)} north`;
  }

  warnings(world, alerts) {
    const { W, H } = this, y = H * 0.27, blink = (this.t * 5) % 2 < 1.3;
    const say = (s, color = '#ff5a45') => blink && this.text(s, W / 2, y, { size: 22, color, align: 'center', bold: true });
    if (alerts.missile) {
      say('MISSILE');
      this.text(alerts.missileRange < 2400 ? `Turn hard and press ${alerts.pad ? this.pad.label('flare') : alerts.simple ? 'SPACE' : 'R'} for flares` : `${km(alerts.missileRange)} out`, W / 2, y + 24, { size: 13, color: '#ffb3a5', align: 'center' });
    } else if (alerts.pullUp) say('PULL UP');
    else if (world.outside > 0) {
      say('LEAVING MISSION AREA', AMBER);
      const back = this.returnHint(world);
      this.text(`${back} within ${Math.ceil(20 - world.outside)} s`, W / 2, y + 24, { size: 14, color: AMBER, align: 'center' });
    } else if (world.player.stalled) say('STALL', AMBER);
    else if (alerts.simple && !this.quiet && world.kills < 3 && world.player.lock >= 1) this.text(`Locked. ${alerts.pad ? this.pad.label('missile') : 'Right click'} to fire`, W / 2, y + 24, { size: 14, color: INK, align: 'center' });
    else if (alerts.tracking) { say('SAM TRACKING', AMBER); this.text('Drop below the ridgeline', W / 2, y + 24, { size: 13, color: AMBER, align: 'center' }); }
  }

  returnHint(world) {
    const p = world.player, s = world.progress;
    if (p.pos.y > 9500) return 'Descend';
    if (s < -4000) return 'Turn north';
    if (s > CORRIDOR_END) return 'Turn south';
    return p.pos.x > valleyCenter(s) ? 'Turn west' : 'Turn east';
  }

  killLog(dt) {
    this.log = this.log.filter((l) => (l.t -= dt) > 0);
    this.log.forEach((l, i) => {
      this.c.globalAlpha = Math.min(1, l.t * 1.5);
      this.text(l.text, this.W - 104, 34 + i * 24, { size: 14, align: 'right' });
      this.text(l.pts, this.W - 34, 34 + i * 24, { size: 14, align: 'right', color: AMBER, bold: true });
      this.c.globalAlpha = 1;
    });
  }

  banner(dt, down = 0) {
    const b = this.toast;
    if (!b) return;
    b.t -= dt;
    if (b.t <= 0) { this.toast = null; return; }
    const c = this.c; c.globalAlpha = Math.min(1, b.t, (5 - b.t) * 4);
    this.text(b.title, this.W / 2, 108 + down, { size: 34, align: 'center', bold: true, mono: false, color: '#fff' });
    this.text(b.sub, this.W / 2, 140 + down, { size: 14, align: 'center', mono: false, color: '#e6efe9' });
    c.globalAlpha = 1;
  }

  comms(dt) {
    const m = this.radio[0];
    if (!m) return;
    m.t += dt;
    const hold = 2.6 + m.text.length * 0.045;
    if (m.t > hold) { this.radio.shift(); return; }
    const c = this.c, y = this.H - 92, shown = m.text.slice(0, Math.ceil(m.t * 55));
    c.globalAlpha = Math.min(1, (hold - m.t) * 3);
    this.text(m.who, this.W / 2, y - 22, { size: 12, align: 'center', bold: true, color: ENEMY_VOICES.has(m.who) ? FOE : AMBER });
    const words = shown.split(' '), max = Math.min(640, this.W - 480); let line = '', row = 0;
    this.font(16, false, false);
    for (const wd of words) {
      this.font(16, false, false);
      if (line && c.measureText(`${line} ${wd}`).width > max) { this.text(line, this.W / 2, y + row * 22, { size: 16, align: 'center', mono: false, color: '#fff' }); line = wd; row++; } else line = line ? `${line} ${wd}` : wd;
    }
    this.text(line, this.W / 2, y + row * 22, { size: 16, align: 'center', mono: false, color: '#fff' });
    c.globalAlpha = 1;
  }
}

