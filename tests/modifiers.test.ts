import { describe, expect, it } from 'vitest';
import { emptyLoadout, loadGameData } from '../src/core/data/gameData';
import type { Loadout } from '../src/core/data/types';
import { collectModifiers, equip, getSetStatuses } from '../src/core/items/loadout';
import { computeSkill } from '../src/core/modifiers/pipeline';
import { makeFixture } from './fixture';

const data = loadGameData(makeFixture());
const bolt = data.skills.get('skill_bolt')!;
const boltWith = (loadout: Loadout) => computeSkill(bolt, collectModifiers(data, loadout));
const withItems = (entries: [string, string][]) =>
  entries.reduce((l, [slot, item]) => equip(data, l, slot, item), emptyLoadout(data));
const setPieces = (n: number) =>
  withItems(['helmet', 'chest', 'gloves', 'boots'].slice(0, n).map((s): [string, string] => [s, `item_set_${s}`]));

describe('수정자 합산 (B 방식)', () => {
  it('범용 %와 태그 %는 서로 곱하지 않고 더한다', () => {
    const r = boltWith(withItems([['ring_1', 'item_ring_fire'], ['ring_2', 'item_ring_global']]));
    // 2 × (1 + 0.5 + 0.5) = 4  (곱하기였다면 2 × 1.5 × 1.5 = 4.5)
    expect(r.stats.damage).toBeCloseTo(4);
  });

  it('쿨타임은 회복 속도 방식: 기본 ÷ (1 + 합)', () => {
    expect(boltWith(setPieces(3)).stats.cooldown).toBeCloseTo(2); // 4 ÷ (1 + 1)
  });

  it('태그가 맞지 않는 스킬에는 태그 수정자가 붙지 않는다', () => {
    const loadout = withItems([['ring_1', 'item_ring_fire']]);
    const basic = computeSkill(data.skills.get('skill_basic')!, collectModifiers(data, loadout));
    expect(basic.stats.damage).toBeCloseTo(1);
    expect(basic.applied).toHaveLength(0);
  });
});

describe('세트 단계', () => {
  it.each([1, 2, 3, 4])('%i피스 장착 시 그 이하 단계만 활성화', (n) => {
    const status = getSetStatuses(data, setPieces(n))[0]!;
    expect(status.count).toBe(n);
    expect(status.activeTiers).toEqual([2, 3, 4].filter((t) => t <= n));
  });

  it('해제하면 단계가 다시 꺼진다', () => {
    let loadout = setPieces(2);
    expect(boltWith(loadout).stats.damage).toBeCloseTo(4); // 2 × (1 + 1)
    loadout = equip(data, loadout, 'chest', null);
    expect(boltWith(loadout).stats.damage).toBeCloseTo(2);
  });

  it('같은 아이템을 두 부위에 껴도 1피스로 센다', () => {
    const raw = makeFixture();
    raw.sets[0]!.group = 'accessory';
    raw.items.push({
      id: 'item_set_ring',
      name: '세트 반지',
      slotType: 'ring',
      setId: 'set_test',
      modifiers: [],
    });
    // 검증을 거치지 않고 집계만 확인 (그룹이 섞인 가짜 데이터라서)
    const d = { ...data, items: new Map(raw.items.map((i) => [i.id, i])), sets: new Map(raw.sets.map((s) => [s.id, s])) };
    const loadout = { ...emptyLoadout(data), ring_1: 'item_set_ring', ring_2: 'item_set_ring' };
    expect(getSetStatuses(d, loadout)[0]!.count).toBe(1);
  });

  it('부위가 맞지 않는 장착은 거부한다', () => {
    expect(() => equip(data, emptyLoadout(data), 'helmet', 'item_ring_fire')).toThrow();
  });
});

describe('형태 변화와 조건부 수정자', () => {
  it('분열 형태 변화가 없으면 분열 파라미터 수정과 분열 조건부 수정자는 비활성으로 표시된다', () => {
    const r = boltWith(setPieces(4));
    // 4피스 자체의 형태 변화(검흔)만 붙어 있음
    expect(r.behaviors.map((b) => b.type)).toEqual(['mark']);
    expect(r.stats.hitCount).toBe(1);
    const inactive = r.applied.filter((a) => !a.active);
    expect(inactive).toHaveLength(2);
    expect(inactive.every((a) => a.reason?.includes('split'))).toBe(true);
  });

  it('형태 변화가 있으면 파라미터와 조건부 수정자가 적용된다', () => {
    const r = boltWith(equip(data, setPieces(4), 'weapon', 'item_split_staff'));
    expect(r.behaviors).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'split', params: { count: 5, damageRatio: 1, overflow: 0 } })]),
    );
    expect(r.stats.hitCount).toBe(2);
    expect(r.applied.every((a) => a.active)).toBe(true);
  });

  it('수정자 목록은 범용 → 태그 → 스킬 → 형태 변화 순서로 정렬된다', () => {
    const loadout = equip(data, equip(data, setPieces(4), 'weapon', 'item_split_staff'), 'ring_1', 'item_ring_fire');
    const order = ['global', 'tag', 'skill', 'behavior'];
    const stages = boltWith(loadout).applied.map((a) => order.indexOf(a.stage));
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
  });
});
