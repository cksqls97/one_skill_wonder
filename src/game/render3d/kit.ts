// 3D 모델링 도구 (V3): 단면을 이어 뽑는 곡면(sweep), 뼈(Bone)마다 붙인 도형을 하나로 합친 모델(Model),
// 같은 모델을 한 번에 그리는 무리(Crowd). 관절 행렬은 텍스처 한 장에 담아 보내므로 적이 많아도 그리기 호출이 모델마다 3번(그림자·몸·외곽선)입니다.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 만화풍 명암 단계 (어두움 → 밝음) */
const TOON_STEPS = new Uint8Array([70, 70, 150, 215, 255]);
const ramp = new T.DataTexture(TOON_STEPS, TOON_STEPS.length, 1, T.RedFormat);
ramp.minFilter = ramp.magFilter = T.NearestFilter;
ramp.needsUpdate = true;
export const toonRamp = ramp;

/** 외곽선 두께 (모델 좌표) */
export const OUTLINE_WIDTH = 0.7;
/** 행렬 하나가 차지하는 텍셀 수 (3×4 행렬) */
const TEXELS_PER_BONE = 3;
/** 한 마리의 그리기 값: [번쩍임, 흩어짐, 불투명도, 외곽선 배율], [덧칠 색 rgb, 세기], [외곽선 색 rgb, -] */
const PARAM_TEXELS = 3;

/** 흩어짐: 몸을 작은 칸으로 나눠 칸마다 다른 때에 사라짐 */
const CELL = 'float cell(vec3 p){ p = floor(p * .62 + .01); return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.55); }';
/** 반투명: 한 점 안의 표본 중 일부만 그려(alpha to coverage) 매끈하게 비침. 정렬이 필요 없고 외곽선도 함께 옅어짐. 표본 수가 적어 생기는 단계는 아주 약한 무늬로 이음 */
const COVERAGE = 'float coverage(float a, vec2 p){ return a > .99 ? 1. : clamp(a + (fract(52.9829189 * fract(dot(floor(p), vec2(.06711056, .00583715)))) - .5) * .12, 0., 1.); }';
const BONE_FETCH = `
attribute float bone;
uniform highp sampler2D uBones;
uniform int uParam;
mat4 boneMatrix(){ int b = int(bone + .5) * ${TEXELS_PER_BONE}; int i = gl_InstanceID;
  return transpose(mat4(texelFetch(uBones, ivec2(b, i), 0), texelFetch(uBones, ivec2(b + 1, i), 0), texelFetch(uBones, ivec2(b + 2, i), 0), vec4(0., 0., 0., 1.))); }
vec4 param(int k){ return texelFetch(uBones, ivec2(uParam + k, gl_InstanceID), 0); }`;

interface BoneUniforms {
  uBones: { value: T.DataTexture };
  uParam: { value: number };
}

/** 몸 재질: 정점 색 + 발광, 윗면 테두리 빛. bones가 있으면 무리로, 없으면 움직이지 않는 물체로 그림 */
function toonMaterial(bones?: BoneUniforms): T.MeshToonMaterial {
  const m = new T.MeshToonMaterial({ vertexColors: true, gradientMap: ramp, alphaToCoverage: true });
  m.onBeforeCompile = (s) => {
    if (bones) Object.assign(s.uniforms, bones);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float glow; varying float vGlow; varying vec3 vN2, vP; varying vec4 vA, vTint;${bones ? BONE_FETCH : ''}`)
      .replace('#include <beginnormal_vertex>', bones ? 'mat4 bm = boneMatrix(); vec3 objectNormal = mat3(bm) * normal;' : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', bones ? 'vec3 transformed = (bm * vec4(position, 1.)).xyz;' : '#include <begin_vertex>')
      .replace('#include <project_vertex>', `#include <project_vertex>\nvGlow = glow; vP = position; vN2 = normalize(normalMatrix * objectNormal); vA = ${bones ? 'param(0)' : 'vec4(0., 0., 1., 1.)'}; vTint = ${bones ? 'param(1)' : 'vec4(0.)'};`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vGlow; varying vec3 vN2, vP; varying vec4 vA, vTint; ${CELL} ${COVERAGE}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vA.z < .02) discard;
        diffuseColor.a = coverage(vA.z, gl_FragCoord.xy);
        totalEmissiveRadiance += vColor.rgb * vGlow;
        float rim = smoothstep(.62, .72, 1. - abs(normalize(vN2).z)) * max(0., vN2.y * .6 + .4);
        totalEmissiveRadiance += vec3(.30, .46, .72) * rim * (1. - step(.01, vGlow));
        diffuseColor.rgb = mix(diffuseColor.rgb, vTint.rgb * .35, vTint.a);
        totalEmissiveRadiance = mix(totalEmissiveRadiance, vTint.rgb * (.45 + rim), vTint.a) + vec3(vA.x);
        if (vA.y > 0.) { float q = cell(vP) - vA.y * 1.05; if (q < 0.) discard; totalEmissiveRadiance += vec3(.12, .75, .62) * (1. - smoothstep(0., .22, q)); }`,
      );
  };
  m.customProgramCacheKey = () => (bones ? 'toon-bones' : 'toon-static');
  return m;
}

/** 외곽선: 법선 쪽으로 부풀린 뒷면 */
function outlineMaterial(bones?: BoneUniforms): T.ShaderMaterial {
  return new T.ShaderMaterial({
    side: T.BackSide,
    alphaToCoverage: true,
    uniforms: { uW: { value: OUTLINE_WIDTH }, uC: { value: new T.Color('#05060f') }, ...(bones ?? {}) },
    vertexShader: bones
      ? `${BONE_FETCH} attribute vec3 on; uniform float uW; varying vec3 vP, vC; varying vec4 vA;
        void main(){ vP = position; vA = param(0); vC = param(2).rgb; gl_Position = projectionMatrix * viewMatrix * boneMatrix() * vec4(position + on * uW * vA.w, 1.); }`
      : 'attribute vec3 on; uniform float uW; uniform vec3 uC; varying vec3 vP, vC; varying vec4 vA; void main(){ vP = position; vC = uC; vA = vec4(0., 0., 1., 1.); gl_Position = projectionMatrix * modelViewMatrix * vec4(position + on * uW, 1.); }',
    fragmentShader: `${CELL} ${COVERAGE} varying vec3 vP, vC; varying vec4 vA;
      void main(){ if (vA.z < .02 || (vA.y > 0. && cell(vP) < vA.y * 1.05)) discard; gl_FragColor = vec4(vC, coverage(vA.z, gl_FragCoord.xy)); }`,
  });
}

/** 그림자용 깊이 재질 (흩어지기 시작한 몸과 반투명한 몸은 그림자가 없음) */
function shadowMaterial(bones: BoneUniforms): T.MeshDepthMaterial {
  const m = new T.MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bones);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>${BONE_FETCH}`)
      .replace('#include <begin_vertex>', 'vec4 pa = param(0); vec3 transformed = (boneMatrix() * vec4(position, 1.)).xyz * (pa.y > .45 || pa.z < .99 ? 0. : 1.);');
  };
  m.customProgramCacheKey = () => 'toon-bones-shadow';
  return m;
}

export type Vec3 = readonly [number, number, number];
const ZERO: Vec3 = [0, 0, 0];
const ONE: Vec3 = [1, 1, 1];

export const cyl = (rt: number, rb: number, h: number, n = 8): T.BufferGeometry => new T.CylinderGeometry(rt, rb, h, n);
export const torus = (r: number, t: number, n = 14): T.BufferGeometry => new T.TorusGeometry(r, t, 6, n);
/** 위쪽을 좁히거나 넓힌 상자 */
export function box(w: number, h: number, d: number, top = 1): T.BufferGeometry {
  const g = new T.BoxGeometry(w, h, d);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * top, p.getY(i), p.getZ(i) * top);
  g.computeVertexNormals();
  return g;
}

const euler = new T.Euler();
const quat = new T.Quaternion();
const mat = new T.Matrix4();
const pos = new T.Vector3();
const scl = new T.Vector3();

/** 뼈: 도형을 붙이고 자식 뼈를 매다는 틀 */
export class Bone extends T.Object3D {
  readonly parts: T.BufferGeometry[] = [];
  constructor(parent: T.Object3D | null, x = 0, y = 0, z = 0) {
    super();
    this.position.set(x, y, z);
    parent?.add(this);
  }
  /** 도형 하나 붙이기: 색, 자리, 회전, 발광, 크기 */
  put(geo: T.BufferGeometry, color: string, at: Vec3 = ZERO, rot: Vec3 = ZERO, glow = 0, size: Vec3 = ONE): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(mat.compose(pos.set(...at), quat.setFromEuler(euler.set(rot[0], rot[1], rot[2], 'XYZ')), scl.set(...size)));
    const n = g.attributes.position!.count;
    const c = new T.Color(color);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.setAttribute('color', new T.BufferAttribute(col, 3));
    g.setAttribute('glow', new T.BufferAttribute(new Float32Array(n).fill(glow), 1));
    this.parts.push(g);
    return this;
  }
}

/** 외곽선 법선: 같은 자리의 정점 법선을 모아 평균 (모서리에서 외곽선이 벌어지지 않게) */
function outlineNormals(g: T.BufferGeometry): Float32Array {
  const p = g.attributes.position!;
  const nn = g.attributes.normal!;
  const sums = new Map<string, T.Vector3>();
  const keys: string[] = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 20)},${Math.round(p.getY(i) * 20)},${Math.round(p.getZ(i) * 20)}`;
    keys.push(key);
    let s = sums.get(key);
    if (!s) sums.set(key, (s = new T.Vector3()));
    s.x += nn.getX(i);
    s.y += nn.getY(i);
    s.z += nn.getZ(i);
  }
  for (const s of sums.values()) s.normalize();
  const out = new Float32Array(p.count * 3);
  keys.forEach((k, i) => sums.get(k)!.toArray(out, i * 3));
  return out;
}

const bonesOf = (root: T.Object3D): Bone[] => {
  const out: Bone[] = [];
  root.traverse((o) => {
    if (o instanceof Bone) out.push(o);
  });
  return out;
};

/** 뼈마다 붙인 도형을 하나로 합침. world면 뼈의 자리까지 정점에 굽고(움직이지 않는 물체), 아니면 뼈 번호를 정점에 적음 */
function mergeBones(root: Bone, world: boolean): T.BufferGeometry {
  root.updateMatrixWorld(true);
  const all: T.BufferGeometry[] = [];
  bonesOf(root).forEach((b, i) => {
    if (!b.parts.length) return;
    const g = mergeGeometries(b.parts);
    // 외곽선 법선은 뼈마다 따로: 다른 뼈에 붙은 정점과 섞이면 관절이 돌 때 틀어짐
    g.setAttribute('on', new T.BufferAttribute(outlineNormals(g), 3));
    if (world) {
      const on = g.attributes.on as T.BufferAttribute;
      on.applyNormalMatrix(new T.Matrix3().getNormalMatrix(b.matrixWorld));
      g.applyMatrix4(b.matrixWorld);
    } else g.setAttribute('bone', new T.BufferAttribute(new Float32Array(g.attributes.position!.count).fill(i), 1));
    all.push(g);
  });
  return mergeGeometries(all);
}

/** 움직이지 않는 물체(건물·소품)를 한 덩어리로: 몸과 외곽선 메시 */
export function bakeStatic(root: Bone): T.Mesh[] {
  const g = mergeBones(root, true);
  const body = new T.Mesh(g, toonMaterial());
  body.castShadow = body.receiveShadow = true;
  return [body, new T.Mesh(g, outlineMaterial())];
}

/** 인물 뼈대의 이름난 관절 (left/right는 캐릭터 기준. 앞 = +z, 캐릭터의 왼쪽 = +x) */
export interface Joints {
  hips: T.Object3D;
  torso: T.Object3D;
  head: T.Object3D;
  /** 위팔·아래팔·손, 허벅지·정강이·발 */
  armL: T.Object3D;
  foreL: T.Object3D;
  handL: T.Object3D;
  armR: T.Object3D;
  foreR: T.Object3D;
  handR: T.Object3D;
  thighL: T.Object3D;
  shinL: T.Object3D;
  footL: T.Object3D;
  thighR: T.Object3D;
  shinR: T.Object3D;
  footR: T.Object3D;
}
/** 관절 높이와 길이: hip 골반, chest 가슴 위(목 밑), thigh·shin, arm·fore, shoulder 어깨 반폭, legGap 다리 반폭 */
export interface Build {
  hip: number;
  chest: number;
  thigh: number;
  shin: number;
  arm: number;
  fore: number;
  shoulder: number;
  legGap: number;
  /** 발 크기 배율 (없으면 1) */
  foot?: number;
  /** 서 있을 때 자락이 벌어지는 각 (없으면 몸에 가깝게) */
  flare?: number;
}
/** 스스로 움직이는 부품 (드론, 후광, 떠 있는 조각). 전투 시각과 공격 자세(모으기·내려치기 0~1)로 자리를 정함 */
export interface MoverInput {
  t: number;
  wind: number;
  strike: number;
  /** 부품이 움직이는 모양 (AttackMove.form) */
  form: number;
  /** 마지막 판정 뒤 지난 시간(초) */
  kick: number;
  /** 그로기로 쓰러진 정도 0~1 */
  down: number;
  rig: Rig;
}
export interface Mover {
  bone: Bone;
  run: (o: T.Object3D, m: MoverInput) => void;
}
/** 모델 원본: 뼈 구조와 합친 도형 */
export interface Model {
  id: string;
  root: Bone;
  joints: Joints;
  blade: Bone | null;
  tails: Bone[][];
  movers: Mover[];
  build: Build;
  geometry: T.BufferGeometry;
  boneCount: number;
}

export function finishModel(m: Omit<Model, 'geometry' | 'boneCount'>): Model {
  return { ...m, geometry: mergeBones(m.root, false), boneCount: bonesOf(m.root).length };
}

/** 한 마리의 그리기 값 */
export interface Look {
  flash: number;
  /** 흩어짐 0~1 */
  dissolve: number;
  alpha: number;
  outline: number;
  tint: T.Color;
  tintAmount: number;
  outlineColor: T.Color;
}

/** 움직이는 뼈대 한 벌 (모델 원본을 본뜸. 도형은 없고 행렬만 가짐) */
export class Rig {
  readonly root: T.Object3D;
  readonly joints: Joints;
  readonly blade: T.Object3D | null;
  readonly tails: T.Object3D[][];
  readonly bones: T.Object3D[];
  readonly movers: { o: T.Object3D; run: Mover['run'] }[];
  readonly build: Build;
  readonly look: Look = { flash: 0, dissolve: 0, alpha: 1, outline: 1, tint: new T.Color(), tintAmount: 0, outlineColor: new T.Color('#05060f') };
  constructor(readonly model: Model) {
    const map = new Map<T.Object3D, T.Object3D>();
    this.bones = bonesOf(model.root).map((b) => {
      const o = new T.Object3D();
      o.position.copy(b.position);
      o.rotation.copy(b.rotation);
      map.set(b, o);
      if (b.parent) map.get(b.parent)?.add(o);
      return o;
    });
    const at = (b: T.Object3D) => map.get(b)!;
    this.root = at(model.root);
    this.joints = Object.fromEntries(Object.entries(model.joints).map(([k, b]) => [k, at(b as T.Object3D)])) as unknown as Joints;
    this.blade = model.blade && at(model.blade);
    this.tails = model.tails.map((t) => t.map(at));
    this.movers = model.movers.map((m) => ({ o: at(m.bone), run: m.run }));
    this.build = model.build;
  }
}

/** 같은 모델의 무리: 뼈대들의 행렬을 텍스처에 담아 한 번에 그림 */
export class Crowd {
  private readonly rigs = new Set<Rig>();
  private readonly data: Float32Array;
  private readonly tex: T.DataTexture;
  private readonly geo: T.InstancedBufferGeometry;
  private readonly width: number;
  readonly meshes: T.Mesh[];
  constructor(
    scene: T.Scene,
    readonly model: Model,
    private readonly cap: number,
    castShadow = true,
  ) {
    this.width = model.boneCount * TEXELS_PER_BONE + PARAM_TEXELS;
    this.data = new Float32Array(this.width * cap * 4);
    this.tex = new T.DataTexture(this.data, this.width, cap, T.RGBAFormat, T.FloatType);
    this.geo = new T.InstancedBufferGeometry();
    for (const [k, a] of Object.entries(model.geometry.attributes)) this.geo.setAttribute(k, a);
    this.geo.instanceCount = 0;
    const u: BoneUniforms = { uBones: { value: this.tex }, uParam: { value: model.boneCount * TEXELS_PER_BONE } };
    const body = new T.Mesh(this.geo, toonMaterial(u));
    body.castShadow = castShadow;
    body.receiveShadow = true;
    body.customDepthMaterial = shadowMaterial(u);
    this.meshes = [body, new T.Mesh(this.geo, outlineMaterial(u))];
    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.visible = false;
      scene.add(m);
    }
  }
  /** 자리가 없으면 false (더 그리지 않음) */
  add(r: Rig): boolean {
    if (this.rigs.size >= this.cap) return false;
    this.rigs.add(r);
    return true;
  }
  remove(r: Rig): void {
    this.rigs.delete(r);
  }
  get size(): number {
    return this.rigs.size;
  }
  /** 이번 프레임의 자세를 보냄 */
  upload(): void {
    const { data, width } = this;
    let row = 0;
    for (const r of this.rigs) {
      r.root.updateMatrixWorld(true);
      let o = row++ * width * 4;
      for (const b of r.bones) {
        const e = b.matrixWorld.elements;
        for (let i = 0; i < 3; i++) {
          data[o++] = e[i]!;
          data[o++] = e[i + 4]!;
          data[o++] = e[i + 8]!;
          data[o++] = e[i + 12]!;
        }
      }
      const l = r.look;
      data.set([l.flash, l.dissolve, l.alpha, l.outline, l.tint.r, l.tint.g, l.tint.b, l.tintAmount, l.outlineColor.r, l.outlineColor.g, l.outlineColor.b, 1], o);
    }
    this.geo.instanceCount = row;
    for (const m of this.meshes) m.visible = row > 0;
    if (row > 0) this.tex.needsUpdate = true;
  }
}

const vec = (a: readonly number[]) => new T.Vector3(a[0], a[1], a[2]);
export interface SweepOptions {
  /** 단면 각 수 */
  n?: number;
  /** 점 사이 나눔 수 */
  smooth?: number;
  /** 면마다 각지게 */
  flat?: boolean;
  /** 옆 방향, 앞 방향 */
  side?: Vec3;
  front?: Vec3;
}
/**
 * 단면을 이어 뽑은 곡면. path = 중심선 점들, widths = 점마다 [옆 반폭, 앞 두께, 뒤 두께(없으면 앞과 같음)]
 */
export function sweep(path: readonly (readonly number[])[], widths: readonly (readonly number[])[], { n = 8, smooth = 4, flat = false, side = [1, 0, 0], front = [0, 0, 1] }: SweepOptions = {}): T.BufferGeometry {
  const C = new T.CatmullRomCurve3(path.map(vec), false, 'centripetal');
  const D = new T.CatmullRomCurve3(widths.map((w) => new T.Vector3(w[0], w[1], w[2] ?? w[1])), false, 'centripetal');
  const rows = (path.length - 1) * smooth;
  const S0 = vec(side);
  const F0 = vec(front);
  const S = new T.Vector3();
  const F = new T.Vector3();
  const points: number[] = [];
  const index: number[] = [];
  const at = (cv: T.CatmullRomCurve3, u: number): T.Vector3 => {
    if (smooth > 1 && path.length > 2) return cv.getPoint(u);
    const x = u * (cv.points.length - 1);
    const i = Math.min(cv.points.length - 2, Math.floor(x));
    return cv.points[i]!.clone().lerp(cv.points[i + 1]!, x - i);
  };
  let flip = false;
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    const c = at(C, u);
    const w = at(D, u);
    const t = at(C, Math.min(1, u + 0.01)).sub(at(C, Math.max(0, u - 0.01))).normalize();
    S.copy(S0).addScaledVector(t, -S0.dot(t));
    if (S.lengthSq() < 1e-4) S.crossVectors(t, F0);
    S.normalize();
    F.crossVectors(S, t);
    flip = F.dot(F0) < 0;
    if (flip) F.negate();
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2;
      const x = Math.cos(a) * Math.max(0.03, w.x);
      const y = Math.sin(a);
      const z = y * Math.max(0.03, y > 0 ? w.y : w.z);
      points.push(c.x + S.x * x + F.x * z, c.y + S.y * x + F.y * z, c.z + S.z * x + F.z * z);
    }
    if (i < rows)
      for (let j = 0; j < n; j++) {
        const a = i * n + j;
        const b = i * n + ((j + 1) % n);
        const d = a + n;
        const e = b + n;
        if (flip) index.push(a, b, d, b, e, d);
        else index.push(a, d, b, b, d, e);
      }
  }
  // 양 끝 막기
  for (const [row, end] of [[0, false], [rows, true]] as const) {
    const c = at(C, row / rows);
    const m = points.length / 3;
    points.push(c.x, c.y, c.z);
    for (let j = 0; j < n; j++) {
      const a = row * n + j;
      const b = row * n + ((j + 1) % n);
      if (end !== flip) index.push(m, b, a);
      else index.push(m, a, b);
    }
  }
  let g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setIndex(index);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** 목도리: 마디마다 앞 마디의 방향을 조금 늦게 따라감 (튕기지 않아 떨림이 없음) */
export class Scarf {
  readonly mesh: T.Mesh;
  private readonly dirs: T.Vector3[];
  private readonly pts: T.Vector3[];
  private readonly verts: Float32Array;
  private phase = 0;
  private readonly want = new T.Vector3();
  private readonly tan = new T.Vector3();
  constructor(
    scene: T.Scene,
    color: string,
    private readonly n: number,
    private readonly width: number,
    private readonly len = 3.6,
  ) {
    this.dirs = Array.from({ length: n }, () => new T.Vector3(0, -1, -0.4).normalize());
    this.pts = Array.from({ length: n }, () => new T.Vector3());
    this.verts = new Float32Array(n * 6);
    const g = new T.BufferGeometry();
    const index: number[] = [];
    g.setAttribute('position', new T.BufferAttribute(this.verts, 3));
    for (let i = 0; i < n - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(index);
    this.mesh = new T.Mesh(g, new T.MeshToonMaterial({ color, emissive: color, emissiveIntensity: 0.55, side: T.DoubleSide, gradientMap: ramp }));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }
  /** at 매인 자리, (bx, bz) 뒤 방향, v 속도 세기 0~1, size 몸 크기 */
  update(dt: number, at: T.Vector3, bx: number, bz: number, v: number, size: number): void {
    const { pts, dirs, n, want, tan } = this;
    const len = this.len * size;
    want.set(bx, -1.15 + v * 0.95, bz).normalize();
    this.phase += dt * (1.8 + v * 3.4);
    pts[0]!.copy(at);
    for (let i = n - 1; i >= 0; i--) dirs[i]!.lerp(i ? dirs[i - 1]! : want, 1 - Math.exp(-(i ? 26 : 12) * dt)).normalize();
    for (let i = 1; i < n; i++) {
      const e = dirs[i]!;
      const p = pts[i]!;
      const l = Math.hypot(e.x, e.z) || 1;
      const w = Math.sin(this.phase - i * 0.55) * 0.16 * (0.3 + v) * Math.min(1, i / 3) * len;
      p.copy(pts[i - 1]!).addScaledVector(e, len);
      p.x += (-e.z / l) * w;
      p.z += (e.x / l) * w;
      p.y = Math.max(2.5, p.y + w * 0.7);
    }
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      tan.subVectors(pts[Math.min(n - 1, i + 1)]!, pts[Math.max(0, i - 1)]!);
      const l = Math.hypot(tan.x, tan.z) || 1;
      const w = this.width * size * (i === n - 1 ? 0.05 : 0.75 + 0.5 * (i / n));
      const h = 0.65 * w;
      const sx = (-tan.z / l) * w * 0.75;
      const sz = (tan.x / l) * w * 0.75;
      this.verts.set([p.x + sx, p.y + h, p.z + sz, p.x - sx, p.y - h, p.z - sz], i * 6);
    }
    this.mesh.geometry.attributes.position!.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}
