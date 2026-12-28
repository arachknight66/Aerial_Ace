// All sound is synthesised at run time, so there are no audio files to load.

export class Sound {
  constructor(settings) { this.settings = settings; this.gunHeat = 0; this.foeHeat = 0; this.beepAt = 0; }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.ratio.value = 8;
    this.master.connect(limiter).connect(ctx.destination);
    this.world = ctx.createGain(); this.world.connect(this.master);

    const len = ctx.sampleRate * 3, buf = this.noise = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = b * 0.96 + w * 0.04; d[i] = w * 0.45 + b * 2.2; }

    const loop = (type, freq, q) => {
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(f).connect(g).connect(this.world); s.start(0, Math.random() * 2);
      return { s, f, g };
    };
    this.rumble = loop('lowpass', 180, 0.7);
    this.roar = loop('bandpass', 420, 0.6);
    this.wind = loop('highpass', 1400, 0.4); this.spray = loop('bandpass', 1900, 0.35);
    this.whine = ctx.createOscillator(); this.whine.type = 'triangle'; this.whineGain = ctx.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.world); this.whine.start();

    // The cannon fires faster than single shots can be heard, so it is one gated voice.
    const gun = (freq) => {
      const v = loop('bandpass', freq, 0.8), am = ctx.createOscillator(), depth = ctx.createGain(), gate = ctx.createGain();
      am.type = 'square'; am.frequency.value = 28; depth.gain.value = 0.5; gate.gain.value = 0.5;
      v.g.disconnect(); v.g.connect(gate).connect(this.world); am.connect(depth).connect(gate.gain); am.start();
      return v;
    };
    this.gun = gun(330); this.foeGun = gun(700);
    this.setVolume();
  }

  setVolume() { this.master?.gain.setTargetAtTime(this.settings.volume * 0.9, this.ctx.currentTime, 0.05); }
  quiet(on) { this.world?.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.12); }

  tone(freq, dur, gain = 0.08, type = 'square', delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.006); g.gain.setValueAtTime(gain, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }

  burst({ freq, end, dur, gain, delay = 0, type = 'lowpass' }) {
    if (!this.ctx || gain < 0.004) return;
    const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(end, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(this.world); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }

  event(type, e, world) {
    if (!this.ctx) return;
    const p = world.player, dist = (q) => q.distanceTo(p.pos);
    if (type === 'gun') {
      if (e.entity === p) this.gunHeat = 0.07;
      else { const d = dist(e.entity.pos); if (d < 1500) this.foeHeat = 0.09 * (1 - d / 1500); }
    } else if (type === 'explosion') {
      const d = dist(e.pos); // light first, sound later: 340 m/s, capped so it still reads
      this.burst({ freq: 1500 / (1 + d / 900), end: 45, dur: 1.3 + e.size * 0.7, gain: Math.min(1.1, (e.size * 0.9) / (1 + d / 450)), delay: Math.min(1.6, d / 340) });
    } else if (type === 'launch') {
      const d = dist(e.missile.pos);
      this.burst({ freq: 3200, end: 260, dur: 1.5, gain: 0.55 / (1 + d / 260), type: 'bandpass' });
    } else if (type === 'hit') {
      if (e.entity === p) this.burst({ freq: 900, end: 90, dur: 0.3, gain: 0.6 });
      else if (e.by === 'us') this.tone(1250, 0.035, 0.05, 'triangle');
    } else if (type === 'flares') { if (e.entity === p) for (let i = 0; i < 4; i++) this.burst({ freq: 2400, end: 400, dur: 0.18, gain: 0.25, delay: i * 0.07 }); }
    else if (type === 'skim') this.burst({ freq: 2600, end: 500, dur: 0.45, gain: 0.4, type: 'bandpass' });
    else if (type === 'trick') this.burst({ freq: 500, end: 1900, dur: 0.7, gain: 0.22, type: 'bandpass' });
    else if (type === 'dry' || type === 'nolock' || type === 'refused') this.tone(170, 0.09, 0.08);
    else if (type === 'kill' && e.points) { this.tone(660, 0.09, 0.06, 'triangle'); this.tone(990, 0.16, 0.06, 'triangle', 0.09); }
    else if (type === 'radio') { this.burst({ freq: 2600, end: 1800, dur: 0.1, gain: 0.1, type: 'bandpass' }); this.tone(1050, 0.05, 0.025, 'sine', 0.08); }
    else if (type === 'alarm') for (let i = 0; i < 3; i++) { this.tone(440, 0.28, 0.09, 'sawtooth', i * 0.62); this.tone(620, 0.28, 0.09, 'sawtooth', i * 0.62 + 0.31); }
    else if (type === 'scanned' || type === 'allClear') { this.tone(740, 0.08, 0.05, 'sine'); this.tone(1110, 0.2, 0.05, 'sine', 0.1); }
    else if (type === 'resupply' || type === 'won' || type === 'goal') [523, 659, 784].forEach((f, i) => this.tone(f, 0.16, 0.05, 'triangle', i * 0.1));
  }

  update(dt, world, alerts) {
    if (!this.ctx) return;
    const p = world.player, t = this.ctx.currentTime, set = (param, v, k = 0.08) => param.setTargetAtTime(v, t, k);
    const on = p.alive ? 1 : 0, spool = p.spool, wet = Math.max(0, spool - 1), v = p.speed / 340;
    set(this.rumble.g.gain, on * (0.16 + 0.2 * spool + wet * 0.5)); set(this.rumble.f.frequency, 110 + spool * 130);
    set(this.roar.g.gain, on * (0.05 + 0.08 * spool + wet * 0.35)); set(this.roar.f.frequency, 280 + spool * 380);
    set(this.wind.g.gain, on * Math.min(0.2, v * v * 0.05 + Math.max(0, Math.abs(p.load) - 2) * 0.016));
    set(this.spray.g.gain, on * Math.min(0.5, (p.wet ?? 0) * 0.45), 0.05);
    set(this.whine.frequency, 900 + spool * 1500); set(this.whineGain.gain, on * 0.007 * Math.min(1, spool));
    this.gunHeat -= dt; this.foeHeat -= dt * 0.2;
    set(this.gun.g.gain, this.gunHeat > 0 ? 1.1 : 0, 0.012); set(this.foeGun.g.gain, Math.max(0, this.foeHeat) * 5, 0.02);

    this.beepAt -= dt;
    if (this.beepAt <= 0 && p.alive) {
      if (alerts.missile) { const near = Math.min(1, alerts.missileRange / 2500); this.tone(1500, 0.05, 0.075); this.beepAt = 0.09 + near * 0.16; }
      else if (alerts.pullUp) { this.tone(620, 0.12, 0.09, 'sawtooth'); this.tone(820, 0.14, 0.09, 'sawtooth', 0.13); this.beepAt = 0.5; }
      else if (world.watch?.rate > 0 && !world.watch.alarm) { const x = world.watch.exposure; this.tone(420 + 900 * x, 0.05, 0.03 + 0.04 * x, 'triangle'); this.beepAt = 0.5 - 0.4 * x; } // somebody is looking at you
      else if (world.watch?.reading) { this.tone(1300, 0.03, 0.03, 'sine'); this.beepAt = 0.12; }
      else if (alerts.tracking) { this.tone(780, 0.07, 0.04); this.beepAt = 0.42; }
      else if (p.lock >= 1) { this.tone(1120, 0.1, 0.028, 'triangle'); this.beepAt = 0.1; }
      else if (p.lock > 0.05) { this.tone(900, 0.04, 0.03, 'triangle'); this.beepAt = 0.2; }
    }
  }
}
