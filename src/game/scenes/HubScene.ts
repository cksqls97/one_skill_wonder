import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import type { Loadout } from '../../core/data/types';
import { describeModifier } from '../../core/items/describe';
import { itemFocusLabel, setFocusLabel } from '../../core/items/labels';
import { equip, getSetStatuses } from '../../core/items/loadout';
import { evaluate } from '../../core/combat/evaluate';
import { BEHAVIORS } from '../../core/combat/behaviors';
import { sweepChestRolls, duelClearRolls } from '../../core/loot/dungeons';
import {
  difficultyUnlocked,
  equipOwned,
  exchangeCost,
  exchangeItem,
  loadPreset,
  savePreset,
  shardsToNextExchange,
  targetItems,
  targetSetups,
  unownedEquipped,
  type ProgressState,
} from '../../core/progress/progress';
import type { ProgressStore } from '../progressStore';
import { formatTime, hexColor, itemColor } from './farmUi';
import { formatDamage, visualsConfig as V } from './visuals';

/**
 * 정비소 (거점 화면): 가진 장비 장착(무료), 세트 상태, 장착하면 전투력이 어떻게 바뀌는지 미리보기,
 * 프리셋, 조각 교환(천장), 던전 선택. 마우스로 조작.
 * 상태 규칙은 core/progress, 저장은 ProgressStore. 화면 설정은 data/visuals.json hub.
 */

type Tab = 'equip' | 'exchange' | 'dungeon';

/** 화면 입장 콜백 (DungeonScene이 받음) */
export interface HubHooks {
  enterDungeon: (dungeonId: string, difficultyId: string) => void;
  enterTraining: () => void;
}

/** 내용 영역 아래 끝과 안내 글 줄 (기준 화면 좌표, 화면 높이 기준) */
const CONTENT_BOTTOM_GAP = 16;
/** 글자 크기 차이: 보조 글(구분자 등)은 기본보다 1 작게 */
const SMALL_DELTA = 1;
/** 칸 안쪽 여백 */
const PAD = 4;
/** 제목 줄 조각 수 x, 탭 줄 y (기준 화면 좌표) */
const SHARDS_X = 70;
const TABS_Y = 24;
/** 장착 장비 칸: 부위 이름 다음 아이템 이름이 시작하는 거리 */
const SLOT_ITEM_X = 44;
/** 던전 탭 난이도 줄의 열 위치 (카드 왼쪽에서): 권장 전투력, 적 체력·보상, 기록 */
const DIFF_COLS = { power: 60, info: 170, record: 340 };
/** 미리보기 칸의 수정자 목록 최대 줄 수 (넘치면 생략) */
const PREVIEW_MAX_MODS = 8;
/** 세트 단계 알림: 보이는 시간(ms)과 사라지는 시간(ms), 글자 크기 배율(제목 대비) */
const NOTICE_MS = 2600;
const NOTICE_FADE_MS = 500;
const NOTICE_SCALE = 1.3;

/** 칸 위치 (data/visuals.json hub.columns: [x, 폭], 검증에서 두 값 확인) */
function column(name: 'left' | 'mid' | 'right'): { x: number; w: number } {
  const [x = 0, w = 0] = V.hub.columns[name];
  return { x, w };
}

export class HubScene extends Phaser.Scene {
  private tab: Tab = 'equip';
  private slotId: string;
  private scroll = 0;
  private hoverItem: string | null = null;
  /** 조각 교환: 한 번 누르면 확인 대기, 같은 아이템을 한 번 더 누르면 교환 */
  private confirmExchange: string | null = null;
  private message = '';
  private objs: Phaser.GameObjects.GameObject[] = [];
  private previewObjs: Phaser.GameObjects.GameObject[] = [];
  /** 장착 미리보기 계산 결과 (장비가 바뀌면 비움) */
  private previewCache = new Map<string, Evaluation>();
  private previewFor: Loadout | null = null;
  /** 세트 단계가 켜질 때 크게 뜨는 알림 (다시 그려도 남게 objs와 따로) */
  private notice: Phaser.GameObjects.Text | null = null;

  constructor(
    private readonly gameData: GameData,
    private readonly store: ProgressStore,
    private readonly hooks: HubHooks,
  ) {
    super('HubScene');
    this.slotId = gameData.slots[0]!.id;
  }

  private get zoom(): number {
    return this.scale.height / V.view.height;
  }

  create(): void {
    const fit = () => {
      this.cameras.main.setSize(this.scale.width, this.scale.height).setZoom(this.zoom).centerOn(V.view.width / 2, V.view.height / 2);
      this.render();
    };
    this.cameras.main.setBackgroundColor(V.hub.colors.background);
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
    fit();
  }

  // ── 그리기 도우미 ──────────────────────────────────────────

  private style(size: number, color: string): Phaser.Types.GameObjects.Text.TextStyle {
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, resolution: this.zoom };
  }

  private text(x: number, y: number, s: string, color = V.hub.colors.text, size = V.hub.fontSize, into = this.objs): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, s, this.style(size, color));
    into.push(t);
    return t;
  }

  private button(x: number, y: number, label: string, onClick: () => void, opts: { active?: boolean; disabled?: boolean; color?: string } = {}): Phaser.GameObjects.Text {
    const c = V.hub.colors;
    const t = this.add.text(x, y, label, {
      ...this.style(V.hub.fontSize, opts.disabled ? c.dim : (opts.color ?? (opts.active ? c.background : c.text))),
      backgroundColor: opts.active ? c.accent : c.hover,
      padding: { x: 4, y: 1 },
    });
    if (!opts.disabled) {
      t.setInteractive({ useHandCursor: true }).on('pointerdown', onClick);
      if (!opts.active) t.on('pointerover', () => t.setBackgroundColor(c.selected)).on('pointerout', () => t.setBackgroundColor(c.hover));
    }
    this.objs.push(t);
    return t;
  }

  /** 마우스를 올릴 수 있는 줄 (배경 사각형) */
  private row(x: number, y: number, w: number, color: string | null, onClick?: () => void, onHover?: (on: boolean) => void): Phaser.GameObjects.Rectangle {
    const c = V.hub.colors;
    const base = color ? hexColor(color) : hexColor(c.panel);
    const r = this.add.rectangle(x, y, w, V.hub.rowHeight, base, color ? 1 : 0).setOrigin(0, 0);
    if (onClick || onHover) {
      r.setInteractive({ useHandCursor: !!onClick });
      r.on('pointerover', () => {
        if (!color) r.setFillStyle(hexColor(c.hover), 1);
        onHover?.(true);
      });
      r.on('pointerout', () => {
        if (!color) r.setFillStyle(base, 0);
        onHover?.(false);
      });
      if (onClick) r.on('pointerdown', onClick);
    }
    this.objs.push(r);
    return r;
  }

  private panel(col: 'left' | 'mid' | 'right', title: string): { x: number; w: number; y: number } {
    const { x, w } = column(col);
    const top = V.hub.top;
    const bottom = V.view.height - CONTENT_BOTTOM_GAP;
    const c = V.hub.colors;
    const g = this.add.graphics();
    g.fillStyle(hexColor(c.panel), 1).fillRect(x, top, w, bottom - top);
    g.lineStyle(1, hexColor(c.border), 1).strokeRect(x + 0.5, top + 0.5, w - 1, bottom - top - 1);
    this.objs.push(g);
    this.text(x + PAD, top + 2, title, c.accent);
    return { x, w, y: top + V.hub.rowHeight + 4 };
  }

  private clear(list: Phaser.GameObjects.GameObject[]): void {
    for (const o of list) o.destroy();
    list.length = 0;
  }

  // ── 화면 ──────────────────────────────────────────────────

  private render(): void {
    this.clear(this.objs);
    this.clear(this.previewObjs);
    const c = V.hub.colors;
    const s = this.store.state;
    const ev = this.store.evaluation();
    if (this.previewFor !== s.loadout) {
      this.previewCache.clear();
      this.previewFor = s.loadout;
    }

    // 제목 줄: 정비소 · 조각 · 전투력(상황별 DPS)
    this.text(8, 6, '정비소', c.accent, V.hub.titleSize);
    this.text(SHARDS_X, 9, `조각 ${s.shards}`, c.shards);
    const dps = ev.scenarios.map((sc) => `${sc.scenario.name} ${formatDamage(sc.rotation.dps, 'short')}`).join(' · ');
    this.text(V.view.width - 8, 9, `전투력 ${formatDamage(ev.combatPower, 'short')}  (${dps})`, c.set).setOrigin(1, 0);

    // 탭
    let x = 8;
    const tabs: [Tab, string][] = [
      ['equip', '장비'],
      ['exchange', '조각 교환'],
      ['dungeon', '던전'],
    ];
    for (const [id, label] of tabs) {
      const b = this.button(x, TABS_Y, label, () => this.setTab(id), { active: this.tab === id });
      x += b.width + 4;
    }
    this.button(x + 8, TABS_Y, '훈련장 ▶', () => this.hooks.enterTraining(), { color: c.good });

    if (this.tab === 'dungeon') this.renderDungeons(ev);
    else {
      this.renderSlots(ev);
      this.renderItemList();
      this.renderPreview();
    }
    // 안내 글
    const cheat = unownedEquipped(s).length;
    const hint = this.message || (cheat ? `가지지 않은 장비 ${cheat}개를 장착 중 (디버그 패널의 치트 장착)` : '');
    this.text(8, V.view.height - CONTENT_BOTTOM_GAP + 3, hint, this.message ? c.accent : c.bad);
  }

  private setTab(tab: Tab): void {
    this.tab = tab;
    this.scroll = 0;
    this.hoverItem = null;
    this.confirmExchange = null;
    this.message = '';
    this.render();
  }

  /** 왼쪽: 부위별 장착 장비(누르면 그 부위 선택), 세트 상태, 프리셋 */
  private renderSlots(ev: Evaluation): void {
    const c = V.hub.colors;
    const rh = V.hub.rowHeight;
    const s = this.store.state;
    const p = this.panel('left', '장착 장비');
    let y = p.y;
    for (const slot of this.gameData.slots) {
      const id = s.loadout[slot.id];
      const selected = slot.id === this.slotId;
      this.row(p.x + 2, y, p.w - 4, selected ? c.selected : null, () => {
        this.slotId = slot.id;
        this.scroll = 0;
        this.confirmExchange = null;
        this.render();
      }, (on) => {
        if (!id) return;
        this.hoverItem = on ? id : this.hoverItem === id ? null : this.hoverItem;
        this.renderPreview();
      });
      this.text(p.x + PAD, y + 2, slot.name, c.dim);
      if (id) {
        const owned = s.owned.includes(id);
        this.text(p.x + SLOT_ITEM_X, y + 2, `${this.gameData.items.get(id)!.name}${owned ? '' : ' (미소유)'}`, owned ? itemColor(this.gameData, id) : c.bad);
      } else this.text(p.x + SLOT_ITEM_X, y + 2, '-', c.dim);
      y += rh;
    }
    // 세트 상태
    y += 4;
    this.text(p.x + PAD, y, '세트', c.accent);
    y += rh;
    if (ev.sets.length === 0) {
      this.text(p.x + PAD, y, '장착한 세트 없음', c.dim);
      y += rh;
    }
    for (const st of ev.sets) {
      const active = st.activeTiers.length > 0;
      const tiers = st.tiers.map((t) => (st.activeTiers.includes(t) ? `${t}✓` : `${t}`)).join(' ');
      this.text(p.x + PAD, y, `${st.name} ${st.count}개  [${tiers}]`, active ? c.set : c.dim);
      y += rh;
    }
    // 주력 스킬: 장비를 가장 많이 투자한 스킬
    const main = Object.entries(ev.investment).sort((a, b) => b[1] - a[1])[0];
    if (main) this.text(p.x + PAD, y, `주력 스킬: ${this.gameData.skills.get(main[0])?.name ?? main[0]}`, c.good);
    // 프리셋 (아래쪽)
    const presetsTop = V.view.height - CONTENT_BOTTOM_GAP - s.presets.length * (rh + 2) - 4;
    s.presets.forEach((preset, i) => {
      const py = presetsTop + i * (rh + 2);
      const filled = preset ? Object.values(preset).filter(Boolean).length : 0;
      this.text(p.x + PAD, py + 1, `프리셋 ${i + 1}  ${preset ? `${filled}부위` : '비어 있음'}`, preset ? c.text : c.dim);
      const save = this.button(p.x + p.w - 4, py, '저장', () => {
        this.store.set(savePreset(this.store.state, i));
        this.message = `프리셋 ${i + 1}에 지금 장비를 저장함`;
        this.render();
      });
      save.setX(save.x - save.width);
      const load = this.button(save.x - 4, py, '불러오기', () => {
        this.message = `프리셋 ${i + 1} 불러옴 (가진 장비만 장착)`;
        this.applyLoadoutChange(loadPreset(this.gameData, this.store.state, i));
      }, { disabled: !preset });
      load.setX(load.x - load.width);
    });
  }

  /** 가운데: 선택한 부위의 아이템 (장비 탭 = 가진 것, 교환 탭 = 전부와 조각 비용) */
  private renderItemList(): void {
    const c = V.hub.colors;
    const rh = V.hub.rowHeight;
    const s = this.store.state;
    const slot = this.gameData.slots.find((sl) => sl.id === this.slotId)!;
    const all = [...this.gameData.items.values()].filter((i) => i.slotType === slot.slotType);
    const exchange = this.tab === 'exchange';
    const items = exchange ? all : all.filter((i) => s.owned.includes(i.id));
    const p = this.panel('mid', exchange ? `${slot.name} · 조각 교환 (보유 ${s.shards})` : `${slot.name} · 가진 장비 ${items.length}/${all.length}`);
    let y = p.y;
    const bottom = V.view.height - CONTENT_BOTTOM_GAP - 2;
    const equipped = s.loadout[slot.id];
    if (!exchange && equipped) {
      this.row(p.x + 2, y, p.w - 4, null, () => this.applyLoadoutChange(equipOwned(this.gameData, this.store.state, slot.id, null)));
      this.text(p.x + PAD, y + 2, '(빼기)', c.dim);
      y += rh;
    }
    if (items.length === 0) {
      this.text(p.x + PAD, y + 2, '아직 없음: 던전에서 얻거나 조각으로 교환', c.dim);
      return;
    }
    const visible = Math.max(1, Math.floor((bottom - y) / rh));
    this.scroll = Math.min(this.scroll, Math.max(0, items.length - visible));
    for (const item of items.slice(this.scroll, this.scroll + visible)) {
      const owned = s.owned.includes(item.id);
      const isEquipped = equipped === item.id;
      const cost = exchangeCost(this.gameData, this.store.dungeons, item.id);
      const affordable = s.shards >= cost;
      const confirming = this.confirmExchange === item.id;
      const onClick = exchange
        ? owned || !affordable
          ? undefined
          : () => this.tryExchange(item.id, cost)
        : () => this.applyLoadoutChange(equipOwned(this.gameData, this.store.state, slot.id, item.id));
      this.row(p.x + 2, y, p.w - 4, isEquipped && !exchange ? c.selected : confirming ? c.hover : null, onClick, (on) => {
        this.hoverItem = on ? item.id : this.hoverItem === item.id ? null : this.hoverItem;
        this.renderPreview();
      });
      this.text(p.x + PAD, y + 2, `${isEquipped && !exchange ? '▶ ' : ''}${item.name}`, itemColor(this.gameData, item.id));
      const right = exchange
        ? owned
          ? '보유'
          : confirming
            ? `한 번 더 → 교환 (${cost})`
            : `조각 ${cost}`
        : itemFocusLabel(this.gameData, item);
      const rightColor = exchange && !owned ? (affordable ? c.good : c.bad) : c.dim;
      this.text(p.x + p.w - PAD, y + 3, right, rightColor, V.hub.fontSize - SMALL_DELTA).setOrigin(1, 0);
      y += rh;
    }
    if (items.length > visible) this.text(p.x + p.w - PAD, V.hub.top + 2, `${this.scroll + 1}-${Math.min(items.length, this.scroll + visible)} / ${items.length} (휠)`, c.dim, V.hub.fontSize - SMALL_DELTA).setOrigin(1, 0);
  }

  /**
   * 장비 변경을 적용하고, 세트 단계가 새로 켜졌으면 크게 알림 (예: "폭풍 회전 방어구 4피스 · 잔상 분신").
   * 켜진 형태 변화 이름은 다음 던전 입장 때도 안내 (ProgressStore highlights)
   */
  private applyLoadoutChange(next: ProgressState | null): void {
    if (!next) return;
    const before = getSetStatuses(this.gameData, this.store.state.loadout);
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
    if (lines.length === 0) return;
    this.store.addHighlights(forms);
    this.showNotice(lines);
  }

  private showNotice(lines: string[]): void {
    const c = V.hub.colors;
    this.notice?.destroy();
    const t = this.add
      .text(V.view.width / 2, V.hub.top + 30, lines, {
        ...this.style(Math.round(V.hub.titleSize * NOTICE_SCALE), c.set),
        align: 'center',
        backgroundColor: `${c.panel}ee`,
        padding: { x: 10, y: 6 },
        stroke: c.background,
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0)
      .setDepth(10);
    this.notice = t;
    this.tweens.add({ targets: t, alpha: 0, delay: NOTICE_MS, duration: NOTICE_FADE_MS, onComplete: () => t.destroy() });
  }

  private tryExchange(itemId: string, cost: number): void {
    if (this.confirmExchange !== itemId) {
      this.confirmExchange = itemId;
      this.message = `한 번 더 누르면 조각 ${cost}개로 ${this.gameData.items.get(itemId)!.name}을(를) 얻음`;
      this.render();
      return;
    }
    const next = exchangeItem(this.gameData, this.store.dungeons, this.store.state, itemId);
    this.confirmExchange = null;
    this.message = next ? `교환 완료: ${this.gameData.items.get(itemId)!.name} (장비 탭에서 장착)` : '교환할 수 없음';
    if (next) this.store.set(next);
    else this.render();
  }

  /** 장착했을 때의 최종 수치 (아이템을 지금 선택한 부위가 아니라 그 아이템의 부위에 낌) */
  private previewEvaluation(itemId: string): { ev: Evaluation; slotId: string } {
    const item = this.gameData.items.get(itemId)!;
    const slotId = this.gameData.slots.find((sl) => sl.slotType === item.slotType)!.id;
    const key = `${slotId}|${itemId}`;
    let ev = this.previewCache.get(key);
    if (!ev) {
      ev = evaluate(this.gameData, equip(this.gameData, this.store.state.loadout, slotId, itemId));
      this.previewCache.set(key, ev);
    }
    return { ev, slotId };
  }

  /** 오른쪽: 마우스를 올린 아이템의 설명과 장착하면 바뀌는 전투력, 없으면 지금 상태 요약 */
  private renderPreview(): void {
    if (this.tab === 'dungeon') return;
    this.clear(this.previewObjs);
    const into = this.previewObjs;
    const c = V.hub.colors;
    const rh = V.hub.rowHeight;
    const { x, w } = column('right');
    const top = V.hub.top;
    const g = this.add.graphics();
    g.fillStyle(hexColor(c.panel), 1).fillRect(x, top, w, V.view.height - CONTENT_BOTTOM_GAP - top);
    g.lineStyle(1, hexColor(c.border), 1).strokeRect(x + 0.5, top + 0.5, w - 1, V.view.height - CONTENT_BOTTOM_GAP - top - 1);
    into.push(g);
    const cur = this.store.evaluation();
    let y = top + 2;
    const line = (s: string, color = c.text, size = V.hub.fontSize) => {
      const t = this.text(x + PAD, y, s, color, size, into).setWordWrapWidth(w - PAD * 2, true);
      y += Math.max(rh, t.height + 2);
    };
    const id = this.hoverItem;
    if (!id) {
      line('지금 장비', c.accent);
      for (const sc of cur.scenarios) line(`${sc.scenario.name} DPS ${formatDamage(sc.rotation.dps, 'short')}`);
      if (cur.ultimate) line(`궁극기 [R] ${cur.ultimate.def.name}`, c.set);
      y += 4;
      line('아이템에 마우스를 올리면 장착했을 때 전투력이 어떻게 바뀌는지 보입니다.', c.dim);
      return;
    }
    const item = this.gameData.items.get(id)!;
    line(item.name, itemColor(this.gameData, id), V.hub.fontSize + 1);
    const label = itemFocusLabel(this.gameData, item);
    const slotName = this.gameData.slots.find((sl) => sl.slotType === item.slotType)?.name ?? '';
    line(`${slotName}${label ? ` · ${label}` : ''}`, c.dim);
    // 장착하면 (이미 장착한 아이템이면 지금 값)
    const { ev } = this.previewEvaluation(id);
    const pct = (a: number, b: number) => (b === 0 ? '' : `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(1)}%`);
    const same = Object.values(this.store.state.loadout).includes(id);
    line(same ? '장착 중' : '장착하면', c.accent);
    for (const sc of ev.scenarios) {
      const before = cur.scenarios.find((x2) => x2.scenario.id === sc.scenario.id)!.rotation.dps;
      const after = sc.rotation.dps;
      const color = Math.abs(after - before) < 1e-6 ? c.dim : after > before ? c.good : c.bad;
      line(`${sc.scenario.name} ${formatDamage(before, 'short')} → ${formatDamage(after, 'short')} ${pct(after, before)}`, color);
    }
    y += 2;
    let shown = 0;
    for (const m of item.modifiers) {
      if (shown++ >= PREVIEW_MAX_MODS) break;
      line(`· ${describeModifier(this.gameData, m)}`, c.text, V.hub.fontSize - SMALL_DELTA);
    }
    if (item.setId) {
      const set = this.gameData.sets.get(item.setId)!;
      const count = ev.sets.find((st) => st.setId === set.id)?.count ?? 0;
      y += 2;
      line(`${set.name} [${setFocusLabel(this.gameData, set)}] · 장착하면 ${count}개`, c.set);
      for (const [tier, mods] of Object.entries(set.tiers)) {
        const on = count >= Number(tier);
        for (const m of mods) {
          if (shown++ >= PREVIEW_MAX_MODS * 2) break;
          line(`${tier}피스: ${describeModifier(this.gameData, m)}`, on ? c.text : c.dim, V.hub.fontSize - SMALL_DELTA);
        }
      }
    }
  }

  /**
   * 목표 세팅 줄: ◀ ▶로 고르면(없음 포함) 진행(가진 부위 / 전체)과 다음 교환까지 조각을 보여 줌.
   * 목표 세팅 중 아직 없는 아이템은 던전에서 더 잘 나옴 (loot.targetBoost). 아래 끝 y를 돌려줌
   */
  private renderTarget(x: number, y: number, w: number): number {
    const c = V.hub.colors;
    const s = this.store.state;
    const setups = targetSetups(this.gameData);
    const i = setups.findIndex((t) => t.buildId === s.target);
    const cycle = (d: number) => {
      // -1 = 없음
      const n = ((i + 1 + d + setups.length + 1) % (setups.length + 1)) - 1;
      this.store.setTarget(n < 0 ? null : setups[n]!.buildId);
    };
    const g = this.add.graphics();
    g.fillStyle(hexColor(c.panel), 1).fillRect(x, y, w, V.hub.rowHeight + 6);
    g.lineStyle(1, hexColor(c.border), 1).strokeRect(x + 0.5, y + 0.5, w - 1, V.hub.rowHeight + 5);
    this.objs.push(g);
    this.text(x + PAD * 2, y + 4, '목표 세팅', c.accent);
    const left = this.button(x + 56, y + 3, '◀', () => cycle(-1));
    const name = this.text(left.x + left.width + 6, y + 4, i < 0 ? '없음 (고르면 진행이 보이고 더 잘 나옴)' : setups[i]!.name, i < 0 ? c.dim : c.set);
    this.button(name.x + name.width + 6, y + 3, '▶', () => cycle(1));
    if (i >= 0) {
      const items = targetItems(this.gameData, s);
      const have = items.filter((id) => s.owned.includes(id)).length;
      const need = shardsToNextExchange(this.gameData, this.store.dungeons, s);
      const status = have === items.length ? `${have}/${items.length} 완성!` : `${have}/${items.length}  ·  ${need === 0 ? '조각으로 바로 교환 가능' : `다음 교환까지 조각 ${need}`}`;
      this.text(x + w - PAD * 2, y + 4, status, have === items.length ? c.good : c.text).setOrigin(1, 0);
    }
    return y + V.hub.rowHeight + 6;
  }

  /** 던전 탭: 던전마다 설명과 난이도별 권장 전투력·기록·입장 */
  private renderDungeons(ev: Evaluation): void {
    const c = V.hub.colors;
    const rh = V.hub.rowHeight;
    const f = this.store.dungeons;
    const s = this.store.state;
    const x = column('left').x;
    const w = column('right').x + column('right').w - x;
    const top = this.renderTarget(x, V.hub.top, w) + 4;
    const bottom = V.view.height - CONTENT_BOTTOM_GAP;
    const gap = 6;
    const h = (bottom - top - gap * (f.dungeons.length - 1)) / f.dungeons.length;
    f.dungeons.forEach((d, i) => {
      const y0 = top + i * (h + gap);
      const g = this.add.graphics();
      g.fillStyle(hexColor(c.panel), 1).fillRect(x, y0, w, h);
      g.lineStyle(1, hexColor(c.border), 1).strokeRect(x + 0.5, y0 + 0.5, w - 1, h - 1);
      this.objs.push(g);
      this.text(x + PAD * 2, y0 + 4, d.name, c.accent, V.hub.titleSize);
      const kind = d.kind === 'sweep' ? `소탕전 · ${d.sweep.duration}초 · 잡몹만` : '결투 · 보스 1대1';
      this.text(x + w - PAD * 2, y0 + 7, kind, d.kind === 'sweep' ? c.single : c.weapon).setOrigin(1, 0);
      const desc = this.text(x + PAD * 2, y0 + 4 + V.hub.titleSize + 6, d.description, c.dim).setWordWrapWidth(w - PAD * 4, true);
      let y = desc.y + desc.height + 6;
      for (const diff of f.difficulties) {
        const unlocked = difficultyUnlocked(f, s, d.id, diff.id);
        const rec = s.clears[d.id]?.[diff.id];
        const enough = ev.combatPower >= diff.recommendedPower;
        this.text(x + PAD * 2, y + 2, diff.name, unlocked ? c.text : c.dim);
        this.text(x + DIFF_COLS.power, y + 2, `권장 전투력 ${formatDamage(diff.recommendedPower, 'short')}`, unlocked ? (enough ? c.good : c.bad) : c.dim);
        const reward =
          d.kind === 'sweep'
            ? `상자 ${sweepChestRolls(d.sweep, diff, d.sweep.chestThresholds[0]!)}~${sweepChestRolls(d.sweep, diff, d.sweep.chestThresholds[d.sweep.chestThresholds.length - 1]!)}개`
            : `완료 보상 ${duelClearRolls(d.duel, diff)}개 + 카드 1장`;
        this.text(x + DIFF_COLS.info, y + 2, `적 체력 ×${diff.hpScale} · ${reward}`, c.dim);
        const record = !rec ? '기록 없음' : d.kind === 'sweep' ? `클리어 ${rec.count}회 · 최다 처치 ${rec.bestKills ?? 0}` : `클리어 ${rec.count}회 · 최고 ${formatTime(rec.bestTime)}`;
        this.text(x + DIFF_COLS.record, y + 2, record, rec ? c.text : c.dim);
        if (unlocked) {
          const b = this.button(x + w - PAD * 2, y + 1, '입장', () => this.hooks.enterDungeon(d.id, diff.id), { color: c.good });
          b.setX(b.x - b.width);
        } else {
          const prev = f.difficulties[f.difficulties.indexOf(diff) - 1]!;
          this.text(x + w - PAD * 2, y + 2, `잠김: ${prev.name} 클리어 필요`, c.dim).setOrigin(1, 0);
        }
        y += rh + 4;
      }
    });
  }
}
