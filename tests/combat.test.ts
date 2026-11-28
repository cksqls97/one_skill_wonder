import { describe, expect, it } from 'vitest';
import { damagePerCast, evaluate } from '../src/core/combat/evaluate';
import { computeRotation } from '../src/core/combat/rotation';
import { emptyLoadout, loadGameData } from '../src/core/data/gameData';
import { equip } from '../src/core/items/loadout';
import { rawGameData } from '../src/core/data/rawData';
import type { BehaviorType } from '../src/core/data/types';
import type { SkillResult } from '../src/core/modifiers/pipeline';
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

  it('회귀 잔상은 갈래마다 돌아와 이번 시전의 직접 피해(갈래 포함)에 비율만큼 곱해지고, 장판은 반복하지 않는다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'return_strike', params: { damageRatio: 2 } },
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
    // 단일: 직접 200×(1+2×0.5) = 400, 장판 200×1틱 = 200, 회귀 400×2 = 800 → 1400
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(1400);
    // 5명: 직접 200×3갈래 = 600, 장판 200, 회귀 600×2 = 1200 → 2000
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(2000);
  });

  it('잔상 분신은 이번 시전의 직접 타격을 회전 횟수만큼 그대로 반복한다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'afterimage', params: { spins: 3, damageRatio: 0.5 } },
      ],
    });
    const d = loadGameData(raw);
    const bolt = evaluate(d, equip(d, emptyLoadout(d), 'ring_1', 'item_test_ring')).skills.find((s) => s.skillId === 'skill_bolt')!;
    // 단일: 200 + 200×0.5×3회 = 500
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(500);
    // 5명: 볼트는 1명만 맞히므로 같음 (분신은 원래 타격을 그대로 반복)
    expect(damagePerCast(bolt, 100, 5)).toBeCloseTo(500);
  });

  it('전투력은 기준 상황의 로테이션 DPS다', () => {
    const e = evaluate(data, emptyLoadout(data));
    // 볼트: 0.25회/초 × 200 = 50, 남는 0.75초 × 기본 100 = 75
    expect(e.combatPower).toBeCloseTo(125);
  });
});

describe('2단계 형태 변화 기대값 (발도 일섬, 천공 연격)', () => {
  const data = loadGameData(rawGameData);
  const ATTACK = 100;
  /** 실제 스킬 정의 + 원하는 형태 변화만 붙인 결과 */
  function withBehaviors(skillId: string, behaviors: { type: BehaviorType; params: Record<string, number> }[]): SkillResult {
    const def = data.skills.get(skillId)!;
    return { skillId, name: def.name, base: { ...def.base }, stats: { ...def.base }, behaviors: behaviors.map((b) => ({ ...b, sources: ['test'] })), applied: [] };
  }
  const cast = (skillId: string) => {
    const b = data.skills.get(skillId)!.base;
    return ATTACK * b.damage * b.hitCount;
  };

  it('이중 일섬과 집중 천공은 한 대상에게 시전 피해 × 비율을 더한다 (적 수와 무관)', () => {
    const cross = withBehaviors('skill_iaido', [{ type: 'cross_slash', params: { damageRatio: 0.5 } }]);
    expect(damagePerCast(cross, ATTACK, 1)).toBeCloseTo(cast('skill_iaido') * 1.5);
    const crowdBase = cast('skill_iaido') * data.skills.get('skill_iaido')!.base.crowdTargets;
    expect(damagePerCast(cross, ATTACK, 5)).toBeCloseTo(crowdBase + cast('skill_iaido') * 0.5);
    const implode = withBehaviors('skill_barrage', [{ type: 'implode', params: { damageRatio: 0.4 } }]);
    expect(damagePerCast(implode, ATTACK, 1)).toBeCloseTo(cast('skill_barrage') * 1.4);
  });

  it('관통은 다수 대상에서만 적을 더 맞히고, 피해 증가는 단일 대상에도 적용된다', () => {
    const pierce = withBehaviors('skill_barrage', [{ type: 'pierce', params: { extraTargets: 1, length: 180, angleDeg: 34, damageBonus: 0.2 } }]);
    expect(damagePerCast(pierce, ATTACK, 1)).toBeCloseTo(cast('skill_barrage') * 1.2);
    expect(damagePerCast(pierce, ATTACK, 5)).toBeCloseTo(cast('skill_barrage') * 2 * 1.2);
  });

  it('공간 균열은 시전 피해 × 비율을 균열 범위 안 적 수만큼 더한다', () => {
    const rift = withBehaviors('skill_iaido', [{ type: 'rift', params: { damageRatio: 0.5, riftTargets: 3, radius: 160, angleDeg: 110 } }]);
    const base5 = cast('skill_iaido') * data.skills.get('skill_iaido')!.base.crowdTargets;
    expect(damagePerCast(rift, ATTACK, 5)).toBeCloseTo(base5 + cast('skill_iaido') * 0.5 * 3);
    expect(damagePerCast(rift, ATTACK, 1)).toBeCloseTo(cast('skill_iaido') * 1.5);
  });

  it('정지 난무와 피니시 폭쇄는 직접 피해(이중 일섬 포함)에 곱해진다', () => {
    const flurry = withBehaviors('skill_iaido', [
      { type: 'cross_slash', params: { damageRatio: 0.5 } },
      { type: 'flurry', params: { slashes: 3, damageRatio: 0.2 } },
    ]);
    expect(damagePerCast(flurry, ATTACK, 1)).toBeCloseTo(cast('skill_iaido') * 1.5 * (1 + 3 * 0.2));
    const finisher = withBehaviors('skill_barrage', [{ type: 'finisher', params: { damageRatio: 0.9 } }]);
    expect(damagePerCast(finisher, ATTACK, 1)).toBeCloseTo(cast('skill_barrage') * 1.9);
  });
});

describe('3단계 형태 변화 기대값 (섬광 돌진, 부유검)', () => {
  const data = loadGameData(rawGameData);
  const ATTACK = 100;
  function withBehaviors(skillId: string, behaviors: { type: BehaviorType; params: Record<string, number> }[]): SkillResult {
    const def = data.skills.get(skillId)!;
    return { skillId, name: def.name, base: { ...def.base }, stats: { ...def.base }, behaviors: behaviors.map((b) => ({ ...b, sources: ['test'] })), applied: [] };
  }
  const cast = (skillId: string) => {
    const b = data.skills.get(skillId)!.base;
    return ATTACK * b.damage * b.hitCount;
  };
  const crowd = (skillId: string) => Math.min(5, data.skills.get(skillId)!.base.crowdTargets);

  it('추적 돌진은 한 대상에게 왕복 횟수 × 비율을 더하고, 병진 분신은 그 직접 피해까지 곱한다', () => {
    const pursuit = withBehaviors('skill_flash_dash', [{ type: 'pursuit', params: { passes: 3, damageRatio: 0.4 } }]);
    expect(damagePerCast(pursuit, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * (1 + 1.2));
    expect(damagePerCast(pursuit, ATTACK, 5)).toBeCloseTo(cast('skill_flash_dash') * (crowd('skill_flash_dash') + 1.2));
    const both = withBehaviors('skill_flash_dash', [
      { type: 'pursuit', params: { passes: 3, damageRatio: 0.4 } },
      { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } },
    ]);
    expect(damagePerCast(both, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * 2.2 * (1 + 2 * 0.5));
  });

  it('잔광 궤적은 틱 수 × 비율을 궤적 위 적 수만큼 더하고, 병진 분신은 궤적을 반복하지 않는다', () => {
    const trail = { type: 'trail' as const, params: { duration: 3, tickInterval: 0.5, tickDamageRatio: 0.2, trailTargets: 2.6, width: 40 } };
    const s = withBehaviors('skill_flash_dash', [trail]);
    expect(damagePerCast(s, ATTACK, 5)).toBeCloseTo(cast('skill_flash_dash') * (crowd('skill_flash_dash') + 6 * 0.2 * 2.6));
    const withClones = withBehaviors('skill_flash_dash', [trail, { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } }]);
    expect(damagePerCast(withClones, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * (1 * 2 + 6 * 0.2));
  });

  it('집중 사출은 비검을 한 대상에게 모으고, 궤도 확장은 다수 대상에서 적을 더 맞히며 피해가 늘어난다', () => {
    const volley = withBehaviors('skill_orbit_blades', [{ type: 'volley', params: { damageRatio: 2, reach: 2 } }]);
    expect(damagePerCast(volley, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * 2);
    expect(damagePerCast(volley, ATTACK, 1)).toBeCloseTo(cast('skill_orbit_blades') * 2);
    const widen = withBehaviors('skill_orbit_blades', [{ type: 'widen', params: { extraTargets: 1, speedBonus: 0.5, radiusScale: 1.5 } }]);
    expect(damagePerCast(widen, ATTACK, 1)).toBeCloseTo(cast('skill_orbit_blades') * 1.5);
    expect(damagePerCast(widen, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * Math.min(5, crowd('skill_orbit_blades') + 1) * 1.5);
  });

  it('검우 낙하는 이번 시전의 직접 피해에 비율만큼 더한다', () => {
    const rain = withBehaviors('skill_orbit_blades', [{ type: 'blade_rain', params: { damageRatio: 1.5 } }]);
    expect(damagePerCast(rain, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * crowd('skill_orbit_blades') * 2.5);
  });
});
