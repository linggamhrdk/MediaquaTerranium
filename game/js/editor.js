// editor.js — "Terranium Studio": DaVinci-style photo & video editing on the in-game PC
import { clamp, download, fmtShutter } from './utils.js';

const DEFAULT_GRADE = {
  exposure: 0, contrast: 1, saturation: 0, temperature: 0, tint: 0,
  highlights: 0, shadows: 0, fade: 0, vignette: 0, grain: 0
};
const PRESETS = {
  'Neutral': {},
  'Teal & Orange': { temperature: 0.25, saturation: 0.25, contrast: 1.12, shadows: 0.15, highlights: -0.1 },
  'Golden Hour': { temperature: 0.45, exposure: 0.1, saturation: 0.15, vignette: 0.3, fade: 0.1 },
  'Noir': { saturation: -1, contrast: 1.3, vignette: 0.5, grain: 0.35, shadows: -0.1 },
  'Portra Warm': { temperature: 0.2, tint: 0.08, saturation: -0.1, fade: 0.25, highlights: -0.08, shadows: 0.12 },
  'Astro Boost': { exposure: 0.35, contrast: 1.18, saturation: 0.3, temperature: -0.12, shadows: -0.15, vignette: 0.35 },
  'Faded Film': { fade: 0.4, saturation: -0.2, contrast: 0.94, grain: 0.25, temperature: 0.08 },
  'Cold Winter': { temperature: -0.35, saturation: 0.05, contrast: 1.1, fade: 0.08 },
  'Punchy HDR': { exposure: 0.05, contrast: 1.2, saturation: 0.35, highlights: -0.25, shadows: 0.3 }
};
const SLIDERS = [
  ['exposure', 'Exposure', -1.5, 1.5, 0.01],
  ['contrast', 'Contrast', 0.6, 1.6, 0.01],
  ['saturation', 'Saturation', -1, 1, 0.01],
  ['temperature', 'Temperature', -0.6, 0.6, 0.01],
  ['tint', 'Tint', -0.4, 0.4, 0.01],
  ['highlights', 'Highlights', -0.6, 0.6, 0.01],
  ['shadows', 'Shadows', -0.6, 0.6, 0.01],
  ['fade', 'Fade', 0, 0.7, 0.01],
  ['vignette', 'Vignette', 0, 0.8, 0.01],
  ['grain', 'Grain', 0, 0.7, 0.01]
];
const CROPS = { 'Original': null, '3:2': 3 / 2, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5, '2.35:1': 2.35 };

const clamp255 = (x) => x < 0 ? 0 : (x > 255 ? 255 : x);

function gradePixels(imgData, g) {
  const d = imgData.data;
  const exp = Math.pow(2, g.exposure);
  const contrast = g.contrast;
  const sat = 1 + g.saturation;
  const tR = 1 + g.temperature * 0.28, tB = 1 - g.temperature * 0.28;
  const tint = g.tint, high = g.highlights, shad = g.shadows, fade = g.fade;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * tR, gr = d[i + 1] * (1 + tint * 0.14), b = d[i + 2] * tB * (1 - tint * 0.07);
    r *= exp; gr *= exp; b *= exp;
    let lum = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
    if (shad !== 0) { const m = (1 - lum / 255) * (1 - lum / 255) * shad * 0.5; r += m; gr += m; b += m; }
    if (high !== 0) { const m = (lum / 255) * (lum / 255) * high * 0.5; r += m; gr += m; b += m; }
    r = (r - 127.5) * contrast + 127.5; gr = (gr - 127.5) * contrast + 127.5; b = (b - 127.5) * contrast + 127.5;
    const l2 = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
    r = l2 + (r - l2) * sat; gr = l2 + (gr - l2) * sat; b = l2 + (b - l2) * sat;
    if (fade > 0) {
      const k = 1 - fade * 0.35, f = fade * 18;
      r = r * k + f; gr = gr * k + f; b = b * k + f;
    }
    d[i] = clamp255(r); d[i + 1] = clamp255(gr); d[i + 2] = clamp255(b);
  }
}

export class Editor {
  constructor(game) {
    this.game = game;
    this.isOpen = false;
    this.grade = { ...DEFAULT_GRADE };
    this.preset = 'Neutral';
    this.crop = 'Original';
    this.straighten = 0;
    this.media = null;     // {type:'photo'|'video', id, rec, img?, videoEl?}
    this.trim = { in: 0, out: 1 };
    this._playing = false;
    this._noise = this._makeNoise();
    this._buildDOM();
  }

  _makeNoise() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const ctx = c.getContext('2d');
    const d = ctx.createImageData(256, 256);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = 110 + Math.random() * 90;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
    return c;
  }

  _buildDOM() {
    const root = document.getElementById('editor');
    root.innerHTML = `
      <div class="ov-head">
        <h2>🖥 Terranium Studio <span style="font-size:11px;color:var(--dim);letter-spacing:1px">COLOR · TRIM · EXPORT</span></h2>
        <span id="edMediaName" style="color:var(--dim);font-size:12px"></span>
        <button class="xbtn" id="edCompare">Hold: compare</button>
        <button class="xbtn" id="edReset">Reset</button>
        <button class="xbtn accent" id="edClose">Exit studio [Esc]</button>
      </div>
      <div class="ed-body">
        <div class="ed-pool">
          <h4>Media Pool</h4>
          <div id="edPhotos"></div>
          <h4>Clips</h4>
          <div id="edVideos"></div>
          <h4>Projects</h4>
          <div id="edProjects"></div>
        </div>
        <div class="ed-center">
          <div class="ed-viewer" id="edViewer"></div>
          <div class="ed-timeline" id="edTimeline">
            <p style="color:var(--dim);font-size:12px">Select media from the pool. Photos: crop & grade, then export full-resolution.
            Clips: trim in/out, grade, then render out a graded copy.</p>
          </div>
        </div>
        <div class="ed-inspector">
          <h4>Presets</h4>
          <div class="presets" id="edPresets"></div>
          <h4>Color</h4>
          <div id="edSliders"></div>
          <h4 id="edCropH">Crop & Straighten</h4>
          <div class="croprow" id="edCrops"></div>
          <label style="margin-top:8px">Straighten <span id="edStrV">0°</span>
            <input type="range" id="edStraighten" min="-10" max="10" step="0.2" value="0"></label>
          <h4>Export</h4>
          <button class="xbtn accent" id="edExport" style="width:100%">⬇ Export & Download</button>
          <button class="xbtn" id="edSaveCopy" style="width:100%;margin-top:6px">💾 Save copy to gallery</button>
          <button class="xbtn" id="edSaveProject" style="width:100%;margin-top:6px">📌 Save project</button>
        </div>
      </div>`;
    // presets
    const pr = root.querySelector('#edPresets');
    Object.keys(PRESETS).forEach(name => {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => {
        this.preset = name;
        this.grade = { ...DEFAULT_GRADE, ...PRESETS[name] };
        pr.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b));
        this._syncSliders();
        this._render();
        this.game.audio.uiClick();
      };
      pr.appendChild(b);
    });
    // sliders
    const sl = root.querySelector('#edSliders');
    SLIDERS.forEach(([key, label, min, max, step]) => {
      const row = document.createElement('div');
      row.className = 'sl-row';
      row.innerHTML = `<label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" data-k="${key}"><span class="sl-val" data-v="${key}"></span>`;
      sl.appendChild(row);
    });
    sl.addEventListener('input', (e) => {
      const k = e.target.dataset.k;
      if (!k) return;
      this.grade[k] = parseFloat(e.target.value);
      this.preset = 'Custom';
      this._syncSliders();
      this._render();
    });
    // crops
    const cr = root.querySelector('#edCrops');
    Object.keys(CROPS).forEach(name => {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => {
        this.crop = name;
        cr.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b));
        this._render();
      };
      cr.appendChild(b);
    });
    root.querySelector('#edStraighten').oninput = (e) => {
      this.straighten = parseFloat(e.target.value);
      root.querySelector('#edStrV').textContent = this.straighten.toFixed(1) + '°';
      this._render();
    };
    root.querySelector('#edClose').onclick = () => this.close();
    root.querySelector('#edReset').onclick = () => {
      this.grade = { ...DEFAULT_GRADE };
      this.preset = 'Neutral';
      this.straighten = 0;
      root.querySelector('#edStraighten').value = 0;
      root.querySelector('#edStrV').textContent = '0°';
      this._syncSliders();
      this._render();
    };
    const cmpBtn = root.querySelector('#edCompare');
    cmpBtn.onmousedown = () => { this._compare = true; this._render(); };
    cmpBtn.onmouseup = cmpBtn.onmouseleave = () => { this._compare = false; this._render(); };
    root.querySelector('#edExport').onclick = () => this._export(true);
    root.querySelector('#edSaveCopy').onclick = () => this._export(false);
    root.querySelector('#edSaveProject').onclick = () => this._saveProject();
  }

  _syncSliders() {
    const root = document.getElementById('editor');
    root.querySelectorAll('#edSliders input').forEach(inp => {
      const k = inp.dataset.k;
      inp.value = this.grade[k];
    });
    root.querySelectorAll('.sl-val').forEach(v => {
      const k = v.dataset.v;
      const val = this.grade[k];
      v.textContent = (k === 'contrast' ? val.toFixed(2) : (val >= 0 ? '+' : '') + val.toFixed(2));
    });
    root.querySelectorAll('#edPresets button').forEach(b => b.classList.toggle('sel', b.textContent === this.preset));
  }

  async open(mediaId) {
    this.isOpen = true;
    this.game.setUIOpen(true);
    this.game.gear.stopRecording();
    document.getElementById('editor').classList.remove('hidden');
    this.game.ui.toast('Terranium Studio — edit your captures', 2500);
    await this._renderPool();
    if (mediaId) {
      const photos = await this.game.storage.listPhotos();
      const videos = await this.game.storage.listVideos();
      if (photos.some(p => p.id === mediaId)) await this._load('photo', mediaId);
      else if (videos.some(v => v.id === mediaId)) await this._load('video', mediaId);
    }
  }
  close() {
    this.isOpen = false;
    if (this.media && this.media.type === 'video') { this.media.videoEl.pause(); }
    document.getElementById('editor').classList.add('hidden');
    this.game.setUIOpen(false);
  }

  async _renderPool() {
    const game = this.game;
    const ph = document.getElementById('edPhotos');
    const vd = document.getElementById('edVideos');
    const pj = document.getElementById('edProjects');
    ph.innerHTML = ''; vd.innerHTML = ''; pj.innerHTML = '';
    const photos = await game.storage.listPhotos();
    const videos = await game.storage.listVideos();
    const projects = await game.storage.listProjects();
    const item = (parent, thumb, title, sub, sel, onclick) => {
      const d = document.createElement('div');
      d.className = 'pool-item' + (sel ? ' sel' : '');
      d.innerHTML = `${thumb}<div class="pi-txt"><b>${title}</b>${sub}</div>`;
      d.onclick = onclick;
      parent.appendChild(d);
    };
    for (const p of photos) {
      const u = URL.createObjectURL(p.thumb);
      item(ph, `<img src="${u}">`, `${p.meta.focal}mm · ${p.meta.camera}`, `${fmtShutter(p.meta.shutter)} f/${p.meta.aperture} ISO${p.meta.iso}`,
        this.media && this.media.id === p.id, () => this._load('photo', p.id));
    }
    for (const v of videos) {
      const u = v.poster ? URL.createObjectURL(v.poster) : '';
      item(vd, u ? `<img src="${u}">` : '<img style="visibility:hidden">', `${v.meta.tag === 'dvr' ? 'FPV DVR' : 'Cinema'} clip`, `${v.meta.duration.toFixed(1)}s`,
        this.media && this.media.id === v.id, () => this._load('video', v.id));
    }
    for (const pr of projects) {
      const d = document.createElement('div');
      d.className = 'pool-item';
      d.innerHTML = `<div class="pi-txt"><b>📌 ${pr.name || pr.id}</b>${pr.mediaType} · preset ${pr.grade.presetName || 'Custom'}</div>`;
      d.onclick = async () => {
        await this._load(pr.mediaType, pr.mediaId);
        this.grade = { ...DEFAULT_GRADE, ...pr.grade };
        this.preset = pr.grade.presetName || 'Custom';
        this._syncSliders();
        this._render();
      };
      const del = document.createElement('button');
      del.textContent = '✕';
      del.style.cssText = 'background:none;border:none;color:var(--bad);cursor:pointer;font-size:13px';
      del.onclick = async (e) => { e.stopPropagation(); await game.storage.deleteProject(pr.id); this._renderPool(); };
      d.appendChild(del);
      pj.appendChild(d);
    }
    if (!photos.length) ph.innerHTML = '<p style="color:var(--dim);font-size:11px">No photos yet.</p>';
    if (!videos.length) vd.innerHTML = '<p style="color:var(--dim);font-size:11px">No clips yet.</p>';
    if (!projects.length) pj.innerHTML = '<p style="color:var(--dim);font-size:11px">No saved projects.</p>';
  }

  async _load(type, id) {
    const game = this.game;
    const rec = type === 'photo' ? await game.storage.getPhoto(id) : await game.storage.getVideo(id);
    if (!rec) return;
    if (this.media && this.media.type === 'video' && this.media.videoEl) this.media.videoEl.pause();
    if (this.media && this.media.url) URL.revokeObjectURL(this.media.url);
    const url = URL.createObjectURL(rec.blob);
    if (type === 'photo') {
      const img = new Image();
      await new Promise(res => { img.onload = res; img.src = url; });
      this.media = { type, id, rec, img, url };
    } else {
      const videoEl = document.createElement('video');
      videoEl.src = url; videoEl.muted = true; videoEl.loop = true; videoEl.playsInline = true;
      await new Promise(res => { videoEl.onloadedmetadata = res; videoEl.onerror = res; });
      this.media = { type, id, rec, videoEl, url };
      this.trim = { in: 0, out: 1 };
      videoEl.currentTime = 0;
    }
    this._buildTimeline();
    this._renderPool();
    this._render();
    document.getElementById('edMediaName').textContent = (type === 'photo' ? rec.meta.camera : rec.meta.camera) + ' · ' + (rec.meta.season || '');
  }

  _buildTimeline() {
    if (!this.media || this.media.type !== 'video') {
      document.getElementById('edTimeline').innerHTML = '<p style="color:var(--dim);font-size:12px">Select media from the pool.</p>';
      return;
    }
    const tl = document.getElementById('edTimeline');
    tl.innerHTML = `
      <div class="tl-strip" id="tlStrip"></div>
      <div class="tl-row">
        <span>IN <b id="tlIn">0.0s</b></span>
        <input type="range" id="tlInR" min="0" max="0.99" step="0.005" style="flex:1">
        <span>OUT <b id="tlOut">0.0s</b></span>
        <input type="range" id="tlOutR" min="0.01" max="1" step="0.005" style="flex:1">
        <button class="xbtn" id="tlPlay">▶ Play</button>
        <span id="tlDur"></span>
      </div>`;
    const v = this.media.videoEl;
    const dur = v.duration || 1;
    document.getElementById('tlDur').textContent = dur.toFixed(1) + 's source';
    // thumbnails
    const strip = document.getElementById('tlStrip');
    const N = 14;
    for (let i = 0; i < N; i++) {
      const img = document.createElement('img');
      img.className = 'tl-thumb';
      strip.appendChild(img);
      const t = (i + 0.5) / N * dur;
      const draw = () => {
        const c = document.createElement('canvas');
        c.width = 96; c.height = 54;
        try { c.getContext('2d').drawImage(v, 0, 0, 96, 54); img.src = c.toDataURL(); } catch (e) { }
      };
      v.currentTime = t;
      v.onseeked = draw;
      setTimeout(draw, 400);
    }
    const cover = document.createElement('div');
    cover.className = 'tl-cover';
    strip.appendChild(cover);
    const sync = () => {
      document.getElementById('tlInR').value = this.trim.in;
      document.getElementById('tlOutR').value = this.trim.out;
      document.getElementById('tlIn').textContent = (this.trim.in * dur).toFixed(1) + 's';
      document.getElementById('tlOut').textContent = (this.trim.out * dur).toFixed(1) + 's';
      cover.style.left = (this.trim.in * 100) + '%';
      cover.style.width = ((this.trim.out - this.trim.in) * 100) + '%';
    };
    document.getElementById('tlInR').oninput = (e) => { this.trim.in = Math.min(parseFloat(e.target.value), this.trim.out - 0.02); sync(); };
    document.getElementById('tlOutR').oninput = (e) => { this.trim.out = Math.max(parseFloat(e.target.value), this.trim.in + 0.02); sync(); };
    document.getElementById('tlPlay').onclick = () => {
      this._playing = !this._playing;
      document.getElementById('tlPlay').textContent = this._playing ? '⏸ Pause' : '▶ Play';
      if (this._playing) {
        v.currentTime = this.trim.in * dur;
        v.play();
      } else v.pause();
    };
    sync();
  }

  // main preview render
  _render() {
    if (!this.media) return;
    const viewer = document.getElementById('edViewer');
    viewer.innerHTML = '';
    const m = this.media;
    const isPhoto = m.type === 'photo';
    const src = isPhoto ? m.img : m.videoEl;
    const sw = isPhoto ? m.img.naturalWidth : (m.videoEl.videoWidth || 1280);
    const sh = isPhoto ? m.img.naturalHeight : (m.videoEl.videoHeight || 720);
    const cropA = CROPS[this.crop];
    // compute crop rect
    let cx = 0, cy = 0, cw = sw, ch = sh;
    if (cropA) {
      const srcA = sw / sh;
      if (srcA > cropA) { cw = sh * cropA; cx = (sw - cw) / 2; }
      else { ch = sw / cropA; cy = (sh - ch) / 2; }
    }
    const maxW = Math.min(1100, viewer.clientWidth || 1100);
    const scale = Math.min(maxW / cw, 520 / ch, 1);
    const W = Math.max(2, Math.round(cw * scale)), H = Math.max(2, Math.round(ch * scale));
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const grade = this._compare ? DEFAULT_GRADE : this.grade;
    // draw with straighten rotation
    ctx.save();
    if (this.straighten !== 0 && isPhoto) {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(this.straighten * Math.PI / 180);
      const diag = Math.hypot(W, H);
      ctx.drawImage(src, cx, cy, cw, ch, -diag / 2, -diag / 2 * (H / W), diag, diag * (H / W));
      ctx.restore();
      ctx.save(); // (graded region approximates)
    } else {
      ctx.drawImage(src, cx, cy, cw, ch, 0, 0, W, H);
    }
    ctx.restore();
    if (!this._compare) {
      const imgData = ctx.getImageData(0, 0, W, H);
      gradePixels(imgData, grade);
      ctx.putImageData(imgData, 0, 0);
      // vignette
      if (grade.vignette > 0.01) {
        const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.hypot(W, H) * 0.62);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${grade.vignette})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      // grain
      if (grade.grain > 0.01) {
        ctx.globalCompositeOperation = 'overlay';
        ctx.globalAlpha = grade.grain * 0.5;
        for (let y = 0; y < H; y += 256) for (let x = 0; x < W; x += 256) ctx.drawImage(this._noise, x, y);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    viewer.appendChild(canvas);
  }

  async _renderTick() {
    if (!this.isOpen) return;
    if (this.media && this.media.type === 'video' && this._playing) {
      const v = this.media.videoEl;
      const dur = v.duration || 1;
      if (v.currentTime >= this.trim.out * dur || v.currentTime < this.trim.in * dur - 0.1) {
        v.currentTime = this.trim.in * dur;
      }
      this._render();
    }
  }

  async _export(downloadIt) {
    const game = this.game;
    if (!this.media) { game.ui.toast('Select media first'); return; }
    const m = this.media;
    game.ui.toast('⏳ Rendering full resolution…', 60000);
    await new Promise(r => setTimeout(r, 50));
    try {
      if (m.type === 'photo') {
        const img = m.img;
        const sw = img.naturalWidth, sh = img.naturalHeight;
        const cropA = CROPS[this.crop];
        let cx = 0, cy = 0, cw = sw, ch = sh;
        if (cropA) {
          const srcA = sw / sh;
          if (srcA > cropA) { cw = sh * cropA; cx = (sw - cw) / 2; }
          else { ch = sw / cropA; cy = (sh - ch) / 2; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(cw); canvas.height = Math.round(ch);
        const ctx = canvas.getContext('2d');
        ctx.save();
        if (this.straighten !== 0) {
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate(this.straighten * Math.PI / 180);
          const diag = Math.hypot(canvas.width, canvas.height);
          ctx.drawImage(img, cx, cy, cw, ch, -diag / 2, -diag / 2 * (canvas.height / canvas.width), diag, diag * (canvas.height / canvas.width));
        } else {
          ctx.drawImage(img, cx, cy, cw, ch, 0, 0, canvas.width, canvas.height);
        }
        ctx.restore();
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        gradePixels(imgData, this.grade);
        ctx.putImageData(imgData, 0, 0);
        if (this.grade.vignette > 0.01) {
          const g = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, Math.min(canvas.width, canvas.height) * 0.45, canvas.width / 2, canvas.height / 2, Math.hypot(canvas.width, canvas.height) * 0.62);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(1, `rgba(0,0,0,${this.grade.vignette})`);
          ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        if (this.grade.grain > 0.01) {
          ctx.globalCompositeOperation = 'overlay';
          ctx.globalAlpha = this.grade.grain * 0.5;
          for (let y = 0; y < canvas.height; y += 256) for (let x = 0; x < canvas.width; x += 256) ctx.drawImage(this._noise, x, y);
          ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        }
        const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.94));
        const meta = { ...m.rec.meta, taken: Date.now(), edited: true, grade: { ...this.grade } };
        await game.storage.putPhoto({ blob, thumb: blob, meta });
        if (downloadIt) download(blob, `terrarium-edit-${Date.now()}.jpg`);
        game.ui.toast('✅ Graded photo saved to gallery' + (downloadIt ? ' & downloaded' : ''), 3500);
      } else {
        await this._exportVideo(downloadIt);
      }
      this._renderPool();
    } catch (err) {
      console.error(err);
      game.ui.toast('Export failed: ' + err.message, 5000);
    }
  }

  _exportVideo(downloadIt) {
    return new Promise(async (resolve) => {
      const game = this.game;
      const v = this.media.videoEl;
      const dur = (v.duration || 1) * (this.trim.out - this.trim.in);
      const vw = Math.min(1280, v.videoWidth || 1280);
      const vh = Math.round(vw * (v.videoHeight || 720) / (v.videoWidth || 1280));
      const canvas = document.createElement('canvas');
      canvas.width = vw; canvas.height = vh;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(30);
      const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const mimeType = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12e6 });
      const chunks = [];
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        const meta = { ...this.media.rec.meta, edited: true, duration: dur, grade: { ...this.grade } };
        await game.storage.putVideo({ blob, poster: this.media.rec.poster, meta });
        if (downloadIt) download(blob, `terranium-edit-${Date.now()}.webm`);
        game.ui.toast(`✅ Graded clip rendered (${dur.toFixed(1)}s)`, 4000);
        resolve();
      };
      v.pause();
      v.currentTime = this.trim.in * (v.duration || 1);
      await new Promise(r => setTimeout(r, 120));
      const startT = v.currentTime;
      rec.start(250);
      v.play();
      const tick = () => {
        if (v.currentTime >= this.trim.out * (v.duration || 1) || v.ended) {
          v.pause();
          rec.stop();
          return;
        }
        ctx.drawImage(v, 0, 0, vw, vh);
        const imgData = ctx.getImageData(0, 0, vw, vh);
        gradePixels(imgData, this.grade);
        ctx.putImageData(imgData, 0, 0);
        if (this.grade.vignette > 0.01) {
          const g = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.45, vw / 2, vh / 2, Math.hypot(vw, vh) * 0.62);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(1, `rgba(0,0,0,${this.grade.vignette})`);
          ctx.fillStyle = g; ctx.fillRect(0, 0, vw, vh);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  async _saveProject() {
    if (!this.media) { this.game.ui.toast('Select media first'); return; }
    await this.game.storage.putProject({
      id: 'prj-' + this.media.id,
      name: (this.media.rec.meta.camera || 'clip') + ' · ' + this.preset,
      mediaId: this.media.id,
      mediaType: this.media.type,
      grade: { ...this.grade, presetName: this.preset },
      crop: this.crop, straighten: this.straighten,
      trim: { ...this.trim },
      saved: Date.now()
    });
    this.game.ui.toast('📌 Project saved', 2200);
    this._renderPool();
  }
}
