import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import { sandboxConfig } from '../sim/config';
import { pickTargets } from '../sim/cast';
import { SkillController, type AimAssistTarget } from '../sim/controller';
import { combatMovementInput } from '../sim/movement';
import { World, type SimEnemy, type Visual } from '../sim/world';
import { DAMAGE_FORMATS, densityOf, directionOf, formatDamage, enemySheet, fxFor, manifest, playerSheet, skillIcon, visualsConfig as V, type CastFxDef, type DamageFormat, type FxDef } from './visuals';

/**
 * 탑다운 전투 샌드박스 (화면 담당).
 * 전투 판정은 sim/의 World가 하고, 이 씬은 입력을 넘기고 상태를 그리기만 합니다.
 * 스킬 최종 수치는 장비가 바뀔 때 applyEvaluation으로만 받습니다.
 * 그림은 data/visuals.json 설정과 public/assets/sprites(tools/art/process.mjs가 만든 시트)를 씁니다.
 */

const MAX_DAMAGE_TEXTS = 40;
/** 한 번 재생하는 연출이 사라지기 시작하는 진행도 */
const FADE_FROM = 0.7;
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

const DEFAULT_TEXT_COLOR = '#e8ecf4';
/** 궁극기 쿨타임 (data/ultimates.json) */
const sandboxConfig_ultimateCooldown = (data: GameData) => data.raw.ultimates.cooldown;
/** HUD에 보이는 키 이름 (Phaser 키 코드 → 화면 표시) */
const KEY_LABELS: Record<string, string> = { ONE: '1', TWO: '2', THREE: '3' };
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
  /** 이펙트 스프라이트 묶음 (매 프레임 다시 배치) */
  private fxPool: Phaser.GameObjects.Sprite[] = [];
  private slots: SlotView[] = [];
  private info!: Phaser.GameObjects.Text;
  private bossFrame!: Phaser.GameObjects.Image;
  private bossFill!: Phaser.GameObjects.Image;
  private bossName!: Phaser.GameObjects.Text;
  /** HUD 전용 카메라 (기준 화면 좌표 그대로, 월드 카메라와 같은 배율) */
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  /** createHud 중에 만든 객체는 HUD 카메라에만, 나머지는 월드 카메라에만 그림 */
  private buildingHud = false;

  /** 공격 방향을 정할 때 보는 거리: 스킬 사거리 중 가장 긴 것 */
  private readonly maxSkillRange: number;

  constructor(private readonly gameData: GameData) {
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
    // 이전 장비로 잰 피해가 섞이지 않도록 측정 초기화 (씬 생성 전이면 world가 아직 없음)
    this.world?.resetMeter();
  }

  preload(): void {
    for (const [key, s] of Object.entries(manifest)) {
      this.load.spritesheet(key, `assets/sprites/${s.file}`, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
    }
  }

  /**
   * 화면 확대 배율 (게임 좌표 1칸 = 캔버스 몇 픽셀). 캔버스는 보이는 범위 × 그림 밀도 × 정수배(main.ts)이고
   * 카메라가 이 배율로 확대합니다. 밀도 1.5 그림은 1/1.5로 그려져 캔버스에서 도트 하나가 정수 픽셀로 찍히고,
   * 글자는 캔버스 해상도 그대로 그려져 깨지지 않습니다.
   */
  private get pixelZoom(): number {
    const integer = Math.max(1, Math.round(this.scale.width / (V.view.width * V.pixelDensity)));
    return integer * V.pixelDensity;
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
    this.createAnims();
    this.createFloor();
    this.createEnvironment();

    this.shadowG = this.add.graphics().setDepth(DEPTH.shadow);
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
    const keyNames = new Set([...Object.values(ctl.move), ...ctl.slotKeys, ctl.autoRotation, ctl.autoMove, ctl.toggleEnemyMovement, ctl.resetMeter, ctl.toggleNumberFormat, ctl.toggleFxOpacity, ...ctl.modeKeys]);
    // 키를 붙잡아(capture) 화살표로 페이지가 스크롤되지 않게 함
    this.keys = this.input.keyboard!.addKeys([...keyNames].join(','), true) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.mouse?.disableContextMenu();
  }

  /** 캐릭터 시트마다 애니메이션 (플레이어는 시트 전체, 적은 시트 안 구간별) */
  private createAnims(): void {
    for (const [key, s] of Object.entries(manifest)) {
      if (s.kind !== 'character') continue;
      for (const [name, [start, end]] of Object.entries(s.anims ?? {})) {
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
      const frame = this.add.image(x, y, 'ui_slot_ready').setDepth(DEPTH.hud);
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
    this.info.setWordWrapWidth(bx - manifest.ui_bar_frame!.frameWidth / 2 - this.info.x - INFO_GAP, true);
    this.bossFrame = this.add.image(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight / 2, 'ui_bar_frame').setDepth(DEPTH.hud);
    this.bossFill = this.add
      .image(bx - manifest.ui_bar_frame!.frameWidth / 2 + BOSS_BAR_INSET.x, h.bossBarTop + BOSS_BAR_INSET.y, 'ui_bar_fill')
      .setOrigin(0, 0)
      .setDepth(DEPTH.hud + 1);
    this.bossName = this.add.text(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight + 1, '', this.textStyle(h.fontSize)).setOrigin(0.5, 0).setDepth(DEPTH.hud);
    this.buildingHud = false;
  }

  update(_time: number, deltaMs: number): void {
    // 궁극기 마무리 순간 정지: 그동안 시간을 느리게
    const slow = this.time.now < this.hitstopUntil ? V.ultimate.hitstop.scale : 1;
    const dt = Math.min(deltaMs / 1000, 0.05) * slow;
    const cfg = sandboxConfig;
    const { world, keys } = this;
    const justDown = (name: string) => Phaser.Input.Keyboard.JustDown(keys[name]!);

    // 모드/토글
    cfg.controls.modeKeys.forEach((k, i) => {
      if (justDown(k) && cfg.modes[i]) {
        world.setMode(cfg.modes[i]!.id);
        this.clearEnemies();
      }
    });
    if (justDown(cfg.controls.toggleEnemyMovement)) world.enemyMovement = !world.enemyMovement;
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

    // 조준: 무기 방향별 자동 조준(보스 세팅 = 가장 강한 적, 파밍 세팅 = 가장 많이 모인 무리), 없으면 바라보는 방향(기본) 또는 마우스
    const assist = this.controller.aimAssist(world, this.cameras.main.worldView);
    this.camFocus = assist?.type === 'strongest' ? assist.enemy : undefined;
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
    if (justDown(cfg.controls.ultimateKey) && this.controller.tryUltimate(world, this.aimAngle)) this.startUltimateShow();

    // a 세팅 손 조작: 차징 중인 스킬 키를 누르고 있는지, 기세·미리 누른 박자 (자동 로테이션은 탭 = 아무 조작 없음)
    const charge = this.controller.charge;
    const chargeKey = charge ? cfg.controls.skillKeys[charge.skillId] : undefined;
    this.controller.chargeHeld = !this.autoRotation && !!chargeKey && down(chargeKey);
    this.controller.tick(world, dt);

    // 스킬 (Q W E A S D X 슬롯). 새로 누름은 키마다 한 번만 읽힘
    const fresh = new Map(Object.values(cfg.controls.skillKeys).map((key) => [key, justDown(key)]));
    if (this.autoRotation) {
      this.controller.autoCast(world);
    } else {
      this.castFromKeys(fresh, down);
    }
    this.startCastFx();

    world.update(dt, input);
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
    if (casting) {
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
      this.player.play(`${playerSheet(V, motion, dir)}:${motion}`, true);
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
    const key = enemySheet(V, e.kind, 'down');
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
      v.barFrame.destroy();
    }
    this.enemies.clear();
  }

  private enemyView(e: SimEnemy): EnemyView {
    let v = this.enemies.get(e.id);
    if (!v) {
      const key = enemySheet(V, e.kind, 'down');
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
    for (const e of this.world.enemies) {
      const v = this.enemyView(e);
      v.sprite.setVisible(e.alive);
      v.outline?.setVisible(e.alive);
      v.barFrame.setVisible(false);
      if (!e.alive) continue;
      const moving = Math.hypot(e.x - v.lastX, e.y - v.lastY) > MOVE_EPSILON;
      v.lastX = e.x;
      v.lastY = e.y;
      const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x), (d) => !!manifest[enemySheet(V, e.kind, d)]);
      const key = enemySheet(V, e.kind, dir);
      v.sprite.setPosition(e.x, e.y).setFlipX(flip).setDepth(DEPTH.actor + e.y);
      v.sprite.play(`${key}:${moving ? 'walk' : 'idle'}`, true);
      v.outline?.setTexture(v.sprite.texture.key, v.sprite.frame.name).setPosition(e.x, e.y).setFlipX(flip);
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
      v.barFrame.setVisible(true).setPosition(e.x, top);
      const inner = frame.frameWidth - ENEMY_BAR_INSET.x * 2;
      g.fillStyle(0xff3b4e, 1);
      g.fillRect(e.x - inner / 2, top - frame.frameHeight / 2 + ENEMY_BAR_INSET.y, inner * Math.max(0, e.hp / e.maxHp), frame.frameHeight - ENEMY_BAR_INSET.y * 2);
    }
    const showBoss = !!boss;
    this.bossFrame.setVisible(showBoss);
    this.bossFill.setVisible(showBoss);
    this.bossName.setVisible(showBoss);
    if (boss) {
      const w = manifest.ui_bar_fill!.frameWidth;
      this.bossFill.setCrop(0, 0, w * Math.max(0, boss.hp / boss.maxHp), manifest.ui_bar_fill!.frameHeight);
      this.bossName.setText(this.world.mode.groups.find((gr) => gr.sprite === 'boss')?.name ?? '');
    }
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
  private castAim(last: { aim: number; focusId?: number }): number {
    const f = last.focusId === undefined ? undefined : this.world.enemies.find((e) => e.id === last.focusId && e.alive);
    const p = this.world.player;
    return f ? Math.atan2(f.y - p.y, f.x - p.x) : last.aim;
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
      if (c.focusId !== undefined) c.angle = this.castAim({ aim: c.angle, focusId: c.focusId });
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

  private placeFx(s: Phaser.GameObjects.Sprite, v: Visual, fx: FxDef): void {
    const meta = manifest[fx.sheet]!;
    const frames = meta.frames;
    const frame =
      fx.mode === 'loop' && v.age !== undefined
        ? Math.floor(v.age * V.fxFps) % frames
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
      // 합계는 시전 1회 기준 (잔상·잔영 재시전도 원래 시전으로, 궁극기는 한 번의 모든 피해)
      this.addToTotal(d.meta?.rootCastId ?? d.meta?.castId, d.meta?.skillId, d.enemyId, d.amount, d.x, d.y, !!d.bonus, d.source === 'ultimate');
      if (this.activeDamageTexts >= MAX_DAMAGE_TEXTS) continue;
      const color = d.bonus ? dn.bonusColor : d.source === 'hit' ? '#ffffff' : (sandboxConfig.colors[d.source] ?? '#ffffff');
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
    if (this.bossFrame.visible) huds.push(Phaser.Geom.Rectangle.Union(this.bossFrame.getBounds(), this.bossName.getBounds()));
    huds.push(this.info.getBounds());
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
    this.info.setText([
      `${world.mode.name} [${modeKeys}]  이펙트 ${Math.round(this.fxOpacity * 100)}% [${cfg.controls.toggleFxOpacity}]`,
      `적 이동 ${on(world.enemyMovement)} [${cfg.controls.toggleEnemyMovement}]  자동 ${on(this.autoRotation)} [${cfg.controls.autoRotation}]  자동 이동 ${on(this.autoMove)} [${cfg.controls.autoMove}]`,
      `실시간 DPS ${this.num(world.measuredDps(undefined, cfg.dpsRealtimeWindow))}  ${cfg.dpsWindow}초 평균 ${this.num(measured)} (${world.meterSpan().toFixed(0)}초)`,
      `${compare}  [${cfg.controls.resetMeter} 초기화]  숫자 ${this.numberFormat === 'full' ? '전체' : 'K·M·B'} [${cfg.controls.toggleNumberFormat}]`,
    ]);

    // 슬롯: 준비 / 시전 중 / 쿨타임 (어두운 덮개가 남은 비율만큼)
    const g = this.hudG;
    g.clear();
    const last = controller.lastCast;
    const main = this.mainSkillId();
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
        s.frame.setTexture(!ult ? 'ui_slot_cooldown' : left > 0 ? 'ui_slot_cooldown' : 'ui_slot_active').setAlpha(ult ? 1 : 0.5);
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
        s.frame.setTexture('ui_slot_cooldown').setAlpha(0.5);
        continue;
      }
      const left = controller.cooldownLeft(world, s.skillId);
      const total = controller.evaluation?.skills.find((x) => x.skillId === s.skillId)?.stats.cooldown ?? 0;
      const casting = last && last.skillId === s.skillId && world.time < last.at + last.castTime;
      s.frame.setTexture(casting ? 'ui_slot_active' : left > 0 ? 'ui_slot_cooldown' : 'ui_slot_ready').setAlpha(1);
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
