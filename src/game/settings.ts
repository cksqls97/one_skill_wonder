// 사용자 옵션 (Esc 메뉴의 옵션 창에서 바꿈, 브라우저에 저장). 전투·진행과 무관한 표시 설정만 둡니다.
import { DAMAGE_FORMATS, formatDamage, visualsConfig as V, type DamageFormat } from './scenes/visuals';

const NUMBER_FORMAT_STORAGE = 'projectone.damageFormat';
const FX_OPACITY_STORAGE = 'projectone.fxOpacity';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // 저장소를 못 쓰면 기본값
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 저장할 수 없으면 이번 실행에서만 바뀜
  }
}

let notation: DamageFormat = (() => {
  const saved = read(NUMBER_FORMAT_STORAGE);
  return DAMAGE_FORMATS.includes(saved as DamageFormat) ? (saved as DamageFormat) : V.damageNumbers.format;
})();

let fxOpacity: number = (() => {
  const saved = Number(read(FX_OPACITY_STORAGE));
  return V.fxOpacity.levels.includes(saved) ? saved : V.fxOpacity.levels[0]!;
})();

/** 전투 화면: 3d = V3 무대(three.js), 2d = 예전 그림 */
export type BattleView = '3d' | '2d';
const BATTLE_VIEW_STORAGE = 'projectone.battleView';
let battleView: BattleView = read(BATTLE_VIEW_STORAGE) === '2d' ? '2d' : '3d';

const SFX_VOLUME_STORAGE = 'projectone.sfxVolume';
const MUSIC_VOLUME_STORAGE = 'projectone.musicVolume';

function readVolume(key: string): number {
  const saved = read(key);
  const v = saved === null ? 1 : Number(saved);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
}

let sfxVolume = readVolume(SFX_VOLUME_STORAGE);
let musicVolume = readVolume(MUSIC_VOLUME_STORAGE);

const listeners: (() => void)[] = [];

/** 옵션이 바뀌면 부름 (화면을 다시 그릴 곳에서 등록) */
export function onSettingsChange(fn: () => void): void {
  listeners.push(fn);
}

function changed(): void {
  for (const fn of listeners) fn();
}

/** 숫자 표기 (standard: K·M·B…, scientific: 1.23e9, engineering: 지수가 3의 배수) */
export function getNotation(): DamageFormat {
  return notation;
}

export function setNotation(f: DamageFormat): void {
  if (f === notation) return;
  notation = f;
  write(NUMBER_FORMAT_STORAGE, f);
  changed();
}

/** 이펙트 투명도 (data/visuals.json fxOpacity.levels 가운데 하나) */
export function getFxOpacity(): number {
  return fxOpacity;
}

export function setFxOpacity(v: number): void {
  if (v === fxOpacity || !V.fxOpacity.levels.includes(v)) return;
  fxOpacity = v;
  write(FX_OPACITY_STORAGE, String(v));
  changed();
}

export function getBattleView(): BattleView {
  return battleView;
}

export function setBattleView(v: BattleView): void {
  if (v === battleView) return;
  battleView = v;
  write(BATTLE_VIEW_STORAGE, v);
  changed();
}

/** 효과음 음량 (0~1, 데이터의 음량에 곱함) */
export function getSfxVolume(): number {
  return sfxVolume;
}

export function setSfxVolume(v: number): void {
  sfxVolume = Math.max(0, Math.min(1, v));
  write(SFX_VOLUME_STORAGE, String(sfxVolume));
}

/** 배경 음악 음량 (0~1, 데이터의 음량에 곱함) */
export function getMusicVolume(): number {
  return musicVolume;
}

export function setMusicVolume(v: number): void {
  musicVolume = Math.max(0, Math.min(1, v));
  write(MUSIC_VOLUME_STORAGE, String(musicVolume));
}

/** 피해·DPS·데이터·코어 숫자를 지금 표기로 */
export function fmt(n: number): string {
  return formatDamage(n, notation);
}
