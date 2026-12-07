// 원 스킬 원더 (2026-12-05): 기본 베기 휘두르기 궤적 재작성 (원본 fx_basic_swing, tools/art/fxref/fx_basic_swing).
// 원본 컨셉: 왼쪽 아래에서 오른쪽을 돌아 위로 감아 올리는 넓은 초승달(바깥 하얀 심, 청록, 어두운 테두리), 안쪽에 남색·회청 잔상 호 두 겹,
// 끝에는 호를 따라 끊어진 조각으로 흩어짐. pixelfx로: 머리가 쓸고 꼬리가 따라 사라지는 휘두르기, 머리 빛, 끝 반짝임, 튀는 불꽃·조각.
import { Particles, P, Rng, sparkle, clamp } from "../../core/index.js";
import { CYAN, K, N1, N2, G, C, M, W, swing, onArc } from "./_slash.js";

export const meta = {
  name: "OSW basic swing",
  desc: "A wide katana sweep curling up from the lower left: white-hot outer rim, cyan body, two navy echo arcs inside, a tip glint and sparks, then it breaks into dashes.",
  tags: ["melee", "slash", "one-shot", "osw"],
  size: [128, 128],
  origin: [64, 64],
  duration: 0.42,
  loop: false,
  fps: 30,
  bg: "dark",
  options: { seed: 4 },
};

const ECHO = [CYAN[K], CYAN[N1], CYAN[N1], CYAN[N2], CYAN[N2], CYAN[G], CYAN[G]];

export function create(o) {
  const rng = new Rng(o.seed);
  const ps = new Particles({ rng, ground: () => 999, sparks: [CYAN[W], CYAN[M], CYAN[C], CYAN[N2]] });
  // 원본 3번째 프레임에 맞춘 호: 중심 (-22, -6)의 원에 가까운 호, 왼쪽 아래(화면 112°)에서 오른쪽 위(-57°)로 쓸어 올림,
  // 가장 굵은 곳은 원본처럼 오른쪽 아래(약 45°, bias 0.76). 쓸기는 원본처럼 세 프레임에 걸침
  const A = { cx: -22, cy: -3, R: 65, sy: 0.92, rot: 0, a0: 1.95, a1: -1.0, W: 23, bias: 0.76, t0: -0.025, sweep: 0.16, hold: 0.05, trail: 0.2 };
  const E1 = { ...A, R: 49, W: 8, a0: 1.9, a1: -0.85, t0: 0.015, hold: 0.04, trail: 0.17, outline: false };
  const E2 = { ...A, R: 37, W: 5, a0: 1.85, a1: -0.7, t0: 0.03, hold: 0.03, trail: 0.15, outline: false };
  const tip = (() => { const [x, y] = onArc(A, A.R - 4, A.a1); return { x, y }; })();
  let t = 0, landed = false;
  return {
    update(dt) {
      t += dt;
      if (!landed && t >= A.sweep) {
        landed = true;
        // 머리 끝에서 진행 방향(위·왼쪽)으로 튀는 불꽃
        for (let i = 0; i < 9; i++) {
          const a = -2.2 + rng.range(-0.6, 0.6), sp = rng.range(120, 300);
          ps.spawn(P.SPARK, tip.x, tip.y, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(0.1, 0.25));
        }
        // 호 바깥으로 날리는 조각
        for (let i = 0; i < 12; i++) {
          const a = A.a0 + (A.a1 - A.a0) * rng.range(0.2, 1), [x, y] = onArc(A, A.R, a);
          const ox = x - A.cx, oy = y - A.cy, l = Math.hypot(ox, oy) || 1, sp = rng.range(40, 110);
          ps.spawn(P.MOTE, x, y, (ox / l) * sp, (oy / l) * sp, rng.range(0.15, 0.3), CYAN[rng.chance(0.4) ? W : C], 0.6);
        }
      }
      ps.update(dt);
    },
    draw(p) {
      swing(p, E2, t, ECHO);
      swing(p, E1, t, ECHO);
      swing(p, A, t, CYAN);
      const g = t - A.sweep * 0.7;
      if (g > 0 && g < 0.18) sparkle(p, tip.x, tip.y, 8 * clamp(g / 0.04) * (1 - g / 0.18), CYAN[W], CYAN[C], 0.5);
      ps.draw(p);
    },
  };
}
