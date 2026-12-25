import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { sandboxConfig, validateSandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { World } from '../src/game/sim/world';

/** 적의 위협: 플레이어 체력·구르기, 적 공격 예고와 판정 (출정 안의 강도는 tests/expedition.test.ts) */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
const th = sandboxConfig.threat;
const idle = { moveX: 0, moveY: 0 };

describe('적의 위협: 규칙', () => {
  it('데이터 검증: 모든 공격 예고가 최소 시간 이상 (예고 없는 피해 금지)', () => {
    expect(validateSandboxConfig(sandboxConfig)).toEqual([]);
    for (const list of Object.values(th.attacks)) for (const a of list) expect(a.windup).toBeGreaterThanOrEqual(th.minWindup);
    const broken = structuredClone(sandboxConfig);
    broken.threat.attacks.boss![0]!.windup = th.minWindup / 2;
    expect(validateSandboxConfig(broken).some((e) => e.includes('예고'))).toBe(true);
  });

  it('구르기: 구르는 모션 내내 무적이고(2026-12-25 사용자), 화면의 무적 표시는 실제로 피해가 막히는 때와 늘 같음', () => {
    expect(th.dodge.invuln).toBe(th.dodge.duration);
    const world = new World(sandboxConfig, 'single');
    world.enemyMovement = false;
    world.resetPlayerHealth();
    world.startDodge(0);
    let rolling = 0;
    for (let i = 0; i < 60; i++) {
      const p = world.player;
      const shown = world.evading();
      const hp = p.hp;
      const hurt = world.damagePlayer(1, 'test');
      expect(hurt).toBe(!shown);
      if (world.time < p.dodgeUntil) {
        rolling++;
        expect(shown).toBe(true);
      }
      // 맞은 직후의 짧은 무적은 표시하지 않으므로, 다음 프레임 판정을 위해 지움
      if (hurt) Object.assign(p, { invulnUntil: 0, hp });
      world.update(DT, idle);
    }
    expect(rolling).toBeGreaterThanOrEqual(17);
  });

  it('맞은 직후의 짧은 무적은 이동기 무적으로 표시하지 않음', () => {
    const world = new World(sandboxConfig, 'single');
    world.resetPlayerHealth();
    world.damagePlayer(1, 'test');
    expect(world.time < world.player.invulnUntil).toBe(true);
    expect(world.evading()).toBe(false);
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
    c.setEvaluation(evaluate(data, []));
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
    c.setEvaluation(evaluate(data, []));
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

  it('소탕 몰이: 실제로 끌려오는 잡몹만 하던 공격이 끊기고, 다음 공격은 막지 않음 (곁의 잡몹·정예는 그대로)', () => {
    const world = new World(sandboxConfig, 'crowd');
    world.threats = true;
    world.resetPlayerHealth();
    for (let t = 0; t < 10 && world.telegraphs.length === 0; t += DT) world.update(DT, idle);
    expect(world.telegraphs.length).toBeGreaterThan(0);
    const attacker = world.enemies.find((e) => e.id === world.telegraphs[0]!.enemyId)!;
    // 이미 모이는 거리 안이면 끌려오지 않아 공격도 그대로
    world.pullEnemies(world.player, 1000, 0.2, 1.5, Math.hypot(attacker.x - world.player.x, attacker.y - world.player.y) + 1);
    expect(world.telegraphs.some((t) => t.enemyId === attacker.id)).toBe(true);
    // 끌려오면 그 예고는 끊김
    world.pullEnemies(world.player, 1000, 0.2, 1.5, 1);
    expect(world.telegraphs.some((t) => t.enemyId === attacker.id)).toBe(false);
    // 다음 공격은 평소대로 (hold 동안에도)
    attacker.nextAttackAt = 0;
    let again = false;
    for (let t = 0; t < 1.4 && !again; t += DT) {
      world.update(DT, idle);
      again = world.telegraphs.length > 0;
    }
    expect(again).toBe(true);
  });
});
