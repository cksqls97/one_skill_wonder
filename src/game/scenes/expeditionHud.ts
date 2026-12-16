import * as Phaser from 'phaser';
import { BEHAVIORS } from '../../core/combat/behaviors';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import type { ModifierDef } from '../../core/data/types';
import type { ExpeditionFile, LaddersFile, LineDef } from '../../core/expedition/data';
import { bossSoulFor, buyBlock, finalGate, costFor, count, formStep, gateTimeLimit, ladderOf, lineMax, nextMilestone, repeatFactor, skillLine, soulForDive, stepDef, stepUnlocked, trophySeconds, type Dir } from '../../core/expedition/state';
import { describeModifier } from '../../core/modifiers/describe';
import type { Expedition } from '../sim/expedition';
import { skillIcon, visualsConfig as V } from './visuals';

/**
 * 출정 HUD (2026-12-07 플레이 피드백 "UI가 매우 쓰레기", "날/연사/형태가 무슨 뜻인지 모름", "기가 자동으로 쓰이는 기준을 모름"에 맞춘 개편).
 * - 왼쪽 위 출정 카드: 주력 스킬·방향(결투형/소탕형)·진화 단계·기록·시간, 그 아래 귀환하면 받을 검혼
 * - 위 가운데 깊이: 축척, 관문까지 남은 칸(소탕 구간 → 관문 결투), 처치 수. 관문 중에는 보스 체력바(화면이 그림) 아래 남은 시간
 * - 오른쪽 아래 구매 카드 3장: 키, 이름, 단계·개수, 비용, 한 개의 효과, 다음 한 개로 오르는 DPS, 다음 도약(×2·진화)까지 막대
 *   그 아래 자동 구매 상태(잠김 조건 / 꺼짐 / 켜짐과 기준)
 * - 가운데 안내 배너는 줄을 세워 하나씩 (축척 변화와 자동화 해금처럼 같이 와도 가려지지 않게)
 * - 방향 고르기·귀환 확인 창 (그동안 멈춤)
 * 이 모듈은 그리기만 합니다. 상태는 Expedition(sim)과 영구 진행(MetaStore)에 있고, 키 입력은 ExpeditionScene이 받습니다.
 * 모든 글·도형은 HUD 카메라 좌표(V.view, 640×360)로 그립니다.
 */

/** 배치 (HUD 좌표 px) */
const L = {
  pad: 6,
  card: { x: 6, y: 6, w: 196, h: 50, icon: 32 },
  soul: { y: 60 },
  depth: { y: 1, trackY: 25, trackW: 180, trackH: 6, trackGap: 3, subY: 34 },
  gate: { timerY: 42, barW: 240, barH: 3 },
  shop: { w: 180, cardH: 37, gap: 3, headerH: 20, footerH: 12, right: 634, bottom: 355 },
  banner: { y: 94, w: 310, h: 38, popMs: 140, fadeMs: 320 },
  perk: { y: 74, barW: 150, barH: 2 },
  ret: { w: 300, h: 142 },
  /** 타임 플럭스 판 (왼쪽 아래, 조작 안내 줄 위): 저장 시간 막대, 배속 단계 칸, 자동 조종 */
  flux: { x: 6, bottom: 344, w: 196, h: 50, barH: 3, chipH: 12, chipGap: 2, pillW: 62 },
  radius: 3,
};
/** 구매 카드를 누른 뒤 번쩍임(ms), 살 수 있는 카드 테두리 일렁임 빠르기 */
const CARD_FLASH_MS = 260;
const GLOW_HZ = 1.4;
/** 배너 줄이 길면 하나당 보여 주는 시간을 줄임 (최소 비율) */
const BANNER_QUEUE_SPEEDUP = 0.55;

export type BannerKind = 'start' | 'form' | 'milestone' | 'scale' | 'gate' | 'phase' | 'gateClear' | 'trophy' | 'combo' | 'gateFail' | 'down' | 'automation' | 'record' | 'elite';

/** 타임 플럭스 판을 마우스로 누름: 배속 켜기/끄기, 자동 조종, 배속 단계 고르기 */
export type FluxClick = { kind: 'toggle' } | { kind: 'auto' } | { kind: 'speed'; index: number };

/** 타임 플럭스 판의 누를 수 있는 칸 자리 (그리기와 마우스 판정이 같이 씀) */
function fluxLayout(speeds: number) {
  const F = L.flux;
  const x = F.x;
  const y = F.bottom - F.h;
  const rowY = y + 24;
  const row2 = y + F.h - F.chipH - 2;
  const chipsX = x + L.pad + F.pillW + 4;
  const chipW = (x + F.w - L.pad - chipsX - F.chipGap * (speeds - 1)) / speeds;
  return {
    x,
    y,
    rowY,
    row2,
    chipW,
    toggle: { x: x + L.pad, y: rowY, w: F.pillW, h: F.chipH },
    auto: { x: x + L.pad, y: row2, w: F.pillW + 14, h: F.chipH },
    chips: Array.from({ length: speeds }, (_, i) => ({ x: chipsX + i * (chipW + F.chipGap), y: rowY, w: chipW, h: F.chipH })),
  };
}

export interface HudKeys {
  buy: string[];
  buyMax: string;
  autoBuy: string;
  retry: string;
  exit: string;
  /** 옵션 창 열기 (로그아웃 확인 창에서) */
  options: string;
  dodge: string;
}

export interface HudInput {
  ex: Expedition;
  /** 이 스킬의 최고 기록 깊이 (영구) */
  bestDepth: number;
  /** 귀환 검혼 배수 (커널 트리 코어 증폭): 로그아웃 예상 코어가 실제로 받는 값과 같게 */
  soulMult: number;
  /** 자동 구매 상태와 해금 깊이 */
  autoBuy: 'locked' | 'off' | 'on';
  autoBuyDepth: number;
  /** 열린 창 (그동안 게임이 멈춤) */
  modal: 'return' | null;
  keys: HudKeys;
  /** 타임 플럭스 (자동 조종·저장 시간 배속) */
  flux: {
    /** 지금 쓸 수 있는지 (기록 구간, 도전 출정 아님) */
    allowed: boolean;
    /** 배속 켜짐, 자동 조종 켜짐 */
    on: boolean;
    auto: boolean;
    /** 배속 단계 목록과 고른 단계, 이번 프레임에 실제로 돈 배속 */
    speeds: number[];
    index: number;
    speedNow: number;
    /** 저장 시간(초)과 상한 */
    bank: number;
    cap: number;
    /** 키 이름: 배속 켜기/끄기, 단계, 자동 조종 */
    keys: { toggle: string; speed: string; auto: string };
  };
  /** 게임 루프 시각(ms) */
  now: number;
}

const hex = (c: string) => parseInt(c.slice(1), 16);

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 텍스트 한 개: 바뀔 때만 다시 그림 (매 프레임 setText는 글 텍스처를 다시 만듦) */
class Label {
  private last = '';
  constructor(readonly text: Phaser.GameObjects.Text) {}
  set(s: string, color?: string): this {
    if (s !== this.last) {
      this.text.setText(s);
      this.last = s;
    }
    if (color && this.text.style.color !== color) this.text.setColor(color);
    this.text.setVisible(s.length > 0);
    return this;
  }
  at(x: number, y: number): this {
    if (this.text.x !== x || this.text.y !== y) this.text.setPosition(x, y);
    return this;
  }
  hide(): void {
    this.text.setVisible(false);
  }
  get width(): number {
    return this.text.width;
  }
}

interface CardView {
  key: Label;
  name: Label;
  level: Label;
  cost: Label;
  effect: Label;
  gain: Label;
  next: Label;
}


export class ExpeditionHud {
  private g!: Phaser.GameObjects.Graphics;
  /** 창(방향·귀환)은 다른 HUD 위에 */
  private mg!: Phaser.GameObjects.Graphics;
  private icon!: Phaser.GameObjects.Image;
  private skillName!: Label;
  private clock!: Label;
  private dirChip!: Label;
  private evo!: Label;
  private evoDuel!: Label;
  /** 진화 칸 뒤 변이 단계 수 (소탕·결투) */
  private mutB!: Label;
  private mutA!: Label;
  private recordLabel!: Label;
  private soulLine!: Label;
  /** 방향이 힘을 버는 곳: 결투형 전리품 수 / 소탕형 연속 처치 */
  private perkLine!: Label;
  private depthTitle!: Label;
  private scaleChip!: Label;
  private depthSub!: Label;
  private gateLabel!: Label;
  private kiLabel!: Label;
  private kiValue!: Label;
  private shopHint!: Label;
  private cards: CardView[] = [];
  private autoLine!: Label;
  private fluxTitle!: Label;
  private fluxBank!: Label;
  private fluxToggle!: Label;
  private fluxAuto!: Label;
  private fluxHint!: Label;
  private fluxChips: Label[] = [];
  /** 타임 플럭스 판을 마우스로 눌렀을 때 (화면이 받아 키 입력과 같이 처리) */
  onFlux: ((click: FluxClick) => void) | null = null;
  private bannerTitle!: Label;
  private bannerSub!: Label;
  private modalTitle!: Label;
  private modalSub!: Label;
  private modalLines: Label[] = [];
  private all: Phaser.GameObjects.GameObject[] = [];
  private visible = false;

  private banners: { kind: BannerKind; title: string; sub: string }[] = [];
  private bannerStart = 0;
  private cardFlash: number[] = [];
  /** 구매 카드 '다음 한 개' 미리 보기 (구매·방향·축척·관문이 바뀔 때만 다시 계산) */
  private previewKey = '';
  private previews: (Evaluation | null)[] = [];
  /** 형태마다 지금 평가 (미리 보기 비교 기준) */
  private bases: Record<Dir, Evaluation> | null = null;
  /** HUD가 차지하는 영역 (피해 합계 숫자가 피함) */
  private rectList: Phaser.Geom.Rectangle[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly gameData: GameData,
    /** 지금 쓰는 출정 규칙 (도전 출정이면 그 규칙이 들어간 사본이라 출정마다 달라질 수 있음) */
    private readonly fileSource: () => ExpeditionFile,
    private readonly ladders: LaddersFile,
    private readonly textStyle: (size: number, color?: string) => Phaser.Types.GameObjects.Text.TextStyle,
    private readonly num: (n: number) => string,
    private readonly depthBase: number,
  ) {}

  private get file(): ExpeditionFile {
    return this.fileSource();
  }

  private get c() {
    return V.expedition.ui;
  }

  private label(size: number, color: string, bold = false, ox = 0, oy = 0, strong = false): Label {
    const style = { ...this.textStyle(size, color), stroke: '#05060c', strokeThickness: strong ? 3 : 2, ...(bold ? { fontStyle: 'bold' } : {}) };
    const t = this.scene.add.text(0, 0, '', style).setOrigin(ox, oy).setDepth(this.depthBase + 2).setVisible(false);
    this.all.push(t);
    return new Label(t);
  }

  /** HUD 만들기: ExpeditionScene이 HUD 카메라 전용으로 만드는 동안(buildingHud) 부름 */
  create(): void {
    const c = this.c;
    this.g = this.scene.add.graphics().setDepth(this.depthBase);
    this.mg = this.scene.add.graphics().setDepth(this.depthBase + 3);
    this.all.push(this.g, this.mg);
    this.icon = this.scene.add.image(0, 0, Object.values(V.icons)[0]!.base).setDepth(this.depthBase + 1).setVisible(false);
    this.all.push(this.icon);
    this.skillName = this.label(10, c.text, true);
    this.clock = this.label(8, c.dim, false, 1, 0);
    this.dirChip = this.label(8, c.text);
    this.evo = this.label(8, c.dim);
    this.evoDuel = this.label(8, c.dim);
    this.mutB = this.label(8, c.dim);
    this.mutA = this.label(8, c.dim);
    this.recordLabel = this.label(8, c.dim);
    this.soulLine = this.label(8.5, c.soul, true);
    this.perkLine = this.label(8, c.text, true);
    this.depthTitle = this.label(16, c.text, true, 0.5, 0, true);
    this.scaleChip = this.label(8, c.soul, true, 0, 0);
    this.depthSub = this.label(8, c.text, false, 0.5, 0);
    this.gateLabel = this.label(9, c.text, true, 0.5, 0, true);
    this.kiLabel = this.label(9, c.ki, true);
    this.kiValue = this.label(13, c.ki, true, 0, 0, true);
    this.shopHint = this.label(7, c.dim, false, 1, 0);
    this.cards = this.file.lines.map(() => ({
      key: this.label(8, c.text, true, 0.5, 0.5),
      name: this.label(9, c.text, true),
      level: this.label(7.5, c.dim),
      cost: this.label(9, c.ki, true, 1, 0),
      effect: this.label(7.5, c.dim),
      gain: this.label(7.5, c.good, true, 1, 0),
      next: this.label(7.5, c.text),
    }));
    this.cardFlash = this.file.lines.map(() => -Infinity);
    this.autoLine = this.label(7.5, c.dim);
    this.fluxTitle = this.label(8.5, c.soul, true);
    this.fluxBank = this.label(8, c.text, false, 1, 0);
    this.fluxToggle = this.label(7.5, c.text, true, 0.5, 0.5);
    this.fluxAuto = this.label(7.5, c.text, true, 0.5, 0.5);
    this.fluxHint = this.label(7, c.dim, false, 1, 0.5);
    this.fluxChips = this.file.flux.speeds.map(() => this.label(7.5, c.dim, true, 0.5, 0.5));
    // 누를 수 있는 칸 (보이지 않는 영역, HUD가 보일 때만 받음)
    const lay = fluxLayout(this.file.flux.speeds.length);
    const zone = (r: { x: number; y: number; w: number; h: number }, click: FluxClick) => {
      const z = this.scene.add.zone(r.x, r.y, r.w, r.h).setOrigin(0, 0).setDepth(this.depthBase + 5).setInteractive({ useHandCursor: true });
      z.on('pointerdown', () => {
        if (this.visible) this.onFlux?.(click);
      });
      this.all.push(z);
    };
    zone(lay.toggle, { kind: 'toggle' });
    zone(lay.auto, { kind: 'auto' });
    lay.chips.forEach((r, index) => zone(r, { kind: 'speed', index }));
    this.bannerTitle = this.label(13, c.text, true, 0.5, 0, true);
    this.bannerSub = this.label(8.5, c.text, false, 0.5, 0);
    // 창 글 (창 그림 위)
    const top = (size: number, color: string, bold = false, ox = 0, oy = 0) => {
      const l = this.label(size, color, bold, ox, oy);
      l.text.setDepth(this.depthBase + 4);
      return l;
    };
    this.modalTitle = top(12, c.text, true, 0.5, 0);
    this.modalSub = top(8, c.dim, false, 0.5, 0);
    this.modalLines = Array.from({ length: 5 }, (_, i) => top(8.5, c.text, i === 0, 0.5, 0));
  }

  setVisible(on: boolean): void {
    this.visible = on;
    if (!on) {
      for (const o of this.all) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(false);
      this.g.clear();
      this.mg.clear();
      this.banners = [];
      this.rectList = [];
    } else {
      this.g.setVisible(true);
      this.mg.setVisible(true);
    }
  }

  /** 안내 배너 줄에 넣음 (같은 내용이 이미 기다리면 넣지 않음) */
  banner(kind: BannerKind, title: string, sub = ''): void {
    if (this.banners.some((b) => b.title === title && b.sub === sub)) return;
    if (this.banners.length === 0) this.bannerStart = -1;
    this.banners.push({ kind, title, sub });
  }

  /** 구매 키를 누름: 그 카드가 번쩍 */
  pulseCard(index: number, now: number): void {
    if (index >= 0 && index < this.cardFlash.length) this.cardFlash[index] = now;
  }

  /** HUD가 차지하는 영역 (HUD 좌표) */
  rects(): Phaser.Geom.Rectangle[] {
    return this.rectList;
  }

  /** 새 출정: 미리 보기·배너 비움 */
  reset(): void {
    this.previewKey = '';
    this.banners = [];
  }

  update(input: HudInput): void {
    if (!this.visible) return;
    const g = this.g;
    g.clear();
    this.mg.clear();
    this.rectList = [];
    this.drawRunCard(input);
    this.drawDepth(input);
    this.drawShop(input);
    this.drawFlux(input);
    this.drawBanner(input.now);
    this.drawModal(input);
  }

  // ── 그리기 도우미 ──

  private panel(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, border = this.c.border, alpha = this.c.panelAlpha): void {
    g.fillStyle(hex(this.c.panel), alpha).fillRoundedRect(x, y, w, h, L.radius);
    g.lineStyle(1, hex(border), 0.9).strokeRoundedRect(x + 0.5, y + 0.5, w - 1, h - 1, L.radius);
  }

  private dirColor(dir: Dir | null): string {
    return dir === 'a' ? this.c.duel : dir === 'b' ? this.c.sweep : this.c.ki;
  }

  /** 방향의 형태 1단계 이름 (예: 집속 검기) */
  private formName(skillId: string, dir: Dir): string {
    const ladder = ladderOf(this.ladders, skillId);
    return ladder.forms['1'][dir].flatMap((m) => (m.kind === 'behavior' ? [BEHAVIORS[m.behavior].name] : [])).join(', ');
  }

  // ── 왼쪽 아래: 타임 플럭스 (자동 조종·저장 시간 배속) ──

  private drawFlux(input: HudInput): void {
    const fx = input.flux;
    const c = this.c;
    const F = L.flux;
    const g = this.g;
    const lay = fluxLayout(fx.speeds.length);
    const { x, y } = lay;
    const hms = `${Math.floor(fx.bank / 3600)}:${String(Math.floor((fx.bank % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(fx.bank % 60)).padStart(2, '0')}`;
    this.rectList.push(new Phaser.Geom.Rectangle(x, y, F.w, F.h));
    this.panel(g, x, y, F.w, F.h, fx.on ? c.soul : c.border);
    // 머리: 이름과 저장 시간, 그 아래 저장 시간 막대 (상한 대비)
    this.fluxTitle.set(fx.allowed ? '오버클럭' : '오버클럭 · 기록 구간에서만', fx.allowed ? c.soul : c.locked).at(x + L.pad, y + 4);
    this.fluxBank.set(`비축 사이클 ${hms}`, fx.bank > 0 ? c.text : c.dim).at(x + F.w - L.pad, y + 4);
    const barW = F.w - L.pad * 2;
    const barY = y + 17;
    g.fillStyle(hex(c.border), 1).fillRect(x + L.pad, barY, barW, F.barH);
    g.fillStyle(hex(fx.allowed ? c.soul : c.locked), 1).fillRect(x + L.pad, barY, barW * Math.min(1, fx.bank / fx.cap), F.barH);
    // 가운데 줄: 배속 켜기/끄기 알약 + 배속 단계 칸 (고른 단계 강조, 켜져 있으면 채움)
    const rowY = lay.rowY;
    const pill = (lx: number, w: number, label: Label, text: string, on: boolean) => {
      const col = !fx.allowed ? c.locked : on ? c.good : c.dim;
      g.fillStyle(hex(col), on && fx.allowed ? 0.22 : 0.08).fillRoundedRect(lx, rowY, w, F.chipH, L.radius);
      g.lineStyle(1, hex(col), 0.9).strokeRoundedRect(lx + 0.5, rowY + 0.5, w - 1, F.chipH - 1, L.radius);
      label.set(text, col).at(lx + w / 2, rowY + F.chipH / 2);
    };
    pill(x + L.pad, F.pillW, this.fluxToggle, `[${fx.keys.toggle}] ${fx.on ? '켜짐' : '꺼짐'}`, fx.on);
    const chipW = lay.chipW;
    fx.speeds.forEach((sp, i) => {
      const cx = lay.chips[i]!.x;
      const picked = i === fx.index;
      const col = !fx.allowed ? c.locked : picked ? (fx.on ? c.soul : c.text) : c.dim;
      if (picked) g.fillStyle(hex(col), fx.on && fx.allowed ? 0.3 : 0.1).fillRoundedRect(cx, rowY, chipW, F.chipH, L.radius);
      g.lineStyle(1, hex(col), picked ? 0.95 : 0.35).strokeRoundedRect(cx + 0.5, rowY + 0.5, chipW - 1, F.chipH - 1, L.radius);
      this.fluxChips[i]?.set(`×${sp}`, col).at(cx + chipW / 2, rowY + F.chipH / 2);
    });
    // 아래 줄: 자동 조종 알약, 오른쪽에 단계 키 안내 (배속 중이면 실제로 도는 배속)
    const row2 = lay.row2;
    {
      const on = fx.auto || fx.on;
      const col = !fx.allowed ? c.locked : on ? c.good : c.dim;
      g.fillStyle(hex(col), on && fx.allowed ? 0.22 : 0.08).fillRoundedRect(x + L.pad, row2, F.pillW + 14, F.chipH, L.radius);
      g.lineStyle(1, hex(col), 0.9).strokeRoundedRect(x + L.pad + 0.5, row2 + 0.5, F.pillW + 13, F.chipH - 1, L.radius);
      this.fluxAuto.set(`[${fx.keys.auto}] 자동 조종 ${on ? '켜짐' : '꺼짐'}`, col).at(x + L.pad + (F.pillW + 14) / 2, row2 + F.chipH / 2);
    }
    const hint = !fx.allowed ? '새 깊이는 손으로' : fx.on ? `지금 ×${fx.speedNow} · 칸을 누르거나 [${fx.keys.speed}]` : `칸을 누르거나 [${fx.keys.speed}]`;
    this.fluxHint.set(hint, fx.on && fx.allowed ? c.soul : c.dim).at(x + F.w - L.pad, row2 + F.chipH / 2);
  }

  // ── 왼쪽 위: 출정 카드 ──

  private drawRunCard(input: HudInput): void {
    const { ex } = input;
    const c = this.c;
    const k = L.card;
    const s = ex.state;
    const dir = s.dir;
    this.panel(this.g, k.x, k.y, k.w, k.h);
    // 왼쪽 강조선 (방향 색)
    this.g.fillStyle(hex(this.dirColor(dir)), 0.9).fillRect(k.x + 1, k.y + 4, 2, k.h - 8);
    const iconKey = skillIcon(V, s.skillId, dir ? { skillId: s.skillId, dir } : undefined);
    if (iconKey) this.icon.setTexture(iconKey);
    const ix = k.x + 6 + k.icon / 2;
    const iy = k.y + k.h / 2;
    this.icon.setPosition(ix, iy).setDisplaySize(k.icon, k.icon).setVisible(!!iconKey);
    const tx = k.x + 12 + k.icon;
    this.skillName.set(this.gameData.skills.get(s.skillId)?.name ?? s.skillId).at(tx, k.y + 4);
    this.clock.set(formatTime(s.time)).at(k.x + k.w - 6, k.y + 5);
    // 무결성 (쓰러질 때마다 하나씩, 0이면 다이브 강제 종료): 시계 왼쪽 마름모
    const imax = ex.integrityMax;
    for (let i = 0; i < imax; i++) {
      const cx = k.x + k.w - 10 - this.clock.width - i * 8;
      const cy = k.y + 10;
      const pts = [new Phaser.Math.Vector2(cx, cy - 3.5), new Phaser.Math.Vector2(cx + 3, cy), new Phaser.Math.Vector2(cx, cy + 3.5), new Phaser.Math.Vector2(cx - 3, cy)];
      const alive = i < ex.integrity;
      const col = alive ? (ex.integrity === 1 ? c.bad : c.sweep) : c.locked;
      this.g.fillStyle(hex(col), alive ? 0.95 : 0.35).fillPoints(pts, true);
    }
    // 지금 형태 칩 (잡몹 구간 = 소탕, 관문 = 결투, 저절로 바뀜)
    if (dir) {
      const step = formStep(this.file, s, ex.tree, dir);
      const mut = step > this.file.forms.steps.length ? ` · ${stepDef(this.file, step).name}` : '';
      const text = `${this.file.directions[dir].name} · ${step > 0 ? this.formName(s.skillId, dir) : '기본'}${mut}`;
      this.dirChip.set(text, dir === 'a' ? c.duel : c.sweep).at(tx + 4, k.y + 19);
      this.g.fillStyle(hex(this.dirColor(dir)), 0.16).fillRoundedRect(tx, k.y + 18, this.dirChip.width + 8, 12, 2);
      this.g.lineStyle(1, hex(this.dirColor(dir)), 0.7).strokeRoundedRect(tx + 0.5, k.y + 18.5, this.dirChip.width + 7, 11, 2);
    } else this.dirChip.hide();
    // 진화 단계 칸: 소탕·결투 (지금 형태 쪽을 밝게)
    const evoY = k.y + 36;
    this.evo.set('소탕', dir === 'b' ? c.sweep : c.dim).at(tx, evoY - 1);
    const pips = (px: number, d: Dir) => {
      const step = formStep(this.file, s, ex.tree, d);
      for (const st of this.file.forms.steps) {
        const open = stepUnlocked(st, ex.tree);
        const done = step >= st.step;
        const col = done ? this.dirColor(d) : open ? c.border : c.locked;
        this.g.fillStyle(hex(col), done ? (d === dir ? 1 : 0.55) : 0.35).fillRect(px, evoY + 2, 7, 6);
        this.g.lineStyle(1, hex(done ? col : open ? c.dim : c.locked), 0.9).strokeRect(px + 0.5, evoY + 2.5, 6, 5);
        if (!open) this.g.lineStyle(1, hex(c.dim), 0.8).lineBetween(px + 1.5, evoY + 3, px + 5.5, evoY + 7);
        px += 9;
      }
      // 변이 단계: 칸 뒤에 +k
      const k = step - this.file.forms.steps.length;
      const lab = d === 'b' ? this.mutB : this.mutA;
      if (k > 0) {
        lab.set(`+${k}`, d === dir ? this.dirColor(d) : c.dim).at(px, evoY - 1);
        px += lab.width + 2;
      } else lab.hide();
      return px;
    };
    const after = pips(tx + this.evo.width + 4, 'b');
    this.evoDuel.set('결투', dir === 'a' ? c.duel : c.dim).at(after + 4, evoY - 1);
    pips(after + 8 + this.evoDuel.width, 'a');
    const best = input.bestDepth;
    const record = s.maxDepth > best && best > 0;
    this.soulText(input, record);
    const perkH = this.drawPerk(input);
    // 기록은 카드 아래 코어 줄 뒤 (진화 칸 줄에 두면 변이 단계가 늘수록 겹쳤음, 2026-12-08)
    const t = ex.state.trophies ?? 0;
    const rec = [best > 0 ? `기록 ${Math.max(best, s.maxDepth)}` : '', t > 0 ? `전리품 ${t}` : ''].filter(Boolean).join(' · ');
    this.recordLabel.set(rec, record ? c.gold : c.dim).at(L.card.x + 12 + this.soulLine.width + 8, L.soul.y + 0.5);
    // 카드와 그 아래 두 줄(코어·기록, 전리품/연속 처치)이 차지한 자리: 피해 숫자·정예 이름표가 이 위에 겹치지 않게 화면에 알려 줌
    this.rectList.push(new Phaser.Geom.Rectangle(k.x, k.y, k.w, L.soul.y - k.y));
    const lineW = Math.max(12 + this.soulLine.width + (rec ? 8 + this.recordLabel.width : 0), perkH > 0 ? this.perkLine.width + 2 : 0) + 4;
    this.rectList.push(new Phaser.Geom.Rectangle(k.x, L.soul.y - 1, Math.max(k.w, lineW), 13 + perkH));
  }

  /**
   * 방향이 힘을 버는 곳 (출정 카드 아래): 결투형은 결투 전리품 수와 조건, 소탕형은 연속 처치·기 배수·소탕 기세와 끊기기까지 남은 시간 막대.
   * 돌려주는 값 = 차지한 높이
   */
  private drawPerk(input: HudInput): number {
    const { ex } = input;
    const c = this.c;
    const dir = ex.state.dir;
    const x = L.card.x + 2;
    const y = L.perk.y;
    const d = dir ? this.file.directions[dir] : undefined;
    if (d?.trophy) {
      const sec = Math.round(trophySeconds(this.file, ex.tree));
      this.perkLine.set(`결투 전리품 ${ex.state.trophies ?? 0}개 · ${sec}초 안에 돌파 → 데이터 ×${d.trophy.kiMult}`, c.duel).at(x, y);
      return 14;
    }
    if (d?.combo) {
      const n = ex.combo;
      const ki = 1 + Math.min(d.combo.max, n * d.combo.perKill);
      const surge = Math.min(d.combo.gateMax, n * d.combo.gatePerKill);
      const text = n > 0 ? `연속 처치 ${n} · 데이터 ×${ki.toFixed(2)} · 방화벽 피해 +${Math.round(surge * 100)}%` : `연속 처치 0 · ${d.combo.window}초 안에 이어서 처치`;
      this.perkLine.set(text, n > 0 ? c.sweep : c.dim).at(x, y);
      // 끊기기까지 남은 시간 (관문 동안은 멈춤)
      const left = ex.comboLeft() / d.combo.window;
      this.g.fillStyle(0x05060c, 0.8).fillRect(x, y + 13, L.perk.barW, L.perk.barH);
      if (left > 0) this.g.fillStyle(hex(left < 0.3 ? c.bad : c.sweep), 0.95).fillRect(x, y + 13, L.perk.barW * left, L.perk.barH);
      return 18;
    }
    this.perkLine.hide();
    return 0;
  }

  /** 귀환하면 받을 검혼 (이번 출정 최고 깊이 기준) */
  private soulText(input: HudInput, record: boolean): void {
    const { ex } = input;
    const c = this.c;
    const soul = Math.floor(soulForDive(this.file, ex.state.maxDepth, ex.integrityLost, input.bestDepth, ex.state.time, ex.state.bossSoul ?? 0) * input.soulMult);
    const min = this.file.soul.minDepth;
    const rep = ex.state.maxDepth > input.bestDepth ? '' : ` (기록 구간 ${Math.round(repeatFactor(this.file, ex.state.time) * 100)}% · 기록 ${input.bestDepth}을 넘으면 전부)`;
    const bossPart = Math.floor(bossSoulFor(this.file, ex.state.bossSoul ?? 0, ex.integrityLost) * input.soulMult);
    const cut = (ex.integrityLost > 0 ? ` (무결성 -${Math.round(this.file.integrity.soulLoss * ex.integrityLost * 100)}%)` : '') + rep + (bossPart > 0 ? ` · 보스 코어 ${this.num(bossPart)} 포함` : '');
    const text = soul > 0 ? `로그아웃 시 코어 +${this.num(soul)}${cut}  [${input.keys.exit}]${record ? '  · 새 기록!' : ''}` : `깊이 ${min}부터 로그아웃하면 코어를 받음`;
    const x = L.card.x + 2;
    this.soulLine.set(text, soul > 0 ? c.soul : c.dim).at(x + 10, L.soul.y);
    // 검혼 마름모
    const cx = x + 4;
    const cy = L.soul.y + 6;
    this.g.fillStyle(hex(soul > 0 ? c.soul : c.dim), 1).fillPoints(
      [new Phaser.Math.Vector2(cx, cy - 4), new Phaser.Math.Vector2(cx + 3.5, cy), new Phaser.Math.Vector2(cx, cy + 4), new Phaser.Math.Vector2(cx - 3.5, cy)],
      true,
    );
  }

  // ── 위 가운데: 깊이 ──

  private drawDepth(input: HudInput): void {
    const { ex } = input;
    const c = this.c;
    const d = L.depth;
    const cx = V.view.width / 2;
    const s = ex.state;
    const every = this.file.gate.every;
    if (ex.gate) {
      // 관문(결투): 보스 체력바는 화면이 그림. 그 아래 남은 시간
      this.depthTitle.hide();
      this.scaleChip.hide();
      this.depthSub.hide();
      const left = ex.gateTimeLeft() ?? 0;
      const total = gateTimeLimit(this.file, ex.tree, ex.gate.depth, !!ex.gate.final);
      const gy = L.gate.timerY;
      const urgent = left < total * 0.25;
      // 결투형: 전리품까지 남은 시간 / 소탕형: 들고 들어간 소탕 기세
      const dir = ex.state.dir;
      const trophy = dir ? this.file.directions[dir].trophy : undefined;
      // 전리품: 지난 시간이 기본 제한 시간 × within 안 (관문 집중으로 늘어난 시간은 세지 않음)
      const trophyAt = trophySeconds(this.file, ex.tree);
      const trophyLeft = trophy ? trophyAt - (total - left) : 0;
      const surge = (ex.state.gateSurge ?? 1) - 1;
      const extra = trophy ? (trophyLeft > 0 ? `   · 전리품까지 ${trophyLeft.toFixed(1)}초` : '   · 전리품 놓침') : surge > 0 ? `   · 소탕 기세 피해 +${Math.round(surge * 100)}%` : '';
      this.gateLabel.set(`${ex.gate.final ? (finalGate(ex.file, ex.gate.depth)?.unlock ? '커널 게이트' : '최종 방화벽') : `방화벽 ${ex.gate.depth}`} · 결투   남은 시간 ${left.toFixed(1)}초${extra}`, urgent ? c.bad : trophy && trophyLeft > 0 ? c.duel : c.text).at(cx, gy);
      const bw = L.gate.barW;
      this.g.fillStyle(0x05060c, 0.75).fillRect(cx - bw / 2, gy + 13, bw, L.gate.barH);
      this.g.fillStyle(hex(urgent ? c.bad : c.gate), 0.95).fillRect(cx - bw / 2, gy + 13, bw * Math.max(0, left / total), L.gate.barH);
      // 전리품 기준선 (남은 시간이 이 아래로 내려가면 놓침)
      if (trophy) this.g.fillStyle(hex(c.duel), trophyLeft > 0 ? 1 : 0.4).fillRect(cx - bw / 2 + bw * (1 - trophyAt / total) - 0.5, gy + 11, 1.5, L.gate.barH + 4);
      this.rectList.push(new Phaser.Geom.Rectangle(cx - bw / 2, 0, bw, gy + 13 + L.gate.barH));
      return;
    }
    this.gateLabel.hide();
    // 제목: 깊이 n + 축척 칩
    this.depthTitle.set(`깊이 ${s.depth}`, c.text).at(cx, d.y);
    const chipX = cx + this.depthTitle.width / 2 + 6;
    this.scaleChip.set(ex.scale().name, c.soul).at(chipX + 4, d.y + 6);
    this.g.fillStyle(hex(c.soul), 0.14).fillRoundedRect(chipX, d.y + 5, this.scaleChip.width + 8, 12, 2);
    this.g.lineStyle(1, hex(c.soul), 0.6).strokeRoundedRect(chipX + 0.5, d.y + 5.5, this.scaleChip.width + 7, 11, 2);
    // 관문까지 칸: 이 구간(관문 다음 깊이 ~ 관문)의 깊이마다 한 칸, 마지막 칸이 관문
    const ready = ex.gateReady;
    const segStart = Math.floor((s.depth - 1) / every) * every + 1;
    const gateDepth = ready ?? segStart + every - 1;
    const tw = d.trackW;
    const segW = (tw - d.trackGap * (every - 1)) / every;
    const x0 = cx - tw / 2;
    const need = ex.killsNeeded();
    const killFrac = Math.min(1, s.kills / need);
    const pulse = 0.55 + 0.45 * Math.sin((input.now / 1000) * Math.PI * 2 * GLOW_HZ);
    for (let i = 0; i < every; i++) {
      const depth = segStart + i;
      const x = x0 + i * (segW + d.trackGap);
      const isGate = depth === gateDepth;
      const fill = ready !== null ? (isGate ? 0 : 1) : depth < s.depth ? 1 : depth === s.depth ? killFrac : 0;
      this.g.fillStyle(0x05060c, 0.8).fillRect(x, d.trackY, segW, d.trackH);
      this.g.lineStyle(1, hex(c.border), 0.9).strokeRect(x - 0.5, d.trackY - 0.5, segW + 1, d.trackH + 1);
      if (fill > 0) this.g.fillStyle(hex(c.ki), 0.95).fillRect(x, d.trackY, segW * fill, d.trackH);
      if (isGate) {
        this.g.lineStyle(1, hex(c.gate), ready !== null ? pulse : 0.95).strokeRect(x - 0.5, d.trackY - 0.5, segW + 1, d.trackH + 1);
        // 관문 표시: 작은 칼 두 자루(X)
        const gx = x + segW / 2;
        const gy = d.trackY - 4;
        this.g.lineStyle(1.2, hex(c.gate), 1).lineBetween(gx - 3, gy - 3, gx + 3, gy + 3).lineBetween(gx + 3, gy - 3, gx - 3, gy + 3);
      } else if (depth === s.depth && ready === null) this.g.lineStyle(1, hex(c.text), 0.8).strokeRect(x - 0.5, d.trackY - 0.5, segW + 1, d.trackH + 1);
    }
    const toGate = gateDepth - s.depth;
    const sub =
      ready !== null
        ? `방화벽 ${ready} 실패 · 데이터를 모아 강해진 뒤 [${input.keys.retry}] 재도전`
        : `${ex.marching() ? '기록 구간 질주 · ' : ''}소탕 ${Math.floor(s.kills)}/${need}   ·   ${toGate > 0 ? `방화벽(결투)까지 ${toGate}깊이` : '다음 깊이가 방화벽(결투)'}`;
    this.depthSub.set(sub, ready !== null ? c.gold : c.text).at(cx, d.subY);
    this.rectList.push(new Phaser.Geom.Rectangle(cx - tw / 2 - 4, 0, tw + 8 + 40, d.subY + 11));
  }

  // ── 오른쪽 아래: 기와 구매 카드 ──

  private drawShop(input: HudInput): void {
    const { ex } = input;
    const c = this.c;
    const sh = L.shop;
    // 그 스킬에서 쓰는 라인 (예: 기본 베기는 쿨타임 단축 대신 공격 속도)
    const lines = this.file.lines.map((l) => skillLine(this.ladders, ex.state.skillId, l));
    const height = sh.headerH + lines.length * sh.cardH + (lines.length - 1) * sh.gap + 4 + sh.footerH;
    const x = sh.right - sh.w;
    const y0 = sh.bottom - height;
    this.rectList.push(new Phaser.Geom.Rectangle(x, y0, sh.w, height));
    // 머리: 기 (구슬) + 양, 오른쪽에 최대 구매 안내
    const orbX = x + 6;
    const orbY = y0 + 9;
    this.g.fillStyle(hex(c.ki), 0.25).fillCircle(orbX, orbY, 5.5);
    this.g.fillStyle(hex(c.ki), 1).fillCircle(orbX, orbY, 3.5);
    this.g.fillStyle(0xffffff, 0.8).fillCircle(orbX - 1, orbY - 1, 1.2);
    this.kiLabel.set('데이터', c.ki).at(x + 14, y0 + 3);
    this.kiValue.set(this.num(ex.state.ki), c.ki).at(x + 14 + this.kiLabel.width + 4, y0 - 1);
    this.shopHint.set(`${input.keys.buyMax}+숫자: 최대한 구매`, c.dim).at(x + sh.w, y0 + 5);
    // 미리 보기 (구매가 바뀔 때만 다시): 진화 라인은 그 형태로(결투 = 관문 보스 단일, 소탕 = 무리), 나머지는 지금 형태로
    const formOf = (l: LineDef): Dir => l.form ?? ex.state.dir ?? 'b';
    const scenarioOf = (d: Dir) => (d === 'a' ? 'single' : this.file.pacing.sweepScenario);
    const key = `${JSON.stringify(ex.state.counts)}|${ex.state.dir}|${ex.scale().id}`;
    if (key !== this.previewKey) {
      this.previewKey = key;
      this.previews = lines.map((l) => ex.previewBuy(l.id, formOf(l)));
      this.bases = { a: ex.evaluateIn('a'), b: ex.evaluateIn('b') };
    }
    const dpsOf = (ev: Evaluation | null | undefined, d: Dir) => ev?.scenarios.find((sc) => sc.scenario.id === scenarioOf(d))?.rotation.dps ?? 0;
    lines.forEach((line, i) => {
      const cy = y0 + sh.headerH + i * (sh.cardH + sh.gap);
      const d = formOf(line);
      const now = dpsOf(this.bases?.[d], d);
      this.drawCard(input, line, i, x, cy, now > 0 ? dpsOf(this.previews[i], d) / now - 1 : 0);
    });
    // 자동 구매
    const fy = sh.bottom - sh.footerH + 1;
    const ab = input.autoBuy;
    const auto =
      ab === 'locked'
        ? `자동 구매 · 처음 깊이 ${input.autoBuyDepth}에 닿으면 해금`
        : ab === 'on'
          ? `[${input.keys.autoBuy}] 자동 구매 켜짐 · 가까운 ×2·진화부터`
          : `[${input.keys.autoBuy}] 자동 구매 꺼짐 (누르면 켬)`;
    this.autoLine.set(auto, ab === 'on' ? c.good : ab === 'off' ? c.text : c.dim).at(x + 2, fy);
  }

  private drawCard(input: HudInput, line: LineDef, i: number, x: number, y: number, gainRatio: number): void {
    const { ex } = input;
    const c = this.c;
    const sh = L.shop;
    const v = this.cards[i]!;
    const s = ex.state;
    const n = count(s, line.id);
    const block = buyBlock(this.file, s, ex.tree, line.id);
    const affordable = block === null;
    const max = lineMax(this.file, line, ex.tree);
    const flash = Math.max(0, 1 - (input.now - (this.cardFlash[i] ?? -Infinity)) / CARD_FLASH_MS);
    const glow = 0.55 + 0.45 * Math.sin((input.now / 1000) * Math.PI * 2 * GLOW_HZ + i);
    const border = affordable ? c.ki : c.border;
    this.panel(this.g, x, y, sh.w, sh.cardH, border, c.panelAlpha);
    if (affordable) this.g.lineStyle(2, hex(c.ki), 0.25 * glow).strokeRoundedRect(x - 1, y - 1, sh.w + 2, sh.cardH + 2, L.radius + 1);
    if (flash > 0) this.g.fillStyle(0xffffff, 0.35 * flash).fillRoundedRect(x, y, sh.w, sh.cardH, L.radius);
    // 키 배지
    const kx = x + 9;
    const ky = y + 9;
    this.g.fillStyle(hex(affordable ? c.ki : c.border), affordable ? 0.9 : 0.8).fillRoundedRect(kx - 6, ky - 6, 12, 12, 2);
    v.key.set(input.keys.buy[i] ?? '', affordable ? '#05060c' : c.text).at(kx, ky);
    // 이름·단계
    v.name.set(line.name, line.form ? this.dirColor(line.form) : c.text).at(x + 19, y + 3);
    const step = line.form ? formStep(this.file, s, ex.tree, line.form) : 0;
    const level = max !== undefined && !line.form ? `${n}/${max}` : line.form && step > 0 ? `${n}개 · ${step}단계` : `${n}개`;
    v.level.set(level, c.dim).at(x + 19 + v.name.width + 5, y + 4.5);
    // 비용
    const cost =
      block === 'max' ? '최대' : block === 'locked' ? '잠김' : `데이터 ${this.num(costFor(this.file, line, n, ex.tree))}`;
    v.cost.set(cost, block === null ? c.ki : block === 'ki' ? c.bad : c.dim).at(x + sh.w - 5, y + 3);
    // 한 개의 효과 + 다음 한 개로 오르는 DPS
    v.effect.set(this.effectText(ex, line), c.dim).at(x + 6, y + 14.5);
    const thresholdStep = line.form && nextMilestone(this.file, line, n) === n + 1;
    const gain =
      block === 'max' || block === 'locked'
        ? ''
        : thresholdStep
          ? `진화! DPS +${(gainRatio * 100).toFixed(0)}%`
          : gainRatio > 0.0005
              ? `DPS +${(gainRatio * 100).toFixed(gainRatio < 0.1 ? 1 : 0)}%`
              : '';
    v.gain.set(gain, thresholdStep ? c.gold : c.good).at(x + sh.w - 5, y + 14.5);
    // 다음 도약까지 막대
    const { frac, text, color } = this.nextLeap(ex, line, n, block);
    const bx = x + 6;
    const by = y + 28;
    const bw = 70;
    this.g.fillStyle(0x05060c, 0.85).fillRect(bx, by, bw, 4);
    if (frac > 0) this.g.fillStyle(hex(color), 0.95).fillRect(bx, by, bw * Math.min(1, frac), 4);
    v.next.set(text, color).at(bx + bw + 5, by - 3.5);
  }

  /** 라인 한 개의 효과 (화면용 짧은 글) */
  private effectText(ex: Expedition, line: LineDef): string {
    const m = line.perBuy[0];
    if (!m) return line.desc;
    // 쿨타임·공격 간격: 지금 → 다음 한 개 뒤 실제 값 (초)
    if (m.kind === 'stat' && (m.stat === 'cooldown' || m.stat === 'castTime')) {
      const stat = m.stat;
      const label = stat === 'cooldown' ? '쿨타임' : '공격 간격';
      const now = ex.evaluation.skills.find((x) => x.skillId === ex.state.skillId)?.stats[stat];
      const i = this.file.lines.findIndex((l) => l.id === line.id);
      const next = this.previews[i]?.skills.find((x) => x.skillId === ex.state.skillId)?.stats[stat];
      if (now !== undefined && next !== undefined) return `${label} ${now.toFixed(2)} → ${next.toFixed(2)}초`;
      if (now !== undefined) return `${label} ${now.toFixed(2)}초`;
    }
    const where = line.form === 'a' ? '방화벽 ' : line.form === 'b' ? '잡몹 구간 ' : '';
    return `${where}${line.perBuy.map((x) => this.modText(x)).join(', ')} / 개`;
  }

  private modText(m: ModifierDef): string {
    if (m.kind === 'stat' && m.op === 'percent') {
      const v = `+${Math.round(m.value * 100)}%`;
      if (m.stat === 'damage') return `${m.scope === 'global' ? '모든' : '주력'} 피해 ${v}`;
      if (m.stat === 'cooldown') return `쿨타임 회복 ${v}`;
      if (m.stat === 'castTime') return `공격 속도 ${v}`;
    }
    return describeModifier(this.gameData, m);
  }

  /** 다음 도약(마일스톤 배수·진화 단계)까지: 막대 비율, 글, 색 */
  private nextLeap(ex: Expedition, line: LineDef, n: number, block: ReturnType<typeof buyBlock>): { frac: number; text: string; color: string } {
    const c = this.c;
    if (line.form) {
      // 다음 단계 (정해진 단계 뒤는 끝없는 변이 단계)
      let st = 1;
      while (stepDef(this.file, st).count <= n) st++;
      const next = stepDef(this.file, st);
      const prev = st > 1 ? stepDef(this.file, st - 1).count : 0;
      const frac = (n - prev) / (next.count - prev);
      if (block === 'locked') return { frac, text: `${next.name}: 코어 트리 해금`, color: c.dim };
      return { frac, text: `${next.name}까지 ${next.count - n}개`, color: this.dirColor(line.form) };
    }
    const next = nextMilestone(this.file, line, n);
    const max = lineMax(this.file, line, ex.tree);
    if (block === 'max' || next === undefined || (max !== undefined && next > max)) return { frac: 1, text: block === 'max' ? '최대' : '', color: c.dim };
    const counts = line.milestones?.counts ?? [];
    const prev = counts.filter((x) => x <= n).pop() ?? 0;
    const mult = line.milestones?.modifiers[0];
    const label = mult && mult.kind === 'stat' ? `×${mult.value}` : '도약';
    return { frac: (n - prev) / (next - prev), text: `${label}까지 ${next - n}개`, color: c.gold };
  }

  // ── 가운데: 안내 배너 ──

  private bannerColor(kind: BannerKind): string {
    const c = this.c;
    switch (kind) {
      case 'milestone':
      case 'record':
      case 'elite':
        return c.gold;
      case 'scale':
        return c.soul;
      case 'gate':
      case 'phase':
        return c.gate;
      case 'gateClear':
        return c.good;
      case 'trophy':
        return c.duel;
      case 'combo':
        return c.sweep;
      case 'gateFail':
      case 'down':
        return c.bad;
      default:
        return c.ki;
    }
  }

  private drawBanner(now: number): void {
    const b = L.banner;
    const head = this.banners[0];
    if (!head) {
      this.bannerTitle.hide();
      this.bannerSub.hide();
      return;
    }
    if (this.bannerStart < 0) this.bannerStart = now;
    // 줄이 길면 하나당 시간을 줄임
    const dur = this.c.bannerSeconds * 1000 * Math.max(BANNER_QUEUE_SPEEDUP, 1 - 0.2 * (this.banners.length - 1));
    const age = now - this.bannerStart;
    if (age >= dur) {
      this.banners.shift();
      this.bannerStart = this.banners.length ? now : -1;
      return this.drawBanner(now);
    }
    const pop = age < b.popMs ? 1 + 0.12 * (1 - age / b.popMs) : 1;
    const alpha = age > dur - b.fadeMs ? Math.max(0, (dur - age) / b.fadeMs) : 1;
    const color = this.bannerColor(head.kind);
    const cx = V.view.width / 2;
    const w = b.w * pop;
    const h = (head.sub ? b.h : b.h - 12) * pop;
    const x = cx - w / 2;
    const y = b.y - (h - b.h) / 2;
    this.g.fillStyle(hex(this.c.panel), 0.86 * alpha).fillRoundedRect(x, y, w, h, L.radius);
    this.g.lineStyle(1, hex(color), 0.9 * alpha).strokeRoundedRect(x + 0.5, y + 0.5, w - 1, h - 1, L.radius);
    this.g.fillStyle(hex(color), 0.9 * alpha).fillRect(x + 8, y, w - 16, 1.5);
    this.bannerTitle.set(head.title, color).at(cx, y + 4 * pop);
    this.bannerTitle.text.setAlpha(alpha).setScale(pop);
    this.bannerSub.set(head.sub, this.c.text).at(cx, y + 22 * pop);
    this.bannerSub.text.setAlpha(alpha);
    this.rectList.push(new Phaser.Geom.Rectangle(x, y, w, h));
  }

  // ── 창: 방향 고르기·귀환 확인 ──

  private drawModal(input: HudInput): void {
    const retOpen = input.modal === 'return';
    if (!retOpen) {
      this.modalTitle.hide();
      this.modalSub.hide();
      for (const l of this.modalLines) l.hide();
      return;
    }
    const mg = this.mg;
    mg.fillStyle(0x05060c, 0.55).fillRect(0, 0, V.view.width, V.view.height);
    this.drawReturn(input);
  }

  private drawReturn(input: HudInput): void {
    const { ex } = input;
    const c = this.c;
    const m = L.ret;
    const x = (V.view.width - m.w) / 2;
    const y = (V.view.height - m.h) / 2;
    this.panel(this.mg, x, y, m.w, m.h, c.soul, 0.96);
    const cx = V.view.width / 2;
    const soul = Math.floor(soulForDive(this.file, ex.state.maxDepth, ex.integrityLost, input.bestDepth, ex.state.time, ex.state.bossSoul ?? 0) * input.soulMult);
    const record = ex.state.maxDepth > input.bestDepth;
    const cut = (ex.integrityLost > 0 ? ` (무결성 ${ex.integrityLost} 손실 -${Math.round(this.file.integrity.soulLoss * ex.integrityLost * 100)}%)` : '') + (record ? '' : ` (기록 ${input.bestDepth}을 못 넘음 · 진행 시간 비례 ${Math.round(repeatFactor(this.file, ex.state.time) * 100)}%, ${Math.round(this.file.soul.repeatSeconds / 60)}분이면 전부)`);
    this.modalTitle.set('로그아웃할까요?', c.text).at(cx, y + 8);
    this.modalSub.set(`이번 다이브 최고 깊이 ${ex.state.maxDepth}${record ? ' (새 기록)' : ''}`, record ? c.gold : c.dim).at(cx, y + 26);
    const rows: [string, string][] = [
      [soul > 0 ? `코어 +${this.num(soul)}${cut}` : `코어 없음 (깊이 ${this.file.soul.minDepth}부터)`, soul > 0 ? c.soul : c.dim],
      ['남는 것: 코어 · 기록 · 해금', c.text],
      ['사라지는 것: 이번 다이브의 구매 · 데이터', c.dim],
      [`[${input.keys.retry}] 로그아웃        [${input.keys.exit}] 계속 싸우기`, c.gold],
    ];
    rows.forEach(([t, col], i) => this.modalLines[i]!.set(t, col).at(cx, y + 44 + i * 16 + (i === 3 ? 6 : 0)));
    this.modalLines[4]!.set(`[${input.keys.options}] 옵션 (숫자 표기 · 소리 · 화면)`, c.dim).at(cx, y + 44 + 4 * 16 + 6);
  }
}
