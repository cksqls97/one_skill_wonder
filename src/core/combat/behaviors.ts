import type { BehaviorType } from '../data/types';

/**
 * 형태 변화 컴포넌트의 DPS 기대값 계산.
 * 각 형태 변화는 서로 독립이며, 스킬 코드 안에 분기로 넣지 않습니다.
 * (실제 전투에서의 동작은 game/sim/behaviors.ts에 같은 이름으로 따로 있습니다.)
 *
 * 다수기 규칙: 타격은 캐릭터 기준 사거리 안의 적에게 유도되어 동시에 꽂힙니다.
 * 그래서 타격 1회가 맞히는 적 수는 min(상황의 적 수, 최대 대상 수)로 정해집니다.
 */

/** 시전 1회 피해 계산에 쓰는 누적값 */
export interface CastAccumulator {
  /** 타격 1회의 피해 (공격력 × 계수) */
  readonly hitDamage: number;
  /** 시전 1회 동안 적 하나가 받는 직접 피해 (타격 피해 × 타수) */
  readonly castDamage: number;
  /** 상황의 적 수 */
  readonly targets: number;
  /** 기본 동작이 타격 1회에 맞히는 적 수 = min(상황의 적 수, 최대 대상 수) */
  readonly areaTargets: number;
  /** 스킬의 사거리 배율 */
  readonly areaScale: number;
  /** 타격 1회가 맞히는 적 수 (단일 대상이면 '같은 적에게 들어가는 타수'로 해석) */
  targetsPerHit: number;
  /** 시전 1회 전체 피해에 곱하는 배율 */
  castMultiplier: number;
  /** 직접 타격에 붙는 추가 피해 (집속처럼 같은 적에게 더 꽂히는 것). 방어구 4피스가 함께 반복함 */
  directExtra: number;
  /** 타격과 별개로 시전 1회마다 추가되는 피해 (방출 등. 반복되지 않음) */
  extraPerCast: number;
}

/** 이번 시전의 직접 피해 합계 (모든 대상, 집속 추가분 포함) */
export function directTotal(acc: CastAccumulator): number {
  return acc.castDamage * acc.targetsPerHit + acc.directExtra;
}

export interface BehaviorComponent {
  name: string;
  /** 필수 파라미터와 설명 (검증과 디버그 표시용) */
  params: Record<string, string>;
  apply(acc: CastAccumulator, params: Record<string, number>): void;
}

/**
 * 다수기 형태 변화 공통: 타격 1회가 사거리 안 적 targets마리에게 피해 배율 damageRatio로 꽂힘.
 * 적이 targets마리보다 적으면 남는 타격은 이미 맞은 적에게 overflow 비율로 다시 꽂힘 (보스전에서도 쓸모가 남게)
 */
const multiTargets = (acc: CastAccumulator, p: Record<string, number>) => {
  const n = Math.round(p.targets ?? 1);
  const hit = Math.min(acc.targets, n);
  acc.targetsPerHit = (hit + Math.max(0, n - hit) * (p.overflow ?? 0)) * (p.damageRatio ?? 1);
};
const MULTI_PARAMS = {
  targets: '타격 1회가 사거리 안에서 맞히는 최대 적 수',
  damageRatio: '대상 하나에게 들어가는 타격의 피해 배율',
  overflow: '적이 모자랄 때 남는 타격이 이미 맞은 적에게 다시 꽂히는 피해 비율 (0이면 다시 꽂히지 않음)',
};

export const BEHAVIORS: Record<BehaviorType, BehaviorComponent> = {
  spin_chase: {
    name: '윤무',
    params: {
      damageRatio: '대상 하나에게 들어가는 회전 타격의 피해 배율',
      chaseSpeed: '회전하며 대상에게 따라붙는 속도 (px/초). DPS 기대값에는 쓰지 않음',
    },
    apply(acc, p) {
      // 회전하며 한 대상에게 따라붙어 벰: 맞는 적은 하나, 대신 그 적에게 배율만큼 강하게
      acc.targetsPerHit = Math.min(acc.targets, 1) * (p.damageRatio ?? 1);
    },
  },
  split: {
    name: '유도 분열',
    params: {
      count: '검기 갈래 수 (사거리 안의 서로 다른 적에게 하나씩 유도)',
      damageRatio: '갈래 하나의 피해 배율',
    },
    apply(acc, p) {
      acc.targetsPerHit = Math.min(acc.targets, Math.round(p.count ?? 1)) * (p.damageRatio ?? 1);
    },
  },
  gale: { name: '칼바람 유도', params: MULTI_PARAMS, apply: multiTargets },
  scatter: { name: '산개 연격', params: MULTI_PARAMS, apply: multiTargets },
  swarm: { name: '비검 산개', params: MULTI_PARAMS, apply: multiTargets },
  sweep: { name: '검풍', params: MULTI_PARAMS, apply: multiTargets },
  combo: {
    name: '연격',
    params: {
      extraHits: '기본 베기 뒤 같은 적에게 이어 베는 횟수',
      damageRatio: '이어 베기 1회의 피해 (시전 1회 직접 피해 대비)',
    },
    apply(acc, p) {
      // 기본 베기도 대상 하나만 (보스 세팅은 완전한 단일기)
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * Math.round(p.extraHits ?? 0);
    },
  },
  rush: {
    name: '관통 난무',
    params: {
      slashes: '돌진이 대상을 뚫고 지나가며 추가로 베는 횟수',
      damageRatio: '추가 베기 1회의 피해 (시전 1회 직접 피해 대비)',
    },
    apply(acc, p) {
      // 돌진 자체도 대상 하나만 벰 (보스 세팅은 완전한 단일기)
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * Math.round(p.slashes ?? 0);
    },
  },
  chain: {
    name: '연쇄 분신',
    params: {
      chains: '차례로 다른 적을 추적해 베는 분신 수',
      damageRatio: '분신 하나의 피해 (시전 1회 직접 피해 대비)',
      overflow: '추적할 다른 적이 없어 이미 벤 적을 다시 벨 때의 피해 비율',
    },
    apply(acc, p) {
      // 본체가 가장 많이 벤 적을 뺀 다른 적 수만큼은 제 피해, 나머지 분신은 overflow 비율
      const chains = Math.round(p.chains ?? 0);
      const fresh = Math.min(chains, Math.max(0, acc.targets - 1));
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (fresh + (chains - fresh) * (p.overflow ?? 0));
    },
  },
  multi_slash: {
    name: '다중 일섬',
    params: {
      targets: '일섬 직후 동시에 베는 사거리 안의 최대 적 수',
      damageRatio: '동시 베기 1회의 피해 (시전 1회 직접 피해 대비)',
      mainRatio: '본 일섬의 피해 배율 (일섬이 여러 적에게 갈라지는 만큼 약해짐, 없으면 1)',
    },
    apply(acc, p) {
      acc.targetsPerHit *= p.mainRatio ?? 1;
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * Math.min(acc.targets, Math.round(p.targets ?? 1));
    },
  },
  cross_slash: {
    name: '이중 일섬',
    params: {
      damageRatio: '두 번째 베기의 피해 (시전 1회 직접 피해 대비, 가장 많이 맞은 적 하나)',
    },
    apply(acc, p) {
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0);
    },
  },
  implode: {
    name: '집중 천공',
    params: {
      damageRatio: '대상 안 폭발 피해 (시전 1회 직접 피해 대비, 가장 많이 맞은 적 하나)',
    },
    apply(acc, p) {
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0);
    },
  },
  focus_strike: {
    name: '집속',
    params: {
      extraHits: '처음 맞은 적에게 추가로 연속 적중하는 횟수',
      damageRatio: '추가 적중 1회의 피해 (시전 1회 직접 피해 대비)',
    },
    apply(acc, p) {
      // 처음 맞은 적 하나에게만 추가 적중 (직접 피해로 취급)
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (p.extraHits ?? 0);
    },
  },
  nova: {
    name: '폭풍 방출',
    params: {
      damageRatio: '방출 피해 (시전 1회 직접 피해 대비)',
      burstTargets: '다수 대상 상황에서 방출에 맞는 적 수 (범위 1.0 기준)',
    },
    apply(acc, p) {
      const inBurst = Math.min(acc.targets, (p.burstTargets ?? 1) * acc.areaScale);
      acc.extraPerCast += acc.castDamage * (p.damageRatio ?? 0) * inBurst;
    },
  },
  flurry: {
    name: '정지 난무',
    params: {
      slashes: '잔상 베기 횟수',
      damageRatio: '잔상 베기 1회 피해 (그 적이 이번 시전에 받은 직접 피해 대비)',
    },
    apply(acc, p) {
      // 시간이 멈춘 동안 맞은 적마다 받은 직접 피해를 반복 → 곱해짐
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0) * (p.slashes ?? 0);
    },
  },
  finisher: {
    name: '피니시 폭쇄',
    params: {
      damageRatio: '맞은 적마다 터지는 폭쇄 피해 (그 적이 이번 시전에 받은 직접 피해 대비)',
    },
    apply(acc, p) {
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0);
    },
  },
  encircle: {
    name: '검진 포위',
    params: {
      damageRatio: '포위 비검 타격의 기본 피해 배율 (한 대상에게만 들어감)',
      extraBlades: '추가 포위 비검 수 (보조무기가 늘림)',
      bladeRatio: '추가 비검 1자루당 늘어나는 피해 배율',
    },
    apply(acc, p) {
      // 비검이 대상 주변을 둘러싸고 돌며 차례로 찔러 들어감: 맞는 적은 하나, 비검이 늘수록 강해짐
      const ratio = (p.damageRatio ?? 1) + (p.extraBlades ?? 0) * (p.bladeRatio ?? 0);
      acc.targetsPerHit = Math.min(acc.targets, 1) * ratio;
    },
  },
  return_strike: {
    name: '회귀 잔상',
    params: {
      damageRatio: '되돌아오는 잔상의 피해 (그 갈래가 준 직접 피해 대비)',
    },
    apply(acc, p) {
      // 갈래마다 잔상이 돌아와, 그 갈래가 맞힌 적을 준 직접 피해(집속 포함)의 비율만큼 다시 벰 → 곱해짐
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0);
    },
  },
  afterimage: {
    name: '잔상 분신',
    params: {
      spins: '분신이 같은 회전을 반복하는 횟수',
      damageRatio: '반복 1회의 피해 (이번 시전의 직접 피해 대비)',
    },
    apply(acc, p) {
      // 분신이 이번 시전의 직접 타격(윤무면 한 대상, 칼바람이면 여러 대상)을 그대로 반복 → 곱해짐
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0) * (p.spins ?? 0);
    },
  },
  parallel: {
    name: '병진 분신',
    params: {
      clones: '함께 돌진하는 분신 수',
      damageRatio: '분신 하나의 피해 (그 적이 이번 시전에 받은 직접 피해 대비)',
    },
    apply(acc, p) {
      // 분신이 본체와 나란히 돌진해 본체가 준 직접 피해(난무, 연쇄 분신 포함)를 비율만큼 반복 → 곱해짐
      // (한 대상에 고정된 돌진이면 분신 대신 같은 피해의 치명 일격으로 보임, 피해는 같음)
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0) * (p.clones ?? 0);
    },
  },
  blade_rain: {
    name: '검우 낙하',
    params: {
      damageRatio: '낙하 폭발 피해 (그 적이 이번 시전에 받은 직접 피해 대비)',
    },
    apply(acc, p) {
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0);
    },
  },
  mark: {
    name: '검흔',
    params: {
      damageRatio: '표식 폭발 피해 (그 시전으로 적에게 입힌 피해 대비)',
    },
    apply(acc, p) {
      // 적중한 적에게 표식 → 이번 시전으로 그 적이 받은 피해의 일정 비율만큼 폭발
      acc.castMultiplier *= 1 + (p.damageRatio ?? 0);
    },
  },
  echo: {
    name: '잔상',
    params: {
      repeats: '잔상이 시전을 반복하는 횟수',
      damageRatio: '잔상 피해 비율',
    },
    apply(acc, p) {
      acc.castMultiplier *= 1 + (p.repeats ?? 0) * (p.damageRatio ?? 0);
    },
  },
};

/** 형태 변화 적용 순서 (고정) */
// 맞히는 적 수(spin_chase, split, gale 등)와 추가 피해(focus_strike, rush, chain 등)를 먼저 정하고,
// 반복형(return_strike, afterimage 등)이 그 직접 피해를 반복하며, mark와 echo는 시전 전체에 곱해집니다.
export const BEHAVIOR_ORDER: BehaviorType[] = [
  'spin_chase',
  'split',
  'gale',
  'scatter',
  'swarm',
  'sweep',
  'encircle',
  'rush',
  'combo',
  'focus_strike',
  'cross_slash',
  'implode',
  'multi_slash',
  'chain',
  'nova',
  'return_strike',
  'afterimage',
  'flurry',
  'finisher',
  'parallel',
  'blade_rain',
  'mark',
  'echo',
];
