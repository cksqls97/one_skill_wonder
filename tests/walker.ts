import type { World } from '../src/game/sim/world';

/**
 * 구르기 없이 걷기만 하는 길 찾기 (겹치거나 흘러가는 보스 공격에 피할 길이 있는지 검사).
 * 지금 보이는 예고와 위험 지대의 앞날을 시간표로 펼쳐, 맞지 않고 끝까지 갈 수 있는 길의 첫걸음을 고름.
 */
const CELL = 10;
const STEP = 0.1;
const MAX_STEPS = 22;
/** 예고가 뜬 뒤 움직이기 시작하기까지 (초) */
const REACTION = 0.2;
/** 판정 가장자리에서 둘 여유 (px) */
const EDGE = [[12, 0], [-12, 0], [0, 12], [0, -12]] as const;
const DIRS = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)] as const);

export class Walker {
  private plan: { x: number; y: number }[] = [];
  private planAt = -Infinity;
  private seen = new Set<string>();

  input(world: World): { moveX: number; moveY: number } {
    const p = world.player;
    // 추적 예고는 자리가 고정된 뒤에만 앞날을 앎
    const known = world.telegraphs.filter((t) => world.time >= Math.max(t.start + REACTION, t.attack.track ? t.at - t.attack.track : 0));
    // 새 위험이 나타났을 때만 다시 찾음 (사라진 것은 지금 길이 그대로 유효)
    const keys = [...known.map((t) => `${t.id}`), ...world.hazards.map((h) => `h${h.id}`)];
    if (keys.some((k) => !this.seen.has(k)) || world.time - this.planAt > 0.5) {
      this.seen = new Set(keys);
      this.planAt = world.time;
      this.plan = this.search(world, known);
    }
    const next = this.plan[Math.min(this.plan.length - 1, Math.floor((world.time - this.planAt) / STEP))];
    if (!next) return { moveX: 0, moveY: 0 };
    const dx = next.x - p.x;
    const dy = next.y - p.y;
    const d = Math.hypot(dx, dy);
    return d < 2 ? { moveX: 0, moveY: 0 } : { moveX: dx / d, moveY: dy / d };
  }

  private search(world: World, known: World['telegraphs']): { x: number; y: number }[] {
    const p = world.player;
    const { width, height } = world.config.arena;
    const reach = world.config.player.speed * STEP;
    if (!known.length && !world.hazards.length) return [];
    // 보스 몸 안으로는 걸어 들어갈 수 없음 (고리 안쪽 = 보스 자리로 가는 길을 고르지 않게)
    const bodies = world.enemies.filter((e) => e.alive && e.kind === 'boss').map((e) => ({ x: e.x, y: e.y, min: p.radius + e.radius }));
    // 걸음마다 그때 살아 있는 위험만 추림 (판정이 두 걸음 사이에 떨어지면 두 자리 모두 안전해야 함)
    type Zone = { weight: number; covers: (x: number, y: number) => boolean };
    const zonesAt = (k: number): Zone[] => {
      const out: Zone[] = [];
      for (const t of known) {
        const at = t.at - world.time;
        // 이 걸음까지 닿을 수 없는 원은 셈에서 뺌
        const far = (x: number, y: number, r: number) => t.attack.shape === 'circle' && Math.hypot(x - p.x, y - p.y) > r + reach * k + 2 * CELL + 24;
        if (at > (k - 1) * STEP - 0.02 && at < (k + 1) * STEP + 0.02 && !far(t.x, t.y, (t.attack.radius ?? 0) * t.scale)) out.push({ weight: 1, covers: (x, y) => world.telegraphCovers(t, x, y) });
        // 판정 뒤 남아서 흘러가거나 도는 것까지 내다봄
        const a = t.attack;
        const age = k * STEP - at;
        if (a.persist && age > 0 && age < a.persist) {
          const flow = (a.drift ?? 0) * age;
          const later = { ...t, x: t.x + Math.cos(t.angle) * flow, y: t.y + Math.sin(t.angle) * flow, angle: t.angle + (((a.rotateDeg ?? 0) * Math.PI) / 180) * age };
          const grow = (a.expand ?? 0) * age;
          out.push({ weight: 0.5, covers: (x, y) => world.telegraphCovers(later, x, y, (a.radius ?? 0) * t.scale + grow, (a.inner ?? 0) * t.scale + grow) });
        }
      }
      for (const h of world.hazards) if (h.until > world.time + k * STEP) out.push({ weight: 0.5, covers: (x, y) => world.hazardCovers(h, x, y, k * STEP) });
      return out;
    };
    let steps = MAX_STEPS;
    while (steps > 1 && !zonesAt(steps).length) steps--;
    const cols = Math.ceil(width / CELL) + 1;
    const size = cols * (Math.ceil(height / CELL) + 1);
    const cell = (x: number, y: number) => Math.round(y / CELL) * cols + Math.round(x / CELL);
    const xs = [new Float64Array(size)];
    const ys = [new Float64Array(size)];
    const from: Int32Array[] = [new Int32Array(size)];
    let cost = new Float64Array(size).fill(Infinity);
    const start = cell(p.x, p.y);
    xs[0]![start] = p.x;
    ys[0]![start] = p.y;
    cost[start] = 0;
    for (let k = 1; k <= steps; k++) {
      const next = new Float64Array(size).fill(Infinity);
      const risk = new Float64Array(size).fill(-1);
      const nx = new Float64Array(size);
      const ny = new Float64Array(size);
      const back = new Int32Array(size);
      const zones = zonesAt(k);
      const danger = (x: number, y: number) => zones.reduce((sum, z) => sum + (z.covers(x, y) ? z.weight : 0), 0);
      for (let i = 0; i < size; i++) {
        if (cost[i] === Infinity) continue;
        // 위험이 없는 걸음은 여덟 방향이면 충분함
        for (let d = -1; d < DIRS.length; d += zones.length || d < 0 ? 1 : 2) {
          const x = xs[k - 1]![i]! + (d < 0 ? 0 : DIRS[d]![0] * reach);
          const y = ys[k - 1]![i]! + (d < 0 ? 0 : DIRS[d]![1] * reach);
          if (x < p.radius || y < p.radius || x > width - p.radius || y > height - p.radius) continue;
          if (d >= 0 && bodies.some((o) => Math.hypot(x - o.x, y - o.y) < Math.min(o.min, Math.hypot(xs[k - 1]![i]! - o.x, ys[k - 1]![i]! - o.y)))) continue;
          const j = cell(x, y);
          // 칸 안의 오차만큼 넉넉히: 둘레 네 점도 봄
          if (risk[j]! < 0) risk[j] = zones.length ? danger(x, y) + 0.1 * EDGE.reduce((m, [ex, ey]) => Math.max(m, danger(x + ex, y + ey)), 0) : 0;
          // 같은 값이면 덜 움직이고, 움직일 거면 미루지 않는 길
          const c = cost[i]! + risk[j]! + (d < 0 ? 0 : 0.0005 * (1 + k / MAX_STEPS));
          if (c < next[j]!) {
            next[j] = c;
            nx[j] = x;
            ny[j] = y;
            back[j] = i;
          }
        }
      }
      xs.push(nx);
      ys.push(ny);
      from.push(back);
      cost = next;
    }
    let best = start;
    for (let i = 0; i < size; i++) if (cost[i]! < cost[best]!) best = i;
    const path: { x: number; y: number }[] = [];
    for (let k = steps, i = best; k > 0; i = from[k]![i]!, k--) path.unshift({ x: xs[k]![i]!, y: ys[k]![i]! });
    return path;
  }
}
