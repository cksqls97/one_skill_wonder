// 움직임 3판: 디딘 발은 땅에 고정하고 다리를 거기에 맞춤(역운동학). 상체는 자세를 부드럽게 섞음
import * as T from 'three';
const PI = Math.PI, TAU = PI * 2;
const V = () => new T.Vector3(), clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
export const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** 시간 간격이 달라도 같은 속도로 따라가는 비율 */
export const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

/*
 * 자세 값: h 골반(x 기울기, y 비틀기), t 몸통, n 목, r 오른팔(y 휘두름, x 들기, z 벌림, e 팔꿈치), l 왼팔,
 * g 왼다리(x 앞이 음수, z 벌림, k 무릎), j 오른다리, b 손목(칼)
 */
const zero = { hx: 0, hy: 0, tx: 0, ty: 0, tz: 0, nx: 0, ny: 0, rx: 0, ry: 0, rz: 0, re: 0, lx: 0, ly: 0, lz: 0, le: 0, gx: 0, gz: 0, gk: 0, jx: 0, jz: 0, jk: 0, bx: 0, by: 0, bz: 0 };
const IDLE = {
  hero: { hx: 0.1, hy: -0.45, tx: 0.24, ty: -0.05, nx: -0.24, ny: 0.45, rx: 0.6, ry: 0.1, rz: -0.5, re: -0.3, lx: -0.45, lz: 0.3, le: -1.05, gx: -0.72, gz: 0.18, gk: 0.86, jx: 0.32, jz: -0.22, jk: 0.5, bx: 0.55 },
  thug: { hx: 0.12, hy: 0.25, tx: 0.42, ty: 0.05, nx: -0.45, ny: -0.25, rx: -0.05, rz: -0.36, re: -1.05, lx: -0.2, lz: 0.42, le: -0.85, gx: -0.3, gz: 0.2, gk: 0.72, jx: -0.42, jz: -0.2, jk: 0.7, bx: 2.7 },
  gunner: { hx: 0.02, hy: -0.4, tx: 0.14, ty: 0.05, nx: -0.12, ny: 0.35, rx: -0.95, ry: 0.35, rz: -0.35, re: -0.75, lx: -1.25, ly: -0.5, lz: 0.1, le: -0.5, gx: -0.45, gz: 0.14, gk: 0.52, jx: 0.32, jz: -0.16, jk: 0.32, bx: 1.55, by: 0.15 },
  weaver: { hx: 0.04, hy: 0.1, tx: 0.16, nx: -0.1, ny: -0.1, rx: -0.2, rz: -0.55, re: -0.65, lx: -0.2, lz: 0.55, le: -0.65, gx: 0.02, gz: 0.05, gk: 0.3, jx: 0.24, jz: -0.05, jk: 0.42 },
};
/** 걸음새: 속도(몸 크기 기준, 초당)에 따른 한 바퀴 거리, 디딘 시간 비율, 발 드는 높이, 허리 높이(다리 길이 비율), 온 걸음이 되는 속도 */
const GAIT = {
  hero: { stride: (v) => 44 + v * 0.27, duty: (v) => clamp(0.64 - v * 0.0021, 0.29, 0.6), lift: (v) => 2.5 + v * 0.03, h: 0.9, bob: 1.1, ref: 70, wide: 2.2 },
  thug: { stride: (v) => 30 + v * 0.3, duty: () => 0.6, lift: () => 3.2, h: 0.88, bob: 0.5, ref: 24, wide: 3.2 },
  gunner: { stride: (v) => 32 + v * 0.3, duty: () => 0.62, lift: () => 2.6, h: 0.92, bob: 0.45, ref: 24, wide: 2.4 },
};
/** 움직일 때 상체. w = 왼발이 앞이면 +1 (팔은 반대로 흔듦) */
const MOVE = {
  hero: (w, run) => ({ hx: 0.08 + 0.16 * run, hy: -w * 0.15, tx: 0.12 + 0.2 * run, ty: w * 0.26, nx: -0.14 - 0.26 * run, ny: -w * 0.1, rx: 0.5 + 0.35 * run - w * 0.2, rz: -0.4, re: -0.35, lx: 0.1 * run + w * (0.4 + 0.45 * run), lz: 0.22, le: -0.7 - 0.5 * run, bx: 0.65 }),
  thug: (w) => ({ hx: 0.12, hy: -w * 0.12, tx: 0.4, ty: w * 0.17, nx: -0.44, ny: -w * 0.05, rx: -0.1 - w * 0.26, rz: -0.32, re: -1, lx: -0.1 + w * 0.3, lz: 0.36, le: -0.8, bx: 2.7 }),
  gunner: (w) => ({ ...IDLE.gunner, hy: -0.22 - w * 0.08, tx: 0.16, ty: w * 0.08, ny: 0.2, tz: 0 }),
  weaver: () => ({ ...IDLE.weaver, hx: 0.24, tx: 0.2, nx: -0.32, rx: 0.15, lx: 0.15, gx: 0.3, gk: 0.36, jx: 0.5, jk: 0.44 }),
};
/** 베기 세 순간: 감기 → 뻗기 → 여운. side 1 = 오른쪽에서 왼쪽으로, -1 = 되베기 */
const CUT = {
  1: [
    { hx: 0.2, hy: -0.9, tx: 0.36, ty: -0.75, nx: -0.35, ny: 1.35, rx: -1.15, ry: -1.75, rz: 0, re: -0.7, lx: -1.2, ly: 0.3, le: -0.9, gx: -0.8, gz: 0.16, gk: 1.35, jx: 0.2, jz: -0.3, jk: 1.05, bx: 1.1, by: -0.7 },
    { hx: 0.34, hy: 0.5, tx: 0.42, ty: 0.7, nx: -0.55, ny: -0.8, rx: -1.35, ry: 0.75, rz: 0, re: -0.04, lx: 0.9, lz: 0.7, le: -0.5, gx: -1.3, gz: 0.12, gk: 1.22, jx: 0.85, jz: -0.12, jk: 0.18, bx: 1.5, by: 0.5 },
    { hx: 0.34, hy: 0.7, tx: 0.46, ty: 0.85, nx: -0.55, ny: -1.05, rx: -1.0, ry: 1.35, rz: 0, re: -0.25, lx: 1.05, lz: 0.8, le: -0.4, gx: -1.3, gz: 0.12, gk: 1.25, jx: 0.85, jz: -0.12, jk: 0.16, bx: 1.3, by: 0.9 },
  ],
  '-1': [
    { hx: 0.3, hy: 0.75, tx: 0.46, ty: 0.75, nx: -0.5, ny: -1.1, rx: -0.75, ry: 1.3, rz: 0, re: -1.1, lx: 0.5, lz: 0.5, le: -0.8, gx: -0.95, gz: 0.16, gk: 1.45, jx: 0.25, jz: -0.2, jk: 1.05, bx: 0.9, by: 0.8 },
    { hx: 0.22, hy: -0.35, tx: 0.22, ty: -0.7, nx: -0.32, ny: 0.8, rx: -1.75, ry: -0.75, rz: 0, re: -0.04, lx: 0.5, lz: 0.9, le: -0.4, gx: -1.2, gz: 0.14, gk: 1.05, jx: 0.8, jz: -0.16, jk: 0.25, bx: 1.55, by: -0.4 },
    { hx: 0.18, hy: -0.55, tx: 0.12, ty: -0.85, nx: -0.22, ny: 1.1, rx: -2.2, ry: -1.25, rz: 0, re: -0.2, lx: 0.6, lz: 1, le: -0.3, gx: -1.2, gz: 0.14, gk: 1.0, jx: 0.8, jz: -0.16, jk: 0.25, bx: 1.3, by: -0.6 },
  ],
};
/** 근접 갱의 찌르기, 저격병의 반동: 팔과 몸통만 */
export const ACT = {
  thugWind: { tx: 0.5, ty: -0.6, ny: 0.45, rx: 0.7, rz: -0.6, re: -1.7, lx: -0.9, lz: 0.4, le: -0.5, bx: 1.6 },
  thugHit: { tx: 0.6, ty: 0.6, ny: -0.5, nx: -0.6, rx: -1.35, rz: 0.1, re: -0.05, lx: 0.7, lz: 0.5, le: -0.6, bx: 1.5 },
  gunKick: { tx: -0.04, rx: -1.15, re: -0.85, lx: -1.4 },
};
const mix = (a, b, k) => { const o = {}; for (const i in zero) { const x = a[i] ?? 0; o[i] = x + ((b[i] ?? 0) - x) * k; } return o; };
export const blend = mix;

const E = new T.Euler(), hq = new T.Quaternion(), q1 = new T.Quaternion(), q2 = new T.Quaternion(), qi = new T.Quaternion(), M = new T.Matrix4();
const H = V(), D = V(), X = V(), Y = V(), Z = V(), FW = V();
const HEEL = 2.9, BALL = 5;
/** 자세의 다리 각도에서 두 발 자리와 허리 높이를 구함 */
const stands = new WeakMap();
function stand(r, p) {
  let m = stands.get(p);
  if (!m) stands.set(p, (m = {}));
  const key = r.o.hip;
  if (m[key]) return m[key];
  const { ul, ll, lg } = r.o, f = [[1, p.gx, p.gz, p.gk], [-1, p.jx, p.jz, p.jk]].map(([s, x, z, k]) => {
    q1.setFromEuler(E.set(p.hx, p.hy, 0));
    const a = V().set(s * lg, -1, 0).applyQuaternion(q1);
    q1.multiply(q2.setFromEuler(E.set(x, 0, z)));
    a.add(D.set(0, -ul, 0).applyQuaternion(q1));
    q1.multiply(q2.setFromEuler(E.set(k, 0, 0)));
    return a.add(D.set(0, -ll, 0).applyQuaternion(q1));
  });
  const low = Math.min(f[0].y, f[1].y);
  return (m[key] = { h: HEEL - low, f: f.map((a) => ({ x: a.x, z: a.z, p: Math.asin(clamp((a.y - low) / BALL, 0, 0.75)) })) });
}
const mixStand = (a, b, k) => ({ h: a.h + (b.h - a.h) * k, f: a.f.map((u, i) => ({ x: u.x + (b.f[i].x - u.x) * k, z: u.z + (b.f[i].z - u.z) * k, p: u.p + (b.f[i].p - u.p) * k })) });

function solve(r, u, l, f, side, foot, twist) {
  const { ul, ll, lg } = r.o, max = (ul + ll) * 0.998;
  H.set(side * lg, -1, 0).applyQuaternion(hq).add(r.hips.position);
  D.set(foot.x, foot.y, foot.z).sub(H);
  const len = clamp(D.length(), 7, max);
  D.normalize();
  FW.set(Math.sin(twist), 0, Math.cos(twist));
  Y.copy(D).negate();
  X.crossVectors(Y, FW).normalize();
  Y.applyAxisAngle(X, -Math.acos(clamp((ul * ul + len * len - ll * ll) / (2 * ul * len), -1, 1)));
  Z.crossVectors(X, Y);
  q1.setFromRotationMatrix(M.makeBasis(X, Y, Z));
  u.quaternion.copy(qi.copy(hq).invert()).multiply(q1);
  const k = PI - Math.acos(clamp((ul * ul + ll * ll - len * len) / (2 * ul * ll), -1, 1));
  l.rotation.set(k, 0, 0);
  q1.multiply(l.quaternion).invert();
  f.quaternion.copy(q1).multiply(q2.setFromEuler(E.set(foot.p, foot.yaw, 0, 'YXZ')));
  E.order = 'XYZ';
}
function upper(r, p, lean, yaw) {
  r.hips.quaternion.setFromEuler(E.set(p.hx, p.hy, 0));
  if (lean) r.hips.quaternion.premultiply(q1.setFromAxisAngle(X.set(Math.cos(yaw), 0, Math.sin(yaw)), -lean));
  hq.copy(r.hips.quaternion);
  r.torso.rotation.set(p.tx, p.ty, p.tz);
  r.head.rotation.set(p.nx, p.ny, 0);
  r.aR.rotation.set(p.rx, p.ry, p.rz); r.fR.rotation.set(p.re, 0, 0);
  r.aL.rotation.set(p.lx, p.ly, p.lz); r.fL.rotation.set(p.le, 0, 0);
  if (r.blade) { r.blade.rotation.order = 'YXZ'; r.blade.rotation.set(p.bx, p.by, p.bz); }
}
/** 시선: 몸통이 어떻게 비틀려도 머리는 바라보는 쪽을 향함 (목이 돌아가는 한도 안에서) */
const NECK = 1.35, hq2 = new T.Quaternion(), hq3 = new T.Quaternion(), ONE = new T.Quaternion();
function gaze(r, lean, yaw, look) {
  hq2.setFromAxisAngle(X.set(Math.cos(yaw), 0, Math.sin(yaw)), -lean).multiply(hq3.setFromEuler(E.set(0.06, look, 0, 'YXZ')));
  E.order = 'XYZ';
  hq2.premultiply(hq3.copy(hq).multiply(r.torso.quaternion).invert());
  const a = 2 * Math.acos(Math.min(1, Math.abs(hq2.w)));
  if (a > NECK) hq2.copy(hq3.copy(ONE).slerp(hq2, NECK / a));
  r.head.quaternion.copy(hq2);
}
/** 자락: 속도를 늦게 따라가며 느리게 출렁임 */
function cloth(r, g, t, v, dt) {
  g.cl += (v - g.cl) * ease(5, dt);
  g.cw += dt * (1.9 + g.cl * 3.2);
  const c = g.cl;
  r.tails?.forEach((j, i) => j.forEach((b, k) => { b.rotation.x = (k ? 0.05 : 0.14) + c * [0.8, 0.22, 0.12][k] + Math.sin(g.cw - k * 0.9 + i * 1.3) * (0.025 + c * 0.035) * (1 + k * 0.6); }));
}
/**
 * 한 프레임 움직임. s: { t, dt, x, z(땅 위 자리), yaw, k(크기), lean, look(머리만 더 돌릴 각), cut(0~1, 음수면 없음), side, pose, pk(얹을 자세와 세기) }
 * 속도는 자리 변화에서 스스로 구하므로 게임은 자리와 방향만 넘기면 됨
 */
export function animate(r, kind, s) {
  const { dt, yaw, k: size } = s, g = (r.g ??= { x: s.x, z: s.z, vx: 0, vz: 0, ph: 0, cl: 0, cw: Math.random() * 6, tw: 0, leg: 0, back: false, look: 0, go: false, f: null, h: null });
  if (dt > 0) {
    let dx = (s.x - g.x) / dt, dz = (s.z - g.z) / dt;
    if (Math.hypot(dx, dz) > 1500) { dx = dz = 0; g.f = null; }
    const e = ease(14, dt);
    g.vx += (dx - g.vx) * e; g.vz += (dz - g.vz) * e;
    g.x = s.x; g.z = s.z;
  }
  const speed = Math.hypot(g.vx, g.vz) / size, G = GAIT[kind], sy = Math.sin(yaw), cy = Math.cos(yaw);
  const mv = smooth(speed / (G?.ref ?? 34)), ahead = speed > 1 ? (g.vx * sy + g.vz * cy) / (speed * size) : 1;
  // 몸은 yaw(바라보는 쪽)를 향하고, 하체만 가는 쪽으로 틀어짐. 뒤로 갈 때는 뒷걸음
  if (G) {
    const off = speed > 9 ? wrapA(Math.atan2(g.vx, g.vz) - yaw) : 0;
    if (g.back ? Math.abs(off) < 1.35 : Math.abs(off) > 1.8) g.back = !g.back;
    g.leg += (clamp(g.back ? wrapA(off + PI) : off, -1.05, 1.05) * mv - g.leg) * ease(11, dt);
  }
  g.look += (clamp(s.look ?? 0, -0.9, 0.9) - g.look) * ease(10, dt);
  const w = Math.cos(g.ph * TAU), run = kind === 'hero' ? smooth((speed - 40) / 90) : 0, m = MOVE[kind](w, run), lean = 0.35 + 0.65 * ahead;
  m.hx *= lean; m.tx *= lean; m.nx *= lean;
  let p = mix(IDLE[kind], m, mv), st = G && stand(r, IDLE[kind]);
  const br = Math.sin(s.t * 1.7) * (1 - mv);
  p.tx += br * 0.022; p.rx += br * 0.03; p.lx += br * 0.03;
  const c = s.cut ?? -1;
  if (c >= 0 && c < 1) {
    const [A, B, C] = CUT[s.side], base = p, was = st, SA = stand(r, A), SB = stand(r, B), SC = stand(r, C);
    const seg = (a, b, x, y, q) => { p = mix(a, b, q); st = mixStand(x, y, q); };
    if (c < 0.22) seg(base, A, was, SA, smooth(c / 0.22));
    else if (c < 0.38) seg(A, B, SA, SB, 1 - (1 - (c - 0.22) / 0.16) ** 2);
    else if (c < 0.66) seg(B, C, SB, SC, 1 - (1 - (c - 0.38) / 0.28) ** 2);
    else seg(C, base, SC, was, smooth((c - 0.66) / 0.34));
    // 달리는 중에는 다리와 허리는 달리고 상체만 벰
    for (const i of ['hx', 'hy']) p[i] += (base[i] - p[i]) * mv * 0.8;
  }
  if (s.pk > 0) p = mix(p, { ...p, ...s.pose }, s.pk);
  p.hy += g.leg * 0.8; p.ty -= g.leg * 0.8;
  upper(r, p, s.lean, yaw);
  if (G) gaze(r, s.lean ?? 0, yaw, g.look);
  cloth(r, g, s.t, Math.max(mv * Math.max(0.15, ahead), c > 0.15 && c < 0.6 ? 0.6 : 0), dt);
  if (!G) { // 떠 있는 몸: 다리는 각도 그대로
    r.lL.rotation.set(p.gx, 0, p.gz); r.sL.rotation.set(p.gk, 0, 0); r.tL.rotation.set(0.6, 0, 0);
    r.lR.rotation.set(p.jx, 0, p.jz); r.sR.rotation.set(p.jk, 0, 0); r.tR.rotation.set(0.6, 0, 0);
    r.hips.position.y = r.o.hip + 9 + Math.sin(s.t * 1.5) * 1.6;
    return;
  }
  // ---- 발 ----
  const L = r.o.ul + r.o.ll, stride = G.stride(speed), duty = G.duty(speed), T1 = speed > 1 ? stride / speed : 1, go = speed > (g.go ? 5 : 9);
  const ly = yaw + g.leg, lsy = Math.sin(ly), lcy = Math.cos(ly);
  const home = (i) => { const a = st.f[i], x = (a.x + ((i ? -G.wide : G.wide) - a.x) * mv) * size, z = a.z * (1 - mv) * size; return [s.x + x * lcy + z * lsy, s.z - x * lsy + z * lcy]; };
  g.f ??= [0, 1].map((i) => { const [x, z] = home(i); return { x, z, yaw, fx: x, fz: z, q: 1, sw: false, pu: 0, p: 0, dur: 0.2 }; });
  if (go && !g.go) { // 뒤에 있는 발부터 뗌
    const back = g.f.map((f) => (f.x - s.x) * g.vx + (f.z - s.z) * g.vz), i = back[0] < back[1] ? 0 : 1;
    g.ph = duty - 0.02 + (i ? 0.5 : 0);
    g.f.forEach((f, n) => { f.pu = (g.ph + n * 0.5) % 1; });
  }
  g.go = go;
  if (go) g.ph = (g.ph + (speed * dt) / stride) % 1;
  let top = 1e9;
  g.f.forEach((f, i) => {
    const [hx, hz] = home(i), other = g.f[1 - i], u = (g.ph + i * 0.5) % 1, far = Math.hypot(f.x - s.x, f.z - s.z) / size;
    const cutting = c >= 0 && c < 1;
    if (!f.sw) {
      const drift = Math.hypot(f.x - hx, f.z - hz) / size, start = go ? (f.pu < duty && u >= duty) || (far > L * 0.72 && !other.sw) : !other.sw && (drift > (cutting ? 3 : 4.5) || Math.abs(wrapA(ly - f.yaw)) > 0.6);
      if (start) { f.sw = true; f.q = 0; f.fx = f.x; f.fz = f.z; f.fy = f.yaw; f.dur = go ? 0 : cutting ? 0.11 : 0.24; }
    }
    f.pu = u;
    let y = 0, want = 0;
    if (f.sw) {
      const dur = f.dur || Math.min(0.42, (1 - duty) * T1);
      f.q = Math.min(1, f.q + dt / dur);
      const rem = go ? (1 - f.q) * dur + (duty * T1) / 2 : (1 - f.q) * dur * 0.5, e = smooth(f.q), tx = hx + g.vx * rem, tz = hz + g.vz * rem;
      f.x = f.fx + (tx - f.fx) * e; f.z = f.fz + (tz - f.fz) * e;
      f.yaw = f.fy + wrapA(ly + (i ? -0.12 : 0.12) - f.fy) * e;
      y = Math.sin(PI * f.q) * (go ? G.lift(speed) : 2.4);
      want = go ? (g.back ? 0.35 : f.q < 0.45 ? 0.45 + run * 0.6 : -0.22 * mv) : 0.15;
      if (f.q >= 1) f.sw = false;
    } else {
      // 몸보다 뒤에 남은 발은 뒤꿈치부터 들림
      const behind = go ? -((f.x - s.x) * g.vx + (f.z - s.z) * g.vz) / (speed * size * size) : 0;
      want = go ? smooth((behind - 3) / 13) * 0.75 : st.f[i].p * (1 - mv);
    }
    f.p += (want - f.p) * ease(f.sw ? 16 : 22, dt);
    const px = Math.max(0, f.p), bk = BALL * (1 - Math.cos(px)), ax = f.x - s.x + Math.sin(f.yaw) * bk * size, az = f.z - s.z + Math.cos(f.yaw) * bk * size;
    f.o = { x: (ax * cy - az * sy) / size, z: (ax * sy + az * cy) / size, y: HEEL + y + Math.sin(px) * BALL, p: f.p, yaw: wrapA(f.yaw - yaw) };
    if (!f.sw) top = Math.min(top, f.o.y + 1 + Math.sqrt(Math.max(9, (L * 0.99) ** 2 - f.o.x ** 2 - f.o.z ** 2)));
  });
  // 허리: 걸음마다 두 번 살짝 오르내리고, 디딘 발이 닿는 높이를 넘지 않음
  const bob = -Math.cos((g.ph - duty / 2) * TAU * 2) * G.bob * (run > 0.5 ? 1 : -1) * mv, want = Math.min(st.h + (L * G.h + HEEL + 1 - st.h) * mv + bob, top);
  g.h = g.h === null ? want : g.h + (want - g.h) * ease(c >= 0 ? 30 : 20, dt);
  r.hips.position.y = g.h;
  g.f.forEach((f, i) => solve(r, ...(i ? [r.lR, r.sR, r.tR, -1] : [r.lL, r.sL, r.tL, 1]), f.o, (f.o.yaw + g.leg) / 2));
}
