import { attackInPhase, enemyTypes, type EnemyAttackDef, type EnemyGroup, type EnemyMovementDef, type SandboxConfig, type SandboxMode } from './config';

/**
 * 전투 샌드박스의 상태와 시간 진행 (Phaser 없음).
 * 화면은 매 프레임 이 상태를 읽어 그리기만 합니다.
 */

export interface Vec {
  x: number;
  y: number;
}

export interface SimEnemy {
  id: number;
  /** 역할: 보스면 'boss', 아니면 적 종류 ID (보스 판정·카메라·체력바) */
  kind: string;
  /** 적 종류 ID (data/enemies.json 키, 그룹의 sprite): 그림·공격·특성 */
  type: string;
  /** 적 종류의 이동 속도 배율 (enemies.json speed) */
  typeSpeed?: number;
  /** 지원 특성(aura)으로 받은 강화: buffUntil까지 이동·공격 빈도 배율 */
  buffUntil?: number;
  buffSpeed?: number;
  buffRate?: number;
  /** 다음 지원(aura) 시각 */
  nextAuraAt?: number;
  /** 소환한 적 ID (포탑 등, 소환 수 제한) */
  summonerId?: number;
  x: number;
  y: number;
  radius: number;
  /** 플레이어와 이 거리까지 다가와 멈춤 */
  stopDistance: number;
  /** 움직임 패턴 (없으면 다가와 멈춤). 샌드박스 적 그룹의 movement */
  movement?: EnemyMovementDef;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnAt: number;
  /** 이동 속도 배율 (보스 체력 단계 등, 없으면 1) */
  speedScale?: number;
  /** 화면 크기 배율 (정예·보스 단계, 판정과 무관, 없으면 1) */
  sizeScale?: number;
  /** 정예 (출정 정예 무리): 화면에서 빛나게 그리고 이름표, 잡몹 동시 공격 수에 묶이지 않음 */
  elite?: boolean;
  /** 정예 특성 이름 (화면 이름표) */
  eliteName?: string;
  /** 적 종류의 공격에 덧붙는 공격 (정예 특성) */
  extraAttacks?: EnemyAttackDef[];
  /** 적의 위협: 다음 공격을 시작할 수 있는 시각, 다음에 쓸 공격 순번 */
  nextAttackAt?: number;
  attackIndex?: number;
  /** 이 시각까지 공격 동작 중 (예고 동안 제자리) */
  busyUntil?: number;
  /** 보스 체력 단계 (0부터, 단계마다 쓸 수 있는 공격이 늘어남) */
  phase?: number;
  /** 눈에 보이게 옮기는 중 (급습 이동 blink · 돌진 lunge): 시작 자리 → 도착 자리, around면 그 점 둘레를 돌아서 */
  travel?: { fromX: number; fromY: number; toX: number; toY: number; start: number; until: number; around?: Vec; /** 뛰어올라 예고 자리에 내려앉는 중 (start가 되면 뜀) */ jump?: boolean };
  /** 공격 한 번의 피해 상한 (플레이어 최대 체력 비율, 방화벽 보스) */
  hitCap?: number;
  /** 공격 순서를 무작위로 (방금 쓴 것들은 빼고), 뽑아 둔 다음 공격과 최근에 쓴 공격 ID */
  shuffle?: boolean;
  nextPick?: string;
  recentPicks?: string[];
  /** 자기가 남긴 위험 지대가 모두 사라진 뒤에만 다음 공격을 시작 */
  onePatternAtATime?: boolean;
  /** 재배치 (방화벽 보스): 규칙, 옮기는 중인 자리(leap), 다음 재배치 시각, 벽에 몰려 있던 시간, 지난 방향 */
  reposition?: { every: number; seconds: number; angleDeg: number; cornerMargin: number; cornerSeconds: number };
  leap?: { fromX: number; fromY: number; toX: number; toY: number; start: number; until: number };
  nextLeapAt?: number;
  corneredFor?: number;
  leapSide?: number;
  /** 공격 피해 배율 (정예) */
  damageScale?: number;
  /** 공격 빈도 배율 (보스 단계, 쿨타임을 이것으로 나눔) */
  attackRate?: number;
  /** 몰이(소탕 회로)로 끌려오는 중: until까지 초당 (vx, vy)만큼 */
  pull?: { vx: number; vy: number; until: number };
  /** 몰이 뒤 gatherUntil까지는 원하는 거리를 gatherDistance 이하로 (원거리 적도 가까이 머묾) */
  gatherUntil?: number;
  gatherDistance?: number;
  /** 던전 기믹: 보호막(피해를 먼저 받아 냄, 0이면 없음)과 처음 크기(화면 표시) */
  shield?: number;
  shieldMax?: number;
  /** 관문 단계 잠금: 체력이 이 값 아래로 내려가지 않음 (넘친 피해는 버려짐, 없으면 잠금 없음) */
  hpFloor?: number;
  /** 관문 단계 전환을 기다리는 중: 하던 패턴만 마저 하고 새 공격을 시작하지 않음, 피해는 막힘(궁극기 포함) */
  phaseWait?: boolean;
  /** 차례로 이어 쓰는 공격 (관문 단계 전환): index는 다음에 쓸 것. 다 쓸 때까지 평소 공격을 하지 않음 */
  sequence?: { steps: EnemyAttackDef[]; index: number; from: number };
  /** 본모습을 드러내는 연출 (EnemyTypeDef.disguise.reveal): 시작·껍데기가 깨지는 때·끝, 아직 위장한 모습인지 */
  reveal?: { start: number; breakAt: number; until: number; masked: boolean };
  /** 이 시각까지 무적 (시각이 정해진 무적. 관문 단계 전환은 sequence·phaseWait, 판정은 World.invulnerable) */
  invulnUntil?: number;
  /** 던전 기믹: 받는 피해 배율 (그로기, 없으면 1) */
  damageTaken?: number;
  /** 던전 기믹: 이 시각까지 기절 (움직이지도 공격하지도 않음, 그로기) */
  stunnedUntil?: number;
  /** 던전 기믹 종류 (분열 정예, 보호막 송신기, 강화 드론). 화면 색과 처치 처리 */
  tag?: 'splitter' | 'transmitter' | 'drone';
  /** 다른 적(보스) 둘레를 도는 적 (강화 드론): 그 적을 중심으로 radius 거리, 초당 speed 라디안 */
  anchor?: { enemyId: number; radius: number; angle: number; speed: number };
}

/** 적 처치 (드랍 위치·종류) */
export interface KillEvent {
  enemyId: number;
  kind: string;
  /** 정예였는지 (소탕전 드랍 확률) */
  elite?: boolean;
  /** 던전 기믹 종류 (분열 정예는 쓰러지면 갈라짐) */
  tag?: SimEnemy['tag'];
  x: number;
  y: number;
}

/** 적 공격 예고 (바닥에 그림). 예고 시작 때 자리와 방향이 정해지고 at에 판정 */
/** 적 공격 판정 순간 (화면이 예고 자리에 실제 공격 그림을 그림) */
export interface AttackImpact {
  enemyId: number;
  attack: EnemyAttackDef;
  x: number;
  y: number;
  angle: number;
  scale: number;
  boss: boolean;
  /** 안전지대형(safe) 공격의 빈 원 (그 밖이 맞는 곳) */
  holes?: { x: number; y: number; r: number }[];
  /** 판정 뒤 남은 위험 지대. 돌거나 커지는 지대에서는 판정 그림도 이것을 따라감 */
  hazard?: Hazard;
}

export interface Telegraph {
  id: number;
  enemyId: number;
  attack: EnemyAttackDef;
  x: number;
  y: number;
  /** 부채꼴·직선 방향 (적 → 플레이어, 라디안) */
  angle: number;
  /** 크기 배율 (정예) */
  scale: number;
  start: number;
  at: number;
  damage: number;
  /** 남은 반복 횟수 (연속 내려찍기) */
  repeatsLeft: number;
  /** 한 번의 공격이 여러 예고(일제 포격, 여러 방향)일 때 반복·다음 공격·끌어당김 등을 맡는 예고 */
  primary: boolean;
  /** 안전지대(safe)의 빈 원 */
  holes?: { x: number; y: number; r: number }[];
  /** 이어지는 공격(followUp)이면 원래 공격의 쿨타임 */
  cooldown?: number;
}

/** 판정 뒤 남는 위험 지대 (불길·지뢰·회전 빔·퍼지는 충격파): 닿으면 hazardInterval초마다 피해 */
export interface Hazard {
  id: number;
  enemyId: number;
  attack: EnemyAttackDef;
  x: number;
  y: number;
  angle: number;
  scale: number;
  start: number;
  until: number;
  /** 지금 반지름·안쪽 반지름 (expand로 커짐) */
  radius: number;
  inner: number;
  damage: number;
  nextHitAt: number;
}

/** 화면이 그릴 적 이펙트 (순간이동·지원·소환 등, key는 data/visuals.json fx) */
export interface EnemyFxEvent {
  key: string;
  x: number;
  y: number;
  radius: number;
}

/** 플레이어가 맞음 (화면 깜빡임·숫자) */
export interface PlayerHit {
  amount: number;
  x: number;
  y: number;
  attackId: string;
}

export interface DamageEvent {
  time: number;
  enemyId: number;
  x: number;
  y: number;
  amount: number;
  /** 피해 출처 ('hit' 또는 형태 변화 종류) — 화면 색 구분용 */
  source: string;
  /** 보정용: 어느 스킬의 몇 번째 시전, 어느 피해 묶음(타격 1회, 장판 틱 1회 등)인지 */
  meta?: DamageMeta;
  /** 화면 강조 (피해 숫자 크기 배율 등, 궁극기 마무리). 없으면 1 */
  emphasis?: number;
  /** 손 조작 보너스를 받은 타격 (화면이 금색 숫자와 보너스 이펙트로 구분) */
  bonus?: boolean;
  /** 보호막에 막힌 피해 (화면은 회색 숫자, 체력은 줄지 않음) */
  shielded?: boolean;
}

/** 궁극기 버프 상태 (화면이 연격 수와 남은 시간을 표시, 그 동안 스킬 이펙트를 바꿈) */
export interface UltimateBuffStatus {
  ultId: string;
  skillId: string;
  stacks: number;
  expected: number;
  until: number;
}

export interface DamageMeta {
  skillId: string;
  castId: number;
  pulseId: number;
  /** 원래 시전 번호 (잔상·잔영처럼 다시 시전한 것은 처음 시전의 번호, 화면 합계 피해를 한 번으로 묶음). 없으면 castId */
  rootCastId?: number;
}

/**
 * 그리기용 도형. 화면은 key에 대응하는 스프라이트가 있으면 스프라이트로, 없으면 도형으로 그립니다.
 * - key: 이펙트 이름 (스킬 ID 또는 형태 변화 종류 등, 스프라이트 대응은 data/visuals.json)
 * - t: 한 번 재생하는 연출의 진행도 (0~1), age: 계속 남는 효과의 경과 시간(초, 반복 재생용)
 */
export type VisualInfo = {
  key?: string;
  t?: number;
  age?: number;
  /**
   * 적 몸에 붙는 연출: sim 좌표는 발 위치 기준이므로, 화면이 그 적의 몸통 중심(조준 괄호 상자의 중심)만큼
   * 위로 올려 그림. lift(0~1)는 올리는 비율 (플레이어에게서 날아가는 중에는 점점 올라감)
   */
  body?: { enemyId: number; lift: number };
  /** 플레이어 몸에 붙는 연출: 화면이 플레이어 몸 높이의 절반 × 이 비율만큼 위로 올려 그림 (발 위치 기준 좌표를 가슴 높이로) */
  playerBody?: number;
  /**
   * 캐릭터 분신: 화면이 이 자리(발 위치)에 캐릭터 그림을 궁극기 색(ultId)으로 그림. motion 동작의 진행도는 t, 바라보는 방향은 도형의 angle.
   * key는 쓰지 않음
   */
  ghost?: { ultId: string; motion: string };
};
export type Visual = VisualInfo &
  (
    | { shape: 'circle'; x: number; y: number; radius: number; color: string; alpha: number; outline?: boolean; angle?: number }
    | { shape: 'cone'; x: number; y: number; radius: number; angle: number; spread: number; color: string; alpha: number }
    | { shape: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; color: string; alpha: number }
  );

/** 시간에 따라 진행되는 효과 (투사체, 장판, 분신, 예약된 타격 등) */
export interface Effect {
  done: boolean;
  update(dt: number, world: World): void;
  visuals(world: World): Visual[];
  /** 플레이어가 스킬을 시전할 때 (궁극기 버프가 씀) */
  onPlayerCast?(world: World, skillId: string, aimAngle: number): void;
}

/** 일정 시간 뒤 한 번 실행되는 효과 */
/** 보스 겹침 판정 여유 (px): 이동 전 보스 자리와 이보다 더 겹쳐 있으면 캐릭터가 걸어 들어온 것 */
const BOSS_CONTACT_EPS = 0.5;

export class DelayedAction implements Effect {
  done = false;
  private left: number;
  constructor(
    delay: number,
    private readonly action: (world: World) => void,
  ) {
    this.left = delay;
  }
  update(dt: number, world: World): void {
    this.left -= dt;
    if (this.left <= 0 && !this.done) {
      this.done = true;
      this.action(world);
    }
  }
  visuals(): Visual[] {
    return [];
  }
}

/** 잠깐 보였다 사라지는 연출 */
export class Flash implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly visual: Visual,
    private readonly ttl: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    if (this.age >= this.ttl) this.done = true;
  }
  visuals(): Visual[] {
    const t = Math.min(1, this.age / this.ttl);
    return [{ ...this.visual, alpha: this.visual.alpha * (1 - t), t }];
  }
}

export interface PlayerInput {
  /** 이동 방향 (-1 ~ 1) */
  moveX: number;
  moveY: number;
}

/** 이어 쓰는 공격에서 몸 둘레 공격이 닿지 않는 것으로 보는 거리(반지름 × from)와 달려와 서는 거리(반지름 × to) */
const SEQUENCE_REACH = { from: 0.8, to: 0.55 };
/** 무작위 순서에서 연달아 나오지 않게 빼는 최근 공격 수 */
const RECENT_PICKS = 2;

export class World {
  time = 0;
  enemies: SimEnemy[] = [];
  effects: Effect[] = [];
  /**
   * facing: 바라보는 방향(라디안, 마지막 이동 방향). 처음엔 적이 나타나는 오른쪽.
   * phaseUntil: 점멸 연참 중이면 그 시각까지 캐릭터를 반투명하게 그림 (그리기용, 판정에는 영향 없음)
   * ghost: 그 시각까지 캐릭터 잔상을 남김 (궁극기 질주·버프, 그리기용). ultId로 잔상 색을 정함
   */
  /**
   * 적의 위협: hp·maxHp 체력, invulnUntil 무적(구르기·맞은 직후), dead 쓰러짐, dodgeUntil 구르는 중(그리기), hurtUntil 맞은 직후(그리기), dodgeReadyAt 다음 구르기
   */
  player: Vec & {
    radius: number;
    moving: boolean;
    facing: number;
    phaseUntil: number;
    ghost: { until: number; ultId: string } | null;
    hp: number;
    maxHp: number;
    invulnUntil: number;
    /** 스스로 얻은 무적(구르기·기상기·좌표 귀환·궁극기)이 끝나는 시각. 맞은 직후·쓰러진 동안의 무적은 넣지 않음 (화면의 무적 표시, evading) */
    evadeUntil: number;
    dead: boolean;
    dodgeUntil: number;
    hurtUntil: number;
    dodgeReadyAt: number;
    /** 피격이상: 이 시각까지 쓰러짐 (움직임·스킬 불가, 무적), 다음 기상기 가능 시각 */
    downUntil: number;
    wakeReadyAt: number;
    /** 화면용: 쓰러진 시각, 기상기를 쓴 시각 (쓰러짐·기상 동작 재생) */
    downAt: number;
    wokeAt: number;
  };
  /** 적 공격 켜기 (던전은 켜고, 훈련장은 기본 꺼짐) */
  threats = false;
  /** 적 공격 피해 배율 (난이도) */
  enemyDamageScale = 1;
  /** 동시에 공격(예고)할 수 있는 잡몹 수 (출정의 축척마다, 없으면 threat.maxMobAttackers) */
  mobAttackerCap?: number;
  /** 진행 중인 적 공격 예고 */
  telegraphs: Telegraph[] = [];
  /** 판정 뒤 남은 위험 지대 */
  hazards: Hazard[] = [];
  private pendingEnemyFx: EnemyFxEvent[] = [];
  /** 적 공격의 무작위 배치용 (같은 판이면 같은 배치, 테스트가 흔들리지 않게) */
  private seed = 20261204;
  private pendingPlayerHits: PlayerHit[] = [];
  private pendingImpactsAttack: AttackImpact[] = [];
  /** 화면이 가져갈 흡혈 회복량 (가져가면 0) */
  private pendingHeal = 0;
  /** 궁극기 버프 (없으면 null) */
  ultimateBuff: UltimateBuffStatus | null = null;
  /** 이 시각까지 적이 멈춤 (궁극기 시간 정지, 화면은 흑백) */
  freezeUntil = 0;
  /** 커널 프로그램 감속: 이 시각까지 적의 시간이 slowScale배로 흐름 (이동·예고·위험 지대·공격 대기) */
  slowUntil = 0;
  slowScale = 1;
  /** 소탕 몰이를 다시 쓸 수 있는 시각 (behaviors gather interval) */
  gatherReadyAt = 0;
  /** 플레이어 이동 속도 배율 (발도 자세처럼 기를 모으는 동안 느리게) */
  moveScale = 1;
  /** 화면이 가져갈 타격감 이벤트 (흔들림·순간 정지 단계 이름, data/visuals.json ultimate.impacts) */
  private pendingImpacts: string[] = [];
  /** 돌진 중이면 속도와 끝나는 시각. 돌진 중에는 입력 이동을 무시하고 적과 부딪히지 않음 */
  private dash: { vx: number; vy: number; until: number } | null = null;
  /** 이 시각까지 이동 입력 무시 (holdPlayer) */
  private holdUntil = 0;
  /** 대상에게 따라붙는 이동 (윤무 회오리). 방향키를 누르는 동안에는 입력이 우선 */
  private glide: { target: SimEnemy; speed: number; until: number } | null = null;
  /** 적 이동 켜기/끄기 */
  enemyMovement = true;
  /** 죽은 적이 respawnDelay 뒤 다시 살아남 (샌드박스). 던전은 끄고 웨이브로 새 적을 냄 */
  respawnEnabled = true;
  /** 화면·던전 진행이 가져갈 처치 이벤트 */
  private pendingKills: KillEvent[] = [];
  mode: SandboxMode;
  private nextEnemyId = 1;
  private nextId = 1;
  /** 화면이 가져갈 새 피해 이벤트 */
  private pendingDamage: DamageEvent[] = [];
  /** DPS 측정용 기록 */
  /** boss: 보스 종류 적에게 들어간 피해 (보스+군집 배치에서 따로 표시) */
  private damageLog: { time: number; amount: number; boss: boolean }[] = [];
  private meterStart = 0;

  constructor(
    readonly config: SandboxConfig,
    modeId: string,
  ) {
    this.player = {
      x: config.arena.width / 2,
      y: config.arena.height / 2,
      radius: config.player.radius,
      moving: false,
      facing: 0,
      phaseUntil: 0,
      ghost: null,
      hp: config.threat.playerHp,
      maxHp: config.threat.playerHp,
      invulnUntil: 0,
      evadeUntil: 0,
      dead: false,
      dodgeUntil: 0,
      hurtUntil: 0,
      dodgeReadyAt: 0,
      downUntil: 0,
      wakeReadyAt: 0,
      downAt: -Infinity,
      wokeAt: -Infinity,
    };
    this.mode = this.findMode(modeId);
    this.spawnEnemies();
  }

  private findMode(modeId: string): SandboxMode {
    const mode = this.config.modes.find((m) => m.id === modeId);
    if (!mode) throw new Error(`알 수 없는 샌드박스 모드: ${modeId}`);
    return mode;
  }

  setMode(modeId: string): void {
    this.enterMode(this.findMode(modeId));
  }

  /** 배치를 바꾸고 처음부터 (효과·시전 정리, 적 새로 배치, 측정 초기화). 던전 입장도 이것으로 */
  enterMode(mode: SandboxMode): void {
    this.mode = mode;
    this.effects = [];
    this.casts = [];
    this.ultimateBuff = null;
    this.freezeUntil = 0;
    this.slowUntil = 0;
    // 앞 판의 궁극기·차징이 남긴 이동 잠금·돌진·이동 감속이 새 판으로 넘어오지 않게
    this.holdUntil = 0;
    this.dash = null;
    this.glide = null;
    this.moveScale = 1;
    this.gatherReadyAt = 0;
    this.spawnEnemies();
    this.resetMeter();
  }

  /** 궁극기가 만든 효과 (그 효과가 뒤에 만드는 효과까지 이어서 표시) */
  private ultEffects = new WeakSet<Effect>();
  private ultScope = false;

  /** fn 안에서 추가되는 효과를 궁극기 것으로 표시 (궁극기 시전) */
  asUltimate<T>(fn: () => T): T {
    const prev = this.ultScope;
    this.ultScope = true;
    try {
      return fn();
    } finally {
      this.ultScope = prev;
    }
  }

  /** 궁극기의 효과(남은 타격·마무리·지속 효과·그림)가 아직 남아 있는지 */
  ultimateRunning(): boolean {
    return !!this.ultimateBuff || this.effects.some((e) => !e.done && this.ultEffects.has(e));
  }

  /** 진행 중인 궁극기의 효과를 모두 끊고 플레이어를 평소 상태로 (궁극기 도중 형태가 바뀔 때: 시간 정지·이동 잠금·돌진·버프 해제) */
  cancelUltimateEffects(): void {
    this.effects = this.effects.filter((e) => !this.ultEffects.has(e));
    this.ultimateBuff = null;
    this.freezeUntil = 0;
    this.slowUntil = 0;
    this.holdUntil = 0;
    this.dash = null;
    this.glide = null;
    this.moveScale = 1;
  }

  // ── 적의 위협 ─────────────────────────────────────────────

  /**
   * 생존 모듈 (장비의 유틸리티 능력치, CharacterResult.utility): 최대 체력 %, 받는 피해 %(음수 = 줄임, threat.minDamageTaken 아래로는 안 줄어듦),
   * 구르기 재사용 회복 속도 %, 구르기 무적 +초, 흡혈(적을 때리는 동안 초당 최대 체력 비율). 바꾸면 다음 판(resetPlayerHealth)부터 체력에 반영
   */
  playerUtility = { maxHp: 0, damageTaken: 0, dodgeRecovery: 0, dodgeInvuln: 0, lifesteal: 0 };
  /** 흡혈 기준 DPS: 이만큼을 1초 동안 때리면 최대 체력 × 흡혈 비율만큼 회복 (전투력 = 보스전 평균 DPS, setLifestealReference) */
  private lifestealRef = 0;
  /** 흡혈 초당 상한 남은 몫 (최대 체력 비율, 초당 흡혈 비율 × threat.lifestealCap만큼 다시 참) */
  private healBudget = 0;

  setPlayerUtility(u: { maxHp: number; damageTaken: number; dodgeRecovery: number; dodgeInvuln: number; lifesteal: number }): void {
    this.playerUtility = { maxHp: u.maxHp, damageTaken: u.damageTaken, dodgeRecovery: u.dodgeRecovery, dodgeInvuln: u.dodgeInvuln, lifesteal: u.lifesteal };
  }

  /** 흡혈 기준 DPS (보통 전투력): 이 DPS로 때리면 초당 최대 체력 × 흡혈 비율만큼 회복 */
  setLifestealReference(dps: number): void {
    this.lifestealRef = Math.max(0, dps);
  }

  /** 흡혈 상한 몫을 시간만큼 다시 채움 (초당 흡혈 비율 × lifestealCap, lifestealBank초 분량까지 쌓임: 쿨타임 긴 한 방도 회복이 잘리지 않게) */
  private applyLifesteal(dt: number): void {
    const capPerSec = this.playerUtility.lifesteal * this.config.threat.lifestealCap;
    this.healBudget = Math.min(capPerSec * this.config.threat.lifestealBank, this.healBudget + capPerSec * dt);
  }

  /** 흡혈: 준 피해만큼 회복. 회복(최대 체력 비율) = 피해 ÷ 기준 DPS × 흡혈 비율, 초당 상한 안에서 */
  private lifestealOnHit(amount: number): void {
    const p = this.player;
    const rate = this.playerUtility.lifesteal;
    if (rate <= 0 || this.lifestealRef <= 0 || p.dead || p.hp >= p.maxHp) return;
    const ratio = Math.min(this.healBudget, (amount / this.lifestealRef) * rate);
    if (ratio <= 0) return;
    this.healBudget -= ratio;
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + p.maxHp * ratio);
    this.pendingHeal += p.hp - before;
  }

  /** 잃은 체력 × ratio를 회복 (보스 처치 회복). 회복한 양을 돌려줌 (머리 위 초록 숫자로 보임) */
  healMissing(ratio: number): number {
    const p = this.player;
    if (p.dead || ratio <= 0 || p.hp >= p.maxHp) return 0;
    const gain = (p.maxHp - p.hp) * Math.min(1, ratio);
    p.hp += gain;
    this.pendingHeal += gain;
    return gain;
  }

  /** 흡혈로 찬 체력 (가져가면 0) */
  drainPlayerHeal(): number {
    const out = this.pendingHeal;
    this.pendingHeal = 0;
    return out;
  }

  /** 적 공격 판정 이벤트 (가져가면 비워짐) */
  drainAttackImpacts(): AttackImpact[] {
    const out = this.pendingImpactsAttack;
    this.pendingImpactsAttack = [];
    return out;
  }

  /** 판 시작: 체력 가득(생존 모듈 반영), 예고 비움 */
  resetPlayerHealth(): void {
    const p = this.player;
    p.maxHp = this.config.threat.playerHp * (1 + this.playerUtility.maxHp);
    p.hp = p.maxHp;
    p.dead = false;
    p.invulnUntil = 0;
    p.evadeUntil = 0;
    p.dodgeUntil = 0;
    p.hurtUntil = 0;
    p.dodgeReadyAt = 0;
    p.downUntil = 0;
    p.wakeReadyAt = 0;
    p.downAt = -Infinity;
    p.wokeAt = -Infinity;
    this.telegraphs = [];
    this.hazards = [];
    this.healBudget = 0;
    for (const e of this.enemies) e.busyUntil = 0;
  }

  canDodge(): boolean {
    // 쓰러져 있으면 구르기 키는 기상기
    if (this.isDown()) return !this.player.dead && this.time >= this.player.wakeReadyAt && this.time >= this.freezeUntil;
    return !this.player.dead && this.time >= this.player.dodgeReadyAt && this.time >= this.freezeUntil;
  }

  /** 지금부터 seconds초 무적 (스스로 쓴 회피·궁극기) */
  grantInvuln(seconds: number): void {
    const p = this.player;
    p.invulnUntil = Math.max(p.invulnUntil, this.time + seconds);
    p.evadeUntil = Math.max(p.evadeUntil, this.time + seconds);
  }

  /** 스스로 얻은 무적이 지금 통하는지: 화면의 무적 표시가 이것을 그대로 따라가 실제 판정과 늘 같음 */
  evading(): boolean {
    const p = this.player;
    return !p.dead && this.time < Math.min(p.evadeUntil, p.invulnUntil);
  }

  /** 피격이상으로 쓰러져 있는지 */
  isDown(): boolean {
    return this.time < this.player.downUntil;
  }

  /** 기상기: 바로 일어나 angle 쪽으로 짧게 구르고 잠깐 무적 (쿨타임 = 구르기 × cooldownScale, 이동기 모듈 반영) */
  private wakeUp(angle: number): boolean {
    const w = this.config.threat.wakeUp;
    const p = this.player;
    p.downUntil = this.time;
    p.wokeAt = this.time;
    const delta = this.clampTravel(p.x, p.y, angle, w.distance);
    this.startDash(delta.x, delta.y, w.duration);
    this.grantInvuln(w.invuln + this.playerUtility.dodgeInvuln);
    p.dodgeUntil = this.time + w.duration;
    p.wakeReadyAt = this.time + (this.config.threat.dodge.cooldown * w.cooldownScale) / (1 + this.playerUtility.dodgeRecovery);
    p.facing = angle;
    return true;
  }

  /** 구르기: angle 쪽으로 짧게 이동하며 잠깐 무적 (진행 중인 돌진·따라붙기는 끊김) */
  startDodge(angle: number): boolean {
    if (!this.canDodge()) return false;
    if (this.isDown()) return this.wakeUp(angle);
    const d = this.config.threat.dodge;
    const p = this.player;
    const delta = this.clampTravel(p.x, p.y, angle, d.distance);
    this.glide = null;
    this.holdUntil = 0;
    this.startDash(delta.x, delta.y, d.duration);
    this.grantInvuln(d.invuln + this.playerUtility.dodgeInvuln);
    p.dodgeUntil = this.time + d.duration;
    p.dodgeReadyAt = this.time + d.cooldown / (1 + this.playerUtility.dodgeRecovery);
    p.facing = angle;
    return true;
  }

  /** 플레이어 피해 (무적이면 없음). 체력이 0이 되면 쓰러짐 */
  damagePlayer(amount: number, attackId: string, knockdown = 0): boolean {
    const p = this.player;
    if (p.dead || this.time < p.invulnUntil) return false;
    amount *= Math.max(this.config.threat.minDamageTaken, 1 + this.playerUtility.damageTaken);
    p.hp = Math.max(0, p.hp - amount);
    p.invulnUntil = this.time + this.config.threat.hitInvuln;
    p.hurtUntil = this.time + this.config.threat.hitInvuln;
    this.pendingPlayerHits.push({ amount, x: p.x, y: p.y, attackId });
    if (p.hp <= 0) p.dead = true;
    // 피격이상: 쓰러짐 (그동안 무적, 진행 중인 이동은 멈춤)
    if (knockdown > 0 && !p.dead) {
      p.downUntil = this.time + knockdown;
      p.downAt = this.time;
      p.invulnUntil = Math.max(p.invulnUntil, p.downUntil);
      this.dash = null;
      this.glide = null;
    }
    return true;
  }

  drainPlayerHits(): PlayerHit[] {
    const out = this.pendingPlayerHits;
    this.pendingPlayerHits = [];
    return out;
  }

  /** 예고가 지금 플레이어 자리를 덮는지 (판정과 같은 기준, 자동 회피에도 씀) */
  telegraphCovers(t: Pick<Telegraph, 'attack' | 'x' | 'y' | 'angle' | 'scale' | 'holes'>, x: number, y: number, radius?: number, inner?: number): boolean {
    const a = t.attack;
    const pad = this.player.radius * 0.5;
    const dx = x - t.x;
    const dy = y - t.y;
    const d = Math.hypot(dx, dy);
    const r = radius ?? (a.radius ?? 0) * t.scale;
    if (a.shape === 'safe') return !(t.holes ?? []).some((h) => Math.hypot(x - h.x, y - h.y) <= h.r - pad);
    if (a.shape === 'circle') return d <= r + pad;
    if (a.shape === 'ring') return d >= (inner ?? (a.inner ?? 0) * t.scale) - pad && d <= r + pad;
    if (a.shape === 'cone') {
      const gap = Math.abs(normalizeAngle(Math.atan2(dy, dx) - t.angle));
      return d <= r + pad && gap <= ((a.angleDeg ?? 0) * Math.PI) / 360;
    }
    const len = (a.length ?? 0) * t.scale;
    const along = dx * Math.cos(t.angle) + dy * Math.sin(t.angle);
    const across = Math.abs(-dx * Math.sin(t.angle) + dy * Math.cos(t.angle));
    const from = a.centered ? -len / 2 : 0;
    return along >= from - pad && along <= from + len + pad && across <= ((a.width ?? 0) * t.scale) / 2 + pad;
  }

  /** 위험 지대가 lookahead초 뒤 (x, y)를 덮는지 (퍼지는 충격파는 커진 크기로, 자동 회피) */
  hazardCovers(h: Hazard, x: number, y: number, lookahead = 0): boolean {
    if (this.time + lookahead >= h.until) return false;
    const grow = (h.attack.expand ?? 0) * lookahead;
    const turn = (((h.attack.rotateDeg ?? 0) * Math.PI) / 180) * lookahead;
    const flow = (h.attack.drift ?? 0) * lookahead;
    return this.telegraphCovers({ ...h, x: h.x + Math.cos(h.angle) * flow, y: h.y + Math.sin(h.angle) * flow, angle: h.angle + turn }, x, y, h.radius + grow, h.inner + grow);
  }

  /** 화면이 가져갈 적 이펙트 (가져가면 비워짐) */
  drainEnemyFx(): EnemyFxEvent[] {
    const out = this.pendingEnemyFx;
    this.pendingEnemyFx = [];
    return out;
  }

  /** 무작위 씨앗을 바꿈 (화면은 켤 때마다, 봇은 판마다 다르게. 테스트는 기본 씨앗 그대로) */
  reseed(n: number): void {
    // 가까운 n끼리도 첫 뽑기부터 흩어지게 (선형으로 곱하면 비슷한 값이 이어짐)
    const h = Math.sin(n + 1) * 43758.5453;
    this.seed = Math.floor((h - Math.floor(h)) * 2147483648);
  }

  /** 다음 공격: 순번대로, shuffle이면 최근에 쓴 것(최대 RECENT_PICKS개)을 뺀 무작위 (쓸 때까지 그대로) */
  private pickAttack(e: SimEnemy, usable: EnemyAttackDef[]): EnemyAttackDef {
    if (!e.shuffle) return usable[(e.attackIndex ?? 0) % usable.length]!;
    const kept = usable.find((a) => a.id === e.nextPick);
    if (kept) return kept;
    const recent = (e.recentPicks ?? []).slice(-Math.min(RECENT_PICKS, usable.length - 1));
    const fresh = usable.filter((a) => usable.length === 1 || !recent.includes(a.id));
    const a = fresh[Math.floor(this.rand() * fresh.length)]!;
    e.nextPick = a.id;
    return a;
  }

  private rand(): number {
    this.seed = (this.seed * 1103515245 + 12345) % 2147483648;
    return this.seed / 2147483648;
  }

  /** 지원(aura)·광폭(enrage)으로 빨라진 이동 배율 */
  speedBoost(e: SimEnemy): number {
    const t = enemyTypes[e.type];
    const enrage = t?.traits?.enrage;
    return (e.typeSpeed ?? 1) * ((e.buffUntil ?? 0) > this.time ? (e.buffSpeed ?? 1) : 1) * (enrage && e.hp / e.maxHp < enrage.below ? enrage.speed : 1);
  }

  /** 공격 빈도 배율 (보스 단계·강화 드론 × 지원 × 광폭) */
  private attackRateOf(e: SimEnemy): number {
    const enrage = enemyTypes[e.type]?.traits?.enrage;
    return (e.attackRate ?? 1) * ((e.buffUntil ?? 0) > this.time ? (e.buffRate ?? 1) : 1) * (enrage && e.hp / e.maxHp < enrage.below ? enrage.attackRate : 1);
  }

  /** 적 하나의 진행 중인 예고를 모두 취소 (그로기 등) */
  cancelTelegraphs(enemyId: number): void {
    this.telegraphs = this.telegraphs.filter((t) => t.enemyId !== enemyId);
    const e = this.enemies.find((x) => x.id === enemyId);
    if (!e) return;
    e.busyUntil = 0;
    this.stopJump(e);
  }
  /** 아직 뛰지 않은 도약은 예고와 함께 그만둠 (이미 떠 있으면 그대로 내려앉음) */
  private stopJump(e: SimEnemy): void {
    if (e.travel?.jump && this.time < e.travel.start) delete e.travel;
  }

  /** 적이 지금 무적인지: 관문 단계 전환(기다리는 중, 전환 패턴이 이어지는 중)이거나 정해진 시각 전. 피해·궁극기 막기·화면의 '무적' 표시가 모두 이것을 씀 */
  invulnerable(e: SimEnemy): boolean {
    return !!e.phaseWait || !!e.sequence || (e.invulnUntil !== undefined && this.time < e.invulnUntil);
  }

  /** 적의 패턴이 아직 이어지는지: 예고(이어지는 발·후속 포함), 급습 이동, 남은 위험 지대(hazards면) */
  patternBusy(e: SimEnemy, hazards: boolean): boolean {
    return !!e.sequence || !!e.travel || this.telegraphs.some((t) => t.enemyId === e.id) || (hazards && this.hazards.some((h) => h.enemyId === e.id && h.until > this.time));
  }

  /** 적 하나가 남긴 위험 지대를 모두 지움 */
  clearHazards(enemyId: number): void {
    this.hazards = this.hazards.filter((h) => h.enemyId !== enemyId);
  }

  /** 적 종류의 그 단계 대표기 (없으면 undefined) */
  phaseOpener(e: SimEnemy, phase: number): EnemyAttackDef | undefined {
    return (this.config.threat.attacks[e.type] ?? []).find((a) => a.opener === phase);
  }

  /**
   * 정해진 공격을 바로 예고 (던전 기믹: 보호막을 못 깨면 폭주 일격). 진행 중인 그 적의 예고는 취소.
   * watch면 그 공격(반복 포함)이 끝날 때 플레이어가 한 번도 맞지 않았는지를 알려 줌 (drainAttackResults, 관문 대표기 → 그로기)
   */
  forceAttack(e: SimEnemy, a: EnemyAttackDef, watch = false): void {
    this.cancelTelegraphs(e.id);
    this.attackWatch = watch ? { enemyId: e.id, attackId: a.id, hit: false } : this.attackWatch?.enemyId === e.id ? null : this.attackWatch;
    this.startTelegraph(e, a, Math.max(0, (a.repeat ?? 1) - 1));
  }

  /** 공격들을 차례로 이어 씀 (관문 단계 전환). 하나가 끝나면 바로 다음을 예고하고, 다 끝나면 한 번도 맞지 않았는지를 알려 줌 (drainAttackResults). delay초 뒤에 시작하고, 그동안 보스는 그 자리에 섬 */
  startSequence(e: SimEnemy, steps: EnemyAttackDef[], delay = 0): void {
    this.cancelTelegraphs(e.id);
    e.sequence = { steps, index: 0, from: this.time + delay };
    if (delay > 0) e.busyUntil = this.time + delay;
    this.attackWatch = { enemyId: e.id, attackId: null, hit: false };
    this.sequenceStep(e);
  }

  /** 이어 쓰는 공격의 다음 것을 예고 (앞 공격의 예고·이동이 끝났을 때만) */
  private sequenceStep(e: SimEnemy): void {
    const q = e.sequence!;
    if (this.time < q.from) return;
    if (e.travel || this.telegraphs.some((t) => t.enemyId === e.id)) return;
    const a = q.steps[q.index++];
    if (!a) {
      delete e.sequence;
      const last = q.steps[q.steps.length - 1]!;
      e.nextAttackAt = this.time + last.cooldown / this.attackRateOf(e);
      const w = this.attackWatch;
      if (w?.enemyId === e.id) {
        this.pendingAttackResults.push({ enemyId: e.id, attackId: last.id, dodged: !w.hit });
        this.attackWatch = null;
      }
      return;
    }
    // 몸 둘레 공격이 닿지 않는 거리면 먼저 달려옴 (예고는 도착할 자리에)
    const p = this.player;
    const d = Math.hypot(p.x - e.x, p.y - e.y) || 0.001;
    const reach = (a.radius ?? 0) * (e.sizeScale ?? 1) + (a.expand ?? 0) * (a.persist ?? 0); // 퍼지는 고리는 다 퍼진 거리까지
    let wait = 0;
    if (a.anchor === 'self' && !a.blink && !a.volley && !a.summon && ['circle', 'cone', 'ring'].includes(a.shape) && d > reach * SEQUENCE_REACH.from) {
      wait = this.config.threat.blinkSeconds;
      const to = reach * SEQUENCE_REACH.to;
      this.startTravel(e, p.x + ((e.x - p.x) / d) * to, p.y + ((e.y - p.y) / d) * to, wait);
    }
    this.startTelegraph(e, a, Math.max(0, (a.repeat ?? 1) - 1), undefined, false, wait);
  }

  /** 지켜보는 공격 (forceAttack watch). attackId가 null이면 이어 쓰는 공격 전부 */
  private attackWatch: { enemyId: number; attackId: string | null; hit: boolean } | null = null;
  private pendingAttackResults: { enemyId: number; attackId: string; dodged: boolean }[] = [];

  /** 지켜본 공격이 끝남: dodged면 플레이어가 그 공격에 한 번도 맞지 않음 */
  drainAttackResults(): { enemyId: number; attackId: string; dodged: boolean }[] {
    const out = this.pendingAttackResults;
    this.pendingAttackResults = [];
    return out;
  }

  private startTelegraph(e: SimEnemy, def: EnemyAttackDef, repeatsLeft: number, cooldown?: number, side = false, wait = 0): void {
    // 도는 방향이 정해지지 않은 공격은 지금 정함
    const a = def.eitherWay && def.rotateDeg && this.rand() < 0.5 ? { ...def, rotateDeg: -def.rotateDeg } : def;
    const p = this.player;
    const arena = this.config.arena;
    // 급습 이동(blink): 플레이어 둘레를 돌아 달려가고, 그 시간만큼 예고가 길어짐 (반복 공격은 처음 한 번만). 예고는 도착할 자리에 바로 보임
    if (!side && a.blink && repeatsLeft === Math.max(0, (a.repeat ?? 1) - 1)) {
      const d = a.blinkDistance ?? 80;
      const away = Math.atan2(e.y - p.y, e.x - p.x);
      const angle = a.blink === 'behind' ? p.facing + Math.PI : away;
      wait = this.config.threat.blinkSeconds;
      this.startTravel(e, p.x + Math.cos(angle) * d, p.y + Math.sin(angle) * d, wait, { x: p.x, y: p.y });
    }
    // 옮기는 중이면 도착할 자리에서 공격함
    const from = e.travel ? { x: e.travel.toX, y: e.travel.toY } : { x: e.x, y: e.y };
    const scale = e.sizeScale ?? 1;
    const anchor = a.anchor === 'player' ? { x: p.x, y: p.y } : from;
    const toward = a.fixedAngleDeg !== undefined ? (a.fixedAngleDeg * Math.PI) / 180 : Math.atan2(p.y - from.y, p.x - from.x);
    const damage = this.attackDamage(e, a.damage);
    // 예고 자리들: 일제 포격(여러 원), 여러 방향(spokes), 그 밖에는 하나
    const spots: { x: number; y: number; angle: number; delay: number }[] = [];
    const v = a.volley;
    if (v?.pattern === 'checker') {
      const n = v.size ?? 1;
      const sp = v.spacing ?? 60;
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) spots.push({ x: anchor.x + i * sp, y: anchor.y + j * sp, angle: toward, delay: (((i + j) % 2) + 2) % 2 === 0 ? 0 : v.interval });
    } else if (v?.pattern === 'ring') {
      // 둘레 고리: 플레이어 반대쪽부터 시계 방향으로 차례로
      for (let i = 0; i < v.count; i++) {
        const ang = toward + Math.PI + (i / v.count) * Math.PI * 2;
        spots.push({ x: anchor.x + Math.cos(ang) * (v.spread ?? 100), y: anchor.y + Math.sin(ang) * (v.spread ?? 100), angle: a.drift ? ang : toward, delay: i * v.interval });
      }
    } else if (v?.pattern === 'wall') {
      // 벽: 공격 방향에 가로로 늘어선 줄, 가운데 근처에 틈(hole). 경기장 밖은 뺌
      const hole = v.hole ?? 0;
      const from = Math.round((v.count - hole) / 2) + Math.floor(this.rand() * 3) - 1;
      for (let i = 0; i < v.count; i++) {
        if (hole > 0 && i >= from && i < from + hole) continue;
        const off = (i - (v.count - 1) / 2) * (v.spacing ?? 50);
        const x = anchor.x - Math.sin(toward) * off;
        const y = anchor.y + Math.cos(toward) * off;
        if (x < 0 || y < 0 || x > arena.width || y > arena.height) continue;
        spots.push({ x, y, angle: toward, delay: i * v.interval });
      }
    } else if (v) {
      for (let i = 0; i < v.count; i++) {
        if (v.pattern === 'line') {
          const off = (i - (v.count - 1) / 2) * (v.spacing ?? 50);
          spots.push({ x: anchor.x + Math.cos(toward) * off, y: anchor.y + Math.sin(toward) * off, angle: toward, delay: i * v.interval });
        } else {
          const ang = this.rand() * Math.PI * 2;
          const r = (i === 0 ? 0 : Math.sqrt(this.rand())) * (v.spread ?? 100);
          spots.push({ x: anchor.x + Math.cos(ang) * r, y: anchor.y + Math.sin(ang) * r, angle: toward, delay: i * v.interval });
        }
      }
    } else {
      const n = Math.max(1, a.spokes ?? 1);
      const step = (a.centered ? Math.PI : Math.PI * 2) / n;
      const off = ((a.spokeOffsetDeg ?? 0) * Math.PI) / 180;
      for (let i = 0; i < n; i++) spots.push({ x: anchor.x, y: anchor.y, angle: toward + (n > 1 ? off : 0) + i * step, delay: i * (a.spokeDelay ?? 0) });
    }
    // 안전지대: 플레이어 둘레에 빈 원
    const holes =
      a.shape === 'safe'
        ? Array.from({ length: a.holes ?? 1 }, () => {
            const ang = this.rand() * Math.PI * 2;
            const r = 70 + this.rand() * 90;
            const hr = a.holeRadius ?? 50;
            return { x: clamp(p.x + Math.cos(ang) * r, hr, arena.width - hr), y: clamp(p.y + Math.sin(ang) * r, hr, arena.height - hr), r: hr };
          })
        : undefined;
    // 적 곁에는 깔지 않음 (minFromSelf)
    if (a.minFromSelf) {
      for (const sp of spots) {
        const d = Math.hypot(sp.x - from.x, sp.y - from.y);
        if (d >= a.minFromSelf) continue;
        const ang = d > 0.001 ? Math.atan2(sp.y - from.y, sp.x - from.x) : this.rand() * Math.PI * 2;
        sp.x = from.x + Math.cos(ang) * a.minFromSelf;
        sp.y = from.y + Math.sin(ang) * a.minFromSelf;
      }
    }
    const last = spots.reduce((m, sp) => Math.max(m, sp.delay), 0);
    let primaryDone = false;
    for (const sp of spots) {
      const primary = !side && !primaryDone && sp.delay === last;
      if (primary) primaryDone = true;
      this.telegraphs.push({
        id: this.newId(),
        enemyId: e.id,
        attack: a,
        x: clamp(sp.x, 0, arena.width),
        y: clamp(sp.y, 0, arena.height),
        angle: sp.angle,
        scale,
        start: this.time,
        at: this.time + wait + a.windup + sp.delay,
        damage,
        repeatsLeft,
        primary,
        ...(holes ? { holes } : {}),
        ...(cooldown !== undefined ? { cooldown } : {}),
      });
    }
    if (side) return;
    e.busyUntil = this.time + wait + a.windup + last;
    if (a.jump) {
      // 도약: 판정 순간에 예고 자리에 닿게 뜀
      const seconds = Math.min(a.jump, a.windup);
      this.startTravel(e, spots[0]!.x, spots[0]!.y, seconds);
      Object.assign(e.travel!, { start: e.busyUntil - seconds, until: e.busyUntil, jump: true });
    }
    // 겹치는 패턴: 처음 예고할 때 곁들이는 공격들도 함께 (그 공격들은 판정만)
    if ((a.also || a.alsoAny) && repeatsLeft === Math.max(0, (a.repeat ?? 1) - 1)) {
      const pool = [...(a.alsoAny?.from ?? [])];
      const picked = Array.from({ length: a.alsoAny?.count ?? 0 }, () => pool.splice(Math.floor(this.rand() * pool.length), 1)[0]!);
      const list = [...(this.config.threat.attacks[e.type] ?? []), ...(e.extraAttacks ?? [])];
      for (const id of [...(a.also ?? []), ...picked]) {
        const b = list.find((x) => x.id === id);
        if (b) this.startTelegraph(e, b, 0, undefined, true, wait);
      }
    }
  }

  /** 적 공격 한 번의 피해: 배율을 곱하고, 보스는 한 번에 최대 체력의 hitCap까지만 */
  private attackDamage(e: SimEnemy, base: number): number {
    const d = base * (e.damageScale ?? 1) * this.enemyDamageScale;
    return e.hitCap === undefined ? d : Math.min(d, e.hitCap * this.player.maxHp);
  }

  /** 적을 seconds초 동안 눈에 보이게 옮김 (경기장 안). around가 있으면 그 점 둘레를 돌아서, 없으면 곧게 */
  private startTravel(e: SimEnemy, x: number, y: number, seconds: number, around?: Vec): void {
    const { width, height } = this.config.arena;
    delete e.leap;
    delete e.pull;
    e.travel = { fromX: e.x, fromY: e.y, toX: clamp(x, e.radius, width - e.radius), toY: clamp(y, e.radius, height - e.radius), start: this.time, until: this.time + seconds, ...(around ? { around } : {}) };
  }

  /** 옮기는 중인 적의 이번 자리 */
  private travelStep(e: SimEnemy): void {
    const L = e.travel!;
    if (L.jump) {
      if (this.time < L.start) return;
      // 떠 있는 동안 플레이어가 있는 쪽을 피해 내려앉음 (몸으로 떠밀지 않게, 판정은 예고 자리 그대로)
      const p = this.player;
      const min = p.radius + e.radius;
      const d = Math.hypot(L.toX - p.x, L.toY - p.y);
      const a = d > 1 ? Math.atan2(L.toY - p.y, L.toX - p.x) : Math.atan2(L.fromY - p.y, L.fromX - p.x);
      const { width, height } = this.config.arena;
      const toX = clamp(d < min ? p.x + Math.cos(a) * min : L.toX, e.radius, width - e.radius);
      const toY = clamp(d < min ? p.y + Math.sin(a) * min : L.toY, e.radius, height - e.radius);
      const q = Math.min(1, (this.time - L.start) / (L.until - L.start));
      e.x = L.fromX + (toX - L.fromX) * q;
      e.y = L.fromY + (toY - L.fromY) * q;
      if (q >= 1) delete e.travel;
      return;
    }
    const k = Math.min(1, (this.time - L.start) / (L.until - L.start));
    const ease = k * k * (3 - 2 * k);
    if (k >= 1) delete e.travel;
    if (!L.around || k >= 1) {
      e.x = L.fromX + (L.toX - L.fromX) * ease;
      e.y = L.fromY + (L.toY - L.fromY) * ease;
      return;
    }
    const c = L.around;
    const r0 = Math.hypot(L.fromX - c.x, L.fromY - c.y);
    const r1 = Math.hypot(L.toX - c.x, L.toY - c.y);
    const a0 = Math.atan2(L.fromY - c.y, L.fromX - c.x);
    const turn = Math.atan2(L.toY - c.y, L.toX - c.x) - a0;
    const angle = a0 + Math.atan2(Math.sin(turn), Math.cos(turn)) * ease;
    const r = r0 + (r1 - r0) * ease;
    e.x = c.x + Math.cos(angle) * r;
    e.y = c.y + Math.sin(angle) * r;
  }

  /** 판정 (맞았으면 끌어당김), 위험 지대, 그리고 한 공격의 마지막 예고면 반복·이어지는 공격·소환·자폭·돌진 */
  private resolveTelegraph(t: Telegraph, e: SimEnemy): void {
    const p = this.player;
    const a = t.attack;
    const impact: AttackImpact = { enemyId: e.id, attack: a, x: t.x, y: t.y, angle: t.angle, scale: t.scale, boss: e.kind === 'boss', ...(t.holes ? { holes: t.holes } : {}) };
    this.pendingImpactsAttack.push(impact);
    const hit = this.telegraphCovers(t, p.x, p.y) && this.damagePlayer(t.damage, a.id, a.knockdown ?? 0);
    const w = this.attackWatch;
    if (w && w.enemyId === e.id && (w.attackId === null || w.attackId === a.id)) {
      if (hit) w.hit = true;
      if (w.attackId !== null && t.primary && t.repeatsLeft === 0) {
        this.pendingAttackResults.push({ enemyId: e.id, attackId: a.id, dodged: !w.hit });
        this.attackWatch = null;
      }
    }
    if (hit && a.pull) {
      // 끌어당김(양수)·밀침(음수): 적 쪽으로 짧게 미끄러짐
      const ang = Math.atan2(e.y - p.y, e.x - p.x);
      const gap = Math.hypot(e.x - p.x, e.y - p.y) - e.radius - p.radius - 6;
      const dist = a.pull > 0 ? Math.min(a.pull, Math.max(0, gap)) : a.pull;
      if (dist !== 0) {
        const delta = this.clampTravel(p.x, p.y, ang + (dist < 0 ? Math.PI : 0), Math.abs(dist));
        this.startDash(delta.x, delta.y, 0.18);
      }
    }
    if (a.persist) {
      impact.hazard = {
        id: this.newId(),
        enemyId: e.id,
        attack: a,
        x: t.x,
        y: t.y,
        angle: t.angle,
        scale: t.scale,
        start: this.time,
        until: this.time + a.persist,
        radius: (a.radius ?? 0) * t.scale,
        inner: (a.inner ?? 0) * t.scale,
        damage: this.attackDamage(e, a.hazardDamage ?? 0),
        nextHitAt: this.time + (a.hazardInterval ?? 1) * 0.5,
      };
      this.hazards.push(impact.hazard);
    }
    if (!t.primary) return;
    if (e.travel?.jump && this.time >= e.travel.until) this.travelStep(e); // 이어지는 공격은 내려앉은 자리에서
    if (a.lunge) {
      // 돌진: 판정 순간 직선 끝까지 짧게 돌진 (이어지는 공격은 도착할 자리에서)
      const len = (a.length ?? 0) * t.scale;
      this.startTravel(e, e.x + Math.cos(t.angle) * len, e.y + Math.sin(t.angle) * len, this.config.threat.lungeSeconds);
    }
    if (a.selfStun) e.stunnedUntil = this.time + (a.lunge ? this.config.threat.lungeSeconds : 0) + a.selfStun;
    if (a.summon) {
      const sm = a.summon;
      const mine = this.enemies.filter((x) => x.alive && x.summonerId === e.id).length;
      const type = enemyTypes[sm.type];
      for (let i = 0; i < Math.min(sm.count, sm.max - mine); i++) {
        const ang = this.rand() * Math.PI * 2;
        const x = e.x + Math.cos(ang) * (e.radius + 40);
        const y = e.y + Math.sin(ang) * (e.radius + 40);
        this.addEnemy({ name: type?.name ?? sm.type, hp: e.maxHp * sm.hpRatio, radius: 14, stopDistance: 120, sprite: sm.type }, x, y, { summonerId: e.id });
        this.pendingEnemyFx.push({ key: 'enemy_summon', x, y, radius: 30 });
      }
    }
    if (a.selfDestruct) {
      e.alive = false;
      this.pendingKills.push({ enemyId: e.id, kind: e.kind, elite: e.elite, tag: e.tag, x: e.x, y: e.y });
      e.respawnAt = this.time + this.config.respawnDelay;
      return;
    }
    const followId = t.repeatsLeft > 0 ? undefined : a.followAny ? a.followAny[Math.floor(this.rand() * a.followAny.length)] : a.followUp;
    const follow = followId ? [...(this.config.threat.attacks[e.type] ?? []), ...(e.extraAttacks ?? [])].find((b) => b.id === followId) : undefined;
    if (t.repeatsLeft > 0) this.startTelegraph(e, a, t.repeatsLeft - 1, t.cooldown);
    else if (follow) this.startTelegraph(e, follow, Math.max(0, (follow.repeat ?? 1) - 1), t.cooldown ?? a.cooldown);
    else e.nextAttackAt = this.time + (t.cooldown ?? a.cooldown) / this.attackRateOf(e);
  }

  /** 위험 지대: 돌고(rotateDeg)·커지고(expand), 닿으면 hazardInterval초마다 피해. 끝나면 사라짐 */
  private updateHazards(dt: number): void {
    const p = this.player;
    this.hazards = this.hazards.filter((h) => this.time < h.until);
    for (const h of this.hazards) {
      h.angle += (((h.attack.rotateDeg ?? 0) * Math.PI) / 180) * dt;
      h.radius += (h.attack.expand ?? 0) * dt;
      h.x += Math.cos(h.angle) * (h.attack.drift ?? 0) * dt;
      h.y += Math.sin(h.angle) * (h.attack.drift ?? 0) * dt;
      h.inner += (h.attack.expand ?? 0) * dt;
      // 돌진·구르기로 실제로 이동하는 순간에는 바닥 위험 지대(장판·빔·충격파·지뢰)에 닿아도 피해 없음 (섬광 돌진이 장판을 뚫고 지나감, 2026-12-04 A안).
      // 예고 공격은 그대로 맞음
      if (this.dash && this.time < this.dash.until) continue;
      if (this.time >= h.nextHitAt && this.hazardCovers(h, p.x, p.y)) {
        h.nextHitAt = this.time + (h.attack.hazardInterval ?? 1);
        if (this.damagePlayer(h.damage, h.attack.id) && h.attack.hazardOnce) h.until = this.time;
      }
    }
  }

  /** 적 특성: 지원(aura)은 interval초마다 둘레 아군을 회복·강화 */
  private updateTraits(): void {
    for (const e of this.enemies) {
      const aura = e.alive ? enemyTypes[e.type]?.traits?.aura : undefined;
      if (!aura) continue;
      e.nextAuraAt ??= this.time + aura.interval * (0.5 + 0.5 * this.rand());
      if (this.time < e.nextAuraAt || (e.stunnedUntil ?? 0) > this.time) continue;
      e.nextAuraAt = this.time + aura.interval;
      // 회복은 둘레에서 가장 많이 깎인 아군 하나만 (의무병이 여럿이어도 무리 전체가 차오르지 않게)
      const near = this.enemies.filter((o) => o.alive && o !== e && Math.hypot(o.x - e.x, o.y - e.y) <= aura.radius);
      const hurt = near.filter((o) => o.hp < o.maxHp).sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp)[0];
      if (aura.heal && hurt) hurt.hp = Math.min(hurt.maxHp, hurt.hp + hurt.maxHp * aura.heal);
      for (const o of near) {
        if (aura.buffTime) {
          o.buffUntil = this.time + aura.buffTime;
          o.buffSpeed = aura.speed ?? 1;
          o.buffRate = aura.attackRate ?? 1;
        }
      }
      if (aura.fx) this.pendingEnemyFx.push({ key: aura.fx, x: e.x, y: e.y, radius: aura.radius });
    }
  }

  /** 적 공격: 가까운 적이 예고를 시작하고, 예고가 끝나면 판정 (잡몹은 동시에 maxMobAttackers까지) */
  private updateThreats(dt: number): void {
    if (this.time < this.freezeUntil) {
      // 시간이 멈춘 동안 예고·공격 대기·위험 지대도 멈춤
      for (const t of this.telegraphs) {
        t.start += dt;
        t.at += dt;
      }
      for (const h of this.hazards) {
        h.until += dt;
        h.nextHitAt += dt;
      }
      for (const e of this.enemies) {
        if (e.nextAttackAt !== undefined) e.nextAttackAt += dt;
        if (e.busyUntil !== undefined) e.busyUntil += dt;
        if (e.nextAuraAt !== undefined) e.nextAuraAt += dt;
        if (e.buffUntil !== undefined) e.buffUntil += dt;
        if (e.travel) {
          e.travel.start += dt;
          e.travel.until += dt;
        }
      }
      return;
    }
    if (!this.threats || this.player.dead) {
      this.telegraphs = [];
      this.hazards = [];
      for (const e of this.enemies) delete e.sequence;
      return;
    }
    // 감속: 적의 시계만 느리게 (예고·위험 지대·공격 대기가 그만큼 밀림)
    const es = this.enemyTimeScale();
    if (es < 1) {
      const lag = dt * (1 - es);
      for (const t of this.telegraphs) {
        t.start += lag;
        t.at += lag;
      }
      for (const h of this.hazards) {
        h.until += lag;
        h.nextHitAt += lag;
      }
      for (const e of this.enemies) {
        if (e.nextAttackAt !== undefined) e.nextAttackAt += lag;
        if (e.busyUntil !== undefined) e.busyUntil += lag;
        if (e.travel) {
          e.travel.start += lag;
          e.travel.until += lag;
        }
      }
    }
    const th = this.config.threat;
    const p = this.player;
    for (const e of this.enemies) if (e.reveal?.masked && this.time >= e.reveal.breakAt) e.reveal.masked = false;
    this.updateTraits();
    // 추적 조준: 고정되기 전까지 플레이어를 따라감
    for (const t of this.telegraphs) {
      const a = t.attack;
      if (!a.track || this.time >= t.at - a.track) continue;
      const e = this.enemies.find((x) => x.id === t.enemyId);
      if (a.anchor === 'player') {
        t.x = p.x;
        t.y = p.y;
      } else if (e) {
        t.x = e.x;
        t.y = e.y;
      }
      if (e && a.fixedAngleDeg === undefined) t.angle = Math.atan2(p.y - e.y, p.x - e.x);
    }
    // 판정 (판정 시각 순서대로)
    for (const t of [...this.telegraphs].sort((a, b) => a.at - b.at)) {
      const e = this.enemies.find((x) => x.id === t.enemyId);
      if (!e?.alive) {
        this.telegraphs = this.telegraphs.filter((x) => x !== t);
        continue;
      }
      if (this.time < t.at) continue;
      this.telegraphs = this.telegraphs.filter((x) => x !== t);
      this.resolveTelegraph(t, e);
    }
    this.updateHazards(dt * es);
    // 새 공격 시작
    // 잡몹 동시 공격 수: 보스·정예는 세지 않음 (정예는 읽히는 위협이라 늘 공격)
    const capped = (e: SimEnemy | undefined) => !!e && e.kind !== 'boss' && !e.elite;
    let mobAttackers = new Set(this.telegraphs.map((t) => t.enemyId).filter((id) => capped(this.enemies.find((e) => e.id === id)))).size;
    for (const e of this.enemies) {
      const list = e.extraAttacks ? [...(th.attacks[e.type] ?? []), ...e.extraAttacks] : th.attacks[e.type];
      if (e.alive && e.sequence) {
        // 한 번에 한 패턴인 보스는 앞 공격이 남긴 위험 지대가 사라진 뒤에 이어 감
        if (!e.onePatternAtATime || !this.hazards.some((h) => h.enemyId === e.id && h.until > this.time)) this.sequenceStep(e);
        continue;
      }
      if (!e.alive || e.phaseWait || !list?.length || (e.busyUntil ?? 0) > this.time || (e.stunnedUntil ?? 0) > this.time) continue;
      if (this.telegraphs.some((t) => t.enemyId === e.id)) continue;
      if (e.onePatternAtATime && this.hazards.some((h) => h.enemyId === e.id && h.until > this.time)) continue;
      const usable = list.filter((a) => attackInPhase(a, e.phase ?? 0) && !a.followOnly && a.opener === undefined);
      if (usable.length === 0) continue;
      const a = this.pickAttack(e, usable);
      // 처음 공격 시각은 적마다 조금씩 어긋나게 (동시에 몰아치지 않게)
      e.nextAttackAt ??= this.time + a.cooldown * (0.3 + 0.7 * ((e.id * 0.618) % 1));
      if (this.time < e.nextAttackAt) continue;
      if (Math.hypot(p.x - e.x, p.y - e.y) - e.radius > a.trigger) continue;
      if (capped(e) && mobAttackers >= (this.mobAttackerCap ?? th.maxMobAttackers)) continue;
      if (capped(e)) mobAttackers++;
      e.attackIndex = (e.attackIndex ?? 0) + 1;
      if (e.shuffle) {
        delete e.nextPick;
        e.recentPicks = [...(e.recentPicks ?? []), a.id].slice(-RECENT_PICKS);
      }
      this.startTelegraph(e, a, Math.max(0, (a.repeat ?? 1) - 1));
    }
  }

  /** 적 하나를 그 자리에 추가 (소탕전의 새 무리). 죽은 적은 이때 목록에서 정리 */
  addEnemy(g: Omit<EnemyGroup, 'count'>, x: number, y: number, extra: Pick<SimEnemy, 'sizeScale' | 'elite' | 'eliteName' | 'extraAttacks' | 'speedScale' | 'attackRate' | 'damageScale' | 'tag' | 'anchor' | 'summonerId'> = {}): SimEnemy {
    this.enemies = this.enemies.filter((e) => e.alive);
    const enemy: SimEnemy = {
      id: this.nextEnemyId++,
      ...typeFields(g.sprite, extra.sizeScale),
      x: clamp(x, g.radius, this.config.arena.width - g.radius),
      y: clamp(y, g.radius, this.config.arena.height - g.radius),
      radius: g.radius,
      stopDistance: g.stopDistance,
      movement: g.movement,
      hp: g.hp,
      maxHp: g.hp,
      alive: true,
      respawnAt: 0,
      ...extra,
      ...(extra.sizeScale !== undefined || enemyTypes[g.sprite]?.size ? { sizeScale: (extra.sizeScale ?? 1) * (enemyTypes[g.sprite]?.size ?? 1) } : {}),
    };
    this.enemies.push(enemy);
    return enemy;
  }

  /** 플레이어 옆(spawnDistance, 경기장 가운데 쪽)을 중심으로 모드의 적 무리를 배치 */
  spawnEnemies(): void {
    const side = this.player.x > this.config.arena.width / 2 ? -1 : 1;
    const cx = this.player.x + side * this.config.spawnDistance;
    const cy = this.player.y;
    const total = this.mode.groups.reduce((sum, g) => sum + g.count, 0);
    let index = 0;
    this.enemies = this.mode.groups.flatMap((g) =>
      Array.from({ length: g.count }, () => {
        const angle = (index++ / Math.max(1, total)) * Math.PI * 2;
        const r = total > 1 ? this.config.crowdSpread : 0;
        return {
          id: this.nextEnemyId++,
          ...typeFields(g.sprite),
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
          radius: g.radius,
          stopDistance: g.stopDistance,
          movement: g.movement,
          hp: g.hp,
          maxHp: g.hp,
          alive: true,
          respawnAt: 0,
        };
      }),
    );
  }

  update(dt: number, input: PlayerInput): void {
    this.time += dt;
    this.movePlayer(dt, input);
    const es = this.enemyTimeScale();
    this.moveEnemies(dt * es);
    this.moveAnchored(dt * es);
    this.keepEnemiesInArena();
    this.updateThreats(dt);
    this.applyLifesteal(dt);
    this.respawn();
    // 업데이트 중 새로 추가된 효과는 다음 프레임부터 진행
    const current = this.effects;
    for (const e of current) {
      if (e.done) continue;
      this.ultScope = this.ultEffects.has(e);
      e.update(dt, this);
    }
    this.ultScope = false;
    this.effects = this.effects.filter((e) => !e.done);
    this.pruneLog();
  }

  /** 플레이어가 스킬을 시전했음을 효과들에 알림 (컨트롤러가 시전 직후 부름) */
  notifyPlayerCast(skillId: string, aimAngle: number): void {
    for (const e of [...this.effects]) {
      if (e.done) continue;
      this.ultScope = this.ultEffects.has(e);
      e.onPlayerCast?.(this, skillId, aimAngle);
    }
    this.ultScope = false;
  }

  /** 타격감 이벤트 (화면이 흔들림·순간 정지로 그림, 판정과 무관) */
  emitImpact(level: string): void {
    this.pendingImpacts.push(level);
  }

  /** 화면이 타격감 이벤트를 가져감 (가져가면 비워짐) */
  drainImpacts(): string[] {
    const out = this.pendingImpacts;
    this.pendingImpacts = [];
    return out;
  }

  /** 플레이어를 그 자리로 순간 이동 (경기장 안으로) */
  teleportPlayer(x: number, y: number): void {
    const { radius } = this.config.player;
    this.player.x = clamp(x, radius, this.config.arena.width - radius);
    this.player.y = clamp(y, radius, this.config.arena.height - radius);
  }

  /** 이 시각까지 이동 입력을 무시 (궁극기 질주처럼 캐릭터를 직접 움직이는 동안) */
  holdPlayer(until: number): void {
    this.holdUntil = Math.max(this.holdUntil, until);
  }

  /** 돌진 시작: (dx, dy)만큼 seconds초 동안 이동 */
  startDash(dx: number, dy: number, seconds: number): void {
    this.dash = { vx: dx / seconds, vy: dy / seconds, until: this.time + seconds };
  }

  /** 따라붙기 시작: seconds초 동안 speed로 대상 몸에 닿을 때까지 다가감 */
  startGlide(target: SimEnemy, speed: number, seconds: number): void {
    this.glide = { target, speed, until: this.time + seconds };
  }

  isDashing(): boolean {
    return this.dash !== null;
  }

  /** (x, y)에서 각도 angle로 최대 distance만큼 갈 때 경기장 안에 머무는 실제 이동량 */
  clampTravel(x: number, y: number, angle: number, distance: number): Vec {
    const r = this.player.radius;
    const { width, height } = this.config.arena;
    const cx = Math.cos(angle);
    const cy = Math.sin(angle);
    let t = distance;
    if (cx > 0) t = Math.min(t, (width - r - x) / cx);
    if (cx < 0) t = Math.min(t, (r - x) / cx);
    if (cy > 0) t = Math.min(t, (height - r - y) / cy);
    if (cy < 0) t = Math.min(t, (r - y) / cy);
    t = Math.max(0, t);
    return { x: cx * t, y: cy * t };
  }

  private movePlayer(dt: number, input: PlayerInput): void {
    if (this.player.dead || (this.isDown() && !this.dash)) {
      this.player.moving = false;
      return;
    }
    if (this.dash) {
      // 프레임 경계에서 끝 시각을 넘지 않게 남은 시간만큼만 이동
      const step = Math.min(dt, this.dash.until - (this.time - dt));
      this.player.moving = true;
      const { radius } = this.config.player;
      this.player.x = clamp(this.player.x + this.dash.vx * step, radius, this.config.arena.width - radius);
      this.player.y = clamp(this.player.y + this.dash.vy * step, radius, this.config.arena.height - radius);
      if (this.time >= this.dash.until - 1e-9) this.dash = null;
      return;
    }
    if (this.time < this.holdUntil) {
      this.player.moving = false;
      return;
    }
    if (this.glide && (!this.glide.target.alive || this.time > this.glide.until + 1e-9)) this.glide = null;
    const len = Math.hypot(input.moveX, input.moveY);
    // 방향키를 누르고 있으면 그 입력이 우선 (따라붙기는 손을 뗐을 때만)
    if (this.glide && len === 0) {
      const { target, speed } = this.glide;
      const { radius } = this.config.player;
      const dx = target.x - this.player.x;
      const dy = target.y - this.player.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const gap = dist - (this.player.radius + target.radius);
      this.player.facing = Math.atan2(dy, dx);
      this.player.moving = gap > 0;
      if (gap > 0) {
        const step = Math.min(speed * dt, gap);
        this.player.x = clamp(this.player.x + (dx / dist) * step, radius, this.config.arena.width - radius);
        this.player.y = clamp(this.player.y + (dy / dist) * step, radius, this.config.arena.height - radius);
      }
      return;
    }
    this.player.moving = len > 0;
    if (len === 0) return;
    this.player.facing = Math.atan2(input.moveY, input.moveX);
    const { radius } = this.config.player;
    const speed = this.config.player.speed * this.moveScale;
    this.player.x = clamp(this.player.x + (input.moveX / len) * speed * dt, radius, this.config.arena.width - radius);
    this.player.y = clamp(this.player.y + (input.moveY / len) * speed * dt, radius, this.config.arena.height - radius);
  }

  /**
   * 모든 적을 경기장 안으로. 이동 단계 안의 정리는 움직인 적만 하므로, 돌진(lunge) 뒤 스스로 기절한 보스(타이탄 워커 돌진)·
   * 몰이로 끌려오는 적·서로 밀어낸 적·캐릭터와 겹쳐 밀린 적·둘레를 도는 적이 경기장 밖에 남던 문제를 막음 (2026-12-07 플레이 피드백)
   */
  private keepEnemiesInArena(): void {
    const { width, height } = this.config.arena;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.x = clamp(e.x, e.radius, width - e.radius);
      e.y = clamp(e.y, e.radius, height - e.radius);
    }
  }

  /**
   * 적 하나와 그 적이 부른 소환물을 판에서 치움 (처치로 세지 않음): 그 적들의 예고·위험 지대도 함께 사라짐.
   * 출정 관문이 끝날 때(통과·실패) 보스의 포탑·장판이 다음 깊이에 남지 않게
   */
  dismissEnemy(enemyId: number): void {
    const ids = new Set([enemyId, ...this.enemies.filter((e) => e.summonerId === enemyId).map((e) => e.id)]);
    for (const e of this.enemies) if (ids.has(e.id)) e.alive = false;
    this.telegraphs = this.telegraphs.filter((t) => !ids.has(t.enemyId));
    this.hazards = this.hazards.filter((h) => !ids.has(h.enemyId));
  }

  /** 적의 시간 배율 (커널 프로그램 감속 중이면 1보다 작음) */
  enemyTimeScale(): number {
    return this.time < this.slowUntil ? this.slowScale : 1;
  }

  /** 커널 프로그램 감속: seconds초 동안 적의 시간이 scale배로 */
  slowEnemies(scale: number, seconds: number): void {
    this.slowScale = Math.max(0.05, Math.min(1, scale));
    this.slowUntil = this.time + seconds;
  }

  /** 커널 프로그램 펄스: 플레이어 둘레 radius 안의 잡몹·정예를 seconds초 기절시키고 그 예고·위험 지대를 지움 (보스는 그대로). 기절한 수를 돌려줌 */
  pulse(radius: number, seconds: number): number {
    const p = this.player;
    const hit = this.enemies.filter((e) => e.alive && e.kind !== 'boss' && Math.hypot(e.x - p.x, e.y - p.y) - e.radius <= radius);
    const ids = new Set(hit.map((e) => e.id));
    for (const e of hit) e.stunnedUntil = Math.max(e.stunnedUntil ?? 0, this.time + seconds);
    this.telegraphs = this.telegraphs.filter((t) => !ids.has(t.enemyId));
    this.hazards = this.hazards.filter((h) => !ids.has(h.enemyId));
    return hit.length;
  }

  /** 커널 프로그램 좌표 귀환: 플레이어를 그 자리로 (경기장 안), invuln초 무적 */
  recallPlayer(x: number, y: number, invuln: number): void {
    const p = this.player;
    const a = this.config.arena;
    p.x = Math.max(p.radius, Math.min(a.width - p.radius, x));
    p.y = Math.max(p.radius, Math.min(a.height - p.radius, y));
    this.grantInvuln(invuln);
  }

  /** 진행 중인 예고와 위험 지대를 모두 지움 (출정 관문 시작: 물러난 잡몹의 불길이 결투에 남지 않게) */
  clearThreats(): void {
    this.telegraphs = [];
    this.hazards = [];
    for (const e of this.enemies) this.stopJump(e);
  }

  /** 다른 적 둘레를 도는 적 (강화 드론): 중심 적이 움직인 뒤 그 둘레 자리로 (시간이 멈추면 멈춤) */
  private moveAnchored(dt: number): void {
    if (this.time < this.freezeUntil) return;
    for (const enemy of this.enemies) {
      const a = enemy.anchor;
      if (!enemy.alive || !a) continue;
      const center = this.enemies.find((x) => x.id === a.enemyId && x.alive);
      if (!center) continue;
      a.angle += a.speed * dt;
      enemy.x = center.x + Math.cos(a.angle) * a.radius;
      enemy.y = center.y + Math.sin(a.angle) * a.radius;
    }
  }

  /** 제 몸에서 뻗어 도는 것(화염·전선·궤도)을 쓰는 중: 끝날 때까지 그 자리에 섬 (불길만 남기고 걸어가 몸과 불길이 어긋나던 문제, 2026-12-25) */
  private channeling(e: SimEnemy): boolean {
    return this.hazards.some((h) => h.enemyId === e.id && !!h.attack.rotateDeg && h.attack.anchor === 'self' && this.time < h.until);
  }

  private moveEnemies(dt: number): void {
    if (this.time < this.freezeUntil) return;
    // 이번 프레임에 움직이기 전 보스 자리 (캐릭터와 겹쳤을 때 누가 들어왔는지 가림)
    const bossBefore = new Map(this.enemies.filter((x) => x.kind === 'boss').map((x) => [x.id, { x: x.x, y: x.y }]));
    // 몰이로 끌려오는 중인 적 (적 이동을 꺼 둔 훈련장에서도)
    for (const enemy of this.enemies) {
      if (enemy.alive && enemy.travel) this.travelStep(enemy);
      else if (enemy.alive && enemy.pull && this.time < enemy.pull.until) {
        enemy.x += enemy.pull.vx * dt;
        enemy.y += enemy.pull.vy * dt;
      }
    }
    if (!this.enemyMovement) return;
    const e = this.config.enemy;
    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.anchor || enemy.travel || (enemy.busyUntil ?? 0) > this.time || (enemy.stunnedUntil ?? 0) > this.time || this.channeling(enemy)) {
        // 예고·기절이 시작되면 옮기던 재배치는 그 자리에서 끝남 (예고 자리와 몸이 어긋나지 않게)
        delete enemy.leap;
        continue;
      }
      if (enemy.reposition && this.repositionStep(enemy, dt)) continue;
      const dx = this.player.x - enemy.x;
      const dy = this.player.y - enemy.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const desired = this.desiredDistance(enemy);
      // 플레이어가 이동 중이거나 원하는 거리보다 catchUpGap 넘게 멀어지면 빨리 따라붙음
      const fast = this.player.moving || dist > desired + e.catchUpGap;
      const speed = e.baseSpeed * (fast ? e.catchUpMultiplier : 1) * (enemy.speedScale ?? 1) * this.speedBoost(enemy);
      if (dist > desired) {
        // 원하는 거리까지 다가옴
        const step = Math.min(speed * dt, dist - desired);
        enemy.x += (dx / dist) * step;
        enemy.y += (dy / dist) * step;
      } else if (dist < desired * e.keepDistanceBand) {
        // 원하는 거리보다 너무 가까우면 물러남 (원거리 적이 거리를 벌리는 동작)
        const step = Math.min(speed * dt, desired - dist);
        enemy.x -= (dx / dist) * step;
        enemy.y -= (dy / dist) * step;
      }
      // 움직임 패턴: 플레이어 둘레를 돌며(방향은 reverseEvery초마다 바뀜) 자리를 바꿈
      const m = enemy.movement;
      if (m && dist <= desired + e.catchUpGap) {
        const dir = Math.floor(this.time / m.reverseEvery) % 2 === 0 ? 1 : -1;
        const step = m.orbitSpeed * dt * dir * (enemy.speedScale ?? 1) * this.speedBoost(enemy);
        enemy.x += (dy / dist) * step;
        enemy.y += (-dx / dist) * step;
      }
      // 경기장 밖으로 나가지 않음
      enemy.x = clamp(enemy.x, enemy.radius, this.config.arena.width - enemy.radius);
      enemy.y = clamp(enemy.y, enemy.radius, this.config.arena.height - enemy.radius);
    }
    // 적끼리 겹치지 않게 밀어냄
    for (let i = 0; i < this.enemies.length; i++) {
      for (let j = i + 1; j < this.enemies.length; j++) {
        const a = this.enemies[i]!;
        const b = this.enemies[j]!;
        // 다른 적 둘레를 도는 적(강화 드론)은 밀지도 밀리지도 않음 (궤도 유지)
        if (!a.alive || !b.alive || a.anchor || b.anchor || a.travel || b.travel) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const overlap = e.separation - dist;
        if (overlap > 0) {
          const push = overlap / 2;
          a.x -= (dx / dist) * push;
          a.y -= (dy / dist) * push;
          b.x += (dx / dist) * push;
          b.y += (dy / dist) * push;
        }
      }
    }
    // 적은 플레이어 몸과 겹칠 수 없음 (돌진 중에는 통과). 캐릭터가 보스에게 걸어 들어가면 캐릭터가 밀려나고, 그 외에는 적이 접촉 지점에서 멈춤
    if (this.dash) return;
    for (const enemy of this.enemies) {
      // 급습 이동·돌진 중인 적은 몸을 지나감
      if (!enemy.alive || (enemy.travel && this.time >= enemy.travel.start)) continue;
      const dx = enemy.x - this.player.x;
      const dy = enemy.y - this.player.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const min = this.player.radius + enemy.radius;
      if (dist < min) {
        const before = bossBefore.get(enemy.id);
        if (before && Math.hypot(before.x - this.player.x, before.y - this.player.y) < min - BOSS_CONTACT_EPS) {
          // 캐릭터가 보스 쪽으로 걸어 들어감: 보스는 캐릭터에게 밀리지 않고, 캐릭터가 보스 몸 밖으로 밀려남 (2026-12-05).
          // 보스가 스스로 다가와 겹친 경우는 아래처럼 보스가 접촉 지점에서 멈춤 (캐릭터를 떠밀지 않음)
          this.player.x = clamp(enemy.x - (dx / dist) * min, this.player.radius, this.config.arena.width - this.player.radius);
          this.player.y = clamp(enemy.y - (dy / dist) * min, this.player.radius, this.config.arena.height - this.player.radius);
        } else {
          enemy.x = this.player.x + (dx / dist) * min;
          enemy.y = this.player.y + (dy / dist) * min;
        }
      }
    }
  }

  /**
   * 보스 재배치 (2026-12-14): 주기마다 플레이어 둘레를 빠르게 돌아 자리를 옮기고, 벽에 몰리면 가운데 쪽으로 빠져나감.
   * 옮기는 중이면 true (이번 프레임의 보통 이동을 건너뜀)
   */
  private repositionStep(enemy: SimEnemy, dt: number): boolean {
    const rp = enemy.reposition!;
    const { width, height } = this.config.arena;
    const p = this.player;
    if (enemy.leap) {
      const L = enemy.leap;
      const k = Math.min(1, (this.time - L.start) / (L.until - L.start));
      const ease = k * k * (3 - 2 * k);
      enemy.x = L.fromX + (L.toX - L.fromX) * ease;
      enemy.y = L.fromY + (L.toY - L.fromY) * ease;
      if (k >= 1) delete enemy.leap;
      return true;
    }
    const dx = enemy.x - p.x;
    const dy = enemy.y - p.y;
    const dist = Math.hypot(dx, dy) || 0.001;
    const desired = this.desiredDistance(enemy);
    const edge = Math.min(enemy.x - enemy.radius, width - enemy.radius - enemy.x, enemy.y - enemy.radius, height - enemy.radius - enemy.y);
    const cornered = edge < rp.cornerMargin && dist < desired + this.config.enemy.catchUpGap;
    enemy.corneredFor = cornered ? (enemy.corneredFor ?? 0) + dt : 0;
    enemy.nextLeapAt ??= this.time + rp.every * 0.6;
    const escape = enemy.corneredFor >= rp.cornerSeconds;
    if (!escape && this.time < enemy.nextLeapAt) return false;
    const pad = enemy.radius + rp.cornerMargin;
    const inside = (x: number, y: number) => ({ x: clamp(x, pad, width - pad), y: clamp(y, pad, height - pad) });
    // 가운데 쪽 자리: 플레이어에서 경기장 가운데 방향으로 원하는 거리 (플레이어가 가운데면 플레이어 너머)
    const cx = width / 2 - p.x;
    const cy = height / 2 - p.y;
    const cd = Math.hypot(cx, cy);
    const open = cd > 40 ? inside(p.x + (cx / cd) * desired, p.y + (cy / cd) * desired) : inside(p.x - (dx / dist) * desired, p.y - (dy / dist) * desired);
    let to = open;
    if (!escape) {
      // 플레이어 둘레를 돌아 옮김 (방향은 번갈아). 벽 때문에 플레이어와 너무 가까워지는 자리면 가운데 쪽으로
      enemy.leapSide = -(enemy.leapSide ?? 1);
      const a = Math.atan2(dy, dx) + (enemy.leapSide * rp.angleDeg * Math.PI) / 180;
      const side = inside(p.x + Math.cos(a) * desired, p.y + Math.sin(a) * desired);
      if (Math.hypot(side.x - p.x, side.y - p.y) >= desired * 0.6) to = side;
    }
    enemy.nextLeapAt = this.time + rp.every;
    enemy.corneredFor = 0;
    if (Math.hypot(to.x - enemy.x, to.y - enemy.y) < enemy.radius) return false;
    enemy.leap = { fromX: enemy.x, fromY: enemy.y, toX: to.x, toY: to.y, start: this.time, until: this.time + rp.seconds };
    // 옮기는 동안은 새 공격을 시작하지 않음
    enemy.nextAttackAt = Math.max(enemy.nextAttackAt ?? 0, this.time + rp.seconds);
    return true;
  }

  /** 적이 플레이어와 두려는 거리: 움직임 패턴이 있으면 distanceEvery초마다 distances를 차례로, 없으면 stopDistance */
  desiredDistance(enemy: SimEnemy): number {
    const m = enemy.movement;
    const base = !m || m.distances.length === 0 ? enemy.stopDistance : m.distances[Math.floor(this.time / m.distanceEvery) % m.distances.length]!;
    return (enemy.gatherUntil ?? 0) > this.time ? Math.min(base, enemy.gatherDistance ?? base) : base;
  }

  /**
   * 몰이: center에서 radius 안의 잡몹(보스 제외)을 duration초에 걸쳐 center 쪽 gatherDistance까지 끌어와 모으고,
   * hold초 동안 그 거리에 머물게 함 (검혼 소탕 각인, 판정·피해와 무관하게 적 위치만 바꿈).
   * 실제로 끌려오는 잡몹만 하던 공격(예고)이 끊기고(예고 자리가 몸과 어긋나지 않게), 다음 공격은 평소대로.
   * 정예는 끌려오지 않음 (읽고 피하는 위협이라 공격이 끊기면 안 됨).
   * 2026-12-07 플레이 피드백: 예전에는 범위 안 모든 잡몹의 예고를 끊고 hold초 동안 공격을 막았는데, 간격(2.5초)이 hold(3초)보다 짧아 잡몹이 한 번도 공격하지 못했음
   */
  pullEnemies(center: Vec, radius: number, duration: number, hold: number, gatherDistance: number): SimEnemy[] {
    const pulled: SimEnemy[] = [];
    for (const e of this.enemies) {
      if (!e.alive || e.kind === 'boss' || e.elite) continue;
      const dx = center.x - e.x;
      const dy = center.y - e.y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      e.gatherUntil = this.time + hold;
      e.gatherDistance = gatherDistance;
      const travel = dist - gatherDistance;
      if (travel <= 0 || duration <= 0) continue;
      this.telegraphs = this.telegraphs.filter((t) => t.enemyId !== e.id);
      e.busyUntil = 0;
      delete e.travel;
      e.pull = { vx: (dx / dist) * (travel / duration), vy: (dy / dist) * (travel / duration), until: this.time + duration };
      pulled.push(e);
    }
    return pulled;
  }

  private respawn(): void {
    if (!this.respawnEnabled) return;
    for (const enemy of this.enemies) {
      if (!enemy.alive && this.time >= enemy.respawnAt) {
        enemy.alive = true;
        enemy.hp = enemy.maxHp;
      }
    }
  }

  addEffect(effect: Effect): void {
    this.effects.push(effect);
    if (this.ultScope) this.ultEffects.add(effect);
  }

  /** 진행 중인 시전 (원래 시전 번호, 피해가 모두 끝났는지). 화면이 시전 합계를 언제 띄울지 정할 때 씀 */
  private casts: { rootCastId: number; readonly settled: boolean }[] = [];
  trackCast(cast: { rootCastId: number; readonly settled: boolean }): void {
    this.casts.push(cast);
  }
  /** 그 원래 시전(잔상·잔영 재시전 포함)의 피해가 아직 남아 있는지 */
  castBusy(rootCastId: number): boolean {
    this.casts = this.casts.filter((c) => !c.settled);
    return this.casts.some((c) => c.rootCastId === rootCastId);
  }

  /** 시전 번호, 피해 묶음 번호 발급 */
  newId(): number {
    return this.nextId++;
  }

  /** 던전 단계 상성: 스킬 ID → 피해 배율 (궁극기 제외, 없으면 1, DungeonRun이 판마다 정함) */
  skillAffinity: Record<string, number> = {};

  dealDamage(enemy: SimEnemy, amount0: number, source: string, meta?: DamageMeta, emphasis?: number, bonus?: boolean): void {
    if (!enemy.alive || amount0 <= 0) return;
    const affinity = source !== 'ultimate' && meta ? (this.skillAffinity[meta.skillId] ?? 1) : 1;
    let amount = amount0 * (enemy.damageTaken ?? 1) * affinity;
    // 흡혈: 보호막에 막힌 피해도 때린 것으로 침
    this.lifestealOnHit(amount);
    // 관문 단계 전환: 무적 (막힌 피해는 회색 숫자), 궁극기도 막힘 (2026-12-25: 전환이 5초 넘게 길어져 그 동안은 피하기만)
    if (this.invulnerable(enemy)) {
      this.pendingDamage.push({ time: this.time, enemyId: enemy.id, x: enemy.x, y: enemy.y, amount, source, meta, shielded: true });
      return;
    }
    // 보호막이 먼저 받아 냄 (막힌 피해는 회색 숫자, 체력은 그대로)
    if (enemy.shield && enemy.shield > 0) {
      const absorbed = Math.min(enemy.shield, amount);
      enemy.shield -= absorbed;
      amount -= absorbed;
      this.pendingDamage.push({ time: this.time, enemyId: enemy.id, x: enemy.x, y: enemy.y, amount: absorbed, source, meta, shielded: true });
      this.damageLog.push({ time: this.time, amount: absorbed, boss: enemy.kind === 'boss' });
      if (amount <= 0) return;
    }
    // 관문 단계 잠금: 체력이 잠긴 값 아래로는 깎이지 않음 (넘친 피해는 버려짐)
    if (enemy.hpFloor !== undefined) amount = Math.min(amount, Math.max(0, enemy.hp - enemy.hpFloor));
    if (amount <= 0) return;
    enemy.hp -= amount;
    // 잠긴 값에 닿았으면 정확히 그 값으로 (소수점 오차로 경계 바로 위에 멈춰 다음 단계로 못 넘어가는 것을 막음)
    if (enemy.hpFloor !== undefined && enemy.hp - enemy.hpFloor < enemy.maxHp * 1e-9) enemy.hp = enemy.hpFloor;
    this.pendingDamage.push({ time: this.time, enemyId: enemy.id, x: enemy.x, y: enemy.y, amount, source, meta, ...(emphasis ? { emphasis } : {}), ...(bonus ? { bonus } : {}) });
    this.damageLog.push({ time: this.time, amount, boss: enemy.kind === 'boss' });
    if (enemy.hp <= 0) {
      enemy.alive = false;
      this.pendingKills.push({ enemyId: enemy.id, kind: enemy.kind, elite: enemy.elite, tag: enemy.tag, x: enemy.x, y: enemy.y });
      enemy.respawnAt = this.time + this.config.respawnDelay;
    }
  }

  /** 처치 초기화: 쿨타임을 바로 돌려 달라는 요청 (스킬 컨트롤러가 가져감) */
  private cooldownResets: string[] = [];
  requestCooldownReset(skillId: string): void {
    if (!this.cooldownResets.includes(skillId)) this.cooldownResets.push(skillId);
  }
  drainCooldownResets(): string[] {
    const out = this.cooldownResets;
    this.cooldownResets = [];
    return out;
  }

  /** 연타 가속: 스킬마다 쌓인 가속 (시전 시간 ÷ (1 + perStack × stacks), until이 지나면 사라짐) */
  private haste = new Map<string, { stacks: number; perStack: number; max: number; until: number }>();
  /** 가속 +1 (최대 max), window초 동안 유지 */
  rampHaste(skillId: string, perStack: number, max: number, window: number): void {
    const stacks = Math.min(max, this.hasteStacks(skillId).stacks + 1);
    this.haste.set(skillId, { stacks, perStack, max, until: this.time + window });
  }
  /** 지금 가속 수와 최대 (없으면 0) */
  hasteStacks(skillId: string): { stacks: number; max: number } {
    const h = this.haste.get(skillId);
    return h && this.time <= h.until ? { stacks: h.stacks, max: h.max } : { stacks: 0, max: h?.max ?? 0 };
  }
  /** 그 스킬의 시전 속도 배율 (가속이 없으면 1) */
  castHaste(skillId: string): number {
    const h = this.haste.get(skillId);
    return h && this.time <= h.until ? 1 + h.perStack * h.stacks : 1;
  }

  /** 새 처치 이벤트를 가져감 (가져가면 비워짐) */
  drainKills(): KillEvent[] {
    const out = this.pendingKills;
    this.pendingKills = [];
    return out;
  }

  /** 화면이 새 피해 이벤트를 가져감 (가져가면 비워짐) */
  drainDamageEvents(): DamageEvent[] {
    const out = this.pendingDamage;
    this.pendingDamage = [];
    return out;
  }

  aliveEnemies(): SimEnemy[] {
    return this.enemies.filter((e) => e.alive);
  }

  enemiesInCircle(x: number, y: number, radius: number): SimEnemy[] {
    return this.aliveEnemies().filter((e) => Math.hypot(e.x - x, e.y - y) <= radius + e.radius);
  }

  /** 부채꼴: 중심 (x, y), 방향 angle, 전체 각도 spread */
  enemiesInCone(x: number, y: number, radius: number, angle: number, spread: number): SimEnemy[] {
    return this.aliveEnemies().filter((e) => {
      const dist = Math.hypot(e.x - x, e.y - y);
      if (dist > radius + e.radius) return false;
      if (dist <= e.radius) return true;
      const diff = Math.abs(normalizeAngle(Math.atan2(e.y - y, e.x - x) - angle));
      // 적 반지름만큼 각도 여유
      return diff <= spread / 2 + Math.asin(Math.min(1, e.radius / dist));
    });
  }

  /** 선분 (x1,y1)-(x2,y2)에서 halfWidth + 적 반지름 안에 있는 적 */
  enemiesOnSegment(x1: number, y1: number, x2: number, y2: number, halfWidth: number): SimEnemy[] {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    return this.aliveEnemies().filter((e) => {
      const t = Math.max(0, Math.min(1, ((e.x - x1) * dx + (e.y - y1) * dy) / len2));
      return Math.hypot(e.x - (x1 + t * dx), e.y - (y1 + t * dy)) <= halfWidth + e.radius;
    });
  }

  /**
   * 가장 강한 적 (최대 체력이 가장 큰 적, 같으면 가장 가까운 적).
   * bounds가 있으면 그 사각형(화면) 안의 적만 봅니다.
   */
  strongestEnemy(x: number, y: number, bounds?: { x: number; y: number; width: number; height: number }): SimEnemy | undefined {
    let best: SimEnemy | undefined;
    let bestDist = Infinity;
    for (const e of this.aliveEnemies()) {
      if (bounds && (e.x < bounds.x || e.x > bounds.x + bounds.width || e.y < bounds.y || e.y > bounds.y + bounds.height)) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (!best || e.maxHp > best.maxHp || (e.maxHp === best.maxHp && d < bestDist)) {
        best = e;
        bestDist = d;
      }
    }
    return best;
  }

  /**
   * 적이 가장 많이 모인 무리: 적마다 radius 안의 적 수를 세어 가장 많은 적(같으면 가까운 적)을 고르고,
   * 그 무리의 중심을 돌려줍니다. bounds가 있으면 그 사각형(화면) 안의 적만 봅니다.
   */
  densestCluster(
    x: number,
    y: number,
    radius: number,
    bounds?: { x: number; y: number; width: number; height: number },
  ): { x: number; y: number; members: SimEnemy[] } | undefined {
    const inView = this.aliveEnemies().filter(
      (e) => !bounds || (e.x >= bounds.x && e.x <= bounds.x + bounds.width && e.y >= bounds.y && e.y <= bounds.y + bounds.height),
    );
    let best: { members: SimEnemy[]; dist: number } | undefined;
    for (const e of inView) {
      const members = inView.filter((n) => Math.hypot(n.x - e.x, n.y - e.y) <= radius);
      const dist = Math.hypot(e.x - x, e.y - y);
      if (!best || members.length > best.members.length || (members.length === best.members.length && dist < best.dist)) best = { members, dist };
    }
    if (!best) return undefined;
    const n = best.members.length;
    return {
      x: best.members.reduce((s, m) => s + m.x, 0) / n,
      y: best.members.reduce((s, m) => s + m.y, 0) / n,
      members: best.members,
    };
  }

  nearestEnemy(x: number, y: number): SimEnemy | undefined {
    let best: SimEnemy | undefined;
    let bestDist = Infinity;
    for (const e of this.aliveEnemies()) {
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  /** 최근 dpsWindow초 동안의 실측 DPS (측정 시작 후 경과 시간이 더 짧으면 그 시간 기준) */
  /**
   * 최근 측정 구간의 초당 피해. target을 주면 보스(boss) 또는 보스가 아닌 적(others)에게 들어간 피해만.
   * window를 주면 그 구간(초, dpsWindow 이하) 기준 (실시간 DPS)
   */
  measuredDps(target?: 'boss' | 'others', window = this.config.dpsWindow): number {
    const span = Math.min(window, this.config.dpsWindow, this.time - this.meterStart);
    if (span <= 0) return 0;
    const from = this.time - span;
    let sum = 0;
    for (const d of this.damageLog) {
      if (d.time < from) continue;
      if (target && d.boss !== (target === 'boss')) continue;
      sum += d.amount;
    }
    return sum / span;
  }

  /** 실측 DPS가 몇 초 동안의 평균인지 */
  meterSpan(): number {
    return Math.min(this.config.dpsWindow, this.time - this.meterStart);
  }

  resetMeter(): void {
    this.damageLog = [];
    this.meterStart = this.time;
  }

  private pruneLog(): void {
    const from = this.time - this.config.dpsWindow;
    if (this.damageLog.length > 0 && this.damageLog[0]!.time < from) {
      this.damageLog = this.damageLog.filter((d) => d.time >= from);
    }
  }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 적 종류 ID → SimEnemy의 역할·종류 필드 (보스면 kind 'boss') */
function typeFields(sprite: string, _size?: number): Pick<SimEnemy, 'kind' | 'type' | 'typeSpeed'> {
  const t = enemyTypes[sprite];
  return { kind: t?.boss ? 'boss' : sprite, type: sprite, ...(t?.speed !== undefined ? { typeSpeed: t.speed } : {}) };
}
