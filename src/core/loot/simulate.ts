import type { GameData } from '../data/gameData';
import { exchangeCost, exchangeItem, grantItem, newProgress, type ProgressState } from '../progress/progress';
import { duelClearRolls, rollItem, sweepChestRolls, type DifficultyDef, type DungeonDef, type DungeonsFile } from './dungeons';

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
}

/** 시뮬레이션이 보는 소탕전 처치 수 (상자 구간을 모두 넘음) */
export function simulatedKills(dungeon: DungeonDef): number {
  return dungeon.kind === 'sweep' ? dungeon.sweep.chestThresholds[dungeon.sweep.chestThresholds.length - 1]! : 0;
}

/** 한 판의 드랍. missing: 아직 없는 목표 아이템 (목표 드랍 보정과 카드 고르기) */
export function rollRun(
  data: GameData,
  file: DungeonsFile,
  dungeon: DungeonDef,
  difficulty: DifficultyDef,
  rng: () => number,
  missing: ReadonlySet<string> = new Set(),
  boost = true,
): string[] {
  const roll = () => rollItem(data, file, dungeon, rng, boost ? missing : undefined);
  const drops: string[] = [];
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
  } else {
    for (let i = 0; i < duelClearRolls(dungeon.duel, difficulty); i++) drops.push(roll());
    const cards = Array.from({ length: dungeon.duel.cards }, roll);
    drops.push(cards.find((c) => missing.has(c)) ?? cards[0]!);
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
    for (const id of rollRun(data, file, dungeon, difficulty, rng, new Set(missing()), options.targetBoost ?? true)) state = grantItem(data, file, state, id).state;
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
