import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Environment } from './environment.js';
import { shared } from './atmosphere.js';
import { Particles, Ribbon } from './effects.js';
import { FX_LAYER, JetVapour, vapourNoise, weatherMap, WorldPass } from './vapour.js';
import { buildCourier, buildGround } from './models.js';
import { buildJet, buildMissile, prepareJets } from './jets.js';
import { MotionBlurPass, LensPass } from './lens.js';
import { Swarm, SPARK, EMBER, SPRAY, DUST } from './swarm.js';
import { heightAt, surfaceAt } from '../sim/terrain.js';
import { dips } from '../sim/water.js';

const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;
const v = new THREE.Vector3(), w = new THREE.Vector3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
const from = new THREE.Vector3(), out = new THREE.Vector3(), trail = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, -1);
const MAX_TRACERS = 700;

/** Draws a World. Holds no game rules: it only mirrors entities and reacts to events. */
export class Stage {
  constructor(canvas, quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 1, 60000);
    this.camera.layers.enableAll();
    shared.uWeather.value = weatherMap();
    this.env = new Environment(this.scene, this.renderer, { quality });
    this.fx = new Particles(this.scene);
    prepareJets(quality);
    this.views = new Map(); this.missiles = new Map();
    this.camQuat = new THREE.Quaternion(); this.shake = 0; this.glare = 0.5; this.fov = 62;
    this.ambient = new THREE.Color();

    const t = new THREE.BoxGeometry(0.1, 0.1, 1);
    this.tracers = new THREE.InstancedMesh(t, new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), MAX_TRACERS);
    this.tracers.layers.set(FX_LAYER); this.tracers.frustumCulled = false; this.tracers.count = 0;
    this.tracers.setColorAt(0, new THREE.Color());
    this.scene.add(this.tracers);

    this.setQuality(quality);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  set motionBlur(on) { this.wantBlur = on; if (this.blur) this.blur.enabled = on; }
  get motionBlur() { return this.wantBlur; }

  setQuality(quality) {
    this.quality = quality; this.sharpness = 1; this.pace = { time: 0, frames: 0 };
    this.env.setQuality(quality);
    for (const view of this.views.values()) { view.vapour?.dispose(); view.vapour = null; }
    this.worldPass?.dispose(); this.blur?.dispose(); this.lens?.dispose(); this.composer?.dispose();
    this.composer = this.worldPass = null;
    this.camera.layers.enableAll();
    if (quality !== 'low') {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
      this.composer = new EffectComposer(this.renderer, rt);
      this.noise ??= vapourNoise();
      const high = quality === 'high';
      this.worldPass = new WorldPass(this.scene, this.camera, this.noise, { steps: high ? 52 : 32, height: high ? 432 : 270, samples: high ? 4 : 2, occlusion: true });
      this.composer.addPass(this.worldPass);
      this.blur = new MotionBlurPass(this.worldPass, high ? 12 : 7); this.blur.enabled = this.motionBlur !== false;
      this.composer.addPass(this.blur);
      this.swarm ??= new Swarm(this.scene, this.renderer, this.env.ocean.shore);
      this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.2, 0.5, 1.15);
      this.composer.addPass(this.bloom);
      this.lens = new LensPass(this.worldPass);
      this.composer.addPass(this.lens);
      this.composer.addPass(new OutputPass());
    }
    if (this.swarm) this.swarm.mesh.visible = quality !== 'low';
    this.resize();
  }

  resize() {
    const cap = { low: 1, medium: 1.25, high: 1.75 }[this.quality] ?? 1;
    const ratio = Math.min(devicePixelRatio, cap) * this.sharpness;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer?.setPixelRatio(ratio);
    this.composer?.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Trade resolution for speed when the graphics card cannot hold 45 frames a second. */
  keepPace(dt) {
    const p = this.pace; p.time += dt; p.frames++;
    if (p.time < 2.5) return;
    const slow = p.time / p.frames;
    if (this.adaptive !== false && this.sharpness <= 0.5 && slow > 1 / 32) this.struggling = (this.struggling ?? 0) + 1;
    if (this.adaptive !== false && slow > 1 / 45 && this.sharpness > 0.5) { this.sharpness = Math.max(0.5, this.sharpness * 0.85); this.resize(); }
    this.pace = { time: 0, frames: 0 };
  }

  attach(world) {
    this.pace = { time: 0, frames: 0 };
    for (const view of this.views.values()) this.removeView(view);
    for (const x of this.missiles.values()) this.scene.remove(x);
    this.views.clear(); this.missiles.clear();
    this.fx.p.forEach((p) => { p.life = 0; });
    this.env.setMap(world.hour);
    this.world = world; this.iris = 0; this.worldPass?.forget(); if (this.blur) this.blur.primed = false;
    this.camQuat.copy(world.player.quat);
    world.on((type, e) => this.onEvent(type, e));
  }

  removeView(view) {
    this.scene.remove(view.obj);
    view.ribbons?.forEach((r) => r.dispose());
    view.vapour?.dispose();
  }

  onEvent(type, e) {
    const fx = this.fx;
    if (type === 'explosion') {
      const d = e.pos.distanceTo(this.camera.position);
      fx.explosion(e.pos, e.size, e.ground, d < 110 && this.world.player.alive);
      this.shake = Math.max(this.shake, Math.min(1.6, (e.size * 160) / (d + 60)));
      if (d < 6000) this.debris(e);
      if (d < 6000 && e.pos.y < 40 && heightAt(e.pos.x, e.pos.z) < 0) this.splash(e.pos, Math.min(1.4, e.size));
    } else if (type === 'spark') {
      for (let i = 0; i < 5; i++) fx.add(e.pos, v.copy(e.entity.vel).add(w.set(rnd(40), rnd(40), rnd(40))), { life: 0.25 + Math.random() * 0.2, size: 3, color: [6, 4, 1.6], fire: 1 });
      fx.add(e.pos, v.copy(e.entity.vel).multiplyScalar(0.6), { life: 0.9, size: 4, grow: 9, color: [0.4, 0.4, 0.4], alpha: 0.5 });
    } else if (type === 'dust' && heightAt(e.pos.x, e.pos.z) < 0) this.splash(e.pos, 0.08);
    else if (type === 'dust') {
      fx.add(e.pos, v.set(rnd(4), 12, rnd(4)), { life: 0.9, size: 4, grow: 14, color: [0.42, 0.37, 0.3], alpha: 0.6, drag: 1.5 });
    } else if (type === 'burning') {
      if (Math.random() < e.dt * 60) {
        from.copy(e.entity.pos).addScaledVector(e.entity.vel, -Math.random() * e.dt); // spread along the path, not in clumps
        fx.add(from, v.copy(e.entity.vel).multiplyScalar(0.7), { life: 0.3, size: 1.8, grow: 5, color: [1.5, 0.55, 0.14], fire: 1 });
        fx.add(from, v.set(rnd(4), rnd(4), rnd(4)), { life: 4.5, size: 3.5, grow: 4.5, color: [0.05, 0.05, 0.05], alpha: 0.8, rise: 1.5 });
      }
    } else if (type === 'hit' && e.entity === this.world.player) {
      this.shake = Math.max(this.shake, Math.min(1.5, 0.25 + e.amount / 30));
    }
  }

  /** GPU particles for a blast: hot fragments, embers that ride the hot air, and whatever the ground gives up. */
  debris({ pos, size, ground }) {
    const s = this.swarm; if (!s || !this.composer) return;
    const n = Math.min(3, size + 0.4), still = w.set(0, ground ? 26 : 4, 0);
    s.emit(SPARK, pos, still, Math.round(210 * n), 75 + 25 * n, 2.6); s.emit(EMBER, pos, still, Math.round(170 * n), 26 + 10 * n, 4.5);
    if (ground) { const sea = heightAt(pos.x, pos.z) < 0; s.emit(sea ? SPRAY : DUST, pos, w.set(0, sea ? 38 : 22, 0), Math.round(320 * n), sea ? 24 : 30, sea ? 4 : 5); }
  }

  /** A jet's pressure field lifts water or dust when it passes very low, and a wing in the sea throws up a sheet of it. */
  wash(ac, dt) {
    if (!ac.alive || dt <= 0 || ac.pos.distanceTo(this.camera.position) > 2500) return;
    const low = ac.pos.y - surfaceAt(ac.pos.x, ac.pos.z); if (low > 34) return;
    const rich = this.swarm && this.composer, wet = heightAt(ac.pos.x, ac.pos.z) < 0, k = 1 - low / 34, moved = trail.copy(ac.vel).multiplyScalar(dt);
    if (rich) {
      v.copy(ac.pos).addScaledVector(ac.forward, -14); v.y -= low - 0.6;
      this.swarm.emit(wet ? SPRAY : DUST, v, w.copy(ac.vel).multiplyScalar(0.1).setY(wet ? 13 : 7), Math.round(k * 900 * dt + 2), 9, 2.4, moved);
      if (wet) this.env.wake.mark(from.subVectors(v, moved), v, 4 + low * 0.25, 0.25 * k * k, 0.6 * k * k);
    }
    if (low > 16) return;
    const [tx, ty, tz] = this.jetView(ac).obj.userData.wingtip;
    for (const { side, pos, depth } of dips(ac, [tx, ty, tz])) {
      if (depth === null || depth < -1.6) continue; // the pressure under a wing lifts spray just before it touches
      const bite = Math.min(1, (depth + 1.6) / 2.6), jet = 11 + 21 * bite;
      v.set(pos.x, 0.3, pos.z).addScaledVector(ac.right, -side * Math.max(0, depth) * 0.4);
      out.copy(ac.right).multiplyScalar(side).setY(0);
      if (rich) {
        w.copy(ac.vel).multiplyScalar(0.76).addScaledVector(out, 7 + 9 * bite).setY(jet);
        this.swarm.emit(SPRAY, v, w, Math.round((900 + 4200 * bite) * dt), 5 + 6 * bite, 1.7, moved);
        w.copy(ac.vel).multiplyScalar(0.45).addScaledVector(out, 3).setY(jet * 0.7);
        this.swarm.emit(SPRAY, v, w, Math.round((500 + 1800 * bite) * dt), 9, 2.3, moved);
        this.env.wake.mark(from.subVectors(v, moved), v, 1.6 + 1.6 * bite, 0.5 * bite, 0.35 + 0.65 * bite);
      } else for (let i = 0; i < 5; i++) this.fx.add(from.copy(v).addScaledVector(moved, -Math.random()), w.copy(ac.vel).multiplyScalar(0.5).addScaledVector(out, 5 + rnd(4)).setY(jet * (0.5 + Math.random() * 0.6)), { life: 0.9, size: 1.2, grow: 7, color: [0.36, 0.46, 0.58], alpha: 0.4 * bite + 0.1, drag: 1, rise: -9 });
    }
  }

  /** Something hit the sea: a column of water and a ring that spreads. */
  splash(pos, size) {
    v.set(pos.x, 0.4, pos.z);
    if (this.swarm && this.composer) {
      this.swarm.emit(SPRAY, v, w.set(0, 13 + 16 * size, 0), Math.round(16 + 240 * size), 4 + 9 * size, 1.4 + 1.6 * size);
      this.env.wake.mark(v, v, 1.3 + 9 * size, 0.6 + 0.9 * size, 0.7 + 0.3 * size);
    }
    this.fx.add(v, w.set(rnd(2), 14 + 10 * size, rnd(2)), { life: 0.8 + size, size: 2 + 8 * size, grow: 7 + 12 * size, color: [0.85, 0.9, 0.95], alpha: 0.5, drag: 1.4, rise: -10 });
  }

  jetView(ac) {
    let view = this.views.get(ac.id);
    if (view && ac.moved) { this.removeView(view); this.views.delete(ac.id); view = null; }
    ac.moved = false;
    if (!view) {
      const obj = ac.kind === 'courier' ? buildCourier() : buildJet(ac.kind);
      const flame = obj.userData.flame;
      view = { obj, flame, ribbons: [new Ribbon(this.scene), new Ribbon(this.scene)], puff: 0 };
      this.scene.add(obj);
      this.views.set(ac.id, view);
    }
    return view;
  }

  syncAircraft(ac, dt) {
    const view = this.jetView(ac), { obj, flame, ribbons } = view;
    obj.position.copy(ac.pos); obj.quaternion.copy(ac.quat);
    flame.uniforms.power.value = Math.max(0, (ac.spool - 0.55) / 1.05);
    flame.uniforms.time.value += dt;
    obj.userData.animate?.(ac, dt);
    if (this.worldPass) {
      view.vapour ??= new JetVapour(this.worldPass);
      view.vapour.update(ac, dt);
      if (!obj.visible) view.vapour.mesh.visible = false; // nose camera sits inside the cloud
    }
    const [tx, ty, tz] = obj.userData.wingtip;
    const strength = Math.min(0.55, Math.max(0, (Math.abs(ac.load) - 4.2) / 7));
    obj.updateMatrixWorld();
    ribbons.forEach((r, i) => {
      v.set(i ? -tx : tx, ty, tz).applyQuaternion(ac.quat).add(ac.pos);
      r.mesh.visible = obj.visible || ac !== this.world.player;
      r.update(dt, v, strength, this.camera);
    });
    this.wash(ac, dt);
    const max = ac.maxHp ?? (ac.kind === 'ace' ? 230 : ac.kind === 'player' ? 100 : 55);
    if (ac.alive && ac.hp < max * 0.5) {
      view.puff += dt * 45;
      while (view.puff > 1) { view.puff--; this.fx.add(ac.pos, w.copy(ac.vel).multiplyScalar(0.15), { life: 2.4, size: 1.6, grow: 3.2, color: [0.09, 0.09, 0.1], alpha: 0.5 }); }
    }
  }

  sync(dt) {
    const world = this.world, live = new Set();
    for (const ac of [world.player, ...(world.ward ? [world.ward] : []), ...(world.wing ? [world.wing] : []), ...world.enemies]) {
      if (ac.side === 'us' && !ac.alive && !(ac.kind === 'wingman' && !ac.gone)) continue; // a falling wingman is drawn until it hits
      live.add(ac.id);
      this.syncAircraft(ac, dt);
    }
    for (const g of world.ground) {
      const near = Math.abs(g.pos.z - this.camera.position.z) < 14000;
      if (!near) continue;
      live.add(g.id);
      let view = this.views.get(g.id);
      if (!view) {
        const obj = buildGround(g.kind);
        obj.position.copy(g.pos); obj.position.y -= g.spec.lift ?? 5; // models stand on the ground
        if (g.kind === 'ship' || g.kind === 'cruiser') obj.rotation.y = g.yaw;
        if (g.kind === 'parked') obj.rotation.y = 0.5;
        this.scene.add(obj);
        view = { obj, puff: 0 };
        this.views.set(g.id, view);
      }
      if (view.obj.userData.spinner && g.alive) view.obj.userData.spinner.rotation.y += dt * 1.6;
      const head = view.obj.userData.head; if (head) { head.rotation.y = -g.aim; head.visible = g.alive; }
      if (!g.alive) {
        if (!view.dead) { view.dead = true; view.fall = 0; if (!this.falls(g)) view.obj.scale.y = 0.45; view.obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color?.setScalar(0.12); } }); }
        if (this.falls(g) && view.fall < 1) { // a mast topples, a ship rolls over and goes down
          view.fall = Math.min(1, view.fall + dt / (g.kind === 'relay' ? 3.2 : 26)); const f = view.fall;
          if (g.kind === 'relay') view.obj.rotation.z = 1.5 * f * f * f; else { view.obj.rotation.z = 0.5 * f; view.obj.rotation.x = 0.12 * f; view.obj.position.y = -g.spec.lift * 1.9 * f * f; }
        }
        view.puff += dt * 9;
        while (view.puff > 1) {
          view.puff--;
          this.fx.add(v.copy(g.pos).add(w.set(rnd(5), 2, rnd(5))), w.set(3, 16, 2), { life: 7, size: 6, grow: 5.5, color: [0.05, 0.05, 0.055], alpha: 0.75, drag: 0.15 });
          this.fx.add(v, w.set(rnd(3), 14, rnd(3)), { life: 0.7, size: 5.5, color: [3.5, 1.2, 0.3], fire: 1 });
        }
      }
    }
    for (const [id, view] of this.views) if (!live.has(id)) { this.removeView(view); this.views.delete(id); }

    const seen = new Set();
    for (const m of world.missiles) {
      seen.add(m.id);
      let mesh = this.missiles.get(m.id);
      if (!mesh) {
        mesh = buildMissile();
        mesh.userData.last = m.pos.clone();
        this.missiles.set(m.id, mesh); this.scene.add(mesh);
      }
      mesh.position.copy(m.pos); mesh.quaternion.setFromUnitVectors(Z, m.dir);
      const last = mesh.userData.last, gap = last.distanceTo(m.pos), n = Math.min(40, Math.floor(gap / 6));
      for (let i = 1; i <= n; i++) {
        w.lerpVectors(last, m.pos, i / n);
        const lit = m.age < m.spec.burn;
        this.fx.add(w, v.set(rnd(1.5), rnd(1.5), rnd(1.5)), { life: lit ? 2.6 : 0.8, size: 0.9, grow: 2.2, color: [0.85, 0.85, 0.87], alpha: lit ? 0.55 : 0.18, drag: 0.3 });
      }
      if (n) last.copy(m.pos);
      if (m.age < m.spec.burn) this.fx.add(v.copy(m.pos).addScaledVector(m.dir, -1.8), w.copy(m.vel), { life: 0.06, size: 2.6, color: [7, 4, 1.6], fire: 1 });
    }
    for (const [id, mesh] of this.missiles) if (!seen.has(id)) { this.scene.remove(mesh); this.missiles.delete(id); }

    for (const f of world.flares) {
      this.fx.add(f.pos, w.copy(f.vel), { life: 0.05, size: 2.2 + Math.random() * 1.6, color: [8, 4.2, 1.6], fire: 1 });
      if (Math.random() < dt * 40) this.fx.add(f.pos, w.set(0, 0, 0), { life: 1.8, size: 1.6, grow: 3.5, color: [0.8, 0.8, 0.8], alpha: 0.4 });
    }

    let k = 0;
    const tint = new THREE.Color();
    for (const s of world.bullets) {
      if (k >= MAX_TRACERS) break;
      const d = s.pos.distanceTo(this.camera.position), fat = 1 + d / 130; // never thinner than about a pixel
      m4.compose(s.pos, q.setFromUnitVectors(Z, v.copy(s.vel).normalize()), w.set(fat, fat, 16 + d * 0.01));
      this.tracers.setMatrixAt(k, m4);
      this.tracers.setColorAt(k++, s.side === 'us' ? tint.setRGB(5, 3.2, 1.1) : tint.setRGB(5.5, 1.1, 0.5));
    }
    this.tracers.count = k;
    this.tracers.instanceMatrix.needsUpdate = true; this.tracers.instanceColor.needsUpdate = true;
  }

  falls(g) { return g.kind === 'relay' || g.kind === 'ship' || g.kind === 'cruiser'; }

  /** Aircraft near the camera and where each was last frame, for motion blur. */
  movers() {
    const list = [];
    for (const [id, view] of this.views) {
      if (!view.ribbons) continue;
      const matrix = view.obj.matrixWorld.clone(), d = view.obj.position.distanceTo(this.camera.position);
      if (view.lastMatrix && d < 1500 && view.obj.visible) list.push({ id, matrix, last: view.lastMatrix, radius: 12, d });
      view.lastMatrix = matrix;
    }
    return list.sort((a, b) => a.d - b.d).slice(0, 6);
  }

  /** mode: chase | nose | target | back */
  updateCamera(dt, look, mode) {
    const p = this.world.player, cam = this.camera;
    const nose = mode === 'nose';
    const view = this.views.get(p.id);
    if (!p.alive) { // orbit the wreck
      this.deathT = (this.deathT ?? 0) + dt;
      const a = this.deathT * 0.25;
      v.set(Math.sin(a) * 160, 70, Math.cos(a) * 160).add(p.pos);
      v.y = Math.max(v.y, surfaceAt(v.x, v.z) + 25);
      cam.position.lerp(v, 1 - Math.exp(-dt * 2)); cam.lookAt(p.pos);
      return;
    }
    this.deathT = 0;
    if (mode === 'menu') { // a slow three-quarter view, with the jet right of the text
      cam.fov = 42; cam.setViewOffset(innerWidth, innerHeight, -innerWidth * (innerWidth > 800 ? 0.17 : 0), 0, innerWidth, innerHeight);
      cam.position.copy(v.set(0, 1.6, 27).applyQuaternion(look).add(p.pos)); cam.quaternion.copy(look);
      cam.updateProjectionMatrix();
      return;
    }
    if (cam.view?.enabled) cam.clearViewOffset();
    this.camQuat.slerp(look, 1 - Math.exp(-dt * (nose ? 30 : 11)));
    q.copy(this.camQuat);
    if (mode === 'target' && p.target) {
      m4.lookAt(p.pos, p.target.pos, w.set(0, 1, 0)); q.setFromRotationMatrix(m4);
      this.camQuat.copy(q);
    }
    if (this.glance?.x || this.glance?.y || this.turned) { // the right stick looks round; let go and the view swings back
      const g = (this.turned ??= { x: 0, y: 0 }), k = 1 - Math.exp(-dt * 7); g.x += ((this.glance?.x ?? 0) * 2.6 - g.x) * k; g.y += ((this.glance?.y ?? 0) * 0.9 - g.y) * k;
      q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-g.y, -g.x, 0, 'YXZ')));
      if (Math.abs(g.x) + Math.abs(g.y) < 0.002) this.turned = null;
    }
    if (mode === 'back') q.multiply(new THREE.Quaternion().setFromAxisAngle(w.set(0, 1, 0), Math.PI));
    if (view) view.obj.visible = !nose;
    if (nose) v.set(0, 1.1, -7.2).applyQuaternion(p.quat).add(p.pos);
    else {
      const pull = 22.4 + Math.min(4.8, Math.max(0, (p.spool - 0.9) * 5.6));
      v.set(0, 5.9, pull).applyQuaternion(q).add(p.pos);
      v.y = Math.max(v.y, surfaceAt(v.x, v.z) + 4);
    }
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const buffet = Math.min(0.5, Math.max(0, Math.abs(p.load) - 6) * 0.06 + (p.firing ? 0.16 : 0) + (p.stalled ? 0.35 : 0));
    const k = (this.shake + buffet) * (nose ? 0.15 : 0.45);
    cam.position.copy(v).add(w.set(rnd(k), rnd(k), rnd(k)));
    cam.quaternion.copy(q);
    const fov = 60 + Math.min(12, Math.max(0, (p.speed - 220) * 0.045)) + (p.spool > 1.2 ? 3 : 0);
    this.fov += (fov - this.fov) * (1 - Math.exp(-dt * 3));
    cam.fov = this.fov; cam.updateProjectionMatrix();
  }

  /** The iris: closes a little when the sun is in view, and takes about half a second to do it. */
  adapt(dt) {
    v.copy(shared.uSunDir.value).applyQuaternion(q.copy(this.camera.quaternion).invert());
    const seen = THREE.MathUtils.smoothstep(-v.z, 0.45, 0.98), stop = 1 - 0.24 * seen;
    this.iris = this.iris ? this.iris + (stop - this.iris) * (1 - Math.exp(-dt * 2.4)) : stop;
    return (this.renderer.toneMappingExposure = this.env.exposure * this.iris);
  }

  render(dt, look, mode, budget) {
    this.keepPace(dt);
    this.sync(dt);
    this.updateCamera(dt, look, mode);
    this.camera.updateMatrixWorld();
    this.ambient.copy(shared.uSunLight.value).multiplyScalar(0.45).add(shared.uFill.value);
    this.fx.update(dt, this.ambient);
    this.env.update(dt, this.camera, this.world.player.pos, this.world.mode === 'endless' ? 26000 : this.world.progress, budget);
    const k = this.adapt(dt);
    if (this.composer) {
      this.swarm.update(dt);
      this.bloom.threshold = 1.5 / k; this.bloom.strength = 0.1 + 0.2 * this.glare; this.lens.gain.value = this.glare; this.lens.threshold.value = k; // what counts as dazzling depends on the adapted eye
      this.blur.prepare(this.camera, this.movers(), dt);
      this.composer.render(dt);
    } else this.renderer.render(this.scene, this.camera);
  }
}
