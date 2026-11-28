import manifestRaw from '../../../public/assets/sprites/manifest.json';
import visualsRaw from '../../../data/visuals.json';
import type { SandboxConfig } from '../sim/config';

/**
 * 화면 설정 (data/visuals.json)과 스프라이트 목록 (public/assets/sprites/manifest.json, tools/art/process.mjs가 생성).
 * Phaser를 import하지 않아 테스트에서 검증할 수 있습니다.
 */

export interface SheetMeta {
  file: string;
  kind: 'character' | 'effect' | 'icon' | 'tiles' | 'ui';
  frameWidth: number;
  frameHeight: number;
  frames: number;
  /** 캐릭터 시트 안의 동작 구간 [첫 프레임, 마지막 프레임] */
  anims?: Record<string, [number, number]>;
  /** 캐릭터 발 위치 (프레임 높이 대비) */
  originY?: number;
}
export type Manifest = Record<string, SheetMeta>;

export interface FxDef {
  sheet: string;
  /** once: 연출 진행도(t)에 맞춰 한 번, loop: 경과 시간(age)으로 반복 */
  mode: 'once' | 'loop';
  /** 도형 크기 대비 스프라이트 크기 */
  scale: number;
  /** 스프라이트 그림 자체의 기울기 보정(도) */
  rotationDeg?: number;
  /** ground: 캐릭터 아래(바닥에 깔리는 범위 효과), 없으면 캐릭터 위 */
  layer?: 'ground';
  /** 불투명도 (0~1). 한 번 재생하는 연출은 끝부분에서 서서히 사라짐 */
  alpha: number;
}

export interface VisualsConfig {
  view: { width: number; height: number };
  fxFps: number;
  player: { prefix: string; idleFps: number; runFps: number; skillMotions: Record<string, string> };
  enemies: { walkFps: number; idleFps: number; sprites: Record<string, string> };
  shadow: { alpha: number; widthRatio: number; heightRatio: number };
  /** 이펙트 키(sim 도형의 key) → 스프라이트 */
  fx: Record<string, FxDef>;
  /** 그리지 않을 이펙트 키 (다른 연출이 대신 보여줌) */
  hidden: string[];
  /** 스킬 ID → 아이콘 시트 */
  icons: Record<string, string>;
  floor: { sheet: string; base: number[]; decals: number[]; decalChance: number; seed: number };
  /** cameraMargin: 카메라가 경기장 밖으로 더 볼 수 있는 여백(px, 벽 근처에서도 플레이어가 가운데에 가깝게) */
  arena: { cameraMargin: number; borderColor: string; borderWidth: number; borderAlpha: number };
  hud: { slotGap: number; bottomMargin: number; fontSize: number; bossBarTop: number };
}

export const manifest = manifestRaw as unknown as Manifest;
export const visualsConfig = visualsRaw as VisualsConfig;

export const DIRECTIONS = ['down', 'up', 'right'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** UI 부품 (tools/art/sprites.json의 ui.parts) */
export const UI_PARTS = ['slot_ready', 'slot_active', 'slot_cooldown', 'bar_frame', 'bar_fill', 'panel', 'enemy_bar_frame'] as const;

/** 방향 각도 → 시트 방향 (왼쪽은 오른쪽 시트를 뒤집음) */
export function directionOf(angle: number): { dir: Direction; flip: boolean } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (Math.abs(c) >= Math.abs(s)) return { dir: 'right', flip: c < 0 };
  return { dir: s > 0 ? 'down' : 'up', flip: false };
}

export const playerSheet = (v: VisualsConfig, motion: string, dir: Direction) => `${v.player.prefix}_${motion}_${dir}`;
export const enemySheet = (v: VisualsConfig, kind: string, dir: Direction) => `${v.enemies.sprites[kind]}_idle_walk_${dir}`;

/** 설정이 가리키는 스프라이트가 모두 있는지 */
export function validateVisuals(v: VisualsConfig, m: Manifest, sandbox: SandboxConfig, skillIds: string[]): string[] {
  const errors: string[] = [];
  const need = (key: string, kind: SheetMeta['kind'], where: string) => {
    const s = m[key];
    if (!s) errors.push(`${where}: 스프라이트 ${key} 없음 (node tools/art/process.mjs 실행 필요)`);
    else if (s.kind !== kind) errors.push(`${where}: ${key}는 ${kind}가 아니라 ${s.kind}`);
  };
  const motions = new Set(['idle', 'run', ...Object.values(v.player.skillMotions)]);
  for (const motion of motions) for (const dir of DIRECTIONS) need(playerSheet(v, motion, dir), 'character', `player.${motion}`);
  for (const id of skillIds) if (!v.player.skillMotions[id]) errors.push(`player.skillMotions: 스킬 ${id}의 동작 없음`);
  for (const [key, fx] of Object.entries(v.fx)) {
    need(fx.sheet, 'effect', `fx.${key}`);
    if (fx.mode !== 'once' && fx.mode !== 'loop') errors.push(`fx.${key}.mode는 once 또는 loop`);
    if (!(fx.scale > 0)) errors.push(`fx.${key}.scale은 0보다 커야 함`);
    if (!(fx.alpha > 0 && fx.alpha <= 1)) errors.push(`fx.${key}.alpha는 0 초과 1 이하`);
  }
  for (const [skillId, icon] of Object.entries(v.icons)) {
    if (!skillIds.includes(skillId)) errors.push(`icons: 알 수 없는 스킬 ${skillId}`);
    need(icon, 'icon', `icons.${skillId}`);
  }
  for (const m2 of sandbox.modes) {
    for (const g of m2.groups) {
      if (!v.enemies.sprites[g.sprite]) errors.push(`enemies.sprites: 샌드박스 적 종류 ${g.sprite} 없음`);
      else for (const dir of DIRECTIONS) need(enemySheet(v, g.sprite, dir), 'character', `enemies.${g.sprite}`);
    }
  }
  need(v.floor.sheet, 'tiles', 'floor');
  const tiles = m[v.floor.sheet]?.frames ?? 0;
  for (const i of [...v.floor.base, ...v.floor.decals]) if (!(i >= 0 && i < tiles)) errors.push(`floor: 타일 번호 ${i}가 범위 밖`);
  for (const part of UI_PARTS) need(`ui_${part}`, 'ui', 'hud');
  return errors;
}
