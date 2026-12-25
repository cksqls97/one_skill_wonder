import { logPlay, setLogContext, short } from '../playLog';
import { applyAppearance, loadAppearance } from '../appearance';
import { audioConfig, castSfx, GROGGY_END_SFX, playBossAttack, playSfx, preloadAudio, setSfxSuppressed } from '../audio';
import { closeMenu, menuOpen, openMenu, type MenuAction, type MenuConfirm, type MenuControls, type MenuRow } from '../menu';
import { fmt, getBattleView, getFxOpacity, onSettingsChange } from '../settings';
import type { PhantomFrame, Stage3D } from '../render3d/stage';
import type { FxShape } from '../render3d/vfx';
import { bossVoices, familyOf } from '../bossVoice';
import { diveTrack, duckMusic, musicConfig, primeMusic, setMusic } from '../music';
import { evolutionColor, evolutionSheet } from '../evolutionTint';
import { isLateSheet, LateSheets } from '../lateSheets';
import { attackShape, contentBox, fitPlacement, shapeBox, shapeRect, visualShape, type ContentBox, type ThreatShape } from './fxFit';
import * as Phaser from 'phaser';
import { evaluate, type Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import { evaluateExpedition, fusionShare, gateBoss, gatePhases, scaleAt, setupState, setupTree, finalGate, repeatFactor, soulForDive, type Dir } from '../../core/expedition/state';
import { MARCH_AUTOMATION, type ExpeditionFile } from '../../core/expedition/data';
import { spotsFile, type SpotBuild } from '../../core/expedition/spots';
import { fluxAllowed } from '../../core/meta/flux';
import { activeChallenge, automationActive, finishExpedition, fluxDepth, graduate, graduateBlock, legacyOf, newAutomation, skillProgress, toggleAutomation, unlockAutomation } from '../../core/meta/meta';
import type { MetaStore } from '../metaStore';
import { appearanceOf, enemyTypes, jumpHeight, lingers, sandboxConfig, type EnemyAttackDef } from '../sim/config';
import { Expedition, type ExpeditionEvent } from '../sim/expedition';
import { ProgramRunner, type ProgramEvent } from '../sim/program';
import { activeProgram, kernelAuto, kernelSoulMult } from '../../core/meta/kernel';
import { spendSoul } from '../../core/expedition/pacing';
import { pickTargets } from '../sim/cast';
import { SkillController, type AimAssistTarget } from '../sim/controller';
import { combatMovementInput, dodgeThreatInput } from '../sim/movement';
import { ultimateFxKeys } from '../sim/ultimate';
import { World, type AttackImpact, type EnemyFxEvent, type SimEnemy, type Visual } from '../sim/world';
import { ExpeditionHud, type BannerKind, type FluxClick } from './expeditionHud';
import { densityOf, directionOf, enemySheet, fxFor, manifest, playerSheet, skillIcon, visualsConfig as V, type CastFxDef, type FxDef } from './visuals';

/**
 * 출정·훈련장 화면 (v2). 전투 판정은 sim/의 World와 Expedition이 하고, 이 씬은 입력을 넘기고 상태를 그리기만 합니다.
 * 스킬 최종 수치는 구매·형태 단계·축척이 바뀔 때 applyEvaluation으로만 받습니다 (매 프레임 계산하지 않음).
 * 그림은 data/visuals.json 설정과 public/assets/sprites(tools/art/process.mjs가 만든 시트)를 씁니다.
 */

const MAX_DAMAGE_TEXTS = 40;
/** 한 번 재생하는 연출이 사라지기 시작하는 진행도 */
const FADE_FROM = 0.7;
/** 3D 이펙트: 판정 순간 범위를 밝히는 이펙트 이름, 한 효과의 여러 그림이 서로 다르게 보이게 하는 간격, 나이를 모르는 이펙트의 길이(초) */
const IMPACT_FILL = 'impact_fill';
const SEED_STEP = 0.37;
const FX_AGE = 0.4;
const BASIC_SKILL = 'skill_basic_attack';
/** 달리기 재생 속도: 이동 속도를 부드럽게 따라가는 빠르기(초당), 가장 느린 재생 배율 (막 출발할 때 멈춘 듯 보이지 않게) */
const RUN_SPEED_SMOOTH = 12;
const RUN_MIN_TIMESCALE = 0.35;
/** 깊이: 바닥 < 바닥 효과 < 그림자 < 캐릭터(y 순) < 공중 효과 < 피해 숫자 < HUD */
const DEPTH = { floor: 0, outsideShade: 0.2, decal: 0.3, light: 0.4, wall: 0.5, groundFx: 1, shadow: 2, actor: 10, fx: 5000, text: 6000, hud: 10000 };
/** 빛 웅덩이 텍스처 키 (코드로 만듦) */
const LIGHT_TEXTURE = 'env_light';
/** 적 체력바 안쪽 여백 (ui_enemy_bar_frame 기준) */
const ENEMY_BAR_INSET = { x: 3, y: 3 };
/** 보스 체력바 채움이 틀 안에서 시작하는 위치 */
const BOSS_BAR_INSET = { x: 4, y: 3.5 };
/** 자동 조준 괄호 높이: 시트 프레임 중 실제 몸이 차지하는 비율 (프레임 위쪽은 비어 있음) */
const LOCK_ON_BODY_RATIO = 0.72;
/** 이동 판정 (프레임당 px) */
const MOVE_EPSILON = 0.15;
/** 왼쪽 위 정보 글과 보스 체력바 사이 최소 간격 (화면 단위) */
const INFO_GAP = 6;
/** 위험 지대 그림: 한 번 재생하는 그림은 from~to 구간(재생 비율)을 period초마다 되풀이, 부채꼴(화염 방사)은 [거리 비율, 옆 비율] 자리마다 반지름 × flame 불길 */
const HAZARD_LOOP = { from: 0.3, to: 0.7, period: 0.45 };
const HAZARD_CONE_SPOTS: [number, number][] = [
  [0.3, 0],
  [0.58, -0.45],
  [0.58, 0.45],
  [0.85, -0.7],
  [0.85, 0],
  [0.85, 0.7],
];
const HAZARD_CONE_FLAME = 0.2;
/** 축척 카메라 배율이 목표로 바뀌는 빠르기 (초당 비율) */
const CAMERA_SCALE_SPEED = 0.6;
/** 융합 체험: 주력 스킬의 형태 단계 (형태 강화, 설계안에서 혼종이 깨어나는 단계), 상대 이름 안내 시간(ms) */
const FUSION_LAB_STEP = 2;
/** 융합 체험: 켜기/끄기 때 평균 DPS를 기억하려면 이만큼(초) 재야 함 */
const FUSION_LAB_MIN_MEASURE = 5;
/** 무결성 붕괴 안내를 보여 주는 시간 (ms) 뒤 로그아웃 */
const BREACH_EXIT_MS = 2500;
const FUSION_LAB_BANNER_MS = 2600;
/** 오버클럭 중에도 띄우는 알림 (나머지는 배속에서 줄줄이 지나가 읽을 수 없음) */
const FLUX_ALERTS: readonly BannerKind[] = ['down', 'gateFail', 'record', 'automation', 'scale'];
/** 플레이 로그 스냅숏 간격 (실제 시간, ms) */
const LOG_SNAPSHOT_MS = 5000;
/** 장면 바로가기: 결과가 난 뒤 평가 창까지 (ms, 보스 사망 연출을 볼 만큼) */
const SPOT_END_MS = 2500;

/** 장면 바로가기의 결과 (평가 창과 플레이 로그) */
export interface SpotEnd {
  result: 'clear' | 'down' | 'timeout' | 'time' | 'quit';
  time: number;
  taken: number;
  /** 보스 남은 체력 비율 (보스 장면이 아니거나 잡았으면 null) */
  bossLeft: number | null;
  attacks: Record<string, { name: string; hits: number; damage: number }>;
}

/** 진행 중인 장면 */
interface SpotPlay {
  build: SpotBuild;
  title: string;
  onEnd: (end: SpotEnd) => void;
  startedAt: number;
  end: SpotEnd;
  /** 결과가 나서 평가 창을 띄울 시각 (ms, 아직이면 null) */
  endAt: number | null;
  /** 이 월드 시각까지 맞은 것만 셈 (쓰러뜨린 공격까지, 그 뒤 다음 무리의 것은 빼고) */
  countUntil: number;
  /** 평가 창이 떠 있음 (전투 멈춤) */
  done: boolean;
  /** 자동 조종을 쓸 수 있는 장면인지 (보스 전부 이어서) */
  pilotOk: boolean;
  /** 이 장면에서 띄운 처음 한 번 배너 (실제 플레이의 '본 배너'와 따로) */
  seen: Set<string>;
}
/** 예전(2D) 화면의 월드 카메라 바탕색 */
const FLAT_BACKGROUND = '#0b0d14';
/** 3D 화면: 시전하고 이만큼(초) 안에 본 시전만 베기 동작으로 시작 */
const CUT_START_WINDOW = 0.3;
/** 진짜 그림이 붙어 있는지 (늦게 받는 그림이 없으면 Phaser가 초록 빈 상자를 붙임) */
const hasTexture = (o: Phaser.GameObjects.Sprite): boolean => o.texture.key !== '__MISSING';
/** 3D 화면: 적 머리와 체력바 사이 (px) */
const STAGE_BAR_GAP = 7;
/** 쓰러졌을 때 캐릭터를 눕히는 각도(도) */
const DOWN_ANGLE = 80;
/** 시전 중에도 시작 방향을 유지하는 동작 (돌진은 정해진 방향으로 달림) */
const FIXED_AIM_MOTIONS = ['dash'];
/** 이동 방향과 바라보는 방향의 cos이 이보다 작으면 뒷걸음 (달리기 동작을 거꾸로) */
const BACKPEDAL_COS = -0.35;
/** wakeup 시트에서 누워 있는 프레임 번호 (2dimg2motion 핵심 자세 02) */
const WAKE_DOWN_FRAME = 2;
/** 보스 이름·남은 줄 글이 바 아래로 떨어지는 거리 (전체 막대·무력화·보호막 게이지 자리) */
const BOSS_LABEL_GAP = 9;

const DEFAULT_TEXT_COLOR = '#e8ecf4';
/** 궁극기 쿨타임 (data/ultimates.json) */
const sandboxConfig_ultimateCooldown = (data: GameData) => data.raw.ultimates.cooldown;
/** HUD에 보이는 키 이름 (Phaser 키 코드 → 화면 표시) */
const KEY_LABELS: Record<string, string> = { ONE: '1', TWO: '2', THREE: '3', FOUR: '4', SPACE: 'Space', ENTER: 'Enter', ESC: 'Esc', SHIFT: 'Shift', F: 'F' };
const hex = (color: string) => parseInt(color.slice(1), 16);

/** 시드 고정 난수 (바닥 무늬가 매번 같게) */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** 시전 합계 (ExpeditionScene.damageTotals) */
interface DamageTotal {
  sum: number;
  hits: number;
  last: number;
  byEnemy: Map<number, number>;
  x: number;
  y: number;
  bonus: boolean;
  ultimate: boolean;
  /** 이 합계에 들어간 원래 시전 번호들 (피해가 남았는지 확인용) */
  roots: Set<number>;
  /** 연타 합계 (쿨타임 없는 스킬을 이어 쓰는 동안 한 합계) */
  chain: boolean;
  /** 연타 합계로 떠 있는 글, 그 글에 보이는 값, 마지막으로 튄 시각(ms) */
  live?: ActiveTotal;
  shown?: number;
  bumpAt?: number;
}

/** 떠 있는 합계 글: 대상, 원래 자리(월드), 뜬 시각(ms), 사라지는 중인지, 연타가 이어지는 중인지(떠오르지 않고 머묾) */
interface ActiveTotal {
  text: Phaser.GameObjects.Text;
  enemyId: number;
  x: number;
  y: number;
  born: number;
  fading: boolean;
  hold: boolean;
}

interface EnemyView {
  sprite: Phaser.GameObjects.Sprite;
  /** 보스 외곽선: 같은 그림을 이펙트 위 층에 외곽 빛만 그림 (bossClarity.outlineKinds) */
  outline?: Phaser.GameObjects.Sprite;
  barFrame: Phaser.GameObjects.Image;
  lastX: number;
  lastY: number;
  /** 이 월드 시각까지 공격 동작 재생 중 (걷기·대기로 덮지 않음) */
  attackUntil?: number;
  /** 마지막으로 맞은 시각(ms)과 방향 (순간 정지·번쩍임·밀림), 마지막 타격 이펙트 시각(ms) */
  hitAt?: number;
  hitAngle?: number;
  hitFxAt?: number;
  /** 마지막으로 맞은 시전 (타격음 중복 방지) */
  sfxCast?: number;
  /** 마지막으로 번쩍·멈춘 시각(ms) (연사할 때 계속 하얗게 보이지 않게) */
  flashAt?: number;
  /** 피격 흰빛 덮개 (적 그림과 같은 프레임을 흰색으로) */
  flash?: Phaser.GameObjects.Sprite;
  /** 정예 이름표 (특성 이름, 피해 숫자 카메라에 그림) */
  label?: Phaser.GameObjects.Text;
}

/** 쓰러진 잡몹 그림 (날아가며 사라짐, 그림만) */
interface Corpse {
  sprite: Phaser.GameObjects.Sprite;
  flash: Phaser.GameObjects.Sprite;
  x: number;
  y: number;
  angle: number;
  spin: number;
  start: number;
}

interface SlotView {
  key: string;
  skillId?: string;
  /** 궁극기 슬롯 (R) */
  ultimate?: boolean;
  frame: Phaser.GameObjects.Image;
  icon?: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  cooldownText: Phaser.GameObjects.Text;
  /** 훈련장 자리 (키 순서대로 한 줄) */
  home: { x: number; y: number };
  /** 키 글자 (훈련장) */
  keyText: string;
  /** 출정에서 쓰지 않는 슬롯 (숨김) */
  hidden?: boolean;
}

/** 커널 프로그램 연출: 번쩍임 시간(ms), 펄스 고리가 퍼지는 시간(초) */
const PROGRAM_FLASH_MS = 180;
const PROGRAM_RING_SECONDS = 0.35;

export class ExpeditionScene extends Phaser.Scene {
  private readonly controller: SkillController;
  private world!: World;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private autoRotation = false;
  /** 자동 이동: 방향키를 누르지 않는 동안 이동하며 싸우는 움직임(combatMovement)을 흉내 */
  private autoMove = false;
  /** 저장 시간 배속 (기록 구간에서만): 켜짐, 고른 단계(flux.speeds의 번호), 이번 프레임에 실제로 돈 배속 */
  private fluxOn = false;
  private fluxIndex = 0;
  private fluxSpeedNow = 1;
  /** 타임 플럭스 판을 마우스로 누른 것 (다음 프레임 입력 처리에서 키와 같이 씀) */
  private fluxClicks: FluxClick[] = [];
  /** 자동 조종 중 막힌 관문을 다시 도전할 시각 (월드 시각, 없으면 null) */
  private autoRetryAt: number | null = null;
  /** 장착한 커널 프로그램 (다이브에서만), 펄스 고리 연출 (월드 시각) */
  private program: ProgramRunner | null = null;
  /** 자동 조종 중 연달아 실패한 방화벽 수 (커널 자동화의 자동 로그아웃 기준) */
  private pilotFails = 0;
  private programRing: { x: number; y: number; radius: number; at: number } | null = null;

  /**
   * 배속·자동 조종 중: 이펙트·피해 숫자·타격감·효과음을 그리지 않음 (한 프레임에 수십 걸음이 몰려 화면을 덮고 느려지지 않게). 판정과 무관.
   * 보스 전부 이어서의 자동 조종은 손을 대신할 뿐이라 화면·소리·규칙이 직접 할 때와 똑같음 (2026-12-25 사용자)
   */
  private get fluxLite(): boolean {
    return (this.fluxOn || (this.autoMove && !this.spot)) && !!this.expedition;
  }
  /** 탭이 가려져도 진행할지 (임시조치, background.ts): 효과음이 나는 자동 조종만. 직접 조작 중이거나 효과음이 없는 다이브 자동 조종·오버클럭은 전처럼 멈춤 */
  get runsHidden(): boolean {
    return this.autoMove && !this.fluxLite;
  }
  /** 장면 바로가기 (디버그 패널): 진행 중인 장면 */
  private spot: SpotPlay | null = null;
  private aimAngle = 0;
  /** 실제로 움직인 방향 (시전 중 걷기에서 뒷걸음 판정) */
  private moveAngle = 0;
  /** 달리기 동작을 거꾸로 재생 중인지 (뒷걸음) */
  private runReversed = false;
  /** 공격 중(스킬 키를 누르거나 자동 로테이션)에 벨 대상이 있으면, 이동 중에도 캐릭터가 공격 방향을 바라봄 */
  private faceAim = false;
  private activeDamageTexts = 0;

  private player!: Phaser.GameObjects.Sprite;
  private playedCast = 0;
  /** 캐릭터 시전 연출 (visuals.json castFx): 지금 그리는 것들과 마지막으로 연출을 붙인 시전 번호 */
  private castFx: { def: CastFxDef; start: number; until: number; angle: number; x: number; y: number; focusId?: number; castNo: number }[] = [];
  /** 궁극기 분신 그림 (sim 도형의 ghost) */
  private phantomPool: Phaser.GameObjects.Sprite[] = [];
  private castFxNo = 0;
  /** 궁극기 화면 연출: 시작·마무리·끝 시각(월드 시간), 마무리를 이미 했는지 */
  private ultShow: { start: number; hitsFrom: number; hitsUntil: number; finishAt?: number; end: number; finished: boolean; shaking: boolean } | null = null;
  /** 궁극기 시간 정지 동안 월드를 흑백으로 (평소에는 꺼 둠) */
  private timeStopFilter: Phaser.Filters.ColorMatrix | null = null;
  private dimG!: Phaser.GameObjects.Graphics;
  private bannerName!: Phaser.GameObjects.Text;
  private bannerSub!: Phaser.GameObjects.Text;
  /** 순간 정지가 끝나는 실제 시각(ms) */
  private hitstopUntil = 0;
  private lastFlashAt = -Infinity;
  /** 이미 띄운 안내 배너 키 (처음 한 번만, once) */
  private seenThisDive = new Set<string>();
  /** 적마다 마지막으로 맞은 월드 시각 (회전 베기 중 바라볼 방향) */
  private recentHits = new Map<number, number>();
  /** 다음 잔상을 남길 월드 시각 */
  private ghostNext = 0;
  private evadeNext = 0;
  private bossTrailNext = 0;
  /** 궁극기 버프 연격 수 표시와 마지막으로 표시한 수 */
  private buffText!: Phaser.GameObjects.Text;
  private buffShown = -1;
  private enemies = new Map<number, EnemyView>();
  /** 도형 이펙트, 그림자, 체력바 채움 */
  private shadowG!: Phaser.GameObjects.Graphics;
  /** 피해·DPS 숫자를 옵션의 숫자 표기로 (src/game/settings.ts) */
  private num(n: number): string {
    return fmt(n);
  }
  /** 피해 숫자 전용 카메라와, 지금 만드는 글이 피해 숫자인지 (그 카메라에만 보이게) */
  private textCam!: Phaser.Cameras.Scene2D.Camera;
  private addingDamageText = false;
  /** 이 시각까지 카메라를 돌진용으로 느리게 따라감 */
  private dashCamUntil = 0;
  /** 카메라가 따라가는 지점 (캐릭터, 보스를 조준하면 캐릭터와 보스 사이)과 조준한 보스 */
  private readonly camAnchor = { x: 0, y: 0 };
  private camFocus: SimEnemy | undefined;

  /** 3D 전투 화면 (V3): 캐릭터·적·거리·위험 표시를 three.js 캔버스(이 캔버스 아래)에 그림. 불러오기 전이거나 옵션이 예전 화면이면 null */
  private stage: Stage3D | null = null;
  /** 불러온 무대 (옵션을 바꿔도 다시 만들지 않음) */
  private loadedStage: Stage3D | null = null;
  private stageLoading = false;
  /** 3D 화면에서는 숨기는 예전 바닥·건물·소품 */
  private readonly flatScenery: Phaser.GameObjects.GameObject[] = [];
  /** 3D 화면 동안 떼어 둔 월드 카메라 필터 (번짐·비네트는 무대가 직접 함) */
  private heldFilters: { list: Phaser.Filters.Controller[]; saved: Phaser.Filters.Controller[] }[] = [];
  private phantomFrames: PhantomFrame[] = [];
  private stageTime = 0;
  /** 캐릭터가 바라보는 방향 (drawPlayer가 정함) */
  private heroAngle = 0;
  /** 동시 키 입력: 시전 중에 새로 누른 스킬(입력 버퍼, 그 시각)과 누르고 있는 스킬 키의 누른 순서 (나중에 누른 것이 뒤) */
  private bufferedSkill: { skillId: string; at: number } | null = null;
  private heldOrder: string[] = [];
  /** 피해 합계: 시전마다(잔상·잔영은 원래 시전, 궁극기는 한 번 전체) 합, 타격 수, 마지막 타격 시각, 주 대상(가장 많이 맞은 적), 보너스·궁극기 여부 */
  /** 보스 몸 상자 (월드 좌표, 보스가 없으면 null) */
  private bossBody: Phaser.Geom.Rectangle | null = null;
  /** 떠 있는 합계 글: 대상, 원래 자리(월드), 뜬 시각(ms), 밀려나 사라지는 중인지 */
  private activeTotals: ActiveTotal[] = [];
  /** 키: 시전 번호(원래 시전), 쿨타임 없는 스킬은 'chain:스킬'(이어 쓰는 동안 한 합계) */
  private damageTotals = new Map<number | string, DamageTotal>();
  /** 손 조작 신호 (바닥) */
  private bandG!: Phaser.GameObjects.Graphics;
  /** 캐릭터 위에 그리는 손 조작 신호 (반전 베기 화살표) */
  private cueTopG!: Phaser.GameObjects.Graphics;
  private airG!: Phaser.GameObjects.Graphics;
  private barG!: Phaser.GameObjects.Graphics;
  private hudG!: Phaser.GameObjects.Graphics;
  /** 구르기·기상기 쿨타임 (스킬바 위 가운데) */
  private moveCdText!: Phaser.GameObjects.Text;
  /** 체력바 안 숫자 (HP 지금 / 최대) */
  private playerHpText!: Phaser.GameObjects.Text;
  /** 스킬 슬롯 바탕·테두리 (아이콘 아래 층) */
  private slotFrameG!: Phaser.GameObjects.Graphics;
  /** 이펙트 스프라이트 묶음 (매 프레임 다시 배치) */
  private fxPool: Phaser.GameObjects.Sprite[] = [];
  private slots: SlotView[] = [];
  private info!: Phaser.GameObjects.Text;
  private bossFrame!: Phaser.GameObjects.Image;
  private bossFill!: Phaser.GameObjects.Image;
  private bossName!: Phaser.GameObjects.Text;
  /** 보스 체력바 오른쪽: 남은 줄 ×N · 남은 체력 % */
  private bossLines!: Phaser.GameObjects.Text;
  /** 보스 체력바 흰 잔상이 따라가는 체력 (깎인 만큼 잠깐 남음) */
  private bossTrailHp: number | null = null;
  /** HUD 전용 카메라 (기준 화면 좌표 그대로, 월드 카메라와 같은 배율) */
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  /** createHud 중에 만든 객체는 HUD 카메라에만, 나머지는 월드 카메라에만 그림 */
  private buildingHud = false;

  /** 공격 방향을 정할 때 보는 거리: 스킬 사거리 중 가장 긴 것 */
  private readonly maxSkillRange: number;

  /** 출정 HUD (출정 카드·깊이·구매 카드·안내 배너·방향/귀환 창, expeditionHud.ts). 출정에서만 보임 */
  private hud: ExpeditionHud | null = null;
  /** 출정: 왼쪽 아래 조작 안내 */
  private keysText!: Phaser.GameObjects.Text;
  /** 귀환 확인 창을 띄운 중 (그동안 멈춤) */
  /** 왼쪽 위 정보 글의 줄바꿈 폭: 보스 체력바가 있을 때 (없으면 화면 폭까지) */
  private infoWrap = 0;
  /** 무결성 붕괴: 이 시각(ms)에 로그아웃 화면으로 (안내를 잠깐 보여 줌) */
  private breachAt: number | null = null;
  /** 이번 출정에서 '새 기록' 안내를 했음 */
  private recordAnnounced = false;
  /** 이번 도전 출정에서 목표 깊이 도달을 알렸는지 */
  private challengeAnnounced = false;
  /** 축척 카메라 배율: 지금 값과 목표 (축척이 바뀌면 부드럽게 물러남) */
  private cameraScale = 1;
  private cameraScaleTarget = 1;
  /** 훈련장 평가 (디버그 패널의 세팅, 없으면 모든 스킬 기본 상태) */
  trainingEvaluation: Evaluation | null = null;
  /** 융합 체험 훈련장 (2026-12-08): 지금 주력 스킬에 섞어 볼 상대 스킬들, 지금 상대 순번, 펌웨어 버전 */
  /**
   * 융합 체험 상태: on 융합 켜짐(끄면 같은 배치에서 비교), dps 켜짐/꺼짐일 때 마지막으로 잰 평균 DPS (상대·버전·배치가 바뀌면 지움),
   * fused/total 이번 측정에서 혼종이 준 피해 / 모든 피해
   */
  private fusionLab: { partners: string[]; index: number; version: number; on: boolean; dps: { on?: number; off?: number }; fused: number; total: number } | null = null;
  /** 적 공격 예고 (바닥) */
  private telegraphG!: Phaser.GameObjects.Graphics;
  /** 도는 공격의 화살표 (빔·불길 그림에 가리지 않게 이펙트 위) */
  private rotateG!: Phaser.GameObjects.Graphics;
  /** 적 공격 판정 이펙트 (예고 자리에 떨어지는 실제 공격): 번쩍임 그래픽, 스프라이트, 진행 중인 판정 */
  private impactG!: Phaser.GameObjects.Graphics;
  /** 달리기 재생 속도용: 지난 프레임의 플레이어 자리·시각, 부드럽게 한 이동 속도(px/초) */
  private lastPlayerX = 0;
  private lastPlayerY = 0;
  private lastPlayerT = 0;
  private playerSpeed = 0;
  /** 구르기 동작을 재생한 구르기 (구를 때마다 처음부터) */
  private playedDodge = -1;
  private impactPool: Phaser.GameObjects.Sprite[] = [];
  private attackImpacts: { impact: AttackImpact; start: number; spots?: { x: number; y: number }[] }[] = [];
  /** 개별 피해 숫자 초당 상한용 남은 몫과 마지막 계산 시각(ms) */
  private numberTokens = 0;
  private numberTokensAt = 0;
  /** 타격 이펙트 (공격 방향 불꽃 + 작은 충격파) */
  private hitFx: { x: number; y: number; angle: number; scale: number; start: number }[] = [];
  /** 쓰러진 잡몹 그림 (처치 타격감, 그림만) */
  private corpses: Corpse[] = [];
  /** 보스 사망 연출: 그 자리에 남은 보스 그림(sprite)과 하얀 덮개(flash), 터뜨린 폭발 수 */
  private bossDeath: { sprite: Phaser.GameObjects.Sprite; flash: Phaser.GameObjects.Sprite; x: number; y: number; w: number; h: number; sx: number; sy: number; start: number; bursts: number; final: boolean } | null = null;
  /** 지금(마지막) 방화벽 보스의 적 ID */
  private gateBossId: number | null = null;
  /** 적 이펙트 (순간이동·지원·소환) */
  private enemyFx: (EnemyFxEvent & { start: number })[] = [];
  /** 흡혈 회복 숫자: 모은 회복량, 마지막으로 띄운 시각(ms) */
  private healAccum = 0;
  private healShownAt = 0;
  /** 적 보호막 (월드) */
  private gimmickG!: Phaser.GameObjects.Graphics;
  /** 플레이어가 맞은 피해 숫자 (떠오르며 사라짐) */
  private hurtTexts: { text: Phaser.GameObjects.Text; x: number; y: number; start: number }[] = [];
  /** 적 공격 동작을 시작한 예고 (같은 예고에 한 번만 재생) */
  private attackAnimFor = new Map<number, number>();

  /** meta: 영구 진행 저장과 출정 (있으면 귀환 화면에서 시작하고 출정·훈련장을 오감) */
  constructor(
    private readonly gameData: GameData,
    private readonly meta?: MetaStore,
  ) {
    super('ExpeditionScene');
    this.controller = new SkillController(gameData);
    this.maxSkillRange = Math.max(...[...gameData.skills.values()].map((s) => s.range));
  }

  /** 진행 중인 출정 (없으면 훈련장) */
  private get expedition(): Expedition | null {
    return this.meta?.expedition ?? null;
  }

  /** 디버그 패널: 지금 화면의 최종 수치 (출정이면 출정 평가, 훈련장이면 훈련장 세팅) */
  currentEvaluation(): Evaluation | null {
    return this.controller.evaluation;
  }

  /** 일시 정지 메뉴 (Esc): 다이브 = 로그아웃 확인까지, 훈련장·융합 체험 = 훈련장 토글 탭 */
  private openPause(): void {
    const ctl = sandboxConfig.controls;
    const ex = this.expedition;
    const meta = this.meta;
    const optionsKey = ctl.options;
    if (ex && meta) {
      const st = ex.state;
      const challenge = activeChallenge(meta.baseFile, meta.state);
      const leave: MenuAction = { label: '장면 끝내기', key: 'L', hint: '평가하고 나가기 · 실제 진행은 그대로', run: () => this.endSpot('quit') };
      const logout: MenuAction = { label: '로그아웃', key: 'L', hint: '코어를 받고 다이브를 끝냄', danger: true, confirm: () => this.logoutConfirm(), run: () => this.exitToReturn() };
      openMenu({
        tag: 'DIVE // PAUSED',
        title: '일시 정지',
        subtitle: `${this.skillName(st.skillId)} · 깊이 ${st.depth} · ${scaleAt(ex.file, st.depth).name}${challenge ? ` · 도전: ${challenge.name}` : ''}`,
        actions: [this.spot ? leave : logout],
        controls: this.controlsHelp(),
        optionsKey,
      });
      return;
    }
    const title = this.fusionLab ? '융합 체험' : '훈련장';
    openMenu({
      tag: 'TRAINING // PAUSED',
      title,
      subtitle: '진행에 영향을 주지 않는 연습 공간',
      actions: meta ? [{ label: '로그아웃 화면으로', key: 'L', hint: `${title} 나가기`, run: () => this.exitToReturn() }] : [],
      extra: { title: '훈련장', rows: this.trainingRows() },
      controls: this.controlsHelp(),
      optionsKey,
    });
  }

  /** 로그아웃 확인 화면: 지금 로그아웃하면 받는 코어 (HUD 예상 코어와 같은 식 = 실제 정산) */
  private logoutConfirm(): MenuConfirm {
    const meta = this.meta!;
    const ex = this.expedition!;
    const file = ex.file;
    const st = ex.state;
    const best = skillProgress(meta.state, st.skillId).bestDepth;
    const soul = Math.floor(soulForDive(file, st.maxDepth, ex.integrityLost, best, st.time, st.bossSoul ?? 0) * kernelSoulMult(meta.file, meta.state.kernel));
    const record = st.maxDepth > best;
    const lines: MenuConfirm['lines'] = [{ text: soul > 0 ? `코어 +${fmt(soul)}` : `코어 없음 (깊이 ${file.soul.minDepth}부터)`, tone: soul > 0 ? 'soul' : 'dim' }];
    if (ex.integrityLost > 0) lines.push({ text: `무결성 ${ex.integrityLost} 손실 · 코어 -${Math.round(file.integrity.soulLoss * ex.integrityLost * 100)}%`, tone: 'warn' });
    if (!record) lines.push({ text: `기록 ${best}을 못 넘음 · 진행 시간 비례 ${Math.round(repeatFactor(file, st.time) * 100)}% (${Math.round(file.soul.repeatSeconds / 60)}분이면 전부)`, tone: 'dim' });
    lines.push({ text: '남는 것 — 코어 · 기록 · 해금' }, { text: '사라지는 것 — 이번 다이브의 구매 · 데이터', tone: 'dim' });
    return { title: '로그아웃할까요?', sub: `이번 다이브 최고 깊이 ${st.maxDepth}${record ? ' · 새 기록' : ''}`, lines, yes: '로그아웃' };
  }

  /** 조작법 화면: 지금 화면에서 쓰는 키 */
  private controlsHelp(): MenuControls[] {
    const ctl = sandboxConfig.controls;
    const k = (key: string) => this.keyLabel(key);
    const ex = this.expedition;
    const out: MenuControls[] = [{ title: '전투', keys: [['← ↑ ↓ →', '이동'], [k(ctl.dodge), '구르기 (쓰러졌을 때는 기상기)'], [k(ctl.ultimateKey), '궁극기 (극의 뒤)']] }];
    if (ex) {
      const skill = ex.state.skillId;
      const hand = ctl.skillKeys[skill];
      const mech = this.gameData.skills.get(skill)?.mechanics?.a?.type;
      if (hand && (mech === 'charge' || mech === 'finisher')) out[0]!.keys.push([k(hand), mech === 'charge' ? '차징 (방화벽에서 누르고 있기)' : '결정타 (방화벽에서 마지막 타격 순간)']);
      if (this.program) out[0]!.keys.push([k(ctl.program), `커널 프로그램 · ${this.program.def.name}`]);
      out.push({ title: '구매', keys: [[ctl.buyKeys.map(k).join(' '), '라인 한 개 구매'], [`${k(ctl.buyMaxModifier)} + 숫자`, '살 수 있는 만큼'], [k(ctl.toggleAutoBuy), '자동 구매 켜기/끄기 (해금 뒤)']] });
      out.push({ title: '방화벽', keys: [[k(ctl.retryRun), '방화벽 다시 도전']] });
      out.push({ title: '기록 구간', keys: [[k(ctl.autoMove), '자동 조종'], [k(ctl.fluxToggle), '오버클럭 켜기/끄기'], [k(ctl.fluxSpeed), '오버클럭 단계']] });
    } else {
      out[0]!.keys.push([Object.values(ctl.skillKeys).map(k).join(' '), '스킬']);
      out.push({ title: '훈련장', keys: [[ctl.modeKeys.map(k).join(' '), '배치 바꾸기'], [k(ctl.autoMove), '자동 이동']] });
      if (this.fusionLab) out.push({ title: '융합 체험', keys: [[k(ctl.fusionNext), '융합 상대 바꾸기'], [k(ctl.fusionVersion), '펌웨어 버전'], [k(ctl.fusionToggle), '융합 켜기/끄기']] });
    }
    out.push({ title: '메뉴', keys: [[k(ctl.exitToHub), '일시 정지 메뉴']] });
    return out;
  }

  /** 훈련장 Esc 메뉴의 토글 줄 (예전 단축키 T·V·M·H·G) */
  private trainingRows(): MenuRow[] {
    const onOff = (label: string, get: () => boolean, set: (v: boolean) => void, hint?: string): MenuRow => ({
      label,
      ...(hint ? { hint } : {}),
      values: [
        { label: '켜짐', active: get, pick: () => set(true) },
        { label: '꺼짐', active: () => !get(), pick: () => set(false) },
      ],
    });
    const world = this.world;
    return [
      onOff('자동 시전', () => this.autoRotation, (v) => (this.autoRotation = v)),
      onOff('자동 이동', () => this.autoMove, (v) => (this.autoMove = v)),
      onOff('적 이동', () => world.enemyMovement, (v) => (world.enemyMovement = v)),
      onOff('적 공격', () => world.threats, (v) => {
        if (world.threats === v) return;
        world.threats = v;
        world.resetPlayerHealth();
      }, '켜면 체력 가득'),
      { label: 'DPS 측정', values: [{ label: '초기화', active: () => false, pick: () => world.resetMeter() }] },
    ];
  }

  /** 디버그 패널: 출정 상태(기·라인 개수·방향)를 직접 바꾼 뒤 평가·카메라를 다시 맞춤 */
  debugRefresh(): void {
    const ex = this.expedition;
    if (!ex) return;
    ex.refresh();
    this.applyEvaluation(ex.evaluation);
    this.cameraScaleTarget = ex.scale().camera;
    this.meta?.touch();
  }

  /** 디버그 패널: 출정 깊이를 바로 바꿈 */
  debugJump(depth: number): void {
    const ex = this.expedition;
    if (!ex || !this.world) return;
    this.clearEnemies();
    this.handleExpeditionEvents(ex.jumpTo(this.world, depth));
  }

  /** 디버그 패널: 훈련장 세팅 (출정 중이 아니면 바로 적용) */
  setTrainingEvaluation(ev: Evaluation): void {
    this.trainingEvaluation = ev;
    if (!this.expedition) this.applyEvaluation(ev);
  }

  /** 디버그 패널: 스킬·궁극기 쿨타임 초기화 */
  resetCooldowns(): void {
    this.controller.resetCooldowns();
  }

  applyEvaluation(ev: Evaluation, resetMeter = true): void {
    this.controller.setEvaluation(ev);
    this.layoutSlots();
    // 생존 능력치 (다음 판부터 체력에 반영)
    this.world?.setPlayerUtility(ev.character.utility);
    this.world?.setLifestealReference(ev.combatPower);
    // 이전 장비로 잰 피해가 섞이지 않도록 측정 초기화 (씬 생성 전이면 world가 아직 없음)
    if (resetMeter) this.world?.resetMeter();
  }

  preload(): void {
    for (const [key, s] of Object.entries(manifest)) {
      if (isLateSheet(key)) continue;
      this.load.spritesheet(key, `assets/sprites/${s.file}`, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
    }
    preloadAudio(this);
  }

  /** 늦게 받는 큰 그림 (이펙트·적) */
  private lateSheets!: LateSheets;

  /** 이 스킬들로 싸울 때 쓰는 큰 그림을 뒤에서 받아 둠 (빠진 것은 그릴 때 받음). 적 그림은 예전 화면에서만 씀 */
  private warmSheets(skillIds: string[]): void {
    // 3D 화면은 이펙트와 적을 그림 없이 그림. 예전 화면으로 바꾸면 그릴 때 받음
    if (getBattleView() === '3d') return;
    const ults = this.gameData.raw.ultimates.ultimates;
    const keysOf = (list: typeof ults) => list.flatMap((u) => [u.fx, u.finishFx, ...Object.values(ultimateFxKeys(u))]);
    const mine = new Set(keysOf(ults.filter((u) => skillIds.includes(u.skillId))));
    const others = new Set(keysOf(ults.filter((u) => !skillIds.includes(u.skillId))));
    const variants = skillIds.flatMap((id) => Object.values(V.variants[id] ?? {}).flatMap((m) => Object.values(m ?? {}).flatMap((d) => (d?.sheet ? [d.sheet] : []))));
    const shared = Object.entries(V.fx).flatMap(([key, d]) => (mine.has(key) || !others.has(key) ? [d.sheet] : []));
    const enemies = Object.keys(manifest).filter((k) => k.startsWith('enemy_'));
    this.lateSheets.warm([...enemies.filter((k) => !k.includes('_attack_')), ...variants, ...shared, ...enemies.filter((k) => k.includes('_attack_'))]);
  }

  /**
   * 화면 확대 배율 (게임 좌표 1칸 = 캔버스 몇 픽셀). 캔버스는 화면에 들어가는 가장 큰 크기를 모니터 실제 픽셀로 만든 것(main.ts)이고
   * 카메라가 이 배율(소수 가능)로 확대합니다. 글자는 캔버스 해상도 그대로 그려져 깨지지 않습니다.
   */
  private get pixelZoom(): number {
    return this.scale.height / V.view.height;
  }

  /** 옵션에 맞춰 3D 화면을 불러오거나 켜고 끔. 못 불러오면 예전 화면 그대로 */
  private async syncBattleView(): Promise<void> {
    const want = getBattleView() === '3d';
    if (want && !this.loadedStage) {
      if (this.stageLoading) return;
      this.stageLoading = true;
      try {
        const { Stage3D } = await import('../render3d/stage');
        const { width, height } = sandboxConfig.arena;
        const stage = new Stage3D(V.stage3d, { width, height, margin: V.arena.cameraMargin });
        stage.canvas.id = 'stage3d';
        this.game.canvas.parentElement!.prepend(stage.canvas);
        this.loadedStage = stage;
      } catch (e) {
        console.error('3D 전투 화면을 불러오지 못해 예전 화면으로 그립니다.', e);
      }
      this.stageLoading = false;
      return this.syncBattleView();
    }
    const next = want ? this.loadedStage : null;
    if (next === this.stage) return;
    this.stage = next;
    this.applyBattleView();
  }

  private applyBattleView(): void {
    const on = !!this.stage;
    const cam = this.cameras.main;
    this.loadedStage?.clear();
    this.loadedStage?.setVisible(on && this.scene.isActive());
    for (const o of this.flatScenery) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(!on);
    for (const o of [this.player, this.shadowG, this.telegraphG]) o.setVisible(!on);
    if (on) {
      cam.setBackgroundColor('rgba(0,0,0,0)');
      this.heldFilters = [cam.filters.external.list, cam.filters.internal.list].map((list) => ({ list, saved: list.splice(0) }));
    } else {
      cam.setBackgroundColor(FLAT_BACKGROUND);
      for (const h of this.heldFilters) h.list.push(...h.saved);
      this.heldFilters = [];
    }
    // 빛처럼 더하는 그림: 투명한 캔버스에서는 알파를 건드리지 않고 색만 더해야 아래 3D 화면에 더해져 보임
    const renderer = this.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    if (renderer.gl) {
      const { ONE, ZERO, DST_ALPHA } = renderer.gl;
      renderer.blendModes[Phaser.BlendModes.ADD]!.func = on ? [ONE, ONE, ZERO, ONE] : [ONE, DST_ALPHA, ONE, DST_ALPHA];
    }
    this.applyZoom();
  }

  /** 3D 무대에 이번 프레임의 전투 상태를 넘김 */
  private syncStage(): void {
    const { stage, world } = this;
    if (!stage) return;
    const p = world.player;
    const now = world.time;
    const last = this.controller.lastCast;
    const down = world.isDown() || p.dead;
    const { wakeFallTime, wakeRiseTime } = V.player;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const roll = now < p.dodgeUntil ? clamp(1 - (p.dodgeUntil - now) / world.config.threat.dodge.duration) : null;
    stage.sync({
      time: now,
      dt: Math.max(0, now - this.stageTime),
      hero: {
        x: p.x,
        y: p.y,
        angle: roll === null ? this.heroAngle : p.facing,
        cast: last && now - last.at < CUT_START_WINDOW ? { no: last.castNo, seconds: last.castTime } : null,
        roll,
        floored: down ? clamp((now - p.downAt) / wakeFallTime) : p.downAt > -Infinity && p.downUntil >= p.downAt ? clamp(1 - (now - p.downUntil) / wakeRiseTime) : 0,
        hurt: now < p.hurtUntil,
        alpha: now < p.phaseUntil ? sandboxConfig.effects.blinkPlayerAlpha : 1,
        evade: world.evading() ? V.player.evade : null,
      },
      enemies: world.enemies,
      telegraphs: world.telegraphs,
      hazards: world.hazards,
      phantoms: this.phantomFrames,
      groggy: this.groggyBoss(),
      lite: this.fluxLite,
    });
    this.stageTime = now;
  }

  /** Phaser 월드 카메라와 같은 자리를 3D로 그림 (흔들림까지 같게) */
  private renderStage(): void {
    const { stage } = this;
    if (!stage) return;
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    const at = cam.matrixCombined.applyInverse(width / 2, height / 2);
    stage.setView(at.x, at.y, width / 2 / cam.zoomX, height / 2 / cam.zoomY);
    stage.render();
  }

  /** 글자를 확대 배율만큼 높은 해상도로 그려 캔버스 픽셀과 1:1로 맞춤 */
  private textStyle(size: number, color = DEFAULT_TEXT_COLOR): Phaser.Types.GameObjects.Text.TextStyle {
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, stroke: '#0b0d14', strokeThickness: 2, resolution: this.pixelZoom };
  }

  /** 캔버스 크기가 바뀌면 두 카메라의 배율과 글자 해상도를 다시 맞춤 */
  private applyZoom(): void {
    const z = this.pixelZoom;
    const { width, height } = this.scale;
    // 월드·피해 숫자 카메라는 축척 단계만큼 물러남 (HUD는 그대로)
    const world = z * this.cameraScale;
    this.cameras.main.setSize(width, height).setZoom(world);
    this.uiCam.setSize(width, height).setZoom(z).centerOn(V.view.width / 2, V.view.height / 2);
    this.textCam.setSize(width, height).setZoom(world);
    this.stage?.resize(width, height, `${width * this.scale.zoom}px`, `${height * this.scale.zoom}px`);
    for (const obj of this.children.list) if (obj instanceof Phaser.GameObjects.Text) obj.setResolution(z);
  }

  create(): void {
    const cfg = sandboxConfig;
    this.world = new World(cfg, cfg.modes[0]!.id);
    this.world.reseed(Math.random() * 1e6);
    if (this.controller.evaluation) {
      this.world.setPlayerUtility(this.controller.evaluation.character.utility);
      this.world.setLifestealReference(this.controller.evaluation.combatPower);
    }
    // 피해 숫자 전용 카메라 (월드 카메라를 그대로 따라가되 블룸·비네트가 없어, 숫자가 이펙트 위에 또렷하게). HUD 카메라보다 먼저 그림
    this.textCam = this.cameras.add(0, 0, this.scale.width, this.scale.height);
    this.uiCam = this.cameras.add(0, 0, this.scale.width, this.scale.height);
    this.events.on(Phaser.Scenes.Events.ADDED_TO_SCENE, (obj: Phaser.GameObjects.GameObject) => {
      if (this.addingDamageText) {
        this.cameras.main.ignore(obj);
        this.uiCam.ignore(obj);
        return;
      }
      (this.buildingHud ? this.cameras.main : this.uiCam).ignore(obj);
      this.textCam.ignore(obj);
    });
    this.applyZoom();
    this.scale.on(Phaser.Scale.Events.RESIZE, () => this.applyZoom());
    // 외형(캐릭터·염색): 플레이어 시트 앞부분을 정하고 염색 사본을 만든 뒤 애니메이션을 만듦
    applyAppearance(this, loadAppearance());
    this.createAnims();
    this.lateSheets = new LateSheets(this.textures, (key) => this.createSheetAnims(key));
    const before = new Set(this.children.list);
    this.createFloor();
    this.createEnvironment();
    this.flatScenery.push(...this.children.list.filter((o) => !before.has(o)));
    this.cameras.main.setBackgroundColor(FLAT_BACKGROUND);

    this.shadowG = this.add.graphics().setDepth(DEPTH.shadow);
    this.telegraphG = this.add.graphics().setDepth(DEPTH.groundFx);
    this.rotateG = this.add.graphics().setDepth(DEPTH.fx + 2);
    this.impactG = this.add.graphics().setDepth(DEPTH.groundFx).setBlendMode(Phaser.BlendModes.ADD);
    this.gimmickG = this.add.graphics().setDepth(DEPTH.fx - 2);
    // 손 조작 신호(띠·고리·약점 축): 바닥 이펙트와 같은 높이, 빛처럼 더해 그림
    this.bandG = this.add.graphics().setDepth(DEPTH.groundFx).setBlendMode(Phaser.BlendModes.ADD);
    this.cueTopG = this.add.graphics().setDepth(DEPTH.fx + 1);
    // 궁극기 때 월드를 어둡게 (이펙트보다 아래라 이펙트는 밝게 남음)
    this.dimG = this.add.graphics().setDepth(DEPTH.fx - 1);
    this.airG = this.add.graphics().setDepth(DEPTH.fx);
    this.barG = this.add.graphics().setDepth(DEPTH.fx + 1);

    const idle = playerSheet(V, 'idle', 'right');
    this.player = this.add.sprite(this.world.player.x, this.world.player.y, idle).setScale(1 / densityOf(idle));
    this.player.setOrigin(0.5, manifest[idle]!.originY ?? 1);
    const bc = V.ultimate.buffCounter;
    this.buffText = this.add
      .text(0, 0, '', { ...this.textStyle(bc.fontSize, bc.color), stroke: '#05060c', strokeThickness: 4, align: 'center' })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.text + 1)
      .setVisible(false);

    const cam = this.cameras.main;
    const m = V.arena.cameraMargin;
    cam.setBounds(-m, -m, cfg.arena.width + m * 2, cfg.arena.height + m * 2);
    this.camAnchor.x = this.world.player.x;
    this.camAnchor.y = this.world.player.y;
    cam.startFollow(this.camAnchor, true, V.camera.followLerp, V.camera.followLerp);
    // 피해 숫자 카메라도 같은 방식으로 따라가 월드 카메라와 같은 자리를 비춤
    this.textCam.setBounds(-m, -m, cfg.arena.width + m * 2, cfg.arena.height + m * 2);
    this.textCam.startFollow(this.camAnchor, true, V.camera.followLerp, V.camera.followLerp);
    cam.setRoundPixels(true);
    this.applyRenderFilters();

    this.createHud();

    // 3D 전투 화면: 불러오는 동안은 예전 화면으로 그림
    this.events.on(Phaser.Scenes.Events.RENDER, () => this.renderStage());
    this.events.on(Phaser.Scenes.Events.SLEEP, () => this.loadedStage?.setVisible(false));
    this.events.on(Phaser.Scenes.Events.WAKE, () => this.loadedStage?.setVisible(!!this.stage));
    onSettingsChange(() => void this.syncBattleView());
    void this.syncBattleView();

    const ctl = cfg.controls;
    const keyNames = new Set([...Object.values(ctl.move), ...ctl.slotKeys, ctl.autoMove, ctl.options, ctl.exitToHub, ctl.retryRun, ctl.dodge, ...ctl.modeKeys, ...ctl.buyKeys, ctl.buyMaxModifier, ctl.toggleAutoBuy, ctl.fusionNext, ctl.fusionVersion, ctl.fusionToggle, ctl.fluxToggle, ctl.fluxSpeed, ctl.program]);
    // 키를 붙잡아(capture) 화살표로 페이지가 스크롤되지 않게 함
    this.keys = this.input.keyboard!.addKeys([...keyNames].join(','), true) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.mouse?.disableContextMenu();

    // 귀환 화면에서 시작 (이 씬은 잠들었다가 출정·훈련장에 들어갈 때 깸)
    if (this.meta) {
      this.scene.launch('ReturnScene');
      this.scene.sleep();
      this.warmSheets([this.meta.state.current]);
    }
  }

  /** 디버그 패널 '장면 바로가기': 실제 진행을 옆에 두고 그 장면의 상태로 다이브. phase는 보스의 그 체력 단계부터(0부터). pilot이 있으면 자동 조종을 쓸 수 있는 장면이고 그 값으로 시작함 (보스 전부 이어서) */
  playSpot(build: SpotBuild, phase: number, title: string, onEnd: (end: SpotEnd) => void, pilot?: boolean): void {
    const meta = this.meta!;
    if (meta.expedition && !this.spot) throw new Error('진행 중인 다이브가 있음');
    this.closeSpot();
    closeMenu();
    meta.beginTrial(build.meta);
    setLogContext({ spot: build.def.id, spotPhase: phase });
    this.spot = { build, title, onEnd, pilotOk: pilot !== undefined, startedAt: 0, end: { result: 'quit', time: 0, taken: 0, bossLeft: null, attacks: {} }, endAt: null, countUntil: Infinity, done: false, seen: new Set() };
    this.scene.wake();
    this.scene.sleep('ReturnScene');
    this.startExpedition();
    this.autoMove = pilot ?? false;
    const ex = this.expedition!;
    const { def } = build;
    if (def.kind !== 'start') {
      ex.march = false;
      this.hud?.reset();
      this.clearEnemies();
      // 축척 안내는 띄우지 않음 (넘어온 것이 아니라 여기서 시작)
      this.spot.seen.add(`scale:${scaleAt(ex.file, def.depth).id}`);
      this.handleExpeditionEvents(ex.startSpot(this.world, build.state, !!def.final, phase));
      this.applyEvaluation(ex.evaluation);
      this.cameraScale = this.cameraScaleTarget = ex.scale().camera;
      this.applyZoom();
    }
    this.spot.startedAt = ex.state.time;
  }

  /** 장면의 결과가 남 (잠깐 뒤 평가 창, 도중에 끝내면 바로) */
  private endSpot(result: SpotEnd['result']): void {
    const s = this.spot;
    const ex = this.expedition;
    if (!s || !ex || s.endAt !== null) return;
    const boss = ex.gate ? this.world.enemies.find((e) => e.id === ex.gate!.bossId) : undefined;
    s.end = { ...s.end, result, time: ex.state.time - s.startedAt, bossLeft: result !== 'clear' && boss ? Math.max(0, boss.hp / boss.maxHp) : s.end.bossLeft };
    s.endAt = result === 'quit' ? this.time.now : this.time.now + SPOT_END_MS;
    s.countUntil = this.world.time;
  }

  /** 장면 정리: 출정을 버리고 실제 진행으로 되돌림 */
  private closeSpot(): void {
    if (!this.spot) return;
    this.spot = null;
    this.breachAt = null;
    this.pilotFails = 0;
    this.autoMove = false;
    setSfxSuppressed(false);
    const meta = this.meta!;
    meta.expedition = null;
    meta.challenge = null;
    meta.endTrial();
    setLogContext({});
  }

  /** 장면을 끝내고 로그아웃 화면으로 */
  leaveSpot(): void {
    if (!this.spot) return;
    this.closeSpot();
    this.hud?.setVisible(false);
    this.scene.wake('ReturnScene');
    this.scene.sleep();
  }

  /** 장면 이벤트: 방화벽은 결과가 나면, 잡몹 구간은 쓰러지면 끝 (새 바퀴 첫 다이브는 무결성 붕괴나 메뉴로) */
  private checkSpotEnd(events: ExpeditionEvent[]): void {
    const kind = this.spot?.build.def.kind;
    if (!kind) return;
    for (const ev of events) {
      if (ev.type === 'breach' || (ev.type === 'down' && kind !== 'start')) this.endSpot('down');
      else if (kind === 'gate' && ev.type === 'gateClear') this.endSpot('clear');
      else if (kind === 'gate' && ev.type === 'gateFail') this.endSpot('timeout');
    }
  }

  /** 귀환 화면에서 출정 시작: 지금 주력 스킬로 깊이 1(또는 지름길)부터 */
  startExpedition(): void {
    this.fusionLab = null;
    const meta = this.meta!;
    const skillId = meta.state.current;
    const p = skillProgress(meta.state, skillId);
    // 도전 출정이면 그 규칙이 들어간 규칙 사본으로 (출정이 끝날 때까지 meta.file이 이 사본)
    const challenge = activeChallenge(meta.baseFile, meta.state);
    const file = meta.fileFor(challenge?.id ?? null);
    const ex = new Expedition(this.gameData, file, meta.ladders, skillId, p.tree, p.soulEarned, p.bestDepth, Math.random, legacyOf(file, meta.state));
    ex.march = automationActive(meta.state, MARCH_AUTOMATION);
    meta.challenge = challenge?.id ?? null;
    meta.expedition = ex;
    this.warmSheets([skillId, ...(ex.state.fusion?.slots ?? []).map((f) => f.partner)]);
    logPlay('diveStart', { skill: skillId, challenge: challenge?.id ?? null, best: p.bestDepth, soulEarned: short(p.soulEarned), startDepth: ex.state.depth, ki: short(ex.state.ki), tree: p.tree, essences: ex.state.essences ?? [], accountMult: ex.state.accountMult ?? 1, fusion: ex.state.fusion ?? null, march: ex.march });
    this.logState = { at: 0, kills: 0, elites: 0, hp: this.world.player.hp, hits: 0, taken: 0, flux: '', used: {} };
    this.challengeAnnounced = false;
    this.fluxOn = false;
    this.autoMove = false;
    this.autoRetryAt = null;
    const programDef = activeProgram(meta.file, meta.state.kernel);
    this.program = programDef ? new ProgramRunner(programDef) : null;
    this.programRing = null;
    this.enterArena();
    this.hud?.reset();
    this.hud?.setVisible(true);
    this.recordAnnounced = false;
    this.seenThisDive.clear();
    this.applyEvaluation(ex.evaluation);
    this.cameraScale = this.cameraScaleTarget = ex.scale().camera;
    this.applyZoom();
    this.notify('start', `다이브 · ${this.skillName(skillId)}`);
    if (challenge) this.notify('record', `도전 다이브 · ${challenge.name}`);
    if (ex.state.fusion?.slots.length) this.notify('start', `융합 · ${ex.state.fusion.slots.map((f) => meta.file.fusion.hybrids[f.partner]?.name ?? f.partner).join(' · ')}`);
    this.handleExpeditionEvents(ex.start(this.world));
    meta.touch();
  }

  /** 키 이름 (화면 표시) */
  private keyLabel(key: string): string {
    return KEY_LABELS[key] ?? key;
  }

  /**
   * 융합 체험 훈련장 (2026-12-08, 업로드 전 맛보기): 로그아웃 화면에서 고른 주력 스킬(형태 강화 단계, 쿨타임 단축 절반)에 다른 스킬 하나를 융합해 봄.
   * 보스 배치는 결투 형태, 무리 배치는 소탕 형태. [C] 상대 바꾸기, [Z] 펌웨어 버전, 자동 시전 켜짐
   */
  startFusionLab(): void {
    const meta = this.meta;
    if (!meta) return;
    this.startTraining();
    const main = meta.state.current;
    this.fusionLab = { partners: meta.file.mainSkills.filter((id) => id !== main), index: 0, version: 1, on: true, dps: {}, fused: 0, total: 0 };
    this.world.setMode(sandboxConfig.modes[1]!.id);
    this.autoRotation = true;
    this.applyFusionLab(true);
  }

  /** 융합 체험: 지금 배치·상대·버전으로 평가를 다시 (announce면 화면 가운데에 상대 이름) */
  private applyFusionLab(announce = false): void {
    const lab = this.fusionLab;
    const meta = this.meta;
    if (!lab || !meta) return;
    const main = meta.state.current;
    const partner = lab.partners[lab.index]!;
    const dir: Dir = this.world.mode.scenario === 'single' ? 'a' : 'b';
    const spec = { skillId: main, dir, step: FUSION_LAB_STEP, lines: { rapid: Math.floor((meta.file.lines.find((l) => l.id === 'rapid')?.maxCount ?? 0) / 2) } };
    const state = { ...setupState(meta.file, spec), ...(lab.on ? { fusion: { slots: [{ partner, version: lab.version }] } } : {}) };
    this.applyEvaluation(evaluateExpedition(this.gameData, meta.file, meta.ladders, state, setupTree(meta.file, spec)));
    this.world.resetMeter();
    lab.fused = 0;
    lab.total = 0;
    if (announce) {
      const h = meta.file.fusion.hybrids[partner]!;
      this.showLabBanner(`${this.skillName(main)} × ${this.skillName(partner)}`, `${h.name} · ${h.desc}`);
    }
  }

  private skillName(id: string): string {
    return this.gameData.skills.get(id)?.name ?? id;
  }

  /** 화면 가운데 짧은 안내 (궁극기 이름 배너 글자를 빌려 씀) */
  private showLabBanner(title: string, sub: string): void {
    const b = V.ultimate.banner;
    const cx = V.view.width / 2;
    this.tweens.killTweensOf([this.bannerName, this.bannerSub]);
    this.bannerName.setText(title).setX(cx).setAlpha(1).setVisible(true);
    this.bannerSub.setText(sub).setX(cx).setAlpha(1).setVisible(true);
    this.tweens.add({ targets: [this.bannerName, this.bannerSub], alpha: 0, delay: FUSION_LAB_BANNER_MS, duration: b.outMs, onComplete: () => [this.bannerName, this.bannerSub].forEach((t) => t.setVisible(false)) });
  }

  /** 훈련장 = 전투 샌드박스 (적이 다시 살아남, 1/2/3 배치). 평가는 디버그 패널의 세팅 (없으면 모든 스킬 기본 상태) */
  startTraining(): void {
    if (this.meta) this.meta.expedition = null;
    this.fusionLab = null;
    this.enterArena();
    this.hud?.setVisible(false);
    this.cameraScale = this.cameraScaleTarget = 1;
    this.applyZoom();
    this.applyEvaluation(this.trainingEvaluation ?? evaluate(this.gameData, []));
    this.world.respawnEnabled = true;
    this.world.threats = false;
    this.world.skillAffinity = {};
    this.world.enemyDamageScale = 1;
    this.world.resetPlayerHealth();
    this.world.setMode(sandboxConfig.modes[0]!.id);
  }

  /** 출정·훈련장 공통 입장 준비 */
  private enterArena(): void {
    const p = this.world.player;
    p.x = sandboxConfig.arena.width / 2;
    p.y = sandboxConfig.arena.height / 2;
    this.camAnchor.x = p.x;
    this.camAnchor.y = p.y;
    this.cameras.main.centerOn(p.x, p.y);
    this.textCam.centerOn(p.x, p.y);
    this.controller.resetCooldowns();
    this.autoRotation = false;
    this.autoMove = false;
    this.breachAt = null;
    this.clearEnemies();
    this.stage?.clear();
    // 귀환 화면에 있는 동안 눌린 키가 입장하자마자 쓰이지 않게
    this.input.keyboard?.resetKeys();
  }

  /** 귀환 화면으로 (출정 중이면 귀환: 이번 출정 최고 깊이로 검혼을 받음) */
  private exitToReturn(): void {
    this.finishDive();
    this.hud?.setVisible(false);
    this.scene.wake('ReturnScene');
    this.scene.sleep();
  }

  /**
   * 커널 자동화 (커널 트리 k_autologout·k_autoupload): 자동 조종·오버클럭 중 막히면 스스로 로그아웃 → 코어를 트리에 씀 →
   * (업로드 조건이 되면 업로드하고 아직 업로드하지 않은 다음 스킬로) → 다시 다이브. 도전 다이브에서는 하지 않고,
   * 모두 업로드하면 로그아웃 화면에서 멈춤 (리부트는 손으로). 했으면 true
   */
  private autoCycle(): boolean {
    const meta = this.meta!;
    const ex = meta.expedition;
    const keep = { flux: this.fluxOn, auto: this.autoMove };
    if (!ex || meta.challenge || !(keep.flux || keep.auto) || !kernelAuto(meta.baseFile, meta.state.kernel, 'logout')) return false;
    const skillId = ex.state.skillId;
    this.finishDive();
    let s = spendSoul(meta.file, meta.state, skillId);
    let uploaded = false;
    if (kernelAuto(meta.baseFile, s.kernel, 'upload') && graduateBlock(meta.file, s, skillId) === null) {
      const g = graduate(meta.file, s, skillId);
      if (g) {
        uploaded = true;
        const next = meta.file.mainSkills.find((id) => !g.graduated.includes(id));
        s = next ? { ...g, current: next } : g;
      }
    }
    meta.set(s);
    logPlay('autoCycle', { skill: skillId, uploaded, next: s.current });
    if (uploaded && s.graduated.length >= meta.file.mainSkills.length) {
      // 모두 업로드: 로그아웃 화면에서 멈춤
      this.hud?.setVisible(false);
      this.scene.wake('ReturnScene');
      this.scene.sleep();
      return true;
    }
    this.startExpedition();
    this.autoMove = keep.auto;
    this.fluxOn = keep.flux && meta.flux.bank > 0;
    const name = this.gameData.skills.get(skillId)?.name ?? skillId;
    this.notify('automation', uploaded ? `자동 업로드 · ${name}` : '자동 로그아웃');
    return true;
  }

  /** 출정을 끝냄: 이번 출정 최고 깊이로 검혼을 받고 영구 진행에 기록 (화면 전환은 부르는 쪽이) */
  private finishDive(): void {
    setSfxSuppressed(false);
    const meta = this.meta!;
    const ex = meta.expedition;
    if (ex) {
      const file = meta.file;
      const challenge = meta.challenge;
      meta.expedition = null;
      meta.challenge = null;
      this.logSnapshot(ex);
      logPlay('diveEnd', { skill: ex.state.skillId, challenge, maxDepth: ex.state.maxDepth, depth: ex.state.depth, gt: short(ex.state.time), integrityLost: ex.integrityLost, counts: ex.state.counts, bossSoul: short(ex.state.bossSoul ?? 0), trophies: ex.state.trophies ?? 0 });
      meta.set(finishExpedition(file, meta.state, ex.state, ex.integrityLost, challenge).meta);
    }
    this.pilotFails = 0;
  }

  /** 플레이 로그: 지난 기록 뒤로 쌓인 값 (처치·맞은 횟수·받은 피해), 마지막 스냅숏 시각, 배속·자동 조종 상태 */
  private logState = { at: 0, kills: 0, elites: 0, hp: 0, hits: 0, taken: 0, flux: '', used: {} as Record<string, number> };

  /** 플레이 로그: 출정 이벤트 하나 (처치는 스냅숏에 모아서). 객체 값은 이름만 */
  private logEvent(ex: Expedition, ev: ExpeditionEvent): void {
    const out: Record<string, unknown> = { gt: short(ex.state.time), d: ex.state.depth };
    for (const [k, v] of Object.entries(ev)) {
      if (k === 'type' || k === 'x' || k === 'y') continue;
      if (typeof v === 'number') out[k] = short(v);
      else if (v && typeof v === 'object') out[k] = (v as { name?: string; id?: string }).name ?? (v as { id?: string }).id ?? null;
      else out[k] = v;
    }
    logPlay(ev.type, out);
  }

  /** 플레이 로그: 지금 상태 한 줄 (깊이·기·구매·체력·DPS, 지난 스냅숏 뒤 처치·피격) */
  private logSnapshot(ex: Expedition): void {
    const L = this.logState;
    const p = this.world.player;
    const dps = (id: string) => short(ex.evaluation.scenarios.find((r) => r.scenario.id === id)?.rotation.dps ?? 0);
    logPlay('snap', {
      gt: short(ex.state.time),
      d: ex.state.depth,
      max: ex.state.maxDepth,
      kills: ex.state.kills,
      ki: short(ex.state.ki),
      counts: { ...ex.state.counts },
      dir: ex.state.dir,
      gate: ex.gate ? { depth: ex.gate.depth, phase: ex.gate.phase, final: !!ex.gate.final, left: short(Math.max(0, ex.gate.deadline - ex.state.time)) } : null,
      hp: short(p.hp),
      integrityLost: ex.integrityLost,
      power: short(ex.evaluation.combatPower),
      sweepDps: dps(ex.file.pacing.sweepScenario),
      k: L.kills,
      elites: L.elites,
      hits: L.hits,
      taken: short(L.taken),
      // 그동안 떨어진 적 공격 수 (맞은 것은 hit 기록)
      used: L.used,
      enemies: this.world.enemies.length,
      flux: this.fluxOn ? this.meta!.baseFile.flux.speeds[this.fluxIndex] : 0,
      pilot: this.autoMove,
      bank: short(this.meta!.flux.bank),
    });
    L.kills = 0;
    L.elites = 0;
    L.hits = 0;
    L.taken = 0;
    L.used = {};
    L.at = Date.now();
  }

  /** 플레이 로그: 매 프레임 (맞은 것 세기, 배속·자동 조종이 바뀐 순간, 일정 시간마다 스냅숏) */
  private logTick(ex: Expedition): void {
    const L = this.logState;
    const hp = this.world.player.hp;
    if (hp < L.hp) {
      L.hits++;
      L.taken += L.hp - hp;
    }
    L.hp = hp;
    const flux = `${this.fluxOn ? this.meta!.baseFile.flux.speeds[this.fluxIndex] : 0}|${this.autoMove ? 1 : 0}`;
    if (flux !== L.flux) {
      if (L.flux !== '') logPlay('flux', { gt: short(ex.state.time), d: ex.state.depth, speed: this.fluxOn ? this.meta!.baseFile.flux.speeds[this.fluxIndex] : 0, pilot: this.autoMove });
      L.flux = flux;
    }
    if (Date.now() - L.at >= LOG_SNAPSHOT_MS) this.logSnapshot(ex);
  }

  /** 출정 진행 이벤트: 큰 순간 안내(왼쪽 알림 줄), 자동화 해금, 축척 카메라, 평가 다시 */
  private handleExpeditionEvents(events: ExpeditionEvent[]): void {
    const meta = this.meta!;
    const ex = meta.expedition!;
    const ctl = sandboxConfig.controls;
    let reevaluate = false;
    let modeChanged = false;
    let touched = false;
    let killsNow = 0;
    for (const ev of events) {
      if (ev.type === 'kill') {
        killsNow++;
        this.onKill(ev);
        this.logState.kills++;
        if (ev.elite) this.logState.elites++;
        if (!this.fluxLite) playSfx(this, ev.elite ? 'elite_kill' : 'kill');
        continue;
      }
      touched = true;
      this.logEvent(ex, ev);
      if (ev.type === 'depth') {
        // 지난 출정까지의 최고 기록을 처음 넘는 순간 (출정마다 한 번)
        const best = skillProgress(meta.state, ex.state.skillId).bestDepth;
        if (best > 0 && ev.depth > best && !this.recordAnnounced) {
          this.recordAnnounced = true;
          this.notify('record', `새 기록 · 깊이 ${ev.depth}`);
        }
        // 도전 출정: 목표 깊이에 닿는 순간 (달성 기록은 로그아웃할 때)
        const ch = meta.challenge ? meta.file.challenges.list.find((c2) => c2.id === meta.challenge) : undefined;
        if (ch && ev.depth >= ch.goalDepth && !this.challengeAnnounced) {
          this.challengeAnnounced = true;
          this.notify('record', `도전 달성 · ${ch.name}`);
        }
        const autos = newAutomation(meta.file, meta.state, ev.depth);
        if (autos.length) {
          meta.set(unlockAutomation(meta.state, autos.map((a) => a.id), meta.file));
          for (const a of autos) this.notify('automation', `${a.name} 해금${a.defaultOn ? '' : ` · [${this.keyLabel(ctl.toggleAutoBuy)}]`}`);
        }
      } else if (ev.type === 'scale') {
        this.cameraScaleTarget = ev.scale.camera;
        reevaluate = true;
        this.softFlash(V.expedition.scaleFlashMs, 255, 255, 255, true);
        playSfx(this, 'scale');
        this.notify('scale', `축척 상승 · ${ev.scale.name}`);
      } else if (ev.type === 'gateStart') {
        playSfx(this, 'gate_start');
        this.gateBossId = ex.gate?.bossId ?? null;
        // 타이밍형 손 조작(차징·결정타)은 결투 형태에서 주력 스킬 키로 (처음 한 번 안내)
        const handType = this.gameData.skills.get(ex.state.skillId)?.mechanics?.a?.type;
        const handKey = this.keyLabel(sandboxConfig.controls.skillKeys[ex.state.skillId] ?? '');
        if (handType === 'charge') this.once(`hand:${ex.state.skillId}`, () => this.notify('form', `[${handKey}] 꾹 눌러 차징`));
        if (handType === 'finisher') this.once(`hand:${ex.state.skillId}`, () => this.notify('form', `마지막 타격에 [${handKey}] 결정타`));
        const shown = this.world.enemies.find((e) => e.id === this.gateBossId);
        this.notify('gate', ev.final ? ((shown && appearanceOf(shown).title) ?? ev.boss.name) : `방화벽 ${ev.depth} · ${ev.boss.name}`);
        if (ev.affix) this.notify('elite', `변조 · ${ev.affix.name}`);
        if (ev.escorts) this.notify('elite', `정예 호위 ${ev.escorts}`);
      } else if (ev.type === 'gatePhase') {
        // 단계 잠금: 넘친 피해는 버려지고 잠깐 무적으로 재구성하며 폭주 일격 (예고 원 밖으로)
        playSfx(this, 'boss_phase');
        this.notify('gate', ev.name.includes('단계') ? ev.name : `${ev.index + 1}단계 · ${ev.name}`);
      } else if (ev.type === 'groggy') {
        playSfx(this, 'groggy');
        duckMusic(bossVoices.groggy.duck);
        this.notify('gateClear', '모두 회피 · 그로기');
      } else if (ev.type === 'gateClear') {
        if (!ev.auto) this.pilotFails = 0;
        // 일반 관문은 보스가 쓰러지는 연출로 충분함 (질주로 지나간 관문은 소리 없음)
        if (!ev.auto) this.startBossDeath();
        if (ev.final) this.notify('gateClear', `${finalGate(meta.file, ev.depth)?.label ?? ev.depth} 돌파${ev.restored ? ` · 무결성 +${ev.restored}` : ''}`);
        else this.notify('gateClear', `방화벽 ${ev.depth} ${ev.auto ? '통과' : ev.trophy ? '돌파 · 결투 전리품' : '돌파'}`);
      } else if (ev.type === 'gateFail') {
        if (!this.spot && (this.autoMove || this.fluxOn)) this.pilotFails++;
        playSfx(this, 'gate_fail');
        this.notify('gateFail', `방화벽 실패 · [${this.keyLabel(ctl.retryRun)}] 재도전`);
      } else if (ev.type === 'elitePack') {
        this.notify('elite', `정예 무리 · ${ev.affix.name}`);
      } else if (ev.type === 'comboMax') {
        this.notify('milestone', `연속 처치 ${ev.combo} · 최대`);
      } else if (ev.type === 'down') {
        this.clearEnemies();
        playSfx(this, 'down');
        // 무결성을 잃으면 배속은 즉시 꺼짐 (빠르게 돌다 연달아 쓰러지지 않게, 다시 켜는 것은 손으로)
        if (this.fluxOn) {
          this.fluxOn = false;
          this.notify('automation', '오버클럭 중단');
        }
        this.notify('down', `쓰러짐 · 무결성 ${ev.integrity}/${ex.integrityMax}`);
      } else if (ev.type === 'breach') {
        // 무결성 0: 다이브 강제 종료 (코어는 이번 최고 깊이로 그대로)
        this.notify('down', '무결성 0 · 강제 로그아웃');
        this.breachAt = this.time.now + BREACH_EXIT_MS;
      } else if (ev.type === 'milestone') {
        this.softFlash(V.expedition.momentFlashMs, 255, 230, 160);
        playSfx(this, 'milestone');
        this.notify('milestone', `${ev.label} ${ev.count}개 · 도약`);
        reevaluate = true;
      } else if (ev.type === 'form') {
        this.notify('form', `${ev.dir === 'a' ? '결투' : '소탕'} 진화 · ${ev.name}`);
        this.softFlash(V.expedition.momentFlashMs, 160, 230, 255);
        playSfx(this, 'form');
        reevaluate = true;
      } else if (ev.type === 'mode') {
        // 형태 전환: 관문에 들어가면 결투 형태, 나오면 소탕 형태 (형태 색으로 짧게 번쩍)
        const col = Phaser.Display.Color.HexStringToColor(ev.dir === 'a' ? V.expedition.ui.duel : V.expedition.ui.sweep);
        this.softFlash(V.expedition.modeFlashMs, col.red, col.green, col.blue);
        // 형태가 바뀌면 궁극기 쿨타임 초기화 (방화벽에 들어갈 때·나올 때 늘 궁극기를 들고 감)
        this.controller.resetUltimateCooldown();
        // 궁극기가 끝나기 전에 형태가 바뀌면 즉시 끊고 원래 상태로 (남은 타격·시간 정지·화면 어둡게 해제)
        if (this.controller.cancelUltimate(this.world)) {
          this.ultShow = null;
          this.cameras.main.resetFX();
        }
        reevaluate = true;
        modeChanged = true;
      }
    }
    // 한꺼번에 여러 마리를 쓰러뜨리면 짧은 순간 정지 (마리 수만큼 조금 길게)
    const mk = V.expedition.killFeel.multiKill;
    if (killsNow >= mk.min && !this.fluxLite) this.hitstopUntil = Math.max(this.hitstopUntil, this.time.now + Math.min(mk.maxMs, mk.baseMs + (killsNow - mk.min) * mk.perKillMs));
    if (reevaluate) this.applyEvaluation(ex.evaluation);
    // 보통 구매(마일스톤·진화가 아닌 한 개)도 바로 전투에 반영 (전에는 다음 큰 순간까지 HUD 숫자만 바뀌었음). DPS 측정은 이어 감
    else if (ex.evaluation !== this.controller.evaluation) this.applyEvaluation(ex.evaluation, false);
    if (modeChanged) this.controller.capCooldowns(this.world.time);
    if (touched) meta.touch();
    this.checkSpotEnd(events);
  }

  /**
   * 처치 타격감 (그림만): 쓰러진 잡몹은 마지막으로 맞은 방향으로 날아가며 사라짐.
   * 정예는 더 긴 순간 정지, 큰 타격 이펙트, 머리 위 기 글자
   */
  private onKill(ev: Extract<ExpeditionEvent, { type: 'kill' }>): void {
    if (this.fluxLite) return;
    const kf = V.expedition.killFeel;
    const v = this.enemies.get(ev.enemyId);
    const e = this.world.enemies.find((x) => x.id === ev.enemyId);
    if (this.stage) {
      if (e && e.kind !== 'boss') this.stage.kill(e.id);
    } else if (v && e && e.kind !== 'boss' && kf.maxCorpses > 0 && hasTexture(v.sprite)) {
      const s = v.sprite;
      const copy = (o: Phaser.GameObjects.Sprite) => o.setOrigin(s.originX, s.originY).setFlipX(s.flipX).setScale(s.scaleX, s.scaleY).setDepth(s.depth);
      const sprite = copy(this.add.sprite(s.x, s.y, s.texture.key, s.frame.name));
      if (e.elite) sprite.setTintMode(Phaser.TintModes.MULTIPLY).setTint(hex(V.run.eliteTint));
      const flash = copy(this.add.sprite(s.x, s.y, s.texture.key, s.frame.name)).setTintMode(Phaser.TintModes.FILL).setTint(0xffffff);
      const angle = v.hitAngle ?? Math.atan2(e.y - this.world.player.y, e.x - this.world.player.x);
      this.corpses.push({ sprite, flash, x: s.x, y: s.y, angle, spin: Math.cos(angle) >= 0 ? 1 : -1, start: this.time.now });
      while (this.corpses.length > kf.maxCorpses) {
        const old = this.corpses.shift()!;
        old.sprite.destroy();
        old.flash.destroy();
      }
    }
    if (!ev.elite || !e) return;
    const ek = kf.eliteKill;
    this.hitstopUntil = Math.max(this.hitstopUntil, this.time.now + ek.hitstopMs);
    this.hitFx.push({ x: e.x, y: e.y - this.bodyHeight(e) / 2, angle: v?.hitAngle ?? 0, scale: ek.fxScale, start: this.world.time });
    this.addingDamageText = true;
    const y = e.y - this.bodyHeight(e);
    const text = this.add
      .text(e.x, y, `데이터 +${this.num(ev.ki)}`, { ...this.textStyle(ek.kiTextSize, V.expedition.ui.ki), stroke: '#05060c', strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.text + 3);
    this.addingDamageText = false;
    this.hurtTexts.push({ text, x: e.x, y, start: this.time.now });
  }

  /** 보스 사망 연출 시작: 방금 잡은 방화벽 보스의 그림을 그 자리에 남김 (그림만) */
  private startBossDeath(): void {
    const bossId = this.gateBossId;
    const v = bossId !== null ? this.enemies.get(bossId) : undefined;
    this.gateBossId = null;
    // 배속 중에만 건너뜀 (자동 조종만 켠 때는 보여 줌: 드문 큰 순간)
    if (this.fluxOn) return;
    playSfx(this, 'boss_kill');
    if (!v) return;
    this.endBossDeath();
    const bk = V.expedition.killFeel.bossKill;
    const s = v.sprite;
    // 이펙트·새로 몰려오는 무리 위에 그려 묻히지 않게
    const copy = (o: Phaser.GameObjects.Sprite) => o.setOrigin(s.originX, s.originY).setFlipX(s.flipX).setScale(s.scaleX, s.scaleY).setDepth(DEPTH.fx + 3);
    const sprite = copy(this.add.sprite(s.x, s.y, s.texture.key, s.frame.name));
    const flash = copy(this.add.sprite(s.x, s.y, s.texture.key, s.frame.name)).setTintMode(Phaser.TintModes.FILL).setTint(0xffffff).setAlpha(0);
    this.bossDeath = { sprite, flash, x: s.x, y: s.y, w: s.displayWidth, h: s.displayHeight, sx: s.scaleX, sy: s.scaleY, start: this.time.now, bursts: 0, final: false };
    if (this.stage) {
      this.stage.holdBoss(bossId!);
      sprite.setVisible(false);
      flash.setVisible(false);
    }
    this.hitstopUntil = Math.max(this.hitstopUntil, this.time.now + bk.hitstopMs);
  }

  private endBossDeath(): void {
    this.stage?.bossHeat(null);
    this.bossDeath?.sprite.destroy();
    this.bossDeath?.flash.destroy();
    this.bossDeath = null;
  }

  /** 보스 사망 연출: 떨며 하얗게 달아오르고 몸 곳곳에서 폭발 → 큰 폭발과 함께 납작하게 무너지며 사라짐 */
  private updateBossDeath(): void {
    const d = this.bossDeath;
    if (!d) return;
    const bk = V.expedition.killFeel.bossKill;
    const k = (this.time.now - d.start) / bk.ms;
    if (k >= 1 || this.fluxOn) return this.endBossDeath();
    const mid = d.y - d.h / 2;
    // 몸 곳곳의 폭발 (큰 폭발 전까지 고르게)
    const due = Math.min(bk.bursts, Math.floor((k / bk.finalAt) * bk.bursts) + 1);
    while (d.bursts < due && k < bk.finalAt) {
      const a = d.bursts * 2.399963;
      const r = 0.15 + 0.2 * ((d.bursts * 0.618) % 1);
      const scale = bk.burstScale[0]! + (bk.burstScale[1]! - bk.burstScale[0]!) * ((d.bursts * 0.381) % 1);
      this.hitFx.push({ x: d.x + Math.cos(a) * d.w * r, y: mid + Math.sin(a) * d.h * r, angle: a, scale, start: this.world.time });
      d.bursts++;
    }
    if (k >= bk.finalAt && !d.final) {
      d.final = true;
      this.hitFx.push({ x: d.x, y: mid, angle: 0, scale: bk.finalScale, start: this.world.time });
      this.stage?.bossHeat(null);
      this.softFlash(V.expedition.modeFlashMs, 255, 255, 255);
    }
    if (k < bk.finalAt) {
      const heat = k / bk.finalAt;
      this.stage?.bossHeat(heat);
      const jx = Math.sin(this.time.now * 0.09) * bk.jitterPx * heat;
      d.sprite.setPosition(d.x + jx, d.y);
      d.flash.setPosition(d.x + jx, d.y).setAlpha(bk.flashAlpha * heat * heat);
    } else {
      // 무너짐: 납작해지며 옅어짐
      const t = (k - bk.finalAt) / (1 - bk.finalAt);
      for (const o of [d.sprite, d.flash]) o.setPosition(d.x, d.y).setScale(d.sx * (1 + 0.2 * t), d.sy * (1 - 0.8 * t));
      d.sprite.setAlpha(0);
      d.flash.setAlpha(bk.flashAlpha * (1 - t));
    }
  }

  /** 쓰러진 잡몹: 날아가며 떴다 떨어지고 돌며 사라짐, 처음 잠깐 하얗게 */
  private updateCorpses(): void {
    const kf = V.expedition.killFeel;
    const now = this.time.now;
    this.corpses = this.corpses.filter((c) => {
      const k = (now - c.start) / kf.corpseMs;
      if (k >= 1) {
        c.sprite.destroy();
        c.flash.destroy();
        return false;
      }
      const ease = 1 - (1 - k) * (1 - k);
      const x = c.x + Math.cos(c.angle) * kf.flyPx * ease;
      const y = c.y + Math.sin(c.angle) * kf.flyPx * 0.5 * ease - Math.sin(Math.PI * k) * kf.liftPx;
      const rot = (c.spin * kf.spinDeg * ease * Math.PI) / 180;
      const alpha = 1 - k * k;
      c.sprite.setPosition(x, y).setRotation(rot).setAlpha(alpha);
      const flashK = kf.flashMs > 0 ? 1 - (now - c.start) / kf.flashMs : 0;
      c.flash.setPosition(x, y).setRotation(rot).setVisible(flashK > 0).setAlpha(Math.max(0, flashK) * kf.flashAlpha);
      return true;
    });
  }

  /** 왼쪽 알림 한 줄 (2026-12-25 사용자: 설명만 빼고 모두, 일어날 때마다). 오버클럭 중에는 꼭 알아야 하는 것만 */
  private notify(kind: BannerKind, title: string): void {
    if (this.fluxLite && !FLUX_ALERTS.includes(kind)) return;
    this.hud?.banner(kind, title);
  }

  /** 손 조작 안내처럼 되풀이할 까닭이 없는 것은 다이브(장면)마다 처음 한 번 */
  private once(key: string, show: () => void): void {
    const seen = this.spot?.seen ?? this.seenThisDive;
    if (seen.has(key)) return;
    seen.add(key);
    show();
  }

  private createAnims(): void {
    for (const key of Object.keys(manifest)) if (!isLateSheet(key)) this.createSheetAnims(key);
  }

  private createSheetAnims(key: string): void {
    const s = manifest[key]!;
    if (s.kind !== 'character') return;
    for (const [name, [start, end]] of Object.entries(s.anims ?? {})) {
      if (this.anims.exists(`${key}:${name}`)) continue;
      const isEnemy = key.startsWith('enemy_');
      const fps = isEnemy ? (name === 'idle' ? V.enemies.idleFps : V.enemies.walkFps) : name === 'idle' ? V.player.idleFps : V.player.runFps;
      const loop = name === 'idle' || name === 'run' || name === 'walk';
      this.anims.create({ key: `${key}:${name}`, frames: this.anims.generateFrameNumbers(key, { start, end }), frameRate: fps, repeat: loop ? -1 : 0 });
    }
  }

  /** 네온 발광: 월드 카메라에만 블룸과 비네트 (HUD 카메라는 그대로라 글자가 번지지 않음) */
  private applyRenderFilters(): void {
    const r = V.render;
    const cam = this.cameras.main;
    Phaser.Actions.AddEffectBloom(cam, {
      threshold: r.bloom.threshold,
      blurRadius: r.bloom.blurRadius,
      blurSteps: r.bloom.blurSteps,
      blurQuality: r.bloom.blurQuality,
      blendAmount: r.bloom.amount,
    });
    cam.filters.external.addVignette(0.5, 0.5, r.vignette.radius, r.vignette.strength, hex(r.vignette.color));
    this.timeStopFilter = cam.filters.external.addColorMatrix();
    this.timeStopFilter.colorMatrix.grayscale(V.ultimate.timeStop.grayscale);
    this.timeStopFilter.active = false;
  }

  /** 바닥: 기본 타일을 무작위로 깔고 장식 타일을 드문드문. 카메라가 볼 수 있는 경기장 밖까지 깔고 밖은 어둡게 덮음 */
  private createFloor(): void {
    const f = V.floor;
    const size = manifest[f.sheet]!.frameWidth;
    const m = V.arena.cameraMargin;
    const { width: W, height: H } = sandboxConfig.arena;
    const cols = Math.ceil((W + m * 2) / size);
    const rows = Math.ceil((H + m * 2) / size);
    const rnd = seeded(f.seed);
    const pick = (xs: number[]) => xs[Math.floor(rnd() * xs.length)]!;
    const data = Array.from({ length: rows }, () => Array.from({ length: cols }, () => (rnd() < f.decalChance ? pick(f.decals) : pick(f.base))));
    const map = this.make.tilemap({ data, tileWidth: size, tileHeight: size });
    const tileset = map.addTilesetImage(f.sheet, f.sheet, size, size, 0, 0)!;
    map.createLayer(0, tileset, -m, -m)!.setDepth(DEPTH.floor);
    const shade = V.environment.outsideShade;
    this.add
      .graphics()
      .setDepth(DEPTH.outsideShade)
      .fillStyle(hex(shade.color), shade.alpha)
      .fillRect(-m, -m, W + m * 2, m)
      .fillRect(-m, H, W + m * 2, m)
      .fillRect(-m, 0, m, H)
      .fillRect(W, 0, m, H);
    // 경기장 테두리
    const a = V.arena;
    this.add
      .graphics()
      .setDepth(DEPTH.floor)
      .lineStyle(a.borderWidth, hex(a.borderColor), a.borderAlpha)
      .strokeRect(0, 0, sandboxConfig.arena.width, sandboxConfig.arena.height);
  }

  /** 환경: 경기장 위쪽 건물 벽, 가장자리 소품, 경기장 안 바닥 장식, 빛 웅덩이 (그리기만, 판정 없음) */
  private createEnvironment(): void {
    const env = V.environment;
    const m = V.arena.cameraMargin;
    const { width: W, height: H } = sandboxConfig.arena;
    // 빛 웅덩이 텍스처: 가운데가 밝고 가장자리로 사라지는 원 (부드럽게 확대되도록 선형 필터)
    const size = env.lightTextureSize;
    const tex = this.textures.createCanvas(LIGHT_TEXTURE, size, size)!;
    const g = tex.getContext().createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    tex.getContext().fillStyle = g;
    tex.getContext().fillRect(0, 0, size, size);
    tex.refresh();
    tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    const light = (x: number, y: number, l: { radius: number; color: string; alpha: number }) =>
      this.add.image(x, y, LIGHT_TEXTURE).setDisplaySize(l.radius * 2, l.radius * 2).setTint(hex(l.color)).setAlpha(l.alpha).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH.light);

    // 건물 벽: 경기장 위쪽 가장자리에 아래를 맞춰 이어 붙임 (벽 앞 소품과 캐릭터보다 뒤). 벽 위쪽은 어둡게 채움
    const wallTop = Math.max(...env.wall.sheets.map((s) => manifest[s]!.frameHeight / densityOf(s)));
    this.add.graphics().setDepth(DEPTH.wall).fillStyle(hex(env.wall.aboveColor), 1).fillRect(-m, -m, W + m * 2, m - wallTop + 1);
    const rndWall = seeded(env.wall.seed);
    for (let x = -m; x < W + m; ) {
      const sheet = env.wall.sheets[Math.floor(rndWall() * env.wall.sheets.length)]!;
      this.add.image(x, 0, sheet).setOrigin(0, 1).setScale(1 / densityOf(sheet)).setDepth(DEPTH.wall);
      x += manifest[sheet]!.frameWidth / densityOf(sheet);
    }
    // 소품 (y 순서로 캐릭터와 앞뒤가 맞게)
    for (const p of env.props) {
      this.add.image(p.x, p.y, p.sheet).setOrigin(0.5, 1).setScale(1 / densityOf(p.sheet)).setFlipX(!!p.flip).setDepth(DEPTH.actor + p.y);
      if (p.light) light(p.x, p.y + (p.light.lightY ?? 0), p.light);
    }
    for (const l of env.lights) light(l.x, l.y, l);
    // 바닥 장식: 경기장 안 무작위 자리
    const d = env.decals;
    const rnd = seeded(d.seed);
    for (let i = 0; i < d.count; i++) {
      const x = d.margin + rnd() * (W - d.margin * 2);
      const y = d.margin + rnd() * (H - d.margin * 2);
      this.add.image(x, y, d.sheet, d.frames[Math.floor(rnd() * d.frames.length)]).setScale(d.scale / densityOf(d.sheet)).setAlpha(d.alpha).setDepth(DEPTH.decal);
    }
  }

  private createHud(): void {
    const cfg = sandboxConfig;
    const h = V.hud;
    this.buildingHud = true;
    this.hudG = this.add.graphics().setDepth(DEPTH.hud + 1);
    this.slotFrameG = this.add.graphics().setDepth(DEPTH.hud - 0.5);
    this.playerHpText = this.add.text(0, 0, '', { ...this.textStyle(V.hud.fontSize - 1), stroke: '#05060c', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5, 0.5).setDepth(DEPTH.hud + 2).setVisible(false);
    this.moveCdText = this.add.text(0, 0, '', { ...this.textStyle(V.hud.fontSize), stroke: '#05060c', strokeThickness: 3 }).setOrigin(0.5, 1).setDepth(DEPTH.hud + 2).setVisible(false);
    this.info = this.add.text(4, 3, '', this.textStyle(h.fontSize)).setDepth(DEPTH.hud);
    // 궁극기 이름 배너 (평소에는 숨김)
    const b = V.ultimate.banner;
    this.bannerSub = this.add.text(V.view.width / 2, b.y - b.fontSize, '', { ...this.textStyle(b.subFontSize, b.subColor), stroke: '#05060c', strokeThickness: 3 }).setOrigin(0.5).setDepth(DEPTH.hud + 2).setVisible(false);
    this.bannerName = this.add.text(V.view.width / 2, b.y, '', { ...this.textStyle(b.fontSize, b.color), stroke: '#05060c', strokeThickness: 4 }).setOrigin(0.5).setDepth(DEPTH.hud + 2).setVisible(false);

    // 스킬 슬롯: 화면 아래 가운데 한 줄 (Q W E A S D X)
    const slotTex = manifest.ui_slot_ready!;
    const total = cfg.controls.slotKeys.length * slotTex.frameWidth + (cfg.controls.slotKeys.length - 1) * h.slotGap;
    const left = (V.view.width - total) / 2;
    const top = V.view.height - h.bottomMargin - slotTex.frameHeight;
    const skillByKey = new Map(Object.entries(cfg.controls.skillKeys).map(([id, key]) => [key, id]));
    this.slots = cfg.controls.slotKeys.map((key, i) => {
      const x = left + i * (slotTex.frameWidth + h.slotGap) + slotTex.frameWidth / 2;
      const y = top + slotTex.frameHeight / 2;
      const skillId = skillByKey.get(key);
      const ultimate = key === cfg.controls.ultimateKey;
      // 틀 그림은 크기·자리 기준으로만 쓰고 숨김 (도형으로 그림, crispUi)
      const frame = this.add.image(x, y, 'ui_slot_ready').setDepth(DEPTH.hud).setVisible(false);
      // 궁극기 슬롯은 아이콘을 장착한 무기에 따라 정함 (처음에는 아무 궁극기 아이콘으로 만들어 숨겨 둠)
      const iconKey = skillId ? skillIcon(V, skillId) : ultimate ? Object.values(V.ultimateIcons)[0] : undefined;
      const icon = iconKey ? this.add.image(x, y, iconKey).setDepth(DEPTH.hud).setScale(0.78).setVisible(!ultimate) : undefined;
      const name = skillId && !iconKey ? (this.gameData.skills.get(skillId)?.name ?? '') : '';
      const label = this.add
        .text(x - slotTex.frameWidth / 2 + 2, y - slotTex.frameHeight / 2 + 1, name ? `${key} ${name.slice(0, 2)}` : key, this.textStyle(h.fontSize - 1))
        .setDepth(DEPTH.hud + 2);
      const cooldownText = this.add.text(x, y + 2, '', this.textStyle(h.fontSize + 1)).setOrigin(0.5).setDepth(DEPTH.hud + 2);
      return { key, skillId, ultimate, frame, icon, label, cooldownText, home: { x, y }, keyText: label.text };
    });

    // 보스 체력바 (보스 모드에서만)
    const bx = V.view.width / 2;
    // 왼쪽 위 정보 글은 보스 체력바 왼쪽 끝 전에서 줄바꿈
    const bb = V.bossBar;
    this.infoWrap = bx - bb.width / 2 - BOSS_BAR_INSET.x - this.info.x - INFO_GAP;
    this.info.setWordWrapWidth(this.infoWrap, true);
    this.bossFrame = this.add.image(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight / 2, 'ui_bar_frame').setDepth(DEPTH.hud).setDisplaySize(bb.width + BOSS_BAR_INSET.x * 2, manifest.ui_bar_frame!.frameHeight).setAlpha(0);
    this.bossFill = this.add
      .image(bx - manifest.ui_bar_frame!.frameWidth / 2 + BOSS_BAR_INSET.x, h.bossBarTop + BOSS_BAR_INSET.y, 'ui_bar_fill')
      .setOrigin(0, 0)
      .setDepth(DEPTH.hud + 1);
    // 이름(왼쪽)과 남은 줄·%(오른쪽): 바 아래 전체 막대·무력화 게이지 밑
    const labelY = h.bossBarTop + manifest.ui_bar_frame!.frameHeight + BOSS_LABEL_GAP;
    this.bossName = this.add.text(bx - bb.width / 2, labelY, '', { ...this.textStyle(h.fontSize + 1), stroke: '#05060c', strokeThickness: 3 }).setOrigin(0, 0).setDepth(DEPTH.hud);
    this.bossLines = this.add.text(bx + bb.width / 2, labelY, '', { ...this.textStyle(h.fontSize + 1), stroke: '#05060c', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(1, 0).setDepth(DEPTH.hud);
    // 출정: 조작 안내(왼쪽 아래)
    const hc = V.hub.colors;
    this.keysText = this.add
      .text(4, V.view.height - 3, '', { ...this.textStyle(h.fontSize - 1, hc.dim), stroke: '#05060c', strokeThickness: 2 })
      .setOrigin(0, 1)
      .setDepth(DEPTH.hud)
      .setVisible(false);
    // 출정 HUD (출정 카드·깊이·구매 카드·안내 배너·방향/귀환 창)
    if (this.meta) {
      this.hud = new ExpeditionHud(this, this.gameData, () => this.meta!.file, this.meta.ladders, (size, color) => this.textStyle(size, color), (n) => this.num(n), DEPTH.hud + 4);
      this.hud.onFlux = (click) => this.fluxClicks.push(click);
      this.hud.create();
      this.hud.setVisible(false);
    }
    this.buildingHud = false;
  }

  private primedDepth = 0;
  /** 이번과 다음 방화벽의 보스 곡을 미리 받아 둠 (보스가 나오는 순간 바로 들리게) */
  private primeBossMusic(file: ExpeditionFile, depth: number): void {
    if (depth === this.primedDepth) return;
    this.primedDepth = depth;
    const next = Math.ceil(depth / file.gate.every) * file.gate.every;
    primeMusic([next, next + file.gate.every].flatMap((d) => [false, true].map((final) => musicConfig.bosses[gateBoss(file, d, final).sprite]!)));
  }

  /** 배경 음악: 오버클럭 중이면 전용 곡만, 방화벽이면 그 보스 곡, 아니면 지금 축척의 곡 (훈련장은 첫 축척 곡) */
  private updateMusic(): void {
    const ex = this.expedition;
    if (ex) this.primeBossMusic(ex.file, ex.state.depth);
    // 오버클럭 중에는 효과음을 모두 막음 (전용 곡만 들림)
    setSfxSuppressed(!!ex && this.fluxOn);
    const file = ex?.file ?? this.meta?.file;
    if (!file) return;
    setMusic(
      diveTrack(musicConfig, {
        overclock: !!ex && this.fluxOn,
        bossSprite: ex?.gate ? gateBoss(ex.file, ex.gate.depth, !!ex.gate.final).sprite : null,
        scaleId: ex ? scaleAt(ex.file, ex.state.depth).id : file.scales[0]!.id,
      }),
    );
  }

  update(_time: number, deltaMs: number): void {
    // 궁극기 마무리 순간 정지: 그동안 시간을 느리게
    const slow = this.time.now < this.hitstopUntil && !this.fluxLite ? V.ultimate.hitstop.scale : 1;
    // 보스 사망 연출: 큰 폭발 전까지 시간이 느리게 흐름 (다음 무리에 묻히지 않게)
    const bk = V.expedition.killFeel.bossKill;
    const dying = !!this.bossDeath && !this.fluxOn && this.time.now - this.bossDeath.start < bk.ms * bk.finalAt;
    const dt = Math.min(deltaMs / 1000, 0.05) * Math.min(slow, dying ? bk.slowScale : 1);
    const cfg = sandboxConfig;
    const { world, keys } = this;
    const justDown = (name: string) => Phaser.Input.Keyboard.JustDown(keys[name]!);
    this.updateMusic();

    const ex = this.expedition;
    // 축척 카메라: 목표 배율로 부드럽게 (물러나는 연출)
    if (this.cameraScale !== this.cameraScaleTarget) {
      const step = CAMERA_SCALE_SPEED * Math.min(deltaMs / 1000, 0.05);
      this.cameraScale = this.cameraScale > this.cameraScaleTarget ? Math.max(this.cameraScaleTarget, this.cameraScale - step) : Math.min(this.cameraScaleTarget, this.cameraScale + step);
      this.applyZoom();
    }
    // 메뉴·옵션 창이 열려 있으면 멈춤 (그동안 눌린 키는 버림: 닫은 뒤 한꺼번에 처리되지 않게)
    if (menuOpen()) {
      for (const k of Object.values(keys)) Phaser.Input.Keyboard.JustDown(k);
      this.updateHud();
      return;
    }
    // 훈련장: Esc = 일시 정지 메뉴 (옵션에 훈련장 토글)
    if (!ex && justDown(cfg.controls.exitToHub)) {
      this.openPause();
      return;
    }
    // 장면 바로가기: 결과가 나고 잠깐 뒤 평가 창 (떠 있는 동안 멈춤)
    if (ex && this.spot) {
      const s = this.spot;
      if (s.build.def.kind === 'depth' && s.endAt === null && ex.state.time - s.startedAt >= spotsFile.sweepSeconds) this.endSpot('time');
      if (s.endAt !== null && !s.done && this.time.now >= s.endAt) {
        s.done = true;
        logPlay('spotEnd', { skill: ex.state.skillId, result: s.end.result, time: short(s.end.time), taken: short(s.end.taken), bossLeft: s.end.bossLeft === null ? null : short(s.end.bossLeft) });
        s.onEnd(s.end);
      }
      if (s.done) {
        for (const k of Object.values(keys)) Phaser.Input.Keyboard.JustDown(k);
        this.updateHud();
        return;
      }
    }
    // 무결성 붕괴: 안내를 잠깐 보여 준 뒤 로그아웃
    if (ex && !this.spot && this.breachAt !== null) {
      if (this.time.now >= this.breachAt) {
        this.breachAt = null;
        if (!this.autoCycle()) this.exitToReturn();
      } else this.updateHud();
      return;
    }
    // 출정: 귀환 확인 창, 방향 고르기 (그동안 멈춤)
    if (ex) {
      const meta = this.meta!;
      // Esc = 일시 정지 메뉴 (계속하기 · 옵션 · 조작법 · 로그아웃). 열려 있는 동안 멈춤
      if (justDown(cfg.controls.exitToHub)) {
        this.openPause();
        this.updateHud();
        return;
      }
      {
        // 구매: 1·2·3·4 = 라인 한 개, Shift + 숫자 = 살 수 있는 만큼 (누른 카드가 번쩍)
        const all = keys[cfg.controls.buyMaxModifier]?.isDown ?? false;
        ex.file.lines.forEach((line, i) => {
          const k = cfg.controls.buyKeys[i];
          if (!k || !justDown(k)) return;
          this.hud?.pulseCard(i, this.game.loop.time);
          const before = ex.state.counts[line.id] ?? 0;
          this.handleExpeditionEvents(all ? ex.buyMax(line.id) : ex.buy(line.id));
          if ((ex.state.counts[line.id] ?? 0) > before) {
            playSfx(this, 'buy');
            logPlay('buy', { gt: short(ex.state.time), d: ex.state.depth, line: line.id, n: ex.state.counts[line.id], all });
          }
        });
        // 자동 구매 켜기/끄기 (해금 뒤)
        if (justDown(cfg.controls.toggleAutoBuy) && meta.state.automation.includes('auto_buy')) meta.set(toggleAutomation(meta.state, 'auto_buy'));
        if (automationActive(meta.state, 'auto_buy')) this.handleExpeditionEvents(ex.autoBuy());
        if (justDown(cfg.controls.retryRun)) this.handleExpeditionEvents(ex.retryGate(world));
      }
    }
    // 모드/토글 (배치 바꾸기는 훈련장에서만)
    cfg.controls.modeKeys.forEach((k, i) => {
      if (justDown(k) && cfg.modes[i] && !ex) {
        world.setMode(cfg.modes[i]!.id);
        this.clearEnemies();
        // 융합 체험: 보스 = 결투 형태, 무리 = 소탕 형태로 다시 평가
        if (this.fusionLab) this.fusionLab.dps = {};
        this.applyFusionLab();
      }
    });
    // 융합 체험: 상대 바꾸기, 버전 바꾸기
    const lab = this.fusionLab;
    if (lab && !ex) {
      if (justDown(cfg.controls.fusionNext)) {
        lab.index = (lab.index + 1) % lab.partners.length;
        lab.on = true;
        lab.dps = {};
        this.applyFusionLab(true);
      }
      if (justDown(cfg.controls.fusionVersion)) {
        lab.version = (lab.version % (this.meta?.file.fusion.maxVersion ?? 1)) + 1;
        lab.dps = {};
        this.applyFusionLab();
      }
      // 켜기/끄기: 지금까지 잰 평균 DPS를 기억해 두고 바꿈 (같은 배치에서 비교)
      if (justDown(cfg.controls.fusionToggle)) {
        if (world.meterSpan() >= FUSION_LAB_MIN_MEASURE) lab.dps[lab.on ? 'on' : 'off'] = world.measuredDps();
        lab.on = !lab.on;
        this.applyFusionLab();
        this.showLabBanner(lab.on ? '융합 켜짐' : '융합 꺼짐', lab.on ? '혼종이 다시 섞입니다' : '주력 스킬만 · 같은 배치에서 DPS·손맛을 비교해 보세요');
      }
    }
    // 자동 조종·배속은 기록 구간(지난 출정까지의 최고 기록보다 얕은 깊이)에서만: 새 깊이를 뚫는 것은 늘 손으로
    const fluxOk = !ex || (!this.spot && fluxAllowed(ex.state.depth, fluxDepth(this.meta!.file, this.meta!.state, ex.state.skillId), !!this.meta!.challenge));
    if (ex) {
      const meta = this.meta!;
      const fx = meta.file.flux;
      const best = fluxDepth(meta.file, meta.state, ex.state.skillId);
      const why = this.spot || meta.challenge ? '직접 조작만' : best > 0 ? `깊이 ${best} 전에서만` : '기록이 생긴 뒤부터';
      const clicks = this.fluxClicks.splice(0);
      if (justDown(cfg.controls.autoMove) || clicks.some((k) => k.kind === 'auto')) {
        if (fluxOk || this.spot?.pilotOk) this.autoMove = !this.autoMove;
        else this.notify('automation', `자동 조종 · ${why}`);
      }
      if (justDown(cfg.controls.fluxSpeed)) this.fluxIndex = (this.fluxIndex + 1) % fx.speeds.length;
      // 단계 칸을 누르면 그 단계를 고르고, 꺼져 있으면 켬
      let pickOn = false;
      for (const k of clicks) {
        if (k.kind !== 'speed') continue;
        this.fluxIndex = k.index;
        pickOn = !this.fluxOn;
      }
      if (justDown(cfg.controls.fluxToggle) || clicks.some((k) => k.kind === 'toggle') || pickOn) {
        if (!fluxOk) this.notify('automation', `오버클럭 · ${why}`);
        else if (meta.flux.bank <= 0) this.notify('automation', '비축 사이클 없음');
        else this.fluxOn = !this.fluxOn;
      }
      // 기록 깊이에 닿음: 배속·자동 조종을 끄고 손을 기다림
      if (!fluxOk && !this.spot?.pilotOk && (this.fluxOn || this.autoMove)) {
        this.fluxOn = false;
        this.autoMove = false;
        this.notify('record', '기록 구간 끝 · 직접 조종');
      }
      if (this.fluxOn && meta.flux.bank <= 0) {
        this.fluxOn = false;
        this.notify('automation', '비축 사이클 소진');
      }
      // 자동 조종 중 막힌 관문: 기를 모으다 일정 시간마다 다시 도전
      if (this.spot || ex.gateReady === null || ex.gate || !(this.autoMove || this.fluxOn)) this.autoRetryAt = null;
      else {
        this.autoRetryAt ??= world.time + fx.autoRetry;
        if (world.time >= this.autoRetryAt) {
          this.autoRetryAt = null;
          this.handleExpeditionEvents(ex.retryGate(world));
        }
      }
      // 커널 자동화: 자동 조종 중 방화벽에 연달아 막히면 스스로 로그아웃하고 다시 다이브
      if (!ex.gate && this.pilotFails >= meta.baseFile.kernel.autoLogoutFails && this.autoCycle()) return;
    } else if (justDown(cfg.controls.autoMove)) this.autoMove = !this.autoMove;
    // 배속 중에는 자동 조종
    const pilot = this.autoMove || (!!ex && this.fluxOn);
    if (ex) this.logTick(ex);
    // 전투 한 걸음 (입력 → 시전 → 월드 → 출정 진행). 배속이면 한 프레임에 여러 번 (새로 누른 키는 첫 걸음만 읽음)
    const simStep = (justDown: (name: string) => boolean) => {

    // 이동 (화살표)
    const move = cfg.controls.move;
    const down = (name: string) => keys[name]?.isDown ?? false;
    let input = {
      moveX: (down(move.right) ? 1 : 0) - (down(move.left) ? 1 : 0),
      moveY: (down(move.down) ? 1 : 0) - (down(move.up) ? 1 : 0),
    };
    // 반전 베기: 이번 프레임에 새로 누른 방향키가 있으면 누르고 있는 방향키를 합친 방향으로 (JustDown은 키마다 한 번씩 모두 확인)
    if (Object.values(move).map(justDown).some(Boolean)) this.controller.pressDirection(world, input.moveX, input.moveY);
    // 조향 돌진: 손으로 누른 방향키만 (자동 이동 입력은 돌진 방향을 바꾸지 않음)
    const steer = { x: input.moveX, y: input.moveY };
    if (pilot && input.moveX === 0 && input.moveY === 0) input = combatMovementInput(world, cfg.combatMovement);
    const roll = (angle: number, auto = false): boolean => {
      if (!this.controller.dodge(world, angle)) return false;
      if (auto && this.fluxLite) return true;
      playSfx(this, 'dodge');
      if (ex) logPlay('dodge', { gt: short(ex.state.time), d: ex.state.depth, gate: !!ex.gate, ...(auto ? { auto } : {}) });
      return true;
    };
    // 구르기 (Space): 누르고 있는 방향(없으면 바라보는 방향)으로. 시전 중이면 그 시전은 끊김
    if (justDown(cfg.controls.dodge)) {
      const angle = input.moveX || input.moveY ? Math.atan2(input.moveY, input.moveX) : world.player.facing;
      roll(angle);
    }
    // 커널 프로그램 (다이브에서만): 장착한 능력 하나를 손으로
    if (ex && this.program) {
      this.program.tick(world);
      if (justDown(cfg.controls.program)) {
        const pe = this.program.use(world);
        if (pe) this.onProgram(pe, ex);
      }
    }
    // 자동 이동(V)은 예고를 보고 알아서 피함 (테스트용)
    if (pilot && world.threats) input = dodgeThreatInput(world, (a) => roll(a, true)) ?? input;

    // 조준: 무기 방향별 자동 조준(보스 세팅 = 가장 강한 적, 파밍 세팅 = 가장 많이 모인 무리), 없으면 바라보는 방향(기본) 또는 마우스
    const assist = this.controller.aimAssist(world, this.cameras.main.worldView);
    // 카메라는 진짜 보스만 따라감: 잡몹·정예를 '가장 강한 적'로 조준할 때 따라가면 처치마다 대상이 바뀌어 시점이 튐 (소탕전).
    // 출정 관문(결투)에서는 방향(조준 방식)과 상관없이 관문 보스를 따라가 보스와 그 공격 예고가 화면 안에 있게 함
    const gateBoss = ex?.gate ? world.enemies.find((e) => e.alive && e.id === ex.gate!.bossId) : undefined;
    this.camFocus = gateBoss ?? (assist?.type === 'strongest' && assist.enemy.kind === 'boss' ? assist.enemy : undefined);
    if (assist) {
      this.aimAngle = Math.atan2(assist.y - world.player.y, assist.x - world.player.x);
    } else if (cfg.controls.aimMode === 'pointer') {
      const pointer = this.input.activePointer;
      this.aimAngle = Math.atan2(pointer.worldY - world.player.y, pointer.worldX - world.player.x);
    } else {
      // 이번 프레임에 누른 방향을 바로 반영 (world.update 전이라 facing이 아직 갱신 전)
      this.aimAngle = input.moveX || input.moveY ? Math.atan2(input.moveY, input.moveX) : world.player.facing;
    }
    // 공격 중이면 실제로 벨 첫 대상(사거리 안에서 조준 방향에 가장 가까운 적) 쪽을 공격 방향으로 삼음.
    // 그래서 자동 조준이 없는 잡몹 상대에서도 캐릭터가 바라보는 방향과 공격 방향이 같음
    // 출정에서는 주력 스킬이 자동 시전 (손은 이동·구르기·구매·궁극기)
    const auto = this.autoRotation || !!ex;
    const attacking = auto || Object.values(cfg.controls.skillKeys).some(down);
    let facesTarget = !!assist;
    if (attacking && !assist) {
      const first = pickTargets(world, world.player, this.aimAngle, this.maxSkillRange, 1)[0];
      if (first) {
        this.aimAngle = Math.atan2(first.y - world.player.y, first.x - world.player.x);
        facesTarget = true;
      }
    }
    this.faceAim = attacking && facesTarget;

    // 궁극기 (R): 자동 로테이션 중에도 직접 누를 때만
    const alive = !world.player.dead;
    if (alive && justDown(cfg.controls.ultimateKey) && this.controller.tryUltimate(world, this.aimAngle)) {
      this.startUltimateShow();
      if (ex) logPlay('ult', { gt: short(ex.state.time), d: ex.state.depth, gate: !!ex.gate, auto: false });
    }
    // 자동 조종: 사거리 안에 적이 있으면 궁극기를 쿨타임마다 (형태가 바뀌면 쿨타임이 돌아와 방화벽마다 한 번은 씀). 배속 중에는 연출 없이
    else if (alive && ex && pilot && this.controller.evaluation?.ultimate && this.controller.ultimateCooldownLeft(world) <= 0 && pickTargets(world, world.player, this.aimAngle, this.maxSkillRange, 1).length > 0 && this.controller.tryUltimate(world, this.aimAngle)) {
      logPlay('ult', { gt: short(ex.state.time), d: ex.state.depth, gate: !!ex.gate, auto: true });
      if (!this.fluxLite) this.startUltimateShow();
    }

    // a 세팅 손 조작: 차징 중인 스킬 키를 누르고 있는지, 기세·미리 누른 박자 (자동 로테이션은 탭 = 아무 조작 없음)
    const charge = this.controller.charge;
    const chargeKey = charge ? cfg.controls.skillKeys[charge.skillId] : undefined;
    // 다이브: 주력 스킬은 자동 시전이지만 타이밍형 손 조작(차징·결정타)은 그 스킬 키로 (누르고 있으면 차징, 새로 누르면 결정타)
    const mainKey = ex ? cfg.controls.skillKeys[ex.state.skillId] : undefined;
    this.controller.chargeHeld = (ex ? !!mainKey && chargeKey === mainKey : !auto) && !!chargeKey && down(chargeKey);
    this.controller.tick(world, dt);

    // 스킬 (Q W E A S D X 슬롯). 새로 누름은 키마다 한 번만 읽힘
    const fresh = new Map(Object.values(cfg.controls.skillKeys).map((key) => [key, justDown(key)]));
    if (!alive) {
      // 쓰러짐: 공격하지 않음
    } else if (auto) {
      const before = this.controller.lastCast?.castNo;
      const mainFresh = !!mainKey && !!fresh.get(mainKey);
      // 결정타: 시전 중 새로 누름 (시전 중이 아니면 아래 자동 시전이 그대로 씀)
      if (ex && mainFresh && this.controller.isCasting(world)) this.controller.tryCast(world, ex.state.skillId, this.aimAngle, { fresh: true });
      this.controller.autoCast(world, { steer, ...(mainKey ? { held: down(mainKey), fresh: mainFresh } : {}) });
      const cast = this.controller.lastCast;
      // 방향키로 잡은 돌진을 처음 쓴 순간 한 번 안내
      if (cast && cast.castNo !== before && (steer.x || steer.y) && this.controller.steers(cast.skillId))
        this.once('steerDash', () => this.notify('form', '방향키 쪽으로 돌진'));
    } else {
      this.castFromKeys(fresh, down);
    }
    this.startCastFx();

    world.update(dt, input);
    // 출정 진행 (처치 기, 깊이, 관문, 쓰러짐, 축척). 훈련장에서는 처치 이벤트를 버림
    if (ex) this.handleExpeditionEvents(ex.update(world, dt));
    else world.drainKills();
    return assist;
    };
    const assist = simStep(justDown);
    // 배속: 저장 시간을 써서 같은 프레임에 더 돌림 (계산 시간 상한까지, 기록 구간을 벗어나거나 쓰러지면 그만)
    this.fluxSpeedNow = 1;
    if (ex && this.fluxOn) {
      const meta = this.meta!;
      const fx = meta.file.flux;
      const best = fluxDepth(meta.file, meta.state, ex.state.skillId);
      const none = () => false;
      const t0 = performance.now();
      let extra = 0;
      while (this.fluxOn && extra < fx.speeds[this.fluxIndex]! - 1 && extra * dt < meta.flux.bank && this.breachAt === null && !world.player.dead && fluxAllowed(ex.state.depth, best, !!meta.challenge) && performance.now() - t0 < fx.frameBudgetMs) {
        simStep(none);
        extra++;
      }
      meta.spendFlux(extra * dt);
      this.fluxSpeedNow = 1 + extra;
    }
    this.showPlayerHits();
    this.showHeals();
    this.collectAttackImpacts();
    // 훈련장에서 쓰러지면 바로 체력 회복 (연습용)
    if (!ex && world.player.dead) world.resetPlayerHealth();
    this.drawTelegraphs();
    this.drawProgram();
    this.drawAttackImpacts();
    this.drawGimmicks();
    this.applyImpacts();
    this.updateUltimateShow();

    this.drawPlayer();
    this.drawEnemies();
    this.updateCorpses();
    this.updateBossDeath();
    this.drawMechanicCue();
    this.updateCameraLerp();
    this.drawStanceGauge();
    this.updateTimeStop();
    this.drawAimAssist(assist);
    this.drawEffects();
    this.drawGhosts();
    this.drawEvadeTrail();
    this.drawBossTrail();
    this.syncStage();
    this.drawBuffCounter();
    this.showDamageNumbers();
    this.updateTotals();
    this.updateHud();
    this.updateHurtTexts();
  }

  /** 맞은 피해: 캐릭터 머리 위 빨간 숫자, 작은 흔들림 */
  private showPlayerHits(): void {
    const ex = this.expedition;
    for (const h of this.world.drainPlayerHits()) {
      // 플레이 로그: 무엇에 맞았는지 (배속 중에는 남기지 않음, 봇의 반응·실수를 맞추는 근거)
      if (ex && !this.fluxOn) logPlay('hit', { gt: short(ex.state.time), d: ex.state.depth, a: h.attackId, dmg: short(h.amount), gate: !!ex.gate, pilot: this.autoMove });
      if (this.spot && this.world.time <= this.spot.countUntil) {
        const name = (sandboxConfig.threat.specialAttacks[h.attackId] ?? Object.values(sandboxConfig.threat.attacks).flat().find((x) => x.id === h.attackId))?.name ?? h.attackId;
        const a = (this.spot.end.attacks[h.attackId] ??= { name, hits: 0, damage: 0 });
        a.hits++;
        a.damage += h.amount;
        this.spot.end.taken += h.amount;
      }
      playSfx(this, 'player_hurt');
      this.addingDamageText = true;
      const text = this.add
        .text(h.x, h.y - this.playerHeight, `-${Math.round(h.amount)}`, { ...this.textStyle(V.drops.fontSize + 2, V.threat.hpColor), stroke: '#05060c', strokeThickness: 3 })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.text + 3);
      this.addingDamageText = false;
      this.hurtTexts.push({ text, x: h.x, y: h.y - this.playerHeight, start: this.time.now });
    }
  }

  /** 흡혈 회복: 캐릭터 머리 위 초록 숫자 (threat.healInterval초마다 모아서, 1 미만이면 다음으로) */
  private showHeals(): void {
    this.healAccum += this.world.drainPlayerHeal();
    const tv = V.threat;
    if (this.healAccum < 1 || this.time.now - this.healShownAt < tv.healInterval * 1000) return;
    const amount = Math.floor(this.healAccum);
    this.healAccum -= amount;
    this.healShownAt = this.time.now;
    const p = this.world.player;
    this.addingDamageText = true;
    const text = this.add
      .text(p.x, p.y - this.playerHeight, `+${amount}`, { ...this.textStyle(V.drops.fontSize + 1, tv.healColor), stroke: '#05060c', strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.text + 3);
    this.addingDamageText = false;
    this.hurtTexts.push({ text, x: p.x, y: p.y - this.playerHeight, start: this.time.now });
  }

  /** 피격 흰빛: 적 그림과 같은 프레임을 흰색으로 채워 alpha만큼 위에 겹침 (0이면 숨김) */
  private drawHitFlash(v: EnemyView, alpha: number): void {
    if (alpha <= 0 || this.stage) {
      v.flash?.setVisible(false);
      return;
    }
    v.flash ??= this.add.sprite(0, 0, v.sprite.texture.key).setTintMode(Phaser.TintModes.FILL).setTint(0xffffff);
    v.flash
      .setVisible(true)
      .setTexture(v.sprite.texture.key, v.sprite.frame.name)
      .setPosition(v.sprite.x, v.sprite.y)
      .setOrigin(v.sprite.originX, v.sprite.originY)
      .setFlipX(v.sprite.flipX)
      .setScale(v.sprite.scaleX, v.sprite.scaleY)
      .setDepth(v.sprite.depth + 0.1)
      .setAlpha(alpha);
  }

  /** 위장을 벗는 연출 중인 적 */
  private revealing(e: SimEnemy): boolean {
    return !!e.reveal && this.world.time < e.reveal.until;
  }

  /** 적이 맞음: 순간 정지·번쩍임·밀림 시작, 같은 적에는 fxEveryMs마다 타격 이펙트 (크기는 피해 ÷ 전투력) */
  private onEnemyHit(enemyId: number, amount: number, x: number, y: number, source: string, castId: number | undefined): void {
    const e = this.world.enemies.find((x2) => x2.id === enemyId);
    const v = e && this.enemies.get(enemyId);
    if (!e || !v || this.revealing(e)) return;
    const p = this.world.player;
    const hf = V.hitFeel;
    const now = this.time.now;
    const ref = this.controller.evaluation?.combatPower ?? 0;
    v.hitAt = now;
    v.hitAngle = Math.atan2(e.y - p.y, e.x - p.x);
    // 타격음: 한 시전이 한 적에게 내는 소리는 본 타격('hit')만, 뒤따르는 부가 타격(추가 적중·연발·표식 등)은 그 적의 첫 피해일 때만
    if (source === 'hit' || source === 'ultimate' || castId === undefined || v.sfxCast !== castId) playSfx(this, 'hit');
    v.sfxCast = castId;
    // 번쩍·멈춤: 같은 적은 flashEveryMs마다, 보스·정예는 큰 한 방만
    const heavy = e.kind === 'boss' || !!e.elite;
    const ec = V.eyeComfort;
    const flashing = [...this.enemies.values()].filter((o) => o.flashAt !== undefined && now - o.flashAt < hf.flashMs).length;
    if (flashing < ec.flashMax && (v.flashAt ?? -Infinity) + hf.flashEveryMs <= now && (!heavy || (ref > 0 && amount >= ref * hf.heavyRatio))) v.flashAt = now;
    this.stage?.hit(enemyId, v.hitAngle, heavy ? hf.heavyKnockback : hf.knockback, v.flashAt === now);
    if ((v.hitFxAt ?? -Infinity) + hf.fxEveryMs > now) return;
    // 눈 피로: 타격 불꽃·충격파는 동시에 hitFxMax개, hitFxWindowMs마다 hitFxPerWindow개까지
    const recent = this.hitFx.filter((h) => (this.world.time - h.start) * 1000 < ec.hitFxWindowMs).length;
    if (this.hitFx.length >= ec.hitFxMax || recent >= ec.hitFxPerWindow) return;
    v.hitFxAt = now;
    const scale = ref > 0 ? Math.min(hf.maxScale, Math.max(hf.minScale, 0.8 + 0.35 * Math.log10(Math.max(1e-3, amount / ref) * 10))) : 1;
    this.hitFx.push({ x, y: y - this.bodyHeight(e) / 2, angle: v.hitAngle, scale, start: this.world.time });
  }

  /** 판정 순간의 적 공격을 모음 (화면은 흔들지 않음) */
  private collectAttackImpacts(): void {
    for (const impact of this.world.drainAttackImpacts()) {
      this.logState.used[impact.attack.id] = (this.logState.used[impact.attack.id] ?? 0) + 1;
      if (this.fluxLite) continue;
      this.attackImpacts.push({ impact, start: this.world.time, ...(impact.attack.shape === 'safe' ? { spots: this.safeImpactSpots(impact) } : {}) });
      if (impact.boss) this.playBossSfx('hit', this.world.enemies.find((e) => e.id === impact.enemyId), impact.attack.id);
    }
    this.playBossWarnings();
    this.announceReveal();
  }

  /** 위장을 벗은 보스: 껍데기가 깨지는 순간 진짜 이름과 소리 한 번 */
  private revealed: SimEnemy['reveal'] | null = null;
  private announceReveal(): void {
    const ex = this.expedition;
    const boss = ex?.gate && this.world.enemies.find((e) => e.id === ex.gate!.bossId);
    if (!boss || !boss.reveal || boss.reveal.masked || boss.reveal === this.revealed) return;
    this.revealed = boss.reveal;
    this.notify('gate', gateBoss(ex.file, ex.gate!.depth, !!ex.gate!.final).name);
    if (this.fluxLite) return;
    playSfx(this, `hit_${familyOf(boss.type)}`, bossVoices.gain.hit);
    playSfx(this, `warn_${familyOf(boss.type)}`, bossVoices.gain.warn);
  }

  private playBossSfx(kind: 'warn' | 'hit', boss: SimEnemy | undefined, attackId: string): void {
    if (boss) playBossAttack(this, kind, appearanceOf(boss).type, attackId);
  }

  /** 보스가 새 공격을 예고하면 한 번 (겹치는 패턴은 함께 시작하므로 소리도 한 번) */
  private bossWarnedAt = -Infinity;
  private playBossWarnings(): void {
    // 새 다이브·장면에서는 전투 시각이 처음부터 다시 흐름
    if (this.bossWarnedAt > this.world.time) this.bossWarnedAt = -Infinity;
    for (const t of this.world.telegraphs) {
      if (t.start <= this.bossWarnedAt) continue;
      const e = this.world.enemies.find((x) => x.id === t.enemyId);
      if (e?.kind !== 'boss') continue;
      this.bossWarnedAt = t.start;
      if (!this.fluxLite) this.playBossSfx('warn', e, t.attack.id);
    }
  }

  /** 그로기가 끝나기 직전 한 번: 소리가 끝날 때 다시 움직임 */
  private groggyEndFor: number | null = null;
  private playGroggyEnd(until: number): void {
    const lead = audioConfig.sounds[GROGGY_END_SFX]?.duration ?? 0;
    if (this.groggyEndFor === until || until - this.world.time > lead) return;
    this.groggyEndFor = until;
    playSfx(this, GROGGY_END_SFX);
  }

  /** 안전지대형 공격이 떨어지는 자리: 화면 안에서 빈 원 밖 (판정과 무관한 그림 자리, 떨어질 때 한 번 정함) */
  private safeImpactSpots(impact: AttackImpact): { x: number; y: number }[] {
    const im = V.threat.impact;
    const view = this.cameras.main.worldView;
    const ar = this.world.config.arena;
    const spots: { x: number; y: number }[] = [];
    for (let tries = 0; spots.length < im.safeFxCount && tries < im.safeFxCount * 12; tries++) {
      const x = Math.max(0, view.x) + Math.random() * (Math.min(ar.width, view.right) - Math.max(0, view.x));
      const y = Math.max(0, view.y) + Math.random() * (Math.min(ar.height, view.bottom) - Math.max(0, view.y));
      if ((impact.holes ?? []).some((h) => Math.hypot(x - h.x, y - h.y) < h.r + im.safeFxRadius * 0.5)) continue;
      spots.push({ x, y });
    }
    return spots;
  }

  /** 적 공격 하나의 예고 모양 (그림을 맞출 범위, 반지름 r은 이미 크기 배율을 곱한 값) */
  private threatShape(a: EnemyAttackDef, scale: number, r: number): ThreatShape {
    if (a.shape === 'line') return { shape: 'line', length: (a.length ?? 0) * scale, width: (a.width ?? 0) * scale, centered: !!a.centered };
    if (a.shape === 'cone') return { shape: 'cone', radius: r, spread: ((a.angleDeg ?? 0) * Math.PI) / 180 };
    return { shape: 'circle', radius: r };
  }

  /** 적 공격 판정 이펙트: 예고 범위가 잠깐 번쩍이고, 그 자리에 실제 공격 그림이 떨어짐 (이펙트 투명도 옵션과 무관하게 항상 보임) */
  private drawAttackImpacts(): void {
    const im = V.threat.impact;
    const now = this.world.time;
    const g = this.impactG;
    g.clear();
    this.attackImpacts = this.attackImpacts.filter((a) => now - a.start < im.duration);
    this.stage?.beginFx();
    let used = 0;
    for (const { impact: t, start, spots } of this.attackImpacts) {
      const a = t.attack;
      const age = now - start;
      // 남은 위험 지대가 돌거나 커지거나 움직이면 판정 그림도 지금 자리를 따라감 (그림 = 맞는 범위)
      const { x, y, angle } = t.hazard ?? t;
      const r = t.hazard?.radius ?? (a.radius ?? 0) * t.scale;
      const inner = t.hazard?.inner ?? (a.inner ?? 0) * t.scale;
      const len = (a.length ?? 0) * t.scale;
      const width = (a.width ?? 0) * t.scale;
      // 번쩍임: 판정 범위를 밝게 채웠다가 빠르게 사라짐
      if (im.flashSeconds > 0 && age < im.flashSeconds) {
        // 넓은 범위일수록 옅게 (지진·폭주 일격처럼 화면을 덮는 번쩍임 방지)
        const area = a.shape === 'circle' || a.shape === 'ring' ? Math.PI * r * r : a.shape === 'cone' ? (Math.PI * r * r * (a.angleDeg ?? 0)) / 360 : a.shape === 'line' ? len * width : V.view.width * V.view.height;
        const areaK = Math.min(1, Math.sqrt(im.flashAreaCap / Math.max(1, area)));
        const alpha = im.flashAlpha * (1 - age / im.flashSeconds) * (t.boss ? 1 : im.mobFlashScale) * areaK;
        const c = hex(im.flashColor);
        g.fillStyle(c, alpha);
        if (this.stage && a.shape !== 'safe') this.fx3d({ key: IMPACT_FILL, t: age / im.flashSeconds, age, color: im.flashColor, alpha: 1, shape: 'circle', x, y, radius: r, angle }, start, { alpha: alpha / im.flashAlpha, clip: attackShape(a, x, y, angle, t.scale, r, inner) });
        else if (a.shape === 'circle') g.fillCircle(x, y, r);
        else if (a.shape === 'ring') g.lineStyle(r - inner, c, alpha).strokeCircle(x, y, (inner + r) / 2);
        else if (a.shape === 'cone') {
          const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
          g.slice(x, y, r, angle - half, angle + half).fillPath();
        } else if (a.shape === 'safe') {
          // 위험한 곳 전체 번쩍임 (넓이로 옅게 하지 않음: 화면 전체 공격이라 맞는 순간이 보여야 함), 빈 원은 안전 색으로 다시
          const ar = this.world.config.arena;
          const k = 1 - age / im.flashSeconds;
          g.fillStyle(c, im.safeFlashAlpha * k).fillRect(0, 0, ar.width, ar.height);
          for (const h of t.holes ?? []) g.fillStyle(hex(V.threat.safeColor), 0.3 * k).fillCircle(h.x, h.y, h.r);
        } else {
          const from = a.centered ? -len / 2 : 0;
          g.lineStyle(width, c, alpha).lineBetween(x + Math.cos(angle) * from, y + Math.sin(angle) * from, x + Math.cos(angle) * (from + len), y + Math.sin(angle) * (from + len));
        }
      }
      // 안전지대형: 화면 안 위험한 곳(빈 원 밖)에 공격 그림을 흩뿌림
      if (a.shape === 'safe') {
        const sfx = V.fx[im.safeFx];
        if (!sfx) continue;
        for (const [i, sp] of (spots ?? []).entries()) {
          if (this.stage) {
            this.fx3d({ key: im.safeFx, t: age / im.duration, age, color: '#ffffff', alpha: 1, shape: 'circle', x: sp.x, y: sp.y, radius: im.safeFxRadius }, start + i * 0.37);
            continue;
          }
          while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, sfx.sheet));
          const s = this.impactPool[used++]!;
          this.placeFx(s, { key: im.safeFx, t: age / im.duration, color: '#ffffff', alpha: 1, shape: 'circle', x: sp.x, y: sp.y, radius: im.safeFxRadius, angle: 0 }, sfx);
          s.setAlpha(sfx.alpha * (age / im.duration > FADE_FROM ? 1 - (age / im.duration - FADE_FROM) / (1 - FADE_FROM) : 1));
        }
        continue;
      }
      // 실제 공격 그림
      const key: string | undefined = im.byAttack[a.id] ?? (im.fx as Record<string, string>)[a.shape];
      const fx = key ? V.fx[key] : undefined;
      if (!fx) continue;
      if (this.stage) {
        this.fx3d({ key: key!, t: age / im.duration, age, color: '#ffffff', alpha: 1, shape: 'circle', x, y, radius: r, angle }, start + t.angle, { clip: attackShape(a, x, y, angle, t.scale, r, inner) });
        continue;
      }
      while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
      const s = this.impactPool[used++]!;
      const base = { key, t: age / im.duration, color: '#ffffff', alpha: 1 };
      // 그림의 보이는 영역을 예고 범위에 정확히 맞춤 (fxFit.ts)
      this.placeFx(s, { ...base, shape: 'circle', x, y, radius: Math.max(r, 1), angle: a.shape === 'cone' || a.shape === 'line' ? angle : 0 }, fx, this.threatShape(a, t.scale, r));
      const fade = base.t > FADE_FROM ? 1 - (base.t - FADE_FROM) / (1 - FADE_FROM) : 1;
      s.setAlpha(fx.alpha * fade);
    }
    // 위험 지대 (불길·지뢰·회전 빔·퍼지는 충격파): 예고 때와 같은 색(hazardColor)으로 남은 동안 채우고, 공격별 그림을 모양에 맞게 계속 재생
    const tv = V.threat;
    const hc = hex(tv.hazardColor);
    for (const h of this.world.hazards) {
      const a = h.attack;
      const age = now - h.start;
      const life = Math.min(1, (h.until - now) / 0.3);
      const alpha = tv.hazardAlpha * life * (0.8 + 0.2 * Math.sin(now * 12));
      const len = (a.length ?? 0) * h.scale;
      const from = a.centered ? -len / 2 : 0;
      const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
      g.fillStyle(hc, alpha).lineStyle(1.5, hc, Math.min(1, alpha * 3));
      if (this.stage) {
        // 3D 화면은 무대가 땅에 그림
      } else if (a.shape === 'circle') g.fillCircle(h.x, h.y, h.radius).strokeCircle(h.x, h.y, h.radius);
      else if (a.shape === 'ring') g.lineStyle(Math.max(2, h.radius - h.inner), hc, alpha * 2).strokeCircle(h.x, h.y, (h.radius + h.inner) / 2);
      else if (a.shape === 'cone') g.slice(h.x, h.y, h.radius, h.angle - half, h.angle + half).fillPath();
      else if (a.shape === 'line') g.lineStyle((a.width ?? 0) * h.scale, hc, alpha * 2).lineBetween(h.x + Math.cos(h.angle) * from, h.y + Math.sin(h.angle) * from, h.x + Math.cos(h.angle) * (from + len), h.y + Math.sin(h.angle) * (from + len));
      const fxKey = tv.hazardFx[a.id];
      const fx = fxKey ? V.fx[fxKey] : undefined;
      if (!fx) continue;
      if (this.stage) {
        this.fx3d({ key: fxKey!, age, color: '#ffffff', alpha: 1, shape: 'circle', x: h.x, y: h.y, radius: h.radius, angle: h.angle }, h.start, { alpha: life, hold: true, clip: attackShape(a, h.x, h.y, h.angle, h.scale, h.radius || (a.radius ?? 0) * h.scale, h.inner) });
        continue;
      }
      // 한 번 재생하는 그림(빔·충격파)은 가운데 프레임을 되풀이해 남은 동안 계속 보이게
      const t = HAZARD_LOOP.from + ((age / HAZARD_LOOP.period) % 1) * (HAZARD_LOOP.to - HAZARD_LOOP.from);
      const base = { key: fxKey!, age, t, color: '#ffffff', alpha: 1 };
      const put = (v: Visual, fit?: ThreatShape) => {
        while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
        const s = this.impactPool[used++]!;
        this.placeFx(s, v, fx, fit);
        s.setAlpha(fx.alpha * life);
      };
      if (a.shape === 'line') put({ ...base, shape: 'circle', x: h.x, y: h.y, radius: 1, angle: h.angle }, this.threatShape(a, h.scale, 0));
      else if (a.shape === 'cone') {
        // 부채꼴 안에 불길 여러 개 (가까운 쪽은 작게)
        for (const [along, side] of HAZARD_CONE_SPOTS) {
          const ang = h.angle + half * side;
          put({ ...base, shape: 'circle', x: h.x + Math.cos(ang) * h.radius * along, y: h.y + Math.sin(ang) * h.radius * along, radius: h.radius * HAZARD_CONE_FLAME * (0.6 + along * 0.6), angle: 0 });
        }
      } else put({ ...base, shape: 'circle', x: h.x, y: h.y, radius: h.radius, angle: 0 }, { shape: 'circle', radius: h.radius });
    }
    // 타격 이펙트: 공격 방향으로 튀는 불꽃 + 작은 충격파 (피해 크기만큼 크게)
    const hf = V.hitFeel;
    this.hitFx = this.hitFx.filter((h) => now - h.start < hf.fxDuration);
    for (const h of this.hitFx) {
      const t = (now - h.start) / hf.fxDuration;
      const base = { t, color: '#ffffff', alpha: 1 };
      for (const [key, v] of [
        ['hit_ring', { ...base, key: 'hit_ring', shape: 'circle' as const, x: h.x, y: h.y, radius: hf.ringRadius * h.scale, angle: 0 }],
        ['hit_spark', { ...base, key: 'hit_spark', shape: 'cone' as const, x: h.x - Math.cos(h.angle) * hf.sparkRadius * h.scale * 0.35, y: h.y - Math.sin(h.angle) * hf.sparkRadius * h.scale * 0.35, radius: hf.sparkRadius * h.scale, angle: h.angle, spread: Math.PI / 2 }],
      ] as const) {
        const fx = V.fx[key];
        if (!fx) continue;
        if (this.stage) {
          this.fx3d(v, h.start + h.x);
          continue;
        }
        while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
        const s = this.impactPool[used++]!;
        this.placeFx(s, v, fx);
      }
    }
    // 적 이펙트 (순간이동·지원·소환)
    for (const ev of this.world.drainEnemyFx()) this.enemyFx.push({ ...ev, start: now });
    this.enemyFx = this.enemyFx.filter((f) => now - f.start < im.duration * 1.6);
    for (const f of this.enemyFx) {
      const key = tv.enemyFx[f.key] ?? f.key;
      const fx = V.fx[key];
      if (!fx) continue;
      if (this.stage) {
        this.fx3d({ key, t: (now - f.start) / (im.duration * 1.6), age: now - f.start, color: '#ffffff', alpha: 1, shape: 'circle', x: f.x, y: f.y, radius: f.radius }, f.start + f.x);
        continue;
      }
      while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
      const s = this.impactPool[used++]!;
      const t = (now - f.start) / (im.duration * 1.6);
      this.placeFx(s, { key, t, color: '#ffffff', alpha: 1, shape: 'circle', x: f.x, y: f.y, radius: f.radius, angle: 0 }, fx);
      s.setAlpha(fx.alpha * (t > FADE_FROM ? 1 - (t - FADE_FROM) / (1 - FADE_FROM) : 1));
    }
    for (let i = used; i < this.impactPool.length; i++) this.impactPool[i]!.setVisible(false);
  }

  private updateHurtTexts(): void {
    const d = V.drops;
    this.hurtTexts = this.hurtTexts.filter((t) => {
      const k = (this.time.now - t.start) / (d.duration * 500);
      if (k >= 1) {
        t.text.destroy();
        return false;
      }
      t.text.setAlpha(1 - k).setPosition(t.x, t.y - d.rise * k);
      return true;
    });
  }

  /** 무적 글자 (블룸 없는 피해 숫자 카메라, 처음 쓸 때 만듦) */
  private invulnLabel: Phaser.GameObjects.Text | null = null;

  /** 무적인 적(방화벽 단계 잠금 재구성): 몸 둘레에 도는 육각 방벽과 머리 위 '무적 남은 초' */
  private drawInvuln(g: Phaser.GameObjects.Graphics, enemies: SimEnemy[]): void {
    const iv = V.expedition.invuln;
    const now = this.world.time;
    const e = enemies.find((x) => this.world.invulnerable(x));
    // 본모습을 드러내는 동안은 몸이 보이게 방벽을 그리지 않음
    if (!e || this.revealing(e)) {
      this.invulnLabel?.setVisible(false);
      return;
    }
    // 단계 전환을 기다리는 동안은 남은 시간이 정해지지 않음
    const left = e.phaseWait || e.sequence ? Infinity : e.invulnUntil! - now;
    const body = this.bodyHeight(e);
    const cx = e.x;
    const cy = e.y - body / 2;
    const r = e.radius * (e.sizeScale ?? 1) + iv.pad;
    const pulse = 0.75 + 0.25 * Math.sin(now * Math.PI * 2 * iv.pulseHz);
    // 끝나기 직전에는 옅어짐 (곧 풀린다는 신호)
    const a = iv.alpha * pulse * Math.min(1, left / 0.3);
    const c = hex(iv.color);
    const hexPts = (rad: number, rot: number) => Array.from({ length: 6 }, (_, i) => new Phaser.Math.Vector2(cx + Math.cos(rot + (i * Math.PI) / 3) * rad, cy + Math.sin(rot + (i * Math.PI) / 3) * rad));
    g.fillStyle(c, a * 0.18).fillPoints(hexPts(r, now * iv.spin), true);
    g.lineStyle(2, c, a).strokePoints(hexPts(r, now * iv.spin), true);
    g.lineStyle(1, c, a * 0.6).strokePoints(hexPts(r * 0.78, -now * iv.spin * 1.5), true);
    if (!this.invulnLabel) {
      this.addingDamageText = true;
      this.invulnLabel = this.add.text(0, 0, '', { ...this.textStyle(iv.labelSize, iv.color), stroke: '#05060c', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5, 1).setDepth(DEPTH.text + 2);
      this.addingDamageText = false;
    }
    this.invulnLabel.setText(e.sequence ? `${iv.label} ${e.sequence.index}/${e.sequence.steps.length}` : e.phaseWait ? iv.label : `${iv.label} ${left.toFixed(1)}`).setPosition(cx, e.y - body - 6).setAlpha(Math.min(1, left / 0.3)).setVisible(true);
  }

  /** 지금 그로기인 방화벽 보스와 끝나는 시각 */
  private groggyBoss(): { id: number; until: number } | null {
    const gate = this.meta?.expedition?.gate;
    if (gate?.groggyUntil === undefined || this.world.time >= gate.groggyUntil) return null;
    return { id: gate.bossId, until: gate.groggyUntil };
  }

  private groggyLabel: Phaser.GameObjects.Text | null = null;

  /** 그로기인 방화벽 보스(대표기를 맞지 않고 넘김): 머리 위 '그로기 남은 초 · 피해 +n%' (보스 색은 groggyTint) */
  private drawGroggy(): void {
    const gate = this.meta?.expedition?.gate;
    const now = this.world.time;
    const e = gate?.groggyUntil !== undefined ? this.world.enemies.find((x) => x.alive && x.id === gate.bossId) : undefined;
    if (!gate || !e || now >= gate.groggyUntil! || this.world.invulnerable(e)) {
      this.groggyLabel?.setVisible(false);
      return;
    }
    if (!this.groggyLabel) {
      this.addingDamageText = true;
      this.groggyLabel = this.add.text(0, 0, '', { ...this.textStyle(V.expedition.invuln.labelSize, V.run.gimmick.groggyColor), stroke: '#05060c', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5, 1).setDepth(DEPTH.text + 2);
      this.addingDamageText = false;
    }
    this.playGroggyEnd(gate.groggyUntil!);
    const bonus = Math.round(((e.damageTaken ?? 1) - 1) * 100);
    this.groggyLabel.setText(`${V.bossBar.groggyLabel} ${(gate.groggyUntil! - now).toFixed(1)} · 피해 +${bonus}%`).setPosition(e.x, e.y - this.bodyHeight(e) - 6).setVisible(true);
  }

  /** 던전 기믹 (월드): 보호막 원(남은 만큼 굵게), 송신기 → 보호받는 잡몹 연결선, 드론 → 보스 연결선 */
  private drawGimmicks(): void {
    const g = this.gimmickG;
    g.clear();
    const gm = V.run.gimmick;
    const enemies = this.world.enemies.filter((e) => e.alive);
    for (const e of enemies) {
      if (!e.shield || e.shield <= 0 || !e.shieldMax) continue;
      const k = Math.min(1, e.shield / e.shieldMax);
      const r = e.radius * (e.sizeScale ?? 1) + 6;
      const y = e.y - this.bodyHeight(e) / 2;
      g.lineStyle(1 + 2 * k, hex(gm.shieldColor), gm.shieldAlpha).strokeCircle(e.x, y, r);
      g.fillStyle(hex(gm.shieldColor), gm.shieldAlpha * 0.25 * k).fillCircle(e.x, y, r);
    }
    g.lineStyle(1, hex(gm.tetherColor), gm.shieldAlpha * 0.6);
    for (const t of enemies.filter((e) => e.tag === 'transmitter')) {
      for (const e of enemies) if (e !== t && (e.shield ?? 0) > 0 && e.kind !== 'boss') g.lineBetween(t.x, t.y - 10, e.x, e.y - 10);
    }
    const boss = enemies.find((e) => e.kind === 'boss');
    this.drawInvuln(g, enemies);
    this.drawGroggy();
    if (boss) {
      g.lineStyle(1, hex(gm.droneTint), gm.shieldAlpha * 0.6);
      for (const d of enemies.filter((e) => e.tag === 'drone')) g.lineBetween(d.x, d.y - 10, boss.x, boss.y - this.bodyHeight(boss) / 2);
    }
  }

  /** 도는 공격 표시: 갈래마다 도는 쪽으로 화살표 호 (예고와 남은 위험 지대 모두, 그 공격과 같은 색) */
  private drawRotateCue(c: number, a: EnemyAttackDef, x: number, y: number, angle: number, scale: number): void {
    if (!a.rotateDeg) return;
    const g = this.rotateG;
    const rc = V.threat.rotateCue;
    const dir = Math.sign(a.rotateDeg);
    const sweep = (Math.abs(a.rotateDeg) * Math.PI * rc.seconds) / 180;
    const reach = (a.shape === 'line' ? (a.length ?? 0) / (a.centered ? 2 : 1) : (a.radius ?? 0)) * scale;
    const r = Math.min(reach * rc.radiusRatio, rc.maxRadius);
    // 부채꼴은 도는 쪽 가장자리에서, 직선은 가운데 줄에서 시작
    const edge = a.shape === 'cone' ? ((a.angleDeg ?? 0) * Math.PI) / 360 : 0;
    for (const arm of a.centered ? [angle, angle + Math.PI] : [angle]) {
      const from = arm + dir * edge;
      const to = from + dir * sweep;
      g.lineStyle(rc.width, c, rc.alpha).beginPath().arc(x, y, r, from, to, dir < 0).strokePath();
      const px = x + Math.cos(to) * r;
      const py = y + Math.sin(to) * r;
      const h = to + (dir * Math.PI) / 2;
      const p = (turn: number) => [px + Math.cos(h + turn) * rc.head, py + Math.sin(h + turn) * rc.head] as const;
      g.fillStyle(c, rc.alpha).fillTriangle(...p(0), ...p(2.4), ...p(-2.4));
    }
  }

  /** 흘러가는 위험 지대가 갈 방향: 앞쪽에 화살촉 하나 (도는 공격의 화살표와 같은 굵기·색) */
  private drawDriftCue(c: number, a: EnemyAttackDef, x: number, y: number, angle: number, scale: number): void {
    if (!a.drift) return;
    const rc = V.threat.rotateCue;
    const h = a.drift < 0 ? angle + Math.PI : angle;
    const reach = (a.radius ?? 0) * scale * rc.radiusRatio;
    const p = (turn: number) => [x + Math.cos(h) * reach + Math.cos(h + turn) * rc.head, y + Math.sin(h) * reach + Math.sin(h + turn) * rc.head] as const;
    this.rotateG.fillStyle(c, rc.alpha).fillTriangle(...p(0), ...p(2.4), ...p(-2.4));
  }

  /** 적 공격 예고: 범위 테두리 + 판정까지 차오르는 채움. 적은 예고 동안 공격 동작을 한 번 재생 (판정 순간에 끝남) */
  private drawTelegraphs(): void {
    const g = this.telegraphG;
    g.clear();
    this.rotateG.clear();
    const tv = V.threat;
    const now = this.world.time;
    const live = new Set<number>();
    for (const t of this.world.telegraphs) {
      live.add(t.id);
      const a = t.attack;
      // 피하면 끝인 공격은 빨강, 판정 뒤에도 이어지는 공격은 남는 색
      const c = hex(lingers(a) ? tv.hazardColor : tv.telegraphColor);
      const k = Math.min(1, Math.max(0, (now - t.start) / Math.max(0.01, t.at - t.start)));
      const r = (a.radius ?? 0) * t.scale;
      // 추적 예고: 따라오는 동안은 옅게, 자리가 고정되는 순간부터 굵게 + 잠깐 밝게 (그때 피하면 됨)
      const lockAt = a.track ? t.at - a.track : undefined;
      const tracking = lockAt !== undefined && now < lockAt;
      const lockFlash = lockAt !== undefined && !tracking && now < lockAt + tv.trackLock.lockFlash;
      g.lineStyle(lockAt !== undefined && !tracking ? tv.trackLock.lockedWidth : 1.5, c, tracking ? tv.trackLock.trackingAlpha : tv.outlineAlpha);
      if (a.shape === 'circle') {
        g.strokeCircle(t.x, t.y, r);
        g.fillStyle(c, tv.fillAlpha).fillCircle(t.x, t.y, r * k);
        if (lockFlash) g.fillStyle(c, tv.trackLock.lockFlashAlpha).fillCircle(t.x, t.y, r);
      } else if (a.shape === 'ring') {
        const inner = (a.inner ?? 0) * t.scale;
        g.strokeCircle(t.x, t.y, r).strokeCircle(t.x, t.y, inner);
        g.lineStyle((r - inner) * k, c, tv.fillAlpha).strokeCircle(t.x, t.y, inner + ((r - inner) * k) / 2);
      } else if (a.shape === 'safe') {
        // 경기장 전체가 위험, 빈 원만 안전 (초록)
        const ar = this.world.config.arena;
        g.fillStyle(c, tv.fillAlpha * 0.35 * (0.4 + 0.6 * k)).fillRect(0, 0, ar.width, ar.height);
        g.lineStyle(2, c, tv.outlineAlpha).strokeRect(0, 0, ar.width, ar.height);
        for (const h of t.holes ?? []) {
          g.fillStyle(hex(tv.safeColor), 0.22).fillCircle(h.x, h.y, h.r);
          g.lineStyle(2, hex(tv.safeColor), 0.95).strokeCircle(h.x, h.y, h.r);
        }
      } else if (a.shape === 'cone') {
        const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
        g.beginPath().moveTo(t.x, t.y).arc(t.x, t.y, r, t.angle - half, t.angle + half).closePath().strokePath();
        g.fillStyle(c, tv.fillAlpha).slice(t.x, t.y, r * k, t.angle - half, t.angle + half).fillPath();
      } else {
        const len = (a.length ?? 0) * t.scale;
        const w = (a.width ?? 0) * t.scale;
        const ux = Math.cos(t.angle);
        const uy = Math.sin(t.angle);
        const corner = (along: number, side: number) => new Phaser.Math.Vector2(t.x + ux * along - uy * side, t.y + uy * along + ux * side);
        const from = a.centered ? -len / 2 : 0;
        const quad = (l: number) => [corner(from, -w / 2), corner(from + l, -w / 2), corner(from + l, w / 2), corner(from, w / 2)];
        g.strokePoints(quad(len), true);
        g.fillStyle(c, tv.fillAlpha).fillPoints(quad(len * k), true);
      }
      this.drawRotateCue(c, a, t.x, t.y, t.angle, t.scale);
      this.drawDriftCue(c, a, t.x, t.y, t.angle, t.scale);
      // 적 공격 동작: 예고 시간에 맞춰 한 번
      if (!this.attackAnimFor.has(t.id)) {
        this.attackAnimFor.set(t.id, t.enemyId);
        const e = this.world.enemies.find((x) => x.id === t.enemyId);
        const view = e && this.enemies.get(e.id);
        const base = e && V.enemies.attackSheets[appearanceOf(e).type];
        if (e && view && base && !this.stage) {
          const p = this.world.player;
          const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x), (d) => !!manifest[`${base}_${d}`]);
          const key = `${base}_${dir}`;
          if (!this.lateSheets.ready(key)) continue;
          view.attackUntil = now + (t.at - t.start);
          view.sprite.setFlipX(flip).play({ key: `${key}:attack`, frameRate: manifest[key]!.frames / Math.max(0.05, t.at - t.start), repeat: 0 });
        }
      }
    }
    for (const h of this.world.hazards) {
      this.drawRotateCue(hex(tv.hazardColor), h.attack, h.x, h.y, h.angle, h.scale);
      this.drawDriftCue(hex(tv.hazardColor), h.attack, h.x, h.y, h.angle, h.scale);
    }
    for (const id of [...this.attackAnimFor.keys()]) if (!live.has(id)) this.attackAnimFor.delete(id);
  }

  private drawPlayer(): void {
    const p = this.world.player;
    const last = this.controller.lastCast;
    const casting = last && this.world.time < last.at + last.castTime;
    // 시전 중에는 시전 방향, 조준 대상이 있는 채로 공격 중이면 이동 중에도 조준 방향 (보스를 바라보며 이동), 그 외에는 이동 방향.
    // 그 동작의 대각선 시트가 있으면 8방향
    // 회전 베기처럼 방향이 판정과 무관한 스킬은 시전 중에도 이동하면 이동 방향 (궁극기는 제외)
    // 회전 베기처럼 방향이 판정과 무관한 스킬: 지금 맞고 있는 적 중 가장 가까운 적, 없으면 이동 방향 (궁극기는 제외)
    const faceMove = casting && !last.ultimateId && (V.player.faceMoveSkills ?? []).includes(last.skillId);
    const angle = faceMove ? this.nearestHitAngle() ?? p.facing : casting ? this.castAim(last) : this.faceAim ? this.aimAngle : p.facing;
    this.heroAngle = angle;
    const motionNow = casting ? (V.player.skillMotions[last.skillId] ?? 'slash') : p.moving ? 'run' : 'idle';
    const { dir, flip } = directionOf(angle, (d) => !!manifest[playerSheet(V, motionNow, d)]);
    this.player.setPosition(p.x, p.y).setFlipX(flip).setDepth(DEPTH.actor + p.y);
    // 점멸 연참 중에는 반투명 (본체가 적 사이를 점멸하는 중)
    this.player.setAlpha(this.world.time < p.phaseUntil ? sandboxConfig.effects.blinkPlayerAlpha : 1);
    const dodging = this.world.time < p.dodgeUntil;
    const hurt = this.world.time < p.hurtUntil;
    // 피격이상: 쓰러짐·일어남 동작 시트(wakeup)가 있으면 그 프레임을, 없으면 맞은 동작을 옆으로 눕힘
    const wakeDir = directionOf(angle, (d) => !!manifest[playerSheet(V, 'wakeup', d)]);
    const wakeKey = playerSheet(V, 'wakeup', wakeDir.dir);
    const hasWake = !!manifest[wakeKey];
    const down = this.world.isDown();
    const rising = !down && p.downAt > -Infinity && p.downUntil >= p.downAt && this.world.time - p.downUntil < V.player.wakeRiseTime;
    this.player.setAngle(down && !hasWake ? (this.player.flipX ? -DOWN_ANGLE : DOWN_ANGLE) : 0);
    const evading = this.world.evading();
    if (evading) this.player.setTint(hex(V.player.evade.color)).setAlpha(this.player.alpha * V.player.evade.alpha);
    else if (hurt) this.player.setTint(hex(V.threat.hurtTint));
    else this.player.clearTint();
    // 달리기 재생 속도: 실제 이동 속도 × 프레임 수 ÷ 한 바퀴 거리 (발이 미끄러지지 않게)
    const dt = this.world.time - this.lastPlayerT;
    if (dt > 0) {
      const speed = Math.hypot(p.x - this.lastPlayerX, p.y - this.lastPlayerY) / dt;
      if (speed > 1) this.moveAngle = Math.atan2(p.y - this.lastPlayerY, p.x - this.lastPlayerX);
      this.playerSpeed += (speed - this.playerSpeed) * Math.min(1, dt * RUN_SPEED_SMOOTH);
    }
    this.lastPlayerX = p.x;
    this.lastPlayerY = p.y;
    this.lastPlayerT = this.world.time;
    this.player.anims.timeScale = 1;
    if (hasWake && (down || rising)) {
      // 쓰러질 때 0~2번(그 뒤 2번에 멈춤), 일어날 때 3~끝 (기상기 구르기 동안에도 이 동작)
      const frames = manifest[wakeKey]!.frames;
      const t = this.world.time;
      const idx = down
        ? Math.min(WAKE_DOWN_FRAME, Math.floor(((t - p.downAt) / V.player.wakeFallTime) * WAKE_DOWN_FRAME))
        : Math.min(frames - 1, WAKE_DOWN_FRAME + 1 + Math.floor(((t - p.downUntil) / V.player.wakeRiseTime) * (frames - WAKE_DOWN_FRAME - 1)));
      this.player.anims.stop();
      this.player.setTexture(wakeKey, Math.max(0, idx)).setFlipX(wakeDir.flip);
    } else if (dodging) {
      // 구르기: 구르는 시간 동안 구르기 동작을 한 번 (구를 때마다 처음부터)
      const roll = manifest[playerSheet(V, V.player.dodgeMotion, 'right')] ? V.player.dodgeMotion : 'dash';
      const d2 = directionOf(p.facing, (d) => !!manifest[playerSheet(V, roll, d)]);
      const key = playerSheet(V, roll, d2.dir);
      if (this.playedDodge !== p.dodgeUntil || this.player.anims.currentAnim?.key !== `${key}:${roll}`) {
        this.playedDodge = p.dodgeUntil;
        this.player.setFlipX(d2.flip).play({ key: `${key}:${roll}`, frameRate: manifest[key]!.frames / Math.max(0.05, this.world.config.threat.dodge.duration), repeat: 0 });
      } else this.player.setFlipX(d2.flip);
    } else if (this.world.isDown()) {
      // 피격이상: 맞은 동작으로 옆으로 쓰러져 있음 (기상기로 일어남)
      const d2 = directionOf(angle, (d) => !!manifest[playerSheet(V, 'hurt', d)]);
      this.player.setFlipX(d2.flip).play(`${playerSheet(V, 'hurt', d2.dir)}:hurt`, true);
    } else if (hurt && !casting) {
      const d2 = directionOf(angle, (d) => !!manifest[playerSheet(V, 'hurt', d)]);
      this.player.setFlipX(d2.flip).play(`${playerSheet(V, 'hurt', d2.dir)}:hurt`, true);
    } else if (!casting && this.world.isDashing()) {
      // 시전 밖의 돌진(궁극기 분신 질주에서 캐릭터가 함께 달릴 때): 돌진 동작, 진행 방향으로
      const d2 = directionOf(p.facing, (d) => !!manifest[playerSheet(V, 'dash', d)]);
      this.player.setFlipX(d2.flip).play(`${playerSheet(V, 'dash', d2.dir)}:dash`, true);
    } else if (casting && this.walkWhileCasting(last)) {
      // 시전 중 이동 (2026-12-05): 시전 동작이 미끄러지지 않게 조준 쪽을 바라본 채 달리기 동작. 이동 방향이 바라보는 쪽과 반대면 거꾸로 재생
      const d2 = directionOf(angle, (d) => !!manifest[playerSheet(V, 'run', d)]);
      const key = playerSheet(V, 'run', d2.dir);
      const backward = Math.cos(this.moveAngle - angle) < BACKPEDAL_COS;
      const animKey = `${key}:run`;
      if (this.player.anims.currentAnim?.key !== animKey || this.runReversed !== backward) {
        this.runReversed = backward;
        if (backward) this.player.playReverse(animKey);
        else this.player.play(animKey);
      }
      this.player.setFlipX(d2.flip);
      this.player.anims.timeScale = Math.max(RUN_MIN_TIMESCALE, (this.playerSpeed * manifest[key]!.frames) / V.player.runCycleDistance / V.player.runFps);
      this.playedCast = -1;
    } else if (casting) {
      const motion = V.player.skillMotions[last.skillId] ?? 'slash';
      const key = playerSheet(V, motion, dir);
      // 시전마다 처음부터, 시전 시간 동안 동작을 repeat번 (연타 스킬은 같은 베기를 빠르게 여러 번)
      if (this.playedCast !== last.castNo || this.player.anims.currentAnim?.key !== `${key}:${motion}`) {
        // 같은 시전 중에 방향만 바뀌면(대상을 따라 돌아봄) 지금 프레임부터 이어서
        const sameCast = this.playedCast === last.castNo;
        const startFrame = sameCast ? Math.max(0, (this.player.anims.currentFrame?.index ?? 1) - 1) : 0;
        this.playedCast = last.castNo;
        const frames = manifest[key]!.frames;
        const repeat = last.ultimateId ? (this.controller.lastUltimate?.timing.motionRepeat ?? V.ultimate.motionRepeat) : (V.player.skillMotionRepeat?.[last.skillId] ?? 1);
        this.player.play({ key: `${key}:${motion}`, frameRate: (frames * repeat) / Math.max(0.05, last.castTime), repeat: repeat - 1, startFrame });
      }
    } else {
      const motion = p.moving ? 'run' : 'idle';
      const key = playerSheet(V, motion, dir);
      if (this.runReversed) {
        this.runReversed = false;
        this.player.play(`${key}:${motion}`);
      } else this.player.play(`${key}:${motion}`, true);
      if (motion === 'run') this.player.anims.timeScale = Math.max(RUN_MIN_TIMESCALE, (this.playerSpeed * manifest[key]!.frames) / V.player.runCycleDistance / V.player.runFps);
    }
    this.shadowG.clear();
    this.drawShadow(p.x, p.y, p.radius);
  }

  private drawShadow(x: number, y: number, radius: number): void {
    const s = V.shadow;
    this.shadowG.fillStyle(0x000000, s.alpha);
    this.shadowG.fillEllipse(x, y, radius * 2 * s.widthRatio, radius * 2 * s.heightRatio);
  }

  /** 자동 조준 표시: 보스 세팅은 대상 적, 파밍 세팅은 무리의 적마다 모서리 괄호 */
  private drawAimAssist(assist: AimAssistTarget | undefined): void {
    if (assist?.type === 'strongest') this.drawBrackets(assist.enemy, V.lockOn.color);
    if (assist?.type === 'cluster') for (const e of assist.members) this.drawBrackets(e, V.lockOn.clusterColor);
  }

  /** 플레이어 몸 높이 (머리 위 글자·게이지 자리) */
  private get playerHeight(): number {
    return this.stage?.heroHeight ?? V.player.bodyHeight;
  }

  /** 적 몸통 높이 (발에서 머리까지, 시트 프레임 중 실제 몸이 차지하는 부분) */
  private bodyHeight(e: SimEnemy): number {
    if (this.stage) return this.stage.bodyHeight(appearanceOf(e).type, e.sizeScale);
    const key = enemySheet(V, appearanceOf(e).type, 'down');
    const meta = manifest[key]!;
    return (meta.frameHeight / densityOf(key)) * (meta.originY ?? 1) * LOCK_ON_BODY_RATIO;
  }

  /** 적 몸에 붙는 연출을 그 적의 몸통 중심(조준 괄호 상자의 중심)만큼 올림 */
  private liftToBody(v: Visual): Visual {
    if (v.playerBody) {
      const dy = (this.playerHeight / 2) * v.playerBody;
      return v.shape === 'line' ? { ...v, y1: v.y1 - dy, y2: v.y2 - dy } : { ...v, y: v.y - dy };
    }
    if (!v.body) return v;
    const e = this.world.enemies.find((x) => x.id === v.body!.enemyId);
    if (!e) return v;
    const dy = (this.bodyHeight(e) / 2) * v.body.lift;
    return v.shape === 'line' ? { ...v, y1: v.y1 - dy, y2: v.y2 - dy } : { ...v, y: v.y - dy };
  }

  /** 적 몸 둘레 네 모서리 괄호 */
  private drawBrackets(target: SimEnemy, color: string): void {
    const l = V.lockOn;
    const h = this.bodyHeight(target);
    const left = target.x - target.radius - l.padding;
    const right = target.x + target.radius + l.padding;
    const top = target.y - h - l.padding;
    const bottom = target.y + l.padding;
    const c = l.cornerLength;
    const g = this.barG;
    g.lineStyle(l.lineWidth, hex(color), 1);
    for (const [x, y, dx, dy] of [
      [left, top, 1, 1],
      [right, top, -1, 1],
      [left, bottom, 1, -1],
      [right, bottom, -1, -1],
    ] as const) {
      g.lineBetween(x, y, x + dx * c, y);
      g.lineBetween(x, y, x, y + dy * c);
    }
  }

  private clearEnemies(): void {
    for (const v of this.enemies.values()) {
      v.sprite.destroy();
      v.outline?.destroy();
      v.flash?.destroy();
      v.barFrame.destroy();
      v.label?.destroy();
    }
    this.enemies.clear();
  }

  private enemyView(e: SimEnemy): EnemyView {
    let v = this.enemies.get(e.id);
    if (!v) {
      const key = enemySheet(V, appearanceOf(e).type, 'down');
      const sprite = this.add.sprite(e.x, e.y, key).setOrigin(0.5, manifest[key]!.originY ?? 1).setScale(1 / densityOf(key));
      const barFrame = this.add.image(e.x, e.y, 'ui_enemy_bar_frame').setDepth(DEPTH.fx + 2);
      v = { sprite, barFrame, lastX: e.x, lastY: e.y };
      const bc = V.bossClarity;
      const el = V.expedition.elite;
      if (bc.outlineKinds.includes(e.kind) || e.elite) {
        // 외곽 빛만(그림 자체는 그리지 않음) 이펙트 위에 → 이펙트 속에서도 실루엣이 보임 (정예는 정예 색)
        const outline = this.add.sprite(e.x, e.y, key).setOrigin(0.5, manifest[key]!.originY ?? 1).setScale(1 / densityOf(key)).setDepth(DEPTH.fx + 1).setAlpha(e.elite ? el.outlineAlpha : bc.outlineAlpha);
        outline.enableFilters();
        outline.filters!.internal.addGlow(hex(e.elite ? el.outlineColor : bc.outlineColor), bc.outlineStrength, 0, 1, true, bc.outlineQuality, bc.outlineDistance);
        v.outline = outline;
      }
      if (e.elite) {
        // 정예 이름표: 피해 숫자처럼 블룸 없는 카메라에 (이펙트 속에서도 읽히게)
        this.addingDamageText = true;
        v.label = this.add
          .text(e.x, e.y, `${e.eliteName ?? ''} 정예`, { ...this.textStyle(el.labelSize, el.labelColor), stroke: '#05060c', strokeThickness: 3 })
          .setOrigin(0.5, 1)
          .setDepth(DEPTH.text + 2);
        this.addingDamageText = false;
      }
      this.enemies.set(e.id, v);
    }
    return v;
  }

  private drawEnemies(): void {
    const p = this.world.player;
    const g = this.barG;
    g.clear();
    let boss: SimEnemy | undefined;
    this.bossBody = null;
    // 웨이브가 바뀌어 월드에서 빠진 적의 그림 정리
    if (this.enemies.size > this.world.enemies.length || [...this.enemies.keys()].some((id) => !this.world.enemies.some((e) => e.id === id))) {
      const ids = new Set(this.world.enemies.map((e) => e.id));
      for (const [id, v] of this.enemies) {
        if (ids.has(id)) continue;
        v.sprite.destroy();
        v.outline?.destroy();
        v.flash?.destroy();
        v.barFrame.destroy();
        v.label?.destroy();
        this.enemies.delete(id);
      }
    }
    for (const e of this.world.enemies) {
      const v = this.enemyView(e);
      v.sprite.setVisible(e.alive && !this.stage);
      if (!e.alive) v.flash?.setVisible(false);
      v.outline?.setVisible(e.alive && !this.stage);
      v.label?.setVisible(e.alive);
      v.barFrame.setVisible(false);
      if (!e.alive) continue;
      const moving = Math.hypot(e.x - v.lastX, e.y - v.lastY) > MOVE_EPSILON;
      v.lastX = e.x;
      v.lastY = e.y;
      const look = appearanceOf(e);
      const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x), (d) => !!manifest[enemySheet(V, look.type, d)]);
      const key = enemySheet(V, look.type, dir);
      const scale = (1 / densityOf(key)) * (e.sizeScale ?? 1);
      // 타격감: 맞은 직후 공격 방향으로 밀렸다 돌아옴 (그림만)
      const hf = V.hitFeel;
      const sinceHit = v.hitAt === undefined ? Infinity : this.time.now - v.hitAt;
      const sinceFlash = v.flashAt === undefined ? Infinity : this.time.now - v.flashAt;
      const heavy = e.kind === 'boss' || !!e.elite;
      const kb = sinceHit < hf.hitstopMs * 2 ? (heavy ? hf.heavyKnockback : hf.knockback) * (1 - sinceHit / (hf.hitstopMs * 2)) : 0;
      const ox = Math.cos(v.hitAngle ?? 0) * kb;
      const oy = Math.sin(v.hitAngle ?? 0) * kb * 0.5;
      v.sprite.setPosition(e.x + ox, e.y + oy - jumpHeight(e, this.world.time)).setFlipX(flip).setDepth(DEPTH.actor + e.y).setScale(scale);
      const gm = V.run.gimmick;
      const tint =
        (e.stunnedUntil ?? 0) > this.world.time
          ? gm.groggyTint
          : e.tag === 'splitter'
            ? gm.splitterTint
            : e.tag === 'transmitter'
              ? gm.transmitterTint
              : e.tag === 'drone'
                ? gm.droneTint
                : e.elite
                  ? V.run.eliteTint
                  : look.tint;
      // 맞은 직후 잠깐 하얗게
      v.sprite.setTintMode(Phaser.TintModes.MULTIPLY);
      if (tint) v.sprite.setTint(hex(tint));
      else v.sprite.clearTint();
      // 3D 화면이면 2D 그림은 그리지 않음. 이 방향 그림을 아직 받는 중이면 받아 둔 다른 방향 그림을 그대로 씀
      const ready = !this.stage && this.lateSheets.ready(key);
      const drawn = ready || (!this.stage && hasTexture(v.sprite));
      v.sprite.setVisible(drawn);
      v.outline?.setVisible(drawn);
      // 맞은 직후 잠깐 흰빛 (원래 색에 반쯤 섞음: 흰 덮개 그림을 같은 자리에 더해 그림)
      this.drawHitFlash(v, drawn && sinceFlash < hf.flashMs ? hf.flashAlpha * (1 - sinceFlash / hf.flashMs) : 0);
      const cloak = enemyTypes[e.type]?.traits?.cloak;
      v.sprite.setAlpha(cloak && Math.hypot(p.x - e.x, p.y - e.y) > cloak.distance ? V.threat.cloakAlpha : 1);
      if (ready && (v.attackUntil ?? 0) <= this.world.time) v.sprite.play(`${key}:${moving ? 'walk' : 'idle'}`, true);
      // 순간 정지: 맞은 적만 동작을 잠깐 멈춤
      if (sinceFlash < hf.hitstopMs) v.sprite.anims.pause();
      else if (v.sprite.anims.isPaused) v.sprite.anims.resume();
      v.outline?.setTexture(v.sprite.texture.key, v.sprite.frame.name).setPosition(e.x + ox, e.y + oy).setFlipX(flip).setScale(scale);
      this.drawShadow(e.x, e.y, e.radius);
      if (e.kind === 'boss') {
        boss = e;
        // 보스 몸 상자 (조준 괄호와 같은 기준): 이 위에 겹친 이펙트는 투명하게 (drawEffects)
        const h = this.bodyHeight(e);
        this.bossBody = new Phaser.Geom.Rectangle(e.x - e.radius, e.y - h, e.radius * 2, h);
        continue;
      }
      // 일반 적 체력바: 머리 위
      const frame = manifest.ui_enemy_bar_frame!;
      // 크게 그린 적(정예, 구역·도시 축척)은 그만큼 위로
      const top = e.y - (this.stage ? this.bodyHeight(e) + STAGE_BAR_GAP : ((manifest[key]!.frameHeight / densityOf(key)) * (manifest[key]!.originY ?? 1)) * 0.78 * (e.sizeScale ?? 1));
      // 틀 그림 대신 선명한 도형 (바탕 + 채움 + 테두리)
      v.barFrame.setVisible(false);
      const inner = frame.frameWidth - ENEMY_BAR_INSET.x * 2;
      const bh = frame.frameHeight - ENEMY_BAR_INSET.y * 2;
      const by = top - bh / 2;
      g.fillStyle(hex(V.crispUi.barFill), 0.85).fillRect(e.x - inner / 2 - 1, by - 1, inner + 2, bh + 2);
      g.fillStyle(e.elite ? hex(V.expedition.elite.barColor) : 0xff3b4e, 1).fillRect(e.x - inner / 2, by, inner * Math.max(0, e.hp / e.maxHp), bh);
      g.lineStyle(1, 0x000000, 0.8).strokeRect(e.x - inner / 2 - 1.5, by - 1.5, inner + 3, bh + 3);
      if (v.label) {
        const ly = by - 1.5 - V.expedition.elite.labelGap;
        v.label.setPosition(e.x, ly).setAlpha(this.overHud(e.x, ly - v.label.height / 2) ? V.damageNumbers.underHudAlpha : 1);
      }
    }
    const showBoss = !!boss;
    this.bossFrame.setVisible(showBoss);
    this.bossFill.setVisible(false);
    this.bossName.setVisible(showBoss);
    this.bossLines.setVisible(showBoss);
    // 이름: 출정 관문이면 관문 보스, 훈련장이면 배치의 이름
    const ex = this.expedition;
    if (boss) this.bossName.setText(ex?.gate ? appearanceOf(boss).title ?? gateBoss(ex.file, ex.gate.depth, !!ex.gate.final).name : (this.world.mode.groups.find((gr) => gr.sprite === boss!.type)?.name ?? ''));
    else this.bossTrailHp = null;
  }

  /** 효과 그리기: 대응 스프라이트가 있으면 스프라이트, 없으면 도형 */
  /** 궁극기 화면 연출 시작: 이름 배너, 어둡게 (타이밍은 data/ultimates.json) */
  private startUltimateShow(): void {
    const ult = this.controller.evaluation?.ultimate;
    const last = this.controller.lastUltimate;
    if (!ult || !last) return;
    // 시간표는 궁극기 패턴마다 다름 (버프는 차징 동안만 어둡고, 패턴 궁극기의 마무리 섬광은 sim의 finish 타격감 이벤트로)
    const t = last.timing;
    const at = last.at;
    const finishAt = t.finishAt === undefined ? undefined : at + t.finishAt;
    this.ultShow = { start: at, hitsFrom: at + t.hitsFrom, hitsUntil: at + t.hitsUntil, finishAt, end: at + t.dimUntil + V.ultimate.dim.hold, finished: finishAt === undefined, shaking: false };
    const b = V.ultimate.banner;
    const cx = V.view.width / 2;
    this.tweens.killTweensOf([this.bannerName, this.bannerSub]);
    this.bannerSub.setText('궁극기').setX(cx + b.slidePx).setAlpha(0).setVisible(true);
    this.bannerName.setText(ult.def.name).setX(cx - b.slidePx).setAlpha(0).setVisible(true);
    this.tweens.add({ targets: [this.bannerName, this.bannerSub], x: cx, alpha: 1, duration: b.inMs, ease: 'Cubic.Out' });
    this.tweens.add({ targets: [this.bannerName, this.bannerSub], alpha: 0, delay: b.inMs + b.holdMs, duration: b.outMs, onComplete: () => [this.bannerName, this.bannerSub].forEach((t) => t.setVisible(false)) });
  }

  /** sim의 타격감 이벤트를 흔들림과 순간 정지로 (마무리는 지금 흔들림을 덮어씀, 추가 타격은 더 센 흔들림 중이면 그대로) */
  private applyImpacts(): void {
    const cam = this.cameras.main;
    for (const lvl of this.world.drainImpacts()) {
      const im = V.ultimate.impacts[lvl];
      if (!im || this.fluxLite) continue;
      cam.shake(im.ms, im.shake, lvl === 'finish');
      this.hitstopUntil = Math.max(this.hitstopUntil, this.time.now + im.hitstopMs);
      if (lvl === 'finish') this.finishFlash();
    }
  }

  /** a 세팅 손 조작 게이지 (차징·기세·박자): 캐릭터 머리 위, 가득 차면 색이 바뀌고 깜빡임 (적 체력바와 같은 그래픽에 그림) */
  private drawStanceGauge(): void {
    const g = this.controller.mechanicGauge();
    if (!g) return;
    const s = V.stanceGauge;
    const p = this.world.player;
    const x = p.x - s.width / 2;
    const y = p.y - this.playerHeight - s.offsetY;
    const blink = g.full ? 0.65 + 0.35 * Math.sin(this.world.time * s.blinkSpeed) : 1;
    this.barG.fillStyle(hex(s.backColor), 0.85).fillRect(x - 1, y - 1, s.width + 2, s.height + 2);
    this.barG.fillStyle(hex(g.full ? s.fullColor : s.color), blink).fillRect(x, y, s.width * g.progress, s.height);
  }

  /**
   * a 세팅 손 조작 신호 (바닥에 은은하게): 거리 집중·날끝 띠, 결정타 좁혀 드는 고리.
   * 판정과 같은 원으로 그림 (판정 좌표가 화면에 그대로 그려지므로 납작하게 만들지 않음)
   */
  private drawMechanicCue(): void {
    const g = this.bandG;
    g.clear();
    this.cueTopG.clear();
    const cue = this.controller.cue;
    if (!cue) return;
    const cfg = V.mechanicCue;
    const color = hex(cfg.colors[cue.skillId] ?? '#ffffff');
    const wave = 0.5 + 0.5 * Math.sin(this.world.time * cfg.pulseSpeed);
    const glow = (on: boolean) => (on ? cfg.insideAlpha * (1 - cfg.pulseAmount + cfg.pulseAmount * wave) : cfg.alpha);
    const enemy = (id: number) => this.world.enemies.find((x) => x.id === id && x.alive);
    // 부드러운 가장자리 선: 중심선에서 바깥으로 feather에 걸쳐 사라짐
    const softRing = (x: number, y: number, r: number, alpha: number, outward: 1 | -1) => {
      for (let k = 0; k < cfg.feather; k += 2) {
        const rr = r + k * outward;
        if (rr > 0) g.lineStyle(2, color, alpha * (1 - k / cfg.feather)).strokeCircle(x, y, rr);
      }
    };
    // 캐릭터 둘레 띠(날끝)는 회오리 이펙트에 묻히지 않게 더 진하게
    const boosted = (alpha: number, boost: number) => Math.min(1, alpha * boost);
    if (cue.type === 'band') {
      const c = cue.center === 'player' ? this.world.player : enemy(cue.center);
      if (!c) return;
      const boost = cue.center === 'player' ? cfg.playerBandBoost : 1;
      // 거리 집중(대상 둘레): 캐릭터가 서야 할 곳 = 대상 몸 가장자리 + 범위.
      // 날끝(캐릭터 둘레): 대상 몸 가장자리가 걸쳐야 할 곳 = 캐릭터 중심 + 범위 (회오리 끝부분)
      const extra = cue.center === 'player' ? 0 : (c as SimEnemy).radius;
      const strength = boosted(glow(cue.active), boost);
      const inner = extra + cue.min;
      const outer = extra + cue.max;
      const step = 3;
      for (let r = inner + step / 2; r < outer; r += step) g.lineStyle(step, color, strength * cfg.bodyAlpha).strokeCircle(c.x, c.y, r);
      softRing(c.x, c.y, outer, strength, 1);
      softRing(c.x, c.y, inner, strength, -1);
    } else if (cue.type === 'reversal') {
      // 반전 베기: 캐릭터 가슴 높이에서 눌러야 할 방향(돌진 반대)으로 흐르는 화살표 (캐릭터·대상 그림 위에 그려 가리지 않게). 예약·성공 금색
      const e = enemy(cue.enemyId);
      if (!e) return;
      const p = this.world.player;
      const top = this.cueTopG;
      const c = cue.state === 'ready' ? color : hex(cfg.successColor);
      const a = cue.state === 'ready' ? Math.min(1, cfg.insideAlpha * cfg.reversalBoost) : cfg.insideAlpha;
      const ux = Math.cos(cue.angle);
      const uy = Math.sin(cue.angle);
      const size = cfg.reversalSize;
      const flow = (this.world.time * cfg.pulseSpeed * 0.5) % 1;
      for (let i = 0; i < cfg.reversalArrows; i++) {
        // 대상 중심을 가운데로 앞뒤에 늘어선 꺾쇠, 눌러야 할 방향으로 흘러감
        const off = (i - (cfg.reversalArrows - 1) / 2 + flow) * cfg.reversalSpacing;
        const x = p.x + ux * (cfg.reversalSpacing * cfg.reversalArrows + off);
        const y = p.y - this.playerHeight / 2 + uy * (cfg.reversalSpacing * cfg.reversalArrows + off);
        const fade = 1 - Math.abs(off) / (cfg.reversalSpacing * cfg.reversalArrows);
        // 어두운 테두리 위에 색 꺾쇠 (이펙트 위에서도 읽히게)
        for (const [w, col, al] of [[10, 0x05060c, 0.75], [5, c, 1]] as const) {
          top.lineStyle(w, col, Math.max(0, al * a * fade));
          top.beginPath();
          top.moveTo(x - ux * size - uy * size, y - uy * size + ux * size);
          top.lineTo(x, y);
          top.lineTo(x - ux * size + uy * size, y - uy * size - ux * size);
          top.strokePath();
        }
      }
    } else if (cue.type === 'approach') {
      const e = enemy(cue.enemyId);
      if (!e) return;
      // 판정선(대상 몸 가장자리 + approachGoal)과 그 바깥 성공 구간 띠: 고리가 띠 안에 있거나 판정선에 닿아 있는 동안 누르면 성공
      const goal = e.radius + cfg.approachGoal;
      const zone = cfg.approachRadius * cue.windowFrac;
      const step = 3;
      for (let r = goal; r < goal + zone; r += step) g.lineStyle(step, color, cfg.alpha * cfg.bodyAlpha * 2).strokeCircle(e.x, e.y, r);
      g.lineStyle(2, color, cfg.alpha * 2).strokeCircle(e.x, e.y, goal);
      // 좁혀 드는 고리: 결정타 순간 판정선에 닿음. 판정 뒤에는 결과 색
      const r = goal + cfg.approachRadius * (1 - cue.progress);
      const ringColor = cue.result === 'done' ? hex(cfg.successColor) : cue.result === 'missed' ? hex(cfg.missColor) : color;
      const alpha = cue.result === 'pending' ? glow(cue.inWindow) : cfg.insideAlpha;
      for (let k = 0; k < cfg.feather; k += 2) if (r + k > 0) g.lineStyle(3, ringColor, alpha * (1 - k / cfg.feather)).strokeCircle(e.x, e.y, r + k);
    }
  }

  /** 돌진 중(과 끝난 직후)에는 카메라가 느리게 따라가 왕복 돌진에 화면이 출렁이지 않게 (피해 숫자 카메라도 같이) */
  private updateCameraLerp(): void {
    // 카메라가 따라갈 지점: 보스를 조준하고 있으면 캐릭터 → 보스 사이 (보스 쪽), 아니면 캐릭터
    const p = this.world.player;
    // 보스 사망 연출 동안은 무너지는 보스 쪽을 봄
    const f = this.bossDeath ?? (this.camFocus?.alive ? this.camFocus : undefined);
    let ox = 0;
    let oy = 0;
    if (f) {
      ox = (f.x - p.x) * V.camera.focusWeight;
      oy = (f.y - p.y) * V.camera.focusWeight;
      // 가로·세로 한도를 따로 (세로는 HUD가 위아래에 있어 캐릭터가 가려지지 않게 더 작게), 방향은 유지
      const k = Math.min(1, V.camera.focusMaxOffset / (Math.abs(ox) || 1), V.camera.focusMaxOffsetY / (Math.abs(oy) || 1));
      ox *= k;
      oy *= k;
    }
    this.camAnchor.x = p.x + ox;
    this.camAnchor.y = p.y + oy;
    // 배속(오버클럭) 중에는 경기장 가운데에 고정 (빠르게 움직이는 캐릭터를 따라가면 화면이 어지러움)
    if (this.fluxOn) {
      this.camAnchor.x = this.world.config.arena.width / 2;
      this.camAnchor.y = this.world.config.arena.height / 2;
    }
    if (this.world.isDashing()) this.dashCamUntil = this.world.time + V.camera.dashHold;
    const lerp = this.world.time < this.dashCamUntil ? V.camera.dashLerp : V.camera.followLerp;
    this.cameras.main.setLerp(lerp, lerp);
    this.textCam.setLerp(lerp, lerp);
  }

  /** 다이브 화면 번쩍임 (옅게, 잇달아 터지면 건너뜀. always = 드문 큰 순간(축척)은 간격과 상관없이) */
  /** 커널 프로그램을 쓴 순간: 옅은 번쩍임·소리·기록, 처음 한 번 안내 */
  private onProgram(pe: ProgramEvent, ex: Expedition): void {
    const d = this.program!.def;
    logPlay('program', { gt: short(ex.state.time), d: ex.state.depth, id: d.id, ev: pe.type, gate: !!ex.gate });
    playSfx(this, 'dodge');
    if (pe.type === 'pulse') {
      this.programRing = { x: pe.x, y: pe.y, radius: pe.radius, at: this.world.time };
      this.softFlash(PROGRAM_FLASH_MS, 94, 240, 208);
    } else if (pe.type === 'slow') this.softFlash(PROGRAM_FLASH_MS, 198, 156, 255);
    else if (pe.type === 'recall') this.softFlash(PROGRAM_FLASH_MS, 61, 255, 181);
    this.once(`program:${d.id}`, () => this.notify('automation', `커널 프로그램 · ${d.name}`));
  }

  /** 커널 프로그램 표시 (예고와 같은 바닥 층): 펄스 고리, 좌표 귀환이 남긴 자리 */
  private drawProgram(): void {
    const g = this.telegraphG;
    const now = this.world.time;
    const ring = this.programRing;
    if (ring) {
      const k = (now - ring.at) / PROGRAM_RING_SECONDS;
      if (k >= 1 || k < 0) this.programRing = null;
      else if (!this.fluxLite) g.lineStyle(2, 0x5ef0d0, 0.7 * (1 - k)).strokeCircle(ring.x, ring.y, ring.radius * (0.3 + 0.7 * k));
    }
    const a = this.program?.anchor;
    if (a) {
      const left = Math.max(0, Math.min(1, (a.until - now) / Math.max(0.01, this.program!.def.window ?? 1)));
      g.lineStyle(1.5, 0x3dffb5, 0.85).strokeCircle(a.x, a.y, 12);
      g.fillStyle(0x3dffb5, 0.25).slice(a.x, a.y, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left, false).fillPath();
      g.lineStyle(1, 0x3dffb5, 0.35).lineBetween(a.x, a.y, this.world.player.x, this.world.player.y);
    }
    // 감속 중: 화면 가장자리에 옅은 보라 테 대신 플레이어 둘레 고리 하나 (눈 피로 규칙: 깜빡임 없음)
    if (this.world.enemyTimeScale() < 1) g.lineStyle(1, 0xc69cff, 0.5).strokeCircle(this.world.player.x, this.world.player.y, 26);
  }

  private softFlash(ms: number, r: number, g: number, b: number, always = false): void {
    const now = this.time.now;
    if (this.fluxLite) return;
    if (!always && now - this.lastFlashAt < V.expedition.flashMinGapMs) return;
    this.lastFlashAt = now;
    this.cameras.main.flashEffect.alpha = V.expedition.flashAlpha;
    this.cameras.main.flash(ms, r, g, b, false);
  }

  /** 궁극기 마무리 섬광 */
  private finishFlash(): void {
    const c = Phaser.Display.Color.HexStringToColor(V.ultimate.flash.color);
    this.cameras.main.flashEffect.alpha = V.ultimate.flash.alpha;
    this.cameras.main.flash(V.ultimate.flash.ms, c.red, c.green, c.blue);
  }

  /** 궁극기 시간 정지: 멈춘 동안 월드 흑백, 적 동작 멈춤 */
  private updateTimeStop(): void {
    const frozen = this.world.time < this.world.freezeUntil;
    if (this.timeStopFilter) this.timeStopFilter.active = frozen;
    this.stage?.setGray(frozen ? V.ultimate.timeStop.grayscale : 0);
    for (const view of this.enemies.values()) {
      if (frozen) view.sprite.anims.pause();
      else if (view.sprite.anims.isPaused) view.sprite.anims.resume();
    }
  }

  /** 궁극기 질주·버프 동안 캐릭터 잔상: 지금 캐릭터 그림을 궁극기 색으로 남기고 서서히 사라짐 */
  private drawGhosts(): void {
    const g = this.world.player.ghost;
    const now = this.world.time;
    if (!g || now >= g.until) {
      this.ghostNext = 0;
      return;
    }
    if (now < this.ghostNext) return;
    const cfg = V.ultimate.ghost;
    this.ghostNext = now + cfg.interval;
    this.leaveGhost(this.player, null, cfg.tints[g.ultId] ?? '#ffffff', cfg.alpha, cfg.life);
  }

  /** 이동기로 무적인 동안 지나온 자리에 잔상 (무적이 끝나면 더 남기지 않음) */
  private drawEvadeTrail(): void {
    const { evade } = V.player;
    const p = this.world.player;
    const now = this.world.time;
    if (this.evadeNext > now + evade.interval) this.evadeNext = 0; // 새 판
    if (!this.world.evading() || now >= p.dodgeUntil || now < this.evadeNext) return;
    this.evadeNext = now + evade.interval;
    this.leaveGhost(this.player, null, evade.color, evade.ghostAlpha, evade.ghostLife);
  }

  /** 지금 그림을 한 색으로 남기고 life초 동안 사라지게 함 (enemyId: 적, null이면 플레이어) */
  private leaveGhost(p: Phaser.GameObjects.Sprite, enemyId: number | null, color: string, alpha: number, life: number): void {
    if (this.stage) return this.stage.leaveGhost(enemyId, color, alpha, life);
    const img = this.add
      .image(p.x, p.y, p.texture.key, p.frame.name)
      .setOrigin(p.originX, p.originY)
      .setScale(p.scaleX, p.scaleY)
      .setFlipX(p.flipX)
      .setDepth(p.depth - 1)
      .setTint(hex(color))
      .setTintMode(Phaser.TintModes.FILL)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(alpha);
    this.tweens.add({ targets: img, alpha: 0, duration: life * 1000, onComplete: () => img.destroy() });
  }

  /** 보스가 급습 이동·돌진·재배치로 빨리 옮기는 동안 지나온 자리에 잔상 (순간이동으로 보이지 않게) */
  private drawBossTrail(): void {
    const now = this.world.time;
    const cfg = V.threat.bossTrail;
    if (this.bossTrailNext > now + cfg.interval) this.bossTrailNext = 0; // 새 판
    if (now < this.bossTrailNext) return;
    for (const e of this.world.enemies) {
      const view = e.alive && e.kind === 'boss' && ((e.travel && now >= e.travel.start) || e.leap) ? this.enemies.get(e.id) : undefined;
      if (!view) continue;
      this.bossTrailNext = now + cfg.interval;
      this.leaveGhost(view.sprite, e.id, cfg.color, cfg.alpha, cfg.life);
    }
  }

  /** 궁극기 버프 동안 캐릭터 머리 위 연격 수와 남은 시간 (쌓일 때마다 튐) */
  private drawBuffCounter(): void {
    const b = this.world.ultimateBuff;
    const bc = V.ultimate.buffCounter;
    if (!b) {
      this.buffText.setVisible(false);
      this.buffShown = -1;
      return;
    }
    const p = this.world.player;
    const left = Math.max(0, b.until - this.world.time);
    this.buffText
      .setVisible(true)
      .setText(`${bc.labels[b.ultId] ?? ''} ×${b.stacks}\n${left.toFixed(1)}초`)
      .setPosition(p.x, p.y - this.playerHeight - bc.offsetY);
    if (b.stacks !== this.buffShown) {
      if (this.buffShown >= 0) {
        this.tweens.killTweensOf(this.buffText);
        this.buffText.setScale(bc.popScale);
        this.tweens.add({ targets: this.buffText, scale: 1, duration: bc.popMs, ease: 'Back.Out' });
      }
      this.buffShown = b.stacks;
    }
  }

  /** 궁극기 화면 연출 진행: 어둡게, 연타 동안 흔들림, 마무리 섬광·큰 흔들림·순간 정지 */
  private updateUltimateShow(): void {
    this.dimG.clear();
    const s = this.ultShow;
    if (!s) return;
    const u = V.ultimate;
    const now = this.world.time;
    const cam = this.cameras.main;
    if (!s.shaking && now >= s.hitsFrom) {
      s.shaking = true;
      if (s.hitsUntil > now) cam.shake((s.hitsUntil - now) * 1000, u.shake.hit);
    }
    if (!s.finished && s.finishAt !== undefined && now >= s.finishAt) {
      s.finished = true;
      this.finishFlash();
      cam.shake(u.shake.finishMs, u.shake.finish, true);
      this.hitstopUntil = this.time.now + u.hitstop.ms;
    }
    if (now >= s.end + u.dim.fade && s.finished) {
      this.ultShow = null;
      return;
    }
    if (now >= s.end + u.dim.fade) return;
    const fade = Math.min(1, (now - s.start) / u.dim.fade, (s.end + u.dim.fade - now) / u.dim.fade);
    const view = cam.worldView;
    this.dimG.fillStyle(hex(u.dim.color), u.dim.alpha * Math.max(0, fade)).fillRect(view.x - 8, view.y - 8, view.width + 16, view.height + 16);
  }

  /** 새 시전이 있으면 캐릭터 시전 연출 시작 (이동 전 자리에서, 돌진 출발점처럼 고정 연출이 시전 자리에 남게) */
  private startCastFx(): void {
    const last = this.controller.lastCast;
    if (!last || last.castNo === this.castFxNo) return;
    this.castFxNo = last.castNo;
    if (this.fluxLite) return;
    playSfx(this, last.ultimateId ? 'ultimate' : castSfx(last.skillId));
    const def = V.castFx[last.skillId];
    if (!def) return;
    const p = this.world.player;
    const until = last.at + (def.duration === 'cast' ? last.castTime : def.duration);
    this.castFx.push({ def, start: last.at, until, angle: last.aim, x: p.x, y: p.y, focusId: last.focusId, castNo: last.castNo });
  }

  /**
   * 스킬 키 입력 (동시 입력 처리). 한 키를 누르고 있어도 다른 키 입력이 묻히지 않게:
   * 1) 시전 중에 새로 누른 스킬은 시전이 끝날 때까지(그 뒤 inputBuffer초까지) 기억했다가 지금 시전이 끝나면 먼저 씀
   * 2) 누르고 있는 키가 여럿이면 나중에 누른 키부터 시도 (쿨타임이면 다음 키)
   */
  private castFromKeys(fresh: Map<string, boolean>, down: (key: string) => boolean): void {
    const cfg = sandboxConfig;
    const world = this.world;
    const entries = Object.entries(cfg.controls.skillKeys);
    for (const [skillId, key] of entries) {
      if (fresh.get(key)) {
        this.heldOrder = [...this.heldOrder.filter((k) => k !== key), key];
        this.bufferedSkill = { skillId, at: world.time };
      }
    }
    this.heldOrder = this.heldOrder.filter((k) => down(k));
    const keyOf = (id: string) => cfg.controls.skillKeys[id]!;
    const attempt = (skillId: string, buffered = false) => {
      const key = keyOf(skillId);
      // 눌러 둔 입력이 이어진 시전도 새로 누른 것 (결정타)
      return this.controller.tryCast(world, skillId, this.aimAngle, { held: down(key), fresh: buffered || fresh.get(key) });
    };
    const b = this.bufferedSkill;
    // 지금 시전이 이어지는 동안은 계속 기억하고, 시전이 끝난 뒤 inputBuffer초가 지나면 버림 (쿨타임 등으로 못 쓴 경우)
    if (b && this.controller.isCasting(world)) b.at = world.time;
    if (b && world.time - b.at > cfg.controls.inputBuffer) this.bufferedSkill = null;
    if (this.bufferedSkill && attempt(this.bufferedSkill.skillId, true)) {
      this.bufferedSkill = null;
      return;
    }
    const skillByKey = new Map(entries.map(([id, key]) => [key, id]));
    for (const key of [...this.heldOrder].reverse()) if (attempt(skillByKey.get(key)!)) return;
  }

  /** 시전 방향: 궁극기 주 대상이 살아 있으면 그 적 쪽 (시전 중 대상을 따라 돌아봄), 아니면 시전 때 방향 */
  /** 시전 중에 걷는 동작을 쓸지: 이동 중이고, 궁극기가 아니며, 스스로 움직이는 동작(돌진·발도)이 아닐 때 */
  private walkWhileCasting(last: { skillId: string; ultimateId?: string; phantom?: boolean }): boolean {
    const p = this.world.player;
    if (!p.moving || last.ultimateId) return false;
    // 분신 돌진: 본체는 돌진하지 않고 걸어 다님
    if (last.phantom) return true;
    return !FIXED_AIM_MOTIONS.includes(V.player.skillMotions[last.skillId] ?? '') && V.player.skillMotions[last.skillId] !== 'iaido';
  }

  private castAim(last: { aim: number; focusId?: number; skillId: string; ultimateId?: string }): number {
    const f = last.focusId === undefined ? undefined : this.world.enemies.find((e) => e.id === last.focusId && e.alive);
    const p = this.world.player;
    if (f) return Math.atan2(f.y - p.y, f.x - p.x);
    // 시전 중에도 지금 조준 대상을 실시간으로 바라봄 (2026-12-05: 천공 연격 등이 시작 방향에 굳어 있었음).
    // 돌진은 정해진 방향으로 달리고, 궁극기는 주 대상(focusId)을 따라가므로 시작 방향 그대로
    if (last.ultimateId || FIXED_AIM_MOTIONS.includes(V.player.skillMotions[last.skillId] ?? '')) return last.aim;
    return this.aimAngle;
  }

  /** 궁극기 분신: 캐릭터 그림을 궁극기 색으로 그 자리에 (동작 진행도 t, 방향 angle) */
  private drawPhantom(i: number, v: Visual): void {
    if (this.stage) {
      const at = v.shape === 'line' ? { x: v.x1, y: v.y1 } : { x: v.x, y: v.y };
      this.phantomFrames.push({ ...at, angle: v.shape === 'circle' ? (v.angle ?? 0) : 0, t: v.t ?? 0, color: V.ultimate.ghost.tints[v.ghost!.ultId] ?? '#ffffff', alpha: v.alpha });
      return;
    }
    while (this.phantomPool.length <= i) this.phantomPool.push(this.add.sprite(0, 0, playerSheet(V, 'idle', 'right')));
    const s = this.phantomPool[i]!;
    const g = v.ghost!;
    const angle = v.shape === 'circle' ? (v.angle ?? 0) : 0;
    const { dir, flip } = directionOf(angle, (d) => !!manifest[playerSheet(V, g.motion, d)]);
    const key = playerSheet(V, g.motion, dir);
    const meta = manifest[key]!;
    const frame = Math.min(meta.frames - 1, Math.floor((v.t ?? 0) * meta.frames));
    const x = v.shape === 'line' ? v.x1 : v.x;
    const y = v.shape === 'line' ? v.y1 : v.y;
    s.setTexture(key, frame)
      .setOrigin(0.5, meta.originY ?? 1)
      .setScale(1 / densityOf(key))
      .setPosition(x, y)
      .setFlipX(flip)
      .setDepth(DEPTH.actor + y)
      .setTint(hex(V.ultimate.ghost.tints[g.ultId] ?? '#ffffff'))
      .setTintMode(Phaser.TintModes.FILL)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(v.alpha)
      .setVisible(true);
  }

  private drawEffects(): void {
    this.airG.clear();
    this.phantomFrames = [];
    let used = 0;
    let phantoms = 0;
    const buff = this.world.ultimateBuff;
    const buffMap = buff ? V.ultimate.buffFx[buff.ultId] : undefined;
    const fxCount = new Map<string, number>();
    for (const effect of this.fluxLite ? [] : this.world.effects) {
      const seen = new Set<string>();
      let nth = 0;
      for (const raw of effect.visuals(this.world)) {
        if (raw.ghost) {
          this.drawPhantom(phantoms++, raw);
          continue;
        }
        const v = this.liftToBody(raw);
        if (v.key && V.hidden.includes(v.key)) continue;
        // 궁극기 버프 중이면 그 버프의 그림, 아니면 장착한 무기의 세팅별 변형이 있으면 그 그림
        const buffKey = v.key && buffMap ? buffMap[v.key] : undefined;
        const fx = buffKey ? this.tintFx(V.fx[buffKey]) : v.key ? this.skillFx(v.key) : undefined;
        if (fx?.maxActive !== undefined && v.key) {
          // 같은 그림을 동시에 그리는 효과 수 상한: 효과마다 처음 보일 때 한 번 정함
          let gate = this.fxGate.get(effect);
          if (!gate) this.fxGate.set(effect, (gate = new Map()));
          let ok = gate.get(v.key);
          if (ok === undefined) {
            ok = (fxCount.get(v.key) ?? 0) < fx.maxActive;
            gate.set(v.key, ok);
          }
          if (!ok) continue;
          if (!seen.has(v.key)) {
            seen.add(v.key);
            fxCount.set(v.key, (fxCount.get(v.key) ?? 0) + 1);
          }
        }
        if (fx && this.stage) this.fx3d(buffKey ? { ...v, key: buffKey } : v, this.fxSeed(effect) + nth++ * SEED_STEP);
        else if (fx) this.placeFx(this.fxSprite(used++), v, fx);
        else this.drawShape(this.airG, v);
      }
    }
    // 캐릭터 시전 연출
    const now = this.world.time;
    // 시전 동안 이어지는 연출은 시전이 늘어나면(차징) 같이 늘어남
    const last = this.controller.lastCast;
    for (const c of this.castFx) if (c.def.duration === 'cast' && last && c.castNo === last.castNo) c.until = last.at + last.castTime;
    this.castFx = this.castFx.filter((c) => now < c.until);
    for (const c of this.castFx) {
      if (c.focusId !== undefined) c.angle = this.castAim({ aim: c.angle, focusId: c.focusId, skillId: '', ultimateId: 'focus' });
      // 캐릭터를 따라다니는 시전 연출은 시전 동안 지금 조준 쪽을 향함 (캐릭터 시선과 같이, 2026-12-05)
      else if (c.def.follow) c.angle = this.aimAngle;
      const p = c.def.follow ? this.world.player : c;
      const y = p.y - (this.playerHeight / 2) * c.def.lift;
      const t = (now - c.start) / Math.max(1e-6, c.until - c.start);
      const base = { key: c.def.fx, t, age: now - c.start, color: '#ffffff', alpha: 1 };
      const v: Visual =
        c.def.shape === 'cone'
          ? { ...base, shape: 'cone', x: p.x, y, radius: c.def.radius, angle: c.angle, spread: Math.PI / 2 }
          : { ...base, shape: 'circle', x: p.x, y, radius: c.def.radius, angle: c.def.rotate ? c.angle : 0 };
      if (this.stage) this.fx3d(v, c.start);
      else this.placeFx(this.fxSprite(used++), v, this.skillFx(c.def.fx)!);
    }
    for (let i = used; i < this.fxPool.length; i++) this.fxPool[i]!.setVisible(false);
    // 눈 피로: 동시에 보이는 이펙트가 많으면 개수에 맞춰 옅게 (빛처럼 더해 그려 겹칠수록 하얗게 타는 것을 막음)
    // 개수뿐 아니라 덮는 넓이로도 (큰 이펙트 몇 개가 겹쳐도 화면이 하얗게 덮이지 않게)
    const ec = V.eyeComfort;
    let cover = 0;
    for (let i = 0; i < used; i++) {
      const sp = this.fxPool[i]!;
      if (sp.visible) cover += (sp.displayWidth * sp.displayHeight * sp.alpha) / (V.view.width * V.view.height);
    }
    const kCount = used > ec.fxSoftCap ? Math.sqrt(ec.fxSoftCap / used) : 1;
    const kCover = cover > ec.fxCoverCap ? Math.sqrt(ec.fxCoverCap / cover) : 1;
    const k = Math.max(ec.fxMinScale, Math.min(kCount, kCover));
    if (k < 1) for (let i = 0; i < used; i++) this.fxPool[i]!.setAlpha(this.fxPool[i]!.alpha * k);
    for (let i = this.stage ? 0 : phantoms; i < this.phantomPool.length; i++) this.phantomPool[i]!.setVisible(false);
  }

  /**
   * 이펙트가 보스 몸 상자를 가리는 비율(겹친 넓이 ÷ 보스 몸 넓이)만큼 투명도 배율을 낮춤: 다 가리면 bossClarity.coverAlpha.
   * 작은 타격 표시는 조금, 보스를 덮는 큰 이펙트는 많이 투명해짐
   */
  private bossCoverFade(r: { x: number; y: number; right: number; bottom: number }): number {
    const b = this.bossBody!;
    const w = Math.max(0, Math.min(r.right, b.right) - Math.max(r.x, b.x));
    const h = Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.y, b.y));
    const cover = Math.min(1, (w * h) / Math.max(1, b.width * b.height));
    return 1 - (1 - V.bossClarity.coverAlpha) * cover;
  }

  /** 이펙트마다 정해 두는 무작위 값 (3D 이펙트의 모양이 프레임마다 바뀌지 않게) */
  private fxSeeds = new WeakMap<object, number>();
  private fxSeed(effect: object): number {
    let v = this.fxSeeds.get(effect);
    if (v === undefined) this.fxSeeds.set(effect, (v = Math.random()));
    return v;
  }

  /**
   * 3D 화면의 이펙트 하나 (render3d/vfx.ts). clip: 적 공격이 실제로 맞히는 모양 (그 밖으로 넘치지 않음), hold: 땅에 남아 있는 동안.
   * seed가 같으면 같은 이펙트로 봄 (처음 나타날 때 한 번 입자를 튀김)
   */
  private fx3d(v: Visual, seed: number, o: { alpha?: number; clip?: FxShape; hold?: boolean } = {}): void {
    const { stage } = this;
    const key = v.key!;
    if (!stage || v.alpha <= 0) return;
    const once = !o.hold && v.t !== undefined && V.fx[key]?.mode !== 'loop';
    let alpha = (o.alpha ?? 1) * (once && v.t! > FADE_FROM ? 1 - (v.t! - FADE_FROM) / (1 - FADE_FROM) : 1);
    const shape = o.clip ?? visualShape(v);
    // 적 공격은 늘 또렷하게, 내 이펙트는 투명도 옵션을 따르고 보스 몸을 가리는 만큼 옅게
    if (!o.clip) {
      alpha *= getFxOpacity();
      if (this.bossBody) alpha *= this.bossCoverFade(shapeRect(shape));
    }
    const ev = this.controller.evaluation;
    const evo = ev?.formStep ? evolutionColor(ev.formStep) : null;
    stage.fx(key, { shape, t: v.t ?? 0, age: v.age ?? (v.t ?? 0) * FX_AGE, seed, alpha, clip: !!o.clip, hold: !!o.hold }, { skillId: this.mainSkillId() ?? BASIC_SKILL, evolution: evo ? [evo.color.primary, evo.color.secondary] : null });
  }

  /** 그림 동시 상한(FxDef.maxActive)에 걸려 그릴지 말지: 효과 → 키 → 결정 */
  private fxGate = new WeakMap<object, Map<string, boolean>>();

  private fxSprite(i: number): Phaser.GameObjects.Sprite {
    while (this.fxPool.length <= i) this.fxPool.push(this.add.sprite(0, 0, Object.values(V.fx)[0]!.sheet));
    return this.fxPool[i]!;
  }

  /**
   * 스킬 이펙트 키의 그림. 출정에서는 진화 단계로 고름 (2026-12-08): 단계 0은 스킬 기본 그림, 1 이상은 지금 형태의 변형 그림을
   * 단계 색으로 (결투/소탕 형태의 색 차이 없음). 출정 밖(훈련장)은 예전처럼 형태 변형·세팅 색
   */
  private skillFx(key: string): FxDef | undefined {
    const ev = this.controller.evaluation;
    if (ev?.formStep === undefined) return fxFor(V, key, ev?.weapon);
    return this.tintFx(fxFor(V, key, ev.formStep > 0 ? ev.weapon : undefined));
  }

  /** 세팅 색 시트를 지금 진화 단계 색으로 (출정만) */
  private tintFx(fx: FxDef | undefined): FxDef | undefined {
    const step = this.controller.evaluation?.formStep;
    if (!fx || !step) return fx;
    const sheet = evolutionSheet(this, fx.sheet, step);
    return sheet === fx.sheet ? fx : { ...fx, sheet };
  }

  /** 시트의 보이는 영역 (처음 한 번 재고 기억, 적 공격 그림을 예고 범위에 맞출 때) */
  private fxBoxes = new Map<string, ContentBox | null>();
  private fxBox(sheet: string): ContentBox | null {
    if (this.fxBoxes.has(sheet)) return this.fxBoxes.get(sheet)!;
    const meta = manifest[sheet];
    let box: ContentBox | null = null;
    if (meta && this.textures.exists(sheet)) {
      const src = this.textures.get(sheet).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
      const canvas = document.createElement('canvas');
      canvas.width = src.width;
      canvas.height = src.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(src, 0, 0);
      box = contentBox(ctx.getImageData(0, 0, src.width, src.height).data, src.width, meta.frameWidth, meta.frameHeight, meta.frames);
    }
    this.fxBoxes.set(sheet, box);
    return box;
  }

  /**
   * fit: 적 공격 그림 - 보이는 영역이 예고 모양의 바깥 상자와 정확히 겹치게 늘이고 옮김 (fx.scale·thickness는 쓰지 않음).
   * 원은 (v.x, v.y) 가운데, 직선은 시작점(가운데 정렬이면 가운데), 부채꼴은 꼭짓점 기준
   */
  private placeFx(s: Phaser.GameObjects.Sprite, v: Visual, fx: FxDef, fit?: ThreatShape): void {
    // 아직 받는 중인 그림은 받을 때까지 그리지 않음
    if (!this.lateSheets.ready(fx.sheet)) {
      s.setVisible(false);
      return;
    }
    const meta = manifest[fx.sheet]!;
    const frames = meta.frames;
    const frame =
      fx.mode === 'loop' && v.age !== undefined
        ? Math.floor(v.age * (meta.fps ?? V.fxFps)) % frames
        : Math.min(frames - 1, Math.floor((v.t ?? 0) * frames));
    const fade = fx.mode === 'once' && v.t !== undefined && v.t > FADE_FROM ? 1 - (v.t - FADE_FROM) / (1 - FADE_FROM) : 1;
    s.setTexture(fx.sheet, frame).setVisible(true).setAlpha(fx.alpha * fade).setDepth(fx.layer === 'ground' ? DEPTH.groundFx : DEPTH.fx);
    // 이펙트는 빛처럼 더해 그림 (블룸과 함께 네온 발광)
    s.setBlendMode((fx.blend ?? V.render.fxBlend) === 'add' ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
    const offset = ((fx.rotationDeg ?? 0) * Math.PI) / 180;
    let angle = 0;
    const box = fit ? this.fxBox(fx.sheet) : null;
    const fitted = !!(fit && box && v.shape === 'circle');
    if (fit && box && v.shape === 'circle') {
      angle = v.angle ?? 0;
      const flip = Math.cos(angle) < 0 && fit.shape !== 'circle';
      const pl = fitPlacement(box, meta.frameWidth, meta.frameHeight, shapeBox(fit));
      const across = flip ? -pl.across : pl.across;
      s.setPosition(v.x + Math.cos(angle) * pl.along - Math.sin(angle) * across, v.y + Math.sin(angle) * pl.along + Math.cos(angle) * across).setScale(pl.scaleX, pl.scaleY * (fit.shape === 'cone' ? (fx.coneAcross ?? 1) : 1));
    } else if (v.shape === 'circle') {
      s.setPosition(v.x, v.y).setScale((v.radius * 2 * fx.scale) / meta.frameWidth);
      angle = v.angle ?? 0;
    } else if (v.shape === 'line') {
      const len = Math.hypot(v.x2 - v.x1, v.y2 - v.y1);
      angle = Math.atan2(v.y2 - v.y1, v.x2 - v.x1);
      const sx = (len * fx.scale) / meta.frameWidth;
      s.setPosition((v.x1 + v.x2) / 2, (v.y1 + v.y2) / 2).setScale(sx, sx * (fx.thickness ?? 1));
    } else {
      angle = v.angle;
      s.setPosition(v.x + (Math.cos(v.angle) * v.radius) / 2, v.y + (Math.sin(v.angle) * v.radius) / 2).setScale((v.radius * fx.scale) / meta.frameWidth);
    }
    // 오른쪽을 향한 그림을 왼쪽으로 돌릴 때 뒤집혀 보이지 않게
    s.setRotation(angle + offset).setFlipY(Math.cos(angle) < 0 && (fitted ? fit!.shape !== 'circle' : v.shape !== 'circle'));
    // 보스 몸을 가리는 이펙트는 가린 비율만큼 투명하게 (이펙트가 많아도 보스가 보이게)
    if (this.bossBody) s.setAlpha(s.alpha * this.bossCoverFade(s.getBounds()));
    // 이펙트 투명도 옵션
    s.setAlpha(s.alpha * getFxOpacity());
  }

  private drawShape(g: Phaser.GameObjects.Graphics, v: Visual): void {
    if (v.shape === 'circle') {
      if (v.outline) {
        g.lineStyle(2, hex(v.color), v.alpha);
        g.strokeCircle(v.x, v.y, v.radius);
      } else {
        g.fillStyle(hex(v.color), v.alpha);
        g.fillCircle(v.x, v.y, v.radius);
      }
    } else if (v.shape === 'cone') {
      g.fillStyle(hex(v.color), v.alpha);
      g.beginPath();
      g.moveTo(v.x, v.y);
      g.arc(v.x, v.y, v.radius, v.angle - v.spread / 2, v.angle + v.spread / 2);
      g.closePath();
      g.fillPath();
    } else {
      g.lineStyle(v.width, hex(v.color), v.alpha);
      g.lineBetween(v.x1, v.y1, v.x2, v.y2);
    }
  }

  /** 최근 faceHitWindow초 안에 맞은 살아 있는 적 중 플레이어와 가장 가까운 적 쪽 각도 (없으면 undefined) */
  private nearestHitAngle(): number | undefined {
    const window = V.player.faceHitWindow ?? 0;
    const p = this.world.player;
    let best: SimEnemy | undefined;
    let bestDist = Infinity;
    for (const e of this.world.enemies) {
      const at = this.recentHits.get(e.id);
      if (!e.alive || at === undefined || this.world.time - at > window) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best && Math.atan2(best.y - p.y, best.x - p.x);
  }

  /**
   * 피해 숫자 (던파식 개별 / 합계, data/visuals.json damageNumbers).
   * 개별: 타격마다 (궁극기 강조는 크게). 합계: 시전 1회의 피해를 모아, 그 시전이 끝나면 일반 피해 숫자처럼 크게 한 번.
   * 손 조작 보너스를 받은 타격·시전은 금색
   */
  private showDamageNumbers(): void {
    const dn = V.damageNumbers;
    if (this.fluxLite) {
      this.world.drainDamageEvents();
      return;
    }
    for (const d of this.world.drainDamageEvents()) {
      // 융합 체험: 혼종이 준 피해 몫 (막힌 피해 제외)
      if (this.fusionLab && !d.shielded) {
        this.fusionLab.total += d.amount;
        if (d.source === 'fusion') this.fusionLab.fused += d.amount;
      }
      // 캐릭터가 바라볼 방향용 (궁극기 제외, 숫자 표시 수 제한과 상관없이 모두)
      if (d.source !== 'ultimate') this.recentHits.set(d.enemyId, d.time);
      this.onEnemyHit(d.enemyId, d.amount, d.x, d.y, d.source, d.meta?.rootCastId ?? d.meta?.castId);
      // 합계는 시전 1회 기준 (잔상·잔영 재시전도 원래 시전으로, 궁극기는 한 번의 모든 피해)
      this.addToTotal(d.meta?.rootCastId ?? d.meta?.castId, d.meta?.skillId, d.enemyId, d.amount, d.x, d.y, !!d.bonus, d.source === 'ultimate');
      if (this.activeDamageTexts >= MAX_DAMAGE_TEXTS) continue;
      // HUD 글자 위에 뜰 개별 숫자는 그리지 않음 (합계는 HUD 밖으로 밀어내 그림)
      if (this.overHud(d.x, d.y) && !(d.emphasis && d.emphasis > 1)) continue;
      // 눈 피로: 개별 숫자는 초당 damageNumbersPerSecond개까지 (합계 숫자는 위에서 모두 모음)
      const rate = V.eyeComfort.damageNumbersPerSecond;
      this.numberTokens = Math.min(rate, this.numberTokens + ((this.time.now - this.numberTokensAt) / 1000) * rate);
      this.numberTokensAt = this.time.now;
      if (this.numberTokens < 1 && !(d.emphasis && d.emphasis > 1)) continue;
      this.numberTokens = Math.max(0, this.numberTokens - 1);
      const color = d.shielded ? V.run.gimmick.shieldNumberColor : d.bonus ? dn.bonusColor : d.source === 'hit' ? '#ffffff' : (sandboxConfig.colors[d.source] ?? '#ffffff');
      const jitter = (Math.random() - 0.5) * 16;
      // 강조(궁극기 추가 타격·마무리)는 크게, 오래, 더 굵은 외곽선
      const em = d.emphasis ?? 1;
      const style =
        em > 1
          ? { ...this.textStyle(Math.round(V.hud.fontSize * em), color), stroke: '#05060c', strokeThickness: 2 + Math.round(em) }
          : this.textStyle(Math.max(6, Math.round(V.hud.fontSize * dn.individualScale)), color);
      const text = this.damageText(d.x + jitter, d.y - 28, this.num(d.amount), style)
        .setOrigin(0.5)
        .setAlpha(em > 1 ? 1 : dn.individualAlpha)
        .setDepth(DEPTH.text + (em > 1 ? 1 : 0));
      this.activeDamageTexts++;
      this.tweens.add({
        targets: text,
        y: text.y - dn.individualRise * Math.sqrt(em),
        alpha: 0,
        duration: dn.individualMs * Math.sqrt(em),
        onComplete: () => {
          text.destroy();
          this.activeDamageTexts--;
        },
      });
    }
    this.flushDamageTotals();
  }

  /**
   * 시전 1회의 피해를 모음 (시전 번호가 없는 피해는 합계에 넣지 않음).
   * 쿨타임이 없는 스킬(기본 베기)은 이어 쓰는 동안 시전들을 한 합계(연타 합계)로 모음: 시전마다 띄우면 같은 숫자가 계속 새로 튀고 늦게 뜸
   */
  private addToTotal(castId: number | undefined, skillId: string | undefined, enemyId: number, amount: number, x: number, y: number, bonus: boolean, ultimate: boolean): void {
    if (castId === undefined) return;
    const chain = !ultimate && skillId !== undefined && this.gameData.skills.get(skillId)?.base.cooldown === 0;
    const key = chain ? `chain:${skillId}` : castId;
    let t = this.damageTotals.get(key);
    if (!t) {
      t = { sum: 0, hits: 0, last: 0, byEnemy: new Map(), x, y, bonus: false, ultimate, roots: new Set(), chain };
      this.damageTotals.set(key, t);
    }
    t.roots.add(castId);
    t.sum += amount;
    t.hits++;
    t.last = this.world.time;
    t.byEnemy.set(enemyId, (t.byEnemy.get(enemyId) ?? 0) + amount);
    t.bonus ||= bonus;
  }

  /**
   * 피해가 모두 끝난 시전의 합계를 띄움: 마지막 피해에서 totalGap초가 지났고 그 시전(잔상·잔영 재시전 포함)의 효과가 모두 끝남
   * (검흔·회귀 잔상·4피스·손 조작 추가 피해까지 한 합계). 효과가 끝나지 않아도 마지막 피해에서 totalMaxWait초가 지나면 띄움.
   * 궁극기는 지속형까지 다 끝난 뒤(ultimateGap) 한 번
   */
  private flushDamageTotals(): void {
    const dn = V.damageNumbers;
    for (const [key, t] of this.damageTotals) {
      if (t.chain) this.updateChainTotal(t);
      const idle = this.world.time - t.last;
      if (idle <= (t.ultimate ? dn.ultimateGap : dn.totalGap)) continue;
      if (!t.ultimate && idle <= dn.totalMaxWait && [...t.roots].some((id) => this.world.castBusy(id))) continue;
      this.damageTotals.delete(key);
      if (t.live && !t.live.fading && t.live.text.active) this.releaseTotal(t.live, t);
      else this.showTotal(t);
    }
  }

  /** 합계의 주 대상 (가장 많이 맞은 적) */
  private mainTarget(t: DamageTotal): { mainId: number; e: SimEnemy | undefined } {
    let mainId = -1;
    let best = -1;
    for (const [id, v] of t.byEnemy) if (v > best) [mainId, best] = [id, v];
    return { mainId, e: this.world.enemies.find((x) => x.id === mainId) };
  }

  /** 연타 합계: 이어 쓰는 동안 대상 머리 위에 떠서 값만 커짐 (커질 때 조금 튐) */
  private updateChainTotal(t: DamageTotal): void {
    const dn = V.damageNumbers;
    if (t.hits < dn.totalMinHits) return;
    if (!t.live || t.live.fading || !t.live.text.active) {
      t.live = this.showTotal(t, true);
      t.shown = t.sum;
      t.bumpAt = this.time.now;
      return;
    }
    const { mainId, e } = this.mainTarget(t);
    if (e) {
      t.live.enemyId = mainId;
      t.live.x = e.x;
      t.live.y = e.y - this.bodyHeight(e) - dn.totalOffsetY;
    }
    if (t.shown === t.sum) return;
    t.shown = t.sum;
    t.live.text.setText(this.totalLabel(t.sum)).setColor(this.totalColor(t));
    if (this.time.now - (t.bumpAt ?? 0) < dn.chainBumpMs) return;
    t.bumpAt = this.time.now;
    this.tweens.killTweensOf(t.live.text);
    t.live.text.setScale(dn.chainBumpScale);
    this.tweens.add({ targets: t.live.text, scale: 1, duration: dn.chainBumpMs });
  }

  /** 연타가 끝난 연타 합계: 최종 값으로 한 번 튀고 보통 합계처럼 떠오르며 사라짐 */
  private releaseTotal(a: ActiveTotal, t: DamageTotal): void {
    const dn = V.damageNumbers;
    a.text.setText(this.totalLabel(t.sum)).setColor(this.totalColor(t));
    a.hold = false;
    a.born = this.time.now;
    this.tweens.killTweensOf(a.text);
    a.text.setScale(dn.totalPopScale);
    this.tweens.add({ targets: a.text, scale: 1, duration: dn.totalPopMs, ease: 'Back.Out' });
    this.tweens.add({ targets: a.text, alpha: 0, delay: dn.totalPopMs, duration: dn.totalMs, onComplete: () => this.removeTotal(a.text) });
  }

  /** 합계 색: 궁극기 ultimateTotalColor, 손 조작 보너스 bonusColor, 그 외 totalColor */
  private totalColor(t: DamageTotal): string {
    const dn = V.damageNumbers;
    return t.ultimate ? dn.ultimateTotalColor : t.bonus ? dn.bonusColor : dn.totalColor;
  }

  private totalLabel(sum: number): string {
    const dn = V.damageNumbers;
    return `${dn.totalLabel ? `${dn.totalLabel} ` : ''}${this.num(sum)}`;
  }

  /** 피해 숫자 글 (피해 숫자 카메라에만 보여 이펙트 위에 그려짐) */
  private damageText(x: number, y: number, s: string, style: Phaser.Types.GameObjects.Text.TextStyle): Phaser.GameObjects.Text {
    this.addingDamageText = true;
    const text = this.add.text(x, y, s, style);
    this.addingDamageText = false;
    return text;
  }

  /** HUD가 차지한 자리 (화면 단위 V.view): 보스 체력바, 정보 글, 출정 HUD, 스킬 슬롯 */
  private hudRects(): Phaser.Geom.Rectangle[] {
    const huds: Phaser.Geom.Rectangle[] = [];
    if (this.bossFrame.visible) huds.push(Phaser.Geom.Rectangle.Union(Phaser.Geom.Rectangle.Union(this.bossFrame.getBounds(), this.bossName.getBounds()), this.bossLines.getBounds()));
    if (this.info.visible) huds.push(this.info.getBounds());
    if (this.hud) huds.push(...this.hud.rects());
    for (const s of this.slots) if (s.frame.visible || s.icon?.visible) huds.push(s.frame.getBounds());
    return huds;
  }

  /** 월드 좌표의 한 점이 HUD 글자 위에 놓이는지 (개별 피해 숫자·정예 이름표는 피해 숫자 카메라라 HUD 위에 그려짐 → 그 자리에서는 숨기거나 흐리게) */
  private overHud(x: number, y: number): boolean {
    const view = this.textCam.worldView;
    const sx = (x - view.x) * this.cameraScale;
    const sy = (y - view.y) * this.cameraScale;
    return this.hudRects().some((r) => r.contains(sx, sy));
  }

  /**
   * 합계 자리 보정: 글(아래 가운데 기준, 튀는 배율 pop, 떠오르는 높이 rise까지)이 화면 안에 있고 HUD와 겹치지 않게.
   * HUD는 화면 단위(V.view)라 피해 숫자 카메라의 보이는 영역 왼쪽 위를 더해 월드 좌표로 바꿈 (두 카메라 배율이 같음)
   */
  private keepTotalOnScreen(text: Phaser.GameObjects.Text, at: { x: number; y: number }, pop: number, rise: number): { x: number; y: number } {
    const view = this.textCam.worldView;
    const pad = V.damageNumbers.totalScreenPad;
    const w = text.width * pop;
    const h = text.height * pop;
    // 화면 안: 좌우, 위(떠오른 뒤 글 윗변까지), 아래
    let x = Math.min(Math.max(at.x, view.x + pad + w / 2), view.right - pad - w / 2);
    let y = Math.min(Math.max(at.y, view.y + pad + h + rise), view.bottom - pad);
    // HUD 영역 (화면 위쪽 것은 그 아래로, 아래쪽 것은 그 위로 밀어냄)
    const huds = this.hudRects();
    // HUD 좌표 → 월드 좌표: 축척 단계에서 월드 카메라가 물러나면(cameraScale < 1) HUD 1px = 월드 1/cameraScale px
    const k = 1 / this.cameraScale;
    for (const r of huds) {
      const left = r.x * k + view.x - pad;
      const right = r.right * k + view.x + pad;
      const top = r.y * k + view.y - pad;
      const bottom = r.bottom * k + view.y + pad;
      // 떠오르는 동안 글이 지나가는 세로 범위: (y - rise - h) ~ y
      if (x + w / 2 <= left || x - w / 2 >= right || y <= top || y - rise - h >= bottom) continue;
      if (r.centerY < V.view.height / 2) y = bottom + rise + h;
      else y = top;
    }
    x = Math.min(Math.max(x, view.x + pad + w / 2), view.right - pad - w / 2);
    return { x, y };
  }

  /**
   * 합계를 주 대상 머리 위에 일반 피해 숫자처럼 크게 띄움 (궁극기는 더 크게).
   * hold면 연타 합계: 사라지지 않고 머묾(releaseTotal에서 사라짐). 연타 합계가 떠 있는 대상의 다른 합계는 그 위에 띄움
   */
  private showTotal(t: DamageTotal, hold = false): ActiveTotal | undefined {
    const dn = V.damageNumbers;
    if (t.hits < dn.totalMinHits) return undefined;
    const { mainId, e } = this.mainTarget(t);
    const at = e ? { x: e.x, y: e.y - this.bodyHeight(e) - dn.totalOffsetY } : { x: t.x, y: t.y - 40 };
    const live = hold ? undefined : this.activeTotals.find((a) => a.hold && !a.fading && a.enemyId === mainId);
    if (live) at.y -= live.text.height + dn.totalScreenPad;
    const size = Math.round(dn.totalFontSize * (t.ultimate ? dn.ultimateTotalScale : 1));
    const text = this.damageText(at.x, at.y, this.totalLabel(t.sum), { ...this.textStyle(size, this.totalColor(t)), stroke: '#05060c', strokeThickness: 4 })
      .setOrigin(0.5, 1)
      .setScale(dn.totalPopScale)
      .setDepth(DEPTH.text + 2);
    // 화면 밖으로 나가거나 HUD(보스 체력바, 정보 글, 스킬 슬롯)와 겹치지 않게 (떠오르는 높이까지 포함)
    const placed = this.keepTotalOnScreen(text, at, dn.totalPopScale, dn.totalRise);
    at.x = placed.x;
    at.y = placed.y;
    text.setPosition(at.x, at.y);
    // 같은 대상 위에 아직 떠 있는 이전 합계는 그 자리에서 빨리 사라짐 (연사형 합계가 겹쳐 쌓이지 않게)
    for (const old of this.activeTotals) {
      if (old.enemyId !== mainId || old.fading || (!hold && old.hold)) continue;
      old.fading = true;
      this.tweens.killTweensOf(old.text);
      this.tweens.add({ targets: old.text, alpha: 0, duration: dn.totalPushMs, onComplete: () => this.removeTotal(old.text) });
    }
    // 자리는 매 프레임 다시 보정 (카메라가 움직여도 화면 안·HUD 밖에 머물게, updateTotals)
    const base = e ? { x: e.x, y: e.y - this.bodyHeight(e) - dn.totalOffsetY } : { x: t.x, y: t.y - 40 };
    if (live) base.y -= live.text.height + dn.totalScreenPad;
    const entry: ActiveTotal = { text, enemyId: mainId, x: base.x, y: base.y, born: this.time.now, fading: false, hold };
    this.activeTotals.push(entry);
    this.tweens.add({ targets: text, scale: 1, duration: dn.totalPopMs, ease: 'Back.Out' });
    if (!hold) this.tweens.add({ targets: text, alpha: 0, delay: dn.totalPopMs, duration: dn.totalMs, onComplete: () => this.removeTotal(text) });
    return entry;
  }

  private removeTotal(text: Phaser.GameObjects.Text): void {
    this.activeTotals = this.activeTotals.filter((a) => a.text !== text);
    text.destroy();
  }

  /** 떠 있는 합계: 떠오르는 만큼 올린 자리를 지금 화면 기준으로 다시 보정 (화면 밖·HUD와 겹치지 않게) */
  private updateTotals(): void {
    const dn = V.damageNumbers;
    for (const a of this.activeTotals) {
      // 이어지는 연타 합계는 떠오르지 않음
      if (a.hold) a.born = this.time.now;
      const ms = this.time.now - a.born - dn.totalPopMs;
      const rise = dn.totalRise * Math.min(1, Math.max(0, ms / dn.totalMs));
      const p = this.keepTotalOnScreen(a.text, { x: a.x, y: a.y - rise }, a.text.scaleX, 0);
      a.text.setPosition(p.x, p.y);
    }
    // 같은 대상에 연타 합계가 떠 있으면 다른 합계(궁극기 등)가 겹치지 않게: 위에 자리가 있으면 위, 없으면 아래
    const pad = dn.totalScreenPad;
    const view = this.textCam.worldView;
    for (const a of this.activeTotals) {
      if (a.hold) continue;
      const live = this.activeTotals.find((h) => h.hold && !h.fading && h.enemyId === a.enemyId);
      if (!live) continue;
      const lt = live.text.getBounds();
      const at = a.text.getBounds();
      if (at.right <= lt.x || at.x >= lt.right || at.bottom <= lt.y || at.y >= lt.bottom) continue;
      a.text.setY(lt.y - pad - at.height >= view.y + pad ? lt.y - pad : lt.bottom + pad + at.height);
    }
  }

  /**
   * 보스 체력바: 체력을 V.bossBar.lines줄로 나눠 지금 줄을 채우고(아래에 다음 줄 색), 깎인 만큼 흰 잔상이 남았다 줄어듦.
   * 오른쪽 글에 남은 줄 ×N과 남은 %, 바 아래 얇은 전체 막대에 보스 단계 전환 지점. 다음 게이지를 그릴 y를 돌려줌
   */
  private drawBossBar(g: Phaser.GameObjects.Graphics, boss: SimEnemy): number {
    const bb = V.bossBar;
    const x = V.view.width / 2 - bb.width / 2;
    const y = V.hud.bossBarTop + BOSS_BAR_INSET.y;
    const hp = Math.max(0, boss.hp);
    const per = boss.maxHp / bb.lines;
    // 흰 잔상: 실제 체력을 천천히 따라감 (회복하면 바로)
    const dt = this.game.loop.delta / 1000;
    this.bossTrailHp = this.bossTrailHp === null || this.bossTrailHp < hp ? hp : Math.max(hp, this.bossTrailHp - per * bb.trailSpeed * dt * Math.max(1, (this.bossTrailHp - hp) / per));
    const lines = Math.ceil(hp / per - 1e-9);
    const color = (n: number) => hex(bb.colors[(((n - 1) % bb.colors.length) + bb.colors.length) % bb.colors.length]!);
    const cu = V.crispUi;
    g.fillStyle(hex(cu.barFill), 0.9).fillRect(x - 2, y - 2, bb.width + 4, bb.height + 4);
    g.lineStyle(1, hex(cu.barBorder), 0.9).strokeRect(x - 1.5, y - 1.5, bb.width + 3, bb.height + 3);
    if (lines > 0) {
      const frac = (hp - (lines - 1) * per) / per;
      // 다음 줄 색 (지금 줄 아래)
      if (lines > 1) g.fillStyle(color(lines - 1), 0.55).fillRect(x, y, bb.width, bb.height);
      // 깎인 만큼 흰 잔상 (같은 줄 안에서)
      const trailFrac = Math.min(1, (this.bossTrailHp - (lines - 1) * per) / per);
      if (trailFrac > frac) g.fillStyle(hex(bb.trailColor), 0.85).fillRect(x + bb.width * frac, y, bb.width * (trailFrac - frac), bb.height);
      g.fillStyle(color(lines), 1).fillRect(x, y, bb.width * frac, bb.height);
      g.fillStyle(0xffffff, 0.25).fillRect(x, y, bb.width * frac, 1);
    }
    // 보호막 (단계 보호막): 바 위에 회색 겹침
    if (boss.shield && boss.shield > 0 && boss.shieldMax) g.fillStyle(hex(V.run.gimmick.shieldColor), 0.7).fillRect(x, y, bb.width * Math.min(1, boss.shield / boss.shieldMax), 2);
    const percent = `${((hp / boss.maxHp) * 100).toFixed(1)}%   ×${lines}`;
    this.bossLines.setText(`HP ${fmt(Math.max(0, hp))} / ${fmt(boss.maxHp)} · ${percent}`).setColor(lines > 0 ? bb.colors[(lines - 1) % bb.colors.length]! : '#ffffff');
    // 이름이 길면 최대 체력을 빼고, 그래도 겹치면 이름을 줄임
    const nameRoom = () => this.bossLines.getBounds().left - this.bossName.x - 6;
    this.bossName.setScale(1);
    if (this.bossName.width > nameRoom()) this.bossLines.setText(`HP ${fmt(Math.max(0, hp))} · ${percent}`);
    this.bossName.setScale(Math.min(1, nameRoom() / Math.max(1, this.bossName.width)));
    // 전체 체력 막대 + 단계 전환 지점
    let ny = V.hud.bossBarTop + manifest.ui_bar_frame!.frameHeight - BOSS_BAR_INSET.y + 1;
    g.fillStyle(0x05060c, 0.75).fillRect(x, ny, bb.width, bb.totalHeight);
    g.fillStyle(hex(bb.totalColor), 0.9).fillRect(x, ny, bb.width * (hp / boss.maxHp), bb.totalHeight);
    // 출정 관문: 보스 체력 단계(빨라지고 커지는 지점) 표시
    const phases = this.expedition?.gate ? gatePhases(this.expedition.file, this.expedition.gate.depth, !!this.expedition.gate.final) : [];
    for (const ph of phases) g.fillStyle(hex(bb.phaseMarkColor), 0.95).fillRect(x + bb.width * ph.at - 0.5, ny - 1.5, 1, bb.totalHeight + 3);
    ny += bb.totalHeight + 1;
    return ny;
  }

  /** 보스 체력바 (화면 안에 보스가 있으면) */
  private drawBossHud(g: Phaser.GameObjects.Graphics): void {
    const boss = this.bossFrame.visible ? this.world.enemies.find((e) => e.alive && e.kind === 'boss') : undefined;
    if (boss) this.drawBossBar(g, boss);
  }

  private updateHud(): void {
    const { world, controller } = this;
    const cfg = sandboxConfig;
    const on = (b: boolean) => (b ? '켜짐' : '꺼짐');
    const measured = world.measuredDps();
    const theory = controller.theoreticalDps(world);
    const modeKeys = cfg.controls.modeKeys.map((k) => KEY_LABELS[k] ?? k).join('/');
    // 보스+군집 배치는 이론 비교 대신 보스와 잡몹에게 들어간 피해를 따로
    const compare =
      world.mode.theory === false
        ? `보스 ${this.num(world.measuredDps('boss'))} / 잡몹 ${this.num(world.measuredDps('others'))}`
        : `이론 ${theory ? this.num(theory) : '-'}${theory ? `  ${((measured / theory) * 100).toFixed(0)}%` : ''}`;
    // 배치 이름, 토글, 측정을 줄마다 나눔 (긴 배치 이름이 가운데 보스 체력바와 겹치지 않게)
    const ex = this.expedition;
    const exit = this.meta ? `로그아웃 화면 [${KEY_LABELS[cfg.controls.exitToHub]}]  ` : '';
    this.keysText.setVisible(!!ex);
    this.info.setVisible(!ex);
    if (ex) {
      // 출정: 출정 카드·깊이·구매 카드·배너·창은 HUD 모듈이 그림. 왼쪽 아래에는 실시간 DPS와 조작 안내만
      const meta = this.meta!;
      const ctl = cfg.controls;
      // 연타 가속 (한 번이라도 쌓인 스킬만): 지금 가속 수와 시전 속도 배율
      const haste = world.hasteStacks(ex.state.skillId);
      const hasteText = haste.max > 0 ? `    연타 가속 ${haste.stacks}/${haste.max} · 속도 ×${world.castHaste(ex.state.skillId).toFixed(2)}` : '';
      // 자동 조종·배속은 HUD의 타임 플럭스 판이 그림
      const pg = this.program;
      const pgLeft = pg ? pg.cooldownLeft(world) : 0;
      const pgText = pg ? `    [${this.keyLabel(ctl.program)}] ${pg.def.name} ${pg.anchor ? `· 다시 눌러 귀환 ${Math.max(0, pg.anchor.until - world.time).toFixed(0)}초` : pgLeft > 0 ? `${Math.ceil(pgLeft)}초` : '준비'}` : '';
      this.keysText.setText(`DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}${hasteText}${pgText}    [${this.keyLabel(ctl.dodge)}] 구르기    [${this.keyLabel(ctl.exitToHub)}] 메뉴 · 로그아웃`);
      const auto = meta.file.automation.find((a) => a.id === 'auto_buy');
      this.hud?.update({
        ex,
        bestDepth: skillProgress(meta.state, ex.state.skillId).bestDepth,
        soulMult: kernelSoulMult(meta.file, meta.state.kernel),
        autoBuy: !meta.state.automation.includes('auto_buy') ? 'locked' : automationActive(meta.state, 'auto_buy') ? 'on' : 'off',
        autoBuyDepth: auto?.depth ?? 0,
        flux: {
          allowed: !this.spot && fluxAllowed(ex.state.depth, fluxDepth(meta.file, meta.state, ex.state.skillId), !!meta.challenge),
          on: this.fluxOn,
          pilotOk: !!this.spot?.pilotOk,
          auto: this.autoMove,
          speeds: meta.file.flux.speeds,
          index: this.fluxIndex,
          speedNow: this.fluxSpeedNow,
          bank: meta.flux.bank,
          cap: meta.file.flux.capSeconds,
          keys: { toggle: this.keyLabel(ctl.fluxToggle), speed: this.keyLabel(ctl.fluxSpeed), auto: this.keyLabel(ctl.autoMove) },
        },
        keys: {
          buy: ctl.buyKeys.map((k) => this.keyLabel(k)),
          buyMax: this.keyLabel(ctl.buyMaxModifier),
          autoBuy: this.keyLabel(ctl.toggleAutoBuy),
          retry: this.keyLabel(ctl.retryRun),
          exit: this.keyLabel(ctl.exitToHub),
          dodge: this.keyLabel(ctl.dodge),
        },
        now: this.game.loop.time,
      });
    } else if (this.fusionLab && this.meta) {
      // 융합 체험: 주력 × 상대, 혼종 설명, 버전과 혼종 몫, 조작
      const lab = this.fusionLab;
      const file = this.meta.file;
      const main = this.meta.state.current;
      const partner = lab.partners[lab.index]!;
      const h = file.fusion.hybrids[partner]!;
      const side = h.side === 'sweep' ? '무리 강세' : h.side === 'duel' ? '방화벽 강세' : '균형';
      const form = world.mode.scenario === 'single' ? '결투 형태' : '소탕 형태';
      // 실측 혼종 몫 = 혼종 피해 ÷ 나머지 피해 (데이터의 혼종 몫과 같은 기준)
      const real = lab.total > lab.fused ? Math.round((lab.fused / (lab.total - lab.fused)) * 100) : 0;
      const { on: dOn, off: dOff } = lab.dps;
      const versus = dOn !== undefined && dOff !== undefined && dOff > 0 ? `  켜짐 ${this.num(dOn)} vs 꺼짐 ${this.num(dOff)} (${dOn >= dOff ? '+' : ''}${Math.round((dOn / dOff - 1) * 100)}%)` : '';
      this.info.setText([
        `융합 체험 · ${this.skillName(main)} × ${this.skillName(partner)} — ${lab.on ? `${h.name} (${side})` : '융합 꺼짐 (비교용)'}`,
        h.desc,
        `펌웨어 v${lab.version} · 혼종 몫 ${Math.round(fusionShare(file, lab.version) * 100)}% (실측 ${real}%) · 맞히는 적 ${h.targets + file.fusion.targetsPerVersion * (lab.version - 1)}`,
        `[${cfg.controls.fusionNext}] 상대 (${lab.index + 1}/${lab.partners.length})  [${cfg.controls.fusionVersion}] 버전  [${cfg.controls.fusionToggle}] 융합 ${lab.on ? '켜짐' : '꺼짐'}  ·  ${world.mode.name} [${modeKeys}] = ${form}`,
        `실시간 DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}  ${cfg.dpsWindow}초 평균 ${this.num(measured)}${versus}  ·  ${exit}`,
      ]);
    } else
      this.info.setText([
        `${this.meta ? '훈련장 · ' : ''}${world.mode.name} [${modeKeys}]`,
        `자동 시전 ${on(this.autoRotation)}  ·  자동 이동 ${on(this.autoMove)}  ·  적 이동 ${on(world.enemyMovement)}  ·  적 공격 ${on(world.threats)}`,
        `실시간 DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}  ${cfg.dpsWindow}초 평균 ${this.num(measured)} (${world.meterSpan().toFixed(0)}초)`,
        `${compare}  ·  [${KEY_LABELS[cfg.controls.exitToHub]}] 메뉴 · 옵션`,
      ]);

    // 정보 글 줄바꿈: 보스 체력바가 없으면 화면 폭까지 (훈련장·융합 체험 안내가 좁게 꺾이지 않게)
    if (!ex) this.info.setWordWrapWidth(this.bossFrame.visible ? this.infoWrap : V.view.width - this.info.x * 2, true);
    // 슬롯: 준비 / 시전 중 / 쿨타임 (어두운 덮개가 남은 비율만큼)
    const g = this.hudG;
    g.clear();
    // 체력바 (적 공격이 켜져 있을 때): 스킬 슬롯 위 가운데
    const p = world.player;
    this.moveCdText.setVisible(false);
    this.playerHpText.setVisible(false);
    if (world.threats || p.dead) {
      const tv = V.threat;
      const slotTop = V.view.height - V.hud.bottomMargin - manifest.ui_slot_ready!.frameHeight;
      const bx = V.view.width / 2 - tv.hpBarWidth / 2;
      const by = slotTop - tv.hpBarGap - tv.hpBarHeight;
      g.fillStyle(hex(tv.hpBackColor), 1).fillRect(bx, by, tv.hpBarWidth, tv.hpBarHeight);
      g.fillStyle(hex(tv.hpColor), 1).fillRect(bx, by, tv.hpBarWidth * (p.hp / p.maxHp), tv.hpBarHeight);
      g.lineStyle(1, 0x05060c, 0.9).strokeRect(bx - 0.5, by - 0.5, tv.hpBarWidth + 1, tv.hpBarHeight + 1);
      this.playerHpText.setText(`HP ${Math.max(0, Math.ceil(p.hp))} / ${Math.round(p.maxHp)}`).setPosition(V.view.width / 2, by + tv.hpBarHeight / 2).setVisible(true);
      // 구르기 준비: 체력바 아래 가는 선 (차오르면 준비)
      const ready = Math.min(1, 1 - Math.max(0, p.dodgeReadyAt - world.time) / sandboxConfig.threat.dodge.cooldown);
      g.fillStyle(0xffffff, ready >= 1 ? 0.8 : 0.35).fillRect(bx, by + tv.hpBarHeight + 1, tv.hpBarWidth * ready, 1);
      // 구르기·기상기 쿨타임 (체력바 바로 위 가운데), 쓰러져 있으면 기상 안내
      const dodgeLeft = Math.max(0, p.dodgeReadyAt - world.time);
      const wakeLeft = Math.max(0, p.wakeReadyAt - world.time);
      const parts: string[] = [];
      if (world.isDown()) parts.push(wakeLeft > 0 ? `쓰러짐 · 기상기 ${wakeLeft.toFixed(1)}초` : `쓰러짐 · [${KEY_LABELS[sandboxConfig.controls.dodge] ?? sandboxConfig.controls.dodge}] 기상`);
      else {
        if (dodgeLeft > 0) parts.push(`구르기 ${dodgeLeft.toFixed(1)}`);
        if (wakeLeft > 0) parts.push(`기상기 ${wakeLeft.toFixed(1)}`);
      }
      this.moveCdText.setText(parts.join('   ·   ')).setPosition(V.view.width / 2, by - 2).setVisible(parts.length > 0).setColor(world.isDown() ? '#ffd24a' : '#c8d0ea');
    }
    this.drawBossHud(g);
    const last = controller.lastCast;
    const main = this.mainSkillId();
    this.slotFrameG.clear();
    const cu = V.crispUi;
    const slotFrame = (s: SlotView, color: string, alpha = 1) => {
      const fw = s.frame.width;
      const fh = s.frame.height;
      this.slotFrameG.fillStyle(hex(cu.slotFill), 0.88).fillRoundedRect(s.frame.x - fw / 2, s.frame.y - fh / 2, fw, fh, cu.slotRadius);
      this.slotFrameG.lineStyle(1, hex(color), alpha).strokeRoundedRect(s.frame.x - fw / 2 + 0.5, s.frame.y - fh / 2 + 0.5, fw - 1, fh - 1, cu.slotRadius);
    };
    const ms = V.hud.mainSkill;
    const ult = controller.evaluation?.ultimate;
    for (const s of this.slots) {
      if (s.hidden) continue;
      if (s.ultimate) {
        // 궁극기: 같은 방향의 무기와 보조무기를 끼면 그 방향 궁극기, 아니면 기본 궁극기
        const left = controller.ultimateCooldownLeft(world);
        const ultIcon = ult ? V.ultimateIcons[ult.def.id] : undefined;
        if (ultIcon) s.icon?.setTexture(ultIcon);
        // 보스 단계 전환 중에는 쓸 수 없음 (쿨타임처럼 어둡게)
        const blocked = controller.ultimateBlocked(world);
        s.icon?.setVisible(!!ultIcon).setAlpha(left > 0 || blocked ? 0.45 : 1);
        s.label.setText(ult && !ultIcon ? `${s.key} ${ult.def.name.slice(0, 2)}` : s.key);
        slotFrame(s, !ult || left > 0 || blocked ? cu.slotCooldown : cu.slotActive, ult ? 1 : 0.5);
        if (ult && left > 0) {
          const w = s.frame.width - 6;
          const h = (s.frame.height - 6) * Math.min(1, left / sandboxConfig_ultimateCooldown(this.gameData));
          g.fillStyle(0x05060c, 0.6);
          g.fillRect(s.frame.x - w / 2, s.frame.y + (s.frame.height - 6) / 2 - h, w, h);
        }
        s.cooldownText.setText(ult && left > 0 ? left.toFixed(left < 10 ? 1 : 0) : '');
        continue;
      }
      // 주력 스킬: 키 글자색, 테두리, 슬롯 아래 막대
      const isMain = s.skillId !== undefined && s.skillId === main;
      s.label.setColor(isMain ? ms.color : DEFAULT_TEXT_COLOR);
      if (isMain) {
        const fw = s.frame.width;
        const fh = s.frame.height;
        g.lineStyle(1, hex(ms.color), 1);
        g.strokeRect(s.frame.x - fw / 2 + 0.5, s.frame.y - fh / 2 + 0.5, fw - 1, fh - 1);
        g.fillStyle(hex(ms.color), 1);
        g.fillRect(s.frame.x - fw / 2, s.frame.y + fh / 2 + ms.barGap, fw, ms.barHeight);
        // 처치 초기화: 쿨타임이 돌아온 순간 슬롯이 하얗게 번쩍임 (옅어지며 사라짐)
        const since = (world.time - controller.killResetAt) * 1000;
        if (since >= 0 && since < V.expedition.killResetFlashMs) {
          g.fillStyle(0xffffff, 0.7 * (1 - since / V.expedition.killResetFlashMs));
          g.fillRect(s.frame.x - fw / 2, s.frame.y - fh / 2, fw, fh);
        }
      }
      if (!s.skillId) {
        slotFrame(s, cu.slotEmpty, 0.5);
        continue;
      }
      const usable = !!controller.evaluation?.skills.some((x) => x.skillId === s.skillId);
      s.icon?.setVisible(usable);
      s.label.setVisible(usable);
      s.cooldownText.setVisible(usable);
      if (!usable) continue;
      const left = controller.cooldownLeft(world, s.skillId);
      const total = controller.evaluation?.skills.find((x) => x.skillId === s.skillId)?.stats.cooldown ?? 0;
      const casting = last && last.skillId === s.skillId && world.time < last.at + last.castTime;
      slotFrame(s, casting ? cu.slotActive : left > 0 ? cu.slotCooldown : cu.slotReady);
      // 장착한 무기가 이 스킬의 a/b 방향이면 그 아이콘
      const variant = skillIcon(V, s.skillId, controller.evaluation?.weapon);
      if (variant && s.icon?.texture.key !== variant) s.icon?.setTexture(variant);
      s.icon?.setAlpha(left > 0 ? 0.45 : 1);
      if (left > 0 && total > 0) {
        const w = s.frame.width - 6;
        const h = (s.frame.height - 6) * Math.min(1, left / total);
        g.fillStyle(0x05060c, 0.6);
        g.fillRect(s.frame.x - w / 2, s.frame.y + (s.frame.height - 6) / 2 - h, w, h);
      }
      s.cooldownText.setText(left > 0 ? left.toFixed(left < 10 ? 1 : 0) : '');
    }
  }

  /**
   * 스킬 슬롯 자리. 훈련장은 키 순서대로 한 줄 전부(키 글자), 출정은 쓰는 슬롯(주력 → 채움 스킬 → 궁극기)만 가운데에 붙여서.
   * 출정의 스킬은 자동 시전이라 키 글자 대신 '자동'(2026-12-07 UI 개편: 빈 칸 사이가 벌어지고 누르지 않는 키가 보였음)
   */
  private layoutSlots(): void {
    if (this.slots.length === 0) return;
    const ex = this.expedition;
    const ev = this.controller.evaluation;
    const main = ev?.mainSkillId;
    for (const s of this.slots) {
      const used = !ex || s.ultimate || (!!s.skillId && !!ev?.skills.some((x) => x.skillId === s.skillId));
      s.hidden = !used;
    }
    const shown = this.slots.filter((s) => !s.hidden);
    const order = (s: SlotView) => (!ex ? 0 : s.skillId === main ? 0 : s.ultimate ? 2 : 1);
    const list = ex ? [...shown].sort((a, b) => order(a) - order(b)) : this.slots;
    const w = this.slots[0]!.frame.width;
    const gap = V.hud.slotGap;
    const left = V.view.width / 2 - (list.length * w + (list.length - 1) * gap) / 2;
    list.forEach((s, i) => {
      const x = ex ? left + i * (w + gap) + w / 2 : s.home.x;
      const y = s.home.y;
      s.frame.setPosition(x, y);
      s.icon?.setPosition(x, y);
      s.label.setPosition(x - w / 2 + 2, y - s.frame.height / 2 + 1).setText(ex && !s.ultimate ? '자동' : s.keyText);
      s.cooldownText.setPosition(x, y + 2);
    });
    for (const s of this.slots) {
      if (!s.hidden) continue;
      s.icon?.setVisible(false);
      s.label.setVisible(false);
      s.cooldownText.setVisible(false);
    }
  }

  /** 주력 스킬 (출정의 주력, 훈련장은 디버그 패널 세팅의 주력) */
  private mainSkillId(): string | undefined {
    return this.controller.evaluation?.mainSkillId;
  }
}
