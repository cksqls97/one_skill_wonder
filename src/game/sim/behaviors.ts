import type { BehaviorType } from '../../core/data/types';
import { performAreaHit, type AreaHit, type CastContext } from './cast';
import { DelayedAction, type Effect, type SimEnemy, type Vec, type Visual, type World } from './world';

/**
 * 형태 변화의 실제 전투 동작 (core/combat/behaviors.ts의 DPS 기대값과 짝).
 * 각 컴포넌트는 시전의 훅에만 끼어들고, 스킬 코드를 직접 알지 않습니다.
 */

export interface DeliveryEnd extends Vec {
  /** 투사체였다면 출발점 (회귀 잔상용) */
  from?: Vec;
}

export interface RuntimeBehavior {
  /** 시전 시작 */
  onStart?(ctx: CastContext, p: Record<string, number>): void;
  /** 투사체 방향 목록 수정 */
  projectileAngles?(ctx: CastContext, p: Record<string, number>, angles: number[]): number[];
  /** 부채꼴/회전 타격 1회의 대상과 피해 수정 */
  modifyAreaHit?(ctx: CastContext, p: Record<string, number>, hit: AreaHit): void;
  /** 주 투사체가 적에게 맞았을 때. credit: 이 투사체가 준 피해로 기록 (회귀 잔상이 다시 벰) */
  onPrimaryHit?(ctx: CastContext, p: Record<string, number>, target: SimEnemy, credit: (amount: number) => void): void;
  /** 투사체(갈래) 하나가 끝났을 때. dealtByEnemy: 그 갈래가 적마다 준 직접 피해 */
  onProjectileEnd?(ctx: CastContext, p: Record<string, number>, end: DeliveryEnd, dealtByEnemy: ReadonlyMap<number, number>): void;
  /** 주 동작(주 투사체, 마지막 회전/베기)이 끝난 위치 */
  onDeliveryEnd?(ctx: CastContext, p: Record<string, number>, end: DeliveryEnd): void;
  /** 이 시전의 모든 하위 효과(장판, 분신 등)가 끝났을 때 */
  onComplete?(ctx: CastContext, p: Record<string, number>): void;
}

const color = (ctx: CastContext, key: string) => ctx.config.colors[key] ?? '#ffffff';

/** 일정 간격으로 원 안의 적을 때리는 설치형 효과 (장판, 잔상 분신 공용) */
class PulseArea implements Effect {
  done = false;
  private elapsed = 0;
  private fired = 0;
  constructor(
    private readonly ctx: CastContext,
    private readonly pos: Vec,
    private readonly radius: number,
    private readonly interval: number,
    private readonly pulses: number,
    private readonly damage: number,
    private readonly source: string,
  ) {}
  update(dt: number, world: World): void {
    this.elapsed += dt;
    while (this.fired < this.pulses && this.elapsed >= (this.fired + 1) * this.interval) {
      this.fired++;
      const pulse = this.ctx.newPulse();
      for (const e of world.enemiesInCircle(this.pos.x, this.pos.y, this.radius)) this.ctx.deal(e, this.damage, this.source, pulse);
      if (this.source === 'afterimage') {
        this.ctx.flash({ shape: 'circle', ...this.pos, radius: this.radius, color: color(this.ctx, this.source), alpha: 0.35 });
      }
    }
    if (this.fired >= this.pulses) this.done = true;
  }
  visuals(): Visual[] {
    return [
      {
        shape: 'circle',
        ...this.pos,
        radius: this.radius,
        color: color(this.ctx, this.source),
        alpha: this.source === 'ground_zone' ? 0.18 : 0.5,
        outline: this.source === 'afterimage',
      },
    ];
  }
}

/** 끝 위치에서 플레이어에게 되돌아오며 경로의 적을 한 번씩 관통 */
class ReturnBlade implements Effect {
  done = false;
  private x: number;
  private y: number;
  private readonly hit = new Set<number>();
  private travelled = 0;
  /** 되돌아오는 한 번의 왕복 = 피해 묶음 하나 */
  private readonly pulse: number;
  constructor(
    private readonly ctx: CastContext,
    start: Vec,
    private readonly speed: number,
    private readonly radius: number,
    /** 적 ID → 이 갈래가 그 적에게 준 직접 피해 */
    private readonly dealtByEnemy: ReadonlyMap<number, number>,
    private readonly ratio: number,
    private readonly maxTravel: number,
  ) {
    this.x = start.x;
    this.y = start.y;
    this.pulse = ctx.newPulse();
  }
  update(dt: number, world: World): void {
    // 출발점(검기가 멈춘 자리)에서 겹친 적도 베도록 이동 전후 모두 판정
    this.hitOverlapping(world);
    const p = world.player;
    const dx = p.x - this.x;
    const dy = p.y - this.y;
    const dist = Math.hypot(dx, dy);
    const step = this.speed * dt;
    if (dist <= step || this.travelled >= this.maxTravel) {
      this.done = true;
      return;
    }
    this.x += (dx / dist) * step;
    this.y += (dy / dist) * step;
    this.travelled += step;
    this.hitOverlapping(world);
  }
  private hitOverlapping(world: World): void {
    for (const e of world.aliveEnemies()) {
      if (this.hit.has(e.id) || !this.dealtByEnemy.has(e.id)) continue;
      if (Math.hypot(e.x - this.x, e.y - this.y) <= e.radius + this.radius) {
        this.hit.add(e.id);
        this.ctx.deal(e, this.dealtByEnemy.get(e.id)! * this.ratio, 'return_strike', this.pulse);
      }
    }
  }
  visuals(): Visual[] {
    return [{ shape: 'circle', x: this.x, y: this.y, radius: this.radius, color: color(this.ctx, 'return_strike'), alpha: 0.8 }];
  }
}

export const RUNTIME_BEHAVIORS: Record<BehaviorType, RuntimeBehavior> = {
  condense: {
    // 회전/부채꼴 범위를 한 점으로 모음: 사거리(범위 × reach) 안에서 조준 방향에 가장 가까운 적 하나만, 배율만큼 강하게
    modifyAreaHit(ctx, p, hit) {
      const center = hit.origin;
      const reach = hit.radius * (p.reach ?? 1);
      const candidates = ctx.world.enemiesInCircle(center.x, center.y, reach);
      if (candidates.length === 0) {
        hit.targets = [];
      } else {
        const aimX = center.x + Math.cos(ctx.aimAngle) * reach * 0.5;
        const aimY = center.y + Math.sin(ctx.aimAngle) * reach * 0.5;
        const target = candidates.reduce((best, e) =>
          Math.hypot(e.x - aimX, e.y - aimY) < Math.hypot(best.x - aimX, best.y - aimY) ? e : best,
        );
        hit.targets = [target];
        hit.visual = { shape: 'line', x1: center.x, y1: center.y, x2: target.x, y2: target.y, width: 6, color: color(ctx, 'condense'), alpha: 0.8 };
      }
      hit.damage *= p.damageRatio ?? 1;
    },
  },
  focus_strike: {
    // 주 투사체가 처음 맞은 적에게 짧은 간격으로 추가 적중
    onPrimaryHit(ctx, p, target, credit) {
      const hits = Math.round(p.extraHits ?? 0);
      for (let i = 1; i <= hits; i++) {
        ctx.spawn(
          new DelayedAction(i * ctx.config.effects.focusHitInterval, () => {
            const amount = ctx.castDamage * (p.damageRatio ?? 0);
            if (target.alive) credit(amount);
            ctx.deal(target, amount, 'focus_strike', ctx.newPulse());
            ctx.flash({ shape: 'circle', x: target.x, y: target.y, radius: target.radius * 1.3, color: color(ctx, 'focus_strike'), alpha: 0.6 }, 0.12);
          }),
        );
      }
    },
  },
  split: {
    // 조준 방향을 중심으로 갈래 수만큼 부채꼴로 퍼짐. 첫 번째가 주 투사체
    projectileAngles(ctx, p, angles) {
      const count = Math.max(1, Math.round(p.count ?? 1));
      const spread = ((p.spreadDeg ?? ctx.config.effects.splitSpreadDeg) * Math.PI) / 180;
      const base = angles[0] ?? 0;
      const offsets = [0];
      for (let k = 1; offsets.length < count; k++) {
        offsets.push(k);
        if (offsets.length < count) offsets.push(-k);
      }
      return offsets.map((o) => base + o * spread);
    },
  },

  ground_zone: {
    onDeliveryEnd(ctx, p, end) {
      const interval = p.tickInterval ?? 1;
      const ticks = Math.floor((p.duration ?? 0) / interval);
      const radius = (p.radius ?? ctx.config.effects.zoneRadius) * ctx.areaScale;
      ctx.spawn(new PulseArea(ctx, { x: end.x, y: end.y }, radius, interval, ticks, ctx.castDamage * (p.tickDamageRatio ?? 0), 'ground_zone'));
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
    // 투사체 갈래마다 잠시 뒤 잔상이 되돌아와, 그 갈래가 준 피해(집속 추가분 포함)의 비율만큼 다시 벰
    onProjectileEnd(ctx, p, end, dealtByEnemy) {
      const rt = ctx.def.runtime;
      if (rt.kind !== 'projectile') return;
      ctx.spawn(
        new DelayedAction(ctx.config.effects.returnDelay, () =>
          ctx.spawn(new ReturnBlade(ctx, end, rt.speed, rt.radius * ctx.areaScale, dealtByEnemy, p.damageRatio ?? 0, rt.range * 2)),
        ),
      );
    },
  },

  afterimage: {
    // 회전/부채꼴 스킬에서만 의미가 있음: 분신이 끝 위치에서 같은 타격(응축 등 형태 변화 포함)을 반복
    onDeliveryEnd(ctx, p, end) {
      const rt = ctx.def.runtime;
      if (rt.kind !== 'arc' && rt.kind !== 'spin') return;
      const spins = Math.round(p.spins ?? 0);
      const hits = Math.max(1, Math.round(ctx.skill.stats.hitCount));
      const pos = { x: end.x, y: end.y };
      for (let s = 1; s <= spins; s++) {
        // 회전 1회 = 원래 시전의 타수만큼 타격
        for (let h = 0; h < hits; h++) {
          ctx.spawn(
            new DelayedAction(s * ctx.config.effects.cloneSpinInterval + (h * ctx.config.effects.cloneSpinInterval) / hits, () =>
              performAreaHit(ctx, pos, p.damageRatio ?? 0, 'afterimage'),
            ),
          );
        }
      }
      ctx.flash({ shape: 'circle', x: pos.x, y: pos.y, radius: rt.radius * ctx.areaScale, color: color(ctx, 'afterimage'), alpha: 0.4, outline: true }, spins * ctx.config.effects.cloneSpinInterval);
    },
  },

  mark: {
    // 시전이 완전히 끝나면, 맞은 적마다 이번 시전으로 받은 피해의 일정 비율만큼 폭발
    onComplete(ctx, p) {
      const entries = [...ctx.damageByEnemy];
      if (entries.length === 0) return;
      ctx.world.addEffect(
        new DelayedAction(ctx.config.effects.markDelay, (w) => {
          const pulse = ctx.newPulse();
          for (const [id, dmg] of entries) {
            const enemy: SimEnemy | undefined = w.enemies.find((e) => e.id === id);
            if (!enemy?.alive) continue;
            ctx.deal(enemy, dmg * (p.damageRatio ?? 0), 'mark', pulse);
            ctx.flash({ shape: 'circle', x: enemy.x, y: enemy.y, radius: enemy.radius * 1.6, color: color(ctx, 'mark'), alpha: 0.6 }, 0.25);
          }
        }),
      );
    },
  },

  echo: {
    // 잠시 뒤 같은 시전을 피해 비율만큼 반복 (잔상의 잔상은 없음)
    onStart(ctx, p) {
      if (!ctx.options.allowEcho) return;
      const repeats = Math.round(p.repeats ?? 0);
      for (let r = 1; r <= repeats; r++) {
        ctx.world.addEffect(
          new DelayedAction(ctx.config.effects.echoDelay * r, () =>
            ctx.recast({ damageScale: ctx.options.damageScale * (p.damageRatio ?? 0), allowEcho: false }),
          ),
        );
      }
    },
  },
};
