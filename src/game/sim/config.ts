import raw from '../../../data/sandbox.json';
import enemiesRaw from '../../../data/enemies.json';

/**
 * 전투 샌드박스 설정 (data/sandbox.json).
 * sim 폴더는 Phaser를 import하지 않습니다. 화면 그리기는 scenes에서만 합니다.
 */

/** 예상 던전 배치를 흉내 내는 적 무리 */
export interface EnemyGroup {
  name: string;
  count: number;
  hp: number;
  radius: number;
  /** 플레이어와 이 거리까지 다가와 멈춤 (근접은 가깝게, 원거리는 멀리) */
  stopDistance: number;
  /** 화면에서 쓸 적 종류 (data/visuals.json의 enemies.sprites 키) */
  sprite: string;
  /** 움직임 패턴 (없으면 다가와 멈춤). 실전 보스처럼 가만히 있지 않게 함 */
  movement?: EnemyMovementDef;
}

/**
 * 적 움직임 패턴: 플레이어 둘레를 돌며 거리를 바꿈.
 * distances는 모두 스킬 사거리 안이어야 함 (서 있는 플레이어도 계속 때릴 수 있게)
 */
export interface EnemyMovementDef {
  /** 플레이어 둘레를 도는 속도 (px/초) */
  orbitSpeed: number;
  /** 도는 방향을 바꾸는 간격 (초) */
  reverseEvery: number;
  /** 플레이어와 두려는 거리를 distanceEvery초마다 차례로 바꿈 (px) */
  distances: number[];
  distanceEvery: number;
}

/**
 * 측정용 플레이어 이동 (실전처럼 이동하며 때리기). 보정 측정, 이동/정지 DPS 비교, 화면의 자동 이동 키가 씀.
 * moveTime초 동안 가장 가까운 적의 옆으로(돌 때마다 방향 반대) 움직이고 pauseTime초 멈춤을 반복.
 * 적과의 거리가 keepDistance 범위를 벗어나면 옆걸음에 다가가기/물러나기를 섞음
 */
export interface CombatMovementDef {
  moveTime: number;
  pauseTime: number;
  keepDistance: number[];
  /** 다가가기/물러나기를 섞을 때 옆걸음에서 꺾는 각도 (도) */
  turnDeg: number;
}

export interface SandboxMode {
  id: string;
  name: string;
  /** core 전투력 계산의 상황 ID (이론 DPS 비교, 자동 로테이션 우선순위) */
  scenario: string;
  /** false면 이론 DPS와 비교하지 않고 보스/잡몹 피해를 따로 표시 (보스와 군집을 함께 두는 배치) */
  theory?: boolean;
  groups: EnemyGroup[];
}

/** 자동 조준 방식 (controls.aimAssist) */
export type AimAssistDef = { type: 'strongest' } | { type: 'cluster'; radius: number };

/** 적 공격 판정 모양: circle(지점 원), cone(적 앞 부채꼴), line(적에서 플레이어 쪽 직선), ring(적 둘레 고리), safe(경기장 전체, 빈 원만 안전) */
export type AttackShape = 'circle' | 'cone' | 'line' | 'ring' | 'safe';

/** 적 공격 하나 (예고 → 판정). 수치 설명은 data/sandbox.json threat._comment */
export interface EnemyAttackDef {
  id: string;
  name: string;
  shape: AttackShape;
  /** 예고 위치: player = 예고 시작 때 플레이어 자리, self = 적 자리 */
  anchor: 'player' | 'self';
  trigger: number;
  windup: number;
  damage: number;
  cooldown: number;
  radius?: number;
  inner?: number;
  angleDeg?: number;
  length?: number;
  width?: number;
  minPhase?: number;
  /** 이 보스 단계(0 = 처음, 1 = 2단계, 2 = 3단계)에서만 순번에 들어옴 (있으면 minPhase 대신, 2026-12-08 단계마다 다른 패턴) */
  phases?: number[];
  /** 이 단계의 대표기: 순번에 넣지 않고 그 단계가 시작될 때 한 번 (0 = 방화벽 시작, 1·2 = 단계 잠금 재구성) */
  opener?: number;
  repeat?: number;
  lunge?: boolean;
  /** 판정 전 이만큼(초) 뛰어올라, 판정 순간에 몸으로 예고 자리에 내려앉음 (anchor player의 한 자리 공격) */
  jump?: number;
  /** 아래는 공격 부품 (data/enemies.json _comment) */
  volley?: { count: number; pattern: 'random' | 'line' | 'checker' | 'ring' | 'wall'; spread?: number; spacing?: number; size?: number; /** wall: 가운데 근처에 이만큼 이어서 비워 둔 틈 */ hole?: number; interval: number };
  spokes?: number;
  spokeOffsetDeg?: number;
  /** 여러 방향(spokes)이 이 간격(초)으로 차례로 터짐 (없으면 동시에) */
  spokeDelay?: number;
  centered?: boolean;
  fixedAngleDeg?: number;
  track?: number;
  persist?: number;
  hazardDamage?: number;
  hazardInterval?: number;
  /** 위험 지대가 한 번 맞히면 사라짐 (지뢰) */
  hazardOnce?: boolean;
  /** 예고 자리가 공격한 적에게서 이 거리(px)보다 가까우면 그 거리까지 밀어냄 (보스가 제 발밑에 지뢰를 깔지 않게) */
  minFromSelf?: number;
  rotateDeg?: number;
  /** 도는 방향을 쓸 때마다 무작위로 (예고 화살표가 알려 줌) */
  eitherWay?: boolean;
  /** 위험 지대가 초당 이만큼(px) 흘러감: 공격 방향으로, ring 배치는 중심에서 바깥으로 (음수면 안으로) */
  drift?: number;
  expand?: number;
  holes?: number;
  holeRadius?: number;
  blink?: 'behind' | 'far' | 'near';
  blinkDistance?: number;
  summon?: { type: string; count: number; hpRatio: number; max: number };
  pull?: number;
  selfDestruct?: boolean;
  /** 맞으면 이 시간(초) 동안 쓰러짐 (피격이상, 기상기로 일어남). 보스의 큰 공격에만 */
  knockdown?: number;
  selfStun?: number;
  followUp?: string;
  /** 이어지는 공격을 이 가운데 하나로 (매번 무작위, followUp 대신) */
  followAny?: string[];
  /** 이 공격을 예고하는 순간 함께 예고되는 같은 적의 공격 ID들 (겹치는 패턴, 최종 보스 전용). 곁들이는 공격은 반복·돌진·소환·이어지는 공격·순간이동 없이 판정(과 남는 위험 지대)만 */
  also?: string[];
  /** 곁들이는 공격을 from에서 count개 무작위로 (also에 더해) */
  alsoAny?: { count: number; from: string[] };
  /** 평소 공격 순번에 넣지 않음 (다른 공격의 followUp으로만) */
  followOnly?: boolean;
}

/** 적 특성 (data/enemies.json traits) */
export interface EnemyTraits {
  /** interval초마다 radius 안 아군(자신 제외): 최대 체력 × heal 회복, buffTime초 동안 이동·공격 빈도 배율. fx: 화면 이펙트 키 */
  aura?: { interval: number; radius: number; heal?: number; buffTime?: number; speed?: number; attackRate?: number; fx?: string };
  /** 체력 비율이 below 아래면 이동·공격 빈도 배율 */
  enrage?: { below: number; speed: number; attackRate: number };
  /** 플레이어와 distance보다 멀면 반투명 (화면만) */
  cloak?: { distance: number };
}

/** 적 종류 (data/enemies.json). 키 = 던전·샌드박스 적 그룹의 sprite */
export interface EnemyTypeDef {
  name: string;
  sprite: string;
  attackSheet: string;
  boss?: boolean;
  speed?: number;
  size?: number;
  /** 그림에 곱하는 색 (다시 만나는 보스가 한눈에 다르게) */
  tint?: string;
  traits?: EnemyTraits;
  /**
   * 단계 untilPhase 전까지 다른 적(as)의 모습과 이름(title)으로 나옴 (그림·글자만, tint = 곱하는 색).
   * reveal = 본모습을 드러내는 연출(초): 그 단계의 첫 공격을 seconds만큼 미루고(무적, 제한 시간 멈춤), breakAt에 껍데기가 깨짐
   */
  disguise?: { as: string; untilPhase: number; tint: string; title: string; reveal: { seconds: number; breakAt: number } };
  /** 단계 전환: 새로 들어가는 단계(1부터)마다 차례로 이어지는 공격들 (data/enemies.json _transitionsComment) */
  transitions?: Record<string, TransitionStep[]>;
  attacks: EnemyAttackDef[];
}

/** 단계 전환의 한 걸음: 공격 ID, 또는 그 공격에서 몇 가지를 바꾼 것 */
export type TransitionStep = string | ({ attack: string } & Partial<Omit<EnemyAttackDef, 'id' | 'name' | 'shape'>>);

/** 그 적이 단계 phase로 넘어갈 때 차례로 쓸 공격들 (원래의 반복·이어지는 공격은 빼고 한 번씩, 정해 두지 않았으면 빈 목록) */
export function transitionAttacks(type: string, phase: number): EnemyAttackDef[] {
  const def = enemyTypes[type];
  return (def?.transitions?.[phase] ?? []).map((step) => {
    const { attack, ...over } = typeof step === 'string' ? { attack: step } : step;
    const { repeat: _r, followUp: _f, followAny: _a, ...base } = def!.attacks.find((a) => a.id === attack)!;
    return { ...base, ...over };
  });
}

/** 피하고 끝이 아니라 판정 뒤에도 그 자리에서 이어지는 공격(도는 것·남는 것·퍼지는 것·흘러가는 것)인지: 예고부터 다른 색으로 보임 */
export const lingers = (a: Pick<EnemyAttackDef, 'persist'>): boolean => (a.persist ?? 0) > 0;

/** 도약(jump)의 높이: 가장 높은 곳 = base + 거리 × perDistance (그림만) */
const JUMP = { base: 46, perDistance: 0.16 };
/** 지금 떠 있는 높이 (땅에 있으면 0, 그림만) */
export function jumpHeight(e: { travel?: { fromX: number; fromY: number; toX: number; toY: number; start: number; until: number; jump?: boolean } }, time: number): number {
  const L = e.travel;
  if (!L?.jump || time <= L.start || time >= L.until) return 0;
  const q = (time - L.start) / (L.until - L.start);
  return (JUMP.base + Math.hypot(L.toX - L.fromX, L.toY - L.fromY) * JUMP.perDistance) * 4 * q * (1 - q);
}

export const enemyTypes = (enemiesRaw as unknown as { enemies: Record<string, EnemyTypeDef> }).enemies;
/** 지금 그릴 모습: 위장 중이면(disguise) 그 적의 종류와 색, 아니면 자기 것 */
export function appearanceOf(e: { type: string; phase?: number; reveal?: { masked: boolean } }): { type: string; tint: string | null; title?: string } {
  const def = enemyTypes[e.type];
  const d = def?.disguise;
  return d && ((e.phase ?? 0) < d.untilPhase || e.reveal?.masked) ? { type: d.as, tint: d.tint, title: d.title } : { type: e.type, tint: def?.tint ?? null };
}
/** 보스 단계 phase에서 순번에 들어오는 공격인지 (phases가 있으면 그 단계만, 없으면 minPhase 이상) */
export function attackInPhase(a: EnemyAttackDef, phase: number): boolean {
  return a.phases ? a.phases.includes(phase) : (a.minPhase ?? 0) <= phase;
}

/** 보스 적 종류 ID (던전 검증) */
export const bossKinds = Object.keys(enemyTypes).filter((k) => enemyTypes[k]!.boss);

/** 적의 위협: 플레이어 체력·회피, 적 종류별 공격 */
export interface ThreatConfig {
  playerHp: number;
  hitInvuln: number;
  /** 급습 이동(blink)으로 옮겨 가는 시간(초, 그만큼 예고가 길어짐)과 돌진(lunge)이 직선 끝까지 가는 시간(초) */
  blinkSeconds: number;
  lungeSeconds: number;
  /** 생존 모듈로 받는 피해를 줄여도 이 배율 아래로는 안 줄어듦 (0~1) */
  minDamageTaken: number;
  /** 흡혈(생존 모듈) 초당 상한: 기준(전투력으로 때릴 때의 초당 회복)의 이 배수까지 (여러 마리를 동시에 벨 때 회복이 폭증하지 않게) */
  lifestealCap: number;
  /** 흡혈 상한 몫을 이 시간(초)만큼 모아 둠 (한 방형이 큰 한 방으로 한꺼번에 회복) */
  lifestealBank: number;
  maxMobAttackers: number;
  minWindup: number;
  dodge: { distance: number; duration: number; invuln: number; cooldown: number };
  /** 기상기: 쓰러진 동안 구르기 키로 바로 일어나 distance만큼 duration초에 굴러 빠져나가고 invuln초 무적. 쿨타임 = 구르기 쿨타임 × cooldownScale */
  wakeUp: { cooldownScale: number; invuln: number; distance: number; duration: number };
  attacks: Record<string, EnemyAttackDef[]>;
  /** 던전 기믹이 부르는 공격 (평소 순번에 없음, 키 = 공격 ID) */
  specialAttacks: Record<string, EnemyAttackDef>;
}

export interface SandboxConfig {
  arena: { width: number; height: number };
  player: { radius: number; speed: number };
  threat: ThreatConfig;
  enemy: {
    /** 플레이어가 멈춰 있을 때 다가오는 속도 */
    baseSpeed: number;
    /** 플레이어가 이동 중이면 이 배율만큼 빨라져서 따라붙음 */
    catchUpMultiplier: number;
    /** 적끼리 겹치지 않게 유지하는 거리 */
    separation: number;
    /** 원하는 거리 × 이 비율보다 가까우면 물러남 (0~1) */
    keepDistanceBand: number;
    /** 원하는 거리보다 이만큼(px) 넘게 멀면 플레이어가 멈춰 있어도 빨리 따라붙음 */
    catchUpGap: number;
  };
  combatMovement: CombatMovementDef;
  /** 키 이름은 Phaser 키 코드 이름 (UP, Q, ONE 등) */
  controls: {
    move: { up: string; down: string; left: string; right: string };
    /** facing: 캐릭터가 바라보는 방향(마지막 이동 방향)으로 조준, pointer: 마우스 위치로 조준 */
    aimMode: 'facing' | 'pointer';
    /**
     * 장착 무기 방향별 자동 조준 (aimMode보다 우선, 화면 안의 적만, 무기가 없으면 꺼짐).
     * strongest: 가장 강한 적 (보스 세팅), cluster: radius 안에 적이 가장 많이 모인 무리의 중심 (파밍 세팅)
     */
    aimAssist: Record<'a' | 'b', AimAssistDef>;
    /** 스킬 슬롯 키 (HUD에 빈 슬롯도 표시) */
    slotKeys: string[];
    /** 스킬 ID → 슬롯 키 */
    skillKeys: Record<string, string>;
    /** 자동 이동 켜기/끄기 (combatMovement, 이동하며 싸우는 플레이를 흉내) */
    autoMove: string;
    /** 궁극기 키 (slotKeys에 포함, skillKeys에는 쓰지 않음) */
    ultimateKey: string;
    /** 시전 중에 새로 누른 스킬 키는 시전이 끝날 때까지 기억했다가 바로 이어서 씀. 시전이 끝난 뒤에도 못 쓰면(쿨타임) 이 시간(초) 뒤에 버림 (한 키를 누르고 있어도 다른 키 입력이 묻히지 않게) */
    inputBuffer: number;
    /** 다이브의 Esc 메뉴에서 옵션 창 열기 (잡다한 토글 단축키는 2026-12-16에 옵션 창으로 옮김) */
    options: string;
    /** 출정: 귀환 확인 창 열기·닫기, 훈련장: 귀환 화면으로 */
    exitToHub: string;
    /** 출정: 귀환 확인, 관문 다시 도전 */
    retryRun: string;
    /** 출정: 구매 라인 키 (라인 순서대로, 앞의 두 키는 방향 a/b 고르기). 훈련장의 배치 키와 같아도 됨 (출정에서만 씀) */
    buyKeys: string[];
    /** 출정: 이 키를 누른 채 구매 키를 누르면 살 수 있는 만큼 */
    buyMaxModifier: string;
    /** 출정: 자동 구매 켜기/끄기 (자동화가 해금된 뒤) */
    toggleAutoBuy: string;
    /** 출정: 저장 시간 배속 켜기/끄기, 배속 단계 바꾸기 (기록 구간에서만) */
    fluxToggle: string;
    fluxSpeed: string;
    /** 출정: 장착한 커널 프로그램 쓰기 */
    program: string;
    /** 융합 체험 훈련장: 융합 상대 바꾸기, 펌웨어 버전 바꾸기 */
    fusionNext: string;
    fusionVersion: string;
    /** 융합 체험 훈련장: 융합 켜기/끄기 (같은 배치에서 비교) */
    fusionToggle: string;
    /** 구르기 (적의 위협) */
    dodge: string;
    /** 훈련장: 적 공격 켜기/끄기 */
    toggleThreat: string;
    /** modes 순서대로 대응 */
    modeKeys: string[];
  };
  modes: SandboxMode[];
  spawnDistance: number;
  crowdSpread: number;
  respawnDelay: number;
  dpsWindow: number;
  /** 실시간 DPS 구간(초). HUD가 dpsWindow 평균과 따로 표시 */
  dpsRealtimeWindow: number;
  effects: {
    novaRadius: number;
    /** 잔상 분신: 본체 타격 뒤 분신이 같은 타격을 반복하는 간격(초). 회전 수 × 이 값이 본체 타격 간격보다 짧아야 리듬이 섞이지 않음 */
    cloneLag: number;
    echoDelay: number;
    markDelay: number;
    /** 소탕 몰이 연출은 이 거리(px)보다 멀리서 끌려오는 적이 있을 때만 (이미 곁에 있는 적까지 매 시전 그리면 번쩍임이 심함) */
    gatherFxMinDistance: number;
    /** 집속: 추가 적중 사이 간격(초) */
    focusHitInterval: number;
    /** 연발 검기(예전 회귀 잔상): 갈래가 끝난 뒤 추가 검기를 쏘는 시간(초). 집속 추가 적중이 끝난 뒤여야 함 */
    returnDelay: number;
    /** 연발 검기: 추가 검기끼리 출발 각도 간격(라디안, 부채꼴로 벌어졌다 대상으로 휘어 듦) */
    volleySpread: number;
    /** 이중 일섬, 집중 천공: 마지막 타격 뒤 추가 일격까지(초) */
    followUpDelay: number;
    /** 정지 난무, 피니시 폭쇄: 마지막 타격 뒤 반복 시작까지(초). followUpDelay보다 길어야 추가 일격까지 반복함 */
    repeatDelay: number;
    /** 검우 낙하: 부유검이 끝난 뒤 비검이 떨어져 폭발하기까지(초) */
    rainDelay: number;
    /** 정지 난무: 잔상 베기 사이 간격(초) */
    flurryInterval: number;
    /** 관통 난무: 대상을 지나며 베는 간격(초) */
    rushInterval: number;
    /** 관통 난무: 베기 하나가 번쩍이는 시간(초, 그리기용) */
    rushSlashTime: number;
    /** 연쇄 분신(점멸 연참): 대상을 하나씩 점멸해 베는 간격(초) */
    chainInterval: number;
    /** 점멸 연참: 대상 몸 바깥에서 나타나는 거리(px, 그리기용) */
    blinkOffset: number;
    /** 점멸 연참: 베기 한 번이 보이는 시간(초, 그리기용) */
    blinkTime: number;
    /** 점멸 연참 중 캐릭터 투명도 (그리기용) */
    blinkPlayerAlpha: number;
    /** 협공 분신의 치명 일격(한 대상에 고정된 돌진일 때)이 보이는 시간(초, 그리기용) */
    lethalTime: number;
    /** 협공 분신: 본체 직접 타격(관통 난무, 점멸 연참)이 모두 끝난 뒤 분신이 베기까지(초) */
    parallelDelay: number;
    /** 협공 분신: 본체 경로에서 옆으로 떨어진 거리(px) */
    parallelOffset: number;
    /** 부유검: 비검이 도는 속도(라디안/초, 그리기용) */
    orbitSpin: number;
    /** 타격 연출 기본 표시 시간(초, 그리기용) */
    flashTime: number;
    /** 검진 포위: 비검이 도는 고리와 대상 몸 사이 간격 (px) */
    encircleGap: number;
    /** 검진 포위: 타격 간격 중 비검이 찔러 들어가고(끝부분) 빠지는(앞부분) 비율 */
    encircleDart: number;
    /** 검진 포위: 비검이 플레이어에게서 사출되어 대상 둘레에 자리 잡기까지(초). 첫 타격 간격보다 짧아야 함 */
    encircleLaunch: number;
    /** 검진 포위: 비검 수가 바뀔 때 새 n등분 자리로 옮겨 가는 빠르기 (초당 비율) */
    encircleReflow: number;
    /** 부유검: 비검이 대상에게 날아가 꽂혔다 궤도로 돌아오기까지(초, 그리기용) */
    orbitDart: number;
    /** 연격: 기본 베기 뒤 추가 베기 사이 간격(초) */
    comboInterval: number;
  };
  colors: Record<string, string>;
}

export function validateSandboxConfig(c: SandboxConfig): string[] {
  const errors: string[] = [];
  const positive = (path: string, v: unknown) => {
    if (!(typeof v === 'number' && v > 0)) errors.push(`sandbox.${path}는 0보다 큰 숫자여야 함`);
  };
  positive('arena.width', c.arena?.width);
  positive('arena.height', c.arena?.height);
  positive('player.radius', c.player?.radius);
  positive('player.speed', c.player?.speed);
  for (const k of ['baseSpeed', 'catchUpMultiplier', 'separation', 'keepDistanceBand', 'catchUpGap'] as const) positive(`enemy.${k}`, c.enemy?.[k]);
  const cm = c.combatMovement;
  positive('combatMovement.moveTime', cm?.moveTime);
  positive('combatMovement.pauseTime', cm?.pauseTime);
  positive('combatMovement.turnDeg', cm?.turnDeg);
  if (!(cm?.keepDistance?.length === 2 && cm.keepDistance[0]! > 0 && cm.keepDistance[0]! < cm.keepDistance[1]!)) errors.push('sandbox.combatMovement.keepDistance는 [가까운 거리, 먼 거리]');
  for (const k of Object.keys(c.effects ?? {}) as (keyof SandboxConfig['effects'])[]) positive(`effects.${k}`, c.effects[k]);
  positive('spawnDistance', c.spawnDistance);
  positive('respawnDelay', c.respawnDelay);
  positive('dpsWindow', c.dpsWindow);
  positive('controls.inputBuffer', c.controls?.inputBuffer);
  positive('dpsRealtimeWindow', c.dpsRealtimeWindow);
  if (c.dpsRealtimeWindow > c.dpsWindow) errors.push('sandbox.dpsRealtimeWindow는 dpsWindow 이하');
  const ctl = c.controls;
  if (ctl.aimMode !== 'facing' && ctl.aimMode !== 'pointer') errors.push('sandbox.controls.aimMode는 facing 또는 pointer');
  for (const dir of ['a', 'b'] as const) {
    const a = ctl.aimAssist?.[dir];
    if (!a) errors.push(`sandbox.controls.aimAssist.${dir} 없음`);
    else if (a.type === 'cluster') {
      if (!(a.radius > 0)) errors.push(`sandbox.controls.aimAssist.${dir}.radius는 0보다 커야 함`);
    } else if (a.type !== 'strongest') errors.push(`sandbox.controls.aimAssist.${dir}.type은 strongest 또는 cluster`);
  }
  if (!ctl.slotKeys.includes(ctl.ultimateKey)) errors.push(`sandbox.controls.ultimateKey(${ctl.ultimateKey})가 slotKeys에 없음`);
  if (Object.values(ctl.skillKeys ?? {}).includes(ctl.ultimateKey)) errors.push('sandbox.controls: 궁극기 키에 스킬이 묶여 있음');
  for (const [skillId, key] of Object.entries(ctl.skillKeys ?? {})) {
    if (!ctl.slotKeys.includes(key)) errors.push(`sandbox.controls.skillKeys.${skillId}: 슬롯 키(${ctl.slotKeys.join(', ')})가 아닌 ${key}`);
  }
  const bound = Object.values(ctl.skillKeys ?? {});
  if (new Set(bound).size !== bound.length) errors.push('sandbox.controls.skillKeys: 같은 키에 스킬이 둘 이상 묶여 있음');
  // 이동, 스킬 슬롯, 기타 키가 서로 겹치지 않아야 함
  const all = [...Object.values(ctl.move ?? {}), ...ctl.slotKeys, ctl.autoMove, ctl.exitToHub, ctl.retryRun, ctl.dodge, ...ctl.modeKeys];
  if (typeof ctl.retryRun !== 'string' || !ctl.retryRun) errors.push('sandbox.controls.retryRun가 없음');
  if (!Array.isArray(ctl.buyKeys) || ctl.buyKeys.length < 2) errors.push('sandbox.controls.buyKeys: 구매 라인 키 (방향 고르기에 앞의 두 키, 2개 이상)');
  else for (const k of ctl.buyKeys) if (all.filter((x) => x === k).length > 0 && !ctl.modeKeys.includes(k)) errors.push(`sandbox.controls.buyKeys: ${k}가 다른 키와 겹침 (훈련장 배치 키만 같아도 됨)`);
  if (typeof ctl.buyMaxModifier !== 'string' || all.includes(ctl.buyMaxModifier)) errors.push('sandbox.controls.buyMaxModifier가 없거나 다른 키와 겹침');
  if (typeof ctl.toggleAutoBuy !== 'string' || !ctl.toggleAutoBuy || all.includes(ctl.toggleAutoBuy) || ctl.buyKeys?.includes(ctl.toggleAutoBuy) || ctl.toggleAutoBuy === ctl.buyMaxModifier)
    errors.push('sandbox.controls.toggleAutoBuy가 없거나 다른 키와 겹침');
  for (const k of ['fusionNext', 'fusionVersion', 'fusionToggle', 'fluxToggle', 'fluxSpeed', 'program'] as const)
    if (typeof ctl[k] !== 'string' || !ctl[k] || all.includes(ctl[k]) || ctl.buyKeys?.includes(ctl[k]) || ctl[k] === ctl.toggleAutoBuy) errors.push(`sandbox.controls.${k}가 없거나 다른 키와 겹침`);
  if (typeof ctl.dodge !== 'string' || !ctl.dodge) errors.push('sandbox.controls.dodge가 없음');
  const t = c.threat;
  positive('threat.playerHp', t?.playerHp);
  positive('threat.hitInvuln', t?.hitInvuln);
  positive('threat.blinkSeconds', t?.blinkSeconds);
  positive('threat.lungeSeconds', t?.lungeSeconds);
  positive('threat.lifestealCap', t?.lifestealCap);
  positive('threat.lifestealBank', t?.lifestealBank);
  positive('effects.gatherFxMinDistance', c.effects?.gatherFxMinDistance);
  if (!(typeof t?.minDamageTaken === 'number' && t.minDamageTaken > 0 && t.minDamageTaken <= 1)) errors.push('threat.minDamageTaken: 0보다 크고 1 이하');
  positive('threat.maxMobAttackers', t?.maxMobAttackers);
  positive('threat.minWindup', t?.minWindup);
  for (const k of ['distance', 'duration', 'invuln', 'cooldown'] as const) positive(`threat.dodge.${k}`, t?.dodge?.[k]);
  for (const k of ['cooldownScale', 'invuln', 'distance', 'duration'] as const) positive(`threat.wakeUp.${k}`, t?.wakeUp?.[k]);
  const special = Object.entries(t?.specialAttacks ?? {});
  for (const [id, a] of special) if (a.id !== id) errors.push(`sandbox.threat.specialAttacks.${id}: id가 키와 같아야 함`);
  for (const [kind, list] of [...Object.entries(t?.attacks ?? {}), ['special', special.map(([, a]) => a)] as [string, EnemyAttackDef[]]]) {
    for (const a of list) {
      const at = `threat.attacks.${kind}.${a.id}`;
      for (const k of ['trigger', 'damage', 'cooldown'] as const) positive(`${at}.${k}`, a[k]);
      if (!(a.windup >= t.minWindup)) errors.push(`sandbox.${at}: 예고(windup)는 ${t.minWindup}초 이상 (예고 없는 피해 금지)`);
      if (a.anchor !== 'player' && a.anchor !== 'self') errors.push(`sandbox.${at}.anchor는 player 또는 self`);
      if (a.shape === 'circle' || a.shape === 'cone') positive(`${at}.radius`, a.radius);
      if (a.shape === 'cone') positive(`${at}.angleDeg`, a.angleDeg);
      if (a.shape === 'line') {
        positive(`${at}.length`, a.length);
        positive(`${at}.width`, a.width);
      }
      if (a.shape === 'ring' && !((a.radius ?? 0) > (a.inner ?? -1) && (a.inner ?? -1) >= 0)) errors.push(`sandbox.${at}: ring은 radius > inner >= 0`);
      if (!['circle', 'cone', 'line', 'ring', 'safe'].includes(a.shape)) errors.push(`sandbox.${at}.shape는 circle·cone·line·ring·safe`);
      if (a.shape === 'safe' && !((a.holes ?? 0) >= 1 && (a.holeRadius ?? 0) > 0)) errors.push(`${at}: safe는 holes >= 1, holeRadius > 0`);
      if (a.volley && !(a.volley.interval >= 0 && (a.volley.pattern === 'checker' ? (a.volley.spacing ?? 0) > 0 && (a.volley.size ?? 0) >= 1 : a.volley.count >= 1))) errors.push(`${at}.volley: count >= 1 (checker는 spacing > 0, size >= 1), interval >= 0`);
      if (a.persist !== undefined && !(a.persist > 0 && (a.hazardDamage ?? 0) > 0 && (a.hazardInterval ?? 0) > 0)) errors.push(`${at}: persist는 hazardDamage·hazardInterval과 함께 (모두 0보다 큼)`);
      if (a.track !== undefined && !(a.track > 0 && a.track < a.windup)) errors.push(`${at}.track: 0보다 크고 windup보다 작게 (고정된 뒤 피할 시간)`);
      if (a.summon && !enemyTypes[a.summon.type]) errors.push(`${at}.summon.type ${a.summon.type}가 enemies.json에 없음`);
      if (a.followUp && !list.some((b) => b.id === a.followUp)) errors.push(`${at}.followUp ${a.followUp}가 같은 적의 공격에 없음`);
      for (const id of [...(a.followAny ?? []), ...(a.alsoAny?.from ?? [])]) if (!list.some((b) => b.id === id)) errors.push(`${at}: followAny·alsoAny의 ${id}가 같은 적의 공격에 없음`);
      if (a.alsoAny && !(a.alsoAny.count >= 1 && a.alsoAny.count <= a.alsoAny.from.length)) errors.push(`${at}.alsoAny: count는 1 이상, from 개수 이하`);
      if (a.drift && !a.persist) errors.push(`${at}.drift: 남는 위험 지대(persist)에만`);
      if (a.knockdown !== undefined && !(a.knockdown > 0 && a.knockdown <= 3)) errors.push(`${at}.knockdown: 0보다 크고 3초 이하`);
      if (a.repeat !== undefined && !(Number.isInteger(a.repeat) && a.repeat >= 1)) errors.push(`sandbox.${at}.repeat는 1 이상 정수`);
      if (a.phases !== undefined && !(a.phases.length > 0 && a.phases.every((n) => Number.isInteger(n) && n >= 0))) errors.push(`${at}.phases: 0 이상 정수 목록`);
      if (a.opener !== undefined && !(Number.isInteger(a.opener) && a.opener >= 0)) errors.push(`${at}.opener: 0 이상 정수`);
      if (a.opener !== undefined && list.filter((b) => b.opener === a.opener).length > 1) errors.push(`${at}.opener: 같은 단계의 대표기가 둘`);
    }
  }
  for (const [type, def] of Object.entries(enemyTypes)) {
    if (def.disguise && !(enemyTypes[def.disguise.as] && def.disguise.untilPhase >= 1 && /^#[0-9a-fA-F]{6}$/.test(def.disguise.tint) && def.disguise.title && def.disguise.reveal.breakAt > 0 && def.disguise.reveal.seconds > def.disguise.reveal.breakAt)) errors.push(`enemies.${type}.disguise: 있는 적 종류(as), untilPhase 1 이상, tint 색, title, reveal(0 < breakAt < seconds)`);
    for (const [phase, steps] of Object.entries(def.transitions ?? {})) {
      const at = `enemies.${type}.transitions.${phase}`;
      const list = steps.map((s) => def.attacks.find((a) => a.id === (typeof s === 'string' ? s : s.attack)));
      if (list.length === 0 || list.some((a) => !a)) errors.push(`${at}: 같은 적의 공격 ID 목록이어야 함`);
      else if (list[0]!.opener !== Number(phase)) errors.push(`${at}: 첫 공격은 그 단계의 대표기(opener)`);
      else if (transitionAttacks(type, Number(phase)).some((a) => !(a.windup >= t.minWindup))) errors.push(`${at}: 예고(windup)는 ${t.minWindup}초 이상`);
    }
  }
  if (typeof ctl.options !== 'string' || !ctl.options) errors.push('sandbox.controls.options가 없음');
  if (typeof ctl.exitToHub !== 'string' || !ctl.exitToHub) errors.push('sandbox.controls.exitToHub가 없음');
  const dup = all.filter((k, i) => all.indexOf(k) !== i);
  if (dup.length > 0) errors.push(`sandbox.controls: 키가 겹침 (${[...new Set(dup)].join(', ')})`);
  if (!c.modes?.length) errors.push('sandbox.modes가 비어 있음');
  for (const m of c.modes ?? []) {
    if (!m.groups?.length) errors.push(`sandbox.modes.${m.id}.groups가 비어 있음`);
    for (const g of m.groups ?? []) {
      for (const k of ['count', 'hp', 'radius', 'stopDistance'] as const) positive(`modes.${m.id}.${g.name}.${k}`, g[k]);
      if (typeof g.sprite !== 'string' || !g.sprite) errors.push(`sandbox.modes.${m.id}.${g.name}.sprite가 없음`);
      if (g.movement) {
        const mv = g.movement;
        for (const k of ['orbitSpeed', 'reverseEvery', 'distanceEvery'] as const) positive(`modes.${m.id}.${g.name}.movement.${k}`, mv[k]);
        if (!mv.distances?.length || mv.distances.some((d) => !(d > 0))) errors.push(`sandbox.modes.${m.id}.${g.name}.movement.distances는 0보다 큰 거리 목록`);
      }
    }
  }
  return errors;
}

/** 적 공격은 data/enemies.json에서 (적 종류 → 공격 목록) */
export const sandboxConfig = { ...(raw as unknown as SandboxConfig), threat: { ...(raw as unknown as SandboxConfig).threat, attacks: Object.fromEntries(Object.entries(enemyTypes).map(([id, t]) => [id, t.attacks])) } } as SandboxConfig;

/** "#rrggbb" → 0xrrggbb */
export function colorOf(config: SandboxConfig, key: string): number {
  const hex = config.colors[key] ?? config.colors.base ?? '#ffffff';
  return parseInt(hex.slice(1), 16);
}
