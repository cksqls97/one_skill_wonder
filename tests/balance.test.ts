import { describe, expect, it } from 'vitest';
import { runBalanceChecks, runGradeChecks } from '../src/core/balance/checks';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData, resolveBuild } from '../src/core/data/gameData';
import { awakeningGains } from '../src/game/scenes/farmUi';
import { grantItem, startingProgress } from '../src/core/progress/progress';
import { dungeonsFile } from '../src/core/loot/rawDungeons';
import { getAwakenings, uniformGrades, withModules } from '../src/core/items/loadout';
import { rawGameData } from '../src/core/data/rawData';

// 실제 데이터(data/*.json)가 밸런스 규칙을 지키는지 확인합니다.
const data = loadGameData(rawGameData);

describe('밸런스 검증 (실제 데이터)', () => {
  const report = runBalanceChecks(data);
  for (const check of report.checks) {
    it(check.name, () => {
      expect(check.pass, check.detail).toBe(true);
    });
  }
});

// 세팅 규칙은 모든 등급에서 (같은 등급 풀세트). 실패한 검사만 따로 보여 줌
describe('밸런스 검증 (등급별)', () => {
  data.raw.grades.grades.forEach((g, i) => {
    if (i === 0) return;
    it(`${g.name} 등급`, () => {
      const failed = runBalanceChecks(data, i).checks.filter((c) => !c.pass);
      expect(failed.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
    });
  });
});

describe('등급 성장 (실제 데이터)', () => {
  for (const check of runGradeChecks(data)) {
    it(check.name, () => {
      expect(check.pass, check.detail).toBe(true);
    });
  }
});

describe('세트 각성 (실제 데이터)', () => {
  const noAwakening = loadGameData({ ...rawGameData, grades: { ...rawGameData.grades, awakening: { ...rawGameData.grades.awakening, share: 0 } } });
  const top = data.raw.grades.grades.length - 1;

  it('같은 등급 풀세트의 전투력은 각성이 없을 때와 같음 (등급 공격력을 나눠 줄 뿐)', () => {
    for (const sk of data.raw.balance.skills) {
      for (const b of [sk.aa, sk.bb, sk.ab, sk.ba]) {
        const lo = withModules(data, resolveBuild(data, b));
        for (const g of [1, 4, top]) {
          const gr = uniformGrades(data, g);
          expect(evaluate(data, lo, gr).combatPower).toBeCloseTo(evaluate(noAwakening, lo, gr).combatPower, 3);
        }
      }
    }
  });

  it('묶음의 마지막 피스를 올리는 순간이 다른 피스보다 크게 오름 (방어구·장신구·무기 짝)', () => {
    const sk = data.raw.balance.skills[0]!;
    const lo = withModules(data, resolveBuild(data, sk.aa));
    const groups = [['helmet', 'chest', 'gloves', 'boots'], ['necklace', 'ring', 'earring'], ['weapon', 'subweapon']];
    const base = uniformGrades(data, 4);
    let gr = { ...base };
    for (const slots of groups) {
      const gains = slots.map((slot) => {
        const before = evaluate(data, lo, gr).combatPower;
        gr = { ...gr, [lo[slot]!]: 5 };
        return evaluate(data, lo, gr).combatPower / before - 1;
      });
      const last = gains.at(-1)!;
      for (const g of gains.slice(0, -1)) expect(last).toBeGreaterThan(g * 2.5);
    }
  });

  it('각성 묶음: 세트는 효과가 켜진 피스(2개 이상), 무기·보조무기는 둘 다 낄 때만, 등급은 가장 낮은 피스', () => {
    const sk = data.raw.balance.skills[0]!;
    const lo = resolveBuild(data, sk.aa);
    const other = resolveBuild(data, data.raw.balance.skills[1]!.aa);
    // 방어구 2 + 2 섞기: 세트 묶음 둘, 1피스는 묶음 없음
    const mixed = { ...lo, gloves: other.gloves!, boots: other.boots! };
    const sets = getAwakenings(data, mixed).filter((a) => a.kind === 'set');
    expect(sets.map((a) => a.slotIds.length).sort()).toEqual([2, 2, 3]);
    const single = { ...lo, boots: other.boots! };
    expect(getAwakenings(data, single).filter((a) => a.kind === 'set').map((a) => a.slotIds.length).sort()).toEqual([3, 3]);
    expect(getAwakenings(data, { ...lo, subweapon: null }).some((a) => a.kind === 'pair')).toBe(false);
    const gr = { ...uniformGrades(data, 5), [lo.chest!]: 3 };
    const armor = getAwakenings(data, lo, gr).find((a) => a.slotIds.includes('chest'))!;
    expect(armor.grade).toBe(3);
    expect(armor.next!.slotIds).toEqual(['chest']);
  });

  it('드랍으로 묶음의 마지막 피스 등급이 오르면 각성 알림 (정비소·던전 공통)', () => {
    let s = startingProgress(data);
    const armor = ['helmet', 'chest', 'gloves', 'boots'].map((slot) => s.loadout[slot]!);
    for (const id of armor.slice(0, 3)) s = grantItem(data, dungeonsFile, s, id, 1).state;
    expect(awakeningGains(data, startingProgress(data), s)).toEqual([]);
    const after = grantItem(data, dungeonsFile, s, armor[3]!, 1).state;
    const gains = awakeningGains(data, s, after);
    expect(gains).toHaveLength(1);
    expect(gains[0]!.text).toContain('각성!');
  });
});
