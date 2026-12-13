import type { GameData } from '../data/gameData';
import type { ExpeditionFile, LaddersFile } from '../expedition/data';
import { simulateRun } from '../expedition/pacing';
import { repeatFactor, soulFor } from '../expedition/state';
import { skillProgress, type MetaState } from './meta';

/**
 * 오프라인 빨리 감기 (타임 플럭스의 두 번째 사용법, 2026-12-13): 저장 시간을 한꺼번에 써서 기록 구간 출정 여러 번의 결과만 받음.
 * 화면을 돌리지 않고 페이싱 모델(자동 플레이 실측에 맞춘 것)로 한 번을 계산해 그 횟수만큼 곱함.
 * 기록 깊이에서 멈추므로 기록·해금·처음 보는 것은 생기지 않고 검혼만 쌓임 (새 깊이는 손으로).
 */
export interface FastForwardPlan {
  skillId: string;
  /** 출정 한 번: 걸리는 시간(초), 닿는 깊이, 받는 검혼 (반복 체감 전: 기록을 넘지 못한 출정이라 횟수가 쌓일수록 덜 받음) */
  time: number;
  depth: number;
  soulPerDive: number;
  dives: number;
  /** 쓰는 저장 시간 (초) */
  spend: number;
  soul: number;
}

/** 지금 주력 스킬로 저장 시간 bank초를 모두 쓰는 계획 (기록이 없거나 한 번도 못 돌리면 dives 0) */
export function planFastForward(data: GameData, file: ExpeditionFile, ladders: LaddersFile, meta: MetaState, bank: number): FastForwardPlan {
  const skillId = meta.current;
  const prog = skillProgress(meta, skillId);
  const best = prog.bestDepth;
  const none = { skillId, time: 0, depth: 0, soulPerDive: 0, dives: 0, spend: 0, soul: 0 };
  if (best <= 0) return none;
  const { state } = simulateRun(data, file, ladders, meta, { skillId, stopDepth: best }, 1);
  const depth = Math.min(best, state.maxDepth);
  const soulPerDive = soulFor(file, depth, 0);
  if (!(state.time > 0) || soulPerDive <= 0) return none;
  // 화면에서 돌리는 배속보다 덜 받음 (offlineEfficiency): 편한 만큼 손해
  const cost = state.time / file.flux.offlineEfficiency;
  const dives = Math.floor(bank / cost);
  // 기록을 넘지 못하는 출정이라 반복 체감: 지금까지의 반복 수에 이어서
  let soul = 0;
  for (let i = 0; i < dives; i++) soul += Math.floor(soulPerDive * repeatFactor(file, (prog.stale ?? 0) + i));
  return { skillId, time: state.time, depth, soulPerDive, dives, spend: dives * cost, soul };
}

/** 계획대로 받음: 검혼과 출정 수만 늘어남 (기록·자동화·도전은 그대로) */
export function applyFastForward(meta: MetaState, plan: FastForwardPlan): MetaState {
  if (plan.dives <= 0) return meta;
  const p = skillProgress(meta, plan.skillId);
  return { ...meta, skills: { ...meta.skills, [plan.skillId]: { ...p, soul: p.soul + plan.soul, soulEarned: p.soulEarned + plan.soul, runs: p.runs + plan.dives, stale: (p.stale ?? 0) + plan.dives } } };
}
