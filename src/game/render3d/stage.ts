// 전투 무대 (V3): 전투 상태(sim)를 받아 three.js로 그림. 판정과 수치는 sim이 하고 여기서는 읽기만 함.
// 좌표: 전투 (x, y) → 땅 (x, z = y × stretch). 기운 카메라가 땅의 세로를 줄이는 만큼 땅을 미리 늘려, 땅 위 거리가 예전 화면(2D)과 똑같이 보임.
// 모델은 늘리지 않으므로 몸은 비스듬히 본 모습 그대로임. 이 파일에서 z라고 부르는 것은 늘린 뒤의 값
import * as T from 'three';
import type { Hazard, SimEnemy, Telegraph } from '../sim/world';
import { appearanceOf, enemyTypes, jumpHeight, lingers } from '../sim/config';
import type { Stage3dConfig } from '../scenes/visuals';
import { COLLAPSE, COLLAPSES, collapseWeights } from './collapse';
import { actionWeights, moveFor, MOVES, type Action } from './attackMoves';
import { aimOf, beatsOf, flightOf } from './attackPlan';
import { Jets } from './jets';
import { Shots } from './shots';
import { Summons } from './summons';
import { DangerField, selfRing, Sparks, type DangerShape } from './fx';
import { Crowd, Rig, Scarf, type Model } from './kit';
import { MODELS, type ModelId } from './models';
import { animate, clamp, ease, motionOf, smooth, wrapA, type CutSide } from './motion';
import { Pipeline } from './pipeline';
import { Ragdoll } from './ragdoll';
import { Street, TOWN_LAYER, type Reflection } from './street';
import { fx3dDef, fxColors, Vfx, type FxPlace, type FxTone } from './vfx';

/** 이번 프레임에 그릴 플레이어 */
export interface HeroFrame {
  x: number;
  y: number;
  /** 바라보는 방향 (전투 좌표 라디안) */
  angle: number;
  /** 지금 시전: 번호와 시전 시간(초). 시전 중이 아니면 null */
  cast: { no: number; seconds: number } | null;
  /** 구르기 진행 0~1 (구르는 중이 아니면 null), 쓰러져 누운 정도 0~1 */
  roll: number | null;
  floored: number;
  hurt: boolean;
  alpha: number;
  /** 스스로 얻은 무적 중의 모습 (무적이 아니면 null) */
  evade: { color: string; tint: number; alpha: number } | null;
}
/** 궁극기 분신 */
export interface PhantomFrame {
  x: number;
  y: number;
  angle: number;
  /** 동작 진행 0~1 */
  t: number;
  color: string;
  alpha: number;
}
export interface StageFrame {
  /** 전투 시각, 이번 프레임에 흐른 전투 시간 (메뉴·순간 정지로 멈추면 0) */
  time: number;
  dt: number;
  hero: HeroFrame;
  enemies: readonly SimEnemy[];
  telegraphs: readonly Telegraph[];
  hazards: readonly Hazard[];
  phantoms: readonly PhantomFrame[];
  /** 그로기로 쓰러져 있는 보스와 끝나는 전투 시각 */
  groggy: { id: number; until: number } | null;
  /** 배속·자동 조종 중: 쓰러지는 연출을 줄임 */
  lite: boolean;
}

/** 이보다 오래 흐른 프레임은 나눠 그리지 않고 여기서 자름 (초) */
const MAX_STEP = 0.05;
/** 베기 한 번의 길이(초) 한도, 이만큼 진행됐으면 다음 시전의 베기로 넘어감 */
const CUT = { min: 0.3, max: 0.55, chain: 0.6, fallback: 0.45 };
/** 이어지는 공격(불길·전선)의 자세를 판정 뒤에도 유지하는 최대 시간, 다음 공격 동작으로 넘어가도 되는 때(판정 뒤 초) */
const SUSTAIN_MAX = 1.1;
const ACTION_CHAIN = 0.12;
/** 정신을 잃고 깨어나는 빠르기 (초당) */
const DAZE = 7;
const TURN = { hero: 15, enemy: 8, boss: 3.5 };
/** 보스가 칠 곳으로 돌아서는 빠르기: 모으는 동안, 치기 직전(near초 안), 이어 쏘는 동안 */
const AIM = { gather: 6, strike: 15, rapid: 22, near: 0.35 };
const HERO_OUTLINE = '#05060f';
const FLASH = { fade: 6, enemy: 0.42, boss: 0.2, hero: 0.45 };
const SHADOW = { map: 1536, half: 460, sun: new T.Vector3(-230, 460, 170) };
const CAMERA_DISTANCE = 1100;
const REFLECTION_SCALE = 32;
/** 이펙트에서 튀는 입자가 시작하는 높이, 수명(초) */
const BURST = { height: 10, life: 0.38, size: 2.1 };
/** 쏘아 보낸 것의 불꽃과 꼬리 */
const SHOT_SPARKS = { muzzle: 7, speed: 150, life: 0.24, size: 2 };
/** 불길을 뿜는 동안 몸이 떨리는 빠르기와 폭 */
const RATTLE = { speed: 68, amount: 0.9 };
/**
 * 위장을 벗는 연출 (SimEnemy.reveal). 깨지기 전: 몸이 점점 크게 떨리고 달아오르며 조각이 샘(leak = 초당 개수).
 * 깨지는 순간: 껍데기가 날아가고(power) 조각과 고리가 퍼짐. 그 뒤: 본모습이 appear초에 걸쳐 모이며 포효(roar).
 * 그동안 내 이펙트는 mine배로 옅게 (몸이 보이게)
 */
const REVEAL = { color: '#e2ccff', tint: 0.85, flash: 0.3, shake: 3.2, speed: 47, swell: 0.1, leak: 70, power: 2.6, cubes: 90, burst: 330, up: 210, ring: { key: 'enemy_wave', radius: 270, seconds: 0.6, alpha: 0.8 }, appear: 0.55, roar: 'howl', gather: 0.5, settle: 0.5, mine: 0.18 };
/** 데이터 조각이 떠오르는 관절 순서 */
const BIT_JOINTS = ['aL', 'hL', 'sR', 'wL', 'top'] as const;

interface Actor {
  rig: Rig;
  kind: ModelId;
  boss: boolean;
  size: number;
  yaw: number;
  flash: number;
  /** 맞아서 밀린 만큼 (그림만) */
  px: number;
  py: number;
  hitAngle: number | null;
  /** 지금 공격 동작, 몸이 돌아설 방향(없으면 플레이어), 마지막 판정 시각, 정신을 잃은 정도 */
  act: Action | null;
  aim: number | null;
  hitAt: number;
  /** 칠 곳을 향한 정도 0~1 (향하는 동안은 얼굴을 카메라 쪽으로 돌리지 않음) */
  aimed: number;
  dazed: number;
  /** 전투 좌표의 자리 */
  x: number;
  y: number;
  /** 그로기로 쓰러짐: 시작 시각, 휘청임·쓰러진 정도 */
  down: { at: number; s: number; k: number } | null;
}
interface Fallen {
  rig: Rig;
  kind: ModelId;
  doll: Ragdoll;
  size: number;
  t: number;
  bits: number;
  flash: number;
}
interface Ghost {
  rig: Rig;
  kind: ModelId;
  alpha: number;
  life: number;
  t: number;
}

/** 뼈대의 지금 자세를 그대로 옮김 */
function copyPose(from: Rig, to: Rig): void {
  from.bones.forEach((b, i) => {
    const o = to.bones[i]!;
    o.position.copy(b.position);
    o.quaternion.copy(b.quaternion);
    o.scale.copy(b.scale);
  });
}
const turnTo = (a: number, b: number, k: number): number => a + wrapA(b - a) * k;

export class Stage3D {
  readonly canvas = document.createElement('canvas');
  /** 땅의 세로를 늘린 정도 */
  private readonly stretch: number;
  private readonly renderer: T.WebGLRenderer;
  private readonly scene = new T.Scene();
  private readonly cam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  private readonly pipeline: Pipeline;
  private readonly reflection: Reflection = { uRef: { value: null }, uRes: { value: new T.Vector2(1, 1) }, uT: { value: 0 } };
  private readonly mirror = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType });
  private mirrorKey = '';
  private readonly sun: T.DirectionalLight;
  private readonly lamp: T.PointLight;
  private readonly castLight: T.PointLight;
  private readonly street: Street;
  private readonly danger: DangerField;
  private readonly sparks: Sparks;
  private readonly vfx: Vfx;
  private readonly shots: Shots;
  private readonly summons: Summons;
  private readonly jets: Jets;
  /** 이미 입자를 튀긴 이펙트 → 마지막으로 본 때 */
  private burst = new Map<string, number>();
  private frame = 0;
  private readonly me: T.Mesh;
  private readonly models: Record<ModelId, Model>;
  private readonly crowds: Record<ModelId, Crowd>;
  private readonly hero: Rig;
  private readonly scarves: Scarf[];
  private heroYaw = 0;
  private heroFlash = 0;
  private cut: { no: number; start: number; seconds: number; side: CutSide } | null = null;
  private actors = new Map<number, Actor>();
  private fallen: Fallen[] = [];
  private ghosts: Ghost[] = [];
  private phantoms: Rig[] = [];
  private held: { actor: Actor; x: number; z: number; heat: number } | null = null;
  /** 플레이어의 땅 위 자리 */
  private target = { x: 0, z: 0 };
  private gray = 0;
  private readonly view = { x: 0, y: 0, halfW: 320, halfH: 240 };
  private readonly tilt: number;

  constructor(
    private readonly cfg: Stage3dConfig,
    arena: { width: number; height: number; margin: number },
  ) {
    this.tilt = T.MathUtils.degToRad(cfg.tiltDeg);
    this.stretch = 1 / Math.sin(this.tilt);
    const R = (this.renderer = new T.WebGLRenderer({ canvas: this.canvas, powerPreference: 'high-performance' }));
    R.shadowMap.enabled = true;
    R.shadowMap.type = T.PCFShadowMap;
    R.info.autoReset = false;
    this.pipeline = new Pipeline(R, cfg.quality.samples, cfg);
    const S = this.scene;
    S.background = new T.Color(cfg.background);
    this.reflection.uRef.value = this.mirror.texture;

    const lights: T.Light[] = [new T.HemisphereLight('#93a8ff', '#4a2c60', 1.25)];
    this.sun = new T.DirectionalLight('#cfe0ff', 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW.map, SHADOW.map);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 1.2;
    Object.assign(this.sun.shadow.camera, { near: 10, far: 1400 });
    const point = (c: string, i: number, d: number): T.PointLight => {
      const l = new T.PointLight(c, i, d, 0);
      lights.push(l);
      return l;
    };
    point('#8f7bff', 2.6, 320).position.set(arena.width * 0.28, 60, 10);
    point('#05d9e8', 2.6, 320).position.set(arena.width * 0.75, 60, 10);
    this.lamp = point('#8fe9ff', 1.5, 120);
    this.castLight = point(cfg.castLight.color, 0, cfg.castLight.radius);
    lights.push(this.sun);
    for (const l of lights) l.layers.enable(TOWN_LAYER);
    S.add(...lights, this.sun.target);

    this.street = new Street(S, arena.width, arena.height * this.stretch, arena.margin, this.stretch, this.reflection);
    this.danger = new DangerField(S, arena.width, arena.height, this.stretch, cfg.danger.lingerColor);
    this.sparks = new Sparks(S, cfg.quality.sparks);
    this.vfx = new Vfx(S, this.stretch, Math.cos(this.tilt));
    this.shots = new Shots(S);
    this.me = selfRing(cfg.selfRing);
    this.me.scale.z *= this.stretch;
    S.add(this.me);

    this.models = Object.fromEntries(Object.entries(MODELS).map(([k, f]) => [k, f()])) as Record<ModelId, Model>;
    this.crowds = Object.fromEntries(Object.entries(this.models).map(([k, m]) => [k, new Crowd(S, m, cfg.quality.crowd[k as ModelId])])) as Record<ModelId, Crowd>;
    this.hero = new Rig(this.models.hero);
    this.hero.root.scale.setScalar(cfg.modelScale.hero);
    this.crowds.hero.add(this.hero);
    this.jets = new Jets(S, this.stretch);
    this.summons = new Summons(S, {
      stretch: this.stretch,
      view: this.view,
      arena,
      owner: (id) => this.actors.get(id) ?? null,
      borrow: (kind) => {
        const rig = new Rig(this.models[kind]);
        return this.crowds[kind].add(rig) ? rig : null;
      },
      giveBack: (kind, rig) => this.crowds[kind].remove(rig),
      spark: (x, y, z, n, color) => {
        for (let i = 0; i < n; i++) this.sparks.add({ x, y, z, vx: (Math.random() - 0.5) * SHOT_SPARKS.speed, vy: Math.random() * SHOT_SPARKS.speed, vz: (Math.random() - 0.5) * SHOT_SPARKS.speed, gravity: 120, life: SHOT_SPARKS.life, size: SHOT_SPARKS.size, color });
      },
    });
    this.scarves = cfg.scarf.map((s) => new Scarf(S, s.color, s.segments, s.width));
  }

  /** 화면에 맞춤: 그리는 크기는 세로 maxHeight까지, 보이는 크기는 CSS로 */
  resize(width: number, height: number, cssWidth: string, cssHeight: string): void {
    const k = Math.min(1, this.cfg.quality.maxHeight / height);
    const w = Math.round(width * k);
    const h = Math.round(height * k);
    this.renderer.setSize(w, h, false);
    this.pipeline.resize(w, h);
    this.mirror.setSize(Math.max(1, Math.round(w / REFLECTION_SCALE)), Math.max(1, Math.round(h / REFLECTION_SCALE)));
    this.reflection.uRes.value.set(w, h);
    this.canvas.style.width = cssWidth;
    this.canvas.style.height = cssHeight;
    this.mirrorKey = '';
  }

  setVisible(on: boolean): void {
    this.canvas.style.display = on ? 'block' : 'none';
  }

  /** 전투 방향(라디안) → 몸이 도는 각 */
  private yawOf(angle: number): number {
    return Math.PI / 2 - Math.atan2(Math.sin(angle) * this.stretch, Math.cos(angle));
  }

  /** 적 몸 높이 (Phaser 월드 좌표의 세로 거리: 서 있는 높이가 화면에서 차지하는 만큼) */
  bodyHeight(type: string, sizeScale = 1): number {
    return this.heightOf(this.cfg.enemyModels[type] ?? this.cfg.fallbackModel) * sizeScale;
  }

  get heroHeight(): number {
    return this.heightOf('hero');
  }

  private heightOf(kind: ModelId): number {
    const { hip, chest } = this.models[kind].build;
    return (hip + chest + this.cfg.headHeight) * this.cfg.modelScale[kind] * Math.cos(this.tilt);
  }

  /** 모두 치움 (입장·장면 바꾸기) */
  clear(): void {
    for (const a of this.actors.values()) this.crowds[a.kind].remove(a.rig);
    for (const f of [...this.fallen, ...this.ghosts]) this.crowds[f.kind].remove(f.rig);
    if (this.held) this.crowds[this.held.actor.kind].remove(this.held.actor.rig);
    this.actors.clear();
    this.fallen = [];
    this.ghosts = [];
    this.held = null;
    this.cut = null;
    this.sparks.clear();
    this.shots.clear();
    this.summons.clear();
    this.burst.clear();
    this.beginFx();
  }

  /** 맞음: 밀리는 방향, 번쩍임을 새로 시작할지 */
  hit(id: number, angle: number, push: number, flash: boolean): void {
    const a = this.actors.get(id);
    if (!a) return;
    a.hitAngle = angle;
    a.px = Math.cos(angle) * push;
    a.py = Math.sin(angle) * push;
    if (flash) a.flash = 1;
  }

  /** 쓰러뜨림 (월드에서 먼저 빠져도 쓰러지는 모습이 보이게) */
  kill(id: number): void {
    const a = this.actors.get(id);
    if (a) this.die(id, a, false);
  }

  /** 보스 사망 연출: 그 자리에 세워 둠 */
  holdBoss(id: number): void {
    const a = this.actors.get(id);
    if (!a) return;
    this.actors.delete(id);
    this.held = { actor: a, x: a.rig.root.position.x, z: a.rig.root.position.z, heat: 0 };
  }
  /** 세워 둔 보스가 달아오르는 정도 0~1. null이면 무너짐 */
  bossHeat(heat: number | null): void {
    const h = this.held;
    if (!h) return;
    if (heat !== null) {
      h.heat = heat;
      return;
    }
    this.held = null;
    this.drop(h.actor, 1.6);
  }

  /** 지금 자세를 한 색으로 남김 (궁극기·급습 이동 잔상). id가 없으면 플레이어 */
  leaveGhost(id: number | null, color: string, alpha: number, life: number): void {
    const from = id === null ? this.hero : this.actors.get(id)?.rig;
    if (!from) return;
    const kind = from.model.id as ModelId;
    const rig = new Rig(this.models[kind]);
    if (!this.crowds[kind].add(rig)) return;
    copyPose(from, rig);
    rig.look.tint.set(color);
    rig.look.tintAmount = 1;
    rig.look.outline = 0;
    rig.look.alpha = alpha;
    this.ghosts.push({ rig, kind, alpha, life, t: 0 });
  }

  /** 시간 정지: 흑백 정도 */
  setGray(k: number): void {
    this.gray = k;
  }

  /** 스킬을 쓴 순간의 빛 색 */
  castFlash(color?: string): void {
    if (color) this.castLight.color.set(color);
    this.castLight.intensity = this.cfg.castLight.intensity;
  }

  // ---------- 이펙트: 프레임마다 beginFx → fx(여러 번) → sync ----------

  beginFx(): void {
    this.vfx.begin();
    this.frame++;
    for (const [k, last] of this.burst) if (this.frame - last > 1) this.burst.delete(k);
  }

  fx(key: string, place: FxPlace, tone: FxTone): void {
    const def = fx3dDef(this.cfg.fx, key);
    if (!def) return;
    const colors = fxColors(this.cfg.fx, def, tone);
    this.vfx.add(def, { ...place, colors });
    if (!def.sparks || place.hold) return;
    const id = `${key}:${place.seed}`;
    const known = this.burst.has(id);
    this.burst.set(id, this.frame);
    if (known) return;
    const { n, speed, up = 0, cube = false } = def.sparks;
    const s = place.shape;
    // 직선은 길이를 따라, 나머지는 가운데에서
    for (let i = 0; i < n; i++) {
      const along = s.kind === 'line' ? s.from + s.length * Math.random() : 0;
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.5 + Math.random() * 0.8);
      this.sparks.add({
        x: s.x + Math.cos(s.angle) * along,
        y: BURST.height,
        z: (s.y + Math.sin(s.angle) * along + BURST.height * Math.cos(this.tilt)) * this.stretch,
        vx: Math.cos(a) * v,
        vz: Math.sin(a) * v * this.stretch,
        vy: up * (0.5 + Math.random()),
        life: BURST.life * (0.7 + Math.random() * 0.6),
        size: BURST.size,
        cube,
        color: colors[i % 2]!,
      });
    }
  }

  // ---------- 한 프레임 ----------

  sync(f: StageFrame): void {
    const dt = Math.min(MAX_STEP, Math.max(0, f.dt));
    this.reflection.uT.value += dt;
    this.target.x = f.hero.x;
    this.target.z = f.hero.y * this.stretch;
    this.syncHero(f, dt);
    this.syncPhantoms(f, dt);
    this.syncEnemies(f, dt);
    this.syncShots(f, dt);
    this.summons.update({ time: f.time, dt, lean: this.cfg.lean, telegraphs: f.telegraphs, hazards: f.hazards }, f.lite);
    this.syncJets(f);
    this.moveHeld(f.time, dt);
    this.moveFallen(dt);
    this.moveGhosts(dt);
    this.syncDanger(f);
    this.vfx.end(this.view.halfW * this.view.halfH * 4, this.cfg.fx.comfort, f.enemies.some((e) => e.reveal && f.time < e.reveal.until) ? REVEAL.mine : 1);
    this.sparks.update(dt);
    this.castLight.intensity *= Math.exp(-this.cfg.castLight.fade * dt);
    this.street.update(dt, this.view.x, this.view.y * this.stretch);
  }

  private syncHero({ hero: h, time }: StageFrame, dt: number): void {
    const { hero, cfg } = this;
    const z = h.y * this.stretch;
    const size = cfg.modelScale.hero;
    const want = this.yawOf(h.angle);
    // 구르기는 구르는 쪽으로 바로, 그 밖에는 부드럽게 돌아봄
    this.heroYaw = turnTo(this.heroYaw, want, h.roll === null ? ease(TURN.hero, dt) : ease(TURN.hero * 3, dt));
    // 베기: 시전마다 좌우를 번갈아. 아주 빠른 시전은 앞 베기가 어느 정도 진행된 뒤에 이어짐
    const c = this.cut;
    const progress = c ? (time - c.start) / c.seconds : 1;
    if (h.cast && h.cast.no !== c?.no && (progress >= CUT.chain || progress < 0)) {
      this.cut = { no: h.cast.no, start: time, seconds: clamp(h.cast.seconds || CUT.fallback, CUT.min, CUT.max), side: c?.side === 'right' ? 'left' : 'right' };
      this.castFlash();
    }
    const q = this.cut ? (time - this.cut.start) / this.cut.seconds : 1;
    const cutting = q >= 0 && q < 1;
    animate(hero, 'hero', {
      t: time,
      dt,
      x: h.x,
      z,
      yaw: this.heroYaw,
      size,
      lean: cfg.lean,
      look: wrapA(want - this.heroYaw),
      ...(cutting ? { cut: q, cutSide: this.cut!.side } : {}),
      ...(h.roll !== null ? { roll: clamp(h.roll, 0, 1) } : {}),
      floored: h.floored,
    });
    this.heroFlash = h.hurt ? 1 : Math.max(0, this.heroFlash - dt * FLASH.fade);
    hero.look.flash = this.heroFlash * FLASH.hero;
    // 무적(이동기·궁극기): 몸이 옅은 색으로 물들고 비침. 끝나는 순간 바로 돌아옴
    hero.look.alpha = h.evade ? h.alpha * h.evade.alpha : h.alpha;
    hero.look.tintAmount = h.evade ? h.evade.tint : 0;
    if (h.evade) hero.look.tint.set(h.evade.color);
    hero.look.outlineColor.set(h.evade ? h.evade.color : HERO_OUTLINE);
    this.me.position.set(h.x, 0.9, z);
    this.lamp.position.set(h.x, 70, z + 30);
    this.castLight.position.set(h.x + Math.cos(h.angle) * 40, 34, z + Math.sin(h.angle) * 40);
    this.wrapScarf(dt, size);
  }

  /** 목도리는 목 뒤에 매여 뒤로 흐름 */
  private wrapScarf(dt: number, size: number): void {
    const { hero } = this;
    hero.root.updateMatrixWorld(true);
    const m = motionOf(hero);
    const v = Math.min(1, Math.hypot(m?.vx ?? 0, m?.vz ?? 0) / 160);
    this.scarves.forEach((s, i) => {
      const at = new T.Vector3(i ? -1 : 1, 18.6, -3);
      hero.joints.torso.localToWorld(at);
      const a = this.heroYaw + (i ? 0.25 : -0.12);
      s.update(dt, at, -Math.sin(a), -Math.cos(a), v, size);
      s.mesh.visible = hero.look.alpha > 0.99;
    });
  }

  private syncPhantoms(f: StageFrame, dt: number): void {
    f.phantoms.forEach((p, i) => {
      let rig = this.phantoms[i];
      if (!rig) {
        rig = new Rig(this.models.hero);
        rig.root.scale.setScalar(this.cfg.modelScale.hero);
        if (!this.crowds.hero.add(rig)) return;
        rig.look.tintAmount = 1;
        rig.look.outline = 0;
        this.phantoms[i] = rig;
      }
      rig.look.tint.set(p.color);
      rig.look.alpha = p.alpha;
      animate(rig, 'hero', { t: f.time, dt, x: p.x, z: p.y * this.stretch, yaw: this.yawOf(p.angle), size: this.cfg.modelScale.hero, lean: this.cfg.lean, look: 0, cut: clamp(p.t, 0, 0.999), cutSide: i % 2 ? 'left' : 'right' });
    });
    while (this.phantoms.length > f.phantoms.length) this.crowds.hero.remove(this.phantoms.pop()!);
  }

  /** 플레이어를 바라보는 몸의 각 */
  private facing(e: { x: number; y: number }): number {
    return Math.PI / 2 - Math.atan2(this.target.z - e.y * this.stretch, this.target.x - e.x);
  }

  private modelOf(e: SimEnemy): ModelId {
    return this.cfg.enemyModels[appearanceOf(e).type] ?? this.cfg.fallbackModel;
  }

  private spawn(e: SimEnemy): Actor | null {
    const { cfg } = this;
    const kind = this.modelOf(e);
    const rig = new Rig(this.models[kind]);
    if (!this.crowds[kind].add(rig)) return null;
    const boss = e.kind === 'boss';
    const l = rig.look;
    if (e.elite) {
      l.outlineColor.set(cfg.outline.elite);
      l.outline = cfg.outline.width;
    } else if (boss) {
      l.outlineColor.set(cfg.outline.boss);
      l.outline = cfg.outline.bossWidth;
    }
    const a: Actor = { rig, kind, boss, size: 1, yaw: this.facing(e), flash: 0, px: 0, py: 0, hitAngle: null, act: null, aim: null, hitAt: -Infinity, aimed: 0, dazed: 0, x: e.x, y: e.y, down: null };
    this.actors.set(e.id, a);
    return a;
  }

  private syncEnemies(f: StageFrame, dt: number): void {
    const { cfg } = this;
    // 적마다 지금 주 공격의 예고들
    const warned = new Map<number, Telegraph[]>();
    for (const t of f.telegraphs) {
      const w = warned.get(t.enemyId);
      if (!w) warned.set(t.enemyId, [t]);
      else if (w[0]!.attack.id === t.attack.id) w.push(t);
      // 곁들이는 공격보다 주 공격의 동작을 함
      else if (t.primary) warned.set(t.enemyId, f.telegraphs.filter((x) => x.enemyId === t.enemyId && x.attack.id === t.attack.id));
    }
    const seen = new Set<number>();
    for (const e of f.enemies) {
      let known = this.actors.get(e.id);
      // 위장이 벗겨짐: 앞 모습은 껍데기처럼 무너지고 그 자리에 본모습이 섬
      if (e.alive && known && known.kind !== this.modelOf(e)) {
        if (e.reveal && !f.lite) this.shatter(e, known);
        else this.die(e.id, known, f.lite);
        known = undefined;
      }
      if (!e.alive) {
        if (known) this.die(e.id, known, f.lite);
        continue;
      }
      seen.add(e.id);
      const a = known ?? this.spawn(e);
      if (!a) continue;
      const show = e.reveal && !f.lite && f.time < e.reveal.until ? e.reveal : null;
      /** 껍데기가 깨지기까지 0~1 (위장한 동안만) */
      const strain = show?.masked ? clamp((f.time - show.start) / (show.breakAt - show.start), 0, 1) : 0;
      if (show && !show.masked && !known) this.roar(a, f.time, show.until);
      a.size = cfg.modelScale[a.kind] * (e.sizeScale ?? 1) * (1 + REVEAL.swell * strain * strain);
      a.x = e.x;
      a.y = e.y;
      a.rig.root.scale.setScalar(a.size);
      const want = this.facing(e);
      const stunned = (e.stunnedUntil ?? 0) > f.time;
      const warn = warned.get(e.id);
      this.act(a, e, warn, f, stunned);
      // 공격을 모으는 동안 잡몹은 겨눈 쪽에 머무르고, 보스는 쏘는 방향이나 플레이어 쪽으로 돌아섬
      const aiming = !!warn && !a.boss;
      const at = a.act && a.act.cut === null ? a.aim : null;
      const to = at !== null ? this.yawOf(at) : want;
      a.aimed += ((at === null ? 0 : 1) - a.aimed) * ease(AIM.strike, dt);
      // 옆을 볼 때는 카메라 쪽으로 조금 덜 돌아 얼굴이 보임 (정면·뒤는 그대로)
      const face = to - (cfg.faceCamera[a.kind] ?? 0) * Math.sin(to) * (1 - a.aimed);
      if ((!aiming || at !== null) && !stunned) a.yaw = turnTo(a.yaw, face, ease(at === null ? (a.boss ? TURN.boss : TURN.enemy) : this.aimSpeed(a.act!, f.time), dt));
      this.collapse(a, f.groggy?.id === e.id ? f.groggy.until : null, f.time, dt);
      a.dazed += ((stunned && !a.down ? 1 : 0) - a.dazed) * ease(DAZE, dt);
      const w = a.act ? actionWeights(a.act, f.time, f.time - a.hitAt) : null;
      if (a.act && !w) a.act = null;
      const back = Math.exp(-14 * dt);
      a.px *= back;
      a.py *= back;
      // 불길을 뿜는 동안은 반동으로 몸이 떨림
      const rattle = a.act?.move.nozzles && f.time >= a.act.first && f.time <= a.act.last ? Math.sin(f.time * RATTLE.speed) * RATTLE.amount : Math.sin(f.time * REVEAL.speed) * REVEAL.shake * strain * strain;
      animate(a.rig, a.kind, { t: f.time + (e.id % 17) * 0.7, dt, air: jumpHeight(e, f.time), x: e.x + a.px + rattle, z: (e.y + a.py) * this.stretch, yaw: a.yaw, size: a.size, lean: cfg.lean, look: aiming || stunned ? 0 : wrapA((at === null ? want : to) - a.yaw), ...(a.act && w ? { act: { move: a.act.move, w } } : {}), ...(a.dazed > 0.01 ? { dazed: a.dazed } : {}), ...this.downOf(a), kick: this.kickOf(a, f.time) });
      a.flash = Math.max(0, a.flash - dt * FLASH.fade);
      const l = a.rig.look;
      l.flash = a.flash * (a.boss ? FLASH.boss : FLASH.enemy);
      const def = enemyTypes[e.type];
      const tint = stunned ? cfg.stunTint : appearanceOf(e).tint;
      l.tintAmount = tint ? cfg.tintAmount : 0;
      if (tint) l.tint.set(tint);
      l.dissolve = 0;
      if (show) this.unmask(e, a, show, strain, f.time, dt);
      const cloak = def?.traits?.cloak;
      l.alpha = cloak && Math.hypot(f.hero.x - e.x, f.hero.y - e.y) > cloak.distance ? cfg.cloakAlpha : 1;
    }
    // 월드에서 빠진 적: 죽은 것은 위에서 처리했으므로 조용히 치움
    for (const [id, a] of this.actors)
      if (!seen.has(id)) {
        this.crowds[a.kind].remove(a.rig);
        this.actors.delete(id);
      }
  }

  /** 위장을 벗는 동안의 겉모습: 깨지기 전에는 달아오르며 조각이 새고, 깨진 뒤에는 고리가 퍼지며 본모습이 모임 */
  private unmask(e: SimEnemy, a: Actor, r: NonNullable<SimEnemy['reveal']>, strain: number, time: number, dt: number): void {
    const l = a.rig.look;
    if (r.masked) {
      const k = strain * strain;
      l.tint.lerp(new T.Color(REVEAL.color), k);
      l.tintAmount += (REVEAL.tint - l.tintAmount) * k;
      l.flash = Math.max(l.flash, REVEAL.flash * k);
      if (Math.random() < REVEAL.leak * k * dt) this.scatter(e, a, 1, REVEAL.burst * 0.35);
      return;
    }
    const since = time - r.breakAt;
    l.dissolve = 1 - smooth(since / REVEAL.appear);
    const { key, radius, seconds, alpha } = REVEAL.ring;
    if (since < seconds) this.fx(key, { shape: { kind: 'circle', x: e.x, y: e.y, angle: 0, radius, inner: 0, half: Math.PI, from: 0, length: 0, width: 0 }, t: since / seconds, age: since, seed: 0.5, alpha, clip: true, hold: false }, { skillId: '', evolution: null });
  }
  /** 껍데기가 깨짐 */
  private shatter(e: SimEnemy, a: Actor): void {
    this.actors.delete(e.id);
    this.scatter(e, a, REVEAL.cubes, REVEAL.burst);
    this.drop(a, REVEAL.power);
  }
  /** 몸에서 데이터 조각이 튐 */
  private scatter(e: SimEnemy, a: Actor, n: number, speed: number): void {
    const p = new T.Vector3();
    const joints = Object.values(a.rig.joints);
    for (let i = 0; i < n; i++) {
      joints[Math.floor(Math.random() * joints.length)]!.getWorldPosition(p);
      const at = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.8);
      this.sparks.add({ x: p.x, y: p.y, z: p.z, vx: Math.cos(at) * v, vz: Math.sin(at) * v * this.stretch, vy: REVEAL.up * (0.2 + Math.random()), life: BURST.life * (1.2 + Math.random() * 1.2), size: BURST.size * 1.4, cube: true, color: i % 2 ? REVEAL.color : (MOVES[this.modelOf(e)]?.glow ?? REVEAL.color) });
    }
  }
  /** 본모습으로 서며 포효 */
  private roar(a: Actor, time: number, until: number): void {
    const move = MOVES[a.kind]?.moves[REVEAL.roar];
    if (move) a.act = { move, from: time, first: time + REVEAL.gather, last: until - REVEAL.settle, cut: null };
  }

  /** 그로기로 무너졌다가 끝나기 직전에 일어섬. 도중에 끊기면(단계 전환 등) 빠르게 일어섬 */
  private collapse(a: Actor, until: number | null, time: number, dt: number): void {
    const move = COLLAPSES[a.kind];
    if (!move) return;
    if (until !== null) {
      a.down ??= { at: time, s: 0, k: 0 };
      Object.assign(a.down, collapseWeights(move, time - a.down.at, until - time));
    } else if (a.down) {
      a.down.s = 0;
      a.down.k -= dt / COLLAPSE.abort;
      if (a.down.k <= 0) a.down = null;
    }
  }
  private downOf(a: Actor): Pick<Parameters<typeof animate>[2], 'down'> {
    const move = COLLAPSES[a.kind];
    return a.down && move ? { down: { move, s: a.down.s, k: a.down.k } } : {};
  }
  /** 마지막으로 친(쏜) 뒤 지난 시간 */
  private kickOf(a: Actor, time: number): number {
    return time >= a.hitAt ? time - a.hitAt : Infinity;
  }
  private aimSpeed(act: Action, time: number): number {
    if ((act.beat?.strikes.length ?? 1) > 1 && time > act.first) return AIM.rapid;
    return act.first - time < AIM.near ? AIM.strike : AIM.gather;
  }

  /** 휘두름을 시작·이어 감·끊음. 언제 어디를 치는지는 예고에서 정함 (attackPlan.ts) */
  private act(a: Actor, e: SimEnemy, group: Telegraph[] | undefined, f: StageFrame, stunned: boolean): void {
    const { time } = f;
    const now = a.act;
    const toPlayer = Math.atan2(f.hero.y - e.y, f.hero.x - e.x);
    if (now?.beat) {
      const { strikes } = now.beat;
      const end = strikes.at(-1)!;
      for (const s of strikes) if (s.time <= time && s.time > a.hitAt) a.hitAt = s.time;
      // 판정 전에 예고가 사라졌으면(기절·단계 전환) 동작을 풀어 버림
      if (now.cut === null && time < now.first - ACTION_CHAIN && (stunned || !f.telegraphs.includes(strikes[0]!.t))) now.cut = time;
      if (now.cut === null && time <= end.time) a.aim = aimOf(now.beat, time, e, toPlayer, now.move.turn);
      // 도는 불길·빔을 뿜는 동안은 그 갈래를 따라 몸이 돎
      else if (end.t.attack.rotateDeg && end.t.attack.anchor === 'self') a.aim = this.spinOf(e, end.t, f.hazards, a.yaw, now.move.turn) ?? a.aim;
      if (now.cut === null && time < end.time + ACTION_CHAIN) return;
    }
    if (!group || stunned) return;
    const attack = group[0]!.attack;
    const base = moveFor(a.kind, attack, this.cfg.attackMoves);
    if (!base) return;
    const beat = beatsOf(group, base).find((b) => b.strikes[0]!.time > time && b.strikes[0]!.time > a.hitAt);
    if (!beat) return;
    // 이미 지나간 휘두름의 예고는 사라졌으므로, 같은 공격을 잇는 중이면 순번을 이어 셈
    const same = now?.cut === null && now.beat?.strikes[0]!.t.start === group[0]!.start && now.beat.strikes[0]!.t.attack.id === attack.id;
    beat.index = same ? now.beat!.index + 1 : 0;
    const end = beat.strikes.at(-1)!;
    a.act = { move: moveFor(a.kind, attack, this.cfg.attackMoves, beat.index) ?? base, from: time, first: beat.strikes[0]!.time, last: end.time + this.sustain(end.t), cut: null, beat };
    a.aim = aimOf(beat, time, e, toPlayer, a.act.move.turn);
  }
  /** 친 뒤에도 자세를 이어 가는 시간: 도는 공격은 끝까지 */
  private sustain({ attack: a }: Telegraph): number {
    return a.rotateDeg ? (a.persist ?? 0) : Math.min(a.persist ?? 0, SUSTAIN_MAX);
  }
  /** 도는 갈래 가운데 지금 몸이 향한 쪽에 가장 가까운 것 */
  private spinOf(e: SimEnemy, t: Telegraph, hazards: readonly Hazard[], yaw: number, turn = 0): number | null {
    let best: number | null = null;
    let near = Infinity;
    for (const h of hazards) {
      if (h.enemyId !== e.id || h.attack.id !== t.attack.id) continue;
      const d = Math.abs(wrapA(this.yawOf(h.angle + turn) - yaw));
      if (d < near) [near, best] = [d, h.angle + turn];
    }
    return best;
  }

  /** 떨어진 자리를 치는 공격: 몸에서 쏘아 보낸 것이 판정 순간에 그 자리에 닿음 */
  private syncShots(f: StageFrame, dt: number): void {
    this.shots.begin();
    if (!f.lite)
      for (const t of f.telegraphs) {
        const a = this.actors.get(t.enemyId);
        const move = a && moveFor(a.kind, t.attack, this.cfg.attackMoves);
        const seconds = move ? flightOf(t.attack, move) : 0;
        if (!a || !move?.launch || seconds <= 0 || f.time < t.at - seconds) continue;
        const color = MOVES[a.kind]!.glow!;
        const p = this.shots.add(t.id, a.rig, move.launch, 1 - (t.at - f.time) / seconds, t.x, t.y * this.stretch, color);
        if (dt <= 0) continue;
        // 나가는 순간 불꽃이 튀고, 날아가는 동안 꼬리를 남김
        for (let i = 0; i < (p.fresh ? SHOT_SPARKS.muzzle : 1); i++) {
          const v = p.fresh ? SHOT_SPARKS.speed : SHOT_SPARKS.speed * 0.12;
          this.sparks.add({ x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * v, vy: (Math.random() - 0.5) * v, vz: (Math.random() - 0.5) * v, gravity: 0, life: SHOT_SPARKS.life, size: SHOT_SPARKS.size, color });
        }
      }
    this.shots.end();
  }

  /** 불길: 분사구마다 제 갈래로 뿜음. 예고 동안에는 불씨만 */
  private syncJets(f: StageFrame): void {
    this.jets.begin();
    if (!f.lite) {
      const from = new T.Vector3();
      const each = (enemyId: number, attack: Telegraph['attack'], angle: number, use: (at: T.Vector3, share: number) => void): void => {
        const a = this.actors.get(enemyId);
        const nozzles = a && attack.shape === 'cone' ? moveFor(a.kind, attack, this.cfg.attackMoves)?.nozzles : undefined;
        if (!a || !nozzles) return;
        // 몸이 향한 쪽(전투 좌표)에서 잰 각이 가장 가까운 분사구. 같은 쪽을 보는 것이 여럿이면 나눠 뿜음
        const front = Math.atan2(Math.cos(a.yaw) / this.stretch, Math.sin(a.yaw));
        const off = nozzles.map((n) => Math.abs(wrapA(angle - front - n.at)));
        const near = Math.min(...off);
        const mine = nozzles.filter((_, i) => off[i]! < near + 0.1);
        for (const n of mine) {
          const joint = a.rig.joints[n.from];
          joint.updateWorldMatrix(true, false);
          use(joint.localToWorld(from.set(...n.off)), 1 / mine.length);
        }
      };
      for (const h of f.hazards) each(h.enemyId, h.attack, h.angle, (at, share) => this.jets.fire(at, h.x, h.y, h.angle, ((h.attack.angleDeg ?? 0) * Math.PI) / 360, h.radius, f.time, f.time - h.start, h.until - f.time, share));
      for (const t of f.telegraphs) each(t.enemyId, t.attack, t.angle, (at) => this.jets.pilot(at, t.angle, clamp((f.time - t.start) / Math.max(0.05, t.at - t.start), 0, 1), f.time));
    }
    this.jets.end();
  }

  private die(id: number, a: Actor, lite: boolean): void {
    this.actors.delete(id);
    if (lite) this.crowds[a.kind].remove(a.rig);
    else this.drop(a, 1);
  }

  /** 쓰러짐: 맞은 방향으로 힘이 풀려 무너짐 */
  private drop(a: Actor, power: number): void {
    const { fall } = this.cfg;
    const m = motionOf(a.rig);
    const p = a.rig.root.position;
    const yaw = a.hitAngle === null ? Math.PI / 2 - Math.atan2(p.z - this.target.z, p.x - this.target.x) : this.yawOf(a.hitAngle);
    const doll = new Ragdoll(a.rig, yaw, fall.push * power * (0.8 + Math.random() * 0.5), m?.vx ?? 0, m?.vz ?? 0);
    a.rig.look.alpha = 1;
    this.fallen.push({ rig: a.rig, kind: a.kind, doll, size: a.size, t: 0, bits: 0, flash: 1 });
    // 너무 많으면 오래된 것부터 흩어짐
    const lying = this.fallen.filter((f) => f.t < fall.seconds + fall.lie);
    for (let i = 0; i < lying.length - fall.max; i++) lying[i]!.t = fall.seconds + fall.lie;
  }

  private moveFallen(dt: number): void {
    const { fall } = this.cfg;
    const rest = fall.seconds + fall.lie;
    this.fallen = this.fallen.filter((f) => {
      f.t += dt;
      if (f.t < rest + fall.fade * 0.4) f.doll.step(dt);
      f.flash = Math.max(0, f.flash - dt * 9);
      const q = clamp((f.t - rest) / fall.fade, 0, 1);
      f.rig.look.flash = f.flash * FLASH.enemy;
      f.rig.look.dissolve = q;
      const o = f.rig.root.position;
      while (f.bits < Math.floor(q * BIT_JOINTS.length)) {
        const j = f.doll.p[BIT_JOINTS[f.bits++]!];
        this.sparks.add({ x: o.x + j.x * f.size, y: j.y * f.size + 3, z: o.z + j.z * f.size, vx: (Math.random() - 0.5) * 16, vz: (Math.random() - 0.5) * 16, vy: 34, gravity: 0, life: 1.8, size: 2.2, cube: true, color: fall.bitColor, to: this.target });
      }
      if (q < 1) return true;
      this.crowds[f.kind].remove(f.rig);
      return false;
    });
  }

  private moveHeld(time: number, dt: number): void {
    const h = this.held;
    if (!h) return;
    const { actor: a, heat } = h;
    a.rig.look.flash = heat * heat * 0.6;
    animate(a.rig, a.kind, { t: time, dt, x: h.x + Math.sin(performance.now() * 0.09) * 2.5 * heat, z: h.z, yaw: a.yaw, size: a.size, lean: this.cfg.lean, look: 0, ...(a.down ? this.downOf(a) : { dazed: smooth(heat * 1.4) }) });
  }

  private moveGhosts(dt: number): void {
    this.ghosts = this.ghosts.filter((g) => {
      g.t += dt;
      g.rig.look.alpha = g.alpha * (1 - g.t / g.life);
      if (g.t < g.life) return true;
      this.crowds[g.kind].remove(g.rig);
      return false;
    });
  }

  private syncDanger(f: StageFrame): void {
    const { danger, cfg } = this;
    const { track } = cfg.danger;
    danger.begin();
    const base = (x: number, y: number, angle: number, scale: number, a: Telegraph['attack']): DangerShape => {
      const length = (a.length ?? 0) * scale;
      return { kind: a.shape === 'safe' ? 'circle' : a.shape, x, z: y, angle, radius: (a.radius ?? 0) * scale, inner: (a.inner ?? 0) * scale, half: ((a.angleDeg ?? 0) * Math.PI) / 360, from: a.centered ? -length / 2 : 0, length, width: (a.width ?? 0) * scale, fill: 0, on: 0, alpha: 1, lock: 0, lingers: lingers(a) };
    };
    for (const h of f.hazards) {
      const s = base(h.x, h.y, h.angle, h.scale, h.attack);
      danger.add({ ...s, radius: h.radius || s.radius, inner: h.inner, fill: 1, on: 1, alpha: clamp((h.until - f.time) / cfg.danger.fade, 0, 1) });
    }
    for (const t of f.telegraphs) {
      const a = t.attack;
      const fill = clamp((f.time - t.start) / Math.max(0.01, t.at - t.start), 0, 1);
      if (a.shape === 'safe') {
        danger.addSafe(t.holes ?? [], fill, 0, 1);
        continue;
      }
      // 따라오는 예고는 옅게, 자리가 고정되는 순간 한 번 밝게
      const lockAt = a.track ? t.at - a.track : null;
      const tracking = lockAt !== null && f.time < lockAt;
      const lock = lockAt !== null && !tracking ? clamp(1 - (f.time - lockAt) / track.flash, 0, 1) : 0;
      danger.add({ ...base(t.x, t.y, t.angle, t.scale, a), fill, alpha: tracking ? track.alpha : 1, lock });
    }
    danger.end();
  }

  // ---------- 그리기 ----------

  /** 보이는 곳 (전투 좌표의 가운데와 반폭) */
  setView(x: number, y: number, halfW: number, halfH: number): void {
    Object.assign(this.view, { x, y, halfW, halfH });
  }

  private placeCamera(): void {
    const { cam, view: v, sun } = this;
    const half = v.halfH;
    const z = v.y * this.stretch;
    if (cam.right !== v.halfW || cam.top !== half) {
      Object.assign(cam, { left: -v.halfW, right: v.halfW, top: half, bottom: -half });
      cam.updateProjectionMatrix();
    }
    cam.position.set(v.x, Math.sin(this.tilt) * CAMERA_DISTANCE, z + Math.cos(this.tilt) * CAMERA_DISTANCE);
    cam.lookAt(v.x, 0, z);
    // 그림자 그림의 칸에 맞춰 빛을 옮김: 카메라가 움직일 때 그림자 가장자리가 지글거리지 않게
    const size = Math.max(SHADOW.half, v.halfW * 1.25);
    const sc = sun.shadow.camera;
    if (sc.right !== size) {
      Object.assign(sc, { left: -size, right: size, top: size, bottom: -size });
      sc.updateProjectionMatrix();
    }
    const texel = (size * 2) / SHADOW.map;
    const d = SHADOW.sun.clone().normalize();
    const r = new T.Vector3(0, 1, 0).cross(d).normalize();
    const u = d.clone().cross(r);
    const at = new T.Vector3(v.x, 0, z);
    const snap = (axis: T.Vector3) => Math.round(at.dot(axis) / texel) * texel;
    const c = new T.Vector3().addScaledVector(r, snap(r)).addScaledVector(u, snap(u)).addScaledVector(d, at.dot(d));
    sun.position.copy(c).add(SHADOW.sun);
    sun.target.position.copy(c);
  }

  /** 젖은 바닥에 비칠 건물 빛: 거리를 위아래로 뒤집어 아주 작은 그림에 그림. 카메라가 움직였을 때만 */
  private drawMirror(): void {
    const { cam, scene, renderer: R, view: v } = this;
    const key = `${v.x.toFixed(1)},${v.y.toFixed(1)},${v.halfW.toFixed(1)}`;
    if (key === this.mirrorKey) return;
    this.mirrorKey = key;
    cam.layers.set(TOWN_LAYER);
    scene.scale.y = -1;
    R.shadowMap.autoUpdate = false;
    R.setRenderTarget(this.mirror);
    R.render(scene, cam);
    R.shadowMap.autoUpdate = true;
    scene.scale.y = 1;
    cam.layers.set(0);
  }

  render(): void {
    this.renderer.info.reset();
    for (const c of Object.values(this.crowds)) c.upload();
    this.summons.upload();
    this.placeCamera();
    this.drawMirror();
    this.pipeline.render(this.scene, this.cam, this.gray);
  }

  /** 점검 도구용: 그리기 호출 수, 그리는 크기, 화면의 사람 수 */
  stats(): { calls: number; triangles: number; width: number; height: number; actors: number; fallen: number } {
    const { render } = this.renderer.info;
    return { calls: render.calls, triangles: render.triangles, width: this.canvas.width, height: this.canvas.height, actors: this.actors.size, fallen: this.fallen.length };
  }

  /** 점검 도구용: n번 그려 한 장의 시간(ms)을 잼 (그래픽 카드가 끝낼 때까지 기다림) */
  bench(n: number): number {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    const once = () => {
      this.mirrorKey = '';
      this.render();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    };
    once();
    const t = performance.now();
    for (let i = 0; i < n; i++) once();
    return (performance.now() - t) / n;
  }

  dispose(): void {
    this.renderer.dispose();
    this.canvas.remove();
  }
}
