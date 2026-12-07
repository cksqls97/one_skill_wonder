import * as Phaser from 'phaser';
import { manifest, visualsConfig as V } from './scenes/visuals';

/**
 * 외형 (2026-12-05): 캐릭터 선택 + 염색. 전투와 무관한 화면 설정이라 진행 저장과 따로 브라우저에 저장.
 * 캐릭터 = 시트 이름 앞부분(prefix)이 다른 그림 묶음 (data/visuals.json appearance.characters).
 * 염색 = 영역(주색·보조·네온)에 속한 팔레트 색의 색조·채도를 고른 색으로 바꾸고 밝기는 그대로 (도트 명암 유지).
 * 염색한 그림은 불러온 시트를 캔버스에서 색만 바꾼 사본(새 텍스처 + manifest 별칭 + 애니메이션)으로 만듦.
 */
export type DyeRegion = 'main' | 'sub' | 'neon';
export const DYE_REGIONS: DyeRegion[] = ['main', 'sub', 'neon'];
export interface AppearanceChoice {
  character: string;
  /** 영역 → 고른 색(#rrggbb). 없으면 기본 색 */
  colors: Partial<Record<DyeRegion, string>>;
}

const STORAGE_KEY = 'projectone.appearance';

export function defaultAppearance(): AppearanceChoice {
  return { character: V.appearance.characters[0]!.id, colors: {} };
}

export function loadAppearance(): AppearanceChoice {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultAppearance();
    const j = JSON.parse(raw) as Partial<AppearanceChoice>;
    const ch = V.appearance.characters.find((c) => c.id === j.character);
    if (!ch) return defaultAppearance();
    const colors: AppearanceChoice['colors'] = {};
    for (const r of DYE_REGIONS) {
      const c = j.colors?.[r];
      if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) colors[r] = c.toLowerCase();
    }
    return { character: ch.id, colors };
  } catch {
    return defaultAppearance();
  }
}

export function saveAppearance(a: AppearanceChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(a));
  } catch {
    // 저장소를 못 쓰면 이번 실행에서만 유지
  }
}

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255].map(Math.round) as [number, number, number];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255)) as [number, number, number];
}

/** 영역 색 → 바꿀 색 표 (원래 색 0xRRGGBB → 새 색). 밝기는 원래 색, 색조·채도는 고른 색 */
export function dyeTable(characterId: string, colors: AppearanceChoice['colors']): Map<number, [number, number, number]> {
  const ch = V.appearance.characters.find((c) => c.id === characterId);
  const table = new Map<number, [number, number, number]>();
  if (!ch) return table;
  for (const r of DYE_REGIONS) {
    const target = colors[r];
    if (!target) continue;
    const [th, ts] = toHsl(...rgb(target));
    for (const src of ch.regions[r]) {
      const [sr, sg, sb] = rgb(src);
      const [, , sl] = toHsl(sr, sg, sb);
      table.set((sr << 16) | (sg << 8) | sb, fromHsl(th, ts, sl));
    }
  }
  return table;
}

const dyeTag = (colors: AppearanceChoice['colors']) => DYE_REGIONS.map((r) => (colors[r] ?? '-').replace('#', '')).join('_');

/** 이 캐릭터의 시트 키들 (다른 캐릭터의 더 긴 prefix로 시작하는 키는 뺌. 예: player_ 와 player_f1_) */
function characterKeys(prefix: string): string[] {
  const others = V.appearance.characters.map((c) => c.prefix).filter((p) => p !== prefix && p.startsWith(prefix));
  return Object.keys(manifest).filter((k) => k.startsWith(`${prefix}_`) && !k.includes('__dye_') && manifest[k]!.kind === 'character' && !others.some((o) => k.startsWith(`${o}_`)));
}

/** 플레이어 시트 애니메이션 (DungeonScene.createAnims와 같은 규칙) */
function ensureAnims(anims: Phaser.Animations.AnimationManager, key: string): void {
  const s = manifest[key]!;
  for (const [name, [start, end]] of Object.entries(s.anims ?? {})) {
    if (anims.exists(`${key}:${name}`)) continue;
    const fps = name === 'idle' ? V.player.idleFps : V.player.runFps;
    const loop = name === 'idle' || name === 'run';
    anims.create({ key: `${key}:${name}`, frames: anims.generateFrameNumbers(key, { start, end }), frameRate: fps, repeat: loop ? -1 : 0 });
  }
}

/**
 * 외형 적용: 플레이어 시트 앞부분(V.player.prefix)을 고른 캐릭터로, 염색이 있으면 색 바꾼 사본을 만들어 그 앞부분으로.
 * 시트가 아직 불러와지지 않았으면(텍스처 없음) 염색은 건너뜀.
 */
export function applyAppearance(scene: Phaser.Scene, a: AppearanceChoice): void {
  const ch = V.appearance.characters.find((c) => c.id === a.character && !c.pending) ?? V.appearance.characters[0]!;
  const keys = characterKeys(ch.prefix);
  // 시트가 없는 캐릭터(아직 그림 없음)는 기본 캐릭터로
  if (keys.length === 0) {
    V.player.prefix = V.appearance.characters[0]!.prefix;
    return;
  }
  const table = dyeTable(ch.id, a.colors);
  if (table.size === 0) {
    V.player.prefix = ch.prefix;
    return;
  }
  const dyed = `${ch.prefix}__dye_${dyeTag(a.colors)}`;
  for (const key of keys) {
    const newKey = dyed + key.slice(ch.prefix.length);
    if (!scene.textures.exists(newKey)) {
      if (!scene.textures.exists(key)) return;
      const src = scene.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
      const canvas = document.createElement('canvas');
      canvas.width = src.width;
      canvas.height = src.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(src, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const to = table.get((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
        if (to) [d[i], d[i + 1], d[i + 2]] = to;
      }
      ctx.putImageData(img, 0, 0);
      const m = manifest[key]!;
      scene.textures.addSpriteSheet(newKey, canvas as unknown as HTMLImageElement, { frameWidth: m.frameWidth, frameHeight: m.frameHeight });
    }
    manifest[newKey] ??= manifest[key]!;
    ensureAnims(scene.anims, newKey);
  }
  V.player.prefix = dyed;
}
