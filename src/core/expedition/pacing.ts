import type { Evaluation } from '../combat/evaluate';
import type { GameData } from '../data/gameData';
import { kernelOverrides } from '../meta/kernel';
import { automationActive, buyKernel, buyNode, effectiveFile, finishExpedition, graduate, graduateBlock, legacyOf, newMeta, nodeBlock, reboot, skillProgress, type MetaState } from '../meta/meta';
import { applyOverrides, MARCH_AUTOMATION } from './data';
import type { ExpeditionFile, LaddersFile, LineDef } from './data';
import {
  buy,
  buyBlock,
  comboGateMult,
  comboKiMult,
  costFor,
  count,
  gateTimeLimit,
  treeKiMult,
  earnsTrophy,
  gateKi,
  evaluateExpedition,
  formStep,
  gateFightSeconds,
  gateLockSeconds,
  isGateDepth,
  bossCore,
  finalGate,
  finalGateDue,
  finalRewardSoul,
  treeOverrides,
  withFinalCleared,
  kiPerKill,
  eliteKiFactor,
  milestonesReached,
  mobBaseHp,
  newExpedition,
  nextMilestone,
  scaleAt,
  type Dir,
  type ExpeditionState,
  type TreeLevels,
} from './state';

/**
 * 페이싱 시뮬레이션 (전투 없이 이론 DPS로 출정·귀환·검혼 트리를 되풀이, v2 수치 맞추기).
 * - 잡몹: 초당 처치 = killRate (싸우는 시간 + 처치마다 드는 틈). 처치마다 기 (정예 무리 몫은 eliteKiFactor 평균으로).
 * - 관문: 단일 이론 DPS × 효율로 제한 시간 안에 잡으면 통과, 못 잡으면 앞 깊이에서 기를 모으며 다시 도전.
 *   결투형은 제한 시간 × within 안에 잡으면 결투 전리품(관문 보상 기 × kiMult).
 * - 소탕형 연속 처치: 처치 간격(1 ÷ 초당 처치)이 window보다 짧으면 이어지고 길면 끊김. 기 보너스 × comboEfficiency(무리 리필 틈 등 실측 보정).
 * - 구매: 라인마다 '다음 한 개'와 '다음 마일스톤까지'의 DPS 증가(로그) ÷ 비용 중 큰 것으로 고름 (마일스톤을 내다봄).
 * - 귀환: 깊이 하나 또는 관문 앞에서 wallSeconds넘게 막히면 (벽).
 * 효율·처치 상한은 이론 가정값이라 자동 플레이 실측에 맞춥니다 (data/expedition.json pacing).
 */

export type MomentKind = 'form' | 'milestone' | 'gate' | 'scale';

export interface Moment {
  /** 출정 시작부터 초 */
  t: number;
  kind: MomentKind;
  label: string;
  /** 형태 단계(변이 포함)면 그 형태와 단계, 관문·축척이면 그 깊이 (처음 보는 순간을 가리는 데) */
  dir?: Dir;
  step?: number;
  depth?: number;
  /** 앞 출정들에서 보지 못한 순간 (더 높은 형태 단계, 기록보다 깊은 관문·축척). simulateCampaign이 채움 */
  novel?: boolean;
}

export interface RunTrace {
  run: number;
  time: number;
  maxDepth: number;
  soul: number;
  /** 형태마다 끝날 때 진화 단계 (a 결투, b 소탕) */
  formSteps: Record<Dir, number>;
  moments: Moment[];
  /** 깊이에 처음 닿은 시각 (인덱스 = 깊이) */
  depthAt: number[];
  /** 끝날 때 주력 스킬 피해 비중 (군집) */
  mainShare: number;
  /** 시간 나눔 (초): 잡몹 구간(기록 안쪽 반복 구간 repeat / 처음 가는 구간 sweep), 관문 앞에서 기 모으기 farm, 관문 gate */
  split: { repeat: number; sweep: number; farm: number; gate: number };
}

export interface PacingOptions {
  skillId?: string;
  /** 깊이 하나·관문 앞에서 이만큼 막히면 귀환 (초) */
  wallSeconds?: number;
  /** 한 출정의 최대 시간 (초) */
  maxRunSeconds?: number;
  /** 시뮬레이션 한 걸음 (초) */
  step?: number;
  /** 보정용: 관문에 도전할 때·새 깊이에 들어갈 때의 출정 상태를 받음 (자동 플레이 실측을 같은 세팅으로 재기 위해) */
  observe?: (kind: 'gate' | 'depth', state: ExpeditionState, tree: TreeLevels, soulEarned: number, final?: boolean) => void;
  /** 이 깊이에 닿으면 출정을 끝냄 (오프라인 빨리 감기: 기록 구간만 돎) */
  stopDepth?: number;
  /** 고를 양자택일 노드 (검혼이 되면 먼저 삼). 없으면 프로토콜 없이 (기준값) */
  choices?: string[];
}

const DEFAULTS = { wallSeconds: 90, maxRunSeconds: 3600, step: 1 };
/** 구매 가치에서 관문(결투 형태) 쪽 비중: 평소, 관문에 막혀 기를 모으는 중 */
const GATE_WEIGHT = { normal: 0.5, blocked: 0.8 };

/** 무리 평균 체력 배율 (가중치) */
function avgHpScale(file: ExpeditionFile, depth: number): number {
  const mobs = scaleAt(file, depth).mobs;
  const w = mobs.reduce((a, m) => a + m.weight, 0);
  return mobs.reduce((a, m) => a + m.hpScale * m.weight, 0) / w;
}

/**
 * 잡몹 초당 처치 (모델): 한 마리에 드는 시간 = 싸우는 시간(평균 체력 ÷ (소탕 이론 DPS(pacing.sweepScenario, 무리) × crowdEfficiency)) + 처치마다 드는 틈(무리가 다가오고 다음 대상으로 옮기는 시간, 1 ÷ (killCap × 무리 크기 비율)).
 * 2026-12-07 무리를 키운 뒤 자동 플레이 실측에 맞춤 (min(싸움, 상한) 모델은 느린 구간을 과소·중간을 과대 예측해 바꿈). tests/pacingCalibration.test.ts가 실측과 비교
 */
export function killRate(file: ExpeditionFile, crowdDps: number, depth: number): number {
  const eff = file.pacing;
  const hp = mobBaseHp(file, depth) * avgHpScale(file, depth);
  const fight = hp / Math.max(1e-9, crowdDps * eff.crowdEfficiency);
  const gap = scaleAt(file, 1).pack.size / (eff.killCap * scaleAt(file, depth).pack.size);
  return 1 / (fight + gap);
}

function scenarioDps(ev: Evaluation, id: string): number {
  return ev.scenarios.find((s) => s.scenario.id === id)!.rotation.dps;
}

/** 그 상태로 그 깊이 관문 보스를 잡는 데 걸리는 이론 시간(초, 소탕 기세 빼고) */
export function gateSeconds(data: GameData, file: ExpeditionFile, ladders: LaddersFile, state: ExpeditionState, tree: TreeLevels, soulEarned: number): number {
  const ev = evaluateExpedition(data, file, ladders, { ...state, dir: 'a' }, tree, soulEarned);
  return gateFightSeconds(file, state.depth, scenarioDps(ev, 'single') * file.pacing.singleEfficiency, ev.ultimate?.damage ?? 0);
}

/**
 * 잡몹 구간의 소탕 DPS (pacing.sweepScenario). 처치 초기화 스킬(발도·천공 소탕 형태)은 한 방에 못 쓰러뜨리면 쿨타임을 기다림:
 * 대상 하나가 n = ceil(잡몹 체력 ÷ 한 방 피해)번 맞아야 쓰러지면 n번 중 n-1번은 쿨타임을 다 기다리고(그동안 평타) 한 번만 바로 이어 씀
 */
export function sweepDps(file: ExpeditionFile, ev: Evaluation, depth: number): number {
  const sc = ev.scenarios.find((s) => s.scenario.id === file.pacing.sweepScenario)!;
  // 스킬별 실측 보정 (pacing.skillSweep): 무리 속 실제 처치 속도가 공통 모델과 어긋나는 스킬
  const fit = (ev.mainSkillId && file.pacing.skillSweep?.[ev.mainSkillId]) || 1;
  const k = sc.killReset;
  if (!k) return sc.rotation.dps * fit;
  const hp = mobBaseHp(file, depth) * avgHpScale(file, depth);
  const n = Math.ceil(hp / Math.max(1e-9, k.primaryDamage));
  if (n <= 1) return sc.rotation.dps * fit;
  const wait = (n - 1) * Math.max(k.cooldown, k.castTime);
  return ((wait * k.noReset.dps + k.castTime * sc.rotation.dps) / (wait + k.castTime)) * fit;
}

/** 주력 스킬 피해 비중 (군집 로테이션) */
export function mainShare(ev: Evaluation): number {
  const r = ev.scenarios.find((s) => s.scenario.id === 'crowd')!.rotation;
  const main = r.usage.find((u) => u.skillId === ev.mainSkillId)?.dps ?? 0;
  return r.dps > 0 ? main / r.dps : 0;
}

/**
 * 구매 하나를 고름 (없으면 null): 다음 한 개, 다음 마일스톤(진화 라인은 다음 단계)까지 중 가치 ÷ 비용이 큰 라인.
 * 가치 = 잡몹 구간(소탕 형태 군집 DPS)과 관문(결투 형태 단일 DPS)의 로그 증가를 gateWeight로 섞음 (관문에 막혀 있으면 관문 쪽을 무겁게)
 */
function pickPurchase(data: GameData, file: ExpeditionFile, ladders: LaddersFile, state: ExpeditionState, tree: TreeLevels, soulEarned: number, base: { crowd: number; single: number }, gateWeight: number): string | null {
  let best: { id: string; score: number } | null = null;
  const value = (s: ExpeditionState) => {
    const crowd = sweepDps(file, evaluateExpedition(data, file, ladders, { ...s, dir: 'b' }, tree, soulEarned), s.depth);
    const single = scenarioDps(evaluateExpedition(data, file, ladders, { ...s, dir: 'a' }, tree, soulEarned), 'single');
    return (1 - gateWeight) * Math.log(Math.max(1e-9, crowd / base.crowd)) + gateWeight * Math.log(Math.max(1e-9, single / base.single));
  };
  for (const line of file.lines) {
    if (buyBlock(file, state, tree, line.id)) continue;
    // 한 개
    const one = buy(file, state, tree, line.id)!;
    const cost1 = state.ki - one.ki;
    let score = value(one) / Math.max(1, cost1);
    // 다음 마일스톤까지 (기가 모자라도 가치는 봄)
    const target = nextMilestone(file, line, count(state, line.id));
    if (target !== undefined) {
      const k = target - count(state, line.id);
      if (k > 1) {
        const ahead = { ...state, ki: Infinity, counts: { ...state.counts, [line.id]: target } };
        let cost = 0;
        for (let i = 0; i < k; i++) cost += costFor(file, line, count(state, line.id) + i, tree);
        score = Math.max(score, value(ahead) / Math.max(1, cost));
      }
    }
    if (!best || score > best.score) best = { id: line.id, score };
  }
  return best?.id ?? null;
}

function lineLabel(line: LineDef, n: number): string {
  return `${line.name} ${n}`;
}

/** 출정 한 번 */
export function simulateRun(data: GameData, rules: ExpeditionFile, ladders: LaddersFile, meta: MetaState, opts: PacingOptions = {}, run = 1): { state: ExpeditionState; trace: RunTrace } {
  const o = { ...DEFAULTS, ...opts };
  const skillId = o.skillId ?? meta.current;
  const prog = skillProgress(meta, skillId);
  const tree = prog.tree;
  // 켜 둔 특별 보스 보상 프로토콜
  const file = applyOverrides(rules, treeOverrides(rules, tree));
  const eff = file.pacing;
  const legacy = legacyOf(file, meta, skillId);
  let state = newExpedition(file, skillId, tree, prog.bestDepth, legacy);
  const moments: Moment[] = [];
  const depthAt: number[] = [];
  depthAt[state.depth] = 0;
  // 잡몹 구간은 소탕 형태(b, 군집 DPS), 관문은 결투 형태(a, 단일 DPS). state.dir은 잡몹 구간의 b로 둠
  const evalIn = (dir: Dir) => evaluateExpedition(data, file, ladders, { ...state, dir }, tree, prog.soulEarned);
  let ev = evalIn('b');
  let evGate = evalIn('a');
  let stuck = 0;
  let farmingGate: number | null = null;
  let combo = 0;
  const split = { repeat: 0, sweep: 0, farm: 0, gate: 0 };
  /** 출정을 시작할 때의 기록 (이보다 얕은 깊이는 반복 구간) */
  const bestAtStart = prog.bestDepth;
  /** 기록 구간 질주 (자동화): 기록보다 얕은 깊이는 처치 march.kills배, 확실히 이기는 관문은 싸우지 않고 지나감 */
  const marchOn = automationActive(meta, MARCH_AUTOMATION);
  const marchEnd = Math.max(bestAtStart, legacy.marchDepth ?? 0);
  const marching = (depth: number) => marchOn && depth < marchEnd;
  /**
   * 관문에 걸리는 시간: 결투 형태 단일 DPS (소탕 기세 포함). 극의를 열었으면 궁극기 한 번(대상 하나당 전투력 × burstSeconds)이 먼저 깎음
   * (궁극기 쿨타임이 관문 제한 시간보다 길어 관문마다 한 번)
   */
  /** 관문 보스를 잡아 최종 방화벽이 기다리는 중 (그 깊이의 다음 관문 싸움은 최종 방화벽) */
  let finalPending = false;
  /** 이번 출정에서 최종 방화벽 보스 코어를 이미 받은 비율 */
  let finalPaid = 0;
  const gateFight = (depth: number) => {
    const dps = scenarioDps(evGate, 'single') * eff.singleEfficiency * surgeOf(combo);
    return gateFightSeconds(file, depth, dps, evGate.ultimate?.damage ?? 0, finalPending, finalPending ? data.raw.ultimates.cooldown : 0);
  };
  /** 검혼 트리: 처치·관문 기 배율, 관문 제한 시간 */
  const kiTree = treeKiMult(file, tree);
  /** 제한 시간: 최종 방화벽은 자기 배율 (지금 싸우는 것이 최종 방화벽인지에 따라) */
  const limitNow = () => gateTimeLimit(file, tree, state.depth, finalPending);
  /** 소탕 기세 (연속 처치 보너스와 같은 실측 비율로) */
  const surgeOf = (n: number) => 1 + (comboGateMult(file, 'b', n) - 1) * eff.comboEfficiency;

  const purchaseAll = () => {
    for (let guard = 0; guard < 500; guard++) {
      const base = { crowd: sweepDps(file, ev, state.depth), single: scenarioDps(evGate, 'single') };
      const id = pickPurchase(data, file, ladders, state, tree, prog.soulEarned, base, farmingGate !== null ? GATE_WEIGHT.blocked : GATE_WEIGHT.normal);
      if (!id) return;
      const line = file.lines.find((l) => l.id === id)!;
      const beforeN = count(state, id);
      const beforeStep = line.form ? formStep(file, state, tree, line.form) : 0;
      state = buy(file, state, tree, id)!;
      const n = count(state, id);
      if (milestonesReached(line, n) > milestonesReached(line, beforeN)) moments.push({ t: state.time, kind: 'milestone', label: lineLabel(line, n) });
      if (line.form) {
        const step = formStep(file, state, tree, line.form);
        // 한 번에 여러 단계를 넘으면 단계마다 (변이 포함)
        for (let st = beforeStep + 1; st <= step; st++) moments.push({ t: state.time, kind: 'form', label: `${file.directions[line.form].name} ${st}`, dir: line.form, step: st });
      }
      ev = evalIn('b');
      evGate = evalIn('a');
    }
  };

  while (state.time < o.maxRunSeconds) {
    if (o.stopDepth !== undefined && state.depth >= o.stopDepth) break;
    purchaseAll();
    const d = farmingGate ?? state.depth;
    if (farmingGate === null && isGateDepth(file, state.depth)) {
      o.observe?.('gate', state, tree, prog.soulEarned, finalPending);
      // 관문: 결투 형태의 단일 DPS로 제한 시간 안에 잡는지 (들고 들어간 연속 처치만큼 소탕 기세)
      const fight = gateFight(state.depth);
      // 단계 전환 패턴 동안은 제한 시간이 멈추지만 실제 시간은 흐름
      const locks = gateLockSeconds(file, state.depth, finalPending);
      if (marching(state.depth) && fight <= limitNow() * file.march.gateMargin) {
        // 질주: 싸우지 않고 지나감 (보상 기, 전리품 없음)
        state = { ...state, ki: state.ki + gateKi(file, state.depth, false) * kiTree, depth: state.depth + 1, kills: 0, maxDepth: Math.max(state.maxDepth, state.depth + 1), bossSoul: (state.bossSoul ?? 0) + bossCore(file, state.depth) };
        depthAt[state.depth] ??= state.time;
        continue;
      }
      if (fight <= limitNow()) {
        const trophy = earnsTrophy(file, 'a', fight, tree);
        split.gate += fight + locks;
        const core = bossCore(file, state.depth, finalPending) * (finalPending ? 1 - finalPaid : 1);
        if (finalPending) finalPaid = 0;
        if (finalPending) state = withFinalCleared(file, state, state.depth);
        const reward = finalPending ? finalRewardSoul(file, state.depth) : 0;
        state = { ...state, time: state.time + fight + locks, ki: state.ki + gateKi(file, state.depth, trophy) * kiTree, trophies: (state.trophies ?? 0) + (trophy ? 1 : 0), bossSoul: (state.bossSoul ?? 0) + core + reward };
        moments.push({ t: state.time, kind: 'gate', label: `${finalPending ? finalGate(file, state.depth)!.label : `방화벽 ${state.depth}`}${trophy ? ' · 전리품' : ''}`, depth: state.depth });
        // 최종 방화벽: 아직 넘은 적 없으면 관문 보스 바로 뒤에 이어서 (깊이는 그대로)
        if (!finalPending && finalGateDue(file, state.depth, bestAtStart, state)) {
          finalPending = true;
          continue;
        }
        finalPending = false;
        const next = state.depth + 1;
        if (scaleAt(file, next).id !== scaleAt(file, state.depth).id) moments.push({ t: state.time, kind: 'scale', label: scaleAt(file, next).name, depth: next });
        state = { ...state, depth: next, kills: 0, maxDepth: Math.max(state.maxDepth, next) };
        depthAt[next] ??= state.time;
        stuck = 0;
        continue;
      }
      // 못 잡음: 제한 시간을 쓰고 앞 깊이에서 기를 모음
      split.gate += limitNow();
      state = { ...state, time: state.time + limitNow() };
      // 최종 방화벽은 실패해도 깎은 체력 비율만큼 보스 코어
      if (finalPending) {
        const done = Math.min(1, limitNow() / fight);
        if (done > finalPaid) {
          state = { ...state, bossSoul: (state.bossSoul ?? 0) + bossCore(file, state.depth, true) * (done - finalPaid) };
          finalPaid = done;
        }
      }
      farmingGate = state.depth - 1;
      stuck += limitNow();
      continue;
    }
    // 잡몹 한 걸음
    const rate = killRate(file, sweepDps(file, ev, d), d);
    const kills = rate * o.step;
    // 소탕 형태의 연속 처치: 처치 간격이 window보다 짧으면 이어짐 (이번 걸음 처치의 가운데 수로 배수)
    const comboDef = state.dir ? file.directions[state.dir].combo : undefined;
    let kiMult = 1;
    if (comboDef) {
      if (rate * comboDef.window >= 1) {
        kiMult = 1 + (comboKiMult(file, state.dir, combo + kills / 2) - 1) * eff.comboEfficiency;
        combo += kills;
      } else combo = 0;
    }
    // 질주 중에는 처치 수가 적은 만큼 처치 하나의 기가 커짐 (깊이 하나의 기는 그대로)
    const marchKi = farmingGate === null && marching(d) ? 1 / file.march.kills : 1;
    state = { ...state, time: state.time + o.step, ki: state.ki + kills * kiPerKill(file, d) * kiMult * eliteKiFactor(file, d) * kiTree * marchKi };
    if (farmingGate !== null) split.farm += o.step;
    else if (state.depth < marchEnd) split.repeat += o.step;
    else split.sweep += o.step;
    if (farmingGate !== null) {
      stuck += o.step;
      // 다시 도전할 만큼 세졌으면 관문으로
      const fight = gateFight(state.depth);
      if (fight <= limitNow()) {
        farmingGate = null;
        continue;
      }
    } else {
      state = { ...state, kills: state.kills + kills };
      if (state.kills >= file.depth.killsPerDepth * (marching(state.depth) ? file.march.kills : 1)) {
        const next = state.depth + 1;
        if (scaleAt(file, next).id !== scaleAt(file, state.depth).id) moments.push({ t: state.time, kind: 'scale', label: scaleAt(file, next).name, depth: next });
        state = { ...state, depth: next, kills: 0, maxDepth: Math.max(state.maxDepth, next) };
        depthAt[next] ??= state.time;
        stuck = 0;
        o.observe?.('depth', state, tree, prog.soulEarned);
      } else stuck += o.step;
    }
    if (stuck >= o.wallSeconds) break;
  }
  const tree2 = tree;
  return {
    state,
    trace: { run, time: state.time, maxDepth: state.maxDepth, soul: 0, formSteps: { a: formStep(file, state, tree2, 'a'), b: formStep(file, state, tree2, 'b') }, moments, depthAt, mainShare: mainShare(ev), split },
  };
}

/** 귀환 사이 검혼 쓰기 */
export function spendSoul(file: ExpeditionFile, meta: MetaState, skillId: string, choices: string[] = []): MetaState {
  let m = meta;
  // 각성 해금 → 소탕 각인(잡몹 구간, 출정의 대부분) → 결투 각인 → 지름길 → 싼 것부터
  const priority = ['form3', 'form4', 'sweep_engrave', 'duel_engrave', 'shortcut'];
  for (const id of priority) {
    if (!file.tree.some((n) => n.id === id)) continue;
    m = buyNode(file, m, skillId, id) ?? m;
  }
  // 양자택일 노드는 고른 것만, 해금·각인 다음에 (이미 켜져 있으면 그대로)
  for (const id of choices) if ((skillProgress(m, skillId).tree[id] ?? 0) === 0) m = buyNode(file, m, skillId, id) ?? m;
  for (let guard = 0; guard < 200; guard++) {
    const options = file.tree
      .filter((n) => !n.exclusive && !priority.includes(n.id) && nodeBlock(file, m, skillId, n.id) === null)
      .map((n) => ({ id: n.id, cost: n.cost.base * Math.pow(n.cost.growth, skillProgress(m, skillId).tree[n.id] ?? 0) }))
      .sort((a, b) => a.cost - b.cost);
    if (options.length === 0) break;
    m = buyNode(file, m, skillId, options[0]!.id)!;
  }
  return m;
}

/** 출정을 runs번 되풀이 (귀환마다 검혼을 씀) */
export function simulateCampaign(data: GameData, file: ExpeditionFile, ladders: LaddersFile, runs: number, opts: PacingOptions = {}): { traces: RunTrace[]; meta: MetaState } {
  let meta = newMeta(file);
  if (opts.skillId) meta = { ...meta, current: opts.skillId };
  const traces: RunTrace[] = [];
  // 처음 보는 순간: 앞 출정들에서 닿은 가장 높은 형태 단계(형태마다)와 가장 깊은 깊이를 넘는 것
  const best = { a: 0, b: 0, depth: 0 };
  for (let i = 1; i <= runs; i++) {
    const { state, trace } = simulateRun(data, file, ladders, meta, opts, i);
    const fin = finishExpedition(file, meta, state);
    meta = spendSoul(file, fin.meta, state.skillId, opts.choices);
    const moments = trace.moments.map((m) => ({
      ...m,
      // 관문을 넘으면 다음 깊이로 가므로, 최고 깊이와 같은 관문은 아직 넘은 적이 없는 보스
      novel: m.kind === 'form' ? (m.step ?? 0) > best[m.dir ?? 'a'] : m.kind === 'gate' ? (m.depth ?? 0) >= best.depth : m.kind === 'scale' ? (m.depth ?? 0) > best.depth : false,
    }));
    best.a = Math.max(best.a, trace.formSteps.a);
    best.b = Math.max(best.b, trace.formSteps.b);
    best.depth = Math.max(best.depth, trace.maxDepth);
    traces.push({ ...trace, moments, soul: fin.summary.soul });
  }
  return { traces, meta };
}

/** 계승 시뮬레이션 한 스킬의 결과 */
export interface LegacyTrace {
  skillId: string;
  /** 졸업까지 출정 수와 시간(초) */
  runs: number;
  time: number;
  graduated: boolean;
  /** 이 스킬을 시작할 때 가진 정수 수 */
  essences: number;
}

/**
 * 계승 (층 2) 시뮬레이션: order의 스킬을 차례로 졸업 조건(최고 깊이 + 극의 해금)까지 키우고 졸업한 뒤 다음 스킬로.
 * 스킬마다 maxRuns번 안에 졸업하지 못하면 거기서 멈춤
 */
export function simulateLegacy(data: GameData, file: ExpeditionFile, ladders: LaddersFile, order: string[], maxRuns = 30, opts: PacingOptions = {}): LegacyTrace[] {
  return runLegacy(data, file, ladders, order, maxRuns, opts, newMeta(file)).traces;
}

/** 계승 시뮬레이션을 주어진 영구 진행에서 시작 (이미 업로드한 스킬은 건너뜀) */
export function runLegacy(data: GameData, file: ExpeditionFile, ladders: LaddersFile, order: string[], maxRuns: number, opts: PacingOptions, start: MetaState): { traces: LegacyTrace[]; meta: MetaState } {
  let meta = start;
  const out: LegacyTrace[] = [];
  for (const id of order) {
    if (meta.graduated.includes(id)) continue;
    meta = { ...meta, current: id };
    const essences = meta.graduated.length;
    let time = 0;
    let runs = 0;
    while (runs < maxRuns && graduateBlock(file, meta, id) !== null) {
      const { state, trace } = simulateRun(data, file, ladders, meta, { ...opts, skillId: id }, runs + 1);
      const fin = finishExpedition(file, meta, state);
      meta = spendSoul(file, fin.meta, id);
      time += trace.time;
      runs++;
    }
    const g = graduate(file, meta, id);
    if (g) meta = g;
    out.push({ skillId: id, runs, time, graduated: !!g, essences });
    if (!g) break;
  }
  return { traces: out, meta };
}

/** 커널 시뮬레이션 한 바퀴의 결과 */
export interface LoopTrace {
  loop: number;
  /** 일곱 스킬을 모두 업로드하기까지 다이브 수와 시간(초) */
  dives: number;
  time: number;
  done: boolean;
  /** 이 바퀴 끝의 리부트로 받은 커널 포인트, 리부트 뒤 커널 트리 */
  points: number;
  tree: Record<string, number>;
}

/**
 * 커널 (층 3) 시뮬레이션: 일곱 스킬을 업로드 → 리부트 → 커널 포인트를 priority 순서로 씀(살 수 있는 것을 앞에서부터, 되풀이) → 다음 바퀴.
 * 커널 게이트는 잡은 것으로 봄. base는 원본 규칙 (바퀴마다 커널이 거는 바꿈을 적용한 사본으로 돌림)
 */
export function simulateKernel(data: GameData, base: ExpeditionFile, ladders: LaddersFile, loops: number, priority: string[], maxRuns = 30, opts: PacingOptions = {}): LoopTrace[] {
  let meta: MetaState = { ...newMeta(base), unlocks: [base.kernel.unlock] };
  const out: LoopTrace[] = [];
  for (let loop = 1; loop <= loops; loop++) {
    const file = effectiveFile(base, meta.challengesDone, null, kernelOverrides(base, meta.kernel));
    const r = runLegacy(data, file, ladders, base.mainSkills, maxRuns, opts, meta);
    meta = r.meta;
    const dives = r.traces.reduce((a, t) => a + t.runs, 0);
    const time = r.traces.reduce((a, t) => a + t.time, 0);
    const before = meta.kernel.points;
    const next = reboot(file, meta);
    if (!next) {
      out.push({ loop, dives, time, done: false, points: 0, tree: { ...meta.kernel.tree } });
      break;
    }
    meta = next;
    const points = meta.kernel.points - before;
    for (let guard = 0; guard < 200; guard++) {
      const id = priority.find((x) => buyKernel(base, meta, x) !== null);
      if (!id) break;
      meta = buyKernel(base, meta, id)!;
    }
    out.push({ loop, dives, time, done: true, points, tree: { ...meta.kernel.tree } });
  }
  return out;
}

/** 처음 보는 순간들 (앞 출정들에서 보지 못한 형태 단계·관문·축척) */
export function novelMoments(trace: RunTrace): Moment[] {
  return trace.moments.filter((m) => m.novel);
}

/** 큰 순간 사이 가장 긴 간격 (출정 시작부터 벽 직전까지, 초) */
export function longestGap(trace: RunTrace, kinds: MomentKind[] = ['form', 'milestone', 'gate', 'scale']): number {
  const ts = [0, ...trace.moments.filter((m) => kinds.includes(m.kind)).map((m) => m.t)].sort((a, b) => a - b);
  let gap = 0;
  for (let i = 1; i < ts.length; i++) gap = Math.max(gap, ts[i]! - ts[i - 1]!);
  return gap;
}
