import * as Phaser from 'phaser';
import type { GameData } from '../../core/data/gameData';
import type { ItemDef } from '../../core/data/types';
import { gradeInfo, hexColor } from './farmUi';
import { visualsConfig as V } from './visuals';

/**
 * 장비 칸 그리기 (정비소·던전 드랍 알림·결과 화면·보상 카드가 같이 씀).
 * 부위 아이콘(data/visuals.json hub.items.slotIcons)을 아이템 색으로 물들이고, 테두리 = 등급 색, 오른쪽 아래 스킬 배지,
 * 세트 장비는 오른쪽 위 금색 삼각형, 장착 중이면 왼쪽 위 E. 아이콘 그림이 없으면 부위 이름 글자로 대신 그림.
 */

/** 잘린 모서리 사각형 꼭짓점 (왼쪽 위·오른쪽 아래를 자름) */
export function cutRect(x: number, y: number, w: number, h: number, cut: number): Phaser.Math.Vector2[] {
  const P = Phaser.Math.Vector2;
  return [new P(x + cut, y), new P(x + w, y), new P(x + w, y + h - cut), new P(x + w - cut, y + h), new P(x, y + h), new P(x, y + cut)];
}

/** 아이템 색 (아이콘을 물들이는 색): 스킬 장비 = 스킬 색, 상황 세트 = 세트 색, 단일 = 회색 */
export function itemTint(data: GameData, item: ItemDef): string {
  const it = V.hub.items;
  if (item.module) return it.moduleTints[item.module.kind];
  if (item.direction) return it.skillTints[item.direction.skillId] ?? it.singleTint;
  if (item.setId) {
    if (it.setTints[item.setId]) return it.setTints[item.setId]!;
    const set = data.sets.get(item.setId);
    if (set?.focus.scope === 'skill') return it.skillTints[set.focus.target] ?? it.singleTint;
  }
  return it.singleTint;
}

/** 아이템의 배지 아이콘 (무기류 = 그 방향 아이콘, 스킬 세트 = 스킬 기본 아이콘, 모듈 = 그 부위 아이콘) */
export function itemBadge(data: GameData, item: ItemDef): string | undefined {
  // 모듈: 어느 부위 소켓인지 (그 부위 아이콘)
  if (item.module) return V.hub.items.slotIcons[item.slotType.replace(/^module_/, '')];
  if (item.direction) return V.icons[item.direction.skillId]?.[item.direction.dir];
  if (item.setId) {
    const set = data.sets.get(item.setId);
    if (set?.focus.scope === 'skill') return V.icons[set.focus.target]?.base;
  }
  return undefined;
}

export interface CellOptions {
  /** 빈 칸일 때 부위 (아이콘 모양) */
  slotType?: string;
  grade?: number;
  equipped?: boolean;
  dim?: boolean;
  selected?: boolean;
  locked?: boolean;
  /** 지금 조각으로 승급할 수 있음 (왼쪽 아래 초록 ▲) */
  promotable?: boolean;
  /** 새로 얻음 (왼쪽 위 NEW, 장착 표시가 없을 때) */
  isNew?: boolean;
  /** 글자 해상도 (화면 확대 배율) */
  resolution: number;
  depth?: number;
}

/** 장비 칸을 그리고 만든 오브젝트를 돌려줌 (지울 때 destroy) */
export function drawItemCell(scene: Phaser.Scene, data: GameData, x: number, y: number, size: number, itemId: string | null, opts: CellOptions): Phaser.GameObjects.GameObject[] {
  const c = V.hub.colors;
  const out: Phaser.GameObjects.GameObject[] = [];
  const depth = opts.depth ?? 0;
  const item = itemId ? data.items.get(itemId) : undefined;
  const slotType = item?.slotType ?? opts.slotType ?? '';
  const g = scene.add.graphics().setDepth(depth);
  out.push(g);
  const gradeColor = item ? gradeInfo(data, opts.grade ?? 0).color : c.border;
  const pts = cutRect(x, y, size, size, Math.max(3, size / 7));
  g.fillStyle(hexColor('#0a0d18'), 1).fillPoints(pts, true);
  if (item && !opts.dim) g.fillStyle(hexColor(gradeColor), 0.12).fillPoints(cutRect(x + 2, y + 2, size - 4, size - 4, Math.max(2, size / 8)), true);
  g.lineStyle(opts.selected ? 2 : 1, hexColor(opts.selected ? c.accent : gradeColor), item ? (opts.dim ? 0.45 : 1) : 0.6).strokePoints(pts, true, true);
  const text = (tx: number, ty: number, s: string, color: string, fontSize: number) => {
    const t = scene.add.text(tx, ty, s, { fontFamily: 'sans-serif', fontSize: `${fontSize}px`, color, resolution: opts.resolution, fontStyle: 'bold' }).setOrigin(0.5).setDepth(depth);
    out.push(t);
    return t;
  };
  const iconKey = V.hub.items.slotIcons[slotType];
  if (iconKey && scene.textures.exists(iconKey)) {
    const img = scene.add.image(x + size / 2, y + size / 2, iconKey, 0).setDisplaySize(size - 6, size - 6).setDepth(depth);
    img.setTint(hexColor(item ? itemTint(data, item) : c.border)).setAlpha(item ? (opts.dim ? 0.35 : 1) : 0.6);
    out.push(img);
  } else {
    const name = data.slots.find((s) => s.slotType === slotType)?.name ?? slotType;
    text(x + size / 2, y + size / 2, name.slice(0, 2), item ? itemTint(data, item) : c.dim, Math.max(8, Math.round(size / 4))).setAlpha(item ? (opts.dim ? 0.4 : 1) : 0.6);
  }
  if (item) {
    const badge = itemBadge(data, item);
    if (badge && scene.textures.exists(badge)) {
      const b = Math.max(10, Math.round(size / 3));
      const img = scene.add.image(x + size - 7, y + size - 7, badge, 0).setDisplaySize(b, b).setDepth(depth).setAlpha(opts.dim ? 0.4 : 1);
      out.push(img);
    }
    if (item.setId) g.fillStyle(hexColor(c.set), opts.dim ? 0.4 : 1).fillTriangle(x + size - 9, y + 2, x + size - 2, y + 2, x + size - 2, y + 9);
  }
  if (opts.equipped) {
    g.fillStyle(hexColor(c.good), 1).fillRect(x + 2, y + 2, 9, 9);
    text(x + 6.5, y + 6.5, 'E', c.background, 7);
  }
  if (opts.locked) text(x + size / 2, y + size - 8, '미보유', c.dim, 7).setFontStyle('normal');
  if (opts.promotable && item) {
    g.fillStyle(hexColor(c.good), 1).fillTriangle(x + 2, y + size - 2, x + 10, y + size - 2, x + 6, y + size - 9);
  }
  if (opts.isNew && item && !opts.equipped) {
    g.fillStyle(hexColor(c.set), 1).fillRect(x + 1, y + 1, 17, 8);
    text(x + 9.5, y + 5, 'NEW', c.background, 6);
  }
  return out;
}
