// 원 스킬 원더 (2026-12-05): osw/compose의 반복판 (투사체·비검·시전 소용돌이·불길 등 게임에서 반복 재생하는 이펙트).
// 한 바퀴 = duration. 층의 시간은 한 바퀴 안에서 되풀이되고, 불꽃 입자는 한 바퀴에 고르게 나뉘어 다시 튐.
import { meta as base, makeCreate } from "./compose.js";

export const meta = {
  ...base,
  name: "OSW compose (loop)",
  desc: "Looping version of OSW compose: projectiles, orbiting blades, casting swirls and flames redrawn from their measured score, repeating cleanly.",
  tags: ["loop", "osw", "aura"],
  loop: true,
  options: {
    ref: "fx_wave_projectile",
    layers: [{ type: "arc", c: [-10, 0], R: 40, ang: 0, span: 2.4, W: 16 }],
    seed: 3,
  },
};

export const create = makeCreate(true);
