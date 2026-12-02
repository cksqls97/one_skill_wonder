import type { GameData } from '../../core/data/gameData';
import { visualsConfig as V } from './visuals';

/** 정비소·던전 드랍에서 아이템 이름 색: 세트 / 무기·보조무기 / 단일 장비 (data/visuals.json hub.colors) */
export function itemColor(data: GameData, itemId: string): string {
  const item = data.items.get(itemId);
  if (item?.setId) return V.hub.colors.set;
  if (item?.direction) return V.hub.colors.weapon;
  return V.hub.colors.single;
}

/** 걸린 시간 표시 (예: 1:23) */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '-';
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const hexColor = (color: string): number => parseInt(color.slice(1), 16);
