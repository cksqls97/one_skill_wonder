import { BEHAVIORS } from '../combat/behaviors';
import { SKILL_STAT_IDS, STAT_RULES } from '../modifiers/statRules';
import type { BehaviorType, ItemDef, ModifierDef, RawGameData, SetDef, SkillDef, StatId, UltimateCore } from './types';

/** 모듈 부위 그룹 ID (data/slots.json groups, 장비 슬롯마다 붙는 소켓) */
export const MODULE_GROUP = 'module';

/**
 * 데이터 검증. 문제가 있으면 사람이 읽을 수 있는 오류 목록을 돌려줍니다.
 * 기획 규칙(세트 1피스는 기본 능력치만, 무기 그룹은 세트 없음 등)도 여기서 강제합니다.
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
  checkUnique('그룹', raw.slots.groups.map((g) => g.id));
  checkUnique('부위', raw.slots.slots.map((s) => s.id));
  checkUnique('스킬', raw.skills.map((s) => s.id));
  checkUnique('아이템', raw.items.map((i) => i.id));
  checkUnique('세트', raw.sets.map((s) => s.id));
  checkUnique('빌드', raw.balance.builds.map((b) => b.id));

  const groups = new Map(raw.slots.groups.map((g) => [g.id, g]));
  const skills = new Map(raw.skills.map((s) => [s.id, s]));
  const sets = new Map(raw.sets.map((s) => [s.id, s]));
  const items = new Map(raw.items.map((i) => [i.id, i]));
  const tags = new Set(raw.tags.map((t) => t.id));
  /** slotType → 그룹 */
  const slotTypeGroup = new Map<string, string>();

  // 부위
  for (const slot of raw.slots.slots) {
    if (!groups.has(slot.group)) err(`부위 ${slot.id}: 알 수 없는 그룹 ${slot.group}`);
    const prev = slotTypeGroup.get(slot.slotType);
    if (prev && prev !== slot.group) err(`slotType ${slot.slotType}가 여러 그룹에 걸쳐 있음`);
    slotTypeGroup.set(slot.slotType, slot.group);
  }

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

  // 수정자
  const checkBehaviorType = (where: string, b: string): b is BehaviorType => {
    if (!(b in BEHAVIORS)) {
      err(`${where}: 알 수 없는 형태 변화 ${b}`);
      return false;
    }
    return true;
  };
  const checkModifier = (where: string, m: ModifierDef) => {
    if (m.kind === 'stat') {
      const rule = STAT_RULES[m.stat as StatId];
      if (!rule) return err(`${where}: 알 수 없는 능력치 ${m.stat}`);
      if (!rule.ops.includes(m.op)) err(`${where}: ${m.stat}에는 ${m.op}를 쓸 수 없음 (허용: ${rule.ops.join(', ')})`);
      if (rule.owner === 'character' && m.scope !== 'global') err(`${where}: 캐릭터 능력치 ${m.stat}는 global만 가능`);
      if (m.op === 'percent' && rule.percentMode === 'speed' && !(m.value > 0)) {
        err(`${where}: ${m.stat} 속도 %는 0보다 커야 함`);
      }
      if (m.condition) checkBehaviorType(where, m.condition.hasBehavior);
    } else if (m.kind === 'behavior') {
      if (checkBehaviorType(where, m.behavior)) {
        const required = Object.keys(BEHAVIORS[m.behavior].params);
        for (const p of required) if (typeof m.params[p] !== 'number') err(`${where}: ${m.behavior}.${p} 파라미터 없음`);
        for (const p of Object.keys(m.params)) if (!required.includes(p)) err(`${where}: ${m.behavior}에 없는 파라미터 ${p}`);
      }
    } else if (m.kind === 'behaviorParam') {
      if (checkBehaviorType(where, m.behavior) && !(m.param in BEHAVIORS[m.behavior].params)) {
        err(`${where}: ${m.behavior}에 없는 파라미터 ${m.param}`);
      }
    } else {
      return err(`${where}: 알 수 없는 수정자 종류 ${(m as { kind: string }).kind}`);
    }
    // 대상 확인
    if (m.scope === 'global' && m.target !== undefined) err(`${where}: global 수정자에는 target이 없어야 함`);
    if (m.scope === 'tag' && !tags.has(m.target ?? '')) err(`${where}: 알 수 없는 태그 ${m.target}`);
    if (m.scope === 'skill' && !skills.has(m.target ?? '')) err(`${where}: 알 수 없는 스킬 ${m.target}`);
  };

  // 아이템
  for (const item of raw.items) {
    const where = `아이템 ${item.id}`;
    const groupId = slotTypeGroup.get(item.slotType);
    if (!groupId) err(`${where}: 알 수 없는 slotType ${item.slotType}`);
    item.modifiers.forEach((m, i) => checkModifier(`${where} 수정자[${i}]`, m));
    if (item.direction && !skills.has(item.direction.skillId)) err(`${where}: direction의 스킬 ${item.direction.skillId} 없음`);
    // 대신하는 예전 아이템은 지금 데이터에 없어야 하고, 두 아이템이 같은 예전 아이템을 대신하면 안 됨
    for (const old of item.replaces ?? []) {
      if (items.has(old)) err(`${where}: replaces의 ${old}가 아직 있는 아이템임`);
      if (raw.items.some((o) => o !== item && o.replaces?.includes(old))) err(`${where}: ${old}를 다른 아이템도 대신함`);
    }
    if (item.setId) {
      const set = sets.get(item.setId);
      if (!set) err(`${where}: 알 수 없는 세트 ${item.setId}`);
      else if (groupId && set.group !== groupId) err(`${where}: 세트 ${set.id}(${set.group})와 부위 그룹(${groupId})이 다름`);
      // 기획 규칙: 세트 1피스는 기본 능력치(깡옵션)만
      if (item.modifiers.some((m) => m.kind !== 'stat' || m.scope !== 'global' || m.op !== 'flat')) {
        err(`${where}: 세트 장비 단품에는 global 고정값(깡옵션)만 붙일 수 있음`);
      }
    }
  }

  validateWeaponRoles(raw, err);
  validateUltimates(raw, err);

  // 등급 (data/grades.json)
  const gf = raw.grades;
  const breakthroughCount = gf.grades.filter((g, i) => i > 0 && g.breakthrough).length;
  checkUnique('등급', gf.grades.map((g) => g.id));
  if (gf.grades.length < 2) err('등급: 2개 이상 필요함');
  if (gf.grades[0] && (gf.grades[0].breakthrough || gf.grades[0].attack !== 0)) err('등급: 첫 등급(일반)은 돌파가 아니고 attack 0이어야 함');
  gf.grades.forEach((g, i) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(g.color)) err(`등급 ${g.id}: color는 #rrggbb`);
    if (i > 0 && !(g.attack > gf.grades[i - 1]!.attack)) err(`등급 ${g.id}: attack은 앞 등급보다 커야 함`);
  });
  const aw = gf.awakening;
  if (!aw || !(aw.share >= 0 && aw.share < 1)) err('등급: awakening.share는 0 이상 1 미만');
  for (const pair of aw?.pairs ?? []) {
    if (pair.slotGroups.length < 2) err(`각성 묶음 ${pair.id}: 그룹이 2개 이상이어야 함`);
    for (const gid of pair.slotGroups) {
      const g = raw.slots.groups.find((x) => x.id === gid);
      if (!g) err(`각성 묶음 ${pair.id}: 알 수 없는 장비 그룹 ${gid}`);
      else if (gid === MODULE_GROUP || g.setTiers.length > 0) err(`각성 묶음 ${pair.id}: ${gid}는 모듈이나 세트 그룹이라 묶음에 넣을 수 없음 (세트는 세트 피스로 각성)`);
    }
  }
  if (!(gf.stepGain > 1) || !(gf.breakthroughGain > 1) || !(gf.stepGainRange[0] < gf.stepGainRange[1])) err('등급: stepGain·breakthroughGain > 1, stepGainRange [최소, 최대]');
  /** 돌파 수정자: 단계 수가 돌파 등급 수 이하, 능력치·형태 변화 파라미터만 (새 형태 변화는 붙이지 않음) */
  const checkBreakthrough = (where: string, levels: ModifierDef[][]) => {
    if (levels.length > breakthroughCount) err(`${where}: 돌파 단계 ${levels.length}개 > 돌파 등급 ${breakthroughCount}개`);
    levels.forEach((mods, i) =>
      mods.forEach((m, j) => {
        const w = `${where} 돌파 ${i + 1}[${j}]`;
        checkModifier(w, m);
        if (m.kind === 'behavior') err(`${w}: 돌파에는 새 형태 변화를 붙일 수 없음 (능력치·형태 변화 파라미터만)`);
        if (m.kind === 'stat' && m.stat === 'attack') err(`${w}: 공격력은 등급 attack으로 오름 (돌파에 넣지 않음)`);
      }),
    );
  };
  for (const item of raw.items) if (item.breakthrough) checkBreakthrough(`아이템 ${item.id}`, item.breakthrough);
  // 모듈: 등급마다 수치 배율(1부터 커짐), 모듈은 모듈 부위(그룹 module)에만, 세트·방향·돌파 없음, 유틸리티 능력치는 global만
  const ms = gf.moduleScale;
  if (!(Array.isArray(ms) && ms.length === gf.grades.length && ms[0] === 1 && ms.every((x, i) => i === 0 || x > ms[i - 1]!))) err(`등급: moduleScale은 등급 수(${gf.grades.length})만큼, 1부터 커지는 수`);
  const moduleSlotTypes = new Set(raw.slots.slots.filter((s) => s.group === MODULE_GROUP).map((s) => s.slotType));
  for (const item of raw.items) {
    const w = `아이템 ${item.id}`;
    const inModuleSlot = moduleSlotTypes.has(item.slotType);
    if (!!item.module !== inModuleSlot) err(`${w}: 모듈(module)은 모듈 부위에만, 모듈 부위에는 모듈만`);
    if (item.module) {
      if (!['fire', 'guard', 'farm'].includes(item.module.kind)) err(`${w}: module.kind는 fire·guard·farm`);
      // 모듈 하나에 효과 하나 (모듈마다 개성이 뚜렷하게, 2026-12-04)
      if (item.modifiers.length !== 1) err(`${w}: 모듈은 효과(modifiers) 하나만`);
      if (item.setId || item.direction || item.breakthrough) err(`${w}: 모듈에는 세트·강화 방향·돌파가 없음`);
    }
  }
  for (const set of raw.sets) {
    for (const [tier, levels] of Object.entries(set.breakthrough ?? {})) {
      if (!set.tiers[tier]) err(`세트 ${set.id}: breakthrough의 ${tier}피스 단계가 tiers에 없음`);
      checkBreakthrough(`세트 ${set.id} ${tier}피스`, levels);
    }
  }

  // 세트
  for (const set of raw.sets) {
    const where = `세트 ${set.id}`;
    const group = groups.get(set.group);
    if (!group) {
      err(`${where}: 알 수 없는 그룹 ${set.group}`);
      continue;
    }
    if (group.setTiers.length === 0) err(`${where}: 그룹 ${group.id}는 세트를 가질 수 없음`);
    for (const [tier, mods] of Object.entries(set.tiers)) {
      if (!group.setTiers.includes(Number(tier))) err(`${where}: ${group.id} 그룹에 없는 단계 ${tier}`);
      mods.forEach((m, i) => checkModifier(`${where} ${tier}피스[${i}]`, m));
    }
    // 기획 규칙: 마지막 단계 전까지는 능력치 변화만, 마지막 단계(그룹 최대 피스)에는 눈에 보이는 형태 변화 필수
    const finalTier = Math.max(0, ...group.setTiers);
    for (const [tier, tierMods] of Object.entries(set.tiers)) {
      if (Number(tier) < finalTier && tierMods.some((m) => m.kind !== 'stat')) {
        err(`${where} ${tier}피스: 마지막 단계(${finalTier}피스) 전에는 능력치 변화만 넣을 수 있음`);
      }
    }
    if (finalTier > 0 && !(set.tiers[String(finalTier)] ?? []).some((m) => m.kind === 'behavior')) {
      err(`${where} ${finalTier}피스: 마지막 단계에는 형태 변화 부여가 최소 1개 필요함`);
    }
    const pieces = raw.items.filter((i) => i.setId === set.id).length;
    const maxTier = Math.max(0, ...Object.keys(set.tiers).map(Number));
    if (pieces < maxTier) err(`${where}: 피스 ${pieces}개로는 ${maxTier}피스 효과를 받을 수 없음`);

    // 특화 구분자: 스킬 특화 세트의 스킬 전용 효과는 모두 그 스킬 대상, 태그 계열 세트는 그 태그와 범용 효과만
    const mods = Object.values(set.tiers).flat();
    const focus = set.focus as SetDef['focus'] | undefined;
    if (!focus) {
      err(`${where}: 특화 구분자(focus)가 없음`);
    } else if (focus.scope === 'skill') {
      if (!skills.has(focus.target)) err(`${where}: focus의 스킬 ${focus.target} 없음`);
      if (mods.some((m) => m.scope === 'skill' && m.target !== focus.target)) {
        err(`${where}: ${focus.target} 특화 세트에 다른 스킬 대상 효과가 있음`);
      }
    } else if (focus.scope === 'tag') {
      if (!tags.has(focus.target)) err(`${where}: focus의 태그 ${focus.target} 없음`);
      if (mods.some((m) => m.scope === 'skill' || (m.scope === 'tag' && m.target !== focus.target))) {
        err(`${where}: ${focus.target} 계열 세트에는 그 태그와 범용 효과만 넣을 수 있음`);
      }
    } else if (focus.scope === 'scenario') {
      if (!raw.scenarios.scenarios.some((sc) => sc.id === focus.target)) err(`${where}: focus의 상황 ${focus.target} 없음`);
      if (!focus.label) err(`${where}: 상황 특화 세트에는 안내 이름(label)이 필요함`);
      if (mods.some((m) => m.scope !== 'global')) err(`${where}: 상황 특화 세트에는 범용 효과만 넣을 수 있음`);
    } else {
      err(`${where}: focus.scope는 skill, tag, scenario 중 하나`);
    }
  }

  // 그룹의 세트 단계가 부위 수를 넘지 않아야 함
  for (const group of raw.slots.groups) {
    const slotCount = raw.slots.slots.filter((s) => s.group === group.id).length;
    const maxTier = Math.max(0, ...group.setTiers);
    if (maxTier > slotCount) err(`그룹 ${group.id}: 부위가 ${slotCount}개인데 ${maxTier}피스 단계가 있음`);
  }

  // 클래스와 상황
  for (const id of raw.classDef.skills) if (!skills.has(id)) err(`클래스 ${raw.classDef.id}: 알 수 없는 스킬 ${id}`);
  const scenarioIds = new Set(raw.scenarios.scenarios.map((s) => s.id));
  if (!scenarioIds.has(raw.scenarios.combatPowerScenario)) err(`전투력 상황 ${raw.scenarios.combatPowerScenario} 없음`);
  for (const s of raw.scenarios.scenarios) if (!(s.targets >= 1)) err(`상황 ${s.id}: targets는 1 이상`);

  // 밸런스 빌드
  const slotIds = new Map(raw.slots.slots.map((s) => [s.id, s]));
  const buildIds = new Set(raw.balance.builds.map((b) => b.id));
  for (const build of raw.balance.builds) {
    const where = `빌드 ${build.id}`;
    if (build.extends && !buildIds.has(build.extends)) err(`${where}: extends 대상 ${build.extends} 없음`);
    for (const [slotId, itemId] of Object.entries(build.loadout)) {
      const slot = slotIds.get(slotId);
      if (!slot) {
        err(`${where}: 알 수 없는 부위 ${slotId}`);
        continue;
      }
      if (itemId === null) continue;
      const item = items.get(itemId);
      if (!item) err(`${where}: 알 수 없는 아이템 ${itemId}`);
      else if (item.slotType !== slot.slotType) err(`${where}: ${itemId}는 ${slotId} 부위에 낄 수 없음`);
    }
  }
  const checkBuildRef = (where: string, id: string) => {
    if (!buildIds.has(id)) err(`${where}: 알 수 없는 빌드 ${id}`);
  };
  const roleIds = new Set(raw.balance.roles.map((r) => r.id));
  for (const role of raw.balance.roles) {
    if (!scenarioIds.has(role.primaryScenario)) err(`역할 ${role.id}: 알 수 없는 상황 ${role.primaryScenario}`);
  }
  const rules = raw.balance.setupRules;
  for (const side of [rules.boss, rules.farm]) {
    if (!scenarioIds.has(side.scenario)) err(`setupRules: 알 수 없는 상황 ${side.scenario}`);
    if (!roleIds.has(side.role)) err(`setupRules: 알 수 없는 역할 ${side.role}`);
  }
  if (rules.boss.scenario === rules.farm.scenario) err('setupRules: 보스와 파밍 상황이 같음');
  for (const [k, r] of Object.entries(rules.crossRatio)) if (!(r.length === 2 && r[0] <= r[1])) err(`setupRules.crossRatio.${k}는 [최소, 최대] 형식이어야 함`);
  if (!(rules.mixedRatio.length === 2 && rules.mixedRatio[0] <= rules.mixedRatio[1])) err('setupRules.mixedRatio는 [최소, 최대] 형식이어야 함');
  if (rules.accessorySwap && !(rules.accessorySwap.length === 2 && rules.accessorySwap[0] <= rules.accessorySwap[1])) err('setupRules.accessorySwap은 [최소, 최대] 형식이어야 함');
  if (!(rules.roleTilt >= 0 && rules.roleTilt < 1)) err('setupRules.roleTilt는 0 이상 1 미만');
  for (const s of raw.balance.skills) {
    if (!skills.has(s.skillId)) err(`balance.skills: 알 수 없는 스킬 ${s.skillId}`);
    if (!roleIds.has(s.role)) err(`balance.skills ${s.skillId}: 알 수 없는 역할 ${s.role}`);
    [s.aa, s.bb, s.ab, s.ba].forEach((id) => checkBuildRef(`balance.skills ${s.skillId}`, id));
  }
  for (const [key, range] of Object.entries(raw.balance.stepGainRanges)) {
    if (!(range.length === 2 && range[0] <= range[1])) err(`stepGainRanges.${key}: [최소, 최대] 형식이어야 함`);
  }
  for (const p of raw.balance.progressions) {
    if (!roleIds.has(p.role)) err(`progression ${p.name}: 알 수 없는 역할 ${p.role}`);
    for (const step of p.steps) {
      checkBuildRef(`progression ${p.name}`, step.build);
      if (step.gain && !(step.gain in raw.balance.stepGainRanges)) {
        err(`progression ${p.name}: stepGainRanges에 없는 단계 ${step.gain}`);
      }
    }
  }

  return errors;
}

/** 무기/보조무기 부위의 slotType */
export const WEAPON_SLOT_TYPE = 'weapon';
export const SUBWEAPON_SLOT_TYPE = 'subweapon';

/** 보조무기 수정자가 어떤 형태 변화에 걸려 있는지 (없으면 undefined) */
function conditionalBehavior(m: ModifierDef): BehaviorType | undefined {
  if (m.kind === 'behaviorParam') return m.behavior;
  if (m.kind === 'stat') return m.condition?.hasBehavior;
  return undefined;
}

/**
 * 무기/보조무기 역할 규칙.
 * - 무기: 강화 방향(skillId + a/b) 필수. 깡옵션(global 공격력 고정값), 그 스킬의 쿨타임 회복(%)과
 *   그 스킬의 형태 변화 부여 정확히 1개만 가질 수 있음 → 방향을 "정하는" 장비
 * - 보조무기: 강화 방향 필수. 형태 변화를 부여하지 않음. 그 스킬만 대상으로 하며,
 *   같은 방향 무기의 형태 변화에 걸린 조건부 강화가 최소 1개 있어야 함 → 방향을 "키우는" 장비
 * - 스킬 하나에 방향 a/b가 있으면 a무기, a보조, b무기, b보조가 각각 정확히 1개씩 있어야 함
 */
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
    if (!(u.minAdvantage >= 1)) err('ultimates.minAdvantage는 1 이상');
    else if (u.burstSeconds < u.base.burstSeconds * u.minAdvantage)
      err(`a/b 궁극기 피해(전투력 × ${u.burstSeconds})가 기본 궁극기(× ${u.base.burstSeconds})의 ${u.minAdvantage}배 미만`);
    if (u.ultimates.some((x) => x.id === u.base.id)) err(`기본 궁극기 ID ${u.base.id}가 a/b 궁극기와 겹침`);
  }
  if (!(Number.isInteger(u.multiTargets) && u.multiTargets >= 1)) err('ultimates.multiTargets는 1 이상의 정수');
  const directions = new Set(raw.items.filter((i) => i.slotType === WEAPON_SLOT_TYPE && i.direction).map((i) => `${i.direction!.skillId}/${i.direction!.dir}`));
  const seen = new Set<string>();
  for (const ult of u.ultimates) {
    const key = `${ult.skillId}/${ult.dir}`;
    const where = `궁극기 ${ult.id}`;
    if (!directions.has(key)) err(`${where}: ${key} 방향의 무기가 없음`);
    if (seen.has(key)) err(`${where}: ${key} 방향의 궁극기가 둘 이상`);
    seen.add(key);
    if (ult.type !== (ult.dir === 'a' ? 'single' : 'multi')) err(`${where}: a 방향은 single, b 방향은 multi여야 함`);
    checkCore(ult, where);
  }
  for (const key of directions) if (!seen.has(key)) err(`${key} 방향 무기의 궁극기가 없음`);
}

function validateWeaponRoles(raw: RawGameData, err: (msg: string) => void): void {
  type Key = string; // `${skillId}/${dir}`
  const weapons = new Map<Key, ItemDef[]>();
  const subweapons = new Map<Key, ItemDef[]>();
  const push = (map: Map<Key, ItemDef[]>, key: Key, item: ItemDef) => map.set(key, [...(map.get(key) ?? []), item]);

  for (const item of raw.items) {
    const isWeapon = item.slotType === WEAPON_SLOT_TYPE;
    const isSub = item.slotType === SUBWEAPON_SLOT_TYPE;
    const where = `아이템 ${item.id}`;
    if (!isWeapon && !isSub) {
      if (item.direction) err(`${where}: 강화 방향(direction)은 무기/보조무기에만 붙일 수 있음`);
      continue;
    }
    if (!item.direction) {
      err(`${where}: ${isWeapon ? '무기' : '보조무기'}에는 강화 방향(direction)이 필요함`);
      continue;
    }
    const { skillId, dir } = item.direction;
    const key = `${skillId}/${dir}`;
    const forOtherSkill = item.modifiers.filter((m) => m.scope !== 'global' && m.target !== skillId);
    if (forOtherSkill.length > 0) err(`${where}: 강화 방향의 스킬(${skillId}) 외의 대상을 가진 효과가 있음`);

    if (isWeapon) {
      push(weapons, key, item);
      const grants = item.modifiers.filter((m) => m.kind === 'behavior');
      if (grants.length !== 1) err(`${where}: 무기는 형태 변화 부여를 정확히 1개 가져야 함 (현재 ${grants.length}개)`);
      const others = item.modifiers.filter(
        (m) =>
          m.kind !== 'behavior' &&
          !(m.kind === 'stat' && m.stat === 'attack' && m.op === 'flat') &&
          !(m.kind === 'stat' && m.stat === 'cooldown' && m.op === 'percent' && m.scope === 'skill' && m.target === skillId),
      );
      if (others.length > 0) err(`${where}: 무기에는 깡옵션, 그 스킬의 쿨타임 회복, 형태 변화 부여만 붙일 수 있음`);
    } else {
      push(subweapons, key, item);
      if (item.modifiers.some((m) => m.kind === 'behavior')) err(`${where}: 보조무기는 형태 변화를 부여할 수 없음`);
    }
  }

  const skillIds = new Set([...weapons.keys(), ...subweapons.keys()].map((k) => k.split('/')[0]!));
  for (const skillId of skillIds) {
    for (const dir of ['a', 'b']) {
      const key = `${skillId}/${dir}`;
      const ws = weapons.get(key) ?? [];
      const ss = subweapons.get(key) ?? [];
      if (ws.length !== 1) err(`${skillId}: ${dir}방향 무기는 정확히 1개여야 함 (현재 ${ws.length}개)`);
      if (ss.length !== 1) err(`${skillId}: ${dir}방향 보조무기는 정확히 1개여야 함 (현재 ${ss.length}개)`);
      const weapon = ws[0];
      const grant = weapon?.modifiers.find((m) => m.kind === 'behavior');
      for (const sub of ss) {
        if (!grant || grant.kind !== 'behavior') continue;
        const linked = sub.modifiers.filter((m) => conditionalBehavior(m) === grant.behavior);
        if (linked.length === 0) {
          err(`아이템 ${sub.id}: 같은 방향 무기(${weapon!.id})의 형태 변화 ${grant.behavior}에 걸린 조건부 강화가 없음`);
        }
        const wrong = sub.modifiers.filter((m) => {
          const b = conditionalBehavior(m);
          return b !== undefined && b !== grant.behavior;
        });
        if (wrong.length > 0) err(`아이템 ${sub.id}: 같은 방향 무기의 형태 변화(${grant.behavior})가 아닌 조건이 걸려 있음`);
      }
    }
  }
}
