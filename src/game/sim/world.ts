import type { SandboxConfig, SandboxMode } from './config';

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
  x: number;
  y: number;
  radius: number;
  /** 플레이어와 이 거리까지 다가와 멈춤 */
  stopDistance: number;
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
}

export interface DamageMeta {
  skillId: string;
  castId: number;
  pulseId: number;
}

/** 그리기용 도형 */
export type Visual =
  | { shape: 'circle'; x: number; y: number; radius: number; color: string; alpha: number; outline?: boolean }
  | { shape: 'cone'; x: number; y: number; radius: number; angle: number; spread: number; color: string; alpha: number }
  | { shape: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; color: string; alpha: number };

/** 시간에 따라 진행되는 효과 (투사체, 장판, 분신, 예약된 타격 등) */
export interface Effect {
  done: boolean;
  update(dt: number, world: World): void;
  visuals(world: World): Visual[];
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
    return [{ ...this.visual, alpha: this.visual.alpha * (1 - this.age / this.ttl) }];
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
  /** facing: 바라보는 방향(라디안, 마지막 이동 방향). 처음엔 적이 나타나는 오른쪽 */
  player: Vec & { radius: number; moving: boolean; facing: number };
  /** 적 이동 켜기/끄기 */
  enemyMovement = true;
  mode: SandboxMode;
  private nextEnemyId = 1;
  private nextId = 1;
  /** 화면이 가져갈 새 피해 이벤트 */
  private pendingDamage: DamageEvent[] = [];
  /** DPS 측정용 기록 */
  private damageLog: { time: number; amount: number }[] = [];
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
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
          radius: g.radius,
          stopDistance: g.stopDistance,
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

  private movePlayer(dt: number, input: PlayerInput): void {
    const len = Math.hypot(input.moveX, input.moveY);
    this.player.moving = len > 0;
    if (len === 0) return;
    this.player.facing = Math.atan2(input.moveY, input.moveX);
    const { speed, radius } = this.config.player;
    this.player.x = clamp(this.player.x + (input.moveX / len) * speed * dt, radius, this.config.arena.width - radius);
    this.player.y = clamp(this.player.y + (input.moveY / len) * speed * dt, radius, this.config.arena.height - radius);
  }

  private moveEnemies(dt: number): void {
    if (!this.enemyMovement) return;
    const e = this.config.enemy;
    // 플레이어가 이동 중이면 더 빨리 따라붙음
    const speed = e.baseSpeed * (this.player.moving ? e.catchUpMultiplier : 1);
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = this.player.x - enemy.x;
      const dy = this.player.y - enemy.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      if (dist > enemy.stopDistance) {
        // 원하는 거리까지 다가옴
        const step = Math.min(speed * dt, dist - enemy.stopDistance);
        enemy.x += (dx / dist) * step;
        enemy.y += (dy / dist) * step;
      } else if (dist < enemy.stopDistance * e.keepDistanceBand) {
        // 원하는 거리보다 너무 가까우면 물러남 (원거리 적이 거리를 벌리는 동작)
        const step = Math.min(speed * dt, enemy.stopDistance - dist);
        enemy.x -= (dx / dist) * step;
        enemy.y -= (dy / dist) * step;
      }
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
    // 적은 플레이어 몸과 겹칠 수 없음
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

  /** 시전 번호, 피해 묶음 번호 발급 */
  newId(): number {
    return this.nextId++;
  }

  dealDamage(enemy: SimEnemy, amount: number, source: string, meta?: DamageMeta): void {
    if (!enemy.alive || amount <= 0) return;
    enemy.hp -= amount;
    this.pendingDamage.push({ time: this.time, enemyId: enemy.id, x: enemy.x, y: enemy.y, amount, source, meta });
    this.damageLog.push({ time: this.time, amount });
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
  measuredDps(): number {
    const span = Math.min(this.config.dpsWindow, this.time - this.meterStart);
    if (span <= 0) return 0;
    const from = this.time - span;
    let sum = 0;
    for (const d of this.damageLog) if (d.time >= from) sum += d.amount;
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
