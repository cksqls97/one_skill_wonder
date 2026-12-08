// 단위 테스트용 작은 데이터. 실제 data/*.json과 무관합니다.
import type { ModifierDef, RawGameData } from '../src/core/data/types';
import type { SourcedModifier } from '../src/core/modifiers/pipeline';

/**
 * 시험용 수정자 묶음 (v1의 시험용 아이템·세트 단계 자리). 이름으로 골라 sourced()로 수정자 목록을 만듦
 */
export const FIXTURE_MODS: Record<string, ModifierDef[]> = {
  ring_fire: [{ kind: 'stat', scope: 'tag', target: 'fire', stat: 'damage', op: 'percent', value: 0.5 }],
  ring_global: [{ kind: 'stat', scope: 'global', stat: 'damage', op: 'percent', value: 0.5 }],
  split: [{ kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'split', params: { count: 3, damageRatio: 1, overflow: 0 } }],
  split_plus: [{ kind: 'behaviorParam', scope: 'skill', target: 'skill_bolt', behavior: 'split', param: 'count', op: 'flat', value: 1 }],
  echo: [{ kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'echo', params: { repeats: 1, damageRatio: 0.5 } }],
  echo_boost: [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'damage', op: 'percent', value: 0.2, condition: { hasBehavior: 'echo' } }],
  tier4: [
    { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'mark', params: { damageRatio: 0.5 } },
    { kind: 'behaviorParam', scope: 'skill', target: 'skill_bolt', behavior: 'split', param: 'count', op: 'flat', value: 2 },
    { kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'hitCount', op: 'flat', value: 1, condition: { hasBehavior: 'split' } },
  ],
  bolt_double: [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'damage', op: 'mult', value: 2 }],
  bolt_haste: [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'cooldown', op: 'mult', value: 2 }],
};

/** 이름들의 수정자 묶음을 출처와 함께 */
export function sourced(...names: string[]): SourcedModifier[] {
  return names.flatMap((n) => FIXTURE_MODS[n]!.map((def) => ({ def, source: { kind: 'debug' as const, id: n, name: n } })));
}

/** 수정자 정의를 바로 출처와 함께 */
export function sourcedDefs(defs: ModifierDef[], name = 'test'): SourcedModifier[] {
  return defs.map((def) => ({ def, source: { kind: 'debug' as const, id: name, name } }));
}

export function makeFixture(): RawGameData {
  const ult = (id: string, skillId: string, dir: 'a' | 'b') => ({
    id,
    name: id,
    skillId,
    dir,
    type: dir === 'a' ? ('single' as const) : ('multi' as const),
    hits: 2,
    duration: 0.5,
    fx: 'mark',
    finishFx: 'mark',
    description: '',
  });
  return {
    tags: [
      { id: 'melee', name: '근접' },
      { id: 'projectile', name: '투사체' },
      { id: 'fire', name: '화염' },
    ],
    skills: [
      {
        id: 'skill_basic',
        name: '기본',
        tags: ['melee'],
        base: { damage: 1, hitCount: 1, cooldown: 0, castTime: 1, areaScale: 1, maxTargets: 1 },
        range: 200,
        runtime: { kind: 'arc', radius: 80, angleDeg: 120 },
      },
      {
        id: 'skill_bolt',
        name: '볼트',
        tags: ['projectile', 'fire'],
        base: { damage: 2, hitCount: 1, cooldown: 4, castTime: 1, areaScale: 1, maxTargets: 1 },
        range: 200,
        runtime: { kind: 'projectile', speed: 600, range: 500, radius: 12 },
      },
    ],
    classDef: { id: 'class_test', name: '테스트', level: 50, baseStats: { attack: 100 }, skills: ['skill_basic', 'skill_bolt'] },
    scenarios: {
      combatPowerScenario: 'single',
      scenarios: [
        { id: 'single', name: '단일', targets: 1 },
        { id: 'crowd', name: '다수', targets: 5 },
      ],
    },
    ultimates: {
      cooldown: 45,
      castTime: 1,
      invulnAfter: 1,
      burstSeconds: 6,
      minAdvantage: 1.5,
      range: 480,
      base: { id: 'ult_base', name: '기본', skillId: 'skill_bolt', type: 'single', burstSeconds: 4, hits: 2, duration: 0.5, fx: 'mark', finishFx: 'mark', description: '' },
      multiTargets: 5,
      windup: 0.3,
      auraRadius: 40,
      hitRadius: 40,
      hitJitter: 1,
      finishRadius: 100,
      shockRadius: 150,
      patternFeel: { hitEmphasis: 1.5, finishEmphasis: 2.5, hitRingRadius: 50, finishRingDelay: 0.1, finishRings: [1.5], finishOthersScale: 0.5 },
      ultimates: [ult('ult_basic_a', 'skill_basic', 'a'), ult('ult_basic_b', 'skill_basic', 'b'), ult('ult_bolt_a', 'skill_bolt', 'a'), ult('ult_bolt_b', 'skill_bolt', 'b')],
    },
  };
}
