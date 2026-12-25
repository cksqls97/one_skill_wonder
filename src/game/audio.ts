import type * as Phaser from 'phaser';
import audioRaw from '../../data/audio.json';
import { getSfxVolume } from './settings';

/**
 * 효과음 (2026-12-13). 소리 정의·음량·간격은 data/audio.json, 파일은 public/assets/audio/<id>.mp3 (tools/audio/generate.mjs가 생성).
 * 씬은 이벤트 이름으로 playSfx만 부릅니다. 판정·수치와 무관합니다.
 */
export interface SoundDef {
  /** 생성용: 소리 설명, 길이(초), 설명을 따르는 정도 */
  prompt: string;
  duration: number;
  influence: number;
  /** 재생 음량 (0~1, master에 곱함) */
  volume: number;
  /** 같은 소리를 다시 내기까지 최소 간격 (연사·무리 처치에서 소리가 뭉개지지 않게) */
  minGapMs: number;
  /** 높낮이 흔들림 (±센트, 같은 소리가 되풀이될 때 기계적으로 들리지 않게) */
  detune: number;
}

export interface AudioFile {
  master: number;
  model: string;
  format: string;
  /** 보스 공격 소리: 보스 종류 → 계열, 강화 보스의 높낮이(센트) */
  bosses: { rematchDetune: number; families: Record<string, string> };
  sounds: Record<string, SoundDef>;
}

export const audioConfig = audioRaw as unknown as AudioFile;

/** 스킬 시전이 아닌 게임 이벤트 소리 (스킬 시전은 cast_<스킬 id>) */
export const SFX_EVENTS = [
  'ultimate',
  'hit',
  'kill',
  'elite_kill',
  'player_hurt',
  'dodge',
  'boss_impact',
  'buy',
  'milestone',
  'form',
  'scale',
  'gate_start',
  'boss_phase',
  'groggy',
  'boss_kill',
  'gate_fail',
  'down',
] as const;
export type SfxEvent = (typeof SFX_EVENTS)[number];

/** 스킬 시전 소리 id */
export const castSfx = (skillId: string): string => `cast_${skillId}`;

/** 그로기가 끝나기 직전의 소리 (정의가 없으면 나지 않음) */
export const GROGGY_END_SFX = 'groggy_end';

const REMATCH_SUFFIX = '_re';

/** 보스 공격 소리: warn = 예고, hit = 타격. 그 계열의 소리가 없으면 타격은 공통 소리, 예고는 없음 */
export function bossSfx(kind: 'warn' | 'hit', type: string): { id: string; detune: number } | null {
  const again = type.endsWith(REMATCH_SUFFIX);
  const { families, rematchDetune } = audioConfig.bosses;
  const id = `${kind}_${families[again ? type.slice(0, -REMATCH_SUFFIX.length) : type]}`;
  if (audioConfig.sounds[id]) return { id, detune: again ? rematchDetune : 0 };
  return kind === 'hit' ? { id: 'boss_impact', detune: 0 } : null;
}

const KEY_PREFIX = 'sfx_';
const AUDIO_DIR = 'assets/audio';
/** 음소거 선택 저장 (브라우저, 진행도 완전 초기화가 지움) */
const MUTE_STORAGE = 'projectone.muted';

let muted: boolean | null = null;
/** 효과음 잠시 막기 (오버클럭 중: 전용 곡만 들리게) */
let suppressed = false;

export function setSfxSuppressed(v: boolean): void {
  suppressed = v;
}
const lastPlayed = new Map<string, number>();

export function isMuted(): boolean {
  if (muted === null) {
    try {
      muted = localStorage.getItem(MUTE_STORAGE) === '1';
    } catch {
      muted = false;
    }
  }
  return muted;
}

/** 음소거 켜기/끄기 (바뀐 값을 돌려줌) */
export function toggleMute(): boolean {
  muted = !isMuted();
  try {
    localStorage.setItem(MUTE_STORAGE, muted ? '1' : '0');
  } catch {
    // 저장하지 못해도 이번 실행에서는 적용
  }
  return muted;
}

/** 씬 preload에서: 모든 효과음을 불러옴 */
export function preloadAudio(scene: Phaser.Scene): void {
  for (const id of Object.keys(audioConfig.sounds)) scene.load.audio(KEY_PREFIX + id, `${AUDIO_DIR}/${id}.mp3`);
}

/**
 * 효과음 재생. 정의가 없거나 아직 불러오지 못한 소리, 음소거, 최소 간격 안의 되풀이는 조용히 건너뜀.
 * scale: 이번 재생의 음량 배율, detune: 더할 높낮이(센트)
 */
export function playSfx(scene: Phaser.Scene, id: SfxEvent | string, scale = 1, detune = 0): void {
  const def = audioConfig.sounds[id];
  if (!def || suppressed || isMuted() || getSfxVolume() <= 0) return;
  const key = KEY_PREFIX + id;
  if (!scene.cache.audio.exists(key)) return;
  const now = scene.game.loop.time;
  if (now - (lastPlayed.get(id) ?? -Infinity) < def.minGapMs) return;
  lastPlayed.set(id, now);
  scene.sound.play(key, {
    volume: Math.min(1, audioConfig.master * def.volume * scale * getSfxVolume()),
    detune: detune + (def.detune > 0 ? (Math.random() * 2 - 1) * def.detune : 0),
  });
}
