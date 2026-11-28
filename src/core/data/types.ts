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
  | 'areaScale' // 범위 배율
  | 'crowdTargets'; // 다수 대상 상황에서 타격 1회가 맞히는 적 수 (범위 1.0 기준)
export type StatId = CharacterStatId | SkillStatId;

/** 형태 변화 종류. 각 종류는 독립 컴포넌트로 구현됩니다. */
export type BehaviorType =
  | 'condense'
  | 'split'
  | 'pierce'
  | 'focus_strike'
  | 'cross_slash'
  | 'implode'
  | 'rift'
  | 'flurry'
  | 'finisher'
  | 'pursuit'
  | 'trail'
  | 'parallel'
  | 'volley'
  | 'widen'
  | 'blade_rain'
  | 'mark'
  | 'ground_zone'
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
 * 실제 전투에서의 스킬 동작 (거리 단위는 픽셀, 범위 배율 areaScale이 곱해짐).
 * - arc: 플레이어 앞 부채꼴 (근접 베기)
 * - spin: 플레이어 주변 원형 (회전 베기)
 * - projectile: 조준 방향으로 날아가 처음 맞은 적에게 적중
 * - line: 기를 모은 뒤(시전 시간 × chargeRatio) 조준 방향 일직선을 순간 베기, 선 위의 적 모두
 * - dash: 조준 방향으로 distance만큼 돌진하며(시전 시간 × dashRatio 동안 이동) 경로 폭 width 안의 적 모두를 벰
 * - orbit: 비검을 소환해 duration초 동안 플레이어 주변 radius를 돌며, 타수만큼 나누어 주변 적을 벰 (시전 뒤에도 계속됨)
 */
export type SkillRuntimeDef =
  | { kind: 'arc'; radius: number; angleDeg: number }
  | { kind: 'spin'; radius: number }
  | { kind: 'line'; length: number; width: number; chargeRatio: number }
  | { kind: 'dash'; distance: number; width: number; dashRatio: number }
  | { kind: 'orbit'; radius: number; duration: number; blades: number }
  | { kind: 'projectile'; speed: number; range: number; radius: number };

export interface SkillDef {
  id: string;
  name: string;
  tags: string[];
  base: Record<SkillStatId, number>;
  runtime: SkillRuntimeDef;
}

export interface ItemDef {
  id: string;
  name: string;
  slotType: string;
  setId?: string;
  /** 무기/보조무기의 강화 방향 (표시용) */
  direction?: { skillId: string; dir: 'a' | 'b' };
  modifiers: ModifierDef[];
}

/** 태그 표시 이름 */
export interface TagDef {
  id: string;
  name: string;
}

/** 세트가 어떤 스킬(또는 태그 계열) 특화인지. 이름과 별개로 화면에 구분자로 표시 */
export type SetFocus = { scope: 'skill'; target: string } | { scope: 'tag'; target: string };

export interface SetDef {
  id: string;
  name: string;
  group: string;
  focus: SetFocus;
  /** 키는 피스 수("2", "3", "4"). 단계는 누적 적용 */
  tiers: Record<string, ModifierDef[]>;
}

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

/** 스킬 역할 (단일 특화, 광역 특화) */
export interface BalanceRoleDef {
  id: string;
  name: string;
  /** 이 역할이 강해야 하는 상황. 단계별 증가폭도 이 상황 기준으로 잽니다 */
  primaryScenario: string;
}

/**
 * 세팅 단위 밸런스 규칙.
 * 스킬마다 보스 세팅(a/a, 단일화)과 파밍 세팅(b/b, 광역화)을 따로 맞춰 쓰는 구조를 검증합니다.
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

export interface RawGameData {
  tags: TagDef[];
  slots: SlotsFile;
  skills: SkillDef[];
  items: ItemDef[];
  sets: SetDef[];
  classDef: ClassDef;
  scenarios: ScenariosFile;
  balance: BalanceFile;
}
