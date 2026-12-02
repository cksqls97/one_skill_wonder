import type { GameData } from '../data/gameData';
import type { ItemDef, SetDef } from '../data/types';

/**
 * 장비 안내 문구. 세트 이름은 스킬과 무관할 수 있으므로,
 * 어떤 스킬(또는 계열) 특화인지 구분자를 따로 붙여 안내합니다.
 */

export function tagName(data: GameData, tagId: string): string {
  return data.tags.get(tagId)?.name ?? tagId;
}

/** 예: "회오리 베기 특화", "베기 계열", "보스전 특화" */
export function setFocusLabel(data: GameData, set: SetDef): string {
  const f = set.focus;
  if (f.scope === 'skill') return `${data.skills.get(f.target)?.name ?? f.target} 특화`;
  if (f.scope === 'scenario') return `${f.label} 특화`;
  return `${tagName(data, f.target)} 계열`;
}

/** 아이템 구분자. 예: "세트 · 회오리 베기 특화", "회오리 베기 a방향", 단일 장비는 빈 문자열 */
export function itemFocusLabel(data: GameData, item: ItemDef): string {
  if (item.setId) {
    const set = data.sets.get(item.setId);
    return set ? `세트 · ${setFocusLabel(data, set)}` : '세트';
  }
  if (item.direction) {
    const skillName = data.skills.get(item.direction.skillId)?.name ?? item.direction.skillId;
    return `${skillName} ${item.direction.dir}방향`;
  }
  return '';
}
