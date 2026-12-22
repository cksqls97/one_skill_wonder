import spotsJson from '../../../data/spots.json';
import type { GameData } from '../data/gameData';
import { kernelOverrides } from '../meta/kernel';
import { buyKernel, effectiveFile, finishExpedition, legacyOf, newMeta, reboot, skillProgress, type MetaState } from '../meta/meta';
import type { ExpeditionFile, LaddersFile } from './data';
import { gateSeconds, runLegacy, simulateRun, spendSoul } from './pacing';
import { finalGate, gateBoss, gatePhases, gateTimeLimit, isGateDepth, newExpedition, scaleAt, type ExpeditionState } from './state';

/**
 * 장면 바로가기 (data/spots.json): 보고 싶은 상황(보스·잡몹 구간·새 바퀴)의 출정 상태와 영구 진행을 페이싱 시뮬레이션으로 만듦.
 * 화면(디버그 패널)과 사람 흉내 봇이 같은 장면을 씀. 실제 진행은 건드리지 않음 (화면은 MetaStore.beginTrial로 따로 돌림)
 */
export type SpotStage = 'first' | 'legacy' | 'kernel';

export interface SpotDef {
  id: string;
  group: string;
  name: string;
  kind: 'gate' | 'depth' | 'start';
  depth: number;
  final?: boolean;
  stage: SpotStage;
}

export interface SpotBuild {
  def: SpotDef;
  skillId: string;
  /** 그 장면이 있는 다이브를 시작하기 직전의 영구 진행 */
  meta: MetaState;
  /** 그 진행에서 쓰는 규칙 (커널이 거는 바꿈 포함) */
  file: ExpeditionFile;
  /** 장면에 들어가는 순간의 출정 상태 */
  state: ExpeditionState;
  /** 시뮬레이션에서 몇 번째 다이브인지 (그 단계에서) */
  run: number;
  /** 보스 일괄 테스트에서 싸움이 너무 짧지 않게 덜어 낸 피해 강화 개수 (조우 스펙 그대로면 없음) */
  eased?: number;
}

interface SpotsFile {
  sweepSeconds: number;
  maxRuns: number;
  wallFight: number;
  rushFight: number;
  kernelPriority: string[];
  gateGroups: { name: string; from: number; to: number }[];
  spots: (Omit<SpotDef, 'name'> & { name?: string })[];
}
export const spotsFile = spotsJson as unknown as SpotsFile;

/** 장면 목록: 방화벽 보스들(gateGroups 깊이마다) + 정해 둔 장면. 이름이 없으면 보스·축척 이름으로 */
export function spotList(file: ExpeditionFile): SpotDef[] {
  const out: SpotDef[] = [];
  for (const g of spotsFile.gateGroups) {
    for (let depth = g.from; depth <= g.to; depth++) {
      if (isGateDepth(file, depth)) out.push({ id: `gate_${depth}`, group: g.name, name: `${depth} · ${gateBoss(file, depth).name}`, kind: 'gate', depth, stage: 'first' });
    }
  }
  for (const s of spotsFile.spots) {
    const name = s.name ?? (s.kind === 'gate' ? gateBoss(file, s.depth, !!s.final).name : `${s.depth} · ${scaleAt(file, s.depth).name}`);
    out.push({ ...s, name });
  }
  return out;
}

/** 그 장면 보스의 체력 단계 수 (보스 장면이 아니면 1) */
export function spotPhases(file: ExpeditionFile, def: SpotDef): number {
  return def.kind === 'gate' ? gatePhases(file, def.depth, !!def.final).length + 1 : 1;
}

/** 단계(stage)를 시작하는 영구 진행 */
function stageMeta(data: GameData, base: ExpeditionFile, ladders: LaddersFile, stage: SpotStage): MetaState {
  if (stage === 'first') return newMeta(base);
  const { meta } = runLegacy(data, base, ladders, base.mainSkills, spotsFile.maxRuns, {}, newMeta(base));
  if (stage === 'legacy') return meta;
  // 커널 게이트를 잡은 것으로 보고 리부트한 뒤 받은 포인트를 씀
  let m = reboot(base, { ...meta, unlocks: [base.kernel.unlock] });
  if (!m) throw new Error('커널 단계 장면: 리부트 조건을 채우지 못함');
  for (let guard = 0; guard < 200; guard++) {
    const id = spotsFile.kernelPriority.find((x) => buyKernel(base, m!, x) !== null);
    if (!id) break;
    m = buyKernel(base, m, id)!;
  }
  return m;
}

/** 단계별 시작 진행은 오래 걸려(일곱 스킬 시뮬레이션) 한 번 만들면 기억. 규칙 파일마다 따로 */
const stageCache = new WeakMap<ExpeditionFile, Map<SpotStage, MetaState>>();

/** 장면을 만듦. 시뮬레이션이 maxRuns 다이브 안에 그 장면을 넘지 못하면 예외 */
export function buildSpot(data: GameData, base: ExpeditionFile, ladders: LaddersFile, def: SpotDef, skillId: string): SpotBuild {
  const cache = stageCache.get(base) ?? new Map<SpotStage, MetaState>();
  stageCache.set(base, cache);
  if (!cache.has(def.stage)) cache.set(def.stage, stageMeta(data, base, ladders, def.stage));
  let meta: MetaState = { ...cache.get(def.stage)!, current: skillId };
  const file = effectiveFile(base, meta.challengesDone, null, kernelOverrides(base, meta.kernel));
  if (def.kind === 'start') {
    const p = skillProgress(meta, skillId);
    return { def, skillId, meta, file, state: newExpedition(file, skillId, p.tree, p.bestDepth, legacyOf(file, meta, skillId)), run: 1 };
  }
  // 앞 다이브가 막혔던 방화벽: 그 다이브의 마지막 도전
  let wall: { meta: MetaState; state: ExpeditionState; run: number } | null = null;
  for (let run = 1; run <= spotsFile.maxRuns; run++) {
    // 그 방화벽에 도전한 마지막 순간 (넘지 못하면 다음 도전이 덮어씀). 넘었는지는 그 뒤에 더 간 것으로 앎
    let last: ExpeditionState | null = null;
    let passed = false;
    const { state } = simulateRun(data, file, ladders, meta, {
      skillId,
      observe: (kind, s, _tree, _soulEarned, final) => {
        if (passed) return;
        // 최종 방화벽은 관문 보스를 잡은 직후 같은 깊이에서 이어짐 (final)
        if (kind === def.kind && s.depth === def.depth && !!final === !!def.final) last = { ...s, counts: { ...s.counts } };
        else if (last && (s.depth > def.depth || (s.depth === def.depth && !!final && !def.final))) passed = true;
        if (last && def.kind === 'depth') passed = true;
      },
    }, run);
    const found = last && (passed || state.maxDepth > def.depth) ? (last as ExpeditionState) : null;
    // 벽이던 방화벽은 다음 다이브에 훨씬 세져서 몇 초에 끝남 → 처음 막혔던 그 다이브에서 간신히 넘을 만큼만 피해 강화를 더한 상태로
    if (found && wall && def.kind === 'gate' && !def.final) return { def, skillId, meta: wall.meta, file, state: barelyPassing(data, file, ladders, wall.meta, wall.state), run: wall.run };
    if (found) return { def, skillId, meta, file, state: found, run };
    if (last) wall = { meta, state: last, run };
    meta = spendSoul(file, finishExpedition(file, meta, state).meta, skillId);
  }
  throw new Error(`장면 ${def.name}: ${spotsFile.maxRuns}번 다이브 안에 넘지 못함`);
}

/** 그 방화벽을 잡는 이론 시간이 제한 시간 × wallFight 언저리가 될 때까지 피해 강화만 더한 상태 */
function barelyPassing(data: GameData, file: ExpeditionFile, ladders: LaddersFile, meta: MetaState, start: ExpeditionState): ExpeditionState {
  const p = skillProgress(meta, start.skillId);
  const goal = gateTimeLimit(file, p.tree, start.depth) * spotsFile.wallFight;
  const seconds = (s: ExpeditionState) => gateSeconds(data, file, ladders, s, p.tree, p.soulEarned);
  let state = start;
  for (let i = 0; i < 500; i++) {
    const now = seconds(state);
    if (now <= goal) break;
    const next = { ...state, counts: { ...state.counts, blade: (state.counts.blade ?? 0) + 1 } };
    // 마일스톤(×2)을 넘으며 목표를 훌쩍 지나치면 그 앞에서 멈춤 (비율로 더 가까운 쪽)
    if (seconds(next) < goal && now / goal < goal / seconds(next)) break;
    state = next;
  }
  return state;
}

/** 보스 일괄 테스트에 나오는 장면: 모든 방화벽 보스와 최종 보스 (깊이 순) */
export function bossRushList(file: ExpeditionFile): SpotDef[] {
  return spotList(file).filter((d) => d.kind === 'gate').sort((a, b) => a.depth - b.depth);
}

/** 보스 일괄 테스트의 장면: 조우 스펙 그대로, 몇 초에 끝날 보스만 피해 강화를 덜어 이론 시간을 제한 시간 × rushFight 언저리로 */
export function buildRushSpot(data: GameData, base: ExpeditionFile, ladders: LaddersFile, def: SpotDef, skillId: string): SpotBuild {
  const build = buildSpot(data, base, ladders, def, skillId);
  if (def.final) return build;
  const { file, meta } = build;
  const p = skillProgress(meta, skillId);
  const limit = gateTimeLimit(file, p.tree, def.depth);
  const blade = build.state.counts.blade ?? 0;
  const at = (n: number): ExpeditionState => ({ ...build.state, counts: { ...build.state.counts, blade: n } });
  const seconds = (n: number) => gateSeconds(data, file, ladders, at(n), p.tree, p.soulEarned);
  let n = blade;
  // 마일스톤(×2)을 잃으며 이론 시간이 제한 시간을 넘게 되면 그 앞에서 멈춤
  while (n > 0 && seconds(n) < limit * spotsFile.rushFight && seconds(n - 1) <= limit) n--;
  return n === blade ? build : { ...build, state: at(n), eased: blade - n };
}

/** 봇·화면이 보여 주는 최종 방화벽인지와 제한 시간 */
export function spotTimeLimit(build: SpotBuild): number {
  const { def, file, meta, skillId } = build;
  if (def.kind !== 'gate') return spotsFile.sweepSeconds;
  if (def.final && !finalGate(file, def.depth)) throw new Error(`깊이 ${def.depth}에 최종 방화벽이 없음`);
  return gateTimeLimit(file, skillProgress(meta, skillId).tree, def.depth, !!def.final);
}
