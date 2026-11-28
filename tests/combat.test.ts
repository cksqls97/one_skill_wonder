import { describe, expect, it } from 'vitest';
import { damagePerCast, evaluate } from '../src/core/combat/evaluate';
import { computeRotation } from '../src/core/combat/rotation';
import { emptyLoadout, loadGameData } from '../src/core/data/gameData';
import { equip } from '../src/core/items/loadout';
import { makeFixture } from './fixture';

describe('최적 로테이션', () => {
  it('효율이 높은 스킬을 쿨타임마다 쓰고 남는 시간은 기본 공격으로 채운다', () => {
    const r = computeRotation([
      { skillId: 'basic', damagePerCast: 100, castTime: 1, cooldown: 0 },
      { skillId: 'big', damagePerCast: 1000, castTime: 1, cooldown: 4 },
    ]);
    // big: 0.25회/초 × 1000 = 250, 남는 0.75초 × 100 = 75
    expect(r.dps).toBeCloseTo(325);
    expect(r.idleShare).toBeCloseTo(0);
  });

  it('효율이 기본 공격보다 낮은 스킬은 쓰지 않는다', () => {
    const r = computeRotation([
      { skillId: 'basic', damagePerCast: 100, castTime: 1, cooldown: 0 },
      { skillId: 'weak', damagePerCast: 50, castTime: 1, cooldown: 2 },
    ]);
    expect(r.dps).toBeCloseTo(100);
    expect(r.usage.find((u) => u.skillId === 'weak')!.castsPerSecond).toBe(0);
  });

  it('쿨타임 없는 스킬이 없으면 남는 시간은 쉬는 시간이 된다', () => {
    const r = computeRotation([{ skillId: 'a', damagePerCast: 100, castTime: 1, cooldown: 4 }]);
    expect(r.dps).toBeCloseTo(25);
    expect(r.idleShare).toBeCloseTo(0.75);
  });
});

describe('시전 1회 피해와 형태 변화', () => {
  const data = loadGameData(makeFixture());

  it('분열은 단일 대상에서 focus 비율만큼, 다수 대상에서 갈래 수만큼 늘어난다', () => {
    const e = evaluate(data, equip(data, emptyLoadout(data), 'weapon', 'item_split_staff'));
    const bolt = e.skills.find((s) => s.skillId === 'skill_bolt')!;
    // 공격력 100 × 계수 2 = 200
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(200 * (1 + 2 * 0.5));
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(200 * 3);
  });

  it('검흔과 잔상은 시전 전체(장판, 방출 포함)에 곱해지고, 방출은 범위 안 적 수만큼 더해진다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'nova', params: { damageRatio: 1, burstTargets: 3 } },
        // 태그 단위 형태 변화: fire 태그를 가진 모든 스킬에 검흔
        { kind: 'behavior', scope: 'tag', target: 'fire', behavior: 'mark', params: { damageRatio: 0.5 } },
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'echo', params: { repeats: 1, damageRatio: 1 } },
      ],
    });
    const d = loadGameData(raw);
    const bolt = evaluate(d, equip(d, emptyLoadout(d), 'ring_1', 'item_test_ring')).skills.find((s) => s.skillId === 'skill_bolt')!;
    // 단일: (직접 200 + 방출 200×1) × 검흔 1.5 × 잔상 2 = 1200
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(1200);
    // 5명: (직접 200×1 + 방출 200×3) × 1.5 × 2 = 2400
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(2400);
  });

  it('회귀 잔상은 분열 갈래와 무관하게 검기 하나만 되돌아오며, 직접 타격만 반복한다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'return_strike', params: { damageRatio: 2, extraTargets: 1 } },
        {
          kind: 'behavior',
          scope: 'skill',
          target: 'skill_bolt',
          behavior: 'ground_zone',
          params: { duration: 1, tickInterval: 1, tickDamageRatio: 1, zoneTargets: 1, radius: 70 },
        },
      ],
    });
    const d = loadGameData(raw);
    const loadout = equip(d, equip(d, emptyLoadout(d), 'ring_1', 'item_test_ring'), 'weapon', 'item_split_staff');
    const bolt = evaluate(d, loadout).skills.find((s) => s.skillId === 'skill_bolt')!;
    // 단일: 직접 200×(1+2×0.5) = 400, 장판 200×1틱 = 200, 회귀 200×2×1명 = 400 → 1000
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(1000);
    // 5명: 직접 200×3갈래 = 600, 장판 200, 회귀 200×2×(본래 1명 + 1명) = 800 → 1600
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(1600);
  });

  it('잔상 분신은 분신 범위 안 적에게 직접 타격을 회전 횟수만큼 반복한다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'afterimage', params: { spins: 3, damageRatio: 0.5, cloneTargets: 2 } },
      ],
    });
    const d = loadGameData(raw);
    const bolt = evaluate(d, equip(d, emptyLoadout(d), 'ring_1', 'item_test_ring')).skills.find((s) => s.skillId === 'skill_bolt')!;
    // 단일: 200 + 200×0.5×3회×1명 = 500
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(500);
    // 5명: 직접 200×1명 + 200×0.5×3회×2명 = 800
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(800);
  });

  it('전투력은 기준 상황의 로테이션 DPS다', () => {
    const e = evaluate(data, emptyLoadout(data));
    // 볼트: 0.25회/초 × 200 = 50, 남는 0.75초 × 기본 100 = 75
    expect(e.combatPower).toBeCloseTo(125);
  });
});
