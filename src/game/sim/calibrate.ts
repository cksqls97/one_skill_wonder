import raw from '../../../data/calibration.json';
import { evaluate } from '../../core/combat/evaluate';
import { emptyLoadout, resolveBuild, type GameData } from '../../core/data/gameData';
import type { BehaviorType } from '../../core/data/types';
import type { SandboxConfig } from './config';
import { SkillController } from './controller';
import { World, type DamageEvent } from './world';

/**
 * 이론 가정값 보정.
 * core의 DPS 계산은 "다수 대상에서 몇 마리가 맞는가" 같은 가정값을 데이터로 갖고 있습니다.
 * 이 도구는 샌드박스(예상 던전 배치)에서 그 스킬만 자동으로 써서 실제로 몇 마리가 맞는지 재고,
 * 데이터의 가정값과 비교합니다.
 */

export type CalibrationMeasure =
  /** 피해 묶음(타격 1회, 장판 틱 1회 등)마다 맞은 적 수의 평균 */
  | { type: 'targetsPerPulse'; source: string }
  /** 회귀 잔상이 직접 타격보다 몇 마리 더 맞히는지 */
  | { type: 'returnExtraTargets' }
  /** 단일 대상에서 분열의 추가 갈래가 같은 적에게 맞는 비율 */
  | { type: 'splitFocus' }
  /** 피해 묶음당 적 수에서 스킬 기본 다수 대상 수(crowdTargets)를 뺀 값 (관통이 더 맞히는 적 수) */
  | { type: 'extraTargetsOverBase'; source: string };

export type CalibrationParam =
  | { type: 'skillBase'; skillId: string; stat: 'crowdTargets' }
  | { type: 'behavior'; owner: string; behavior: BehaviorType; param: string };

export interface CalibrationEntry {
  name: string;
  mode: string;
  build: string | null;
  /** 빌드에서 빼고 잴 부위 (예: 무기 형태 변화 없이 기본 범위를 잴 때) */
  unequip?: string[];
  skillId: string;
  measure: CalibrationMeasure;
  param: CalibrationParam;
}

export interface CalibrationFile {
  seconds: number;
  warmup: number;
  /** 허용 오차: |실측 - 데이터| ≤ max(absolute, relative × 데이터) */
  tolerance: { absolute: number; relative: number };
  entries: CalibrationEntry[];
}

export interface CalibrationResult {
  entry: CalibrationEntry;
  measured: number;
  current: number;
  pass: boolean;
  samples: number;
}

export const calibrationFile = raw as CalibrationFile;

const DT = 1 / 60;

/** 자동 로테이션으로 일정 시간 싸우며 모든 피해 기록을 모음. only를 주면 그 스킬만 씀 */
export function recordCombat(
  data: GameData,
  config: SandboxConfig,
  mode: string,
  build: string | null,
  warmup: number,
  seconds: number,
  unequip: string[] = [],
  only?: string[],
) {
  const world = new World(config, mode);
  const controller = new SkillController(data);
  const loadout = build ? resolveBuild(data, build) : emptyLoadout(data);
  for (const slot of unequip) loadout[slot] = null;
  const ev = evaluate(data, loadout);
  controller.setEvaluation(ev);
  if (only) controller.restrictTo(only);
  const idle = { moveX: 0, moveY: 0 };
  // 적이 다가와 자리 잡을 때까지 대기
  for (let t = 0; t < warmup; t += DT) world.update(DT, idle);
  world.drainDamageEvents();
  const events: DamageEvent[] = [];
  for (let t = 0; t < seconds; t += DT) {
    controller.autoCast(world);
    world.update(DT, idle);
    events.push(...world.drainDamageEvents());
  }
  return { events, evaluation: ev };
}

/** 피해 묶음마다 맞은 서로 다른 적 수의 평균 */
function targetsPerPulse(events: DamageEvent[], skillId: string, source: string): { avg: number; samples: number } {
  const pulses = new Map<number, Set<number>>();
  for (const e of events) {
    if (e.meta?.skillId !== skillId || e.source !== source) continue;
    const set = pulses.get(e.meta.pulseId) ?? new Set<number>();
    set.add(e.enemyId);
    pulses.set(e.meta.pulseId, set);
  }
  const sizes = [...pulses.values()].map((s) => s.size);
  return { avg: sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 0, samples: sizes.length };
}

function currentValue(data: GameData, p: CalibrationParam): number {
  if (p.type === 'skillBase') return data.skills.get(p.skillId)!.base[p.stat];
  const item = data.items.get(p.owner);
  const mods = item ? item.modifiers : Object.values(data.sets.get(p.owner)?.tiers ?? {}).flat();
  const grant = mods.find((m) => m.kind === 'behavior' && m.behavior === p.behavior);
  if (!grant || grant.kind !== 'behavior') throw new Error(`보정 대상 ${p.owner}에 ${p.behavior} 형태 변화가 없음`);
  return grant.params[p.param]!;
}

export function runCalibration(data: GameData, config: SandboxConfig, file: CalibrationFile = calibrationFile): CalibrationResult[] {
  return file.entries.map((entry): CalibrationResult => {
    // 측정하는 스킬만 써서 다른 스킬(특히 돌진)이 배치를 바꾸지 않게 함
    const { events, evaluation } = recordCombat(data, config, entry.mode, entry.build, file.warmup, file.seconds, entry.unequip, [entry.skillId]);
    const skill = evaluation.skills.find((s) => s.skillId === entry.skillId)!;
    let measured = 0;
    let samples = 0;
    const m = entry.measure;
    if (m.type === 'targetsPerPulse') {
      ({ avg: measured, samples } = targetsPerPulse(events, entry.skillId, m.source));
    } else if (m.type === 'extraTargetsOverBase') {
      const r = targetsPerPulse(events, entry.skillId, m.source);
      measured = r.avg - data.skills.get(entry.skillId)!.base.crowdTargets;
      samples = r.samples;
    } else if (m.type === 'returnExtraTargets') {
      const ret = targetsPerPulse(events, entry.skillId, 'return_strike');
      const direct = targetsPerPulse(events, entry.skillId, 'hit');
      measured = ret.avg - direct.avg;
      samples = ret.samples;
    } else {
      // 시전마다 적중한 갈래 수 = 'hit' 피해 수 ÷ 타수
      const count = skill.behaviors.find((b) => b.type === 'split')?.params.count ?? 1;
      const perCast = new Map<number, number>();
      for (const e of events) {
        if (e.meta?.skillId !== entry.skillId || e.source !== 'hit') continue;
        perCast.set(e.meta.castId, (perCast.get(e.meta.castId) ?? 0) + 1);
      }
      const shards = [...perCast.values()].map((n) => n / skill.stats.hitCount);
      samples = shards.length;
      const avgShards = shards.length ? shards.reduce((a, b) => a + b, 0) / shards.length : 0;
      measured = count > 1 ? (avgShards - 1) / (count - 1) : 0;
    }
    const current = currentValue(data, entry.param);
    const allowed = Math.max(file.tolerance.absolute, file.tolerance.relative * current);
    return { entry, measured, current, pass: samples > 0 && Math.abs(measured - current) <= allowed, samples };
  });
}
