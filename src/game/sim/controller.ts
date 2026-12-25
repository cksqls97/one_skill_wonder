import { KILL_RESET } from '../../core/combat/behaviors';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import type { BehaviorType, SkillChargeMechanic, SkillDef, SkillMechanicDef } from '../../core/data/types';
import type { SkillResult } from '../../core/modifiers/pipeline';
import { executeCast, pickTargets, type CastContext } from './cast';
import { executeUltimate, type UltimateTiming } from './ultimate';
import type { AimAssistDef } from './config';
import { DelayedAction, Flash, type Effect, type SimEnemy, type Visual, type World } from './world';

/** 자동 조준 결과 (화면이 대상 표시에 씀) */
export type AimAssistTarget =
  | { type: 'strongest'; x: number; y: number; enemy: SimEnemy }
  | { type: 'cluster'; x: number; y: number; members: SimEnemy[]; radius: number };

/** 스킬 키 입력 상태 (자동 로테이션은 없음 = 탭) */
export interface CastInput {
  /** 키를 누르고 있음 (차징을 시작함) */
  held?: boolean;
  /** 이번 프레임에 새로 누름 (결정타) */
  fresh?: boolean;
  /** 지금 누르고 있는 이동 방향 (조향 돌진: 그 형태 변화가 켜진 스킬은 조준 대신 이 방향으로) */
  steer?: { x: number; y: number };
  /** steer로 방향을 잡은 시전 (autoCast가 채움) */
  steered?: boolean;
  /** 분신 돌진으로 쓰는 시전 (autoCast가 채움) */
  phantom?: boolean;
}

const STEER_DASH: BehaviorType = 'steer_dash';
const PHANTOM_DASH: BehaviorType = 'phantom_dash';

/**
 * 손 조작 화면 신호 (화면이 그림):
 * - band: center(적 ID 또는 'player') 둘레 몸 가장자리 기준 min~max 띠, active = 지금 범위 안 (거리 집중, 날끝)
 * - approach: 대상 둘레로 좁혀 드는 고리, progress 1 = 결정타 순간(판정선에 닿아 멈춤), windowFrac = 성공 구간이 시작되는 진행도 거리(1 - windowFrac부터),
 *   inWindow = 지금 누르면 성공, result = 판정 뒤 잠깐 결과 (결정타)
 * - reversal: 충전된 동안 돌진 중, angle = 눌러야 할 방향(돌진 반대), state = ready(지금 누르면 됨)·queued(예약됨, 대상을 지나면 되베기)·done(성공) (반전 베기)
 */
export type MechanicCue =
  | { type: 'band'; skillId: string; center: number | 'player'; min: number; max: number; active: boolean }
  | { type: 'approach'; skillId: string; enemyId: number; progress: number; windowFrac: number; inWindow: boolean; result: 'pending' | 'done' | 'missed' }
  | { type: 'reversal'; skillId: string; enemyId: number; angle: number; state: 'ready' | 'queued' | 'done' };

/** 반전 베기: 돌진 시전 하나의 판정 (대상을 지나는 시각, 시전 끝, 돌진 방향) */
interface ReversalState {
  ctx: CastContext;
  skillId: string;
  target: SimEnemy;
  passAt: number;
  /** 돌진 이동이 끝나는 시각 (예약된 되베기는 이때 출발) */
  dashEnd: number;
  end: number;
  dir: number;
  state: 'pending' | 'queued' | 'done' | 'expired';
  resolvedAt: number;
}
/** 반전 베기 추가 피해의 피해 숫자 강조 배율 */
const REVERSAL_EMPHASIS = 1.6;
/** 반전 관통 표시 크기 (대상 반지름 대비), 마지막 X자 표시 크기 */
const REVERSAL_MARK_SCALE = 2.2;
const REVERSAL_CROSS_SCALE = 3;
/** 반전 베기 분신 그림 (잔상 색 키: visuals.json ultimate.ghost.tints, 나타나는 동안·관통하는 동안 캐릭터 동작) */
const REVERSAL_TINT = 'reversal';
const REVERSAL_SUMMON_MOTION = 'idle';
const REVERSAL_RUN_MOTION = 'dash';
/** 반전 베기 타격감 이벤트 (visuals.json ultimate.impacts): 분신이 나타날 때, 관통할 때 */
const REVERSAL_SUMMON_IMPACT = 'hit';
const REVERSAL_IMPACT = 'reversal';

/**
 * 반전 베기 궤적: drawAt초에 베고 지나간 자리에 그려져(draw초 동안 그어짐) burstAt초까지 남아 있다가,
 * 터지는 순간 밝게 번쩍이고 fade초에 걸쳐 사라짐 (이펙트 시트의 앞 프레임 = 그어짐·남음, 뒤 프레임 = 터지며 사라짐)
 */
class ReversalTrail implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly line: { x1: number; y1: number; x2: number; y2: number; width: number },
    private readonly key: string,
    private readonly drawAt: number,
    private readonly draw: number,
    private readonly burstAt: number,
    private readonly fade: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    if (this.age >= this.burstAt + this.fade) this.done = true;
  }
  visuals(): Visual[] {
    const a = this.age;
    if (a < this.drawAt) return [];
    let t: number;
    let alpha = 1;
    if (a < this.drawAt + this.draw) t = (TRAIL_HOLD_T * (a - this.drawAt)) / this.draw;
    else if (a < this.burstAt) {
      t = TRAIL_HOLD_T;
      // 남아 있는 동안 은은하게 일렁임
      alpha = 1 - TRAIL_PULSE * (0.5 + 0.5 * Math.sin((a - this.drawAt) * TRAIL_PULSE_SPEED));
    } else t = TRAIL_HOLD_T + (1 - TRAIL_HOLD_T) * Math.min(1, (a - this.burstAt) / this.fade);
    // 가는 빛 줄기 위에 더 가늘고 밝은 심을 겹쳐 날카롭게
    return [
      { shape: 'line', ...this.line, color: '#ffffff', alpha, t, key: this.key },
      { shape: 'line', ...this.line, color: '#ffffff', alpha, t, key: `${this.key}${TRAIL_CORE_SUFFIX}` },
    ];
  }
}
/** 궤적이 남아 있는 동안의 시트 진행도(이 프레임에 머묾)와 일렁임 */
const TRAIL_HOLD_T = 0.45;
const TRAIL_PULSE = 0.25;
const TRAIL_PULSE_SPEED = 14;
/** 반전 베기 궤적 이펙트 키 (visuals.json fx, 가는 줄기와 그 심) */
const REVERSAL_TRAIL_KEY = 'reversal_trail';
const TRAIL_CORE_SUFFIX = '_core';

/** 반전 베기 분신: wait초 동안 from에서 천천히 나타난 뒤(멈춘 시간 속에서 대기), run초 동안 from → to로 베고 지나간 뒤 사라짐 */
class ReversalClone implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly from: { x: number; y: number },
    private readonly to: { x: number; y: number },
    private readonly appear: number,
    private readonly wait: number,
    private readonly run: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    if (this.age >= this.wait + this.run) this.done = true;
  }
  visuals(): Visual[] {
    const angle = Math.atan2(this.to.y - this.from.y, this.to.x - this.from.x);
    if (this.age < this.wait) {
      // 서서히 나타남 (appear초에 걸쳐), 대상 쪽을 보고 섬
      const a = Math.min(1, this.age / this.appear);
      return [{ shape: 'circle', x: this.from.x, y: this.from.y, radius: 1, angle, color: '#ffffff', alpha: 0.85 * a * a, t: (this.age % 0.6) / 0.6, ghost: { ultId: REVERSAL_TINT, motion: REVERSAL_SUMMON_MOTION } }];
    }
    const u = Math.min(1, (this.age - this.wait) / this.run);
    return [{ shape: 'circle', x: this.from.x + (this.to.x - this.from.x) * u, y: this.from.y + (this.to.y - this.from.y) * u, radius: 1, angle, color: '#ffffff', alpha: 0.95 * (1 - u * u * u), t: u, ghost: { ultId: REVERSAL_TINT, motion: REVERSAL_RUN_MOTION } }];
  }
}

/** 이어 쓰는 시전으로 보는 틈(초): 앞 시전 잠금이 끝난 뒤 이 안에 시작한 시전은 잠금을 앞 잠금 끝부터 셈 */
const LOCK_CARRY = 0.034;

/** 결정타 표시 크기(맞은 적 반지름 대비)와 피해 숫자 강조 배율 */
const FINISHER_MARK_SCALE = 2.6;
const FINISHER_EMPHASIS = 1.6;
/** 결정타 판정 결과(성공·실패)를 화면에 남겨 두는 시간(초) */
const FINISHER_RESULT_TIME = 0.35;
/** 결정타 추가 피해는 시전이 끝나고 이만큼 뒤 (끝날 때 터지는 형태 변화 피해까지 센 뒤) */
const FINISHER_AFTER = 0.05;



/**
 * 차징 진행: 누르고 있는 동안(SkillController.chargeHeld) 기를 모으고, 떼거나 가득 찬 뒤 maxHold가 지나면 시전.
 * minCharge: 원래 모으는 구간(일직선 베기의 시전 시간 × chargeRatio). 이만큼은 항상 모은 뒤 시전
 */
export class Charge implements Effect {
  done = false;
  age = 0;
  constructor(
    private readonly controller: SkillController,
    readonly skillId: string,
    readonly minCharge: number,
    readonly mechanic: SkillChargeMechanic,
  ) {}
  /** 모은 비율 0~1 (원래 모으는 구간 뒤부터) */
  get ratio(): number {
    return Math.min(1, Math.max(0, (this.age - this.minCharge) / this.mechanic.chargeTime));
  }
  get full(): boolean {
    return this.ratio >= 1;
  }
  update(dt: number, world: World): void {
    this.age += dt;
    if (this.done) return;
    const overHeld = this.age >= this.minCharge + this.mechanic.chargeTime + this.mechanic.maxHold;
    if (this.age >= this.minCharge && (!this.controller.chargeHeld || overHeld)) {
      this.done = true;
      this.controller.releaseCharge(world, this);
    } else this.controller.holdCharge(world, this);
  }
  visuals(): Visual[] {
    return [];
  }
}

/**
 * 플레이어의 스킬 사용 상태 (쿨타임, 시전 중 잠금).
 * 최종 수치는 장비가 바뀔 때 setEvaluation으로만 받고, 매 프레임 계산하지 않습니다.
 */
export class SkillController {
  private skills = new Map<string, { def: SkillDef; result: SkillResult }>();
  private attack = 0;
  private cooldownUntil = new Map<string, number>();
  private castLockUntil = 0;
  /** 기준 상황별 최적 로테이션 우선순위 (효율 높은 순, 실제로 쓰는 스킬만) */
  private priorities = new Map<string, string[]>();
  evaluation: Evaluation | null = null;
  /**
   * 마지막으로 시작한 시전 (화면이 캐릭터 동작을 재생할 때 씀).
   * focusId: 궁극기 주 대상. 시전하는 동안 캐릭터와 시전 연출이 시전 때 방향(aim)이 아니라 이 적을 바라봄
   */
  lastCast: { castNo: number; skillId: string; at: number; castTime: number; aim: number; ultimateId?: string; focusId?: number; phantom?: boolean } | null = null;
  private castNo = 0;
  private ultimateUntil = 0;
  /** 진행 중인 일반 시전 (구르기로 끊을 때) */
  private currentCast: CastContext | null = null;
  /** 진행 중인 차징 (없으면 null) */
  charge: Charge | null = null;
  /** 화면이 매 프레임 넣음: 차징 중인 스킬 키를 누르고 있는지 */
  chargeHeld = false;
  /** 손 조작 화면 신호 (없으면 null) */
  cue: MechanicCue | null = null;
  /** 거리 집중 (0~1) */
  focus = 0;
  /** 공전: 지난 프레임의 캐릭터 위치 (둘레를 도는 속도를 잼) */
  private lastPos: { x: number; y: number } | null = null;
  /** 결정타: 진행 중인 시전, 시작·마지막 타격 시각, 상태 */
  private finisher: { ctx: CastContext; skillId: string; start: number; at: number; state: 'pending' | 'done' | 'missed'; resolvedAt: number } | null = null;

  /** 반전 베기: 지금 돌진과 바로 전 돌진 (전 돌진이 끝난 직후 늦게 누른 입력은 전 돌진 몫) */
  private reversal: ReversalState | null = null;
  private prevReversal: ReversalState | null = null;
  /** 반전 베기가 다시 충전되는 시각 (이때부터 쓸 수 있음) */
  private reversalReadyAt = 0;
  /** 게이지 표시용 지금 시각 (tick에서 넣음) */
  private gaugeTime = 0;

  /** 연계: 강화된 시전이 남은 횟수 */
  weaveStacks = 0;
  /** 마지막으로 쓴 궁극기의 시전 시각과 시간표 (화면 연출) */
  lastUltimate: { at: number; timing: UltimateTiming } | null = null;

  constructor(private readonly data: GameData) {}

  /** 디버그: 모든 스킬과 궁극기의 쿨타임을 바로 끝냄 (시전 중인 동작은 그대로) */
  resetCooldowns(): void {
    this.cooldownUntil.clear();
    this.ultimateUntil = 0;
  }

  /** 궁극기 쿨타임만 바로 끝냄 (출정 소탕/결투 형태 전환, 2026-12-08) */
  resetUltimateCooldown(): void {
    this.ultimateUntil = 0;
  }

  /** 궁극기가 아직 진행 중인지 (시전 잠금·연타·마무리·화면 연출·버프가 끝나기 전) */
  ultimateActive(world: World): boolean {
    const u = this.lastUltimate;
    if (!u) return false;
    const t = u.timing;
    return world.ultimateRunning() || world.time < u.at + Math.max(t.lock, t.dimUntil, t.hitsUntil, t.finishAt ?? 0);
  }

  /**
   * 진행 중인 궁극기를 즉시 끊고 원래 상태로 (2026-12-13: 궁극기가 끝나기 전에 소탕 ↔ 방화벽으로 바뀔 때).
   * 남은 타격·마무리·시간 정지·이동 잠금·변신·버프가 모두 사라지고 쿨타임도 돌아옴. 끊었으면 true
   */
  cancelUltimate(world: World): boolean {
    if (!this.ultimateActive(world)) return false;
    world.cancelUltimateEffects();
    this.charge = null;
    this.currentCast = null;
    this.castLockUntil = Math.min(this.castLockUntil, world.time);
    this.ultimateUntil = 0;
    this.lastUltimate = null;
    world.player.invulnUntil = Math.min(world.player.invulnUntil, world.time + this.data.raw.ultimates.invulnAfter);
    if (this.lastCast && this.lastCast.at + this.lastCast.castTime > world.time) this.lastCast = { ...this.lastCast, castTime: Math.max(0, world.time - this.lastCast.at) };
    return true;
  }

  /** 궁극기 쿨타임 남은 시간 (궁극기가 없으면 0) */
  ultimateCooldownLeft(world: World): number {
    return Math.max(0, this.ultimateUntil - world.time);
  }

  /** 보스 단계 전환 중에는 궁극기를 못 씀: 무적이라 그대로 버려지므로 쿨타임을 쓰지 않고 막아 둠 */
  ultimateBlocked(world: World): boolean {
    return world.enemies.some((e) => e.alive && e.kind === 'boss' && world.invulnerable(e));
  }

  /**
   * 궁극기 (R). 무기·보조무기 방향에 따라 정해지고(evaluate의 ultimateFor) 장비로 강화되지 않음.
   * 다른 스킬을 시전하거나 누르고 있는(차징) 중이면 그 시전을 끊고 바로 씀 (2026-12-05, 구르기와 같은 끊기). 궁극기 중·시간이 멈춘 동안은 못 씀.
   * 자동 로테이션은 궁극기를 쓰지 않음 (이론 전투력과 비교하는 측정이 흔들리지 않게)
   */
  tryUltimate(world: World, aimAngle: number): boolean {
    const ult = this.evaluation?.ultimate;
    if (!ult || world.isDown() || this.ultimateCooldownLeft(world) > 0 || world.time < world.freezeUntil || this.ultimateBlocked(world)) return false;
    if (this.isCasting(world)) {
      if (this.lastCast?.ultimateId) return false;
      this.cancelCast(world);
    }
    const file = this.data.raw.ultimates;
    const timing = world.asUltimate(() => executeUltimate(world, file, ult.def, ult.damage, aimAngle, { skill: (id) => this.skills.get(id) }));
    this.castLockUntil = world.time + timing.lock;
    this.ultimateUntil = world.time + file.cooldown;
    this.lastUltimate = { at: world.time, timing };
    // 궁극기 무적: 시전 중(lock과 화면 어둡게 중 긴 쪽) + 그 뒤 invulnAfter초
    world.grantInvuln(Math.max(timing.lock, timing.dimUntil) + file.invulnAfter);
    // 캐릭터 동작은 궁극기의 기준 스킬 동작으로
    this.lastCast = { castNo: ++this.castNo, skillId: ult.def.skillId, at: world.time, castTime: timing.lock, aim: aimAngle, ultimateId: ult.def.id, focusId: timing.focusId };
    return true;
  }

  setEvaluation(ev: Evaluation): void {
    this.evaluation = ev;
    this.attack = ev.character.attack;
    this.skills = new Map(ev.skills.map((s) => [s.skillId, { def: this.data.skills.get(s.skillId)!, result: s }]));
    this.priorities = new Map(
      ev.scenarios.map((sc) => [sc.scenario.id, sc.rotation.usage.filter((u) => u.castsPerSecond > 0).map((u) => u.skillId)]),
    );
  }

  /** 자동 로테이션이 쓸 스킬을 제한 (보정 측정에서 다른 스킬이 배치를 흔들지 않게) */
  restrictTo(skillIds: string[]): void {
    for (const [scenario, ids] of this.priorities) this.priorities.set(scenario, ids.filter((id) => skillIds.includes(id)));
  }

  skillIds(): string[] {
    return [...this.skills.keys()];
  }

  /** 남은 쿨타임을 지금 쿨타임 이하로 (형태가 바뀌어 쿨타임이 짧아졌을 때: 결투 형태의 긴 쿨을 소탕 형태로 들고 오지 않게) */
  capCooldowns(now: number): void {
    for (const [id, until] of this.cooldownUntil) {
      const s = this.skills.get(id);
      const cd = s?.result.stats.cooldown;
      // 처치 초기화 스킬은 형태가 바뀌어 그 형태가 되는 순간 바로 쓸 수 있게 (방화벽의 긴 쿨타임을 소탕 구간으로 들고 오지 않게)
      if (s?.result.behaviors.some((b) => b.type === KILL_RESET)) this.cooldownUntil.set(id, now);
      else if (cd !== undefined && until - now > cd) this.cooldownUntil.set(id, now + cd);
    }
  }

  /** 처치 초기화로 쿨타임이 돌아온 마지막 시각 (화면이 스킬 슬롯을 번쩍임) */
  killResetAt = -Infinity;

  cooldownLeft(world: World, skillId: string): number {
    return Math.max(0, (this.cooldownUntil.get(skillId) ?? 0) - world.time);
  }

  /**
   * 구르기 (적의 위협): 시전 중이어도 바로 구르고, 그 시전의 남은 타격·차징은 끊김 (손해가 곧 대가).
   * 궁극기를 쓰는 동안이나 시간이 멈춘 동안에는 구를 수 없음
   */
  dodge(world: World, angle: number): boolean {
    if (!world.canDodge()) return false;
    if (this.lastCast?.ultimateId && this.isCasting(world)) return false;
    this.cancelCast(world);
    return world.startDodge(angle);
  }

  /** 지금 시전을 끊음 (구르기·기상기, 쓰러짐) */
  private cancelCast(world: World): void {
    if (this.charge) {
      this.charge.done = true;
      this.charge = null;
      world.moveScale = 1;
    }
    if (this.isCasting(world) && this.currentCast) {
      for (const c of this.currentCast.children) if (c instanceof DelayedAction) c.done = true;
    }
    this.castLockUntil = Math.min(this.castLockUntil, world.time);
    // 캐릭터 시전 동작도 여기서 끝
    if (this.lastCast && this.lastCast.at + this.lastCast.castTime > world.time) this.lastCast = { ...this.lastCast, castTime: Math.max(0, world.time - this.lastCast.at) };
  }

  isCasting(world: World): boolean {
    // 배치를 바꿔 효과가 지워졌으면 차징도 끝 (잠금이 풀리지 않는 일이 없게)
    if (this.charge && !world.effects.includes(this.charge)) {
      this.charge = null;
      this.castLockUntil = 0;
      world.moveScale = 1;
    }
    return world.time < this.castLockUntil;
  }

  /** 지금 장비에서 이 스킬에 붙는 손 조작 (그 스킬의 a 무기를 꼈을 때만, 없으면 undefined) */
  mechanicFor(skillId: string): SkillMechanicDef | undefined {
    const w = this.evaluation?.weapon;
    if (!w || w.skillId !== skillId || w.dir !== 'a') return undefined;
    return this.skills.get(skillId)?.def.mechanics?.a;
  }

  /** 지금 장비의 손 조작 (a 무기의 스킬) */
  private activeMechanic(): { skillId: string; mechanic: SkillMechanicDef } | undefined {
    const w = this.evaluation?.weapon;
    const m = w && this.mechanicFor(w.skillId);
    return m && w ? { skillId: w.skillId, mechanic: m } : undefined;
  }

  /** 손 조작 게이지 (화면 표시용): 차징 비율, 거리 집중, 연계 남은 횟수 / 최대 */
  mechanicGauge(): { progress: number; full: boolean } | null {
    const c = this.charge;
    if (c && !c.done) return { progress: c.age >= c.minCharge ? c.ratio : 0, full: c.full };
    const m = this.activeMechanic()?.mechanic;
    if ((m?.type === 'distance' || m?.type === 'revolve') && this.focus > 0) return { progress: this.focus, full: this.focus >= 1 };
    if (m?.type === 'weave' && this.weaveStacks > 0) return { progress: this.weaveStacks / m.stacks, full: this.weaveStacks >= m.stacks };
    if (m?.type === 'reversal') {
      const left = Math.max(0, this.reversalReadyAt - this.gaugeTime);
      return { progress: 1 - left / m.recharge, full: left === 0 };
    }
    return null;
  }

  /** 그 스킬이 맞힐 수 있는 거리 (투사체는 날아가는 거리, 돌진은 돌진 거리 + 사거리, 그 외 다수기 사거리) */
  private reachOf(skillId: string): number {
    const s = this.skills.get(skillId)!;
    const rt = s.def.runtime;
    if (rt.kind === 'projectile') return rt.range;
    if (rt.kind === 'dash') return rt.distance + s.def.range * s.result.stats.areaScale;
    return s.def.range * s.result.stats.areaScale;
  }

  /** 대상과의 거리 (몸 가장자리 기준) */
  private static gap(world: World, e: SimEnemy): number {
    return Math.hypot(e.x - world.player.x, e.y - world.player.y) - e.radius;
  }

  /** 매 프레임 (화면·측정이 world.update 전에 부름): 거리 집중, 결정타·반전 베기 시간 초과, 화면 신호 */
  tick(world: World, dt: number): void {
    // 쓰러지면 하던 시전(궁극기 제외)이 끊김
    if (world.isDown() && this.isCasting(world) && !this.lastCast?.ultimateId) this.cancelCast(world);
    // 처치 초기화: 그 스킬의 쿨타임을 바로 돌려줌 (다음 시전은 시전 잠금이 끝나는 대로)
    for (const id of world.drainCooldownResets()) {
      if (this.cooldownLeft(world, id) > 0) this.killResetAt = world.time;
      this.cooldownUntil.set(id, world.time);
    }
    const active = this.activeMechanic();
    const m = active?.mechanic;
    const p = world.player;
    this.cue = null;
    if (!active || !m) return;
    const target = pickTargets(world, p, p.facing, this.reachOf(active.skillId), 1)[0];
    if (m.type === 'distance') {
      const gap = target ? SkillController.gap(world, target) : Infinity;
      const inBand = gap >= m.minDistance && gap <= m.maxDistance;
      this.focus = Math.min(1, Math.max(0, this.focus + (inBand ? dt / m.rampTime : -dt / m.decayTime)));
      if (target) this.cue = { type: 'band', skillId: active.skillId, center: target.id, min: m.minDistance, max: m.maxDistance, active: inBand };
    } else if (m.type === 'revolve') {
      // 공전: 대상을 잇는 선에 수직인 방향의 캐릭터 속도 (대상이 움직여 생기는 각도 변화는 세지 않음)
      const last = this.lastPos;
      let around = 0;
      if (target && last && dt > 0) {
        const rx = p.x - target.x;
        const ry = p.y - target.y;
        const r = Math.hypot(rx, ry) || 1;
        around = Math.abs(((p.x - last.x) * -ry + (p.y - last.y) * rx) / r) / dt;
      }
      this.lastPos = { x: p.x, y: p.y };
      this.focus = Math.min(1, Math.max(0, this.focus + (around >= m.minSpeed ? dt / m.rampTime : -dt / m.decayTime)));
    } else if (m.type === 'tip') {
      const band = this.tipBand(active.skillId)!;
      const d = target ? Math.hypot(target.x - p.x, target.y - p.y) : -1;
      const inTip = d >= band.min && d <= band.max;
      if (target) this.cue = { type: 'band', skillId: active.skillId, center: 'player', min: band.min, max: band.max, active: inTip };
    } else if (m.type === 'reversal') {
      this.gaugeTime = world.time;
      // 예약된 되베기는 돌진이 대상을 지나는 순간
      const r = this.reversal;
      if (r && r.state === 'queued' && world.time >= r.dashEnd) this.reverse(world, r, m);
      for (const x of [this.prevReversal, this.reversal]) if (x && x.state === 'pending' && world.time > x.end + m.late) x.state = 'expired';
      // 충전된 동안 돌진 중이면 화살표(눌러야 할 방향 = 돌진 반대), 예약·성공 직후에는 결과
      const ready = world.time >= this.reversalReadyAt;
      const shown =
        (r && r.state === 'queued' ? r : null) ??
        (ready ? [this.reversal, this.prevReversal].find((x) => x && x.state === 'pending') : undefined) ??
        [this.reversal, this.prevReversal].find((x) => x && x.state === 'done' && world.time - x.resolvedAt <= FINISHER_RESULT_TIME);
      if (shown && shown.target.alive)
        this.cue = { type: 'reversal', skillId: shown.skillId, enemyId: shown.target.id, angle: shown.dir + Math.PI, state: shown.state === 'pending' ? 'ready' : (shown.state as 'queued' | 'done') };
    } else if (m.type === 'finisher') {
      const f = this.finisher;
      if (f && f.state === 'pending' && world.time > f.at + m.late) this.resolveFinisher(world, 'missed');
      // 판정 중이거나, 판정 뒤 FINISHER_RESULT_TIME 동안 결과 (성공 금색, 실패 회색)
      if (f && (f.state === 'pending' || world.time - f.resolvedAt <= FINISHER_RESULT_TIME)) {
        const t = f.ctx.primaryTarget() ?? target;
        const span = Math.max(1e-6, f.at - f.start);
        if (t)
          this.cue = {
            type: 'approach',
            skillId: f.skillId,
            enemyId: t.id,
            progress: Math.min(1, (world.time - f.start) / span),
            windowFrac: Math.min(1, m.early / span),
            inWindow: f.state === 'pending' && world.time >= f.at - m.early && world.time <= f.at + m.late,
            result: f.state,
          };
      }
    }
  }

  /** 결정타가 지금 성공하는 순간인지 (측정용 잘하는 입력) */
  finisherDue(world: World): boolean {
    const f = this.finisher;
    return !!f && f.state === 'pending' && world.time >= f.at;
  }

  /**
   * 날끝 띠 (캐릭터 중심에서의 거리): 바깥 끝 = maxDistance × 범위 배율 (사거리 이하), 폭 = maxDistance - minDistance 그대로.
   * 날끝 조작 스킬이 아니면 undefined
   */
  tipBand(skillId: string): { min: number; max: number } | undefined {
    const m = this.mechanicFor(skillId);
    const s = this.skills.get(skillId);
    if (m?.type !== 'tip' || !s) return undefined;
    const scale = s.result.stats.areaScale;
    const max = Math.min(m.maxDistance * scale, s.def.range * scale);
    return { min: Math.max(0, max - (m.maxDistance - m.minDistance)), max };
  }

  /** 반전 베기: 지금 누르면 되는 방향 (충전된 동안 지금 돌진 중일 때, 아니면 null. 측정용 잘하는 입력) */
  reversalDue(world: World): { moveX: number; moveY: number } | null {
    const r = this.reversal;
    if (!r || r.state !== 'pending' || world.time < this.reversalReadyAt) return null;
    return { moveX: -Math.cos(r.dir), moveY: -Math.sin(r.dir) };
  }

  /**
   * 방향키를 새로 누름 (화면은 이번 프레임에 새로 누른 방향키가 있을 때, 누르고 있는 방향키를 합친 방향으로 부름).
   * 반전 베기: 충전된 동안 돌진 반대 방향이면 되베기 (대상을 지나기 전이면 예약했다가 지나는 순간). 다른 방향·충전 전은 아무 일 없음
   */
  pressDirection(world: World, moveX: number, moveY: number): void {
    const m = this.activeMechanic()?.mechanic;
    if (m?.type !== 'reversal' || world.time < this.reversalReadyAt) return;
    const len = Math.hypot(moveX, moveY);
    if (len === 0) return;
    const back = (r: ReversalState) => -(moveX * Math.cos(r.dir) + moveY * Math.sin(r.dir)) / len >= Math.cos((m.angleDeg * Math.PI) / 180);
    const open = (r: ReversalState | null): r is ReversalState => !!r && r.state === 'pending' && world.time <= r.end + m.late && back(r);
    // 전 돌진이 끝난 직후 늦게 누른 것은 전 돌진 몫
    const r = open(this.reversal) ? this.reversal : open(this.prevReversal) ? this.prevReversal : null;
    if (!r) return;
    // 충전은 누른 순간 씀 (예약해도 다시 누를 수 없음)
    this.reversalReadyAt = world.time + m.recharge;
    if (world.time < r.dashEnd) r.state = 'queued';
    else this.reverse(world, r, m);
  }

  /** 반전 베기: 잔상이 되돌아오며 대상을 다시 관통 (캐릭터는 그대로), 지날 때 표시·타격감, 시전 피해가 다 들어간 뒤 추가 피해 */
  private reverse(world: World, r: ReversalState, m: Extract<SkillMechanicDef, { type: 'reversal' }>): void {
    r.state = 'done';
    r.resolvedAt = world.time;
    const t = r.target;
    if (!t.alive) return;
    // 시간 정지: 적이 멈추고 화면이 흑백, 그동안 캐릭터는 대상 쪽을 보고 서서 분신을 부름 (다른 스킬·이동 불가)
    const p = world.player;
    const slashAt = m.summonTime;
    const passedAt = slashAt + m.cloneDelay * 2 + m.returnTime;
    const burstAt = passedAt + m.holdTime;
    const burstEnd = burstAt + m.cloneDelay * 2;
    world.freezeUntil = Math.max(world.freezeUntil, world.time + burstEnd + m.freezeAfter);
    world.holdPlayer(world.time + burstEnd);
    this.castLockUntil = Math.max(this.castLockUntil, world.time + burstEnd);
    const angle0 = Math.atan2(t.y - p.y, t.x - p.x);
    p.facing = angle0;
    if (this.lastCast?.skillId === r.skillId) this.lastCast = { ...this.lastCast, aim: angle0 };
    world.emitImpact(REVERSAL_SUMMON_IMPACT);
    const rt = this.skills.get(r.skillId)!.def.runtime;
    const width = rt.kind === 'dash' ? rt.width : t.radius;
    const trailKey = REVERSAL_TRAIL_KEY;
    const ctx = r.ctx;
    const strikes = 3;
    let landed = 0;
    // 궤적이 터질 때마다: 그 선 방향의 베기 표시, 타격감. 피해는 마지막 궤적이 터질 때 세 줄 몫을 합쳐 한 번 (피해 숫자 하나, X자 표시)
    const strike = (w: World, lineAngle: number) => {
      if (!t.alive) return;
      landed++;
      w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * REVERSAL_MARK_SCALE, angle: lineAngle, color: '#ffffff', alpha: 1, key: 'rush', body: { enemyId: t.id, lift: 1 } }, w.config.effects.rushSlashTime * 3));
      w.emitImpact(REVERSAL_IMPACT);
      if (landed === strikes) {
        w.dealDamage(t, ctx.castDamage * m.bonusRatio, 'reversal', { skillId: r.skillId, castId: ctx.castId, pulseId: w.newId(), rootCastId: ctx.rootCastId }, REVERSAL_EMPHASIS, true);
        w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * REVERSAL_CROSS_SCALE, angle: angle0, color: '#ffffff', alpha: 1, key: 'parallel_lethal', body: { enemyId: t.id, lift: 1 } }, w.config.effects.lethalTime));
      }
    };
    // 한 줄: k번째(0 본체, 1·2 분신)가 slashAt + cloneDelay × k에 베고 지나가 궤적을 남기고, burstAt + cloneDelay × k에 터짐
    const slashLine = (from: { x: number; y: number }, to: { x: number; y: number }, k: number, delayFromNow: number) => {
      const lineAngle = Math.atan2(to.y - from.y, to.x - from.x);
      world.addEffect(new ReversalTrail({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, width }, trailKey, delayFromNow, m.returnTime, burstAt + m.cloneDelay * k, m.fadeTime));
      ctx.linger(new DelayedAction(burstAt + m.cloneDelay * k, (w) => strike(w, lineAngle)));
    };
    // 분신 2개: 본체 양옆에서 summonTime초에 걸쳐 나타났다가 본체와 함께 X자로 베고 지나감 (본체 선과 대상에서 엇갈림)
    const from = { x: p.x, y: p.y };
    const nx = -Math.sin(angle0) * m.cloneOffset;
    const ny = Math.cos(angle0) * m.cloneOffset;
    [1, -1].forEach((s, i) => {
      const a = { x: from.x + nx * s, y: from.y + ny * s };
      const b = { x: 2 * t.x - from.x - nx * s, y: 2 * t.y - from.y - ny * s };
      const wait = slashAt + m.cloneDelay * (i + 1);
      world.addEffect(new ReversalClone(a, b, m.summonTime * 0.8, wait, m.returnTime));
      slashLine(a, b, i + 1, wait);
    });
    // 본체: 분신이 다 나타나면 대상을 베고 지나가 반대편 같은 거리까지 (경기장 밖으로는 나가지 않음)
    const d = Math.hypot(t.x - p.x, t.y - p.y) || 1;
    const delta = world.clampTravel(p.x, p.y, angle0, d * 2);
    slashLine(from, { x: from.x + delta.x, y: from.y + delta.y }, 0, slashAt);
    world.addEffect(
      new DelayedAction(slashAt, (w) => {
        const q = w.player;
        w.startDash(from.x + delta.x - q.x, from.y + delta.y - q.y, m.returnTime);
        q.facing = angle0;
        this.lastCast = { castNo: ++this.castNo, skillId: r.skillId, at: w.time, castTime: m.returnTime, aim: angle0 };
        w.emitImpact(REVERSAL_SUMMON_IMPACT);
      }),
    );
  }

  /**
   * 결정타 입력: 마지막 타격 순간 early초 전부터 late초 뒤까지면 성공. 바로 결정타 표시와 타격감, 시전이 끝난 직후(형태 변화 피해까지 들어간 뒤)
   * 맞은 적마다 이번 시전으로 받은 피해 × bonusRatio를 더 넣음. 그보다 이르면 이번 시전은 실패
   */
  private pressFinisher(world: World, m: Extract<SkillMechanicDef, { type: 'finisher' }>): void {
    const f = this.finisher!;
    if (world.time >= f.at - m.early && world.time <= f.at + m.late) {
      this.resolveFinisher(world, 'done');
      for (const id of f.ctx.directByEnemy.keys()) {
        const e = world.enemies.find((x) => x.id === id && x.alive);
        if (e) world.addEffect(new Flash({ shape: 'circle', x: e.x, y: e.y, radius: e.radius * FINISHER_MARK_SCALE, color: '#ffffff', alpha: 1, key: `${f.skillId}_finish`, body: { enemyId: e.id, lift: 1 } }, world.config.effects.flashTime * 1.5));
      }
      world.emitImpact('hit');
      const castEnd = f.start + this.skills.get(f.skillId)!.result.stats.castTime;
      const ctx = f.ctx;
      ctx.linger(
        new DelayedAction(Math.max(0, castEnd - world.time) + FINISHER_AFTER, (w) => {
          const pulseId = w.newId();
          for (const [id, dealt] of ctx.damageByEnemy) {
            const e = w.enemies.find((x) => x.id === id && x.alive);
            if (e) w.dealDamage(e, dealt * m.bonusRatio, 'finisher', { skillId: f.skillId, castId: ctx.castId, pulseId, rootCastId: ctx.rootCastId }, FINISHER_EMPHASIS, true);
          }
        }),
      );
    } else if (world.time < f.at - m.early) this.resolveFinisher(world, 'missed');
  }

  private resolveFinisher(world: World, state: 'done' | 'missed'): void {
    if (!this.finisher) return;
    this.finisher.state = state;
    this.finisher.resolvedAt = world.time;
  }

  /** 차징 중 (매 프레임): 캐릭터 동작이 끝나지 않게 시전 시간을 늘림 */
  holdCharge(world: World, charge: Charge): void {
    const last = this.lastCast;
    if (last && last.skillId === charge.skillId) last.castTime = Math.max(last.castTime, world.time - last.at + this.skills.get(charge.skillId)!.result.stats.castTime);
  }

  /**
   * 차징 끝에 시전: 피해 배율 = 1 + (fullMultiplier - 1) × 모은 비율². 일직선 베기는 원래 모으는 구간을 이미 지났으므로 남은 시전(베기)만.
   * 차징 동안 대상이 움직였으므로 사거리 안 가장 가까운 대상 쪽으로
   */
  releaseCharge(world: World, charge: Charge): void {
    if (this.charge !== charge) return;
    this.charge = null;
    world.moveScale = 1;
    const s = this.skills.get(charge.skillId)!;
    const rt = s.def.runtime;
    const m = charge.mechanic;
    const scale = 1 + (m.fullMultiplier - 1) * charge.ratio * charge.ratio;
    const last = this.lastCast;
    const reach = rt.kind === 'projectile' ? rt.range : s.def.range * s.result.stats.areaScale;
    const target = pickTargets(world, world.player, last?.aim ?? world.player.facing, reach, 1)[0];
    const aim = target ? Math.atan2(target.y - world.player.y, target.x - world.player.x) : (last?.aim ?? world.player.facing);
    if (rt.kind === 'line') {
      const strikeTime = s.result.stats.castTime * (1 - rt.chargeRatio);
      this.castLockUntil = world.time + strikeTime;
      const def: SkillDef = { ...s.def, runtime: { ...rt, chargeRatio: 0 } };
      const result = { ...s.result, stats: { ...s.result.stats, castTime: strikeTime } };
      this.currentCast = executeCast(world, def, result, this.attack, world.player, aim, { damageScale: scale, allowEcho: true, bonus: charge.full });
      // 캐릭터 동작은 차징한 시간만큼 늘려 이어서
      if (last && last.skillId === charge.skillId) this.lastCast = { ...last, castTime: world.time - last.at + strikeTime, aim };
      return;
    }
    this.castLockUntil = world.time + s.result.stats.castTime;
    this.currentCast = executeCast(world, s.def, s.result, this.attack, world.player, aim, { damageScale: scale, allowEcho: true, bonus: charge.full });
    this.lastCast = { castNo: ++this.castNo, skillId: charge.skillId, at: world.time, castTime: s.result.stats.castTime, aim };
  }

  canCast(world: World, skillId: string): boolean {
    return !world.isDown() && this.skills.has(skillId) && !this.isCasting(world) && this.cooldownLeft(world, skillId) <= 0 && this.hasTargetInReach(world, skillId);
  }

  /**
   * 시전해도 맞을 적이 있는지. 없으면 쿨타임만 쓰고 허공을 베므로 쓰지 않음 (스킬 키, 자동 로테이션 모두).
   * 돌진(dash)은 이동기라 항상 쓸 수 있고, 투사체는 날아가는 거리(runtime.range), 그 외는 다수기 사거리 안.
   */
  hasTargetInReach(world: World, skillId: string): boolean {
    const s = this.skills.get(skillId);
    if (!s) return false;
    const rt = s.def.runtime;
    if (rt.kind === 'dash') return true;
    const reach = rt.kind === 'projectile' ? rt.range : s.def.range * s.result.stats.areaScale;
    return pickTargets(world, world.player, 0, reach, 1).length > 0;
  }

  /**
   * 스킬 시전. 그 스킬의 a 무기 손 조작이 있으면 적용: 차징(누르고 있을 때 모으기 시작, 쿨타임은 지금부터, 탭·자동은 바로 시전),
   * 거리 집중·연계(시전 피해 배율), 날끝(타격마다 거리에 따라), 결정타(시전 중 새로 누름), 반전 베기(돌진 판정 기록, 방향키는 pressDirection). 보너스를 받은 시전·타격은 표시가 다름
   */
  tryCast(world: World, skillId: string, aimAngle: number, input: CastInput = {}): boolean {
    const mechanic = this.mechanicFor(skillId);
    if (mechanic?.type === 'finisher' && input.fresh && this.finisher?.skillId === skillId && this.finisher.state === 'pending') {
      this.pressFinisher(world, mechanic);
      return false;
    }
    if (!this.canCast(world, skillId)) return false;
    const s = this.skills.get(skillId)!;
    if (mechanic?.type === 'charge' && input.held) {
      // 차징: 모으기 시작 (시전할 때까지 잠금, 쿨타임은 지금부터). 실제 시전은 releaseCharge
      this.castLockUntil = Infinity;
      this.cooldownUntil.set(skillId, world.time + s.result.stats.cooldown);
      world.moveScale = mechanic.moveScale;
      const minCharge = s.def.runtime.kind === 'line' ? s.result.stats.castTime * s.def.runtime.chargeRatio : 0;
      this.charge = new Charge(this, skillId, minCharge, mechanic);
      // 누르는 순간은 누르고 있는 것 (화면은 다음 프레임부터 실제 키 상태를 넣음)
      this.chargeHeld = true;
      world.addEffect(this.charge);
      world.notifyPlayerCast(skillId, aimAngle);
      this.lastCast = { castNo: ++this.castNo, skillId, at: world.time, castTime: s.result.stats.castTime, aim: aimAngle };
      return true;
    }
    let damageScale = 1;
    let bonus = false;
    let hitScale: ((e: SimEnemy, origin: { x: number; y: number }) => number) | undefined;
    if (mechanic?.type === 'distance' || mechanic?.type === 'revolve') {
      damageScale = 1 + mechanic.maxBonus * this.focus;
      bonus = this.focus >= 1;
    }
    if (mechanic?.type === 'weave' && this.weaveStacks > 0) {
      damageScale = 1 + mechanic.bonus;
      bonus = true;
      this.weaveStacks--;
    }
    if (mechanic?.type === 'tip') {
      const tip = mechanic;
      const band = this.tipBand(skillId)!;
      // 대상(발밑 중심)이 캐릭터 둘레 날끝 띠 위에 있으면 (화면에 보이는 띠와 같은 기준)
      hitScale = (e, origin) => {
        const d = Math.hypot(e.x - origin.x, e.y - origin.y);
        return d >= band.min && d <= band.max ? 1 + tip.bonus : 1;
      };
    }
    // 연계: 다른 스킬을 쓰면 연계 스킬의 다음 시전들이 강화되고, 섞은 스킬은 시전 잠금이 짧아져 바로 돌아올 수 있음
    const weave = this.activeMechanic();
    const weaving = weave?.mechanic.type === 'weave' && weave.skillId !== skillId && !weave.mechanic.excludes.includes(skillId);
    if (weaving && weave.mechanic.type === 'weave') this.weaveStacks = weave.mechanic.stacks;
    // 연타 가속: 쌓인 가속만큼 이번 시전이 빨라짐 (타격 간격도 함께)
    const haste = world.castHaste(skillId);
    const result = haste > 1 ? { ...s.result, stats: { ...s.result.stats, castTime: s.result.stats.castTime / haste } } : s.result;
    const lock = weaving && weave.mechanic.type === 'weave' ? Math.min(result.stats.castTime, weave.mechanic.cancelTime) : result.stats.castTime;
    // 쿨타임은 시전 시작부터 (core 로테이션 계산과 같은 기준)
    // 앞 시전의 잠금이 끝난 직후(한두 프레임 안) 이어 쓰면 잠금은 앞 잠금이 끝난 시각부터 셈:
    // 시전 시간이 프레임 길이에 가까울 만큼 짧아지면(연타 가속) 프레임 단위 올림으로 시전 수가 10% 넘게 줄었음
    const since = world.time - this.castLockUntil;
    this.castLockUntil = (since >= 0 && since < LOCK_CARRY ? this.castLockUntil : world.time) + lock;
    this.cooldownUntil.set(skillId, world.time + s.result.stats.cooldown);
    const ctx = executeCast(world, s.def, result, this.attack, world.player, aimAngle, { damageScale, allowEcho: true, hitScale, bonus, steered: input.steered, phantom: input.phantom });
    this.currentCast = ctx;
    if (mechanic?.type === 'reversal' && ctx.dashPath && !input.phantom) {
      // 반전 베기: 돌진이 대상(관통 난무 대상, 없으면 돌진 시작 때 가장 가까운 적)을 지나는 시각
      const path = ctx.dashPath;
      const target = ctx.rushTarget ?? ctx.selectTargets(path.from, 1)[0];
      this.prevReversal = this.reversal;
      this.reversal = null;
      if (target) {
        const len = Math.hypot(path.delta.x, path.delta.y) || 1;
        const along = ((target.x - path.from.x) * path.delta.x + (target.y - path.from.y) * path.delta.y) / len;
        const passAt = world.time + path.travel * Math.min(1, Math.max(0, along / len));
        this.reversal = { ctx, skillId, target, passAt, dashEnd: world.time + path.travel, end: world.time + s.result.stats.castTime, dir: Math.atan2(path.delta.y, path.delta.x), state: 'pending', resolvedAt: 0 };
      }
    }
    if (mechanic?.type === 'finisher') {
      // 마지막 타격 시각 (모으는 구간 없는 연타: 시전 시간을 타수로 나눈 간격)
      const hits = Math.max(1, Math.round(s.result.stats.hitCount));
      this.finisher = { ctx, skillId, start: world.time, at: world.time + ((hits - 1) * s.result.stats.castTime) / hits, state: 'pending', resolvedAt: 0 };
    }
    world.notifyPlayerCast(skillId, aimAngle);
    this.lastCast = { castNo: ++this.castNo, skillId, at: world.time, castTime: lock, aim: aimAngle, ...(input.phantom ? { phantom: true } : {}) };
    return true;
  }

  /**
   * 자동 로테이션: 그 상황의 최적 우선순위대로 준비된 스킬을 자동 조준 지점(무기가 없으면 가장 가까운 적)에 사용.
   * 하위 스킬을 쓰면 곧 준비될 상위 스킬이 늦어지는데, 그 손해(늦어지는 시간 × 상위 스킬 초당 피해)가
   * 하위 스킬 1회 피해보다 크면 쓰지 않고 기다림 (잘하는 플레이어처럼 주력 스킬을 늦추지 않음).
   */
  autoCast(world: World, input: CastInput = {}): void {
    if (this.isCasting(world)) return;
    const target = this.aimAssist(world) ?? world.nearestEnemy(world.player.x, world.player.y);
    if (!target) return;
    const aim = Math.atan2(target.y - world.player.y, target.x - world.player.x);
    const priority = this.priorities.get(world.mode.scenario) ?? [];
    const dpc = this.evaluation?.scenarios.find((s) => s.scenario.id === world.mode.scenario)?.damagePerCast ?? {};
    for (const [i, id] of priority.entries()) {
      if (!this.canCast(world, id)) continue;
      const castTime = this.skills.get(id)!.result.stats.castTime;
      const delayLoss = priority.slice(0, i).reduce((loss, h) => {
        const delay = castTime - this.cooldownLeft(world, h);
        if (delay <= 0) return loss;
        const hs = this.skills.get(h)!.result.stats;
        const hRate = (dpc[h] ?? 0) / Math.max(hs.cooldown, hs.castTime);
        return loss + delay * hRate;
      }, 0);
      if (delayLoss > (dpc[id] ?? 0)) return;
      // 조향 돌진: 방향키를 누르고 있으면 그 방향으로
      const steer = input.steer && (input.steer.x !== 0 || input.steer.y !== 0) && this.steers(id) ? input.steer : undefined;
      if (steer) {
        this.tryCast(world, id, Math.atan2(steer.y, steer.x), { ...input, steered: true });
        return;
      }
      // 분신 돌진: 방향키를 누르고 있으면 본체는 그대로 움직이고 분신이 돌진
      // 단, 누른 방향이 대상 쪽(towardDeg 안)이면 본체가 대상을 뚫고 지나감
      const moving = !!input.steer && (input.steer.x !== 0 || input.steer.y !== 0);
      const ph = this.skills.get(id)!.result.behaviors.find((b) => b.type === PHANTOM_DASH);
      const off = moving ? Math.abs(Math.atan2(Math.sin(Math.atan2(input.steer!.y, input.steer!.x) - aim), Math.cos(Math.atan2(input.steer!.y, input.steer!.x) - aim))) : 0;
      if (moving && ph && off > ((ph.params.towardDeg ?? 0) * Math.PI) / 180) {
        this.tryCast(world, id, aim, { ...input, phantom: true });
        return;
      }
      this.tryCast(world, id, aim, input);
      return;
    }
  }

  /** 그 스킬이 지금 조향 돌진(방향키로 방향을 잡는 형태)인지 */
  steers(skillId: string): boolean {
    return this.skills.get(skillId)?.result.behaviors.some((b) => b.type === STEER_DASH) ?? false;
  }

  /** 장착 무기 방향에 맞는 자동 조준 방식 (무기가 없으면 undefined) */
  aimAssistMode(world: World): AimAssistDef | undefined {
    const dir = this.evaluation?.weaponDirection;
    return dir ? world.config.controls.aimAssist[dir] : undefined;
  }

  /**
   * 자동 조준 지점. 보스 세팅은 가장 강한 적, 파밍 세팅은 적이 가장 많이 모인 무리의 중심.
   * 무기가 없어도 bounds(화면) 안에 보스가 있으면 보스 (보스전에서는 이동 방향과 상관없이 보스를 향해 공격).
   * 그 외에 bounds 안에 적이 없으면 undefined.
   */
  aimAssist(world: World, bounds?: { x: number; y: number; width: number; height: number }): AimAssistTarget | undefined {
    const mode = this.aimAssistMode(world);
    const { x, y } = world.player;
    if (mode?.type === 'strongest') {
      const enemy = world.strongestEnemy(x, y, bounds);
      return enemy && { type: 'strongest', x: enemy.x, y: enemy.y, enemy };
    }
    if (mode?.type === 'cluster') {
      const c = world.densestCluster(x, y, mode.radius, bounds);
      return c && { type: 'cluster', x: c.x, y: c.y, members: c.members, radius: mode.radius };
    }
    const enemy = world.strongestEnemy(x, y, bounds);
    return enemy?.kind === 'boss' ? { type: 'strongest', x: enemy.x, y: enemy.y, enemy } : undefined;
  }

  /** 지금 모드에 해당하는 이론 전투력 (core 계산) */
  theoreticalDps(world: World): number | undefined {
    return this.evaluation?.scenarios.find((s) => s.scenario.id === world.mode.scenario)?.rotation.dps;
  }
}
