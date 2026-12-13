// 데이터 파일(JSON)의 형태 정의.
// core 계층은 Phaser를 import하지 않습니다.

/** 강화 범위 3단계: 범용 → 태그 → 스킬 전용 */
export type ModifierScope = 'global' | 'tag' | 'skill';
/** flat 고정값, percent % (같은 능력치끼리 더함), mult 배수 (서로 곱함: 마일스톤·형태 단계·검혼 화력·정수, v2) */
export type ModifierOp = 'flat' | 'percent' | 'mult';

/** 캐릭터 능력치 (스킬과 무관하게 캐릭터에 붙는 값) */
export type CharacterStatId = 'attack';
/** 스킬 능력치 */
export type SkillStatId =
  | 'damage' // 타격 1회당 공격력 계수
  | 'hitCount' // 시전 1회당 타격 횟수
  | 'cooldown' // 초
  | 'castTime' // 초
  | 'areaScale' // 사거리 배율
  | 'maxTargets'; // 타격 1회가 사거리 안에서 맞히는 최대 적 수 (다수기 규칙)
/**
 * 유틸리티 능력치 (전투력과 무관하게 캐릭터 전체에 붙음, global만): 최대 체력 %, 받는 피해 %(음수 = 줄임),
 * 구르기 재사용 회복 속도 %, 구르기 무적 시간(초, 고정값), 흡혈(준 피해 비례).
 */
export type UtilityStatId = 'maxHp' | 'damageTaken' | 'dodgeRecovery' | 'dodgeInvuln' | 'lifesteal';
export type StatId = CharacterStatId | SkillStatId | UtilityStatId;

/** 형태 변화 종류. 각 종류는 독립 컴포넌트로 구현됩니다. */
export type BehaviorType =
  | 'spin_chase'
  | 'split'
  | 'gale'
  | 'maelstrom'
  | 'scatter'
  | 'swarm'
  | 'sweep'
  | 'frenzy'
  | 'combo'
  | 'focus_strike'
  | 'cross_slash'
  | 'implode'
  | 'multi_slash'
  | 'flurry'
  | 'finisher'
  | 'rush'
  | 'chain'
  | 'parallel'
  | 'encircle'
  | 'blade_rain'
  | 'mark'
  | 'duel_mark'
  | 'spread'
  | 'gather'
  | 'nova'
  | 'return_strike'
  | 'afterimage'
  | 'echo'
  | 'fusion_wave'
  | 'fusion_whirl'
  | 'fusion_iaido'
  | 'fusion_dash'
  | 'fusion_barrage'
  | 'fusion_orbit'
  | 'fusion_basic'
  | 'fusion_chain'
  | 'kill_reset'
  | 'blade_field'
  | 'steer_dash'
  | 'phantom_dash';

export interface ModifierCondition {
  /** 해당 형태 변화가 스킬에 붙어 있을 때만 적용 */
  hasBehavior: BehaviorType;
}

/** 능력치 수정자 */
export interface StatModifierDef {
  kind: 'stat';
  scope: ModifierScope;
  /** scope가 tag면 태그 이름, skill이면 스킬 ID. global이면 생략 */
  target?: string;
  stat: StatId;
  op: ModifierOp;
  value: number;
  condition?: ModifierCondition;
}

/** 형태 변화 부여 */
export interface BehaviorGrantDef {
  kind: 'behavior';
  /** skill: 그 스킬에만, tag: 그 태그를 가진 모든 스킬에, global: 모든 스킬에 (각인) */
  scope: ModifierScope;
  /** global이면 생략 */
  target?: string;
  behavior: BehaviorType;
  params: Record<string, number>;
}

/** 형태 변화 파라미터 수정 (해당 형태 변화가 있을 때만 의미가 있음) */
export interface BehaviorParamModifierDef {
  kind: 'behaviorParam';
  scope: 'skill';
  target: string;
  behavior: BehaviorType;
  param: string;
  op: 'flat';
  value: number;
}

export type ModifierDef = StatModifierDef | BehaviorGrantDef | BehaviorParamModifierDef;

export type SkillRuntimeDef =
  | { kind: 'arc'; radius: number; angleDeg: number; markSpin?: number; markJitter?: number; finishMark?: boolean }
  | { kind: 'spin'; radius: number }
  | { kind: 'line'; length: number; width: number; chargeRatio: number }
  | { kind: 'dash'; distance: number; width: number; dashRatio: number; /** 조준선 위 적의 뒤쪽 가장자리를 이만큼만 지나 멈춤 (없으면 늘 distance) */ passBeyond?: number }
  | { kind: 'orbit'; radius: number; duration: number; blades: number }
  | { kind: 'projectile'; speed: number; range: number; radius: number };

export interface SkillDef {
  id: string;
  name: string;
  tags: string[];
  base: Record<SkillStatId, number>;
  /** 다수기 사거리: 캐릭터에서 이 거리(px, 사거리 배율 적용) 안의 적에게 유도 타격 */
  range: number;
  runtime: SkillRuntimeDef;
  /**
   * 손을 쓰는 조작 (보스 세팅 a 전용, 이 스킬의 a 무기를 꼈을 때만). 파밍 세팅 b와 기본 상태는 손이 필요 없게 두므로 a만 둘 수 있음.
   * 아무것도 안 하면(탭·누르고 있기) 이론 DPS 그대로, 잘 다루면 약 +10%. 서툴면 피해나 시간 손해. 스킬끼리 겹치는 방식이 없게
   */
  mechanics?: { a?: SkillMechanicDef };
}

/**
 * 차징: 누르는 순간 쿨타임이 돌고 기를 모음 (일직선 베기는 원래 모으는 구간 시전 시간 × chargeRatio를 먼저 채운 뒤부터).
 * 떼는 순간 시전, 피해 배율 = 1 + (fullMultiplier - 1) × 모은 비율² (chargeTime초에 가득). 가득 찬 뒤 maxHold초가 지나면 저절로 시전.
 * 덜 모으면 피해 손해, 너무 오래 쥐면 시간 손해. 모으는 동안 이동 속도 × moveScale, 다른 스킬은 못 씀
 */
export interface SkillChargeMechanic {
  type: 'charge';
  chargeTime: number;
  fullMultiplier: number;
  maxHold: number;
  moveScale: number;
}

/**
 * 거리 집중: 이 스킬의 대상(사거리 안 가장 가까운 적)과의 거리(몸 가장자리 기준)가 minDistance~maxDistance 안이면 집중이 rampTime초에 걸쳐 차오르고,
 * 벗어나면 decayTime초에 걸쳐 빠짐. 시전할 때 피해 배율 = 1 + maxBonus × 집중
 */
export interface SkillDistanceMechanic {
  type: 'distance';
  minDistance: number;
  maxDistance: number;
  rampTime: number;
  decayTime: number;
  maxBonus: number;
}

/**
 * 날끝: 회전 타격 때 대상(발밑 중심)이 캐릭터에서 minDistance~maxDistance(회오리 끝부분, 화면의 날끝 띠)에 있으면 그 타격 피해 × (1 + bonus).
 * 값은 범위 배율 1 기준. 범위 옵션(areaScale)으로 회오리가 커지면 띠의 바깥 끝이 같은 비율로 밀려나고 폭(max - min)은 그대로
 * (난이도·보너스는 같고 이펙트 끝과 띠가 계속 맞음). 바깥 끝은 그 스킬 사거리를 넘지 않음.
 * 너무 붙거나 멀면 보너스 없음 (회오리 a는 손을 떼면 대상에게 붙어 버림)
 */
export interface SkillTipMechanic {
  type: 'tip';
  minDistance: number;
  maxDistance: number;
  bonus: number;
}

/**
 * 결정타: 시전의 마지막 타격 순간 early초 전부터 late초 뒤까지 키를 새로 누르면, 시전이 끝난 직후 이번 시전에 맞은 적마다 받은 피해 × bonusRatio를 더 넣음.
 * 그보다 일찍 누르면 이번 시전은 실패, 누르고만 있으면 아무 일 없음.
 * 화면: 좁혀 드는 고리가 마지막 타격 순간 판정선에 닿아 멈추고, 그 바깥 성공 구간 띠(early초 동안 고리가 지나는 범위) 안에 있거나 판정선에 닿아 있을 때 누르면 성공
 */
export interface SkillFinisherMechanic {
  type: 'finisher';
  early: number;
  late: number;
  bonusRatio: number;
}

/**
 * 반전 베기: recharge초마다 한 번 충전. 충전된 동안 돌진 중(시전 시작 ~ 끝 + late초)에 돌진 반대 방향(± angleDeg) 방향키를 새로 누르면,
 * 돌진 이동이 끝나는 순간(이미 끝났으면 바로) 시간이 멈추고(적 정지, 화면 흑백) 본체 양옆(cloneOffset)에 분신 2개가 summonTime초에 걸쳐 나타난 뒤,
 * 본체와 분신이 함께 returnTime초 만에 대상을 X자로 베고 지나감(분신은 cloneDelay초씩 엇갈림, 분신은 사라짐). 지나간 자리에 베기 궤적이 남아
 * holdTime초 동안 정적이 흐른 뒤, 궤적이 차례로 터지며(cloneDelay초씩) 마지막 궤적이 터질 때 그 시전 1회 피해(돌진 타격 × 타수) × bonusRatio를 한 번에(피해 숫자 하나),
 * 궤적은 fadeTime초에 걸쳐 사라지고 freezeAfter초 뒤 시간이 다시 흐름. 그동안 다른 스킬·이동은 못 함.
 * 일찍 눌러도 실패하지 않음 (예약), 아무것도 누르지 않으면 그대로 (스킬 키는 누르고 있어도 됨). 충전을 늦게 쓰면 그만큼 손해
 */
export interface SkillReversalMechanic {
  type: 'reversal';
  recharge: number;
  angleDeg: number;
  late: number;
  returnTime: number;
  summonTime: number;
  holdTime: number;
  fadeTime: number;
  freezeAfter: number;
  cloneOffset: number;
  cloneDelay: number;
  bonusRatio: number;
}

/**
 * 연계: 다른 스킬(excludes 제외, 예: 평타)을 한 번 쓰면 이 스킬의 다음 stacks번 시전이 피해 × (1 + bonus) (다시 쓰면 stacks로 채움).
 * 섞는 스킬은 시전 잠금이 cancelTime초로 짧아짐 (그 스킬 타격은 그대로 나가고, 바로 이 스킬로 돌아올 수 있게)
 */
export interface SkillWeaveMechanic {
  type: 'weave';
  stacks: number;
  bonus: number;
  cancelTime: number;
  excludes: string[];
}

/**
 * 공전 (2026-12-13, 부유검): 대상(사거리 안 가장 가까운 적) 둘레를 도는 방향(대상을 잇는 선에 수직)으로 minSpeed(px/초) 넘게 움직이고 있으면
 * 집중이 rampTime초에 걸쳐 차오르고, 멈추거나 다가가기·물러나기만 하면 decayTime초에 걸쳐 빠짐. 시전할 때 피해 배율 = 1 + maxBonus × 집중
 */
export interface SkillRevolveMechanic {
  type: 'revolve';
  minSpeed: number;
  rampTime: number;
  decayTime: number;
  maxBonus: number;
}

export type SkillMechanicDef = SkillChargeMechanic | SkillDistanceMechanic | SkillTipMechanic | SkillFinisherMechanic | SkillReversalMechanic | SkillWeaveMechanic | SkillRevolveMechanic;

/** 태그 표시 이름 */
export interface TagDef {
  id: string;
  name: string;
}

export interface ClassDef {
  id: string;
  name: string;
  level: number;
  baseStats: Record<CharacterStatId, number>;
  /** 로테이션에 쓰는 스킬 (기본 공격 포함) */
  skills: string[];
}

export interface ScenarioDef {
  id: string;
  name: string;
  targets: number;
}

export interface ScenariosFile {
  /** 전투력으로 표시할 상황 */
  combatPowerScenario: string;
  scenarios: ScenarioDef[];
}

/**
 * 궁극기의 공통 동작 (기본 궁극기와 a/b 궁극기). R 키. 강화하는 장비는 없음.
 * 피해는 지금 전투력(로테이션 DPS) × burstSeconds를 순간적으로 대상 하나당 넣음 (단일/다수는 대상 수만 다름).
 */
export interface UltimateCore {
  id: string;
  name: string;
  /** 시전할 때 캐릭터 동작의 기준 스킬 (a/b 궁극기는 그 무기의 스킬) */
  skillId: string;
  /** single: 대상 하나, multi: 사거리 안 최대 multiTargets마리 (a 방향 = single, b 방향 = multi) */
  type: 'single' | 'multi';
  /** 동작 유형 (없으면 burst: 서서 duration 동안 hits번 나누어 타격). 패턴마다 독립 컴포넌트 (src/game/sim/ultimate.ts) */
  pattern?: UltimatePattern;
  /** burst 전용: 타격 횟수 (피해를 나누어 넣음) */
  hits?: number;
  /** burst 전용: 타격이 이어지는 시간(초) */
  duration?: number;
  /** 타격마다 대상 위에 그릴 이펙트 키 (data/visuals.json의 fx) */
  fx: string;
  /** 마지막 타격 뒤 크게 그릴 이펙트 키 */
  finishFx: string;
  description: string;
}

/**
 * 버프: windup 뒤 duration초 동안 궁극기 스킬(skillId)을 쓸 때마다 추가 타격(followUpDelay초 뒤),
 * 끝날 때 마무리 타격. 대상 하나당 총 피해는 burst와 같고, 추가 타격 = 피해 × (1 - finishShare) ÷ 예상 시전 수
 * (duration ÷ 그 스킬 최종 시전 시간, 넘는 시전에는 추가 타격 없음), 마무리 = 피해 × finishShare × 쌓은 비율.
 * 덜 때리면 덜 들어감. auraScale·auraAlpha: 버프 동안 캐릭터 둘레 표시 (차징 기둥 크기·투명도 배율)
 */
export interface UltimateBuffPattern {
  type: 'buff';
  duration: number;
  finishShare: number;
  followUpDelay: number;
  auraScale: number;
  auraAlpha: number;
}

/**
 * 질주: 기본 돌진(그 스킬 기본 속도)의 배수로 실제로 이동하며 벰. 벨 때마다 빨라짐:
 * 속도 배수는 speedScaleStart → speedScale, 구간 간격은 intervalStart → intervalEnd (구간마다 같은 비율로 변함).
 * single: 대상을 passes번 관통 왕복(대상 너머 overshoot px까지, 왕복마다 turnDeg씩 각도를 돌림) → finishDelay 뒤 마무리.
 * multi: 대상들 사이를 passes바퀴 돌며 관통 → 원래 자리로 돌아와 finishDelay 뒤 모두 마무리.
 * 대상 하나당 관통 피해 합 = 피해 × (1 - finishShare), 마무리 = 피해 × finishShare. 질주 동안 이동 입력 무시
 */
export interface UltimateRushPattern {
  type: 'rush';
  passes: number;
  speedScaleStart: number;
  speedScale: number;
  intervalStart: number;
  intervalEnd: number;
  overshoot: number;
  turnDeg: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 시간 정지: 적이 멈추고(화면 흑백) 피해는 시간이 다시 흐르는 순간 들어감.
 * single(cycles 1): 멈춘 동안 기를 모았다가 대상을 꿰뚫고 지나가며 허공에 베기 선을 남김 → 풀리는 순간 피해 전부.
 * multi: windup 뒤 cycleInterval초마다 cycles번, 그 순간 사거리 × reachScale 안 적들을 freeze초 멈추고 베기 선을 남긴 뒤 풀리며 피해(대상 하나당 피해 ÷ cycles).
 * multi는 그동안 캐릭터가 자유롭고, 사거리 밖이면 덜 들어감
 */
export interface UltimateTimeStopPattern {
  type: 'timestop';
  freeze: number;
  cycles: number;
  cycleInterval: number;
  reachScale: number;
}

/**
 * 변신 (다수): windup 뒤 duration초 동안 캐릭터가 회오리가 되어 자유롭게 이동(다른 스킬은 못 씀). tickInterval초마다 그 스킬 사거리 안
 * 최대 multiTargets마리를 베며 pullSpeed로 끌어당김. 끝나면 마무리(pushDistance만큼 밀어냄).
 * 틱 피해 = 피해 × (1 - finishShare) ÷ 틱 수, 마무리는 맞힌 틱 비율만큼 (덜 맞히면 덜 들어감)
 */
export interface UltimateTransformPattern {
  type: 'transform';
  duration: number;
  tickInterval: number;
  pullSpeed: number;
  pushDistance: number;
  finishShare: number;
}

/**
 * 윤무 (단일): 캐릭터가 대상 둘레를 실제로 돌며(반지름 radiusStart → radiusEnd로 좁혀 들어감, revolutions바퀴) duration 동안 hits번 벰.
 * 끝에 중심에서 회오리 올려베기(finishShare). 그동안 이동 입력 무시
 */
export interface UltimateDancePattern {
  type: 'dance';
  duration: number;
  revolutions: number;
  radiusStart: number;
  radiusEnd: number;
  hits: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 연사: 제자리에서 검기 shots발을 대상에게 쏨. 발사 간격 intervalStart → intervalEnd (점점 빨라짐), 검기 속도 speed.
 * 마지막에 bigScale배 크기의 거대 검기 한 발(마무리, finishShare)
 */
export interface UltimateVolleyPattern {
  type: 'volley';
  shots: number;
  intervalStart: number;
  intervalEnd: number;
  speed: number;
  bigScale: number;
  finishShare: number;
}

/**
 * 연쇄 분열 (지속): windup 뒤 interval초마다 duration 동안, 캐릭터에게서 거대 검기 한 발 → 터지며 사거리 × reachScale 안 적마다 갈라짐 →
 * 그 검기가 맞은 자리에서 다시 모든 적에게 갈라짐. 한 번(주기)의 피해 = 대상 하나당 피해 ÷ 주기 수를 shares [터질 때, 1세대, 2세대] 비율로 나눔.
 * 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimateCascadePattern {
  type: 'cascade';
  duration: number;
  interval: number;
  shares: number[];
  speed: number;
  bigScale: number;
  reachScale: number;
}

/** 가속 연타: 제자리에서 hits번 베며 간격이 intervalStart → intervalEnd로 빨라짐 → finishDelay 뒤 대상 안에서 내폭 (finishShare) */
export interface UltimateCrescendoPattern {
  type: 'crescendo';
  hits: number;
  intervalStart: number;
  intervalEnd: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 낙하 (지속): windup 뒤 interval초마다 duration 동안, 사거리 × reachScale 안 최대 multiTargets마리 위로 찌르기가 떨어짐(fallTime초 낙하).
 * 끝나면 finishDelay 뒤 일제히 꽂힘 (finishShare, 맞힌 비율만큼). 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimateRainPattern {
  type: 'rain';
  duration: number;
  interval: number;
  fallTime: number;
  reachScale: number;
  finishShare: number;
  finishDelay: number;
}

/**
 * 소환 (다수, 지속): windup 뒤 duration초 동안 캐릭터 위 비검이 growEvery초마다 한 자루씩 늘어(blades → 최대 maxBlades)
 * interval초마다 그 스킬 사거리 × reachScale 안 최대 multiTargets마리에게 사출 (비검이 많을수록 큰 피해). 끝나면 모든 비검이 꽂힘 (finishShare).
 * 그동안 캐릭터는 자유롭게 다른 스킬을 쓰고, 사거리 밖 사출 시각만큼 덜 들어감
 */
export interface UltimateSummonPattern {
  type: 'summon';
  duration: number;
  interval: number;
  blades: number;
  maxBlades: number;
  growEvery: number;
  reachScale: number;
  finishShare: number;
}

/**
 * 검진 (단일): 대상 둘레 ringRadius에 비검 고리가 waves[k]자루씩 차례로(waveInterval초 간격) 나타나 gatherTime초 동안 소용돌이치며 조여 들어가 동시에 꽂힘
 * (고리마다 비검 수에 비례한 피해). 마지막 고리 뒤 giantDelay초에 하늘에서 giantScale배 크기의 거대 검이 fallTime초 동안 떨어져 꿰뚫음 (finishShare)
 */
export interface UltimateFormationPattern {
  type: 'formation';
  waves: number[];
  waveInterval: number;
  gatherTime: number;
  ringRadius: number;
  giantDelay: number;
  giantScale: number;
  fallTime: number;
  finishShare: number;
}

/**
 * 분신 질주 (다수, 지속): windup 뒤 interval초마다 duration 동안, 사거리 × reachScale 안 적마다 분신이 하나씩 나타나 dashTime초 동안 그 적을 꿰뚫고 지나감
 * (대상 너머 overshoot px, 한 번에 적어도 minTravel px를 달림(짧게 끊겨 굼떠 보이지 않게), 방향은 주기마다 돌아감). 끝나면 모두 한꺼번에 터짐 (finishShare, 맞힌 비율만큼). 그동안 캐릭터는 자유, 사거리 밖이면 덜 들어감
 */
export interface UltimatePhantomPattern {
  type: 'phantom';
  duration: number;
  interval: number;
  dashTime: number;
  overshoot: number;
  minTravel: number;
  reachScale: number;
  finishShare: number;
}

export type UltimatePattern =
  | UltimateBuffPattern
  | UltimateRushPattern
  | UltimateTimeStopPattern
  | UltimateTransformPattern
  | UltimateVolleyPattern
  | UltimateCascadePattern
  | UltimateCrescendoPattern
  | UltimateRainPattern
  | UltimateSummonPattern
  | UltimateDancePattern
  | UltimateFormationPattern
  | UltimatePhantomPattern;

/** a/b 궁극기: 같은 스킬·방향의 무기와 보조무기를 함께 꼈을 때만 씀 */
export interface UltimateDef extends UltimateCore {
  dir: 'a' | 'b';
}

/** 기본 궁극기: a/b 궁극기를 쓸 수 없는 나머지 모든 상황 */
export interface BaseUltimateDef extends UltimateCore {
  /** 대상 하나당 피해 = 전투력 × burstSeconds (a/b 궁극기보다 작음, UltimatesFile.minAdvantage 참고) */
  burstSeconds: number;
}

export interface UltimatesFile {
  cooldown: number;
  /** burst 궁극기의 시전 시간(초, 다른 스킬을 쓸 수 없음). 버프는 windup만, 질주는 질주가 끝날 때까지 */
  castTime: number;
  /** 궁극기 무적: 시전 중(lock과 화면 어둡게 중 긴 쪽) + 그 뒤 이 초 동안 (2026-12-08) */
  invulnAfter: number;
  /** a/b 궁극기의 대상 하나당 피해 = 전투력 × burstSeconds */
  burstSeconds: number;
  /** a/b 궁극기가 기본 궁극기보다 최소 몇 배 강해야 하는지 (데이터 검증) */
  minAdvantage: number;
  /** 사거리 (px, 캐릭터 기준) */
  range: number;
  /** 다수 궁극기가 맞히는 최대 적 수 */
  multiTargets: number;
  /**
   * 연출 (그리기와 타이밍, 피해량과 무관): windup초 동안 캐릭터 주위에 차징 기둥(auraRadius) → duration 동안 hits번 타격
   * (타격 표시 반지름 hitRadius 이상, 대상 반지름 × hitJitter 안에서 흩어짐) → 마무리에 빛기둥·전용 이펙트(finishRadius)와 충격파(shockRadius)
   */
  windup: number;
  auraRadius: number;
  hitRadius: number;
  hitJitter: number;
  finishRadius: number;
  shockRadius: number;
  /**
   * 패턴 궁극기(버프·질주)의 타격감: 추가 타격·마무리 피해 숫자 크기 배율(hitEmphasis, finishEmphasis),
   * 추가 타격마다 작은 충격파 반지름(hitRingRadius), 마무리 때 finishRingDelay초 간격으로 겹쳐 퍼지는 충격파(shockRadius 배율 목록)
   */
  patternFeel: { hitEmphasis: number; finishEmphasis: number; hitRingRadius: number; finishRingDelay: number; finishRings: number[]; /** 대상이 여럿인 마무리: 주 대상만 큰 연출, 나머지는 마무리 그림만 이 배율로 (겹쳐 화면이 하얗게 덮이지 않게) */ finishOthersScale: number };
  base: BaseUltimateDef;
  ultimates: UltimateDef[];
}

export interface RawGameData {
  tags: TagDef[];
  skills: SkillDef[];
  classDef: ClassDef;
  scenarios: ScenariosFile;
  ultimates: UltimatesFile;
}
