import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { itemFocusLabel, setFocusLabel } from '../src/core/items/labels';

// 실제 데이터 기준으로 안내 문구가 나오는지 확인합니다.
describe('장비 특화 구분자', () => {
  const data = loadGameData(rawGameData);

  it('스킬 특화 세트는 "스킬 이름 특화"로 안내한다', () => {
    expect(setFocusLabel(data, data.sets.get('set_storm_whirl_armor')!)).toBe('회오리 베기 특화');
    expect(itemFocusLabel(data, data.items.get('item_storm_whirl_helmet')!)).toBe('세트 · 회오리 베기 특화');
  });

  it('태그 계열 세트는 "태그 이름 계열"로 안내한다', () => {
    expect(setFocusLabel(data, data.sets.get('set_blade_dance_acc')!)).toBe('검술 계열');
  });

  it('무기는 스킬과 방향을, 단일 장비는 구분자 없이 안내한다', () => {
    expect(itemFocusLabel(data, data.items.get('item_whirl_condense_blade')!)).toBe('회오리 베기 a방향');
    expect(itemFocusLabel(data, data.items.get('item_power_ring')!)).toBe('');
  });

  it('모든 세트에 구분자가 있다', () => {
    for (const set of data.sets.values()) expect(setFocusLabel(data, set)).not.toBe('');
  });
});
