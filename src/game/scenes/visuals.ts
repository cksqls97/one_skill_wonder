import manifestRaw from '../../../public/assets/sprites/manifest.json';
import visualsRaw from '../../../data/visuals.json';
import { enemyTypes, type SandboxConfig } from '../sim/config';
import type { ModelId } from '../render3d/models';
import { fx3dDef, PATTERNS, type Fx3dConfig } from '../render3d/vfx';

/**
 * 화면 설정 (data/visuals.json)과 스프라이트 목록 (public/assets/sprites/manifest.json, tools/art/process.mjs가 생성).
 * Phaser를 import하지 않아 테스트에서 검증할 수 있습니다.
 */

export interface SheetMeta {
  file: string;
  kind: 'character' | 'effect' | 'icon' | 'tiles' | 'ui' | 'prop';
  frameWidth: number;
  frameHeight: number;
  frames: number;
  /** 캐릭터 시트 안의 동작 구간 [첫 프레임, 마지막 프레임] */
  anims?: Record<string, [number, number]>;
  /** 캐릭터 발 위치 (프레임 높이 대비) */
  originY?: number;
  /** 그림 밀도: 게임 좌표 1칸에 도트 몇 개 (없으면 1). 화면은 1/밀도 크기로 그림 */
  density?: number;
  /** 반복 이펙트의 초당 프레임 (pixelfx 시트: 예전 그림의 한 바퀴 시간에 맞춤, 없으면 visuals.json fxFps) */
  fps?: number;
}
export type Manifest = Record<string, SheetMeta>;

export interface FxDef {
  sheet: string;
  /** once: 연출 진행도(t)에 맞춰 한 번, loop: 경과 시간(age)으로 반복 */
  mode: 'once' | 'loop';
  /** 도형 크기 대비 스프라이트 크기 */
  scale: number;
  /** 스프라이트 그림 자체의 기울기 보정(도) */
  rotationDeg?: number;
  /** ground: 캐릭터 아래(바닥에 깔리는 범위 효과), 없으면 캐릭터 위 */
  layer?: 'ground';
  /** 불투명도 (0~1). 한 번 재생하는 연출은 끝부분에서 서서히 사라짐 */
  alpha: number;
  /** 합성 방식 (없으면 render.fxBlend). add: 빛처럼 더해짐(어두운 외곽선은 사라짐), normal: 그림 그대로 */
  blend?: 'add' | 'normal';
  /** 선(line) 모양일 때 길이 방향 대비 두께 배율 (0~1, 없으면 1 = 그림 비율 그대로). 작을수록 가늘고 날카로운 선 */
  thickness?: number;
  /** 부채꼴 공격에 맞출 때 폭 비율 (0~1, 기본 1): 호의 끝이 안쪽에 있는 그림이 부채꼴 옆으로 넘쳐 안전한 칸을 덮지 않게 */
  coneAcross?: number;
  /** 이 그림을 동시에 그리는 효과 수 상한 (없으면 제한 없음). 넘는 효과는 처음부터 그리지 않음: 아주 빠른 연사에서 같은 그림이 겹쳐 깜빡이는 것을 막음 (2026-12-13) */
  maxActive?: number;
}

/**
 * 캐릭터 시전 연출 (화면 전용, 판정 없음). 스킬을 쓸 때마다 캐릭터에 그림.
 * shape: circle = 캐릭터 중심, cone = 공격 방향 앞쪽. duration: 초 또는 'cast'(그 시전의 시전 시간 동안).
 * follow: 캐릭터를 따라다님(아니면 시전한 자리에 고정). lift: 몸 높이의 절반 × 이 비율만큼 위로 (0 = 발밑 바닥)
 */
export interface CastFxDef {
  fx: string;
  shape: 'circle' | 'cone';
  radius: number;
  duration: number | 'cast';
  follow: boolean;
  lift: number;
  /** circle일 때 그림을 공격 방향으로 돌림 (오른쪽을 향한 그림) */
  rotate?: boolean;
}

/**
 * 궁극기 화면 연출 (타이밍은 data/ultimates.json windup·duration). 시전하면 월드를 어둡게(dim, 이펙트는 밝게 남음)하고
 * 이름 배너를 띄움 → 연타 동안 약하게 흔들림 → 마무리 순간 섬광, 큰 흔들림, 순간 정지(hitstop: 시간을 scale배로 ms 동안)
 */
export interface UltimateShowConfig {
  dim: { color: string; alpha: number; fade: number; hold: number };
  shake: { hit: number; finish: number; finishMs: number };
  /** 마무리 섬광: alpha = 처음 진하기 (1이면 화면이 하얗게 덮임) */
  flash: { color: string; ms: number; alpha: number };
  hitstop: { scale: number; ms: number };
  /** 시전 시간 동안 캐릭터 동작 반복 횟수 */
  motionRepeat: number;
  banner: { y: number; fontSize: number; subFontSize: number; slidePx: number; inMs: number; holdMs: number; outMs: number; color: string; subColor: string };
  /** 타격감 단계 (sim이 emitImpact로 보냄: hit = 패턴 궁극기 추가 타격, finish = 패턴 궁극기 마무리). 흔들림 세기·길이(ms), 순간 정지(ms) */
  impacts: Record<string, { shake: number; ms: number; hitstopMs: number }>;
  /** 캐릭터 잔상 (궁극기 질주·버프 동안): interval초마다 지금 캐릭터 그림을 tints[궁극기 ID] 색으로 남기고 life초 동안 사라짐 */
  ghost: { interval: number; life: number; alpha: number; tints: Record<string, string> };
  /** 궁극기 버프 동안 바꿔 그릴 이펙트 키: 궁극기 ID → { 원래 키 → 바꿀 키 } (평타 휘두르기·타격을 궁극기 그림으로) */
  buffFx: Record<string, Record<string, string>>;
  /** 궁극기 시간 정지 동안 월드 흑백 정도 (0~1) */
  timeStop: { grayscale: number };
  /** 궁극기 버프 동안 캐릭터 머리 위 연격 수 (쌓일 때마다 popScale배로 튀었다 돌아옴). labels: 궁극기 ID → 이름 */
  buffCounter: { fontSize: number; offsetY: number; popScale: number; popMs: number; color: string; labels: Record<string, string> };
}

/** 발도 자세 게이지 (캐릭터 머리 위 bodyHeight + offsetY): 모으는 중 color, 다 모으면 fullColor로 깜빡임(blinkSpeed 라디안/초) */
export interface StanceGaugeConfig {
  width: number;
  height: number;
  offsetY: number;
  color: string;
  fullColor: string;
  backColor: string;
  blinkSpeed: number;
}

/**
 * a 세팅 손 조작 신호 (바닥에 은은하게, 빛처럼 더해 그림). 색은 스킬마다(세팅 색).
 * 띠(거리 집중·날끝): 몸 가장자리 기준 범위를 판정과 같은 원으로. 범위 밖이면 alpha, 안이면 insideAlpha로 밝아지며 pulseSpeed(라디안/초)로 pulseAmount만큼 일렁임.
 *   안쪽은 bodyAlpha배로 옅게 채우고 가장자리는 feather px에 걸쳐 부드럽게.
 * 결정타: 대상 몸 가장자리 + approachGoal에 판정선, 그 둘레에 성공 구간 띠(누르면 성공하는 동안 고리가 지나가는 범위)를 고정해 그리고,
 * 고리가 판정선 + approachRadius에서 좁혀 들어와 결정타 순간 판정선에 닿음. 성공 구간 안이면 밝게, 판정 뒤 성공은 successColor·실패는 missColor
 */
export interface MechanicCueConfig {
  colors: Record<string, string>;
  alpha: number;
  insideAlpha: number;
  bodyAlpha: number;
  feather: number;
  pulseSpeed: number;
  pulseAmount: number;
  approachRadius: number;
  approachGoal: number;
  /** 반전 베기 화살표: 꺾쇠 수, 꺾쇠 크기, 간격, 지금 누르면 성공일 때 진하기 배율 */
  reversalArrows: number;
  reversalSize: number;
  reversalSpacing: number;
  reversalBoost: number;
  successColor: string;
  missColor: string;
  /** 캐릭터 둘레 띠(날끝)는 회오리 이펙트에 묻히지 않게 이 배율만큼 진하게 (1 넘으면 잘림) */
  playerBandBoost: number;
}

/**
 * 피해 숫자 (던파식 개별 / 합계).
 * 개별: 타격마다 (글자 크기 × individualScale) individualMs 동안 individualRise만큼 떠오르며 사라짐 (궁극기 강조는 크게).
 * 합계: 시전 1회(잔상·잔영 재시전 포함)의 피해를 더해, 그 시전 피해가 totalGap초 동안 더 들어오지 않으면 대상 머리 위(몸 높이 + totalOffsetY)에
 * 일반 피해 숫자처럼 크게 띄움 (totalPopScale배로 튀었다가 totalMs 동안 totalRise만큼 떠오르며 사라짐). 타격이 totalMinHits번 미만이면 띄우지 않음.
 * 궁극기는 한 번의 모든 피해를 더해 ultimateGap초 동안 더 들어오지 않으면(지속형까지 다 끝난 뒤) ultimateTotalScale배 크기로.
 * 모든 피해 숫자는 블룸 없는 전용 카메라로 이펙트 위에 그림.
 * 손 조작 보너스를 받은 타격·시전은 bonusColor
 */
export interface DamageNumbersConfig {
  individualScale: number;
  individualMs: number;
  individualRise: number;
  individualAlpha: number;
  totalGap: number;
  /** 시전 효과가 끝나지 않아도 마지막 피해에서 이만큼(초) 지나면 합계를 띄움 */
  totalMaxWait: number;
  /** 같은 대상에 새 합계가 뜨면 이전 합계가 이 시간(ms) 동안 그 자리에서 사라짐 */
  totalPushMs: number;
  ultimateGap: number;
  ultimateTotalScale: number;
  totalMinHits: number;
  /** 연타 합계(쿨타임 없는 스킬을 이어 쓰는 동안 누적해 떠 있는 합계)가 커질 때 튀는 배율과 시간(ms) */
  chainBumpScale: number;
  chainBumpMs: number;
  totalFontSize: number;
  totalColor: string;
  /** 궁극기 합계 색 */
  ultimateTotalColor: string;
  totalMs: number;
  totalRise: number;
  totalPopScale: number;
  totalPopMs: number;
  totalOffsetY: number;
  /** 합계 앞에 붙일 글 (빈 문자열이면 숫자만) */
  totalLabel: string;
  /** 합계가 화면 가장자리·HUD와 띄우는 최소 간격 (화면 단위 px) */
  totalScreenPad: number;
  /** HUD 글자 위에 놓인 정예 이름표의 진하기 (HUD가 읽히게 흐리게) */
  underHudAlpha: number;
  bonusColor: string;
  /** 피해 숫자 단위 기본값 (화면에서 키로 바꾸면 브라우저에 저장된 선택이 우선): full = 1,234,567 / short = 1.23M */
  format: DamageFormat;
}

/** 피해 숫자 단위: full = 쉼표 숫자 전체, short = K·M·B·T 단위 (유효숫자 3자리) */
/** 숫자 표기 (2026-12-16, 옵션 창에서 고름): standard K·M·B·T·Qa…, scientific 1.23e9, engineering 지수가 3의 배수(1.23e9, 12.3e9, 123e9) */
export type DamageFormat = 'standard' | 'scientific' | 'engineering';
export const DAMAGE_FORMATS: readonly DamageFormat[] = ['standard', 'scientific', 'engineering'];
/** 과학·공학 표기는 이 값부터 (그 아래는 쉼표 숫자 그대로) */
const EXPONENT_FROM = 1e6;
const SHORT_UNITS = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'] as const;

/** 피해·DPS 숫자를 고른 단위로 (게임의 모든 피해 표시가 이 함수 하나를 씀) */
export function formatDamage(n: number, format: DamageFormat): string {
  const v = Math.round(n);
  if (Math.abs(v) < 1000) return v.toLocaleString('en-US');
  if (format !== 'standard') {
    if (Math.abs(v) < EXPONENT_FROM) return v.toLocaleString('en-US');
    let exp = Math.floor(Math.log10(Math.abs(v)));
    if (format === 'scientific') {
      // 반올림으로 10.00이 되면 지수를 올림 (9.999e6 → 1.00e7)
      if (Math.abs(Number((v / 10 ** exp).toFixed(2))) >= 10) exp += 1;
      return `${(v / 10 ** exp).toFixed(2)}e${exp}`;
    }
    exp -= exp % 3;
    const sig = (y: number) => (Math.abs(y) < 10 ? 2 : Math.abs(y) < 100 ? 1 : 0);
    let m = v / 10 ** exp;
    if (Math.abs(Number(m.toFixed(sig(m)))) >= 1000) {
      exp += 3;
      m = v / 10 ** exp;
    }
    return `${m.toFixed(sig(m))}e${exp}`;
  }
  // 단위(Dc = 10^33)를 넘으면 과학 표기 (1.23e36)
  if (Math.abs(v) >= 1000 ** SHORT_UNITS.length) {
    const exp = Math.floor(Math.log10(Math.abs(v)));
    return `${(v / 10 ** exp).toFixed(2)}e${exp}`;
  }
  let unit = Math.min(SHORT_UNITS.length - 1, Math.floor(Math.log10(Math.abs(v)) / 3));
  let x = v / 1000 ** unit;
  // 반올림으로 1000이 되면 다음 단위로 (999.95K → 1.00M)
  const digits = (y: number) => (Math.abs(y) < 10 ? 2 : Math.abs(y) < 100 ? 1 : 0);
  if (Math.abs(Number(x.toFixed(digits(x)))) >= 1000 && unit < SHORT_UNITS.length - 1) {
    unit += 1;
    x = v / 1000 ** unit;
  }
  return `${x.toFixed(digits(x))}${SHORT_UNITS[unit]}`;
}

/** 빛 웅덩이: 바닥에 더해지는 부드러운 색 빛 */
export interface LightDef {
  x: number;
  y: number;
  radius: number;
  color: string;
  alpha: number;
}

/** 월드 화면 후처리 (월드 카메라에만, HUD 글자는 영향 없음) */
export interface RenderConfig {
  /** 밝은 부분(threshold 이상)만 번지게 더함. Phaser.Actions.AddEffectBloom 설정 */
  bloom: { threshold: number; blurRadius: number; blurSteps: number; blurQuality: number; amount: number };
  /** 화면 가장자리 어둡게 (radius·strength는 0~1) */
  vignette: { radius: number; strength: number; color: string };
  fxBlend: 'add' | 'normal';
}

/** 경기장 주변 환경. 좌표는 경기장 기준(px), 판정에는 영향 없음(그리기만) */
export interface EnvironmentConfig {
  /** 경기장 밖 바닥을 어둡게 덮음 */
  outsideShade: { color: string; alpha: number };
  /** 경기장 위쪽 가장자리를 따라 늘어선 건물 벽 (시트를 무작위로 이어 붙임). aboveColor: 벽 위쪽(건물 너머)을 채우는 색 */
  wall: { sheets: string[]; seed: number; aboveColor: string };
  /** 소품: 아래 가운데가 (x, y). light가 있으면 그 자리 바닥에 빛 웅덩이 (lightY: 소품 기준 위치에서 빛 중심까지 y) */
  props: { sheet: string; x: number; y: number; flip?: boolean; light?: Omit<LightDef, 'x' | 'y'> & { lightY?: number } }[];
  /** 경기장 안 바닥 장식 (시트의 프레임 중 무작위, 가장자리에서 margin 안쪽) */
  decals: { sheet: string; count: number; seed: number; margin: number; alpha: number; scale: number; frames: number[] };
  /** 소품과 상관없는 빛 웅덩이 */
  lights: LightDef[];
  /** 빛 웅덩이 그림 해상도 (px, 코드로 만드는 원형 그라데이션) */
  lightTextureSize: number;
}

export interface EvolutionColor {
  name: string;
  primary: string;
  secondary: string;
}

/** V3 전투 무대 (three.js로 그리는 전투 화면, src/game/render3d) */
export interface Stage3dConfig {
  /** 카메라가 땅을 내려다보는 각 (도) */
  tiltDeg: number;
  /** 정면을 볼 때 몸을 카메라 쪽으로 기울이는 정도 */
  lean: number;
  background: string;
  /** 몸 높이를 셀 때 가슴 위로 더하는 머리 높이 */
  headHeight: number;
  modelScale: Record<ModelId, number>;
  /** 플레이어가 옆에 있을 때 몸을 카메라 쪽으로 덜 돌리는 정도 (모델마다, 없으면 0) */
  faceCamera: Partial<Record<ModelId, number>>;
  /** 공격 ID → 동작 이름 (render3d/attackMoves.ts MOVES). 없으면 공격의 성격으로 고름 */
  attackMoves: Record<string, string>;
  /** 적 종류 → 모델. 목록에 없으면 fallbackModel */
  enemyModels: Record<string, ModelId>;
  fallbackModel: ModelId;
  /** 플레이어 발밑 고리 반지름 */
  selfRing: number;
  scarf: { color: string; segments: number; width: number }[];
  /** 스킬을 쓰는 순간 둘레를 비추는 빛 (fade: 초당 줄어드는 빠르기) */
  castLight: { color: string; intensity: number; radius: number; fade: number };
  /** 정예·보스 외곽선 (width: 보통 외곽선의 배수) */
  outline: { width: number; elite: string; bossWidth: number; boss: string };
  /** 적 종류 색(enemies.json tint)을 섞는 정도, 기절 색, 위장한 적의 진하기 */
  tintAmount: number;
  stunTint: string;
  cloakAlpha: number;
  fall: { seconds: number; lie: number; fade: number; max: number; push: number; bitColor: string };
  danger: { lingerColor: string; fade: number; track: { alpha: number; flash: number } };
  /** 스킬·공격 이펙트 (render3d/vfx.ts) */
  fx: Fx3dConfig;
  bloom: { threshold: number; strength: number };
  vignette: { radius: number; strength: number };
  quality: { samples: number; maxHeight: number; sparks: number; crowd: Record<ModelId, number> };
}

export interface VisualsConfig {
  stage3d: Stage3dConfig;
  /** 화면에 보이는 게임 좌표 범위 */
  view: { width: number; height: number };
  /** 최소 캔버스 해상도 배율: 캔버스는 화면에 맞는 가장 큰 크기(모니터 실제 픽셀)이되 view × pixelDensity보다 작아지지 않음 */
  pixelDensity: number;
  fxFps: number;
  /** bodyHeight: 플레이어 몸 높이(px, 발에서 머리까지). 플레이어 몸에 붙는 연출을 올리는 기준 */
  /** skillMotionRepeat: 시전 시간 동안 동작을 몇 번 반복할지 (없으면 1) */
  /**
   * faceMoveSkills: 시전 중 바라보는 방향을 따로 정하는 스킬 (사방을 베는 회전처럼 방향이 판정과 무관한 스킬).
   * 최근 faceHitWindow초 안에 맞은 적이 있으면 그중 가장 가까운 적, 없으면 이동 방향(멈춰 있으면 마지막 이동 방향)
   */
  player: {
    prefix: string;
    idleFps: number;
    runFps: number;
    /** 달리기 한 바퀴(두 걸음)에 나아가는 거리(px): 재생 속도를 이동 속도에 맞춤 */
    runCycleDistance: number;
    /** 구르기 동작 (시트가 없으면 dash) */
    dodgeMotion: string;
    /** 피격이상 동작(wakeup 시트): 쓰러지는 시간, 일어나는 동작 시간(초) */
    wakeFallTime: number;
    wakeRiseTime: number;
    bodyHeight: number;
    skillMotions: Record<string, string>;
    skillMotionRepeat?: Record<string, number>;
    faceMoveSkills?: string[];
    faceHitWindow?: number;
    /** 스스로 얻은 무적(구르기·기상기·좌표 귀환·궁극기) 동안의 색·비침, 구르는 동안 잔상 간격·짙기·수명(초) */
    evade: { color: string; tint: number; alpha: number; interval: number; ghostAlpha: number; ghostLife: number };
  };
  enemies: { walkFps: number; idleFps: number; sprites: Record<string, string>; attackSheets: Record<string, string> };
  /** 적의 위협 화면 (예고, 체력바, 맞음) */
  threat: {
    telegraphColor: string;
    fillAlpha: number;
    outlineAlpha: number;
    /** 추적 예고: 따라오는 동안 테두리 진하기, 고정된 뒤 테두리 두께(px), 고정 순간 밝은 채움 시간(초)·진하기 */
    /** 도는 공격(rotateDeg) 표시: 갈래마다 도는 쪽으로 화살표 호 (seconds초 동안 돌 각도, radiusRatio = 갈래 길이의 어디(긴 빔은 maxRadius px까지, 싸우는 거리에서 보이게), head = 화살촉 px). 색은 예고·위험 지대 색 그대로 */
    rotateCue: { alpha: number; width: number; radiusRatio: number; maxRadius: number; seconds: number; head: number };
    /** 보스가 빨리 옮길 때(급습 이동·돌진·재배치) 남기는 잔상 */
    bossTrail: { interval: number; life: number; alpha: number; color: string };
    trackLock: { trackingAlpha: number; lockedWidth: number; lockFlash: number; lockFlashAlpha: number };
    hpBarWidth: number;
    hpBarHeight: number;
    hpBarGap: number;
    hpColor: string;
    hpBackColor: string;
    hurtTint: string;
    /** 흡혈 회복 숫자 색, healInterval초마다 모아서 한 번 (1 미만이면 다음으로 넘김) */
    healColor: string;
    healInterval: number;
    /** 위험 지대(불길·지뢰·회전 빔·충격파): 채움 진하기·색(예고 색과 다르게), 공격 ID별 반복 그림(이펙트 키) */
    hazardAlpha: number;
    hazardColor: string;
    hazardFx: Record<string, string>;
    /** 안전지대(safe) 빈 원 색 */
    safeColor: string;
    /** 위장(cloak) 적이 멀 때 투명도 */
    cloakAlpha: number;
    /** 적 이펙트 이벤트 키(sim) → 이펙트 키(fx), 없으면 같은 키 */
    enemyFx: Record<string, string>;
    /**
     * 적 공격 판정 이펙트: 예고 자리에 실제 공격이 떨어짐. duration 이펙트 재생(초), flash 판정 범위가 flashSeconds초 동안 밝게 번쩍(flashColor, flashAlpha),
     * fx 모양별 이펙트 키(V.fx), byAttack 공격 ID별 이펙트 키(모양별보다 우선)
     */
    impact: {
      duration: number;
      flashColor: string;
      flashAlpha: number;
      flashSeconds: number;
      /** 잡몹 공격의 번쩍임 진하기 배율 (보스 공격보다 약하게, 무리가 동시에 쳐도 화면이 하얗게 덮이지 않게) */
      mobFlashScale: number;
      fx: Record<'circle' | 'ring' | 'cone' | 'line', string>;
      byAttack: Record<string, string>;
      /** 번쩍임: 범위 넓이가 이보다 크면 옅게 */
      flashAreaCap: number;
      /** 안전지대형(safe) 공격: 화면 안 위험한 곳에 흩뿌리는 그림(개수, 반지름)과 위험한 곳 전체 번쩍임 진하기 */
      safeFx: string;
      safeFxCount: number;
      safeFxRadius: number;
      safeFlashAlpha: number;
    };
  };
  shadow: { alpha: number; widthRatio: number; heightRatio: number };
  /** 눈 피로 줄이기: 이펙트 밀도 감쇠, 타격 이펙트·흰빛·피해 숫자 상한, 깜빡임 빠르기 */
  eyeComfort: { fxSoftCap: number; fxCoverCap: number; fxMinScale: number; hitFxMax: number; hitFxPerWindow: number; hitFxWindowMs: number; flashMax: number; damageNumbersPerSecond: number; blinkHz: number };
  /** HUD 틀을 선명한 도형으로 (스킬 슬롯·체력바) */
  crispUi: { slotFill: string; slotReady: string; slotCooldown: string; slotActive: string; slotEmpty: string; slotRadius: number; barFill: string; barBorder: string };
  /** 보스 체력바: 여러 줄(×N), 줄마다 색, 깎인 만큼 흰 잔상, 전체 막대에 단계 표시, 무력화 게이지 */
  bossBar: { width: number; height: number; lines: number; colors: string[]; trailColor: string; trailSpeed: number; totalHeight: number; totalColor: string; phaseMarkColor: string; groggyLabel: string; groggyBlinkHz: number };
  /** 타격감 (그림만): 맞은 적 순간 정지·흰 번쩍임·밀림, 공격 방향 불꽃 + 작은 충격파 */
  hitFeel: { hitstopMs: number; flashMs: number; flashEveryMs: number; flashAlpha: number; heavyRatio: number; knockback: number; heavyKnockback: number; sparkRadius: number; ringRadius: number; fxEveryMs: number; fxDuration: number; minScale: number; maxScale: number };
  /** 이펙트 키(sim 도형의 key) → 스프라이트 */
  fx: Record<string, FxDef>;
  /** 그리지 않을 이펙트 키 (다른 연출이 대신 보여줌) */
  hidden: string[];
  /** 스킬 ID → 캐릭터 시전 연출 */
  castFx: Record<string, CastFxDef>;
  /**
   * 세팅별 변형: 무기(스킬 + 방향)를 끼면 그 스킬의 이펙트 키를 다른 그림으로 (fx 값에 덮어씀).
   * 스킬 ID → 'a' | 'b' → 이펙트 키 → 바꿀 값(sheet 필수)
   */
  variants: Record<string, Partial<Record<'a' | 'b', Record<string, Partial<FxDef> & { sheet: string }>>>>;
  /** 진화 단계 색 (출정: 지금 형태의 진화 단계마다, 세팅 색 시트를 런타임에 색조만 바꿈. 설명은 data/visuals.json) */
  evolutionColors: {
    minSaturation: number;
    minLightness: number;
    splitShare: number;
    steps: EvolutionColor[];
    mutation: EvolutionColor;
  };
  /** 스킬 ID → 아이콘 시트: 기본, 그리고 그 스킬의 a/b 무기를 꼈을 때 (없으면 기본) */
  icons: Record<string, { base: string; a?: string; b?: string }>;
  /** 궁극기 ID → 아이콘 시트 */
  ultimateIcons: Record<string, string>;
  floor: { sheet: string; base: number[]; decals: number[]; decalChance: number; seed: number };
  render: RenderConfig;
  ultimate: UltimateShowConfig;
  stanceGauge: StanceGaugeConfig;
  mechanicCue: MechanicCueConfig;
  damageNumbers: DamageNumbersConfig;
  /** 이펙트 투명도 옵션: 불투명도 배율 단계 (0 초과 1 이하, 첫 값이 기본) */
  fxOpacity: { levels: number[] };
  /**
   * 보스 가시성: 보스 몸 상자를 가리는 이펙트는 가린 비율만큼 투명하게(다 가리면 투명도 × coverAlpha),
   * outlineKinds 적은 이펙트 위 층에 외곽 빛(outlineColor, 세기 outlineStrength, 두께 outlineDistance px, 품질 outlineQuality, 불투명도 outlineAlpha)
   */
  bossClarity: { coverAlpha: number; outlineKinds: string[]; outlineColor: string; outlineStrength: number; outlineDistance: number; outlineQuality: number; outlineAlpha: number };
  /**
   * 카메라 따라가기: 평소 followLerp, 돌진 중(과 끝난 뒤 dashHold초)에는 dashLerp로 느리게 따라가
   * 연달아 왕복하는 돌진에도 화면이 덜 흔들림 (0~1, 클수록 바로 따라감).
   * 보스 중심: 보스를 조준하고 있으면(자동 조준 '가장 강한 적') 캐릭터 대신 캐릭터 → 보스 사이 focusWeight 지점을 따라감
   * (캐릭터에서 가로 최대 focusMaxOffset, 세로 최대 focusMaxOffsetY px). 보스를 축으로 오가는 동작에도 화면이 거의 고정됨
   */
  camera: { followLerp: number; dashLerp: number; dashHold: number; focusWeight: number; focusMaxOffset: number; focusMaxOffsetY: number };
  environment: EnvironmentConfig;
  /** 자동 조준 대상 표시 (적 둘레 모서리 괄호). color: 보스 세팅 대상, clusterColor: 파밍 세팅 무리 */
  lockOn: { color: string; clusterColor: string; padding: number; cornerLength: number; lineWidth: number };
  /** cameraMargin: 카메라가 경기장 밖으로 더 볼 수 있는 여백(px, 벽 근처에서도 플레이어가 가운데에 가깝게) */
  arena: { cameraMargin: number; borderColor: string; borderWidth: number; borderAlpha: number };
  /** mainSkill: 지금 상황에서 피해를 가장 많이 내는 스킬 슬롯 표시 (테두리 + 슬롯 아래 막대 + 키 글자색) */
  hud: {
    slotGap: number;
    bottomMargin: number;
    fontSize: number;
    bossBarTop: number;
    mainSkill: { color: string; barHeight: number; barGap: number };
  };
  /** 화면 글자 크기·색 (귀환 화면, 출정 HUD 안내 글) */
  hub: {
    fontSize: number;
    titleSize: number;
    colors: Record<HubColor, string>;
  };
  /** 떠오르는 숫자 (맞은 피해·흡혈 회복): 글자 크기, rise만큼 떠오르며 duration초 뒤 사라짐 */
  drops: {
    fontSize: number;
    rise: number;
    duration: number;
  };
  /** 출정 화면 연출: 축척이 바뀔 때·큰 순간(마일스톤·형태 단계)의 화면 번쩍임 길이(ms) */
  expedition: {
    scaleFlashMs: number;
    momentFlashMs: number;
    modeFlashMs: number;
    /** 화면 번쩍임 시작 진하기(0~1)와 번쩍임 사이 최소 간격(ms) */
    flashAlpha: number;
    flashMinGapMs: number;
    /** 처치 초기화로 쿨타임이 돌아온 순간 스킬 슬롯 번쩍임 (ms) */
    killResetFlashMs: number;
    /** 보스 무적 표시 (단계 잠금 재구성): 몸 둘레 육각 방벽과 머리 위 글자 */
    invuln: { color: string; alpha: number; pad: number; spin: number; pulseHz: number; label: string; labelSize: number };
    /** 정예 무리: 이름표·체력바·외곽 빛 */
    elite: { labelColor: string; labelSize: number; labelGap: number; barColor: string; outlineColor: string; outlineAlpha: number };
    /** 처치 타격감: 쓰러진 잡몹이 날아가며 사라짐, 여러 마리·정예 처치의 순간 정지 */
    killFeel: {
      corpseMs: number;
      flyPx: number;
      liftPx: number;
      spinDeg: number;
      flashMs: number;
      flashAlpha: number;
      maxCorpses: number;
      multiKill: { min: number; baseMs: number; perKillMs: number; maxMs: number };
      eliteKill: { hitstopMs: number; fxScale: number; kiTextSize: number };
      /** 보스 사망 연출 (그림만) */
      bossKill: { ms: number; hitstopMs: number; slowScale: number; bursts: number; burstScale: number[]; finalAt: number; finalScale: number; jitterPx: number; flashAlpha: number };
    };
    /** 출정 HUD·귀환 화면 색과 안내 배너 시간 */
    ui: Record<(typeof EXPEDITION_UI_COLORS)[number], string> & { panelAlpha: number; bannerSeconds: number };
  };
  run: {
    bannerDuration: number;
    eliteTint: string;
    /** 던전 기믹 화면 (분열 정예·송신기·드론 색, 보호막 원, 연결선, 그로기 게이지, 물결 화살표) */
    gimmick: {
      splitterTint: string;
      transmitterTint: string;
      droneTint: string;
      shieldColor: string;
      shieldAlpha: number;
      tetherColor: string;
      groggyColor: string;
      groggyTint: string;
      shieldNumberColor: string;
      surgeArrowColor: string;
      surgeArrowSeconds: number;
      gaugeHeight: number;
      shake: number;
      shakeMs: number;
    };
  };
  /**
   * 외형 (2026-12-05): 고를 수 있는 캐릭터(시트 이름 앞부분 prefix가 다른 그림 묶음)와 염색.
   * regions: 염색 영역마다 그 영역에 속한 팔레트 색 (주색·보조·네온), regionNames: 화면에 보일 영역 이름. dyes: 염색에 고를 수 있는 색
   */
  appearance: {
    characters: { id: string; name: string; prefix: string; pending?: boolean; regions: Record<'main' | 'sub' | 'neon', string[]>; regionNames: Record<'main' | 'sub' | 'neon', string> }[];
    dyes: { name: string; color: string }[];
  };
}


export /** 출정 HUD·귀환 화면 색 키 (data/visuals.json expedition.ui) */
const EXPEDITION_UI_COLORS = ['panel', 'border', 'text', 'dim', 'ki', 'soul', 'gold', 'good', 'bad', 'duel', 'sweep', 'gate', 'locked'] as const;
const HUB_COLORS = ['background', 'panel', 'border', 'text', 'dim', 'accent', 'hover', 'selected', 'good', 'bad', 'set', 'weapon', 'single', 'shards'] as const;
export type HubColor = (typeof HUB_COLORS)[number];

export const manifest = manifestRaw as unknown as Manifest;
export const visualsConfig = visualsRaw as unknown as VisualsConfig;

/**
 * 적 종류(data/enemies.json)의 그림을 화면 설정에 연결. 아직 그림이 없는 종류는 임시로 1단계 적 그림
 * (보스는 검귀, 나머지는 깡패)을 쓰고 missingEnemyArt에 남김
 */
export const missingEnemyArt: string[] = [];
for (const [id, t] of Object.entries(enemyTypes)) {
  const has = !!manifest[`${t.sprite}_idle_walk_down`] && ['down', 'right', 'up'].some((d) => manifest[`${t.attackSheet}_${d}`]);
  if (!has) missingEnemyArt.push(id);
  visualsConfig.enemies.sprites[id] ??= has ? t.sprite : t.boss ? 'enemy_boss' : 'enemy_melee';
  visualsConfig.enemies.attackSheets[id] ??= has ? t.attackSheet : t.boss ? 'enemy_boss_slash' : 'enemy_melee_attack';
}

/** 시트의 그림 밀도 (게임 좌표 1칸에 도트 몇 개). 그림을 게임 좌표 크기로 그리려면 1/밀도로 줄임 */
export const densityOf = (key: string): number => manifest[key]?.density ?? 1;

/** 기본 방향 (모든 캐릭터 동작에 필수). 왼쪽은 오른쪽을 뒤집어 씀 */
export const DIRECTIONS = ['down', 'up', 'right'] as const;
/** 대각선 방향 (있으면 씀, 없으면 가까운 기본 방향으로 대체). 왼쪽 대각선은 뒤집어 씀 */
export const DIAGONALS = ['down_right', 'up_right'] as const;
export type Direction = (typeof DIRECTIONS)[number] | (typeof DIAGONALS)[number];

/** UI 부품 (tools/art/sprites.json의 ui.parts) */
export const UI_PARTS = ['slot_ready', 'slot_active', 'slot_cooldown', 'bar_frame', 'bar_fill', 'panel', 'enemy_bar_frame'] as const;

/**
 * 방향 각도 → 시트 방향 (왼쪽은 오른쪽 시트를 뒤집음). 8방향 45도 구간으로 나누고, 대각선 구간인데
 * 그 동작의 대각선 시트가 없으면(has가 false) 4방향으로 대체
 */
export function directionOf(angle: number, has: (dir: Direction) => boolean = () => false): { dir: Direction; flip: boolean } {
  // 0 오른쪽, 1 오른쪽 아래, 2 아래, 3 왼쪽 아래, 4 왼쪽, 5 왼쪽 위, 6 위, 7 오른쪽 위 (화면 좌표는 y가 아래)
  const sector = (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8);
  if ((sector === 1 || sector === 3) && has('down_right')) return { dir: 'down_right', flip: sector === 3 };
  if ((sector === 5 || sector === 7) && has('up_right')) return { dir: 'up_right', flip: sector === 5 };
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (Math.abs(c) >= Math.abs(s)) return { dir: 'right', flip: c < 0 };
  return { dir: s > 0 ? 'down' : 'up', flip: false };
}

export const playerSheet = (v: VisualsConfig, motion: string, dir: Direction) => `${v.player.prefix}_${motion}_${dir}`;
export const enemySheet = (v: VisualsConfig, kind: string, dir: Direction) => `${v.enemies.sprites[kind]}_idle_walk_${dir}`;

/** 설정이 가리키는 스프라이트가 모두 있는지 */
/** 이펙트 키의 그림: 장착한 무기의 스킬·방향 변형이 있으면 그것을 덮어씀 */
export function fxFor(v: VisualsConfig, key: string, weapon?: { skillId: string; dir: 'a' | 'b' }): FxDef | undefined {
  const base = v.fx[key];
  const over = weapon ? v.variants[weapon.skillId]?.[weapon.dir]?.[key] : undefined;
  return base && over ? { ...base, ...over } : base;
}

/** 슬롯 아이콘: 장착한 무기가 이 스킬의 a/b 방향이면 그 아이콘, 아니면 기본 */
export function skillIcon(v: VisualsConfig, skillId: string, weapon?: { skillId: string; dir: 'a' | 'b' }): string | undefined {
  const set = v.icons[skillId];
  if (!set) return undefined;
  return (weapon?.skillId === skillId ? set[weapon.dir] : undefined) ?? set.base;
}

export function validateVisuals(
  v: VisualsConfig,
  m: Manifest,
  sandbox: SandboxConfig,
  skillIds: string[],
  extraFx: string[] = [],
  ultimateIds: string[] = [],
): string[] {
  const errors: string[] = [];
  const need = (key: string, kind: SheetMeta['kind'], where: string) => {
    const s = m[key];
    if (!s) errors.push(`${where}: 스프라이트 ${key} 없음 (node tools/art/process.mjs 실행 필요)`);
    else if (s.kind !== kind) errors.push(`${where}: ${key}는 ${kind}가 아니라 ${s.kind}`);
  };
  const motions = new Set(['idle', 'run', ...Object.values(v.player.skillMotions)]);
  for (const motion of motions) for (const dir of DIRECTIONS) need(playerSheet(v, motion, dir), 'character', `player.${motion}`);
  for (const id of skillIds) if (!v.player.skillMotions[id]) errors.push(`player.skillMotions: 스킬 ${id}의 동작 없음`);
  if (!(v.player.bodyHeight > 0)) errors.push('player.bodyHeight는 0보다 커야 함');
  if (!(v.player.wakeFallTime > 0 && v.player.wakeRiseTime > 0)) errors.push('player.wakeFallTime·wakeRiseTime은 0보다 커야 함');
  // 외형: 캐릭터마다 기본 동작 시트(idle·run·스킬 동작 × 기본 방향)가 있어야 함, 영역 색은 #rrggbb
  const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
  if (!v.appearance.characters.length) errors.push('appearance.characters가 비어 있음');
  if (v.appearance.characters[0] && v.appearance.characters[0].prefix !== 'player') errors.push('appearance.characters[0](기본 캐릭터)의 prefix는 player');
  for (const ch of v.appearance.characters) {
    // pending: 그림을 아직 만드는 중 (고를 수 없고 시트 검사도 건너뜀)
    if (!ch.pending) for (const motion of motions) for (const dir of DIRECTIONS) need(`${ch.prefix}_${motion}_${dir}`, 'character', `appearance.${ch.id}.${motion}`);
    for (const [r, list] of Object.entries(ch.regions)) for (const c of list) if (!isHex(c)) errors.push(`appearance.${ch.id}.regions.${r}: 색은 #rrggbb (${c})`);
  }
  for (const d of v.appearance.dyes) if (!isHex(d.color)) errors.push(`appearance.dyes: 색은 #rrggbb (${d.color})`);
  for (const id of v.player.faceMoveSkills ?? []) if (!skillIds.includes(id)) errors.push(`player.faceMoveSkills: 알 수 없는 스킬 ${id}`);
  const ev = v.player.evade;
  if (!(ev?.interval > 0 && ev.ghostLife > 0 && ev.alpha > 0 && ev.alpha <= 1 && ev.tint >= 0 && ev.tint <= 1)) errors.push('player.evade: interval·ghostLife는 0보다 크고 alpha·tint는 0~1');
  if (v.player.faceMoveSkills?.length && !(v.player.faceHitWindow! > 0)) errors.push('player.faceHitWindow는 0보다 커야 함 (faceMoveSkills가 있을 때)');
  for (const [id, n] of Object.entries(v.player.skillMotionRepeat ?? {})) {
    if (!skillIds.includes(id)) errors.push(`player.skillMotionRepeat: 알 수 없는 스킬 ${id}`);
    if (!(Number.isInteger(n) && n >= 1)) errors.push(`player.skillMotionRepeat.${id}는 1 이상의 정수`);
  }
  for (const [key, fx] of Object.entries(v.fx)) {
    need(fx.sheet, 'effect', `fx.${key}`);
    if (fx.mode !== 'once' && fx.mode !== 'loop') errors.push(`fx.${key}.mode는 once 또는 loop`);
    if (!(fx.scale > 0)) errors.push(`fx.${key}.scale은 0보다 커야 함`);
    if (!(fx.alpha > 0 && fx.alpha <= 1)) errors.push(`fx.${key}.alpha는 0 초과 1 이하`);
    if (fx.coneAcross !== undefined && !(fx.coneAcross > 0 && fx.coneAcross <= 1)) errors.push(`fx.${key}.coneAcross는 0 초과 1 이하`);
    if (fx.thickness !== undefined && !(fx.thickness > 0 && fx.thickness <= 1)) errors.push(`fx.${key}.thickness는 0 초과 1 이하`);
  }
  for (const [skillId, c] of Object.entries(v.castFx)) {
    const where = `castFx.${skillId}`;
    if (!skillIds.includes(skillId)) errors.push(`${where}: 알 수 없는 스킬`);
    if (!v.fx[c.fx]) errors.push(`${where}: 이펙트 키 ${c.fx} 없음 (fx에 추가)`);
    if (c.shape !== 'circle' && c.shape !== 'cone') errors.push(`${where}.shape는 circle 또는 cone`);
    if (!(c.radius > 0)) errors.push(`${where}.radius는 0보다 커야 함`);
    if (!(c.duration === 'cast' || c.duration > 0)) errors.push(`${where}.duration은 0보다 큰 초 또는 'cast'`);
    if (!(c.lift >= 0 && c.lift <= 1)) errors.push(`${where}.lift는 0~1`);
  }
  const ec = v.evolutionColors;
  if (!(ec && ec.steps?.length && ec.mutation && ec.minSaturation >= 0 && ec.minLightness >= 0 && ec.splitShare > 0 && ec.splitShare < 1)) errors.push('evolutionColors: steps(1개 이상)·mutation, minSaturation·minLightness 0 이상, splitShare 0~1');
  for (const c of [...(ec?.steps ?? []), ...(ec?.mutation ? [ec.mutation] : [])]) if (!isHex(c.primary) || !isHex(c.secondary)) errors.push(`evolutionColors.${c.name}: 색은 #rrggbb`);
  for (const [skillId, dirs] of Object.entries(v.variants)) {
    if (!skillIds.includes(skillId)) errors.push(`variants: 알 수 없는 스킬 ${skillId}`);
    for (const [dir, keys] of Object.entries(dirs)) {
      if (dir !== 'a' && dir !== 'b') errors.push(`variants.${skillId}: 방향은 a 또는 b (${dir})`);
      for (const [key, o] of Object.entries(keys ?? {})) {
        const where = `variants.${skillId}.${dir}.${key}`;
        if (!v.fx[key]) errors.push(`${where}: 바꿀 이펙트 키가 fx에 없음`);
        need(o.sheet, 'effect', where);
      }
    }
  }
  // 궁극기 등 데이터가 가리키는 이펙트 키
  for (const key of extraFx) if (!v.fx[key]) errors.push(`fx: 이펙트 키 ${key} 없음 (궁극기 이펙트)`);
  for (const [skillId, set] of Object.entries(v.icons)) {
    if (!skillIds.includes(skillId)) errors.push(`icons: 알 수 없는 스킬 ${skillId}`);
    for (const [variant, icon] of Object.entries(set)) if (icon) need(icon, 'icon', `icons.${skillId}.${variant}`);
  }
  for (const id of ultimateIds) {
    if (!v.ultimateIcons[id]) errors.push(`ultimateIcons: 궁극기 ${id}의 아이콘 없음`);
    else need(v.ultimateIcons[id]!, 'icon', `ultimateIcons.${id}`);
  }
  for (const m2 of sandbox.modes) {
    for (const g of m2.groups) {
      if (!v.enemies.sprites[g.sprite]) errors.push(`enemies.sprites: 샌드박스 적 종류 ${g.sprite} 없음`);
      else for (const dir of DIRECTIONS) need(enemySheet(v, g.sprite, dir), 'character', `enemies.${g.sprite}`);
    }
  }
  const isColor = (c: string) => /^#[0-9a-fA-F]{6}$/.test(c);
  if (!(v.pixelDensity >= 1)) errors.push('pixelDensity는 1 이상');
  for (const [key, s] of Object.entries(m)) if (s.density !== undefined && !(s.density > 0)) errors.push(`manifest ${key}: density는 0보다 커야 함`);
  // 네온 발광
  const s3 = v.stage3d;
  if (!(s3.tiltDeg > 20 && s3.tiltDeg < 80)) errors.push('stage3d.tiltDeg는 20~80 사이');
  for (const [id, k] of Object.entries(s3.modelScale)) if (!(k > 0) || !(s3.quality.crowd[id as ModelId] > 0)) errors.push(`stage3d: 모델 ${id}의 modelScale·quality.crowd는 0보다 커야 함`);
  for (const [id, k] of Object.entries(s3.faceCamera)) if (!s3.modelScale[id as ModelId] || !(k >= 0 && k <= 1)) errors.push(`stage3d.faceCamera.${id}: 있는 모델에 0~1`);
  if (!(s3.outline.width > 0 && s3.outline.bossWidth > 0)) errors.push('stage3d.outline: width·bossWidth는 0보다 커야 함');
  if (!s3.modelScale[s3.fallbackModel]) errors.push('stage3d.fallbackModel: 없는 모델');
  for (const id of Object.keys(enemyTypes)) if (!s3.modelScale[s3.enemyModels[id]!]) errors.push(`stage3d.enemyModels: 적 ${id}의 모델 없음`);
  const isTone = (t: [string, string]) => t.length === 2 && t.every(isHex);
  for (const key of Object.keys(v.fx)) if (!fx3dDef(s3.fx, key)) errors.push(`stage3d.fx.keys: ${key}의 3D 모양 없음`);
  for (const [key, d] of Object.entries(s3.fx.keys)) {
    if (![d.p, ...(d.hold ? [d.hold.p] : [])].every((p) => PATTERNS.includes(p))) errors.push(`stage3d.fx.keys.${key}: 없는 모양 ${d.p}`);
    if (Array.isArray(d.tone) && !isTone(d.tone)) errors.push(`stage3d.fx.keys.${key}.tone: #rrggbb 둘`);
    if (d.size !== undefined && !(d.size > 0)) errors.push(`stage3d.fx.keys.${key}.size는 0보다 커야 함`);
  }
  for (const id of skillIds) if (!s3.fx.skills[id] || !isTone(s3.fx.skills[id])) errors.push(`stage3d.fx.skills: 스킬 ${id}의 색 없음`);
  if (![s3.background, s3.danger.lingerColor, s3.castLight.color, s3.outline.elite, s3.outline.boss, s3.stunTint, s3.fall.bitColor, ...s3.scarf.map((x) => x.color)].every(isHex)) errors.push('stage3d: 색은 #rrggbb');
  const r = v.render;
  if (!(r.bloom.threshold >= 0 && r.bloom.threshold <= 1)) errors.push('render.bloom.threshold는 0~1');
  for (const k of ['blurRadius', 'blurSteps', 'amount'] as const) if (!(r.bloom[k] > 0)) errors.push(`render.bloom.${k}는 0보다 커야 함`);
  if (!(r.vignette.radius > 0 && r.vignette.radius <= 1 && r.vignette.strength >= 0 && r.vignette.strength <= 1)) errors.push('render.vignette: radius·strength는 0~1');
  if (!isColor(r.vignette.color)) errors.push('render.vignette.color는 #rrggbb');
  const db = v.mechanicCue;
  if (
    !db ||
    !Object.values(db.colors).every(isColor) ||
    !isColor(db.successColor) ||
    !isColor(db.missColor) ||
    !(db.approachGoal >= 0) ||
    !(Number.isInteger(db.reversalArrows) && db.reversalArrows >= 1) ||
    ![db.reversalSize, db.reversalSpacing, db.reversalBoost].every((x) => x > 0) ||
    ![db.alpha, db.insideAlpha, db.bodyAlpha, db.pulseAmount].every((a) => a >= 0 && a <= 1) ||
    ![db.feather, db.pulseSpeed, db.approachRadius, db.playerBandBoost].every((x) => x > 0)
  )
    errors.push('mechanicCue: 색은 #rrggbb, alpha·insideAlpha·bodyAlpha·pulseAmount 0~1, feather·pulseSpeed·approachRadius·playerBandBoost > 0');
  for (const id of Object.keys(db?.colors ?? {})) if (!skillIds.includes(id)) errors.push(`mechanicCue.colors: 알 수 없는 스킬 ${id}`);
  const dn = v.damageNumbers;
  if (
    !dn ||
    ![dn.individualScale, dn.individualMs, dn.individualRise, dn.totalGap, dn.totalMaxWait, dn.totalPushMs, dn.ultimateGap, dn.ultimateTotalScale, dn.totalFontSize, dn.totalMs, dn.totalRise, dn.totalPopMs, dn.chainBumpMs].every((x) => x > 0) ||
    !(dn.chainBumpScale >= 1) ||
    !(dn.individualAlpha > 0 && dn.individualAlpha <= 1) ||
    !(dn.totalPopScale >= 1) ||
    !(dn.totalOffsetY >= 0) ||
    !(dn.totalScreenPad >= 0) ||
    !(dn.underHudAlpha >= 0 && dn.underHudAlpha <= 1) ||
    !(Number.isInteger(dn.totalMinHits) && dn.totalMinHits >= 1) ||
    !isColor(dn.totalColor) ||
    !isColor(dn.ultimateTotalColor) ||
    !isColor(dn.bonusColor) ||
    !DAMAGE_FORMATS.includes(dn.format)
  )
    errors.push(`damageNumbers: 크기·시간 > 0, individualAlpha 0 초과 1 이하, totalPopScale >= 1, totalOffsetY >= 0, totalMinHits 1 이상 정수, 색 #rrggbb, format은 ${DAMAGE_FORMATS.join('/')}`);
  const cm = v.camera;
  if (!cm || !(cm.followLerp > 0 && cm.followLerp <= 1) || !(cm.dashLerp > 0 && cm.dashLerp <= 1) || !(cm.dashHold >= 0) || !(cm.focusWeight >= 0 && cm.focusWeight <= 1) || !(cm.focusMaxOffset >= 0) || !(cm.focusMaxOffsetY >= 0))
    errors.push('camera: followLerp·dashLerp 0 초과 1 이하, dashHold·focusMaxOffset >= 0, focusWeight 0~1');
  const fo = v.fxOpacity;
  if (!fo || !Array.isArray(fo.levels) || fo.levels.length === 0 || !fo.levels.every((x) => x > 0 && x <= 1)) errors.push('fxOpacity.levels: 0 초과 1 이하 값 1개 이상');
  const bcl = v.bossClarity;
  if (!bcl || !(bcl.coverAlpha >= 0 && bcl.coverAlpha <= 1) || !Array.isArray(bcl.outlineKinds) || !isColor(bcl.outlineColor) || ![bcl.outlineStrength, bcl.outlineDistance, bcl.outlineQuality].every((x) => x > 0) || !(bcl.outlineAlpha > 0 && bcl.outlineAlpha <= 1))
    errors.push('bossClarity: coverAlpha·outlineAlpha 0~1, outlineKinds 배열, outlineColor #rrggbb, outlineStrength·outlineDistance·outlineQuality > 0');
  const sg = v.stanceGauge;
  if (!sg || !(sg.width > 0 && sg.height > 0 && sg.offsetY >= 0 && sg.blinkSpeed > 0) || ![sg.color, sg.fullColor, sg.backColor].every(isColor))
    errors.push('stanceGauge: width·height·blinkSpeed > 0, offsetY >= 0, 색은 #rrggbb');
  const u = v.ultimate;
  if (!(u.dim.alpha >= 0 && u.dim.alpha <= 1) || !isColor(u.dim.color) || !(u.dim.fade > 0) || !(u.dim.hold >= 0)) errors.push('ultimate.dim: alpha 0~1, color #rrggbb, fade > 0, hold >= 0');
  if (!(u.hitstop.scale > 0 && u.hitstop.scale <= 1) || !(u.hitstop.ms >= 0)) errors.push('ultimate.hitstop: scale 0 초과 1 이하, ms >= 0');
  if (!(Number.isInteger(u.motionRepeat) && u.motionRepeat >= 1)) errors.push('ultimate.motionRepeat는 1 이상의 정수');
  if (!isColor(u.flash.color) || !isColor(u.banner.color) || !isColor(u.banner.subColor)) errors.push('ultimate: 색은 #rrggbb');
  if (!(u.flash.alpha > 0 && u.flash.alpha <= 1)) errors.push('ultimate.flash.alpha: 0보다 크고 1 이하');
  for (const lvl of ['hit', 'finish']) {
    const im = u.impacts?.[lvl];
    if (!im || !(im.shake >= 0 && im.ms >= 0 && im.hitstopMs >= 0)) errors.push(`ultimate.impacts.${lvl}: shake·ms·hitstopMs는 0 이상`);
  }
  if (!(u.ghost.interval > 0 && u.ghost.life > 0 && u.ghost.alpha > 0 && u.ghost.alpha <= 1)) errors.push('ultimate.ghost: interval·life > 0, alpha 0 초과 1 이하');
  for (const [id, c] of Object.entries(u.ghost.tints)) if (!isColor(c)) errors.push(`ultimate.ghost.tints.${id}는 #rrggbb`);
  for (const [id, map] of Object.entries(u.buffFx)) for (const [from, to] of Object.entries(map)) if (!v.fx[to]) errors.push(`ultimate.buffFx.${id}.${from}: fx ${to} 없음`);
  if (!(u.timeStop?.grayscale >= 0 && u.timeStop.grayscale <= 1)) errors.push('ultimate.timeStop.grayscale는 0~1');
  const bc = u.buffCounter;
  if (!(bc.fontSize > 0 && bc.popScale >= 1 && bc.popMs > 0) || !isColor(bc.color)) errors.push('ultimate.buffCounter: fontSize·popMs > 0, popScale >= 1, color #rrggbb');
  for (const [key, fx] of Object.entries(v.fx)) if (fx.blend && fx.blend !== 'add' && fx.blend !== 'normal') errors.push(`fx.${key}.blend는 add 또는 normal`);
  // 환경
  const env = v.environment;
  if (!isColor(env.outsideShade.color) || !(env.outsideShade.alpha >= 0 && env.outsideShade.alpha <= 1)) errors.push('environment.outsideShade: color는 #rrggbb, alpha는 0~1');
  if (env.wall.sheets.length === 0) errors.push('environment.wall.sheets가 비어 있음');
  if (!isColor(env.wall.aboveColor)) errors.push('environment.wall.aboveColor는 #rrggbb');
  env.wall.sheets.forEach((s, i) => need(s, 'prop', `environment.wall.sheets[${i}]`));
  const checkLight = (l: { radius: number; color: string; alpha: number }, where: string) => {
    if (!(l.radius > 0) || !isColor(l.color) || !(l.alpha > 0 && l.alpha <= 1)) errors.push(`${where}: radius > 0, color #rrggbb, alpha 0 초과 1 이하`);
  };
  env.props.forEach((p, i) => {
    need(p.sheet, 'prop', `environment.props[${i}]`);
    if (p.light) checkLight(p.light, `environment.props[${i}].light`);
  });
  need(env.decals.sheet, 'effect', 'environment.decals');
  if (!(env.decals.scale > 0)) errors.push('environment.decals.scale은 0보다 커야 함');
  const decalFrames = m[env.decals.sheet]?.frames ?? 0;
  if (env.decals.frames.length === 0 || env.decals.frames.some((f) => !(Number.isInteger(f) && f >= 0 && f < decalFrames))) errors.push('environment.decals.frames: 시트 안의 프레임 번호');
  if (!(Number.isInteger(env.decals.count) && env.decals.count >= 0)) errors.push('environment.decals.count는 0 이상의 정수');
  if (!(env.decals.margin >= 0 && env.decals.margin * 2 < Math.min(sandbox.arena.width, sandbox.arena.height))) errors.push('environment.decals.margin이 경기장보다 큼');
  env.lights.forEach((l, i) => checkLight(l, `environment.lights[${i}]`));
  if (!(env.lightTextureSize >= 16)) errors.push('environment.lightTextureSize는 16 이상');
  if (!/^#[0-9a-fA-F]{6}$/.test(v.hud.mainSkill.color)) errors.push('hud.mainSkill.color는 #rrggbb');
  if (!(v.hud.mainSkill.barHeight > 0 && v.hud.mainSkill.barGap >= 0)) errors.push('hud.mainSkill: barHeight > 0, barGap >= 0');
  if (v.hud.mainSkill.barGap + v.hud.mainSkill.barHeight > v.hud.bottomMargin) errors.push('hud.mainSkill: 막대가 화면 아래로 넘침 (barGap + barHeight <= bottomMargin)');
  for (const c of [v.lockOn.color, v.lockOn.clusterColor]) if (!/^#[0-9a-fA-F]{6}$/.test(c)) errors.push(`lockOn 색 ${c}는 #rrggbb`);
  if (!(v.lockOn.padding >= 0 && v.lockOn.cornerLength > 0 && v.lockOn.lineWidth > 0)) errors.push('lockOn: padding >= 0, cornerLength > 0, lineWidth > 0');
  need(v.floor.sheet, 'tiles', 'floor');
  const tiles = m[v.floor.sheet]?.frames ?? 0;
  for (const i of [...v.floor.base, ...v.floor.decals]) if (!(i >= 0 && i < tiles)) errors.push(`floor: 타일 번호 ${i}가 범위 밖`);
  for (const part of UI_PARTS) need(`ui_${part}`, 'ui', 'hud');
  const hub = v.hub;
  for (const c of HUB_COLORS) if (!/^#[0-9a-fA-F]{6}$/.test(hub.colors[c] ?? '')) errors.push(`hub.colors.${c}는 #rrggbb`);
  if (!(hub.fontSize > 0 && hub.titleSize > 0)) errors.push('hub: fontSize·titleSize > 0');
  const d = v.drops;
  if (!(d.fontSize > 0 && d.rise >= 0 && d.duration > 0)) errors.push('drops: fontSize > 0, rise >= 0, duration > 0');
  const tv = v.threat;
  for (const k of ['telegraphColor', 'hpColor', 'hpBackColor', 'hurtTint'] as const) if (!/^#[0-9a-fA-F]{6}$/.test(tv[k])) errors.push(`threat.${k}는 #rrggbb`);
  if (!(tv.hpBarWidth > 0 && tv.hpBarHeight > 0 && tv.hpBarGap >= 0 && tv.fillAlpha >= 0 && tv.outlineAlpha >= 0)) errors.push('threat: 크기는 0보다, 나머지는 0 이상');
  if (!(tv.healInterval > 0 && typeof tv.healColor === 'string')) errors.push('threat.healInterval > 0, healColor 필요');
  const tl = tv.trackLock;
  if (!(tl && tl.trackingAlpha >= 0 && tl.trackingAlpha <= 1 && tl.lockedWidth > 0 && tl.lockFlash >= 0 && tl.lockFlashAlpha >= 0 && tl.lockFlashAlpha <= 1)) errors.push('threat.trackLock: trackingAlpha·lockFlashAlpha 0~1, lockedWidth > 0, lockFlash >= 0');
  const rc = tv.rotateCue;
  if (!(rc && rc.alpha > 0 && rc.width > 0 && rc.radiusRatio > 0 && rc.radiusRatio <= 1 && rc.maxRadius > 0 && rc.seconds > 0 && rc.head > 0)) errors.push('threat.rotateCue: radiusRatio 0~1, 나머지 0보다 큼');
  const bt = tv.bossTrail;
  if (!(bt && /^#[0-9a-fA-F]{6}$/.test(bt.color) && bt.interval > 0 && bt.life > 0 && bt.alpha > 0)) errors.push('threat.bossTrail: color #rrggbb, 나머지 0보다 큼');
  const im = tv.impact;
  if (!(im && im.duration > 0 && im.flashSeconds >= 0 && im.flashAlpha >= 0)) errors.push('threat.impact: duration > 0, 나머지 0 이상');
  for (const key of [...Object.values(im?.fx ?? {}), ...Object.values(im?.byAttack ?? {})]) if (!v.fx[key]) errors.push(`threat.impact: 이펙트 키 ${key}가 fx에 없음`);
  for (const shape of ['circle', 'ring', 'cone', 'line'] as const) if (!im?.fx?.[shape]) errors.push(`threat.impact.fx.${shape} 필요`);
  for (const key of [...Object.values(tv.hazardFx ?? {}), ...Object.values(tv.enemyFx ?? {})]) if (!v.fx[key]) errors.push(`threat: 이펙트 키 ${key}가 fx에 없음`);
  if (!(tv.hazardAlpha >= 0 && typeof tv.safeColor === 'string')) errors.push('threat.hazardAlpha >= 0, safeColor 필요');
  if (!/^#[0-9a-fA-F]{6}$/.test(tv.hazardColor ?? '')) errors.push('threat.hazardColor는 #rrggbb');
  if (!(im?.safeFx && v.fx[im.safeFx] && im.safeFxCount >= 0 && im.safeFxRadius > 0 && im.safeFlashAlpha >= 0)) errors.push('threat.impact: safeFx(fx에 있는 키)·safeFxCount >= 0·safeFxRadius > 0·safeFlashAlpha >= 0');
  // 예고가 끝난 뒤 남는 공격(위험 지대)은 모두 그림이 있어야 함: 없으면 예고와 같은 면만 남아 "예고만 뜨고 공격이 없는" 것처럼 보임
  for (const list of Object.values(sandbox.threat.attacks ?? {})) for (const a of list) if (a.persist && !tv.hazardFx?.[a.id]) errors.push(`threat.hazardFx: 남는 공격 ${a.id}의 그림이 없음`);
  for (const [kind, sheet] of Object.entries(v.enemies.attackSheets)) {
    if (!['down', 'right', 'up'].some((d) => manifest[`${sheet}_${d}`])) errors.push(`enemies.attackSheets.${kind}: 시트 ${sheet}_down/right/up이 없음`);
  }
  const ex = v.expedition;
  if (!(ex && ex.scaleFlashMs >= 0 && ex.momentFlashMs >= 0 && ex.modeFlashMs >= 0 && ex.killResetFlashMs >= 0)) errors.push('expedition: scaleFlashMs·momentFlashMs·modeFlashMs·killResetFlashMs >= 0');
  if (ex && !(ex.flashAlpha >= 0 && ex.flashAlpha <= 1 && ex.flashMinGapMs >= 0)) errors.push('expedition: flashAlpha 0~1, flashMinGapMs >= 0');
  const iv = ex?.invuln;
  if (!(iv && isHex(iv.color) && iv.alpha > 0 && iv.pad >= 0 && iv.pulseHz >= 0 && iv.pulseHz <= 2 && iv.labelSize > 0 && iv.label)) errors.push('expedition.invuln: color(#rrggbb)·alpha > 0·pad >= 0·pulseHz 0~2(눈 피로)·label·labelSize > 0');
  for (const k of EXPEDITION_UI_COLORS) if (!/^#[0-9a-fA-F]{6}$/.test(ex?.ui?.[k] ?? '')) errors.push(`expedition.ui.${k}는 #rrggbb`);
  if (!(ex?.ui && ex.ui.panelAlpha >= 0 && ex.ui.panelAlpha <= 1 && ex.ui.bannerSeconds > 0)) errors.push('expedition.ui: panelAlpha 0~1, bannerSeconds > 0');
  const el = ex?.elite;
  for (const k of ['labelColor', 'barColor', 'outlineColor'] as const) if (!/^#[0-9a-fA-F]{6}$/.test(el?.[k] ?? '')) errors.push(`expedition.elite.${k}는 #rrggbb`);
  if (!(el && el.labelSize > 0 && el.labelGap >= 0 && el.outlineAlpha >= 0 && el.outlineAlpha <= 1)) errors.push('expedition.elite: labelSize > 0, labelGap >= 0, outlineAlpha 0~1');
  const kf = ex?.killFeel;
  if (!(kf && kf.corpseMs > 0 && kf.flyPx >= 0 && kf.liftPx >= 0 && kf.flashMs >= 0 && kf.flashAlpha >= 0 && kf.flashAlpha <= 1 && Number.isInteger(kf.maxCorpses) && kf.maxCorpses >= 0)) errors.push('expedition.killFeel: corpseMs > 0, flyPx·liftPx·flashMs >= 0, flashAlpha 0~1, maxCorpses 0 이상 정수');
  const mk = kf?.multiKill;
  if (!(mk && mk.min >= 2 && mk.baseMs >= 0 && mk.perKillMs >= 0 && mk.maxMs >= mk.baseMs)) errors.push('expedition.killFeel.multiKill: min >= 2, baseMs·perKillMs >= 0, maxMs >= baseMs');
  const ek = kf?.eliteKill;
  if (!(ek && ek.hitstopMs >= 0 && ek.fxScale > 0 && ek.kiTextSize > 0)) errors.push('expedition.killFeel.eliteKill: hitstopMs >= 0, fxScale·kiTextSize > 0');
  const bk = kf?.bossKill;
  if (!(bk && bk.ms > 0 && bk.hitstopMs >= 0 && bk.slowScale > 0 && bk.slowScale <= 1 && bk.bursts >= 0 && bk.finalAt > 0 && bk.finalAt < 1 && bk.finalScale > 0 && bk.flashAlpha >= 0 && bk.flashAlpha <= 1)) errors.push('expedition.killFeel.bossKill: ms > 0, finalAt 0~1, finalScale > 0, flashAlpha 0~1');
  const rn = v.run;
  if (!(rn.bannerDuration > 0)) errors.push('run: bannerDuration > 0');
  if (!/^#[0-9a-fA-F]{6}$/.test(rn.eliteTint)) errors.push('run.eliteTint는 #rrggbb');
  const gm = rn.gimmick;
  for (const k of ['splitterTint', 'transmitterTint', 'droneTint', 'shieldColor', 'tetherColor', 'groggyColor', 'groggyTint', 'shieldNumberColor', 'surgeArrowColor'] as const) {
    if (!/^#[0-9a-fA-F]{6}$/.test(gm?.[k] ?? '')) errors.push(`run.gimmick.${k}는 #rrggbb`);
  }
  if (!(gm && gm.shieldAlpha > 0 && gm.surgeArrowSeconds > 0 && gm.gaugeHeight > 0 && gm.shake >= 0 && gm.shakeMs >= 0)) errors.push('run.gimmick: shieldAlpha·surgeArrowSeconds·gaugeHeight > 0, shake·shakeMs >= 0');
  return errors;
}
