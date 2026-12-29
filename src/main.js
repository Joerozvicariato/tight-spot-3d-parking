import * as THREE from 'three';
import { App } from '@capacitor/app';

/* ============================================================
   Tight Spot 3D — 3D Parking Simulator
   ============================================================ */

// ---------- DOM ----------
const canvas = document.getElementById('game');
const el = (id) => document.getElementById(id);
const hitsChip = el('hits-chip');
const coinsChip = el('coins-chip');
const starsChip = el('stars-chip');
const speedVal = el('speed-val');
const gearVal = el('gear-val');
const holdVal = el('hold-val');
const banner = el('banner');
const startOverlay = el('start-overlay');
const startBtn = el('start-btn');
const muteBtn = el('mute-btn');

// ---------- Game constants ----------
const CAR_W = 1.9; // width (x local)
const CAR_L = 4.4; // length (z local)
const MAX_HITS = 3;
const TARGET_TIME = 81; // seconds for "City parallel"
const WORLD = 240; // ground size

const state = {
  mode: 'menu', // menu | playing | parked | failed
  time: 0,
  hits: 0,
  coins: parseInt(localStorage.getItem('tsp3d_coins') || '2650', 10),
  gear: 'D',
  gearSince: 0,
  speed: 0, // signed m/s, + forward
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
  pos: new THREE.Vector3(-70, 0, 60),
  heading: Math.PI * 0.75, // face toward lot center
  parkedTime: 0,
};

// ---------- Audio (Web Audio, mutable) ----------
const AudioSys = {
  ctx: null,
  master: null,
  engineOsc: null,
  engineGain: null,
  muted: false,
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  engineStart() {
    this.ensure();
    if (this.engineOsc) return;
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    this.engineOsc.connect(filter).connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
  },
  engineUpdate(speed) {
    if (!this.engineOsc) return;
    const t = this.ctx.currentTime;
    this.engineOsc.frequency.setTargetAtTime(60 + Math.abs(speed) * 14, t, 0.05);
    this.engineGain.gain.setTargetAtTime(0.03 + Math.min(Math.abs(speed) / 12, 0.08), t, 0.05);
  },
  engineStop() {
    if (this.engineGain)
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  },
  crash() {
    this.ensure();
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.25);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.3);
  },
  chime() {
    this.ensure();
    [523, 659, 784].forEach((f, i) => {
      const t = this.ctx.currentTime + i * 0.12;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.5);
    });
  },
  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  },
  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  },
};

// ---------- Input ----------
const keys = { throttle: false, brake: false, left: false, right: false, handbrake: false };

window.addEventListener('keydown', (e) => {
  const map = {
    KeyW: 'throttle', ArrowUp: 'throttle',
    KeyS: 'brake', ArrowDown: 'brake',
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    Space: 'handbrake',
  };
  if (map[e.code]) {
    keys[map[e.code]] = true;
    e.preventDefault();
  }
  if (e.code === 'KeyR' && state.mode === 'parked') restart();
});
window.addEventListener('keyup', (e) => {
  const map = {
    KeyW: 'throttle', ArrowUp: 'throttle',
    KeyS: 'brake', ArrowDown: 'brake',
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    Space: 'handbrake',
  };
  if (map[e.code]) keys[map[e.code]] = false;
});

// Touch buttons
const touchControls = el('touch-controls');
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
  touchControls.classList.add('visible');
}
document.querySelectorAll('.tc-btn').forEach((btn) => {
  const prop = btn.dataset.key;
  const on = (e) => { e.preventDefault(); keys[prop] = true; btn.classList.add('pressed'); };
  const off = (e) => { e.preventDefault(); keys[prop] = false; btn.classList.remove('pressed'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('pointercancel', off);
});

// ---------- Three.js scene ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5d9);
scene.fog = new THREE.Fog(0x87b5d9, 120, 320);

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);

scene.add(new THREE.HemisphereLight(0xbfd9ff, 0x3a4a35, 0.9));
const sun = new THREE.DirectionalLight(0xfff2d8, 1.6);
sun.position.set(80, 120, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -140;
sun.shadow.camera.right = 140;
sun.shadow.camera.top = 140;
sun.shadow.camera.bottom = -140;
scene.add(sun);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Materials
const matAsphalt = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.95 });
const matGrass = new THREE.MeshStandardMaterial({ color: 0x4c7a3f, roughness: 1 });
const matSidewalk = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.9 });
const matBuilding = [0x8d6e63, 0x5d7a8c, 0x9c8d7a, 0x6b5b7a, 0x7a8c5d].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 })
);
const matCarBody = [0xc0392b, 0x2980b9, 0xf1c40f, 0xecf0f1, 0x2c3e50, 0xe67e22].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.3 })
);
const matTire = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
const matGlass = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.15, metalness: 0.6 });
const matWhite = new THREE.MeshBasicMaterial({ color: 0xffffff });
const matSpot = new THREE.MeshBasicMaterial({ color: 0x39d353, transparent: true, opacity: 0.25, side: THREE.DoubleSide });
const matSpotLine = new THREE.MeshBasicMaterial({ color: 0x39d353 });

// ---------- World ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(WORLD, WORLD), matGrass);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Parking lot: big asphalt rectangle
const LOT = { x: 0, z: -20, w: 170, d: 110 };
const lotMesh = new THREE.Mesh(new THREE.PlaneGeometry(LOT.w, LOT.d), matAsphalt);
lotMesh.rotation.x = -Math.PI / 2;
lotMesh.position.set(LOT.x, 0.01, LOT.z);
lotMesh.receiveShadow = true;
scene.add(lotMesh);

// Sidewalk border
const walk = new THREE.Mesh(new THREE.BoxGeometry(LOT.w + 8, 0.15, LOT.d + 8), matSidewalk);
walk.position.set(LOT.x, -0.075, LOT.z);
scene.add(walk);

// Parking space lines (grid)
function addLine(x, z, w, d) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), matWhite);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.02, z);
  scene.add(m);
}
// Stall lines along top and bottom rows of the lot
for (let i = 0; i <= 10; i++) {
  const x = LOT.x - LOT.w / 2 + 8 + i * 15.4;
  addLine(x, LOT.z - LOT.d / 2 + 3, 0.18, 5);
  addLine(x, LOT.z + LOT.d / 2 - 3, 0.18, 5);
}
addLine(LOT.x - LOT.w / 2 + 8, LOT.z - LOT.d / 2 + 5.5, LOT.w - 16, 0.18);
addLine(LOT.x - LOT.w / 2 + 8, LOT.z + LOT.d / 2 - 5.5, LOT.w - 16, 0.18);

// Target parking spot "10. City parallel" — parallel spot on the north curb
const SPOT = { x: 52, z: LOT.z - LOT.d / 2 + 4.2, w: 3.4, d: 8.5, angle: 0 }; // aligned along z
const spotMesh = new THREE.Mesh(new THREE.PlaneGeometry(SPOT.w, SPOT.d), matSpot);
spotMesh.rotation.x = -Math.PI / 2;
spotMesh.position.set(SPOT.x, 0.025, SPOT.z);
scene.add(spotMesh);
// Green outline
function spotEdge(x, z, w, d) {
  const t = 0.15;
  const mk = (px, pz, pw, pd) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), matSpotLine);
    m.rotation.x = -Math.PI / 2;
    m.position.set(px, 0.03, pz);
    scene.add(m);
  };
  mk(x, z - d / 2, w, t); mk(x, z + d / 2, w, t);
  mk(x - w / 2, z, t, d); mk(x + w / 2, z, t, d);
}
spotEdge(SPOT.x, SPOT.z, SPOT.w + 0.3, SPOT.d + 0.3);

// Buildings around the lot
const buildings = [];
function addBuilding(x, z, w, d, h, mat) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  b.position.set(x, h / 2, z);
  b.castShadow = true;
  b.receiveShadow = true;
  scene.add(b);
  buildings.push({ x, z, w, d });
}
// North row (behind target spot)
for (let i = 0; i < 8; i++) {
  const x = -75 + i * 22 + (i % 2) * 4;
  addBuilding(x, LOT.z - LOT.d / 2 - 14, 18, 12, 14 + (i % 3) * 8, matBuilding[i % matBuilding.length]);
}
// South row
for (let i = 0; i < 8; i++) {
  const x = -75 + i * 22 + ((i + 1) % 2) * 4;
  addBuilding(x, LOT.z + LOT.d / 2 + 14, 18, 12, 12 + ((i + 1) % 3) * 7, matBuilding[(i + 2) % matBuilding.length]);
}
// West & east ends
for (let i = 0; i < 4; i++) {
  addBuilding(LOT.x - LOT.w / 2 - 12, LOT.z - 36 + i * 24, 12, 16, 16 + (i % 2) * 9, matBuilding[(i + 3) % matBuilding.length]);
  addBuilding(LOT.x + LOT.w / 2 + 12, LOT.z - 36 + i * 24, 12, 16, 14 + (i % 3) * 8, matBuilding[(i + 1) % matBuilding.length]);
}

// Obstacles: parked cars + a few cones — static AABBs in world space
const obstacles = [];

function makeCarMesh(colorIdx, isPlayer = false) {
  const g = new THREE.Group();
  const bodyMat = isPlayer ? new THREE.MeshStandardMaterial({ color: 0x27ae60, roughness: 0.45, metalness: 0.35 }) : matCarBody[colorIdx % matCarBody.length];
  const body = new THREE.Mesh(new THREE.BoxGeometry(CAR_W, 0.55, CAR_L), bodyMat);
  body.position.y = 0.55;
  body.castShadow = true;
  g.add(body);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(CAR_W * 0.86, 0.5, CAR_L * 0.45), matGlass);
  cabin.position.set(0, 1.05, -0.25);
  cabin.castShadow = true;
  g.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(CAR_W * 0.8, 0.08, CAR_L * 0.4), bodyMat);
  roof.position.set(0, 1.32, -0.25);
  g.add(roof);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const [wx, wz] of [[-CAR_W / 2 + 0.05, CAR_L / 2 - 0.8], [CAR_W / 2 - 0.05, CAR_L / 2 - 0.8], [-CAR_W / 2 + 0.05, -CAR_L / 2 + 0.8], [CAR_W / 2 - 0.05, -CAR_L / 2 + 0.8]]) {
    const w = new THREE.Mesh(wheelGeo, matTire);
    w.position.set(wx, 0.34, wz);
    g.add(w);
    wheels.push(w);
  }
  g.userData.wheels = wheels;
  return g;
}

function addObstacleCar(x, z, angleDeg, colorIdx) {
  const mesh = makeCarMesh(colorIdx);
  mesh.position.set(x, 0, z);
  mesh.rotation.y = THREE.MathUtils.degToRad(angleDeg);
  scene.add(mesh);
  // Approximate world AABB from rotated footprint
  const rad = THREE.MathUtils.degToRad(angleDeg);
  const ex = Math.abs(Math.cos(rad)) * (CAR_L / 2) + Math.abs(Math.sin(rad)) * (CAR_W / 2);
  const ez = Math.abs(Math.sin(rad)) * (CAR_L / 2) + Math.abs(Math.cos(rad)) * (CAR_W / 2);
  obstacles.push({ x, z, hw: ex, hd: ez });
}

// Parked cars forming the "tight spot" challenge near the target
addObstacleCar(52, -34, 0, 1);      // car ahead in the spot row
addObstacleCar(44, -32, 0, 3);      // car beside spot
addObstacleCar(60, -32, 0, 0);      // car beside spot other side
addObstacleCar(30, -38, 0, 4);
addObstacleCar(70, -38, 0, 2);
addObstacleCar(-20, -40, 0, 5);
addObstacleCar(-45, -38, 0, 1);
// angled cars mid-lot
addObstacleCar(-10, 10, 15, 2);
addObstacleCar(15, 25, -10, 4);
addObstacleCar(60, 20, 20, 0);
// cones (small obstacles, count hits too)
const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6b1a, roughness: 0.7 });
function addCone(x, z) {
  const c = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 10), coneMat);
  c.position.set(x, 0.45, z);
  c.castShadow = true;
  scene.add(c);
  obstacles.push({ x, z, hw: 0.4, hd: 0.4 });
}
addCone(48, -18); addCone(56, -18); addCone(40, -26); addCone(64, -26);
addCone(0, -10); addCone(-30, 5); addCone(20, 45); addCone(-55, 30);

// Player car
const playerMesh = makeCarMesh(-1, true);
scene.add(playerMesh);

// ---------- Physics ----------
const P = { accel: 14, brakeDecel: 22, reverseAccel: 8, maxSpeed: 16, maxReverse: -6, drag: 0.6, steerRate: 1.9, steerMax: 0.55 };

function stepCar(dt) {
  const k = keys;
  state.throttle = (k.throttle ? 1 : 0) - (k.brake ? 1 : 0);
  state.handbrake = k.handbrake;

  // Steering target
  const steerInput = (k.left ? 1 : 0) - (k.right ? 1 : 0);
  const speedFactor = Math.min(Math.abs(state.speed) / 4, 1);
  const targetSteer = steerInput * P.steerMax * speedFactor;
  state.steer += (targetSteer - state.steer) * Math.min(dt * 8, 1);

  // Longitudinal
  if (state.throttle > 0) {
    state.speed += P.accel * state.throttle * dt * (state.speed < 0 ? 1.6 : 1);
    state.gear = 'D';
  } else if (state.throttle < 0) {
    if (state.speed > 0.5) {
      state.speed -= P.brakeDecel * dt; // braking
    } else {
      state.speed += P.reverseAccel * state.throttle * dt;
      state.gear = 'R';
    }
  } else {
    // coast / drag
    state.speed -= state.speed * P.drag * dt;
    if (Math.abs(state.speed) < 0.05) state.speed = 0;
  }
  if (state.handbrake) {
    state.speed -= Math.sign(state.speed) * Math.min(Math.abs(state.speed), 18 * dt);
    state.speed *= 0.985;
  }
  state.speed = THREE.MathUtils.clamp(state.speed, P.maxReverse, P.maxSpeed);

  // Gear hold timer — reset when direction of travel flips
  const newGear = state.speed > 0.4 ? 'D' : state.speed < -0.4 ? 'R' : state.gear;
  if (newGear !== state.gear) {
    state.gear = newGear;
    state.gearSince = state.time;
  }

  // Bicycle-ish kinematics
  const wheelBase = CAR_L * 0.62;
  if (Math.abs(state.speed) > 0.001) {
    const yawRate = (state.speed / wheelBase) * Math.tan(state.steer);
    state.heading += yawRate * dt;
  }
  const fx = Math.sin(state.heading), fz = Math.cos(state.heading);
  state.pos.x += fx * state.speed * dt;
  state.pos.z += fz * state.speed * dt;

  // World bounds
  const B = WORLD / 2 - 6;
  state.pos.x = THREE.MathUtils.clamp(state.pos.x, -B, B);
  state.pos.z = THREE.MathUtils.clamp(state.pos.z, -B, B);

  // Sync mesh
  playerMesh.position.set(state.pos.x, 0, state.pos.z);
  playerMesh.rotation.y = state.heading;
  for (const w of playerMesh.userData.wheels) {
    w.rotation.x += state.speed * dt * 2.2;
  }
  // body roll/pitch flair
  playerMesh.rotation.z = -state.steer * Math.min(Math.abs(state.speed) / 10, 1) * 0.06;
  playerMesh.rotation.x = THREE.MathUtils.clamp(-state.speed * 0.004, -0.03, 0.03);
}

// ---------- Collision (OBB player vs AABB obstacles) ----------
function cornersOBB(px, pz, heading) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const pts = [];
  for (const [lx, lz] of [[-CAR_W / 2, -CAR_L / 2], [CAR_W / 2, -CAR_L / 2], [CAR_W / 2, CAR_L / 2], [-CAR_W / 2, CAR_L / 2]]) {
    pts.push([px + lx * c + lz * s, pz - lx * s + lz * c]);
  }
  return pts;
}

function obbVsAABB(px, pz, heading, ox, oz, hw, hd) {
  // Separating axis test in 2D (x,z plane)
  const c = Math.cos(heading), s = Math.sin(heading);
  // car axes in world: local x -> (c, -s)?? derive from corners mapping above:
  // world = pos + R * local where R maps (lx,lz)->(lx*c + lz*s, -lx*s + lz*c)
  const axes = [
    [c, -s],           // car local X axis
    [s, c],            // car local Z axis
    [1, 0], [0, 1],    // AABB axes
  ];
  const pts = cornersOBB(px, pz, heading);
  for (const [ax, az] of axes) {
    let minP = Infinity, maxP = -Infinity;
    for (const [x, z] of pts) {
      const d = x * ax + z * az;
      if (d < minP) minP = d;
      if (d > maxP) maxP = d;
    }
    const minO = ox * ax + oz * az - (hw * Math.abs(ax) + hd * Math.abs(az));
    const maxO = ox * ax + oz * az + (hw * Math.abs(ax) + hd * Math.abs(az));
    if (maxP < minO || minP > maxO) return false;
  }
  return true;
}

let hitCooldown = 0;
function checkCollisions(dt) {
  hitCooldown = Math.max(0, hitCooldown - dt);
  const speedAbs = Math.abs(state.speed);
  if (speedAbs < 0.8 || hitCooldown > 0) return;
  for (const o of obstacles) {
    if (obbVsAABB(state.pos.x, state.pos.z, state.heading, o.x, o.z, o.hw, o.hd)) {
      state.hits++;
      hitCooldown = 0.8;
      state.speed *= -0.25; // bounce back
      AudioSys.crash();
      updateHud();
      if (state.hits >= MAX_HITS) {
        failLevel('Too many hits!');
      }
      break;
    }
  }
}

// ---------- Parking detection ----------
function spotLocalCoords() {
  // Transform spot center into car local frame
  const dx = SPOT.x - state.pos.x, dz = SPOT.z - state.pos.z;
  const c = Math.cos(state.heading), s = Math.sin(state.heading);
  // world->local inverse of local->world mapping
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return { lx, lz };
}

function angleDiff() {
  // Spot is axis-aligned. Accept facing either direction along the spot.
  let d = state.heading % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  const acute = Math.abs(d);
  return Math.min(acute, Math.PI - acute);
}

function checkParked(dt) {
  if (state.mode !== 'playing') return;
  const { lx, lz } = spotLocalCoords();
  const speedAbs = Math.abs(state.speed);
  const inSpot = Math.abs(lx) < SPOT.w / 2 + CAR_W * 0.35 && Math.abs(lz) < SPOT.d / 2 + CAR_L * 0.15;
  const aligned = angleDiff() < 0.28; // ~16 degrees
  if (inSpot && aligned && speedAbs < 0.6) {
    state.parkedTime += dt;
    if (state.parkedTime > 0.6) {
      completeLevel();
    }
  } else {
    state.parkedTime = 0;
  }
}

// ---------- Level flow ----------
function starsFor() {
  let stars = 1;
  if (state.time <= TARGET_TIME * 1.25) stars++;
  if (state.time <= TARGET_TIME && state.hits === 0) stars++;
  return stars;
}

function updateHud() {
  hitsChip.textContent = `Hits ${state.hits}/${MAX_HITS}`;
  coinsChip.textContent = `${state.coins} coins`;
  starsChip.textContent = '★'.repeat(starsPreview()) + '☆'.repeat(3 - starsPreview());
  speedVal.textContent = Math.round(Math.abs(state.speed) * 3.6);
  const gear = state.gear;
  gearVal.textContent = `Gear ${gear}`;
  holdVal.textContent = `hold ${(state.time - state.gearSince).toFixed(1)}s`;
}

function starsPreview() {
  if (state.mode !== 'playing' && state.mode !== 'parked') return 0;
  // Live preview based on current time
  let s = 1;
  if (state.time <= TARGET_TIME * 1.25) s++;
  if (state.time <= TARGET_TIME && state.hits === 0) s++;
  return Math.max(1, Math.min(3, s));
}

function showBanner(html, ms = 0) {
  banner.innerHTML = html;
  banner.classList.remove('hidden');
  if (ms) setTimeout(() => banner.classList.add('hidden'), ms);
}

function completeLevel() {
  state.mode = 'parked';
  const stars = starsFor();
  const timeBonus = Math.max(0, Math.round((TARGET_TIME * 1.5 - state.time) * 2));
  const hitPenalty = state.hits * 50;
  const earned = Math.max(50, 150 + timeBonus - hitPenalty + stars * 40);
  state.coins += earned;
  localStorage.setItem('tsp3d_coins', String(state.coins));
  AudioSys.chime();
  AudioSys.engineStop();
  showBanner(
    `Parked in ${state.time.toFixed(1)}s (target ${TARGET_TIME}s).<br />You earned ${earned} coins.` +
    `<span class="sub">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} — Press R or tap to retry</span>`
  );
  updateHud();
}

function failLevel(reason) {
  state.mode = 'failed';
  AudioSys.engineStop();
  showBanner(`${reason}<span class="sub">Press R or tap to retry</span>`);
}

function restart() {
  state.mode = 'playing';
  state.time = 0;
  state.hits = 0;
  state.speed = 0;
  state.steer = 0;
  state.parkedTime = 0;
  state.pos.set(-70, 0, 60);
  state.heading = Math.PI * 0.75;
  state.gear = 'D';
  state.gearSince = 0;
  banner.classList.add('hidden');
  AudioSys.engineStart();
  updateHud();
}

startBtn.addEventListener('click', () => {
  startOverlay.classList.add('hidden');
  AudioSys.ensure();
  AudioSys.engineStart();
  restart();
});

banner.addEventListener('click', () => {
  if (state.mode === 'parked' || state.mode === 'failed') restart();
});

muteBtn.addEventListener('click', () => {
  AudioSys.setMuted(!AudioSys.muted);
  muteBtn.textContent = AudioSys.muted ? '🔇' : '🔊';
});

// ---------- Pause on background ----------
function pauseAudio() {
  if (state.mode === 'playing') AudioSys.suspend();
}
function resumeAudio() {
  if (state.mode === 'playing' && !AudioSys.muted) AudioSys.resume();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseAudio(); else resumeAudio();
});
// Capacitor App state change (native + web stub)
try {
  App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) resumeAudio(); else pauseAudio();
  });
  App.addListener('pause', pauseAudio);
  App.addListener('resume', resumeAudio);
} catch {
  // App plugin unavailable
}

// ---------- Camera ----------
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
function updateCamera(dt) {
  const fx = Math.sin(state.heading), fz = Math.cos(state.heading);
  // Chase cam behind and above car
  const back = 11, up = 6.5;
  camPos.set(state.pos.x - fx * back, up, state.pos.z - fz * back);
  camTarget.set(state.pos.x + fx * 6, 1.2, state.pos.z + fz * 6);
  camera.position.lerp(camPos, Math.min(dt * 4, 1));
  camera.lookAt(camTarget);
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (state.mode === 'playing') {
    state.time += dt;
    stepCar(dt);
    checkCollisions(dt);
    checkParked(dt);
    AudioSys.engineUpdate(state.speed);
  } else {
    AudioSys.engineUpdate(0);
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

updateHud();
loop();
