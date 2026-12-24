import type { GameData } from '../data/gameData';
import type { BehaviorType, ModifierDef } from '../data/types';
import { modifierErrors } from '../data/validate';

/**
 * 출정 규칙(data/expedition.json)과 형태 사다리(data/ladders.json)의 형태와 검증 (v2, 2026-12-07).
 * 수정자 대상의 '$main'은 그 출정의 주력 스킬 ID로 바뀝니다.
 */

/** 지수 곡선: n번째 값 = base × growth^n */
export interface CurveDef {
  base: number;
  growth: number;
}

/** 구매 라인: 한 개 살 때마다 perBuy, 정해진 개수(milestones.counts)마다 milestones.modifiers (배수는 서로 곱함) */
export interface LineDef {
  id: string;
  name: string;
  /** 강화 범위 (범용·태그·스킬 전용 분류, 표시용) */
  scope: 'global' | 'tag' | 'skill';
  desc: string;
  perBuy: ModifierDef[];
  cost: CurveDef;
  /** 살 수 있는 최대 개수 (없으면 무한) */
  maxCount?: number;
  milestones?: { counts: number[]; modifiers: ModifierDef[] };
  /**
   * 진화 라인: 그 형태(a 결투 = 관문, b 소탕 = 잡몹 구간)의 구매 수가 그 형태의 형태 사다리 단계를 정함.
   * 이 라인의 한 개 효과(perBuy)와 단계 배수는 그 형태일 때만 켜짐 (2026-12-07 자동 전환 구조)
   */
  form?: 'a' | 'b';
}

/** 형태 사다리 단계 (count: 형태 라인 구매 수, mult: 주력 피해 배수, unlock: 여는 검혼 트리 노드) */
export interface FormStepDef {
  step: number;
  name: string;
  count: number;
  mult: number;
  unlock?: string;
  /** 이 단계부터 그 형태의 궁극기(R)를 씀 (극의) */
  ultimate?: boolean;
}

/** 무리 배치 (v1 소탕전과 같은 규칙: 남은 적이 refillBelow 아래면 delay초 뒤 size마리, 동시에 최대 maxAlive) */
export interface PackDef {
  size: number;
  maxAlive: number;
  refillBelow: number;
  /** 동시에 공격(예고)할 수 있는 잡몹 수 (없으면 sandbox.json threat.maxMobAttackers) */
  attackers?: number;
  delay: number;
  spawnDistance: number;
  /** 정예 무리 한 번에 나오는 정예 수 (elites) */
  elites: number;
}

/** 정예 특성 (디아블로의 챔피언 무리처럼 무리 전체가 같은 특성): 이동·공격 빈도 배율, 덧붙는 공격(data/sandbox.json threat.specialAttacks의 ID) */
export interface EliteAffixDef {
  id: string;
  name: string;
  /** 화면 안내 (어떻게 피하는지) */
  desc: string;
  speedScale?: number;
  attackRate?: number;
  attacks?: string[];
  /** 리부트를 이만큼 한 뒤에만 나옴 (네트워크 변조, 없으면 처음부터) */
  shift?: number;
}

/**
 * 정예 무리 (2026-12-07, 소탕 구간 안의 짧은 핵앤슬래시): fromDepth부터 가중 처치 everyKills마다 무리 하나(축척 단계 pack.elites마리, 같은 잡몹 종류·같은 특성).
 * 정예 하나 = 잡몹 killWeight마리 몫(체력 hpScale배, 깊이 처치 수 killWeight, 기 killWeight × kiMult마리 몫). 공격 피해 damageScale배, 크기 sizeScale배.
 * 체력과 처치 수가 같은 비율이라 깊이 하나의 총 체력은 그대로, 기만 조금 늘어남 (페이싱 시뮬레이션은 eliteKiFactor로 반영)
 */
export interface EliteDef {
  fromDepth: number;
  everyKills: number;
  hpScale: number;
  killWeight: number;
  kiMult: number;
  damageScale: number;
  sizeScale: number;
  affixes: EliteAffixDef[];
}

export interface MobDef {
  name: string;
  weight: number;
  /** 그 깊이 기준 잡몹 체력의 배율 */
  hpScale: number;
  radius: number;
  stopDistance: number;
  sprite: string;
}

export interface GateBossDef {
  name: string;
  radius: number;
  stopDistance: number;
  sprite: string;
  movement?: { orbitSpeed: number; reverseEvery: number; distances: number[]; distanceEvery: number };
  /** 공격 순서를 무작위로 (없으면 순번대로: 처음 만나는 보스는 익힐 수 있게) */
  shuffle?: boolean;
  /** 앞 패턴이 남긴 위험 지대가 모두 사라진 뒤에만 다음 패턴을 시작 (남는 전선이 다음 공격과 겹치지 않게) */
  onePatternAtATime?: boolean;
}

/**
 * 관문 보스 체력 단계 (v1 결투에서 옮김): 체력 비율이 at 이하가 되면 그 단계. 빨라지고(speedScale) 커지고(sizeScale, 공격 범위도) 공격이 잦아짐(attackRate).
 * 보스의 단계 전용 공격(data/enemies.json minPhase)은 이 단계에서 열림
 */
export interface GatePhaseDef {
  at: number;
  name: string;
  speedScale: number;
  sizeScale: number;
  attackRate: number;
}

/**
 * 축척 단계: fromDepth부터. camera = 카메라 배율, range = 판정 범위 배율 (곱하면 약 1, 화면 속 스킬 크기 유지),
 * damageScale = 적 공격 피해 배율 (피해는 플레이어 최대 체력 기준이라 깊이로는 늘지 않고 축척 단계로만)
 */
export interface ScaleDef {
  id: string;
  name: string;
  fromDepth: number;
  camera: number;
  range: number;
  damageScale: number;
  /** 잡몹 그림·판정 반지름 배율 (구역·도시: 무리 단위가 커 보이게, 없으면 1) */
  enemySize?: number;
  pack: PackDef;
  mobs: MobDef[];
}

/** 검혼 트리 노드 (스킬마다 따로 레벨). modifiers는 레벨만큼 (배수는 곱, 나머지는 더함), dirModifiers는 그 방향일 때만 */
export interface TreeNodeDef {
  id: string;
  name: string;
  branch: 'power' | 'form' | 'engrave' | 'start' | 'train' | 'choice';
  desc: string;
  maxLevel: number;
  cost: CurveDef;
  modifiers?: ModifierDef[];
  dirModifiers?: Partial<Record<'a' | 'b', ModifierDef[]>>;
  /** 레벨마다 출정 시작 기 (레벨 n → startKi[n-1]) */
  startKi?: number[];
  /** 최고 기록 × 이 비율의 깊이(관문 다음)에서 시작 */
  startDepthRatio?: number;
  /** 검혼 소모처 (2026-12-08, 레벨이 계속 오르는 노드): 레벨마다 처치·관문 기 +kiPercent */
  kiPercent?: number;
  /** 레벨마다 관문 제한 시간 +gateSeconds초 */
  gateSeconds?: number;
  /** 레벨마다 진화 라인 비용 ÷ (1 + formDiscount × 레벨) */
  formDiscount?: number;
  /**
   * 양자택일 묶음 (2026-12-09, 화면: 프로토콜): 같은 묶음의 노드는 하나만 켜짐. 묶음에서 처음 하나를 살 때만 검혼을 내고,
   * 그 뒤로는 귀환 화면에서 무료로 바꿈 (켜진 노드 레벨 1, 나머지 0)
   */
  exclusive?: string;
  /** 무결성 최대치 증감 (정수, 음수 가능) */
  integrity?: number;
  /** 결투 전리품 기준(제한 시간 × directions.a.trophy.within)에 더하는 비율 */
  trophyWithin?: number;
  /**
   * 특별 보스 보상 (2026-12-24): 이 깊이 뒤의 특별 보스(gate.finals after)를 잡아야 열리는 노드. 그 보스를 잡아야 다음 깊이로 가므로
   * 그 스킬의 최고 기록이 이 깊이를 넘었는지로 판단함 (따로 저장하지 않음)
   */
  rewardOf?: number;
  /** 켜져 있는 동안 출정 규칙의 숫자를 바꿈 */
  overrides?: FileOverride[];
}

/** 정수 (화면: 펌웨어): 졸업한 스킬이 남기는 것. 2026-12-08부터 효과는 융합 혼종(fusion.hybrids)이고 여기는 이름만 */
export interface EssenceDef {
  name: string;
}

export interface InheritanceDef {
  depth: number;
  unlock: string;
  accountMult: number;
  /** 스킬 ID → 정수 */
  essences: Record<string, EssenceDef>;
}

/** 융합 혼종 (상대 스킬마다): 독립 컴포넌트 behavior, 맞히는 적 수, 강한 상황 */
export interface HybridDef {
  name: string;
  desc: string;
  behavior: BehaviorType;
  targets: number;
  side: 'sweep' | 'duel' | 'both';
}

/** 업로드 판 마일스톤: 펌웨어 수 at에 닿으면 혼종 칸 slots개 추가, double이면 이중 융합 해금 */
export interface FusionMilestoneDef {
  at: number;
  slots?: number;
  double?: boolean;
  name: string;
  desc: string;
}

/** 융합: 혼종 하나의 몫 = base × perVersion^(버전-1), 끼운 혼종 몫 합(이중 융합 포함)은 cap 이하로 같은 비율로 줄임 */
export interface FusionDef {
  base: number;
  perVersion: number;
  cap: number;
  versionEvery: number;
  maxVersion: number;
  targetsPerVersion: number;
  milestones: FusionMilestoneDef[];
  /** 이중 융합: 이중 칸의 혼종이 다른 혼종 피해 × ratio로 발동 */
  double: { ratio: number; name: string };
  hybrids: Record<string, HybridDef>;
}

/** 자동화 (계정 해금, 어느 스킬로든 처음 depth에 닿으면) */
export interface AutomationDef {
  id: string;
  name: string;
  desc: string;
  depth: number;
  /** 해금되면 켜진 채로 시작 (없으면 꺼진 채로, 사람이 켬) */
  defaultOn?: boolean;
}

/** 기록 구간 질주 자동화 ID (코드가 효과를 붙이는 자동화) */
export const MARCH_AUTOMATION = 'fast_march';

export interface DirectionDef {
  name: string;
  desc: string;
  trophy?: { within: number; kiMult: number };
  combo?: { window: number; perKill: number; max: number; gatePerKill: number; gateMax: number };
}

/** 출정 규칙 파일의 숫자 하나를 바꿈 (도전 출정의 규칙·보상): path는 점으로 이은 경로 (예: integrity.max) */
export interface FileOverride {
  path: string;
  op: 'set' | 'mul' | 'add';
  value: number;
}

/** 도전 출정 (2026-12-13): 규칙을 묶은 출정. goalDepth에 닿으면 달성(계정 전체, 한 번), 보상은 영구 */
export interface ChallengeDef {
  id: string;
  name: string;
  desc: string;
  goalDepth: number;
  /** 도전 출정 동안만 */
  rule: FileOverride[];
  rewardDesc: string;
  /** 달성한 뒤 모든 출정에 영구 */
  reward: FileOverride[];
}

/** 최종 방화벽 하나 (data/expedition.json gate.finals) */
export interface FinalGateDef {
  /** 이 깊이의 관문 보스를 잡으면 이어서 나옴 (깊이로 세지 않는 별도 스테이지) */
  after: number;
  name: string;
  /** 화면 문구: 관문 이름표(남은 시간 줄·배너), 시작 안내, 돌파 안내 */
  label: string;
  /** 잡았을 때 받는 것: integrity = 이번 다이브의 무결성 회복 수(최대치까지), soul = 그 깊이 검혼 가치 × soul을 보스 코어에 더함 */
  reward?: { integrity?: number; soul?: number };
  /** 전용 보스 (gate.bosses 항목과 같은 형식, 이름은 name) */
  boss: Omit<GateBossDef, 'name'>;
  /** 이 보스만의 체력 단계 (없으면 gate.phases) */
  phases?: GatePhaseDef[];
  /** 그 깊이 관문 보스 체력에 곱함 */
  hpScale: number;
  /** 보스 코어 배율 (없으면 hpScale ÷ timeScale). 체력을 크게 잡은 보스가 코어까지 쏟아 내지 않게 */
  coreScale?: number;
  /** 제한 시간(gate.timeLimit)에 곱함 (없으면 1). 보스 코어는 난이도 = hpScale ÷ timeScale만큼 */
  timeScale?: number;
  /** 체력 단계가 넘어갈 때마다 플레이어가 잃은 체력 × phaseHeal을 회복 (없으면 0). 싸움이 긴 최종 보스에서 실수 몇 번을 허용 */
  phaseHeal?: number;
  /** 앞 패턴이 남긴 위험 지대가 모두 사라진 뒤에만 다음 패턴을 시작 (한 패턴 안의 겹침 also는 그대로) */
  onePatternAtATime?: boolean;
  /** 모든 단계의 공격 빈도에 곱함 (없으면 1) */
  attackRate?: number;
  /** 보스 공격 피해(gate.bossDamage)에 곱함 */
  damage: number;
  /** 잡아야(최고 깊이 > after) 업로드할 수 있음 */
  upload?: boolean;
  /** 계정 해금 보스: 업로드한 펌웨어가 requireGraduated개 이상이고 계정이 unlock을 아직 얻지 못한 동안 나옴 (스킬 기록과 무관). 잡으면 unlock을 얻음 */
  requireGraduated?: number;
  unlock?: string;
}

/** 커널 트리 노드 (계정 영구, 커널 포인트로 삼). 효과는 필드로: 코드에 노드마다 분기를 두지 않음 */
export interface KernelNodeDef {
  id: string;
  name: string;
  desc: string;
  /** 갈래 (화면 열): power 가속, auto 자동화, program 프로그램, form 변종·확장 */
  branch: 'power' | 'auto' | 'program' | 'form';
  maxLevel: number;
  cost: CurveDef;
  /** 이 노드를 사야 살 수 있음 */
  requires?: string;
  /** 레벨마다 모든 피해 × damageMult, 귀환 검혼 × soulMult */
  damageMult?: number;
  soulMult?: number;
  /** 리부트 전 역대 최고 기록까지 자동 조종·배속·질주를 씀 */
  recordZone?: boolean;
  /** 리부트해도 남는 검혼 트리 갈래 */
  keepBranches?: TreeNodeDef['branch'][];
  /** 커널 자동화: 막히면 스스로 로그아웃하고 다시 다이브 / 조건이 되면 스스로 업로드하고 다음 스킬로 */
  auto?: 'logout' | 'upload';
  /** 레벨마다 리부트 뒤 가진 채 시작하는 펌웨어 수 (혼종 칸 앞에서부터) */
  keepFirmware?: number;
  /** 출정 규칙의 숫자를 바꿈 (레벨만큼) */
  overrides?: FileOverride[];
  /** 계약을 엶 */
  contracts?: boolean;
  /** 커널 프로그램을 엶 (kernel.programs의 ID) */
  program?: string;
  /** 그 형태(a 결투, b 소탕)의 변종 형태를 엶 */
  variants?: 'a' | 'b';
}

/**
 * 커널 프로그램 (손으로 쓰는 능력, 한 번에 하나 장착). kind: pulse = 둘레의 예고·위험 지대를 지우고 잡몹을 seconds초 기절,
 * slow = seconds초 동안 적의 시간이 scale배로 흐름, recall = 누르면 좌표를 남기고 window초 안에 다시 누르면 그 자리로 (invuln초 무적)
 */
export interface ProgramDef {
  id: string;
  name: string;
  desc: string;
  kind: 'pulse' | 'slow' | 'recall';
  cooldown: number;
  radius?: number;
  seconds?: number;
  scale?: number;
  window?: number;
  invuln?: number;
}

/** 네트워크 변조: 리부트를 reboots번 한 뒤부터 세계가 바뀜. bossAffix = 방화벽 보스가 정예 특성 하나(특성의 속도·빈도 배율을 그 비율만큼만 0~1), escorts = 방화벽 보스가 정예 호위 n마리와 함께 */
export interface ShiftDef {
  reboots: number;
  name: string;
  desc: string;
  bossAffix?: number;
  escorts?: number;
  overrides?: FileOverride[];
}

/** 계약: 한 바퀴(리부트부터 다음 리부트까지) 내내 걸리는 규칙. 건 채로 리부트하면 커널 포인트 +points */
export interface ContractDef {
  id: string;
  name: string;
  desc: string;
  rule: FileOverride[];
  points: number;
}

export interface KernelDef {
  /** 리부트를 여는 계정 해금 (gate.finals[].unlock)과 필요한 펌웨어 수 */
  unlock: string;
  requireGraduated: number;
  /** 커널 자동화(자동 로그아웃): 자동 조종 중 방화벽에 이만큼 연달아 실패하면 스스로 로그아웃하고 다시 다이브 */
  autoLogoutFails: number;
  nodes: KernelNodeDef[];
  programs: ProgramDef[];
  shifts: ShiftDef[];
  contracts: ContractDef[];
}

export interface ExpeditionFile {
  /** 커널 (층 3): 리부트·커널 트리·프로그램·네트워크 변조·계약 */
  kernel: KernelDef;
  /** 고를 수 있는 주력 스킬 (프로토타입 1: 검기 날리기) */
  mainSkills: string[];
  /** 주력 쿨타임 동안 남는 시간을 채우는 스킬 (출정 안에서 강화되지 않음) */
  fillerSkill: string;
  /**
   * 형태 사다리 1단계 방향의 화면 이름·설명 (a = 결투형: 주 대상 집중, b = 소탕형: 다수)과 그 방향이 힘을 버는 곳:
   * trophy = 관문을 제한 시간 × within 안에 잡으면 결투 전리품(관문 보상 기 × kiMult), combo = 연속 처치(window초 안에 이어지면 +1, 기 × (1 + min(max, 수 × perKill)))
   */
  directions: Record<'a' | 'b', DirectionDef>;
  depth: {
    killsPerDepth: number;
    enemyHp: CurveDef;
    ki: CurveDef;
  };
  /** 관문: every깊이마다, 보스 체력 = 잡몹 기준 체력 × hpScale, timeLimit초 안에 잡아야 함, 잡으면 그 깊이 처치 kiKills마리 몫의 기. phases = 보스 체력 단계 (체력 높은 쪽부터) */
  /**
   * 관문. phaseLock: 단계 경계에서 체력이 잠기고(넘친 피해는 버려짐) 하던 패턴이 끝나면(남은 위험 지대는 hazardWait초까지만 기다림) 무적으로 전환 패턴(data/enemies.json transitions, 없으면 attack 하나)을 이어 씀. 그동안 제한 시간은 멈춤. seconds는 전환 하나에 걸리는 평균 시간(페이싱 계산용).
   * bossDamage: 보스 공격 피해 배율, escalation: 관문 번호마다 공격 빈도 +perGate (최대 max배)
   */
  gate: {
    every: number;
    /** 최종 방화벽: 그 깊이 관문 보스 뒤에 이어 나오는 별도 스테이지(깊이로 세지 않음). upload면 잡아야 업로드 가능 */
    finals?: FinalGateDef[];
    hpScale: number;
    timeLimit: number;
    kiKills: number;
    bosses: GateBossDef[];
    /** 두 번째 바퀴부터의 보스 (bosses와 같은 차례, 같은 계열이지만 공격이 다름) */
    rematch?: GateBossDef[];
    phases: GatePhaseDef[];
    phaseLock: { seconds: number; attack: string; hazardWait: number };
    /** 그로기 (2026-12-09 실력으로 넘는 벽): 단계 대표기(반복 포함)를 한 번도 맞지 않고 넘기면 보스가 seconds초 기절하고 받는 피해 × damageTaken */
    groggy: { seconds: number; damageTaken: number };
    bossDamage: number;
    /** 보스 공격 한 번이 줄 수 있는 피해 상한 (플레이어 최대 체력 비율) */
    hitCap: number;
    /** 보스 재배치: every초마다 seconds초 만에 플레이어 둘레를 angleDeg만큼 돌아 옮기고, 벽(cornerMargin 안)에 cornerSeconds초 몰리면 가운데 쪽으로 빠져나감 */
    reposition?: { every: number; seconds: number; angleDeg: number; cornerMargin: number; cornerSeconds: number };
    /** 모든 방화벽 보스의 공격 빈도·이동 속도 기본 배율 (없으면 1) */
    attackRate?: number;
    speedScale?: number;
    /** 보스를 싸워서 잡으면 잃은 체력 × 이 비율을 회복 (없으면 0) */
    clearHeal?: number;
    escalation: { perGate: number; max: number };
    /** 보스 체력 곡선: 관문 번호(깊이 ÷ every) 차례의 체력 배율. 만난 횟수와 무관하게 고정 */
    curve: number[];
  };
  scales: ScaleDef[];
  elites: EliteDef;
  lines: LineDef[];
  /**
   * 형태 사다리 단계, 그리고 마지막 단계 뒤로 끝없이 이어지는 변이 단계 (2026-12-08, 업그레이드가 끝나면 출정이 의미 없어지던 문제):
   * 마지막 단계 count + every × k개째에 변이 k (주력 피해 × mult, 그 스킬 사다리의 mutation 형태 변화를 k번)
   */
  forms: { steps: FormStepDef[]; mutation: { name: string; every: number; mult: number } };
  /**
   * 귀환하면 검혼 = floor(base × growth^(이번 출정 최고 깊이 - minDepth)), minDepth 미만이면 0.
   * 지금까지 번 검혼 하나마다 피해 +bonusPerSoul (쓴 검혼도 셈, 잃지 않음: 클리커 히어로즈식 프레스티지)
   */
  soul: { base: number; growth: number; minDepth: number; bonusPerSoul: number; /** 누적 보너스를 몇 제곱할지 (로그아웃 한 번의 도약을 정함) */ bonusPower: number; /** 보스 코어: 관문 보스를 넘을 때마다 그 깊이 검혼 가치 × bossCore (state.ts bossCore) */ bossCore: number; /** 기록을 넘지 못한 출정은 진행 시간 ÷ repeatSeconds만큼만 검혼을 받음 (state.ts repeatFactor) */ repeatSeconds: number };
  tree: TreeNodeDef[];
  automation: AutomationDef[];
  /** 기록 구간 질주 (자동화 fast_march): 최고 기록보다 얕은 깊이의 처치 수 배율, 싸우지 않고 지나가는 관문의 여유 (이론 관문 시간 ≤ 제한 시간 × gateMargin) */
  march: { kills: number; gateMargin: number };
  /** 저장 시간 (타임 플럭스): 꺼 둔 시간이 쌓이고 기록 구간에서 배속으로 씀 (core/meta/flux.ts) */
  flux: { /** 시작 지급 (초, 없으면 0) */ startBank?: number; capSeconds: number; offlineGap: number; offlineRate: number; offlineEfficiency: number; speeds: number[]; frameBudgetMs: number; autoRetry: number; accountZone: number };
  /** 양자택일 묶음(tree[].exclusive)의 화면 이름·설명 */
  protocols: Record<string, { name: string; desc: string }>;
  /** 무결성: 다이브마다 max개, 쓰러지면 하나를 잃고 가진 기의 kiLoss만큼 잃음, 0이면 출정 강제 종료 */
  /** soulLoss: 잃은 무결성 하나마다 귀환 검혼이 줄어드는 비율 (2026-12-09) */
  integrity: { max: number; kiLoss: number; soulLoss: number };
  /** 융합 (지금은 융합 체험 훈련장에서만) */
  fusion: FusionDef;
  /** 계승 (프로토타입 2): 졸업 조건(최고 깊이 depth + 검혼 트리 unlock), 졸업마다 계정 배수, 스킬마다 정수 */
  inheritance: InheritanceDef;
  /** 도전 출정: 졸업한 스킬이 unlockGraduated개 이상이면 열림 */
  challenges: { unlockGraduated: number; list: ChallengeDef[] };
  /**
   * 페이싱 시뮬레이션의 이론 가정값 (자동 플레이 실측으로 맞춤): 군집·단일 효율(실측 DPS / 이론 DPS),
   * 초당 처치 상한(골목 무리 크기 기준, 무리가 크면 비례해 늘어남: 적이 다가오고 새 무리가 나오는 시간 때문에)
   */
  /** comboEfficiency: 연속 처치 기 보너스 중 실제로 받는 비율 (무리가 다시 나오는 틈·이동으로 끊김, 자동 플레이 실측) */
  /** sweepScenario: 잡몹 구간(소탕 형태)의 이론 DPS 상황 ID (data/scenarios.json, 무리에서 실제로 맞히는 적 수에 맞춤) */
  pacing: { sweepScenario: string; crowdEfficiency: number; singleEfficiency: number; killCap: number; comboEfficiency: number; /** 스킬마다 소탕 이론 DPS에 곱하는 실측 보정 (없으면 1): 자동 플레이 처치 속도가 공통 모델과 어긋나는 스킬 */ skillSweep?: Record<string, number> };
}

/** 스킬 하나의 형태 사다리 (1: 방향 a/b, 2: 방향 강화 a/b, 3: 각성 형태) */
export interface LadderDef {
  skillId: string;
  forms: { '1': Record<'a' | 'b', ModifierDef[]>; '2': Record<'a' | 'b', ModifierDef[]>; '3': ModifierDef[] };
  /**
   * 형태 기본 (2026-12-09): 그 형태일 때 진화 단계와 상관없이 늘 붙는 수정자. 한 방형(발도·천공)의 소탕 형태는 v1 b 무기처럼 연사
   * (쿨타임 회복이 커서 쿨타임이 시전 시간보다 짧음) — 소탕 구간에서 평타만 쓰던 문제
   */
  stance?: Partial<Record<'a' | 'b', ModifierDef[]>>;
  /** 변이 단계마다 한 번씩 더해지는 형태 변화 (그 형태, 변이 k면 k번). 주력 스킬(mainSkills)은 필수 */
  mutation?: Record<'a' | 'b', ModifierDef[]>;
  /**
   * 스킬 사이 균형 (2026-12-08 3단계): 그 형태의 형태 변화(1단계)가 켜진 뒤 붙는 주력 피해 배수. 같은 투자로 어떤 스킬을 키워도 도달 깊이가 비슷하게
   * (페이싱 시뮬레이션으로 맞춤, 설계 원칙 5 '기본 DPS 차이는 곱해지는 수단으로 보정')
   */
  tune?: Partial<Record<'a' | 'b', number>>;
  /**
   * 변종 형태 (2026-12-16, 커널 트리로 열고 로그아웃 화면에서 스킬마다 켬): 그 형태의 형태 변화(1단계)·형태 강화(2단계)·변이를 대신하는 사다리.
   * 같은 투자에서 그 형태의 주 상황 이론 DPS가 원래와 비슷해야 함 (tests/kernel.test.ts). tune = 원래 tune에 곱하는 배수
   */
  variants?: Partial<Record<'a' | 'b', VariantDef>>;
  /** 스킬별 구매 라인 바꿈 (라인 ID → 이름·설명·한 개 효과·마일스톤 효과). 예: 쿨타임이 없는 기본 베기는 쿨타임 단축 대신 공격 속도 */
  lines?: Record<string, LineOverride>;
}

export interface VariantDef {
  name: string;
  desc: string;
  forms: { '1': ModifierDef[]; '2': ModifierDef[] };
  mutation: ModifierDef[];
  tune?: number;
}

/** 스킬별 구매 라인 바꿈 (비용·개수·마일스톤 개수는 공통 라인 그대로) */
export interface LineOverride {
  name?: string;
  desc?: string;
  perBuy?: ModifierDef[];
  milestoneModifiers?: ModifierDef[];
}

export interface LaddersFile {
  ladders: LadderDef[];
}

function checkModifiers(errors: string[], at: string, data: GameData, mods: ModifierDef[], allowMain: boolean): void {
  const ctx = { tags: new Set(data.tags.keys()), skills: new Set(data.skills.keys()), allowMain };
  mods.forEach((m, i) => errors.push(...modifierErrors(`${at}[${i}]`, m, ctx)));
}

function checkCurve(errors: string[], at: string, c: CurveDef): void {
  if (!(c.base > 0)) errors.push(`${at}.base는 0보다 커야 함`);
  if (!(c.growth >= 1)) errors.push(`${at}.growth는 1 이상`);
}

/** enemyKinds: 적 종류 ID 목록 (data/enemies.json) */
/** 경로가 가리키는 값 (없으면 undefined) */
export function overrideTarget(file: ExpeditionFile, path: string): unknown {
  let cur: unknown = file;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** 규칙 파일의 숫자들을 바꾼 사본 (원본은 그대로). 바꿀 것이 없으면 원본을 그대로 돌려줌 */
export function applyOverrides(file: ExpeditionFile, overrides: FileOverride[]): ExpeditionFile {
  if (overrides.length === 0) return file;
  const out = structuredClone(file);
  for (const o of overrides) {
    const keys = o.path.split('.');
    const last = keys.pop()!;
    const parent = overrideTarget(out, keys.join('.')) as Record<string, unknown> | undefined;
    const cur = keys.length === 0 ? (out as unknown as Record<string, unknown>)[last] : parent?.[last];
    if (typeof cur !== 'number') throw new Error(`규칙을 바꿀 수 없음: ${o.path}`);
    const target = keys.length === 0 ? (out as unknown as Record<string, unknown>) : parent!;
    target[last] = o.op === 'set' ? o.value : o.op === 'mul' ? cur * o.value : cur + o.value;
  }
  return out;
}

export function validateExpedition(data: GameData, file: ExpeditionFile, ladders: LaddersFile, enemyKinds: string[], specialAttackIds: string[]): string[] {
  const errors: string[] = [];
  for (const id of [...file.mainSkills, file.fillerSkill]) if (!data.skills.has(id)) errors.push(`알 수 없는 스킬 ${id}`);
  for (const dir of ['a', 'b'] as const) {
    const d = file.directions?.[dir];
    if (!d?.name || !d.desc) errors.push(`directions.${dir}: name·desc 필요`);
    if (d?.trophy && !(d.trophy.within > 0 && d.trophy.within <= 1 && d.trophy.kiMult > 1)) errors.push(`directions.${dir}.trophy: within 0~1, kiMult > 1`);
    if (d?.combo && !(d.combo.window > 0 && d.combo.perKill > 0 && d.combo.max > 0 && d.combo.gatePerKill >= 0 && d.combo.gateMax >= 0)) errors.push(`directions.${dir}.combo: window·perKill·max > 0, gatePerKill·gateMax >= 0`);
  }
  for (const id of file.mainSkills) if (!ladders.ladders.some((l) => l.skillId === id)) errors.push(`${id}: 형태 사다리 없음 (data/ladders.json)`);
  const d = file.depth;
  if (!(Number.isInteger(d.killsPerDepth) && d.killsPerDepth > 0)) errors.push('depth.killsPerDepth는 1 이상 정수');
  checkCurve(errors, 'depth.enemyHp', d.enemyHp);
  checkCurve(errors, 'depth.ki', d.ki);
  if (!(file.gate.every > 0 && file.gate.hpScale > 0 && file.gate.timeLimit > 0)) errors.push('gate: every·hpScale·timeLimit는 0보다 커야 함');
  if (!file.gate.curve?.length || !file.gate.curve.every((x) => x > 0)) errors.push('gate.curve: 0보다 큰 배율이 하나 이상');
  if (file.gate.bosses.length === 0) errors.push('gate.bosses가 비어 있음');
  (file.gate.finals ?? []).forEach((fg, i) => {
    if (!(Number.isInteger(fg.after) && fg.after > 0 && fg.after % file.gate.every === 0)) errors.push(`gate.finals[${i}]: after는 관문 깊이여야 함`);
    if (!enemyKinds.includes(fg.boss?.sprite)) errors.push(`gate.finals[${i}]: 알 수 없는 적 종류 ${fg.boss?.sprite}`);
    (fg.phases ?? []).forEach((ph, k) => {
      const prev = k > 0 ? fg.phases![k - 1]!.at : 1;
      if (!(ph.at > 0 && ph.at < prev && ph.speedScale > 0 && ph.sizeScale > 0 && ph.attackRate > 0)) errors.push(`gate.finals[${i}].phases[${k}]: at은 앞 단계보다 작고 배율은 0보다 커야 함`);
    });
    if (!(fg.hpScale >= 1 && fg.damage >= 1)) errors.push(`gate.finals[${i}]: hpScale·damage는 1 이상`);
    if (!fg.label) errors.push(`gate.finals[${i}]: label 필요`);
    if (fg.reward && ((fg.reward.integrity ?? 0) < 0 || (fg.reward.soul ?? 0) < 0)) errors.push(`gate.finals[${i}]: reward는 0 이상`);
    if (fg.timeScale !== undefined && !(fg.timeScale >= 1)) errors.push(`gate.finals[${i}]: timeScale은 1 이상`);
    if (fg.phaseHeal !== undefined && !(fg.phaseHeal >= 0 && fg.phaseHeal <= 1)) errors.push(`gate.finals[${i}]: phaseHeal은 0~1`);
  });
  file.gate.bosses.forEach((b, i) => {
    if (!enemyKinds.includes(b.sprite)) errors.push(`gate.bosses[${i}]: 알 수 없는 적 종류 ${b.sprite}`);
  });
  if (file.gate.rematch && file.gate.rematch.length !== file.gate.bosses.length) errors.push('gate.rematch는 gate.bosses와 개수가 같아야 함');
  (file.gate.rematch ?? []).forEach((b, i) => {
    if (!enemyKinds.includes(b.sprite)) errors.push(`gate.rematch[${i}]: 알 수 없는 적 종류 ${b.sprite}`);
  });
  (file.gate.phases ?? []).forEach((ph, i) => {
    const prev = i > 0 ? file.gate.phases[i - 1]!.at : 1;
    if (!(ph.at > 0 && ph.at < prev)) errors.push(`gate.phases[${i}]: at은 0보다 크고 앞 단계보다 작아야 함`);
    if (!(ph.speedScale > 0 && ph.sizeScale > 0 && ph.attackRate > 0)) errors.push(`gate.phases[${i}]: speedScale·sizeScale·attackRate는 0보다 커야 함`);
  });
  if (file.scales.length === 0 || file.scales[0]!.fromDepth !== 1) errors.push('scales: 첫 단계는 깊이 1부터');
  file.scales.forEach((s, i) => {
    if (i > 0 && !(s.fromDepth > file.scales[i - 1]!.fromDepth)) errors.push(`scales[${i}]: fromDepth는 앞 단계보다 커야 함`);
    if (!(s.camera > 0 && s.camera <= 1)) errors.push(`scales[${i}]: camera는 0 초과 1 이하`);
    if (!(s.range >= 1)) errors.push(`scales[${i}]: range는 1 이상`);
    if (!(s.damageScale > 0)) errors.push(`scales[${i}]: damageScale은 0보다 커야 함`);
    if (s.enemySize !== undefined && !(s.enemySize > 0)) errors.push(`scales[${i}]: enemySize는 0보다 커야 함`);
    if (s.mobs.length === 0) errors.push(`scales[${i}]: mobs가 비어 있음`);
    for (const m of s.mobs) if (!enemyKinds.includes(m.sprite)) errors.push(`scales[${i}]: 알 수 없는 적 종류 ${m.sprite}`);
    if (!(Number.isInteger(s.pack.elites) && s.pack.elites >= 1)) errors.push(`scales[${i}].pack.elites는 1 이상 정수`);
  });
  const el = file.elites;
  if (!el) errors.push('elites가 없음');
  else {
    if (!(el.fromDepth >= 1 && el.everyKills > 0 && el.hpScale > 0 && el.killWeight >= 1 && el.kiMult >= 1 && el.damageScale > 0 && el.sizeScale > 0)) errors.push('elites: fromDepth >= 1, everyKills·hpScale·damageScale·sizeScale > 0, killWeight >= 1, kiMult >= 1');
    // 정예 하나의 체력이 처치 수 몫보다 크면 깊이 하나가 느려짐 (페이싱 시뮬레이션이 모르는 시간)
    if (el.hpScale > el.killWeight) errors.push('elites: hpScale은 killWeight 이하 (깊이 하나의 총 체력이 늘지 않게)');
    if (!el.affixes?.length) errors.push('elites.affixes가 비어 있음');
    const ids = new Set<string>();
    for (const a of el.affixes ?? []) {
      if (ids.has(a.id)) errors.push(`elites.affixes: ${a.id} 중복`);
      ids.add(a.id);
      if (!a.name || !a.desc) errors.push(`elites.affixes.${a.id}: name·desc 필요`);
      if ((a.speedScale !== undefined && !(a.speedScale > 0)) || (a.attackRate !== undefined && !(a.attackRate > 0))) errors.push(`elites.affixes.${a.id}: speedScale·attackRate는 0보다 커야 함`);
      for (const at of a.attacks ?? []) if (!specialAttackIds.includes(at)) errors.push(`elites.affixes.${a.id}: 알 수 없는 공격 ${at} (sandbox.json threat.specialAttacks)`);
    }
  }
  const lineIds = new Set<string>();
  for (const l of file.lines) {
    if (lineIds.has(l.id)) errors.push(`lines: ${l.id} 중복`);
    lineIds.add(l.id);
    checkCurve(errors, `lines.${l.id}.cost`, l.cost);
    checkModifiers(errors, `lines.${l.id}.perBuy`, data, l.perBuy, true);
    if (l.milestones) {
      checkModifiers(errors, `lines.${l.id}.milestones`, data, l.milestones.modifiers, true);
      const c = l.milestones.counts;
      if (!c.every((x, i) => Number.isInteger(x) && x > 0 && (i === 0 || x > c[i - 1]!))) errors.push(`lines.${l.id}.milestones.counts는 커지는 양의 정수`);
    }
  }
  for (const dir of ['a', 'b'] as const) if (file.lines.filter((l) => l.form === dir).length !== 1) errors.push(`lines: ${dir} 진화 라인(form: "${dir}")은 정확히 하나`);
  const steps = file.forms.steps;
  steps.forEach((s, i) => {
    if (s.step !== i + 1) errors.push(`forms.steps[${i}]: step은 ${i + 1}`);
    if (i > 0 && !(s.count > steps[i - 1]!.count)) errors.push(`forms.steps[${i}]: count는 앞 단계보다 커야 함`);
    if (!(s.mult >= 1)) errors.push(`forms.steps[${i}]: mult는 1 이상`);
    if (s.unlock && !file.tree.some((n) => n.id === s.unlock)) errors.push(`forms.steps[${i}]: 알 수 없는 트리 노드 ${s.unlock}`);
  });
  const mu = file.forms.mutation;
  if (!(mu && mu.name && Number.isInteger(mu.every) && mu.every >= 1 && mu.mult >= 1)) errors.push('forms.mutation: name, every는 1 이상 정수, mult는 1 이상');
  for (const id of file.mainSkills) {
    const l = ladders.ladders.find((x) => x.skillId === id);
    if (l && !l.mutation) errors.push(`ladders.${id}: 주력 스킬은 변이(mutation) 형태 변화가 필요`);
  }
  const nodeIds = new Set<string>();
  for (const n of file.tree) {
    if (nodeIds.has(n.id)) errors.push(`tree: ${n.id} 중복`);
    nodeIds.add(n.id);
    if (!(Number.isInteger(n.maxLevel) && n.maxLevel >= 1)) errors.push(`tree.${n.id}: maxLevel은 1 이상 정수`);
    // 특별 보스 보상 노드는 코어 없이 고름
    if (n.rewardOf === undefined) checkCurve(errors, `tree.${n.id}.cost`, n.cost);
    else {
      if (n.cost.base !== 0) errors.push(`tree.${n.id}: 보상 노드(rewardOf)의 비용은 0`);
      if (!(file.gate.finals ?? []).some((x) => x.after === n.rewardOf)) errors.push(`tree.${n.id}.rewardOf: 깊이 ${n.rewardOf}에 특별 보스가 없음`);
    }
    for (const o of n.overrides ?? []) if (!['set', 'mul', 'add'].includes(o.op) || !Number.isFinite(o.value) || typeof overrideTarget(file, o.path) !== 'number') errors.push(`tree.${n.id}: ${o.path}의 바꿈이 잘못됨`);
    if (n.modifiers) checkModifiers(errors, `tree.${n.id}.modifiers`, data, n.modifiers, true);
    for (const [dir, mods] of Object.entries(n.dirModifiers ?? {})) checkModifiers(errors, `tree.${n.id}.dirModifiers.${dir}`, data, mods ?? [], true);
    if (n.startKi && n.startKi.length !== n.maxLevel) errors.push(`tree.${n.id}: startKi는 레벨마다 하나 (${n.maxLevel}개)`);
    if (n.exclusive !== undefined && n.maxLevel !== 1) errors.push(`tree.${n.id}: 양자택일 노드는 maxLevel 1`);
    if (n.integrity !== undefined && !Number.isInteger(n.integrity)) errors.push(`tree.${n.id}.integrity는 정수`);
    for (const k of ['kiPercent', 'gateSeconds', 'formDiscount'] as const) if (n[k] !== undefined && !(n[k]! > 0)) errors.push(`tree.${n.id}.${k}는 0보다 커야 함`);
  }
  // 양자택일 묶음: 노드 둘 이상, 비용이 같아야 함 (어느 쪽을 먼저 사도 같게), 무결성을 깎는 노드를 다 골라도 1 이상
  const groups = new Map<string, TreeNodeDef[]>();
  for (const n of file.tree) if (n.exclusive) groups.set(n.exclusive, [...(groups.get(n.exclusive) ?? []), n]);
  let worstIntegrity = file.integrity?.max ?? 0;
  for (const [gid, nodes] of groups) {
    if (nodes.length < 2) errors.push(`tree: 양자택일 묶음 ${gid}에는 노드가 둘 이상`);
    if (!file.protocols?.[gid]?.name) errors.push(`protocols: 양자택일 묶음 ${gid}의 이름이 없음`);
    if (nodes.some((n) => n.cost.base !== nodes[0]!.cost.base)) errors.push(`tree: 양자택일 묶음 ${gid}의 노드는 비용이 같아야 함`);
    worstIntegrity += Math.min(0, ...nodes.map((n) => n.integrity ?? 0));
  }
  for (const n of file.tree) if (!n.exclusive && (n.integrity ?? 0) < 0) worstIntegrity += n.integrity! * n.maxLevel;
  if (worstIntegrity < 1) errors.push('tree: 무결성을 깎는 노드를 모두 골라도 무결성은 1 이상이어야 함');
  for (const l of ladders.ladders) {
    if (!data.skills.has(l.skillId)) errors.push(`ladders: 알 수 없는 스킬 ${l.skillId}`);
    for (const dir of ['a', 'b'] as const) {
      checkModifiers(errors, `ladders.${l.skillId}.forms.1.${dir}`, data, l.forms['1'][dir], false);
      checkModifiers(errors, `ladders.${l.skillId}.forms.2.${dir}`, data, l.forms['2'][dir], false);
      if (!l.forms['1'][dir].some((m) => m.kind === 'behavior')) errors.push(`ladders.${l.skillId}.forms.1.${dir}: 형태 변화가 없음`);
    }
    checkModifiers(errors, `ladders.${l.skillId}.forms.3`, data, l.forms['3'], false);
    for (const dir of ['a', 'b'] as const) if (l.mutation) checkModifiers(errors, `ladders.${l.skillId}.mutation.${dir}`, data, l.mutation[dir], false);
    for (const [dir, mods] of Object.entries(l.stance ?? {})) checkModifiers(errors, `ladders.${l.skillId}.stance.${dir}`, data, mods ?? [], false);
    for (const [dir, v] of Object.entries(l.variants ?? {})) {
      const at = `ladders.${l.skillId}.variants.${dir}`;
      if (!v || !v.name || !v.desc || !v.forms || !Array.isArray(v.forms['1']) || !Array.isArray(v.forms['2']) || !Array.isArray(v.mutation)) {
        errors.push(`${at}: name·desc·forms.1·forms.2·mutation 필요`);
        continue;
      }
      checkModifiers(errors, `${at}.forms.1`, data, v.forms['1'], false);
      checkModifiers(errors, `${at}.forms.2`, data, v.forms['2'], false);
      checkModifiers(errors, `${at}.mutation`, data, v.mutation, false);
      if (!v.forms['1'].some((m) => m.kind === 'behavior')) errors.push(`${at}.forms.1: 형태 변화가 없음`);
      if (v.tune !== undefined && !(v.tune > 0)) errors.push(`${at}.tune은 0보다 커야 함`);
    }
    for (const [dir, v] of Object.entries(l.tune ?? {})) if (!(typeof v === 'number' && v > 0)) errors.push(`ladders.${l.skillId}.tune.${dir}는 0보다 커야 함`);
    for (const [id, o] of Object.entries(l.lines ?? {})) {
      if (!file.lines.some((x) => x.id === id)) errors.push(`ladders.${l.skillId}.lines: 알 수 없는 라인 ${id}`);
      if (o.perBuy) checkModifiers(errors, `ladders.${l.skillId}.lines.${id}.perBuy`, data, o.perBuy, true);
      if (o.milestoneModifiers) checkModifiers(errors, `ladders.${l.skillId}.lines.${id}.milestoneModifiers`, data, o.milestoneModifiers, true);
    }
    if (!l.forms['3'].some((m) => m.kind === 'behavior')) errors.push(`ladders.${l.skillId}.forms.3: 형태 변화가 없음`);
  }
  for (const a of file.automation) if (!(a.depth > 0)) errors.push(`automation.${a.id}: depth는 0보다 커야 함`);
  const fu = file.fusion;
  if (!fu) errors.push('fusion이 없음');
  else {
    if (!(fu.base > 0 && fu.perVersion >= 1 && fu.cap >= fu.base && fu.cap < 1 && fu.versionEvery > 0 && fu.maxVersion >= 1 && fu.targetsPerVersion >= 0)) errors.push('fusion: base > 0, perVersion >= 1, base <= cap < 1, versionEvery > 0, maxVersion >= 1');
    for (const id of file.mainSkills) {
      const h = fu.hybrids?.[id];
      if (!h) errors.push(`fusion.hybrids: ${id}의 혼종이 없음`);
      else if (!h.name || !h.desc || !(h.targets >= 1) || !['sweep', 'duel', 'both'].includes(h.side) || !String(h.behavior).startsWith('fusion_') || h.behavior === 'fusion_chain') errors.push(`fusion.hybrids.${id}: name·desc, targets >= 1, side, behavior fusion_* (fusion_chain 제외)`);
    }
    if (new Set(file.mainSkills.map((id) => fu.hybrids?.[id]?.behavior)).size !== file.mainSkills.length) errors.push('fusion.hybrids: 혼종마다 behavior가 달라야 함 (혼종 칸에 함께 낄 수 있게)');
    // 마일스톤: 펌웨어 수 오름차순, 첫 마일스톤이 혼종 칸을 줌, 이중 융합은 하나
    const ms = fu.milestones ?? [];
    if (!ms.length || !((ms[0]!.slots ?? 0) >= 1)) errors.push('fusion.milestones: 첫 마일스톤이 혼종 칸을 줘야 함');
    ms.forEach((m, i) => {
      if (!(Number.isInteger(m.at) && m.at >= 1 && m.at <= file.mainSkills.length)) errors.push(`fusion.milestones[${i}].at은 1~${file.mainSkills.length} 정수`);
      if (i > 0 && !(m.at > ms[i - 1]!.at)) errors.push('fusion.milestones: at은 오름차순');
      if (!m.name || !m.desc || !((m.slots ?? 0) > 0 || m.double)) errors.push(`fusion.milestones[${i}]: name·desc, slots 또는 double`);
    });
    if (ms.filter((m) => m.double).length > 1) errors.push('fusion.milestones: 이중 융합은 하나');
    // 혼종 칸 + 이중 칸이 상대 스킬 수(주력 제외)를 넘지 않게
    const slots = ms.reduce((a, m) => a + (m.slots ?? 0), 0) + (ms.some((m) => m.double) ? 1 : 0);
    if (slots > file.mainSkills.length - 1) errors.push('fusion.milestones: 혼종 칸 + 이중 칸이 주력을 뺀 스킬 수보다 많음');
    if (!(fu.double && fu.double.ratio > 0 && fu.double.name)) errors.push('fusion.double: ratio > 0, name');
  }
  const gl = file.gate;
  if (!(gl.groggy && gl.groggy.seconds >= 0 && gl.groggy.damageTaken >= 1)) errors.push('gate.groggy: seconds는 0 이상, damageTaken은 1 이상');
  if (!(gl.phaseLock && gl.phaseLock.seconds >= 0)) errors.push('gate.phaseLock.seconds는 0 이상');
  else if (!(gl.phaseLock.hazardWait >= 0)) errors.push('gate.phaseLock.hazardWait는 0 이상');
  else if (!specialAttackIds.includes(gl.phaseLock.attack)) errors.push(`gate.phaseLock.attack: 알 수 없는 공격 ${gl.phaseLock.attack} (sandbox.json threat.specialAttacks)`);
  if (!(gl.hitCap > 0 && gl.hitCap <= 1)) errors.push('gate.hitCap은 0보다 크고 1 이하');
  if (!(gl.bossDamage > 0)) errors.push('gate.bossDamage는 0보다 커야 함');
  if (!((gl.attackRate ?? 1) > 0 && (gl.speedScale ?? 1) > 0)) errors.push('gate.attackRate·speedScale은 0보다 커야 함');
  if (gl.clearHeal !== undefined && !(gl.clearHeal >= 0 && gl.clearHeal <= 1)) errors.push('gate.clearHeal은 0~1');
  if (!(gl.escalation && gl.escalation.perGate >= 0 && gl.escalation.max >= 1)) errors.push('gate.escalation: perGate 0 이상, max 1 이상');
  if (!(file.integrity && Number.isInteger(file.integrity.max) && file.integrity.max >= 1 && file.integrity.kiLoss >= 0 && file.integrity.kiLoss <= 1)) errors.push('integrity: max는 1 이상 정수, kiLoss는 0~1');
  if (!(file.integrity?.soulLoss >= 0 && file.integrity.soulLoss * file.integrity.max < 1)) errors.push('integrity.soulLoss: 0 이상이고 무결성을 모두 잃어도 검혼이 남아야 함 (soulLoss × max < 1)');
  if (!(file.march && file.march.kills > 0 && file.march.kills <= 1 && file.march.gateMargin > 0 && file.march.gateMargin <= 1)) errors.push('march: kills·gateMargin은 0 초과 1 이하');
  if (!file.automation.some((a) => a.id === MARCH_AUTOMATION)) errors.push(`automation: ${MARCH_AUTOMATION}(기록 구간 질주)가 없음`);
  if (!(file.soul?.repeatSeconds > 0)) errors.push('soul.repeatSeconds는 0보다 커야 함');
  if (!(file.soul?.bossCore >= 0)) errors.push('soul.bossCore는 0 이상');
  const fx = file.flux;
  if (!fx || !(fx.capSeconds > 0 && fx.offlineGap > 0 && fx.offlineRate > 0 && fx.frameBudgetMs > 0 && fx.autoRetry > 0 && fx.offlineEfficiency > 0 && fx.offlineEfficiency <= 1 && fx.accountZone >= 0 && fx.accountZone <= 1)) errors.push('flux: capSeconds·offlineGap·offlineRate·frameBudgetMs·autoRetry는 0보다 커야 함');
  else if (!Array.isArray(fx.speeds) || fx.speeds.length === 0 || fx.speeds.some((v, i) => !Number.isInteger(v) || v < 2 || (i > 0 && v <= fx.speeds[i - 1]!))) errors.push('flux.speeds: 2 이상 정수, 커지는 순서');
  const ch = file.challenges;
  if (!ch || !Array.isArray(ch.list) || !(ch.unlockGraduated >= 0)) errors.push('challenges: unlockGraduated(0 이상)와 list가 필요');
  else {
    const ids = new Set<string>();
    for (const c of ch.list) {
      if (ids.has(c.id)) errors.push(`challenges: ID가 겹침 ${c.id}`);
      ids.add(c.id);
      if (!c.name || !c.desc || !c.rewardDesc) errors.push(`challenges.${c.id}: name·desc·rewardDesc 필요`);
      if (!(Number.isInteger(c.goalDepth) && c.goalDepth > 0)) errors.push(`challenges.${c.id}.goalDepth는 1 이상 정수`);
      if (!c.rule?.length || !c.reward?.length) errors.push(`challenges.${c.id}: rule과 reward가 하나 이상 필요`);
      for (const o of [...(c.rule ?? []), ...(c.reward ?? [])]) {
        if (!['set', 'mul', 'add'].includes(o.op) || !Number.isFinite(o.value)) errors.push(`challenges.${c.id}: ${o.path}의 op(set·mul·add)·value가 잘못됨`);
        if (typeof overrideTarget(file, o.path) !== 'number') errors.push(`challenges.${c.id}: ${o.path}는 출정 규칙의 숫자가 아님`);
      }
    }
  }
  const kn = file.kernel;
  if (!kn || !Array.isArray(kn.nodes) || !Array.isArray(kn.programs) || !Array.isArray(kn.shifts) || !Array.isArray(kn.contracts)) errors.push('kernel: nodes·programs·shifts·contracts가 필요');
  else {
    if (!(file.gate.finals ?? []).some((x) => x.unlock === kn.unlock)) errors.push(`kernel.unlock: ${kn.unlock}을(를) 주는 최종 방화벽이 없음`);
    if (!(kn.requireGraduated >= 1 && kn.requireGraduated <= file.mainSkills.length)) errors.push('kernel.requireGraduated는 1~주력 스킬 수');
    if (!(Number.isInteger(kn.autoLogoutFails) && kn.autoLogoutFails >= 1)) errors.push('kernel.autoLogoutFails는 1 이상 정수');
    const okOverride = (at: string, list: FileOverride[] | undefined) => {
      for (const o of list ?? []) {
        if (!['set', 'mul', 'add'].includes(o.op) || !Number.isFinite(o.value)) errors.push(`${at}: ${o.path}의 op·value가 잘못됨`);
        if (typeof overrideTarget(file, o.path) !== 'number') errors.push(`${at}: ${o.path}는 출정 규칙의 숫자가 아님`);
      }
    };
    const ids = new Set<string>();
    for (const n of kn.nodes) {
      if (ids.has(n.id)) errors.push(`kernel.nodes: ${n.id} 중복`);
      ids.add(n.id);
      if (!n.name || !n.desc || !['power', 'auto', 'program', 'form'].includes(n.branch)) errors.push(`kernel.nodes.${n.id}: name·desc·branch 필요`);
      if (!(Number.isInteger(n.maxLevel) && n.maxLevel >= 1)) errors.push(`kernel.nodes.${n.id}: maxLevel은 1 이상 정수`);
      checkCurve(errors, `kernel.nodes.${n.id}.cost`, n.cost);
      if (n.requires && !kn.nodes.some((x) => x.id === n.requires)) errors.push(`kernel.nodes.${n.id}: 알 수 없는 노드 ${n.requires}`);
      if (n.program && !kn.programs.some((p) => p.id === n.program)) errors.push(`kernel.nodes.${n.id}: 알 수 없는 프로그램 ${n.program}`);
      if ((n.damageMult !== undefined && !(n.damageMult >= 1)) || (n.soulMult !== undefined && !(n.soulMult >= 1))) errors.push(`kernel.nodes.${n.id}: damageMult·soulMult는 1 이상`);
      okOverride(`kernel.nodes.${n.id}`, n.overrides);
    }
    for (const p of kn.programs) {
      if (!p.name || !p.desc || !(p.cooldown > 0) || !['pulse', 'slow', 'recall'].includes(p.kind)) errors.push(`kernel.programs.${p.id}: name·desc·kind, cooldown > 0`);
      if (!kn.nodes.some((n) => n.program === p.id)) errors.push(`kernel.programs.${p.id}: 여는 노드가 없음`);
    }
    kn.shifts.forEach((sh, i) => {
      if (!(Number.isInteger(sh.reboots) && sh.reboots >= 1) || !sh.name || !sh.desc) errors.push(`kernel.shifts[${i}]: reboots는 1 이상 정수, name·desc 필요`);
      if (i > 0 && sh.reboots < kn.shifts[i - 1]!.reboots) errors.push('kernel.shifts: reboots 오름차순');
      if (sh.bossAffix !== undefined && !(sh.bossAffix > 0 && sh.bossAffix <= 1)) errors.push(`kernel.shifts[${i}]: bossAffix는 0 초과 1 이하`);
      okOverride(`kernel.shifts[${i}]`, sh.overrides);
    });
    const cids = new Set<string>();
    for (const c of kn.contracts) {
      if (cids.has(c.id)) errors.push(`kernel.contracts: ${c.id} 중복`);
      cids.add(c.id);
      if (!c.name || !c.desc || !c.rule?.length || !(Number.isInteger(c.points) && c.points >= 1)) errors.push(`kernel.contracts.${c.id}: name·desc·rule, points는 1 이상 정수`);
      okOverride(`kernel.contracts.${c.id}`, c.rule);
    }
  }
  const inh = file.inheritance;
  if (!inh) errors.push('inheritance가 없음');
  else {
    if (!(inh.depth > 0 && inh.accountMult >= 1)) errors.push('inheritance: depth > 0, accountMult >= 1');
    if (!file.tree.some((n) => n.id === inh.unlock)) errors.push(`inheritance.unlock: 알 수 없는 트리 노드 ${inh.unlock}`);
    // 모든 주력 스킬에 정수 하나 (설계 원칙 6)
    for (const id of file.mainSkills) if (!inh.essences?.[id]) errors.push(`inheritance.essences: ${id}의 정수가 없음`);
    for (const [id, e] of Object.entries(inh.essences ?? {})) {
      if (!data.skills.has(id)) errors.push(`inheritance.essences: 알 수 없는 스킬 ${id}`);
      if (!e.name) errors.push(`inheritance.essences.${id}: name 필요`);
    }
  }
  if (!(file.soul.base > 0 && file.soul.growth >= 1 && file.soul.minDepth >= 1 && file.soul.bonusPerSoul >= 0 && file.soul.bonusPower >= 1)) errors.push('soul: base > 0, growth >= 1, minDepth >= 1, bonusPerSoul >= 0, bonusPower >= 1');
  const p = file.pacing;
  if (!(p.crowdEfficiency > 0 && p.crowdEfficiency <= 1.5 && p.singleEfficiency > 0 && p.singleEfficiency <= 1.5)) errors.push('pacing: 효율은 0 초과 1.5 이하');
  if (!(p.killCap > 0)) errors.push('pacing.killCap은 0보다 커야 함');
  for (const [id, v] of Object.entries(p.skillSweep ?? {})) if (!file.mainSkills.includes(id) || !(v > 0)) errors.push(`pacing.skillSweep.${id}: 주력 스킬의 0보다 큰 값이어야 함`);
  if (!data.raw.scenarios.scenarios.some((s) => s.id === p.sweepScenario)) errors.push(`pacing.sweepScenario: 알 수 없는 상황 ${p.sweepScenario} (data/scenarios.json)`);
  if (!(p.comboEfficiency >= 0 && p.comboEfficiency <= 1)) errors.push('pacing.comboEfficiency는 0~1');
  if (!(file.gate.kiKills >= 0)) errors.push('gate.kiKills는 0 이상');
  return errors;
}
