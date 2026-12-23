import { logPlay } from './playLog';
import type { GameData } from '../core/data/gameData';
import type { ExpeditionFile, LaddersFile } from '../core/expedition/data';
import { newFlux, sanitizeFlux, spendFlux, tickFlux, type FluxState } from '../core/meta/flux';
import { effectiveFile, newMeta, sanitizeMeta, skillProgress, type MetaState } from '../core/meta/meta';
import { kernelOverrides } from '../core/meta/kernel';
import { treeOverrides } from '../core/expedition/state';
import type { Expedition } from './sim/expedition';

/** 브라우저 저장소 키 (v2 영구 진행, 형식 버전은 MetaState.version). v1 저장(projectone.save)은 읽지 않음 */
const SAVE_STORAGE = 'projectone.v2';
/** 저장 시간(타임 플럭스) 저장 키와 저장 간격 (ms): 매 프레임 바뀌는 값이라 영구 진행과 따로, 가끔만 저장 */
const FLUX_STORAGE = 'projectone.flux';
const FLUX_SAVE_MS = 3000;

/**
 * 영구 진행(검혼·트리·기록·자동화)을 들고 있다가 바뀔 때마다 브라우저에 저장하고 구독자(귀환 화면, 출정 화면, 디버그 패널)에게 알림.
 * 상태를 바꾸는 규칙은 core/meta에 있음. 진행 중인 출정(저장하지 않음)도 여기서 같이 들고 있어 디버그 패널이 볼 수 있게 함.
 */
/** 플레이 로그용: 영구 진행에서 바뀐 값만 (skills는 스킬마다 바뀐 항목만) */
function metaDiff(prev: MetaState, next: MetaState): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  const a = prev as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  for (const k of Object.keys(b)) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    if (k !== 'skills') {
      out[k] = b[k];
      continue;
    }
    const skills: Record<string, unknown> = {};
    for (const [id, p] of Object.entries(next.skills)) {
      const before = (prev.skills[id] ?? {}) as unknown as Record<string, unknown>;
      const changed = Object.entries(p as unknown as Record<string, unknown>).filter(([f, v]) => JSON.stringify(before[f]) !== JSON.stringify(v));
      if (changed.length) skills[id] = Object.fromEntries(changed);
    }
    out.skills = skills;
  }
  return Object.keys(out).length ? out : null;
}

export class MetaStore {
  private listeners: ((s: MetaState) => void)[] = [];
  state: MetaState;
  /** 진행 중인 출정 (없으면 귀환 화면 또는 훈련장) */
  expedition: Expedition | null = null;

  /** 진행 중인 출정에 걸린 도전 (보통 출정·훈련장은 null) */
  challenge: string | null = null;
  /** 저장 시간 (타임 플럭스) */
  flux: FluxState = newFlux();
  private fluxSavedAt = 0;
  /** 장면 바로가기 중이면 실제 진행 (끝나면 되돌림). 그동안 state는 장면의 진행이고 저장하지 않음 */
  private real: MetaState | null = null;
  private fileCache: { key: string; file: ExpeditionFile } | null = null;

  constructor(
    readonly data: GameData,
    /** 원본 출정 규칙 (data/expedition.json 그대로) */
    readonly baseFile: ExpeditionFile,
    readonly ladders: LaddersFile,
  ) {
    const file = baseFile;
    let raw: unknown = null;
    try {
      const text = localStorage.getItem(SAVE_STORAGE);
      raw = text ? JSON.parse(text) : null;
    } catch {
      // 저장소를 못 쓰거나 깨졌으면 새로 시작
    }
    this.state = sanitizeMeta(raw, file, data.raw.classDef.skills);
    try {
      const text = localStorage.getItem(FLUX_STORAGE);
      this.flux = sanitizeFlux(text ? JSON.parse(text) : null, file);
    } catch {
      // 못 읽으면 0에서
    }
  }

  /** 매 프레임: 떠나 있던 시간이 있으면 저장 시간에 쌓음. 쌓인 초를 돌려줌 (안내용) */
  tickFlux(nowMs: number): number {
    const before = this.flux.bank;
    this.flux = tickFlux(this.baseFile, this.flux, nowMs);
    const gained = this.flux.bank - before;
    this.saveFlux(nowMs, gained > 0);
    return gained;
  }

  /** 저장 시간을 씀. save: 바로 저장 (한꺼번에 쓰는 오프라인 빨리 감기: 받은 검혼은 바로 저장되므로, 쓴 시간도 바로 저장하지 않으면 새로 고쳐 되돌릴 수 있음) */
  spendFlux(seconds: number, save = false): void {
    this.flux = spendFlux(this.flux, seconds);
    if (save) this.saveFlux(this.flux.lastSeen, true);
  }

  /** 디버그: 저장 시간을 더함 (상한까지) */
  addFlux(seconds: number): void {
    this.flux = { ...this.flux, bank: Math.max(this.flux.bank, Math.min(this.baseFile.flux.capSeconds, this.flux.bank + seconds)) };
    this.saveFlux(this.flux.lastSeen, true);
    this.touch();
  }

  private saveFlux(nowMs: number, force: boolean): void {
    if (!force && nowMs - this.fluxSavedAt < FLUX_SAVE_MS) return;
    this.fluxSavedAt = nowMs;
    try {
      localStorage.setItem(FLUX_STORAGE, JSON.stringify(this.flux));
    } catch {
      // 저장할 수 없으면 이번 실행에서만
    }
  }

  /** 지금 쓰는 출정 규칙: 원본 + 달성한 도전의 보상 + (도전 출정 중이면) 그 도전의 규칙 */
  get file(): ExpeditionFile {
    return this.fileFor(this.expedition ? this.challenge : null);
  }

  /** 도전 challengeId를 건 출정의 규칙 (null이면 보통 출정) */
  fileFor(challengeId: string | null): ExpeditionFile {
    const k = this.state.kernel;
    // 지금 스킬이 켠 특별 보스 보상 프로토콜
    const extra = treeOverrides(this.baseFile, skillProgress(this.state, this.state.current).tree);
    const key = `${this.state.challengesDone.join(',')}|${challengeId ?? ''}|${JSON.stringify(k.tree)}|${k.reboots}|${k.contract ?? ''}|${JSON.stringify(extra)}`;
    if (this.fileCache?.key !== key) this.fileCache = { key, file: effectiveFile(this.baseFile, this.state.challengesDone, challengeId, [...kernelOverrides(this.baseFile, k), ...extra]) };
    return this.fileCache.file;
  }

  subscribe(fn: (s: MetaState) => void): void {
    this.listeners.push(fn);
  }

  /** 장면 바로가기 중인지: 이 동안의 변경은 저장도 기록도 하지 않음 */
  get trial(): boolean {
    return this.real !== null;
  }

  /** 장면 바로가기 시작: 실제 진행을 따로 두고 장면의 진행으로 바꿈 */
  beginTrial(state: MetaState): void {
    this.real ??= this.state;
    this.state = state;
    this.touch();
  }

  /** 장면 바로가기 끝: 실제 진행으로 되돌림 */
  endTrial(): void {
    if (!this.real) return;
    this.state = this.real;
    this.real = null;
    this.touch();
  }

  set(next: MetaState): void {
    if (this.real) {
      this.state = next;
      this.touch();
      return;
    }
    const diff = metaDiff(this.state, next);
    if (diff) logPlay('meta', diff);
    this.state = next;
    try {
      localStorage.setItem(SAVE_STORAGE, JSON.stringify(next));
    } catch {
      // 저장할 수 없으면 이번 실행에서만 유지
    }
    for (const fn of this.listeners) fn(next);
  }

  /** null이면(규칙상 할 수 없는 변경) 그대로 두고 false */
  apply(next: MetaState | null): boolean {
    if (!next) return false;
    this.set(next);
    return true;
  }

  /** 출정 상태가 바뀜 (구매·깊이): 저장하지 않고 구독자에게만 알림 */
  touch(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  /** 디버그: 영구 진행 초기화 */
  reset(): void {
    this.set(newMeta(this.baseFile));
  }
}
