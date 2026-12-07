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

  it('유도 분열은 갈래 수만큼 서로 다른 적에게 꽂히므로, 단일 대상에서는 1갈래, 다수 대상에서는 갈래 수만큼', () => {
    const e = evaluate(data, equip(data, emptyLoadout(data), 'weapon', 'item_split_staff'));
    const bolt = e.skills.find((s) => s.skillId === 'skill_bolt')!;
    // 공격력 100 × 계수 2 = 200
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(200);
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

  it('연발 검기(예전 회귀 잔상)는 갈래마다 이번 시전의 직접 피해(갈래 포함)에 비율만큼 곱해지고, 방출은 반복하지 않는다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_test_ring',
      name: '시험 반지',
      slotType: 'ring',
      modifiers: [
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'return_strike', params: { damageRatio: 2, blades: 2 } },
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'nova', params: { damageRatio: 1, burstTargets: 1 } },
      ],
    });
    const d = loadGameData(raw);
    const loadout = equip(d, equip(d, emptyLoadout(d), 'ring_1', 'item_test_ring'), 'weapon', 'item_split_staff');
    const bolt = evaluate(d, loadout).skills.find((s) => s.skillId === 'skill_bolt')!;
    // 단일: 직접 200×1갈래 = 200, 방출 200, 회귀 200×2 = 400 → 800
    expect(damagePerCast(bolt, 100, 1)).toBeCloseTo(800);
    // 5명: 직접 200×3갈래 = 600, 방출 200, 회귀 600×2 = 1200 → 2000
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
    // a 방향은 완전한 단일기: 기본 동작이 다수기여도 군집에서 대상 하나만
    expect(data.skills.get('skill_iaido')!.base.maxTargets).toBeGreaterThan(1);
    expect(damagePerCast(cross, ATTACK, 5)).toBeCloseTo(cast('skill_iaido') * 1.5);
    const implode = withBehaviors('skill_barrage', [{ type: 'implode', params: { damageRatio: 0.4 } }]);
    expect(damagePerCast(implode, ATTACK, 1)).toBeCloseTo(cast('skill_barrage') * 1.4);
    expect(damagePerCast(implode, ATTACK, 5)).toBeCloseTo(cast('skill_barrage') * 1.4);
  });

  it('집중형 주변 타격: 군집에서 (min(적 수, 최대 대상 수) - 1)마리가 본 타격 × 비율, 보스전은 그대로', () => {
    const plain = withBehaviors('skill_iaido', [{ type: 'cross_slash', params: { damageRatio: 0.5, splashRatio: 0 } }]);
    const splash = withBehaviors('skill_iaido', [{ type: 'cross_slash', params: { damageRatio: 0.5, splashRatio: 0.4 } }]);
    const others = data.skills.get('skill_iaido')!.base.maxTargets - 1;
    expect(damagePerCast(splash, ATTACK, 1)).toBeCloseTo(damagePerCast(plain, ATTACK, 1));
    expect(damagePerCast(splash, ATTACK, 5)).toBeCloseTo(damagePerCast(plain, ATTACK, 5) + cast('skill_iaido') * 0.4 * others);
    expect(damagePerCast(splash, ATTACK, 2)).toBeCloseTo(damagePerCast(plain, ATTACK, 2) + cast('skill_iaido') * 0.4);
  });

  it('산개 연격은 찌르기마다 min(적 수, 대상 수)마리에게 배율만큼 꽂힌다', () => {
    const scatter = withBehaviors('skill_barrage', [{ type: 'scatter', params: { targets: 3, damageRatio: 0.8, overflow: 0 } }]);
    expect(damagePerCast(scatter, ATTACK, 1)).toBeCloseTo(cast('skill_barrage') * 0.8);
    expect(damagePerCast(scatter, ATTACK, 5)).toBeCloseTo(cast('skill_barrage') * 3 * 0.8);
  });

  it('다중 일섬은 시전 피해 × 비율을 min(적 수, 대상 수)마리만큼 더한다', () => {
    const multi = withBehaviors('skill_iaido', [{ type: 'multi_slash', params: { targets: 3, damageRatio: 0.5 } }]);
    expect(damagePerCast(multi, ATTACK, 5)).toBeCloseTo(cast('skill_iaido') * (1 + 0.5 * 3));
    expect(damagePerCast(multi, ATTACK, 1)).toBeCloseTo(cast('skill_iaido') * 1.5);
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
  const crowd = (skillId: string) => Math.min(5, data.skills.get(skillId)!.base.maxTargets);

  it('관통 난무는 돌진을 한 대상으로 모으고 베는 횟수 × 비율을 더하며, 협공 분신은 그 직접 피해까지 곱한다', () => {
    const rush = withBehaviors('skill_flash_dash', [{ type: 'rush', params: { slashes: 3, damageRatio: 0.4 } }]);
    expect(damagePerCast(rush, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * (1 + 1.2));
    // 보스 세팅은 완전한 단일기: 다수 대상에서도 한 대상
    expect(damagePerCast(rush, ATTACK, 5)).toBeCloseTo(cast('skill_flash_dash') * (1 + 1.2));
    const both = withBehaviors('skill_flash_dash', [
      { type: 'rush', params: { slashes: 3, damageRatio: 0.4 } },
      { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } },
    ]);
    expect(damagePerCast(both, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * 2.2 * (1 + 2 * 0.5));
  });

  it('연쇄 분신은 다른 적 수만큼 분신 × 비율을, 남는 분신은 overflow 비율로 직접 피해에 더한다 (협공 분신이 반복)', () => {
    const params = { chains: 3, damageRatio: 0.4, overflow: 0.5 };
    const chain = withBehaviors('skill_flash_dash', [{ type: 'chain', params }]);
    expect(damagePerCast(chain, ATTACK, 5)).toBeCloseTo(cast('skill_flash_dash') * (crowd('skill_flash_dash') + 1.2));
    // 적 2마리: 다른 적 1마리 제 피해 + 남는 분신 2 × 0.5
    expect(damagePerCast(chain, ATTACK, 2)).toBeCloseTo(cast('skill_flash_dash') * (2 + 0.4 * (1 + 2 * 0.5)));
    // 보스 1마리: 분신 3 모두 overflow
    expect(damagePerCast(chain, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * (1 + 0.4 * 3 * 0.5));
    const withClones = withBehaviors('skill_flash_dash', [{ type: 'chain', params }, { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } }]);
    expect(damagePerCast(withClones, ATTACK, 1)).toBeCloseTo(cast('skill_flash_dash') * 1.6 * 2);
  });

  it('검진 포위는 비검을 한 대상에게 모으고(추가 비검만큼 강해짐), 비검 산개는 다수 대상에서 더 많은 적에게 꽂힌다', () => {
    const cage = withBehaviors('skill_orbit_blades', [{ type: 'encircle', params: { damageRatio: 2, extraBlades: 1, bladeRatio: 0.5 } }]);
    expect(damagePerCast(cage, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * 2.5);
    expect(damagePerCast(cage, ATTACK, 1)).toBeCloseTo(cast('skill_orbit_blades') * 2.5);
    const swarm = withBehaviors('skill_orbit_blades', [{ type: 'swarm', params: { targets: 5, damageRatio: 1.5, overflow: 0.5 } }]);
    // 단일 대상: 1마리 + 남는 4타격 × 0.5
    expect(damagePerCast(swarm, ATTACK, 1)).toBeCloseTo(cast('skill_orbit_blades') * (1 + 4 * 0.5) * 1.5);
    expect(damagePerCast(swarm, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * 5 * 1.5);
  });

  it('검우 낙하는 이번 시전의 직접 피해에 비율만큼 더한다', () => {
    const rain = withBehaviors('skill_orbit_blades', [{ type: 'blade_rain', params: { damageRatio: 1.5 } }]);
    expect(damagePerCast(rain, ATTACK, 5)).toBeCloseTo(cast('skill_orbit_blades') * crowd('skill_orbit_blades') * 2.5);
  });
});

describe('평타 세트 형태 변화 기대값 (기본 베기)', () => {
  const data = loadGameData(rawGameData);
  const ATTACK = 100;
  function withBehaviors(behaviors: { type: BehaviorType; params: Record<string, number> }[]): SkillResult {
    const def = data.skills.get('skill_basic_attack')!;
    return { skillId: def.id, name: def.name, base: { ...def.base }, stats: { ...def.base }, behaviors: behaviors.map((b) => ({ ...b, sources: ['test'] })), applied: [] };
  }
  const base = data.skills.get('skill_basic_attack')!.base;
  const cast = ATTACK * base.damage * base.hitCount;

  it('연격은 기본 베기를 한 대상으로 모으고 이어 베기 횟수 × 비율을 더한다 (완전한 단일기)', () => {
    const combo = withBehaviors([{ type: 'combo', params: { extraHits: 3, damageRatio: 0.4 } }]);
    expect(damagePerCast(combo, ATTACK, 1)).toBeCloseTo(cast * (1 + 1.2));
    expect(damagePerCast(combo, ATTACK, 5)).toBeCloseTo(cast * (1 + 1.2));
  });

  it('검풍은 기본 베기를 min(적 수, 대상 수)마리에게, 남는 타격은 overflow 비율로', () => {
    const sweep = withBehaviors([{ type: 'sweep', params: { targets: 5, damageRatio: 0.8, overflow: 0.25 } }]);
    expect(damagePerCast(sweep, ATTACK, 5)).toBeCloseTo(cast * 5 * 0.8);
    expect(damagePerCast(sweep, ATTACK, 1)).toBeCloseTo(cast * (1 + 4 * 0.25) * 0.8);
  });
});
