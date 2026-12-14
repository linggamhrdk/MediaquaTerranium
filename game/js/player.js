// player.js — first person controller: walk/run/jump/swim, flashlight, interactions
import * as THREE from 'three';
import { clamp, lerp } from './utils.js';
import { terrainHeight, WATER_Y } from './world.js';

export class Player {
  constructor(game) {
    this.game = game;
    this.position = new THREE.Vector3(36, 6, 75);
    this.velocity = new THREE.Vector3();
    this.yaw = 0; // facing -z (toward home from the south path)
    this.pitch = 0;
    this.onGround = false;
    this.swimming = false;
    this.eyeHeight = 1.68;
    this.walkSpeed = 4.6;
    this.runSpeed = 8.2;
    this.stepPhase = 0;
    this._lookDrag = false;
    this.placeMode = null; // 'tent' | 'campfire'
    this._aimPoint = new THREE.Vector3();
  }

  get lookDir() {
    return new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }

  onMouseMove(dx, dy) {
    const s = 0.0021 * this.game.settings.sensitivity;
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s, -1.45, 1.45);
    if (this.game.settings.invertY) this.pitch = clamp(this.pitch + dy * s * 2, -1.45, 1.45);
  }

  update(dt) {
    const game = this.game;
    const input = game.input;
    // look handled by input events → yaw/pitch
    const canMove = !game.uiOpen && game.started;
    const gh = game.world.groundHeight(this.position.x, this.position.z);
    const terrainOnly = terrainHeight(this.position.x, this.position.z);
    this.swimming = terrainOnly < WATER_Y - 1.1 && this.position.y < WATER_Y + 0.4;

    // movement input
    const f = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const s = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    const running = input.down('ShiftLeft') || input.down('ShiftRight');
    const speed = this.swimming ? 2.2 : (running ? this.runSpeed : this.walkSpeed);
    const dir = new THREE.Vector3();
    if (canMove && (f || s)) {
      const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
      // forward = (-sinY, 0, -cosY), right = (cosY, 0, -sinY)
      dir.set(-sinY * f + cosY * s, 0, -cosY * f - sinY * s).normalize();
    }
    const target = dir.multiplyScalar(speed);
    this.velocity.x = lerp(this.velocity.x, target.x, 1 - Math.exp(-dt * (this.onGround ? 11 : 3.5)));
    this.velocity.z = lerp(this.velocity.z, target.z, 1 - Math.exp(-dt * (this.onGround ? 11 : 3.5)));

    // gravity (Earth: 9.81 m/s²)
    if (this.swimming) {
      this.velocity.y = lerp(this.velocity.y, input.down('Space') ? 2.0 : (input.down('ControlLeft') ? -2.0 : Math.sin(performance.now() / 700) * 0.15), 1 - Math.exp(-dt * 4));
    } else {
      this.velocity.y -= 9.81 * dt;
      if (canMove && input.down('Space') && this.onGround) { this.velocity.y = 5.4; this.onGround = false; }
    }

    // integrate
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.position.y += this.velocity.y * dt;

    // world collisions (walls)
    this._collide();

    // ground
    const gh2 = game.world.groundHeight(this.position.x, this.position.z);
    if (this.swimming) {
      const eye = Math.max(gh2 + 0.4, WATER_Y + 0.35);
      this.position.y = lerp(this.position.y, eye, 1 - Math.exp(-dt * 6));
      this.onGround = false;
    } else if (this.position.y <= gh2 + this.eyeHeight) {
      // step up / land
      if (this.velocity.y < -12) game.audio.footstep(true);
      this.position.y = gh2 + this.eyeHeight;
      this.velocity.y = 0;
      this.onGround = true;
    } else this.onGround = false;

    // footsteps
    if (this.onGround && (Math.abs(this.velocity.x) + Math.abs(this.velocity.z)) > 1) {
      this.stepPhase += dt * (running ? 9 : 5.2);
      if (this.stepPhase > 1) { this.stepPhase = 0; game.audio.footstep(running); }
    }

    // tree collision
    for (const t of game.world.treeColliders) {
      const dx = this.position.x - t.x, dz = this.position.z - t.z;
      const d = Math.hypot(dx, dz);
      if (d < t.r + 0.35 && d > 0.001) {
        const push = (t.r + 0.35 - d) / d;
        this.position.x += dx * push; this.position.z += dz * push;
      }
    }

    // placement aiming
    if (this.placeMode) {
      const dir3 = this.lookDir;
      let best = null;
      for (let d = 2; d < 26; d += 0.8) {
        const px = this.position.x + dir3.x * d, py = this.position.y + dir3.y * d, pz = this.position.z + dir3.z * d;
        const th = terrainHeight(px, pz);
        if (py <= th) { best = new THREE.Vector3(px, th, pz); break; }
      }
      if (best) this._aimPoint.copy(best);
      game.world.updatePlace(this._aimPoint);
    }

    // flashlight follows camera
    if (game.flashlight) {
      game.flashlight.position.copy(this.position);
      const ld = this.lookDir;
      game.flashlight.target.position.copy(this.position).addScaledVector(ld, 10);
      game.flashlight.target.updateMatrixWorld();
    }
  }

  _collide() {
    const w = this.game.world;
    const p = this.position;
    for (const c of w.colliders) {
      if (p.y > c.maxy || p.y < c.miny) continue;
      const cx = clamp(p.x, c.minx, c.maxx), cz = clamp(p.z, c.minz, c.maxz);
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.42 * 0.42) {
        if (d2 > 0.000001) {
          const d = Math.sqrt(d2), push = (0.42 - d) / d;
          p.x += dx * push; p.z += dz * push;
        } else {
          // inside box: push out along smallest axis
          const l = p.x - c.minx, r = c.maxx - p.x, b = p.z - c.minz, t = c.maxz - p.z;
          const m = Math.min(l, r, b, t);
          if (m === l) p.x = c.minx - 0.42; else if (m === r) p.x = c.maxx + 0.42;
          else if (m === b) p.z = c.minz - 0.42; else p.z = c.maxz + 0.42;
        }
      }
    }
  }

  nearestInteractable() {
    const w = this.game.world;
    let best = null, bestD = 999;
    for (const it of w.interactables) {
      const d = it.pos.distanceTo(this.position);
      if (d < it.r && d < bestD) { best = it; bestD = d; }
    }
    if (this.game.drone && this.game.drone.deployed) {
      const d = this.game.drone.group.position.distanceTo(this.position);
      if (d < 2.5 && d < bestD) { best = { pos: this.game.drone.group.position, r: 2.5, label: 'Fly drone [FPV]', action: (game) => game.drone.enterFPV() }; bestD = d; }
    }
    return best;
  }
}
