// 원 스킬 원더 (2026-12-05): 기본 베기 a 연격(같은 적을 이어 벰) 재작성 (원본 fx_basic_combo_a, tools/art/fxref/fx_basic_combo_a).
// 원본 컨셉: / 긴 칼날 → \ 긴 칼날 → 가로로 납작한 칼날, 칼날마다 둘레에 짧은 방사 틱 → 가운데 십자 반짝임 → 작은 반짝임만 남음.
// pixelfx로: 세 번의 베기가 빠르게 이어지고(각 칼날이 그어졌다 식음), 틱이 바깥으로 튀며, 마지막 반짝임에 빛이 터짐.
import { Rng, sparkle, clamp, ease } from "../../core/index.js";
import { CYAN, C, W, blade } from "./_slash.js";

export const meta = {
  name: "OSW basic combo A",
  desc: "Three quick cuts on one target, diagonal, crossing diagonal and flat, each throwing out a ring of short ticks, finishing in a four-point glint.",
  tags: ["melee", "slash", "combo", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.42,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 17 },
};

// 원본 프레임별 칼날: 각도, 반 길이, 두께, 세로 납작
const CUTS = [
  { t0: -0.02, a: -0.79, L: 56, w: 7 },
  { t0: 0.07, a: 0.86, L: 52, w: 7 },
  { t0: 0.15, a: 0, L: 56, w: 9, flat: 0.55 },
];

function ticks(p, rng, k, n, r0, r1) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng.range(-0.2, 0.2), r = r0 + (r1 - r0) * ease.outQuart(k), len = 4 + rng.range(0, 4);
    const col = rng.chance(0.4) ? CYAN[W] : CYAN[C];
    p.line(Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * (r + len * (1 - k)), Math.sin(a) * (r + len * (1 - k)), col, 1 - Math.max(0, k - 0.6) / 0.4);
  }
}

export function draw(p, t, o) {
  for (const [i, c] of CUTS.entries()) {
    const u = t - c.t0;
    if (u < 0 || u > 0.13) continue;
    const g = 0.4 + 0.6 * ease.outExpo(clamp(u / 0.03)), cool = clamp((u - 0.04) / 0.09);
    const dx = Math.cos(c.a) * c.L, dy = Math.sin(c.a) * c.L * (c.flat ?? 1);
    blade(p, -dx * g, -dy * g, dx * g, dy * g, c.w * (1 - cool * 0.7), CYAN, cool);
    ticks(p, new Rng(o.seed + i), clamp(u / 0.13), 6, 30, 48);
  }
  // 마무리 십자 반짝임 (원본 4번째 프레임) → 작은 반짝임
  const f = t - 0.24;
  if (f > 0 && f < 0.16) {
    const k = f / 0.16;
    sparkle(p, 0, 0, 14 * clamp(f / 0.03) * (1 - k), CYAN[W], CYAN[C], 0.8);
    ticks(p, new Rng(o.seed + 9), k, 8, 14, 34);
    p.glow(0, 0, 26, CYAN[C], 0.45 * (1 - k));
  }
  const rng = new Rng(o.seed + 3);
  for (let i = 0; i < 5; i++) {
    const x = rng.range(-30, 30), y = rng.range(-26, 26), d = rng.range(0.28, 0.34), f2 = t - d;
    if (f2 > 0 && f2 < 0.08) sparkle(p, x, y, 3 * (1 - f2 / 0.08), CYAN[W], CYAN[C], 0.3);
  }
}
