import raw from '../../../data/calibration.json';
import type { GameData } from '../../core/data/gameData';
import type { BehaviorType } from '../../core/data/types';
import { expeditionFile, laddersFile } from '../../core/expedition/raw';
import { evaluateSetup, ladderOf, type Dir, type SetupSpec } from '../../core/expedition/state';
import type { SandboxConfig } from './config';
import { SkillController } from './controller';
import { combatMovementInput } from './movement';
import { World, type DamageEvent } from './world';

/**
 * 이론 가정값 보정.
 * 다수기 규칙에서 core의 DPS 계산은 "타격 1회에 min(적 수, 최대 대상 수)마리가 맞는다"고 봅니다.
 * 이 도구는 샌드박스(예상 던전 배치)에서 그 스킬만 자동으로 써서 실제로 몇 마리가 맞는지 재고,
 * 데이터의 최대 대상 수와 비교합니다 (사거리 밖으로 벗어나는 적이 많으면 어긋남).
 * 이론이 보는 값은 min(그 배치 상황의 적 수, 데이터 값)이라 그것과 비교 (2026-12-07: 유도 분열 8갈래를 적 5마리 배치에서 잴 때).
 */

export type CalibrationMeasure =
  /** 피해 묶음(타격 1회, 동시 베기 1회 등)마다 맞은 적 수의 평균 */
  | { type: 'targetsPerPulse'; source: string }
  /** 시전 1회에 그 출처로 맞은 서로 다른 적 수의 평균 (유도 분열처럼 갈래마다 묶음이 따로인 경우) */
  | { type: 'targetsPerCast'; source: string };

/** 비교할 데이터 값: 스킬 기본값, 또는 형태 사다리 단계(1·2는 방향)의 형태 변화 파라미터 */
export type CalibrationParam =
  | { type: 'skillBase'; skillId: string; stat: 'maxTargets' }
  | { type: 'behavior'; skillId: string; step: 1 | 2 | 3; dir?: Dir; behavior: BehaviorType; param: string };

export interface CalibrationEntry {
  name: string;
  mode: string;
  /** 잴 세팅 (주력 스킬·방향·형태 단계, v2) */
  setup: SetupSpec;
  skillId: string;
  measure: CalibrationMeasure;
  param: CalibrationParam;
}

export interface CalibrationFile {
  seconds: number;
  warmup: number;
  /** true면 이동하며 싸우는 입력(sandbox combatMovement)으로 잼 (실전에서는 대부분 이동하며 때림) */
  moving: boolean;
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

/** 자동 로테이션으로 일정 시간 싸우며 모든 피해 기록을 모음. only를 주면 그 스킬만 씀. moving이면 이동하며 싸움(combatMovement) */
export function recordCombat(
  data: GameData,
  config: SandboxConfig,
  mode: string,
  setup: SetupSpec,
  warmup: number,
  seconds: number,
  only?: string[],
  moving = false,
) {
  const world = new World(config, mode);
  const controller = new SkillController(data);
  const ev = evaluateSetup(data, expeditionFile, laddersFile, setup);
  controller.setEvaluation(ev);
  if (only) controller.restrictTo(only);
  const idle = { moveX: 0, moveY: 0 };
  // 적이 다가와 자리 잡을 때까지 대기
  for (let t = 0; t < warmup; t += DT) world.update(DT, idle);
  world.drainDamageEvents();
  const events: DamageEvent[] = [];
  for (let t = 0; t < seconds; t += DT) {
    controller.autoCast(world);
    world.update(DT, moving ? combatMovementInput(world, config.combatMovement) : idle);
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
  const forms = ladderOf(laddersFile, p.skillId).forms;
  const mods = p.step === 3 ? forms['3'] : forms[p.step][p.dir ?? 'a'];
  const grant = mods.find((m) => m.kind === 'behavior' && m.behavior === p.behavior);
  if (!grant || grant.kind !== 'behavior') throw new Error(`보정 대상 ${p.skillId} 형태 ${p.step}에 ${p.behavior} 형태 변화가 없음`);
  return grant.params[p.param]!;
}

export function runCalibration(data: GameData, config: SandboxConfig, file: CalibrationFile = calibrationFile): CalibrationResult[] {
  return file.entries.map((entry): CalibrationResult => {
    // 측정하는 스킬만 써서 다른 스킬(특히 돌진)이 배치를 바꾸지 않게 함
    const { events } = recordCombat(data, config, entry.mode, entry.setup, file.warmup, file.seconds, [entry.skillId], file.moving);
    let measured = 0;
    let samples = 0;
    const m = entry.measure;
    if (m.type === 'targetsPerPulse') {
      ({ avg: measured, samples } = targetsPerPulse(events, entry.skillId, m.source));
    } else {
      const perCast = new Map<number, Set<number>>();
      for (const e of events) {
        if (e.meta?.skillId !== entry.skillId || e.source !== m.source) continue;
        perCast.set(e.meta.castId, (perCast.get(e.meta.castId) ?? new Set()).add(e.enemyId));
      }
      const sizes = [...perCast.values()].map((s) => s.size);
      samples = sizes.length;
      measured = sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 0;
    }
    // 이론이 보는 값: 그 배치 상황(scenarios.json)의 적 수보다 많이 맞을 수는 없음
    const scenarioId = config.modes.find((md) => md.id === entry.mode)?.scenario;
    const scenarioTargets = data.raw.scenarios.scenarios.find((sc) => sc.id === scenarioId)?.targets ?? Infinity;
    const current = Math.min(scenarioTargets, currentValue(data, entry.param));
    const allowed = Math.max(file.tolerance.absolute, file.tolerance.relative * current);
    return { entry, measured, current, pass: samples > 0 && Math.abs(measured - current) <= allowed, samples };
  });
}
