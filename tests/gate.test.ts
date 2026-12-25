import { applyOverrides } from '../src/core/expedition/data';
import { finalGateDue, newExpedition, soulFor, treeOverrides } from '../src/core/expedition/state';
import { buyNode, finishExpedition, legacyOf, newMeta, nodeBlock, sanitizeMeta, skillProgress } from '../src/core/meta/meta';
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { gateAttackRate, gateBoss } from '../src/core/expedition/state';
import { appearanceOf, attackInPhase, enemyTypes, jumpHeight, sandboxConfig, transitionAttacks } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { Expedition, type ExpeditionEvent } from '../src/game/sim/expedition';
import { dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';

/** 출정 관문 보스 (2026-12-07 플레이 피드백: 보스가 맵 밖으로 나감, 관문이 끝나도 포탑이 남음, 체력 단계가 빠져 단계 공격이 안 나옴) */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
const A = sandboxConfig.arena;

const setup = (depth: number) => {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, 0, () => 0.5);
  ex.start(world);
  ex.jumpTo(world, depth);
  const c = new SkillController(data);
  c.setEvaluation(ex.evaluation);
  return { world, ex, c };
};

/** 예고를 보고 피하며 자동 시전하는 한 프레임 */
const step = (world: World, ex: Expedition, c: SkillController): ExpeditionEvent[] => {
  const dodge = dodgeThreatInput(world, (a) => c.dodge(world, a));
  if (!holdAutoCast(world, !!dodge, false)) c.autoCast(world);
  world.update(DT, dodge ?? { moveX: 0, moveY: 0 });
  c.tick(world, DT);
  const evs = ex.update(world, DT);
  world.drainDamageEvents();
  world.drainAttackImpacts();
  return evs;
};

/** 보스가 하던 패턴을 치움 (단계 전환은 패턴이 끝나야 일어남) */
function endPattern(world: World, bossId: number): void {
  world.cancelTelegraphs(bossId);
  world.clearHazards(bossId);
  delete world.enemies.find((e) => e.id === bossId)?.travel;
  delete world.enemies.find((e) => e.id === bossId)?.sequence;
}

describe('출정 관문 보스', () => {
  it.each(f.gate.bosses.map((b, i) => [b.name, f.gate.every * (i + 1)] as const))('%s (깊이 %i): 관문 내내 모든 적이 경기장 안, 끝나면 보스의 소환물·장판·예고가 남지 않음', (_name, depth) => {
    const { world, ex, c } = setup(depth);
    const bossId = ex.gate!.bossId;
    let ended = false;
    for (let t = 0; t < f.gate.timeLimit + 1 && !ended; t += DT) {
      const evs = step(world, ex, c);
      for (const e of world.enemies) {
        if (!e.alive) continue;
        expect(e.x).toBeGreaterThanOrEqual(e.radius - 1e-6);
        expect(e.x).toBeLessThanOrEqual(A.width - e.radius + 1e-6);
        expect(e.y).toBeGreaterThanOrEqual(e.radius - 1e-6);
        expect(e.y).toBeLessThanOrEqual(A.height - e.radius + 1e-6);
      }
      ended = evs.some((e) => e.type === 'gateFail' || e.type === 'gateClear');
    }
    expect(ended).toBe(true);
    const mine = new Set([bossId, ...world.enemies.filter((e) => e.summonerId === bossId).map((e) => e.id)]);
    expect(world.enemies.filter((e) => e.alive && mine.has(e.id))).toHaveLength(0);
    expect(world.hazards.filter((h) => mine.has(h.enemyId))).toHaveLength(0);
    expect(world.telegraphs.filter((tg) => mine.has(tg.enemyId))).toHaveLength(0);
  }, 30000);

  it('돌진 뒤 스스로 기절하는 보스(타이탄 워커)도 벽을 넘지 않음', () => {
    const i = f.gate.bosses.findIndex((b) => b.sprite === 'titan_walker');
    const { world, ex } = setup(f.gate.every * (i + 1));
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    // 벽 쪽으로 긴 돌진을 시킴 (기절 2초 동안 이동 단계가 건너뛰어도)
    boss.x = A.width - boss.radius - 5;
    boss.pull = { vx: 2000, vy: 0, until: world.time + 0.3 };
    boss.stunnedUntil = world.time + 2;
    for (let k = 0; k < 30; k++) world.update(DT, { moveX: 0, moveY: 0 });
    expect(boss.x).toBeLessThanOrEqual(A.width - boss.radius + 1e-6);
  });

  it('체력 단계: 70%·35% 아래로 내려가면 단계 이벤트, 빨라지고 커지며 단계 전용 공격이 열림', () => {
    const i = f.gate.bosses.findIndex((b) => b.sprite === 'plasma_priest');
    const { world, ex } = setup(f.gate.every * (i + 1));
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    const size0 = boss.sizeScale ?? 1;
    const phases = f.gate.phases;
    boss.hp = boss.maxHp * (phases[0]!.at - 0.01);
    endPattern(world, boss.id);
    const evs = ex.update(world, DT);
    expect(evs).toContainEqual({ type: 'gatePhase', depth: ex.gate!.depth, index: 1, name: phases[0]!.name, steps: transitionAttacks('plasma_priest', 1).length });
    expect(boss.phase).toBe(1);
    expect(boss.speedScale).toBeCloseTo(phases[0]!.speedScale * (f.gate.speedScale ?? 1));
    // 공격 빈도 = 관문 번호의 기본 배율 × 단계 배율
    expect(boss.attackRate).toBeCloseTo(gateAttackRate(f, ex.gate!.depth) * phases[0]!.attackRate);
    expect(boss.sizeScale).toBeCloseTo(size0 * phases[0]!.sizeScale);
    // 정전(안전지대형, phases [1])은 2단계에서만 순번에 들어옴
    const attacks = sandboxConfig.threat.attacks[boss.type]!;
    const usable = (phase: number) => attacks.filter((a) => attackInPhase(a, phase) && !a.followOnly && a.opener === undefined).map((a) => a.id);
    expect(usable(0)).not.toContain('priest_blackout');
    expect(usable(boss.phase!)).toContain('priest_blackout');
    expect(usable(2)).not.toContain('priest_blackout');
    boss.hp = boss.maxHp * (phases[1]!.at - 0.01);
    endPattern(world, boss.id);
    expect(ex.update(world, DT).filter((e) => e.type === 'gatePhase')).toHaveLength(1);
    expect(boss.phase).toBe(2);
  });

  it('단계가 넘어가도 하던 패턴을 끊지 않음 (2026-12-24): 이어지는 발까지 끝난 뒤 대표기, 그동안 피해는 막히고 제한 시간은 멈춤', () => {
    const lock = f.gate.phaseLock;
    const all = [...f.gate.bosses, ...f.gate.rematch!];
    all.forEach((b, i) => {
      for (const a of enemyTypes[b.sprite]!.attacks.filter((x) => attackInPhase(x, 0) && !x.followOnly)) {
        const { world, ex } = setup(f.gate.every * (i + 1));
        const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
        expect(boss.type).toBe(b.sprite);
        endPattern(world, boss.id);
        world.forceAttack(boss, a);
        boss.hp = boss.hpFloor!;
        const left = ex.gate!.deadline - ex.state.time;
        let waited = 0;
        let lastBusy = 0;
        while (ex.gate!.phase === 0 && waited < 20) {
          world.player.hp = world.player.maxHp;
          world.update(DT, { moveX: 0, moveY: 0 });
          if (world.patternBusy(boss, false)) lastBusy = waited;
          const hp = boss.hp;
          world.dealDamage(boss, boss.maxHp, 'ultimate');
          expect(boss.hp).toBe(hp);
          // 기다리는 동안 다른 공격을 새로 시작하지 않음 (곁들임·후속은 그 공격의 일부)
          ex.update(world, DT);
          waited += DT;
        }
        expect(ex.gate!.phase, `${b.name} ${a.name}`).toBe(1);
        // 예고 시간은 다 채웠고, 끝난 뒤에는 오래 끌지 않음
        expect(waited, `${b.name} ${a.name}`).toBeGreaterThanOrEqual(Math.min(a.windup, 0.3));
        expect(waited - lastBusy, `${b.name} ${a.name}`).toBeLessThanOrEqual(lock.hazardWait + 3 * DT);
        expect(waited, `${b.name} ${a.name}`).toBeLessThan(9);
        expect(ex.gate!.deadline - ex.state.time, `${b.name} ${a.name}`).toBeGreaterThan(left - 3 * DT);
        expect(world.telegraphs.some((t) => t.enemyId === boss.id && t.attack.id === (world.phaseOpener(boss, 1)?.id ?? lock.attack))).toBe(true);
      }
    });
  }, 60000);

  it('보스마다 세 단계가 모두 다름: 단계마다 대표기가 있고 단계 순번 공격은 겹치지 않음 (2026-12-08 플레이 피드백: 단계 전환이 다 같아 식상함)', () => {
    const stages = f.gate.phases.length + 1;
    const openerNames = new Set<string>();
    const all = [...f.gate.bosses, ...f.gate.rematch!];
    for (const b of all) {
      const attacks = enemyTypes[b.sprite]!.attacks;
      const sets: string[][] = [];
      for (let p = 0; p < stages; p++) {
        const opener = attacks.filter((a) => a.opener === p);
        expect(opener, `${b.name} ${p}단계 대표기`).toHaveLength(1);
        openerNames.add(opener[0]!.name);
        const rot = attacks.filter((a) => attackInPhase(a, p) && !a.followOnly && a.opener === undefined).map((a) => a.id);
        expect(rot.length, `${b.name} ${p}단계 순번`).toBeGreaterThanOrEqual(2);
        sets.push(rot);
      }
      for (let p = 1; p < stages; p++) for (const id of sets[p]!) for (let q = 0; q < p; q++) expect(sets[q], `${b.name}: ${id}가 ${q}·${p}단계에 겹침`).not.toContain(id);
    }
    // 대표기 이름도 보스·단계마다 다름
    expect(openerNames.size).toBe(all.length * stages);
  });

  it('최종 방화벽은 전용 보스 (2026-12-13 재설계): 관문 보스들과 다른 적 종류, 자기 단계마다 대표기 하나 + 겹치지 않는 순번 공격 3개 이상, 노드 전개', () => {
    for (const fg of f.gate.finals ?? []) {
      expect(f.gate.bosses.map((b) => b.sprite)).not.toContain(fg.boss.sprite);
      const attacks = enemyTypes[fg.boss.sprite]!.attacks;
      const stages = (fg.phases ?? f.gate.phases).length + 1;
      expect(stages).toBeGreaterThan(f.gate.phases.length + 1);
      const seen = new Set<string>();
      for (let p = 0; p < stages; p++) {
        expect(attacks.filter((a) => a.opener === p), `${fg.name} ${p}단계 대표기`).toHaveLength(1);
        const rot = attacks.filter((a) => attackInPhase(a, p) && !a.followOnly && a.opener === undefined).map((a) => a.id);
        expect(rot.length, `${fg.name} ${p}단계 순번`).toBeGreaterThanOrEqual(3);
        for (const id of rot) expect(seen.has(id), `${id} 겹침`).toBe(false);
        for (const id of rot) seen.add(id);
      }
      // 이어지는 공격(followUp)은 모두 있는 공격이고, 소환하는 적 종류도 있음
      for (const a of attacks) {
        for (const id of [a.followUp, ...(a.followAny ?? [])]) if (id) expect(attacks.some((b) => b.id === id), a.id).toBe(true);
        if (a.summon) expect(enemyTypes[a.summon.type], a.id).toBeDefined();
      }
      // 기믹: 아이기스는 감시 노드 전개, 커널 게이트는 본모습(3·4단계)에서 오래 남는 회전 궤도
      if (!fg.unlock) expect(attacks.some((a) => a.summon)).toBe(true);
      else for (let p = enemyTypes[fg.boss.sprite]!.disguise!.untilPhase; p < stages; p++) expect(attacks.some((a) => a.phases?.includes(p) && a.rotateDeg && (a.persist ?? 0) >= 3), `${fg.name} ${p}단계 궤도`).toBe(true);
    }
  });

  it('보스 무적(단계 전환)은 궁극기까지 모두 막고, 단계 경계의 체력 잠금은 궁극기에도 걸림', () => {
    const { world, ex } = setup(f.gate.every);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    boss.invulnUntil = world.time + 5;
    const hp0 = boss.hp;
    world.dealDamage(boss, 100, 'hit');
    expect(boss.hp).toBe(hp0);
    world.dealDamage(boss, 100, 'ultimate');
    expect(boss.hp).toBe(hp0);
    boss.invulnUntil = undefined;
    world.dealDamage(boss, 100, 'ultimate');
    expect(boss.hp).toBe(hp0 - 100);
    world.dealDamage(boss, boss.maxHp * 10, 'ultimate');
    expect(boss.hp).toBeCloseTo(boss.hpFloor!);
  });

  // 화면에는 무적이라고 나오는데 피해가 들어가던 버그 (2026-12-25): 무적 시각이 다음 프레임 판정 시각과 같아 60프레임에서는 전부 통했음
  it.each([
    ['고른 60프레임', () => DT],
    ['들쭉날쭉한 프레임', (i: number) => [1 / 144, 1 / 60, 1 / 30, 1 / 45][i % 4]!],
  ] as const)('단계 전환이 시작돼서 끝날 때까지 보스 체력이 줄지 않고 궁극기도 못 씀 (%s)', (_n, dtOf) => {
    const { world, ex, c } = setup(f.gate.every * 3);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    world.player.invulnUntil = Infinity;
    world.dealDamage(boss, boss.maxHp * 10, 'test');
    const locked = boss.hp;
    let frames = 0;
    let began = false;
    for (let i = 0; i < 6000; i++) {
      const dt = dtOf(i);
      c.autoCast(world);
      if (began && boss.sequence) expect(c.tryUltimate(world, 0)).toBe(false);
      world.update(dt, { moveX: 0, moveY: 0 });
      c.tick(world, dt);
      // 이 프레임에 전환이 끝났으면 그 뒤의 피해는 정상
      if (began && !boss.sequence) break;
      expect(boss.hp).toBe(locked);
      ex.update(world, dt);
      world.drainDamageEvents();
      world.drainAttackImpacts();
      if (boss.sequence) began = true;
      if (began) frames++;
    }
    expect(began).toBe(true);
    expect(frames).toBeGreaterThan(60);
  });

  it('방화벽 시작 때 그 보스의 첫 단계 대표기를 예고', () => {
    const { world, ex } = setup(f.gate.every);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    expect(world.telegraphs.some((t) => t.enemyId === boss.id && t.attack.opener === 0)).toBe(true);
  });

  it('단계 잠금: 한 방이 아무리 커도 체력은 단계 경계에서 멈추고, 재구성 동안 무적으로 폭주 일격을 예고한 뒤 다시 깎임', () => {
    const { world, ex } = setup(f.gate.every * 3);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    const phases = f.gate.phases;
    // 공격 피해·빈도: 보스 배율, 관문 번호마다 빨라짐 (최대 max)
    expect(boss.damageScale).toBe(f.gate.bossDamage);
    expect(boss.hitCap).toBe(f.gate.hitCap);
    expect(gateAttackRate(f, f.gate.every)).toBe(f.gate.attackRate ?? 1);
    expect(gateAttackRate(f, f.gate.every * 3)).toBeCloseTo((f.gate.attackRate ?? 1) * (1 + 2 * f.gate.escalation.perGate));
    expect(gateAttackRate(f, f.gate.every * 1000)).toBeCloseTo((f.gate.attackRate ?? 1) * f.gate.escalation.max);
    // 궁극기급 한 방: 첫 단계 경계에서 멈춤
    world.dealDamage(boss, boss.maxHp * 10, 'test');
    expect(boss.alive).toBe(true);
    expect(boss.hp).toBeCloseTo(boss.maxHp * phases[0]!.at);
    endPattern(world, boss.id);
    const evs = ex.update(world, DT);
    expect(evs.some((e) => e.type === 'gatePhase')).toBe(true);
    // 재구성: 무적, 폭주 일격 예고
    const hp = boss.hp;
    world.dealDamage(boss, boss.maxHp, 'test');
    expect(boss.hp).toBe(hp);
    // 그 보스의 2단계 대표기 (보스마다 단계마다 다름, 없으면 공통 폭주 일격)
    const opener = world.phaseOpener(boss, 1)?.id ?? f.gate.phaseLock.attack;
    expect(world.telegraphs.some((t) => t.enemyId === boss.id && t.attack.id === opener)).toBe(true);
    // 재구성이 끝나면 다시 깎이고, 다음 단계 경계에서 또 멈춤
    delete boss.sequence;
    world.dealDamage(boss, boss.maxHp * 10, 'test');
    expect(boss.hp).toBeCloseTo(boss.maxHp * phases[1]!.at);
    endPattern(world, boss.id);
    ex.update(world, DT);
    delete boss.sequence;
    // 마지막 단계 뒤에는 잠금 없음
    expect(boss.hpFloor).toBeUndefined();
    world.dealDamage(boss, boss.maxHp * 10, 'test');
    expect(boss.alive).toBe(false);
  });
});

/**
 * 이동만으로 피할 수 있는지 (2026-12-09 플레이 피드백: 깊이 115 글리치 퀸 추적 글리치를 이동으로 못 피하고 구르기가 쿨이면 무조건 맞음).
 * 공격마다 가장 큰 크기(보스 = 그 공격이 나오는 단계의 크기, 잡몹·정예 = 정예 × 가장 큰 축척 크기)에서
 * 가장 나쁜 시작 자리(플레이어 자리에 떨어지는 공격은 한가운데, 보스 둘레 공격은 보스에 붙어 있음)부터 벗어나는 시간 + 반응 시간이
 * 쓸 수 있는 시간(예고, 추적이면 고정된 뒤 남은 시간) 안이어야 함. 추적은 이미 움직이는 중이라 반응 0.2초, 나머지 0.25초.
 */
describe('적 공격: 이동만으로 피할 수 있음', () => {
  const speed = sandboxConfig.player.speed;
  const pr = sandboxConfig.player.radius;
  const pad = pr * 0.5;
  const phaseSizes = [1, ...(f.gate.phases ?? []).map((p) => p.sizeScale)];
  // 최종 방화벽 전용 보스는 자기 단계 크기로
  const finalSizes = new Map((f.gate.finals ?? []).map((fg) => [fg.boss.sprite, [1, ...(fg.phases ?? f.gate.phases).map((p) => p.sizeScale)]]));
  const eliteSize = f.elites.sizeScale * Math.max(1, ...f.scales.map((s) => s.enemySize ?? 1));

  /** 벗어나는 데 드는 거리 (못 벗어나면 Infinity) */
  const escape = (a: (typeof enemyTypes)[string]['attacks'][number], s: number, selfR: number): number => {
    const r = (a.radius ?? 0) * s + pad;
    const near = selfR + pr; // 적에 붙어 있음
    if (a.shape === 'safe') return 160 - ((a.holeRadius ?? 50) - pad); // 가장 먼 빈 원
    if (a.shape === 'circle') {
      const v = a.volley;
      if (v?.pattern === 'checker') {
        const sp = v.spacing ?? 60;
        if (sp / Math.SQRT2 > r) return sp / Math.SQRT2; // 대각선 틈
        // 첫 물결은 옆 칸으로, 둘째 물결은 그 간격 안에 되돌아감
        return sp > r && (2 * r - sp) / speed + 0.1 <= v.interval ? r : Infinity;
      }
      if (a.anchor === 'player' || v) return r;
      return Math.max(0, r - (a.blink ? (a.blinkDistance ?? 80) : near));
    }
    if (a.shape === 'ring') {
      const inner = (a.inner ?? 0) * s - pad;
      const start = a.anchor === 'player' ? 0 : near;
      return start < inner ? 0 : Math.min(start - inner, r - start);
    }
    if (a.shape === 'cone') {
      const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
      return half >= Math.PI / 2 ? Math.max(0, r - near) : Math.min(Math.max(0, r - near), near * Math.sin(half) + pad);
    }
    const w = ((a.width ?? 0) * s) / 2 + pad;
    const n = Math.max(1, a.spokes ?? 1);
    return n > 1 && (a.anchor === 'player' || a.centered) ? w / Math.sin(((a.centered ? Math.PI : Math.PI * 2) / n) / 2) : w;
  };

  it('모든 적 공격 (보스 단계 크기·정예 크기 포함)', () => {
    const fails: string[] = [];
    for (const [type, t] of Object.entries(enemyTypes)) {
      for (const a of t.attacks) {
        let s: number;
        if (t.boss) {
          const sizes = finalSizes.get(type) ?? phaseSizes;
          const all = sizes.map((_, i) => i);
          let phases = a.phases ?? (a.opener !== undefined ? [a.opener] : undefined);
          // 이어지거나 곁들이는 공격은 그것을 부르는 공격들의 단계 (연쇄를 거슬러 올라감)
          const callers = (id: string, seen: string[] = []): number[] =>
            t.attacks
              .filter((b) => !seen.includes(b.id) && (b.followUp === id || b.followAny?.includes(id) || b.also?.includes(id) || b.alsoAny?.from.includes(id)))
              .flatMap((b) => b.phases ?? (b.opener !== undefined ? [b.opener] : b.followOnly ? callers(b.id, [...seen, id]) : all));
          if (!phases && a.followOnly) phases = callers(a.id);
          s = (t.size ?? 1) * Math.max(...(phases ?? all).map((p) => sizes[p] ?? 1));
        } else s = (t.size ?? 1) * eliteSize;
        const need = escape(a, s, (t.boss ? 30 : 14) * s) / speed + (a.track ? 0.2 : 0.25);
        const avail = a.track ?? a.windup;
        if (!(need <= avail + 1e-9)) fails.push(`${type}.${a.id}: 필요 ${need.toFixed(2)}초 > ${avail}초 (크기 ×${s.toFixed(2)})`);
      }
    }
    expect(fails).toEqual([]);
  });

  it('정예 특성 공격 (네트워크 변조로 열리는 특성 포함, 가장 큰 정예 크기)', () => {
    const fails: string[] = [];
    for (const affix of f.elites.affixes) {
      for (const id of affix.attacks ?? []) {
        const a = sandboxConfig.threat.specialAttacks[id];
        expect(a, id).toBeDefined();
        const need = escape(a!, eliteSize, 20 * eliteSize) / speed + (a!.track ? 0.2 : 0.25);
        const avail = a!.track ?? a!.windup;
        if (!(need <= avail + 1e-9)) fails.push(`${id}: 필요 ${need.toFixed(2)}초 > ${avail}초`);
      }
    }
    expect(fails).toEqual([]);
  });
});

/** 네트워크 변조 (data/expedition.json kernel.shifts): 리부트한 횟수만큼 세계가 바뀜 */
describe('네트워크 변조', () => {
  const gateAt = (shift: number, rng = () => 0.3) => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, 0, rng, { essences: [], accountMult: 1, ...(shift ? { shift } : {}) });
    ex.start(world);
    const evs = ex.jumpTo(world, f.gate.every);
    const c = new SkillController(data);
    c.setEvaluation(ex.evaluation);
    return { world, ex, c, start: evs.find((e) => e.type === 'gateStart') as Extract<ExpeditionEvent, { type: 'gateStart' }> };
  };

  it('리부트 전에는 그대로: 특성·호위 없음', () => {
    const { world, start } = gateAt(0);
    expect(start.affix).toBeUndefined();
    expect(world.aliveEnemies()).toHaveLength(1);
  });

  it('변조 1: 방화벽 보스가 정예 특성 하나 (리부트 3번 전에는 새 특성이 섞이지 않음)', () => {
    const base = f.elites.affixes.filter((a) => !a.shift);
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const { start } = gateAt(1, () => r);
      expect(start.affix).toBeDefined();
      expect(base).toContain(start.affix);
    }
    const late = new Set([0, 0.2, 0.4, 0.6, 0.8, 0.99].map((r) => gateAt(3, () => r).start.affix!.id));
    expect([...late].some((id) => f.elites.affixes.find((a) => a.id === id)!.shift)).toBe(true);
  });

  it('변조 2: 정예 호위가 함께 나오고, 방화벽이 끝나면 함께 사라짐', () => {
    const { world, ex, c, start } = gateAt(2);
    const n = f.kernel.shifts.find((s) => s.escorts)!.escorts!;
    expect(start.escorts).toBe(n);
    const bossId = ex.gate!.bossId;
    expect(world.aliveEnemies().filter((e) => e.elite && e.summonerId === bossId)).toHaveLength(n);
    let ended = false;
    for (let t = 0; t < f.gate.timeLimit + 1 && !ended; t += DT) ended = step(world, ex, c).some((e) => e.type === 'gateFail' || e.type === 'gateClear');
    expect(ended).toBe(true);
    expect(world.enemies.filter((e) => e.alive && e.summonerId === bossId)).toHaveLength(0);
  });
});

describe('추적 공격: 고정된 것을 보고 움직여도 피함 (실제 판정)', () => {
  /** 그림자 쌍검 3단계 크기(×1.2)로 표식 연쇄 4연속: 매번 고정 + 반응 0.2초 뒤에 옆으로 걸어 나감 */
  const run = (track: number) => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    world.enemyMovement = false;
    world.resetPlayerHealth();
    for (const e of world.enemies) e.alive = false;
    world.player.x = 400;
    world.player.y = 300;
    const queen = world.addEnemy({ name: 'q', hp: 1e12, radius: 28, stopDistance: 130, sprite: 'twin_shadow' }, 400, 120, { sizeScale: 1.2 });
    queen.nextAttackAt = Infinity;
    const trace = { ...enemyTypes.twin_shadow!.attacks.find((a) => a.id === 'shadow_chain')!, track };
    world.forceAttack(queen, trace);
    let dir = 1;
    let lastTarget = -1;
    for (let t = 0; t < 6; t += DT) {
      const tg = world.telegraphs.find((x) => x.attack.id === 'shadow_chain');
      if (tg && tg.id !== lastTarget) {
        lastTarget = tg.id;
        dir = -dir;
      }
      const go = tg && world.time >= tg.at - track + 0.2;
      world.update(DT, { moveX: go ? dir : 0, moveY: 0 });
      queen.nextAttackAt = Infinity;
    }
    return world.player.maxHp - world.player.hp;
  };

  it('지금 데이터는 4번 모두 피함, 예전 값(고정 0.3초 전)은 맞음', () => {
    expect(run(enemyTypes.twin_shadow!.attacks.find((a) => a.id === 'shadow_chain')!.track!)).toBe(0);
    expect(run(0.3)).toBeGreaterThan(0);
  });
});

describe('그로기 (2026-12-09 실력으로 넘는 벽): 단계 대표기를 맞지 않고 넘기면 보스가 기절하고 더 아프게 맞음', () => {
  const gr = f.gate.groggy;

  it('지켜보는 공격(forceAttack watch): 맞으면 dodged false, 범위 밖이면 true', () => {
    const burst = sandboxConfig.threat.specialAttacks[f.gate.phaseLock.attack]!;
    for (const far of [false, true]) {
      const { world, ex } = setup(f.gate.every);
      const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
      // 보스 곁(맞는 자리) 또는 경기장 반대쪽 끝(범위 밖)
      world.player.x = far ? (boss.x > A.width / 2 ? 20 : A.width - 20) : boss.x + boss.radius + world.player.radius + 2;
      world.player.y = boss.y;
      world.forceAttack(boss, burst, true);
      let res: { dodged: boolean }[] = [];
      for (let t = 0; t < burst.windup + 1 && res.length === 0; t += DT) {
        world.update(DT, { moveX: 0, moveY: 0 });
        res = world.drainAttackResults();
      }
      expect(res).toHaveLength(1);
      expect(res[0]!.dodged).toBe(far);
    }
  });

  it('예고를 피하는 자동 플레이: 첫 대표기 뒤 그로기 (기절 + 받는 피해 배수), seconds초 뒤 풀림', () => {
    const { world, ex, c } = setup(f.gate.every);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    boss.hp = boss.maxHp = 1e15;
    boss.hpFloor = undefined;
    let at = -1;
    for (let t = 0; t < 12 && at < 0; t += DT) if (step(world, ex, c).some((e) => e.type === 'groggy')) at = world.time;
    expect(at).toBeGreaterThan(0);
    expect(boss.damageTaken).toBe(gr.damageTaken);
    expect(boss.stunnedUntil!).toBeGreaterThan(world.time);
    for (let t = 0; t < gr.seconds + 0.2; t += DT) step(world, ex, c);
    expect(boss.damageTaken).toBe(1);
    expect(boss.stunnedUntil!).toBeLessThanOrEqual(world.time);
  });
  it('단계 회복 (2026-12-16 케르베로스): phaseHeal이 있는 최종 보스는 체력 단계가 넘어갈 때마다 잃은 체력의 그 비율을 회복, 없는 보스는 그대로', () => {
    const run = (depth: number, legacy?: { essences: string[]; accountMult: number }) => {
      const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
      const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, legacy ? 999 : depth, () => 0.5, legacy);
      ex.start(world);
      ex.jumpTo(world, depth);
      world.threats = false;
      const hit = (ratio: number) => {
        const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
        boss.invulnUntil = 0;
        world.dealDamage(boss, boss.maxHp * ratio, 'test');
        endPattern(world, boss.id);
        const evs = ex.update(world, DT);
        world.update(DT, { moveX: 0, moveY: 0 });
        return evs;
      };
      for (let i = 0; i < 50 && !ex.gate?.final; i++) hit(1);
      expect(ex.gate?.final).toBe(true);
      world.player.hp = world.player.maxHp * 0.2;
      const evs = hit(0.3);
      expect(evs.some((e) => e.type === 'gatePhase')).toBe(true);
      return world.player.hp / world.player.maxHp;
    };
    const cerberus = f.gate.finals!.find((x) => x.unlock)!;
    const aegis = f.gate.finals!.find((x) => x.upload)!;
    expect(cerberus.phaseHeal).toBeGreaterThan(0);
    expect(run(cerberus.after, { essences: f.mainSkills.slice(0, cerberus.requireGraduated!), accountMult: 1 })).toBeCloseTo(0.2 + 0.8 * cerberus.phaseHeal!);
    expect(aegis.phaseHeal ?? 0).toBe(0);
    expect(run(aegis.after)).toBeCloseTo(0.2);
  });

  it('보스 처치 회복: 방화벽 보스를 잡으면 잃은 체력 × gate.clearHeal을 회복 (가득이면 그대로)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ratio = f.gate.clearHeal ?? 0;
    expect(ratio).toBeGreaterThan(0);
    expect(world.healMissing(ratio)).toBe(0);
    world.player.hp = world.player.maxHp * 0.2;
    const gain = world.healMissing(ratio);
    expect(gain).toBeCloseTo(world.player.maxHp * 0.8 * ratio);
    expect(world.player.hp).toBeCloseTo(world.player.maxHp * (0.2 + 0.8 * ratio));
    expect(world.drainPlayerHeal()).toBeCloseTo(gain);
  });
  it('보스 재배치: 벽에 몰린 보스는 가운데 쪽으로 빠져나가고(구석에 박히지 않음), 주기마다 플레이어 둘레로 자리를 옮김', () => {
    const rp = f.gate.reposition!;
    // 스나이퍼(거리를 벌리는 보스)를 구석에 두고 플레이어가 바짝 붙어 계속 밀어붙임
    const depth = f.gate.every * (f.gate.bosses.findIndex((b) => b.sprite === 'railgun_sniper') + 1);
    const { world, ex } = setup(depth);
    const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
    world.threats = false;
    boss.x = boss.radius + 5;
    boss.y = boss.radius + 5;
    world.player.x = boss.x + 60;
    world.player.y = boss.y + 60;
    let stuck = 0;
    let worst = 0;
    let moved = 0;
    for (let t = 0; t < 12; t += DT) {
      const before = { x: boss.x, y: boss.y };
      // 플레이어는 보스 쪽으로 계속 걸어감
      const dx = boss.x - world.player.x;
      const dy = boss.y - world.player.y;
      const d = Math.hypot(dx, dy) || 1;
      world.update(DT, { moveX: dx / d, moveY: dy / d });
      moved += Math.hypot(boss.x - before.x, boss.y - before.y);
      const edge = Math.min(boss.x - boss.radius, A.width - boss.radius - boss.x, boss.y - boss.radius, A.height - boss.radius - boss.y);
      stuck = edge < rp.cornerMargin ? stuck + DT : 0;
      worst = Math.max(worst, stuck);
      expect(boss.x).toBeGreaterThanOrEqual(boss.radius - 0.01);
      expect(boss.x).toBeLessThanOrEqual(A.width - boss.radius + 0.01);
    }
    // 벽에 붙어 있는 시간은 빠져나가는 데 걸리는 시간 정도까지만
    expect(worst).toBeLessThan(rp.cornerSeconds + rp.seconds + 1.5);
    // 12초 동안 재배치만으로도 꽤 움직임 (수동적으로 서 있지 않음)
    expect(moved).toBeGreaterThan(400);
  });
  it('커널 게이트: 펌웨어를 다 모으고 아직 해금하지 못한 계정에만, 어느 스킬로든 그 깊이 보스 뒤에 이어 나오고, 잡으면 해금이 붙어 로그아웃할 때 계정에 기록', () => {
    const fg = f.gate.finals!.find((x) => x.unlock)!;
    const all = f.mainSkills.slice(0, fg.requireGraduated!);
    // 나오는 조건
    expect(finalGateDue(f, fg.after, 0, { essences: all.slice(1) })).toBeUndefined();
    expect(finalGateDue(f, fg.after, 999, { essences: all })).toBe(fg);
    expect(finalGateDue(f, fg.after, 0, { essences: all, unlocks: [fg.unlock!] })).toBeUndefined();
    // 스킬 최종 방화벽은 예전대로 그 스킬 기록으로
    const up = f.gate.finals!.find((x) => x.upload)!;
    expect(finalGateDue(f, up.after, up.after, {})).toBe(up);
    expect(finalGateDue(f, up.after, up.after + 1, {})).toBeUndefined();
    // 실제 판정: 그 깊이 보스를 잡으면 이어 나오고, 잡으면 해금
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, 999, () => 0.5, { essences: all, accountMult: 1 });
    ex.start(world);
    ex.jumpTo(world, fg.after);
    // 가만히 서서 맞아 쓰러지면 방화벽이 끊기므로 적 공격을 끔
    world.threats = false;
    const kill = () => {
      for (let i = 0; i < 4000 && ex.gate; i++) {
        const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
        const id = boss.id;
        boss.invulnUntil = 0;
        world.dealDamage(boss, boss.maxHp, 'test');
        const evs = ex.update(world, DT);
        world.update(DT, { moveX: 0, moveY: 0 });
        const clear = evs.find((e) => e.type === 'gateClear');
        if (clear) return { clear, id };
      }
      throw new Error('보스를 잡지 못함');
    };
    const first = kill();
    expect(first.clear).not.toHaveProperty('final');
    expect(ex.gate?.final).toBe(true);
    expect(world.enemies.find((e) => e.id === ex.gate!.bossId)!.type).toBe(fg.boss.sprite);
    expect(ex.state.depth).toBe(fg.after);
    const second = kill();
    expect(second.clear).toMatchObject({ final: true, unlock: fg.unlock });
    expect(ex.state.unlocks).toEqual([fg.unlock]);
    expect(ex.state.depth).toBe(fg.after + 1);
    // 로그아웃: 계정에 기록, 다음 출정에는 나오지 않음
    const meta0 = { ...newMeta(f), graduated: all };
    const meta1 = finishExpedition(f, meta0, ex.state).meta;
    expect(meta1.unlocks).toEqual([fg.unlock]);
    expect(finalGateDue(f, fg.after, 0, newExpedition(f, f.mainSkills[1]!, {}, 0, legacyOf(f, meta1)))).toBeUndefined();
    expect(sanitizeMeta(JSON.parse(JSON.stringify(meta1)), f, f.mainSkills).unlocks).toEqual([fg.unlock]);
    expect(sanitizeMeta({ ...meta1, unlocks: ['nope'] }, f, f.mainSkills).unlocks).toEqual([]);
  });
});

describe('보스 배치와 두 아이기스 (2026-12-24 사용자 요청)', () => {
  const outer = f.gate.finals!.find((x) => !x.upload && !x.unlock)!;
  const root = f.gate.finals!.find((x) => x.upload)!;

  it('깊이 5~50에 첫 만남 열 종, 55~100에 강화 열 종이 빠짐없이 한 번씩', () => {
    const at = (from: number, to: number) => Array.from({ length: (to - from) / f.gate.every + 1 }, (_, i) => gateBoss(f, from + i * f.gate.every).sprite);
    expect(at(5, 50)).toEqual(f.gate.bosses.map((b) => b.sprite));
    expect(at(55, 100)).toEqual(f.gate.rematch!.map((b) => b.sprite));
    expect(new Set([...at(5, 50), ...at(55, 100)]).size).toBe(20);
  });

  it('아이기스는 깊이 50과 100 뒤에 나오고, 100이 더 세고 더 많이 겹침', () => {
    expect([outer.after, root.after]).toEqual([50, 100]);
    const o = enemyTypes[outer.boss.sprite]!;
    const r = enemyTypes[root.boss.sprite]!;
    expect(o.sprite).toBe(r.sprite);
    expect(r.tint).toBeDefined();
    const overlaps = (t: typeof o) => t.attacks.filter((a) => a.also?.length).length;
    expect(overlaps(r)).toBeGreaterThan(overlaps(o) * 2);
    expect(root.damage).toBeGreaterThan(outer.damage);
    expect(root.timeScale!).toBeGreaterThan(outer.timeScale!);
    root.phases!.forEach((ph, i) => expect(ph.attackRate).toBeGreaterThan(outer.phases![i]!.attackRate));
  });

  const beat = (record: number, lose: number) => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, record, () => 0.5, { essences: [], accountMult: 1 });
    ex.start(world);
    ex.jumpTo(world, outer.after);
    world.threats = false;
    ex.integrity -= lose;
    const clears: Extract<ExpeditionEvent, { type: 'gateClear' }>[] = [];
    for (let i = 0; i < 60 && ex.gate; i++) {
      const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
      boss.invulnUntil = 0;
      world.dealDamage(boss, boss.maxHp, 'test');
      clears.push(...ex.update(world, DT).filter((e): e is (typeof clears)[0] => e.type === 'gateClear'));
      world.update(DT, { moveX: 0, moveY: 0 });
    }
    return { ex, clears };
  };

  it('깊이 50 보상: 처음 넘으면 무결성 회복과 코어 묶음, 이미 넘은 스킬에는 다시 나오지 않음', () => {
    const { ex, clears } = beat(outer.after, 2);
    expect(clears).toHaveLength(2);
    expect(clears[1]).toMatchObject({ final: true, restored: 2 });
    expect(ex.integrity).toBe(ex.integrityMax);
    expect(ex.state.depth).toBe(outer.after + 1);
    expect(ex.state.bossSoul!).toBeGreaterThanOrEqual(soulFor(f, outer.after) * outer.reward!.soul!);
    expect(beat(outer.after + 1, 0).clears).toHaveLength(1);
  });

  it('아이기스 프로토콜: 넘은 스킬에만 코어 없이 열리고, 켠 것만 출정 규칙을 바꾸며, 피해 배수는 주지 않음', () => {
    const id = f.mainSkills[0]!;
    const nodes = f.tree.filter((n) => n.rewardOf === outer.after);
    expect(nodes.length).toBeGreaterThanOrEqual(2);
    const at = (bestDepth: number) => ({ ...newMeta(f), skills: { [id]: { ...skillProgress(newMeta(f), id), bestDepth } } });
    for (const n of nodes) {
      expect(nodeBlock(f, at(outer.after), id, n.id)).toBe('reward');
      const on = buyNode(f, at(outer.after + 1), id, n.id)!;
      expect(treeOverrides(f, on.skills[id]!.tree)).toEqual(n.overrides);
      expect(n.modifiers ?? n.dirModifiers).toBeUndefined();
    }
    expect(treeOverrides(f, {})).toEqual([]);
    const shield = applyOverrides(f, treeOverrides(f, { aegis_shield: 1 }));
    expect(shield.gate.hitCap).toBeLessThan(f.gate.hitCap);
    expect(applyOverrides(f, treeOverrides(f, { aegis_trace: 1 })).gate.groggy.seconds).toBeGreaterThan(f.gate.groggy.seconds);
    expect(applyOverrides(f, treeOverrides(f, { aegis_seize: 1 })).elites.kiMult).toBeGreaterThan(f.elites.kiMult);
  });

  it('신규 보스의 남는 전선·잔향은 다음 공격이 시작되기 전에 사라짐', () => {
    for (const b of [...f.gate.bosses, ...f.gate.rematch!].filter((x) => /^(volt|bass)_/.test(x.sprite))) {
      expect(b.onePatternAtATime, b.sprite).toBe(true);
      const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
      const ex = new Expedition(data, f, laddersFile, f.mainSkills[0]!, {}, 0, 0, () => 0.5);
      ex.start(world);
      ex.jumpTo(world, f.gate.every * ([...f.gate.bosses, ...f.gate.rematch!].indexOf(b) + 1));
      expect(world.enemies.find((e) => e.id === ex.gate!.bossId)!.onePatternAtATime).toBe(true);
    }
  });
});

describe('보스 패턴 재설계 (2026-12-16): 일반 보스는 한 번에 한 패턴, 최종 보스만 겹침', () => {
  const boss = (type: string, id: string) => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: type }, 400, 150);
    e.nextAttackAt = Infinity;
    world.forceAttack(e, enemyTypes[type]!.attacks.find((a) => a.id === id)!);
    return world;
  };

  it('겹치는 패턴(also)은 최종 보스만 쓰고, 가리키는 공격이 모두 있음', () => {
    const finals = new Set((f.gate.finals ?? []).map((x) => x.boss.sprite));
    for (const [type, t] of Object.entries(enemyTypes)) {
      for (const a of t.attacks) {
        const with_ = [...(a.also ?? []), ...(a.alsoAny?.from ?? [])];
        if (!with_.length) continue;
        expect(finals.has(type), `${type}.${a.id}`).toBe(true);
        for (const id of with_) {
          const b = t.attacks.find((x) => x.id === id);
          expect(b, `${a.id} → ${id}`).toBeDefined();
          // 곁들이는 공격은 판정만: 순간이동·소환·돌진·반복·이어지는 공격 없음
          expect(b!.blink ?? b!.summon ?? b!.lunge ?? b!.repeat ?? b!.followUp ?? b!.followAny, id).toBeUndefined();
        }
      }
    }
    // 케르베로스는 셋이 겹치는 패턴이 있고 아이기스는 둘까지
    const most = (type: string) => Math.max(...enemyTypes[type]!.attacks.map((a) => 1 + (a.also?.length ?? 0) + (a.alsoAny?.count ?? 0)));
    expect(most('root_aegis')).toBe(2);
    expect(most('kernel_cerberus')).toBe(3);
  });

  it('케르베로스 (2026-12-25 사용자 요청): 1·2단계는 아이기스 강화형(셋이 겹침, 아이기스의 모습), 3·4단계는 고유 패턴만', () => {
    const type = enemyTypes.kernel_cerberus!;
    const attacks = type.attacks;
    const until = type.disguise!.untilPhase;
    expect(until).toBe(2);
    for (let p = 0; p < 4; p++) {
      expect(appearanceOf({ type: 'kernel_cerberus', phase: p }).type).toBe(p < until ? 'root_aegis' : 'kernel_cerberus');
      // 그 단계에서 나올 수 있는 모든 공격 (대표기·순번에서 곁들이고 이어지는 것까지)
      const seen = new Set<string>();
      const todo = attacks.filter((a) => a.opener === p || a.phases?.includes(p)).map((a) => a.id);
      while (todo.length) {
        const id = todo.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const a = attacks.find((x) => x.id === id)!;
        todo.push(...(a.also ?? []), ...(a.alsoAny?.from ?? []), ...(a.followAny ?? []), ...(a.followUp ? [a.followUp] : []));
      }
      for (const id of seen) expect(attacks.find((a) => a.id === id)!.name.startsWith('위조'), `${p + 1}단계 ${id}`).toBe(p < until);
      // 위조 단계의 순번 공격은 셋이 겹침 (화면 전체가 위험한 안전지대형만 예외)
      if (p < until) for (const a of attacks.filter((x) => x.phases?.includes(p) && x.shape !== 'safe')) expect(1 + (a.also?.length ?? 0) + (a.alsoAny?.count ?? 0), a.id).toBe(3);
    }
  });

  it('안전지대가 시간차로 바뀌는 격자 공격은 없음 (2026-12-23 플레이 피드백): checker는 거의 한꺼번에 깔리는 지뢰 배치에만', () => {
    for (const [type, t] of Object.entries(enemyTypes)) for (const a of t.attacks) if (a.volley?.pattern === 'checker') expect(a.hazardOnce && a.volley.interval <= 0.1, `${type}.${a.id}`).toBe(true);
  });

  it('한 대의 세기 (2026-12-23 플레이 피드백): 보스 공격 한 번은 최대 체력의 hitCap까지, 가득 찬 체력이면 적어도 네 번 맞아야 쓰러짐', () => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    world.enemyDamageScale = Math.max(...f.scales.map((x) => x.damageScale));
    for (const fg of f.gate.finals ?? []) {
      const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: fg.boss.sprite }, 400, 150, { damageScale: f.gate.bossDamage * (fg.damage ?? 1) });
      e.hitCap = f.gate.hitCap;
      for (const a of enemyTypes[fg.boss.sprite]!.attacks) {
        world.forceAttack(e, a);
        for (const t of world.telegraphs) expect(t.damage, a.id).toBeLessThanOrEqual(world.player.maxHp * f.gate.hitCap + 1e-9);
      }
    }
    expect(Math.ceil(1 / f.gate.hitCap)).toBeGreaterThanOrEqual(4);
  });

  it('케르베로스는 앞 패턴의 위험 지대가 모두 사라진 뒤에 다음 패턴을 시작 (2026-12-23 플레이 피드백)', () => {
    expect(f.gate.finals!.find((x) => x.unlock)!.onePatternAtATime).toBe(true);
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: 'kernel_cerberus' }, 400, 150);
    e.onePatternAtATime = true;
    e.attackRate = 3;
    let started = 0;
    let seen = 0;
    for (let phase = 0; phase < 4; phase++) {
      e.phase = phase;
      for (let t = 0; t < 40; t += DT) {
        world.player.invulnUntil = Infinity;
        const before = new Set(world.telegraphs.map((x) => x.id));
        const busy = world.hazards.some((h) => h.enemyId === e.id && h.until > world.time + DT);
        const chain = before.size > 0;
        world.update(DT, { moveX: 0, moveY: 0 });
        seen = Math.max(seen, world.hazards.length);
        if (!chain && world.telegraphs.some((x) => !before.has(x.id))) {
          started++;
          expect(busy).toBe(false);
        }
      }
    }
    expect(started).toBeGreaterThan(20);
    expect(seen).toBeGreaterThan(0);
  });

  it('also: 예고하는 순간 곁들이는 공격도 함께 예고됨', () => {
    const world = boss('kernel_cerberus', 'kern_a_quake');
    const ids = new Set(world.telegraphs.map((t) => t.attack.id));
    const { count, from } = enemyTypes.kernel_cerberus!.attacks.find((a) => a.id === 'kern_a_quake')!.alsoAny!;
    ids.delete('kern_a_quake');
    expect(ids.size).toBe(count);
    for (const id of ids) expect(from).toContain(id);
  });

  it('곁들이는 공격과 이어지는 공격은 매번 다르게 뽑힘 (2026-12-23 플레이 피드백: 예상되는 패턴만 반복)', () => {
    const also = new Set<string>();
    const next = new Set<string>();
    const base = enemyTypes.kernel_cerberus!.attacks.find((a) => a.id === 'kern_a_quake')!;
    for (let s = 1; s <= 30; s++) {
      const world = new World(sandboxConfig, 'single');
      world.reseed(s * 11);
      world.threats = true;
      for (const e of world.enemies) e.alive = false;
      const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: 'kernel_cerberus' }, 400, 150);
      e.nextAttackAt = Infinity;
      world.forceAttack(e, base);
      for (const t of world.telegraphs) if (t.attack.id !== base.id) also.add(t.attack.id);
      for (let t = 0; t < 6; t += DT) {
        world.player.invulnUntil = Infinity;
        e.nextAttackAt = Infinity;
        world.update(DT, { moveX: 0, moveY: 0 });
        for (const x of world.telegraphs) if (base.followAny!.includes(x.attack.id)) next.add(x.attack.id);
      }
    }
    expect([...also].sort()).toEqual([...base.alsoAny!.from].sort());
    expect([...next].sort()).toEqual([...base.followAny!].sort());
  });

  it('spokeDelay: 삼두 포효는 세 방향이 차례로 터짐', () => {
    const world = boss('kernel_cerberus', 'kern_howl');
    const at = world.telegraphs.filter((t) => t.attack.id === 'kern_howl').map((t) => t.at).sort((a, b) => a - b);
    expect(at).toHaveLength(3);
    expect(at[1]! - at[0]!).toBeCloseTo(0.35);
    expect(at[2]! - at[1]!).toBeCloseTo(0.35);
  });
});

describe('두 번째 바퀴 보스 (2026-12-23 플레이 피드백: 똑같은 보스를 체력만 늘려 다시 깨는 느낌)', () => {
  const n = f.gate.bosses.length;
  const lone = (type: string, seed = 1) => {
    const world = new World(sandboxConfig, 'single');
    world.reseed(seed);
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: type }, 400, 150);
    e.nextAttackAt = Infinity;
    return { world, e };
  };

  it('첫 바퀴는 그대로, 둘째 바퀴부터 같은 차례의 달라진 보스: 대표기가 모두 새 공격이고 공격의 절반 이상이 새것', () => {
    expect(f.gate.rematch).toHaveLength(n);
    for (let i = 0; i < n; i++) {
      const first = gateBoss(f, f.gate.every * (i + 1));
      const again = gateBoss(f, f.gate.every * (n + i + 1));
      expect(first.sprite).toBe(f.gate.bosses[i]!.sprite);
      expect(again.sprite).toBe(`${first.sprite}_re`);
      expect(again.shuffle).toBe(true);
      const old = new Set(enemyTypes[first.sprite]!.attacks.map((a) => a.id));
      const now = enemyTypes[again.sprite]!.attacks;
      expect(now.filter((a) => a.opener !== undefined && old.has(a.id))).toEqual([]);
      expect(now.filter((a) => !old.has(a.id)).length / now.length, again.name).toBeGreaterThanOrEqual(0.5);
      expect(enemyTypes[again.sprite]!.tint).toBeDefined();
    }
  });

  it('무작위 순서: 같은 공격이 잇달아 나오지 않고, 판마다 순서가 다름', () => {
    const order = (seed: number) => {
      const { world, e } = lone('kernel_cerberus', seed);
      e.nextAttackAt = 0;
      e.shuffle = true;
      e.onePatternAtATime = true;
      const base = enemyTypes.kernel_cerberus!.attacks.filter((a) => a.phases?.includes(0) && !a.followOnly).map((a) => a.id);
      const out: string[] = [];
      let live = new Set<number>();
      for (let t = 0; t < 60; t += DT) {
        world.player.invulnUntil = Infinity;
        world.update(DT, { moveX: 0, moveY: 0 });
        const fresh = world.telegraphs.filter((x) => !live.has(x.id) && base.includes(x.attack.id) && x.repeatsLeft === (x.attack.repeat ?? 1) - 1);
        if (fresh[0]) out.push(fresh[0].attack.id);
        live = new Set(world.telegraphs.map((x) => x.id));
      }
      return out;
    };
    const a = order(1);
    expect(a.length).toBeGreaterThan(8);
    for (let i = 1; i < a.length; i++) expect(a[i]).not.toBe(a[i - 1]);
    expect(new Set(a).size).toBeGreaterThanOrEqual(4);
    expect(order(2)).not.toEqual(a);
  });

  it('밀려오는 벽: 줄에 틈이 있고, 판정 뒤 공격 방향으로 흘러가 줄에 선 플레이어를 지나감', () => {
    const { world, e } = lone('swarm_operator_re');
    const a = enemyTypes.swarm_operator_re!.attacks.find((x) => x.id === 're_swarm_wall')!;
    world.player.x = 400;
    world.player.y = 450;
    world.forceAttack(e, a);
    const v = a.volley!;
    const xs = world.telegraphs.map((t) => t.x).sort((p, q) => p - q);
    const gaps = xs.slice(1).map((x, i) => x - xs[i]!);
    expect(Math.max(...gaps)).toBeCloseTo((v.spacing ?? 0) * (v.hole! + 1));
    // 틈은 걸어서 지나갈 만큼 넓음 (양쪽 원을 뺀 폭 > 플레이어 지름)
    expect((v.spacing ?? 0) * (v.hole! + 1) - 2 * a.radius!).toBeGreaterThan(2 * world.player.radius);
    world.player.invulnUntil = Infinity;
    while (!world.hazards.length) world.update(DT, { moveX: 0, moveY: 0 });
    const y0 = world.hazards[0]!.y;
    for (let t = 0; t < 1; t += DT) world.update(DT, { moveX: 0, moveY: 0 });
    expect(world.hazards[0]!.y - y0).toBeGreaterThan(a.drift! * 0.9);
  });
});

describe('몸에서 뻗어 도는 공격 (2026-12-25 플레이 피드백: 화염 회전문의 불길이 보스와 어긋나는 구간)', () => {
  const list = [...f.gate.bosses, ...f.gate.rematch!, ...f.gate.finals!.map((x) => x.boss)];
  const spins = list.flatMap((b) => enemyTypes[b.sprite]!.attacks.filter((a) => a.rotateDeg && a.persist && a.anchor === 'self').map((a) => [b.sprite, a.id, b, a] as const));

  it.each(spins)('%s %s: 도는 동안 보스가 그 자리에 섬', (_sprite, id, b, a) => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    world.player.x = 250;
    world.player.y = 300;
    const e = world.addEnemy({ ...b, name: 'b', hp: 1e12 }, 400, 300, { damageScale: 0.0001 });
    world.forceAttack(e, a);
    let worst = -1;
    for (let t = 0; t < a.windup + a.persist! + 0.5; t += DT) {
      e.nextAttackAt = Infinity;
      // 플레이어가 멀어지면 보스가 따라붙으려 하는 상황
      world.update(DT, { moveX: Math.cos(t), moveY: Math.sin(t) });
      for (const h of world.hazards) if (h.attack.id === id) worst = Math.max(worst, Math.hypot(h.x - e.x, h.y - e.y));
    }
    expect(worst).toBeGreaterThanOrEqual(0);
    expect(worst).toBeLessThan(e.radius / 4);
  });
});

describe('도약해서 내려찍는 공격 (2026-12-25 플레이 피드백: 던지지 말고 예고 자리로 뛰어 내려찍기)', () => {
  const setupJump = (id: string, at: { x: number; y: number }) => {
    const world = new World(sandboxConfig, 'single');
    world.threats = true;
    for (const e of world.enemies) e.alive = false;
    const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 130, sprite: 'heavy_crusher_re' }, 400, 150);
    e.nextAttackAt = Infinity;
    Object.assign(world.player, at);
    const a = enemyTypes.heavy_crusher_re!.attacks.find((x) => x.id === id)!;
    world.forceAttack(e, a);
    return { world, e, a, t: world.telegraphs[0]! };
  };
  const jumps = enemyTypes.heavy_crusher_re!.attacks.filter((a) => a.jump);

  it('떨어진 자리를 치는 크러셔의 공격은 모두 도약이다', () => {
    expect(jumps.length).toBeGreaterThan(0);
    for (const type of ['heavy_crusher', 'heavy_crusher_re']) for (const a of enemyTypes[type]!.attacks) expect(!!a.jump, a.id).toBe(a.anchor === 'player');
    for (const a of jumps) expect(a.jump!, a.id).toBeLessThan(a.windup);
  });

  it.each(jumps.map((a) => a.id))('%s: 뛰기 전에는 제자리, 판정 순간에 예고 자리에 내려앉고, 플레이어를 떠밀지 않는다', (id) => {
    for (const walk of [0, 1]) {
      const { world, e, a, t } = setupJump(id, { x: 520, y: 300 });
      let peak = 0;
      while (world.telegraphs.includes(t)) {
        const p = { x: world.player.x, y: world.player.y };
        world.update(DT, { moveX: walk, moveY: 0 });
        if (world.time < t.at - a.jump!) expect([e.x, e.y]).toEqual([400, 150]);
        if (!walk) expect([world.player.x, world.player.y]).toEqual([p.x, p.y]);
        peak = Math.max(peak, jumpHeight(e, world.time));
      }
      expect(peak).toBeGreaterThan(40);
      expect(jumpHeight(e, world.time)).toBe(0);
      // 이어지는 도약이 있으면 아직 뛰기 전
      if (e.travel?.jump) expect(e.travel.start).toBeGreaterThan(world.time);
      expect(Math.hypot(e.x - t.x, e.y - t.y)).toBeLessThanOrEqual(e.radius + world.player.radius + 1);
      expect(Math.hypot(e.x - world.player.x, e.y - world.player.y)).toBeGreaterThanOrEqual(e.radius + world.player.radius - 1);
      // 비켜섰으면 예고 한가운데로
      if (walk) expect(Math.hypot(e.x - t.x, e.y - t.y)).toBeLessThan(5);
    }
  });

  it('뛰기 전에 예고가 끊기면 뛰지 않는다', () => {
    const { world, e } = setupJump('re_crusher_epi', { x: 520, y: 300 });
    world.update(DT, { moveX: 0, moveY: 0 });
    world.cancelTelegraphs(e.id);
    expect(e.travel).toBeUndefined();
  });
});
