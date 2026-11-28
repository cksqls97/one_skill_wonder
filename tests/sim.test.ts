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
    // 직접 피해 + 장판 (직접 피해 × 0.5 × 2틱) = 직접 피해 × 2
    const castDamage = ATTACK * s.def.base.damage * s.def.base.hitCount;
    expect(dealt).toBeCloseTo(castDamage * 2);
    expect(mark).toBeCloseTo(castDamage * 2 * 0.3);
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

  const castOf = (skillId: string) => {
    const b = data.skills.get(skillId)!.base;
    return ATTACK * b.damage * b.hitCount;
  };

  it('발도 일섬: 기를 모은 뒤 일직선 위의 적을 벤다', () => {
    const world = makeWorld();
    const s = skillWith('skill_iaido', []);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_iaido'));
  });

  it('이중 일섬 / 집중 천공: 가장 많이 맞은 적에게 시전 피해 × 비율', () => {
    for (const [skillId, type] of [['skill_iaido', 'cross_slash'], ['skill_barrage', 'implode']] as const) {
      const world = makeWorld();
      const s = skillWith(skillId, [{ type, params: { damageRatio: 0.7 } }]);
      executeCast(world, s.def, s.result, ATTACK, world.player, 0);
      run(world, 3);
      expect(damageBy(world, type)).toBeCloseTo(castOf(skillId) * 0.7);
    }
  });

  it('공간 균열: 잠시 뒤 부채꼴 안의 적에게 시전 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_iaido', [{ type: 'rift', params: { damageRatio: 0.5, riftTargets: 3, radius: 160, angleDeg: 110 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    expect(damageBy(world, 'rift')).toBeCloseTo(castOf('skill_iaido') * 0.5);
  });

  it('정지 난무: 맞은 적이 받은 직접 피해를 잔상 베기 횟수만큼 비율로 반복', () => {
    const world = makeWorld();
    const s = skillWith('skill_iaido', [{ type: 'flurry', params: { slashes: 3, damageRatio: 0.2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 4);
    expect(damageBy(world, 'flurry')).toBeCloseTo(castOf('skill_iaido') * 3 * 0.2);
  });

  it('피니시 폭쇄: 시전이 끝나면 맞은 적이 받은 직접 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_barrage', [{ type: 'finisher', params: { damageRatio: 0.9 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    expect(damageBy(world, 'finisher')).toBeCloseTo(castOf('skill_barrage') * 0.9);
  });

  it('관통: 찌르기가 길게 뻗어 뒤쪽 적까지 맞히고 피해가 늘어난다', () => {
    const world = makeWorld('crowd');
    // 앞(40)과 뒤(150)에 한 마리씩, 나머지는 멀리
    world.enemies.forEach((e, i) => {
      e.x = world.player.x + (i === 0 ? 40 : i === 1 ? 150 : 0);
      e.y = world.player.y + (i < 2 ? 0 : 1000);
    });
    const plain = skillWith('skill_barrage', []);
    executeCast(world, plain.def, plain.result, ATTACK, world.player, 0);
    run(world, 2);
    const plainHit = new Set(world.drainDamageEvents().map((d) => d.enemyId));
    expect(plainHit.size).toBe(1);
    const s = skillWith('skill_barrage', [{ type: 'pierce', params: { extraTargets: 1, length: 180, angleDeg: 34, damageBonus: 0.2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const events = world.drainDamageEvents();
    expect(new Set(events.map((d) => d.enemyId)).size).toBe(2);
    expect(events.reduce((sum, d) => sum + d.amount, 0)).toBeCloseTo(castOf('skill_barrage') * 2 * 1.2);
  });

  it('섬광 돌진: 조준 방향으로 이동하며 경로 위의 적을 베고, 적을 밀지 않고 통과한다', () => {
    const world = makeWorld('single', 80);
    const s = skillWith('skill_flash_dash', []);
    const rt = s.def.runtime as { kind: 'dash'; distance: number };
    const startX = world.player.x;
    const enemyX = world.enemies[0]!.x;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(startX + rt.distance, 0);
    expect(world.enemies[0]!.x).toBeCloseTo(enemyX);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_flash_dash'));
  });

  it('섬광 돌진: 경기장 끝에서는 끝까지만 이동한다', () => {
    const world = makeWorld('single', 30);
    world.player.x = sandboxConfig.arena.width - 60;
    const s = skillWith('skill_flash_dash', []);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(sandboxConfig.arena.width - sandboxConfig.player.radius, 0);
  });

  it('추적 돌진 / 병진 분신: 왕복 횟수 × 비율, 분신은 직접 피해(왕복 포함) × 비율 × 분신 수', () => {
    const world = makeWorld('single', 80);
    const s = skillWith('skill_flash_dash', [
      { type: 'pursuit', params: { passes: 3, damageRatio: 0.4 } },
      { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const by = (src: string) => events.filter((e) => e.source === src).reduce((sum, e) => sum + e.amount, 0);
    const c = castOf('skill_flash_dash');
    expect(by('pursuit')).toBeCloseTo(c * 1.2);
    expect(by('parallel')).toBeCloseTo(c * 2.2 * 0.5 * 2);
  });

  it('잔광 궤적: 경로 위에 남은 적이 틱마다 시전 피해 × 비율을 받는다', () => {
    const world = makeWorld('single', 80);
    const s = skillWith('skill_flash_dash', [{ type: 'trail', params: { duration: 3, tickInterval: 0.5, tickDamageRatio: 0.2, trailTargets: 2.6, width: 40 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 5);
    expect(damageBy(world, 'trail')).toBeCloseTo(castOf('skill_flash_dash') * 0.2 * 6);
  });

  it('부유검: 지속 시간 동안 타수만큼 나누어 주변 적을 베고, 시전 시간 뒤에도 계속된다', () => {
    const world = makeWorld();
    const s = skillWith('skill_orbit_blades', []);
    const rt = s.def.runtime as { kind: 'orbit'; duration: number };
    const ctx = executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, s.def.base.castTime + 0.05);
    expect(ctx.completed).toBe(false);
    run(world, rt.duration);
    expect(ctx.completed).toBe(true);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_orbit_blades'));
  });

  it('집중 사출: 비검이 가장 가까운 적 하나에게만 배율만큼 꽂힌다', () => {
    const world = makeWorld('crowd', 40);
    world.enemies.forEach((e, i) => {
      e.x = world.player.x + 40 + i * 20;
      e.y = world.player.y;
    });
    const s = skillWith('skill_orbit_blades', [{ type: 'volley', params: { damageRatio: 2, reach: 2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 6);
    const events = world.drainDamageEvents();
    expect(new Set(events.map((e) => e.enemyId)).size).toBe(1);
    expect(events.reduce((sum, e) => sum + e.amount, 0)).toBeCloseTo(castOf('skill_orbit_blades') * 2);
  });

  it('궤도 확장: 넓어진 궤도가 원래 범위 밖 적까지 맞히고 피해가 늘어난다', () => {
    const rt = data.skills.get('skill_orbit_blades')!.runtime as { kind: 'orbit'; radius: number };
    // 원래 궤도 밖, 1.5배 궤도 안
    const world = makeWorld('single', rt.radius + 40);
    const plain = skillWith('skill_orbit_blades', []);
    executeCast(world, plain.def, plain.result, ATTACK, world.player, 0);
    run(world, 6);
    expect(damageBy(world, 'hit')).toBe(0);
    const s = skillWith('skill_orbit_blades', [{ type: 'widen', params: { extraTargets: 1, speedBonus: 0.5, radiusScale: 1.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 6);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_orbit_blades') * 1.5);
  });

  it('검우 낙하: 부유검이 끝나면 맞은 적이 받은 직접 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_orbit_blades', [{ type: 'blade_rain', params: { damageRatio: 1.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 7);
    expect(damageBy(world, 'blade_rain')).toBeCloseTo(castOf('skill_orbit_blades') * 1.5);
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

describe('실측 DPS vs 이론 전투력 (자동 로테이션, 따라오는 보스)', () => {
  /**
   * 실제 플레이에서는 쿨타임이 돌아와도 다른 스킬 시전이 끝날 때까지 기다리는 시간이 생기므로
   * 실측은 이론보다 약간 낮습니다. 형태 변화가 없는 경우 그 차이가 작아야 모델이 믿을 만합니다.
   * 섬광 돌진이 보스를 지나쳐 가므로, 던전처럼 보스가 플레이어를 따라옵니다.
   */
  function measure(buildId: string | null, seconds = 60) {
    const world = new World(sandboxConfig, 'single');
    // 보스가 다가와 자리 잡을 때까지 대기
    run(world, 3);
    world.resetMeter();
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
