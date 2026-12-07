// 단위 테스트용 작은 데이터. 실제 data/*.json과 무관합니다.
import type { ItemDef, RawGameData } from '../src/core/data/types';

const setPiece = (slot: string): ItemDef => ({
  id: `item_set_${slot}`,
  name: `세트 ${slot}`,
  slotType: slot,
  setId: 'set_test',
  modifiers: [{ kind: 'stat', scope: 'global', stat: 'attack', op: 'flat', value: 10 }],
});

export function makeFixture(): RawGameData {
  return {
    tags: [
      { id: 'melee', name: '근접' },
      { id: 'projectile', name: '투사체' },
      { id: 'fire', name: '화염' },
    ],
    slots: {
      groups: [
        { id: 'armor', name: '방어구', setTiers: [2, 3, 4] },
        { id: 'accessory', name: '장신구', setTiers: [2] },
        { id: 'weapon', name: '무기', setTiers: [] },
        { id: 'subweapon', name: '보조무기', setTiers: [] },
      ],
      slots: [
        { id: 'helmet', name: '투구', slotType: 'helmet', group: 'armor' },
        { id: 'chest', name: '갑옷', slotType: 'chest', group: 'armor' },
        { id: 'gloves', name: '장갑', slotType: 'gloves', group: 'armor' },
        { id: 'boots', name: '신발', slotType: 'boots', group: 'armor' },
        { id: 'ring_1', name: '반지 1', slotType: 'ring', group: 'accessory' },
        { id: 'ring_2', name: '반지 2', slotType: 'ring', group: 'accessory' },
        { id: 'weapon', name: '무기', slotType: 'weapon', group: 'weapon' },
        { id: 'subweapon', name: '보조무기', slotType: 'subweapon', group: 'subweapon' },
      ],
    },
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
    items: [
      setPiece('helmet'),
      setPiece('chest'),
      setPiece('gloves'),
      setPiece('boots'),
      {
        id: 'item_ring_fire',
        name: '화염 반지',
        slotType: 'ring',
        modifiers: [{ kind: 'stat', scope: 'tag', target: 'fire', stat: 'damage', op: 'percent', value: 0.5 }],
      },
      {
        id: 'item_ring_global',
        name: '범용 반지',
        slotType: 'ring',
        modifiers: [{ kind: 'stat', scope: 'global', stat: 'damage', op: 'percent', value: 0.5 }],
      },
      {
        id: 'item_split_staff',
        name: '분열 지팡이',
        slotType: 'weapon',
        direction: { skillId: 'skill_bolt', dir: 'a' },
        modifiers: [
          { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'split', params: { count: 3, damageRatio: 1, overflow: 0 } },
        ],
      },
      {
        id: 'item_split_orb',
        name: '분열 보주',
        slotType: 'subweapon',
        direction: { skillId: 'skill_bolt', dir: 'a' },
        modifiers: [
          { kind: 'behaviorParam', scope: 'skill', target: 'skill_bolt', behavior: 'split', param: 'count', op: 'flat', value: 1 },
        ],
      },
      {
        id: 'item_echo_staff',
        name: '잔상 지팡이',
        slotType: 'weapon',
        direction: { skillId: 'skill_bolt', dir: 'b' },
        modifiers: [
          { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'echo', params: { repeats: 1, damageRatio: 0.5 } },
        ],
      },
      {
        id: 'item_echo_orb',
        name: '잔상 보주',
        slotType: 'subweapon',
        direction: { skillId: 'skill_bolt', dir: 'b' },
        modifiers: [
          { kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'damage', op: 'percent', value: 0.2, condition: { hasBehavior: 'echo' } },
        ],
      },
    ],
    sets: [
      {
        id: 'set_test',
        name: '테스트 세트',
        group: 'armor',
        focus: { scope: 'skill', target: 'skill_bolt' },
        tiers: {
          '2': [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'damage', op: 'percent', value: 1 }],
          '3': [{ kind: 'stat', scope: 'skill', target: 'skill_bolt', stat: 'cooldown', op: 'percent', value: 1 }],
          '4': [
            // 마지막 단계: 눈에 보이는 형태 변화 필수
            { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'mark', params: { damageRatio: 0.5 } },
            { kind: 'behaviorParam', scope: 'skill', target: 'skill_bolt', behavior: 'split', param: 'count', op: 'flat', value: 2 },
            {
              kind: 'stat',
              scope: 'skill',
              target: 'skill_bolt',
              stat: 'hitCount',
              op: 'flat',
              value: 1,
              condition: { hasBehavior: 'split' },
            },
          ],
        },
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
      ultimates: [
        { id: 'ult_bolt_a', name: '볼트 a', skillId: 'skill_bolt', dir: 'a', type: 'single', hits: 2, duration: 0.5, fx: 'mark', finishFx: 'mark', description: '' },
        { id: 'ult_bolt_b', name: '볼트 b', skillId: 'skill_bolt', dir: 'b', type: 'multi', hits: 2, duration: 0.5, fx: 'mark', finishFx: 'mark', description: '' },
      ],
    },
    balance: {
      tolerances: { damagePercentSpread: 0.2 },
      roles: [
        { id: 'single', name: '단일 특화', primaryScenario: 'single' },
        { id: 'area', name: '광역 특화', primaryScenario: 'crowd' },
      ],
      setupRules: {
        boss: { scenario: 'single', role: 'single' },
        farm: { scenario: 'crowd', role: 'area' },
        crossRatio: { boss: [0.75, 0.85], farm: [0.4, 0.8] },
        skillSpread: 0.1,
        roleTilt: 0.1,
        mixedRatio: [0.8, 0.95],
        mainShare: { spam: 0.99, burstDamage: 0.5, burstTime: 0.35 },
        burstCooldown: [6, 8],
      },
      stepGainRanges: {},
      builds: [],
      skills: [],
      progressions: [],
    },
    grades: {
      stepGain: 1.2,
      breakthroughGain: 1.1,
      stepGainRange: [0.1, 0.3],
      moduleScale: [1, 1.2, 1.4, 1.6],
      awakening: { share: 0, pairs: [] },
      grades: [
        { id: 'common', name: '일반', color: '#aaaaaa', breakthrough: false, attack: 0 },
        { id: 'rare', name: '희귀', color: '#4488ff', breakthrough: true, attack: 10 },
        { id: 'epic', name: '영웅', color: '#aa66ff', breakthrough: false, attack: 20 },
        { id: 'legendary', name: '전설', color: '#ff9933', breakthrough: true, attack: 30 },
      ],
    },
  };
}
