// 인물 움직임 (V3): 디딘 발은 땅에 고정하고 다리를 거기에 맞춤(역운동학). 상체는 자세를 부드럽게 섞고, 머리는 늘 바라볼 곳을 향함.
// 속도는 자리 변화에서 스스로 구하므로 부르는 쪽은 자리와 방향만 넘기면 됩니다. 기준은 docs/V3_PLAN.md '움직임과 이펙트 기준'
import * as T from 'three';
import type { Rig } from './kit';
import type { ModelId } from './models';
import type { ActionWeights, AttackMove } from './attackMoves';
import type { Collapse } from './collapse';
import { BOSS_GAIT, BOSS_IDLE, BOSS_MOVE } from './bossPoses';

const PI = Math.PI;
const TAU = PI * 2;
export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
export const smooth = (x: number): number => {
  const k = clamp(x, 0, 1);
  return k * k * (3 - 2 * k);
};
export const wrapA = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** 프레임 간격이 달라도 같은 속도로 따라가는 비율 */
export const ease = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/*
 * 자세 값(라디안): h 골반(x 기울기, y 비틀기, z 옆으로 눕기), t 몸통, n 목, r 오른팔(y 휘두름, x 들기, z 벌림, e 팔꿈치), l 왼팔,
 * g 왼다리(x 앞이 음수, z 벌림, k 무릎), j 오른다리, b 손목(칼), p 골반 옮김(몸 기준 x 왼쪽, y 위, z 앞), gl·jl 발을 드는 높이
 */
const POSE_KEYS = ['hx', 'hy', 'hz', 'tx', 'ty', 'tz', 'nx', 'ny', 'rx', 'ry', 'rz', 're', 'lx', 'ly', 'lz', 'le', 'gx', 'gz', 'gk', 'jx', 'jz', 'jk', 'bx', 'by', 'bz', 'px', 'py', 'pz', 'gl', 'jl'] as const;
type PoseKey = (typeof POSE_KEYS)[number];
type Pose = Record<PoseKey, number>;
export type PartialPose = Partial<Pose>;

const IDLE: Record<ModelId, PartialPose> = {
  hero: { hx: 0.1, hy: -0.45, tx: 0.24, ty: -0.05, nx: -0.24, ny: 0.45, rx: 0.6, ry: 0.1, rz: -0.5, re: -0.3, lx: -0.45, lz: 0.3, le: -1.05, gx: -0.72, gz: 0.18, gk: 0.86, jx: 0.32, jz: -0.22, jk: 0.5, bx: 0.55 },
  thug: { hx: 0.12, hy: 0.25, tx: 0.42, ty: 0.05, nx: -0.45, ny: -0.25, rx: -0.05, rz: -0.36, re: -1.05, lx: -0.2, lz: 0.42, le: -0.85, gx: -0.3, gz: 0.2, gk: 0.72, jx: -0.42, jz: -0.2, jk: 0.7, bx: 2.7 },
  gunner: { hx: 0.02, hy: -0.4, tx: 0.14, ty: 0.05, nx: -0.12, ny: 0.35, rx: -0.95, ry: 0.35, rz: -0.35, re: -0.75, lx: -1.25, ly: -0.5, lz: 0.1, le: -0.5, gx: -0.45, gz: 0.14, gk: 0.52, jx: 0.32, jz: -0.16, jk: 0.32, bx: 1.55, by: 0.15 },
  weaver: { hx: 0.04, hy: 0.1, tx: 0.16, nx: -0.1, ny: -0.1, rx: -0.2, rz: -0.55, re: -0.65, lx: -0.2, lz: 0.55, le: -0.65, gx: 0.02, gz: 0.05, gk: 0.3, jx: 0.24, jz: -0.05, jk: 0.42 },
  ...BOSS_IDLE,
};
/** 걸음새: 속도(몸 크기 기준, 초당)에 따른 한 바퀴 거리, 디딘 시간 비율, 발 드는 높이, 허리 높이(다리 길이 비율), 온 걸음이 되는 속도, 발 사이 폭 */
export interface Gait {
  stride: (v: number) => number;
  duty: (v: number) => number;
  lift: (v: number) => number;
  height: number;
  bob: number;
  ref: number;
  wide: number;
}
const GAIT: Partial<Record<ModelId, Gait>> = {
  hero: { stride: (v) => 44 + v * 0.27, duty: (v) => clamp(0.64 - v * 0.0021, 0.29, 0.6), lift: (v) => 2.5 + v * 0.03, height: 0.9, bob: 1.1, ref: 70, wide: 2.2 },
  thug: { stride: (v) => 30 + v * 0.3, duty: () => 0.6, lift: () => 3.2, height: 0.88, bob: 0.5, ref: 24, wide: 3.2 },
  gunner: { stride: (v) => 32 + v * 0.3, duty: () => 0.62, lift: () => 2.6, height: 0.92, bob: 0.45, ref: 24, wide: 2.4 },
  ...BOSS_GAIT,
};
/** 떠다니는 몸이 온전히 기우는 속도 */
const FLOAT_REF = 34;
/** 움직일 때 상체. w = 왼발이 앞이면 +1 (팔은 반대로 흔듦), run = 달리기 정도 */
const MOVE: Record<ModelId, (w: number, run: number) => PartialPose> = {
  hero: (w, run) => ({ hx: 0.08 + 0.16 * run, hy: -w * 0.15, tx: 0.12 + 0.2 * run, ty: w * 0.26, nx: -0.14 - 0.26 * run, ny: -w * 0.1, rx: 0.5 + 0.35 * run - w * 0.2, rz: -0.4, re: -0.35, lx: 0.1 * run + w * (0.4 + 0.45 * run), lz: 0.22, le: -0.7 - 0.5 * run, bx: 0.65 }),
  thug: (w) => ({ hx: 0.12, hy: -w * 0.12, tx: 0.4, ty: w * 0.17, nx: -0.44, ny: -w * 0.05, rx: -0.1 - w * 0.26, rz: -0.32, re: -1, lx: -0.1 + w * 0.3, lz: 0.36, le: -0.8, bx: 2.7 }),
  gunner: (w) => ({ ...IDLE.gunner, hy: -0.22 - w * 0.08, tx: 0.16, ty: w * 0.08, ny: 0.2, tz: 0 }),
  weaver: () => ({ ...IDLE.weaver, hx: 0.24, tx: 0.2, nx: -0.32, rx: 0.15, lx: 0.15, gx: 0.3, gk: 0.36, jx: 0.5, jk: 0.44 }),
  ...BOSS_MOVE,
};
export type CutSide = 'right' | 'left';
/** 베기 세 순간: 감기 → 뻗기 → 여운. right = 오른쪽에서 왼쪽으로, left = 되베기 */
const CUT: Record<CutSide, readonly [PartialPose, PartialPose, PartialPose]> = {
  right: [
    { hx: 0.2, hy: -0.9, tx: 0.36, ty: -0.75, nx: -0.35, ny: 1.35, rx: -1.15, ry: -1.75, re: -0.7, lx: -1.2, ly: 0.3, le: -0.9, gx: -0.8, gz: 0.16, gk: 1.35, jx: 0.2, jz: -0.3, jk: 1.05, bx: 1.1, by: -0.7 },
    { hx: 0.34, hy: 0.5, tx: 0.42, ty: 0.7, nx: -0.55, ny: -0.8, rx: -1.35, ry: 0.75, re: -0.04, lx: 0.9, lz: 0.7, le: -0.5, gx: -1.3, gz: 0.12, gk: 1.22, jx: 0.85, jz: -0.12, jk: 0.18, bx: 1.5, by: 0.5 },
    { hx: 0.34, hy: 0.7, tx: 0.46, ty: 0.85, nx: -0.55, ny: -1.05, rx: -1.0, ry: 1.35, re: -0.25, lx: 1.05, lz: 0.8, le: -0.4, gx: -1.3, gz: 0.12, gk: 1.25, jx: 0.85, jz: -0.12, jk: 0.16, bx: 1.3, by: 0.9 },
  ],
  left: [
    { hx: 0.3, hy: 0.75, tx: 0.46, ty: 0.75, nx: -0.5, ny: -1.1, rx: -0.75, ry: 1.3, re: -1.1, lx: 0.5, lz: 0.5, le: -0.8, gx: -0.95, gz: 0.16, gk: 1.45, jx: 0.25, jz: -0.2, jk: 1.05, bx: 0.9, by: 0.8 },
    { hx: 0.22, hy: -0.35, tx: 0.22, ty: -0.7, nx: -0.32, ny: 0.8, rx: -1.75, ry: -0.75, re: -0.04, lx: 0.5, lz: 0.9, le: -0.4, gx: -1.2, gz: 0.14, gk: 1.05, jx: 0.8, jz: -0.16, jk: 0.25, bx: 1.55, by: -0.4 },
    { hx: 0.18, hy: -0.55, tx: 0.12, ty: -0.85, nx: -0.22, ny: 1.1, rx: -2.2, ry: -1.25, re: -0.2, lx: 0.6, lz: 1, le: -0.3, gx: -1.2, gz: 0.14, gk: 1.0, jx: 0.8, jz: -0.16, jk: 0.25, bx: 1.3, by: -0.6 },
  ],
};
/** 정신을 잃음 (그로기·기절): 고개와 팔이 처지고 무릎이 풀림 */
const DAZED: PartialPose = { hx: 0.24, hy: 0, tx: 0.5, ty: 0, nx: 0.5, ny: 0.1, rx: -0.3, ry: 0, rz: -0.2, re: -0.25, lx: -0.35, ly: 0, lz: 0.22, le: -0.3, gx: -0.75, gz: 0.26, gk: 1.15, jx: -0.4, jz: -0.3, jk: 1.05, py: -2 };
/** 관절마다 자세를 따라가는 빠르기(초당): 골반이 먼저, 몸통, 팔, 손목 순으로 늦게 따라와 힘이 이어져 보임 */
const FOLLOW: Record<PoseKey, number> = Object.fromEntries(
  POSE_KEYS.map((k) => [k, { h: 20, p: 16, g: 20, j: 20, t: 17, n: 13, r: k === 're' ? 12.5 : 14.5, l: k === 'le' ? 12.5 : 14.5, b: 12 }[k[0] as 'h']]),
) as Record<PoseKey, number>;
/** 치는 동안에는 이만큼 더 바짝 따라감 */
const FOLLOW_STRIKE = 2.6;
/** 서 있을 때 무게를 옮겨 싣는 정도 (몸이 무거울수록 크게 보임) */
const SWAY = { px: 1.3, ty: 0.045, tz: 0.03, arm: 0.05 };
/** 구르기: 몸을 둥글게 만 자세 */
const TUCK: PartialPose = { hx: 0.5, tx: 0.9, nx: 0.5, rx: -0.9, rz: -0.2, re: -1.8, lx: -1.1, lz: 0.2, le: -1.8, gx: -1.9, gz: 0.1, gk: 2.2, jx: -1.6, jz: -0.1, jk: 2.2, bx: 0.9 };
/** 쓰러져 누운 자세 (등을 대고) */
const FLOORED: PartialPose = { tx: -0.1, nx: 0.25, rx: 0.2, rz: -1.1, re: -0.4, lx: 0.1, lz: 1.2, le: -0.5, gx: -0.5, gz: 0.15, gk: 0.9, jx: -0.1, jz: -0.2, jk: 0.25, bx: 1.2 };

function mix(a: PartialPose, b: PartialPose, k: number): Pose {
  const out = {} as Pose;
  for (const i of POSE_KEYS) {
    const x = a[i] ?? 0;
    out[i] = x + ((b[i] ?? 0) - x) * k;
  }
  return out;
}
/** 자세 b에 적힌 값만 k만큼 얹음 */
function overlay(p: Pose, b: PartialPose, k: number): void {
  for (const i of POSE_KEYS) {
    const v = b[i];
    if (v !== undefined) p[i] += (v - p[i]) * k;
  }
}

const V = () => new T.Vector3();
const euler = new T.Euler();
const setQ = (q: T.Quaternion, x: number, y: number, z: number, order: T.EulerOrder = 'XYZ') => q.setFromEuler(euler.set(x, y, z, order));
const hipQ = new T.Quaternion();
const q1 = new T.Quaternion();
const q2 = new T.Quaternion();
const q3 = new T.Quaternion();
const q4 = new T.Quaternion();
const basisM = new T.Matrix4();
const hipP = V();
const D = V();
const X = V();
const Y = V();
const Z = V();
const FW = V();
const IDENTITY = new T.Quaternion();
/** 발목이 땅에서 떨어진 높이, 발목에서 발볼까지 */
const HEEL = 2.9;
const BALL = 5;

interface FootStand {
  x: number;
  z: number;
  /** 뒤꿈치를 든 각도 */
  p: number;
}
interface Stand {
  h: number;
  f: [FootStand, FootStand];
}
/** 자세의 다리 각도에서 두 발 자리와 허리 높이를 구함 (자세·뼈대마다 한 번) */
const stands = new WeakMap<object, Map<number, Stand>>();
function standOf(r: Rig, p: PartialPose): Stand {
  let m = stands.get(p);
  if (!m) stands.set(p, (m = new Map()));
  const { thigh, shin, legGap, hip } = r.build;
  const known = m.get(hip);
  if (known) return known;
  const ankle = (s: number, x = 0, z = 0, k = 0): T.Vector3 => {
    setQ(q1, p.hx ?? 0, p.hy ?? 0, 0);
    const a = V().set(s * legGap, -1, 0).applyQuaternion(q1);
    q1.multiply(setQ(q2, x, 0, z));
    a.add(D.set(0, -thigh, 0).applyQuaternion(q1));
    q1.multiply(setQ(q2, k, 0, 0));
    return a.add(D.set(0, -shin, 0).applyQuaternion(q1));
  };
  const left = ankle(1, p.gx, p.gz, p.gk);
  const right = ankle(-1, p.jx, p.jz, p.jk);
  const low = Math.min(left.y, right.y);
  const foot = (a: T.Vector3): FootStand => ({ x: a.x, z: a.z, p: Math.asin(clamp((a.y - low) / BALL, 0, 0.75)) });
  const s: Stand = { h: HEEL * (r.build.foot ?? 1) - low, f: [foot(left), foot(right)] };
  m.set(hip, s);
  return s;
}
function mixStand(a: Stand, b: Stand, k: number): Stand {
  const f = (i: 0 | 1): FootStand => ({ x: a.f[i].x + (b.f[i].x - a.f[i].x) * k, z: a.f[i].z + (b.f[i].z - a.f[i].z) * k, p: a.f[i].p + (b.f[i].p - a.f[i].p) * k });
  return { h: a.h + (b.h - a.h) * k, f: [f(0), f(1)] };
}

interface Foot {
  x: number;
  z: number;
  yaw: number;
  fromX: number;
  fromZ: number;
  fromYaw: number;
  /** 옮기는 중이면 true, 진행 q, 걸음 시간(0이면 걸음 주기에서 구함) */
  swing: boolean;
  q: number;
  dur: number;
  prev: number;
  pitch: number;
  /** 몸 기준 발목 자리 */
  o: { x: number; y: number; z: number; pitch: number; yaw: number };
}
/** 뼈대마다 이어지는 움직임 상태 */
export interface MotionState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  phase: number;
  cloth: number;
  clothPhase: number;
  leg: number;
  back: boolean;
  look: number;
  go: boolean;
  feet: [Foot, Foot] | null;
  h: number | null;
  /** 관절마다 늦게 따라오는 지금 자세 (적만) */
  pose: Pose | null;
  /** 앞 프레임에 떠 있었는지 (도약) */
  air: boolean;
}
const states = new WeakMap<Rig, MotionState>();
export const motionOf = (r: Rig): MotionState | undefined => states.get(r);

function solveLeg(r: Rig, upper: T.Object3D, lower: T.Object3D, ankle: T.Object3D, side: number, foot: Foot['o'], twist: number): void {
  const { thigh, shin, legGap } = r.build;
  hipP.set(side * legGap, -1, 0).applyQuaternion(hipQ).add(r.joints.hips.position);
  D.set(foot.x, foot.y, foot.z).sub(hipP);
  const len = clamp(D.length(), 7, (thigh + shin) * 0.998);
  D.normalize();
  FW.set(Math.sin(twist), 0, Math.cos(twist));
  Y.copy(D).negate();
  X.crossVectors(Y, FW).normalize();
  Y.applyAxisAngle(X, -Math.acos(clamp((thigh * thigh + len * len - shin * shin) / (2 * thigh * len), -1, 1)));
  Z.crossVectors(X, Y);
  q1.setFromRotationMatrix(basisM.makeBasis(X, Y, Z));
  upper.quaternion.copy(q3.copy(hipQ).invert()).multiply(q1);
  lower.rotation.set(PI - Math.acos(clamp((thigh * thigh + shin * shin - len * len) / (2 * thigh * shin), -1, 1)), 0, 0);
  q1.multiply(lower.quaternion).invert();
  ankle.quaternion.copy(q1).multiply(setQ(q2, foot.pitch, foot.yaw, 0, 'YXZ'));
}
function applyUpper(r: Rig, p: Pose, lean: number, yaw: number): void {
  const j = r.joints;
  setQ(j.hips.quaternion, p.hx, p.hy, p.hz);
  if (lean) j.hips.quaternion.premultiply(q1.setFromAxisAngle(X.set(Math.cos(yaw), 0, Math.sin(yaw)), -lean));
  hipQ.copy(j.hips.quaternion);
  j.torso.rotation.set(p.tx, p.ty, p.tz);
  j.head.rotation.set(p.nx, p.ny, 0);
  j.armR.rotation.set(p.rx, p.ry, p.rz);
  j.foreR.rotation.set(p.re, 0, 0);
  j.armL.rotation.set(p.lx, p.ly, p.lz);
  j.foreL.rotation.set(p.le, 0, 0);
  r.blade?.rotation.set(p.bx, p.by, p.bz, 'YXZ');
}
function applyLegs(r: Rig, p: Pose, toe: number): void {
  const j = r.joints;
  j.thighL.rotation.set(p.gx, 0, p.gz);
  j.shinL.rotation.set(p.gk, 0, 0);
  j.footL.rotation.set(toe, 0, 0);
  j.thighR.rotation.set(p.jx, 0, p.jz);
  j.shinR.rotation.set(p.jk, 0, 0);
  j.footR.rotation.set(toe, 0, 0);
}
/** 목이 돌아가는 한도 */
const NECK = 1.35;
/** 시선: 몸통이 어떻게 비틀려도 머리는 바라보는 쪽을 향함 */
function gaze(r: Rig, lean: number, yaw: number, look: number): void {
  q1.setFromAxisAngle(X.set(Math.cos(yaw), 0, Math.sin(yaw)), -lean).multiply(setQ(q2, 0.06, look, 0, 'YXZ'));
  q1.premultiply(q2.copy(hipQ).multiply(r.joints.torso.quaternion).invert());
  const a = 2 * Math.acos(Math.min(1, Math.abs(q1.w)));
  if (a > NECK) q1.copy(q2.copy(IDENTITY).slerp(q1, NECK / a));
  r.joints.head.quaternion.copy(q1);
}
/** 달리지 않고 걷는 몸(적)의 자락이 들리는 비율 */
const WALK_CLOTH = 0.45;
/** 자락 마디마다 속도에 따라 들리는 정도 */
const CLOTH_LIFT = [0.8, 0.22, 0.12];
/** 자락: 속도를 늦게 따라가며 느리게 출렁임 */
function cloth(r: Rig, g: MotionState, v: number, dt: number): void {
  g.cloth += (v - g.cloth) * ease(5, dt);
  g.clothPhase += dt * (1.9 + g.cloth * 3.2);
  const c = g.cloth;
  r.tails.forEach((t, i) => t.forEach((b, k) => (b.rotation.x = (k ? 0.05 : (r.build.flare ?? 0.14)) + c * CLOTH_LIFT[k]! + Math.sin(g.clothPhase - k * 0.9 + i * 1.3) * (0.025 + c * 0.035) * (1 + k * 0.6))));
}

export interface MotionInput {
  /** 전투 시각(초)과 이번 프레임에 흐른 시간 */
  t: number;
  dt: number;
  /** 땅 위 자리, 바라보는 방향, 몸 크기 */
  x: number;
  z: number;
  yaw: number;
  size: number;
  /** 카메라 쪽으로 젖힘 (위에서 봐도 얼굴이 보이게) */
  lean: number;
  /** 머리만 더 돌릴 각 */
  look: number;
  /** 베기 진행 0~1 (없으면 undefined) */
  cut?: number;
  cutSide?: CutSide;
  /** 공격 동작과 그 진행 (attackMoves.ts) */
  act?: { move: AttackMove; w: ActionWeights };
  /** 정신을 잃은 정도 0~1 */
  dazed?: number;
  /** 그로기로 쓰러짐: 보스마다의 자세와 휘청임 s, 쓰러진 정도 k (collapse.ts) */
  down?: { move: Collapse; s: number; k: number };
  /** 마지막 판정 뒤 지난 시간(초): 총구 불꽃·반동 */
  kick?: number;
  /** 뛰어올라 떠 있는 높이 (땅에 있으면 0) */
  air?: number;
  /** 구르기 진행 0~1 */
  roll?: number;
  /** 쓰러져 누운 정도 0~1 */
  floored?: number;
}
/** 이보다 빨리 옮겨지면 걸은 것이 아니라 옮겨진 것 (재등장·순간 이동) */
const TELEPORT_SPEED = 1500;

function stateOf(r: Rig, s: MotionInput): MotionState {
  let g = states.get(r);
  if (!g) states.set(r, (g = { x: s.x, z: s.z, vx: 0, vz: 0, phase: 0, cloth: 0, clothPhase: Math.random() * 6, leg: 0, back: false, look: 0, go: false, feet: null, h: null, pose: null, air: false }));
  if (s.dt <= 0) return g;
  let dx = (s.x - g.x) / s.dt;
  let dz = (s.z - g.z) / s.dt;
  // 떠 있는 동안과 내려앉는 순간에는 걸음으로 치지 않음
  const flying = !!s.air || g.air;
  g.air = !!s.air;
  if (flying) g.vx = g.vz = 0;
  if (flying || Math.hypot(dx, dz) > TELEPORT_SPEED) {
    dx = dz = 0;
    g.feet = null;
  }
  const e = ease(14, s.dt);
  g.vx += (dx - g.vx) * e;
  g.vz += (dz - g.vz) * e;
  g.x = s.x;
  g.z = s.z;
  return g;
}

/** 한 프레임 움직임 */
export function animate(r: Rig, kind: ModelId, s: MotionInput): void {
  const { dt, yaw, size } = s;
  const g = stateOf(r, s);
  r.root.position.set(s.x, s.air ?? 0, s.z);
  r.root.rotation.set(0, yaw, 0);
  if (s.roll !== undefined || (s.floored ?? 0) > 0) {
    tumble(r, g, s);
    return;
  }
  const speed = Math.hypot(g.vx, g.vz) / size;
  const G = GAIT[kind];
  const mv = smooth(speed / (G?.ref ?? FLOAT_REF));
  const ahead = speed > 1 ? (g.vx * Math.sin(yaw) + g.vz * Math.cos(yaw)) / (speed * size) : 1;
  // 몸은 yaw(바라보는 쪽)를 향하고 하체만 가는 쪽으로 틀어짐. 뒤로 갈 때는 뒷걸음
  if (G) {
    const off = speed > 9 ? wrapA(Math.atan2(g.vx, g.vz) - yaw) : 0;
    if (g.back ? Math.abs(off) < 1.35 : Math.abs(off) > 1.8) g.back = !g.back;
    g.leg += (clamp(g.back ? wrapA(off + PI) : off, -1.05, 1.05) * mv - g.leg) * ease(11, dt);
  }
  g.look += (clamp(s.look, -0.9, 0.9) - g.look) * ease(10, dt);
  const run = kind === 'hero' ? smooth((speed - 40) / 90) : 0;
  const m = MOVE[kind](Math.cos(g.phase * TAU), run);
  const lean = 0.35 + 0.65 * ahead;
  for (const i of ['hx', 'tx', 'nx'] as const) m[i] = (m[i] ?? 0) * lean;
  let p = mix(IDLE[kind], m, mv);
  let st = standOf(r, IDLE[kind]);
  const breath = Math.sin(s.t * 1.7) * (1 - mv);
  p.tx += breath * 0.022;
  p.rx += breath * 0.03;
  p.lx += breath * 0.03;

  const c = s.cut ?? -1;
  const cutting = c >= 0 && c < 1;
  if (cutting) {
    const [A, B, C] = CUT[s.cutSide ?? 'right'];
    const base = p;
    const was = st;
    const seg = (a: PartialPose, b: PartialPose, x: Stand, y: Stand, q: number) => {
      p = mix(a, b, q);
      st = mixStand(x, y, q);
    };
    if (c < 0.22) seg(base, A, was, standOf(r, A), smooth(c / 0.22));
    else if (c < 0.38) seg(A, B, standOf(r, A), standOf(r, B), 1 - (1 - (c - 0.22) / 0.16) ** 2);
    else if (c < 0.66) seg(B, C, standOf(r, B), standOf(r, C), 1 - (1 - (c - 0.38) / 0.28) ** 2);
    else seg(C, base, standOf(r, C), was, smooth((c - 0.66) / 0.34));
    // 달리는 중에는 다리와 허리는 달리고 상체만 벰
    for (const i of ['hx', 'hy'] as const) p[i] += (base[i] - p[i]) * mv * 0.8;
  }
  const { act } = s;
  if (kind !== 'hero') {
    // 서 있는 동안 두 다리에 번갈아 무게를 실음
    const sway = Math.sin(s.t * 0.9) * (1 - mv) * (1 - (act?.w.k ?? 0));
    p.px += sway * SWAY.px;
    p.ty += sway * SWAY.ty;
    p.tz -= sway * SWAY.tz;
    p.rz -= Math.abs(sway) * SWAY.arm;
    p.lz += Math.abs(sway) * SWAY.arm;
  }
  if (act) {
    const { move, w } = act;
    const q = { ...p };
    overlay(q, move.wind, w.g);
    overlay(q, move.hit, w.r);
    p = mix(p, q, w.k);
    if (G && move.wind.gx !== undefined) st = mixStand(st, mixStand(standOf(r, move.wind), move.hit.gx === undefined ? st : standOf(r, move.hit), clamp(w.r, 0, 1)), clamp(Math.max(w.g, w.r), 0, 1) * w.k);
  }
  if (s.dazed) {
    overlay(p, DAZED, s.dazed);
    p.tz += Math.sin(s.t * 1.9) * 0.09 * s.dazed;
    p.px += Math.sin(s.t * 1.9) * 2 * s.dazed;
    p.nx += Math.sin(s.t * 1.9 + 0.8) * 0.08 * s.dazed;
    if (G) st = mixStand(st, standOf(r, DAZED), s.dazed);
  }
  const { down } = s;
  if (down) {
    overlay(p, down.move.stagger, down.s * (1 - down.k) * 0.8);
    p = mix(p, down.move.down, down.k);
    // 쓰러져서도 가쁘게 숨 쉬고 가끔 움찔함
    const pant = Math.sin(s.t * 3.4) * down.k;
    p.tx += pant * 0.035;
    p.nx += Math.sin(s.t * 1.3) * 0.05 * down.k;
    p.rz += Math.max(0, Math.sin(s.t * 2.3) - 0.9) * 0.8 * down.k;
  }
  if (kind !== 'hero') {
    // 관절마다 늦게 따라와, 자세가 바뀌는 순간에도 튀지 않고 힘이 몸통에서 손끝으로 이어짐
    const striking = !!act && act.w.r > 0.02 && act.w.r < 1.02;
    const now = (g.pose ??= { ...p });
    for (const i of POSE_KEYS) now[i] += (p[i] - now[i]) * ease(FOLLOW[i] * (striking ? FOLLOW_STRIKE : 1), dt);
    p = { ...now };
  }
  p.hy += g.leg * 0.8;
  p.ty -= g.leg * 0.8;
  // 떠 있는 몸은 자세의 고개 위에 시선만 더함
  if (!G) p.ny += g.look;
  const fallen = down?.k ?? 0;
  const back = s.lean * (1 - fallen);
  applyUpper(r, p, back, yaw);
  if (G && fallen < 1) {
    const { head } = r.joints;
    const limp = q4.copy(head.quaternion);
    gaze(r, back, yaw, g.look);
    head.quaternion.slerp(limp, fallen);
  }
  const strike = act ? clamp(act.w.r, 0, 1.1) * act.w.k : 0;
  cloth(r, g, Math.max(mv * Math.max(0.15, ahead) * (kind === 'hero' ? 1 : WALK_CLOTH), c > 0.15 && c < 0.6 ? 0.6 : 0), dt);
  if (!G) {
    // 떠 있는 몸: 다리는 각도 그대로
    applyLegs(r, p, 0.6 + ((down?.move.toe ?? 0.6) - 0.6) * fallen);
    r.joints.hips.position.set(p.px, r.build.hip + 9 + Math.sin(s.t * 1.5) * 1.6 + p.py - (s.dazed ?? 0) * 7, p.pz);
  } else walk(r, g, G, s, { speed, mv, run, st, p, cutting: cutting || (!!act && act.w.k > 0.5) });
  if (down && fallen > 0) layDown(r, g, p, down.move, fallen, !!G);
  // 떨어진 부품은 몸의 자리를 알아야 하므로 마지막에
  for (const o of r.movers) o.run(o.o, { t: s.t, wind: act ? act.w.g * act.w.k : 0, strike, form: act?.move.form ?? 0, kick: s.kick ?? Infinity, down: fallen, rig: r });
}

/** 땅에 닿는 관절과 그 두께 */
const TOUCH: readonly [keyof Rig['joints'], number][] = [['handL', 2.5], ['handR', 2.5], ['foreL', 2.2], ['foreR', 2.2], ['shinL', 3], ['shinR', 3], ['footL', 2.4], ['footR', 2.4], ['head', 4]];
const LEG_JOINTS = ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'] as const;
const standing = LEG_JOINTS.map(() => new T.Quaternion());
/** 쓰러진 몸: 다리를 자세 각도로 바꿔 가며, 가장 낮은 관절이 땅에 닿는 높이로 골반을 내림 */
function layDown(r: Rig, g: MotionState, p: Pose, c: Collapse, k: number, walks: boolean): void {
  const j = r.joints;
  if (walks) {
    LEG_JOINTS.forEach((n, i) => standing[i]!.copy(j[n].quaternion));
    applyLegs(r, p, c.toe ?? 0.6);
    LEG_JOINTS.forEach((n, i) => j[n].quaternion.slerp(standing[i]!, 1 - k));
  }
  const { hips } = j;
  const from = hips.position.y;
  let floor = c.hip ?? 0;
  if (c.hip === undefined) {
    hips.position.y = 0;
    hips.updateMatrixWorld(true);
    const { size, y } = groundOf(r);
    const low = (o: T.Object3D, thick: number) => (o.getWorldPosition(D).y - y) / size - thick;
    const bulk = c.bulk ?? 6;
    let min = -bulk;
    for (const [n, thick] of TOUCH) min = Math.min(min, low(j[n], thick));
    // 가슴: 몸통 관절에서 목까지의 3/4
    min = Math.min(min, (j.head.getWorldPosition(D).y - y) / size * 0.75 - bulk);
    floor = -min;
  }
  hips.position.y = c.hip === undefined ? Math.max(from + (floor - from) * k, floor) : from + (floor - from) * k;
  // 일어설 때 발은 새 자리에서 다시 디딤
  if (k > 0.6) g.feet = null;
  g.h = hips.position.y;
}
const groundOf = (r: Rig): { size: number; y: number } => ({ size: r.root.scale.y, y: r.root.position.y });

/** 발: 디딘 발은 그 자리에 두고, 뗀 발은 다음 디딜 자리로 옮김. 허리는 두 발이 닿는 높이로 */
function walk(r: Rig, g: MotionState, G: Gait, s: MotionInput, { speed, mv, run, st, p, cutting }: { speed: number; mv: number; run: number; st: Stand; p: Pose; cutting: boolean }): void {
  const { dt, yaw, size } = s;
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const L = r.build.thigh + r.build.shin;
  const heel = HEEL * (r.build.foot ?? 1);
  const ball = BALL * (r.build.foot ?? 1);
  const stride = G.stride(speed);
  const duty = G.duty(speed);
  const cycle = speed > 1 ? stride / speed : 1;
  const go = speed > (g.go ? 5 : 9);
  const legYaw = yaw + g.leg;
  const lsy = Math.sin(legYaw);
  const lcy = Math.cos(legYaw);
  const home = (i: number): [number, number] => {
    const a = st.f[i === 0 ? 0 : 1];
    const x = (a.x + ((i ? -G.wide : G.wide) - a.x) * mv) * size;
    const z = a.z * (1 - mv) * size;
    return [s.x + x * lcy + z * lsy, s.z - x * lsy + z * lcy];
  };
  if (!g.feet) {
    const make = (i: number): Foot => {
      const [x, z] = home(i);
      return { x, z, yaw, fromX: x, fromZ: z, fromYaw: yaw, swing: false, q: 1, dur: 0.2, prev: 0, pitch: 0, o: { x: 0, y: 0, z: 0, pitch: 0, yaw: 0 } };
    };
    g.feet = [make(0), make(1)];
  }
  const feet = g.feet;
  if (go && !g.go) {
    // 뒤에 있는 발부터 뗌
    const ahead = (f: Foot) => (f.x - s.x) * g.vx + (f.z - s.z) * g.vz;
    g.phase = duty - 0.02 + (ahead(feet[0]) < ahead(feet[1]) ? 0 : 0.5);
    feet.forEach((f, n) => (f.prev = (g.phase + n * 0.5) % 1));
  }
  g.go = go;
  if (go) g.phase = (g.phase + (speed * dt) / stride) % 1;
  let top = Infinity;
  feet.forEach((f, i) => {
    const [hx, hz] = home(i);
    const other = feet[i === 0 ? 1 : 0];
    const u = (g.phase + i * 0.5) % 1;
    const far = Math.hypot(f.x - s.x, f.z - s.z) / size;
    if (!f.swing) {
      const drift = Math.hypot(f.x - hx, f.z - hz) / size;
      const start = go ? (f.prev < duty && u >= duty) || (far > L * 0.72 && !other.swing) : !other.swing && (drift > (cutting ? 3 : 4.5) || Math.abs(wrapA(legYaw - f.yaw)) > 0.6);
      if (start) Object.assign(f, { swing: true, q: 0, fromX: f.x, fromZ: f.z, fromYaw: f.yaw, dur: go ? 0 : cutting ? 0.11 : 0.24 });
    }
    f.prev = u;
    let lift = 0;
    let want: number;
    if (f.swing) {
      const dur = f.dur || Math.min(0.42, (1 - duty) * cycle);
      f.q = Math.min(1, f.q + dt / dur);
      const rem = go ? (1 - f.q) * dur + (duty * cycle) / 2 : (1 - f.q) * dur * 0.5;
      const e = smooth(f.q);
      f.x = f.fromX + (hx + g.vx * rem - f.fromX) * e;
      f.z = f.fromZ + (hz + g.vz * rem - f.fromZ) * e;
      f.yaw = f.fromYaw + wrapA(legYaw + (i ? -0.12 : 0.12) - f.fromYaw) * e;
      lift = Math.sin(PI * f.q) * (go ? G.lift(speed) : 2.4);
      want = go ? (g.back ? 0.35 : f.q < 0.45 ? 0.45 + run * 0.6 : -0.22 * mv) : 0.15;
      if (f.q >= 1) f.swing = false;
    } else {
      // 몸보다 뒤에 남은 발은 뒤꿈치부터 들림
      const behind = go ? -((f.x - s.x) * g.vx + (f.z - s.z) * g.vz) / (speed * size * size) : 0;
      want = go ? smooth((behind - 3) / 13) * 0.75 : st.f[i === 0 ? 0 : 1].p * (1 - mv);
    }
    f.pitch += (want - f.pitch) * ease(f.swing ? 16 : 22, dt);
    const px = Math.max(0, f.pitch);
    const back = ball * (1 - Math.cos(px)) * size;
    const ax = f.x - s.x + Math.sin(f.yaw) * back;
    const az = f.z - s.z + Math.cos(f.yaw) * back;
    const raised = (i ? p.jl : p.gl) * (1 - mv);
    f.o = { x: (ax * cy - az * sy) / size, z: (ax * sy + az * cy) / size, y: heel + lift + raised + Math.sin(px) * ball, pitch: f.pitch, yaw: wrapA(f.yaw - yaw) };
    if (!f.swing && raised < 1) top = Math.min(top, f.o.y + 1 + Math.sqrt(Math.max(9, (L * 0.99) ** 2 - f.o.x ** 2 - f.o.z ** 2)));
  });
  // 허리: 걸음마다 두 번 살짝 오르내리고, 디딘 발이 닿는 높이를 넘지 않음
  const bob = -Math.cos((g.phase - duty / 2) * TAU * 2) * G.bob * (run > 0.5 ? 1 : -1) * mv;
  const want = Math.min(st.h + (L * G.height + heel + 1 - st.h) * mv + bob + p.py, top);
  g.h = g.h === null ? want : g.h + (want - g.h) * ease(cutting ? 30 : 20, dt);
  const j = r.joints;
  j.hips.position.set(p.px, g.h, p.pz);
  solveLeg(r, j.thighL, j.shinL, j.footL, 1, feet[0].o, (feet[0].o.yaw + g.leg) / 2);
  solveLeg(r, j.thighR, j.shinR, j.footR, -1, feet[1].o, (feet[1].o.yaw + g.leg) / 2);
}

/** 구르기와 쓰러짐: 발을 땅에 붙이지 않고 몸 전체를 돌림 (끝나면 발은 새 자리에서 다시 디딤) */
function tumble(r: Rig, g: MotionState, s: MotionInput): void {
  const down = s.floored ?? 0;
  const q = s.roll ?? 0;
  g.feet = null;
  g.go = false;
  // 구르기 앞뒤로는 달리는 자세와 섞여 말렸다가 풀림
  const tuck = s.roll === undefined ? 0 : smooth(Math.min(q, 1 - q) / 0.22);
  const p = down > 0 ? mix(IDLE.hero, FLOORED, down) : mix({ ...MOVE.hero(0, 1), gx: -0.6, gk: 0.9, jx: 0.3, jk: 0.6 }, TUCK, tuck);
  applyUpper(r, p, 0, s.yaw);
  applyLegs(r, p, 0.3);
  // 몸 가운데를 축으로 앞으로 한 바퀴 / 뒤로 눕기
  const turn = s.roll === undefined ? 0 : smooth(q) * TAU;
  const stand = r.build.hip * 0.86;
  const h = down > 0 ? stand + (5 - stand) * down : stand + (13 - stand) * tuck + Math.sin(PI * q) * 5;
  r.joints.hips.position.set(0, h, 0);
  r.joints.hips.quaternion.premultiply(setQ(q1, turn - down * 1.5, 0, 0));
  g.h = h;
  cloth(r, g, down > 0 ? 0 : 0.7, s.dt);
}
