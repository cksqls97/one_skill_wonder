import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { simulateRun, spendSoul } from '../src/core/expedition/pacing';
import { bossCurve, comboGateMult, evaluateExpedition, gateBossHp, gateFightSeconds, gateTimeLimit, soulBonus } from '../src/core/expedition/state';
import { finishExpedition, graduateBlock, newMeta } from '../src/core/meta/meta';

/**
 * 성장 곡선 (2026-12-25 사용자: 만난 횟수로 보스를 강하게·약하게 하지 말고 성장 곡선으로).
 * 보스 체력은 깊이마다 고정이고(gate.curve), 로그아웃해서 번 코어(soul.bonusPower)가 다음 보스를 넘게 함.
 * 첫 스킬 한 바퀴를 페이싱 시뮬레이션으로 돌려 방화벽에 도전할 때마다 이론 시간 ÷ 제한 시간을 잼
 */
const data = loadGameData(rawGameData);
type Try = { run: number; ratio: number };
const tries = new Map<string, Try[]>();
const depths: number[] = [];
{
  const skillId = f.mainSkills[0]!;
  let meta = { ...newMeta(f), current: skillId };
  for (let run = 1; run <= 40 && graduateBlock(f, meta, skillId) !== null; run++) {
    const { state } = simulateRun(
      data,
      f,
      laddersFile,
      meta,
      {
        skillId,
        observe: (kind, s, tree, soul, final = false) => {
          if (kind !== 'gate') return;
          const ev = evaluateExpedition(data, f, laddersFile, { ...s, dir: 'a' }, tree, soul);
          const dps = ev.scenarios.find((x) => x.scenario.id === 'single')!.rotation.dps * f.pacing.singleEfficiency * (1 + (comboGateMult(f, 'b', 999) - 1) * f.pacing.comboEfficiency);
          const seconds = gateFightSeconds(f, s.depth, dps, ev.ultimate?.damage ?? 0, final, final ? data.raw.ultimates.cooldown : 0);
          const key = `${final ? 'F' : ''}${s.depth}`;
          tries.set(key, [...(tries.get(key) ?? []), { run, ratio: seconds / gateTimeLimit(f, tree, s.depth, final) }]);
        },
      },
      run,
    );
    meta = spendSoul(f, finishExpedition(f, meta, state).meta, skillId);
    depths.push(state.maxDepth);
  }
}
const gates = Array.from({ length: f.inheritance.depth / f.gate.every }, (_, i) => String((i + 1) * f.gate.every));
/** 그 보스를 처음 넘은 도전 */
const won = (key: string) => tries.get(key)!.find((t) => t.ratio <= 1)!;

describe('보스 성장 곡선', () => {
  it('보스 체력은 깊이마다 고정이고 깊을수록 단단함, 번 코어의 보너스는 제곱', () => {
    for (let i = 1; i < f.gate.curve.length; i++) expect(f.gate.curve[i]!).toBeGreaterThanOrEqual(f.gate.curve[i - 1]!);
    for (let d = f.gate.every; d < 300; d += f.gate.every) expect(gateBossHp(f, d + f.gate.every)).toBeGreaterThan(gateBossHp(f, d));
    expect(bossCurve(f, 9999)).toBe(f.gate.curve.at(-1));
    expect(soulBonus(f, 0)).toBe(1);
  });

  it('처음 넘을 때는 빠듯하고(평균 제한 시간의 75% 이상), 다음 다이브에는 평균 절반 안, 두 다이브 뒤에는 40% 안으로 쉬워짐', () => {
    const next: number[] = [];
    for (const d of gates.slice(1)) {
      const w = won(d);
      expect(w.ratio, `방화벽 ${d}`).toBeGreaterThan(0.5);
      const later = (n: number) => tries.get(d)!.find((t) => t.run === w.run + n)?.ratio;
      if (later(1) !== undefined) next.push(later(1)!);
      expect(later(2) ?? 0, `방화벽 ${d} 두 다이브 뒤`).toBeLessThan(0.4);
    }
    const mean = gates.reduce((a, d) => a + won(d).ratio, 0) / gates.length;
    expect(mean).toBeGreaterThan(0.75);
    expect(Math.max(...next)).toBeLessThan(0.8);
    expect(next.reduce((a, x) => a + x, 0) / next.length).toBeLessThan(0.5);
  });

  it('새 보스를 넘은 다이브에서 다음 새 보스는 제한 시간의 1.5배 넘게 걸림 (로그아웃해야 넘음)', () => {
    for (let i = 1; i < gates.length - 1; i++) {
      const w = won(gates[i]!);
      const next = tries.get(gates[i + 1]!)!.find((t) => t.run === w.run);
      if (next) expect(next.ratio, `방화벽 ${gates[i]} 뒤의 ${gates[i + 1]}`).toBeGreaterThan(1.5);
    }
  });

  it('아이기스는 처음 만나면 제한 시간의 1.3배 넘게 걸려 못 넘고, 두 번째 만남에 빠듯하게 넘음', () => {
    for (const fg of f.gate.finals!.filter((x) => x.after <= f.inheritance.depth)) {
      const rs = tries.get(`F${fg.after}`)!.map((t) => t.ratio);
      expect(rs[0]!, fg.label).toBeGreaterThan(1.3);
      expect(rs[1]!, fg.label).toBeGreaterThan(0.75);
      expect(rs[1]!, fg.label).toBeLessThanOrEqual(1);
    }
  });

  it('첫 스킬의 다이브마다 더 깊어지거나 특별 보스에 도전함', () => {
    let best = 0;
    depths.forEach((d, i) => {
      const final = [...tries].some(([k, ts]) => k.startsWith('F') && ts.some((t) => t.run === i + 1));
      expect(d > best || final, `다이브 ${i + 1} (깊이 ${d})`).toBe(true);
      best = Math.max(best, d);
    });
  });
});
