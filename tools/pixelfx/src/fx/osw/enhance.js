// 원 스킬 원더 (2026-12-05): 원본 이펙트 그림을 기반으로 강화 (모양·크기·위치는 원본 그대로).
// 원본 자료: tools/art/fxref/<ref>/sheet.png (게임 시트), raw.png (원본 그림). 강화는 pixelfx 기법으로 그 위에 더함:
//  - tween   사이 프레임: 원본 프레임 사이에 번짐 프레임(다음 프레임을 지금 프레임 위에 겹침)을 넣어 움직임을 두 배로
//  - flash   타격 직전 사이 프레임 하나에서 가장 밝은 픽셀(luma ≥ flash)만 하얗게 (짧은 하얀 히어로 프레임)
//  - sparks  타격 순간 밝은 가장자리에서 바깥으로 튀는 불꽃(원본의 밝은 색 → 진한 색으로 식음, 크기·속도·수명 모두 다르게)
//  - echo    진행 방향 뒤에 남는 잔상 (원본 직전 프레임을 [dx, dy] 뒤로, a 만큼 디더로 옅게, 한 단계 어둡게)
//  - glow    밝은 픽셀 둘레의 약한 빛 (게임 블룸과 겹치므로 작게)
// 원본 픽셀은 바꾸지 않음(하얀 심 한 프레임 제외).
import { Rng, TAU, clamp } from "../../core/index.js";
import { luma, mix, scale } from "../../core/color.js";
import { loadRef } from "./_ref.js";

export const meta = {
  name: "One Skill enhance",
  desc: "Plays an original One Skill Wonder effect sheet pixel for pixel and builds on it: dithered in-betweens, a white hero frame, sparks, a trailing echo and a little glow.",
  tags: ["melee", "impact", "one-shot", "reference"],
  size: [256, 256],
  origin: [128, 128],
  duration: 0.5,
  loop: false,
  fps: 24,
  bg: "dark",
  options: { ref: "fx_basic_swing", tween: true, flash: 0.8, sparks: 8, sparkSpeed: 1, echo: [0, 0, 0], glow: 0.18, seed: 5 },
};

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const bayer = (x, y) => BAYER[((y & 3) << 2) | (x & 3)];
const WHITE = 0xffffffff;

// 원본 프레임 i(빈 칸이면 null)를 칸 가운데 기준 좌표로 그림. pick(x, y) → 색(0 = 안 그림)
function paint(p, R, pick) {
  const hw = R.w / 2, hh = R.h / 2;
  for (let y = 0; y < R.h; y++)
    for (let x = 0; x < R.w; x++) {
      const c = pick(x, y);
      if (c) p.px(x - hw, y - hh, c);
    }
}

/** 원본 프레임 위치 s(0 … n, 소수) → 두 프레임을 디더로 넘긴 픽셀. 반복이면 끝에서 처음으로 이어짐 */
function frameAt(R, s, loop, tween) {
  const n = R.n;
  const i = Math.floor(s), f = tween ? s - i : 0;
  const a = R.frames[loop ? ((i % n) + n) % n : Math.min(n - 1, i)];
  const bi = i + 1;
  const b = loop ? R.frames[bi % n] : bi < n ? R.frames[bi] : null;
  // 사이 프레임 = 번짐(smear) 프레임: 다음 프레임을 지금 프레임 위에 겹침 (픽셀아트에서 빠른 동작 사이에 넣는 방식, 체크무늬 디더 없음)
  // 한 번짜리의 마지막 프레임 뒤는 다음 프레임이 없어 지금 프레임을 디더로 지워 감
  return (x, y) => {
    const k = y * R.w + x;
    if (f <= 0) return a[k];
    if (b) return b[k] || a[k];
    return f > bayer(x, y) ? 0 : a[k];
  };
}

export function draw(p, t, o, loop = false) {
  const R = loadRef(o.ref);
  const D = meta.duration;
  const u = loop ? (((t / D) % 1) + 1) % 1 : clamp(t / D, 0, 0.99999);
  const s = u * R.n;
  const base = frameAt(R, s, loop, o.tween);
  const hw = R.w / 2, hh = R.h / 2;

  // 잔상: 직전 프레임을 진행 방향 뒤로 옅고 어둡게 (원본보다 먼저 그려 원본이 덮음)
  const [ex, ey, ea] = o.echo;
  if (ea > 0) {
    const prev = frameAt(R, s - 0.5, loop, false);
    for (let y = 0; y < R.h; y++)
      for (let x = 0; x < R.w; x++) {
        const c = prev(x, y);
        if (c && luma(c) > 0.25) p.dot(x - hw + ex, y - hh + ey, scale(c, 0.6) | 0xff000000, ea);
      }
  }

  // 하얀 심: 타격 프레임(가장 크게 칠해지는 프레임) 앞쪽 절반 동안 밝은 픽셀을 하얗게
  const pk = R.peak, flashOn = !loop && o.flash > 0 && s >= pk - 0.5 && s < pk;
  paint(p, R, (x, y) => {
    const c = base(x, y);
    if (!c) return 0;
    if (flashOn && luma(c) >= o.flash) return WHITE;
    return c;
  });

  // 빛: 밝은 픽셀 둘레 (두 칸에 하나씩)
  if (o.glow > 0)
    for (let y = 0; y < R.h; y += 2)
      for (let x = (y >> 1) & 1; x < R.w; x += 2) {
        const c = base(x, y);
        if (c && luma(c) > 0.7) p.light(x - hw, y - hh, c, o.glow);
      }

  // 불꽃: 타격 순간 밝은 픽셀에서 무게중심 바깥쪽으로 튐. 반복 이펙트는 한 바퀴마다 고르게 다시 튐
  if (o.sparks > 0) {
    const rng = new Rng(o.seed);
    const F = R.frames[pk], pts = [];
    for (let y = 0; y < R.h; y += 2) for (let x = 0; x < R.w; x += 2) { const c = F[y * R.w + x]; if (c && luma(c) > 0.6) pts.push([x - hw, y - hh]); }
    if (pts.length) {
      const S = [WHITE, R.bright[0], R.bright[1], R.bright[2]];
      const t0 = loop ? 0 : (pk / R.n) * D;
      for (let i = 0; i < o.sparks; i++) {
        const [px0, py0] = pts[Math.floor(rng.next() * pts.length)];
        const life = rng.range(0.14, 0.3), delay = rng.range(0, 0.06) + (loop ? (i / o.sparks) * D : 0);
        let age = t - t0 - delay;
        if (loop) age = ((age % D) + D) % D;
        if (age < 0 || age > life) continue;
        const dx = px0 - R.cx[pk], dy = py0 - R.cy[pk], d = Math.hypot(dx, dy) || 1;
        const ang = Math.atan2(dy, dx) + rng.range(-0.5, 0.5), v = rng.range(90, 220) * o.sparkSpeed;
        const k = age / life, e = 1 - Math.pow(1 - k, 2);
        const x = px0 + Math.cos(ang) * v * life * 0.5 * e, y = py0 + Math.sin(ang) * v * life * 0.5 * e;
        const len = Math.max(1, (1 - k) * rng.range(2, 5)), col = k < 0.3 ? S[0] : k < 0.6 ? S[1] : k < 0.85 ? S[2] : S[3];
        p.line(x - Math.cos(ang) * len, y - Math.sin(ang) * len, x, y, col, 1 - Math.max(0, k - 0.7) / 0.3);
        if (k < 0.4) p.light(x, y, S[1], 0.3);
      }
    }
  }
}
