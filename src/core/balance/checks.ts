import type { GameData } from '../data/gameData';
import { buildTuningReport, createBuildEvaluator, scenarioDps, type TuningReport } from './report';

/**
 * 밸런스 검증.
 * 1. 역할별 목표: 상황마다 기준 역할 완성 빌드 평균 대비 각 완성 빌드가 목표 비율 ± 허용 오차 안
 *    (예: 보스 상황에서 광역 빌드 = 단일 빌드의 80%)
 * 2. % 합 편차: 완성 빌드 주력 스킬의 (1 + 피해 % 합)이 평균 ± 허용 범위 안
 *    → 기본 DPS 차이는 % 옵션이 아니라 곱해지는 수단(계수, 타수, 형태 변화)으로 보정
 * 3. 무기 방향: a/a ≈ b/b, a/b ≈ b/a, 섞은 조합 ÷ 맞춘 조합이 허용 범위 안
 * 4. 성장 순서와 단계별 증가폭: 순서대로 반드시 오르고, 지정한 단계는 증가폭이 범위 안
 */

export interface BalanceCheck {
  name: string;
  pass: boolean;
  detail: string;
}

export interface BalanceReport {
  checks: BalanceCheck[];
  pass: boolean;
  tuning: TuningReport;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => `${x >= 0 ? '+' : ''}${pct(x)}`;
const fmt = (x: number) => Math.round(x).toLocaleString('en-US');

export function runBalanceChecks(data: GameData): BalanceReport {
  const { balance } = data.raw;
  const tol = balance.tolerances;
  const evalBuild = createBuildEvaluator(data);
  const tuning = buildTuningReport(data, evalBuild);
  const checks: BalanceCheck[] = [];
  const roleName = (id: string) => balance.roles.find((r) => r.id === id)?.name ?? id;
  const scenarioName = (id: string) => data.raw.scenarios.scenarios.find((s) => s.id === id)?.name ?? id;

  // 1. 역할별 목표
  for (const target of balance.roleTargets) {
    const refs = tuning.finals.filter((f) => f.role === target.reference);
    if (refs.length === 0) continue;
    const refMean = refs.reduce((sum, f) => sum + f.dps[target.scenario]!, 0) / refs.length;
    const ratioOf = (f: (typeof tuning.finals)[number]) => f.dps[target.scenario]! / refMean;
    const prefix = `${scenarioName(target.scenario)} 역할 목표`;
    for (const [role, expected] of Object.entries(target.ratios)) {
      const builds = tuning.finals.filter((f) => f.role === role);
      if (builds.length === 0) continue;
      // 기준 역할이거나 buildRange가 없으면 빌드마다 목표 ± 오차
      if (!target.buildRange || role === target.reference) {
        for (const f of builds) {
          const actual = ratioOf(f);
          checks.push({
            name: `${prefix}: ${f.name}`,
            pass: Math.abs(actual / expected - 1) <= target.tolerance,
            detail:
              `${fmt(f.dps[target.scenario]!)} = ${roleName(target.reference)} 평균의 ${pct(actual)} ` +
              `(목표 ${pct(expected)} ± ${pct(target.tolerance)})`,
          });
        }
        continue;
      }
      // 방향별 특화 허용: 역할 평균은 목표 ± 오차, 각 빌드는 허용 범위 안
      const mean = builds.reduce((sum, f) => sum + ratioOf(f), 0) / builds.length;
      checks.push({
        name: `${prefix}: ${roleName(role)} 평균`,
        pass: Math.abs(mean / expected - 1) <= target.tolerance,
        detail: `${roleName(role)} 완성 빌드 평균 = ${roleName(target.reference)} 평균의 ${pct(mean)} (목표 ${pct(expected)} ± ${pct(target.tolerance)})`,
      });
      const [min, max] = target.buildRange;
      for (const f of builds) {
        const actual = ratioOf(f);
        checks.push({
          name: `${prefix}: ${f.name} (허용 범위)`,
          pass: actual >= min && actual <= max,
          detail: `${fmt(f.dps[target.scenario]!)} = ${roleName(target.reference)} 평균의 ${pct(actual)} (허용 ${pct(min)} ~ ${pct(max)})`,
        });
      }
    }
  }

  // 2. % 합 편차
  if (tuning.finals.length > 0) {
    const factors = tuning.finals.map((f) => 1 + f.damagePercentSum);
    const mean = factors.reduce((a, b) => a + b, 0) / factors.length;
    for (const [i, f] of tuning.finals.entries()) {
      const dev = factors[i]! / mean - 1;
      checks.push({
        name: `피해 % 합 편차: ${f.name}`,
        pass: Math.abs(dev) <= tol.damagePercentSpread,
        detail: `피해 % 합 ${signed(f.damagePercentSum)} (평균 대비 ${signed(dev)}, 허용 ±${pct(tol.damagePercentSpread)})`,
      });
    }
  }

  // 3. 무기 방향 (주력 스킬 역할의 대표 상황 기준)
  for (const g of balance.directionGroups) {
    const role = balance.finalBuilds.find((f) => f.skillId === g.skillId)?.role;
    const scenario = balance.roles.find((r) => r.id === role)?.primaryScenario ?? data.raw.scenarios.combatPowerScenario;
    const cp = (id: string) => scenarioDps(evalBuild(id), scenario);
    const skillName = data.skills.get(g.skillId)?.name ?? g.skillId;
    const [aa, bb, ab, ba] = [cp(g.aa), cp(g.bb), cp(g.ab), cp(g.ba)];
    const matchedDiff = Math.abs(aa / bb - 1);
    checks.push({
      name: `${skillName}: a/a ≈ b/b (${scenarioName(scenario)})`,
      pass: matchedDiff <= tol.directionPairSpread,
      detail: `a/a ${fmt(aa)}, b/b ${fmt(bb)} (차이 ${pct(matchedDiff)}, 허용 ${pct(tol.directionPairSpread)})`,
    });
    const mixedDiff = Math.abs(ab / ba - 1);
    checks.push({
      name: `${skillName}: a/b ≈ b/a (${scenarioName(scenario)})`,
      pass: mixedDiff <= tol.directionPairSpread,
      detail: `a/b ${fmt(ab)}, b/a ${fmt(ba)} (차이 ${pct(mixedDiff)}, 허용 ${pct(tol.directionPairSpread)})`,
    });
    const ratio = (ab + ba) / (aa + bb);
    checks.push({
      name: `${skillName}: 맞춘 조합 > 섞은 조합 (${scenarioName(scenario)})`,
      pass: ratio >= tol.mixedRatioMin && ratio <= tol.mixedRatioMax,
      detail: `섞은 조합 = 맞춘 조합의 ${pct(ratio)} (허용 ${pct(tol.mixedRatioMin)}~${pct(tol.mixedRatioMax)})`,
    });
  }

  // 4. 성장 순서와 단계별 증가폭
  for (const p of tuning.progressions) {
    const broken = p.steps.findIndex((s) => s.gain !== null && !(s.gain > 0));
    checks.push({
      name: `성장 순서: ${p.name} (${scenarioName(p.scenario)})`,
      pass: broken === -1,
      detail:
        p.steps.map((s) => `${s.build} ${fmt(s.dps)}`).join(' < ') +
        (broken === -1 ? '' : ` (${p.steps[broken]!.build}에서 깨짐)`),
    });
    for (const s of p.steps) {
      if (!s.range || s.gain === null) continue;
      const [min, max] = s.range;
      checks.push({
        name: `단계 증가폭: ${p.name} ${s.gainKey}`,
        pass: s.gain >= min && s.gain <= max,
        detail: `${s.name}: 직전 대비 ${signed(s.gain)} (목표 ${signed(min)} ~ ${signed(max)})`,
      });
    }
  }

  return { checks, pass: checks.every((c) => c.pass), tuning };
}
