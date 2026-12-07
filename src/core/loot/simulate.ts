import type { GameData } from '../data/gameData';
import { exchangeCost, exchangeItem, grantItem, newProgress, ownedGrade, promoteCost, promoteItem, recordTargetRun, startingProgress, targetPityScale, type ProgressState } from '../progress/progress';
import { capGrade, duelClearRolls, requiredGrade, rollDrop, rollDuelCards, rollModule, sweepChestRolls, sweepChestShards, type DifficultyDef, type Drop, type DungeonDef, type DungeonsFile } from './dungeons';

/**
 * 파밍 시뮬레이션: 한 던전·난이도를 반복해서 돌 때, 목표 아이템(예: 완성 세팅 9부위)을 모두 얻기까지 몇 판이 걸리는지.
 * 전투 없이 드랍만 굴림. 소탕전은 상자 구간을 모두 넘었다고 봄(마지막 구간 처치 수), 결투는 보스를 잡는다고 봄.
 * 결투 보상 카드는 아직 없는 목표 아이템이 있으면 그것을 고름. 조각이 모이면 빠진 목표 아이템 중 싼 것부터 교환.
 */

export interface FarmingStats {
  /** 시도마다 걸린 판 수의 평균, 중앙값, 최대 */
  mean: number;
  median: number;
  max: number;
  /** 목표를 얻은 방법 비율 (드랍 / 조각 교환) */
  exchangedShare: number;
}

export interface FarmingOptions {
  /** 목표 드랍 보정 (정비소에서 목표 세팅을 골랐을 때). 기본 true */
  targetBoost?: boolean;
  /** 파밍 모듈: 조각 획득 배율(중복 조각·상자 조각, 1 = 그대로)과 목표 드랍 보정 배율 (등급 승급·교환에는 영향 없음) */
  shardScale?: number;
  targetBoostScale?: number;
  /** 연마 모듈: 목표 장비 승급 효율 (비용 ÷ (1 + 값), 기본 0) */
  targetEfficiency?: number;
}

/** 시뮬레이션이 보는 소탕전 처치 수 (상자 구간을 모두 넘음) */
export function simulatedKills(dungeon: DungeonDef): number {
  return dungeon.kind === 'sweep' ? dungeon.sweep.chestThresholds[dungeon.sweep.chestThresholds.length - 1]! : 0;
}

/**
 * 한 판의 드랍. missing: 아직 없는 목표 아이템 (목표 드랍 보정과 카드 고르기).
 * 카드 고르기: 빠진 목표 → 가진 목표 중 나온 등급이 가진 등급보다 높은 것 → 첫 카드.
 * onShards: 소탕전 상자 조각 (역할 분담)
 */
export function rollRun(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef,
  difficulty: DifficultyDef,
  rng: () => number,
  missing: ReadonlySet<string> = new Set(),
  boost = true,
  pickCard: (cards: Drop[]) => Drop = (cards) => cards.find((c) => missing.has(c.itemId)) ?? cards[0]!,
  onShards: (n: number) => void = () => {},
): Drop[] {
  const roll = (): Drop => rollDrop(data, file, dungeon, difficulty, rng, boost ? missing : undefined);
  // 완료 보상 모듈 (세트·무기 드랍과 별개)
  const modules = (): Drop[] => Array.from({ length: file.loot.moduleRolls }, () => rollModule(data, difficulty, rng, file.loot.minGrade)).filter((m): m is Drop => !!m);
  const drops: Drop[] = [];
  if (dungeon.kind === 'sweep') {
    const s = dungeon.sweep;
    const kills = simulatedKills(dungeon);
    let killDrops = 0;
    for (let i = 0; i < kills; i++) {
      const elite = rng() < s.elite.chance;
      if (killDrops < s.maxKillDrops && rng() < (elite ? s.elite.dropChance : file.loot.killChance)) {
        killDrops++;
        drops.push(roll());
      }
    }
    for (let i = 0; i < sweepChestRolls(s, difficulty, kills); i++) drops.push(roll());
    if (sweepChestRolls(s, difficulty, kills) > 0) drops.push(...modules());
    onShards(sweepChestShards(file, s, difficulty, kills));
  } else {
    for (let i = 0; i < duelClearRolls(dungeon.duel, difficulty); i++) drops.push(roll());
    drops.push(...modules());
    drops.push(pickCard(rollDuelCards(data, file, dungeon, difficulty, rng, boost ? missing : undefined)));
  }
  return drops;
}

export function runsToComplete(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef,
  difficulty: DifficultyDef,
  targets: string[],
  rng: () => number,
  options: FarmingOptions = {},
  maxRuns = 10000,
): { runs: number; exchanged: number } {
  let state: ProgressState = newProgress(data);
  let exchanged = 0;
  const missing = () => targets.filter((t) => !state.owned.includes(t));
  for (let run = 1; run <= maxRuns; run++) {
    let shards = 0;
    const drops = rollRun(data, file, dungeon, difficulty, rng, new Set(missing()), options.targetBoost ?? true, undefined, (n) => (shards += n));
    state = { ...state, shards: state.shards + shards };
    for (const d of drops) state = grantItem(data, file, state, d.itemId, d.grade).state;
    for (const id of missing().sort((a, b) => exchangeCost(data, file, a) - exchangeCost(data, file, b))) {
      const next = exchangeItem(data, file, state, id);
      if (next) {
        state = next;
        exchanged++;
      }
    }
    if (missing().length === 0) return { runs: run, exchanged };
  }
  return { runs: maxRuns, exchanged };
}

export function simulateFarming(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef,
  difficulty: DifficultyDef,
  targets: string[],
  trials: number,
  rng: () => number,
  options: FarmingOptions = {},
): FarmingStats {
  const runs: number[] = [];
  let exchanged = 0;
  for (let i = 0; i < trials; i++) {
    const r = runsToComplete(data, file, dungeon, difficulty, targets, rng, options);
    runs.push(r.runs);
    exchanged += r.exchanged;
  }
  runs.sort((a, b) => a - b);
  return {
    mean: runs.reduce((a, b) => a + b, 0) / runs.length,
    median: runs[Math.floor(runs.length / 2)]!,
    max: runs[runs.length - 1]!,
    exchangedShare: exchanged / (trials * targets.length),
  };
}

/** 등급 성장 시뮬레이션 결과: 목표 아이템이 모두 그 등급 이상이 될 때까지의 판 수 (인덱스 = 등급, 못 닿으면 null) */
export interface ProgressionResult {
  runsToGrade: (number | null)[];
  /** 판마다 들어간 단계(난이도 번호) */
  stages: number[];
  /** tracks로 준 세팅마다 따로 본 runsToGrade (예: 보스 세팅·파밍 세팅을 함께 키울 때 각각) */
  trackRunsToGrade: (number | null)[][];
  /** 목표 장비가 새로 나오거나 오르기까지 걸린 판 수들 (목표 드랍 불운 보정 확인) */
  dryStreaks: number[];
}

/**
 * 세팅(targets)을 처음부터 가장 높은 등급까지 키우는 파밍 흉내.
 * dungeons를 여러 개 주면 판마다 차례로 돌아감 (보스 세팅·파밍 세팅을 함께 키우며 두 던전을 번갈아 돎).
 * 단계 선택: 깰 수 있는 가장 높은 단계 = 목표 아이템 평균 등급 + stageOffset(0.5)을 내린 단계 번호 (단계 n은 드랍 상한 등급 − 0.5 정도의
 * 장비면 깸: 상한 등급 절반 + 한 등급 아래 절반, 2026-12-03 단계 관문. 첫 단계는 언제나, 앞 단계는 깼다고 봄),
 * 단 목표를 다 모으기 전에는 첫 단계. 조각은 빠진 목표 교환 → 가장 낮은 등급 목표 승급 순으로 씀.
 * 보상 카드는 빠진 목표 → 가진 등급보다 높게 나온 목표(가장 많이 오르는 것) → 첫 카드 순으로 고름.
 */
export function simulateProgression(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef | DungeonDef[],
  targets: string[],
  rng: () => number,
  options: FarmingOptions & { stageOffset?: number; maxRuns?: number; tracks?: string[][] } = {},
): ProgressionResult {
  const top = data.raw.grades.grades.length - 1;
  // 여유: 0.5면 요구 평균 등급을 딱 채운 단계까지 (stageOffset이 크면 더 높은 단계)
  const slack = (options.stageOffset ?? 0.5) - 0.5;
  const rotation = Array.isArray(dungeon) ? dungeon : [dungeon];
  const tracks = options.tracks ?? [];
  let state: ProgressState = startingProgress(data);
  const runsToGrade: (number | null)[] = Array(top + 1).fill(null);
  const trackRunsToGrade = tracks.map(() => Array<number | null>(top + 1).fill(null));
  const stages: number[] = [];
  const dryStreaks: number[] = [];
  const missing = () => targets.filter((t) => !state.owned.includes(t));
  const minGradeOf = (ids: string[]) => (ids.some((t) => !state.owned.includes(t)) ? -1 : Math.min(...ids.map((t) => ownedGrade(state, t))));
  const pickCard = (cards: Drop[]): Drop => {
    const miss = cards.find((c) => targets.includes(c.itemId) && !state.owned.includes(c.itemId));
    if (miss) return miss;
    const gain = (c: Drop) => (targets.includes(c.itemId) ? c.grade - ownedGrade(state, c.itemId) : 0);
    const best = [...cards].sort((a, b) => gain(b) - gain(a))[0]!;
    return gain(best) > 0 ? best : cards[0]!;
  };
  for (let run = 1; run <= (options.maxRuns ?? 5000); run++) {
    const avg = missing().length ? -1 : targets.reduce((a, t) => a + ownedGrade(state, t), 0) / targets.length;
    const stage = avg < 0 ? 0 : Math.max(0, file.difficulties.reduce((best, d, i) => (requiredGrade(file, d) <= avg + slack + 1e-9 ? i : best), 0));
    stages.push(stage);
    let shards = 0;
    const d0 = rotation[(run - 1) % rotation.length]!;
    const diff = file.difficulties[stage]!;
    // 목표 드랍 보정: 빠졌거나 이 단계에서 오를 수 있는 목표 장비, 불운 보정 배율 (게임과 같음)
    const boosted = new Set<string>();
    const cap = capGrade(diff);
    for (const t of targets) if (!state.owned.includes(t) || ownedGrade(state, t) < cap) boosted.add(t);
    const runFile = { ...file, loot: { ...file.loot, targetBoost: file.loot.targetBoost * targetPityScale(file, state) * (options.targetBoostScale ?? 1) } };
    const shardScale = options.shardScale ?? 1;
    const drops = rollRun(data, runFile, d0, diff, rng, boosted, options.targetBoost ?? true, pickCard, (n) => (shards += Math.round(n * shardScale)));
    state = { ...state, shards: state.shards + shards };
    let gained = false;
    for (const d of drops) {
      const res = grantItem(data, file, state, d.itemId, d.grade, shardScale);
      if (targets.includes(d.itemId) && res.result.kind !== 'shards') gained = true;
      state = res.state;
    }
    // 보정받을 목표 장비가 없던 판(모두 상한 등급)은 세지 않음
    if (boosted.size > 0) {
      if (gained) dryStreaks.push(state.targetDry + 1);
      state = recordTargetRun(state, gained);
    }
    for (const id of missing().sort((a, b) => exchangeCost(data, file, a) - exchangeCost(data, file, b))) state = exchangeItem(data, file, state, id) ?? state;
    // 승급: 가장 낮은 등급 목표부터, 살 수 있는 동안
    for (;;) {
      if (missing().length) break;
      const low = [...targets].sort((a, b) => ownedGrade(state, a) - ownedGrade(state, b))[0]!;
      const eff = options.targetEfficiency ?? 0;
      const cost = promoteCost(data, file, state, low, eff);
      if (cost === null || cost > state.shards) break;
      state = promoteItem(data, file, state, low, eff)!;
    }
    const m = minGradeOf(targets);
    for (let g = 0; g <= m; g++) runsToGrade[g] ??= run;
    tracks.forEach((t, i) => {
      const tm = minGradeOf(t);
      for (let g = 0; g <= tm; g++) trackRunsToGrade[i]![g] ??= run;
    });
    if (m >= top) break;
  }
  return { runsToGrade, stages, trackRunsToGrade, dryStreaks };
}

/** 재현 가능한 난수 (시뮬레이션·테스트용) */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
