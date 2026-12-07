// 원 스킬 원더 (2026-12-05): 기본 베기 계열 재작성용 공통 도구. 원본 이펙트 그림의 형태(채워진 초승달·칼날,
// 바깥 가장자리 하얀 심 → 청록 → 민트, 어두운 테두리)를 따르고, 쓸기·꼬리·잔상·반짝임은 pixelfx sword-slash 방식.
import { clamp, ease, smooth, TAU } from "../../core/index.js";
import { hex } from "../../core/color.js";

/** 원본 팔레트 (data: 원본 시트에서 뽑은 색). [테두리, 남색1, 남색2, 회청, 청록, 민트, 흰색] */
export const CYAN = ["#0b0d17", "#1f2a44", "#2e3b5e", "#8b93b0", "#05d9e8", "#00ffd5", "#f2f5ff"].map(hex);
export const RED = ["#0b0d17", "#3a0a24", "#ff6ec7", "#b967ff", "#ff3b3b", "#ff2a6d", "#f2f5ff"].map(hex);
export const K = 0, N1 = 1, N2 = 2, G = 3, C = 4, M = 5, W = 6;

/** 기울어진 타원 위의 점 (원본 초승달은 화면에 거의 둥글게 놓임: sy 1에 가까움) */
export function onArc(s, r, a) {
  const lx = Math.cos(a) * r, ly = Math.sin(a) * r * s.sy, c = Math.cos(s.rot), n = Math.sin(s.rot);
  return [s.cx + lx * c - ly * n, s.cy + lx * n + ly * c];
}

/**
 * 채워진 초승달 띠: 각도 ta에서 길이 L(라디안, 부호 = 방향)만큼, 최대 두께 W. 바깥 가장자리가 하얀 심이고 안쪽으로 청록·민트,
 * 가장자리 1px은 어두운 테두리. 두께는 머리 쪽이 가장 두껍고(원본처럼 앞쪽이 굵음) 꼬리로 갈수록 가늘어짐.
 * cool(0..1)이 오를수록 하얀 심이 줄고 색이 식음. pal = 팔레트
 */
// 날카롭게 (2026-12-05 사용자 피드백: 폭 넓은 둥근 초승달 → 얇고 끝이 뾰족한 칼날). 모든 초승달 층에 공통.
// SHARP_WIDTH: 설계 두께에 곱하는 비율, SHARP_TAPER: 두께 곡선 지수(클수록 양끝이 길고 뾰족하게 빠짐)
const SHARP_WIDTH = 0.5, SHARP_TAPER = 1.5;
export function crescent(p, s, ta, L, Wd, cool, pal = CYAN, outline = true, bias = 1.6) {
  Wd *= SHARP_WIDTH;
  if (Math.abs(L) < 0.02 || Wd < 0.6) return;
  const dir = Math.sign(L), span = Math.abs(L), c = Math.cos(s.rot), sn = Math.sin(s.rot), B = s.R + 2;
  p.shade(s.cx - B, s.cy - B, s.cx + B, s.cy + B, (x, y, out) => {
    const dx = x - s.cx, dy = y - s.cy, lx = dx * c + dy * sn, ly = (-dx * sn + dy * c) / s.sy, r = Math.hypot(lx, ly);
    if (r > s.R + 1 || r < s.R - Wd - 2) return;
    let u = (dir * (Math.atan2(ly, lx) - ta)) % TAU;
    if (u < 0) u += TAU;
    if (u > span) return;
    const v = u / span; // 0 = 꼬리, 1 = 머리
    const w = Wd * Math.pow(Math.sin(Math.PI * Math.pow(v, bias)), SHARP_TAPER);
    if (w < 0.5) return;
    const q = (s.R - r) / w; // 0 = 바깥 가장자리
    if (q < -0.08 || q > 1.12) {
      if (outline && q >= -0.25 && q <= 1.3) { out.c = pal[K]; out.a = 1; }
      return;
    }
    const hot = 0.62 * (1 - cool) * (0.35 + 0.65 * v);
    out.c = q < hot ? pal[W] : q < hot + 0.3 ? pal[C] : q < 0.85 ? pal[M] : pal[C];
    out.a = 1;
  });
}

/** 한 번의 휘두르기: 머리가 a0 → a1로 쓸고(sweep초) 잠시 머문 뒤(hold) 꼬리가 따라가며 사라짐(trail). 지나간 자리에 점선 흔적 */
export function swing(p, s, t, pal = CYAN) {
  const u = t - s.t0;
  if (u < 0) return;
  const span = s.a1 - s.a0, head = ease.outExpo(clamp(u / s.sweep)), tail = smooth(s.sweep + s.hold, s.sweep + s.hold + s.trail, u);
  const cool = clamp((u - s.sweep) / (s.hold + s.trail));
  if (tail < 1) crescent(p, s, s.a0 + span * tail, span * (head - tail), s.W * (1 - tail * 0.6), cool, pal, s.outline !== false, s.bias ?? 1.6);
  const th = 0.8 * (1 - clamp((u - s.sweep - s.hold) / (s.trail + 0.12)));
  if (tail > 0.02 && th > 0)
    for (let k = 0; k <= tail; k += 0.7 / (Math.abs(span) * s.R)) {
      const [x, y] = onArc(s, s.R - 1, s.a0 + span * k);
      p.dot(x, y, pal[k > 0.6 ? C : N2], th * (0.3 + 0.7 * k));
    }
  // 빛이 머리를 따라감
  if (u < s.sweep + s.hold) {
    const [x, y] = onArc(s, s.R - s.W * 0.4, s.a0 + span * head);
    p.glow(x, y, 22, pal[C], 0.35 * (1 - u / (s.sweep + s.hold)));
  }
}

/** 원본 칼날 모양: 양끝이 뾰족하고 가운데가 굵은 렌즈. 길이 방향 가운데에 하얀 심, 가장자리 청록, 테두리 */
export function blade(p, ax, ay, bx, by, Wd, pal = CYAN, cool = 0, grow = 1) {
  const L = Math.hypot(bx - ax, by - ay) * grow;
  if (L < 1 || Wd < 0.5) return;
  const ux = (bx - ax) / Math.hypot(bx - ax, by - ay), uy = (by - ay) / Math.hypot(bx - ax, by - ay), pad = Wd + 3;
  const ex = ax + ux * L, ey = ay + uy * L;
  p.shade(Math.min(ax, ex) - pad, Math.min(ay, ey) - pad, Math.max(ax, ex) + pad, Math.max(ay, ey) + pad, (x, y, out) => {
    const dx = x - ax, dy = y - ay, sAlong = dx * ux + dy * uy, d = Math.abs(-dx * uy + dy * ux);
    if (sAlong < -1 || sAlong > L + 1) return;
    const v = clamp(sAlong / L), w = Wd * Math.pow(Math.sin(Math.PI * v), 1.0); // 1.0: 끝이 뾰족한 렌즈 (2026-12-05 날카롭게)
    if (d > w + 1.2) return;
    if (d > w) { out.c = pal[K]; out.a = 1; return; }
    const q = d / Math.max(w, 0.01), hot = 0.55 * (1 - cool);
    out.c = q < hot ? pal[W] : q < hot + 0.3 ? pal[C] : pal[cool > 0.5 ? N2 : M];
    out.a = 1;
  });
}

/** 잎사귀 조각(원본 마지막 프레임의 흩어진 조각): 작은 렌즈 */
export function leaf(p, x, y, ang, len, w, pal = CYAN, a = 1) {
  if (a <= 0.05 || len < 1) return;
  const dx = Math.cos(ang) * len * 0.5, dy = Math.sin(ang) * len * 0.5;
  if (a >= 0.999) return blade(p, x - dx, y - dy, x + dx, y + dy, w, pal, 0.6);
  p.line(x - dx, y - dy, x + dx, y + dy, pal[C], a);
}

/** 속도선: 짧은 가로 줄들 (원본의 하얀·청록 대시) */
export function speedLine(p, x, y, len, pal = CYAN, white = false, a = 1) {
  p.line(x, y, x + len, y, white ? pal[W] : pal[C], a);
  p.line(x + (len > 0 ? -1 : 1), y + 1, x + len * 0.7, y + 1, pal[K], a);
}
