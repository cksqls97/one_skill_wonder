import { BEHAVIOR_ORDER } from '../../core/combat/behaviors';
import type { BehaviorType, SkillDef } from '../../core/data/types';
import type { SkillResult } from '../../core/modifiers/pipeline';
import { RUNTIME_BEHAVIORS, type DeliveryEnd } from './behaviors';
import { DelayedAction, Flash, type Effect, type SimEnemy, type Vec, type Visual, type World } from './world';

/**
 * 스킬 시전 1회의 실제 동작.
 * 스킬 종류(arc/spin/projectile)는 데이터의 runtime으로 정해지고,
 * 형태 변화는 behaviors.ts의 독립 컴포넌트가 훅으로 끼어듭니다. 스킬별 분기는 없습니다.
 */

/** 부채꼴/회전 타격 1회 (형태 변화가 대상과 피해를 바꿀 수 있음) */
export interface AreaHit {
  /** 타격 중심 (플레이어 위치, 분신이면 분신 위치) */
  origin: Vec;
  radius: number;
  targets: SimEnemy[];
  damage: number;
  visual: Visual;
}

export interface CastOptions {
  /** 피해 배율 (잔상 재시전은 1보다 작음) */
  damageScale: number;
  /** 잔상(echo)이 다시 잔상을 만들지 않도록 */
  allowEcho: boolean;
}

export class CastContext {
  readonly hitDamage: number;
  /** 적 하나가 받는 시전 1회 직접 피해 (타격 피해 × 타수) */
  readonly castDamage: number;
  readonly areaScale: number;
  /** 이 시전으로 적마다 입힌 피해 (검흔 폭발 계산용, 검흔 자신은 제외) */
  readonly damageByEnemy = new Map<number, number>();
  readonly children: Effect[] = [];
  readonly castId: number;
  completed = false;

  constructor(
    readonly world: World,
    readonly def: SkillDef,
    readonly skill: SkillResult,
    readonly attack: number,
    readonly aimAngle: number,
    readonly options: CastOptions,
  ) {
    this.hitDamage = attack * skill.stats.damage * options.damageScale;
    this.castDamage = this.hitDamage * skill.stats.hitCount;
    this.areaScale = skill.stats.areaScale;
    this.castId = world.newId();
  }

  /** 피해 묶음 번호 (같은 묶음 = 한 번의 타격/틱/폭발) */
  newPulse(): number {
    return this.world.newId();
  }

  get config() {
    return this.world.config;
  }

  /** 붙어 있는 형태 변화의 파라미터 (없으면 undefined) */
  behavior(type: BehaviorType): Record<string, number> | undefined {
    return this.skill.behaviors.find((b) => b.type === type)?.params;
  }

  /** 적용 순서대로 붙어 있는 형태 변화 */
  activeBehaviors(): { type: BehaviorType; params: Record<string, number> }[] {
    return BEHAVIOR_ORDER.flatMap((type) => {
      const params = this.behavior(type);
      return params ? [{ type, params }] : [];
    });
  }

  deal(enemy: SimEnemy, amount: number, source: string, pulseId: number): void {
    if (!enemy.alive) return;
    this.world.dealDamage(enemy, amount, source, { skillId: this.skill.skillId, castId: this.castId, pulseId });
    if (source !== 'mark') this.damageByEnemy.set(enemy.id, (this.damageByEnemy.get(enemy.id) ?? 0) + amount);
  }

  /** 이 시전에 속한 효과 (모두 끝나야 시전 완료) */
  spawn<T extends Effect>(effect: T): T {
    this.children.push(effect);
    this.world.addEffect(effect);
    return effect;
  }

  /** 연출만 (시전 완료 판정에 포함하지 않음) */
  flash(visual: Visual, ttl = 0.18): void {
    this.world.addEffect(new Flash(visual, ttl));
  }

  /** 같은 스킬을 다른 배율로 다시 시전 (잔상용) */
  recast(options: CastOptions): CastContext {
    const p = this.world.player;
    return executeCast(this.world, this.def, this.skill, this.attack, p, this.aimAngle, options);
  }

  deliveryEnd(end: DeliveryEnd): void {
    for (const b of this.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onDeliveryEnd?.(this, b.params, end);
  }

  complete(): void {
    if (this.completed) return;
    this.completed = true;
    for (const b of this.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onComplete?.(this, b.params);
  }
}

/** 시전의 하위 효과가 모두 끝나면 완료 처리 */
class CastTracker implements Effect {
  done = false;
  constructor(private readonly ctx: CastContext) {}
  update(): void {
    if (this.ctx.children.every((c) => c.done)) {
      this.ctx.complete();
      this.done = true;
    }
  }
  visuals(): Visual[] {
    return [];
  }
}

/**
 * 부채꼴/회전 타격 1회. 시전 본체와 잔상 분신이 같은 처리를 씁니다.
 * 형태 변화(modifyAreaHit)가 맞힐 대상과 피해를 바꿀 수 있습니다 (예: 응축은 한 대상에게 모음).
 */
export function performAreaHit(ctx: CastContext, origin: Vec, damageScale: number, source: string): void {
  const rt = ctx.def.runtime;
  if (rt.kind !== 'arc' && rt.kind !== 'spin') return;
  const w = ctx.world;
  const radius = rt.radius * ctx.areaScale;
  const color = ctx.config.colors[source] ?? ctx.config.colors.base ?? '#ffffff';
  const spread = rt.kind === 'arc' ? (rt.angleDeg * Math.PI) / 180 : 0;
  const hit: AreaHit = {
    origin,
    radius,
    targets: rt.kind === 'arc' ? w.enemiesInCone(origin.x, origin.y, radius, ctx.aimAngle, spread) : w.enemiesInCircle(origin.x, origin.y, radius),
    damage: ctx.hitDamage * damageScale,
    visual:
      rt.kind === 'arc'
        ? { shape: 'cone', x: origin.x, y: origin.y, radius, angle: ctx.aimAngle, spread, color, alpha: 0.45 }
        : { shape: 'circle', x: origin.x, y: origin.y, radius, color, alpha: 0.3 },
  };
  for (const b of ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].modifyAreaHit?.(ctx, b.params, hit);
  const pulse = ctx.newPulse();
  for (const e of hit.targets) ctx.deal(e, hit.damage, source, pulse);
  ctx.flash(hit.visual);
}

export function executeCast(
  world: World,
  def: SkillDef,
  skill: SkillResult,
  attack: number,
  origin: Vec,
  aimAngle: number,
  options: CastOptions = { damageScale: 1, allowEcho: true },
): CastContext {
  const ctx = new CastContext(world, def, skill, attack, aimAngle, options);
  for (const b of ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onStart?.(ctx, b.params);

  const rt = def.runtime;
  const hits = Math.max(1, Math.round(skill.stats.hitCount));
  const interval = skill.stats.castTime / hits;
  if (rt.kind === 'arc' || rt.kind === 'spin') {
    const radius = rt.radius * ctx.areaScale;
    for (let i = 0; i < hits; i++) {
      ctx.spawn(
        new DelayedAction(i * interval, (w) => performAreaHit(ctx, { x: w.player.x, y: w.player.y }, 1, 'hit')),
      );
    }
    // 마지막 타격 직후 끝 위치: 회전은 플레이어 위치, 부채꼴은 앞쪽 중간
    ctx.spawn(
      new DelayedAction((hits - 1) * interval, (w) => {
        const p = w.player;
        const end =
          rt.kind === 'arc'
            ? { x: p.x + Math.cos(aimAngle) * radius * 0.5, y: p.y + Math.sin(aimAngle) * radius * 0.5 }
            : { x: p.x, y: p.y };
        ctx.deliveryEnd(end);
      }),
    );
  } else {
    let angles = [aimAngle];
    for (const b of ctx.activeBehaviors()) {
      const hook = RUNTIME_BEHAVIORS[b.type].projectileAngles;
      if (hook) angles = hook(ctx, b.params, angles);
    }
    angles.forEach((angle, i) => {
      ctx.spawn(new Projectile(ctx, { x: origin.x, y: origin.y }, angle, rt.speed, rt.range, rt.radius * ctx.areaScale, i === 0, hits));
    });
  }

  world.addEffect(new CastTracker(ctx));
  return ctx;
}

/** 조준 방향으로 날아가 처음 맞은 적에게 타수만큼 적중. 주 투사체가 끝나면 끝 위치 훅 호출 */
export class Projectile implements Effect {
  done = false;
  private x: number;
  private y: number;
  private travelled = 0;
  /** 이 투사체(갈래)가 적에게 준 직접 피해 (집속 추가분 포함) — 회귀 잔상이 이만큼 다시 벰 */
  readonly dealtByEnemy = new Map<number, number>();
  constructor(
    private readonly ctx: CastContext,
    private readonly from: Vec,
    private readonly angle: number,
    private readonly speed: number,
    private readonly range: number,
    private readonly radius: number,
    private readonly primary: boolean,
    private readonly hits: number,
  ) {
    this.x = from.x;
    this.y = from.y;
  }

  update(dt: number, world: World): void {
    const step = this.speed * dt;
    this.x += Math.cos(this.angle) * step;
    this.y += Math.sin(this.angle) * step;
    this.travelled += step;
    const target = world.aliveEnemies().find((e) => Math.hypot(e.x - this.x, e.y - this.y) <= e.radius + this.radius);
    if (target) {
      for (let i = 0; i < this.hits; i++) {
        this.ctx.deal(target, this.ctx.hitDamage, 'hit', this.ctx.newPulse());
        this.credit(target.id, this.ctx.hitDamage);
      }
      if (this.primary) {
        for (const b of this.ctx.activeBehaviors()) {
          RUNTIME_BEHAVIORS[b.type].onPrimaryHit?.(this.ctx, b.params, target, (amount) => this.credit(target.id, amount));
        }
      }
      this.finish();
    } else if (this.travelled >= this.range) {
      this.finish();
    }
  }

  credit(enemyId: number, amount: number): void {
    this.dealtByEnemy.set(enemyId, (this.dealtByEnemy.get(enemyId) ?? 0) + amount);
  }

  private finish(): void {
    this.done = true;
    const end = { x: this.x, y: this.y, from: this.from };
    for (const b of this.ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onProjectileEnd?.(this.ctx, b.params, end, this.dealtByEnemy);
    if (this.primary) this.ctx.deliveryEnd(end);
  }

  visuals(): Visual[] {
    const tags = this.ctx.skill.behaviors.map((b) => b.type);
    const key = tags.includes('split') ? 'split' : 'base';
    return [{ shape: 'circle', x: this.x, y: this.y, radius: this.radius, color: this.ctx.config.colors[key] ?? '#fff', alpha: 0.9 }];
  }
}
