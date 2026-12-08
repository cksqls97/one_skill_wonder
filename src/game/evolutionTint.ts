import type * as Phaser from 'phaser';
import { manifest, visualsConfig as V, type EvolutionColor } from './scenes/visuals';

/**
 * 진화 단계 색 (2026-12-08): 출정에서 지금 형태의 진화 단계마다 스킬 이펙트 색을 바꿈 (결투/소탕 형태의 색 차이 대신).
 * 세팅 색 시트(이름이 __스킬_a|b로 끝나는 시트: 형태 변형·궁극기)를 불러온 그림에서 색조만 바꾼 사본으로 만듦.
 * 규칙은 tools/art/process.mjs recolors와 같음: 채도·밝기가 낮은 픽셀(흰 중심·외곽선)은 그대로, 밝기 단계 사이에서
 * 어두운 쪽은 primary, 밝은 쪽은 secondary 색조 (채도·밝기는 원래 그대로라 도트 명암 유지).
 */
const SETUP_SHEET = /__[a-z]+_[ab]$/;

const hexRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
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

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l].map((v) => Math.round(v * 255)) as [number, number, number];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255)) as [number, number, number];
}

/** RGBA 픽셀(제자리)을 두 색조로 (process.mjs recolors와 같은 규칙, 같은 색은 한 번만 계산) */
export function recolorPixels(data: Uint8ClampedArray, color: EvolutionColor, rule: { minSaturation: number; minLightness: number; splitShare: number }): void {
  // 색마다 개수 (도트 그림은 색 수가 적음)
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const c = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const targets: { c: number; s: number; l: number; n: number }[] = [];
  for (const [c, n] of counts) {
    const [, s, l] = rgbToHsl(c >> 16, (c >> 8) & 255, c & 255);
    if (s < rule.minSaturation || l < rule.minLightness) continue;
    targets.push({ c, s, l, n });
  }
  if (targets.length === 0) return;
  // 밝기 단계 사이 경계 중 어두운 쪽 비율이 splitShare에 가장 가까운 곳
  const total = targets.reduce((sum, t) => sum + t.n, 0);
  const levels = [...new Set(targets.map((t) => t.l))].sort((a, b) => a - b);
  let split = Infinity;
  let best = Infinity;
  for (let k = 1; k < levels.length; k++) {
    const below = targets.filter((t) => t.l < levels[k]!).reduce((sum, t) => sum + t.n, 0) / total;
    if (Math.abs(below - rule.splitShare) < best) {
      best = Math.abs(below - rule.splitShare);
      split = levels[k]!;
    }
  }
  const [h1] = rgbToHsl(...hexRgb(color.primary));
  const [h2] = rgbToHsl(...hexRgb(color.secondary));
  const table = new Map<number, [number, number, number]>();
  for (const t of targets) table.set(t.c, hslToRgb(t.l >= split ? h2 : h1, t.s, t.l));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const to = table.get((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
    if (to) [data[i], data[i + 1], data[i + 2]] = to;
  }
}

/** 진화 단계의 색 (0 이하 = 없음, 정해진 단계 뒤는 변이 색) */
export function evolutionColor(step: number): { index: number; color: EvolutionColor } | null {
  const ec = V.evolutionColors;
  if (step <= 0) return null;
  if (step <= ec.steps.length) return { index: step, color: ec.steps[step - 1]! };
  return { index: ec.steps.length + 1, color: ec.mutation };
}

/** 이 시트를 진화 단계 색으로 바꾼 사본의 키 (세팅 색 시트가 아니거나 단계 0이면 그대로). 처음 쓸 때 한 번 만듦 */
export function evolutionSheet(scene: Phaser.Scene, sheet: string, step: number): string {
  const ev = evolutionColor(step);
  if (!ev || !SETUP_SHEET.test(sheet)) return sheet;
  const key = `${sheet}@evo${ev.index}`;
  if (scene.textures.exists(key)) return key;
  if (!scene.textures.exists(sheet)) return sheet;
  const src = scene.textures.get(sheet).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  recolorPixels(img.data, ev.color, V.evolutionColors);
  ctx.putImageData(img, 0, 0);
  const m = manifest[sheet]!;
  scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: m.frameWidth, frameHeight: m.frameHeight });
  manifest[key] ??= m;
  return key;
}
