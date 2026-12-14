// wildlife.js — lifelike animals: deer, flocking birds, ducks, butterflies
import * as THREE from 'three';
import { clamp, lerp, TAU, mulberry32 } from './utils.js';
import { terrainHeight, WATER_Y, LAKE, HOME } from './world.js';

export class Wildlife {
  constructor(game) {
    this.game = game;
    this.animals = [];   // {group, pos, vel, species, size, ...state}
    const rng = mulberry32(90210);
    this._rng = rng;
    this._buildDeer(rng);
    this._buildBirds(rng);
    this._buildDucks(rng);
    this._butterflies = null;
    this._buildButterflies(rng);
    this._quackT = 4;
    this._splashT = 8;
  }

  _mesh(mat, geo, x, y, z, group) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = true;
    group.add(m); return m;
  }

  _buildDeer(rng) {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8a6242, roughness: 1 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xc9ae8e, roughness: 1 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 });
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      const buck = rng() > 0.5;
      this._mesh(bodyMat, new THREE.CapsuleGeometry(0.34, 0.85, 4, 8), 0, 1.05, 0, g).rotation.z = Math.PI / 2;
      this._mesh(bellyMat, new THREE.SphereGeometry(0.3, 8, 6), 0, 0.85, 0.05, g);
      const neck = this._mesh(bodyMat, new THREE.CylinderGeometry(0.11, 0.16, 0.7, 6), 0, 1.45, 0.5, g);
      neck.rotation.x = 0.5;
      this._mesh(bodyMat, new THREE.CapsuleGeometry(0.12, 0.22, 4, 6), 0, 1.72, 0.72, g).rotation.x = 1.1;
      this._mesh(darkMat, new THREE.SphereGeometry(0.05, 6, 4), 0, 1.74, 0.95, g);
      this._mesh(darkMat, new THREE.ConeGeometry(0.03, 0.1, 4), 0.03, 1.9, 0.66, g).rotation.x = 0.4;
      this._mesh(darkMat, new THREE.ConeGeometry(0.03, 0.1, 4), -0.03, 1.9, 0.66, g).rotation.x = 0.4;
      if (buck) for (const s of [-1, 1]) {
        const a = this._mesh(darkMat, new THREE.ConeGeometry(0.03, 0.5, 4), s * 0.1, 2.05, 0.68, g);
        a.rotation.set(0.5, 0, s * 0.9);
        const a2 = this._mesh(darkMat, new THREE.ConeGeometry(0.025, 0.3, 4), s * 0.22, 2.15, 0.68, g);
        a2.rotation.set(-0.4, 0, s * 1.4);
      }
      this._mesh(bellyMat, new THREE.SphereGeometry(0.09, 6, 4), 0, 1.35, -0.55, g); // tail
      const legs = [];
      for (const [lx, lz] of [[-0.22, 0.42], [0.22, 0.42], [-0.22, -0.42], [0.22, -0.42]]) {
        const leg = this._mesh(darkMat, new THREE.CylinderGeometry(0.045, 0.06, 0.95, 5), lx, 0.48, lz, g);
        legs.push(leg);
      }
      // spawn in forest / meadow edges
      let x, z, tries = 0;
      do {
        x = (rng() - 0.5) * 700; z = (rng() - 0.5) * 700; tries++;
      } while (tries < 50 && (terrainHeight(x, z) < WATER_Y + 2 || Math.hypot(x - HOME.x, z - HOME.z) < 70));
      g.position.set(x, terrainHeight(x, z), z);
      this.game.scene.add(g);
      this.animals.push({
        group: g, legs, neck, species: buck ? 'Buck' : 'Doe', label: buck ? 'Buck (deer)' : 'Doe (deer)',
        pos: g.position, vel: new THREE.Vector3(), state: 'graze', stateT: rng() * 6, heading: rng() * TAU, speed: 0, phase: rng() * 10
      });
    }
  }

  _buildBirds(rng) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x2e2e38, roughness: 0.9, side: THREE.DoubleSide });
    const flocks = [];
    for (let f = 0; f < 2; f++) {
      const birds = [];
      const group = new THREE.Group();
      this.game.scene.add(group);
      for (let i = 0; i < 11; i++) {
        const b = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.3, 3, 6), mat);
        body.rotation.z = Math.PI / 2; b.add(body);
        const wingGeo = new THREE.PlaneGeometry(0.7, 0.26);
        const wL = new THREE.Mesh(wingGeo, mat); wL.position.x = -0.36; b.add(wL);
        const wR = new THREE.Mesh(wingGeo, mat); wR.position.x = 0.36; b.add(wR);
        group.add(b);
        birds.push({ obj: b, wL, wR, vel: new THREE.Vector3(), phase: rng() * 10 });
      }
      const center = new THREE.Vector3((rng() - 0.5) * 500, 45 + rng() * 30, (rng() - 0.5) * 500);
      flocks.push({ birds, center, angle: rng() * TAU, radius: 120 + rng() * 120, speed: 10 + rng() * 5, species: f ? 'Goose flock' : 'Songbird flock' });
    }
    this.flocks = flocks;
  }

  _buildDucks(rng) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x2e5a3e, roughness: 1 });
    const beakMat = new THREE.MeshStandardMaterial({ color: 0xd8a03a, roughness: 1 });
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.3, 4, 8), mat);
      body.rotation.z = Math.PI / 2; body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), headMat);
      head.position.set(0.3, 0.16, 0); g.add(head);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 4), beakMat);
      beak.position.set(0.42, 0.14, 0); beak.rotation.z = -Math.PI / 2; g.add(beak);
      const a = rng() * TAU, r = rng() * LAKE.r * 0.5;
      g.position.set(LAKE.x + Math.cos(a) * r, WATER_Y + 0.05, LAKE.z + Math.sin(a) * r);
      this.game.scene.add(g);
      this.animals.push({
        group: g, species: 'Mallard', label: 'Mallard (duck)', pos: g.position, vel: new THREE.Vector3(),
        heading: rng() * TAU, speed: 0.4, turnT: rng() * 5, phase: rng() * 10, isDuck: true
      });
    }
  }

  _buildButterflies(rng) {
    const colors = [0xf2a0c0, 0xf0e070, 0x9ac8f0, 0xf09060];
    const group = new THREE.Group();
    const list = [];
    for (let i = 0; i < 26; i++) {
      const b = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: colors[(rng() * colors.length) | 0], side: THREE.DoubleSide });
      const wL = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.12), mat); wL.position.x = -0.08; b.add(wL);
      const wR = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.12), mat); wR.position.x = 0.08; b.add(wR);
      const a = rng() * TAU, r = rng() * 110;
      const x = HOME.x + Math.cos(a) * r, z = HOME.z + Math.sin(a) * r;
      b.position.set(x, terrainHeight(x, z) + 0.6 + rng() * 1.4, z);
      group.add(b);
      list.push({ obj: b, wL, wR, seed: rng() * 100, base: b.position.clone() });
    }
    this.game.scene.add(group);
    this._butterflies = { group, list };
  }

  update(dt) {
    const t = performance.now() / 1000;
    const player = this.game.player ? this.game.player.position : null;
    const season = this.game.world.season;

    // --- deer
    for (const a of this.animals) {
      if (a.isDuck) { this._updateDuck(a, dt, t); continue; }
      a.stateT -= dt;
      const distP = player ? a.pos.distanceTo(player) : 999;
      if (distP < 22 && a.state !== 'flee') { a.state = 'flee'; a.stateT = 4 + Math.random() * 3; }
      if (a.stateT <= 0) {
        if (a.state === 'flee') a.state = 'walk';
        else a.state = a.state === 'graze' ? 'walk' : 'graze';
        a.stateT = 3 + Math.random() * 6;
        if (a.state === 'walk') a.heading += (Math.random() - 0.5) * 2.4;
      }
      let target = 0;
      if (a.state === 'walk') target = 1.4;
      if (a.state === 'flee') { target = 7.5; a.heading = Math.atan2(a.pos.x - player.x, a.pos.z - player.z) + Math.sin(t * 2 + a.phase) * 0.3; }
      a.speed = lerp(a.speed, target, 1 - Math.exp(-dt * 3));
      const dir = new THREE.Vector3(Math.sin(a.heading), 0, Math.cos(a.heading));
      a.pos.addScaledVector(dir, a.speed * dt);
      const gh = terrainHeight(a.pos.x, a.pos.z);
      if (gh < WATER_Y + 1.0) { a.heading += Math.PI / 2; a.pos.addScaledVector(dir, -a.speed * dt * 2); }
      a.pos.y = gh;
      a.group.rotation.y = a.heading;
      // animate
      const gait = a.speed * 2.2 + (a.state === 'graze' ? 0 : 0);
      a.legs.forEach((leg, i) => { leg.rotation.x = Math.sin(t * gait + i * Math.PI / 2) * clamp(a.speed * 0.22, 0, 0.6); });
      const graze = a.state === 'graze';
      a.neck.rotation.x = lerp(a.neck.rotation.x, graze ? 1.5 : 0.5, 1 - Math.exp(-dt * 2));
      a.group.position.y = gh + (a.speed > 3 ? Math.abs(Math.sin(t * gait * 2)) * 0.12 : 0);
    }

    // --- bird flocks (boids-lite circling)
    for (const f of this.flocks) {
      f.angle += dt * f.speed / f.radius;
      const cx = Math.cos(f.angle) * f.radius, cz = Math.sin(f.angle) * f.radius;
      f.center.set(cx, Math.max(terrainHeight(cx, cz), WATER_Y) + 50 + Math.sin(t * 0.2) * 12, cz);
      f.birds.forEach((b, i) => {
        const off = new THREE.Vector3(Math.sin(i * 2.4 + t * 0.7) * 14, Math.sin(i * 1.7 + t * 0.9) * 5, Math.cos(i * 2.1 + t * 0.5) * 14);
        const target = f.center.clone().add(off);
        b.vel.lerp(target.sub(b.obj.position).multiplyScalar(0.5), 1 - Math.exp(-dt * 1.5));
        if (b.vel.length() > 16) b.vel.setLength(16);
        b.obj.position.addScaledVector(b.vel, dt);
        b.obj.lookAt(b.obj.position.clone().add(b.vel));
        const flap = Math.sin(t * 9 + b.phase);
        b.wL.rotation.y = flap * 0.9; b.wR.rotation.y = -flap * 0.9;
        b.wL.rotation.z = flap * 0.4; b.wR.rotation.z = -flap * 0.4;
      });
    }

    // --- butterflies
    if (this._butterflies) {
      const show = (season === 'Spring' || season === 'Summer') && this.game.world.weatherParams.rain < 0.3;
      this._butterflies.group.visible = show;
      if (show) for (const b of this._butterflies.list) {
        b.obj.position.x = b.base.x + Math.sin(t * 0.5 + b.seed) * 4 + Math.sin(t * 1.3 + b.seed * 2) * 1.2;
        b.obj.position.z = b.base.z + Math.cos(t * 0.4 + b.seed * 1.5) * 4;
        b.obj.position.y = b.base.y + Math.sin(t * 1.1 + b.seed * 3) * 0.5;
        b.obj.rotation.y = t * 0.5 + b.seed;
        const flap = Math.sin(t * 18 + b.seed * 10);
        b.wL.rotation.y = flap * 1.1; b.wR.rotation.y = -flap * 1.1;
      }
    }

    // --- ambient sounds
    this._quackT -= dt;
    if (this._quackT <= 0) { this._quackT = 6 + Math.random() * 10; this.game.audio.quack(); }
    this._splashT -= dt;
    if (this._splashT <= 0) {
      this._splashT = 10 + Math.random() * 18;
      if (this.game.world.weatherParams.rain < 0.4) this.game.audio.splash();
    }
  }

  _updateDuck(a, dt, t) {
    a.turnT -= dt;
    if (a.turnT <= 0) { a.turnT = 3 + Math.random() * 6; a.heading += (Math.random() - 0.5) * 1.6; }
    const nx = a.pos.x + Math.sin(a.heading) * a.speed * dt;
    const nz = a.pos.z + Math.cos(a.heading) * a.speed * dt;
    if (Math.hypot(nx - LAKE.x, nz - LAKE.z) < LAKE.r * 0.75) { a.pos.x = nx; a.pos.z = nz; }
    else a.heading += 1.2;
    a.pos.y = WATER_Y + 0.05 + Math.sin(t * 1.4 + a.phase) * 0.04;
    a.group.rotation.y = a.heading;
    a.group.rotation.z = Math.sin(t * 1.8 + a.phase) * 0.05;
  }

  // returns [{species, dist}] of animals visible in given camera
  scanForPhoto(camera) {
    const found = [];
    const v = new THREE.Vector3();
    for (const a of this.animals) {
      v.copy(a.pos).sub(camera.position);
      const dist = v.length();
      if (dist > 260) continue;
      v.normalize().applyQuaternion(camera.quaternion.clone().invert());
      if (v.z < 0 && Math.abs(v.x) < 0.55 && Math.abs(v.y) < 0.45) {
        found.push({ species: a.label, dist: Math.round(dist) });
      }
    }
    // flocks
    for (const f of this.flocks) {
      v.copy(f.center).sub(camera.position);
      const dist = v.length();
      if (dist < 400) {
        v.normalize().applyQuaternion(camera.quaternion.clone().invert());
        if (v.z < 0 && Math.abs(v.x) < 0.7 && Math.abs(v.y) < 0.5) found.push({ species: f.species, dist: Math.round(dist) });
      }
    }
    return found;
  }
}
