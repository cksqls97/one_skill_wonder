import type { GameData } from '../data/gameData';
import type { ScenarioDef, UltimateCore } from '../data/types';
import { computeCharacter, computeSkill, type CharacterResult, type SkillResult, type SourcedModifier } from '../modifiers/pipeline';
import { BEHAVIOR_ORDER, BEHAVIORS, directTotal, type CastAccumulator } from './behaviors';
import { computeRotation, type RotationResult } from './rotation';

export interface ScenarioResult {
  scenario: ScenarioDef;
  /** 스킬별 시전 1회 피해 */
  damagePerCast: Record<string, number>;
  rotation: RotationResult;
}

/** 주력 스킬과 고른 방향 (형태 사다리 단계 1 이후). 이펙트 변형·자동 조준·손 조작이 이것을 봄 */
export interface SkillDirection {
  skillId: string;
  dir: 'a' | 'b';
}

export interface Evaluation {
  character: CharacterResult;
  skills: SkillResult[];
  scenarios: ScenarioResult[];
  /** 전투력 = 기준 상황의 로테이션 전체 DPS */
  combatPower: number;
  /** 주력 스킬 (출정에서 고른 스킬, 없으면 undefined) */
  mainSkillId?: string;
  /** 고른 방향 (방향을 아직 고르지 않았으면 undefined) */
  weaponDirection?: 'a' | 'b';
  /** 주력 스킬과 고른 방향 (v1의 무기 자리: 이펙트 변형·자동 조준·손 조작이 봄) */
  weapon?: SkillDirection;
  /** 지금 형태의 진화 단계 (출정 평가만, 0 = 기본 형태). 화면이 이펙트 색을 고름 (2026-12-08) */
  formStep?: number;
  /** 쓸 수 있는 궁극기와 대상 하나당 피해 (= 전투력 × burstSeconds). 극의 전에는 null */
  ultimate: { def: UltimateCore; damage: number; burstSeconds: number; isBase: boolean } | null;
}

export interface EvaluateOptions {
  /** 이번에 쓰는 스킬 (없으면 클래스의 모든 스킬) */
  skills?: string[];
  /** 주력 스킬 (형태 사다리를 오르는 스킬) */
  mainSkillId?: string;
  /** 주력 스킬의 방향 (단계 1에서 고름) */
  dir?: 'a' | 'b';
  /** 지금 형태의 진화 단계 (화면 이펙트 색, 수치와 무관) */
  formStep?: number;
  /** 궁극기: 'direction'이면 주력·방향의 궁극기(극의), 'base'면 기본 궁극기, 없으면 궁극기 없음 */
  ultimate?: 'direction' | 'base';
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

/** 궁극기 (전투력에 비례). 극의를 열면 주력·방향의 궁극기, 'base'면 기본 궁극기 */
function ultimateFor(data: GameData, opts: EvaluateOptions, combatPower: number): Evaluation['ultimate'] {
  const file = data.raw.ultimates;
  if (opts.ultimate === 'direction' && opts.mainSkillId && opts.dir) {
    const def = file.ultimates.find((u) => u.skillId === opts.mainSkillId && u.dir === opts.dir);
    if (def) return { def, damage: combatPower * file.burstSeconds, burstSeconds: file.burstSeconds, isBase: false };
  }
  if (opts.ultimate) return { def: file.base, damage: combatPower * file.base.burstSeconds, burstSeconds: file.base.burstSeconds, isBase: true };
  return null;
}

/**
 * 수정자 목록 하나를 평가합니다 (출정 구매·형태 단계·검혼 트리가 바뀔 때만 호출하고 매 프레임 호출하지 않습니다).
 * 수정자는 출정 상태가 만듦 (core/expedition의 expeditionModifiers).
 */
export function evaluate(data: GameData, modifiers: SourcedModifier[], opts: EvaluateOptions = {}): Evaluation {
  const { classDef, scenarios } = data.raw;
  const character = computeCharacter(classDef, modifiers);
  const skillIds = opts.skills ?? classDef.skills;
  const skills = skillIds.map((id) => computeSkill(data.skills.get(id)!, modifiers));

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
  const weapon = opts.mainSkillId && opts.dir ? { skillId: opts.mainSkillId, dir: opts.dir } : undefined;
  return {
    character,
    skills,
    scenarios: scenarioResults,
    combatPower: cp.rotation.dps,
    mainSkillId: opts.mainSkillId,
    weaponDirection: weapon?.dir,
    weapon,
    ...(opts.formStep !== undefined ? { formStep: opts.formStep } : {}),
    ultimate: ultimateFor(data, opts, cp.rotation.dps),
  };
}
