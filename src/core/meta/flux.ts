import type { ExpeditionFile } from '../expedition/data';

/**
 * 저장 시간 (타임 플럭스, 2026-12-13, Phaser·브라우저 없음). 게임을 꺼 두거나 화면을 떠나 있던 시간이 쌓이고,
 * 출정의 기록 구간(그 스킬의 최고 기록보다 얕은 깊이)에서 배속으로 씁니다. 저장은 src/game/metaStore.ts가 함.
 * 새 깊이를 뚫는 것은 늘 손으로: 배속·자동 조종은 기록 구간에서만 (fluxAllowed).
 */
export interface FluxState {
  /** 쌓인 시간 (초) */
  bank: number;
  /** 마지막으로 게임이 돌고 있던 시각 (ms, 0이면 아직 없음) */
  lastSeen: number;
  /** 시작 지급(flux.startBank)을 받았는지 */
  granted?: boolean;
}

export function newFlux(file?: ExpeditionFile): FluxState {
  return { bank: file?.flux.startBank ?? 0, lastSeen: 0, granted: true };
}

/**
 * 지금 시각으로 갱신: 마지막으로 본 때부터 offlineGap초 넘게 비었으면(꺼 둠·탭을 떠남) 그 시간이 쌓임 (상한 capSeconds).
 * 게임이 돌고 있는 동안은 매 프레임 불러 lastSeen만 따라옴
 */
export function tickFlux(file: ExpeditionFile, s: FluxState, nowMs: number): FluxState {
  const f = file.flux;
  const gap = s.lastSeen > 0 ? (nowMs - s.lastSeen) / 1000 : 0;
  const gain = gap >= f.offlineGap ? gap * f.offlineRate : 0;
  // 상한까지만 쌓이되, 시작 지급으로 상한보다 많이 가진 것은 깎지 않음
  return { ...s, bank: Math.max(s.bank, Math.min(f.capSeconds, s.bank + gain)), lastSeen: nowMs };
}

/** 저장 시간을 씀 (모자라면 있는 만큼) */
export function spendFlux(s: FluxState, seconds: number): FluxState {
  return { ...s, bank: Math.max(0, s.bank - Math.max(0, seconds)) };
}

/**
 * 배속·자동 조종을 쓸 수 있는 곳: 지난 출정까지의 최고 기록보다 얕은 깊이, 도전 출정이 아닐 때.
 * 처음 가는 깊이(기록 이상)와 도전은 늘 손으로
 */
export function fluxAllowed(depth: number, bestDepth: number, challenge: boolean): boolean {
  return !challenge && depth < bestDepth;
}

/** 저장에서 읽은 값 정리 */
export function sanitizeFlux(raw: unknown, file: ExpeditionFile): FluxState {
  if (!raw || typeof raw !== 'object') return newFlux(file);
  const r = raw as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
  const start = file.flux.startBank ?? 0;
  const bank = Math.min(Math.max(file.flux.capSeconds, start), n(r.bank));
  // 시작 지급 전의 저장은 한 번 채워 줌
  return { bank: r.granted === true ? bank : Math.max(bank, start), lastSeen: n(r.lastSeen), granted: true };
}
