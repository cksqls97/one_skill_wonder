// 보스가 불러 세우는 물건 모델 (V3): 떠서 쏘는 레일건, 내려치는 대태도, 전선을 잇는 말뚝. 자리와 움직임은 summons.ts
import * as T from 'three';
import { odachiParts, railgunParts } from './bosses';
import { done, shard, skeleton, type Skeleton } from './figure';
import { Bone, sweep, torus, type Model } from './kit';

const bare = (): Skeleton => skeleton({ hip: 0, chest: 0, thigh: 0, shin: 0, arm: 0, fore: 0, shoulder: 0, legGap: 0 });

function railgun(): Model {
  const r = bare();
  railgunParts(r, new Bone(r.root));
  return done(r, 'railgun');
}
function odachi(): Model {
  const r = bare();
  // 자루 끝이 원점에 오게: 그 자리를 축으로 내려침
  odachiParts(new Bone(r.root, 0, 0, 11));
  return done(r, 'odachi');
}
/** 말뚝: 땅에 박히는 침, 감긴 구리선, 끝에 맺히는 전기 */
function stake(): Model {
  const steel = '#93a0cc', dark = '#141a34', copper = '#e0924a', spark = '#8fe9ff';
  const r = bare();
  const b = new Bone(r.root);
  b.put(sweep([[0, -3, 0], [0, 6, 0], [0, 24, 0], [0, 30, 0]], [[0.3, 0.3], [2.6, 2.6], [1.6, 1.6], [0.9, 0.9]], { n: 6, flat: true, smooth: 1 }), dark);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const at = (d: number, y: number): number[] => [Math.sin(a) * d, y, Math.cos(a) * d];
    b.put(shard([at(2, 13), at(5.4, 8), at(8.4, 0)], 1.8, 1, { front: [Math.sin(a), 0.4, Math.cos(a)], side: [Math.cos(a), 0, -Math.sin(a)] }), steel);
  }
  for (let i = 0; i < 4; i++) b.put(torus(2.9 - i * 0.2, 0.7, 10), i % 2 ? steel : copper, [0, 13 + i * 3.4, 0], [Math.PI / 2, 0, 0]);
  const orb = new Bone(b, 0, 32, 0);
  r.movers.push({ bone: orb, run: (o, m) => o.scale.setScalar(0.45 + m.wind * 0.55 + Math.exp(-m.kick * 6) * 1.1 + Math.sin(m.t * 9) * 0.05) });
  orb.put(new T.IcosahedronGeometry(3.4, 1), spark, [0, 0, 0], [0, 0, 0], 2.2);
  return done(r, 'stake');
}

export const PROPS = { railgun, odachi, stake };
export type PropId = keyof typeof PROPS;
