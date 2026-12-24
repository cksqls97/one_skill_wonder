// 쓰러지는 몸: 죽는 순간의 자세와 속도에서 이어받아 관절마다 무게로 무너짐 (정해 둔 쓰러짐 동작이 없음)
import * as T from 'three';
const G = 560, SUB = 2, ITER = 7;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const A = V(), B = V(), X = V(), Y = V(), Z = V(), M = new T.Matrix4(), Q = new T.Quaternion(), DOWN = V(0, -1, 0), UP = V(0, 1, 0);
/** 관절 이름, 땅에 닿는 두께, 맞은 힘을 받는 비율 */
const JOINTS = { hL: [3.4, 0.6], hR: [3.4, 0.6], kL: [2.2, 0.35], kR: [2.2, 0.35], aL: [2.4, 0.08], aR: [2.4, 0.08], sL: [3, 1], sR: [3, 1], eL: [1.6, 0.8], eR: [1.6, 0.8], wL: [1.6, 0.6], wR: [1.6, 0.6], neck: [3, 1.05], top: [3, 1.2] };
const BONE_OF = { hL: 'lL', hR: 'lR', kL: 'sL', kR: 'sR', aL: 'tL', aR: 'tR', sL: 'aL', sR: 'aR', eL: 'fL', eR: 'fR', wL: 'hL', wR: 'hR', neck: 'head' };
/** 뼈, 부모, 뼈가 향하는 두 관절 */
const LIMBS = [['lL', 'hips', 'hL', 'kL'], ['sL', 'lL', 'kL', 'aL'], ['lR', 'hips', 'hR', 'kR'], ['sR', 'lR', 'kR', 'aR'], ['aL', 'torso', 'sL', 'eL'], ['fL', 'aL', 'eL', 'wL'], ['aR', 'torso', 'sR', 'eR'], ['fR', 'aR', 'eR', 'wR'], ['head', 'torso', 'neck', 'top']];
const STICKS = [['hL', 'hR', 1], ['sL', 'sR', 1], ['hL', 'sL', 0.7], ['hR', 'sR', 0.7], ['hL', 'sR', 0.7], ['hR', 'sL', 0.7], ['neck', 'sL', 1], ['neck', 'sR', 1], ['neck', 'hL', 0.7], ['neck', 'hR', 0.7], ['sL', 'eL', 1], ['eL', 'wL', 1], ['sR', 'eR', 1], ['eR', 'wR', 1], ['hL', 'kL', 1], ['kL', 'aL', 1], ['hR', 'kR', 1], ['kR', 'aR', 1], ['neck', 'top', 1]];

function basis(l, r, lo, hi, q) {
  X.subVectors(l, r); Y.subVectors(hi, lo).normalize();
  Z.crossVectors(X, Y).normalize(); X.crossVectors(Y, Z);
  return q.setFromRotationMatrix(M.makeBasis(X, Y, Z));
}
export class Ragdoll {
  /** r 뼈대, 맞은 방향 dir, 세기 power, 원래 속도 vx·vz (모두 화면 거리/초) */
  constructor(r, dir, power, vx, vz) {
    const root = r.root, k = root.scale.x, o = root.position;
    this.r = r;
    this.p = {}; this.v = {}; this.old = {}; this.wq = {}; this.dir = {};
    root.updateMatrixWorld(true);
    for (const n in JOINTS) {
      const p = V();
      if (n === 'top') r.head.localToWorld(p.set(0, 9, 0)); else r[BONE_OF[n]].getWorldPosition(p);
      this.p[n] = p.sub(o).divideScalar(k);
      this.old[n] = p.clone();
    }
    for (const n of ['hips', 'torso', ...LIMBS.map((l) => l[0])]) this.wq[n] = r[n].getWorldQuaternion(new T.Quaternion());
    for (const [b, , f, t] of LIMBS) this.dir[b] = V().subVectors(this.p[t], this.p[f]).normalize();
    // 맞은 힘: 윗몸이 가장 크게 밀리고 발은 남음. 한쪽 어깨가 더 밀려 몸이 조금 돌아감
    const spin = (Math.random() - 0.5) * 1.3, sx = Math.sin(dir), sz = Math.cos(dir);
    for (const n in JOINTS) {
      const side = n.endsWith('L') ? 1 : n.endsWith('R') ? -1 : 0, w = JOINTS[n][1] * (power / k) * (1 + side * spin * 0.5);
      this.v[n] = V(vx / k + sx * w, JOINTS[n][1] * 26, vz / k + sz * w);
    }
    this.len = STICKS.map(([a, b, s]) => [this.p[a], this.p[b], this.p[a].distanceTo(this.p[b]), s]);
    const { ul, ll, ua, la } = r.o, P = this.p;
    // 너무 접히지 않게 하는 최소 거리
    this.min = [[P.hL, P.aL, (ul + ll) * 0.42], [P.hR, P.aR, (ul + ll) * 0.42], [P.sL, P.wL, (ua + la) * 0.4], [P.sR, P.wR, (ua + la) * 0.4], [P.kL, P.kR, 5], [P.aL, P.aR, 5], [P.top, P.sL, 10.5], [P.top, P.sR, 10.5], [P.kL, P.sL, 17], [P.kR, P.sR, 17], [P.wL, P.hL, 5], [P.wR, P.hR, 5]];
    this.mid = [V(), V(), V(), V()];
    this.pose();
    this.offH = Q.copy(this.bh).invert().multiply(this.wq.hips).clone();
    this.offT = Q.copy(this.bt).invert().multiply(this.wq.torso).clone();
    root.rotation.set(0, 0, 0);
    this.t = 0;
    this.dx = sx; this.dz = sz;
    // 무기는 손에서 놓쳐 따로 떨어짐
    const b = (this.w = r.blade);
    if (b) {
      root.updateMatrixWorld(true);
      root.attach(b);
      this.wv = V(this.v.wR.x * 0.8 + (Math.random() - 0.5) * 30, 40, this.v.wR.z * 0.8);
      Z.set(0, 0, 1).applyQuaternion(b.quaternion); Z.y = 0;
      if (Z.lengthSq() < 0.05) Z.set(sx, 0, sz);
      Z.normalize(); Y.set(-Z.z, 0, Z.x); X.crossVectors(Y, Z); // 날을 눕힌 채 바닥에
      this.wf = new T.Quaternion().setFromRotationMatrix(M.makeBasis(X, Y, Z));
    }
    this.apply();
  }
  drop(dt) {
    const b = this.w;
    if (!b) return;
    this.wv.y -= G * dt;
    b.position.addScaledVector(this.wv, dt);
    if (b.position.y < 1.2) { b.position.y = 1.2; this.wv.y *= -0.2; const f = Math.exp(-12 * dt); this.wv.x *= f; this.wv.z *= f; }
    b.quaternion.slerp(this.wf, 1 - Math.exp(-(b.position.y < 9 ? 22 : 5) * dt));
  }
  pose() {
    const { p, mid } = this;
    mid[0].addVectors(p.hL, p.hR).multiplyScalar(0.5);
    mid[1].addVectors(p.sL, p.sR).multiplyScalar(0.5);
    this.bh = basis(p.hL, p.hR, mid[0], mid[1], (this.bh ??= new T.Quaternion()));
    this.bt = basis(p.sL, p.sR, mid[0], mid[1], (this.bt ??= new T.Quaternion()));
  }
  step(dt) {
    this.t += dt;
    this.drop(dt);
    const { p, v, old } = this, h = dt / SUB;
    if (h <= 0) return;
    for (let s = 0; s < SUB; s++) {
      const damp = Math.exp(-(this.t > 0.75 ? 7 : 0.9) * h);
      // 균형을 잃음: 윗몸이 높을수록 맞은 방향으로 더 기울어 끝까지 넘어감
      if (this.t < 0.8) for (const n of ['neck', 'top', 'sL', 'sR']) { const a = 620 * Math.max(0, Math.min(1, (p[n].y - 6) / 26)) * h; v[n].x += this.dx * a; v[n].z += this.dz * a; }
      for (const n in p) { v[n].y -= G * h; v[n].multiplyScalar(damp); old[n].copy(p[n]); p[n].addScaledVector(v[n], h); }
      basis(p.hL, p.hR, A.addVectors(p.hL, p.hR).multiplyScalar(0.5), B.addVectors(p.sL, p.sR).multiplyScalar(0.5), Q);
      const fx = Z.x, fy = Z.y, fz = Z.z;
      for (let i = 0; i < ITER; i++) {
        for (const [a, b, l, stiff] of this.len) { A.subVectors(b, a); const d = A.length() || 1e-3; A.multiplyScalar(((d - l) / d) * 0.5 * stiff); a.add(A); b.sub(A); }
        for (const [a, b, l] of this.min) { A.subVectors(b, a); const d = A.length() || 1e-3; if (d < l) { A.multiplyScalar(((d - l) / d) * 0.4); a.add(A); b.sub(A); } }
        // 무릎은 앞으로만 굽음
        for (const S of ['L', 'R']) {
          const a = p['h' + S], b = p['k' + S], c = p['a' + S], e = (b.x - (a.x + c.x) / 2) * fx + (b.y - (a.y + c.y) / 2) * fy + (b.z - (a.z + c.z) / 2) * fz;
          if (e < 0.6) { const m = (0.6 - e) * 0.35; b.x += fx * m; b.y += fy * m; b.z += fz * m; c.x -= fx * m; c.y -= fy * m; c.z -= fz * m; }
        }
        for (const n in p) if (p[n].y < JOINTS[n][0]) p[n].y = JOINTS[n][0];
      }
      for (const n in p) {
        v[n].subVectors(p[n], old[n]).divideScalar(h);
        if (p[n].y <= JOINTS[n][0] + 0.05) { const f = Math.exp(-(this.t < 0.12 ? 4 : 13) * h); v[n].x *= f; v[n].z *= f; if (v[n].y > 0) v[n].y *= 0.25; }
      }
    }
    this.pose();
    this.apply();
  }
  apply() {
    const { r, p, wq } = this;
    wq.hips.copy(this.bh).multiply(this.offH);
    wq.torso.copy(this.bt).multiply(this.offT);
    r.hips.position.copy(this.mid[0]).add(A.copy(UP).applyQuaternion(wq.hips));
    r.hips.quaternion.copy(wq.hips);
    r.torso.quaternion.copy(Q.copy(wq.hips).invert()).multiply(wq.torso);
    for (const [b, par, f, t] of LIMBS) {
      A.subVectors(p[t], p[f]).normalize();
      wq[b].premultiply(Q.setFromUnitVectors(this.dir[b], A)).normalize(); // 방향이 바뀐 만큼만 돌려 비틀림이 튀지 않음
      this.dir[b].copy(A);
      r[b].quaternion.copy(Q.copy(wq[par]).invert()).multiply(wq[b]);
    }
    // 자락은 힘없이 몸에 붙음
    r.tails?.forEach((j) => j.forEach((b) => { b.rotation.x *= 0.94; }));
  }
}
