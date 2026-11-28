import type { GameData } from '../data/gameData';
import type { Loadout, ScenarioDef } from '../data/types';
import { collectModifiers, getSetStatuses, type SetStatus } from '../items/loadout';
import { computeCharacter, computeSkill, type CharacterResult, type SkillResult } from '../modifiers/pipeline';
import { BEHAVIOR_ORDER, BEHAVIORS, directTotal, type CastAccumulator } from './behaviors';
import { computeRotation, type RotationResult } from './rotation';

export interface ScenarioResult {
  scenario: ScenarioDef;
  /** 스킬별 시전 1회 피해 */
  damagePerCast: Record<string, number>;
  rotation: RotationResult;
}

export interface Evaluation {
  character: CharacterResult;
  skills: SkillResult[];
  sets: SetStatus[];
  scenarios: ScenarioResult[];
  /** 전투력 = 기준 상황의 로테이션 전체 DPS */
  combatPower: number;
}

/** 시전 1회 기대 피해 = (타수 × 타격 피해 × 대상 수 + 추가 피해) × 시전 배율 */
export function damagePerCast(skill: SkillResult, attack: number, targets: number): number {
  const s = skill.stats;
  const areaTargets = Math.min(targets, s.crowdTargets * s.areaScale);
  const acc: CastAccumulator = {
    hitDamage: attack * s.damage,
    castDamage: attack * s.damage * s.hitCount,
    targets,
    areaTargets,
    areaScale: s.areaScale,
    targetsPerHit: areaTargets,
    castMultiplier: 1,
    directExtra: 0,
    extraPerCast: 0,
  };
  for (const type of BEHAVIOR_ORDER) {
    const b = skill.behaviors.find((x) => x.type === type);
    if (b) BEHAVIORS[type].apply(acc, b.params);
  }
  return (directTotal(acc) + acc.extraPerCast) * acc.castMultiplier;
}

/** 장비 상태 하나를 평가합니다. 장착/해제할 때만 호출하고 매 프레임 호출하지 않습니다. */
export function evaluate(data: GameData, loadout: Loadout): Evaluation {
  const modifiers = collectModifiers(data, loadout);
  const { classDef, scenarios } = data.raw;
  const character = computeCharacter(classDef, modifiers);
  const skills = classDef.skills.map((id) => computeSkill(data.skills.get(id)!, modifiers));

  const scenarioResults = scenarios.scenarios.map((scenario): ScenarioResult => {
    const dpc = Object.fromEntries(skills.map((s) => [s.skillId, damagePerCast(s, character.attack, scenario.targets)]));
    const rotation = computeRotation(
      skills.map((s) => ({
        skillId: s.skillId,
        damagePerCast: dpc[s.skillId]!,
        castTime: s.stats.castTime,
        cooldown: s.stats.cooldown,
      })),
    );
    return { scenario, damagePerCast: dpc, rotation };
  });

  const cp = scenarioResults.find((r) => r.scenario.id === scenarios.combatPowerScenario)!;
  return {
    character,
    skills,
    sets: getSetStatuses(data, loadout),
    scenarios: scenarioResults,
    combatPower: cp.rotation.dps,
  };
}
