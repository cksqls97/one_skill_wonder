// 공격 동작의 계획 (V3): 빨간 예고를 읽어 몸이 언제, 어디를 향해, 몇 번 치는지 정함. 판정은 sim의 예고 그대로이고 여기서는 읽기만 함.
// 직접 치는 공격은 판정 순간에 치고, 떨어진 자리에 닿는 공격은 먼저 쏘아(던져) 판정 순간에 닿게 함
import type { Telegraph } from '../sim/world';
import type { EnemyAttackDef } from '../sim/config';
import { intentOf, type AttackMove, type Intent } from './attackMoves';

/** 동작을 고르는 갈래: 성격(Intent)에 radial 한꺼번에 여러 방향, repel 밀어냄, wall 앞으로 밀려가는 벽, leap 뛰어올라 예고 자리에 내려찍음을 더함 */
export type MoveKey = Intent | 'radial' | 'repel' | 'wall' | 'leap';

/** 몸에서 떨어진 자리에 닿는 공격인지 (던지거나 쏘아 보냄) */
export function isPlaced(a: EnemyAttackDef): boolean {
  if (a.lunge || a.jump || a.summon || a.pull || a.shape === 'safe') return false;
  return a.anchor === 'player' || (!!a.volley && a.shape === 'circle' && !a.drift);
}
export function moveKeyOf(a: EnemyAttackDef): MoveKey {
  if (a.jump) return 'leap';
  if (isPlaced(a)) return a.shape === 'line' ? 'cut' : 'field';
  if (a.pull) return a.pull < 0 ? 'repel' : 'force';
  if (a.volley?.pattern === 'wall' && a.drift) return 'wall';
  if (a.volley && a.drift) return 'burst';
  // 땅에 남는 공격도 치는 몸짓은 남지 않는 공격과 같음 (도는 공격과 안전지대만 이어지는 자세)
  const { persist: _, ...once } = a;
  const i = intentOf(a.rotateDeg ? a : once);
  if (i === 'cut' || (i === 'fan' && (a.spokes ?? 1) > 1 && !a.spokeDelay)) return 'radial';
  return i;
}

/** 날아가는 시간은 예고의 이 비율까지 */
const FLIGHT_SHARE = 0.55;
/** 쏘아 보낸 것이 날아가는 시간(초). 직접 치는 공격은 0 */
export function flightOf(a: EnemyAttackDef, move: AttackMove): number {
  return move.launch && isPlaced(a) ? Math.min(move.launch.seconds, a.windup * FLIGHT_SHARE, a.track ?? Infinity) : 0;
}

/** 이보다 촘촘하면 한 자세로 이어 쏘고, 벌어지면 한 번씩 따로 침 (초) */
export const BEAT_GAP = 0.24;
export interface Strike {
  time: number;
  t: Telegraph;
}
/** 한 번의 휘두름: 촘촘히 이어지는 판정은 하나로 묶음 */
export interface Beat {
  /** 이 공격의 몇 번째 휘두름인지 */
  index: number;
  strikes: Strike[];
}
/** 같은 공격의 예고들을 휘두름으로 나눔 */
export function beatsOf(group: readonly Telegraph[], move: AttackMove): Beat[] {
  const beats: Beat[] = [];
  const all = group.map((t): Strike => ({ t, time: t.at - flightOf(t.attack, move) })).sort((a, b) => a.time - b.time);
  for (const s of all) {
    const now = beats.at(-1);
    if (now && s.time - now.strikes.at(-1)!.time < BEAT_GAP) now.strikes.push(s);
    else beats.push({ index: beats.length, strikes: [s] });
  }
  return beats;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** 돌며 이어 칠 때 몸이 겨눔을 뒤따르는 시간(초): 그만큼 앞을 봄 */
const SPIN_LAG = 0.045;
/** 몸이 향할 방향(전투 좌표 라디안). 제 둘레를 치는 공격처럼 방향이 없으면 null (플레이어를 봄). turn = 갈래에서 돌아선 정면 (AttackMove.turn) */
export function aimOf(beat: Beat, time: number, from: { x: number; y: number }, toPlayer: number, turn = 0): number | null {
  const next = beat.strikes.find((s) => s.time >= time) ?? beat.strikes.at(-1)!;
  const { t } = next;
  const a = t.attack;
  if (isPlaced(a)) {
    if (a.anchor === 'self' && a.volley?.pattern === 'ring') return null;
    // 여러 자리에 떨어지면 그 한가운데
    const n = beat.strikes.length;
    const x = beat.strikes.reduce((s, k) => s + k.t.x, 0) / n - from.x;
    const y = beat.strikes.reduce((s, k) => s + k.t.y, 0) / n - from.y;
    return Math.hypot(x, y) < 1 ? null : Math.atan2(y, x);
  }
  if (a.jump) return Math.hypot(t.x - from.x, t.y - from.y) < 1 ? null : Math.atan2(t.y - from.y, t.x - from.x);
  if (a.shape === 'safe' || a.pull || a.summon) return null;
  if (a.shape !== 'cone' && a.shape !== 'line' && a.volley?.pattern !== 'wall') return null;
  // 제자리에서 돌며 차례로 치면 갈래에서 다음 갈래로 멈추지 않고 돎 (치는 순간에 그 갈래를 향함)
  if (a.spokeDelay && beat.strikes.length > 1 && time >= beat.strikes[0]!.time) {
    const i = Math.max(0, beat.strikes.filter((x) => x.time <= time + SPIN_LAG).length - 1);
    const s = beat.strikes[i]!;
    const to = beat.strikes[i + 1];
    const q = to ? Math.max(0, Math.min(1, (time + SPIN_LAG - s.time) / Math.max(0.001, to.time - s.time))) : 0;
    return s.t.angle + (to ? wrap(to.t.angle - s.t.angle) * q : 0) + turn;
  }
  // 한꺼번에 여러 방향이면 플레이어 쪽에 가장 가까운 것
  const same = beat.strikes.filter((s) => Math.abs(s.time - next.time) < 0.001).map((s) => s.t.angle + turn);
  return same.reduce((best, x) => (Math.abs(wrap(x - toPlayer)) < Math.abs(wrap(best - toPlayer)) ? x : best));
}
