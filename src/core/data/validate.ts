import { BEHAVIORS } from '../combat/behaviors';
import { SKILL_STAT_IDS, STAT_RULES } from '../modifiers/statRules';
import type { BehaviorType, ModifierDef, RawGameData, SkillDef, StatId, UltimateCore } from './types';

/**
 * 데이터 검증 (스킬·태그·클래스·상황·궁극기). 문제가 있으면 사람이 읽을 수 있는 오류 목록을 돌려줍니다.
 * 출정 규칙과 형태 사다리는 core/expedition/data.ts의 validateExpedition이 검증합니다 (v2, 2026-12-07).
 */
export function validateGameData(raw: RawGameData): string[] {
  const errors: string[] = [];
  const err = (msg: string) => errors.push(msg);

  const checkUnique = (kind: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) err(`${kind} ID 중복: ${id}`);
      seen.add(id);
    }
  };
  checkUnique('태그', raw.tags.map((t) => t.id));
  checkUnique('스킬', raw.skills.map((s) => s.id));

  const skills = new Map(raw.skills.map((s) => [s.id, s]));
  const tags = new Set(raw.tags.map((t) => t.id));

  // 스킬
  for (const skill of raw.skills) {
    if (skill.tags.length === 0) err(`스킬 ${skill.id}: 태그가 없음`);
    for (const t of skill.tags) if (!tags.has(t)) err(`스킬 ${skill.id}: tags.json에 없는 태그 ${t}`);
    for (const stat of SKILL_STAT_IDS) {
      const v = skill.base[stat];
      if (typeof v !== 'number' || !Number.isFinite(v)) err(`스킬 ${skill.id}: base.${stat} 값이 없음`);
    }
    if (!(skill.base.castTime > 0)) err(`스킬 ${skill.id}: castTime은 0보다 커야 함`);
    if (skill.base.cooldown < 0) err(`스킬 ${skill.id}: cooldown은 음수일 수 없음`);
    if (!(skill.base.maxTargets >= 1 && Number.isInteger(skill.base.maxTargets))) err(`스킬 ${skill.id}: maxTargets는 1 이상의 정수여야 함`);
    if (!(typeof skill.range === 'number' && skill.range > 0)) err(`스킬 ${skill.id}: range(다수기 사거리)는 0보다 커야 함`);
    const rt = skill.runtime as SkillDef['runtime'] | undefined;
    const positive = (v: unknown) => typeof v === 'number' && v > 0;
    if (skill.mechanics) {
      for (const k of Object.keys(skill.mechanics)) if (k !== 'a') err(`스킬 ${skill.id}: mechanics는 a(보스 세팅)만 둘 수 있음 (b 세팅·기본 상태는 손이 필요 없게)`);
      const m = skill.mechanics.a;
      const where = `스킬 ${skill.id}: mechanics.a`;
      if (m?.type === 'charge') {
        if (!positive(m.chargeTime) || !positive(m.maxHold)) err(`${where}: chargeTime·maxHold는 0보다 커야 함`);
        if (!(m.fullMultiplier > 1)) err(`${where}: fullMultiplier는 1보다 커야 함`);
        if (!(m.moveScale > 0 && m.moveScale <= 1)) err(`${where}: moveScale은 0 초과 1 이하`);
      } else if (m?.type === 'distance') {
        if (!(m.minDistance >= 0 && m.maxDistance > m.minDistance) || ![m.rampTime, m.decayTime, m.maxBonus].every(positive)) err(`${where}: 0 <= minDistance < maxDistance, rampTime·decayTime·maxBonus > 0`);
      } else if (m?.type === 'tip') {
        if (!(m.minDistance >= 0 && m.maxDistance > m.minDistance) || !positive(m.bonus)) err(`${where}: 0 <= minDistance < maxDistance, bonus > 0`);
      } else if (m?.type === 'finisher') {
        if (!positive(m.early) || !(m.late >= 0) || !positive(m.bonusRatio)) err(`${where}: early·bonusRatio > 0, late >= 0`);
      } else if (m?.type === 'reversal') {
        if (![m.recharge, m.returnTime, m.summonTime, m.cloneOffset, m.bonusRatio].every(positive) || !(m.freezeAfter >= 0) || !(m.holdTime >= 0) || !(m.fadeTime > 0) || !(m.holdTime >= 0) || !(m.fadeTime > 0) || !(m.late >= 0) || !(m.cloneDelay >= 0) || !(m.angleDeg > 0 && m.angleDeg <= 90)) err(`${where}: recharge·returnTime·summonTime·cloneOffset·bonusRatio > 0, freezeAfter·holdTime >= 0, fadeTime > 0, late >= 0, angleDeg 0 초과 90 이하`);
        if (skill.runtime?.kind !== 'dash') err(`${where}: 반전 베기는 돌진(dash) 스킬만`);
      } else if (m?.type === 'weave') {
        if (!(Number.isInteger(m.stacks) && m.stacks >= 1) || !positive(m.bonus) || !positive(m.cancelTime)) err(`${where}: stacks는 1 이상의 정수, bonus·cancelTime > 0`);
        for (const id of m.excludes ?? []) if (!skills.has(id)) err(`${where}: excludes의 알 수 없는 스킬 ${id}`);
      } else if (m?.type === 'revolve') {
        if (![m.minSpeed, m.rampTime, m.decayTime, m.maxBonus].every(positive)) err(`${where}: minSpeed·rampTime·decayTime·maxBonus > 0`);
      } else if (m) err(`${where}: 알 수 없는 type`);
    }
    if (!rt) err(`스킬 ${skill.id}: runtime(실제 동작 정의)이 없음`);
    else if (rt.kind === 'arc') {
      if (!positive(rt.radius) || !positive(rt.angleDeg)) err(`스킬 ${skill.id}: arc에는 radius, angleDeg(> 0)가 필요함`);
      if (rt.markSpin !== undefined && typeof rt.markSpin !== 'number') err(`스킬 ${skill.id}: arc의 markSpin은 숫자(라디안)`);
      if (rt.markJitter !== undefined && !(rt.markJitter >= 0 && rt.markJitter <= 1)) err(`스킬 ${skill.id}: arc의 markJitter는 0~1`);
    } else if (rt.kind === 'spin') {
      if (!positive(rt.radius)) err(`스킬 ${skill.id}: spin에는 radius(> 0)가 필요함`);
    } else if (rt.kind === 'line') {
      if (!positive(rt.length) || !positive(rt.width)) err(`스킬 ${skill.id}: line에는 length, width(> 0)가 필요함`);
      if (!(rt.chargeRatio >= 0 && rt.chargeRatio < 1)) err(`스킬 ${skill.id}: line의 chargeRatio는 0 이상 1 미만`);
    } else if (rt.kind === 'dash') {
      if (!positive(rt.distance) || !positive(rt.width)) err(`스킬 ${skill.id}: dash에는 distance, width(> 0)가 필요함`);
      if (!(rt.dashRatio > 0 && rt.dashRatio <= 1)) err(`스킬 ${skill.id}: dash의 dashRatio는 0 초과 1 이하`);
    } else if (rt.kind === 'orbit') {
      if (!positive(rt.radius) || !positive(rt.duration) || !positive(rt.blades)) err(`스킬 ${skill.id}: orbit에는 radius, duration, blades(> 0)가 필요함`);
    } else if (rt.kind === 'projectile') {
      if (!positive(rt.speed) || !positive(rt.range) || !positive(rt.radius)) {
        err(`스킬 ${skill.id}: projectile에는 speed, range, radius(> 0)가 필요함`);
      }
    } else err(`스킬 ${skill.id}: 알 수 없는 runtime.kind ${(rt as { kind: string }).kind}`);
  }

  // 클래스와 상황
  for (const id of raw.classDef.skills) if (!skills.has(id)) err(`클래스 ${raw.classDef.id}: 알 수 없는 스킬 ${id}`);
  const scenarioIds = new Set(raw.scenarios.scenarios.map((s) => s.id));
  if (!scenarioIds.has(raw.scenarios.combatPowerScenario)) err(`전투력 상황 ${raw.scenarios.combatPowerScenario} 없음`);
  for (const s of raw.scenarios.scenarios) if (!(s.targets >= 1)) err(`상황 ${s.id}: targets는 1 이상`);

  validateUltimates(raw, err);
  return errors;
}

/** 수정자 대상 확인에 쓰는 이름들. allowMain이면 스킬 대상 '$main'(출정의 주력 스킬)을 허용 */
export interface ModifierContext {
  tags: ReadonlySet<string>;
  skills: ReadonlySet<string>;
  allowMain?: boolean;
}

/** 수정자 하나의 오류 (형태 변화 파라미터, 능력치별 허용 연산, 대상). 출정 규칙·형태 사다리 검증이 씀 */
export function modifierErrors(where: string, m: ModifierDef, ctx: ModifierContext): string[] {
  const errors: string[] = [];
  const err = (msg: string) => errors.push(msg);
  const checkBehaviorType = (b: string): b is BehaviorType => {
    if (!(b in BEHAVIORS)) {
      err(`${where}: 알 수 없는 형태 변화 ${b}`);
      return false;
    }
    return true;
  };
  if (m.kind === 'stat') {
    const rule = STAT_RULES[m.stat as StatId];
    if (!rule) return [`${where}: 알 수 없는 능력치 ${m.stat}`];
    if (!rule.ops.includes(m.op)) err(`${where}: ${m.stat}에는 ${m.op}를 쓸 수 없음 (허용: ${rule.ops.join(', ')})`);
    if (rule.owner === 'character' && m.scope !== 'global') err(`${where}: 캐릭터 능력치 ${m.stat}는 global만 가능`);
    if (m.op === 'percent' && rule.percentMode === 'speed' && !(m.value > 0)) err(`${where}: ${m.stat} 속도 %는 0보다 커야 함`);
    if (m.op === 'mult' && !(m.value > 0)) err(`${where}: 배수는 0보다 커야 함`);
    if (m.condition) checkBehaviorType(m.condition.hasBehavior);
  } else if (m.kind === 'behavior') {
    if (checkBehaviorType(m.behavior)) {
      const required = Object.keys(BEHAVIORS[m.behavior].params);
      for (const p of required) if (typeof m.params[p] !== 'number') err(`${where}: ${m.behavior}.${p} 파라미터 없음`);
      for (const p of Object.keys(m.params)) if (!required.includes(p)) err(`${where}: ${m.behavior}에 없는 파라미터 ${p}`);
    }
  } else if (m.kind === 'behaviorParam') {
    if (checkBehaviorType(m.behavior) && !(m.param in BEHAVIORS[m.behavior].params)) err(`${where}: ${m.behavior}에 없는 파라미터 ${m.param}`);
  } else {
    return [`${where}: 알 수 없는 수정자 종류 ${(m as { kind: string }).kind}`];
  }
  if (m.scope === 'global' && m.target !== undefined) err(`${where}: global 수정자에는 target이 없어야 함`);
  if (m.scope === 'tag' && !ctx.tags.has(m.target ?? '')) err(`${where}: 알 수 없는 태그 ${m.target}`);
  if (m.scope === 'skill' && !ctx.skills.has(m.target ?? '') && !(ctx.allowMain && m.target === '$main')) err(`${where}: 알 수 없는 스킬 ${m.target}`);
  return errors;
}

/**
 * 궁극기 규칙: 무기의 스킬·방향마다 정확히 하나. a 방향은 단일(single), b 방향은 다수(multi).
 * 기본 궁극기는 하나이고, a/b 궁극기가 기본보다 minAdvantage배 이상 강해야 함.
 */
function validateUltimates(raw: RawGameData, err: (msg: string) => void): void {
  const u = raw.ultimates;
  if (!u) {
    err('ultimates(궁극기 데이터)가 없음');
    return;
  }
  for (const k of ['cooldown', 'castTime', 'burstSeconds', 'range', 'windup', 'auraRadius', 'hitRadius', 'finishRadius', 'shockRadius'] as const)
    if (!(u[k] > 0)) err(`ultimates.${k}는 0보다 커야 함`);
  if (!(u.hitJitter >= 0)) err('ultimates.hitJitter는 0 이상');
  const pf = u.patternFeel;
  if (!pf || !(pf.hitEmphasis >= 1 && pf.finishEmphasis >= 1 && pf.hitRingRadius > 0 && pf.finishRingDelay > 0 && pf.finishOthersScale > 0 && pf.finishOthersScale <= 1) || !Array.isArray(pf.finishRings) || pf.finishRings.some((r) => !(r > 0)))
    err('ultimates.patternFeel: hitEmphasis·finishEmphasis는 1 이상, hitRingRadius·finishRingDelay·finishRings는 0보다 커야 함, finishOthersScale은 0~1');
  const checkCore = (ult: UltimateCore, where: string) => {
    if (!ult.fx || !ult.finishFx) err(`${where}: fx, finishFx가 필요함`);
    const p = ult.pattern;
    if (!p) {
      if (!(Number.isInteger(ult.hits) && ult.hits! >= 1)) err(`${where}: hits는 1 이상의 정수`);
      if (!(ult.duration! > 0)) err(`${where}: duration은 0보다 커야 함`);
      else if (u.windup + ult.duration! > u.castTime) err(`${where}: windup + duration이 castTime보다 김 (시전이 끝나기 전에 마무리)`);
      return;
    }
    if (ult.hits !== undefined || ult.duration !== undefined) err(`${where}: hits, duration은 burst(pattern 없음) 전용`);
    const rec = p as unknown as Record<string, unknown>;
    const positive = (...keys: string[]) => {
      for (const k of keys) if (!((rec[k] as number) > 0)) err(`${where}: pattern.${k}는 0보다 커야 함`);
    };
    const nonNegative = (...keys: string[]) => {
      for (const k of keys) if (!((rec[k] as number) >= 0)) err(`${where}: pattern.${k}는 0 이상`);
    };
    const integer = (...keys: string[]) => {
      for (const k of keys) if (!(Number.isInteger(rec[k]) && (rec[k] as number) >= 1)) err(`${where}: pattern.${k}는 1 이상의 정수`);
    };
    const share = () => {
      if (!((rec.finishShare as number) >= 0 && (rec.finishShare as number) < 1)) err(`${where}: pattern.finishShare는 0 이상 1 미만`);
    };
    if (p.type === 'buff') {
      share();
      positive('duration', 'followUpDelay', 'auraScale', 'auraAlpha');
      if (!(p.auraAlpha <= 1)) err(`${where}: pattern.auraAlpha는 1 이하`);
    } else if (p.type === 'rush') {
      share();
      integer('passes');
      positive('speedScaleStart', 'speedScale', 'intervalStart', 'intervalEnd', 'overshoot', 'finishDelay');
      nonNegative('turnDeg');
      const dash = raw.skills.find((s) => s.id === ult.skillId)?.runtime;
      if (dash?.kind !== 'dash') err(`${where}: 질주(rush)는 돌진(dash) 스킬의 궁극기만 (기본 돌진 속도 기준)`);
    } else if (p.type === 'timestop') {
      integer('cycles');
      positive('freeze', 'cycleInterval', 'reachScale');
      if (p.cycles > 1 && p.freeze >= p.cycleInterval) err(`${where}: pattern.freeze가 cycleInterval보다 짧아야 함 (주기가 겹치지 않게)`);
    } else if (p.type === 'transform') {
      share();
      positive('duration', 'tickInterval');
      nonNegative('pullSpeed', 'pushDistance');
      if (p.tickInterval > p.duration) err(`${where}: pattern.tickInterval이 duration보다 김`);
    } else if (p.type === 'dance') {
      share();
      integer('hits');
      positive('duration', 'revolutions', 'radiusStart', 'radiusEnd', 'finishDelay');
    } else if (p.type === 'volley') {
      share();
      integer('shots');
      positive('intervalStart', 'intervalEnd', 'speed', 'bigScale');
    } else if (p.type === 'cascade') {
      positive('duration', 'interval', 'speed', 'bigScale', 'reachScale');
      if (!(Array.isArray(p.shares) && p.shares.length === 3 && p.shares.every((x) => x >= 0) && Math.abs(p.shares.reduce((x, y) => x + y, 0) - 1) < 1e-9))
        err(`${where}: pattern.shares는 0 이상 비율 3개(합 1)`);
      if (p.interval > p.duration) err(`${where}: pattern.interval이 duration보다 김`);
    } else if (p.type === 'crescendo') {
      share();
      integer('hits');
      positive('intervalStart', 'intervalEnd', 'finishDelay');
    } else if (p.type === 'rain') {
      share();
      positive('duration', 'interval', 'fallTime', 'reachScale', 'finishDelay');
    } else if (p.type === 'summon') {
      share();
      integer('blades', 'maxBlades');
      positive('duration', 'interval', 'growEvery', 'reachScale');
      if (p.maxBlades < p.blades) err(`${where}: pattern.maxBlades가 blades보다 작음`);
    } else if (p.type === 'formation') {
      share();
      positive('waveInterval', 'gatherTime', 'ringRadius', 'giantDelay', 'giantScale', 'fallTime');
      if (!(Array.isArray(p.waves) && p.waves.length >= 1 && p.waves.every((n) => Number.isInteger(n) && n >= 1))) err(`${where}: pattern.waves는 1 이상의 정수 목록`);
    } else if (p.type === 'phantom') {
      share();
      positive('duration', 'interval', 'dashTime', 'overshoot', 'minTravel', 'reachScale');
    } else err(`${where}: 알 수 없는 pattern.type`);
  };
  if (!u.base) err('ultimates.base(기본 궁극기)가 없음');
  else {
    checkCore(u.base, `기본 궁극기 ${u.base.id}`);
    if (!(u.base.burstSeconds > 0)) err('기본 궁극기 burstSeconds는 0보다 커야 함');
    if (!(u.invulnAfter >= 0)) err('ultimates.invulnAfter는 0 이상');
    if (!(u.minAdvantage >= 1)) err('ultimates.minAdvantage는 1 이상');
    else if (u.burstSeconds < u.base.burstSeconds * u.minAdvantage)
      err(`a/b 궁극기 피해(전투력 × ${u.burstSeconds})가 기본 궁극기(× ${u.base.burstSeconds})의 ${u.minAdvantage}배 미만`);
    if (u.ultimates.some((x) => x.id === u.base.id)) err(`기본 궁극기 ID ${u.base.id}가 a/b 궁극기와 겹침`);
  }
  if (!(Number.isInteger(u.multiTargets) && u.multiTargets >= 1)) err('ultimates.multiTargets는 1 이상의 정수');
  // 클래스의 스킬마다 a/b 방향 궁극기가 하나씩 (형태 사다리 극의)
  const directions = new Set(raw.classDef.skills.flatMap((id) => [`${id}/a`, `${id}/b`]));
  const seen = new Set<string>();
  for (const ult of u.ultimates) {
    const key = `${ult.skillId}/${ult.dir}`;
    const where = `궁극기 ${ult.id}`;
    if (!directions.has(key)) err(`${where}: 클래스에 없는 스킬·방향 ${key}`);
    if (seen.has(key)) err(`${where}: ${key} 방향의 궁극기가 둘 이상`);
    seen.add(key);
    if (ult.type !== (ult.dir === 'a' ? 'single' : 'multi')) err(`${where}: a 방향은 single, b 방향은 multi여야 함`);
    checkCore(ult, where);
  }
  for (const key of directions) if (!seen.has(key)) err(`${key} 방향의 궁극기가 없음`);
}
