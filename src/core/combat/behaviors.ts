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
  /** targetsPerHit 중 주 대상(조준한 첫 대상) 한 명에게 들어가는 몫 (결투 표식처럼 주 대상만 보는 효과에 씀) */
  primaryPerHit: number;
  /** directExtra 중 주 대상에게 들어가는 몫 */
  primaryExtra: number;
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

/** 이번 시전의 직접 피해 중 주 대상 한 명이 받는 비율 (4피스 등은 직접 피해에 비례하므로 같은 비율로 봄) */
export function primaryShare(acc: CastAccumulator): number {
  const total = directTotal(acc);
  return total > 0 ? (acc.castDamage * acc.primaryPerHit + acc.primaryExtra) / total : 0;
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
  // 주 대상은 한 번 + 남는 타격을 맞은 적끼리 나눠 받은 몫
  acc.primaryPerHit = Math.min(acc.targets, 1) * (1 + (Math.max(0, n - hit) * (p.overflow ?? 0)) / Math.max(hit, 1)) * (p.damageRatio ?? 1);
};
/**
 * 집중형(a 방향) 공통 주변 타격: 본 타격마다 사거리 안의 다른 적(기본 최대 대상 수 - 1마리까지)이
 * 본 타격 피해(형태 변화 배율 적용 전)의 splashRatio만큼 받음. 주 대상에게 몰리는 추가 피해(집속, 난무 등)는 주변에 가지 않음.
 * 4피스는 맞은 적마다 받은 직접 피해를 반복하므로 주변 타격도 함께 반복됨
 */
const addSplash = (acc: CastAccumulator, p: Record<string, number>) => {
  acc.targetsPerHit += Math.max(0, acc.areaTargets - 1) * (p.splashRatio ?? 0);
};
const SPLASH_PARAM = { splashRatio: '주변 타격: 사거리 안 다른 적이 받는 본 타격 피해 비율 (기본 최대 대상 수 - 1마리까지)' };

const MULTI_PARAMS = {
  targets: '타격 1회가 사거리 안에서 맞히는 최대 적 수',
  damageRatio: '대상 하나에게 들어가는 타격의 피해 배율',
  overflow: '적이 모자랄 때 남는 타격이 이미 맞은 적에게 다시 꽂히는 피해 비율 (0이면 다시 꽂히지 않음)',
};

/**
 * 융합 (2026-12-08): 업로드한 스킬(펌웨어)이 주력 시전에 섞여 혼종이 됨 (예전 정수 6%를 대신함).
 * 이론: 주력 시전 직접 피해 × damageRatio (sim은 상대 스킬마다 넣는 때·대상·그림이 다르지만 평균은 같게 모아 넣음)
 */
function fusion(name: string): BehaviorComponent {
  return {
    name,
    params: { damageRatio: '주력 시전 직접 피해 대비 혼종 피해 (혼종 몫)', targets: '혼종이 맞히는 적 수' },
    apply(acc, p) {
      acc.extraPerCast += directTotal(acc) * (p.damageRatio ?? 0);
    },
  };
}

/** 융합 혼종 형태 변화 (이중 융합 fusion_chain의 partner 파라미터가 이 목록의 번호) */
export const FUSION_HYBRID_TYPES: BehaviorType[] = ['fusion_wave', 'fusion_whirl', 'fusion_iaido', 'fusion_dash', 'fusion_barrage', 'fusion_orbit', 'fusion_basic'];

export const BEHAVIORS: Record<BehaviorType, BehaviorComponent> = {
  spin_chase: {
    name: '윤무',
    params: {
      damageRatio: '대상 하나에게 들어가는 회전 타격의 피해 배율',
      chaseSpeed: '회전하며 대상에게 따라붙는 속도 (px/초). DPS 기대값에는 쓰지 않음',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // 회전마다 한 대상을 배율만큼 강하게 벰 + 주변 적은 주변 타격
      acc.targetsPerHit = Math.min(acc.targets, 1) * (p.damageRatio ?? 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
    },
  },
  split: {
    name: '유도 분열',
    params: {
      count: '검기 갈래 수 (사거리 안의 서로 다른 적에게 하나씩 유도)',
      damageRatio: '갈래 하나의 피해 배율',
      overflow: '적이 갈래 수보다 적을 때 남는 갈래가 이미 노린 적에게 다시 날아가는 피해 비율',
    },
    apply(acc, p) {
      // 다수기 공통과 같은 계산 (갈래 수 = 대상 수)
      multiTargets(acc, { targets: p.count ?? 1, damageRatio: p.damageRatio ?? 1, overflow: p.overflow ?? 0 });
    },
  },
  gale: { name: '칼바람 유도', params: MULTI_PARAMS, apply: multiTargets },
  maelstrom: {
    name: '흡인 회오리',
    params: {
      perEnemy: '회오리 안에 모인 다른 적 하나마다 타격 피해 증가 (합)',
      cap: '피해 증가로 세는 최대 적 수',
      pullRadius: '타격마다 이 거리 안의 잡몹을 끌어옴 (px, 보스·정예 제외)',
      distance: '끌어와 모으는 거리 (px)',
      duration: '끌려오는 시간 (초)',
      hold: '끌려온 뒤 가까이 머무는 시간 (초)',
      packRadius: '모인 적으로 세는 거리 (px, 범위 배율 적용)',
    },
    apply(acc, p) {
      // 상황의 다른 적이 모두 회오리 안에 모였다고 봄 (sim은 끌어와 모은 뒤 실제로 센 수)
      const m = 1 + (p.perEnemy ?? 0) * Math.min(Math.round(p.cap ?? 0), Math.max(0, acc.targets - 1));
      acc.targetsPerHit *= m;
      acc.primaryPerHit *= m;
    },
  },
  scatter: { name: '산개 연격', params: MULTI_PARAMS, apply: multiTargets },
  swarm: { name: '비검 산개', params: MULTI_PARAMS, apply: multiTargets },
  sweep: { name: '검풍', params: MULTI_PARAMS, apply: multiTargets },
  frenzy: {
    name: '연타 가속',
    params: {
      perStack: '가속 하나마다 시전 속도 증가 (합, 시전 시간 ÷ (1 + perStack × 가속))',
      stacks: '가속 최대 수 (본체 시전이 적을 맞힐 때마다 +1)',
      window: '이 시간(초) 안에 다시 맞히지 못하면 가속이 모두 사라짐',
    },
    apply(acc, p) {
      // 적이 여럿이면 가속이 가득 찬 채로 이어 벤다고 봄 (sim은 맞힐 때마다 쌓이고 끊기면 사라짐).
      // 쿨타임 없는 스킬은 시전 시간 ÷ k와 시전 피해 × k의 DPS가 같아 시전 배율로 넣음 (쿨타임 있는 스킬에는 쓰지 않음)
      if (acc.targets >= 2) acc.castMultiplier *= 1 + (p.perStack ?? 0) * Math.round(p.stacks ?? 0);
    },
  },
  combo: {
    name: '연격',
    params: {
      extraHits: '기본 베기 뒤 같은 적에게 이어 베는 횟수',
      damageRatio: '이어 베기 1회의 피해 (시전 1회 직접 피해 대비)',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // 기본 베기는 한 적에게 집중 (이어 베기도 그 적만) + 주변 적은 주변 타격
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
      const extra = acc.castDamage * (p.damageRatio ?? 0) * Math.round(p.extraHits ?? 0);
      acc.directExtra += extra;
      acc.primaryExtra += extra;
    },
  },
  rush: {
    name: '관통 난무',
    params: {
      slashes: '돌진이 대상을 뚫고 지나가며 추가로 베는 횟수',
      damageRatio: '추가 베기 1회의 피해 (시전 1회 직접 피해 대비)',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // 돌진은 한 적에게 집중 (난무도 그 적만) + 주변 적은 주변 타격
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
      const extra = acc.castDamage * (p.damageRatio ?? 0) * Math.round(p.slashes ?? 0);
      acc.directExtra += extra;
      acc.primaryExtra += extra;
    },
  },
  chain: {
    name: '연쇄 분신',
    params: {
      chains: '차례로 다른 적을 추적해 베는 분신 수',
      damageRatio: '분신 하나의 피해 (시전 1회 직접 피해 대비)',
      overflow: '추적할 다른 적이 없어 이미 벤 적을 다시 벨 때의 피해 비율',
      minTravel: '돌진 최소 이동거리 (px, 가까운 적을 노려도 이만큼은 달림, 화면용)',
    },
    apply(acc, p) {
      // 본체가 가장 많이 벤 다른 적 수만큼은 제 피해, 나머지 분신은 overflow 비율
      const chains = Math.round(p.chains ?? 0);
      const fresh = Math.min(chains, Math.max(0, acc.targets - 1));
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (fresh + (chains - fresh) * (p.overflow ?? 0));
      // 다른 적이 없어 다시 베는 분신은 이미 벤 적(주 대상)에게
      acc.primaryExtra += acc.castDamage * (p.damageRatio ?? 0) * (chains - fresh) * (p.overflow ?? 0);
    },
  },
  multi_slash: {
    name: '다중 일섬',
    params: {
      targets: '일섬 직후 동시에 베는 사거리 안의 최대 적 수',
      damageRatio: '동시 베기 1회의 피해 (시전 1회 직접 피해 대비)',
      mainRatio: '본 일섬의 피해 배율 (일섬이 여러 적에게 갈라지는 만큼 약해짐, 없으면 1)',
      overflow: '적이 대상 수보다 적을 때 남는 동시 베기가 이미 벤 적에게 다시 꽂히는 피해 비율',
    },
    apply(acc, p) {
      // 본 일섬은 대상 하나 (기본 동작이 다수기여도), 여러 적은 뒤따르는 동시 베기가 맡음
      acc.targetsPerHit = Math.min(acc.targets, 1) * (p.mainRatio ?? 1);
      acc.primaryPerHit = acc.targetsPerHit;
      const n = Math.round(p.targets ?? 1);
      const hit = Math.min(acc.targets, n);
      const left = Math.max(0, n - hit) * (p.overflow ?? 0);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (hit + left);
      acc.primaryExtra += acc.castDamage * (p.damageRatio ?? 0) * Math.min(acc.targets, 1) * (1 + left / Math.max(hit, 1));
    },
  },
  cross_slash: {
    name: '이중 일섬',
    params: {
      damageRatio: '두 번째 베기의 피해 (시전 1회 직접 피해 대비, 가장 많이 맞은 적 하나)',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // a 방향은 집중형: 본 타격은 한 적에게, 주변 적은 주변 타격 (추가 피해는 주 대상만)
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0);
      acc.primaryExtra += acc.castDamage * (p.damageRatio ?? 0);
    },
  },
  implode: {
    name: '집중 천공',
    params: {
      damageRatio: '대상 안 폭발 피해 (시전 1회 직접 피해 대비, 가장 많이 맞은 적 하나)',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // a 방향은 집중형: 본 타격은 한 적에게, 주변 적은 주변 타격 (추가 피해는 주 대상만)
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0);
      acc.primaryExtra += acc.castDamage * (p.damageRatio ?? 0);
    },
  },
  focus_strike: {
    name: '집속',
    params: {
      extraHits: '처음 맞은 적에게 추가로 연속 적중하는 횟수',
      damageRatio: '추가 적중 1회의 피해 (시전 1회 직접 피해 대비)',
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // a 방향은 집중형: 검기 하나만 날아가 맞은 자리 주변 적에게 주변 타격, 처음 맞은 적 하나에게만 추가 적중 (직접 피해로 취급)
      acc.targetsPerHit = Math.min(acc.targets, 1);
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
      acc.directExtra += acc.castDamage * (p.damageRatio ?? 0) * (p.extraHits ?? 0);
      acc.primaryExtra += acc.castDamage * (p.damageRatio ?? 0) * (p.extraHits ?? 0);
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
      ...SPLASH_PARAM,
    },
    apply(acc, p) {
      // 비검이 대상 주변을 둘러싸고 돌며 차례로 찔러 들어감: 맞는 적은 하나, 비검이 늘수록 강해짐
      const ratio = (p.damageRatio ?? 1) + (p.extraBlades ?? 0) * (p.bladeRatio ?? 0);
      acc.targetsPerHit = Math.min(acc.targets, 1) * ratio;
      acc.primaryPerHit = acc.targetsPerHit;
      addSplash(acc, p);
    },
  },
  return_strike: {
    name: '연발 검기',
    params: {
      damageRatio: '추가 검기들이 넣는 피해 합 (그 갈래가 준 직접 피해 대비)',
      blades: '갈래가 맞힌 적마다 날아가는 추가 검기 수 (피해는 나눠 가짐, 화면용)',
    },
    apply(acc, p) {
      // 갈래가 적을 맞히면 추가 검기가 그 적들에게 날아가, 그 갈래가 준 직접 피해(집속 포함)의 비율만큼 넣음 → 곱해짐 (2026-12-05: 예전 회귀 잔상, 계산 같음)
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
    name: '협공 분신',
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
  duel_mark: {
    name: '결투 표식',
    params: {
      damageRatio: '주 대상 표식 폭발 피해 (그 시전으로 주 대상이 받은 피해 대비)',
      othersRatio: '폭발 파편이 이번 시전에 맞은 다른 적에게 튀는 비율 (damageRatio에 곱함)',
    },
    apply(acc, p) {
      // 시전이 끝나면 주 대상(가장 많이 맞은 적)에게 표식 폭발, 다른 맞은 적에게는 파편만 → 보스전에서 가장 강함
      const f = primaryShare(acc);
      acc.castMultiplier *= 1 + (p.damageRatio ?? 0) * (f + (p.othersRatio ?? 0) * (1 - f));
    },
  },
  spread: {
    name: '번지는 베기',
    params: {
      damageRatio: '번지는 피해 (그 시전으로 각 적이 받은 피해 대비)',
      overflow: '번질 다른 적이 없을 때 같은 적에게 다시 꽂히는 비율 (damageRatio에 곱함)',
    },
    apply(acc, p) {
      // 맞은 적마다 받은 피해의 비율이 사거리 안 다른 적에게 번짐. 적이 하나뿐이면 같은 적에게 overflow 비율로
      acc.castMultiplier *= 1 + (p.damageRatio ?? 0) * (acc.targets >= 2 ? 1 : (p.overflow ?? 0));
    },
  },
  gather: {
    name: '소탕 몰이',
    params: {
      radius: '시전할 때 끌어오는 범위 (캐릭터 기준 px)',
      duration: '모이는 거리까지 끌려오는 시간 (초)',
      hold: '끌려온 뒤 가까이 머무는 시간 (초)',
      distance: '모이는 거리 (캐릭터 기준 px, 원거리 적도 이 거리까지)',
      interval: '다시 끌어오기까지 최소 간격 (초, 없으면 시전마다)',
    },
    apply() {
      // 적 위치만 바꾸는 편의 기능이라 DPS 기대값에는 영향 없음 (군집 상황은 이미 사거리 안에 적이 모여 있다고 봄)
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
  fusion_wave: fusion('융합 · 검기'),
  fusion_whirl: fusion('융합 · 회오리'),
  fusion_iaido: fusion('융합 · 발도'),
  fusion_dash: fusion('융합 · 섬광'),
  fusion_barrage: fusion('융합 · 천공'),
  fusion_orbit: fusion('융합 · 부유검'),
  fusion_basic: fusion('융합 · 기본 베기'),
  // 이중 융합: 이론은 주력 직접 피해 × (끼운 혼종 몫 합 × ratio), state.ts fusionModifiers가 damageRatio로 넣음
  fusion_chain: {
    ...fusion('이중 융합'),
    params: {
      damageRatio: '주력 시전 직접 피해 대비 이중 융합 피해 (끼운 혼종 몫 합 × chainRatio)',
      chainRatio: '그 시전의 혼종 피해 대비 이중 융합 피해 (sim)',
      partner: '이중 칸 혼종 (FUSION_HYBRID_TYPES 번호)',
      targets: '이중 칸 혼종이 맞히는 적 수',
    },
  },
  kill_reset: {
    name: '처치 초기화',
    params: {},
    apply() {
      // 시전 1회 피해는 그대로 (쿨타임만 바꿈, evaluate의 로테이션 계산이 봄)
    },
  },
  // 검진 전개 (2026-12-13, 부유검 소탕 형태 = 설치형): 궤도가 fieldDuration초 동안 캐릭터를 따라다니며 같은 타격을 나눠 넣음.
  // 시전 1회 피해·쿨타임은 그대로라 기대값은 바꾸지 않음 (sim의 orbit 시전이 fieldDuration을 읽음)
  blade_field: {
    name: '검진 전개',
    params: { fieldDuration: '검진이 머무는 시간 (초, 그동안 타격을 고르게 나눠 넣음, sim)' },
    apply() {},
  },
  // 조향 돌진 (2026-12-13, 섬광 돌진 소탕 형태 = 손으로 방향을 잡는 돌진): 방향키를 누르고 있으면 그 방향으로 끝까지 돌진하고
  // 돌진 경로에 가까운 적부터 벰. 누르지 않으면 자동 조준 그대로. 대상 수·피해는 그대로라 기대값은 바꾸지 않음 (sim)
  steer_dash: {
    name: '조향 돌진',
    params: { pathWidth: '돌진 경로에서 이 거리(px) 안의 적을 먼저 벰 (적 몸 반지름 더함, sim)' },
    apply() {},
  },
  // 분신 돌진 (2026-12-13, 섬광 돌진 결투 형태): 방향키를 누르고 있는 동안은 본체 대신 분신이 돌진해 벰 (본체는 자유롭게 이동, 피해 그대로,
  // 손 조작 반전 베기는 본체가 직접 돌진할 때만). 방화벽 보스 예고를 피할 수 있게. 기대값은 바꾸지 않음 (sim)
  phantom_dash: {
    name: '분신 돌진',
    params: { towardDeg: '누른 방향이 대상 쪽에서 이 각도(도) 안이면 분신 대신 본체가 대상을 뚫고 돌진 (sim)' },
    apply() {},
  },
};

/**
 * 처치 초기화 (2026-12-09, 한 방형 발도·천공의 소탕 형태): 이 스킬의 피해로 적을 쓰러뜨리면 쿨타임이 바로 돌아옴.
 * 시전 1회 피해는 바꾸지 않고, 평가(evaluate)가 적이 여럿인 상황의 로테이션에서 쿨타임을 없는 것으로 봄(매 시전이 처치한다고 가정).
 * 한 방에 못 쓰러뜨리는 구간은 페이싱 시뮬레이션이 따로 섞음 (ScenarioResult.killReset)
 */
export const KILL_RESET: BehaviorType = 'kill_reset';

/** 형태 변화 적용 순서 (고정) */
// 맞히는 적 수(spin_chase, split, gale 등)와 추가 피해(focus_strike, rush, chain 등)를 먼저 정하고,
// 반복형(return_strike, afterimage 등)이 그 직접 피해를 반복하며, mark와 echo는 시전 전체에 곱해집니다.
export const BEHAVIOR_ORDER: BehaviorType[] = [
  'spin_chase',
  'split',
  'gale',
  'maelstrom',
  'scatter',
  'swarm',
  'sweep',
  'frenzy',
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
  'duel_mark',
  'spread',
  'gather',
  'echo',
  'fusion_wave',
  'fusion_whirl',
  'fusion_iaido',
  'fusion_dash',
  'fusion_barrage',
  'fusion_orbit',
  'fusion_basic',
  // 이중 융합은 다른 혼종 뒤 (그 시전의 혼종 피해에서 발동)
  'fusion_chain',
  'kill_reset',
  'blade_field',
  'steer_dash',
  'phantom_dash',
];
