import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { computeSkill, type SourcedModifier } from '../src/core/modifiers/pipeline';
import { makeFixture, sourced, sourcedDefs } from './fixture';

const data = loadGameData(makeFixture());
const bolt = data.skills.get('skill_bolt')!;
const boltWith = (mods: SourcedModifier[]) => computeSkill(bolt, mods);
const cooldownPct = (value: number) => sourcedDefs([{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'cooldown', op: 'percent', value }]);

describe('수정자 합산 (v2: %는 더하고 배수는 곱함)', () => {
  it('범용 %와 태그 %는 서로 곱하지 않고 더한다', () => {
    const r = boltWith(sourced('ring_fire', 'ring_global'));
    // 2 × (1 + 0.5 + 0.5) = 4  (곱하기였다면 2 × 1.5 × 1.5 = 4.5)
    expect(r.stats.damage).toBeCloseTo(4);
  });

  it('배수(mult)는 % 합에 곱해지고, 배수끼리도 서로 곱한다 (마일스톤·형태 단계 도약)', () => {
    // 2 × (1 + 0.5) × 2 = 6
    expect(boltWith(sourced('ring_global', 'bolt_double')).stats.damage).toBeCloseTo(6);
    // 2 × 2 × 2 = 8
    expect(boltWith(sourced('bolt_double', 'bolt_double')).stats.damage).toBeCloseTo(8);
  });

  it('쿨타임은 회복 속도 방식: 기본 ÷ (1 + 합) ÷ 배수', () => {
    expect(boltWith(cooldownPct(1)).stats.cooldown).toBeCloseTo(2); // 4 ÷ (1 + 1)
    expect(boltWith([...cooldownPct(1), ...sourced('bolt_haste')]).stats.cooldown).toBeCloseTo(1); // 4 ÷ 2 ÷ 2
  });

  it('태그가 맞지 않는 스킬에는 태그 수정자가 붙지 않는다', () => {
    const basic = computeSkill(data.skills.get('skill_basic')!, sourced('ring_fire'));
    expect(basic.stats.damage).toBeCloseTo(1);
    expect(basic.applied).toHaveLength(0);
  });
});

describe('형태 변화와 조건부 수정자', () => {
  it('분열 형태 변화가 없으면 분열 파라미터 수정과 분열 조건부 수정자는 비활성으로 표시된다', () => {
    const r = boltWith(sourced('tier4'));
    // 4단계 자체의 형태 변화(검흔)만 붙어 있음
    expect(r.behaviors.map((b) => b.type)).toEqual(['mark']);
    expect(r.stats.hitCount).toBe(1);
    const inactive = r.applied.filter((a) => !a.active);
    expect(inactive).toHaveLength(2);
    expect(inactive.every((a) => a.reason?.includes('split'))).toBe(true);
  });

  it('형태 변화가 있으면 파라미터와 조건부 수정자가 적용된다', () => {
    const r = boltWith(sourced('tier4', 'split'));
    expect(r.behaviors).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'split', params: { count: 5, damageRatio: 1, overflow: 0 } })]));
    expect(r.stats.hitCount).toBe(2);
    expect(r.applied.every((a) => a.active)).toBe(true);
  });

  it('수정자 목록은 범용 → 태그 → 스킬 → 형태 변화 순서로 정렬된다', () => {
    const order = ['global', 'tag', 'skill', 'behavior'];
    const stages = boltWith(sourced('tier4', 'split', 'ring_fire', 'ring_global')).applied.map((a) => order.indexOf(a.stage));
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
  });
});
