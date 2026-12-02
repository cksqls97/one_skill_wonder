import { evaluate, type Evaluation } from '../core/combat/evaluate';
import type { GameData } from '../core/data/gameData';
import type { Loadout } from '../core/data/types';
import type { DungeonsFile } from '../core/loot/dungeons';
import { grantItem, newProgress, sanitizeProgress, type GrantResult, type ProgressState } from '../core/progress/progress';

/** 브라우저 저장소 키 (저장 형식 버전은 ProgressState.version) */
const SAVE_STORAGE = 'projectone.save';

/**
 * 파밍 진행 상태를 들고 있다가 바뀔 때마다 브라우저에 저장하고 구독자(정비소, 던전, 디버그 패널, 게임 수치)에게 알림.
 * 상태를 바꾸는 규칙은 core/progress에 있음.
 */
export class ProgressStore {
  private listeners: ((s: ProgressState) => void)[] = [];
  state: ProgressState;

  constructor(
    readonly data: GameData,
    readonly dungeons: DungeonsFile,
  ) {
    let raw: unknown = null;
    try {
      const text = localStorage.getItem(SAVE_STORAGE);
      raw = text ? JSON.parse(text) : null;
    } catch {
      // 저장소를 못 쓰거나 깨졌으면 새로 시작 (읽을 수 없는 값은 버림)
    }
    this.state = sanitizeProgress(data, raw);
  }

  /** 지금 장비의 최종 수치 (장비가 바뀔 때만 다시 계산) */
  private evalCache: { loadout: Loadout; ev: Evaluation } | null = null;
  evaluation(): Evaluation {
    if (this.evalCache?.loadout !== this.state.loadout) this.evalCache = { loadout: this.state.loadout, ev: evaluate(this.data, this.state.loadout) };
    return this.evalCache.ev;
  }

  subscribe(fn: (s: ProgressState) => void): void {
    this.listeners.push(fn);
  }

  set(next: ProgressState): void {
    this.state = next;
    try {
      localStorage.setItem(SAVE_STORAGE, JSON.stringify(next));
    } catch {
      // 저장할 수 없으면 이번 실행에서만 유지
    }
    for (const fn of this.listeners) fn(next);
  }

  /** null이면(규칙상 할 수 없는 변경) 그대로 두고 false */
  apply(next: ProgressState | null): boolean {
    if (!next) return false;
    this.set(next);
    return true;
  }

  setLoadout(loadout: Loadout): void {
    this.set({ ...this.state, loadout });
  }

  /** 드랍 받기 (바로 저장되어 던전 중간에 나가도 잃지 않음) */
  grant(itemId: string): GrantResult {
    const { state, result } = grantItem(this.data, this.dungeons, this.state, itemId);
    this.set(state);
    return result;
  }

  /** 정비소에서 새로 켜진 세트 효과 이름 (다음 던전 입장 때 안내하고 비움, 저장하지 않음) */
  private highlights: string[] = [];
  addHighlights(names: string[]): void {
    for (const n of names) if (!this.highlights.includes(n)) this.highlights.push(n);
  }
  takeHighlights(): string[] {
    const out = this.highlights;
    this.highlights = [];
    return out;
  }

  /** 목표 세팅 고르기 (null이면 없음) */
  setTarget(buildId: string | null): void {
    this.set({ ...this.state, target: buildId });
  }

  /** 디버그: 저장 초기화 (개발용) */
  reset(): void {
    this.set(newProgress(this.data));
  }
}
