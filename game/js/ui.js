// ui.js — HUD, viewfinders, gear bag, gallery, menus
import * as THREE from 'three';
import { clamp, fmtTime, fmtShutter, SEASONS, WEATHERS, download } from './utils.js';
import { CAMERAS, LENSES, APERTURES, SHUTTERS, ISOS } from './camera_gear.js';
import { DRONES } from './drone.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.game = game;
    this._cache = {};
    this._hint = '';
    this._galURLs = [];
    this._buildDirector();
    this._wirePause();
  }

  // ------------------------------------------------------------- toasts & fx
  toast(msg, dur = 2600) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = msg;
    $('toasts').appendChild(t);
    while ($('toasts').children.length > 5) $('toasts').firstChild.remove();
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, dur);
  }
  flash() {
    const f = $('flashfx');
    f.style.opacity = '0.85';
    setTimeout(() => { f.style.opacity = '0'; }, 70);
  }
  sleepFade(text, midCb) {
    const f = $('fade'), t = $('fadeText');
    t.textContent = text;
    f.style.pointerEvents = 'auto';
    f.style.opacity = '1';
    setTimeout(() => { t.style.opacity = '1'; }, 400);
    setTimeout(() => {
      if (midCb) midCb();
      setTimeout(() => {
        t.style.opacity = '0';
        f.style.opacity = '0';
        f.style.pointerEvents = 'none';
      }, 900);
    }, 1800);
  }

  // ------------------------------------------------------------- HUD update
  setHint(text) {
    if (text === this._hint) return;
    this._hint = text;
    if (!text) { $('hint').classList.add('hidden'); return; }
    $('hint').innerHTML = text;
    $('hint').classList.remove('hidden');
  }
  _set(id, val) {
    if (this._cache[id] !== val) { this._cache[id] = val; $(id).textContent = val; }
  }
  update(dt) {
    const game = this.game, w = game.world, t = game.time;
    this._set('tbTime', fmtTime(t.hour));
    this._set('tbDay', 'Day ' + t.day);
    this._set('tbSeason', w.season);
    this._set('tbWeather', w.weatherName);
    const wa = Math.atan2(w.wind.dir.y, w.wind.dir.x) * 180 / Math.PI;
    const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
    this._set('tbWind', arrows[((Math.round(wa / 45) % 8) + 8) % 8] + ' ' + w.wind.speed.toFixed(0) + ' m/s');
    const modeNames = { walk: 'EXPLORING', photo: 'PHOTOGRAPHING', video: 'FILMING', drone: 'FPV FLIGHT' };
    this._set('modeName', modeNames[game.mode] || '');
    $('modebadge').classList.toggle('hidden', game.mode === 'drone');
    $('placementHint').classList.toggle('hidden', !game.player.placeMode);

    // viewfinder
    const vf = $('vf');
    const showVF = (game.mode === 'photo' || game.mode === 'video' || game.mode === 'drone') && game.started && !game.uiOpen;
    vf.classList.toggle('hidden', !showVF);
    $('hud').classList.toggle('hidden', !game.started);
    $('crosshair').style.opacity = (game.mode === 'walk') ? '1' : '0';
    if (!showVF) return;

    if (game.mode === 'photo' || game.mode === 'video') this._updateCameraVF();
    if (game.mode === 'drone') this._updateFPV();
  }

  _updateCameraVF() {
    const game = this.game, g = game.gear, a = g.active();
    const isPhoto = game.mode === 'photo';
    $('vfPhoto').classList.toggle('hidden', !isPhoto);
    $('vfVideo').classList.toggle('hidden', isPhoto);
    this._set('vfCamName', isPhoto ? g.cam.name : 'CINE VX-9');
    this._set('vfShots', 'FRAME ' + String(g.shots).padStart(4, '0'));
    // warnings
    let warn = '';
    const shakeRisk = !g.state.tripod && g.shutter() > 1 / (a.focal * 1.5);
    if (shakeRisk) warn = 'SHAKE RISK — USE TRIPOD [T]';
    else if (g.brightness() < 0.004) warn = 'UNDEREXPOSED';
    else if (g.brightness() > 6) warn = 'OVEREXPOSED';
    this._set('vfWarn', warn);
    this._set('vfAuto', a.auto ? '◉ AUTO EXPOSURE' : '◉ MANUAL');
    this._set('vfFocal', a.focal + 'mm');
    this._set('vfF', 'f/' + g.aperture());
    this._set('vfShutter', fmtShutter(g.shutter()));
    this._set('vfISO', 'ISO ' + g.iso());
    this._set('vfFocus', (a.focus >= 300 ? '∞' : a.focus.toFixed(1) + 'm'));
    const dof = g.dofBounds();
    this._set('vfDof', `DoF ${dof.near < 0.5 ? '0.5' : dof.near.toFixed(1)}m – ${dof.far === Infinity ? '∞' : dof.far.toFixed(1)}m · ${g.state.tripod ? 'TRIPOD' : 'HANDHELD'}`);
    // EV meter
    const ev = clamp(g.evMeter(), -3.2, 3.2);
    $('evNeedle').style.left = (50 + ev / 3.2 * 48) + '%';
    // focus reticle size by blur
    const cocPx = g.cocK(window.innerWidth) * Math.abs(1 / Math.max(a.focus * 0.5, 1) - 1 / a.focus);
    const size = clamp(40 + cocPx * 0.8, 40, 150);
    $('focusRet').style.width = size + 'px';
    $('focusRet').style.height = (size * 0.78) + 'px';
    $('focusRet').style.opacity = a.focus > 250 ? '0.35' : '0.9';
    // histogram
    if (g.updateHistogram()) this._drawHist();
    // video
    if (!isPhoto) {
      const fps = [24, 30, 60][g.state.video.fpsIdx];
      this._set('vvFocal', a.focal + 'mm');
      this._set('vvF', 'f/' + g.aperture());
      this._set('vvFps', fps + 'p');
      this._set('vvNd', g.state.video.nd ? 'ND ' + g.state.video.nd + ' stop' + (g.state.video.nd > 1 ? 's' : '') : 'ND OFF');
      this._set('vvIso', 'ISO ' + g.iso());
      this._set('vvGimbal', g.state.video.gimbal ? '◎ GIMBAL STABILIZED' : '✋ HANDHELD');
      const rec = g.recording;
      $('vvRec').style.display = rec ? '' : 'none';
      if (rec) {
        const s = g.recTime();
        const frames = Math.floor((s * fps) % fps);
        this._set('vvTC', `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}:${String(frames).padStart(2, '0')}`);
      }
    }
  }

  _drawHist() {
    const game = this.game, g = game.gear;
    const cv = $('histCanvas'), ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    for (let i = 1; i < 4; i++) { ctx.moveTo(i * W / 4, 0); ctx.lineTo(i * W / 4, H); }
    ctx.stroke();
    const h = g.hist;
    const maxV = Math.max(...h, 0.001);
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let i = 0; i < 32; i++) {
      const x = i / 31 * W;
      const y = H - Math.pow(clamp(h[i] / maxV, 0, 1), 0.5) * (H - 4);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#446');
    grad.addColorStop(0.5, '#8a8');
    grad.addColorStop(0.85, '#dd8');
    grad.addColorStop(1, '#f66');
    ctx.fillStyle = grad;
    ctx.fill();
    // clipping indicators
    if (h[31] > 0.02) { ctx.fillStyle = '#f44'; ctx.fillRect(W - 6, 0, 6, 10); }
    if (h[0] > 0.06) { ctx.fillStyle = '#48f'; ctx.fillRect(0, 0, 6, 10); }
  }

  _updateFPV() {
    const game = this.game, d = game.drone;
    this._set('fpvBat', d.voltage() + 'V ' + Math.round(d.battery * 100) + '%');
    this._set('fpvMode', d.rth ? 'RTH ✈' : (d.acro ? 'ACRO' : 'ANGLE'));
    this._set('fpvDvr', game.gear.recording && game.gear.recording.tag === 'dvr' ? '● DVR REC' : '');
    this._set('fpvAlt', 'ALT ' + Math.round(d.pos.y - game.world.groundHeight(d.pos.x, d.pos.z)) + 'm');
    const kmh = Math.round(d.vel.length() * 3.6);
    this._set('fpvSpd', kmh + ' km/h');
    const rssi = d.rssi();
    const bars = '▮'.repeat(Math.ceil(rssi * 5)) + '▯'.repeat(5 - Math.ceil(rssi * 5));
    this._set('fpvRssi', 'RSSI ' + bars);
    // artificial horizon
    const e = new THREE.Euler().setFromQuaternion(d.quat, 'YXZ');
    const line = $('fpvHorizonLine');
    const fov = d.variant().fov;
    const pxPerDeg = window.innerHeight / fov;
    // camera elevation = tilt (up) − drone pitch (e.x, nose-down positive)
    line.style.transform = `rotate(${(-e.z * 180 / Math.PI).toFixed(1)}deg) translateY(${((d.camTilt - e.x * 180 / Math.PI) * pxPerDeg).toFixed(0)}px)`;
  }

  // ------------------------------------------------------------- gear bag
  openGearBag() {
    const game = this.game;
    game.setUIOpen(true);
    $('gearbag').classList.remove('hidden');
    this._renderGearBag();
  }
  closeGearBag() {
    $('gearbag').classList.add('hidden');
    if (!this.game.editor.isOpen) this.game.setUIOpen(false);
  }
  _renderGearBag() {
    const game = this.game, s = game.gear.state;
    const root = $('gearbag');
    root.innerHTML = `
      <div class="ov-head">
        <h2>🎒 Gear Bag</h2>
        <span style="color:var(--dim);font-size:12px">Swap equipment — changes apply instantly</span>
        <button class="xbtn" id="gbClose">Close [G]</button>
      </div>
      <div class="ov-body"><div class="gear-cols">
        <div class="gear-cat"><h3>📷 Cameras</h3><div id="gbCams"></div></div>
        <div class="gear-cat"><h3>🔭 Lenses</h3><div id="gbLenses"></div></div>
        <div class="gear-cat"><h3>🛸 Drone & Utilities</h3><div id="gbMisc"></div></div>
      </div></div>`;
    const cams = $('gbCams');
    CAMERAS.forEach((c, i) => {
      const d = document.createElement('div');
      d.className = 'gitem' + (s.photo.camIdx === i && i !== 3 ? ' equipped' : '');
      d.innerHTML = `<div class="gi-main"><div class="gi-name">${c.name}</div>
        <div class="gi-sub">${c.sensorW}×${c.sensorH}mm · ${c.mp}MP · ISO 100–${c.isoMax.toLocaleString()}<br>${c.desc}</div></div>`;
      const b = document.createElement('button');
      if (i === 3) { b.textContent = 'video mode'; b.disabled = true; b.style.opacity = 0.4; }
      else { b.textContent = s.photo.camIdx === i ? '✓ Equipped' : 'Equip'; b.className = s.photo.camIdx === i ? '' : 'primary'; }
      b.onclick = () => {
        s.photo.camIdx = i;
        game.audio.uiClick();
        this._renderGearBag();
        game.ui.toast(`${c.name} equipped`, 1800);
      };
      d.appendChild(b);
      cams.appendChild(d);
    });
    const lenses = $('gbLenses');
    LENSES.forEach((l, i) => {
      const d = document.createElement('div');
      const eqPhoto = s.photo.lensIdx === i, eqVideo = s.video.lensIdx === i;
      d.className = 'gitem' + (eqPhoto || eqVideo ? ' equipped' : '');
      d.innerHTML = `<div class="gi-main"><div class="gi-name">${l.name}</div><div class="gi-sub">${l.desc}</div></div>`;
      const b = document.createElement('button');
      b.textContent = eqPhoto ? '✓ Photo cam' : 'Photo cam';
      b.className = eqPhoto ? '' : 'primary';
      b.onclick = () => {
        s.photo.lensIdx = i;
        s.photo.focal = clamp(s.photo.focal, l.focal[0], l.focal[1]);
        game.audio.uiClick(); this._renderGearBag();
      };
      const b2 = document.createElement('button');
      b2.textContent = eqVideo ? '✓ Cine cam' : 'Cine cam';
      b2.onclick = () => {
        s.video.lensIdx = i;
        s.video.focal = clamp(s.video.focal, l.focal[0], l.focal[1]);
        game.audio.uiClick(); this._renderGearBag();
      };
      d.appendChild(b); d.appendChild(b2);
      lenses.appendChild(d);
    });
    const misc = $('gbMisc');
    DRONES.forEach((v, i) => {
      const d = document.createElement('div');
      d.className = 'gitem' + (game.drone.variantIdx === i ? ' equipped' : '');
      d.innerHTML = `<div class="gi-main"><div class="gi-name">🛸 ${v.name}</div>
        <div class="gi-sub">${v.mass}kg · TWR ${(v.thrust / (v.mass * 9.81)).toFixed(1)}:1 · ${Math.round(v.batterySec / 60)}min battery · FOV ${v.fov}°<br>${v.desc}</div></div>`;
      const b = document.createElement('button');
      b.textContent = game.drone.variantIdx === i ? '✓ Selected' : 'Select';
      b.className = game.drone.variantIdx === i ? '' : 'primary';
      b.onclick = () => {
        if (game.drone.deployed) { game.ui.toast('Land & pick up the drone before swapping'); return; }
        game.drone.variantIdx = i;
        game.audio.uiClick(); this._renderGearBag();
      };
      d.appendChild(b);
      misc.appendChild(d);
    });
    const util = (name, sub, btnText, onclick, equipped = false, btnDisabled = false) => {
      const d = document.createElement('div');
      d.className = 'gitem' + (equipped ? ' equipped' : '');
      d.innerHTML = `<div class="gi-main"><div class="gi-name">${name}</div><div class="gi-sub">${sub}</div></div>`;
      const b = document.createElement('button');
      b.textContent = btnText;
      if (!btnDisabled) b.className = 'primary';
      b.disabled = btnDisabled;
      b.onclick = onclick;
      d.appendChild(b);
      misc.appendChild(d);
    };
    util('🔦 Flashlight', s.flashlight ? 'On — press F to toggle' : 'Press F to toggle', s.flashlight ? 'Turn off' : 'Turn on', () => { game.gear.toggleFlashlight(); this._renderGearBag(); });
    util('🎣 Tripod', s.tripod ? 'Carried — press T in photo mode to mount' : 'Carried', s.tripod ? 'Mounted when in photo mode' : '—', () => {}, s.tripod, true);
    util('⛺ Tent', 'Camp in the wild — sleep to skip the night', 'Place', () => { this.closeGearBag(); game.player.placeMode = 'tent'; game.world.beginPlace('tent'); });
    util('🔥 Campfire kit', 'Warm light, crackling sound, cozy nights', 'Place', () => { this.closeGearBag(); game.player.placeMode = 'campfire'; game.world.beginPlace('campfire'); });
    util('🔋 Drone batteries', `${s.batteries} charged spare${s.batteries !== 1 ? 's' : ''} — use to refill the drone`, 'Use', () => {
      if (s.batteries <= 0) { game.ui.toast('No charged batteries — recharge at the home station'); return; }
      s.batteries--; game.drone.battery = 1; game.audio.uiClick();
      game.ui.toast('Drone battery swapped 🔋'); this._renderGearBag();
    });
    $('gbClose').onclick = () => this.closeGearBag();
  }

  // ------------------------------------------------------------- gallery
  async openGallery() {
    const game = this.game;
    game.setUIOpen(true);
    $('gallery').classList.remove('hidden');
    await this._renderGallery();
  }
  closeGallery() {
    $('gallery').classList.add('hidden');
    this._galURLs.forEach(u => URL.revokeObjectURL(u));
    this._galURLs = [];
    this._lbVideo = null;
    if (!this.game.editor.isOpen) this.game.setUIOpen(false);
  }
  refreshGalleryIfOpen() {
    if (!$('gallery').classList.contains('hidden')) this._renderGallery();
  }
  async _renderGallery() {
    const game = this.game;
    const photos = await game.storage.listPhotos();
    const videos = await game.storage.listVideos();
    const root = $('gallery');
    root.innerHTML = `
      <div class="ov-head">
        <h2>🖼 Gallery — ${photos.length} photos · ${videos.length} clips</h2>
        <span style="color:var(--dim);font-size:12px">stored locally in your browser</span>
        <button class="xbtn" id="galClose">Close [P]</button>
      </div>
      <div class="ov-body"><div class="gal-grid" id="galGrid"></div></div>`;
    const grid = $('galGrid');
    const url = (blob) => { const u = URL.createObjectURL(blob); this._galURLs.push(u); return u; };
    for (const p of photos) {
      const d = document.createElement('div');
      d.className = 'gal-item';
      const m = p.meta;
      d.innerHTML = `<img src="${url(p.thumb)}">
        <div class="gal-meta"><b>${m.focal}mm f/${m.aperture} ${fmtShutter(m.shutter)} ISO${m.iso}</b><br>
        ${m.season} · ${m.weather} · day ${m.gameDay} ${fmtTime(m.gameHour)}${(m.species || []).length ? '<br>🦌 ' + m.species.map(s => s.species).join(', ') : ''}</div>`;
      d.onclick = () => this._lightbox(() => game.storage.getPhoto(p.id), p.meta, 'photo', p.id);
      grid.appendChild(d);
    }
    for (const v of videos) {
      const d = document.createElement('div');
      d.className = 'gal-item';
      const m = v.meta;
      d.innerHTML = `${v.poster ? `<img src="${url(v.poster)}">` : '<div style="aspect-ratio:3/2;background:#111;display:flex;align-items:center;justify-content:center">🎬</div>'}
        <div class="gal-meta"><b>${m.tag === 'dvr' ? 'FPV DVR' : 'Cinema'} · ${m.duration.toFixed(1)}s</b><br>${m.season} · ${m.weather} · day ${m.gameDay}</div>`;
      d.onclick = () => this._lightbox(() => game.storage.getVideo(v.id), v.meta, 'video', v.id);
      grid.appendChild(d);
    }
    if (!photos.length && !videos.length) {
      grid.innerHTML = '<p style="color:var(--dim)">No captures yet. Enter photo mode [2] and shoot! Videos record in cinema mode [3] or FPV [4].</p>';
    }
    $('galClose').onclick = () => this.closeGallery();
  }
  async _lightbox(fetcher, meta, type, id) {
    const game = this.game;
    const rec = await fetcher();
    if (!rec) return;
    const lb = document.createElement('div');
    lb.className = 'lightbox';
    let mediaHTML = '';
    let blobURL = URL.createObjectURL(rec.blob);
    this._galURLs.push(blobURL);
    if (type === 'photo') mediaHTML = `<img src="${blobURL}">`;
    else {
      mediaHTML = `<video src="${blobURL}" controls autoplay loop></video>`;
    }
    const metaLines = [
      `<b>${meta.camera}</b> · ${meta.lens || ''} ${meta.focal ? meta.focal + 'mm' : ''}`,
      meta.aperture ? `f/${meta.aperture} · ${fmtShutter(meta.shutter)} · ISO ${meta.iso}` : `${meta.duration.toFixed(1)}s clip`,
      `${meta.season} · ${meta.weather} · Day ${meta.gameDay} ${fmtTime(meta.gameHour)}`,
      (meta.species || []).length ? 'Wildlife: ' + meta.species.map(s => `${s.species} (${s.dist}m)`).join(', ') : ''
    ].filter(Boolean).join('<br>');
    lb.innerHTML = `${mediaHTML}<div class="lb-meta">${metaLines}</div>
      <div class="lb-row">
        <button class="xbtn accent" id="lbDl">⬇ Download</button>
        <button class="xbtn accent" id="lbEdit">✎ Edit in studio</button>
        <button class="xbtn" id="lbDel">🗑 Delete</button>
        <button class="xbtn" id="lbX">Close</button>
      </div>`;
    document.body.appendChild(lb);
    const close = () => { lb.remove(); };
    lb.onclick = (e) => { if (e.target === lb) close(); };
    $('lbX').onclick = close;
    $('lbDl').onclick = () => {
      const ext = type === 'photo' ? 'jpg' : 'webm';
      download(rec.blob, `mediaqua-${id}.${ext}`);
    };
    $('lbDel').onclick = async () => {
      if (type === 'photo') await game.storage.deletePhoto(id); else await game.storage.deleteVideo(id);
      close();
      this._renderGallery();
    };
    $('lbEdit').onclick = () => {
      close();
      this.closeGallery();
      game.editor.open(id);
    };
  }

  // ------------------------------------------------------------- pause / director
  _buildDirector() {
    const game = this.game;
    const wrow = $('dirWeather');
    WEATHERS.forEach(w => {
      const b = document.createElement('button');
      b.textContent = w;
      b.dataset.w = w;
      b.onclick = () => {
        game.world.setWeather(w);
        game.audio.uiClick();
        this._syncDirector();
      };
      wrow.appendChild(b);
    });
    $('dirHour').oninput = (e) => { game.time.hour = parseFloat(e.target.value); };
    $('dirSeason').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        game.world.setSeason(b.dataset.s);
        game.audio.uiClick();
        this._syncDirector();
      };
    });
  }
  _syncDirector() {
    const game = this.game;
    $('dirHour').value = game.time.hour;
    $('dirSeason').querySelectorAll('button').forEach(b => b.classList.toggle('sel', b.dataset.s === game.world.season));
    $('dirWeather').querySelectorAll('button').forEach(b => b.classList.toggle('sel', b.dataset.w === game.world.weatherName));
  }
  _wirePause() {
    const game = this.game;
    $('resumeBtn').onclick = () => game.togglePause(false);
    $('setSens').oninput = (e) => { game.settings.sensitivity = parseFloat(e.target.value); game.saveSettings(); };
    $('setInvert').onchange = (e) => { game.settings.invertY = e.target.checked; game.saveSettings(); };
    $('setVol').oninput = (e) => { game.settings.volume = parseFloat(e.target.value); game.audio.setVolumes(game.settings.volume, 1, 1); game.saveSettings(); };
  }
  async showPause() {
    $('pause').classList.remove('hidden');
    $('setSens').value = this.game.settings.sensitivity;
    $('setInvert').checked = this.game.settings.invertY;
    $('setVol').value = this.game.settings.volume;
    this._syncDirector();
    const st = await this.game.storage.stats();
    const spent = (performance.now() / 60000).toFixed(0);
    $('statBlock').innerHTML = `
      <b>${st.photos}</b> photos · <b>${st.videos}</b> clips<br>
      wildlife species photographed: <b>${st.species.length}</b><br>
      session: <b>${spent} min</b> · day <b>${this.game.time.day}</b>`;
  }
  hidePause() { $('pause').classList.add('hidden'); }
}
