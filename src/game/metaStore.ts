import type { GameData } from '../core/data/gameData';
import type { ExpeditionFile, LaddersFile } from '../core/expedition/data';
import { newMeta, sanitizeMeta, type MetaState } from '../core/meta/meta';
import type { Expedition } from './sim/expedition';

/** 브라우저 저장소 키 (v2 영구 진행, 형식 버전은 MetaState.version). v1 저장(projectone.save)은 읽지 않음 */
const SAVE_STORAGE = 'projectone.v2';

/**
 * 영구 진행(검혼·트리·기록·자동화)을 들고 있다가 바뀔 때마다 브라우저에 저장하고 구독자(귀환 화면, 출정 화면, 디버그 패널)에게 알림.
 * 상태를 바꾸는 규칙은 core/meta에 있음. 진행 중인 출정(저장하지 않음)도 여기서 같이 들고 있어 디버그 패널이 볼 수 있게 함.
 */
export class MetaStore {
  private listeners: ((s: MetaState) => void)[] = [];
  state: MetaState;
  /** 진행 중인 출정 (없으면 귀환 화면 또는 훈련장) */
  expedition: Expedition | null = null;

  constructor(
    readonly data: GameData,
    readonly file: ExpeditionFile,
    readonly ladders: LaddersFile,
  ) {
    let raw: unknown = null;
    try {
      const text = localStorage.getItem(SAVE_STORAGE);
      raw = text ? JSON.parse(text) : null;
    } catch {
      // 저장소를 못 쓰거나 깨졌으면 새로 시작
    }
    this.state = sanitizeMeta(raw, file, data.raw.classDef.skills);
  }

  subscribe(fn: (s: MetaState) => void): void {
    this.listeners.push(fn);
  }

  set(next: MetaState): void {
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
    this.set(newMeta(this.file));
  }
}
