import type { ContractDef, ExpeditionFile, FileOverride, KernelNodeDef, ProgramDef, ShiftDef } from '../expedition/data';

/**
 * 커널 (v2 층 3, 2026-12-16 사용자 결정: 인크리멘탈의 소프트 리셋 층). Phaser·브라우저 없음.
 * 펌웨어 7개를 모으고 커널 게이트를 잡은 계정은 리부트할 수 있음: 일곱 스킬의 검혼·트리·기록·펌웨어를 비우고 커널 포인트를 받아
 * 커널 트리(영구)에 씀. 리부트할 때마다 세계가 바뀌고(네트워크 변조 shifts), 커널 프로그램(손으로 쓰는 능력)·변종 형태·계약이 열림.
 * 여기는 커널 상태만 보는 순수 함수. 리부트 자체(영구 진행을 비움)는 meta.ts
 */
export interface KernelState {
  /** 쓸 수 있는 커널 포인트, 지금까지 번 합 */
  points: number;
  earned: number;
  /** 리부트한 횟수 (네트워크 변조 단계) */
  reboots: number;
  /** 커널 트리 노드 레벨 */
  tree: Record<string, number>;
  /** 스킬마다 역대 최고 깊이 (리부트해도 남음) */
  records: Record<string, number>;
  /** 장착한 커널 프로그램 */
  program: string | null;
  /** 이번 바퀴에 건 계약, 달성한 계약 */
  contract: string | null;
  contractsDone: string[];
  /** 이번 바퀴를 아직 시작하지 않음 (리부트 직후, 계약을 걸 수 있음) */
  fresh: boolean;
  /** 스킬마다 켜 둔 변종 형태 ('a' 결투, 'b' 소탕) */
  variants: Record<string, ('a' | 'b')[]>;
}

export function newKernel(): KernelState {
  return { points: 0, earned: 0, reboots: 0, tree: {}, records: {}, program: null, contract: null, contractsDone: [], fresh: false, variants: {} };
}

export function kernelLevel(k: KernelState, id: string): number {
  return k.tree[id] ?? 0;
}

/** 산 노드와 레벨 */
function owned(file: ExpeditionFile, k: KernelState): { node: KernelNodeDef; lv: number }[] {
  return file.kernel.nodes.map((node) => ({ node, lv: kernelLevel(k, node.id) })).filter((x) => x.lv > 0);
}

/** 커널 트리의 모든 피해 배수 (커널 가속) */
export function kernelDamageMult(file: ExpeditionFile, k: KernelState): number {
  return owned(file, k).reduce((a, { node, lv }) => a * Math.pow(node.damageMult ?? 1, lv), 1);
}

/** 커널 트리의 귀환 검혼 배수 */
export function kernelSoulMult(file: ExpeditionFile, k: KernelState): number {
  return owned(file, k).reduce((a, { node, lv }) => a * Math.pow(node.soulMult ?? 1, lv), 1);
}

/** 역대 기록 구간: 리부트 전 역대 최고 기록까지 자동 조종·배속·질주를 씀 */
export function recordZone(file: ExpeditionFile, k: KernelState): boolean {
  return owned(file, k).some(({ node }) => node.recordZone);
}

/** 리부트해도 남는 검혼 트리 갈래 (예열된 코어) */
export function keptBranches(file: ExpeditionFile, k: KernelState): string[] {
  return owned(file, k).flatMap(({ node }) => node.keepBranches ?? []);
}

/** 리부트 뒤 가진 채 시작하는 펌웨어 수 (펌웨어 캐시) */
export function keptFirmware(file: ExpeditionFile, k: KernelState): number {
  return owned(file, k).reduce((a, { node, lv }) => a + (node.keepFirmware ?? 0) * lv, 0);
}

/** 커널 자동화 (자동 로그아웃·자동 업로드)를 가졌는지 */
export function kernelAuto(file: ExpeditionFile, k: KernelState, kind: 'logout' | 'upload'): boolean {
  return owned(file, k).some(({ node }) => node.auto === kind);
}

/** 계약이 열렸는지 */
export function contractsOpen(file: ExpeditionFile, k: KernelState): boolean {
  return owned(file, k).some(({ node }) => node.contracts);
}

/** 그 형태의 변종 형태가 열렸는지 */
export function variantOpen(file: ExpeditionFile, k: KernelState, dir: 'a' | 'b'): boolean {
  return owned(file, k).some(({ node }) => node.variants === dir);
}

/** 해금한 커널 프로그램 */
export function ownedPrograms(file: ExpeditionFile, k: KernelState): ProgramDef[] {
  const ids = owned(file, k).flatMap(({ node }) => (node.program ? [node.program] : []));
  return file.kernel.programs.filter((p) => ids.includes(p.id));
}

/** 장착한 커널 프로그램 (해금하지 않았으면 없음) */
export function activeProgram(file: ExpeditionFile, k: KernelState): ProgramDef | null {
  return ownedPrograms(file, k).find((p) => p.id === k.program) ?? null;
}

/** 지금 리부트 횟수에서 켜진 네트워크 변조 */
export function activeShifts(file: ExpeditionFile, reboots: number): ShiftDef[] {
  return file.kernel.shifts.filter((s) => reboots >= s.reboots);
}

/** 이번 바퀴에 건 계약 */
export function activeContract(file: ExpeditionFile, k: KernelState): ContractDef | null {
  return (k.contract && file.kernel.contracts.find((c) => c.id === k.contract)) || null;
}

/** 같은 바꿈을 n번 (곱은 n제곱, 더하기는 n배, 정하기는 그대로) */
function repeat(o: FileOverride, n: number): FileOverride {
  return o.op === 'mul' ? { ...o, value: Math.pow(o.value, n) } : o.op === 'add' ? { ...o, value: o.value * n } : o;
}

/** 커널이 출정 규칙에 거는 바꿈: 커널 트리 노드(레벨만큼) + 네트워크 변조 + 이번 바퀴의 계약 */
export function kernelOverrides(file: ExpeditionFile, k: KernelState): FileOverride[] {
  return [
    ...owned(file, k).flatMap(({ node, lv }) => (node.overrides ?? []).map((o) => repeat(o, lv))),
    ...activeShifts(file, k.reboots).flatMap((s) => s.overrides ?? []),
    ...(activeContract(file, k)?.rule ?? []),
  ];
}

/** 노드 다음 레벨 비용 */
export function kernelNodeCost(node: KernelNodeDef, level: number): number {
  return Math.ceil(node.cost.base * Math.pow(node.cost.growth, level));
}

/** 살 수 없는 이유: max 최대 레벨, requires 앞 노드 필요, points 포인트 부족 */
export function kernelNodeBlock(file: ExpeditionFile, k: KernelState, id: string): 'max' | 'requires' | 'points' | null {
  const node = file.kernel.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`알 수 없는 커널 노드: ${id}`);
  const lv = kernelLevel(k, id);
  if (lv >= node.maxLevel) return 'max';
  if (node.requires && kernelLevel(k, node.requires) <= 0) return 'requires';
  if (k.points < kernelNodeCost(node, lv)) return 'points';
  return null;
}

/** 커널 포인트로 노드 한 레벨 (못 사면 null). 프로그램 노드를 처음 사면 그 프로그램을 장착(장착한 것이 없을 때) */
export function buyKernelNode(file: ExpeditionFile, k: KernelState, id: string): KernelState | null {
  if (kernelNodeBlock(file, k, id)) return null;
  const node = file.kernel.nodes.find((n) => n.id === id)!;
  const lv = kernelLevel(k, id);
  return { ...k, points: k.points - kernelNodeCost(node, lv), tree: { ...k.tree, [id]: lv + 1 }, program: k.program ?? node.program ?? null };
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);

/** 저장에서 읽은 값 정리 */
export function sanitizeKernel(raw: unknown, file: ExpeditionFile): KernelState {
  const base = newKernel();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const tree: Record<string, number> = {};
  if (r.tree && typeof r.tree === 'object') {
    for (const [id, lv] of Object.entries(r.tree as Record<string, unknown>)) {
      const node = file.kernel.nodes.find((n) => n.id === id);
      if (node) tree[id] = Math.min(node.maxLevel, Math.floor(num(lv)));
    }
  }
  const records: Record<string, number> = {};
  if (r.records && typeof r.records === 'object') for (const [id, d] of Object.entries(r.records as Record<string, unknown>)) if (file.mainSkills.includes(id)) records[id] = Math.floor(num(d));
  const variants: Record<string, ('a' | 'b')[]> = {};
  if (r.variants && typeof r.variants === 'object') {
    for (const [id, v] of Object.entries(r.variants as Record<string, unknown>)) {
      if (file.mainSkills.includes(id) && Array.isArray(v)) variants[id] = [...new Set(v.filter((x): x is 'a' | 'b' => x === 'a' || x === 'b'))];
    }
  }
  const contractIds = file.kernel.contracts.map((c) => c.id);
  const k: KernelState = {
    points: Math.floor(num(r.points)),
    earned: Math.floor(num(r.earned)),
    reboots: Math.floor(num(r.reboots)),
    tree,
    records,
    program: typeof r.program === 'string' ? r.program : null,
    contract: typeof r.contract === 'string' && contractIds.includes(r.contract) ? r.contract : null,
    contractsDone: Array.isArray(r.contractsDone) ? [...new Set(r.contractsDone.filter((x): x is string => typeof x === 'string' && contractIds.includes(x)))] : [],
    fresh: r.fresh === true,
    variants,
  };
  // 직접 뺀 것(null)은 그대로 두고, 알 수 없는 값일 때만 가진 것의 첫 번째로
  return { ...k, program: r.program === null ? null : (activeProgram(file, k)?.id ?? ownedPrograms(file, k)[0]?.id ?? null) };
}
