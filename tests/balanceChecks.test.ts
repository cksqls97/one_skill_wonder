import { describe, expect, it } from 'vitest';
import { runBalanceChecks } from '../src/core/balance/checks';
import { loadGameData } from '../src/core/data/gameData';
import type { RawGameData } from '../src/core/data/types';
import { makeFixture } from './fixture';

/**
 * 검증 규칙 자체가 맞게 판정하는지 작은 데이터로 확인합니다.
 * fixture 기준 전투력 (단일 대상):
 *   장비 없음 125 = 볼트 0.25회 × 200 + 기본 0.75초 × 100
 *   화염 반지 150 = 볼트 0.25회 × 300 + 기본 75
 *   세트 2피스 210 = 공격력 120, 볼트 0.25회 × 480 + 기본 0.75초 × 120
 */
function withBalance(edit: (raw: RawGameData) => void) {
  const raw = makeFixture();
  raw.balance.builds = [
    { id: 'b_bare', name: '맨몸', loadout: {} },
    { id: 'b_ring', name: '화염 반지', loadout: { ring_1: 'item_ring_fire' } },
    { id: 'b_set2', name: '세트 2피스', loadout: { helmet: 'item_set_helmet', chest: 'item_set_chest' } },
  ];
  raw.balance.roles.push({ id: 'area', name: '광역 특화', primaryScenario: 'single' });
  edit(raw);
  return runBalanceChecks(loadGameData(raw));
}

describe('역할별 목표 비율', () => {
  const setup = (ratio: number, tolerance: number) =>
    withBalance((raw) => {
      raw.balance.finalBuilds = [
        { build: 'b_set2', skillId: 'skill_bolt', role: 'single' },
        { build: 'b_ring', skillId: 'skill_bolt', role: 'area' },
      ];
      raw.balance.roleTargets = [{ scenario: 'single', reference: 'single', ratios: { single: 1, area: ratio }, tolerance }];
    });
  const areaCheck = (r: ReturnType<typeof setup>) => r.checks.find((c) => c.name.includes('화염 반지'))!;

  it('목표 비율 안이면 통과', () => {
    // 화염 반지 150 / 세트 2피스 210 = 71.4%
    const r = setup(0.7, 0.05);
    expect(r.tuning.finals[1]!.dps.single).toBeCloseTo(150);
    expect(areaCheck(r).pass).toBe(true);
  });

  it('목표 비율에서 벗어나면 실패', () => {
    expect(areaCheck(setup(0.85, 0.05)).pass).toBe(false);
  });
});

describe('단계별 증가폭', () => {
  const setup = (range: [number, number]) =>
    withBalance((raw) => {
      raw.balance.stepGainRanges = { set2: range };
      raw.balance.progressions = [
        { name: '경로', role: 'single', steps: [{ build: 'b_bare' }, { build: 'b_set2', gain: 'set2' }] },
      ];
    });
  const gainCheck = (r: ReturnType<typeof setup>) => r.checks.find((c) => c.name.startsWith('단계 증가폭'))!;

  it('증가폭이 범위 안이면 통과', () => {
    // 125 → 210 = +68%
    const r = setup([0.6, 0.8]);
    expect(r.tuning.progressions[0]!.steps[1]!.gain).toBeCloseTo(0.68);
    expect(gainCheck(r).pass).toBe(true);
  });

  it('증가폭이 범위를 넘으면 실패', () => {
    expect(gainCheck(setup([0.05, 0.2])).pass).toBe(false);
  });

  it('순서가 거꾸로면 성장 순서 실패', () => {
    const r = withBalance((raw) => {
      raw.balance.progressions = [{ name: '경로', role: 'single', steps: [{ build: 'b_set2' }, { build: 'b_bare' }] }];
    });
    expect(r.checks.find((c) => c.name.startsWith('성장 순서'))!.pass).toBe(false);
  });
});

describe('피해 % 합 편차', () => {
  it('완성 빌드 간 % 합 차이가 크면 실패', () => {
    // 세트 2피스: 볼트 피해 +100%, 화염 반지: +50% → (1+1.0)/(평균 1.75) = +14%, (1+0.5)/1.75 = -14%
    const r = withBalance((raw) => {
      raw.balance.tolerances.damagePercentSpread = 0.1;
      raw.balance.finalBuilds = [
        { build: 'b_set2', skillId: 'skill_bolt', role: 'single' },
        { build: 'b_ring', skillId: 'skill_bolt', role: 'single' },
      ];
    });
    const spread = r.checks.filter((c) => c.name.startsWith('피해 % 합 편차'));
    expect(spread).toHaveLength(2);
    expect(spread.every((c) => !c.pass)).toBe(true);
  });
});
