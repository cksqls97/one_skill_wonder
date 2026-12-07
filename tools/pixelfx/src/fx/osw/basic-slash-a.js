// 원 스킬 원더 (2026-12-05): 기본 베기 a(연격) 타격 재작성 (원본 fx_basic_slash_a, tools/art/fxref/fx_basic_slash_a).
// 원본 컨셉(붉은색): / 칼날 두 줄(아래 길게, 위 짧게) → 두 번째 칼날이 \ 로 넘어와 X자로 교차, 가운데 하얀 섬광과 자홍·보라 불꽃
// → / 칼날 하나가 붉은 조각을 흩으며 남음. pixelfx로: 칼날이 그어지는 순간, 교차점의 하얀 히어로 프레임·빛, 속도에 늘어나는 불꽃.
import { Particles, P, Rng, sparkle, clamp, ease } from "../../core/index.js";
import { RED, N2, C, M, G, W, blade, leaf } from "./_slash.js";

export const meta = {
  name: "OSW basic slash A",
  desc: "A red double cut: two diagonal slashes, the second swings over into an X with a white flash and magenta sparks, then one cut lingers and sheds shards.",
  tags: ["melee", "slash", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.4,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 11 },
};

export function create(o) {
  const rng = new Rng(o.seed);
  const ps = new Particles({ rng, ground: () => 999, sparks: [RED[W], RED[M], RED[G], RED[C]] });
  const X = { x: -4, y: 6 }; // 교차점
  let t = 0, crossed = false;
  return {
    update(dt) {
      t += dt;
      if (!crossed && t >= 0.12) {
        crossed = true;
        for (let i = 0; i < 16; i++) {
          const a = rng.range(0, Math.PI * 2), sp = rng.range(80, 240);
          ps.spawn(P.SPARK, X.x, X.y, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(0.1, 0.25));
        }
        for (let i = 0; i < 10; i++) {
          const a = rng.range(0, Math.PI * 2), sp = rng.range(30, 90);
          ps.spawn(P.MOTE, X.x + Math.cos(a) * 8, X.y + Math.sin(a) * 8, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(0.15, 0.3), RED[rng.chance(0.5) ? M : G], 0.6);
        }
      }
      ps.update(dt);
    },
    draw(p) {
      // 아래 긴 / 칼날: 처음부터 그어져 끝까지 남고 점점 가늘어짐
      const g1 = 0.35 + 0.65 * ease.outQuart(clamp(t / 0.06)), c1 = clamp((t - 0.16) / 0.2);
      if (c1 < 1) blade(p, -52, 42, 42, -16, 8 * (1 - c1 * 0.75), RED, c1, g1);
      // 위 짧은 / 칼날 → \ 로 넘어오며 X자
      const flip = ease.outExpo(clamp((t - 0.05) / 0.07)), c2 = clamp((t - 0.14) / 0.12);
      if (c2 < 1) {
        const a = -0.45 + flip * 1.05, L = 26 + flip * 32;
        blade(p, X.x - Math.cos(a) * L, X.y - Math.sin(a) * L, X.x + Math.cos(a) * L, X.y + Math.sin(a) * L, 7 * (1 - c2 * 0.8), RED, c2);
      }
      // 교차 순간 하얀 섬광 + 빛
      const f = t - 0.11;
      if (f > 0 && f < 0.12) {
        sparkle(p, X.x, X.y, 16 * clamp(f / 0.02) * (1 - f / 0.12), RED[W], RED[M], 0.8);
        p.glow(X.x, X.y, 30, RED[C], 0.5 * (1 - f / 0.12));
      }
      // 남는 칼날에서 떨어지는 붉은 조각
      if (t > 0.2) for (let i = 0; i < 6; i++) {
        const u = t - 0.2 - i * 0.02;
        if (u < 0 || u > 0.18) continue;
        const k = u / 0.18, s = 0.15 + i * 0.13, x = -52 + 94 * s + i * 3, y = 42 - 58 * s + 10 + u * 60;
        leaf(p, x, y, -0.55, 8 * (1 - k), 2.5, RED, 1 - k);
      }
      ps.draw(p);
    },
  };
}
