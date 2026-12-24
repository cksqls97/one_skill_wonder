import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { outlineMat, Scarf } from './kit.js';
import { hero, thug, gunner, weaver, animate } from './models.js';
import * as F from './fx.js';
import { city, reflect } from './city.js';

/** 몸을 카메라 쪽으로 젖혀 위에서 봐도 얼굴이 보이게 */
const LEAN = 0.2;
const CUT_TIME = 0.5;
const VIEW = { w: 640, h: 360 }, PIXEL_H = 480;
const opt = { scene: 'look', style: 'cel', tilt: 48, zoom: 1, act: 'auto', yaw: NaN, keep: '' };
for (const [k, v] of new URLSearchParams(location.search)) if (k in opt) opt[k] = ['tilt', 'zoom', 'yaw'].includes(k) ? +v : v;
const cv = document.getElementById('c');
const R = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
R.shadowMap.enabled = true;
R.shadowMap.type = T.PCFShadowMap;
const S = new T.Scene();
S.background = new T.Color('#090b18');
const cam = new T.OrthographicCamera(-VIEW.w / 2, VIEW.w / 2, VIEW.h / 2, -VIEW.h / 2, 1, 3000);
S.add(new T.HemisphereLight('#93a8ff', '#4a2c60', 1.25));
const sun = new T.DirectionalLight('#cfe0ff', 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 1.2;
Object.assign(sun.shadow.camera, { left: -460, right: 460, top: 460, bottom: -460, near: 10, far: 1200 });
S.add(sun, sun.target);
const point = (c, i, d) => { const l = new T.PointLight(c, i, d, 0); S.add(l); return l; };
point('#ff2a6d', 3, 300).position.set(-150, 60, -150);
point('#05d9e8', 2.6, 300).position.set(180, 60, -150);
const fxl = [0, 1, 2].map(() => point('#00b4ff', 0, 150));
const town = city(S), sparks = new F.Sparks(S);
const target = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
const comp = new EffectComposer(R, target);
comp.addPass(new RenderPass(S, cam));
comp.addPass(new UnrealBloomPass(new T.Vector2(2, 2), 0.36, 0.5, 0.95));
comp.addPass(new OutputPass());

// 비침: 장면을 위아래로 뒤집어 작은 그림에 한 번 더 그림
const refl = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType });
reflect.uRef.value = refl.texture;
function mirror() {
  town.skip.forEach((o) => { o.visible = false; });
  outlineMat.visible = false;
  cam.layers.disable(1);
  S.scale.y = -1;
  R.shadowMap.autoUpdate = false;
  R.setRenderTarget(refl);
  R.render(S, cam);
  R.setRenderTarget(null);
  R.shadowMap.autoUpdate = true;
  S.scale.y = 1;
  cam.layers.enable(1);
  outlineMat.visible = true;
  town.skip.forEach((o) => { o.visible = true; });
}
const draw = () => { mirror(); comp.render(); };

const lamp = point('#8fe9ff', 1.5, 120);
const you = hero();
you.root.scale.setScalar(1.26);
S.add(you.root);
const P = { x: 0, z: 20, yaw: 0, ph: 0, mv: 0, atk: 9, side: 1, cd: 0.4 };
let foes = [], waves = [], pops = [], lanes = [], boss = null, clock = 0, hitstop = 0;
const queue = [];
const after = (s, f) => queue.push([clock + s, f]);
const colors = () => (opt.scene === 'duel' ? ['#ff7a10', '#ffe27a'] : ['#0090ff', '#9ff3ff']);
/** 바닥 표시: 물에 비치지 않게 다른 층에 */
const flat = (m, x, z, y = 0.8) => { m.layers.set(1); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); return m; };
const drop = (m) => { S.remove(m); m.material?.dispose?.(); };
const geoSmall = F.crescentGeo(25, 19, 1.2, 8), geoBig = F.crescentGeo(54, 38, 1.25, 16), geoSwing = F.crescentGeo(58, 38, 2, 7).translate(0, 0, 40), plane = new T.PlaneGeometry(2, 2);
const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function spawn(far = 260) {
  const a = Math.random() * 6.283, r = far + Math.random() * 60, kind = Math.random() < 0.68 ? 'thug' : 'gunner', m = kind === 'thug' ? thug() : gunner();
  m.root.scale.setScalar(1.12 + Math.random() * 0.1);
  S.add(m.root);
  foes.push({ m, kind, x: P.x + Math.sin(a) * r, z: Math.max(-180, P.z + Math.cos(a) * r * 0.8), hp: 2, ph: Math.random() * 6, yaw: 0, sp: 52 + Math.random() * 22, stop: 40 + Math.random() * 60, fl: 0, kx: 0, kz: 0 });
}
function reset() {
  foes.forEach((f) => S.remove(f.m.root));
  waves.forEach((w) => { drop(w.o); S.remove(w.rb.m); });
  lanes.forEach((l) => l.objs.forEach(drop));
  pops.forEach((p) => drop(p.o));
  if (boss) S.remove(boss.m.root);
  foes = []; waves = []; lanes = []; pops = []; boss = null; queue.length = 0;
  P.x = 0; P.z = -30; P.cd = 0.5;
  fxl.forEach((l) => { l.color.set(colors()[0]); l.intensity = 0; });
  cast.forEach((c) => { if (c.m !== you) S.remove(c.m.root); });
  cast = [];
  opt.zoom = opt.scene === 'look' ? 2.5 : 1;
  if (opt.scene === 'look') {
    cast = [{ m: you, kind: 'hero', x: -42 }, { m: thug(), kind: 'thug', x: -4 }, { m: gunner(), kind: 'gunner', x: 30 }, { m: weaver(), kind: 'weaver', x: 78 }];
    cast.forEach((c) => S.add(c.m.root));
    return;
  }
  if (opt.scene === 'duel') {
    const m = weaver();
    m.root.scale.setScalar(1.42);
    S.add(m.root);
    boss = { m, x: 120, z: -60, ph: 0, yaw: 0, fl: 0, next: 1, kind: 0, atk: 9 };
  } else for (let i = 0; i < 16; i++) spawn(90 + Math.random() * 120);
}
const pop = (o, life, fn) => { S.add(o); pops.push({ o, age: 0, life, fn }); fn?.(o, 0); };
function hit(x, y, z, dir, big) {
  const [a, b] = colors();
  sparks.burst(x, y, z, b, big ? 26 : 9, big ? 300 : 210, { dir, fan: 1.7, up: big ? 130 : 90 });
  const s = big ? 62 : 26;
  pop(flat(new T.Mesh(plane, F.ringMat(a)), x, z, 1.4), big ? 0.4 : 0.28, (o, q) => { o.scale.setScalar(s); o.material.uniforms.p.value = 0.15 + 0.85 * (1 - (1 - q) ** 3); });
}
function die(f, dir) {
  const c = ['#4a3f6e', '#8c93b5', '#28223f', '#ff2e5f'];
  for (let i = 0; i < 13; i++) {
    const a = dir + (Math.random() - 0.5) * 1.3, k = 90 + Math.random() * 190;
    sparks.add({ x: f.x, y: 12 + Math.random() * 26, z: f.z, vx: Math.sin(a) * k, vz: Math.cos(a) * k, vy: 60 + Math.random() * 130, g: 420, life: 0.7 + Math.random() * 0.5, s: 3 + Math.random() * 4, cube: true, color: c[i % 4] });
  }
  for (let i = 0; i < 4; i++) sparks.add({ x: f.x, y: 20, z: f.z, vx: (Math.random() - 0.5) * 60, vz: (Math.random() - 0.5) * 60, vy: 120, g: 160, life: 1, s: 3.4, cube: true, color: '#5dffd0' });
  S.remove(f.m.root);
  f.m.mat.dispose();
  f.dead = true;
}
function shoot() {
  const [a, b] = colors(), big = !!boss;
  P.atk = 0;
  P.side *= -1;
  const side = P.side, yaw = P.yaw;
  after(0.11, () => {
    const sw = new T.Mesh(geoSwing, F.slashMat(a, b));
    sw.material.uniforms.d.value = side;
    pop(sw, 0.24, (o, q) => { o.position.set(P.x, 27, P.z); o.rotation.set(0.12 * side, yaw, 0.3 * side); o.material.uniforms.p.value = q; });
    const near = boss ? [boss] : foes.filter((f) => dist(f, P) < 250).sort((p, q) => dist(p, P) - dist(q, P)).slice(0, 8);
    const n = Math.max(1, near.length);
    for (let i = 0; i < n; i++) {
      const o = new T.Mesh(big ? geoBig : geoSmall, F.waveMat(a, b)), h = yaw + (n > 1 ? (i / (n - 1) - 0.5) * 3 : 0);
      S.add(o);
      waves.push({ o, x: P.x + Math.sin(h) * 18, z: P.z + Math.cos(h) * 18, h, v: big ? 620 : 330, tg: near[i], age: 0, big, roll: (i % 2 ? 1 : -1) * 0.35, rb: new F.Ribbon(S, a, b, big ? 26 : 8, big ? 18 : 14) });
    }
  });
}
function lane(x, z, ang, len, w, windup, stay) {
  const m = flat(new T.Mesh(new T.PlaneGeometry(w, len), F.laneMat()), x, z, 1);
  m.rotation.z = ang;
  m.material.uniforms.len.value = len;
  S.add(m);
  lanes.push({ x, z, ang, len, w, m, t: 0, windup, stay, objs: [m] });
}
function bossAct() {
  const k = boss.kind++ % 3;
  boss.atk = 0;
  if (k === 0) for (let i = -3; i <= 3; i++) lane(P.x + i * 115 + 45, P.z, 0, 760, 20, 1.2, 1.9);
  else if (k === 1) for (let i = 0; i < 3; i++) lane(P.x, P.z, (i * Math.PI) / 3 + 0.4, 760, 20, 1.2, 1.7);
  else {
    const m = flat(new T.Mesh(plane, F.circMat()), P.x, P.z, 1);
    m.scale.setScalar(74);
    S.add(m);
    lanes.push({ circle: true, x: P.x, z: P.z, m, t: 0, windup: 1.1, stay: 0.25, objs: [m] });
  }
}
function fire(l) {
  l.fired = true;
  l.m.visible = false;
  if (l.circle) {
    sparks.burst(l.x, 6, l.z, '#ffd23a', 44, 330, { up: 190 });
    pop(flat(new T.Mesh(plane, F.ringMat('#ffb020')), l.x, l.z, 1.6), 0.5, (o, q) => { o.scale.setScalar(74); o.material.uniforms.p.value = 1 - (1 - q) ** 3; });
    for (let i = 0; i < 5; i++) {
      const m = new T.Mesh(new T.PlaneGeometry(16, 150), F.voltMat()), a = (i / 5) * 6.28;
      m.material.uniforms.len.value = 150;
      pop(m, 0.3, (o, q) => { o.position.set(l.x + Math.sin(a) * 36, 75, l.z + Math.cos(a) * 36); o.material.uniforms.o.value = 1 - q; });
    }
    return;
  }
  const v = flat(new T.Mesh(new T.PlaneGeometry(l.w, l.len), F.voltMat()), l.x, l.z, 1.3);
  v.rotation.z = l.ang;
  // 허공에 뜬 전선: 세운 띠
  const up = new T.Mesh(new T.PlaneGeometry(12, l.len), F.voltMat());
  up.rotation.set(-Math.PI / 2, 0, l.ang);
  up.rotateY(Math.PI / 2);
  up.position.set(l.x, 15, l.z);
  for (const o of [v, up]) o.material.uniforms.len.value = l.len;
  S.add(v, up);
  l.objs.push(v, up);
  l.v = [v, up];
}

const keys = new Set();
addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) { keys.add(e.key); e.preventDefault(); } });
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => keys.clear());
/** 이동 방향: 화살표, 없으면 스스로 (위험 줄 피하기 → 천천히 돌기) */
function steer() {
  let x = +keys.has('ArrowRight') - +keys.has('ArrowLeft'), z = +keys.has('ArrowDown') - +keys.has('ArrowUp');
  if (keys.size) return [x, z];
  for (const l of lanes) {
    if (l.circle) { const d = dist(P, l); if (d < 92) { x += d < 1 ? 1 : (P.x - l.x) / d; z += d < 1 ? 0 : (P.z - l.z) / d; } continue; }
    const nx = Math.cos(l.ang), nz = -Math.sin(l.ang), d = (P.x - l.x) * nx + (P.z - l.z) * nz;
    if (Math.abs(d) < 32) { const s = d >= 0 ? 1 : -1; x += nx * s; z += nz * s; }
  }
  if (!lanes.length) { const a = Math.sin(clock * 0.45) * 130 - P.x, b = Math.cos(clock * 0.6) * 70 - 45 - P.z; if (Math.hypot(a, b) > 8) return [a, b]; }
  return [x, z];
}
const scarves = [new Scarf(S, '#18c9c4', { n: 12, w: 1.7 }), new Scarf(S, '#0fa3ad', { n: 9, w: 1.5 })], nape = new T.Vector3(), back = new T.Vector3();
/** 목도리는 목 뒤에 매여 진행 반대로 날림 */
function wrap(dt) {
  you.root.updateMatrixWorld(true);
  scarves.forEach((s, i) => { nape.set(i ? -1 : 1, 18.6, -3); you.torso.localToWorld(nape); back.set(-Math.sin(P.yaw + (i ? 0.25 : -0.12)), 0, -Math.cos(P.yaw + (i ? 0.25 : -0.12))); s.update(dt, nape, back, clock + i, 190 + P.mv * 460); });
}
function movePlayer(dt) {
  const [mx, mz] = steer(), L = Math.hypot(mx, mz), go = L > 0.01;
  const tg = boss ?? foes.reduce((b, f) => (!b || dist(f, P) < dist(b, P) ? f : b), null);
  if (go) {
    P.x = Math.max(-380, Math.min(380, P.x + (mx / L) * 118 * dt));
    P.z = Math.max(-178, Math.min(300, P.z + (mz / L) * 118 * dt));
    P.ph += dt * 12.5;
  }
  P.mv += ((go ? 1 : 0) - P.mv) * Math.min(1, dt * 14);
  P.atk += dt;
  const aim = tg ? Math.atan2(tg.x - P.x, tg.z - P.z) : P.yaw;
  P.yaw = turn(P.yaw, go && P.atk >= CUT_TIME * 0.7 ? Math.atan2(mx, mz) : aim, Math.min(1, dt * 18));
  you.root.position.set(P.x, 0, P.z);
  lamp.position.set(P.x, 70, P.z + 30);
  you.root.rotation.set(-LEAN, P.yaw, 0);
  animate(you, 'hero', clock, P.ph, P.mv, P.atk < CUT_TIME ? P.atk / CUT_TIME : -1, P.side);
  wrap(dt);
  if ((P.cd -= dt) <= 0 && tg) { P.cd = boss ? 0.62 : 0.78; P.yaw = aim; shoot(); }
}
function moveFoes(dt) {
  for (const f of foes) {
    const dx = P.x - f.x, dz = P.z - f.z, d = Math.hypot(dx, dz) || 1, mv = d > f.stop;
    if (mv) { f.x += (dx / d) * f.sp * dt; f.z += (dz / d) * f.sp * dt; f.ph += (dt * f.sp) / 7.4; }
    for (const g of foes) if (g !== f) { const e = dist(f, g); if (e < 27 && e > 0.01) { const k = ((27 - e) / e) * 0.25; f.x += (f.x - g.x) * k; f.z += (f.z - g.z) * k; } }
    f.x += f.kx * dt; f.z += f.kz * dt;
    f.kx *= Math.exp(-9 * dt); f.kz *= Math.exp(-9 * dt);
    f.yaw = turn(f.yaw, Math.atan2(dx, dz), Math.min(1, dt * 7));
    f.m.root.position.set(f.x, 0, f.z);
    f.m.root.rotation.set(-LEAN, f.yaw, 0);
    f.mv = (f.mv ?? 0) + ((mv ? 1 : 0) - (f.mv ?? 0)) * Math.min(1, dt * 8);
    animate(f.m, f.kind, clock + f.sp, f.ph, f.mv);
    f.fl = Math.max(0, f.fl - dt * 7);
    f.m.mat.userData.flash.value = f.fl * 0.45;
  }
  if (!boss) while (foes.length < 16) spawn();
}
function moveBoss(dt) {
  const b = boss, dx = P.x - b.x, dz = P.z - b.z, d = Math.hypot(dx, dz) || 1, mv = d > 125 && !lanes.length;
  b.atk += dt;
  if (mv) { b.x += (dx / d) * 46 * dt; b.z += (dz / d) * 46 * dt; b.ph += dt * 5; }
  b.yaw = turn(b.yaw, Math.atan2(dx, dz), dt * 4);
  b.m.root.position.set(b.x, 0, b.z);
  b.m.root.rotation.set(-LEAN, b.yaw, 0);
  b.mv = (b.mv ?? 0) + ((mv ? 1 : 0) - (b.mv ?? 0)) * Math.min(1, dt * 5);
  // 두 팔을 높이 벌려 전기를 모았다가 앞으로 내려꽂음
  const up = Math.min(1, b.atk / 0.45), hit = Math.max(0, Math.min(1, (b.atk - 1.12) / 0.1)), out = Math.max(0, Math.min(1, (b.atk - 1.6) / 0.5));
  const raise = { rx: -2.5, ry: -0.5, rz: -0.5, re: -0.55, lx: -2.5, ly: 0.5, lz: 0.5, le: -0.55, tx: -0.22, nx: 0.1, hx: -0.05 }, slam = { rx: -0.75, ry: 0.1, rz: -0.35, re: -0.1, lx: -0.75, ly: -0.1, lz: 0.35, le: -0.1, tx: 0.72, nx: -0.5, hx: 0.22, gx: -0.8, gk: 0.9 };
  const k = b.atk < 2.1 ? up * (1 - out) : 0, e = 1 - (1 - hit) ** 2, ps = {};
  for (const i in slam) ps[i] = (raise[i] ?? 0) + (slam[i] - (raise[i] ?? 0)) * e;
  animate(b.m, 'weaver', clock, b.ph, b.mv, -1, 1, { pose: ps, k });
  b.fl = Math.max(0, b.fl - dt * 7);
  b.m.mat.userData.flash.value = b.fl * 0.1;
  if (Math.random() < dt * 9) sparks.burst(b.x + (Math.random() - 0.5) * 40, 112 + Math.random() * 26, b.z - 8, '#ffd23a', 2, 60, { up: 40, p: { s: 1.1 } });
  if (!lanes.length && (b.next -= dt) <= 0) { b.next = 0.7; bossAct(); }
}
function moveLanes(dt) {
  for (const l of lanes) {
    l.t += dt;
    if (!l.fired) { l.m.material.uniforms.p.value = Math.min(1, l.t / l.windup); if (l.t >= l.windup) fire(l); continue; }
    if (!l.v) continue;
    const o = Math.max(0, Math.min(1, (l.windup + l.stay - l.t) / 0.25));
    for (const v of l.v) v.material.uniforms.o.value = o;
    if (Math.random() < dt * 5) { const k = (Math.random() - 0.5) * 400; sparks.burst(l.x + Math.sin(l.ang) * k, 5, l.z + Math.cos(l.ang) * k, '#ffe27a', 3, 70, { up: 80, p: { s: 1.2 } }); }
  }
  lanes = lanes.filter((l) => l.t < l.windup + l.stay || (l.objs.forEach(drop), false));
}
function moveWaves(dt) {
  for (const w of waves) {
    w.age += dt;
    if (w.dead) { w.o.visible = false; w.rb.shrink(); continue; }
    if (w.tg && !w.tg.dead) w.h = turn(w.h, Math.atan2(w.tg.x - w.x, w.tg.z - w.z), Math.min(1, dt * (w.big ? 30 : 4 + w.age * 26)));
    w.x += Math.sin(w.h) * w.v * dt;
    w.z += Math.cos(w.h) * w.v * dt;
    const y = w.big ? 26 : 20;
    w.o.position.set(w.x, y, w.z);
    w.o.rotation.set(0, w.h, 0);
    w.o.rotateZ(w.roll);
    w.o.scale.setScalar(Math.min(1, 0.4 + w.age * 8));
    w.rb.push(w.x, y, w.z);
    if (Math.random() < dt * (w.big ? 90 : 16)) sparks.burst(w.x, y, w.z, colors()[1], 1, 50, { up: 30 });
    for (const f of boss ? [boss] : foes) {
      if (f.dead || dist(f, w) >= (boss ? 38 : 19)) continue;
      hit(f.x - Math.sin(w.h) * 8, boss ? 40 : 22, f.z - Math.cos(w.h) * 8, w.h, w.big);
      f.fl = 1;
      if (boss) hitstop = 0.035;
      else { f.kx = Math.sin(w.h) * 230; f.kz = Math.cos(w.h) * 230; if (--f.hp <= 0) die(f, w.h); }
      w.dead = true;
      break;
    }
    if (w.age > 1.3) w.dead = true;
  }
  foes = foes.filter((f) => !f.dead);
  waves = waves.filter((w) => !w.dead || w.rb.pts.length > 0 || (drop(w.o), S.remove(w.rb.m), w.rb.m.geometry.dispose(), w.rb.mat.dispose(), false));
  const live = waves.filter((w) => !w.dead);
  fxl.forEach((l, i) => {
    const w = live.length > i ? live[Math.floor((i * live.length) / 3)] : null;
    l.intensity += ((w ? (w.big ? 5 : 2.6) : 0) - l.intensity) * Math.min(1, dt * 16);
    if (w) l.position.set(w.x, 26, w.z);
  });
}
/** 모델 보기: 넷을 나란히 세우고 서기·달리기·베기를 되풀이 */
let cast = [];
function showcase(dt) {
  const t = clock % 6, mv = opt.act === 'run' || (opt.act === 'auto' && t > 2 && t < 4) ? 1 : 0, ph = clock * 12.5, spin = Number.isNaN(opt.yaw) ? 0.5 + Math.sin(clock * 0.5) * 0.9 : opt.yaw;
  const ct = opt.act === 'cut' ? (clock * 1.1) % 1 : opt.act === 'auto' && t >= 4 ? ((t - 4) / 0.75) % 1 : -1, side = Math.floor((t - 4) / 0.75) % 2 ? -1 : 1;
  cast.forEach(({ m, kind, x }) => { m.root.position.set(x, 0, 150); m.root.rotation.set(-LEAN * 0.6, spin, 0); animate(m, kind, clock, ph * (kind === 'weaver' ? 0.6 : 1), mv, kind === 'hero' ? ct : -1, side); });
  P.x = -42; P.z = 150; P.yaw = spin; P.mv = mv; C.x = 0; C.z = 134;
  lamp.position.set(-42, 70, 190);
  wrap(dt);
}
function step(dt) {
  clock += dt;
  if (opt.scene === 'look') { showcase(dt); sparks.update(dt); return; }
  for (let i = queue.length; i--; ) if (queue[i][0] <= clock) queue.splice(i, 1)[0][1]();
  movePlayer(dt);
  moveFoes(dt);
  if (boss) moveBoss(dt);
  moveLanes(dt);
  moveWaves(dt);
  pops = pops.filter((p) => { p.age += dt; const q = p.age / p.life; if (q >= 1) { drop(p.o); return false; } p.fn?.(p.o, q); return true; });
  sparks.update(dt);
}
const C = { x: 0, z: 0 };
function camera(dt) {
  const k = boss ? 0.55 : 1, k2 = Math.min(1, dt * 5);
  C.x += (P.x * k + (boss?.x ?? 0) * (1 - k) - C.x) * k2;
  C.z += (P.z * k + (boss?.z ?? 0) * (1 - k) - C.z) * k2;
  const a = T.MathUtils.degToRad(opt.tilt);
  if (cam.zoom !== opt.zoom) { cam.zoom = opt.zoom; cam.updateProjectionMatrix(); }
  const focus = opt.zoom > 1 ? 24 : 14;
  cam.position.set(C.x, focus + Math.sin(a) * 1100, C.z + Math.cos(a) * 1100);
  cam.lookAt(C.x, focus, C.z);
  sun.position.set(C.x - 230, 460, C.z + 170);
  sun.target.position.set(C.x, 0, C.z);
}
function size() {
  const b = cv.parentElement.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1), px = opt.style === 'pixel';
  const h = px ? PIXEL_H : Math.round(b.height * dpr), w = Math.round((h * VIEW.w) / VIEW.h);
  R.setSize(w, h, false);
  comp.setPixelRatio(1);
  comp.setSize(w, h);
  refl.setSize(w >> 1, h >> 1);
  reflect.uRes.value.set(w, h);
  cv.style.imageRendering = px ? 'pixelated' : 'auto';
  outlineMat.uniforms.w.value = px ? 0.6 : 0.5;
}
addEventListener('resize', size);
const buttons = document.querySelectorAll('[data-k]');
const ui = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(String(opt[b.dataset.k]) === b.dataset.v)));
buttons.forEach((b) => {
  b.onclick = () => {
    opt[b.dataset.k] = b.dataset.k === 'tilt' ? +b.dataset.v : b.dataset.v;
    if (b.dataset.k === 'scene') reset();
    size();
    ui();
  };
});
let last = performance.now(), n = 0, acc = 0;
const fpsEl = document.getElementById('fps');
function frame(now) {
  const real = (now - last) / 1000, dt = Math.min(0.05, real);
  last = now;
  n++;
  acc += real;
  if (acc > 1) { fpsEl.textContent = `${Math.round(n / acc)} fps`; n = acc = 0; }
  if (hitstop > 0) hitstop -= dt;
  else step(dt);
  F.time.value += dt;
  town.rain(dt, C.x, C.z);
  camera(dt);
  draw();
  if (!window.__hold) requestAnimationFrame(frame);
}
// 화면 확인용 (정해진 시간만큼 돌려 한 장 찍기, 그리기 시간 재기)
window.__p = {
  draw,
  run(s) { clock = 0; Object.assign(P, { ph: 0, mv: 0, atk: 9, yaw: 0 }); const z0 = opt.zoom; reset(); if (z0 !== 1 && opt.keep) opt.zoom = z0; C.x = C.z = 0; for (let i = 0; i < s * 60; i++) { step(1 / 60); F.time.value += 1 / 60; camera(1 / 60); } town.rain(0, C.x, C.z); draw(); return [foes.length, waves.length, lanes.length]; },
  bench(k = 60) {
    const gl = R.getContext(), px = new Uint8Array(4), t = performance.now();
    for (let i = 0; i < k; i++) { step(1 / 60); camera(1 / 60); draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return [(performance.now() - t) / k, cv.width, cv.height, e && gl.getParameter(e.UNMASKED_RENDERER_WEBGL)];
  },
};
reset();
size();
ui();
requestAnimationFrame(frame);
