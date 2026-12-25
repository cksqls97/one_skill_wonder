import type { Evaluation } from '../../core/combat/evaluate';
import { activeShifts } from '../../core/meta/kernel';
import type { GameData } from '../../core/data/gameData';
import type { EliteAffixDef, ExpeditionFile, GateBossDef, LaddersFile, ScaleDef } from '../../core/expedition/data';
import {
  buy,
  buyMax,
  checkpointDepth,
  comboGateMult,
  comboKiMult,
  earnsTrophy,
  integrityMax,
  gateKi,
  gateTimeLimit,
  stepDef,
  treeKiMult,
  evaluateExpedition,
  formStep,
  gateBoss,
  gatePhases,
  gateBossHp,
  gateAttackRate,
  bossCore,
  finalGate,
  finalGateDue,
  finalRewardSoul,
  withFinalCleared,
  gateFightSeconds,
  isGateDepth,
  kiPerKill,
  lineById,
  milestonesReached,
  mobBaseHp,
  newExpedition,
  nextMilestone,
  scaleAt,
  count,
  type Dir,
  type ExpeditionState,
  type Legacy,
  type TreeLevels,
} from '../../core/expedition/state';
import { enemyTypes, transitionAttacks, type SandboxMode } from './config';
import type { SimEnemy, World } from './world';

/**
 * 출정 한 판의 진행 (v2 층 0, Phaser 없음, 테스트 가능).
 * - 깊이마다 처치 목표를 채우면 다음 깊이. 적은 무리로 계속 나옴 (축척 단계의 무리 배치·잡몹).
 * - 관문(gate.every 깊이마다): 보스 하나, 제한 시간 안에 못 잡으면 앞 깊이에서 계속 싸우며 기를 모으고 다시 도전(retryGate).
 * - 쓰러지면 출정은 끝나지 않고 직전 관문 다음 깊이에서 다시 시작 (구매 유지).
 * - 구매·방향 고르기는 화면(키)과 자동 구매가 부름. 바뀌면 평가를 다시 함 (매 프레임 계산하지 않음).
 * 귀환(출정 끝)은 화면이 core/meta의 finishExpedition으로 처리합니다.
 */

export type ExpeditionEvent =
  /** 처치 (적 ID, 얻은 기, 자리, 지금 연속 처치 수, 정예면 elite·깊이 처치 수 weight) */
  | { type: 'kill'; enemyId: number; ki: number; x: number; y: number; combo: number; elite: boolean; weight: number }
  /** 정예 무리 등장 (특성, 수, 무리 가운데 자리, 적 종류 이름) */
  | { type: 'elitePack'; affix: EliteAffixDef; count: number; x: number; y: number; mob: string }
  /** 소탕 형태의 연속 처치가 끊김 (끊기기 전 수) / 최대 배수에 닿음 */
  | { type: 'comboBreak'; combo: number }
  | { type: 'comboMax'; combo: number; mult: number }
  /** 새 깊이에 들어감 (record: 이번 출정 최고 깊이를 넘음) */
  | { type: 'depth'; depth: number; record: boolean }
  /** 축척 단계가 바뀜 (카메라·판정 범위) */
  | { type: 'scale'; scale: ScaleDef }
  /** 관문 보스 등장 */
  | { type: 'gateStart'; depth: number; boss: GateBossDef; timeLimit: number; final?: boolean; unlock?: string; affix?: EliteAffixDef; escorts?: number }
  /** 관문 통과 (걸린 시간, 받은 기, 결투 전리품을 받았는지·지금 수) */
  | { type: 'gateClear'; depth: number; time: number; ki: number; trophy: boolean; trophies: number; auto?: boolean; final?: boolean; unlock?: string; restored?: number }
  /** 관문 보스 체력 단계 (빨라지고 커지고, 단계 전용 공격이 열림) */
  | { type: 'gatePhase'; depth: number; index: number; name: string; /** 전환 동안 이어지는 패턴 수 */ steps: number }
  /** 관문 실패 (앞 깊이에서 기를 모아 다시 도전) */
  | { type: 'gateFail'; depth: number }
  /** 쓰러짐 → 직전 관문 다음 깊이에서 다시 (무결성 하나와 가진 기 일부를 잃음) */
  | { type: 'down'; depth: number; kiLost: number; integrity: number }
  | { type: 'groggy'; depth: number; seconds: number; damageTaken: number }
  /** 무결성이 0: 출정 강제 종료 (화면이 귀환) */
  | { type: 'breach'; depth: number }
  /** 구매로 마일스톤이나 형태 단계에 닿음 (큰 순간) */
  | { type: 'milestone'; lineId: string; count: number; label: string }
  | { type: 'form'; step: number; name: string; dir: Dir }
  /** 형태가 바뀜 (관문에 들어가면 결투, 나오면 소탕) */
  | { type: 'mode'; dir: Dir };

export class Expedition {
  state: ExpeditionState;
  evaluation: Evaluation;
  /** 관문 보스와 마감 시각 (없으면 null) */
  gate: { depth: number; deadline: number; start: number; bossId: number; phase: number; baseSize: number; groggyUntil?: number; /** 단계 전환을 기다린 시간(초): 예고가 끝난 뒤 위험 지대를 기다린 만큼 */ hazardWaited?: number; final?: boolean; affixSpeed?: number; affixRate?: number } | null = null;
  /** 관문 보스를 잡아 최종 방화벽이 기다리는 깊이 (그 깊이의 다음 관문 도전은 최종 방화벽) */
  finalPending: number | null = null;
  /** 이번 출정에서 최종 방화벽 보스 코어를 이미 받은 비율 (실패해도 깎은 만큼 받고, 합쳐서 한 번 몫까지) */
  private finalPaid = 0;
  /** 관문 실패 뒤 다시 도전할 수 있는 관문 깊이 (null이면 관문 앞이 아님) */
  gateReady: number | null = null;
  /** 다음 무리가 나올 시각 (줄어든 뒤 delay초) */
  private nextPackAt: number | null = null;
  private lastScale: string;
  /** 소탕 형태의 연속 처치 수와 끊기는 시각 (출정 시간 기준). 관문 동안은 시각이 함께 밀려 멈춤 */
  combo = 0;
  comboUntil = 0;
  /** 지난 정예 무리 뒤 가중 처치 (정예는 killWeight로) */
  eliteKills = 0;
  /** 기록 구간 질주 (자동화 fast_march가 켜져 있으면 화면이 켬): 출정을 시작할 때의 최고 기록보다 얕은 깊이를 빨리 지나감 */
  march = false;
  /** 잡몹 구간 장면(startSpot): 처치 수를 채워도 그 깊이에 머묾 */
  hold = false;
  /** 출정을 시작할 때의 최고 기록 */
  readonly recordDepth: number;
  /** 질주하는 구간의 끝: 최고 기록과 역대 기록 구간(커널 트리) 중 깊은 쪽 */
  readonly marchDepth: number;
  /** 무결성: 쓰러질 때마다 하나씩 잃고, 0이면 출정 강제 종료 */
  integrity: number;
  /** 이번 출정의 무결성 최대치 (검혼 트리 양자택일 노드 반영) */
  readonly integrityMax: number;

  /** 잃은 무결성 (귀환 검혼이 그만큼 줄어듦) */
  get integrityLost(): number {
    return this.integrityMax - this.integrity;
  }

  constructor(
    private readonly data: GameData,
    readonly file: ExpeditionFile,
    private readonly ladders: LaddersFile,
    skillId: string,
    readonly tree: TreeLevels,
    readonly soulEarned: number,
    bestDepth: number,
    private readonly rng: () => number = Math.random,
    /** 계승 (정수·계정 배수) */
    legacy?: Legacy,
  ) {
    this.state = newExpedition(file, skillId, tree, bestDepth, legacy);
    this.recordDepth = bestDepth;
    this.marchDepth = Math.max(bestDepth, legacy?.marchDepth ?? 0);
    this.integrityMax = integrityMax(file, tree);
    this.integrity = this.integrityMax;
    this.evaluation = this.evaluate();
    this.lastScale = scaleAt(file, this.state.depth).id;
  }

  private evaluate(): Evaluation {
    return evaluateExpedition(this.data, this.file, this.ladders, this.state, this.tree, this.soulEarned);
  }

  /** 지금 싸우는 깊이의 축척 */
  scale(): ScaleDef {
    return scaleAt(this.file, this.state.depth);
  }

  /** 월드에 넘길 빈 배치 (적은 이 판이 직접 놓음) */
  private mode(): SandboxMode {
    return { id: 'expedition', name: '출정', scenario: 'crowd', theory: false, groups: [] };
  }

  /** 출정 시작: 적이 다시 살아나지 않게, 위협 켜고, 첫 무리 */
  start(world: World): ExpeditionEvent[] {
    world.respawnEnabled = false;
    world.enterMode(this.mode());
    world.drainKills();
    world.threats = true;
    world.enemyDamageScale = this.scale().damageScale;
    world.mobAttackerCap = this.scale().pack.attackers;
    world.skillAffinity = {};
    world.resetPlayerHealth();
    const events: ExpeditionEvent[] = [{ type: 'depth', depth: this.state.depth, record: false }];
    if (isGateDepth(this.file, this.state.depth)) events.push(...this.startGate(world));
    else this.spawnPack(world);
    return events;
  }

  /** 무리: 플레이어 둘레 고르게 (축척 단계의 잡몹 가중치로) */
  private spawnPack(world: World): void {
    const scale = this.scale();
    const pack = scale.pack;
    const depth = this.gateReady !== null ? this.gateReady - 1 : this.state.depth;
    const count = Math.min(pack.size, pack.maxAlive - world.aliveEnemies().length);
    const total = scale.mobs.reduce((a, m) => a + m.weight, 0);
    const base = this.rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      let r = this.rng() * total;
      const m = scale.mobs.find((x) => (r -= x.weight) < 0) ?? scale.mobs[scale.mobs.length - 1]!;
      const angle = base + (i / count) * Math.PI * 2;
      const p = world.player;
      const size = scale.enemySize ?? 1;
      world.addEnemy(
        { name: m.name, hp: mobBaseHp(this.file, depth) * m.hpScale, radius: m.radius * size, stopDistance: m.stopDistance, sprite: m.sprite },
        p.x + Math.cos(angle) * pack.spawnDistance,
        p.y + Math.sin(angle) * pack.spawnDistance,
        size !== 1 ? { sizeScale: size } : {},
      );
    }
  }

  /**
   * 정예 무리: 플레이어 한쪽에 몰려서, 같은 잡몹 종류·같은 특성 (디아블로의 챔피언 무리).
   * 체력 × hpScale, 공격 피해 × damageScale, 특성의 이동·공격 빈도 배율과 덧붙는 공격
   */
  private spawnElites(world: World): ExpeditionEvent[] {
    const el = this.file.elites;
    const scale = this.scale();
    const depth = this.gateReady !== null ? this.gateReady - 1 : this.state.depth;
    const affix = this.pickAffix();
    const total = scale.mobs.reduce((a, m) => a + m.weight, 0);
    let r = this.rng() * total;
    const m = scale.mobs.find((x) => (r -= x.weight) < 0) ?? scale.mobs[scale.mobs.length - 1]!;
    const special = world.config.threat.specialAttacks;
    const extraAttacks = (affix.attacks ?? []).map((id) => special[id]!).filter((a) => !!a);
    const angle = this.rng() * Math.PI * 2;
    const p = world.player;
    const cx = p.x + Math.cos(angle) * scale.pack.spawnDistance;
    const cy = p.y + Math.sin(angle) * scale.pack.spawnDistance;
    const n = scale.pack.elites;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      // 무리 가운데 둘레에 작게 모여서
      const a = angle + Math.PI / 2 + (i / n) * Math.PI * 2;
      const spread = n > 1 ? m.radius * 2 : 0;
      const size = scale.enemySize ?? 1;
      const e = world.addEnemy(
        { name: m.name, hp: mobBaseHp(this.file, depth) * m.hpScale * el.hpScale, radius: m.radius * size, stopDistance: m.stopDistance, sprite: m.sprite },
        cx + Math.cos(a) * spread,
        cy + Math.sin(a) * spread,
        {
          elite: true,
          eliteName: affix.name,
          sizeScale: el.sizeScale * size,
          damageScale: el.damageScale,
          ...(affix.speedScale ? { speedScale: affix.speedScale } : {}),
          ...(affix.attackRate ? { attackRate: affix.attackRate } : {}),
          ...(extraAttacks.length ? { extraAttacks } : {}),
        },
      );
      sx += e.x;
      sy += e.y;
    }
    return [{ type: 'elitePack', affix, count: n, x: sx / n, y: sy / n, mob: enemyTypes[m.sprite]?.name ?? m.name }];
  }

  /** 정예 특성 하나 (네트워크 변조로 열리는 특성은 리부트를 그만큼 한 뒤부터) */
  private pickAffix(): EliteAffixDef {
    const pool = this.file.elites.affixes.filter((a) => (a.shift ?? 0) <= (this.state.shift ?? 0));
    return pool[Math.floor(this.rng() * pool.length) % pool.length]!;
  }

  /** 관문: 남은 잡몹은 물러나고(그 예고·불길도 사라짐) 보스 하나가 경기장 가운데 쪽에 */
  private startGate(world: World): ExpeditionEvent[] {
    for (const e of world.enemies) e.alive = false;
    world.drainKills();
    world.clearThreats();
    this.nextPackAt = null;
    const depth = this.state.depth;
    const fin = this.finalPending === depth ? finalGate(this.file, depth) : undefined;
    const boss = gateBoss(this.file, depth, !!fin);
    const p = world.player;
    const side = p.x > world.config.arena.width / 2 ? -1 : 1;
    const enemy = world.addEnemy(
      { name: boss.name, hp: gateBossHp(this.file, depth, !!fin), radius: boss.radius, stopDistance: boss.stopDistance, sprite: boss.sprite, movement: boss.movement },
      p.x + side * this.scale().pack.spawnDistance,
      p.y,
    );
    // 방화벽 위협: 공격 피해·빈도(관문 번호마다), 첫 단계 경계에서 체력이 잠김
    enemy.damageScale = this.file.gate.bossDamage * (fin?.damage ?? 1);
    enemy.attackRate = gateAttackRate(this.file, depth) * (fin?.attackRate ?? 1);
    if (boss.shuffle) enemy.shuffle = true;
    enemy.speedScale = this.file.gate.speedScale ?? 1;
    enemy.hitCap = this.file.gate.hitCap;
    enemy.onePatternAtATime = fin?.onePatternAtATime ?? boss.onePatternAtATime ?? false;
    if (this.file.gate.reposition) enemy.reposition = this.file.gate.reposition;
    // 네트워크 변조 (리부트 뒤): 보통 방화벽 보스가 정예 특성을 달고, 정예 호위와 함께 나옴 (전용 최종 보스는 그대로)
    const shifts = fin ? [] : activeShifts(this.file, this.state.shift ?? 0);
    const affixScale = Math.max(0, ...shifts.map((s) => s.bossAffix ?? 0));
    const escorts = Math.max(0, ...shifts.map((s) => s.escorts ?? 0));
    const affix = affixScale > 0 || escorts > 0 ? this.pickAffix() : undefined;
    const special = world.config.threat.specialAttacks;
    const extraAttacks = (affix?.attacks ?? []).map((id) => special[id]!).filter((a) => !!a);
    const damp = (v: number | undefined) => 1 + ((v ?? 1) - 1) * affixScale;
    const affixSpeed = affix && affixScale > 0 ? damp(affix.speedScale) : 1;
    const affixRate = affix && affixScale > 0 ? damp(affix.attackRate) : 1;
    if (affix && affixScale > 0) {
      enemy.speedScale = (enemy.speedScale ?? 1) * affixSpeed;
      enemy.attackRate = (enemy.attackRate ?? 1) * affixRate;
      if (extraAttacks.length) enemy.extraAttacks = extraAttacks;
    }
    if (affix && escorts > 0) {
      // 호위: 그 축척의 잡몹 한 종류가 정예로 보스 둘레에 (보스가 물러나거나 쓰러지면 함께 사라짐)
      const el = this.file.elites;
      const scale = this.scale();
      const m = scale.mobs[Math.floor(this.rng() * scale.mobs.length) % scale.mobs.length]!;
      const size = scale.enemySize ?? 1;
      for (let i = 0; i < escorts; i++) {
        const a = (i / escorts) * Math.PI * 2 + Math.PI / 2;
        world.addEnemy(
          { name: m.name, hp: mobBaseHp(this.file, depth) * m.hpScale * el.hpScale, radius: m.radius * size, stopDistance: m.stopDistance, sprite: m.sprite },
          enemy.x + Math.cos(a) * (boss.radius + m.radius * 3),
          enemy.y + Math.sin(a) * (boss.radius + m.radius * 3),
          { elite: true, eliteName: `호위 · ${affix.name}`, sizeScale: el.sizeScale * size, damageScale: el.damageScale, summonerId: enemy.id, ...(affix.speedScale ? { speedScale: affix.speedScale } : {}), ...(affix.attackRate ? { attackRate: affix.attackRate } : {}), ...(extraAttacks.length ? { extraAttacks } : {}) },
        );
      }
    }
    const phases = gatePhases(this.file, depth, !!fin);
    if (phases.length) enemy.hpFloor = phases[0]!.at * enemy.maxHp;
    // 첫 단계 대표기 (보스마다 단계마다 다른 큰 공격, data/enemies.json opener)
    const opener = world.phaseOpener(enemy, 0);
    if (opener) world.forceAttack(enemy, opener, true);
    const timeLimit = gateTimeLimit(this.file, this.tree, depth, !!fin);
    this.gate = { depth, deadline: this.state.time + timeLimit, start: this.state.time, bossId: enemy.id, phase: 0, baseSize: enemy.sizeScale ?? 1, ...(fin ? { final: true } : {}), ...(affixSpeed !== 1 ? { affixSpeed } : {}), ...(affixRate !== 1 ? { affixRate } : {}) };
    // 결투 형태로 바뀜. 소탕 기세: 소탕 구간에서 들고 들어간 연속 처치만큼 이 관문 동안 피해 배수
    const surge = comboGateMult(this.file, 'b', this.combo);
    this.state = { ...this.state, dir: 'a', ...(surge > 1 ? { gateSurge: surge } : {}) };
    this.evaluation = this.evaluate();
    this.gateReady = null;
    return [
      { type: 'mode', dir: 'a' },
      { type: 'gateStart', depth, boss, timeLimit, ...(fin ? { final: true } : {}), ...(fin?.unlock ? { unlock: fin.unlock } : {}), ...(affix && affixScale > 0 ? { affix } : {}), ...(affix && escorts > 0 ? { escorts } : {}) },
    ];
  }

  private endGroggy(boss: SimEnemy): void {
    if (!this.gate || this.gate.groggyUntil === undefined) return;
    delete this.gate.groggyUntil;
    boss.damageTaken = 1;
    boss.stunnedUntil = 0;
  }

  /** 관문이 끝나면(통과·실패·쓰러짐) 소탕 기세를 걷고 소탕 형태로 돌아옴 */
  private endGateMode(): ExpeditionEvent[] {
    if (this.state.dir === 'b' && this.state.gateSurge === undefined) return [];
    const { gateSurge: _, ...rest } = this.state;
    this.state = { ...rest, dir: 'b' };
    this.evaluation = this.evaluate();
    return [{ type: 'mode', dir: 'b' }];
  }

  /** 관문 실패 뒤 다시 도전 (관문 앞이 아니면 아무것도 안 함) */
  retryGate(world: World): ExpeditionEvent[] {
    if (this.gateReady === null || this.gate) return [];
    this.state = { ...this.state, depth: this.gateReady, kills: 0 };
    return this.startGate(world);
  }

  /** 그 깊이를 기록 구간 질주로 지나가는지 (질주가 켜져 있고 출정 시작 때 기록보다 얕음) */
  marching(depth = this.state.depth): boolean {
    return this.march && depth < this.marchDepth;
  }

  /** 깊이 하나를 넘는 데 필요한 처치 수 (질주 중이면 march.kills배) */
  killsNeeded(depth = this.state.depth): number {
    return Math.ceil(this.file.depth.killsPerDepth * (this.marching(depth) ? this.file.march.kills : 1));
  }

  /** 질주 중 관문을 싸우지 않고 지나갈 수 있는지: 결투 형태 이론 DPS × 효율로 제한 시간 × gateMargin 안에 잡힘 */
  private canPassGate(depth: number): boolean {
    if (!this.marching(depth)) return false;
    const dps = this.evaluateIn('a').scenarios.find((s) => s.scenario.id === 'single')!.rotation.dps * this.file.pacing.singleEfficiency;
    return gateFightSeconds(this.file, depth, dps) <= gateTimeLimit(this.file, this.tree) * this.file.march.gateMargin;
  }

  /** 새 깊이로 (축척이 바뀌면 이벤트, 평가 다시) */
  private enterDepth(world: World, depth: number): ExpeditionEvent[] {
    const record = depth > this.state.maxDepth;
    this.state = { ...this.state, depth, kills: 0, maxDepth: Math.max(this.state.maxDepth, depth) };
    const events: ExpeditionEvent[] = [{ type: 'depth', depth, record }];
    const scale = this.scale();
    if (scale.id !== this.lastScale) {
      this.lastScale = scale.id;
      this.evaluation = this.evaluate();
      world.enemyDamageScale = scale.damageScale;
      world.mobAttackerCap = scale.pack.attackers;
      events.push({ type: 'scale', scale });
    }
    if (isGateDepth(this.file, depth)) {
      // 기록 구간 질주: 확실히 이기는 관문은 싸우지 않고 지나감 (보상 기는 받고 전리품은 없음)
      if (this.canPassGate(depth)) {
        const ki = gateKi(this.file, depth, false) * treeKiMult(this.file, this.tree);
        this.state = { ...this.state, ki: this.state.ki + ki, bossSoul: (this.state.bossSoul ?? 0) + bossCore(this.file, depth) };
        events.push({ type: 'gateClear', depth, time: 0, ki, trophy: false, trophies: this.state.trophies ?? 0, auto: true });
        events.push(...this.enterDepth(world, depth + 1));
        return events;
      }
      events.push(...this.startGate(world));
    }
    return events;
  }

  /** world.update 뒤에 부름 */
  update(world: World, dt: number): ExpeditionEvent[] {
    const events: ExpeditionEvent[] = [];
    this.state = { ...this.state, time: this.state.time + dt };
    // 쓰러짐: 직전 관문 다음 깊이에서 다시 (구매 유지)
    if (world.player.dead) {
      const back = checkpointDepth(this.file, this.state.depth);
      // 무결성 하나와 가진 기 일부를 잃음 (0이면 출정 강제 종료)
      this.integrity = Math.max(0, this.integrity - 1);
      const kiLost = this.state.ki * this.file.integrity.kiLoss;
      this.state = { ...this.state, ki: this.state.ki - kiLost };
      for (const e of world.enemies) e.alive = false;
      world.drainKills();
      world.resetPlayerHealth();
      this.gate = null;
      this.gateReady = null;
      this.nextPackAt = null;
      this.combo = 0;
      events.push(...this.endGateMode());
      events.push({ type: 'down', depth: back, kiLost, integrity: this.integrity });
      if (this.integrity <= 0) {
        events.push({ type: 'breach', depth: this.state.depth });
        return events;
      }
      events.push(...this.enterDepth(world, back));
      if (!this.gate) this.spawnPack(world);
      return events;
    }
    const kills = world.drainKills();
    if (this.gate) {
      // 관문(결투) 동안 연속 처치는 멈춤
      this.comboUntil += dt;
      const boss = world.enemies.find((e) => e.alive && e.id === this.gate!.bossId);
      if (!boss) {
        // 관문 통과: 보상 기, 다음 깊이 (보스가 부른 포탑·장판은 함께 사라짐). 결투 형태로 빨리 잡으면 결투 전리품
        world.dismissEnemy(this.gate.bossId);
        const time = this.state.time - this.gate.start;
        const trophy = earnsTrophy(this.file, this.state.dir, time, this.tree);
        const ki = gateKi(this.file, this.gate.depth, trophy) * treeKiMult(this.file, this.tree);
        const wasFinal = !!this.gate.final;
        // 보스 코어: 그 보스의 난이도(깊이, 최종 방화벽은 체력 배율)만큼. 최종 방화벽은 실패 때 받은 몫을 뺌
        const core = bossCore(this.file, this.gate.depth, wasFinal) * (wasFinal ? 1 - this.finalPaid : 1);
        if (wasFinal) this.finalPaid = 0;
        // 보스 처치 회복: 잃은 체력의 일부
        world.healMissing(this.file.gate.clearHeal ?? 0);
        this.state = { ...this.state, ki: this.state.ki + ki, trophies: (this.state.trophies ?? 0) + (trophy ? 1 : 0), bossSoul: (this.state.bossSoul ?? 0) + core };
        const unlock = wasFinal ? finalGate(this.file, this.gate.depth)?.unlock : undefined;
        let restored = 0;
        if (wasFinal) {
          this.state = withFinalCleared(this.file, this.state, this.gate.depth);
          // 특별 보스 보상: 보스 코어 묶음, 이번 다이브의 무결성 회복
          this.state = { ...this.state, bossSoul: (this.state.bossSoul ?? 0) + finalRewardSoul(this.file, this.gate.depth) };
          restored = Math.min(finalGate(this.file, this.gate.depth)?.reward?.integrity ?? 0, this.integrityMax - this.integrity);
          this.integrity += restored;
        }
        events.push({ type: 'gateClear', depth: this.gate.depth, time, ki, trophy, trophies: this.state.trophies ?? 0, ...(wasFinal ? { final: true } : {}), ...(unlock ? { unlock } : {}), ...(restored > 0 ? { restored } : {}) });
        events.push(...this.endGateMode());
        // 최종 방화벽: 아직 넘은 적 없는 스킬이면 관문 보스 바로 뒤에 이어서 (깊이는 그대로)
        const gateDepth = this.gate.depth;
        this.gate = null;
        if (wasFinal) this.finalPending = null;
        else if (finalGateDue(this.file, gateDepth, this.recordDepth, this.state)) {
          this.finalPending = gateDepth;
          events.push(...this.startGate(world));
          return events;
        }
        events.push(...this.enterDepth(world, this.state.depth + 1));
        if (!this.gate) this.spawnPack(world);
        return events;
      }
      // 그로기: 대표기를 맞지 않고 넘기면 보스가 잠깐 기절하고 더 아프게 맞음 (실력으로 넘는 벽)
      for (const r of world.drainAttackResults()) {
        const gr = this.file.gate.groggy;
        // 단계 전환을 기다리는 중이면 기절하지 않고 바로 다음 단계로
        if (r.enemyId !== boss.id || !r.dodged || gr.seconds <= 0 || boss.phaseWait) continue;
        boss.stunnedUntil = world.time + gr.seconds;
        boss.damageTaken = gr.damageTaken;
        this.gate.groggyUntil = world.time + gr.seconds;
        events.push({ type: 'groggy', depth: this.gate.depth, seconds: gr.seconds, damageTaken: gr.damageTaken });
      }
      if (this.gate.groggyUntil !== undefined && world.time >= this.gate.groggyUntil) this.endGroggy(boss);
      // 체력 단계: 넘은 단계마다 빨라지고 커지고 공격이 잦아짐 (단계 전용 공격이 열림)
      const phases = gatePhases(this.file, this.gate.depth, !!this.gate.final);
      const due = () => this.gate!.phase < phases.length && boss.hp <= phases[this.gate!.phase]!.at * boss.maxHp * (1 + 1e-9);
      // 하던 패턴은 끊지 않음: 이어지는 발까지 끝나고, 남은 위험 지대가 사라진 뒤에(오래 남는 것은 hazardWait초까지만) 넘어감
      const waiting = due() && (world.patternBusy(boss, false) || (world.patternBusy(boss, true) && (this.gate.hazardWaited ?? 0) < this.file.gate.phaseLock.hazardWait));
      boss.phaseWait = waiting;
      if (waiting) {
        if (!world.patternBusy(boss, false)) this.gate.hazardWaited = (this.gate.hazardWaited ?? 0) + dt;
        // 기다리는 동안은 때려도 소용없으므로 제한 시간도 멈춤
        this.gate.start += dt;
        this.gate.deadline += dt;
      } else if (boss.sequence) {
        // 단계 전환 패턴이 이어지는 동안은 무적(World.invulnerable)이고 제한 시간도 멈춤
        this.gate.start += dt;
        this.gate.deadline += dt;
      }
      while (!waiting && due()) {
        delete this.gate.hazardWaited;
        const ph = phases[this.gate.phase]!;
        boss.speedScale = ph.speedScale * (this.file.gate.speedScale ?? 1) * (this.gate.affixSpeed ?? 1);
        boss.sizeScale = this.gate.baseSize * ph.sizeScale;
        boss.attackRate = gateAttackRate(this.file, this.gate.depth) * ((this.gate.final ? finalGate(this.file, this.gate.depth)?.attackRate : undefined) ?? 1) * ph.attackRate * (this.gate.affixRate ?? 1);
        this.gate.phase++;
        boss.phase = this.gate.phase;
        // 단계 잠금: 잠깐 무적으로 재구성하며 큰 공격을 예고, 다음 단계 경계에서 다시 잠김
        const lock = this.file.gate.phaseLock;
        boss.hpFloor = this.gate.phase < phases.length ? phases[this.gate.phase]!.at * boss.maxHp : undefined;
        // 더 오래 남는 위험 지대는 걷어 냄 (대표기와 겹치지 않게)
        world.clearHazards(boss.id);
        // 단계 전환: 그 단계의 대표기로 시작해 여러 패턴이 이어짐 (보스마다 단계마다 다름), 정해 두지 않은 적이면 공통 폭주 일격
        const steps = transitionAttacks(boss.type, this.gate.phase);
        // 위장을 벗는 단계면 본모습을 드러내는 연출이 끝난 뒤에
        const mask = enemyTypes[boss.type]?.disguise;
        const reveal = mask?.untilPhase === this.gate.phase ? mask.reveal : null;
        if (reveal) boss.reveal = { start: world.time, breakAt: world.time + reveal.breakAt, until: world.time + reveal.seconds, masked: true };
        world.startSequence(boss, steps.length ? steps : [world.config.threat.specialAttacks[lock.attack]!], reveal?.seconds ?? 0);
        // 재구성하면 앞 단계의 그로기는 끝남
        this.endGroggy(boss);
        // 단계 회복 (최종 보스 데이터 phaseHeal): 잃은 체력의 일부를 돌려줌
        const phaseHeal = this.gate.final ? (finalGate(this.file, this.gate.depth)?.phaseHeal ?? 0) : 0;
        if (phaseHeal > 0) world.healMissing(phaseHeal);
        events.push({ type: 'gatePhase', depth: this.gate.depth, index: this.gate.phase, name: ph.name, steps: boss.sequence?.steps.length ?? 0 });
      }
      if (this.state.time >= this.gate.deadline) {
        // 관문 실패: 보스는 (소환물·장판과 함께) 물러나고 앞 깊이에서 계속
        // 최종 방화벽은 실패해도 깎은 체력 비율만큼 보스 코어 (이번 출정에 이미 받은 비율은 뺌)
        if (this.gate.final) {
          const done = Math.max(0, Math.min(1, 1 - boss.hp / boss.maxHp));
          if (done > this.finalPaid) {
            this.state = { ...this.state, bossSoul: (this.state.bossSoul ?? 0) + bossCore(this.file, this.gate.depth, true) * (done - this.finalPaid) };
            this.finalPaid = done;
          }
        }
        world.dismissEnemy(boss.id);
        events.push({ type: 'gateFail', depth: this.gate.depth });
        events.push(...this.endGateMode());
        this.gateReady = this.gate.depth;
        this.gate = null;
        this.state = { ...this.state, depth: this.gateReady - 1, kills: 0 };
        this.spawnPack(world);
      }
      return events;
    }
    // 잡몹 처치: 기, 처치 수 (관문 앞에서 기를 모으는 중이면 처치 수는 세지 않음)
    const depth = this.state.depth;
    const combo = this.state.dir ? this.file.directions[this.state.dir].combo : undefined;
    // 연속 처치: window초 안에 다음 처치가 없으면 끊김
    if (combo && this.combo > 0 && this.state.time > this.comboUntil) {
      events.push({ type: 'comboBreak', combo: this.combo });
      this.combo = 0;
    }
    const el = this.file.elites;
    for (const k of kills) {
      const weight = k.elite ? el.killWeight : 1;
      this.eliteKills += weight;
      if (combo) {
        const wasMax = comboKiMult(this.file, this.state.dir, this.combo) >= 1 + combo.max;
        this.combo++;
        this.comboUntil = this.state.time + combo.window;
        const mult = comboKiMult(this.file, this.state.dir, this.combo);
        if (!wasMax && mult >= 1 + combo.max) events.push({ type: 'comboMax', combo: this.combo, mult });
      }
      // 질주 중에는 처치 수가 적은 만큼 처치 하나의 기가 커짐 (깊이 하나의 기는 그대로)
      const march = this.marching(depth) && this.gateReady === null ? 1 / this.file.march.kills : 1;
      const ki = kiPerKill(this.file, depth) * comboKiMult(this.file, this.state.dir, this.combo) * (k.elite ? el.killWeight * el.kiMult : 1) * treeKiMult(this.file, this.tree) * march;
      this.state = { ...this.state, ki: this.state.ki + ki, kills: this.gateReady === null ? this.state.kills + weight : this.state.kills };
      events.push({ type: 'kill', enemyId: k.enemyId, ki, x: k.x, y: k.y, combo: this.combo, elite: !!k.elite, weight });
    }
    if (this.hold && this.state.kills >= this.killsNeeded(depth)) this.state = { ...this.state, kills: 0 };
    if (this.gateReady === null && this.state.kills >= this.killsNeeded(depth)) {
      events.push(...this.enterDepth(world, depth + 1));
      if (this.gate) return events;
    }
    // 정예 무리: 가중 처치 everyKills마다, 앞 정예가 모두 쓰러졌으면 (관문 앞에서 기를 모으는 중에도)
    const fightDepth = this.gateReady !== null ? this.gateReady - 1 : this.state.depth;
    if (fightDepth >= el.fromDepth && this.eliteKills >= el.everyKills && !world.aliveEnemies().some((e) => e.elite)) {
      this.eliteKills = 0;
      events.push(...this.spawnElites(world));
    }
    // 줄어들면 delay초 뒤 새 무리
    const pack = this.scale().pack;
    if (world.aliveEnemies().length < pack.refillBelow) {
      this.nextPackAt ??= this.state.time + pack.delay;
      if (this.state.time >= this.nextPackAt) {
        this.nextPackAt = null;
        this.spawnPack(world);
      }
    }
    return events;
  }

  // ── 구매 ──

  /** 형태 단계·마일스톤 이벤트를 만들며 상태를 바꿈 */
  private applyPurchase(lineId: string, next: ExpeditionState): ExpeditionEvent[] {
    const line = lineById(this.file, lineId);
    const before = this.state;
    this.state = next;
    const events: ExpeditionEvent[] = [];
    const n0 = count(before, lineId);
    const n1 = count(next, lineId);
    if (milestonesReached(line, n1) > milestonesReached(line, n0)) events.push({ type: 'milestone', lineId, count: n1, label: line.name });
    if (line.form) {
      const s0 = formStep(this.file, before, this.tree, line.form);
      const s1 = formStep(this.file, next, this.tree, line.form);
      // 한 번에 여러 단계를 넘으면 단계마다 (변이 단계 포함)
      for (let st = s0 + 1; st <= s1; st++) events.push({ type: 'form', step: st, name: stepDef(this.file, st).name, dir: line.form });
    }
    this.evaluation = this.evaluate();
    return events;
  }

  /** 한 개 삼 (못 사면 빈 목록) */
  buy(lineId: string): ExpeditionEvent[] {
    const next = buy(this.file, this.state, this.tree, lineId);
    return next ? this.applyPurchase(lineId, next) : [];
  }

  /** 살 수 있는 만큼 삼 */
  buyMax(lineId: string): ExpeditionEvent[] {
    const { state, bought } = buyMax(this.file, this.state, this.tree, lineId);
    return bought > 0 ? this.applyPurchase(lineId, state) : [];
  }

  /**
   * 자동 구매 (자동화 해금): 다음 마일스톤(진화 라인은 다음 단계)까지 남은 개수가 가장 적은 라인부터 한 개씩, 살 수 있는 동안
   */
  autoBuy(): ExpeditionEvent[] {
    const events: ExpeditionEvent[] = [];
    for (let guard = 0; guard < 200; guard++) {
      const options = this.file.lines
        .map((l) => ({ l, left: (nextMilestone(this.file, l, count(this.state, l.id)) ?? Infinity) - count(this.state, l.id) }))
        .filter(({ l }) => buy(this.file, this.state, this.tree, l.id) !== null)
        .sort((a, b) => a.left - b.left);
      const pick = options[0];
      if (!pick) break;
      events.push(...this.buy(pick.l.id));
    }
    return events;
  }

  /**
   * 그 라인을 한 개 더 샀을 때의 평가 (기와 상관없이, 최대·잠김이면 null), 그 형태(dir)로.
   * 화면이 구매 카드에 '다음 한 개의 DPS 변화'를 보여 줄 때 씀 (구매가 바뀔 때만 부름)
   */
  previewBuy(lineId: string, dir: Dir | null = this.state.dir): Evaluation | null {
    const next = buy(this.file, { ...this.state, ki: Infinity }, this.tree, lineId);
    return next ? this.evaluateAs({ ...next, dir }) : null;
  }

  /** 지금 상태를 그 형태로 평가 (관문 기세는 빼고): 화면이 형태마다 DPS를 비교할 때 */
  evaluateIn(dir: Dir): Evaluation {
    return this.evaluateAs({ ...this.state, dir });
  }

  private evaluateAs(state: ExpeditionState): Evaluation {
    const { gateSurge: _, ...rest } = state;
    return evaluateExpedition(this.data, this.file, this.ladders, rest, this.tree, this.soulEarned);
  }

  /** 디버그: 상태를 직접 바꾼 뒤 평가를 다시 함 */
  refresh(): void {
    this.evaluation = this.evaluate();
    this.lastScale = this.scale().id;
  }

  /**
   * 장면 바로가기 (core/expedition/spots.ts): 정해진 출정 상태로 바로 시작. start를 부른 뒤에 부름.
   * final이면 그 깊이의 최종 방화벽부터, phase(0부터)면 보스의 그 체력 단계부터 (그만큼 제한 시간도 지난 것으로)
   */
  startSpot(world: World, state: ExpeditionState, final = false, phase = 0): ExpeditionEvent[] {
    for (const e of world.enemies) e.alive = false;
    world.drainKills();
    world.clearThreats();
    const { gateSurge: _, ...rest } = state;
    this.state = { ...rest, dir: 'b', kills: 0 };
    this.gate = null;
    this.gateReady = null;
    this.nextPackAt = null;
    this.finalPending = final ? state.depth : null;
    // 관문에는 앞 구간에서 쌓은 연속 처치를 들고 들어감 (소탕 기세 최대)
    const combo = this.file.directions.b.combo;
    this.combo = combo && isGateDepth(this.file, state.depth) ? Math.ceil(combo.gateMax / combo.gatePerKill) : 0;
    this.comboUntil = this.state.time + (combo?.window ?? 0);
    this.refresh();
    const scale = this.scale();
    world.enemyDamageScale = scale.damageScale;
    world.mobAttackerCap = scale.pack.attackers;
    const events: ExpeditionEvent[] = [{ type: 'depth', depth: state.depth, record: false }, { type: 'scale', scale }];
    this.hold = !isGateDepth(this.file, state.depth);
    if (this.hold) {
      this.spawnPack(world);
      return events;
    }
    events.push(...this.startGate(world));
    const phases = gatePhases(this.file, state.depth, final);
    const gate = this.gate as Expedition['gate'];
    const boss = world.enemies.find((e) => e.alive && e.id === gate?.bossId);
    if (phase > 0 && phase <= phases.length && gate && boss) {
      // 앞 단계 경계에 막 닿은 상태로: 다음 update가 단계 전환(무적·대표기·배율)을 그대로 처리
      const at = phases[phase - 1]!.at;
      const spent = (gate.deadline - gate.start) * (1 - at);
      world.clearThreats();
      boss.hp = at * boss.maxHp;
      gate.phase = phase - 1;
      gate.start -= spent;
      gate.deadline -= spent;
    }
    return events;
  }

  /** 디버그: 그 깊이로 바로 감 (적을 새로 배치, 관문 깊이면 보스) */
  jumpTo(world: World, depth: number): ExpeditionEvent[] {
    for (const e of world.enemies) e.alive = false;
    world.drainKills();
    this.gate = null;
    this.gateReady = null;
    this.nextPackAt = null;
    const events = this.endGateMode();
    events.push(...this.enterDepth(world, Math.max(1, Math.floor(depth))));
    if (!this.gate) this.spawnPack(world);
    return events;
  }

  /** 연속 처치가 끊기기까지 남은 시간 (끊겼거나 소탕 형태가 아니면 0) */
  comboLeft(): number {
    return this.combo > 0 ? Math.max(0, this.comboUntil - this.state.time) : 0;
  }

  /** 관문 남은 시간 (관문이 아니면 null) */
  gateTimeLeft(): number | null {
    return this.gate ? Math.max(0, this.gate.deadline - this.state.time) : null;
  }
}
