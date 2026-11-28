import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { emptyLoadout, loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import type { BehaviorType, SkillDef } from '../src/core/data/types';
import type { SkillResult } from '../src/core/modifiers/pipeline';
import { executeCast } from '../src/game/sim/cast';
import { sandboxConfig, validateSandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { World } from '../src/game/sim/world';

const DT = 1 / 60;
const data = loadGameData(rawGameData);

/** 플레이어 바로 앞(오른쪽 dist)에 멈춰 있는 적 1마리 */
function makeWorld(modeId = 'single', dist = 40): World {
  const world = new World(sandboxConfig, modeId);
  world.enemyMovement = false;
  world.enemies.forEach((e, i) => {
    e.x = world.player.x + dist + i * 0.01;
    e.y = world.player.y;
  });
  return world;
}

function run(world: World, seconds: number, each?: () => void): void {
  for (let t = 0; t < seconds; t += DT) {
    each?.();
    world.update(DT, { moveX: 0, moveY: 0 });
  }
}

/** 테스트용 스킬 결과: 실제 스킬 정의 + 원하는 형태 변화 */
function skillWith(skillId: string, behaviors: { type: BehaviorType; params: Record<string, number> }[]): { def: SkillDef; result: SkillResult } {
  const def = data.skills.get(skillId)!;
  return {
    def,
    result: {
      skillId,
      name: def.name,
      base: { ...def.base },
      stats: { ...def.base },
      behaviors: behaviors.map((b) => ({ ...b, sources: ['test'] })),
      applied: [],
    },
  };
}

const totalDamage = (world: World) => world.drainDamageEvents().reduce((s, d) => s + d.amount, 0);
const damageBy = (world: World, source: string) =>
  world
    .drainDamageEvents()
    .filter((d) => d.source === source)
    .reduce((s, d) => s + d.amount, 0);

describe('샌드박스 설정', () => {
  it('data/sandbox.json은 오류가 없다', () => {
    expect(validateSandboxConfig(sandboxConfig)).toEqual([]);
  });
});

describe('실제 동작의 피해량 (멈춘 적 1마리)', () => {
  const ATTACK = 1000;

  it('형태 변화 없는 검기: 타격 피해 = 공격력 × 계수', () => {
    const world = makeWorld();
    const s = skillWith('skill_sword_wave', []);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(totalDamage(world)).toBeCloseTo(ATTACK * s.def.base.damage);
  });

  it('장판: 틱 수 × 시전 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_sword_wave', [{ type: 'ground_zone', params: { duration: 3, tickInterval: 0.5, tickDamageRatio: 0.2, zoneTargets: 2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 4);
    expect(damageBy(world, 'ground_zone')).toBeCloseTo(ATTACK * s.def.base.damage * 0.2 * 6);
  });

  it('회귀 잔상: 돌아오며 같은 적을 한 번 더 벤다', () => {
    const world = makeWorld('single', 120);
    const s = skillWith('skill_sword_wave', [{ type: 'return_strike', params: { damageRatio: 2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(damageBy(world, 'return_strike')).toBeCloseTo(ATTACK * s.def.base.damage * 2);
  });

  it('잔상 분신: 같은 회전을 반복 → 회전 수 × 시전 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_whirlwind', [{ type: 'afterimage', params: { spins: 3, damageRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 4);
    const castDamage = ATTACK * s.def.base.damage * s.def.base.hitCount;
    expect(damageBy(world, 'afterimage')).toBeCloseTo(castDamage * 0.5 * 3);
  });

  it('집속 + 회귀 잔상: 잔상이 집속 추가 적중까지 포함한 그 갈래의 피해를 비율만큼 다시 벤다', () => {
    const world = makeWorld('single', 120);
    const s = skillWith('skill_sword_wave', [
      { type: 'focus_strike', params: { extraHits: 2, damageRatio: 0.5 } },
      { type: 'return_strike', params: { damageRatio: 1 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const castDamage = ATTACK * s.def.base.damage;
    // 갈래가 준 피해 = 직접 1회 + 집속 2회 × 0.5 = castDamage × 2 → 회귀가 그만큼 다시 벰
    expect(damageBy(world, 'return_strike')).toBeCloseTo(castDamage * 2);
  });

  it('응축 + 잔상 분신: 분신이 응축된 일격(한 대상, 배율 적용)을 그대로 반복한다', () => {
    const world = makeWorld('single', 40);
    const s = skillWith('skill_whirlwind', [
      { type: 'condense', params: { damageRatio: 2, reach: 1.5 } },
      { type: 'afterimage', params: { spins: 1, damageRatio: 0.5 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 4);
    const castDamage = ATTACK * s.def.base.damage * s.def.base.hitCount;
    const events = world.drainDamageEvents();
    const sum = (src: string) => events.filter((d) => d.source === src).reduce((a, d) => a + d.amount, 0);
    expect(sum('hit')).toBeCloseTo(castDamage * 2);
    expect(sum('afterimage')).toBeCloseTo(castDamage * 2 * 0.5);
  });

  it('폭풍 방출: 끝 위치 주변 적에게 시전 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_whirlwind', [{ type: 'nova', params: { damageRatio: 1.5, burstTargets: 3 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const castDamage = ATTACK * s.def.base.damage * s.def.base.hitCount;
    expect(damageBy(world, 'nova')).toBeCloseTo(castDamage * 1.5);
  });

  it('검흔: 시전이 다 끝난 뒤, 그 시전으로 입힌 피해(장판 포함) × 비율만큼 폭발', () => {
    const world = makeWorld();
    const s = skillWith('skill_sword_wave', [
      { type: 'ground_zone', params: { duration: 1, tickInterval: 0.5, tickDamageRatio: 0.5, zoneTargets: 1 } },
      { type: 'mark', params: { damageRatio: 0.3 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const dealt = events.filter((d) => d.source !== 'mark').reduce((sum, d) => sum + d.amount, 0);
    const mark = events.filter((d) => d.source === 'mark').reduce((sum, d) => sum + d.amount, 0);
    // 직접 4000 + 장판 4000×0.5×2틱 = 8000
    expect(dealt).toBeCloseTo(8000);
    expect(mark).toBeCloseTo(8000 * 0.3);
  });

  it('잔상: 잠시 뒤 같은 시전을 비율만큼 반복하고, 잔상이 다시 잔상을 만들지 않는다', () => {
    const world = makeWorld();
    const s = skillWith('skill_sword_wave', [{ type: 'echo', params: { repeats: 1, damageRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    expect(totalDamage(world)).toBeCloseTo(ATTACK * s.def.base.damage * 1.5);
  });

  it('분열: 갈래 수만큼 투사체가 나간다 (가까운 적에게는 여러 갈래가 함께 맞을 수 있음)', () => {
    const world = makeWorld('single', 40);
    const s = skillWith('skill_sword_wave', [{ type: 'split', params: { count: 3, focus: 0.5 } }]);
    const ctx = executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    expect(ctx.children).toHaveLength(3);
    run(world, 1);
    const hits = world.drainDamageEvents().length;
    expect(hits).toBeGreaterThanOrEqual(1);
    expect(hits).toBeLessThanOrEqual(3);
  });
});

describe('조작', () => {
  it('바라보는 방향은 마지막 이동 방향이고, 멈춰도 유지된다', () => {
    const w = new World(sandboxConfig, 'single');
    expect(w.player.facing).toBe(0);
    w.update(DT, { moveX: 0, moveY: -1 });
    expect(w.player.facing).toBeCloseTo(-Math.PI / 2);
    w.update(DT, { moveX: 0, moveY: 0 });
    expect(w.player.facing).toBeCloseTo(-Math.PI / 2);
    w.update(DT, { moveX: -1, moveY: 1 });
    expect(w.player.facing).toBeCloseTo((3 * Math.PI) / 4);
  });

  it('키 설정이 서로 겹치면 설정 검증에서 걸린다', () => {
    const bad = structuredClone(sandboxConfig);
    bad.controls.toggleEnemyMovement = 'Q';
    expect(validateSandboxConfig(bad).join()).toContain('키가 겹침 (Q)');
  });

  it('스킬을 슬롯이 아닌 키에 묶으면 설정 검증에서 걸린다', () => {
    const bad = structuredClone(sandboxConfig);
    bad.controls.skillKeys.skill_whirlwind = 'F';
    expect(validateSandboxConfig(bad).join()).toContain('슬롯 키');
  });
});

describe('플레이어 이동 시 적 추격', () => {
  it('플레이어가 이동 중이면 적이 catchUpMultiplier만큼 빨리 다가온다', () => {
    const { baseSpeed, catchUpMultiplier } = sandboxConfig.enemy;
    const enemyStep = (moveY: number) => {
      const w = new World(sandboxConfig, 'single');
      const before = { x: w.enemies[0]!.x, y: w.enemies[0]!.y };
      w.update(0.5, { moveX: 0, moveY });
      return Math.hypot(w.enemies[0]!.x - before.x, w.enemies[0]!.y - before.y);
    };
    expect(enemyStep(0)).toBeCloseTo(0.5 * baseSpeed);
    expect(enemyStep(1)).toBeCloseTo(0.5 * baseSpeed * catchUpMultiplier);
  });
});

describe('실측 DPS vs 이론 전투력 (자동 로테이션, 멈춘 보스)', () => {
  /**
   * 실제 플레이에서는 쿨타임이 돌아와도 다른 스킬 시전이 끝날 때까지 기다리는 시간이 생기므로
   * 실측은 이론보다 약간 낮습니다. 형태 변화가 없는 경우 그 차이가 작아야 모델이 믿을 만합니다.
   */
  function measure(buildId: string | null, seconds = 60) {
    const world = makeWorld('single', 40);
    const controller = new SkillController(data);
    const ev = evaluate(data, buildId ? resolveBuild(data, buildId) : emptyLoadout(data));
    controller.setEvaluation(ev);
    run(world, seconds, () => controller.autoCast(world));
    return { measured: world.measuredDps(), theory: controller.theoreticalDps(world)! };
  }

  it('장비 없음: 실측이 이론의 90~102% 안', () => {
    const { measured, theory } = measure(null);
    expect(measured / theory).toBeGreaterThan(0.9);
    expect(measured / theory).toBeLessThan(1.02);
  });
});
