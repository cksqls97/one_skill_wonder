/**
 * 플레이 로그 (2026-12-13, 밸런스 분석용): 다이브 안팎의 행동과 진행을 시간순으로 브라우저에 기록.
 * 디버그 패널 '플레이 로그'에서 내려받기·복사·지우기. 판정·수치에 영향 없음.
 * 저장 키는 projectone. 접두사를 쓰지 않음: '진행도 완전 초기화'를 해도 로그는 남음 (지우기는 패널에서).
 */
const STORAGE = 'projectone-playlog';
/** 가장 많이 남기는 기록 수 (넘으면 오래된 것부터 버림) */
const MAX_ENTRIES = 40000;
/** 저장 간격 (ms) */
const SAVE_MS = 5000;

declare const __BUILD_TIME__: string;

export interface PlayLogEntry {
  /** 실제 시각 (ms, Date.now) */
  t: number;
  /** 세션 (페이지를 연 시각) */
  s: string;
  type: string;
  [key: string]: unknown;
}

const session = Date.now().toString(36);
let entries: PlayLogEntry[] | null = null;
let dirty = false;
let savedAt = 0;

function load(): PlayLogEntry[] {
  if (entries) return entries;
  entries = [];
  try {
    const text = localStorage.getItem(STORAGE);
    const raw: unknown = text ? JSON.parse(text) : null;
    if (Array.isArray(raw)) entries = raw as PlayLogEntry[];
  } catch {
    // 못 읽으면 빈 로그에서
  }
  // 개발 서버에서는 이 값이 서버를 켠 시각이라(코드를 고쳐도 그대로) 'dev'를 붙여 배포판의 빌드 시각과 구분
  const stamp = typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : '';
  const build = import.meta.env?.DEV ? `dev (서버 시작 ${stamp})` : stamp || 'dev';
  entries.push({ t: Date.now(), s: session, type: 'session', build, url: typeof location === 'undefined' ? '' : location.host + location.pathname });
  dirty = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => savePlayLog(true));
    document.addEventListener('visibilitychange', () => document.hidden && savePlayLog(true));
  }
  return entries;
}

/** 모든 기록에 붙이는 값 (장면 바로가기 중이면 spot: 장면 ID → 분석에서 실제 다이브와 구분) */
let context: Record<string, unknown> = {};

export function setLogContext(next: Record<string, unknown>): void {
  context = next;
}

/** 기록 하나 추가 (data는 JSON으로 저장할 수 있는 값만) */
export function logPlay(type: string, data: Record<string, unknown> = {}): void {
  const list = load();
  list.push({ t: Date.now(), s: session, type, ...context, ...data });
  if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
  dirty = true;
  savePlayLog(false);
}

/** 브라우저에 저장 (force가 아니면 SAVE_MS마다 한 번) */
export function savePlayLog(force: boolean): void {
  if (!dirty || !entries) return;
  const now = Date.now();
  if (!force && now - savedAt < SAVE_MS) return;
  savedAt = now;
  for (let tries = 0; tries < 4; tries++) {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(entries));
      dirty = false;
      return;
    } catch {
      // 용량이 넘치면 오래된 절반을 버리고 다시
      entries.splice(0, Math.ceil(entries.length / 2));
    }
  }
}

export function playLogEntries(): readonly PlayLogEntry[] {
  return load();
}

/** 내려받기·복사용 글 (한 줄에 기록 하나, JSON Lines) */
export function playLogText(): string {
  return load()
    .map((e) => JSON.stringify(e))
    .join('\n');
}

export function clearPlayLog(): void {
  entries = [];
  dirty = true;
  savePlayLog(true);
}

/** 숫자를 로그용으로 짧게 (유효숫자 4자리) */
export function short(n: number): number {
  return Number.isFinite(n) ? Number(n.toPrecision(4)) : 0;
}
