// 적의 공격 동작 (V3): 공격마다 어떤 동작을 하는지, 그 동작이 예고 시간에 맞춰 어떻게 흘러가는지.
// 동작은 공격의 성격(intent)으로 고르고, 같은 공격은 늘 같은 동작이라 몸짓으로도 공격을 알아볼 수 있음.
// 특정 공격에 꼭 맞는 동작은 data/visuals.json stage3d.attackMoves가 우선. 자세 값의 뜻은 motion.ts 참고.
// 언제 어디를 향해 치는지는 attackPlan.ts가 빨간 예고에서 정함
import type { EnemyAttackDef } from '../sim/config';
import { moveKeyOf, type Beat, type MoveKey } from './attackPlan';
import type { Joints } from './kit';
import type { ModelId } from './models';
import type { PartialPose } from './motion';

/**
 * 공격의 성격: dash 돌진, call 부르기(소환·설치), force 끌어당김·밀어냄, channel 오래 이어지는 공격,
 * fan 부채꼴, shot 앞으로 쏘는 직선, cut 여러 방향·떨어진 곳의 직선, burst 제 둘레, field 플레이어 자리
 */
export type Intent = 'dash' | 'call' | 'force' | 'channel' | 'fan' | 'shot' | 'cut' | 'burst' | 'field';
/** 무게: 모으는 시간, 치는 시간, 친 뒤 머무는 시간, 풀리는 시간(초) */
const TEMPO = {
  light: { gather: 0.6, swing: 0.13, hold: 0.16, recover: 0.5 },
  mid: { gather: 0.9, swing: 0.17, hold: 0.22, recover: 0.62 },
  heavy: { gather: 1.15, swing: 0.22, hold: 0.32, recover: 0.85 },
} as const;
/** 쏘아 보내는 것: shell 솟았다 떨어지는 탄, orb 빛 구슬, blade 도는 칼날, wave 땅을 타고 가는 파동, bolt 곧은 빛줄기 */
export type ShotKind = 'shell' | 'orb' | 'blade' | 'wave' | 'bolt';
export interface Launch {
  kind: ShotKind;
  /** 나가는 관절과 그 관절에서의 자리. sides면 좌우를 번갈아 */
  from: keyof Joints | 'blade';
  off?: readonly [number, number, number];
  sides?: boolean;
  /** 날아가는 시간(초), 솟는 높이 */
  seconds: number;
  arc: number;
}
export interface AttackMove {
  /** 모은 자세 → 친 자세. 다리 값(gx~jk)이 있으면 실제로 발을 옮겨 디딤 */
  wind: PartialPose;
  hit: PartialPose;
  tempo: keyof typeof TEMPO;
  /** 이어지는 공격 동안 친 자세를 유지하며 한 발마다 되받음 */
  sustain?: boolean;
  /** 떨어져 도는 부품의 모양 (아이기스 방패, 케르베로스 머리). 없으면 0 */
  form?: number;
  /** 떨어진 자리를 칠 때 쏘아 보내는 것. 이때는 쏘는 순간이 치는 순간이고, 판정에 맞춰 닿음 */
  launch?: Launch;
  /** 한 공격이 여러 번 휘두를 때 다음 휘두름의 동작 이름 */
  next?: string;
  /** 불길을 뿜는 자리: 관절과 그 관절에서의 자리, 몸 정면에서 벌어진 각(라디안, 오른손 쪽 +). 갈래마다 가장 가까운 자리가 뿜음 */
  nozzles?: readonly Nozzle[];
  /** 여러 갈래를 함께 뿜을 때, 갈래 하나에서 이만큼 돌아선 쪽이 몸의 정면 (라디안) */
  turn?: number;
}
export interface Nozzle {
  from: keyof Joints;
  off: readonly [number, number, number];
  at: number;
}
/**
 * 예고선마다 세우는 것 (summons.ts, 그림만): gun = 선마다 레일건 분신이 떠서 쏨, blade = 선마다 분신이나 칼이 직접 벰,
 * stake = 전선을 잇는 말뚝이 박힘
 */
export type SummonKind = 'gun' | 'blade' | 'stake';
export interface MoveSet {
  moves: Record<string, AttackMove>;
  /** 공격의 갈래마다 쓸 수 있는 동작 (첫째가 기본). 지정한 동작도 이 안에서만 고름 */
  by: Partial<Record<MoveKey, readonly string[]>>;
  /** 쏘아 보내는 것의 색 */
  glow?: string;
  /** 직선 예고마다 세우는 것 */
  summon?: SummonKind;
}

export function intentOf(a: Pick<EnemyAttackDef, 'shape' | 'anchor' | 'lunge' | 'summon' | 'pull' | 'rotateDeg' | 'persist' | 'spokes'>): Intent {
  if (a.lunge) return 'dash';
  if (a.summon) return 'call';
  if (a.pull) return 'force';
  if (a.shape === 'safe' || a.rotateDeg || (a.persist && a.anchor === 'self')) return 'channel';
  if (a.shape === 'cone') return 'fan';
  if (a.shape === 'line') return a.anchor === 'player' || (a.spokes ?? 1) > 1 ? 'cut' : 'shot';
  return a.anchor === 'self' ? 'burst' : 'field';
}

/** 다리: 무게를 싣는 곳. rear 뒤로 물러 모음, lunge 앞으로 내디딤 (L/R = 앞에 나온 발) */
const LEGS = {
  wide: { gx: -0.42, gz: 0.34, gk: 0.72, jx: -0.2, jz: -0.36, jk: 0.62 },
  tall: { gx: -0.14, gz: 0.1, gk: 0.16, jx: 0.08, jz: -0.12, jk: 0.16 },
  crouch: { gx: -0.95, gz: 0.3, gk: 1.4, jx: -0.72, jz: -0.34, jk: 1.3 },
  rearL: { gx: -0.66, gz: 0.16, gk: 0.55, jx: 0.12, jz: -0.26, jk: 0.9, pz: -4 },
  rearR: { gx: 0.12, gz: 0.26, gk: 0.9, jx: -0.66, jz: -0.16, jk: 0.55, pz: -4 },
  lungeL: { gx: -1.05, gz: 0.14, gk: 1.05, jx: 0.62, jz: -0.18, jk: 0.34, pz: 6 },
  lungeR: { gx: 0.62, gz: 0.18, gk: 0.34, jx: -1.05, jz: -0.14, jk: 1.05, pz: 6 },
  kneel: { gx: -1.4, gz: 0.2, gk: 1.65, jx: 0.3, jz: -0.22, jk: 1.5, pz: 2 },
  /** 오른발을 들었다가 구름 */
  lift: { gx: -0.1, gz: 0.18, gk: 0.26, jx: -0.5, jz: -0.26, jk: 0.7, jl: 15, px: 4 },
  stamp: { gx: -0.35, gz: 0.32, gk: 0.86, jx: -0.55, jz: -0.32, jk: 0.95, jl: 0, px: -1, py: -3 },
} satisfies Record<string, PartialPose>;

const move = (tempo: AttackMove['tempo'], wind: PartialPose, hit: PartialPose, more: Omit<AttackMove, 'tempo' | 'wind' | 'hit'> = {}): AttackMove => ({ tempo, wind, hit, ...more });

/** 타이탄의 분사구: 양손, 등 */
const SIDE_NOZZLES: readonly Nozzle[] = [{ from: 'handR', off: [0, -18, 0], at: Math.PI / 2 }, { from: 'handL', off: [0, -16, 4], at: -Math.PI / 2 }];
const BACK_NOZZLE: Nozzle = { from: 'torso', off: [0, 20, -17], at: Math.PI };

/** 모델마다의 동작 (첫 동작이 기본) */
export const MOVES: Partial<Record<ModelId, MoveSet>> = {
  thug: {
    moves: {
      swing: move('light', { tx: 0.5, ty: -0.6, ny: 0.45, rx: 0.7, rz: -0.6, re: -1.7, lx: -0.9, lz: 0.4, le: -0.5, bx: 1.6 }, { tx: 0.6, ty: 0.6, ny: -0.5, nx: -0.6, rx: -1.35, rz: 0.1, re: -0.05, lx: 0.7, lz: 0.5, le: -0.6, bx: 1.5 }),
      // 옆으로 크게 휘두름
      hook: move('light', { tx: 0.4, ty: -0.85, ny: 0.7, rx: -1.0, ry: -1.4, rz: -0.2, re: -0.8, lx: -0.8, lz: 0.4, le: -0.8, bx: 1.5 }, { tx: 0.5, ty: 0.75, ny: -0.6, nx: -0.5, rx: -1.25, ry: 0.8, rz: 0, re: -0.1, lx: 0.6, lz: 0.6, le: -0.5, bx: 1.5 }),
      // 어깨 뒤로 당겼다가 던짐
      toss: move('light', { ty: -0.6, ny: 0.45, rx: -1.7, ry: -0.6, rz: -0.35, re: -1.8, lx: -1.1, lz: 0.2, le: -0.4 }, { tx: 0.4, ty: 0.55, ny: -0.5, nx: -0.35, rx: -1.35, ry: 0.3, re: -0.1, lx: 0.5, lz: 0.55, le: -0.7 }, { launch: { kind: 'shell', from: 'handR', seconds: 0.4, arc: 60 } }),
    },
    by: { fan: ['swing', 'hook'], burst: ['hook'], repel: ['hook'], force: ['swing'], dash: ['swing'], field: ['toss'] },
    glow: '#ffb45c',
  },
  gunner: {
    moves: { fire: move('light', { tx: 0.2, rx: -1.0, re: -0.7, lx: -1.3 }, { tx: -0.04, rx: -1.15, re: -0.85, lx: -1.4, pz: -2 }, { launch: { kind: 'shell', from: 'handR', seconds: 0.45, arc: 70 } }) },
    by: { shot: ['fire'], burst: ['fire'], field: ['fire'], call: ['fire'] },
    glow: '#ffd27a',
  },
  // 볼트 위버: 떠 있는 전기 술사. 전선은 날려 보내지 않고, 박아 둔 말뚝 사이에 설치함 (summon stake). 몸은 그 전선을 켜는 손짓
  weaver: {
    moves: {
      // 한 손을 뒤로 뺐다가 앞으로 뻗어 전선을 켬
      cast: move('light', { ty: -0.55, ny: 0.45, tz: 0.06, rx: 0.5, ry: -0.3, rz: -0.75, re: -1.5, lx: -1.2, lz: 0.25, le: -0.4, pz: -5 }, { tx: 0.22, ty: 0.5, ny: -0.4, rx: -1.55, ry: 0.15, rz: -0.1, re: -0.05, lx: 0.45, lz: 0.75, le: -0.7, pz: 6 }),
      // 같은 몸짓으로 구슬을 던짐 (바닥 원을 치는 공격)
      hurl: move('light', { ty: -0.55, ny: 0.45, tz: 0.06, rx: 0.5, ry: -0.3, rz: -0.75, re: -1.5, lx: -1.2, lz: 0.25, le: -0.4, pz: -5 }, { tx: 0.22, ty: 0.5, ny: -0.4, rx: -1.55, ry: 0.15, rz: -0.1, re: -0.05, lx: 0.45, lz: 0.75, le: -0.7, pz: 6 }, { launch: { kind: 'orb', from: 'handR', seconds: 0.3, arc: 0 } }),
      // 두 손을 모았다가 양옆으로 실을 잡아 늘임
      stretch: move('mid', { tx: 0.24, nx: -0.15, rx: -1.15, ry: 0.65, rz: 0, re: -0.95, lx: -1.15, ly: -0.65, lz: 0, le: -0.95, py: -3 }, { tx: -0.12, nx: 0.05, rx: -1.0, ry: -1.0, rz: -0.35, re: -0.1, lx: -1.0, ly: 1.0, lz: 0.35, le: -0.1, py: 3 }, { sustain: true }),
      // 위아래로 어긋난 두 손을 비틀어 엮음
      weave: move('mid', { ty: 0.35, tz: 0.12, rx: -2.1, ry: 0.2, rz: -0.3, re: -0.8, lx: -0.4, ly: -0.3, lz: 0.35, le: -1.3 }, { ty: -0.35, tz: -0.12, rx: -0.5, ry: 0.3, rz: -0.35, re: -1.2, lx: -2.1, ly: -0.2, lz: 0.3, le: -0.7 }, { sustain: true }),
      // 몸을 웅크렸다가 활짝 폄
      burst: move('mid', { tx: 0.55, nx: 0.15, rx: -0.9, ry: 0.7, rz: 0.1, re: -1.9, lx: -0.9, ly: -0.7, lz: -0.1, le: -1.9, gk: 1.1, jk: 1.2, py: -5 }, { tx: -0.3, nx: 0.3, rx: -0.2, ry: 0, rz: -1.3, re: -0.2, lx: -0.2, ly: 0, lz: 1.3, le: -0.2, gk: 0.2, jk: 0.3, py: 5 }),
    },
    by: { shot: ['cast'], cut: ['stretch', 'weave', 'cast'], radial: ['burst'], channel: ['weave', 'stretch'], burst: ['burst'], field: ['hurl'], dash: ['cast'] },
    glow: '#8fe9ff',
    summon: 'stake',
  },

  // 스웜 오퍼레이터: 직접 치지 않고 지휘함. 큰 몸짓 대신 손짓
  swarm: {
    moves: {
      // 팔을 뒤로 뺐다가 폭격 자리를 가리킴
      point: move('light', { ty: -0.5, ny: 0.42, rx: -0.5, ry: -0.7, rz: -0.6, re: -1.8, lx: -0.6, le: -1.5, ...LEGS.rearL }, { tx: 0.2, ty: 0.5, ny: -0.4, rx: -1.52, ry: 0.15, rz: -0.05, re: -0.05, lx: 0.3, lz: 0.4, le: -0.9, ...LEGS.lungeR, pz: 4 }, { launch: { kind: 'shell', from: 'torso', seconds: 0.45, arc: 95, off: [21, 38, 8], sides: true } }),
      // 가슴 앞에서 바깥으로 쓸어 보냄 (한 줄로 지나가는 폭격)
      wave: move('light', { ty: 0.45, ny: -0.35, rx: -1.15, ry: 1.05, rz: 0, re: -1.35, lx: -0.5, lz: 0.3, le: -1.5, ...LEGS.wide }, { ty: -0.45, ny: 0.4, rx: -1.25, ry: -1.15, rz: -0.15, re: -0.1, lx: -0.35, lz: 0.35, le: -1.6, ...LEGS.tall }, { launch: { kind: 'shell', from: 'torso', seconds: 0.45, arc: 95, off: [21, 38, 8], sides: true } }),
      // 왼팔 조종판을 들여다보며 두드림
      console: move('light', { tx: 0.22, ty: 0.12, nx: -0.05, rx: -0.95, ry: 0.55, rz: 0, re: -1.75, lx: -0.95, ly: -0.55, lz: 0.1, le: -1.35 }, { tx: 0.28, ty: -0.08, nx: -0.05, rx: -1.0, ry: 0.75, rz: 0.05, re: -1.35, lx: -0.95, ly: -0.55, lz: 0.1, le: -1.35, py: -1.5 }, { sustain: true }),
      // 두 팔을 엇갈렸다가 좌우로 펼침 (전열 전진)
      deploy: move('mid', { tx: 0.24, rx: -1.0, ry: 0.85, rz: 0, re: -1.5, lx: -1.0, ly: -0.85, lz: 0, le: -1.5, ...LEGS.rearL }, { tx: -0.08, nx: 0, rx: -0.85, ry: -0.85, rz: -0.3, re: -0.15, lx: -0.85, ly: 0.85, lz: 0.3, le: -0.15, ...LEGS.wide }, { sustain: true, launch: { kind: 'shell', from: 'torso', seconds: 0.45, arc: 95, off: [21, 38, 8], sides: true } }),
    },
    by: { field: ['point', 'wave', 'deploy'], call: ['console'], wall: ['deploy', 'wave'] },
    glow: '#5ff2ec',
  },

  // 헤비 크러셔: 오른손이 망치. 내려찍기는 대표기에만 쓰고, 나머지는 발구르기·주먹·훑기·포효
  crusher: {
    moves: {
      slam: move('heavy', { hx: -0.02, hy: -0.2, tx: -0.2, ty: -0.25, nx: 0.05, rx: -2.75, ry: -0.1, rz: -0.35, re: -0.7, lx: -1.5, lz: 0.4, le: -0.9, ...LEGS.rearL }, { hx: 0.36, hy: 0.15, tx: 0.66, ty: 0.3, nx: -0.75, rx: -0.95, ry: 0.15, rz: 0.05, re: -0.05, lx: 0.3, lz: 0.75, le: -0.8, ...LEGS.lungeL, py: -4 }),
      stomp: move('heavy', { hx: -0.04, tx: 0.1, tz: 0.12, nx: -0.2, rx: -0.35, rz: -0.85, re: -0.5, lx: -0.35, lz: 0.95, le: -0.5, ...LEGS.lift }, { hx: 0.18, tx: 0.42, tz: -0.04, nx: -0.5, rx: -0.1, rz: -0.6, re: -0.55, lx: -0.1, lz: 0.65, le: -0.55, ...LEGS.stamp }),
      // 왼 주먹을 어깨 뒤로 당겼다가 무릎을 꿇으며 땅에 박음
      punch: move('mid', { hx: 0.04, tx: 0.12, ty: 0.7, ny: -0.6, rx: -0.9, rz: -0.3, re: -0.9, lx: 0.35, ly: 0.3, lz: 0.75, le: -1.9, ...LEGS.rearR }, { hx: 0.34, tx: 0.7, ty: -0.45, nx: -0.7, ny: 0.35, rx: 0.35, rz: -0.6, re: -0.7, lx: -0.95, ly: -0.1, lz: 0.05, le: -0.1, ...LEGS.kneel }),
      // 몸을 말았다가 가슴을 열고 포효
      roar: move('heavy', { hx: 0.2, tx: 0.62, nx: 0.2, rx: -0.85, ry: 0.5, rz: 0, re: -1.4, lx: -0.85, ly: -0.5, lz: 0, le: -1.5, ...LEGS.crouch, py: -3 }, { hx: -0.02, tx: -0.24, nx: 0.05, rx: 0.1, ry: 0, rz: -0.95, re: -0.7, lx: 0.1, ly: 0, lz: 1.05, le: -0.8, ...LEGS.wide, py: 1 }, { sustain: true }),
      // 두 주먹을 머리 위로 들었다가 함께 내리침 (연달아 퍼지는 고리)
      pound: move('mid', { hx: -0.06, tx: -0.22, nx: 0.05, rx: -2.6, ry: 0.15, rz: -0.25, re: -0.8, lx: -2.6, ly: -0.15, lz: 0.25, le: -0.8, ...LEGS.wide, py: 2 }, { hx: 0.36, tx: 0.66, nx: -0.75, rx: -0.95, ry: 0.2, rz: 0, re: -0.1, lx: -0.95, ly: -0.2, lz: 0, le: -0.1, ...LEGS.crouch, py: -3 }),
      // 웅크렸다가 뛰어올라 망치를 머리 뒤로 젖히고, 내려앉으며 내리찍음
      leap: move('heavy', { hx: 0.1, hy: -0.15, tx: -0.24, ty: -0.2, nx: 0.1, rx: -2.85, ry: -0.05, rz: -0.25, re: -0.75, lx: -2.3, ly: -0.1, lz: 0.3, le: -0.9, ...LEGS.crouch, py: -5 }, { hx: 0.4, hy: 0.1, tx: 0.72, ty: 0.22, nx: -0.8, rx: -0.95, ry: 0.12, rz: 0.05, re: -0.05, lx: -0.5, lz: 0.5, le: -0.5, ...LEGS.crouch, py: -6 }),
      // 두 주먹을 모아 들고 뛰어, 무릎을 꿇으며 땅에 박음
      drop: move('mid', { hx: 0.12, tx: -0.1, nx: -0.1, rx: -2.55, ry: 0.25, rz: -0.1, re: -1.0, lx: -2.55, ly: -0.25, lz: 0.1, le: -1.0, ...LEGS.crouch, py: -4 }, { hx: 0.4, tx: 0.74, nx: -0.8, rx: -0.95, ry: 0.25, rz: 0.05, re: -0.1, lx: -0.95, ly: -0.25, lz: -0.05, le: -0.1, ...LEGS.kneel, py: -4 }),
    },
    by: { burst: ['stomp', 'pound', 'slam', 'punch', 'roar'], leap: ['leap', 'drop'] },
    glow: '#ffb83a',
  },

  // 그림자 쌍검: 짧고 빠르게. 엇갈려 베기, 돌아 베기, 던지기, 손가락 신호
  shadow: {
    moves: {
      cross: move('light', { tx: 0.5, nx: -0.45, rx: -1.25, ry: 0.85, rz: 0, re: -1.35, lx: -1.25, ly: -0.85, lz: 0, le: -1.35, bx: 1.2, ...LEGS.crouch, pz: -4 }, { tx: 0.34, nx: -0.4, rx: -1.0, ry: -0.95, rz: -0.35, re: -0.05, lx: -1.0, ly: 0.95, lz: 0.35, le: -0.05, bx: 1.5, ...LEGS.lungeL }, { next: 'spin' }),
      spin: move('light', { hy: 0.4, tx: 0.4, ty: 0.85, ny: -0.9, rx: -1.0, ry: 0.95, re: -1.1, lx: 0.45, lz: 0.6, le: -0.8, bx: 1.1, ...LEGS.rearR }, { hy: -0.5, tx: 0.36, ty: -0.9, ny: 1.0, rx: -0.95, ry: -1.3, rz: -0.3, re: -0.05, lx: -1.35, ly: -0.6, lz: 0.2, le: -0.3, bx: 1.55, ...LEGS.lungeL }, { next: 'rise' }),
      // 아래에서 위로 올려 벰
      rise: move('light', { hx: 0.24, tx: 0.62, ty: -0.45, ny: 0.35, nx: -0.6, rx: 0.55, ry: -0.2, rz: -0.35, re: -0.35, lx: -0.6, lz: 0.4, le: -1.3, bx: 0.9, ...LEGS.crouch }, { hx: 0, tx: -0.08, ty: 0.55, ny: -0.45, nx: 0, rx: -2.35, ry: 0.35, rz: -0.1, re: -0.15, lx: 0.55, lz: 0.6, le: -0.7, bx: 1.3, ...LEGS.lungeR, pz: 3, py: 3 }, { next: 'cross' }),
      // 표식을 던짐: 귀 뒤로 당겼다가 앞으로 뿌림
      toss: move('light', { tx: -0.02, ty: -0.6, ny: 0.5, rx: -1.7, ry: -0.7, rz: -0.35, re: -1.9, lx: -1.15, lz: 0.2, le: -0.4, bx: 1.0, ...LEGS.rearL }, { tx: 0.36, ty: 0.55, ny: -0.5, nx: -0.35, rx: -1.35, ry: 0.35, rz: 0, re: -0.1, lx: 0.5, lz: 0.55, le: -0.7, bx: 1.6, ...LEGS.lungeL, pz: 4 }, { launch: { kind: 'blade', from: 'handR', seconds: 0.3, arc: 14 } }),
      // 칼을 모아 세웠다가 양 옆으로 털어 냄 (그림자가 대신 벰)
      seal: move('mid', { tx: 0.1, nx: 0.1, rx: -1.1, ry: 0.6, rz: 0, re: -1.75, lx: -1.1, ly: -0.6, lz: 0, le: -1.75, bx: 0.6, ...LEGS.tall }, { tx: 0.24, nx: -0.25, rx: 0.15, ry: 0, rz: -0.95, re: -0.2, lx: 0.15, ly: 0, lz: 0.95, le: -0.2, bx: 1.2, ...LEGS.crouch }, { launch: { kind: 'blade', from: 'handL', seconds: 0.35, arc: 40 } }),
    },
    by: { fan: ['cross', 'spin', 'rise'], radial: ['spin'], field: ['toss', 'seal'] },
    glow: '#c58bff',
  },

  // 레일건 스나이퍼: 모든 공격이 사격 자세. 한 발은 견착·무릎쏴, 연발은 허리 사격, 지뢰는 총구를 들어 쏘아 올림.
  // 여러 발이 함께 나가는 공격은 총 분신이 선마다 하나씩 떠서 쏨 (summon gun)
  sniper: {
    moves: {
      shoulder: move('mid', { hy: -0.5, tx: 0.2, ny: 0.45, rx: -1.0, ry: 0.35, re: -0.6, lx: -1.35, ly: -0.5, le: -0.4, bx: 1.6, by: 0.12, ...LEGS.rearL, pz: 1 }, { hy: -0.5, tx: -0.12, ny: 0.45, rx: -1.2, ry: 0.35, re: -0.9, lx: -1.5, ly: -0.5, le: -0.55, bx: 1.9, by: 0.12, ...LEGS.rearL, pz: -7 }),
      // 무릎쏴
      kneel: move('mid', { hy: -0.45, tx: 0.26, ny: 0.4, rx: -1.05, ry: 0.35, re: -0.6, lx: -1.4, ly: -0.5, le: -0.5, bx: 1.6, by: 0.12, ...LEGS.kneel }, { hy: -0.45, tx: -0.02, ny: 0.4, rx: -1.25, ry: 0.35, re: -0.9, lx: -1.55, ly: -0.5, le: -0.6, bx: 1.88, by: 0.12, ...LEGS.kneel, pz: -4 }),
      // 허리에 붙여 연달아 쏨: 넓게 버티고 한 발마다 밀림
      hip: move('light', { hy: -0.35, tx: 0.16, ny: 0.3, rx: -0.4, ry: 0.25, rz: -0.12, re: -1.2, lx: -0.95, ly: -0.5, le: -0.85, bx: 1.46, by: 0.08, ...LEGS.wide }, { hy: -0.5, tx: -0.12, ny: 0.4, rx: -0.15, ry: 0.25, rz: -0.14, re: -1.45, lx: -0.85, ly: -0.5, le: -1.05, bx: 1.62, by: 0.08, ...LEGS.wide, pz: -5 }, { sustain: true }),
      // 앞발을 깊이 내딛고 받쳐 쏨: 과녁 둘레로 갈라지는 사선
      brace: move('mid', { hy: -0.5, tx: 0.34, nx: -0.1, ny: 0.45, rx: -0.85, ry: 0.35, re: -0.8, lx: -1.3, ly: -0.5, le: -0.45, bx: 1.36, by: 0.12, ...LEGS.lungeL }, { hy: -0.5, tx: 0.02, nx: 0, ny: 0.45, rx: -1.05, ry: 0.35, re: -1.1, lx: -1.45, ly: -0.5, le: -0.7, bx: 1.95, by: 0.12, ...LEGS.lungeL, pz: -3 }),
      // 총구를 들어 유탄처럼 쏘아 올림 (지뢰)
      lob: move('mid', { hy: -0.45, tx: 0.04, nx: -0.25, ny: 0.4, rx: -1.05, ry: 0.35, re: -0.85, lx: -1.55, ly: -0.5, le: -0.45, bx: 1.1, by: 0.12, ...LEGS.rearL }, { hy: -0.25, tx: -0.22, nx: -0.15, ny: 0.25, rx: -1.1, ry: 0.45, re: -1.0, lx: -1.65, ly: -0.5, le: -0.7, bx: 1.42, by: 0.12, ...LEGS.crouch, pz: -5 }, { launch: { kind: 'shell', from: 'blade', seconds: 0.45, arc: 80, off: [0, 1.2, 60] } }),
      // 뒤로 뛰며 제자리에 쏘아 떨침 (연막·후퇴)
      hop: move('light', { hx: 0.12, hy: -0.4, tx: 0.3, nx: -0.15, ny: 0.35, rx: -0.45, ry: 0.25, rz: -0.12, re: -1.1, lx: -1.0, ly: -0.5, le: -0.75, bx: 1.55, by: 0.08, ...LEGS.crouch }, { hx: -0.14, hy: -0.4, tx: -0.1, nx: 0.1, ny: 0.35, rx: -0.6, ry: 0.25, rz: -0.12, re: -1.15, lx: -1.15, ly: -0.5, le: -0.75, bx: 2.25, by: 0.08, ...LEGS.rearR, pz: -9, py: 5 }),
    },
    by: { shot: ['shoulder', 'kneel', 'hip'], cut: ['brace', 'kneel', 'hip'], radial: ['hip', 'brace', 'kneel'], field: ['lob'], burst: ['hop'] },
    glow: '#9fe8ff',
    summon: 'gun',
  },

  // 플라즈마 사제: 떠서 빛을 다룸. 밀어 보내기, 들어 올리기, 펼치기
  priest: {
    moves: {
      push: move('mid', { tx: 0.12, ty: -0.25, rx: -0.85, ry: 0.45, rz: 0, re: -1.7, lx: -0.85, ly: -0.45, lz: 0, le: -1.7, pz: -6 }, { tx: 0.3, ty: 0.1, nx: -0.2, rx: -1.45, ry: 0.1, rz: -0.1, re: -0.15, lx: -1.45, ly: -0.1, lz: 0.1, le: -0.15, pz: 6 }, { launch: { kind: 'orb', from: 'handR', seconds: 0.4, arc: 18 } }),
      // 아래에서 두 손바닥으로 천천히 떠올림
      raise: move('mid', { tx: 0.3, nx: 0.1, rx: -0.2, ry: 0.2, rz: -0.35, re: -0.9, lx: -0.2, ly: -0.2, lz: 0.35, le: -0.9, py: -5 }, { tx: -0.2, nx: 0.25, rx: -1.75, ry: -0.35, rz: -0.55, re: -0.55, lx: -1.75, ly: 0.35, lz: 0.55, le: -0.55, py: 6 }, { sustain: true }),
      // 가슴에 모았다가 양옆으로 폄
      bloom: move('mid', { tx: 0.34, nx: 0.15, rx: -0.9, ry: 0.85, rz: 0, re: -1.75, lx: -0.9, ly: -0.85, lz: 0, le: -1.75, py: -3 }, { tx: -0.14, nx: 0.15, rx: -0.65, ry: -0.3, rz: -1.0, re: -0.25, lx: -0.65, ly: 0.3, lz: 1.0, le: -0.25, py: 3 }),
      // 한 손으로 가볍게 흘려보냄
      drift: move('light', { ty: 0.3, ny: -0.25, rx: -1.0, ry: 0.9, rz: 0, re: -1.2, lx: -0.3, lz: 0.6, le: -0.9 }, { ty: -0.35, ny: 0.3, rx: -1.15, ry: -0.9, rz: -0.2, re: -0.2, lx: -0.5, lz: 0.75, le: -0.7, pz: 3 }, { launch: { kind: 'orb', from: 'handR', seconds: 0.45, arc: 34 } }),
    },
    by: { field: ['push', 'drift'], channel: ['raise'], burst: ['bloom', 'raise'], wall: ['push'] },
    glow: '#a8a0ff',
  },

  // 타이탄 워커: 몸은 묵직하게, 무기가 일함. 미사일은 주저앉아 받치고, 포는 반동으로 물러남
  titan: {
    moves: {
      cannon: move('mid', { ty: 0.15, rx: -1.0, rz: -0.12, re: -0.6, lx: 0.1, lz: 0.35, le: -1.0, ...LEGS.wide }, { tx: -0.08, ty: 0.2, rx: -1.05, ry: 0.2, rz: -0.05, re: -0.7, lx: 0.1, lz: 0.4, le: -1.0, ...LEGS.rearL, pz: -5 }, { launch: { kind: 'orb', from: 'handR', seconds: 0.32, arc: 20 } }),
      salvo: move('heavy', { hx: 0.12, tx: 0.2, nx: -0.25, rx: -0.2, rz: -0.45, re: -0.9, lx: -0.2, lz: 0.45, le: -0.9, ...LEGS.crouch, py: -2 }, { hx: -0.04, tx: -0.12, nx: 0, rx: 0.05, rz: -0.5, re: -0.9, lx: 0.05, lz: 0.5, le: -0.9, ...LEGS.wide, pz: -5, py: -4 }, { sustain: true, launch: { kind: 'shell', from: 'torso', seconds: 0.5, arc: 120, off: [17, 34, -2], sides: true } }),
      // 불길을 뿜음: 갈래 수마다 팔이 향하는 곳이 다름 (한 갈래 = 두 팔을 앞으로, 둘 = 양옆으로, 셋 = 두 팔과 등, 넷 = 두 팔과 가슴·등). 뿜는 동안 반동으로 몸이 떨림
      flame: move('mid', { tx: -0.06, ty: -0.2, rx: -0.4, rz: -0.35, re: -1.5, lx: -0.4, lz: 0.35, le: -1.5, ...LEGS.rearL }, { hx: 0.08, tx: 0.2, ty: 0, nx: -0.15, rx: -1.35, rz: -0.12, re: -0.12, lx: -1.35, lz: 0.12, le: -0.12, ...LEGS.wide, pz: -4 }, { sustain: true, nozzles: [{ from: 'handR', off: [0, -18, 0], at: 0 }, { from: 'handL', off: [0, -16, 4], at: 0 }] }),
      flame_two: move('mid', { tx: 0.24, nx: -0.2, rx: -1.0, ry: 0.5, rz: 0, re: -1.7, lx: -1.0, ly: -0.5, lz: 0, le: -1.7, ...LEGS.crouch }, { hx: 0.04, tx: 0.1, nx: -0.12, rx: -1.45, ry: -1.5, rz: 0, re: -0.08, lx: -1.45, ly: 1.5, lz: 0, le: -0.08, ...LEGS.wide, py: -4 }, { sustain: true, turn: Math.PI / 2, nozzles: SIDE_NOZZLES }),
      flame_three: move('mid', { tx: 0.34, nx: -0.3, rx: -0.5, ry: 0.2, rz: -0.3, re: -1.8, lx: -0.5, ly: -0.2, lz: 0.3, le: -1.8, ...LEGS.crouch }, { hx: 0.14, tx: 0.3, nx: -0.32, rx: -1.45, ry: -1.0, rz: 0, re: -0.08, lx: -1.45, ly: 1.0, lz: 0, le: -0.08, ...LEGS.wide, py: -5 }, { sustain: true, turn: Math.PI, nozzles: [{ from: 'handR', off: [0, -18, 0], at: Math.PI / 3 }, { from: 'handL', off: [0, -16, 4], at: -Math.PI / 3 }, BACK_NOZZLE] }),
      flame_four: move('mid', { tx: 0.4, nx: -0.35, rx: -0.9, ry: 0.8, rz: 0, re: -1.6, lx: -0.9, ly: -0.8, lz: 0, le: -1.6, ...LEGS.crouch }, { hx: -0.04, tx: -0.08, nx: -0.05, rx: -1.45, ry: -1.5, rz: 0, re: -0.08, lx: -1.45, ly: 1.5, lz: 0, le: -0.08, ...LEGS.wide, py: -6 }, { sustain: true, nozzles: [...SIDE_NOZZLES, { from: 'torso', off: [0, 9, 16], at: 0 }, BACK_NOZZLE] }),
      // 몸을 낮추고 어깨로 들이받음
      charge: move('mid', { hx: 0.2, tx: 0.34, ty: 0.2, nx: -0.45, rx: 0.3, rz: -0.3, re: -1.4, lx: 0.3, lz: 0.3, le: -1.4, ...LEGS.crouch, pz: -6 }, { hx: 0.34, tx: 0.42, ty: 0.35, nx: -0.6, rx: 0.5, rz: -0.35, re: -1.2, lx: 0.5, lz: 0.35, le: -1.2, ...LEGS.lungeL }),
    },
    by: { field: ['salvo', 'cannon'], channel: ['flame', 'flame_two', 'flame_three', 'flame_four'], dash: ['charge'], wall: ['salvo'] },
    glow: '#ffb45c',
  },

  // 글리치 퀸: 느긋한 손놀림. 당기기와 밀기가 몸짓으로 구별됨
  queen: {
    moves: {
      pull: move('mid', { tx: 0.14, ty: 0.35, ny: -0.3, rx: -1.5, ry: 0.15, rz: -0.1, re: -0.1, lx: -0.3, lz: 0.6, le: -1.2, pz: 5 }, { tx: -0.18, ty: -0.3, nx: 0.12, ny: 0.25, rx: -0.75, ry: -0.35, rz: -0.35, re: -2.0, lx: -0.2, lz: 0.75, le: -1.0, pz: -6 }, { sustain: true }),
      push: move('mid', { tx: -0.06, ty: -0.45, ny: 0.4, rx: -0.85, ry: 0.1, rz: -0.2, re: -2.0, lx: -0.8, ly: -0.3, lz: 0.4, le: -1.4, pz: -5 }, { tx: 0.16, ty: 0.4, ny: -0.35, rx: -1.5, ry: 0.1, rz: -0.05, re: -0.05, lx: 0.4, ly: 0, lz: 0.8, le: -0.5, pz: 6 }, { launch: { kind: 'blade', from: 'handR', seconds: 0.32, arc: 16 } }),
      // 손목만 까딱
      flick: move('light', { ty: 0.25, ny: -0.2, rx: -1.0, ry: 0.55, rz: -0.05, re: -1.7 }, { ty: -0.25, ny: 0.2, rx: -1.15, ry: -0.55, rz: -0.3, re: -0.55, pz: 2 }, { launch: { kind: 'blade', from: 'handR', seconds: 0.32, arc: 16 } }),
      // 두 팔로 감싸듯 모음 / 활짝 놓아 줌
      gather: move('mid', { tx: -0.1, nx: 0.15, rx: -0.95, ry: -0.75, rz: -0.6, re: -0.3, lx: -0.95, ly: 0.75, lz: 0.6, le: -0.3, py: 3 }, { tx: 0.28, nx: 0, rx: -1.05, ry: 0.75, rz: 0, re: -1.25, lx: -1.05, ly: -0.75, lz: 0, le: -1.25, py: -3 }, { launch: { kind: 'blade', from: 'handR', seconds: 0.32, arc: 16 } }),
      release: move('mid', { tx: 0.24, nx: 0.1, ty: 0.2, rx: -1.0, ry: 0.8, rz: 0, re: -1.5, lx: -1.0, ly: -0.8, lz: 0, le: -1.5, py: -4 }, { tx: -0.16, nx: 0.2, ty: 0, rx: -0.9, ry: -0.6, rz: -0.75, re: -0.2, lx: -0.9, ly: 0.6, lz: 0.75, le: -0.2, py: 5 }, { launch: { kind: 'blade', from: 'handR', seconds: 0.32, arc: 16 } }),
    },
    by: { force: ['pull'], repel: ['push', 'release'], burst: ['release'], field: ['gather', 'flick', 'push', 'release'] },
    glow: '#ff8be0',
  },

  // 네온 쇼군: 대태도 한 자루로 다섯 가지 검로. 머리 위에서 내려 베는 것은 대지 가르기뿐.
  // 검객이라 쏘아 보내는 것이 없음: 예고선마다 분신이 달려 나가며 베거나 칼 분신이 내려침 (summon blade)
  shogun: {
    moves: {
      cleave: move('mid', { hy: -0.2, tx: -0.14, ty: -0.2, nx: 0.05, rx: -2.7, ry: 0.1, rz: -0.1, re: -0.8, lx: -2.5, ly: -0.3, lz: 0, le: -0.9, bx: -0.2, by: 0, ...LEGS.rearL }, { hx: 0.24, hy: 0.1, tx: 0.56, ty: 0.15, nx: -0.6, rx: -1.0, ry: 0.2, rz: 0.05, re: -0.05, lx: -1.05, ly: -0.5, lz: 0, le: -0.3, bx: 1.15, by: 0, ...LEGS.lungeR, py: -4 }),
      // 왼 허리에 칼을 모았다가 오른쪽으로 뽑아 벰
      draw: move('light', { hx: 0.18, hy: 0.5, tx: 0.42, ty: 0.65, nx: -0.35, ny: -0.95, rx: -0.75, ry: 1.15, rz: 0, re: -1.15, lx: -0.55, ly: -0.45, lz: 0.2, le: -1.35, bx: 2.9, by: -0.5, ...LEGS.crouch, pz: -4 }, { hx: 0.14, hy: -0.45, tx: 0.2, ty: -0.75, nx: -0.2, ny: 0.95, rx: -1.35, ry: -1.2, rz: -0.1, re: -0.05, lx: 0.25, ly: 0, lz: 0.55, le: -0.9, bx: 1.5, by: -0.5, ...LEGS.lungeR }),
      // 오른쪽 뒤로 감았다가 크게 휩쓸어 벰
      sweep: move('mid', { hy: -0.4, tx: 0.24, ty: -0.85, ny: 0.95, rx: -0.95, ry: -1.4, rz: -0.1, re: -0.55, lx: -1.15, ly: -0.55, le: -0.9, bx: 1.3, by: -0.5, ...LEGS.rearL }, { hx: 0.2, hy: 0.4, tx: 0.36, ty: 0.75, nx: -0.4, ny: -0.9, rx: -1.25, ry: 0.85, rz: 0, re: -0.05, lx: 0.6, lz: 0.8, le: -0.5, bx: 1.5, by: 0.4, ...LEGS.lungeL }),
      // 칼을 어깨 옆에 눕혀 겨눴다가 찌르며 내달림
      thrust: move('light', { hx: 0.12, hy: -0.55, tx: 0.2, ty: -0.5, ny: 0.95, nx: -0.2, rx: -0.6, ry: -0.9, rz: -0.4, re: -1.95, lx: -1.4, ly: -0.35, lz: 0, le: -0.35, bx: 2.5, by: 0.25, ...LEGS.crouch, pz: -5 }, { hx: 0.3, hy: 0.3, tx: 0.3, ty: 0.6, ny: -0.8, nx: -0.45, rx: -1.5, ry: 0.1, rz: 0, re: -0.05, lx: 0.7, lz: 0.6, le: -0.6, bx: 1.55, by: 0, ...LEGS.lungeR, pz: 8 }),
      // 칼을 얼굴 앞에 세웠다가 한 번에 털어 냄 (떨어진 자리에 검로가 그어짐)
      focus: move('mid', { hx: 0.02, hy: -0.15, tx: 0.04, nx: 0.05, rx: -1.15, ry: 0.4, rz: 0, re: -1.2, lx: -1.15, ly: -0.55, lz: 0, le: -1.25, bx: 0.55, by: 0, ...LEGS.tall }, { hx: 0.12, hy: -0.35, tx: 0.2, ty: -0.45, ny: 0.7, nx: -0.15, rx: -0.45, ry: -0.7, rz: -0.55, re: -0.1, lx: -1.0, ly: -0.5, lz: 0.1, le: -1.5, bx: 1.6, by: -0.3, ...LEGS.wide, py: -2 }),
    },
    by: { shot: ['draw', 'cleave'], dash: ['thrust'], cut: ['focus', 'sweep', 'draw'], radial: ['sweep', 'focus'] },
    glow: '#7fe9ff',
    summon: 'blade',
  },

  // 베이스 드로퍼: 박자를 몸으로 침. 잽, 양 주먹, 발구르기, 손뼉, 턴테이블
  bass: {
    moves: {
      double: move('mid', { tx: 0.02, rx: 0.5, rz: -0.5, re: -1.75, lx: 0.5, lz: 0.5, le: -1.75, ...LEGS.rearL }, { tx: 0.34, nx: -0.35, rx: -1.45, rz: 0.05, re: -0.05, lx: -1.45, lz: -0.05, le: -0.05, ...LEGS.lungeL }),
      jab: move('light', { ty: -0.6, ny: 0.5, tx: 0.1, rx: 0.4, rz: -0.45, re: -1.85, lx: -1.0, lz: 0.2, le: -1.3, ...LEGS.rearL }, { ty: 0.6, ny: -0.5, tx: 0.24, nx: -0.25, rx: -1.5, ry: 0.1, rz: 0, re: -0.05, lx: -0.2, lz: 0.5, le: -1.8, ...LEGS.lungeR, pz: 4 }),
      stomp: move('mid', { hx: -0.04, tx: 0.04, tz: 0.14, rx: -0.5, rz: -0.75, re: -1.1, lx: -0.5, lz: 0.75, le: -1.1, ...LEGS.lift }, { hx: 0.16, tx: 0.36, tz: -0.06, nx: -0.4, rx: 0.1, rz: -0.55, re: -0.9, lx: 0.1, lz: 0.55, le: -0.9, ...LEGS.stamp }),
      clap: move('light', { tx: -0.06, rx: -1.2, ry: -0.95, rz: -0.3, re: -0.4, lx: -1.2, ly: 0.95, lz: 0.3, le: -0.4, ...LEGS.wide }, { tx: 0.24, nx: -0.2, rx: -1.35, ry: 0.42, rz: 0, re: -0.35, lx: -1.35, ly: -0.42, lz: 0, le: -0.35, ...LEGS.crouch, py: -2 }),
      // 한 손은 헤드폰, 한 손은 판을 밀고 당김
      scratch: move('light', { ty: -0.25, tz: 0.12, ny: 0.2, rx: -0.95, ry: -0.35, rz: -0.2, re: -0.9, lx: -1.5, ly: 0.35, lz: 0.75, le: -2.2, ...LEGS.wide }, { tx: 0.12, ty: 0.3, tz: -0.06, ny: -0.25, rx: -1.15, ry: 0.55, rz: 0, re: -0.55, lx: -1.5, ly: 0.35, lz: 0.75, le: -2.2, ...LEGS.crouch, py: -1 }, { sustain: true }),
    },
    by: { fan: ['jab', 'double', 'clap'], radial: ['double', 'clap', 'stomp'], burst: ['stomp', 'clap'], channel: ['scratch'] },
    glow: '#7dff9f',
  },

  // 아이기스: form 0 = 방패가 사방으로 터짐, 1 = 방패가 앞으로 모여 포구가 됨, 2 = 방패가 둘레를 빠르게 돎
  aegis: {
    moves: {
      burst: move('mid', { hx: -0.1, py: 6 }, { hx: 0.12, py: -6 }),
      lens: move('mid', { hx: 0.06, pz: 5 }, { hx: -0.14, pz: -9 }, { form: 1, launch: { kind: 'bolt', from: 'torso', seconds: 0.22, arc: 0 } }),
      whirl: move('mid', { hx: 0.04, ty: -0.25, py: 3 }, { hx: 0.02, ty: 0.25, py: 0 }, { form: 2, sustain: true, launch: { kind: 'orb', from: 'torso', seconds: 0.4, arc: 60, off: [24, 10, 0], sides: true } }),
      ram: move('mid', { hx: -0.24, pz: -10 }, { hx: 0.34, pz: 10 }, { form: 1 }),
    },
    by: { burst: ['burst'], force: ['burst'], repel: ['burst'], field: ['whirl', 'lens'], shot: ['lens'], cut: ['lens', 'whirl'], fan: ['lens'], radial: ['whirl'], channel: ['whirl'], call: ['whirl'], dash: ['ram'] },
    glow: '#8fd8ff',
  },
  // 케르베로스: form 0 = 세 머리가 함께 묾, 1 = 한 머리씩 차례로, 2 = 고개를 젖혀 울부짖음
  cerberus: {
    moves: {
      bite: move('mid', { hx: -0.16, nx: -0.45, pz: -6 }, { hx: 0.22, nx: -0.12, pz: 9 }),
      snap: move('light', { hx: -0.06, ty: -0.2, nx: -0.4 }, { hx: 0.1, ty: 0.2, nx: -0.2, pz: 4 }, { form: 1 }),
      howl: move('heavy', { hx: 0.16, nx: -0.05, py: -6 }, { hx: -0.16, nx: -0.85, py: 5 }, { form: 2, sustain: true }),
      // 한 머리씩 앞으로 뱉어 냄
      spit: move('light', { hx: -0.1, nx: -0.7, pz: -5 }, { hx: 0.14, nx: 0.05, pz: 6 }, { form: 1, launch: { kind: 'orb', from: 'head', seconds: 0.4, arc: 46, off: [0, 2, 12] } }),
    },
    by: { fan: ['snap', 'howl'], radial: ['howl'], channel: ['howl'], force: ['howl'], repel: ['howl'], burst: ['bite', 'howl'], field: ['spit'], shot: ['bite'], cut: ['spit'], call: ['howl'], dash: ['bite'] },
    glow: '#c79bff',
  },
  node: { moves: { lock: move('light', { hx: -0.2 }, { hx: 0.25, pz: -3 }, { launch: { kind: 'bolt', from: 'torso', seconds: 0.18, arc: 0 } }) }, by: { field: ['lock'] }, glow: '#7fd8ff' },
};

/** 공격 id를 고른 순번으로 (같은 공격은 늘 같은 동작) */
const hash = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** 그 공격에 쓸 수 있는 동작 이름들 */
export const movesOf = (kind: ModelId, attack: EnemyAttackDef): readonly string[] => MOVES[kind]?.by[moveKeyOf(attack)] ?? Object.keys(MOVES[kind]?.moves ?? {}).slice(0, 1);
/** 공격의 동작. beat = 한 공격 안의 몇 번째 휘두름 */
export function moveFor(kind: ModelId, attack: EnemyAttackDef, chosen: Record<string, string>, beat = 0): AttackMove | null {
  const set = MOVES[kind];
  if (!set) return null;
  const list = movesOf(kind, attack);
  let name = chosen[attack.id] ?? list[hash(attack.id) % list.length]!;
  for (let i = 0; i < beat; i++) name = set.moves[name]?.next ?? name;
  return set.moves[name] ?? null;
}

/** 진행 중인 휘두름: 몸이 움직이기 시작한 때, 첫 판정, 마지막까지 버티는 때, 끊긴 때 */
export interface Action {
  move: AttackMove;
  from: number;
  first: number;
  last: number;
  cut: number | null;
  /** 이 휘두름이 맞추는 예고들과 그 공격 (없으면 시험용) */
  beat?: Beat;
}
/** 자세에 얹는 정도: 모음 g, 침 r, 전체 k(끝나면 0) */
export interface ActionWeights {
  g: number;
  r: number;
  k: number;
}
const smooth = (x: number): number => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};
/** 예고 시간 중 모으는 데 쓰는 최대 비율, 치기 직전 더 당기는 시간과 정도, 끊겼을 때 풀리는 시간 */
const GATHER = { share: 0.8, reach: 0.84, coil: 0.16, extra: 0.12, abort: 0.3 };
/** 판정 뒤 한 발마다 되받는 정도와 시간 */
const PULSE = { amount: 0.16, seconds: 0.28 };
/** 판정 순간보다 이만큼(치는 시간의 비율) 먼저 치기 시작함 */
const LEAD = 0.85;

/** 모으기(천천히 → 끝까지 조금씩 더) → 치기(빨라지며) → 되밀림 → 풀기 */
export function actionWeights(a: Action, t: number, hits: number): ActionWeights | null {
  const { gather, swing, hold, recover } = TEMPO[a.move.tempo];
  const release = Math.max(a.from + 0.06, a.first - swing * LEAD);
  const span = Math.min((release - a.from) * GATHER.share, gather);
  const since = t - a.from;
  const creep = Math.max(0.05, release - a.from - span);
  const g = GATHER.reach * smooth(since / Math.max(0.05, span)) + (1 - GATHER.reach) * Math.max(0, Math.min(1, (since - span) / creep)) + GATHER.extra * smooth((t - release + GATHER.coil) / GATHER.coil);
  const q = Math.max(0, Math.min(1, (t - release) / swing));
  // 친 직후 조금 지나쳤다가 제자리로
  const after = t - release - swing;
  const over = after > 0 ? 0.1 * Math.exp(-after * 9) : 0;
  // 촘촘히 이어 쏘는 동안에도 친 자세를 유지하며 한 발마다 되받음
  const keep = a.move.sustain || (a.beat?.strikes.length ?? 1) > 1;
  const r = q * q * (1.6 - 0.6 * q) + over - (keep && after > 0 ? PULSE.amount * Math.max(0, 1 - hits / PULSE.seconds) : 0);
  const end = (keep ? a.last : a.first) + hold;
  const k = a.cut !== null ? 1 - smooth((t - a.cut) / GATHER.abort) : 1 - smooth((t - end) / recover);
  return k <= 0 ? null : { g, r, k };
}
