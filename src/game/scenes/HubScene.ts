import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import { resolveBuild, type GameData } from '../../core/data/gameData';
import type { ItemDef, ItemGrades, Loadout } from '../../core/data/types';
import { describeModifier } from '../../core/items/describe';
import { itemFocusLabel, setFocusLabel } from '../../core/items/labels';
import { breakthroughLevel, equip, getAwakenings, getSetStatuses, itemGradeAttack } from '../../core/items/loadout';
import { evaluate } from '../../core/combat/evaluate';
import { BEHAVIORS } from '../../core/combat/behaviors';
import { activeGimmicks, affinityDps, masteryGoal, masteryMet, masteryReward, estimateClear, stageAffinity, stageAffinityScale, capGrade, duelBoss, requiredGrade, sweepChestRolls, sweepChestShards, sweepGroups, duelClearRolls, type DungeonDef } from '../../core/loot/dungeons';
import {
  capRequirement,
  difficultyUnlocked,
  bulkDismantle,
  bulkDismantlePlan,
  dismantleBlocked,
  dismantleItem,
  equippedAverageGrade,
  ownedGrade as ownedGradeOf,
  equipOwned,
  exchangeCost,
  exchangeItem,
  gradeCap,
  gradeShards,
  promoteCost,
  promoteWithResonance,
  resonancePartners,
  loadPreset,
  savePreset,
  shardsToNextExchange,
  targetItems,
  targetSetups,
  unownedEquipped,
  type ProgressState,
} from '../../core/progress/progress';
import type { ProgressStore } from '../progressStore';
import { MODULE_GROUP } from '../../core/data/validate';
import { awakeningGains, formatTime, gradedName, gradeInfo, hexColor } from './farmUi';
import { cutRect, drawItemCell } from './itemCell';
import { formatDamage, manifest, playerSheet, skillIcon, visualsConfig as V } from './visuals';
import { applyAppearance, DYE_REGIONS, loadAppearance, saveAppearance, type AppearanceChoice } from '../appearance';

/**
 * 정비소 (거점 화면). 마우스로 조작, 숫자 키 1·2·3으로 탭 전환.
 * - 장비: 가운데 캐릭터 둘레의 장비 칸 9개(테두리 = 등급), 오른쪽 인벤토리 격자(누르면 장착, 장착 중이면 해제),
 *   마우스를 올리면 툴팁 카드(등급·효과·세트, 장착하면 상황별 DPS ▲▼), 세트 진행 점, 프리셋.
 * - 강화: 장비를 골라 등급 사다리·공명 짝·승급/교환/분해 (두 번 눌러 확정).
 * - 던전: 목표 세팅, 던전 카드(그림, 단계 노드 9개, 권장 전투력, 보상, 기믹, 기록, 입장).
 * 상태 규칙은 core/progress, 저장은 ProgressStore. 화면 설정은 data/visuals.json hub.
 */

type Tab = 'equip' | 'forge' | 'dungeon';

/** 화면 입장 콜백 (DungeonScene이 받음) */
export interface HubHooks {
  enterDungeon: (dungeonId: string, difficultyId: string) => void;
  enterTraining: () => void;
}

// ── 배치 (기준 화면 640×360 좌표) ─────────────────────────────
/** 위쪽 바 높이, 내용 영역, 아래 알림 줄 */
const TOP_BAR_H = 34;
const CONTENT_TOP = 40;
const CONTENT_BOTTOM = 334;
const TOAST_Y = 340;
/** 왼쪽·오른쪽 패널 */
const LEFT = { x: 8, w: 296 };
const RIGHT = { x: 312, w: 320 };
/** 장비 칸 크기와 장비창 배치 (패널 왼쪽 위 기준) */
const CELL = 34;
const CELL_GAP = 4;
const BIG_CELL = 60;
const SLOT_POS: Record<string, [number, number]> = {
  helmet: [34, 26],
  chest: [34, 66],
  gloves: [34, 106],
  boots: [34, 146],
  necklace: [228, 26],
  ring: [228, 66],
  earring: [228, 106],
  weapon: [104, 190],
  subweapon: [158, 190],
};
/** 모듈 소켓 칸 크기와 장비 칸과의 간격 (왼쪽 열·무기는 칸 바깥 왼쪽, 오른쪽 열·보조무기는 칸 바깥 오른쪽) */
const SOCKET = 18;
const SOCKET_GAP = 2;
/** 장비창 캐릭터 자리 (패널 왼쪽 위 기준) */
const HERO_POS: [number, number] = [148, 172];
/** 위쪽 바 "마지막 던전 다시" 버튼 x (조각 수 오른쪽) */
const LAST_RUN_X = 420;
/** 모듈 갈래 이름 */
const MODULE_KIND_NAME = { fire: '화력', guard: '생존', farm: '파밍' } as const;
/** 인벤토리 필터: 모듈만 */
const MODULE_FILTER = 'modules';
/** 인벤토리 격자 열 수 */
const GRID_COLS = 8;
/** 툴팁 폭, 커서와 떨어진 거리 */
const TIP_W = 196;
const TIP_GAP = 12;
/** 툴팁 수정자 최대 줄 수 */
const TIP_MAX_MODS = 7;
/** 잘린 모서리 크기 */
const CUT = 6;
/** 글자 크기 차이 */
const SMALL = 1;
/** 패널 안쪽 여백 */
const PAD = 6;
/** 숫자 굴러가는 시간(ms), 세트 단계 알림 시간(ms) */
const ROLL_MS = 600;
const NOTICE_MS = 2600;
const NOTICE_FADE_MS = 500;
/** 단계 노드 반지름과 간격 */
const NODE_R = 9;
const NODE_STEP = 30;
/** 던전 카드 그림 높이 */
const BANNER_H = 78;
/** 깊이: 툴팁과 알림은 위 */
const DEPTH_TIP = 30;
const DEPTH_NOTICE = 40;

export class HubScene extends Phaser.Scene {
  private tab: Tab = 'equip';
  /** 인벤토리·강화 목록 필터: 부위 ID 또는 'all' */
  private filter = 'all';
  /** 인벤토리 세팅 정렬: 고른 완성 세팅(빌드 ID)의 장비를 앞에 두고 테두리로 표시, 없는 장비도 흐리게 보여 줌 (null = 전체). 처음엔 목표 세팅 */
  private setupSel: string | null = null;
  private setupSelInit = false;
  /** 마지막으로 본 목표 세팅 (바뀌면 세팅 정렬을 따라 바꿈) */
  private seenTarget: string | null = null;
  /** 일괄 분해 창이 열려 있음 */
  private bulkMenu = false;
  /** 외형 창이 열려 있음, 지금 외형 (캐릭터·염색) */
  private lookMenu = false;
  private look: AppearanceChoice = loadAppearance();
  /** 일괄 분해에 모듈도 넣음 (기본은 남김) */
  private bulkModules = false;
  /** 인벤토리 정렬: 부위순 / 등급순 */
  private sortMode: 'slot' | 'grade' = 'slot';
  /** NEW 배지: 정비소가 본 적 있는 가진 장비, 새로 얻어 아직 마우스를 올리지 않은 장비 (이번 실행에서만) */
  private knownOwned: Set<string> | null = null;
  private newItems = new Set<string>();
  private scroll = 0;
  /** 강화 탭에서 고른 장비 */
  private forgeItem: string | null = null;
  /** 두 번 눌러 확정하는 동작 (승급·교환·분해): 어떤 동작이 어떤 아이템에 대기 중인지 */
  private confirm: string | null = null;
  /** 던전 탭: 던전마다 고른 단계 번호 (없으면 열린 가장 높은 단계) */
  private stageSel: Record<string, number> = {};
  private message = '';
  private objs: Phaser.GameObjects.GameObject[] = [];
  private tipObjs: Phaser.GameObjects.GameObject[] = [];
  /** 장착 미리보기 계산 결과 (장비가 바뀌면 비움) */
  private previewCache = new Map<string, Evaluation>();
  private previewGrades: ItemGrades | null = null;
  private previewFor: Loadout | null = null;
  private notice: Phaser.GameObjects.Text | null = null;
  /** 전투력 숫자: 바뀌면 굴러가며 새 값으로 */
  private shownPower: number | null = null;
  private powerTween: Phaser.Tweens.Tween | null = null;
  private powerText: Phaser.GameObjects.Text | null = null;

  constructor(
    private readonly gameData: GameData,
    private readonly store: ProgressStore,
    private readonly hooks: HubHooks,
  ) {
    super('HubScene');
  }

  private get zoom(): number {
    return this.scale.height / V.view.height;
  }

  private get c() {
    return V.hub.colors;
  }

  create(): void {
    const fit = () => {
      this.cameras.main.setSize(this.scale.width, this.scale.height).setZoom(this.zoom).centerOn(V.view.width / 2, V.view.height / 2);
      this.render();
    };
    this.cameras.main.setBackgroundColor(this.c.background);
    this.input.mouse?.disableContextMenu();
    this.scale.on(Phaser.Scale.Events.RESIZE, fit);
    this.events.on(Phaser.Scenes.Events.WAKE, () => {
      this.message = '';
      this.render();
    });
    this.store.subscribe(() => {
      if (this.scene.isActive()) this.render();
    });
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      if (this.tab === 'dungeon') return;
      this.scroll = Math.max(0, this.scroll + Math.sign(dy));
      this.render();
    });
    const tabs: Tab[] = ['equip', 'forge', 'dungeon'];
    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (this.bulkMenu || this.lookMenu)) {
        this.bulkMenu = false;
        this.lookMenu = false;
        this.render();
        return;
      }
      const n = Number(e.key);
      if (n >= 1 && n <= tabs.length) this.setTab(tabs[n - 1]!);
    });
    fit();
  }

  // ── 그리기 도우미 ──────────────────────────────────────────

  private style(size: number, color: string, bold = false): Phaser.Types.GameObjects.Text.TextStyle {
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, resolution: this.zoom, fontStyle: bold ? 'bold' : 'normal' };
  }

  private text(x: number, y: number, s: string | string[], color = this.c.text, size = V.hub.fontSize, opts: { bold?: boolean; into?: Phaser.GameObjects.GameObject[] } = {}): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, s, this.style(size, color, opts.bold));
    (opts.into ?? this.objs).push(t);
    return t;
  }

  private gfx(into = this.objs): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    into.push(g);
    return g;
  }

  private cutRect(x: number, y: number, w: number, h: number, cut = CUT): Phaser.Math.Vector2[] {
    return cutRect(x, y, w, h, cut);
  }

  /** 네온 패널: 어두운 판 + 얇은 테두리 + 위쪽 강조선 + 제목 */
  private panel(x: number, y: number, w: number, h: number, title?: string, accent = this.c.accent): void {
    const g = this.gfx();
    const pts = this.cutRect(x, y, w, h);
    g.fillStyle(hexColor(this.c.panel), 0.95).fillPoints(pts, true);
    g.lineStyle(1, hexColor(this.c.border), 1).strokePoints(pts, true, true);
    g.lineStyle(2, hexColor(accent), 0.9).lineBetween(x + CUT + 2, y + 1, x + Math.min(w * 0.35, 90), y + 1);
    if (title) {
      g.fillStyle(hexColor(accent), 1).fillRect(x + PAD, y + 7, 2, 9);
      this.text(x + PAD + 6, y + 5, title, this.c.text, V.hub.fontSize + 1, { bold: true });
    }
  }

  /**
   * 버튼: 잘린 모서리 판 + 글자. 마우스를 올리면 밝아지고 누르면 살짝 눌림.
   * variant: primary(강조), danger(빨강), normal, ghost(테두리만). w를 안 주면 글자에 맞춤
   */
  private button(
    x: number,
    y: number,
    label: string,
    onClick: () => void,
    opts: { w?: number; h?: number; variant?: 'primary' | 'danger' | 'normal' | 'ghost'; disabled?: boolean; active?: boolean; size?: number; align?: 'left' | 'right' | 'center' } = {},
  ): { x: number; y: number; w: number; h: number } {
    const c = this.c;
    const size = opts.size ?? V.hub.fontSize;
    // 판을 먼저 만들어 글자 아래에 그려지게 (화면 순서 = 만든 순서)
    const g = this.add.graphics();
    this.objs.push(g);
    const t = this.add.text(0, 0, label, this.style(size, c.text, opts.variant === 'primary')).setOrigin(0.5);
    this.objs.push(t);
    const w = opts.w ?? Math.ceil(t.width + 14);
    const h = opts.h ?? Math.ceil(t.height + 6);
    const left = opts.align === 'right' ? x - w : opts.align === 'center' ? x - w / 2 : x;
    const tone = opts.disabled ? c.dim : opts.variant === 'primary' ? c.good : opts.variant === 'danger' ? c.bad : c.accent;
    const draw = (hover: boolean, down: boolean) => {
      g.clear();
      const inset = down ? 1 : 0;
      const pts = this.cutRect(left + inset, y + inset, w - inset * 2, h - inset * 2, 4);
      const fillA = opts.active ? 0.9 : opts.variant === 'ghost' ? 0 : hover ? 0.45 : 0.22;
      g.fillStyle(hexColor(opts.active ? tone : opts.variant === 'normal' || !opts.variant ? c.hover : tone), opts.active ? fillA : opts.variant === 'normal' || !opts.variant ? (hover ? 1 : 0.85) : fillA);
      g.fillPoints(pts, true);
      g.lineStyle(1, hexColor(tone), opts.disabled ? 0.4 : hover || opts.active ? 1 : 0.7).strokePoints(pts, true, true);
    };
    draw(false, false);
    t.setPosition(left + w / 2, y + h / 2).setColor(opts.disabled ? c.dim : opts.active ? c.background : opts.variant === 'primary' ? c.good : opts.variant === 'danger' ? c.bad : c.text);
    if (!opts.disabled) {
      const z = this.add.zone(left, y, w, h).setOrigin(0).setInteractive({ useHandCursor: true });
      this.objs.push(z);
      z.on('pointerover', () => draw(true, false));
      z.on('pointerout', () => draw(false, false));
      z.on('pointerdown', () => draw(true, true));
      z.on('pointerup', () => {
        draw(true, false);
        onClick();
      });
    }
    return { x: left, y, w, h };
  }

  /** 마우스 영역 (누르기·올리기) */
  private hotspot(x: number, y: number, w: number, h: number, onClick?: () => void, onHover?: (on: boolean, p: Phaser.Input.Pointer) => void, onRight?: () => void): void {
    const z = this.add.zone(x, y, w, h).setOrigin(0).setInteractive({ useHandCursor: !!onClick || !!onRight });
    this.objs.push(z);
    // 왼쪽 클릭 = onClick, 오른쪽 클릭 = onRight (정비소는 브라우저 우클릭 메뉴를 끔)
    if (onClick || onRight) z.on('pointerup', (p: Phaser.Input.Pointer) => (p.rightButtonReleased() ? onRight?.() : onClick?.()));
    if (onHover) {
      z.on('pointerover', (p: Phaser.Input.Pointer) => onHover(true, p));
      z.on('pointermove', (p: Phaser.Input.Pointer) => onHover(true, p));
      z.on('pointerout', (p: Phaser.Input.Pointer) => onHover(false, p));
    }
  }

  private image(key: string | undefined, x: number, y: number, size: number, into = this.objs): Phaser.GameObjects.Image | null {
    if (!key || !this.textures.exists(key)) return null;
    const img = this.add.image(x, y, key, 0).setDisplaySize(size, size);
    into.push(img);
    return img;
  }

  /** 부위 짧은 이름 (아이콘이 없을 때 칸 안 글자) */
  private slotName(slotType: string): string {
    return this.gameData.slots.find((s) => s.slotType === slotType)?.name ?? slotType;
  }

  /** 장비 칸 (공통 그리기: itemCell.ts) */
  private itemCell(
    x: number,
    y: number,
    size: number,
    itemId: string | null,
    opts: { slotType?: string; grade?: number; equipped?: boolean; dim?: boolean; selected?: boolean; locked?: boolean; promotable?: boolean; isNew?: boolean; into?: Phaser.GameObjects.GameObject[] } = {},
  ): void {
    (opts.into ?? this.objs).push(...drawItemCell(this, this.gameData, x, y, size, itemId, { ...opts, resolution: this.zoom }));
  }

  private clear(list: Phaser.GameObjects.GameObject[]): void {
    for (const o of list) o.destroy();
    list.length = 0;
  }

  // ── 화면 ──────────────────────────────────────────────────

  private render(): void {
    this.clear(this.objs);
    this.clear(this.tipObjs);
    const s = this.store.state;
    const ev = this.store.evaluation();
    if (this.previewFor !== s.loadout || this.previewGrades !== s.grades) {
      this.previewCache.clear();
      this.previewFor = s.loadout;
      this.previewGrades = s.grades;
    }
    // 새로 얻은 장비 (정비소 밖에서 얻은 것, 처음 켤 때는 없음)
    if (!this.knownOwned) this.knownOwned = new Set(s.owned);
    for (const id of s.owned) if (!this.knownOwned.has(id)) {
      this.knownOwned.add(id);
      this.newItems.add(id);
    }
    this.renderTopBar(ev);
    if (this.tab === 'equip') {
      this.renderEquipment(ev);
      this.renderInventory(ev);
    } else if (this.tab === 'forge') {
      this.renderForgeList();
      this.renderForge();
    } else this.renderDungeons(ev);
    this.renderToast();
    if (this.bulkMenu && this.tab === 'forge') this.renderBulkMenu();
    if (this.lookMenu && this.tab === 'equip') this.renderLookMenu();
  }

  /** 위쪽 바: 이름, 탭(1·2·3), 훈련장, 조각, 전투력(굴러가는 숫자) */
  private renderTopBar(ev: Evaluation): void {
    const c = this.c;
    const g = this.gfx();
    g.fillStyle(hexColor(c.panel), 1).fillRect(0, 0, V.view.width, TOP_BAR_H);
    g.lineStyle(1, hexColor(c.accent), 0.5).lineBetween(0, TOP_BAR_H, V.view.width, TOP_BAR_H);
    this.text(10, 9, '정비소', c.accent, V.hub.titleSize, { bold: true });
    let x = 70;
    const tabs: [Tab, string][] = [
      ['equip', '1  장비'],
      ['forge', '2  강화'],
      ['dungeon', '3  던전'],
    ];
    for (const [id, label] of tabs) {
      const b = this.button(x, 8, label, () => this.setTab(id), { active: this.tab === id, w: 58, h: 18 });
      x += b.w + 4;
    }
    this.button(x + 6, 8, '훈련장 ▶', () => this.hooks.enterTraining(), { variant: 'primary', h: 18 });
    // 조각: 보라 마름모 + 수
    const sx = 368;
    g.fillStyle(hexColor(c.shards), 1).fillPoints([new Phaser.Math.Vector2(sx, 11), new Phaser.Math.Vector2(sx + 5, 17), new Phaser.Math.Vector2(sx, 23), new Phaser.Math.Vector2(sx - 5, 17)], true);
    this.text(sx + 9, 10, `${this.store.state.shards}`, c.shards, V.hub.fontSize + 2, { bold: true });
    // 마지막으로 들어간 던전 바로가기
    const last = this.store.lastRun;
    const ld = last && this.store.dungeons.dungeons.find((d) => d.id === last.dungeonId);
    const lf = last && this.store.dungeons.difficulties.find((d) => d.id === last.difficultyId);
    if (last && ld && lf) this.button(LAST_RUN_X, 8, `▶ 다시: ${ld.name} ${lf.name}`, () => this.hooks.enterDungeon(last.dungeonId, last.difficultyId), { variant: 'primary', h: 18, size: V.hub.fontSize - SMALL });
    // 전투력
    this.text(V.view.width - 10, 4, '전투력', c.dim, V.hub.fontSize - SMALL).setOrigin(1, 0);
    this.powerText = this.text(V.view.width - 10, 13, '', c.set, V.hub.titleSize + 1, { bold: true }).setOrigin(1, 0);
    this.rollPower(ev.combatPower);
  }

  /** 전투력 숫자가 이전 값에서 새 값으로 굴러감 (오르면 초록, 내리면 빨강으로 잠깐) */
  private rollPower(target: number): void {
    const from = this.shownPower ?? target;
    const t = this.powerText!;
    if (from === target || this.powerTween?.isPlaying()) {
      if (!this.powerTween?.isPlaying()) {
        this.shownPower = target;
        t.setText(formatDamage(target, 'short'));
      }
      return;
    }
    const up = target > from;
    this.powerTween = this.tweens.addCounter({
      from,
      to: target,
      duration: ROLL_MS,
      ease: 'Cubic.Out',
      onUpdate: (tw) => {
        this.shownPower = tw.getValue() ?? target;
        if (this.powerText?.active) this.powerText.setText(`${formatDamage(this.shownPower, 'short')} ${up ? '▲' : '▼'}`).setColor(up ? this.c.good : this.c.bad);
      },
      onComplete: () => {
        this.shownPower = target;
        if (this.powerText?.active) this.powerText.setText(formatDamage(target, 'short')).setColor(this.c.set);
      },
    });
  }

  private setTab(tab: Tab): void {
    this.tab = tab;
    this.scroll = 0;
    this.bulkMenu = false;
    this.confirm = null;
    this.message = '';
    this.render();
  }

  // ── 장비 탭 ────────────────────────────────────────────────

  /** 왼쪽: 캐릭터와 장비 칸 9개, 세트 진행, 프리셋 */
  private renderEquipment(ev: Evaluation): void {
    const c = this.c;
    const s = this.store.state;
    const px = LEFT.x;
    const py = CONTENT_TOP;
    this.panel(px, py, LEFT.w, CONTENT_BOTTOM - py, '장비');
    // 장착 장비 일괄 승급: 낮은 등급부터 조각이 되는 만큼 (두 번 눌러 확정)
    const bulk = this.bulkPromotePlan();
    const bkey = 'bulk-promote';
    // 이 일괄 승급으로 새로 각성하는 묶음 수
    const bulkAw = bulk.count > 0 ? this.awakeningLines(this.store.state, bulk.state).length : 0;
    const awTag = bulkAw > 0 ? ` · 각성 ${bulkAw}` : '';
    this.button(px + LEFT.w - PAD, py + 4, bulk.count === 0 ? '일괄 승급 (가능 없음)' : this.confirm === bkey ? `한 번 더: ${bulk.count}번 승급 ◆${bulk.cost}${awTag}` : `일괄 승급 ${bulk.count}번 ◆${bulk.cost}${awTag}`, () => this.tryBulkPromote(bkey), {
      h: 14,
      size: V.hub.fontSize - SMALL,
      variant: 'primary',
      align: 'right',
      disabled: bulk.count === 0,
    });
    // 캐릭터 (발밑 빛 원 + 대기 동작)
    const g = this.gfx();
    const [hx, hy] = HERO_POS;
    g.fillStyle(hexColor(c.accent), 0.08).fillEllipse(px + hx, py + hy, 96, 26);
    g.lineStyle(1, hexColor(c.accent), 0.35).strokeEllipse(px + hx, py + hy, 96, 26);
    applyAppearance(this, this.look);
    const heroKey = playerSheet(V, 'idle', 'down');
    if (this.textures.exists(heroKey)) {
      const m = manifest[heroKey]!;
      const hero = this.add.sprite(px + hx, py + hy + 4, heroKey, 0).setOrigin(0.5, m.originY ?? 1).setScale(1 / (m.density ?? 1));
      if (this.anims.exists(`${heroKey}:idle`)) hero.play(`${heroKey}:idle`);
      this.objs.push(hero);
    }
    this.button(px + hx, py + hy + 16, '외형 ✎', () => {
      this.lookMenu = true;
      this.render();
    }, { h: 16, size: V.hub.fontSize - SMALL, align: 'center' });
    // 장비 칸
    for (const slot of this.gameData.slots) {
      const pos = SLOT_POS[slot.slotType];
      if (!pos) continue;
      const x = px + pos[0];
      const y = py + pos[1];
      const id = s.loadout[slot.id] ?? null;
      const owned = !!id && s.owned.includes(id);
      this.itemCell(x, y, CELL, id, { slotType: slot.slotType, grade: id ? this.store.gradeOf(id) : 0, selected: this.filter === slot.id, dim: !!id && !owned, promotable: !!id && this.canPromoteNow(id) });
      this.hotspot(
        x,
        y,
        CELL,
        CELL,
        () => {
          this.filter = this.filter === slot.id ? 'all' : slot.id;
          this.scroll = 0;
          this.render();
        },
        (on, p) => (on && id ? this.showTip(id, p) : this.hideTip()),
        () => id && this.promoteFromList(id),
      );
      // 모듈 소켓: 장비를 바꿔도 남음. 누르면 그 소켓의 모듈만 보기
      const socket = this.gameData.slots.find((sl) => sl.slotType === `module_${slot.slotType}`);
      if (socket) {
        const leftSide = pos[0] < LEFT.w / 2 && slot.slotType !== 'subweapon';
        const sx = leftSide ? x - SOCKET - SOCKET_GAP : x + CELL + SOCKET_GAP;
        const sy = y + (CELL - SOCKET) / 2;
        const mid = s.loadout[socket.id] ?? null;
        this.itemCell(sx, sy, SOCKET, mid, { slotType: socket.slotType, grade: mid ? this.store.gradeOf(mid) : 0, selected: this.filter === socket.id, dim: !!mid && !s.owned.includes(mid), promotable: !!mid && this.canPromoteNow(mid) });
        this.hotspot(
          sx,
          sy,
          SOCKET,
          SOCKET,
          () => {
            this.filter = this.filter === socket.id ? 'all' : socket.id;
            this.scroll = 0;
            this.render();
          },
          (on, p) => {
            if (on && mid) this.showTip(mid, p);
            else {
              this.hideTip();
              if (on) this.setToast(`${socket.name}: 화력·생존·파밍 모듈 중 하나 (장비를 바꿔도 그대로)`);
            }
          },
          () => mid && this.promoteFromList(mid),
        );
      }
      // 부위 이름: 왼쪽 열은 칸 오른쪽, 오른쪽 열은 칸 왼쪽, 아래 줄(무기류)은 칸 아래
      const labelColor = this.filter === slot.id ? c.accent : c.dim;
      if (pos[1] >= SLOT_POS.weapon![1]) this.text(x + CELL / 2, y + CELL + 2, slot.name, labelColor, V.hub.fontSize - SMALL).setOrigin(0.5, 0);
      else {
        const labelRight = pos[0] > LEFT.w / 2;
        this.text(labelRight ? x - 3 : x + CELL + 3, y + CELL / 2, slot.name, labelColor, V.hub.fontSize - SMALL).setOrigin(labelRight ? 1 : 0, 0.5);
      }
    }
    // 세트 진행: 이름 + 피스 점(켜진 단계는 그 단계 등급 색)
    let y = py + 244;
    for (const st of ev.sets) {
      const set = this.gameData.sets.get(st.setId)!;
      const top = Math.max(...st.tiers);
      const lit = st.activeTiers.length > 0;
      this.text(px + PAD + 2, y, st.name, lit ? c.set : c.dim, V.hub.fontSize, { bold: lit });
      const dots = this.gfx();
      for (let i = 1; i <= top; i++) {
        const dx = px + 150 + (i - 1) * 11;
        const tier = st.tiers.includes(i) ? i : null;
        const on = i <= st.count;
        const tg = tier !== null && st.tierGrades[tier] !== undefined ? gradeInfo(this.gameData, st.tierGrades[tier]!).color : c.set;
        dots.fillStyle(hexColor(on ? tg : c.border), on ? 1 : 0.6).fillCircle(dx, y + 5, tier !== null ? 4 : 2.5);
        if (tier !== null && st.activeTiers.includes(tier)) dots.lineStyle(1, hexColor('#ffffff'), 0.8).strokeCircle(dx, y + 5, 5);
      }
      const forms = Object.entries(set.tiers)
        .filter(([t]) => st.activeTiers.includes(Number(t)))
        .flatMap(([, mods]) => mods.flatMap((m) => (m.kind === 'behavior' ? [BEHAVIORS[m.behavior].name] : [])));
      if (forms.length) this.text(px + LEFT.w - PAD, y, forms.join('·'), c.set, V.hub.fontSize - SMALL).setOrigin(1, 0);
      y += 12;
      if (y > py + 256) break;
    }
    if (ev.sets.length === 0) this.text(px + PAD + 2, y, '세트 없음: 같은 세트를 2개 이상 끼면 효과가 켜짐', c.dim, V.hub.fontSize - SMALL);
    // 프리셋: 번호 칸을 누르면 불러오기, 아래 작은 저장
    const pyy = CONTENT_BOTTOM - 26;
    this.text(px + PAD + 2, pyy + 4, '프리셋', c.dim);
    s.presets.forEach((preset, i) => {
      const bx = px + 52 + i * 80;
      this.button(bx, pyy, `${i + 1} ${preset ? '불러오기' : '비어 있음'}`, () => {
        const loaded = loadPreset(this.gameData, this.store.state, i);
        const match = this.matchSetup(preset!);
        this.message = `프리셋 ${i + 1} 불러옴 (가진 장비만 장착)${match ? ` · 목표 세팅: ${match.name}` : ''}`;
        this.applyLoadoutChange(match ? { ...loaded, target: match.buildId } : loaded);
      }, { disabled: !preset, w: 50, h: 16, size: V.hub.fontSize - SMALL });
      this.button(bx + 52, pyy, '저장', () => {
        this.store.set(savePreset(this.store.state, i));
        this.message = `프리셋 ${i + 1}에 지금 장비를 저장함`;
        this.render();
      }, { variant: 'ghost', w: 24, h: 16, size: V.hub.fontSize - SMALL });
    });
  }

  /** 필터 칸 (전체 + 부위 9개, 작은 아이콘) */
  private renderFilters(x: number, y: number): number {
    const c = this.c;
    const size = 18;
    const all = this.filter === 'all';
    this.button(x, y, '세팅', () => this.setFilter('all'), { active: all, h: size, w: 30, size: V.hub.fontSize - SMALL });
    let fx = x + 34;
    // 장비 부위만 (모듈 소켓은 오른쪽 모듈 칸 하나로)
    for (const slot of this.gameData.slots.filter((sl) => sl.group !== MODULE_GROUP)) {
      const on = this.filter === slot.id;
      const g = this.gfx();
      g.fillStyle(hexColor(on ? c.selected : '#0a0d18'), 1).fillRect(fx, y, size, size);
      g.lineStyle(1, hexColor(on ? c.accent : c.border), 1).strokeRect(fx + 0.5, y + 0.5, size - 1, size - 1);
      const img = this.image(V.hub.items.slotIcons[slot.slotType], fx + size / 2, y + size / 2, size - 4);
      if (img) img.setTint(hexColor(on ? c.accent : c.dim));
      else this.text(fx + size / 2, y + size / 2, slot.name.slice(0, 1), on ? c.accent : c.dim, V.hub.fontSize - SMALL).setOrigin(0.5);
      this.hotspot(fx, y, size, size, () => this.setFilter(slot.id), (h) => {
        if (h) this.setToast(`${slot.name}에 낄 수 있는 장비 (다시 누르거나 '세팅'으로 돌아감)`);
      });
      fx += size + 3;
    }
    // 모듈 (모든 소켓)
    const onM = this.filter === MODULE_FILTER;
    const mg = this.gfx();
    mg.fillStyle(hexColor(onM ? c.selected : '#0a0d18'), 1).fillRect(fx, y, size, size);
    mg.lineStyle(1, hexColor(onM ? c.accent : V.hub.items.moduleTints.fire), 1).strokeRect(fx + 0.5, y + 0.5, size - 1, size - 1);
    const mi = this.image('item_icon_module', fx + size / 2, y + size / 2, size - 4);
    if (mi) mi.setTint(hexColor(onM ? c.accent : c.dim));
    else this.text(fx + size / 2, y + size / 2, '모', onM ? c.accent : c.dim, V.hub.fontSize - SMALL).setOrigin(0.5);
    this.hotspot(fx, y, size, size, () => this.setFilter(MODULE_FILTER), (h) => {
      if (h) this.setToast('모듈만 보기 (슬롯마다 소켓에 꽂는 화력·생존·파밍 모듈)');
    });
    return y + size + 6;
  }

  private setFilter(f: string): void {
    this.filter = f;
    this.scroll = 0;
    this.render();
  }

  /**
   * 세팅으로 바꿔 끼었을 때의 평가: 그 세팅의 9부위 + 지금 모듈 소켓 그대로, 가진 등급으로 (장비가 바뀌면 다시 계산).
   * 9부위를 다 가지지 않았으면 null
   */
  private setupEvaluation(buildId: string): Evaluation | null {
    const s = this.store.state;
    const ids = this.setupItems(buildId);
    if (ids.length === 0 || !ids.every((id) => s.owned.includes(id))) return null;
    const key = `setup|${buildId}`;
    let ev = this.previewCache.get(key);
    if (!ev) {
      const build = resolveBuild(this.gameData, buildId);
      const loadout: Loadout = { ...s.loadout };
      for (const slot of this.gameData.slots) if (slot.group !== MODULE_GROUP) loadout[slot.id] = build[slot.id] ?? null;
      ev = evaluate(this.gameData, loadout, s.grades);
      this.previewCache.set(key, ev);
    }
    return ev;
  }

  /** 일괄 분해 창을 열 때 남길 세팅 기본값: 저장된 선택, 없으면 목표 세팅 + 장착한 무기의 세팅 */
  private openBulk(): void {
    const s = this.store.state;
    if (s.keepSetups.length === 0) {
      const keep = new Set<string>();
      if (s.target) keep.add(s.target);
      const w = this.store.evaluation().weapon;
      if (w) {
        const t = targetSetups(this.gameData).find((x) => x.skillId === w.skillId && x.setup === (w.dir === 'a' ? 'aa' : 'bb'));
        if (t) keep.add(t.buildId);
      }
      this.store.set({ ...s, keepSetups: [...keep] });
    }
    this.bulkMenu = true;
    this.confirm = null;
    this.render();
  }

  /** 외형 창: 캐릭터 고르기 + 영역(주색·보조·네온)마다 염색 색 고르기. 바로 적용·저장 (브라우저) */
  private renderLookMenu(): void {
    const c = this.c;
    const close = () => {
      this.lookMenu = false;
      this.render();
    };
    const set = (next: AppearanceChoice) => {
      this.look = next;
      saveAppearance(next);
      applyAppearance(this, next);
      this.render();
    };
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    this.hotspot(0, 0, V.view.width, V.view.height, close);
    const chars = V.appearance.characters;
    const w = 420;
    const h = 262;
    const x = V.view.width / 2 - w / 2;
    const y = TOP_BAR_H + 10;
    this.panel(x, y, w, h, '외형  ·  캐릭터와 색 (전투에는 영향 없음)');
    this.hotspot(x, y, w, h, () => {});
    // 캐릭터 카드
    const cardW = 92;
    chars.forEach((ch, i) => {
      const cx = x + PAD + 4 + i * (cardW + 8);
      const cy = y + 24;
      const on = this.look.character === ch.id && !ch.pending;
      const g = this.gfx();
      g.fillStyle(hexColor(on ? c.hover : c.panel), 1).fillRect(cx, cy, cardW, 96);
      g.lineStyle(1, hexColor(on ? c.accent : c.dim), on ? 1 : 0.5).strokeRect(cx + 0.5, cy + 0.5, cardW - 1, 95);
      const key = on ? playerSheet(V, 'idle', 'down') : `${ch.prefix}_idle_down`;
      const m = manifest[key];
      if (m && this.textures.exists(key)) {
        const spr = this.add.sprite(cx + cardW / 2, cy + 78, key, 0).setOrigin(0.5, m.originY ?? 1).setScale(1 / (m.density ?? 1));
        if (this.anims.exists(`${key}:idle`)) spr.play(`${key}:idle`);
        this.objs.push(spr);
      } else this.text(cx + cardW / 2, cy + 40, '그림 준비 중', c.dim, V.hub.fontSize - SMALL).setOrigin(0.5);
      if (ch.pending && m) this.text(cx + cardW / 2, cy + 8, '준비 중', c.dim, V.hub.fontSize - SMALL).setOrigin(0.5, 0);
      this.text(cx + cardW / 2, cy + 82, ch.name, on ? c.accent : c.text, V.hub.fontSize - SMALL, { bold: on }).setOrigin(0.5, 0);
      if (!ch.pending) this.hotspot(cx, cy, cardW, 96, () => set({ character: ch.id, colors: on ? this.look.colors : {} }));
    });
    // 염색: 영역마다 기본 + 색들
    const ch = chars.find((c2) => c2.id === this.look.character) ?? chars[0]!;
    const sw = 16;
    DYE_REGIONS.forEach((r, i) => {
      const ry = y + 130 + i * 30;
      this.text(x + PAD + 4, ry + 3, ch.regionNames[r], c.text, V.hub.fontSize - SMALL, { bold: true });
      const cur = this.look.colors[r];
      const bx = x + 84;
      this.button(bx, ry, '기본', () => set({ ...this.look, colors: { ...this.look.colors, [r]: undefined } }), { w: 34, h: sw, size: V.hub.fontSize - SMALL, active: !cur });
      V.appearance.dyes.forEach((d, j) => {
        const sx = bx + 40 + j * (sw + 3);
        const g = this.gfx();
        g.fillStyle(hexColor(d.color), 1).fillRect(sx, ry, sw, sw);
        g.lineStyle(cur === d.color ? 2 : 1, hexColor(cur === d.color ? c.text : c.dim), cur === d.color ? 1 : 0.6).strokeRect(sx, ry, sw, sw);
        this.hotspot(sx, ry, sw, sw, () => set({ ...this.look, colors: { ...this.look.colors, [r]: d.color } }));
      });
    });
    this.button(x + w - PAD - 4, y + h - 24, '닫기', close, { h: 18, align: 'right' });
    this.button(x + PAD + 4, y + h - 24, '모든 색 기본으로', () => set({ ...this.look, colors: {} }), { h: 18, size: V.hub.fontSize - SMALL });
  }

  /**
   * 일괄 분해 창: 남길 세팅(스킬 7 × 보스·파밍)을 켜고 끄면, 그 장비·장착 중·프리셋·공명 짝을 뺀 나머지가 분해 대상으로 보임.
   * 두 번 눌러 한 번에 분해. 고른 세팅은 저장(다음에도 그대로)
   */
  private renderBulkMenu(): void {
    const c = this.c;
    const s = this.store.state;
    const f = this.store.dungeons;
    const close = () => {
      this.bulkMenu = false;
      this.confirm = null;
      this.render();
    };
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    this.hotspot(0, 0, V.view.width, V.view.height, close);
    const w = 440;
    const h = 292;
    const x = V.view.width / 2 - w / 2;
    const y = TOP_BAR_H + 6;
    this.panel(x, y, w, h, '일괄 분해  ·  남길 세팅을 고르면 나머지를 한 번에 조각으로', c.bad);
    this.hotspot(x, y, w, h, () => {});
    // 왼쪽: 남길 세팅 켜고 끄기
    const setups = targetSetups(this.gameData);
    const skills = [...new Set(setups.map((t) => t.skillId))];
    const keep = new Set(s.keepSetups);
    this.text(x + PAD + 4, y + 24, '남길 세팅', c.text, V.hub.fontSize - SMALL, { bold: true });
    this.text(x + 104, y + 24, '보스', '#ff8a9a', V.hub.fontSize - SMALL, { bold: true }).setOrigin(0.5, 0);
    this.text(x + 160, y + 24, '파밍', c.good, V.hub.fontSize - SMALL, { bold: true }).setOrigin(0.5, 0);
    skills.forEach((skillId, i) => {
      const ry = y + 38 + i * 21;
      this.image(V.icons[skillId]?.base, x + PAD + 10, ry + 8, 14);
      this.text(x + PAD + 20, ry + 3, this.gameData.skills.get(skillId)?.name ?? skillId, c.text, V.hub.fontSize - SMALL);
      for (const t of setups.filter((t2) => t2.skillId === skillId)) {
        const on = keep.has(t.buildId);
        this.button(t.setup === 'aa' ? x + 104 : x + 160, ry, on ? '✓ 남김' : '-', () => {
          const next = on ? s.keepSetups.filter((b) => b !== t.buildId) : [...s.keepSetups, t.buildId];
          this.confirm = null;
          this.store.set({ ...this.store.state, keepSetups: next });
        }, { w: 50, h: 17, size: V.hub.fontSize - SMALL, align: 'center', active: on });
      }
    });
    this.text(x + PAD + 4, y + 38 + skills.length * 21 + 4, '장착 중·프리셋 장비와\n남길 장비의 공명 짝도 남깁니다', c.dim, V.hub.fontSize - SMALL);
    this.button(x + PAD + 4, y + 38 + skills.length * 21 + 30, this.bulkModules ? '✓ 모듈도 분해' : '모듈은 남김', () => {
      this.bulkModules = !this.bulkModules;
      this.confirm = null;
      this.render();
    }, { h: 17, size: V.hub.fontSize - SMALL, active: this.bulkModules });
    // 오른쪽: 분해 대상 미리 보기
    const plan = bulkDismantlePlan(this.gameData, f, s, s.keepSetups, true, this.bulkModules);
    const total = plan.reduce((a, p) => a + p.shards, 0);
    const rx = x + 200;
    const rw = w - 200 - PAD;
    const pg = this.gfx();
    pg.lineStyle(1, hexColor(c.border), 1).lineBetween(rx - 8, y + 24, rx - 8, y + h - 10);
    this.text(rx, y + 24, `분해 대상 ${plan.length}개`, plan.length ? c.bad : c.dim, V.hub.fontSize, { bold: true });
    this.text(rx + rw, y + 24, `조각 +◆${total}`, c.shards, V.hub.fontSize, { bold: true }).setOrigin(1, 0);
    const cell = 22;
    const gap = 3;
    const cols = Math.floor((rw + gap) / (cell + gap));
    const maxRows = 8;
    plan.slice(0, cols * maxRows).forEach((p, i) => {
      const cx = rx + (i % cols) * (cell + gap);
      const cy = y + 40 + Math.floor(i / cols) * (cell + gap);
      this.itemCell(cx, cy, cell, p.itemId, { grade: this.store.gradeOf(p.itemId) });
      this.hotspot(cx, cy, cell, cell, undefined, (on, ptr) => (on ? this.showTip(p.itemId, ptr) : this.hideTip()));
    });
    if (plan.length > cols * maxRows) this.text(rx, y + 40 + maxRows * (cell + gap), `외 ${plan.length - cols * maxRows}개`, c.dim, V.hub.fontSize - SMALL);
    if (plan.length === 0) this.text(rx, y + 44, '분해할 장비가 없습니다', c.dim, V.hub.fontSize - SMALL);
    // 버튼
    const by = y + h - 30;
    const key = 'bulk';
    this.button(rx, by, this.confirm === key ? `한 번 더 눌러 ${plan.length}개 분해` : `${plan.length}개 분해  +◆${total}`, () => {
      if (this.confirm !== key) {
        this.confirm = key;
        this.message = `한 번 더 누르면 장비 ${plan.length}개를 분해하고 조각 ${total}개를 받음 (다시 얻으려면 드랍이나 교환)`;
        this.render();
        return;
      }
      const res = bulkDismantle(this.gameData, f, this.store.state, this.store.state.keepSetups, true, this.bulkModules);
      this.confirm = null;
      this.bulkMenu = false;
      this.message = `일괄 분해: 장비 ${res.count}개 → 조각 +${res.shards}`;
      this.store.set(res.state);
    }, { variant: 'danger', w: 160, h: 22, size: V.hub.fontSize + 1, disabled: plan.length === 0 });
    this.button(x + w - PAD, by, '닫기', close, { h: 22, w: 50, align: 'right' });
  }

  /** 지금 조각으로 한 등급 승급할 수 있음 (가졌고, 상한에 막히지 않았고, 조각이 충분) */
  private canPromoteNow(itemId: string): boolean {
    const s = this.store.state;
    if (!s.owned.includes(itemId)) return false;
    const cost = promoteCost(this.gameData, this.store.dungeons, s, itemId);
    return cost !== null && s.shards >= cost;
  }

  /** 장비 탭·인벤토리 우클릭 승급 (두 번 눌러 확정, 강화 탭과 같은 확인) */
  private promoteFromList(itemId: string): void {
    const s = this.store.state;
    if (!s.owned.includes(itemId)) return;
    const cost = promoteCost(this.gameData, this.store.dungeons, s, itemId);
    const name = this.gameData.items.get(itemId)!.name;
    if (cost === null) {
      const need = capRequirement(this.gameData, this.store.dungeons, s, itemId);
      this.message = need ? `${name}: 짝 장비가 ${gradeInfo(this.gameData, need.grade).name} 이상이어야 오름` : `${name}: 최고 등급`;
      this.render();
      return;
    }
    if (s.shards < cost) {
      this.message = `${name}: 조각 ${cost - s.shards} 부족 (승급 ◆${cost})`;
      this.render();
      return;
    }
    this.hideTip();
    this.tryPromote(itemId, cost, `promote:${itemId}`);
  }

  /** 장착 장비 일괄 승급 계획: 낮은 등급(같으면 싼 것)부터 조각이 되는 만큼, 공명 상한에 막힌 것은 건너뜀 */
  private bulkPromotePlan(): { count: number; cost: number; state: ProgressState; lifts: number } {
    let state = this.store.state;
    const f = this.store.dungeons;
    const ids = [...new Set(Object.values(state.loadout).filter((id): id is string => !!id && state.owned.includes(id)))];
    let count = 0;
    let cost = 0;
    let lifts = 0;
    for (let guard = 0; guard < ids.length * 10; guard++) {
      const options = ids
        .map((id) => ({ id, c: promoteCost(this.gameData, f, state, id) }))
        .filter((o): o is { id: string; c: number } => o.c !== null && o.c <= state.shards)
        .sort((a, b) => ownedGradeOf(state, a.id) - ownedGradeOf(state, b.id) || a.c - b.c);
      const pick = options[0];
      if (!pick) break;
      const res = promoteWithResonance(this.gameData, f, state, pick.id);
      if (!res) break;
      state = res.state;
      lifts += res.lifts.length;
      count++;
      cost += pick.c;
    }
    return { count, cost, state, lifts };
  }

  private tryBulkPromote(key: string): void {
    const plan = this.bulkPromotePlan();
    if (plan.count === 0) return;
    if (this.confirm !== key) {
      this.confirm = key;
      this.message = `한 번 더 누르면 장착 장비를 낮은 등급부터 ${plan.count}번 승급 (조각 ${plan.cost}개)`;
      this.render();
      return;
    }
    this.confirm = null;
    this.message = `일괄 승급 ${plan.count}번 완료 · 조각 -${plan.cost}${plan.lifts ? ` · 공명으로 짝 장비 ${plan.lifts}번 함께 오름` : ''}`;
    const aw = this.awakeningLines(this.store.state, plan.state);
    this.store.set(plan.state);
    this.showNotice([`일괄 승급 ${plan.count}번`, ...aw], this.c.good);
  }

  /** 장비 9부위(모듈 소켓 제외)가 완성 세팅 하나와 똑같으면 그 세팅 */
  private matchSetup(loadout: Loadout): { buildId: string; name: string } | null {
    for (const t of targetSetups(this.gameData)) {
      const b = resolveBuild(this.gameData, t.buildId);
      if (this.gameData.slots.every((sl) => sl.group === MODULE_GROUP || (b[sl.id] ?? null) === (loadout[sl.id] ?? null))) return { buildId: t.buildId, name: t.name };
    }
    return null;
  }

  /** 고른 세팅의 장비 (부위 순서, 중복 없음). 고른 세팅이 없으면 빈 목록 */
  private setupItems(buildId: string | null = this.setupSel): string[] {
    if (!buildId || !this.gameData.raw.balance.builds.some((b) => b.id === buildId)) return [];
    const l = resolveBuild(this.gameData, buildId);
    return [...new Set(this.gameData.slots.map((sl) => l[sl.id]).filter((id): id is string => !!id))];
  }

  /** 필터에 맞는 아이템. 세팅을 골랐으면 그 세팅 장비가 앞(가진 것 → 없는 것), 나머지는 정렬 방식(부위순·등급순)대로 */
  private filteredItems(onlyOwned: boolean): ItemDef[] {
    const s = this.store.state;
    const slotOrder = (i: ItemDef) => this.gameData.slots.findIndex((sl) => sl.slotType === i.slotType);
    const slot = this.gameData.slots.find((sl) => sl.id === this.filter);
    const modulesOnly = this.filter === MODULE_FILTER;
    const setup = this.setupItems();
    const inSetup = (i: ItemDef) => (setup.includes(i.id) ? 0 : 1);
    const bySort = (a: ItemDef, b: ItemDef) =>
      this.sortMode === 'grade'
        ? this.store.gradeOf(b.id) - this.store.gradeOf(a.id) || slotOrder(a) - slotOrder(b)
        : slotOrder(a) - slotOrder(b) || this.store.gradeOf(b.id) - this.store.gradeOf(a.id);
    return [...this.gameData.items.values()]
      .filter((i) => (!slot || i.slotType === slot.slotType) && (!modulesOnly || !!i.module) && (!onlyOwned || s.owned.includes(i.id) || setup.includes(i.id)))
      .sort((a, b) => inSetup(a) - inSetup(b) || Number(s.owned.includes(b.id)) - Number(s.owned.includes(a.id)) || bySort(a, b));
  }

  /** 아이템 격자 그리기 (보이는 줄만, 휠로 넘김). 아래 끝 y */
  private renderGrid(
    x: number,
    y: number,
    bottom: number,
    items: ItemDef[],
    onClick: (id: string) => void,
    cellOpts: (id: string) => { equipped?: boolean; dim?: boolean; selected?: boolean; locked?: boolean; promotable?: boolean; isNew?: boolean },
    onRight?: (id: string) => void,
  ): number {
    const rows = Math.max(1, Math.floor((bottom - y + CELL_GAP) / (CELL + CELL_GAP)));
    const totalRows = Math.ceil(items.length / GRID_COLS);
    this.scroll = Math.min(this.scroll, Math.max(0, totalRows - rows));
    const visible = items.slice(this.scroll * GRID_COLS, (this.scroll + rows) * GRID_COLS);
    visible.forEach((item, i) => {
      const cx = x + (i % GRID_COLS) * (CELL + CELL_GAP);
      const cy = y + Math.floor(i / GRID_COLS) * (CELL + CELL_GAP);
      this.itemCell(cx, cy, CELL, item.id, { grade: this.store.gradeOf(item.id), ...cellOpts(item.id) });
      this.hotspot(cx, cy, CELL, CELL, () => onClick(item.id), (on, p) => (on ? this.showTip(item.id, p) : this.hideTip()), onRight ? () => onRight(item.id) : undefined);
    });
    if (totalRows > rows) {
      const g = this.gfx();
      const trackX = x + GRID_COLS * (CELL + CELL_GAP);
      const trackH = rows * (CELL + CELL_GAP) - CELL_GAP;
      g.fillStyle(hexColor(this.c.border), 0.6).fillRect(trackX, y, 3, trackH);
      g.fillStyle(hexColor(this.c.accent), 1).fillRect(trackX, y + (trackH * this.scroll) / totalRows, 3, (trackH * rows) / totalRows);
    }
    return y + Math.min(rows, Math.max(1, totalRows)) * (CELL + CELL_GAP);
  }

  /** 세팅 이름 (예: "검기 날리기 보스 세팅") */
  private setupName(buildId: string): string {
    return targetSetups(this.gameData).find((t) => t.buildId === buildId)?.name ?? buildId;
  }

  /** 고른 세팅에서 가진 장비를 한 번에 장착 (없는 부위는 그대로) */
  private equipSetup(buildId: string): void {
    const ids = this.setupItems(buildId);
    let next: ProgressState = this.store.state;
    let missing = 0;
    for (const id of ids) {
      const item = this.gameData.items.get(id)!;
      const slot = this.gameData.slots.find((sl) => sl.slotType === item.slotType)!;
      const eq = equipOwned(this.gameData, next, slot.id, id);
      if (eq) next = eq;
      else missing++;
    }
    this.message = `${this.setupName(buildId)} 장착${missing ? ` (없는 ${missing}부위는 그대로)` : ''}`;
    if (next === this.store.state) this.render();
    else this.applyLoadoutChange(next);
  }

  /**
   * 세팅 카드 14개: 스킬 7줄 × 보스(a/a)·파밍(b/b). 카드마다 스킬 아이콘, 평균 등급, 지금 모듈 그대로 바꿔 꼈을 때 전투력(▲▼),
   * 장착 중·★ 목표·지금 승급할 수 있는 장비 수. 누르면 9부위를 통째로 장착하고 목표 세팅도 그것으로
   */
  private renderSetupCards(x: number, top: number, w: number, bottom: number): void {
    const c = this.c;
    const s = this.store.state;
    const setups = targetSetups(this.gameData);
    const skills = [...new Set(setups.map((t) => t.skillId))];
    const gap = 4;
    const colW = (w - gap) / 2;
    // 비교 기준: 보스 세팅은 보스전 DPS, 파밍 세팅은 군집 DPS (각자 목적 상황에서 지금 장비와 비교. 파밍 세팅이 보스전에서 약한 것은 당연하므로)
    this.text(x + 2, top, '보스 세팅 (a/a) · 보스전 DPS', '#ff8a9a', V.hub.fontSize - SMALL, { bold: true });
    this.text(x + colW + gap + 2, top, '파밍 세팅 (b/b) · 군집 DPS', c.good, V.hub.fontSize - SMALL, { bold: true });
    const y0 = top + 13;
    const rowH = (bottom - y0) / skills.length;
    const cur = this.store.evaluation();
    skills.forEach((skillId, r) => {
      for (const t of setups.filter((t2) => t2.skillId === skillId)) {
        const cx = x + (t.setup === 'aa' ? 0 : colW + gap);
        const cy = y0 + r * rowH;
        const h = rowH - 3;
        const ids = this.setupItems(t.buildId);
        const owned = ids.filter((id) => s.owned.includes(id));
        const worn = ids.length > 0 && ids.every((id) => Object.values(s.loadout).includes(id));
        const target = s.target === t.buildId;
        const g = this.gfx();
        g.fillStyle(hexColor(worn ? c.selected : '#0a0d18'), 1).fillRect(cx, cy, colW, h);
        g.lineStyle(1, hexColor(worn ? c.accent : target ? c.set : c.border), 1).strokeRect(cx + 0.5, cy + 0.5, colW - 1, h - 1);
        this.image(V.icons[skillId]?.[t.setup === 'aa' ? 'a' : 'b'], cx + 10, cy + h / 2, 16);
        const name = `${target ? '★ ' : ''}${this.gameData.skills.get(skillId)?.name ?? skillId}`;
        this.text(cx + 21, cy + 2, name, target ? c.set : c.text, V.hub.fontSize - SMALL, { bold: true });
        // 평균 등급 (9부위)
        const avg = owned.length ? owned.reduce((a, id) => a + this.store.gradeOf(id), 0) / ids.length : 0;
        const gi = gradeInfo(this.gameData, Math.floor(avg + 1e-9));
        const lower = owned.length < ids.length ? `${owned.length}/${ids.length}부위` : `${gi.name} ${avg.toFixed(1)}`;
        this.text(cx + 21, cy + h - 11, lower, owned.length < ids.length ? c.bad : gi.color, V.hud.fontSize - 2);
        // 지금 승급할 수 있는 장비 수
        const up = ids.filter((id) => this.canPromoteNow(id)).length;
        if (up) this.text(cx + colW - 4, cy + h - 11, `▲${up}`, c.good, V.hud.fontSize - 2, { bold: true }).setOrigin(1, 0);
        // 전투력 (지금 모듈 그대로 바꿔 꼈을 때)
        const ev = this.setupEvaluation(t.buildId);
        if (ev) {
          const val = purposeDps(ev, t.setup);
          const base = purposeDps(cur, t.setup);
          const d = base > 0 ? val / base - 1 : 0;
          const col = worn ? c.accent : Math.abs(d) < 0.005 ? c.text : d > 0 ? c.good : c.bad;
          const pw = worn ? `${formatDamage(val, 'short')} 장착 중` : `${formatDamage(val, 'short')} ${d >= 0 ? '▲' : '▼'}${Math.abs(d * 100).toFixed(0)}%`;
          this.text(cx + colW - 4, cy + 2, pw, col, V.hub.fontSize - SMALL, { bold: true }).setOrigin(1, 0);
        }
        this.hotspot(cx, cy, colW, h, () => {
          this.store.setTarget(t.buildId);
          this.equipSetup(t.buildId);
        }, (on) => {
          if (on) this.setToast(`${t.name}: 누르면 9부위를 통째로 장착하고 목표 세팅으로 · 숫자는 ${t.setup === 'aa' ? '보스전' : '군집'} DPS와 지금 장비의 ${t.setup === 'aa' ? '보스전' : '군집'} DPS 비교`);
        });
      }
    });
  }

  /**
   * 모듈 판: 소켓 9줄 × 화력·생존·파밍 3칸. 칸마다 모듈 그림(등급 테두리)·등급·주 효과(등급 배율 반영), 꽂혀 있으면 표시.
   * 누르면 그 소켓에 꽂기(꽂혀 있으면 빼기), 없는 모듈은 강화 탭에서 교환, 우클릭 승급. 갈래 이름을 누르면 가진 그 갈래를 모든 소켓에.
   * 아래 줄에 지금 모듈의 생존·파밍 효과 합
   */
  private renderModuleBoard(x: number, top: number, w: number, bottom: number, focus?: string): void {
    const c = this.c;
    const s = this.store.state;
    const kinds = ['fire', 'guard', 'farm'] as const;
    const sockets = this.gameData.slots.filter((sl) => sl.group === MODULE_GROUP);
    const labelW = 34;
    const colW = (w - labelW) / kinds.length;
    const modules = [...this.gameData.items.values()].filter((i) => i.module);
    const moduleFor = (socket: (typeof sockets)[number], kind: string) => modules.find((m) => m.slotType === socket.slotType && m.module!.kind === kind);
    kinds.forEach((k, i) => {
      const hx = x + labelW + i * colW;
      const t = this.text(hx + 2, top, `${MODULE_KIND_NAME[k]} ▸ 전부`, V.hub.items.moduleTints[k], V.hub.fontSize - SMALL, { bold: true });
      this.hotspot(hx, top - 1, t.width + 6, 12, () => {
        // 가진 그 갈래 모듈을 모든 소켓에 (없는 소켓은 그대로)
        let next: ProgressState = this.store.state;
        let n = 0;
        for (const sk of sockets) {
          const m = moduleFor(sk, k);
          const eq = m && next.owned.includes(m.id) ? equipOwned(this.gameData, next, sk.id, m.id) : null;
          if (eq) {
            next = eq;
            n++;
          }
        }
        this.message = n ? `${MODULE_KIND_NAME[k]} 모듈 ${n}개 꽂음` : `가진 ${MODULE_KIND_NAME[k]} 모듈이 없음`;
        if (n) this.applyLoadoutChange(next);
        else this.render();
      }, (on) => {
        if (on) this.setToast(`가진 ${MODULE_KIND_NAME[k]} 모듈을 모든 소켓에 꽂기`);
      });
    });
    const y0 = top + 13;
    const rowH = (bottom - 12 - y0) / sockets.length;
    const cell = Math.min(rowH - 2, 18);
    const shortStat: Record<string, string> = { attack: '공격', maxHp: '체력', damageTaken: '받는 피해', dodgeRecovery: '이동기', dodgeInvuln: '이동기 무적', lifesteal: '흡혈', shardGain: '조각', targetDiscount: '목표 승급' };
    sockets.forEach((sock, r) => {
      const cy = y0 + r * rowH;
      const g = this.gfx();
      if (sock.id === focus) g.fillStyle(hexColor(c.selected), 1).fillRect(x, cy, w, rowH - 1);
      const base = this.gameData.slots.find((sl) => `module_${sl.slotType}` === sock.slotType);
      this.text(x + 2, cy + rowH / 2 - 5, base?.name ?? sock.name, sock.id === focus ? c.accent : c.dim, V.hub.fontSize - SMALL);
      for (const [i, k] of kinds.entries()) {
        const m = moduleFor(sock, k);
        if (!m) continue;
        const cx = x + labelW + i * colW;
        const owned = s.owned.includes(m.id);
        const worn = s.loadout[sock.id] === m.id;
        const grade = this.store.gradeOf(m.id);
        if (worn) g.lineStyle(1, hexColor(V.hub.items.moduleTints[k]), 0.9).strokeRect(cx + 0.5, cy + 0.5, colW - 3, rowH - 2);
        this.itemCell(cx + 2, cy + (rowH - cell) / 2, cell, m.id, { grade, dim: !owned, equipped: worn, promotable: owned && this.canPromoteNow(m.id), isNew: this.newItems.has(m.id) });
        const tx = cx + cell + 5;
        if (owned) {
          const gi = gradeInfo(this.gameData, grade);
          const k2 = this.gameData.raw.grades.moduleScale[grade] ?? 1;
          const first = m.modifiers[0];
          const eff = first && first.kind === 'stat' ? `${shortStat[first.stat] ?? first.stat} ${first.value >= 0 ? '+' : ''}${first.op === 'percent' ? `${+(first.value * k2 * 100).toFixed(1)}%` : +(first.value * k2).toFixed(2)}` : '';
          this.text(tx, cy + 1, gi.name, gi.color, V.hub.fontSize - SMALL - 1, { bold: true });
          this.text(tx, cy + rowH / 2, eff, worn ? c.text : c.dim, V.hub.fontSize - SMALL - 1);
        } else this.text(tx, cy + rowH / 2 - 5, '없음', c.dim, V.hub.fontSize - SMALL - 1);
        this.hotspot(cx, cy, colW - 2, rowH - 1, () => {
          this.hideTip();
          if (!owned) {
            this.setTab('forge');
            this.forgeItem = m.id;
            this.message = `${m.name}: 조각으로 교환하거나 던전에서 얻기`;
            this.render();
            return;
          }
          this.applyLoadoutChange(equipOwned(this.gameData, this.store.state, sock.id, worn ? null : m.id));
        }, (on, p) => (on ? this.showTip(m.id, p) : this.hideTip()), () => owned && this.promoteFromList(m.id));
      }
    });
    // 지금 모듈의 생존·파밍 효과 합
    const u = this.store.evaluation().character.utility;
    const pct = (v: number) => `${+(v * 100).toFixed(1)}%`;
    const line = `생존  체력 +${pct(u.maxHp)} · 받는 피해 ${pct(u.damageTaken)} · 흡혈 ${pct(u.lifesteal)}/초 · 구르기 +${pct(u.dodgeRecovery)}    파밍  조각 +${pct(u.shardGain)} · 목표 승급 효율 +${pct(u.targetDiscount)}`;
    this.text(x + 2, bottom - 10, line, c.dim, V.hud.fontSize - 2);
  }

  /** 오른쪽: 기본은 세팅 카드(누르면 통째로 장착), 장비 칸·필터를 누르면 그 부위 후보만 격자로 (누르면 장착, 장착 중이면 해제) + 지금 상태 요약 */
  private renderInventory(ev: Evaluation): void {
    const c = this.c;
    const s = this.store.state;
    const x = RIGHT.x;
    const y0 = CONTENT_TOP;
    if (!this.setupSelInit || this.seenTarget !== s.target) {
      this.setupSelInit = true;
      this.seenTarget = s.target;
      if (s.target) this.setupSel = s.target;
    }
    const setupMode = this.filter === 'all';
    const slot = this.gameData.slots.find((sl) => sl.id === this.filter);
    // 모듈: 모듈 버튼이나 왼쪽 모듈 소켓을 누르면 소켓 9개 × 3갈래 판 (누른 소켓 줄을 강조)
    const moduleMode = this.filter === MODULE_FILTER || slot?.group === MODULE_GROUP;
    const items = setupMode || moduleMode ? [] : this.filteredItems(true);
    const title = setupMode ? '세팅  ·  누르면 통째로 장착' : moduleMode ? '모듈  ·  소켓 9개 × 화력·생존·파밍' : `${slot?.name ?? ''}  ${items.length}개`;
    this.panel(x, y0, RIGHT.w, CONTENT_BOTTOM - y0, title);
    // 정렬 방식 (부위 목록에서만, 제목 줄 오른쪽)
    if (!setupMode && !moduleMode) {
      this.button(x + RIGHT.w - PAD, y0 + 4, this.sortMode === 'slot' ? '정렬: 부위순' : '정렬: 등급순', () => {
        this.sortMode = this.sortMode === 'slot' ? 'grade' : 'slot';
        this.scroll = 0;
        this.render();
      }, { h: 14, size: V.hub.fontSize - SMALL, align: 'right' });
    }
    const fy = this.renderFilters(x + PAD, y0 + 22);
    const summaryTop = CONTENT_BOTTOM - 58;
    if (setupMode) this.renderSetupCards(x + PAD, fy, RIGHT.w - PAD * 2, summaryTop - 4);
    else if (moduleMode) this.renderModuleBoard(x + PAD, fy, RIGHT.w - PAD * 2, summaryTop - 4, slot?.group === MODULE_GROUP ? slot.id : undefined);
    else {
      if (items.length === 0) this.text(x + PAD, fy + 4, '아직 없음: 던전에서 얻거나 강화 탭에서 조각으로 교환', c.dim);
      const equippedIds = new Set(Object.values(s.loadout));
      this.renderGrid(
        x + PAD,
        fy,
        summaryTop - 6,
        items,
        (id) => {
          const item = this.gameData.items.get(id)!;
          this.hideTip();
          const sl = this.gameData.slots.find((x2) => x2.slotType === item.slotType)!;
          const on = s.loadout[sl.id] === id;
          this.applyLoadoutChange(equipOwned(this.gameData, this.store.state, sl.id, on ? null : id));
        },
        (id) => ({ equipped: equippedIds.has(id), dim: !s.owned.includes(id), locked: !s.owned.includes(id), promotable: this.canPromoteNow(id), isNew: this.newItems.has(id) }),
        (id) => this.promoteFromList(id),
      );
    }
    // 지금 상태: 상황별 DPS, 주력 스킬, 궁극기
    const g = this.gfx();
    g.lineStyle(1, hexColor(c.border), 1).lineBetween(x + PAD, summaryTop, x + RIGHT.w - PAD, summaryTop);
    let sx = x + PAD;
    for (const sc of ev.scenarios) {
      this.text(sx, summaryTop + 5, sc.scenario.name, c.dim, V.hub.fontSize - SMALL);
      this.text(sx, summaryTop + 14, formatDamage(sc.rotation.dps, 'short'), c.text, V.hub.fontSize + 3, { bold: true });
      sx += 80;
    }
    const main = Object.entries(ev.investment).sort((a, b) => b[1] - a[1])[0];
    const iy = summaryTop + 34;
    if (main) {
      this.image(skillIcon(V, main[0], ev.weapon), x + PAD + 8, iy + 8, 16);
      this.text(x + PAD + 20, iy + 3, `주력  ${this.gameData.skills.get(main[0])?.name ?? main[0]}`, c.good);
    }
    if (ev.ultimate) {
      const ux = x + 170;
      this.image(V.ultimateIcons[ev.ultimate.def.id], ux + 8, iy + 8, 16);
      this.text(ux + 20, iy + 3, `R  ${ev.ultimate.def.name}`, c.set);
    }
    const cheat = unownedEquipped(s).length;
    if (cheat) this.text(x + RIGHT.w - PAD, summaryTop + 5, `미보유 장착 ${cheat} (치트)`, c.bad, V.hub.fontSize - SMALL).setOrigin(1, 0);
  }

  // ── 툴팁 ──────────────────────────────────────────────────

  /** 장착했을 때의 최종 수치 (그 아이템의 부위에 낌) */
  private previewEvaluation(itemId: string): Evaluation {
    const item = this.gameData.items.get(itemId)!;
    const slotId = this.gameData.slots.find((sl) => sl.slotType === item.slotType)!.id;
    const key = `${slotId}|${itemId}`;
    let ev = this.previewCache.get(key);
    if (!ev) {
      ev = evaluate(this.gameData, equip(this.gameData, this.store.state.loadout, slotId, itemId), this.store.state.grades);
      this.previewCache.set(key, ev);
    }
    return ev;
  }

  private hideTip(): void {
    this.clear(this.tipObjs);
  }

  /** 툴팁 카드: 이름(등급 색), 부위·특화, 등급·돌파, 장착하면 상황별 DPS ▲▼, 효과, 세트 단계 */
  private showTip(itemId: string, p: Phaser.Input.Pointer): void {
    this.hideTip();
    this.newItems.delete(itemId);
    const c = this.c;
    const into = this.tipObjs;
    const item = this.gameData.items.get(itemId)!;
    const s = this.store.state;
    const owned = s.owned.includes(itemId);
    const grade = this.store.gradeOf(itemId);
    const gi = gradeInfo(this.gameData, grade);
    const lines: { s: string; color: string; size?: number; bold?: boolean; gap?: number }[] = [];
    lines.push({ s: item.name, color: owned ? gi.color : c.text, size: V.hub.fontSize + 2, bold: true });
    const label = itemFocusLabel(this.gameData, item);
    lines.push({ s: `${this.slotName(item.slotType)}${label ? `  ${label}` : ''}`, color: c.dim, size: V.hub.fontSize - SMALL });
    if (owned) {
      const level = breakthroughLevel(this.gameData, grade);
      lines.push({ s: `${gi.name} 등급${level > 0 ? `  ·  돌파 ${level}단계` : ''}`, color: gi.color });
    } else lines.push({ s: '미보유 (강화 탭에서 조각으로 교환)', color: c.bad });
    // 장착하면
    if (owned || this.tab === 'equip') {
      const cur = this.store.evaluation();
      const ev = this.previewEvaluation(itemId);
      const same = Object.values(s.loadout).includes(itemId);
      lines.push({ s: same ? '장착 중  (누르면 해제)' : this.tab === 'equip' ? '장착하면  (누르면 장착)' : '장착하면', color: c.accent, gap: 3 });
      for (const sc of ev.scenarios) {
        const before = cur.scenarios.find((x) => x.scenario.id === sc.scenario.id)!.rotation.dps;
        const after = sc.rotation.dps;
        const d = before === 0 ? 0 : (after - before) / before;
        const flat = Math.abs(after - before) < 1e-6;
        lines.push({
          s: `${sc.scenario.name}  ${formatDamage(after, 'short')}  ${flat ? '-' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(1)}%`}`,
          color: flat ? c.dim : d > 0 ? c.good : c.bad,
          bold: !flat,
        });
      }
    }
    let shown = 0;
    const mods = item.modifiers.slice(0, TIP_MAX_MODS);
    // 모듈: 등급 배율을 곱한 수치
    const k = item.module ? (this.gameData.raw.grades.moduleScale[grade] ?? 1) : 1;
    mods.forEach((m, i) => lines.push({ s: `· ${describeModifier(this.gameData, m.kind === 'stat' ? { ...m, value: m.value * k } : m)}`, color: c.text, size: V.hub.fontSize - SMALL, gap: i === 0 ? 3 : 0 }));
    if (item.module) lines.push({ s: `${MODULE_KIND_NAME[item.module.kind]} 모듈 · 등급 배율 ×${k}`, color: V.hub.items.moduleTints[item.module.kind], size: V.hub.fontSize - SMALL });
    shown += mods.length;
    const atk = Math.round(itemGradeAttack(this.gameData, grade));
    if (owned && atk > 0 && !item.module) lines.push({ s: `· 공격력 +${atk} (${gi.name} 등급)`, color: gi.color, size: V.hub.fontSize - SMALL });
    // 세트 각성: 장착 중인 묶음이면 지금 각성 등급과 다음 각성까지 올릴 부위
    const aw = getAwakenings(this.gameData, s.loadout, s.grades).find((a) => a.slotIds.some((sid) => s.loadout[sid] === itemId));
    if (aw && !item.module) {
      const now = aw.grade > 0 ? `${gradeInfo(this.gameData, aw.grade).name} 각성 (공격력 +${Math.round(aw.attack)})` : '각성 전';
      const nx = aw.next ? `  ·  ${gradeInfo(this.gameData, aw.next.grade).name} 각성까지 ${aw.next.slotIds.map((sid) => (this.gameData.slots.find((sl) => sl.id === sid)?.name ?? sid)).join('·')} (+${Math.round(aw.next.attack)})` : '';
      lines.push({ s: `${aw.name} ${now}${nx}`, color: aw.next ? gradeInfo(this.gameData, aw.next.grade).color : gi.color, size: V.hub.fontSize - SMALL, gap: 3 });
    }
    if (item.setId) {
      const set = this.gameData.sets.get(item.setId)!;
      const count = this.previewEvaluation(itemId).sets.find((st) => st.setId === set.id)?.count ?? 0;
      lines.push({ s: `${set.name}  [${setFocusLabel(this.gameData, set)}]  ${count}개`, color: c.set, gap: 3, bold: true });
      for (const [tier, tmods] of Object.entries(set.tiers)) {
        const on = count >= Number(tier);
        for (const m of tmods) {
          if (shown++ >= TIP_MAX_MODS * 2) break;
          lines.push({ s: `${tier}피스  ${describeModifier(this.gameData, m)}`, color: on ? c.text : c.dim, size: V.hub.fontSize - SMALL });
        }
      }
    }
    // 장비 탭: 우클릭 승급 안내
    if (owned && this.tab === 'equip') {
      const cost = promoteCost(this.gameData, this.store.dungeons, s, itemId);
      const need = capRequirement(this.gameData, this.store.dungeons, s, itemId);
      const nextName = gradeInfo(this.gameData, grade + 1).name;
      const line =
        cost !== null
          ? { s: `우클릭: ${nextName}(으)로 승급 ◆${cost}${s.shards < cost ? ` (조각 ${cost - s.shards} 부족)` : ''}`, color: s.shards >= cost ? c.good : c.bad }
          : need
            ? { s: `승급 막힘: 짝 장비 ${gradeInfo(this.gameData, need.grade).name} 이상 필요`, color: c.bad }
            : { s: '최고 등급', color: c.dim };
      lines.push({ ...line, size: V.hub.fontSize - SMALL, gap: 3, bold: true });
    }
    // 그리기: 글자를 먼저 만들어 높이를 잰 뒤 판을 뒤에 깔기
    const texts: Phaser.GameObjects.Text[] = [];
    let h = PAD;
    for (const l of lines) {
      h += l.gap ?? 0;
      const t = this.add.text(0, h, l.s, { ...this.style(l.size ?? V.hub.fontSize, l.color, l.bold), wordWrap: { width: TIP_W - PAD * 2, useAdvancedWrap: true } });
      texts.push(t);
      h += t.height + 1;
    }
    h += PAD - 1;
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    let tx = wp.x + TIP_GAP;
    let ty = wp.y + TIP_GAP;
    if (tx + TIP_W > V.view.width - 4) tx = wp.x - TIP_GAP - TIP_W;
    if (ty + h > V.view.height - 4) ty = Math.max(4, V.view.height - 4 - h);
    const g = this.add.graphics().setDepth(DEPTH_TIP);
    into.push(g);
    const pts = this.cutRect(tx, ty, TIP_W, h);
    g.fillStyle(hexColor('#080a14'), 0.97).fillPoints(pts, true);
    g.lineStyle(1, hexColor(owned ? gi.color : c.border), 1).strokePoints(pts, true, true);
    g.fillStyle(hexColor(owned ? gi.color : c.border), 0.9).fillRect(tx + CUT, ty, TIP_W - CUT, 2);
    for (const t of texts) {
      t.setPosition(tx + PAD, ty + t.y).setDepth(DEPTH_TIP + 1);
      into.push(t);
    }
  }

  // ── 강화 탭 ────────────────────────────────────────────────

  /** 왼쪽: 강화할 장비 고르기 (가진 것 밝게, 없는 것 흐리게) */
  private renderForgeList(): void {
    const c = this.c;
    const x = LEFT.x;
    const y0 = CONTENT_TOP;
    this.panel(x, y0, LEFT.w, CONTENT_BOTTOM - y0, '강화할 장비');
    this.button(x + LEFT.w - PAD, y0 + 4, '일괄 분해…', () => this.openBulk(), { h: 14, size: V.hub.fontSize - SMALL, variant: 'danger', align: 'right' });
    // 필터 줄이 좁아 두 줄 대신 작은 칸으로
    const gy = this.renderFiltersCompact(x + PAD, y0 + 22);
    const s = this.store.state;
    const items = this.filteredItems(false).sort((a, b) => Number(s.owned.includes(b.id)) - Number(s.owned.includes(a.id)));
    if (!this.forgeItem || !this.gameData.items.has(this.forgeItem)) this.forgeItem = items.find((i) => s.owned.includes(i.id))?.id ?? items[0]?.id ?? null;
    const cols = 7;
    const rowsBottom = CONTENT_BOTTOM - 6;
    const rows = Math.max(1, Math.floor((rowsBottom - gy + CELL_GAP) / (CELL + CELL_GAP)));
    const totalRows = Math.ceil(items.length / cols);
    this.scroll = Math.min(this.scroll, Math.max(0, totalRows - rows));
    items.slice(this.scroll * cols, (this.scroll + rows) * cols).forEach((item, i) => {
      const cx = x + PAD + (i % cols) * (CELL + CELL_GAP);
      const cy = gy + Math.floor(i / cols) * (CELL + CELL_GAP);
      const owned = s.owned.includes(item.id);
      this.itemCell(cx, cy, CELL, item.id, { grade: this.store.gradeOf(item.id), dim: !owned, locked: !owned, selected: this.forgeItem === item.id });
      this.hotspot(cx, cy, CELL, CELL, () => {
        this.forgeItem = item.id;
        this.confirm = null;
        this.message = '';
        this.render();
      }, (on, p) => (on ? this.showTip(item.id, p) : this.hideTip()));
    });
    if (items.length === 0) this.text(x + PAD, gy, '이 부위의 장비 없음', c.dim);
  }

  /** 강화 탭 필터 (전체 + 부위 9개, 좁은 패널용) */
  private renderFiltersCompact(x: number, y: number): number {
    return this.renderFilters(x, y);
  }

  /** 오른쪽: 고른 장비의 큰 칸, 등급 사다리, 공명 짝, 승급·교환·분해 버튼 */
  private renderForge(): void {
    const c = this.c;
    const s = this.store.state;
    const x = RIGHT.x;
    const y0 = CONTENT_TOP;
    this.panel(x, y0, RIGHT.w, CONTENT_BOTTOM - y0, '강화');
    const id = this.forgeItem;
    if (!id) return;
    const item = this.gameData.items.get(id)!;
    const f = this.store.dungeons;
    const owned = s.owned.includes(id);
    const grade = this.store.gradeOf(id);
    const gi = gradeInfo(this.gameData, grade);
    const top = this.gameData.raw.grades.grades.length - 1;
    // 큰 칸 + 이름
    const bx = x + PAD + 4;
    const by = y0 + 26;
    this.itemCell(bx, by, BIG_CELL, id, { grade, dim: !owned });
    this.text(bx + BIG_CELL + 10, by + 4, item.name, owned ? gi.color : c.text, V.hub.titleSize, { bold: true });
    const label = itemFocusLabel(this.gameData, item);
    this.text(bx + BIG_CELL + 10, by + 22, `${this.slotName(item.slotType)}${label ? `  ${label}` : ''}`, c.dim, V.hub.fontSize - SMALL);
    const gradeLine = item.module ? `${gi.name} 등급  ·  모듈 수치 ×${this.gameData.raw.grades.moduleScale[grade] ?? 1}` : `${gi.name} 등급  ·  공격력 +${Math.round(itemGradeAttack(this.gameData, grade))}  ·  돌파 ${breakthroughLevel(this.gameData, grade)}단계`;
    this.text(bx + BIG_CELL + 10, by + 36, owned ? gradeLine : '미보유', owned ? gi.color : c.bad);
    // 등급 사다리: 9칸, 지금 등급까지 채움, 돌파 등급은 마름모, 공명 상한 위는 자물쇠
    const ly = by + BIG_CELL + 16;
    this.text(x + PAD + 4, ly - 12, '등급', c.dim, V.hub.fontSize - SMALL);
    const cap = owned ? gradeCap(this.gameData, f, s, id) : top;
    const step = (RIGHT.w - PAD * 2 - 8) / (top + 1);
    const g = this.gfx();
    for (let i = 0; i <= top; i++) {
      const info = gradeInfo(this.gameData, i);
      const cx = x + PAD + 4 + i * step + step / 2;
      const filled = owned && i <= grade;
      const locked = i > cap;
      g.lineStyle(2, hexColor(i < top ? (owned && i < grade ? info.color : c.border) : c.border), 1);
      if (i < top) g.lineBetween(cx + 6, ly + 6, cx + step - 6, ly + 6);
      if (info.breakthrough) {
        const pts = [new Phaser.Math.Vector2(cx, ly - 1), new Phaser.Math.Vector2(cx + 7, ly + 6), new Phaser.Math.Vector2(cx, ly + 13), new Phaser.Math.Vector2(cx - 7, ly + 6)];
        g.fillStyle(hexColor(filled ? info.color : '#0a0d18'), 1).fillPoints(pts, true);
        g.lineStyle(1, hexColor(info.color), locked ? 0.35 : 1).strokePoints(pts, true, true);
      } else {
        g.fillStyle(hexColor(filled ? info.color : '#0a0d18'), 1).fillCircle(cx, ly + 6, 5);
        g.lineStyle(1, hexColor(info.color), locked ? 0.35 : 1).strokeCircle(cx, ly + 6, 5);
      }
      if (owned && i === grade) g.lineStyle(1, hexColor('#ffffff'), 1).strokeCircle(cx, ly + 6, 9);
      this.text(cx, ly + 17, locked ? '잠김' : info.name, locked ? c.dim : filled ? info.color : c.dim, V.hub.fontSize - SMALL).setOrigin(0.5, 0);
    }
    this.text(x + RIGHT.w - PAD, ly - 12, '◆ 돌파 등급: 형태 변화·속도 강화', c.dim, V.hub.fontSize - SMALL).setOrigin(1, 0);
    // 승급하면: 공격력, 돌파, (장착 중이면) 전투력 변화
    let y = ly + 36;
    if (owned && grade < top) {
      const next = gradeInfo(this.gameData, grade + 1);
      const atkNow = Math.round(itemGradeAttack(this.gameData, grade));
      const atkNext = Math.round(itemGradeAttack(this.gameData, grade + 1));
      const bx2 = x + PAD + 4;
      const bw2 = RIGHT.w - PAD * 2 - 8;
      const box = this.gfx();
      box.fillStyle(hexColor(next.color), 0.07).fillRect(bx2, y, bw2, 40);
      box.lineStyle(1, hexColor(next.color), 0.5).strokeRect(bx2 + 0.5, y + 0.5, bw2 - 1, 39);
      this.text(bx2 + 6, y + 4, `${next.name}(으)로 승급하면`, next.color, V.hub.fontSize, { bold: true });
      const ms = this.gameData.raw.grades.moduleScale;
      const parts = item.module ? [`모듈 수치 ×${ms[grade] ?? 1} → ×${ms[grade + 1] ?? 1}`] : [`공격력 +${atkNow} → +${atkNext}`];
      // 이 승급이 묶음의 마지막 부위면 각성도 함께
      const awk = getAwakenings(this.gameData, s.loadout, s.grades).find((a) => a.next && a.next.slotIds.length === 1 && s.loadout[a.next.slotIds[0]!] === id);
      if (awk && !item.module) parts.push(`${awk.name} ${next.name} 각성 +${Math.round(awk.next!.attack)}`);
      if (next.breakthrough && !item.module) parts.push(`돌파 ${breakthroughLevel(this.gameData, grade + 1)}단계: 형태 변화·발동 속도 강화`);
      this.text(bx2 + 6, y + 17, parts.join('  ·  '), c.text, V.hub.fontSize - SMALL);
      if (Object.values(s.loadout).includes(id)) {
        const cur = this.store.evaluation().combatPower;
        const after = evaluate(this.gameData, s.loadout, { ...s.grades, [id]: grade + 1 }).combatPower;
        const d = cur > 0 ? (after - cur) / cur : 0;
        this.text(bx2 + bw2 - 6, y + 4, `전투력 ${formatDamage(after, 'short')} ▲ ${(d * 100).toFixed(1)}%`, c.good, V.hub.fontSize, { bold: true }).setOrigin(1, 0);
      } else this.text(bx2 + bw2 - 6, y + 4, '장착하지 않음', c.dim, V.hub.fontSize - SMALL).setOrigin(1, 0);
      this.text(bx2 + 6, y + 28, '같은 장비가 더 높은 등급으로 드랍되어도 그 등급으로 오릅니다', c.dim, V.hub.fontSize - SMALL);
      y += 48;
    }
    // 공명 짝
    const partners = resonancePartners(this.gameData, f, id);
    if (partners.length) {
      this.text(x + PAD + 4, y, '공명 짝', c.accent, V.hub.fontSize, { bold: true });
      this.text(x + RIGHT.w - PAD, y, `짝이 오르면 이 장비도 '짝 등급 - ${f.loot.resonance.gap}'까지 따라 오름`, c.dim, V.hub.fontSize - SMALL).setOrigin(1, 0);
      y += 13;
      for (const pid of partners) {
        const pOwned = s.owned.includes(pid);
        const pg = this.store.gradeOf(pid);
        this.itemCell(x + PAD + 4, y, 24, pid, { grade: pg, dim: !pOwned });
        this.hotspot(x + PAD + 4, y, 24, 24, () => {
          this.forgeItem = pid;
          this.confirm = null;
          this.render();
        }, (on, p) => (on ? this.showTip(pid, p) : this.hideTip()));
        this.text(x + PAD + 34, y + 2, this.gameData.items.get(pid)!.name, pOwned ? gradeInfo(this.gameData, pg).color : c.dim);
        this.text(x + PAD + 34, y + 13, pOwned ? `${gradeInfo(this.gameData, pg).name} 등급` : '미보유', c.dim, V.hub.fontSize - SMALL);
        y += 28;
      }
      const need = owned ? capRequirement(this.gameData, f, s, id) : null;
      if (need) {
        this.text(x + PAD + 4, y, `🔒 다음 등급은 짝이 ${gradeInfo(this.gameData, need.grade).name} 이상이어야 오릅니다 (반대 세트도 키우세요)`, c.bad, V.hub.fontSize - SMALL)
          .setWordWrapWidth(RIGHT.w - PAD * 2 - 8, true);
      } else if (owned && grade >= f.loot.resonance.capFrom && grade < top) {
        this.text(x + PAD + 4, y, `${gradeInfo(this.gameData, f.loot.resonance.capFrom).name} 위로는 짝이 받쳐 줘야 오릅니다`, c.dim, V.hub.fontSize - SMALL);
      }
    } else {
      this.text(x + PAD + 4, y, '두 세팅이 같이 쓰는 장비라 등급 제한 없음', c.dim, V.hub.fontSize - SMALL);
    }
    // 버튼 줄
    const btnY = CONTENT_BOTTOM - 30;
    const bw = 180;
    if (!owned) {
      const cost = exchangeCost(this.gameData, f, id);
      const key = `exchange:${id}`;
      const ok = s.shards >= cost;
      this.button(x + PAD + 4, btnY, this.confirm === key ? `한 번 더 눌러 교환  ◆${cost}` : `조각으로 교환  ◆${cost}`, () => this.tryExchange(id, cost, key), {
        variant: 'primary',
        w: bw,
        h: 22,
        size: V.hub.fontSize + 1,
        disabled: !ok,
      });
      if (!ok) this.text(x + PAD + 8 + bw, btnY + 6, `조각 ${cost - s.shards} 부족`, c.bad);
      return;
    }
    const cost = promoteCost(this.gameData, f, s, id);
    const key = `promote:${id}`;
    if (cost === null) {
      this.button(x + PAD + 4, btnY, grade >= top ? '최고 등급' : '짝 장비 등급이 필요함', () => {}, { w: bw, h: 22, disabled: true, size: V.hub.fontSize + 1 });
    } else {
      const next = gradeInfo(this.gameData, grade + 1);
      const ok = s.shards >= cost;
      this.button(x + PAD + 4, btnY, this.confirm === key ? `한 번 더 눌러 승급  ◆${cost}` : `승급 → ${next.name}  ◆${cost}`, () => this.tryPromote(id, cost, key), {
        variant: 'primary',
        w: bw,
        h: 22,
        size: V.hub.fontSize + 1,
        disabled: !ok,
      });
      if (!ok) this.text(x + PAD + 4, btnY - 11, `조각 ${cost - s.shards} 부족`, c.bad, V.hub.fontSize - SMALL);
    }
    // 분해
    const blocked = dismantleBlocked(s, id);
    const refund = gradeShards(this.gameData, f, id, grade);
    const dkey = `dismantle:${id}`;
    this.button(x + RIGHT.w - PAD, btnY, blocked ?? (this.confirm === dkey ? `한 번 더: 분해 +◆${refund}` : `분해  +◆${refund}`), () => this.tryDismantle(id, refund, dkey), {
      variant: 'danger',
      h: 22,
      disabled: !!blocked,
      align: 'right',
    });
  }

  /**
   * 장비 변경을 적용하고, 세트 단계가 새로 켜졌으면 크게 알림 (예: "폭풍 회전 방어구 4피스 · 잔상 분신").
   * 켜진 형태 변화 이름은 다음 던전 입장 때도 안내 (ProgressStore highlights)
   */
  private applyLoadoutChange(next: ProgressState | null): void {
    if (!next) return;
    const prevState = this.store.state;
    const before = getSetStatuses(this.gameData, prevState.loadout);
    this.store.set(next);
    const lines: string[] = [];
    const forms: string[] = [];
    for (const st of getSetStatuses(this.gameData, next.loadout)) {
      const prevTop = Math.max(0, ...(before.find((b) => b.setId === st.setId)?.activeTiers ?? []));
      const top = Math.max(0, ...st.activeTiers);
      if (top <= prevTop) continue;
      const mods = this.gameData.sets.get(st.setId)!.tiers[String(top)] ?? [];
      const names = mods.flatMap((m) => (m.kind === 'behavior' ? [BEHAVIORS[m.behavior].name] : []));
      forms.push(...names);
      lines.push(`${st.name} ${top}피스 활성 · ${names.length ? names.join(', ') : '능력치 강화'}`);
    }
    lines.push(...this.awakeningLines(prevState, next));
    if (lines.length === 0) return;
    this.store.addHighlights(forms);
    this.showNotice(lines);
  }

  /**
   * 세트 각성이 오른 묶음 알림 줄 (예: "폭풍 회전 방어구 · 신화 각성! 공격력 +187").
   * 같은 묶음(세트·무기 짝)의 각성 등급이 올랐을 때만 (세팅을 통째로 바꾼 것은 알리지 않음)
   */
  private awakeningLines(before: ProgressState, after: ProgressState): string[] {
    return awakeningGains(this.gameData, before, after).map((g) => g.text);
  }

  private showNotice(lines: string[], color = this.c.set): void {
    const c = this.c;
    this.notice?.destroy();
    const t = this.add
      .text(V.view.width / 2, CONTENT_TOP + 40, lines, {
        ...this.style(Math.round(V.hub.titleSize * 1.3), color, true),
        align: 'center',
        backgroundColor: `${c.panel}ee`,
        padding: { x: 12, y: 8 },
        stroke: c.background,
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0)
      .setDepth(DEPTH_NOTICE)
      .setScale(0.85);
    this.notice = t;
    this.tweens.add({ targets: t, scale: 1, duration: 160, ease: 'Back.Out' });
    this.tweens.add({ targets: t, alpha: 0, delay: NOTICE_MS, duration: NOTICE_FADE_MS, onComplete: () => t.destroy() });
  }

  private tryPromote(itemId: string, cost: number, key: string): void {
    const name = this.gameData.items.get(itemId)!.name;
    const next = gradeInfo(this.gameData, this.store.gradeOf(itemId) + 1);
    if (this.confirm !== key) {
      this.confirm = key;
      this.message = `한 번 더 누르면 조각 ${cost}개로 ${name}을(를) ${next.name} 등급으로 올림`;
      this.render();
      return;
    }
    const res = promoteWithResonance(this.gameData, this.store.dungeons, this.store.state, itemId);
    this.confirm = null;
    const lifts = (res?.lifts ?? []).map((l) => `${this.gameData.items.get(l.itemId)?.name ?? l.itemId} → ${gradeInfo(this.gameData, l.to).name}`);
    this.message = res ? `승급 완료: ${name} → ${next.name}${lifts.length ? `  ·  공명 ▲ ${lifts.join(', ')}` : ''}` : '승급할 수 없음';
    if (res) {
      const aw = this.awakeningLines(this.store.state, res.state);
      this.store.set(res.state);
      this.showNotice([`${name}`, `${next.name} 등급!`, ...aw], next.color);
    } else this.render();
  }

  private tryDismantle(itemId: string, refund: number, key: string): void {
    const name = gradedName(this.gameData, itemId, this.store.gradeOf(itemId));
    if (this.confirm !== key) {
      this.confirm = key;
      this.message = `한 번 더 누르면 ${name}을(를) 분해하고 조각 ${refund}개를 받음 (다시 얻으려면 드랍이나 교환)`;
      this.render();
      return;
    }
    const res = dismantleItem(this.gameData, this.store.dungeons, this.store.state, itemId);
    this.confirm = null;
    this.message = res ? `분해 완료: ${name} → 조각 +${res.shards}` : '분해할 수 없음';
    if (res) this.store.set(res.state);
    else this.render();
  }

  private tryExchange(itemId: string, cost: number, key: string): void {
    const name = this.gameData.items.get(itemId)!.name;
    if (this.confirm !== key) {
      this.confirm = key;
      this.message = `한 번 더 누르면 조각 ${cost}개로 ${name}을(를) 얻음`;
      this.render();
      return;
    }
    const next = exchangeItem(this.gameData, this.store.dungeons, this.store.state, itemId);
    this.confirm = null;
    this.message = next ? `교환 완료: ${name} (장비 탭에서 장착)` : '교환할 수 없음';
    if (next) this.store.set(next);
    else this.render();
  }

  // ── 알림 줄 ───────────────────────────────────────────────

  /** 아래 알림 줄: 메시지(동작 결과·확인 안내)나 마우스를 올린 것의 설명 */
  private toastText: Phaser.GameObjects.Text | null = null;
  private renderToast(): void {
    const c = this.c;
    const cheat = unownedEquipped(this.store.state).length;
    const hint =
      this.message ||
      (cheat ? `가지지 않은 장비 ${cheat}개를 장착 중 (디버그 패널의 치트 장착)` : this.tab === 'equip' ? '세팅 카드를 누르면 통째로 장착 · 장비 칸을 누르면 그 부위 후보 (누르면 장착/해제, 우클릭 승급) · 숫자 키 1·2·3 탭' : '');
    this.toastText = this.text(10, TOAST_Y, hint, this.message ? c.accent : cheat ? c.bad : c.dim, V.hub.fontSize - SMALL);
  }

  private setToast(s: string): void {
    if (!this.message && this.toastText?.active) this.toastText.setText(s).setColor(this.c.dim);
  }

  // ── 던전 탭 ────────────────────────────────────────────────

  /** 목표 세팅 바: ◀ [스킬 아이콘] 이름 ▶, 진행 점 9개, 상태 */
  private renderTarget(y: number): number {
    const c = this.c;
    const s = this.store.state;
    const x = LEFT.x;
    const w = RIGHT.x + RIGHT.w - LEFT.x;
    const h = 26;
    this.panel(x, y, w, h);
    const setups = targetSetups(this.gameData);
    const i = setups.findIndex((t) => t.buildId === s.target);
    const cycle = (d: number) => {
      const n = ((i + 1 + d + setups.length + 1) % (setups.length + 1)) - 1;
      this.store.setTarget(n < 0 ? null : setups[n]!.buildId);
    };
    this.text(x + PAD + 2, y + 8, '목표 세팅', c.accent, V.hub.fontSize, { bold: true });
    const l = this.button(x + 62, y + 5, '◀', () => cycle(-1), { h: 16, w: 16 });
    let nx = l.x + l.w + 6;
    if (i >= 0) {
      const t = setups[i]!;
      this.image(V.icons[t.skillId]?.[t.setup === 'aa' ? 'a' : 'b'], nx + 8, y + 13, 16);
      nx += 20;
    }
    const name = this.text(nx, y + 8, i < 0 ? '없음 (고르면 진행이 보이고 목표 장비가 더 잘 나옴)' : setups[i]!.name, i < 0 ? c.dim : c.set, V.hub.fontSize, { bold: i >= 0 });
    this.button(name.x + name.width + 6, y + 5, '▶', () => cycle(1), { h: 16, w: 16 });
    if (i >= 0) {
      const items = targetItems(this.gameData, s);
      const g = this.gfx();
      const dx0 = x + w - 250;
      items.forEach((id, k) => {
        const have = s.owned.includes(id);
        g.fillStyle(hexColor(have ? gradeInfo(this.gameData, this.store.gradeOf(id)).color : c.border), have ? 1 : 0.6).fillRect(dx0 + k * 9, y + 9, 7, 8);
      });
      const have = items.filter((id) => s.owned.includes(id)).length;
      const need = shardsToNextExchange(this.gameData, this.store.dungeons, s);
      const status = have === items.length ? `${have}/${items.length} 완성!` : `${have}/${items.length} · ${need === 0 ? '조각 교환 가능' : `교환까지 ◆${need}`}`;
      this.text(x + w - PAD - 2, y + 8, status, have === items.length ? c.good : c.text).setOrigin(1, 0);
    }
    return y + h;
  }

  /** 던전 탭: 목표 세팅 + 던전 카드 (나란히) */
  private renderDungeons(ev: Evaluation): void {
    const f = this.store.dungeons;
    const top = this.renderTarget(CONTENT_TOP) + 6;
    const gap = 8;
    const totalW = RIGHT.x + RIGHT.w - LEFT.x;
    const w = (totalW - gap * (f.dungeons.length - 1)) / f.dungeons.length;
    f.dungeons.forEach((d, i) => this.renderDungeonCard(d, LEFT.x + i * (w + gap), top, w, CONTENT_BOTTOM - top, ev));
  }

  /** 던전 카드: 그림(이름·종류), 설명, 단계 노드 9개, 권장 전투력·보상·기록, 기믹 칩, 입장 */
  private renderDungeonCard(d: DungeonDef, x: number, y: number, w: number, h: number, ev: Evaluation): void {
    const c = this.c;
    const f = this.store.dungeons;
    const s = this.store.state;
    const accent = d.kind === 'sweep' ? c.single : c.weapon;
    const tone = d.kind === 'sweep' ? '#3dffb5' : '#ff5468';
    this.panel(x, y, w, h, undefined, tone);
    // 그림 (없으면 색 띠)
    const bannerKey = V.hub.items.dungeonBanners[d.id];
    const g = this.gfx();
    if (bannerKey && this.textures.exists(bannerKey)) {
      const img = this.add.image(x + 1, y + 1, bannerKey, 0).setOrigin(0, 0);
      const scale = Math.max((w - 2) / img.width, BANNER_H / img.height);
      img.setScale(scale).setCrop(0, 0, (w - 2) / scale, BANNER_H / scale);
      this.objs.push(img);
    } else {
      g.fillGradientStyle(hexColor(tone), hexColor('#1a1030'), hexColor('#0a0d18'), hexColor('#0a0d18'), 0.35, 0.35, 1, 1).fillRect(x + 1, y + 1, w - 2, BANNER_H);
      for (let k = 0; k < 6; k++) g.lineStyle(1, hexColor(tone), 0.15).lineBetween(x + 20 + k * 50, y + BANNER_H, x + 60 + k * 50, y + 1);
    }
    const g2 = this.gfx();
    g2.fillGradientStyle(0x000000, 0x000000, 0x000000, 0x000000, 0, 0, 0.85, 0.85).fillRect(x + 1, y + BANNER_H - 34, w - 2, 34);
    this.text(x + PAD + 2, y + BANNER_H - 22, d.name, '#ffffff', V.hub.titleSize + 2, { bold: true }).setStroke('#000000', 3);
    const kind = d.kind === 'sweep' ? `소탕전 · ${d.sweep.duration}초` : '결투 · 보스 1대1';
    const kt = this.text(x + w - PAD - 4, y + 8, kind, accent, V.hub.fontSize, { bold: true }).setOrigin(1, 0);
    g2.fillStyle(0x000000, 0.6).fillRect(kt.x - kt.width - 5, y + 5, kt.width + 10, kt.height + 6);
    this.children.bringToTop(kt);
    let cy = y + BANNER_H + 6;
    const desc = this.text(x + PAD + 2, cy, d.description, c.dim, V.hub.fontSize - SMALL).setWordWrapWidth(w - PAD * 2 - 4, true);
    cy += Math.min(desc.height, 34) + 8;
    if (desc.height > 34) desc.setCrop(0, 0, desc.width, 34);
    // 단계 노드
    const opened = f.difficulties.filter((df) => difficultyUnlocked(f, s, d.id, df.id)).length;
    const si = Math.min(f.difficulties.length - 1, Math.max(0, this.stageSel[d.id] ?? opened - 1));
    const diff = f.difficulties[si]!;
    const nodesW = (f.difficulties.length - 1) * NODE_STEP;
    const nx0 = x + w / 2 - nodesW / 2;
    const ng = this.gfx();
    ng.lineStyle(2, hexColor(c.border), 1).lineBetween(nx0, cy + NODE_R, nx0 + nodesW, cy + NODE_R);
    f.difficulties.forEach((df, k) => {
      const cx = nx0 + k * NODE_STEP;
      const unlocked = difficultyUnlocked(f, s, d.id, df.id);
      const cleared = (s.clears[d.id]?.[df.id]?.count ?? 0) > 0;
      const col = gradeInfo(this.gameData, capGrade(df)).color;
      const sel = k === si;
      ng.fillStyle(hexColor(unlocked ? col : '#0a0d18'), unlocked ? (cleared ? 1 : 0.55) : 1).fillCircle(cx, cy + NODE_R, sel ? NODE_R : NODE_R - 2);
      ng.lineStyle(sel ? 2 : 1, hexColor(sel ? '#ffffff' : unlocked ? col : c.border), 1).strokeCircle(cx, cy + NODE_R, sel ? NODE_R + 1 : NODE_R - 2);
      this.text(cx, cy + NODE_R, unlocked ? `${k + 1}` : '·', unlocked ? c.background : c.dim, V.hub.fontSize - SMALL, { bold: true }).setOrigin(0.5);
      this.hotspot(cx - NODE_STEP / 2, cy - 2, NODE_STEP, NODE_R * 2 + 4, () => {
        this.stageSel[d.id] = k;
        this.render();
      }, (on) => {
        if (on) this.setToast(`${df.name}: 드랍 상한 ${gradeInfo(this.gameData, capGrade(df)).name} 등급${unlocked ? '' : ' (잠김)'}${cleared ? ' · 클리어' : ''}`);
      });
    });
    cy += NODE_R * 2 + 6;
    // 드랍 상한과 관문: 장착 장비 평균 등급이 (상한 - gateOffset) 이상이면 깰 만함 (상한 등급 절반 + 한 등급 아래 절반)
    const gi = gradeInfo(this.gameData, capGrade(diff));
    this.text(x + PAD + 2, cy, diff.name, c.text, V.hub.fontSize + 2, { bold: true });
    this.text(x + PAD + 46, cy + 2, `최대 ${gi.name} 등급`, gi.color, V.hub.fontSize, { bold: true });
    const unlocked = difficultyUnlocked(f, s, d.id, diff.id);
    const need = requiredGrade(f, diff);
    const mine = equippedAverageGrade(this.gameData, s);
    const enough = mine + 1e-9 >= need;
    this.text(x + w - PAD - 2, cy + 2, need > 0 ? `요구 평균 등급 ${need.toFixed(1)} · 내 ${mine.toFixed(1)} ${enough ? '✓' : '✗'}` : '요구 없음 (처음 지급 장비로)', enough ? c.good : c.bad, V.hub.fontSize - SMALL, { bold: true }).setOrigin(1, 0);
    cy += 16;
    const reward =
      d.kind === 'sweep'
        ? `상자 ${sweepChestRolls(d.sweep, diff, d.sweep.chestThresholds[0]!)}~${sweepChestRolls(d.sweep, diff, d.sweep.chestThresholds[d.sweep.chestThresholds.length - 1]!)}개 + ◆${sweepChestShards(f, d.sweep, diff, d.sweep.chestThresholds[d.sweep.chestThresholds.length - 1]!)}`
        : `보상 ${duelClearRolls(d.duel, diff)}개 + 카드 1장 (${d.duel.crossCards}장은 파밍 장비)`;
    const modules = f.loot.moduleRolls ? ` + 모듈 ${f.loot.moduleRolls}` : '';
    this.text(x + PAD + 2, cy, `보상  ${reward}${modules}`, c.text, V.hub.fontSize - SMALL);
    // 예상 클리어 (지금 장비의 이론 DPS × 실측 효율): 여유 초록 · 빠듯 노랑 · 무리 빨강
    // 단계 상성(약점·저항)을 스킬별 DPS에 곱해서
    const affScale = stageAffinityScale(f, d, diff);
    const usageOf = (id: string) => ev.scenarios.find((sc) => sc.scenario.id === id)?.rotation.usage ?? [];
    const est = estimateClear(f, d, diff, { single: affinityDps(usageOf('single'), affScale), crowd: affinityDps(usageOf('crowd'), affScale) });
    const estColor = est.level === 'easy' ? c.good : est.level === 'tight' ? c.set : c.bad;
    const estText =
      est.kind === 'duel'
        ? `예상 ${Number.isFinite(est.seconds) ? formatTime(est.seconds) : '—'} / 제한 ${formatTime(est.limit)}`
        : `예상 처치 ${Math.floor(est.kills)}${est.kills >= est.max ? '+' : ''} / 완료 ${est.need}`;
    this.text(x + w - PAD - 2, cy, estText, estColor, V.hub.fontSize - SMALL, { bold: true }).setOrigin(1, 0);
    cy += 11;
    // 이 단계에 나오는 적 (단계마다 다름) + 강도
    const foes = d.kind === 'duel' ? duelBoss(f, d.duel, diff).name : sweepGroups(f, d.sweep, diff).map((g) => g.name).join(' · ');
    this.text(x + PAD + 2, cy, `적  ${foes}  (체력 ×${diff.hpScale} · 피해 ×${diff.damageScale})`, c.dim, V.hub.fontSize - SMALL);
    // 상성: 약점 ▲ / 저항 ▼ 스킬 (마우스를 올리면 이유)
    const aff = stageAffinity(f, d, diff);
    if (aff.weak.length || aff.resist.length) {
      cy += 11;
      const sk = (ids: string[]) => ids.map((id) => this.gameData.skills.get(id)?.name ?? id).join('·');
      const pctOf = (k: number) => Math.round(Math.abs(k - 1) * 100);
      const at = this.text(x + PAD + 2, cy, `상성  ▲ ${sk(aff.weak)} +${pctOf(f.affinity.weak)}%`, c.good, V.hub.fontSize - SMALL);
      const rt = this.text(at.x + at.width + 10, cy, `▼ ${sk(aff.resist)} -${pctOf(f.affinity.resist)}%`, c.bad, V.hub.fontSize - SMALL);
      this.hotspot(at.x, cy, rt.x + rt.width - at.x, rt.height, undefined, (on) => {
        if (on) this.setToast(`${diff.name} 상성: ${aff.note ?? ''}`);
      });
    }
    // 단계 숙련 목표 (처음 한 번 조각 보상)
    cy += 11;
    const goal = masteryGoal(f, d);
    const met = masteryMet(f, d, s.clears[d.id]?.[diff.id]);
    const goalText = goal.kind === 'duel' ? `${formatTime(goal.time)} 안에 처치` : `${goal.kind === 'sweep' ? goal.kills : 0}마리 처치`;
    this.text(x + PAD + 2, cy, met ? `숙련  ${goalText}  ✓ 달성` : `숙련  ${goalText}  →  ◆${masteryReward(f, diff)}`, met ? c.good : c.shards, V.hub.fontSize - SMALL);
    const rec = s.clears[d.id]?.[diff.id];
    const record = !rec ? '기록 없음' : d.kind === 'sweep' ? `클리어 ${rec.count}회 · 최다 ${rec.bestKills ?? 0}마리` : `클리어 ${rec.count}회 · 최고 ${formatTime(rec.bestTime)}`;
    this.text(x + w - PAD - 2, cy, record, rec ? c.text : c.dim, V.hub.fontSize - SMALL).setOrigin(1, 0);
    cy += 14;
    // 기믹 칩 (마우스를 올리면 설명)
    let gx = x + PAD + 2;
    for (const gm of activeGimmicks(f, d, diff)) {
      const t = this.text(gx + 5, cy + 3, `⚠ ${gm.name}`, c.accent, V.hub.fontSize - SMALL);
      const cg = this.gfx();
      cg.fillStyle(hexColor(c.accent), 0.08).fillRect(gx, cy, t.width + 10, t.height + 6);
      cg.lineStyle(1, hexColor(c.accent), 0.7).strokeRect(gx + 0.5, cy + 0.5, t.width + 10, t.height + 5);
      this.children.bringToTop(t);
      this.hotspot(gx, cy, t.width + 10, t.height + 6, undefined, (on) => {
        if (on) this.setToast(`${gm.name}: ${gm.description}`);
      });
      gx += t.width + 14;
    }
    // 입장
    const by = y + h - 30;
    if (unlocked) this.button(x + w / 2, by, `${diff.name} 입장  ▶`, () => this.hooks.enterDungeon(d.id, diff.id), { variant: 'primary', w: w - PAD * 4, h: 22, size: V.hub.fontSize + 2, align: 'center' });
    else this.button(x + w / 2, by, `🔒 ${f.difficulties[si - 1]!.name}을 먼저 클리어`, () => {}, { w: w - PAD * 4, h: 22, disabled: true, align: 'center' });
  }
}

/** 세팅의 목적 상황 DPS: 보스 세팅(aa)은 보스전(첫 상황 = 전투력), 파밍 세팅(bb)은 군집(다수 대상) */
function purposeDps(ev: Evaluation, setup: 'aa' | 'bb'): number {
  const boss = ev.scenarios[0];
  const crowd = ev.scenarios.find((sc) => sc.scenario.id !== boss?.scenario.id) ?? boss;
  return ((setup === 'aa' ? boss : crowd)?.rotation.dps ?? 0);
}
