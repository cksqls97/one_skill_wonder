import type { GameData } from '../../core/data/gameData';
import {
  dungeonScenario,
  duelClearRolls,
  rollItem,
  sweepChestRolls,
  type DifficultyDef,
  type DuelDef,
  type DungeonDef,
  type DungeonsFile,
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
  | { type: 'drop'; itemId: string; x: number; y: number; reason: 'kill' | 'elite' | 'chest' | 'clear' }
  /** 결투 보스의 체력 단계가 바뀜 */
  | { type: 'phase'; index: number; name: string }
  /** 결투: 보상 카드 (각 카드가 아이템 하나, 1장을 고름) */
  | { type: 'cards'; items: string[] }
  /** 한 판이 끝남. cleared: 완료(다음 난이도 해금, 기록). 소탕전은 처치 수가 첫 상자 구간 이상이어야 완료. dead: 쓰러져서 끝남 (드랍은 남음) */
  | { type: 'finish'; cleared: boolean; time: number; kills: number; dead?: boolean };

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
  }

  private roll(): string {
    return rollItem(this.data, this.file, this.dungeon, this.rng, this.boosted());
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
      groups: d.kind === 'duel' ? [{ ...d.duel.boss, count: 1, hp: hp(d.duel.boss.hp) }] : [],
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
    world.resetPlayerHealth();
    if (this.dungeon.kind === 'sweep') this.spawnPack(world, this.dungeon.sweep);
    return [];
  }

  /** 소탕전 무리: 플레이어 둘레 고르게, 정예는 확률로 */
  private spawnPack(world: World, s: SweepDef): void {
    const count = Math.min(s.packSize, s.maxAlive - world.aliveEnemies().length);
    const totalWeight = s.groups.reduce((a, g) => a + g.weight, 0);
    const base = this.rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      let r = this.rng() * totalWeight;
      const g = s.groups.find((x) => (r -= x.weight) < 0) ?? s.groups[s.groups.length - 1]!;
      const elite = this.rng() < s.elite.chance;
      const angle = base + (i / count) * Math.PI * 2;
      const p = world.player;
      world.addEnemy(
        { ...g, name: elite ? `${s.elite.name} ${g.name}` : g.name, hp: g.hp * this.difficulty.hpScale * (elite ? s.elite.hpScale : 1) },
        p.x + Math.cos(angle) * s.spawnDistance,
        p.y + Math.sin(angle) * s.spawnDistance,
        elite ? { elite: true, sizeScale: s.elite.sizeScale, damageScale: s.elite.damageScale } : {},
      );
    }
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
    for (const k of world.drainKills()) {
      this.kills++;
      const elite = k.elite ?? false;
      if (this.killDrops < s.maxKillDrops && this.rng() < (elite ? s.elite.dropChance : this.file.loot.killChance)) {
        this.killDrops++;
        events.push({ type: 'drop', itemId: this.roll(), x: k.x, y: k.y, reason: elite ? 'elite' : 'kill' });
      }
    }
    if (this.time >= s.duration) {
      this.finished = true;
      this.cleared = this.kills >= s.chestThresholds[0]!;
      const p = world.player;
      for (let i = 0; i < sweepChestRolls(s, this.difficulty, this.kills); i++) events.push({ type: 'drop', itemId: this.roll(), x: p.x, y: p.y, reason: 'chest' });
      // 남은 적은 물러남 (판이 끝났음을 보여 줌)
      for (const e of world.enemies) e.alive = false;
      world.threats = false;
      events.push({ type: 'finish', cleared: this.cleared, time: s.duration, kills: this.kills });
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

  private updateDuel(world: World, u: DuelDef): RunEvent[] {
    const events: RunEvent[] = [];
    world.drainKills();
    const boss: SimEnemy | undefined = world.enemies.find((e) => e.kind === 'boss');
    if (boss?.alive) {
      // 체력 단계: 넘은 단계마다 빨라지고 커짐
      while (this.phase < u.phases.length && boss.hp / boss.maxHp <= u.phases[this.phase]!.at) {
        const ph = u.phases[this.phase]!;
        boss.speedScale = ph.speedScale;
        boss.sizeScale = ph.sizeScale;
        boss.attackRate = ph.attackRate;
        this.phase++;
        boss.phase = this.phase;
        events.push({ type: 'phase', index: this.phase, name: ph.name });
      }
      return events;
    }
    this.finished = true;
    this.cleared = true;
    world.threats = false;
    const p = world.player;
    for (let i = 0; i < duelClearRolls(u, this.difficulty); i++) events.push({ type: 'drop', itemId: this.roll(), x: p.x, y: p.y, reason: 'clear' });
    events.push({ type: 'cards', items: Array.from({ length: u.cards }, () => this.roll()) });
    events.push({ type: 'finish', cleared: true, time: this.time, kills: 0 });
    return events;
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
