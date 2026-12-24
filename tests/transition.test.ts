import { describe, expect, it } from 'vitest';
import { expeditionFile as f } from '../src/core/expedition/raw';
import { sandboxConfig, transitionAttacks } from '../src/game/sim/config';
import { World } from '../src/game/sim/world';

/** 사용자 요청 (2026-12-25): 단계 전환은 5초 이상, 패턴 5개 이상의 조합 */
const MIN_SECONDS = 5;
const MIN_UNITS = 5;
const DT = 1 / 60;

const list = [
  ...[...f.gate.bosses, ...f.gate.rematch!].map((b) => ({ boss: b, phases: f.gate.phases })),
  ...f.gate.finals!.map((x) => ({ boss: { ...x.boss, name: x.name, onePatternAtATime: x.onePatternAtATime }, phases: x.phases! })),
];

/** 가만히 선 플레이어 앞에서 전환 하나를 끝까지: 걸린 시간과 예고된 공격들 */
function play(sprite: string, phase: number, distance: number, one: boolean): { seconds: number; seen: Set<string> } {
  const world = new World(sandboxConfig, 'single');
  world.threats = true;
  for (const e of world.enemies) e.alive = false;
  world.player.x = 400;
  world.player.y = 300;
  const e = world.addEnemy({ name: 'b', hp: 1e12, radius: 30, stopDistance: 60, sprite }, 400 + distance, 300, { damageScale: 0 });
  e.phase = phase;
  if (one) e.onePatternAtATime = true;
  world.startSequence(e, transitionAttacks(sprite, phase));
  const seen = new Set<string>();
  let seconds = 0;
  for (; e.sequence && seconds < 40; seconds += DT) {
    for (const t of world.telegraphs) if (t.enemyId === e.id) seen.add(t.attack.id);
    world.update(DT, { moveX: 0, moveY: 0 });
  }
  return { seconds, seen };
}

describe('단계 전환 패턴', () => {
  const all: number[] = [];
  it.each(list.map((x) => [x.boss.name, x] as const))('%s: 단계마다 5초 이상, 패턴 5개 이상', (_n, { boss, phases }) => {
    for (let phase = 1; phase <= phases.length; phase++) {
      const steps = transitionAttacks(boss.sprite, phase);
      expect(new Set(steps.map((s) => s.id)).size, `${phase}단계 패턴 수`).toBeGreaterThanOrEqual(MIN_UNITS);
      const { seconds, seen } = play(boss.sprite, phase, 120, !!boss.onePatternAtATime);
      for (const s of steps) expect(seen.has(s.id), `${phase}단계 ${s.id}`).toBe(true);
      expect(seconds, `${phase}단계 시간`).toBeGreaterThanOrEqual(MIN_SECONDS);
      expect(seconds, `${phase}단계 시간`).toBeLessThan(18);
      all.push(seconds);
    }
  });

  it('페이싱이 쓰는 평균 전환 시간이 실제와 맞음', () => {
    const avg = all.reduce((a, b) => a + b, 0) / all.length;
    expect(Math.abs(avg - f.gate.phaseLock.seconds), `평균 ${avg.toFixed(2)}초`).toBeLessThan(0.7);
  });
});
