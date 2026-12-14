// main.js — Mediaqua Terranium: boot, game loop, input, modes
import * as THREE from 'three';
import { Store } from './storage.js';
import { SoundEngine } from './audio.js';
import { World, WATER_Y } from './world.js';
import { Wildlife } from './wildlife.js';
import { PostFX } from './postfx.js';
import { Player } from './player.js';
import { CameraSystem, CAMERAS } from './camera_gear.js';
import { Drone } from './drone.js';
import { UI } from './ui.js';
import { Editor } from './editor.js';
import { clamp, lerp, smoothstep, SEASONS } from './utils.js';

const DAY_REAL_SECONDS = 1200; // 20 min per in-game day

class Game {
  constructor() {
    this.mode = 'walk';
    this.started = false;
    this.paused = false;
    this.uiOpen = false;
    this.quality = 'medium';
    this.settings = { sensitivity: 1, invertY: false, volume: 1, captureQuality: 'high' };
    this.time = { hour: 7.5, day: 1 };
    this.input = {
      keys: new Set(),
      down: (c) => this.input.keys.has(c)
    };
    this._eyeExposure = 1;
    this._fallbackDrag = false;
    this._lockTries = 0;
    this._swayT = Math.random() * 100;
  }

  async init() {
    this._loadSettings();
    // ---- renderer
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.getElementById('app').appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 4200);
    this.camera.position.set(36, 8, 80);

    // ---- systems
    this.storage = new Store();
    await this.storage.open();
    this.audio = new SoundEngine();
    this.world = new World(this);
    this.wildlife = new Wildlife(this);
    this.postfx = new PostFX(renderer);
    this.player = new Player(this);
    this.gear = new CameraSystem(this);
    this.drone = new Drone(this);
    this.ui = new UI(this);
    this.editor = new Editor(this);

    // flashlight
    this.flashlight = new THREE.SpotLight(0xfff0d0, 0, 48, 0.46, 0.45, 1.6);
    this.flashlight.castShadow = false;
    this.scene.add(this.flashlight, this.flashlight.target);

    this._applyQuality(this.quality);
    this._wireInput();
    this._wireMenu();
    window.addEventListener('resize', () => this._onResize());
    window.addEventListener('error', (e) => {
      const box = document.getElementById('errbox');
      box.classList.remove('hidden');
      box.textContent = '⚠ ' + (e.message || e.error) + (e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : '');
      setTimeout(() => box.classList.add('hidden'), 12000);
    });

    this._onResize();
    this.clock = new THREE.Clock();
    this.loop();
    console.log('%c MEDIAQUA TERRANIUM ', 'background:#ffb454;color:#1a1206;font-weight:bold', 'ready');
  }

  // ------------------------------------------------------------ settings
  _loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('mt_settings') || '{}');
      Object.assign(this.settings, s);
      this.quality = s.quality || 'medium';
    } catch (e) { }
  }
  saveSettings() {
    localStorage.setItem('mt_settings', JSON.stringify({ ...this.settings, quality: this.quality }));
  }
  _applyQuality(q) {
    this.quality = q;
    const pr = { low: 0.7, medium: 1, high: Math.min(devicePixelRatio || 1, 1.75) }[q];
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(innerWidth, innerHeight);
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.postfx.setSize(s.x, s.y);
    const shadowSize = q === 'low' ? 1024 : 2048;
    this.world.sun.shadow.mapSize.set(shadowSize, shadowSize);
    if (this.world.sun.shadow.map) { this.world.sun.shadow.map.dispose(); this.world.sun.shadow.map = null; }
    this.world._lastTile = '';
    this.saveSettings();
  }
  _onResize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.postfx.setSize(s.x, s.y);
  }

  // ------------------------------------------------------------ modes & UI state
  setMode(m) {
    if (this.mode === m) return;
    const prev = this.mode;
    if (prev === 'drone' && this.gear.recording && this.gear.recording.tag === 'dvr') this.gear.stopRecording();
    if (prev === 'video' && this.gear.recording) this.gear.stopRecording();
    this.mode = m;
    if (m === 'drone' && !this.drone.deployed) this.drone.deploy();
    this.audio.uiClick();
    const names = { walk: 'Exploring', photo: '📷 Photo camera', video: '🎬 Cinema camera', drone: '🛸 FPV drone' };
    this.ui.toast(names[m], 1400);
  }
  setUIOpen(open) {
    this.uiOpen = open;
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock();
    } else if (this.started && !this.paused && !this._fallbackDrag) {
      this._requestLock();
    }
  }
  _requestLock() {
    try {
      const p = this.renderer.domElement.requestPointerLock();
      if (p && p.catch) p.catch(() => { this._enableFallbackDrag(); });
    } catch (e) {
      this._enableFallbackDrag();
    }
  }
  _enableFallbackDrag() {
    this._lockTries++;
    if (this._lockTries >= 2 && !this._fallbackDrag) {
      this._fallbackDrag = true;
      if (this.started) this.ui.toast('🖱 Pointer lock unavailable — hold left mouse button and drag to look around', 6000);
    }
  }
  togglePause(force) {
    this.paused = force !== undefined ? force : !this.paused;
    if (this.paused) {
      this.setUIOpen(true);
      this.ui.showPause();
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      this.ui.hidePause();
      this.uiOpen = false;
      if (!this._fallbackDrag) this._requestLock();
    }
  }

  // ------------------------------------------------------------ sleep / time
  sleep(where) {
    if (this.gear.recording) this.gear.stopRecording();
    const morningMsg = () => {
      this.time.day += 1;
      this.time.hour = 7;
      const w = this.world;
      let msg = `☀️ Day ${this.time.day} — you wake at dawn. ${w.weatherName}.`;
      if (this.time.day % 3 === 0) {
        const idx = (SEASONS.indexOf(w.season) + 1) % 4;
        w.setSeason(SEASONS[idx]);
        msg += ` ${SEASONS[idx]} has arrived!`;
      }
      w._pickWeather(true);
      this.ui.toast(msg, 5000);
    };
    this.ui.sleepFade(where === 'tent' ? '⛺ You zip up the tent and drift off to the sound of crickets…' : '🛏 You climb into bed. The stove crackles softly…', morningMsg);
  }
  _advanceTime(dt) {
    this.time.hour += dt * (24 / DAY_REAL_SECONDS);
    if (this.time.hour >= 24) {
      this.time.hour -= 24;
      this.time.day++;
    }
  }

  // ------------------------------------------------------------ input
  _wireInput() {
    const cv = this.renderer.domElement;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab') e.preventDefault();
      if (e.repeat) return;
      this.input.keys.add(e.code);
      this._onKey(e.code, e);
    });
    window.addEventListener('keyup', (e) => this.input.keys.delete(e.code));
    // pointer lock
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.started && !this.uiOpen && !this.paused && !this._fallbackDrag) {
        this.togglePause(true);
      }
    });
    document.addEventListener('pointerlockerror', () => this._enableFallbackDrag());
    cv.addEventListener('click', () => {
      if (this.started && !this.uiOpen && !this.paused && !document.pointerLockElement && !this._fallbackDrag) this._requestLock();
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.started || this.uiOpen || this.paused) return;
      const locked = document.pointerLockElement === cv;
      const dragging = this._dragging;
      if (locked || dragging) this._onMouseDelta(e.movementX || 0, e.movementY || 0);
    });
    cv.addEventListener('mousedown', (e) => {
      if (!this.started || this.uiOpen || this.paused) return;
      if (this._fallbackDrag && e.button === 0) { this._dragging = true; return; }
      if (e.button === 0) this._onClick();
      if (e.button === 2) this._onRightClick();
    });
    window.addEventListener('mouseup', () => { this._dragging = false; });
    window.addEventListener('contextmenu', (e) => { if (e.target === cv) e.preventDefault(); });
    window.addEventListener('wheel', (e) => {
      if (!this.started || this.uiOpen || this.paused) return;
      this._onWheel(Math.sign(e.deltaY));
    }, { passive: true });
  }

  _onMouseDelta(dx, dy) {
    const m = this.mode;
    if (m === 'drone') {
      const d = this.drone;
      const sens = 0.0016 * this.settings.sensitivity;
      if (d.acro) {
        d.stick.x = clamp(d.stick.x + dx * sens, -1, 1);
        d.stick.y = clamp(d.stick.y - dy * sens, -1, 1);
      } else {
        d.stick.x = clamp(d.stick.x + dx * sens * 1.5, -1, 1);
        d.stick.y = clamp(d.stick.y - dy * sens * 1.5, -1, 1);
      }
      return;
    }
    this.player.onMouseMove(dx, dy);
  }

  _onKey(code, e) {
    if (code === 'Escape') {
      if (this.uiOpen) {
        if (this.editor.isOpen) this.editor.close();
        else if (document.getElementById('gearbag').classList.contains('hidden') === false) this.ui.closeGearBag();
        else if (document.getElementById('gallery').classList.contains('hidden') === false) this.ui.closeGallery();
      } else if (this.player.placeMode) {
        this.player.placeMode = null;
        this.world.cancelPlace();
      } else if (this.paused) {
        this.togglePause(false);
      } else if (!document.pointerLockElement) {
        // not locked (drag-look fallback): Esc opens the pause menu
        this.togglePause(true);
      }
      return;
    }
    if (!this.started || this.uiOpen || this.paused) return;
    const m = this.mode;
    const g = this.gear;
    switch (code) {
      case 'Digit1': this.setMode('walk'); break;
      case 'Digit2': this.setMode('photo'); break;
      case 'Digit3': this.setMode('video'); break;
      case 'Digit4': this.setMode('drone'); break;
      case 'KeyG':
        if (document.getElementById('gearbag').classList.contains('hidden')) this.ui.openGearBag();
        else this.ui.closeGearBag();
        break;
      case 'KeyP':
        if (document.getElementById('gallery').classList.contains('hidden')) this.ui.openGallery();
        else this.ui.closeGallery();
        break;
      case 'KeyF':
        if (m !== 'drone') g.toggleFlashlight();
        break;
      case 'KeyM':
        if (m === 'drone') { this.drone.acro = !this.drone.acro; this.drone.stick.x = this.drone.stick.y = 0; this.ui.toast(this.drone.acro ? 'ACRO mode — full manual rates' : 'ANGLE mode — self-leveling', 1800); }
        break;
      case 'KeyH':
        if (m === 'drone') { this.drone.rth = true; this.ui.toast('Return-to-home engaged ✈', 2200); }
        break;
      case 'KeyX':
        if (m === 'walk' && this.drone.deployed && this.drone.group.position.distanceTo(this.player.position) < 3.5) this.drone.retract();
        break;
      case 'KeyR':
        if (m === 'video' || m === 'drone') g.toggleRecord();
        break;
      case 'KeyT':
        if (m === 'photo') { g.state.tripod = !g.state.tripod; this.ui.toast(g.state.tripod ? '🎣 Tripod mounted — long exposures stable' : 'Tripod stowed — handheld', 1800); }
        break;
      case 'KeyO': {
        const a = g.active();
        if (a) { a.auto = !a.auto; this.ui.toast(a.auto ? 'Auto exposure ON' : 'Manual exposure', 1400); }
        break;
      }
    }
    // camera-mode keys
    if (m === 'photo' || m === 'video') {
      const a = g.active();
      const lens = g.activeLens();
      if (code === 'KeyQ') a.focus = clamp(a.focus * 0.86, 0.45, 300);
      if (code === 'KeyE') a.focus = clamp(a.focus * 1.16, 0.45, 300);
      if (code === 'KeyZ') a.fIdx = Math.max(0, a.fIdx - 1);
      if (code === 'KeyX') a.fIdx = Math.min(g.apertureList().length - 1, a.fIdx + 1);
      if (m === 'photo') {
        if (code === 'KeyC') g.state.photo.shIdx = Math.max(0, g.state.photo.shIdx - 1);
        if (code === 'KeyV') g.state.photo.shIdx = Math.min(g.shutterList().length - 1, g.state.photo.shIdx + 1);
        if (code === 'KeyB') g.state.photo.isoIdx = Math.max(0, g.state.photo.isoIdx - 1);
        if (code === 'KeyN') g.state.photo.isoIdx = Math.min(g.isoList().length - 1, g.state.photo.isoIdx + 1);
      } else {
        if (code === 'KeyC') g.state.video.fpsIdx = (g.state.video.fpsIdx + 1) % 3;
        if (code === 'KeyV') g.state.video.fpsIdx = (g.state.video.fpsIdx + 2) % 3;
        if (code === 'KeyB') g.state.video.nd = Math.max(0, g.state.video.nd - 1);
        if (code === 'KeyN') g.state.video.nd = Math.min(5, g.state.video.nd + 1);
        if (code === 'KeyJ') g.state.video.gimbal = !g.state.video.gimbal;
      }
      if (a.auto) a.auto = false; // manual tweak disables auto
    }
  }

  _onWheel(dir) {
    const g = this.gear, m = this.mode;
    if (m === 'photo' || m === 'video') {
      const a = g.active(), lens = g.activeLens();
      const step = (lens.focal[1] - lens.focal[0]) / 12 || 0;
      if (step > 0) a.focal = clamp(a.focal + (dir > 0 ? -Math.max(step, 1) : Math.max(step, 1)), lens.focal[0], lens.focal[1]);
      else this.ui.toast(`${lens.name} is a prime lens`, 1200);
      if (a.auto) a.auto = false;
    } else if (m === 'drone') {
      this.drone.camTilt = clamp(this.drone.camTilt - dir * 2, -20, 70);
    }
  }
  _onClick() {
    const m = this.mode;
    if (this.player.placeMode) {
      const kind = this.world.confirmPlace();
      if (kind) {
        this.player.placeMode = null;
        this.ui.toast(kind === 'tent' ? '⛺ Tent pitched — walk up and press E to sleep' : '🔥 Campfire lit — cozy nights ahead', 3000);
      } else this.ui.toast('Cannot place here (too steep, wet, or too close to home)', 2200);
      return;
    }
    if (m === 'photo' || m === 'video') this.gear.capturePhoto();
    else if (m === 'drone') { /* stick only */ }
    else {
      const it = this.player.nearestInteractable();
      if (it) it.action(this);
    }
  }
  _onRightClick() {
    if (this.player.placeMode) {
      this.player.placeMode = null;
      this.world.cancelPlace();
      return;
    }
    if (this.mode === 'photo' || this.mode === 'video') this.gear.autofocus();
  }

  // ------------------------------------------------------------ menu
  _wireMenu() {
    const qrow = document.getElementById('qualityRow');
    qrow.querySelectorAll('button').forEach(b => {
      b.classList.toggle('sel', b.dataset.q === this.quality);
      b.onclick = () => {
        qrow.querySelectorAll('button').forEach(x => x.classList.remove('sel'));
        b.classList.add('sel');
        this._applyQuality(b.dataset.q);
        this.audio.uiClick();
      };
    });
    const crow = document.getElementById('capqRow');
    crow.querySelectorAll('button').forEach(b => {
      b.classList.toggle('sel', b.dataset.c === this.settings.captureQuality);
      b.onclick = () => {
        crow.querySelectorAll('button').forEach(x => x.classList.remove('sel'));
        b.classList.add('sel');
        this.settings.captureQuality = b.dataset.c;
        this.saveSettings();
      };
    });
    const vrow = document.getElementById('volRow');
    vrow.querySelectorAll('button').forEach(b => {
      b.classList.toggle('sel', parseFloat(b.dataset.v) === this.settings.volume);
      b.onclick = () => {
        vrow.querySelectorAll('button').forEach(x => x.classList.remove('sel'));
        b.classList.add('sel');
        this.settings.volume = parseFloat(b.dataset.v);
        this.audio.setVolumes(this.settings.volume, 1, 1);
        this.saveSettings();
      };
    });
    document.getElementById('startBtn').onclick = () => this._start();
  }
  _start() {
    this.audio.init();
    this.audio.setVolumes(this.settings.volume, 1, 1);
    document.getElementById('menu').classList.add('hidden');
    this.started = true;
    this._requestLock();
    const tips = [
      ['Welcome to Mediaqua Terranium 🌄', 4000],
      ['Press G to open your gear bag — swap cameras, lenses & drones', 5000],
      ['2 = photo camera · 3 = cinema camera · 4 = FPV drone', 5000],
      ['Visit the cabin: bed to sleep, desk PC to edit your shots', 5000],
      ['The lake is west · the overlook hill is north — golden hour is worth the hike', 6000]
    ];
    tips.forEach((t, i) => setTimeout(() => this.ui.toast(t[0], t[1]), 1200 + i * 5200));
  }

  // ------------------------------------------------------------ camera compose
  _updateCamera(dt) {
    const cam = this.camera;
    if (this.mode === 'drone') {
      this.drone.applyFPVCamera(cam);
      return;
    }
    const p = this.player;
    cam.position.copy(p.position);
    // view bob
    const speed2 = Math.hypot(p.velocity.x, p.velocity.z);
    if (p.onGround && speed2 > 0.5) {
      this._bobPhase = (this._bobPhase || 0) + dt * speed2 * 1.6;
      cam.position.y += Math.sin(this._bobPhase * 2) * 0.035;
    }
    // handheld sway for camera modes
    this._swayT += dt;
    const t = this._swayT;
    const isCam = this.mode === 'photo' || this.mode === 'video';
    const gimbal = this.mode === 'video' && this.gear.state.video.gimbal;
    const tripod = this.mode === 'photo' && this.gear.state.tripod;
    const amp = tripod ? 0.0006 : (this.mode === 'video' ? (gimbal ? 0.0028 : 0.011) : (this.mode === 'photo' ? 0.005 : 0.0012));
    const e = new THREE.Euler(
      p.pitch + (Math.sin(t * 1.31) + 0.5 * Math.sin(t * 2.71)) * amp,
      p.yaw + (Math.sin(t * 0.93 + 2) + 0.5 * Math.sin(t * 2.13)) * amp,
      (Math.sin(t * 0.71 + 4) * amp * (gimbal ? 0.05 : 0.8)),
      'YXZ'
    );
    cam.quaternion.setFromEuler(e);
    // fov
    let fov = 72;
    if (isCam) {
      const a = this.gear.active();
      const sensorW = this.mode === 'video' ? 36 : this.gear.cam.sensorW;
      fov = 2 * Math.atan(sensorW / 2 / (a.focal)) * 180 / Math.PI;
    }
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = lerp(cam.fov, fov, 1 - Math.exp(-dt * 10));
      cam.updateProjectionMatrix();
    }
  }

  // ------------------------------------------------------------ post params
  _postParams() {
    const m = this.mode;
    const L = this.world.luminance;
    let exposure, grain = 0, vignette = 0.12, ca = 0, fpv = 0, stat = 0;
    const w = this.renderer.domElement.width;
    if (m === 'photo' || m === 'video') {
      exposure = this.gear.previewBrightness();
      grain = this.gear.grainAmount();
      vignette = 0.34;
      ca = 0.0016 * clamp(2.8 / this.gear.aperture(), 0.4, 2);
    } else if (m === 'drone') {
      const target = 0.4 / clamp(Math.sqrt(Math.max(L, 1e-6)), 0.05, 1);
      this._fpvExp = lerp(this._fpvExp || target, target, 0.1);
      exposure = this._fpvExp;
      fpv = 0.85;
      stat = (1 - this.drone.rssi()) * 1.4;
      vignette = 0.4;
    } else {
      const target = 0.35 / clamp(Math.sqrt(Math.max(L, 1e-6)), 0.05, 1);
      this._eyeExposure = lerp(this._eyeExposure, target, 0.06);
      exposure = this._eyeExposure;
    }
    const a = (m === 'photo' || m === 'video') ? this.gear.active() : null;
    const dof = a ? {
      enabled: true,
      k: this.gear.cocK(w),
      focus: a.focus,
      maxCoc: w * 0.03
    } : { enabled: false, k: 0, focus: 10 };
    const underwater = (this.player.swimming && this.camera.position.y < WATER_Y) ? 1 : 0;
    return { exposure, grain, vignette, ca, fpv, static: stat, dof, underwater };
  }

  // ------------------------------------------------------------ loop
  loop() {
    requestAnimationFrame(() => this.loop());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (!this.paused) {
      if (this.started && !this.uiOpen) this._advanceTime(dt);
      this.world.update(dt);
      this.wildlife.update(this.started && !this.uiOpen ? dt : dt * 0.2);
      if (this.started && !this.uiOpen) {
        this.player.update(dt);
        this.drone.update(dt);
        this.gear.update(dt);
        // drone throttle input
        if (this.mode === 'drone') {
          const d = this.drone;
          const thr = (this.input.down('KeyW') ? 1 : 0) - (this.input.down('KeyS') ? 1 : 0);
          d.throttle = clamp(d.throttle + thr * dt * 1.1, 0, 1);
          d.yawStick = (this.input.down('KeyA') ? 1 : 0) - (this.input.down('KeyD') ? 1 : 0);
          if (!d.acro) { // angle mode stick auto-centers
            d.stick.x *= Math.exp(-dt * 2.2);
            d.stick.y *= Math.exp(-dt * 2.2);
          }
        } else if (this.drone.deployed) {
          // exact hover thrust for GPS hold when not piloted
          const d = this.drone;
          d.throttle = clamp(d.variant().mass * 9.81 / d.variant().thrust, 0, 1);
        }
        // interact hint
        if (this.mode === 'walk') {
          const it = this.player.nearestInteractable();
          this.ui.setHint(it ? `<b>E</b> ${it.label}` : (this.player.placeMode ? '' : null));
        } else this.ui.setHint(null);
      }
      this.editor._renderTick();
    }
    this._updateCamera(this.paused ? 0.0001 : dt);
    this.postfx.render(this.scene, this.camera, this._postParams());
    this.ui.update(dt);
    this.audio.update(dt, this.world.getEnvState());
  }
}

// boot
const game = new Game();
window.game = game;
window.THREE = THREE; // exposed for debugging/console
game.init().catch(err => {
  console.error(err);
  const box = document.getElementById('errbox');
  box.classList.remove('hidden');
  box.textContent = 'Failed to start: ' + err.message;
});
