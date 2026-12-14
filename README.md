# 🌄 Mediaqua Terranium

**One world. Three lenses.** — A photography · FPV drone · cinematography simulator in a single living landscape. Runs entirely in your browser (WebGL2, no build step, no assets to download — everything is procedural).

```bash
npm start        # serves the game at http://localhost:3000
```
Or serve the `game/` folder with any static file server.

---

## 📷 Photography Simulator
- **Real exposure triangle** — aperture, shutter speed (30s–1/8000s), ISO (100–102400). The live viewfinder is WYSIWYG: what you see is what the sensor gets.
- **Full-frame & medium-format bodies** — *Aurora X1* (24MP), *Nova R* (61MP medium format), *AstroPad 30* (cooled astro camera with clean high-ISO).
- **9 lenses** — 14/24/35/50/85/100/200mm primes + 24-70 & 70-200 zooms, each with real depth-of-field.
- **True optical bokeh** — thin-lens circle-of-confusion depth-of-field pass. f/1.2 melts backgrounds, f/16 keeps mountains crisp. Hyperfocal DoF bounds shown in the viewfinder.
- **Live histogram** with highlight/shadow clipping warnings, EV meter, focus peaking reticle, autofocus (right-click).
- **Astrophotography** — procedural Milky Way, twinkling stars, moonlight. Long exposures on a tripod actually gather light (5760·L·ISO·t/N² exposure model).
- **Sensor-realistic capture** — photos render at your camera's resolution (up to full sensor) and are saved locally with full EXIF-style metadata (lens, settings, season, weather, GPS-ish location, wildlife spotted).

## 🛸 FPV Drone Simulator
- **Three airframes** — Scout Cine 4K (GPS-stabilized), Racer X 5" (4:1 thrust-to-weight acro rocket), Liftr 7 Heavy (cinema lifter).
- **Real quad physics** — Earth gravity (9.81 m/s²), thrust along the attitude vector, quadratic air drag, wind force, mass & thrust-to-weight ratios, battery drain with voltage sag.
- **ANGLE and ACRO flight modes**, adjustable camera tilt (0–70°), 105–145° FOV analog feel.
- **Analog FPV feed** — barrel distortion, scanlines, noise, RSSI static that grows with range.
- **DVR recording**, Return-To-Home autopilot, crash damage & recovery, tree/terrain collisions.
- Hover-GPS hold when you step away; press **X** near the landed drone to pack it up.

## 🎬 Cinematography Simulator
- Cine VX-9 camera with 24/30/60p, 180° shutter, ND filter bank (auto-compensating), gimbal vs. handheld "natural movement" sway.
- **Records real video** of your framed shots (WebM via MediaRecorder).
- Interchangeable cinema lenses with real FOV and shallow-focus rendering.

## 🖥 The Cozy Home & Editing Studio
- A nostalgic cabin: bed (sleep to morning), wood stove, warm lamps, gear shelf & charging station, and a desk PC.
- **Terranium Studio** (at the PC) — a DaVinci-style editing suite:
  - Media pool of all your photos & clips (persisted in IndexedDB)
  - Color page: exposure, contrast, saturation, temperature, tint, highlights, shadows, fade, vignette, film grain
  - 9 look presets (Teal & Orange, Golden Hour, Noir, Portra, Astro Boost…)
  - Crop (6 aspect ratios) + straighten
  - Clip trim (in/out) with thumbnail timeline
  - **Full-resolution export & download**, save graded copies back to the gallery, save/load projects

## 🏞 The Living World
- Expansive procedural landscape: meadows, forest, a lake with **real-time reflections**, mountain ring, overlook hill, standing stones, dock, drifting hot air balloon.
- **Dynamic time of day** (20-minute days) — sunrise glow, golden hour, blue hour, starry nights.
- **Four seasons** (advance every 3 slept days, or set them in the Director panel) — spring petals & flowers, summer fireflies, autumn leaves, winter snow.
- **Dynamic weather** — clear, partly cloudy, overcast, fog, rain, thunderstorms with lightning (season-weighted probabilities, smooth transitions).
- **Lifelike wildlife** — deer that graze and flee, flocking birds, mallards on the lake, butterflies; photos auto-tag the species you capture.
- **Wind** that sways trees & grass, pushes the drone, and sings in the audio engine.
- **Procedural soundscape** — wind, rain, crickets, birdsong, thunder, campfire crackle, footsteps, drone motors with distance falloff, shutter clicks.

## 🎒 Camping & Gear
- Gear bag (**G**): swap cameras, lenses, drone airframes; flashlight, tripod, tent, campfire kit, spare drone batteries.
- Pitch a tent & light a campfire anywhere; sleep under the stars (or in your bed) to skip to dawn.
- Swim in the lake. Follow the lantern path home.

## ⌨ Controls
| Input | Action |
|---|---|
| **WASD / Shift / Space** | Move / run / jump (swim in water) |
| **Mouse** | Look (click to lock pointer; drag fallback supported) |
| **1 / 2 / 3 / 4** | Walk / photo camera / cinema camera / FPV drone |
| **Scroll / Q·E** | Zoom lens / focus near–far |
| **Z·X / C·V / B·N** | Aperture / shutter (photo) or fps & ND (video) / ISO |
| **Left click / Right click** | Shoot photo / autofocus |
| **R / T / O** | Record video · tripod · auto-exposure |
| **F / G / P** | Flashlight · gear bag · gallery |
| **E** | Interact (sleep, PC, gear station, tent, fire, drone) |
| **W/S · A/D · Mouse** (FPV) | Throttle · yaw · pitch/roll stick |
| **M / H / Scroll** (FPV) | Angle/Acro · return home · camera tilt |
| **Esc** | Pause / Director panel (time, season, weather) |

## 🛠 Tech notes
- three.js (vendored in `game/lib/`), custom HDR post-pipeline (HalfFloat targets → thin-lens bokeh pass → ACES tonemap + film grade), planar reflections (adapted from three's Reflector), GPU particle weather, procedural audio synthesis.
- Captures persist in **IndexedDB**; settings in localStorage. Photos/clips can be downloaded anytime.
- Test suite: `node smoke-test.js`, `node test-gameplay.js` (need `npm i` dev deps + a chromium; the game itself needs none of them).

---
*Mediaqua Terranium — shoot it, fly it, film it.* 📸🛸🎬
