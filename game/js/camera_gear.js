// camera_gear.js — photography & cinematography simulation
import * as THREE from 'three';
import { clamp, lerp, fmtShutter } from './utils.js';

export const CAMERAS = [
  { id: 'aurora', name: 'Aurora X1', sensorW: 36, sensorH: 24, mp: 24, isoMax: 51200, grainScale: 1, desc: '24MP full-frame mirrorless. The reliable all-rounder.' },
  { id: 'nova', name: 'Nova R', sensorW: 44, sensorH: 33, mp: 61, isoMax: 25600, grainScale: 0.7, desc: '61MP medium format. Massive resolution & shallow depth of field.' },
  { id: 'astropad', name: 'AstroPad 30', sensorW: 23.5, sensorH: 15.6, mp: 20, isoMax: 102400, grainScale: 0.3, desc: 'Cooled astro camera. Clean high-ISO for the night sky.' },
  { id: 'cine', name: 'Cine VX-9', sensorW: 36, sensorH: 24, mp: 24, isoMax: 12800, grainScale: 0.6, desc: 'Cinema camera with gimbal & ND filters. 4K/60 video.' }
];
export const LENSES = [
  { id: 'l14', name: 'Solstice 14mm f/2.8', focal: [14, 14], fmax: 2.8, desc: 'Ultra-wide. Dramatic vistas & starfields.' },
  { id: 'l24', name: 'Solstice 24mm f/1.4', focal: [24, 24], fmax: 1.4, desc: 'Wide & fast. The astrophotography classic.' },
  { id: 'l35', name: 'Meridian 35mm f/1.8', focal: [35, 35], fmax: 1.8, desc: 'The natural "human eye" reportage lens.' },
  { id: 'l50', name: 'Meridian 50mm f/1.2', focal: [50, 50], fmax: 1.2, desc: 'Standard. Razor-thin focus planes.' },
  { id: 'l85', name: 'Voight 85mm f/1.4', focal: [85, 85], fmax: 1.4, desc: 'Portrait tele. Melting backgrounds.' },
  { id: 'l200', name: 'Altair 200mm f/2.8', focal: [200, 200], fmax: 2.8, desc: 'Long tele. Compresses mountains & wildlife.' },
  { id: 'l2470', name: 'Vario 24-70mm f/2.8', focal: [24, 70], fmax: 2.8, desc: 'Standard zoom workhorse.' },
  { id: 'l70200', name: 'Vario 70-200mm f/2.8', focal: [70, 200], fmax: 2.8, desc: 'Telephoto zoom for distant subjects.' },
  { id: 'l100', name: 'Macro 100mm f/2.8', focal: [100, 100], fmax: 2.8, desc: '1:1 macro for flowers and details.' }
];
export const APERTURES = [1.2, 1.4, 1.8, 2, 2.8, 4, 5.6, 8, 11, 16, 22];
export const SHUTTERS = [30, 15, 8, 4, 2, 1, 0.5, 0.25, 1 / 8, 1 / 15, 1 / 30, 1 / 60, 1 / 125, 1 / 250, 1 / 500, 1 / 1000, 1 / 2000, 1 / 4000, 1 / 8000];
export const ISOS = [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 102400];

const VIDEO_FPS = [24, 30, 60];

export class CameraSystem {
  constructor(game) {
    this.game = game;
    this.state = {
      photo: { camIdx: 0, lensIdx: 6, focal: 35, fIdx: 0, shIdx: 11, isoIdx: 2, focus: 8, auto: true },
      video: { lensIdx: 6, focal: 35, fIdx: 0, isoIdx: 3, focus: 8, fpsIdx: 0, nd: 0, gimbal: true, auto: true },
      flashlight: false, tripod: false, tent: true, campfireKit: true, batteries: 3
    };
    this.swayT = Math.random() * 100;
    this.recording = null; // {recorder, chunks, tag, startedAt, meta}
    this.shots = 0;
    this._histT = 0;
    this.hist = new Float32Array(32);
  }

  get cam() { return CAMERAS[this.state.photo.camIdx]; }
  get lens() { return LENSES[this.state.photo.lensIdx]; }
  get videoLens() { return LENSES[this.state.video.lensIdx]; }
  mode() { return this.game.mode; }
  active() { return this.mode() === 'photo' ? this.state.photo : (this.mode() === 'video' ? this.state.video : null); }
  activeLens() { return this.mode() === 'video' ? this.videoLens : this.lens; }

  // ---------------------------------------------------------------- helpers
  aperture() { const a = this.active(); const list = this.apertureList(); return list[clamp(a.fIdx, 0, list.length - 1)] || list[0]; }
  shutter() { const m = this.mode(); if (m === 'video') { const fps = VIDEO_FPS[this.state.video.fpsIdx]; return 1 / (fps * 2); } return SHUTTERS[this.state.photo.shIdx]; }
  iso() { const a = this.active(); return ISOS[a.isoIdx]; }
  evMeter() { // -3..+3 relative to mid exposure
    const w = this.game.world;
    const B = 5760 * w.luminance * (this.iso() / 100) * this.shutter() / (this.aperture() * this.aperture());
    return Math.log2(Math.max(B, 1e-9) / 0.18);
  }
  brightness() { // exposure multiplier for the render (real, what the photo gets)
    const w = this.game.world;
    const a = this.active();
    let t = this.shutter();
    if (this.mode() === 'video') t /= Math.pow(2, this.state.video.nd);
    return 5760 * w.luminance * (this.iso() / 100) * t / (this.aperture() * this.aperture());
  }
  previewBrightness() {
    let B = this.brightness();
    if (B < 0.015) B *= clamp(0.015 / B, 1, 80); // live-view boost
    return B;
  }
  cocK(width) { // px per unit (1/s)
    const f = this.active().focal / 1000;
    const sensorW = this.mode() === 'video' ? 36 : this.cam.sensorW;
    return (f * f / this.aperture() / (sensorW / 1000)) * width;
  }
  dofBounds() {
    const f = this.active().focal / 1000, N = this.aperture(), fd = this.active().focus;
    const c = 0.00003;
    const H = (f * f) / (N * c) + f;
    const near = H * fd / Math.max(H + fd - f, 0.001);
    const far = fd < H - f ? H * fd / Math.max(H - fd - f, 0.001) : Infinity;
    return { near, far, H };
  }
  grainAmount() {
    const a = this.active();
    const isoLog = Math.log2(this.iso() / 100);
    const scale = this.mode() === 'video' ? 0.6 : this.cam.grainScale;
    return clamp((isoLog - 3.5) / 10, 0, 1) * 0.14 * scale;
  }

  // ---------------------------------------------------------------- actions
  autoExpose() {
    const a = this.active(); if (!a) return;
    const w = this.game.world, L = w.luminance;
    if (L < 1e-9) return;
    const N = this.aperture();
    const targetB = 0.22;
    // prefer 1/(2*focal) shutter, then ISO, then solve shutter
    let t = clamp(1 / (2 * this.active().focal), 1 / 8000, 1 / 8);
    if (this.mode() === 'photo' && this.state.tripod) t = Math.min(t, 1 / 4);
    let iso = targetB * 100 * N * N / (5760 * L * t);
    iso = clamp(iso, 100, this.mode() === 'photo' ? this.cam.isoMax : 12800);
    let isoIdx = 0;
    for (let i = ISOS.length - 1; i >= 0; i--) if (ISOS[i] <= iso) { isoIdx = i; break; }
    // solve t from B: t = B*N²*100/(5760*L*ISO)
    t = targetB * N * N * 100 / (5760 * L * ISOS[isoIdx]);
    if (this.mode() !== 'photo' || !this.state.tripod) t = Math.max(t, 1 / 8000);
    else t = clamp(t, 1 / 8000, 30);
    if (this.mode() === 'photo') {
      let shIdx = 0, best = 1e9;
      for (let i = 0; i < SHUTTERS.length; i++) { const d = Math.abs(Math.log2(SHUTTERS[i] / t)); if (d < best) { best = d; shIdx = i; } }
      a.shIdx = shIdx; a.isoIdx = isoIdx;
    } else {
      // video: fixed 180° shutter; ride ISO, then ND filters for bright scenes
      a.isoIdx = isoIdx;
      const tv = this.shutter();
      let nd = 0;
      let B = 5760 * L * (ISOS[isoIdx] / 100) * tv / (N * N);
      while (B > 0.6 && nd < 5) { nd++; B /= 2; }
      while (B < 0.08 && nd > 0) { nd--; B *= 2; }
      this.state.video.nd = nd;
    }
  }
  autofocus() {
    const game = this.game;
    const dir = new THREE.Vector3();
    game.camera.getWorldDirection(dir);
    const origin = game.camera.position.clone();
    let focus = 999;
    // terrain march
    for (let d = 1; d < 300; d += 1.5) {
      const p = origin.clone().addScaledVector(dir, d);
      if (p.y <= game.world.groundHeight(p.x, p.z)) { focus = d; break; }
    }
    // animals
    for (const a of game.wildlife.animals) {
      const to = a.pos.clone().sub(origin);
      const d = to.length();
      if (d < focus && to.normalize().dot(dir) > 0.985) focus = d;
    }
    if (game.drone && game.drone.deployed) {
      const to = game.drone.group.position.clone().sub(origin);
      const d = to.length();
      if (d < focus && to.normalize().dot(dir) > 0.985) focus = d;
    }
    const a = this.active();
    if (a) { a.focus = clamp(focus === 999 ? 50 : focus, 0.45, 300); this.game.audio.beep(1600); }
  }

  async capturePhoto() {
    const game = this.game;
    if (game.uiOpen) return;
    const isPhoto = this.mode() === 'photo';
    const camModel = isPhoto ? this.cam : CAMERAS[3];
    const a = this.active(); if (!a) return;
    game.audio.shutter();
    const q = game.settings.captureQuality || 'high';
    const capLong = { ultra: 8192, high: 4096, medium: 2560, low: 1280 }[q];
    const aspect = camModel.sensorW / camModel.sensorH;
    let w = Math.round(Math.sqrt(camModel.mp * 1e6 * aspect));
    let h = Math.round(w / aspect);
    if (w > capLong) { h = Math.round(h * capLong / w); w = capLong; }
    const cam = game.camera.clone();
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const shake = !this.state.tripod && this.shutter() > 1 / (a.focal * 1.5);
    const params = {
      exposure: this.brightness(),
      grain: this.grainAmount() + (shake ? 0.06 : 0),
      vignette: 0.35,
      ca: 0.0015 * clamp(2.8 / this.aperture(), 0.3, 2),
      dof: { enabled: true, k: this.cocK(w), focus: a.focus, maxCoc: w * 0.03 },
      underwater: game.player.swimming && game.camera.position.y < -4.2 ? 1 : 0
    };
    const data = game.postfx.capture(game.scene, cam, params, w, h);
    const img = new ImageData(new Uint8ClampedArray(data.buffer), w, h);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').putImageData(img, 0, 0);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.93));
    const tc = document.createElement('canvas');
    tc.width = 512; tc.height = Math.round(512 / aspect);
    tc.getContext('2d').drawImage(canvas, 0, 0, tc.width, tc.height);
    const thumb = await new Promise(res => tc.toBlob(res, 'image/jpeg', 0.8));
    const species = game.wildlife.scanForPhoto(cam);
    const wstate = game.world;
    const meta = {
      taken: Date.now(), gameDay: game.time.day, gameHour: game.time.hour,
      camera: camModel.name, lens: this.activeLens().name, focal: a.focal,
      aperture: this.aperture(), shutter: this.shutter(), iso: this.iso(),
      focus: Math.round(a.focus * 10) / 10, tripod: this.state.tripod,
      season: wstate.season, weather: wstate.weatherName,
      species, mode: isPhoto ? 'photo' : 'cine-still',
      x: Math.round(game.player.position.x), z: Math.round(game.player.position.z),
      shake: !!shake
    };
    const id = await game.storage.putPhoto({ blob, thumb, meta });
    this.shots++;
    game.ui.flash();
    const sp = species.length ? ` • Wildlife: ${species.map(s => s.species.split(' ')[0]).join(', ')}` : '';
    game.ui.toast(`📸 Photo saved — ${meta.focal}mm f/${meta.aperture} ${fmtShutter(meta.shutter)} ISO${meta.iso}${sp}`, 3500);
    game.ui.refreshGalleryIfOpen();
  }

  // ---------------------------------------------------------------- video recording
  toggleRecord() {
    if (this.recording) this.stopRecording();
    else this.startRecording(this.mode() === 'drone' ? 'dvr' : 'cine');
  }
  startRecording(tag) {
    if (this.recording) return;
    const game = this.game;
    const fps = tag === 'dvr' ? 60 : VIDEO_FPS[this.state.video.fpsIdx];
    let stream;
    try { stream = game.renderer.domElement.captureStream(fps); }
    catch (e) { game.ui.toast('Recording not supported in this browser'); return; }
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    let rec;
    try { rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16e6 }); }
    catch (e) { game.ui.toast('MediaRecorder unavailable'); return; }
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      const game2 = this.game;
      if (blob.size < 2000) {
        game2.ui.toast('⚠ Recording produced no data — this browser may not support canvas capture', 4000);
        this.recording = null; this.recordingMeta = null;
        return;
      }
      const v = this.recordingMeta;
      const poster = await this._videoPoster(blob);
      const id = await game2.storage.putVideo({ blob, poster, meta: v });
      game2.ui.toast(`🎬 Clip saved — ${(v.duration).toFixed(1)}s ${tag === 'dvr' ? 'FPV DVR' : 'cinema'} footage`, 3500);
      game2.ui.refreshGalleryIfOpen();
      this.recording = null; this.recordingMeta = null;
    };
    const a = this.active();
    this.recordingMeta = {
      taken: Date.now(), gameDay: game.time.day, gameHour: game.time.hour, tag,
      duration: 0, season: game.world.season, weather: game.world.weatherName,
      focal: a ? a.focal : null, camera: tag === 'dvr' ? (game.drone ? game.drone.variant().name + ' DVR' : 'Drone DVR') : CAMERAS[3].name
    };
    rec.start(250);
    this.recording = { rec, tag, startedAt: performance.now() };
    game.audio.beep(880);
  }
  async _videoPoster(blob) {
    return new Promise(res => {
      const v = document.createElement('video');
      v.src = URL.createObjectURL(blob);
      v.muted = true;
      v.onloadeddata = () => {
        try {
          v.currentTime = Math.min(0.5, v.duration / 2);
        } catch (e) { }
        v.onseeked = () => {
          const c = document.createElement('canvas');
          c.width = 384; c.height = Math.round(384 * (v.videoHeight / Math.max(v.videoWidth, 1)) || 216);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          c.toBlob(b => { URL.revokeObjectURL(v.src); res(b || null); }, 'image/jpeg', 0.7);
        };
        setTimeout(() => { // fallback if seek stalls
          const c = document.createElement('canvas');
          c.width = 384; c.height = Math.round(384 * (v.videoHeight / Math.max(v.videoWidth, 1)) || 216);
          try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); } catch (e) { }
          c.toBlob(b => { URL.revokeObjectURL(v.src); res(b || null); }, 'image/jpeg', 0.7);
        }, 1200);
      };
      v.onerror = () => res(null);
    });
  }
  stopRecording() {
    if (!this.recording) return;
    this.recordingMeta.duration = (performance.now() - this.recording.startedAt) / 1000;
    try { this.recording.rec.stop(); } catch (e) { this.recording = null; }
    this.game.audio.beep(660);
  }
  recTime() { return this.recording ? (performance.now() - this.recording.startedAt) / 1000 : 0; }

  recharge() {
    this.state.batteries = 3;
    if (this.game.drone) this.game.drone.battery = 1;
    this.game.ui.toast('🔋 All batteries recharged at the home station', 2500);
  }
  toggleFlashlight() {
    this.state.flashlight = !this.state.flashlight;
    this.game.flashlight.intensity = this.state.flashlight ? 80 : 0;
    this.game.audio.uiClick();
  }
  apertureList() {
    const fmax = this.activeLens().fmax;
    return APERTURES.filter(a => a >= fmax);
  }
  shutterList() { return SHUTTERS; }
  isoList() { return ISOS; }

  // ---------------------------------------------------------------- per-frame
  update(dt) {
    const game = this.game;
    const a = this.active();
    if (a && a.auto) this.autoExpose();
    if (this.recording && this.recording.tag === 'cine' && this.mode() !== 'video' && this.mode() !== 'drone') this.stopRecording();
    this._histT -= dt;
  }
  updateHistogram() {
    if (!this.active()) return false;
    if (this._histT > 0) return true;
    this._histT = 0.22;
    this.hist = this.game.postfx.histogram();
    return true;
  }
}
