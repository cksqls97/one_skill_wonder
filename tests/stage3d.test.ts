// 3D 전투 화면 (V3): 화면 없이 확인할 수 있는 것. 데이터와 모델이 맞는지, 어떤 동작에서도 뼈대가 깨지지 않는지, 쓰러지면 정말 눕는지
import { describe, expect, it } from 'vitest';
import { Rig } from '../src/game/render3d/kit';
import { actionWeights, moveFor, MOVES } from '../src/game/render3d/attackMoves';
import { enemyTypes } from '../src/game/sim/config';
import { MODELS, type ModelId } from '../src/game/render3d/models';
import { animate, type MotionInput } from '../src/game/render3d/motion';
import { Ragdoll } from '../src/game/render3d/ragdoll';
import { fx3dDef } from '../src/game/render3d/vfx';
import { visualsConfig } from '../src/game/scenes/visuals';

const DT = 1 / 60;
const ids = Object.keys(MODELS) as ModelId[];
const stand = (x: number, more: Partial<MotionInput> = {}): MotionInput => ({ t: x, dt: DT, x: x * 200, z: 0, yaw: Math.PI / 2, size: 1, lean: 0.2, look: 0, ...more });
const finite = (rig: Rig) => {
  rig.root.updateMatrixWorld(true);
  return rig.bones.every((b) => b.matrixWorld.elements.every(Number.isFinite));
};

describe('3D 전투 화면', () => {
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
        if (named) expect(Object.keys(MOVES[kind]!.moves), `${type} ${a.id}`).toContain(named);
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
    const a = { id: 1, move, from: 0, first: 1.5, last: 1.5, cut: null };
    expect(actionWeights(a, 1.5, 9)!.r).toBeGreaterThan(0.6);
    expect(actionWeights(a, 1.2, 9)!.r).toBe(0);
    for (let t = 0; t < 1.2; t += 0.1) expect(actionWeights(a, t + 0.1, 9)!.g).toBeGreaterThan(actionWeights(a, t, 9)!.g);
    expect(actionWeights(a, 4, 9)).toBeNull();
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
    const lasting = ['flame', 'vortex', 'sonic', 'mine', 'bolt', 'beam'];
    for (const key of new Set(Object.values(visualsConfig.threat.hazardFx))) {
      const d = fx3dDef(fx, key)!;
      expect(!!d.hold || lasting.includes(d.p), key).toBe(true);
    }
  });
});
