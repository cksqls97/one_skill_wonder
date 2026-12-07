import { applyAppearance, loadAppearance } from '../appearance';
import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import { dungeonScenario, masteryMet, masteryReward, stageAffinity, type Drop, type DungeonsFile } from '../../core/loot/dungeons';
import { appendRunLog } from '../../core/progress/runLog';
import { boostedTargetItems, difficultyUnlocked, equippedSetup, grantItem, recordClear, recordTargetRun, targetItems, targetPityScale, type GrantResult, type ProgressState } from '../../core/progress/progress';
import { evaluate } from '../../core/combat/evaluate';
import { itemFocusLabel } from '../../core/items/labels';
import { breakthroughLevel, equip } from '../../core/items/loadout';
import type { ProgressStore } from '../progressStore';
import { enemyTypes, sandboxConfig } from '../sim/config';
import { DungeonRun, type RunEvent } from '../sim/dungeonRun';
import { awakeningGains, formatTime, gradedName, gradeInfo, hexColor } from './farmUi';
import { cutRect, drawItemCell } from './itemCell';
import { pickTargets } from '../sim/cast';
import { SkillController, type AimAssistTarget } from '../sim/controller';
import { combatMovementInput, dodgeThreatInput } from '../sim/movement';
import { World, type AttackImpact, type EnemyFxEvent, type SimEnemy, type Visual } from '../sim/world';
import { DAMAGE_FORMATS, densityOf, directionOf, formatDamage, enemySheet, fxFor, manifest, playerSheet, skillIcon, visualsConfig as V, type CastFxDef, type DamageFormat, type DropTier, type FxDef } from './visuals';

/**
 * 탑다운 전투 샌드박스 (화면 담당).
 * 전투 판정은 sim/의 World가 하고, 이 씬은 입력을 넘기고 상태를 그리기만 합니다.
 * 스킬 최종 수치는 장비가 바뀔 때 applyEvaluation으로만 받습니다.
 * 그림은 data/visuals.json 설정과 public/assets/sprites(tools/art/process.mjs가 만든 시트)를 씁니다.
 */

/** 물결 화살표: 화면 가장자리에서 떨어진 거리, 크기(기준 화면 px), 깜빡임 간격(ms) */
const SURGE_ARROW_MARGIN = 14;
const SURGE_ARROW_SIZE = 10;
/** 물결 화살표 깜빡임 반주기(ms): 눈 피로 기준 초당 2번 (data/visuals.json eyeComfort.blinkHz와 같게) */
const SURGE_ARROW_BLINK_MS = 250;

const MAX_DAMAGE_TEXTS = 40;
/** 한 번 재생하는 연출이 사라지기 시작하는 진행도 */
const FADE_FROM = 0.7;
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
/** 소탕전 위 가운데: 남은 시간 글(y·크기), 처치 막대(y·높이·폭), 상자 구간 표시 크기. 그 아래로 안내 배너 */
const RUN_WIDGET = { timerY: 2, timerSize: 16, barY: 25, barH: 5, barW: 180, chest: 4, bannerY: 46 };
/** 드랍 알림: 오른쪽 위에서 아래로, 칸 크기·줄 간격, 최대 줄 수, 보이는 시간(ms)·사라지는 시간(ms) */
const FEED = { top: 4, cell: 16, step: 19, max: 6, lifeMs: 6000, fadeMs: 600, width: 170 };
/** 결과 화면 판 폭·최대 높이(내용에 맞춰 줄어듦)와 장비 칸 */
const RESULT = { w: 380, h: 260, cell: 30, cols: 9, gap: 8 };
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
/** 결과 화면 버튼 (다시 도전·다음 단계·정비소로) 크기와 간격 */
const RESULT_BUTTON = { w: 100, h: 18, gap: 8 };
/** 보상 카드를 뒤집었을 때 카드 안 장비 칸 크기 */
const CARD_ICON = 34;

const DEFAULT_TEXT_COLOR = '#e8ecf4';
/** 궁극기 쿨타임 (data/ultimates.json) */
const sandboxConfig_ultimateCooldown = (data: GameData) => data.raw.ultimates.cooldown;
/** HUD에 보이는 키 이름 (Phaser 키 코드 → 화면 표시) */
const KEY_LABELS: Record<string, string> = { ONE: '1', TWO: '2', THREE: '3', SPACE: 'Space', ENTER: 'Enter' };
const hex = (color: string) => parseInt(color.slice(1), 16);
/** 피해 숫자 단위 선택을 브라우저에 저장하는 키 */
const NUMBER_FORMAT_STORAGE = 'projectone.damageFormat';
const FX_OPACITY_STORAGE = 'projectone.fxOpacity';

/** 시드 고정 난수 (바닥 무늬가 매번 같게) */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** 시전 합계 (DungeonScene.damageTotals) */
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
  /** 마지막으로 번쩍·멈춘 시각(ms) (연사할 때 계속 하얗게 보이지 않게) */
  flashAt?: number;
  /** 피격 흰빛 덮개 (적 그림과 같은 프레임을 흰색으로) */
  flash?: Phaser.GameObjects.Sprite;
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
}

export class DungeonScene extends Phaser.Scene {
  private readonly controller: SkillController;
  private world!: World;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private autoRotation = false;
  /** 자동 이동: 방향키를 누르지 않는 동안 이동하며 싸우는 움직임(combatMovement)을 흉내 */
  private autoMove = false;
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
  /** 적마다 마지막으로 맞은 월드 시각 (회전 베기 중 바라볼 방향) */
  private recentHits = new Map<number, number>();
  /** 다음 잔상을 남길 월드 시각 */
  private ghostNext = 0;
  /** 궁극기 버프 연격 수 표시와 마지막으로 표시한 수 */
  private buffText!: Phaser.GameObjects.Text;
  private buffShown = -1;
  private enemies = new Map<number, EnemyView>();
  /** 도형 이펙트, 그림자, 체력바 채움 */
  private shadowG!: Phaser.GameObjects.Graphics;
  /** 피해 숫자 단위 (저장된 선택, 없으면 data/visuals.json damageNumbers.format) */
  private numberFormat: DamageFormat = (() => {
    try {
      const saved = localStorage.getItem(NUMBER_FORMAT_STORAGE);
      if (DAMAGE_FORMATS.includes(saved as DamageFormat)) return saved as DamageFormat;
    } catch {
      // 저장소를 못 쓰면 기본값
    }
    return V.damageNumbers.format;
  })();
  /** 이펙트 투명도 옵션 (저장된 선택, 없으면 data/visuals.json fxOpacity.levels의 첫 값) */
  private fxOpacity: number = (() => {
    try {
      const saved = Number(localStorage.getItem(FX_OPACITY_STORAGE));
      if (V.fxOpacity.levels.includes(saved)) return saved;
    } catch {
      // 저장소를 못 쓰면 기본값
    }
    return V.fxOpacity.levels[0]!;
  })();
  /** 피해·DPS 숫자를 지금 단위로 */
  private num(n: number): string {
    return formatDamage(n, this.numberFormat);
  }
  /** 피해 숫자 전용 카메라와, 지금 만드는 글이 피해 숫자인지 (그 카메라에만 보이게) */
  private textCam!: Phaser.Cameras.Scene2D.Camera;
  private addingDamageText = false;
  /** 이 시각까지 카메라를 돌진용으로 느리게 따라감 */
  private dashCamUntil = 0;
  /** 카메라가 따라가는 지점 (캐릭터, 보스를 조준하면 캐릭터와 보스 사이)과 조준한 보스 */
  private readonly camAnchor = { x: 0, y: 0 };
  private camFocus: SimEnemy | undefined;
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

  /** 던전 한 판 (없으면 훈련장 = 전투 샌드박스) */
  private run: DungeonRun | null = null;
  /** 이번 판에 받은 드랍 (완료 화면 목록) */
  private runDrops: GrantResult[] = [];
  /** 이번 판 드랍·보상 카드로 오른 세트 각성 (결과 화면) */
  private runAwakenings: { text: string; color: string }[] = [];
  /** 이번 판을 시작할 때 보정받을 목표 장비가 있었음 (끝나면 불운 보정 판 수를 셈) */
  private runTargetPity = false;
  /** 이번 판에 받은 숙련 보상 조각 (0 = 없음, 결과 화면) */
  private runMastery = 0;
  /** 플레이 기록: 이번 판의 궁극기 제외 피해 합, 시작할 때 조각 */
  private runDamage = 0;
  private runStartShards = 0;
  /** 이번 판 소탕전 상자 조각 (역할 분담) */
  private runChestShards = 0;
  /** 한 판이 끝났을 때의 결과 (완료 화면을 띄운 동안) */
  private runFinish: { cleared: boolean; time: number; kills: number; dead?: boolean; timeout?: boolean } | null = null;
  /** 안내 글(입장, 보스 단계, 새 세트 효과)이 사라지는 실제 시각(ms) */
  private bannerUntil = 0;
  private runText!: Phaser.GameObjects.Text;
  private resultText!: Phaser.GameObjects.Text;
  /** 던전: 오른쪽 아래 조작 안내, 소탕전 위 가운데 남은 시간·처치 막대 */
  private keysText!: Phaser.GameObjects.Text;
  private runG!: Phaser.GameObjects.Graphics;
  private timerText!: Phaser.GameObjects.Text;
  private killText!: Phaser.GameObjects.Text;
  /** 드랍 알림 (오른쪽 위, 아이콘 + 이름, 잠시 뒤 사라짐) */
  private feed: { objs: Phaser.GameObjects.GameObject[]; born: number }[] = [];
  /** 결과 화면 (판이 끝나면 한 번 만듦) */
  private resultObjs: Phaser.GameObjects.GameObject[] = [];
  /** 보상 카드를 뒤집었을 때 카드 안 장비 칸 */
  private cardIcons: Phaser.GameObjects.GameObject[] = [];
  /** 떠오르는 드랍 이름과 빛기둥 (월드 좌표) */
  private dropTexts: { text: Phaser.GameObjects.Text; x: number; y: number; start: number; tier: DropTier; color?: string }[] = [];
  /** 빛기둥 그리기 (월드) */
  private beamG!: Phaser.GameObjects.Graphics;
  /** 적 공격 예고 (바닥) */
  private telegraphG!: Phaser.GameObjects.Graphics;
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
  private attackImpacts: { impact: AttackImpact; start: number }[] = [];
  /** 개별 피해 숫자 초당 상한용 남은 몫과 마지막 계산 시각(ms) */
  private numberTokens = 0;
  private numberTokensAt = 0;
  /** 타격 이펙트 (공격 방향 불꽃 + 작은 충격파) */
  private hitFx: { x: number; y: number; angle: number; scale: number; start: number }[] = [];
  /** 적 이펙트 (순간이동·지원·소환) */
  private enemyFx: (EnemyFxEvent & { start: number })[] = [];
  /** 흡혈 회복 숫자: 모은 회복량, 마지막으로 띄운 시각(ms) */
  private healAccum = 0;
  private healShownAt = 0;
  /** 던전 기믹 (월드): 보호막 원, 송신기·드론 연결선 */
  private gimmickG!: Phaser.GameObjects.Graphics;
  /** 몰려오는 물결이 들어오는 방향 (화면 가장자리 화살표, until은 게임 루프 시각 ms) */
  private surgeArrow: { angle: number; until: number } | null = null;
  /** 플레이어가 맞은 피해 숫자 (떠오르며 사라짐) */
  private hurtTexts: { text: Phaser.GameObjects.Text; x: number; y: number; start: number }[] = [];
  /** 적 공격 동작을 시작한 예고 (같은 예고에 한 번만 재생) */
  private attackAnimFor = new Map<number, number>();
  /** 결투 보상 카드 (HUD). items가 있으면 고르는 중, picked는 고른 카드 */
  private cards: { items: Drop[]; picked: number | null; doneAt: number } | null = null;
  private cardViews: { box: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text }[] = [];
  private cardTitle!: Phaser.GameObjects.Text;
  /** 같은 자리에 여러 개가 나오면 차례로 띄우는 다음 시각(ms) */
  private dropNextAt = 0;

  /** farm: 파밍 저장과 던전 데이터 (있으면 정비소에서 시작하고 던전·훈련장을 오감) */
  constructor(
    private readonly gameData: GameData,
    private readonly farm?: { store: ProgressStore; dungeons: DungeonsFile },
  ) {
    super('DungeonScene');
    this.controller = new SkillController(gameData);
    this.maxSkillRange = Math.max(...[...gameData.skills.values()].map((s) => s.range));
  }

  /** 디버그 패널에서 장비가 바뀔 때 호출 */
  /** 디버그 패널: 스킬·궁극기 쿨타임 초기화 */
  resetCooldowns(): void {
    this.controller.resetCooldowns();
  }

  applyEvaluation(ev: Evaluation): void {
    this.controller.setEvaluation(ev);
    this.updateBreakthroughFx(ev);
    // 생존 모듈 (다음 판부터 체력에 반영)
    this.world?.setPlayerUtility(ev.character.utility);
    this.world?.setLifestealReference(ev.combatPower);
    // 이전 장비로 잰 피해가 섞이지 않도록 측정 초기화 (씬 생성 전이면 world가 아직 없음)
    this.world?.resetMeter();
  }

  preload(): void {
    for (const [key, s] of Object.entries(manifest)) {
      this.load.spritesheet(key, `assets/sprites/${s.file}`, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
    }
  }

  /**
   * 화면 확대 배율 (게임 좌표 1칸 = 캔버스 몇 픽셀). 캔버스는 화면에 들어가는 가장 큰 크기를 모니터 실제 픽셀로 만든 것(main.ts)이고
   * 카메라가 이 배율(소수 가능)로 확대합니다. 글자는 캔버스 해상도 그대로 그려져 깨지지 않습니다.
   */
  private get pixelZoom(): number {
    return this.scale.height / V.view.height;
  }

  /** 글자를 확대 배율만큼 높은 해상도로 그려 캔버스 픽셀과 1:1로 맞춤 */
  private textStyle(size: number, color = DEFAULT_TEXT_COLOR): Phaser.Types.GameObjects.Text.TextStyle {
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, stroke: '#0b0d14', strokeThickness: 2, resolution: this.pixelZoom };
  }

  /** 캔버스 크기가 바뀌면 두 카메라의 배율과 글자 해상도를 다시 맞춤 */
  private applyZoom(): void {
    const z = this.pixelZoom;
    const { width, height } = this.scale;
    this.cameras.main.setSize(width, height).setZoom(z);
    this.uiCam.setSize(width, height).setZoom(z).centerOn(V.view.width / 2, V.view.height / 2);
    this.textCam.setSize(width, height).setZoom(z);
    for (const obj of this.children.list) if (obj instanceof Phaser.GameObjects.Text) obj.setResolution(z);
  }

  create(): void {
    const cfg = sandboxConfig;
    this.world = new World(cfg, cfg.modes[0]!.id);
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
    this.createFloor();
    this.createEnvironment();

    this.shadowG = this.add.graphics().setDepth(DEPTH.shadow);
    this.telegraphG = this.add.graphics().setDepth(DEPTH.groundFx);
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

    const ctl = cfg.controls;
    const keyNames = new Set([...Object.values(ctl.move), ...ctl.slotKeys, ctl.autoRotation, ctl.autoMove, ctl.toggleEnemyMovement, ctl.resetMeter, ctl.toggleNumberFormat, ctl.toggleFxOpacity, ctl.togglePanel, ctl.exitToHub, ctl.retryRun, ctl.dodge, ctl.toggleThreat, ...ctl.modeKeys]);
    // 키를 붙잡아(capture) 화살표로 페이지가 스크롤되지 않게 함
    this.keys = this.input.keyboard!.addKeys([...keyNames].join(','), true) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.mouse?.disableContextMenu();

    // 파밍: 정비소에서 시작 (이 씬은 잠들었다가 던전·훈련장에 들어갈 때 깸)
    if (this.farm) {
      this.scene.launch('HubScene');
      this.scene.sleep();
    }
  }

  /** 정비소에서 던전 입장: 플레이어를 가운데로, 쿨타임 초기화, 첫 웨이브 */
  startRun(dungeonId: string, difficultyId: string): void {
    const f = this.farm!.dungeons;
    const dungeon = f.dungeons.find((d) => d.id === dungeonId)!;
    const difficulty = f.difficulties.find((d) => d.id === difficultyId)!;
    const store = this.farm!.store;
    store.lastRun = { dungeonId, difficultyId };
    // 목표 드랍 보정: 뽑을 때마다 지금 빠졌거나 이 단계에서 오를 수 있는 목표 장비를 다시 봄
    // 배율 = 기본 × 불운 보정(목표 장비가 안 오른 판 수, 판을 시작할 때 정함)
    const boost = targetPityScale(f, store.state);
    const runFile = boost === 1 ? f : { ...f, loot: { ...f.loot, targetBoost: f.loot.targetBoost * boost } };
    this.runTargetPity = boostedTargetItems(this.gameData, store.state, difficulty).length > 0;
    this.run = new DungeonRun(this.gameData, runFile, dungeon, difficulty, Math.random, () => new Set(boostedTargetItems(this.gameData, store.state, difficulty)));
    this.runDrops = [];
    this.runAwakenings = [];
    this.runDamage = 0;
    this.runMastery = 0;
    this.runStartShards = store.state.shards;
    this.runChestShards = 0;
    this.runFinish = null;
    this.enterArena();
    this.handleRunEvents(this.run.start(this.world));
    // 입장 안내 (+ 정비소에서 새로 켜진 세트 효과)
    const intro = dungeon.kind === 'sweep' ? `소탕전 ${dungeon.sweep.duration}초 · 많이 벨수록 상자가 커짐` : `결투 · ${this.run.boss().name}`;
    const news = store.takeHighlights();
    const gimmicks = this.run.gimmicks.map((g) => g.name);
    this.surgeArrow = null;
    const aff = stageAffinity(f, dungeon, difficulty);
    const skillNames = (ids: string[]) => ids.map((id) => this.gameData.skills.get(id)?.name ?? id).join('·');
    const affLine = aff.weak.length || aff.resist.length ? [`약점 ▲ ${skillNames(aff.weak)}  ·  저항 ▼ ${skillNames(aff.resist)}`] : [];
    this.showBanner([`${difficulty.name} · ${intro}`, ...affLine, ...(gimmicks.length ? [`기믹: ${gimmicks.join(', ')}`] : []), ...(news.length ? [`새 세트 효과: ${news.join(', ')}`] : [])]);
  }

  /**
   * 화면 위 가운데 안내 글 (bannerDuration초). 시각은 게임 루프 시간으로: 이 씬이 잠들어 있던 동안 씬 시계가 멈춰 있어,
   * 정비소에서 막 깨어난 입장 순간에는 this.time.now가 옛 값이라 안내가 바로 사라지기 때문
   */
  private showBanner(lines: string[]): void {
    // 소탕전은 위 가운데 시간·처치 막대 아래로
    const sweep = this.run?.dungeon.kind === 'sweep';
    this.runText.setY(sweep ? RUN_WIDGET.bannerY : V.hud.bossBarTop + manifest.ui_bar_frame!.frameHeight + V.hud.fontSize * 2 + 4);
    this.runText.setText(lines);
    this.bannerUntil = this.game.loop.time + V.run.bannerDuration * 1000;
  }

  /** 정비소에서 훈련장 입장: 지금까지의 전투 샌드박스 (적이 다시 살아남, 1/2/3 배치) */
  startTraining(): void {
    this.run = null;
    this.runFinish = null;
    this.enterArena();
    this.world.respawnEnabled = true;
    this.world.threats = false;
    this.world.skillAffinity = {};
    this.world.enemyDamageScale = 1;
    this.world.resetPlayerHealth();
    this.world.setMode(sandboxConfig.modes[0]!.id);
  }

  /** 던전·훈련장 공통 입장 준비 */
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
    this.clearEnemies();
    this.resultText.setVisible(false);
    this.clearResult();
    this.clearFeed();
    for (const d of this.dropTexts) d.text.destroy();
    this.dropTexts = [];
    this.beamG.clear();
    this.hideCards();
    this.bannerUntil = 0;
    // 정비소에 있는 동안 눌린 키가 입장하자마자 쓰이지 않게
    this.input.keyboard?.resetKeys();
  }

  /** 정비소로 돌아감 (던전 중간이어도 받은 드랍은 이미 저장됨) */
  private exitToHub(): void {
    this.run = null;
    this.runFinish = null;
    this.hideCards();
    this.scene.wake('HubScene');
    this.scene.sleep();
  }

  /** 장착한 모듈의 유틸리티 능력치 (평가 전이면 0) */
  private utility(): Evaluation['character']['utility'] {
    return this.controller.evaluation?.character.utility ?? { maxHp: 0, damageTaken: 0, dodgeRecovery: 0, dodgeInvuln: 0, lifesteal: 0, shardGain: 0, targetDiscount: 0 };
  }

  /** 파밍 모듈의 조각 배율 */
  private shardScale(): number {
    return 1 + this.utility().shardGain;
  }

  /** 던전 진행 이벤트: 드랍은 바로 저장, 보스 단계 안내, 보상 카드, 완료 기록 */
  private handleRunEvents(events: RunEvent[]): void {
    const run = this.run!;
    const store = this.farm!.store;
    for (const ev of events) {
      if (ev.type === 'drop') {
        const target = targetItems(this.gameData, store.state).includes(ev.itemId);
        const before = store.state;
        const result = store.grant(ev.itemId, ev.grade, this.shardScale());
        this.runDrops.push(result);
        this.showDrop(result, ev.x, ev.y, target);
        this.showAwakenings(before, ev.x, ev.y);
      } else if (ev.type === 'shards') {
        const amount = Math.round(ev.amount * this.shardScale());
        store.addShards(amount);
        this.runChestShards += amount;
        this.showFloat(`상자 조각 +${amount}`, V.hub.colors.shards, ev.x, ev.y, 'shard');
        this.addFeed(`상자 조각 +${amount}`, V.hub.colors.shards, null, 0);
      } else if (ev.type === 'phase') {
        const boss = run.dungeon.kind === 'duel' ? run.boss().name : '';
        this.showBanner([`${boss} · ${ev.name}`]);
        this.cameras.main.shake(V.run.phaseShakeMs, V.run.phaseShake);
      } else if (ev.type === 'cards') {
        this.showCards(ev.items);
      } else if (ev.type === 'gimmick') {
        this.showBanner([ev.text]);
        const gm = V.run.gimmick;
        if (ev.kind === 'surge' || ev.kind === 'shieldFail') this.cameras.main.shake(gm.shakeMs, gm.shake);
        if (ev.kind === 'surge' && ev.angle !== undefined) this.surgeArrow = { angle: ev.angle, until: this.game.loop.time + gm.surgeArrowSeconds * 1000 };
      } else {
        if (ev.cleared) {
          // 단계 숙련: 이번 기록으로 처음 목표를 넘으면 조각 보상 (던전·단계마다 한 번)
          const f = this.farm!.dungeons;
          const before = masteryMet(f, run.dungeon, store.state.clears[run.dungeon.id]?.[run.difficulty.id]);
          store.set(recordClear(store.state, run.dungeon.id, run.difficulty.id, ev.time, run.dungeon.kind === 'sweep' ? ev.kills : undefined));
          if (!before && masteryMet(f, run.dungeon, store.state.clears[run.dungeon.id]?.[run.difficulty.id])) {
            const reward = masteryReward(f, run.difficulty);
            store.addShards(reward);
            this.runMastery = reward;
            this.showBanner([`${run.difficulty.name} 숙련 달성!  ◆${reward}`]);
            this.addFeed(`숙련 달성 · 조각 +${reward}`, V.hub.colors.shards, null, 0);
          }
        }
        // 목표 드랍 불운 보정: 목표 장비가 새로 나오거나 올랐으면 처음으로, 아니면 +1 (보정받을 장비가 없던 판은 세지 않음)
        const targets = targetItems(this.gameData, store.state);
        const targetGained = this.runDrops.some((d) => d.kind !== 'shards' && targets.includes(d.itemId));
        if (this.runTargetPity) store.set(recordTargetRun(store.state, targetGained));
        // 플레이 기록 (디버그 패널 요약)
        const theory = this.controller.evaluation?.scenarios.find((sc) => sc.scenario.id === dungeonScenario(run.dungeon))?.rotation.dps ?? 0;
        const p = this.world.player;
        store.set({
          ...store.state,
          runLog: appendRunLog(store.state.runLog, {
            at: Date.now(),
            dungeon: run.dungeon.id,
            stage: run.difficulty.id,
            setup: equippedSetup(this.gameData, store.state.loadout),
            result: ev.dead ? 'dead' : ev.timeout ? 'timeout' : ev.cleared ? 'clear' : 'fail',
            time: ev.time,
            kills: ev.kills,
            dpsRatio: theory > 0 && ev.time > 0 ? this.runDamage / ev.time / theory : 0,
            hpLeft: p.maxHp > 0 ? Math.max(0, p.hp) / p.maxHp : 0,
            news: this.runDrops.filter((d) => d.kind === 'new').length,
            upgrades: this.runDrops.filter((d) => d.kind === 'upgrade').length,
            dupes: this.runDrops.filter((d) => d.kind === 'shards').length,
            shards: Math.max(0, store.state.shards - this.runStartShards),
            targetGained,
            awakenings: this.runAwakenings.length,
          }),
        });
        this.runFinish = { cleared: ev.cleared, time: ev.time, kills: ev.kills, dead: ev.dead, timeout: ev.timeout };
      }
    }
  }

  /** 드랍 빛기둥 종류: 이미 가진 것(조각) / 새 단일 장비 / 새 세트 장비·무기류 (등급이 오른 것도 새 것처럼). 색은 장비 등급 */
  private dropTier(result: GrantResult): DropTier {
    if (result.kind === 'shards') return 'shard';
    const item = this.gameData.items.get(result.itemId);
    return item?.setId || item?.direction ? 'special' : 'single';
  }

  /**
   * 드랍 이름을 나온 자리에서 띄우고 빛기둥 (새 아이템·등급 오름은 장비 등급 색, 중복은 조각 색, 목표 세팅의 새 아이템은 "목표 획득!").
   * 등급이 오르면 "▲ 이름 희귀 → 영웅"
   */
  private showDrop(result: GrantResult, x: number, y: number, target = false): void {
    const name = gradedName(this.gameData, result.itemId, result.grade);
    const isTarget = target && result.kind === 'new';
    const label =
      result.kind === 'new'
        ? `${isTarget ? `${V.drops.targetLabel} ` : ''}★ ${name}`
        : result.kind === 'upgrade'
          ? `▲ ${this.gameData.items.get(result.itemId)?.name ?? result.itemId} ${gradeInfo(this.gameData, result.from).name} → ${gradeInfo(this.gameData, result.grade).name}`
          : `${name} → 조각 +${result.shards}`;
    const capNote = result.capped ? ` (짝 장비 등급 상한)` : '';
    const color = result.kind === 'shards' ? V.hub.colors.shards : gradeInfo(this.gameData, result.grade).color;
    this.showFloat(label + capNote, color, x, y, this.dropTier(result), isTarget, result.kind === 'shards' ? undefined : color);
    this.addFeed(label + capNote, color, result.itemId, result.grade);
    // 공명으로 함께 오른 짝 장비
    for (const l of result.resonance) {
      const nm = this.gameData.items.get(l.itemId)?.name ?? l.itemId;
      this.showFloat(`공명 ▲ ${nm} ${gradeInfo(this.gameData, l.from).name} → ${gradeInfo(this.gameData, l.to).name}`, gradeInfo(this.gameData, l.to).color, x, y, 'single', false, gradeInfo(this.gameData, l.to).color);
    }
  }

  /**
   * 드랍으로 장착 장비 등급이 올라 세트 각성이 오르면: 그 자리에 큰 글·빛기둥, 위 가운데 안내, 오른쪽 알림, 결과 화면 줄.
   * before = 드랍을 받기 전 저장 상태
   */
  private showAwakenings(before: ProgressState, x: number, y: number): void {
    const gains = awakeningGains(this.gameData, before, this.farm!.store.state);
    if (gains.length === 0) return;
    for (const g of gains) {
      this.showFloat(g.text, g.color, x, y, 'special', true, g.color);
      this.addFeed(g.text, g.color, null, 0);
      this.runAwakenings.push(g);
    }
    this.showBanner(gains.map((g) => g.text));
  }

  /** 떠오르는 글 + 빛기둥 하나 (드랍, 조각, 공명). beamColor가 없으면 빛기둥 기본 색 */
  private showFloat(label: string, color: string, x: number, y: number, tier: DropTier, big = false, beamColor?: string): void {
    this.addingDamageText = true;
    const text = this.add
      .text(x, y, label, { ...this.textStyle(V.drops.fontSize + (big ? 2 : 0), color), stroke: '#05060c', strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.text + 2)
      .setAlpha(0);
    this.addingDamageText = false;
    const start = Math.max(this.time.now, this.dropNextAt);
    this.dropNextAt = start + V.drops.stagger * 1000;
    this.dropTexts.push({ text, x, y, start, tier, color: beamColor });
  }

  /** 드랍 이름이 떠오르고, 빛기둥이 위로 뻗었다가 옅어짐 */
  private updateDrops(): void {
    const d = V.drops;
    const g = this.beamG;
    g.clear();
    this.dropTexts = this.dropTexts.filter((t) => {
      const age = this.time.now - t.start;
      const beamK = age / (d.beamDuration * 1000);
      const k = age / (d.duration * 1000);
      if (k >= 1 && beamK >= 1) {
        t.text.destroy();
        return false;
      }
      if (age < 0) return true;
      if (beamK < 1) {
        const b = d.beams[t.tier];
        const c = Number.parseInt((t.color ?? b.color).slice(1), 16);
        const alpha = beamK < 0.15 ? beamK / 0.15 : 1 - (beamK - 0.15) / 0.85;
        // 바닥 반짝임 + 위로 뻗는 기둥 (가운데가 밝은 세 겹)
        g.fillStyle(c, 0.5 * alpha).fillEllipse(t.x, t.y, b.width * 3, b.width * 1.2);
        if (b.height > 0) {
          const h = b.height * Math.min(1, beamK / 0.15);
          g.fillStyle(c, 0.25 * alpha).fillRect(t.x - b.width, t.y - h, b.width * 2, h);
          g.fillStyle(c, 0.55 * alpha).fillRect(t.x - b.width / 2, t.y - h, b.width, h);
          g.fillStyle(0xffffff, 0.7 * alpha).fillRect(t.x - b.width / 6, t.y - h, b.width / 3, h);
        }
      }
      if (k < 1) t.text.setAlpha(k < 0.75 ? 1 : (1 - k) / 0.25).setPosition(t.x, t.y - d.rise * Math.min(1, k * 2));
      else t.text.setVisible(false);
      return true;
    });
  }

  /**
   * 소탕전 위 가운데: 남은 시간(10초 남으면 빨강), 처치 막대(마지막 상자 구간까지 차오름, 구간마다 상자 표시가 넘으면 금색), 처치 수.
   * 결투와 훈련장에서는 숨김
   */
  private drawRunWidgets(): void {
    const g = this.runG;
    g.clear();
    const run = this.run;
    const sweep = run && run.dungeon.kind === 'sweep' && !this.runFinish ? run.dungeon.sweep : null;
    this.timerText.setVisible(!!sweep);
    this.killText.setVisible(!!sweep);
    if (!run || !sweep) return;
    const hc = V.hub.colors;
    const w = RUN_WIDGET;
    const left = run.timeLeft();
    this.timerText.setText(formatTime(Math.ceil(left))).setColor(left <= 10 ? hc.bad : hc.text);
    const cx = V.view.width / 2;
    const x0 = cx - w.barW / 2;
    const last = sweep.chestThresholds[sweep.chestThresholds.length - 1]!;
    const k = Math.min(1, run.kills / last);
    g.fillStyle(0x05060c, 0.75).fillRect(x0 - 1, w.barY - 1, w.barW + 2, w.barH + 2);
    g.fillStyle(hexColor(hc.good), 1).fillRect(x0, w.barY, w.barW * k, w.barH);
    for (const t of sweep.chestThresholds) {
      const tx = x0 + (w.barW * t) / last;
      const passed = run.kills >= t;
      const pts = [new Phaser.Math.Vector2(tx, w.barY - w.chest), new Phaser.Math.Vector2(tx + w.chest, w.barY + w.barH / 2), new Phaser.Math.Vector2(tx, w.barY + w.barH + w.chest), new Phaser.Math.Vector2(tx - w.chest, w.barY + w.barH / 2)];
      g.fillStyle(hexColor(passed ? hc.set : '#1a1f33'), 1).fillPoints(pts, true);
      g.lineStyle(1, hexColor(passed ? '#ffffff' : hc.border), 1).strokePoints(pts, true, true);
    }
    const next = run.nextThreshold();
    this.killText.setText(next ? `처치 ${run.kills}  ·  다음 상자 ${next}` : `처치 ${run.kills}  ·  상자 최대!`).setColor(next ? hc.text : hc.set);
  }

  /** 드랍 알림 한 줄 추가 (장비 칸 + 이름, 조각이면 아이콘 없이) */
  private addFeed(label: string, color: string, itemId: string | null, grade: number): void {
    const objs: Phaser.GameObjects.GameObject[] = [];
    this.buildingHud = true;
    const bg = this.add.graphics().setDepth(DEPTH.hud);
    bg.fillStyle(0x05060c, 0.7).fillPoints(cutRect(0, 0, FEED.width, FEED.cell + 2, 3), true);
    objs.push(bg);
    if (itemId) objs.push(...drawItemCell(this, this.gameData, 1, 1, FEED.cell, itemId, { grade, resolution: this.pixelZoom, depth: DEPTH.hud }));
    else {
      const d = this.add.graphics().setDepth(DEPTH.hud);
      const c = FEED.cell / 2 + 1;
      d.fillStyle(hexColor(V.hub.colors.shards), 1).fillPoints([new Phaser.Math.Vector2(c, 3), new Phaser.Math.Vector2(c + 5, c), new Phaser.Math.Vector2(c, FEED.cell - 1), new Phaser.Math.Vector2(c - 5, c)], true);
      objs.push(d);
    }
    const t = this.add.text(FEED.cell + 5, FEED.cell / 2 + 1, label, { ...this.textStyle(V.hud.fontSize - 1, color), fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(DEPTH.hud);
    this.buildingHud = false;
    if (t.width > FEED.width - FEED.cell - 8) t.setScale((FEED.width - FEED.cell - 8) / t.width, 1);
    objs.push(t);
    // 오브젝트를 줄 단위로 옮기기 위해 처음 위치를 기억 (x, y는 updateDropFeed가 매 프레임 더함)
    for (const o of objs) (o as unknown as { baseX: number; baseY: number }).baseX = (o as unknown as Phaser.GameObjects.Components.Transform).x;
    for (const o of objs) (o as unknown as { baseX: number; baseY: number }).baseY = (o as unknown as Phaser.GameObjects.Components.Transform).y;
    this.feed.unshift({ objs, born: this.time.now });
    while (this.feed.length > FEED.max) for (const o of this.feed.pop()!.objs) o.destroy();
  }

  /** 드랍 알림 위치·사라짐 (새 것이 위) */
  private updateDropFeed(): void {
    const x = V.view.width - 4 - FEED.width;
    this.feed = this.feed.filter((f, i) => {
      const age = this.time.now - f.born;
      if (age > FEED.lifeMs) {
        for (const o of f.objs) o.destroy();
        return false;
      }
      const alpha = age > FEED.lifeMs - FEED.fadeMs ? (FEED.lifeMs - age) / FEED.fadeMs : Math.min(1, age / 150);
      const y = FEED.top + i * FEED.step;
      for (const o of f.objs) {
        const b = o as unknown as { baseX: number; baseY: number };
        (o as unknown as Phaser.GameObjects.Components.Transform).setPosition(x + b.baseX, y + b.baseY);
        (o as unknown as Phaser.GameObjects.Components.Alpha).setAlpha(alpha);
      }
      return true;
    });
  }

  private clearFeed(): void {
    for (const f of this.feed) for (const o of f.objs) o.destroy();
    this.feed = [];
  }

  /** HUD 첫 줄: 소탕전은 남은 시간·처치 수·다음 상자 구간, 결투는 시간·보스 단계. 목표 세팅을 골랐으면 그 진행 */
  private runStatus(run: DungeonRun): string {
    const d = run.dungeon;
    const head = `${d.name} ${run.difficulty.name}`;
    const body =
      d.kind === 'sweep'
        ? (() => {
            const next = run.nextThreshold();
            // 처치 수 / 다음 상자 구간 (다 넘으면 처치 수만)
            return `${Math.ceil(run.timeLeft())}초  처치 ${run.kills}${next ? `/${next}` : ' 상자 최대'}`;
          })()
        : `${formatTime(run.time)}${run.phase > 0 ? `  ${d.duel.phases[run.phase - 1]!.name}` : ''}`;
    const state = this.farm!.store.state;
    // 목표 세팅 진행 (이름은 정비소에서 보고, 여기서는 짧게)
    const items = targetItems(this.gameData, state);
    const target = items.length ? `  목표 ${items.filter((id) => state.owned.includes(id)).length}/${items.length}` : '';
    return `${head}  ${body}  획득 ${this.runDrops.length}${target}`;
  }

  /**
   * 결투 보상 카드: 4장을 앞면으로 띄워 놓고 필요한 것을 1장 고름. 카드마다 장비 칸, 이름(등급 색), 구분(세트·방향),
   * 받으면 결과(새 장비 / 등급 오름 / 조각), 목표 세팅 ★, 지금 장비 대신 장착했을 때 전투력 변화
   */
  private showCards(items: Drop[]): void {
    this.cards = { items, picked: null, doneAt: 0 };
    this.cardTitle.setVisible(true).setText('보상 1개를 고르세요');
    this.drawCards(null);
  }

  /** 카드 앞면 그리기 (picked: 고른 카드, null이면 고르는 중) */
  private drawCards(picked: number | null): void {
    const c = this.cards;
    if (!c || !this.farm) return;
    for (const o of this.cardIcons) o.destroy();
    this.cardIcons = [];
    const hc = V.hub.colors;
    const r = V.run;
    const store = this.farm.store;
    const state = store.state;
    const targets = targetItems(this.gameData, state);
    // 비교 기준: 지금 저장된 장비·등급 그대로 (화면 전투의 평가와 같은 계산으로 맞춤)
    const power = evaluate(this.gameData, state.loadout, state.grades).combatPower;
    this.buildingHud = true;
    const add = <T extends Phaser.GameObjects.GameObject>(o: T): T => {
      this.cardIcons.push(o);
      return o;
    };
    const txt = (x: number, y: number, str: string, color: string, size: number, bold = false) =>
      add(this.add.text(x, y, str, { ...this.textStyle(size, color), align: 'center', fontStyle: bold ? 'bold' : 'normal', wordWrap: { width: r.cardWidth - 10 } }).setOrigin(0.5, 0).setDepth(DEPTH.hud + 6));
    c.items.forEach((d, i) => {
      const v = this.cardViews[i]!;
      const item = this.gameData.items.get(d.itemId);
      const gi = gradeInfo(this.gameData, d.grade);
      const mine = picked === i;
      const missed = picked !== null && !mine;
      v.box.setVisible(true).setFillStyle(hex(hc.panel), missed ? 0.55 : 1).setStrokeStyle(mine ? 2 : 1, hex(missed ? hc.border : gi.color));
      v.text.setVisible(false);
      const top = v.box.y - r.cardHeight / 2 + 8;
      add(this.add.graphics().setDepth(DEPTH.hud + 5)).fillStyle(hex(gi.color), missed ? 0.04 : 0.1).fillRect(v.box.x - r.cardWidth / 2 + 1, top - 7, r.cardWidth - 2, CARD_ICON + 14);
      for (const o of drawItemCell(this, this.gameData, v.box.x - CARD_ICON / 2, top, CARD_ICON, d.itemId, { grade: d.grade, dim: missed, resolution: this.pixelZoom, depth: DEPTH.hud + 6 })) add(o);
      let y = top + CARD_ICON + 6;
      const name = txt(v.box.x, y, gradedName(this.gameData, d.itemId, d.grade), missed ? hc.dim : gi.color, V.hud.fontSize, true);
      y += name.height + 2;
      const focus = item ? itemFocusLabel(this.gameData, item) : '';
      if (focus) {
        const f = txt(v.box.x, y, focus, hc.dim, V.hud.fontSize - 1);
        y += f.height + 4;
      }
      // 받으면 결과 (지금 가진 것 기준 미리 보기)
      const preview = grantItem(this.gameData, store.dungeons, state, d.itemId, d.grade, this.shardScale()).result;
      const [what, whatColor] =
        preview.kind === 'new'
          ? ['NEW 새 장비', hc.good]
          : preview.kind === 'upgrade'
            ? [`▲ ${gradeInfo(this.gameData, preview.from).name} → ${gradeInfo(this.gameData, preview.grade).name}`, gradeInfo(this.gameData, preview.grade).color]
            : [`보유 중 · ◆+${preview.shards} 조각`, hc.shards];
      y += txt(v.box.x, y, what, missed ? hc.dim : whatColor, V.hud.fontSize - 1, true).height + 2;
      if (targets.includes(d.itemId)) y += txt(v.box.x, y, '★ 목표 세팅', missed ? hc.dim : hc.set, V.hud.fontSize - 1).height + 2;
      // 지금 장비 대신 장착하면 전투력 (보스전 기준)
      const delta = this.equipDelta(d.itemId, preview.grade, power);
      if (delta !== null) txt(v.box.x, y, `장착 시 전투력 ${delta >= 0 ? '▲' : '▼'}${Math.abs(delta * 100).toFixed(1)}%`, missed ? hc.dim : delta > 0.0005 ? hc.good : delta < -0.0005 ? hc.bad : hc.dim, V.hud.fontSize - 1);
      if (mine) txt(v.box.x, v.box.y + r.cardHeight / 2 - 14, '획득!', hc.good, V.hud.fontSize, true);
      else if (missed) txt(v.box.x, v.box.y + r.cardHeight / 2 - 14, '놓침', hc.dim, V.hud.fontSize - 1);
    });
    this.buildingHud = false;
  }

  /** 그 장비를 지금 장비 대신 끼면 전투력이 몇 % 바뀌는지 (모듈은 그 부위 소켓, 장착 중이면 등급만) */
  private equipDelta(itemId: string, grade: number, power: number): number | null {
    const store = this.farm?.store;
    const item = this.gameData.items.get(itemId);
    if (!store || !item || power <= 0) return null;
    const slot = this.gameData.slots.find((sl) => sl.slotType === item.slotType);
    if (!slot) return null;
    const state = store.state;
    const loadout = equip(this.gameData, state.loadout, slot.id, itemId);
    const grades = { ...state.grades, [itemId]: Math.max(grade, state.grades[itemId] ?? 0) };
    return evaluate(this.gameData, loadout, grades).combatPower / power - 1;
  }

  private pickCard(index: number): void {
    const c = this.cards;
    if (!c || c.picked !== null || index >= c.items.length || !this.farm) return;
    const store = this.farm.store;
    const card = c.items[index]!;
    const target = targetItems(this.gameData, store.state).includes(card.itemId);
    // 결과 표시는 받기 전 상태로 그림 (받은 뒤면 '보유 중'으로 보이므로)
    this.drawCards(index);
    c.picked = index;
    c.doneAt = this.time.now + V.run.cardRevealSeconds * 1000;
    const before = store.state;
    const result = store.grant(card.itemId, card.grade, this.shardScale());
    this.runDrops.push(result);
    const p = this.world.player;
    this.showDrop(result, p.x, p.y, target);
    this.showAwakenings(before, p.x, p.y);
    this.cardTitle.setText('보상 획득');
  }

  private hideCards(): void {
    this.cards = null;
    for (const o of this.cardIcons) o.destroy();
    this.cardIcons = [];
    this.cardTitle?.setVisible(false);
    for (const v of this.cardViews) {
      v.box.setVisible(false);
      v.text.setVisible(false);
    }
  }

  /** 안내 글(화면 위 가운데, 보스 체력바 아래), 보상 카드, 완료 화면 */
  private updateRunHud(): void {
    const run = this.run;
    if (!run) {
      this.runText.setVisible(false);
      this.resultText.setVisible(false);
      return;
    }
    this.runText.setVisible(this.game.loop.time < this.bannerUntil);
    // 카드를 고르는 중이면 결과 화면은 고른 뒤 잠시 있다가
    if (this.cards) {
      if (this.cards.picked === null || this.time.now < this.cards.doneAt) return;
      this.hideCards();
    }
    const fin = this.runFinish;
    if (!fin) return;
    if (this.resultObjs.length === 0) this.buildResult(run, fin);
  }

  private clearResult(): void {
    for (const o of this.resultObjs) o.destroy();
    this.resultObjs = [];
  }

  /**
   * 결과 화면 (가운데 판): 완료·실패·쓰러짐 제목, 처치 수·시간, 얻은 장비 칸(NEW / ▲ 등급 오름 / +조각) — 마우스를 올리면 이름,
   * 공명으로 오른 장비, 상자 조각, 지금 조각, 정비소로 안내
   */
  private buildResult(run: DungeonRun, fin: { cleared: boolean; time: number; kills: number; dead?: boolean; timeout?: boolean }): void {
    const hc = V.hub.colors;
    const ctl = sandboxConfig.controls;
    const r = RESULT;
    const add = <T extends Phaser.GameObjects.GameObject>(o: T): T => {
      this.resultObjs.push(o);
      return o;
    };
    this.buildingHud = true;
    // 판 높이는 내용에 맞춤: 제목·부제(54) + 장비 줄 + 이름 안내(16) + 공명 줄 + 조각·안내(42)
    const drops = this.runDrops;
    const lifts = drops.flatMap((res) => res.resonance);
    const awakenings = this.runAwakenings;
    const rows = Math.max(1, Math.ceil(Math.min(drops.length, r.cols * 2) / r.cols));
    const h = Math.min(r.h, 54 + rows * (r.cell + 16) + 16 + (lifts.length ? 12 : 0) + awakenings.length * 12 + 28 + RESULT_BUTTON.h);
    const x0 = V.view.width / 2 - r.w / 2;
    const y0 = V.view.height / 2 - h / 2 - 10;
    const ok = fin.cleared && !fin.dead;
    const tone = fin.dead ? hc.bad : ok ? hc.good : hc.set;
    const g = add(this.add.graphics().setDepth(DEPTH.hud + 3));
    g.fillStyle(0x05060c, 0.55).fillRect(0, 0, V.view.width, V.view.height);
    const pts = cutRect(x0, y0, r.w, h, 8);
    g.fillStyle(hexColor(hc.panel), 0.97).fillPoints(pts, true);
    g.lineStyle(1, hexColor(tone), 1).strokePoints(pts, true, true);
    g.fillStyle(hexColor(tone), 1).fillRect(x0 + 8, y0, r.w - 8, 2);
    const txt = (x: number, y: number, s: string, color: string, size: number, bold = false) =>
      add(this.add.text(x, y, s, { ...this.textStyle(size, color), fontStyle: bold ? 'bold' : 'normal' }).setDepth(DEPTH.hud + 4));
    const d = run.dungeon;
    const title = fin.dead ? '쓰러짐' : fin.timeout ? '시간 초과' : ok ? (d.kind === 'sweep' ? '소탕 완료!' : '결투 승리!') : '실패';
    txt(V.view.width / 2, y0 + 10, title, tone, V.hub.titleSize + 6, true).setOrigin(0.5, 0);
    const sub = `${d.name} · ${run.difficulty.name}   ${d.kind === 'sweep' ? `처치 ${fin.kills}${ok ? '' : `  (완료하려면 ${d.sweep.chestThresholds[0]}마리)`}` : `기록 ${formatTime(fin.time)}`}`;
    const subLine = fin.dead
      ? `${sub}  ·  얻은 장비는 그대로 남음`
      : fin.timeout && d.kind === 'duel'
        ? `${d.name} · ${run.difficulty.name}   제한 시간 ${formatTime(d.duel.timeLimit)} 안에 못 쓰러뜨림 · 앞 단계에서 장비를 키워 다시`
        : sub;
    txt(V.view.width / 2, y0 + 34, subLine, hc.dim, V.hud.fontSize).setOrigin(0.5, 0);
    // 얻은 장비
    const gridW = Math.min(drops.length, r.cols) * (r.cell + r.gap) - r.gap;
    const gx = V.view.width / 2 - Math.max(0, gridW) / 2;
    let gy = y0 + 54;
    if (drops.length === 0) txt(V.view.width / 2, gy + 10, '얻은 장비 없음', hc.dim, V.hud.fontSize).setOrigin(0.5, 0);
    drops.slice(0, r.cols * 2).forEach((res, i) => {
      const cx = gx + (i % r.cols) * (r.cell + r.gap);
      const cy = gy + Math.floor(i / r.cols) * (r.cell + 16);
      for (const o of drawItemCell(this, this.gameData, cx, cy, r.cell, res.itemId, { grade: res.grade, dim: res.kind === 'shards', resolution: this.pixelZoom, depth: DEPTH.hud + 4 })) add(o);
      const tag = res.kind === 'new' ? 'NEW' : res.kind === 'upgrade' ? `▲${gradeInfo(this.gameData, res.grade).name}` : `◆+${res.shards}`;
      const tagColor = res.kind === 'new' ? hc.good : res.kind === 'upgrade' ? gradeInfo(this.gameData, res.grade).color : hc.shards;
      txt(cx + r.cell / 2, cy + r.cell + 1, tag, tagColor, V.hud.fontSize - 2, true).setOrigin(0.5, 0);
      const zone = add(this.add.zone(cx, cy, r.cell, r.cell).setOrigin(0).setDepth(DEPTH.hud + 5).setInteractive());
      zone.on('pointerover', () => hint.setText(gradedName(this.gameData, res.itemId, res.grade)).setColor(gradeInfo(this.gameData, res.grade).color));
      zone.on('pointerout', () => hint.setText(''));
    });
    gy += Math.ceil(Math.min(drops.length, r.cols * 2) / r.cols) * (r.cell + 16) + 4;
    const hint = txt(V.view.width / 2, gy, '', hc.text, V.hud.fontSize, true).setOrigin(0.5, 0);
    gy += 12;
    if (lifts.length) {
      txt(V.view.width / 2, gy, `공명 ▲ ${lifts.map((l) => `${this.gameData.items.get(l.itemId)?.name ?? l.itemId} ${gradeInfo(this.gameData, l.to).name}`).join(', ')}`, hc.accent, V.hud.fontSize - 1)
        .setOrigin(0.5, 0)
        .setWordWrapWidth(r.w - 20, true);
      gy += 12;
    }
    for (const a of awakenings) {
      txt(V.view.width / 2, gy, a.text, a.color, V.hud.fontSize, true).setOrigin(0.5, 0);
      gy += 12;
    }
    const shards = this.farm!.store.state.shards;
    const shardLine = `${this.runMastery > 0 ? `숙련 달성 +${this.runMastery}   ·   ` : ''}${this.runChestShards > 0 ? `상자 조각 +${this.runChestShards}   ·   ` : ''}가진 조각 ◆${shards}`;
    txt(V.view.width / 2, y0 + h - RESULT_BUTTON.h - 22, shardLine, hc.shards, V.hud.fontSize, true).setOrigin(0.5, 0);
    // 다시 들어갈지: 다시 도전(같은 단계) · 다음 단계(클리어해서 열렸으면) · 정비소로
    const next = this.nextStage(run);
    const buttons: { label: string; color: string; act: () => void }[] = [
      { label: `다시 도전 [${KEY_LABELS[ctl.retryRun] ?? ctl.retryRun}]`, color: hc.good, act: () => this.retryRun() },
      ...(next ? [{ label: `${next.name} 도전 ▶`, color: hc.accent, act: () => this.startRun(run.dungeon.id, next.id) }] : []),
      { label: `정비소로 [${ctl.exitToHub}]`, color: hc.text, act: () => this.exitToHub() },
    ];
    const bw = RESULT_BUTTON.w;
    const total = buttons.length * bw + (buttons.length - 1) * RESULT_BUTTON.gap;
    buttons.forEach((b, i) => {
      const bx = V.view.width / 2 - total / 2 + i * (bw + RESULT_BUTTON.gap);
      const by = y0 + h - RESULT_BUTTON.h - 6;
      const bg = add(this.add.graphics().setDepth(DEPTH.hud + 4));
      const draw = (hover: boolean) => {
        bg.clear();
        const pts = cutRect(bx, by, bw, RESULT_BUTTON.h, 4);
        bg.fillStyle(hexColor(b.color), hover ? 0.35 : 0.15).fillPoints(pts, true);
        bg.lineStyle(1, hexColor(b.color), 1).strokePoints(pts, true, true);
      };
      draw(false);
      txt(bx + bw / 2, by + RESULT_BUTTON.h / 2, b.label, b.color, V.hud.fontSize, true).setOrigin(0.5);
      const z = add(this.add.zone(bx, by, bw, RESULT_BUTTON.h).setOrigin(0).setDepth(DEPTH.hud + 5).setInteractive({ useHandCursor: true }));
      z.on('pointerover', () => draw(true));
      z.on('pointerout', () => draw(false));
      z.on('pointerup', b.act);
    });
    this.buildingHud = false;
  }

  /** 같은 던전·단계 다시 도전 */
  private retryRun(): void {
    const run = this.run;
    if (run) this.startRun(run.dungeon.id, run.difficulty.id);
  }

  /** 이 판을 깨서 열린 다음 단계 (없거나 아직 잠겼으면 null) */
  private nextStage(run: DungeonRun): { id: string; name: string } | null {
    const f = this.farm!.dungeons;
    const i = f.difficulties.findIndex((d) => d.id === run.difficulty.id);
    const next = f.difficulties[i + 1];
    if (!next || !difficultyUnlocked(f, this.farm!.store.state, run.dungeon.id, next.id)) return null;
    return { id: next.id, name: next.name };
  }

  /** 캐릭터 시트마다 애니메이션 (플레이어는 시트 전체, 적은 시트 안 구간별) */
  private createAnims(): void {
    for (const [key, s] of Object.entries(manifest)) {
      if (s.kind !== 'character') continue;
      for (const [name, [start, end]] of Object.entries(s.anims ?? {})) {
        if (this.anims.exists(`${key}:${name}`)) continue;
        const isEnemy = key.startsWith('enemy_');
        const fps = isEnemy ? (name === 'idle' ? V.enemies.idleFps : V.enemies.walkFps) : name === 'idle' ? V.player.idleFps : V.player.runFps;
        const loop = name === 'idle' || name === 'run' || name === 'walk';
        this.anims.create({ key: `${key}:${name}`, frames: this.anims.generateFrameNumbers(key, { start, end }), frameRate: fps, repeat: loop ? -1 : 0 });
      }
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
      return { key, skillId, ultimate, frame, icon, label, cooldownText };
    });

    // 보스 체력바 (보스 모드에서만)
    const bx = V.view.width / 2;
    // 왼쪽 위 정보 글은 보스 체력바 왼쪽 끝 전에서 줄바꿈
    const bb = V.bossBar;
    this.info.setWordWrapWidth(bx - bb.width / 2 - BOSS_BAR_INSET.x - this.info.x - INFO_GAP, true);
    this.bossFrame = this.add.image(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight / 2, 'ui_bar_frame').setDepth(DEPTH.hud).setDisplaySize(bb.width + BOSS_BAR_INSET.x * 2, manifest.ui_bar_frame!.frameHeight).setAlpha(0);
    this.bossFill = this.add
      .image(bx - manifest.ui_bar_frame!.frameWidth / 2 + BOSS_BAR_INSET.x, h.bossBarTop + BOSS_BAR_INSET.y, 'ui_bar_fill')
      .setOrigin(0, 0)
      .setDepth(DEPTH.hud + 1);
    // 이름(왼쪽)과 남은 줄·%(오른쪽): 바 아래 전체 막대·무력화 게이지 밑
    const labelY = h.bossBarTop + manifest.ui_bar_frame!.frameHeight + BOSS_LABEL_GAP;
    this.bossName = this.add.text(bx - bb.width / 2, labelY, '', { ...this.textStyle(h.fontSize + 1), stroke: '#05060c', strokeThickness: 3 }).setOrigin(0, 0).setDepth(DEPTH.hud);
    this.bossLines = this.add.text(bx + bb.width / 2, labelY, '', { ...this.textStyle(h.fontSize + 1), stroke: '#05060c', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(1, 0).setDepth(DEPTH.hud);
    // 던전: 조작 안내(오른쪽 아래), 소탕전 남은 시간·처치 막대(위 가운데)
    const hc = V.hub.colors;
    this.keysText = this.add
      .text(4, V.view.height - 3, '', { ...this.textStyle(h.fontSize - 1, hc.dim), stroke: '#05060c', strokeThickness: 2 })
      .setOrigin(0, 1)
      .setDepth(DEPTH.hud)
      .setVisible(false);
    this.runG = this.add.graphics().setDepth(DEPTH.hud);
    this.timerText = this.add.text(bx, RUN_WIDGET.timerY, '', { ...this.textStyle(RUN_WIDGET.timerSize, hc.text), stroke: '#05060c', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5, 0).setDepth(DEPTH.hud + 1).setVisible(false);
    this.killText = this.add.text(bx, RUN_WIDGET.barY + RUN_WIDGET.barH + 2, '', { ...this.textStyle(h.fontSize, hc.text), stroke: '#05060c', strokeThickness: 3 }).setOrigin(0.5, 0).setDepth(DEPTH.hud + 1).setVisible(false);
    // 던전: 웨이브 안내(보스 체력바 아래)와 완료 화면(가운데)
    this.runText = this.add
      .text(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight + h.fontSize * 2 + 4, '', { ...this.textStyle(V.hub.titleSize, hc.accent), stroke: '#05060c', strokeThickness: 4 })
      .setOrigin(0.5, 0)
      .setDepth(DEPTH.hud + 2)
      .setVisible(false);
    this.resultText = this.add
      .text(bx, V.view.height / 2, '', { ...this.textStyle(h.fontSize + 1, hc.text), align: 'center', backgroundColor: `${hc.panel}e6`, padding: { x: 10, y: 8 }, lineSpacing: 2 })
      .setOrigin(0.5)
      .setDepth(DEPTH.hud + 3)
      .setVisible(false);
    // 결투 보상 카드 (가운데, 누르면 고름)
    const r = V.run;
    const cardY = V.view.height / 2;
    this.cardTitle = this.add
      .text(bx, cardY - r.cardHeight / 2 - 4, '', { ...this.textStyle(V.hub.titleSize, hc.accent), stroke: '#05060c', strokeThickness: 4 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.hud + 4)
      .setVisible(false);
    const maxCards = Math.max(0, ...(this.farm?.dungeons.dungeons ?? []).map((d) => (d.kind === 'duel' ? d.duel.cards : 0)));
    const rowWidth = maxCards * r.cardWidth + Math.max(0, maxCards - 1) * r.cardGap;
    this.cardViews = Array.from({ length: maxCards }, (_, i) => {
      const cx = bx - rowWidth / 2 + r.cardWidth / 2 + i * (r.cardWidth + r.cardGap);
      const box = this.add.rectangle(cx, cardY, r.cardWidth, r.cardHeight).setDepth(DEPTH.hud + 4).setVisible(false);
      box.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.pickCard(i));
      box.on('pointerover', () => this.cards?.picked === null && box.setStrokeStyle(2, hex(hc.accent)));
      box.on('pointerout', () => this.cards?.picked === null && box.setStrokeStyle(1, hex(gradeInfo(this.gameData, this.cards.items[i]?.grade ?? 0).color)));
      const text = this.add
        .text(cx, cardY, '', { ...this.textStyle(h.fontSize + 1, hc.text), align: 'center', wordWrap: { width: r.cardWidth - 8 } })
        .setOrigin(0.5)
        .setDepth(DEPTH.hud + 5)
        .setVisible(false);
      return { box, text };
    });
    this.buildingHud = false;
    // 드랍 빛기둥 (월드)
    this.beamG = this.add.graphics().setDepth(DEPTH.fx - 1);
  }

  update(_time: number, deltaMs: number): void {
    // 궁극기 마무리 순간 정지: 그동안 시간을 느리게
    const slow = this.time.now < this.hitstopUntil ? V.ultimate.hitstop.scale : 1;
    const dt = Math.min(deltaMs / 1000, 0.05) * slow;
    const cfg = sandboxConfig;
    const { world, keys } = this;
    const justDown = (name: string) => Phaser.Input.Keyboard.JustDown(keys[name]!);

    // 정비소로 (던전 중간·완료 화면·훈련장)
    if (this.farm && justDown(cfg.controls.exitToHub)) {
      this.exitToHub();
      return;
    }
    // 결과 화면: 같은 던전·단계 다시 도전
    if (this.run && this.resultObjs.length > 0 && justDown(cfg.controls.retryRun)) {
      this.retryRun();
      return;
    }
    // 모드/토글 (배치 바꾸기는 훈련장에서만)
    cfg.controls.modeKeys.forEach((k, i) => {
      if (justDown(k) && cfg.modes[i] && !this.run) {
        world.setMode(cfg.modes[i]!.id);
        this.clearEnemies();
      }
    });
    if (justDown(cfg.controls.toggleEnemyMovement)) world.enemyMovement = !world.enemyMovement;
    // 훈련장: 적 공격 켜기/끄기 (켜면 체력 가득)
    if (justDown(cfg.controls.toggleThreat) && !this.run) {
      world.threats = !world.threats;
      world.resetPlayerHealth();
    }
    if (justDown(cfg.controls.resetMeter)) world.resetMeter();
    if (justDown(cfg.controls.toggleNumberFormat)) {
      this.numberFormat = DAMAGE_FORMATS[(DAMAGE_FORMATS.indexOf(this.numberFormat) + 1) % DAMAGE_FORMATS.length]!;
      try {
        localStorage.setItem(NUMBER_FORMAT_STORAGE, this.numberFormat);
      } catch {
        // 저장할 수 없으면 이번 실행에서만 바뀜
      }
    }
    if (justDown(cfg.controls.toggleFxOpacity)) {
      const levels = V.fxOpacity.levels;
      this.fxOpacity = levels[(levels.indexOf(this.fxOpacity) + 1) % levels.length]!;
      try {
        localStorage.setItem(FX_OPACITY_STORAGE, String(this.fxOpacity));
      } catch {
        // 저장할 수 없으면 이번 실행에서만 바뀜
      }
    }
    if (justDown(cfg.controls.autoRotation)) this.autoRotation = !this.autoRotation;
    if (justDown(cfg.controls.autoMove)) this.autoMove = !this.autoMove;

    // 이동 (화살표)
    const move = cfg.controls.move;
    const down = (name: string) => keys[name]?.isDown ?? false;
    let input = {
      moveX: (down(move.right) ? 1 : 0) - (down(move.left) ? 1 : 0),
      moveY: (down(move.down) ? 1 : 0) - (down(move.up) ? 1 : 0),
    };
    // 반전 베기: 이번 프레임에 새로 누른 방향키가 있으면 누르고 있는 방향키를 합친 방향으로 (JustDown은 키마다 한 번씩 모두 확인)
    if (Object.values(move).map(justDown).some(Boolean)) this.controller.pressDirection(world, input.moveX, input.moveY);
    if (this.autoMove && input.moveX === 0 && input.moveY === 0) input = combatMovementInput(world, cfg.combatMovement);
    // 구르기 (Space): 누르고 있는 방향(없으면 바라보는 방향)으로. 시전 중이면 그 시전은 끊김
    if (justDown(cfg.controls.dodge)) {
      const angle = input.moveX || input.moveY ? Math.atan2(input.moveY, input.moveX) : world.player.facing;
      this.controller.dodge(world, angle);
    }
    // 자동 이동(V)은 예고를 보고 알아서 피함 (테스트용)
    if (this.autoMove && world.threats) input = dodgeThreatInput(world, (a) => this.controller.dodge(world, a)) ?? input;

    // 조준: 무기 방향별 자동 조준(보스 세팅 = 가장 강한 적, 파밍 세팅 = 가장 많이 모인 무리), 없으면 바라보는 방향(기본) 또는 마우스
    const assist = this.controller.aimAssist(world, this.cameras.main.worldView);
    // 카메라는 진짜 보스만 따라감: 잡몹·정예를 '가장 강한 적'로 조준할 때 따라가면 처치마다 대상이 바뀌어 시점이 튐 (소탕전)
    this.camFocus = assist?.type === 'strongest' && assist.enemy.kind === 'boss' ? assist.enemy : undefined;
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
    const attacking = this.autoRotation || Object.values(cfg.controls.skillKeys).some(down);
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
    if (alive && justDown(cfg.controls.ultimateKey) && this.controller.tryUltimate(world, this.aimAngle)) this.startUltimateShow();

    // a 세팅 손 조작: 차징 중인 스킬 키를 누르고 있는지, 기세·미리 누른 박자 (자동 로테이션은 탭 = 아무 조작 없음)
    const charge = this.controller.charge;
    const chargeKey = charge ? cfg.controls.skillKeys[charge.skillId] : undefined;
    this.controller.chargeHeld = !this.autoRotation && !!chargeKey && down(chargeKey);
    this.controller.tick(world, dt);

    // 스킬 (Q W E A S D X 슬롯). 새로 누름은 키마다 한 번만 읽힘
    const fresh = new Map(Object.values(cfg.controls.skillKeys).map((key) => [key, justDown(key)]));
    if (!alive) {
      // 쓰러짐: 공격하지 않음
    } else if (this.autoRotation) {
      this.controller.autoCast(world);
    } else {
      this.castFromKeys(fresh, down);
    }
    this.startCastFx();

    world.update(dt, input);
    // 던전 진행 (처치 드랍, 웨이브, 완료). 훈련장에서는 처치 이벤트를 버림
    if (this.run) this.handleRunEvents(this.run.update(world, dt));
    else world.drainKills();
    this.showPlayerHits();
    this.showHeals();
    this.collectAttackImpacts();
    // 훈련장에서 쓰러지면 바로 체력 회복 (연습용)
    if (!this.run && world.player.dead) world.resetPlayerHealth();
    this.drawTelegraphs();
    this.drawAttackImpacts();
    this.drawGimmicks();
    this.applyImpacts();
    this.updateUltimateShow();

    this.drawPlayer();
    this.drawEnemies();
    this.drawMechanicCue();
    this.updateCameraLerp();
    this.drawStanceGauge();
    this.updateTimeStop();
    this.drawAimAssist(assist);
    this.drawEffects();
    this.drawGhosts();
    this.drawBuffCounter();
    this.showDamageNumbers();
    this.updateTotals();
    this.updateHud();
    this.updateDrops();
    this.updateHurtTexts();
    this.updateRunHud();
  }

  /** 맞은 피해: 캐릭터 머리 위 빨간 숫자, 작은 흔들림 */
  private showPlayerHits(): void {
    for (const h of this.world.drainPlayerHits()) {
      this.cameras.main.shake(V.threat.hitShakeMs, V.threat.hitShake);
      this.addingDamageText = true;
      const text = this.add
        .text(h.x, h.y - V.player.bodyHeight, `-${Math.round(h.amount)}`, { ...this.textStyle(V.drops.fontSize + 2, V.threat.hpColor), stroke: '#05060c', strokeThickness: 3 })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.text + 3);
      this.addingDamageText = false;
      this.hurtTexts.push({ text, x: h.x, y: h.y - V.player.bodyHeight, start: this.time.now });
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
      .text(p.x, p.y - V.player.bodyHeight, `+${amount}`, { ...this.textStyle(V.drops.fontSize + 1, tv.healColor), stroke: '#05060c', strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.text + 3);
    this.addingDamageText = false;
    this.hurtTexts.push({ text, x: p.x, y: p.y - V.player.bodyHeight, start: this.time.now });
  }

  /** 피격 흰빛: 적 그림과 같은 프레임을 흰색으로 채워 alpha만큼 위에 겹침 (0이면 숨김) */
  private drawHitFlash(v: EnemyView, alpha: number): void {
    if (alpha <= 0) {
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

  /** 적이 맞음: 순간 정지·번쩍임·밀림 시작, 같은 적에는 fxEveryMs마다 타격 이펙트 (크기는 피해 ÷ 전투력) */
  private onEnemyHit(enemyId: number, amount: number, x: number, y: number): void {
    const e = this.world.enemies.find((x2) => x2.id === enemyId);
    const v = e && this.enemies.get(enemyId);
    if (!e || !v) return;
    const p = this.world.player;
    const hf = V.hitFeel;
    const now = this.time.now;
    const ref = this.controller.evaluation?.combatPower ?? 0;
    v.hitAt = now;
    v.hitAngle = Math.atan2(e.y - p.y, e.x - p.x);
    // 번쩍·멈춤: 같은 적은 flashEveryMs마다, 보스·정예는 큰 한 방만
    const heavy = e.kind === 'boss' || !!e.elite;
    const ec = V.eyeComfort;
    const flashing = [...this.enemies.values()].filter((o) => o.flashAt !== undefined && now - o.flashAt < hf.flashMs).length;
    if (flashing < ec.flashMax && (v.flashAt ?? -Infinity) + hf.flashEveryMs <= now && (!heavy || (ref > 0 && amount >= ref * hf.heavyRatio))) v.flashAt = now;
    if ((v.hitFxAt ?? -Infinity) + hf.fxEveryMs > now) return;
    // 눈 피로: 타격 불꽃·충격파는 동시에 hitFxMax개, hitFxWindowMs마다 hitFxPerWindow개까지
    const recent = this.hitFx.filter((h) => (this.world.time - h.start) * 1000 < ec.hitFxWindowMs).length;
    if (this.hitFx.length >= ec.hitFxMax || recent >= ec.hitFxPerWindow) return;
    v.hitFxAt = now;
    const scale = ref > 0 ? Math.min(hf.maxScale, Math.max(hf.minScale, 0.8 + 0.35 * Math.log10(Math.max(1e-3, amount / ref) * 10))) : 1;
    this.hitFx.push({ x, y: y - this.bodyHeight(e) / 2, angle: v.hitAngle, scale, start: this.world.time });
  }

  /** 판정 순간의 적 공격을 모음 (보스 공격은 작은 흔들림) */
  private collectAttackImpacts(): void {
    const im = V.threat.impact;
    for (const impact of this.world.drainAttackImpacts()) {
      this.attackImpacts.push({ impact, start: this.world.time });
      if (impact.boss) this.cameras.main.shake(im.bossShakeMs, im.bossShake);
    }
  }

  /** 적 공격 판정 이펙트: 예고 범위가 잠깐 번쩍이고, 그 자리에 실제 공격 그림이 떨어짐 (이펙트 투명도 옵션과 무관하게 항상 보임) */
  private drawAttackImpacts(): void {
    const im = V.threat.impact;
    const now = this.world.time;
    const g = this.impactG;
    g.clear();
    this.attackImpacts = this.attackImpacts.filter((a) => now - a.start < im.duration);
    let used = 0;
    for (const { impact: t, start } of this.attackImpacts) {
      const a = t.attack;
      const age = now - start;
      const r = (a.radius ?? 0) * t.scale;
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
        if (a.shape === 'circle') g.fillCircle(t.x, t.y, r);
        else if (a.shape === 'ring') g.lineStyle(r - (a.inner ?? 0) * t.scale, c, alpha).strokeCircle(t.x, t.y, ((a.inner ?? 0) * t.scale + r) / 2);
        else if (a.shape === 'cone') {
          const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
          g.slice(t.x, t.y, r, t.angle - half, t.angle + half).fillPath();
        } else if (a.shape === 'safe') {
          const ar = this.world.config.arena;
          g.fillRect(0, 0, ar.width, ar.height);
        } else {
          const from = a.centered ? -len / 2 : 0;
          g.lineStyle(width, c, alpha).lineBetween(t.x + Math.cos(t.angle) * from, t.y + Math.sin(t.angle) * from, t.x + Math.cos(t.angle) * (from + len), t.y + Math.sin(t.angle) * (from + len));
        }
      }
      // 실제 공격 그림
      const key: string | undefined = im.byAttack[a.id] ?? (im.fx as Record<string, string>)[a.shape];
      const fx = key ? V.fx[key] : undefined;
      if (!fx) continue;
      while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
      const s = this.impactPool[used++]!;
      const base = { key, t: age / im.duration, color: '#ffffff', alpha: 1 };
      const v: Visual =
        a.shape === 'cone'
          ? { ...base, shape: 'cone', x: t.x, y: t.y, radius: r, angle: t.angle, spread: ((a.angleDeg ?? 0) * Math.PI) / 180 }
          : a.shape === 'line'
            ? { ...base, shape: 'line', x1: t.x - (a.centered ? (Math.cos(t.angle) * len) / 2 : 0), y1: t.y - (a.centered ? (Math.sin(t.angle) * len) / 2 : 0), x2: t.x + Math.cos(t.angle) * (a.centered ? len / 2 : len), y2: t.y + Math.sin(t.angle) * (a.centered ? len / 2 : len), width }
            : { ...base, shape: 'circle', x: t.x, y: t.y, radius: im.outlineFx.includes(key!) ? r : Math.min(r, im.maxFxRadius), angle: 0 };
      this.placeFx(s, v, fx);
      const fade = base.t > FADE_FROM ? 1 - (base.t - FADE_FROM) / (1 - FADE_FROM) : 1;
      s.setAlpha(fx.alpha * fade);
    }
    // 위험 지대 (불길·지뢰·회전 빔·퍼지는 충격파): 남은 동안 채움, 공격별 반복 그림
    const tv = V.threat;
    const hc = hex(tv.telegraphColor);
    for (const h of this.world.hazards) {
      const a = h.attack;
      const life = Math.min(1, (h.until - now) / 0.3);
      const alpha = tv.hazardAlpha * life * (0.8 + 0.2 * Math.sin(now * 12));
      g.fillStyle(hc, alpha).lineStyle(1.5, hc, Math.min(1, alpha * 3));
      if (a.shape === 'circle') g.fillCircle(h.x, h.y, h.radius).strokeCircle(h.x, h.y, h.radius);
      else if (a.shape === 'ring') g.lineStyle(Math.max(2, h.radius - h.inner), hc, alpha * 2).strokeCircle(h.x, h.y, (h.radius + h.inner) / 2);
      else if (a.shape === 'cone') {
        const half = ((a.angleDeg ?? 0) * Math.PI) / 360;
        g.slice(h.x, h.y, h.radius, h.angle - half, h.angle + half).fillPath();
      } else if (a.shape === 'line') {
        const len = (a.length ?? 0) * h.scale;
        const from = a.centered ? -len / 2 : 0;
        g.lineStyle((a.width ?? 0) * h.scale, hc, alpha * 2).lineBetween(h.x + Math.cos(h.angle) * from, h.y + Math.sin(h.angle) * from, h.x + Math.cos(h.angle) * (from + len), h.y + Math.sin(h.angle) * (from + len));
      }
      const fxKey = tv.hazardFx[a.id];
      const fx = fxKey ? V.fx[fxKey] : undefined;
      if (!fx) continue;
      while (this.impactPool.length <= used) this.impactPool.push(this.add.sprite(0, 0, fx.sheet));
      const s = this.impactPool[used++]!;
      this.placeFx(s, { key: fxKey!, age: now - h.start, t: 0, color: '#ffffff', alpha: 1, shape: 'circle', x: h.x, y: h.y, radius: h.radius, angle: 0 }, fx);
      s.setAlpha(fx.alpha * life);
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
    if (boss) {
      g.lineStyle(1, hex(gm.droneTint), gm.shieldAlpha * 0.6);
      for (const d of enemies.filter((e) => e.tag === 'drone')) g.lineBetween(d.x, d.y - 10, boss.x, boss.y - this.bodyHeight(boss) / 2);
    }
  }

  /** 적 공격 예고: 범위 테두리 + 판정까지 차오르는 채움. 적은 예고 동안 공격 동작을 한 번 재생 (판정 순간에 끝남) */
  private drawTelegraphs(): void {
    const g = this.telegraphG;
    g.clear();
    const tv = V.threat;
    const c = hex(tv.telegraphColor);
    const now = this.world.time;
    const live = new Set<number>();
    for (const t of this.world.telegraphs) {
      live.add(t.id);
      const a = t.attack;
      const k = Math.min(1, Math.max(0, (now - t.start) / Math.max(0.01, t.at - t.start)));
      const r = (a.radius ?? 0) * t.scale;
      g.lineStyle(1.5, c, tv.outlineAlpha);
      if (a.shape === 'circle') {
        g.strokeCircle(t.x, t.y, r);
        g.fillStyle(c, tv.fillAlpha).fillCircle(t.x, t.y, r * k);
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
      // 적 공격 동작: 예고 시간에 맞춰 한 번
      if (!this.attackAnimFor.has(t.id)) {
        this.attackAnimFor.set(t.id, t.enemyId);
        const e = this.world.enemies.find((x) => x.id === t.enemyId);
        const view = e && this.enemies.get(e.id);
        const base = e && V.enemies.attackSheets[e.type];
        if (e && view && base) {
          const p = this.world.player;
          const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x), (d) => !!manifest[`${base}_${d}`]);
          const key = `${base}_${dir}`;
          view.attackUntil = now + (t.at - t.start);
          view.sprite.setFlipX(flip).play({ key: `${key}:attack`, frameRate: manifest[key]!.frames / Math.max(0.05, t.at - t.start), repeat: 0 });
        }
      }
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
    if (hurt) this.player.setTint(hex(V.threat.hurtTint));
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

  /** 적 몸통 높이 (발에서 머리까지, 시트 프레임 중 실제 몸이 차지하는 부분) */
  private bodyHeight(e: SimEnemy): number {
    const key = enemySheet(V, e.type, 'down');
    const meta = manifest[key]!;
    return (meta.frameHeight / densityOf(key)) * (meta.originY ?? 1) * LOCK_ON_BODY_RATIO;
  }

  /** 적 몸에 붙는 연출을 그 적의 몸통 중심(조준 괄호 상자의 중심)만큼 올림 */
  private liftToBody(v: Visual): Visual {
    if (v.playerBody) {
      const dy = (V.player.bodyHeight / 2) * v.playerBody;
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
    }
    this.enemies.clear();
  }

  private enemyView(e: SimEnemy): EnemyView {
    let v = this.enemies.get(e.id);
    if (!v) {
      const key = enemySheet(V, e.type, 'down');
      const sprite = this.add.sprite(e.x, e.y, key).setOrigin(0.5, manifest[key]!.originY ?? 1).setScale(1 / densityOf(key));
      const barFrame = this.add.image(e.x, e.y, 'ui_enemy_bar_frame').setDepth(DEPTH.fx + 2);
      v = { sprite, barFrame, lastX: e.x, lastY: e.y };
      const bc = V.bossClarity;
      if (bc.outlineKinds.includes(e.kind)) {
        // 외곽 빛만(그림 자체는 그리지 않음) 이펙트 위에 → 이펙트 속에서도 실루엣이 보임
        const outline = this.add.sprite(e.x, e.y, key).setOrigin(0.5, manifest[key]!.originY ?? 1).setScale(1 / densityOf(key)).setDepth(DEPTH.fx + 1).setAlpha(bc.outlineAlpha);
        outline.enableFilters();
        outline.filters!.internal.addGlow(hex(bc.outlineColor), bc.outlineStrength, 0, 1, true, bc.outlineQuality, bc.outlineDistance);
        v.outline = outline;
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
        this.enemies.delete(id);
      }
    }
    for (const e of this.world.enemies) {
      const v = this.enemyView(e);
      v.sprite.setVisible(e.alive);
      if (!e.alive) v.flash?.setVisible(false);
      v.outline?.setVisible(e.alive);
      v.barFrame.setVisible(false);
      if (!e.alive) continue;
      const moving = Math.hypot(e.x - v.lastX, e.y - v.lastY) > MOVE_EPSILON;
      v.lastX = e.x;
      v.lastY = e.y;
      const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x), (d) => !!manifest[enemySheet(V, e.type, d)]);
      const key = enemySheet(V, e.type, dir);
      const scale = (1 / densityOf(key)) * (e.sizeScale ?? 1);
      // 타격감: 맞은 직후 공격 방향으로 밀렸다 돌아옴 (그림만)
      const hf = V.hitFeel;
      const sinceHit = v.hitAt === undefined ? Infinity : this.time.now - v.hitAt;
      const sinceFlash = v.flashAt === undefined ? Infinity : this.time.now - v.flashAt;
      const heavy = e.kind === 'boss' || !!e.elite;
      const kb = sinceHit < hf.hitstopMs * 2 ? (heavy ? hf.heavyKnockback : hf.knockback) * (1 - sinceHit / (hf.hitstopMs * 2)) : 0;
      const ox = Math.cos(v.hitAngle ?? 0) * kb;
      const oy = Math.sin(v.hitAngle ?? 0) * kb * 0.5;
      v.sprite.setPosition(e.x + ox, e.y + oy).setFlipX(flip).setDepth(DEPTH.actor + e.y).setScale(scale);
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
                  : null;
      // 맞은 직후 잠깐 하얗게
      v.sprite.setTintMode(Phaser.TintModes.MULTIPLY);
      if (tint) v.sprite.setTint(hex(tint));
      else v.sprite.clearTint();
      // 맞은 직후 잠깐 흰빛 (원래 색에 반쯤 섞음: 흰 덮개 그림을 같은 자리에 더해 그림)
      this.drawHitFlash(v, sinceFlash < hf.flashMs ? hf.flashAlpha * (1 - sinceFlash / hf.flashMs) : 0);
      const cloak = enemyTypes[e.type]?.traits?.cloak;
      v.sprite.setAlpha(cloak && Math.hypot(p.x - e.x, p.y - e.y) > cloak.distance ? V.threat.cloakAlpha : 1);
      if ((v.attackUntil ?? 0) <= this.world.time) v.sprite.play(`${key}:${moving ? 'walk' : 'idle'}`, true);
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
      const top = e.y - ((manifest[key]!.frameHeight / densityOf(key)) * (manifest[key]!.originY ?? 1)) * 0.78;
      // 틀 그림 대신 선명한 도형 (바탕 + 채움 + 테두리)
      v.barFrame.setVisible(false);
      const inner = frame.frameWidth - ENEMY_BAR_INSET.x * 2;
      const bh = frame.frameHeight - ENEMY_BAR_INSET.y * 2;
      const by = top - bh / 2;
      g.fillStyle(hex(V.crispUi.barFill), 0.85).fillRect(e.x - inner / 2 - 1, by - 1, inner + 2, bh + 2);
      g.fillStyle(0xff3b4e, 1).fillRect(e.x - inner / 2, by, inner * Math.max(0, e.hp / e.maxHp), bh);
      g.lineStyle(1, 0x000000, 0.8).strokeRect(e.x - inner / 2 - 1.5, by - 1.5, inner + 3, bh + 3);
    }
    const showBoss = !!boss;
    this.bossFrame.setVisible(showBoss);
    this.bossFill.setVisible(false);
    this.bossName.setVisible(showBoss);
    this.bossLines.setVisible(showBoss);
    if (boss) this.bossName.setText(this.world.mode.groups.find((gr) => gr.sprite === boss!.type)?.name ?? '');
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
      if (!im) continue;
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
    const y = p.y - V.player.bodyHeight - s.offsetY;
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
        const y = p.y - V.player.bodyHeight / 2 + uy * (cfg.reversalSpacing * cfg.reversalArrows + off);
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
    const f = this.camFocus?.alive ? this.camFocus : undefined;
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
    if (this.world.isDashing()) this.dashCamUntil = this.world.time + V.camera.dashHold;
    const lerp = this.world.time < this.dashCamUntil ? V.camera.dashLerp : V.camera.followLerp;
    this.cameras.main.setLerp(lerp, lerp);
    this.textCam.setLerp(lerp, lerp);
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
    const p = this.player;
    const img = this.add
      .image(p.x, p.y, p.texture.key, p.frame.name)
      .setOrigin(p.originX, p.originY)
      .setScale(p.scaleX, p.scaleY)
      .setFlipX(p.flipX)
      .setDepth(p.depth - 1)
      .setTint(hex(cfg.tints[g.ultId] ?? '#ffffff'))
      .setTintMode(Phaser.TintModes.FILL)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(cfg.alpha);
    this.tweens.add({ targets: img, alpha: 0, duration: cfg.life * 1000, onComplete: () => img.destroy() });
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
      .setPosition(p.x, p.y - V.player.bodyHeight - bc.offsetY);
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
  private walkWhileCasting(last: { skillId: string; ultimateId?: string }): boolean {
    const p = this.world.player;
    if (!p.moving || last.ultimateId) return false;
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
    let used = 0;
    let phantoms = 0;
    const buff = this.world.ultimateBuff;
    const buffMap = buff ? V.ultimate.buffFx[buff.ultId] : undefined;
    for (const effect of this.world.effects) {
      for (const raw of effect.visuals(this.world)) {
        if (raw.ghost) {
          this.drawPhantom(phantoms++, raw);
          continue;
        }
        const v = this.liftToBody(raw);
        if (v.key && V.hidden.includes(v.key)) continue;
        // 궁극기 버프 중이면 그 버프의 그림, 아니면 장착한 무기의 세팅별 변형이 있으면 그 그림
        const buffKey = v.key && buffMap ? buffMap[v.key] : undefined;
        const fx = buffKey ? V.fx[buffKey] : v.key ? fxFor(V, v.key, this.controller.evaluation?.weapon) : undefined;
        if (fx) this.placeFx(this.fxSprite(used++), v, fx);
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
      const y = p.y - (V.player.bodyHeight / 2) * c.def.lift;
      const t = (now - c.start) / Math.max(1e-6, c.until - c.start);
      const base = { key: c.def.fx, t, age: now - c.start, color: '#ffffff', alpha: 1 };
      const v: Visual =
        c.def.shape === 'cone'
          ? { ...base, shape: 'cone', x: p.x, y, radius: c.def.radius, angle: c.angle, spread: Math.PI / 2 }
          : { ...base, shape: 'circle', x: p.x, y, radius: c.def.radius, angle: c.def.rotate ? c.angle : 0 };
      this.placeFx(this.fxSprite(used++), v, fxFor(V, c.def.fx, this.controller.evaluation?.weapon)!);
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
    for (let i = phantoms; i < this.phantomPool.length; i++) this.phantomPool[i]!.setVisible(false);
  }

  /**
   * 이펙트가 보스 몸 상자를 가리는 비율(겹친 넓이 ÷ 보스 몸 넓이)만큼 투명도 배율을 낮춤: 다 가리면 bossClarity.coverAlpha.
   * 작은 타격 표시는 조금, 보스를 덮는 큰 이펙트는 많이 투명해짐
   */
  private bossCoverFade(r: Phaser.Geom.Rectangle): number {
    const b = this.bossBody!;
    const w = Math.max(0, Math.min(r.right, b.right) - Math.max(r.x, b.x));
    const h = Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.y, b.y));
    const cover = Math.min(1, (w * h) / Math.max(1, b.width * b.height));
    return 1 - (1 - V.bossClarity.coverAlpha) * cover;
  }

  private fxSprite(i: number): Phaser.GameObjects.Sprite {
    while (this.fxPool.length <= i) this.fxPool.push(this.add.sprite(0, 0, Object.values(V.fx)[0]!.sheet));
    return this.fxPool[i]!;
  }

  /** 돌파 등급 이펙트 단계: 출처마다 돌파 단계 (방어구 4피스·장신구 3피스 = 그 단계 등급, 무기 = 무기 등급) */
  private breakthroughFx: Record<'armor' | 'accessory' | 'weapon', number> = { armor: 0, accessory: 0, weapon: 0 };

  private updateBreakthroughFx(ev: Evaluation): void {
    const level = (group: string, tier: number) =>
      Math.max(0, ...ev.sets.filter((st) => this.gameData.sets.get(st.setId)?.group === group && st.activeTiers.includes(tier)).map((st) => breakthroughLevel(this.gameData, st.tierGrades[tier] ?? 0)));
    const state = this.farm?.store.state;
    const weaponId = state?.loadout.weapon;
    this.breakthroughFx = {
      armor: level('armor', 4),
      accessory: level('accessory', 3),
      weapon: weaponId && state ? breakthroughLevel(this.gameData, state.grades[weaponId] ?? 0) : 0,
    };
  }

  private placeFx(s: Phaser.GameObjects.Sprite, v: Visual, fx: FxDef): void {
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
    if (v.shape === 'circle') {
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
    // 돌파 등급 이펙트 단계: 형태 변화 그림이 출처의 돌파 단계만큼 커지고 진해짐
    const btSource = v.key ? V.breakthroughFx.keys[v.key] : undefined;
    const bt = btSource ? this.breakthroughFx[btSource] : 0;
    if (bt > 0) s.setScale(s.scaleX * (1 + V.breakthroughFx.scalePerLevel * bt), s.scaleY * (1 + V.breakthroughFx.scalePerLevel * bt)).setAlpha(Math.min(1, s.alpha * (1 + V.breakthroughFx.alphaPerLevel * bt)));
    // 오른쪽을 향한 그림을 왼쪽으로 돌릴 때 뒤집혀 보이지 않게
    s.setRotation(angle + offset).setFlipY(Math.cos(angle) < 0 && v.shape !== 'circle');
    // 보스 몸을 가리는 이펙트는 가린 비율만큼 투명하게 (이펙트가 많아도 보스가 보이게)
    if (this.bossBody) s.setAlpha(s.alpha * this.bossCoverFade(s.getBounds()));
    // 이펙트 투명도 옵션
    s.setAlpha(s.alpha * this.fxOpacity);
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
    for (const d of this.world.drainDamageEvents()) {
      // 캐릭터가 바라볼 방향용 (궁극기 제외, 숫자 표시 수 제한과 상관없이 모두)
      if (d.source !== 'ultimate') this.recentHits.set(d.enemyId, d.time);
      if (d.source !== 'ultimate' && this.run && !this.runFinish) this.runDamage += d.amount;
      this.onEnemyHit(d.enemyId, d.amount, d.x, d.y);
      // 합계는 시전 1회 기준 (잔상·잔영 재시전도 원래 시전으로, 궁극기는 한 번의 모든 피해)
      this.addToTotal(d.meta?.rootCastId ?? d.meta?.castId, d.meta?.skillId, d.enemyId, d.amount, d.x, d.y, !!d.bonus, d.source === 'ultimate');
      if (this.activeDamageTexts >= MAX_DAMAGE_TEXTS) continue;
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
    const huds: Phaser.Geom.Rectangle[] = [];
    if (this.bossFrame.visible) huds.push(Phaser.Geom.Rectangle.Union(Phaser.Geom.Rectangle.Union(this.bossFrame.getBounds(), this.bossName.getBounds()), this.bossLines.getBounds()));
    huds.push(this.info.getBounds());
    if (this.timerText.visible) huds.push(Phaser.Geom.Rectangle.Union(this.timerText.getBounds(), this.killText.getBounds()));
    if (this.feed.length) huds.push(new Phaser.Geom.Rectangle(V.view.width - 4 - FEED.width, FEED.top, FEED.width, this.feed.length * FEED.step));
    for (const s of this.slots) huds.push(s.frame.getBounds());
    for (const r of huds) {
      const left = r.x + view.x - pad;
      const right = r.right + view.x + pad;
      const top = r.y + view.y - pad;
      const bottom = r.bottom + view.y + pad;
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
    this.bossLines.setText(`×${lines}   ${((hp / boss.maxHp) * 100).toFixed(1)}%`).setColor(lines > 0 ? bb.colors[(lines - 1) % bb.colors.length]! : '#ffffff');
    // 전체 체력 막대 + 단계 전환 지점
    let ny = V.hud.bossBarTop + manifest.ui_bar_frame!.frameHeight - BOSS_BAR_INSET.y + 1;
    g.fillStyle(0x05060c, 0.75).fillRect(x, ny, bb.width, bb.totalHeight);
    g.fillStyle(hex(bb.totalColor), 0.9).fillRect(x, ny, bb.width * (hp / boss.maxHp), bb.totalHeight);
    const phases = this.run?.dungeon.kind === 'duel' ? this.run.dungeon.duel.phases : [];
    for (const ph of phases) g.fillStyle(hex(bb.phaseMarkColor), 0.9).fillRect(x + bb.width * ph.at - 0.5, ny - 1, 1, bb.totalHeight + 2);
    ny += bb.totalHeight + 1;
    return ny;
  }

  /**
   * 던전 기믹 HUD: 보스 체력바 바로 아래 그로기 게이지(그로기 중에는 남은 시간), 단계 보호막이 있으면 그 아래 남은 시간,
   * 물결이 들어오는 쪽 화면 가장자리 화살표
   */
  private drawGimmickHud(g: Phaser.GameObjects.Graphics): void {
    const run = this.run;
    const gm = V.run.gimmick;
    const boss = this.bossFrame.visible ? this.world.enemies.find((e) => e.alive && e.kind === 'boss') : undefined;
    let y = V.hud.bossBarTop + manifest.ui_bar_frame!.frameHeight - BOSS_BAR_INSET.y + 1;
    if (boss) y = this.drawBossBar(g, boss);
    if (run && this.bossFrame.visible) {
      const w = V.bossBar.width;
      const x = V.view.width / 2 - w / 2;
      // 무력화 게이지: 100%에서 때릴수록 깎이고, 0이 되면 그로기. 그로기 중에는 반짝이며 다시 참
      const groggy = run.gimmicks.find((x2) => x2.type === 'groggy');
      if (groggy && groggy.type === 'groggy') {
        const left = run.groggyUntil - run.time;
        const down = left > 0;
        const k = down ? 1 - left / groggy.duration : 1 - Math.min(1, run.groggyGauge);
        const blink = down ? 0.55 + 0.45 * Math.abs(Math.sin(this.time.now / 1000 * Math.PI * V.bossBar.groggyBlinkHz)) : 0.85;
        g.fillStyle(0x05060c, 0.75).fillRect(x, y, w, gm.gaugeHeight);
        g.fillStyle(hex(down ? '#ffffff' : gm.groggyColor), blink).fillRect(x, y, w * k, gm.gaugeHeight);
        y += gm.gaugeHeight + 1;
      }
      const ps = run.gimmicks.find((x2) => x2.type === 'phaseShield');
      if (ps && ps.type === 'phaseShield' && run.shieldDeadline !== null) {
        const k = Math.max(0, (run.shieldDeadline - run.time) / ps.window);
        g.fillStyle(hex(gm.shieldColor), 0.9).fillRect(x, y, w * k, gm.gaugeHeight);
      }
    }
    // 물결 화살표: 화면 가운데에서 들어오는 방향으로 가장자리 안쪽
    const arrow = this.surgeArrow;
    if (arrow && this.game.loop.time < arrow.until) {
      const cx = V.view.width / 2;
      const cy = V.view.height / 2;
      const ux = Math.cos(arrow.angle);
      const uy = Math.sin(arrow.angle);
      const reach = Math.min((V.view.width / 2 - SURGE_ARROW_MARGIN) / Math.max(1e-6, Math.abs(ux)), (V.view.height / 2 - SURGE_ARROW_MARGIN) / Math.max(1e-6, Math.abs(uy)));
      const tipX = cx + ux * reach;
      const tipY = cy + uy * reach;
      const blink = Math.floor(this.game.loop.time / SURGE_ARROW_BLINK_MS) % 2 === 0 ? 1 : 0.5;
      const s = SURGE_ARROW_SIZE;
      g.fillStyle(hex(gm.surgeArrowColor), blink).fillTriangle(
        tipX,
        tipY,
        tipX - ux * s - uy * s * 0.6,
        tipY - uy * s + ux * s * 0.6,
        tipX - ux * s + uy * s * 0.6,
        tipY - uy * s - ux * s * 0.6,
      );
    } else this.surgeArrow = null;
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
    // 첫 줄: 던전이면 진행 상황, 훈련장이면 배치 (정비소 키는 파밍이 있을 때만)
    const run = this.run;
    const exit = this.farm ? `정비소 [${cfg.controls.exitToHub}]  ` : '';
    const where = run ? this.runStatus(run) : `${this.farm ? '훈련장 · ' : ''}${world.mode.name} [${modeKeys}]`;
    this.keysText.setVisible(!!run);
    this.drawRunWidgets();
    this.updateDropFeed();
    if (run) {
      // 던전: 디버그 글 대신 짧은 상태 (이름·단계, 결투 시간·단계, 목표, DPS). 조작 안내는 오른쪽 아래
      const state = this.farm!.store.state;
      const items = targetItems(this.gameData, state);
      const d = run.dungeon;
      this.info.setText([
        `${d.name} · ${run.difficulty.name}`,
        // 결투: 남은 제한 시간 (넘기면 실패)
        ...(d.kind === 'duel' ? [`⏱ 남은 ${formatTime(Math.max(0, d.duel.timeLimit - run.time))}${run.phase > 0 ? `  ·  ${d.duel.phases[run.phase - 1]!.name}` : ''}`] : []),
        ...(items.length ? [`목표 ${items.filter((id) => state.owned.includes(id)).length}/${items.length}`] : []),
        `DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}`,
      ]);
      this.keysText.setText([`${KEY_LABELS[cfg.controls.dodge] ?? cfg.controls.dodge} 구르기  ·  ${cfg.controls.ultimateKey} 궁극기`, `${cfg.controls.autoRotation} 자동 ${on(this.autoRotation)}  ·  ${cfg.controls.exitToHub} 정비소`]);
    } else this.info.setText([
      where,
      `${exit}이펙트 ${Math.round(this.fxOpacity * 100)}% [${cfg.controls.toggleFxOpacity}]  패널 [${cfg.controls.togglePanel}]  적 이동 ${on(world.enemyMovement)} [${cfg.controls.toggleEnemyMovement}]`,
      `자동 ${on(this.autoRotation)} [${cfg.controls.autoRotation}]  자동 이동 ${on(this.autoMove)} [${cfg.controls.autoMove}]  ${run ? `체력 ${Math.ceil(world.player.hp)}  구르기 [${KEY_LABELS[cfg.controls.dodge] ?? cfg.controls.dodge}]` : `적 공격 ${on(world.threats)} [${cfg.controls.toggleThreat}]`}`,
      `실시간 DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}  ${cfg.dpsWindow}초 평균 ${this.num(measured)} (${world.meterSpan().toFixed(0)}초)`,
      `${compare}  [${cfg.controls.resetMeter} 초기화]  숫자 ${this.numberFormat === 'full' ? '전체' : 'K·M·B'} [${cfg.controls.toggleNumberFormat}]`,
    ]);

    // 슬롯: 준비 / 시전 중 / 쿨타임 (어두운 덮개가 남은 비율만큼)
    const g = this.hudG;
    g.clear();
    // 체력바 (적 공격이 켜져 있을 때): 스킬 슬롯 위 가운데
    const p = world.player;
    this.moveCdText.setVisible(false);
    if (world.threats || p.dead) {
      const tv = V.threat;
      const slotTop = V.view.height - V.hud.bottomMargin - manifest.ui_slot_ready!.frameHeight;
      const bx = V.view.width / 2 - tv.hpBarWidth / 2;
      const by = slotTop - tv.hpBarGap - tv.hpBarHeight;
      g.fillStyle(hex(tv.hpBackColor), 1).fillRect(bx, by, tv.hpBarWidth, tv.hpBarHeight);
      g.fillStyle(hex(tv.hpColor), 1).fillRect(bx, by, tv.hpBarWidth * (p.hp / p.maxHp), tv.hpBarHeight);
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
    this.drawGimmickHud(g);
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
      if (s.ultimate) {
        // 궁극기: 같은 방향의 무기와 보조무기를 끼면 그 방향 궁극기, 아니면 기본 궁극기
        const left = controller.ultimateCooldownLeft(world);
        const ultIcon = ult ? V.ultimateIcons[ult.def.id] : undefined;
        if (ultIcon) s.icon?.setTexture(ultIcon);
        s.icon?.setVisible(!!ultIcon).setAlpha(left > 0 ? 0.45 : 1);
        s.label.setText(ult && !ultIcon ? `${s.key} ${ult.def.name.slice(0, 2)}` : s.key);
        slotFrame(s, !ult || left > 0 ? cu.slotCooldown : cu.slotActive, ult ? 1 : 0.5);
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
      }
      if (!s.skillId) {
        slotFrame(s, cu.slotEmpty, 0.5);
        continue;
      }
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
   * 주력 스킬: 장비를 가장 많이 투자한 스킬 (같으면 지금 상황의 로테이션 DPS가 큰 쪽).
   * 그 스킬을 겨냥한 장비가 하나도 없으면 표시하지 않음 (기본 DPS가 높은 스킬이 저절로 주력이 되지 않게).
   */
  private mainSkillId(): string | undefined {
    const ev = this.controller.evaluation;
    if (!ev) return undefined;
    const usage = ev.scenarios.find((s) => s.scenario.id === this.world.mode.scenario)?.rotation.usage ?? [];
    const dps = (id: string) => usage.find((u) => u.skillId === id)?.dps ?? 0;
    let best: string | undefined;
    for (const [id, n] of Object.entries(ev.investment)) {
      const b = best ? ev.investment[best]! : 0;
      if (n > b || (n === b && best && dps(id) > dps(best))) best = id;
    }
    return best;
  }
}
