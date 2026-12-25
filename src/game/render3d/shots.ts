// 보스가 쏘아 보내는 것 (V3): 손·총구에서 나와 빨간 예고 자리로 날아가, 판정 순간에 닿음. 그림만이고 맞는 판정은 예고 자리가 함
import * as T from 'three';
import type { Launch, ShotKind } from './attackMoves';
import type { Rig } from './kit';

/** 종류마다 한 번에 그리는 최대 개수, 크기, 닿는 높이, 빛의 세기 */
const CAP = 48;
const GROUND = 3;
const LOOK: Record<ShotKind, { size: readonly [number, number, number]; spin: number; glow: number }> = {
  shell: { size: [3.4, 3.4, 10], spin: 0, glow: 1.6 },
  orb: { size: [6, 6, 6], spin: 4, glow: 1.7 },
  blade: { size: [2.2, 5, 11], spin: 22, glow: 1.7 },
  wave: { size: [30, 12, 17], spin: 0, glow: 1.5 },
  bolt: { size: [2.2, 2.2, 34], spin: 0, glow: 2.1 },
};
/** 땅을 타고 가는 파동의 높이 */
const WAVE_HEIGHT = 7;

/** 앞(+z)으로 휜 초승달 */
function crescent(): T.BufferGeometry {
  const s = new T.Shape();
  s.absarc(0, -0.5, 1, 0.15, Math.PI - 0.15, false);
  s.quadraticCurveTo(0, 0.55, Math.cos(0.15), Math.sin(0.15) - 0.5);
  return new T.ExtrudeGeometry(s, { depth: 0.25, bevelEnabled: false, curveSegments: 10 }).rotateX(Math.PI / 2);
}
const GEOMETRY: Record<ShotKind, () => T.BufferGeometry> = {
  shell: () => new T.OctahedronGeometry(1),
  orb: () => new T.IcosahedronGeometry(1, 1),
  blade: () => new T.OctahedronGeometry(1),
  wave: crescent,
  bolt: () => new T.OctahedronGeometry(1),
};

export interface ShotPoint {
  x: number;
  y: number;
  z: number;
  /** 이번 프레임에 막 나감 */
  fresh: boolean;
}

export class Shots {
  private readonly meshes: Record<ShotKind, T.InstancedMesh>;
  /** 예고 번호 → 나간 자리 */
  private from = new Map<number, { at: T.Vector3; seen: boolean }>();
  private readonly o = new T.Object3D();
  private readonly p = new T.Vector3();
  private readonly ahead = new T.Vector3();
  private readonly c = new T.Color();

  constructor(scene: T.Scene) {
    this.meshes = Object.fromEntries(
      (Object.keys(LOOK) as ShotKind[]).map((k) => {
        const m = new T.InstancedMesh(GEOMETRY[k](), new T.MeshBasicMaterial({ side: T.DoubleSide }), CAP);
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(T.DynamicDrawUsage);
        m.setColorAt(0, this.c);
        m.count = 0;
        m.visible = false;
        scene.add(m);
        return [k, m];
      }),
    ) as unknown as Record<ShotKind, T.InstancedMesh>;
  }

  clear(): void {
    this.from.clear();
  }
  begin(): void {
    for (const m of Object.values(this.meshes)) m.count = 0;
    for (const f of this.from.values()) f.seen = false;
  }
  /** 하나를 그림. q = 날아간 정도 0~1, (x, z) = 닿을 자리 */
  add(id: number, rig: Rig, l: Launch, q: number, x: number, z: number, color: string): ShotPoint {
    let f = this.from.get(id);
    const fresh = !f;
    if (!f) {
      const [ox, oy, oz] = l.off ?? [0, 0, 0];
      const joint = (l.from === 'blade' ? rig.blade : rig.joints[l.from]) ?? rig.joints.handR;
      joint.updateWorldMatrix(true, false);
      this.from.set(id, (f = { at: joint.localToWorld(new T.Vector3(l.sides && id % 2 ? -ox : ox, oy, oz)), seen: true }));
      if (l.kind === 'wave') f.at.y = WAVE_HEIGHT;
    }
    f.seen = true;
    const k = Math.max(0, Math.min(1, q));
    const at = (t: number, out: T.Vector3) => out.set(f.at.x + (x - f.at.x) * t, f.at.y + ((l.kind === 'wave' ? WAVE_HEIGHT : GROUND) - f.at.y) * t + l.arc * 4 * t * (1 - t), f.at.z + (z - f.at.z) * t);
    at(k, this.p);
    const { o, p } = this;
    const look = LOOK[l.kind];
    const mesh = this.meshes[l.kind];
    if (mesh.count < CAP) {
      o.position.copy(p);
      o.lookAt(at(k + 0.02, this.ahead));
      if (look.spin) o.rotateX(k * look.spin);
      o.scale.set(...look.size);
      o.updateMatrix();
      mesh.setMatrixAt(mesh.count, o.matrix);
      mesh.setColorAt(mesh.count++, this.c.set(color).multiplyScalar(look.glow));
    }
    return { x: p.x, y: p.y, z: p.z, fresh };
  }
  end(): void {
    for (const m of Object.values(this.meshes)) {
      m.visible = m.count > 0;
      if (!m.count) continue;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
    for (const [id, f] of this.from) if (!f.seen) this.from.delete(id);
  }
}
