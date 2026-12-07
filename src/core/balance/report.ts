import { damagePerCast, evaluate, type Evaluation } from '../combat/evaluate';
import { emptyLoadout, resolveBuild, type GameData } from '../data/gameData';
import type { ItemGrades } from '../data/types';

/**
 * 튜닝 보고서: 스킬별 기본 DPS, 스킬별 세팅(보스 a/a, 파밍 b/b, 섞은 조합)의 상황별 DPS, 성장 단계별 증가폭.
 * 밸런스 검증(checks.ts)과 디버그 패널이 같은 계산 결과를 씁니다.
 */

export interface SkillBaseRow {
  skillId: string;
  name: string;
  /** 장비 없이 이 스킬만 쿨타임마다 쓸 때의 DPS (상황 ID → 값) */
  spamDps: Record<string, number>;
}

export type SetupKind = 'aa' | 'bb' | 'ab' | 'ba';

export interface SetupRow {
  skillId: string;
  name: string;
  role: string;
  /** 세팅 종류 → 상황 ID → 로테이션 DPS */
  dps: Record<SetupKind, Record<string, number>>;
  builds: Record<SetupKind, string>;
  /** 보스/파밍 세팅의 주력 스킬 피해 % 합 */
  damagePercentSum: { aa: number; bb: number };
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
  setups: SetupRow[];
  /**
   * 상황별 기준값: 보스전은 "유리한 역할 스킬들의 보스 세팅(a/a) 평균",
   * 파밍은 "유리한 역할 스킬들의 파밍 세팅(b/b) 평균"
   */
  references: Record<string, number>;
  progressions: ProgressionRow[];
}

/** 빌드 평가 (grades: 아이템 등급, 없으면 모두 일반) */
export function createBuildEvaluator(data: GameData, grades?: ItemGrades): (buildId: string) => Evaluation {
  const cache = new Map<string, Evaluation>();
  return (buildId) => {
    let ev = cache.get(buildId);
    if (!ev) {
      ev = evaluate(data, resolveBuild(data, buildId), grades);
      cache.set(buildId, ev);
    }
    return ev;
  };
}

export const scenarioDps = (ev: Evaluation, scenarioId: string): number =>
  ev.scenarios.find((s) => s.scenario.id === scenarioId)!.rotation.dps;

function damagePercentOf(ev: Evaluation, skillId: string): number {
  let sum = 0;
  for (const a of ev.skills.find((s) => s.skillId === skillId)!.applied) {
    if (a.active && a.def.kind === 'stat' && a.def.stat === 'damage' && a.def.op === 'percent') sum += a.def.value;
  }
  return sum;
}

const SETUPS: SetupKind[] = ['aa', 'bb', 'ab', 'ba'];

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

  const setups = balance.skills.map((sk): SetupRow => {
    const dps = Object.fromEntries(
      SETUPS.map((k) => [k, Object.fromEntries(scenarios.scenarios.map((sc) => [sc.id, scenarioDps(evalBuild(sk[k]), sc.id)]))]),
    ) as SetupRow['dps'];
    return {
      skillId: sk.skillId,
      name: data.skills.get(sk.skillId)?.name ?? sk.skillId,
      role: sk.role,
      dps,
      builds: { aa: sk.aa, bb: sk.bb, ab: sk.ab, ba: sk.ba },
      damagePercentSum: {
        aa: damagePercentOf(evalBuild(sk.aa), sk.skillId),
        bb: damagePercentOf(evalBuild(sk.bb), sk.skillId),
      },
    };
  });

  const { boss, farm } = balance.setupRules;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const references: Record<string, number> = {
    [boss.scenario]: mean(setups.filter((s) => s.role === boss.role).map((s) => s.dps.aa[boss.scenario]!)),
    [farm.scenario]: mean(setups.filter((s) => s.role === farm.role).map((s) => s.dps.bb[farm.scenario]!)),
  };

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

  return { skills, setups, references, progressions };
}
