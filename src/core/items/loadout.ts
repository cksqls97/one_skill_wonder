import type { GameData } from '../data/gameData';
import type { Loadout, ModifierDef } from '../data/types';

/** 수정자가 어디서 왔는지 (디버그 표시용) */
export type ModifierSource =
  | { type: 'item'; id: string; name: string; slotId: string }
  | { type: 'set'; id: string; name: string; tier: number };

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
export function getSetStatuses(data: GameData, loadout: Loadout): SetStatus[] {
  // 같은 아이템을 여러 부위에 껴도(같은 slotType 부위가 둘 이상일 때) 1피스로 셉니다.
  const counts = new Map<string, number>();
  for (const itemId of new Set(Object.values(loadout))) {
    const setId = itemId ? data.items.get(itemId)?.setId : undefined;
    if (setId) counts.set(setId, (counts.get(setId) ?? 0) + 1);
  }
  return [...counts].map(([setId, count]) => {
    const set = data.sets.get(setId)!;
    const tiers = Object.keys(set.tiers).map(Number).sort((a, b) => a - b);
    return { setId, name: set.name, count, tiers, activeTiers: tiers.filter((t) => t <= count) };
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

/** 장착한 장비와 활성 세트 단계의 모든 수정자를 모읍니다. */
export function collectModifiers(data: GameData, loadout: Loadout): SourcedModifier[] {
  const result: SourcedModifier[] = [];
  for (const slot of data.slots) {
    const itemId = loadout[slot.id];
    if (!itemId) continue;
    const item = data.items.get(itemId)!;
    for (const def of item.modifiers) {
      result.push({ def, source: { type: 'item', id: item.id, name: item.name, slotId: slot.id } });
    }
  }
  for (const status of getSetStatuses(data, loadout)) {
    const set = data.sets.get(status.setId)!;
    for (const tier of status.activeTiers) {
      for (const def of set.tiers[String(tier)] ?? []) {
        result.push({ def, source: { type: 'set', id: set.id, name: set.name, tier } });
      }
    }
  }
  return result;
}
