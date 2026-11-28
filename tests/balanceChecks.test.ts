import { describe, expect, it } from 'vitest';
import { runBalanceChecks } from '../src/core/balance/checks';
import { loadGameData } from '../src/core/data/gameData';
import type { RawGameData } from '../src/core/data/types';
import { makeFixture } from './fixture';

/**
 * 검증 규칙 자체가 맞게 판정하는지 작은 데이터로 확인합니다.
 * fixture 볼트 스킬: a = 분열 지팡이 + 분열 보주, b = 잔상 지팡이 + 잔상 보주.
 * 기준값을 실제 계산값에 맞추면 통과, 크게 벗어나게 하면 실패하는지를 봅니다.
 */
function withBalance(edit: (raw: RawGameData) => void = () => {}) {
  const raw = makeFixture();
  raw.balance.builds = [
    { id: 'b_aa', name: 'a/a', loadout: { weapon: 'item_split_staff', subweapon: 'item_split_orb' } },
    { id: 'b_bb', name: 'b/b', loadout: { weapon: 'item_echo_staff', subweapon: 'item_echo_orb' } },
    { id: 'b_ab', name: 'a/b', loadout: { weapon: 'item_split_staff', subweapon: 'item_echo_orb' } },
    { id: 'b_ba', name: 'b/a', loadout: { weapon: 'item_echo_staff', subweapon: 'item_split_orb' } },
    { id: 'b_bare', name: '맨몸', loadout: {} },
    { id: 'b_set2', name: '세트 2피스', loadout: { helmet: 'item_set_helmet', chest: 'item_set_chest' } },
  ];
  raw.balance.skills = [{ skillId: 'skill_bolt', role: 'single', aa: 'b_aa', bb: 'b_bb', ab: 'b_ab', ba: 'b_ba' }];
  edit(raw);
  return runBalanceChecks(loadGameData(raw));
}

const base = withBalance();
const bolt = base.tuning.setups[0]!;
const find = (r: ReturnType<typeof withBalance>, prefix: string) => r.checks.find((c) => c.name.startsWith(prefix))!;

describe('세팅 간 차이', () => {
  const actual = bolt.dps.bb.single! / bolt.dps.aa.single!;

  it('보스전에서 파밍 세팅 ÷ 보스 세팅이 허용 범위 안이면 통과', () => {
    const r = withBalance((raw) => (raw.balance.setupRules.crossRatio = { boss: [actual - 0.01, actual + 0.01], farm: [0, 1] }));
    expect(find(r, '세팅 간 차이 (단일)').pass).toBe(true);
  });

  it('허용 범위를 벗어나면 실패', () => {
    const r = withBalance((raw) => (raw.balance.setupRules.crossRatio = { boss: [actual + 0.1, actual + 0.3], farm: [0, 1] }));
    expect(find(r, '세팅 간 차이 (단일)').pass).toBe(false);
  });
});

describe('스킬 간 균형과 역할 기울기', () => {
  // 같은 빌드를 역할만 다르게 두 번 넣음: 기준(단일 역할 평균)과 실제값이 같아짐
  const twoRoles = (tilt: number) =>
    withBalance((raw) => {
      raw.balance.skills.push({ ...raw.balance.skills[0]!, role: 'area' });
      raw.balance.setupRules.roleTilt = tilt;
    });
  const areaBossCheck = (r: ReturnType<typeof withBalance>) =>
    r.checks.filter((c) => c.name.startsWith('스킬 간 균형 (단일)'))[1]!;

  it('불리한 역할 스킬은 기준 × (1 - 기울기)가 목표: 기울기 0이면 같은 빌드라 통과', () => {
    expect(areaBossCheck(twoRoles(0)).pass).toBe(true);
  });

  it('기울기 30%면 같은 빌드(100%)는 목표 70% ± 10%를 벗어나 실패', () => {
    expect(areaBossCheck(twoRoles(0.3)).pass).toBe(false);
  });
});

describe('섞은 조합', () => {
  // a/b는 같은 무기(a)를 쓴 a/a와 비교
  const ratio = bolt.dps.ab.single! / bolt.dps.aa.single!;

  it('같은 무기를 쓴 맞춘 조합 대비 비율이 범위 안이면 통과, 밖이면 실패', () => {
    const pass = withBalance((raw) => (raw.balance.setupRules.mixedRatio = [ratio - 0.01, ratio + 0.01]));
    expect(find(pass, '섞은 조합 (단일): 볼트 a/b').pass).toBe(true);
    const fail = withBalance((raw) => (raw.balance.setupRules.mixedRatio = [ratio + 0.05, ratio + 0.2]));
    expect(find(fail, '섞은 조합 (단일): 볼트 a/b').pass).toBe(false);
  });
});

describe('피해 % 합 편차', () => {
  // 보스 세팅: 피해 % 0, 파밍 세팅: 잔상 보주의 조건부 +20% → 평균 1.1 대비 ±9.1%
  it('허용 범위가 좁으면 실패, 넓으면 통과', () => {
    const tight = withBalance((raw) => (raw.balance.tolerances.damagePercentSpread = 0.05));
    expect(tight.checks.filter((c) => c.name.startsWith('피해 % 합')).some((c) => !c.pass)).toBe(true);
    const loose = withBalance((raw) => (raw.balance.tolerances.damagePercentSpread = 0.1));
    expect(loose.checks.filter((c) => c.name.startsWith('피해 % 합')).every((c) => c.pass)).toBe(true);
  });
});

describe('단계별 증가폭과 성장 순서', () => {
  /** fixture 전투력: 맨몸 125, 세트 2피스 210 (공격력 120, 볼트 계수 4) → +68% */
  const setup = (range: [number, number], steps = [{ build: 'b_bare' }, { build: 'b_set2', gain: 'set2' }]) =>
    withBalance((raw) => {
      raw.balance.stepGainRanges = { set2: range };
      raw.balance.progressions = [{ name: '경로', role: 'single', steps }];
    });

  it('증가폭이 범위 안이면 통과', () => {
    const r = setup([0.6, 0.8]);
    expect(r.tuning.progressions[0]!.steps[1]!.gain).toBeCloseTo(0.68);
    expect(find(r, '단계 증가폭').pass).toBe(true);
  });

  it('증가폭이 범위를 넘으면 실패', () => {
    expect(find(setup([0.05, 0.2]), '단계 증가폭').pass).toBe(false);
  });

  it('순서가 거꾸로면 성장 순서 실패', () => {
    expect(find(setup([0, 1], [{ build: 'b_set2' }, { build: 'b_bare' }]), '성장 순서').pass).toBe(false);
  });
});
