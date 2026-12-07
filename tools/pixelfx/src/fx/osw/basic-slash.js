// 원 스킬 원더 (2026-12-05): 기본 베기 타격 재작성 (원본 fx_basic_slash, tools/art/fxref/fx_basic_slash).
// 원본 컨셉: 왼쪽 아래에서 작은 사선 칼날 → 길게 뻗은 사선 → 오른쪽으로 볼록한 큰 C자 초승달(하얀 심, 청록) → 잎사귀 조각으로 흩어짐.
// pixelfx로: 사선이 초승달로 휘어 감기는 쓸기, 머리 빛, 잎 조각이 바깥으로 날며 식음, 끝에서 튀는 불꽃.
import { Particles, P, Rng, sparkle, clamp, ease } from "../../core/index.js";
import { CYAN, N2, C, M, W, swing, blade, leaf, onArc } from "./_slash.js";

export const meta = {
  name: "OSW basic slash",
  desc: "A cyan katana hit: a short diagonal cut stretches up and whips into a big C-shaped crescent, then shatters into leaf-shaped shards.",
  tags: ["melee", "slash", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.4,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 7 },
};

export function create(o) {
  const rng = new Rng(o.seed);
  const ps = new Particles({ rng, ground: () => 999, sparks: [CYAN[W], CYAN[M], CYAN[C], CYAN[N2]] });
  // 원본 3번째 프레임의 C자: 중심 (-14, 0), 왼쪽 아래(132°)에서 오른쪽을 돌아 위쪽(-126°)까지
  const A = { cx: -14, cy: 0, R: 56, sy: 0.86, rot: 0, a0: 2.3, a1: -2.2, W: 18, bias: 1.1, t0: 0.09, sweep: 0.07, hold: 0.05, trail: 0.16 };
  // 잎 조각: 호 둘레에서 바깥으로
  const leaves = Array.from({ length: 9 }, () => {
    const a = A.a0 + (A.a1 - A.a0) * rng.range(0, 1), [x, y] = onArc(A, A.R + rng.range(-6, 8), a);
    const ox = x - A.cx, oy = y - A.cy, l = Math.hypot(ox, oy) || 1;
    return { x, y, vx: (ox / l) * rng.range(30, 80), vy: (oy / l) * rng.range(30, 80), ang: Math.atan2(oy, ox) + Math.PI / 2 + rng.range(-0.4, 0.4), len: rng.range(10, 22), t0: A.t0 + A.sweep + rng.range(0, 0.06) };
  });
  let t = 0, burst = false;
  return {
    update(dt) {
      t += dt;
      if (!burst && t >= A.t0 + A.sweep) {
        burst = true;
        const [x, y] = onArc(A, A.R - 4, A.a1);
        for (let i = 0; i < 8; i++) {
          const a = -2.6 + rng.range(-0.6, 0.6), sp = rng.range(100, 260);
          ps.spawn(P.SPARK, x, y, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(0.08, 0.2));
        }
      }
      ps.update(dt);
    },
    draw(p) {
      // 1) 사선 칼날: 왼쪽 아래에서 뻗어 오르고(원본 1·2번째 프레임), 초승달이 시작하면 가늘어지며 사라짐
      const g = 0.3 + 0.7 * ease.outQuart(clamp(t / 0.09)), fadeOut = clamp((t - 0.09) / 0.06);
      if (fadeOut < 1) blade(p, -50, 44, 36, -24, 9 * (1 - fadeOut * 0.7), CYAN, fadeOut, g);
      // 2) C자 초승달
      swing(p, A, t, CYAN);
      // 3) 잎 조각
      for (const L of leaves) {
        const u = t - L.t0;
        if (u < 0 || u > 0.22) continue;
        const k = u / 0.22;
        leaf(p, L.x + L.vx * u, L.y + L.vy * u, L.ang, L.len * (1 - k * 0.6), 5 * (1 - k * 0.5), CYAN, k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4);
      }
      const s = t - A.t0 - A.sweep * 0.7;
      if (s > 0 && s < 0.14) { const [x, y] = onArc(A, A.R - 4, A.a1); sparkle(p, x, y, 7 * clamp(s / 0.03) * (1 - s / 0.14), CYAN[W], CYAN[C], 0.5); }
      ps.draw(p);
    },
  };
}
