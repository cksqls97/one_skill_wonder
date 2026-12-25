// 3D 전투 화면 (V3): 화면 없이 확인할 수 있는 것. 데이터와 모델이 맞는지, 어떤 동작에서도 뼈대가 깨지지 않는지, 쓰러지면 정말 눕는지
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rig, type Model } from '../src/game/render3d/kit';
import { actionWeights, moveFor, movesOf, MOVES, type AttackMove } from '../src/game/render3d/attackMoves';
import { aimOf, beatsOf, flightOf, isPlaced } from '../src/game/render3d/attackPlan';
import type { Telegraph } from '../src/game/sim/world';
import { enemyTypes, type EnemyAttackDef } from '../src/game/sim/config';
import { MODELS, type ModelId } from '../src/game/render3d/models';
import { animate, type MotionInput } from '../src/game/render3d/motion';
import { Ragdoll } from '../src/game/render3d/ragdoll';
import { summonFor } from '../src/game/render3d/summons';
import { fx3dDef } from '../src/game/render3d/vfx';
import { visualsConfig } from '../src/game/scenes/visuals';

const DT = 1 / 60;
const ids = Object.keys(MODELS) as ModelId[];
const stand = (x: number, more: Partial<MotionInput> = {}): MotionInput => ({ t: x, dt: DT, x: x * 200, z: 0, yaw: Math.PI / 2, size: 1, lean: 0.2, look: 0, ...more });
const finite = (rig: Rig) => {
  rig.root.updateMatrixWorld(true);
  return rig.bones.every((b) => b.matrixWorld.elements.every(Number.isFinite));
};

/** 1초 뒤에 치는 동작을 실제로 움직여, 판정 앞뒤 0.09초 동안 손·무기가 정면(yaw)에서 가장 덜 벗어난 각 */
const aimError = (id: ModelId, model: Model, move: AttackMove): number => {
  const rig = new Rig(model);
  let best = Math.PI;
  const act = { move, from: 0, first: 1, last: 1, cut: null };
  for (let i = -5; i < 66; i++) {
    const t = i * DT;
    const w = t > 0 ? actionWeights(act, t, Math.max(0, t - 1)) : null;
    animate(rig, id, { t, dt: DT, x: 0, z: 0, yaw: 0, size: 1, lean: 0.2, look: 0, ...(w ? { act: { move, w } } : {}) });
    if (Math.abs(t - 1) > 0.09) continue;
    rig.root.updateMatrixWorld(true);
    const from = rig.joints.torso.getWorldPosition(new Vector3());
    for (const o of [rig.joints.handR, rig.joints.handL]) {
      const d = o.getWorldPosition(new Vector3()).sub(from);
      if (Math.hypot(d.x, d.z) > 6) best = Math.min(best, Math.abs(Math.atan2(d.x, d.z)));
    }
    if (rig.blade) {
      const d = new Vector3(0, 0, 1).transformDirection(rig.blade.matrixWorld);
      if (Math.hypot(d.x, d.z) > 0.5) best = Math.min(best, Math.abs(Math.atan2(d.x, d.z)));
    }
  }
  return best;
};

// 뼈대를 수천 번 움직여 보는 계산이라 느린 컴퓨터에서는 기본 제한(5초)을 넘을 수 있음
describe('3D 전투 화면', { timeout: 30000 }, () => {
  it('설정의 모델 목록이 실제 모델과 같다', () => {
    const c = visualsConfig.stage3d;
    expect(Object.keys(c.modelScale).sort()).toEqual([...ids].sort());
    expect(Object.keys(c.quality.crowd).sort()).toEqual([...ids].sort());
  });

  it('보스는 저마다 제 모델이 있다 (강화 버전은 같은 모델)', () => {
    const models = visualsConfig.stage3d.enemyModels;
    const bosses = ['swarm_operator', 'heavy_crusher', 'twin_shadow', 'railgun_sniper', 'plasma_priest', 'titan_walker', 'glitch_queen', 'neon_shogun', 'volt_weaver', 'bass_dropper'];
    expect(new Set([...bosses, 'root_aegis', 'kernel_cerberus'].map((b) => models[b])).size).toBe(bosses.length + 2);
    for (const b of bosses) expect(models[`${b}_re`]).toBe(models[b]);
  });

  it.each(ids)('%s: 걷기·공격·구르기·눕기 어느 동작에서도 뼈대가 유한하다', (id) => {
    const rig = new Rig(MODELS[id]());
    const poses: Partial<MotionInput>[] = [{}, ...Object.values(MOVES[id]?.moves ?? {}).flatMap((move) => [{ act: { move, w: { g: 1.1, r: 0, k: 1 } } }, { act: { move, w: { g: 1.1, r: 1.1, k: 1 } } }]), { dazed: 1 }, { roll: 0.5 }, { floored: 1 }, { cut: 0.5, cutSide: 'left' }, { look: Math.PI }];
    for (const pose of poses)
      for (let i = 0; i < 30; i++) {
        animate(rig, id, stand(i * DT, pose));
        expect(finite(rig)).toBe(true);
      }
    // 순간이동 (배속 중 한 프레임에 멀리 옮김)
    animate(rig, id, stand(50));
    expect(finite(rig)).toBe(true);
  });

  it('모든 적의 공격에 동작이 있고, 보스는 공격마다 다른 동작을 쓴다', () => {
    const c = visualsConfig.stage3d;
    for (const [type, def] of Object.entries(enemyTypes)) {
      const kind = c.enemyModels[type] ?? c.fallbackModel;
      const attacks = def.attacks ?? [];
      const used = attacks.map((a) => {
        const named = c.attackMoves[a.id];
        for (const name of movesOf(kind, a)) expect(Object.keys(MOVES[kind]!.moves), `${type} ${a.id}`).toContain(name);
        // 정해 둔 동작도 그 공격의 갈래(직접 치기·쏘기·던지기 …)에 맞는 것이어야 함
        if (named) expect(movesOf(kind, a), `${type} ${a.id}`).toContain(named);
        const move = moveFor(kind, a, c.attackMoves);
        expect(move, `${type} ${a.id}`).not.toBeNull();
        return move;
      });
      // 한 동작이 그 보스 공격의 절반을 넘지 않음 (타이탄·감시 노드처럼 공격 종류가 적은 것은 제외)
      if (def.boss && attacks.length >= 12) {
        const top = Math.max(...used.map((m) => used.filter((x) => x === m).length));
        expect(top / used.length, type).toBeLessThanOrEqual(0.55);
      }
    }
  });

  it('공격 동작: 예고가 끝나는 순간에 치고, 치기 전에는 움직임이 멈춰 있지 않다', () => {
    const move = MOVES.crusher!.moves.slam!;
    const a = { move, from: 0, first: 1.5, last: 1.5, cut: null };
    expect(actionWeights(a, 1.5, 9)!.r).toBeGreaterThan(0.6);
    expect(actionWeights(a, 1.2, 9)!.r).toBe(0);
    for (let t = 0; t < 1.2; t += 0.1) expect(actionWeights(a, t + 0.1, 9)!.g).toBeGreaterThan(actionWeights(a, t, 9)!.g);
    expect(actionWeights(a, 4, 9)).toBeNull();
  });

  const warning = (a: EnemyAttackDef): Telegraph => ({ id: 1, enemyId: 1, attack: a, x: 90, y: 0, angle: 0, scale: 1, start: 0, at: 1, damage: 1, repeatsLeft: 0, primary: true });
  /** 투사체를 쓰지 않기로 한 보스 (2026-12-25 사용자): 쇼군은 검객, 볼트 위버는 설치형 */
  const direct = new Set<ModelId>(['shogun', 'weaver']);

  it('떨어진 자리를 치는 공격은 모두 몸에서 쏘아 보내고, 판정 순간에 닿는다', () => {
    const c = visualsConfig.stage3d;
    for (const [type, def] of Object.entries(enemyTypes)) {
      const kind = c.enemyModels[type] ?? c.fallbackModel;
      for (const a of def.attacks ?? []) {
        const move = moveFor(kind, a, c.attackMoves)!;
        const flight = flightOf(a, move);
        // 선마다 분신·말뚝을 세우는 보스의 직선 공격은 그것이 그 자리에서 침 (summons.ts)
        const summoned = summonFor(kind, warning(a), { x: 0, y: 0 }) !== null;
        if (isPlaced(a) && !summoned && !direct.has(kind)) expect(flight, `${type} ${a.id}`).toBeGreaterThan(0.05);
        if (!isPlaced(a)) expect(flight).toBe(0);
        if (flight) expect(MOVES[kind]!.glow, kind).toBeDefined();
        // 자리가 고정된 뒤에 쏨
        if (a.track) expect(flight).toBeLessThanOrEqual(a.track);
      }
    }
  });

  it('크러셔는 아무것도 던지지 않고, 떨어진 자리는 뛰어올라 내려찍는다', () => {
    for (const m of Object.values(MOVES.crusher!.moves)) expect(m.launch).toBeUndefined();
    const c = visualsConfig.stage3d;
    for (const type of ['heavy_crusher', 'heavy_crusher_re'])
      for (const a of enemyTypes[type]!.attacks.filter((x) => x.jump)) expect(['leap', 'drop'].map((n) => MOVES.crusher!.moves[n]), a.id).toContain(moveFor('crusher', a, c.attackMoves));
  });

  it('쇼군은 아무것도 쏘지 않고, 여러 줄을 한꺼번에 치면 줄마다 분신·칼·총이 하나씩 선다', () => {
    for (const m of Object.values(MOVES.shogun!.moves)) expect(m.launch).toBeUndefined();
    const c = visualsConfig.stage3d;
    for (const [type, def] of Object.entries(enemyTypes)) {
      const kind = c.enemyModels[type] ?? c.fallbackModel;
      if (!MOVES[kind]?.summon) continue;
      for (const a of def.attacks ?? []) {
        if (a.shape !== 'line' || a.lunge) continue;
        // 제자리에서 돌며 차례로 쏘는 총은 몸이 직접 쏨 (2026-12-25 사용자)
        if (kind === 'sniper' && a.spokeDelay) {
          expect(summonFor(kind, warning(a), { x: 0, y: 0 }), `${type} ${a.id}`).toBeNull();
          continue;
        }
        const many = (a.spokes ?? 1) > 1 || !!a.volley || isPlaced(a);
        if (many) expect(summonFor(kind, warning(a), { x: 0, y: 0 }), `${type} ${a.id}`).toBe(MOVES[kind]!.summon);
      }
    }
  });

  it('타이탄의 도는 화염은 갈래마다 뿜는 분사구가 있다', () => {
    const c = visualsConfig.stage3d;
    for (const type of ['titan_walker', 'titan_walker_re'])
      for (const a of enemyTypes[type]!.attacks.filter((x) => x.shape === 'cone' && x.rotateDeg)) {
        const at = new Set((moveFor('titan', a, c.attackMoves)!.nozzles ?? []).map((n) => n.at));
        expect(at.size, a.id).toBe(a.spokes ?? 1);
      }
  });

  it('벌어진 판정은 한 번씩 따로 치고, 촘촘한 판정은 이어 쏘며, 몸은 그 방향을 향한다', () => {
    const attack = enemyTypes.twin_shadow_re!.attacks!.find((a) => a.id === 're_shadow_clock')!;
    const tele = (at: number, angle: number): Telegraph => ({ id: at, enemyId: 1, attack, x: 0, y: 0, angle, scale: 1, start: 0, at, damage: 1, repeatsLeft: 0, primary: true });
    const move = MOVES.shadow!.moves.spin!;
    const slow = beatsOf([1, 1.35, 1.7].map((at, i) => tele(at, i)), move);
    expect(slow.length).toBe(3);
    slow.forEach((b, i) => expect(aimOf(b, 0, { x: 0, y: 0 }, 0)).toBe(i));
    const fast = beatsOf([1, 1.1, 1.2].map((at, i) => tele(at, i)), move);
    expect(fast.length).toBe(1);
    // 돌며 이어 칠 때는 갈래 사이를 멈추지 않고 돎 (몸이 뒤따르는 만큼 조금 앞을 봄)
    const spin = [1, 1.05, 1.1, 1.15, 1.2].map((at) => aimOf(fast[0]!, at, { x: 0, y: 0 }, 0)!);
    spin.forEach((x, i) => i && expect(x).toBeGreaterThanOrEqual(spin[i - 1]!));
    expect(Math.abs(spin[2]! - 1)).toBeLessThan(0.5);
    expect(spin[4]).toBe(2);
    // 한꺼번에 여러 방향이면 플레이어 쪽
    expect(aimOf(beatsOf([tele(1, 0), tele(1, 1.5), tele(1, 3)], move)[0]!, 0, { x: 0, y: 0 }, 1.4)).toBe(1.5);
  });

  it('직접 치는·쏘는 동작은 판정 순간 앞뒤로 손이나 무기가 공격 방향을 지난다', () => {
    const out: string[] = [];
    for (const [id, set] of Object.entries(MOVES) as [ModelId, NonNullable<(typeof MOVES)[ModelId]>][]) {
      if (id === 'aegis' || id === 'node' || id === 'cerberus') continue;
      const model = MODELS[id]();
      const names = new Set([...(set.by.fan ?? []), ...(set.by.shot ?? []), ...(set.by.dash ?? []), ...(set.by.field ?? []), ...(set.by.cut ?? [])]);
      for (const name of names) {
        // 어깨 포드에서 쏘거나 어깨로 들이받는 동작은 손이 앞을 향하지 않음
        if (set.moves[name]!.launch?.from === 'torso' || name === 'charge') continue;
        const off = aimError(id, model, set.moves[name]!);
        if (off > 0.5) out.push(`${id}.${name} ${off.toFixed(2)}`);
      }
    }
    expect(out.join(" ")).toBe("");
  });

  it.each(ids.filter((id) => id !== 'hero'))('%s: 쓰러지면 1.5초 안에 바닥에 눕고 땅 밑으로 꺼지지 않는다', (id) => {
    for (let k = 0; k < 8; k++) {
      const rig = new Rig(MODELS[id]());
      for (let i = 0; i < 20; i++) animate(rig, id, stand(i * DT));
      const top = () => doll.p.top.y;
      const doll = new Ragdoll(rig, (k * Math.PI) / 4, 125, 100, 0);
      const before = top();
      for (let i = 0; i < 90; i++) doll.step(DT);
      expect(finite(rig)).toBe(true);
      expect(top()).toBeLessThan(before * 0.45);
      for (const p of Object.values(doll.p)) expect(p.y).toBeGreaterThan(-2);
    }
  });
});

describe('3D 이펙트', () => {
  /** 색조(0~360)와 채도 */
  const hue = (c: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number];
    const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
    const d = max - min;
    if (!d) return { h: 0, s: 0 };
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: d / max };
  };

  it('빨강은 위험 표시에만: 스킬·진화 단계·적 공격 이펙트의 색에 빨강이 없다', () => {
    const { fx } = visualsConfig.stage3d;
    const ec = visualsConfig.evolutionColors;
    const tones = [...Object.values(fx.skills), ...Object.values(fx.keys).flatMap((d) => (Array.isArray(d.tone) ? [d.tone] : [])), ...[...ec.steps, ec.mutation].map((c) => [c.primary, c.secondary])];
    for (const c of tones.flat()) {
      const { h, s } = hue(c);
      expect(s > 0.5 && (h < 18 || h > 340), `${c} 색조 ${h.toFixed(0)}`).toBe(false);
    }
  });

  it('땅에 남는 공격의 이펙트는 멈춰 있어도 계속 보이는 모양이다', () => {
    const { fx } = visualsConfig.stage3d;
    // 시간이 지나도 사라지지 않는 모양 (나머지는 hold로 바꿔 줘야 함)
    const lasting = ['flame', 'jet', 'vortex', 'sonic', 'mine', 'bolt', 'beam'];
    for (const key of new Set(Object.values(visualsConfig.threat.hazardFx))) {
      const d = fx3dDef(fx, key)!;
      expect(!!d.hold || lasting.includes(d.p), key).toBe(true);
    }
  });
});
