import type { BehaviorType } from '../data/types';

/**
 * 형태 변화 컴포넌트의 DPS 기대값 계산.
 * 각 형태 변화는 서로 독립이며, 스킬 코드 안에 분기로 넣지 않습니다.
 * (실제 전투에서의 동작은 game/sim/behaviors.ts에 같은 이름으로 따로 있습니다.)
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
  /** 직접 타격에 붙는 추가 피해 (집속처럼 같은 적에게 더 꽂히는 것). 회귀 잔상, 잔상 분신이 함께 반복함 */
  directExtra: number;
  /** 타격과 별개로 시전 1회마다 추가되는 피해 (장판, 방출 등. 반복되지 않음) */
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

export const BEHAVIORS: Record<BehaviorType, BehaviorComponent> = {
  condense: {
    name: '응축',
    params: {
      damageRatio: '응축된 타격의 피해 배율 (한 대상에게만 들어감)',
      reach: '실제 전투에서 응축 타격이 닿는 거리 (스킬 범위 대비 배율). DPS 기대값에는 쓰지 않음',
    },
    apply(acc, p) {
      // 범위 공격을 한 점으로 모음: 맞는 적은 하나, 대신 그 적에게 배율만큼 강하게
      acc.targetsPerHit = Math.min(acc.targets, 1) * (p.damageRatio ?? 1);
    },
  },
  split: {
    name: '분열',
    params: {
      count: '갈래 수',
      focus: '단일 대상일 때 추가 갈래가 같은 적에게 맞는 비율 (0~1)',
      spreadDeg: '실제 전투에서 갈래 사이 각도(도). 넓을수록 보스에게는 덜 맞고 군집에는 더 퍼짐. DPS 기대값에는 쓰지 않고 focus를 보정할 때 기준이 됨',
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
  pierce: {
    name: '관통',
    params: {
      extraTargets: '다수 대상 상황에서 타격 1회가 추가로 꿰뚫는 적 수',
      length: '실제 전투에서 찌르기가 뻗는 길이 (px, 범위 배율 적용). DPS 기대값에는 쓰지 않고 extraTargets를 보정할 때 기준이 됨',
      angleDeg: '실제 전투에서 뻗는 부채꼴 각도 (도). DPS 기대값에는 쓰지 않음',
      damageBonus: '꿰뚫는 찌르기의 피해 증가 (타격 피해 대비, 단일 대상에도 적용)',
    },
    apply(acc, p) {
      acc.targetsPerHit = Math.min(acc.targets, acc.targetsPerHit + (acc.targets > 1 ? (p.extraTargets ?? 0) : 0));
      acc.targetsPerHit *= 1 + (p.damageBonus ?? 0);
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
  rift: {
    name: '공간 균열',
    params: {
      damageRatio: '균열 폭발 피해 (시전 1회 직접 피해 대비, 범위 안 적마다)',
      riftTargets: '다수 대상 상황에서 균열 범위 안에 있는 적 수 (범위 1.0 기준)',
      radius: '실제 전투에서 균열 부채꼴 반지름 (px). DPS 기대값에는 쓰지 않음',
      angleDeg: '실제 전투에서 균열 부채꼴 각도 (도). DPS 기대값에는 쓰지 않음',
    },
    apply(acc, p) {
      acc.extraPerCast += acc.castDamage * (p.damageRatio ?? 0) * Math.min(acc.targets, (p.riftTargets ?? 1) * acc.areaScale);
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
      damageRatio: '원뿔 충격파 피해 (그 적이 이번 시전에 받은 직접 피해 대비)',
    },
    apply(acc, p) {
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0);
    },
  },
  pursuit: {
    name: '추적 돌진',
    params: {
      passes: '돌진 뒤 가장 많이 맞은 적 하나를 왕복하며 꿰뚫는 횟수',
      damageRatio: '왕복 1회의 피해 (시전 1회 직접 피해 대비)',
    },
    apply(acc, p) {
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (p.passes ?? 0);
    },
  },
  trail: {
    name: '잔광 궤적',
    params: {
      duration: '궤적 지속 시간(초)',
      tickInterval: '피해 간격(초)',
      tickDamageRatio: '틱당 피해 (시전 1회 직접 피해 대비)',
      trailTargets: '다수 대상 상황에서 궤적 위에 있는 적 수 (범위 1.0 기준)',
      width: '실제 전투에서의 궤적 폭 (px, 범위 배율 적용). DPS 기대값에는 쓰지 않고 trailTargets를 보정할 때 기준이 됨',
    },
    apply(acc, p) {
      const ticks = Math.floor((p.duration ?? 0) / (p.tickInterval ?? 1));
      const onTrail = Math.min(acc.targets, (p.trailTargets ?? 1) * acc.areaScale);
      acc.extraPerCast += acc.castDamage * (p.tickDamageRatio ?? 0) * ticks * onTrail;
    },
  },
  volley: {
    name: '집중 사출',
    params: {
      damageRatio: '한 대상에게 모인 비검 타격의 피해 배율 (한 대상에게만 들어감)',
      reach: '실제 전투에서 비검이 날아가 꽂히는 거리 (궤도 반지름 대비 배율). DPS 기대값에는 쓰지 않음',
    },
    apply(acc, p) {
      // 비검이 궤도를 돌지 않고 한 대상에게 연속으로 꽂힘
      acc.targetsPerHit = Math.min(acc.targets, 1) * (p.damageRatio ?? 1);
    },
  },
  widen: {
    name: '궤도 확장',
    params: {
      extraTargets: '다수 대상 상황에서 넓어진 궤도가 추가로 맞히는 적 수',
      speedBonus: '빨라진 궤도의 피해 증가 (타격 피해 대비, 단일 대상에도 적용)',
      radiusScale: '실제 전투에서의 궤도 반지름 배율. DPS 기대값에는 쓰지 않고 extraTargets를 보정할 때 기준이 됨',
    },
    apply(acc, p) {
      acc.targetsPerHit = Math.min(acc.targets, acc.targetsPerHit + (acc.targets > 1 ? (p.extraTargets ?? 0) : 0));
      acc.targetsPerHit *= 1 + (p.speedBonus ?? 0);
    },
  },
  return_strike: {
    name: '회귀 잔상',
    params: {
      damageRatio: '되돌아오는 잔상의 피해 (그 갈래가 준 직접 피해 대비)',
    },
    apply(acc, p) {
      // 갈래마다 잔상이 돌아와, 그 갈래가 준 직접 피해(집속 포함)의 비율만큼 다시 벰 → 시전의 직접 피해에 곱해짐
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
      // 분신이 이번 시전의 직접 타격(응축이면 응축된 일격, 넓은 회전이면 넓은 회전)을 그대로 반복 → 곱해짐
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
      // 분신이 본체와 나란히 돌진해 본체가 준 직접 피해(추적 왕복 포함)를 비율만큼 반복 → 곱해짐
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
// 맞히는 적 수(condense, split)와 추가 피해(focus_strike,(ground_zone, nova, return_strike, afterimage)를 먼저 정하고, mark와 echo는 시전 전체에 곱해집니다.
export const BEHAVIOR_ORDER: BehaviorType[] = [
  'condense',
  'split',
  'pierce',
  'volley',
  'widen',
  'focus_strike',
  'cross_slash',
  'implode',
  'pursuit',
  'ground_zone',
  'trail',
  'nova',
  'rift',
  'return_strike',
  'afterimage',
  'flurry',
  'finisher',
  'parallel',
  'blade_rain',
  'mark',
  'echo',
];
