import { describe, expect, it } from 'vitest';
import { expeditionFile as f } from '../src/core/expedition/raw';
import { enemyTypes, sandboxConfig, transitionAttacks } from '../src/game/sim/config';
import { World } from '../src/game/sim/world';
import { Walker } from './walker';

/**
 * 두 번째 바퀴 보스, 신규 보스, 최종 보스(아이기스 둘·케르베로스)의 모든 공격(무작위로 곁들이고 이어지는 것 포함)을 구르기 없이 걷기만으로 피할 수 있는지.
 * 길 찾기라 오래 걸려(약 17분) 평소에는 건너뜀. 보스 공격을 바꾼 뒤 환경 변수 WALK=1로 돌림 (WALK_ONLY=적 종류,... , WALK_ATTACK=공격 ID,... 로 일부만).
 */
const on = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.WALK;
const DT = 1 / 60;
const RUNS = 6;
/** 길 찾기의 격자 오차로 드물게 스치는 것은 허용, 절반 넘게 맞으면 피할 길이 없는 것으로 봄 */
const MAX_HIT_RUNS = 2;

describe.runIf(on)('걷기만으로 피할 수 있음 (실제 판정)', () => {
  const only = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.WALK_ONLY?.split(',');
  const attacks = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.WALK_ATTACK?.split(',');
  // 첫 바퀴는 2026-12-24에 더한 두 종만 (나머지는 공식 검사 tests/gate.test.ts)
  const added = f.gate.bosses.filter((b) => ['volt_weaver', 'bass_dropper'].includes(b.sprite));
  const list = [...[...added, ...f.gate.rematch!].map((b) => ({ b, phases: f.gate.phases })), ...f.gate.finals!.map((x) => ({ b: x.boss, phases: x.phases! }))].filter((x) => !only || only.includes(x.b.sprite));
  it.each(list.map((x) => [x.b.sprite, x] as const))(
    '%s',
    (_name, { b, phases }) => {
      const fails: string[] = [];
      for (const a of enemyTypes[b.sprite]!.attacks) {
        if (a.followOnly || (attacks && !attacks.includes(a.id))) continue;
        const phase = a.opener ?? a.phases![0]!;
        let hitRuns = 0;
        const by = new Set<string>();
        for (let s = 1; s <= RUNS; s++) {
          const world = new World(sandboxConfig, 'single');
          world.reseed(s * 7.3);
          world.threats = true;
          for (const e of world.enemies) e.alive = false;
          world.player.x = 200 + ((s * 97) % 400);
          world.player.y = 150 + ((s * 61) % 300);
          const at = { x: world.player.x + Math.cos(s * 2.4) * 130, y: world.player.y + Math.sin(s * 2.4) * 130 };
          const e = world.addEnemy({ ...b, name: 'b', hp: 1e12 }, at.x, at.y, { sizeScale: phase ? phases[phase - 1]!.sizeScale : 1, damageScale: 0.01 });
          e.nextAttackAt = Infinity;
          world.forceAttack(e, a);
          const walker = new Walker();
          let hit = false;
          for (let t = 0; t < 14 && (world.telegraphs.length || world.hazards.length); t += DT) {
            e.nextAttackAt = Infinity;
            world.update(DT, walker.input(world));
            for (const h of world.drainPlayerHits()) {
              hit = true;
              by.add(h.attackId);
            }
          }
          if (hit) hitRuns++;
        }
        if (hitRuns > MAX_HIT_RUNS) fails.push(`${a.id}: ${RUNS}번 중 ${hitRuns}번 맞음 (${[...by].join(', ')})`);
      }
      expect(fails).toEqual([]);
    },
    600000,
  );
});

/** 단계 전환 (2026-12-25): 이어지는 패턴 하나하나를 앞 패턴에서 이어서도 걸어서 피할 수 있는지 (WALK=1로 돌림, 약 5분) */
describe.runIf(on)('단계 전환을 걷기만으로 피할 수 있음 (transitionseq)', () => {
  const only = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.WALK_ONLY?.split(',');
  const list = [
    ...[...f.gate.bosses, ...f.gate.rematch!].map((b) => ({ b, phases: f.gate.phases, one: !!b.onePatternAtATime })),
    ...f.gate.finals!.map((x) => ({ b: x.boss, phases: x.phases!, one: !!x.onePatternAtATime })),
  ].filter((x) => !only || only.includes(x.b.sprite));
  const SEQUENCE_RUNS = 4;
  it.each(list.map((x) => [x.b.sprite, x] as const))(
    '%s',
    (_name, { b, phases, one }) => {
      const fails: string[] = [];
      for (let phase = 1; phase <= phases.length; phase++) {
        const hitRuns = new Map<string, number>();
        let total = 0;
        for (let s = 1; s <= SEQUENCE_RUNS; s++) {
          const world = new World(sandboxConfig, 'single');
          world.reseed(s * 7.3);
          world.threats = true;
          for (const e of world.enemies) e.alive = false;
          world.player.x = 200 + ((s * 97) % 400);
          world.player.y = 150 + ((s * 61) % 300);
          const e = world.addEnemy({ ...b, name: 'b', hp: 1e12 }, world.player.x + Math.cos(s * 2.4) * 130, world.player.y + Math.sin(s * 2.4) * 130, { sizeScale: phases[phase - 1]!.sizeScale, damageScale: 0.01 });
          e.phase = phase;
          e.onePatternAtATime = one;
          world.startSequence(e, transitionAttacks(b.sprite, phase));
          const walker = new Walker();
          const by = new Set<string>();
          for (let t = 0; t < 25 && (e.sequence || world.telegraphs.length || world.hazards.length); t += DT) {
            if (!e.sequence) e.nextAttackAt = Infinity;
            world.update(DT, walker.input(world));
            for (const h of world.drainPlayerHits()) {
              by.add(h.attackId);
              total++;
            }
          }
          for (const id of by) hitRuns.set(id, (hitRuns.get(id) ?? 0) + 1);
        }
        console.log(b.sprite, phase, '맞음', (total / SEQUENCE_RUNS).toFixed(1), [...hitRuns].map(([id, n]) => `${id}:${n}`).join(' '));
        for (const [id, n] of hitRuns) if (n > SEQUENCE_RUNS / 2) fails.push(`${phase}단계 ${id}: ${SEQUENCE_RUNS}번 중 ${n}번 맞음`);
      }
      expect(fails).toEqual([]);
    },
    600000,
  );
});
