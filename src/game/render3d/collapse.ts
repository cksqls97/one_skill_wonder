// 보스가 그로기에 빠져 쓰러지는 동작 (V3): 보스마다 다르게 무너지고, 끝나기 직전에 몸을 일으킴.
// 자세 값의 뜻은 motion.ts, 언제 그로기인지는 stage.ts가 전투 상태(gate.groggyUntil)에서 넘겨 줌
import type { ModelId } from './models';
import type { PartialPose } from './motion';

export interface Collapse {
  /** 무너지기 직전 한 번 휘청이는 자세 (적힌 값만) */
  stagger: PartialPose;
  /** 쓰러진 자세. 다리는 각도 그대로 쓰고, 몸은 가장 낮은 곳이 땅에 닿는 높이로 저절로 내려앉음 */
  down: PartialPose;
  /** 무너지는 데 걸리는 시간(초) */
  fall: number;
  /** 몸통·골반이 땅에 닿는 두께 (갑옷이 두꺼우면 크게) */
  bulk?: number;
  /** 팔다리가 없는 몸: 골반 높이를 직접 정함 */
  hip?: number;
  /** 발끝을 편 각 */
  toe?: number;
}

/** 휘청이는 시간, 몸을 일으키는 시간, 도중에 끊겼을 때 일어서는 시간, 땅에 부딪혀 튀는 정도·잦아드는 빠르기 */
export const COLLAPSE = { stagger: 0.24, rise: 0.6, abort: 0.35, bounce: 0.07, settle: 9 };

export const COLLAPSES: Partial<Record<ModelId, Collapse>> = {
  // 스웜: 조종이 끊겨 두 무릎을 꿇고, 조종판 쪽 팔로 겨우 버팀 (드론이 우수수 떨어짐)
  swarm: {
    fall: 0.5,
    stagger: { tx: -0.25, tz: 0.2, nx: -0.4, rx: -0.6, rz: -0.9, lx: -0.8, lz: 0.9, le: -0.6 },
    down: { hx: 0.12, hy: 0.25, tx: 0.4, tz: -0.14, nx: 0.3, ny: -0.25, rx: -0.3, rz: -0.2, re: -0.15, lx: -0.85, ly: -0.1, lz: 0.3, le: -0.12, gx: -0.5, gz: 0.2, gk: 2.0, jx: -0.4, jz: -0.18, jk: 1.95, pz: -2 },
    toe: 1.1,
  },
  // 크러셔: 망치를 놓칠 듯 두 손과 두 무릎으로 땅을 짚음
  crusher: {
    fall: 0.55,
    bulk: 9,
    stagger: { hx: -0.12, tx: -0.2, nx: -0.3, rx: 0.4, rz: -0.9, lx: -0.5, lz: 1.1, le: -0.5 },
    down: { hx: 1.0, tx: 0.32, nx: 0.5, ny: 0.15, rx: -1.4, rz: -0.28, re: -0.12, lx: -1.25, lz: 0.3, le: -0.35, gx: -1.0, gz: 0.24, gk: 1.55, jx: -0.8, jz: -0.24, jk: 1.4, pz: -8 },
    toe: 1.0,
  },
  // 그림자 쌍검: 앞으로 고꾸라져 엎어짐. 한 손은 앞으로 뻗은 채
  shadow: {
    fall: 0.42,
    stagger: { hx: -0.1, tx: -0.35, ty: 0.4, nx: -0.4, rx: 0.8, rz: -0.8, lx: 0.4, lz: 0.9, le: -0.3 },
    down: { hx: 1.5, hz: 0.1, tx: 0.02, tz: 0.12, nx: -0.12, ny: 0.75, rx: -2.75, rz: -0.35, re: -0.35, lx: 0.1, lz: 0.62, le: -0.7, gx: 0.06, gz: 0.12, gk: 0.1, jx: -0.55, jz: -0.5, jk: 1.15, bx: 1.4, by: 0.3, pz: -26 },
    bulk: 4.5,
    toe: 1.2,
  },
  // 스나이퍼: 뒤로 주저앉아 한 손으로 땅을 짚고, 총을 지팡이처럼 세워 기댐
  sniper: {
    fall: 0.46,
    stagger: { hx: -0.15, tx: -0.3, tz: -0.2, nx: 0.3, rx: -0.4, rz: -0.8, lx: -0.3, lz: 1.0, le: -0.3, bx: 0.6 },
    down: { hx: -0.42, hz: 0.06, tx: 0.42, tz: 0.12, nx: 0.62, ny: -0.2, rx: -1.0, ry: -0.1, rz: -0.32, re: -0.7, lx: 0.62, lz: 0.42, le: -0.08, gx: -1.1, gz: 0.26, gk: 0.62, jx: -1.5, jz: -0.16, jk: 1.7, bx: 0.1, by: 0, pz: -6 },
    toe: 0.1,
  },
  // 사제: 떠 있을 힘을 잃고 내려앉아 바닥에 이마를 묻음. 후광은 등 뒤로 떨어져 나뒹굶
  priest: {
    fall: 0.62,
    stagger: { hx: -0.12, tx: -0.3, nx: -0.5, rx: -0.9, rz: -1.2, re: -0.5, lx: -0.9, lz: 1.2, le: -0.5, py: 6 },
    down: { hx: 0.5, tx: 0.86, nx: 0.3, rx: -2.15, rz: -0.22, re: -0.3, lx: -2.0, lz: 0.3, le: -0.55, gx: -1.05, gz: 0.18, gk: 2.25, jx: -1.0, jz: -0.18, jk: 2.2, pz: -4 },
    toe: 1.2,
  },
  // 타이탄: 전원이 나가 무릎이 접히며 털썩 주저앉고, 고개와 두 팔이 축 늘어짐
  titan: {
    fall: 0.5,
    bulk: 9,
    stagger: { hx: -0.06, tx: -0.1, tz: 0.12, nx: -0.2, rx: -0.3, rz: -0.4, lx: -0.3, lz: 0.4 },
    down: { hx: -0.16, tx: 0.46, tz: 0.08, nx: 0.6, ny: 0.1, rx: -0.42, rz: -0.32, re: -0.12, lx: -0.5, lz: 0.32, le: -0.08, gx: -1.55, gz: 0.4, gk: 2.0, jx: -1.4, jz: -0.4, jk: 1.8, pz: -8 },
    toe: 0,
  },
  // 퀸: 옆으로 쓰러져 한 팔로 몸을 받치고 고개를 떨굼. 왕관 조각이 바닥에 흩어짐
  queen: {
    fall: 0.55,
    stagger: { hx: -0.1, tx: -0.25, tz: 0.25, nx: -0.3, rx: -1.4, rz: -0.5, re: -1.4, lx: -0.3, lz: 1.1, le: -0.4, py: 4 },
    down: { hx: -0.05, hz: 1.12, tx: 0.2, tz: -0.62, nx: 0.45, ny: -0.35, rx: -0.35, rz: -0.75, re: -0.12, lx: -0.75, lz: -0.05, le: -0.8, gx: -0.7, gz: -0.12, gk: 1.15, jx: -0.35, jz: -0.02, jk: 0.85, px: 14 },
    toe: 0.9,
  },
  // 쇼군: 무릎 하나를 꿇고 땅에 박은 대태도에 두 손을 얹어 버팀
  shogun: {
    fall: 0.4,
    stagger: { hx: -0.08, tx: -0.2, tz: -0.2, nx: 0.2, rx: -0.9, rz: -0.4, re: -0.5, lx: -0.6, lz: 0.8, le: -0.5, bx: 1.8 },
    down: { hx: 0.12, tx: 0.42, nx: 0.62, rx: -1.0, ry: 0.4, rz: 0, re: -0.62, lx: -1.0, ly: -0.42, lz: 0, le: -0.66, gx: -1.5, gz: 0.2, gk: 1.55, jx: 0.05, jz: -0.16, jk: 1.62, bx: 2.65, by: 0, pz: -4 },
    toe: 0.5,
  },
  // 볼트 위버: 실이 끊어진 인형처럼 두 다리를 뻗고 털썩 주저앉아 고개와 팔이 늘어짐
  weaver: {
    fall: 0.58,
    stagger: { tx: -0.2, tz: -0.3, nx: -0.3, rx: -2.2, rz: -0.5, re: -0.9, lx: -2.0, lz: 0.5, le: -0.9, py: 7 },
    down: { hx: -0.3, tx: 0.42, tz: 0.3, nx: 0.55, ny: 0.35, rx: -0.15, rz: -0.75, re: -0.25, lx: -0.1, lz: 0.62, le: -0.3, gx: -1.2, gz: 0.42, gk: 0.12, jx: -1.4, jz: -0.3, jk: 0.75, pz: -12 },
    toe: 0.2,
  },
  // 베이스 드로퍼: 큰대자로 뒤로 벌렁 나자빠짐
  bass: {
    fall: 0.52,
    bulk: 12,
    stagger: { hx: -0.2, tx: -0.2, nx: -0.3, rx: -1.5, rz: -1.0, re: -0.3, lx: -1.5, lz: 1.0, le: -0.3 },
    down: { hx: -1.42, tx: -0.05, nx: 0.35, ny: -0.25, rx: 0.12, rz: -1.35, re: -0.35, lx: 0.12, lz: 1.45, le: -0.25, gx: -0.25, gz: 0.42, gk: 0.45, jx: -0.7, jz: -0.36, jk: 1.25, pz: 20 },
    toe: 0,
  },
  // 아이기스: 부양이 꺼져 기운 채 땅에 처박히고, 방패 네 장이 사방에 떨어짐
  aegis: { fall: 0.6, hip: 17, stagger: { hx: -0.2, hz: 0.12, py: 5 }, down: { hx: -0.5, hz: -0.5, ty: -0.25 } },
  // 케르베로스: 가슴이 땅에 내려앉고 세 머리가 하나씩 고개를 떨굼
  cerberus: { fall: 0.6, hip: 9, stagger: { hx: -0.24, nx: -0.7, py: 5 }, down: { hx: 0.1, hz: 0.1, nx: 0.02, ny: 0.18 } },
};

/** 쓰러진 정도: 휘청임 s, 무너짐 k (지난 시간, 남은 시간) */
export function collapseWeights(c: Collapse, since: number, left: number): { s: number; k: number } {
  const x = (since - COLLAPSE.stagger * 0.7) / c.fall;
  // 떨어지는 동안 빨라지다가 땅에 부딪혀 한 번 튐
  const after = Math.max(0, since - COLLAPSE.stagger * 0.7 - c.fall);
  const fall = x <= 0 ? 0 : x < 1 ? x * x : 1 - COLLAPSE.bounce * Math.sin(Math.min(Math.PI, after * 14)) * Math.exp(-after * COLLAPSE.settle);
  const up = Math.max(0, Math.min(1, left / COLLAPSE.rise));
  return { s: Math.sin(Math.min(1, since / (COLLAPSE.stagger + c.fall * 0.5)) * Math.PI), k: fall * up * up * (3 - 2 * up) };
}
