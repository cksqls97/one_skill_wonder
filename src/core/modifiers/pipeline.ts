import type {
  BehaviorType,
  ClassDef,
  ModifierDef,
  ModifierScope,
  SkillDef,
  SkillStatId,
  UtilityStatId,
} from '../data/types';
import { applyStat, SKILL_STAT_IDS, STAT_RULES, UTILITY_STAT_IDS } from './statRules';

/**
 * 수정자 파이프라인.
 * 순서: 기본 수치 → 범용 → 태그 → 스킬 전용 → 형태 변화
 * 합산 방식(v2): 최종 = (기본 + 고정값 합) × (1 + % 합) × 배수 곱. %끼리는 더하고(v1의 B), 배수(mult)끼리만 곱합니다.
 */

/**
 * 수정자의 출처 (디버그 표시용).
 * line 구매 라인, milestone 마일스톤, form 형태 사다리 단계, tree 검혼 트리 노드, soul 검혼 누적 보너스, scale 축척 단계, essence 정수, debug 디버그
 */
export interface ModifierSource {
  kind: 'line' | 'milestone' | 'form' | 'tree' | 'soul' | 'scale' | 'surge' | 'essence' | 'debug';
  id: string;
  name: string;
}

export interface SourcedModifier {
  def: ModifierDef;
  source: ModifierSource;
}

export type Stage = 'global' | 'tag' | 'skill' | 'behavior';
export const STAGE_ORDER: Stage[] = ['global', 'tag', 'skill', 'behavior'];

export interface AppliedModifier extends SourcedModifier {
  stage: Stage;
  active: boolean;
  /** 비활성일 때 이유 */
  reason?: string;
}

export interface ActiveBehavior {
  type: BehaviorType;
  params: Record<string, number>;
  sources: string[];
}

export interface SkillResult {
  skillId: string;
  name: string;
  base: Record<SkillStatId, number>;
  stats: Record<SkillStatId, number>;
  behaviors: ActiveBehavior[];
  /** 이 스킬에 해당하는 수정자 전체 (단계 순서로 정렬, 비활성 포함) */
  applied: AppliedModifier[];
}

export interface CharacterResult {
  attack: number;
  /** 유틸리티 능력치 합 (% 는 소수, 고정값은 그대로). 모듈의 생존·파밍 효과 */
  utility: Record<UtilityStatId, number>;
  applied: AppliedModifier[];
}

function targets(def: ModifierDef, skill: SkillDef): boolean {
  const scope: ModifierScope = def.scope;
  if (scope === 'global') return true;
  if (scope === 'tag') return skill.tags.includes(def.target ?? '');
  return def.target === skill.id;
}

function stageOf(def: ModifierDef): Stage {
  return def.kind === 'stat' ? def.scope : 'behavior';
}

function sortByStage(list: AppliedModifier[]): AppliedModifier[] {
  return [...list].sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage));
}

export function computeCharacter(classDef: ClassDef, modifiers: SourcedModifier[]): CharacterResult {
  let flat = 0;
  const applied: AppliedModifier[] = [];
  const utility = Object.fromEntries(UTILITY_STAT_IDS.map((s) => [s, 0])) as Record<UtilityStatId, number>;
  for (const m of modifiers) {
    if (m.def.kind !== 'stat') continue;
    if (m.def.stat === 'attack') {
      flat += m.def.value;
      applied.push({ ...m, stage: 'global', active: true });
    } else if (STAT_RULES[m.def.stat].owner === 'utility') {
      utility[m.def.stat as UtilityStatId] += m.def.value;
      applied.push({ ...m, stage: 'global', active: true });
    }
  }
  return { attack: applyStat('attack', classDef.baseStats.attack, flat, 0), utility, applied };
}

export function computeSkill(skill: SkillDef, modifiers: SourcedModifier[]): SkillResult {
  const relevant = modifiers.filter(
    (m) => targets(m.def, skill) && !(m.def.kind === 'stat' && STAT_RULES[m.def.stat].owner !== 'skill'),
  );
  const applied: AppliedModifier[] = [];

  // 1. 형태 변화 부여 (같은 종류가 여러 번 붙으면 파라미터별 최댓값)
  const behaviors = new Map<BehaviorType, ActiveBehavior>();
  for (const m of relevant) {
    if (m.def.kind !== 'behavior') continue;
    const existing = behaviors.get(m.def.behavior);
    if (existing) {
      for (const [k, v] of Object.entries(m.def.params)) existing.params[k] = Math.max(existing.params[k] ?? v, v);
      existing.sources.push(m.source.name);
    } else {
      behaviors.set(m.def.behavior, { type: m.def.behavior, params: { ...m.def.params }, sources: [m.source.name] });
    }
    applied.push({ ...m, stage: 'behavior', active: true });
  }

  // 2. 형태 변화 파라미터 수정 (해당 형태 변화가 있을 때만)
  for (const m of relevant) {
    if (m.def.kind !== 'behaviorParam') continue;
    const b = behaviors.get(m.def.behavior);
    if (b) {
      b.params[m.def.param] = (b.params[m.def.param] ?? 0) + m.def.value;
      applied.push({ ...m, stage: 'behavior', active: true });
    } else {
      applied.push({ ...m, stage: 'behavior', active: false, reason: `${m.def.behavior} 형태 변화 없음` });
    }
  }

  // 3. 능력치 수정 (조건 확인 후 고정값/% 합산)
  const flat = Object.fromEntries(SKILL_STAT_IDS.map((s) => [s, 0])) as Record<SkillStatId, number>;
  const percent = { ...flat };
  const mult = Object.fromEntries(SKILL_STAT_IDS.map((s) => [s, 1])) as Record<SkillStatId, number>;
  for (const m of relevant) {
    if (m.def.kind !== 'stat') continue;
    const cond = m.def.condition;
    if (cond && !behaviors.has(cond.hasBehavior)) {
      applied.push({ ...m, stage: stageOf(m.def), active: false, reason: `${cond.hasBehavior} 형태 변화 없음` });
      continue;
    }
    const stat = m.def.stat as SkillStatId;
    if (m.def.op === 'flat') flat[stat] += m.def.value;
    else if (m.def.op === 'mult') mult[stat] *= m.def.value;
    else percent[stat] += m.def.value;
    applied.push({ ...m, stage: stageOf(m.def), active: true });
  }

  const stats = Object.fromEntries(
    SKILL_STAT_IDS.map((s) => [s, applyStat(s, skill.base[s], flat[s], percent[s], mult[s])]),
  ) as Record<SkillStatId, number>;

  return {
    skillId: skill.id,
    name: skill.name,
    base: { ...skill.base },
    stats,
    behaviors: [...behaviors.values()],
    applied: sortByStage(applied),
  };
}
