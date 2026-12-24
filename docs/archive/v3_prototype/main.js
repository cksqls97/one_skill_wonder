import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { outlineMat, Scarf } from './kit.js';
import { hero, thug, gunner, weaver } from './models.js';
import { animate, blend, ease, wrapA, ACT } from './motion.js';
import { Ragdoll } from './ragdoll.js';
import * as F from './fx.js';
import { city, reflect } from './city.js';

/** 몸을 카메라 쪽으로 젖혀 위에서 봐도 얼굴이 보이게 */
const LEAN = 0.2;
const CUT_TIME = 0.5;
const VIEW = { w: 640, h: 360 }, PIXEL_H = 480;
const opt = { scene: 'play', style: 'cel', tilt: 48, zoom: 1, act: 'auto', yaw: NaN, keep: '' };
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
point('#8f7bff', 2.6, 300).position.set(-150, 60, -150);
point('#05d9e8', 2.6, 300).position.set(180, 60, -150);
const fxl = [0, 1, 2].map(() => point('#00b4ff', 0, 150));
const town = city(S), sparks = new F.Sparks(S);
const target = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
const comp = new EffectComposer(R, target);
comp.addPass(new RenderPass(S, cam));
comp.addPass(new UnrealBloomPass(new T.Vector2(2, 2), 0.3, 0.45, 1));
comp.addPass(new OutputPass());

// 비침: 장면을 위아래로 뒤집어 작은 그림에 한 번 더 그림
const refl = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType });
reflect.uRef.value = refl.texture;
function mirror() {
  // 움직이는 것은 비치지 않음: 물결에 깨진 조각이 파편처럼 보였음. 건물의 네온 빛만 번짐
  const hide = [...town.skip, sparks.m, you.root, ...scarves.map((c) => c.m), ...foes.concat(fallen).map((f) => f.m.root), ...cast.map((c) => c.m.root), ...waves.map((w) => w.o), ...pops.map((p) => p.o)];
  if (boss) hide.push(boss.m.root);
  hide.forEach((o) => { o.visible = false; });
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
  hide.forEach((o) => { o.visible = true; });
}
const draw = () => { mirror(); comp.render(); };

const lamp = point('#8fe9ff', 1.5, 120);
const you = hero();
/** 실제 게임의 속도(초당): 플레이어 220, 적 40 × 종류 배율 */
const SPEED = { you: 220, stroll: 120, foe: 44, boss: 46 };
const SIZE = 1.26, REACH = 190, AUTO_AFTER = 4, FOES = { sweep: 16, play: 7 };
you.root.scale.setScalar(SIZE);
S.add(you.root);
const P = { x: 0, z: 20, vx: 0, vz: 0, yaw: 0, aim: 0, atk: 9, side: 1, cd: 0.4, hurt: 0, tg: null };
let foes = [], waves = [], pops = [], lanes = [], fallen = [], boss = null, clock = 0, touched = -99;
const queue = [];
const after = (s, f) => queue.push([clock + s, f]);
/** 내 공격은 늘 찬 색. 빨강은 위험 표시에만 */
const colors = () => (opt.scene === 'duel' ? ['#5a5cff', '#c9d6ff'] : ['#0090ff', '#9ff3ff']);
/** 바닥 표시: 물에 비치지 않게 다른 층에 */
const flat = (m, x, z, y = 0.8) => { m.layers.set(1); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); return m; };
const drop = (m) => { S.remove(m); m.traverse((o) => o.material?.dispose?.()); };
const geoSmall = F.crescentGeo(27, 15, 1.15, 5), geoBig = F.crescentGeo(52, 30, 1.2, 12), geoSwing = F.crescentGeo(56, 34, 2, 6).translate(0, 0, 40), plane = new T.PlaneGeometry(2, 2);
const geoTail = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5); // v 1 = 꼬리 끝(-z)
geoTail.attributes.uv.setY(0, 1).setY(1, 1).setY(2, 0).setY(3, 0);
const turn = (a, b, k) => a + wrapA(b - a) * k;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const me = flat(new T.Mesh(plane, F.meMat()), 0, 0, 0.9);
me.scale.setScalar(17);
S.add(me);

function spawn(far = 250) {
  const a = Math.random() * 6.283, r = far + Math.random() * 50, kind = Math.random() < 0.7 ? 'thug' : 'gunner', m = kind === 'thug' ? thug() : gunner(), k = 1.12 + Math.random() * 0.1;
  m.root.scale.setScalar(k);
  S.add(m.root);
  const x = Math.max(-380, Math.min(380, P.x + Math.sin(a) * r)), z = Math.max(-175, Math.min(300, P.z + Math.cos(a) * r * 0.8));
  foes.push({ m, kind, k, x, z, vx: 0, vz: 0, hp: 2, yaw: Math.atan2(P.x - x, P.z - z), sp: SPEED.foe + Math.random() * 14, stop: kind === 'thug' ? 46 + Math.random() * 14 : 120 + Math.random() * 50, go: true, fl: 0, kx: 0, kz: 0, cd: 1 + Math.random() * 3, atk: 9 });
}
function reset() {
  foes.concat(fallen).forEach((f) => S.remove(f.m.root));
  waves.forEach((w) => drop(w.o));
  lanes.forEach((l) => l.objs.forEach(drop));
  pops.forEach((p) => drop(p.o));
  if (boss) S.remove(boss.m.root);
  foes = []; waves = []; lanes = []; pops = []; fallen = []; boss = null; queue.length = 0;
  Object.assign(P, { x: 0, z: 0, vx: 0, vz: 0, cd: 0.8, tg: null, atk: 9 });
  you.g = null;
  fxl.forEach((l) => { l.color.set(colors()[0]); l.intensity = 0; });
  cast.forEach((c) => { if (c.m !== you) S.remove(c.m.root); });
  cast = [];
  me.visible = opt.scene !== 'look';
  opt.zoom = { look: 2.5, play: 1.45 }[opt.scene] ?? 1;
  if (opt.scene === 'look') {
    cast = [{ m: you, kind: 'hero', x: -42, v: SPEED.you }, { m: thug(), kind: 'thug', x: -4, v: 50 }, { m: gunner(), kind: 'gunner', x: 30, v: 48 }, { m: weaver(), kind: 'weaver', x: 78, v: SPEED.boss }];
    cast.forEach((c) => { c.px = c.pz = 0; S.add(c.m.root); });
    return;
  }
  if (opt.scene === 'duel') {
    const m = weaver();
    m.root.scale.setScalar(1.42);
    S.add(m.root);
    boss = { m, x: 120, z: -60, vx: 0, vz: 0, yaw: -1, fl: 0, next: 1.2, kind: 0, atk: 9, go: false };
  } else for (let i = 0; i < FOES[opt.scene]; i++) spawn(110 + Math.random() * 120);
}
const pop = (o, life, fn) => { S.add(o); pops.push({ o, age: 0, life, fn }); fn?.(o, 0); };
/** 맞은 자국: 벤 방향으로 갈라지는 빛 한 줄 + 뒤로 튀는 불꽃 조금 */
function hit(x, y, z, dir, big) {
  const [, b] = colors(), k = big ? 2 : 1, tilt = (P.side > 0 ? 0.35 : -0.35) + Math.PI / 2;
  sparks.burst(x, y, z, b, big ? 9 : 4, 190 * (big ? 1.4 : 1), { dir, fan: 0.8, up: 50 });
  pop(new T.Mesh(plane, F.cutMat(b)), big ? 0.26 : 0.2, (o, q) => { o.position.set(x, y, z + 6); o.quaternion.copy(cam.quaternion); o.rotateZ(tilt); o.scale.set(4 * k, (20 + 14 * q) * k, 1); o.material.uniforms.p.value = q; });
}
/** 쓰러짐: 힘이 풀려 무너지고(FALL), 잠깐 누웠다가(LIE), 데이터로 흩어져(FADE) 내게 흡수됨 */
const FALL = 0.75, LIE = 0.25, FADE = 0.55, PUSH = 125, MAX_FALLEN = 24;
function die(f, dir) {
  f.dead = true;
  f.fl = 1; f.t = 0; f.bits = 0;
  f.doll = new Ragdoll(f.m, dir, PUSH * (0.8 + Math.random() * 0.5), f.vx, f.vz);
  f.edge = outlineMat.clone();
  f.edge.uniforms.w = outlineMat.uniforms.w;
  f.m.root.traverse((o) => { if (o.material === outlineMat) o.material = f.edge; });
  fallen.push(f);
  if (fallen.length > MAX_FALLEN) fallen[0].t = Math.max(fallen[0].t, FALL + LIE);
}
function moveFallen(dt) {
  for (const f of fallen) {
    f.t += dt;
    if (f.t < FALL + LIE + FADE * 0.4) f.doll.step(dt);
    f.fl = Math.max(0, f.fl - dt * 9);
    f.m.mat.userData.flash.value = f.fl * 0.42;
    const q = Math.min(1, Math.max(0, (f.t - FALL - LIE) / FADE)), { p } = f.doll;
    f.m.mat.userData.dis.value = f.edge.uniforms.d.value = q;
    if (q > 0.45 && !f.noShadow) { f.noShadow = true; f.m.root.traverse((o) => { o.castShadow = false; }); }
    // 흩어지는 자리에서 조각이 하나씩 떠올라 내게 옴
    while (f.bits < Math.floor(q * 5)) {
      const j = [p.aL, p.hL, p.sR, p.wL, p.top][f.bits++], k = f.k;
      sparks.add({ x: f.m.root.position.x + j.x * k, y: j.y * k + 3, z: f.m.root.position.z + j.z * k, vx: (Math.random() - 0.5) * 16, vz: (Math.random() - 0.5) * 16, vy: 34, g: 0, life: 1.8, s: 2.2, cube: true, color: '#5dffd0', to: P });
    }
    if (q >= 1) { S.remove(f.m.root); f.m.mat.dispose(); f.edge.dispose(); f.gone = true; }
  }
  fallen = fallen.filter((f) => !f.gone);
}
function shoot() {
  const [a, b] = colors(), big = !!boss, side = (P.side *= -1);
  P.atk = 0;
  after(0.12, () => {
    const yaw = P.yaw, sw = new T.Mesh(geoSwing, F.slashMat(a, b));
    sw.material.uniforms.d.value = side;
    pop(sw, 0.26, (o, q) => { o.position.set(P.x, 26, P.z); o.rotation.set(0.1 * side, yaw, 0.22 * side); o.material.uniforms.p.value = q; });
    // 벤 쪽에 있는 적마다 하나씩, 곧게
    const off = (f) => Math.abs(wrapA(Math.atan2(f.x - P.x, f.z - P.z) - yaw));
    const near = boss ? [boss] : foes.filter((f) => dist(f, P) < REACH + 30 && off(f) < 1.5).sort((p, q) => dist(p, P) - dist(q, P)).slice(0, 6);
    for (const tg of near.length ? near : [null]) {
      const o = new T.Group(), body = new T.Mesh(big ? geoBig : geoSmall, F.waveMat(a, b)), tail = new T.Mesh(geoTail, F.trailMat(a)), h = tg ? Math.atan2(tg.x - P.x, tg.z - P.z) : yaw;
      tail.position.y = -2;
      o.add(tail, body);
      o.rotation.y = h;
      S.add(o);
      waves.push({ o, tail, x: P.x + Math.sin(h) * 20, z: P.z + Math.cos(h) * 20, h, v: big ? 560 : 400, tg, age: 0, big, out: 0, w: big ? 46 : 22, len: big ? 100 : 60 });
    }
  });
}

// ---------- 위험 ----------
/** 위험 하나: inside(점)으로 맞는지 봄. 예고 windup 뒤 stay 동안 맞음 */
function warn(mesh, x, z, windup, stay, inside, o = {}) {
  S.add(flat(mesh, x, z, 1.1));
  const l = { x, z, m: mesh, t: 0, windup, stay, inside, objs: [mesh], ...o };
  lanes.push(l);
  return l;
}
function lane(x, z, ang, len, w, windup, stay, o) {
  const m = new T.Mesh(new T.PlaneGeometry(w, len), F.laneMat()), nx = Math.cos(ang), nz = -Math.sin(ang), l = warn(m, x, z, windup, stay, (p, pad = 0) => Math.abs((p.x - x) * nx + (p.z - z) * nz) < w / 2 + pad && Math.abs((p.x - x) * nz - (p.z - z) * nx) < len / 2 + pad, { ang, len, w, ...o });
  m.rotation.z = ang;
  return l;
}
function circle(x, z, r, windup, stay, o) {
  const l = warn(new T.Mesh(plane, F.circMat()), x, z, windup, stay, (p, pad = 0) => dist(p, l) < r + pad, { circle: true, r, ...o });
  l.m.scale.setScalar(r);
}
function cone(f, r, half, windup) {
  const h = f.yaw, m = new T.Mesh(plane, F.coneMat(half)), l = warn(m, f.x, f.z, windup, 0.16, (p, pad = 0) => dist(p, l) < r + pad && Math.abs(wrapA(Math.atan2(p.x - l.x, p.z - l.z) - h)) < half + pad / r, { by: f });
  m.rotation.z = h + Math.PI;
  m.scale.setScalar(r);
}
function bossAct() {
  const k = boss.kind++ % 3;
  boss.atk = 0;
  if (k === 0) for (let i = -3; i <= 3; i++) lane(P.x + i * 115 + 45, P.z, 0, 760, 24, 1.2, 1.6, { volt: true });
  else if (k === 1) for (let i = 0; i < 3; i++) lane(P.x, P.z, (i * Math.PI) / 3 + 0.4, 760, 24, 1.2, 1.5, { volt: true });
  else circle(P.x, P.z, 74, 1.1, 0.3);
}
function fire(l) {
  l.fired = true;
  const u = l.m.material.uniforms;
  u.p.value = 1; u.on.value = 1;
  if (l.circle) {
    for (let i = 0; i < 5; i++) {
      const m = new T.Mesh(new T.PlaneGeometry(16, 150), F.voltMat()), a = (i / 5) * 6.28;
      m.material.uniforms.len.value = 150;
      pop(m, 0.3, (o, q) => { o.position.set(l.x + Math.sin(a) * 40, 75, l.z + Math.cos(a) * 40); o.material.uniforms.o.value = 1 - q; });
    }
  }
  if (l.volt) {
    const v = flat(new T.Mesh(new T.PlaneGeometry(l.w * 0.9, l.len), F.voltMat()), l.x, l.z, 1.6);
    v.rotation.z = l.ang;
    v.material.uniforms.len.value = l.len;
    S.add(v);
    l.objs.push(v);
    l.v = v;
  }
  if (l.shot) { // 총알 자취
    const v = flat(new T.Mesh(new T.PlaneGeometry(5, l.len), new T.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, depthWrite: false })), l.x, l.z, 2);
    v.rotation.z = l.ang;
    pop(v, 0.14, (o, q) => { o.material.opacity = 1 - q; });
  }
}
function moveLanes(dt) {
  for (const l of lanes) {
    l.t += dt;
    const u = l.m.material.uniforms;
    if (l.by?.dead && !l.fired) { l.t = 99; continue; }
    if (!l.fired) { u.p.value = Math.min(1, l.t / l.windup); if (l.t >= l.windup) fire(l); }
    if (!l.fired) continue;
    const left = l.windup + l.stay - l.t;
    u.o.value = Math.max(0, Math.min(1, left / 0.12));
    if (l.v) l.v.material.uniforms.o.value = u.o.value;
    if (P.hurt <= 0 && l.inside(P)) P.hurt = 0.6;
  }
  lanes = lanes.filter((l) => l.t < l.windup + l.stay || (l.objs.forEach(drop), false));
}

// ---------- 조작 ----------
const keys = new Set(), stick = { on: false, x: 0, z: 0, sx: 0, sy: 0 };
addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) { keys.add(e.key); touched = clock; e.preventDefault(); } });
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => { keys.clear(); stick.on = false; });
cv.addEventListener('pointerdown', (e) => { cv.focus(); if (e.pointerType === 'mouse') return; Object.assign(stick, { on: true, sx: e.clientX, sy: e.clientY, x: 0, z: 0 }); cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => { if (!stick.on) return; const x = e.clientX - stick.sx, y = e.clientY - stick.sy, d = Math.hypot(x, y); [stick.x, stick.z] = d > 10 ? [x / d, y / d] : [0, 0]; touched = clock; });
for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, () => { stick.on = false; });
/** 스스로 피할 때는 안전한 자리 하나를 골라 위험이 끝날 때까지 바꾸지 않음 */
let refuge = null;
function safeSpot() {
  let best = null, cost = 1e9;
  for (let i = 0; i < 90; i++) {
    const a = i * 2.4, r = i ? 14 + i * 1.5 : 0, p = { x: Math.max(-360, Math.min(360, P.x + Math.sin(a) * r)), z: Math.max(-160, Math.min(280, P.z + Math.cos(a) * r)) };
    if (lanes.some((l) => l.inside(p, 14))) continue;
    const c = r + (boss && dist(p, boss) < 70 ? 120 : 0);
    if (c < cost) { cost = c; best = p; }
  }
  return best;
}
/** 바라는 속도 */
function wish() {
  let x = +keys.has('ArrowRight') - +keys.has('ArrowLeft'), z = +keys.has('ArrowDown') - +keys.has('ArrowUp');
  if (stick.on && (stick.x || stick.z)) { x = stick.x; z = stick.z; }
  const L = Math.hypot(x, z);
  if (L) return [(x / L) * SPEED.you, (z / L) * SPEED.you];
  if (opt.scene === 'play' || clock - touched < AUTO_AFTER) return [0, 0];
  if (lanes.some((l) => l.inside(P, 12)) && (!refuge || lanes.some((l) => l.inside(refuge, 8)))) refuge = safeSpot();
  if (!lanes.length) refuge = null;
  const to = refuge ?? (lanes.length ? P : { x: Math.sin(clock * 0.42) * 130, z: Math.sin(clock * 0.57 + 1) * 75 + 20 }), dx = to.x - P.x, dz = to.z - P.z, d = Math.hypot(dx, dz) || 1, v = Math.min(refuge ? SPEED.you : SPEED.stroll, d * 5);
  return [(dx / d) * v, (dz / d) * v];
}
const scarves = [new Scarf(S, '#18c9c4', { n: 12, w: 1.7 }), new Scarf(S, '#0fa3ad', { n: 9, w: 1.5 })], nape = new T.Vector3(), back = new T.Vector3();
/** 목도리는 목 뒤에 매여 뒤로 흐름 */
function wrap(dt, yaw) {
  you.root.updateMatrixWorld(true);
  const v = Math.min(1, Math.hypot(you.g.vx, you.g.vz) / 160);
  scarves.forEach((s, i) => { nape.set(i ? -1 : 1, 18.6, -3); you.torso.localToWorld(nape); const a = yaw + (i ? 0.25 : -0.12); back.set(-Math.sin(a), 0, -Math.cos(a)); s.update(dt, nape, back, v); });
}
/** 바라볼 곳 (게임 v2와 같은 규칙): 결투는 보스, 소탕은 화면 안에서 가장 많이 모인 무리의 가운데. 없으면 null */
const CROWD = 90;
function lookPoint() {
  if (boss) return boss;
  const w = VIEW.w / 2 / opt.zoom, h = VIEW.h / 2 / opt.zoom / Math.sin(T.MathUtils.degToRad(opt.tilt)), seen = foes.filter((f) => Math.abs(f.x - C.x) < w && Math.abs(f.z - C.z) < h);
  let best = null, score = 0;
  for (const f of seen) {
    const near = seen.filter((g) => dist(f, g) < CROWD), x = near.reduce((a, g) => a + g.x, 0) / near.length, z = near.reduce((a, g) => a + g.z, 0) / near.length;
    // 같은 크기면 가까운 쪽, 지금 보던 무리를 조금 더 쳐 줌
    const c = near.length - Math.hypot(x - P.x, z - P.z) / 200 + (P.tg && Math.hypot(x - P.tg.x, z - P.tg.z) < CROWD / 2 ? 1 : 0);
    if (!best || c > score) { best = { x, z }; score = c; }
  }
  return best;
}
function movePlayer(dt) {
  const [wx, wz] = wish(), e = ease(Math.hypot(wx, wz) > 1 ? 13 : 16, dt);
  P.vx += (wx - P.vx) * e; P.vz += (wz - P.vz) * e;
  P.x = Math.max(-380, Math.min(380, P.x + P.vx * dt));
  P.z = Math.max(-178, Math.min(300, P.z + P.vz * dt));
  P.atk += dt;
  P.hurt = Math.max(0, P.hurt - dt);
  P.tg = lookPoint();
  const v = Math.hypot(P.vx, P.vz), go = v > 12, dir = go ? Math.atan2(P.vx, P.vz) : P.yaw, cutting = P.atk < CUT_TIME;
  // 바라볼 상대가 있으면 달리는 중에도 그쪽을 봄 (반대로 가면 뒷걸음). 없으면 가는 쪽
  if (P.tg && Math.hypot(P.tg.x - P.x, P.tg.z - P.z) > 12) P.aim = Math.atan2(P.tg.x - P.x, P.tg.z - P.z);
  else if (!P.tg) P.aim = dir;
  P.yaw = turn(P.yaw, P.aim, ease(15, dt));
  you.root.position.set(P.x, 0, P.z);
  you.root.rotation.set(0, P.yaw, 0);
  me.position.set(P.x, 0.9, P.z);
  lamp.position.set(P.x, 70, P.z + 30);
  animate(you, 'hero', { t: clock, dt, x: P.x, z: P.z, yaw: P.yaw, k: SIZE, lean: LEAN, look: wrapA(P.aim - P.yaw), cut: cutting ? P.atk / CUT_TIME : -1, side: P.side });
  you.mat.userData.flash.value = Math.max(0, P.hurt - 0.4) * 2;
  wrap(dt, P.yaw);
  if ((P.cd -= dt) <= 0 && (boss || foes.some((f) => dist(f, P) < REACH))) { P.cd = 0.95; shoot(); }
}
function moveFoes(dt) {
  const e = ease(6, dt), busy = lanes.filter((l) => l.by).length;
  for (const f of foes) {
    const dx = P.x - f.x, dz = P.z - f.z, d = Math.hypot(dx, dz) || 1, act = f.atk < 1.5;
    // 멈출 거리에서 오락가락하지 않게: 멈추는 거리와 다시 걷는 거리를 다르게
    if (f.go && d < f.stop) f.go = false; else if (!f.go && d > f.stop + 26) f.go = true;
    const sp = f.go && !act ? f.sp * Math.min(1, 0.35 + (d - f.stop) / 30) : 0;
    let wx = (dx / d) * sp, wz = (dz / d) * sp, px = 0, pz = 0;
    for (const g of foes) if (g !== f) { const q = dist(f, g); if (q < 30 && q > 0.01) { px += ((f.x - g.x) / q) * (30 - q); pz += ((f.z - g.z) / q) * (30 - q); } }
    if (d < 38) { px -= (dx / d) * (38 - d); pz -= (dz / d) * (38 - d); }
    if (!act && Math.hypot(px, pz) > 4) { wx += px * 3; wz += pz * 3; }
    f.vx += (wx - f.vx) * e; f.vz += (wz - f.vz) * e;
    f.x += (f.vx + f.kx) * dt; f.z += (f.vz + f.kz) * dt;
    f.kx *= Math.exp(-9 * dt); f.kz *= Math.exp(-9 * dt);
    if (!act) f.yaw = turn(f.yaw, Math.atan2(dx, dz), ease(8, dt));
    // 공격: 예고(빨간 범위) → 찌르기·사격
    f.atk += dt;
    if ((f.cd -= dt) <= 0 && !act && busy < 2 && d < (f.kind === 'thug' ? 62 : 210) && Math.abs(wrapA(Math.atan2(dx, dz) - f.yaw)) < 0.3) {
      f.cd = 3.5 + Math.random() * 3; f.atk = 0;
      if (f.kind === 'thug') cone(f, 70, 0.5, 0.8);
      else lane(f.x + Math.sin(f.yaw) * 145, f.z + Math.cos(f.yaw) * 145, f.yaw, 250, 14, 1, 0.14, { by: f, shot: true });
      break;
    }
    const a = f.atk, W = f.kind === 'thug' ? 0.8 : 1;
    let pose, pk = 0;
    if (act && f.kind === 'thug') { const q = Math.max(0, Math.min(1, (a - W + 0.07) / 0.1)); pose = blend(ACT.thugWind, ACT.thugHit, q); pk = Math.min(1, a / 0.35) * (1 - Math.max(0, Math.min(1, (a - 1.1) / 0.4))); }
    else if (act) { pose = ACT.gunKick; pk = a < W ? 0 : Math.max(0, 1 - (a - W) / 0.4); }
    f.m.root.position.set(f.x, 0, f.z);
    f.m.root.rotation.set(0, f.yaw, 0);
    animate(f.m, f.kind, { t: clock + f.sp, dt, x: f.x, z: f.z, yaw: f.yaw, k: f.k, lean: LEAN, look: act ? 0 : wrapA(Math.atan2(dx, dz) - f.yaw), pose: pose && Object.fromEntries(Object.keys(f.kind === 'thug' ? ACT.thugHit : ACT.gunKick).map((i) => [i, pose[i]])), pk });
    f.fl = Math.max(0, f.fl - dt * 6);
    f.m.mat.userData.flash.value = f.fl * 0.42;
    if (d > 430) { f.dead = true; S.remove(f.m.root); f.m.mat.dispose(); }
  }
  foes = foes.filter((f) => !f.dead);
  if (!boss) while (foes.length < FOES[opt.scene]) spawn();
}
function moveBoss(dt) {
  const b = boss, dx = P.x - b.x, dz = P.z - b.z, d = Math.hypot(dx, dz) || 1, e = ease(3, dt);
  b.atk += dt;
  if (b.go && d < 120) b.go = false; else if (!b.go && d > 160) b.go = true;
  const sp = b.go && !lanes.length ? SPEED.boss : 0;
  b.vx += ((dx / d) * sp - b.vx) * e; b.vz += ((dz / d) * sp - b.vz) * e;
  b.x += b.vx * dt; b.z = Math.max(-95, b.z + b.vz * dt);
  b.yaw = turn(b.yaw, Math.atan2(dx, dz), ease(3.5, dt));
  b.m.root.position.set(b.x, 0, b.z);
  b.m.root.rotation.set(0, b.yaw, 0);
  // 두 팔을 높이 벌려 전기를 모았다가 앞으로 내려꽂음 (꽂는 순간 = 예고가 다 찬 순간)
  const up = Math.min(1, b.atk / 0.45), slamK = Math.max(0, Math.min(1, (b.atk - 1.1) / 0.1)), out = Math.max(0, Math.min(1, (b.atk - 1.6) / 0.6));
  const raise = { rx: -2.5, ry: -0.5, rz: -0.5, re: -0.55, lx: -2.5, ly: 0.5, lz: 0.5, le: -0.55, tx: -0.22, nx: 0.1, hx: -0.05 }, slam = { rx: -0.75, ry: 0.1, rz: -0.35, re: -0.1, lx: -0.75, ly: -0.1, lz: 0.35, le: -0.1, tx: 0.6, nx: -0.45, hx: 0.2 };
  const sm = (x) => x * x * (3 - 2 * x), q = 1 - (1 - slamK) ** 2, pose = {};
  for (const i in slam) pose[i] = raise[i] + (slam[i] - raise[i]) * q;
  animate(b.m, 'weaver', { t: clock, dt, x: b.x, z: b.z, yaw: b.yaw, k: 1.42, lean: LEAN, pose, pk: b.atk < 2.2 ? sm(up) * (1 - sm(out)) : 0 });
  b.fl = Math.max(0, b.fl - dt * 6);
  b.m.mat.userData.flash.value = b.fl * 0.2;
  if (Math.random() < dt * 4) sparks.burst(b.x + (Math.random() - 0.5) * 40, 122 + Math.random() * 20, b.z - 8, '#ffe27a', 1, 50, { up: 40, p: { s: 1.3 } });
  if (!lanes.length && (b.next -= dt) <= 0) { b.next = 0.8; bossAct(); }
}
function moveWaves(dt) {
  for (const w of waves) {
    w.age += dt;
    const o = w.o.children, shine = w.dead ? Math.max(0, 1 - (w.out += dt) / 0.12) : 1;
    if (!w.dead) {
      if (w.tg && !w.tg.dead) w.h = turn(w.h, Math.atan2(w.tg.x - w.x, w.tg.z - w.z), ease(9, dt));
      w.x += Math.sin(w.h) * w.v * dt;
      w.z += Math.cos(w.h) * w.v * dt;
      if (w.age > 0.75) w.dead = true;
    }
    w.o.position.set(w.x, w.big ? 26 : 19, w.z);
    w.o.rotation.set(0, w.h, 0);
    w.tail.scale.set(w.w, 1, Math.min(w.len, w.age * w.v) * (0.3 + 0.7 * shine));
    o.forEach((m) => { m.material.uniforms.o.value = shine; });
    if (w.dead) continue;
    for (const f of boss ? [boss] : foes) {
      if (f.dead || dist(f, w) >= (boss ? 38 : 19)) continue;
      hit(f.x, boss ? 44 : 24, f.z, w.h, w.big);
      f.fl = 1;
      if (!boss) { f.kx = Math.sin(w.h) * 170; f.kz = Math.cos(w.h) * 170; if (--f.hp <= 0) die(f, w.h); }
      w.dead = true;
      break;
    }
  }
  foes = foes.filter((f) => !f.dead);
  waves = waves.filter((w) => !w.dead || w.out < 0.12 || (drop(w.o), false));
  const live = waves.filter((w) => !w.dead);
  fxl.forEach((l, i) => {
    const w = live.length > i ? live[Math.floor((i * live.length) / 3)] : null;
    l.intensity += ((w ? (w.big ? 3.6 : 2) : 0) - l.intensity) * ease(12, dt);
    if (w) l.position.set(w.x, 26, w.z);
  });
}
/** 모델 보기: 넷을 나란히 세우고 서기·걷기·베기를 되풀이 (제자리에서 걸음만) */
let cast = [];
function showcase(dt) {
  const t = clock % 9, mv = opt.act === 'run' || (opt.act === 'auto' && t > 2 && t < 6.5), spin = Number.isNaN(opt.yaw) ? 0.5 + Math.sin(clock * 0.35) * 0.9 : opt.yaw;
  const n = opt.act === 'cut' ? clock * 1.1 : opt.act === 'auto' && t >= 7 ? (t - 7) / 0.8 : -1, ct = n < 0 ? -1 : Math.min(1, (n % 1) * 1.5), side = Math.floor(n) % 2 ? -1 : 1;
  for (const c of cast) {
    c.cv = (c.cv ?? 0) + ((mv ? c.v : 0) - (c.cv ?? 0)) * ease(6, dt);
    c.px += Math.sin(spin) * c.cv * dt; c.pz += Math.cos(spin) * c.cv * dt;
    c.m.root.position.set(c.x, 0, 150);
    c.m.root.rotation.set(0, spin, 0);
    animate(c.m, c.kind, { t: clock, dt, x: c.px, z: c.pz, yaw: spin, k: c.m.root.scale.x, lean: LEAN * 0.6, cut: c.kind === 'hero' ? ct : -1, side });
  }
  C.x = 0; C.z = 134;
  lamp.position.set(-42, 70, 190);
  wrap(dt, spin);
}
function step(dt) {
  clock += dt;
  if (opt.scene === 'look') { showcase(dt); sparks.update(dt); return; }
  for (let i = queue.length; i--; ) if (queue[i][0] <= clock) queue.splice(i, 1)[0][1]();
  movePlayer(dt);
  moveFoes(dt);
  moveFallen(dt);
  if (boss) moveBoss(dt);
  moveLanes(dt);
  moveWaves(dt);
  pops = pops.filter((p) => { p.age += dt; const q = p.age / p.life; if (q >= 1) { drop(p.o); return false; } p.fn?.(p.o, q); return true; });
  sparks.update(dt);
}
const C = { x: 0, z: 0 };
// 그림자 그림의 칸에 맞춰 빛을 옮김: 카메라가 움직일 때 그림자 가장자리가 지글거리지 않게
const SUN = new T.Vector3(-230, 460, 170), TEXEL = 920 / 1536, ld = SUN.clone().normalize(), lr = new T.Vector3(0, 1, 0).cross(ld).normalize(), lu = ld.clone().cross(lr), ct = new T.Vector3();
function camera(dt) {
  const k = boss ? 0.55 : 1, k2 = ease(6, dt);
  C.x += (P.x * k + (boss?.x ?? 0) * (1 - k) - C.x) * k2;
  C.z += (P.z * k + (boss ? boss.z * (1 - k) - 34 : 0) - C.z) * k2;
  if (opt.scene === 'look') { C.x = 0; C.z = 134; }
  const a = T.MathUtils.degToRad(opt.tilt);
  if (cam.zoom !== opt.zoom) { cam.zoom = opt.zoom; cam.updateProjectionMatrix(); }
  const focus = opt.zoom > 2 ? 24 : 14;
  cam.position.set(C.x, focus + Math.sin(a) * 1100, C.z + Math.cos(a) * 1100);
  cam.lookAt(C.x, focus, C.z);
  ct.set(C.x, 0, C.z);
  const r = Math.round(ct.dot(lr) / TEXEL) * TEXEL, u = Math.round(ct.dot(lu) / TEXEL) * TEXEL, d = ct.dot(ld);
  ct.set(0, 0, 0).addScaledVector(lr, r).addScaledVector(lu, u).addScaledVector(ld, d);
  sun.position.copy(ct).add(SUN);
  sun.target.position.copy(ct);
}
function size() {
  const b = cv.parentElement.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1), px = opt.style === 'pixel';
  const h = px ? PIXEL_H : Math.round(b.height * dpr), w = Math.round((h * VIEW.w) / VIEW.h);
  R.setSize(w, h, false);
  comp.setPixelRatio(1);
  comp.setSize(w, h);
  refl.setSize(w >> 5, h >> 5);
  reflect.uRes.value.set(w, h);
  cv.style.imageRendering = px ? 'pixelated' : 'auto';
  outlineMat.uniforms.w.value = px ? 0.6 : 0.7;
}
addEventListener('resize', size);
const buttons = document.querySelectorAll('[data-k]');
const ui = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(String(opt[b.dataset.k]) === b.dataset.v)));
buttons.forEach((b) => {
  b.onclick = () => {
    opt[b.dataset.k] = b.dataset.k === 'tilt' ? +b.dataset.v : b.dataset.v;
    if (b.dataset.k === 'scene') { reset(); touched = -99; cv.focus(); }
    size();
    ui();
  };
});
let last = performance.now(), n = 0, acc = 0, sdt = 1 / 60;
const fpsEl = document.getElementById('fps');
function frame(now) {
  const real = (now - last) / 1000;
  // 프레임 간격의 들쭉날쭉함을 고르게
  sdt += (Math.min(0.05, real) - sdt) * 0.2;
  const dt = sdt;
  last = now;
  n++;
  acc += real;
  if (acc > 1) { fpsEl.textContent = `${Math.round(n / acc)} fps`; n = acc = 0; }
  step(dt);
  F.time.value += dt;
  town.rain(dt, C.x, C.z);
  camera(dt);
  draw();
  if (!window.__hold) requestAnimationFrame(frame);
}
// 화면 확인용 (정해진 시간만큼 돌려 한 장 찍기, 그리기 시간 재기)
window.__p = {
  draw,
  adv(k) { for (let i = 0; i < k; i++) { step(1 / 60); F.time.value += 1 / 60; camera(1 / 60); } draw(); },
  key: (...k) => { keys.clear(); k.forEach((x) => keys.add(x)); touched = clock; },
  pos: () => [P.x, P.z],
  /** 쓰러짐만 가까이서: 갱 셋과 저격병 하나를 세워 두고 한꺼번에 벰 */
  fall(zoom = 1.9) {
    while (foes.length) { const f = foes.pop(); S.remove(f.m.root); }
    lanes.forEach((l) => { l.t = 99; });
    P.x = 0; P.z = 60; C.x = 0; C.z = 10; opt.zoom = zoom; P.cd = 99; P.tg = null;
    [-120, -55, 55, 120].forEach((x, i) => { spawn(); const f = foes.at(-1); Object.assign(f, { x, z: 5, cd: 99, stop: 40, go: false, yaw: 0, vx: 0, vz: 12 }); f.m.g = null; });
    for (let i = 0; i < 20; i++) moveFoes(1 / 60);
    const dirs = [Math.PI, Math.PI - 0.6, Math.PI + 0.5, Math.PI / 2];
    foes.slice(0, 4).forEach((f, i) => die(f, dirs[i]));
    foes = foes.filter((f) => !f.dead); foes.forEach((f) => { f.x = 900; });
  },
  cost(n = 120) { const t = [0, 0, 0]; for (let i = 0; i < n; i++) { let a = performance.now(); step(1 / 60); t[0] += performance.now() - a; a = performance.now(); moveFallen(0.0001); t[1] += performance.now() - a; } return [...t.map((x) => x / n), fallen.length, R.info.render.calls]; },
  run(s) { clock = 0; touched = -99; Object.assign(P, { yaw: 0, aim: 0 }); const z0 = opt.zoom; reset(); if (z0 !== 1 && opt.keep) opt.zoom = z0; C.x = C.z = 0; for (let i = 0; i < s * 60; i++) { step(1 / 60); F.time.value += 1 / 60; camera(1 / 60); } town.rain(0, C.x, C.z); draw(); return [foes.length, waves.length, lanes.length]; },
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
cv.focus();
requestAnimationFrame(frame);
