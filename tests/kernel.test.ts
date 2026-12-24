import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { simulateKernel } from '../src/core/expedition/pacing';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { evaluateExpedition, formLine, fusionVersion, setupState, setupTree } from '../src/core/expedition/state';
import { kernelNodeCost, kernelOverrides, newKernel } from '../src/core/meta/kernel';
import {
  allTimeBest, buyKernel, effectiveFile, fluxDepth, legacyOf, newMeta, reboot, rebootBlock, rebootPoints, sanitizeMeta,
  selectContract, setProgram, toggleVariant, type MetaState,
} from '../src/core/meta/meta';

import { enemyTypes, sandboxConfig } from '../src/game/sim/config';
import { ProgramRunner } from '../src/game/sim/program';
import { World } from '../src/game/sim/world';

const data = loadGameData(rawGameData);
const skills = f.mainSkills;

/** 펌웨어 7개 + 커널 게이트를 넘은 계정 */
function ready(depth = 130): MetaState {
  const m = newMeta(f);
  const tree: Record<string, number> = {};
  for (const n of f.tree) if (!n.exclusive) tree[n.id] = 1;
  return {
    ...m,
    unlocks: [f.kernel.unlock],
    graduated: [...skills],
    fusionSlots: [skills[1]!, skills[2]!, skills[3]!],
    skills: Object.fromEntries(skills.map((id) => [id, { soul: 50, soulEarned: 500, tree: { ...tree }, bestDepth: depth, runs: 5 }])),
    challengesDone: [f.challenges.list[0]!.id],
    automation: f.automation.map((a) => a.id),
  };
}
const withPoints = (m: MetaState, points: number): MetaState => ({ ...m, kernel: { ...m.kernel, points } });

/** 커널 (층 3, data/expedition.json kernel): 리부트로 일곱 스킬의 진행을 커널 포인트로 흡수 */
describe('커널 · 리부트', () => {
  it('리부트 조건: 2단계 해금(커널 게이트) + 펌웨어 7개', () => {
    expect(rebootBlock(f, newMeta(f))).toBe('locked');
    expect(rebootBlock(f, { ...ready(), graduated: skills.slice(0, 6) })).toBe('firmware');
    expect(rebootBlock(f, ready())).toBeNull();
    expect(reboot(f, newMeta(f))).toBeNull();
  });

  it('커널 포인트 = 펌웨어 버전 합: 깊이를 더 밀수록 많이 받음', () => {
    const lo = rebootPoints(f, ready(101)).total;
    const hi = rebootPoints(f, ready(160)).total;
    expect(lo).toBe(skills.length * fusionVersion(f, 101));
    expect(hi).toBeGreaterThan(lo);
  });

  it('리부트하면 스킬 진행·펌웨어·혼종 칸은 비고, 자동화·도전·해금·역대 기록·커널은 남음', () => {
    const before = ready();
    const gain = rebootPoints(f, before).total;
    const m = reboot(f, before)!;
    expect(m.graduated).toEqual([]);
    expect(m.fusionSlots.every((s) => s === null)).toBe(true);
    expect(Object.values(m.skills).every((p) => p.bestDepth === 0 && p.soul === 0 && p.soulEarned === 0)).toBe(true);
    expect(m.automation).toEqual(before.automation);
    expect(m.challengesDone).toEqual(before.challengesDone);
    expect(m.unlocks).toEqual(before.unlocks);
    expect(m.kernel.points).toBe(gain);
    expect(m.kernel.reboots).toBe(1);
    expect(m.kernel.fresh).toBe(true);
    for (const id of skills) expect(allTimeBest(m, id)).toBe(130);
    // 리부트 직후에는 다시 리부트할 수 없음 (펌웨어 0개)
    expect(rebootBlock(f, m)).toBe('firmware');
  });

  it('커널 트리: 비용은 레벨마다 오르고, 앞 노드가 필요한 노드는 그 뒤에만, 포인트가 모자라면 못 삼', () => {
    const m = withPoints(reboot(f, ready())!, 3);
    const power = f.kernel.nodes.find((n) => n.id === 'k_power')!;
    expect(kernelNodeCost(power, 1)).toBeGreaterThan(kernelNodeCost(power, 0));
    expect(buyKernel(f, m, 'k_autologout')).toBeNull(); // k_zone 먼저
    const a = buyKernel(f, m, 'k_power')!;
    expect(a.kernel.points).toBe(3 - kernelNodeCost(power, 0));
    expect(buyKernel(f, withPoints(m, 0), 'k_power')).toBeNull();
  });

  it('커널 가속은 모든 피해 배수에 곱해지고, 리부트 직후(업로드 0)에도 붙음', () => {
    const m = withPoints(reboot(f, ready())!, 100);
    const base = legacyOf(f, m).accountMult;
    const up = legacyOf(f, buyKernel(f, m, 'k_power')!).accountMult;
    const power = f.kernel.nodes.find((n) => n.id === 'k_power')!;
    expect(up / base).toBeCloseTo(power.damageMult!);
  });

  it('기록 구간 확장: 역대 기록 전까지 자동 조종·배속·질주가 됨 (없으면 리부트 뒤 0부터)', () => {
    const m = withPoints(reboot(f, ready())!, 100);
    const id = skills[0]!;
    expect(fluxDepth(f, m, id)).toBe(0);
    expect(legacyOf(f, m, id).marchDepth ?? 0).toBe(0);
    const z = buyKernel(f, m, 'k_zone')!;
    expect(fluxDepth(f, z, id)).toBe(130);
    expect(legacyOf(f, z, id).marchDepth).toBe(130);
  });

  it('형태 예열: 검혼 트리의 형태 갈래는 리부트해도 남음 / 펌웨어 캐시: 혼종 칸 앞의 펌웨어를 가진 채 시작', () => {
    let m = withPoints(reboot(f, ready())!, 100);
    m = buyKernel(f, buyKernel(f, m, 'k_preheat')!, 'k_cache')!;
    // 다시 일곱 개를 모았다고 보고 리부트
    const again: MetaState = { ...ready(), kernel: m.kernel };
    const r = reboot(f, again)!;
    const form = f.tree.filter((n) => n.branch === 'form' && !n.exclusive).map((n) => n.id);
    expect(form.length).toBeGreaterThan(0);
    for (const id of skills) {
      for (const n of form) expect(r.skills[id]?.tree[n]).toBe(1);
      expect(r.skills[id]?.soulEarned).toBe(0);
    }
    expect(r.graduated).toEqual([skills[1]]);
    expect(r.fusionSlots[0]).toBe(skills[1]);
  });

  it('계약: 리부트 직후에만 걸 수 있고, 그 바퀴 규칙이 바뀌며, 다음 리부트 때 포인트를 더 받음', () => {
    const fresh = withPoints(reboot(f, ready())!, 100);
    expect(selectContract(f, fresh, f.kernel.contracts[0]!.id)).toBeNull(); // 계약 노드 전
    const open = buyKernel(f, fresh, 'k_contract')!;
    const c = f.kernel.contracts.find((x) => x.id === 'contract_thread')!;
    const on = selectContract(f, open, c.id)!;
    const file = effectiveFile(f, [], null, kernelOverrides(f, on.kernel));
    expect(file.integrity.max).toBe(1);
    const second: MetaState = { ...ready(), kernel: on.kernel };
    expect(rebootPoints(f, second).contract).toBe(c.points);
    const after = reboot(f, second)!;
    expect(after.kernel.contract).toBeNull();
    expect(after.kernel.contractsDone).toContain(c.id);
    // 첫 다이브를 시작한 뒤(fresh 꺼짐)에는 못 바꿈
    expect(selectContract(f, { ...open, kernel: { ...open.kernel, fresh: false } }, c.id)).toBeNull();
  });

  it('프로그램: 산 것만 장착, 처음 산 것은 저절로 장착', () => {
    const m = withPoints(reboot(f, ready())!, 100);
    expect(setProgram(f, m, f.kernel.programs[0]!.id)).toBeNull();
    const node = f.kernel.nodes.find((n) => n.program)!;
    const b = buyKernel(f, m, node.id)!;
    expect(b.kernel.program).toBe(node.program);
    const off = setProgram(f, b, null)!;
    expect(off.kernel.program).toBeNull();
    // 뺀 상태가 새로 고쳐도 그대로 (저장을 읽을 때 저절로 다시 장착되지 않음)
    expect(sanitizeMeta(JSON.parse(JSON.stringify(off)), f, data.raw.classDef.skills).kernel.program).toBeNull();
    expect(sanitizeMeta(JSON.parse(JSON.stringify(b)), f, data.raw.classDef.skills).kernel.program).toBe(node.program);
  });

  it('네트워크 변조: 리부트 횟수만큼 켜지고 규칙 덮어쓰기가 적용됨', () => {
    const k = { ...newKernel(), reboots: 5 };
    const file = effectiveFile(f, [], null, kernelOverrides(f, k));
    expect(file.gate.attackRate).toBeGreaterThan(f.gate.attackRate!);
    expect(effectiveFile(f, [], null, kernelOverrides(f, newKernel())).gate.attackRate).toBe(f.gate.attackRate);
  });

  it('저장 정리: 커널이 없는 예전 저장은 빈 커널로, 이상한 값은 버림', () => {
    const old = { ...ready() } as Record<string, unknown>;
    delete old.kernel;
    expect(sanitizeMeta(old, f, skills).kernel).toEqual(newKernel());
    const m = withPoints(reboot(f, ready())!, 7);
    const bad = { ...m, kernel: { ...m.kernel, tree: { nope: 3, k_power: 999 }, program: 'nope', contract: 'nope' } };
    const s = sanitizeMeta(JSON.parse(JSON.stringify(bad)), f, skills).kernel;
    expect(s.tree.nope).toBeUndefined();
    expect(s.tree.k_power).toBeLessThanOrEqual(f.kernel.nodes.find((n) => n.id === 'k_power')!.maxLevel);
    expect(s.program).toBeNull();
    expect(s.contract).toBeNull();
    expect(s.points).toBe(7);
  });

  it('페이싱: 바퀴가 돌수록 빨라짐 (둘째 바퀴는 첫 바퀴의 절반 안, 넷째 바퀴는 둘째보다 빠르거나 같음)', () => {
    const r = simulateKernel(data, f, laddersFile, 4, ['k_zone', 'k_preheat', 'k_cache', 'k_power', 'k_soul']);
    expect(r).toHaveLength(4);
    expect(r[1]!.time).toBeLessThan(r[0]!.time * 0.65);
    expect(r[3]!.time).toBeLessThan(r[1]!.time);
    for (const x of r) expect(x.points).toBeGreaterThanOrEqual(skills.length);
  }, 300000);
});

/** 커널 프로그램 (data/expedition.json kernel.programs): 손으로 쓰는 능력. 피해는 올리지 않음 */
describe('커널 프로그램', () => {
  const DT = 1 / 60;
  const prog = (kind: string) => f.kernel.programs.find((p) => p.kind === kind)!;
  const arena = () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    world.threats = true;
    world.resetPlayerHealth();
    for (const e of world.enemies) e.alive = false;
    world.player.x = 400;
    world.player.y = 300;
    return world;
  };
  const mob = (world: World, x: number, y: number) => world.addEnemy({ name: 'm', hp: 1e9, radius: 16, stopDistance: 36, sprite: 'melee' }, x, y);

  it('펄스: 둘레의 잡몹은 기절하고 그 예고가 사라짐, 보스는 그대로, 재사용 대기', () => {
    const world = arena();
    const d = prog('pulse');
    const near = mob(world, 440, 300);
    const far = mob(world, 400 + d.radius! + 200, 300);
    const boss = world.addEnemy({ name: 'b', hp: 1e12, radius: 28, stopDistance: 60, sprite: f.gate.bosses[0]!.sprite }, 400, 240);
    world.forceAttack(near, enemyTypes.melee!.attacks[0]!);
    world.forceAttack(boss, enemyTypes[f.gate.bosses[0]!.sprite]!.attacks[0]!);
    expect(world.telegraphs.some((x) => x.enemyId === near.id)).toBe(true);
    const run = new ProgramRunner(d);
    const ev = run.use(world)!;
    expect(ev.type).toBe('pulse');
    expect(world.telegraphs.some((x) => x.enemyId === near.id)).toBe(false);
    expect(world.telegraphs.some((x) => x.enemyId === boss.id)).toBe(true);
    expect(near.stunnedUntil).toBeGreaterThan(world.time);
    expect(far.stunnedUntil ?? 0).toBeLessThanOrEqual(world.time);
    expect(boss.stunnedUntil ?? 0).toBeLessThanOrEqual(world.time);
    expect(run.use(world)).toBeNull();
    expect(run.cooldownLeft(world)).toBeCloseTo(d.cooldown);
  });

  it('감속: 그동안 적이 느리게 움직이고 예고가 늦게 떨어짐, 끝나면 원래대로', () => {
    const d = prog('slow');
    const walked = (slow: boolean) => {
      const world = arena();
      world.threats = false;
      const m = mob(world, 100, 300);
      if (slow) new ProgramRunner(d).use(world);
      for (let t = 0; t < 1; t += DT) world.update(DT, { moveX: 0, moveY: 0 });
      return m.x - 100;
    };
    expect(walked(true)).toBeGreaterThan(0);
    expect(walked(true) / walked(false)).toBeCloseTo(d.scale!, 1);
    const world = arena();
    const m = mob(world, 440, 300);
    for (let t = 0; t < 6 && !world.telegraphs.some((x) => x.enemyId === m.id); t += DT) world.update(DT, { moveX: 0, moveY: 0 });
    const tg = world.telegraphs.find((x) => x.enemyId === m.id)!;
    const left = tg.at - world.time;
    new ProgramRunner(d).use(world);
    for (let t = 0; t < left * 0.9; t += DT) world.update(DT, { moveX: 0, moveY: 0 });
    // 원래라면 거의 떨어질 때인데 아직 한참 남음
    expect(world.telegraphs.find((x) => x.id === tg.id)!.at - world.time).toBeGreaterThan(left * 0.5);
    for (let t = 0; t < d.seconds! + 0.1; t += DT) world.update(DT, { moveX: 0, moveY: 0 });
    expect(world.enemyTimeScale()).toBe(1);
  });

  it('좌표 귀환: 처음 누르면 자리를 남기고, 다시 누르면 그 자리로 돌아와 잠깐 무적. 안 돌아오면 사라지고 재사용 대기', () => {
    const world = arena();
    world.threats = false;
    const d = prog('recall');
    const run = new ProgramRunner(d);
    expect(run.use(world)!.type).toBe('anchor');
    for (let t = 0; t < 1; t += DT) world.update(DT, { moveX: 1, moveY: 0 });
    expect(world.player.x).toBeGreaterThan(450);
    expect(run.use(world)!.type).toBe('recall');
    expect(world.player.x).toBeCloseTo(400);
    expect(world.player.invulnUntil).toBeGreaterThan(world.time);
    expect(run.use(world)).toBeNull();
    // 쓰지 않은 좌표
    const w2 = arena();
    const r2 = new ProgramRunner(d);
    r2.use(w2);
    for (let t = 0; t < d.window! + 0.2; t += DT) {
      w2.update(DT, { moveX: 0, moveY: 0 });
      r2.tick(w2);
    }
    expect(r2.anchor).toBeNull();
    expect(r2.cooldownLeft(w2)).toBeGreaterThan(0);
  });
});

/** 변종 형태 (data/ladders.json variants): 같은 투자에서 그 형태의 주 상황 DPS는 원래와 비슷하고, 무게가 다른 곳에 실림 */
describe('변종 형태', () => {
  const dps = (skillId: string, dir: 'a' | 'b', count: number, variant: boolean, sc: string) => {
    const spec = { skillId, dir, step: 4, lines: { blade: 50, rapid: 20 } };
    const st = setupState(f, spec);
    st.counts[formLine(f, dir).id] = count;
    const ev = evaluateExpedition(data, f, laddersFile, { ...st, ...(variant ? { variants: [dir] } : {}) }, setupTree(f, spec));
    return ev.scenarios.find((r) => r.scenario.id === sc)!.rotation.dps;
  };
  const counts = [5, 15, 40, 60, 100];

  it.each(skills)('%s: 소탕 변종(집중형)은 무리 DPS가 원래와 같고(±5%) 한 대상에게는 같거나 더 셈', (id) => {
    for (const n of counts) {
      const r = dps(id, 'b', n, true, f.pacing.sweepScenario) / dps(id, 'b', n, false, f.pacing.sweepScenario);
      expect(r, `구매 ${n}`).toBeGreaterThan(0.95);
      expect(r, `구매 ${n}`).toBeLessThan(1.05);
      expect(dps(id, 'b', n, true, 'single')).toBeGreaterThanOrEqual(dps(id, 'b', n, false, 'single') * 0.999);
    }
  });

  it.each(skills)('%s: 결투 변종(파쇄형)은 주 대상 피해가 조금 낮고(88~96%) 여럿에게는 더 셈', (id) => {
    for (const n of counts) {
      const r = dps(id, 'a', n, true, 'single') / dps(id, 'a', n, false, 'single');
      expect(r, `구매 ${n}`).toBeGreaterThan(0.88);
      expect(r, `구매 ${n}`).toBeLessThan(0.96);
      expect(dps(id, 'a', n, true, 'crowd')).toBeGreaterThan(dps(id, 'a', n, false, 'crowd') * 1.05);
    }
  });

  it('커널 트리로 연 형태만 켤 수 있고, 켠 것만 다이브에 실림', () => {
    const id = skills[0]!;
    const m = withPoints(reboot(f, ready())!, 100);
    expect(toggleVariant(f, m, id, 'b')).toBeNull();
    const open = buyKernel(f, m, 'k_variant_b')!;
    const on = toggleVariant(f, open, id, 'b')!;
    expect(legacyOf(f, on, id).variants).toEqual(['b']);
    expect(legacyOf(f, on, skills[1]!).variants).toBeUndefined();
    expect(toggleVariant(f, on, id, 'a')).toBeNull();
    expect(legacyOf(f, toggleVariant(f, on, id, 'b')!, id).variants).toBeUndefined();
  });
});
