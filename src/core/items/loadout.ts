import type { GameData } from '../data/gameData';
import type { ItemGrades, Loadout, ModifierDef } from '../data/types';

/** 수정자가 어디서 왔는지 (디버그 표시용). grade는 그 아이템(세트는 그 단계)의 등급 번호, breakthrough는 몇 번째 돌파로 붙었는지 */
export type ModifierSource =
  | { type: 'item'; id: string; name: string; slotId: string; grade?: number; breakthrough?: number }
  | { type: 'set'; id: string; name: string; tier: number; grade?: number; breakthrough?: number }
  | { type: 'awakening'; id: string; name: string; pieces: number; grade?: number; breakthrough?: undefined };

export interface SourcedModifier {
  def: ModifierDef;
  source: ModifierSource;
}

export interface SetStatus {
  setId: string;
  name: string;
  count: number;
  /** 정의된 모든 단계 */
  tiers: number[];
  /** 현재 활성화된 단계 */
  activeTiers: number[];
  /** 활성 단계마다 그 단계의 등급 번호 (필요한 피스 중 가장 낮은 등급) */
  tierGrades: Record<number, number>;
}

/** 등급 번호 g까지 지난 돌파 등급 수 (일반 = 0) */
export function breakthroughLevel(data: GameData, grade: number): number {
  return data.raw.grades.grades.slice(1, grade + 1).filter((g) => g.breakthrough).length;
}

/** 아이템 등급 (없으면 일반, 범위 밖이면 가장 가까운 등급) */
export function gradeOf(data: GameData, grades: ItemGrades | undefined, itemId: string): number {
  const g = grades?.[itemId] ?? 0;
  return Math.max(0, Math.min(data.raw.grades.grades.length - 1, Math.floor(g)));
}

/** 아이템 하나가 혼자 받는 등급 공격력 (나머지 awakening.share 몫은 세트 각성으로) */
export function itemGradeAttack(data: GameData, grade: number): number {
  return (data.raw.grades.grades[grade]?.attack ?? 0) * (1 - data.raw.grades.awakening.share);
}

/**
 * 세트 각성 묶음 하나: 세트(효과가 켜진 피스 2개 이상) 또는 세트가 없는 부위 묶음(무기·보조무기, 모든 부위가 차 있을 때).
 * grade = 묶음 피스 중 가장 낮은 등급(각성 등급), attack = 그 각성이 주는 공격력,
 * next = 다음 등급 각성까지 올려야 할 부위와 그때 더해지는 공격력 (최고 등급이면 null)
 */
export interface AwakeningStatus {
  id: string;
  name: string;
  kind: 'set' | 'pair';
  slotIds: string[];
  grade: number;
  attack: number;
  next: { grade: number; slotIds: string[]; attack: number } | null;
}

/** 장착한 장비의 세트 각성 상태 */
export function getAwakenings(data: GameData, loadout: Loadout, grades?: ItemGrades): AwakeningStatus[] {
  const gf = data.raw.grades;
  const share = gf.awakening.share;
  const top = gf.grades.length - 1;
  const groups: { id: string; name: string; kind: 'set' | 'pair'; slotIds: string[] }[] = [];
  // 세트: 같은 아이템을 여러 부위에 껴도 1피스 (getSetStatuses와 같음)
  const bySet = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const slot of data.slots) {
    const itemId = loadout[slot.id];
    if (!itemId || seen.has(itemId)) continue;
    seen.add(itemId);
    const setId = data.items.get(itemId)?.setId;
    if (setId) bySet.set(setId, [...(bySet.get(setId) ?? []), slot.id]);
  }
  for (const [setId, slotIds] of bySet) {
    const set = data.sets.get(setId)!;
    const minTier = Math.min(...Object.keys(set.tiers).map(Number));
    if (slotIds.length >= minTier) groups.push({ id: setId, name: set.name, kind: 'set', slotIds });
  }
  for (const pair of gf.awakening.pairs) {
    const slotIds = data.slots.filter((sl) => pair.slotGroups.includes(sl.group)).map((sl) => sl.id);
    if (slotIds.length > 0 && slotIds.every((id) => !!loadout[id])) groups.push({ id: pair.id, name: pair.name, kind: 'pair', slotIds });
  }
  const atk = (g: number) => share * (gf.grades[g]?.attack ?? 0);
  return groups.map((grp) => {
    const pieceGrade = (slotId: string) => gradeOf(data, grades, loadout[slotId]!);
    const grade = Math.min(...grp.slotIds.map(pieceGrade));
    const n = grp.slotIds.length;
    const next =
      grade < top ? { grade: grade + 1, slotIds: grp.slotIds.filter((id) => pieceGrade(id) <= grade), attack: (atk(grade + 1) - atk(grade)) * n } : null;
    return { ...grp, grade, attack: atk(grade) * n, next };
  });
}

/** 모든 아이템을 같은 등급으로 (밸런스 검증, 디버그 패널) */
export function uniformGrades(data: GameData, grade: number): ItemGrades {
  return Object.fromEntries([...data.items.keys()].map((id) => [id, grade]));
}

/** 장착. 원래 장비 상태는 바꾸지 않고 새 상태를 돌려줍니다. */
export function equip(data: GameData, loadout: Loadout, slotId: string, itemId: string | null): Loadout {
  const slot = data.slots.find((s) => s.id === slotId);
  if (!slot) throw new Error(`알 수 없는 부위: ${slotId}`);
  if (itemId !== null) {
    const item = data.items.get(itemId);
    if (!item) throw new Error(`알 수 없는 아이템: ${itemId}`);
    if (item.slotType !== slot.slotType) throw new Error(`${item.name}은(는) ${slot.name} 부위에 낄 수 없음`);
  }
  return { ...loadout, [slotId]: itemId };
}

/** 장착한 장비에서 세트 상태를 계산합니다. */
export function getSetStatuses(data: GameData, loadout: Loadout, grades?: ItemGrades): SetStatus[] {
  // 같은 아이템을 여러 부위에 껴도(같은 slotType 부위가 둘 이상일 때) 1피스로 셉니다.
  const pieces = new Map<string, number[]>();
  for (const itemId of new Set(Object.values(loadout))) {
    const setId = itemId ? data.items.get(itemId)?.setId : undefined;
    if (setId) pieces.set(setId, [...(pieces.get(setId) ?? []), gradeOf(data, grades, itemId!)]);
  }
  return [...pieces].map(([setId, pieceGrades]) => {
    const set = data.sets.get(setId)!;
    const tiers = Object.keys(set.tiers).map(Number).sort((a, b) => a - b);
    const count = pieceGrades.length;
    const activeTiers = tiers.filter((t) => t <= count);
    // n피스 단계의 등급 = 등급이 높은 피스 n개 중 가장 낮은 등급
    const sorted = [...pieceGrades].sort((a, b) => b - a);
    const tierGrades = Object.fromEntries(activeTiers.map((t) => [t, sorted[t - 1]!]));
    return { setId, name: set.name, count, tiers, activeTiers, tierGrades };
  });
}

/**
 * 스킬별 투자 장비 수: 장착한 장비 중 그 스킬을 겨냥한 장비 개수.
 * 스킬 특화 세트 장비는 세트의 특화 스킬, 그 밖의 장비는 수정자가 스킬을 직접 지정하면 그 스킬로 셉니다.
 * 태그 계열(예: 검술 계열 세트, 투사체 태그)이나 범용 장비는 어느 스킬에도 세지 않습니다.
 * 장비 한 개는 한 스킬에 한 번만 셉니다.
 */
export function skillInvestment(data: GameData, loadout: Loadout): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const itemId of new Set(Object.values(loadout))) {
    const item = itemId ? data.items.get(itemId) : undefined;
    if (!item) continue;
    const skills = new Set<string>();
    const focus = item.setId ? data.sets.get(item.setId)?.focus : undefined;
    if (focus?.scope === 'skill') skills.add(focus.target);
    for (const m of item.modifiers) if (m.scope === 'skill' && m.target) skills.add(m.target);
    for (const s of skills) counts[s] = (counts[s] ?? 0) + 1;
  }
  return counts;
}

/**
 * 장착한 장비와 활성 세트 단계의 모든 수정자를 모읍니다.
 * 등급(grades, 없으면 모두 일반): 아이템마다 그 등급 공격력의 (1 - 각성 몫)이 더해지고(나머지는 세트 각성으로), 돌파 등급을 지난 만큼 breakthrough 수정자가 누적됨.
 * 세트 단계의 돌파는 그 단계의 등급(SetStatus.tierGrades)을 따름.
 */
export function collectModifiers(data: GameData, loadout: Loadout, grades?: ItemGrades): SourcedModifier[] {
  const result: SourcedModifier[] = [];
  for (const slot of data.slots) {
    const itemId = loadout[slot.id];
    if (!itemId) continue;
    const item = data.items.get(itemId)!;
    const grade = gradeOf(data, grades, item.id);
    const source = { type: 'item' as const, id: item.id, name: item.name, slotId: slot.id, grade };
    // 모듈: 등급 공격력·돌파 대신 수치에 moduleScale[등급]을 곱함
    if (item.module) {
      const k = data.raw.grades.moduleScale[grade] ?? 1;
      for (const def of item.modifiers) result.push({ def: def.kind === 'stat' ? { ...def, value: def.value * k } : def, source });
      continue;
    }
    for (const def of item.modifiers) result.push({ def, source });
    const gradeAttack = itemGradeAttack(data, grade);
    if (gradeAttack > 0) result.push({ def: { kind: 'stat', scope: 'global', stat: 'attack', op: 'flat', value: gradeAttack }, source });
    const level = breakthroughLevel(data, grade);
    (item.breakthrough ?? []).slice(0, level).forEach((mods, i) => {
      for (const def of mods) result.push({ def, source: { ...source, breakthrough: i + 1 } });
    });
  }
  for (const status of getSetStatuses(data, loadout, grades)) {
    const set = data.sets.get(status.setId)!;
    for (const tier of status.activeTiers) {
      const grade = status.tierGrades[tier] ?? 0;
      const source = { type: 'set' as const, id: set.id, name: set.name, tier, grade };
      for (const def of set.tiers[String(tier)] ?? []) result.push({ def, source });
      const level = breakthroughLevel(data, grade);
      (set.breakthrough?.[String(tier)] ?? []).slice(0, level).forEach((mods, i) => {
        for (const def of mods) result.push({ def, source: { ...source, breakthrough: i + 1 } });
      });
    }
  }
  // 세트 각성: 묶음이 모두 그 등급이 되어야 들어오는 등급 공격력 몫
  for (const aw of getAwakenings(data, loadout, grades)) {
    if (aw.attack <= 0) continue;
    result.push({
      def: { kind: 'stat', scope: 'global', stat: 'attack', op: 'flat', value: aw.attack },
      source: { type: 'awakening', id: aw.id, name: aw.name, pieces: aw.slotIds.length, grade: aw.grade },
    });
  }
  return result;
}

/** 모든 모듈 소켓에 그 갈래(kind) 모듈을 낀 장비 (처음 지급 장비처럼 화력 모듈, 테스트·시뮬레이션의 실제 장비) */
export function withModules(data: GameData, loadout: Loadout, kind: 'fire' | 'guard' | 'farm' = 'fire'): Loadout {
  const out: Loadout = { ...loadout };
  for (const slot of data.slots) {
    const m = data.raw.items.find((i) => i.slotType === slot.slotType && i.module?.kind === kind);
    if (m) out[slot.id] = m.id;
  }
  return out;
}
