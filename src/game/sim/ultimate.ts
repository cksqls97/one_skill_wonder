import type {
  SkillDef,
  UltimateBuffPattern,
  UltimateCascadePattern,
  UltimateCore,
  UltimateCrescendoPattern,
  UltimateDancePattern,
  UltimateFormationPattern,
  UltimatePhantomPattern,
  UltimateRainPattern,
  UltimateRushPattern,
  UltimatesFile,
  UltimateSummonPattern,
  UltimateTimeStopPattern,
  UltimateTransformPattern,
  UltimateVolleyPattern,
} from '../../core/data/types';
import type { SkillResult } from '../../core/modifiers/pipeline';
import { pickTargets } from './cast';
import { clamp, DelayedAction, Flash, type Effect, type SimEnemy, type Vec, type Visual, type World } from './world';

/** 궁극기마다 쓰는 공통 연출 키 (data/visuals.json fx에 궁극기마다 하나씩, 세팅 색으로) */
export function ultimateFxKeys(ult: { id: string }): { aura: string; pillar: string; wave: string } {
  return { aura: `${ult.id}__aura`, pillar: `${ult.id}__pillar`, wave: `${ult.id}__wave` };
}

/** 질주·분신 궤적 이펙트 키 (궁극기마다 세팅 색, data/visuals.json fx) */
export function ultimateRushTrailKey(ult: { id: string }): string {
  return `${ult.id}__trail`;
}

/** 패턴 궁극기만 쓰는 이펙트 키 (화면 설정 검사용). 나머지 패턴은 그 스킬의 이펙트 키(세팅별 변형)를 씀 */
export function ultimatePatternFxKeys(ult: UltimateCore): string[] {
  switch (ult.pattern?.type) {
    case 'rush':
    case 'phantom':
      return [ultimateRushTrailKey(ult)];
    case 'volley':
    case 'cascade':
      return [WAVE_KEY, WAVE_IMPACT_KEY];
    case 'transform':
    case 'dance':
      return [WHIRL_KEY];
    case 'crescendo':
    case 'rain':
      return [BARRAGE_KEY];
    case 'summon':
    case 'formation':
      return [BLADE_KEY];
    case 'timestop':
      return [IAIDO_KEY];
    default:
      return [];
  }
}

/** 패턴이 빌려 쓰는 스킬 이펙트 키 (무기를 끼면 data/visuals.json variants로 세팅 색) */
const WAVE_KEY = 'skill_sword_wave';
const WAVE_IMPACT_KEY = 'skill_sword_wave_impact';
const WHIRL_KEY = 'skill_whirlwind';
const BARRAGE_KEY = 'skill_barrage';
const BLADE_KEY = 'orbit_blade';
const IAIDO_KEY = 'skill_iaido';
/** 분신이 그리는 캐릭터 동작 (data/visuals.json player 동작 이름) */
const PHANTOM_MOTION = 'dash';

/** 타격 표시 시간 (기본 표시 시간 배수): 보통, 빽빽한 연타 */
const HIT_MARK_TTL = 1.5;
const DENSE_MARK_TTL = 0.5;
/** 마무리 연출 표시 시간 (기본 표시 시간 배수) */
const FINISH_TTL = 3;
/** 타격 표시를 흩뜨릴 때 타격마다 돌리는 각도 (황금각, 같은 자리가 겹치지 않게) */
const JITTER_STEP = 2.4;
/** 질주 궤적 선 굵기와 표시 시간(기본 표시 시간 배수) */
const RUSH_TRAIL_WIDTH = 6;
const RUSH_TRAIL_TTL = 1;
/** 연타가 빽빽한 패턴은 타격감(흔들림·순간 정지)을 몇 타마다 한 번만 */
const DENSE_IMPACT_EVERY = 3;
/** 시간 정지: 대상을 꿰뚫고 지나가 대상 너머 이만큼 떨어진 자리에 섬, 허공의 베기 선 길이(대상 반지름 배수에 더함), 베는 시점(정지 시간 비율) */
const SEVER_GAP = 46;
const SEVER_LINE = 70;
const SEVER_AT = 0.62;
/** 변신·윤무: 회오리 그림 반지름 (그 스킬 사거리 배율), 끌어당길 때 대상과 남기는 틈 */
const TORNADO_SCALE = 0.55;
const DANCE_TORNADO = 0.35;
const PULL_GAP = 6;
/** 낙하: 찌르기가 떨어지기 시작하는 높이(px), 그림 반지름 */
const RAIN_HEIGHT = 170;
const RAIN_RADIUS = 26;
/** 비검 그림 반지름, 회전 속도(라디안/초), 캐릭터 위 궤도 반지름, 사출 왕복 시간(초) */
const BLADE_RADIUS = 11;
const BLADE_SPIN = 4;
const HALO_RADIUS = 34;
const DART_TIME = 0.24;
/** 검진: 고리가 조여 들며 도는 바퀴 수, 거대 검이 떨어지기 시작하는 높이(px) */
const FORMATION_TWIST = 0.6;
const GIANT_HEIGHT = 260;
/** 검기 그림 반지름 (그 스킬에 투사체 반지름이 없을 때) */
const DEFAULT_WAVE_RADIUS = 14;
/** 연쇄 분열: 갈라진 검기가 출발하는 자리 (맞은 자리에서 이만큼 바깥) */
const SPLIT_SPREAD = 46;

/**
 * 궁극기 시간표 (시전 시각 기준 초). 컨트롤러는 lock만큼 다른 스킬을 막고, 화면은 연출 타이밍으로 씀.
 * - lock: 다른 스킬을 쓸 수 없는 시간
 * - hitsFrom ~ hitsUntil: 연타 구간 (화면 약하게 흔들림, 같으면 흔들지 않음)
 * - finishAt: burst 궁극기의 마무리 순간 (섬광, 큰 흔들림, 순간 정지). 패턴 궁극기는 마무리 때 sim이 타격감 이벤트(finish)를 보냄
 * - dimUntil: 화면을 어둡게 유지하는 끝 (화면이 hold를 더함)
 * - motionRepeat: 시전 동작 반복 횟수 (없으면 화면 설정의 기본값)
 * - focusId: 주 대상 (시전하는 동안 캐릭터와 시전 연출이 이 적을 바라봄)
 */
export interface UltimateTiming {
  pattern: 'burst' | UltimatePatternType;
  lock: number;
  hitsFrom: number;
  hitsUntil: number;
  finishAt?: number;
  dimUntil: number;
  motionRepeat?: number;
  focusId?: number;
}
type UltimatePatternType = NonNullable<UltimateCore['pattern']>['type'];

/** 궁극기가 장착 상태에서 알아야 하는 스킬 정보 (그 스킬의 최종 시전 시간·사거리, 기본 돌진 속도, 검기 크기) */
export interface UltimateEnv {
  skill(skillId: string): { def: SkillDef; result: SkillResult } | undefined;
}

/** 간격을 start에서 end로 같은 비율씩 바꿀 때 i번째(0부터) 값 */
function ramp(start: number, end: number, i: number, n: number): number {
  return n <= 1 ? start : start * Math.pow(end / start, i / (n - 1));
}

/** ramp 간격으로 n번 할 때 각 시각 (첫 번째는 0) */
function rampTimes(start: number, end: number, n: number): number[] {
  const times: number[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    times.push(t);
    t += ramp(start, end, i, n);
  }
  return times;
}

/** duration 동안 interval마다 몇 번 (최소 1) */
function countIn(duration: number, interval: number): number {
  return Math.max(1, Math.floor(duration / interval + 1e-9));
}

/** 캐릭터를 따라다니는 연출 (궁극기 차징 기둥, 버프 표시) */
class PlayerAura implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly key: string,
    private readonly radius: number,
    private readonly ttl: number,
  ) {}
  update(dt: number): void {
    this.age += dt;
    if (this.age >= this.ttl) this.done = true;
  }
  visuals(world: World): Visual[] {
    const p = world.player;
    return [{ shape: 'circle', x: p.x, y: p.y, radius: this.radius, color: '#ffffff', alpha: 1, key: this.key, age: this.age, playerBody: 1 }];
  }
}

/** 대상 위 큰 타격 표시 (i: 몇 번째 타격인지, 자리를 흩뜨림) */
function hitMark(w: World, file: UltimatesFile, ult: UltimateCore, t: SimEnemy, i: number, angle = i * JITTER_STEP, ttlScale = HIT_MARK_TTL): void {
  const a = i * JITTER_STEP;
  const r = t.radius * file.hitJitter * (0.4 + (i % 3) * 0.3);
  w.addEffect(
    new Flash(
      { shape: 'circle', x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r * 0.7, radius: Math.max(t.radius * 2, file.hitRadius), angle, color: '#ffffff', alpha: 1, key: ult.fx, body: { enemyId: t.id, lift: 1 } },
      w.config.effects.flashTime * ttlScale,
    ),
  );
}

/** 마무리 연출: 충격파, 빛기둥, 전용 이펙트 */
function finishMarks(w: World, file: UltimatesFile, ult: UltimateCore, t: SimEnemy): void {
  const keys = ultimateFxKeys(ult);
  const ttl = w.config.effects.flashTime * FINISH_TTL;
  const at = { x: t.x, y: t.y };
  w.addEffect(new Flash({ shape: 'circle', ...at, radius: file.shockRadius, color: '#ffffff', alpha: 1, key: keys.wave }, ttl));
  w.addEffect(new Flash({ shape: 'circle', ...at, radius: file.finishRadius, color: '#ffffff', alpha: 1, key: keys.pillar, body: { enemyId: t.id, lift: 1 } }, ttl));
  w.addEffect(new Flash({ shape: 'circle', ...at, radius: file.finishRadius, color: '#ffffff', alpha: 1, key: ult.finishFx, body: { enemyId: t.id, lift: 1 } }, ttl));
}

/** 주 대상이 아닌 적의 마무리: 작은 마무리 그림만 (대상마다 큰 연출을 겹치면 화면이 하얗게 덮임) */
function finishMarkSmall(w: World, file: UltimatesFile, ult: UltimateCore, t: SimEnemy): void {
  const r = file.finishRadius * file.patternFeel.finishOthersScale;
  w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: r, color: '#ffffff', alpha: 1, key: ult.finishFx, body: { enemyId: t.id, lift: 1 } }, w.config.effects.flashTime * FINISH_TTL));
}

/**
 * 패턴 궁극기의 강한 마무리: 큰 피해 숫자, 마무리 연출 + 겹쳐 퍼지는 충격파, 큰 타격감.
 * 대상이 여럿이어도 타격감 이벤트는 한 번, 큰 연출(빛기둥·충격파)은 주 대상(첫 대상)에만, 나머지는 작은 마무리 그림
 * (대상마다 큰 연출을 겹치면 빛처럼 더해져 화면이 하얗게 덮였음)
 */
function heavyFinish(w: World, file: UltimatesFile, ult: UltimateCore, targets: SimEnemy[], amount: number, castId: number): void {
  const f = file.patternFeel;
  const alive = targets.filter((t) => t.alive);
  if (alive.length === 0) return;
  const pulseId = w.newId();
  const wave = ultimateFxKeys(ult).wave;
  alive.forEach((t, k) => {
    if (amount > 0) w.dealDamage(t, amount, 'ultimate', { skillId: ult.id, castId, pulseId }, f.finishEmphasis);
    if (k > 0) {
      finishMarkSmall(w, file, ult, t);
      return;
    }
    finishMarks(w, file, ult, t);
    const at = { x: t.x, y: t.y };
    f.finishRings.forEach((scale, i) =>
      w.addEffect(
        new DelayedAction(f.finishRingDelay * (i + 1), (w2) =>
          w2.addEffect(new Flash({ shape: 'circle', ...at, radius: file.shockRadius * scale, color: '#ffffff', alpha: 1, key: wave }, w2.config.effects.flashTime * FINISH_TTL)),
        ),
      ),
    );
  });
  w.emitImpact('finish');
}

/**
 * 패턴 궁극기의 추가 타격 한 번: 피해(강조) + 타격 표시 (+ ring이면 작은 충격파.
 * 타격이 빽빽한 패턴은 충격파가 겹쳐 하얗게 뭉치므로 쓰지 않고 표시도 짧게)
 */
function patternHit(w: World, file: UltimatesFile, ult: UltimateCore, t: SimEnemy, amount: number, castId: number, pulseId: number, i: number, angle: number, ring: boolean): void {
  const f = file.patternFeel;
  w.dealDamage(t, amount, 'ultimate', { skillId: ult.id, castId, pulseId }, f.hitEmphasis);
  hitMark(w, file, ult, t, i, angle, ring ? HIT_MARK_TTL : DENSE_MARK_TTL);
  if (ring)
    w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: f.hitRingRadius, color: '#ffffff', alpha: 1, key: ultimateFxKeys(ult).wave }, w.config.effects.flashTime));
}

/** 패턴이 쓰는 스킬 (없으면 데이터 오류) */
function skillOf(env: UltimateEnv, ult: UltimateCore): { def: SkillDef; result: SkillResult } {
  const s = env.skill(ult.skillId);
  if (!s) throw new Error(`궁극기 ${ult.id}: 스킬 ${ult.skillId}가 없음`);
  return s;
}

/** 그 스킬의 다수기 사거리 (사거리 배율 적용) */
function reachOf(env: UltimateEnv, ult: UltimateCore): number {
  const s = skillOf(env, ult);
  return s.def.range * s.result.stats.areaScale;
}

/**
 * 궁극기 시전 (R). 장비로 강화되지 않으며, 대상 하나당 총 피해 = damage (전투력 × burstSeconds).
 * 단일은 조준 방향의 대상 하나, 다수는 사거리 안 최대 multiTargets마리. 대상은 시전할 때 정합니다
 * (지속형 다수 궁극기는 매번 캐릭터 둘레 사거리 안에서 다시 고름).
 * 동작은 pattern으로 정함 (없으면 burst). 반환값은 시간표 (컨트롤러의 시전 잠금, 화면 연출).
 */
export function executeUltimate(world: World, file: UltimatesFile, ult: UltimateCore, damage: number, aimAngle: number, env: UltimateEnv): UltimateTiming {
  const p = ult.pattern;
  const p0 = { x: world.player.x, y: world.player.y };
  const targets = pickTargets(world, p0, aimAngle, file.range, ult.type === 'single' ? 1 : file.multiTargets);
  const timing = run();
  return { ...timing, focusId: targets[0]?.id };

  function run(): UltimateTiming {
    if (p?.type === 'buff') return executeBuff(world, file, ult, p, damage, env);
    const c: PatternCall = { world, file, ult, damage, targets, env, castId: world.newId() };
    switch (p?.type) {
      case 'rush':
        return executeRush(c, p);
      case 'timestop':
        return executeTimeStop(c, p);
      case 'transform':
        return executeTransform(c, p);
      case 'dance':
        return executeDance(c, p);
      case 'volley':
        return executeVolley(c, p);
      case 'cascade':
        return executeCascade(c, p);
      case 'crescendo':
        return executeCrescendo(c, p);
      case 'rain':
        return executeRain(c, p);
      case 'summon':
        return executeSummon(c, p);
      case 'formation':
        return executeFormation(c, p);
      case 'phantom':
        return executePhantom(c, p);
      default:
        return executeBurst(c);
    }
  }
}

/** 패턴 실행에 필요한 공통 정보 */
interface PatternCall {
  world: World;
  file: UltimatesFile;
  ult: UltimateCore;
  damage: number;
  targets: SimEnemy[];
  env: UltimateEnv;
  castId: number;
}

/** 지속형 다수 궁극기: 지금 캐릭터 둘레 reach 안의 대상 (최대 multiTargets) */
function nearbyTargets(world: World, file: UltimatesFile, reach: number): SimEnemy[] {
  return pickTargets(world, world.player, world.player.facing, reach, file.multiTargets);
}

/** burst: 서서 duration 동안 hits번 나누어 타격 → 마무리 연출 (피해는 연타에 모두) */
function executeBurst({ world, file, ult, damage, targets, castId }: PatternCall): UltimateTiming {
  const hits = ult.hits!;
  const duration = ult.duration!;
  const per = damage / hits;
  // 차징 기둥은 연타가 끝날 때까지
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup + duration));
  for (let i = 0; i < hits; i++) {
    world.addEffect(
      new DelayedAction(file.windup + (duration * i) / hits, (w) => {
        const pulseId = w.newId();
        for (const t of targets) {
          if (!t.alive) continue;
          w.dealDamage(t, per, 'ultimate', { skillId: ult.id, castId, pulseId });
          hitMark(w, file, ult, t, i);
        }
      }),
    );
  }
  const finishAt = file.windup + duration;
  world.addEffect(new DelayedAction(finishAt, (w) => targets.filter((t) => t.alive).forEach((t, k) => (k === 0 ? finishMarks : finishMarkSmall)(w, file, ult, t))));
  return { pattern: 'burst', lock: file.castTime, hitsFrom: file.windup, hitsUntil: finishAt, finishAt, dimUntil: finishAt };
}

/**
 * 버프: windup 뒤 duration 동안 궁극기 스킬을 쓸 때마다 추가 타격, 끝나면 쌓은 만큼 마무리.
 * 단일(a)은 그 시전의 첫 대상 하나에게 한 번 더, 다수(b)는 그 스킬 사거리 안 최대 multiTargets마리에게.
 */
class UltimateBuff implements Effect {
  done = false;
  private age = 0;
  private stacks = 0;
  private readonly castId: number;
  /** 추가 타격을 가장 많이 받은 적 (단일 마무리 대상) */
  private readonly hitsByEnemy = new Map<number, number>();
  constructor(
    world: World,
    private readonly file: UltimatesFile,
    private readonly ult: UltimateCore,
    private readonly p: UltimateBuffPattern,
    private readonly damage: number,
    private readonly expected: number,
    private readonly reach: number,
  ) {
    this.castId = world.newId();
    const until = world.time + file.windup + p.duration;
    world.ultimateBuff = { ultId: ult.id, skillId: ult.skillId, stacks: 0, expected, until };
    world.player.ghost = { until, ultId: ult.id };
  }
  private get count(): number {
    return this.ult.type === 'single' ? 1 : this.file.multiTargets;
  }
  update(dt: number, world: World): void {
    this.age += dt;
    if (this.age >= this.file.windup + this.p.duration) {
      this.done = true;
      if (world.ultimateBuff?.ultId === this.ult.id) world.ultimateBuff = null;
      this.finish(world);
    }
  }
  onPlayerCast(world: World, skillId: string, aimAngle: number): void {
    if (this.done || skillId !== this.ult.skillId || this.age < this.file.windup || this.stacks >= this.expected) return;
    const i = this.stacks++;
    if (world.ultimateBuff?.ultId === this.ult.id) world.ultimateBuff.stacks = this.stacks;
    const targets = pickTargets(world, world.player, aimAngle, this.reach, this.count);
    const per = (this.damage * (1 - this.p.finishShare)) / this.expected;
    world.addEffect(
      new DelayedAction(this.p.followUpDelay, (w) => {
        const pulseId = w.newId();
        let any = false;
        for (const t of targets) {
          if (!t.alive) continue;
          any = true;
          patternHit(w, this.file, this.ult, t, per, this.castId, pulseId, i, aimAngle, true);
          this.hitsByEnemy.set(t.id, (this.hitsByEnemy.get(t.id) ?? 0) + 1);
        }
        if (any) w.emitImpact('hit');
      }),
    );
  }
  private finish(world: World): void {
    const amount = this.damage * this.p.finishShare * Math.min(1, this.stacks / this.expected);
    let targets: SimEnemy[];
    if (this.ult.type === 'single') {
      const best = [...this.hitsByEnemy.entries()].sort((a, b) => b[1] - a[1])[0];
      const hit = best && world.enemies.find((e) => e.id === best[0] && e.alive);
      targets = hit ? [hit] : pickTargets(world, world.player, world.player.facing, this.file.range, 1);
    } else targets = pickTargets(world, world.player, world.player.facing, this.file.range, this.count);
    if (this.stacks > 0) heavyFinish(world, this.file, this.ult, targets, amount, this.castId);
  }
  visuals(world: World): Visual[] {
    if (this.age < this.file.windup) return [];
    const pl = world.player;
    const key = ultimateFxKeys(this.ult).aura;
    return [{ shape: 'circle', x: pl.x, y: pl.y, radius: this.file.auraRadius * this.p.auraScale, color: '#ffffff', alpha: this.p.auraAlpha, key, age: this.age, playerBody: 1 }];
  }
}

function executeBuff(world: World, file: UltimatesFile, ult: UltimateCore, p: UltimateBuffPattern, damage: number, env: UltimateEnv): UltimateTiming {
  const s = skillOf(env, ult);
  // 버프 동안 쉬지 않고 쓸 때의 시전 수 (첫 시전은 windup이 끝나는 순간)
  const expected = Math.max(1, Math.ceil(p.duration / s.result.stats.castTime - 1e-9));
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  world.addEffect(new UltimateBuff(world, file, ult, p, damage, expected, reachOf(env, ult)));
  return { pattern: 'buff', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}

/** 기본 돌진 속도 (px/초, 장비 적용 전): 돌진 거리 ÷ (기본 시전 시간 × 이동 비율) */
export function baseDashSpeed(def: SkillDef): number {
  const rt = def.runtime;
  if (rt.kind !== 'dash') throw new Error(`${def.id}는 돌진 스킬이 아님`);
  return rt.distance / (def.base.castTime * rt.dashRatio);
}

/** 질주 궤적 선 (from → from + delta) */
function trail(w: World, ult: UltimateCore, from: Vec, to: Vec): void {
  w.addEffect(
    new Flash({ shape: 'line', x1: from.x, y1: from.y, x2: to.x, y2: to.y, width: RUSH_TRAIL_WIDTH, color: '#ffffff', alpha: 1, key: ultimateRushTrailKey(ult), playerBody: 1 }, w.config.effects.flashTime * RUSH_TRAIL_TTL),
  );
}

/**
 * 질주: 기본 돌진의 배수 속도로 실제 이동하며 벰 (돌진처럼 적을 통과, 그동안 이동 입력 무시). 벨 때마다 속도가 오르고 간격이 줄어듦.
 * 단일은 대상을 passes번 관통 왕복, 다수는 대상들 사이를 passes바퀴 관통한 뒤 원래 자리로 돌아옴. 끝에 마무리.
 */
function executeRush({ world, file, ult, damage, targets, env, castId }: PatternCall, p: UltimateRushPattern): UltimateTiming {
  const base = baseDashSpeed(skillOf(env, ult).def);
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  const per = (damage * (1 - p.finishShare)) / p.passes;
  const single = ult.type === 'single';
  // 구간: 대상 하나씩 관통 (다수는 바퀴마다 모든 대상), 다수는 마지막에 원래 자리로 돌아옴
  const legs: (SimEnemy | 'return')[] = [];
  for (let r = 0; r < p.passes; r++) legs.push(...targets);
  if (!single && targets.length > 0) legs.push('return');
  const n = legs.length;
  const starts = rampTimes(p.intervalStart, p.intervalEnd, n);
  let home: Vec | null = null;
  const turn = (p.turnDeg * Math.PI) / 180;
  legs.forEach((leg, i) => {
    const slot = ramp(p.intervalStart, p.intervalEnd, i, n);
    const speed = base * ramp(p.speedScaleStart, p.speedScale, i, n);
    world.addEffect(
      new DelayedAction(file.windup + starts[i]!, (w) => {
        const from = { x: w.player.x, y: w.player.y };
        home ??= from;
        let to: Vec;
        if (leg === 'return') to = home;
        else {
          if (!leg.alive) return;
          // 대상 너머 overshoot까지 관통. 단일은 왕복마다 방향을 엇갈려 돌림 (별 모양 궤적)
          const a = Math.atan2(leg.y - from.y, leg.x - from.x) + (single ? (i % 2 ? turn : -turn) : 0);
          const d = leg.radius + p.overshoot;
          to = { x: leg.x + Math.cos(a) * d, y: leg.y + Math.sin(a) * d };
        }
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const delta = w.clampTravel(from.x, from.y, angle, Math.hypot(to.x - from.x, to.y - from.y));
        const seconds = Math.min(slot, Math.max(1e-3, Math.hypot(delta.x, delta.y) / speed));
        w.startDash(delta.x, delta.y, seconds);
        trail(w, ult, from, { x: from.x + delta.x, y: from.y + delta.y });
        if (leg === 'return') return;
        w.addEffect(
          new DelayedAction(seconds, (w2) => {
            if (!leg.alive) return;
            patternHit(w2, file, ult, leg, per, castId, w2.newId(), i, angle, false);
            w2.emitImpact('hit');
          }),
        );
      }),
    );
  });
  const end = file.windup + starts[n - 1]! + ramp(p.intervalStart, p.intervalEnd, n - 1, n) + p.finishDelay;
  const finishAt = n > 0 ? end : file.windup;
  world.addEffect(new DelayedAction(finishAt, (w) => heavyFinish(w, file, ult, targets, damage * p.finishShare, castId)));
  world.holdPlayer(world.time + finishAt);
  world.player.ghost = { until: world.time + finishAt, ultId: ult.id };
  return { pattern: 'rush', lock: finishAt, hitsFrom: file.windup, hitsUntil: finishAt, dimUntil: finishAt };
}

/** 허공에 남는 베기 선 (시간 정지가 풀릴 때까지) */
function severLine(w: World, at: Vec, angle: number, half: number, ttl: number): void {
  const dx = Math.cos(angle) * half;
  const dy = Math.sin(angle) * half;
  w.addEffect(new Flash({ shape: 'line', x1: at.x - dx, y1: at.y - dy, x2: at.x + dx, y2: at.y + dy, width: RUSH_TRAIL_WIDTH, color: '#ffffff', alpha: 1, key: IAIDO_KEY, playerBody: 1 }, ttl));
}

/**
 * 시간 정지. 단일: 시전하는 순간부터 적이 멈추고(화면 흑백) 기를 모았다가, 대상을 꿰뚫고 지나가며 허공에 베기 선을 남김 →
 * 시간이 다시 흐르는 순간 피해 전부. 다수: 주기마다 사거리 안 적들을 잠깐 멈추고 베기 선을 남긴 뒤 풀리며 피해 (그동안 캐릭터는 자유)
 */
function executeTimeStop({ world, file, ult, damage, targets, env, castId }: PatternCall, p: UltimateTimeStopPattern): UltimateTiming {
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, ult.type === 'single' ? file.windup + p.freeze : file.windup));
  if (ult.type === 'single') {
    const release = file.windup + p.freeze;
    const releaseAt = world.time + release;
    world.freezeUntil = Math.max(world.freezeUntil, releaseAt);
    world.holdPlayer(releaseAt);
    const t = targets[0];
    if (t) {
      // 기를 모은 뒤 대상을 꿰뚫고 지나감: 대상 너머에 서고, 지나간 자리에 베기 선이 풀릴 때까지 남음
      world.addEffect(
        new DelayedAction(file.windup + p.freeze * SEVER_AT, (w) => {
          if (!t.alive) return;
          const from = { x: w.player.x, y: w.player.y };
          const a = Math.atan2(t.y - from.y, t.x - from.x);
          const d = t.radius + SEVER_GAP;
          w.teleportPlayer(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d);
          w.player.facing = a + Math.PI;
          w.player.ghost = { until: w.time + w.config.effects.flashTime, ultId: ult.id };
          trail(w, ult, from, { x: w.player.x, y: w.player.y });
          severLine(w, t, a, t.radius + SEVER_LINE, Math.max(0.1, releaseAt - w.time + w.config.effects.flashTime));
        }),
      );
    }
    world.addEffect(new DelayedAction(release, (w) => heavyFinish(w, file, ult, targets, damage, castId)));
    return { pattern: 'timestop', lock: release, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: release };
  }
  // 다수: 주기마다 지금 사거리 안 적들
  const reach = reachOf(env, ult) * p.reachScale;
  const per = damage / p.cycles;
  for (let k = 0; k < p.cycles; k++) {
    const startAt = file.windup + k * p.cycleInterval;
    world.addEffect(
      new DelayedAction(startAt, (w) => {
        const hit = nearbyTargets(w, file, reach);
        if (hit.length === 0) return;
        w.freezeUntil = Math.max(w.freezeUntil, w.time + p.freeze);
        hit.forEach((t, j) => severLine(w, t, (k * 3 + j) * JITTER_STEP, t.radius + SEVER_LINE * 0.6, p.freeze + w.config.effects.flashTime));
        w.addEffect(
          new DelayedAction(p.freeze, (w2) => {
            const alive = hit.filter((t) => t.alive);
            if (k === p.cycles - 1) heavyFinish(w2, file, ult, alive, per, castId);
            else {
              const pulseId = w2.newId();
              alive.forEach((t, j) => patternHit(w2, file, ult, t, per, castId, pulseId, k * 5 + j, j * JITTER_STEP, true));
              if (alive.length > 0) w2.emitImpact('hit');
            }
          }),
        );
      }),
    );
  }
  return { pattern: 'timestop', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}

/**
 * 변신 (다수): 캐릭터가 회오리가 되어 자유롭게 이동하며 tickInterval마다 그 스킬 사거리 안 적을 베고 끌어당김 (다른 스킬은 못 씀).
 * 끝에 마무리하며 밀어냄
 */
class Tornado implements Effect {
  done = false;
  private age = 0;
  private ticks = 0;
  private hitTicks = 0;
  constructor(
    private readonly c: PatternCall,
    private readonly p: UltimateTransformPattern,
    private readonly reach: number,
    private readonly totalTicks: number,
  ) {}
  update(dt: number, world: World): void {
    const { file, ult, damage, castId } = this.c;
    this.age += dt;
    const active = this.age - file.windup;
    if (active < 0) return;
    if (this.p.pullSpeed > 0) {
      const pl = world.player;
      for (const e of world.aliveEnemies()) {
        const dx = pl.x - e.x;
        const dy = pl.y - e.y;
        const dist = Math.hypot(dx, dy) || 1e-3;
        const gap = dist - (pl.radius + e.radius + PULL_GAP);
        if (dist > this.reach + e.radius || gap <= 0) continue;
        const step = Math.min(gap, this.p.pullSpeed * dt);
        e.x += (dx / dist) * step;
        e.y += (dy / dist) * step;
      }
    }
    const per = (damage * (1 - this.p.finishShare)) / this.totalTicks;
    while (this.ticks < this.totalTicks && active >= (this.ticks + 1) * this.p.tickInterval) {
      const i = this.ticks++;
      const pl = world.player;
      world.addEffect(new Flash({ shape: 'circle', x: pl.x, y: pl.y, radius: this.reach * TORNADO_SCALE, angle: i * JITTER_STEP, color: '#ffffff', alpha: 1, key: WHIRL_KEY }, this.p.tickInterval * 3));
      const hit = nearbyTargets(world, file, this.reach);
      const pulseId = world.newId();
      for (const t of hit) patternHit(world, file, ult, t, per, castId, pulseId, i, i * JITTER_STEP, false);
      if (hit.length > 0) {
        this.hitTicks++;
        if (i % DENSE_IMPACT_EVERY === 0) world.emitImpact('hit');
      }
    }
    if (active >= this.p.duration) {
      this.done = true;
      this.finish(world);
    }
  }
  private finish(world: World): void {
    const { file, ult, damage, castId } = this.c;
    if (this.hitTicks === 0) return;
    const finishTargets = nearbyTargets(world, file, this.reach);
    heavyFinish(world, file, ult, finishTargets, damage * this.p.finishShare * (this.hitTicks / this.totalTicks), castId);
    if (this.p.pushDistance > 0) {
      const pl = world.player;
      const { width, height } = world.config.arena;
      for (const e of finishTargets) {
        const a = Math.atan2(e.y - pl.y, e.x - pl.x);
        e.x = clamp(e.x + Math.cos(a) * this.p.pushDistance, e.radius, width - e.radius);
        e.y = clamp(e.y + Math.sin(a) * this.p.pushDistance, e.radius, height - e.radius);
      }
    }
  }
  visuals(): Visual[] {
    return [];
  }
}

function executeTransform(c: PatternCall, p: UltimateTransformPattern): UltimateTiming {
  const { world, file, ult } = c;
  const reach = reachOf(c.env, ult);
  const totalTicks = countIn(p.duration, p.tickInterval);
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  world.addEffect(new Tornado(c, p, reach, totalTicks));
  const end = file.windup + p.duration;
  world.player.ghost = { until: world.time + end, ultId: ult.id };
  // 회전 동작을 변신하는 동안 계속 (한 바퀴 tickInterval × 2초 정도)
  return { pattern: 'transform', lock: end, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup, motionRepeat: Math.max(1, Math.round(end / (p.tickInterval * 2))) };
}

/**
 * 윤무 (단일): 캐릭터가 대상 둘레를 실제로 돌며 좁혀 들어가 hits번 벰 (이동 입력 무시, 대상이 움직이면 따라감).
 * 끝에 대상 중심에서 회오리 올려베기
 */
class Dance implements Effect {
  done = false;
  private age = 0;
  private hits = 0;
  private readonly start: number;
  constructor(
    private readonly c: PatternCall,
    private readonly p: UltimateDancePattern,
    private readonly target: SimEnemy,
    private readonly reach: number,
  ) {
    this.start = Math.atan2(c.world.player.y - target.y, c.world.player.x - target.x);
  }
  update(dt: number, world: World): void {
    const { file, ult, damage, castId } = this.c;
    this.age += dt;
    const active = this.age - file.windup;
    if (active < 0 || this.done) return;
    const t = this.target;
    const u = Math.min(1, active / this.p.duration);
    if (t.alive) {
      // 대상 둘레를 돌며 반지름이 좁혀 들어감 (대상이 움직이면 같이 움직임)
      const a = this.start + u * this.p.revolutions * Math.PI * 2;
      const r = t.radius + this.p.radiusStart + (this.p.radiusEnd - this.p.radiusStart) * u;
      world.teleportPlayer(t.x + Math.cos(a) * r, t.y + Math.sin(a) * r);
      world.player.facing = a + Math.PI;
    }
    const per = (damage * (1 - this.p.finishShare)) / this.p.hits;
    while (this.hits < this.p.hits && active >= ((this.hits + 1) * this.p.duration) / this.p.hits) {
      const i = this.hits++;
      if (!t.alive) continue;
      const pl = world.player;
      world.addEffect(new Flash({ shape: 'circle', x: pl.x, y: pl.y, radius: this.reach * DANCE_TORNADO, angle: i * JITTER_STEP, color: '#ffffff', alpha: 1, key: WHIRL_KEY }, world.config.effects.flashTime));
      patternHit(world, file, ult, t, per, castId, world.newId(), i, Math.atan2(t.y - pl.y, t.x - pl.x), false);
      if (i % DENSE_IMPACT_EVERY === 0) world.emitImpact('hit');
    }
    if (active >= this.p.duration) {
      this.done = true;
      world.addEffect(
        new DelayedAction(this.p.finishDelay, (w) => {
          if (!t.alive) return;
          // 중심에서 솟구치는 큰 회오리
          w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: this.reach * TORNADO_SCALE * 1.4, color: '#ffffff', alpha: 1, key: WHIRL_KEY }, w.config.effects.flashTime * FINISH_TTL));
          heavyFinish(w, file, ult, [t], damage * this.p.finishShare, castId);
        }),
      );
    }
  }
  visuals(): Visual[] {
    return [];
  }
}

function executeDance(c: PatternCall, p: UltimateDancePattern): UltimateTiming {
  const { world, file, ult, targets } = c;
  const end = file.windup + p.duration + p.finishDelay;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  const t = targets[0];
  if (t) world.addEffect(new Dance(c, p, t, reachOf(c.env, ult)));
  world.holdPlayer(world.time + end);
  world.player.ghost = { until: world.time + file.windup + p.duration, ultId: ult.id };
  return { pattern: 'dance', lock: end, hitsFrom: file.windup, hitsUntil: file.windup + p.duration, dimUntil: end, motionRepeat: Math.max(1, Math.round(p.revolutions * 2)) };
}

/** 궁극기 검기: 대상을 쫓아 날아가 맞으면 onArrive (대상이 사라지면 onArrive(false)) */
class UltProjectile implements Effect {
  done = false;
  private age = 0;
  private x: number;
  private y: number;
  private heading: number;
  constructor(
    from: Vec,
    private readonly target: SimEnemy,
    private readonly speed: number,
    private readonly radius: number,
    private readonly onArrive: (w: World, hit: boolean) => void,
  ) {
    this.x = from.x;
    this.y = from.y;
    this.heading = Math.atan2(target.y - from.y, target.x - from.x);
  }
  update(dt: number, world: World): void {
    this.age += dt;
    const t = this.target;
    if (!t.alive) {
      this.done = true;
      this.onArrive(world, false);
      return;
    }
    const dx = t.x - this.x;
    const dy = t.y - this.y;
    const dist = Math.hypot(dx, dy);
    const step = this.speed * dt;
    this.heading = Math.atan2(dy, dx);
    if (dist <= step + t.radius * 0.5) {
      this.done = true;
      this.onArrive(world, true);
      return;
    }
    this.x += (dx / dist) * step;
    this.y += (dy / dist) * step;
  }
  visuals(): Visual[] {
    return [{ shape: 'circle', x: this.x, y: this.y, radius: this.radius, color: '#ffffff', alpha: 1, angle: this.heading, key: WAVE_KEY, age: this.age, playerBody: 1 }];
  }
}

/** 그 스킬의 검기 반지름 */
function waveRadius(env: UltimateEnv, ult: UltimateCore): number {
  const rt = skillOf(env, ult).def.runtime;
  return rt.kind === 'projectile' ? rt.radius : DEFAULT_WAVE_RADIUS;
}

/** 검기 적중 폭발 표시 */
function waveImpact(w: World, t: SimEnemy, scale: number): void {
  w.addEffect(new Flash({ shape: 'circle', x: t.x, y: t.y, radius: t.radius * scale, color: '#ffffff', alpha: 1, key: WAVE_IMPACT_KEY, body: { enemyId: t.id, lift: 1 } }, w.config.effects.flashTime));
}

/** 연사: 제자리에서 검기를 점점 빠르게 연달아 쏘고, 마지막에 거대 검기 한 발 */
function executeVolley({ world, file, ult, damage, targets, env, castId }: PatternCall, p: UltimateVolleyPattern): UltimateTiming {
  const t = targets[0];
  const r = waveRadius(env, ult);
  const times = rampTimes(p.intervalStart, p.intervalEnd, p.shots);
  const per = (damage * (1 - p.finishShare)) / p.shots;
  const lastShot = file.windup + times[p.shots - 1]!;
  const bigAt = lastShot + p.intervalStart;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, bigAt));
  world.holdPlayer(world.time + bigAt);
  if (t) {
    times.forEach((at, i) =>
      world.addEffect(
        new DelayedAction(file.windup + at, (w) =>
          w.addEffect(
            new UltProjectile(w.player, t, p.speed, r, (w2, hit) => {
              if (!hit) return;
              patternHit(w2, file, ult, t, per, castId, w2.newId(), i, i * JITTER_STEP, false);
              waveImpact(w2, t, 1.2);
              if (i % DENSE_IMPACT_EVERY === 0) w2.emitImpact('hit');
            }),
          ),
        ),
      ),
    );
    world.addEffect(
      new DelayedAction(bigAt, (w) =>
        w.addEffect(
          new UltProjectile(w.player, t, p.speed * 0.6, r * p.bigScale, (w2, hit) => {
            if (!hit) return;
            waveImpact(w2, t, 3);
            heavyFinish(w2, file, ult, [t], damage * p.finishShare, castId);
          }),
        ),
      ),
    );
  }
  return { pattern: 'volley', lock: bigAt, hitsFrom: file.windup, hitsUntil: bigAt, dimUntil: bigAt + 0.4 };
}

/**
 * 연쇄 분열 (지속): interval마다 캐릭터에게서 거대 검기 → 터지며 사거리 안 적마다 갈라짐(1세대) → 맞은 자리에서 다시 모든 적에게 갈라짐(2세대).
 * 한 주기의 대상 하나당 피해 = damage ÷ 주기 수를 shares 비율로. 마지막 주기가 끝나면 마무리 연출
 */
function executeCascade({ world, file, ult, damage, env, castId }: PatternCall, p: UltimateCascadePattern): UltimateTiming {
  const [s0, s1, s2] = p.shares as [number, number, number];
  const r = waveRadius(env, ult);
  const reach = reachOf(env, ult) * p.reachScale;
  const cycles = countIn(p.duration, p.interval);
  const perCycle = damage / cycles;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  let i = 0;
  const fan = (from: Vec, k: number, total: number): Vec => {
    const a = (k / total) * Math.PI * 2;
    return { x: from.x + Math.cos(a) * SPLIT_SPREAD, y: from.y + Math.sin(a) * SPLIT_SPREAD };
  };
  const cycle = (w: World, k: number) => {
    const targets = nearbyTargets(w, file, reach);
    const first = targets[0];
    if (!first) return;
    const n = targets.length;
    const last = k === cycles - 1;
    let pending = 0;
    const settle = (w2: World) => {
      if (--pending === 0 && last) heavyFinish(w2, file, ult, targets, 0, castId);
    };
    const secondGen = (w2: World, from: SimEnemy) => {
      targets.forEach((t) => {
        pending++;
        w2.addEffect(
          new UltProjectile(fan(from, pending, n + 1), t, p.speed, r, (w3, hit) => {
            if (hit) patternHit(w3, file, ult, t, (perCycle * s2) / n, castId, w3.newId(), i++, 0, false);
            settle(w3);
          }),
        );
      });
    };
    pending++;
    w.addEffect(
      new UltProjectile(w.player, first, p.speed * 0.7, r * p.bigScale, (w2, hit) => {
        if (hit) waveImpact(w2, first, 3);
        const pulse = w2.newId();
        for (const t of targets) if (t.alive) patternHit(w2, file, ult, t, perCycle * s0, castId, pulse, i++, 0, true);
        w2.emitImpact('hit');
        targets.forEach((t, j) => {
          pending++;
          w2.addEffect(
            new UltProjectile(fan(first, j, n), t, p.speed, r, (w3, hit1) => {
              if (hit1) {
                patternHit(w3, file, ult, t, perCycle * s1, castId, w3.newId(), i++, 0, false);
                secondGen(w3, t);
              }
              settle(w3);
            }),
          );
        });
        settle(w2);
      }),
    );
  };
  for (let k = 0; k < cycles; k++) world.addEffect(new DelayedAction(file.windup + k * p.interval, (w) => cycle(w, k)));
  return { pattern: 'cascade', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}

/** 가속 연타: 제자리에서 점점 빨라지며 베고, 끝에 대상 안에서 내폭 */
function executeCrescendo({ world, file, ult, damage, targets, castId }: PatternCall, p: UltimateCrescendoPattern): UltimateTiming {
  const times = rampTimes(p.intervalStart, p.intervalEnd, p.hits);
  const per = (damage * (1 - p.finishShare)) / p.hits;
  const last = file.windup + times[p.hits - 1]!;
  const finishAt = last + p.finishDelay;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, finishAt));
  times.forEach((at, i) =>
    world.addEffect(
      new DelayedAction(file.windup + at, (w) => {
        const pulseId = w.newId();
        for (const t of targets) {
          if (!t.alive) continue;
          patternHit(w, file, ult, t, per, castId, pulseId, i, i * JITTER_STEP, false);
          w.addEffect(
            new Flash({ shape: 'circle', x: t.x, y: t.y, radius: Math.max(t.radius * 1.6, file.hitRadius * 0.8), angle: i * JITTER_STEP, color: '#ffffff', alpha: 1, key: BARRAGE_KEY, body: { enemyId: t.id, lift: 1 } }, w.config.effects.flashTime * DENSE_MARK_TTL),
          );
        }
        if (i % DENSE_IMPACT_EVERY === 0) w.emitImpact('hit');
      }),
    ),
  );
  world.addEffect(new DelayedAction(finishAt, (w) => heavyFinish(w, file, ult, targets, damage * p.finishShare, castId)));
  return { pattern: 'crescendo', lock: finishAt, hitsFrom: file.windup, hitsUntil: last, dimUntil: finishAt };
}

/** 낙하하는 찌르기: fallTime 동안 대상 위 높은 곳에서 떨어져 꽂히면 onLand */
class FallingStrike implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly target: SimEnemy,
    private readonly fallTime: number,
    private readonly height: number,
    private readonly radius: number,
    private readonly key: string,
    private readonly onLand: (w: World) => void,
  ) {}
  update(dt: number, world: World): void {
    this.age += dt;
    if (this.age >= this.fallTime) {
      this.done = true;
      if (this.target.alive) this.onLand(world);
    }
  }
  visuals(): Visual[] {
    const t = this.target;
    if (!t.alive) return [];
    const u = Math.min(1, this.age / this.fallTime);
    return [{ shape: 'circle', x: t.x, y: t.y - this.height * (1 - u * u), radius: this.radius, angle: Math.PI, color: '#ffffff', alpha: 1, key: this.key, t: u, age: this.age, body: { enemyId: t.id, lift: 1 } }];
  }
}

/** 낙하 (지속): interval마다 캐릭터 둘레 사거리 안 적들 위로 찌르기가 떨어지고, 끝에 일제히 꽂힘 */
function executeRain({ world, file, ult, damage, env, castId }: PatternCall, p: UltimateRainPattern): UltimateTiming {
  const reach = reachOf(env, ult) * p.reachScale;
  const ticks = countIn(p.duration, p.interval);
  const per = (damage * (1 - p.finishShare)) / ticks;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  let landed = 0;
  let n = 0;
  for (let k = 0; k < ticks; k++) {
    world.addEffect(
      new DelayedAction(file.windup + k * p.interval, (w) => {
        const hit = nearbyTargets(w, file, reach);
        if (hit.length > 0) landed++;
        for (const t of hit) {
          const i = n++;
          w.addEffect(
            new FallingStrike(t, p.fallTime, RAIN_HEIGHT, RAIN_RADIUS, BARRAGE_KEY, (w2) => {
              patternHit(w2, file, ult, t, per, castId, w2.newId(), i, Math.PI / 2, false);
              if (i % (DENSE_IMPACT_EVERY * 2) === 0) w2.emitImpact('hit');
            }),
          );
        }
      }),
    );
  }
  const finishAt = file.windup + p.duration + p.fallTime + p.finishDelay;
  world.addEffect(new DelayedAction(finishAt, (w) => landed > 0 && heavyFinish(w, file, ult, nearbyTargets(w, file, reach), (damage * p.finishShare * landed) / ticks, castId)));
  return { pattern: 'rain', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}

/** 소환 (다수, 지속): 캐릭터 위 비검이 점점 늘며 interval마다 사거리 안 적들에게 사출 (그동안 캐릭터는 자유) */
class SummonedBlades implements Effect {
  done = false;
  private age = 0;
  private volleys = 0;
  private landedWeight = 0;
  private dart: { targets: SimEnemy[]; age: number } | null = null;
  private readonly weights: number[];
  private readonly totalWeight: number;
  constructor(
    private readonly c: PatternCall,
    private readonly p: UltimateSummonPattern,
    private readonly reach: number,
  ) {
    // 사출 때의 비검 수만큼 무겁게 (비검이 늘수록 큰 피해)
    this.weights = Array.from({ length: countIn(p.duration, p.interval) }, (_, i) => this.bladesAt((i + 1) * p.interval));
    this.totalWeight = this.weights.reduce((a, b) => a + b, 0);
  }
  private bladesAt(active: number): number {
    return Math.min(this.p.maxBlades, this.p.blades + Math.floor(active / this.p.growEvery));
  }
  update(dt: number, world: World): void {
    const { file, ult, damage, castId } = this.c;
    this.age += dt;
    if (this.dart) {
      this.dart.age += dt;
      if (this.dart.age >= DART_TIME) this.dart = null;
    }
    const active = this.age - file.windup;
    if (active < 0) return;
    while (this.volleys < this.weights.length && active >= (this.volleys + 1) * this.p.interval) {
      const i = this.volleys++;
      const w = this.weights[i]!;
      const hit = nearbyTargets(world, file, this.reach);
      if (hit.length === 0) continue;
      this.landedWeight += w;
      const amount = (damage * (1 - this.p.finishShare) * w) / this.totalWeight;
      const pulseId = world.newId();
      for (const t of hit) patternHit(world, file, ult, t, amount, castId, pulseId, i, i * JITTER_STEP, false);
      this.dart = { targets: hit, age: 0 };
    }
    if (active >= this.p.duration) {
      this.done = true;
      if (this.landedWeight > 0) heavyFinish(world, file, ult, nearbyTargets(world, file, this.reach), damage * this.p.finishShare * (this.landedWeight / this.totalWeight), castId);
    }
  }
  visuals(world: World): Visual[] {
    const active = this.age - this.c.file.windup;
    if (active < 0) return [];
    const spin = world.time * BLADE_SPIN;
    const pl = world.player;
    const n = this.bladesAt(active);
    const u = this.dart ? Math.sin((Math.PI * this.dart.age) / DART_TIME) : 0;
    return Array.from({ length: n }, (_, k): Visual => {
      const a = spin + (k / n) * Math.PI * 2;
      const o = { x: pl.x + Math.cos(a) * HALO_RADIUS, y: pl.y + Math.sin(a) * HALO_RADIUS * 0.6 };
      const t = this.dart?.targets[k % this.dart.targets.length];
      const at = t && t.alive ? { x: o.x + (t.x - o.x) * u, y: o.y + (t.y - o.y) * u, angle: Math.atan2(t.y - o.y, t.x - o.x) + Math.PI / 2 } : { ...o, angle: a + Math.PI / 2 };
      return { shape: 'circle', ...at, radius: BLADE_RADIUS, color: '#ffffff', alpha: 0.95, key: BLADE_KEY, age: this.age, playerBody: 1 };
    });
  }
}

function executeSummon(c: PatternCall, p: UltimateSummonPattern): UltimateTiming {
  const { world, file, ult } = c;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  world.addEffect(new SummonedBlades(c, p, reachOf(c.env, ult) * p.reachScale));
  return { pattern: 'summon', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}

/**
 * 검진 (단일): 대상 둘레에 비검 고리가 차례로 나타나 소용돌이치며 조여 들어가 동시에 꽂히고(고리마다 비검 수에 비례한 피해),
 * 마지막에 하늘에서 거대 검이 떨어져 꿰뚫음
 */
class BladeRing implements Effect {
  done = false;
  private age = 0;
  constructor(
    private readonly target: SimEnemy,
    private readonly count: number,
    private readonly ringRadius: number,
    private readonly gatherTime: number,
    private readonly turn: number,
    private readonly onClose: (w: World) => void,
  ) {}
  update(dt: number, world: World): void {
    this.age += dt;
    if (this.age >= this.gatherTime) {
      this.done = true;
      if (this.target.alive) this.onClose(world);
    }
  }
  visuals(): Visual[] {
    const t = this.target;
    if (!t.alive) return [];
    const u = Math.min(1, this.age / this.gatherTime);
    // 처음엔 천천히, 끝에 빠르게 조여 듦
    const close = u * u * u;
    const r = t.radius + (this.ringRadius - t.radius) * (1 - close);
    return Array.from({ length: this.count }, (_, k): Visual => {
      const a = this.turn + (k / this.count) * Math.PI * 2 + close * FORMATION_TWIST * Math.PI * 2;
      const x = t.x + Math.cos(a) * r;
      const y = t.y + Math.sin(a) * r * 0.7;
      // 칼끝이 대상(중심)을 향함
      return { shape: 'circle', x, y, radius: BLADE_RADIUS, angle: Math.atan2(t.y - y, t.x - x) + Math.PI / 2, color: '#ffffff', alpha: 0.95, key: BLADE_KEY, age: this.age, body: { enemyId: t.id, lift: 1 } };
    });
  }
}

function executeFormation({ world, file, ult, damage, targets, castId }: PatternCall, p: UltimateFormationPattern): UltimateTiming {
  const t = targets[0];
  const total = p.waves.reduce((a, b) => a + b, 0);
  const lastClose = file.windup + (p.waves.length - 1) * p.waveInterval + p.gatherTime;
  const dropAt = lastClose + p.giantDelay;
  const end = dropAt + p.fallTime;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, end));
  if (t) {
    p.waves.forEach((count, k) =>
      world.addEffect(
        new DelayedAction(file.windup + k * p.waveInterval, (w) =>
          w.addEffect(
            new BladeRing(t, count, p.ringRadius, p.gatherTime, k * JITTER_STEP, (w2) => {
              patternHit(w2, file, ult, t, (damage * (1 - p.finishShare) * count) / total, castId, w2.newId(), k, k * JITTER_STEP, true);
              w2.emitImpact('hit');
            }),
          ),
        ),
      ),
    );
    world.addEffect(
      new DelayedAction(dropAt, (w) =>
        w.addEffect(new FallingStrike(t, p.fallTime, GIANT_HEIGHT, BLADE_RADIUS * p.giantScale, BLADE_KEY, (w2) => heavyFinish(w2, file, ult, [t], damage * p.finishShare, castId))),
      ),
    );
  }
  return { pattern: 'formation', lock: end, hitsFrom: file.windup, hitsUntil: lastClose, dimUntil: end };
}

/** 분신 하나: dashTime 동안 from → to로 달리며 중간에 대상을 벰 (캐릭터 그림, 궤적) */
class PhantomDash implements Effect {
  done = false;
  private age = 0;
  private struck = false;
  constructor(
    private readonly ult: UltimateCore,
    private readonly from: Vec,
    private readonly to: Vec,
    private readonly dashTime: number,
    private readonly onStrike: (w: World) => void,
  ) {}
  update(dt: number, world: World): void {
    this.age += dt;
    if (!this.struck && this.age >= this.dashTime / 2) {
      this.struck = true;
      this.onStrike(world);
    }
    if (this.age >= this.dashTime) {
      this.done = true;
      trail(world, this.ult, this.from, this.to);
    }
  }
  visuals(): Visual[] {
    const u = Math.min(1, this.age / this.dashTime);
    const angle = Math.atan2(this.to.y - this.from.y, this.to.x - this.from.x);
    return [
      { shape: 'circle', x: this.from.x + (this.to.x - this.from.x) * u, y: this.from.y + (this.to.y - this.from.y) * u, radius: 1, angle, color: '#ffffff', alpha: 0.85, t: u, ghost: { ultId: this.ult.id, motion: PHANTOM_MOTION } },
    ];
  }
}

/** 분신 질주 (다수, 지속): interval마다 사거리 안 적마다 분신이 나타나 그 적을 꿰뚫고 지나가고, 캐릭터도 첫 대상을 꿰뚫고 함께 달림. 끝에 모두 터짐 */
function executePhantom({ world, file, ult, damage, env, castId }: PatternCall, p: UltimatePhantomPattern): UltimateTiming {
  const reach = reachOf(env, ult) * p.reachScale;
  const ticks = countIn(p.duration, p.interval);
  const per = (damage * (1 - p.finishShare)) / ticks;
  world.addEffect(new PlayerAura(ultimateFxKeys(ult).aura, file.auraRadius, file.windup));
  let landed = 0;
  let n = 0;
  for (let k = 0; k < ticks; k++) {
    world.addEffect(
      new DelayedAction(file.windup + k * p.interval, (w) => {
        const hit = nearbyTargets(w, file, reach);
        if (hit.length > 0) landed++;
        // 캐릭터도 분신과 함께 달림 (2026-12-05): 주기마다 첫 대상을 꿰뚫고 그 너머까지 같은 시간에 돌진 (경기장 밖으로는 안 나감)
        const lead = hit[0];
        if (lead && !w.isDashing()) {
          const pl = w.player;
          const ang = Math.atan2(lead.y - pl.y, lead.x - pl.x);
          const run = Math.max(p.minTravel, Math.hypot(lead.x - pl.x, lead.y - pl.y) + lead.radius + p.overshoot);
          const delta = w.clampTravel(pl.x, pl.y, ang, run);
          w.startDash(delta.x, delta.y, p.dashTime);
          pl.facing = ang;
        }
        hit.forEach((t, j) => {
          const i = n++;
          // 방향은 주기와 대상마다 돌려 사방에서 꿰뚫음
          const a = (k * 2 + j) * JITTER_STEP;
          // 대상 너머 overshoot, 한 번에 적어도 minTravel만큼 달림
          const d = Math.max(t.radius + p.overshoot, p.minTravel / 2);
          const from = { x: t.x - Math.cos(a) * d, y: t.y - Math.sin(a) * d };
          const to = { x: t.x + Math.cos(a) * d, y: t.y + Math.sin(a) * d };
          w.addEffect(
            new PhantomDash(ult, from, to, p.dashTime, (w2) => {
              if (!t.alive) return;
              patternHit(w2, file, ult, t, per, castId, w2.newId(), i, a, false);
              if (i % (DENSE_IMPACT_EVERY * 2) === 0) w2.emitImpact('hit');
            }),
          );
        });
      }),
    );
  }
  const finishAt = file.windup + p.duration + p.dashTime;
  world.addEffect(new DelayedAction(finishAt, (w) => landed > 0 && heavyFinish(w, file, ult, nearbyTargets(w, file, reach), (damage * p.finishShare * landed) / ticks, castId)));
  return { pattern: 'phantom', lock: file.windup, hitsFrom: file.windup, hitsUntil: file.windup, dimUntil: file.windup };
}
