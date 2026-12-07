// 원 스킬 원더 (2026-12-05): osw/enhance의 반복판 (게임에서 반복 재생하는 투사체·비검·시전 소용돌이 등).
// 원본 프레임이 끝에서 처음으로 디더로 이어지고, 불꽃은 한 바퀴 동안 고르게 다시 튐. 하얀 심은 쓰지 않음.
import { draw as enhance, meta as base } from "./enhance.js";

export const meta = {
  ...base,
  name: "One Skill enhance (loop)",
  desc: "Looping version of One Skill enhance: the original sheet wraps round with dithered in-betweens, sparks keep peeling off and an echo trails behind.",
  tags: ["loop", "reference", "aura"],
  loop: true,
  options: { ...base.options, ref: "fx_wave_projectile_big", flash: 0, sparks: 6, echo: [-6, 0, 0.45] },
};

export function draw(p, t, o) {
  enhance(p, t, o, true);
}
