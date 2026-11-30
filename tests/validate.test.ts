import { describe, expect, it } from 'vitest';
import { DataValidationError, loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { validateGameData } from '../src/core/data/validate';
import { makeFixture } from './fixture';

describe('데이터 검증', () => {
  it('실제 데이터(data/*.json)는 오류가 없다', () => {
    expect(validateGameData(rawGameData)).toEqual([]);
  });

  it('세트 단품에 깡옵션 외 효과가 붙으면 오류', () => {
    const raw = makeFixture();
    raw.items[0]!.modifiers.push({ kind: 'stat', scope: 'tag', target: 'fire', stat: 'damage', op: 'percent', value: 0.1 });
    expect(validateGameData(raw).join()).toContain('깡옵션');
  });

  it('무기 그룹에 세트를 만들면 오류', () => {
    const raw = makeFixture();
    raw.sets.push({
      id: 'set_weapon',
      name: '무기 세트',
      group: 'weapon',
      focus: { scope: 'skill', target: 'skill_bolt' },
      tiers: {},
    });
    expect(validateGameData(raw).join()).toContain('세트를 가질 수 없음');
  });

  it('존재하지 않는 태그, 스킬, 형태 변화 파라미터를 잡아낸다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_bad',
      name: '잘못된 아이템',
      slotType: 'ring',
      modifiers: [
        { kind: 'stat', scope: 'tag', target: 'no_such_tag', stat: 'damage', op: 'percent', value: 0.1 },
        { kind: 'stat', scope: 'skill', target: 'skill_none', stat: 'damage', op: 'percent', value: 0.1 },
        { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'split', params: { count: 2 } },
      ],
    });
    const errors = validateGameData(raw).join('\n');
    expect(errors).toContain('no_such_tag');
    expect(errors).toContain('skill_none');
    expect(errors).toContain('split.damageRatio');
  });

  it('허용되지 않는 연산과 음수 속도를 잡아낸다', () => {
    const raw = makeFixture();
    raw.items.push({
      id: 'item_bad2',
      name: '잘못된 아이템2',
      slotType: 'ring',
      modifiers: [
        { kind: 'stat', scope: 'global', stat: 'damage', op: 'flat', value: 1 },
        { kind: 'stat', scope: 'global', stat: 'cooldown', op: 'percent', value: -0.2 },
      ],
    });
    const errors = validateGameData(raw).join('\n');
    expect(errors).toContain('damage에는 flat를 쓸 수 없음');
    expect(errors).toContain('속도 %는 0보다 커야 함');
  });

  describe('세트 특화 구분자', () => {
    it('구분자가 없으면 오류', () => {
      const raw = makeFixture();
      delete (raw.sets[0] as { focus?: unknown }).focus;
      expect(validateGameData(raw).join()).toContain('특화 구분자(focus)가 없음');
    });

    it('스킬 특화 세트에 다른 스킬 대상 효과가 있으면 오류', () => {
      const raw = makeFixture();
      raw.sets[0]!.tiers['2']!.push({
        kind: 'stat',
        scope: 'skill',
        target: 'skill_basic',
        stat: 'damage',
        op: 'percent',
        value: 0.1,
      });
      expect(validateGameData(raw).join()).toContain('다른 스킬 대상 효과');
    });

    it('태그 계열 세트에 스킬 전용이나 다른 태그 효과가 있으면 오류', () => {
      const raw = makeFixture();
      raw.sets[0]!.focus = { scope: 'tag', target: 'fire' };
      expect(validateGameData(raw).join()).toContain('그 태그와 범용 효과만');
    });

    it('그룹의 세트 단계가 부위 수보다 크면 오류', () => {
      const raw = makeFixture();
      raw.slots.groups.find((g) => g.id === 'accessory')!.setTiers = [2, 3];
      expect(validateGameData(raw).join()).toContain('부위가 2개인데 3피스 단계');
    });
  });

  describe('세트 단계별 효과 종류', () => {
    it('마지막 단계 전에 형태 변화를 넣으면 오류', () => {
      const raw = makeFixture();
      raw.sets[0]!.tiers['3']!.push({
        kind: 'behavior',
        scope: 'skill',
        target: 'skill_bolt',
        behavior: 'echo',
        params: { repeats: 1, damageRatio: 0.5 },
      });
      expect(validateGameData(raw).join()).toContain('3피스: 마지막 단계(4피스) 전에는 능력치 변화만');
    });

    it('마지막 단계 전에 형태 변화 파라미터 수정을 넣어도 오류', () => {
      const raw = makeFixture();
      raw.sets[0]!.tiers['2']!.push({
        kind: 'behaviorParam',
        scope: 'skill',
        target: 'skill_bolt',
        behavior: 'split',
        param: 'count',
        op: 'flat',
        value: 1,
      });
      expect(validateGameData(raw).join()).toContain('2피스: 마지막 단계(4피스) 전에는 능력치 변화만');
    });

    it('마지막 단계에 형태 변화 부여가 없으면 오류', () => {
      const raw = makeFixture();
      raw.sets[0]!.tiers['4'] = [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'hitCount', op: 'flat', value: 1 }];
      expect(validateGameData(raw).join()).toContain('4피스: 마지막 단계에는 형태 변화 부여가 최소 1개 필요');
    });
  });

  describe('무기/보조무기 역할', () => {
    const item = (raw: ReturnType<typeof makeFixture>, id: string) => raw.items.find((i) => i.id === id)!;

    it('무기에 형태 변화가 없거나 깡옵션 외 효과가 있으면 오류', () => {
      const raw = makeFixture();
      item(raw, 'item_split_staff').modifiers = [
        { kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'damage', op: 'percent', value: 0.2 },
      ];
      const errors = validateGameData(raw).join('\n');
      expect(errors).toContain('형태 변화 부여를 정확히 1개');
      expect(errors).toContain('깡옵션, 그 스킬의 쿨타임 회복, 형태 변화 부여만');
    });

    it('보조무기가 형태 변화를 부여하면 오류', () => {
      const raw = makeFixture();
      item(raw, 'item_split_orb').modifiers.push({
        kind: 'behavior',
        scope: 'skill',
        target: 'skill_bolt',
        behavior: 'split',
        params: { count: 2, focus: 0 },
      });
      expect(validateGameData(raw).join()).toContain('보조무기는 형태 변화를 부여할 수 없음');
    });

    it('보조무기에 같은 방향 무기의 형태 변화에 걸린 강화가 없으면 오류', () => {
      const raw = makeFixture();
      // a보조가 b무기의 형태 변화(echo)를 강화하도록 잘못 연결
      item(raw, 'item_split_orb').modifiers = [
        { kind: 'behaviorParam', scope: 'skill', target: 'skill_bolt', behavior: 'echo', param: 'repeats', op: 'flat', value: 1 },
      ];
      const errors = validateGameData(raw).join('\n');
      expect(errors).toContain('조건부 강화가 없음');
      expect(errors).toContain('아닌 조건이 걸려 있음');
    });

    it('방향마다 무기와 보조무기가 1개씩 없으면 오류', () => {
      const raw = makeFixture();
      raw.items = raw.items.filter((i) => i.id !== 'item_echo_orb');
      expect(validateGameData(raw).join()).toContain('b방향 보조무기는 정확히 1개');
    });

    it('방어구나 장신구에 강화 방향을 붙이면 오류', () => {
      const raw = makeFixture();
      item(raw, 'item_ring_fire').direction = { skillId: 'skill_bolt', dir: 'a' };
      expect(validateGameData(raw).join()).toContain('무기/보조무기에만');
    });
  });

  it('오류가 있으면 loadGameData가 예외를 던진다', () => {
    const raw = makeFixture();
    raw.classDef.skills.push('skill_missing');
    expect(() => loadGameData(raw)).toThrow(DataValidationError);
  });
});
