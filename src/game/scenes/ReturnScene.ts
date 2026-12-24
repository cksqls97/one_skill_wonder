import * as Phaser from 'phaser';
import { musicConfig, primeMusic, setMusic } from '../music';
import type { GameData } from '../../core/data/gameData';
import type { KernelNodeDef, TreeNodeDef } from '../../core/expedition/data';
import { finalGate, fusionShares, fusionTargets, fusionVersion, newExpedition, soulBonus, stepDef } from '../../core/expedition/state';
import {
  automationActive,
  activeChoice,
  buyNode,
  doubleUnlocked,
  fusionLoadoutOf,
  fusionSlotCount,
  activeChallenge,
  challengesUnlocked,
  graduate,
  selectChallenge,
  graduateBlock,
  graduateDepth,
  legacyOf,
  nodeBlock,
  nodeCost,
  rewardLocked,
  setFusionDouble,
  setFusionSlot,
  skillProgress,
  toggleAutomation,
  buyKernel,
  kernelUnlocked,
  reboot,
  rebootBlock,
  rebootPoints,
  selectContract,
  setProgram,
  toggleVariant,
} from '../../core/meta/meta';
import { activeShifts, contractsOpen, kernelLevel, kernelNodeBlock, kernelNodeCost, variantOpen } from '../../core/meta/kernel';
import { applyFastForward, planFastForward, type FastForwardPlan } from '../../core/meta/offline';
import type { MetaStore } from '../metaStore';
import { sandboxConfig } from '../sim/config';
import type { ExpeditionScene } from './ExpeditionScene';
import { skillIcon, visualsConfig as V } from './visuals';
import { menuOpen, openMenu } from '../menu';
import { fmt, onSettingsChange } from '../settings';

/**
 * 귀환 화면 (v2, 정비소 대신). 게임은 여기서 시작합니다. 2026-12-07 UI 개편(플레이 피드백 "UI가 매우 쓰레기").
 * - 위: 검혼(이 스킬의 쓸 수 있는 양)과 누적 보너스(번 검혼 × %)
 * - 왼쪽: 지난 출정 (최고 깊이 크게, 새 기록, 받은 검혼, 관문 돌파 수, 방향, 진화 단계, 시간)과 기록
 * - 가운데: 검혼 트리 (갈래별 노드 카드, 누르면 삼, 마우스를 올리면 아래에 설명)
 * - 오른쪽: 다음 출정 (시작 깊이·기, 자동화 조건과 켜기/끄기, 출정·훈련장)
 * 상태는 MetaStore(core/meta 규칙)에 있고, 이 화면은 그리기와 입력만 합니다.
 */

const PAD = 8;
/** 잘린 모서리 크기 */
const CUT = 5;
/** 배치 (화면 좌표 px) */
const COL = { top: 30, height: 304, left: { x: 8, w: 180 }, mid: { x: 196, w: 286 }, right: { x: 490, w: 142 } };
/** 트리 노드 카드 크기·간격 */
const NODE = { w: 74, h: 62, gap: 8 };
/** 로그아웃 화면에서 융합 체험 훈련장으로 가는 키 */
const FUSION_LAB_KEY = 'Y';
/** 업로드 판을 여닫는 키 */
const BOARD_KEY = 'U';
/** 업로드 판 배치 (화면 좌표 px): 판, 펌웨어 회로 칸, 혼종 칸 */
const BOARD = { x: 16, y: 22, w: 608, h: 320, node: { w: 80, h: 84, gap: 4 }, slot: { w: 128, h: 46, gap: 8 } };
/** 혼종이 강한 상황 이름 */
const SIDE_NAMES = { sweep: '무리', duel: '방화벽', both: '균형' } as const;
/** 주력 스킬 고르기 아이콘 크기 (판 폭이 모자라면 줄어듦) */
const SKILL_PICK_SIZE = 18;
/** 레벨 칸을 그리는 노드의 최대 레벨 (이보다 많으면 숫자만) */
const LEVEL_PIPS_MAX = 12;
/** 갈래 이름 (data/expedition.json tree[].branch) */
const BRANCH_NAMES: Record<TreeNodeDef['branch'], string> = { power: '화력', form: '진화', engrave: '각인', start: '출발', train: '단련', choice: '프로토콜' };
/** 코어 트리 판에서 프로토콜(양자택일) 보기로 바꾸는 키 */
const PROTOCOL_KEY = 'G';
/** 도전 다이브 창을 여닫는 키 */
const CHALLENGE_KEY = 'H';
/** 오프라인 빨리 감기 창을 여닫는 키, 창 배치 */
const FORWARD_KEY = 'B';
const FORWARD = { x: 170, y: 100, w: 300, h: 150 };
/** 도전 다이브 창 배치 (화면 좌표 px): 판, 도전 카드 */
const CHALLENGE = { x: 70, y: 70, w: 500, h: 220, card: { h: 150, gap: 8 } };
/** 프로토콜 카드 높이·묶음 사이 간격 */
/** 커널 판 (층 3: 리부트·커널 트리·네트워크 변조·계약): 왼쪽 열 폭, 노드 카드 */
const KERNEL_KEY = 'K';
const KERNEL = { x: 16, y: 22, w: 608, h: 320, left: 200, node: { w: 73, h: 42, gap: 4 }, row: 58 };
const KERNEL_BRANCH: Record<KernelNodeDef['branch'], string> = { power: '가속', auto: '자동화 · 보존', program: '프로그램 (다이브에서 손으로 씀, 하나 장착)', form: '변종 · 계약' };
const CHOICE = { h: 46, rowGap: 8, mid: 16, title: 12, tight: { rowGap: 3, mid: 8 } };
const hex = (color: string) => parseInt(color.slice(1), 16);

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class ReturnScene extends Phaser.Scene {
  private objs: Phaser.GameObjects.GameObject[] = [];
  private message = '';
  /** 마우스를 올린 노드 (아래 설명) */
  private hoverNode: string | null = null;
  private detail: Phaser.GameObjects.Text | null = null;
  /** 코어 트리 판 보기: 트리 / 프로토콜(양자택일) */
  private treeTab: 'tree' | 'choice' = 'tree';
  /** 업로드 판 (2026-12-08): 열림, 고른 칸(혼종 칸 번호 또는 이중 칸), 마우스를 올린 펌웨어 */
  private board = { open: false, slot: null as number | 'double' | null, hover: null as string | null };
  private boardMessage = '';
  /** 도전 다이브 창이 열려 있음 */
  private challengeOpen = false;
  /** 오프라인 빨리 감기 창 (열 때 한 번 계산한 계획) */
  private forward: FastForwardPlan | null = null;
  private boardDetailText: Phaser.GameObjects.Text | null = null;
  /** 커널 판: 열림, 리부트 확인(한 번 누른 상태), 안내 글 */
  private kernel = { open: false, armed: false, message: '' };
  private kernelDetailText: Phaser.GameObjects.Text | null = null;

  constructor(
    private readonly gameData: GameData,
    private readonly meta: MetaStore,
  ) {
    super('ReturnScene');
  }

  private get zoom(): number {
    return this.scale.height / V.view.height;
  }

  private get c() {
    return V.expedition.ui;
  }

  create(): void {
    const fit = () => {
      this.cameras.main.setSize(this.scale.width, this.scale.height).setZoom(this.zoom).centerOn(V.view.width / 2, V.view.height / 2);
      this.render();
    };
    this.cameras.main.setBackgroundColor(V.hub.colors.background);
    this.input.mouse?.disableContextMenu();
    this.scale.on(Phaser.Scale.Events.RESIZE, fit);
    setMusic(musicConfig.logout);
    // 첫 보스 곡은 로그아웃 화면에서 미리 받아 둠 (보스 장면을 바로 열어도 늦지 않게)
    primeMusic([musicConfig.bosses[this.meta.file.gate.bosses[0]!.sprite]!]);
    this.events.on(Phaser.Scenes.Events.WAKE, () => {
      setMusic(musicConfig.logout);
      this.message = '';
      this.input.keyboard?.resetKeys();
      this.render();
    });
    this.meta.subscribe(() => {
      if (this.scene.isActive()) this.render();
    });
    // 옵션(숫자 표기 등)이 바뀌면 다시 그림
    onSettingsChange(() => {
      if (this.scene.isActive()) this.render();
    });
    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => {
      if (!this.scene.isActive() || menuOpen()) return;
      if (e.key.toUpperCase() === BOARD_KEY || (this.board.open && e.key === 'Escape')) {
        this.toggleBoard(!this.board.open && e.key !== 'Escape');
        return;
      }
      if (this.board.open) return;
      if ((e.key.toUpperCase() === KERNEL_KEY && this.kernelVisible()) || (this.kernel.open && e.key === 'Escape')) {
        this.toggleKernel(!this.kernel.open && e.key !== 'Escape');
        return;
      }
      if (this.kernel.open) return;
      if ((e.key.toUpperCase() === CHALLENGE_KEY && challengesUnlocked(this.meta.file, this.meta.state)) || (this.challengeOpen && e.key === 'Escape')) {
        this.challengeOpen = !this.challengeOpen && e.key !== 'Escape';
        this.render();
        return;
      }
      if (this.challengeOpen) return;
      if (e.key.toUpperCase() === FORWARD_KEY || (this.forward && e.key === 'Escape')) {
        this.toggleForward(!this.forward && e.key !== 'Escape');
        return;
      }
      if (this.forward) {
        if (e.key === 'Enter') this.runForward();
        return;
      }
      // 열린 창이 없을 때 Esc = 메뉴 (옵션 · 조작법)
      if (e.key === 'Escape') return this.openSystemMenu();
      if (e.key === 'Enter') this.go('expedition');
      else if (e.key === 't' || e.key === 'T') this.go('training');
      else if (e.key.toUpperCase() === FUSION_LAB_KEY) this.go('fusion');
      else if (e.key.toUpperCase() === PROTOCOL_KEY) this.switchTreeTab();
    });
    fit();
  }

  private switchTreeTab(): void {
    this.treeTab = this.treeTab === 'tree' ? 'choice' : 'tree';
    this.hoverNode = null;
    this.render();
  }

  private toggleForward(open: boolean): void {
    const meta = this.meta;
    this.forward = open ? planFastForward(this.gameData, meta.file, meta.ladders, meta.state, meta.flux.bank) : null;
    this.render();
  }

  /** 빨리 감기 실행: 저장 시간을 쓰고 검혼을 받음 */
  private runForward(): void {
    const plan = this.forward;
    if (!plan || plan.dives <= 0) return;
    const meta = this.meta;
    meta.spendFlux(plan.spend, true);
    this.forward = null;
    this.message = `일괄 처리 · 다이브 ${plan.dives}번 · 코어 +${fmt(plan.soul)}`;
    meta.set(applyFastForward(meta.state, plan));
  }

  /** 커널 판을 보여 줄 때: 리부트가 열렸거나 한 번이라도 리부트함 */
  private kernelVisible(): boolean {
    const s = this.meta.state;
    return kernelUnlocked(this.meta.file, s) || s.kernel.reboots > 0;
  }

  private toggleKernel(open: boolean): void {
    this.kernel = { open, armed: false, message: '' };
    this.render();
  }

  private toggleBoard(open: boolean): void {
    this.board = { open, slot: null, hover: null };
    this.boardMessage = '';
    this.render();
  }

  /** Esc 메뉴: 옵션과 이 화면의 키 안내 */
  private openSystemMenu(): void {
    const keys: [string, string][] = [['Enter', '다이브 시작'], ['T', '훈련장'], [FUSION_LAB_KEY, '융합 체험'], [PROTOCOL_KEY, '코어 트리 ↔ 프로토콜'], [BOARD_KEY, '업로드 판'], [FORWARD_KEY, '오프라인 일괄 처리']];
    if (challengesUnlocked(this.meta.file, this.meta.state)) keys.push([CHALLENGE_KEY, '도전 다이브']);
    if (this.kernelVisible()) keys.push([KERNEL_KEY, '커널 판']);
    openMenu({
      tag: 'LOGGED OUT',
      title: '시스템 메뉴',
      subtitle: '원 스킬 원더',
      controls: [{ title: '로그아웃 화면', keys }, { title: '창', keys: [['Esc', '열린 창 닫기 · 메뉴'], ['마우스', '코어 트리 · 버튼 누르기']] }],
    });
  }

  /** 출정 또는 훈련장으로 */
  private go(where: 'expedition' | 'training' | 'fusion'): void {
    const scene = this.scene.get('ExpeditionScene') as ExpeditionScene;
    this.scene.wake('ExpeditionScene');
    if (where === 'expedition') scene.startExpedition();
    else if (where === 'fusion') scene.startFusionLab();
    else scene.startTraining();
    this.scene.sleep();
  }

  // ── 그리기 도우미 ──

  private style(size: number, color: string, bold = false): Phaser.Types.GameObjects.Text.TextStyle {
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, resolution: this.zoom, fontStyle: bold ? 'bold' : 'normal' };
  }

  private text(x: number, y: number, s: string | string[], color = this.c.text, size = V.hub.fontSize, bold = false): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, s, this.style(size, color, bold));
    this.objs.push(t);
    return t;
  }

  private gfx(): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    this.objs.push(g);
    return g;
  }

  private cutRect(x: number, y: number, w: number, h: number, cut = CUT): Phaser.Math.Vector2[] {
    const V2 = Phaser.Math.Vector2;
    return [new V2(x + cut, y), new V2(x + w, y), new V2(x + w, y + h - cut), new V2(x + w - cut, y + h), new V2(x, y + h), new V2(x, y + cut)];
  }

  /** 네온 패널: 어두운 판 + 얇은 테두리 + 위쪽 강조선 + 제목 */
  private panel(x: number, y: number, w: number, h: number, title: string, accent: string): void {
    const g = this.gfx();
    const pts = this.cutRect(x, y, w, h);
    g.fillStyle(hex(this.c.panel), 0.96).fillPoints(pts, true);
    g.lineStyle(1, hex(this.c.border), 1).strokePoints(pts, true, true);
    g.lineStyle(2, hex(accent), 0.9).lineBetween(x + CUT + 2, y + 1, x + Math.min(w * 0.4, 100), y + 1);
    g.fillStyle(hex(accent), 1).fillRect(x + PAD, y + 7, 2, 9);
    this.text(x + PAD + 6, y + 5, title, this.c.text, V.hub.fontSize + 1, true);
  }

  /** 버튼 (마우스를 올리면 밝아짐). tone = 테두리·강조 색, filled = 강조 버튼 */
  private button(x: number, y: number, w: number, h: number, label: string, onClick: () => void, opts: { tone?: string; filled?: boolean; size?: number; disabled?: boolean } = {}): void {
    const c = this.c;
    const tone = opts.disabled ? c.dim : (opts.tone ?? c.ki);
    const g = this.gfx();
    const t = this.text(0, 0, label, opts.disabled ? c.dim : opts.filled ? '#05060c' : tone, opts.size ?? V.hub.fontSize, true).setOrigin(0.5);
    const draw = (hover: boolean) => {
      g.clear();
      const pts = this.cutRect(x, y, w, h, 4);
      if (opts.filled) g.fillStyle(hex(tone), hover ? 1 : 0.85).fillPoints(pts, true);
      else g.fillStyle(hex(V.hub.colors.hover), hover ? 1 : 0.7).fillPoints(pts, true);
      g.lineStyle(1, hex(tone), opts.disabled ? 0.4 : hover ? 1 : 0.75).strokePoints(pts, true, true);
    };
    draw(false);
    t.setPosition(x + w / 2, y + h / 2);
    if (opts.disabled) return;
    const z = this.add.zone(x, y, w, h).setOrigin(0).setInteractive({ useHandCursor: true });
    this.objs.push(z);
    z.on('pointerover', () => draw(true));
    z.on('pointerout', () => draw(false));
    z.on('pointerup', onClick);
  }

  /** 검혼 마름모 */
  private diamond(g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number, color: string): void {
    const V2 = Phaser.Math.Vector2;
    g.fillStyle(hex(color), 1).fillPoints([new V2(cx, cy - r), new V2(cx + r * 0.8, cy), new V2(cx, cy + r), new V2(cx - r * 0.8, cy)], true);
  }

  private render(): void {
    for (const o of this.objs) o.destroy();
    this.objs = [];
    this.detail = null;
    this.boardDetailText = null;
    this.kernelDetailText = null;
    const c = this.c;
    const file = this.meta.file;
    const s = this.meta.state;
    const skillId = s.current;
    const skillName = this.gameData.skills.get(skillId)?.name ?? skillId;
    const p = skillProgress(s, skillId);
    const num = fmt;
    const W = V.view.width;

    // 위쪽 바: 제목, 검혼과 누적 보너스
    const title = this.text(PAD, 6, '로그아웃', c.ki, V.hub.titleSize + 1, true);
    this.text(PAD + title.width + 8, 10, `원 스킬 원더 · ${skillName}`, c.dim, V.hub.fontSize, false);
    const g = this.gfx();
    const soulT = this.text(W - PAD, 4, num(p.soul), c.soul, V.hub.titleSize + 3, true).setOrigin(1, 0);
    this.text(W - PAD - soulT.width - 6, 9, '코어', c.soul, V.hub.fontSize + 1, true).setOrigin(1, 0);
    this.diamond(g, W - PAD - soulT.width - 40, 15, 5, c.soul);
    const bonus = soulBonus(file, p.soulEarned);
    this.text(W - PAD - soulT.width - 50, 10, `번 코어 ${num(p.soulEarned)} × ${Math.round(file.soul.bonusPerSoul * 100)}% → 모든 피해 ×${bonus.toFixed(2)}`, c.dim, V.hub.fontSize - 0.5).setOrigin(1, 0);

    this.renderLastRun(num);
    this.renderTree(num);
    this.renderNext(num);

    // 아래: 한 줄 안내
    this.text(PAD, V.view.height - 14, '코어는 스킬마다 따로 쌓이고 잃지 않습니다. 다이브 안에서 산 강화와 데이터는 로그아웃하면 사라집니다.  ·  [Esc] 메뉴 · 옵션', c.dim, V.hub.fontSize - 1);
    // 저장 시간 (타임 플럭스): 꺼 둔 시간이 쌓이고 다이브의 기록 구간에서 배속으로 씀
    const bank = this.meta.flux.bank;
    const ctl = sandboxConfig.controls;
    this.text(W - PAD, V.view.height - 14, `비축 사이클 ${Math.floor(bank / 3600)}:${String(Math.floor((bank % 3600) / 60)).padStart(2, '0')} / ${Math.round(file.flux.capSeconds / 3600)}시간 · 기록 구간에서 [${ctl.fluxToggle}] 배속 · [${ctl.autoMove}] 자동 조종 · [${FORWARD_KEY}] 빨리 감기`, bank > 0 ? c.gold : c.dim, V.hub.fontSize - 1).setOrigin(1, 0);
    if (this.board.open) this.renderBoard();
    else if (this.kernel.open) this.renderKernel();
    else if (this.challengeOpen) this.renderChallenges();
    else if (this.forward) this.renderForward(num);
  }

  /** 왼쪽: 지난 출정 요약과 기록 */
  private renderLastRun(num: (n: number) => string): void {
    const c = this.c;
    const file = this.meta.file;
    const s = this.meta.state;
    const p = skillProgress(s, s.current);
    const { x, w } = COL.left;
    const y = COL.top;
    this.panel(x, y, w, COL.height, '지난 다이브', c.ki);
    const run = s.lastRun;
    if (!run) {
      this.text(x + PAD, y + 26, ['아직 다이브 기록이 없습니다.', '', '끝없이 깊어지는 도시로 다이브해', '스킬 하나만 키우세요.', '', '벽에 막히면 로그아웃해 코어로', '더 강해져 다시 내려갑니다.'], c.text, V.hub.fontSize + 0.5).setLineSpacing(3);
    } else {
      const name = this.gameData.skills.get(run.skillId)?.name ?? run.skillId;
      this.text(x + PAD, y + 24, `${name} · ${formatTime(run.time)}`, c.dim, V.hub.fontSize);
      // 최고 깊이 크게
      this.text(x + PAD, y + 38, '최고 깊이', c.dim, V.hub.fontSize);
      const big = this.text(x + PAD, y + 48, String(run.maxDepth), c.text, 30, true);
      if (run.record) {
        const g = this.gfx();
        const bx = x + PAD + big.width + 8;
        g.fillStyle(hex(c.gold), 0.18).fillRoundedRect(bx, y + 58, 50, 14, 2);
        g.lineStyle(1, hex(c.gold), 0.9).strokeRoundedRect(bx + 0.5, y + 58.5, 49, 13, 2);
        this.text(bx + 25, y + 60, '★ 새 기록', c.gold, V.hub.fontSize, true).setOrigin(0.5, 0);
      }
      const g = this.gfx();
      this.diamond(g, x + PAD + 4, y + 99, 4.5, c.soul);
      const soulText = this.text(x + PAD + 12, y + 92, `코어 +${num(run.soul)}`, c.soul, V.hub.fontSize + 3, true);
      if (run.integrityLost > 0) this.text(x + PAD + 16 + soulText.width, y + 95, `무결성 -${Math.round(file.integrity.soulLoss * run.integrityLost * 100)}%`, c.bad, V.hub.fontSize - 1);
      else if (run.repeat !== undefined) this.text(x + PAD + 16 + soulText.width, y + 95, `기록 구간 ${Math.round(run.repeat * 100)}%${run.bossSoul ? ` · 보스 코어 ${num(run.bossSoul)}` : ''}`, c.dim, V.hub.fontSize - 1);
      else if (run.bossSoul) this.text(x + PAD + 16 + soulText.width, y + 95, `보스 코어 ${num(run.bossSoul)} 포함`, c.dim, V.hub.fontSize - 1);
      const gates = Math.max(0, Math.floor((run.maxDepth - 1) / file.gate.every));
      const evo = (d: 'a' | 'b') => (run.formSteps[d] > 0 ? `${run.formSteps[d]}단계 · ${stepDef(file, run.formSteps[d]).name}` : '기본 형태');
      const rows: [string, string, string][] = [
        ['방화벽 돌파', `${gates}개`, c.text],
        ['소탕 진화', evo('b'), c.sweep],
        ['결투 진화', evo('a'), c.duel],
      ];
      rows.forEach(([k, v, col], i) => {
        this.text(x + PAD, y + 116 + i * 15, k, c.dim, V.hub.fontSize);
        this.text(x + w - PAD, y + 116 + i * 15, v, col, V.hub.fontSize, true).setOrigin(1, 0);
      });
      for (const [i, id] of run.automation.entries()) {
        const a = file.automation.find((x2) => x2.id === id);
        if (a) this.text(x + PAD, y + 166 + i * 13, `자동화 해금: ${a.name}`, c.ki, V.hub.fontSize, true);
      }
    }
    // 도전 출정 결과
    if (run?.challenge) {
      const ch = file.challenges.list.find((x2) => x2.id === run.challenge!.id);
      const cy = y + 166 + run.automation.length * 13;
      if (ch) this.text(x + PAD, cy, run.challenge.reached ? `도전 달성: ${ch.name}` : `도전 ${ch.name}: 깊이 ${run.maxDepth}/${ch.goalDepth}`, run.challenge.reached ? c.gold : c.dim, V.hub.fontSize, true);
    }
    // 계승 (기록 위): 정수·계정 배수, 졸업 조건 또는 졸업 버튼
    this.renderLegacy(x, y + COL.height - 108, w);
    // 기록 (아래)
    const ry = y + COL.height - 58;
    const g2 = this.gfx();
    g2.lineStyle(1, hex(c.border), 1).lineBetween(x + PAD, ry, x + w - PAD, ry);
    this.text(x + PAD, ry + 6, '기록', c.dim, V.hub.fontSize, true);
    this.text(x + PAD, ry + 20, `최고 깊이 ${p.bestDepth}`, c.text, V.hub.fontSize + 1, true);
    this.text(x + w - PAD, ry + 20, `다이브 ${p.runs}번`, c.text, V.hub.fontSize + 1).setOrigin(1, 0);
    this.text(x + PAD, ry + 36, '이번 다이브에서 산 것은 다음 다이브에 남지 않음', c.dim, V.hub.fontSize - 1);
  }

  /** 가운데: 검혼 트리 (갈래마다 한 열, 노드 카드) */
  private renderTree(num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const skillId = s.current;
    const { x, w } = COL.mid;
    const y = COL.top;
    this.panel(x, y, w, COL.height, `코어 트리 · ${this.gameData.skills.get(skillId)?.name ?? skillId}`, c.soul);
    // 보기 전환: 트리 ↔ 프로토콜 (양자택일 묶음)
    const hasChoice = file.tree.some((n) => n.exclusive);
    if (hasChoice) this.button(x + w - PAD - 78, y + 4, 78, 13, this.treeTab === 'tree' ? `프로토콜 [${PROTOCOL_KEY}] ▶` : `◀ 트리 [${PROTOCOL_KEY}]`, () => this.switchTreeTab(), { tone: c.gold, size: V.hub.fontSize - 1 });
    if (this.treeTab === 'choice' && hasChoice) {
      this.renderChoices(num);
      return;
    }
    const branches = [...new Set(file.tree.filter((n) => !n.exclusive).map((n) => n.branch))];
    // 갈래가 늘면(2026-12-08 단련) 판 폭에 맞춰 노드를 좁힘
    const colW = Math.min(NODE.w, Math.floor((w - PAD * 2 - (branches.length - 1) * NODE.gap) / branches.length));
    const left = x + (w - (branches.length * colW + (branches.length - 1) * NODE.gap)) / 2;
    const g = this.gfx();
    // 노드 세로 간격: 가장 긴 갈래가 아래 설명 줄 위에 들어가게 (최대 18)
    const rows = Math.max(...branches.map((br) => file.tree.filter((n) => !n.exclusive && n.branch === br).length));
    const vgap = rows > 1 ? Math.min(18, Math.floor((COL.height - 62 - 38 - 4 - rows * NODE.h) / (rows - 1))) : 18;
    branches.forEach((br, bi) => {
      const bx = left + bi * (colW + NODE.gap);
      this.text(bx + colW / 2, y + 24, BRANCH_NAMES[br], c.dim, V.hub.fontSize, true).setOrigin(0.5, 0);
      const nodes = file.tree.filter((n) => !n.exclusive && n.branch === br);
      nodes.forEach((node, ni) => {
        const ny = y + 38 + ni * (NODE.h + vgap);
        // 같은 갈래 노드 사이 연결선
        if (ni > 0) g.lineStyle(1, hex(c.border), 1).lineBetween(bx + colW / 2, ny - vgap, bx + colW / 2, ny);
        this.renderNode(node, bx, ny, colW, num);
      });
    });
    // 아래: 고른 노드 설명 (마우스를 올리면)
    const dy = y + COL.height - 62;
    g.lineStyle(1, hex(c.border), 1).lineBetween(x + PAD, dy, x + w - PAD, dy);
    this.detail = this.text(x + PAD, dy + 6, '', c.text, V.hub.fontSize).setWordWrapWidth(w - PAD * 2, true).setLineSpacing(2);
    this.showDetail(this.hoverNode ? file.tree.find((n) => n.id === this.hoverNode) : undefined);
    this.treeMessage();
  }

  /** 방금 산 것 안내 (판 아래 설명 줄 오른쪽 위) */
  private treeMessage(): void {
    const { x, w } = COL.mid;
    // 프로토콜 보기는 줄이 설명 바로 위까지 차므로 안내를 설명 아래에
    if (this.message) this.text(x + w - PAD, COL.top + COL.height - (this.treeTab === 'choice' ? 18 : 62 + 13), this.message, this.c.good, V.hub.fontSize, true).setOrigin(1, 0);
  }

  /**
   * 프로토콜 (2026-12-09 결정 만들기): 양자택일 묶음마다 한 줄, 둘 중 하나만 켜짐.
   * 묶음을 처음 열 때만 코어를 내고(어느 쪽을 골라도 같은 값), 그 뒤로는 다이브 사이에 무료로 바꿈
   */
  private renderChoices(num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const { x, w } = COL.mid;
    const y = COL.top;
    const groups = [...new Set(file.tree.flatMap((n) => (n.exclusive ? [n.exclusive] : [])))];
    const g = this.gfx();
    this.text(x + PAD, y + 22, '묶음마다 하나만 켜집니다 · 처음 열 때만 코어, 그 뒤로는 무료 전환', c.dim, V.hub.fontSize - 1);
    // 묶음이 늘면 아래 설명 줄 위에 들어가게 카드를 낮춤
    const step = Math.min(CHOICE.title + CHOICE.h + CHOICE.rowGap, Math.floor((COL.height - 62 - 38) / groups.length));
    const gap = step < CHOICE.title + CHOICE.h + CHOICE.rowGap ? CHOICE.tight.rowGap : CHOICE.rowGap;
    const ch = step - CHOICE.title - gap;
    groups.forEach((gid, gi) => {
      const gy = y + 38 + gi * step;
      const nodes = file.tree.filter((n) => n.exclusive === gid);
      const p = file.protocols[gid];
      // 특별 보스 보상 묶음: 이 스킬로 그 보스를 넘기 전에는 여는 법을 알려 줌
      const locked = nodes.some((n) => rewardLocked(meta.state, meta.state.current, n)) ? finalGate(file, nodes[0]!.rewardOf!) : undefined;
      this.text(x + PAD, gy, `${p?.name ?? gid}${locked ? ` · 깊이 ${locked.after} ${locked.label}을 넘으면 열림` : ''}`, locked ? c.dim : c.gold, V.hub.fontSize, true);
      const mid = nodes.length > 2 ? CHOICE.tight.mid : CHOICE.mid;
      const cw = Math.floor((w - PAD * 2 - (nodes.length - 1) * mid) / nodes.length);
      nodes.forEach((node, ni) => {
        const nx = x + PAD + ni * (cw + mid);
        if (ni > 0 && nodes.length === 2) this.text(nx - mid / 2, gy + CHOICE.title + ch / 2, '↔', c.dim, V.hub.fontSize + 1, true).setOrigin(0.5);
        this.renderChoice(node, nx, gy + CHOICE.title, cw, ch, num);
      });
    });
    const dy = y + COL.height - 62;
    g.lineStyle(1, hex(c.border), 1).lineBetween(x + PAD, dy, x + w - PAD, dy);
    this.detail = this.text(x + PAD, dy + 6, '', c.text, V.hub.fontSize).setWordWrapWidth(w - PAD * 2, true).setLineSpacing(2);
    this.showDetail(this.hoverNode ? file.tree.find((n) => n.id === this.hoverNode) : undefined);
    this.treeMessage();
  }

  private renderChoice(node: TreeNodeDef, x: number, y: number, nw: number, nh: number, num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const skillId = meta.state.current;
    const on = (skillProgress(meta.state, skillId).tree[node.id] ?? 0) > 0;
    const opened = !!activeChoice(file, meta.state, skillId, node);
    const can = !on && nodeBlock(file, meta.state, skillId, node.id) === null;
    const tone = on ? c.good : can ? (opened ? c.gold : c.soul) : c.border;
    const g = this.gfx();
    const draw = (hover: boolean) => {
      g.clear();
      const pts = this.cutRect(x, y, nw, nh, 4);
      g.fillStyle(hex(on ? c.good : can ? tone : c.panel), on ? 0.16 : can ? (hover ? 0.22 : 0.08) : 0.9).fillPoints(pts, true);
      g.lineStyle(on || hover ? 1.5 : 1, hex(tone), on || can ? 0.95 : 0.7).strokePoints(pts, true, true);
    };
    draw(false);
    const top = nh < CHOICE.h ? 3 : 5;
    this.text(x + 6, y + top, node.name, on ? c.good : c.text, V.hub.fontSize + 0.5, true);
    const free = node.rewardOf !== undefined;
    this.text(x + nw - 6, y + top, on ? (free ? '사용' : '사용 중') : free ? (can ? '무료' : '잠김') : opened ? '전환 (무료)' : `◆ ${num(nodeCost(node, 0))}`, on ? c.good : can ? tone : c.dim, V.hub.fontSize, true).setOrigin(1, 0);
    this.text(x + 6, y + (nh < CHOICE.h ? 16 : 20), node.desc, on ? c.text : c.dim, V.hub.fontSize - 1).setWordWrapWidth(nw - 12, true).setMaxLines(2);
    const z = this.add.zone(x, y, nw, nh).setOrigin(0).setInteractive({ useHandCursor: can });
    this.objs.push(z);
    z.on('pointerover', () => {
      draw(true);
      this.hoverNode = node.id;
      this.showDetail(node);
    });
    z.on('pointerout', () => draw(false));
    z.on('pointerup', () => {
      if (!on && meta.apply(buyNode(file, meta.state, skillId, node.id))) {
        this.message = opened ? `${node.name}(으)로 전환` : `${node.name} 프로토콜 사용`;
        this.render();
      }
    });
  }

  private renderNode(node: TreeNodeDef, x: number, y: number, nw: number, num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const skillId = s.current;
    const lv = skillProgress(s, skillId).tree[node.id] ?? 0;
    const block = nodeBlock(file, s, skillId, node.id);
    const done = block === 'max';
    const can = block === null;
    const tone = done ? c.good : can ? c.soul : lv > 0 ? c.soul : c.border;
    const g = this.gfx();
    const draw = (hover: boolean) => {
      g.clear();
      const pts = this.cutRect(x, y, nw, NODE.h, 4);
      g.fillStyle(hex(done ? c.good : can ? c.soul : c.panel), done ? 0.14 : can ? (hover ? 0.24 : 0.12) : 0.9).fillPoints(pts, true);
      g.lineStyle(hover ? 1.5 : 1, hex(tone), can || done ? 0.95 : 0.7).strokePoints(pts, true, true);
      // 레벨 칸 (레벨이 많은 단련 노드는 칸 대신 상태 줄의 숫자로)
      if (node.maxLevel > 1 && node.maxLevel <= LEVEL_PIPS_MAX) {
        const pw = (nw - 12 - (node.maxLevel - 1) * 2) / node.maxLevel;
        for (let i = 0; i < node.maxLevel; i++) g.fillStyle(hex(i < lv ? c.soul : c.border), 1).fillRect(x + 6 + i * (pw + 2), y + NODE.h - 22, pw, 3);
      }
    };
    draw(false);
    this.text(x + nw / 2, y + 6, node.name, done ? c.good : c.text, V.hub.fontSize, true).setOrigin(0.5, 0).setWordWrapWidth(nw - 8, true).setAlign('center');
    // 효과 한 줄 요약 (자세한 설명은 마우스를 올리면 아래에)
    this.text(x + nw / 2, y + 19, node.desc, c.dim, V.hub.fontSize - 1.5).setOrigin(0.5, 0).setWordWrapWidth(nw - 8, true).setAlign('center').setMaxLines(node.maxLevel > 1 ? 2 : 3);
    const status = done ? (node.maxLevel > 1 ? `${lv}/${node.maxLevel} 완료` : '보유') : `◆ ${num(nodeCost(node, lv))}${node.maxLevel > 1 ? `  (${lv}/${node.maxLevel})` : ''}`;
    this.text(x + nw / 2, y + NODE.h - 15, status, done ? c.good : can ? c.soul : c.dim, V.hub.fontSize, true).setOrigin(0.5, 0);
    const z = this.add.zone(x, y, nw, NODE.h).setOrigin(0).setInteractive({ useHandCursor: can });
    this.objs.push(z);
    z.on('pointerover', () => {
      draw(true);
      this.hoverNode = node.id;
      this.showDetail(node);
    });
    z.on('pointerout', () => draw(false));
    z.on('pointerup', () => {
      if (meta.apply(buyNode(file, meta.state, skillId, node.id))) {
        this.message = `${node.name} ${node.maxLevel > 1 ? `${lv + 1}레벨` : '해금'}!`;
        this.render();
      }
    });
  }

  /** 노드 설명 (트리 아래) */
  private showDetail(node: TreeNodeDef | undefined): void {
    if (!this.detail) return;
    const c = this.c;
    if (!node) {
      this.detail.setText(this.treeTab === 'choice' ? ['프로토콜은 다이브마다 바꿔 낄 수 있는 양자택일입니다.', '벽이 방화벽이면 돌파 쪽, 다이브가 느리면 수집 쪽처럼 상황에 맞춰 고르세요.'] : ['노드에 마우스를 올리면 설명, 누르면 삽니다.', '코어는 이 스킬의 다이브로만 벌고 이 스킬의 트리에만 씁니다.']).setColor(c.dim);
      return;
    }
    const lv = skillProgress(this.meta.state, this.meta.state.current).tree[node.id] ?? 0;
    const file2 = this.meta.file;
    const lines = [`${node.name}${node.maxLevel > 1 ? ` (${lv}/${node.maxLevel})` : ''}`, node.desc];
    if (node.exclusive && file2.protocols[node.exclusive]) lines.push(file2.protocols[node.exclusive]!.desc);
    if (node.integrity) lines.push(`다이브마다 무결성 ${file2.integrity.max} → ${file2.integrity.max + node.integrity} · 잃은 무결성 하나마다 로그아웃 코어 -${Math.round(file2.integrity.soulLoss * 100)}%`);
    if (node.startKi) lines.push(`레벨마다 다이브 시작 데이터: ${node.startKi.map((k) => fmt(k)).join(' → ')}`);
    this.detail.setText(lines).setColor(c.text);
  }

  /** 오른쪽: 다음 출정 (시작 깊이·기, 자동화, 출정·훈련장) */
  /** 계승: 정수 n/7, 계정 피해 배수, 지금 스킬의 졸업 조건 또는 졸업 버튼 (2026-12-08 4단계) */
  private renderLegacy(x: number, y: number, w: number): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const inh = file.inheritance;
    const legacy = legacyOf(file, s);
    const g = this.gfx();
    g.lineStyle(1, hex(c.border), 1).lineBetween(x + PAD, y, x + w - PAD, y);
    // 커널 게이트 (펌웨어를 다 모은 뒤의 문): 해금 전에는 어디서 만나는지, 해금 뒤에는 표시
    const kernel = (file.gate.finals ?? []).find((x) => x.unlock);
    const kernelNote = !kernel || legacy.essences.length < (kernel.requireGraduated ?? 0) ? '' : s.unlocks.includes(kernel.unlock!) ? `  ·  리부트 ${s.kernel.reboots}번` : `  ·  깊이 ${kernel.after}: ${kernel.name}`;
    const head = this.text(x + PAD, y + 5, `업로드 · 펌웨어 ${legacy.essences.length}/${file.mainSkills.length}${kernelNote}`, c.gold, V.hub.fontSize, true);
    const mult = this.text(x + w - PAD, y + 5, `모든 피해 ×${+legacy.accountMult.toFixed(2)}`, legacy.accountMult > 1 ? c.gold : c.dim, V.hub.fontSize).setOrigin(1, 0);
    // 커널 안내가 붙어 제목이 길어지면 오른쪽 배수와 겹침: 배수는 짧게(×n), 그래도 넘치면 제목을 판 폭에 맞춰 줄임 (배수는 업로드 판에도 나옴)
    if (head.width + mult.width + 8 > w - PAD * 2) mult.setText(`×${+legacy.accountMult.toFixed(2)}`);
    const room = w - PAD * 2 - mult.width - 8;
    if (head.width > room) head.setScale(room / head.width, 1);
    const name = this.gameData.skills.get(s.current)?.name ?? s.current;
    const block = graduateBlock(file, s, s.current);
    const best = skillProgress(s, s.current).bestDepth;
    if (block === null) {
      this.button(x + PAD, y + 20, w - PAD * 2, 16, `업로드 · ${inh.essences[s.current]?.name ?? '펌웨어'} 얻기`, () => {
        const next = graduate(file, meta.state, s.current);
        if (next && meta.apply(next)) {
          this.message = `${name} 업로드! ${inh.essences[s.current]?.name ?? ''}`;
          // 업로드 판을 열어 새 펌웨어·마일스톤을 보여 줌
          this.toggleBoard(true);
        }
      }, { tone: c.gold, filled: true });
    } else {
      const why =
        block === 'done'
          ? `${name} 업로드함 · ${inh.essences[s.current]?.name ?? ''}`
          : block === 'depth'
            ? best >= inh.depth && graduateDepth(file) > inh.depth ? `업로드: 최종 방화벽 처치 (깊이 ${graduateDepth(file) - 1} 보스 다음)` : `업로드: 최고 깊이 ${inh.depth} + 최종 방화벽 (지금 ${best})`
            : `업로드: 코어 트리 '${file.tree.find((n) => n.id === inh.unlock)?.name ?? inh.unlock}' 필요`;
      this.text(x + PAD, y + 22, why, block === 'done' ? c.good : c.dim, V.hub.fontSize);
    }
    // 업로드 판: 혼종 칸 끼운 수/칸 수
    const slots = fusionSlotCount(file, legacy.essences.length);
    const used = s.fusionSlots.filter((id) => !!id).length;
    const label = legacy.essences.length ? `업로드 판 [${BOARD_KEY}] · 혼종 칸 ${used}/${slots}` : `업로드 판 [${BOARD_KEY}] · 펌웨어 미리 보기`;
    const kv = this.kernelVisible();
    const bw = kv ? (w - PAD * 2 - 4) * 0.6 : w - PAD * 2;
    this.button(x + PAD, y + 38, bw, 13, label, () => this.toggleBoard(true), { tone: c.gold, size: V.hub.fontSize - 1 });
    if (kv) this.button(x + PAD + bw + 4, y + 38, w - PAD * 2 - bw - 4, 13, `커널 [${KERNEL_KEY}] · ◈${s.kernel.points}`, () => this.toggleKernel(true), { tone: c.soul, size: V.hub.fontSize - 1, filled: rebootBlock(file, s) === null });
  }

  /**
   * 업로드 판 (2026-12-08, 사용자 결정: 펌웨어 7개를 모으게 하는 동기): 펌웨어 7칸 회로(얻은 칸은 혼종으로 켜지고 못 얻은 칸은 미리 보기),
   * 펌웨어 수 마일스톤(혼종 칸 +1, 7개 = 이중 융합), 혼종 칸·이중 칸 끼우기 (칸을 누른 뒤 펌웨어를 누름, 고른 칸을 다시 누르면 뺌)
   */
  private renderBoard(): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const fu = file.fusion;
    const ids = file.mainSkills;
    const n = s.graduated.length;
    const { x, y, w, h } = BOARD;
    // 뒤를 가리고 아래 화면 입력을 막음
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    const block = this.add.zone(0, 0, V.view.width, V.view.height).setOrigin(0).setInteractive();
    this.objs.push(block);
    block.on('pointerup', (pt: Phaser.Input.Pointer) => {
      const wx = pt.worldX;
      const wy = pt.worldY;
      if (wx < x || wx > x + w || wy < y || wy > y + h) this.toggleBoard(false);
    });
    this.panel(x, y, w, h, `업로드 판 · 펌웨어 ${n}/${ids.length}`, c.gold);
    const acc = Math.pow(file.inheritance.accountMult, n);
    this.text(x + w - PAD, y + 5, `모든 피해 ×${+acc.toFixed(2)}  ·  [${BOARD_KEY}] 닫기`, c.dim, V.hub.fontSize).setOrigin(1, 0);
    const loadout = fusionLoadoutOf(file, s);
    const shares = fusionShares(file, s.current, loadout);
    const shareOf = (id: string) => shares.slots.find((x2) => x2.pick.partner === id)?.share ?? (shares.double?.pick.partner === id ? shares.double.share : 0);
    const where = (id: string) => {
      const i = s.fusionSlots.indexOf(id);
      return i >= 0 ? `칸 ${i + 1}` : s.fusionDouble === id ? '이중' : '';
    };

    // ── 펌웨어 회로 (7칸) ──
    const N = BOARD.node;
    const rowW = ids.length * N.w + (ids.length - 1) * N.gap;
    const nx0 = x + (w - rowW) / 2;
    const ny = y + 24;
    const g = this.gfx();
    g.lineStyle(2, hex(c.border), 1).lineBetween(nx0 + N.w / 2, ny + N.h / 2, nx0 + rowW - N.w / 2, ny + N.h / 2);
    ids.forEach((id, i) => {
      const nx = nx0 + i * (N.w + N.gap);
      const owned = s.graduated.includes(id);
      const hy = fu.hybrids[id]!;
      const sideColor = hy.side === 'sweep' ? c.sweep : hy.side === 'duel' ? c.duel : c.ki;
      const best = skillProgress(s, id).bestDepth;
      const at = where(id);
      const ng = this.gfx();
      const draw = (hover: boolean) => {
        ng.clear();
        const pts = this.cutRect(nx, ny, N.w, N.h, 4);
        ng.fillStyle(hex(owned ? c.gold : c.panel), owned ? (hover ? 0.26 : 0.16) : 1).fillPoints(pts, true);
        ng.lineStyle(at ? 1.5 : 1, hex(at ? c.good : owned ? c.gold : c.border), owned || hover ? 1 : 0.7).strokePoints(pts, true, true);
      };
      draw(false);
      const icon = skillIcon(V, id);
      if (icon) this.objs.push(this.add.image(nx + 13, ny + 13, icon).setDisplaySize(18, 18).setAlpha(owned ? 1 : 0.4));
      this.text(nx + 25, ny + 5, (this.gameData.skills.get(id)?.name ?? id).replace(' ', '\n'), owned ? c.text : c.dim, V.hub.fontSize - 1.5, true).setLineSpacing(-1);
      this.text(nx + N.w / 2, ny + 28, hy.name, owned ? c.gold : c.dim, V.hub.fontSize - 0.5, true).setOrigin(0.5, 0);
      this.text(nx + N.w / 2, ny + 42, SIDE_NAMES[hy.side], sideColor, V.hub.fontSize - 1.5, true).setOrigin(0.5, 0).setAlpha(owned ? 1 : 0.6);
      const v = fusionVersion(file, best);
      const status = owned ? `v${v} · ${fusionTargets(file, id, v)}마리` : id === s.current ? `주력 · ${best}/${file.inheritance.depth}` : `깊이 ${best}/${file.inheritance.depth}`;
      this.text(nx + N.w / 2, ny + 56, status, owned ? c.text : c.dim, V.hub.fontSize - 1.5).setOrigin(0.5, 0);
      if (at) this.text(nx + N.w / 2, ny + 69, `${at}${id === s.current ? ' · 주력이라 쉼' : ` · ${Math.round(shareOf(id) * 100)}%`}`, c.good, V.hub.fontSize - 1.5, true).setOrigin(0.5, 0);
      const z = this.add.zone(nx, ny, N.w, N.h).setOrigin(0).setInteractive({ useHandCursor: owned });
      this.objs.push(z);
      z.on('pointerover', () => {
        draw(true);
        this.board.hover = id;
        this.boardDetail(id);
      });
      z.on('pointerout', () => draw(false));
      z.on('pointerup', () => {
        if (!owned) return;
        const sel = this.board.slot ?? (s.fusionSlots.indexOf(null) >= 0 ? s.fusionSlots.indexOf(null) : null);
        if (sel === null) {
          this.boardMessage = '끼울 칸을 먼저 누르세요';
          this.render();
          return;
        }
        const next = sel === 'double' ? setFusionDouble(file, meta.state, id) : setFusionSlot(file, meta.state, sel, id);
        if (next) {
          this.board.slot = null;
          this.boardMessage = '';
          meta.set(next);
        }
      });
    });

    // ── 마일스톤 (펌웨어 수) ──
    const my = ny + N.h + 18;
    const mx0 = x + PAD * 3;
    const mw = w - PAD * 6;
    const posOf = (k: number) => mx0 + (mw * k) / ids.length;
    const mg = this.gfx();
    mg.lineStyle(3, hex(c.border), 1).lineBetween(mx0, my, mx0 + mw, my);
    mg.lineStyle(3, hex(c.gold), 1).lineBetween(mx0, my, posOf(n), my);
    for (let k = 1; k <= ids.length; k++) mg.fillStyle(hex(k <= n ? c.gold : c.border), 1).fillCircle(posOf(k), my, 2);
    this.text(mx0, my + 4, '펌웨어', c.dim, V.hub.fontSize - 1.5);
    for (const m of fu.milestones) {
      const px = posOf(m.at);
      const got = n >= m.at;
      this.diamond(mg, px, my, 6, got ? c.gold : c.border);
      const last = m.at === ids.length;
      const label = this.text(px, my + 9, `${m.at}개 · ${m.name}`, got ? c.gold : last ? c.text : c.dim, V.hub.fontSize - 0.5, true).setOrigin(last ? 1 : 0.5, 0);
      this.text(label.x, my + 22, m.desc, got ? c.text : c.dim, V.hub.fontSize - 1.5).setOrigin(last ? 1 : 0.5, 0).setWordWrapWidth(last ? 150 : 120, true).setAlign(last ? 'right' : 'center');
    }

    // ── 혼종 칸 · 이중 칸 ──
    const sy = my + 62;
    const S = BOARD.slot;
    const maxSlots = fusionSlotCount(file, ids.length);
    const slots = fusionSlotCount(file, n);
    const hasDouble = fu.milestones.some((m) => m.double);
    const cells: { key: number | 'double'; open: boolean; id: string | null; lock: string }[] = [];
    for (let i = 0; i < maxSlots; i++) {
      const need = this.slotUnlockAt(i);
      cells.push({ key: i, open: i < slots, id: s.fusionSlots[i] ?? null, lock: `펌웨어 ${need}개에 열림` });
    }
    if (hasDouble) cells.push({ key: 'double', open: doubleUnlocked(file, n), id: s.fusionDouble, lock: `펌웨어 ${fu.milestones.find((m) => m.double)!.at}개에 열림` });
    const cellsW = cells.length * S.w + (cells.length - 1) * S.gap;
    const cx0 = x + (w - cellsW) / 2;
    this.text(x + PAD, sy - 14, '혼종 칸  ·  칸을 누른 뒤 위의 펌웨어를 누르면 끼움 (고른 칸을 다시 누르면 뺌)', c.dim, V.hub.fontSize - 1);
    cells.forEach((cell, i) => {
      const cx = cx0 + i * (S.w + S.gap);
      const isDouble = cell.key === 'double';
      const sel = this.board.slot === cell.key;
      const cg = this.gfx();
      const pts = this.cutRect(cx, sy, S.w, S.h, 4);
      const tone = !cell.open ? c.border : sel ? c.good : isDouble ? c.soul : c.gold;
      cg.fillStyle(hex(cell.open && cell.id ? tone : c.panel), cell.open && cell.id ? 0.16 : 1).fillPoints(pts, true);
      cg.lineStyle(sel ? 2 : 1, hex(tone), cell.open ? 1 : 0.6).strokePoints(pts, true, true);
      this.text(cx + 6, sy + 4, isDouble ? fu.double.name : `혼종 칸 ${(cell.key as number) + 1}`, cell.open ? tone : c.dim, V.hub.fontSize - 1, true);
      if (!cell.open) {
        this.text(cx + S.w / 2, sy + 22, cell.lock, c.dim, V.hub.fontSize - 1).setOrigin(0.5, 0);
      } else if (cell.id) {
        const hy = fu.hybrids[cell.id]!;
        this.text(cx + 6, sy + 17, hy.name, c.text, V.hub.fontSize, true);
        const rest = cell.id === s.current ? '주력과 같아 쉼' : `몫 ${Math.round(shareOf(cell.id) * 100)}% · ${SIDE_NAMES[hy.side]}`;
        this.text(cx + 6, sy + 31, rest, cell.id === s.current ? c.dim : c.good, V.hub.fontSize - 1.5);
      } else this.text(cx + S.w / 2, sy + 22, sel ? '펌웨어를 누르세요' : '비어 있음', sel ? c.good : c.dim, V.hub.fontSize - 1).setOrigin(0.5, 0);
      if (!cell.open) return;
      const z = this.add.zone(cx, sy, S.w, S.h).setOrigin(0).setInteractive({ useHandCursor: true });
      this.objs.push(z);
      z.on('pointerup', () => {
        if (sel && cell.id) {
          // 고른 칸을 다시 누르면 뺌
          const next = isDouble ? setFusionDouble(file, meta.state, null) : setFusionSlot(file, meta.state, cell.key as number, null);
          this.board.slot = null;
          if (next) meta.set(next);
          return;
        }
        this.board.slot = sel ? null : cell.key;
        this.boardMessage = '';
        this.render();
      });
    });

    // ── 아래: 합계와 설명 ──
    const by = sy + S.h + 8;
    const g2 = this.gfx();
    g2.lineStyle(1, hex(c.border), 1).lineBetween(x + PAD, by, x + w - PAD, by);
    const mainName = this.gameData.skills.get(s.current)?.name ?? s.current;
    const total = shares.total;
    this.text(
      x + PAD,
      by + 5,
      n === 0
        ? '아직 펌웨어가 없습니다. 스킬 하나를 깊이 100까지 키우고 극의를 해금하면 업로드할 수 있습니다.'
        : `${mainName}에 섞이는 혼종 몫 ${Math.round(total * 100)}% (상한 ${Math.round(fu.cap * 100)}%)  ·  주력 몫 ${Math.round(100 / (1 + total))}%  ·  업로드할 때마다 모든 피해 ×${file.inheritance.accountMult}`,
      n === 0 ? c.dim : c.text,
      V.hub.fontSize,
      true,
    );
    this.boardDetailText = this.text(x + PAD, by + 20, '', c.dim, V.hub.fontSize - 0.5).setWordWrapWidth(w - PAD * 2, true);
    this.boardDetail(this.board.hover);
    if (this.boardMessage) this.text(x + w - PAD, by + 5, this.boardMessage, c.gold, V.hub.fontSize, true).setOrigin(1, 0);
  }

  /** 업로드 판 아래 설명 (마우스를 올린 펌웨어) */
  private boardDetail(id: string | null): void {
    const t = this.boardDetailText;
    if (!t) return;
    const file = this.meta.file;
    if (!id) {
      t.setText('펌웨어에 마우스를 올리면 혼종 설명. 펌웨어 버전은 그 스킬의 최고 깊이로 오릅니다 (100 → 125 → 150 …): 업로드한 스킬로 다시 다이브할 이유.');
      return;
    }
    const hy = file.fusion.hybrids[id]!;
    const owned = this.meta.state.graduated.includes(id);
    const best = skillProgress(this.meta.state, id).bestDepth;
    const v = fusionVersion(file, best);
    const nextAt = file.inheritance.depth + file.fusion.versionEvery * v;
    const ver = owned ? (v < file.fusion.maxVersion ? `v${v} → v${v + 1}: 이 스킬로 깊이 ${nextAt}` : `v${v} (최고)`) : '업로드하면 얻음';
    t.setText(`${this.gameData.skills.get(id)?.name ?? id} → ${hy.name} (${SIDE_NAMES[hy.side]}): ${hy.desc}  ·  ${ver}`);
  }

  /** 혼종 칸 i가 열리는 펌웨어 수 */
  private slotUnlockAt(i: number): number {
    let acc = 0;
    for (const m of this.meta.file.fusion.milestones) {
      acc += m.slots ?? 0;
      if (acc > i) return m.at;
    }
    return this.meta.file.mainSkills.length;
  }

  /** 오프라인 빨리 감기 창: 저장 시간을 한꺼번에 써서 기록 구간 다이브 여러 번의 코어만 받음 */
  private renderForward(num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const plan = this.forward!;
    const { x, y, w, h } = FORWARD;
    const hm = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`;
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    const block = this.add.zone(0, 0, V.view.width, V.view.height).setOrigin(0).setInteractive();
    this.objs.push(block);
    block.on('pointerup', (pt: Phaser.Input.Pointer) => {
      if (pt.worldX < x || pt.worldX > x + w || pt.worldY < y || pt.worldY > y + h) this.toggleForward(false);
    });
    this.panel(x, y, w, h, '오프라인 일괄 처리', c.gold);
    this.text(x + w - PAD, y + 5, `[${FORWARD_KEY}] 닫기`, c.dim, V.hub.fontSize).setOrigin(1, 0);
    const name = this.gameData.skills.get(plan.skillId)?.name ?? plan.skillId;
    this.text(x + PAD, y + 24, `비축 사이클로 ${name}의 기록 구간 다이브를 돌린 결과만 받습니다. 기록 깊이에서 멈추므로 새 깊이·해금은 생기지 않고 코어만 쌓입니다.`, c.dim, V.hub.fontSize - 0.5).setWordWrapWidth(w - PAD * 2, true);
    if (plan.time <= 0) {
      this.text(x + PAD, y + 62, '아직 기록이 없습니다. 먼저 직접 다이브해 기록을 만드세요.', c.text, V.hub.fontSize);
      return;
    }
    const eff = Math.round(meta.file.flux.offlineEfficiency * 100);
    const rows: [string, string][] = [
      ['다이브 한 번', `깊이 ${plan.depth} · 약 ${(plan.time / 60).toFixed(1)}분 · 코어 +${num(plan.soulPerDive)}`],
      ['비축 사이클', `${hm(meta.flux.bank)} 중 ${hm(plan.spend)} 사용 (효율 ${eff}%)`],
      ['받는 것', `다이브 ${plan.dives}번 · 코어 +${num(plan.soul)}`],
    ];
    rows.forEach(([k, v], i) => {
      this.text(x + PAD, y + 58 + i * 16, k, c.dim, V.hub.fontSize);
      this.text(x + w - PAD, y + 58 + i * 16, v, i === 2 ? c.soul : c.text, V.hub.fontSize, i === 2).setOrigin(1, 0);
    });
    if (plan.dives > 0) this.button(x + PAD, y + h - 30, w - PAD * 2, 20, '받기  [Enter]', () => this.runForward(), { tone: c.gold, filled: true, size: V.hub.fontSize + 1 });
    else this.text(x + PAD, y + h - 26, `비축 사이클이 모자랍니다 (한 번에 ${hm(plan.time / meta.file.flux.offlineEfficiency)} 필요)`, c.dim, V.hub.fontSize);
  }

  /**
   * 도전 다이브 창 (2026-12-13): 규칙을 묶은 다이브를 고름. 목표 깊이에 닿고 로그아웃하면 달성(계정 전체, 한 번)이고 보상은 영구.
   * 카드를 누르면 다음 다이브에 걸고, 걸린 카드를 다시 누르면 보통 다이브로
   */
  private renderChallenges(): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const list = file.challenges.list;
    const { x, y, w, h } = CHALLENGE;
    const close = () => {
      this.challengeOpen = false;
      this.render();
    };
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    const block = this.add.zone(0, 0, V.view.width, V.view.height).setOrigin(0).setInteractive();
    this.objs.push(block);
    block.on('pointerup', (pt: Phaser.Input.Pointer) => {
      if (pt.worldX < x || pt.worldX > x + w || pt.worldY < y || pt.worldY > y + h) close();
    });
    this.panel(x, y, w, h, `도전 다이브 · 달성 ${s.challengesDone.length}/${list.length}`, c.gold);
    this.text(x + w - PAD, y + 5, `[${CHALLENGE_KEY}] 닫기`, c.dim, V.hub.fontSize).setOrigin(1, 0);
    this.text(x + PAD, y + 24, '규칙을 묶은 다이브입니다. 목표 깊이에 닿고 로그아웃하면 달성 (어느 스킬로든 한 번), 보상은 모든 다이브에 영구로 남습니다.', c.dim, V.hub.fontSize - 0.5);
    const active = activeChallenge(file, s);
    const K = CHALLENGE.card;
    const cw = (w - PAD * 2 - K.gap * (list.length - 1)) / list.length;
    list.forEach((ch, i) => {
      const cx = x + PAD + i * (cw + K.gap);
      const cy = y + 42;
      const done = s.challengesDone.includes(ch.id);
      const on = active?.id === ch.id;
      const tone = done ? c.good : on ? c.gold : c.border;
      const g = this.gfx();
      g.fillStyle(hex(V.hub.colors.hover), on ? 1 : 0.6).fillPoints(this.cutRect(cx, cy, cw, K.h), true);
      g.lineStyle(1, hex(tone), 1).strokePoints(this.cutRect(cx, cy, cw, K.h), true, true);
      const wrap = cw - PAD * 2;
      this.text(cx + PAD, cy + 6, ch.name, done ? c.good : c.text, V.hub.fontSize + 2, true);
      this.text(cx + cw - PAD, cy + 8, done ? '✓ 달성' : on ? '걸림' : '', tone, V.hub.fontSize, true).setOrigin(1, 0);
      this.text(cx + PAD, cy + 26, '규칙', c.dim, V.hub.fontSize - 1, true);
      this.text(cx + PAD, cy + 37, ch.desc, c.text, V.hub.fontSize).setWordWrapWidth(wrap, true);
      this.text(cx + PAD, cy + 64, `목표 · 깊이 ${ch.goalDepth}`, c.ki, V.hub.fontSize, true);
      this.text(cx + PAD, cy + 80, '보상 (영구)', c.dim, V.hub.fontSize - 1, true);
      this.text(cx + PAD, cy + 91, ch.rewardDesc, done ? c.good : c.gold, V.hub.fontSize).setWordWrapWidth(wrap, true);
      if (!done)
        this.button(cx + PAD, cy + K.h - 22, cw - PAD * 2, 16, on ? '보통 다이브로' : '다음 다이브에 걸기', () => meta.apply(selectChallenge(file, meta.state, on ? null : ch.id)), { tone: on ? c.dim : c.gold, filled: !on });
    });
    this.text(x + PAD, y + h - 18, active ? `다음 다이브: ${active.name} (달성하거나 여기서 풀 때까지 걸려 있음)` : '다음 다이브: 보통 다이브', active ? c.gold : c.dim, V.hub.fontSize);
  }

  /**
   * 커널 판 (층 3, 2026-12-16): 왼쪽 = 리부트(받는 포인트·사라지는 것·남는 것, 두 번 눌러 확정)·네트워크 변조·계약,
   * 오른쪽 = 커널 트리(갈래마다 한 줄, 누르면 삼. 프로그램 노드는 산 뒤 누르면 장착)
   */
  private renderKernel(): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const k = s.kernel;
    const kd = file.kernel;
    const { x, y, w, h } = KERNEL;
    const fs = V.hub.fontSize;
    const shade = this.gfx();
    shade.fillStyle(0x000000, 0.6).fillRect(0, 0, V.view.width, V.view.height);
    const block = this.add.zone(0, 0, V.view.width, V.view.height).setOrigin(0).setInteractive();
    this.objs.push(block);
    block.on('pointerup', (pt: Phaser.Input.Pointer) => {
      if (pt.worldX < x || pt.worldX > x + w || pt.worldY < y || pt.worldY > y + h) this.toggleKernel(false);
    });
    this.panel(x, y, w, h, `커널 · 리부트 ${k.reboots}번`, c.soul);
    this.text(x + w - PAD, y + 5, `커널 포인트 ◈${k.points}   [${KERNEL_KEY}] 닫기`, c.soul, fs, true).setOrigin(1, 0);
    const detail = (line: string) => this.kernelDetailText?.setText(line || this.kernel.message || '노드에 마우스를 올리면 설명이 보입니다. 커널 트리는 리부트해도 남습니다.');

    // ── 왼쪽: 리부트 ──
    const lx = x + PAD;
    const lw = KERNEL.left;
    let ly = y + 24;
    const why = rebootBlock(file, s);
    const pts = rebootPoints(file, s);
    this.text(lx, ly, '리부트', c.text, fs + 1, true);
    ly += 14;
    const wrap = (t: Phaser.GameObjects.Text) => {
      t.setWordWrapWidth(lw, true);
      return t.height;
    };
    ly += wrap(this.text(lx, ly, '일곱 스킬의 코어·코어 트리·기록·펌웨어·혼종 칸을 비우고 커널 포인트를 받습니다.', c.dim, fs - 0.5)) + 2;
    ly += wrap(this.text(lx, ly, '남는 것: 커널 트리, 자동화, 도전 보상, 역대 기록, 비축 사이클', c.good, fs - 0.5)) + 4;
    const got = `펌웨어 버전 합 ${pts.firmware}${pts.contract ? ` + 계약 ${pts.contract}` : ''}`;
    if (why === 'locked') ly += wrap(this.text(lx, ly, '커널 게이트를 잡아야 열립니다.', c.bad, fs)) + 4;
    else if (why === 'firmware') ly += wrap(this.text(lx, ly, `펌웨어 ${s.graduated.length}/${kd.requireGraduated} 필요 · 지금까지 ${got}`, c.dim, fs)) + 4;
    else ly += wrap(this.text(lx, ly, `받는 포인트 ◈${pts.total} (${got}). 깊이를 더 밀어 펌웨어 버전을 올리면 늘어납니다.`, c.gold, fs)) + 4;
    this.button(lx, ly, lw, 18, this.kernel.armed ? '한 번 더 눌러 리부트 확정' : `리부트 · ◈+${pts.total}`, () => {
      if (!this.kernel.armed) {
        this.kernel.armed = true;
        this.render();
        return;
      }
      const next = reboot(file, meta.state);
      this.kernel.armed = false;
      this.kernel.message = next ? `리부트 완료 · 커널 포인트 ◈+${pts.total}. 커널 트리에 쓰고 새 바퀴를 시작하세요.` : '';
      if (!next || !meta.apply(next)) this.render();
    }, { tone: this.kernel.armed ? c.bad : c.soul, filled: true, disabled: why !== null });
    ly += 26;

    // ── 왼쪽: 네트워크 변조 ──
    const g = this.gfx();
    g.lineStyle(1, hex(c.border), 1).lineBetween(lx, ly - 4, lx + lw, ly - 4);
    this.text(lx, ly, '네트워크 변조 (리부트할 때마다 세계가 바뀜)', c.text, fs, true);
    ly += 12;
    const on = activeShifts(file, k.reboots);
    for (const sh of on) {
      const t = this.text(lx, ly, `▸ ${sh.name}`, c.gate, fs - 0.5).setInteractive();
      t.on('pointerover', () => detail(`${sh.name} — ${sh.desc}`));
      t.on('pointerout', () => detail(''));
      ly += 10;
    }
    const nextShift = kd.shifts.filter((sh) => sh.reboots > k.reboots).sort((a, b) => a.reboots - b.reboots)[0];
    if (nextShift) ly += wrap(this.text(lx, ly, `다음 (리부트 ${nextShift.reboots}번): ${nextShift.name} — ${nextShift.desc}`, c.dim, fs - 0.5)) + 2;
    else if (!on.length) ly += 10;
    ly += 6;

    // ── 왼쪽: 계약 ──
    if (contractsOpen(file, k)) {
      g.lineStyle(1, hex(c.border), 1).lineBetween(lx, ly - 4, lx + lw, ly - 4);
      this.text(lx, ly, k.fresh ? '계약 (이번 바퀴 내내, 첫 다이브 전에만 고름)' : '계약 (리부트 직후에만 고를 수 있음)', c.text, fs, true);
      ly += 12;
      const cw = (lw - 4) / 2;
      kd.contracts.forEach((ct, i) => {
        const bx = lx + (i % 2) * (cw + 4);
        const by = ly + Math.floor(i / 2) * 16;
        const sel = k.contract === ct.id;
        const done = k.contractsDone.includes(ct.id);
        this.button(bx, by, cw, 13, `${sel ? '● ' : ''}${ct.name} ◈+${ct.points}${done ? ' ✓' : ''}`, () => meta.apply(selectContract(file, meta.state, sel ? null : ct.id)), { tone: sel ? c.gold : c.dim, filled: sel, size: fs - 1, disabled: !k.fresh && !sel });
        const z = this.add.zone(bx, by, cw, 13).setOrigin(0).setInteractive();
        this.objs.push(z);
        z.on('pointerover', () => detail(`${ct.name} — ${ct.desc} · 건 채로 리부트하면 ◈+${ct.points}`));
        z.on('pointerout', () => detail(''));
        if (k.fresh) z.on('pointerup', () => meta.apply(selectContract(file, meta.state, sel ? null : ct.id)));
      });
    }

    // ── 오른쪽: 커널 트리 ──
    const rx = x + PAD + lw + 8;
    const N = KERNEL.node;
    (Object.keys(KERNEL_BRANCH) as KernelNodeDef['branch'][]).forEach((branch, bi) => {
      const by = y + 24 + bi * KERNEL.row;
      this.text(rx, by, KERNEL_BRANCH[branch], c.dim, fs - 0.5, true);
      kd.nodes.filter((n) => n.branch === branch).forEach((node, i) => {
        const nx = rx + i * (N.w + N.gap);
        const ny = by + 11;
        const lv = kernelLevel(k, node.id);
        const blockWhy = kernelNodeBlock(file, k, node.id);
        const equipped = !!node.program && k.program === node.program;
        const tone = equipped ? c.gold : blockWhy === 'max' ? c.good : blockWhy === null ? c.soul : blockWhy === 'requires' ? c.locked : lv > 0 ? c.ki : c.dim;
        const card = this.gfx();
        const draw = (hover: boolean) => {
          card.clear();
          const pts2 = this.cutRect(nx, ny, N.w, N.h, 4);
          card.fillStyle(hex(V.hub.colors.hover), hover ? 1 : lv > 0 ? 0.85 : 0.5).fillPoints(pts2, true);
          card.lineStyle(1, hex(tone), hover ? 1 : 0.8).strokePoints(pts2, true, true);
        };
        draw(false);
        this.text(nx + 4, ny + 3, node.name, lv > 0 ? c.text : blockWhy === 'requires' ? c.locked : c.dim, fs - 0.5, true).setWordWrapWidth(N.w - 6, true);
        const cost = kernelNodeCost(node, lv);
        this.text(nx + 4, ny + N.h - 11, node.maxLevel > 1 ? `Lv ${lv}/${node.maxLevel}` : lv > 0 ? (equipped ? '장착 중' : node.program ? '눌러 장착' : '✓') : '', lv > 0 ? tone : c.dim, fs - 1);
        if (blockWhy !== 'max') this.text(nx + N.w - 4, ny + N.h - 11, `◈${cost}`, blockWhy === null ? c.soul : c.dim, fs - 1, true).setOrigin(1, 0);
        const z = this.add.zone(nx, ny, N.w, N.h).setOrigin(0).setInteractive({ useHandCursor: true });
        this.objs.push(z);
        const req = node.requires ? kd.nodes.find((n) => n.id === node.requires)?.name : null;
        z.on('pointerover', () => {
          draw(true);
          detail(`${node.name} — ${node.desc}${blockWhy === 'requires' ? ` · '${req}' 먼저` : blockWhy === 'points' ? ` · ◈${cost} 필요` : blockWhy === null ? ` · ◈${cost}` : ''}`);
        });
        z.on('pointerout', () => {
          draw(false);
          detail('');
        });
        z.on('pointerup', () => {
          if (node.program && lv > 0) meta.apply(setProgram(file, meta.state, equipped ? null : node.program));
          else if (!meta.apply(buyKernel(file, meta.state, node.id))) {
            this.kernel.message = blockWhy === 'points' ? `커널 포인트가 모자랍니다 (◈${cost})` : blockWhy === 'requires' ? `'${req}' 노드가 먼저 필요합니다` : '';
            detail('');
          }
        });
      });
    });
    // 변종 형태: 지금 주력 스킬의 소탕·결투 형태를 변종 사다리로 바꿔 끼움 (커널 트리로 연 형태만)
    const vy = y + 24 + Object.keys(KERNEL_BRANCH).length * KERNEL.row;
    const ladder = meta.ladders.ladders.find((l) => l.skillId === s.current);
    const dirs = (['b', 'a'] as const).filter((d) => variantOpen(file, k, d) && ladder?.variants?.[d]);
    if (dirs.length) {
      const skillName = this.gameData.skills.get(s.current)?.name ?? s.current;
      const label = this.text(rx, vy + 3, `변종 · ${skillName}`, c.dim, fs - 0.5, true);
      const vw = 118;
      dirs.forEach((d, i) => {
        const v = ladder!.variants![d]!;
        const on = (k.variants[s.current] ?? []).includes(d);
        const bx = rx + label.width + 8 + i * (vw + 4);
        this.button(bx, vy, vw, 14, `${d === 'b' ? '소탕' : '결투'} · ${v.name} ${on ? '켜짐' : '꺼짐'}`, () => meta.apply(toggleVariant(file, meta.state, s.current, d)), { tone: on ? (d === 'b' ? c.sweep : c.duel) : c.dim, filled: on, size: fs - 1 });
        const z = this.add.zone(bx, vy, vw, 14).setOrigin(0).setInteractive({ useHandCursor: true });
        this.objs.push(z);
        z.on('pointerover', () => detail(`${v.name} — ${v.desc}`));
        z.on('pointerout', () => detail(''));
        z.on('pointerup', () => meta.apply(toggleVariant(file, meta.state, s.current, d)));
      });
    }
    this.kernelDetailText = this.text(rx, y + h - 34, '', c.text, fs).setWordWrapWidth(w - lw - PAD * 3, true);
    detail('');
  }

  /** 주력 스킬 고르기: 아이콘 한 줄 (누르면 그 스킬이 주력, 지금 스킬은 테두리) */
  private renderSkillPicker(x: number, y: number, w: number): void {
    const c = this.c;
    const meta = this.meta;
    const ids = meta.file.mainSkills;
    const gap = 2;
    const size = Math.min(SKILL_PICK_SIZE, Math.floor((w - gap * (ids.length - 1)) / ids.length));
    const g = this.gfx();
    ids.forEach((id, i) => {
      const ix = x + i * (size + gap);
      const current = id === meta.state.current;
      const key = skillIcon(V, id);
      if (key) this.objs.push(this.add.image(ix + size / 2, y + size / 2, key).setDisplaySize(size - 2, size - 2).setAlpha(current ? 1 : 0.55));
      const draw = (hover: boolean) => {
        g.lineStyle(current ? 1.5 : 1, hex(current ? c.good : hover ? c.ki : c.border), 1).strokeRect(ix + 0.5, y + 0.5, size - 1, size - 1);
      };
      draw(false);
      const z = this.add.zone(ix, y, size, size).setOrigin(0).setInteractive({ useHandCursor: !current });
      this.objs.push(z);
      z.on('pointerover', () => draw(true));
      z.on('pointerup', () => {
        if (!current) meta.set({ ...meta.state, current: id });
      });
    });
  }

  private renderNext(num: (n: number) => string): void {
    const c = this.c;
    const meta = this.meta;
    const file = meta.file;
    const s = meta.state;
    const skillId = s.current;
    const p = skillProgress(s, skillId);
    const { x, w } = COL.right;
    const y = COL.top;
    this.panel(x, y, w, COL.height, '다음 다이브', c.good);
    const icon = skillIcon(V, skillId);
    if (icon) {
      const im = this.add.image(x + PAD + 16, y + 42, icon).setDisplaySize(32, 32);
      this.objs.push(im);
    }
    this.text(x + PAD + 38, y + 28, this.gameData.skills.get(skillId)?.name ?? skillId, c.text, V.hub.fontSize + 2, true);
    this.text(x + PAD + 38, y + 44, `주력 스킬 · 최고 깊이 ${p.bestDepth}`, c.dim, V.hub.fontSize - 0.5);
    // 주력 스킬 고르기 (2026-12-08 3단계: 7개 중 자유, 검혼·트리·기록은 스킬마다 따로)
    this.renderSkillPicker(x + PAD, y + 62, w - PAD * 2);
    const start = newExpedition(file, skillId, p.tree, p.bestDepth, legacyOf(file, s));
    const rows: [string, string][] = [
      ['시작 깊이', String(start.depth)],
      ['시작 데이터', start.ki > 0 ? num(start.ki) : '0'],
      ['피해 (코어 누적)', `×${soulBonus(file, p.soulEarned).toFixed(2)}`],
    ];
    rows.forEach(([k, v], i) => {
      this.text(x + PAD, y + 84 + i * 14, k, c.dim, V.hub.fontSize);
      this.text(x + w - PAD, y + 84 + i * 14, v, c.text, V.hub.fontSize, true).setOrigin(1, 0);
    });
    // 자동화
    let ay = y + 132;
    this.text(x + PAD, ay, '자동화', c.dim, V.hub.fontSize, true);
    ay += 14;
    for (const a of file.automation) {
      const unlocked = s.automation.includes(a.id);
      if (unlocked) {
        const on = automationActive(s, a.id);
        this.button(x + PAD, ay, w - PAD * 2, 16, `${a.name} · ${on ? '켜짐' : '꺼짐'}`, () => meta.set(toggleAutomation(meta.state, a.id)), { tone: on ? c.good : c.dim });
        this.text(x + PAD, ay + 19, `다이브 중 [${sandboxConfig.controls.toggleAutoBuy}]로도 켜고 끔`, c.dim, V.hub.fontSize - 1);
        ay += 34;
      } else {
        this.text(x + PAD, ay, `${a.name} (잠김)`, c.dim, V.hub.fontSize, true);
        this.text(x + PAD, ay + 12, `처음 깊이 ${a.depth}에 닿으면 해금`, c.dim, V.hub.fontSize - 0.5);
        ay += 30;
      }
    }
    // 출정·훈련장
    const by = y + COL.height - 58;
    // 도전 다이브 (첫 업로드 뒤): 고른 도전 또는 달성 수
    if (challengesUnlocked(file, s)) {
      const ch = activeChallenge(file, s);
      const total = file.challenges.list.length;
      this.button(x + PAD, by - 20, w - PAD * 2, 14, ch ? `도전: ${ch.name} → 깊이 ${ch.goalDepth}` : `도전 다이브 [${CHALLENGE_KEY}] · ${s.challengesDone.length}/${total}`, () => {
        this.challengeOpen = true;
        this.render();
      }, { tone: ch ? c.gold : c.dim, size: V.hub.fontSize - 1 });
    }
    this.button(x + PAD, by, w - PAD * 2, 26, '다이브  ▶  [Enter]', () => this.go('expedition'), { tone: c.good, filled: true, size: V.hub.fontSize + 3 });
    // 훈련장 | 융합 체험 (2026-12-08: 업로드 전에 지금 주력에 각 스킬을 섞어 보는 맛보기)
    const half = (w - PAD * 2 - 4) / 2;
    this.button(x + PAD, by + 32, half, 16, '훈련장 [T]', () => this.go('training'), { tone: c.ki });
    this.button(x + PAD + half + 4, by + 32, half, 16, `융합 체험 [${FUSION_LAB_KEY}]`, () => this.go('fusion'), { tone: c.gold });
  }
}
