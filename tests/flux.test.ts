import { describe, expect, it } from 'vitest';
import { expeditionFile as f } from '../src/core/expedition/raw';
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

  it('저장 정리: 깨진 값은 0, 상한을 넘지 않음', () => {
    expect(sanitizeFlux(null, f)).toEqual(newFlux());
    expect(sanitizeFlux({ bank: -5, lastSeen: 'x' }, f)).toEqual({ bank: 0, lastSeen: 0 });
    expect(sanitizeFlux({ bank: 1e12, lastSeen: T0 }, f)).toEqual({ bank: f.flux.capSeconds, lastSeen: T0 });
  });
});
