import type { GameData } from '../data/gameData';
import type { ItemDef } from '../data/types';

/**
 * 던전과 드랍 데이터 (data/dungeons.json). Phaser 없음.
 * 던전은 두 종류: sweep(잡몹만 나오는 시간제 소탕전), duel(보스 하나와 1대1).
 * 적 그룹 형식은 전투 샌드박스(data/sandbox.json modes의 groups)와 같습니다.
 */

export interface EnemyMovementDef {
  orbitSpeed: number;
  reverseEvery: number;
  distances: number[];
  distanceEvery: number;
}

/** 적 하나의 정의 (보통 난이도 기준 체력, 난이도 hpScale을 곱함) */
export interface DungeonEnemyDef {
  name: string;
  hp: number;
  radius: number;
  stopDistance: number;
  /** 적 종류 (data/visuals.json enemies.sprites 키). 'boss'면 보스 (체력바) */
  sprite: string;
  movement?: EnemyMovementDef;
}

/** 소탕전: 시간 안에 몰려오는 잡몹을 얼마나 많이 베느냐 */
export interface SweepDef {
  /** 한 판 길이(초) */
  duration: number;
  /** 새 무리가 나오는 거리 (플레이어 둘레) */
  spawnDistance: number;
  /** 한 번에 나오는 수 */
  packSize: number;
  /** 살아 있는 적이 이보다 적으면 새 무리 */
  refillBelow: number;
  /** 동시에 살아 있을 수 있는 최대 수 */
  maxAlive: number;
  /** 줄어든 뒤 새 무리가 나오기까지(초) */
  delay: number;
  /** 나올 적 종류와 가중치 */
  groups: (DungeonEnemyDef & { weight: number })[];
  /** 단계마다 다른 적 (stageGroups[n-1] = n단계, 없으면 groups) */
  stageGroups?: (DungeonEnemyDef & { weight: number })[][];
  /** 처치 드랍(잡몹·정예)은 한 판에 이만큼까지 (많이 베어도 쉬운 난이도가 가장 좋은 파밍이 되지 않게) */
  maxKillDrops: number;
  /** 정예: 나올 때마다 chance 확률. 체력·크기(공격 범위도)·공격 피해 배율, 처치 드랍 확률 */
  elite: { chance: number; hpScale: number; sizeScale: number; damageScale: number; dropChance: number; name: string };
  /** 끝날 때 상자: 완료(처치 수 ≥ chestThresholds[0])면 baseRolls + 난이도 bonusRolls, 넘은 구간마다 +1 */
  baseRolls: number;
  chestThresholds: number[];
  /** 역할 분담: 상자 구간을 넘을 때마다 받는 조각 (× 그 단계 주 등급의 shardGradeScale). 파밍 세팅으로 모은 조각이 보스 세팅 승급에 쓰임 */
  chestShards: number;
}

/** 체력 단계: 보스 체력 비율이 at 아래로 내려가면 */
export interface DuelPhaseDef {
  at: number;
  name: string;
  /** 이동 속도 배율 */
  speedScale: number;
  /** 화면 크기 배율 (판정과 무관) */
  sizeScale: number;
  /** 공격 빈도 배율 (적의 위협, 공격 쿨타임을 이것으로 나눔) */
  attackRate: number;
}

/** 결투: 보스 하나와 1대1 */
export interface DuelDef {
  boss: DungeonEnemyDef;
  /** 단계마다 다른 보스 (stageBosses[n-1] = n단계, 없으면 boss) */
  stageBosses?: DungeonEnemyDef[];
  phases: DuelPhaseDef[];
  /** 제한 시간(초): 이 안에 보스를 못 쓰러뜨리면 실패 (단계마다 적 체력을 요구 장비에 맞춰 이 시간이 관문이 됨) */
  timeLimit: number;
  /** 처치하면 받는 아이템 수 (+ 난이도 bonusRolls) */
  clearRolls: number;
  /** 처치 뒤 보상 카드 수 (1장을 고름) */
  cards: number;
  /** 역할 분담: 보상 카드 중 이만큼은 crossLoot(반대 세팅 장비) 가중치로 뽑음. 보스 세팅으로 잡은 보스가 파밍 세팅 장비를 줌 */
  crossCards: number;
  crossLoot: LootRule[];
}

/** 드랍 가중치 규칙. match의 조건은 모두 만족해야 함 */
export interface LootRule {
  match: {
    /** 이 세트의 장비 */
    setIds?: string[];
    /** 이 방향의 무기·보조무기 */
    dir?: 'a' | 'b';
    /** 이 장비 그룹 (data/slots.json groups) */
    group?: string;
    /** 세트도 방향도 없는 단일 장비 */
    single?: boolean;
  };
  weight: number;
  /** 이 규칙으로 나온 드랍의 등급 보정 (예: -2 = 반대 세트 장비는 그 던전에서 두 등급 낮게, 0 미만으로는 안 내려감). 없으면 0 */
  gradeOffset?: number;
}

/**
 * 던전 기믹 (개편 5단계). fromStage(1부터) 이상의 단계에서 켜짐. 단계 1~3은 대표 기믹 하나, 4~6·7~9에서 하나씩 더해지게 배치.
 * 소탕전: surge 몰려오는 물결, splitter 분열 정예, transmitter 보호막 송신기
 * 결투: groggy 그로기, phaseShield 단계 보호막(못 깨면 failAttack), drones 강화 드론
 */
export type GimmickDef = { fromStage: number; name: string; description: string } & (
  | {
      type: 'surge';
      /** 판 시작부터 이 시각(초)마다 */
      times: number[];
      /** 한쪽 방향에서 한꺼번에 들어오는 잡몹 수 (동시 최대 수와 무관) */
      count: number;
      /** 잡몹 체력 배율 */
      hpScale: number;
      spawnDistance: number;
    }
  | {
      type: 'splitter';
      /** 정예가 분열 정예일 확률 */
      chance: number;
      /** 쓰러지면 갈라지는 잡몹 수, 체력 배율(그 단계 잡몹 기준), 크기 배율 */
      splits: number;
      hpScale: number;
      sizeScale: number;
    }
  | {
      type: 'transmitter';
      /** 무리마다 송신기가 섞일 확률 */
      chance: number;
      /** 송신기 둘레 radius 안의 잡몹에게 최대 체력 × shieldRatio 보호막을 interval초마다 다시 채움 */
      radius: number;
      shieldRatio: number;
      interval: number;
      /** 송신기 체력 배율 (그 단계 원거리 잡몹 기준) */
      hpScale: number;
    }
  | {
      type: 'groggy';
      /** 보스 최대 체력의 이 비율만큼 깎으면 그로기 */
      gauge: number;
      /** 그로기 시간(초): 움직이지도 공격하지도 않고 받는 피해 × damageTaken */
      duration: number;
      damageTaken: number;
    }
  | {
      type: 'phaseShield';
      /** 체력 단계가 바뀔 때 최대 체력 × shieldRatio 보호막, window초 안에 깨면 바로 그로기 */
      shieldRatio: number;
      window: number;
      /** 못 깨면 보스가 쓰는 공격 (data/sandbox.json threat.specialAttacks의 ID) */
      failAttack: string;
    }
  | {
      type: 'drones';
      /** 보스 체력 비율이 이 아래로 내려가면 */
      at: number;
      count: number;
      /** 드론 하나의 체력 = 보스 최대 체력 × hpRatio */
      hpRatio: number;
      /** 보스 둘레 거리(px)와 도는 속도(라디안/초) */
      radius: number;
      speed: number;
      /** 드론이 하나라도 살아 있는 동안 보스 공격 빈도 배율 */
      attackRate: number;
    }
);

/** 단계 상성: 그 단계에서 약점(weak)·저항(resist)인 스킬 (data/dungeons.json affinity의 배율) */
export interface StageAffinity {
  weak: string[];
  resist: string[];
  /** 왜 그런지 (화면 안내) */
  note?: string;
}

export type DungeonDef = {
  id: string;
  name: string;
  description: string;
  /** 단계마다 상성 (인덱스 = difficulties, 없으면 상성 없음) */
  stageAffinity?: StageAffinity[];
  /** 위에서부터 처음 맞는 규칙 하나만 적용 */
  loot: LootRule[];
  /** 던전 기믹 (없으면 없음) */
  gimmicks?: GimmickDef[];
} & ({ kind: 'sweep'; sweep: SweepDef } | { kind: 'duel'; duel: DuelDef });

/** 단계(난이도)에서 켜지는 기믹 */
export function activeGimmicks(file: DungeonsFile, dungeon: DungeonDef, difficulty: DifficultyDef): GimmickDef[] {
  const stage = file.difficulties.findIndex((d) => d.id === difficulty.id) + 1;
  return (dungeon.gimmicks ?? []).filter((g) => stage >= g.fromStage);
}

export interface DifficultyDef {
  id: string;
  name: string;
  hpScale: number;
  /** 적 공격 피해 배율 (적의 위협) */
  damageScale: number;
  /** 소탕전 상자·결투 완료 보상에 더하는 아이템 수 */
  bonusRolls: number;
  /** 정비소 안내용 권장 전투력 */
  recommendedPower: number;
  /** 드랍 등급 가중치 (인덱스 = data/grades.json 등급 번호, 짧으면 나머지 0) */
  gradeWeights: number[];
}

export interface LootConfig {
  /** 소탕전 잡몹 하나가 죽을 때 아이템이 나올 확률 (정예는 sweep.elite.dropChance) */
  killChance: number;
  defaultWeight: number;
  /** 목표 세팅 중 아직 없거나 그 단계에서 아직 오를 수 있는 아이템의 가중치 배율 (목표 드랍 보정) */
  targetBoost: number;
  /**
   * 목표 드랍 불운 보정 (2026-12-07): 목표 장비가 새로 나오거나 오르지 않은 판이 이어질 때마다 보정 배율 × (1 + step × 판 수), 최대 max배.
   * 오르면 처음으로 (판 수는 진행 저장 targetDry)
   */
  targetPity: { step: number; max: number };
  /** 이미 가진 아이템이 가진 등급 이하로 또 나오면 바뀌는 조각 수 (장비 그룹별, 일반 등급 기준) */
  duplicateShards: Record<string, number>;
  /** 중복 조각 배율 (인덱스 = 나온 등급). 높은 등급 중복일수록 조각이 많음 */
  shardGradeScale: number[];
  /** 조각으로 아이템(일반 등급)과 바꾸는 비용 (장비 그룹별) */
  exchangeCost: Record<string, number>;
  /** 승급 비용: promoteCost[g] = g등급 → g+1등급 조각 수 (방어구·장신구 기준), 그룹 배율 promoteGroupScale */
  promoteCost: number[];
  promoteGroupScale: Record<string, number>;
  /**
   * 공명: 짝 장비(같은 스킬·부위의 a/b 무기·보조무기, setPairs로 묶인 세트의 같은 부위)는 한쪽이 g등급이 되면
   * 가진 다른 쪽이 최소 g - gap 등급 (보스 세팅과 파밍 세팅이 서로 키워 줌).
   * 상한: 짝이 있는 장비는 capFrom 등급 위로는 가진 짝의 가장 높은 등급 + capGap까지만 (capGap < gap이라 한쪽만 키우면 capFrom에서 멈춤)
   */
  resonance: { gap: number; setPairs: [string, string][]; capFrom: number; capGap: number };
  /** 단계 관문: 단계를 깨려면 장착 장비 평균 등급이 (드랍 상한 등급 - gateOffset) 이상 필요 (0.5 = 상한 등급 절반 + 한 등급 아래 절반). 첫 단계는 요구 없음 */
  gateOffset: number;
  /** 드랍 최소 등급 (일반 장비·모듈은 처음에 모두 지급하므로 1 = 고급부터, 반대 세트 장비의 등급 낮춤도 이 아래로는 안 내려감) */
  minGrade?: number;
  /** 완료한 판마다 모듈 중에서 따로 뽑는 수 (소탕전 상자·결투 완료 보상에 더함, 세트·무기 드랍 몫과 별개). 모듈은 같은 확률, 등급은 단계 비율 */
  moduleRolls: number;
}

/** 정비소 던전 카드의 예상 클리어 보정 (자동 플레이 실측) */
export interface EstimateConfig {
  duelEfficiency: number;
  sweepEfficiency: number;
  comfortable: number;
}

export interface DungeonsFile {
  /** 단계 숙련 목표: 결투 duelTime초 안 처치, 소탕전 마지막 상자 구간. 처음 한 번 조각 보상 */
  mastery: { duelTime: number; shardScale: number };
  /** 단계 상성 배율 */
  affinity: { weak: number; resist: number };
  estimate: EstimateConfig;
  difficulties: DifficultyDef[];
  loot: LootConfig;
  dungeons: DungeonDef[];
}

/** 아이템의 장비 그룹 (부위 → 그룹) */
export function itemGroup(data: GameData, item: ItemDef): string {
  return data.slots.find((s) => s.slotType === item.slotType)?.group ?? '';
}

function ruleMatches(data: GameData, rule: LootRule, item: ItemDef): boolean {
  const m = rule.match;
  if (m.setIds && !(item.setId && m.setIds.includes(item.setId))) return false;
  if (m.dir && item.direction?.dir !== m.dir) return false;
  if (m.group && itemGroup(data, item) !== m.group) return false;
  if (m.single !== undefined && m.single !== (!item.setId && !item.direction)) return false;
  return true;
}

/** 규칙 목록에서 아이템이 나올 가중치 (처음 맞는 규칙, 없으면 기본값) */
function ruleWeight(data: GameData, file: DungeonsFile, rules: LootRule[], item: ItemDef): number {
  return rules.find((r) => ruleMatches(data, r, item))?.weight ?? file.loot.defaultWeight;
}

/** 드랍 등급 보정 (처음 맞는 규칙의 gradeOffset, 없으면 0) */
export function itemGradeOffset(data: GameData, rules: LootRule[], item: ItemDef): number {
  return rules.find((r) => ruleMatches(data, r, item))?.gradeOffset ?? 0;
}

/**
 * 드랍 하나: 아이템을 가중치대로 뽑고(rollItem), 등급을 단계 비율대로 굴린 뒤(rollGrade) 규칙의 gradeOffset을 더함.
 * rules를 주면 던전 규칙 대신 그 규칙 (결투 crossLoot)
 */
export function rollDrop(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef,
  difficulty: DifficultyDef,
  rng: () => number,
  boosted?: ReadonlySet<string>,
  rules: LootRule[] = dungeon.loot,
): Drop {
  const itemId = rollItem(data, file, dungeon, rng, boosted, rules);
  const offset = itemGradeOffset(data, rules, data.items.get(itemId)!);
  return { itemId, grade: Math.max(file.loot.minGrade ?? 0, rollGrade(difficulty, rng) + offset) };
}

/** 던전에서 아이템이 나올 가중치 (처음 맞는 규칙, 없으면 기본값) */
export function itemWeight(data: GameData, file: DungeonsFile, dungeon: DungeonDef, item: ItemDef): number {
  return ruleWeight(data, file, dungeon.loot, item);
}

/**
 * 아이템 하나를 가중치대로 뽑음. rng는 [0, 1).
 * boosted: 목표 세팅 중 아직 없는 아이템 (가중치 × loot.targetBoost). rules를 주면 던전 규칙 대신 그 규칙 (결투 crossLoot)
 */
export function rollItem(data: GameData, file: DungeonsFile, dungeon: DungeonDef, rng: () => number, boosted?: ReadonlySet<string>, rules: LootRule[] = dungeon.loot): string {
  const items = [...data.items.values()];
  const weights = items.map((i) => ruleWeight(data, file, rules, i) * (boosted?.has(i.id) ? file.loot.targetBoost : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!.id;
  }
  return items[items.length - 1]!.id;
}

/** 드랍 등급을 난이도의 gradeWeights대로 뽑음 */
export function rollGrade(difficulty: DifficultyDef, rng: () => number): number {
  const w = difficulty.gradeWeights;
  const total = w.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < w.length; i++) {
    r -= w[i]!;
    if (r < 0) return i;
  }
  return Math.max(0, w.length - 1);
}

/** 드랍 하나 (아이템과 등급) */
export interface Drop {
  itemId: string;
  grade: number;
}

/** 소탕전 상자 아이템 수 (처치 수에 따라). 첫 구간을 못 넘으면 0 (완료 아님) */
export function sweepChestRolls(sweep: SweepDef, difficulty: DifficultyDef, kills: number): number {
  const passed = sweep.chestThresholds.filter((t) => kills >= t).length;
  return passed === 0 ? 0 : sweep.baseRolls + difficulty.bonusRolls + passed;
}

/** 모듈 하나를 뽑음 (모든 모듈 같은 확률, 등급은 단계 비율). 모듈이 없으면 null */
export function rollModule(data: GameData, difficulty: DifficultyDef, rng: () => number, minGrade = 0): Drop | null {
  const modules = [...data.items.values()].filter((i) => i.module);
  if (modules.length === 0) return null;
  const item = modules[Math.min(modules.length - 1, Math.floor(rng() * modules.length))]!;
  return { itemId: item.id, grade: Math.max(minGrade, rollGrade(difficulty, rng)) };
}

/** 단계의 드랍 상한 등급 (gradeWeights에서 0보다 큰 마지막 등급) */
export function capGrade(difficulty: DifficultyDef): number {
  const w = difficulty.gradeWeights;
  for (let i = w.length - 1; i >= 0; i--) if (w[i]! > 0) return i;
  return 0;
}

/** 단계를 깨는 데 필요한 장착 장비 평균 등급 (첫 단계는 0) */
export function requiredGrade(file: DungeonsFile, difficulty: DifficultyDef): number {
  if (file.difficulties[0]?.id === difficulty.id) return 0;
  return Math.max(0, capGrade(difficulty) - file.loot.gateOffset);
}

/** 단계에서 주로 나오는 등급 (gradeWeights가 가장 큰 등급) */
export function mainGrade(difficulty: DifficultyDef): number {
  return difficulty.gradeWeights.indexOf(Math.max(...difficulty.gradeWeights));
}

/** 소탕전 상자 조각 (역할 분담): 넘은 구간 수 × chestShards × 주 등급 조각 배율 */
export function sweepChestShards(file: DungeonsFile, sweep: SweepDef, difficulty: DifficultyDef, kills: number): number {
  const passed = sweep.chestThresholds.filter((t) => kills >= t).length;
  return Math.round(passed * sweep.chestShards * (file.loot.shardGradeScale[mainGrade(difficulty)] ?? 1));
}

/** 결투 보상 카드: 앞의 cards - crossCards장은 던전 드랍, 뒤의 crossCards장은 반대 세팅 장비(crossLoot) */
export function rollDuelCards(data: GameData, file: DungeonsFile, dungeon: DungeonDef & { kind: 'duel' }, difficulty: DifficultyDef, rng: () => number, boosted?: ReadonlySet<string>): Drop[] {
  const u = dungeon.duel;
  return Array.from({ length: u.cards }, (_, i) => rollDrop(data, file, dungeon, difficulty, rng, boosted, i >= u.cards - u.crossCards ? u.crossLoot : dungeon.loot));
}

/** 결투 완료 보상 아이템 수 (보상 카드 제외) */
export function duelClearRolls(duel: DuelDef, difficulty: DifficultyDef): number {
  return duel.clearRolls + difficulty.bonusRolls;
}

/** 던전의 상황: 소탕전은 군집(crowd), 결투는 보스전(single) — 자동 로테이션 우선순위와 이론 DPS 기준 */
export function dungeonScenario(dungeon: DungeonDef): 'single' | 'crowd' {
  return dungeon.kind === 'duel' ? 'single' : 'crowd';
}

/** 그 단계의 소탕전 잡몹 무리 */
export function sweepGroups(file: DungeonsFile, s: SweepDef, difficulty: DifficultyDef): SweepDef['groups'] {
  const i = file.difficulties.findIndex((d) => d.id === difficulty.id);
  return s.stageGroups?.[i] ?? s.groups;
}

/** 예상 클리어: 결투는 걸리는 시간(초), 소탕전은 처치 수. level: 여유·빠듯·무리 */
export type ClearEstimate =
  | { kind: 'duel'; seconds: number; limit: number; level: 'easy' | 'tight' | 'hard' }
  | { kind: 'sweep'; kills: number; need: number; max: number; level: 'easy' | 'tight' | 'hard' };

/** 장착 장비의 이론 DPS(보스전 single, 군집 crowd)로 그 단계의 예상 클리어 (실측 효율 보정, data/dungeons.json estimate) */
export function estimateClear(file: DungeonsFile, dungeon: DungeonDef, difficulty: DifficultyDef, dps: { single: number; crowd: number }): ClearEstimate {
  const e = file.estimate;
  if (dungeon.kind === 'duel') {
    const hp = duelBoss(file, dungeon.duel, difficulty).hp * difficulty.hpScale;
    const seconds = dps.single > 0 ? hp / (dps.single * e.duelEfficiency) : Infinity;
    const limit = dungeon.duel.timeLimit;
    return { kind: 'duel', seconds, limit, level: seconds <= limit * e.comfortable ? 'easy' : seconds <= limit ? 'tight' : 'hard' };
  }
  const s = dungeon.sweep;
  const groups = sweepGroups(file, s, difficulty);
  const weight = groups.reduce((a, g) => a + g.weight, 0);
  const mobHp = (groups.reduce((a, g) => a + g.hp * g.weight, 0) / weight) * difficulty.hpScale;
  const need = s.chestThresholds[0]!;
  const max = s.chestThresholds[s.chestThresholds.length - 1]!;
  const kills = Math.min(max, (dps.crowd / mobHp) * e.sweepEfficiency * s.duration);
  return { kind: 'sweep', kills, need, max, level: kills >= need / e.comfortable ? 'easy' : kills >= need ? 'tight' : 'hard' };
}

/** 단계 숙련 목표: 결투는 처치 시간(초) 이하, 소탕전은 처치 수 이상 */
export type MasteryGoal = { kind: 'duel'; time: number } | { kind: 'sweep'; kills: number };

export function masteryGoal(file: DungeonsFile, dungeon: DungeonDef): MasteryGoal {
  if (dungeon.kind === 'duel') return { kind: 'duel', time: file.mastery.duelTime };
  const t = dungeon.sweep.chestThresholds;
  return { kind: 'sweep', kills: t[t.length - 1]! };
}

/** 기록(최단 시간·최다 처치)이 숙련 목표를 넘었는지 (기록 없음 = 아님) */
export function masteryMet(file: DungeonsFile, dungeon: DungeonDef, record?: { bestTime: number; bestKills?: number }): boolean {
  if (!record) return false;
  const g = masteryGoal(file, dungeon);
  return g.kind === 'duel' ? record.bestTime <= g.time : (record.bestKills ?? 0) >= g.kills;
}

/** 숙련 보상 조각: 그 단계 상한 등급으로 올리는 승급 비용 × shardScale */
export function masteryReward(file: DungeonsFile, difficulty: DifficultyDef): number {
  const cost = file.loot.promoteCost[Math.max(0, capGrade(difficulty) - 1)] ?? 0;
  return Math.round(cost * file.mastery.shardScale);
}

/** 그 단계의 상성 (없으면 빈 약점·저항) */
export function stageAffinity(file: DungeonsFile, dungeon: DungeonDef, difficulty: DifficultyDef): StageAffinity {
  const i = file.difficulties.findIndex((d) => d.id === difficulty.id);
  return dungeon.stageAffinity?.[i] ?? { weak: [], resist: [] };
}

/** 그 단계의 스킬별 피해 배율 (약점 weak, 저항 resist, 나머지는 없음 = 1) */
export function stageAffinityScale(file: DungeonsFile, dungeon: DungeonDef, difficulty: DifficultyDef): Record<string, number> {
  const a = stageAffinity(file, dungeon, difficulty);
  return { ...Object.fromEntries(a.weak.map((id) => [id, file.affinity.weak])), ...Object.fromEntries(a.resist.map((id) => [id, file.affinity.resist])) };
}

/** 로테이션의 스킬별 DPS에 상성 배율을 곱한 합 */
export function affinityDps(usage: { skillId: string; dps: number }[], scale: Record<string, number>): number {
  return usage.reduce((a, u) => a + u.dps * (scale[u.skillId] ?? 1), 0);
}

/** 그 단계의 결투 보스 */
export function duelBoss(file: DungeonsFile, u: DuelDef, difficulty: DifficultyDef): DungeonEnemyDef {
  const i = file.difficulties.findIndex((d) => d.id === difficulty.id);
  return u.stageBosses?.[i] ?? u.boss;
}

function checkEnemy(errors: string[], at: string, g: DungeonEnemyDef, enemyKinds: string[]): void {
  if (!(g.hp > 0)) errors.push(`${at}: hp는 0보다 커야 함`);
  if (!(g.radius > 0)) errors.push(`${at}: radius는 0보다 커야 함`);
  if (!(g.stopDistance >= 0)) errors.push(`${at}: stopDistance는 0 이상`);
  if (!enemyKinds.includes(g.sprite)) errors.push(`${at}: 알 수 없는 적 종류 ${g.sprite}`);
}

/** enemyKinds: 적 종류 ID 목록, bossKinds: 그중 보스 */
export function validateDungeons(data: GameData, file: DungeonsFile, enemyKinds: string[], bossKinds: string[] = ['boss']): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const groups = [...data.groups.keys()];
  const gradeCount = data.raw.grades.grades.length;
  const l0 = file.loot;
  if (file.difficulties.length === 0) errors.push('difficulties가 비어 있음');
  if (!file.mastery || !(file.mastery.duelTime > 0 && file.mastery.shardScale >= 0)) errors.push('mastery: duelTime > 0, shardScale 0 이상');
  const aff = file.affinity;
  if (!aff || !(aff.weak > 1 && aff.resist > 0 && aff.resist < 1 && Math.abs(aff.weak * aff.resist - 1) < 0.01)) errors.push('affinity: weak > 1, resist < 1, weak × resist = 1 (8단계 손익 0)');
  for (const d of file.dungeons) {
    if (!d.stageAffinity) continue;
    if (d.stageAffinity.length !== file.difficulties.length) errors.push(`${d.id}: stageAffinity는 단계 수(${file.difficulties.length})만큼`);
    const weak = new Map<string, number>();
    const resist = new Map<string, number>();
    d.stageAffinity.forEach((a, i) => {
      for (const id of [...a.weak, ...a.resist]) if (!data.skills.has(id)) errors.push(`${d.id} 단계 ${i + 1} 상성: 알 수 없는 스킬 ${id}`);
      if (a.weak.some((id) => a.resist.includes(id))) errors.push(`${d.id} 단계 ${i + 1} 상성: 약점과 저항이 겹침`);
      for (const id of a.weak) weak.set(id, (weak.get(id) ?? 0) + 1);
      for (const id of a.resist) resist.set(id, (resist.get(id) ?? 0) + 1);
    });
    // 완성 세팅의 주력 스킬마다 약점 수 = 저항 수, 모두 같은 수 (지배적인 스킬이 없게)
    const mains = [...new Set(data.raw.balance.skills.map((s) => s.skillId))];
    const counts = mains.map((id) => [weak.get(id) ?? 0, resist.get(id) ?? 0] as const);
    if (counts.some(([w, r]) => w !== r || w !== counts[0]![0])) errors.push(`${d.id} stageAffinity: 스킬마다 약점·저항 단계 수가 같아야 함 (${mains.map((id, k) => `${id} ${counts[k]![0]}/${counts[k]![1]}`).join(', ')})`);
  }
  const est = file.estimate;
  if (!est || !(est.duelEfficiency > 0 && est.sweepEfficiency > 0 && est.comfortable > 0 && est.comfortable <= 1)) errors.push('estimate: 효율은 0보다 크고 comfortable은 0~1');
  for (const d of file.difficulties) {
    if (ids.has(d.id)) errors.push(`difficulty ${d.id}: ID 중복`);
    ids.add(d.id);
    if (!(d.hpScale > 0)) errors.push(`difficulty ${d.id}: hpScale은 0보다 커야 함`);
    if (!(d.damageScale > 0)) errors.push(`difficulty ${d.id}: damageScale은 0보다 커야 함`);
    if (!(Number.isInteger(d.bonusRolls) && d.bonusRolls >= 0)) errors.push(`difficulty ${d.id}: bonusRolls는 0 이상 정수`);
    const gw = d.gradeWeights;
    if (!(Array.isArray(gw) && gw.length >= 1 && gw.length <= gradeCount && gw.every((x) => x >= 0) && gw.some((x) => x > 0))) {
      errors.push(`difficulty ${d.id}: gradeWeights는 등급 수(${gradeCount}) 이하 길이의 0 이상 숫자 목록 (합 > 0)`);
    }
  }
  if (!(l0.shardGradeScale.length === gradeCount && l0.shardGradeScale.every((x) => x >= 1))) errors.push(`loot.shardGradeScale: 등급마다(${gradeCount}개) 1 이상`);
  if (!(l0.promoteCost.length === gradeCount - 1 && l0.promoteCost.every((x) => Number.isInteger(x) && x > 0))) errors.push(`loot.promoteCost: 등급 사이마다(${gradeCount - 1}개) 1 이상 정수`);
  for (const g of groups) if (!(l0.promoteGroupScale[g]! > 0)) errors.push(`loot.promoteGroupScale.${g}: 0보다 커야 함`);
  const l = file.loot;
  if (!(l.killChance >= 0 && l.killChance <= 1)) errors.push('loot.killChance는 0~1');
  if (!(l.defaultWeight >= 0)) errors.push('loot.defaultWeight는 0 이상');
  if (!(l.targetBoost >= 1)) errors.push('loot.targetBoost는 1 이상');
  if (!(l.targetPity && l.targetPity.step >= 0 && l.targetPity.max >= 1)) errors.push('loot.targetPity: step 0 이상, max 1 이상');
  if (!(Number.isInteger(l.moduleRolls) && l.moduleRolls >= 0)) errors.push('loot.moduleRolls는 0 이상 정수');
  if (!(l.gateOffset >= 0 && l.gateOffset <= 1)) errors.push('loot.gateOffset은 0~1');
  if (l.minGrade !== undefined && !(Number.isInteger(l.minGrade) && l.minGrade >= 0 && l.minGrade < gradeCount)) errors.push('loot.minGrade는 등급 범위 안 정수');
  for (const d of file.difficulties) if ((l.minGrade ?? 0) > 0 && d.gradeWeights.slice(0, l.minGrade).some((w) => w > 0)) errors.push(`${d.id}: gradeWeights에 minGrade 아래 등급 비율이 있음 (그 등급은 처음에 모두 지급)`);
  for (const g of groups) {
    if (!(Number.isInteger(l.duplicateShards[g]) && l.duplicateShards[g]! > 0)) errors.push(`loot.duplicateShards.${g}: 1 이상 정수 필요`);
    if (!(Number.isInteger(l.exchangeCost[g]) && l.exchangeCost[g]! > 0)) errors.push(`loot.exchangeCost.${g}: 1 이상 정수 필요`);
    // 분해 조각(= 가장 높은 등급 중복)이 교환 비용 이상이면 분해 → 교환(공명으로 등급 회복)으로 조각을 불릴 수 있음
    if (Math.round(l.duplicateShards[g]! * Math.max(...l.shardGradeScale)) >= l.exchangeCost[g]!) errors.push(`loot.${g}: 가장 높은 등급 중복 조각은 교환 비용보다 적어야 함 (분해 반복 방지)`);
  }
  const r = l.resonance;
  if (!(r && Number.isInteger(r.gap) && r.gap >= 1)) errors.push('loot.resonance.gap: 1 이상 정수');
  if (!(r && Number.isInteger(r.capFrom) && r.capFrom >= 0 && r.capFrom < gradeCount - 1)) errors.push(`loot.resonance.capFrom: 0 ~ ${gradeCount - 2} 정수 (그 위 등급이 있어야 함)`);
  // capGap ≥ gap이면 공명이 상한을 계속 풀어 줘 한쪽만 키워도 끝까지 감
  if (!(r && Number.isInteger(r.capGap) && r.capGap >= 1 && r.capGap < r.gap)) errors.push('loot.resonance.capGap: 1 이상, gap 미만 정수');
  for (const p of r?.setPairs ?? []) {
    if (!(Array.isArray(p) && p.length === 2 && p.every((s) => data.sets.has(s)) && p[0] !== p[1])) errors.push(`loot.resonance.setPairs: 서로 다른 세트 2개 (${JSON.stringify(p)})`);
  }
  if (file.dungeons.length === 0) errors.push('dungeons가 비어 있음');
  for (const d of file.dungeons) {
    const at = `dungeon ${d.id}`;
    if (ids.has(d.id)) errors.push(`${at}: ID 중복`);
    ids.add(d.id);
    if (d.kind === 'sweep') {
      const s = d.sweep;
      if (!s) errors.push(`${at}: kind sweep에는 sweep 설정이 필요함`);
      else {
        if (!(s.duration > 0)) errors.push(`${at}: sweep.duration은 0보다 커야 함`);
        if (!(s.spawnDistance > 0)) errors.push(`${at}: sweep.spawnDistance는 0보다 커야 함`);
        if (!(Number.isInteger(s.packSize) && s.packSize > 0)) errors.push(`${at}: sweep.packSize는 1 이상 정수`);
        if (!(Number.isInteger(s.maxAlive) && s.maxAlive >= s.packSize)) errors.push(`${at}: sweep.maxAlive는 packSize 이상 정수`);
        if (!(Number.isInteger(s.refillBelow) && s.refillBelow >= 1 && s.refillBelow <= s.maxAlive)) errors.push(`${at}: sweep.refillBelow는 1~maxAlive 정수`);
        if (!(s.delay >= 0)) errors.push(`${at}: sweep.delay는 0 이상`);
        if (!(Number.isInteger(s.maxKillDrops) && s.maxKillDrops >= 0)) errors.push(`${at}: sweep.maxKillDrops는 0 이상 정수`);
        if (s.groups.length === 0) errors.push(`${at}: sweep.groups가 비어 있음`);
        if (s.stageGroups && s.stageGroups.length > file.difficulties.length) errors.push(`${at}: sweep.stageGroups가 단계 수보다 많음`);
        for (const g of [s.groups, ...(s.stageGroups ?? [])].flat()) {
          checkEnemy(errors, `${at} ${g.name}`, g, enemyKinds);
          if (!(g.weight > 0)) errors.push(`${at} ${g.name}: weight는 0보다 커야 함`);
          if (bossKinds.includes(g.sprite)) errors.push(`${at} ${g.name}: 소탕전에는 보스가 나오지 않음`);
        }
        for (const [i, st] of (s.stageGroups ?? []).entries()) if (st.length === 0) errors.push(`${at}: sweep.stageGroups[${i}]가 비어 있음`);
        const e = s.elite;
        if (!(e.chance >= 0 && e.chance <= 1 && e.dropChance >= 0 && e.dropChance <= 1)) errors.push(`${at}: sweep.elite.chance·dropChance는 0~1`);
        if (!(e.hpScale >= 1 && e.sizeScale > 0 && e.damageScale > 0)) errors.push(`${at}: sweep.elite.hpScale은 1 이상, sizeScale·damageScale은 0보다 커야 함`);
        if (!(Number.isInteger(s.baseRolls) && s.baseRolls >= 0)) errors.push(`${at}: sweep.baseRolls는 0 이상 정수`);
        const t = s.chestThresholds;
        if (!(t.length > 0 && t.every((x, i) => Number.isInteger(x) && x > 0 && (i === 0 || x > t[i - 1]!)))) errors.push(`${at}: sweep.chestThresholds는 커지는 양의 정수 목록`);
        if (!(typeof s.chestShards === 'number' && s.chestShards >= 0)) errors.push(`${at}: sweep.chestShards는 0 이상`);
      }
    } else if (d.kind === 'duel') {
      const u = d.duel;
      if (!u) errors.push(`${at}: kind duel에는 duel 설정이 필요함`);
      else {
        if (u.stageBosses && u.stageBosses.length > file.difficulties.length) errors.push(`${at}: duel.stageBosses가 단계 수보다 많음`);
        for (const b of [u.boss, ...(u.stageBosses ?? [])]) {
          checkEnemy(errors, `${at} ${b.name}`, b, enemyKinds);
          if (!bossKinds.includes(b.sprite)) errors.push(`${at} ${b.name}: 결투의 적은 보스(enemies.json boss)여야 함`);
        }
        if (!u.phases.every((p, i) => p.at > 0 && p.at < 1 && (i === 0 || p.at < u.phases[i - 1]!.at) && p.speedScale > 0 && p.sizeScale > 0 && p.attackRate > 0)) {
          errors.push(`${at}: duel.phases는 at이 1보다 작고 줄어드는 순서, 배율은 0보다 커야 함`);
        }
        if (!(Number.isInteger(u.clearRolls) && u.clearRolls >= 0)) errors.push(`${at}: duel.clearRolls는 0 이상 정수`);
        if (!(u.timeLimit > 0)) errors.push(`${at}: duel.timeLimit은 0보다 커야 함`);
        if (!(Number.isInteger(u.cards) && u.cards >= 1)) errors.push(`${at}: duel.cards는 1 이상 정수`);
        if (!(Number.isInteger(u.crossCards) && u.crossCards >= 0 && u.crossCards < u.cards)) errors.push(`${at}: duel.crossCards는 0 이상 cards 미만 정수`);
        if (!Array.isArray(u.crossLoot)) errors.push(`${at}: duel.crossLoot 규칙 목록 필요`);
        for (const r of u.crossLoot ?? []) {
          if (!(r.weight >= 0)) errors.push(`${at} crossLoot: weight는 0 이상`);
          if (r.gradeOffset !== undefined && !(Number.isInteger(r.gradeOffset) && r.gradeOffset <= 0)) errors.push(`${at} crossLoot: gradeOffset은 0 이하 정수`);
          for (const s of r.match.setIds ?? []) if (!data.sets.has(s)) errors.push(`${at} crossLoot: 알 수 없는 세트 ${s}`);
        }
      }
    } else {
      errors.push(`${at}: kind는 sweep 또는 duel`);
    }
    const SWEEP_GIMMICKS = ['surge', 'splitter', 'transmitter'];
    const DUEL_GIMMICKS = ['groggy', 'phaseShield', 'drones'];
    const pos = (v: unknown) => typeof v === 'number' && v > 0;
    for (const g of d.gimmicks ?? []) {
      const gat = `${at} gimmick ${g.type}`;
      if (!(Number.isInteger(g.fromStage) && g.fromStage >= 1 && g.fromStage <= file.difficulties.length)) errors.push(`${gat}: fromStage는 1~${file.difficulties.length} 정수`);
      if (!g.name || !g.description) errors.push(`${gat}: name·description 필요`);
      if (!(d.kind === 'sweep' ? SWEEP_GIMMICKS : DUEL_GIMMICKS).includes(g.type)) errors.push(`${gat}: ${d.kind} 던전에 쓸 수 없는 기믹`);
      if (g.type === 'surge' && !(g.times.length > 0 && g.times.every(pos) && Number.isInteger(g.count) && g.count > 0 && pos(g.hpScale) && pos(g.spawnDistance))) errors.push(`${gat}: times·count·hpScale·spawnDistance > 0`);
      if (g.type === 'splitter' && !(g.chance >= 0 && g.chance <= 1 && Number.isInteger(g.splits) && g.splits > 0 && pos(g.hpScale) && pos(g.sizeScale))) errors.push(`${gat}: chance 0~1, splits·hpScale·sizeScale > 0`);
      if (g.type === 'transmitter' && !(g.chance >= 0 && g.chance <= 1 && pos(g.radius) && pos(g.shieldRatio) && pos(g.interval) && pos(g.hpScale))) errors.push(`${gat}: chance 0~1, radius·shieldRatio·interval·hpScale > 0`);
      if (g.type === 'groggy' && !(g.gauge > 0 && g.gauge < 1 && pos(g.duration) && g.damageTaken >= 1)) errors.push(`${gat}: gauge 0~1, duration > 0, damageTaken >= 1`);
      if (g.type === 'phaseShield' && !(g.shieldRatio > 0 && g.shieldRatio < 1 && pos(g.window) && typeof g.failAttack === 'string')) errors.push(`${gat}: shieldRatio 0~1, window > 0, failAttack ID`);
      if (g.type === 'drones' && !(g.at > 0 && g.at < 1 && Number.isInteger(g.count) && g.count > 0 && pos(g.hpRatio) && pos(g.radius) && pos(g.speed) && g.attackRate >= 1)) errors.push(`${gat}: at 0~1, count·hpRatio·radius·speed > 0, attackRate >= 1`);
    }
    for (const r of d.loot) {
      const lat = `${at} loot`;
      if (!(r.weight >= 0)) errors.push(`${lat}: weight는 0 이상`);
      if (r.gradeOffset !== undefined && !(Number.isInteger(r.gradeOffset) && r.gradeOffset <= 0)) errors.push(`${lat}: gradeOffset은 0 이하 정수`);
      for (const s of r.match.setIds ?? []) if (!data.sets.has(s)) errors.push(`${lat}: 알 수 없는 세트 ${s}`);
      if (r.match.group && !data.groups.has(r.match.group)) errors.push(`${lat}: 알 수 없는 그룹 ${r.match.group}`);
      if (r.match.dir && r.match.dir !== 'a' && r.match.dir !== 'b') errors.push(`${lat}: dir은 a 또는 b`);
    }
    const total = [...data.items.values()].reduce((s, i) => s + itemWeight(data, file, d, i), 0);
    if (!(total > 0)) errors.push(`${at}: 나올 수 있는 아이템이 없음 (가중치 합 0)`);
  }
  return errors;
}
