import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { expeditionFile as f, laddersFile } from '../src/core/expedition/raw';
import { killRate, simulateCampaign, sweepDps } from '../src/core/expedition/pacing';
import { isGateDepth, mobBaseHp, type ExpeditionState, type TreeLevels } from '../src/core/expedition/state';
import { sandboxConfig } from '../src/game/sim/config';
import { SkillController } from '../src/game/sim/controller';
import { Expedition } from '../src/game/sim/expedition';
import { dodgeThreatInput, holdAutoCast } from '../src/game/sim/movement';
import { World } from '../src/game/sim/world';

/**
 * 페이싱 시뮬레이션의 가정값(data/expedition.json pacing)이 자동 플레이 실측과 맞는지 (V2_PLAN 10단계, 2026-12-07).
 * 시뮬레이션이 실제로 지나가는 세팅(관문에 도전할 때·새 깊이에 들어갈 때의 출정 상태)을 골라, 예고를 보고 피하며 자동 시전하는 플레이로 잽니다.
 * - 잡몹: 모델(pacing.ts killRate: 싸우는 시간 + 처치마다 드는 틈) ÷ 초당 처치 실측
 * - 관문: 보스에게 들어간 초당 피해 ÷ 단일 이론 DPS ≈ singleEfficiency
 * 적·무리 배치·스킬 동작이 바뀌어 어긋나면 여기서 걸립니다. 다시 맞출 때는 표본을 늘려 재고(이 파일의 상수) 데이터의 값을 고칩니다.
 */
const data = loadGameData(rawGameData);
const DT = 1 / 60;
/** 표본 수, 잡몹 측정 시간(초) */
const SAMPLES = { crowd: 14, gate: 8, crowdSeconds: 40 };
/** 표본을 고르는 출정 수 (깊이 100 안팎까지: 2026-12-25 새 보스마다 로그아웃해 6번 → 23번 → 아이기스를 두 번째에 넘게 되어 21번) */
const CAMPAIGN_RUNS = 21;
/** 잡몹 표본으로 쓰는 최소 '무리 이론 DPS ÷ 잡몹 체력' (무리 20마리에 나뉘어 40초 안에 쓰러뜨리려면 약 0.5) */
const MIN_KILL_POWER = 0.5;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** 시뮬레이션이 지나간 출정 상태와 그때의 검혼 트리 (트리가 형태 단계·변이를 정하므로 함께) */
type Observed = { state: ExpeditionState; tree: TreeLevels };
const states: Record<'gate' | 'depth', Observed[]> = { gate: [], depth: [] };
simulateCampaign(data, f, laddersFile, CAMPAIGN_RUNS, { observe: (k, s, tree) => states[k].push({ state: { ...s }, tree: { ...tree } }) });
const spread = <T,>(xs: T[], n: number) => xs.filter((_, i) => i % Math.max(1, Math.floor(xs.length / n)) === 0).slice(0, n);

function arena({ state: st, tree }: Observed, seed: number) {
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  const ex = new Expedition(data, f, laddersFile, st.skillId, tree, 0, 0, seeded(seed));
  ex.start(world);
  ex.state = { ...st, gateSurge: undefined };
  ex.refresh();
  ex.jumpTo(world, st.depth);
  const c = new SkillController(data);
  c.setEvaluation(ex.evaluation);
  const step = () => {
    const dodge = dodgeThreatInput(world, (a) => c.dodge(world, a));
    if (!holdAutoCast(world, !!dodge, false)) c.autoCast(world);
    world.update(DT, dodge ?? { moveX: 0, moveY: 0 });
    c.tick(world, DT);
    const evs = ex.update(world, DT);
    world.drainDamageEvents();
    world.drainAttackImpacts();
    return evs;
  };
  return { world, ex, step };
}

describe('페이싱 가정값 보정 (자동 플레이 실측)', () => {
  it('잡몹 처치 속도: 모델 ÷ 실측의 로그 평균이 ±12% 안, 표본의 3/4이 ±30% 안', () => {
    const ratios: number[] = [];
    // 너무 느린 구간(벽 너머)은 시뮬레이션이 머물지 않아 뺌: 무리 상황 이론 DPS ÷ 잡몹 체력 MIN_KILL_POWER 미만
    // (갈래가 많으면 피해가 여러 적에게 나뉘어, 느린 구간에서는 잴 시간 안에 한 마리도 안 쓰러질 수 있음)
    const picks = spread(states.depth.filter((s) => !isGateDepth(f, s.state.depth)), SAMPLES.crowd * 2);
    picks.forEach((obs, i) => {
      if (ratios.length >= SAMPLES.crowd) return;
      const st = obs.state;
      const { ex, step, world } = arena(obs, 100 + i);
      const dps = ex.evaluation.scenarios.find((s) => s.scenario.id === f.pacing.sweepScenario)!.rotation.dps;
      if (dps / mobBaseHp(f, st.depth) < MIN_KILL_POWER) return;
      let kills = 0;
      for (let t = 0; t < SAMPLES.crowdSeconds; t += DT) {
        for (const e of step()) if (e.type === 'kill') kills += e.weight;
        if (ex.state.depth !== st.depth) ex.jumpTo(world, st.depth);
      }
      ratios.push(killRate(f, dps, st.depth) / (kills / SAMPLES.crowdSeconds));
    });
    expect(ratios.length).toBeGreaterThanOrEqual(SAMPLES.crowd * 0.6);
    const meanLog = ratios.reduce((a, r) => a + Math.log(r), 0) / ratios.length;
    expect(Math.abs(meanLog), `모델/실측 ${ratios.map((r) => r.toFixed(2)).join(' ')}`).toBeLessThan(Math.log(1.12));
    expect(ratios.filter((r) => Math.abs(Math.log(r)) < Math.log(1.3)).length).toBeGreaterThanOrEqual(ratios.length * 0.75);
  }, 300000);

  it('관문 보스: 실측 피해 ÷ 단일 이론 DPS의 평균이 singleEfficiency ±0.08', () => {
    // 다시 만난 보스는 첫 몇 타에 끝나 화력을 잴 수 없음 → 처음 만난 보스만
    let deepest = 0;
    const fresh = states.gate.filter((o) => o.state.depth >= deepest && (deepest = o.state.depth) > 0);
    const effs = spread(fresh, SAMPLES.gate).map((st, i) => {
      const { ex, step, world } = arena(st, 200 + i);
      const boss = world.enemies.find((e) => e.id === ex.gate!.bossId)!;
      const theory = ex.evaluation.scenarios.find((s) => s.scenario.id === 'single')!.rotation.dps;
      let t = 0;
      // 단계 전환(무적 동안 이어지는 패턴)은 제한 시간도 멈추고 시뮬레이션이 따로 더하므로 재지 않음
      for (let guard = 0; t < f.gate.timeLimit && boss.alive && guard < f.gate.timeLimit * 3; guard += DT) {
        step();
        if (!boss.sequence && !boss.phaseWait) t += DT;
      }
      return (boss.maxHp - Math.max(0, boss.hp)) / t / theory;
    });
    const mean = effs.reduce((a, b) => a + b, 0) / effs.length;
    expect(Math.abs(mean - f.pacing.singleEfficiency), `실측 ${effs.map((e) => e.toFixed(2)).join(' ')}`).toBeLessThan(0.08);
  }, 300000);
  it('스킬마다 잡몹 처치 속도: 모델(skillSweep 보정 포함) ÷ 실측의 로그 평균이 ±30% 안', () => {
    // 2026-12-13: 스킬마다 소탕 방식이 달라(흡인·처치 초기화·연타 가속·돌진) 무리 이론 DPS가 실제 처치 속도로 바뀌는 비율이 다름
    // → data/expedition.json pacing.skillSweep로 스킬마다 맞춤. 표본 12개 × 30초, 한 마리도 못 잡은 표본은 5배로 셈
    const out: string[] = [];
    for (const skillId of f.mainSkills) {
      const seen: Observed[] = [];
      simulateCampaign(data, f, laddersFile, CAMPAIGN_RUNS, { skillId, observe: (k, s, tree) => k === 'depth' && seen.push({ state: { ...s }, tree: { ...tree } }) });
      let logs = 0;
      let n = 0;
      spread(seen.filter((s) => !isGateDepth(f, s.state.depth)), 24).forEach((obs, i) => {
        if (n >= 12) return;
        const st = obs.state;
        const { ex, step, world } = arena(obs, 100 + i);
        const dps = sweepDps(f, ex.evaluation, st.depth);
        if (dps / mobBaseHp(f, st.depth) < MIN_KILL_POWER) return;
        let kills = 0;
        for (let t = 0; t < 30; t += DT) {
          for (const e of step()) if (e.type === 'kill') kills += e.weight;
          if (ex.state.depth !== st.depth) ex.jumpTo(world, st.depth);
        }
        logs += Math.log(Math.min(5, killRate(f, dps, st.depth) / Math.max(kills / 30, 1e-3)));
        n++;
      });
      const mean = Math.exp(logs / Math.max(1, n));
      if (n < 6 || Math.abs(Math.log(mean)) >= Math.log(1.3)) out.push(`${skillId} ${mean.toFixed(2)} (표본 ${n})`);
    }
    expect(out, out.join(', ')).toEqual([]);
  }, 300000);
});
