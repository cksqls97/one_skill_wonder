import { emptyLoadout, resolveBuild, type GameData } from '../data/gameData';
import type { ItemGrades, Loadout } from '../data/types';
import { collectModifiers, equip } from '../items/loadout';
import { sanitizeRunLog, type RunLogEntry } from './runLog';
import { capGrade, itemGroup, type DifficultyDef, type DungeonsFile } from '../loot/dungeons';

/**
 * 파밍 진행 상태 (Phaser·브라우저 없음). 저장은 src/game/progressStore.ts가 함.
 * 원칙: 얻은 것은 잃지 않음(소유는 플레이어가 직접 분해할 때만 줄어듦), 장착 교체는 무료.
 * 공명(loot.resonance): 짝 장비(같은 스킬·같은 부위의 다른 방향 무기·보조무기, 짝 세트의 같은 부위)는 한쪽 등급이 오르면
 * 다른 쪽이 최소 '그 등급 - gap'까지 따라 오름 (가진 아이템만, 새로 얻을 때도 적용). 저장된 등급 자체를 올림.
 * 공명 상한(capFrom, capGap): capFrom 등급 위로는 짝이 받쳐 줘야 오름 → a 세트나 b 세트 한쪽만 키우면 끝(가장 높은 등급)에 닿지 못함.
 * 함수는 상태를 바꾸지 않고 새 상태를 돌려줍니다.
 */

/** 저장 형식 버전. 형식이 바뀌면 올리고 sanitizeProgress에서 옛 형식을 이어받음 (2: 아이템 등급 추가, 1의 아이템은 모두 일반) */
/** 저장 버전 (3: 처음 일반 풀세트 지급·단계 8개, 4: 일반 모듈도 지급, 2026-12-04) */
export const PROGRESS_VERSION = 4;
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
  /** 가진 아이템의 등급 (아이템 ID → data/grades.json 번호, 없으면 일반). 장착한 아이템은 이 등급으로 계산 */
  grades: ItemGrades;
  shards: number;
  loadout: Loadout;
  presets: (Loadout | null)[];
  /** 던전 ID → 난이도 ID → 기록 */
  clears: Record<string, Record<string, ClearRecord>>;
  /** 모으는 중인 목표 세팅 (data/balance.json 완성 빌드 ID, 없으면 null). 진행 표시와 목표 드랍 보정 */
  target: string | null;
  /** 일괄 분해에서 남길 세팅 (완성 빌드 ID 목록) */
  keepSetups: string[];
  /** 목표 장비가 새로 나오거나 오르지 않고 끝난 판이 이어진 수 (목표 드랍 불운 보정, 오르면 0) */
  targetDry: number;
  /** 플레이 기록 (최근 RUN_LOG_MAX판, runLog.ts) */
  runLog: RunLogEntry[];
}

/** 처음 지급하는 장비: 모든 장비(세트 방어구·장신구, 무기·보조무기)와 모듈을 일반 등급으로. 드랍은 고급부터 (loot.minGrade) */
export function starterItems(data: GameData): string[] {
  return data.raw.items.filter((i) => i.module || i.setId || i.direction).map((i) => i.id);
}

/** 새로 시작하는 진행: 일반 장비·모듈을 모두 가지고, 첫 완성 세팅과 화력 모듈을 끼고 그 세팅을 목표로 (맛보기, 2026-12-04) */
export function startingProgress(data: GameData): ProgressState {
  const first = targetSetups(data)[0];
  const base = newProgress(data);
  const loadout: Loadout = first ? { ...base.loadout, ...resolveBuild(data, first.buildId) } : { ...base.loadout };
  for (const slot of data.slots) {
    const fire = data.raw.items.find((i) => i.slotType === slot.slotType && i.module?.kind === 'fire');
    if (fire) loadout[slot.id] = fire.id;
  }
  return { ...base, owned: starterItems(data), loadout, target: first?.buildId ?? null };
}

/** 빈 진행 (아무것도 없음, 테스트·시뮬레이션 기준) */
export function newProgress(data: GameData): ProgressState {
  return { version: PROGRESS_VERSION, owned: [], grades: {}, shards: 0, loadout: emptyLoadout(data), presets: Array(PRESET_COUNT).fill(null), clears: {}, target: null, keepSetups: [], targetDry: 0, runLog: [] };
}

/** 장착한 장비 9부위(모듈 소켓 제외)가 완성 세팅 하나와 같으면 그 빌드 ID */
export function equippedSetup(data: GameData, loadout: Loadout): string | null {
  for (const t of targetSetups(data)) {
    const b = resolveBuild(data, t.buildId);
    if (data.slots.every((sl) => sl.group === 'module' || (b[sl.id] ?? null) === (loadout[sl.id] ?? null))) return t.buildId;
  }
  return null;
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

/**
 * 목표 드랍 보정을 받는 아이템: 목표 세팅 중 아직 없거나, 그 단계 드랍 상한보다 등급이 낮아 아직 오를 수 있는 아이템.
 * (처음에 모든 장비를 일반으로 주므로 '없는 아이템'만 보면 보정이 아무 데도 걸리지 않았음, 2026-12-07)
 */
export function boostedTargetItems(data: GameData, state: ProgressState, difficulty: DifficultyDef): string[] {
  const cap = capGrade(difficulty);
  return targetItems(data, state).filter((id) => !state.owned.includes(id) || ownedGrade(state, id) < cap);
}

/** 목표 드랍 불운 보정 배율: 1 + step × 목표 장비가 안 오른 판 수 (최대 max) */
export function targetPityScale(file: DungeonsFile, state: ProgressState): number {
  const p = file.loot.targetPity;
  return Math.min(p.max, 1 + p.step * state.targetDry);
}

/** 판이 끝나면: 목표 장비가 새로 나오거나 올랐으면 0, 아니면 +1 */
export function recordTargetRun(state: ProgressState, targetGained: boolean): ProgressState {
  return { ...state, targetDry: targetGained ? 0 : state.targetDry + 1 };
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

/**
 * 드랍 결과: 새 아이템이면 소유에 추가(그 등급), 가진 것보다 높은 등급이면 그 등급으로 오름(upgrade),
 * 가진 등급 이하면 조각 (나온 등급이 높을수록 많음)
 */
export type GrantResult = (
  | { kind: 'new'; itemId: string; grade: number }
  | { kind: 'upgrade'; itemId: string; grade: number; from: number }
  | { kind: 'shards'; itemId: string; grade: number; shards: number }
) & {
  /** 공명으로 함께 오른 짝 장비 (없으면 빈 목록) */
  resonance: ResonanceLift[];
  /** 나온 등급이 공명 상한(짝 장비 등급)에 막혀 낮춰짐 */
  capped?: true;
};

/** 공명으로 오른 장비 하나 */
export interface ResonanceLift {
  itemId: string;
  from: number;
  to: number;
}

/** 공명 짝: 같은 스킬·같은 부위의 다른 방향 무기·보조무기, loot.resonance.setPairs로 묶인 세트의 같은 부위 */
export function resonancePartners(data: GameData, file: DungeonsFile, itemId: string): string[] {
  const item = data.items.get(itemId);
  if (!item) return [];
  const out: string[] = [];
  for (const other of data.items.values()) {
    if (other.id === itemId || other.slotType !== item.slotType) continue;
    const dirPair = !!item.direction && !!other.direction && other.direction.skillId === item.direction.skillId && other.direction.dir !== item.direction.dir;
    const setPair =
      !!item.setId && !!other.setId && item.setId !== other.setId && file.loot.resonance.setPairs.some((p) => p.includes(item.setId!) && p.includes(other.setId!));
    if (dirPair || setPair) out.push(other.id);
  }
  return out;
}

/** 짝 장비 때문에 이 아이템이 적어도 가져야 하는 등급 (가진 짝 중 가장 높은 등급 - gap, 없으면 0) */
function resonanceFloor(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): number {
  const partners = resonancePartners(data, file, itemId).filter((p) => state.owned.includes(p));
  return Math.max(0, ...partners.map((p) => ownedGrade(state, p) - file.loot.resonance.gap));
}

/**
 * 공명 상한: 짝이 있는 장비는 capFrom 등급까지는 혼자 오르고, 그 위는 가진 짝 중 가장 높은 등급 + capGap까지만.
 * 공명은 짝을 '등급 - gap'까지만 끌어올리므로(gap > capGap) a 세트나 b 세트 한쪽만 키우면 capFrom에서 멈춤.
 * 짝이 없는 장비(방어구, 단일 장비)는 상한 없음
 */
export function gradeCap(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): number {
  const top = data.raw.grades.grades.length - 1;
  const partners = resonancePartners(data, file, itemId);
  if (partners.length === 0) return top;
  const r = file.loot.resonance;
  const best = Math.max(-Infinity, ...partners.filter((p) => state.owned.includes(p)).map((p) => ownedGrade(state, p)));
  return Math.min(top, Math.max(r.capFrom, best + r.capGap));
}

/** 공명 상한에 막혀 다음 등급으로 못 갈 때, 짝 장비에 필요한 등급 (막히지 않으면 null) */
export function capRequirement(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): { partners: string[]; grade: number } | null {
  const next = ownedGrade(state, itemId) + 1;
  if (next > data.raw.grades.grades.length - 1 || next <= gradeCap(data, file, state, itemId)) return null;
  return { partners: resonancePartners(data, file, itemId), grade: next - file.loot.resonance.capGap };
}

/** 이 아이템의 등급이 정해진 뒤 가진 짝 장비를 공명으로 끌어올림 */
function applyResonance(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): { state: ProgressState; lifts: ResonanceLift[] } {
  const floor = ownedGrade(state, itemId) - file.loot.resonance.gap;
  const lifts: ResonanceLift[] = [];
  let grades = state.grades;
  for (const p of resonancePartners(data, file, itemId)) {
    const from = grades[p] ?? 0;
    if (!state.owned.includes(p) || from >= floor) continue;
    grades = withGrade(grades, p, floor);
    lifts.push({ itemId: p, from, to: floor });
  }
  return { state: lifts.length ? { ...state, grades } : state, lifts };
}

/** 가진 아이템의 등급 (없거나 일반이면 0) */
export function ownedGrade(state: ProgressState, itemId: string): number {
  return state.grades[itemId] ?? 0;
}

const withGrade = (grades: ItemGrades, itemId: string, grade: number): ItemGrades => {
  const next = { ...grades };
  if (grade > 0) next[itemId] = grade;
  else delete next[itemId];
  return next;
};

/** shardScale: 중복 조각 배율 (파밍 모듈의 조각 획득, 1 = 그대로) */
export function grantItem(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string, grade = 0, shardScale = 1): { state: ProgressState; result: GrantResult } {
  const item = data.items.get(itemId);
  if (!item) throw new Error(`알 수 없는 아이템: ${itemId}`);
  const g0 = Math.max(0, Math.min(data.raw.grades.grades.length - 1, Math.floor(grade)));
  // 공명 상한을 넘는 등급은 상한까지만 (넘는 만큼은 무의미하므로 같거나 낮으면 조각)
  const cap = gradeCap(data, file, state, itemId);
  const g = Math.min(g0, cap);
  const capped = g0 > g ? { capped: true as const } : {};
  if (!state.owned.includes(itemId)) {
    // 새로 얻은 장비도 가진 짝의 공명을 받음
    const start = Math.max(g, resonanceFloor(data, file, state, itemId));
    const added = applyResonance(data, file, { ...state, owned: [...state.owned, itemId], grades: withGrade(state.grades, itemId, start) }, itemId);
    return { state: added.state, result: { kind: 'new', itemId, grade: start, resonance: added.lifts, ...capped } };
  }
  const from = ownedGrade(state, itemId);
  if (g > from) {
    const up = applyResonance(data, file, { ...state, grades: withGrade(state.grades, itemId, g) }, itemId);
    return { state: up.state, result: { kind: 'upgrade', itemId, grade: g, from, resonance: up.lifts, ...capped } };
  }
  const shards = Math.round(gradeShards(data, file, item.id, g) * shardScale);
  return { state: { ...state, shards: state.shards + shards }, result: { kind: 'shards', itemId, grade: g, shards, resonance: [], ...capped } };
}

/** 그 등급 장비가 중복으로 나왔을 때(또는 분해할 때) 받는 조각: 그룹별 duplicateShards × shardGradeScale[등급] */
export function gradeShards(data: GameData, file: DungeonsFile, itemId: string, grade: number): number {
  const item = data.items.get(itemId);
  if (!item) throw new Error(`알 수 없는 아이템: ${itemId}`);
  return Math.round(file.loot.duplicateShards[itemGroup(data, item)]! * (file.loot.shardGradeScale[grade] ?? 1));
}

/** 분해할 수 없는 이유 (가지지 않음, 장착 중, 프리셋에 있음). 분해할 수 있으면 null */
export function dismantleBlocked(state: ProgressState, itemId: string): string | null {
  if (!state.owned.includes(itemId)) return '가지지 않은 장비';
  if (Object.values(state.loadout).includes(itemId)) return '장착 중';
  // 일반 등급은 처음 지급한 장비 (분해해 조각을 얻는 구멍을 막음, 드랍은 고급부터)
  if (ownedGrade(state, itemId) === 0) return '일반 등급 (처음 지급 장비)';
  const p = state.presets.findIndex((l) => !!l && Object.values(l).includes(itemId));
  if (p >= 0) return `프리셋 ${p + 1}에 있음`;
  return null;
}

/**
 * 분해: 장비를 없애고 그 등급 중복과 같은 조각을 받음 (플레이어가 직접 고를 때만 소유가 줄어듦, 2026-12-03 원칙 예외).
 * 조각은 언제나 교환 비용보다 적어(데이터 검증) 분해 → 교환으로 조각을 불릴 수 없음. 다시 드랍되거나 교환하면 새로 얻음.
 */
export function dismantleItem(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string): { state: ProgressState; shards: number } | null {
  if (dismantleBlocked(state, itemId) !== null) return null;
  const shards = gradeShards(data, file, itemId, ownedGrade(state, itemId));
  return { state: { ...state, owned: state.owned.filter((id) => id !== itemId), grades: withGrade(state.grades, itemId, 0), shards: state.shards + shards }, shards };
}

/** 장착한 장비(모듈 소켓 제외)의 평균 등급. 빈 칸은 일반(0)으로 셈 (단계 관문 안내) */
export function equippedAverageGrade(data: GameData, state: ProgressState): number {
  const slots = data.slots.filter((s) => s.group !== 'module');
  return slots.reduce((a, s) => a + (state.loadout[s.id] ? ownedGrade(state, state.loadout[s.id]!) : 0), 0) / Math.max(1, slots.length);
}

/**
 * 일괄 분해 대상: 가진 장비 중 남길 세팅(빌드 ID)의 장비, 장착 중, 프리셋, (protectPartners면) 남길 장비의 공명 짝을 뺀 나머지.
 * 짝을 분해하면 공명 상한 때문에 남길 장비가 그 위로 못 오르므로 기본은 보호. 모듈은 세팅과 무관하게 바꿔 끼므로 includeModules일 때만
 */
export function bulkDismantlePlan(
  data: GameData,
  file: DungeonsFile,
  state: ProgressState,
  keepBuildIds: string[],
  protectPartners = true,
  includeModules = false,
): { itemId: string; shards: number }[] {
  const keep = new Set<string>();
  for (const b of keepBuildIds) {
    if (!data.raw.balance.builds.some((x) => x.id === b)) continue;
    const l = resolveBuild(data, b);
    for (const slot of data.slots) if (l[slot.id]) keep.add(l[slot.id]!);
  }
  if (protectPartners) for (const id of [...keep]) for (const p of resonancePartners(data, file, id)) keep.add(p);
  return state.owned
    .filter((id) => !keep.has(id) && dismantleBlocked(state, id) === null && (includeModules || !data.items.get(id)?.module))
    .map((id) => ({ itemId: id, shards: gradeShards(data, file, id, ownedGrade(state, id)) }));
}

/** 일괄 분해 (bulkDismantlePlan의 장비를 모두 분해). 분해한 수와 받은 조각 */
export function bulkDismantle(
  data: GameData,
  file: DungeonsFile,
  state: ProgressState,
  keepBuildIds: string[],
  protectPartners = true,
  includeModules = false,
): { state: ProgressState; count: number; shards: number } {
  let next = state;
  let shards = 0;
  let count = 0;
  for (const { itemId } of bulkDismantlePlan(data, file, state, keepBuildIds, protectPartners, includeModules)) {
    const r = dismantleItem(data, file, next, itemId);
    if (!r) continue;
    next = r.state;
    shards += r.shards;
    count++;
  }
  return { state: next, count, shards };
}

/** 승급 비용 (가진 아이템을 한 등급 올림). 가지지 않았거나, 이미 가장 높은 등급이거나, 공명 상한에 막히면 null (capRequirement로 이유) */
export function promoteCost(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string, efficiency?: number): number | null {
  const item = data.items.get(itemId);
  if (!item || !state.owned.includes(itemId)) return null;
  const g = ownedGrade(state, itemId);
  if (g + 1 > gradeCap(data, file, state, itemId)) return null;
  const base = file.loot.promoteCost[g];
  if (base === undefined) return null;
  const cost = base * (file.loot.promoteGroupScale[itemGroup(data, item)] ?? 1);
  // efficiency를 주면 그 값(시뮬레이션), 아니면 목표 세팅 장비일 때 장착한 연마 모듈의 합
  const eff = efficiency ?? (targetItems(data, state).includes(itemId) ? targetPromoteEfficiency(data, state) : 0);
  return Math.max(1, Math.round(cost / (1 + eff)));
}

/**
 * 목표 세팅 승급 효율 (연마 모듈, 2026-12-07): 장착한 모듈의 targetDiscount 합(모듈 등급 배율 반영).
 * 목표 세팅 장비의 승급 비용 = 비용 ÷ (1 + 합) (회복 속도 방식이라 0이 되지 않음).
 * 예전 탐색 모듈(목표 드랍 보정)은 장비가 대부분 조각 승급으로 올라 4개를 껴도 파밍 판 수 -3%뿐이었음.
 */
export function targetPromoteEfficiency(data: GameData, state: ProgressState): number {
  let sum = 0;
  for (const m of collectModifiers(data, state.loadout, state.grades)) if (m.def.kind === 'stat' && m.def.stat === 'targetDiscount') sum += m.def.value;
  return sum;
}

/** 조각으로 승급 (공명으로 짝 장비도 따라 오를 수 있음, lifts). 할 수 없으면 null */
export function promoteWithResonance(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string, efficiency?: number): { state: ProgressState; lifts: ResonanceLift[] } | null {
  const cost = promoteCost(data, file, state, itemId, efficiency);
  if (cost === null || state.shards < cost) return null;
  return applyResonance(data, file, { ...state, shards: state.shards - cost, grades: withGrade(state.grades, itemId, ownedGrade(state, itemId) + 1) }, itemId);
}

/** 조각으로 승급. 할 수 없으면 null */
export function promoteItem(data: GameData, file: DungeonsFile, state: ProgressState, itemId: string, efficiency?: number): ProgressState | null {
  return promoteWithResonance(data, file, state, itemId, efficiency)?.state ?? null;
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
  // 교환한 장비도 새로 얻은 장비처럼 공명을 받음
  return grantItem(data, file, { ...state, shards: state.shards - cost }, itemId, 0).state;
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
 * 저장이 깨졌거나 형식이 다르면 새 진행 상태 (얻은 것을 잃지 않도록, 읽을 수 있는 값은 최대한 살림).
 * file을 주면 공명도 맞춤 (짝 장비 등급을 끌어올림)
 */
export function sanitizeProgress(data: GameData, raw: unknown, file?: DungeonsFile): ProgressState {
  if (!raw || typeof raw !== 'object') return startingProgress(data);
  const base = newProgress(data);
  const r = raw as Partial<ProgressState>;
  // 버전 4 이전 저장: 처음 지급 장비(모듈 포함)를 한 번 채움(분해한 뒤 다시 채우지 않게 한 번만). 버전 3 이전은 맨몸 1단계가 없어져 단계 기록을 한 칸씩 당김
  const version = typeof r.version === 'number' ? r.version : 0;
  const old = version < 4;
  const shiftStages = version < 3;
  // 없어진 예전 아이템은 그것을 대신하는 아이템으로 (획득은 영구)
  const renamed = new Map(data.raw.items.flatMap((item) => (item.replaces ?? []).map((old) => [old, item.id] as const)));
  const current = (id: unknown) => (typeof id === 'string' ? (renamed.get(id) ?? id) : id);
  const owned0 = Array.isArray(r.owned) ? [...new Set(r.owned.map(current).filter((id): id is string => typeof id === 'string' && data.items.has(id)))] : [];
  const owned = old ? [...new Set([...owned0, ...starterItems(data)])] : owned0;
  const cleanLoadout = (l: unknown): Loadout => {
    const out = emptyLoadout(data);
    if (!l || typeof l !== 'object') return out;
    for (const slot of data.slots) {
      const id = current((l as Record<string, unknown>)[slot.id]);
      if (typeof id !== 'string') continue;
      const item = data.items.get(id);
      if (item?.slotType === slot.slotType) out[slot.id] = id;
      // 예전 단일 장비 → 모듈로 이어받음: 그 부위의 모듈 소켓으로 옮김 (소켓이 비어 있으면)
      else if (item?.module) {
        const socket = data.slots.find((sl) => sl.slotType === item.slotType);
        if (socket && !out[socket.id]) out[socket.id] = id;
      }
    }
    return out;
  };
  const presets = Array.from({ length: PRESET_COUNT }, (_, i) => (Array.isArray(r.presets) && r.presets[i] ? cleanLoadout(r.presets[i]) : null));
  // 등급: 알 수 있는 아이템만, 정수 범위로 (예전 이름은 지금 아이템으로, 같은 아이템이 겹치면 높은 등급)
  const grades: ItemGrades = {};
  const topGrade = data.raw.grades.grades.length - 1;
  if (r.grades && typeof r.grades === 'object') {
    for (const [id0, g] of Object.entries(r.grades)) {
      const id = current(id0);
      if (typeof id !== 'string' || !data.items.has(id) || typeof g !== 'number' || !(g > 0)) continue;
      grades[id] = Math.max(grades[id] ?? 0, Math.min(topGrade, Math.floor(g)));
    }
  }
  const clears: ProgressState['clears'] = {};
  if (r.clears && typeof r.clears === 'object') {
    for (const [dId, byDiff] of Object.entries(r.clears)) {
      if (!byDiff || typeof byDiff !== 'object') continue;
      for (const [diffId0, rec] of Object.entries(byDiff)) {
        const n = Number(/^stage(\d+)$/.exec(diffId0)?.[1]);
        const diffId = shiftStages && n ? (n > 1 ? `stage${n - 1}` : null) : diffId0;
        if (!diffId) continue;
        if (rec && typeof rec.count === 'number' && rec.count > 0) {
          const clean: ClearRecord = { count: Math.floor(rec.count), bestTime: typeof rec.bestTime === 'number' ? rec.bestTime : Infinity };
          if (typeof rec.bestKills === 'number' && rec.bestKills > 0) clean.bestKills = Math.floor(rec.bestKills);
          (clears[dId] ??= {})[diffId] = clean;
        }
      }
    }
  }
  // 공명: 저장된 등급이 짝 장비의 공명보다 낮으면 끌어올림 (공명이 생기기 전 저장, 높은 등급부터 한 번)
  let resonated: ItemGrades = grades;
  if (file) {
    let s = { ...base, owned, grades };
    for (const id of [...owned].sort((a, b) => (grades[b] ?? 0) - (grades[a] ?? 0))) s = applyResonance(data, file, s, id).state;
    resonated = s.grades;
  }
  return {
    version: PROGRESS_VERSION,
    owned,
    grades: resonated,
    shards: typeof r.shards === 'number' && r.shards >= 0 ? Math.floor(r.shards) : 0,
    loadout: cleanLoadout(r.loadout),
    presets,
    clears,
    target: typeof r.target === 'string' && data.raw.balance.builds.some((b) => b.id === r.target) ? r.target : null,
    keepSetups: Array.isArray(r.keepSetups) ? [...new Set(r.keepSetups.filter((b): b is string => typeof b === 'string' && data.raw.balance.builds.some((x) => x.id === b)))] : [],
    targetDry: typeof r.targetDry === 'number' && r.targetDry >= 0 ? Math.floor(r.targetDry) : 0,
    runLog: sanitizeRunLog(r.runLog),
  };
}
