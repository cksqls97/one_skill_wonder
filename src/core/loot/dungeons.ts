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
  /** 처치 드랍(잡몹·정예)은 한 판에 이만큼까지 (많이 베어도 쉬운 난이도가 가장 좋은 파밍이 되지 않게) */
  maxKillDrops: number;
  /** 정예: 나올 때마다 chance 확률. 체력·크기(공격 범위도)·공격 피해 배율, 처치 드랍 확률 */
  elite: { chance: number; hpScale: number; sizeScale: number; damageScale: number; dropChance: number; name: string };
  /** 끝날 때 상자: 완료(처치 수 ≥ chestThresholds[0])면 baseRolls + 난이도 bonusRolls, 넘은 구간마다 +1 */
  baseRolls: number;
  chestThresholds: number[];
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
  phases: DuelPhaseDef[];
  /** 처치하면 받는 아이템 수 (+ 난이도 bonusRolls) */
  clearRolls: number;
  /** 처치 뒤 보상 카드 수 (1장을 고름) */
  cards: number;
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
}

export type DungeonDef = {
  id: string;
  name: string;
  description: string;
  /** 위에서부터 처음 맞는 규칙 하나만 적용 */
  loot: LootRule[];
} & ({ kind: 'sweep'; sweep: SweepDef } | { kind: 'duel'; duel: DuelDef });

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
}

export interface LootConfig {
  /** 소탕전 잡몹 하나가 죽을 때 아이템이 나올 확률 (정예는 sweep.elite.dropChance) */
  killChance: number;
  defaultWeight: number;
  /** 목표 세팅 중 아직 없는 아이템의 가중치 배율 (목표 드랍 보정) */
  targetBoost: number;
  /** 이미 가진 아이템이 또 나오면 바뀌는 조각 수 (장비 그룹별) */
  duplicateShards: Record<string, number>;
  /** 조각으로 아이템과 바꾸는 비용 (장비 그룹별) */
  exchangeCost: Record<string, number>;
}

export interface DungeonsFile {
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

/** 던전에서 아이템이 나올 가중치 (처음 맞는 규칙, 없으면 기본값) */
export function itemWeight(data: GameData, file: DungeonsFile, dungeon: DungeonDef, item: ItemDef): number {
  return dungeon.loot.find((r) => ruleMatches(data, r, item))?.weight ?? file.loot.defaultWeight;
}

/**
 * 아이템 하나를 가중치대로 뽑음. rng는 [0, 1).
 * boosted: 목표 세팅 중 아직 없는 아이템 (가중치 × loot.targetBoost)
 */
export function rollItem(data: GameData, file: DungeonsFile, dungeon: DungeonDef, rng: () => number, boosted?: ReadonlySet<string>): string {
  const items = [...data.items.values()];
  const weights = items.map((i) => itemWeight(data, file, dungeon, i) * (boosted?.has(i.id) ? file.loot.targetBoost : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!.id;
  }
  return items[items.length - 1]!.id;
}

/** 소탕전 상자 아이템 수 (처치 수에 따라). 첫 구간을 못 넘으면 0 (완료 아님) */
export function sweepChestRolls(sweep: SweepDef, difficulty: DifficultyDef, kills: number): number {
  const passed = sweep.chestThresholds.filter((t) => kills >= t).length;
  return passed === 0 ? 0 : sweep.baseRolls + difficulty.bonusRolls + passed;
}

/** 결투 완료 보상 아이템 수 (보상 카드 제외) */
export function duelClearRolls(duel: DuelDef, difficulty: DifficultyDef): number {
  return duel.clearRolls + difficulty.bonusRolls;
}

/** 던전의 상황: 소탕전은 군집(crowd), 결투는 보스전(single) — 자동 로테이션 우선순위와 이론 DPS 기준 */
export function dungeonScenario(dungeon: DungeonDef): 'single' | 'crowd' {
  return dungeon.kind === 'duel' ? 'single' : 'crowd';
}

function checkEnemy(errors: string[], at: string, g: DungeonEnemyDef, enemyKinds: string[]): void {
  if (!(g.hp > 0)) errors.push(`${at}: hp는 0보다 커야 함`);
  if (!(g.radius > 0)) errors.push(`${at}: radius는 0보다 커야 함`);
  if (!(g.stopDistance >= 0)) errors.push(`${at}: stopDistance는 0 이상`);
  if (!enemyKinds.includes(g.sprite)) errors.push(`${at}: 알 수 없는 적 종류 ${g.sprite}`);
}

export function validateDungeons(data: GameData, file: DungeonsFile, enemyKinds: string[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const groups = [...data.groups.keys()];
  if (file.difficulties.length === 0) errors.push('difficulties가 비어 있음');
  for (const d of file.difficulties) {
    if (ids.has(d.id)) errors.push(`difficulty ${d.id}: ID 중복`);
    ids.add(d.id);
    if (!(d.hpScale > 0)) errors.push(`difficulty ${d.id}: hpScale은 0보다 커야 함`);
    if (!(d.damageScale > 0)) errors.push(`difficulty ${d.id}: damageScale은 0보다 커야 함`);
    if (!(Number.isInteger(d.bonusRolls) && d.bonusRolls >= 0)) errors.push(`difficulty ${d.id}: bonusRolls는 0 이상 정수`);
  }
  const l = file.loot;
  if (!(l.killChance >= 0 && l.killChance <= 1)) errors.push('loot.killChance는 0~1');
  if (!(l.defaultWeight >= 0)) errors.push('loot.defaultWeight는 0 이상');
  if (!(l.targetBoost >= 1)) errors.push('loot.targetBoost는 1 이상');
  for (const g of groups) {
    if (!(Number.isInteger(l.duplicateShards[g]) && l.duplicateShards[g]! > 0)) errors.push(`loot.duplicateShards.${g}: 1 이상 정수 필요`);
    if (!(Number.isInteger(l.exchangeCost[g]) && l.exchangeCost[g]! > 0)) errors.push(`loot.exchangeCost.${g}: 1 이상 정수 필요`);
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
        for (const g of s.groups) {
          checkEnemy(errors, `${at} ${g.name}`, g, enemyKinds);
          if (!(g.weight > 0)) errors.push(`${at} ${g.name}: weight는 0보다 커야 함`);
          if (g.sprite === 'boss') errors.push(`${at} ${g.name}: 소탕전에는 보스가 나오지 않음`);
        }
        const e = s.elite;
        if (!(e.chance >= 0 && e.chance <= 1 && e.dropChance >= 0 && e.dropChance <= 1)) errors.push(`${at}: sweep.elite.chance·dropChance는 0~1`);
        if (!(e.hpScale >= 1 && e.sizeScale > 0 && e.damageScale > 0)) errors.push(`${at}: sweep.elite.hpScale은 1 이상, sizeScale·damageScale은 0보다 커야 함`);
        if (!(Number.isInteger(s.baseRolls) && s.baseRolls >= 0)) errors.push(`${at}: sweep.baseRolls는 0 이상 정수`);
        const t = s.chestThresholds;
        if (!(t.length > 0 && t.every((x, i) => Number.isInteger(x) && x > 0 && (i === 0 || x > t[i - 1]!)))) errors.push(`${at}: sweep.chestThresholds는 커지는 양의 정수 목록`);
      }
    } else if (d.kind === 'duel') {
      const u = d.duel;
      if (!u) errors.push(`${at}: kind duel에는 duel 설정이 필요함`);
      else {
        checkEnemy(errors, `${at} ${u.boss.name}`, u.boss, enemyKinds);
        if (u.boss.sprite !== 'boss') errors.push(`${at}: 결투의 적은 보스(sprite boss)여야 함`);
        if (!u.phases.every((p, i) => p.at > 0 && p.at < 1 && (i === 0 || p.at < u.phases[i - 1]!.at) && p.speedScale > 0 && p.sizeScale > 0 && p.attackRate > 0)) {
          errors.push(`${at}: duel.phases는 at이 1보다 작고 줄어드는 순서, 배율은 0보다 커야 함`);
        }
        if (!(Number.isInteger(u.clearRolls) && u.clearRolls >= 0)) errors.push(`${at}: duel.clearRolls는 0 이상 정수`);
        if (!(Number.isInteger(u.cards) && u.cards >= 1)) errors.push(`${at}: duel.cards는 1 이상 정수`);
      }
    } else {
      errors.push(`${at}: kind는 sweep 또는 duel`);
    }
    for (const r of d.loot) {
      const lat = `${at} loot`;
      if (!(r.weight >= 0)) errors.push(`${lat}: weight는 0 이상`);
      for (const s of r.match.setIds ?? []) if (!data.sets.has(s)) errors.push(`${lat}: 알 수 없는 세트 ${s}`);
      if (r.match.group && !data.groups.has(r.match.group)) errors.push(`${lat}: 알 수 없는 그룹 ${r.match.group}`);
      if (r.match.dir && r.match.dir !== 'a' && r.match.dir !== 'b') errors.push(`${lat}: dir은 a 또는 b`);
    }
    const total = [...data.items.values()].reduce((s, i) => s + itemWeight(data, file, d, i), 0);
    if (!(total > 0)) errors.push(`${at}: 나올 수 있는 아이템이 없음 (가중치 합 0)`);
  }
  return errors;
}
