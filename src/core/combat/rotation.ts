/**
 * 무한 시간 기준 최적 로테이션 DPS.
 *
 * 각 스킬은 초당 최대 1/쿨타임 번 쓸 수 있고, 시전 시간만큼 시간을 차지합니다.
 * "시전 시간 1초당 피해"가 높은 스킬부터 가능한 최대 빈도로 시간을 배분하면
 * 최적해가 됩니다 (분할 가능한 배낭 문제의 탐욕 해법).
 * 쿨타임이 0인 스킬(기본 공격)이 남는 시간을 채웁니다.
 */

export interface RotationInput {
  skillId: string;
  damagePerCast: number;
  castTime: number;
  cooldown: number;
}

export interface RotationUsage {
  skillId: string;
  castsPerSecond: number;
  /** 전체 시간 중 이 스킬을 시전하는 비율 */
  timeShare: number;
  dps: number;
}

export interface RotationResult {
  dps: number;
  usage: RotationUsage[];
  /** 아무것도 하지 않는 시간 비율 (기본 공격이 있으면 0) */
  idleShare: number;
}

export function computeRotation(inputs: RotationInput[]): RotationResult {
  const sorted = [...inputs].sort((a, b) => b.damagePerCast / b.castTime - a.damagePerCast / a.castTime);
  let remaining = 1;
  const usage: RotationUsage[] = [];
  for (const s of sorted) {
    const maxRate = s.cooldown > 0 ? 1 / s.cooldown : Infinity;
    const rate = Math.max(0, Math.min(maxRate, remaining / s.castTime));
    remaining -= rate * s.castTime;
    usage.push({ skillId: s.skillId, castsPerSecond: rate, timeShare: rate * s.castTime, dps: rate * s.damagePerCast });
  }
  return { dps: usage.reduce((sum, u) => sum + u.dps, 0), usage, idleShare: Math.max(0, remaining) };
}
