import type { ModifierOp, StatId } from '../data/types';

/**
 * 능력치별 계산 규칙.
 * - increase: 최종 = (기본 + 고정값 합) × (1 + % 합)
 * - speed:    최종 = (기본 + 고정값 합) ÷ (1 + % 합)   (회복 속도 방식, 0이 되지 않음)
 */
export interface StatRule {
  owner: 'character' | 'skill';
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
  crowdTargets: { owner: 'skill', ops: ['flat'], percentMode: 'increase' },
};

export const SKILL_STAT_IDS = Object.keys(STAT_RULES).filter(
  (id) => STAT_RULES[id as StatId].owner === 'skill',
) as Exclude<StatId, 'attack'>[];

export function applyStat(stat: StatId, base: number, flatSum: number, percentSum: number): number {
  const raw = base + flatSum;
  return STAT_RULES[stat].percentMode === 'speed' ? raw / (1 + percentSum) : raw * (1 + percentSum);
}
