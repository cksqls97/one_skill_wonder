import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { longestGap, novelMoments, simulateCampaign, simulateLegacy, type RunTrace } from '../src/core/expedition/pacing';
import {
  buy,
  buyBlock,
  buyMax,
  checkpointDepth,
  finalGate,
  graduateDepth,
  comboKiMult,
  costFor,
  fusionModifiers,
  fusionShare,
  fusionShares,
  fusionVersion,
  curveValue,
  expeditionModifiers,
  formLine,
  gateTimeLimit,
  nextMilestone,
  stepDef,
  treeKiMult,
  evaluateExpedition,
  evaluateSetup,
  formStep,
  gateBoss,
  gateBossHp,
  isGateDepth,
  kiPerKill,
  lineCost,
  mobBaseHp,
  newExpedition,
  scaleAt,
  soulBonus,
  earnsTrophy,
  integrityMax,
  soulFor,
  trophySeconds,
  type Dir,
  type ExpeditionState,
} from '../src/core/expedition/state';
import {
  activeChoice,
  automationActive,
  buyNode,
  doubleUnlocked,
  finishExpedition,
  fusionSlotCount,
  graduate,
  graduateBlock,
  legacyOf,
  META_VERSION,
  newMeta,
  nodeCost,
  sanitizeMeta,
  setFusionDouble,
  setFusionSlot,
  skillProgress,
  toggleAutomation,
  type MetaState,
} from '../src/core/meta/meta';
import { sandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { Expedition, type ExpeditionEvent } from '../src/game/sim/expedition';
import { dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';

/** v2 출정·검혼 (data/expedition.json, data/ladders.json) */
const data = loadGameData(rawGameData);
const MAIN = 'skill_sword_wave';
const DT = 1 / 60;
const rich = (s: ExpeditionState): ExpeditionState => ({ ...s, ki: 1e30 });
const start = () => rich(newExpedition(f, MAIN, {}, 0));
const mainSkill = (s: ExpeditionState, tree = {}) => evaluateExpedition(data, f, laddersFile, s, tree).skills.find((x) => x.skillId === MAIN)!;
const formA = f.lines.find((l) => l.form === 'a')!;
const formB = f.lines.find((l) => l.form === 'b')!;
const blade = f.lines.find((l) => l.id === 'blade')!;
const rapid = f.lines.find((l) => l.id === 'rapid')!;
const steps = f.forms.steps;

describe('구매 라인', () => {
  it('비용은 지수로 오르고, 사면 기가 줄고 개수가 늚', () => {
    expect(lineCost(blade, 41) / lineCost(blade, 40)).toBeCloseTo(blade.cost.growth, 2);
    const s0 = { ...newExpedition(f, MAIN, {}, 0), ki: lineCost(blade, 0) };
    const s1 = buy(f, s0, {}, 'blade')!;
    expect(s1.counts.blade).toBe(1);
    expect(s1.ki).toBe(0);
    expect(buyBlock(f, s1, {}, 'blade')).toBe('ki');
  });

  it('라인 안의 %는 더하고 마일스톤 배수는 곱함 (날 10개 = 피해 × (1 + 1.0) × 2)', () => {
    const base = mainSkill(start()).stats.damage;
    let s = start();
    for (let i = 0; i < blade.milestones!.counts[0]!; i++) s = buy(f, s, {}, 'blade')!;
    const per = blade.perBuy[0]!.kind === 'stat' ? blade.perBuy[0]!.value : 0;
    const mult = blade.milestones!.modifiers[0]!.kind === 'stat' ? blade.milestones!.modifiers[0]!.value : 1;
    expect(mainSkill(s).stats.damage / base).toBeCloseTo((1 + per * blade.milestones!.counts[0]!) * mult);
  });

  it('최대 개수가 있는 라인(연사)은 그 개수에서 멈춤', () => {
    const { state, bought } = buyMax(f, start(), {}, 'rapid');
    expect(bought).toBe(rapid.maxCount);
    expect(buyBlock(f, state, {}, 'rapid')).toBe('max');
    // 연사 최대면 쿨타임이 시전 시간보다 짧아 쉬지 않고 씀
    const s = mainSkill(state).stats;
    expect(s.cooldown).toBeLessThan(s.castTime);
  });
});

describe('형태 사다리 (결투 진화·소탕 진화, 형태는 저절로 바뀜)', () => {
  const evolve = (line: typeof formA, n: number, dir: 'a' | 'b', s = start()) => ({ ...s, dir, counts: { ...s.counts, [line.id]: n } });

  it('진화 라인마다 1단계 개수에 닿으면 그 형태가 켜짐: 소탕 = 유도 분열(다수), 결투 = 집속(주 대상 집중)', () => {
    const b = evolve(formB, steps[0]!.count, 'b');
    const a = evolve(formA, steps[0]!.count, 'a');
    expect(formStep(f, b, {})).toBe(1);
    expect(mainSkill(b).behaviors.map((x) => x.type)).toEqual(['split']);
    expect(mainSkill(a).behaviors.map((x) => x.type)).toEqual(['focus_strike']);
    // 형태는 평가 결과에 담겨 이펙트 변형·자동 조준·손 조작이 봄
    expect(evaluateExpedition(data, f, laddersFile, a, {}).weapon).toEqual({ skillId: MAIN, dir: 'a' });
  });

  it('진화 라인은 그 형태일 때만 효과가 있음 (소탕 진화를 사도 관문의 결투 형태는 그대로)', () => {
    const s = evolve(formB, steps[1]!.count, 'b');
    expect(formStep(f, s, {}, 'b')).toBe(2);
    expect(formStep(f, s, {}, 'a')).toBe(0);
    const inGate = { ...s, dir: 'a' as const };
    expect(mainSkill(inGate).behaviors).toHaveLength(0);
    expect(mainSkill(inGate).stats.damage).toBeCloseTo(mainSkill({ ...start(), dir: 'a' }).stats.damage);
  });

  it('각성 형태(3단계)는 검혼 트리로 해금해야 열리고, 그 전에는 진화 라인이 그 개수 바로 앞에서 멈춤', () => {
    const lock = steps[2]!;
    let s: ExpeditionState = evolve(formB, lock.count - 1, 'b');
    expect(buyBlock(f, s, {}, formB.id)).toBe('locked');
    const tree = { [lock.unlock!]: 1 };
    s = buy(f, s, tree, formB.id)!;
    expect(formStep(f, s, tree)).toBe(3);
    expect(mainSkill(s, tree).behaviors.map((x) => x.type)).toContain('return_strike');
  });

  it('형태 단계마다 주력 피해 배수가 곱해짐 (큰 순간)', () => {
    const one = evolve(formA, steps[0]!.count, 'a');
    const two = evolve(formA, steps[1]!.count, 'a');
    const r = mainSkill(two).stats.damage / mainSkill(one).stats.damage;
    const perBuy = formA.perBuy[0]!.kind === 'stat' ? formA.perBuy[0]!.value : 0;
    const expected = ((1 + perBuy * steps[1]!.count) / (1 + perBuy * steps[0]!.count)) * steps[1]!.mult;
    expect(r).toBeCloseTo(expected);
  });
});

describe('깊이·관문·축척·검혼', () => {
  it('관문은 every 깊이마다, 보스 체력 = 잡몹 기준 × hpScale × 곡선, 쓰러지면 직전 관문 다음 깊이', () => {
    const every = f.gate.every;
    expect(isGateDepth(f, every)).toBe(true);
    expect(isGateDepth(f, every + 1)).toBe(false);
    expect(gateBossHp(f, every)).toBeCloseTo(mobBaseHp(f, every) * f.gate.hpScale * f.gate.curve[0]!);
    expect(checkpointDepth(f, every * 2 + 3)).toBe(every * 2 + 1);
    expect(checkpointDepth(f, 3)).toBe(1);
  });

  it('축척: 거리부터 카메라가 물러나고 판정 범위가 같은 비율로 커짐 (카메라 × 범위 ≈ 1)', () => {
    const street = f.scales[1]!;
    expect(scaleAt(f, street.fromDepth - 1).id).toBe(f.scales[0]!.id);
    expect(scaleAt(f, street.fromDepth).id).toBe(street.id);
    expect(street.camera * street.range).toBeCloseTo(1, 1);
    const near = mainSkill({ ...start(), depth: street.fromDepth - 1 }).stats.areaScale;
    const far = mainSkill({ ...start(), depth: street.fromDepth }).stats.areaScale;
    expect(far / near).toBeCloseTo(street.range);
  });

  it('검혼: minDepth 아래는 0, 깊을수록 지수로 늘고, 누적 보너스는 (1 + 번 검혼 × bonusPerSoul)^bonusPower', () => {
    expect(soulFor(f, f.soul.minDepth - 1)).toBe(0);
    expect(soulFor(f, f.soul.minDepth + 10)).toBeGreaterThan(soulFor(f, f.soul.minDepth));
    expect(soulBonus(f, 100)).toBeCloseTo((1 + f.soul.bonusPerSoul * 100) ** f.soul.bonusPower);
    const base = mainSkill(start()).stats.damage;
    const s = evaluateExpedition(data, f, laddersFile, start(), {}, 100).skills.find((x) => x.skillId === MAIN)!.stats.damage;
    expect(s / base).toBeCloseTo(soulBonus(f, 100));
  });

  it('출발 노드: 시작 기, 지름길 = 최고 기록 절반 깊이(관문 다음)에서 시작', () => {
    const startKi = f.tree.find((n) => n.startKi)!;
    const shortcut = f.tree.find((n) => n.startDepthRatio)!;
    const s = newExpedition(f, MAIN, { [startKi.id]: 2, [shortcut.id]: 1 }, 40);
    expect(s.ki).toBe(startKi.startKi![1]);
    expect(s.depth).toBe(checkpointDepth(f, Math.floor(40 * shortcut.startDepthRatio!) + 1));
  });
});

describe('영구 진행 (검혼·트리·자동화)', () => {
  it('귀환: 이번 출정 최고 깊이로 검혼, 최고 기록·출정 수, 깊이 조건 자동화 해금', () => {
    const auto = f.automation[0]!;
    const state = { ...start(), maxDepth: auto.depth };
    const { meta, summary } = finishExpedition(f, newMeta(f), state);
    const p = skillProgress(meta, MAIN);
    expect(summary.soul).toBe(soulFor(f, auto.depth));
    expect(p.soul).toBe(summary.soul);
    expect(p.soulEarned).toBe(summary.soul);
    expect(p.bestDepth).toBe(auto.depth);
    expect(p.runs).toBe(1);
    expect(meta.automation).toContain(auto.id);
    // 해금돼도 꺼진 채로 시작 (사람이 켬, 2026-12-07 플레이 피드백)
    expect(automationActive(meta, auto.id)).toBe(false);
    expect(automationActive(toggleAutomation(meta, auto.id), auto.id)).toBe(true);
    expect(summary.record).toBe(true);
    expect(meta.lastRun).toEqual(summary);
  });

  it('검혼은 스킬마다 따로 쓰고, 트리 노드 비용은 레벨마다 오르며, 모자라거나 최대면 못 삼', () => {
    const node = f.tree.find((n) => n.maxLevel > 1)!;
    const cost = nodeCost(node, 0);
    let meta = newMeta(f);
    meta = { ...meta, skills: { [MAIN]: { ...skillProgress(meta, MAIN), soul: cost } } };
    expect(buyNode(f, meta, 'skill_whirlwind', node.id)).toBeNull();
    const after = buyNode(f, meta, MAIN, node.id)!;
    expect(skillProgress(after, MAIN).tree[node.id]).toBe(1);
    expect(skillProgress(after, MAIN).soul).toBe(0);
    expect(nodeCost(node, 1)).toBeGreaterThanOrEqual(cost);
  });

  it('저장 정리: 모르는 스킬·노드·자동화는 버리고, 레벨은 최대를 넘지 않음', () => {
    const node = f.tree[0]!;
    const m = sanitizeMeta({ skills: { [MAIN]: { soul: 5, tree: { [node.id]: 99, nope: 1 } }, skill_nope: { soul: 1 } }, automation: ['nope', f.automation[0]!.id], current: 'skill_nope' }, f, data.raw.classDef.skills);
    expect(Object.keys(m.skills)).toEqual([MAIN]);
    expect(m.skills[MAIN]!.tree).toEqual({ [node.id]: node.maxLevel });
    expect(m.automation).toEqual([f.automation[0]!.id]);
    expect(m.current).toBe(f.mainSkills[0]);
  });

  it('양자택일(프로토콜): 묶음을 처음 열 때만 검혼을 내고, 그 뒤로는 무료로 바꾸며 하나만 켜짐', () => {
    const groups = [...new Set(f.tree.flatMap((n) => (n.exclusive ? [n.exclusive] : [])))];
    expect(groups.length).toBeGreaterThanOrEqual(2);
    for (const gid of groups) {
      const [first, second] = f.tree.filter((n) => n.exclusive === gid) as [(typeof f.tree)[0], (typeof f.tree)[0]];
      const cost = nodeCost(first, 0);
      let meta = newMeta(f);
      expect(buyNode(f, meta, MAIN, first.id)).toBeNull();
      // 특별 보스 보상 묶음은 그 보스를 넘은 스킬에만 열림 (코어 없이)
      const bestDepth = first.rewardOf !== undefined ? first.rewardOf + 1 : 0;
      meta = { ...meta, skills: { [MAIN]: { ...skillProgress(meta, MAIN), soul: cost, bestDepth } } };
      meta = buyNode(f, meta, MAIN, first.id)!;
      expect(skillProgress(meta, MAIN).soul).toBe(0);
      expect(activeChoice(f, meta, MAIN, second)?.id).toBe(first.id);
      // 켜진 노드는 다시 못 사고, 다른 쪽은 검혼 0으로도 바꿈
      expect(buyNode(f, meta, MAIN, first.id)).toBeNull();
      meta = buyNode(f, meta, MAIN, second.id)!;
      expect(skillProgress(meta, MAIN).soul).toBe(0);
      expect(skillProgress(meta, MAIN).tree).toMatchObject({ [first.id]: 0, [second.id]: 1 });
      // 저장이 어긋나 둘 다 켜져 있으면 하나만 남김
      const fixed = sanitizeMeta({ version: META_VERSION, skills: { [MAIN]: { tree: { [first.id]: 1, [second.id]: 1 } } } }, f, data.raw.classDef.skills);
      expect(f.tree.filter((n) => n.exclusive === gid && (fixed.skills[MAIN]!.tree[n.id] ?? 0) > 0)).toHaveLength(1);
    }
  });

  it('프로토콜 효과: 무결성 최대치, 결투 전리품 기준 시간, 결투 형태 피해', () => {
    const up = f.tree.find((n) => (n.integrity ?? 0) > 0)!;
    const down = f.tree.find((n) => (n.integrity ?? 0) < 0)!;
    expect(integrityMax(f, {})).toBe(f.integrity.max);
    expect(integrityMax(f, { [up.id]: 1 })).toBe(f.integrity.max + up.integrity!);
    expect(integrityMax(f, { [down.id]: 1 })).toBe(f.integrity.max + down.integrity!);
    expect(integrityMax(f, { [down.id]: 1 })).toBeGreaterThanOrEqual(1);
    const hunt = f.tree.find((n) => n.trophyWithin)!;
    const base = trophySeconds(f, {});
    expect(base).toBeCloseTo(f.gate.timeLimit * f.directions.a.trophy!.within);
    expect(trophySeconds(f, { [hunt.id]: 1 })).toBeCloseTo(f.gate.timeLimit * (f.directions.a.trophy!.within + hunt.trophyWithin!));
    expect(earnsTrophy(f, 'a', base + 1, {})).toBe(false);
    expect(earnsTrophy(f, 'a', base + 1, { [hunt.id]: 1 })).toBe(true);
    // 결투 형태에만 붙는 노드는 소탕 형태 수치를 바꾸지 않음
    const duelOnly = f.tree.find((n) => n.exclusive && n.dirModifiers?.a && !n.dirModifiers.b)!;
    const dmg = (dir: Dir, tree = {}) => mainSkill({ ...start(), dir }, tree).stats.damage;
    expect(dmg('a', { [duelOnly.id]: 1 })).toBeGreaterThan(dmg('a') * 1.05);
    expect(dmg('b', { [duelOnly.id]: 1 })).toBeCloseTo(dmg('b'));
  });

  it('잃은 무결성 하나마다 귀환 검혼이 soulLoss만큼 줄고, 모두 잃어도 0이 되지 않음', () => {
    const depth = 60;
    expect(soulFor(f, depth, 1)).toBeLessThan(soulFor(f, depth));
    expect(soulFor(f, depth, 1)).toBe(Math.floor(f.soul.base * Math.pow(f.soul.growth, depth - f.soul.minDepth) * (1 - f.integrity.soulLoss)));
    expect(soulFor(f, depth, 2)).toBeLessThan(soulFor(f, depth, 1));
    const worst = Math.max(...f.tree.map((n) => integrityMax(f, { [n.id]: 1 })));
    expect(soulFor(f, depth, worst)).toBeGreaterThan(0);
    const { meta, summary } = finishExpedition(f, newMeta(f), { ...start(), maxDepth: depth }, 2);
    expect(summary.soul).toBe(soulFor(f, depth, 2));
    expect(summary.integrityLost).toBe(2);
    expect(skillProgress(meta, MAIN).soulEarned).toBe(summary.soul);
  });

  it('저장 버전 1(자동화가 해금과 함께 저절로 켜졌던 저장)은 한 번 꺼짐, 버전 2부터는 켜고 끈 그대로', () => {
    const id = f.automation[0]!.id;
    const v1 = sanitizeMeta({ version: 1, automation: [id], automationOn: [id] }, f, data.raw.classDef.skills);
    expect(v1.automation).toEqual([id]);
    expect(automationActive(v1, id)).toBe(false);
    const v2 = sanitizeMeta({ version: META_VERSION, automation: [id], automationOn: [id] }, f, data.raw.classDef.skills);
    expect(automationActive(v2, id)).toBe(true);
  });
});

describe('출정 한 판 (sim)', () => {
  /** 살아 있는 적을 모두 쓰러뜨림 */
  const killAll = (world: World) => {
    // 단계 잠금·무적을 풀고 바로 쓰러뜨림
    for (const e of world.enemies)
      if (e.alive) {
        e.hpFloor = undefined;
        e.invulnUntil = undefined;
        world.dealDamage(e, e.hp + 1, 'test');
      }
  };
  const setup = () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, MAIN, {}, 0, 0, () => 0.5);
    const events: ExpeditionEvent[] = [...ex.start(world)];
    return { world, ex, events };
  };

  it('시작하면 무리가 나오고, 처치마다 기와 처치 수, 처치 목표를 채우면 다음 깊이', () => {
    const { world, ex } = setup();
    expect(world.aliveEnemies().length).toBeGreaterThan(0);
    expect(world.threats).toBe(true);
    const events: ExpeditionEvent[] = [];
    for (let i = 0; i < 200 && ex.state.depth === 1; i++) {
      killAll(world);
      world.update(DT, { moveX: 0, moveY: 0 });
      events.push(...ex.update(world, 1));
    }
    expect(ex.state.depth).toBe(2);
    expect(ex.state.ki).toBeGreaterThan(0);
    expect(events.filter((e) => e.type === 'kill').length).toBeGreaterThanOrEqual(f.depth.killsPerDepth);
    expect(events).toContainEqual({ type: 'depth', depth: 2, record: true });
  });

  it('정예 무리: 가중 처치 everyKills마다 같은 특성의 정예가 나오고, 하나가 잡몹 killWeight마리 몫 (체력·처치 수·기)', () => {
    const { world, ex } = setup();
    const el = f.elites;
    ex.jumpTo(world, el.fromDepth);
    const events: ExpeditionEvent[] = [];
    // 정예가 아닌 잡몹만 쓰러뜨려 정예 무리가 나오게
    for (let i = 0; i < 200 && !events.some((e) => e.type === 'elitePack'); i++) {
      for (const e of world.enemies) if (e.alive && !e.elite) world.dealDamage(e, e.hp + 1, 'test');
      world.update(DT, { moveX: 0, moveY: 0 });
      events.push(...ex.update(world, DT));
    }
    const pack = events.find((e) => e.type === 'elitePack');
    expect(pack).toBeDefined();
    const elites = world.aliveEnemies().filter((e) => e.elite);
    const scale = ex.scale();
    const depth = ex.state.depth;
    expect(elites).toHaveLength(scale.pack.elites);
    // 같은 종류·같은 특성, 체력은 그 깊이 잡몹의 hpScale배, 공격 피해 배율, 특성 공격이 덧붙음
    expect(new Set(elites.map((e) => e.type)).size).toBe(1);
    const mob = scale.mobs.find((m) => m.sprite === elites[0]!.type)!;
    expect(elites[0]!.maxHp).toBeCloseTo(mobBaseHp(f, depth) * mob.hpScale * el.hpScale);
    expect(elites[0]!.damageScale).toBe(el.damageScale);
    if (pack?.type === 'elitePack') {
      expect(elites.every((e) => e.eliteName === pack.affix.name)).toBe(true);
      expect((elites[0]!.extraAttacks ?? []).map((a) => a.id)).toEqual(pack.affix.attacks ?? []);
    }
    // 정예 하나 = 깊이 처치 killWeight, 기 killWeight × kiMult마리 몫
    const kills0 = ex.state.kills;
    world.dealDamage(elites[0]!, elites[0]!.hp + 1, 'test');
    world.update(DT, { moveX: 0, moveY: 0 });
    const kill = ex.update(world, DT).find((e) => e.type === 'kill');
    expect(kill?.type === 'kill' && kill.elite && kill.weight).toBe(el.killWeight);
    expect(ex.state.kills - kills0).toBe(el.killWeight);
    if (kill?.type === 'kill') expect(kill.ki).toBeCloseTo(kiPerKill(f, depth) * comboKiMult(f, 'b', kill.combo) * el.killWeight * el.kiMult);
    // 앞 정예가 남아 있으면 다음 정예 무리는 나오지 않음
    ex.eliteKills = el.everyKills;
    expect(ex.update(world, DT).some((e) => e.type === 'elitePack')).toBe(false);
  });

  it('정예는 잡몹 동시 공격 수에 묶이지 않음 (거리 축척: 정예 3마리)', () => {
    const { world, ex } = setup();
    const street = f.scales[1]!;
    ex.jumpTo(world, street.fromDepth + 1);
    ex.eliteKills = f.elites.everyKills;
    // 단계 잠금·무적을 풀고 바로 쓰러뜨림
    for (const e of world.enemies)
      if (e.alive) {
        e.hpFloor = undefined;
        e.invulnUntil = undefined;
        world.dealDamage(e, e.hp + 1, 'test');
      }
    ex.update(world, DT);
    world.update(DT, { moveX: 0, moveY: 0 });
    ex.update(world, DT);
    const elites = world.aliveEnemies().filter((e) => e.elite);
    expect(elites.length).toBeGreaterThan(sandboxConfig.threat.maxMobAttackers);
    // 모두 바로 곁에, 공격할 수 있는 상태로
    for (const e of elites) {
      e.x = world.player.x + 30;
      e.y = world.player.y;
      e.nextAttackAt = 0;
    }
    world.update(DT, { moveX: 0, moveY: 0 });
    const attacking = new Set(world.telegraphs.map((t) => t.enemyId));
    expect(elites.filter((e) => attacking.has(e.id)).length).toBe(elites.length);
  });

  it('관문: 보스가 나오고, 제한 시간을 넘기면 실패 → 앞 깊이에서 기를 모으다 다시 도전, 잡으면 다음 깊이', () => {
    const { world, ex } = setup();
    const gate = f.gate.every;
    const evs = ex.jumpTo(world, gate);
    expect(evs.some((e) => e.type === 'gateStart')).toBe(true);
    expect(world.enemies.filter((e) => e.alive && e.kind === 'boss')).toHaveLength(1);
    const fail = ex.update(world, f.gate.timeLimit + 0.1);
    expect(fail).toContainEqual({ type: 'gateFail', depth: gate });
    expect(ex.gateReady).toBe(gate);
    expect(ex.state.depth).toBe(gate - 1);
    expect(ex.retryGate(world).some((e) => e.type === 'gateStart')).toBe(true);
    killAll(world);
    const clear = ex.update(world, 1);
    expect(clear.some((e) => e.type === 'gateClear')).toBe(true);
    expect(ex.state.depth).toBe(gate + 1);
  });

  it('쓰러지면 출정은 끝나지 않고 직전 관문 다음 깊이에서 체력을 채워 다시 (구매 유지)', () => {
    const { world, ex } = setup();
    ex.state = { ...ex.state, ki: 1e9 };
    ex.buy('blade');
    ex.jumpTo(world, f.gate.every + 3);
    world.damagePlayer(world.player.maxHp * 10, 'test');
    expect(world.player.dead).toBe(true);
    const kiBefore = ex.state.ki;
    const evs = ex.update(world, DT);
    // 무결성 하나와 가진 기의 kiLoss만큼을 잃음
    expect(evs).toContainEqual({ type: 'down', depth: f.gate.every + 1, kiLost: kiBefore * f.integrity.kiLoss, integrity: f.integrity.max - 1 });
    expect(ex.state.ki).toBeCloseTo(kiBefore * (1 - f.integrity.kiLoss));
    expect(world.player.dead).toBe(false);
    expect(ex.state.depth).toBe(f.gate.every + 1);
    expect(ex.state.counts.blade).toBe(1);
  });

  it('무결성: 쓰러질 때마다 하나씩 잃고, 0이 되면 출정 강제 종료(breach)', () => {
    const { world, ex } = setup();
    const evs: ExpeditionEvent[] = [];
    for (let i = 0; i < f.integrity.max; i++) {
      world.damagePlayer(world.player.maxHp * 10, 'test');
      evs.push(...ex.update(world, DT));
    }
    expect(ex.integrity).toBe(0);
    expect(ex.integrityLost).toBe(ex.integrityMax);
    expect(evs.filter((e) => e.type === 'down')).toHaveLength(f.integrity.max);
    expect(evs.filter((e) => e.type === 'breach')).toHaveLength(1);
    expect(evs[evs.length - 1]!.type).toBe('breach');
  });

  it('구매로 마일스톤·형태 단계에 닿으면 큰 순간 이벤트, 평가가 바뀜', () => {
    const { ex } = setup();
    ex.state = { ...ex.state, ki: 1e12 };
    const before = ex.evaluation.combatPower;
    const evs: ExpeditionEvent[] = [];
    for (let i = 0; i < blade.milestones!.counts[0]!; i++) evs.push(...ex.buy('blade'));
    expect(evs).toContainEqual({ type: 'milestone', lineId: 'blade', count: blade.milestones!.counts[0]!, label: blade.name });
    for (let i = 0; i < steps[0]!.count; i++) evs.push(...ex.buy(formB.id));
    expect(evs).toContainEqual({ type: 'form', step: 1, name: steps[0]!.name, dir: 'b' });
    expect(ex.evaluation.combatPower).toBeGreaterThan(before);
  });

  it('구매 미리 보기: 다음 한 개의 평가 (상태는 그대로), 진화 라인은 그 형태로 평가', () => {
    const { ex } = setup();
    const before = { ...ex.state };
    const next = ex.previewBuy('blade')!;
    expect(ex.state).toEqual(before);
    const dps = (ev: typeof next, id: string) => ev.scenarios.find((sc) => sc.scenario.id === id)!.rotation.dps;
    expect(dps(next, 'crowd') / dps(ex.evaluation, 'crowd')).toBeCloseTo(1.1, 2);
    // 최대·잠김이면 null
    ex.state = { ...ex.state, counts: { ...ex.state.counts, rapid: rapid.maxCount! } };
    expect(ex.previewBuy('rapid')).toBeNull();
    // 잡몹 구간(소탕 형태)에서 결투 진화를 미리 보면 결투 형태(관문)의 단일 DPS가 오름
    const gate = ex.previewBuy(formA.id, 'a')!;
    expect(dps(gate, 'single')).toBeGreaterThan(dps(ex.evaluateIn('a'), 'single'));
    expect(ex.state.dir).toBe('b');
    expect(dps(ex.previewBuy(formA.id, 'b')!, 'crowd')).toBeCloseTo(dps(ex.evaluateIn('b'), 'crowd'));
  });

  it('검기 첫 출정: 골목에서 예고를 보고 피하는 자동 플레이로 3분을 버티며 깊어짐 (깊이당 처치 135마리)', () => {
    const { world, ex } = setup();
    const c = new SkillController(data);
    c.setEvaluation(ex.evaluation);
    let downs = 0;
    for (let t = 0; t < 180; t += DT) {
      const dodge = dodgeThreatInput(world, (a) => c.dodge(world, a));
      if (!holdAutoCast(world, !!dodge, false)) c.autoCast(world);
      world.update(DT, dodge ?? { moveX: 0, moveY: 0 });
      c.tick(world, DT);
      for (const e of ex.update(world, DT)) if (e.type === 'down') downs++;
      if (ex.autoBuy().length) c.setEvaluation(ex.evaluation);
      world.drainDamageEvents();
    }
    expect(downs).toBe(0);
    expect(ex.state.maxDepth).toBeGreaterThan(3);
  }, 60000);
});

describe('처치 초기화 실제 판정 (발도·천공 소탕 형태)', () => {
  /** 첫 다이브 소탕 구간을 seconds초 자동 플레이하고 주력 시전 수를 셈. tanky면 잡몹이 한 방에 쓰러지지 않게 체력을 키움 */
  const casts = (skillId: string, seconds: number, tanky: boolean) => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, skillId, {}, 0, 0, () => 0.5);
    ex.start(world);
    const c = new SkillController(data);
    c.setEvaluation(ex.evaluation);
    let n = 0;
    let last = 0;
    for (let t = 0; t < seconds; t += DT) {
      if (tanky) for (const e of world.aliveEnemies()) e.hp = e.maxHp = 1e15;
      const dodge = dodgeThreatInput(world, (a) => c.dodge(world, a));
      if (!holdAutoCast(world, !!dodge, false)) c.autoCast(world);
      world.update(DT, dodge ?? { moveX: 0, moveY: 0 });
      c.tick(world, DT);
      ex.update(world, DT);
      world.drainDamageEvents();
      if (c.lastCast && c.lastCast.castNo !== last) {
        last = c.lastCast.castNo;
        if (c.lastCast.skillId === skillId) n++;
      }
    }
    return n;
  };
  for (const skillId of ['skill_iaido', 'skill_barrage']) {
    it(`${skillId}: 한 방에 쓰러뜨리면 이어 쓰고, 못 쓰러뜨리면 쿨타임을 기다림`, () => {
      const stats = evaluateExpedition(data, f, laddersFile, { skillId, dir: 'b', counts: {}, ki: 0, depth: 1, kills: 0, maxDepth: 1, time: 0 }, {}).skills.find((x) => x.skillId === skillId)!.stats;
      const seconds = 24;
      // 처치가 이어지면 시전 시간마다 (무리가 다가오는 틈을 빼고 절반 넘게)
      expect(casts(skillId, seconds, false)).toBeGreaterThan((seconds / stats.castTime) * 0.5);
      // 못 쓰러뜨리면 쿨타임마다 한 번
      expect(casts(skillId, seconds, true)).toBeLessThanOrEqual(Math.ceil(seconds / stats.cooldown) + 1);
    }, 60000);
  }
});

describe('계승 (졸업·정수·계정 배수)', () => {
  const inh = f.inheritance;
  it('최종 방화벽: 깊이 100 보스 뒤의 별도 스테이지(깊이로 세지 않음), 관문 보스의 2배 이상 체력, 넘어야 업로드', () => {
    const fin = f.gate.finals!.find((x) => x.upload)!;
    expect(fin.after).toBe(inh.depth);
    expect(finalGate(f, fin.after)).toBe(fin);
    // 깊이 번호를 차지하지 않음: 다음 깊이는 잡몹 구간 그대로
    expect(isGateDepth(f, fin.after + 1)).toBe(false);
    expect(checkpointDepth(f, fin.after + 2)).toBe(fin.after + 1);
    expect(gateBossHp(f, fin.after, true) / gateBossHp(f, fin.after)).toBeGreaterThanOrEqual(2);
    expect(gateBoss(f, fin.after, true)).toMatchObject({ name: fin.name, sprite: fin.boss.sprite });
    expect(gateBoss(f, fin.after).name).not.toBe(fin.name);
    expect(graduateDepth(f)).toBe(fin.after + 1);
    // 깊이 100에 닿은 기록(최종 방화벽을 못 넘음)으로는 업로드할 수 없음
    const id = f.mainSkills[0]!;
    const meta = { ...newMeta(f), skills: { [id]: { ...skillProgress(newMeta(f), id), bestDepth: fin.after, tree: { [inh.unlock]: 1 } } } };
    expect(graduateBlock(f, meta, id)).toBe('depth');
  });

  it('졸업 조건: 최고 깊이 + 극의 해금, 졸업하면 정수와 계정 배수, 두 번 졸업할 수 없음', () => {
    const id = f.mainSkills[0]!;
    let meta = newMeta(f);
    expect(graduateBlock(f, meta, id)).toBe('depth');
    meta = { ...meta, skills: { [id]: { ...skillProgress(meta, id), bestDepth: graduateDepth(f) } } };
    expect(graduateBlock(f, meta, id)).toBe('unlock');
    meta = { ...meta, skills: { [id]: { ...skillProgress(meta, id), tree: { [inh.unlock]: 1 } } } };
    expect(graduateBlock(f, meta, id)).toBeNull();
    const g = graduate(f, meta, id)!;
    expect(g.graduated).toEqual([id]);
    expect(graduateBlock(f, g, id)).toBe('done');
    expect(graduate(f, g, id)).toBeNull();
    expect(legacyOf(f, g)).toEqual({ essences: [id], accountMult: inh.accountMult, fusion: { slots: [{ partner: id, version: 1 }], double: null }, unlocks: [] });
    // 저장을 다시 읽어도 남음 (모르는 스킬은 버림)
    expect(sanitizeMeta({ ...g, graduated: [id, 'skill_unknown', id] }, f, f.mainSkills).graduated).toEqual([id]);
  });

  it('계정 배수와 혼종 칸의 혼종이 출정 상태로 들어가 수정자가 됨, 혼종을 모두 끼워도 주력이 시전 피해의 2/3 이상', () => {
    const main = f.mainSkills[0]!;
    const others = f.mainSkills.slice(1);
    const fusion = { slots: others.slice(0, 3).map((partner) => ({ partner, version: 5 })), double: { partner: others[3]!, version: 5 } };
    const s = newExpedition(f, main, {}, 0, { essences: others, accountMult: 4, fusion });
    const mods = expeditionModifiers(f, laddersFile, s, {});
    expect(mods.filter((m) => m.source.kind === 'essence' && m.def.kind === 'behavior')).toHaveLength(4);
    expect(mods.some((m) => m.def.kind === 'behavior' && m.def.behavior === 'fusion_chain')).toBe(true);
    expect(mods.some((m) => m.source.id === 'account' && m.def.kind === 'stat' && m.def.op === 'mult' && m.def.value === 4)).toBe(true);
    const plain = evaluateExpedition(data, f, laddersFile, { ...s, fusion: undefined, accountMult: 1 }, {});
    const withFusion = evaluateExpedition(data, f, laddersFile, { ...s, accountMult: 1 }, {});
    for (const sc of ['single', f.pacing.sweepScenario]) {
      const a = plain.scenarios.find((x) => x.scenario.id === sc)!.damagePerCast[main]!;
      const b = withFusion.scenarios.find((x) => x.scenario.id === sc)!.damagePerCast[main]!;
      expect(a / b, sc).toBeCloseTo(1 / (1 + f.fusion.cap), 5);
      expect(a / b, sc).toBeGreaterThanOrEqual(2 / 3 - 1e-9);
    }
  });
});

describe('업로드 판 · 혼종 칸 · 이중 융합 (2026-12-08)', () => {
  /** 처음부터 n개 스킬을 차례로 업로드한 영구 진행 */
  const uploaded = (n: number): MetaState => {
    let meta = newMeta(f);
    for (const id of f.mainSkills.slice(0, n)) {
      meta = { ...meta, skills: { ...meta.skills, [id]: { ...skillProgress(meta, id), bestDepth: graduateDepth(f), tree: { [f.inheritance.unlock]: 1 } } } };
      meta = graduate(f, meta, id)!;
    }
    return meta;
  };

  it('혼종 칸은 펌웨어 1·3·5개에 하나씩, 7개에 이중 융합. 업로드한 펌웨어는 빈 칸에 저절로', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => fusionSlotCount(f, n))).toEqual([0, 1, 1, 2, 2, 3, 3, 3]);
    expect(doubleUnlocked(f, 6)).toBe(false);
    expect(doubleUnlocked(f, 7)).toBe(true);
    const m5 = uploaded(5);
    expect(m5.fusionSlots).toEqual([f.mainSkills[0], f.mainSkills[2], f.mainSkills[4]]);
    // 칸이 생기지 않은 업로드(2·4번째)는 끼우지 않음
    expect(uploaded(2).fusionSlots).toEqual([f.mainSkills[0]]);
  });

  it('칸에 끼우기: 다른 칸에 있던 같은 펌웨어는 옮겨 오고, 업로드하지 않은 펌웨어·없는 칸·잠긴 이중 칸은 거부', () => {
    const m = uploaded(5);
    const moved = setFusionSlot(f, m, 0, f.mainSkills[4]!)!;
    expect(moved.fusionSlots).toEqual([f.mainSkills[4], f.mainSkills[2], null]);
    expect(setFusionSlot(f, m, 0, f.mainSkills[6]!)).toBeNull();
    expect(setFusionSlot(f, m, 3, f.mainSkills[1]!)).toBeNull();
    expect(setFusionDouble(f, m, f.mainSkills[1]!)).toBeNull();
    const m7 = uploaded(7);
    const d = setFusionDouble(f, m7, f.mainSkills[0]!)!;
    expect(d.fusionDouble).toBe(f.mainSkills[0]);
    expect(d.fusionSlots).not.toContain(f.mainSkills[0]);
    expect(legacyOf(f, d).fusion!.double).toEqual({ partner: f.mainSkills[0], version: 1 });
  });

  it('혼종 몫: 주력과 같은 펌웨어는 쉬고, 끼운 혼종 몫 합(이중 포함)은 상한 이하로 같은 비율로 나눔', () => {
    const [main, a, b, c] = f.mainSkills;
    const one = fusionShares(f, main!, { slots: [{ partner: a!, version: 1 }] });
    expect(one.total).toBeCloseTo(f.fusion.base);
    expect(fusionShares(f, main!, { slots: [{ partner: main!, version: 1 }] }).slots).toHaveLength(0);
    const three = fusionShares(f, main!, { slots: [a!, b!, c!].map((partner) => ({ partner, version: 1 })), double: { partner: f.mainSkills[4]!, version: 1 } });
    expect(three.total).toBeCloseTo(f.fusion.cap);
    expect(three.slots.reduce((x, y) => x + y.share, 0) * (1 + f.fusion.double.ratio)).toBeCloseTo(f.fusion.cap);
    expect(three.double!.share).toBeCloseTo(three.slots.reduce((x, y) => x + y.share, 0) * f.fusion.double.ratio);
    expect(fusionModifiers(f, main!, { slots: [{ partner: a!, version: 1 }] })).toHaveLength(1);
  });

  it('펌웨어 버전은 그 스킬의 최고 깊이로 (업로드 깊이 + 25마다, 최대 5)', () => {
    const d = f.inheritance.depth;
    expect([d, d + 24, d + 25, d + 50, d + 1000].map((x) => fusionVersion(f, x))).toEqual([1, 1, 2, 3, f.fusion.maxVersion]);
  });

  it('버전 4 전 저장: 업로드한 순서대로 칸을 채움 (칸 수만큼)', () => {
    const old = { version: 3, skills: {}, automation: [], automationOn: [], current: f.mainSkills[0], graduated: f.mainSkills.slice(0, 4), lastRun: null };
    const m = sanitizeMeta(old, f, f.mainSkills);
    expect(m.fusionSlots).toEqual(f.mainSkills.slice(0, 2));
    expect(m.fusionDouble).toBeNull();
  });
});

describe('융합 체험 (훈련장)', () => {
  it('혼종 몫 = min(상한, 기본 × 배수^(버전-1)), 주력 몫은 상한에서도 3분의 2 이상', () => {
    const fu = f.fusion;
    expect(fusionShare(f, 1)).toBeCloseTo(fu.base);
    expect(fusionShare(f, 2)).toBeCloseTo(fu.base * fu.perVersion);
    expect(fusionShare(f, 99)).toBeCloseTo(fu.cap);
    expect(1 / (1 + fu.cap)).toBeGreaterThanOrEqual(2 / 3 - 1e-9);
    const main = f.mainSkills[0]!;
    for (const partner of f.mainSkills.slice(1)) {
      const s = { ...newExpedition(f, main, {}, 0), fusion: { slots: [{ partner, version: 3 }] } };
      const m = expeditionModifiers(f, laddersFile, s, {}).find((x) => x.source.id === `fusion_${partner}`)!;
      expect(m.def.kind === 'behavior' && m.def.params.damageRatio).toBeCloseTo(fusionShare(f, 3));
    }
  });
});

describe('페이싱 (시뮬레이션 목표, 기획 브리프 8장)', () => {
  const { traces } = simulateCampaign(data, f, laddersFile, 25);
  const first = traces[0]!;

  it('첫 출정: 형태 1이 2분 안, 큰 순간 사이 공백이 5분 이하, 첫 보스는 넘고 두세 번째 새 보스에서 막힘', () => {
    const form1 = first.moments.find((m) => m.kind === 'form');
    expect(form1!.t).toBeLessThanOrEqual(120);
    expect(longestGap(first)).toBeLessThanOrEqual(300);
    expect(first.maxDepth).toBeGreaterThanOrEqual(f.gate.every * 2);
    expect(first.maxDepth).toBeLessThanOrEqual(f.gate.every * 3);
    // 첫 출정이 끝날 때 주력 스킬이 피해 대부분 (첫 출정이 약 4분으로 짧아져 88%, 둘째부터는 95% 이상)
    expect(first.mainShare).toBeGreaterThanOrEqual(0.85);
    for (const t of traces.slice(1)) expect(t.mainShare).toBeGreaterThanOrEqual(0.95);
  });

  it('귀환 뒤 다음 출정은 앞 출정의 벽 깊이에 더 빨리 닿음 (앞 출정 시간의 70% 안)', () => {
    const t = traces[1]!.depthAt[first.maxDepth];
    expect(t).toBeDefined();
    expect(t!).toBeLessThanOrEqual(first.time * 0.7);
  });

  it('첫 스킬은 새 보스마다 출정 한 번(깊이 100은 18~28번째 출정), 같은 벽에서 막히는 출정은 5번 이하 연속', () => {
    const reach = traces.findIndex((t) => t.maxDepth >= 100) + 1;
    expect(reach).toBeGreaterThanOrEqual(18);
    expect(reach).toBeLessThanOrEqual(28);
    let streak = 1;
    let worst = 1;
    for (let i = 1; i < reach; i++) {
      streak = traces[i]!.maxDepth <= traces[i - 1]!.maxDepth ? streak + 1 : 1;
      worst = Math.max(worst, streak);
    }
    expect(worst).toBeLessThanOrEqual(5);
  });

  it('프로토콜(양자택일)은 어느 쪽을 골라도 깊이 100에 닿는 출정이 기준(프로토콜 없음)과 1번 이내 (지배 전략 없음, 페이싱 유지)', () => {
    const reach = (ts: { maxDepth: number }[]) => ts.findIndex((t) => t.maxDepth >= f.inheritance.depth) + 1;
    const base = reach(traces);
    for (const node of f.tree.filter((n) => n.exclusive)) {
      const r = reach(simulateCampaign(data, f, laddersFile, base + 2, { choices: [node.id] }).traces);
      expect(r, node.id).toBeGreaterThan(0);
      expect(Math.abs(r - base), node.id).toBeLessThanOrEqual(1);
    }
  }, 240000);

  it('깊이 100에 닿기까지 출정마다 처음 보는 순간(더 높은 형태·변이 단계, 기록보다 깊은 관문)이 있음 (2026-12-08 플레이테스트: 업그레이드가 끝나면 의미가 없어짐)', () => {
    const reach = traces.findIndex((t) => t.maxDepth >= 100) + 1;
    for (const t of traces.slice(0, reach)) {
      const novel = novelMoments(t);
      expect(novel.length, `출정 ${t.run}`).toBeGreaterThan(0);
    }
    // 처음 보는 형태 단계(변이 포함)는 형태 강화까지 연 첫 출정 뒤 잠깐 쉬었다가, 극의를 연 뒤로는 출정마다 나옴 (2026-12-25: 출정마다 새 보스 하나가 앞쪽의 새것)
    const deep = traces.slice(0, reach).filter((t) => t.maxDepth > 50);
    expect(deep.filter((t) => novelMoments(t).some((m) => m.kind === 'form')).length).toBeGreaterThanOrEqual(deep.length - 1);
  });

  it('변이 단계: 마지막 정해진 단계 뒤로 진화 라인 every개마다 끝없이, 그 형태 피해 × mult', () => {
    const steps = f.forms.steps;
    const last = steps[steps.length - 1]!;
    const mu = f.forms.mutation;
    const tree = Object.fromEntries(steps.filter((x) => x.unlock).map((x) => [x.unlock!, 1]));
    const at = (n: number) => formStep(f, { ...start(), counts: { [formLine(f, 'b').id]: n } }, tree, 'b');
    expect(at(last.count)).toBe(steps.length);
    expect(at(last.count + mu.every - 1)).toBe(steps.length);
    expect(at(last.count + mu.every)).toBe(steps.length + 1);
    expect(at(last.count + mu.every * 5)).toBe(steps.length + 5);
    expect(stepDef(f, steps.length + 2)).toMatchObject({ count: last.count + mu.every * 2, mutation: 2 });
    expect(nextMilestone(f, formLine(f, 'b'), last.count)).toBe(last.count + mu.every);
    // 각성 형태가 잠겨 있으면 변이도 없음
    expect(formStep(f, { ...start(), counts: { [formLine(f, 'b').id]: last.count + mu.every * 3 } }, {}, 'b')).toBeLessThan(steps.length);
    // 변이 3단계 = 피해 × mult^3 (형태 변화는 그림·갈래 수)
    const s3 = { ...start(), dir: 'b' as Dir, counts: { [formLine(f, 'b').id]: last.count + mu.every * 3 } };
    const mut = expeditionModifiers(f, laddersFile, s3, tree).filter((m) => m.source.id === 'mutation');
    expect(mut.some((m) => m.def.kind === 'stat' && m.def.op === 'mult' && Math.abs(m.def.value - Math.pow(mu.mult, 3)) < 1e-9)).toBe(true);
  });

  it('검혼 단련 노드: 기 흡수(처치·관문 기), 관문 집중(제한 시간), 진화 가속(진화 라인 비용)', () => {
    const node = (k: 'kiPercent' | 'gateSeconds' | 'formDiscount') => f.tree.find((n) => n[k] !== undefined)!;
    const ki = node('kiPercent');
    const gate = node('gateSeconds');
    const disc = node('formDiscount');
    expect(treeKiMult(f, { [ki.id]: 3 })).toBeCloseTo(1 + ki.kiPercent! * 3);
    expect(gateTimeLimit(f, { [gate.id]: 2 })).toBe(f.gate.timeLimit + gate.gateSeconds! * 2);
    const line = formLine(f, 'a');
    expect(costFor(f, line, 30, { [disc.id]: 4 })).toBe(Math.ceil(curveValue(line.cost, 30) / (1 + disc.formDiscount! * 4)));
    // 진화 라인이 아니면 할인 없음
    const blade = f.lines.find((l) => !l.form)!;
    expect(costFor(f, blade, 30, { [disc.id]: 4 })).toBe(lineCost(blade, 30));
  });

  it('계승: 7스킬을 차례로 졸업할 수 있고(스킬마다 30출정 안), 정수·계정 배수가 쌓여 뒤 스킬이 첫 스킬보다 빨리 졸업', () => {
    const legacy = simulateLegacy(data, f, laddersFile, f.mainSkills, 30);
    expect(legacy.map((t) => t.graduated)).toEqual(f.mainSkills.map(() => true));
    const first = legacy[0]!;
    for (const t of legacy.slice(1)) expect(t.time, t.skillId).toBeLessThan(first.time);
    expect(legacy[legacy.length - 1]!.essences).toBe(f.mainSkills.length - 1);
  }, 120000);

  it('검혼이 꾸준한 %가 아니라 형태·도약으로 나오는지: 첫 출정 큰 순간이 4번 이상', () => {
    expect(first.moments.filter((m) => m.kind === 'form' || m.kind === 'milestone').length).toBeGreaterThanOrEqual(4);
    // 기본 평가는 장비·검혼 없이도 동작함
    expect(evaluate(data, []).combatPower).toBeGreaterThan(0);
  });
});

describe('결투 형태·소탕 형태 (자동 전환, 형태마다 힘을 버는 곳)', () => {
  const da = f.directions.a;
  const db = f.directions.b;
  const dps = (ev: ReturnType<typeof evaluateSetup>, id: string) => ev.scenarios.find((s) => s.scenario.id === id)!.rotation.dps;

  it('진화 2단계부터 결투 형태는 관문 보스(단일), 소탕 형태는 무리에서 25% 넘게 앞섬', () => {
    for (const step of [2, 3]) {
      const a = evaluateSetup(data, f, laddersFile, { skillId: MAIN, dir: 'a', step, lines: { rapid: rapid.maxCount! } });
      const b = evaluateSetup(data, f, laddersFile, { skillId: MAIN, dir: 'b', step, lines: { rapid: rapid.maxCount! } });
      expect(dps(a, 'single') / dps(b, 'single')).toBeGreaterThan(1.25);
      expect(dps(b, 'crowd') / dps(a, 'crowd')).toBeGreaterThan(1.25);
    }
  });

  const setupDir = (dir: Dir) => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const ex = new Expedition(data, f, laddersFile, MAIN, {}, 0, 0, () => 0.5);
    ex.start(world);
    ex.state = { ...ex.state, dir };
    ex.refresh();
    return { world, ex };
  };
  const killAll = (world: World) => {
    // 단계 잠금·무적을 풀고 바로 쓰러뜨림
    for (const e of world.enemies)
      if (e.alive) {
        e.hpFloor = undefined;
        e.invulnUntil = undefined;
        world.dealDamage(e, e.hp + 1, 'test');
      }
  };

  it('자동 전환: 관문에 들어가면 결투 형태, 통과·실패·쓰러짐 뒤에는 소탕 형태', () => {
    const { world, ex } = setupDir('b');
    expect(ex.state.dir).toBe('b');
    expect(ex.jumpTo(world, f.gate.every)).toContainEqual({ type: 'mode', dir: 'a' });
    expect(ex.state.dir).toBe('a');
    expect(ex.evaluation.weapon?.dir).toBe('a');
    killAll(world);
    expect(ex.update(world, DT)).toContainEqual({ type: 'mode', dir: 'b' });
    expect(ex.state.dir).toBe('b');
    // 실패
    ex.jumpTo(world, f.gate.every * 2);
    expect(ex.update(world, f.gate.timeLimit + 0.1)).toContainEqual({ type: 'mode', dir: 'b' });
    // 쓰러짐
    ex.retryGate(world);
    expect(ex.state.dir).toBe('a');
    world.damagePlayer(world.player.maxHp * 10, 'test');
    ex.update(world, DT);
    expect(ex.state.dir).toBe('b');
  });

  it('결투 전리품: 관문(결투 형태)을 제한 시간 × within 안에 잡으면 관문 보상 기 × kiMult, 늦으면 기본', () => {
    for (const [late, mult] of [
      [false, da.trophy!.kiMult],
      [true, 1],
    ] as const) {
      const { world, ex } = setupDir('a');
      ex.jumpTo(world, f.gate.every);
      if (late) ex.update(world, f.gate.timeLimit * da.trophy!.within + 0.5);
      killAll(world);
      const clear = ex.update(world, DT).find((e) => e.type === 'gateClear')!;
      expect(clear).toMatchObject({ trophy: !late, ki: kiPerKill(f, f.gate.every) * f.gate.kiKills * mult });
      expect(ex.state.trophies ?? 0).toBe(late ? 0 : 1);
    }
  });

  it('연속 처치: 잡몹 구간(소탕 형태)에서 window 안에 이으면 쌓이고 기 배수, 끊기면 0, 관문 동안은 멈춤', () => {
    const { world, ex } = setupDir('b');
    for (let i = 0; i < 10; i++) {
      killAll(world);
      world.update(DT, { moveX: 0, moveY: 0 });
      ex.update(world, 0.5);
    }
    expect(ex.combo).toBeGreaterThan(10);
    const n = ex.combo;
    // 관문 동안은 시간이 흘러도 끊기지 않음
    ex.jumpTo(world, f.gate.every * 2);
    ex.update(world, db.combo!.window * 2);
    expect(ex.combo).toBe(n);
    // 관문 밖에서 window 넘게 처치가 없으면 끊김
    ex.jumpTo(world, f.gate.every * 2 + 1);
    for (const e of world.enemies) e.alive = false;
    const evs = ex.update(world, db.combo!.window + 0.1);
    expect(evs).toContainEqual({ type: 'comboBreak', combo: n });
    expect(ex.combo).toBe(0);
  });

  it('소탕 기세: 관문에 들고 들어간 연속 처치만큼 그 관문 동안 피해 배수, 관문이 끝나면 사라짐', () => {
    const { world, ex } = setupDir('b');
    ex.combo = 30;
    ex.comboUntil = ex.state.time + 10;
    ex.jumpTo(world, f.gate.every);
    const surge = 1 + Math.min(db.combo!.gateMax, 30 * db.combo!.gatePerKill);
    expect(ex.state.gateSurge).toBeCloseTo(surge);
    expect(ex.evaluation.combatPower / ex.evaluateIn('a').combatPower).toBeCloseTo(surge, 3);
    killAll(world);
    ex.update(world, DT);
    expect(ex.state.gateSurge).toBeUndefined();
  });

  it('페이싱: 첫 출정에서 두 진화 라인을 모두 사고(배분 결정이 살아 있음), 다시 만난 보스에게서 결투 전리품을 받음', () => {
    const [t1, t2] = simulateCampaign(data, f, laddersFile, 2).traces as [RunTrace, RunTrace];
    expect(t1.formSteps.a).toBeGreaterThanOrEqual(1);
    expect(t1.formSteps.b).toBeGreaterThanOrEqual(1);
    // 처음 만난 보스는 전리품 기준 시간 안에 못 잡고, 다시 만나면 받음
    expect(t2.moments.some((m) => m.label.includes('전리품'))).toBe(true);
  }, 120000);
});

describe('한 방형(발도·천공): 두 형태 모두 긴 쿨타임, 소탕 형태는 처치하면 쿨타임 초기화 (2026-12-09: 소탕 구간에서 평타만 쓰던 문제)', () => {
  for (const skillId of ['skill_iaido', 'skill_barrage']) {
    it(skillId, () => {
      for (const step of [0, 1, 3]) {
        const tree = step >= 3 ? { [f.forms.steps[2]!.unlock!]: 1 } : {};
        const state = (dir: 'a' | 'b') => ({ skillId, dir, counts: step > 0 ? { [formLine(f, dir).id]: f.forms.steps[step - 1]!.count } : {}, ki: 0, depth: 1, kills: 0, maxDepth: 1, time: 0 });
        const sweep = evaluateExpedition(data, f, laddersFile, state('b'), tree);
        const duel = evaluateExpedition(data, f, laddersFile, state('a'), tree);
        expect(sweep.skills.find((x) => x.skillId === skillId)!.stats.cooldown).toBeGreaterThanOrEqual(5);
        // 무리: 매 시전이 처치한다고 보고 쉬지 않고 씀 (평타 없음). 한 방에 못 쓰러뜨릴 때의 로테이션은 쿨타임을 기다리며 평타
        const sc = sweep.scenarios.find((x) => x.scenario.id === f.pacing.sweepScenario)!;
        expect(sc.rotation.usage.find((u) => u.skillId === f.fillerSkill)?.castsPerSecond ?? 0).toBe(0);
        expect(sc.killReset?.skillId).toBe(skillId);
        expect(sc.killReset!.noReset.dps).toBeLessThan(sc.rotation.dps);
        // 방화벽(결투 형태, 보스 하나)에는 붙지 않음
        expect(duel.skills.find((x) => x.skillId === skillId)!.stats.cooldown).toBeGreaterThanOrEqual(5);
        expect(duel.scenarios.every((x) => !x.killReset)).toBe(true);
      }
    });
  }
});
