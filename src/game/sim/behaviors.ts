import { FUSION_HYBRID_TYPES } from '../../core/combat/behaviors';
import type { BehaviorType } from '../../core/data/types';
import { performAreaHit, type AreaHit, type CastContext } from './cast';
import { DelayedAction, type Effect, type SimEnemy, type Vec, type Visual } from './world';

/**
 * 형태 변화의 실제 전투 동작 (core/combat/behaviors.ts의 DPS 기대값과 짝).
 * 각 컴포넌트는 시전의 훅에만 끼어들고, 스킬 코드를 직접 알지 않습니다.
 * 다수기 규칙에 따라 자리에 남는 장판이나 모양 판정 없이, 대상(사거리 안의 적, 이번 시전에 맞은 적)에게 직접 꽂힙니다.
 */

/** 관통 난무: 베기마다 번쩍임을 돌리는 각도(라디안). 황금각이라 연달아 베어도 같은 각도가 겹치지 않음 */
const RUSH_ANGLE_STEP = 2.4;

export interface DeliveryEnd extends Vec {
  /** 투사체/돌진이었다면 출발점 */
  from?: Vec;
}

export interface RuntimeBehavior {
  /** 타격 1회가 맞히는 최대 적 수 수정 (시전 시작 전) */
  targetCount?(ctx: CastContext, p: Record<string, number>, count: number): number;
  /** 투사체 스킬: 대상마다 하나씩 쏜 뒤 더 쏠 투사체 (적이 모자랄 때 남는 갈래). scale은 피해 배율 */
  extraLaunches?(ctx: CastContext, p: Record<string, number>, targets: readonly SimEnemy[]): { target: SimEnemy; scale: number }[];
  /** 시전 시작 */
  onStart?(ctx: CastContext, p: Record<string, number>): void;
  /** 돌진 경로가 정해진 직후 (돌진 스킬만) */
  onDashStart?(ctx: CastContext, p: Record<string, number>): void;
  /** 타격 1회의 대상과 피해 수정 */
  modifyAreaHit?(ctx: CastContext, p: Record<string, number>, hit: AreaHit): void;
  /** 주 투사체가 적에게 맞았을 때. credit: 이 투사체가 준 피해로 기록 (회귀 잔상이 다시 벰) */
  onPrimaryHit?(ctx: CastContext, p: Record<string, number>, target: SimEnemy, credit: (amount: number) => void): void;
  /** 투사체(갈래) 하나가 끝났을 때. dealtByEnemy: 그 갈래가 적마다 준 직접 피해 */
  onProjectileEnd?(ctx: CastContext, p: Record<string, number>, end: DeliveryEnd, dealtByEnemy: ReadonlyMap<number, number>): void;
  /** 주 동작(주 투사체, 마지막 회전/베기)이 끝난 위치 */
  onDeliveryEnd?(ctx: CastContext, p: Record<string, number>, end: DeliveryEnd): void;
  /** 이 시전의 모든 하위 효과(분신 등)가 끝났을 때 */
  onComplete?(ctx: CastContext, p: Record<string, number>): void;
  /** 이 시전의 피해(융합 혼종 제외)로 적이 쓰러졌을 때 */
  onKill?(ctx: CastContext, p: Record<string, number>, enemy: SimEnemy): void;
}

const color = (ctx: CastContext, key: string) => ctx.config.colors[key] ?? '#ffffff';

/**
 * 연발 검기 (2026-12-05, 회귀 잔상 대체): 캐릭터에서 대상에게 날아가는 추가 검기 한 발. 닿는 순간 damage를 넣음.
 * 대상이 먼저 쓰러지면 마지막 위치까지 날아가 사라짐. 출발 각도는 조금씩 벌려(spread) 여러 발이 부채꼴로 보이게
 */
class VolleyBlade implements Effect {
  done = false;
  private x: number;
  private y: number;
  private age = 0;
  private heading: number;
  private tx: number;
  private ty: number;
  constructor(
    private readonly ctx: CastContext,
    start: Vec,
    private readonly target: SimEnemy,
    private readonly speed: number,
    private readonly radius: number,
    private readonly damage: number,
    private readonly pulse: number,
    spread: number,
    /** 피해 출처·그림 키 (융합 혼종이 다른 그림으로 같은 날아가는 칼날을 씀) */
    private readonly source = 'return_strike',
    private readonly key = 'return_strike',
    /** 날아가기 전에 캐릭터 둘레를 hold초 동안 돎 (궤도 비검, 융합) */
    private readonly orbit?: { hold: number; angle: number; radius: number },
    /** 피해 숫자 크기 배율 (융합 혼종) */
    private readonly emphasis?: number,
  ) {
    this.x = start.x;
    this.y = start.y;
    this.tx = target.x;
    this.ty = target.y;
    this.heading = Math.atan2(this.ty - this.y, this.tx - this.x) + spread;
  }
  update(dt: number): void {
    this.age += dt;
    if (this.target.alive) {
      this.tx = this.target.x;
      this.ty = this.target.y;
    }
    // 궤도 비검: 날아가기 전에는 캐릭터 둘레를 돎 (다 돌면 그 자리에서 대상 쪽으로 출발)
    const o = this.orbit;
    if (o && this.age < o.hold) {
      const pl = this.ctx.world.player;
      const a = o.angle + this.age * ORBIT_SPIN;
      this.x = pl.x + Math.cos(a) * o.radius;
      this.y = pl.y + Math.sin(a) * o.radius;
      this.heading = a + Math.PI / 2;
      return;
    }
    const flight = this.age - (o?.hold ?? 0);
    // 유도: 처음엔 벌어진 각도로 나가 대상 쪽으로 휘어 들어가고, VOLLEY_CURVE초 뒤에는 곧장 대상에게
    // (돌 수 있는 빠르기에 한계가 있으면 대상 둘레를 끝없이 맴돌 수 있었음: 2026-12-07 플레이 피드백 '제자리서 빙글빙글 도는 투사체')
    const want = Math.atan2(this.ty - this.y, this.tx - this.x);
    if (flight >= VOLLEY_CURVE) this.heading = want;
    else {
      let d = want - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * Math.min(1, dt * VOLLEY_TURN);
    }
    const step = this.speed * dt;
    const dist = Math.hypot(this.tx - this.x, this.ty - this.y);
    // 안전장치: VOLLEY_MAX_AGE초가 지나면 그 자리에서 끝 (피해는 대상이 살아 있으면 넣음)
    if (dist <= Math.max(step, this.target.radius) || flight >= VOLLEY_MAX_AGE) {
      this.done = true;
      if (this.damage > 0 && this.target.alive) this.ctx.deal(this.target, this.damage, this.source, this.pulse, false, this.emphasis);
      return;
    }
    this.x += Math.cos(this.heading) * step;
    this.y += Math.sin(this.heading) * step;
  }
  visuals(): Visual[] {
    return [{ shape: 'circle', x: this.x, y: this.y, radius: this.radius, color: color(this.ctx, this.key), alpha: 0.9, angle: this.heading, key: this.key, age: this.age, playerBody: 1 }];
  }
}
/** 연발 검기가 대상 쪽으로 휘어 드는 빠르기 (1/초) */
const VOLLEY_TURN = 10;
/** 연발 검기가 휘어 드는 시간(초): 그 뒤에는 곧장 대상에게 */
const VOLLEY_CURVE = 0.2;
/** 연발 검기가 남아 있을 수 있는 최대 시간(초, 안전장치) */
const VOLLEY_MAX_AGE = 2;
/** 연발 검기는 본 검기와 거의 같이 도착 (벌어졌다 휘어 드는 만큼 조금 빠르게) */
const VOLLEY_SPEED = 1.1;

/**
 * 다수기 형태 변화 공통: 타격 1회가 사거리 안 적 targets마리에게, 피해 배율 damageRatio로.
 * 적이 모자라 남는 타격은 이미 맞은 적에게 차례로 overflow 비율만큼 다시 꽂힘
 */
const multiTargets = (key: string, impact = true): RuntimeBehavior => ({
  targetCount: (_ctx, p, count) => Math.max(count, Math.round(p.targets ?? count)),
  modifyAreaHit(ctx, p, hit) {
    hit.damage *= p.damageRatio ?? 1;
    const left = Math.round(p.targets ?? 0) - hit.targets.length;
    if (hit.targets.length > 0 && (p.overflow ?? 0) > 0) {
      for (let i = 0; i < left; i++) hit.bonus.push({ enemy: hit.targets[i % hit.targets.length]!, damage: hit.damage * (p.overflow ?? 0) });
    }
    if (impact) for (const e of hit.targets) ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 1.3, color: color(ctx, key), alpha: 0.7, key }, 0.2);
  },
});

/**
 * 융합 혼종이 시전 사이에 모아 두는 피해 (월드마다): 발도는 시전 FUSION_IAIDO_EVERY번마다 한 방, 천공은 같은 적을 FUSION_MARKS번 맞히면 폭쇄.
 * marksShown: 천공 표식을 적 몸 위에 그리는 효과가 이미 떠 있는지
 */
const fusionBanks = new WeakMap<object, { casts: number; bank: number; marks: Map<number, { hits: number; bank: number }>; marksShown: boolean }>();
function fusionBank(world: object) {
  let b = fusionBanks.get(world);
  if (!b) {
    b = { casts: 0, bank: 0, marks: new Map(), marksShown: false };
    fusionBanks.set(world, b);
  }
  return b;
}
const FUSION_IAIDO_EVERY = 4;
const FUSION_MARKS = 5;
/** 혼종 피해 숫자 크기 (주력 숫자와 구분), 모았다 터뜨리는 한 방(발도·천공)은 더 크게 */
const FUSION_EMPHASIS = 1.3;
const FUSION_BURST_EMPHASIS = 2.1;
/** 도탄 검기: 빠르기(px/초), 크기, 다음 적을 찾는 거리, 같은 적만 남으면 튕겨 나갔다 돌아오는 거리, 안전장치 시간(초) */
const RICOCHET_SPEED = 640;
const RICOCHET_RADIUS = 24;
const RICOCHET_REACH = 280;
const RICOCHET_BOUNCE = 80;
const RICOCHET_MAX_AGE = 4;
/** 칼바람 소용돌이: 반지름(px, 축척 범위 배율을 곱함), 지속(초), 타격 수, 한 바퀴 그림 시간(초) */
const VORTEX_RADIUS = 125;
const VORTEX_TIME = 1.2;
const VORTEX_TICKS = 4;
const VORTEX_CYCLE = 0.4;
/** 섬광 분신 질주: 빠르기(px/초), 마지막 적 너머로 지나가는 거리(px), 꼬리 길이(초) */
const PHANTOM_SPEED = 900;
const PHANTOM_OVERSHOOT = 60;
const PHANTOM_TRAIL = 0.12;
/** 궤도 비검: 캐릭터 둘레를 도는 반지름(px)·시간(초)·회전 빠르기(라디안/초), 날아가는 빠르기·크기 */
const ORBIT_HOLD_RADIUS = 40;
const ORBIT_HOLD = 0.3;
const ORBIT_SPIN = 9;
const ORBIT_BLADE_SPEED = 600;
const ORBIT_BLADE_RADIUS = 18;
/** 잔영 베기: 시전이 끝나고 잔영이 나타나기까지(초), 잔영이 보이는 시간(초) */
const ECHO_DELAY = 0.15;
const ECHO_TIME = 0.32;

/** 이 시전의 직접 피해 합, 맞은 적(살아 있는 것)을 피해 큰 순으로 */
function castHits(ctx: CastContext): { total: number; hit: { e: SimEnemy; dmg: number }[] } {
  let total = 0;
  const hit: { e: SimEnemy; dmg: number }[] = [];
  for (const [id, dmg] of ctx.directByEnemy) {
    total += dmg;
    const e = ctx.world.enemies.find((x) => x.id === id && x.alive);
    if (e) hit.push({ e, dmg });
  }
  hit.sort((a, b) => b.dmg - a.dmg);
  return { total, hit };
}

/** from에서 가까운 살아 있는 적 (사거리 안, exclude 제외) */
function nearestFrom(ctx: CastContext, from: Vec, n: number, exclude: ReadonlySet<number> = new Set()): SimEnemy[] {
  const pl = ctx.world.player;
  return ctx.world
    .aliveEnemies()
    .filter((e) => !exclude.has(e.id) && Math.hypot(e.x - pl.x, e.y - pl.y) <= ctx.range + e.radius)
    .sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))
    .slice(0, n);
}

/**
 * 도탄 검기 (검기 융합): 캐릭터에서 큰 검기 하나가 날아가 적에서 적으로 hops번 튕김 (튕길 때마다 피해 per).
 * 다른 적이 없으면 옆으로 튕겨 나갔다 같은 적에게 돌아옴. 대상이 쓰러지면 가까운 적으로, 아무도 없으면 남은 피해는 잃음
 */
class RicochetWave implements Effect {
  done = false;
  private x: number;
  private y: number;
  private heading = 0;
  private age = 0;
  private hop = 0;
  private bounce: Vec | null = null;
  private readonly visited = new Set<number>();
  constructor(
    private readonly ctx: CastContext,
    private target: SimEnemy,
    private readonly hops: number,
    private readonly per: number,
    private readonly pulse: number,
  ) {
    this.x = ctx.world.player.x;
    this.y = ctx.world.player.y;
  }
  private nextTarget(): SimEnemy | undefined {
    const alive = this.ctx.world.aliveEnemies();
    const from = { x: this.x, y: this.y };
    const near = (list: SimEnemy[]) => list.sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0];
    return near(alive.filter((e) => !this.visited.has(e.id) && Math.hypot(e.x - from.x, e.y - from.y) <= RICOCHET_REACH)) ?? near(alive.filter((e) => Math.hypot(e.x - from.x, e.y - from.y) <= RICOCHET_REACH));
  }
  update(dt: number): void {
    this.age += dt;
    if (!this.target.alive) {
      const t = this.nextTarget();
      if (!t) {
        this.done = true;
        return;
      }
      this.target = t;
    }
    // 안전장치: 남은 튕김 피해를 지금 대상에게 한꺼번에
    if (this.age >= RICOCHET_MAX_AGE) {
      this.ctx.deal(this.target, this.per * (this.hops - this.hop), 'fusion', this.pulse, false, FUSION_EMPHASIS);
      this.done = true;
      return;
    }
    const goal = this.bounce ?? this.target;
    const dx = goal.x - this.x;
    const dy = goal.y - this.y;
    const dist = Math.hypot(dx, dy);
    const step = RICOCHET_SPEED * dt;
    this.heading = Math.atan2(dy, dx);
    const reach = this.bounce ? step : Math.max(step, this.target.radius);
    if (dist > reach) {
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
      return;
    }
    if (this.bounce) {
      this.bounce = null;
      return;
    }
    // 적중: 피해, 착탄 그림, 다음 적으로 (없으면 옆으로 튕겨 나갔다 돌아옴)
    const e = this.target;
    this.ctx.deal(e, this.per, 'fusion', this.pulse, false, FUSION_EMPHASIS);
    this.ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 1.9, angle: this.heading, color: color(this.ctx, 'skill_sword_wave'), alpha: 1, key: 'skill_sword_wave_impact', body: { enemyId: e.id, lift: 1 } }, 0.3);
    this.visited.add(e.id);
    this.hop++;
    if (this.hop >= this.hops) {
      this.done = true;
      return;
    }
    const next = this.nextTarget() ?? e;
    if (next.id === e.id) {
      const a = this.heading + Math.PI * 0.75 * (this.hop % 2 ? 1 : -1);
      this.bounce = { x: e.x + Math.cos(a) * RICOCHET_BOUNCE, y: e.y + Math.sin(a) * RICOCHET_BOUNCE };
    }
    this.target = next;
  }
  visuals(): Visual[] {
    return [{ shape: 'circle', x: this.x, y: this.y, radius: RICOCHET_RADIUS, color: color(this.ctx, 'skill_sword_wave'), alpha: 1, angle: this.heading, key: 'skill_sword_wave', age: this.age, playerBody: 1 }];
  }
}

/** 칼바람 소용돌이 (회오리 융합): 캐릭터를 따라다니는 큰 회오리가 VORTEX_TIME초 동안 VORTEX_TICKS번 둘레의 적(최대 n)을 벰 */
class FusionVortex implements Effect {
  done = false;
  private age = 0;
  private ticks = 0;
  constructor(
    private readonly ctx: CastContext,
    private readonly radius: number,
    private readonly n: number,
    private readonly perTick: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    const due = Math.min(VORTEX_TICKS, Math.floor((this.age / VORTEX_TIME) * VORTEX_TICKS + 0.5));
    while (this.ticks < due) {
      this.ticks++;
      const pl = this.ctx.world.player;
      const targets = this.ctx.world
        .aliveEnemies()
        .filter((e) => Math.hypot(e.x - pl.x, e.y - pl.y) <= this.radius + e.radius)
        .sort((a, b) => Math.hypot(a.x - pl.x, a.y - pl.y) - Math.hypot(b.x - pl.x, b.y - pl.y))
        .slice(0, this.n);
      if (targets.length === 0) continue;
      const pulse = this.ctx.newPulse();
      for (const e of targets) {
        this.ctx.deal(e, this.perTick / targets.length, 'fusion', pulse, false, FUSION_EMPHASIS);
        this.ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 1.5, angle: Math.atan2(e.y - pl.y, e.x - pl.x), color: color(this.ctx, 'gale'), alpha: 0.9, key: 'gale', body: { enemyId: e.id, lift: 1 } }, 0.22);
      }
    }
    if (this.age >= VORTEX_TIME) this.done = true;
  }
  visuals(): Visual[] {
    const pl = this.ctx.world.player;
    const fade = Math.min(1, (VORTEX_TIME - this.age) / 0.25);
    return [{ shape: 'circle', x: pl.x, y: pl.y, radius: this.radius, color: color(this.ctx, 'skill_whirlwind'), alpha: 0.85 * fade, angle: this.age * 12, key: 'skill_whirlwind', t: (this.age % VORTEX_CYCLE) / VORTEX_CYCLE, age: this.age, playerBody: 0.5 }];
  }
}

/** 섬광 분신 질주 (섬광 돌진 융합): 캐릭터 분신이 적들을 차례로 꿰뚫고 지나감 (지나는 적마다 per) */
class PhantomRun implements Effect {
  done = false;
  private age = 0;
  private x: number;
  private y: number;
  private heading = 0;
  private leg = 0;
  private readonly path: { x: number; y: number; enemy?: SimEnemy }[];
  private readonly trail: { x: number; y: number; at: number }[] = [];
  constructor(
    private readonly ctx: CastContext,
    targets: SimEnemy[],
    private readonly per: number,
    private readonly pulse: number,
  ) {
    const pl = ctx.world.player;
    this.x = pl.x;
    this.y = pl.y;
    this.path = targets.map((e) => ({ x: e.x, y: e.y, enemy: e }));
    const last = targets[targets.length - 1]!;
    const prev = targets.length > 1 ? targets[targets.length - 2]! : pl;
    const a = Math.atan2(last.y - prev.y, last.x - prev.x);
    this.path.push({ x: last.x + Math.cos(a) * (last.radius + PHANTOM_OVERSHOOT), y: last.y + Math.sin(a) * (last.radius + PHANTOM_OVERSHOOT) });
  }
  update(dt: number): void {
    this.age += dt;
    let step = PHANTOM_SPEED * dt;
    while (step > 0 && this.leg < this.path.length) {
      const goal = this.path[this.leg]!;
      // 살아 있는 적은 움직인 자리로 따라감
      if (goal.enemy?.alive) {
        goal.x = goal.enemy.x;
        goal.y = goal.enemy.y;
      }
      const dx = goal.x - this.x;
      const dy = goal.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0) this.heading = Math.atan2(dy, dx);
      if (dist > step) {
        this.x += (dx / dist) * step;
        this.y += (dy / dist) * step;
        step = 0;
        break;
      }
      this.x = goal.x;
      this.y = goal.y;
      step -= dist;
      this.leg++;
      const e = goal.enemy;
      if (e?.alive) {
        this.ctx.deal(e, this.per, 'fusion', this.pulse, false, FUSION_EMPHASIS);
        this.ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 1.8, angle: this.heading, color: color(this.ctx, 'rush'), alpha: 1, key: 'rush', body: { enemyId: e.id, lift: 1 } }, 0.25);
      }
    }
    this.trail.push({ x: this.x, y: this.y, at: this.age });
    while (this.trail.length > 1 && this.age - this.trail[0]!.at > PHANTOM_TRAIL) this.trail.shift();
    if (this.leg >= this.path.length) this.done = true;
  }
  visuals(): Visual[] {
    const tail = this.trail[0] ?? { x: this.x, y: this.y };
    return [
      { shape: 'line', x1: tail.x, y1: tail.y, x2: this.x, y2: this.y, width: 10, color: color(this.ctx, 'chain'), alpha: 0.9, key: 'chain_streak', playerBody: 0.6 },
      { shape: 'circle', x: this.x, y: this.y, radius: 1, angle: this.heading, color: '#ffffff', alpha: 0.9, t: (this.age % 0.3) / 0.3, ghost: { ultId: 'ult_dash_a', motion: 'dash' } },
    ];
  }
}

/** 천공 표식 (천공 융합): 표식이 쌓인 적의 몸 위에 표식을 그림 (쌓일수록 크고 진하게). 표식이 모두 없어지면 사라짐 */
class FusionMarks implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly ctx: CastContext,
    private readonly bank: ReturnType<typeof fusionBank>,
  ) {}
  update(dt: number): void {
    this.age += dt;
    for (const [id] of this.bank.marks) if (!this.ctx.world.enemies.some((e) => e.id === id && e.alive)) this.bank.marks.delete(id);
    if (this.bank.marks.size === 0) {
      this.done = true;
      this.bank.marksShown = false;
    }
  }
  visuals(): Visual[] {
    const out: Visual[] = [];
    for (const [id, m] of this.bank.marks) {
      const e = this.ctx.world.enemies.find((x) => x.id === id && x.alive);
      if (!e) continue;
      const k = m.hits / FUSION_MARKS;
      out.push({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * (0.9 + 0.9 * k), angle: this.age * 2, color: color(this.ctx, 'mark'), alpha: 0.35 + 0.6 * k, key: 'mark', age: this.age, t: (this.age % 0.6) / 0.6, body: { enemyId: e.id, lift: 1 } });
    }
    return out;
  }
}

/**
 * 융합 혼종 7종 (2026-12-08 설계안 최소판, 같은 날 '체감이 미미함' 피드백으로 다시 만듦): 상대 스킬이 주력 시전에 섞임.
 * 모두 시전이 끝나면(하위 효과까지) 그 시전의 직접 피해 × damageRatio만큼을 상대 스킬의 방식(때·대상·그림)으로 넣음.
 * 상대마다 동작이 확실히 다르게: 도탄(검기), 따라다니는 소용돌이(회오리), 충전 뒤 한 방(발도), 분신 질주(섬광 돌진), 보이는 표식 폭쇄(천공),
 * 궤도에서 사출(부유검), 잔영 분신(기본 베기). 혼종 피해 숫자는 크게(FUSION_EMPHASIS). 발도·천공은 모아 두었다가 한꺼번에
 * (평균은 이론과 같고, 천공은 적이 먼저 쓰러지면 모은 피해를 잃음 = 방화벽 강세)
 */
/** 이중 융합: 혼종 피해가 다 들어오기를 기다리는 최대 시간(초, 안전장치) */
const CHAIN_MAX_WAIT = 5;

/**
 * 이중 융합 (2026-12-08, 업로드 판 7개): 시전이 끝난 뒤 그 시전의 다른 혼종(하위 효과)이 모두 끝나면,
 * 그 혼종들이 적마다 준 피해(fusionByEnemy)를 '시전 직접 피해'처럼 넘겨 이중 칸 혼종을 한 번 발동 (혼종 위에 혼종).
 * 이중 칸 혼종은 그 피해 × chainRatio를 자기 방식(때·대상·그림)으로 넣음. 이론 = 주력 직접 피해 × 끼운 혼종 몫 합 × ratio
 */
class FusionChain implements Effect {
  done = false;
  visuals(): Visual[] {
    return [];
  }
  private age = 0;
  constructor(
    private readonly ctx: CastContext,
    private readonly self: Effect | null,
    private readonly fire: () => void,
  ) {}
  update(dt: number): void {
    this.age += dt;
    const waiting = !this.ctx.completed || this.ctx.children.some((c) => c !== this.self && !c.done);
    if (waiting && this.age < CHAIN_MAX_WAIT) return;
    this.done = true;
    this.fire();
  }
}

const FUSION_RUNTIME: Partial<Record<BehaviorType, RuntimeBehavior>> = {
  // 검기: 큰 검기가 적에서 적으로 튕김 (무리 강세)
  fusion_wave: {
    onComplete(ctx, p) {
      const { total, hit } = castHits(ctx);
      const hops = Math.max(1, Math.round(p.targets ?? 1));
      if (!(total > 0) || hit.length === 0) return;
      ctx.spawn(new RicochetWave(ctx, hit[0]!.e, hops, (total * (p.damageRatio ?? 0)) / hops, ctx.newPulse()));
    },
  },
  // 회오리: 캐릭터를 따라다니는 칼바람 소용돌이가 둘레의 적을 여러 번 벰 (무리 강세)
  fusion_whirl: {
    onComplete(ctx, p) {
      const { total } = castHits(ctx);
      if (!(total > 0)) return;
      ctx.spawn(new FusionVortex(ctx, VORTEX_RADIUS * ctx.areaScale, Math.max(1, Math.round(p.targets ?? 1)), (total * (p.damageRatio ?? 0)) / VORTEX_TICKS));
    },
  },
  // 발도: 시전마다 금빛 기운이 모이고(커짐), 몇 번마다 가장 강한 적에게 모아 둔 일섬 한 방 (방화벽 강세)
  fusion_iaido: {
    onComplete(ctx, p) {
      const b = fusionBank(ctx.world);
      b.bank += castHits(ctx).total * (p.damageRatio ?? 0);
      b.casts++;
      const pl = ctx.world.player;
      const charge = b.casts % FUSION_IAIDO_EVERY;
      if (charge !== 0 || !(b.bank > 0)) {
        // 충전 중: 캐릭터 둘레에 금빛 기운 (모일수록 큼)
        ctx.flash({ shape: 'circle', x: pl.x, y: pl.y, radius: 22 + 14 * charge, color: color(ctx, 'skill_iaido'), alpha: 0.5 + 0.15 * charge, key: 'cast_iaido', playerBody: 1 }, 0.6);
        return;
      }
      const target = ctx.world
        .aliveEnemies()
        .filter((e) => Math.hypot(e.x - pl.x, e.y - pl.y) <= ctx.range + e.radius)
        .sort((a, c) => c.hp - a.hp)[0];
      if (!target) return;
      const ang = Math.atan2(target.y - pl.y, target.x - pl.x);
      ctx.flash({ shape: 'circle', x: pl.x, y: pl.y, radius: 80, angle: ang, color: color(ctx, 'skill_iaido'), alpha: 1, key: 'skill_iaido_swing', playerBody: 1 }, 0.35);
      ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 3.4, angle: ang, color: color(ctx, 'cross_slash'), alpha: 1, key: 'cross_slash', body: { enemyId: target.id, lift: 1 } }, 0.45);
      ctx.deal(target, b.bank, 'fusion', ctx.newPulse(), false, FUSION_BURST_EMPHASIS);
      b.bank = 0;
    },
  },
  // 섬광 돌진: 캐릭터 분신이 가까운 적들을 차례로 꿰뚫고 지나감
  fusion_dash: {
    onComplete(ctx, p) {
      const { total } = castHits(ctx);
      if (!(total > 0)) return;
      const pl = ctx.world.player;
      // 가까운 적부터 차례로 (다음 적은 지금 적에서 가장 가까운 적)
      const pool = nearestFrom(ctx, pl, Number.POSITIVE_INFINITY);
      const n = Math.min(pool.length, Math.max(1, Math.round(p.targets ?? 1)));
      if (n === 0) return;
      const order: SimEnemy[] = [];
      let from: Vec = pl;
      while (order.length < n) {
        pool.sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y));
        const next = pool.shift()!;
        order.push(next);
        from = next;
      }
      ctx.spawn(new PhantomRun(ctx, order, (total * (p.damageRatio ?? 0)) / n, ctx.newPulse()));
    },
  },
  // 천공: 같은 적을 맞힐 때마다 몸 위에 표식이 쌓이고, FUSION_MARKS개면 모아 둔 피해로 폭쇄 (방화벽 강세)
  fusion_barrage: {
    onComplete(ctx, p) {
      const b = fusionBank(ctx.world);
      for (const [id] of b.marks) if (!ctx.world.enemies.some((e) => e.id === id && e.alive)) b.marks.delete(id);
      for (const [id, dmg] of ctx.directByEnemy) {
        const e = ctx.world.enemies.find((x) => x.id === id && x.alive);
        if (!e) continue;
        const m = b.marks.get(id) ?? { hits: 0, bank: 0 };
        m.hits++;
        m.bank += dmg * (p.damageRatio ?? 0);
        if (m.hits >= FUSION_MARKS) {
          ctx.deal(e, m.bank, 'fusion', ctx.newPulse(), false, FUSION_BURST_EMPHASIS);
          ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 3.4, color: color(ctx, 'finisher'), alpha: 1, key: 'skill_barrage_finish', body: { enemyId: e.id, lift: 1 } }, 0.5);
          b.marks.delete(id);
        } else b.marks.set(id, m);
      }
      if (b.marks.size > 0 && !b.marksShown) {
        b.marksShown = true;
        ctx.world.addEffect(new FusionMarks(ctx, b));
      }
    },
  },
  // 부유검: 비검이 캐릭터 둘레에 나타나 잠깐 돈 뒤 주력이 맞힌 적들에게 사출 (균형)
  fusion_orbit: {
    onComplete(ctx, p) {
      const { total, hit } = castHits(ctx);
      if (!(total > 0) || hit.length === 0) return;
      const n = Math.max(1, Math.round(p.targets ?? 1));
      const pulse = ctx.newPulse();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        ctx.spawn(new VolleyBlade(ctx, ctx.world.player, hit[i % hit.length]!.e, ORBIT_BLADE_SPEED, ORBIT_BLADE_RADIUS, (total * (p.damageRatio ?? 0)) / n, pulse, 0.4, 'fusion', 'orbit_blade', { hold: ORBIT_HOLD, angle: a, radius: ORBIT_HOLD_RADIUS }, FUSION_EMPHASIS));
      }
    },
  },
  // 이중 융합: 이중 칸 혼종(partner = FUSION_HYBRID_TYPES 번호)이 이 시전의 다른 혼종 피해에서 발동
  fusion_chain: {
    onComplete(ctx, p) {
      const type = FUSION_HYBRID_TYPES[Math.round(p.partner ?? -1)];
      const hybrid = type ? FUSION_RUNTIME[type] : undefined;
      if (!hybrid?.onComplete) return;
      const watcher: FusionChain = new FusionChain(ctx, null, () => {
        if (ctx.fusionByEnemy.size === 0) return;
        // 혼종 피해를 직접 피해처럼 넘기는 대리 시전 (나머지는 원래 시전과 같음)
        const proxy = Object.create(ctx) as CastContext;
        Object.defineProperty(proxy, 'directByEnemy', { value: new Map(ctx.fusionByEnemy) });
        hybrid.onComplete!(proxy, { damageRatio: p.chainRatio ?? 0, targets: p.targets ?? 1 });
      });
      ctx.linger(watcher);
    },
  },
  // 기본 베기: 맞은 적마다 잔영 분신이 나타나 한 번 더 벰 (그 적이 받은 피해에 비례, 균형)
  fusion_basic: {
    onComplete(ctx, p) {
      const { total, hit } = castHits(ctx);
      const chosen = hit.slice(0, Math.max(1, Math.round(p.targets ?? 1)));
      const sum = chosen.reduce((a, h) => a + h.dmg, 0);
      if (!(total > 0) || !(sum > 0)) return;
      const amounts = chosen.map((h) => ({ e: h.e, amount: total * (p.damageRatio ?? 0) * (h.dmg / sum) }));
      ctx.spawn(
        new DelayedAction(ECHO_DELAY, () => {
          const pl = ctx.world.player;
          const pulse = ctx.newPulse();
          for (const { e, amount } of amounts) {
            if (!e.alive) continue;
            const ang = Math.atan2(e.y - pl.y, e.x - pl.x);
            // 잔영은 적 바로 앞(캐릭터 쪽)에 나타나 벰
            const gx = e.x - Math.cos(ang) * (e.radius + 14);
            const gy = e.y - Math.sin(ang) * (e.radius + 14);
            ctx.flash({ shape: 'circle', x: gx, y: gy, radius: 1, angle: ang, color: '#ffffff', alpha: 0.9, ghost: { ultId: 'ult_basic_a', motion: 'slash' } }, ECHO_TIME);
            ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 2.6, angle: ang, color: color(ctx, 'combo'), alpha: 1, key: 'skill_basic_attack_swing', body: { enemyId: e.id, lift: 1 } }, 0.28);
            ctx.deal(e, amount, 'fusion', pulse, false, FUSION_EMPHASIS);
          }
        }),
      );
    },
  },
};

export const RUNTIME_BEHAVIORS: Record<BehaviorType, RuntimeBehavior> = {
  spin_chase: {
    // 윤무 회오리: 시전할 때 대상(사거리 안에서 조준 방향에 가장 가까운 적)을 정하고,
    // 회전하는 동안 플레이어가 그 적에게 미끄러지듯 따라붙음(방향키를 누르면 입력이 우선).
    // 매 타격은 적 하나만(대상이 사거리 안이면 대상, 아니면 사거리 안의 첫 대상), 배율만큼 강하게 벰
    onStart(ctx, p) {
      const pl = ctx.world.player;
      ctx.chaseTarget = ctx.selectTargets(pl, 1)[0];
      // 잔상(echo) 재시전은 플레이어를 움직이지 않음
      // chaseSpeed가 0이면 따라붙지 않음 (시전 중에도 캐릭터를 자유롭게 움직임)
      if (ctx.chaseTarget && ctx.options.allowEcho && (p.chaseSpeed ?? 0) > 0) ctx.world.startGlide(ctx.chaseTarget, p.chaseSpeed!, ctx.skill.stats.castTime);
    },
    modifyAreaHit(ctx, p, hit) {
      const o = hit.origin;
      const t = ctx.chaseTarget;
      // 대상은 시전 중 고정(ctx.locked)이라 사거리 밖으로 벗어나도 계속 벰
      const target = t?.alive && (ctx.locked.has(t.id) || Math.hypot(t.x - o.x, t.y - o.y) <= hit.radius + t.radius) ? t : hit.targets[0];
      hit.targets = target ? [target] : [];
      hit.damage *= p.damageRatio ?? 1;
      if (target) ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.4, color: color(ctx, 'spin_chase'), alpha: 0.6, key: 'spin_chase' }, 0.15);
    },
  },
  split: {
    // 유도 분열: 검기가 갈래 수만큼, 사거리 안의 서로 다른 적에게 하나씩 유도되어 날아감
    targetCount: (_ctx, p, count) => Math.max(count, Math.round(p.count ?? count)),
    onStart(ctx, p) {
      ctx.projectileDamageScale = p.damageRatio ?? 1;
    },
    // 적이 갈래 수보다 적으면 남는 갈래가 이미 노린 적에게 차례로 overflow 비율로 날아감
    extraLaunches(_ctx, p, targets) {
      const left = Math.round(p.count ?? 0) - targets.length;
      if (targets.length === 0 || !((p.overflow ?? 0) > 0)) return [];
      return Array.from({ length: Math.max(0, left) }, (_, i) => ({ target: targets[i % targets.length]!, scale: p.overflow! }));
    },
  },
  gale: multiTargets('gale'),
  maelstrom: {
    // 흡인 회오리 (2026-12-09 스킬 정체성): 타격마다 주변 잡몹을 빨아들이고, 회오리 안에 모인 다른 적 수만큼 그 타격이 세짐
    modifyAreaHit(ctx, p, hit) {
      const pl = ctx.world.player;
      // 잔상 분신의 타격은 끌어오지 않음 (본체만)
      if (ctx.options.allowEcho) {
        const pulled = ctx.world.pullEnemies(pl, (p.pullRadius ?? 0) * ctx.areaScale, p.duration ?? 0, p.hold ?? 0, p.distance ?? 0);
        // 연출은 멀리서 끌려오는 적에게만 (눈 피로)
        for (const e of pulled) {
          if (Math.hypot(e.x - pl.x, e.y - pl.y) > ctx.config.effects.gatherFxMinDistance) ctx.flash({ shape: 'line', x1: e.x, y1: e.y, x2: pl.x, y2: pl.y, width: 3, color: color(ctx, 'gather'), alpha: 0.5, key: 'gather_line' }, p.duration ?? 0.3);
        }
      }
      const pack = (p.packRadius ?? 0) * ctx.areaScale;
      const near = ctx.world.aliveEnemies().filter((e) => Math.hypot(e.x - pl.x, e.y - pl.y) <= pack + e.radius).length;
      const m = 1 + (p.perEnemy ?? 0) * Math.min(Math.round(p.cap ?? 0), Math.max(0, near - 1));
      hit.damage *= m;
      for (const b of hit.bonus) b.damage *= m;
    },
  },
  scatter: multiTargets('scatter'),
  // 비검 산개는 비검이 직접 날아가 꽂히는 연출(OrbitBlades.fire)만 씀
  swarm: multiTargets('swarm', false),
  // 검풍: 기본 베기마다 검풍이 사거리 안 여러 적에게 꽂힘
  sweep: multiTargets('sweep'),
  frenzy: {
    // 연타 가속 (2026-12-13 스킬 정체성): 본체 시전이 적을 맞힐 때마다 가속 +1, window초 안에 다시 맞히지 못하면 모두 사라짐.
    // 가속만큼 다음 시전이 빨라짐 (컨트롤러가 world.castHaste로 시전 시간을 줄임). 잔영 재시전은 쌓지 않음
    modifyAreaHit(ctx, p, hit) {
      if (ctx.options.allowEcho && hit.targets.length > 0) ctx.world.rampHaste(ctx.skill.skillId, p.perStack ?? 0, Math.round(p.stacks ?? 0), p.window ?? 0);
    },
  },
  combo: {
    // 연격: 기본 베기가 대상 하나만 베고, 이어서 같은 적에게 짧은 간격으로 추가 베기
    modifyAreaHit(_ctx, _p, hit) {
      hit.targets = hit.targets.slice(0, 1);
    },
    onDeliveryEnd(ctx, p) {
      const hits = Math.round(p.extraHits ?? 0);
      for (let i = 1; i <= hits; i++) {
        ctx.spawn(
          new DelayedAction(i * ctx.config.effects.comboInterval, () => {
            const t = ctx.primaryTarget();
            if (!t) return;
            ctx.deal(t, ctx.castDamage * (p.damageRatio ?? 0), 'combo', ctx.newPulse());
            ctx.flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * 1.4, color: color(ctx, 'combo'), alpha: 0.8, key: 'combo', body: { enemyId: t.id, lift: 1 } }, 0.15);
          }),
        );
      }
    },
  },
  rush: {
    // 관통 난무: 돌진 시작 때 사거리 안의 첫 대상(조준 방향)을 정하고, 돌진이 그 적을 지나는 동안 쉴 새 없이 벰.
    // 돌진 자체의 타격도 그 적 하나만
    onDashStart(ctx, p) {
      const path = ctx.dashPath!;
      const target = ctx.selectTargets(path.from, 1)[0];
      ctx.rushTarget = target;
      if (!target) return;
      const len = Math.hypot(path.delta.x, path.delta.y) || 1;
      // 대상을 지나는 시각 = 경로에서 대상이 있는 위치 비율 × 이동 시간
      const along = ((target.x - path.from.x) * path.delta.x + (target.y - path.from.y) * path.delta.y) / len;
      const pass = path.travel * Math.min(1, Math.max(0, along / len));
      const slashes = Math.round(p.slashes ?? 0);
      const interval = ctx.config.effects.rushInterval;
      ctx.directUntil = Math.max(ctx.directUntil, ctx.world.time + pass + Math.max(0, slashes - 1) * interval);
      for (let i = 0; i < slashes; i++) {
        ctx.spawn(
          new DelayedAction(pass + i * interval, () => {
            if (!target.alive) return;
            ctx.deal(target, ctx.castDamage * (p.damageRatio ?? 0), 'rush', ctx.newPulse());
            // 베기마다 다른 각도로 짧게 번쩍여, 한 적을 여러 번 베는 것이 보이게
            ctx.flash(
              { shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.6, angle: i * RUSH_ANGLE_STEP, color: color(ctx, 'rush'), alpha: 0.9, key: 'rush', body: { enemyId: target.id, lift: 1 } },
              ctx.config.effects.rushSlashTime,
            );
          }),
        );
      }
    },
    modifyAreaHit(ctx, _p, hit) {
      const t = ctx.rushTarget;
      hit.targets = t?.alive ? [t] : hit.targets.slice(0, 1);
    },
  },
  chain: {
    // 연쇄 분신(점멸 연참): 돌진이 끝나면 본체가 반투명한 분신 상태가 되어, 본체가 가장 많이 벤 적과 다른 적을
    // 하나씩 점멸하며 벰. 대상마다 직전 위치에서 대상을 지나 반대편에 나타나며 베고, 끝나면 원래 자리에서 다시 선명해짐
    // (캐릭터 위치는 바뀌지 않음). 벨 다른 적이 없으면 이미 벤 적을 overflow 비율로 다시 벰
    onDeliveryEnd(ctx, p, end) {
      const chains = Math.round(p.chains ?? 0);
      const fx = ctx.config.effects;
      const used = new Set<number>();
      const main = ctx.primaryTarget();
      if (main) used.add(main.id);
      let pos: Vec = { x: end.x, y: end.y };
      ctx.directUntil = Math.max(ctx.directUntil, ctx.world.time + chains * fx.chainInterval);
      if (chains > 0) ctx.world.player.phaseUntil = Math.max(ctx.world.player.phaseUntil, ctx.world.time + chains * fx.chainInterval + fx.blinkTime);
      for (let k = 0; k < chains; k++) {
        ctx.spawn(
          new DelayedAction((k + 1) * fx.chainInterval, () => {
            const fresh = ctx.selectTargets(pos, 1, used)[0];
            const target = fresh ?? ctx.selectTargets(pos, 1)[0];
            if (!target) return;
            used.add(target.id);
            const ratio = (p.damageRatio ?? 0) * (fresh ? 1 : (p.overflow ?? 0));
            ctx.deal(target, ctx.castDamage * ratio, 'chain', ctx.newPulse());
            const ang = Math.atan2(target.y - pos.y, target.x - pos.x);
            const reach = target.radius + fx.blinkOffset;
            const blink = { x: target.x + Math.cos(ang) * reach, y: target.y + Math.sin(ang) * reach };
            // 점멸 궤적(아주 짧게)과 대상 위의 점멸 베기
            ctx.flash({ shape: 'line', x1: pos.x, y1: pos.y, x2: blink.x, y2: blink.y, width: 4, color: color(ctx, 'chain'), alpha: 0.6, key: 'chain_streak' }, fx.blinkTime / 2);
            ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.8, angle: ang, color: color(ctx, 'chain'), alpha: 0.9, key: 'chain', body: { enemyId: target.id, lift: 1 } }, fx.blinkTime);
            pos = blink;
          }),
        );
      }
    },
  },
  multi_slash: {
    // 다중 일섬: 일섬 직후 사거리 안의 적 여러 마리를 동시에 벰. 본 일섬은 대상 하나만, 갈라지는 만큼 mainRatio 배율로 약해짐
    targetCount: () => 1,
    modifyAreaHit(_ctx, p, hit) {
      hit.damage *= p.mainRatio ?? 1;
    },
    onDeliveryEnd(ctx, p, end) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.followUpDelay, () => {
          const pulse = ctx.newPulse();
          const n = Math.round(p.targets ?? 1);
          const targets = ctx.selectTargets(end, n);
          for (const e of targets) {
            ctx.deal(e, ctx.castDamage * (p.damageRatio ?? 0), 'multi_slash', pulse);
            ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 2, color: color(ctx, 'multi_slash'), alpha: 0.8, key: 'multi_slash' }, 0.3);
          }
          // 적이 모자라 남는 동시 베기는 이미 벤 적에게 차례로 overflow 비율로
          for (let i = targets.length; i < n && targets.length > 0 && (p.overflow ?? 0) > 0; i++) {
            ctx.deal(targets[i % targets.length]!, ctx.castDamage * (p.damageRatio ?? 0) * p.overflow!, 'multi_slash', pulse);
          }
        }),
      );
    },
  },
  focus_strike: {
    // 주 투사체가 처음 맞은 적에게 짧은 간격으로 추가 적중. a 방향은 완전한 단일기라 검기 하나만 날아감
    targetCount: () => 1,
    onPrimaryHit(ctx, p, target, credit) {
      const hits = Math.round(p.extraHits ?? 0);
      for (let i = 1; i <= hits; i++) {
        ctx.spawn(
          new DelayedAction(i * ctx.config.effects.focusHitInterval, () => {
            const amount = ctx.castDamage * (p.damageRatio ?? 0);
            if (target.alive) credit(amount);
            ctx.deal(target, amount, 'focus_strike', ctx.newPulse());
            ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.3, color: color(ctx, 'focus_strike'), alpha: 0.6, key: 'focus_strike' }, 0.12);
          }),
        );
      }
    },
  },
  cross_slash: {
    // 가장 많이 맞은 적에게 반대 방향으로 한 번 더 베어 X자. a 방향은 완전한 단일기라 본 일섬도 대상 하나만
    targetCount: () => 1,
    onDeliveryEnd(ctx, p) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.followUpDelay, () => {
          const t = ctx.primaryTarget();
          if (!t) return;
          ctx.deal(t, ctx.castDamage * (p.damageRatio ?? 0), 'cross_slash', ctx.newPulse());
          ctx.flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * 2, color: color(ctx, 'cross_slash'), alpha: 0.9, key: 'cross_slash' }, 0.3);
        }),
      );
    },
  },
  implode: {
    // 가장 많이 맞은 적 안에서 폭발. a 방향은 완전한 단일기라 연격도 대상 하나만
    targetCount: () => 1,
    onDeliveryEnd(ctx, p) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.followUpDelay, () => {
          const t = ctx.primaryTarget();
          if (!t) return;
          ctx.deal(t, ctx.castDamage * (p.damageRatio ?? 0), 'implode', ctx.newPulse());
          ctx.flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * 1.8, color: color(ctx, 'implode'), alpha: 0.7, key: 'implode' }, 0.4);
        }),
      );
    },
  },
  flurry: {
    // 시간이 멈춘 동안, 이번 시전에 맞은 적마다 받은 직접 피해를 잔상 베기로 여러 번 반복
    onDeliveryEnd(ctx, p) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.repeatDelay, (w) => {
          const snapshot = [...ctx.directByEnemy];
          const slashes = Math.round(p.slashes ?? 0);
          for (let s = 0; s < slashes; s++) {
            ctx.spawn(
              new DelayedAction(s * ctx.config.effects.flurryInterval, () => {
                for (const [id, dmg] of snapshot) {
                  const e = w.enemies.find((x) => x.id === id);
                  if (!e?.alive) continue;
                  ctx.deal(e, dmg * (p.damageRatio ?? 0), 'flurry', ctx.newPulse());
                  if (s === 0) ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 2, color: color(ctx, 'flurry'), alpha: 0.9, key: 'flurry' }, slashes * ctx.config.effects.flurryInterval + 0.2);
                }
              }),
            );
          }
        }),
      );
    },
  },
  finisher: {
    // 마지막 찌르기 뒤 맞은 적마다 폭쇄: 이번 시전에 그 적이 받은 직접 피해의 비율
    onDeliveryEnd(ctx, p) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.repeatDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of [...ctx.directByEnemy]) {
            const e = w.enemies.find((x) => x.id === id);
            if (!e?.alive) continue;
            ctx.deal(e, dmg * (p.damageRatio ?? 0), 'finisher', pulse);
            ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * 2, color: color(ctx, 'finisher'), alpha: 0.7, key: 'finisher' }, 0.35);
          }
        }),
      );
    },
  },
  parallel: {
    // 양옆 분신이 나란히 돌진: 본체가 준 직접 피해(난무, 연쇄 분신 포함)를 분신마다 비율만큼 반복.
    // 돌진이 한 대상에 고정되어 있으면(관통 난무) 분신을 띄우지 않고, 같은 피해를 그 적에게 치명 일격 한 번으로 넣음.
    // 본체 직접 타격(관통 난무, 점멸 연참)이 모두 끝난 뒤 parallelDelay에 들어감 (같은 순간의 다른 형태 변화가 끝 시각을 정한 뒤에 계산)
    onDeliveryEnd(ctx, p, end) {
      ctx.spawn(
        new DelayedAction(0, (now) => ctx.spawn(new DelayedAction(Math.max(0, ctx.directUntil - now.time) + ctx.config.effects.parallelDelay, (w) => {
          const from = ctx.dashPath?.from ?? end.from ?? end;
          const dashAng = Math.atan2(end.y - from.y, end.x - from.x);
          const ang = dashAng + Math.PI / 2;
          const clones = Math.round(p.clones ?? 0);
          const focus = ctx.rushTarget;
          if (focus?.alive)
            ctx.flash(
              { shape: 'circle', x: focus.x, y: focus.y, radius: focus.radius * 2.6, angle: dashAng, color: color(ctx, 'parallel'), alpha: 0.95, key: 'parallel_lethal', body: { enemyId: focus.id, lift: 1 } },
              ctx.config.effects.lethalTime,
            );
          for (let k = 0; k < (focus ? 0 : clones); k++) {
            const off = ctx.config.effects.parallelOffset * (k % 2 === 0 ? 1 : -1) * (Math.floor(k / 2) + 1);
            const ox = Math.cos(ang) * off;
            const oy = Math.sin(ang) * off;
            ctx.flash({ shape: 'line', x1: from.x + ox, y1: from.y + oy, x2: end.x + ox, y2: end.y + oy, width: 6, color: color(ctx, 'parallel'), alpha: 0.8, key: 'parallel' }, 0.35);
          }
          const pulse = ctx.newPulse();
          for (const [id, dmg] of [...ctx.directByEnemy]) {
            const e = w.enemies.find((x) => x.id === id);
            if (e?.alive) ctx.deal(e, dmg * (p.damageRatio ?? 0) * clones, 'parallel', pulse);
          }
        }))),
      );
    },
  },
  encircle: {
    // 검진 포위: 비검이 내 주변이 아니라 대상 주변을 둘러싸고 돌며, 타격마다 한 자루씩 찔러 들어가 그 적 하나만 벰.
    // 포위는 대상을 따라다니므로 플레이어는 자유롭게 움직임. 대상은 시전할 때 사거리 안에서 조준 방향에 가장 가까운 적.
    // 대상이 죽으면 포위가 있던 자리에서 가장 가까운 적으로 옮겨 감
    onStart(ctx, p) {
      let locked: SimEnemy | undefined = ctx.selectTargets(ctx.world.player, 1)[0];
      if (!locked) return;
      ctx.extraBlades = p.extraBlades ?? 0;
      ctx.encircleTarget = () => {
        if (locked && !locked.alive) locked = ctx.world.nearestEnemy(locked.x, locked.y);
        return locked;
      };
    },
    modifyAreaHit(ctx, p, hit) {
      const target = ctx.encircleTarget?.() ?? hit.targets[0];
      hit.targets = target ? [target] : [];
      hit.damage *= (p.damageRatio ?? 1) + (p.extraBlades ?? 0) * (p.bladeRatio ?? 0);
      if (target) hit.visual = { shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.3, color: color(ctx, 'encircle'), alpha: 0.85, key: 'encircle', body: { enemyId: target.id, lift: 1 } };
    },
  },
  blade_rain: {
    // 부유검이 끝나면 비검이 맞은 적 위로 떨어지며 폭발: 그 적이 받은 직접 피해의 비율
    onDeliveryEnd(ctx, p) {
      ctx.spawn(
        new DelayedAction(ctx.config.effects.rainDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of [...ctx.directByEnemy]) {
            const e = w.enemies.find((x) => x.id === id);
            if (!e?.alive) continue;
            ctx.deal(e, dmg * (p.damageRatio ?? 0), 'blade_rain', pulse);
            ctx.flash({ shape: 'circle', x: e.x, y: e.y - e.radius, radius: e.radius * 2, color: color(ctx, 'blade_rain'), alpha: 0.9, key: 'blade_rain' }, 0.45);
          }
        }),
      );
    },
  },

  nova: {
    onDeliveryEnd(ctx, p, end) {
      const radius = ctx.config.effects.novaRadius * ctx.areaScale;
      const pulse = ctx.newPulse();
      for (const e of ctx.world.enemiesInCircle(end.x, end.y, radius)) ctx.deal(e, ctx.castDamage * (p.damageRatio ?? 0), 'nova', pulse);
      ctx.flash({ shape: 'circle', x: end.x, y: end.y, radius, color: color(ctx, 'nova'), alpha: 0.5 }, 0.3);
    },
  },

  return_strike: {
    // 연발 검기 (2026-12-05, 예전 회귀 잔상): 시전할 때 본 검기와 함께 추가 검기 blades발이 부채꼴로 나가 주 대상에게 휘어 꽂힘(그림).
    // 피해는 갈래가 끝날 때 그 갈래가 맞힌 적마다 그 갈래가 준 피해(집속 추가분 포함) × damageRatio (이론 피해는 예전과 같음, 코드 ID는 그대로).
    // (예전처럼 갈래가 끝난 뒤 캐릭터에서 다시 쏘면 검기가 한 번 더 오가는 것처럼 보였음)
    onStart(ctx, p) {
      const rt = ctx.def.runtime;
      if (rt.kind !== 'projectile') return;
      const target = ctx.selectTargets(ctx.world.player, 1)[0];
      if (!target) return;
      const blades = Math.max(1, Math.round(p.blades ?? 2));
      const spreadStep = ctx.config.effects.volleySpread;
      for (let i = 0; i < blades; i++) {
        // 가운데(본 검기) 양옆으로 번갈아 벌림
        const side = (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 1);
        ctx.spawn(new VolleyBlade(ctx, ctx.world.player, target, rt.speed * VOLLEY_SPEED, rt.radius, 0, 0, side * spreadStep));
      }
    },
    onProjectileEnd(ctx, p, _end, dealtByEnemy) {
      if (ctx.def.runtime.kind !== 'projectile') return;
      ctx.spawn(
        new DelayedAction(ctx.config.effects.returnDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of dealtByEnemy) {
            const e = w.enemies.find((x) => x.id === id);
            if (e?.alive) ctx.deal(e, dmg * (p.damageRatio ?? 0), 'return_strike', pulse);
          }
        }),
      );
    },
  },

  afterimage: {
    // 회전/부채꼴 스킬에서만 의미가 있음: 분신이 남아 같은 타격(윤무, 칼바람 등 형태 변화 포함)을 반복.
    // 분신은 플레이어를 따라다니며 그때 사거리 안의 적을 벰.
    // 분신은 시전과 함께 나타나 본체 타격마다 바로 뒤따라(cloneLag 간격) 회전 수만큼 같은 타격을 반복
    // (시전이 끝난 뒤에 따로 돌지 않아, 첫 시전부터 이론 DPS에 빨리 도달)
    onStart(ctx, p) {
      const rt = ctx.def.runtime;
      if (rt.kind !== 'arc' && rt.kind !== 'spin') return;
      const spins = Math.round(p.spins ?? 0);
      const hits = Math.max(1, Math.round(ctx.skill.stats.hitCount));
      // 본체 타격 간격 (회전·부채꼴은 시전 시간 동안 타수만큼 나누어 벰, executeCast와 같은 계산)
      const interval = ctx.skill.stats.castTime / hits;
      const lag = ctx.config.effects.cloneLag;
      for (let h = 0; h < hits; h++) {
        for (let s = 1; s <= spins; s++) {
          ctx.spawn(
            new DelayedAction(h * interval + s * lag, (w) => {
              const pos = { x: w.player.x, y: w.player.y };
              performAreaHit(ctx, pos, p.damageRatio ?? 0, 'afterimage');
              if (s === 1) ctx.flash({ shape: 'circle', x: pos.x, y: pos.y, radius: rt.radius * ctx.areaScale, color: color(ctx, 'afterimage'), alpha: 0.4, outline: true, key: 'afterimage_clone' }, interval);
            }),
          );
        }
      }
    },
  },

  mark: {
    // 시전이 완전히 끝나면, 맞은 적마다 이번 시전으로 받은 피해의 일정 비율만큼 폭발
    onComplete(ctx, p) {
      const entries = [...ctx.damageByEnemy];
      if (entries.length === 0) return;
      ctx.linger(
        new DelayedAction(ctx.config.effects.markDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of entries) {
            const enemy: SimEnemy | undefined = w.enemies.find((e) => e.id === id);
            if (!enemy?.alive) continue;
            ctx.deal(enemy, dmg * (p.damageRatio ?? 0), 'mark', pulse);
            ctx.flash({ shape: 'circle', x: enemy.x, y: enemy.y, radius: enemy.radius * 1.6, color: color(ctx, 'mark'), alpha: 0.6, key: 'mark' }, 0.35);
          }
        }),
      );
    },
  },

  duel_mark: {
    // 결투 표식: 시전이 완전히 끝나면 이번 시전에서 피해를 가장 많이 받은 적(주 대상) 하나에게만,
    // 그 적이 받은 피해의 일정 비율만큼 표식 폭발 (검흔 그림을 그대로 씀)
    onComplete(ctx, p) {
      const entries = [...ctx.damageByEnemy];
      if (entries.length === 0) return;
      const mainId = entries.reduce((best, e) => (e[1] > best[1] ? e : best))[0];
      ctx.linger(
        new DelayedAction(ctx.config.effects.markDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of entries) {
            const enemy = w.enemies.find((e) => e.id === id);
            if (!enemy?.alive) continue;
            const main = id === mainId;
            // 주 대상은 표식 폭발, 다른 맞은 적은 파편 (othersRatio)
            ctx.deal(enemy, dmg * (p.damageRatio ?? 0) * (main ? 1 : (p.othersRatio ?? 0)), 'mark', pulse);
            ctx.flash({ shape: 'circle', x: enemy.x, y: enemy.y, radius: enemy.radius * (main ? 2 : 1), color: color(ctx, 'duel_mark'), alpha: main ? 0.9 : 0.5, key: 'duel_mark', body: { enemyId: enemy.id, lift: 1 } }, 0.35);
          }
        }),
      );
    },
  },

  spread: {
    // 번지는 베기: 시전이 완전히 끝나면 맞은 적마다 받은 피해의 일정 비율이 그 적에서 사거리 안 가장 가까운 다른 적에게 번짐.
    // 번질 다른 적이 없으면 같은 적에게 overflow 비율로 다시 꽂힘
    onComplete(ctx, p) {
      const entries = [...ctx.damageByEnemy];
      if (entries.length === 0) return;
      ctx.linger(
        new DelayedAction(ctx.config.effects.markDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of entries) {
            const from = w.enemies.find((e) => e.id === id);
            if (!from?.alive) continue;
            const other = w
              .aliveEnemies()
              .filter((e) => e.id !== id && Math.hypot(e.x - from.x, e.y - from.y) <= ctx.range + e.radius)
              .sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0];
            const amount = dmg * (p.damageRatio ?? 0) * (other ? 1 : (p.overflow ?? 0));
            const target = other ?? from;
            ctx.deal(target, amount, 'mark', pulse);
            if (other) ctx.flash({ shape: 'line', x1: from.x, y1: from.y, x2: other.x, y2: other.y, width: 6, color: color(ctx, 'spread'), alpha: 0.9, key: 'spread' }, 0.25);
            ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.4, color: color(ctx, 'spread'), alpha: 0.6, key: 'spread_hit', body: { enemyId: target.id, lift: 1 } }, 0.25);
          }
        }),
      );
    },
  },

  gather: {
    // 소탕 몰이: 본체 시전 때(잔상·분신 재시전 제외, interval초에 한 번) 주변 잡몹을 캐릭터 쪽으로 끌어와 모음
    onStart(ctx, p) {
      if (!ctx.options.allowEcho) return;
      // 다시 끌어오기까지 최소 간격 (2026-12-05: 연사형은 시전마다 당겨 쉬지 않고 끌려오던 문제)
      if (ctx.world.time < ctx.world.gatherReadyAt) return;
      ctx.world.gatherReadyAt = ctx.world.time + (p.interval ?? 0);
      const pl = ctx.world.player;
      const pulled = ctx.world.pullEnemies(pl, p.radius ?? 0, p.duration ?? 0, p.hold ?? 0, p.distance ?? 0);
      // 연출은 멀리서 끌려오는 적에게만 (곁에 있던 적까지 매 시전 그리면 번쩍임이 심함, 끌어오기 자체는 그대로)
      const far = pulled.filter((e) => Math.hypot(e.x - pl.x, e.y - pl.y) > ctx.config.effects.gatherFxMinDistance);
      if (far.length === 0) return;
      ctx.flash({ shape: 'circle', x: pl.x, y: pl.y, radius: p.radius ?? 0, color: color(ctx, 'gather'), alpha: 0.35, outline: true, key: 'gather' }, p.duration ?? 0.3);
      for (const e of far) ctx.flash({ shape: 'line', x1: e.x, y1: e.y, x2: pl.x, y2: pl.y, width: 3, color: color(ctx, 'gather'), alpha: 0.5, key: 'gather_line' }, p.duration ?? 0.3);
    },
  },

  echo: {
    // 잠시 뒤 같은 시전을 피해 비율만큼 반복 (잔상의 잔상은 없음)
    onStart(ctx, p) {
      if (!ctx.options.allowEcho) return;
      const repeats = Math.round(p.repeats ?? 0);
      // 잔영은 원래 시전의 피해 (합계 묶음이 잔영까지 기다리게 남은 효과로)
      for (let r = 1; r <= repeats; r++) {
        ctx.linger(
          new DelayedAction(ctx.config.effects.echoDelay * r, () =>
            ctx.recast({ damageScale: ctx.options.damageScale * (p.damageRatio ?? 0), allowEcho: false }),
          ),
        );
      }
    },
  },
  fusion_wave: FUSION_RUNTIME.fusion_wave!,
  fusion_whirl: FUSION_RUNTIME.fusion_whirl!,
  fusion_iaido: FUSION_RUNTIME.fusion_iaido!,
  fusion_dash: FUSION_RUNTIME.fusion_dash!,
  fusion_barrage: FUSION_RUNTIME.fusion_barrage!,
  fusion_orbit: FUSION_RUNTIME.fusion_orbit!,
  fusion_basic: FUSION_RUNTIME.fusion_basic!,
  fusion_chain: FUSION_RUNTIME.fusion_chain!,
  // 처치 초기화: 이 스킬로 적을 쓰러뜨리면 쿨타임이 바로 돌아옴 (스킬 컨트롤러가 world.drainCooldownResets로 받음)
  kill_reset: {
    // 다친 적부터 노림 (2026-12-13: 한 방에 못 쓰러뜨리는 깊이에서 시전마다 다른 적을 골라 30초 동안 한 마리도 못 잡던 문제)
    onStart(ctx) {
      ctx.finishWounded = true;
    },
    onKill(ctx) {
      ctx.world.requestCooldownReset(ctx.skill.skillId);
    },
  },
  // 검진 전개: 동작은 orbit 시전(cast.ts)이 fieldDuration을 읽어 처리 (궤도가 오래 머물고 하나로 보임)
  blade_field: {},
  // 조향 돌진: 방향키로 잡은 돌진(options.steered)이면 도착해 벨 때 돌진 경로에 가까운 적부터 고름 (대상 수는 그대로, 사거리 안·고정된 대상 중에서)
  steer_dash: {
    modifyAreaHit(ctx, p, hit) {
      const path = ctx.dashPath;
      if (!ctx.options.steered || !path || hit.targets.length === 0) return;
      const len2 = path.delta.x * path.delta.x + path.delta.y * path.delta.y || 1;
      const off = (e: SimEnemy) => {
        const t = Math.max(0, Math.min(1, ((e.x - path.from.x) * path.delta.x + (e.y - path.from.y) * path.delta.y) / len2));
        return Math.hypot(e.x - (path.from.x + path.delta.x * t), e.y - (path.from.y + path.delta.y * t)) - e.radius;
      };
      const all = ctx.selectTargets(hit.origin, Number.POSITIVE_INFINITY);
      const near = all.filter((e) => off(e) <= (p.pathWidth ?? 0)).sort((a, b) => off(a) - off(b));
      const rest = all.filter((e) => !near.includes(e));
      hit.targets = [...near, ...rest].slice(0, hit.targets.length);
    },
  },
  // 분신 돌진: 동작은 스킬 컨트롤러(방향키를 누르고 있으면 options.phantom)와 dash 시전(cast.ts)이 처리
  phantom_dash: {},
};
