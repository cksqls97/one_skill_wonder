import botsJson from '../../../data/bots.json';
import type { GameData } from '../../core/data/gameData';
import { legacyOf, skillProgress } from '../../core/meta/meta';
import type { LaddersFile } from '../../core/expedition/data';
import { spotTimeLimit, type SpotBuild } from '../../core/expedition/spots';
import { sandboxConfig } from './config';
import { SkillController } from './controller';
import { Expedition } from './expedition';
import { combatMovementInput, dodgeThreatInput } from './movement';
import { World, type PlayerInput } from './world';

/**
 * 사람 흉내 봇 (data/bots.json): 자동 회피(dodgeThreatInput)에 반응 지연·놓침·주의 한도·방향 흔들림을 입혀 보스와 구간의 난이도를 잼.
 * 다이브 화면과 같게 주력은 늘 자동 시전 (피하느라 참지 않음), 손 조작 보너스·커널 프로그램은 쓰지 않음
 */
export interface BotLevel {
  id: string;
  name: string;
  reaction: number;
  reactionSpread: number;
  missChance: number;
  attention: number;
  aimError: number;
  rollLapse: number;
  ultDelay: number;
}
interface BotsFile {
  rollLapseSeconds: number;
  aimHoldSeconds: number;
  levels: BotLevel[];
}
export const botsFile = botsJson as unknown as BotsFile;

const DT = 1 / 60;

/** 씨앗 난수 (mulberry32) */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** 사람 한 명: 무엇을 언제 알아챘는지 기억하고 이번 프레임의 이동을 정함 (구르기는 바로 씀) */
export class HumanPlayer {
  /** 예고·위험 지대마다 알아채는 시각 (못 알아채면 Infinity) */
  private readonly noticeAt = new Map<string, number>();
  private aimNoise = 0;
  private aimNoiseUntil = 0;
  private lapseUntil = 0;
  private rollWanted = false;

  constructor(
    private readonly level: BotLevel,
    private readonly rng: () => number,
  ) {}

  private gauss(): number {
    return Math.sqrt(-2 * Math.log(1 - this.rng())) * Math.cos(2 * Math.PI * this.rng());
  }

  private noticed(key: string, start: number, time: number): boolean {
    let at = this.noticeAt.get(key);
    if (at === undefined) {
      at = this.rng() < this.level.missChance ? Infinity : start + this.level.reaction * Math.exp(this.gauss() * this.level.reactionSpread);
      this.noticeAt.set(key, at);
    }
    return time >= at;
  }

  input(world: World, controller: SkillController): PlayerInput {
    const now = world.time;
    // 알아챈 것만, 곧 떨어지는 것부터 주의 한도만큼 (위험 지대는 이미 보이는 것이라 지금 닥친 것으로 침)
    const telegraphs = world.telegraphs.filter((t) => this.noticed(`t${t.id}`, t.start, now));
    const hazards = world.hazards.filter((h) => this.noticed(`h${h.id}`, h.start, now));
    const near = [...telegraphs.map((t) => ({ t, at: t.at })), ...hazards.map((h) => ({ h, at: now }))]
      // 지금 자리를 덮는 것을 먼저 의식함
      .map((x) => ({ ...x, on: 't' in x ? world.telegraphCovers(x.t, world.player.x, world.player.y) : world.hazardCovers(x.h, world.player.x, world.player.y, 0.3) }))
      .sort((a, b) => Number(b.on) - Number(a.on) || a.at - b.at)
      .slice(0, this.level.attention);
    // 월드를 그대로 보되 예고·위험 지대만 알아챈 것으로 바꾼 눈
    const seen = Object.create(world, {
      telegraphs: { value: near.flatMap((x) => ('t' in x ? [x.t] : [])) },
      hazards: { value: near.flatMap((x) => ('h' in x ? [x.h] : [])) },
    }) as World;
    if (now >= this.aimNoiseUntil) {
      this.aimNoise = (this.gauss() * this.level.aimError * Math.PI) / 180;
      this.aimNoiseUntil = now + botsFile.aimHoldSeconds;
    }
    let wanted = false;
    const roll = (angle: number): boolean => {
      wanted = true;
      // 구르려는 순간마다 한 번: 손이 늦음
      if (!this.rollWanted && this.rng() < this.level.rollLapse) this.lapseUntil = now + botsFile.rollLapseSeconds;
      this.rollWanted = true;
      return now >= this.lapseUntil && controller.dodge(world, angle + this.aimNoise);
    };
    const dodge = dodgeThreatInput(seen, roll);
    if (!wanted) this.rollWanted = false;
    const move = dodge ?? combatMovementInput(world, world.config.combatMovement);
    if (!dodge || (move.moveX === 0 && move.moveY === 0)) return move;
    const a = Math.atan2(move.moveY, move.moveX) + this.aimNoise;
    return { moveX: Math.cos(a), moveY: Math.sin(a) };
  }
}

export interface SpotResult {
  /** clear 보스를 잡음(잡몹 구간은 끝까지 버팀) · down 쓰러짐 · timeout 제한 시간 넘김 */
  result: 'clear' | 'down' | 'timeout';
  time: number;
  taken: number;
  /** 끝났을 때 보스 남은 체력 비율 (잡몹 구간은 0) */
  bossLeft: number;
  /** 넘긴 체력 단계 수 */
  phase: number;
  groggy: number;
  /** 공격마다: 이름, 떨어진 수, 맞은 수, 받은 피해 */
  attacks: Record<string, { name: string; used: number; hits: number; damage: number }>;
}

/**
 * 장면 하나를 봇 하나가 한 번 함 (보스는 결과가 날 때까지, 잡몹 구간은 정해진 시간).
 * phase: 보스의 그 체력 단계부터(0부터), onePhase: 그 단계만 (다음 단계로 넘어가면 clear)
 */
export function playSpot(data: GameData, ladders: LaddersFile, build: SpotBuild, level: BotLevel, seed: number, phase = 0, onePhase = false): SpotResult {
  const { def, file, meta, skillId } = build;
  const rng = seededRng(seed);
  const p = skillProgress(meta, skillId);
  const world = new World(sandboxConfig, sandboxConfig.modes[0]!.id);
  world.reseed(seed);
  const ex = new Expedition(data, file, ladders, skillId, p.tree, p.soulEarned, p.bestDepth, rng, legacyOf(file, meta, skillId));
  ex.start(world);
  ex.startSpot(world, build.state, !!def.final, phase);
  const c = new SkillController(data);
  const apply = () => {
    c.setEvaluation(ex.evaluation);
    world.setPlayerUtility(ex.evaluation.character.utility);
    world.setLifestealReference(ex.evaluation.combatPower);
  };
  apply();
  const boss = ex.gate ? world.enemies.find((e) => e.id === ex.gate!.bossId) : undefined;
  const human = new HumanPlayer(level, rng);
  const out: SpotResult = { result: 'timeout', time: 0, taken: 0, bossLeft: 0, phase: 0, groggy: 0, attacks: {} };
  const attack = (id: string, name: string) => (out.attacks[id] ??= { name, used: 0, hits: 0, damage: 0 });
  // 보스전은 출정이 제한 시간을 셈 (단계 전환 동안 멈춤): 실패하면 gateFail이 옴. 여기 한도는 끝나지 않는 경우를 막을 뿐
  const limit = spotTimeLimit(build) * (def.kind === 'gate' ? 4 : 1);
  let ultReady: number | null = null;
  while (out.time < limit) {
    const input = human.input(world, c);
    // 궁극기: 준비되고 조금 뒤에 (단계 전환 중에는 쓸 수 없음)
    if (ex.evaluation.ultimate && c.ultimateCooldownLeft(world) <= 0) {
      ultReady ??= world.time + level.ultDelay * (0.5 + rng());
      const target = boss?.alive ? boss : world.nearestEnemy(world.player.x, world.player.y);
      if (world.time >= ultReady && target && c.tryUltimate(world, Math.atan2(target.y - world.player.y, target.x - world.player.x))) ultReady = null;
    }
    c.tick(world, DT);
    c.autoCast(world, { steer: { x: input.moveX, y: input.moveY } });
    world.update(DT, input);
    const events = ex.update(world, DT);
    out.time += DT;
    for (const i of world.drainAttackImpacts()) attack(i.attack.id, i.attack.name).used++;
    for (const h of world.drainPlayerHits()) {
      const a = attack(h.attackId, sandboxConfig.threat.specialAttacks[h.attackId]?.name ?? h.attackId);
      a.hits++;
      a.damage += h.amount;
      out.taken += h.amount;
    }
    world.drainDamageEvents();
    world.drainImpacts();
    world.drainEnemyFx();
    let done = false;
    for (const e of events) {
      if (e.type === 'gatePhase') {
        out.phase = e.index;
        if (onePhase && e.index > phase) {
          out.result = 'clear';
          done = true;
        }
      }
      else if (e.type === 'groggy') out.groggy++;
      else if (e.type === 'mode') {
        c.resetUltimateCooldown();
        c.cancelUltimate(world);
        ultReady = null;
      } else if (e.type === 'down') {
        out.result = 'down';
        done = true;
      } else if (def.kind === 'gate' && e.type === 'gateClear') {
        out.result = 'clear';
        done = true;
      } else if (def.kind === 'gate' && e.type === 'gateFail') done = true;
      if (done) break;
    }
    if (done) break;
    if (ex.evaluation !== c.evaluation) apply();
    if (events.some((e) => e.type === 'mode')) c.capCooldowns(world.time);
  }
  if (def.kind !== 'gate' && out.result === 'timeout') out.result = 'clear';
  if (boss && out.result !== 'clear') out.bossLeft = Math.max(0, boss.hp / boss.maxHp);
  return out;
}
