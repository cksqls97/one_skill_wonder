import { describe, expect, it } from 'vitest';
import { expeditionFile } from '../src/core/expedition/raw';
import { enemyTypes, sandboxConfig, validateSandboxConfig, type EnemyAttackDef } from '../src/game/sim/config';
import { dodgeThreatInput } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';
import { missingEnemyArt } from '../src/game/scenes/visuals';

/** 적 종류 데이터와 공격 부품 (data/enemies.json, v2 출정은 축척 단계 잡몹·관문 보스로 씀) */
const DT = 1 / 60;
const idle = { moveX: 0, moveY: 0 };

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

  it('출정의 관문 보스는 모두 보스 종류, 축척 단계 잡몹은 모두 잡몹 종류', () => {
    for (const b of expeditionFile.gate.bosses) expect(enemyTypes[b.sprite]?.boss, b.sprite).toBe(true);
    for (const sc of expeditionFile.scales) for (const m of sc.mobs) expect(enemyTypes[m.sprite] && !enemyTypes[m.sprite]!.boss, m.sprite).toBe(true);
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

  it('둘레 고리(ring): 기준점에서 같은 거리에 count개, 한가운데는 안전하고 한 방향으로 차례로', () => {
    const { world } = withAttack({ radius: 30, volley: { count: 8, pattern: 'ring', spread: 95, interval: 0.1 } });
    world.update(DT, idle);
    const p = world.player;
    expect(world.telegraphs).toHaveLength(8);
    for (const t of world.telegraphs) {
      expect(Math.hypot(t.x - p.x, t.y - p.y)).toBeCloseTo(95, 0);
      expect(world.telegraphCovers(t, p.x, p.y)).toBe(false);
    }
    const [a, b] = world.telegraphs;
    const turn = Math.atan2(b!.y - p.y, b!.x - p.x) - Math.atan2(a!.y - p.y, a!.x - p.x);
    expect(Math.sin(turn)).toBeGreaterThan(0);
    expect(b!.at - a!.at).toBeCloseTo(0.1);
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

  it('급습 이동(blink)·끌어당김(pull)·자폭(selfDestruct)·이어지는 공격(followUp)', () => {
    const blink = withAttack({ blink: 'behind', blinkDistance: 60 }, 200);
    blink.world.player.facing = 0;
    blink.world.update(DT, idle);
    // 순간이동하지 않음: 예고는 도착할 자리에 바로 뜨고, 몸은 blinkSeconds초 동안 한 프레임에 조금씩 옮겨 감 (그만큼 예고가 길어짐)
    const goal = { ...blink.world.telegraphs[0]! };
    const seconds = sandboxConfig.threat.blinkSeconds;
    expect(goal.at - goal.start).toBeCloseTo(goal.attack.windup + seconds);
    let far = 0;
    for (let t = 0; t < seconds + DT; t += DT) {
      const { x, y } = blink.e;
      blink.world.update(DT, idle);
      far = Math.max(far, Math.hypot(blink.e.x - x, blink.e.y - y));
    }
    expect(far).toBeLessThan(40);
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
