// 예고선마다 세우는 것 (V3, 그림만): 한꺼번에 여러 곳을 치는 직선 공격을 몸 하나가 치는 것처럼 보이지 않게,
// 선마다 스나이퍼의 총 분신이 쏘고, 쇼군의 분신이나 칼이 직접 베고, 볼트 위버의 말뚝이 전선을 이음. 판정은 sim의 예고·위험 지대 그대로
import * as T from 'three';
import type { Hazard, Telegraph } from '../sim/world';
import { MOVES, type SummonKind } from './attackMoves';
import { isPlaced } from './attackPlan';
import { Crowd, Rig, type MoverInput } from './kit';
import type { ModelId } from './models';
import { animate, clamp, smooth, type MotionInput } from './motion';
import { PROPS, type PropId } from './props';

/** 한 번에 그리는 수 */
const CAP: Record<PropId, number> = { railgun: 40, odachi: 32, stake: 80 };
/** 총 분신: 몸 둘레에 서는 거리, 과녁에서 떨어지는 거리, 화면 끝에서의 여유, 높이, 나타남·겨눔(예고의 비율)·사라짐(초), 반동 */
const GUN = { ring: 52, reach: 250, edge: 44, height: 27, size: 1.3, appear: 0.3, aim: 0.5, swing: 1.1, kick: 20, lift: 0.3, stay: 0.14, fade: 0.36, own: 30 };
/** 칼·분신: 한 번에 이보다 많은 갈래면 칼, 달려 나가기 시작·끝(판정 기준 초), 머무름·사라짐(초) */
const BLADE = { swords: 6, edge: 26, appear: 0.32, from: -0.14, to: 0.05, stay: 0.14, fade: 0.32, alpha: 0.72, tint: 0.5, width: 2.3, raise: [0.95, 1.3], hover: 1.7, drop: 0.11, root: 14 } as const;
/** 말뚝: 직선 위의 자리(가운데 또는 시작점에서), 떨어지는 시간과 높이, 하나마다 늦어지는 시간, 걷히는 시간 */
const STAKE = { centered: [-350, -130, 130, 350], outward: [120, 300, 480], delay: 0.05, start: 0.1, fall: 0.2, height: 210, lift: 0.25, size: 1.25, hover: 5, margin: 40 };
/** 대태도 모델의 자루 끝에서 칼끝까지 */
const ODACHI_LENGTH = 80;

export interface Owner {
  kind: ModelId;
  size: number;
  x: number;
  y: number;
}
export interface SummonHost {
  readonly stretch: number;
  readonly view: { x: number; y: number; halfW: number; halfH: number };
  readonly arena: { width: number; height: number };
  owner(enemyId: number): Owner | null;
  /** 보스의 몸을 하나 더 세움 (자리가 없으면 null) */
  borrow(kind: ModelId): Rig | null;
  giveBack(kind: ModelId, rig: Rig): void;
  spark(x: number, y: number, z: number, n: number, color: string): void;
}
export interface SummonFrame {
  time: number;
  dt: number;
  lean: number;
  telegraphs: readonly Telegraph[];
  hazards: readonly Hazard[];
}

/** 직선 예고의 시작·끝 (예고 자리에서 그 방향으로 잰 거리) */
const spanOf = (t: Pick<Telegraph, 'attack' | 'scale'>): [number, number] => {
  const l = (t.attack.length ?? 0) * t.scale;
  return t.attack.centered ? [-l / 2, l / 2] : [0, l];
};

/** 이 예고에 세울 것. 몸이 직접 치는 한 발(총은 정면의 한 줄, 그리고 제자리에서 돌며 차례로 쏘는 갈래)이면 null */
export function summonFor(kind: ModelId, t: Telegraph, from: { x: number; y: number }): SummonKind | null {
  const s = MOVES[kind]?.summon;
  const a = t.attack;
  if (!s || a.shape !== 'line' || a.lunge) return null;
  if (s !== 'gun' || isPlaced(a)) return s;
  if ((a.spokes ?? 1) > 1) return a.spokeDelay ? null : s;
  return a.volley && Math.hypot(t.x - from.x, t.y - from.y) > GUN.own ? s : null;
}

interface Summoned {
  t: Telegraph;
  kind: 'gun' | 'sword' | 'body';
  model: ModelId;
  rig: Rig;
  index: number;
  /** 직선 위의 자리: 서는 곳과 달려 닿는 곳. 뒤집혔으면 치는 방향이 반대 */
  a: number;
  b: number;
  back: boolean;
  /** 몸 하나가 치는 한 줄 (치는 순간에만 갈라져 나옴) */
  lone: boolean;
  fired: boolean;
  cut: number | null;
}

export class Summons {
  private readonly models = Object.fromEntries(Object.entries(PROPS).map(([k, f]) => [k, f()])) as Record<PropId, ReturnType<(typeof PROPS)[PropId]>>;
  private readonly crowds: Record<PropId, Crowd>;
  private readonly known = new Map<number, Summoned>();
  private readonly stakes: Rig[] = [];

  constructor(
    scene: T.Scene,
    private readonly host: SummonHost,
  ) {
    this.crowds = Object.fromEntries(Object.entries(this.models).map(([k, m]) => [k, new Crowd(scene, m, CAP[k as PropId])])) as Record<PropId, Crowd>;
  }

  clear(): void {
    for (const s of this.known.values()) this.drop(s);
    this.known.clear();
    this.setStakes(0);
  }
  upload(): void {
    for (const c of Object.values(this.crowds)) c.upload();
  }
  get count(): number {
    return this.known.size + this.stakes.length;
  }

  /** lite(빨리 감는 화면)면 세우지 않음 */
  update(f: SummonFrame, lite: boolean): void {
    if (lite) {
      this.clear();
      return;
    }
    const live = new Set<number>();
    const groups = new Map<string, number>();
    const wires: { t: Telegraph | Hazard; from: number; until: number }[] = [];
    for (const t of f.telegraphs) {
      const o = this.host.owner(t.enemyId);
      const kind = o && summonFor(o.kind, t, o);
      if (!o || !kind) continue;
      if (kind === 'stake') {
        wires.push({ t, from: t.start, until: Infinity });
        continue;
      }
      const g = `${t.enemyId}:${t.attack.id}:${t.start}`;
      const index = groups.get(g) ?? 0;
      groups.set(g, index + 1);
      live.add(t.id);
      if (!this.known.has(t.id)) this.summon(t, o, kind, index);
    }
    for (const h of f.hazards) {
      const o = this.host.owner(h.enemyId);
      if (o && MOVES[o.kind]?.summon === 'stake' && h.attack.shape === 'line') wires.push({ t: h, from: -Infinity, until: h.until });
    }
    for (const [id, s] of this.known) {
      // 치기 전에 예고가 사라졌으면(기절·단계 전환) 함께 사라짐
      if (s.cut === null && !live.has(id) && f.time < s.t.at - 0.05) s.cut = f.time;
      if (this.move(s, f)) continue;
      this.drop(s);
      this.known.delete(id);
    }
    this.plant(wires, f);
  }

  private drop(s: Summoned): void {
    if (s.kind === 'body') this.host.giveBack(s.model, s.rig);
    else this.crowds[s.kind === 'gun' ? 'railgun' : 'odachi'].remove(s.rig);
  }

  /** 직선에서 화면과 경기장 안에 드는 부분 */
  private visible(t: Telegraph, lo: number, hi: number, edge: number): [number, number] {
    const { view: v, arena } = this.host;
    let [a, b] = [lo, hi];
    const slab = (p: number, d: number, min: number, max: number): void => {
      if (Math.abs(d) < 1e-3) return;
      const [x, y] = [(min - p) / d, (max - p) / d];
      a = Math.max(a, Math.min(x, y));
      b = Math.min(b, Math.max(x, y));
    };
    slab(t.x, Math.cos(t.angle), Math.max(0, v.x - v.halfW + edge), Math.min(arena.width, v.x + v.halfW - edge));
    slab(t.y, Math.sin(t.angle), Math.max(0, v.y - v.halfH + edge), Math.min(arena.height, v.y + v.halfH - edge));
    return b - a > edge ? [a, b] : [lo, hi];
  }

  private summon(t: Telegraph, o: Owner, kind: 'gun' | 'blade', index: number): void {
    const [lo, hi] = spanOf(t);
    const n = t.attack.spokes ?? 1;
    const centered = !!t.attack.centered;
    // 보스 쪽에 가까운 끝
    const near = ([a, b]: [number, number]): boolean => {
      const d = (s: number) => Math.hypot(t.x + Math.cos(t.angle) * s - o.x, t.y + Math.sin(t.angle) * s - o.y);
      return d(a) <= d(b);
    };
    const base = { t, model: o.kind, index, fired: false, cut: null, lone: false };
    if (kind === 'gun') {
      const rig = new Rig(this.models.railgun);
      if (!this.crowds.railgun.add(rig)) return;
      rig.look.outlineColor.set(MOVES[o.kind]!.glow!);
      rig.look.dissolve = 1;
      const [a, b] = centered ? this.visible(t, Math.max(lo, -GUN.reach), Math.min(hi, GUN.reach), GUN.edge) : [n > 1 ? GUN.ring : 0, hi];
      const back = centered && !near([a, b]);
      this.known.set(t.id, { ...base, kind: 'gun', rig, a: back ? b : a, b: back ? a : b, back });
      return;
    }
    if (n >= BLADE.swords) {
      const rig = new Rig(this.models.odachi);
      if (!this.crowds.odachi.add(rig)) return;
      rig.look.dissolve = 1;
      this.known.set(t.id, { ...base, kind: 'sword', rig, a: BLADE.root, b: hi, back: false });
      return;
    }
    const rig = this.host.borrow(o.kind);
    if (!rig) return;
    const l = rig.look;
    l.tint.set(MOVES[o.kind]!.glow!);
    l.tintAmount = BLADE.tint;
    l.outline = 0.5;
    l.outlineColor.set(MOVES[o.kind]!.glow!);
    l.alpha = 0;
    const [a, b] = this.visible(t, lo, hi, BLADE.edge);
    // 나란한 선은 번갈아 반대쪽에서, 그 밖에는 보스 쪽에서 달려 나감
    const back = centered && (t.attack.volley ? index % 2 === 1 : !near([a, b]));
    this.known.set(t.id, { ...base, kind: 'body', rig, a: back ? b : a, b: back ? a : b, back, lone: !centered && n === 1 });
  }

  /** 한 프레임. 다 사라졌으면 false */
  private move(s: Summoned, f: SummonFrame): boolean {
    const { t, rig } = s;
    const { stretch } = this.host;
    const age = f.time - t.start;
    const after = f.time - t.at;
    const angle = t.angle + (s.back ? Math.PI : 0);
    const [wx, wz] = [Math.cos(angle), Math.sin(angle) * stretch];
    const yaw = Math.atan2(wx, wz);
    const at = (d: number): [number, number] => [t.x + Math.cos(t.angle) * d, (t.y + Math.sin(t.angle) * d) * stretch];
    const { stay, fade } = s.kind === 'gun' ? GUN : BLADE;
    const gone = s.cut !== null ? (f.time - s.cut) / fade : (after - stay) / fade;
    if (gone >= 1) return false;
    const color = MOVES[s.model]!.glow!;
    const strike = !s.fired && after >= 0;
    if (strike) s.fired = true;

    if (s.kind === 'gun') {
      const fill = clamp(age / Math.max(0.05, t.at - t.start), 0, 1);
      const kick = after >= 0 && s.cut === null ? Math.exp(-after * 9) : 0;
      const [x, z] = at(s.a);
      const l = Math.hypot(wx, wz);
      // 옆을 보며 나타나 제 선으로 돌아서고, 쏘는 순간 뒤로 밀림
      const turn = (1 - smooth(fill / GUN.aim)) * GUN.swing * (s.index % 2 ? 1 : -1);
      rig.root.rotation.set(-kick * GUN.lift, yaw + turn, 0, 'YXZ');
      rig.root.position.set(x - (wx / l) * kick * GUN.kick, GUN.height + Math.sin(f.time * 2.4 + s.index) * 1.2, z - (wz / l) * kick * GUN.kick);
      rig.root.scale.setScalar(GUN.size);
      this.drive(rig, f.time, fill, after >= 0 ? 1 : 0, after >= 0 && s.cut === null ? after : Infinity);
      rig.look.dissolve = Math.max(1 - clamp(age / GUN.appear, 0, 1), clamp(gone, 0, 1));
      if (strike) this.host.spark(x + (wx / l) * 74, GUN.height, z + (wz / l) * 74, 4, color);
      return true;
    }

    if (s.kind === 'sword') {
      const fill = clamp(age / Math.max(0.05, t.at - t.start), 0, 1);
      const q = clamp((after + BLADE.drop) / BLADE.drop, 0, 1);
      const fall = q * q;
      const [x, z] = at(s.a);
      const length = (s.b - s.a) * Math.hypot(wx, wz);
      // 칼끝을 들고 떠 있다가, 자루를 축으로 선 전체를 덮으며 내려침
      const raise = (BLADE.raise[0] + (BLADE.raise[1] - BLADE.raise[0]) * smooth(fill)) * (1 - fall) + 0.02;
      rig.root.rotation.set(-raise, yaw, 0, 'YXZ');
      rig.root.position.set(x, 8 * (1 - fall) + 3, z);
      const long = BLADE.hover + (length / ODACHI_LENGTH - BLADE.hover) * fall;
      rig.root.scale.set(BLADE.width * 0.7, BLADE.width * (0.7 + 0.3 * fall), long);
      rig.look.flash = after >= 0 ? Math.exp(-after * 10) * 0.5 : 0;
      rig.look.dissolve = Math.max(1 - clamp(age / BLADE.appear, 0, 1), clamp(gone, 0, 1));
      if (strike) for (const k of [0.35, 0.65, 0.95]) {
        const [sx, sz] = at(s.a + (s.b - s.a) * k);
        this.host.spark(sx, 5, sz, 1, color);
      }
      return true;
    }

    // 분신: 선의 한쪽 끝에서 자세를 잡았다가, 판정 순간 끝까지 달려 나가며 벰
    const q = clamp((after - BLADE.from) / (BLADE.to - BLADE.from), 0, 1);
    const run = q * q * (3 - 2 * q);
    const [x, z] = at(s.a + (s.b - s.a) * run);
    const size = this.host.owner(t.enemyId)?.size ?? 1;
    const move = MOVES[s.model]!.moves[s.index % 2 ? 'sweep' : 'draw']!;
    const act: NonNullable<MotionInput['act']> = { move, w: { g: smooth(clamp(age / 0.4, 0, 1)), r: clamp((after - BLADE.from) / 0.12, 0, 1), k: 1 } };
    rig.root.scale.setScalar(size);
    animate(rig, s.model, { t: f.time + s.index, dt: f.dt, x, z, yaw, size, lean: f.lean, look: 0, act });
    const show = s.lone ? clamp((after - BLADE.from) / 0.05, 0, 1) : clamp(age / BLADE.appear, 0, 1);
    rig.look.alpha = BLADE.alpha * Math.min(show, 1 - clamp(gone, 0, 1));
    rig.look.flash = after >= 0 ? Math.exp(-after * 12) * 0.4 : 0;
    if (q > 0 && q < 1 && f.dt > 0) this.host.spark(x, 14, z, 1, color);
    return true;
  }

  private drive(rig: Rig, t: number, wind: number, strike: number, kick: number): void {
    const m: MoverInput = { t, wind, strike, form: 0, kick, down: 0, rig };
    for (const o of rig.movers) o.run(o.o, m);
  }

  // ---------- 말뚝: 예고와 위험 지대의 지금 모습에서 바로 정함 ----------

  private setStakes(n: number): void {
    while (this.stakes.length > n) this.crowds.stake.remove(this.stakes.pop()!);
  }
  private plant(wires: readonly { t: Telegraph | Hazard; from: number; until: number }[], f: SummonFrame): void {
    const { stretch, arena, view: v } = this.host;
    let n = 0;
    for (const { t, from, until } of wires) {
      const a = t.attack;
      const [lo, hi] = spanOf(t);
      const spots = a.centered ? STAKE.centered : STAKE.outward;
      spots.forEach((d, i) => {
        if (d < lo || d > hi) return;
        const x = t.x + Math.cos(t.angle) * d;
        const y = t.y + Math.sin(t.angle) * d;
        if (x < 0 || y < 0 || x > arena.width || y > arena.height) return;
        if (Math.abs(x - v.x) > v.halfW + STAKE.margin || Math.abs(y - v.y) > v.halfH + STAKE.margin) return;
        const q = from === -Infinity ? 1 : clamp((f.time - from - STAKE.start - i * STAKE.delay) / STAKE.fall, 0, 1);
        if (q <= 0) return;
        let rig = this.stakes[n];
        if (!rig) {
          rig = new Rig(this.models.stake);
          if (!this.crowds.stake.add(rig)) return;
          this.stakes[n] = rig;
        }
        n++;
        const lit = 'until' in t;
        const spin = !!a.rotateDeg;
        const fall = q * q;
        rig.root.position.set(x, (1 - fall) * STAKE.height + (spin && lit ? STAKE.hover : 0), y * stretch);
        // 도는 전선의 말뚝은 떠서 함께 돌고, 멈춘 전선의 말뚝은 조금씩 기울어 박힘
        rig.root.rotation.set(spin ? 0 : Math.sin(d) * 0.14, spin ? f.time * 5 : d, spin ? 0 : Math.cos(d * 1.7) * 0.14);
        rig.root.scale.setScalar(STAKE.size);
        rig.look.dissolve = clamp(1 - (until - f.time) / STAKE.lift, 0, 1);
        const kick = lit ? f.time - (t as Hazard).start : Infinity;
        this.drive(rig, f.time + i, lit ? 1 : 0.4 * q, 0, kick);
      });
    }
    this.setStakes(n);
  }
}
