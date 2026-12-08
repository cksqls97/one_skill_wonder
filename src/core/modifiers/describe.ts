import { BEHAVIORS } from '../combat/behaviors';
import type { GameData } from '../data/gameData';
import type { ModifierDef, StatId } from '../data/types';
import { STAT_RULES } from './statRules';

/** 태그 표시 이름 */
export function tagName(data: GameData, tagId: string): string {
  return data.tags.get(tagId)?.name ?? tagId;
}

/** 능력치 표시 이름 (디버그 패널, 출정 화면) */
export const STAT_NAMES: Record<StatId, string> = {
  attack: '공격력',
  damage: '피해 계수',
  hitCount: '타격 횟수',
  cooldown: '쿨타임(초)',
  castTime: '시전 시간(초)',
  areaScale: '사거리 배율',
  maxTargets: '최대 대상 수',
  maxHp: '최대 체력',
  damageTaken: '받는 피해',
  dodgeRecovery: '이동기 재사용(구르기·기상기)',
  dodgeInvuln: '이동기 무적(초, 구르기·기상기)',
  lifesteal: '흡혈(준 피해 비례, 평소 화력 1초에 최대 체력)',
};

const num = (x: number, digits = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(digits));

/** 수정자 한 줄 설명. 예: "[투사체] 피해 계수 +76%", "회오리 베기 형태 변화: 잔상 분신 (spins 3)" */
export function describeModifier(data: GameData, m: ModifierDef): string {
  const target =
    m.scope === 'global'
      ? ''
      : m.scope === 'tag'
        ? `[${tagName(data, m.target ?? '')}] `
        : `${data.skills.get(m.target ?? '')?.name ?? m.target} `;
  if (m.kind === 'behavior') {
    const params = Object.entries(m.params).map(([k, v]) => `${k} ${num(v)}`).join(', ');
    return `${target}형태 변화: ${BEHAVIORS[m.behavior].name} (${params})`;
  }
  if (m.kind === 'behaviorParam') return `${target}${BEHAVIORS[m.behavior].name}.${m.param} +${num(m.value)}`;
  const statName = STAT_NAMES[m.stat];
  const value =
    m.op === 'mult'
      ? STAT_RULES[m.stat].percentMode === 'speed'
        ? `속도 ×${num(m.value)}`
        : `×${num(m.value)}`
      : m.op === 'flat'
        ? `${m.value >= 0 ? '+' : ''}${num(m.value)}`
      : STAT_RULES[m.stat].percentMode === 'speed'
        ? `속도 +${num(m.value * 100, 1)}%`
        : `${m.value >= 0 ? '+' : ''}${num(m.value * 100, 1)}%`;
  const cond = m.condition ? ` (조건: ${BEHAVIORS[m.condition.hasBehavior].name})` : '';
  return `${target}${statName} ${value}${cond}`;
}
