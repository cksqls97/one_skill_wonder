import audioRaw from '../../data/audio.json';
import { intentOf, type Intent } from './render3d/attackMoves';
import { enemyTypes, type EnemyAttackDef } from './sim/config';

/**
 * 보스 공격마다 다른 소리 (2026-12-25 사용자: 한 가지 소리만 되풀이되면 귀가 아픔).
 * 사용자가 고른 계열 소리(warn_<계열>, hit_<계열>)를 그대로 틀되, 공격마다 높낮이·박자(몇 번 치는지)·길이·울림만 달리합니다.
 * 공격의 성격(직선·부채꼴·고리 …)이 박자를, 그 성격 안의 순번이 높낮이와 결을 정해 공격 id마다 겹치지 않습니다.
 * 음색은 건드리지 않습니다: 파형을 깎거나 일그러뜨리거나 잘게 끊으면 고장 난 스피커처럼 들려 버린 방식입니다 (2026-12-25 플레이 피드백).
 * Phaser를 모릅니다. 값은 data/audio.json bosses, 재생은 audio.ts
 */
export type VoiceKind = Intent | 'ring';
/** 한 번 치는 것: 시작(초), 높낮이(반음), 크기 */
export interface Strike {
  at: number;
  semi: number;
  gain: number;
}
export interface Voice {
  /** 높낮이(반음). glide면 처음에 그만큼 어긋난 높이에서 미끄러져 도착함 */
  semi?: number;
  glide?: number;
  /** 첫 타격 뒤에 이어지는 타격들 (고른 소리를 처음부터 끝까지 다시 틂) */
  after?: Strike[];
  /** 부풀어 오르는 시간(초), 이 시간 뒤부터 자연스럽게 잦아듦(초, 없으면 끝까지) */
  fadeIn?: number;
  seconds?: number;
  /** 넓은 곳에서 울리는 정도 (0~1) */
  room?: number;
}
export interface BossVoices {
  /** 아주 날카로운 소리(무게중심 Hz)는 maxSemi까지 낮추고, 높은 소리를 선반 꼴로 shelfDb만큼 줄임 */
  soften: { center: number; maxSemi: number; shelfHz: number; shelfDb: number };
  /** 아주 낮은 소리(무게중심 Hz)는 maxSemi까지 올려 작은 스피커에서도 들리게 */
  raise: { center: number; maxSemi: number };
  /** 고른 소리에 견준 크기 배율 */
  gain: { warn: number; hit: number };
  /** 같은 소리가 이 시간(ms) 안에 되풀이되면 음량 배율과, 번갈아 쓰는 높낮이(센트) */
  repeat: { ms: number; scale: number; cents: number[] };
  kinds: Record<'warn' | 'hit', Record<VoiceKind, Voice>>;
  /** 같은 성격의 공격들이 차례로 쓰는 높낮이(반음)와 결 */
  pitches: number[];
  textures: Voice[];
  /** 높낮이·결을 다 쓴 뒤 한 바퀴마다 더해지는 높낮이(반음) */
  lapSemi: number;
  /** 울림: 길이(초)와 크기 */
  room: { seconds: number; gain: number };
  /** 그로기 소리가 들리게 그동안 음악을 낮춤 */
  groggy: { duck: { to: number; seconds: number } };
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
  const after = [...(base.after ?? []), ...(tex.after ?? [])];
  return {
    ...base,
    ...tex,
    semi: (base.semi ?? 0) + v.pitches[p]! + (tex.semi ?? 0) + lap * v.lapSemi,
    ...(after.length ? { after } : {}),
    room: Math.max(base.room ?? 0, tex.room ?? 0),
  };
}

// ---------- 재생 (웹 오디오) ----------

/** 소리의 밝기: 이웃한 표본의 기울기로 어림한 무게중심(Hz) */
export function brightness(x: Float32Array, rate: number): number {
  let d = 0;
  let e = 1e-12;
  for (let i = 1; i < x.length; i++) {
    d += (x[i]! - x[i - 1]!) ** 2;
    e += x[i]! ** 2;
  }
  return (Math.asin(Math.min(1, Math.sqrt(d / e) / 2)) * rate) / Math.PI;
}

/** 소리의 밝기에 따라 옮길 높낮이(반음)와, 높은 소리를 줄일지 */
export function comfort(center: number): { semi: number; shelf: boolean } {
  const { soften, raise } = bossVoices;
  if (center > soften.center) return { semi: -Math.min(soften.maxSemi, 12 * Math.log2(center / soften.center)), shelf: true };
  return { semi: center < raise.center ? Math.min(raise.maxSemi, 12 * Math.log2(raise.center / center)) : 0, shelf: false };
}
const comforts = new WeakMap<AudioBuffer, { semi: number; shelf: boolean }>();
function comfortOf(b: AudioBuffer): { semi: number; shelf: boolean } {
  let c = comforts.get(b);
  if (!c) comforts.set(b, (c = comfort(brightness(b.getChannelData(0), b.sampleRate))));
  return c;
}

/** 내보내는 곳마다 하나씩 두는 울림 */
const rooms = new WeakMap<AudioNode, AudioNode>();
function roomOf(ctx: BaseAudioContext, out: AudioNode): AudioNode {
  let r = rooms.get(out);
  if (r) return r;
  const { seconds, gain } = bossVoices.room;
  const n = Math.round(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const x = ir.getChannelData(c);
    let y = 0;
    // 부드러운 잡음이 잦아듦 (뒤로 갈수록 어두워짐)
    for (let i = 0; i < n; i++) {
      const k = i / n;
      y += (Math.random() * 2 - 1 - y) * (0.5 - 0.42 * k);
      x[i] = y * Math.exp(-6 * k) * Math.min(1, i / (ctx.sampleRate * 0.004));
    }
  }
  const conv = ctx.createConvolver();
  conv.buffer = ir;
  const g = ctx.createGain();
  g.gain.value = gain;
  conv.connect(g).connect(out);
  rooms.set(out, (r = conv));
  return r;
}

/** 고른 소리 b를 꼴 v로 틂. cents = 이번 재생의 높낮이 */
export function playVoice(ctx: BaseAudioContext, out: AudioNode, b: AudioBuffer, v: Voice, volume: number, cents = 0, at = ctx.currentTime): void {
  const calm = comfortOf(b);
  const bus = ctx.createGain();
  bus.gain.value = volume;
  if (calm.shelf) {
    const f = ctx.createBiquadFilter();
    f.type = 'highshelf';
    f.frequency.value = bossVoices.soften.shelfHz;
    f.gain.value = bossVoices.soften.shelfDb;
    bus.connect(f).connect(out);
  } else bus.connect(out);
  if (v.room) {
    const send = ctx.createGain();
    send.gain.value = v.room;
    bus.connect(send).connect(roomOf(ctx, out));
  }
  let last: AudioBufferSourceNode | null = null;
  let lastEnd = 0;
  for (const s of [{ at: 0, semi: 0, gain: 1 }, ...(v.after ?? [])]) {
    const t = at + s.at;
    const src = ctx.createBufferSource();
    src.buffer = b;
    const detune = (calm.semi + (v.semi ?? 0) + s.semi) * 100 + cents;
    src.playbackRate.setValueAtTime(2 ** ((detune + (v.glide ?? 0) * 100) / 1200), t);
    if (v.glide) src.playbackRate.exponentialRampToValueAtTime(2 ** (detune / 1200), t + GLIDE_SECONDS);
    const g = ctx.createGain();
    const rise = v.fadeIn ?? 0;
    g.gain.setValueAtTime(rise ? 0 : s.gain, t);
    if (rise) g.gain.linearRampToValueAtTime(s.gain, t + rise);
    let end = t + b.duration / 2 ** ((detune + Math.min(0, (v.glide ?? 0) * 100)) / 1200);
    if (v.seconds) {
      g.gain.setTargetAtTime(0, t + v.seconds * 0.5, v.seconds * 0.25);
      end = Math.min(end, t + v.seconds * 2.2);
    }
    src.connect(g).connect(bus);
    src.start(t);
    src.stop(end);
    if (end > lastEnd) [last, lastEnd] = [src, end];
  }
  // 다 끝나면 이어 둔 것을 풂
  last!.onended = () => bus.disconnect();
}
const GLIDE_SECONDS = 0.25;
