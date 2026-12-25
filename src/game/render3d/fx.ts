// 이펙트 부품 (V3): 바닥의 위험 표시(모든 모양을 셰이더 하나로 한 번에), 바닥 빛, 발밑 표시, 입자.
// 규칙은 docs/V3_PLAN.md '움직임과 이펙트 기준': 피하면 끝인 위험은 빨강, 판정 뒤에도 이어지는 위험은 lingerColor, 테두리 = 맞는 범위, 안쪽이 차서 테두리에 닿는 순간 = 맞는 순간
import * as T from 'three';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const plane = new T.PlaneGeometry(2, 2);
/** 바닥에 까는 판 (가운데 기준, 반폭 1) */
const groundPlane = plane.clone().rotateX(-Math.PI / 2);

/** 바닥에 떨어지는 빛 */
export function glow(color: string, strength: number, w: number, h: number, x: number, y: number, z: number): T.Mesh {
  const m = new T.Mesh(
    groundPlane,
    new T.ShaderMaterial({
      uniforms: { A: { value: new T.Color(color) }, k: { value: strength } },
      vertexShader: VS,
      fragmentShader: 'uniform vec3 A; uniform float k; varying vec2 vUv; void main(){ float r = length(vUv * 2. - 1.); gl_FragColor = vec4(A, pow(max(0., 1. - r), 2.) * k); }',
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  m.scale.set(w / 2, 1, h / 2);
  m.position.set(x, y, z);
  return m;
}

/** 내 발밑 표시: 가는 청록 고리 */
export function selfRing(radius: number): T.Mesh {
  const m = new T.Mesh(
    groundPlane,
    new T.ShaderMaterial({
      vertexShader: VS,
      fragmentShader: 'varying vec2 vUv; void main(){ float r = length(vUv * 2. - 1.); gl_FragColor = vec4(.1, .85, 1., smoothstep(.78, .84, r) * (1. - smoothstep(.93, .99, r)) * .6 + max(0., 1. - r) * .12); }',
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  m.scale.setScalar(radius);
  m.renderOrder = 3;
  return m;
}

/** 위험 하나의 모양 (전투 좌표: z = 전투 y. 땅을 늘리는 것은 셰이더가 함, 각도는 전투 좌표의 라디안: x축 0, z축 쪽으로 증가) */
export interface DangerShape {
  kind: 'circle' | 'ring' | 'cone' | 'line';
  x: number;
  z: number;
  angle: number;
  /** 원·고리·부채꼴의 반지름과 고리 안쪽 반지름 */
  radius: number;
  inner: number;
  /** 부채꼴 반각 */
  half: number;
  /** 직선: 시작점에서의 거리(가운데 정렬이면 음수부터), 폭 */
  from: number;
  length: number;
  width: number;
  /** 예고 진행 0~1 (1 = 맞는 순간), 지금 맞는 중이면 on = 1 */
  fill: number;
  on: number;
  alpha: number;
  /** 자리가 고정된 순간의 밝기 0~1 */
  lock: number;
  /** 판정 뒤에도 이어지는 위험(도는 것·남는 것): 빨강 대신 lingerColor */
  lingers: boolean;
}
const KIND = { circle: 0, ring: 1, cone: 2, line: 3 } as const;
/** 테두리 두께 (땅 위 거리) */
const EDGE = 2.4;
const DANGER_CAP = 128;
const HOLES = 8;

const DANGER_FRAGMENT = `
uniform vec3 uLinger;
varying vec2 vL; varying vec4 vA, vB, vS;
void main(){
  float r = length(vL), kind = vA.x, d, f;
  if (kind < .5) { d = r - vA.y; f = r / vA.y; }
  else if (kind < 1.5) { d = max(r - vA.y, vA.z - r); f = (r - vA.z) / max(.01, vA.y - vA.z); }
  else if (kind < 2.5) {
    float a = abs(atan(vL.y, vL.x)) - vB.x;
    d = max(r - vA.y, a > 1.5708 ? r : r * sin(a));
    f = r / vA.y;
  } else {
    float y = abs(vL.y) - vB.w * .5;
    d = max(max(vB.y - vL.x, vL.x - vB.y - vB.z), y);
    f = abs(vL.y) / (vB.w * .5);
  }
  float px = fwidth(d);
  if (d > px) discard;
  float edge = smoothstep(-${EDGE.toFixed(1)} - px, -${EDGE.toFixed(1)}, d);
  float inside = 1. - smoothstep(-px, px, d);
  float full = step(f, vS.x);
  // 차오르는 가장자리는 조금 더 밝게: 언제 닿는지 보임
  float front = full * smoothstep(.12, 0., vS.x - f) * (1. - vS.y);
  float a = max(edge * .95, .15 + full * .30 + front * .22 + vS.y * .14 + vS.w * .35);
  gl_FragColor = vec4(mix(vec3(1., .10, .14), uLinger, vA.w) * (1. + vS.y * .12), a * inside * vS.z);
}`;

/** 바닥의 모든 위험 표시: 한 번에 그림. 매 프레임 begin → add(위험마다) → end */
export class DangerField {
  private readonly mesh: T.Mesh;
  private readonly geo = new T.InstancedBufferGeometry();
  private readonly attrs: Record<'place' | 'quad' | 'sa' | 'sb' | 'ss', T.InstancedBufferAttribute>;
  private readonly safe: T.Mesh;
  private readonly safeU = { uP: { value: 0 }, uOn: { value: 0 }, uO: { value: 0 }, uH: { value: Array.from({ length: HOLES }, () => new T.Vector3()) }, uHalf: { value: new T.Vector2() }, uStretch: { value: 1 } };
  private n = 0;
  /** stretch: 땅의 세로를 늘린 정도 (stage.ts) */
  constructor(scene: T.Scene, arenaW: number, arenaH: number, stretch: number, lingerColor: string) {
    this.geo.setAttribute('position', groundPlane.attributes.position!);
    this.geo.setIndex(groundPlane.index);
    const attr = (size: number) => {
      const a = new T.InstancedBufferAttribute(new Float32Array(DANGER_CAP * size), size);
      a.setUsage(T.DynamicDrawUsage);
      return a;
    };
    this.attrs = { place: attr(4), quad: attr(4), sa: attr(4), sb: attr(4), ss: attr(4) };
    for (const [k, a] of Object.entries(this.attrs)) this.geo.setAttribute(k, a);
    this.geo.instanceCount = 0;
    this.mesh = new T.Mesh(
      this.geo,
      new T.ShaderMaterial({
        // place: x, z, cos, sin / quad: 판의 가운데와 반폭 (모양의 앞 방향 기준)
        vertexShader: `attribute vec4 place, quad, sa, sb, ss; varying vec2 vL; varying vec4 vA, vB, vS;
          void main(){ vL = quad.xy + position.xz * quad.zw; vA = sa; vB = sb; vS = ss;
            vec2 w = place.xy + vec2(place.z * vL.x - place.w * vL.y, place.w * vL.x + place.z * vL.y);
            gl_Position = projectionMatrix * viewMatrix * vec4(w.x, 1.1, w.y * ${stretch.toFixed(5)}, 1.); }`,
        uniforms: { uLinger: { value: new T.Color(lingerColor) } },
        fragmentShader: DANGER_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    // 안전지대형: 경기장 전체가 위험하고 빈 원만 안전 (초록)
    this.safeU.uHalf.value.set(arenaW / 2, arenaH / 2);
    this.safeU.uStretch.value = stretch;
    this.safe = new T.Mesh(
      groundPlane,
      new T.ShaderMaterial({
        uniforms: this.safeU,
        vertexShader: 'uniform float uStretch; varying vec2 vW, vQ; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = vec2(w.x, w.z / uStretch); vQ = position.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: `uniform float uP, uOn, uO; uniform vec3 uH[${HOLES}]; uniform vec2 uHalf; varying vec2 vW, vQ;
          void main(){ float d = 1e5; for (int i = 0; i < ${HOLES}; i++) if (uH[i].z > 0.) d = min(d, length(vW - uH[i].xy) - uH[i].z);
            float px = fwidth(d);
            if (d < 0.) { float e = smoothstep(-3. - px, -3., d); gl_FragColor = vec4(.15, 1., .62, max(e * .95, .16) * uO); return; }
            vec2 b = uHalf - abs(vQ) * uHalf; float e = 1. - smoothstep(3., 3. + px, min(b.x, b.y));
            gl_FragColor = vec4(1., .10, .14, max(e * .9, .10 + .22 * uP + .28 * uOn) * uO); }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.safe.scale.set(arenaW / 2, 1, (arenaH / 2) * stretch);
    this.safe.position.set(arenaW / 2, 1, (arenaH / 2) * stretch);
    this.safe.renderOrder = 4;
    this.safe.visible = false;
    scene.add(this.mesh, this.safe);
  }
  begin(): void {
    this.n = 0;
    this.safe.visible = false;
  }
  add(s: DangerShape): void {
    if (this.n >= DANGER_CAP || s.alpha <= 0) return;
    const { place, quad, sa, sb, ss } = this.attrs;
    const i = this.n++;
    const pad = 2;
    place.setXYZW(i, s.x, s.z, Math.cos(s.angle), Math.sin(s.angle));
    if (s.kind === 'line') quad.setXYZW(i, s.from + s.length / 2, 0, s.length / 2 + pad, s.width / 2 + pad);
    else quad.setXYZW(i, 0, 0, s.radius + pad, s.radius + pad);
    sa.setXYZW(i, KIND[s.kind], s.radius, s.inner, s.lingers ? 1 : 0);
    sb.setXYZW(i, s.half, s.from, s.length, s.width);
    ss.setXYZW(i, s.fill, s.on, s.alpha, s.lock);
  }
  addSafe(holes: readonly { x: number; y: number; r: number }[], fill: number, on: number, alpha: number): void {
    this.safe.visible = true;
    this.safeU.uP.value = fill;
    this.safeU.uOn.value = on;
    this.safeU.uO.value = alpha;
    this.safeU.uH.value.forEach((v, i) => {
      const h = holes[i];
      if (h) v.set(h.x, h.y, h.r);
      else v.set(0, 0, 0);
    });
  }
  end(): void {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }
}

export interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  life: number;
  /** 중력, 공기 저항, 굵기, 빠를수록 늘어나는 정도 */
  gravity: number;
  drag: number;
  size: number;
  stretch: number;
  /** 네모난 데이터 조각 (늘어나지 않음) */
  cube: boolean;
  /** 이 대상에게 날아가 흡수됨 */
  to: { x: number; z: number } | null;
}
const SPARK: Omit<Spark, 'x' | 'y' | 'z' | 'color' | 'life'> = { vx: 0, vy: 0, vz: 0, gravity: 260, drag: 1.5, size: 1.6, stretch: 0.035, cube: false, to: null };
/** 흡수되는 조각: 떠오르는 시간, 날아가는 속도, 닿았다고 보는 거리와 높이 */
const HOMING = { after: 0.3, speed: 420, near: 16, height: 20 };

/** 입자 (늘어나는 불꽃, 네모 조각): 한 번에 그림 */
export class Sparks {
  private list: (Spark & { age: number })[] = [];
  private readonly mesh: T.InstancedMesh;
  private readonly o = new T.Object3D();
  private readonly c = new T.Color();
  private readonly at = new T.Vector3();
  constructor(
    scene: T.Scene,
    private readonly cap: number,
  ) {
    this.mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial(), cap);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.setColorAt(0, new T.Color());
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  add(p: Pick<Spark, 'x' | 'y' | 'z' | 'color' | 'life'> & Partial<Spark>): void {
    if (this.list.length < this.cap) this.list.push({ ...SPARK, ...p, age: 0 });
  }
  clear(): void {
    this.list = [];
  }
  update(dt: number): void {
    let n = 0;
    const { o, c, at, mesh } = this;
    this.list = this.list.filter((p) => {
      p.age += dt;
      if (p.age > p.life) return false;
      if (p.to && p.age > HOMING.after) {
        const dx = p.to.x - p.x;
        const dy = HOMING.height - p.y;
        const dz = p.to.z - p.z;
        const l = Math.hypot(dx, dy, dz);
        if (l < HOMING.near) return false;
        const e = 1 - Math.exp(-9 * dt);
        p.vx += ((dx / l) * HOMING.speed - p.vx) * e;
        p.vy += ((dy / l) * HOMING.speed - p.vy) * e;
        p.vz += ((dz / l) * HOMING.speed - p.vz) * e;
        p.gravity = 0;
      }
      p.vy -= p.gravity * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vz *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.8) {
        p.y = 0.8;
        p.vy *= -0.35;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }
      const k = 1 - p.age / p.life;
      o.position.set(p.x, p.y, p.z);
      if (p.cube) o.rotation.set(p.age * 9, p.age * 7, 0);
      else o.lookAt(at.set(p.x + p.vx, p.y + p.vy + 0.001, p.z + p.vz));
      const s = p.size * (p.cube ? Math.min(1, k * 2) : k);
      o.scale.set(s, s, p.cube ? s : s + Math.hypot(p.vx, p.vy, p.vz) * p.stretch);
      o.updateMatrix();
      mesh.setMatrixAt(n, o.matrix);
      mesh.setColorAt(n++, c.set(p.color).multiplyScalar(p.cube ? 0.8 : 1.7));
      return true;
    });
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }
}
