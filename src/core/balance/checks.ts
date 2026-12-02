import { evaluate } from '../combat/evaluate';
import { resolveBuild, type GameData } from '../data/gameData';
import type { Loadout } from '../data/types';
import { buildTuningReport, createBuildEvaluator, scenarioDps, type TuningReport } from './report';

/** 단일 장비 조합을 다 해 볼 때의 상한 (그룹 안 칸별 후보 수의 곱) */
const MAX_SINGLE_COMBOS = 20000;

/**
 * 밸런스 검증 (세팅 단위).
 * 스킬마다 보스 세팅(a/a, 단일화)과 파밍 세팅(b/b, 다수화)을 따로 맞춰 쓰는 구조를 전제로 합니다.
 * 1. 세팅 간 차이: 같은 스킬에서 보스전에 파밍 세팅 ÷ 보스 세팅(예: 75~85%), 군집에서 보스 세팅 ÷ 파밍 세팅(예: 50~80%)
 * 2. 스킬 간 균형: 상황마다 유리한 세팅끼리 비교. 유리한 역할 스킬은 기준 100%, 불리한 역할은 (1 - 역할 기울기)
 * 3. 섞은 조합: 같은 무기를 쓴 맞춘 조합 대비 목표 범위 (보조무기를 맞추면 확실히 좋지만 안 맞아도 쓸 만함)
 * 4. 피해 % 합 편차: 기본 DPS 차이를 % 옵션이 아니라 곱해지는 수단으로 보정했는지
 * 5. 성장 순서와 단계별 증가폭
 * 6. 주력 스킬 비중: 연사형 세팅은 피해 비중 mainShare.spam 이상, 한 방형 세팅은 피해 비중 burstDamage 이상 + 시전 시간 비중 burstTime 이하
 * 7. 한 방형 세팅의 완성 쿨타임이 burstCooldown 범위
 * 8. 세트 vs 단일 장비: 완성 세팅에서 그룹(방어구, 장신구)의 세트 피스 수마다(2·3·4피스) 남은 칸을 가장 좋은 단일 장비로 채운
 *    세트 조합이, 그 그룹을 전부 단일 장비로 채운 가장 좋은 조합보다 강해야 함 (단일 장비는 모든 조합을 다 해 봄)
 * 9. 상황 특화 장신구 바꿔 끼기: 완성 세팅에서 상황 특화 세트(결투·소탕)를 서로 바꿔 끼면, 상황마다 그 상황에 맞는 세트가 1위이고
 *    맞지 않는 세트는 accessorySwap 범위 (보스 세팅·파밍 세팅 모두, 보스전·군집 모두)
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

  // 6·7. 주력 비중과 한 방형 쿨타임
  const evalBuild = createBuildEvaluator(data);
  for (const sk of balance.skills) {
    const name = data.skills.get(sk.skillId)?.name ?? sk.skillId;
    for (const setup of ['aa', 'bb'] as const) {
      const burst = sk.burst?.includes(setup) ?? false;
      const ev = evalBuild(sk[setup]);
      const label = `${name} ${setup === 'aa' ? '보스' : '파밍'} 세팅${burst ? ' (한 방형)' : ''}`;
      for (const sc of ev.scenarios) {
        const u = sc.rotation.usage.find((x) => x.skillId === sk.skillId);
        const share = (u?.dps ?? 0) / sc.rotation.dps;
        const time = u?.timeShare ?? 0;
        const m = rules.mainShare;
        checks.push({
          name: `주력 비중 (${scenarioName(sc.scenario.id)}): ${label}`,
          pass: burst ? share >= m.burstDamage && time <= m.burstTime : share >= m.spam,
          detail: burst
            ? `주력 피해 비중 ${pct(share)} (목표 ${pct(m.burstDamage)} 이상), 주력 시전 시간 비중 ${pct(time)} (목표 ${pct(m.burstTime)} 이하, 나머지 시간은 다른 스킬)`
            : `주력 스킬 피해 비중 ${pct(share)} (목표 ${pct(m.spam)} 이상)`,
        });
      }
      if (burst) {
        const cd = ev.skills.find((s) => s.skillId === sk.skillId)!.stats.cooldown;
        const [lo, hi] = rules.burstCooldown;
        checks.push({ name: `한 방형 쿨타임: ${label}`, pass: cd >= lo && cd <= hi, detail: `완성 쿨타임 ${cd.toFixed(2)}초 (목표 ${lo}~${hi}초)` });
      }
    }
  }

  // 8. 세트 vs 단일 장비 최적 조합
  for (const sk of balance.skills) {
    const name = data.skills.get(sk.skillId)?.name ?? sk.skillId;
    for (const setup of ['aa', 'bb'] as const) {
      const scenario = setup === 'aa' ? B : F;
      const base = resolveBuild(data, sk[setup]);
      const dpsOf = (l: Loadout) => scenarioDps(evaluate(data, l), scenario);
      for (const group of data.raw.slots.groups.filter((g) => g.setTiers.length > 0)) {
        const slots = data.raw.slots.slots.filter((s) => s.group === group.id);
        const setId = slots.map((s) => data.items.get(base[s.id] ?? '')?.setId).find(Boolean);
        if (!setId) continue;
        const singles = slots.map((s) => [...data.items.values()].filter((i) => i.slotType === s.slotType && !i.setId).map((i) => i.id));
        if (singles.some((c) => c.length === 0) || singles.reduce((n, c) => n * c.length, 1) > MAX_SINGLE_COMBOS) continue;
        // 그룹 전체를 단일 장비로: 모든 조합 중 최고
        let best = { dps: -Infinity, loadout: base };
        const walk = (i: number, l: Loadout) => {
          if (i === slots.length) {
            const dps = dpsOf(l);
            if (dps > best.dps) best = { dps, loadout: l };
            return;
          }
          for (const id of singles[i]!) walk(i + 1, { ...l, [slots[i]!.id]: id });
        };
        walk(0, base);
        const piece = (slotType: string) => [...data.items.values()].find((i) => i.setId === setId && i.slotType === slotType)?.id;
        for (const k of group.setTiers) {
          // 세트 k피스: 어느 칸에 세트를 끼우든(나머지는 최고 단일 조합 그대로) 단일 조합보다 강해야 함 → 가장 약한 배치로 비교
          let worst = Infinity;
          const choose = (start: number, picked: number[]) => {
            if (picked.length === k) {
              const l = { ...best.loadout };
              for (const j of picked) l[slots[j]!.id] = piece(slots[j]!.slotType) ?? null;
              worst = Math.min(worst, dpsOf(l));
              return;
            }
            for (let j = start; j < slots.length; j++) choose(j + 1, [...picked, j]);
          };
          choose(0, []);
          checks.push({
            name: `세트 vs 단일 (${group.name} ${k}피스): ${name} ${setup === 'aa' ? '보스' : '파밍'} 세팅`,
            pass: worst > best.dps,
            detail: `세트 ${k}피스 + 단일 ${fmt(worst)} vs ${group.name} 전부 단일 최고 조합 ${fmt(best.dps)} (${signed(worst / best.dps - 1)})`,
          });
        }
      }
    }
  }

  // 9. 상황 특화 장신구 바꿔 끼기
  const swap = rules.accessorySwap;
  const scenarioSets = [...data.sets.values()].filter((s) => s.focus.scope === 'scenario');
  if (swap && scenarioSets.length >= 2) {
    const setIds = new Set(scenarioSets.map((s) => s.id));
    const piece = (setId: string, slotType: string) => [...data.items.values()].find((i) => i.setId === setId && i.slotType === slotType)?.id ?? null;
    // 장착한 상황 특화 세트 장비를 모두 setId 세트의 같은 부위로
    const wearing = (base: Loadout, setId: string): Loadout => {
      const l = { ...base };
      for (const slot of data.slots) if (setIds.has(data.items.get(l[slot.id] ?? '')?.setId ?? '')) l[slot.id] = piece(setId, slot.slotType);
      return l;
    };
    for (const sk of balance.skills) {
      const name = data.skills.get(sk.skillId)?.name ?? sk.skillId;
      for (const setup of ['aa', 'bb'] as const) {
        const base = resolveBuild(data, sk[setup]);
        for (const fit of scenarioSets) {
          const scenario = fit.focus.target;
          const fitDps = scenarioDps(evaluate(data, wearing(base, fit.id)), scenario);
          for (const other of scenarioSets.filter((s) => s !== fit)) {
            const ratio = scenarioDps(evaluate(data, wearing(base, other.id)), scenario) / fitDps;
            checks.push({
              name: `장신구 바꿔 끼기 (${scenarioName(scenario)}): ${name} ${setup === 'aa' ? '보스' : '파밍'} 세팅에 ${other.name}`,
              pass: ratio >= swap[0] && ratio <= swap[1],
              detail: `${other.name} = ${fit.name}의 ${pct(ratio)} (허용 ${pct(swap[0])}~${pct(swap[1])})`,
            });
          }
        }
      }
    }
  }

  return { checks, pass: checks.every((c) => c.pass), tuning };
}
