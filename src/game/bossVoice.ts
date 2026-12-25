import audioRaw from '../../data/audio.json';
import { intentOf, type Intent } from './render3d/attackMoves';
import { enemyTypes, type EnemyAttackDef } from './sim/config';

/**
 * 보스 공격마다 다른 소리 (2026-12-25 사용자: 한 가지 소리만 되풀이되면 귀가 아픔).
 * 사용자가 고른 계열 소리(warn_<계열>, hit_<계열>) 하나에서 공격마다의 소리를 실행 중에 만들어 냅니다:
 * 공격의 성격(직선·부채꼴·고리 …)이 큰 꼴을, 그 성격 안의 순번이 높낮이와 결을 정해 공격 id마다 겹치지 않습니다.
 * 파형 계산만 하고 Phaser를 모릅니다. 값은 data/audio.json bosses, 재생은 audio.ts
 */
export type VoiceKind = Intent | 'ring';
export interface Voice {
  /** 높낮이(반음). glide면 그만큼 미끄러져 도착함 */
  semi?: number;
  glide?: number;
  /** 길이(초), 처음 커지는 시간, 잦아드는 시간 */
  seconds?: number;
  fadeIn?: number;
  tail?: number;
  /** 이보다 높은·낮은 소리를 깎음(Hz) */
  low?: number;
  high?: number;
  /** 되울림: 간격(초), 횟수, 한 번마다 남는 비율 */
  echo?: { gap: number; n: number; fade: number };
  /** 떨림: 초당 횟수, 깊이 */
  trem?: { hz: number; depth: number };
  /** 앞머리를 gap초씩 n번 끊어 되풀이한 뒤 이어짐 */
  stutter?: { gap: number; n: number };
  /** 거꾸로 부풀어 오르는 도입(초) */
  swell?: number;
  /** 일그러뜨림: 낮은 소리에 배음을 만들어 작은 스피커에서도 들리게 */
  drive?: number;
  /** 길이는 그대로 두고 옥타브만큼 올린 겹 */
  lift?: { octaves: number; gain: number };
}
export interface BossVoices {
  /** 이 이상 밝은 소리(무게중심 Hz)는 낮춰서 씀, 모든 소리에서 깎는 높은 소리(Hz) */
  soften: { center: number; maxOctaves: number; low: number };
  /** 이보다 어두운 소리(Hz)는 작은 스피커에서 안 들리므로 배음과 한 옥타브 위 겹을 더함. high = 모든 소리에서 깎는 낮은 울림(Hz) */
  body: { center: number; drive: number; lift: { octaves: number; gain: number }; high: number };
  /** 고른 소리에 견준 크기(dB) */
  gain: { warn: number; hit: number };
  /** 같은 소리가 이 시간(ms) 안에 되풀이되면 음량 배율과, 번갈아 쓰는 높낮이(센트) */
  repeat: { ms: number; scale: number; cents: number[] };
  kinds: Record<'warn' | 'hit', Record<VoiceKind, Voice>>;
  /** 같은 성격의 공격들이 차례로 쓰는 높낮이(반음)와 결 */
  pitches: number[];
  textures: Voice[];
  /** 높낮이·결을 다 쓴 뒤 한 바퀴마다 더해지는 변화 */
  lap: { semi: number; seconds: number };
  /** 그로기 소리: 고른 소리의 낮은 울림에 들리는 배음을 더함. loud = 목표 크기(dB) */
  groggy: { voice: Voice; loud: number; duck: { to: number; seconds: number } };
}
interface BossSfxFile {
  rematchDetune: number;
  families: Record<string, string>;
  voices: BossVoices;
}
const file = (audioRaw as unknown as { bosses: BossSfxFile }).bosses;
export const bossVoices = file.voices;

const REMATCH_SUFFIX = '_re';
export const isRematch = (type: string): boolean => type.endsWith(REMATCH_SUFFIX);
export const familyOf = (type: string): string | undefined => file.families[isRematch(type) ? type.slice(0, -REMATCH_SUFFIX.length) : type];

export const voiceKind = (a: EnemyAttackDef): VoiceKind => (a.shape === 'ring' && !a.pull && !a.lunge ? 'ring' : intentOf(a));

/** 계열마다 공격 id → 성격과 그 성격 안의 순번 (그 계열의 모습으로 나오는 모든 보스의 공격) */
const slots = new Map<string, Map<string, { kind: VoiceKind; index: number }>>();
export function voiceSlots(family: string): Map<string, { kind: VoiceKind; index: number }> {
  let m = slots.get(family);
  if (m) return m;
  slots.set(family, (m = new Map()));
  const count = new Map<VoiceKind, number>();
  for (const [type, def] of Object.entries(enemyTypes)) {
    if (familyOf(type) !== family && !(def.disguise && familyOf(def.disguise.as) === family)) continue;
    for (const a of def.attacks ?? []) {
      if (m.has(a.id)) continue;
      const kind = voiceKind(a);
      const index = count.get(kind) ?? 0;
      count.set(kind, index + 1);
      m.set(a.id, { kind, index });
    }
  }
  return m;
}

/** 공격 하나의 소리 꼴 */
export function voiceFor(when: 'warn' | 'hit', family: string, attackId: string): Voice | null {
  const slot = voiceSlots(family).get(attackId);
  if (!slot) return null;
  const v = bossVoices;
  const base = v.kinds[when][slot.kind];
  const [np, nt] = [v.pitches.length, v.textures.length];
  const p = slot.index % np;
  const row = Math.floor(slot.index / np);
  const lap = Math.floor(row / nt);
  // 이웃한 순번끼리는 높낮이와 결이 함께 달라짐
  const tex = v.textures[(row + p) % nt]!;
  return { ...base, ...tex, semi: (base.semi ?? 0) + v.pitches[p]! + (tex.semi ?? 0) + lap * v.lap.semi, seconds: (base.seconds ?? 1) * v.lap.seconds ** lap };
}

// ---------- 파형 ----------

const semis = (n: number): number => 2 ** (n / 12);
function lowpass(x: Float32Array, hz: number, rate: number): void {
  const k = 1 - Math.exp((-2 * Math.PI * Math.min(hz, rate * 0.45)) / rate);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let i = 0; i < x.length; i++) x[i] = y += (x[i]! - y) * k;
  }
}
function highpass(x: Float32Array, hz: number, rate: number): void {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / rate);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let i = 0; i < x.length; i++) {
      y += (x[i]! - y) * k;
      x[i] = x[i]! - y;
    }
  }
}
/** 들리는 크기(dB): 아주 낮은 울림은 빼고, 소리가 있는 부분만 */
export function loudness(x: Float32Array, rate: number): number {
  const y = x.slice();
  highpass(y, HEARD_FROM, rate);
  let peak = 0;
  const win = Math.max(1, Math.round(rate * 0.05));
  const levels: number[] = [];
  for (let i = 0; i < y.length; i += win) {
    let s = 0;
    const end = Math.min(y.length, i + win);
    for (let j = i; j < end; j++) s += y[j]! ** 2;
    levels.push(s / (end - i));
    peak = Math.max(peak, s / (end - i));
  }
  const on = levels.filter((l) => l > peak * 0.03);
  return 10 * Math.log10(on.reduce((s, l) => s + l, 0) / Math.max(1, on.length) + 1e-12);
}
const HEARD_FROM = 110;
/** 소리의 밝기: 영점을 지나는 횟수와 기울기로 어림한 무게중심(Hz) */
export function brightness(x: Float32Array, rate: number): number {
  let d = 0;
  let e = 1e-12;
  for (let i = 1; i < x.length; i++) {
    d += (x[i]! - x[i - 1]!) ** 2;
    e += x[i]! ** 2;
  }
  return (Math.asin(Math.min(1, Math.sqrt(d / e) / 2)) * rate) / Math.PI;
}
/** 길이를 지키며 높낮이만 옮김: 짧은 조각을 다른 빠르기로 읽어 겹쳐 이음 */
function shift(x: Float32Array, ratio: number, rate: number): Float32Array {
  const out = new Float32Array(x.length);
  const grain = Math.round(rate * 0.08);
  const hop = grain >> 1;
  for (let at = 0; at < x.length; at += hop)
    for (let i = 0; i < grain && at + i < x.length; i++) {
      const p = at + i * ratio;
      const j = Math.floor(p);
      if (j + 1 >= x.length) break;
      out[at + i] = out[at + i]! + (x[j]! + (x[j + 1]! - x[j]!) * (p - j)) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / grain));
    }
  return out;
}

/** 소리가 실제로 시작하는 곳: 앞의 조용한 부분을 건너뛰어야 판정 순간과 맞고 짧게 잘라도 남음 */
function onset(x: Float32Array, rate: number): number {
  const win = Math.max(1, Math.round(rate * 0.01));
  const level: number[] = [];
  for (let i = 0; i < x.length; i += win) {
    let s = 0;
    for (let j = i; j < Math.min(x.length, i + win); j++) s = Math.max(s, Math.abs(x[j]!));
    level.push(s);
  }
  const top = Math.max(...level);
  return Math.max(0, level.findIndex((l) => l >= top * 0.45) - 1) * win;
}

/** 고른 소리 하나를 꼴 v로 바꿈. loud = 맞출 크기(dB) */
export function render(raw: Float32Array, rate: number, v: Voice, loud: number): Float32Array {
  const { soften, body } = bossVoices;
  const source = raw.subarray(onset(raw, rate));
  const bright = brightness(source, rate);
  const calm = bright > soften.center ? -12 * Math.min(soften.maxOctaves, Math.log2(bright / soften.center)) : 0;
  const dull = bright < body.center;
  const lift = v.lift ?? (dull ? body.lift : null);
  const drive = Math.max(v.drive ?? 0, dull ? body.drive : 0);
  const total = Math.round((v.seconds ?? source.length / rate) * rate);
  // 높낮이: 읽는 빠르기를 바꿈. 미끄러짐은 앞 0.3초 동안
  let x: Float32Array = new Float32Array(total);
  const cut = v.stutter ? Math.round(v.stutter.gap * rate) : 0;
  const skips = v.stutter ? v.stutter.n * cut : 0;
  const read = (n: number, into: Float32Array, from: number): void => {
    let p = 0;
    for (let i = 0; i < n && from + i < into.length; i++) {
      const j = Math.floor(p);
      if (j + 1 >= source.length) break;
      into[from + i] = source[j]! + (source[j + 1]! - source[j]!) * (p - j);
      p += semis(calm + (v.semi ?? 0) - (v.glide ?? 0) * Math.max(0, 1 - i / (rate * 0.3)));
    }
  };
  for (let k = 0; k < (v.stutter?.n ?? 0); k++) {
    const part = new Float32Array(cut);
    read(cut, part, 0);
    for (let i = 0; i < cut; i++) if (k * cut + i < total) x[k * cut + i] = part[i]! * Math.min(1, ((cut - i) / cut) * 3) * 0.8;
  }
  read(total - skips, x, skips);
  const tail = v.tail ?? Infinity;
  const rise = v.fadeIn ?? 0.002;
  for (let i = 0; i < total; i++) {
    const t = i / rate;
    const hold = Math.max(0, t - skips / rate - rise - tail * 0.5);
    x[i] = x[i]! * Math.min(1, t / rise) * Math.exp(-hold / tail) * (1 - (v.trem?.depth ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (v.trem?.hz ?? 0) * t)));
  }
  if (lift) {
    const up = shift(x, 2 ** lift.octaves, rate);
    for (let i = 0; i < total; i++) x[i] = x[i]! + up[i]! * lift.gain;
  }
  if (drive) {
    let peak = 1e-6;
    for (const s of x) peak = Math.max(peak, Math.abs(s));
    for (let i = 0; i < total; i++) x[i] = Math.tanh((x[i]! / peak) * drive);
  }
  if (v.swell) {
    const n = Math.round(v.swell * rate);
    const y = new Float32Array(total + n);
    for (let i = 0; i < n; i++) y[i] = (x[n - i] ?? 0) * (i / n) ** 2 * 0.7;
    y.set(x, n);
    x = y;
  }
  if (v.echo) {
    const gap = Math.round(v.echo.gap * rate);
    const y = new Float32Array(x.length + gap * v.echo.n);
    for (let k = 0; k <= v.echo.n; k++) for (let i = 0; i < x.length; i++) y[k * gap + i] = y[k * gap + i]! + x[i]! * v.echo.fade ** k;
    x = y;
  }
  lowpass(x, Math.min(v.low ?? soften.low, soften.low), rate);
  highpass(x, Math.max(v.high ?? 0, body.high), rate);
  // 크기를 맞추고, 넘치는 꼭대기는 부드럽게 누름. 끝은 딱 끊기지 않게
  const gain = 10 ** ((loud - loudness(x, rate)) / 20);
  const out = Math.round(rate * 0.03);
  for (let i = 0; i < x.length; i++) x[i] = limit(x[i]! * gain) * Math.min(1, (x.length - 1 - i) / out);
  return x;
}
/** 0.7까지는 그대로, 그 위는 1에 닿지 않게 눌러 줌 */
const limit = (s: number): number => {
  const a = Math.abs(s);
  return a <= 0.7 ? s : Math.sign(s) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
};
