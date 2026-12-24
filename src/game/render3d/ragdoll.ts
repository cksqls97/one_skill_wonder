// 쓰러지는 몸 (V3): 죽는 순간의 자세와 속도에서 이어받아 관절마다 무게로 무너짐 (정해 둔 쓰러짐 동작이 없음)
import * as T from 'three';
import type { Joints, Rig } from './kit';

const GRAVITY = 560;
const SUBSTEPS = 2;
const ITERATIONS = 7;
/** 균형을 잃는 동안(초)과 그 힘 */
const TOPPLE_SECONDS = 0.8;
const TOPPLE_FORCE = 620;

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const A = V();
const B = V();
const X = V();
const Y = V();
const Z = V();
const M = new T.Matrix4();
const Q = new T.Quaternion();
const UP = V(0, 1, 0);

type JointName = 'hL' | 'hR' | 'kL' | 'kR' | 'aL' | 'aR' | 'sL' | 'sR' | 'eL' | 'eR' | 'wL' | 'wR' | 'neck' | 'top';
type LimbName = Exclude<keyof Joints, 'hips' | 'torso' | 'handL' | 'handR' | 'footL' | 'footR'>;
type BodyName = 'hips' | 'torso' | LimbName;
/** 관절: 땅에 닿는 두께, 맞은 힘을 받는 비율, 뼈대의 어느 관절인지 (top = 머리 꼭대기) */
const JOINTS: Record<JointName, [number, number, keyof Joints]> = {
  hL: [3.4, 0.6, 'thighL'],
  hR: [3.4, 0.6, 'thighR'],
  kL: [2.2, 0.35, 'shinL'],
  kR: [2.2, 0.35, 'shinR'],
  aL: [2.4, 0.08, 'footL'],
  aR: [2.4, 0.08, 'footR'],
  sL: [3, 1, 'armL'],
  sR: [3, 1, 'armR'],
  eL: [1.6, 0.8, 'foreL'],
  eR: [1.6, 0.8, 'foreR'],
  wL: [1.6, 0.6, 'handL'],
  wR: [1.6, 0.6, 'handR'],
  neck: [3, 1.05, 'head'],
  top: [3, 1.2, 'head'],
};
const NAMES = Object.keys(JOINTS) as JointName[];
const HEAD_TOP = 9;
/** 뼈, 부모, 뼈가 향하는 두 관절 */
const LIMBS: [LimbName, BodyName, JointName, JointName][] = [
  ['thighL', 'hips', 'hL', 'kL'],
  ['shinL', 'thighL', 'kL', 'aL'],
  ['thighR', 'hips', 'hR', 'kR'],
  ['shinR', 'thighR', 'kR', 'aR'],
  ['armL', 'torso', 'sL', 'eL'],
  ['foreL', 'armL', 'eL', 'wL'],
  ['armR', 'torso', 'sR', 'eR'],
  ['foreR', 'armR', 'eR', 'wR'],
  ['head', 'torso', 'neck', 'top'],
];
/** 길이를 지키는 막대: 두 관절, 뻣뻣함 (몸통은 조금 무르게) */
const STICKS: [JointName, JointName, number][] = [
  ['hL', 'hR', 1],
  ['sL', 'sR', 1],
  ['hL', 'sL', 0.7],
  ['hR', 'sR', 0.7],
  ['hL', 'sR', 0.7],
  ['hR', 'sL', 0.7],
  ['neck', 'sL', 1],
  ['neck', 'sR', 1],
  ['neck', 'hL', 0.7],
  ['neck', 'hR', 0.7],
  ['sL', 'eL', 1],
  ['eL', 'wL', 1],
  ['sR', 'eR', 1],
  ['eR', 'wR', 1],
  ['hL', 'kL', 1],
  ['kL', 'aL', 1],
  ['hR', 'kR', 1],
  ['kR', 'aR', 1],
  ['neck', 'top', 1],
];

function basis(l: T.Vector3, r: T.Vector3, low: T.Vector3, high: T.Vector3, q: T.Quaternion): T.Quaternion {
  X.subVectors(l, r);
  Y.subVectors(high, low).normalize();
  Z.crossVectors(X, Y).normalize();
  X.crossVectors(Y, Z);
  return q.setFromRotationMatrix(M.makeBasis(X, Y, Z));
}
const record = <K extends string, U>(keys: readonly K[], f: (k: K) => U): Record<K, U> => Object.fromEntries(keys.map((k) => [k, f(k)])) as Record<K, U>;

export class Ragdoll {
  /** 관절 자리 (뼈대 뿌리 기준, 몸 크기로 나눈 값) */
  readonly p: Record<JointName, T.Vector3>;
  private readonly v: Record<JointName, T.Vector3>;
  private readonly old: Record<JointName, T.Vector3>;
  private readonly worldQ: Record<BodyName, T.Quaternion>;
  private readonly dir: Record<LimbName, T.Vector3>;
  private readonly sticks: [T.Vector3, T.Vector3, number, number][];
  /** 너무 접히지 않게 하는 최소 거리 */
  private readonly apart: [T.Vector3, T.Vector3, number][];
  private readonly midHip = V();
  private readonly midChest = V();
  private readonly hipQ = new T.Quaternion();
  private readonly chestQ = new T.Quaternion();
  private readonly offHip: T.Quaternion;
  private readonly offChest: T.Quaternion;
  private readonly pushX: number;
  private readonly pushZ: number;
  private readonly weapon: T.Object3D | null;
  private readonly weaponV = V();
  private readonly weaponQ = new T.Quaternion();
  private t = 0;

  /** yaw 맞은 방향, power 세기, (vx, vz) 원래 속도 (모두 땅 위 거리/초) */
  constructor(
    private readonly r: Rig,
    yaw: number,
    power: number,
    vx: number,
    vz: number,
  ) {
    const { root, joints } = r;
    const k = root.scale.x;
    root.updateMatrixWorld(true);
    this.p = record(NAMES, (n) => {
      const p = V();
      if (n === 'top') joints.head.localToWorld(p.set(0, HEAD_TOP, 0));
      else joints[JOINTS[n][2]].getWorldPosition(p);
      return p.sub(root.position).divideScalar(k);
    });
    const P = this.p;
    this.old = record(NAMES, (n) => P[n].clone());
    this.worldQ = record<BodyName, T.Quaternion>(['hips', 'torso', ...LIMBS.map((l) => l[0])], (n) => joints[n].getWorldQuaternion(new T.Quaternion()));
    this.dir = Object.fromEntries(LIMBS.map(([n, , from, to]) => [n, V().subVectors(P[to], P[from]).normalize()])) as Record<LimbName, T.Vector3>;
    // 맞은 힘: 윗몸이 가장 크게 밀리고 발은 남음. 한쪽 어깨가 더 밀려 몸이 조금 돌아감
    const spin = (Math.random() - 0.5) * 1.3;
    const sx = (this.pushX = Math.sin(yaw));
    const sz = (this.pushZ = Math.cos(yaw));
    this.v = record(NAMES, (n) => {
      const side = n.endsWith('L') ? 1 : n.endsWith('R') ? -1 : 0;
      const w = JOINTS[n][1] * (power / k) * (1 + side * spin * 0.5);
      return V(vx / k + sx * w, JOINTS[n][1] * 26, vz / k + sz * w);
    });
    this.sticks = STICKS.map(([a, b, s]) => [P[a], P[b], P[a].distanceTo(P[b]), s]);
    const leg = (r.build.thigh + r.build.shin) * 0.42;
    const arm = (r.build.arm + r.build.fore) * 0.4;
    this.apart = [
      [P.hL, P.aL, leg],
      [P.hR, P.aR, leg],
      [P.sL, P.wL, arm],
      [P.sR, P.wR, arm],
      [P.kL, P.kR, 5],
      [P.aL, P.aR, 5],
      [P.top, P.sL, 10.5],
      [P.top, P.sR, 10.5],
      [P.kL, P.sL, 17],
      [P.kR, P.sR, 17],
      [P.wL, P.hL, 5],
      [P.wR, P.hR, 5],
    ];
    this.pose();
    this.offHip = this.hipQ.clone().invert().multiply(this.worldQ.hips);
    this.offChest = this.chestQ.clone().invert().multiply(this.worldQ.torso);
    root.rotation.set(0, 0, 0);
    // 무기는 손에서 놓쳐 따로 떨어짐
    this.weapon = r.blade;
    if (this.weapon) {
      root.updateMatrixWorld(true);
      root.attach(this.weapon);
      this.weaponV.set(this.v.wR.x * 0.8 + (Math.random() - 0.5) * 30, 40, this.v.wR.z * 0.8);
      Z.set(0, 0, 1).applyQuaternion(this.weapon.quaternion).setY(0);
      if (Z.lengthSq() < 0.05) Z.set(sx, 0, sz);
      Z.normalize();
      Y.set(-Z.z, 0, Z.x);
      X.crossVectors(Y, Z); // 날을 눕힌 채 바닥에
      this.weaponQ.setFromRotationMatrix(M.makeBasis(X, Y, Z));
    }
    this.apply();
  }

  private dropWeapon(dt: number): void {
    const b = this.weapon;
    if (!b) return;
    this.weaponV.y -= GRAVITY * dt;
    b.position.addScaledVector(this.weaponV, dt);
    if (b.position.y < 1.2) {
      b.position.y = 1.2;
      const f = Math.exp(-12 * dt);
      this.weaponV.set(this.weaponV.x * f, this.weaponV.y * -0.2, this.weaponV.z * f);
    }
    b.quaternion.slerp(this.weaponQ, 1 - Math.exp(-(b.position.y < 9 ? 22 : 5) * dt));
  }

  private pose(): void {
    const { p } = this;
    this.midHip.addVectors(p.hL, p.hR).multiplyScalar(0.5);
    this.midChest.addVectors(p.sL, p.sR).multiplyScalar(0.5);
    basis(p.hL, p.hR, this.midHip, this.midChest, this.hipQ);
    basis(p.sL, p.sR, this.midHip, this.midChest, this.chestQ);
  }

  step(dt: number): void {
    if (dt <= 0) return;
    this.t += dt;
    this.dropWeapon(dt);
    const { p, v, old } = this;
    const h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) {
      const damp = Math.exp(-(this.t > 0.75 ? 7 : 0.9) * h);
      // 균형을 잃음: 윗몸이 높을수록 맞은 방향으로 더 기울어 끝까지 넘어감
      if (this.t < TOPPLE_SECONDS)
        for (const n of ['neck', 'top', 'sL', 'sR'] as const) {
          const a = TOPPLE_FORCE * Math.max(0, Math.min(1, (p[n].y - 6) / 26)) * h;
          v[n].x += this.pushX * a;
          v[n].z += this.pushZ * a;
        }
      for (const n of NAMES) {
        v[n].y -= GRAVITY * h;
        v[n].multiplyScalar(damp);
        old[n].copy(p[n]);
        p[n].addScaledVector(v[n], h);
      }
      basis(p.hL, p.hR, A.addVectors(p.hL, p.hR).multiplyScalar(0.5), B.addVectors(p.sL, p.sR).multiplyScalar(0.5), Q);
      const fx = Z.x;
      const fy = Z.y;
      const fz = Z.z;
      for (let i = 0; i < ITERATIONS; i++) this.relax(fx, fy, fz);
      for (const n of NAMES) {
        v[n].subVectors(p[n], old[n]).divideScalar(h);
        if (p[n].y > JOINTS[n][0] + 0.05) continue;
        const f = Math.exp(-(this.t < 0.12 ? 4 : 13) * h);
        v[n].x *= f;
        v[n].z *= f;
        if (v[n].y > 0) v[n].y *= 0.25;
      }
    }
    this.pose();
    this.apply();
  }

  /** 뼈 길이·최소 거리·무릎 방향·땅을 한 번씩 맞춤. (fx, fy, fz) = 골반 앞 방향 */
  private relax(fx: number, fy: number, fz: number): void {
    const { p } = this;
    for (const [a, b, l, stiff] of this.sticks) {
      A.subVectors(b, a);
      const d = A.length() || 1e-3;
      A.multiplyScalar(((d - l) / d) * 0.5 * stiff);
      a.add(A);
      b.sub(A);
    }
    for (const [a, b, l] of this.apart) {
      A.subVectors(b, a);
      const d = A.length() || 1e-3;
      if (d >= l) continue;
      A.multiplyScalar(((d - l) / d) * 0.4);
      a.add(A);
      b.sub(A);
    }
    // 무릎은 앞으로만 굽음
    for (const [a, b, c] of [
      [p.hL, p.kL, p.aL],
      [p.hR, p.kR, p.aR],
    ] as const) {
      const e = (b.x - (a.x + c.x) / 2) * fx + (b.y - (a.y + c.y) / 2) * fy + (b.z - (a.z + c.z) / 2) * fz;
      if (e >= 0.6) continue;
      const m = (0.6 - e) * 0.35;
      A.set(fx * m, fy * m, fz * m);
      b.add(A);
      c.sub(A);
    }
    for (const n of NAMES) p[n].y = Math.max(p[n].y, JOINTS[n][0]);
  }

  private apply(): void {
    const { r, p, worldQ } = this;
    const { joints } = r;
    worldQ.hips.copy(this.hipQ).multiply(this.offHip);
    worldQ.torso.copy(this.chestQ).multiply(this.offChest);
    joints.hips.position.copy(this.midHip).add(A.copy(UP).applyQuaternion(worldQ.hips));
    joints.hips.quaternion.copy(worldQ.hips);
    joints.torso.quaternion.copy(Q.copy(worldQ.hips).invert()).multiply(worldQ.torso);
    for (const [bone, parent, from, to] of LIMBS) {
      A.subVectors(p[to], p[from]).normalize();
      worldQ[bone].premultiply(Q.setFromUnitVectors(this.dir[bone], A)).normalize(); // 방향이 바뀐 만큼만 돌려 비틀림이 튀지 않음
      this.dir[bone].copy(A);
      joints[bone].quaternion.copy(Q.copy(worldQ[parent]).invert()).multiply(worldQ[bone]);
    }
    // 자락은 힘없이 몸에 붙음
    for (const t of r.tails) for (const b of t) b.rotation.x *= 0.94;
  }
}
