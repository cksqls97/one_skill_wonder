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
  | 'split'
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
 */
export type SkillRuntimeDef =
  | { kind: 'arc'; radius: number; angleDeg: number }
  | { kind: 'spin'; radius: number }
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

/** 빌드 역할 (예: 단일 특화, 광역 특화) */
export interface BalanceRoleDef {
  id: string;
  name: string;
  /** 이 역할이 강해야 하는 상황. 단계별 증가폭도 이 상황 기준으로 잽니다 */
  primaryScenario: string;
}

/** 상황별 역할 목표: 기준 역할의 완성 빌드 평균 대비 각 역할의 목표 비율 */
export interface RoleTargetDef {
  scenario: string;
  reference: string;
  /** 역할 ID → 목표 비율 (기준 역할은 1.0) */
  ratios: Record<string, number>;
  /** 목표 비율에서 허용하는 오차 (비율 기준, 0.05 = ±5%) */
  tolerance: number;
  /**
   * 있으면 "역할 평균"이 목표 ± 오차 안이면 되고, 각 빌드는 [최소, 최대] 비율 안이면 됩니다.
   * (방향별 특화 허용: 같은 역할 안에서 a는 보스 특화, b는 군집 겸용처럼 갈라질 수 있음)
   * 없으면 빌드마다 목표 ± 오차를 확인합니다.
   */
  buildRange?: [number, number];
}

export interface FinalBuildDef {
  build: string;
  /** 이 빌드의 주력 스킬 */
  skillId: string;
  role: string;
}

export interface ProgressionStepDef {
  build: string;
  /** 직전 단계 대비 증가폭 범위의 키 (stepGainRanges). 없으면 순서만 확인 */
  gain?: string;
}

export interface BalanceFile {
  tolerances: {
    /** a/a와 b/b, a/b와 b/a 사이 허용 차이 비율 */
    directionPairSpread: number;
    /** 섞은 조합 ÷ 맞춘 조합의 허용 범위 */
    mixedRatioMin: number;
    mixedRatioMax: number;
    /** 완성 빌드 주력 스킬의 (1 + 피해 % 합)이 평균에서 벗어날 수 있는 비율 */
    damagePercentSpread: number;
  };
  roles: BalanceRoleDef[];
  roleTargets: RoleTargetDef[];
  /** 단계 이름 → 직전 단계 대비 전투력 증가 비율 [최소, 최대] */
  stepGainRanges: Record<string, [number, number]>;
  builds: BuildDef[];
  finalBuilds: FinalBuildDef[];
  directionGroups: { skillId: string; aa: string; bb: string; ab: string; ba: string }[];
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
