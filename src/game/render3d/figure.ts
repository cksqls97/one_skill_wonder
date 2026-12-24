// 인물 모델을 만드는 공통 부품 (V3): 뼈대, 근육 선이 있는 몸, 끝이 뾰족한 조각(shard), 휘날리는 자락(tail)
// 앞 = +z, 캐릭터의 왼쪽 = +x. 기준은 docs/V3_PLAN.md '모델 기준'
import type * as T from 'three';
import { Bone, finishModel, sweep, type Build, type Joints, type Model, type Mover, type SweepOptions, type Vec3 } from './kit';

export const FORWARD: Vec3 = [0, 0, 1];
/** 천 자락 마디마다의 폭 비율 (끝은 뾰족) */
const TAIL_WIDTHS = [0.85, 1.1, 0.95, 0];

export type Skeleton = { [K in keyof Joints]: Bone } & { root: Bone; build: Build; blade: Bone | null; tails: Bone[][]; movers: Mover[] };
interface BodyColors {
  pants: string;
  top: string;
  boot: string;
  sole: string;
  glove: string;
  sleeve?: string;
  fore?: string;
}

export function skeleton(o: Build): Skeleton {
  const root = new Bone(null), hips = new Bone(root, 0, o.hip, 0), torso = new Bone(hips, 0, 1, 0), head = new Bone(torso, 0, o.chest, 0);
  const arm = (s: number): [Bone, Bone, Bone] => {
    const u = new Bone(torso, s * o.shoulder, o.chest - 3.2, 0);
    u.rotation.order = 'YXZ';
    const l = new Bone(u, 0, -o.arm, 0);
    return [u, l, new Bone(l, 0, -o.fore, 0)];
  };
  const leg = (s: number): [Bone, Bone, Bone] => {
    const u = new Bone(hips, s * o.legGap, -1, 0);
    const l = new Bone(u, 0, -o.thigh, 0);
    return [u, l, new Bone(l, 0, -o.shin, 0)];
  };
  const [armL, foreL, handL] = arm(1), [armR, foreR, handR] = arm(-1), [thighL, shinL, footL] = leg(1), [thighR, shinR, footR] = leg(-1);
  return { root, hips, torso, head, armL, foreL, handL, armR, foreR, handR, thighL, shinL, footL, thighR, shinR, footR, build: o, blade: null, tails: [], movers: [] };
}
export function done(r: Skeleton, id: string): Model {
  const { root, build, blade, tails, movers, ...joints } = r;
  return finishModel({ id, root, joints, blade, tails, movers, build });
}
/** 근육 선이 있는 팔다리와 몸통 (k = 굵기) */
export function body(r: Skeleton, c: BodyColors, k = 1): void {
  const { thigh: ul, shin: ll, arm: ua, fore: la, chest, foot = 1 } = r.build;
  const big: Vec3 = [foot, foot, foot];
  r.hips.put(sweep([[0, -4, 0], [0, -1, 0], [0, 3, 0]], [[2.6 * k, 2.4 * k], [4.7 * k, 3.4 * k], [3.7 * k, 2.6 * k]]), c.pants);
  r.torso.put(sweep([[0, -1, 0], [0, chest * 0.24, 0.2], [0, chest * 0.55, 0.5], [0, chest * 0.8, 0.2], [0, chest * 0.95, -0.2], [0, chest + 2, 0.2]], [[3.6 * k, 2.6 * k], [3.3 * k, 2.4 * k], [5.6 * k, 3.7 * k, 3.1 * k], [6.9 * k, 3.5 * k, 3.4 * k], [3.6 * k, 2.3 * k], [1.7 * k, 1.8 * k]], { n: 10 }), c.top);
  for (const [u, l, t] of [[r.thighL, r.shinL, r.footL], [r.thighR, r.shinR, r.footR]] as const) {
    u.put(sweep([[0, 1.5, 0], [0, -ul * 0.25, 0.5], [0, -ul * 0.7, 0.4], [0, -ul, 0]], [[3 * k, 3.1 * k], [3.3 * k, 3.6 * k], [2.4 * k, 2.6 * k], [1.9 * k, 2.2 * k]]), c.pants);
    l.put(sweep([[0, 0.8, 0.2], [0, -ll * 0.3, -0.5], [0, -ll * 0.75, -0.1], [0, -ll, 0]], [[1.9 * k, 2.1 * k], [2.2 * k, 1.9 * k, 2.7 * k], [1.4 * k, 1.5 * k], [1.2 * k, 1.4 * k]]), c.boot);
    // 앞코가 뾰족한 장화
    t.put(sweep([[0, 0.6, -2], [0, -0.7, 0], [0, -1.6, 3], [0, -2, 7.4]], [[1.2 * k, 1.2 * k], [1.7 * k, 1.9 * k], [1.6 * k, 1.1 * k], [0.3, 0.3]], { front: [0, 1, 0] }), c.boot, [0, 0, 0], [0, 0, 0], 0, big).put(sweep([[0, -1.4, -2.2], [0, -2.6, 0.6], [0, -2.6, 6.6]], [[1.2 * k, 0.5], [1.8 * k, 0.6], [0.5, 0.4]], { front: [0, 1, 0] }), c.sole, [0, 0, 0], [0, 0, 0], 0, big);
  }
  for (const [u, l] of [[r.armL, r.foreL], [r.armR, r.foreR]] as const) {
    u.put(sweep([[0, 1.4, 0], [0, -ua * 0.35, 0], [0, -ua, 0]], [[2.1 * k, 2.2 * k], [1.9 * k, 2.1 * k], [1.3 * k, 1.4 * k]]), c.sleeve ?? c.top);
    l.put(sweep([[0, 0.6, 0], [0, -la * 0.3, 0.2], [0, -la, 0]], [[1.4 * k, 1.5 * k], [1.7 * k, 1.8 * k], [1 * k, 1.1 * k]]), c.fore ?? c.top);
  }
  for (const h of [r.handL, r.handR]) h.put(sweep([[0, 0.6, 0], [0, -1.4, 0.3], [0, -3, 0.8]], [[1 * k, 1.1 * k], [1.2 * k, 1.5 * k], [0.7 * k, 0.9 * k]]), c.glove);
}
/** 날 모양 조각: 길게 휘며 끝이 뾰족함 */
export const shard = (p: number[][], w: number, t = 0.5, o: SweepOptions = {}): T.BufferGeometry => sweep(p, p.map((_, i) => { const u = i / (p.length - 1); return [Math.max(0.08, w * (1 - u) ** 0.75 * (i === 0 ? 0.75 : 1)), Math.max(0.08, t * (1 - u * 0.8))]; }), { n: 4, flat: true, smooth: 3, ...o });
/** 천 자락: 관절 셋으로 이어져 뒤로 휘날림 */
export function tail(parent: Bone, at: Vec3, len: number, w: number, color: string, edge: string | null, yaw = 0): Bone[] {
  const j: Bone[] = [];
  let b = parent;
  for (let i = 0; i < 3; i++) {
    b = new Bone(b, ...(i ? ([0, -len / 3, 0] as const) : at));
    if (!i) { b.rotation.order = 'YXZ'; b.rotation.y = yaw; }
    const a = w * TAIL_WIDTHS[i]!, c = w * TAIL_WIDTHS[i + 1]!;
    b.put(sweep([[0, 0.4, 0], [0, -len / 3, 0]], [[a, 0.45], [Math.max(0.1, c), 0.35]], { n: 4, flat: true, smooth: 1, front: [0, 0, -1] }), color);
    if (edge) for (const s of [1, -1]) b.put(sweep([[s * a, 0.4, 0], [s * Math.max(0.05, c), -len / 3 - 0.2, 0]], [[0.6, 0.7], [0.5, 0.6]], { n: 4, flat: true, smooth: 1 }), edge, [0, 0, 0], [0, 0, 0], 1.3);
    j.push(b);
  }
  return j;
}
