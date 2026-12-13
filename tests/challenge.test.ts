import { graduateDepth } from '../src/core/expedition/state';
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { applyOverrides } from '../src/core/expedition/data';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { simulateRun, spendSoul } from '../src/core/expedition/pacing';
import { fusionShares, gateTimeLimit, integrityMax, newExpedition, soulBonus } from '../src/core/expedition/state';
import { activeChallenge, challengesUnlocked, effectiveFile, finishExpedition, graduate, graduateBlock, legacyOf, META_VERSION, newMeta, sanitizeMeta, selectChallenge, type MetaState } from '../src/core/meta/meta';

/** 도전 출정 (2026-12-13, data/expedition.json challenges): 규칙을 묶은 출정, 달성은 계정 전체·한 번, 보상은 영구 */
const data = loadGameData(rawGameData);
const [FIRST, SECOND] = f.mainSkills as [string, string];
const byId = (id: string) => f.challenges.list.find((c) => c.id === id)!;
/** 도전이 열린 계정: 스킬을 모두 업로드 (첫 스킬은 최고 깊이 = 업로드 깊이, 극의 해금) */
const uploaded = (): MetaState => ({
  ...newMeta(f),
  skills: { [FIRST]: { soul: 0, soulEarned: 5000, tree: { [f.inheritance.unlock]: 1 }, bestDepth: graduateDepth(f), runs: 5 } },
  graduated: [...f.mainSkills],
  fusionSlots: [FIRST],
});
const dive = (file: typeof f, meta: MetaState, skillId: string, maxDepth: number) => {
  const p = meta.skills[skillId] ?? { tree: {}, bestDepth: 0 };
  return { ...newExpedition(file, skillId, p.tree, p.bestDepth, legacyOf(file, meta)), maxDepth };
};

describe('도전 출정', () => {
  it('열리는 조건(업로드 수) 전에는 잠겨 있고 고를 수 없음', () => {
    const fresh = newMeta(f);
    expect(challengesUnlocked(f, fresh)).toBe(false);
    expect(selectChallenge(f, fresh, f.challenges.list[0]!.id)).toBeNull();
    expect(challengesUnlocked(f, { ...uploaded(), graduated: f.mainSkills.slice(0, f.challenges.unlockGraduated - 1) })).toBe(false);
    expect(challengesUnlocked(f, uploaded())).toBe(true);
  });

  it('규칙은 그 출정의 규칙 사본에만 들어가고 원본은 그대로', () => {
    const before = JSON.stringify(f);
    const single = effectiveFile(f, [], 'challenge_single_thread');
    expect(integrityMax(single, {})).toBe(1);
    const timeout = effectiveFile(f, [], 'challenge_timeout');
    expect(gateTimeLimit(timeout, {})).toBeCloseTo(gateTimeLimit(f, {}) / 2);
    const bare = effectiveFile(f, [], 'challenge_bare');
    expect(soulBonus(bare, 5000)).toBe(1);
    expect(soulBonus(f, 5000)).toBeGreaterThan(1);
    const loadout = legacyOf(bare, uploaded()).fusion;
    expect(fusionShares(f, SECOND, loadout).total).toBeGreaterThan(0);
    expect(fusionShares(bare, SECOND, loadout)).toMatchObject({ slots: [], double: null, total: 0 });
    expect(JSON.stringify(f)).toBe(before);
    // 바꿀 것이 없으면 원본 그대로
    expect(effectiveFile(f, [])).toBe(f);
  });

  it('목표 깊이에 닿고 귀환하면 달성: 계정 전체·한 번, 다음 출정은 보통 출정으로', () => {
    const ch = byId('challenge_timeout');
    let meta = selectChallenge(f, uploaded(), ch.id)!;
    expect(activeChallenge(f, meta)?.id).toBe(ch.id);
    const file = effectiveFile(f, meta.challengesDone, ch.id);
    // 못 닿으면 걸린 채로 남음
    const fail = finishExpedition(file, meta, dive(file, meta, FIRST, ch.goalDepth - 1), 0, ch.id);
    expect(fail.summary.challenge).toEqual({ id: ch.id, reached: false, done: false });
    expect(fail.meta.challengesDone).toEqual([]);
    expect(fail.meta.challenge).toBe(ch.id);
    // 다른 스킬로 닿아도 달성 (계정 전체)
    meta = fail.meta;
    const ok = finishExpedition(file, meta, dive(file, meta, SECOND, ch.goalDepth), 0, ch.id);
    expect(ok.summary.challenge).toEqual({ id: ch.id, reached: true, done: true });
    expect(ok.meta.challengesDone).toEqual([ch.id]);
    expect(ok.meta.challenge).toBeNull();
    // 이미 달성한 도전은 다시 고를 수 없음
    expect(selectChallenge(f, ok.meta, ch.id)).toBeNull();
    // 보통 출정은 도전을 달성시키지 않음
    expect(finishExpedition(f, uploaded(), dive(f, uploaded(), FIRST, 999)).meta.challengesDone).toEqual([]);
  });

  it('보상은 달성한 뒤 모든 출정에 영구로 (피해 배수가 아닌 편의·여유)', () => {
    const all = f.challenges.list.map((c) => c.id);
    const file = effectiveFile(f, all);
    expect(integrityMax(file, {})).toBe(integrityMax(f, {}) + 1);
    expect(file.march.gateMargin).toBeGreaterThan(f.march.gateMargin);
    expect(file.march.gateMargin).toBeLessThanOrEqual(1);
    expect(file.integrity.kiLoss).toBeLessThan(f.integrity.kiLoss);
    // 무결성을 모두 잃어도 검혼이 남음 (보상 + 방벽 프로토콜까지)
    const most = integrityMax(file, Object.fromEntries(f.tree.filter((n) => (n.integrity ?? 0) > 0).map((n) => [n.id, n.maxLevel])));
    expect(file.integrity.soulLoss * most).toBeLessThan(1);
    // 피해에 닿는 값은 건드리지 않음
    for (const c of f.challenges.list) for (const o of c.reward) expect(o.path).toMatch(/^(integrity|march)\./);
    expect(soulBonus(file, 5000)).toBe(soulBonus(f, 5000));
    // 도전 출정 중에는 보상 위에 규칙이 덮임
    expect(integrityMax(effectiveFile(f, all.filter((id) => id !== 'challenge_single_thread'), 'challenge_single_thread'), {})).toBe(1);
  });

  it('없는 경로를 바꾸려 하면 오류', () => {
    expect(() => applyOverrides(f, [{ path: 'integrity.nope', op: 'set', value: 1 }])).toThrow();
  });

  it('저장 정리: 모르는 도전은 버리고, 달성한 도전·잠긴 계정의 선택은 풀림', () => {
    const id = f.challenges.list[0]!.id;
    const base = { version: META_VERSION, skills: { [FIRST]: { bestDepth: 100 } }, graduated: [...f.mainSkills] };
    expect(sanitizeMeta({ ...base, challengesDone: ['nope', id, id], challenge: id }, f, data.raw.classDef.skills)).toMatchObject({ challengesDone: [id], challenge: null });
    expect(sanitizeMeta({ ...base, challenge: id }, f, data.raw.classDef.skills).challenge).toBe(id);
    expect(sanitizeMeta({ version: META_VERSION, challenge: id }, f, data.raw.classDef.skills).challenge).toBeNull();
    // 버전 4 저장 (도전 없음)
    expect(sanitizeMeta({ version: 4, graduated: [FIRST] }, f, data.raw.classDef.skills)).toMatchObject({ challengesDone: [], challenge: null });
  });

  it('목표 깊이: 첫 업로드 직후 업로드한 스킬로 닿을 수 있음 (페이싱 시뮬레이션, 쓰러짐은 세지 않음)', () => {
    // 첫 스킬을 업로드할 때까지 보통 출정
    let meta = newMeta(f);
    for (let run = 1; run <= 30 && graduateBlock(f, meta, FIRST) !== null; run++) {
      const { state } = simulateRun(data, f, laddersFile, meta, { skillId: FIRST }, run);
      meta = spendSoul(f, finishExpedition(f, meta, state).meta, FIRST);
    }
    meta = graduate(f, meta, FIRST)!;
    for (const ch of f.challenges.list) {
      // 세 번 안에 (도전 출정으로 번 검혼도 쌓임)
      const file = effectiveFile(f, [], ch.id);
      let m = meta;
      let best = 0;
      for (let run = 1; run <= 3 && best < ch.goalDepth; run++) {
        const { state } = simulateRun(data, file, laddersFile, m, { skillId: FIRST }, run);
        best = Math.max(best, state.maxDepth);
        m = spendSoul(file, finishExpedition(file, m, state).meta, FIRST);
      }
      expect(best, ch.name).toBeGreaterThanOrEqual(ch.goalDepth);
    }
  }, 120000);
});
