import { describe, expect, it } from 'vitest';
import { damagePerCast, evaluate, type Evaluation } from '../src/core/combat/evaluate';
import { FUSION_HYBRID_TYPES } from '../src/core/combat/behaviors';
import { loadGameData } from '../src/core/data/gameData';
import { expeditionFile, laddersFile } from '../src/core/expedition/raw';
import { evaluateSetup, expeditionModifiers, setupState, setupTree, type Dir, type SetupSpec } from '../src/core/expedition/state';
import { rawGameData } from '../src/core/data/rawData';
import type { BehaviorType, SkillDef } from '../src/core/data/types';
import type { SkillResult } from '../src/core/modifiers/pipeline';
import { executeCast } from '../src/game/sim/cast';
import { sandboxConfig, validateSandboxConfig } from '../src/game/sim/config';
import { recordCombat } from '../src/game/sim/calibrate';
import { SkillController } from '../src/game/sim/controller';
import { combatMovementInput } from '../src/game/sim/movement';
import { baseDashSpeed, executeUltimate } from '../src/game/sim/ultimate';
import { World, type SimEnemy } from '../src/game/sim/world';

const DT = 1 / 60;
const data = loadGameData(rawGameData);

/** v1 완성 빌드 이름의 스킬 줄임말 → 스킬 ID */
const SETUP_SKILLS: Record<string, string> = {
  wave: 'skill_sword_wave',
  whirl: 'skill_whirlwind',
  iaido: 'skill_iaido',
  barrage: 'skill_barrage',
  dash: 'skill_flash_dash',
  orbit: 'skill_orbit_blades',
  basic: 'skill_basic_attack',
};
const RAPID_MAX = expeditionFile.lines.find((l) => l.id === 'rapid')!.maxCount!;
/**
 * v2에서 수치를 맞춘 주력 스킬의 세팅 줄임말 (출정에서 고를 수 있는 스킬, data/expedition.json mainSkills).
 * 밸런스 성질(군집 실측/이론, 손 조작 +10%, 주력 비중)은 이 스킬만 검사하고, 나머지 스킬은 v2 수치를 맞출 때 mainSkills에 넣으면 함께 검사됨
 */
const TUNED_KEYS = Object.keys(SETUP_SKILLS).filter((k) => expeditionFile.mainSkills.includes(SETUP_SKILLS[k]!));

/** v1 완성 빌드 이름('build_<스킬>_final_<aa|bb>') → v2 세팅: 그 방향 형태 3단계 + 각인 + 연사 최대 (쉬지 않고 쓰는 완성 세팅) */
function specOf(buildId: string): SetupSpec {
  const m = /^build_(\w+?)_final_([ab])\2$/.exec(buildId);
  if (!m) throw new Error(`v2 세팅으로 옮길 수 없는 빌드: ${buildId}`);
  return { skillId: SETUP_SKILLS[m[1]!]!, dir: m[2] as Dir, step: 3, engrave: true, lines: { rapid: RAPID_MAX } };
}

/** 세팅 평가 (모든 클래스 스킬, 그 방향의 극의 궁극기). null = 기본 상태 */
function buildEval(buildId: string | null): Evaluation {
  if (!buildId) return evaluate(data, []);
  const spec = specOf(buildId);
  return evaluate(data, expeditionModifiers(expeditionFile, laddersFile, setupState(expeditionFile, spec), setupTree(expeditionFile, spec)), { mainSkillId: spec.skillId, dir: spec.dir, ultimate: 'direction' });
}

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

function run(world: World, seconds: number, each?: () => void, input = { moveX: 0, moveY: 0 }): void {
  for (let t = 0; t < seconds; t += DT) {
    each?.();
    world.update(DT, input);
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


/** 군집 5마리를 플레이어 오른쪽에 주어진 거리로 세움 (적 이동 꺼짐) */
function crowdAt(distances: number[]): World {
  const world = makeWorld('crowd');
  world.enemies.forEach((e, i) => {
    e.x = world.player.x + distances[i]!;
    e.y = world.player.y + (i % 2 === 0 ? 1 : -1) * 10 * i;
  });
  return world;
}

/** 피해 묶음마다 맞은 서로 다른 적 */
function enemiesByPulse(world: World, source = 'hit'): Set<number>[] {
  const byPulse = new Map<number, Set<number>>();
  for (const d of world.drainDamageEvents()) {
    if (d.source !== source) continue;
    byPulse.set(d.meta!.pulseId, (byPulse.get(d.meta!.pulseId) ?? new Set()).add(d.enemyId));
  }
  return [...byPulse.values()];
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

describe('DPS 측정', () => {
  it('실시간 DPS는 최근 dpsRealtimeWindow초, 평균 DPS는 최근 dpsWindow초 기준', () => {
    const world = makeWorld();
    const boss = world.enemies[0]!;
    boss.hp = boss.maxHp = 1e12;
    const { dpsWindow, dpsRealtimeWindow } = sandboxConfig;
    // 처음 (dpsWindow - dpsRealtimeWindow)초는 초당 100, 마지막 dpsRealtimeWindow초는 초당 1000
    const first = dpsWindow - dpsRealtimeWindow;
    run(world, first, () => world.dealDamage(boss, 100 * DT, 'test'));
    run(world, dpsRealtimeWindow, () => world.dealDamage(boss, 1000 * DT, 'test'));
    // 프레임 단위로 쌓아 경계에서 한 프레임 정도 어긋남
    const near = (v: number, want: number) => expect(Math.abs(v / want - 1)).toBeLessThan(0.03);
    near(world.measuredDps(undefined, dpsRealtimeWindow), 1000);
    near(world.measuredDps(), (100 * first + 1000 * dpsRealtimeWindow) / dpsWindow);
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

  it('다수기: 타격마다 사거리 안의 적 중 최대 대상 수만큼(가까운 순) 동시에 벰, 사거리 밖은 맞지 않음', () => {
    const s = skillWith('skill_whirlwind', []);
    const range = s.def.range;
    // 사거리 안 4마리(가까운 순 30, 80, 150, 190), 밖 1마리
    const world = crowdAt([150, 30, range + 100, 80, 190]);
    const far = world.enemies[2]!;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const pulses = enemiesByPulse(world);
    expect(pulses).toHaveLength(s.def.base.hitCount);
    const max = s.def.base.maxTargets;
    for (const ids of pulses) {
      expect(ids.size).toBe(max);
      expect(ids.has(far.id)).toBe(false);
    }
  });

  it('연발 검기(예전 회귀 잔상): 추가 검기가 같은 적을 한 번 더 벤다', () => {
    const world = makeWorld('single', 120);
    const s = skillWith('skill_sword_wave', [{ type: 'return_strike', params: { damageRatio: 2, blades: 2 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(damageBy(world, 'return_strike')).toBeCloseTo(ATTACK * s.def.base.damage * 2);
  });

  it('연발 검기: 추가 검기가 대상 둘레를 맴돌며 남지 않음 (가까운 적·쓰러진 적, 2026-12-07 플레이 피드백)', () => {
    const s = skillWith('skill_sword_wave', [{ type: 'return_strike', params: { damageRatio: 2, blades: 4 } }]);
    for (const distance of [30, 45, 60, 90, 140, 200]) {
      for (const kill of [false, true]) {
        // 작은 잡몹 하나 (몸 반지름이 작으면 돌 수 있는 빠르기의 한계로 둘레를 맴돌 수 있었음)
        const world = makeWorld('crowd', distance);
        world.enemies.slice(1).forEach((e) => (e.alive = false));
        world.enemies[0]!.radius = 12;
        executeCast(world, s.def, s.result, ATTACK, world.player, 0);
        run(world, 0.05);
        if (kill) for (const e of world.enemies) e.alive = false;
        run(world, 1.5);
        expect(world.effects.filter((e) => !e.done), `거리 ${distance}${kill ? ' · 쓰러짐' : ''}`).toHaveLength(0);
      }
    }
  });

  it('이중 융합: 혼종 칸 둘 + 이중 칸 혼종이 그 시전의 혼종 피해 × 비율로 발동 (시전 20번, 이론과 같게)', () => {
    for (const chain of ['fusion_dash', 'fusion_iaido', 'fusion_barrage'] as const) {
      const partner = FUSION_HYBRID_TYPES.indexOf(chain);
      const s1 = 0.15;
      const s2 = 0.1;
      const c = 0.5;
      const s = skillWith('skill_sword_wave', [
        { type: 'fusion_wave', params: { damageRatio: s1, targets: 2 } },
        { type: 'fusion_basic', params: { damageRatio: s2, targets: 2 } },
        { type: 'fusion_chain', params: { damageRatio: (s1 + s2) * c, chainRatio: c, partner, targets: 2 } },
      ]);
      const world = makeWorld('single', 80);
      for (let i = 0; i < 20; i++) {
        executeCast(world, s.def, s.result, ATTACK, world.player, 0);
        run(world, 1.5);
      }
      run(world, 3);
      const all = world.drainDamageEvents();
      const direct = all.filter((e) => e.source !== 'fusion').reduce((a, e) => a + e.amount, 0);
      const fused = all.filter((e) => e.source === 'fusion').reduce((a, e) => a + e.amount, 0);
      const want = (s1 + s2) * (1 + c);
      expect(fused / (direct * want), chain).toBeCloseTo(1, 2);
      expect(damagePerCast(s.result, ATTACK, 1) / damagePerCast({ ...s.result, behaviors: [] }, ATTACK, 1), chain).toBeCloseTo(1 + want, 5);
    }
  });

  it('융합 혼종 7종: 시전 20번 동안 넣은 혼종 피해 = 직접 피해 × 혼종 몫 (발도·천공처럼 모았다 넣는 것도, 이론과 같게)', () => {
    for (const type of ['fusion_wave', 'fusion_whirl', 'fusion_iaido', 'fusion_dash', 'fusion_barrage', 'fusion_orbit', 'fusion_basic'] as const) {
      const s = skillWith('skill_iaido', [{ type, params: { damageRatio: 0.2, targets: 2 } }]);
      const world = makeWorld('single', 80);
      for (let i = 0; i < 20; i++) {
        executeCast(world, s.def, s.result, ATTACK, world.player, 0);
        run(world, 1.5);
      }
      // 마지막 시전의 혼종(소용돌이·분신 질주 등)이 끝날 때까지
      run(world, 3);
      const all = world.drainDamageEvents();
      const direct = all.filter((e) => e.source !== 'fusion').reduce((a, e) => a + e.amount, 0);
      const fused = all.filter((e) => e.source === 'fusion').reduce((a, e) => a + e.amount, 0);
      expect(fused / (direct * 0.2), type).toBeCloseTo(1, 2);
      expect(damagePerCast(s.result, ATTACK, 1) / damagePerCast({ ...s.result, behaviors: [] }, ATTACK, 1), type).toBeCloseTo(1.2, 5);
    }
  });

  it('잔상 분신: 같은 회전을 반복 → 회전 수 × 시전 피해 × 비율', () => {
    const world = makeWorld();
    const s = skillWith('skill_whirlwind', [{ type: 'afterimage', params: { spins: 3, damageRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 4);
    const castDamage = ATTACK * s.def.base.damage * s.def.base.hitCount;
    expect(damageBy(world, 'afterimage')).toBeCloseTo(castDamage * 0.5 * 3);
  });

  it('집속 + 연발 검기: 추가 검기가 집속 추가 적중까지 포함한 그 갈래의 피해를 비율만큼 넣는다', () => {
    const world = makeWorld('single', 120);
    const s = skillWith('skill_sword_wave', [
      { type: 'focus_strike', params: { extraHits: 2, damageRatio: 0.5 } },
      { type: 'return_strike', params: { damageRatio: 1, blades: 2 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const castDamage = ATTACK * s.def.base.damage;
    // 갈래가 준 피해 = 직접 1회 + 집속 2회 × 0.5 = castDamage × 2 → 회귀가 그만큼 다시 벰
    expect(damageBy(world, 'return_strike')).toBeCloseTo(castDamage * 2);
  });

  it('윤무 회오리: 회전하는 동안 먼 대상에게 따라붙고, 매 타격은 적 하나만 벤다', () => {
    const world = makeWorld('crowd', 300);
    const [target, ...others] = world.enemies;
    // 대상은 오른쪽 200, 나머지는 반대쪽에 모여 있음
    target!.x = world.player.x + 200;
    others.forEach((e, i) => {
      e.x = world.player.x - 60 - i * 5;
      e.y = world.player.y;
    });
    const s = skillWith('skill_whirlwind', [{ type: 'spin_chase', params: { damageRatio: 2, chaseSpeed: 320 } }]);
    const startX = world.player.x;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    // 플레이어가 대상 쪽으로 이동해 몸이 닿는 거리까지 붙음
    expect(world.player.x).toBeGreaterThan(startX + 100);
    const events = world.drainDamageEvents();
    // 타격 한 번(같은 pulse)에 적 하나. 다가가는 동안은 범위 안의 가까운 적, 붙은 뒤에는 대상
    const byPulse = new Map<number, Set<number>>();
    for (const d of events) byPulse.set(d.meta!.pulseId, (byPulse.get(d.meta!.pulseId) ?? new Set()).add(d.enemyId));
    expect(byPulse.size).toBe(s.def.base.hitCount);
    for (const ids of byPulse.values()) expect(ids.size).toBe(1);
    expect(events.at(-1)!.enemyId).toBe(target!.id);
  });

  it('윤무 회오리: 방향키를 누르고 있으면 따라붙지 않고 입력대로 움직인다', () => {
    const world = makeWorld('single', 200);
    const s = skillWith('skill_whirlwind', [{ type: 'spin_chase', params: { damageRatio: 2, chaseSpeed: 320 } }]);
    const start = { x: world.player.x, y: world.player.y };
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    // 대상은 오른쪽, 입력은 아래쪽
    for (let t = 0; t < 0.5; t += DT) world.update(DT, { moveX: 0, moveY: 1 });
    expect(world.player.x).toBeCloseTo(start.x);
    expect(world.player.y).toBeGreaterThan(start.y + 50);
    // 손을 떼면 남은 시전 시간 동안 다시 대상 쪽으로 따라붙음
    const x = world.player.x;
    run(world, 0.3);
    expect(world.player.x).toBeGreaterThan(x + 30);
  });

  it('윤무 + 잔상 분신: 분신이 한 대상 회전 타격(배율 적용)을 그대로 반복한다', () => {
    const world = makeWorld('single', 40);
    const s = skillWith('skill_whirlwind', [
      { type: 'spin_chase', params: { damageRatio: 2, chaseSpeed: 320 } },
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

  it('검흔: 시전이 다 끝난 뒤, 그 시전으로 입힌 피해(집속 포함) × 비율만큼 폭발', () => {
    const world = makeWorld();
    const s = skillWith('skill_sword_wave', [
      { type: 'focus_strike', params: { extraHits: 2, damageRatio: 0.5 } },
      { type: 'mark', params: { damageRatio: 0.3 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const dealt = events.filter((d) => d.source !== 'mark').reduce((sum, d) => sum + d.amount, 0);
    const mark = events.filter((d) => d.source === 'mark').reduce((sum, d) => sum + d.amount, 0);
    // 직접 피해 + 집속 (직접 피해 × 0.5 × 2회) = 직접 피해 × 2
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

  it('유도 분열: 사거리 안의 서로 다른 적에게 갈래가 하나씩 유도되고, 적이 하나면 한 갈래만', () => {
    const s = skillWith('skill_sword_wave', [{ type: 'split', params: { count: 3, damageRatio: 0.8 } }]);
    const world = crowdAt([60, 100, 140, 170, 190]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const events = world.drainDamageEvents();
    expect(new Set(events.map((d) => d.enemyId)).size).toBe(3);
    expect(events.reduce((sum, d) => sum + d.amount, 0)).toBeCloseTo(ATTACK * s.def.base.damage * 0.8 * 3);
    const boss = makeWorld('single', 120);
    const ctx = executeCast(boss, s.def, s.result, ATTACK, boss.player, 0);
    expect(ctx.children).toHaveLength(1);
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

  it('다중 일섬: 일섬 직후 사거리 안의 적 여러 마리를 동시에 벤다', () => {
    const world = crowdAt([60, 100, 140, 170, 190]);
    const s = skillWith('skill_iaido', [{ type: 'multi_slash', params: { targets: 3, damageRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const pulses = enemiesByPulse(world, 'multi_slash');
    expect(pulses).toHaveLength(1);
    expect(pulses[0]!.size).toBe(3);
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

  it('산개 연격: 찌르기가 기본 대상 수보다 많은 적에게 나뉘어 꽂힌다', () => {
    const world = crowdAt([60, 100, 140, 170, 190]);
    const plain = skillWith('skill_barrage', []);
    executeCast(world, plain.def, plain.result, ATTACK, world.player, 0);
    run(world, 2);
    for (const ids of enemiesByPulse(world)) expect(ids.size).toBe(plain.def.base.maxTargets);
    const s = skillWith('skill_barrage', [{ type: 'scatter', params: { targets: 5, damageRatio: 0.8, overflow: 0 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const pulses = enemiesByPulse(world);
    expect(pulses).toHaveLength(s.def.base.hitCount);
    for (const ids of pulses) expect(ids.size).toBe(5);
  });

  // 모든 스킬은 기본이 다수기, a 방향 무기만 완전한 단일기
  it.each([
    ['skill_sword_wave', 'focus_strike', { extraHits: 1, damageRatio: 0.5 }],
    ['skill_iaido', 'cross_slash', { damageRatio: 0.5 }],
    ['skill_barrage', 'implode', { damageRatio: 0.4 }],
    ['skill_iaido', 'multi_slash', { targets: 5, damageRatio: 0.2, mainRatio: 0.5 }],
  ] as const)('%s: 기본은 여러 적을 맞히고, %s를 붙이면 본 타격은 한 적만', (skillId, type, params) => {
    const plainWorld = crowdAt([60, 100, 140, 170, 190]);
    const plain = skillWith(skillId, []);
    executeCast(plainWorld, plain.def, plain.result, ATTACK, plainWorld.player, 0);
    run(plainWorld, 2);
    expect(new Set(plainWorld.drainDamageEvents().filter((d) => d.source === 'hit').map((d) => d.enemyId)).size).toBe(plain.def.base.maxTargets);
    const world = crowdAt([60, 100, 140, 170, 190]);
    const s = skillWith(skillId, [{ type, params: { ...params } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(new Set(world.drainDamageEvents().filter((d) => d.source === 'hit').map((d) => d.enemyId)).size).toBe(1);
  });

  it('섬광 돌진: 조준 방향으로 이동하며 경로 위의 적을 베고, 적을 밀지 않고 통과해 적 바로 너머(passBeyond)에서 멈춘다', () => {
    const world = makeWorld('single', 80);
    const s = skillWith('skill_flash_dash', []);
    const rt = s.def.runtime as { kind: 'dash'; distance: number; passBeyond: number };
    const enemy = world.enemies[0]!;
    const enemyX = enemy.x;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(enemyX + enemy.radius + rt.passBeyond, 0);
    expect(world.player.x).toBeGreaterThan(enemyX);
    expect(world.enemies[0]!.x).toBeCloseTo(enemyX);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_flash_dash'));
  });

  it('섬광 돌진: 조준선 위에 적이 없으면 distance만큼 이동한다', () => {
    const world = makeWorld('single', 80);
    world.enemies[0]!.y += 200;
    const s = skillWith('skill_flash_dash', []);
    const rt = s.def.runtime as { kind: 'dash'; distance: number };
    const startX = world.player.x;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(startX + rt.distance, 0);
  });

  it('근접 그림은 실제로 닿는 대상까지: 기본 베기 휘두르기(첫 대상)·회오리 회전(가장 가까운 대상)이 그 적의 먼 쪽 몸 가장자리까지 커짐 (기본 크기보다 작지 않게)', () => {
    for (const [id, kind] of [['skill_basic_attack', 'cone'], ['skill_whirlwind', 'circle']] as const) {
      const world = makeWorld('single', 170);
      const e = world.enemies[0]!;
      const s = skillWith(id, []);
      executeCast(world, s.def, s.result, ATTACK, world.player, 0);
      const radii: number[] = [];
      for (let t = 0; t < 0.6; t += DT) {
        world.update(DT, { moveX: 0, moveY: 0 });
        for (const v of world.effects.flatMap((x) => x.visuals(world))) if (v.shape === kind && (kind === 'cone' || v.x === world.player.x)) radii.push(v.radius);
      }
      expect([id, Math.max(...radii)]).toEqual([id, expect.closeTo(Math.hypot(e.x - world.player.x, e.y - world.player.y) + e.radius, 0)]);
    }
  });

  it('섬광 돌진: 경기장 끝에서는 끝까지만 이동한다', () => {
    const world = makeWorld('single', 30);
    world.player.x = sandboxConfig.arena.width - 60;
    const s = skillWith('skill_flash_dash', []);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(sandboxConfig.arena.width - sandboxConfig.player.radius, 0);
  });

  it('관통 난무 / 협공 분신: 대상을 지나며 베는 횟수 × 비율, 분신은 직접 피해(난무 포함) × 비율 × 분신 수', () => {
    const world = makeWorld('single', 80);
    const s = skillWith('skill_flash_dash', [
      { type: 'rush', params: { slashes: 3, damageRatio: 0.4 } },
      { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const by = (src: string) => events.filter((e) => e.source === src).reduce((sum, e) => sum + e.amount, 0);
    const c = castOf('skill_flash_dash');
    expect(by('rush')).toBeCloseTo(c * 1.2);
    expect(by('parallel')).toBeCloseTo(c * 2.2 * 0.5 * 2);
  });

  it('베기·찌르기(기본 베기) 타격 표시는 캐릭터 발밑이 아니라 맞은 적마다 그 적의 몸 위에 그린다', () => {
    const world = crowdAt([60, 90, 120]);
    const s = skillWith('skill_basic_attack', []);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    const marked = new Set<number>();
    run(world, 0.8, () => world.effects.forEach((e) => e.visuals(world).forEach((v) => v.key === 'skill_basic_attack' && v.body && marked.add(v.body.enemyId))));
    const hit = new Set(world.drainDamageEvents().map((d) => d.enemyId));
    expect(hit.size).toBe(3);
    expect(marked).toEqual(hit);
  });

  it('협공 분신 연출: 한 대상에 고정된 돌진(관통 난무)이면 분신 대신 치명 일격, 아니면 양옆 분신', () => {
    const keysOf = (behaviors: { type: BehaviorType; params: Record<string, number> }[]) => {
      const world = makeWorld('single', 80);
      const s = skillWith('skill_flash_dash', behaviors);
      executeCast(world, s.def, s.result, ATTACK, world.player, 0);
      const keys = new Set<string>();
      run(world, 2, () => world.effects.forEach((e) => e.visuals(world).forEach((v) => v.key && keys.add(v.key))));
      return keys;
    };
    const single = keysOf([{ type: 'rush', params: { slashes: 3, damageRatio: 0.4 } }, { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } }]);
    expect(single.has('parallel_lethal')).toBe(true);
    expect(single.has('parallel')).toBe(false);
    const multi = keysOf([{ type: 'parallel', params: { clones: 2, damageRatio: 0.5 } }]);
    expect(multi.has('parallel')).toBe(true);
    expect(multi.has('parallel_lethal')).toBe(false);
  });

  it('점멸 연참(연쇄 분신): 점멸하는 동안 캐릭터가 반투명해지고 끝나면 돌아오며, 캐릭터 위치는 그대로', () => {
    const world = crowdAt([60, 90, 120, 150, 180]);
    const s = skillWith('skill_flash_dash', [{ type: 'chain', params: { chains: 3, damageRatio: 0.4, overflow: 0.5, minTravel: 0 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    let phased = false;
    let pos = { x: 0, y: 0 };
    run(world, 0.6, () => {
      if (world.time < world.player.phaseUntil) phased = true;
      pos = { x: world.player.x, y: world.player.y };
    });
    expect(phased).toBe(true);
    run(world, 1);
    expect(world.time).toBeGreaterThan(world.player.phaseUntil);
    expect(world.player.x).toBeCloseTo(pos.x);
    expect(world.player.y).toBeCloseTo(pos.y);
  });

  it('관통 난무: 군집에서도 돌진은 대상 하나에 집중한다 (주변 타격 없으면 다른 적은 맞지 않음)', () => {
    const world = crowdAt([60, 90, 120, 150, 180]);
    const s = skillWith('skill_flash_dash', [{ type: 'rush', params: { slashes: 3, damageRatio: 0.4 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(new Set(world.drainDamageEvents().map((d) => d.enemyId)).size).toBe(1);
  });

  it('연쇄 분신: 분신이 차례로 본체가 가장 많이 벤 적과 다른 적을 추적해 벤다 (적이 하나면 그 적을 overflow 비율로)', () => {
    const world = crowdAt([60, 90, 120, 150, 180]);
    const s = skillWith('skill_flash_dash', [{ type: 'chain', params: { chains: 3, damageRatio: 0.4, overflow: 0.5, minTravel: 0 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const events = world.drainDamageEvents();
    const chained = events.filter((d) => d.source === 'chain');
    expect(chained).toHaveLength(3);
    expect(new Set(chained.map((d) => d.enemyId)).size).toBe(3);
    expect(chained.reduce((sum, d) => sum + d.amount, 0)).toBeCloseTo(castOf('skill_flash_dash') * 0.4 * 3);
    const boss = makeWorld('single', 80);
    executeCast(boss, s.def, s.result, ATTACK, boss.player, 0);
    run(boss, 2);
    expect(damageBy(boss, 'chain')).toBeCloseTo(castOf('skill_flash_dash') * 0.4 * 3 * 0.5);
  });

  it('협공 분신은 점멸 연참이 모두 끝난 뒤 들어가, 연참 피해까지 반복한다', () => {
    const world = crowdAt([60, 90, 120, 150, 180]);
    const s = skillWith('skill_flash_dash', [
      { type: 'chain', params: { chains: 4, damageRatio: 0.4, overflow: 0.5, minTravel: 0 } },
      { type: 'parallel', params: { clones: 2, damageRatio: 0.5 } },
    ]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const by = (src: string) => events.filter((d) => d.source === src).reduce((sum, d) => sum + d.amount, 0);
    expect(by('chain')).toBeCloseTo(castOf('skill_flash_dash') * 0.4 * 4);
    expect(by('parallel')).toBeCloseTo((by('hit') + by('chain')) * 0.5 * 2);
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

  it('검진 포위: 비검이 대상 주변을 둘러싸고, 플레이어가 멀리 가도 포위가 대상을 따라가며 계속 벤다', () => {
    const world = makeWorld('single', 100);
    const target = world.enemies[0]!;
    const s = skillWith('skill_orbit_blades', [{ type: 'encircle', params: { damageRatio: 2, extraBlades: 0, bladeRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    const blades = () => world.effects.flatMap((e) => e.visuals(world)).filter((x) => x.key === 'orbit_blade') as { x: number; y: number }[];
    // 시전 직후: 비검이 플레이어에게서 사출되어 대상 쪽으로 날아가는 중
    run(world, sandboxConfig.effects.encircleLaunch * 0.2);
    for (const b of blades()) expect(Math.hypot(b.x - world.player.x, b.y - world.player.y)).toBeLessThan(Math.hypot(target.x - world.player.x, target.y - world.player.y) * 0.9);
    run(world, sandboxConfig.effects.encircleLaunch);
    // 자리 잡은 뒤: 비검은 플레이어가 아니라 대상 둘레를 돎 (화면이 몸통 중심으로 올려 그리도록 대상 정보가 붙음)
    for (const v of world.effects.flatMap((e) => e.visuals(world)).filter((x) => x.key === 'orbit_blade')) expect(v.body).toEqual({ enemyId: target.id, lift: 1 });
    const ring = target.radius + sandboxConfig.effects.encircleGap;
    for (const b of blades()) expect(Math.hypot(b.x - target.x, b.y - target.y)).toBeLessThanOrEqual(ring + 0.01);
    // 플레이어가 반대쪽으로 1.5초 걸어가도 포위와 타격은 계속됨
    for (let t = 0; t < 1.5; t += DT) world.update(DT, { moveX: -1, moveY: 0 });
    expect(Math.hypot(world.player.x - target.x, world.player.y - target.y)).toBeGreaterThan(300);
    run(world, 6);
    expect(damageBy(world, 'hit')).toBeCloseTo(castOf('skill_orbit_blades') * 2);
  });

  it('검진 포위: 같은 대상을 도는 포위가 겹치면 모든 비검이 원주를 n등분한다', () => {
    const world = makeWorld('single', 80);
    const target = world.enemies[0]!;
    const s = skillWith('skill_orbit_blades', [{ type: 'encircle', params: { damageRatio: 2, extraBlades: 0, bladeRatio: 0.5 } }]);
    const duration = (s.def.runtime as { duration: number }).duration;
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    // 첫 포위가 끝나기 전에 두 번째 포위 (지속 시간 비율로 잡아 지속 시간이 바뀌어도 겹침)
    run(world, duration * 0.15);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    // 새 포위가 자리 잡고 기존 비검이 새 자리로 옮겨 갈 시간 (타격 사이 찌르기 동작이 없는 순간에 잼)
    const interval = duration / s.def.base.hitCount;
    run(world, interval * 6 - (world.time % interval) + interval * 0.4);
    const angles = world.effects
      .flatMap((e) => e.visuals(world))
      .filter((x) => x.key === 'orbit_blade')
      .map((b) => Math.atan2((b as { y: number }).y - target.y, (b as { x: number }).x - target.x))
      .sort((a, b) => a - b);
    const blades = (s.def.runtime as { blades: number }).blades;
    expect(angles).toHaveLength(blades * 2);
    const step = (Math.PI * 2) / angles.length;
    for (let i = 0; i < angles.length; i++) {
      const next = i + 1 < angles.length ? angles[i + 1]! : angles[0]! + Math.PI * 2;
      expect(next - angles[i]!).toBeCloseTo(step, 1);
    }
  });

  it('검진 포위: 비검은 한 번에 한 자루씩 찔러 들어가고, 추가 비검이 포위에 더해지며 피해가 는다', () => {
    const world = makeWorld('crowd', 40);
    world.enemies.forEach((e, i) => {
      e.x = world.player.x + 40 + i * 20;
      e.y = world.player.y;
    });
    const rt = data.skills.get('skill_orbit_blades')!.runtime as { kind: 'orbit'; blades: number; duration: number };
    const s = skillWith('skill_orbit_blades', [{ type: 'encircle', params: { damageRatio: 2, extraBlades: 1, bladeRatio: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    const interval = rt.duration / s.def.base.hitCount;
    // 사출이 끝나 자리 잡은 뒤 첫 타격의 다음 타격 직전: 한 자루가 파고드는 중
    const settled = Math.ceil(sandboxConfig.effects.encircleLaunch / interval) + 1;
    run(world, interval * (settled + 0.95));
    const vis = world.effects.flatMap((e) => e.visuals(world)).filter((x) => x.key === 'orbit_blade') as { x: number; y: number; body: { enemyId: number } }[];
    expect(vis).toHaveLength(rt.blades + 1);
    // 회전 반경은 그리지 않음
    expect(world.effects.flatMap((e) => e.visuals(world)).some((x) => x.shape === 'circle' && x.outline)).toBe(false);
    const t = world.enemies.find((e) => e.id === vis[0]!.body.enemyId)!;
    const ring = t.radius + sandboxConfig.effects.encircleGap;
    const inside = vis.filter((b) => Math.hypot(b.x - t.x, b.y - t.y) < ring - 1);
    expect(inside).toHaveLength(1);
    run(world, 6);
    const events = world.drainDamageEvents();
    expect(new Set(events.map((e) => e.enemyId)).size).toBe(1);
    expect(events.reduce((sum, e) => sum + e.amount, 0)).toBeCloseTo(castOf('skill_orbit_blades') * 2.5);
  });

  it('비검 산개: 타격마다 사거리 안의 적 더 많은 수에게 배율만큼 꽂힌다', () => {
    const world = crowdAt([60, 100, 140, 170, 190]);
    const s = skillWith('skill_orbit_blades', [{ type: 'swarm', params: { targets: 5, damageRatio: 1.5, overflow: 0.5 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 6);
    const events = world.drainDamageEvents().filter((d) => d.source === 'hit');
    expect(new Set(events.map((d) => d.enemyId)).size).toBe(5);
    expect(events.reduce((sum, d) => sum + d.amount, 0)).toBeCloseTo(castOf('skill_orbit_blades') * 5 * 1.5);
    // 보스 1마리: 남는 4타격이 같은 적에게 0.5 비율로 다시 꽂힘
    const boss = makeWorld('single', 60);
    executeCast(boss, s.def, s.result, ATTACK, boss.player, 0);
    run(boss, 6);
    expect(damageBy(boss, 'hit')).toBeCloseTo(castOf('skill_orbit_blades') * (1 + 4 * 0.5) * 1.5);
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
  it('플레이어가 이동 중이거나 원하는 거리보다 catchUpGap 넘게 멀면 빨리 다가온다', () => {
    const { baseSpeed, catchUpMultiplier, catchUpGap } = sandboxConfig.enemy;
    // 군집의 근접 적 하나만 남겨 원하는 거리 + extra에 세우고 0.1초 동안 움직인 거리
    const enemyStep = (extra: number, moveY: number) => {
      const w = new World(sandboxConfig, 'crowd');
      const e = w.enemies[0]!;
      w.enemies = [e];
      e.x = w.player.x + e.stopDistance + extra;
      e.y = w.player.y;
      const before = { x: e.x, y: e.y };
      w.update(0.1, { moveX: 0, moveY });
      return Math.hypot(e.x - before.x, e.y - before.y);
    };
    expect(enemyStep(catchUpGap / 2, 0)).toBeCloseTo(0.1 * baseSpeed);
    expect(enemyStep(catchUpGap / 2, 1)).toBeCloseTo(0.1 * baseSpeed * catchUpMultiplier);
    expect(enemyStep(catchUpGap + 50, 0)).toBeCloseTo(0.1 * baseSpeed * catchUpMultiplier);
  });
});

describe('보스 움직임 패턴과 이동하며 싸우기', () => {
  it('보스는 플레이어 둘레를 돌며 거리를 바꾸고, 그 거리는 모든 스킬 사거리 안', () => {
    const boss = sandboxConfig.modes.find((m) => m.id === 'single')!.groups[0]!;
    expect(boss.movement).toBeDefined();
    const minRange = Math.min(...[...data.skills.values()].map((s) => s.range));
    for (const d of boss.movement!.distances) expect(d).toBeLessThanOrEqual(minRange);
    const world = new World(sandboxConfig, 'single');
    const angles: number[] = [];
    const dists: number[] = [];
    run(world, 12, () => {
      const b = world.enemies[0]!;
      angles.push(Math.atan2(b.y - world.player.y, b.x - world.player.x));
      dists.push(Math.hypot(b.x - world.player.x, b.y - world.player.y));
    });
    // 3초 뒤부터: 자리 잡은 뒤에도 각도와 거리가 계속 바뀜 (허수아비처럼 서 있지 않음)
    const late = (a: number[]) => a.slice(Math.round(3 / DT));
    const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
    expect(spread(late(angles))).toBeGreaterThan(1);
    expect(spread(late(dists))).toBeGreaterThan(40);
  });

  it('이동 입력: 이동과 멈춤을 반복하고, 구간마다 옆걸음 방향이 바뀜', () => {
    const cm = sandboxConfig.combatMovement;
    const world = makeWorld('single', 80);
    const at = (t: number) => {
      world.time = t;
      return combatMovementInput(world, cm);
    };
    const period = cm.moveTime + cm.pauseTime;
    const a = at(0.1);
    const b = at(period + 0.1);
    expect(Math.hypot(a.moveX, a.moveY)).toBeCloseTo(1);
    expect(at(cm.moveTime + cm.pauseTime / 2)).toEqual({ moveX: 0, moveY: 0 });
    // 적이 오른쪽에 있으니 옆걸음은 위/아래, 두 구간이 반대
    expect(Math.sign(a.moveY)).toBe(-Math.sign(b.moveY));
  });

  it('시전 중 대상 고정: 시전을 시작할 때 사거리 안이던 적은 시전 중 멀어져도 맞는다', () => {
    const def = data.skills.get('skill_iaido')!;
    const s = skillWith('skill_iaido', []);
    const world = makeWorld('single', def.range - 20);
    executeCast(world, s.def, s.result, 1000, world.player, 0);
    // 기를 모으는 동안 반대쪽으로 달려 사거리 밖으로
    for (let t = 0; t < s.result.stats.castTime + 0.2; t += DT) world.update(DT, { moveX: -1, moveY: 0 });
    const b = world.enemies[0]!;
    expect(Math.hypot(b.x - world.player.x, b.y - world.player.y) - b.radius).toBeGreaterThan(def.range);
    expect(world.drainDamageEvents().filter((e) => e.source === 'hit').length).toBe(Math.round(s.result.stats.hitCount));
    // 고정은 그 시전에만: 새 시전은 사거리 밖이라 쓰지 못함
    const c = new SkillController(data);
    c.setEvaluation(buildEval(null));
    expect(c.tryCast(world, 'skill_iaido', 0)).toBe(false);
  });

  it('완성 세팅 14개: 이동하며 싸워도 서 있을 때와 DPS가 같다 (움직이는 보스, 목적 상황)', () => {
    const T = 25;
    const from = 5;
    for (const k of ['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])
      for (const [d, mode] of [['aa', 'single'], ['bb', 'crowd']] as const) {
        const dps = (moving: boolean) => {
          const { events } = recordCombat(data, sandboxConfig, mode, specOf(`build_${k}_final_${d}`), 3, T, undefined, moving);
          return events.filter((e) => e.time - 3 >= from).reduce((a, e) => a + e.amount, 0) / (T - from);
        };
        const ratio = dps(true) / dps(false);
        expect(ratio, `${k} ${d}`).toBeGreaterThan(0.97);
        expect(ratio, `${k} ${d}`).toBeLessThan(1.03);
      }
  }, 300000);
});

describe('집중형 a 세팅 주변 타격', () => {
  const ATTACK = 1000;
  /** 형태 변화 없는 시전 1회 본 타격 피해 (주변 타격 비율의 기준) */
  const castOf = (skillId: string) => {
    const b = data.skills.get(skillId)!.base;
    return ATTACK * b.damage * b.hitCount;
  };
  it.each([
    ['skill_whirlwind', 'spin_chase', { damageRatio: 3, chaseSpeed: 0, splashRatio: 0.5 }],
    ['skill_flash_dash', 'rush', { slashes: 2, damageRatio: 0.4, splashRatio: 0.5 }],
    ['skill_iaido', 'cross_slash', { damageRatio: 1, splashRatio: 0.5 }],
    ['skill_sword_wave', 'focus_strike', { extraHits: 2, damageRatio: 0.4, splashRatio: 0.5 }],
    ['skill_orbit_blades', 'encircle', { damageRatio: 1.5, extraBlades: 0, bladeRatio: 0.2, splashRatio: 0.5 }],
    ['skill_basic_attack', 'combo', { extraHits: 2, damageRatio: 0.5, splashRatio: 0.5 }],
  ] as const)('%s + %s: 군집에서 주 대상 외 (최대 대상 수 - 1)마리가 본 타격 × 비율을 받고, 보스 1마리면 피해가 그대로', (skillId, type, params) => {
    const s = skillWith(skillId, [{ type, params: { ...params } }]);
    const plain = skillWith(skillId, [{ type, params: { ...params, splashRatio: 0 } }]);
    const world = crowdAt([60, 90, 120, 150, 180]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const byEnemy = new Map<number, number>();
    for (const d of world.drainDamageEvents()) byEnemy.set(d.enemyId, (byEnemy.get(d.enemyId) ?? 0) + d.amount);
    expect(byEnemy.size).toBe(Math.round(s.result.stats.maxTargets));
    const [main, ...others] = [...byEnemy.values()].sort((a, b) => b - a);
    const perOther = castOf(skillId) * 0.5;
    for (const v of others) expect(v).toBeCloseTo(perOther);
    expect(main!).toBeGreaterThan(perOther);
    // 보스 1마리: 주변 타격이 없어 비율 0과 같음
    const single = (sk: typeof s) => {
      const w = makeWorld('single', 60);
      executeCast(w, sk.def, sk.result, ATTACK, w.player, 0);
      run(w, 2);
      return totalDamage(w);
    };
    expect(single(s)).toBeCloseTo(single(plain));
  });

  it('v2 주력 스킬 완성 세팅: 군집 실측이 이론의 95~105% (주변 타격, 결투 표식·번지는 베기 포함)', () => {
    const T = 25;
    /** 한 방형 측정 시간 (시전이 5번 넘게) */
    const BURST_T = 50;
    const from = 5;
    const crowd = (b: string) => evaluateSetup(data, expeditionFile, laddersFile, specOf(b)).scenarios.find((x) => x.scenario.id === 'crowd')!.rotation.dps;
    for (const k of TUNED_KEYS) {
      for (const d of ['aa', 'bb']) {
        const skillId = SETUP_SKILLS[k]!;
        // 한 방형(쿨타임 6~8초)은 측정 시간 안에 시전이 2~3번뿐이라 초당 피해가 한 번 더 들어오느냐에 크게 흔들림 → 시전 1회 피해(처음·마지막 시전 빼고)로 비교
        if (['skill_iaido', 'skill_barrage'].includes(skillId)) {
          const ev = evaluateSetup(data, expeditionFile, laddersFile, specOf(`build_${k}_final_${d}`));
          const dpc = ev.scenarios.find((x) => x.scenario.id === 'crowd')!.damagePerCast[skillId]!;
          const { events } = recordCombat(data, sandboxConfig, 'crowd', specOf(`build_${k}_final_${d}`), 3, BURST_T, undefined, true);
          const byCast = new Map<number, number>();
          for (const e of events) if (e.meta?.skillId === skillId) byCast.set(e.meta.rootCastId ?? e.meta.castId, (byCast.get(e.meta.rootCastId ?? e.meta.castId) ?? 0) + e.amount);
          const casts = [...byCast.entries()].sort((x, y) => x[0] - y[0]).map(([, v]) => v).slice(1, -1);
          const measured = casts.reduce((a, v) => a + v, 0) / casts.length;
          expect(casts.length, `${k} ${d}`).toBeGreaterThanOrEqual(3);
          expect(measured / dpc, `${k} ${d} (시전 1회)`).toBeGreaterThan(0.95);
          expect(measured / dpc, `${k} ${d} (시전 1회)`).toBeLessThan(1.05);
          continue;
        }
        const theory = crowd(`build_${k}_final_${d}`);
        const { events } = recordCombat(data, sandboxConfig, 'crowd', specOf(`build_${k}_final_${d}`), 3, T, undefined, true);
        const measured = events.filter((e) => e.time - 3 >= from).reduce((a, e) => a + e.amount, 0) / (T - from);
        expect(measured / theory, `${k} ${d}`).toBeGreaterThan(0.95);
        expect(measured / theory, `${k} ${d}`).toBeLessThan(1.05);
      }
    }
  }, 300000);

  it('결투 표식: 주 대상은 받은 피해 × 비율, 다른 맞은 적은 × 비율 × 파편 비율', () => {
    const s = skillWith('skill_whirlwind', [{ type: 'duel_mark', params: { damageRatio: 0.3, othersRatio: 0.25 } }]);
    const world = crowdAt([60, 90, 120, 150, 180]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const hits = new Map<number, number>();
    const marks = new Map<number, number>();
    for (const d of events) (d.source === 'mark' ? marks : hits).set(d.enemyId, ((d.source === 'mark' ? marks : hits).get(d.enemyId) ?? 0) + d.amount);
    const mainId = [...hits].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    expect(marks.size).toBe(hits.size);
    for (const [id, dmg] of hits) expect(marks.get(id)!).toBeCloseTo(dmg * 0.3 * (id === mainId ? 1 : 0.25));
  });

  it('번지는 베기: 맞은 적마다 받은 피해 × 비율이 다른 적에게, 적이 하나면 같은 적에게 × overflow', () => {
    const s = skillWith('skill_whirlwind', [{ type: 'spread', params: { damageRatio: 0.3, overflow: 0.5 } }]);
    const world = crowdAt([60, 90, 120, 150, 180]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 3);
    const events = world.drainDamageEvents();
    const dealt = events.filter((d) => d.source !== 'mark').reduce((a, d) => a + d.amount, 0);
    const spread = events.filter((d) => d.source === 'mark');
    expect(spread.reduce((a, d) => a + d.amount, 0)).toBeCloseTo(dealt * 0.3);
    // 번진 피해는 그 적이 아닌 다른 적에게 (맞지 않았던 적에게도 번질 수 있음)
    expect(new Set(spread.map((d) => d.enemyId)).size).toBeGreaterThan(1);
    const boss = makeWorld('single', 60);
    executeCast(boss, s.def, s.result, ATTACK, boss.player, 0);
    run(boss, 3);
    const be = boss.drainDamageEvents();
    const bossDealt = be.filter((d) => d.source !== 'mark').reduce((a, d) => a + d.amount, 0);
    expect(be.filter((d) => d.source === 'mark').reduce((a, d) => a + d.amount, 0)).toBeCloseTo(bossDealt * 0.3 * 0.5);
  });

  it('흡인 회오리: 타격마다 주변 잡몹을 끌어오고, 회오리 안에 모인 다른 적 수만큼(최대 cap) 타격이 세짐', () => {
    const p = { perEnemy: 0.1, cap: 3, pullRadius: 260, distance: 60, duration: 0.2, hold: 2, packRadius: 110 };
    const total = (behaviors: Parameters<typeof skillWith>[1], dists: number[]) => {
      const s = skillWith('skill_whirlwind', behaviors);
      const world = crowdAt(dists);
      world.enemyMovement = false;
      executeCast(world, s.def, s.result, ATTACK, world.player, 0);
      run(world, 3);
      return { world, dealt: world.drainDamageEvents().reduce((a, d) => a + d.amount, 0) };
    };
    // 처음부터 다섯이 회오리 안: 다른 적 4마리지만 cap 3까지만
    const near = [60, 60, 60, 60, 60];
    const gale = [{ type: 'gale' as const, params: { targets: 5, damageRatio: 1, overflow: 0 } }];
    const base = total(gale, near).dealt;
    expect(total([...gale, { type: 'maelstrom', params: p }], near).dealt).toBeCloseTo(base * (1 + p.perEnemy * p.cap));
    // 멀리 있던 적은 끌려와 모임 (pullRadius 밖은 그대로)
    const { world } = total([...gale, { type: 'maelstrom', params: p }], [150, 180, 200, 230, 350]);
    const pl = world.player;
    const d = (e: SimEnemy) => Math.hypot(e.x - pl.x, e.y - pl.y);
    for (const e of world.enemies.slice(0, 4)) expect(d(e)).toBeLessThan(p.distance + 25);
    expect(d(world.enemies[4]!)).toBeGreaterThan(300);
    // 회오리 안에 혼자면 보너스 없음 (나머지는 끌어오는 거리 밖)
    const alone = [60, 400, 400, 400, 400];
    const one = total(gale, alone).dealt;
    expect(total([...gale, { type: 'maelstrom', params: p }], alone).dealt).toBeCloseTo(one);
  });

  it('연타 가속: 본체 시전이 맞힐 때마다 가속이 쌓여 시전이 빨라지고, 맞히지 못하면 사라짐 (이론은 적이 여럿일 때 가득 찬 가속)', () => {
    const spec: SetupSpec = { skillId: 'skill_basic_attack', dir: 'b', step: 1, engrave: false, lines: {} };
    const ev = evaluateSetup(data, expeditionFile, laddersFile, spec);
    const basic = ev.skills.find((x) => x.skillId === 'skill_basic_attack')!;
    const p = basic.behaviors.find((b) => b.type === 'frenzy')!.params;
    const full = 1 + p.perStack! * p.stacks!;
    // 이론: 무리에서는 가속이 가득 찬 속도, 적이 하나면 그대로
    const without = { ...basic, behaviors: basic.behaviors.filter((b) => b.type !== 'frenzy') };
    expect(damagePerCast(basic, ev.character.attack, 5)).toBeCloseTo(damagePerCast(without, ev.character.attack, 5) * full);
    expect(damagePerCast(basic, ev.character.attack, 1)).toBeCloseTo(damagePerCast(without, ev.character.attack, 1));
    // 실제: 이어 베면 가속이 가득 차고 시전 간격이 시전 시간 ÷ 배율
    const world = crowdAt([60, 70, 80, 90, 100]);
    const c = new SkillController(data);
    c.setEvaluation(ev);
    c.restrictTo(['skill_basic_attack']);
    const starts: number[] = [];
    let last = 0;
    const step = (seconds: number, cast: boolean) => {
      for (let t = 0; t < seconds; t += DT) {
        if (cast) c.autoCast(world);
        if (c.lastCast && c.lastCast.castNo !== last) {
          last = c.lastCast.castNo;
          starts.push(world.time);
        }
        world.update(DT, { moveX: 0, moveY: 0 });
      }
    };
    step(8, true);
    expect(world.hasteStacks('skill_basic_attack')).toEqual({ stacks: p.stacks, max: p.stacks });
    expect(world.castHaste('skill_basic_attack')).toBeCloseTo(full);
    const tail = starts.slice(-11);
    const interval = (tail[10]! - tail[0]!) / 10;
    expect(interval).toBeCloseTo(basic.stats.castTime / full, 2);
    // 처음 시전은 가속 없이
    expect(starts[1]! - starts[0]!).toBeCloseTo(basic.stats.castTime, 1);
    // window초 넘게 맞히지 못하면 모두 사라짐
    step(p.window! + 0.2, false);
    expect(world.hasteStacks('skill_basic_attack').stacks).toBe(0);
    expect(world.castHaste('skill_basic_attack')).toBe(1);
  });

  it('검진 전개: 부유검 소탕 형태는 검진이 fieldDuration초 동안 따라다니며 같은 피해를 나눠 넣고, 시전이 겹쳐도 검진은 하나만 그려짐 (결투 형태에는 없음)', () => {
    const sweep = evaluateSetup(data, expeditionFile, laddersFile, { skillId: 'skill_orbit_blades', dir: 'b', step: 1, engrave: false, lines: {} });
    const duel = evaluateSetup(data, expeditionFile, laddersFile, { skillId: 'skill_orbit_blades', dir: 'a', step: 1, engrave: false, lines: {} });
    const orbit = sweep.skills.find((x) => x.skillId === 'skill_orbit_blades')!;
    const field = orbit.behaviors.find((b) => b.type === 'blade_field')!.params.fieldDuration!;
    expect(duel.skills.find((x) => x.skillId === 'skill_orbit_blades')!.behaviors.some((b) => b.type === 'blade_field')).toBe(false);
    const def = data.skills.get('skill_orbit_blades')!;
    const cast = (result: SkillResult) => {
      const world = crowdAt([60, 70, 80, 90, 100]);
      world.enemyMovement = false;
      executeCast(world, def, result, ATTACK, world.player, 0);
      run(world, field + 0.5);
      const events = world.drainDamageEvents();
      return { total: events.reduce((a, d) => a + d.amount, 0), last: Math.max(...events.map((d) => d.time)) };
    };
    const withField = cast(orbit);
    const without = cast({ ...orbit, behaviors: orbit.behaviors.filter((b) => b.type !== 'blade_field') });
    // 피해는 같고(이론 그대로), 넣는 시간만 길어짐
    expect(withField.total).toBeCloseTo(without.total, 0);
    expect(withField.last).toBeGreaterThan(field - 0.1);
    expect(without.last).toBeLessThan(1);
    // 시전 세 번이 겹쳐도 도는 비검은 한 검진 몫만 그려짐
    const world = crowdAt([60, 70, 80, 90, 100]);
    world.enemyMovement = false;
    const blades = () => world.effects.flatMap((e) => e.visuals?.(world) ?? []).filter((v) => v.key === 'orbit_blade' && v.alpha > 0 && !v.body).length;
    executeCast(world, def, orbit, ATTACK, world.player, 0);
    run(world, 0.05);
    const one = blades();
    expect(one).toBeGreaterThan(0);
    executeCast(world, def, orbit, ATTACK, world.player, 0);
    executeCast(world, def, orbit, ATTACK, world.player, 0);
    run(world, 0.02);
    expect(blades()).toBeLessThanOrEqual(one);
  });

  it('조향 돌진: 섬광 돌진 소탕 형태는 누르고 있는 방향으로 끝까지 달리고, 누르지 않으면 자동 조준 (결투 형태에는 없음)', () => {
    const dash = (dir: 'a' | 'b', steer?: { x: number; y: number }) => {
      const ev = evaluateSetup(data, expeditionFile, laddersFile, { skillId: 'skill_flash_dash', dir, step: 1, engrave: false, lines: {} });
      const world = crowdAt([60, 70, 80, 90, 100]);
      world.enemyMovement = false;
      const c = new SkillController(data);
      c.setEvaluation(ev);
      c.restrictTo(['skill_flash_dash']);
      const from = { x: world.player.x, y: world.player.y };
      c.autoCast(world, steer ? { steer } : {});
      run(world, 0.3);
      const dealt = totalDamage(world);
      return { dx: world.player.x - from.x, dy: world.player.y - from.y, dealt, steers: c.steers('skill_flash_dash') };
    };
    const rt = data.skills.get('skill_flash_dash')!.runtime as { distance: number };
    // 소탕: 위쪽을 누르면 적이 오른쪽에 있어도 위로 끝까지
    const up = dash('b', { x: 0, y: -1 });
    expect(up.steers).toBe(true);
    expect(up.dy).toBeCloseTo(-rt.distance, 0);
    expect(Math.abs(up.dx)).toBeLessThan(1);
    // 사거리 안의 적은 그대로 벰
    expect(up.dealt).toBeGreaterThan(0);
    // 누르지 않으면 자동 조준 (적이 있는 오른쪽으로)
    const auto = dash('b');
    expect(auto.dx).toBeGreaterThan(50);
    // 결투 형태에는 없음 (결투 형태는 분신 돌진: 방향키를 누르면 본체가 돌진하지 않음, 아래 테스트)
    expect(dash('a', { x: 0, y: -1 }).steers).toBe(false);
  });

  it('분신 돌진: 섬광 돌진 결투 형태는 방향키를 누르고 있으면 본체가 돌진하지 않고(자유 이동) 같은 피해를 넣음', () => {
    const dash = (steer?: { x: number; y: number }) => {
      const ev = evaluateSetup(data, expeditionFile, laddersFile, { skillId: 'skill_flash_dash', dir: 'a', step: 1, engrave: false, lines: {} });
      const world = makeWorld('single', 60);
      world.enemyMovement = false;
      const c = new SkillController(data);
      c.setEvaluation(ev);
      c.restrictTo(['skill_flash_dash']);
      const from = { x: world.player.x, y: world.player.y };
      c.autoCast(world, steer ? { steer } : {});
      const dashing = world.isDashing();
      run(world, 1.5);
      return { moved: Math.hypot(world.player.x - from.x, world.player.y - from.y), dealt: totalDamage(world), dashing, phantom: !!c.lastCast?.phantom };
    };
    const body = dash();
    const phantom = dash({ x: 0, y: -1 });
    expect(body.dashing).toBe(true);
    expect(body.moved).toBeGreaterThan(30);
    expect(phantom.phantom).toBe(true);
    expect(phantom.dashing).toBe(false);
    expect(phantom.moved).toBeLessThan(1);
    expect(phantom.dealt).toBeCloseTo(body.dealt, 0);
    // 대상 쪽(오른쪽)을 누르고 있으면 분신이 아니라 본체가 대상을 뚫고 지나감 (비스듬히 눌러도 towardDeg 안이면)
    for (const steer of [{ x: 1, y: 0 }, { x: 1, y: -1 }]) {
      const through = dash(steer);
      expect(through.phantom).toBe(false);
      expect(through.dashing).toBe(true);
      expect(through.moved).toBeGreaterThan(30);
    }
  });

  it('처치 초기화는 이미 다친 적부터 노림 (피해가 무리에 흩어져 아무도 안 쓰러지는 일이 없게)', () => {
    const hitIds = (behaviors: { type: BehaviorType; params: Record<string, number> }[]) => {
      const s = skillWith('skill_barrage', behaviors);
      const world = crowdAt([60, 70, 80, 90, 100]);
      world.enemyMovement = false;
      // 가장 먼 적(평소에는 대상 3마리에 들지 않음)을 미리 다치게 함
      const far = world.enemies[4]!;
      far.hp -= 1;
      executeCast(world, s.def, s.result, ATTACK, world.player, 0);
      run(world, 1.5);
      return { ids: new Set(world.drainDamageEvents().map((d) => d.enemyId)), far: far.id };
    };
    const plain = hitIds([]);
    const reset = hitIds([{ type: 'kill_reset', params: {} }]);
    expect(plain.ids.has(plain.far)).toBe(false);
    expect(reset.ids.has(reset.far)).toBe(true);
    expect(reset.ids.size).toBe(plain.ids.size);
  });

  it('소탕 몰이: 본체 시전마다 범위 안 잡몹(보스 제외)을 캐릭터 쪽 모이는 거리까지 끌어와, 원거리 적도 잠시 가까이 머묾', () => {
    const p = { radius: 300, duration: 0.25, hold: 1.5, distance: 60 };
    const s = skillWith('skill_whirlwind', [{ type: 'gather', params: p }]);
    // 범위 밖 적도 경기장 안에 둠 (경기장 밖 적은 매 프레임 안으로 들어옴)
    const world = crowdAt([120, 180, 250, 330, 350]);
    world.enemyMovement = false;
    const far = world.enemies[3]!;
    const farStart = { x: far.x, y: far.y };
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, p.duration + 0.05);
    const pl = world.player;
    const d = (e: SimEnemy) => Math.hypot(e.x - pl.x, e.y - pl.y);
    for (const e of world.enemies.slice(0, 3)) expect(d(e)).toBeLessThan(p.distance + 25);
    // 범위 밖 적은 그대로
    expect(far.x).toBeCloseTo(farStart.x);
    expect(far.y).toBeCloseTo(farStart.y);
    // 원거리 적도 hold 동안 모이는 거리를 원함
    const ranged = world.enemies[0]!;
    ranged.stopDistance = 170;
    expect(world.desiredDistance(ranged)).toBe(p.distance);
    run(world, p.hold);
    expect(world.desiredDistance(ranged)).toBe(170);
    // 보스는 끌려오지 않음
    const boss = makeWorld('single', 200);
    const b = boss.enemies[0]!;
    const before = { x: b.x, y: b.y };
    boss.enemyMovement = false;
    executeCast(boss, s.def, s.result, ATTACK, boss.player, 0);
    run(boss, p.duration + 0.05);
    expect(b.x).toBeCloseTo(before.x);
    expect(b.y).toBeCloseTo(before.y);
  });

  it('남는 갈래·동시 베기: 적이 모자라면 이미 노린 적에게 overflow 비율로 (유도 분열, 다중 일섬)', () => {
    const split = skillWith('skill_sword_wave', [{ type: 'split', params: { count: 3, damageRatio: 1, overflow: 0.5 } }]);
    const w1 = makeWorld('single', 80);
    executeCast(w1, split.def, split.result, ATTACK, w1.player, 0);
    run(w1, 2);
    expect(totalDamage(w1)).toBeCloseTo(castOf('skill_sword_wave') * (1 + 2 * 0.5));
    const multi = skillWith('skill_iaido', [{ type: 'multi_slash', params: { targets: 5, damageRatio: 0.2, mainRatio: 1, overflow: 0.5 } }]);
    const w2 = makeWorld('single', 80);
    executeCast(w2, multi.def, multi.result, ATTACK, w2.player, 0);
    run(w2, 3);
    expect(damageBy(w2, 'multi_slash')).toBeCloseTo(castOf('skill_iaido') * 0.2 * (1 + 4 * 0.5));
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
    world.drainDamageEvents();
    const controller = new SkillController(data);
    const ev = buildEval(buildId);
    controller.setEvaluation(ev);
    // 측정 구간 전체의 평균 (HUD의 최근 dpsWindow초 값은 시전이 걸치는 정도에 따라 흔들림)
    let total = 0;
    run(world, seconds, () => {
      controller.autoCast(world);
      for (const d of world.drainDamageEvents()) total += d.amount;
    });
    return { measured: total / seconds, theory: controller.theoreticalDps(world)! };
  }

  it('장비 없음: 실측이 이론의 90~102% 안', () => {
    const { measured, theory } = measure(null);
    expect(measured / theory).toBeGreaterThan(0.9);
    expect(measured / theory).toBeLessThan(1.02);
  });
});

describe('보스 세팅 자동 조준', () => {
  it('무기 방향을 평가 결과에 담음 (a/a = a, b/b = b, 무기 없음 = undefined)', () => {
    expect(buildEval('build_wave_final_aa').weaponDirection).toBe('a');
    expect(buildEval('build_wave_final_bb').weaponDirection).toBe('b');
    expect(buildEval(null).weaponDirection).toBeUndefined();
  });

  it('무기 방향별 자동 조준: a = 가장 강한 적, b = 무리, 무기 없음 = 꺼짐', () => {
    const world = new World(sandboxConfig, 'crowd');
    const c = new SkillController(data);
    c.setEvaluation(buildEval('build_wave_final_aa'));
    expect(c.aimAssist(world)?.type).toBe('strongest');
    c.setEvaluation(buildEval('build_wave_final_bb'));
    expect(c.aimAssist(world)?.type).toBe('cluster');
    c.setEvaluation(buildEval(null));
    expect(c.aimAssist(world)).toBeUndefined();
    // 보스전: 무기가 없어도 보스를 조준 (이동 방향과 상관없이 보스를 향해 공격)
    const boss = new World(sandboxConfig, 'single');
    const assist = c.aimAssist(boss);
    expect(assist?.type === 'strongest' && assist.enemy.kind).toBe('boss');
  });

  it('무리 조준: 적이 가장 많이 모인 곳의 중심을 고르고, 화면 밖은 제외', () => {
    const world = new World(sandboxConfig, 'crowd');
    const { x, y } = world.player;
    const [lone, ...pack] = world.enemies;
    // 가까운 외톨이 1마리 vs 위쪽 멀리 모인 4마리
    lone!.x = x + 40;
    lone!.y = y;
    pack.forEach((e, i) => {
      e.x = x - 10 + i * 20;
      e.y = y - 150;
    });
    const c = world.densestCluster(x, y, 80)!;
    expect(c.members).toHaveLength(4);
    expect(c.x).toBeCloseTo(x + 20);
    expect(c.y).toBeCloseTo(y - 150);
    // 무리가 화면 밖이면 화면 안의 외톨이
    const view = { x: x - 100, y: y - 100, width: 200, height: 200 };
    expect(world.densestCluster(x, y, 80, view)!.members).toEqual([lone]);
  });

  it('최대 체력이 큰 적을 고르고, 같으면 가까운 적, 화면 밖은 제외', () => {
    const world = new World(sandboxConfig, 'crowd');
    const [near, far, strong] = world.enemies;
    world.enemies.forEach((e, i) => {
      e.x = world.player.x + 300 + i * 10;
      e.y = world.player.y;
    });
    near!.x = world.player.x + 30;
    far!.x = world.player.x + 60;
    expect(world.strongestEnemy(world.player.x, world.player.y)).toBe(near);
    strong!.maxHp *= 2;
    strong!.x = world.player.x + 100;
    expect(world.strongestEnemy(world.player.x, world.player.y)).toBe(strong);
    // 화면 밖(오른쪽 80px 너머)의 강한 적은 무시
    const view = { x: world.player.x - 80, y: world.player.y - 80, width: 160, height: 160 };
    expect(world.strongestEnemy(world.player.x, world.player.y, view)).toBe(near);
  });
});

describe('a 세팅 손 조작 (스킬마다 다른 방식)', () => {
  function setup(buildId: string) {
    const world = makeWorld('single', 80);
    for (const e of world.enemies) e.hp = e.maxHp = 1e12;
    const c = new SkillController(data);
    c.setEvaluation(buildEval(buildId));
    return { world, c };
  }
  const hitsOf = (world: World, skillId: string) => world.drainDamageEvents().filter((d) => d.meta?.skillId === skillId);
  const sum = (evs: { amount: number }[]) => evs.reduce((a, d) => a + d.amount, 0);
  const KEYS = ['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit'];
  const MAIN: Record<string, string> = { wave: 'skill_sword_wave', whirl: 'skill_whirlwind', iaido: 'skill_iaido', barrage: 'skill_barrage', dash: 'skill_flash_dash', orbit: 'skill_orbit_blades' };

  it('스킬 6개의 a 무기에만 손 조작이 생기고, b 세팅·기본 상태는 없음 (기본 베기는 손 조작 없음)', () => {
    for (const k of KEYS) {
      expect(setup(`build_${k}_final_aa`).c.mechanicFor(MAIN[k]!), k).toBeDefined();
      expect(setup(`build_${k}_final_bb`).c.mechanicFor(MAIN[k]!), k).toBeUndefined();
    }
    expect(setup('build_basic_final_aa').c.mechanicFor('skill_basic_attack')).toBeUndefined();
    const empty = new SkillController(data);
    empty.setEvaluation(buildEval(null));
    expect(empty.mechanicFor('skill_iaido')).toBeUndefined();
  });

  it('차징: 누르지 않으면(탭·자동) 손 조작 없는 시전과 같고, 가득 모아 떼면 피해 × fullMultiplier, 반만 모으면 1 + (배율-1)×0.25', () => {
    const { world, c } = setup('build_iaido_final_aa');
    const m = c.mechanicFor('skill_iaido')!;
    if (m.type !== 'charge') throw new Error('charge가 아님');
    const s = c.evaluation!.skills.find((x) => x.skillId === 'skill_iaido')!;
    const def = data.skills.get('skill_iaido')!;
    // 기준: 손 조작 없이
    const ref = makeWorld('single', 80);
    for (const e of ref.enemies) e.hp = e.maxHp = 1e12;
    executeCast(ref, def, s, c.evaluation!.character.attack, ref.player, 0);
    run(ref, s.stats.castTime + 3);
    const base = sum(hitsOf(ref, 'skill_iaido'));
    // 탭
    c.tryCast(world, 'skill_iaido', 0);
    run(world, s.stats.castTime + 3);
    expect(sum(hitsOf(world, 'skill_iaido')) / base).toBeCloseTo(1, 6);
    // 가득 모아 뗌 (차징 중 쿨타임이 돌고 있음)
    const charged = (ratio: number) => {
      c.resetCooldowns();
      run(world, 1);
      hitsOf(world, 'skill_iaido');
      c.chargeHeld = true;
      c.tryCast(world, 'skill_iaido', 0, { held: true });
      const ch = c.charge!;
      run(world, ch.minCharge + m.chargeTime * ratio);
      c.chargeHeld = false;
      run(world, s.stats.castTime + 3);
      return sum(hitsOf(world, 'skill_iaido')) / base;
    };
    expect(charged(1.05)).toBeCloseTo(m.fullMultiplier, 2);
    expect(charged(0.5)).toBeCloseTo(1 + (m.fullMultiplier - 1) * 0.25, 1);
    // 너무 오래 쥐고 있으면 maxHold 뒤에 저절로 (가득 찬 배율)
    c.resetCooldowns();
    run(world, 1);
    hitsOf(world, 'skill_iaido');
    c.chargeHeld = true;
    c.tryCast(world, 'skill_iaido', 0, { held: true });
    run(world, c.charge!.minCharge + m.chargeTime + m.maxHold + s.stats.castTime + 2);
    expect(sum(hitsOf(world, 'skill_iaido')) / base).toBeCloseTo(m.fullMultiplier, 2);
  });

  it('차징 게이지가 가득 찬 뒤에도 시전이 끝나지 않음 (캐릭터 동작·시전 연출이 이어짐)', () => {
    const { world, c } = setup('build_iaido_final_aa');
    c.chargeHeld = true;
    c.tryCast(world, 'skill_iaido', 0, { held: true });
    run(world, 2);
    const last = c.lastCast!;
    expect(c.mechanicGauge()?.full).toBe(true);
    expect(world.time).toBeLessThan(last.at + last.castTime);
  });

  /** 대상과의 거리(몸 가장자리)를 want로 맞추는 이동 입력 */
  function keepGap(world: World, boss: SimEnemy, want: number) {
    const dx = world.player.x - boss.x;
    const dy = world.player.y - boss.y;
    const d = Math.hypot(dx, dy) || 1;
    const err = d - (boss.radius + want);
    return Math.abs(err) > 4 ? { moveX: (-dx / d) * Math.sign(err), moveY: (-dy / d) * Math.sign(err) } : { moveX: 0, moveY: 0 };
  }

  /**
   * 잘하는 플레이어 흉내: 차징은 가득 찬 순간 떼기, 거리 집중·날끝은 범위 한가운데 거리 유지, 결정타는 마지막 타격 순간 누르기,
   * 반전 베기는 돌진이 대상을 지나면 반대 방향키, 연계는 강화가 떨어지면 다른 스킬 한 번
   */
  function measure(buildId: string, skilled: boolean, seconds = 300): number {
    const { world, c } = setup(buildId);
    const boss = world.enemies[0]!;
    // 측정 끝에 걸친 한 방이 한쪽에만 들어가지 않게, 첫 타격이 seconds 전인 시전의 피해만 셈 (끝난 뒤 시전이 마저 들어가도록 더 돌림)
    let total = 0;
    const firstHit = new Map<number, number>();
    const m = Object.values(MAIN).map((id) => c.mechanicFor(id)).find((x) => x);
    for (let t = 0; t < seconds + 4; t += DT) {
      c.chargeHeld = skilled && !!c.charge && !c.charge.full;
      let input = { moveX: 0, moveY: 0 };
      if (skilled && m?.type === 'finisher' && c.finisherDue(world)) c.tryCast(world, 'skill_barrage', 0, { fresh: true });
      c.autoCast(world, skilled ? { held: true } : {});
      // 반전 베기: 대상을 지나면 바로 반대 방향키
      const back = skilled && m?.type === 'reversal' ? c.reversalDue(world) : null;
      if (back) c.pressDirection(world, back.moveX, back.moveY);
      if (skilled && m?.type === 'distance') input = keepGap(world, boss, (m.minDistance + m.maxDistance) / 2);
      // 공전: 대상 둘레를 한 방향으로 돎 (거리는 조금씩 당겨 유지)
      if (skilled && m?.type === 'revolve') {
        const g = keepGap(world, boss, 60);
        const dx = world.player.x - boss.x;
        const dy = world.player.y - boss.y;
        const d = Math.hypot(dx, dy) || 1;
        input = { moveX: -dy / d + g.moveX * 0.3, moveY: dx / d + g.moveY * 0.3 };
      }
      // 날끝은 대상 중심 거리 기준
      if (skilled && m?.type === 'tip') input = keepGap(world, boss, (m.minDistance + m.maxDistance) / 2 - boss.radius);
      c.tick(world, DT);
      world.update(DT, input);
      for (const d of world.drainDamageEvents()) {
        const id = d.meta?.castId ?? -1;
        if (!firstHit.has(id)) firstHit.set(id, d.time);
        if (firstHit.get(id)! < seconds) total += d.amount;
      }
    }
    return total / seconds;
  }

  it('잘 다루면 이론 DPS보다 약 10% 더 나오고(5~15%), 아무 조작 없이도 이론 DPS 그대로 (자동 로테이션, v2 주력 스킬)', () => {
    for (const k of KEYS.filter((x) => TUNED_KEYS.includes(x))) {
      const build = `build_${k}_final_aa`;
      const base = measure(build, false);
      const good = measure(build, true);
      const ratio = good / base;
      expect(ratio, `${k} ${ratio.toFixed(3)}`).toBeGreaterThan(1.05);
      expect(ratio, `${k} ${ratio.toFixed(3)}`).toBeLessThan(1.15);
    }
  }, 60000);

  it('스킬마다 손 조작 방식이 모두 다르다', () => {
    const types = KEYS.map((k) => setup(`build_${k}_final_aa`).c.mechanicFor(MAIN[k]!)!.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it('거리 집중 띠: 화면이 그리는 범위(대상 몸 가장자리에서 min~max인 원)와 실제로 집중이 차는 범위가 모든 방향에서 같다', () => {
    const { world, c } = setup('build_wave_final_aa');
    const m = c.mechanicFor('skill_sword_wave')!;
    if (m.type !== 'distance') throw new Error('distance가 아님');
    const boss = world.enemies[0]!;
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4]) {
      for (const [gap, inside] of [[m.minDistance - 5, false], [m.minDistance + 5, true], [m.maxDistance - 5, true], [m.maxDistance + 5, false]] as const) {
        const r = boss.radius + gap;
        world.player.x = boss.x + Math.cos(a) * r;
        world.player.y = boss.y + Math.sin(a) * r;
        const focus = c.focus;
        c.tick(world, DT);
        const cue = c.cue!;
        if (cue.type !== 'band' || cue.center === 'player') throw new Error('대상 둘레 띠가 아님');
        expect(cue.center).toBe(boss.id);
        // 화면은 대상 중심에서 반지름 boss.radius + min ~ boss.radius + max인 원으로 그림
        const d = Math.hypot(world.player.x - boss.x, world.player.y - boss.y);
        expect(cue.active, `각도 ${a.toFixed(2)} 거리 ${gap}`).toBe(inside);
        expect(d >= boss.radius + cue.min && d <= boss.radius + cue.max).toBe(inside);
        // 실제로 집중이 차는지
        if (inside) expect(c.focus).toBeGreaterThanOrEqual(Math.min(1, focus));
      }
    }
  });

  it('날끝(회오리): 대상(발밑 중심)이 캐릭터 둘레 날끝 띠 위에 있을 때의 타격만 피해가 늘고 보너스 타격으로 표시', () => {
    const at = (dist: number) => {
      const { world, c } = setup('build_whirl_final_aa');
      const boss = world.enemies[0]!;
      world.player.x = boss.x - dist;
      world.player.y = boss.y;
      c.tryCast(world, 'skill_whirlwind', 0);
      // 손을 떼면 대상에게 붙으므로, 붙지 않게 반대로 밀며 첫 타격 한 번만 봄
      let first = 0;
      for (let i = 0; i < 120 && !first; i++) {
        world.update(DT, { moveX: 0, moveY: 0.0001 });
        world.player.x = boss.x - dist;
        first = hitsOf(world, 'skill_whirlwind').filter((d) => d.source === 'hit')[0]?.amount ?? 0;
      }
      return first;
    };
    const m = setup('build_whirl_final_aa').c.mechanicFor('skill_whirlwind')!;
    if (m.type !== 'tip') throw new Error('tip이 아님');
    expect(at((m.minDistance + m.maxDistance) / 2) / at(m.minDistance - 20)).toBeCloseTo(1 + m.bonus, 3);
    expect(at(m.maxDistance + 20) / at(m.minDistance - 20)).toBeCloseTo(1, 3);
    // 화면 신호(캐릭터 둘레 띠)와 같은 기준
    const { world, c } = setup('build_whirl_final_aa');
    const boss = world.enemies[0]!;
    world.player.x = boss.x - (m.minDistance + m.maxDistance) / 2;
    c.tick(world, DT);
    const cue = c.cue!;
    expect(cue.type === 'band' && cue.center === 'player' && cue.active).toBe(true);
  });

  it('회오리 a(윤무): 시전 중에 대상에게 끌려가지 않아 날끝 거리를 직접 맞출 수 있음', () => {
    const { world, c } = setup('build_whirl_final_aa');
    const boss = world.enemies[0]!;
    world.player.x = boss.x - boss.radius - 90;
    const x0 = world.player.x;
    c.tryCast(world, 'skill_whirlwind', 0);
    run(world, 1);
    expect(world.player.x).toBeCloseTo(x0, 6);
    expect(hitsOf(world, 'skill_whirlwind').length).toBeGreaterThan(0);
  });

  it('결정타(천공): 마지막 타격 순간에 누르면 맞은 적마다 추가 피해, 일찍 누르면 그 시전은 실패, 누르지 않으면 아무 일 없음', () => {
    const extra = (press: 'none' | 'early' | 'onTime') => {
      const { world, c } = setup('build_barrage_final_aa');
      c.tryCast(world, 'skill_barrage', 0);
      let pressed = false;
      for (let i = 0; i < 180; i++) {
        c.tick(world, DT);
        if (press === 'early' && i === 3 && !pressed) {
          c.tryCast(world, 'skill_barrage', 0, { fresh: true });
          pressed = true;
        }
        if (c.finisherDue(world) && !pressed && press !== 'none') {
          c.tryCast(world, 'skill_barrage', 0, { fresh: true });
          pressed = true;
        }
        world.update(DT, { moveX: 0, moveY: 0 });
      }
      return sum(world.drainDamageEvents().filter((d) => d.source === 'finisher' && d.meta?.skillId === 'skill_barrage'));
    };
    // 4피스 피니시 폭쇄도 출처가 finisher라 기준과 비교
    const none = extra('none');
    expect(extra('early')).toBeCloseTo(none, 3);
    expect(extra('onTime')).toBeGreaterThan(none * 1.2);
  });

  it('날끝 띠는 범위 배율만큼 바깥 끝이 밀려나고 폭은 그대로 (사거리 이하)', () => {
    const { c } = setup('build_whirl_final_aa');
    const m = c.mechanicFor('skill_whirlwind')!;
    if (m.type !== 'tip') throw new Error('tip이 아님');
    const base = c.tipBand('skill_whirlwind')!;
    expect(base).toEqual({ min: m.minDistance, max: m.maxDistance });
    const stats = (c as unknown as { skills: Map<string, { result: { stats: { areaScale: number } } }> }).skills.get('skill_whirlwind')!.result.stats;
    stats.areaScale = 1.2;
    const wide = c.tipBand('skill_whirlwind')!;
    expect(wide.max).toBeCloseTo(m.maxDistance * 1.2, 6);
    expect(wide.max - wide.min).toBeCloseTo(m.maxDistance - m.minDistance, 6);
    stats.areaScale = 1;
  });

  it('반전 베기(섬광 돌진): 충전된 동안 돌진 중 반대 방향키면 순식간에 되관통하며 추가 피해 (일찍 눌러도 예약), 다른 방향·안 누름은 그대로', () => {
    const m = setup('build_dash_final_aa').c.mechanicFor('skill_flash_dash')!;
    if (m.type !== 'reversal') throw new Error('reversal이 아님');
    const dash = (press: 'none' | 'early' | 'late' | 'side') => {
      const { world, c } = setup('build_dash_final_aa');
      run(world, 0.5);
      const boss = world.enemies[0]!;
      const aim = Math.atan2(boss.y - world.player.y, boss.x - world.player.x);
      c.tryCast(world, 'skill_flash_dash', aim);
      const start = { x: world.player.x, y: world.player.y };
      let done = false;
      for (let t = 0; t < 2; t += DT) {
        c.tick(world, DT);
        const due = c.reversalDue(world);
        // early: 돌진 시작 직후(대상을 지나기 전), late: 시전 끝 무렵
        const at = press === 'late' ? world.time > c.lastCast!.at + c.lastCast!.castTime * 0.9 : true;
        if (!done && due && at && press !== 'none') {
          if (press === 'side') c.pressDirection(world, -due.moveY, due.moveX);
          else c.pressDirection(world, due.moveX, due.moveY);
          done = true;
        }
        world.update(DT, { moveX: 0, moveY: 0 });
      }
      const evs = hitsOf(world, 'skill_flash_dash');
      const extra = evs.filter((d) => d.source === 'reversal');
      // 추가 피해 기준은 이번 시전이 대상에게 준 피해 (검흔 표식 피해는 시전 피해로 세지 않음)
      const cast = sum(evs.filter((d) => d.source !== 'reversal' && d.source !== 'mark'));
      // 시전 1회 피해 = 돌진 본 타격(타격 × 타수)의 합
      const castDamage = sum(evs.filter((d) => d.source === 'hit'));
      return { total: sum(evs), cast, castDamage, strikes: extra.length, extra: sum(extra), bonus: extra.some((d) => d.bonus), end: { x: world.player.x, y: world.player.y }, start, boss, c, world };
    };
    const sideOf = (q: { x: number; y: number }, b: SimEnemy, s0: { x: number; y: number }) => Math.sign((q.x - b.x) * (s0.x - b.x) + (q.y - b.y) * (s0.y - b.y));
    const none = dash('none');
    const early = dash('early');
    const late = dash('late');
    const side = dash('side');
    for (const r of [early, late]) {
      expect(r.bonus).toBe(true);
      // 본체·분신 궤적 3개가 터진 피해를 합쳐 한 번, = 시전 1회 피해 × bonusRatio
      expect(r.strikes).toBe(1);
      expect(r.extra / r.castDamage).toBeCloseTo(m.bonusRatio, 3);
      expect(r.total - r.extra).toBeCloseTo(none.total, 3);
      // 캐릭터가 대상을 되관통해 처음 쪽으로 (안 누르면 대상 반대편에 남음)
      expect(sideOf(r.end, r.boss, r.start)).toBe(1);
    }
    expect(sideOf(none.end, none.boss, none.start)).toBe(-1);
    expect(side.total).toBeCloseTo(none.total, 3);
    // 쓰면 recharge초 동안 다시 못 씀 (게이지가 비었다가 참)
    expect(early.c.reversalDue(early.world)).toBeNull();
    expect(early.c.mechanicGauge()!.full).toBe(false);
  });

  it('공전(부유검): 대상 둘레를 돌며 움직이면 집중이 차올라 시전 피해가 커지고, 멈추거나 다가가기만 하면 빠짐', () => {
    const { world, c } = setup('build_orbit_final_aa');
    const m = c.mechanicFor('skill_orbit_blades')!;
    if (m.type !== 'revolve') throw new Error('revolve가 아님');
    world.enemyMovement = false;
    const boss = world.enemies[0]!;
    const step = (seconds: number, input: () => { moveX: number; moveY: number }) => {
      for (let t = 0; t < seconds; t += DT) {
        c.tick(world, DT);
        world.update(DT, input());
      }
    };
    const around = () => {
      const dx = world.player.x - boss.x;
      const dy = world.player.y - boss.y;
      const d = Math.hypot(dx, dy) || 1;
      return { moveX: -dy / d, moveY: dx / d };
    };
    // 가만히 서 있으면 차지 않음
    step(1, () => ({ moveX: 0, moveY: 0 }));
    expect(c.focus).toBe(0);
    // 둘레를 돌면 rampTime 뒤 가득
    step(m.rampTime + 0.2, around);
    expect(c.focus).toBe(1);
    expect(c.mechanicGauge()?.full).toBe(true);
    expect(c.tryCast(world, 'skill_orbit_blades', 0)).toBe(true);
    run(world, 0.3);
    expect(world.drainDamageEvents().filter((d) => d.meta?.skillId === 'skill_orbit_blades').every((d) => d.bonus)).toBe(true);
    // 멈추면 decayTime 뒤 빠짐
    step(m.decayTime + 0.2, () => ({ moveX: 0, moveY: 0 }));
    expect(c.focus).toBe(0);
  });
});

describe('궁극기 (R)', () => {
  const file = data.raw.ultimates;

  it('극의(방향 궁극기)는 주력 스킬·방향의 궁극기, 기본 궁극기와 궁극기 없음도 고를 수 있음 (a/b가 기본보다 1.5배 이상)', () => {
    const ev = buildEval('build_wave_final_aa');
    expect(ev.ultimate!.def.id).toBe('ult_wave_a');
    expect(ev.ultimate!.damage).toBeCloseTo(ev.combatPower * file.burstSeconds);
    expect(buildEval('build_orbit_final_bb').ultimate!.def.type).toBe('multi');
    const base = evaluate(data, [], { ultimate: 'base' });
    expect(base.ultimate!.isBase).toBe(true);
    expect(base.ultimate!.damage).toBeCloseTo(base.combatPower * file.base.burstSeconds);
    expect(evaluate(data, []).ultimate).toBeNull();
    expect(file.burstSeconds / file.base.burstSeconds).toBeGreaterThanOrEqual(1.5);
    // 궁극기 14종: 스킬 7개 × 방향 2개
    expect(file.ultimates).toHaveLength(14);
  });

  it('단일 궁극기는 조준한 적 하나에게, 다수 궁극기는 사거리 안 적마다 같은 피해를 순간적으로 넣는다', () => {
    // 서서 연타하는 기본 동작(burst)은 기본 궁극기만 씀 (기본 궁극기는 다수). 단일 동작은 같은 정의를 단일로 바꿔 확인
    expect(file.base.type).toBe('multi');
    const multi = file.base;
    const single = { ...file.base, id: 'ult_test_single', type: 'single' as const };
    for (const [ult, expected] of [[single, 1], [multi, 5]] as const) {
      const world = crowdAt([60, 90, 120, 150, 180]);
      executeUltimate(world, file, ult, 10000, 0, { skill: () => undefined });
      run(world, file.windup + ult.duration! + 0.5);
      const events = world.drainDamageEvents().filter((d) => d.source === 'ultimate');
      const byEnemy = new Map<number, number>();
      for (const d of events) byEnemy.set(d.enemyId, (byEnemy.get(d.enemyId) ?? 0) + d.amount);
      expect(byEnemy.size).toBe(expected);
      for (const v of byEnemy.values()) expect(v).toBeCloseTo(10000);
    }
  });

  /** 완성 세팅을 낀 컨트롤러와 적이 죽지 않는 세계 */
  function ultSetup(buildId: string, world: World) {
    for (const e of world.enemies) e.hp = e.maxHp = 1e12;
    const c = new SkillController(data);
    const ev = buildEval(buildId);
    c.setEvaluation(ev);
    return { c, ev };
  }
  const ultDamageByEnemy = (world: World) => {
    const m = new Map<number, number>();
    for (const d of world.drainDamageEvents()) if (d.source === 'ultimate') m.set(d.enemyId, (m.get(d.enemyId) ?? 0) + d.amount);
    return m;
  };
  const byId = (id: string) => file.ultimates.find((u) => u.id === id)!;

  it('궁극기 무적: 시전 중(lock·화면 어둡게 중 긴 쪽)과 그 뒤 invulnAfter초 동안 맞지 않음, 쿨타임은 형태 전환 때 초기화할 수 있음', () => {
    const world = makeWorld('single', 80);
    const { c } = ultSetup('build_basic_final_aa', world);
    expect(c.tryUltimate(world, 0)).toBe(true);
    const timing = c.lastUltimate!.timing;
    const until = world.time + Math.max(timing.lock, timing.dimUntil) + file.invulnAfter;
    expect(world.player.invulnUntil).toBeCloseTo(until);
    const hp = world.player.hp;
    expect(world.damagePlayer(30, 'test')).toBe(false);
    expect(world.player.hp).toBe(hp);
    world.time = until + 0.01;
    expect(world.damagePlayer(30, 'test')).toBe(true);
    expect(c.ultimateCooldownLeft(world)).toBeGreaterThan(0);
    c.resetUltimateCooldown();
    expect(c.ultimateCooldownLeft(world)).toBe(0);
  });

  it.each(['build_barrage_final_aa', 'build_basic_final_aa', 'build_basic_final_bb', 'build_dash_final_aa', 'build_dash_final_bb', 'build_iaido_final_aa', 'build_orbit_final_bb', 'build_whirl_final_aa'])(
    '궁극기 도중 형태가 바뀌면 즉시 끊김 (%s): 남은 피해·시간 정지·이동 잠금·버프가 사라지고 쿨타임이 돌아와 바로 다시 쓸 수 있음',
    (build) => {
      const world = makeWorld('single', 80);
      const { c } = ultSetup(build, world);
      expect(c.tryUltimate(world, 0)).toBe(true);
      run(world, file.windup + 0.3, () => c.tick(world, 1 / 60));
      expect(c.ultimateActive(world)).toBe(true);
      expect(c.cancelUltimate(world)).toBe(true);
      world.drainDamageEvents();
      expect(c.ultimateActive(world)).toBe(false);
      expect(world.ultimateRunning()).toBe(false);
      expect(world.ultimateBuff).toBeNull();
      expect(world.time).toBeGreaterThanOrEqual(world.freezeUntil);
      expect(world.isDashing()).toBe(false);
      expect(c.isCasting(world)).toBe(false);
      expect(c.ultimateCooldownLeft(world)).toBe(0);
      // 끊긴 뒤에는 궁극기 피해가 더 들어가지 않고, 플레이어는 바로 움직임
      const x0 = world.player.x;
      run(world, 3, () => c.tick(world, 1 / 60), { moveX: 1, moveY: 0 });
      expect([...ultDamageByEnemy(world).values()]).toHaveLength(0);
      expect(world.player.x).not.toBe(x0);
      // 끝난 궁극기는 끊을 것이 없음
      expect(c.cancelUltimate(world)).toBe(false);
      expect(c.tryUltimate(world, 0)).toBe(true);
    },
  );

  it('버프(무한 일섬): 지속 시간 동안 기본 베기를 쉬지 않고 쓰면 대상 하나당 총 피해 = 궁극기 피해, 안 쓰면 거의 0', () => {
    const p = byId('ult_basic_a').pattern!;
    expect(p.type).toBe('buff');
    if (p.type !== 'buff') return;
    const world = makeWorld('single', 80);
    const { c, ev } = ultSetup('build_basic_final_aa', world);
    expect(ev.ultimate!.def.id).toBe('ult_basic_a');
    expect(c.tryUltimate(world, 0)).toBe(true);
    // 버프는 차징(windup) 동안만 다른 스킬을 막음
    run(world, file.windup + 0.02);
    expect(c.isCasting(world)).toBe(false);
    run(world, p.duration + 0.5, () => c.autoCast(world));
    const got = [...ultDamageByEnemy(world).values()];
    expect(got).toHaveLength(1);
    expect(got[0]! / ev.ultimate!.damage).toBeGreaterThan(0.9);
    expect(got[0]! / ev.ultimate!.damage).toBeLessThan(1.0001);

    // 버프 동안 기본 베기를 안 쓰면 추가 타격도, 마무리도 없음
    const idle = makeWorld('single', 80);
    const s2 = ultSetup('build_basic_final_aa', idle);
    s2.c.tryUltimate(idle, 0);
    run(idle, file.windup + p.duration + 0.5);
    expect([...ultDamageByEnemy(idle).values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('버프(검풍 대난무): 기본 베기마다 사거리 안 여러 적에게 추가 타격, 적마다 총 피해 = 궁극기 피해', () => {
    const p = byId('ult_basic_b').pattern!;
    if (p.type !== 'buff') throw new Error('buff가 아님');
    const world = crowdAt([60, 80, 100, 120, 140]);
    const { c, ev } = ultSetup('build_basic_final_bb', world);
    expect(ev.ultimate!.def.id).toBe('ult_basic_b');
    c.tryUltimate(world, 0);
    run(world, file.windup + p.duration + 0.5, () => c.autoCast(world));
    const got = ultDamageByEnemy(world);
    expect(got.size).toBe(5);
    for (const v of got.values()) {
      expect(v / ev.ultimate!.damage).toBeGreaterThan(0.9);
      expect(v / ev.ultimate!.damage).toBeLessThan(1.0001);
    }
  });

  it('질주(섬광 무한도): 기본 돌진의 10배 넘는 속도로 대상을 실제로 관통 왕복하고, 그동안 이동 입력을 무시, 총 피해 = 궁극기 피해', () => {
    const ult = byId('ult_dash_a');
    const p = ult.pattern!;
    if (p.type !== 'rush') throw new Error('rush가 아님');
    expect(p.speedScale).toBeGreaterThanOrEqual(10);
    const world = makeWorld('single', 80);
    const { c, ev } = ultSetup('build_dash_final_aa', world);
    const boss = world.enemies[0]!;
    expect(c.tryUltimate(world, 0)).toBe(true);
    const sides = new Set<number>();
    const startX = world.player.x;
    let steps = 0;
    // 오른쪽으로 계속 이동 입력을 넣어도 질주가 캐릭터를 움직임
    for (let t = 0; c.isCasting(world); t += DT) {
      world.update(DT, { moveX: 1, moveY: 0 });
      sides.add(Math.sign(world.player.x - boss.x));
      if (++steps > 600) break;
    }
    // 대상 양쪽을 오감 (관통)
    expect(sides.has(1) && sides.has(-1)).toBe(true);
    expect(world.player.x).not.toBeCloseTo(startX + sandboxConfig.player.speed * steps * DT, 0);
    run(world, 0.5);
    const got = [...ultDamageByEnemy(world).values()];
    expect(got).toHaveLength(1);
    expect(got[0]! / ev.ultimate!.damage).toBeCloseTo(1, 6);
    expect(baseDashSpeed(data.skills.get(ult.skillId)!) * p.speedScale).toBeGreaterThan(5000);
  });

  it('분신 질주(연쇄 섬광진): 캐릭터는 자유롭고, 분신이 적들을 꿰뚫고 지나가며 적마다 총 피해 = 궁극기 피해', () => {
    const world = crowdAt([60, 90, 120, 150, 180]);
    const { c, ev } = ultSetup('build_dash_final_bb', world);
    expect(ev.ultimate!.def.id).toBe('ult_dash_b');
    c.tryUltimate(world, 0);
    run(world, file.windup + 0.05);
    // 차징만 끝나면 다른 스킬을 쓸 수 있고, 분신(캐릭터 그림)이 보임
    expect(c.isCasting(world)).toBe(false);
    // 두 번째 주기(interval 뒤)의 분신이 달리는 중
    run(world, 0.4);
    expect(world.effects.some((e) => e.visuals(world).some((v) => v.ghost))).toBe(true);
    run(world, 8);
    const got = ultDamageByEnemy(world);
    expect(got.size).toBe(5);
    for (const v of got.values()) expect(v / ev.ultimate!.damage).toBeCloseTo(1, 6);
  });

  it('궁극기 14종 모두 동작이 다르고, 쉬지 않고 싸우면 대상 하나당 총 피해 = 궁극기 피해 (덜 맞히는 패턴은 그만큼 덜)', () => {
    expect(new Set(file.ultimates.map((u) => u.pattern?.type ?? 'burst')).has('burst')).toBe(false);
    for (const ult of file.ultimates) {
      const build = `build_${ult.skillId.replace('skill_', '').replace('sword_', '').replace('whirlwind', 'whirl').replace('flash_', '').replace('orbit_blades', 'orbit').replace('basic_attack', 'basic')}_final_${ult.dir}${ult.dir}`;
      const world = ult.type === 'single' ? makeWorld('single', 80) : crowdAt([60, 80, 100, 120, 140]);
      const { c, ev } = ultSetup(build, world);
      expect(ev.ultimate!.def.id, build).toBe(ult.id);
      expect(c.tryUltimate(world, 0), ult.id).toBe(true);
      // 버프는 그 스킬을 계속 써야 쌓이므로 자동 로테이션, 나머지는 서서 기다림
      run(world, 12, () => (ult.pattern?.type === 'buff' ? c.autoCast(world) : undefined));
      const got = ultDamageByEnemy(world);
      expect(got.size, ult.id).toBe(ult.type === 'single' ? 1 : 5);
      for (const v of got.values()) {
        const ratio = v / ev.ultimate!.damage;
        expect(ratio, ult.id).toBeLessThan(1.0001);
        expect(ratio, ult.id).toBeGreaterThan(ult.pattern?.type === 'buff' ? 0.9 : 0.97);
      }
    }
  });

  it('시간 정지: 멈춘 동안 적이 움직이지 않고 피해도 없다가, 풀리는 순간 한꺼번에 들어간다', () => {
    const ult = byId('ult_iaido_a');
    const p = ult.pattern!;
    if (p.type !== 'timestop') throw new Error('timestop이 아님');
    const world = makeWorld('single', 80);
    world.enemyMovement = true;
    const { c, ev } = ultSetup('build_iaido_final_aa', world);
    const boss = world.enemies[0]!;
    c.tryUltimate(world, 0);
    const at = { x: boss.x, y: boss.y };
    run(world, file.windup + p.freeze - 0.05);
    expect(boss.x).toBeCloseTo(at.x, 6);
    expect(boss.y).toBeCloseTo(at.y, 6);
    expect(ultDamageByEnemy(world).size).toBe(0);
    run(world, 0.2);
    expect([...ultDamageByEnemy(world).values()][0]! / ev.ultimate!.damage).toBeCloseTo(1, 6);
  });

  it('질주는 벨 때마다 빨라진다 (구간 간격이 줄고 속도가 오름)', () => {
    const p = byId('ult_dash_a').pattern!;
    if (p.type !== 'rush') throw new Error('rush가 아님');
    expect(p.intervalEnd).toBeLessThan(p.intervalStart);
    expect(p.speedScale).toBeGreaterThan(p.speedScaleStart);
    const world = makeWorld('single', 80);
    const { c } = ultSetup('build_dash_final_aa', world);
    c.tryUltimate(world, 0);
    const hitTimes: number[] = [];
    run(world, 4, () => {
      for (const d of world.drainDamageEvents()) if (d.source === 'ultimate') hitTimes.push(d.time);
    });
    const gaps = hitTimes.slice(1, -1).map((t, i) => t - hitTimes[i]!);
    expect(gaps[0]!).toBeGreaterThan(gaps[gaps.length - 1]! * 2);
  });

  it('변신·소환은 사거리 밖에서는 덜 들어간다 (대상이 사거리 밖으로 계속 도망치면 피해가 줄어듦)', () => {
    const world = crowdAt([400, 420, 440, 460, 470]);
    const { c, ev } = ultSetup('build_orbit_final_bb', world);
    c.tryUltimate(world, 0);
    run(world, 10);
    const got = [...ultDamageByEnemy(world).values()];
    expect(got.every((v) => v < ev.ultimate!.damage * 0.5)).toBe(true);
  });

  it('다수(b) 궁극기는 지속형: 피해가 5초 넘게 이어지고, 한 번에 들어가는 피해는 궁극기 피해의 20% 이하', () => {
    for (const ult of file.ultimates.filter((u) => u.type === 'multi')) {
      const build = `build_${ult.skillId.replace('skill_', '').replace('sword_', '').replace('whirlwind', 'whirl').replace('flash_', '').replace('orbit_blades', 'orbit').replace('basic_attack', 'basic')}_final_bb`;
      const world = crowdAt([60, 80, 100, 120, 140]);
      const { c, ev } = ultSetup(build, world);
      c.tryUltimate(world, 0);
      const events: { time: number; amount: number }[] = [];
      run(world, 12, () => {
        if (ult.pattern?.type === 'buff') c.autoCast(world);
        for (const d of world.drainDamageEvents()) if (d.source === 'ultimate') events.push(d);
      });
      const span = Math.max(...events.map((e) => e.time)) - Math.min(...events.map((e) => e.time));
      expect(span, ult.id).toBeGreaterThan(5);
      expect(Math.max(...events.map((e) => e.amount)) / ev.ultimate!.damage, ult.id).toBeLessThanOrEqual(0.2 + 1e-9);
    }
  });

  it('윤무 극점: 캐릭터가 대상 둘레를 실제로 돌며 좁혀 들어간다 (이동 입력 무시)', () => {
    const p = byId('ult_whirl_a').pattern!;
    if (p.type !== 'dance') throw new Error('dance가 아님');
    const world = makeWorld('single', 80);
    const { c } = ultSetup('build_whirl_final_aa', world);
    const boss = world.enemies[0]!;
    c.tryUltimate(world, 0);
    let turned = 0;
    let prev: number | undefined;
    const dists: number[] = [];
    for (let i = 0; c.isCasting(world) && i < 600; i++) {
      world.update(DT, { moveX: 1, moveY: 0 });
      const a = Math.atan2(world.player.y - boss.y, world.player.x - boss.x);
      if (prev !== undefined) turned += Math.abs(Math.atan2(Math.sin(a - prev), Math.cos(a - prev)));
      prev = a;
      dists.push(Math.hypot(world.player.x - boss.x, world.player.y - boss.y));
    }
    expect(turned / (Math.PI * 2)).toBeGreaterThan(p.revolutions * 0.9);
    expect(Math.min(...dists.slice(-10))).toBeLessThan(dists[Math.floor(dists.length / 3)]!);
  });

  it('궁극기를 쓰는 동안 캐릭터가 바라볼 주 대상(focusId)이 정해진다', () => {
    const world = makeWorld('single', 80);
    const { c } = ultSetup('build_barrage_final_aa', world);
    c.tryUltimate(world, 0);
    expect(c.lastCast?.focusId).toBe(world.enemies[0]!.id);
  });

  it('쿨타임 동안 다시 쓸 수 없고, 자동 로테이션은 궁극기를 쓰지 않는다', () => {
    const world = makeWorld('single', 80);
    const c = new SkillController(data);
    c.setEvaluation(buildEval('build_iaido_final_aa'));
    expect(c.tryUltimate(world, 0)).toBe(true);
    run(world, file.castTime + 0.1);
    expect(c.tryUltimate(world, 0)).toBe(false);
    expect(c.ultimateCooldownLeft(world)).toBeGreaterThan(file.cooldown - file.castTime - 0.2);
    // 디버그 쿨타임 초기화: 궁극기와 스킬 쿨타임이 바로 끝남
    c.resetCooldowns();
    expect(c.ultimateCooldownLeft(world)).toBe(0);
    expect(c.cooldownLeft(world, 'skill_iaido')).toBe(0);
    const auto = makeWorld('single', 80);
    const a = new SkillController(data);
    a.setEvaluation(buildEval('build_iaido_final_aa'));
    run(auto, 5, () => a.autoCast(auto));
    expect(auto.drainDamageEvents().some((d) => d.source === 'ultimate')).toBe(false);
  });

  it('사거리 안에 적이 없으면 공격 스킬을 쓰지 않는다 (돌진은 예외, 투사체는 날아가는 거리 기준)', () => {
    const c = new SkillController(data);
    c.setEvaluation(buildEval(null));
    const range = data.skills.get('skill_iaido')!.range;
    const wave = data.skills.get('skill_sword_wave')!.runtime;
    const reach = wave.kind === 'projectile' ? wave.range : 0;
    // 사거리 바로 밖: 발도는 못 쓰고 쿨타임도 그대로, 투사체(검기)와 돌진은 씀
    const far = makeWorld('single', range + 40);
    expect(range + 40).toBeLessThan(reach);
    expect(c.tryCast(far, 'skill_iaido', 0)).toBe(false);
    expect(c.cooldownLeft(far, 'skill_iaido')).toBe(0);
    expect(c.tryCast(far, 'skill_sword_wave', 0)).toBe(true);
    run(far, 2);
    expect(c.tryCast(far, 'skill_flash_dash', 0)).toBe(true);
    // 투사체 거리 밖이면 검기도 못 씀
    const veryFar = makeWorld('single', reach + 60);
    const c2 = new SkillController(data);
    c2.setEvaluation(buildEval(null));
    expect(c2.tryCast(veryFar, 'skill_sword_wave', 0)).toBe(false);
    // 사거리 안이면 씀
    expect(c2.tryCast(makeWorld('single', range - 20), 'skill_iaido', 0)).toBe(true);
  });
});

describe('평타 세트 실제 동작', () => {
  const ATTACK = 1000;
  const castOf = () => {
    const b = data.skills.get('skill_basic_attack')!.base;
    return ATTACK * b.damage * b.hitCount;
  };

  it('연격: 기본 베기가 적 하나만 베고 같은 적을 이어 벤다', () => {
    const world = crowdAt([40, 60, 80, 100, 120]);
    const s = skillWith('skill_basic_attack', [{ type: 'combo', params: { extraHits: 3, damageRatio: 0.4 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    const events = world.drainDamageEvents();
    expect(new Set(events.map((d) => d.enemyId)).size).toBe(1);
    expect(events.reduce((sum, d) => sum + d.amount, 0)).toBeCloseTo(castOf() * (1 + 1.2));
  });

  it('검풍: 기본 베기가 사거리 안 여러 적에게 꽂힌다', () => {
    const world = crowdAt([40, 60, 80, 100, 115]);
    const s = skillWith('skill_basic_attack', [{ type: 'sweep', params: { targets: 5, damageRatio: 0.8, overflow: 0.25 } }]);
    executeCast(world, s.def, s.result, ATTACK, world.player, 0);
    run(world, 2);
    expect(new Set(world.drainDamageEvents().map((d) => d.enemyId)).size).toBe(5);
  });
});

describe('주력 스킬 딜 비중', () => {
  it('v2 주력 스킬의 완성 세팅은 보스전과 군집 어느 쪽에서도 주력 스킬이 피해의 98% 이상 (이론 로테이션, 모든 스킬을 함께 쓸 때)', () => {
    // 한 방형(발도·천공)은 v2에서 두 형태 모두 쿨타임이 긴 한 방 (2026-12-08: 쿨타임 단축 대신 일격 강화, 차징·결정타가 맞게), 비중은 따로 검사.
    // v1은 99%였으나 v2 섬광 돌진은 돌진 쿨타임이 3초 스킬보다 길어 쿨타임 동안 다른 스킬이 98.8%만큼 채움 (v2 출정은 주력 + 기본 베기만 씀)
    const burstSkills = ['skill_iaido', 'skill_barrage'];
    for (const k of TUNED_KEYS.filter((x) => !burstSkills.includes(SETUP_SKILLS[x]!))) {
      for (const build of [`build_${k}_final_aa`, `build_${k}_final_bb`]) {
        for (const sc of buildEval(build).scenarios) {
          const share = sc.rotation.usage.find((u) => u.skillId === SETUP_SKILLS[k])!.dps / sc.rotation.dps;
          expect(share, `${build} ${sc.scenario.id}`).toBeGreaterThanOrEqual(0.98);
        }
      }
    }
  });

  it('한 방형(발도·천공)은 쿨타임이 긴 한 방이 피해의 50% 이상 (두 형태, v1 한 방형 규칙)', () => {
    for (const k of TUNED_KEYS.filter((x) => ['skill_iaido', 'skill_barrage'].includes(SETUP_SKILLS[x]!))) {
      for (const build of [`build_${k}_final_aa`, `build_${k}_final_bb`]) {
        for (const sc of buildEval(build).scenarios) {
          const share = sc.rotation.usage.find((u) => u.skillId === SETUP_SKILLS[k])!.dps / sc.rotation.dps;
          expect(share, `${build} ${sc.scenario.id}`).toBeGreaterThanOrEqual(0.5);
        }
      }
    }
  });
});

describe('합계 피해 묶음', () => {
  it('시전의 모든 피해(검흔·회귀 잔상·4피스 포함)는 그 시전이 끝났다고 판정되기 전에 들어옴 (합계가 쪼개지지 않음)', () => {
    for (const k of ['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])
      for (const d of ['aa', 'bb'])
        for (const mode of ['single', 'crowd']) {
          const world = new World(sandboxConfig, mode);
          for (const e of world.enemies) e.hp = e.maxHp = 1e15;
          const c = new SkillController(data);
          c.setEvaluation(buildEval(`build_${k}_final_${d}`));
          const seen = new Set<number>();
          const settled = new Set<number>();
          for (let t = 0; t < 10; t += DT) {
            c.tick(world, DT);
            c.autoCast(world);
            world.update(DT, { moveX: 0, moveY: 0 });
            for (const ev of world.drainDamageEvents()) {
              const key = ev.meta?.rootCastId ?? ev.meta?.castId;
              if (key === undefined) continue;
              expect(settled.has(key), `${k}_${d} ${mode}: ${ev.source} 피해가 시전이 끝난 뒤에 들어옴`).toBe(false);
              seen.add(key);
            }
            for (const key of seen) if (!settled.has(key) && !world.castBusy(key)) settled.add(key);
          }
        }
  });
});
