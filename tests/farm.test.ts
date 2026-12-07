import { startingProgress } from '../src/core/progress/progress';
import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { emptyLoadout, loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { capGrade, dungeonScenario, estimateClear, masteryGoal, masteryMet, masteryReward, stageAffinity, stageAffinityScale, duelClearRolls, itemWeight, mainGrade, requiredGrade, rollDuelCards, rollGrade, rollItem, sweepChestRolls, sweepChestShards, validateDungeons, type DuelDef, type SweepDef } from '../src/core/loot/dungeons';
import { dungeonsFile } from '../src/core/loot/rawDungeons';
import { uniformGrades, withModules } from '../src/core/items/loadout';
import { appendRunLog, RUN_LOG_MAX, sanitizeRunLog, summarizeRunLog, type RunLogEntry } from '../src/core/progress/runLog';
import { seededRng, simulateFarming, simulateProgression } from '../src/core/loot/simulate';
import {
  difficultyUnlocked,
  bulkDismantle,
  bulkDismantlePlan,
  capRequirement,
  dismantleBlocked,
  dismantleItem,
  equipOwned,
  equippedAverageGrade,
  gradeShards,
  resonancePartners,
  exchangeCost,
  exchangeItem,
  grantItem,
  loadPreset,
  missingTargetItems,
  newProgress,
  recordClear,
  sanitizeProgress,
  promoteCost,
  promoteItem,
  savePreset,
  shardsToNextExchange,
  targetItems,
  targetPromoteEfficiency,
  boostedTargetItems,
  recordTargetRun,
  targetPityScale,
  targetSetups,
  unownedEquipped,
} from '../src/core/progress/progress';
import { bossKinds, sandboxConfig } from '../src/game/sim/config';
import { DungeonRun, type RunEvent } from '../src/game/sim/dungeonRun';
import { World } from '../src/game/sim/world';
import { visualsConfig } from '../src/game/scenes/visuals';

const data = loadGameData(rawGameData);
const f = dungeonsFile;
const [normal, hard] = f.difficulties;
const alley = f.dungeons.find((d) => d.id === 'dungeon_back_alley')!;
const rooftop = f.dungeons.find((d) => d.id === 'dungeon_rooftop')!;
const sweep = (alley as { sweep: SweepDef }).sweep;
const duel = (rooftop as { duel: DuelDef }).duel;
const itemGroupOf = (slotType: string) => data.slots.find((sl) => sl.slotType === slotType)?.group;

describe('던전 데이터', () => {
  it('검증 통과', () => {
    expect(validateDungeons(data, f, Object.keys(visualsConfig.enemies.sprites), bossKinds)).toEqual([]);
  });

  it('잘못된 참조를 잡음', () => {
    const broken = structuredClone(f);
    broken.dungeons[0]!.loot.push({ match: { setIds: ['set_nope'] }, weight: 1 });
    (broken.dungeons[0] as { sweep: SweepDef }).sweep.groups[0]!.sprite = 'dragon';
    const errors = validateDungeons(data, broken, Object.keys(visualsConfig.enemies.sprites), bossKinds);
    expect(errors.some((e) => e.includes('set_nope'))).toBe(true);
    expect(errors.some((e) => e.includes('dragon'))).toBe(true);
  });

  it('던전마다 그 세팅의 장비가 더 잘 나옴', () => {
    const w = (d: typeof alley, id: string) => itemWeight(data, f, d, data.items.get(id)!);
    // 세팅 기준 (A안): 보스 세팅 장비(a 무기, 결투 회로)는 옥상, 파밍 세팅 장비(b 무기, 소탕 회로)는 뒷골목
    expect(w(rooftop, 'item_duel_circuit_ring')).toBeGreaterThan(w(alley, 'item_duel_circuit_ring'));
    expect(w(alley, 'item_sweep_circuit_ring')).toBeGreaterThan(w(rooftop, 'item_sweep_circuit_ring'));
    expect(w(alley, 'item_wave_split_sword')).toBeGreaterThan(w(alley, 'item_wave_focus_sword'));
    expect(w(rooftop, 'item_wave_focus_sword')).toBeGreaterThan(w(rooftop, 'item_wave_split_sword'));
  });

  it('뒷골목은 잡몹만 나오는 소탕전(군집), 옥상은 보스 하나와 결투(보스전)', () => {
    expect(alley.kind).toBe('sweep');
    expect(rooftop.kind).toBe('duel');
    expect(dungeonScenario(alley)).toBe('crowd');
    expect(dungeonScenario(rooftop)).toBe('single');
    expect(sweep.groups.every((g) => g.sprite !== 'boss')).toBe(true);
    expect(sweep.duration).toBe(60);
  });

  it('소탕전 상자: 첫 구간을 못 넘으면 0(실패), 넘은 구간마다 +1', () => {
    const [t1, t2] = sweep.chestThresholds;
    expect(sweepChestRolls(sweep, hard!, t1! - 1)).toBe(0);
    expect(sweepChestRolls(sweep, hard!, t1!)).toBe(sweep.baseRolls + hard!.bonusRolls + 1);
    expect(sweepChestRolls(sweep, hard!, t2!)).toBe(sweep.baseRolls + hard!.bonusRolls + 2);
  });

  it('목표 드랍 보정: 목표 아이템이 boost 배율만큼 더 잘 나옴', () => {
    const id = 'item_whirl_gale_blade';
    // 기본 배율은 1(불운 보정이 판마다 키움)이라, 배율 3으로 확인
    const boosted = { ...f, loot: { ...f.loot, targetBoost: 3 } };
    const count = (boost?: Set<string>) => {
      const rng = seededRng(3);
      let n = 0;
      for (let i = 0; i < 20000; i++) if (rollItem(data, boosted, alley, rng, boost) === id) n++;
      return n;
    };
    const ratio = count(new Set([id])) / count();
    expect(ratio).toBeGreaterThan(3 * 0.8);
    expect(ratio).toBeLessThan(3 * 1.2);
  });
});

describe('진행 상태 (획득은 영구, 장착은 자유)', () => {
  it('새 아이템은 소유, 중복은 조각', () => {
    let s = newProgress(data);
    const a = grantItem(data, f, s, 'item_gale_wave_helmet');
    expect(a.result.kind).toBe('new');
    s = a.state;
    const b = grantItem(data, f, s, 'item_gale_wave_helmet');
    expect(b.result).toEqual({ kind: 'shards', itemId: 'item_gale_wave_helmet', grade: 0, shards: f.loot.duplicateShards.armor, resonance: [] });
    expect(b.state.owned).toEqual(['item_gale_wave_helmet']);
    expect(b.state.shards).toBe(f.loot.duplicateShards.armor);
  });

  it('조각 교환: 비용만큼 쓰고 소유, 모자라거나 이미 있으면 불가', () => {
    const id = 'item_wave_focus_sword';
    const cost = exchangeCost(data, f, id);
    expect(cost).toBe(f.loot.exchangeCost.weapon);
    const poor = { ...newProgress(data), shards: cost - 1 };
    expect(exchangeItem(data, f, poor, id)).toBeNull();
    const rich = exchangeItem(data, f, { ...poor, shards: cost + 5 }, id)!;
    expect(rich.owned).toContain(id);
    expect(rich.shards).toBe(5);
    expect(exchangeItem(data, f, { ...rich, shards: 999 }, id)).toBeNull();
  });

  it('가진 아이템만 장착, 해제는 언제나', () => {
    const s = newProgress(data);
    expect(equipOwned(data, s, 'weapon', 'item_wave_focus_sword')).toBeNull();
    const owned = { ...s, owned: ['item_wave_focus_sword'] };
    const on = equipOwned(data, owned, 'weapon', 'item_wave_focus_sword')!;
    expect(on.loadout.weapon).toBe('item_wave_focus_sword');
    expect(equipOwned(data, on, 'weapon', null)!.loadout.weapon).toBeNull();
  });

  it('프리셋은 지금 가진 아이템만 불러옴', () => {
    let s = { ...newProgress(data), owned: ['item_wave_focus_sword'] };
    s = { ...s, loadout: { ...s.loadout, weapon: 'item_wave_focus_sword', helmet: 'item_gale_wave_helmet' } };
    s = savePreset(s, 0);
    const cleared = { ...s, loadout: newProgress(data).loadout };
    const loaded = loadPreset(data, cleared, 0);
    expect(loaded.loadout.weapon).toBe('item_wave_focus_sword');
    expect(loaded.loadout.helmet).toBeNull();
    expect(unownedEquipped(s)).toEqual(['item_gale_wave_helmet']);
  });

  it('난이도는 앞 난이도를 끝내면 열리고, 기록은 최고 시간을 남김', () => {
    let s = newProgress(data);
    expect(difficultyUnlocked(f, s, alley.id, normal!.id)).toBe(true);
    expect(difficultyUnlocked(f, s, alley.id, hard!.id)).toBe(false);
    s = recordClear(s, alley.id, normal!.id, 90);
    s = recordClear(s, alley.id, normal!.id, 70);
    s = recordClear(s, alley.id, normal!.id, 80);
    expect(s.clears[alley.id]![normal!.id]).toEqual({ count: 3, bestTime: 70 });
    expect(difficultyUnlocked(f, s, alley.id, hard!.id)).toBe(true);
    expect(difficultyUnlocked(f, s, rooftop.id, hard!.id)).toBe(false);
  });

  it('저장 정리: 알 수 없는 값은 버리고 읽을 수 있는 값은 살림', () => {
    const s = sanitizeProgress(data, {
      version: 4,
      owned: ['item_gale_wave_helmet', 'item_gone', 'item_gale_wave_helmet', 3],
      shards: 12.7,
      loadout: { weapon: 'item_wave_focus_sword', helmet: 'item_wave_focus_sword', bogus: 'x' },
      presets: [null, { ring: 'item_duel_circuit_ring' }],
      clears: { [alley.id]: { normal: { count: 2, bestTime: null } } },
    });
    expect(s.owned).toEqual(['item_gale_wave_helmet']);
    expect(s.shards).toBe(12);
    expect(s.loadout.weapon).toBe('item_wave_focus_sword');
    expect(s.loadout.helmet).toBeNull();
    expect(s.presets[1]!.ring).toBe('item_duel_circuit_ring');
    expect(s.clears[alley.id]!.normal!.count).toBe(2);
    expect(sanitizeProgress(data, 'garbage')).toEqual(startingProgress(data));
  });

  it('처음 시작: 모든 장비(세트 방어구·장신구, 무기·보조무기)와 모듈을 일반 등급으로, 첫 완성 세팅과 화력 모듈을 끼고 그 세팅을 목표로', () => {
    const s = startingProgress(data);
    expect(s.owned.length).toBe(data.items.size);
    expect(s.owned.length).toBe(62 + 27);
    expect(Object.keys(s.grades)).toHaveLength(0);
    expect(s.target).not.toBeNull();
    const build = resolveBuild(data, s.target!);
    for (const slot of data.slots.filter((sl) => sl.group !== 'module')) expect(s.loadout[slot.id]).toBe(build[slot.id]);
    for (const slot of data.slots.filter((sl) => sl.group === 'module')) expect(data.items.get(s.loadout[slot.id]!)!.module!.kind).toBe('fire');
  });

  it('예전 저장: 버전 4 이전은 처음 지급 장비·모듈을 한 번 채우고(가진 등급 유지), 버전 3 이전은 단계 기록도 한 칸씩 당김(맨몸 1단계 삭제). 버전 4 저장은 채우지 않음', () => {
    const old = sanitizeProgress(data, {
      version: 2,
      owned: ['item_gale_wave_helmet'],
      grades: { item_gale_wave_helmet: 4 },
      clears: { [rooftop.id]: { stage1: { count: 3, bestTime: 50 }, stage2: { count: 2, bestTime: 80 }, stage5: { count: 1, bestTime: 100 } } },
    }, f);
    expect(old.owned.length).toBe(data.items.size);
    expect(old.grades.item_gale_wave_helmet).toBe(4);
    expect(Object.keys(old.clears[rooftop.id]!).sort()).toEqual(['stage1', 'stage4']);
    expect(old.clears[rooftop.id]!.stage1!.count).toBe(2);
    const v3 = sanitizeProgress(data, { version: 3, owned: ['item_gale_wave_helmet'], clears: { [rooftop.id]: { stage2: { count: 1, bestTime: 90 } } } }, f);
    expect(v3.owned.length).toBe(data.items.size);
    expect(Object.keys(v3.clears[rooftop.id]!)).toEqual(['stage2']);
    const v4 = sanitizeProgress(data, { version: 4, owned: ['item_gale_wave_helmet'] }, f);
    expect(v4.owned).toEqual(['item_gale_wave_helmet']);
  });

  it('예전 단일 장비는 같은 부위 화력 모듈로 이어받음 (등급 유지, 장착했던 것은 그 부위 모듈 소켓으로)', () => {
    const s = sanitizeProgress(data, {
      version: 4,
      owned: ['item_power_ring', 'item_wave_ring', 'item_swordsman_helmet'],
      grades: { item_power_ring: 3, item_wave_ring: 5 },
      loadout: { ring: 'item_wave_ring', helmet: 'item_swordsman_helmet' },
    });
    expect(s.owned).toEqual(['module_ring_fire', 'module_helmet_fire']);
    expect(s.grades.module_ring_fire).toBe(5);
    expect(s.loadout.ring).toBeNull();
    expect(s.loadout.ring_module).toBe('module_ring_fire');
    expect(s.loadout.helmet_module).toBe('module_helmet_fire');
  });

  it('모듈: 등급 공격력·돌파 대신 수치에 moduleScale을 곱함, 생존·파밍 모듈은 전투력과 무관한 유틸리티 능력치', () => {
    const top = data.raw.grades.grades.length - 1;
    const fire = data.items.get('module_helmet_fire')!;
    const base = evaluate(data, emptyLoadout(data));
    const lo = evaluate(data, { ...emptyLoadout(data), helmet_module: fire.id });
    const hi = evaluate(data, { ...emptyLoadout(data), helmet_module: fire.id }, { [fire.id]: top });
    const atk = (fire.modifiers[0] as { value: number }).value;
    expect(lo.character.attack - base.character.attack).toBeCloseTo(atk);
    expect(hi.character.attack - base.character.attack).toBeCloseTo(atk * data.raw.grades.moduleScale[top]!);
    const guard = evaluate(data, { ...emptyLoadout(data), helmet_module: 'module_helmet_guard', chest_module: 'module_chest_guard' });
    expect(guard.character.utility.maxHp).toBeGreaterThan(0);
    expect(guard.character.utility.damageTaken).toBeLessThan(0);
    // 모듈 하나에 효과 하나, 생존·파밍 9개를 다 꽂은 합은 예전(효과를 섞었을 때)과 같은 몫
    for (const m of [...data.items.values()].filter((i) => i.module)) expect(m.modifiers).toHaveLength(1);
    const all = (kind: string) => evaluate(data, Object.fromEntries(data.slots.filter((sl) => sl.group === 'module').map((sl) => [sl.id, `module_${sl.slotType.replace('module_', '')}_${kind}`])) as never).character.utility;
    const g = all('guard');
    expect([g.maxHp, g.damageTaken, g.dodgeRecovery, g.dodgeInvuln].map((v) => +v.toFixed(4))).toEqual([0.42, -0.16, 0.24, 0.06]);
    expect(g.lifesteal).toBeCloseTo(0.013);
    const fm = all('farm');
    expect(fm.targetDiscount).toBeCloseTo(0.24);
    expect(fm.shardGain).toBeCloseTo(0.3);
    expect(guard.combatPower).toBeCloseTo(base.combatPower);
    const farm = evaluate(data, { ...emptyLoadout(data), necklace_module: 'module_necklace_farm' });
    expect(farm.character.utility.targetDiscount).toBeGreaterThan(0);
    expect(farm.combatPower).toBeCloseTo(base.combatPower);
    // 부위마다 화력·생존·파밍 3갈래
    for (const slot of data.slots.filter((sl) => sl.group === 'module'))
      expect([...data.items.values()].filter((i) => i.slotType === slot.slotType).map((i) => i.module!.kind).sort()).toEqual(['farm', 'fire', 'guard']);
  });

  it('생존 모듈은 전투에서 최대 체력·받는 피해·구르기 재사용·무적에 듣고, 받는 피해는 minDamageTaken 아래로 안 줄어듦', () => {
    const t = sandboxConfig.threat;
    const w = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    w.setPlayerUtility({ maxHp: 0.5, damageTaken: -0.2, dodgeRecovery: 1, dodgeInvuln: 0.1, lifesteal: 0 });
    w.resetPlayerHealth();
    expect(w.player.maxHp).toBeCloseTo(t.playerHp * 1.5);
    w.damagePlayer(10, 'test');
    expect(w.player.hp).toBeCloseTo(t.playerHp * 1.5 - 8);
    w.update(t.hitInvuln + 0.01, { moveX: 0, moveY: 0 });
    expect(w.startDodge(0)).toBe(true);
    expect(w.player.dodgeReadyAt - w.time).toBeCloseTo(t.dodge.cooldown / 2);
    expect(w.player.invulnUntil - w.time).toBeCloseTo(t.dodge.invuln + 0.1);
    const w2 = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    w2.setPlayerUtility({ maxHp: 0, damageTaken: -5, dodgeRecovery: 0, dodgeInvuln: 0, lifesteal: 0 });
    w2.resetPlayerHealth();
    w2.damagePlayer(10, 'test');
    expect(t.playerHp - w2.player.hp).toBeCloseTo(10 * t.minDamageTaken);
  });

  it('흡혈: 준 피해만큼 회복 (피해 ÷ 전투력 × 흡혈 비율 × 최대 체력), 초당 상한(lifestealCap)과 모아 두기(lifestealBank), 최대 체력을 넘지 않음', () => {
    const t = sandboxConfig.threat;
    const rate = 0.01;
    const ref = 1000;
    const make = () => {
      const w = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
      w.setPlayerUtility({ maxHp: 0, damageTaken: 0, dodgeRecovery: 0, dodgeInvuln: 0, lifesteal: rate });
      w.setLifestealReference(ref);
      w.resetPlayerHealth();
      w.enemyMovement = false;
      w.damagePlayer(60, 'test');
      const e = w.aliveEnemies()[0]!;
      e.hp = e.maxHp = 1e12;
      return { w, e };
    };
    // 때리지 않으면 회복 없음
    const a = make();
    a.w.update(2, { moveX: 0, moveY: 0 });
    expect(a.w.player.hp).toBeCloseTo(t.playerHp - 60);
    // 전투력만큼 1초 동안 나눠 때리면 최대 체력 × 비율
    const b = make();
    b.w.update(1, { moveX: 0, moveY: 0 });
    for (let i = 0; i < 10; i++) {
      b.w.dealDamage(b.e, ref / 10, 'hit');
      b.w.update(0.1, { moveX: 0, moveY: 0 });
    }
    expect(b.w.player.hp).toBeCloseTo(t.playerHp - 60 + t.playerHp * rate);
    // 쿨타임 긴 큰 한 방(전투력 5초 분량)도 모아 둔 상한 안이면 그대로 회복
    const c = make();
    c.w.update(t.lifestealBank, { moveX: 0, moveY: 0 });
    c.w.dealDamage(c.e, ref * 5, 'hit');
    expect(c.w.player.hp).toBeCloseTo(t.playerHp - 60 + t.playerHp * rate * Math.min(5, t.lifestealCap * t.lifestealBank));
    // 아주 큰 피해는 상한까지만 (여러 마리를 한꺼번에 벨 때 폭증하지 않게)
    const d = make();
    d.w.update(10, { moveX: 0, moveY: 0 });
    d.w.dealDamage(d.e, ref * 1000, 'hit');
    expect(d.w.player.hp).toBeCloseTo(t.playerHp - 60 + t.playerHp * rate * t.lifestealCap * t.lifestealBank);
    // 생존 모듈에 흡혈이 있고 전투력과 무관
    const guard = evaluate(data, { ...emptyLoadout(data), gloves_module: 'module_gloves_guard' });
    expect(guard.character.utility.lifesteal).toBeGreaterThan(0);
  });

  it('파밍 모듈: 중복 조각에 배율(shardScale), 일괄 분해는 기본으로 모듈을 남김', () => {
    const id = 'item_gale_wave_helmet';
    const s0 = grantItem(data, f, newProgress(data), id).state;
    expect(grantItem(data, f, s0, id, 0, 1.5).result).toMatchObject({ kind: 'shards', shards: Math.round(f.loot.duplicateShards.armor! * 1.5) });
    const st = { ...newProgress(data), owned: ['module_helmet_guard', id], grades: { module_helmet_guard: 1, [id]: 1 } };
    // 일반 등급은 처음 지급 장비라 분해 불가
    expect(bulkDismantlePlan(data, f, { ...st, grades: {} }, [], true, true)).toEqual([]);
    expect(dismantleBlocked({ ...st, grades: {} }, id)).toBe('일반 등급 (처음 지급 장비)');
    expect(bulkDismantlePlan(data, f, st, []).map((x) => x.itemId)).toEqual([id]);
    expect(bulkDismantlePlan(data, f, st, [], true, true).map((x) => x.itemId).sort()).toEqual(['module_helmet_guard', id].sort());
  });

  it('등급 저장: 알 수 있는 아이템만, 정수 범위로, 예전 저장(등급 없음)은 모두 일반', () => {
    const top = data.raw.grades.grades.length - 1;
    const s = sanitizeProgress(data, {
      version: 4,
      owned: ['item_gale_wave_helmet', 'item_duel_circuit_ring'],
      grades: { item_gale_wave_helmet: 3.7, item_gone: 2, item_blade_dance_ring: 99, item_storm_whirl_helmet: -1, item_wave_focus_sword: '2' },
    });
    expect(s.grades).toEqual({ item_gale_wave_helmet: 3, item_duel_circuit_ring: top });
    expect(sanitizeProgress(data, { version: 4, owned: ['item_gale_wave_helmet'] }).grades).toEqual({});
  });

  it('등급 드랍: 새 아이템은 그 등급, 더 높은 등급은 오름, 같거나 낮으면 등급만큼 조각', () => {
    const id = 'item_gale_wave_helmet';
    let s = newProgress(data);
    let r = grantItem(data, f, s, id, 2);
    expect(r.result).toEqual({ kind: 'new', itemId: id, grade: 2, resonance: [] });
    s = r.state;
    expect(s.grades[id]).toBe(2);
    r = grantItem(data, f, s, id, 4);
    expect(r.result).toEqual({ kind: 'upgrade', itemId: id, grade: 4, from: 2, resonance: [] });
    s = r.state;
    r = grantItem(data, f, s, id, 3);
    expect(r.result.kind).toBe('shards');
    expect(r.state.shards).toBe(Math.round(f.loot.duplicateShards.armor! * f.loot.shardGradeScale[3]!));
    expect(r.state.grades[id]).toBe(4);
  });

  it('승급: 조각으로 한 등급씩, 무기류는 비쌈, 가장 높은 등급이면 못 함', () => {
    const top = data.raw.grades.grades.length - 1;
    let s = { ...newProgress(data), shards: 100000 };
    s = grantItem(data, f, s, 'item_gale_wave_helmet').state;
    s = grantItem(data, f, s, 'item_wave_focus_sword').state;
    expect(promoteCost(data, f, s, 'item_gale_wave_helmet')).toBe(f.loot.promoteCost[0]);
    expect(promoteCost(data, f, s, 'item_wave_focus_sword')).toBe(Math.round(f.loot.promoteCost[0]! * f.loot.promoteGroupScale.weapon!));
    expect(promoteCost(data, f, s, 'item_storm_whirl_helmet')).toBeNull();
    const next = promoteItem(data, f, s, 'item_gale_wave_helmet')!;
    expect(next.grades.item_gale_wave_helmet).toBe(1);
    expect(next.shards).toBe(s.shards - f.loot.promoteCost[0]!);
    const maxed = { ...s, grades: { item_gale_wave_helmet: top } };
    expect(promoteCost(data, f, maxed, 'item_gale_wave_helmet')).toBeNull();
    expect(promoteItem(data, f, { ...s, shards: 0 }, 'item_gale_wave_helmet')).toBeNull();
  });

  it('연마 모듈: 목표 세팅 장비만 승급 비용 ÷ (1 + 효율), 모듈 등급 배율 반영', () => {
    const start = { ...startingProgress(data), shards: 100000 };
    const tItems = targetItems(data, start);
    const target = tItems.find((id) => data.items.get(id)!.slotType === 'helmet')!;
    const other = [...start.owned].find((id) => !tItems.includes(id) && data.items.get(id)!.slotType === 'helmet')!;
    const base = promoteCost(data, f, start, target)!;
    expect(targetPromoteEfficiency(data, start)).toBe(0);
    const mods = { necklace_module: 'module_necklace_farm', ring_module: 'module_ring_farm', earring_module: 'module_earring_farm', weapon_module: 'module_weapon_farm' };
    const withMods = { ...start, loadout: { ...start.loadout, ...mods } };
    expect(targetPromoteEfficiency(data, withMods)).toBeCloseTo(0.24);
    expect(promoteCost(data, f, withMods, target)).toBe(Math.round(base / 1.24));
    expect(promoteCost(data, f, withMods, other)).toBe(promoteCost(data, f, start, other));
    const top = data.raw.grades.grades.length - 1;
    const grades = Object.fromEntries(Object.values(mods).map((id) => [id, top]));
    expect(targetPromoteEfficiency(data, { ...withMods, grades })).toBeCloseTo(0.24 * data.raw.grades.moduleScale[top]!);
  });

  it('단계가 오를수록 드랍 등급이 높아짐 (단계 n은 n번째 등급까지, 일반 풀세트를 처음 주므로 일반 등급만 나오는 단계는 없음)', () => {
    const avg = (d: (typeof f.difficulties)[number]) => d.gradeWeights.reduce((a, w, i) => a + w * i, 0) / d.gradeWeights.reduce((a, w) => a + w, 0);
    const avgs = f.difficulties.map(avg);
    avgs.slice(1).forEach((a, i) => expect(a).toBeGreaterThan(avgs[i]!));
    expect(f.difficulties).toHaveLength(data.raw.grades.grades.length - 1);
  });

  it('없어진 예전 아이템은 그것을 대신하는 아이템으로 이어받음 (검무 → 결투 회로)', () => {
    const s = sanitizeProgress(data, {
      version: 4,
      owned: ['item_blade_dance_ring', 'item_blade_dance_necklace'],
      loadout: { ring: 'item_blade_dance_ring' },
      presets: [{ necklace: 'item_blade_dance_necklace' }],
    });
    expect(s.owned).toEqual(['item_duel_circuit_ring', 'item_duel_circuit_necklace']);
    expect(s.loadout.ring).toBe('item_duel_circuit_ring');
    expect(s.presets[0]!.necklace).toBe('item_duel_circuit_necklace');
  });
});

describe('역할 분담과 공명, 분해 (보스 세팅과 파밍 세팅이 서로 키워 줌)', () => {
  const A = 'item_wave_focus_sword';
  const B = 'item_wave_split_sword';
  const gap = f.loot.resonance.gap;

  it('공명 짝: 같은 스킬·부위의 다른 방향 무기, 결투 ↔ 소탕 회로의 같은 부위. 방어구(두 세팅이 같이 씀)는 짝 없음', () => {
    expect(resonancePartners(data, f, A)).toEqual([B]);
    expect(resonancePartners(data, f, 'item_wave_focus_sheath')).toEqual(['item_wave_split_sheath']);
    expect(resonancePartners(data, f, 'item_duel_circuit_ring')).toEqual(['item_sweep_circuit_ring']);
    expect(resonancePartners(data, f, 'item_gale_wave_helmet')).toEqual([]);
  });

  it('한쪽 등급이 오르면 가진 짝이 그 등급 - gap까지 따라 오르고, 새로 얻는 짝도 그 등급에서 시작', () => {
    let s = newProgress(data);
    s = grantItem(data, f, s, B, 0).state;
    const up = grantItem(data, f, s, A, 5);
    expect(up.result.resonance).toEqual([{ itemId: B, from: 0, to: 5 - gap }]);
    expect(up.state.grades[B]).toBe(5 - gap);
    // 짝이 이미 더 높으면 그대로
    expect(grantItem(data, f, { ...up.state, grades: { ...up.state.grades, [B]: 7 } }, A, 6).result.resonance).toEqual([]);
    // 짝이 없을 때 얻은 등급이 높아도 짝이 생기면 그때 공명
    let t = grantItem(data, f, newProgress(data), A, 6).state;
    const fresh = grantItem(data, f, t, B, 0);
    expect(fresh.result).toMatchObject({ kind: 'new', grade: 6 - gap });
    // 교환으로 얻어도 같음
    t = { ...t, shards: 999 };
    expect(exchangeItem(data, f, t, B)!.grades[B]).toBe(6 - gap);
    // 승급해도 짝이 따라 오름
    let p = { ...grantItem(data, f, grantItem(data, f, newProgress(data), A, 4).state, B, 0).state, shards: 100000 };
    expect(p.grades[B]).toBe(4 - gap);
    p = promoteItem(data, f, p, A)!;
    expect(p.grades[A]).toBe(5);
    expect(p.grades[B]).toBe(5 - gap);
  });

  it('공명 상한: capFrom 위로는 짝이 받쳐 줘야 오름 (드랍은 상한까지, 승급은 막히고 필요한 짝 등급을 알려 줌)', () => {
    const r = f.loot.resonance;
    const top = data.raw.grades.grades.length - 1;
    let s = grantItem(data, f, grantItem(data, f, newProgress(data), B, 0).state, A, r.capFrom).state;
    expect(s.grades[B]).toBe(r.capFrom - gap);
    // 한쪽만: 더 높은 등급이 나와도 상한까지만 → 조각
    const drop = grantItem(data, f, s, A, top);
    expect(drop.result).toMatchObject({ kind: 'shards', capped: true });
    expect(drop.state.grades[A]).toBe(r.capFrom);
    s = { ...s, shards: 1e6 };
    expect(promoteCost(data, f, s, A)).toBeNull();
    expect(capRequirement(data, f, s, A)).toEqual({ partners: [B], grade: r.capFrom + 1 - r.capGap });
    // 짝을 직접 키우면 풀림
    s = grantItem(data, f, s, B, r.capFrom + 1 - r.capGap).state;
    expect(capRequirement(data, f, s, A)).toBeNull();
    expect(promoteItem(data, f, s, A)!.grades[A]).toBe(r.capFrom + 1);
    // 짝이 없는 방어구는 상한 없음
    expect(grantItem(data, f, newProgress(data), 'item_gale_wave_helmet', top).state.grades.item_gale_wave_helmet).toBe(top);
  });

  it('a 세트나 b 세트 한쪽만 키우면 끝에 닿지 못하고, 둘을 함께 키우면 닿음 (시뮬레이션)', () => {
    const top = data.raw.grades.grades.length - 1;
    const sk = data.raw.balance.skills[0]!;
    const ids = (b: string) => [...new Set(Object.values(resolveBuild(data, b)).filter((id): id is string => !!id))];
    const only = simulateProgression(data, f, rooftop, ids(sk.aa), seededRng(3), { maxRuns: 1500 });
    expect(only.runsToGrade[f.loot.resonance.capFrom]).not.toBeNull();
    expect(only.runsToGrade[top]).toBeNull();
    const both = simulateProgression(data, f, [rooftop, alley], [...new Set([...ids(sk.aa), ...ids(sk.bb)])], seededRng(3), { maxRuns: 1500 });
    expect(both.runsToGrade[top]).not.toBeNull();
  }, 60000);

  it('예상 클리어: 상한 등급 장비는 모든 단계에서 무리가 아니고, 일반 등급으로 8단계는 무리 (던전 카드 표시)', () => {
    for (const sk of data.raw.balance.skills) {
      for (const [d, b] of [[rooftop, sk.aa], [alley, sk.bb]] as const) {
        const lo = withModules(data, resolveBuild(data, b));
        f.difficulties.forEach((diff, i) => {
          const ev = evaluate(data, lo, uniformGrades(data, i + 1));
          const dps = (id: string) => ev.scenarios.find((sc) => sc.scenario.id === id)!.rotation.dps;
          expect([b, diff.id, estimateClear(f, d, diff, { single: dps('single'), crowd: dps('crowd') }).level]).not.toEqual([b, diff.id, 'hard']);
        });
        const weak = evaluate(data, lo);
        const wdps = (id: string) => weak.scenarios.find((sc) => sc.scenario.id === id)!.rotation.dps;
        expect(estimateClear(f, d, f.difficulties.at(-1)!, { single: wdps('single'), crowd: wdps('crowd') }).level).toBe('hard');
      }
    }
  });

  it('목표 드랍 불운 보정: 고정 ×2와 평균은 비슷하고(±10%) 운 나쁜 끝(상위 1%)은 20% 넘게 짧음 (시뮬레이션)', () => {
    const ids = (b: string) => [...new Set(Object.values(resolveBuild(data, b)).filter((id): id is string => !!id))];
    const streaks = (file: typeof f) => {
      const al = file.dungeons.find((d) => d.id === alley.id)!;
      const rt = file.dungeons.find((d) => d.id === rooftop.id)!;
      const out: number[] = [];
      for (const sk of data.raw.balance.skills) for (const seed of [3, 7]) out.push(...simulateProgression(data, file, [rt, al], [...new Set([...ids(sk.aa), ...ids(sk.bb)])], seededRng(seed), { maxRuns: 2000 }).dryStreaks);
      out.sort((a, b) => a - b);
      return { mean: out.reduce((a, b) => a + b, 0) / out.length, p99: out[Math.floor(0.99 * (out.length - 1))]! };
    };
    const pity = streaks(f);
    const flat = streaks({ ...f, loot: { ...f.loot, targetBoost: 2, targetPity: { step: 0, max: 1 } } });
    expect(pity.mean / flat.mean).toBeGreaterThan(0.9);
    expect(pity.mean / flat.mean).toBeLessThan(1.1);
    expect(pity.p99).toBeLessThanOrEqual(flat.p99 * 0.8);
  }, 120000);

  it('목표 드랍 보정 대상: 빠졌거나 그 단계 상한보다 낮은 목표 장비, 불운 보정은 안 오른 판마다 커지고 오르면 처음으로', () => {
    let s = startingProgress(data);
    const stage1 = f.difficulties[0]!;
    expect(boostedTargetItems(data, s, stage1).length).toBe(targetItems(data, s).length);
    for (const id of targetItems(data, s)) s = { ...s, grades: { ...s.grades, [id]: capGrade(stage1) } };
    expect(boostedTargetItems(data, s, stage1)).toEqual([]);
    const dry = recordTargetRun(recordTargetRun(s, false), false);
    expect(targetPityScale(f, dry)).toBeCloseTo(1 + 2 * f.loot.targetPity.step);
    expect(recordTargetRun(dry, true).targetDry).toBe(0);
  });

  it('체류 곡선: 두 세팅을 번갈아 불멸까지, 단계마다 머무는 판 수가 이웃 단계의 1.3배 이하로 완만히 늘고 총 450~560판 (슈라이버 진행 곡선)', () => {
    const steps = f.difficulties.length;
    const dwell = Array<number>(steps).fill(0);
    let runs = 0;
    let trials = 0;
    const ids = (b: string) => [...new Set(Object.values(resolveBuild(data, b)).filter((id): id is string => !!id))];
    for (const sk of data.raw.balance.skills) {
      for (const seed of [3, 7]) {
        const r = simulateProgression(data, f, [rooftop, alley], [...new Set([...ids(sk.aa), ...ids(sk.bb)])], seededRng(seed), { maxRuns: 2000 });
        r.stages.forEach((st) => dwell[st]!++);
        runs += r.stages.length;
        trials++;
      }
    }
    const avg = dwell.map((d) => d / trials);
    // 마지막 단계(불멸까지 마무리)는 앞 단계와 비용을 같이 써서 짧음: 앞 단계들만 비교
    for (let i = 1; i < steps - 1; i++) {
      expect(avg[i]! / avg[i - 1]!, `단계 ${i + 1}: ${avg.map((a) => a.toFixed(0)).join(',')}`).toBeLessThanOrEqual(1.35);
      expect(avg[i]!).toBeGreaterThanOrEqual(avg[i - 1]!);
    }
    expect(runs / trials).toBeGreaterThanOrEqual(450);
    expect(runs / trials).toBeLessThanOrEqual(560);
  }, 120000);

  it('저장을 읽을 때 공명을 맞춤 (공명이 생기기 전 저장)', () => {
    const s = sanitizeProgress(data, { owned: [A, B], grades: { [A]: 8 } }, f);
    expect(s.grades[B]).toBe(8 - gap);
    expect(sanitizeProgress(data, { owned: [A, B], grades: { [A]: 8 } }).grades[B]).toBeUndefined();
  });

  it('분해: 장착 중·프리셋 장비는 불가, 그 등급 중복과 같은 조각을 받고 소유에서 빠짐', () => {
    let s = grantItem(data, f, newProgress(data), A, 4).state;
    s = equipOwned(data, s, 'weapon', A)!;
    expect(dismantleBlocked(s, A)).toBe('장착 중');
    expect(dismantleItem(data, f, s, A)).toBeNull();
    s = savePreset(s, 1);
    s = equipOwned(data, s, 'weapon', null)!;
    expect(dismantleBlocked(s, A)).toBe('프리셋 2에 있음');
    s = { ...s, presets: s.presets.map(() => null) };
    expect(dismantleBlocked(s, A)).toBeNull();
    const r = dismantleItem(data, f, s, A)!;
    expect(r.shards).toBe(gradeShards(data, f, A, 4));
    expect(r.state.shards).toBe(s.shards + r.shards);
    expect(r.state.owned).not.toContain(A);
    expect(r.state.grades[A]).toBeUndefined();
    expect(dismantleBlocked(r.state, A)).toBe('가지지 않은 장비');
  });

  it('일괄 분해: 남길 세팅·장착 중·프리셋·남길 장비의 공명 짝은 빼고 나머지를 모두 분해', () => {
    const sk = data.raw.balance.skills[0]!;
    const ids = (b: string) => [...new Set(Object.values(resolveBuild(data, b)).filter((id): id is string => !!id))];
    const keepIds = ids(sk.aa);
    let s: ReturnType<typeof newProgress> = { ...newProgress(data), owned: [...data.items.keys()], grades: Object.fromEntries([...data.items.keys()].map((id) => [id, 1])) };
    // 장착 1개, 프리셋 1개 (남길 세팅이 아닌 장비)
    const other = [...data.items.values()].find((i) => !keepIds.includes(i.id) && !i.direction && !i.setId)!;
    const slot = data.slots.find((sl) => sl.slotType === other.slotType)!;
    s = equipOwned(data, s, slot.id, other.id)!;
    const presetOnly = [...data.items.values()].find((i) => i.id !== other.id && !keepIds.includes(i.id) && i.slotType !== other.slotType && !i.direction)!;
    s = { ...s, presets: [{ ...s.loadout, [data.slots.find((sl) => sl.slotType === presetOnly.slotType)!.id]: presetOnly.id }, null, null] };
    const plan = bulkDismantlePlan(data, f, s, [sk.aa]).map((x) => x.itemId);
    for (const id of keepIds) expect(plan).not.toContain(id);
    for (const id of keepIds) for (const partner of resonancePartners(data, f, id)) expect(plan).not.toContain(partner);
    expect(plan).not.toContain(other.id);
    expect(plan).not.toContain(presetOnly.id);
    expect(plan.length).toBeGreaterThan(0);
    // 짝 보호를 끄면 짝도 대상
    const partners = keepIds.flatMap((id) => resonancePartners(data, f, id));
    expect(partners.length).toBeGreaterThan(0);
    expect(bulkDismantlePlan(data, f, s, [sk.aa], false).map((x) => x.itemId)).toEqual(expect.arrayContaining(partners));
    const r = bulkDismantle(data, f, s, [sk.aa]);
    expect(r.count).toBe(plan.length);
    expect(r.state.shards).toBe(s.shards + r.shards);
    for (const id of plan) expect(r.state.owned).not.toContain(id);
    expect(r.state.owned).toEqual(expect.arrayContaining([...keepIds, other.id, presetOnly.id]));
  });

  it('남길 세팅은 저장되고, 모르는 빌드는 버림', () => {
    const b = data.raw.balance.skills[0]!.aa;
    expect(sanitizeProgress(data, { keepSetups: [b, 'build_nope', b] }).keepSetups).toEqual([b]);
    expect(newProgress(data).keepSetups).toEqual([]);
  });

  it('분해 조각은 어떤 등급이어도 교환 비용보다 적음 (분해 → 교환 → 공명으로 조각을 불릴 수 없음)', () => {
    const top = data.raw.grades.grades.length - 1;
    for (const item of data.items.values()) expect(gradeShards(data, f, item.id, top)).toBeLessThan(exchangeCost(data, f, item.id));
  });

  it('소탕전 상자 조각: 넘은 구간과 단계 주 등급이 높을수록 많음', () => {
    const s = alley.kind === 'sweep' ? alley.sweep : sweep;
    const last = s.chestThresholds.at(-1)!;
    expect(sweepChestShards(f, s, hard!, s.chestThresholds[0]! - 1)).toBe(0);
    expect(sweepChestShards(f, s, hard!, last)).toBeGreaterThan(sweepChestShards(f, s, hard!, s.chestThresholds[0]!));
    const top = f.difficulties.at(-1)!;
    expect(mainGrade(top)).toBeGreaterThan(mainGrade(hard!));
    expect(sweepChestShards(f, s, top, last)).toBeGreaterThan(sweepChestShards(f, s, hard!, last));
  });

  it('결투 보상 카드: 뒤의 crossCards장은 파밍 세팅 장비(crossLoot)가 더 잘 나옴', () => {
    const d = rooftop as typeof rooftop & { kind: 'duel' };
    const rng = seededRng(5);
    const isB = (id: string) => data.items.get(id)?.direction?.dir === 'b';
    let own = 0;
    let cross = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const cards = rollDuelCards(data, f, d, hard!, rng);
      expect(cards).toHaveLength(d.duel.cards);
      own += cards.slice(0, d.duel.cards - d.duel.crossCards).filter((c) => isB(c.itemId)).length / (d.duel.cards - d.duel.crossCards);
      cross += cards.slice(d.duel.cards - d.duel.crossCards).filter((c) => isB(c.itemId)).length / d.duel.crossCards;
    }
    expect(d.duel.crossCards).toBeGreaterThan(0);
    expect(cross / n).toBeGreaterThan((own / n) * 2);
  });
});

describe('단계 관문 (드랍 상한·요구 장비·결투 제한 시간)', () => {
  it('단계마다 드랍 상한 등급이 있고(1단계 고급, 한 단계마다 한 등급, 8단계 불멸), 그 위 등급은 나오지 않음', () => {
    const caps = f.difficulties.map(capGrade);
    expect(caps).toEqual(f.difficulties.map((_, i) => i + 1));
    const rng = seededRng(9);
    for (const d of f.difficulties) for (let i = 0; i < 300; i++) expect(rollGrade(d, rng)).toBeLessThanOrEqual(capGrade(d));
  });

  it('깨려면 장착 장비 평균 등급이 (상한 - gateOffset) 이상 필요, 첫 단계는 요구 없음', () => {
    expect(requiredGrade(f, f.difficulties[0]!)).toBe(0);
    for (const d of f.difficulties.slice(1)) expect(requiredGrade(f, d)).toBeCloseTo(capGrade(d) - f.loot.gateOffset);
    // 장착 평균 등급: 빈 칸은 일반
    const s0 = { ...newProgress(data), owned: ['item_gale_wave_helmet'], grades: { item_gale_wave_helmet: 9 - 1 } };
    const s1 = equipOwned(data, s0, 'helmet', 'item_gale_wave_helmet')!;
    expect(equippedAverageGrade(data, s1)).toBeCloseTo(8 / 9);
  });

  it('결투: 제한 시간 안에 못 쓰러뜨리면 실패 (시간 초과, 기록·완료 없음)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, rooftop, hard!, seededRng(2));
    run.start(world);
    world.player.invulnUntil = Infinity;
    const events: RunEvent[] = [];
    for (let t = 0; t < duel.timeLimit + 1 && !run.finished; t += 0.1) {
      world.update(0.1, { moveX: 0, moveY: 0 });
      events.push(...run.update(world, 0.1));
    }
    expect(run.finished).toBe(true);
    expect(run.cleared).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'finish', cleared: false, timeout: true });
    expect(events.some((e) => e.type === 'cards')).toBe(false);
  });
});

describe('던전 한 판 (sim)', () => {
  const idle = { moveX: 0, moveY: 0 };

  it('소탕전: 무리가 계속 나오고(최대 수까지), 시간이 끝나면 처치 수만큼 상자, 다시 살아나지 않음', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, hard!, seededRng(7));
    const surge = run.gimmicks.find((g) => g.type === 'surge');
    const surgeCount = surge?.type === 'surge' ? surge.count : 0;
    const surges = (t: number) => (surge?.type === 'surge' ? surge.times.filter((x) => t >= x).length : 0);
    const events = [...run.start(world)];
    world.threats = false; // 무리·상자만 확인 (적의 위협은 tests/threat.test.ts)
    expect(world.aliveEnemies()).toHaveLength(sweep.packSize);
    expect(world.enemies.every((e) => e.kind !== 'boss')).toBe(true);
    for (let step = 0; step < 2000 && !run.finished; step++) {
      // 0.5초마다 한 마리씩 벰
      if (step % 5 === 0) {
        const e = world.aliveEnemies()[0];
        if (e) world.dealDamage(e, e.hp + 1, 'hit');
      }
      world.update(0.1, idle);
      events.push(...run.update(world, 0.1));
      // 동시 최대 수 (몰려오는 물결은 그와 별개로 한꺼번에 들어옴)
      expect(world.aliveEnemies().length).toBeLessThanOrEqual(sweep.maxAlive + surgeCount * surges(run.time));
    }
    expect(run.finished).toBe(true);
    const fin = events.find((e) => e.type === 'finish') as { cleared: boolean; kills: number };
    expect(fin.kills).toBe(run.kills);
    expect(fin.kills).toBeGreaterThanOrEqual(sweep.chestThresholds[0]!);
    expect(fin.cleared).toBe(true);
    // 상자 + 완료 보상 모듈 (loot.moduleRolls, 세트·무기 드랍과 별개)
    const chest = events.filter((e) => e.type === 'drop' && e.reason === 'chest');
    expect(chest).toHaveLength(sweepChestRolls(sweep, hard!, run.kills) + f.loot.moduleRolls);
    expect(chest.slice(-f.loot.moduleRolls).every((e) => e.type === 'drop' && !!data.items.get((e as { itemId: string }).itemId)?.module)).toBe(true);
    // 역할 분담: 상자 조각
    expect(events.filter((e) => e.type === 'shards').map((e) => (e as { amount: number }).amount)).toEqual([sweepChestShards(f, sweep, hard!, run.kills)]);
    // 처치 드랍은 한 판에 maxKillDrops개까지
    expect(events.filter((e) => e.type === 'drop' && (e.reason === 'kill' || e.reason === 'elite')).length).toBeLessThanOrEqual(Math.min(run.kills, sweep.maxKillDrops));
    world.update(sandboxConfig.respawnDelay + 1, idle);
    expect(world.aliveEnemies()).toHaveLength(0);
  });

  it('소탕전: 마지막 상자 구간을 채우면 60초를 기다리지 않고 바로 끝 (상자 최대)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, hard!, seededRng(4));
    const events = [...run.start(world)];
    world.threats = false;
    const last = sweep.chestThresholds.at(-1)!;
    for (let step = 0; step < 2000 && !run.finished; step++) {
      // 0.1초마다 한 마리씩 (아주 강함)
      const e = world.aliveEnemies()[0];
      if (e) world.dealDamage(e, e.hp + 1, 'hit');
      world.update(0.1, { moveX: 0, moveY: 0 });
      events.push(...run.update(world, 0.1));
    }
    const fin = events.find((e) => e.type === 'finish') as { cleared: boolean; time: number; kills: number };
    expect(fin.kills).toBe(last);
    expect(fin.time).toBeLessThan(sweep.duration);
    expect(fin.cleared).toBe(true);
    expect(events.filter((e) => e.type === 'drop' && e.reason === 'chest').length).toBe(sweepChestRolls(sweep, hard!, last) + f.loot.moduleRolls);
  });

  it('소탕전: 첫 상자 구간을 못 넘으면 실패 (상자 없음, 기록 없음)', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, hard!, seededRng(8));
    const events = [...run.start(world)];
    world.threats = false;
    for (let step = 0; step < 2000 && !run.finished; step++) {
      world.update(0.1, idle);
      events.push(...run.update(world, 0.1));
    }
    expect(events.find((e) => e.type === 'finish')).toMatchObject({ cleared: false, kills: 0 });
    expect(events.some((e) => e.type === 'drop')).toBe(false);
  });

  it('결투: 보스 하나, 체력 단계마다 빨라지고 커짐, 처치하면 완료 보상과 보상 카드', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, rooftop, hard!, seededRng(9));
    const events = [...run.start(world)];
    expect(world.enemies).toHaveLength(1);
    const boss = world.enemies[0]!;
    expect(boss.kind).toBe('boss');
    expect(boss.maxHp).toBe(duel.boss.hp * hard!.hpScale);
    // 단계 경계를 하나씩 넘김
    for (const ph of duel.phases) {
      world.dealDamage(boss, boss.hp - boss.maxHp * ph.at + 1, 'hit');
      world.update(0.1, idle);
      events.push(...run.update(world, 0.1));
      expect(boss.speedScale).toBe(ph.speedScale);
      expect(boss.sizeScale).toBe(ph.sizeScale);
    }
    expect(events.filter((e) => e.type === 'phase').map((e) => (e as { name: string }).name)).toEqual(duel.phases.map((p) => p.name));
    world.dealDamage(boss, boss.hp + 1, 'hit');
    world.update(0.1, idle);
    events.push(...run.update(world, 0.1));
    expect(run.cleared).toBe(true);
    const clear = events.filter((e) => e.type === 'drop' && e.reason === 'clear');
    expect(clear).toHaveLength(duelClearRolls(duel, hard!) + f.loot.moduleRolls);
    expect(clear.slice(-f.loot.moduleRolls).every((e) => e.type === 'drop' && !!data.items.get((e as { itemId: string }).itemId)?.module)).toBe(true);
    const cards = events.find((e) => e.type === 'cards') as { items: { itemId: string; grade: number }[] };
    expect(cards.items).toHaveLength(duel.cards);
    expect(events.at(-1)).toMatchObject({ type: 'finish', cleared: true });
  });
});

describe('목표 세팅', () => {
  it('완성 세팅 14개 중 하나를 고르면 9부위 진행과 다음 교환까지 조각', () => {
    expect(targetSetups(data)).toHaveLength(data.raw.balance.skills.length * 2);
    const target = 'build_whirl_final_bb';
    let s = { ...newProgress(data), target };
    const items = targetItems(data, s);
    expect(items).toHaveLength(9);
    s = { ...s, owned: [items[0]!], shards: 5 };
    expect(missingTargetItems(data, s)).toHaveLength(8);
    const cheapest = Math.min(...missingTargetItems(data, s).map((id) => exchangeCost(data, f, id)));
    expect(shardsToNextExchange(data, f, s)).toBe(cheapest - 5);
    expect(sanitizeProgress(data, { target }).target).toBe(target);
    expect(sanitizeProgress(data, { target: 'build_nope' }).target).toBeNull();
  });

  it('소탕전 기록은 최다 처치', () => {
    let s = newProgress(data);
    s = recordClear(s, alley.id, normal!.id, 60, 20);
    s = recordClear(s, alley.id, normal!.id, 60, 35);
    s = recordClear(s, alley.id, normal!.id, 60, 30);
    expect(s.clears[alley.id]![normal!.id]!.bestKills).toBe(35);
  });
});

describe('파밍 속도 (드랍 시뮬레이션)', () => {
  // 세팅 기준 던전 (2026-12-03 A안): 보스 세팅(a/a) 장비는 옥상, 파밍 세팅(b/b) 장비는 뒷골목에서 잘 나오고 방어구는 두 던전 같은 몫
  const cases = targetSetups(data).map((t) => ({ name: t.name, build: t.buildId, home: t.setup === 'aa' ? rooftop : alley, away: t.setup === 'aa' ? alley : rooftop }));

  it('완성 세팅 14개 모두 맞는 던전이 있음', () => {
    expect(cases).toHaveLength(14);
  });

  it('방어구 세트는 두 던전에서 같은 몫으로 나옴 (두 세팅이 같이 씀)', () => {
    for (const item of data.items.values()) {
      if (itemGroupOf(item.slotType) !== 'armor') continue;
      expect(itemWeight(data, f, alley, item)).toBe(itemWeight(data, f, rooftop, item));
    }
  });

  it.each(cases)('$name: 맞는 던전에서 더 빨리, 2단계 기준 평균 5~30판', ({ build, home, away }) => {
    const targets = [...new Set(Object.values(resolveBuild(data, build)).filter((id): id is string => !!id))];
    const atHome = simulateFarming(data, f, home, hard!, targets, 120, seededRng(11));
    const atAway = simulateFarming(data, f, away, hard!, targets, 120, seededRng(11));
    expect(atHome.mean).toBeLessThan(atAway.mean);
    expect(atHome.mean).toBeGreaterThanOrEqual(5);
    expect(atHome.mean).toBeLessThanOrEqual(30);
  });
});

describe('플레이 기록 (runLog)', () => {
  const entry = (over: Partial<RunLogEntry> = {}): RunLogEntry => ({
    at: 0, dungeon: 'dungeon_rooftop', stage: 'stage1', setup: null, result: 'clear', time: 100, kills: 0, dpsRatio: 0.9,
    hpLeft: 0.5, news: 0, upgrades: 1, dupes: 2, shards: 10, targetGained: true, awakenings: 0, ...over,
  });
  it('최근 RUN_LOG_MAX판만 남고, 저장을 읽을 때 모양이 틀린 기록은 버림', () => {
    let log: RunLogEntry[] = [];
    for (let i = 0; i < RUN_LOG_MAX + 5; i++) log = appendRunLog(log, entry({ at: i }));
    expect(log).toHaveLength(RUN_LOG_MAX);
    expect(log[0]!.at).toBe(5);
    expect(sanitizeRunLog([entry(), { dungeon: 1 }, null, entry({ result: 'dead' })]).map((e) => e.result)).toEqual(['clear', 'dead']);
    const s = sanitizeProgress(data, { ...startingProgress(data), runLog: [entry()] } as unknown as Record<string, unknown>);
    expect(s.runLog).toHaveLength(1);
  });
  it('던전·단계별 요약: 승률, 깬 판 평균 시간, 목표 오른 비율', () => {
    const [r] = summarizeRunLog([entry({ time: 80 }), entry({ time: 120 }), entry({ result: 'timeout', time: 120, targetGained: false }), entry({ result: 'dead', targetGained: false })]);
    expect(r!.runs).toBe(4);
    expect(r!.clearRate).toBe(0.5);
    expect(r!.clearTime).toBe(100);
    expect(r!.deaths).toBe(1);
    expect(r!.timeouts).toBe(1);
    expect(r!.targetRate).toBe(0.5);
  });
});

describe('단계 상성 (약한 상성, 슈라이버 비이행성)', () => {
  const kinds = Object.keys(visualsConfig.enemies.sprites);
  it('스킬마다 두 던전 각각 약점·저항 단계 수가 같고, weak × resist = 1이라 8단계 손익 0, 마지막 단계는 상성 없음', () => {
    expect(f.affinity.weak * f.affinity.resist).toBeCloseTo(1, 2);
    for (const d of f.dungeons) {
      expect(d.stageAffinity).toHaveLength(f.difficulties.length);
      for (const sk of data.raw.balance.skills) {
        const product = f.difficulties.reduce((a, diff) => a * (stageAffinityScale(f, d, diff)[sk.skillId] ?? 1), 1);
        expect(product, `${d.id} ${sk.skillId}`).toBeCloseTo(1, 2);
      }
      const last = stageAffinity(f, d, f.difficulties.at(-1)!);
      expect([last.weak, last.resist]).toEqual([[], []]);
    }
  });

  it('한쪽으로 치우친 상성은 데이터 검증 오류', () => {
    const d0 = f.dungeons[0]!;
    const broken = { ...f, dungeons: [{ ...d0, stageAffinity: d0.stageAffinity!.map((a, i) => (i === 0 ? { ...a, resist: [] } : a)) }, ...f.dungeons.slice(1)] };
    expect(validateDungeons(data, broken, kinds, bossKinds).some((e) => e.includes('약점·저항 단계 수'))).toBe(true);
  });

  it('던전 판에서 약점 스킬은 피해 × weak, 저항 스킬은 × resist, 궁극기는 그대로', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, rooftop, f.difficulties[0]!, seededRng(1));
    run.start(world);
    const aff = stageAffinity(f, rooftop, f.difficulties[0]!);
    const boss = world.enemies.find((e) => e.kind === 'boss')!;
    const hit = (skillId: string, source = 'hit') => {
      const before = boss.hp;
      world.dealDamage(boss, 1000, source, { skillId, castId: 1, pulseId: 1 });
      return before - boss.hp;
    };
    expect(hit(aff.weak[0]!)).toBeCloseTo(1000 * f.affinity.weak);
    expect(hit(aff.resist[0]!)).toBeCloseTo(1000 * f.affinity.resist);
    expect(hit(aff.weak[0]!, 'ultimate')).toBeCloseTo(1000);
  });
});

describe('단계 숙련 목표', () => {
  it('결투는 duelTime 안 처치, 소탕전은 마지막 상자 구간, 보상은 그 단계 상한 승급 비용 × shardScale', () => {
    expect(masteryGoal(f, rooftop)).toEqual({ kind: 'duel', time: f.mastery.duelTime });
    expect(masteryGoal(f, alley)).toEqual({ kind: 'sweep', kills: sweep.chestThresholds.at(-1) });
    expect(masteryMet(f, rooftop, undefined)).toBe(false);
    expect(masteryMet(f, rooftop, { bestTime: f.mastery.duelTime + 1 })).toBe(false);
    expect(masteryMet(f, rooftop, { bestTime: f.mastery.duelTime })).toBe(true);
    expect(masteryMet(f, alley, { bestTime: 60, bestKills: sweep.chestThresholds.at(-1)! - 1 })).toBe(false);
    expect(masteryMet(f, alley, { bestTime: 60, bestKills: sweep.chestThresholds.at(-1)! })).toBe(true);
    const last = f.difficulties.at(-1)!;
    expect(masteryReward(f, last)).toBe(Math.round(f.loot.promoteCost[capGrade(last) - 1]! * f.mastery.shardScale));
    expect(masteryReward(f, last)).toBeGreaterThan(masteryReward(f, f.difficulties[0]!));
  });
});
