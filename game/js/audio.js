// audio.js — fully procedural WebAudio soundscape (wind, birds, rain, thunder, shutter, drone motors, campfire…)
import { clamp, lerp } from './utils.js';

export class SoundEngine {
  constructor() { this.ready = false; this.ctx = null; }

  init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.8;
    this.comp = ctx.createDynamicsCompressor();
    this.master.connect(this.comp); this.comp.connect(ctx.destination);
    this.ambBus = ctx.createGain(); this.ambBus.connect(this.master);   // ambient loops
    this.sfxBus = ctx.createGain(); this.sfxBus.connect(this.master);   // one-shots

    // ---- noise buffer (2s pink-ish)
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.03; b1 = 0.985 * b1 + w * 0.05; b2 = 0.95 * b2 + w * 0.09;
      d[i] = (b0 + b1 + b2) * 0.9;
    }
    this.noiseBuf = buf;

    // ---- wind loop
    this.windSrc = ctx.createBufferSource(); this.windSrc.buffer = buf; this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400; this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    this.windSrc.connect(this.windFilter).connect(this.windGain).connect(this.ambBus);
    this.windSrc.start();
    // wind gust LFO
    this.gustLfo = ctx.createOscillator(); this.gustLfo.frequency.value = 0.13;
    this.gustDepth = ctx.createGain(); this.gustDepth.gain.value = 0;
    this.gustLfo.connect(this.gustDepth).connect(this.windGain.gain);
    this.gustLfo.start();

    // ---- rain loop
    this.rainSrc = ctx.createBufferSource(); this.rainSrc.buffer = buf; this.rainSrc.loop = true;
    this.rainFilter = ctx.createBiquadFilter(); this.rainFilter.type = 'highpass'; this.rainFilter.frequency.value = 1400;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
    this.rainSrc.connect(this.rainFilter).connect(this.rainGain).connect(this.ambBus);
    this.rainSrc.start();

    // ---- crickets (night) — pulsing high band
    this.cricketSrc = ctx.createBufferSource(); this.cricketSrc.buffer = buf; this.cricketSrc.loop = true;
    this.cricketFilter = ctx.createBiquadFilter(); this.cricketFilter.type = 'bandpass'; this.cricketFilter.frequency.value = 4400; this.cricketFilter.Q.value = 12;
    this.cricketGain = ctx.createGain(); this.cricketGain.gain.value = 0;
    this.cricketOsc = ctx.createOscillator(); this.cricketOsc.type = 'square'; this.cricketOsc.frequency.value = 24;
    this.cricketMod = ctx.createGain(); this.cricketMod.gain.value = 0;
    this.cricketOsc.connect(this.cricketMod).connect(this.cricketGain.gain);
    this.cricketSrc.connect(this.cricketFilter).connect(this.cricketGain).connect(this.ambBus);
    this.cricketSrc.start(); this.cricketOsc.start();

    // ---- campfire (distance controlled)
    this.fireSrc = ctx.createBufferSource(); this.fireSrc.buffer = buf; this.fireSrc.loop = true; this.fireSrc.playbackRate.value = 0.5;
    this.fireFilter = ctx.createBiquadFilter(); this.fireFilter.type = 'lowpass'; this.fireFilter.frequency.value = 900;
    this.fireGain = ctx.createGain(); this.fireGain.gain.value = 0;
    this.fireSrc.connect(this.fireFilter).connect(this.fireGain).connect(this.ambBus);
    this.fireSrc.start();

    // ---- drone motor synth
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0; this.droneGain.connect(this.sfxBus);
    this.droneOsc1 = ctx.createOscillator(); this.droneOsc1.type = 'sawtooth'; this.droneOsc1.frequency.value = 90;
    this.droneOsc2 = ctx.createOscillator(); this.droneOsc2.type = 'square'; this.droneOsc2.frequency.value = 181;
    this.droneNoise = ctx.createBufferSource(); this.droneNoise.buffer = buf; this.droneNoise.loop = true;
    this.droneNoiseFilter = ctx.createBiquadFilter(); this.droneNoiseFilter.type = 'bandpass'; this.droneNoiseFilter.frequency.value = 3000; this.droneNoiseFilter.Q.value = 1;
    this.droneNoiseGain = ctx.createGain(); this.droneNoiseGain.gain.value = 0.15;
    this.droneLP = ctx.createBiquadFilter(); this.droneLP.type = 'lowpass'; this.droneLP.frequency.value = 2200;
    this.droneOsc1.connect(this.droneLP); this.droneOsc2.connect(this.droneLP); this.droneNoise.connect(this.droneNoiseFilter).connect(this.droneNoiseGain).connect(this.droneLP);
    this.droneLP.connect(this.droneGain);
    this.droneOsc1.start(); this.droneOsc2.start(); this.droneNoise.start();

    this.ready = true;
    this._birdTimer = 2; this._quackTimer = 5;
  }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setVolumes(master, ambient, sfx) {
    if (!this.ready) return;
    this.master.gain.value = master;
    this.ambBus.gain.value = ambient;
    this.sfxBus.gain.value = sfx;
  }

  update(dt, s) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const wind = clamp(s.windSpeed / 14, 0, 1);
    this.windGain.gain.setTargetAtTime(0.02 + wind * 0.3, t, 0.5);
    this.windFilter.frequency.setTargetAtTime(300 + wind * 500, t, 0.5);
    this.gustDepth.gain.setTargetAtTime(wind * 0.12, t, 0.5);
    this.rainGain.gain.setTargetAtTime(s.rain * 0.28, t, 0.8);
    this.cricketGain.gain.setTargetAtTime(s.night * (s.season === 'Winter' ? 0 : 0.06) * (1 - s.rain), t, 1.0);
    this.fireGain.gain.setTargetAtTime(s.fireLit ? clamp(1.4 / (s.fireDist * s.fireDist + 4), 0, 0.4) : 0, t, 0.3);
    // birds by day
    if (s.day > 0.3 && s.rain < 0.4 && s.season !== 'Winter') {
      this._birdTimer -= dt * s.day;
      if (this._birdTimer <= 0) { this._birdTimer = 1.5 + Math.random() * 6; this.birdChirp(); }
    }
    if (s.quackRequest) { this.quack(); }
  }

  droneSet(rpm, dist) { // rpm 0..1, dist meters to listener
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const g = rpm > 0.01 ? clamp(2.2 / (dist * dist + 2), 0, 0.5) : 0;
    this.droneGain.gain.setTargetAtTime(g, t, 0.08);
    this.droneOsc1.frequency.setTargetAtTime(70 + rpm * 160, t, 0.05);
    this.droneOsc2.frequency.setTargetAtTime(141 + rpm * 330, t, 0.05);
    this.droneNoiseGain.gain.setTargetAtTime(0.05 + rpm * 0.2, t, 0.05);
  }

  _env(dur, vol, type = 'sine', freq = 440, freqEnd) {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  _noiseBurst(dur, vol, filterFreq, type = 'bandpass') {
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + dur + 0.05);
  }
  shutter() { if (!this.ready) return; this._noiseBurst(0.03, 0.5, 5000, 'highpass'); setTimeout(() => this.ready && this._noiseBurst(0.05, 0.35, 2600, 'bandpass'), 60); }
  uiClick() { if (!this.ready) return; this._env(0.06, 0.12, 'triangle', 900, 500); }
  footstep(run) { if (!this.ready) return; this._noiseBurst(0.09, run ? 0.22 : 0.12, 300 + Math.random() * 200, 'lowpass'); }
  birdChirp() {
    if (!this.ready) return;
    const base = 1900 + Math.random() * 1600, n = 2 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) setTimeout(() => this.ready && this._env(0.07 + Math.random() * 0.08, 0.05 + Math.random() * 0.05, 'sine', base * (0.85 + Math.random() * 0.3), base * 1.4), i * (90 + Math.random() * 110));
  }
  quack() { if (!this.ready) return; this._env(0.12, 0.14, 'sawtooth', 420, 240); }
  splash() { if (!this.ready) return; this._noiseBurst(0.35, 0.3, 900); }
  thunder() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true; src.playbackRate.value = 0.32;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(160, t); f.frequency.exponentialRampToValueAtTime(40, t + 3.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.5);
    src.connect(f).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + 5);
  }
  beep(f = 1200) { if (!this.ready) return; this._env(0.09, 0.1, 'square', f); }
  woodPlace() { if (!this.ready) return; this._noiseBurst(0.12, 0.3, 500, 'lowpass'); this._env(0.1, 0.15, 'triangle', 180, 90); }
}
