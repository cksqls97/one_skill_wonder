import type { ModifierOp, SkillStatId, StatId, UtilityStatId } from '../data/types';

/**
 * 능력치별 계산 규칙.
 * - increase: 최종 = (기본 + 고정값 합) × (1 + % 합)
 * - speed:    최종 = (기본 + 고정값 합) ÷ (1 + % 합)   (회복 속도 방식, 0이 되지 않음)
 */
export interface StatRule {
  owner: 'character' | 'skill' | 'utility';
  ops: readonly ModifierOp[];
  percentMode: 'increase' | 'speed';
}

export const STAT_RULES: Record<StatId, StatRule> = {
  attack: { owner: 'character', ops: ['flat'], percentMode: 'increase' },
  damage: { owner: 'skill', ops: ['percent'], percentMode: 'increase' },
  hitCount: { owner: 'skill', ops: ['flat'], percentMode: 'increase' },
  cooldown: { owner: 'skill', ops: ['percent'], percentMode: 'speed' },
  castTime: { owner: 'skill', ops: ['percent'], percentMode: 'speed' },
  areaScale: { owner: 'skill', ops: ['percent'], percentMode: 'increase' },
  maxTargets: { owner: 'skill', ops: ['flat'], percentMode: 'increase' },
  maxHp: { owner: 'utility', ops: ['percent'], percentMode: 'increase' },
  damageTaken: { owner: 'utility', ops: ['percent'], percentMode: 'increase' },
  dodgeRecovery: { owner: 'utility', ops: ['percent'], percentMode: 'speed' },
  dodgeInvuln: { owner: 'utility', ops: ['flat'], percentMode: 'increase' },
  lifesteal: { owner: 'utility', ops: ['percent'], percentMode: 'increase' },
  shardGain: { owner: 'utility', ops: ['percent'], percentMode: 'increase' },
  targetDiscount: { owner: 'utility', ops: ['percent'], percentMode: 'speed' },
};

/** 유틸리티 능력치 목록 */
export const UTILITY_STAT_IDS = Object.keys(STAT_RULES).filter((id) => STAT_RULES[id as StatId].owner === 'utility') as UtilityStatId[];

export const SKILL_STAT_IDS = Object.keys(STAT_RULES).filter(
  (id) => STAT_RULES[id as StatId].owner === 'skill',
) as SkillStatId[];

export function applyStat(stat: StatId, base: number, flatSum: number, percentSum: number): number {
  const raw = base + flatSum;
  return STAT_RULES[stat].percentMode === 'speed' ? raw / (1 + percentSum) : raw * (1 + percentSum);
}
