import { BEHAVIOR_ORDER } from '../../core/combat/behaviors';
import type { BehaviorType, SkillDef } from '../../core/data/types';
import type { SkillResult } from '../../core/modifiers/pipeline';
import { RUNTIME_BEHAVIORS, type DeliveryEnd } from './behaviors';
import { DelayedAction, Flash, type Effect, type SimEnemy, type Vec, type Visual, type World } from './world';

/**
 * 스킬 시전 1회의 실제 동작.
 * 스킬 종류(arc/spin/line/dash/orbit/projectile)는 데이터의 runtime으로 정해지고,
 * 형태 변화는 behaviors.ts의 독립 컴포넌트가 훅으로 끼어듭니다. 스킬별 분기는 없습니다.
 *
 * 다수기 규칙: 대상은 모양(부채꼴, 선, 원)으로 판정하지 않고, 타격마다 캐릭터 기준 사거리 안의 적 중
 * 최대 대상 수만큼 골라 유도해 동시에 벱니다(selectTargets). 모양은 연출로만 그립니다.
 */

/** 직접 피해로 치는 출처 (방어구 4피스 등 반복형 형태 변화가 반복하는 대상) */
export const DIRECT_SOURCES = new Set(['hit', 'focus_strike', 'cross_slash', 'implode', 'rush', 'chain', 'multi_slash', 'combo']);

/** 타격 1회 (형태 변화가 대상과 피해를 바꿀 수 있음) */
export interface AreaHit {
  /** 타격 중심 (플레이어 위치) */
  origin: Vec;
  /** 사거리 (px) */
  radius: number;
  targets: SimEnemy[];
  damage: number;
  /** 같은 타격에 덧붙는 추가 적중 (다수기 형태 변화의 남는 타격 등) */
  bonus: { enemy: SimEnemy; damage: number }[];
  visual: Visual;
}

export interface CastOptions {
  /** 피해 배율 (잔상 재시전은 1보다 작음) */
  damageScale: number;
  /** 잔상(echo)이 다시 잔상을 만들지 않도록 */
  allowEcho: boolean;
  /** 타격마다 맞은 적별 피해 배율 (손 조작 날끝처럼 거리에 따라). 없으면 1. 1보다 크면 보너스 타격 */
  hitScale?: (enemy: SimEnemy, origin: Vec) => number;
  /** 손 조작 보너스를 받은 시전 (모든 타격을 보너스 타격으로 표시) */
  bonus?: boolean;
  /** 원래 시전 번호 (다시 시전한 잔상·잔영이 물려받음) */
  rootCastId?: number;
  /** 방향키로 방향을 잡은 돌진 (조향 돌진): 조준선 위 적 너머에서 멈추지 않고 끝까지 달림 */
  steered?: boolean;
  /** 분신 돌진: 본체는 움직이지 않고 분신이 돌진해 벰 (타격 자리 = 돌진이 닿는 곳) */
  phantom?: boolean;
}

/** 두 각도의 차이 (0 ~ π) */
const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/**
 * 다수기 대상 고르기: origin에서 사거리 안의 살아 있는 적 중 count마리.
 * 첫 대상은 조준 방향에 가장 가까운 적(각도가 같으면 가까운 적), 나머지는 가까운 순. exclude는 고르지 않음.
 * locked(시전 중 고정된 대상)는 사거리 밖이어도 고를 수 있음
 */
export function pickTargets(
  world: World,
  origin: Vec,
  aimAngle: number,
  range: number,
  count: number,
  exclude: ReadonlySet<number> = new Set(),
  locked: ReadonlySet<number> = new Set(),
): SimEnemy[] {
  if (count <= 0) return [];
  const dist = (e: SimEnemy) => Math.hypot(e.x - origin.x, e.y - origin.y);
  const inRange = world.aliveEnemies().filter((e) => !exclude.has(e.id) && (dist(e) <= range + e.radius || locked.has(e.id)));
  if (inRange.length === 0) return [];
  const gap = (e: SimEnemy) => angleGap(Math.atan2(e.y - origin.y, e.x - origin.x), aimAngle);
  const primary = inRange.reduce((best, e) => {
    const d = gap(e) - gap(best);
    return d < -1e-6 || (Math.abs(d) <= 1e-6 && dist(e) < dist(best)) ? e : best;
  });
  const rest = inRange.filter((e) => e !== primary).sort((a, b) => dist(a) - dist(b));
  return [primary, ...rest].slice(0, count);
}

export class CastContext {
  readonly hitDamage: number;
  /** 적 하나가 받는 시전 1회 직접 피해 (타격 피해 × 타수) */
  readonly castDamage: number;
  readonly areaScale: number;
  /** 다수기 사거리 (px) */
  readonly range: number;
  /** 타격 1회가 맞히는 최대 적 수 (기본은 스킬의 최대 대상 수, 형태 변화가 바꿈) */
  targetCount: number;
  /** 이 시전으로 적마다 입힌 피해 (검흔 폭발 계산용, 검흔 자신은 제외) */
  readonly damageByEnemy = new Map<number, number>();
  /** 이 시전으로 적마다 입힌 직접 피해 (타격 + 집속/이중 일섬 등). 정지 난무, 피니시 폭쇄 등이 이만큼 반복 */
  readonly directByEnemy = new Map<number, number>();
  /** 이 시전에 붙은 융합 혼종이 적마다 입힌 피해 (이중 융합이 이 피해에서 발동) */
  readonly fusionByEnemy = new Map<number, number>();
  /**
   * 시전 중 대상 고정: 시전을 시작할 때 사거리 안에 있던 적과 이 시전에 맞은 적.
   * 이 시전이 끝날 때까지는 플레이어나 적이 움직여 사거리 밖으로 벗어나도 계속 고를 수 있음
   * (이동하며 싸워도 서 있을 때와 같은 피해가 들어가게)
   */
  readonly locked = new Set<number>();
  /** 본체 타격 횟수 (타격 표시를 타격마다 돌리는 데 씀, 연출만) */
  hitNo = 0;
  readonly children: Effect[] = [];
  readonly castId: number;
  /** 원래 시전 번호 (다시 시전한 것은 처음 시전의 번호) */
  readonly rootCastId: number;
  completed = false;
  /** 돌진: 시작 위치, 실제 이동량(경기장 끝에서 짧아질 수 있음), 이동 시간 */
  dashPath: { from: Vec; delta: Vec; travel: number } | null = null;
  /** 투사체 하나의 피해 배율 (유도 분열이 바꿈) */
  projectileDamageScale = 1;
  /** 윤무 회오리가 따라붙는 대상 (시전할 때 정함) */
  chaseTarget: SimEnemy | undefined;
  /** 관통 난무가 뚫고 지나가는 대상 (돌진 시작 때 정함) */
  rushTarget: SimEnemy | undefined;
  /** 본체 직접 타격(관통 난무, 점멸 연참)이 모두 끝나는 월드 시각. 협공 분신은 이 뒤에 그 피해를 반복 */
  directUntil = 0;
  /** 검진 포위: 포위할 대상을 고르는 함수 (있으면 비검이 플레이어 대신 대상 주변을 돎) */
  encircleTarget: (() => SimEnemy | undefined) | undefined;
  /** 검진 포위: 추가 비검 수 (보조무기) */
  extraBlades = 0;
  /** 부유검: 이 시전의 비검 (타격마다 비검이 대상에게 날아가는 연출) */
  orbit: OrbitBlades | undefined;
  /** 대상을 고를 때 이미 다친 적부터 (처치 초기화: 피해가 무리에 흩어져 아무도 안 쓰러지는 일이 없게) */
  finishWounded = false;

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
    this.range = def.range * this.areaScale;
    this.targetCount = Math.max(1, Math.round(skill.stats.maxTargets));
    this.castId = world.newId();
    this.rootCastId = options.rootCastId ?? this.castId;
    world.trackCast(this);
  }

  /** 시전 완료 판정에는 넣지 않지만 이 시전의 피해가 아직 남아 있는 효과 (완료 뒤 검흔, 손 조작 추가 피해 등. 합계 피해 묶음용) */
  readonly lingering: Effect[] = [];
  linger<T extends Effect>(effect: T): T {
    this.lingering.push(effect);
    this.world.addEffect(effect);
    return effect;
  }

  /** 이 시전의 피해가 모두 끝남 (완료됐고 하위·남은 효과가 모두 끝남) */
  get settled(): boolean {
    return this.completed && this.children.every((c) => c.done) && this.lingering.every((c) => c.done);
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

  /** 이 스킬의 사거리로 다수기 대상 고르기 (pickTargets) */
  selectTargets(origin: Vec, count: number, exclude: ReadonlySet<number> = new Set()): SimEnemy[] {
    if (!this.finishWounded || count === Number.POSITIVE_INFINITY) return pickTargets(this.world, origin, this.aimAngle, this.range, count, exclude, this.locked);
    // 마무리 우선(처치 초기화): 이미 다친 적부터(남은 체력이 적은 순), 남는 자리는 평소 순서대로
    const all = pickTargets(this.world, origin, this.aimAngle, this.range, Number.POSITIVE_INFINITY, exclude, this.locked);
    const wounded = all.filter((e) => e.hp < e.maxHp).sort((a, b) => a.hp - b.hp);
    return [...wounded, ...all.filter((e) => e.hp >= e.maxHp)].slice(0, count);
  }

  /** 시전 시작: origin에서 사거리 안의 적을 이 시전의 대상으로 고정 */
  lockTargets(origin: Vec): void {
    for (const e of pickTargets(this.world, origin, this.aimAngle, this.range, Number.POSITIVE_INFINITY)) this.locked.add(e.id);
  }

  /** emphasis: 피해 숫자를 이 배율로 크게 (융합 혼종처럼 따로 보여 줄 피해) */
  deal(enemy: SimEnemy, amount: number, source: string, pulseId: number, bonusHit = false, emphasis?: number): void {
    if (!enemy.alive) return;
    this.locked.add(enemy.id);
    const bonus = bonusHit || !!this.options.bonus;
    this.world.dealDamage(enemy, amount, source, { skillId: this.skill.skillId, castId: this.castId, pulseId, rootCastId: this.rootCastId }, emphasis, bonus);
    // 보너스 타격은 금빛 타격 이펙트를 더해 실패한 타격과 구분 (본체 직접 타격만, 형태 변화 피해까지 겹치지 않게)
    if (bonus && DIRECT_SOURCES.has(source))
      this.world.addEffect(new Flash({ shape: 'circle', x: enemy.x, y: enemy.y, radius: enemy.radius * BONUS_MARK_SCALE, angle: pulseId, color: '#ffffff', alpha: 1, key: BONUS_FX_KEY, body: { enemyId: enemy.id, lift: 1 } }, this.config.effects.flashTime));
    if (source !== 'mark') this.damageByEnemy.set(enemy.id, (this.damageByEnemy.get(enemy.id) ?? 0) + amount);
    if (DIRECT_SOURCES.has(source)) this.directByEnemy.set(enemy.id, (this.directByEnemy.get(enemy.id) ?? 0) + amount);
    if (source === 'fusion') this.fusionByEnemy.set(enemy.id, (this.fusionByEnemy.get(enemy.id) ?? 0) + amount);
    else if (!enemy.alive) for (const b of this.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onKill?.(this, b.params, enemy);
  }

  /** 이번 시전에서 직접 피해를 가장 많이 받은 살아 있는 적 (이중 일섬, 집중 천공의 대상) */
  primaryTarget(): SimEnemy | undefined {
    let best: SimEnemy | undefined;
    let bestDmg = 0;
    for (const [id, dmg] of this.directByEnemy) {
      const e = this.world.enemies.find((x) => x.id === id);
      if (e?.alive && dmg > bestDmg) {
        best = e;
        bestDmg = dmg;
      }
    }
    return best;
  }

  /** 이 시전에 속한 효과 (모두 끝나야 시전 완료) */
  spawn<T extends Effect>(effect: T): T {
    this.children.push(effect);
    this.world.addEffect(effect);
    return effect;
  }

  /** 연출만 (시전 완료 판정에 포함하지 않음). ttl을 주지 않으면 설정의 기본 연출 시간 */
  flash(visual: Visual, ttl = this.config.effects.flashTime): void {
    this.world.addEffect(new Flash(visual, ttl));
  }

  /** 같은 스킬을 다른 배율로 다시 시전 (잔상용) */
  recast(options: CastOptions): CastContext {
    const p = this.world.player;
    // 손 조작의 타격별 배율(날끝)은 다시 시전해도 그대로
    return executeCast(this.world, this.def, this.skill, this.attack, p, this.aimAngle, { hitScale: this.options.hitScale, rootCastId: this.rootCastId, ...options });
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

/** 베기·찌르기 타격 표시 크기 (맞은 적 반지름 대비) */
const ARC_MARK_SCALE = 1.8;
/** 발도: 맞은 적 몸 위 베인 자국 크기 (몸 반지름 배), 캐릭터 앞 초승달의 기본 길이(기본 사거리 배)·벌어진 각·보이는 시간(초) */
const IAIDO_MARK_SCALE = 2.4;
/** 부유검: 비검이 꽂힌 적 몸 위 타격 크기 (몸 반지름 배) */
const ORBIT_MARK_SCALE = 1.7;
const IAIDO_SWING_REACH = 0.55;
const IAIDO_SWING_SPREAD = (150 * Math.PI) / 180;
const IAIDO_SWING_TIME = 0.32;
/** 타격 표시 흩뜨림: 타격마다 돌리는 각도(황금각, 같은 자리가 겹치지 않게)와 세로 납작함(3/4 시점) */
const JITTER_STEP = 2.4;
const JITTER_FLATTEN = 0.7;
/** 투사체 꼬리 잔상 개수와 옅어지기 시작하는 진행도 (그리기용) */
const TRAIL_LENGTH = 5;
const TRAIL_FADE_FROM = 0.72;
/** 투사체 적중 폭발 크기 (맞은 적 반지름 대비) */
const IMPACT_SCALE = 2.6;
/** 손 조작 보너스 타격 이펙트 (data/visuals.json fx)와 크기 (맞은 적 반지름 대비) */
export const BONUS_FX_KEY = 'mechanic_bonus';
const BONUS_MARK_SCALE = 2.2;
/** 마무리 표시 크기 (맞은 적 반지름 대비) */
const FINISH_MARK_SCALE = 2.6;

/**
 * 타격 1회 (투사체 제외). 시전 본체와 잔상 분신이 같은 처리를 씁니다.
 * 사거리 안 적 중 최대 대상 수만큼 골라 동시에 벱니다. 형태 변화(modifyAreaHit)가 대상과 피해를 바꿀 수 있습니다.
 */
/** 주변 타격 표시 크기 (맞은 적 반지름 대비) */
const SPLASH_MARK_SCALE = 1.1;

/** 집중형(a 방향) 주변 타격: 붙어 있는 형태 변화 중 splashRatio가 있는 것 (없으면 undefined) */
function splashOf(ctx: CastContext): { type: BehaviorType; ratio: number } | undefined {
  for (const b of ctx.activeBehaviors()) if ((b.params.splashRatio ?? 0) > 0) return { type: b.type, ratio: b.params.splashRatio! };
  return undefined;
}

/**
 * 주변 타격: 주 대상(already)을 뺀 사거리 안 적 중 (기본 최대 대상 수 - 1)마리에게 amount × splashRatio.
 * 직접 피해로 기록되어 4피스가 맞은 적마다 함께 반복함 (core/combat/behaviors.ts addSplash와 짝)
 */
export function dealSplash(ctx: CastContext, origin: Vec, already: readonly SimEnemy[], amount: number, source: string, pulse: number, credit?: (enemy: SimEnemy, amount: number) => void): void {
  const splash = splashOf(ctx);
  if (!splash) return;
  const count = Math.round(ctx.skill.stats.maxTargets) - 1;
  if (count <= 0) return;
  const others = ctx.selectTargets(origin, count, new Set(already.map((e) => e.id)));
  for (const e of others) {
    const dmg = amount * splash.ratio;
    ctx.deal(e, dmg, source, pulse);
    credit?.(e, dmg);
    ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * SPLASH_MARK_SCALE, angle: pulse, color: ctx.config.colors[splash.type] ?? '#ffffff', alpha: 0.55, key: splash.type, body: { enemyId: e.id, lift: 1 } }, 0.15);
  }
}

export function performAreaHit(ctx: CastContext, origin: Vec, damageScale: number, source: string): void {
  const rt = ctx.def.runtime;
  if (rt.kind === 'projectile') return;
  const color = ctx.config.colors[source] ?? ctx.config.colors.base ?? '#ffffff';
  const targets = ctx.selectTargets(origin, ctx.targetCount);
  const first = targets[0];
  // 연출 방향: 첫 대상 쪽 (없으면 조준 방향)
  const angle = first ? Math.atan2(first.y - origin.y, first.x - origin.x) : ctx.aimAngle;
  // 연타 스킬은 타격 표시를 타격마다 돌리고 몸 위 자리를 흩뜨려 여러 방향에서 베는 것처럼
  const hitNo = rt.kind === 'arc' && source === 'hit' ? ctx.hitNo++ : 0;
  const markAngle = angle + (rt.kind === 'arc' ? hitNo * (rt.markSpin ?? 0) : 0);
  const jitter = rt.kind === 'arc' ? (rt.markJitter ?? 0) : 0;
  const jx = Math.cos(hitNo * JITTER_STEP) * jitter;
  const jy = Math.sin(hitNo * JITTER_STEP) * jitter * JITTER_FLATTEN;
  let visual: Visual;
  if (rt.kind === 'dash') {
    const from = ctx.dashPath?.from ?? origin;
    visual = { shape: 'line', x1: from.x, y1: from.y, x2: origin.x, y2: origin.y, width: rt.width, color, alpha: 0.7 };
  } else if (rt.kind === 'orbit') {
    // 부유검 (2026-12-05): 비검이 꽂힌 적 몸 위에 타격 (예전: 캐릭터 둘레 옅은 원뿐이라 보스에 남는 것이 없었음)
    visual = first
      ? { shape: 'circle', x: first.x, y: first.y, radius: first.radius * ORBIT_MARK_SCALE, angle, color, alpha: 0.95, body: { enemyId: first.id, lift: 1 } }
      : { shape: 'circle', x: origin.x, y: origin.y, radius: rt.radius, color, alpha: 0.15, outline: true };
  } else if (rt.kind === 'line') {
    // 발도 (2026-12-05): 선(레이저처럼 보임) 대신 맞은 적 몸 위에 베인 자국. 캐릭터 앞에는 칼을 뽑으며 긋는 가로 초승달을 따로 그림(아래 _swing)
    visual = first
      ? { shape: 'circle', x: first.x, y: first.y, radius: first.radius * IAIDO_MARK_SCALE, angle, color, alpha: 0.95, body: { enemyId: first.id, lift: 1 } }
      : { shape: 'cone', x: origin.x, y: origin.y, radius: rt.length * IAIDO_SWING_REACH, angle, spread: IAIDO_SWING_SPREAD, color, alpha: 0.6 };
  } else if (rt.kind === 'arc') {
    // 베기·찌르기: 맞은 적의 몸 위에 그림 (캐릭터 발밑 기준 부채꼴로 그리면 위로 벨 때 캐릭터 머리에 겹쳐 보임)
    visual = first
      ? { shape: 'circle', x: first.x + jx * first.radius, y: first.y + jy * first.radius, radius: first.radius * ARC_MARK_SCALE, angle: markAngle, color, alpha: 0.9, body: { enemyId: first.id, lift: 1 } }
      : { shape: 'cone', x: origin.x, y: origin.y, radius: rt.radius, angle, spread: (rt.angleDeg * Math.PI) / 180, color, alpha: 0.45 };
  } else {
    // 회전 등: 범위 배율(areaScale)만큼 커지고, 가장 가까운 대상까지 닿게 (그림이 실제로 닿는 거리와 같게. 가장 먼 대상까지 키우면
    // 다수기 연사에서 화면 가운데를 큰 소용돌이가 계속 덮어 눈이 피로함)
    const nearest = [...targets].sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y))[0];
    visual = { shape: 'circle', x: origin.x, y: origin.y, radius: reachOf(origin, nearest ? [nearest] : [], rt.radius * ctx.areaScale, ctx.range), color, alpha: 0.3 };
  }
  const hit: AreaHit = { origin, radius: ctx.range, targets, damage: ctx.hitDamage * damageScale, bonus: [], visual };
  for (const b of ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].modifyAreaHit?.(ctx, b.params, hit);
  // 형태 변화가 모양을 바꾸지 않았다면 기본 타격 이펙트 (스킬 ID, 분신은 출처 이름)
  hit.visual.key ??= source === 'hit' ? ctx.def.id : source;
  const pulse = ctx.newPulse();
  // 부유검(포위 아님)은 궤도의 비검이 대상에게 날아가 꽂히는 연출
  if (rt.kind === 'orbit' && ctx.orbit && !ctx.encircleTarget) ctx.orbit.fire(hit.targets);
  for (const e of hit.targets) {
    const scale = ctx.options.hitScale?.(e, origin) ?? 1;
    ctx.deal(e, hit.damage * scale, source, pulse, scale > 1);
  }
  for (const b of hit.bonus) ctx.deal(b.enemy, b.damage, source, pulse);
  dealSplash(ctx, origin, hit.targets, ctx.hitDamage * damageScale, source, pulse);
  ctx.flash(hit.visual);
  // 캐릭터 쪽 휘두르기: 본체 타격(분신·잔영 제외)마다 캐릭터 앞 가슴 높이에 공격 방향으로 큰 궤적 (맞은 적이 없어도)
  if (rt.kind === 'arc' && source === 'hit')
    ctx.flash({ shape: 'cone', x: origin.x, y: origin.y, radius: reachOf(origin, first ? [first] : [], rt.radius, ctx.range), angle, spread: (rt.angleDeg * Math.PI) / 180, color, alpha: 0.9, key: `${ctx.def.id}_swing`, playerBody: 1 });
  // 발도: 캐릭터 앞에서 칼을 뽑으며 긋는 넓은 가로 초승달 (던파 웨펀마스터 발도처럼, 첫 대상 쪽으로 대상까지 닿게)
  if (rt.kind === 'line' && source === 'hit')
    ctx.flash({ shape: 'cone', x: origin.x, y: origin.y, radius: reachOf(origin, first ? [first] : [], rt.length * IAIDO_SWING_REACH, ctx.range), angle, spread: IAIDO_SWING_SPREAD, color, alpha: 1, key: `${ctx.def.id}_swing`, playerBody: 1 }, IAIDO_SWING_TIME);
  // 베기·찌르기·발도가 여러 적을 맞혔으면 나머지 적에게도 같은 타격 표시
  const mark = hit.visual;
  if ((rt.kind === 'arc' || rt.kind === 'line' || rt.kind === 'orbit') && mark.shape === 'circle' && mark.body)
    for (const e of hit.targets)
      if (e.id !== mark.body.enemyId) ctx.flash({ ...mark, x: e.x + jx * e.radius, y: e.y + jy * e.radius, radius: e.radius * ARC_MARK_SCALE, angle: Math.atan2(e.y - origin.y, e.x - origin.x) + (markAngle - angle), body: { enemyId: e.id, lift: 1 } });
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
  ctx.lockTargets(origin);
  for (const b of ctx.activeBehaviors()) {
    const hook = RUNTIME_BEHAVIORS[b.type].targetCount;
    if (hook) ctx.targetCount = hook(ctx, b.params, ctx.targetCount);
  }
  for (const b of ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onStart?.(ctx, b.params);

  const rt = def.runtime;
  const hits = Math.max(1, Math.round(skill.stats.hitCount));
  if (rt.kind === 'dash') {
    // 조준 방향으로 돌진 (경기장 밖으로는 나가지 않음). 도착하면 사거리 안의 적을 벰
    const from = { x: world.player.x, y: world.player.y };
    // 조준선 위에 적이 있으면 그 적의 뒤쪽 가장자리를 passBeyond만큼만 지나 멈춤 (보스 바로 너머에서 벰, 멀리 빠져나가 보스 둘레 위험 지대에 서지 않게)
    // 형태 변화의 최소 이동거리(연쇄 분신 minTravel): 가까운 적을 노려도 이만큼은 달려 돌진처럼 보이게 (2026-12-05)
    const minTravel = Math.max(0, ...ctx.activeBehaviors().map((b) => b.params.minTravel ?? 0));
    const delta = world.clampTravel(from.x, from.y, aimAngle, Math.max(minTravel, options.steered ? rt.distance : dashLength(world, from, aimAngle, rt)));
    const travel = skill.stats.castTime * rt.dashRatio;
    ctx.dashPath = { from, delta, travel };
    for (const b of ctx.activeBehaviors()) RUNTIME_BEHAVIORS[b.type].onDashStart?.(ctx, b.params);
    const bodyDash = options.allowEcho && !options.phantom;
    if (bodyDash) world.startDash(delta.x, delta.y, travel);
    // 분신 돌진: 본체 대신 캐릭터 분신이 달려가 벰 (그리기용)
    else if (options.phantom) ctx.spawn(new DashPhantom(from, delta, travel, skill.stats.castTime));
    const interval = (skill.stats.castTime - travel) / hits;
    const at = (w: World) => (bodyDash ? { x: w.player.x, y: w.player.y } : { x: from.x + delta.x, y: from.y + delta.y });
    for (let i = 0; i < hits; i++) {
      ctx.spawn(new DelayedAction(travel + i * interval, (w) => performAreaHit(ctx, at(w), 1, 'hit')));
    }
    ctx.spawn(new DelayedAction(travel + (hits - 1) * interval, (w) => ctx.deliveryEnd({ ...at(w), from })));
  } else if (rt.kind === 'orbit') {
    // 비검이 duration 동안 플레이어를 따라 돌며 타수만큼 나누어 벰 (시전이 끝나도 계속)
    // 형태 변화의 검진 전개(fieldDuration): 궤도가 그만큼 오래 머물며 같은 타격을 나눠 넣음 (설치형, 2026-12-13)
    const field = Math.max(0, ...ctx.activeBehaviors().map((b) => b.params.fieldDuration ?? 0));
    const duration = Math.max(rt.duration, field);
    const interval = duration / hits;
    ctx.orbit = ctx.spawn(new OrbitBlades(ctx, rt.radius, rt.blades, duration, field > 0));
    for (let i = 0; i < hits; i++) {
      ctx.spawn(new DelayedAction((i + 1) * interval, (w) => performAreaHit(ctx, { x: w.player.x, y: w.player.y }, 1, 'hit')));
    }
    ctx.spawn(new DelayedAction(duration, (w) => ctx.deliveryEnd({ x: w.player.x, y: w.player.y })));
  } else if (rt.kind !== 'projectile') {
    // 일직선 베기는 시전 시간의 앞부분 동안 기를 모은 뒤 벰
    const charge = rt.kind === 'line' ? skill.stats.castTime * rt.chargeRatio : 0;
    const interval = (skill.stats.castTime - charge) / hits;
    for (let i = 0; i < hits; i++) {
      ctx.spawn(new DelayedAction(charge + i * interval, (w) => performAreaHit(ctx, { x: w.player.x, y: w.player.y }, 1, 'hit')));
    }
    ctx.spawn(new DelayedAction(charge + (hits - 1) * interval, (w) => ctx.deliveryEnd({ x: w.player.x, y: w.player.y })));
    // 마무리 표시: 마지막 타격 때 이번 시전에 맞은 적마다 (연출만)
    if (rt.kind === 'arc' && rt.finishMark) {
      ctx.spawn(
        new DelayedAction(charge + (hits - 1) * interval, (w) => {
          for (const id of ctx.directByEnemy.keys()) {
            const e = w.enemies.find((x) => x.id === id);
            if (e?.alive) ctx.flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * FINISH_MARK_SCALE, color: '#ffffff', alpha: 1, key: `${def.id}_finish`, body: { enemyId: e.id, lift: 1 } }, w.config.effects.flashTime * 1.5);
          }
        }),
      );
    }
  } else {
    // 대상마다 유도 투사체 (첫 번째가 주 투사체). 사거리 안에 적이 없으면 조준 방향으로 직진
    const targets = ctx.selectTargets(origin, ctx.targetCount);
    const launches: (SimEnemy | undefined)[] = targets.length ? targets : [undefined];
    launches.forEach((target, i) => {
      ctx.spawn(new Projectile(ctx, { x: origin.x, y: origin.y }, aimAngle, target, rt.speed, rt.range, rt.radius, i === 0, hits));
    });
    for (const b of ctx.activeBehaviors()) {
      for (const x of RUNTIME_BEHAVIORS[b.type].extraLaunches?.(ctx, b.params, targets) ?? []) {
        ctx.spawn(new Projectile(ctx, { x: origin.x, y: origin.y }, aimAngle, x.target, rt.speed, rt.range, rt.radius, false, hits, x.scale));
      }
    }
  }

  world.addEffect(new CastTracker(ctx));
  return ctx;
}

/** 분신 돌진의 분신: travel초 동안 돌진 경로를 달리고, 시전이 끝날 때까지 도착 자리에서 옅어짐 (그리기용, 화면이 캐릭터 그림을 ghost 색으로 그림) */
const DASH_PHANTOM = { id: 'phantom_dash', motion: 'dash', alpha: 0.85 };
export class DashPhantom implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly from: Vec,
    private readonly delta: Vec,
    private readonly travel: number,
    private readonly life: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    if (this.age >= this.life) this.done = true;
  }
  visuals(): Visual[] {
    const u = Math.min(1, this.age / Math.max(1e-6, this.travel));
    const fade = this.age <= this.travel ? 1 : Math.max(0, 1 - (this.age - this.travel) / Math.max(1e-6, this.life - this.travel));
    return [{ shape: 'circle', x: this.from.x + this.delta.x * u, y: this.from.y + this.delta.y * u, radius: 1, angle: Math.atan2(this.delta.y, this.delta.x), color: '#ffffff', alpha: DASH_PHANTOM.alpha * fade, t: u, ghost: { ultId: DASH_PHANTOM.id, motion: DASH_PHANTOM.motion } }];
  }
}

/** 부유검: 플레이어 주변을 도는 비검 (그리기용, 끝나면 시전 완료 판정에 포함) */
export class OrbitBlades implements Effect {
  done = false;
  private age = 0;
  /** 검진 포위: 비검마다 공통 회전각에 더하는 자리 각도 (같은 대상을 도는 모든 비검이 원주를 n등분하도록 서서히 맞춤) */
  private slots: number[] | null = null;
  /** 지금 대상에게 날아가 있는 비검 (타격마다 갱신) */
  private dart: { targets: SimEnemy[]; age: number } | null = null;
  constructor(
    readonly ctx: CastContext,
    private readonly radius: number,
    private readonly blades: number,
    private readonly duration: number,
    /** 검진 전개: 오래 머무는 검진. 시전이 겹쳐도 검진은 하나로 보임(가장 먼저 시전한 것만 그림, 같은 시계로 돌아 이어짐) */
    private readonly field = false,
  ) {}

  /** 검진 전개에서 그려지는 검진 (같은 스킬의 살아 있는 검진 중 가장 먼저 시전한 것) */
  private lead(world: World): OrbitBlades {
    if (!this.field) return this;
    let lead: OrbitBlades = this;
    for (const e of world.effects)
      if (e instanceof OrbitBlades && e.field && !e.done && e.ctx.skill.skillId === this.ctx.skill.skillId && e.ctx.castId < lead.ctx.castId) lead = e;
    return lead;
  }

  /** 검진 포위 비검 수 (기본 + 보조무기 추가분) */
  get cageBlades(): number {
    return Math.round(this.blades) + Math.round(this.ctx.extraBlades);
  }

  /** 타격: 비검이 대상마다 하나씩 날아가 꽂혔다가 궤도로 돌아옴 (대상이 비검보다 많으면 비검이 갈라져 더 나감) */
  fire(targets: SimEnemy[]): void {
    this.lead(this.ctx.world).dart = targets.length ? { targets, age: 0 } : null;
  }

  update(dt: number, world: World): void {
    this.age += dt;
    if (this.age >= this.duration) this.done = true;
    if (this.dart) {
      this.dart.age += dt;
      if (this.dart.age >= this.ctx.config.effects.orbitDart) this.dart = null;
    }
    const target = this.ctx.encircleTarget?.();
    if (!target || this.done) return;
    // 같은 대상을 둘러싼 포위(먼저 시전한 순)의 비검을 모두 세어, 이 포위의 비검이 맡을 n등분 자리
    const cages = world.effects
      .filter((e): e is OrbitBlades => e instanceof OrbitBlades && !e.done && e.ctx.encircleTarget?.() === target)
      .sort((a, b) => a.ctx.castId - b.ctx.castId);
    const total = cages.reduce((sum, c) => sum + c.cageBlades, 0);
    let start = 0;
    for (const c of cages) {
      if (c === this) break;
      start += c.cageBlades;
    }
    const want = Array.from({ length: this.cageBlades }, (_, k) => ((start + k) / total) * Math.PI * 2);
    if (!this.slots) {
      this.slots = want;
      return;
    }
    // 포위가 생기거나 끝나 자리가 바뀌면 튀지 않고 서서히 옮겨 감
    const rate = Math.min(1, dt * this.ctx.config.effects.encircleReflow);
    this.slots = this.slots.map((s, k) => s + Math.atan2(Math.sin(want[k]! - s), Math.cos(want[k]! - s)) * rate);
  }
  visuals(world: World): Visual[] {
    const cage = this.encircleVisuals(world);
    if (cage) return cage;
    if (this.lead(world) !== this) return [];
    const r = this.radius;
    const spin = this.ctx.config.effects.orbitSpin;
    const color = this.ctx.config.colors.orbit ?? '#ff6ad5';
    const p = world.player;
    const n = Math.round(this.blades);
    const orbitAt = (k: number) => {
      const a = (this.field ? world.time : this.age) * spin + ((k % n) / n) * Math.PI * 2;
      return { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, a };
    };
    // 날아가 있는 비검: 0 → 대상 → 0 (가는 동안 칼끝이 대상을, 돌아올 때는 궤도를 향함)
    const dart = this.dart;
    const u = dart ? Math.sin((Math.PI * dart.age) / this.ctx.config.effects.orbitDart) : 0;
    const outgoing = dart ? dart.age < this.ctx.config.effects.orbitDart / 2 : false;
    const count = Math.max(n, dart?.targets.length ?? 0);
    return Array.from({ length: count }, (_, k): Visual => {
      const o = orbitAt(k);
      const t = dart?.targets[k];
      if (t) {
        const heading = Math.atan2(t.y - o.y, t.x - o.x) + (outgoing ? 0 : Math.PI);
        return { shape: 'circle', x: o.x + (t.x - o.x) * u, y: o.y + (t.y - o.y) * u, radius: 8, color, alpha: 0.9, angle: heading + Math.PI / 2, key: 'orbit_blade', age: this.age, body: { enemyId: t.id, lift: u } };
      }
      // 대상보다 비검이 많으면 남는 비검은 계속 돎. 대상이 더 많을 때 갈라져 나온 비검은 꽂히는 동안만 보임
      // 비검은 도는 방향(접선)을 향함
      return { shape: 'circle', x: o.x, y: o.y, radius: 8, color, alpha: k < n ? 0.9 : 0, angle: o.a + Math.PI / 2, key: 'orbit_blade', age: this.age };
    });
  }

  /**
   * 검진 포위: 처음 encircleLaunch초 동안 비검이 플레이어에게서 사출되어 대상 둘레로 날아가 자리 잡고,
   * 그 뒤 대상 몸 둘레(몸 반지름 + encircleGap)를 돌며 타격 시각마다 한 자루씩 차례로 중심까지 찔러 들어갔다 빠짐.
   * 회전 중심은 대상의 몸통 중심 (화면이 body 정보로 올려 그림). 회전 반경은 그리지 않음.
   * 같은 대상을 도는 모든 비검이 원주를 n등분 (slots). 대상이 없으면 undefined (평소 궤도로 그림)
   */
  private encircleVisuals(world: World): Visual[] | undefined {
    const target = this.ctx.encircleTarget?.();
    if (!target) return undefined;
    const fx = this.ctx.config.effects;
    const n = this.cageBlades;
    const interval = this.duration / Math.max(1, Math.round(this.ctx.skill.stats.hitCount));
    const beat = Math.floor(this.age / interval);
    const phase = (this.age % interval) / interval;
    const ring = target.radius + fx.encircleGap;
    const color = this.ctx.config.colors.orbit ?? '#ff6ad5';
    // 사출: 0 → 1 (끝으로 갈수록 느려짐)
    const launch = Math.min(1, this.age / fx.encircleLaunch);
    const ease = 1 - (1 - launch) * (1 - launch);
    const p = world.player;
    const visuals: Visual[] = Array.from({ length: n }, (_, k) => {
      // 모든 포위가 같은 시계(world.time)로 돌아야 n등분 간격이 유지됨
      const a = world.time * fx.orbitSpin + (this.slots?.[k] ?? (k / n) * Math.PI * 2);
      // 다음 타격을 맡은 비검은 간격 끝 무렵 안으로 파고들고, 방금 찌른 비검은 간격 초반에 밖으로 빠짐
      let depth = 0;
      if (k === beat % n && phase > 1 - fx.encircleDart) depth = (phase - (1 - fx.encircleDart)) / fx.encircleDart;
      if (beat > 0 && k === (beat - 1) % n && phase < fx.encircleDart) depth = 1 - phase / fx.encircleDart;
      const r = ring - (ring - target.radius * 0.3) * depth;
      const ringX = target.x + Math.cos(a) * r;
      const ringY = target.y + Math.sin(a) * r;
      const body = { enemyId: target.id, lift: ease };
      if (launch < 1) {
        // 플레이어에게서 자기 자리로 날아가는 중: 비검 끝이 날아가는 방향을 향함
        const heading = Math.atan2(ringY - p.y, ringX - p.x);
        return { shape: 'circle', x: p.x + (ringX - p.x) * ease, y: p.y + (ringY - p.y) * ease, radius: 8, color, alpha: 0.9, angle: heading + Math.PI / 2, key: 'orbit_blade', age: this.age, body };
      }
      // 비검 끝이 대상 중심을 향함
      return { shape: 'circle', x: ringX, y: ringY, radius: 8, color, alpha: 0.9, angle: a + Math.PI * 1.5, key: 'orbit_blade', age: this.age, body };
    });
    return visuals;
  }
}

/**
 * 투사체. 대상이 있으면 그 적을 따라가(유도) 맞으면 타수만큼 적중, 대상이 없으면 조준 방향으로 직진해 처음 맞은 적에게 적중.
 * 주 투사체가 끝나면 끝 위치 훅 호출
 */
export class Projectile implements Effect {
  done = false;
  private x: number;
  private y: number;
  private travelled = 0;
  private age = 0;
  private heading: number;
  /** 꼬리 잔상: 최근 위치 (그리기용, 최신이 앞) */
  private trail: { x: number; y: number; heading: number }[] = [];
  /** 이 투사체(갈래)가 적에게 준 직접 피해 (집속 추가분 포함) — 회귀 잔상이 이만큼 다시 벰 */
  readonly dealtByEnemy = new Map<number, number>();
  constructor(
    private readonly ctx: CastContext,
    private readonly from: Vec,
    angle: number,
    private readonly target: SimEnemy | undefined,
    private readonly speed: number,
    private readonly range: number,
    private readonly radius: number,
    private readonly primary: boolean,
    private readonly hits: number,
    /** 이 투사체만의 피해 배율 (남는 갈래 등) */
    private readonly damageScale = 1,
  ) {
    this.x = from.x;
    this.y = from.y;
    this.heading = target ? Math.atan2(target.y - from.y, target.x - from.x) : angle;
  }

  update(dt: number, world: World): void {
    this.age += dt;
    if (this.target && !this.target.alive) {
      this.finish();
      return;
    }
    if (this.target) this.heading = Math.atan2(this.target.y - this.y, this.target.x - this.x);
    this.trail.unshift({ x: this.x, y: this.y, heading: this.heading });
    if (this.trail.length > TRAIL_LENGTH) this.trail.pop();
    const step = this.speed * dt;
    this.x += Math.cos(this.heading) * step;
    this.y += Math.sin(this.heading) * step;
    this.travelled += step;
    const touching = (e: SimEnemy) => Math.hypot(e.x - this.x, e.y - this.y) <= e.radius + this.radius;
    const hitEnemy = this.target ? (touching(this.target) ? this.target : undefined) : world.aliveEnemies().find(touching);
    if (hitEnemy) {
      const damage = this.ctx.hitDamage * this.ctx.projectileDamageScale * this.damageScale;
      for (let i = 0; i < this.hits; i++) {
        const pulse = this.ctx.newPulse();
        this.ctx.deal(hitEnemy, damage, 'hit', pulse);
        this.credit(hitEnemy.id, damage);
        // 집중형 검기: 맞은 자리 주변 적에게 주변 타격 (이 갈래가 준 피해로 기록 → 회귀 잔상이 다시 벰)
        if (this.primary) dealSplash(this.ctx, hitEnemy, [hitEnemy], this.ctx.hitDamage, 'hit', pulse, (e, amount) => this.credit(e.id, amount));
      }
      if (this.primary) {
        for (const b of this.ctx.activeBehaviors()) {
          RUNTIME_BEHAVIORS[b.type].onPrimaryHit?.(this.ctx, b.params, hitEnemy, (amount) => this.credit(hitEnemy.id, amount));
        }
      }
      // 적중 폭발 (그리기용)
      this.ctx.flash(
        { shape: 'circle', x: hitEnemy.x, y: hitEnemy.y, radius: hitEnemy.radius * IMPACT_SCALE, angle: this.heading, color: '#ffffff', alpha: 1, key: `${this.ctx.def.id}_impact`, body: { enemyId: hitEnemy.id, lift: 1 } },
        this.ctx.config.effects.flashTime * 1.4,
      );
      this.finish();
    } else if (this.travelled >= this.range * (this.target ? 2 : 1)) {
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
    const colorKey = tags.includes('split') ? 'split' : 'base';
    const color = this.ctx.config.colors[colorKey] ?? '#fff';
    // 가슴 높이로 날아감 (발 위치 좌표를 몸 높이만큼 올려 그림). 꼬리 잔상은 오래된 것일수록 옅게(t가 클수록 사라짐)
    const trail: Visual[] = this.trail.map((p, i) => ({
      shape: 'circle', x: p.x, y: p.y, radius: this.radius, color, alpha: 0.6, angle: p.heading, key: `${this.ctx.def.id}_trail`,
      t: TRAIL_FADE_FROM + ((1 - TRAIL_FADE_FROM) * (i + 1)) / (TRAIL_LENGTH + 1), playerBody: 1,
    }));
    return [
      ...trail.reverse(),
      { shape: 'circle', x: this.x, y: this.y, radius: this.radius, color, alpha: 0.9, angle: this.heading, key: this.ctx.def.id, age: this.age, playerBody: 1 },
    ];
  }
}

/** 돌진 거리: 조준선(폭 width) 위 가장 가까운 적의 뒤쪽 가장자리 + passBeyond까지, 없으면 distance (distance를 넘지 않음) */
function dashLength(world: World, from: { x: number; y: number }, angle: number, rt: { distance: number; width: number; passBeyond?: number }): number {
  if (rt.passBeyond === undefined) return rt.distance;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let best = rt.distance;
  for (const e of world.aliveEnemies()) {
    const dx = e.x - from.x;
    const dy = e.y - from.y;
    const along = dx * ux + dy * uy;
    const across = Math.abs(-dx * uy + dy * ux);
    if (along <= 0 || across > e.radius + rt.width / 2) continue;
    best = Math.min(best, along + e.radius + rt.passBeyond);
  }
  return best;
}

/**
 * 근접 그림이 닿을 거리: 기본 크기(base)보다 작지 않게, 맞은 적의 먼 쪽 몸 가장자리까지, 판정 사거리(range)를 넘지 않게
 * (판정은 사거리 안 유도 타격이라, 그림을 실제로 맞은 적까지 늘려 멀리서 혼자 맞는 느낌을 없앰, 2026-12-04)
 */
function reachOf(origin: Vec, targets: SimEnemy[], base: number, range: number): number {
  const far = targets.reduce((m, e) => Math.max(m, Math.hypot(e.x - origin.x, e.y - origin.y) + e.radius), 0);
  return Math.max(base, Math.min(range, far));
}
