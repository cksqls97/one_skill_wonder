import type { EnemyMovementDef, SandboxConfig, SandboxMode } from './config';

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
  /** 화면에서 쓸 적 종류 (샌드박스 적 그룹의 sprite) */
  kind: string;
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

export class World {
  time = 0;
  enemies: SimEnemy[] = [];
  effects: Effect[] = [];
  /**
   * facing: 바라보는 방향(라디안, 마지막 이동 방향). 처음엔 적이 나타나는 오른쪽.
   * phaseUntil: 점멸 연참 중이면 그 시각까지 캐릭터를 반투명하게 그림 (그리기용, 판정에는 영향 없음)
   * ghost: 그 시각까지 캐릭터 잔상을 남김 (궁극기 질주·버프, 그리기용). ultId로 잔상 색을 정함
   */
  player: Vec & { radius: number; moving: boolean; facing: number; phaseUntil: number; ghost: { until: number; ultId: string } | null };
  /** 궁극기 버프 (없으면 null) */
  ultimateBuff: UltimateBuffStatus | null = null;
  /** 이 시각까지 적이 멈춤 (궁극기 시간 정지, 화면은 흑백) */
  freezeUntil = 0;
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
    this.mode = this.findMode(modeId);
    this.effects = [];
    this.casts = [];
    this.ultimateBuff = null;
    this.freezeUntil = 0;
    this.spawnEnemies();
    this.resetMeter();
  }

  /** 플레이어 오른쪽(spawnDistance)을 중심으로 모드의 적 무리를 배치 */
  spawnEnemies(): void {
    const cx = this.player.x + this.config.spawnDistance;
    const cy = this.player.y;
    const total = this.mode.groups.reduce((sum, g) => sum + g.count, 0);
    let index = 0;
    this.enemies = this.mode.groups.flatMap((g) =>
      Array.from({ length: g.count }, () => {
        const angle = (index++ / Math.max(1, total)) * Math.PI * 2;
        const r = total > 1 ? this.config.crowdSpread : 0;
        return {
          id: this.nextEnemyId++,
          kind: g.sprite,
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
    this.moveEnemies(dt);
    this.respawn();
    // 업데이트 중 새로 추가된 효과는 다음 프레임부터 진행
    const current = this.effects;
    for (const e of current) if (!e.done) e.update(dt, this);
    this.effects = this.effects.filter((e) => !e.done);
    this.pruneLog();
  }

  /** 플레이어가 스킬을 시전했음을 효과들에 알림 (컨트롤러가 시전 직후 부름) */
  notifyPlayerCast(skillId: string, aimAngle: number): void {
    for (const e of [...this.effects]) if (!e.done) e.onPlayerCast?.(this, skillId, aimAngle);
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

  private moveEnemies(dt: number): void {
    if (!this.enemyMovement || this.time < this.freezeUntil) return;
    const e = this.config.enemy;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = this.player.x - enemy.x;
      const dy = this.player.y - enemy.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const desired = this.desiredDistance(enemy);
      // 플레이어가 이동 중이거나 원하는 거리보다 catchUpGap 넘게 멀어지면 빨리 따라붙음
      const fast = this.player.moving || dist > desired + e.catchUpGap;
      const speed = e.baseSpeed * (fast ? e.catchUpMultiplier : 1);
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
        const step = m.orbitSpeed * dt * dir;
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
        if (!a.alive || !b.alive) continue;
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
    // 적은 플레이어 몸과 겹칠 수 없음 (돌진 중에는 통과)
    if (this.dash) return;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.x - this.player.x;
      const dy = enemy.y - this.player.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const min = this.player.radius + enemy.radius;
      if (dist < min) {
        enemy.x = this.player.x + (dx / dist) * min;
        enemy.y = this.player.y + (dy / dist) * min;
      }
    }
  }

  /** 적이 플레이어와 두려는 거리: 움직임 패턴이 있으면 distanceEvery초마다 distances를 차례로, 없으면 stopDistance */
  desiredDistance(enemy: SimEnemy): number {
    const m = enemy.movement;
    if (!m || m.distances.length === 0) return enemy.stopDistance;
    return m.distances[Math.floor(this.time / m.distanceEvery) % m.distances.length]!;
  }

  private respawn(): void {
    for (const enemy of this.enemies) {
      if (!enemy.alive && this.time >= enemy.respawnAt) {
        enemy.alive = true;
        enemy.hp = enemy.maxHp;
      }
    }
  }

  addEffect(effect: Effect): void {
    this.effects.push(effect);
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

  dealDamage(enemy: SimEnemy, amount: number, source: string, meta?: DamageMeta, emphasis?: number, bonus?: boolean): void {
    if (!enemy.alive || amount <= 0) return;
    enemy.hp -= amount;
    this.pendingDamage.push({ time: this.time, enemyId: enemy.id, x: enemy.x, y: enemy.y, amount, source, meta, ...(emphasis ? { emphasis } : {}), ...(bonus ? { bonus } : {}) });
    this.damageLog.push({ time: this.time, amount, boss: enemy.kind === 'boss' });
    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.respawnAt = this.time + this.config.respawnDelay;
    }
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
