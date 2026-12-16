import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { simulateKernel } from '../src/core/expedition/pacing';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { fusionVersion } from '../src/core/expedition/state';
import { kernelNodeCost, kernelOverrides, newKernel } from '../src/core/meta/kernel';
import {
  allTimeBest, buyKernel, effectiveFile, fluxDepth, legacyOf, newMeta, reboot, rebootBlock, rebootPoints, sanitizeMeta,
  selectContract, setProgram, type MetaState,
} from '../src/core/meta/meta';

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
    expect(setProgram(f, b, null)!.kernel.program).toBeNull();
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
