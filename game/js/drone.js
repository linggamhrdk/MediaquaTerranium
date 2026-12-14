// drone.js — FPV quadcopter simulator: thrust, drag, wind, battery, angle/acro modes, RTH
import * as THREE from 'three';
import { clamp, lerp, damp } from './utils.js';
import { terrainHeight, WATER_Y } from './world.js';

export const DRONES = [
  { id: 'scout', name: 'Scout Cine 4K', mass: 0.9, thrust: 20, drag: 0.38, batterySec: 1500, fov: 120, tilt: 20, stabilized: true, desc: 'Smooth GPS-stabilized camera drone. 25 min flight.' },
  { id: 'racer', name: 'Racer X 5"', mass: 0.62, thrust: 28, drag: 0.2, batterySec: 420, fov: 145, tilt: 38, stabilized: false, desc: 'Featherweight acro rocket. 4:1 thrust-to-weight.' },
  { id: 'liftr', name: 'Liftr 7 Heavy', mass: 1.7, thrust: 34, drag: 0.55, batterySec: 2400, fov: 105, tilt: 12, stabilized: true, desc: 'Heavy-lift cinema platform. Steady in wind.' }
];

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

export class Drone {
  constructor(game) {
    this.game = game;
    this.variantIdx = 0;
    this.deployed = false;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3();
    this.throttle = 0;
    this.stick = { x: 0, y: 0 };     // roll(x) pitch(y)
    this.yawStick = 0;
    this.acro = false;
    this.battery = 1;
    this.damage = 0;
    this.camTilt = DRONES[0].tilt;
    this.armed = false;
    this.rth = false;
    this.homePoint = new THREE.Vector3();
    this._buildMesh();
    this.rpm = 0;
  }
  variant() { return DRONES[this.variantIdx]; }

  _buildMesh() {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c1f26, roughness: 0.5, metalness: 0.4 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xd8442e, roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.34), dark);
    g.add(body);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.07, 0.2), accent);
    top.position.y = 0.07; g.add(top);
    // camera pod
    const cam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.1), dark);
    cam.position.set(0, 0.02, 0.2); g.add(cam);
    this.lensMat = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.2 });
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 8), this.lensMat);
    lens.rotation.x = Math.PI / 2; lens.position.set(0, 0.02, 0.26); g.add(lens);
    // arms + props
    this.props = [];
    for (const [ax, az] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.05), dark);
      arm.position.set(ax * 0.15, 0, az * 0.15);
      arm.rotation.y = Math.atan2(az, ax); g.add(arm);
      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.04, 8), accent);
      motor.position.set(ax * 0.28, 0.02, az * 0.28); g.add(motor);
      const prop = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.008, 0.03), new THREE.MeshStandardMaterial({ color: 0x2a2d33, transparent: true, opacity: 0.85 }));
      prop.position.set(ax * 0.28, 0.05, az * 0.28); g.add(prop);
      this.props.push(prop);
    }
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0xff4020 });
    for (const s of [-1, 1]) {
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 4), this.ledMat);
      led.position.set(s * 0.17, 0, -0.17); g.add(led);
    }
    g.traverse(m => { if (m.isMesh) m.castShadow = true; });
    g.visible = false;
    this.group = g;
    this.game.scene.add(g);
  }

  deploy() {
    if (this.deployed) return;
    const game = this.game;
    const dir = new THREE.Vector3();
    game.camera.getWorldDirection(dir);
    const p = game.player.position.clone().addScaledVector(dir.setY(0).normalize(), 2.5);
    const gh = game.world.groundHeight(p.x, p.z);
    this.pos.set(p.x, Math.max(gh, WATER_Y + 0.5) + 0.25, p.z);
    this.vel.set(0, 0, 0);
    this.quat.identity();
    this.angVel.set(0, 0, 0);
    this.throttle = 0;
    this.stick.x = this.stick.y = 0;
    this.camTilt = this.variant().tilt;
    this.armed = true;
    this.rth = false;
    this.homePoint.copy(this.pos);
    this.deployed = true;
    this.group.visible = true;
    this.group.position.copy(this.pos);
    game.ui.toast(`🛸 ${this.variant().name} deployed — FPV live [4]`, 3000);
  }
  enterFPV() {
    if (!this.deployed) this.deploy();
    this.game.setMode('drone');
  }
  retract() {
    this.deployed = false;
    this.group.visible = false;
    if (this.game.mode === 'drone') this.game.setMode('walk');
    this.game.ui.toast('Drone packed into gear bag', 2500);
  }

  // ------------------------------------------------------------- physics
  update(dt) {
    if (!this.deployed) return;
    const game = this.game;
    const v = this.variant();
    const inFPV = game.mode === 'drone';

    // battery
    const drain = (0.12 + this.throttle * 0.88) / v.batterySec;
    const oldB = this.battery;
    this.battery = Math.max(0, this.battery - drain * dt);
    if (oldB > 0.15 && this.battery <= 0.15 && inFPV) { game.audio.beep(500); game.ui.toast('⚠️ Low battery — press H to return home', 3000); }
    const battFactor = this.battery > 0 ? 1 : 0;

    // wind force (scaled by mass & drag)
    const wind = game.world.wind;
    const windForce = new THREE.Vector3(wind.dir.x, 0, wind.dir.y).multiplyScalar(wind.speed * wind.speed * 0.012 * (v.drag / 0.4));

    // thrust along drone up
    const up = UP.clone().applyQuaternion(this.quat);
    const thrustN = this.throttle * v.thrust * battFactor * (1 - this.damage * 0.5);
    const force = new THREE.Vector3(0, -9.81 * v.mass, 0).addScaledVector(up, thrustN).add(windForce);
    // quadratic air drag
    const speed = this.vel.length();
    if (speed > 0.01) force.addScaledVector(this.vel, -v.drag * speed);
    this.vel.addScaledVector(force, dt / v.mass);
    // terminal-ish clamp
    if (this.vel.length() > 55) this.vel.setLength(55);
    this.pos.addScaledVector(this.vel, dt);

    // attitude control
    if (this.rth) this._autopilot(dt);
    else if (inFPV) this._manualAttitude(dt);
    else this._hoverHold(dt);

    // integrate rotation
    const dq = new THREE.Quaternion(this.angVel.x * dt / 2, this.angVel.y * dt / 2, this.angVel.z * dt / 2, 0);
    dq.multiply(this.quat);
    this.quat.x += dq.x; this.quat.y += dq.y; this.quat.z += dq.z; this.quat.w += dq.w;
    this.quat.normalize();

    // ---- collisions
    const gh = game.world.groundHeight(this.pos.x, this.pos.z);
    const floor = Math.max(gh, WATER_Y + 0.06);
    if (this.pos.y < floor + 0.1) {
      const impact = -this.vel.y;
      this.pos.y = floor + 0.1;
      if (impact > 5.5 || speed > 12) {
        this._crash();
      } else {
        this.vel.y = Math.max(this.vel.y * -0.15, 0);
        this.vel.x *= 0.5; this.vel.z *= 0.5;
        if (impact > 1.5) this.damage = Math.min(1, this.damage + impact * 0.02);
      }
    }
    // tree collisions
    for (const t of game.world.treeColliders) {
      const dx = this.pos.x - t.x, dz = this.pos.z - t.z;
      const d = Math.hypot(dx, dz);
      if (d < t.r + 0.5 && this.pos.y < terrainHeight(t.x, t.z) + 9) {
        if (d > 0.01) { this.pos.x = t.x + dx / d * (t.r + 0.5); this.pos.z = t.z + dz / d * (t.r + 0.5); }
        this.vel.multiplyScalar(0.3);
        this.damage = Math.min(1, this.damage + 0.15);
        if (speed > 10) this._crash();
        break;
      }
    }
    // world bounds
    const dCenter = Math.hypot(this.pos.x, this.pos.z);
    if (dCenter > 1400) { this.rth = true; if (inFPV) game.ui.toast('Out of range — RTH engaged', 2500); }

    // props spin + audio
    this.rpm = lerp(this.rpm, this.armed ? 0.15 + this.throttle * 0.85 : 0, 1 - Math.exp(-dt * 6));
    this.props.forEach((p, i) => { p.rotation.y += dt * this.rpm * 90 * (i % 2 ? 1 : -1); });
    const distToPlayer = this.pos.distanceTo(game.player.position);
    game.audio.droneSet(this.rpm, distToPlayer);
    this.ledMat.color.setHex(this.battery < 0.15 ? 0xff2000 : (this.rth ? 0x20ff40 : 0xff4020));

    // mesh
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.quat);
  }

  _manualAttitude(dt) {
    const v = this.variant();
    const responsiveness = v.stabilized ? 6 : 9;
    if (this.acro) {
      // rate mode: sticks command angular velocity (x: pitch nose-down+, y: yaw left+, z: roll right+)
      const rates = new THREE.Vector3(this.stick.y * 6, this.yawStick * 4.5, this.stick.x * 7);
      this.angVel.lerp(rates, 1 - Math.exp(-dt * 8));
    } else {
      // angle mode: sticks command target angles, self-levelling
      const targetPitch = this.stick.y * 0.62;   // stick forward (mouse up) → nose down
      const targetRoll = this.stick.x * 0.62;    // stick right → bank right
      const e = new THREE.Euler().setFromQuaternion(this.quat, 'YXZ');
      const curYaw = e.y;
      const yawRate = this.yawStick * 4.0;       // A → yaw left (CCW)
      const newYaw = curYaw + yawRate * dt;
      const target = new THREE.Quaternion().setFromEuler(new THREE.Euler(targetPitch, newYaw, targetRoll, 'YXZ'));
      this.quat.slerp(target, 1 - Math.exp(-dt * responsiveness));
      this.angVel.set(0, 0, 0);
    }
  }
  _hoverHold(dt) {
    // GPS position hold when pilot is not in FPV
    const target = this.homePoint.clone(); // stay where left
    const to = target.sub(this.pos);
    to.y = 0;
    const horiz = Math.hypot(to.x, to.z);
    const e = new THREE.Euler().setFromQuaternion(this.quat, 'YXZ');
    let targetPitch = 0, targetRoll = 0;
    if (horiz > 0.3) {
      const yaw = e.y;
      const worldDir = Math.atan2(to.x, to.z);
      let rel = worldDir - yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      targetPitch = clamp(horiz * 0.15, 0, 0.4);
      targetRoll = clamp(-rel * 1.2, -0.4, 0.4);
    }
    const targetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(targetPitch, e.y, targetRoll, 'YXZ'));
    this.quat.slerp(targetQ, 1 - Math.exp(-dt * 5));
    this.angVel.set(0, 0, 0);
    // altitude hold around current hover
    this.pos.y += clamp(this.homePoint.y - this.pos.y, -1, 1) * dt * 0.5;
  }
  _autopilot(dt) {
    // RTH: climb, fly home, descend & land
    const home = this.homePoint;
    const dist2D = Math.hypot(this.pos.x - home.x, this.pos.z - home.z);
    const targetY = home.y + Math.max(25, 0);
    const e = new THREE.Euler().setFromQuaternion(this.quat, 'YXZ');
    let targetPitch = 0, targetRoll = 0, desiredYaw = e.y;
    if (this.pos.y < targetY - 2 && dist2D > 6) {
      // climb
    } else if (dist2D > 4) {
      desiredYaw = Math.atan2(home.x - this.pos.x, home.z - this.pos.z);
      let rel = desiredYaw - e.y;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      targetRoll = clamp(-rel * 1.5, -0.5, 0.5);
      targetPitch = clamp(dist2D * 0.1, 0, 0.45);
    }
    const targetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(targetPitch, desiredYaw, targetRoll, 'YXZ'));
    this.quat.slerp(targetQ, 1 - Math.exp(-dt * 4));
    this.angVel.set(0, 0, 0);
    // velocity control
    const climb = this.pos.y < targetY - 1 && dist2D > 5 ? 4 : (dist2D > 4 ? 0 : -1.2);
    const fwd = new THREE.Vector3(Math.sin(desiredYaw), 0, Math.cos(desiredYaw));
    const speed = clamp(dist2D * 0.5, 0, 9);
    const desired = fwd.multiplyScalar(dist2D > 4 ? speed : 0);
    desired.y = climb;
    this.vel.lerp(desired, 1 - Math.exp(-dt * 2));
    if (dist2D < 1.5 && this.pos.y <= this.homePoint.y + 0.15) {
      this.rth = false;
      this.throttle = 0;
      this.game.ui.toast('Drone landed at home point', 2500);
    }
  }
  _crash() {
    const game = this.game;
    this.damage = 1;
    game.audio.droneSet(0, 1);
    this.throttle = 0;
    this.vel.set(0, 0, 0);
    if (this.damage >= 1) {
      this.deployed = false;
      this.group.visible = false;
      this.battery = Math.max(this.battery * 0.5, 0.1);
      this.damage = 0;
      if (game.mode === 'drone') game.setMode('walk');
      game.ui.toast('💥 Crash! Drone recovered to your gear bag (battery drained)', 4000);
    }
  }

  rssi() {
    const d = this.pos.distanceTo(this.game.player.position);
    return clamp(1 - (d - 250) / 900, 0, 1);
  }
  voltage() {
    return (16.8 - (1 - this.battery) * 3.4 - this.throttle * 0.5).toFixed(1);
  }

  applyFPVCamera(camera) {
    camera.position.copy(this.pos);
    camera.position.y += 0.02;
    // camera looks along drone's local -z; drone nose is +z → flip 180° on Y, then tilt up
    const flipQ = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
    const tiltQ = new THREE.Quaternion().setFromAxisAngle(RIGHT, this.camTilt * Math.PI / 180);
    camera.quaternion.copy(this.quat).multiply(flipQ).multiply(tiltQ);
    const v = this.variant();
    if (Math.abs(camera.fov - v.fov) > 0.5) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
  }
}
