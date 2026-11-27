import { damagePerCast, evaluate, type Evaluation } from '../combat/evaluate';
import { emptyLoadout, resolveBuild, type GameData } from '../data/gameData';

/**
 * 튜닝 보고서: 스킬별 기본 DPS, 완성 빌드의 상황별 전투력, 성장 단계별 증가폭.
 * 밸런스 검증(checks.ts)과 디버그 패널이 같은 계산 결과를 씁니다.
 */

export interface SkillBaseRow {
  skillId: string;
  name: string;
  /** 장비 없이 이 스킬만 쿨타임마다 쓸 때의 DPS (상황 ID → 값) */
  spamDps: Record<string, number>;
}

export interface FinalBuildRow {
  build: string;
  name: string;
  skillId: string;
  role: string;
  /** 상황 ID → 로테이션 DPS */
  dps: Record<string, number>;
  /** 주력 스킬의 활성 피해 % 합 */
  damagePercentSum: number;
}

export interface ProgressionStepRow {
  build: string;
  name: string;
  dps: number;
  /** 직전 단계 대비 증가 비율 (첫 단계는 null) */
  gain: number | null;
  gainKey?: string;
  range?: [number, number];
}

export interface ProgressionRow {
  name: string;
  role: string;
  scenario: string;
  steps: ProgressionStepRow[];
}

export interface TuningReport {
  skills: SkillBaseRow[];
  finals: FinalBuildRow[];
  progressions: ProgressionRow[];
}

export function createBuildEvaluator(data: GameData): (buildId: string) => Evaluation {
  const cache = new Map<string, Evaluation>();
  return (buildId) => {
    let ev = cache.get(buildId);
    if (!ev) {
      ev = evaluate(data, resolveBuild(data, buildId));
      cache.set(buildId, ev);
    }
    return ev;
  };
}

export const scenarioDps = (ev: Evaluation, scenarioId: string): number =>
  ev.scenarios.find((s) => s.scenario.id === scenarioId)!.rotation.dps;

export function buildTuningReport(data: GameData, evalBuild = createBuildEvaluator(data)): TuningReport {
  const { balance, scenarios } = data.raw;
  const buildName = (id: string) => balance.builds.find((b) => b.id === id)?.name ?? id;
  const roles = new Map(balance.roles.map((r) => [r.id, r]));

  // 스킬별 기본 DPS (장비 없음, 그 스킬만 반복)
  const bare = evaluate(data, emptyLoadout(data));
  const skills = bare.skills.map((s): SkillBaseRow => {
    const interval = Math.max(s.stats.cooldown, s.stats.castTime);
    const spamDps = Object.fromEntries(
      scenarios.scenarios.map((sc) => [sc.id, damagePerCast(s, bare.character.attack, sc.targets) / interval]),
    );
    return { skillId: s.skillId, name: s.name, spamDps };
  });

  const finals = balance.finalBuilds.map((f): FinalBuildRow => {
    const ev = evalBuild(f.build);
    const main = ev.skills.find((s) => s.skillId === f.skillId)!;
    let damagePercentSum = 0;
    for (const a of main.applied) {
      if (a.active && a.def.kind === 'stat' && a.def.stat === 'damage' && a.def.op === 'percent') {
        damagePercentSum += a.def.value;
      }
    }
    return {
      build: f.build,
      name: buildName(f.build),
      skillId: f.skillId,
      role: f.role,
      dps: Object.fromEntries(scenarios.scenarios.map((sc) => [sc.id, scenarioDps(ev, sc.id)])),
      damagePercentSum,
    };
  });

  const progressions = balance.progressions.map((p): ProgressionRow => {
    const scenario = roles.get(p.role)!.primaryScenario;
    let prev: number | null = null;
    const steps = p.steps.map((step): ProgressionStepRow => {
      const dps = scenarioDps(evalBuild(step.build), scenario);
      const gain = prev === null ? null : dps / prev - 1;
      prev = dps;
      return {
        build: step.build,
        name: buildName(step.build),
        dps,
        gain,
        gainKey: step.gain,
        range: step.gain ? balance.stepGainRanges[step.gain] : undefined,
      };
    });
    return { name: p.name, role: p.role, scenario, steps };
  });

  return { skills, finals, progressions };
}
