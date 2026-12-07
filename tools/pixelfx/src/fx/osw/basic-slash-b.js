// 원 스킬 원더 (2026-12-05): 기본 베기 b(검풍) 타격 재작성 (원본 fx_basic_slash_b, tools/art/fxref/fx_basic_slash_b).
// 원본 컨셉: 왼쪽으로 볼록한 "(" 초승달이 가운데에서 작게 생겨 크게 퍼지고(안쪽 하얀 심, 민트·청록), 오른쪽으로 하얀·청록 속도선이 뻗음
// → 초승달이 얇아지며 속도선이 남음. pixelfx로: 퍼지는 초승달(빠르게 커지고 천천히 식음), 길이·속도가 다른 속도선, 끝 반짝임·조각.
import { Particles, P, Rng, clamp, ease } from "../../core/index.js";
import { CYAN, N2, C, M, W, crescent, speedLine, blade } from "./_slash.js";

export const meta = {
  name: "OSW basic slash B",
  desc: "A gust cut: a left-bulging crescent blooms from the centre and spreads wide while white and cyan speed lines stream to the right, then it thins away.",
  tags: ["melee", "slash", "wind", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.4,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 13 },
};

export function create(o) {
  const rng = new Rng(o.seed);
  const ps = new Particles({ rng, ground: () => 999, sparks: [CYAN[W], CYAN[M], CYAN[C], CYAN[N2]] });
  const lines = Array.from({ length: 9 }, (_, i) => ({ y: -30 + i * 7.5 + rng.range(-2, 2), x0: rng.range(-6, 14), len: rng.range(28, 56), v: rng.range(60, 140), white: rng.chance(0.35), t0: rng.range(0, 0.08) }));
  let t = 0, burst = false;
  return {
    update(dt) {
      t += dt;
      if (!burst && t > 0.1) {
        burst = true;
        for (let i = 0; i < 8; i++) {
          const a = Math.PI + rng.range(-1.1, 1.1), sp = rng.range(80, 200), y = rng.range(-40, 40);
          ps.spawn(P.SPARK, -40, y, Math.cos(a) * sp, Math.sin(a) * sp * 0.6, rng.range(0.08, 0.2));
        }
      }
      ps.update(dt);
    },
    draw(p) {
      // 퍼지는 "(" 초승달: 중심은 오른쪽(원본 2·3번째 프레임의 호 중심), 반지름 18 → 58
      const g = ease.outCubic(clamp(t / 0.14)), cool = clamp((t - 0.14) / 0.22);
      const R = 18 + 42 * g, s = { cx: 22 - 16 * g, cy: 0, R, sy: 1, rot: 0 };
      const span = 2.1 * (0.75 + 0.25 * g);
      if (cool < 1) crescent(p, s, Math.PI - span / 2, span, (10 + 20 * g) * (1 - cool * 0.7), cool, CYAN, true, 0.9);
      if (cool < 0.5) p.glow(s.cx - R + 6, 0, 26, CYAN[C], 0.3 * (1 - cool * 2));
      // 속도선: 초승달 오른쪽으로 길어지며 흘러감
      for (const L of lines) {
        const u = t - L.t0;
        if (u < 0) continue;
        const k = clamp(u / 0.3), x = L.x0 + L.v * u * 0.5;
        if (k >= 1) continue;
        // 원본처럼 굵은 대시(양끝이 가는 렌즈, 두께 2.5)
        const xx = x - 10 + g * -8, yy = L.y * (0.4 + 0.6 * g), len = L.len * (0.5 + 0.5 * g) * (1 - k * 0.5), a = 1 - Math.max(0, k - 0.6) / 0.4;
        if (a >= 0.999) blade(p, xx, yy, xx + len, yy, 2.6, CYAN, L.white ? 0 : 0.6);
        else speedLine(p, xx, yy, len, CYAN, L.white, a);
      }
      ps.draw(p);
    },
  };
}
