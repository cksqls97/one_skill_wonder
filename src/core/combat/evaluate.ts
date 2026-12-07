import type { GameData } from '../data/gameData';
import type { ItemGrades, Loadout, ScenarioDef, UltimateCore } from '../data/types';
import { collectModifiers, getSetStatuses, skillInvestment, type SetStatus } from '../items/loadout';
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
  /** 스킬별 투자 장비 수 (주력 스킬 표시에 씀, skillInvestment 참고) */
  investment: Record<string, number>;
  /** 장착한 무기의 강화 방향 (무기가 없으면 undefined) */
  weaponDirection?: 'a' | 'b';
  /** 장착한 무기가 강화하는 스킬과 방향 (무기가 없으면 undefined) */
  weapon?: { skillId: string; dir: 'a' | 'b' };
  /** 장착한 무기의 궁극기와 대상 하나당 피해 (= 전투력 × burstSeconds). 무기가 없으면 undefined */
  ultimate: { def: UltimateCore; damage: number; burstSeconds: number; isBase: boolean };
}

/** 시전 1회 기대 피해 = (타수 × 타격 피해 × 대상 수 + 추가 피해) × 시전 배율 */
export function damagePerCast(skill: SkillResult, attack: number, targets: number): number {
  const s = skill.stats;
  const areaTargets = Math.min(targets, Math.round(s.maxTargets));
  const acc: CastAccumulator = {
    hitDamage: attack * s.damage,
    castDamage: attack * s.damage * s.hitCount,
    targets,
    areaTargets,
    areaScale: s.areaScale,
    targetsPerHit: areaTargets,
    primaryPerHit: Math.min(targets, 1),
    primaryExtra: 0,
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

function weaponItem(data: GameData, loadout: Loadout, slotType = 'weapon') {
  for (const slot of data.slots) {
    const itemId = loadout[slot.id];
    if (slot.slotType === slotType && itemId) return data.items.get(itemId);
  }
  return undefined;
}

function weaponDirection(data: GameData, loadout: Loadout): 'a' | 'b' | undefined {
  return weaponItem(data, loadout)?.direction?.dir;
}

/**
 * 궁극기 (장비로 강화되지 않고, 전투력에 비례). 같은 스킬·방향의 무기와 보조무기를 함께 끼면
 * 그 방향의 a/b 궁극기, 그 외 모든 상황(무기 없음, 보조무기 없음, 방향이 다름)에는 기본 궁극기.
 */
function ultimateFor(data: GameData, loadout: Loadout, combatPower: number): Evaluation['ultimate'] {
  const file = data.raw.ultimates;
  const w = weaponItem(data, loadout)?.direction;
  const s = weaponItem(data, loadout, 'subweapon')?.direction;
  const matched = w && s && w.skillId === s.skillId && w.dir === s.dir;
  const def = matched ? file.ultimates.find((u) => u.skillId === w.skillId && u.dir === w.dir) : undefined;
  if (def) return { def, damage: combatPower * file.burstSeconds, burstSeconds: file.burstSeconds, isBase: false };
  return { def: file.base, damage: combatPower * file.base.burstSeconds, burstSeconds: file.base.burstSeconds, isBase: true };
}

/** 장비 상태 하나를 평가합니다(grades: 아이템 등급, 없으면 모두 일반). 장착/해제할 때만 호출하고 매 프레임 호출하지 않습니다. */
export function evaluate(data: GameData, loadout: Loadout, grades?: ItemGrades): Evaluation {
  const modifiers = collectModifiers(data, loadout, grades);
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
    sets: getSetStatuses(data, loadout, grades),
    scenarios: scenarioResults,
    combatPower: cp.rotation.dps,
    weaponDirection: weaponDirection(data, loadout),
    weapon: weaponItem(data, loadout)?.direction,
    ultimate: ultimateFor(data, loadout, cp.rotation.dps),
    investment: skillInvestment(data, loadout),
  };
}
