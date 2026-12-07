import type { GameData } from '../../core/data/gameData';
import {
  activeGimmicks,
  dungeonScenario,
  duelBoss,
  duelClearRolls,
  sweepGroups,
  rollDrop,
  rollModule,
  type Drop,
  stageAffinityScale,
  sweepChestRolls,
  sweepChestShards,
  rollDuelCards,
  type DifficultyDef,
  type DungeonEnemyDef,
  type DuelDef,
  type DungeonDef,
  type DungeonsFile,
  type GimmickDef,
  type SweepDef,
} from '../../core/loot/dungeons';
import type { SandboxMode } from './config';
import type { SimEnemy, World } from './world';

/**
 * 던전 한 판의 진행 (Phaser 없음).
 * - 소탕전(sweep): duration초 동안 잡몹 무리가 계속 나옴(정예 섞임). 처치마다 드랍 확률, 끝나면 처치 수만큼 커지는 상자.
 * - 결투(duel): 보스 하나. 체력 단계마다 빨라지고 커짐. 처치하면 완료 보상 + 보상 카드(그중 1장을 고름).
 * 드랍은 나오는 즉시 이벤트로 넘겨 바로 소유에 넣게 함(중간에 나가도 잃지 않음).
 */

export type RunEvent =
  /** 아이템 드랍 (x, y: 나온 자리). reason: 잡몹 처치, 정예 처치, 소탕전 상자, 결투 완료 보상 */
  | { type: 'drop'; itemId: string; grade: number; x: number; y: number; reason: 'kill' | 'elite' | 'chest' | 'clear' }
  /** 소탕전 상자 조각 (역할 분담, 넘은 구간마다) */
  | { type: 'shards'; amount: number; x: number; y: number }
  /** 결투 보스의 체력 단계가 바뀜 */
  | { type: 'phase'; index: number; name: string }
  /** 결투: 보상 카드 (각 카드가 아이템 하나와 등급, 1장을 고름) */
  | { type: 'cards'; items: Drop[] }
  /**
   * 던전 기믹 안내 (화면 배너). surge는 들어오는 방향(angle, 라디안), groggy 그로기 시작, shield 단계 보호막,
   * shieldBroken 보호막 깸, shieldFail 못 깸(폭주 일격), drones 강화 드론
   */
  | { type: 'gimmick'; kind: 'surge' | 'groggy' | 'shield' | 'shieldBroken' | 'shieldFail' | 'drones'; text: string; angle?: number }
  /** 한 판이 끝남. cleared: 완료(다음 난이도 해금, 기록). 소탕전은 처치 수가 첫 상자 구간 이상이어야 완료. dead: 쓰러져서 끝남, timeout: 결투 제한 시간을 넘김 (둘 다 드랍은 남음) */
  | { type: 'finish'; cleared: boolean; time: number; kills: number; dead?: boolean; timeout?: boolean };

/** 물결 잡몹 줄 사이 거리(px), 분열 잡몹이 흩어지는 거리, 강화 드론 판정 반지름·화면 크기 */
const SURGE_ROW_GAP = 18;
const SPLIT_SPREAD = 20;
const DRONE_RADIUS = 10;
const DRONE_SIZE = 0.7;

export class DungeonRun {
  /** 던전 안에서 흐른 시간(초) */
  time = 0;
  /** 잡은 적 수 (보스 제외) */
  kills = 0;
  /** 결투 보스의 지금 단계 (0 = 처음) */
  phase = 0;
  finished = false;
  cleared = false;
  /** 소탕전: 이번 판 처치 드랍 수 (maxKillDrops까지) */
  private killDrops = 0;
  /** 소탕전: 다음 무리가 나올 시각 (줄어든 뒤 delay초) */
  private nextPackAt: number | null = null;
  private readonly scenario: 'single' | 'crowd';
  /** 이 단계에서 켜진 던전 기믹 */
  readonly gimmicks: GimmickDef[];
  /** 지난 물결 수 (소탕전) */
  private surges = 0;
  /** 다음 보호막 송신 시각 (소탕전) */
  private nextPulseAt = 0;
  /** 그로기 게이지 (0~1)와 그로기 끝나는 시각 (결투) */
  groggyGauge = 0;
  groggyUntil = 0;
  private lastBossHp: number | null = null;
  /** 단계 보호막 마감 시각 (없으면 null) */
  shieldDeadline: number | null = null;
  private dronesSpawned = false;
  /** 보스 단계의 공격 빈도 (드론 배율을 곱하기 전) */
  private phaseRate = 1;

  /** boosted: 목표 세팅 중 아직 없는 아이템 (뽑을 때마다 다시 물어봄, 목표 드랍 보정) */
  constructor(
    private readonly data: GameData,
    private readonly file: DungeonsFile,
    readonly dungeon: DungeonDef,
    readonly difficulty: DifficultyDef,
    private readonly rng: () => number,
    private readonly boosted: () => ReadonlySet<string> = () => new Set(),
  ) {
    this.scenario = dungeonScenario(dungeon);
    this.gimmicks = activeGimmicks(file, dungeon, difficulty);
  }

  private gimmick<T extends GimmickDef['type']>(type: T): Extract<GimmickDef, { type: T }> | undefined {
    return this.gimmicks.find((g) => g.type === type) as Extract<GimmickDef, { type: T }> | undefined;
  }

  private roll(): Drop {
    return rollDrop(this.data, this.file, this.dungeon, this.difficulty, this.rng, this.boosted());
  }

  /** 이 단계의 결투 보스 (단계마다 다름) */
  boss(): DungeonEnemyDef {
    return duelBoss(this.file, (this.dungeon as DungeonDef & { kind: 'duel' }).duel, this.difficulty);
  }

  /** 이 단계의 소탕전 잡몹 무리 (단계마다 다름) */
  groups(): SweepDef['groups'] {
    return sweepGroups(this.file, (this.dungeon as DungeonDef & { kind: 'sweep' }).sweep, this.difficulty);
  }

  /** 월드에 넘길 배치 (적은 run이 직접 놓음. 결투는 보스 하나) */
  private mode(): SandboxMode {
    const d = this.dungeon;
    const hp = (h: number) => h * this.difficulty.hpScale;
    return {
      id: `${d.id}:${this.difficulty.id}`,
      name: `${d.name} (${this.difficulty.name})`,
      scenario: this.scenario,
      theory: false,
      groups: d.kind === 'duel' ? [{ ...this.boss(), count: 1, hp: hp(this.boss().hp) }] : [],
    };
  }

  /** 입장: 적이 다시 살아나지 않게 하고 첫 배치 (소탕전은 첫 무리 바로) */
  start(world: World): RunEvent[] {
    world.respawnEnabled = false;
    world.enterMode(this.mode());
    world.drainKills();
    // 적의 위협: 공격 켜고 체력 가득, 난이도 피해 배율
    world.threats = true;
    world.enemyDamageScale = this.difficulty.damageScale;
    world.skillAffinity = stageAffinityScale(this.file, this.dungeon, this.difficulty);
    world.resetPlayerHealth();
    if (this.dungeon.kind === 'sweep') this.spawnPack(world, this.dungeon.sweep);
    return [];
  }

  /** 소탕전 무리: 플레이어 둘레 고르게, 정예는 확률로 */
  private spawnPack(world: World, s: SweepDef): void {
    const count = Math.min(s.packSize, s.maxAlive - world.aliveEnemies().length);
    const groups = this.groups();
    const totalWeight = groups.reduce((a, g) => a + g.weight, 0);
    const base = this.rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      let r = this.rng() * totalWeight;
      const g = groups.find((x) => (r -= x.weight) < 0) ?? groups[groups.length - 1]!;
      const elite = this.rng() < s.elite.chance;
      const angle = base + (i / count) * Math.PI * 2;
      const p = world.player;
      const x = p.x + Math.cos(angle) * s.spawnDistance;
      const y = p.y + Math.sin(angle) * s.spawnDistance;
      // 보호막 송신기: 무리마다 확률로 하나 (그 단계 두 번째 잡몹 그림)
      const tx = this.gimmick('transmitter');
      if (i === 0 && tx && this.rng() < tx.chance) {
        const rg = groups[1] ?? g;
        world.addEnemy({ ...rg, name: tx.name, hp: rg.hp * this.difficulty.hpScale * tx.hpScale }, x, y, { tag: 'transmitter' });
        continue;
      }
      const splitter = this.gimmick('splitter');
      const split = elite && !!splitter && this.rng() < splitter.chance;
      world.addEnemy(
        { ...g, name: elite ? `${split ? splitter!.name : s.elite.name} ${g.name}` : g.name, hp: g.hp * this.difficulty.hpScale * (elite ? s.elite.hpScale : 1) },
        x,
        y,
        elite ? { elite: true, sizeScale: s.elite.sizeScale, damageScale: s.elite.damageScale, ...(split ? { tag: 'splitter' as const } : {}) } : {},
      );
    }
  }

  /** 몰려오는 물결: 한쪽 방향(플레이어 기준)에서 count마리가 한꺼번에 (동시 최대 수와 무관). 들어오는 방향을 돌려줌 */
  private spawnSurge(world: World, g: Extract<GimmickDef, { type: 'surge' }>): number {
    const p = world.player;
    const angle = this.rng() * Math.PI * 2;
    const groups = this.groups();
    const totalWeight = groups.reduce((a, x) => a + x.weight, 0);
    for (let i = 0; i < g.count; i++) {
      let r = this.rng() * totalWeight;
      const grp = groups.find((x) => (r -= x.weight) < 0) ?? groups[groups.length - 1]!;
      // 들어오는 쪽에 부채꼴(90도)로 펼침, 세 줄로
      const a = angle + (i / Math.max(1, g.count - 1) - 0.5) * (Math.PI / 2);
      const d = g.spawnDistance + (i % 3) * SURGE_ROW_GAP;
      world.addEnemy({ ...grp, hp: grp.hp * this.difficulty.hpScale * g.hpScale }, p.x + Math.cos(a) * d, p.y + Math.sin(a) * d);
    }
    return angle;
  }

  /** world.update 뒤에 부름 */
  update(world: World, dt: number): RunEvent[] {
    if (this.finished) return [];
    this.time += dt;
    // 쓰러지면 그 판은 실패 (그때까지 나온 드랍은 이미 받았음)
    if (world.player.dead) {
      this.finished = true;
      this.cleared = false;
      world.threats = false;
      return [{ type: 'finish', cleared: false, time: this.time, kills: this.kills, dead: true }];
    }
    return this.dungeon.kind === 'sweep' ? this.updateSweep(world, this.dungeon.sweep) : this.updateDuel(world, this.dungeon.duel);
  }

  private updateSweep(world: World, s: SweepDef): RunEvent[] {
    const events: RunEvent[] = [];
    // 몰려오는 물결
    const surge = this.gimmick('surge');
    if (surge && this.surges < surge.times.length && this.time >= surge.times[this.surges]!) {
      this.surges++;
      const angle = this.spawnSurge(world, surge);
      events.push({ type: 'gimmick', kind: 'surge', text: `${surge.name}!`, angle });
    }
    // 보호막 송신기: interval초마다 둘레 잡몹 보호막을 다시 채움
    const tx = this.gimmick('transmitter');
    if (tx && this.time >= this.nextPulseAt) {
      this.nextPulseAt = this.time + tx.interval;
      for (const t of world.enemies.filter((e) => e.alive && e.tag === 'transmitter')) {
        for (const e of world.enemies) {
          if (!e.alive || e.tag === 'transmitter' || Math.hypot(e.x - t.x, e.y - t.y) > tx.radius) continue;
          e.shieldMax = e.maxHp * tx.shieldRatio;
          e.shield = Math.max(e.shield ?? 0, e.shieldMax);
        }
      }
    }
    const splitter = this.gimmick('splitter');
    for (const k of world.drainKills()) {
      this.kills++;
      // 분열 정예: 작은 잡몹으로 갈라짐
      if (splitter && k.tag === 'splitter') {
        const g = this.groups()[0]!;
        for (let i = 0; i < splitter.splits; i++) {
          const a = (i / splitter.splits) * Math.PI * 2;
          world.addEnemy({ ...g, hp: g.hp * this.difficulty.hpScale * splitter.hpScale }, k.x + Math.cos(a) * SPLIT_SPREAD, k.y + Math.sin(a) * SPLIT_SPREAD, { sizeScale: splitter.sizeScale });
        }
      }
      const elite = k.elite ?? false;
      if (this.killDrops < s.maxKillDrops && this.rng() < (elite ? s.elite.dropChance : this.file.loot.killChance)) {
        this.killDrops++;
        events.push({ type: 'drop', ...this.roll(), x: k.x, y: k.y, reason: elite ? 'elite' : 'kill' });
      }
    }
    // 시간이 끝나거나, 마지막 상자 구간을 채우면 바로 끝 (강하면 60초를 다 채우지 않아도 됨)
    if (this.time >= s.duration || this.kills >= s.chestThresholds[s.chestThresholds.length - 1]!) {
      this.finished = true;
      this.cleared = this.kills >= s.chestThresholds[0]!;
      const p = world.player;
      for (let i = 0; i < sweepChestRolls(s, this.difficulty, this.kills); i++) events.push({ type: 'drop', ...this.roll(), x: p.x, y: p.y, reason: 'chest' });
      if (this.cleared) this.pushModules(events, p.x, p.y, 'chest');
      const chestShards = sweepChestShards(this.file, s, this.difficulty, this.kills);
      if (chestShards > 0) events.push({ type: 'shards', amount: chestShards, x: p.x, y: p.y });
      // 남은 적은 물러남 (판이 끝났음을 보여 줌)
      for (const e of world.enemies) e.alive = false;
      world.threats = false;
      events.push({ type: 'finish', cleared: this.cleared, time: Math.min(this.time, s.duration), kills: this.kills });
      return events;
    }
    // 줄어들면 delay초 뒤 새 무리
    if (world.aliveEnemies().length < s.refillBelow) {
      this.nextPackAt ??= this.time + s.delay;
      if (this.time >= this.nextPackAt) {
        this.nextPackAt = null;
        this.spawnPack(world, s);
      }
    }
    return events;
  }

  /** 그로기 시작: 보스가 쓰러져 공격하지 않고 받는 피해 증가 (진행 중인 예고 취소) */
  private startGroggy(world: World, boss: SimEnemy, events: RunEvent[], text: string): void {
    const g = this.gimmick('groggy');
    if (!g) return;
    this.groggyGauge = 0;
    this.groggyUntil = this.time + g.duration;
    boss.stunnedUntil = world.time + g.duration;
    boss.damageTaken = g.damageTaken;
    world.cancelTelegraphs(boss.id);
    events.push({ type: 'gimmick', kind: 'groggy', text });
  }

  private updateDuel(world: World, u: DuelDef): RunEvent[] {
    const events: RunEvent[] = [];
    world.drainKills();
    const boss: SimEnemy | undefined = world.enemies.find((e) => e.kind === 'boss');
    // 제한 시간: 넘기면 실패 (보스는 물러남)
    if (boss?.alive && this.time >= u.timeLimit) {
      this.finished = true;
      this.cleared = false;
      world.threats = false;
      for (const e of world.enemies) e.alive = false;
      return [{ type: 'finish', cleared: false, time: this.time, kills: 0, timeout: true }];
    }
    if (boss?.alive) {
      // 그로기: 깎은 체력만큼 게이지 (그로기 중에는 차지 않음)
      const groggy = this.gimmick('groggy');
      const lost = Math.max(0, (this.lastBossHp ?? boss.hp) - boss.hp);
      this.lastBossHp = boss.hp;
      if (this.time >= this.groggyUntil) {
        boss.damageTaken = 1;
        if (groggy) {
          this.groggyGauge += lost / (boss.maxHp * groggy.gauge);
          if (this.groggyGauge >= 1) this.startGroggy(world, boss, events, `${groggy.name}!`);
        }
      }
      // 체력 단계: 넘은 단계마다 빨라지고 커짐 (단계 보호막이 켜져 있으면 보호막)
      const ps = this.gimmick('phaseShield');
      while (this.phase < u.phases.length && boss.hp / boss.maxHp <= u.phases[this.phase]!.at) {
        const ph = u.phases[this.phase]!;
        boss.speedScale = ph.speedScale;
        boss.sizeScale = ph.sizeScale;
        this.phaseRate = ph.attackRate;
        this.phase++;
        boss.phase = this.phase;
        events.push({ type: 'phase', index: this.phase, name: ph.name });
        if (ps) {
          boss.shieldMax = boss.maxHp * ps.shieldRatio;
          boss.shield = boss.shieldMax;
          this.shieldDeadline = this.time + ps.window;
          events.push({ type: 'gimmick', kind: 'shield', text: `${ps.name}! ${ps.window}초 안에 깨세요` });
        }
      }
      // 단계 보호막: 깨면 바로 그로기, 시간 안에 못 깨면 폭주 일격
      if (ps && this.shieldDeadline !== null) {
        if ((boss.shield ?? 0) <= 0) {
          this.shieldDeadline = null;
          if (groggy) this.startGroggy(world, boss, events, `보호막 파괴! ${groggy.name}`);
          else events.push({ type: 'gimmick', kind: 'shieldBroken', text: '보호막 파괴!' });
        } else if (this.time >= this.shieldDeadline) {
          this.shieldDeadline = null;
          boss.shield = 0;
          const fail = world.config.threat.specialAttacks[ps.failAttack];
          if (fail && world.threats) world.forceAttack(boss, fail);
          events.push({ type: 'gimmick', kind: 'shieldFail', text: `${fail?.name ?? '반격'}! 피하세요` });
        }
      }
      // 강화 드론: 보스 둘레를 돌며 살아 있는 동안 보스 공격이 빨라짐
      const dr = this.gimmick('drones');
      if (dr && !this.dronesSpawned && boss.hp / boss.maxHp <= dr.at) {
        this.dronesSpawned = true;
        for (let i = 0; i < dr.count; i++) {
          const angle = (i / dr.count) * Math.PI * 2;
          world.addEnemy(
            { name: dr.name, hp: boss.maxHp * dr.hpRatio, radius: DRONE_RADIUS, stopDistance: 0, sprite: 'ranged' },
            boss.x + Math.cos(angle) * dr.radius,
            boss.y + Math.sin(angle) * dr.radius,
            { tag: 'drone', sizeScale: DRONE_SIZE, anchor: { enemyId: boss.id, radius: dr.radius, angle, speed: dr.speed } },
          );
        }
        events.push({ type: 'gimmick', kind: 'drones', text: `${dr.name}! 보스가 빨라짐` });
      }
      const drones = world.enemies.some((e) => e.alive && e.tag === 'drone');
      boss.attackRate = this.phaseRate * (dr && drones ? dr.attackRate : 1);
      return events;
    }
    // 보스를 쓰러뜨리면 남은 드론도 사라짐
    for (const e of world.enemies) e.alive = false;
    this.finished = true;
    this.cleared = true;
    world.threats = false;
    const p = world.player;
    for (let i = 0; i < duelClearRolls(u, this.difficulty); i++) events.push({ type: 'drop', ...this.roll(), x: p.x, y: p.y, reason: 'clear' });
    this.pushModules(events, p.x, p.y, 'clear');
    events.push({ type: 'cards', items: rollDuelCards(this.data, this.file, this.dungeon as DungeonDef & { kind: 'duel' }, this.difficulty, this.rng, this.boosted()) });
    events.push({ type: 'finish', cleared: true, time: this.time, kills: 0 });
    return events;
  }

  /** 완료 보상 모듈 (loot.moduleRolls개, 세트·무기 드랍과 별개) */
  private pushModules(events: RunEvent[], x: number, y: number, reason: 'chest' | 'clear'): void {
    for (let i = 0; i < this.file.loot.moduleRolls; i++) {
      const m = rollModule(this.data, this.difficulty, this.rng, this.file.loot.minGrade);
      if (m) events.push({ type: 'drop', ...m, x, y, reason });
    }
  }

  /** 소탕전 남은 시간(초) */
  timeLeft(): number {
    return this.dungeon.kind === 'sweep' ? Math.max(0, this.dungeon.sweep.duration - this.time) : 0;
  }

  /** 소탕전 다음 상자 구간 (없으면 모두 넘음) */
  nextThreshold(): number | undefined {
    return this.dungeon.kind === 'sweep' ? this.dungeon.sweep.chestThresholds.find((t) => this.kills < t) : undefined;
  }
}
