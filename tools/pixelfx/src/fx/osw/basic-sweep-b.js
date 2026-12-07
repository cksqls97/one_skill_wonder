// 원 스킬 원더 (2026-12-05): 기본 베기 b 검풍(베기마다 여러 적에게 꽂힘) 재작성 (원본 fx_basic_sweep_b, tools/art/fxref/fx_basic_sweep_b).
// 원본 컨셉: 오른쪽으로 볼록한 ")" 초승달이 아래에서 위로 그어지고 왼쪽으로 속도선 → 오른쪽에 큰 별 폭발(하얀 가운데)과 왼쪽 아래로 말린 소용돌이 꼬리
// → 초승달 조각과 대시로 흩어짐. pixelfx로: 쓸기, 별 폭발의 하얀 히어로 프레임·빛, 소용돌이 꼬리가 감기며 사라짐, 불꽃.
import { Particles, P, Rng, clamp, ease } from "../../core/index.js";
import { CYAN, N2, C, M, W, swing, speedLine, leaf } from "./_slash.js";

export const meta = {
  name: "OSW basic sweep B",
  desc: "A wind cut: a right-bulging crescent sweeps up with speed lines, bursts into a big white star with a curling gust tail, then breaks into crescent shards.",
  tags: ["melee", "slash", "wind", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.42,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 19 },
};

const STAR = { x: 14, y: 2 };

// 뾰족한 별: n갈래, 길고 짧은 가시가 번갈아, 가운데 하얀 원
function star(p, x, y, R, k) {
  const n = 10;
  p.shade(x - R - 2, y - R - 2, x + R + 2, y + R + 2, (px, py, out) => {
    const dx = px - x, dy = py - y, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const spike = Math.abs(Math.cos((a * n) / 2)), lim = R * (0.38 + 0.62 * Math.pow(spike, 6) * (Math.round((a / (Math.PI * 2)) * n + n) % 2 ? 0.7 : 1));
    if (r > lim + 1.2) return;
    out.c = r > lim ? CYAN[0] : r < lim * (0.75 - 0.4 * k) ? CYAN[W] : CYAN[C];
    out.a = 1;
  });
}

export function create(o) {
  const rng = new Rng(o.seed);
  const ps = new Particles({ rng, ground: () => 999, sparks: [CYAN[W], CYAN[M], CYAN[C], CYAN[N2]] });
  // 원본 1·2번째 프레임의 ")": 중심 (-12, 2), 아래(110°)에서 오른쪽을 돌아 위(-105°)로
  const A = { cx: -12, cy: 2, R: 48, sy: 1, rot: 0, a0: 1.95, a1: -1.85, W: 16, bias: 0.95, t0: -0.02, sweep: 0.08, hold: 0.03, trail: 0.07 };
  const lines = Array.from({ length: 6 }, () => ({ y: rng.range(-24, 24), x: rng.range(-40, -10), len: -rng.range(16, 34), white: rng.chance(0.4) }));
  let t = 0, boom = false;
  return {
    update(dt) {
      t += dt;
      if (!boom && t >= 0.14) {
        boom = true;
        for (let i = 0; i < 14; i++) {
          const a = rng.range(0, Math.PI * 2), sp = rng.range(90, 230);
          ps.spawn(P.SPARK, STAR.x, STAR.y, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(0.1, 0.22));
        }
      }
      ps.update(dt);
    },
    draw(p) {
      swing(p, A, t, CYAN);
      // 속도선 (원본 3번째 프레임)
      const lk = clamp((t - 0.05) / 0.12);
      if (lk > 0 && lk < 1) for (const L of lines) speedLine(p, L.x - lk * 10, L.y, L.len * (0.5 + lk), CYAN, L.white, 1 - Math.max(0, lk - 0.7) / 0.3);
      // 별 폭발 + 말린 꼬리 (원본 4번째 프레임)
      const b = t - 0.13;
      if (b > 0 && b < 0.2) {
        const k = b / 0.2, R = 44 * ease.outBack(clamp(b / 0.04)) * (1 - k * 0.55);
        star(p, STAR.x, STAR.y, R, k);
        p.glow(STAR.x, STAR.y, 34, CYAN[C], 0.55 * (1 - k));
        // 왼쪽 아래로 감기는 소용돌이 꼬리: 나선 위를 굵은 점으로
        const turns = 1.4, head = ease.outQuart(clamp(b / 0.1));
        for (let s = 0; s < head; s += 0.012) {
          const a = Math.PI * 0.6 + s * turns * Math.PI * 2, r = 26 * (1 - s * 0.75);
          const x = -26 + Math.cos(a) * r, y = 30 + Math.sin(a) * r * 0.7, w = 4.2 * (1 - s) * (1 - k);
          if (w > 0.6) p.disc(x, y, w, CYAN[s < 0.3 ? W : C], 1);
        }
      }
      // 조각 (원본 5번째 프레임)
      const f = t - 0.26;
      if (f > 0 && f < 0.14) {
        const k = f / 0.14, r2 = new Rng(o.seed + 5);
        for (let i = 0; i < 7; i++) {
          const a = r2.range(-1.8, 1.8), d = 30 + r2.range(0, 20) + k * 14;
          leaf(p, Math.cos(a) * d - 4, Math.sin(a) * d, a + Math.PI / 2, 14 * (1 - k * 0.6), 4 * (1 - k * 0.5), CYAN, 1 - k);
        }
      }
      ps.draw(p);
    },
  };
}
