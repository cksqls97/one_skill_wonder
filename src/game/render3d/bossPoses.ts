// 보스마다의 서 있는 자세·걸음새·움직일 때 상체 (V3, 공격 동작은 attackMoves.ts). 값의 뜻은 motion.ts의 자세 값 설명과 같음
// 걸음새(BOSS_GAIT)가 없는 보스는 떠 있는 몸 (사제·퀸·아이기스·케르베로스·감시 노드)
import type { Gait, PartialPose } from './motion';

type BossId = 'swarm' | 'crusher' | 'shadow' | 'sniper' | 'priest' | 'titan' | 'queen' | 'shogun' | 'bass' | 'aegis' | 'cerberus' | 'node';

export const BOSS_IDLE: Record<BossId, PartialPose> = {
  // 한 손은 허리께, 조종판이 달린 왼팔을 들어 올린 지휘 자세
  swarm: { hx: 0.02, hy: -0.2, tx: 0.08, ty: 0.05, nx: -0.05, ny: 0.15, rx: 0.12, rz: -0.32, re: -0.5, lx: -0.55, ly: -0.2, lz: 0.28, le: -1.45, gx: -0.22, gz: 0.14, gk: 0.3, jx: 0.12, jz: -0.14, jk: 0.2 },
  // 망치를 땅 가까이 늘어뜨린 구부정한 자세
  crusher: { hx: 0.16, hy: 0.2, tx: 0.34, ty: 0.04, nx: -0.4, ny: -0.2, rx: -0.2, rz: -0.34, re: -0.3, lx: -0.35, lz: 0.42, le: -0.85, gx: -0.4, gz: 0.24, gk: 0.62, jx: -0.12, jz: -0.26, jk: 0.5 },
  // 낮게 벌려 앉아 칼을 뒤로 숨김
  shadow: { hx: 0.14, hy: -0.4, tx: 0.34, ty: -0.05, nx: -0.35, ny: 0.4, rx: 0.55, rz: -0.42, re: -0.5, lx: -0.5, lz: 0.3, le: -1.25, gx: -0.78, gz: 0.2, gk: 0.95, jx: 0.3, jz: -0.24, jk: 0.62, bx: 0.7 },
  // 총을 비스듬히 안은 경계 자세
  sniper: { hx: 0.02, hy: -0.42, tx: 0.12, ty: 0.06, nx: -0.1, ny: 0.35, rx: -0.7, ry: 0.35, rz: -0.32, re: -0.95, lx: -1.05, ly: -0.5, lz: 0.1, le: -0.65, gx: -0.42, gz: 0.15, gk: 0.5, jx: 0.3, jz: -0.17, jk: 0.34, bx: 1.95, by: 0.3 },
  // 두 손을 옆으로 펼친 축복
  priest: { tx: 0.06, nx: 0.04, rx: -0.45, rz: -0.72, re: -0.75, lx: -0.45, lz: 0.72, le: -0.75 },
  titan: { hx: 0.04, tx: 0.08, nx: -0.05, rx: -0.12, rz: -0.24, re: -0.7, lx: -0.12, lz: 0.26, le: -0.7, gx: -0.34, gz: 0.14, gk: 0.62, jx: -0.2, jz: -0.14, jk: 0.56 },
  // 한 손은 턱 밑, 한 손은 늘어뜨린 여유
  queen: { hx: -0.02, hy: 0.2, tx: -0.04, ty: -0.12, tz: 0.05, nx: 0.1, ny: -0.08, rx: 0.1, rz: -0.5, re: -0.45, lx: -0.75, ly: -0.35, lz: 0.4, le: -1.75, gx: 0.05, gk: 0.2, jx: 0.2, jk: 0.4 },
  // 대태도를 몸 뒤로 낮게 늘어뜨린 옆 자세
  shogun: { hx: 0.08, hy: -0.35, tx: 0.16, ty: -0.05, nx: -0.16, ny: 0.35, rx: 0.35, rz: -0.55, re: -0.4, lx: -0.45, lz: 0.4, le: -1.1, gx: -0.55, gz: 0.24, gk: 0.72, jx: 0.12, jz: -0.28, jk: 0.5, bx: 2.5, by: 0.15 },
  bass: { hx: 0.08, tx: 0.18, nx: -0.2, rx: -0.25, rz: -0.45, re: -0.85, lx: -0.25, lz: 0.45, le: -0.85, gx: -0.36, gz: 0.24, gk: 0.62, jx: -0.24, jz: -0.24, jk: 0.56 },
  aegis: {},
  // 위에서 봐도 눈이 보이게 고개를 듦
  cerberus: { tx: -0.04, nx: -0.34 },
  node: {},
};

const heavy = (stride: number, height: number, wide: number): Gait => ({ stride: (v) => stride + v * 0.3, duty: () => 0.66, lift: () => 4.4, height, bob: 1.1, ref: 20, wide });
const light = (stride: number, height: number, wide: number): Gait => ({ stride: (v) => stride + v * 0.35, duty: () => 0.6, lift: () => 3.4, height, bob: 0.7, ref: 24, wide });
export const BOSS_GAIT: Partial<Record<BossId, Gait>> = {
  swarm: light(46, 0.95, 3),
  crusher: heavy(40, 0.86, 8.6),
  shadow: light(52, 0.86, 3),
  sniper: light(50, 0.93, 3),
  titan: heavy(46, 0.9, 9.4),
  shogun: light(46, 0.9, 6),
  bass: heavy(38, 0.88, 8.4),
};

/** 선 자세에서 팔만 걸음에 맞춰 흔듦 */
const swing = (id: BossId, w: number, k: number, more: PartialPose = {}): PartialPose => {
  const p = BOSS_IDLE[id];
  return { ...p, hy: -w * 0.1, ty: w * 0.14, ny: -w * 0.04, rx: (p.rx ?? 0) - w * k, lx: (p.lx ?? 0) + w * k, ...more };
};
export const BOSS_MOVE: Record<BossId, (w: number, run: number) => PartialPose> = {
  swarm: (w) => swing('swarm', w, 0.12, { tx: 0.16, rx: 0.1 - w * 0.24 }),
  crusher: (w) => swing('crusher', w, 0.16, { ty: w * 0.2, tz: -w * 0.05 }),
  shadow: (w) => swing('shadow', w, 0.1, { hx: 0.2, tx: 0.42, nx: -0.5, rx: 0.85, lx: 0.55 + w * 0.08, le: -0.6 }),
  sniper: (w) => ({ ...BOSS_IDLE.sniper, hy: -0.24 - w * 0.07, tx: 0.16, ty: w * 0.07 }),
  priest: () => ({ ...BOSS_IDLE.priest, hx: 0.2, tx: 0.1, nx: -0.2, rx: -0.1, lx: -0.1 }),
  titan: (w) => swing('titan', w, 0.1, { ty: w * 0.1, tz: -w * 0.05 }),
  queen: () => ({ ...BOSS_IDLE.queen, hx: 0.2, tx: 0.04, nx: -0.12, rx: 0.4, gx: 0.3, jx: 0.4 }),
  shogun: (w) => swing('shogun', w, 0.05, { lx: -0.1 + w * 0.3 }),
  bass: (w) => swing('bass', w, 0.18, { ty: w * 0.16, tz: -w * 0.07 }),
  aegis: () => ({ hx: 0.16 }),
  cerberus: () => ({ hx: 0.14, nx: -0.4 }),
  node: () => ({ hx: 0.25 }),
};
