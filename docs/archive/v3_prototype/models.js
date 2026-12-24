import { Bone, tb, cyl, sph, cone, torus, toonMat } from './kit.js';
const PI = Math.PI;
const caches = {};
function rig(o) {
  const root = new Bone(null), hips = new Bone(root, 0, o.hip, 0), torso = new Bone(hips), head = new Bone(torso, 0, o.neck, 0);
  const arm = (s) => { const u = new Bone(torso, s * o.sh, o.shY, 0); return [u, new Bone(u, 0, -o.ua, 0)]; };
  const leg = (s) => { const u = new Bone(hips, s * o.lg, 0, 0); return [u, new Bone(u, 0, -o.ul, 0)]; };
  const [aL, fL] = arm(1), [aR, fR] = arm(-1), [lL, sL] = leg(1), [lR, sR] = leg(-1);
  return { root, hips, torso, head, aL, fL, aR, fR, lL, sL, lR, sR, hip: o.hip };
}
function done(r, id) {
  r.mat = toonMat();
  r.root.bake(r.mat, (caches[id] ??= {}), id);
  return r;
}

/** 바이저 검객 */
export function hero(accent = '#00f0e0') {
  const navy = '#27345e', dark = '#161d38', steel = '#a9b4d0', hair = '#33457f', skin = '#ffd2b0';
  const r = rig({ hip: 21, neck: 20, sh: 8.6, shY: 16.5, ua: 7.5, lg: 4, ul: 9.5 });
  r.hips.a(tb(12, 6, 8, 1.05), dark, [0, 1, 0]).a(tb(13, 2.4, 9), '#7a3340', [0, 4, 0]).a(tb(4, 3, 1.4), steel, [0, 4, 4.8]);
  r.torso
    .a(tb(12, 14, 8, 1.32, 1.15), navy, [0, 11.5, 0])
    .a(tb(6, 11, 1, 1.2), '#1c2750', [0, 12, 4.6], [-0.06, 0, 0])
    .a(tb(1.3, 14, 1.2), accent, [4.4, 11, 4.9], [0, 0, -0.12], 1.3)
    .a(tb(1.3, 14, 1.2), accent, [-4.4, 11, 4.9], [0, 0, 0.12], 1.3)
    .a(tb(15, 6, 11, 0.8), navy, [0, 19, -0.6])
    .a(tb(1.2, 7, 1.2), accent, [6, 19.4, 3.8], [0, 0, 0.35], 1.2)
    .a(tb(1.2, 7, 1.2), accent, [-6, 19.4, 3.8], [0, 0, -0.35], 1.2)
    .a(tb(7, 9, 3, 0.8), '#3a4a7e', [0, 12, -5.4])
    .a(tb(2.4, 5, 1), accent, [0, 12, -7.2], [0, 0, 0], 1.5);
  // 코트 자락 (따로 흔들림)
  r.tailL = new Bone(r.hips, 4.6, 4, -2.6);
  r.tailR = new Bone(r.hips, -4.6, 4, -2.6);
  for (const [t, s] of [[r.tailL, 1], [r.tailR, -1]])
    t.a(tb(9.6, 17, 1.8, 0.7), navy, [s * 0.8, -8, -1.2], [0.08, 0, 0]).a(tb(9.8, 1.4, 2.2), accent, [s * 0.8, -15.6, -1.8], [0.08, 0, 0], 1.2);
  r.head
    .a(sph(8.6, 12, 9), skin, [0, 7, 0.4], [0, 0, 0], 0, [0.95, 1, 0.95])
    .a(sph(9.6, 11, 8), hair, [0, 9.4, -1.5], [0, 0, 0], 0, [1, 0.98, 1])
    .a(tb(15.6, 3.8, 3, 0.96), accent, [0, 6.6, 7.3], [0, 0, 0], 1.7)
    .a(tb(3, 3.2, 9), '#8d98b8', [8.4, 6.6, 3])
    .a(tb(3, 3.2, 9), '#8d98b8', [-8.4, 6.6, 3]);
  const spikes = [
    [-5, 13, 6, 1.9, 0.5, 9, 3.4], [0, 14, 7.2, 2.1, -0.1, 9, 3.6], [5, 13, 6, 1.9, -0.5, 9, 3.4],
    [-8.6, 11, 1, 0.3, 1.6, 9, 3.4], [8.6, 11, 1, 0.3, -1.6, 9, 3.4],
    [-4, 18, -1, -0.3, 0.5, 10, 3.8], [3, 18.6, -2, -0.5, -0.35, 11, 4], [0, 16, -8, -1.2, 0, 10, 4.4],
    [-6, 12, -8, -1.6, 0.5, 9, 4], [6, 12, -8, -1.6, -0.5, 9, 4], [0, 9, -10, -2, 0, 8, 4],
  ];
  for (const [x, y, z, rx, rz, h, w] of spikes) r.head.a(cone(w, h, 5), hair, [x, y, z], [rx, 0, rz]);
  r.head.a(cone(1.8, 7, 4), '#6f86cf', [-3, 18.4, 2], [0.7, 0, 0.4]);
  for (const [u, l, s] of [[r.aL, r.fL, 1], [r.aR, r.fR, -1]]) {
    u.a(sph(4.4, 9, 6), steel, [s * 0.8, 0.4, 0], [0, 0, 0], 0, [1, 0.9, 1]).a(cyl(2.7, 2.5, 8), navy, [0, -4, 0]);
    l.a(tb(5.6, 7.6, 5.6, 0.84), steel, [0, -3.4, 0]).a(tb(5.9, 1.2, 5.9), accent, [0, -1.4, 0], [0, 0, 0], 1.2).a(sph(2.5, 7, 5), '#20294c', [0, -8, 0]);
  }
  for (const [u, l] of [[r.lL, r.sL], [r.lR, r.sR]]) {
    u.a(cyl(3.6, 3, 10), dark, [0, -4.6, 0]);
    l.a(tb(5.4, 5, 5.4, 0.8), steel, [0, 0, 0.7])
      .a(tb(5.6, 8, 5.8, 0.86), navy, [0, -5.4, 0])
      .a(tb(6.2, 3, 10, 0.9), dark, [0, -9.6, 1.6])
      .a(tb(6.6, 1.1, 10.5), accent, [0, -11, 1.6], [0, 0, 0], 1.1);
  }
  // 칼: 손에서 앞(+z)으로
  r.blade = new Bone(r.fR, 0, -8, 1);
  r.blade
    .a(tb(1.8, 1.8, 8), '#20294c', [0, 0, -1])
    .a(tb(5, 1.6, 1.6), steel, [0, 0, 3.4])
    .a(tb(1.2, 3, 27), accent, [0, 0, 17], [0, 0, 0], 1.5)
    .a(cone(1.7, 5, 4), accent, [0, 0, 32], [PI / 2, 0, 0], 1.5);
  return done(r, 'hero');
}

/** 근접 갱 */
export function thug() {
  const coat = '#4a3f6e', dark = '#28223f', red = '#ff2e5f', steel = '#8c93b5';
  const r = rig({ hip: 17, neck: 17, sh: 10, shY: 14, ua: 7, lg: 4.6, ul: 7.5 });
  r.hips.a(tb(14, 6, 10), dark, [0, 1, 0]).a(tb(15, 2.4, 11), '#80552f', [0, 4, 0]);
  r.torso.a(tb(14, 14, 10, 1.35, 1.2), coat, [0, 10, 0]).a(tb(3, 16, 1.4), '#80552f', [0, 10, 6], [0, 0, 0.7]).a(tb(1.4, 10, 1), '#c33cff', [6, 9, 5.8], [0, 0, -0.15], 1);
  r.head
    .a(sph(9.4, 9, 7), coat, [0, 5.4, -0.6], [0, 0, 0], 0, [1.02, 1, 1])
    .a(cone(7, 9, 6), coat, [0, 13, -3.4], [-0.6, 0, 0])
    .a(sph(7, 9, 6), '#0a0912', [0, 4.4, 3.2])
    .a(tb(3.6, 1.7, 1.4), red, [-3, 5.4, 9.8], [0, 0, -0.25], 2.2)
    .a(tb(3.6, 1.7, 1.4), red, [3, 5.4, 9.8], [0, 0, 0.25], 2.2)
    .a(tb(2, 9, 2.6), red, [3.4, 11.8, 4.4], [-0.7, 0, -0.2], 0.5)
    .a(tb(6, 3.4, 2), '#2ad4e0', [0, 0.8, 9], [0, 0, 0], 0.5);
  r.aL.a(sph(5.6, 8, 6), steel, [1, 0, 0]).a(cyl(3.2, 3, 8), steel, [0, -4, 0]);
  r.fL.a(tb(7.4, 8, 7.4, 0.8), steel, [0, -4, 0]).a(sph(1.8), '#2ad4e0', [4, -3, 0], [0, 0, 0], 1.6).a(tb(7, 4, 6), '#5d6488', [0, -9, 0]);
  r.aR.a(sph(4.8, 8, 6), coat, [-0.6, 0, 0]).a(cyl(3.2, 2.8, 8), '#e0a078', [0, -4, 0]);
  r.fR.a(cyl(2.8, 2.9, 8), dark, [0, -4, 0]).a(tb(2, 2, 6), dark, [0, -8, 1]).a(tb(2.8, 2.8, 17), red, [0, -8, 11], [0, 0, 0], 1.5);
  for (const [u, l] of [[r.lL, r.sL], [r.lR, r.sR]]) {
    u.a(cyl(4, 3.6, 8), dark, [0, -3.6, 0]);
    l.a(tb(6.4, 8, 6.4, 0.85), coat, [0, -4, 0]).a(tb(7, 3, 11), '#14121f', [0, -8, 1.6]);
  }
  return done(r, 'thug');
}

/** 원거리 갱 */
export function gunner() {
  const coat = '#3a5765', dark = '#1d2e39', am = '#ffb03a', steel = '#8fa6b2';
  const r = rig({ hip: 19, neck: 16, sh: 8, shY: 13, ua: 7, lg: 3.8, ul: 8.5 });
  r.hips.a(tb(11, 6, 8), dark, [0, 1, 0]).a(tb(14, 12, 10, 0.75), coat, [0, -3, 0]);
  r.torso.a(tb(11, 13, 8, 1.3, 1.2), coat, [0, 9, 0]).a(tb(10, 11, 7, 0.85), steel, [0, 10, -7]).a(tb(1.6, 7, 1), am, [0, 10, -10.8], [0, 0, 0], 1.6);
  r.head
    .a(sph(8, 10, 7), steel, [0, 6, 0], [0, 0, 0], 0, [1, 0.95, 1])
    .a(cyl(3.4, 3.4, 3, 10), dark, [0, 5.6, 8], [PI / 2, 0, 0])
    .a(cyl(2.4, 2.4, 3.4, 10), am, [0, 5.6, 8.4], [PI / 2, 0, 0], 2)
    .a(cyl(9, 10, 2.4, 10), dark, [0, 10, 0])
    .a(tb(1, 9, 1), steel, [6, 14, -3])
    .a(sph(1.4, 6, 5), am, [6, 19, -3], [0, 0, 0], 2);
  for (const [u, l, s] of [[r.aL, r.fL, 1], [r.aR, r.fR, -1]]) {
    u.a(tb(6, 5, 7), steel, [s, 0, 0]).a(cyl(2.6, 2.4, 7), coat, [0, -4, 0]);
    l.a(cyl(2.6, 2.6, 8), dark, [0, -4, 0]);
  }
  r.fR.a(tb(4.4, 5.4, 21), dark, [2, -8, 7]).a(cyl(1.7, 1.7, 9), steel, [2, -8, 20], [PI / 2, 0, 0]).a(tb(1.2, 2, 13), am, [4.6, -8, 6], [0, 0, 0], 1.4);
  for (const [u, l] of [[r.lL, r.sL], [r.lR, r.sR]]) {
    u.a(cyl(3.2, 2.8, 9), dark, [0, -4, 0]);
    l.a(tb(5, 9, 5, 0.85), coat, [0, -4.6, 0]).a(tb(5.6, 2.6, 9), '#0f181f', [0, -9.4, 1.4]);
  }
  return done(r, 'gunner');
}

/** 볼트 위버: 구리 코일 팔, 송전탑 어깨, 늘어진 전선 */
export function weaver() {
  const robe = '#303a62', dark = '#171d38', y = '#ffc922', steel = '#7f8ab0', copper = '#d98a3a';
  const r = rig({ hip: 38, neck: 32, sh: 15, shY: 26, ua: 14, lg: 6.4, ul: 17 });
  r.hips.a(tb(17, 9, 12), dark, [0, 1, 0]).a(torus(9.4, 1.3), y, [0, 6, 0], [PI / 2, 0, 0], 1.2);
  r.torso
    .a(tb(16, 24, 12, 1.5, 1.2), robe, [0, 16, 0])
    .a(tb(9, 8, 2, 1.5), y, [0, 19, 8], [PI, 0, 0], 1.5)
    .a(tb(5, 8, 2, 1.5), dark, [0, 21, 9], [PI, 0, 0])
    .a(cyl(12, 21, 9, 10), robe, [0, 28, 0])
    .a(torus(18.4, 1.3, 20), y, [0, 26, 0], [PI / 2, 0, 0], 1.2)
    .a(torus(14, 1, 20), copper, [0, 30, 0], [PI / 2, 0, 0]);
  for (const s of [1, -1]) {
    r.torso.a(cyl(2, 2.8, 26, 7), steel, [s * 15, 41, -9], [-0.2, 0, -s * 0.28]);
    for (let i = 0; i < 4; i++) r.torso.a(torus(4.4 - i * 0.4, 1.1, 10), copper, [s * (14.6 + i * 1.3), 38 + i * 4.6, -8.4 - i], [PI / 2 - 0.2, 0, 0]);
    r.torso.a(sph(4.4, 10, 8), y, [s * 19.4, 57, -12.4], [0, 0, 0], 2.2);
  }
  r.head
    .a(sph(11.4, 10, 8), robe, [0, 8, -1])
    .a(cone(9.5, 17, 7), robe, [0, 18, -4], [-0.35, 0, 0])
    .a(sph(9, 10, 7), '#05060d', [0, 6.4, 3.6])
    .a(tb(13, 2.8, 2), y, [0, 7.6, 12.2], [0, 0, 0], 2.6)
    .a(torus(10.6, 1.1, 16, PI), copper, [0, 7, 4], [-0.1, 0, 0]);
  for (const [u, l, s] of [[r.aL, r.fL, 1], [r.aR, r.fR, -1]]) {
    u.a(sph(6.6, 9, 7), steel, [s, 0, 0]).a(cyl(3.6, 3.2, 14), dark, [0, -7, 0]);
    l.a(cyl(4, 4, 17, 9), dark, [0, -8, 0]);
    for (let i = 0; i < 4; i++) l.a(torus(6.8, 1.9, 12), i % 2 ? copper : y, [0, -3.4 - i * 3.7, 0], [PI / 2, 0, 0], i % 2 ? 0 : 0.9);
    l.a(cyl(8.6, 7, 4, 9), steel, [0, -0.4, 0]).a(cyl(7, 8.6, 4, 9), steel, [0, -17, 0]);
    for (const a of [-1, 0, 1]) l.a(cone(1.9, 9, 5), steel, [a * 4, -22, 2], [PI + 0.2, 0, a * 0.2]);
  }
  for (const [u, l] of [[r.lL, r.sL], [r.lR, r.sR]]) {
    u.a(cyl(5, 4, 17), dark, [0, -8, 0]);
    l.a(tb(8, 7, 8, 0.8), steel, [0, 0, 1]).a(tb(7.6, 17, 8, 0.85), robe, [0, -9, 0]).a(tb(9, 4, 15, 0.9), dark, [0, -19, 2.4]).a(tb(9.4, 1.4, 15.6), y, [0, -20.6, 2.4], [0, 0, 0], 1);
  }
  r.cables = [];
  for (let i = 0; i < 10; i++) {
    const a = PI * 0.22 + (i / 9) * PI * 1.56;
    const b = new Bone(r.torso, Math.sin(a) * 13, 24, Math.cos(a) * 10);
    b.rotation.order = 'YXZ';
    b.rotation.y = a;
    let q = b;
    for (let j = 0; j < 3; j++) {
      q.a(cyl(1.1, 1.1, 12, 5), i % 3 ? y : copper, [0, -6, 2], [0, 0, 0], i % 3 ? 0.8 : 0);
      if (j < 2) q = new Bone(q, 0, -11.6, 0);
      else q.a(sph(1.9, 6, 5), y, [0, -12, 2], [0, 0, 0], 2.4);
    }
    r.cables.push(b);
  }
  return done(r, 'weaver');
}

/** 자세: 걷기 위상 ph, 걷는 정도 mv, 시간 t */
export function pose(r, t, ph, mv, lean = 0.22) {
  const s = Math.sin(ph), c = Math.cos(ph);
  r.lL.rotation.x = -s * 0.95 * mv;
  r.lR.rotation.x = s * 0.95 * mv;
  r.sL.rotation.x = Math.max(0, c) * 1.35 * mv + 0.06;
  r.sR.rotation.x = Math.max(0, -c) * 1.35 * mv + 0.06;
  r.aL.rotation.set(s * 0.8 * mv, 0, 0.2);
  r.aR.rotation.set(-s * 0.6 * mv, 0, -0.22);
  r.fL.rotation.set(-0.35 - 0.5 * mv, 0, 0);
  r.fR.rotation.set(-0.25 - 0.3 * mv, 0, 0);
  r.torso.rotation.set(lean * mv, s * 0.14 * mv, 0);
  r.head.rotation.set(-lean * 0.7 * mv + Math.sin(t * 2.2) * 0.02, 0, 0);
  r.hips.position.y = r.hip + Math.abs(c) * 2.2 * mv + Math.sin(t * 2.2) * 0.35 * (1 - mv);
  if (r.tailL) {
    const w = Math.sin(t * 9) * 0.1 * mv + Math.sin(t * 2) * 0.04;
    r.tailL.rotation.set(0.2 + 0.75 * mv + w, 0, 0.1);
    r.tailR.rotation.set(0.2 + 0.75 * mv - w, 0, -0.1);
  }
}
/** 칼 휘두르기: q 0~1 (준비 → 베기 → 여운), side = 좌우 번갈아 */
export function slash(r, q, side) {
  const k = q < 0.22 ? -(q / 0.22) : q < 0.5 ? -1 + 2.2 * (1 - (1 - (q - 0.22) / 0.28) ** 3) : 1.2 * (1 - (q - 0.5) / 0.5);
  const w = q < 0.5 ? 1 : 1 - (q - 0.5) / 0.5;
  r.torso.rotation.y += -side * k * 0.75;
  r.torso.rotation.x += 0.2 * w;
  r.aR.rotation.set(-1.25 * w, -side * k * 1.3, -0.3 * w);
  r.fR.rotation.set(-0.25 * w, 0, 0);
  r.blade.rotation.set(0.75 + 0.6 * w, 0, 0);
}
