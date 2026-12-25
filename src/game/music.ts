import audioRaw from '../../data/audio.json';
import { isMuted } from './audio';
import { getMusicVolume } from './settings';

/**
 * 배경 음악 (2026-12-16). 곡 배치·음량은 data/audio.json music, 파일은 public/assets/music/<id>.mp3.
 * 한 곡이 수 MB라 첫 화면에서 모두 불러오지 않고 필요한 곡만 통째로 받아 재생합니다(Phaser 로더를 쓰지 않음).
 * 흘려 재생하면 곡마다 연결을 하나씩 붙잡아, 여섯 곡(브라우저의 서버당 연결 한계)을 넘기면 다음 곡이 시작하지 못합니다.
 * 보스 곡은 보스가 나오는 순간 바로 들려야 하므로, 다음에 만날 보스의 곡을 미리 받아 둡니다(primeMusic).
 * 씬은 지금 나와야 할 곡 id로 setMusic만 부릅니다. 판정·수치와 무관합니다.
 */
export interface MusicFile {
  /** 배경 음악 전체 음량 (효과음보다 작게) */
  volume: number;
  /** 곡이 바뀔 때 겹쳐 넘어가는 시간 */
  fadeMs: number;
  /** 보스 곡으로 넘어갈 때의 시간 (보스가 나오는 순간 바로 들리게 짧게) */
  bossFadeMs: number;
  /** 로그아웃 화면 곡 */
  logout: string;
  /** 오버클럭(배속) 중에는 이 곡만 */
  overclock: string;
  /** 축척 id → 소탕 구간 곡 */
  scales: Record<string, string>;
  /** 방화벽 보스 sprite → 보스 곡 (나올 때마다 처음부터) */
  bosses: Record<string, string>;
  /** 곡 id → 곡마다 음량 (곡 사이 크기 차이 보정) */
  tracks: Record<string, { name: string; volume: number; /** 처음 재생할 때 건너뛰는 조용한 도입부(초). 되풀이할 때는 처음부터 */ start?: number }>;
}

export const musicConfig = (audioRaw as unknown as { music: MusicFile }).music;

/** 다이브에서 지금 나와야 할 곡: 배속 중이면 전용 곡만, 방화벽이면 그 보스 곡, 아니면 그 축척의 곡 */
export function diveTrack(m: MusicFile, s: { overclock: boolean; bossSprite?: string | null; scaleId: string }): string | null {
  if (s.overclock) return m.overclock;
  if (s.bossSprite && m.bosses[s.bossSprite]) return m.bosses[s.bossSprite]!;
  return m.scales[s.scaleId] ?? null;
}

const MUSIC_DIR = 'assets/music';
/** 배경 음악만 끄기 (브라우저 저장, 진행도 완전 초기화가 지움) */
const OFF_STORAGE = 'projectone.musicOff';
const TICK_MS = 50;

interface Playing {
  el: HTMLAudioElement;
  /** 곡을 다 받아 재생할 수 있음 */
  ready: boolean;
  /** 지금 음량 비율 (0~1, 겹쳐 넘어가는 중) */
  gain: number;
}

const players = new Map<string, Playing>();
let current: string | null = null;
let preview: string | null = null;
let off: boolean | null = null;
let timer: number | null = null;
let blocked = false;

export function isMusicOff(): boolean {
  if (off === null) {
    try {
      off = localStorage.getItem(OFF_STORAGE) === '1';
    } catch {
      off = false;
    }
  }
  return off;
}

export function toggleMusic(): boolean {
  off = !isMusicOff();
  try {
    localStorage.setItem(OFF_STORAGE, off ? '1' : '0');
  } catch {
    // 저장하지 못해도 이번 실행에서는 적용
  }
  start();
  return off;
}

const silent = () => isMuted() || isMusicOff();

function tryPlay(p: Playing): void {
  p.el.play().then(
    () => {
      blocked = false;
    },
    () => {
      // 브라우저가 첫 입력 전 재생을 막음 → 첫 클릭·키 입력 때 다시
      if (blocked) return;
      blocked = true;
      const retry = () => {
        window.removeEventListener('pointerdown', retry);
        window.removeEventListener('keydown', retry);
        blocked = false;
        start();
      };
      window.addEventListener('pointerdown', retry);
      window.addEventListener('keydown', retry);
    },
  );
}

let tickedAt = 0;

function tick(): void {
  // 가려진 탭에서는 브라우저가 이 타이머를 1초에 한 번까지 늦추므로, 지난 시간만큼 한꺼번에 움직임
  const now = performance.now();
  const ms = Math.max(TICK_MS, now - tickedAt);
  tickedAt = now;
  const want = silent() ? null : (preview ?? current);
  const step = ms / Math.max(TICK_MS, want && isBossTrack(want) ? musicConfig.bossFadeMs : musicConfig.fadeMs);
  // 낮춤: 빠르게 내렸다가 천천히 돌아옴
  const low = now < ducked.until ? ducked.to : 1;
  duck = low < duck ? Math.max(low, duck - ms / DUCK_MS.down) : Math.min(low, duck + ms / DUCK_MS.up);
  let busy = duck !== 1 || low !== 1;
  for (const [id, p] of players) {
    const target = id === want ? 1 : 0;
    if (p.gain !== target) {
      p.gain = target > p.gain ? Math.min(1, p.gain + step) : Math.max(0, p.gain - step);
      busy = true;
    }
    p.el.volume = Math.min(1, musicConfig.volume * (musicConfig.tracks[id]?.volume ?? 1) * p.gain * duck * getMusicVolume());
    if (target === 1 && p.ready && p.el.paused && !blocked) tryPlay(p);
    if (target === 0 && p.gain === 0 && !p.el.paused) p.el.pause();
  }
  if (!busy && timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function start(): void {
  if (timer !== null) return;
  tickedAt = performance.now();
  timer = window.setInterval(tick, TICK_MS);
}

/** 중요한 소리가 들리게 음악을 잠깐 낮춤: 지금 배율, 목표와 끝나는 시각 */
const DUCK_MS = { down: 120, up: 700 };
let duck = 1;
let ducked = { to: 1, until: 0 };
export function duckMusic(o: { to: number; seconds: number }): void {
  ducked = { to: o.to, until: performance.now() + o.seconds * 1000 };
  start();
}

const isBossTrack = (id: string): boolean => Object.values(musicConfig.bosses).includes(id);

function request(id: string | null, restart: boolean): void {
  if (!id || !musicConfig.tracks[id]) return;
  const from = musicConfig.tracks[id]!.start ?? 0;
  let p = players.get(id);
  if (!p) {
    const el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0;
    p = { el, ready: false, gain: 0 };
    players.set(id, p);
    void download(id, p, from);
    if (players.size === 1) document.addEventListener('visibilitychange', start);
  } else if (restart && p.ready && p.gain === 0) p.el.currentTime = from;
}

async function download(id: string, p: Playing, from: number): Promise<void> {
  const url = `${MUSIC_DIR}/${id}.mp3`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    p.el.src = URL.createObjectURL(await res.blob());
  } catch {
    // 통째로 받지 못하면 흘려 재생
    p.el.src = url;
  }
  if (from) p.el.currentTime = from;
  p.ready = true;
  start();
}

/** 곧 나올 곡들을 미리 받아 둠 (소리는 내지 않음) */
export function primeMusic(ids: readonly string[]): void {
  for (const id of ids) if (!players.has(id)) request(id, false);
}

/**
 * 지금 나와야 할 곡을 알림 (매 프레임 불러도 됨: 같은 곡이면 아무것도 안 함). null이면 음악을 끔.
 * 보스 곡은 나올 때마다 처음부터, 그 밖의 곡은 멈췄던 자리에서 이어짐
 */
export function setMusic(id: string | null): void {
  if (id === current) {
    if (id && timer === null && !silent() && players.get(id)?.el.paused && !blocked) start();
    return;
  }
  current = id;
  request(id, !!id && isBossTrack(id));
  start();
}

/** 지금 나와야 할 곡 (화면 점검 도구가 봄) */
export function currentMusic(): string | null {
  return current;
}

/** 지금 곡이 실제로 들리는 상태 (화면 점검 도구가 봄) */
export function musicState(): { id: string | null; time: number; gain: number; paused: boolean; ready: number; primed: string[] } {
  const p = current ? players.get(current) : undefined;
  return { id: current, time: p?.el.currentTime ?? 0, gain: p?.gain ?? 0, paused: p?.el.paused ?? true, ready: p?.el.readyState ?? 0, primed: [...players.keys()] };
}

/** 디버그 패널: 곡을 골라 들어 봄 (null이면 원래 곡으로) */
export function previewMusic(id: string | null): void {
  preview = id;
  request(id, true);
  start();
}

/** 음소거가 바뀌었을 때 바로 반영 */
export function refreshMusic(): void {
  start();
}
