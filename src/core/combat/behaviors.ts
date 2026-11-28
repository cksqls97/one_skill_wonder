import type { BehaviorType } from '../data/types';

/**
 * 형태 변화 컴포넌트의 DPS 기대값 계산.
 * 각 형태 변화는 서로 독립이며, 스킬 코드 안에 분기로 넣지 않습니다.
 * (실제 전투 화면에서의 동작은 M2에서 game/behaviors에 따로 만듭니다.)
 */

/** 시전 1회 피해 계산에 쓰는 누적값 */
export interface CastAccumulator {
  /** 타격 1회의 피해 (공격력 × 계수) */
  readonly hitDamage: number;
  /** 시전 1회 동안 적 하나가 받는 직접 피해 (타격 피해 × 타수) */
  readonly castDamage: number;
  /** 상황의 적 수 */
  readonly targets: number;
  /** 범위 기준으로 타격 1회가 맞히는 적 수 */
  readonly areaTargets: number;
  /** 스킬의 범위 배율 */
  readonly areaScale: number;
  /** 타격 1회가 맞히는 적 수 (단일 대상이면 '같은 적에게 들어가는 타수'로 해석) */
  targetsPerHit: number;
  /** 시전 1회 전체 피해에 곱하는 배율 */
  castMultiplier: number;
  /** 타격과 별개로 시전 1회마다 추가되는 피해 */
  extraPerCast: number;
}

export interface BehaviorComponent {
  name: string;
  /** 필수 파라미터와 설명 (검증과 디버그 표시용) */
  params: Record<string, string>;
  apply(acc: CastAccumulator, params: Record<string, number>): void;
}

export const BEHAVIORS: Record<BehaviorType, BehaviorComponent> = {
  split: {
    name: '분열',
    params: {
      count: '갈래 수',
      focus: '단일 대상일 때 추가 갈래가 같은 적에게 맞는 비율 (0~1)',
    },
    apply(acc, p) {
      const count = p.count ?? 1;
      if (acc.targets <= 1) {
        acc.targetsPerHit += (count - 1) * (p.focus ?? 0);
      } else {
        acc.targetsPerHit = Math.min(acc.targets, acc.targetsPerHit * count);
      }
    },
  },
  ground_zone: {
    name: '장판',
    params: {
      duration: '지속 시간(초)',
      tickInterval: '피해 간격(초)',
      tickDamageRatio: '틱당 피해 (시전 1회 직접 피해 대비)',
      zoneTargets: '다수 대상 상황에서 장판 안에 있는 적 수 (범위 1.0 기준)',
      radius: '실제 전투에서의 장판 반지름 (px, 범위 배율 적용). DPS 기대값에는 쓰지 않고 zoneTargets를 보정할 때 기준이 됨',
    },
    apply(acc, p) {
      const ticks = Math.floor((p.duration ?? 0) / (p.tickInterval ?? 1));
      const inZone = Math.min(acc.targets, (p.zoneTargets ?? 1) * acc.areaScale);
      acc.extraPerCast += acc.castDamage * (p.tickDamageRatio ?? 0) * ticks * inZone;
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
  return_strike: {
    name: '회귀 잔상',
    params: {
      damageRatio: '되돌아오는 잔상의 피해 (직접 타격 대비)',
      extraTargets: '다수 대상 상황에서 돌아오는 길에 추가로 쓸고 가는 적 수',
    },
    apply(acc, p) {
      // 되돌아오는 잔상은 검기 하나: 분열 갈래와 무관하게 스킬 본래 범위 + 돌아오며 쓸고 가는 적 수
      // 직접 타격만 다시 일으킴 (장판, 방출은 반복하지 않음)
      const returnTargets = Math.min(acc.targets, acc.areaTargets + (p.extraTargets ?? 0));
      acc.extraPerCast += acc.castDamage * (p.damageRatio ?? 0) * returnTargets;
    },
  },
  afterimage: {
    name: '잔상 분신',
    params: {
      spins: '분신이 제자리에서 추가로 회전하는 횟수',
      damageRatio: '회전 1회 피해 (시전 1회 직접 피해 대비)',
      cloneTargets: '다수 대상 상황에서 분신 범위 안에 머무는 적 수 (범위 1.0 기준)',
    },
    apply(acc, p) {
      // 설치형: 그 자리에 머무는 적만 맞음. 직접 타격만 반복
      const inClone = Math.min(acc.targets, (p.cloneTargets ?? 1) * acc.areaScale);
      acc.extraPerCast += acc.castDamage * (p.damageRatio ?? 0) * (p.spins ?? 0) * inClone;
    },
  },
  mark: {
    name: '검흔',
    params: {
      damageRatio: '표식 폭발 피해 (그 시전으로 적에게 입힌 피해 대비)',
    },
    apply(acc, p) {
      // 적중한 적에게 표식 → 이번 시전으로 그 적이 받은 피해(직접 + 장판 + 방출)의 일정 비율만큼 폭발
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
// 맞히는 적 수(split)와 추가 피해(ground_zone, nova, return_strike, afterimage)를 먼저 정하고, mark와 echo는 시전 전체에 곱해집니다.
export const BEHAVIOR_ORDER: BehaviorType[] = [
  'split',
  'ground_zone',
  'nova',
  'return_strike',
  'afterimage',
  'mark',
  'echo',
];
