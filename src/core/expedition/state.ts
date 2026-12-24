import { FUSION_HYBRID_TYPES } from '../combat/behaviors';
import { evaluate, type Evaluation } from '../combat/evaluate';
import type { GameData } from '../data/gameData';
import type { ModifierDef } from '../data/types';
import type { ModifierSource, SourcedModifier } from '../modifiers/pipeline';
import type { CurveDef, ExpeditionFile, FileOverride, FinalGateDef, FormStepDef, GateBossDef, GatePhaseDef, LadderDef, LaddersFile, LineDef, ScaleDef, TreeNodeDef } from './data';

/**
 * 출정 한 번의 상태와 규칙 (v2 층 0, Phaser 없음). 함수는 상태를 바꾸지 않고 새 상태를 돌려줍니다.
 * - 기로 구매 라인을 삼 (비용은 지수). 라인 안의 %는 더하고, 마일스톤 배수는 서로 곱함.
 * - 형태 라인 구매 수가 형태 사다리 단계를 정함. 1단계에 닿으면 방향(a/b)을 골라야 형태가 켜짐.
 * - 잠긴 형태 단계(검혼 트리로 해금)의 개수에서 형태 라인 구매가 멈춤 → 귀환할 이유.
 * 영구 진행(검혼 트리 레벨)은 tree로 받습니다 (그 스킬의 트리, core/meta).
 */

export type Dir = 'a' | 'b';
/** 검혼 트리 노드 레벨 (노드 ID → 레벨, 없으면 0) */
export type TreeLevels = Record<string, number>;

export interface ExpeditionState {
  /** 주력 스킬 */
  skillId: string;
  /**
   * 지금 형태: 잡몹 구간은 b(소탕), 관문은 a(결투)로 저절로 바뀜 (2026-12-07 자동 전환 구조, 출정 sim이 바꿈).
   * 시험 세팅·훈련장은 고정. null이면 형태 없음(디버그·옛 세팅)
   */
  dir: Dir | null;
  /** 라인별 구매 수 */
  counts: Record<string, number>;
  ki: number;
  /** 지금 깊이 (1부터) */
  depth: number;
  /** 이 깊이에서 처치한 수 */
  kills: number;
  /** 이번 출정에서 닿은 가장 깊은 깊이 (검혼 계산) */
  maxDepth: number;
  /** 출정 시간 (초) */
  time: number;
  /** 결투 전리품 수 (결투형: 관문을 빨리 잡을 때마다 하나, 그 관문 보상 기가 배수로) */
  trophies?: number;
  /** 이번 출정에서 모은 보스 코어 (귀환할 때 검혼에 더함, 소수) */
  bossSoul?: number;
  /** 소탕 기세 (소탕형: 관문에 들어갈 때의 연속 처치로 정해지는 그 관문 동안의 피해 배수, 관문이 아니면 없음) */
  gateSurge?: number;
  /** 계승 (영구, 출정을 시작할 때 정해짐): 가진 정수(졸업한 스킬 ID, 화면: 펌웨어), 계정 배수 */
  essences?: string[];
  accountMult?: number;
  /** 계정 해금: 출정을 시작할 때 가진 것 + 이번 출정에서 얻은 것 (로그아웃할 때 계정에 기록) */
  unlocks?: string[];
  /** 융합: 혼종 칸·이중 칸에 끼운 펌웨어와 버전 (출정을 시작할 때 영구 진행에서 정해짐, 융합 체험 훈련장은 직접) */
  fusion?: FusionLoadout;
  /** 커널: 리부트 횟수 (네트워크 변조 단계), 켜 둔 변종 형태 */
  shift?: number;
  variants?: Dir[];
}

/** 끼운 펌웨어 하나: 상대 스킬과 펌웨어 버전 */
export interface FusionPick {
  partner: string;
  version: number;
}

/** 혼종 칸들(slots)과 이중 칸(double, 이중 융합) */
export interface FusionLoadout {
  slots: FusionPick[];
  double?: FusionPick | null;
}

/** 혼종 하나의 몫 (다른 혼종과 나누기 전): min(cap, base × perVersion^(버전-1)) */
export function fusionShare(file: ExpeditionFile, version: number): number {
  const f = file.fusion;
  return Math.min(f.cap, f.base * Math.pow(f.perVersion, Math.max(0, version - 1)));
}

/** 펌웨어 버전: 그 스킬의 최고 깊이가 업로드 깊이 + versionEvery × (v-1) 이상이면 v (maxVersion까지) */
export function fusionVersion(file: ExpeditionFile, bestDepth: number): number {
  const f = file.fusion;
  return Math.max(1, Math.min(f.maxVersion, 1 + Math.floor((bestDepth - file.inheritance.depth) / f.versionEvery)));
}

/** 혼종이 맞히는 적 수 (버전마다 +targetsPerVersion) */
export function fusionTargets(file: ExpeditionFile, partner: string, version: number): number {
  const h = file.fusion.hybrids[partner];
  return h ? h.targets + file.fusion.targetsPerVersion * Math.max(0, version - 1) : 0;
}

/** 이 주력에서 실제로 켜지는 혼종과 몫 (주력과 같은 스킬·겹치는 펌웨어는 쉼, 몫 합이 cap을 넘으면 같은 비율로 줄임) */
export interface FusionShares {
  slots: { pick: FusionPick; share: number }[];
  /** 이중 융합: share = 주력 직접 피해 대비, chainRatio = 혼종 피해 대비 */
  double: { pick: FusionPick; share: number; chainRatio: number } | null;
  /** 혼종 몫 합 (주력 직접 피해 대비, cap 이하) */
  total: number;
}

export function fusionShares(file: ExpeditionFile, mainSkillId: string, loadout: FusionLoadout | undefined): FusionShares {
  const f = file.fusion;
  const seen = new Set<string>([mainSkillId]);
  const picks: FusionPick[] = [];
  // 상한이 0이면 융합 없음 (도전 출정 '맨몸')
  for (const p of f.cap > 0 ? (loadout?.slots ?? []) : []) {
    if (seen.has(p.partner) || !f.hybrids[p.partner]) continue;
    seen.add(p.partner);
    picks.push(p);
  }
  const d = loadout?.double;
  const double = d && picks.length > 0 && !seen.has(d.partner) && f.hybrids[d.partner] ? d : null;
  const raw = picks.map((p) => fusionShare(file, p.version));
  const sum = raw.reduce((a, b) => a + b, 0);
  const ratio = double ? f.double.ratio : 0;
  const total = sum * (1 + ratio);
  const k = total > f.cap ? f.cap / total : 1;
  return {
    slots: picks.map((pick, i) => ({ pick, share: raw[i]! * k })),
    double: double ? { pick: double, share: sum * k * ratio, chainRatio: ratio } : null,
    total: total * k,
  };
}

/** 융합 혼종 수정자 (출처 포함): 혼종 칸마다 그 혼종, 이중 칸은 fusion_chain */
export function fusionModifiers(file: ExpeditionFile, mainSkillId: string, loadout: FusionLoadout | undefined): SourcedModifier[] {
  const sh = fusionShares(file, mainSkillId, loadout);
  const out: SourcedModifier[] = [];
  for (const { pick, share } of sh.slots) {
    const h = file.fusion.hybrids[pick.partner]!;
    out.push({
      def: { kind: 'behavior', scope: 'skill', target: mainSkillId, behavior: h.behavior, params: { damageRatio: share, targets: fusionTargets(file, pick.partner, pick.version) } },
      source: { kind: 'essence', id: `fusion_${pick.partner}`, name: `${h.name} v${pick.version}` },
    });
  }
  if (sh.double) {
    const { pick, share, chainRatio } = sh.double;
    const h = file.fusion.hybrids[pick.partner]!;
    out.push({
      def: {
        kind: 'behavior',
        scope: 'skill',
        target: mainSkillId,
        behavior: 'fusion_chain',
        params: { damageRatio: share, chainRatio, partner: FUSION_HYBRID_TYPES.indexOf(h.behavior), targets: fusionTargets(file, pick.partner, pick.version) },
      },
      source: { kind: 'essence', id: `fusion_double_${pick.partner}`, name: `${file.fusion.double.name} · ${h.name} v${pick.version}` },
    });
  }
  return out;
}

/** 계승으로 얻은 것 (출정마다 newExpedition에 넘김) */
export interface Legacy {
  essences: string[];
  accountMult: number;
  /** 계정 해금 (커널 게이트 등) */
  unlocks?: string[];
  fusion?: FusionLoadout;
  /** 커널: 리부트 횟수(네트워크 변조), 역대 기록 구간의 끝(이 깊이 전까지 질주), 켜 둔 변종 형태 */
  shift?: number;
  marchDepth?: number;
  variants?: Dir[];
}

/** 지수 곡선의 n번째 값 */
export function curveValue(c: CurveDef, n: number): number {
  return c.base * Math.pow(c.growth, n);
}

/** 라인의 다음 구매 비용 (이미 count개를 샀을 때) */
export function lineCost(line: LineDef, count: number): number {
  return Math.ceil(curveValue(line.cost, count));
}

/** 수정자 대상의 '$main'을 주력 스킬로 */
export function bindMain(mods: ModifierDef[], skillId: string): ModifierDef[] {
  return mods.map((m) => (m.target === '$main' ? { ...m, target: skillId } : m));
}

/** 같은 수정자를 n번: 배수는 n제곱, 나머지는 n배 */
export function repeatModifier(m: ModifierDef, n: number): ModifierDef {
  if (m.kind === 'stat' && m.op === 'mult') return { ...m, value: Math.pow(m.value, n) };
  if (m.kind === 'behavior') return m;
  return { ...m, value: m.value * n };
}

/** 그 형태의 진화 라인 */
export function formLine(file: ExpeditionFile, dir: Dir): LineDef {
  return file.lines.find((l) => l.form === dir)!;
}

export function lineById(file: ExpeditionFile, lineId: string): LineDef {
  const line = file.lines.find((l) => l.id === lineId);
  if (!line) throw new Error(`알 수 없는 라인: ${lineId}`);
  return line;
}

/** 그 스킬에서 쓰는 라인 (스킬별 바꿈을 덮어씀: 이름·설명·한 개 효과·마일스톤 효과) */
export function skillLine(ladders: LaddersFile, skillId: string, line: LineDef): LineDef {
  const o = ladders.ladders.find((x) => x.skillId === skillId)?.lines?.[line.id];
  if (!o) return line;
  return {
    ...line,
    ...(o.name ? { name: o.name } : {}),
    ...(o.desc ? { desc: o.desc } : {}),
    ...(o.perBuy ? { perBuy: o.perBuy } : {}),
    ...(o.milestoneModifiers && line.milestones ? { milestones: { ...line.milestones, modifiers: o.milestoneModifiers } } : {}),
  };
}

export function ladderOf(ladders: LaddersFile, skillId: string): LadderDef {
  const l = ladders.ladders.find((x) => x.skillId === skillId);
  if (!l) throw new Error(`형태 사다리 없음: ${skillId}`);
  return l;
}

export function nodeLevel(tree: TreeLevels, id: string): number {
  return tree[id] ?? 0;
}

/** 형태 단계 정의 (마지막 정해진 단계 뒤는 변이 단계: mutation = k, 끝없이 이어짐) */
export function stepDef(file: ExpeditionFile, step: number): FormStepDef & { mutation?: number } {
  const steps = file.forms.steps;
  if (step <= steps.length) return steps[step - 1]!;
  const mu = file.forms.mutation;
  const k = step - steps.length;
  return { step, name: `${mu.name} ${k}`, count: steps[steps.length - 1]!.count + mu.every * k, mult: mu.mult, mutation: k };
}

/** 형태 단계가 열려 있음 (해금 노드가 없거나 샀음) */
export function stepUnlocked(step: FormStepDef, tree: TreeLevels): boolean {
  return !step.unlock || nodeLevel(tree, step.unlock) > 0;
}

/** 라인의 최대 구매 수. 형태 라인은 잠긴 첫 단계의 개수 - 1까지 (검혼으로 해금하면 풀림) */
export function lineMax(file: ExpeditionFile, line: LineDef, tree: TreeLevels): number | undefined {
  if (line.form) {
    const locked = file.forms.steps.find((s) => !stepUnlocked(s, tree));
    if (locked) return Math.min(locked.count - 1, line.maxCount ?? Infinity);
  }
  return line.maxCount;
}

export function count(state: ExpeditionState, lineId: string): number {
  return state.counts[lineId] ?? 0;
}

/** 그 형태(기본: 지금 형태)의 형태 단계 (0 = 기본 형태) */
export function formStep(file: ExpeditionFile, state: ExpeditionState, tree: TreeLevels, dir: Dir | null = state.dir): number {
  if (!dir) return 0;
  const n = count(state, formLine(file, dir).id);
  const steps = file.forms.steps;
  let step = 0;
  for (const s of steps) if (n >= s.count && stepUnlocked(s, tree)) step = s.step;
  // 정해진 단계를 모두 열었으면 그 뒤로 every개마다 변이 단계
  if (step === steps.length) step += Math.floor((n - steps[steps.length - 1]!.count) / file.forms.mutation.every);
  return step;
}

/** 검혼 트리의 처치·관문 기 배율 (기 흡수 같은 레벨 노드: 1 + Σ kiPercent × 레벨) */
export function treeKiMult(file: ExpeditionFile, tree: TreeLevels): number {
  return 1 + file.tree.reduce((a, n) => a + (n.kiPercent ?? 0) * nodeLevel(tree, n.id), 0);
}

/** 관문 제한 시간 (검혼 트리의 관문 집중: + Σ gateSeconds × 레벨) */
export function gateTimeLimit(file: ExpeditionFile, tree: TreeLevels, depth = 0, final = false): number {
  const scale = (final ? finalGate(file, depth)?.timeScale : undefined) ?? 1;
  return file.gate.timeLimit * scale + file.tree.reduce((a, n) => a + (n.gateSeconds ?? 0) * nodeLevel(tree, n.id), 0);
}

/** 무결성 최대치 (검혼 트리의 양자택일 노드가 늘리거나 줄임, 최소 1) */
export function integrityMax(file: ExpeditionFile, tree: TreeLevels): number {
  return Math.max(1, file.integrity.max + file.tree.reduce((a, n) => a + (n.integrity ?? 0) * nodeLevel(tree, n.id), 0));
}

/** 같은 양자택일 묶음의 노드들 (묶음이 없으면 빈 배열) */
export function exclusiveGroup(file: ExpeditionFile, node: TreeNodeDef): TreeNodeDef[] {
  return node.exclusive ? file.tree.filter((n) => n.exclusive === node.exclusive) : [];
}

/** 라인의 다음 구매 비용 (진화 라인은 검혼 트리의 진화 가속만큼 싸짐: ÷ (1 + Σ formDiscount × 레벨)) */
export function costFor(file: ExpeditionFile, line: LineDef, n: number, tree: TreeLevels): number {
  if (!line.form) return lineCost(line, n);
  const d = 1 + file.tree.reduce((a, x) => a + (x.formDiscount ?? 0) * nodeLevel(tree, x.id), 0);
  return Math.ceil(curveValue(line.cost, n) / d);
}

/** 살 수 없는 이유: max 최대 개수, locked 형태 단계가 잠김(검혼 트리), ki 기 부족 */
export type BuyBlock = 'max' | 'locked' | 'ki';

export function buyBlock(file: ExpeditionFile, state: ExpeditionState, tree: TreeLevels, lineId: string): BuyBlock | null {
  const line = lineById(file, lineId);
  const n = count(state, lineId);
  const max = lineMax(file, line, tree);
  if (max !== undefined && n >= max) return line.form && n < (line.maxCount ?? Infinity) ? 'locked' : 'max';
  if (state.ki < costFor(file, line, n, tree)) return 'ki';
  return null;
}

/** 한 개 삼 (살 수 없으면 null) */
export function buy(file: ExpeditionFile, state: ExpeditionState, tree: TreeLevels, lineId: string): ExpeditionState | null {
  if (buyBlock(file, state, tree, lineId)) return null;
  const n = count(state, lineId);
  return { ...state, ki: state.ki - costFor(file, lineById(file, lineId), n, tree), counts: { ...state.counts, [lineId]: n + 1 } };
}

/** 살 수 있는 만큼 삼 (산 개수와 새 상태) */
export function buyMax(file: ExpeditionFile, state: ExpeditionState, tree: TreeLevels, lineId: string): { state: ExpeditionState; bought: number } {
  let s = state;
  let bought = 0;
  for (;;) {
    const next = buy(file, s, tree, lineId);
    if (!next) break;
    s = next;
    bought++;
  }
  return { state: s, bought };
}


/** 지금 개수에서 닿은 마일스톤 수 */
export function milestonesReached(line: LineDef, n: number): number {
  return line.milestones ? line.milestones.counts.filter((c) => n >= c).length : 0;
}

/** 다음 마일스톤 개수 (없으면 undefined). 형태 라인은 다음 형태 단계 */
export function nextMilestone(file: ExpeditionFile, line: LineDef, n: number): number | undefined {
  if (line.form) {
    const next = file.forms.steps.find((s) => n < s.count)?.count;
    if (next !== undefined) return next;
    // 정해진 단계 뒤: 다음 변이 단계
    const last = file.forms.steps[file.forms.steps.length - 1]!.count;
    const every = file.forms.mutation.every;
    return last + every * (Math.floor((n - last) / every) + 1);
  }
  return line.milestones?.counts.find((c) => n < c);
}

// ── 깊이 ──

export function isGateDepth(file: ExpeditionFile, depth: number): boolean {
  return depth % file.gate.every === 0;
}

/** 그 깊이 관문 보스 뒤에 이어 나오는 최종 방화벽 (없으면 undefined) */
export function finalGate(file: ExpeditionFile, depth: number): FinalGateDef | undefined {
  return file.gate.finals?.find((x) => x.after === depth);
}

/**
 * 그 깊이의 관문 보스를 잡은 뒤 최종 방화벽이 이어 나오는지. 스킬 최종 방화벽은 그 스킬이 아직 넘지 못했을 때(recordDepth = 지난 출정까지 최고 깊이),
 * 계정 해금 보스(unlock)는 펌웨어가 requireGraduated개 이상이고 계정이 그 해금을 아직 얻지 못했을 때
 */
export function finalGateDue(file: ExpeditionFile, depth: number, recordDepth: number, state: Pick<ExpeditionState, 'essences' | 'unlocks'>): FinalGateDef | undefined {
  const fg = finalGate(file, depth);
  if (!fg) return undefined;
  if (fg.unlock) return (state.essences?.length ?? 0) >= (fg.requireGraduated ?? 0) && !(state.unlocks ?? []).includes(fg.unlock) ? fg : undefined;
  return recordDepth <= depth ? fg : undefined;
}

/** 최종 방화벽을 잡은 뒤의 출정 상태 (계정 해금 보스면 해금이 붙음) */
export function withFinalCleared(file: ExpeditionFile, state: ExpeditionState, depth: number): ExpeditionState {
  const u = finalGate(file, depth)?.unlock;
  return u && !(state.unlocks ?? []).includes(u) ? { ...state, unlocks: [...(state.unlocks ?? []), u] } : state;
}

/** 특별 보스 보상 가운데 보스 코어에 더하는 검혼 (그 깊이 검혼 가치 × reward.soul) */
export function finalRewardSoul(file: ExpeditionFile, depth: number): number {
  return (finalGate(file, depth)?.reward?.soul ?? 0) * soulFor(file, depth);
}

/** 트리에서 켜진 노드가 거는 출정 규칙 바꿈 (특별 보스 보상 프로토콜) */
export function treeOverrides(file: ExpeditionFile, tree: TreeLevels): FileOverride[] {
  return file.tree.flatMap((n) => (n.overrides && nodeLevel(tree, n.id) > 0 ? n.overrides : []));
}

/** 업로드에 필요한 최고 깊이: 계승 깊이와 업로드를 막는 최종 방화벽 너머 중 깊은 쪽 */
export function graduateDepth(file: ExpeditionFile): number {
  return Math.max(file.inheritance.depth, ...(file.gate.finals ?? []).filter((x) => x.upload).map((x) => x.after + 1));
}

/** 그 깊이의 축척 단계 */
export function scaleAt(file: ExpeditionFile, depth: number): ScaleDef {
  let s = file.scales[0]!;
  for (const x of file.scales) if (depth >= x.fromDepth) s = x;
  return s;
}

/** 그 깊이의 잡몹 기준 체력 (무리마다 hpScale을 곱함) */
export function mobBaseHp(file: ExpeditionFile, depth: number): number {
  return curveValue(file.depth.enemyHp, depth - 1);
}

/** 관문 보스 체력 (final이면 그 깊이의 최종 방화벽) */
export function gateBossHp(file: ExpeditionFile, depth: number, final = false): number {
  return mobBaseHp(file, depth) * file.gate.hpScale * bossCurve(file, depth) * ((final ? finalGate(file, depth)?.hpScale : undefined) ?? 1);
}

/** 보스 체력 곡선 (gate.curve): 관문 번호마다 정해진 배율, 목록보다 깊으면 마지막 값. 몇 번을 만나도 같음 */
export function bossCurve(file: ExpeditionFile, depth: number): number {
  const c = file.gate.curve;
  return c[Math.min(c.length, Math.max(1, Math.floor(depth / file.gate.every))) - 1] ?? 1;
}

/** 관문 보스의 기본 공격 빈도 배율: 관문 번호마다 +perGate, 최대 max (단계 배율에 곱함) */
export function gateAttackRate(file: ExpeditionFile, depth: number): number {
  const esc = file.gate.escalation;
  return (file.gate.attackRate ?? 1) * Math.min(esc.max, 1 + esc.perGate * Math.max(0, Math.floor(depth / file.gate.every) - 1));
}

/**
 * 관문 제한 시간에서 쓰는 시간 (이론): 단계 전환 동안은 무적이고 제한 시간도 멈추므로 빼고(gateLockSeconds), 단계 경계에서 체력이 잠겨 넘친 피해가 버려짐.
 * 궁극기 한 방(burst)은 관문 시작 때 쓰므로 첫 단계 경계까지만 깎음
 */
export function gateFightSeconds(file: ExpeditionFile, depth: number, dps: number, burst = 0, final = false, burstEvery = 0): number {
  const hp = gateBossHp(file, depth, final);
  const phases = gatePhases(file, depth, final);
  const firstCap = phases.length ? (1 - phases[0]!.at) * hp : hp;
  const left = Math.max(0, hp - Math.min(burst, firstCap));
  // 긴 싸움(최종 방화벽): 궁극기가 쿨타임마다 다시 돌아옴 (한 방은 단계 하나 몫까지만 깎는다고 봄)
  if (burst > 0 && burstEvery > 0) {
    const again = Math.min(burst, firstCap);
    // n번 더 쓴 뒤 끝나는 시각 = max(n번째 시각, 남은 체력 ÷ dps): 다음 궁극기 전에 끝나는 가장 작은 n
    for (let n = 0; n < 1000; n++) {
      const t = Math.max(n * burstEvery, (left - n * again) / dps);
      if (t <= (n + 1) * burstEvery) return Math.max(0, t);
    }
  }
  return left / dps;
}

/** 그 관문의 단계 전환 패턴에 걸리는 시간 합 (제한 시간에는 들어가지 않음) */
export function gateLockSeconds(file: ExpeditionFile, depth: number, final = false): number {
  return gatePhases(file, depth, final).length * file.gate.phaseLock.seconds;
}

/** 그 관문 보스의 체력 단계 (최종 방화벽은 자기 단계가 있으면 그것) */
export function gatePhases(file: ExpeditionFile, depth: number, final = false): GatePhaseDef[] {
  return (final ? finalGate(file, depth)?.phases : undefined) ?? file.gate.phases ?? [];
}

/** 관문 보스 (관문마다 차례로, 한 바퀴 뒤에 다시 만나면 gate.rematch의 다른 모습) */
export function gateBoss(file: ExpeditionFile, depth: number, final = false): GateBossDef {
  const fin = final ? finalGate(file, depth) : undefined;
  if (fin) return { ...fin.boss, name: fin.name };
  const i = Math.max(0, Math.floor(depth / file.gate.every) - 1);
  const n = file.gate.bosses.length;
  return (i >= n ? file.gate.rematch : undefined)?.[i % n] ?? file.gate.bosses[i % n]!;
}

/** 결투 전리품을 받는지 (결투형이고 관문을 제한 시간 × within 안에 잡음) */
export function earnsTrophy(file: ExpeditionFile, dir: Dir | null, clearTime: number, tree: TreeLevels = {}): boolean {
  const t = dir ? file.directions[dir].trophy : undefined;
  return !!t && clearTime <= trophySeconds(file, tree);
}

/** 결투 전리품 기준 시간: 기본 제한 시간 × (within + 검혼 트리의 trophyWithin 합) */
export function trophySeconds(file: ExpeditionFile, tree: TreeLevels = {}): number {
  const within = (file.directions.a.trophy?.within ?? 0) + file.tree.reduce((a, n) => a + (n.trophyWithin ?? 0) * nodeLevel(tree, n.id), 0);
  return file.gate.timeLimit * Math.min(1, within);
}

/** 연속 처치의 기 배수 (소탕형만, 아니면 1) */
export function comboKiMult(file: ExpeditionFile, dir: Dir | null, combo: number): number {
  const c = dir ? file.directions[dir].combo : undefined;
  return c ? 1 + Math.min(c.max, combo * c.perKill) : 1;
}

/** 관문 보상 기 (결투 전리품이면 × kiMult) */
export function gateKi(file: ExpeditionFile, depth: number, trophy: boolean): number {
  const t = trophy && file.directions.a.trophy ? file.directions.a.trophy : undefined;
  return curveValue(file.depth.ki, depth - 1) * file.gate.kiKills * (t ? t.kiMult : 1);
}

/** 처치 하나의 기 */
export function kiPerKill(file: ExpeditionFile, depth: number): number {
  return curveValue(file.depth.ki, depth - 1);
}

/**
 * 정예 무리로 늘어나는 잡몹 기 배율 (페이싱 시뮬레이션용 평균): 가중 처치 everyKills 가운데 정예 몫(정예 수 × killWeight)은 기가 kiMult배.
 * fromDepth 전에는 1
 */
export function eliteKiFactor(file: ExpeditionFile, depth: number): number {
  const el = file.elites;
  if (depth < el.fromDepth) return 1;
  const share = Math.min(1, (scaleAt(file, depth).pack.elites * el.killWeight) / el.everyKills);
  return 1 + share * (el.kiMult - 1);
}

/** 쓰러졌을 때 돌아가는 깊이 (직전 관문 다음, 없으면 1) */
export function checkpointDepth(file: ExpeditionFile, depth: number): number {
  return Math.floor((depth - 1) / file.gate.every) * file.gate.every + 1;
}

/** 귀환할 때 받는 검혼 (이번 출정 최고 깊이 기준) */
export function soulFor(file: ExpeditionFile, maxDepth: number, integrityLost = 0): number {
  const s = file.soul;
  if (maxDepth < s.minDepth) return 0;
  // 잃은 무결성 하나마다 soulLoss만큼 덜 받음 (2026-12-09: 벽에서 무리하게 버틸지 귀환할지의 결정)
  return Math.floor(s.base * Math.pow(s.growth, maxDepth - s.minDepth) * Math.max(0, 1 - file.integrity.soulLoss * integrityLost));
}

/** 기록을 넘지 못한 출정의 검혼 배율: 그 출정의 진행 시간(초)에 비례, 최대 1 (반복하면 시간만큼 계속 쌓임) */
export function repeatFactor(file: ExpeditionFile, seconds: number): number {
  return Math.min(1, Math.max(0, seconds) / file.soul.repeatSeconds);
}

/** 귀환할 때 실제로 받는 검혼: 지난 최고 기록(bestDepth)을 넘으면 그대로, 못 넘으면 진행 시간 비례 */
export function soulForDive(file: ExpeditionFile, maxDepth: number, integrityLost: number, bestDepth: number, seconds: number, bossSoul = 0): number {
  const full = soulFor(file, maxDepth, integrityLost);
  return (maxDepth > bestDepth ? full : Math.floor(full * repeatFactor(file, seconds))) + bossSoulFor(file, bossSoul, integrityLost);
}

/** 관문 보스 하나의 보스 코어: 그 깊이의 검혼 가치 × soul.bossCore (최종 방화벽은 난이도 = 체력 배율 ÷ 제한 시간 배율만큼 더). 걸린 시간과 무관 */
export function bossCore(file: ExpeditionFile, depth: number, final = false): number {
  const s = file.soul;
  if (depth < s.minDepth) return 0;
  const fin = final ? finalGate(file, depth) : undefined;
  return s.base * Math.pow(s.growth, depth - s.minDepth) * s.bossCore * (fin ? (fin.coreScale ?? fin.hpScale / (fin.timeScale ?? 1)) : 1);
}

/** 귀환할 때 받는 보스 코어 몫: 반복 출정 감소는 받지 않고 무결성 벌점은 받음 */
export function bossSoulFor(file: ExpeditionFile, bossSoul: number, integrityLost = 0): number {
  return Math.floor(bossSoul * Math.max(0, 1 - file.integrity.soulLoss * integrityLost));
}

/** 출정 시작 상태 (검혼 트리의 출발 노드: 시작 기, 지름길) */
export function newExpedition(file: ExpeditionFile, skillId: string, tree: TreeLevels, bestDepth: number, legacy?: Legacy): ExpeditionState {
  let ki = 0;
  let depth = 1;
  for (const n of file.tree) {
    const lv = nodeLevel(tree, n.id);
    if (lv <= 0) continue;
    if (n.startKi) ki += n.startKi[Math.min(lv, n.startKi.length) - 1] ?? 0;
    if (n.startDepthRatio) depth = Math.max(depth, checkpointDepth(file, Math.floor(bestDepth * n.startDepthRatio) + 1));
  }
  // 출정은 잡몹 구간(소탕 형태)에서 시작 (관문 깊이에서 시작하지 않음: 지름길은 관문 다음 깊이)
  return { skillId, dir: 'b', counts: {}, ki, depth, kills: 0, maxDepth: depth, time: 0, ...(legacy && (legacy.essences.length || legacy.accountMult !== 1) ? { essences: [...legacy.essences], accountMult: legacy.accountMult } : {}), ...(legacy?.fusion ? { fusion: legacy.fusion } : {}), ...(legacy?.unlocks?.length ? { unlocks: [...legacy.unlocks] } : {}), ...(legacy?.shift ? { shift: legacy.shift } : {}), ...(legacy?.variants?.length ? { variants: [...legacy.variants] } : {}) };
}

// ── 수정자와 평가 ──

function sourced(mods: ModifierDef[], source: ModifierSource): SourcedModifier[] {
  return mods.map((def) => ({ def, source }));
}

/** 검혼 누적 보너스 배수: (1 + 지금까지 번 검혼 × soul.bonusPerSoul)^soul.bonusPower (쓴 검혼도 셈, 잃지 않음) */
export function soulBonus(file: ExpeditionFile, soulEarned: number): number {
  return Math.pow(1 + file.soul.bonusPerSoul * soulEarned, file.soul.bonusPower);
}

/** 출정 상태 → 수정자 목록 (구매 라인 · 마일스톤 · 형태 단계 · 검혼 트리 · 검혼 누적 보너스), 출처 포함 */
export function expeditionModifiers(file: ExpeditionFile, ladders: LaddersFile, state: ExpeditionState, tree: TreeLevels, soulEarned = 0): SourcedModifier[] {
  const main = state.skillId;
  const out: SourcedModifier[] = [];
  const bonus = soulBonus(file, soulEarned);
  if (bonus > 1) out.push({ def: { kind: 'stat', scope: 'global', stat: 'damage', op: 'mult', value: bonus }, source: { kind: 'soul', id: 'soul_bonus', name: `코어 누적 ${Math.round(soulEarned)}` } });
  // 계승: 계정 배수, 정수(졸업한 스킬의 대표 형태가 이 주력 스킬에)
  if ((state.accountMult ?? 1) > 1) out.push({ def: { kind: 'stat', scope: 'global', stat: 'damage', op: 'mult', value: state.accountMult! }, source: { kind: 'essence', id: 'account', name: `업로드 ${state.essences?.length ?? 0} · 커널` } });
  // 융합: 혼종 칸·이중 칸에 끼운 펌웨어의 혼종 (주력 몫이 늘 2/3 이상)
  out.push(...fusionModifiers(file, main, state.fusion));
  // 축척 단계: 판정 범위가 카메라와 함께 커짐 (화면 속 스킬 크기는 비슷하고 맞히는 적이 늘어남)
  const scale = scaleAt(file, state.depth);
  if (scale.range !== 1) out.push({ def: { kind: 'stat', scope: 'global', stat: 'areaScale', op: 'mult', value: scale.range }, source: { kind: 'scale', id: scale.id, name: `축척 · ${scale.name}` } });
  for (const base of file.lines) {
    const line = skillLine(ladders, main, base);
    // 진화 라인은 그 형태일 때만 (결투 진화는 관문, 소탕 진화는 잡몹 구간)
    if (line.form && line.form !== state.dir) continue;
    const n = count(state, line.id);
    if (n > 0) out.push(...sourced(bindMain(line.perBuy, main).map((m) => repeatModifier(m, n)), { kind: 'line', id: line.id, name: `${line.name} ×${n}` }));
    const ms = milestonesReached(line, n);
    if (line.milestones && ms > 0) {
      out.push(...sourced(bindMain(line.milestones.modifiers, main).map((m) => repeatModifier(m, ms)), { kind: 'milestone', id: line.id, name: `${line.name} 마일스톤 ${ms}` }));
    }
  }
  const step = formStep(file, state, tree);
  // 형태 기본: 그 형태일 때 단계와 상관없이 (한 방형의 소탕 형태 연사)
  const stance = state.dir ? ladders.ladders.find((x) => x.skillId === main)?.stance?.[state.dir] : undefined;
  if (stance?.length) out.push(...sourced(stance, { kind: 'form', id: 'stance', name: state.dir === 'b' ? '소탕 형태' : '결투 형태' }));
  // 스킬 사이 균형 배수: 그 형태의 형태 변화(1단계)가 켜진 뒤부터 (형태 변화마다 세기가 달라서 맞추는 배수라, 기본 형태에는 붙이지 않음)
  // 변종 형태 (커널): 켜 둔 형태는 형태 변화·형태 강화·변이를 변종 사다리로 대신하고 균형 배수에 변종 배수를 곱함
  const variant = state.dir && state.variants?.includes(state.dir) ? ladders.ladders.find((x) => x.skillId === main)?.variants?.[state.dir] : undefined;
  const baseTune = state.dir && step >= 1 ? ladders.ladders.find((x) => x.skillId === main)?.tune?.[state.dir] : undefined;
  const tune = step >= 1 && variant?.tune !== undefined ? (baseTune ?? 1) * variant.tune : baseTune;
  if (tune !== undefined && tune !== 1) out.push({ def: { kind: 'stat', scope: 'skill', target: main, stat: 'damage', op: 'mult', value: tune }, source: { kind: 'form', id: 'tune', name: '스킬 균형' } });
  if (step > 0 && state.dir) {
    const ladder = ladderOf(ladders, main);
    for (const s of file.forms.steps.filter((x) => x.step <= step)) {
      const source: ModifierSource = { kind: 'form', id: `form${s.step}`, name: `형태 ${s.step} · ${s.name}` };
      const shape = s.step === 1 ? (variant?.forms['1'] ?? ladder.forms['1'][state.dir]) : s.step === 2 ? (variant?.forms['2'] ?? ladder.forms['2'][state.dir]) : s.step === 3 ? ladder.forms['3'] : [];
      out.push(...sourced(shape, source));
      if (s.mult !== 1) out.push(...sourced([{ kind: 'stat', scope: 'skill', target: main, stat: 'damage', op: 'mult', value: s.mult }], source));
    }
    // 변이 단계 k: 피해 × mult^k, 그 형태의 변이 형태 변화를 k번
    const k = step - file.forms.steps.length;
    if (k > 0) {
      const mu = file.forms.mutation;
      const source: ModifierSource = { kind: 'form', id: 'mutation', name: `${mu.name} ${k}` };
      out.push(...sourced((variant?.mutation ?? ladder.mutation?.[state.dir] ?? []).map((m) => repeatModifier(m, k)), source));
      if (mu.mult !== 1) out.push(...sourced([{ kind: 'stat', scope: 'skill', target: main, stat: 'damage', op: 'mult', value: Math.pow(mu.mult, k) }], source));
    }
  }
  // 소탕 기세 (소탕형, 관문 동안만)
  if ((state.gateSurge ?? 1) > 1) out.push({ def: { kind: 'stat', scope: 'global', stat: 'damage', op: 'mult', value: state.gateSurge! }, source: { kind: 'surge', id: 'gate_surge', name: '소탕 기세' } });
  for (const node of file.tree) {
    const lv = nodeLevel(tree, node.id);
    if (lv <= 0) continue;
    const source: ModifierSource = { kind: 'tree', id: node.id, name: node.maxLevel > 1 ? `${node.name} ${lv}` : node.name };
    if (node.modifiers) out.push(...sourced(bindMain(node.modifiers, main).map((m) => repeatModifier(m, lv)), source));
    const dirMods = state.dir ? node.dirModifiers?.[state.dir] : undefined;
    if (dirMods) out.push(...sourced(bindMain(dirMods, main), source));
  }
  return out;
}

/** 소탕 기세 배수: 관문에 들어갈 때의 연속 처치 수로 (소탕형만, 아니면 1) */
export function comboGateMult(file: ExpeditionFile, dir: Dir | null, combo: number): number {
  const c = dir ? file.directions[dir].combo : undefined;
  return c ? 1 + Math.min(c.gateMax, combo * c.gatePerKill) : 1;
}

/** 출정에서 쓰는 스킬 (주력 + 남는 시간을 채우는 스킬) */
export function expeditionSkills(file: ExpeditionFile, skillId: string): string[] {
  return skillId === file.fillerSkill ? [skillId] : [skillId, file.fillerSkill];
}

/** 출정 상태 평가 (구매·형태·트리가 바뀔 때만 호출, 매 프레임 호출하지 않음) */
export function evaluateExpedition(data: GameData, file: ExpeditionFile, ladders: LaddersFile, state: ExpeditionState, tree: TreeLevels, soulEarned = 0): Evaluation {
  return evaluate(data, expeditionModifiers(file, ladders, state, tree, soulEarned), {
    skills: expeditionSkills(file, state.skillId),
    mainSkillId: state.skillId,
    dir: state.dir ?? undefined,
    formStep: formStep(file, state, tree),
    ...(hasUltimate(file, state, tree) ? { ultimate: 'direction' as const } : {}),
  });
}

/** 지금 형태가 극의(궁극기를 여는 단계)에 닿았는지 */
export function hasUltimate(file: ExpeditionFile, state: ExpeditionState, tree: TreeLevels, dir: Dir | null = state.dir): boolean {
  const ult = file.forms.steps.find((s) => s.ultimate);
  return !!ult && !!dir && formStep(file, state, tree, dir) >= ult.step;
}

// ── 시험·보정용 세팅 (v1의 완성 빌드 대신) ──

/**
 * 시험·보정·이펙트 검사에 쓰는 세팅: 주력 스킬, 방향, 형태 단계(그 단계까지 형태 라인을 산 것으로),
 * engrave = 그 방향 각인(결투·소탕), lines = 다른 라인 구매 수 (예: 연사 최대로 쉬지 않고 쓰기)
 */
export interface SetupSpec {
  skillId: string;
  dir?: Dir;
  step: number;
  engrave?: boolean;
  lines?: Record<string, number>;
}

/** 세팅의 검혼 트리 (형태 단계를 여는 노드, 각인) */
export function setupTree(file: ExpeditionFile, spec: SetupSpec): TreeLevels {
  const tree: TreeLevels = {};
  for (const s of file.forms.steps) if (s.step <= spec.step && s.unlock) tree[s.unlock] = 1;
  if (spec.engrave && spec.dir) for (const n of file.tree) if (n.dirModifiers?.[spec.dir]) tree[n.id] = 1;
  return tree;
}

/** 세팅의 출정 상태 (그 형태로 고정, 형태 단계까지 그 형태의 진화 라인을 산 것으로) */
export function setupState(file: ExpeditionFile, spec: SetupSpec): ExpeditionState {
  const counts: Record<string, number> = { ...spec.lines };
  const dir = spec.step > 0 ? (spec.dir ?? 'a') : (spec.dir ?? null);
  if (spec.step > 0 && dir) {
    const id = formLine(file, dir).id;
    counts[id] = Math.max(counts[id] ?? 0, file.forms.steps[spec.step - 1]!.count);
  }
  return { skillId: spec.skillId, dir, counts, ki: 0, depth: 1, kills: 0, maxDepth: 1, time: 0 };
}

/** 세팅 평가 */
export function evaluateSetup(data: GameData, file: ExpeditionFile, ladders: LaddersFile, spec: SetupSpec): Evaluation {
  return evaluateExpedition(data, file, ladders, setupState(file, spec), setupTree(file, spec));
}
