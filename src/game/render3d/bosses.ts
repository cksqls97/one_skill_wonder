// 보스 모델 (V3): 스웜부터 케르베로스까지. 저마다 윤곽만 봐도 누구인지 알 수 있게 하고, 몸에서 떨어져 떠 있는 부품은 스스로 움직임(movers)
// 앞 = +z, 캐릭터의 왼쪽 = +x. 자세는 bossPoses.ts, 기준은 docs/V3_PLAN.md '모델 기준'
import * as T from 'three';
import { body, done, FORWARD, shard, skeleton, tail, type Skeleton } from './figure';
import { Bone, sweep, torus, type Model, type Mover, type MoverInput, type Vec3 } from './kit';

const O: Vec3 = [0, 0, 0];
const UP: Vec3 = [0, 1, 0];
const BACK: Vec3 = [0, 0, -1];
const SIDES = [1, -1] as const;
const TAU = Math.PI * 2;
/** 보스 눈·코어의 자홍 (위험 표시의 빨강과 겹치지 않게) */
const MAGENTA = '#ff4fc8';

/** 스스로 움직이는 부품을 답니다 */
function mover(r: Skeleton, parent: Bone, at: Vec3, run: Mover['run']): Bone {
  const bone = new Bone(parent, ...at);
  r.movers.push({ bone, run });
  return bone;
}
const up4 = new T.Matrix4();
const toLocal = new T.Matrix4();
const wantP = new T.Vector3();
const wantQ = new T.Quaternion();
const parentQ = new T.Quaternion();
const wantE = new T.Euler();
/**
 * 몸이 쓰러질 때 떨어지는 부품: 제자리에서 땅 위의 자리 at(몸 기준)로 떨어져 rot으로 누움.
 * late(0~1)만큼 늦게 떨어지기 시작해 부품들이 한꺼번에 떨어지지 않음
 */
function drop(o: T.Object3D, m: MoverInput, at: Vec3, rot: Vec3, late = 0): void {
  const x = Math.max(0, Math.min(1, (m.down - late * 0.5) / (1 - late * 0.5)));
  if (x <= 0) return;
  toLocal.identity();
  for (let b = o.parent; b && b !== m.rig.root; b = b.parent) toLocal.premultiply(up4.compose(b.position, b.quaternion, b.scale));
  parentQ.setFromRotationMatrix(toLocal).invert();
  wantP.set(...at).applyMatrix4(toLocal.invert());
  wantQ.setFromEuler(wantE.set(...rot)).premultiply(parentQ);
  o.position.lerp(wantP, x);
  o.quaternion.slerp(wantQ, x);
}
/** 앞뒤(z)로 뻗은 통 */
const barrel = (z0: number, z1: number, w0: number, w1: number, n = 8): T.BufferGeometry => sweep([[0, 0, z0], [0, 0, z1]], [[w0, w0], [w1, w1]], { n, smooth: 1, flat: true, front: UP });
/** 각진 덩어리: 아래에서 위로 이어 뽑음 */
const block = (path: number[][], widths: number[][], n = 6): T.BufferGeometry => sweep(path, widths, { n, flat: true, smooth: 1 });
/** 어깨에서 옆·뒤로 빠지는 판 */
const wing = (s: number, p: number[][], w: number, t: number): T.BufferGeometry => shard(p.map(([x, y, z]) => [s * x!, y!, z!]), w, t, { side: [0, 0.45, 0.9], front: [s, 0.7, 0] });
/** 얼굴을 덮은 두건과 뒤로 빠지는 꼭지 */
function hood(r: Skeleton, cloth: string, trim: string, k = 1, reach = 8.6, tailTip = 15): void {
  r.head
    .put(sweep([[0, 0, 1], [0, 4 * k, 1.4], [0, 9 * k, 0.6]], [[2 * k, 2 * k], [3.6 * k, 3.8 * k], [3.4 * k, 3 * k]]), '#05060d')
    .put(sweep([[0, -3 * k, -2], [0, 4 * k, -1.8], [0, 10 * k, -0.8], [0, 14 * k, 0]], [[6 * k, 2 * k, 5 * k], [5.8 * k, 2.4 * k, 5 * k], [5 * k, 4.8 * k, 4.8 * k], [1.6 * k, 2.6 * k, 2.4 * k]], { n: 7, flat: true }), cloth)
    .put(shard([[0, 12.6 * k, 0], [0, 13.4 * k, 4.6 * k], [0, 9.6 * k, reach * k]], 4 * k, 1.2, { front: UP }), cloth)
    .put(shard([[0, 11 * k, -2], [0, 15 * k, -6 * k], [0, 16 * k, -tailTip * k]], 3.8 * k, 2.4, { front: UP }), cloth);
  for (const s of SIDES) r.head.put(shard([[0, 13.9 * k, 3 * k], [s * 3.4 * k, 11.6 * k, 4 * k], [s * 5.4 * k, 6 * k, 1.6 * k], [s * 5.2 * k, -1, 0.8]], 0.7, 0.6, { side: FORWARD, front: [s, 0, 0] }), trim, O, O, 1.3);
}
/** 눈높이를 가로지르는 바이저 */
function visor(b: Bone, color: string, y: number, z: number, w: number, h = 1.2): void {
  for (const s of SIDES) b.put(shard([[0, y, z], [s * w * 0.6, y + 0.4, z - 0.9], [s * w, y + 1.4, z - 3.4]], h, 0.6, { side: UP, front: [s * 0.5, 0, 0.8] }), color, O, O, 2.4);
}
/** 정강이 판과 무릎 날 */
function greaves(r: Skeleton, color: string, trim: string | null, k = 1): void {
  const l = r.build.shin;
  for (const [b, s] of [[r.shinL, 1], [r.shinR, -1]] as const) {
    b.put(shard([[0, 5 * k, 2.4 * k], [0, -l * 0.08, 4 * k], [0, -l * 0.5, 3 * k], [0, -l * 0.9, 2.2 * k]], 2.9 * k, 1.2 * k), color);
    if (trim) b.put(shard([[s * 2.3 * k, -l * 0.15, 0], [s * 2.5 * k, -l * 0.5, 0.3], [s * 1.7 * k, -l * 0.92, 0.6]], 0.8, 0.5, { side: FORWARD, front: [s, 0, 0] }), trim, O, O, 1.3);
  }
}

/** 스웜 오퍼레이터: 긴 외투의 조종사, 어깨 위에 뜬 포드 둘과 둘레를 도는 작은 드론 */
export function swarm(): Model {
  const coat = '#34406e', dark = '#141a33', cy = '#1fe6e0', steel = '#9fabd0';
  const r = skeleton({ hip: 49, chest: 29, thigh: 24, shin: 22, arm: 15.4, fore: 15.6, shoulder: 9.2, legGap: 3.6 });
  body(r, { top: dark, pants: '#1f2747', boot: '#262f55', sole: cy, sleeve: coat, fore: coat, glove: '#0c1022' }, 1.28);
  greaves(r, steel, null, 0.95);
  r.torso
    .put(sweep([[0, 4, 0], [0, 14, 0.8], [0, 23, 0], [0, 28, -1]], [[5.2, 4.2], [8.2, 5.6], [11, 5.8], [5, 3.8]], { n: 8, flat: true }), coat)
    .put(shard([[0, 26, 5.2], [0, 16, 7], [0, 2, 4.8]], 3, 0.7), dark);
  for (const s of SIDES) {
    r.torso
      .put(shard([[s * 3.6, 27.4, 4], [s * 3.4, 17, 7], [s * 1.8, 2, 5.2]], 0.9, 0.7), cy, O, O, 1.5)
      .put(wing(s, [[4, 27.5, 2], [12, 27.5, 0], [20, 30, -8]], 4.6, 1.6), steel)
      .put(wing(s, [[5, 25, 1.4], [12, 23.6, 0], [18, 22, -7]], 3.8, 1.3), coat)
      // 등의 안테나
      .put(shard([[s * 3.4, 22, -5], [s * 5, 36, -9], [s * 5.4, 52, -14]], 0.7, 0.7), steel)
      .put(barrel(-0.9, 0.9, 1, 1), cy, [s * 5.3, 50, -13.4], O, 2);
    // 포드: 앞을 노려보는 렌즈, 뒤로 젖힌 날개
    const pod = mover(r, r.torso, [s * 21, 36, -2], (o, m) => {
      const up = m.wind * (1 - m.strike);
      o.position.set(s * (21 + up * 7 - m.strike * 5), 36 + Math.sin(m.t * 1.9 + s) * 1.6 + up * 9 - m.strike * 6, -2 - up * 6 + m.strike * 15);
      o.rotation.set(0.12 + m.strike * 0.35 - up * 0.3, -s * 0.12, s * Math.sin(m.t * 1.3) * 0.08);
      drop(o, m, [s * 34, 5.5, s > 0 ? 12 : -6], [0.35, s * 0.9, s * 0.7], s > 0 ? 0 : 0.4);
    });
    pod
      .put(sweep([[0, 0, -8], [0, 0.4, -3], [0, 0, 3], [0, 0, 6]], [[1, 1], [5.4, 5], [5.8, 5.4], [3.8, 3.6]], { n: 8, flat: true, front: UP }), coat)
      .put(torus(4.1, 0.9, 16), steel, [0, 0, 5.6])
      .put(torus(2.8, 0.55, 14), MAGENTA, [0, 0, 6.6], O, 2)
      .put(barrel(5, 7.2, 1.7, 1.1), MAGENTA, O, O, 2.4)
      .put(shard([[0, 3.6, 0], [0, 9, -4], [0, 17, -11]], 1.2, 1.6, { front: BACK }), steel)
      .put(shard([[0, 5.4, 3], [0, 6.6, -2], [0, 5, -8]], 0.8, 0.5, { front: UP }), cy, O, O, 1.6);
    for (const e of SIDES) pod.put(shard([[e * 4, 0, 1], [e * 9, 1.6 * e * s, -2], [e * 14, 4 * e * s, -9]], 2.6, 0.9, { side: FORWARD, front: UP }), steel).put(shard([[e * 5, 0.8, 2.6], [e * 9.6, 1.6 * e * s + 0.6, -0.6], [e * 13.6, 4 * e * s, -8]], 0.5, 0.5, { side: FORWARD, front: UP }), cy, O, O, 1.4);
  }
  hood(r, coat, cy, 0.95);
  r.head.put(sweep([[0, 0.6, 4], [0, 3.4, 4]], [[1.3, 1], [2.2, 1.4]], { smooth: 1 }), '#ffd0ae');
  visor(r.head, cy, 5.8, 5.8, 4.6, 1.5);
  // 왼 팔뚝의 조종판
  r.foreL.put(sweep([[0, -2, 0.2], [0, -8, 0.4], [0, -14, 0]], [[2.9, 3], [3.2, 3.4], [2.1, 2.1]], { n: 6, flat: true }), steel).put(shard([[2.6, -3, 1], [4, -8, 1.6], [3, -14, 1]], 2.4, 0.5, { side: FORWARD, front: [1, 0, 0] }), cy, O, O, 1.7);
  r.foreR.put(sweep([[0, -2, 0.2], [0, -8, 0.4], [0, -14, 0]], [[2.7, 2.8], [2.9, 3], [2, 2]], { n: 6, flat: true }), steel);
  // 둘레를 도는 작은 드론 넷: 공격을 모으면 바깥으로 벌어졌다가 앞으로 쏟아짐
  for (let i = 0; i < 4; i++) {
    const b = mover(r, r.hips, [0, 0, 0], (o, m) => {
      const a = m.t * 1.15 + (i * TAU) / 4;
      const d = 27 + m.wind * 9 - m.strike * 12;
      o.position.set(Math.cos(a) * d, 8 + Math.sin(m.t * 1.7 + i * 1.6) * 4 + m.wind * 10, Math.sin(a) * d + m.strike * 16);
      o.rotation.set(0, -a, 0.2);
      const lie = i * 1.7 + 0.5;
      drop(o, m, [Math.cos(lie) * (38 + i * 5), 1.8, 14 + Math.sin(lie) * (24 + i * 4)], [0.1, i * 2.1, i % 2 ? 0.5 : -0.4], i * 0.28);
    });
    b.put(shard([[0, 0, -4.4], [0, 0.6, 0], [0, 0, 7]], 2.6, 1.3, { front: UP }), steel).put(barrel(-5.4, -3.4, 0.6, 1.2), cy, O, O, 2.2);
    for (const e of SIDES) b.put(shard([[e * 1.4, 0, 1], [e * 4.6, 1, -2.4], [e * 7, 2.4, -6.4]], 1.3, 0.5, { side: FORWARD, front: UP }), coat);
  }
  r.tails = [tail(r.hips, [3.4, 4, -3.4], 40, 4.4, coat, cy, -0.25), tail(r.hips, [-3.4, 4, -3.4], 40, 4.4, coat, cy, 0.25), tail(r.hips, [6.2, 3.6, 0.8], 36, 3.4, '#29335a', cy, -1.3), tail(r.hips, [-6.2, 3.6, 0.8], 36, 3.4, '#29335a', cy, 1.3)];
  return done(r, 'swarm');
}

/** 헤비 크러셔: 구부린 거구. 오른팔은 유압 망치, 등에는 뒤로 젖힌 배기관 */
export function crusher(): Model {
  const plate = '#46526f', dark = '#1b2236', y = '#ffc21f', steel = '#a4afc8', heat = '#ff9a2e', cy = '#37e6ee';
  const r = skeleton({ hip: 45, chest: 33, thigh: 20.5, shin: 19.4, arm: 17.5, fore: 17, shoulder: 17, legGap: 6.6, foot: 1.7 });
  body(r, { top: dark, pants: '#28314c', boot: plate, sole: y, sleeve: '#28314c', fore: dark, glove: dark }, 1.95);
  greaves(r, y, null, 1.55);
  r.hips.put(block([[0, -4, 0.6], [0, 2, 0.6], [0, 5, 0]], [[7, 6], [10.4, 7.6], [9.6, 7]], 8), dark);
  for (const s of SIDES) r.hips.put(shard([[s * 8, 4, 3], [s * 11, -4, 4], [s * 11.5, -15, 3]], 5, 1.3, { side: FORWARD, front: [s, 0, 0.3] }), plate).put(shard([[s * 3, 3, 7.4], [s * 4, -6, 8.4], [s * 4, -14, 7]], 3.4, 1), plate);
  // 가슴: 앞으로 튀어나온 쐐기꼴 갑판과 열기 배출구
  r.torso
    .put(sweep([[0, 3, 0.5], [0, 15, 3], [0, 26, 2], [0, 34, -2]], [[9.4, 7], [14.5, 10, 8], [18.5, 10, 10], [9, 6, 7]], { n: 8, flat: true }), plate)
    .put(shard([[0, 32, 9], [0, 22, 14.6], [0, 7, 8.6]], 6.6, 1.6), dark)
    .put(sweep([[0, 24, -8], [0, 33, -10], [0, 39, -7]], [[10, 5], [12, 7], [6, 4]], { n: 7, flat: true }), dark);
  for (let i = 0; i < 4; i++) for (const s of SIDES) r.torso.put(shard([[0, 13 + i * 3.6, 12 + i * 0.7], [s * 3.4 + s * i * 0.4, 14.4 + i * 3.6, 11 + i * 0.8]], 0.85, 0.7, { side: UP }), heat, O, O, 1.7);
  for (const s of SIDES) {
    // 노랑·검정 빗금 어깨: 바깥으로 갈수록 좁아지며 뒤로 들린 두꺼운 판
    const guard = new Bone(r.torso, s * 19, 34, -1);
    guard.rotation.set(-0.12, s * 0.12, -s * 0.18);
    const rim = [[-10, 0], [-4, 3.4], [2, 4], [8, 1.6], [14, -4]] as const;
    const widths = [9, 11.4, 11, 9, 5];
    for (let i = 0; i < 4; i++) {
      const [x0, y0] = rim[i]!;
      const [x1, y1] = rim[i + 1]!;
      guard.put(sweep([[s * x0, y0, 0], [s * x1, y1, -i * 1.2]], [[widths[i]!, 5.4 - i * 0.7], [widths[i + 1]!, 5.4 - (i + 1) * 0.7]], { n: 8, flat: true, smooth: 1, side: FORWARD, front: UP }), i % 2 ? dark : y);
    }
    guard.put(shard([[s * 10, 0, 1], [s * 17, 3, -4], [s * 24, 11, -14]], 4.6, 2.2, { side: FORWARD, front: UP }), y);
    // 배기관
    r.torso
      .put(sweep([[s * 6, 28, -13], [s * 7, 44, -15], [s * 9, 57, -23]], [[2.8, 2.8], [3, 3], [3.6, 3.6]], { n: 7, flat: true }), steel)
      .put(sweep([[s * 8.8, 56, -22.4], [s * 9.2, 58, -23.8]], [[2.9, 2.9], [2.9, 2.9]], { n: 7, smooth: 1 }), heat, O, O, 2.2)
      .put(torus(3.6, 0.7, 10), y, [s * 7, 45, -15.3], [Math.PI / 2 - 0.3, 0, 0]);
  }
  // 어깨 사이에 낮게 묻힌 머리: 안전모, 바이저, 방독면
  r.head
    .put(sweep([[0, -3, 4], [0, 1, 6], [0, 6, 5.4]], [[4, 3.6], [4.8, 4.4], [4.4, 4]], { n: 8 }), '#0c1020')
    .put(sweep([[0, 4.6, 5.2], [0, 8, 4.8], [0, 12, 3.4]], [[6.4, 6.6, 6.6], [6, 5.8, 6.2], [1.6, 2, 2.4]], { n: 9 }), y)
    .put(shard([[0, 5.6, 9], [0, 6, 13], [0, 4.4, 16]], 5.2, 0.9, { front: UP }), y)
    .put(shard([[0, 7.2, 11.6], [0, 13, 5.6], [0, 10.4, -4]], 1.3, 1.4, { front: UP }), '#d58e10')
    .put(barrel(7, 11.6, 2.6, 1.7), steel, [0, -1.6, 0]);
  visor(r.head, cy, 2.8, 10.9, 4.6, 1);
  // 오른팔: 유압 실린더와 망치 머리
  r.armR.put(sweep([[0, 2, 0], [0, -8, 0], [0, -17, 0]], [[5.4, 5.6], [5.8, 6], [4.2, 4.4]], { n: 7, flat: true }), dark);
  r.foreR
    .put(block([[0, 3, 0], [0, -2, 0], [0, -11, 0], [0, -14, 0]], [[4.6, 5], [7.4, 7.8], [8, 8.4], [5.4, 5.8]]), y)
    .put(block([[0, -4.6, 0], [0, -7.4, 0]], [[8.2, 8.5], [8.4, 8.7]]), dark)
    .put(sweep([[0, -13, 0], [0, -22, 0]], [[3.2, 3.2], [3.2, 3.2]], { smooth: 1 }), steel);
  r.handR
    .put(block([[0, -3, 0], [0, -6, 0], [0, -17, 0], [0, -20, 0]], [[7, 8], [10.4, 11.4], [10.4, 11.4], [8, 9]]), steel)
    .put(block([[0, -9.6, 0], [0, -12.4, 0]], [[10.7, 11.7], [10.7, 11.7]]), heat, O, O, 1.5)
    .put(shard([[0, -7, -10], [0, -13, -16], [0, -10, -25]], 4, 3, { front: UP }), y);
  // 왼팔: 강철 주먹
  r.armL.put(sweep([[0, 2, 0], [0, -8, 0], [0, -17, 0]], [[5.4, 5.6], [5.8, 6], [4.2, 4.4]], { n: 7, flat: true }), dark);
  r.foreL.put(block([[0, 3, 0], [0, -4, 0.4], [0, -13, 0.4], [0, -17, 0]], [[4.4, 4.8], [6.6, 7], [7.2, 7.6], [5, 5.4]]), steel).put(shard([[1, -3, -5], [1, 4, -9], [1, 13, -13]], 3, 2, { front: BACK }), y);
  r.handL.put(block([[0, 0, 0.6], [0, -4, 1.2], [0, -10, 1.6]], [[4.8, 5.2], [6.4, 6.8], [4.6, 5]]), plate);
  for (const a of [-1.5, -0.5, 0.5, 1.5]) r.handL.put(shard([[a * 3, -3.6, 6.4], [a * 3.1, -7.4, 8.6], [a * 2.8, -11, 5.4]], 1.4, 1.4), steel);
  return done(r, 'crusher');
}

/** 그림자 쌍검: 마른 암살자. 깊은 두건과 가로 틈새 눈, 두 자루 휜 광검 */
export function shadow(): Model {
  const coat = '#372f63', dark = '#17142c', v = '#a866ff', blade = '#efe2ff', steel = '#8f8cc0';
  const r = skeleton({ hip: 53, chest: 28, thigh: 26.4, shin: 24, arm: 16.4, fore: 16.6, shoulder: 8, legGap: 3.2 });
  body(r, { top: dark, pants: '#221d42', boot: dark, sole: v, sleeve: dark, fore: '#2a2450', glove: '#0c0a1a' }, 1.12);
  greaves(r, coat, v, 0.8);
  r.torso
    .put(sweep([[0, 5, 0], [0, 15, 0.8], [0, 23, 0], [0, 27.6, -0.8]], [[4.4, 3.6], [6.8, 4.8], [9.2, 5], [4, 3.2]], { n: 7, flat: true }), coat)
    .put(shard([[-6.6, 25, 3.4], [-0.6, 14, 6.2], [4.4, 1, 4]], 1, 0.7), v, O, O, 1.5)
    .put(shard([[6.6, 25, 3.4], [0.6, 14, 6.2], [-4.4, 1, 4]], 1, 0.7), v, O, O, 1.5)
    // 목을 감아 올린 옷깃
    .put(sweep([[0, 24, 0], [0, 29, 0.4], [0, 32, 1]], [[6, 4.8], [6.6, 5.6], [5.4, 5]], { n: 7, flat: true }), dark);
  for (const s of SIDES) r.torso.put(wing(s, [[4, 26, 2], [11, 27, -1], [18, 33, -11]], 3.8, 1.2), steel).put(wing(s, [[4, 23.4, 1.6], [10, 22, -1], [16, 24, -9]], 3, 1), coat);
  hood(r, coat, v, 0.92, 10.4, 19);
  visor(r.head, v, 5.6, 5.4, 4.4, 0.85);
  // 두 자루의 휜 칼: 오른손은 blade 관절, 왼손은 손에 붙은 채
  const knife = (b: Bone): void => {
    b.put(sweep([[0, 0, -4], [0, 0, 3]], [[0.7, 1], [0.7, 1.1]], { n: 6, smooth: 1, front: UP }), '#0c0a1a')
      .put(shard([[0, -1.8, 2.6], [0, 0, 4.4], [0, 3, 2.4]], 1, 0.8, { front: UP }), steel)
      .put(sweep([[0, 0, 3.4], [0, -1, 14], [0, 0.4, 25], [0, 5, 37]], [[0.6, 1.5], [0.6, 1.7], [0.5, 1.4], [0.08, 0.1]], { n: 4, flat: true, front: UP }), blade, O, O, 0.8)
      .put(sweep([[0, -1.6, 4], [0, -2.7, 14], [0, -1, 25.4], [0, 4.8, 38]], [[0.75, 0.6], [0.7, 0.7], [0.6, 0.6], [0.08, 0.08]], { n: 4, flat: true, front: UP }), v, O, O, 2);
  };
  r.blade = new Bone(r.handR, 0, -2, 0.6);
  knife(r.blade);
  const left = new Bone(r.handL, 0, -2, 0.6);
  left.rotation.x = 2.6;
  knife(left);
  for (const f of [r.foreL, r.foreR]) f.put(sweep([[0, -2, 0.2], [0, -8, 0.4], [0, -15, 0]], [[2.2, 2.3], [2.5, 2.6], [1.7, 1.7]], { n: 6, flat: true }), coat).put(shard([[0, -6, -2], [0, 1, -4.6], [0, 10, -7]], 1, 1.2, { front: BACK }), steel);
  // 갈라진 자락과 목 뒤로 흐르는 긴 천
  r.tails = [tail(r.torso, [2.2, 27, -4], 46, 2.2, '#6a3fc0', null, -0.3), tail(r.torso, [-2.2, 27, -4], 52, 2.2, '#6a3fc0', null, 0.3)];
  for (const [x, z, a, len] of [[2.2, -3, -0.12, 40], [-2.2, -3, 0.12, 40], [5, -1, -0.95, 36], [-5, -1, 0.95, 36]] as const) r.tails.push(tail(r.hips, [x, 3, z], len, 2.9, coat, v, a));
  return done(r, 'shadow');
}

/** 레일건: 갈라진 두 레일 사이로 전기가 흐르고 코일이 감김 (스나이퍼의 총, 소환한 총 분신) */
export function railgunParts(r: Skeleton, b: Bone): void {
  const dark = '#131b2c', cy = '#2fe3ff', white = '#dbe4f4', steel = '#8d9bb8', eye = '#ffb03a';
  b
    .put(sweep([[0, -2.6, -19], [0, -0.4, -10], [0, 0.6, 0], [0, 0.8, 12]], [[0.9, 3.6], [1.2, 2.2], [1.8, 2.7], [1.8, 2.5]], { n: 6, flat: true, front: UP }), dark)
    .put(sweep([[0, 3, 8], [0, 2.7, 30], [0, 2.2, 56]], [[1.1, 1.1], [1, 0.9], [0.8, 0.6]], { n: 5, flat: true, front: UP }), white)
    .put(sweep([[0, -1.2, 8], [0, -0.9, 30], [0, -0.4, 53]], [[1.1, 1.1], [1, 0.9], [0.8, 0.6]], { n: 5, flat: true, front: UP }), steel)
    .put(sweep([[0, 0.9, 10], [0, 0.9, 52]], [[0.45, 0.6], [0.3, 0.45]], { n: 4, smooth: 1, front: UP }), cy, O, O, 2.4)
    .put(barrel(-5, 9, 1.2, 1.5), dark, [0, 5.4, 0])
    .put(barrel(8.6, 9.8, 1.1, 0.9), eye, [0, 5.4, 0], O, 2)
    .put(shard([[0, -1, 2], [0, -6, 0.6], [0, -10, -1]], 1, 1.6), dark);
  for (let i = 0; i < 5; i++) b.put(torus(2.9 - i * 0.12, 0.7, 10), i % 2 ? steel : cy, [0, 0.9, 13 + i * 4.4], O, i % 2 ? 0 : 1.7);
  // 총구: 모으는 동안 빛이 맺히고, 쏠 때마다 불꽃이 터짐
  const muzzle = mover(r, b, [0, 1.2, 57], (o, m) => {
    const fire = Math.exp(-m.kick * 13);
    o.scale.setScalar(Math.max(0.01, m.wind * (1 - m.strike) * 0.42 + fire * 1.5));
    o.rotation.z = Math.floor(m.t * 9) * 1.1;
  });
  muzzle.put(sweep([[0, 0, -2], [0, 0, 3], [0, 0, 17]], [[1.2, 1.2], [3, 3], [0.2, 0.2]], { n: 6, smooth: 1, flat: true, front: UP }), '#e6fbff', O, O, 2.4);
  for (let i = 0; i < 5; i++) {
    const a = (i * TAU) / 5;
    muzzle.put(shard([[Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0], [Math.cos(a) * 6, Math.sin(a) * 6, 3], [Math.cos(a) * 11, Math.sin(a) * 11, 8]], 2, 1.2), cy, O, O, 2.2);
  }
}

/** 레일건 스나이퍼: 한쪽 망토와 외눈, 몸보다 긴 레일건 */
export function sniper(): Model {
  const coat = '#3a4c6e', dark = '#131b2c', cy = '#2fe3ff', white = '#dbe4f4', steel = '#8d9bb8', eye = '#ffb03a';
  const r = skeleton({ hip: 54, chest: 29, thigh: 26.6, shin: 24.6, arm: 16, fore: 15.6, shoulder: 9, legGap: 3.4 });
  body(r, { top: dark, pants: '#24304a', boot: dark, sole: cy, sleeve: coat, fore: dark, glove: '#0a0f1b' }, 1.22);
  greaves(r, white, null, 0.9);
  r.torso
    .put(sweep([[0, 4, 0], [0, 14, 0.8], [0, 23, 0], [0, 28, -1]], [[4.8, 3.8], [7.6, 5.2], [10.4, 5.4], [4.6, 3.6]], { n: 8, flat: true }), coat)
    .put(shard([[-6, 25, 4], [0, 14, 6.8], [4.6, 0, 4.4]], 1.6, 0.8), '#0a0f1b')
    // 등의 전원 팩과 접힌 안테나
    .put(sweep([[0, 6, -6.4], [0, 14, -8], [0, 25, -7]], [[4.4, 2.4], [5.2, 3], [3.6, 2.2]], { n: 6, flat: true }), steel)
    .put(shard([[0, 23, -10.4], [0, 14, -11.4], [0, 6, -9]], 1, 0.6, { front: BACK }), cy, O, O, 1.8)
    .put(shard([[-3, 22, -9], [-9, 36, -13], [-14, 50, -20]], 0.6, 0.6), steel);
  for (const s of SIDES)
    r.torso
      .put(wing(s, [[4, 27.4, 3], [12, 28, 0.6], [21, 30, -9]], 5.2, 1.7), white)
      .put(wing(s, [[5, 24.6, 2], [12.6, 23, 0], [18, 20.6, -7]], 4.2, 1.4), steel)
      .put(wing(s, [[5, 28.9, 4.4], [12, 29.6, 2.6], [19.6, 31, -6]], 0.6, 0.7), cy, O, O, 1.6);
  hood(r, coat, cy, 0.95, 8, 17);
  // 얼굴: 각진 면갑과 외눈 조준 렌즈
  r.head
    .put(sweep([[0, -0.6, 3], [0, 3, 4.2], [0, 7, 3]], [[1.6, 1.6], [3, 2.4], [2.8, 2]], { n: 6, flat: true }), steel)
    .put(barrel(4, 8.6, 2, 1.7), dark, [-1.6, 5.8, 0])
    .put(barrel(8, 9.2, 1.3, 1), eye, [-1.6, 5.8, 0], O, 2.6)
    .put(shard([[0.6, 5.8, 6.4], [3, 6.2, 5], [4.8, 7.4, 1.8]], 0.6, 0.5, { side: UP }), cy, O, O, 1.8);
  r.blade = new Bone(r.handR, 0, -2, 0.6);
  railgunParts(r, r.blade);
  for (const f of [r.foreL, r.foreR]) f.put(sweep([[0, -2, 0.2], [0, -8, 0.4], [0, -14, 0]], [[2.4, 2.6], [2.8, 2.9], [1.8, 1.8]], { n: 6, flat: true }), steel);
  // 왼쪽 어깨를 덮는 망토와 뒤로 갈라진 외투
  r.tails = [tail(r.torso, [8, 27, -4], 56, 5.2, '#2a3856', cy, -0.5), tail(r.hips, [-3.2, 3, -3], 42, 4, coat, cy, 0.2), tail(r.hips, [3.2, 3, -3], 42, 4, coat, cy, -0.2), tail(r.hips, [-5.8, 3, 0], 36, 3.2, '#2a3856', null, 1.2)];
  return done(r, 'sniper');
}

/** 플라즈마 사제: 발 없이 떠 있는 흰 예복, 등 뒤의 금빛 후광, 두 손 사이의 플라즈마 */
export function priest(): Model {
  const robe = '#e9edf8', shade = '#a9b4d6', gold = '#ffc93a', cy = '#43f0ff', dark = '#1b2340';
  const r = skeleton({ hip: 47, chest: 29, thigh: 22, shin: 20, arm: 15.6, fore: 16, shoulder: 8.8, legGap: 3, flare: 0.24 });
  // 예복: 허리에서 조였다가 아래로 갈수록 뾰족해짐
  r.hips
    .put(sweep([[0, 4, 0], [0, -6, 0.6], [0, -22, 0], [0, -38, -2], [0, -50, -5]], [[4.8, 3.8], [7.6, 6], [6.6, 5.4], [3.4, 3], [0.2, 0.2]], { n: 9, flat: true }), dark)
    .put(shard([[0, 4, 4.6], [0, -12, 7.6], [0, -44, 3]], 4, 0.8), robe)
    .put(shard([[0, 2, 5.6], [0, -12, 8.7], [0, -38, 4.4]], 1.1, 0.7), gold, O, O, 0.7);
  r.torso
    .put(sweep([[0, -1, 0], [0, 8, 0.4], [0, 17, 0.8], [0, 24, 0], [0, 29, -0.8]], [[4.4, 3.4], [5.2, 4], [8, 5.4], [9.8, 5.2], [3.8, 3]], { n: 9, flat: true }), robe)
    .put(shard([[0, 27, 5], [0, 17, 7], [0, 3, 4.6]], 2.8, 0.8), dark)
    .put(shard([[0, 25, 6], [0, 17, 7.8], [0, 6, 5.6]], 1, 0.7), cy, O, O, 2);
  for (const s of SIDES) {
    r.torso
      .put(shard([[s * 3.6, 28, 4], [s * 3.6, 16, 6.8], [s * 2, 2, 4.8]], 1, 0.7), gold, O, O, 0.7)
      // 날개처럼 위로 솟은 어깨 덮개 두 겹
      .put(wing(s, [[3, 27, 2.6], [12, 30, 0], [23, 41, -9]], 5.2, 1.4), robe)
      .put(wing(s, [[4, 28.6, 3.6], [12, 31.4, 1.4], [22.4, 42, -7.6]], 0.8, 0.9), gold, O, O, 0.8)
      .put(wing(s, [[4, 23.6, 2], [12, 23.4, 0], [20, 27, -8]], 4, 1.1), shade);
  }
  for (const [u, l, h, s] of [[r.armL, r.foreL, r.handL, 1], [r.armR, r.foreR, r.handR, -1]] as const) {
    u.put(sweep([[0, 1, 0], [0, -8, 0], [0, -15.6, 0]], [[2.6, 2.7], [2.6, 2.8], [2.3, 2.5]], { n: 7, flat: true }), robe);
    // 아래로 벌어지는 소매
    l.put(sweep([[0, 1, 0], [0, -6, -0.8], [0, -13, -2]], [[2.4, 2.6], [3.4, 3, 4.8], [4.2, 3, 7.6]], { n: 7, flat: true }), robe)
      .put(shard([[0, -11, -6], [0, -15, -10], [0, -25, -12]], 2.8, 0.8, { front: BACK }), shade)
      .put(shard([[s * 3.8, -12.6, 1], [s * 4.2, -13.2, -4], [0, -13.6, -9.6]], 0.7, 0.7, { side: UP, front: [s, 0, 0] }), gold, O, O, 0.8);
    h.put(sweep([[0, 1.6, 0], [0, -2, 0.4], [0, -5.4, 1.2]], [[1.4, 1.5], [1.6, 1.4], [0.5, 0.6]]), dark);
    for (const a of [-1, 0, 1]) h.put(shard([[a * 0.9, -4, 1], [a * 1.5, -7, 1.8], [a * 1.2, -10, 1]], 0.5, 0.5), gold);
    // 손바닥 위의 플라즈마 불꽃
    const orb = mover(r, h, [0, -8, 6], (o, m) => {
      o.scale.setScalar(0.55 + Math.sin(m.t * 5 + s) * 0.05 + m.wind * 1 - m.strike * 0.75);
      o.scale.multiplyScalar(1 - m.down * 0.8);
      o.rotation.set(m.t * 1.4 * s, m.t * 1.9, 0);
    });
    for (const [x, yy, z] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) orb.put(sweep([[-x * 4, -yy * 4, -z * 4], [0, 0, 0], [x * 4, yy * 4, z * 4]], [[0.1, 0.1], [2, 2], [0.1, 0.1]], { n: 4, flat: true, smooth: 2, ...(z ? { front: UP } : x ? { side: UP } : {}) }), cy, O, O, 2.4);
  }
  hood(r, robe, gold, 0.92, 9.4, 13);
  for (const s of SIDES) r.head.put(shard([[s * 0.6, 5, 5], [s * 2.2, 5.8, 4.4], [s * 3.9, 7.8, 2]], 0.7, 0.5, { side: UP }), cy, O, O, 2.8);
  r.head.put(shard([[0, 3.6, 5.2], [0, 0.4, 5], [0, -4, 4]], 0.45, 0.5), cy, O, O, 2);
  // 후광: 시계판처럼 천천히 돌고, 공격을 모으면 커지며 빨라짐
  const halo = mover(r, r.torso, [0, 38, -8], (o, m) => {
    o.position.set(0, 38, -8);
    o.rotation.set(-0.12, 0, m.t * 0.35 + m.wind * 0.9);
    o.scale.setScalar(1 + m.wind * 0.16 - m.strike * 0.1);
    drop(o, m, [-16, 5, -34], [-1.42, 0, 0.6], 0.3);
  });
  halo.put(torus(17, 0.8, 36), gold, O, O, 1.1).put(torus(13.4, 0.4, 30), gold, O, O, 0.7);
  for (let i = 0; i < 12; i++) {
    const a = (i * TAU) / 12;
    const long = i % 3 === 0;
    halo.put(shard([[0, 14, 0], [0, long ? 21 : 18.4, 0], [0, long ? 30 : 22, 0]], long ? 1.6 : 0.9, 0.8), long ? cy : gold, O, [0, 0, a], long ? 1.8 : 0.9);
  }
  // 예복 조각들
  for (const [x, z, a, len, w] of [[4.6, 2.6, -2.4, 40, 3.4], [-4.6, 2.6, 2.4, 40, 3.4], [5.8, -1, -1.2, 44, 3.8], [-5.8, -1, 1.2, 44, 3.8], [0, -4, 0, 50, 4.6]] as const) r.tails.push(tail(r.hips, [x, 3, z], len, w, robe, gold, a));
  return done(r, 'priest');
}

/** 타이탄 워커: 조종석을 품은 보행 병기. 양어깨 미사일 포드, 오른팔은 기관포, 왼팔은 집게 */
export function titan(): Model {
  const plate = '#4b5878', dark = '#1a2136', light = '#8e9cbe', cy = '#2df0e2', am = '#ff9d2f';
  const r = skeleton({ hip: 51, chest: 30, thigh: 23, shin: 23, arm: 15, fore: 16, shoulder: 17.6, legGap: 8, foot: 1.75 });
  body(r, { top: dark, pants: dark, boot: dark, sole: am, sleeve: dark, fore: dark, glove: dark }, 1.7);
  r.hips.put(block([[0, -7, 0], [0, 0, 1], [0, 5, 0]], [[5, 5], [12, 8], [8.6, 7]], 8), plate).put(shard([[0, 3, 8], [0, -6, 10], [0, -15, 6]], 4.4, 1.6), light);
  for (const [u, l, f, s] of [[r.thighL, r.shinL, r.footL, 1], [r.thighR, r.shinR, r.footR, -1]] as const) {
    u.put(block([[0, 3, 0.6], [0, -5, 1.4], [0, -15, 1], [0, -20, 0]], [[5.4, 6], [7, 7.6], [5.6, 6.2], [4, 4.4]]), plate).put(shard([[s * 6.6, 1, 0], [s * 8.4, -8, 0], [s * 6, -19, 1]], 4.4, 1.4, { side: FORWARD, front: [s, 0, 0] }), light);
    l.put(shard([[0, 9, 5], [0, 1, 8.4], [0, -7, 5]], 4.8, 2), light)
      .put(block([[0, -3, 0], [0, -10, -1], [0, -20, 0]], [[4.4, 4.6], [6.6, 6, 7.6], [4.6, 5]]), plate)
      .put(shard([[0, -6, 6], [0, -12, 6.6], [0, -18, 5]], 1.1, 0.7), am, O, O, 1.7)
      .put(shard([[0, -8, -7], [0, 0, -11], [0, 8, -14]], 2.6, 1.8, { front: BACK }), dark);
    // 갈라진 발굽
    for (const e of SIDES) f.put(shard([[e * 3, -0.4, -2], [e * 4.4, -1, 6], [e * 4, -3.6, 15]], 3.4, 2.4, { front: UP }), plate);
    f.put(shard([[0, 0, -3], [0, -1, -8], [0, -3.8, -13]], 3.2, 2, { front: UP }), light);
  }
  // 몸통: 앞으로 튀어나온 뱃머리 꼴 선체와 조종석 유리
  r.torso
    .put(sweep([[0, 0, 0], [0, 9, 2], [0, 20, 1.6], [0, 33, -2], [0, 41, -5]], [[8, 6.4], [13, 9, 9], [17, 11.4, 11], [13.6, 9, 9.6], [6, 4, 5]], { n: 8, flat: true }), plate)
    .put(shard([[0, 13, 11.6], [0, 5, 10.4], [0, -4, 6]], 6.6, 1.4), dark);
  for (const s of SIDES) {
    r.torso
      .put(shard([[s * 3, 37, 6], [s * 10.6, 26, 10.6], [s * 7.4, 9, 11]], 2.6, 1.8), light)
      .put(shard([[s * 8, 12, 11.4], [s * 12.4, 14.4, 8.4], [s * 14.6, 18, 3]], 1.1, 0.8, { side: UP }), am, O, O, 1.8)
      .put(sweep([[s * 9, 24, -11], [s * 10, 34, -15], [s * 12, 42, -22]], [[2.6, 2.6], [2.8, 2.8], [2.2, 2.2]], { n: 6, flat: true }), dark);
    // 미사일 포드: 공격을 모으면 앞으로 고개를 들고, 쏘는 순간 반동으로 물러남
    const pod = mover(r, r.torso, [s * 21, 41, -2], (o, m) => {
      o.rotation.set(-0.12 - m.wind * 0.4 + m.strike * 0.22, s * 0.06, 0);
      o.position.z = -2 - m.strike * 5;
      // 전원이 나가면 포드가 앞으로 고개를 떨굼
      o.rotation.x += m.down * 0.55;
      o.rotation.z = -s * m.down * 0.4;
      o.position.y = 41 - m.down * 5;
    });
    pod
      .put(sweep([[0, 0, -13], [0, 1.4, -5], [0, 1, 9], [0, 0, 11]], [[5, 4], [9.4, 8], [9.8, 8.4], [8.6, 7.4]], { n: 6, flat: true, smooth: 1, front: UP }), plate)
      .put(shard([[0, 9, 9], [0, 11, -3], [0, 8, -19]], 4.4, 1.6, { front: UP }), light)
      .put(shard([[s * 9.6, 0, 9], [s * 12, 1, -4], [s * 9, 2, -17]], 3.4, 1.2, { side: UP, front: [s, 0, 0] }), dark)
      .put(block([[0, -13, 0], [0, -6, 0]], [[3.6, 3.6], [4, 4]]), dark);
    for (const [a, b] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) pod.put(barrel(10, 11.8, 2.7, 2.7), dark, [a * 3.5, b * 3.1 + 0.4, 0]).put(barrel(10.6, 13.4, 1.9, 0.5), am, [a * 3.5, b * 3.1 + 0.4, 0], O, 1.6);
  }
  // 가슴과 등의 화염 분사구 (갈래가 둘보다 많을 때 팔과 함께 뿜음)
  r.torso
    .put(barrel(9, 15.6, 3.2, 4.4), dark, [0, 9, 0]).put(barrel(14.6, 16.2, 3, 2.4), am, [0, 9, 0], O, 1.6)
    .put(barrel(9, 16.6, 3.6, 5), dark, [0, 20, 0], [0, Math.PI, 0]).put(barrel(15.6, 17.2, 3.4, 2.6), am, [0, 20, 0], [0, Math.PI, 0], 1.6);
  // 조종석 유리 (머리 관절에 붙어 플레이어를 따라 돎)
  r.head
    .put(sweep([[0, -13, 9], [0, -7, 12.4], [0, 0, 11], [0, 5, 6]], [[4, 2.6], [6.8, 4], [6.4, 4], [3, 2.4]], { n: 7, flat: true }), dark)
    .put(shard([[0, 2.6, 13.6], [0, -5, 17], [0, -11, 13]], 4.8, 1), cy, O, O, 1.5)
    .put(shard([[0, 5, 12], [0, 8, 6], [0, 8, -4]], 5.4, 1.6, { front: UP }), light);
  for (const s of SIDES) r.head.put(shard([[s * 6, 2, 12], [s * 6.4, -5, 13.6], [s * 3.6, -12, 12]], 1.2, 1.4), light);
  for (const u of [r.armL, r.armR]) u.put(block([[0, 5, 0], [0, 0, 0], [0, -9, 0], [0, -14, 0]], [[5, 5.4], [7.4, 8], [6, 6.6], [4, 4.4]]), plate);
  // 오른팔 기관포
  r.foreR.put(block([[0, 3, 0], [0, -2, 0], [0, -12, 0], [0, -16, 0]], [[4.6, 5], [6.8, 7.4], [6.6, 7.2], [5, 5.4]]), light).put(shard([[0, -2, 8], [0, -8, 8.6], [0, -15, 6.6]], 1.2, 0.8), am, O, O, 1.7);
  const gun = mover(r, r.handR, [0, 0, 0], (o, m) => {
    o.position.y = m.strike * 6;
    o.rotation.y = m.t * 1.2 * (1 - m.down) + m.wind * 7;
  });
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4;
    gun.put(sweep([[Math.cos(a) * 3, 2, Math.sin(a) * 3], [Math.cos(a) * 3, -18, Math.sin(a) * 3]], [[1.5, 1.5], [1.2, 1.2]], { n: 6, smooth: 1 }), dark).put(sweep([[Math.cos(a) * 3, -17, Math.sin(a) * 3], [Math.cos(a) * 3, -18.6, Math.sin(a) * 3]], [[1, 1], [1, 1]], { n: 6, smooth: 1 }), am, O, O, 1.6);
  }
  gun.put(torus(4.4, 1, 12), light, [0, -8, 0], [Math.PI / 2, 0, 0]);
  // 왼팔 집게
  r.foreL.put(block([[0, 3, 0], [0, -2, 0], [0, -12, 0], [0, -16, 0]], [[4.4, 4.8], [6.8, 7.4], [6.2, 6.8], [4, 4.4]]), light);
  for (const a of [0, 1, 2]) r.handL.put(shard([[0, 1, 3], [0, -7, 8.4], [0, -18, 3]], 2, 2), a ? light : plate, O, [0, (a * TAU) / 3, 0]);
  return done(r, 'titan');
}

/** 글리치 퀸: 떠 있는 여왕. 은빛 머리칼, 떠도는 수정 왕관, 청록 테두리의 자홍 드레스 */
export function queen(): Model {
  const dress = '#232a52', mg = '#ff5fc4', pk = '#c22f9c', cy = '#2ff2e6', hair = '#dfe4f6', skin = '#ffd8c4', gold = '#ffcf5a';
  const r = skeleton({ hip: 51, chest: 26, thigh: 24, shin: 22, arm: 15, fore: 15.4, shoulder: 7.4, legGap: 3, flare: 0.42 });
  body(r, { top: dress, pants: dress, boot: '#161b38', sole: cy, sleeve: skin, fore: dress, glove: '#161b38' }, 1.05);
  r.torso
    .put(sweep([[0, 0, 0], [0, 6, 0.2], [0, 14, 1], [0, 20, 0.4]], [[4, 3.2], [3.7, 3], [6.4, 4.8, 3.6], [6.6, 3.8, 3.8]], { n: 9 }), dress)
    .put(sweep([[0, 21, 0.4], [0, 24, 0], [0, 28, 0]], [[5, 2.8], [2, 2], [1.6, 1.7]], { n: 8 }), skin)
    .put(shard([[0, 18, 5.2], [0, 10, 4.8], [0, 0, 4]], 1.1, 0.6), cy, O, O, 1.8);
  for (const s of SIDES) {
    r.torso
      .put(shard([[s * 1, 9, 4.4], [s * 4.6, 16, 5.2], [s * 7.4, 22, 2]], 0.9, 0.7), gold, O, O, 0.6)
      // 등에서 솟은 높은 옷깃과 유리 조각 어깨
      .put(shard([[s * 3, 19, -3.6], [s * 8, 28, -5], [s * 13, 41, -9]], 4, 0.8, { side: [s * 0.4, 0, 0.9], front: [s, 0, 0.4] }), pk)
      .put(shard([[s * 4.6, 20, -2.6], [s * 9.4, 28, -3.6], [s * 14, 42, -8]], 0.7, 0.7, { side: FORWARD, front: [s, 0, 0] }), cy, O, O, 1.6)
      .put(wing(s, [[5, 22.4, 1.6], [11, 24, -1], [18, 30, -9]], 3, 1), hair);
  }
  // 얼굴과 바이저
  r.head
    .put(sweep([[0, 0.6, 2.6], [0, 2.8, 1.4], [0, 5.6, 0.6], [0, 9, 0], [0, 11.4, -0.4]], [[0.9, 0.9], [2.7, 2.6, 2], [3.8, 3.5, 3.8], [3.9, 3.5, 4], [1.4, 1.4]], { n: 10 }), skin)
    .put(sweep([[0, 5, -1.8], [0, 9, -1.2], [0, 12.4, -1]], [[4.2, 2.6, 4], [4.8, 4.4, 4.6], [2.2, 2.2, 2.8]], { n: 9 }), hair)
    .put(shard([[0, 2.2, 4.3], [1.1, 2.3, 4]], 0.35, 0.3, { side: UP }), pk);
  visor(r.head, cy, 5.8, 4.7, 4.8, 1.3);
  // 머리칼: 앞머리는 짧고, 뒤는 허리까지 물결
  const H: [number[][], number][] = [
    [[[-0.6, 12, 2.4], [-2.6, 10.6, 5], [-4, 6.6, 4.6]], 2], [[[0.8, 12.2, 2.4], [2.6, 11, 5], [4.2, 7, 4.4]], 2],
    [[[3, 10.6, 1.4], [6, 5, 3], [6.4, -4, 4], [4.8, -15, 6]], 2], [[[-3, 10.6, 1.4], [-6, 5, 3], [-6.4, -4, 4], [-4.8, -15, 6]], 2],
    [[[3.4, 11, -1], [8.4, 5, -3], [11, -7, -4], [15, -20, -9]], 2.8], [[[-3.4, 11, -1], [-8.4, 5, -3], [-11, -7, -4], [-15, -20, -9]], 2.8],
    [[[1.8, 11.6, -3], [6, 5, -8], [7.6, -10, -10], [9, -28, -15]], 3.4], [[[-1.8, 11.6, -3], [-6, 5, -8], [-7.6, -10, -10], [-9, -28, -15]], 3.4],
    [[[0, 12, -3], [0, 6, -9], [0, -12, -12], [0, -34, -17]], 4],
  ];
  H.forEach(([p, w], i) => r.head.put(shard(p, w, 1.3, { front: i < 4 ? FORWARD : BACK }), i % 3 === 1 ? '#aab4e0' : hair));
  // 떠도는 수정 왕관: 숨 쉬듯 벌어지고, 공격을 모으면 활짝 펴짐
  [-2, -1, 0, 1, 2].forEach((i) => {
    const h = 8.6 - Math.abs(i) * 1.6;
    const b = mover(r, r.head, [i * 4.6, 18, 0], (o, m) => {
      const open = 1 + m.wind * 0.5 + m.strike * 0.2;
      o.position.set(i * 4.6 * open, 19.5 - Math.abs(i) * 2.4 + Math.sin(m.t * 1.6 + i) * 0.8 + m.wind * 3, -1 - Math.abs(i));
      o.rotation.set(0, m.t * 0.8 + i, -i * 0.17 * open);
      drop(o, m, [-44 - Math.abs(i) * 7, 1.6, 14 + i * 11], [1.45, i * 1.3, i], (i + 2) * 0.18);
    });
    b.put(shard([[0, 0, 0], [0, h, 0]], 2.2, 2, { smooth: 1 }), i % 2 ? mg : cy, O, O, 1.3).put(shard([[0, 0.2, 0], [0, -h * 0.55, 0]], 2.2, 2, { smooth: 1 }), i % 2 ? cy : mg, O, O, 1.1);
  });
  for (const [f, h, s] of [[r.foreL, r.handL, 1], [r.foreR, r.handR, -1]] as const) {
    f.put(sweep([[0, 1, 0], [0, -6, 0.3], [0, -14, 0]], [[1.9, 2], [2.4, 2.5], [1.5, 1.5]], { n: 6, flat: true }), dress).put(shard([[s * 1.6, -2, -1], [s * 4, 4, -4], [s * 7, 12, -8]], 1.8, 0.6, { front: BACK }), mg, O, O, 0.4);
    for (const a of [-1, 0, 1]) h.put(shard([[a * 0.8, -2, 0.8], [a * 1.4, -5.4, 1.5], [a * 1.2, -9.4, 0.8]], 0.5, 0.5), cy, O, O, 1.2);
  }
  // 드레스: 앞은 갈라지고 뒤로 넓게 퍼짐. 어긋난 조각(글리치)이 가장자리에서 튐
  r.hips.put(sweep([[0, 3, 0], [0, -4, 0], [0, -16, -2], [0, -28, -5]], [[4.6, 3.6], [7.6, 5.4], [10, 6, 9], [11, 4, 12]], { n: 10, flat: true }), dress).put(shard([[0, 2, 4.2], [0, -14, 7], [0, -40, 5.4]], 3, 0.7), '#161b38');
  for (const [x, z, a, len, w, c] of [[4.4, 2.6, -2.3, 44, 4, pk], [-4.4, 2.6, 2.3, 44, 4, pk], [6, -0.6, -1.4, 48, 5, mg], [-6, -0.6, 1.4, 48, 5, mg], [4, -3.4, -0.6, 52, 5.4, pk], [-4, -3.4, 0.6, 52, 5.4, pk], [0, -4.6, 0, 56, 5.4, mg]] as const) r.tails.push(tail(r.hips, [x, 2, z], len, w, c, cy, a));
  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6 + 0.4;
    const b = mover(r, r.hips, [0, -30, 0], (o, m) => {
      // 매끄럽게 떠돌다 칸마다 자리를 옮김 (초당 2번 이하)
      const n = Math.floor(m.t * 1.4 + i * 0.37);
      const d = 17 + ((n * 7 + i * 5) % 5) * 1.6 + m.wind * 8;
      o.position.set(Math.cos(a) * d, -30 + ((n * 3 + i * 4) % 6) * 3 + m.wind * 8, Math.sin(a) * d - 4);
      o.rotation.set(0, 0, 0);
      drop(o, m, [Math.cos(a) * 34 + 14, 0.8, Math.sin(a) * 26], [0, a, 0], i * 0.12);
    });
    b.put(sweep([[-4 - (i % 3), 0, 0], [4 + (i % 2) * 2, 0, 0]], [[0.6, 0.6], [0.6, 0.6]], { n: 4, smooth: 1, side: UP }), i % 2 ? mg : cy, O, O, 1.6);
  }
  return done(r, 'queen');
}

/** 대태도: 넓은 날과 금빛 날 끝 (쇼군의 칼, 소환한 칼 분신) */
export function odachiParts(b: Bone): void {
  const gold = '#ffc62e';
  b
    .put(sweep([[0, 0, -11], [0, 0, 5]], [[0.9, 1.3], [1, 1.4]], { n: 6, smooth: 1, front: UP }), '#5a2f7a')
    .put(shard([[0, -5, 5], [0, 0, 6.6], [0, 6, 5]], 1.8, 1.4, { front: FORWARD }), gold, O, O, 0.5)
    .put(sweep([[0, 0.6, 6], [0, 0.8, 26], [0, 2.2, 48], [0, 8, 68]], [[0.9, 2.6], [0.9, 3.4], [0.8, 3.6], [0.1, 0.1]], { n: 4, flat: true, front: UP }), '#fff1c4', O, O, 0.35)
    .put(sweep([[0, -1.8, 6.4], [0, -2.6, 26], [0, -1.4, 48], [0, 7.6, 69]], [[1.05, 1], [1.05, 1.2], [0.95, 1.2], [0.1, 0.1]], { n: 4, flat: true, front: UP }), gold, O, O, 1.6);
}

/** 네온 쇼군: 금빛 뿔 투구와 면갑, 겹판 갑옷, 몸만 한 대태도 */
export function shogun(): Model {
  const plate = '#333c68', dark = '#141832', mg = '#ff4fa8', gold = '#ffc62e', steel = '#97a3cc', cy = '#35ecf0';
  const r = skeleton({ hip: 49, chest: 31, thigh: 23.4, shin: 22.4, arm: 16, fore: 16, shoulder: 12.4, legGap: 5, foot: 1.2 });
  body(r, { top: dark, pants: '#3a1f4c', boot: dark, sole: gold, sleeve: dark, fore: dark, glove: '#0b0e1f' }, 1.5);
  greaves(r, plate, mg, 1.15);
  r.torso
    .put(sweep([[0, 1, 0], [0, 9, 1], [0, 19, 1.6], [0, 27, 0], [0, 32, -1.4]], [[6.4, 5], [8.6, 6.6], [12, 8, 7], [13, 7, 7.4], [6, 4.6]], { n: 8, flat: true }), plate)
    .put(sweep([[0, 17, 8.4], [0, 22, 8.6], [0, 27, 6.4]], [[6, 1.2], [7, 1.4], [5, 1]], { n: 6, flat: true }), dark)
    .put(shard([[0, 27, 8], [0, 21, 10.6], [0, 13, 9]], 2.4, 1), gold, O, O, 0.7);
  // 가슴의 가로 끈
  for (const yy of [5, 9.6, 14.2]) for (const s of SIDES) r.torso.put(shard([[0, yy, 8 + yy * 0.08], [s * 6, yy + 0.6, 6.4 + yy * 0.1], [s * 10, yy + 2.2, 1.6]], 0.75, 0.7, { side: UP, front: [s * 0.5, 0, 0.8] }), mg, O, O, 1.1);
  for (const s of SIDES) {
    // 겹겹이 내려오는 어깨 판 넷, 끝은 뒤로 들림
    for (let i = 0; i < 4; i++) {
      const p = [[7 + i * 1.8, 32 - i * 5, 4.6], [17 + i * 1.7, 31.6 - i * 6, 1], [25 + i * 0.6, 34.4 - i * 7.2, -8 - i]];
      r.torso.put(wing(s, p, 5.4, 1.5), i % 2 ? '#29305a' : plate).put(wing(s, p.map(([x, y, z]) => [x! + 0.6, y! - 2.4, z! + 1.8]), 0.8, 0.9), i ? mg : gold, O, O, i ? 1.1 : 0.8);
    }
  }
  // 허리 띠와 치마 판
  r.hips.put(block([[0, 0, 0], [0, 4.6, 0]], [[8.4, 6.6], [7.6, 6]], 8), '#5a2f7a').put(shard([[0, 5, 7], [0, 1, 8.4], [0, -4, 8]], 2.6, 1.2), gold, O, O, 0.6);
  for (let i = 0; i < 7; i++) {
    const a = ((i - 3) * TAU) / 7.6;
    const at = (d: number, y: number): number[] => [Math.sin(a) * d, y, Math.cos(a) * d * 0.85];
    const o = { side: [Math.cos(a), 0, -Math.sin(a)] as const, front: [Math.sin(a), 0, Math.cos(a)] as const };
    r.hips.put(shard([at(7, 2), at(11, -9), at(12.4, -25)], 4.4, 1, o), i % 2 ? plate : '#29305a').put(shard([at(11.4, -7), at(13, -14), at(13.4, -23)], 0.8, 0.7, o), mg, O, O, 1.1);
  }
  // 투구: 뒷목을 덮는 층, 앞 챙, 초승달 뿔, 귀신 면갑
  r.head
    .put(sweep([[0, 0, 1.4], [0, 4, 1.8], [0, 8, 1]], [[2.4, 2.4], [4, 3.8], [3.8, 3.4]], { n: 8 }), '#0b0e1f')
    .put(sweep([[0, 7, 0], [0, 11, -0.4], [0, 15, -1]], [[6.4, 6, 6.6], [5.6, 5.4, 5.8], [1.2, 1.2, 1.4]], { n: 8, flat: true }), plate)
    .put(shard([[0, 10.4, 3], [0, 10, 7], [0, 7.6, 10]], 5, 0.9, { front: UP }), gold, O, O, 0.4)
    .put(shard([[0, 10, 6.4], [0, 16, 7.6], [0, 24, 5]], 1.5, 1), MAGENTA, O, O, 1.4)
    .put(sweep([[0, -1.6, 4.2], [0, 1.4, 5.4], [0, 3.6, 4.6]], [[1.8, 1.4], [3.4, 1.8], [3.6, 1.4]], { n: 7, flat: true }), steel);
  for (const s of SIDES) {
    r.head
      .put(sweep([[s * 1.6, 11, 6.6], [s * 9, 14.6, 6], [s * 14.6, 23, 3], [s * 13, 35, -1]], [[1.8, 1.4], [2.3, 1.5], [1.7, 1.1], [0.1, 0.1]], { n: 5, flat: true, front: FORWARD, side: UP }), gold, O, O, 0.7)
      .put(shard([[s * 0.8, 5, 5.8], [s * 2.6, 5.8, 5], [s * 4.2, 7.4, 3]], 0.75, 0.5, { side: UP }), cy, O, O, 2.6)
      .put(shard([[s * 1.4, 1, 6.6], [s * 1.9, 3, 7.4], [s * 2.3, 5, 7]], 0.55, 0.5), '#f4f6ff');
    for (const i of [0, 1, 2]) r.head.put(shard([[s * 3, 7 - i * 2.4, -5], [s * (7.4 + i), 5 - i * 3, -4 - i], [s * (11.6 + i * 1.6), 3 - i * 3.4, 0 - i * 3]], 2.4, 0.8, { side: UP, front: [s * 0.6, 0, -0.8] }), i % 2 ? '#29305a' : plate);
  }
  for (const l of [r.foreL, r.foreR]) l.put(sweep([[0, 1, 0], [0, -6, 0.6], [0, -14.6, 0]], [[3.2, 3.4], [4, 4.2], [2.6, 2.6]], { n: 6, flat: true }), plate).put(shard([[0, -1, 4], [0, -7, 5], [0, -14, 3]], 1, 0.7), gold, O, O, 0.6);
  r.blade = new Bone(r.handR, 0, -2, 0.6);
  odachiParts(r.blade);
  r.tails = [tail(r.torso, [4.4, 29, -7], 58, 5, '#7a2468', mg, -0.18), tail(r.torso, [-4.4, 29, -7], 58, 5, '#7a2468', mg, 0.18)];
  return done(r, 'shogun');
}

/** 베이스 드로퍼: 가슴이 통째로 스피커인 거구. 스피커 주먹과 어깨의 앰프, 헤드폰 */
export function bass(): Model {
  const shell = '#443a72', dark = '#17142c', or = '#ff9f2e', v = '#b45cff', cy = '#35ecf0', steel = '#9a9cc8';
  const r = skeleton({ hip: 43, chest: 34, thigh: 19.4, shin: 18.6, arm: 16.4, fore: 15, shoulder: 17.4, legGap: 7, foot: 1.7 });
  body(r, { top: dark, pants: '#241f45', boot: shell, sole: cy, sleeve: '#241f45', fore: dark, glove: dark }, 1.9);
  greaves(r, shell, cy, 1.5);
  /** 울림판: 박자에 맞춰 앞뒤로 떨고, 치는 순간 크게 튀어나옴 */
  const cone = (parent: Bone, at: Vec3, size: number, rot: Vec3, phase: number): void => {
    const seat = new Bone(parent, ...at);
    seat.rotation.set(rot[0], rot[1], rot[2]);
    seat.put(torus(size, size * 0.16, 20), or, O, O, 1.1).put(barrel(-size * 0.5, 0.1, size * 0.9, size * 0.96, 14), dark).put(torus(size * 1.2, size * 0.1, 20), steel, [0, 0, -size * 0.12]);
    const b = mover(r, seat, [0, 0, 0], (o, m) => {
      const beat = Math.max(0, Math.sin(m.t * 6 + phase)) ** 3 * (1 - m.down);
      o.position.z = size * (0.08 * beat - 0.22 * m.wind + 0.6 * m.strike);
    });
    b.put(barrel(-size * 0.2, size * 0.12, size * 0.34, size * 0.8, 14), '#2c2750').put(sweep([[0, 0, size * 0.05], [0, 0, size * 0.34]], [[size * 0.36, size * 0.36], [size * 0.12, size * 0.12]], { n: 10, smooth: 1, front: UP }), v, O, O, 1.6);
  };
  r.torso
    .put(sweep([[0, 0, 0], [0, 12, 2.4], [0, 25, 1.6], [0, 35, -2]], [[9, 7], [15.6, 10.6, 9], [18, 10, 10.6], [8.6, 6, 7]], { n: 9, flat: true }), shell)
    .put(shard([[0, 1, 9], [0, -4, 10], [0, -10, 8]], 6, 1.4), dark);
  cone(r.torso, [0, 16.5, 13], 9.4, [-0.08, 0, 0], 0);
  for (const s of SIDES) {
    // 어깨 앰프: 뒤로 젖힌 쐐기꼴
    const amp = new Bone(r.torso, s * 21, 40, -3);
    amp.rotation.set(-0.16, s * 0.22, -s * 0.12);
    amp
      .put(sweep([[0, 0, -15], [0, 0.6, -6], [0, 0, 6], [0, 0, 8]], [[4, 5], [8.6, 10], [9.4, 11], [8.4, 10]], { n: 6, flat: true, smooth: 1, front: UP }), shell)
      .put(shard([[0, 11, 6], [0, 14, -4], [0, 13, -19]], 3.6, 1.6, { front: UP }), v, O, O, 0.8);
    cone(amp, [0, -1.6, 8.6], 5.2, [0, 0, 0], 1 + s);
    amp.put(barrel(8, 9.2, 2, 2, 10), cy, [0, 6.8, 0], O, 1.8);
    r.torso.put(shard([[s * 11, 27, 9], [s * 14.6, 18, 9.6], [s * 10, 5, 9]], 1.1, 0.9), cy, O, O, 1.6).put(wing(s, [[9, 33, 5], [19, 31, 5], [27, 24, -2]], 5.4, 2), '#6d54b8');
  }
  // 머리: 가로줄 바이저와 큼직한 헤드폰
  r.head
    .put(sweep([[0, -2, 3], [0, 3, 4], [0, 9, 3.4], [0, 13, 2]], [[4, 4], [5.6, 5.2], [5.6, 5], [2, 2]], { n: 8, flat: true }), dark)
    .put(sweep([[-7.6, 6, 2.6], [-6, 14.6, 1.8], [0, 18, 1.4], [6, 14.6, 1.8], [7.6, 6, 2.6]], [[1.4, 1.8], [1.4, 2.2], [1.4, 2.4], [1.4, 2.2], [1.4, 1.8]], { n: 5, flat: true, side: UP, front: FORWARD }), steel)
    .put(shard([[0, 0.6, 8.4], [0, -2, 9], [0, -4.4, 7]], 3, 1), steel);
  for (const i of [0, 1, 2]) for (const s of SIDES) r.head.put(shard([[0, 3.6 + i * 2.1, 9.4 - i * 0.2], [s * 3.2, 3.8 + i * 2.1, 8.6 - i * 0.2], [s * (5.4 - i * 0.3), 4.4 + i * 2.1, 5.4]], 0.7, 0.6, { side: UP, front: [s * 0.4, 0, 0.9] }), v, O, O, 2);
  for (const s of SIDES) r.head.put(sweep([[s * 6, 5, 2.6], [s * 9.4, 5, 2.6]], [[4, 4], [3.2, 3.2]], { n: 9, flat: true, smooth: 1, side: UP }), MAGENTA, O, O, 0.7).put(shard([[s * 8.6, 7, 0], [s * 10.4, 12, -3], [s * 11, 19, -8]], 1.4, 0.8, { side: FORWARD, front: [s, 0, 0] }), shell);
  for (const [u, l, h, s] of [[r.armL, r.foreL, r.handL, 1], [r.armR, r.foreR, r.handR, -1]] as const) {
    u.put(sweep([[0, 2, 0], [0, -8, 0], [0, -16, 0]], [[5, 5.4], [5.4, 5.8], [4, 4.2]], { n: 7, flat: true }), '#241f45');
    l.put(block([[0, 2, 0], [0, -3, 0], [0, -11, 0], [0, -15, 0]], [[4.4, 4.8], [6.6, 7], [7.4, 7.8], [6, 6.4]]), shell).put(shard([[s * 6.4, -1, 0], [s * 8, -7, 0], [s * 6.4, -15, 0]], 1, 0.8, { side: FORWARD, front: [s, 0, 0] }), cy, O, O, 1.5);
    // 스피커 주먹: 손끝 쪽을 향한 울림판
    h.put(block([[0, 1, 0], [0, -3, 0], [0, -10, 0]], [[6, 6.4], [8.6, 9], [8.4, 8.8]], 9), shell);
    cone(h, [0, -10.4, 0], 6.8, [Math.PI / 2, 0, 0], 2 + s);
  }
  return done(r, 'bass');
}

/** 아이기스: 떠 있는 방패의 핵. 하나뿐인 눈과 네 장의 방패 */
export function aegis(): Model {
  const hull = '#3b4a7a', dark = '#121830', light = '#a9b8e0', cy = '#2ff2e6';
  const r = skeleton({ hip: 47, chest: 30, thigh: 21, shin: 20, arm: 12, fore: 12, shoulder: 12, legGap: 5 });
  const b = r.torso;
  b.put(sweep([[0, -34, 0], [0, -20, 0.6], [0, 0, 2], [0, 17, 1], [0, 33, -1], [0, 44, -4]], [[0.3, 0.3], [6.4, 5.4], [14, 9.6], [15, 9.6], [8.6, 6.4], [1.4, 1.4]], { n: 8, flat: true }), dark);
  // 앞면: 눈을 감싸고 아래로 모이는 장갑 여섯 장
  for (const s of SIDES) {
    b.put(shard([[s * 3.4, 40, 1.6], [s * 10.6, 26, 8.6], [s * 13, 12, 10.4], [s * 11, 4, 10]], 5, 1.6, { side: [0.9, -s * 0.2, -s * 0.3], front: [s * 0.4, 0, 0.9] }), hull)
      .put(shard([[s * 11.6, 1, 10], [s * 9.4, -12, 9.4], [s * 2.6, -31, 2.6]], 4.8, 1.6, { front: [s * 0.4, 0, 0.9] }), hull)
      .put(shard([[s * 2, 45, 0.6], [s * 6.6, 30, 8.4], [s * 7.6, 19, 11]], 0.9, 0.9), cy, O, O, 1.8)
      .put(shard([[s * 6.4, -5, 11.6], [s * 4.4, -16, 9.4], [s * 1, -29, 3.6]], 0.9, 0.9), cy, O, O, 1.8)
      .put(shard([[s * 14, 14, 2], [s * 21, 22, -6], [s * 24, 36, -17]], 4, 1.6, { side: FORWARD, front: [s, 0.4, 0] }), light)
      .put(shard([[s * 13, -2, 1], [s * 19, -8, -6], [s * 21, -20, -15]], 3, 1.4, { side: FORWARD, front: [s, -0.4, 0] }), light);
  }
  // 눈: 고리 둘, 홍채, 세로 동공. 공격을 모으면 커짐
  b.put(torus(8.6, 1.7, 24), light, [0, 8, 11.2]).put(torus(6.6, 0.6, 22), cy, [0, 8, 12.4], O, 1.8).put(barrel(8, 11.6, 6.4, 6, 16), '#05060d', [0, 8, 0]);
  const iris = mover(r, b, [0, 8, 11.6], (o, m) => {
    // 쓰러지면 눈이 반쯤 감기고 흐릿하게 떨림
    o.scale.setScalar(1 + m.wind * 0.3 - m.strike * 0.1);
    o.scale.y *= 1 - m.down * (0.72 + Math.sin(m.t * 2.6) * 0.1);
    o.position.set(Math.sin(m.t * 0.7) * 0.8, 8 + Math.sin(m.t * 0.9) * 0.4, 11.6);
  });
  iris.put(sweep([[0, 0, 0], [0, 0, 1.6], [0, 0, 2.8]], [[4.2, 4.2], [3.4, 3.4], [0.8, 0.8]], { n: 14, front: UP }), MAGENTA, O, O, 1.7).put(shard([[0, -3.2, 2.2], [0, 0, 3.6], [0, 3.2, 2.2]], 0.8, 0.6), '#fff0fa', O, O, 2);
  // 네 장의 방패: 천천히 둘레를 돌며, 공격을 모으면 몸에 붙었다가 치는 순간 활짝 튕겨 나감
  for (let i = 0; i < 4; i++) {
    const plate = mover(r, b, [0, 6, 0], (o, m) => {
      const lens = m.form === 1;
      const whirl = m.form === 2;
      const a = (i * TAU) / 4 + TAU / 8 + Math.sin(m.t * 0.5) * 0.16 + m.wind * (whirl ? -0.5 : 0.75) + (whirl ? m.strike * TAU * 0.75 : 0);
      const d = 34 + Math.sin(m.t * 1.3 + i) * 1.4 - m.wind * (lens ? 14 : 8) + m.strike * (lens ? 6 : whirl ? 13 : 20);
      o.position.set(Math.cos(a) * d, 6 + Math.sin(a) * d, 5 + (lens ? m.wind * 20 - m.strike * 12 : m.strike * 6));
      // 앞으로 모일 때는 안쪽이 앞을 보게 기울어 포구처럼 됨
      o.rotation.set(0, 0, a - Math.PI / 2);
      if (lens) o.rotateX(-0.6 * m.wind + 0.25 * m.strike);
      const lie = (i * TAU) / 4 + 0.6;
      drop(o, m, [Math.cos(lie) * 46, 3.5, Math.sin(lie) * 40], [-1.45 + (i % 2) * 0.25, 0, lie * 1.7], i * 0.3);
    });
    plate
      .put(sweep([[-20, -8, -5], [-9, 1.6, 0.4], [0, 4.6, 1.6], [9, 1.6, 0.4], [20, -8, -5]], [[0.1, 0.2], [4.8, 1.8], [7, 2.4], [4.8, 1.8], [0.1, 0.2]], { n: 6, flat: true, side: UP }), hull)
      .put(shard([[0, 9, 2.4], [0, 14, 0], [0, 21, -6]], 3.4, 1.4), light)
      .put(sweep([[-16, -4.6, -2.4], [-8, 2.6, 2.4], [0, 5.4, 4.2], [8, 2.6, 2.4], [16, -4.6, -2.4]], [[0.2, 0.4], [0.8, 0.7], [1, 0.8], [0.8, 0.7], [0.2, 0.4]], { n: 5, flat: true, side: UP }), cy, O, O, 1.8);
  }
  // 아래 끝의 부양 고리
  const ring = mover(r, b, [0, -27, 0], (o, m) => {
    o.position.set(0, -27 + Math.sin(m.t * 1.8) * 1.6 - m.strike * 6, 0);
    o.rotation.set(Math.PI / 2, 0, m.t * 0.8);
    o.scale.setScalar(1 + m.strike * 0.7);
    drop(o, m, [22, 1.4, 26], [Math.PI / 2, 0, 0], 0.2);
  });
  ring.put(torus(8.6, 0.6, 22), cy, O, O, 1.8);
  return done(r, 'aegis');
}

/** 머리마다 무는 정도: form 1이면 왼쪽·가운데·오른쪽이 차례로 (phase 0 가운데, 1·3 양옆) */
const bite = (m: MoverInput, phase: number): number => (m.form === 1 ? Math.max(0, Math.min(1, m.strike * 2.2 - (phase === 1 ? 0 : phase === 0 ? 0.6 : 1.2))) : m.strike);

/** 케르베로스: 균열에서 불빛이 새는 돌 늑대 흉상 셋과 둘레를 도는 돌조각 고리 */
export function cerberus(): Model {
  const stone = '#565d7c', dark = '#23273c', light = '#8f96b6', or = '#ff9430', hot = '#ffc75a', cy = '#4ff0f0';
  const r = skeleton({ hip: 45, chest: 31, thigh: 20, shin: 19, arm: 12, fore: 12, shoulder: 12, legGap: 5 });
  /** 늑대 머리: 앞으로 긴 주둥이, 젖힌 귀, 뒤로 뻗은 갈기. 턱은 공격할 때 벌어짐 */
  const wolf = (b: Bone, k: number, eyes: readonly [string, string], phase: number): void => {
    const at = (p: number[][]): number[][] => p.map((q) => q.map((n) => n * k));
    b.put(sweep(at([[0, -13, -7], [0, -4, -4], [0, 3, -1]]), at([[7.6, 7], [6.4, 6.6], [5, 5.4]]), { n: 8, flat: true }), stone)
      .put(sweep(at([[0, 4, -7], [0, 6.4, -1], [0, 5.6, 5], [0, 3.4, 12], [0, 2.2, 18.6]]), at([[3, 3.4], [6, 4.6, 4], [4.8, 3.4, 2.6], [2.9, 2.1, 1.5], [1.7, 1.4, 0.9]]), { n: 7, flat: true, front: UP }), stone)
      .put(shard(at([[0, 4, 18.6], [0, 7.2, 9], [0, 10, 1], [0, 10.4, -7]]), 2 * k, 1.1 * k, { front: UP }), light)
      .put(sweep(at([[0, 3.2, 17.4], [0, 3, 20]]), at([[1.5, 1.2], [0.7, 0.6]]), { n: 5, flat: true, smooth: 1, front: UP }), dark)
      .put(sweep(at([[0, 1.6, 2], [0, 0.8, 9], [0, 1, 15]]), at([[3, 1], [2.1, 0.8], [0.8, 0.4]]), { n: 5, flat: true, front: UP }), or, O, O, 1.4);
    SIDES.forEach((s, i) => {
      b.put(shard(at([[s * 3.8, 8.6, -2], [s * 5.4, 13, -3.4], [s * 6.2, 17.4, -6]]), 3.8 * k, 1.6 * k, { side: [0.4, 0, 0.9] }), stone)
        .put(shard(at([[s * 4, 9.6, -0.6], [s * 5.4, 12.8, -1.8], [s * 6, 15.6, -4]]), 1.9 * k, 0.8 * k, { side: [0.4, 0, 0.9] }), dark)
        // 찌푸린 눈썹 아래의 눈
        .put(shard(at([[s * 1.6, 7.2, 8.4], [s * 3.6, 8.2, 5.6], [s * 5.8, 9.8, 1]]), 0.95 * k, 0.8 * k, { side: UP, front: [s * 0.8, 0, 0.6] }), eyes[i]!, O, O, 2.8)
        .put(shard(at([[s * 1.2, 8.8, 9.6], [s * 3.8, 10, 6], [s * 6.6, 12, -1]]), 1.2 * k, 1.1 * k, { side: UP, front: [s * 0.8, 0.3, 0.6] }), light)
        // 송곳니
        .put(shard(at([[s * 1.4, 2.4, 16], [s * 1.6, 0.4, 16.4], [s * 1.4, -2.4, 15.6]]), 0.6 * k, 0.6 * k), '#f0ead8')
        // 볼과 목의 갈기
        .put(shard(at([[s * 4.4, 4.6, 2], [s * 7.6, 1.4, -2.6], [s * 10.4, -1, -9]]), 3.4 * k, 1.3 * k, { side: UP, front: [s, 0, 0] }), light)
        .put(shard(at([[s * 5, -1, 0], [s * 8.4, -6, -4], [s * 9.6, -12, -10]]), 3.6 * k, 1.4 * k, { side: UP, front: [s, 0, 0] }), stone)
        .put(shard(at([[s * 2.6, 8.4, -5], [s * 4, 8.6, -10], [s * 5, 6, -17]]), 3 * k, 1.3 * k, { front: UP }), stone)
        .put(shard(at([[s * 2, -2, 3.4], [s * 3.6, -7, 1.4], [s * 2.4, -13, 1.6]]), 0.6 * k, 0.7 * k), or, O, O, 1.9);
    });
    const jaw = mover(r, b, [0, 1.4 * k, 1 * k], (o, m) => {
      o.rotation.x = 0.16 + Math.sin(m.t * 1.6 + phase) * 0.03 + m.wind * 0.18 + bite(m, phase) * 0.5 + m.down * 0.3;
    });
    jaw.put(sweep(at([[0, -0.4, 0], [0, -1.6, 6], [0, -1.2, 14]]), at([[3.6, 1.1, 1.9], [2.6, 0.7, 1.4], [1, 0.5, 0.8]]), { n: 6, flat: true, front: UP }), stone);
    for (const s of SIDES) jaw.put(shard(at([[s * 1.2, -0.8, 12.8], [s * 1.3, 1, 13], [s * 1.1, 3, 12.4]]), 0.5 * k, 0.5 * k), '#f0ead8');
  };
  // 흉상: 넓은 가슴에서 아래로 뾰족하게 모임
  const t = r.torso;
  t.put(sweep([[0, -36, -1], [0, -22, 0], [0, -4, 1.4], [0, 12, 0.6], [0, 24, -2]], [[0.4, 0.4], [7, 6], [15.6, 10], [19, 10.6], [11, 8]], { n: 8, flat: true }), dark);
  for (const s of SIDES) {
    t.put(shard([[s * 4, 24, 7], [s * 10.6, 12, 11.4], [s * 12, -4, 10], [s * 3, -31, 3]], 6.4, 2, { front: [s * 0.3, 0, 0.9] }), stone)
      .put(shard([[s * 13, 20, 1], [s * 24, 15, -2], [s * 28, -2, -7]], 7, 2.4, { side: FORWARD, front: [s, 0.5, 0] }), stone)
      .put(shard([[s * 14, 6, 0], [s * 21, -3, -2], [s * 20, -20, -5]], 5.4, 1.9, { side: FORWARD, front: [s, 0, 0] }), light)
      // 갈라진 틈의 불빛
      .put(shard([[s * 1, 14, 12.4], [s * 6.4, 5, 13.2], [s * 3.4, -5, 12], [s * 6, -15, 8.6]], 0.85, 0.9), or, O, O, 2)
      .put(shard([[s * 6.4, 5, 13.2], [s * 12, 9, 11.8], [s * 17, 7, 6.6]], 0.6, 0.9, { side: UP }), or, O, O, 2);
  }
  t.put(shard([[0, 17, 12], [0, 2, 13.4], [0, -26, 6]], 1, 0.9), hot, O, O, 1.8);
  // 가운데 머리는 목 관절에, 좌우 머리는 따로 움직임: 공격을 모으면 움츠렸다가 치는 순간 앞으로 뭄
  wolf(new Bone(r.head, 0, 7, 5), 1.36, [hot, cy], 0);
  for (const s of SIDES) {
    const side = mover(r, t, [s * 22, 21, 1], (o, m) => {
      const b = bite(m, 2 + s);
      const back = m.wind * Math.max(0, 1 - b);
      const howl = m.form === 2 ? 1 : 0;
      o.position.set(s * (22 + back * 2), 21 + Math.sin(m.t * 1.1 + s) * 0.9 + back * 4 * (1 - howl) + b * (howl ? 3 : -3), 1 - back * 7 * (1 - howl) + b * (howl ? -2 : 11));
      o.rotation.set(-0.28 - back * (howl ? -0.25 : 0.2) + b * (howl ? -0.5 : 0.3) + Math.sin(m.t * 0.9 + s * 2) * 0.04, s * (0.62 - b * (howl ? -0.12 : 0.36)) + Math.sin(m.t * 0.6 + s) * 0.08, 0);
      // 왼쪽, 오른쪽 차례로 고개를 떨굼
      const limp = Math.max(0, Math.min(1, m.down * 1.6 - (s > 0 ? 0 : 0.6)));
      o.position.y -= limp * 13;
      o.position.z += limp * 11;
      o.rotation.x += limp * 0.34;
      o.rotation.z = -s * limp * 0.55;
    });
    wolf(side, 1.12, s > 0 ? [cy, cy] : [hot, hot], 2 + s);
  }
  // 아래 끝의 불씨
  const ember = mover(r, t, [0, -36, 0], (o, m) => o.scale.setScalar(1 + Math.sin(m.t * 2.2) * 0.08 + m.wind * 0.5 - m.down * 0.6));
  ember.put(sweep([[0, 7, 0], [0, 0, 0], [0, -8, 0]], [[2, 2], [4, 4], [0.2, 0.2]], { n: 6, flat: true, smooth: 2 }), hot, O, O, 2);
  // 돌조각 고리
  for (let i = 0; i < 8; i++) {
    const chip = mover(r, t, [0, 6, 0], (o, m) => {
      const a = (i * TAU) / 8 + m.t * 0.4;
      const d = 46 + Math.sin(m.t * 1.2 + i * 1.9) * 2 - m.wind * 9 + m.strike * 20;
      o.position.set(Math.cos(a) * d, -4 + Math.sin(a * 2 + m.t * 0.3) * 5 + m.wind * 8, Math.sin(a) * d);
      o.rotation.set(0.2, -a, 0.25);
      const lie = (i * TAU) / 8 + 0.3;
      drop(o, m, [Math.cos(lie) * (44 + (i % 3) * 6), 2.2, Math.sin(lie) * (36 + (i % 2) * 8)], [0.1, i, (i % 3) * 0.3], (i % 4) * 0.25);
    });
    chip.put(sweep([[0, 0.4, -9 - (i % 3)], [0, 0, 0], [0, -0.4, 9 + (i % 2) * 2]], [[0.3, 0.3], [2.8, 3.6], [0.3, 0.3]], { n: 5, flat: true, smooth: 2, front: UP }), i % 2 ? stone : dark).put(shard([[2.4, 0, -6], [3.1, 1.2, 0], [2.4, 0, 6]], 0.6, 0.5, { side: UP, front: [1, 0, 0] }), or, O, O, 2);
  }
  return done(r, 'cerberus');
}

/** 감시 노드: 아이기스의 작은 눈. 세 날개가 도는 떠 있는 포탑 */
export function node(): Model {
  const hull = '#3b4a7a', dark = '#121830', light = '#a9b8e0', cy = '#2ff2e6';
  const r = skeleton({ hip: 26, chest: 10, thigh: 11, shin: 10, arm: 6, fore: 6, shoulder: 5, legGap: 2.4 });
  r.torso
    .put(sweep([[0, -13, 0], [0, -4, 0], [0, 4, 0], [0, 14, -1]], [[0.2, 0.2], [5.6, 5], [6, 5.4], [0.8, 0.8]], { n: 7, flat: true }), hull)
    .put(torus(4, 0.9, 16), light, [0, 1, 5])
    .put(barrel(4, 6.2, 3.2, 2.2, 12), dark, [0, 1, 0]);
  mover(r, r.torso, [0, 1, 6], (o, m) => o.scale.setScalar(1 + m.wind * 0.5)).put(sweep([[0, 0, 0], [0, 0, 1.4]], [[2, 2], [0.8, 0.8]], { n: 10, smooth: 1, front: UP }), MAGENTA, O, O, 2.2);
  const fins = mover(r, r.torso, [0, 1, -1], (o, m) => {
    o.rotation.z = m.t * 0.9 + m.wind * 2;
    o.scale.setScalar(1 + m.wind * 0.15 + m.strike * 0.25);
  });
  for (let i = 0; i < 3; i++) fins.put(shard([[0, 6, 0], [0, 12, 1], [3, 19, -4]], 3, 1.2), light, O, [0, 0, (i * TAU) / 3]).put(shard([[0, 7.4, 1.4], [0, 12, 2.2], [2.6, 17, -2.4]], 0.7, 0.6), cy, O, [0, 0, (i * TAU) / 3], 1.7);
  return done(r, 'node');
}
