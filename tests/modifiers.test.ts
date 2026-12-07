import { describe, expect, it } from 'vitest';
import { emptyLoadout, loadGameData } from '../src/core/data/gameData';
import type { Loadout } from '../src/core/data/types';
import { breakthroughLevel, collectModifiers, equip, getSetStatuses } from '../src/core/items/loadout';
import { computeCharacter, computeSkill } from '../src/core/modifiers/pipeline';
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

describe('장비 등급', () => {
  // 픽스처 등급: 일반(0) 희귀(1, 돌파) 영웅(2) 전설(3, 돌파), 아이템 하나당 공격력 +0/+10/+20/+30
  const raw = makeFixture();
  const pct = (value: number) => ({ kind: 'stat' as const, scope: 'skill' as const, target: 'skill_bolt', stat: 'damage' as const, op: 'percent' as const, value });
  raw.items.find((i) => i.id === 'item_set_helmet')!.breakthrough = [[pct(0.1)], [pct(0.2)]];
  raw.sets[0]!.breakthrough = { '2': [[pct(1)], [pct(2)]], '4': [[pct(10)]] };
  const d = loadGameData(raw);
  const pieces = setPieces(4);
  const damage = (grades: Record<string, number>) => computeSkill(d.skills.get('skill_bolt')!, collectModifiers(d, pieces, grades)).stats.damage;

  it('돌파 단계 = 지난 돌파 등급 수', () => {
    expect([0, 1, 2, 3].map((g) => breakthroughLevel(d, g))).toEqual([0, 1, 1, 2]);
  });

  it('아이템마다 그 등급의 공격력이 더해짐 (세트·단일 같은 값)', () => {
    const attack = (grades: Record<string, number>) => computeCharacter(d.raw.classDef, collectModifiers(d, pieces, grades)).attack;
    expect(attack({})).toBeCloseTo(100 + 4 * 10);
    expect(attack({ item_set_helmet: 3, item_set_chest: 1 })).toBeCloseTo(100 + 4 * 10 + 30 + 10);
  });

  it('세트 n피스 단계의 등급 = 등급이 높은 피스 n개 중 가장 낮은 등급', () => {
    const st = getSetStatuses(d, pieces, { item_set_helmet: 3, item_set_chest: 3, item_set_gloves: 1 })[0]!;
    expect(st.tierGrades).toEqual({ 2: 3, 3: 1, 4: 0 });
  });

  it('돌파 수정자는 단계만큼 누적 (아이템은 자기 등급, 세트는 그 단계 등급)', () => {
    // 모두 일반: 세트 2피스 피해 +100%만 → 2 × 2
    expect(damage({})).toBeCloseTo(4);
    // 투구만 전설(돌파 2): 투구 +0.1 +0.2, 세트 2피스 등급은 두 번째로 높은 피스(일반)라 돌파 없음
    expect(damage({ item_set_helmet: 3 })).toBeCloseTo(2 * (1 + 1 + 0.3));
    // 두 피스 전설: 세트 2피스 돌파 2단계(+1 +2)
    expect(damage({ item_set_helmet: 3, item_set_chest: 3 })).toBeCloseTo(2 * (1 + 1 + 0.3 + 3));
    // 네 피스 희귀: 투구 돌파 1(+0.1), 2피스 돌파 1(+1), 4피스 돌파 1(+10)
    expect(damage({ item_set_helmet: 1, item_set_chest: 1, item_set_gloves: 1, item_set_boots: 1 })).toBeCloseTo(2 * (1 + 1 + 0.1 + 1 + 10));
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
