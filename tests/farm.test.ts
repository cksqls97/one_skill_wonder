import { describe, expect, it } from 'vitest';
import { loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { dungeonScenario, duelClearRolls, itemWeight, rollItem, sweepChestRolls, validateDungeons, type DuelDef, type SweepDef } from '../src/core/loot/dungeons';
import { dungeonsFile } from '../src/core/loot/rawDungeons';
import { seededRng, simulateFarming } from '../src/core/loot/simulate';
import {
  difficultyUnlocked,
  equipOwned,
  exchangeCost,
  exchangeItem,
  grantItem,
  loadPreset,
  missingTargetItems,
  newProgress,
  recordClear,
  sanitizeProgress,
  savePreset,
  shardsToNextExchange,
  targetItems,
  targetSetups,
  unownedEquipped,
} from '../src/core/progress/progress';
import { sandboxConfig } from '../src/game/sim/config';
import { DungeonRun } from '../src/game/sim/dungeonRun';
import { World } from '../src/game/sim/world';
import { visualsConfig } from '../src/game/scenes/visuals';

const data = loadGameData(rawGameData);
const f = dungeonsFile;
const [normal, hard] = f.difficulties;
const alley = f.dungeons.find((d) => d.id === 'dungeon_back_alley')!;
const rooftop = f.dungeons.find((d) => d.id === 'dungeon_rooftop')!;
const sweep = (alley as { sweep: SweepDef }).sweep;
const duel = (rooftop as { duel: DuelDef }).duel;

describe('던전 데이터', () => {
  it('검증 통과', () => {
    expect(validateDungeons(data, f, Object.keys(visualsConfig.enemies.sprites))).toEqual([]);
  });

  it('잘못된 참조를 잡음', () => {
    const broken = structuredClone(f);
    broken.dungeons[0]!.loot.push({ match: { setIds: ['set_nope'] }, weight: 1 });
    (broken.dungeons[0] as { sweep: SweepDef }).sweep.groups[0]!.sprite = 'dragon';
    const errors = validateDungeons(data, broken, Object.keys(visualsConfig.enemies.sprites));
    expect(errors.some((e) => e.includes('set_nope'))).toBe(true);
    expect(errors.some((e) => e.includes('dragon'))).toBe(true);
  });

  it('던전마다 특화 세트·방향이 더 잘 나옴', () => {
    const w = (d: typeof alley, id: string) => itemWeight(data, f, d, data.items.get(id)!);
    expect(w(alley, 'item_storm_whirl_helmet')).toBeGreaterThan(w(rooftop, 'item_storm_whirl_helmet'));
    expect(w(rooftop, 'item_gale_wave_helmet')).toBeGreaterThan(w(alley, 'item_gale_wave_helmet'));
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
    const count = (boost?: Set<string>) => {
      const rng = seededRng(3);
      let n = 0;
      for (let i = 0; i < 20000; i++) if (rollItem(data, f, alley, rng, boost) === id) n++;
      return n;
    };
    const ratio = count(new Set([id])) / count();
    expect(ratio).toBeGreaterThan(f.loot.targetBoost * 0.8);
    expect(ratio).toBeLessThan(f.loot.targetBoost * 1.2);
  });
});

describe('진행 상태 (획득은 영구, 장착은 자유)', () => {
  it('새 아이템은 소유, 중복은 조각', () => {
    let s = newProgress(data);
    const a = grantItem(data, f, s, 'item_gale_wave_helmet');
    expect(a.result.kind).toBe('new');
    s = a.state;
    const b = grantItem(data, f, s, 'item_gale_wave_helmet');
    expect(b.result).toEqual({ kind: 'shards', itemId: 'item_gale_wave_helmet', shards: f.loot.duplicateShards.armor });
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
      owned: ['item_gale_wave_helmet', 'item_gone', 'item_gale_wave_helmet', 3],
      shards: 12.7,
      loadout: { weapon: 'item_wave_focus_sword', helmet: 'item_wave_focus_sword', bogus: 'x' },
      presets: [null, { ring: 'item_power_ring' }],
      clears: { [alley.id]: { normal: { count: 2, bestTime: null } } },
    });
    expect(s.owned).toEqual(['item_gale_wave_helmet']);
    expect(s.shards).toBe(12);
    expect(s.loadout.weapon).toBe('item_wave_focus_sword');
    expect(s.loadout.helmet).toBeNull();
    expect(s.presets[1]!.ring).toBe('item_power_ring');
    expect(s.clears[alley.id]!.normal!.count).toBe(2);
    expect(sanitizeProgress(data, 'garbage')).toEqual(newProgress(data));
  });

  it('없어진 예전 아이템은 그것을 대신하는 아이템으로 이어받음 (검무 → 결투 회로)', () => {
    const s = sanitizeProgress(data, {
      owned: ['item_blade_dance_ring', 'item_blade_dance_necklace'],
      loadout: { ring: 'item_blade_dance_ring' },
      presets: [{ necklace: 'item_blade_dance_necklace' }],
    });
    expect(s.owned).toEqual(['item_duel_circuit_ring', 'item_duel_circuit_necklace']);
    expect(s.loadout.ring).toBe('item_duel_circuit_ring');
    expect(s.presets[0]!.necklace).toBe('item_duel_circuit_necklace');
  });
});

describe('던전 한 판 (sim)', () => {
  const idle = { moveX: 0, moveY: 0 };

  it('소탕전: 무리가 계속 나오고(최대 수까지), 시간이 끝나면 처치 수만큼 상자, 다시 살아나지 않음', () => {
    const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
    const run = new DungeonRun(data, f, alley, hard!, seededRng(7));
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
      expect(world.aliveEnemies().length).toBeLessThanOrEqual(sweep.maxAlive);
    }
    expect(run.finished).toBe(true);
    const fin = events.find((e) => e.type === 'finish') as { cleared: boolean; kills: number };
    expect(fin.kills).toBe(run.kills);
    expect(fin.kills).toBeGreaterThanOrEqual(sweep.chestThresholds[0]!);
    expect(fin.cleared).toBe(true);
    expect(events.filter((e) => e.type === 'drop' && e.reason === 'chest')).toHaveLength(sweepChestRolls(sweep, hard!, run.kills));
    // 처치 드랍은 한 판에 maxKillDrops개까지
    expect(events.filter((e) => e.type === 'drop' && (e.reason === 'kill' || e.reason === 'elite')).length).toBeLessThanOrEqual(Math.min(run.kills, sweep.maxKillDrops));
    world.update(sandboxConfig.respawnDelay + 1, idle);
    expect(world.aliveEnemies()).toHaveLength(0);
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
    expect(events.filter((e) => e.type === 'drop' && e.reason === 'clear')).toHaveLength(duelClearRolls(duel, hard!));
    const cards = events.find((e) => e.type === 'cards') as { items: string[] };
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
  // 스킬 특화 방어구 세트가 그 던전의 특화 목록에 있으면, 그 방향 완성 세팅은 그 던전에서 더 빨리 모임
  const focusSets = (d: typeof alley) => new Set(d.loot.flatMap((r) => (r.weight > f.loot.defaultWeight * 2 ? (r.match.setIds ?? []) : [])));
  const cases = data.raw.balance.skills.flatMap((s) => {
    const set = [...data.sets.values()].find((st) => st.focus.scope === 'skill' && st.focus.target === s.skillId);
    if (!set) return [];
    if (focusSets(rooftop).has(set.id)) return [{ skill: s.skillId, build: s.aa, home: rooftop, away: alley }];
    if (focusSets(alley).has(set.id)) return [{ skill: s.skillId, build: s.bb, home: alley, away: rooftop }];
    return [];
  });

  it('특화 던전이 있는 스킬이 있음', () => {
    expect(cases.length).toBeGreaterThanOrEqual(6);
  });

  it.each(cases)('$skill: 특화 던전에서 더 빨리, 어려움 기준 평균 5~30판', ({ build, home, away }) => {
    const targets = [...new Set(Object.values(resolveBuild(data, build)).filter((id): id is string => !!id))];
    const atHome = simulateFarming(data, f, home, hard!, targets, 120, seededRng(11));
    const atAway = simulateFarming(data, f, away, hard!, targets, 120, seededRng(11));
    expect(atHome.mean).toBeLessThan(atAway.mean);
    expect(atHome.mean).toBeGreaterThanOrEqual(5);
    expect(atHome.mean).toBeLessThanOrEqual(30);
  });
});
