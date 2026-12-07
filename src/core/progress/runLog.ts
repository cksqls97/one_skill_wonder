/**
 * 플레이 기록 (2026-12-07, 슈라이버 지표): 던전 한 판마다 결과를 진행 저장에 남겨(최근 RUN_LOG_MAX판),
 * 시뮬레이션이 아니라 실제 플레이로 단계별 승률·시간·이론 대비 DPS·목표 장비가 오른 판 비율을 봄 (디버그 패널).
 */

export type RunResult = 'clear' | 'fail' | 'dead' | 'timeout';

export interface RunLogEntry {
  /** 끝난 시각 (밀리초, Date.now) */
  at: number;
  dungeon: string;
  stage: string;
  /** 장착한 9부위가 완성 세팅 하나와 같으면 그 빌드 ID */
  setup: string | null;
  result: RunResult;
  /** 걸린 시간(초) */
  time: number;
  kills: number;
  /** 실제 DPS(궁극기 제외) ÷ 그 던전 상황의 이론 DPS */
  dpsRatio: number;
  /** 끝났을 때 남은 체력 비율 (0~1) */
  hpLeft: number;
  /** 새 장비 / 등급 오름 / 조각으로 바뀐 드랍 수 */
  news: number;
  upgrades: number;
  dupes: number;
  /** 이 판에 얻은 조각 (드랍 중복 + 상자) */
  shards: number;
  /** 목표 세팅 장비가 새로 나오거나 오름 */
  targetGained: boolean;
  /** 이 판에 오른 세트 각성 수 */
  awakenings: number;
}

export const RUN_LOG_MAX = 200;

/** 기록 하나 추가 (오래된 것부터 버림) */
export function appendRunLog(log: readonly RunLogEntry[], entry: RunLogEntry): RunLogEntry[] {
  return [...log, entry].slice(-RUN_LOG_MAX);
}

const RESULTS: RunResult[] = ['clear', 'fail', 'dead', 'timeout'];
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** 저장에서 읽은 기록 정리 (모양이 맞지 않으면 버림) */
export function sanitizeRunLog(raw: unknown): RunLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RunLogEntry[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const e = r as Record<string, unknown>;
    if (typeof e.dungeon !== 'string' || typeof e.stage !== 'string' || !RESULTS.includes(e.result as RunResult)) continue;
    out.push({
      at: num(e.at),
      dungeon: e.dungeon,
      stage: e.stage,
      setup: typeof e.setup === 'string' ? e.setup : null,
      result: e.result as RunResult,
      time: num(e.time),
      kills: num(e.kills),
      dpsRatio: num(e.dpsRatio),
      hpLeft: num(e.hpLeft),
      news: num(e.news),
      upgrades: num(e.upgrades),
      dupes: num(e.dupes),
      shards: num(e.shards),
      targetGained: e.targetGained === true,
      awakenings: num(e.awakenings),
    });
  }
  return out.slice(-RUN_LOG_MAX);
}

/** 던전·단계별 요약 */
export interface RunLogSummary {
  dungeon: string;
  stage: string;
  runs: number;
  clearRate: number;
  deaths: number;
  timeouts: number;
  /** 깬 판의 평균 시간·처치 */
  clearTime: number;
  clearKills: number;
  dpsRatio: number;
  shardsPerRun: number;
  targetRate: number;
  awakenings: number;
}

export function summarizeRunLog(log: readonly RunLogEntry[]): RunLogSummary[] {
  const groups = new Map<string, RunLogEntry[]>();
  for (const e of log) {
    const key = `${e.dungeon}|${e.stage}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  return [...groups.values()].map((es) => {
    const clears = es.filter((e) => e.result === 'clear');
    return {
      dungeon: es[0]!.dungeon,
      stage: es[0]!.stage,
      runs: es.length,
      clearRate: clears.length / es.length,
      deaths: es.filter((e) => e.result === 'dead').length,
      timeouts: es.filter((e) => e.result === 'timeout').length,
      clearTime: mean(clears.map((e) => e.time)),
      clearKills: mean(clears.map((e) => e.kills)),
      dpsRatio: mean(es.map((e) => e.dpsRatio)),
      shardsPerRun: mean(es.map((e) => e.shards)),
      targetRate: es.filter((e) => e.targetGained).length / es.length,
      awakenings: es.reduce((a, e) => a + e.awakenings, 0),
    };
  });
}
