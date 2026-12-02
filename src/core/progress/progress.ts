import { emptyLoadout, resolveBuild, type GameData } from '../data/gameData';
import type { Loadout } from '../data/types';
import { equip } from '../items/loadout';
import { itemGroup, type DungeonsFile } from '../loot/dungeons';

/**
 * 파밍 진행 상태 (Phaser·브라우저 없음). 저장은 src/game/progressStore.ts가 함.
 * 원칙: 얻은 것은 잃지 않음(소유는 늘기만 함), 장착 교체는 무료.
 * 함수는 상태를 바꾸지 않고 새 상태를 돌려줍니다.
 */

/** 저장 형식 버전. 형식이 바뀌면 올리고 sanitizeProgress에서 옛 형식을 이어받음 */
export const PROGRESS_VERSION = 1;
/** 장비 프리셋 칸 수 */
export const PRESET_COUNT = 3;

export interface ClearRecord {
  count: number;
  /** 가장 빨리 끝낸 시간(초, 결투) */
  bestTime: number;
  /** 가장 많이 잡은 수 (소탕전) */
  bestKills?: number;
}

export interface ProgressState {
  version: number;
  /** 가진 아이템 ID (같은 아이템은 하나만, 중복은 조각으로) */
  owned: string[];
  shards: number;
  loadout: Loadout;
  presets: (Loadout | null)[];
  /** 던전 ID → 난이도 ID → 기록 */
  clears: Record<string, Record<string, ClearRecord>>;
  /** 모으는 중인 목표 세팅 (data/balance.json 완성 빌드 ID, 없으면 null). 진행 표시와 목표 드랍 보정 */
  target: string | null;
}

export function newProgress(data: GameData): ProgressState {
  return { version: PROGRESS_VERSION, owned: [], shards: 0, loadout: emptyLoadout(data), presets: Array(PRESET_COUNT).fill(null), clears: {}, target: null };
}

/** 목표로 고를 수 있는 세팅: 완성 세팅 (스킬마다 보스 a/a, 파밍 b/b) */
export function targetSetups(data: GameData): { buildId: string; skillId: string; setup: 'aa' | 'bb'; name: string }[] {
  return data.raw.balance.skills.flatMap((s) => {
    const skill = data.skills.get(s.skillId)?.name ?? s.skillId;
    return (['aa', 'bb'] as const).map((setup) => ({ buildId: s[setup], skillId: s.skillId, setup, name: `${skill} ${setup === 'aa' ? '보스' : '파밍'} 세팅` }));
  });
}

/** 목표 세팅의 아이템 (부위 순서, 중복 없음). 목표가 없거나 모르는 빌드면 빈 목록 */
export function targetItems(data: GameData, state: ProgressState): string[] {
  if (!state.target || !data.raw.balance.builds.some((b) => b.id === state.target)) return [];
  const loadout = resolveBuild(data, state.target);
  return [...new Set(data.slots.map((s) => loadout[s.id]).filter((id): id is string => !!id))];
}

/** 목표 세팅 중 아직 없는 아이템 */
export function missingTargetItems(data: GameData, state: ProgressState): string[] {
  return targetItems(data, state).filter((id) => !state.owned.includes(id));
}

/** 빠진 목표 아이템 중 가장 싼 것을 교환하기까지 더 필요한 조각 (빠진 게 없으면 null) */
export function shardsToNextExchange(data: GameData, file: DungeonsFile, state: ProgressState): number | null {
  const missing = missingTargetItems(data, state);
  if (missing.length === 0) return null;
  return Math.max(0, Math.min(...missing.map((id) => exchangeCost(data, file, id))) - state.shards);
}

/** 드랍 결과: 새 아이템이면 소유에 추가, 이미 있으면 조각 */
export type GrantResult = { kind: 'new'; itemId: string } | { kind: 'shards'; itemId: string; shards: number };

export function grantItem(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): { state: ProgressState; result: GrantResult } {
  const item = data.items.get(itemId);
  if (!item) throw new Error(`알 수 없는 아이템: ${itemId}`);
  if (!state.owned.includes(itemId)) return { state: { ...state, owned: [...state.owned, itemId] }, result: { kind: 'new', itemId } };
  const shards = file.loot.duplicateShards[itemGroup(data, item)]!;
  return { state: { ...state, shards: state.shards + shards }, result: { kind: 'shards', itemId, shards } };
}

export function exchangeCost(data: GameData, file: DungeonsFile, itemId: string): number {
  const item = data.items.get(itemId);
  if (!item) throw new Error(`알 수 없는 아이템: ${itemId}`);
  return file.loot.exchangeCost[itemGroup(data, item)]!;
}

/** 조각으로 아이템 교환 (천장). 이미 가졌거나 조각이 모자라면 null */
export function exchangeItem(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): ProgressState | null {
  const cost = exchangeCost(data, file, itemId);
  if (state.owned.includes(itemId) || state.shards < cost) return null;
  return { ...state, owned: [...state.owned, itemId], shards: state.shards - cost };
}

/** 가진 아이템만 장착 (null이면 해제). 가지지 않았으면 null */
export function equipOwned(data: GameData, state: ProgressState, slotId: string, itemId: string | null): ProgressState | null {
  if (itemId !== null && !state.owned.includes(itemId)) return null;
  return { ...state, loadout: equip(data, state.loadout, slotId, itemId) };
}

export function savePreset(state: ProgressState, index: number): ProgressState {
  const presets = [...state.presets];
  presets[index] = { ...state.loadout };
  return { ...state, presets };
}

/** 프리셋 불러오기: 지금 가진 아이템만 장착 (가지지 않은 부위는 비움) */
export function loadPreset(data: GameData, state: ProgressState, index: number): ProgressState {
  const preset = state.presets[index];
  if (!preset) return state;
  const loadout = emptyLoadout(data);
  for (const slot of data.slots) {
    const id = preset[slot.id];
    if (id && state.owned.includes(id)) loadout[slot.id] = id;
  }
  return { ...state, loadout };
}

/** 완료 기록: 횟수, 최단 시간(결투), 최다 처치(소탕전, kills를 줄 때) */
export function recordClear(state: ProgressState, dungeonId: string, difficultyId: string, time: number, kills?: number): ProgressState {
  const prev = state.clears[dungeonId]?.[difficultyId];
  const rec: ClearRecord = { count: (prev?.count ?? 0) + 1, bestTime: Math.min(prev?.bestTime ?? Infinity, time) };
  const bestKills = Math.max(prev?.bestKills ?? 0, kills ?? 0);
  if (bestKills > 0) rec.bestKills = bestKills;
  return { ...state, clears: { ...state.clears, [dungeonId]: { ...state.clears[dungeonId], [difficultyId]: rec } } };
}

/** 난이도 해금: 첫 난이도는 항상, 다음 난이도는 그 던전의 바로 앞 난이도를 한 번 끝내면 */
export function difficultyUnlocked(file: DungeonsFile, state: ProgressState, dungeonId: string, difficultyId: string): boolean {
  const i = file.difficulties.findIndex((d) => d.id === difficultyId);
  if (i <= 0) return i === 0;
  return (state.clears[dungeonId]?.[file.difficulties[i - 1]!.id]?.count ?? 0) > 0;
}

/** 장착했지만 가지지 않은 아이템 (디버그 패널의 치트 장착) */
export function unownedEquipped(state: ProgressState): string[] {
  return [...new Set(Object.values(state.loadout).filter((id): id is string => !!id && !state.owned.includes(id)))];
}

/**
 * 저장된 값을 지금 형식으로 정리. 알 수 없는 아이템·부위는 버리고 빠진 값은 기본값.
 * 저장이 깨졌거나 형식이 다르면 새 진행 상태 (얻은 것을 잃지 않도록, 읽을 수 있는 값은 최대한 살림)
 */
export function sanitizeProgress(data: GameData, raw: unknown): ProgressState {
  const base = newProgress(data);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<ProgressState>;
  // 없어진 예전 아이템은 그것을 대신하는 아이템으로 (획득은 영구)
  const renamed = new Map(data.raw.items.flatMap((item) => (item.replaces ?? []).map((old) => [old, item.id] as const)));
  const current = (id: unknown) => (typeof id === 'string' ? (renamed.get(id) ?? id) : id);
  const owned = Array.isArray(r.owned) ? [...new Set(r.owned.map(current).filter((id): id is string => typeof id === 'string' && data.items.has(id)))] : [];
  const cleanLoadout = (l: unknown): Loadout => {
    const out = emptyLoadout(data);
    if (!l || typeof l !== 'object') return out;
    for (const slot of data.slots) {
      const id = current((l as Record<string, unknown>)[slot.id]);
      if (typeof id === 'string' && data.items.get(id)?.slotType === slot.slotType) out[slot.id] = id;
    }
    return out;
  };
  const presets = Array.from({ length: PRESET_COUNT }, (_, i) => (Array.isArray(r.presets) && r.presets[i] ? cleanLoadout(r.presets[i]) : null));
  const clears: ProgressState['clears'] = {};
  if (r.clears && typeof r.clears === 'object') {
    for (const [dId, byDiff] of Object.entries(r.clears)) {
      if (!byDiff || typeof byDiff !== 'object') continue;
      for (const [diffId, rec] of Object.entries(byDiff)) {
        if (rec && typeof rec.count === 'number' && rec.count > 0) {
          const clean: ClearRecord = { count: Math.floor(rec.count), bestTime: typeof rec.bestTime === 'number' ? rec.bestTime : Infinity };
          if (typeof rec.bestKills === 'number' && rec.bestKills > 0) clean.bestKills = Math.floor(rec.bestKills);
          (clears[dId] ??= {})[diffId] = clean;
        }
      }
    }
  }
  return {
    version: PROGRESS_VERSION,
    owned,
    shards: typeof r.shards === 'number' && r.shards >= 0 ? Math.floor(r.shards) : 0,
    loadout: cleanLoadout(r.loadout),
    presets,
    clears,
    target: typeof r.target === 'string' && data.raw.balance.builds.some((b) => b.id === r.target) ? r.target : null,
  };
}
