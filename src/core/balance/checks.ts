import type { GameData } from '../data/gameData';
import { buildTuningReport, createBuildEvaluator, type TuningReport } from './report';

/**
 * 밸런스 검증 (세팅 단위).
 * 스킬마다 보스 세팅(a/a, 단일화)과 파밍 세팅(b/b, 광역화)을 따로 맞춰 쓰는 구조를 전제로 합니다.
 * 1. 세팅 간 차이: 같은 스킬에서 보스전에 파밍 세팅 ÷ 보스 세팅(예: 75~85%), 군집에서 보스 세팅 ÷ 파밍 세팅(예: 50~80%)
 * 2. 스킬 간 균형: 상황마다 유리한 세팅끼리 비교. 유리한 역할 스킬은 기준 100%, 불리한 역할은 (1 - 역할 기울기)
 * 3. 섞은 조합: 같은 무기를 쓴 맞춘 조합 대비 목표 범위 (보조무기를 맞추면 확실히 좋지만 안 맞아도 쓸 만함)
 * 4. 피해 % 합 편차: 기본 DPS 차이를 % 옵션이 아니라 곱해지는 수단으로 보정했는지
 * 5. 성장 순서와 단계별 증가폭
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
  const rules = balance.setupRules;
  const tuning = buildTuningReport(data, createBuildEvaluator(data));
  const checks: BalanceCheck[] = [];
  const scenarioName = (id: string) => data.raw.scenarios.scenarios.find((s) => s.id === id)?.name ?? id;
  const roleName = (id: string) => balance.roles.find((r) => r.id === id)?.name ?? id;
  const B = rules.boss.scenario;
  const F = rules.farm.scenario;

  for (const s of tuning.setups) {
    // 1. 세팅 간 차이
    const inRange = (x: number, [min, max]: [number, number]) => x >= min && x <= max;
    const bossCross = s.dps.bb[B]! / s.dps.aa[B]!;
    checks.push({
      name: `세팅 간 차이 (${scenarioName(B)}): ${s.name}`,
      pass: inRange(bossCross, rules.crossRatio.boss),
      detail: `파밍 세팅 ${fmt(s.dps.bb[B]!)} = 보스 세팅 ${fmt(s.dps.aa[B]!)}의 ${pct(bossCross)} (허용 ${pct(rules.crossRatio.boss[0])}~${pct(rules.crossRatio.boss[1])})`,
    });
    const farmCross = s.dps.aa[F]! / s.dps.bb[F]!;
    checks.push({
      name: `세팅 간 차이 (${scenarioName(F)}): ${s.name}`,
      pass: inRange(farmCross, rules.crossRatio.farm),
      detail: `보스 세팅 ${fmt(s.dps.aa[F]!)} = 파밍 세팅 ${fmt(s.dps.bb[F]!)}의 ${pct(farmCross)} (허용 ${pct(rules.crossRatio.farm[0])}~${pct(rules.crossRatio.farm[1])})`,
    });

    // 2. 스킬 간 균형
    for (const [side, setup] of [[rules.boss, 'aa'], [rules.farm, 'bb']] as const) {
      const ref = tuning.references[side.scenario]!;
      const expected = s.role === side.role ? 1 : 1 - rules.roleTilt;
      const actual = s.dps[setup][side.scenario]! / ref;
      checks.push({
        name: `스킬 간 균형 (${scenarioName(side.scenario)}): ${s.name} ${setup === 'aa' ? '보스' : '파밍'} 세팅`,
        pass: Math.abs(actual / expected - 1) <= rules.skillSpread,
        detail:
          `${fmt(s.dps[setup][side.scenario]!)} = ${roleName(side.role)} 기준의 ${pct(actual)} ` +
          `(목표 ${pct(expected)} ± ${pct(rules.skillSpread)})`,
      });
    }

    // 3. 섞은 조합: 같은 무기를 쓴 맞춘 조합 대비 (a/b ÷ a/a, b/a ÷ b/b), 모든 상황에서
    for (const scenario of [B, F]) {
      for (const [mixed, matched] of [['ab', 'aa'], ['ba', 'bb']] as const) {
        const ratio = s.dps[mixed][scenario]! / s.dps[matched][scenario]!;
        const [min, max] = rules.mixedRatio;
        checks.push({
          name: `섞은 조합 (${scenarioName(scenario)}): ${s.name} ${mixed === 'ab' ? 'a/b' : 'b/a'}`,
          pass: ratio >= min && ratio <= max,
          detail: `${fmt(s.dps[mixed][scenario]!)} = 같은 무기 맞춘 조합(${matched === 'aa' ? 'a/a' : 'b/b'}) ${fmt(s.dps[matched][scenario]!)}의 ${pct(ratio)} (허용 ${pct(min)}~${pct(max)})`,
        });
      }
    }
  }

  // 4. % 합 편차 (보스/파밍 세팅 전체)
  const factors = tuning.setups.flatMap((s) => [
    { label: `${s.name} 보스 세팅`, f: 1 + s.damagePercentSum.aa, sum: s.damagePercentSum.aa },
    { label: `${s.name} 파밍 세팅`, f: 1 + s.damagePercentSum.bb, sum: s.damagePercentSum.bb },
  ]);
  if (factors.length > 0) {
    const mean = factors.reduce((a, b) => a + b.f, 0) / factors.length;
    for (const x of factors) {
      const dev = x.f / mean - 1;
      checks.push({
        name: `피해 % 합 편차: ${x.label}`,
        pass: Math.abs(dev) <= balance.tolerances.damagePercentSpread,
        detail: `피해 % 합 ${signed(x.sum)} (평균 대비 ${signed(dev)}, 허용 ±${pct(balance.tolerances.damagePercentSpread)})`,
      });
    }
  }

  // 5. 성장 순서와 단계별 증가폭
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
