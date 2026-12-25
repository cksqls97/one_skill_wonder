// 화염 분사 (V3, 그림만): 분사구에서 뿜은 불덩이가 부채꼴 끝까지 이어짐. 위험 지대의 지금 방향을 그대로 따라감
import * as T from 'three';

const CAP = 260;
/** 갈래 하나의 불덩이 수, 초당 나아가는 정도, 굵기(분사구 → 끝), 흔들리는 폭(부채꼴 반각의 비율), 붙는 시간(초) */
const JET = { n: 40, speed: 2.1, size: [2, 10.5], long: 1.9, spread: 0.72, ignite: 0.16, rise: 9, end: 0.97 } as const;
/** 불씨만 있는 동안의 길이와 굵기 */
const PILOT = { n: 5, reach: 22, size: 2.4 };
/** 뿌리 → 끝의 색 (빨강은 위험 표시에만 쓰므로 주황까지) */
const COLORS = ['#fff6d8', '#ffd86a', '#ffa22e', '#e8782a', '#6a4a52'].map((c) => new T.Color(c));
const GLOW = [2.1, 1.9, 1.6, 1.15, 0.5];

export class Jets {
  private readonly mesh: T.InstancedMesh;
  private readonly o = new T.Object3D();
  private readonly c = new T.Color();
  constructor(
    scene: T.Scene,
    private readonly stretch: number,
  ) {
    this.mesh = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), new T.MeshBasicMaterial(), CAP);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.c);
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  begin(): void {
    this.mesh.count = 0;
  }
  private blob(x: number, y: number, z: number, size: number, heat: number, spin: number, dir: number | null = null): void {
    const { mesh, o, c } = this;
    if (mesh.count >= CAP || size <= 0.05) return;
    o.position.set(x, y, z);
    // 나아가는 쪽으로 늘어난 불꽃 (방향이 없으면 둥근 불씨)
    if (dir === null) o.rotation.set(spin, spin * 1.7, 0);
    else o.rotation.set(0, dir, spin, 'YXZ');
    o.scale.set(size, size, size * (dir === null ? 1 : JET.long));
    o.updateMatrix();
    mesh.setMatrixAt(mesh.count, o.matrix);
    const k = Math.min(COLORS.length - 1.001, Math.max(0, heat) * (COLORS.length - 1));
    const i = Math.floor(k);
    c.copy(COLORS[i]!).lerp(COLORS[i + 1]!, k - i).multiplyScalar(GLOW[i]! + (GLOW[i + 1]! - GLOW[i]!) * (k - i));
    mesh.setColorAt(mesh.count++, c);
  }
  /** 뿜는 중: from = 분사구(3D), (x, y) = 부채꼴 꼭짓점(전투 좌표), age = 뿜기 시작한 뒤, left = 남은 시간 */
  fire(from: T.Vector3, x: number, y: number, angle: number, half: number, radius: number, time: number, age: number, left: number, share = 1): void {
    const reach = Math.min(1, age / JET.ignite) * Math.min(1, left / JET.ignite + 0.15);
    const n = Math.round(JET.n * share);
    for (let i = 0; i < n; i++) {
      const r1 = Math.abs(Math.sin(i * 91.7 + 1.3) * 437.5) % 1;
      const r2 = Math.abs(Math.sin(i * 37.1 + 4.1) * 915.3) % 1;
      const u = (time * JET.speed * (0.85 + r2 * 0.3) + i / n) % 1;
      if (u > reach) continue;
      const a = angle + (r1 * 2 - 1) * half * JET.spread + Math.sin(time * 11 + i) * 0.03;
      const d = radius * JET.end * u;
      const k = Math.min(1, u * 2.4);
      // 분사구에서 나와 부채꼴 안으로 퍼짐
      const px = from.x + (x + Math.cos(a) * d - from.x) * k;
      const pz = from.z + ((y + Math.sin(a) * d) * this.stretch - from.z) * k;
      const py = from.y + (7 - from.y) * Math.min(1, u * 1.5) + u * u * JET.rise;
      const size = (JET.size[0] + (JET.size[1] - JET.size[0]) * u ** 0.8) * (u > 0.8 ? Math.max(0, (1 - u) / 0.2) : 1) * (0.75 + r2 * 0.5);
      this.blob(px, py, pz, size, u * 0.95 + r1 * 0.22 - 0.1, time * 6 + i, Math.atan2(Math.cos(a), Math.sin(a) * this.stretch));
    }
  }
  /** 뿜기 전의 불씨: 예고가 찰수록 커짐 */
  pilot(from: T.Vector3, angle: number, fill: number, time: number): void {
    for (let i = 0; i < PILOT.n; i++) {
      const u = (time * 3 + i / PILOT.n) % 1;
      const d = PILOT.reach * u * (0.3 + 0.7 * fill);
      this.blob(from.x + Math.cos(angle) * d, from.y - d * 0.15, from.z + Math.sin(angle) * d * this.stretch, PILOT.size * (0.3 + fill) * (1 - u * 0.7), u * 0.6, time * 8 + i);
    }
  }
  end(): void {
    const m = this.mesh;
    m.visible = m.count > 0;
    if (!m.count) return;
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor!.needsUpdate = true;
  }
}
