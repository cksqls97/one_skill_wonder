// 데이터 파일(JSON)의 형태 정의.
// core 계층은 Phaser를 import하지 않습니다.

/** 강화 범위 3단계: 범용 → 태그 → 스킬 전용 */
export type ModifierScope = 'global' | 'tag' | 'skill';
export type ModifierOp = 'flat' | 'percent';

/** 캐릭터 능력치 (스킬과 무관하게 캐릭터에 붙는 값) */
export type CharacterStatId = 'attack';
/** 스킬 능력치 */
export type SkillStatId =
  | 'damage' // 타격 1회당 공격력 계수
  | 'hitCount' // 시전 1회당 타격 횟수
  | 'cooldown' // 초
  | 'castTime' // 초
  | 'areaScale' // 사거리 배율
  | 'maxTargets'; // 타격 1회가 사거리 안에서 맞히는 최대 적 수 (다수기 규칙)
/**
 * 유틸리티 능력치 (모듈의 생존·파밍 효과, 전투력과 무관하게 캐릭터 전체에 붙음, global만).
 * maxHp 최대 체력 %, damageTaken 받는 피해 %(음수 = 줄임), dodgeRecovery 구르기 재사용 회복 속도 %, dodgeInvuln 구르기 무적 시간(초, 고정값),
 * lifesteal 흡혈(적을 때리는 동안 초당 최대 체력 %), shardGain 조각 획득 %, targetDiscount 목표 세팅 승급 효율 %(승급 비용 ÷ (1 + 합), 2026-12-07 목표 드랍 보정에서 바뀜)
 */
export type UtilityStatId = 'maxHp' | 'damageTaken' | 'dodgeRecovery' | 'dodgeInvuln' | 'lifesteal' | 'shardGain' | 'targetDiscount';
export type StatId = CharacterStatId | SkillStatId | UtilityStatId;

/** 형태 변화 종류. 각 종류는 독립 컴포넌트로 구현됩니다. */
export type BehaviorType =
  | 'spin_chase'
  | 'split'
  | 'gale'
  | 'scatter'
  | 'swarm'
  | 'sweep'
  | 'combo'
  | 'focus_strike'
  | 'cross_slash'
  | 'implode'
  | 'multi_slash'
  | 'flurry'
  | 'finisher'
  | 'rush'
  | 'chain'
  | 'parallel'
  | 'encircle'
  | 'blade_rain'
  | 'mark'
  | 'duel_mark'
  | 'spread'
  | 'gather'
  | 'nova'
  | 'return_strike'
  | 'afterimage'
  | 'echo';

export interface ModifierCondition {
  /** 해당 형태 변화가 스킬에 붙어 있을 때만 적용 */
  hasBehavior: BehaviorType;
}

/** 능력치 수정자 */
export interface StatModifierDef {
  kind: 'stat';
  scope: ModifierScope;
  /** scope가 tag면 태그 이름, skill이면 스킬 ID. global이면 생략 */
  target?: string;
  stat: StatId;
  op: ModifierOp;
  value: number;
  condition?: ModifierCondition;
}

/** 형태 변화 부여 */
export interface BehaviorGrantDef {
  kind: 'behavior';
  /** skill: 그 스킬에만, tag: 그 태그를 가진 모든 스킬에 */
  scope: 'skill' | 'tag';
  target: string;
  behavior: BehaviorType;
  params: Record<string, number>;
}

/** 형태 변화 파라미터 수정 (해당 형태 변화가 있을 때만 의미가 있음) */
export interface BehaviorParamModifierDef {
  kind: 'behaviorParam';
  scope: 'skill';
  target: string;
  behavior: BehaviorType;
  param: string;
  op: 'flat';
  value: number;
}

export type ModifierDef = StatModifierDef | BehaviorGrantDef | BehaviorParamModifierDef;

export interface SlotGroupDef {
  id: string;
  name: string;
  /** 이 그룹 세트가 가질 수 있는 단계. 비어 있으면 세트 없음 */
  setTiers: number[];
}

export interface SlotDef {
  id: string;
  name: string;
  slotType: string;
  group: string;
}

export interface SlotsFile {
  groups: SlotGroupDef[];
  slots: SlotDef[];
}

/**
 * 실제 전투에서의 스킬 동작 (거리 단위는 픽셀).
 * 대상은 모양으로 판정하지 않습니다(다수기 규칙): 타격마다 캐릭터 기준 사거리(SkillDef.range × 사거리 배율) 안의
 * 적 중 최대 대상 수만큼 유도해 동시에 벱니다. 첫 대상은 조준 방향에 가장 가까운 적, 나머지는 가까운 순.
 * 아래 값은 시전 흐름(시간, 이동)과 연출 크기에만 씁니다.
 * - arc: 근접 베기 (radius, angleDeg는 연출 크기). markSpin: 타격마다 타격 표시를 이만큼(라디안) 돌려 연타가 여러 방향에서
 *   베는 것처럼 보이게 (연출만). markJitter: 타격 표시를 적 몸 위에서 반지름 × 이 비율만큼 흩뜨림 (연출만).
 *   finishMark: 마지막 타격 때 이번 시전에 맞은 적마다 마무리 표시(키 `${스킬 ID}_finish`)
 * - spin: 회전 베기 (radius는 연출 크기)
 * - projectile: 대상마다 유도 투사체가 날아가 적중 (대상이 없으면 조준 방향으로 직진)
 * - line: 기를 모은 뒤(시전 시간 × chargeRatio) 순간 베기 (length, width는 연출 크기)
 * - dash: 조준 방향으로 distance만큼 돌진(시전 시간 × dashRatio 동안 이동)한 뒤 벰 (width는 연출 크기)
 * - orbit: 비검을 소환해 duration초 동안 플레이어 주변 radius를 돌며 타수만큼 나누어 벰 (시전 뒤에도 계속됨)
 */
export type SkillRuntimeDef =
  | { kind: 'arc'; radius: number; angleDeg: number; markSpin?: number; markJitter?: number; finishMark?: boolean }
  | { kind: 'spin'; radius: number }
  | { kind: 'line'; length: number; width: number; chargeRatio: number }
  | { kind: 'dash'; distance: number; width: number; dashRatio: number; /** 조준선 위 적의 뒤쪽 가장자리를 이만큼만 지나 멈춤 (없으면 늘 distance) */ passBeyond?: number }
  | { kind: 'orbit'; radius: number; duration: number; blades: number }
  | { kind: 'projectile'; speed: number; range: number; radius: number };

export interface SkillDef {
  id: string;
  name: string;
  tags: string[];
  base: Record<SkillStatId, number>;
  /** 다수기 사거리: 캐릭터에서 이 거리(px, 사거리 배율 적용) 안의 적에게 유도 타격 */
  range: number;
  runtime: SkillRuntimeDef;
  /**
   * 손을 쓰는 조작 (보스 세팅 a 전용, 이 스킬의 a 무기를 꼈을 때만). 파밍 세팅 b와 기본 상태는 손이 필요 없게 두므로 a만 둘 수 있음.
   * 아무것도 안 하면(탭·누르고 있기) 이론 DPS 그대로, 잘 다루면 약 +10%. 서툴면 피해나 시간 손해. 스킬끼리 겹치는 방식이 없게
   */
  mechanics?: { a?: SkillMechanicDef };
}

/**
 * 차징: 누르는 순간 쿨타임이 돌고 기를 모음 (일직선 베기는 원래 모으는 구간 시전 시간 × chargeRatio를 먼저 채운 뒤부터).
 * 떼는 순간 시전, 피해 배율 = 1 + (fullMultiplier - 1) × 모은 비율² (chargeTime초에 가득). 가득 찬 뒤 maxHold초가 지나면 저절로 시전.
 * 덜 모으면 피해 손해, 너무 오래 쥐면 시간 손해. 모으는 동안 이동 속도 × moveScale, 다른 스킬은 못 씀
 */
export interface SkillChargeMechanic {
  type: 'charge';
  chargeTime: number;
  fullMultiplier: number;
  maxHold: number;
  moveScale: number;
}

/**
 * 거리 집중: 이 스킬의 대상(사거리 안 가장 가까운 적)과의 거리(몸 가장자리 기준)가 minDistance~maxDistance 안이면 집중이 rampTime초에 걸쳐 차오르고,
 * 벗어나면 decayTime초에 걸쳐 빠짐. 시전할 때 피해 배율 = 1 + maxBonus × 집중
 */
export interface SkillDistanceMechanic {
  type: 'distance';
  minDistance: number;
  maxDistance: number;
  rampTime: number;
  decayTime: number;
  maxBonus: number;
}

/**
 * 날끝: 회전 타격 때 대상(발밑 중심)이 캐릭터에서 minDistance~maxDistance(회오리 끝부분, 화면의 날끝 띠)에 있으면 그 타격 피해 × (1 + bonus).
 * 값은 범위 배율 1 기준. 범위 옵션(areaScale)으로 회오리가 커지면 띠의 바깥 끝이 같은 비율로 밀려나고 폭(max - min)은 그대로
 * (난이도·보너스는 같고 이펙트 끝과 띠가 계속 맞음). 바깥 끝은 그 스킬 사거리를 넘지 않음.
 * 너무 붙거나 멀면 보너스 없음 (회오리 a는 손을 떼면 대상에게 붙어 버림)
 */
export interface SkillTipMechanic {
  type: 'tip';
  minDistance: number;
  maxDistance: number;
  bonus: number;
}

/**
 * 결정타: 시전의 마지막 타격 순간 early초 전부터 late초 뒤까지 키를 새로 누르면, 시전이 끝난 직후 이번 시전에 맞은 적마다 받은 피해 × bonusRatio를 더 넣음.
 * 그보다 일찍 누르면 이번 시전은 실패, 누르고만 있으면 아무 일 없음.
 * 화면: 좁혀 드는 고리가 마지막 타격 순간 판정선에 닿아 멈추고, 그 바깥 성공 구간 띠(early초 동안 고리가 지나는 범위) 안에 있거나 판정선에 닿아 있을 때 누르면 성공
 */
export interface SkillFinisherMechanic {
  type: 'finisher';
  early: number;
  late: number;
  bonusRatio: number;
}

/**
 * 반전 베기: recharge초마다 한 번 충전. 충전된 동안 돌진 중(시전 시작 ~ 끝 + late초)에 돌진 반대 방향(± angleDeg) 방향키를 새로 누르면,
 * 돌진 이동이 끝나는 순간(이미 끝났으면 바로) 시간이 멈추고(적 정지, 화면 흑백) 본체 양옆(cloneOffset)에 분신 2개가 summonTime초에 걸쳐 나타난 뒤,
 * 본체와 분신이 함께 returnTime초 만에 대상을 X자로 베고 지나감(분신은 cloneDelay초씩 엇갈림, 분신은 사라짐). 지나간 자리에 베기 궤적이 남아
 * holdTime초 동안 정적이 흐른 뒤, 궤적이 차례로 터지며(cloneDelay초씩) 마지막 궤적이 터질 때 그 시전 1회 피해(돌진 타격 × 타수) × bonusRatio를 한 번에(피해 숫자 하나),
 * 궤적은 fadeTime초에 걸쳐 사라지고 freezeAfter초 뒤 시간이 다시 흐름. 그동안 다른 스킬·이동은 못 함.
 * 일찍 눌러도 실패하지 않음 (예약), 아무것도 누르지 않으면 그대로 (스킬 키는 누르고 있어도 됨). 충전을 늦게 쓰면 그만큼 손해
 */
export interface SkillReversalMechanic {
  type: 'reversal';
  recharge: number;
  angleDeg: number;
  late: number;
  returnTime: number;
  summonTime: number;
  holdTime: number;
  fadeTime: number;
  freezeAfter: number;
  cloneOffset: number;
  cloneDelay: number;
  bonusRatio: number;
}

/**
 * 연계: 다른 스킬(excludes 제외, 예: 평타)을 한 번 쓰면 이 스킬의 다음 stacks번 시전이 피해 × (1 + bonus) (다시 쓰면 stacks로 채움).
 * 섞는 스킬은 시전 잠금이 cancelTime초로 짧아짐 (그 스킬 타격은 그대로 나가고, 바로 이 스킬로 돌아올 수 있게)
 */
export interface SkillWeaveMechanic {
  type: 'weave';
  stacks: number;
  bonus: number;
  cancelTime: number;
  excludes: string[];
}

export type SkillMechanicDef = SkillChargeMechanic | SkillDistanceMechanic | SkillTipMechanic | SkillFinisherMechanic | SkillReversalMechanic | SkillWeaveMechanic;

export interface ItemDef {
  id: string;
  name: string;
  slotType: string;
  /**
   * 모듈(장비 슬롯의 소켓에 꽂음, slotType module_*): 갈래 fire 화력 · guard 생존 · farm 파밍.
   * 등급 공격력·돌파 대신 등급이 오르면 수정자 수치에 grades.json moduleScale[등급]을 곱함
   */
  module?: { kind: 'fire' | 'guard' | 'farm' };
  setId?: string;
  /** 무기/보조무기의 강화 방향 (표시용) */
  direction?: { skillId: string; dir: 'a' | 'b' };
  /** 이 아이템이 대신하는 예전 아이템 ID (저장을 읽을 때 예전 아이템을 이 아이템으로 바꿈, 획득은 영구) */
  replaces?: string[];
  modifiers: ModifierDef[];
  /**
   * 돌파 등급(data/grades.json breakthrough)마다 더해지는 수정자. [0]은 첫 돌파 등급(희귀)부터, [1]은 두 번째(전설)부터 … 누적.
   * stat·behaviorParam만 (새 형태 변화는 붙이지 않음)
   */
  breakthrough?: ModifierDef[][];
}

/** 태그 표시 이름 */
export interface TagDef {
  id: string;
  name: string;
}

/**
 * 세트가 어떤 스킬(또는 태그 계열, 또는 상황) 특화인지. 이름과 별개로 화면에 구분자로 표시.
 * scenario: 모든 스킬에 붙는 범용 효과만 있고, 어느 상황(scenarios.json의 id)에서 유리한지로 안내 (label 예: "보스전")
 */
export type SetFocus = { scope: 'skill'; target: string } | { scope: 'tag'; target: string } | { scope: 'scenario'; target: string; label: string };

export interface SetDef {
  id: string;
  name: string;
  group: string;
  focus: SetFocus;
  /** 키는 피스 수("2", "3", "4"). 단계는 누적 적용 */
  tiers: Record<string, ModifierDef[]>;
  /** 단계별 돌파 수정자 (키는 tiers와 같음, 형식은 ItemDef.breakthrough). 그 단계의 등급 = 필요한 피스 중 가장 낮은 등급 */
  breakthrough?: Record<string, ModifierDef[][]>;
}

/** 장비 등급 하나 (data/grades.json) */
export interface GradeDef {
  id: string;
  name: string;
  /** 이름·빛기둥·장비 칸 색 */
  color: string;
  /** 돌파 등급: 아이템·세트의 breakthrough 수정자가 한 단계 더해짐 */
  breakthrough: boolean;
  /** 이 등급 아이템 하나가 더 받는 공격력 (장착한 아이템마다 같은 값) */
  attack: number;
}

export interface GradesFile {
  /** 같은 등급 풀세트끼리 한 등급마다 목표 전투력 배율 */
  stepGain: number;
  /** 돌파 등급에서 돌파가 채우는 배율 (나머지는 공격력) */
  breakthroughGain: number;
  /** 밸런스 검증: 한 등급 증가폭 허용 범위 [최소, 최대] (0.2 = +20%) */
  stepGainRange: [number, number];
  /** 모듈 수치 배율 (인덱스 = 등급, 일반 1부터 커짐) */
  moduleScale: number[];
  /** 세트 각성: 등급 공격력의 share만큼은 묶음(세트 피스 전부, 무기·보조무기 짝)이 모두 그 등급이 되어야 들어옴 */
  awakening: {
    share: number;
    /** 세트가 없는 부위 묶음 (예: 무기 + 보조무기) */
    pairs: { id: string; name: string; slotGroups: string[] }[];
  };
  grades: GradeDef[];
}

/** 아이템 ID → 등급 번호 (0 = 일반, data/grades.json grades 순서). 없는 아이템은 일반 */
export type ItemGrades = Record<string, number>;

export interface ClassDef {
  id: string;
  name: string;
  level: number;
  baseStats: Record<CharacterStatId, number>;
  /** 로테이션에 쓰는 스킬 (기본 공격 포함) */
  skills: string[];
}

export interface ScenarioDef {
  id: string;
  name: string;
  targets: number;
}

export interface ScenariosFile {
  /** 전투력으로 표시할 상황 */
  combatPowerScenario: string;
  scenarios: ScenarioDef[];
}

export type Loadout = Record<string, string | null>;

export interface BuildDef {
  id: string;
  name: string;
  /** 다른 빌드를 바탕으로 일부 부위만 바꿀 때 */
  extends?: string;
  loadout: Loadout;
}

/** 스킬 역할 (단일 특화, 다수기 특화) */
export interface BalanceRoleDef {
  id: string;
  name: string;
  /** 이 역할이 강해야 하는 상황. 단계별 증가폭도 이 상황 기준으로 잽니다 */
  primaryScenario: string;
}

/**
 * 세팅 단위 밸런스 규칙.
 * 스킬마다 보스 세팅(a/a, 단일화)과 파밍 세팅(b/b, 다수화)을 따로 맞춰 쓰는 구조를 검증합니다.
 */
export interface SetupRulesDef {
  /** 보스전 상황 ID와 그 상황에서 유리한 역할 */
  boss: { scenario: string; role: string };
  /** 파밍(군집) 상황 ID와 그 상황에서 유리한 역할 */
  farm: { scenario: string; role: string };
  /**
   * 같은 스킬의 세팅 간 차이 허용 범위 [최소, 최대]:
   * boss = 보스전에서 파밍 세팅 ÷ 보스 세팅, farm = 군집에서 보스 세팅 ÷ 파밍 세팅
   */
  crossRatio: { boss: [number, number]; farm: [number, number] };
  /** 스킬 간: 같은 상황에서 유리한 세팅끼리 기준 대비 허용 편차 (0.1 = ±10%) */
  skillSpread: number;
  /** 역할 기울기: 그 상황에서 불리한 역할 스킬의 세팅 = 유리한 역할 기준 × (1 - roleTilt) */
  roleTilt: number;
  /**
   * 섞은 조합 ÷ 같은 무기를 쓴 맞춘 조합 (a/b ÷ a/a, b/a ÷ b/b)의 허용 범위 [최소, 최대], 모든 상황에서.
   * "보조무기를 무기에 맞추면 확실히 좋지만, 안 맞아도 쓸 만하다"
   */
  mixedRatio: [number, number];
  /**
   * 주력 스킬 비중 (보스전·군집 모두). 연사형 세팅: 피해 비중 spam 이상(쿨타임이 시전 시간보다 짧아 주력만 이어 씀).
   * 한 방형 세팅(SkillSetupDef.burst): 피해 비중 burstDamage 이상(피해는 주력에 집약)이면서
   * 시전 시간 비중 burstTime 이하(쿨타임 동안 다른 스킬을 섞어 씀)
   */
  mainShare: { spam: number; burstDamage: number; burstTime: number };
  /** 한 방형 세팅의 완성 쿨타임 범위 [최소, 최대] (초) */
  burstCooldown: [number, number];
  /**
   * 상황 특화 장신구 세트(세트 focus.scope = scenario) 바꿔 끼기: 완성 세팅에서 장신구만 바꿨을 때
   * 그 상황에 맞지 않는 세트 ÷ 맞는 세트의 허용 범위 [최소, 최대]. "잘못 껴도 치명적이지 않지만 바꿀 이유는 있음"
   */
  accessorySwap?: [number, number];
}

/** 스킬 하나의 비교 빌드 묶음 */
export interface SkillSetupDef {
  skillId: string;
  role: string;
  /** 보스 세팅 (a 무기 + a 보조무기) */
  aa: string;
  /** 파밍 세팅 (b 무기 + b 보조무기) */
  bb: string;
  ab: string;
  ba: string;
  /** 한 방형 세팅 (피해가 크고 쿨타임이 긴 주력, 쿨타임 동안 다른 스킬을 섞어 씀). 없으면 모두 연사형 */
  burst?: ('aa' | 'bb')[];
}

export interface ProgressionStepDef {
  build: string;
  /** 직전 단계 대비 증가폭 범위의 키 (stepGainRanges). 없으면 순서만 확인 */
  gain?: string;
}

export interface BalanceFile {
  tolerances: {
    /** 완성 빌드 주력 스킬의 (1 + 피해 % 합)이 평균에서 벗어날 수 있는 비율 */
    damagePercentSpread: number;
  };
  roles: BalanceRoleDef[];
  setupRules: SetupRulesDef;
  /** 단계 이름 → 직전 단계 대비 전투력 증가 비율 [최소, 최대] */
  stepGainRanges: Record<string, [number, number]>;
  builds: BuildDef[];
  skills: SkillSetupDef[];
  /** 앞에서 뒤로 갈수록 전투력이 반드시 올라가야 하는 빌드 순서 */
  progressions: { name: string; role: string; steps: ProgressionStepDef[] }[];
}

/**
 * 궁극기의 공통 동작 (기본 궁극기와 a/b 궁극기). R 키. 강화하는 장비는 없음.
 * 피해는 지금 전투력(로테이션 DPS) × burstSeconds를 순간적으로 대상 하나당 넣음 (단일/다수는 대상 수만 다름).
 */
export interface UltimateCore {
  id: string;
  name: string;
  /** 시전할 때 캐릭터 동작의 기준 스킬 (a/b 궁극기는 그 무기의 스킬) */
  skillId: string;
  /** single: 대상 하나, multi: 사거리 안 최대 multiTargets마리 (a 방향 = single, b 방향 = multi) */
  type: 'single' | 'multi';
  /** 동작 유형 (없으면 burst: 서서 duration 동안 hits번 나누어 타격). 패턴마다 독립 컴포넌트 (src/game/sim/ultimate.ts) */
  pattern?: UltimatePattern;
  /** burst 전용: 타격 횟수 (피해를 나누어 넣음) */
  hits?: number;
  /** burst 전용: 타격이 이어지는 시간(초) */
  duration?: number;
  /** 타격마다 대상 위에 그릴 이펙트 키 (data/visuals.json의 fx) */
  fx: string;
  /** 마지막 타격 뒤 크게 그릴 이펙트 키 */
  finishFx: string;
  description: string;
}

/**
 * 버프: windup 뒤 duration초 동안 궁극기 스킬(skillId)을 쓸 때마다 추가 타격(followUpDelay초 뒤),
 * 끝날 때 마무리 타격. 대상 하나당 총 피해는 burst와 같고, 추가 타격 = 피해 × (1 - finishShare) ÷ 예상 시전 수
 * (duration ÷ 그 스킬 최종 시전 시간, 넘는 시전에는 추가 타격 없음), 마무리 = 피해 × finishShare × 쌓은 비율.
 * 덜 때리면 덜 들어감. auraScale·auraAlpha: 버프 동안 캐릭터 둘레 표시 (차징 기둥 크기·투명도 배율)
 */
export interface UltimateBuffPattern {
  type: 'buff';
  duration: number;
  finishShare: number;
  followUpDelay: number;
  auraScale: number;
  auraAlpha: number;
}

/**
 * 질주: 기본 돌진(그 스킬 기본 속도)의 배수로 실제로 이동하며 벰. 벨 때마다 빨라짐:
 * 속도 배수는 speedScaleStart → speedScale, 구간 간격은 intervalStart → intervalEnd (구간마다 같은 비율로 변함).
 * single: 대상을 passes번 관통 왕복(대상 너머 overshoot px까지, 왕복마다 turnDeg씩 각도를 돌림) → finishDelay 뒤 마무리.
 * multi: 대상들 사이를 passes바퀴 돌며 관통 → 원래 자리로 돌아와 finishDelay 뒤 모두 마무리.
 * 대상 하나당 관통 피해 합 = 피해 × (1 - finishShare), 마무리 = 피해 × finishShare. 질주 동안 이동 입력 무시
 */
export interface UltimateRushPattern {
  type: 'rush';
  passes: number;
  speedScaleStart: number;
  speedScale: number;
  intervalStart: number;
  intervalEnd: number;
  overshoot: number;
  turnDeg: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 시간 정지: 적이 멈추고(화면 흑백) 피해는 시간이 다시 흐르는 순간 들어감.
 * single(cycles 1): 멈춘 동안 기를 모았다가 대상을 꿰뚫고 지나가며 허공에 베기 선을 남김 → 풀리는 순간 피해 전부.
 * multi: windup 뒤 cycleInterval초마다 cycles번, 그 순간 사거리 × reachScale 안 적들을 freeze초 멈추고 베기 선을 남긴 뒤 풀리며 피해(대상 하나당 피해 ÷ cycles).
 * multi는 그동안 캐릭터가 자유롭고, 사거리 밖이면 덜 들어감
 */
export interface UltimateTimeStopPattern {
  type: 'timestop';
  freeze: number;
  cycles: number;
  cycleInterval: number;
  reachScale: number;
}

/**
 * 변신 (다수): windup 뒤 duration초 동안 캐릭터가 회오리가 되어 자유롭게 이동(다른 스킬은 못 씀). tickInterval초마다 그 스킬 사거리 안
 * 최대 multiTargets마리를 베며 pullSpeed로 끌어당김. 끝나면 마무리(pushDistance만큼 밀어냄).
 * 틱 피해 = 피해 × (1 - finishShare) ÷ 틱 수, 마무리는 맞힌 틱 비율만큼 (덜 맞히면 덜 들어감)
 */
export interface UltimateTransformPattern {
  type: 'transform';
  duration: number;
  tickInterval: number;
  pullSpeed: number;
  pushDistance: number;
  finishShare: number;
}

/**
 * 윤무 (단일): 캐릭터가 대상 둘레를 실제로 돌며(반지름 radiusStart → radiusEnd로 좁혀 들어감, revolutions바퀴) duration 동안 hits번 벰.
 * 끝에 중심에서 회오리 올려베기(finishShare). 그동안 이동 입력 무시
 */
export interface UltimateDancePattern {
  type: 'dance';
  duration: number;
  revolutions: number;
  radiusStart: number;
  radiusEnd: number;
  hits: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 연사: 제자리에서 검기 shots발을 대상에게 쏨. 발사 간격 intervalStart → intervalEnd (점점 빨라짐), 검기 속도 speed.
 * 마지막에 bigScale배 크기의 거대 검기 한 발(마무리, finishShare)
 */
export interface UltimateVolleyPattern {
  type: 'volley';
  shots: number;
  intervalStart: number;
  intervalEnd: number;
  speed: number;
  bigScale: number;
  finishShare: number;
}

/**
 * 연쇄 분열 (지속): windup 뒤 interval초마다 duration 동안, 캐릭터에게서 거대 검기 한 발 → 터지며 사거리 × reachScale 안 적마다 갈라짐 →
 * 그 검기가 맞은 자리에서 다시 모든 적에게 갈라짐. 한 번(주기)의 피해 = 대상 하나당 피해 ÷ 주기 수를 shares [터질 때, 1세대, 2세대] 비율로 나눔.
 * 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimateCascadePattern {
  type: 'cascade';
  duration: number;
  interval: number;
  shares: number[];
  speed: number;
  bigScale: number;
  reachScale: number;
}

/** 가속 연타: 제자리에서 hits번 베며 간격이 intervalStart → intervalEnd로 빨라짐 → finishDelay 뒤 대상 안에서 내폭 (finishShare) */
export interface UltimateCrescendoPattern {
  type: 'crescendo';
  hits: number;
  intervalStart: number;
  intervalEnd: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 낙하 (지속): windup 뒤 interval초마다 duration 동안, 사거리 × reachScale 안 최대 multiTargets마리 위로 찌르기가 떨어짐(fallTime초 낙하).
 * 끝나면 finishDelay 뒤 일제히 꽂힘 (finishShare, 맞힌 비율만큼). 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimateRainPattern {
  type: 'rain';
  duration: number;
  interval: number;
  fallTime: number;
  reachScale: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 소환 (다수, 지속): windup 뒤 duration초 동안 캐릭터 위 비검이 growEvery초마다 한 자루씩 늘어(blades → 최대 maxBlades)
 * interval초마다 그 스킬 사거리 × reachScale 안 최대 multiTargets마리에게 사출 (비검이 많을수록 큰 피해). 끝나면 모든 비검이 꽂힘 (finishShare).
 * 그동안 캐릭터는 자유롭게 다른 스킬을 쓰고, 사거리 밖 사출 시각만큼 덜 들어감
 */
export interface UltimateSummonPattern {
  type: 'summon';
  duration: number;
  interval: number;
  blades: number;
  maxBlades: number;
  growEvery: number;
  reachScale: number;
  finishShare: number;
}

/**
 * 검진 (단일): 대상 둘레 ringRadius에 비검 고리가 waves[k]자루씩 차례로(waveInterval초 간격) 나타나 gatherTime초 동안 소용돌이치며 조여 들어가 동시에 꽂힘
 * (고리마다 비검 수에 비례한 피해). 마지막 고리 뒤 giantDelay초에 하늘에서 giantScale배 크기의 거대 검이 fallTime초 동안 떨어져 꿰뚫음 (finishShare)
 */
export interface UltimateFormationPattern {
  type: 'formation';
  waves: number[];
  waveInterval: number;
  gatherTime: number;
  ringRadius: number;
  giantDelay: number;
  giantScale: number;
  fallTime: number;
  finishShare: number;
}

/**
 * 분신 질주 (다수, 지속): windup 뒤 interval초마다 duration 동안, 사거리 × reachScale 안 적마다 분신이 하나씩 나타나 dashTime초 동안 그 적을 꿰뚫고 지나감
 * (대상 너머 overshoot px, 한 번에 적어도 minTravel px를 달림(짧게 끊겨 굼떠 보이지 않게), 방향은 주기마다 돌아감). 끝나면 모두 한꺼번에 터짐 (finishShare, 맞힌 비율만큼). 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimatePhantomPattern {
  type: 'phantom';
  duration: number;
  interval: number;
  dashTime: number;
  overshoot: number;
  minTravel: number;
  reachScale: number;
  finishShare: number;
}

export type UltimatePattern =
  | UltimateBuffPattern
  | UltimateRushPattern
  | UltimateTimeStopPattern
  | UltimateTransformPattern
  | UltimateVolleyPattern
  | UltimateCascadePattern
  | UltimateCrescendoPattern
  | UltimateRainPattern
  | UltimateSummonPattern
  | UltimateDancePattern
  | UltimateFormationPattern
  | UltimatePhantomPattern;

/** a/b 궁극기: 같은 스킬·방향의 무기와 보조무기를 함께 꼈을 때만 씀 */
export interface UltimateDef extends UltimateCore {
  dir: 'a' | 'b';
}

/** 기본 궁극기: a/b 궁극기를 쓸 수 없는 나머지 모든 상황 */
export interface BaseUltimateDef extends UltimateCore {
  /** 대상 하나당 피해 = 전투력 × burstSeconds (a/b 궁극기보다 작음, UltimatesFile.minAdvantage 참고) */
  burstSeconds: number;
}

export interface UltimatesFile {
  cooldown: number;
  /** burst 궁극기의 시전 시간(초, 다른 스킬을 쓸 수 없음). 버프는 windup만, 질주는 질주가 끝날 때까지 */
  castTime: number;
  /** a/b 궁극기의 대상 하나당 피해 = 전투력 × burstSeconds */
  burstSeconds: number;
  /** a/b 궁극기가 기본 궁극기보다 최소 몇 배 강해야 하는지 (데이터 검증) */
  minAdvantage: number;
  /** 사거리 (px, 캐릭터 기준) */
  range: number;
  /** 다수 궁극기가 맞히는 최대 적 수 */
  multiTargets: number;
  /**
   * 연출 (그리기와 타이밍, 피해량과 무관): windup초 동안 캐릭터 주위에 차징 기둥(auraRadius) → duration 동안 hits번 타격
   * (타격 표시 반지름 hitRadius 이상, 대상 반지름 × hitJitter 안에서 흩어짐) → 마무리에 빛기둥·전용 이펙트(finishRadius)와 충격파(shockRadius)
   */
  windup: number;
  auraRadius: number;
  hitRadius: number;
  hitJitter: number;
  finishRadius: number;
  shockRadius: number;
  /**
   * 패턴 궁극기(버프·질주)의 타격감: 추가 타격·마무리 피해 숫자 크기 배율(hitEmphasis, finishEmphasis),
   * 추가 타격마다 작은 충격파 반지름(hitRingRadius), 마무리 때 finishRingDelay초 간격으로 겹쳐 퍼지는 충격파(shockRadius 배율 목록)
   */
  patternFeel: { hitEmphasis: number; finishEmphasis: number; hitRingRadius: number; finishRingDelay: number; finishRings: number[]; /** 대상이 여럿인 마무리: 주 대상만 큰 연출, 나머지는 마무리 그림만 이 배율로 (겹쳐 화면이 하얗게 덮이지 않게) */ finishOthersScale: number };
  base: BaseUltimateDef;
  ultimates: UltimateDef[];
}

export interface RawGameData {
  tags: TagDef[];
  slots: SlotsFile;
  skills: SkillDef[];
  items: ItemDef[];
  sets: SetDef[];
  classDef: ClassDef;
  scenarios: ScenariosFile;
  balance: BalanceFile;
  ultimates: UltimatesFile;
  grades: GradesFile;
}
