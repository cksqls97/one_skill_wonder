import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { emptyLoadout, loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { dungeonsFile as f } from '../src/core/loot/rawDungeons';
import { seededRng } from '../src/core/loot/simulate';
import { sandboxConfig, validateSandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { DungeonRun, type RunEvent } from '../src/game/sim/dungeonRun';
import { combatMovementInput, dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';
import { startingProgress } from '../src/core/progress/progress';

/** 적의 위협 (개편 4단계): 플레이어 체력·구르기, 적 공격 예고와 판정, 던전별 강도 */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
const th = sandboxConfig.threat;
const idle = { moveX: 0, moveY: 0 };
const dungeon = (id: string) => f.dungeons.find((d) => d.id === id)!;
const difficulty = (id: string) => f.difficulties.find((d) => d.id === id)!;

/** 던전 한 판을 자동 로테이션 + 이동하며 싸우기로. dodge면 예고를 보고 피함. 결투는 보스가 죽지 않게 해 DPS를 잼 */
function play(dungeonId: string, diffId: string, build: string | null, opts: { threats: boolean; dodge: boolean; seconds: number }) {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  const d = dungeon(dungeonId);
  const run = new DungeonRun(data, f, d, difficulty(diffId), seededRng(3));
  const events: RunEvent[] = [...run.start(world)];
  world.threats = opts.threats;
  if (d.kind === 'duel') for (const e of world.enemies) e.hp = e.maxHp = 1e13;
  const c = new SkillController(data);
  c.setEvaluation(evaluate(data, build ? resolveBuild(data, build) : emptyLoadout(data)));
  let dmg = 0;
  let t = 0;
  for (; t < opts.seconds && !run.finished; t += DT) {
    const dodge = opts.dodge ? dodgeThreatInput(world, (a) => c.dodge(world, a)) : null;
    // 조심하는 플레이어: 피하는 중에는 스킬을 참고, 돌진 세팅은 위험 속으로 뛰어들지 않음
    if (!opts.dodge || !holdAutoCast(world, !!dodge, (build ?? '').includes('_dash_'))) c.autoCast(world);
    world.update(DT, dodge ?? combatMovementInput(world, sandboxConfig.combatMovement));
    c.tick(world, DT);
    events.push(...run.update(world, DT));
    for (const e of world.drainDamageEvents()) dmg += e.amount;
  }
  return { dps: dmg / t, world, run, events };
}

describe('적의 위협: 규칙', () => {
  it('데이터 검증: 모든 공격 예고가 최소 시간 이상 (예고 없는 피해 금지)', () => {
    expect(validateSandboxConfig(sandboxConfig)).toEqual([]);
    for (const list of Object.values(th.attacks)) for (const a of list) expect(a.windup).toBeGreaterThanOrEqual(th.minWindup);
    const broken = structuredClone(sandboxConfig);
    broken.threat.attacks.boss![0]!.windup = th.minWindup / 2;
    expect(validateSandboxConfig(broken).some((e) => e.includes('예고'))).toBe(true);
  });

  it('보스 내려찍기: 예고 뒤 서 있으면 맞고, 판정 직전에 구르면 무적이라 안 맞음', () => {
    const run = (dodge: boolean) => {
      const world = new World(sandboxConfig, 'single');
      world.threats = true;
      world.resetPlayerHealth();
      world.enemyMovement = false;
      let dodged = false;
      for (let t = 0; t < 8 && world.player.hp === world.player.maxHp; t += DT) {
        const tg = world.telegraphs[0];
        if (dodge && tg && !dodged && tg.at - world.time < th.dodge.invuln * 0.5) dodged = world.startDodge(0);
        world.update(DT, idle);
        if (dodged && world.time > (world.telegraphs[0]?.at ?? Infinity) + 0.5) break;
      }
      return world;
    };
    const hit = run(false);
    expect(hit.player.hp).toBeLessThan(hit.player.maxHp);
    const safe = run(true);
    expect(safe.player.hp).toBe(safe.player.maxHp);
  });

  it('판정 순간 맞든 피하든 공격 판정 이벤트가 예고와 같은 자리로 나옴 (화면이 그 자리에 실제 공격을 그림)', () => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    world.resetPlayerHealth();
    world.enemyMovement = false;
    let tg: (typeof world.telegraphs)[number] | undefined;
    for (let t = 0; t < 8 && !tg; t += DT) {
      world.update(DT, idle);
      tg = world.telegraphs[0];
    }
    expect(tg).toBeDefined();
    world.drainAttackImpacts();
    while (world.time < tg!.at + DT) world.update(DT, idle);
    const impacts = world.drainAttackImpacts();
    expect(impacts.length).toBeGreaterThanOrEqual(1);
    expect(impacts[0]).toMatchObject({ x: tg!.x, y: tg!.y, angle: tg!.angle, boss: true });
    expect(impacts[0]!.attack.id).toBe(tg!.attack.id);
  });

  it('피격이상: knockdown 공격에 맞으면 쓰러져 움직임·스킬 불가(무적), 구르기 키로 기상기, 기상기 쿨타임 = 구르기 × 5 (이동기 모듈 반영)', () => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    world.resetPlayerHealth();
    const c = new SkillController(data);
    c.setEvaluation(evaluate(data, resolveBuild(data, 'build_wave_final_aa')));
    expect(world.damagePlayer(10, 'test', 1.2)).toBe(true);
    expect(world.isDown()).toBe(true);
    expect(c.canCast(world, 'skill_basic_attack')).toBe(false);
    const x0 = world.player.x;
    world.update(DT, { moveX: 1, moveY: 0 });
    expect(world.player.x).toBe(x0);
    expect(world.damagePlayer(10, 'test')).toBe(false);
    // 기상기
    expect(c.dodge(world, 0)).toBe(true);
    expect(world.isDown()).toBe(false);
    const w = th.wakeUp;
    expect(world.player.wakeReadyAt - world.time).toBeCloseTo(th.dodge.cooldown * w.cooldownScale);
    // 이동기 모듈: 기상기 쿨타임도 줄어듦
    const fast = new World(sandboxConfig, 'single');
    fast.setPlayerUtility({ maxHp: 0, damageTaken: 0, dodgeRecovery: 1, dodgeInvuln: 0, lifesteal: 0 });
    fast.resetPlayerHealth();
    fast.damagePlayer(5, 'test', 1);
    fast.startDodge(0);
    expect(fast.player.wakeReadyAt - fast.time).toBeCloseTo((th.dodge.cooldown * w.cooldownScale) / 2);
    // 기상기가 쿨타임이면 다운 시간이 끝나야 일어남
    fast.player.invulnUntil = 0;
    fast.damagePlayer(5, 'test', 0.5);
    expect(fast.startDodge(0)).toBe(false);
    for (let t = 0; t < 0.6; t += DT) fast.update(DT, idle);
    expect(fast.isDown()).toBe(false);
  });

  it('동시에 공격하는 잡몹은 maxMobAttackers까지', () => {
    const world = new World(sandboxConfig, 'crowd');
    world.threats = true;
    world.resetPlayerHealth();
    let most = 0;
    for (let t = 0; t < 20; t += DT) {
      world.update(DT, idle);
      most = Math.max(most, world.telegraphs.length);
      world.player.invulnUntil = Infinity;
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(th.maxMobAttackers);
  });

  it('구르기는 시전을 끊음 (남은 타격 손해), 재사용 시간 동안은 다시 못 구름', () => {
    const world = new World(sandboxConfig, 'single');
    const c = new SkillController(data);
    c.setEvaluation(evaluate(data, emptyLoadout(data)));
    world.update(2, idle);
    expect(c.tryCast(world, 'skill_whirlwind', 0)).toBe(true);
    expect(c.isCasting(world)).toBe(true);
    expect(c.dodge(world, Math.PI)).toBe(true);
    expect(c.isCasting(world)).toBe(false);
    expect(c.dodge(world, Math.PI)).toBe(false);
    let dealt = 0;
    for (let t = 0; t < 2; t += DT) {
      world.update(DT, idle);
      dealt += world.drainDamageEvents().length;
    }
    expect(dealt).toBe(0);
  });

  it('쓰러지면 그 판은 실패 (드랍은 이미 받았음, 기록 없음)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, dungeon('dungeon_rooftop'), difficulty('stage1'), seededRng(1));
    run.start(world);
    expect(world.threats).toBe(true);
    world.damagePlayer(world.player.maxHp, 'test');
    expect(world.player.dead).toBe(true);
    const ev = run.update(world, DT);
    expect(ev).toEqual([expect.objectContaining({ type: 'finish', cleared: false, dead: true })]);
    expect(run.finished).toBe(true);
  });

  it('소탕 몰이에 끌려온 잡몹은 하던 공격이 끊기고 잠시 공격하지 못함', () => {
    const world = new World(sandboxConfig, 'crowd');
    world.threats = true;
    world.resetPlayerHealth();
    for (let t = 0; t < 10 && world.telegraphs.length === 0; t += DT) world.update(DT, idle);
    expect(world.telegraphs.length).toBeGreaterThan(0);
    world.pullEnemies(world.player, 1000, 0.2, 1.5, 60);
    expect(world.telegraphs).toHaveLength(0);
    world.update(1, idle);
    expect(world.telegraphs).toHaveLength(0);
  });
});

describe('적의 위협: 던전별 강도 (자동 플레이)', () => {
  it.each(['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])('결투 1단계 %s 보스 세팅(일반): 예고를 보고 피하면 쓰러지지 않고 DPS 85% 이상 유지', (k) => {
    const off = play('dungeon_rooftop', 'stage1', `build_${k}_final_aa`, { threats: false, dodge: false, seconds: 30 });
    const on = play('dungeon_rooftop', 'stage1', `build_${k}_final_aa`, { threats: true, dodge: true, seconds: 30 });
    expect(on.world.player.dead).toBe(false);
    expect(on.dps / off.dps).toBeGreaterThanOrEqual(0.85);
  }, 120000);

  it.each(['wave', 'whirl', 'iaido', 'barrage', 'dash', 'orbit', 'basic'])('소탕전 1단계 %s 파밍 세팅(일반): 피하지 않는 자동 플레이로도 60초를 버팀 (파밍 세팅은 손이 필요 없음)', (k) => {
    const r = play('dungeon_back_alley', 'stage1', `build_${k}_final_bb`, { threats: true, dodge: false, seconds: 61 });
    expect(r.world.player.dead).toBe(false);
    expect(r.events.some((e) => e.type === 'finish' && e.cleared)).toBe(true);
  }, 120000);

  it('처음 시작 장비(첫 완성 세팅 = 보스 세팅, 일반)로 1단계 결투·소탕전을 예고를 보고 피하면 버팀', () => {
    const first = startingProgress(data);
    const build = data.raw.balance.builds.find((b) => b.id === first.target)!.id;
    for (const d of ['dungeon_back_alley', 'dungeon_rooftop']) {
      const r = play(d, 'stage1', build, { threats: true, dodge: true, seconds: 61 });
      expect([d, r.world.player.dead]).toEqual([d, false]);
    }
  }, 120000);
});
