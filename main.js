// IRONVEIL — open-world action combat prototype
// Coordinate system: +Y up, world spans -WORLD..WORLD on X/Z. Keep sits south (-Z), wilds to the north (+Z).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ============================================================
// TUNING — change these to tweak the feel of the game
// ============================================================
const CONFIG = {
  moveSpeed: 6.2, sprintMul: 1.0, jumpVel: 7.5, gravity: 22,
  dodgeDist: 6.5, dodgeTime: 0.26, dodgeIFrames: 0.32, dodgeCooldown: 0.35,
  perfectDodgeWindow: 0.3,       // dodge this close to an enemy hit for Perfect Dodge
  perfectDodgeSlowmo: 0.25, perfectDodgeTime: 1.3,
  parryWindow: 0.35,             // switch heroes this close to a gold-flash hit to Parry
  hitstop: 0.065, heavyHitstop: 0.12,
  maxPixelRatio: 1.25,            // render resolution cap (auto-lowers if FPS drops)
  camDist: 6.2, camHeight: 1.6, mouseSens: 0.0026,
  switchCooldown: 0.6,
  energyMax: 100, exCost: 40, energyPerHit: 2.2, energyRegen: 1.5,
  valorMax: 100, valorPerHit: 0.9,
  dazeStunTime: 6, stunDmgMul: 1.6,
  enemyDmgMul: 1.0, playerDmgMul: 1.0,
  respawnTime: 45,
};
const WORLD = 300;
const KEEP = { x: 0, z: -70, h: 2 };
const SPAWN = { x: 0, z: -36 };

// ============================================================
// Utilities
// ============================================================
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, t) => { t = clamp((t - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const rand = (a, b) => a + Math.random() * (b - a);
const angDiff = (a, b) => { const T = Math.PI * 2; let d = (b - a) % T; if (!isFinite(d)) return 0; if (d > Math.PI) d -= T; else if (d < -Math.PI) d += T; return d; };
let seed = 1337; const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

function hash(x, z) { const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, o = 5) { let s = 0, a = 1, f = 1, n = 0; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, z * f); n += a; a *= 0.5; f *= 2.03; } return s / n; }
function heightAt(x, z) {
  let h = (fbm(x * 0.007 + 3, z * 0.007 + 7) - 0.5) * 46 + (fbm(x * 0.035 + 50, z * 0.035) - 0.5) * 5;
  const r = Math.max(Math.abs(x), Math.abs(z)) / WORLD;
  h += Math.pow(Math.max(0, r - 0.72) / 0.28, 1.6) * 90;           // mountain ring at the world edge
  const dk = Math.hypot(x - KEEP.x, (z - KEEP.z) * 0.8);
  h = lerp(KEEP.h, h, smooth(38, 85, dk));                          // flat plateau around the keep
  return h;
}
const WATER_Y = -7;

// ============================================================
// Renderer, scene, post
// ============================================================
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, CONFIG.maxPixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const SKY_TOP = new THREE.Color('#3a5d8c'), SKY_HOR = new THREE.Color('#e9c39a');
scene.fog = new THREE.Fog('#c9b49a', 60, 330);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 900);

// sky dome
{
  const g = new THREE.SphereGeometry(700, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: SKY_TOP }, hor: { value: SKY_HOR }, sun: { value: new THREE.Vector3(0.5, 0.35, 0.6).normalize() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 sun; varying vec3 vP;
      void main(){ float h = clamp(vP.y,0.,1.); vec3 c = mix(hor, top, pow(h,0.55));
      float s = max(dot(vP, sun),0.); c += vec3(1.,.8,.5)*pow(s,180.)*2.5 + vec3(1.,.6,.3)*pow(s,8.)*0.35;
      if(vP.y<0.) c = hor*0.9; gl_FragColor = vec4(c,1.); }`,
  });
  scene.add(new THREE.Mesh(g, m));
}
const hemi = new THREE.HemisphereLight('#cfe0ff', '#6a5a40', 1.5); scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffe2bb', 2.6);
sun.position.set(60, 70, 80); sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 260 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.55, 0.5, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let useBloom = true;

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
});

// ============================================================
// Materials helper
// ============================================================
const matCache = {};
function M(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (!matCache[k]) matCache[k] = new THREE.MeshStandardMaterial({ color, roughness: o.r ?? 0.7, metalness: o.m ?? 0, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 1, flatShading: o.flat ?? false, side: o.side ?? THREE.FrontSide, transparent: o.t ?? false, opacity: o.o ?? 1 });
  return matCache[k];
}
function mesh(geo, mat, x = 0, y = 0, z = 0, cast = true) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; return m; }

// ============================================================
// World generation
// ============================================================
const colliders = [];   // {x,z,r} circles
const boxes = [];       // {minX,maxX,minZ,maxZ}
function buildTerrain() {
  const SEG = 220, size = WORLD * 2;
  const g = new THREE.PlaneGeometry(size, size, SEG, SEG); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  const grassA = new THREE.Color('#5d7a3a'), grassB = new THREE.Color('#8a9a4a'), dry = new THREE.Color('#a8955c'), rock = new THREE.Color('#77706a'), snow = new THREE.Color('#eef0f2'), sand = new THREE.Color('#bfae80'), ash = new THREE.Color('#4a4540');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = heightAt(x, z); p.setY(i, h);
    const sl = Math.abs(heightAt(x + 1.5, z) - h) + Math.abs(heightAt(x, z + 1.5) - h);
    const n = fbm(x * 0.05, z * 0.05, 3);
    c.copy(grassA).lerp(grassB, n);
    if (n > 0.62) c.lerp(dry, (n - 0.62) * 2);
    if (z > 90 && Math.abs(x + 60) < 120) c.lerp(ash, smooth(90, 150, z) * 0.75 * (1 - smooth(60, 120, Math.abs(x + 60))));  // Ashen Hollow blight
    if (h < WATER_Y + 1.5) c.lerp(sand, smooth(WATER_Y + 1.5, WATER_Y + 0.2, h));
    if (sl > 1.6) c.lerp(rock, smooth(1.6, 3.2, sl));
    if (h > 38) c.lerp(snow, smooth(38, 55, h));
    if (Math.hypot(x - KEEP.x, z - KEEP.z) < 40) c.lerp(new THREE.Color('#8b8270'), 0.35);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const t = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  t.receiveShadow = true; scene.add(t);
  const w = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color: '#3d6f86', roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.82 }));
  w.rotation.x = -Math.PI / 2; w.position.y = WATER_Y; scene.add(w);
}

function scatter() {
  // Pine trees
  const N = 2600;
  const trunkG = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6); trunkG.translate(0, 1.1, 0);
  const leafG = new THREE.ConeGeometry(1.5, 3.6, 7); leafG.translate(0, 3.6, 0);
  const leafG2 = new THREE.ConeGeometry(1.1, 2.6, 7); leafG2.translate(0, 5.2, 0);
  const trunks = new THREE.InstancedMesh(trunkG, M('#5a4030'), N);
  const leaves = new THREE.InstancedMesh(leafG, M('#3e5e34', { flat: true }), N);
  const leaves2 = new THREE.InstancedMesh(leafG2, M('#4c6e3a', { flat: true }), N);
  const d = new THREE.Object3D(); let k = 0; const tint = new THREE.Color();
  for (let tries = 0; tries < N * 6 && k < N; tries++) {
    const x = (srand() * 2 - 1) * WORLD * 0.92, z = (srand() * 2 - 1) * WORLD * 0.92;
    const h = heightAt(x, z);
    if (h < WATER_Y + 1 || h > 40) continue;
    if (Math.hypot(x - KEEP.x, z - KEEP.z) < 52 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 14) continue;
    if (Math.abs(x) < 5 && z > -40 && z < 40) continue; // road
    const dens = fbm(x * 0.02 + 9, z * 0.02 - 4, 3);
    if (dens < 0.5 && srand() > 0.08) continue;
    const s = rand(0.75, 1.5);
    d.position.set(x, h - 0.2, z); d.rotation.set(0, srand() * 6.3, 0); d.scale.set(s, s * rand(0.9, 1.25), s); d.updateMatrix();
    trunks.setMatrixAt(k, d.matrix); leaves.setMatrixAt(k, d.matrix); leaves2.setMatrixAt(k, d.matrix);
    tint.setHSL(0.27 + srand() * 0.06, 0.35, 0.22 + srand() * 0.1); leaves.setColorAt(k, tint); leaves2.setColorAt(k, tint.offsetHSL(0, 0, 0.05));
    colliders.push({ x, z, r: 0.45 * s }); k++;
  }
  for (const m of [trunks, leaves, leaves2]) { m.count = k; m.castShadow = true; m.receiveShadow = true; scene.add(m); }
  // Rocks
  const R = 700; const rockG = new THREE.DodecahedronGeometry(1, 0);
  const rocks = new THREE.InstancedMesh(rockG, M('#807a72', { flat: true, r: 0.9 }), R); k = 0;
  for (let i = 0; i < R * 3 && k < R; i++) {
    const x = (srand() * 2 - 1) * WORLD * 0.95, z = (srand() * 2 - 1) * WORLD * 0.95; const h = heightAt(x, z);
    if (h < WATER_Y || Math.hypot(x - KEEP.x, z - KEEP.z) < 45) continue;
    const s = srand() < 0.12 ? rand(2, 4.5) : rand(0.3, 1.2);
    d.position.set(x, h + s * 0.2, z); d.rotation.set(srand() * 3, srand() * 3, srand() * 3); d.scale.set(s, s * rand(0.5, 0.9), s * rand(0.8, 1.2)); d.updateMatrix();
    rocks.setMatrixAt(k++, d.matrix); if (s > 1.4) colliders.push({ x, z, r: s * 0.85 });
  }
  rocks.count = k; rocks.castShadow = rocks.receiveShadow = true; scene.add(rocks);
}

function buildKeep() {
  const stone = M('#9a9284', { r: 0.9 }), dark = M('#6d665c', { r: 0.9 }), roof = M('#4a3b5a', { r: 0.6 }), banner = M('#22315a', { side: THREE.DoubleSide }), gold = M('#ffb340', { e: '#ff9a20', ei: 1.4 });
  const g = new THREE.Group(); scene.add(g);
  const W = 30, D = 26, H = 9, T = 2.2, y0 = KEEP.h;
  const wall = (x, z, w, d) => { const m = mesh(new THREE.BoxGeometry(w, H, d), stone, x, y0 + H / 2, z); g.add(m); boxes.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
    // crenellations
    const n = Math.floor(Math.max(w, d) / 2);
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; g.add(mesh(new THREE.BoxGeometry(w > d ? 1 : d + 0.2, 1.2, w > d ? d + 0.2 : 1), dark, x + (w > d ? t * w : 0), y0 + H + 0.6, z + (w > d ? 0 : t * d))); }
  };
  const cx = KEEP.x, cz = KEEP.z;
  wall(cx, cz - D, W * 2, T);                    // back
  wall(cx - W, cz, T, D * 2); wall(cx + W, cz, T, D * 2);  // sides
  wall(cx - W / 2 - 4, cz + D, W - 8, T); wall(cx + W / 2 + 4, cz + D, W - 8, T); // front with gate
  // gatehouse arch
  g.add(mesh(new THREE.BoxGeometry(10, 3, T + 1), dark, cx, y0 + H - 1.5, cz + D));
  for (const [tx, tz] of [[-W, -D], [W, -D], [-W, D], [W, D], [-6, D], [6, D]]) {
    const r = tx === -6 || tx === 6 ? 2.2 : 3.4, h = tx === -6 || tx === 6 ? H + 4 : H + 7;
    g.add(mesh(new THREE.CylinderGeometry(r, r * 1.1, h, 10), stone, cx + tx, y0 + h / 2, cz + tz));
    g.add(mesh(new THREE.ConeGeometry(r * 1.3, r * 1.8, 10), roof, cx + tx, y0 + h + r * 0.9, cz + tz));
    colliders.push({ x: cx + tx, z: cz + tz, r: r + 0.3 });
  }
  // central donjon with clockwork gear + rune glow
  g.add(mesh(new THREE.BoxGeometry(14, 18, 12), stone, cx, y0 + 9, cz - 8)); boxes.push({ minX: cx - 7, maxX: cx + 7, minZ: cz - 14, maxZ: cz - 2 });
  g.add(mesh(new THREE.ConeGeometry(10, 8, 4), roof, cx, y0 + 22, cz - 8)).rotation.y = Math.PI / 4;
  const gear = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.5, 8, 24), M('#b08a4a', { m: 0.8, r: 0.35 })); gear.position.set(cx, y0 + 13, cz - 1.9); g.add(gear);
  for (let i = 0; i < 12; i++) { const tth = mesh(new THREE.BoxGeometry(0.7, 1.1, 0.8), M('#b08a4a', { m: 0.8, r: 0.35 })); const a = i / 12 * Math.PI * 2; tth.position.set(Math.cos(a) * 3.9, Math.sin(a) * 3.9, 0); tth.rotation.z = a; gear.add(tth); }
  gear.add(mesh(new THREE.CircleGeometry(1.6, 20), gold, 0, 0, 0.05));
  world.gear = gear;
  // banners
  for (const bx of [-3.5, 3.5]) { const b = mesh(new THREE.PlaneGeometry(2, 5), banner, cx + bx, y0 + 6, cz + D + 1.3); g.add(b); g.add(mesh(new THREE.CircleGeometry(0.55, 16), gold, cx + bx, y0 + 6.8, cz + D + 1.32)); }
  // courtyard props: summoning bell
  const bell = new THREE.Group(); bell.position.set(cx + 12, y0, cz + 6); g.add(bell);
  bell.add(mesh(new THREE.BoxGeometry(0.4, 5, 0.4), dark, -1.6, 2.5, 0), mesh(new THREE.BoxGeometry(0.4, 5, 0.4), dark, 1.6, 2.5, 0), mesh(new THREE.BoxGeometry(3.8, 0.4, 0.5), dark, 0, 5, 0));
  bell.add(mesh(new THREE.CylinderGeometry(0.5, 1.1, 1.6, 14, 1, true), M('#c99a44', { m: 0.9, r: 0.3, side: THREE.DoubleSide }), 0, 4, 0));
  colliders.push({ x: cx + 12, z: cz + 6, r: 2 });
  // road stones
  { const z0 = cz + D + 2, z1 = 60, segs = Math.ceil((z1 - z0) / 0.8); const pos = [], idx = [];
    for (let i = 0; i <= segs; i++) { const z = z0 + (z1 - z0) * i / segs, x = Math.sin(z * 0.05) * 2;
      for (const o of [-2.1, -1, 0, 1, 2.1]) pos.push(x + o, heightAt(x + o, z) + 0.07, z); }
    for (let i = 0; i < segs; i++) for (let k = 0; k < 4; k++) { const a = i * 5 + k, b = a + 5; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setIndex(idx); rg.computeVertexNormals();
    const road = new THREE.Mesh(rg, M('#8d8576', { r: 1, side: THREE.DoubleSide })); road.receiveShadow = true; scene.add(road); }
}

const REGIONS = [
  { name: 'Ironveil Keep', sub: 'Last citadel of the frontier', x: KEEP.x, z: KEEP.z, r: 55 },
  { name: 'Thornfield Ruins', sub: 'Fallen shrine of the old crown', x: 85, z: 40, r: 45 },
  { name: 'Ashen Hollow', sub: 'Blight territory · Danger', x: -60, z: 150, r: 70 },
  { name: 'Mirewood', sub: 'Lakeside forest', x: -120, z: -20, r: 60 },
  { name: 'Grey Pass', sub: 'Mountain approach', x: 160, z: 160, r: 60 },
];
function buildRuins(cx, cz, n, glowColor) {
  const stone = M('#8a8378', { r: 0.95, flat: true }), rune = M(glowColor, { e: glowColor, ei: 2 });
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = 12 + srand() * 4, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const h = srand() < 0.35 ? rand(1.5, 3) : rand(4.5, 7);
    const y = heightAt(x, z);
    const p = mesh(new THREE.CylinderGeometry(0.8, 0.95, h, 8), stone, x, y + h / 2 - 0.2, z); p.rotation.z = rand(-0.06, 0.06); scene.add(p);
    if (h > 4) { const band = mesh(new THREE.TorusGeometry(0.9, 0.08, 6, 16), rune, x, y + h * 0.6, z, false); band.rotation.x = Math.PI / 2; scene.add(band); }
    colliders.push({ x, z, r: 1.1 });
  }
  const altar = mesh(new THREE.CylinderGeometry(3.5, 4, 0.8, 12), stone, cx, heightAt(cx, cz) + 0.2, cz); scene.add(altar);
  const ring = mesh(new THREE.TorusGeometry(2.6, 0.12, 6, 40), rune, cx, heightAt(cx, cz) + 0.65, cz, false); ring.rotation.x = Math.PI / 2; scene.add(ring);
}

const world = { gear: null };
buildTerrain(); scatter(); buildKeep();
buildRuins(85, 40, 9, '#ffb340');
buildRuins(-60, 150, 7, '#ff4a2a');
buildRuins(160, 160, 6, '#35e0c8');

// Rune crystals (collect for Runeshards — the future gacha currency)
const crystals = [];
{
  const g = new THREE.OctahedronGeometry(0.5, 0); g.scale(0.7, 1.4, 0.7);
  for (let i = 0; i < 45; i++) {
    let x, z, h, t = 0;
    do { x = (srand() * 2 - 1) * WORLD * 0.8; z = (srand() * 2 - 1) * WORLD * 0.8; h = heightAt(x, z); t++; } while ((h < WATER_Y + 1 || h > 32 || Math.hypot(x - KEEP.x, z - KEEP.z) < 40) && t < 50);
    const m = new THREE.Mesh(g, M('#ffc86a', { e: '#ff9a20', ei: 2.2, r: 0.2 }));
    m.position.set(x, h + 1.1, z); scene.add(m); crystals.push({ m, x, z, base: h + 1.1, alive: true });
  }
}

// ============================================================
// Audio — procedural SFX + ambient pad
// ============================================================
const Audio = {
  ctx: null, master: null, vol: 0.6,
  init() {
    if (this.ctx) return; const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = this.vol; this.master.connect(this.ctx.destination);
    const n = this.ctx.sampleRate; this.noise = this.ctx.createBuffer(1, n, n); const d = this.noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.music();
  },
  setVol(v) { this.vol = v; if (this.master) this.master.gain.value = v; },
  env(node, t0, a, peak, dec) { const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dec); node.connect(g); g.connect(this.master); return g; },
  noiseBurst(freq, q, peak, dec, type = 'bandpass', sweep = 0) {
    if (!this.ctx) return; const t = this.ctx.currentTime; const s = this.ctx.createBufferSource(); s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dec); f.Q.value = q;
    s.connect(f); this.env(f, t, 0.005, peak, dec); s.start(t, Math.random() * 0.5); s.stop(t + dec + 0.05);
  },
  tone(freq, type, peak, dec, glide = 0, delay = 0) {
    if (!this.ctx) return; const t = this.ctx.currentTime + delay; const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dec);
    this.env(o, t, 0.004, peak, dec); o.start(t); o.stop(t + dec + 0.05);
  },
  swing() { this.noiseBurst(1800, 1.2, 0.25, 0.14, 'bandpass', 600); },
  hit(crit) { this.tone(crit ? 140 : 110, 'sine', 0.6, 0.18, 45); this.noiseBurst(crit ? 3200 : 2200, 0.8, 0.35, 0.08); if (crit) this.tone(1600, 'triangle', 0.12, 0.2); },
  heavy() { this.tone(80, 'sine', 0.8, 0.4, 30); this.noiseBurst(600, 0.7, 0.5, 0.35, 'lowpass', 120); },
  parry() { [1320, 1980, 2640, 3300].forEach((f, i) => this.tone(f, 'sine', 0.25 / (i + 1), 0.9)); this.noiseBurst(5000, 2, 0.3, 0.06); },
  dodge() { this.noiseBurst(900, 0.8, 0.2, 0.2, 'bandpass', 3000); },
  perfect() { this.tone(880, 'sine', 0.25, 0.6, 1760); this.tone(1320, 'triangle', 0.12, 0.8, 0, 0.05); },
  flash(red) { this.tone(red ? 520 : 1250, 'triangle', 0.2, 0.25); },
  skill() { this.tone(220, 'sawtooth', 0.15, 0.4, 880); this.noiseBurst(1500, 1, 0.3, 0.3, 'bandpass', 300); },
  ult() { this.tone(55, 'sine', 0.9, 1.4, 30); this.noiseBurst(400, 0.5, 0.6, 1.2, 'lowpass', 80); [440, 554, 659, 880].forEach((f, i) => this.tone(f, 'triangle', 0.1, 1.2, 0, i * 0.06)); },
  pickup() { [660, 880, 1320].forEach((f, i) => this.tone(f, 'sine', 0.18, 0.25, 0, i * 0.07)); },
  hurt() { this.tone(180, 'square', 0.15, 0.15, 90); this.noiseBurst(800, 1, 0.3, 0.12); },
  swap() { this.tone(600, 'triangle', 0.15, 0.15, 1200); },
  music() {
    const ctx = this.ctx, out = ctx.createGain(); out.gain.value = 0.07; out.connect(this.master);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.connect(out);
    const chords = [[146.8, 220, 293.7, 349.2], [130.8, 196, 261.6, 329.6], [116.5, 174.6, 233.1, 293.7], [130.8, 196, 246.9, 329.6]];
    let i = 0;
    const play = () => {
      const t = ctx.currentTime; chords[i % 4].forEach(f => { for (const det of [-4, 4]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.25, t + 2); g.gain.linearRampToValueAtTime(0.0001, t + 7.8); o.connect(g); g.connect(lp); o.start(t); o.stop(t + 8); } });
      i++; setTimeout(play, 7000);
    }; play();
  },
};

// ============================================================
// VFX: particles, slash arcs, rings, trails, damage numbers
// ============================================================
const fx = [];
const sparkGeo = new THREE.SphereGeometry(0.06, 4, 3);
function spawnSparks(pos, color, n = 14, speed = 9) {
  const m = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  for (let i = 0; i < n; i++) {
    const s = new THREE.Mesh(sparkGeo, m); s.position.copy(pos);
    const v = new THREE.Vector3(rand(-1, 1), rand(-0.2, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(0.4, 1) * speed);
    s.scale.setScalar(rand(0.6, 1.6)); scene.add(s);
    fx.push({ obj: s, t: 0, life: rand(0.2, 0.45), upd(f, dt) { f.obj.position.addScaledVector(v, dt); v.multiplyScalar(0.9); v.y -= 18 * dt; f.obj.scale.multiplyScalar(0.93); } });
  }
}
function spawnArc(origin, yaw, color, radius = 2.4, tilt = 0, width = 2.2, thick = 0.55) {
  const g = new THREE.RingGeometry(radius - thick, radius, 32, 1, -width / 2, width);
  const m = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.95 });
  const a = new THREE.Mesh(g, m); a.position.copy(origin);
  a.rotation.order = 'YXZ'; a.rotation.set(-Math.PI / 2 + tilt, yaw + Math.PI / 2, 0);
  scene.add(a);
  fx.push({ obj: a, t: 0, life: 0.22, upd(f) { const k = f.t / f.life; m.opacity = 0.95 * (1 - k); a.scale.setScalar(1 + k * 0.25); } });
}
function spawnRing(pos, color, maxR = 6, life = 0.45, y = 0.15) {
  const g = new THREE.RingGeometry(0.8, 1, 48); const m = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const r = new THREE.Mesh(g, m); r.rotation.x = -Math.PI / 2; r.position.set(pos.x, pos.y + y, pos.z); scene.add(r);
  fx.push({ obj: r, t: 0, life, upd(f) { const k = easeOut(f.t / f.life); r.scale.setScalar(0.5 + k * maxR); m.opacity = 1 - f.t / f.life; } });
}
function spawnPillar(pos, color, h = 8, r = 1.2, life = 0.6) {
  const g = new THREE.CylinderGeometry(r, r, h, 20, 1, true); g.translate(0, h / 2, 0);
  const m = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const p = new THREE.Mesh(g, m); p.position.copy(pos); scene.add(p);
  fx.push({ obj: p, t: 0, life, upd(f) { const k = f.t / f.life; m.opacity = (1 - k) * 0.8; p.scale.set(1 - k * 0.7, 1, 1 - k * 0.7); } });
}
function spawnGhost(char) {
  const g = new THREE.CapsuleGeometry(0.32, 1.0, 4, 8); const m = new THREE.MeshBasicMaterial({ color: char.def.accent, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
  const s = new THREE.Mesh(g, m); s.position.copy(char.root.position); s.position.y += 0.9; scene.add(s);
  fx.push({ obj: s, t: 0, life: 0.35, upd(f) { m.opacity = 0.45 * (1 - f.t / f.life); } });
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) { const f = fx[i]; f.t += dt; f.upd(f, dt); if (f.t >= f.life) { scene.remove(f.obj); f.obj.geometry !== sparkGeo && f.obj.geometry.dispose(); fx.splice(i, 1); } }
}

class Trail {
  constructor(color, n = 14) {
    this.n = n; this.pts = []; this.active = false;
    this.geo = new THREE.BufferGeometry(); this.pos = new Float32Array(n * 2 * 3); this.alpha = new Float32Array(n * 2);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); this.geo.setAttribute('a', new THREE.BufferAttribute(this.alpha, 1));
    const idx = []; for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } this.geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { c: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float a; varying float vA; void main(){ vA=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform vec3 c; varying float vA; void main(){ gl_FragColor=vec4(c*1.6, vA*0.85); }' });
    this.mesh = new THREE.Mesh(this.geo, this.mat); this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  push(base, tip) {
    if (this.active) this.pts.unshift([base.clone(), tip.clone()]); else if (this.pts.length) this.pts.pop();
    if (this.pts.length > this.n) this.pts.length = this.n;
    for (let i = 0; i < this.n; i++) {
      const p = this.pts[Math.min(i, this.pts.length - 1)];
      for (let j = 0; j < 2; j++) { const v = p ? p[j] : base; this.pos.set([v.x, v.y, v.z], (i * 2 + j) * 3); this.alpha[i * 2 + j] = p && i < this.pts.length ? (1 - i / this.n) * (j ? 1 : 0.15) : 0; }
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.a.needsUpdate = true;
  }
}

const dmgLayer = document.getElementById('dmg-layer'); const dnums = [];
function damageNumber(pos, text, cls = '') {
  const el = document.createElement('div'); el.className = 'dn ' + cls; el.textContent = text; dmgLayer.appendChild(el);
  dnums.push({ el, p: pos.clone().add(new THREE.Vector3(rand(-0.4, 0.4), 0, rand(-0.4, 0.4))), t: 0, vy: rand(1.8, 2.6) });
}
const _v = new THREE.Vector3();
function updateDmgNumbers(dt) {
  for (let i = dnums.length - 1; i >= 0; i--) {
    const d = dnums[i]; d.t += dt; d.p.y += d.vy * dt; d.vy *= 0.93;
    _v.copy(d.p).project(camera);
    if (_v.z > 1 || d.t > 0.9) { d.el.remove(); dnums.splice(i, 1); continue; }
    d.el.style.left = ((_v.x * 0.5 + 0.5) * innerWidth) + 'px'; d.el.style.top = ((-_v.y * 0.5 + 0.5) * innerHeight) + 'px';
    d.el.style.opacity = d.t < 0.6 ? 1 : 1 - (d.t - 0.6) / 0.3;
    const s = d.t < 0.08 ? 1.5 - d.t * 6 : 1; d.el.style.transform = `translate(-50%,-50%) scale(${s})`;
  }
}

// ============================================================
// Characters (stand-in models built from primitives)
// ============================================================
function limb(len, r, mat, mat2) {
  const top = new THREE.Group(); const up = mesh(new THREE.CapsuleGeometry(r, len - r * 2, 4, 8), mat, 0, -len / 2, 0); top.add(up);
  const joint = new THREE.Group(); joint.position.y = -len; top.add(joint);
  const lo = mesh(new THREE.CapsuleGeometry(r * 0.88, len - r * 2, 4, 8), mat2 || mat, 0, -len / 2, 0); joint.add(lo);
  const end = new THREE.Group(); end.position.y = -len; joint.add(end);
  return { top, joint, end, up, lo };
}
function buildCharacter(def) {
  const P = def.palette;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const hips = new THREE.Group(); hips.position.y = 0.92; body.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  const skin = M('#f1d2bf', { r: 0.6 }), top = M(P.top, { r: 0.75 }), trim = M(P.trim, { r: 0.5, m: 0.3 }), metal = M(P.metal, { m: 0.85, r: 0.35 }), leather = M(P.leather, { r: 0.8 }), hair = M(P.hair, { r: 0.55 }), acc = M(def.accent, { e: def.accent, ei: 1.6 });
  // torso
  torso.add(mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.56, 10), top, 0, 0.3, 0));
  torso.add(mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.14, 10), leather, 0, 0.02, 0)); // belt
  const emblem = mesh(new THREE.CircleGeometry(0.07, 12), acc, 0, 0.36, 0.2, false); torso.add(emblem);
  if (def.skirt) { const sk = mesh(new THREE.CylinderGeometry(0.2, def.skirt.w, def.skirt.h, 12, 1, true), M(def.skirt.c, { side: THREE.DoubleSide, r: 0.8 }), 0, -def.skirt.h / 2, 0); hips.add(sk); body.userData.skirt = sk; }
  // shoulders
  if (def.pauldrons) for (const s of [-1, 1]) torso.add(mesh(new THREE.SphereGeometry(0.13, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), metal, s * 0.24, 0.54, 0));
  if (def.cape) { const c = mesh(new THREE.PlaneGeometry(0.5, def.cape.h, 2, 4), M(def.cape.c, { side: THREE.DoubleSide, r: 0.9 }), 0, 0.56 - def.cape.h / 2, -0.19); torso.add(c); body.userData.cape = c; }
  // head
  const head = new THREE.Group(); head.position.y = 0.72; torso.add(head);
  head.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), skin, 0, -0.06, 0));
  head.add(mesh(new THREE.SphereGeometry(0.13, 16, 12), skin, 0, 0.08, 0));
  for (const s of [-1, 1]) head.add(mesh(new THREE.SphereGeometry(0.018, 6, 4), M('#222'), s * 0.045, 0.09, 0.118, false));
  const hairCap = mesh(new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hair, 0, 0.1, -0.012); head.add(hairCap);
  if (def.hairStyle === 'braid') { let y = 0.02; for (let i = 0; i < 7; i++) { head.add(mesh(new THREE.SphereGeometry(0.055 - i * 0.004, 8, 6), hair, 0.0, y, -0.15 - i * 0.012)); y -= 0.075; } }
  if (def.hairStyle === 'bob') head.add(mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.16, 14, 1, true), M(P.hair, { side: THREE.DoubleSide }), 0, 0.02, -0.01));
  if (def.hairStyle === 'messy') for (let i = 0; i < 9; i++) { const sp = mesh(new THREE.ConeGeometry(0.04, 0.14, 5), hair, rand(-0.1, 0.1), rand(0.12, 0.2), rand(-0.12, 0.06)); sp.rotation.set(rand(-1, 0.3), 0, rand(-0.8, 0.8)); head.add(sp); }
  if (def.glasses) for (const s of [-1, 1]) { const gl = mesh(new THREE.TorusGeometry(0.03, 0.006, 4, 12), M('#c9a24a', { m: 1 }), s * 0.048, 0.09, 0.125, false); head.add(gl); }
  // arms
  const armR = limb(0.29, 0.055, def.armorArms ? metal : top, leather), armL = limb(0.29, 0.055, def.armorArms ? metal : top, leather);
  armR.top.position.set(-0.27, 0.5, 0); armL.top.position.set(0.27, 0.5, 0); torso.add(armR.top, armL.top);
  // legs
  const legR = limb(0.44, 0.075, M(P.pants, { r: 0.8 }), def.armorLegs ? metal : leather), legL = limb(0.44, 0.075, M(P.pants, { r: 0.8 }), def.armorLegs ? metal : leather);
  legR.top.position.set(-0.1, 0, 0); legL.top.position.set(0.1, 0, 0); hips.add(legR.top, legL.top);
  for (const l of [legR, legL]) l.end.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.24), leather, 0, -0.02, 0.05));
  // weapons
  const w = def.weapon(M, acc, metal, leather, trim);
  armR.end.add(w.main); if (w.off) armL.end.add(w.off);
  const trail = new Trail(def.accent);
  root.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return { root, body, hips, torso, head, armR, armL, legR, legL, weapon: w, trail };
}
function swordMesh(len, metal, acc, trim) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.16, 0.035), M('#3a2a1e'), 0, -0.02, 0));
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.03, 0.05), trim, 0, -0.1, 0));
  const blade = mesh(new THREE.BoxGeometry(0.07, len, 0.018), metal, 0, -0.1 - len / 2, 0); g.add(blade);
  g.add(mesh(new THREE.BoxGeometry(0.012, len * 0.8, 0.022), acc, 0, -0.1 - len * 0.45, 0, false));
  g.userData.base = new THREE.Vector3(0, -0.15, 0); g.userData.tip = new THREE.Vector3(0, -0.1 - len, 0);
  return g;
}
const HEROES = [
  {
    id: 'seraphine', name: 'Seraphine', title: 'Vanguard Knight', rarity: 6, accent: '#ffb340', hp: 3600, atk: 1.0, def: 0.75, portrait: './assets/p_seraphine.jpg',
    palette: { top: '#2a3a66', trim: '#d8a040', metal: '#c8ccd2', leather: '#5a3f2c', hair: '#e8e8ee', pants: '#4a3a30' },
    hairStyle: 'braid', pauldrons: true, armorArms: true, armorLegs: true, skirt: { c: '#26345c', w: 0.3, h: 0.5 },
    weapon: (M, acc, metal, leather, trim) => {
      const main = swordMesh(0.95, metal, acc, trim); main.rotation.x = -0.9; main.position.z = 0.02;
      const off = new THREE.Group(); const sh = new THREE.Shape(); sh.moveTo(0, 0.42); sh.lineTo(0.28, 0.3); sh.lineTo(0.24, -0.15); sh.lineTo(0, -0.45); sh.lineTo(-0.24, -0.15); sh.lineTo(-0.28, 0.3); sh.closePath();
      const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
      const s = mesh(sg, M('#25345e', { r: 0.5, m: 0.4 })); off.add(s);
      const rim = mesh(new THREE.CircleGeometry(0.12, 16), acc, 0, 0.05, 0.075, false); off.add(rim);
      off.position.set(0.07, -0.05, 0.05); off.rotation.set(0, Math.PI / 2, 0);
      return { main, off, kind: 'sword' };
    },
    combo: [
      { pose: 'slashR', dur: 0.42, hits: [0.36], dmg: 160, daze: 6, range: 2.8, arc: 140, lunge: 3.2 },
      { pose: 'slashL', dur: 0.42, hits: [0.36], dmg: 175, daze: 6, range: 2.8, arc: 140, lunge: 3.2 },
      { pose: 'overhead', dur: 0.52, hits: [0.45], dmg: 240, daze: 10, range: 3.0, arc: 70, lunge: 4 },
      { pose: 'spin', dur: 0.75, hits: [0.3, 0.55], dmg: 210, daze: 9, range: 3.3, arc: 360, lunge: 2.5, heavy: true },
    ],
    heavy: { pose: 'slam', dur: 0.8, hits: [0.5], dmg: 620, daze: 28, range: 4.5, arc: 360, lunge: 3, heavy: true, ring: true },
    skill: { name: 'Dawnwall Bash', pose: 'bash', dur: 0.55, hits: [0.3], dmg: 320, daze: 18, range: 3, arc: 120, lunge: 12, invuln: 0.3 },
    ex: { name: 'Solar Bulwark', pose: 'slam', dur: 0.9, hits: [0.5], dmg: 900, daze: 40, range: 6, arc: 360, lunge: 2, invuln: 0.9, ring: true, pillar: true, heavy: true },
    ult: { name: 'Sunfall', pose: 'leapSlam', dur: 1.6, hits: [0.72, 0.82, 0.92], dmg: 1500, daze: 60, range: 9, arc: 360, lunge: 4, invuln: 1.6, ring: true, pillar: true, heavy: true },
  },
  {
    id: 'corvin', name: 'Corvin', title: 'Rogue Scout', rarity: 5, accent: '#35e0c8', hp: 2800, atk: 1.0, def: 1.0, crit: 0.35, portrait: './assets/p_corvin.jpg',
    palette: { top: '#1d2226', trim: '#35e0c8', metal: '#b9c0c4', leather: '#4a3426', hair: '#16171c', pants: '#3a2e28' },
    hairStyle: 'messy', cape: { c: '#15181c', h: 0.95 }, skirt: { c: '#1a1e22', w: 0.27, h: 0.45 },
    weapon: (M, acc, metal, leather, trim) => {
      const mk = () => { const d = swordMesh(0.38, metal, acc, trim); d.rotation.x = -1.0; return d; };
      return { main: mk(), off: mk(), kind: 'daggers' };
    },
    combo: [
      { pose: 'slashR', dur: 0.26, hits: [0.5], dmg: 85, daze: 3, range: 2.4, arc: 130, lunge: 3.5 },
      { pose: 'slashL', dur: 0.26, hits: [0.5], dmg: 85, daze: 3, range: 2.4, arc: 130, lunge: 3.5 },
      { pose: 'twin', dur: 0.34, hits: [0.35, 0.6], dmg: 80, daze: 3, range: 2.5, arc: 120, lunge: 4 },
      { pose: 'slashR', dur: 0.26, hits: [0.5], dmg: 95, daze: 4, range: 2.4, arc: 130, lunge: 3.5 },
      { pose: 'spin', dur: 0.55, hits: [0.25, 0.45, 0.65], dmg: 110, daze: 4, range: 3, arc: 360, lunge: 6, heavy: true },
    ],
    heavy: { pose: 'thrust', dur: 0.55, hits: [0.4], dmg: 520, daze: 16, range: 3.4, arc: 60, lunge: 14, heavy: true, invuln: 0.3 },
    skill: { name: 'Crow Step', pose: 'thrust', dur: 0.4, hits: [0.35], dmg: 260, daze: 10, range: 3, arc: 90, lunge: 20, invuln: 0.4 },
    ex: { name: 'Murder of Crows', pose: 'spin', dur: 0.9, hits: [0.2, 0.35, 0.5, 0.65, 0.8], dmg: 260, daze: 8, range: 4.5, arc: 360, lunge: 6, invuln: 0.9, heavy: true },
    ult: { name: 'Nightfall', pose: 'spin', dur: 1.5, hits: [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], dmg: 700, daze: 14, range: 12, arc: 360, lunge: 0, invuln: 1.5, ring: true, heavy: true, blink: true },
  },
  {
    id: 'ysolde', name: 'Ysolde', title: 'Rune Scholar', rarity: 6, accent: '#b06bff', hp: 2600, atk: 1.0, def: 1.1, portrait: './assets/p_ysolde.jpg',
    palette: { top: '#e9e2d0', trim: '#2f6a45', metal: '#c9a24a', leather: '#6a4a30', hair: '#a8462a', pants: '#2e3a30' },
    hairStyle: 'bob', glasses: true, skirt: { c: '#2f6a45', w: 0.36, h: 0.72 },
    weapon: (M, acc, metal) => {
      const main = new THREE.Group(); main.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.5, 6), M('#6a4a2a'), 0, -0.15, 0));
      const ring = mesh(new THREE.TorusGeometry(0.15, 0.02, 6, 20), metal, 0, 0.62, 0); main.add(ring);
      main.add(mesh(new THREE.SphereGeometry(0.06, 10, 8), acc, 0, 0.62, 0, false));
      main.userData.base = new THREE.Vector3(0, 0.4, 0); main.userData.tip = new THREE.Vector3(0, 0.75, 0);
      return { main, off: null, kind: 'staff' };
    },
    combo: [
      { pose: 'cast', dur: 0.4, bolt: true, hits: [0.35], dmg: 170, daze: 5, range: 18, arc: 360, lunge: 0.5 },
      { pose: 'cast', dur: 0.4, bolt: true, hits: [0.35], dmg: 170, daze: 5, range: 18, arc: 360, lunge: 0.5 },
      { pose: 'castL', dur: 0.45, bolt: true, hits: [0.3, 0.45], dmg: 120, daze: 4, range: 18, arc: 360, lunge: 0.5 },
      { pose: 'glyph', dur: 0.7, glyph: true, hits: [0.55], dmg: 420, daze: 14, range: 3.5, arc: 360, lunge: 0, heavy: true, ring: true },
    ],
    heavy: { pose: 'glyph', dur: 0.85, glyph: true, hits: [0.6], dmg: 720, daze: 22, range: 4.5, arc: 360, lunge: 0, heavy: true, ring: true, pillar: true },
    skill: { name: 'Glyph Mine', pose: 'glyph', dur: 0.6, glyph: true, hits: [0.5], dmg: 380, daze: 12, range: 3.5, arc: 360, lunge: -6, invuln: 0.25, ring: true },
    ex: { name: 'Chain Inscription', pose: 'glyph', dur: 1.0, glyph: true, hits: [0.4, 0.6, 0.8], dmg: 520, daze: 14, range: 5, arc: 360, lunge: 0, invuln: 1.0, ring: true, pillar: true, heavy: true },
    ult: { name: 'Grand Inscription', pose: 'channel', dur: 1.8, glyph: true, hits: [0.5, 0.62, 0.74, 0.86], dmg: 1100, daze: 25, range: 10, arc: 360, lunge: 0, invuln: 1.8, ring: true, pillar: true, heavy: true },
  },
];

// ============================================================
// Poses (procedural animation). Faces +Z. Negative X rotation swings limbs forward.
// ============================================================
function basePose() { return { bodyY: 0, bodyRot: 0, hipsY: 0.92, torsoX: 0, torsoY: 0, torsoZ: 0, headX: 0, rS: [0.15, 0, -0.12], rE: -0.25, lS: [0.15, 0, 0.12], lE: -0.25, rL: 0, rK: 0, lL: 0, lK: 0 }; }
function applyPose(c, p) {
  c.body.position.y = p.bodyY; c.body.rotation.y = p.bodyRot; c.hips.position.y = p.hipsY;
  c.torso.rotation.set(p.torsoX, p.torsoY, p.torsoZ); c.head.rotation.x = p.headX;
  c.armR.top.rotation.set(p.rS[0], p.rS[1], p.rS[2]); c.armR.joint.rotation.x = p.rE;
  c.armL.top.rotation.set(p.lS[0], p.lS[1], p.lS[2]); c.armL.joint.rotation.x = p.lE;
  c.legR.top.rotation.x = p.rL; c.legR.joint.rotation.x = p.rK; c.legL.top.rotation.x = p.lL; c.legL.joint.rotation.x = p.lK;
}
function blendPose(a, b, t) {
  const o = {}; for (const k in a) { if (Array.isArray(a[k])) o[k] = a[k].map((v, i) => lerp(v, b[k][i], t)); else o[k] = lerp(a[k], b[k], t); } return o;
}
function locoPose(p, phase, run, air, kind) {
  const s = Math.sin(phase), c2 = Math.cos(phase);
  p.rL = -s * 0.9 * run; p.lL = s * 0.9 * run; p.rK = Math.max(0, s) * 1.1 * run; p.lK = Math.max(0, -s) * 1.1 * run;
  p.rS = [s * 0.7 * run + 0.15, 0, -0.12]; p.lS = [-s * 0.7 * run + 0.15, 0, 0.12];
  p.bodyY = Math.abs(c2) * 0.06 * run; p.torsoX = 0.18 * run; p.torsoY = s * 0.12 * run;
  if (kind === 'sword') { p.lS = [-0.6 + -s * 0.2 * run, 0.3, 0.25]; p.lE = -1.2; }
  if (kind === 'staff') { p.rS = [-0.35 + s * 0.2 * run, 0, -0.1]; p.rE = -0.5; }
  if (air) { p.rL = -0.8; p.rK = 1.2; p.lL = 0.2; p.lK = 0.5; p.rS = [-0.6, 0, -0.6]; p.lS = [-0.6, 0, 0.6]; }
  return p;
}
function actionPose(name, t, hitT, kind) {
  const p = basePose(); const sw = smooth(hitT - 0.22, hitT + 0.06, t); const rec = smooth(0.8, 1, t);
  if (kind === 'sword') { p.lS = [-0.7, 0.3, 0.3]; p.lE = -1.2; }
  switch (name) {
    case 'slashR': p.torsoY = lerp(1.2, -1.3, sw); p.rS = [-1.45, lerp(-0.3, 0.3, sw), lerp(-1.3, 0.2, sw)]; p.rE = -0.25; p.torsoX = 0.2; p.rL = -0.5; p.lL = 0.35; p.lK = 0.4; break;
    case 'slashL': p.torsoY = lerp(-1.2, 1.1, sw); p.rS = [-1.5, 0, lerp(0.6, -1.2, sw)]; p.rE = -0.3; p.torsoX = 0.2; p.lL = -0.5; p.rL = 0.35; p.rK = 0.4;
      if (kind === 'daggers') { p.lS = [-1.5, 0, lerp(1.2, -0.3, sw)]; p.rS = [-0.4, 0, -0.3]; } break;
    case 'twin': p.torsoX = 0.25; p.rS = [lerp(-2.6, -0.6, sw), 0, -0.3]; p.lS = [lerp(-2.6, -0.6, smooth(hitT, hitT + 0.2, t)), 0, 0.3]; p.rL = -0.6; p.lL = 0.4; break;
    case 'overhead': p.rS = [lerp(-2.9, -0.5, sw), 0, -0.15]; p.rE = lerp(-0.6, 0, sw); p.torsoX = lerp(-0.25, 0.45, sw); p.hipsY = lerp(0.92, 0.78, sw); p.rL = -0.7; p.rK = 0.6; p.lL = 0.4; p.lK = 0.5; break;
    case 'spin': p.bodyRot = sw * Math.PI * 2 * (t > hitT ? 1 : 1); p.rS = [-1.5, 0, -1.2]; p.lS = kind === 'daggers' ? [-1.5, 0, 1.2] : p.lS; p.hipsY = 0.82; p.rL = -0.4; p.lL = 0.3; p.torsoX = 0.15; p.bodyRot = smooth(0.05, 0.85, t) * Math.PI * 2 * (kind === 'daggers' ? 2 : 1); break;
    case 'slam': p.rS = [lerp(-3.0, -0.2, sw), 0, 0]; p.rE = lerp(-0.4, 0, sw); p.torsoX = lerp(-0.3, 0.7, sw); p.hipsY = lerp(0.95, 0.62, sw); p.rL = -0.9; p.rK = 1.0; p.lL = 0.5; p.lK = 0.9; p.bodyY = Math.sin(clamp(t / hitT, 0, 1) * Math.PI) * 0.5; break;
    case 'leapSlam': { const up = smooth(0.05, 0.45, t) * (1 - smooth(0.6, 0.72, t)); p.bodyY = up * 4; p.rS = [lerp(-3.0, -0.2, sw), 0, 0]; p.torsoX = lerp(-0.4, 0.75, sw); p.hipsY = lerp(0.92, 0.6, sw); p.rL = -0.9; p.rK = 1.2; p.lL = 0.5; p.lK = 1; p.bodyRot = up * Math.PI * 2; break; }
    case 'bash': p.lS = [-1.55, 0, 0]; p.lE = -0.3; p.torsoY = -0.5; p.torsoX = 0.35; p.rS = [0.4, 0, -0.3]; p.rL = -0.9; p.lL = 0.6; p.lK = 0.5; break;
    case 'thrust': p.rS = [-1.55, 0, 0]; p.rE = lerp(-1.6, 0, sw); p.torsoX = 0.45; p.torsoY = lerp(0.5, -0.3, sw); p.hipsY = 0.78; p.rL = -1.0; p.rK = 0.5; p.lL = 0.7; p.lK = 0.6; if (kind === 'daggers') p.lS = [0.6, 0, 0.4]; break;
    case 'cast': p.rS = [lerp(-0.4, -1.5, sw), 0, -0.2]; p.rE = lerp(-1.2, 0, sw); p.torsoY = lerp(0.4, -0.3, sw); p.lS = [-0.3, 0, 0.3]; break;
    case 'castL': p.lS = [lerp(-0.3, -1.5, sw), 0, 0.2]; p.lE = lerp(-1.2, 0, sw); p.torsoY = lerp(-0.4, 0.3, sw); p.rS = [-0.5, 0, -0.2]; p.rE = -0.6; break;
    case 'glyph': p.rS = [lerp(-2.8, -1.0, sw), 0, -0.1]; p.lS = [-1.2, 0, 0.7]; p.lE = -0.4; p.torsoX = lerp(-0.2, 0.3, sw); p.hipsY = lerp(0.92, 0.82, sw); p.rL = -0.5; p.lL = 0.4; p.lK = 0.3; break;
    case 'channel': p.rS = [-2.9, 0, -0.3]; p.lS = [-2.9, 0, 0.3]; p.torsoX = -0.25; p.headX = -0.4; p.bodyY = smooth(0.0, 0.3, t) * 0.8 * (1 - rec); break;
  }
  return blendPose(p, basePose(), rec);
}

// ============================================================
// Input
// ============================================================
const keys = {}; const pressed = {};
let mouseDown = false, mouseDownT = 0, heavyFired = false;
addEventListener('keydown', e => {
  if (e.code === 'Tab') e.preventDefault();
  if (!keys[e.code]) pressed[e.code] = true; keys[e.code] = true;
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyJ') releaseAttack(); });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('mousedown', e => {
  if (game.mode !== 'play') return; Audio.init();
  if (e.button === 0) { pressAttack(); } if (e.button === 2) pressed.Dodge = true;
});
addEventListener('mouseup', e => { if (e.button === 0) releaseAttack(); });
let camYaw = Math.PI, camPitch = 0.28, sens = 1;
addEventListener('mousemove', e => {
  if (game.mode !== 'play') return;
  camYaw -= e.movementX * CONFIG.mouseSens * sens; camPitch = clamp(camPitch + e.movementY * CONFIG.mouseSens * sens, -0.35, 1.1);
});
function pressAttack() { mouseDown = true; mouseDownT = 0; heavyFired = false; pressed.Attack = true; }
function releaseAttack() { mouseDown = false; }

// ============================================================
// Game state
// ============================================================
const game = { mode: 'title', time: 0, timeScale: 1, hitstop: 0, slowmo: 0, slowmoScale: 1, shake: 0, combo: 0, comboT: 0, valor: 0, shards: 0, region: '', counterWindow: 0, chain: null, ultCam: 0 };
const party = HEROES.map(def => {
  const c = buildCharacter(def); c.def = def;
  Object.assign(c, { hp: def.hp, maxHp: def.hp, energy: 30, dead: false });
  c.root.visible = false; scene.add(c.root); return c;
});
const player = { pos: new THREE.Vector3(SPAWN.x, heightAt(SPAWN.x, SPAWN.z), SPAWN.z), vel: new THREE.Vector3(), yaw: 0, vy: 0, grounded: true, active: 0, action: null, comboIdx: 0, comboT: 0, queued: false, dodgeT: 0, dodgeCd: 0, iframes: 0, dodgeDir: new THREE.Vector3(), phase: 0, run: 0, switchCd: 0, lastSwitch: -10, hurtT: 0 };
const P = () => party[player.active];

// ============================================================
// Enemies
// ============================================================
const ENEMY_TYPES = {
  ghoul: { name: 'Ash Ghoul', hp: 1800, daze: 100, speed: 4.3, scale: 1, atk: 260, aggro: 16, attacks: [
    { name: 'claw', windup: 0.7, flash: 'gold', range: 2.4, arc: 100, dmg: 1, lunge: 3, rec: 0.6 },
    { name: 'pounce', windup: 0.95, flash: 'red', range: 2.8, arc: 90, dmg: 1.6, lunge: 11, rec: 0.9 } ] },
  brute: { name: 'Blight Brute', hp: 7200, daze: 220, speed: 3.0, scale: 1.65, atk: 420, aggro: 18, elite: true, attacks: [
    { name: 'smash', windup: 0.9, flash: 'gold', range: 3.6, arc: 90, dmg: 1, lunge: 2.5, rec: 0.8 },
    { name: 'sweep', windup: 1.15, flash: 'red', range: 4.6, arc: 360, dmg: 1.4, lunge: 0, rec: 1.1 } ] },
  knight: { name: 'Ashen Knight', hp: 22000, daze: 420, speed: 3.6, scale: 1.4, atk: 380, aggro: 22, elite: true, boss: true, attacks: [
    { name: 'cleave', windup: 0.75, flash: 'gold', range: 3.4, arc: 120, dmg: 1, lunge: 4, rec: 0.5 },
    { name: 'thrust', windup: 0.9, flash: 'red', range: 4, arc: 50, dmg: 1.4, lunge: 13, rec: 0.8 },
    { name: 'nova', windup: 1.3, flash: 'red', range: 6, arc: 360, dmg: 1.6, lunge: 0, rec: 1.2 } ] },
};
const enemies = [];
function buildEnemyMesh(type) {
  const T = ENEMY_TYPES[type]; const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const skin = new THREE.MeshStandardMaterial({ color: type === 'knight' ? '#2a2a30' : '#5a524c', roughness: 0.85, metalness: type === 'knight' ? 0.6 : 0, emissive: '#000' });
  const ember = M('#ff5a1a', { e: '#ff4a10', ei: 3 });
  const torso = mesh(new THREE.CapsuleGeometry(0.32, 0.55, 4, 8), skin, 0, 1.15, 0); torso.rotation.x = 0.45; body.add(torso);
  const head = mesh(new THREE.SphereGeometry(0.22, 10, 8), skin, 0, 1.62, 0.28); body.add(head);
  for (const s of [-1, 1]) body.add(mesh(new THREE.SphereGeometry(0.045, 6, 4), ember, s * 0.08, 1.65, 0.47, false));
  for (let i = 0; i < 4; i++) body.add(mesh(new THREE.ConeGeometry(0.07, 0.35, 5), ember, rand(-0.15, 0.15), 1.45 - i * 0.12, -0.15 - i * 0.04, false)).rotation.x = -1.1;
  const arms = [];
  for (const s of [-1, 1]) {
    const a = new THREE.Group(); a.position.set(s * 0.38, 1.38, 0.15); body.add(a);
    a.add(mesh(new THREE.CapsuleGeometry(0.09, 0.75, 4, 6), skin, 0, -0.45, 0));
    const claw = mesh(new THREE.ConeGeometry(0.1, 0.35, 5), type === 'knight' ? M('#8a8a95', { m: 0.9, r: 0.3 }) : ember, 0, -0.95, 0.05, false); claw.rotation.x = Math.PI; a.add(claw);
    if (type === 'knight' && s < 0) { const bl = mesh(new THREE.BoxGeometry(0.1, 1.6, 0.03), M('#3a3a44', { m: 0.9, r: 0.3 }), 0, -1.6, 0); a.add(bl); bl.add(mesh(new THREE.BoxGeometry(0.03, 1.4, 0.04), ember, 0, 0, 0, false)); }
    arms.push(a);
  }
  const legs = [];
  for (const s of [-1, 1]) { const l = new THREE.Group(); l.position.set(s * 0.18, 0.78, 0); body.add(l); l.add(mesh(new THREE.CapsuleGeometry(0.1, 0.55, 4, 6), skin, 0, -0.38, 0)); legs.push(l); }
  if (type === 'knight') { const helm = mesh(new THREE.ConeGeometry(0.26, 0.5, 6), skin, 0, 1.85, 0.25); g.userData.helm = helm; body.add(helm); }
  g.scale.setScalar(T.scale);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, color: '#ffd54a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false }));
  flash.position.set(0, 1.9, 0.3); flash.scale.setScalar(0); g.add(flash);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return { g, body, arms, legs, skin, flash };
}
const flashTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,.9)'); gr.addColorStop(0.4, 'rgba(255,255,255,.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'lighter'; x.fillStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.moveTo(64, 0); x.lineTo(70, 58); x.lineTo(128, 64); x.lineTo(70, 70); x.lineTo(64, 128); x.lineTo(58, 70); x.lineTo(0, 64); x.lineTo(58, 58); x.closePath(); x.fill();
  return new THREE.CanvasTexture(c); })();

function spawnEnemy(type, x, z, camp) {
  const T = ENEMY_TYPES[type]; const m = buildEnemyMesh(type); scene.add(m.g);
  const e = { type, T, ...m, pos: new THREE.Vector3(x, heightAt(x, z), z), home: new THREE.Vector3(x, 0, z), yaw: rand(0, 6.28), hp: T.hp, maxHp: T.hp, daze: 0, state: 'idle', t: 0, atk: null, cd: rand(0.5, 1.5), stun: 0, hitT: 0, kb: new THREE.Vector3(), camp, alive: true, flashT: 0, wanderT: 0, wander: null, parried: false };
  enemies.push(e); return e;
}
const camps = [
  { x: 0, z: 25, list: ['ghoul', 'ghoul', 'ghoul'] },
  { x: 40, z: 60, list: ['ghoul', 'ghoul', 'ghoul', 'ghoul'] },
  { x: 85, z: 40, list: ['ghoul', 'ghoul', 'brute'] },
  { x: -50, z: 50, list: ['ghoul', 'ghoul', 'ghoul', 'brute'] },
  { x: -120, z: -20, list: ['ghoul', 'ghoul', 'ghoul'] },
  { x: -60, z: 150, list: ['knight', 'ghoul', 'ghoul'] },
  { x: 160, z: 160, list: ['brute', 'brute', 'ghoul'] },
  { x: 110, z: -60, list: ['ghoul', 'ghoul', 'ghoul', 'ghoul'] },
  { x: -10, z: 110, list: ['ghoul', 'brute', 'ghoul'] },
];
camps.forEach((c, ci) => { c.cleared = false; c.respawn = 0; c.list.forEach((t, i) => { const a = i / c.list.length * 6.28; spawnEnemy(t, c.x + Math.cos(a) * 4, c.z + Math.sin(a) * 4, ci); }); });

// ============================================================
// Combat
// ============================================================
let target = null;
function findTarget(range = 8, preferFacing = true) {
  let best = null, bs = 1e9; const fwd = player.yaw;
  for (const e of enemies) { if (!e.alive) continue; const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z; const d = Math.hypot(dx, dz); if (d > range) continue;
    const a = Math.abs(angDiff(fwd, Math.atan2(dx, dz))); const s = d + (preferFacing ? a * 2.5 : 0); if (s < bs) { bs = s; best = e; } }
  return best;
}
function startAction(def, kind) {
  const c = P(); const tgt = findTarget(def.bolt ? 20 : 9);
  if (tgt) { player.yaw = Math.atan2(tgt.pos.x - player.pos.x, tgt.pos.z - player.pos.z); target = tgt; }
  else if (moveInput.lengthSq() > 0) player.yaw = Math.atan2(moveInput.x, moveInput.z);
  player.action = { def, kind, t: 0, hitsDone: 0, tgt };
  if (def.invuln) player.iframes = Math.max(player.iframes, def.invuln);
  if (kind === 'ult') { game.ultCam = def.dur; document.getElementById('vignette').className = 'ult'; game.slowmo = 0; Audio.ult(); showPrompt(def.name, c.def.accent, 'Ultimate', 1.2); }
  else if (kind === 'ex' || kind === 'skill') { Audio.skill(); if (kind === 'ex') showPrompt(def.name, c.def.accent, 'EX Special', 0.9); }
  else Audio.swing();
  c.trail.active = true;
}
function doHit(def, kind) {
  const c = P(); const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const center = player.pos.clone();
  if (def.glyph) { const t = player.action.tgt && player.action.tgt.alive ? player.action.tgt.pos : player.pos.clone().addScaledVector(fwd, 4); center.copy(t); }
  if (def.bolt) { fireBolt(c, def); return; }
  if (def.blink) {
    const near = enemies.filter(e => e.alive && e.pos.distanceTo(player.pos) < def.range); const e = near[Math.floor(Math.random() * near.length)];
    if (e) { spawnGhost(c); player.pos.set(e.pos.x - Math.sin(player.yaw) * 1.5, player.pos.y, e.pos.z - Math.cos(player.yaw) * 1.5); player.yaw = Math.atan2(e.pos.x - player.pos.x, e.pos.z - player.pos.z); }
  }
  const color = c.def.accent; let hitAny = false;
  for (const e of enemies) {
    if (!e.alive) continue; const dx = e.pos.x - center.x, dz = e.pos.z - center.z; const d = Math.hypot(dx, dz);
    if (d > def.range + 0.5 * e.T.scale) continue;
    if (def.arc < 360 && !def.glyph) { const a = Math.abs(angDiff(player.yaw, Math.atan2(dx, dz))) * 180 / Math.PI; if (a > def.arc / 2 && d > 1.2) continue; }
    damageEnemy(e, def, kind); hitAny = true;
  }
  const arcPos = center.clone(); arcPos.y += 1.0;
  if (!def.glyph && def.arc < 360) spawnArc(arcPos, player.yaw, color, def.range * 0.85, def.pose === 'overhead' ? 1.4 : (def.pose === 'slashL' ? 0.25 : -0.25), (def.arc * Math.PI / 180) * 0.95);
  if (def.arc >= 360 && !def.glyph) spawnArc(arcPos, player.yaw, color, def.range * 0.8, 0, Math.PI * 2, 0.45);
  if (def.ring) spawnRing(center, color, def.range, 0.5);
  if (def.pillar) spawnPillar(center, color, 9, def.range * 0.3);
  if (def.glyph) { spawnRing(center, color, def.range * 1.1, 0.35); spawnSparks(center.clone().add(new THREE.Vector3(0, 0.5, 0)), color, 20, 10); }
  if (def.heavy) { game.shake = Math.max(game.shake, kind === 'ult' ? 0.6 : 0.3); if (!hitAny) Audio.heavy(); }
  if (hitAny) { game.hitstop = Math.max(game.hitstop, def.heavy ? CONFIG.heavyHitstop : CONFIG.hitstop); }
}
const bolts = [];
function fireBolt(c, def) {
  const s = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: c.def.accent })); const hand = new THREE.Vector3();
  c.weapon.main.getWorldPosition(hand); s.position.copy(hand); s.position.y = Math.max(s.position.y, player.pos.y + 1.2); scene.add(s);
  const tgt = player.action.tgt && player.action.tgt.alive ? player.action.tgt : findTarget(20);
  const dir = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  bolts.push({ m: s, tgt, dir, def, t: 0, color: c.def.accent }); Audio.tone(700, 'triangle', 0.15, 0.15, 1400);
}
function updateBolts(dt) {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i]; b.t += dt;
    if (b.tgt && b.tgt.alive) { const to = b.tgt.pos.clone().add(new THREE.Vector3(0, 1.1 * b.tgt.T.scale, 0)).sub(b.m.position); const d = to.length(); b.dir.lerp(to.normalize(), 0.35); if (d < 0.8) { damageEnemy(b.tgt, b.def, 'combo'); spawnSparks(b.m.position, b.color, 12, 7); game.hitstop = Math.max(game.hitstop, 0.04); kill(); continue; } }
    b.m.position.addScaledVector(b.dir, 26 * dt);
    if (b.t > 1.2) { kill(); continue; }
    function kill() { scene.remove(b.m); bolts.splice(i, 1); }
  }
}
function damageEnemy(e, def, kind, mul = 1) {
  const c = P(); const critChance = c.def.crit ?? 0.15; const crit = Math.random() < critChance;
  let dmg = def.dmg * c.def.atk * CONFIG.playerDmgMul * mul * rand(0.92, 1.08) * (crit ? 1.8 : 1);
  if (e.stun > 0) dmg *= CONFIG.stunDmgMul;
  dmg = Math.round(dmg);
  e.hp -= dmg; e.hitT = 0.12; e.flashT = 0.08;
  const wasStunned = e.stun > 0;
  if (!wasStunned) { e.daze += def.daze * (kind === 'chain' ? 2 : 1); if (e.daze >= e.T.daze) { e.daze = e.T.daze; e.stun = CONFIG.dazeStunTime; e.atk = null; e.state = 'stun'; onStagger(e); } }
  const kbDir = new THREE.Vector3(e.pos.x - player.pos.x, 0, e.pos.z - player.pos.z).normalize();
  e.kb.addScaledVector(kbDir, (def.heavy ? 6 : 2.5) / (e.T.elite ? 3 : 1));
  if (e.atk && !e.T.elite && def.heavy) { e.atk = null; e.state = 'recover'; e.t = 0; }
  const hp = e.pos.clone(); hp.y += 1.3 * e.T.scale;
  damageNumber(hp, dmg.toLocaleString(), crit ? 'crit' : '');
  spawnSparks(hp, crit ? '#ffe08a' : c.def.accent, crit ? 18 : 10, crit ? 11 : 8);
  Audio.hit(crit);
  c.energy = Math.min(CONFIG.energyMax, c.energy + CONFIG.energyPerHit);
  game.valor = Math.min(CONFIG.valorMax, game.valor + CONFIG.valorPerHit * (def.heavy ? 2 : 1));
  game.combo++; game.comboT = 2.5;
  target = e;
  if (e.hp <= 0) killEnemy(e);
}
function onStagger(e) {
  showPrompt('STAGGER', '#ffd54a', 'Chain Attack ▸ press Tab', 1.4);
  game.chain = { e, t: 2.2 }; game.slowmo = 0.9; game.slowmoScale = 0.35; game.shake = 0.25;
  spawnRing(e.pos, '#ffd54a', 5, 0.5, 1);
}
function killEnemy(e) {
  e.alive = false; e.state = 'dead'; e.t = 0; game.valor = Math.min(CONFIG.valorMax, game.valor + 4);
  spawnSparks(e.pos.clone().add(new THREE.Vector3(0, 1, 0)), '#ff7a3a', 30, 9);
  if (target === e) target = null;
  if (Math.random() < (e.T.elite ? 1 : 0.3)) { game.shards += e.T.boss ? 160 : e.T.elite ? 40 : 5; Audio.pickup(); }
  const camp = camps[e.camp]; if (enemies.filter(x => x.camp === e.camp && x.alive).length === 0) { camp.cleared = true; camp.respawn = CONFIG.respawnTime; showToast('Camp Cleared', '+20 Runeshards'); game.shards += 20; }
}
function hurtPlayer(e, a) {
  const c = P(); if (c.dead) return;
  const dmg = Math.round(e.T.atk * a.dmg * CONFIG.enemyDmgMul * c.def.def * rand(0.9, 1.1));
  c.hp = Math.max(0, c.hp - dmg); player.hurtT = 0.3; game.shake = 0.25; game.combo = 0;
  damageNumber(player.pos.clone().add(new THREE.Vector3(0, 1.8, 0)), '-' + dmg, 'player');
  Audio.hurt(); const v = document.getElementById('vignette'); v.className = 'hurt'; setTimeout(() => { if (v.className === 'hurt') v.className = ''; }, 180);
  const kb = new THREE.Vector3(player.pos.x - e.pos.x, 0, player.pos.z - e.pos.z).normalize(); player.vel.addScaledVector(kb, 6);
  if (player.action && player.action.kind !== 'ult' && player.action.kind !== 'ex') { player.action = null; P().trail.active = false; }
  if (c.hp <= 0) { c.dead = true; const next = party.findIndex(p => !p.dead); if (next < 0) defeat(); else switchTo(next, false); }
}

function switchTo(i, voluntary = true) {
  if (i === player.active || party[i].dead) return false;
  const old = P(); old.root.visible = false; old.trail.active = false; old.trail.pts.length = 0; old.trail.push(player.pos, player.pos);
  player.active = i; const c = P(); c.root.visible = true; spawnGhost(c); spawnRing(player.pos, c.def.accent, 2.5, 0.35);
  player.switchCd = CONFIG.switchCooldown; player.lastSwitch = game.time; player.action = null;
  Audio.swap(); refreshParty();
  if (!voluntary) return true;
  // Parry: switching right before a gold-flash hit lands
  const threat = enemies.find(e => e.alive && e.atk && e.atk.flash === 'gold' && e.state === 'windup' && (e.atk.windup - e.t) < CONFIG.parryWindow + 0.15 && e.pos.distanceTo(player.pos) < e.atk.range + 2);
  if (threat) { doParry(threat); return true; }
  // Chain attack: switch during stagger window
  if (game.chain && game.chain.e.alive) { const e = game.chain.e; game.chain = null; player.yaw = Math.atan2(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
    player.pos.set(e.pos.x - Math.sin(player.yaw) * 2, player.pos.y, e.pos.z - Math.cos(player.yaw) * 2);
    const d = { ...c.def.ex, name: 'Chain Attack', dmg: c.def.ex.dmg * 1.3, invuln: 1.0 }; startAction(d, 'chain'); showPrompt('Chain Attack', c.def.accent, c.def.name, 0.9); game.valor = Math.min(CONFIG.valorMax, game.valor + 10); }
  return true;
}
function doParry(e) {
  e.parried = true; e.atk = null; e.state = 'recover'; e.t = -0.4; e.daze = Math.min(e.T.daze, e.daze + e.T.daze * 0.35); if (e.daze >= e.T.daze) { e.stun = CONFIG.dazeStunTime; e.state = 'stun'; onStagger(e); }
  e.kb.set(e.pos.x - player.pos.x, 0, e.pos.z - player.pos.z).normalize().multiplyScalar(e.T.elite ? 5 : 12);
  player.iframes = 0.6; player.yaw = Math.atan2(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
  Audio.parry(); game.hitstop = 0.18; game.shake = 0.35; spawnSparks(e.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), '#ffe08a', 30, 12); spawnRing(e.pos, '#ffd54a', 4, 0.4, 1);
  showPrompt('PARRY', '#ffd54a', 'Assist', 0.9); game.valor = Math.min(CONFIG.valorMax, game.valor + 8); P().energy = Math.min(100, P().energy + 10);
  const d = { ...P().def.skill, dmg: P().def.skill.dmg * 1.2, lunge: 4, invuln: 0.5 }; startAction(d, 'assist');
}
function perfectDodge(e) {
  game.slowmo = CONFIG.perfectDodgeTime; game.slowmoScale = CONFIG.perfectDodgeSlowmo; game.counterWindow = CONFIG.perfectDodgeTime;
  player.iframes = Math.max(player.iframes, 0.6); Audio.perfect(); document.getElementById('vignette').className = 'dodge';
  showPrompt('Perfect Dodge', '#7ab8ff', 'Counter ▸ Attack', 1.0); game.valor = Math.min(CONFIG.valorMax, game.valor + 5);
  P().energy = Math.min(100, P().energy + 8);
}

// ============================================================
// UI
// ============================================================
const $ = id => document.getElementById(id);
function buildPartyUI() {
  $('party').innerHTML = party.map((c, i) => `<div class="pc" id="pc${i}" style="--acc:${c.def.accent}"><div class="por" style="background-image:url(${c.def.portrait})"><span class="key">${i + 1}</span></div><div class="info ts"><div class="nm">${c.def.name}<small id="hpn${i}"></small></div><div class="bar"><i id="hp${i}"></i></div><div class="bar en"><i id="en${i}"></i></div></div></div>`).join('');
}
function refreshParty() { party.forEach((c, i) => { $('pc' + i).classList.toggle('active', i === player.active); $('pc' + i).classList.toggle('dead', c.dead); }); document.documentElement.style.setProperty('--acc', P().def.accent); }
let promptTimer = 0;
function showPrompt(text, color, sub = '', dur = 1) { const p = $('prompt'); p.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`; p.style.color = color; p.classList.remove('hidden'); promptTimer = dur; }
let toastTimer;
function showToast(t, s) { const el = $('toast'); el.innerHTML = `${t}<small>${s}</small>`; el.classList.remove('hidden'); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 3000); }
function updateHUD(dt) {
  party.forEach((c, i) => { $('hp' + i).style.width = (c.hp / c.maxHp * 100) + '%'; $('en' + i).style.width = c.energy + '%'; $('hpn' + i).textContent = Math.ceil(c.hp); });
  const c = P(); const e = c.energy / 100;
  $('e-arc').style.strokeDashoffset = 119.4 * (1 - e); $('sk-e').querySelector('.ring').classList.toggle('ready', c.energy >= CONFIG.exCost);
  $('e-label').textContent = c.energy >= CONFIG.exCost ? 'EX · ' + c.def.ex.name : c.def.skill.name;
  $('q-arc').style.strokeDashoffset = 119.4 * (1 - game.valor / 100); $('sk-q').querySelector('.ring').classList.toggle('ready', game.valor >= 100);
  $('sk-dodge').classList.toggle('cool', player.dodgeCd > 0);
  if (target && target.alive && target.pos.distanceTo(player.pos) < 30) {
    $('target').classList.remove('hidden'); $('t-name').textContent = target.T.name; $('t-tag').textContent = target.T.boss ? 'BOSS' : target.T.elite ? 'ELITE' : '';
    $('t-hp').style.width = Math.max(0, target.hp / target.maxHp * 100) + '%'; $('t-daze').style.width = (target.daze / target.T.daze * 100) + '%'; $('target').classList.toggle('stun', target.stun > 0);
  } else $('target').classList.add('hidden');
  if (game.combo > 1) { $('combo').classList.remove('hidden'); $('combo-n').textContent = game.combo; } else $('combo').classList.add('hidden');
  $('shard-n').textContent = game.shards;
  if (promptTimer > 0) { promptTimer -= dt; if (promptTimer <= 0) $('prompt').classList.add('hidden'); }
  // region
  let reg = 'Frontier Wilds'; let sub = 'Open country'; for (const r of REGIONS) if (Math.hypot(player.pos.x - r.x, player.pos.z - r.z) < r.r) { reg = r.name; sub = r.sub; break; }
  if (reg !== game.region) { game.region = reg; $('region').textContent = reg; if (game.time > 1) showToast(reg, sub); }
}
// minimap — north-up (screen up = +Z, screen right = -X, matching the starting camera view)
const mm = $('minimap'), mctx = mm.getContext('2d'); const MAPN = 256; const mapImg = document.createElement('canvas'); mapImg.width = mapImg.height = MAPN;
{ const x = mapImg.getContext('2d'); const d = x.createImageData(MAPN, MAPN);
  for (let j = 0; j < MAPN; j++) for (let i = 0; i < MAPN; i++) { const wx = -(i / (MAPN - 1) * 2 - 1) * WORLD, wz = -(j / (MAPN - 1) * 2 - 1) * WORLD; const h = heightAt(wx, wz); const k = (j * MAPN + i) * 4;
    let r, g, b; if (h < WATER_Y) { r = 50; g = 95; b = 120; } else if (h > 38) { r = 220; g = 222; b = 225; } else { const t = clamp((h + 10) / 50, 0, 1); r = 70 + t * 60; g = 95 + t * 40; b = 55 + t * 40; }
    d.data[k] = r; d.data[k + 1] = g; d.data[k + 2] = b; d.data[k + 3] = 255; }
  x.putImageData(d, 0, 0); }
function drawMinimap() {
  const S = 180, R = 90, view = 80, k = R / view; // world units shown from center to edge
  const toMap = (x, z) => [R - (x - player.pos.x) * k, R - (z - player.pos.z) * k];
  mctx.save(); mctx.clearRect(0, 0, S, S); mctx.beginPath(); mctx.arc(R, R, R - 1, 0, 6.29); mctx.clip();
  const pxPerWorld = MAPN / (WORLD * 2), sc = k / pxPerWorld;
  const ci = (-player.pos.x / WORLD + 1) / 2 * (MAPN - 1), cj = (-player.pos.z / WORLD + 1) / 2 * (MAPN - 1);
  mctx.imageSmoothingEnabled = true; mctx.drawImage(mapImg, R - ci * sc, R - cj * sc, MAPN * sc, MAPN * sc);
  mctx.fillStyle = 'rgba(0,0,0,.15)'; mctx.fillRect(0, 0, S, S);
  for (const c of crystals) if (c.alive) { const [x, y] = toMap(c.x, c.z); mctx.fillStyle = '#ffb340'; mctx.fillRect(x - 2, y - 2, 4, 4); }
  for (const e of enemies) if (e.alive) { const [x, y] = toMap(e.pos.x, e.pos.z); mctx.fillStyle = e.T.boss ? '#ff2a2a' : e.T.elite ? '#ff7a3a' : '#e04a4a'; mctx.beginPath(); mctx.arc(x, y, e.T.boss ? 5 : e.T.elite ? 4 : 2.5, 0, 6.29); mctx.fill(); }
  { const [x, y] = toMap(KEEP.x, KEEP.z); mctx.fillStyle = '#ffd54a'; mctx.font = '700 16px Barlow Condensed'; mctx.textAlign = 'center'; mctx.fillText('♜', x, y + 5); }
  // camera view cone
  mctx.translate(R, R); mctx.rotate(-(camYaw + Math.PI)); mctx.fillStyle = 'rgba(255,255,255,.12)'; mctx.beginPath(); mctx.moveTo(0, 0); mctx.arc(0, 0, 40, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); mctx.closePath(); mctx.fill();
  mctx.restore();
  mctx.save(); mctx.translate(R, R); mctx.rotate(-player.yaw); mctx.fillStyle = '#fff'; mctx.strokeStyle = '#000'; mctx.lineWidth = 1.5; mctx.beginPath(); mctx.moveTo(0, -8); mctx.lineTo(6, 6); mctx.lineTo(0, 3); mctx.lineTo(-6, 6); mctx.closePath(); mctx.stroke(); mctx.fill(); mctx.restore();
  mctx.fillStyle = 'rgba(255,255,255,.7)'; mctx.font = '600 12px Barlow Condensed'; mctx.textAlign = 'center'; mctx.fillText('N', R, 13);
}

// ============================================================
// Update
// ============================================================
const moveInput = new THREE.Vector3();
function resolveCollisions(p, r) {
  for (const c of colliders) { const dx = p.x - c.x, dz = p.z - c.z; const d2 = dx * dx + dz * dz, rr = c.r + r; if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2); p.x = c.x + dx / d * rr; p.z = c.z + dz / d * rr; } }
  for (const b of boxes) { if (p.x > b.minX - r && p.x < b.maxX + r && p.z > b.minZ - r && p.z < b.maxZ + r) {
    const dl = p.x - (b.minX - r), dr = (b.maxX + r) - p.x, db = p.z - (b.minZ - r), df = (b.maxZ + r) - p.z; const m = Math.min(dl, dr, db, df);
    if (m === dl) p.x = b.minX - r; else if (m === dr) p.x = b.maxX + r; else if (m === db) p.z = b.minZ - r; else p.z = b.maxZ + r; } }
  const lim = WORLD * 0.97; p.x = clamp(p.x, -lim, lim); p.z = clamp(p.z, -lim, lim);
}
function updatePlayer(dt, rdt) {
  const c = P();
  // input -> camera-relative movement
  moveInput.set(0, 0, 0);
  const f = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw)).negate(); // camera forward on ground
  const fwd = new THREE.Vector3(Math.sin(camYaw + Math.PI), 0, Math.cos(camYaw + Math.PI));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  if (keys.KeyW) moveInput.add(fwd); if (keys.KeyS) moveInput.sub(fwd); if (keys.KeyD) moveInput.add(right); if (keys.KeyA) moveInput.sub(right);
  if (moveInput.lengthSq() > 0) moveInput.normalize();

  // timers
  player.dodgeCd -= dt; player.iframes -= dt; player.switchCd -= rdt; player.hurtT -= dt;
  c.energy = Math.min(CONFIG.energyMax, c.energy + CONFIG.energyRegen * dt);
  for (const o of party) if (o !== c && !o.dead) o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.01 * dt);

  // switching
  let sw = -1; if (pressed.Tab) { for (let k = 1; k <= 3; k++) { const i = (player.active + k) % 3; if (!party[i].dead) { sw = i; break; } } }
  ['Digit1', 'Digit2', 'Digit3'].forEach((k, i) => { if (pressed[k]) sw = i; });
  if (sw >= 0 && player.switchCd <= 0) switchTo(sw);

  // dodge
  if ((pressed.ShiftLeft || pressed.ShiftRight || pressed.KeyK || pressed.Dodge) && player.dodgeCd <= 0 && !(player.action && player.action.kind === 'ult')) {
    player.action = null; c.trail.active = false;
    player.dodgeT = CONFIG.dodgeTime; player.dodgeCd = CONFIG.dodgeCooldown + CONFIG.dodgeTime; player.iframes = CONFIG.dodgeIFrames; player.dodgeStart = game.time;
    if (moveInput.lengthSq() > 0) player.dodgeDir.copy(moveInput); else player.dodgeDir.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    if (moveInput.lengthSq() > 0) player.yaw = Math.atan2(moveInput.x, moveInput.z);
    Audio.dodge(); spawnGhost(c);
  }
  // attacks
  if (mouseDown || keys.KeyJ) { mouseDownT += rdt; if (!heavyFired && mouseDownT > 0.38 && !player.action && player.dodgeT <= 0) { heavyFired = true; startAction(c.def.heavy, 'heavy'); } }
  if (pressed.KeyJ) pressAttack();
  if (pressed.Attack) {
    if (game.counterWindow > 0 && player.dodgeT <= 0.1) { game.counterWindow = 0; game.slowmo = 0.25; const d = { ...c.def.heavy, dmg: c.def.heavy.dmg * 1.4, daze: c.def.heavy.daze * 1.5, invuln: 0.6, lunge: 9 }; player.dodgeT = 0; startAction(d, 'counter'); showPrompt('Dodge Counter', c.def.accent, '', 0.7); }
    else if (!player.action && player.dodgeT <= 0) { if (player.comboT <= 0) player.comboIdx = 0; startAction(c.def.combo[player.comboIdx], 'combo'); }
    else if (player.action && player.action.kind === 'combo') player.queued = true;
  }
  if (pressed.KeyE && (!player.action || player.action.t > player.action.def.dur * 0.5) && player.dodgeT <= 0) {
    if (c.energy >= CONFIG.exCost) { c.energy -= CONFIG.exCost; startAction(c.def.ex, 'ex'); } else startAction(c.def.skill, 'skill');
  }
  if (pressed.KeyQ && game.valor >= CONFIG.valorMax && !(player.action && player.action.kind === 'ult')) { game.valor = 0; startAction(c.def.ult, 'ult'); }
  if (pressed.Space && player.grounded && !player.action && player.dodgeT <= 0) { player.vy = CONFIG.jumpVel; player.grounded = false; }

  // motion
  const v = new THREE.Vector3();
  if (player.dodgeT > 0) {
    player.dodgeT -= dt; const k = CONFIG.dodgeDist / CONFIG.dodgeTime; v.copy(player.dodgeDir).multiplyScalar(k * (0.6 + player.dodgeT / CONFIG.dodgeTime * 0.8));
    if (Math.random() < 0.5) spawnGhost(c);
  } else if (player.action) {
    const a = player.action, d = a.def; a.t += dt; const nt = a.t / d.dur;
    // lunge (forward motion concentrated before first hit)
    const lungeK = 1 - smooth(d.hits[0] * 0.3, d.hits[0] + 0.05, nt);
    if (d.lunge) { let lunge = d.lunge; if (a.tgt && a.tgt.alive && d.lunge > 0) { const dist = Math.hypot(a.tgt.pos.x - player.pos.x, a.tgt.pos.z - player.pos.z) - 1.4 * a.tgt.T.scale; lunge = clamp(dist * 2.2, 0, d.lunge); } v.set(Math.sin(player.yaw), 0, Math.cos(player.yaw)).multiplyScalar(lunge * lungeK * 2.2); }
    while (a.hitsDone < d.hits.length && nt >= d.hits[a.hitsDone]) { doHit(d, a.kind); a.hitsDone++; }
    if (a.kind === 'combo' && player.queued && nt > 0.55) { player.queued = false; player.comboIdx = (player.comboIdx + 1) % c.def.combo.length; player.comboT = 0.8; startAction(c.def.combo[player.comboIdx], 'combo'); }
    else if (nt >= 1) { if (a.kind === 'combo') { player.comboIdx = (player.comboIdx + 1) % c.def.combo.length; player.comboT = 0.55; } player.action = null; c.trail.active = false; if (a.kind === 'ult') { document.getElementById('vignette').className = ''; } }
  } else {
    const spd = CONFIG.moveSpeed; v.copy(moveInput).multiplyScalar(spd);
    if (moveInput.lengthSq() > 0) { const ty = Math.atan2(moveInput.x, moveInput.z); player.yaw += angDiff(player.yaw, ty) * Math.min(1, dt * 14); }
  }
  player.comboT -= dt;
  // knockback/velocity decay
  v.add(player.vel); player.vel.multiplyScalar(Math.pow(0.02, dt));
  player.pos.x += v.x * dt; player.pos.z += v.z * dt;
  resolveCollisions(player.pos, 0.4);
  // vertical
  const gh = Math.max(heightAt(player.pos.x, player.pos.z), WATER_Y - 0.9);
  player.vy -= CONFIG.gravity * dt; player.pos.y += player.vy * dt;
  if (player.pos.y <= gh) { player.pos.y = gh; player.vy = 0; player.grounded = true; }
  // crystals
  for (const cr of crystals) if (cr.alive && Math.hypot(cr.x - player.pos.x, cr.z - player.pos.z) < 1.5) { cr.alive = false; scene.remove(cr.m); game.shards += 10; Audio.pickup(); spawnSparks(cr.m.position, '#ffc86a', 18, 6); damageNumber(cr.m.position, '+10 ◆', 'crit'); }

  // animation
  const speed = Math.hypot(v.x, v.z);
  player.run = lerp(player.run, player.action || player.dodgeT > 0 ? 0 : clamp(speed / CONFIG.moveSpeed, 0, 1), Math.min(1, dt * 10));
  player.phase += speed * dt * 1.35;
  let pose;
  if (player.action) { const a = player.action; pose = actionPose(a.def.pose, a.t / a.def.dur, a.def.hits[0], c.weapon.kind); }
  else if (player.dodgeT > 0) { pose = basePose(); pose.torsoX = 0.6; pose.hipsY = 0.7; pose.rL = -1.2; pose.rK = 1.4; pose.lL = -0.6; pose.lK = 1.6; pose.rS = [0.8, 0, -0.5]; pose.lS = [0.8, 0, 0.5]; }
  else { pose = locoPose(basePose(), player.phase, player.run, !player.grounded, c.weapon.kind); const idle = Math.sin(game.time * 2) * 0.015; pose.bodyY += idle; }
  if (player.hurtT > 0) { pose.torsoX -= 0.4; }
  applyPose(c, pose);
  if (c.body.userData.cape) c.body.userData.cape.rotation.x = 0.2 + player.run * 0.6 + Math.sin(game.time * 6) * 0.05;
  c.root.position.copy(player.pos); c.root.rotation.y = player.yaw;
  // trail
  const wm = c.weapon.main; c.root.updateMatrixWorld(true);
  if (wm.userData.base) { c.trail.push(wm.localToWorld(wm.userData.base.clone()), wm.localToWorld(wm.userData.tip.clone())); }
  if (c.weapon.off && c.weapon.kind === 'daggers') { /* single trail on main blade */ }
}

function updateEnemies(dt) {
  for (const e of enemies) {
    if (!e.alive) {
      if (e.state === 'dead') { e.t += dt; e.g.position.y = e.pos.y - e.t * 1.2; e.body.rotation.x = Math.min(1.4, e.t * 3); if (e.t > 1.4) { e.state = 'gone'; e.g.visible = false; } }
      continue;
    }
    const T = e.T; e.t += dt; e.cd -= dt; e.hitT -= dt; e.flashT -= dt;
    const dx = player.pos.x - e.pos.x, dz = player.pos.z - e.pos.z; const dist = Math.hypot(dx, dz); const toYaw = Math.atan2(dx, dz);
    const mv = new THREE.Vector3();
    if (e.stun > 0) { e.stun -= dt; e.state = 'stun'; if (e.stun <= 0) { e.daze = 0; e.state = 'chase'; } }
    else if (e.atk) {
      const a = e.atk;
      if (e.state === 'windup') {
        e.yaw += angDiff(e.yaw, toYaw) * Math.min(1, dt * (e.t < a.windup * 0.6 ? 6 : 1.5));
        const fl = a.windup - e.t; // flash ramps up just before the strike
        const fs = fl < 0.4 ? Math.sin((1 - fl / 0.4) * Math.PI) : 0; e.flash.scale.setScalar(fs * 2.6 / T.scale); e.flash.material.color.set(a.flash === 'gold' ? '#ffd54a' : '#ff3030');
        if (fl < 0.4 && !e.flashed) { e.flashed = true; Audio.flash(a.flash === 'red'); }
        if (e.t >= a.windup) { e.state = 'strike'; e.t = 0; e.struck = false; e.aimed = e.pos.distanceTo(player.pos) < a.range + 2; e.flash.scale.setScalar(0); }
      } else if (e.state === 'strike') {
        const lungeT = 0.18; if (e.t < lungeT) mv.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)).multiplyScalar(a.lunge * 2.5);
        if (!e.struck && e.t >= lungeT * 0.6) {
          e.struck = true;
          const inRange = dist < a.range * (T.scale > 1 ? 1 : 1) + 0.5 && (a.arc >= 360 || Math.abs(angDiff(e.yaw, toYaw)) * 180 / Math.PI < a.arc / 2 + 15);
          if (a.arc >= 360) spawnRing(e.pos, '#ff4a2a', a.range, 0.35); else spawnArc(e.pos.clone().add(new THREE.Vector3(0, 1, 0)), e.yaw, a.flash === 'gold' ? '#ffcc55' : '#ff4a2a', a.range * 0.8, 0, a.arc * Math.PI / 180, 0.4);
          // Perfect dodge is checked with extra reach, since the dodge itself carries you out of the hit
          const dodgedNear = (e.aimed || dist < a.range + 4) && player.dodgeStart !== undefined && game.time - player.dodgeStart < CONFIG.perfectDodgeWindow + 0.12 && game.counterWindow <= 0;
          if (dodgedNear) perfectDodge(e);
          else if (inRange) {
            if (player.iframes > 0) { /* evaded */ }
            else hurtPlayer(e, a);
          }
        }
        if (e.t > lungeT + 0.1) { e.state = 'recover'; e.t = 0; }
      } else if (e.state === 'recover') { if (e.t >= a.rec) { e.atk = null; e.state = 'chase'; e.cd = rand(0.6, 1.8) * (T.boss ? 0.6 : 1); } }
    } else {
      if (e.state === 'recover' && e.t < 0) {} // parried stagger
      else if (dist < T.aggro && !P().dead) {
        e.state = 'chase'; e.yaw += angDiff(e.yaw, toYaw) * Math.min(1, dt * 6);
        const want = 1.8 * T.scale;
        // circle/strafe a bit when on cooldown so groups don't stack
        if (dist > want) mv.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)).multiplyScalar(T.speed);
        else if (e.cd > 0) mv.set(Math.cos(e.yaw), 0, -Math.sin(e.yaw)).multiplyScalar(T.speed * 0.35 * (e.camp % 2 ? 1 : -1));
        const attackersNow = enemies.filter(o => o.alive && o.atk).length;
        if (e.cd <= 0 && dist < Math.max(...T.attacks.map(a => a.range)) + 2.5 && attackersNow < 2) {
          const opts = T.attacks.filter(a => dist < a.range + (a.lunge > 5 ? 4 : 1.2)); const a = opts[Math.floor(Math.random() * opts.length)] || T.attacks[0];
          e.atk = a; e.state = 'windup'; e.t = 0; e.flashed = false;
        }
      } else {
        // wander near home / return
        const hx = e.home.x - e.pos.x, hz = e.home.z - e.pos.z; const hd = Math.hypot(hx, hz);
        if (hd > 10) { e.yaw += angDiff(e.yaw, Math.atan2(hx, hz)) * Math.min(1, dt * 4); mv.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)).multiplyScalar(T.speed * 0.6); if (e.hp < e.maxHp) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.2 * dt); }
        else { e.state = 'idle'; e.wanderT -= dt; if (e.wanderT <= 0) { e.wanderT = rand(2, 5); e.wander = Math.random() < 0.5 ? null : rand(0, 6.28); } if (e.wander != null) { e.yaw += angDiff(e.yaw, e.wander) * Math.min(1, dt * 2); mv.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)).multiplyScalar(1.2); } }
      }
    }
    // separation
    for (const o of enemies) { if (o === e || !o.alive) continue; const sx = e.pos.x - o.pos.x, sz = e.pos.z - o.pos.z; const d = Math.hypot(sx, sz); const rr = 0.9 * (e.T.scale + o.T.scale) * 0.6; if (d < rr && d > 0.01) { mv.x += sx / d * (rr - d) * 6; mv.z += sz / d * (rr - d) * 6; } }
    if (dist < 0.9 * T.scale && dist > 0.01) { mv.x -= dx / dist * 4; mv.z -= dz / dist * 4; }
    mv.add(e.kb); e.kb.multiplyScalar(Math.pow(0.004, dt));
    e.pos.x += mv.x * dt; e.pos.z += mv.z * dt; resolveCollisions(e.pos, 0.5 * T.scale);
    e.pos.y = Math.max(heightAt(e.pos.x, e.pos.z), WATER_Y - 0.9);
    // animate
    e.g.position.copy(e.pos); e.g.rotation.y = e.yaw;
    const sp = Math.hypot(mv.x, mv.z); e.phase = (e.phase || 0) + sp * dt * 1.6; const s = Math.sin(e.phase);
    e.legs[0].rotation.x = s * 0.7 * Math.min(1, sp / 3); e.legs[1].rotation.x = -s * 0.7 * Math.min(1, sp / 3);
    let ax = -0.4 + s * 0.3, bodyX = 0, bob = 0;
    if (e.atk && e.state === 'windup') { const k = smooth(0, e.atk.windup, e.t); ax = lerp(-0.4, -2.8, k); bodyX = -0.25 * k; }
    if (e.atk && e.state === 'strike') { ax = lerp(-2.8, 0.4, smooth(0, 0.12, e.t)); bodyX = 0.35; }
    if (e.atk && e.atk.arc >= 360 && e.state === 'strike') { e.body.rotation.y = smooth(0, 0.25, e.t) * Math.PI * 2; } else e.body.rotation.y = 0;
    if (e.stun > 0) { ax = 0.3; bodyX = 0.5 + Math.sin(game.time * 8) * 0.05; bob = -0.15; }
    if (e.hitT > 0) bodyX -= 0.3;
    e.arms[0].rotation.x = ax; e.arms[1].rotation.x = e.atk && e.atk.name === 'claw' ? -0.4 : ax; e.body.rotation.x = bodyX; e.body.position.y = bob;
    e.skin.emissive.setRGB(e.flashT > 0 ? 0.55 : (e.stun > 0 ? 0.25 : 0), e.flashT > 0 ? 0.42 : (e.stun > 0 ? 0.2 : 0), e.flashT > 0 ? 0.3 : 0);
    if (e.state !== 'windup') e.flash.scale.setScalar(0);
  }
  // camp respawn
  camps.forEach((c, ci) => { if (!c.cleared) return; c.respawn -= dt; if (c.respawn <= 0 && Math.hypot(player.pos.x - c.x, player.pos.z - c.z) > 60) {
    c.cleared = false; for (const e of enemies.filter(x => x.camp === ci)) { scene.remove(e.g); enemies.splice(enemies.indexOf(e), 1); }
    c.list.forEach((t, i) => { const a = i / c.list.length * 6.28; spawnEnemy(t, c.x + Math.cos(a) * 4, c.z + Math.sin(a) * 4, ci); }); } });
}

// camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
function updateCamera(dt, rdt) {
  const tgt = player.pos.clone(); tgt.y += CONFIG.camHeight;
  let dist = CONFIG.camDist; let pitch = camPitch; let yaw = camYaw;
  if (game.ultCam > 0) { game.ultCam -= dt; const k = Math.sin(clamp(1 - game.ultCam / (P().def.ult.dur), 0, 1) * Math.PI); dist = lerp(dist, 9.5, k); pitch = lerp(pitch, 0.55, k); yaw = camYaw + k * 0.6; }
  // auto-recenter behind player slightly while moving and not using mouse
  const off = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist);
  const want = tgt.clone().add(off);
  const gh = heightAt(want.x, want.z) + 0.6; if (want.y < gh) want.y = gh;
  if (game.snapCam) { game.snapCam = false; camPos.copy(want); camLook.copy(tgt); }
  camPos.lerp(want, 1 - Math.pow(0.0005, rdt)); camLook.lerp(tgt, 1 - Math.pow(0.0001, rdt));
  camera.position.copy(camPos);
  if (game.shake > 0) { game.shake = Math.max(0, game.shake - rdt * 1.6); const s = game.shake * game.shake * 0.6; camera.position.add(new THREE.Vector3(rand(-s, s), rand(-s, s), rand(-s, s))); }
  camera.lookAt(camLook);
  const fovT = player.dodgeT > 0 ? 70 : (game.slowmo > 0 ? 56 : 62); camera.fov = lerp(camera.fov, fovT, Math.min(1, rdt * 8)); camera.updateProjectionMatrix();
  sun.position.set(player.pos.x + 60, player.pos.y + 70, player.pos.z + 80); sun.target.position.copy(player.pos);
}

// ============================================================
// Main loop
// ============================================================
function step(rdt) {
  // real dt -> game dt with hitstop + slowmo
  let scale = 1;
  if (game.hitstop > 0) { game.hitstop -= rdt; scale = 0.04; }
  else if (game.slowmo > 0) { game.slowmo -= rdt; scale = game.slowmoScale; if (game.slowmo <= 0) { const v = $('vignette'); if (v.className === 'dodge') v.className = ''; } }
  if (game.counterWindow > 0) game.counterWindow -= rdt;
  if (game.chain) { game.chain.t -= rdt; if (game.chain.t <= 0) game.chain = null; }
  // The player moves at a higher rate in perfect dodge slow-mo (time feels slowed for enemies)
  const edt = rdt * scale; const pdt = game.hitstop > 0 ? rdt * 0.04 : (game.counterWindow > 0 ? rdt * 0.85 : edt);
  game.time += rdt;
  updatePlayer(pdt, rdt); updateEnemies(edt); updateBolts(pdt); updateFx(pdt);
  if (game.comboT > 0) { game.comboT -= rdt; if (game.comboT <= 0) game.combo = 0; }
  for (const c of crystals) if (c.alive) { c.m.rotation.y += rdt * 1.5; c.m.position.y = c.base + Math.sin(game.time * 2 + c.x) * 0.15; }
  if (world.gear) world.gear.rotation.z += rdt * 0.2;
  // Arrow keys also turn the camera (useful on trackpads)
  if (keys.ArrowLeft) camYaw += rdt * 2.4; if (keys.ArrowRight) camYaw -= rdt * 2.4;
  if (keys.ArrowUp) camPitch = clamp(camPitch - rdt * 1.2, -0.35, 1.1); if (keys.ArrowDown) camPitch = clamp(camPitch + rdt * 1.2, -0.35, 1.1);
  updateCamera(edt, rdt); updateDmgNumbers(rdt); updateHUD(rdt);
  for (const k in pressed) delete pressed[k];
}
let last = performance.now(), frame = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const rdt = Math.min(0.05, (now - last) / 1000); last = now;
  if (game.mode === 'play') step(rdt);
  else if (game.mode === 'title') { camYaw += rdt * 0.05; updateCamera(rdt, rdt); }
  if (game.mode === 'play' && ++frame % 3 === 0) drawMinimap();
  if (useBloom) composer.render(); else renderer.render(scene, camera);
  autoScale(rdt);
}
// Adaptive resolution: drops render scale when FPS is low (integrated GPUs), raises it back when there's headroom
let pr = Math.min(devicePixelRatio, CONFIG.maxPixelRatio), fpsAcc = 0, fpsN = 0;
function autoScale(rdt) {
  fpsAcc += rdt; fpsN++;
  if (fpsAcc < 2) return;
  const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
  let np = pr;
  if (fps < 45) np = Math.max(0.5, pr - 0.15); else if (fps > 58) np = Math.min(Math.min(devicePixelRatio, CONFIG.maxPixelRatio), pr + 0.1);
  if (Math.abs(np - pr) > 0.01) { pr = np; renderer.setPixelRatio(pr); composer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); }
}

// ============================================================
// Flow
// ============================================================
function startGame() {
  Audio.init(); $('title').classList.add('hidden'); $('hud').classList.remove('hidden');
  game.mode = 'play'; buildPartyUI(); party[0].root.visible = true; refreshParty();
  camYaw = Math.PI; camPitch = 0.28; player.yaw = 0; game.snapCam = true;
  setTimeout(() => showToast('Ironveil Keep', 'Ash Ghouls sighted on the north road'), 300);
}
function defeat() { game.mode = 'defeat'; $('defeat').classList.remove('hidden');  }
function respawn() { game.snapCam = true;
  party.forEach(c => { c.hp = c.maxHp; c.dead = false; c.root.visible = false; c.energy = 30; });
  player.active = 0; party[0].root.visible = true; player.pos.set(SPAWN.x, heightAt(SPAWN.x, SPAWN.z), SPAWN.z); player.action = null; game.combo = 0;
  for (const e of enemies) if (e.alive) { e.pos.copy(e.home); e.hp = e.maxHp; e.daze = 0; e.atk = null; e.stun = 0; }
  $('defeat').classList.add('hidden'); game.mode = 'play'; refreshParty();
}
function setPaused(p) { if (p && game.mode === 'play') { game.mode = 'pause'; $('pause').classList.remove('hidden');  } else if (!p && game.mode === 'pause') { game.mode = 'play'; $('pause').classList.add('hidden'); last = performance.now(); } }
$('start-btn').addEventListener('click', startGame);
$('resume-btn').addEventListener('click', () => setPaused(false));
$('respawn-btn').addEventListener('click', respawn);
addEventListener('keydown', e => { if (e.code === 'Escape' || e.code === 'KeyP') setPaused(game.mode === 'play'); });
$('sens').addEventListener('input', e => sens = +e.target.value);
$('vol').addEventListener('input', e => Audio.setVol(+e.target.value));
$('bloom').addEventListener('change', e => useBloom = e.target.checked);
$('shadows').addEventListener('change', e => { renderer.shadowMap.enabled = e.target.checked; scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); });

camPos.set(SPAWN.x, 12, SPAWN.z - 20); camLook.set(0, 5, 0);
requestAnimationFrame(loop);

// ============================================================
// Test hooks
// ============================================================
window.advanceTime = (ms) => { const n = Math.max(1, Math.round(ms / (1000 / 60))); for (let i = 0; i < n; i++) { if (game.mode === 'play') step(1 / 60); } if (useBloom) composer.render(); else renderer.render(scene, camera); };
window.render_game_to_text = () => JSON.stringify({
  coords: 'x east, z north(+z away from keep), y up',
  mode: game.mode, hero: P().def.name, heroes: party.map(c => ({ n: c.def.name, hp: Math.round(c.hp), en: Math.round(c.energy), dead: c.dead })),
  pos: [player.pos.x.toFixed(1), player.pos.y.toFixed(1), player.pos.z.toFixed(1)], yaw: player.yaw.toFixed(2), action: player.action ? player.action.kind + ':' + player.action.def.pose : null,
  dodging: player.dodgeT > 0, valor: Math.round(game.valor), combo: game.combo, shards: game.shards, region: game.region,
  nearbyEnemies: enemies.filter(e => e.alive && e.pos.distanceTo(player.pos) < 25).map(e => ({ t: e.type, hp: Math.round(e.hp), daze: Math.round(e.daze), stun: e.stun > 0, state: e.state, d: e.pos.distanceTo(player.pos).toFixed(1) })),
});
window.__game = { game, player, party, enemies, keys, pressed, startGame, step, setCam: (y, p) => { camYaw = y; camPitch = p; } };
