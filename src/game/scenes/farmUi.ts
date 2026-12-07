import type { GameData } from '../../core/data/gameData';
import { getAwakenings } from '../../core/items/loadout';
import type { ProgressState } from '../../core/progress/progress';
import { visualsConfig as V } from './visuals';

/** 정비소·던전 드랍에서 아이템 이름 색: 세트 / 무기·보조무기 / 단일 장비 (data/visuals.json hub.colors) */
export function itemColor(data: GameData, itemId: string): string {
  const item = data.items.get(itemId);
  if (item?.setId) return V.hub.colors.set;
  if (item?.direction) return V.hub.colors.weapon;
  return V.hub.colors.single;
}

/** 등급 이름과 색 (data/grades.json) */
export function gradeInfo(data: GameData, grade: number): { name: string; color: string; breakthrough: boolean } {
  const g = data.raw.grades.grades[Math.max(0, Math.min(data.raw.grades.grades.length - 1, grade))]!;
  return { name: g.name, color: g.color, breakthrough: g.breakthrough };
}

/** 등급을 붙인 아이템 이름 (예: "질풍 검기 투구 · 희귀") */
export function gradedName(data: GameData, itemId: string, grade: number): string {
  return `${data.items.get(itemId)?.name ?? itemId} · ${gradeInfo(data, grade).name}`;
}

/** 걸린 시간 표시 (예: 1:23) */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '-';
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const hexColor = (color: string): number => parseInt(color.slice(1), 16);

/**
 * 세트 각성이 오른 묶음 (예: "폭풍 회전 방어구 · 신화 각성! 공격력 +187", 색 = 새 각성 등급).
 * 같은 묶음(세트·무기 짝)의 각성 등급이 올랐을 때만: 세팅을 통째로 바꾼 것은 알리지 않음. 정비소 승급·장착, 던전 드랍·보상 카드가 같이 씀
 */
export function awakeningGains(data: GameData, before: ProgressState, after: ProgressState): { text: string; color: string }[] {
  const prev = new Map(getAwakenings(data, before.loadout, before.grades).map((a) => [a.id, a]));
  return getAwakenings(data, after.loadout, after.grades).flatMap((a) => {
    const p = prev.get(a.id);
    if (!p || a.grade <= p.grade) return [];
    const gi = gradeInfo(data, a.grade);
    return [{ text: `${a.name} · ${gi.name} 각성! 공격력 +${Math.round(a.attack - p.attack)}`, color: gi.color }];
  });
}
