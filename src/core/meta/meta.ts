import { applyOverrides, type AutomationDef, type ChallengeDef, type ExpeditionFile, type FileOverride, type TreeNodeDef } from '../expedition/data';
import { activeContract, buyKernelNode, contractsOpen, keptBranches, keptFirmware, kernelDamageMult, kernelSoulMult, newKernel, ownedPrograms, recordZone, sanitizeKernel, variantOpen, type KernelState } from './kernel';
import { curveValue, exclusiveGroup, formStep, bossSoulFor, fusionVersion, graduateDepth, repeatFactor, soulForDive, type Dir, type ExpeditionState, type FusionLoadout, type Legacy, type TreeLevels } from '../expedition/state';

/**
 * 영구 진행 (v2 층 1·2, Phaser·브라우저 없음). 저장은 src/game/metaStore.ts가 함.
 * - 검혼은 스킬마다 따로: 그 스킬의 출정으로 벌고 그 스킬의 트리에만 씀 (다음 스킬이 처음부터 오르게, 돌아오면 그대로).
 * - 자동화는 계정 해금 (어느 스킬로든 처음 그 깊이에 닿으면).
 * - 여기 있는 것은 잃지 않음 (설계 원칙 1). 함수는 상태를 바꾸지 않고 새 상태를 돌려줍니다.
 */

/** 3 (2026-12-08): 계승 graduated 추가. 4 (같은 날): 혼종 칸 fusionSlots·이중 칸 fusionDouble */
/** 5 (2026-12-13): 도전 출정 challengesDone·challenge */
/** 7 (2026-12-16): 커널 kernel (리부트·커널 트리·프로그램·계약·변종 형태) */
export const META_VERSION = 7;

export interface SkillProgress {
  /** 쓸 수 있는 검혼 */
  soul: number;
  /** 지금까지 번 검혼 합 */
  soulEarned: number;
  /** 검혼 트리 노드 레벨 */
  tree: TreeLevels;
  /** 가장 깊이 닿은 깊이 */
  bestDepth: number;
  /** 귀환한 출정 수 */
  runs: number;
}

/** 마지막 출정 요약 (귀환 화면) */
export interface RunSummary {
  skillId: string;
  maxDepth: number;
  soul: number;
  time: number;
  /** 형태마다 끝날 때 진화 단계 (a 결투, b 소탕) */
  formSteps: Record<Dir, number>;
  /** 이번에 새로 해금한 자동화 */
  automation: string[];
  /** 최고 기록을 넘음 */
  record: boolean;
  /** 도전 출정이었으면 그 도전과 달성 여부 (done: 이번에 처음 달성) */
  challenge?: { id: string; reached: boolean; done: boolean };
  /** 잃은 무결성 (검혼이 그만큼 줄어듦) */
  integrityLost: number;
  /** 기록을 넘지 못한 출정이면 받은 검혼 비율 (진행 시간 비례, repeatFactor) */
  repeat?: number;
  /** 받은 검혼 가운데 보스 코어 몫 */
  bossSoul?: number;
}

export interface MetaState {
  version: number;
  skills: Record<string, SkillProgress>;
  /** 해금한 자동화 ID */
  automation: string[];
  /** 켜 둔 자동화 (해금했어도 끌 수 있음) */
  automationOn: string[];
  /** 다음 출정의 주력 스킬 */
  current: string;
  /** 졸업한 스킬 (계승, 졸업한 순서). 그 스킬의 정수가 이후 모든 주력 스킬에 붙음 */
  graduated: string[];
  /** 혼종 칸에 끼운 펌웨어 (칸 번호 순, 빈 칸 null, 칸 수는 펌웨어 수의 마일스톤) */
  fusionSlots: (string | null)[];
  /** 이중 칸에 끼운 펌웨어 (이중 융합 해금 뒤) */
  fusionDouble: string | null;
  /** 달성한 도전 출정 (계정 전체, 보상은 영구) */
  challengesDone: string[];
  /** 다음 출정에 걸 도전 (없으면 보통 출정) */
  challenge: string | null;
  /** 계정 해금 (버전 6: 커널 게이트를 잡으면 stage2). 다음 단계의 문 */
  unlocks: string[];
  /** 커널 (층 3): 리부트해도 남는 것 */
  kernel: KernelState;
  lastRun: RunSummary | null;
}

export function emptySkillProgress(): SkillProgress {
  return { soul: 0, soulEarned: 0, tree: {}, bestDepth: 0, runs: 0 };
}

export function newMeta(file: ExpeditionFile): MetaState {
  return { version: META_VERSION, skills: {}, automation: [], automationOn: [], current: file.mainSkills[0]!, graduated: [], fusionSlots: [], fusionDouble: null, challengesDone: [], challenge: null, unlocks: [], kernel: newKernel(), lastRun: null };
}

/** 펌웨어 n개일 때 혼종 칸 수 (업로드 판 마일스톤) */
export function fusionSlotCount(file: ExpeditionFile, firmwares: number): number {
  return file.fusion.milestones.filter((m) => m.at <= firmwares).reduce((a, m) => a + (m.slots ?? 0), 0);
}

/** 펌웨어 n개면 이중 융합이 열림 */
export function doubleUnlocked(file: ExpeditionFile, firmwares: number): boolean {
  return file.fusion.milestones.some((m) => m.double && m.at <= firmwares);
}

/** 끼운 펌웨어 (버전은 그 스킬의 최고 깊이) */
export function fusionLoadoutOf(file: ExpeditionFile, meta: MetaState): FusionLoadout {
  const pick = (id: string) => ({ partner: id, version: fusionVersion(file, skillProgress(meta, id).bestDepth) });
  return {
    slots: meta.fusionSlots.filter((id): id is string => !!id).map(pick),
    double: meta.fusionDouble && doubleUnlocked(file, meta.graduated.length) ? pick(meta.fusionDouble) : null,
  };
}

/** 계승으로 얻은 것: 정수(졸업한 스킬), 계정 배수(졸업마다 accountMult), 끼운 혼종 */
export function legacyOf(file: ExpeditionFile, meta: MetaState, skillId: string = meta.current): Legacy {
  const k = meta.kernel;
  const variants = (k.variants[skillId] ?? []).filter((d) => variantOpen(file, k, d));
  return {
    essences: [...meta.graduated],
    accountMult: Math.pow(file.inheritance.accountMult, meta.graduated.length) * kernelDamageMult(file, k),
    fusion: fusionLoadoutOf(file, meta),
    unlocks: [...meta.unlocks],
    ...(k.reboots > 0 ? { shift: k.reboots } : {}),
    ...(recordZone(file, k) && (k.records[skillId] ?? 0) > 0 ? { marchDepth: k.records[skillId]! } : {}),
    ...(variants.length ? { variants } : {}),
  };
}

/** 그 스킬의 역대 최고 깊이 (리부트 전 기록 포함) */
export function allTimeBest(meta: MetaState, skillId: string): number {
  return Math.max(meta.kernel.records[skillId] ?? 0, skillProgress(meta, skillId).bestDepth);
}

/** 칸 수에 맞춰 혼종 칸을 정리: 업로드한 펌웨어만, 겹치지 않게, 칸 수만큼 (빈 칸 null) */
function tidyFusion(file: ExpeditionFile, meta: MetaState): MetaState {
  const n = fusionSlotCount(file, meta.graduated.length);
  const used = new Set<string>();
  const ok = (id: string | null | undefined): id is string => !!id && meta.graduated.includes(id) && !used.has(id);
  const slots: (string | null)[] = [];
  for (let i = 0; i < n; i++) {
    const id = meta.fusionSlots[i];
    if (ok(id)) {
      used.add(id);
      slots.push(id);
    } else slots.push(null);
  }
  const double = doubleUnlocked(file, meta.graduated.length) && ok(meta.fusionDouble) ? meta.fusionDouble : null;
  return { ...meta, fusionSlots: slots, fusionDouble: double };
}

/** 혼종 칸 index에 펌웨어를 끼움 (null이면 뺌). 다른 칸·이중 칸에 있던 같은 펌웨어는 옮겨 옴. 못 하면 null */
export function setFusionSlot(file: ExpeditionFile, meta: MetaState, index: number, id: string | null): MetaState | null {
  const n = fusionSlotCount(file, meta.graduated.length);
  if (index < 0 || index >= n || (id !== null && !meta.graduated.includes(id))) return null;
  const slots = Array.from({ length: n }, (_, i) => meta.fusionSlots[i] ?? null).map((x) => (x === id ? null : x));
  slots[index] = id;
  return tidyFusion(file, { ...meta, fusionSlots: slots, fusionDouble: meta.fusionDouble === id ? null : meta.fusionDouble });
}

/** 이중 칸에 펌웨어를 끼움 (null이면 뺌, 혼종 칸에 있던 같은 펌웨어는 옮겨 옴). 이중 융합이 잠겨 있으면 null */
export function setFusionDouble(file: ExpeditionFile, meta: MetaState, id: string | null): MetaState | null {
  if (!doubleUnlocked(file, meta.graduated.length) || (id !== null && !meta.graduated.includes(id))) return null;
  return tidyFusion(file, { ...meta, fusionSlots: meta.fusionSlots.map((x) => (x === id ? null : x)), fusionDouble: id });
}

export { graduateDepth };

/** 졸업할 수 없는 이유: done 이미 졸업, depth 최고 깊이 부족, unlock 극의 해금 노드 없음 (할 수 있으면 null) */
export function graduateBlock(file: ExpeditionFile, meta: MetaState, skillId: string): 'done' | 'depth' | 'unlock' | null {
  if (meta.graduated.includes(skillId)) return 'done';
  const p = skillProgress(meta, skillId);
  if (p.bestDepth < graduateDepth(file)) return 'depth';
  if ((p.tree[file.inheritance.unlock] ?? 0) <= 0) return 'unlock';
  return null;
}

/** 졸업 (계승): 그 스킬의 정수를 얻음. 검혼·트리·기록은 그대로 남고 그 스킬로 다시 출정할 수 있음 */
export function graduate(file: ExpeditionFile, meta: MetaState, skillId: string): MetaState | null {
  if (graduateBlock(file, meta, skillId)) return null;
  // 새 펌웨어는 빈 혼종 칸에 저절로 (칸이 다 찼으면 끼우지 않음, 업로드 판에서 바꿈)
  const next = tidyFusion(file, { ...meta, graduated: [...meta.graduated, skillId] });
  const empty = next.fusionSlots.indexOf(null);
  return empty >= 0 ? (setFusionSlot(file, next, empty, skillId) ?? next) : next;
}

/** 도전 출정이 열렸는지 (졸업한 스킬 수) */
export function challengesUnlocked(file: ExpeditionFile, meta: MetaState): boolean {
  return meta.graduated.length >= file.challenges.unlockGraduated;
}

/** 다음 출정에 걸린 도전 (잠겨 있거나 이미 달성했으면 없음) */
export function activeChallenge(file: ExpeditionFile, meta: MetaState): ChallengeDef | null {
  if (!meta.challenge || !challengesUnlocked(file, meta) || meta.challengesDone.includes(meta.challenge)) return null;
  return file.challenges.list.find((c) => c.id === meta.challenge) ?? null;
}

/** 다음 출정의 도전을 고름 (null이면 보통 출정). 잠겨 있거나 이미 달성했으면 null */
export function selectChallenge(file: ExpeditionFile, meta: MetaState, id: string | null): MetaState | null {
  if (id === null) return { ...meta, challenge: null };
  if (!challengesUnlocked(file, meta) || meta.challengesDone.includes(id) || !file.challenges.list.some((c) => c.id === id)) return null;
  return { ...meta, challenge: id };
}

/**
 * 지금 쓰는 출정 규칙: 원본 + 달성한 도전의 보상(영구) + (도전 출정이면) 그 도전의 규칙.
 * 코드에 도전마다 분기를 두지 않고 규칙 파일의 숫자를 바꾼 사본을 씀 (데이터 기반). base는 늘 원본 파일
 */
export function effectiveFile(base: ExpeditionFile, done: string[], challengeId: string | null = null, extra: FileOverride[] = []): ExpeditionFile {
  const list = base.challenges.list;
  const rewards = list.filter((c) => done.includes(c.id)).flatMap((c) => c.reward);
  const rule = challengeId ? (list.find((c) => c.id === challengeId)?.rule ?? []) : [];
  // extra: 커널이 거는 바꿈 (커널 트리·네트워크 변조·계약, kernel.ts kernelOverrides). 도전 규칙이 맨 뒤라 '정하기'는 도전이 이김
  return applyOverrides(base, [...rewards, ...extra, ...rule]);
}

export function skillProgress(meta: MetaState, skillId: string): SkillProgress {
  return meta.skills[skillId] ?? emptySkillProgress();
}

/**
 * 자동 조종·배속을 쓸 수 있는 깊이의 끝 (이 깊이 전까지): 그 스킬의 최고 기록과,
 * 업로드한 스킬이 있으면 그 스킬들 최고 기록 × flux.accountZone 중 큰 쪽 (계정이 정복한 구간은 새 스킬로도 다시 손으로 걷지 않게)
 */
export function fluxDepth(file: ExpeditionFile, meta: MetaState, skillId: string): number {
  const account = Math.max(0, ...meta.graduated.map((id) => skillProgress(meta, id).bestDepth));
  // 역대 기록 구간 (커널 트리): 리부트 전 그 스킬의 역대 최고 기록까지
  const allTime = recordZone(file, meta.kernel) ? (meta.kernel.records[skillId] ?? 0) : 0;
  return Math.max(skillProgress(meta, skillId).bestDepth, Math.floor(account * file.flux.accountZone), allTime);
}

export function treeOf(meta: MetaState, skillId: string): TreeLevels {
  return skillProgress(meta, skillId).tree;
}

function withSkill(meta: MetaState, skillId: string, p: SkillProgress): MetaState {
  return { ...meta, skills: { ...meta.skills, [skillId]: p } };
}

/** 노드 다음 레벨 비용 (이미 level까지 샀을 때) */
export function nodeCost(node: TreeNodeDef, level: number): number {
  return Math.ceil(curveValue(node.cost, level));
}

/** 양자택일 묶음에서 지금 켜진 노드 (묶음을 아직 열지 않았으면 undefined) */
export function activeChoice(file: ExpeditionFile, meta: MetaState, skillId: string, node: TreeNodeDef): TreeNodeDef | undefined {
  const tree = skillProgress(meta, skillId).tree;
  return exclusiveGroup(file, node).find((n) => (tree[n.id] ?? 0) > 0);
}

/** 특별 보스 보상 노드가 아직 잠겨 있는지 (그 스킬로 그 보스를 넘지 못함) */
export function rewardLocked(meta: MetaState, skillId: string, node: TreeNodeDef): boolean {
  return node.rewardOf !== undefined && skillProgress(meta, skillId).bestDepth <= node.rewardOf;
}

/** 노드를 살 수 없는 이유: reward 특별 보스를 아직 넘지 못함, max 최대 레벨(양자택일은 지금 켜진 노드), soul 검혼 부족 (살 수 있으면 null. 열린 양자택일 묶음의 다른 노드는 무료 전환이라 null) */
export function nodeBlock(file: ExpeditionFile, meta: MetaState, skillId: string, nodeId: string): 'reward' | 'max' | 'soul' | null {
  const node = file.tree.find((n) => n.id === nodeId);
  if (!node) throw new Error(`알 수 없는 노드: ${nodeId}`);
  const p = skillProgress(meta, skillId);
  const lv = p.tree[nodeId] ?? 0;
  if (rewardLocked(meta, skillId, node)) return 'reward';
  if (lv >= node.maxLevel) return 'max';
  if (activeChoice(file, meta, skillId, node)) return null;
  if (p.soul < nodeCost(node, lv)) return 'soul';
  return null;
}

/** 검혼으로 노드 한 레벨 (살 수 없으면 null) */
export function buyNode(file: ExpeditionFile, meta: MetaState, skillId: string, nodeId: string): MetaState | null {
  if (nodeBlock(file, meta, skillId, nodeId)) return null;
  const node = file.tree.find((n) => n.id === nodeId)!;
  const p = skillProgress(meta, skillId);
  const lv = p.tree[nodeId] ?? 0;
  // 열린 양자택일 묶음: 켜진 노드를 끄고 이 노드를 켬 (무료)
  const active = activeChoice(file, meta, skillId, node);
  if (active) return withSkill(meta, skillId, { ...p, tree: { ...p.tree, [active.id]: 0, [nodeId]: 1 } });
  return withSkill(meta, skillId, { ...p, soul: p.soul - nodeCost(node, lv), tree: { ...p.tree, [nodeId]: lv + 1 } });
}

/** 그 깊이에 닿으면 새로 해금되는 자동화 */
export function newAutomation(file: ExpeditionFile, meta: MetaState, depth: number): AutomationDef[] {
  return file.automation.filter((a) => depth >= a.depth && !meta.automation.includes(a.id));
}

/**
 * 자동화 해금. 해금해도 꺼진 채로 시작하고 사람이 켬 (출정 화면 [F]·귀환 화면): 2026-12-07 플레이 피드백 —
 * 해금과 동시에 켜져 어느 순간부터 기가 저절로 쓰이는데 기준을 몰랐음. 구매는 출정의 핵심 결정이라 넘길지는 사람이 정함 (자기결정이론 자율성)
 */
export function unlockAutomation(meta: MetaState, ids: string[], file?: ExpeditionFile): MetaState {
  const add = ids.filter((id) => !meta.automation.includes(id));
  if (add.length === 0) return meta;
  // 해금되면 켜진 채로 시작하는 자동화 (기록 구간 질주)
  const on = add.filter((id) => file?.automation.find((a) => a.id === id)?.defaultOn && !meta.automationOn.includes(id));
  return { ...meta, automation: [...meta.automation, ...add], automationOn: [...meta.automationOn, ...on] };
}

export function automationActive(meta: MetaState, id: string): boolean {
  return meta.automation.includes(id) && meta.automationOn.includes(id);
}

export function toggleAutomation(meta: MetaState, id: string): MetaState {
  if (!meta.automation.includes(id)) return meta;
  const on = meta.automationOn.includes(id);
  return { ...meta, automationOn: on ? meta.automationOn.filter((x) => x !== id) : [...meta.automationOn, id] };
}

/** 귀환: 검혼 받기, 기록, 자동화 해금 */
export function finishExpedition(file: ExpeditionFile, meta: MetaState, state: ExpeditionState, integrityLost = 0, challengeId: string | null = null): { meta: MetaState; summary: RunSummary } {
  const p = skillProgress(meta, state.skillId);
  const record = state.maxDepth > p.bestDepth;
  const soulMult = kernelSoulMult(file, meta.kernel);
  const soul = Math.floor(soulForDive(file, state.maxDepth, integrityLost, p.bestDepth, state.time, state.bossSoul ?? 0) * soulMult);
  const boss = Math.floor(bossSoulFor(file, state.bossSoul ?? 0, integrityLost) * soulMult);
  const autos = newAutomation(file, meta, state.maxDepth).map((a) => a.id);
  const summary: RunSummary = {
    skillId: state.skillId,
    maxDepth: state.maxDepth,
    soul,
    time: state.time,
    formSteps: { a: formStep(file, state, p.tree, 'a'), b: formStep(file, state, p.tree, 'b') },
    automation: autos,
    record,
    integrityLost,
    ...(record ? {} : { repeat: repeatFactor(file, state.time) }),
    ...(boss > 0 ? { bossSoul: boss } : {}),
  };
  let next = withSkill(meta, state.skillId, {
    ...p,
    soul: p.soul + soul,
    soulEarned: p.soulEarned + soul,
    bestDepth: Math.max(p.bestDepth, state.maxDepth),
    runs: p.runs + 1,
  });
  next = unlockAutomation(next, autos, file);
  // 이번 바퀴가 시작됨 (계약은 리부트 직후에만 걸 수 있음)
  if (next.kernel.fresh) next = { ...next, kernel: { ...next.kernel, fresh: false } };
  // 계정 해금 (커널 게이트): 이번 출정에서 얻은 것을 기록
  const gained = (state.unlocks ?? []).filter((u) => !next.unlocks.includes(u));
  if (gained.length) next = { ...next, unlocks: [...next.unlocks, ...gained] };
  // 도전 출정: 목표 깊이에 닿았으면 달성 (계정 전체, 한 번). 달성하면 다음 출정은 보통 출정으로
  const ch = challengeId ? file.challenges.list.find((c) => c.id === challengeId) : undefined;
  if (ch) {
    const reached = state.maxDepth >= ch.goalDepth;
    const done = reached && !next.challengesDone.includes(ch.id);
    summary.challenge = { id: ch.id, reached, done };
    if (done) next = { ...next, challengesDone: [...next.challengesDone, ch.id] };
    if (reached && next.challenge === ch.id) next = { ...next, challenge: null };
  }
  return { meta: { ...next, lastRun: summary }, summary };
}

const num = (x: unknown, min = 0): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, x) : min);

/** 저장에서 읽은 값 정리 (모르는 스킬·노드·자동화는 버림) */
export function sanitizeMeta(raw: unknown, file: ExpeditionFile, skillIds: string[]): MetaState {
  const base = newMeta(file);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const skills: Record<string, SkillProgress> = {};
  if (r.skills && typeof r.skills === 'object') {
    for (const [id, v] of Object.entries(r.skills as Record<string, unknown>)) {
      if (!skillIds.includes(id) || !v || typeof v !== 'object') continue;
      const s = v as Record<string, unknown>;
      const tree: TreeLevels = {};
      if (s.tree && typeof s.tree === 'object') {
        for (const [nid, lv] of Object.entries(s.tree as Record<string, unknown>)) {
          const node = file.tree.find((n) => n.id === nid);
          if (node) tree[nid] = Math.min(node.maxLevel, Math.floor(num(lv)));
        }
      }
      // 양자택일 묶음은 하나만 켜짐 (저장이 어긋나 있으면 앞의 것만 남김)
      const seen = new Set<string>();
      for (const n of file.tree) {
        if (!n.exclusive || !(tree[n.id]! > 0)) continue;
        if (seen.has(n.exclusive)) tree[n.id] = 0;
        seen.add(n.exclusive);
      }
      skills[id] = { soul: Math.floor(num(s.soul)), soulEarned: Math.floor(num(s.soulEarned)), tree, bestDepth: Math.floor(num(s.bestDepth)), runs: Math.floor(num(s.runs)) };
    }
  }
  const autoIds = file.automation.map((a) => a.id);
  const automation = Array.isArray(r.automation) ? r.automation.filter((x): x is string => typeof x === 'string' && autoIds.includes(x)) : [];
  // 버전 2(2026-12-07)부터 자동화는 해금돼도 꺼진 채로 시작: 버전 1 저장은 해금과 함께 저절로 켜졌던 것이라 한 번 끔 (해금은 그대로)
  const fromV1 = typeof r.version !== 'number' || r.version < 2;
  const automationOn = !fromV1 && Array.isArray(r.automationOn) ? r.automationOn.filter((x): x is string => typeof x === 'string' && automation.includes(x)) : [];
  const current = typeof r.current === 'string' && file.mainSkills.includes(r.current) ? r.current : base.current;
  const graduated = Array.isArray(r.graduated) ? [...new Set(r.graduated.filter((x): x is string => typeof x === 'string' && file.mainSkills.includes(x)))] : [];
  // 버전 4 전 저장(혼종 칸 없음)은 업로드한 순서대로 칸을 채움
  const fusionSlots = Array.isArray(r.fusionSlots) ? r.fusionSlots.map((x) => (typeof x === 'string' ? x : null)) : graduated;
  const fusionDouble = typeof r.fusionDouble === 'string' ? r.fusionDouble : null;
  const challengeIds = file.challenges.list.map((c) => c.id);
  const challengesDone = Array.isArray(r.challengesDone) ? [...new Set(r.challengesDone.filter((x): x is string => typeof x === 'string' && challengeIds.includes(x)))] : [];
  const challenge = typeof r.challenge === 'string' && challengeIds.includes(r.challenge) && !challengesDone.includes(r.challenge) && graduated.length >= file.challenges.unlockGraduated ? r.challenge : null;
  const unlockIds = (file.gate.finals ?? []).map((x) => x.unlock).filter((x): x is string => !!x);
  const unlocks = Array.isArray(r.unlocks) ? [...new Set(r.unlocks.filter((x): x is string => typeof x === 'string' && unlockIds.includes(x)))] : [];
  return tidyFusion(file, { version: META_VERSION, skills, automation, automationOn, current, graduated, fusionSlots, fusionDouble, challengesDone, challenge, unlocks, kernel: sanitizeKernel(r.kernel, file), lastRun: null });
}

// ── 커널 (층 3): 리부트 ──

/** 리부트가 열렸는지 (커널 게이트를 잡음) */
export function kernelUnlocked(file: ExpeditionFile, meta: MetaState): boolean {
  return meta.unlocks.includes(file.kernel.unlock);
}

/** 리부트할 수 없는 이유: locked 커널 게이트를 아직 못 잡음, firmware 펌웨어가 모자람 (할 수 있으면 null) */
export function rebootBlock(file: ExpeditionFile, meta: MetaState): 'locked' | 'firmware' | null {
  if (!kernelUnlocked(file, meta)) return 'locked';
  if (meta.graduated.length < file.kernel.requireGraduated) return 'firmware';
  return null;
}

/** 지금 리부트하면 받는 커널 포인트: 펌웨어 버전 합 + 건 계약의 보너스 */
export function rebootPoints(file: ExpeditionFile, meta: MetaState): { firmware: number; contract: number; total: number } {
  const firmware = meta.graduated.reduce((a, id) => a + fusionVersion(file, skillProgress(meta, id).bestDepth), 0);
  const contract = activeContract(file, meta.kernel)?.points ?? 0;
  return { firmware, contract, total: firmware + contract };
}

/**
 * 리부트: 일곱 스킬의 검혼·트리·기록·펌웨어·혼종 칸을 비우고 커널 포인트를 받음 (설계 원칙 2: 리셋은 흡수로 — 스킬 층이 커널로 흡수됨).
 * 남는 것: 자동화 해금, 도전 달성, 계정 해금, 역대 기록, 커널 트리. 커널 트리에 따라 검혼 트리의 일부 갈래와 펌웨어 몇 개도 남음
 */
export function reboot(file: ExpeditionFile, meta: MetaState): MetaState | null {
  if (rebootBlock(file, meta)) return null;
  const k = meta.kernel;
  const gain = rebootPoints(file, meta).total;
  const keep = keptBranches(file, k);
  const records: Record<string, number> = { ...k.records };
  const skills: Record<string, SkillProgress> = {};
  for (const [id, p] of Object.entries(meta.skills)) {
    records[id] = Math.max(records[id] ?? 0, p.bestDepth);
    const tree: TreeLevels = {};
    for (const n of file.tree) if (keep.includes(n.branch) && (p.tree[n.id] ?? 0) > 0) tree[n.id] = p.tree[n.id]!;
    if (Object.keys(tree).length) skills[id] = { ...emptySkillProgress(), tree };
  }
  // 펌웨어 캐시: 혼종 칸 앞에서부터 n개는 가진 채 시작
  const cached = meta.fusionSlots.filter((id): id is string => !!id).slice(0, keptFirmware(file, k));
  const contract = activeContract(file, k);
  const next: MetaState = {
    ...meta,
    skills,
    graduated: cached,
    fusionSlots: cached,
    fusionDouble: null,
    challenge: null,
    lastRun: null,
    kernel: {
      ...k,
      points: k.points + gain,
      earned: k.earned + gain,
      reboots: k.reboots + 1,
      records,
      contract: null,
      contractsDone: contract && !k.contractsDone.includes(contract.id) ? [...k.contractsDone, contract.id] : k.contractsDone,
      fresh: true,
    },
  };
  return tidyFusion(file, next);
}

/** 커널 포인트로 커널 트리 노드 한 레벨 (못 사면 null) */
export function buyKernel(file: ExpeditionFile, meta: MetaState, nodeId: string): MetaState | null {
  const k = buyKernelNode(file, meta.kernel, nodeId);
  return k ? { ...meta, kernel: k } : null;
}

/** 커널 프로그램을 장착 (해금한 것만, null이면 뺌) */
export function setProgram(file: ExpeditionFile, meta: MetaState, id: string | null): MetaState | null {
  if (id !== null && !ownedPrograms(file, meta.kernel).some((p) => p.id === id)) return null;
  return { ...meta, kernel: { ...meta.kernel, program: id } };
}

/** 이번 바퀴의 계약을 고름 (리부트 직후, 계약이 열려 있을 때만. null이면 계약 없음) */
export function selectContract(file: ExpeditionFile, meta: MetaState, id: string | null): MetaState | null {
  const k = meta.kernel;
  if (!k.fresh || !contractsOpen(file, k)) return null;
  if (id !== null && !file.kernel.contracts.some((c) => c.id === id)) return null;
  return { ...meta, kernel: { ...k, contract: id } };
}

/** 그 스킬의 변종 형태를 켜고 끔 (그 형태의 변종이 열려 있을 때만) */
export function toggleVariant(file: ExpeditionFile, meta: MetaState, skillId: string, dir: Dir): MetaState | null {
  const k = meta.kernel;
  if (!variantOpen(file, k, dir) || !file.mainSkills.includes(skillId)) return null;
  const cur = k.variants[skillId] ?? [];
  const list = cur.includes(dir) ? cur.filter((d) => d !== dir) : [...cur, dir];
  return { ...meta, kernel: { ...k, variants: { ...k.variants, [skillId]: list } } };
}
