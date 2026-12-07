import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { uniformGrades, withModules } from '../src/core/items/loadout';
import { activeGimmicks, validateDungeons } from '../src/core/loot/dungeons';
import { dungeonsFile as f } from '../src/core/loot/rawDungeons';
import { seededRng } from '../src/core/loot/simulate';
import { bossKinds, sandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { DungeonRun, type RunEvent } from '../src/game/sim/dungeonRun';
import { combatMovementInput, dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';
import { visualsConfig } from '../src/game/scenes/visuals';

/** 던전 기믹 (개편 5단계): 단계 1~3 / 4~6 / 7~9마다 하나씩 늘어남 */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
const idle = { moveX: 0, moveY: 0 };
const alley = f.dungeons.find((d) => d.id === 'dungeon_back_alley')!;
const rooftop = f.dungeons.find((d) => d.id === 'dungeon_rooftop')!;
const stage = (n: number) => f.difficulties[n - 1]!;
const kinds = (d: typeof alley, n: number) => activeGimmicks(f, d, stage(n)).map((g) => g.type);

/** 한 판을 처음부터 끝까지 자동 플레이 (자동 로테이션 + 이동하며 싸우기, dodge면 예고를 보고 피함). 장비는 build를 grade 등급으로 */
function play(d: typeof alley, n: number, build: string, grade: number, opts: { dodge: boolean; seconds: number }) {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  const run = new DungeonRun(data, f, d, stage(n), seededRng(5));
  const events: RunEvent[] = [...run.start(world)];
  const c = new SkillController(data);
  c.setEvaluation(evaluate(data, withModules(data, resolveBuild(data, build)), uniformGrades(data, grade)));
  for (let t = 0; t < opts.seconds && !run.finished; t += DT) {
    const dodge = opts.dodge ? dodgeThreatInput(world, (a) => c.dodge(world, a)) : null;
    // 조심하는 플레이어: 피하는 중에는 스킬을 참고, 돌진 세팅은 위험 속으로 뛰어들지 않음
    if (!opts.dodge || !holdAutoCast(world, !!dodge, build.includes('_dash_'))) c.autoCast(world);
    world.update(DT, dodge ?? combatMovementInput(world, sandboxConfig.combatMovement));
    c.tick(world, DT);
    events.push(...run.update(world, DT));
    world.drainDamageEvents();
  }
  return { world, run, events };
}

describe('던전 기믹: 규칙', () => {
  it('데이터 검증 통과, 폭주 일격 ID가 sandbox.json specialAttacks에 있음', () => {
    expect(validateDungeons(data, f, Object.keys(visualsConfig.enemies.sprites), bossKinds)).toEqual([]);
    for (const d of f.dungeons) for (const g of d.gimmicks ?? []) if (g.type === 'phaseShield') expect(sandboxConfig.threat.specialAttacks[g.failAttack]).toBeDefined();
  });

  it('단계 1~3은 대표 기믹 하나, 4~6은 둘, 7~8은 셋', () => {
    for (const d of [alley, rooftop]) {
      expect([1, 2, 3].map((n) => kinds(d, n).length)).toEqual([1, 1, 1]);
      expect([4, 5, 6].map((n) => kinds(d, n).length)).toEqual([2, 2, 2]);
      expect([7, 8].map((n) => kinds(d, n).length)).toEqual([3, 3]);
    }
    expect(kinds(alley, 8)).toEqual(['surge', 'splitter', 'transmitter']);
    expect(kinds(rooftop, 8)).toEqual(['groggy', 'phaseShield', 'drones']);
  });

  it('몰려오는 물결: 정해진 시각에 한쪽에서 한꺼번에 (동시 최대 수와 별개)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, stage(1), seededRng(1));
    run.start(world);
    world.threats = false;
    world.enemyMovement = false;
    const surge = run.gimmicks.find((g) => g.type === 'surge')!;
    if (surge.type !== 'surge') throw new Error();
    const events: RunEvent[] = [];
    for (let t = 0; t < surge.times[0]! - 0.5; t += 0.1) events.push(...run.update(world, 0.1));
    const before = world.aliveEnemies().length;
    for (let t = 0; t < 1; t += 0.1) events.push(...run.update(world, 0.1));
    expect(events.filter((e) => e.type === 'gimmick' && e.kind === 'surge')).toHaveLength(1);
    expect(world.aliveEnemies().length).toBe(before + surge.count);
  });

  it('분열 정예: 쓰러지면 작은 잡몹으로 갈라짐 (처치 수에도 들어감)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, stage(4), seededRng(1));
    run.start(world);
    world.threats = false;
    const split = run.gimmicks.find((g) => g.type === 'splitter')!;
    if (split.type !== 'splitter') throw new Error();
    const e = world.aliveEnemies()[0]!;
    e.tag = 'splitter';
    const before = world.aliveEnemies().length;
    world.dealDamage(e, e.hp + 1, 'hit');
    run.update(world, 0.01);
    expect(world.aliveEnemies().length).toBe(before - 1 + split.splits);
    expect(run.kills).toBe(1);
  });

  it('보호막: 피해를 먼저 받아 냄(회색 숫자), 송신기 둘레 잡몹에게 주기적으로', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, stage(7), seededRng(1));
    run.start(world);
    world.threats = false;
    world.enemyMovement = false;
    const [t, mob] = world.aliveEnemies();
    t!.tag = 'transmitter';
    mob!.x = t!.x + 10;
    mob!.y = t!.y;
    run.update(world, 0.01);
    expect(mob!.shield).toBeCloseTo(mob!.maxHp * 0.5);
    world.drainDamageEvents();
    world.dealDamage(mob!, mob!.maxHp * 0.3, 'hit');
    expect(mob!.hp).toBe(mob!.maxHp);
    expect(world.drainDamageEvents()).toEqual([expect.objectContaining({ shielded: true })]);
    world.dealDamage(mob!, mob!.maxHp * 0.3, 'hit');
    expect(mob!.hp).toBeCloseTo(mob!.maxHp * 0.9);
  });

  it('그로기: 체력 20%를 깎으면 쓰러져 공격하지 않고, 받는 피해 증가', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, rooftop, stage(1), seededRng(1));
    run.start(world);
    const boss = world.enemies.find((e) => e.kind === 'boss')!;
    const g = run.gimmicks.find((x) => x.type === 'groggy')!;
    if (g.type !== 'groggy') throw new Error();
    // 보스 공격 예고가 시작될 때까지
    for (let t = 0; t < 10 && world.telegraphs.length === 0; t += DT) {
      world.update(DT, idle);
      run.update(world, DT);
    }
    expect(world.telegraphs.length).toBeGreaterThan(0);
    world.dealDamage(boss, boss.maxHp * g.gauge, 'hit');
    const ev = run.update(world, DT);
    expect(ev).toContainEqual(expect.objectContaining({ type: 'gimmick', kind: 'groggy' }));
    expect(world.telegraphs).toHaveLength(0);
    for (let t = 0; t < g.duration - 0.2; t += DT) {
      world.update(DT, idle);
      run.update(world, DT);
      expect(world.telegraphs).toHaveLength(0);
    }
    const hp = boss.hp;
    world.dealDamage(boss, 1000, 'hit');
    expect(hp - boss.hp).toBeCloseTo(1000 * g.damageTaken);
  });

  it('단계 보호막: 시간 안에 깨면 바로 그로기, 못 깨면 폭주 일격 예고', () => {
    const setup = () => {
      const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
      const run = new DungeonRun(data, f, rooftop, stage(4), seededRng(1));
      run.start(world);
      const boss = world.enemies.find((e) => e.kind === 'boss')!;
      boss.hp = boss.maxHp * 0.69;
      run.update(world, DT);
      return { world, run, boss };
    };
    const ps = rooftop.gimmicks!.find((g) => g.type === 'phaseShield')!;
    if (ps.type !== 'phaseShield') throw new Error();
    const a = setup();
    expect(a.boss.shield).toBeCloseTo(a.boss.maxHp * ps.shieldRatio);
    a.world.dealDamage(a.boss, a.boss.shield! + 1, 'hit');
    expect(a.run.update(a.world, DT)).toContainEqual(expect.objectContaining({ type: 'gimmick', kind: 'groggy' }));
    const b = setup();
    // 보호막 시간 동안 가만히 서 있어도 쓰러지지 않게 (판이 먼저 끝나면 실패 규칙을 볼 수 없음)
    b.world.player.invulnUntil = Infinity;
    const ev: RunEvent[] = [];
    for (let t = 0; t < ps.window + 0.1; t += DT) {
      b.world.update(DT, idle);
      ev.push(...b.run.update(b.world, DT));
    }
    expect(ev).toContainEqual(expect.objectContaining({ type: 'gimmick', kind: 'shieldFail' }));
    expect(b.boss.shield).toBe(0);
    expect(b.world.telegraphs.some((t) => t.attack.id === ps.failAttack)).toBe(true);
  });

  it('강화 드론: 보스 둘레를 따라 돌고, 살아 있는 동안 보스 공격 빈도가 오름', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, rooftop, stage(7), seededRng(1));
    run.start(world);
    const boss = world.enemies.find((e) => e.kind === 'boss')!;
    const dr = run.gimmicks.find((g) => g.type === 'drones')!;
    if (dr.type !== 'drones') throw new Error();
    boss.hp = boss.maxHp * (dr.at - 0.01);
    boss.shield = 0;
    run.update(world, DT);
    const drones = world.enemies.filter((e) => e.alive && e.tag === 'drone');
    expect(drones).toHaveLength(dr.count);
    world.update(0.5, idle);
    for (const d of drones) expect(Math.hypot(d.x - boss.x, d.y - boss.y)).toBeCloseTo(dr.radius, 0);
    const rate = boss.attackRate!;
    for (const d of drones) world.dealDamage(d, d.hp + 1, 'hit');
    run.update(world, DT);
    expect(boss.attackRate!).toBeCloseTo(rate / dr.attackRate);
  });
});

/** 단계 n에 맞는 장비 = 그 단계 드랍 상한 등급 풀세트 (관문은 상한 - 0.5, 상한 = max(1, n - 1)) */
/** 단계 n의 드랍 상한 등급 (단계 n은 n번째 등급까지) */
const gearFor = (n: number) => n;

describe('던전 기믹: 자동 플레이', () => {
  it.each(['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])('결투 4단계(보호막) %s 보스 세팅(전설): 피하며 싸우면 보호막을 모두 깨고 쓰러뜨림', (k) => {
    const r = play(rooftop, 4, `build_${k}_final_aa`, gearFor(4), { dodge: true, seconds: 300 });
    expect(r.world.player.dead).toBe(false);
    expect(r.run.cleared).toBe(true);
    expect(r.events.filter((e) => e.type === 'gimmick' && e.kind === 'shieldFail')).toHaveLength(0);
  }, 120000);

  it.each(['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])('결투 7단계(드론) %s 보스 세팅(천상): 피하며 싸우면 쓰러뜨림', (k) => {
    const r = play(rooftop, 7, `build_${k}_final_aa`, gearFor(7), { dodge: true, seconds: 300 });
    expect(r.world.player.dead).toBe(false);
    expect(r.run.cleared).toBe(true);
  }, 120000);

  it.each(['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])('소탕전 7단계(송신기) %s 파밍 세팅(천상): 손 없이 60초를 버티고 완료', (k) => {
    const r = play(alley, 7, `build_${k}_final_bb`, gearFor(7), { dodge: false, seconds: 61 });
    expect(r.world.player.dead).toBe(false);
    expect(r.run.cleared).toBe(true);
  }, 120000);
});
