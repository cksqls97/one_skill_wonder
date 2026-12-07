import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { uniformGrades, withModules } from '../src/core/items/loadout';
import { duelBoss, sweepGroups } from '../src/core/loot/dungeons';
import { dungeonsFile as f } from '../src/core/loot/rawDungeons';
import { seededRng } from '../src/core/loot/simulate';
import { enemyTypes, sandboxConfig, validateSandboxConfig, type EnemyAttackDef } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { DungeonRun } from '../src/game/sim/dungeonRun';
import { combatMovementInput, dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';
import { missingEnemyArt } from '../src/game/scenes/visuals';

/** 단계마다 다른 적 (2026-12-04): 적 종류 데이터, 공격 부품, 단계별 자동 플레이 */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
const idle = { moveX: 0, moveY: 0 };
const alley = f.dungeons.find((d) => d.kind === 'sweep')!;
const rooftop = f.dungeons.find((d) => d.kind === 'duel')!;
const stage = (n: number) => f.difficulties[n - 1]!;

/** 적 하나와 플레이어만 있는 월드 (적은 움직이지 않음) */
function arena(type: string, dist = 120) {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  world.enemies = [];
  world.threats = true;
  world.enemyMovement = false;
  world.resetPlayerHealth();
  const p = world.player;
  const e = world.addEnemy({ name: type, hp: 1e9, radius: 20, stopDistance: 40, sprite: type }, p.x + dist, p.y);
  return { world, e };
}
/** 공격 하나만 쓰는 적 종류를 잠깐 만들어 시험 (데이터는 건드리지 않음) */
function withAttack(a: Partial<EnemyAttackDef>, dist = 120) {
  const base: EnemyAttackDef = { id: 't_attack', name: '시험', shape: 'circle', anchor: 'player', trigger: 999, windup: 0.8, damage: 10, cooldown: 99, radius: 40 };
  const atk = { ...base, ...a } as EnemyAttackDef;
  sandboxConfig.threat.attacks['t_type'] = [atk];
  const r = arena('t_type', dist);
  r.e.nextAttackAt = 0;
  return { ...r, atk };
}
const step = (world: World, seconds: number) => {
  for (let t = 0; t < seconds; t += DT) world.update(DT, idle);
};

describe('적 종류 데이터', () => {
  it('데이터 검증 통과 (모든 적의 공격 예고 0.6초 이상, 부품 형식)', () => {
    expect(validateSandboxConfig(sandboxConfig)).toEqual([]);
  });

  it('결투 보스 8종·소탕 잡몹 16종이 단계마다 모두 다름 (예전 1단계 적은 훈련장에만)', () => {
    const bosses = f.difficulties.map((d) => duelBoss(f, rooftop.duel, d).sprite);
    expect(new Set(bosses).size).toBe(f.difficulties.length);
    expect(bosses).not.toContain('boss');
    for (const b of bosses) expect(enemyTypes[b]?.boss).toBe(true);
    const mobs = f.difficulties.flatMap((d) => sweepGroups(f, alley.sweep, d).map((g) => g.sprite));
    expect(new Set(mobs).size).toBe(f.difficulties.length * 2);
    expect(mobs).not.toContain('melee');
    for (const m of mobs) expect(enemyTypes[m] && !enemyTypes[m]!.boss).toBe(true);
  });

  it('보스 체력은 모두 같고(단계 배율이 강도), 잡몹 무게 평균 체력은 1단계와 ±15% 안 (처치 속도 유지)', () => {
    for (const d of f.difficulties) expect(duelBoss(f, rooftop.duel, d).hp).toBe(rooftop.duel.boss.hp);
    const avg = (gs: { weight: number; hp: number }[]) => gs.reduce((a, g) => a + g.weight * g.hp, 0) / gs.reduce((a, g) => a + g.weight, 0);
    const base = avg(alley.sweep.groups);
    for (const d of f.difficulties) expect(Math.abs(avg(sweepGroups(f, alley.sweep, d)) / base - 1)).toBeLessThanOrEqual(0.15);
  });

  it('모든 적 종류에 그림(걷기·공격 시트)이 있음 (임시 그림 없음)', () => {
    expect(missingEnemyArt).toEqual([]);
  });

  it('보스 적은 kind boss, 잡몹은 kind = 종류, type은 항상 종류 ID', () => {
    const { e } = arena('neon_shogun');
    expect([e.kind, e.type]).toEqual(['boss', 'neon_shogun']);
    const { e: m } = arena('riot_shield');
    expect([m.kind, m.type]).toEqual(['riot_shield', 'riot_shield']);
    expect(m.sizeScale).toBeCloseTo(enemyTypes.riot_shield!.size!);
  });
});

describe('공격 부품', () => {
  it('일제 포격(volley): count개 예고가 interval 간격으로 판정, 공격 하나로 묶임(마지막 예고만 primary)', () => {
    const { world } = withAttack({ volley: { count: 4, pattern: 'line', spacing: 50, interval: 0.2 } });
    world.update(DT, idle);
    expect(world.telegraphs).toHaveLength(4);
    const ats = world.telegraphs.map((t) => t.at).sort((a, b) => a - b);
    expect(ats[3]! - ats[0]!).toBeCloseTo(0.6);
    expect(world.telegraphs.filter((t) => t.primary)).toHaveLength(1);
  });

  it('격자(checker): 두 묶음이 interval 간격으로 번갈아', () => {
    const { world } = withAttack({ volley: { count: 0, pattern: 'checker', spacing: 70, size: 1, interval: 0.5 } });
    world.update(DT, idle);
    expect(world.telegraphs).toHaveLength(9);
    expect(new Set(world.telegraphs.map((t) => Math.round((t.at - world.time) * 10))).size).toBe(2);
  });

  it('여러 방향(spokes)·가운데 직선(centered): 십자는 4방향, 가운데 X는 2줄', () => {
    const cross = withAttack({ shape: 'line', anchor: 'self', length: 300, width: 30, spokes: 4 });
    cross.world.update(DT, idle);
    expect(cross.world.telegraphs).toHaveLength(4);
    const x = withAttack({ shape: 'line', anchor: 'player', length: 300, width: 30, spokes: 2, spokeOffsetDeg: 45, centered: true });
    x.world.update(DT, idle);
    const [a, b] = x.world.telegraphs;
    expect(Math.abs(Math.cos(a!.angle - b!.angle))).toBeLessThan(1e-6);
    // 가운데 직선은 기준점 양쪽을 모두 덮음
    const t = a!;
    expect(x.world.telegraphCovers(t, t.x - Math.cos(t.angle) * 100, t.y - Math.sin(t.angle) * 100)).toBe(true);
  });

  it('추적(track): 고정 전까지 플레이어를 따라가고, 고정된 뒤에는 움직여도 그 자리', () => {
    const { world } = withAttack({ windup: 1.2, track: 0.4, radius: 40 });
    world.update(DT, idle);
    const t = world.telegraphs[0]!;
    world.player.x += 60;
    world.update(DT, idle);
    expect(t.x).toBeCloseTo(world.player.x);
    step(world, 0.8);
    const lockedX = t.x;
    world.player.x += 60;
    world.update(DT, idle);
    expect(t.x).toBe(lockedX);
  });

  it('안전지대(safe): 빈 원 안만 안전', () => {
    const { world } = withAttack({ shape: 'safe', holes: 1, holeRadius: 60, windup: 1 });
    world.update(DT, idle);
    const t = world.telegraphs[0]!;
    const h = t.holes![0]!;
    expect(world.telegraphCovers(t, h.x, h.y)).toBe(false);
    expect(world.telegraphCovers(t, h.x + 200, h.y)).toBe(true);
  });

  it('위험 지대(persist): 판정 뒤 남아 interval마다 피해, 지뢰(hazardOnce)는 한 번 터지면 사라짐', () => {
    const fire = withAttack({ persist: 3, hazardDamage: 5, hazardInterval: 1, damage: 1, windup: 0.6 });
    step(fire.world, 0.7);
    expect(fire.world.hazards).toHaveLength(1);
    const hp = fire.world.player.hp;
    step(fire.world, 2);
    expect(hp - fire.world.player.hp).toBeGreaterThanOrEqual(5 * 1.5);
    const mine = withAttack({ persist: 3, hazardDamage: 5, hazardInterval: 0.5, hazardOnce: true, damage: 1, windup: 0.6 });
    step(mine.world, 0.7);
    step(mine.world, 1);
    expect(mine.world.hazards).toHaveLength(0);
  });

  it('돌진·구르기로 이동하는 순간에는 바닥 위험 지대에 맞지 않음 (A안), 서 있으면 맞음', () => {
    const run = (dashing: boolean) => {
      const { world } = withAttack({ persist: 3, hazardDamage: 5, hazardInterval: 0.2, damage: 1, windup: 0.6, radius: 200 });
      step(world, 0.65);
      world.player.invulnUntil = 0;
      const hp = world.player.hp;
      for (let t = 0; t < 0.5; t += DT) {
        if (dashing) world.startDash(1, 0, 0.1);
        world.update(DT, idle);
      }
      return hp - world.player.hp;
    };
    expect(run(true)).toBe(0);
    expect(run(false)).toBeGreaterThan(0);
  });

  it('퍼지는 충격파(expand)는 커지고, 자동 회피는 중심 쪽으로 굴러 통과', () => {
    const { world } = withAttack({ shape: 'ring', anchor: 'self', radius: 30, inner: 15, persist: 2, expand: 200, hazardDamage: 10, hazardInterval: 1, damage: 10, windup: 0.6 }, 200);
    step(world, 0.65);
    const h = world.hazards[0]!;
    const r0 = h.radius;
    step(world, 0.2);
    expect(h.radius).toBeGreaterThan(r0 + 30);
    let dodged = false;
    for (let t = 0; t < 1.5 && !dodged; t += DT) {
      const input = dodgeThreatInput(world, (a) => (dodged = world.startDodge(a)));
      world.update(DT, input ?? idle);
    }
    step(world, 1);
    expect(dodged).toBe(true);
    expect(world.player.hp).toBe(world.player.maxHp);
  });

  it('순간이동(blink)·끌어당김(pull)·자폭(selfDestruct)·이어지는 공격(followUp)', () => {
    const blink = withAttack({ blink: 'behind', blinkDistance: 60 }, 200);
    blink.world.player.facing = 0;
    blink.world.update(DT, idle);
    expect(Math.hypot(blink.e.x - blink.world.player.x, blink.e.y - blink.world.player.y)).toBeCloseTo(60, 0);

    const pull = withAttack({ shape: 'circle', anchor: 'self', radius: 300, pull: 80, windup: 0.6 }, 200);
    const x0 = pull.world.player.x;
    step(pull.world, 1);
    expect(pull.world.player.x - x0).toBeGreaterThan(50);

    const boom = withAttack({ shape: 'circle', anchor: 'self', radius: 50, selfDestruct: true, windup: 0.6 }, 30);
    step(boom.world, 0.7);
    expect(boom.e.alive).toBe(false);
    expect(boom.world.drainKills()).toHaveLength(1);

    const follow = withAttack({ id: 'first', followUp: 'second', windup: 0.6 });
    sandboxConfig.threat.attacks['t_type']!.push({ ...follow.atk, id: 'second', followUp: undefined, followOnly: true, cooldown: 1 });
    step(follow.world, 0.65);
    expect(follow.world.telegraphs.map((t) => t.attack.id)).toEqual(['second']);
  });

  it('소환(summon): 그 소환자 것 max마리까지', () => {
    const { world, e } = withAttack({ shape: 'circle', anchor: 'self', radius: 30, cooldown: 0.1, windup: 0.6, summon: { type: 'turret', count: 2, hpRatio: 0.01, max: 3 } });
    step(world, 5);
    const mine = world.enemies.filter((x) => x.alive && x.summonerId === e.id);
    expect(mine).toHaveLength(3);
    expect(mine[0]!.type).toBe('turret');
  });

  it('지원(aura): 의무병은 가장 많이 깎인 아군 하나를 회복, 지휘 드론은 둘레 아군을 빠르게', () => {
    const { world, e } = arena('field_medic');
    world.threats = true;
    const a = world.addEnemy({ name: 'a', hp: 1000, radius: 16, stopDistance: 36, sprite: 'melee' }, e.x + 30, e.y);
    const b = world.addEnemy({ name: 'b', hp: 1000, radius: 16, stopDistance: 36, sprite: 'melee' }, e.x - 30, e.y);
    a.hp = 200;
    b.hp = 500;
    step(world, enemyTypes.field_medic!.traits!.aura!.interval + 0.1);
    expect(a.hp).toBeGreaterThan(200);
    expect(b.hp).toBe(500);
    const cmd = arena('command_drone');
    const m = cmd.world.addEnemy({ name: 'm', hp: 1000, radius: 16, stopDistance: 36, sprite: 'melee' }, cmd.e.x + 30, cmd.e.y);
    step(cmd.world, enemyTypes.command_drone!.traits!.aura!.interval + 0.1);
    expect(cmd.world.speedBoost(m)).toBeGreaterThan(1);
  });

  it('광폭(enrage): 체력이 below 아래면 빨라짐', () => {
    const { world, e } = arena('berserker');
    const before = world.speedBoost(e);
    e.hp = e.maxHp * 0.3;
    expect(world.speedBoost(e)).toBeGreaterThan(before);
  });
});

/** 한 판 자동 플레이 (조심하는 플레이어: 피하는 중에는 스킬을 참음) */
function play(d: (typeof f.dungeons)[number], n: number, build: string, dodge: boolean, seconds: number) {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  const run = new DungeonRun(data, f, d, stage(n), seededRng(5));
  run.start(world);
  const c = new SkillController(data);
  c.setEvaluation(evaluate(data, withModules(data, resolveBuild(data, build)), uniformGrades(data, n)));
  for (let t = 0; t < seconds && !run.finished; t += DT) {
    const dg = dodge ? dodgeThreatInput(world, (a) => c.dodge(world, a)) : null;
    if (!dodge || !holdAutoCast(world, !!dg, build.includes('_dash_'))) c.autoCast(world);
    world.update(DT, dg ?? combatMovementInput(world, sandboxConfig.combatMovement));
    c.tick(world, DT);
    run.update(world, DT);
    world.drainDamageEvents();
  }
  return { world, run };
}

describe('단계별 적 자동 플레이 (상한 등급 장비)', () => {
  const duelKeys = ['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'];
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('결투 %i단계 보스: 보스 세팅 7개가 피하며 싸우면 제한 시간 안에 쓰러뜨림', (n) => {
    for (const k of duelKeys) {
      const r = play(rooftop, n, `build_${k}_final_aa`, true, 125);
      expect([k, r.world.player.dead, r.run.cleared]).toEqual([k, false, true]);
    }
  }, 60000);

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('소탕전 %i단계 잡몹: 파밍 세팅 7개가 손 없이 버티고 완료', (n) => {
    for (const k of duelKeys) {
      const r = play(alley, n, `build_${k}_final_bb`, false, 61);
      expect([k, r.world.player.dead, r.run.cleared]).toEqual([k, false, true]);
    }
  }, 60000);
});
