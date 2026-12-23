import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { simulateRun, spendSoul } from '../src/core/expedition/pacing';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { bossCore, bossSoulFor, gateTimeLimit, newExpedition, repeatFactor, soulFor } from '../src/core/expedition/state';
import { finishExpedition, fluxDepth, newMeta, skillProgress } from '../src/core/meta/meta';
import { applyFastForward, planFastForward } from '../src/core/meta/offline';
import { fluxAllowed, newFlux, sanitizeFlux, spendFlux, tickFlux } from '../src/core/meta/flux';

/** 저장 시간 (타임 플럭스, data/expedition.json flux): 떠나 있던 시간이 쌓이고 기록 구간에서만 배속으로 씀 */
describe('저장 시간', () => {
  const T0 = 1_000_000_000;
  it('게임이 돌고 있는 동안(프레임 간격)은 쌓이지 않고, 떠나 있던 시간은 쌓임 (상한까지)', () => {
    let s = tickFlux(f, newFlux(), T0);
    expect(s.bank).toBe(0);
    for (let i = 1; i <= 600; i++) s = tickFlux(f, s, T0 + i * 16);
    expect(s.bank).toBe(0);
    s = tickFlux(f, s, s.lastSeen + 3600_000);
    expect(s.bank).toBeCloseTo(3600 * f.flux.offlineRate);
    s = tickFlux(f, s, s.lastSeen + 1000 * 3600 * 1000);
    expect(s.bank).toBe(f.flux.capSeconds);
  });

  it('쓰면 줄고 0 아래로 내려가지 않음', () => {
    expect(spendFlux({ bank: 10, lastSeen: T0 }, 4).bank).toBe(6);
    expect(spendFlux({ bank: 10, lastSeen: T0 }, 40).bank).toBe(0);
  });

  it('새 깊이를 뚫는 것은 손으로: 배속·자동 조종은 최고 기록보다 얕은 깊이에서만, 도전 출정은 안 됨', () => {
    expect(fluxAllowed(1, 0, false)).toBe(false);
    expect(fluxAllowed(39, 40, false)).toBe(true);
    expect(fluxAllowed(40, 40, false)).toBe(false);
    expect(fluxAllowed(41, 40, false)).toBe(false);
    expect(fluxAllowed(10, 40, true)).toBe(false);
  });

  it('계정 기록 구간: 업로드한 스킬이 있으면 새 스킬도 그 기록 × accountZone 전까지, 없으면 자기 기록만', () => {
    const [a, b] = f.mainSkills as [string, string];
    const prog = (bestDepth: number) => ({ ...skillProgress(newMeta(f), a), bestDepth });
    const none = { ...newMeta(f), skills: { [a]: prog(101) } };
    expect(fluxDepth(f, none, b)).toBe(0);
    const up = { ...none, graduated: [a] };
    expect(fluxDepth(f, up, b)).toBe(Math.floor(101 * f.flux.accountZone));
    expect(fluxDepth(f, up, a)).toBe(101);
    expect(fluxDepth(f, { ...up, skills: { ...up.skills, [b]: prog(70) } }, b)).toBe(70);
  });

  it('저장 정리와 시작 지급: 기록이 없거나 지급 전의 저장이면 startBank를 한 번 채우고, 받은 뒤에는 다시 채우지 않음. 상한 위로는 더 쌓이지 않되 깎지도 않음', () => {
    const start = f.flux.startBank ?? 0;
    const top = Math.max(f.flux.capSeconds, start);
    expect(sanitizeFlux(null, f)).toEqual({ bank: start, lastSeen: 0, granted: true });
    expect(sanitizeFlux({ bank: -5, lastSeen: 'x' }, f)).toEqual({ bank: start, lastSeen: 0, granted: true });
    expect(sanitizeFlux({ bank: 100, lastSeen: T0, granted: true }, f)).toEqual({ bank: 100, lastSeen: T0, granted: true });
    expect(sanitizeFlux({ bank: 1e12, lastSeen: T0, granted: true }, f).bank).toBe(top);
    // 상한보다 많이 가진 채로 떠나 있어도 줄지 않고 늘지도 않음
    const rich = { bank: top, lastSeen: T0, granted: true };
    expect(tickFlux(f, rich, T0 + 3600 * 1000).bank).toBe(top);
  });

  it('오프라인 빨리 감기: 기록 깊이에서 멈추고 검혼만 쌓임 (기록·해금은 그대로), 저장 시간이 모자라면 0번', () => {
    const data = loadGameData(rawGameData);
    const skill = f.mainSkills[0]!;
    // 기록이 없으면 못 씀
    expect(planFastForward(data, f, laddersFile, newMeta(f), f.flux.capSeconds).dives).toBe(0);
    // 출정 세 번 한 계정
    let meta = newMeta(f);
    for (let run = 1; run <= 3; run++) {
      const { state } = simulateRun(data, f, laddersFile, meta, { skillId: skill }, run);
      meta = spendSoul(f, finishExpedition(f, meta, state).meta, skill);
    }
    const before = skillProgress(meta, skill);
    const plan = planFastForward(data, f, laddersFile, meta, f.flux.capSeconds);
    console.log('빨리 감기', { best: before.bestDepth, soulEarned: before.soulEarned, ...plan });
    expect(plan.depth).toBeLessThanOrEqual(before.bestDepth);
    expect(plan.dives).toBeGreaterThan(0);
    expect(plan.spend).toBeLessThanOrEqual(f.flux.capSeconds);
    expect(plan.spend).toBeCloseTo((plan.dives * plan.time) / f.flux.offlineEfficiency);
    const after = applyFastForward(meta, plan);
    const p = skillProgress(after, skill);
    expect(p.soul).toBe(before.soul + plan.soul);
    expect(p.soulEarned).toBe(before.soulEarned + plan.soul);
    expect(p.bestDepth).toBe(before.bestDepth);
    expect(after.automation).toEqual(meta.automation);
    // 한 번에 드는 저장 시간보다 적으면 0번
    expect(planFastForward(data, f, laddersFile, meta, plan.time / f.flux.offlineEfficiency - 1).dives).toBe(0);
  }, 60000);

  it('보스 코어: 관문 보스마다 그 깊이 검혼 가치 × bossCore (시간과 무관, 최종 방화벽은 체력 배율 ÷ 제한 시간 배율만큼 더), 반복 출정 감소를 받지 않음', () => {
    const skill = f.mainSkills[0]!;
    const fin = f.gate.finals!.find((x) => x.upload)!;
    expect(bossCore(f, 100)).toBeCloseTo(f.soul.base * Math.pow(f.soul.growth, 100 - f.soul.minDepth) * f.soul.bossCore);
    // 최종 방화벽: 체력 배율 ÷ 제한 시간 배율 (요구 화력 = 난이도만큼)
    expect(bossCore(f, fin.after, true)).toBeCloseTo((bossCore(f, fin.after) * fin.hpScale) / (fin.timeScale ?? 1));
    // 최종 방화벽 제한 시간: 깊이 100 아이기스 3분, 케르베로스 5분
    expect(gateTimeLimit(f, {}, fin.after, true)).toBe(180);
    expect(gateTimeLimit(f, {}, f.gate.finals!.find((x) => x.unlock)!.after, true)).toBe(300);
    expect(gateTimeLimit(f, {}, fin.after)).toBe(f.gate.timeLimit);
    expect(bossCore(f, 1)).toBe(0);
    // 깊은 보스가 훨씬 값짐 (얕은 보스만 도는 것은 이득이 없음)
    expect(bossCore(f, 100) / bossCore(f, 55)).toBeGreaterThan(40);
    // 기록을 넘지 못하고 금방 끝난 출정도 보스 코어는 그대로 받음
    const best = { ...newMeta(f), skills: { [skill]: { ...skillProgress(newMeta(f), skill), bestDepth: 100 } } };
    const r = finishExpedition(f, best, { ...newExpedition(f, skill, {}, 0), maxDepth: 100, time: 0, bossSoul: 1234.5 });
    expect(r.summary).toMatchObject({ soul: 1234, bossSoul: 1234, record: false });
    // 무결성 벌점은 받음
    expect(bossSoulFor(f, 1000, 2)).toBe(Math.floor(1000 * (1 - f.integrity.soulLoss * 2)));
  });

  it('반복 출정은 시간 비례: 기록을 넘지 못한 출정의 검혼 × 진행 시간 ÷ repeatSeconds (최대 전부), 횟수로는 줄지 않고 기록을 넘으면 늘 전부', () => {
    const skill = f.mainSkills[0]!;
    const R = f.soul.repeatSeconds;
    const dive = (meta: ReturnType<typeof newMeta>, maxDepth: number, time: number) => finishExpedition(f, meta, { ...newExpedition(f, skill, {}, 0), maxDepth, time });
    const full = soulFor(f, 40);
    let r = dive(newMeta(f), 40, 30);
    expect(r.summary).toMatchObject({ soul: full, record: true });
    expect(r.summary.repeat).toBeUndefined();
    // 짧게 끝난 반복 출정은 그만큼만, 몇 번을 해도 같은 비율 (반복 성장을 막지 않음)
    for (let i = 0; i < 5; i++) {
      r = dive(r.meta, 40, R / 4);
      expect(r.summary).toMatchObject({ soul: Math.floor(full * 0.25), record: false, repeat: 0.25 });
    }
    // 충분히 오래 싸운 반복 출정은 전부
    expect(dive(r.meta, 40, R * 2).summary.soul).toBe(full);
    expect(repeatFactor(f, 0)).toBe(0);
    r = dive(r.meta, 41, 10);
    expect(r.summary).toMatchObject({ soul: soulFor(f, 41), record: true });
  });
});
