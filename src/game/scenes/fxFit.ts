/**
 * 적 공격 그림을 예고 범위에 맞추기 (2026-12-08 플레이 피드백: 이펙트와 예고 범위가 다른 공격이 많음).
 * 그림마다 실제로 보이는 영역(불투명 픽셀이 모인 상자)을 재고, 그 상자가 예고 모양의 바깥 상자와 정확히 겹치게 늘이고 옮김.
 * 예전 방식(그림 칸 크기 × 손으로 고른 배율·두께)은 직선 그림의 두께가 길이에 비례해 예고 폭의 몇 배가 되거나(레이저·검기),
 * 큰 원이 반지름 상한에 잘리거나(폭주 일격), 납작한 고리 그림이 원 예고와 어긋났음.
 */
import type { FxShape } from '../render3d/vfx';
import type { EnemyAttackDef } from '../sim/config';
import type { Visual } from '../sim/world';

/** 그림 한 칸 안에서 보이는 영역 (칸 왼쪽 위 기준 px) */
export interface ContentBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** 보이는 픽셀로 칠 불투명도 (희미한 빛 번짐은 범위에 넣지 않음) */
const ALPHA_MIN = 80;
/** 멀리 튄 불꽃 몇 점에 상자가 끌려가지 않게 양쪽 끝 이 비율은 버림 */
const TAIL = 0.02;

/**
 * 시트(RGBA, width × height, 칸 frameW × frameH가 왼쪽 위부터 차례로 frames개)의 모든 칸을 겹쳐 본 보이는 영역.
 * 가로·세로 좌표 분포의 TAIL ~ 1-TAIL 구간 (모든 칸 합)
 */
export function contentBox(data: Uint8ClampedArray | Uint8Array, width: number, frameW: number, frameH: number, frames: number): ContentBox | null {
  const cols = Math.max(1, Math.floor(width / frameW));
  const xs = new Float64Array(frameW);
  const ys = new Float64Array(frameH);
  let total = 0;
  for (let f = 0; f < frames; f++) {
    const ox = (f % cols) * frameW;
    const oy = Math.floor(f / cols) * frameH;
    for (let y = 0; y < frameH; y++) {
      const row = (oy + y) * width;
      for (let x = 0; x < frameW; x++) {
        if (data[(row + ox + x) * 4 + 3]! < ALPHA_MIN) continue;
        xs[x] = xs[x]! + 1;
        ys[y] = ys[y]! + 1;
        total++;
      }
    }
  }
  if (total === 0) return null;
  const range = (hist: Float64Array): [number, number] => {
    let acc = 0;
    let lo = 0;
    while (lo < hist.length - 1 && acc + hist[lo]! <= total * TAIL) acc += hist[lo++]!;
    acc = 0;
    let hi = hist.length - 1;
    while (hi > lo && acc + hist[hi]! <= total * TAIL) acc += hist[hi--]!;
    return [lo, hi + 1];
  };
  const [x0, x1] = range(xs);
  const [y0, y1] = range(ys);
  return { x0, x1, y0, y1 };
}

/** 예고 모양의 바깥 상자 (모양의 방향 기준: along = 방향 축, across = 옆 축, 원점 = 예고 자리) */
export interface ShapeBox {
  along0: number;
  along1: number;
  across0: number;
  across1: number;
}

export type ThreatShape =
  | { shape: 'circle'; radius: number }
  | { shape: 'line'; length: number; width: number; centered: boolean }
  | { shape: 'cone'; radius: number; spread: number };

export function shapeBox(s: ThreatShape): ShapeBox {
  if (s.shape === 'circle') return { along0: -s.radius, along1: s.radius, across0: -s.radius, across1: s.radius };
  if (s.shape === 'line') {
    const from = s.centered ? -s.length / 2 : 0;
    return { along0: from, along1: from + s.length, across0: -s.width / 2, across1: s.width / 2 };
  }
  // 부채꼴: 반각이 90° 이하면 앞쪽만, 넘으면 뒤로도 뻗음
  const half = Math.min(Math.PI, s.spread / 2);
  const side = half >= Math.PI / 2 ? s.radius : s.radius * Math.sin(half);
  return { along0: half > Math.PI / 2 ? s.radius * Math.cos(half) : 0, along1: s.radius, across0: -side, across1: side };
}

/** 그림 배치: 그림 칸 가운데를 놓을 자리(예고 자리 기준, 방향 축 좌표)와 가로·세로 배율 */
export interface FitPlacement {
  along: number;
  across: number;
  scaleX: number;
  scaleY: number;
}

/** 보이는 영역 box가 예고 상자 target에 겹치게 (그림의 가로 = 방향 축, 그림 아래 = 방향 축의 오른쪽) */
export function fitPlacement(box: ContentBox, frameW: number, frameH: number, target: ShapeBox): FitPlacement {
  const scaleX = (target.along1 - target.along0) / Math.max(1, box.x1 - box.x0);
  const scaleY = (target.across1 - target.across0) / Math.max(1, box.y1 - box.y0);
  // 보이는 영역의 가운데가 칸 가운데에서 떨어진 만큼 반대로 옮김
  const boxCx = (box.x0 + box.x1) / 2 - frameW / 2;
  const boxCy = (box.y0 + box.y1) / 2 - frameH / 2;
  return {
    along: (target.along0 + target.along1) / 2 - boxCx * scaleX,
    across: (target.across0 + target.across1) / 2 - boxCy * scaleY,
    scaleX,
    scaleY,
  };
}

// ---------- 3D 화면의 이펙트 모양 (render3d/vfx.ts) ----------

const NO_SHAPE: FxShape = { kind: 'circle', x: 0, y: 0, angle: 0, radius: 0, inner: 0, half: 0, from: 0, length: 0, width: 0 };

/** 전투가 알려 준 그림 모양 */
export function visualShape(v: Visual): FxShape {
  if (v.shape === 'line') return { ...NO_SHAPE, kind: 'line', x: v.x1, y: v.y1, angle: Math.atan2(v.y2 - v.y1, v.x2 - v.x1), length: Math.max(1, Math.hypot(v.x2 - v.x1, v.y2 - v.y1)), width: v.width };
  if (v.shape === 'cone') return { ...NO_SHAPE, kind: 'cone', x: v.x, y: v.y, angle: v.angle, radius: v.radius, half: v.spread / 2 };
  return { ...NO_SHAPE, x: v.x, y: v.y, angle: v.angle ?? 0, radius: v.radius };
}

/** 적 공격이 실제로 맞히는 모양 */
export function attackShape(a: EnemyAttackDef, x: number, y: number, angle: number, scale: number, radius: number, inner: number): FxShape {
  const length = (a.length ?? 0) * scale;
  const kind = a.shape === 'cone' || a.shape === 'line' ? a.shape : 'circle';
  return { ...NO_SHAPE, kind, x, y, angle: kind === 'circle' ? 0 : angle, radius, inner: a.shape === 'ring' ? inner : 0, half: ((a.angleDeg ?? 0) * Math.PI) / 360, from: a.centered ? -length / 2 : 0, length, width: (a.width ?? 0) * scale };
}

/** 모양을 감싸는 상자 */
export function shapeRect(s: FxShape): { x: number; y: number; right: number; bottom: number } {
  if (s.kind !== 'line') return { x: s.x - s.radius, y: s.y - s.radius, right: s.x + s.radius, bottom: s.y + s.radius };
  const [c, n] = [Math.cos(s.angle), Math.sin(s.angle)];
  const xs = [s.x + c * s.from, s.x + c * (s.from + s.length)];
  const ys = [s.y + n * s.from, s.y + n * (s.from + s.length)];
  const w = s.width / 2;
  return { x: Math.min(...xs) - w, y: Math.min(...ys) - w, right: Math.max(...xs) + w, bottom: Math.max(...ys) + w };
}
