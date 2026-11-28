import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import { sandboxConfig } from '../sim/config';
import { SkillController } from '../sim/controller';
import { World, type Visual } from '../sim/world';

/**
 * 탑다운 전투 샌드박스 (화면 담당).
 * 전투 판정은 sim/의 World가 하고, 이 씬은 입력을 넘기고 상태를 그리기만 합니다.
 * 스킬 최종 수치는 장비가 바뀔 때 applyEvaluation으로만 받습니다.
 */

const MAX_DAMAGE_TEXTS = 40;
const DAMAGE_TEXT_RISE = 28;
const DAMAGE_TEXT_MS = 700;
const HP_BAR_WIDTH = 40;
const HP_BAR_HEIGHT = 5;
const AIM_LINE_LENGTH = 34;
/** HUD에서 스킬 슬롯을 한 줄에 몇 개씩 보여줄지 (QWE / ASD) */
const SLOTS_PER_ROW = 3;

const hex = (color: string) => parseInt(color.slice(1), 16);
const short = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n));

export class DungeonScene extends Phaser.Scene {
  private readonly controller: SkillController;
  private world!: World;
  private g!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Text;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private autoRotation = false;
  private aimAngle = 0;
  private activeDamageTexts = 0;

  constructor(private readonly gameData: GameData) {
    super('DungeonScene');
    this.controller = new SkillController(gameData);
  }

  /** 디버그 패널에서 장비가 바뀔 때 호출 */
  applyEvaluation(ev: Evaluation): void {
    this.controller.setEvaluation(ev);
    // 이전 장비로 잰 피해가 섞이지 않도록 측정 초기화 (씬 생성 전이면 world가 아직 없음)
    this.world?.resetMeter();
  }

  create(): void {
    const cfg = sandboxConfig;
    this.world = new World(cfg, cfg.modes[0]!.id);
    this.g = this.add.graphics();
    this.hud = this.add.text(8, 8, '', { fontFamily: 'sans-serif', fontSize: '13px', color: '#d8dde8' }).setDepth(10);
    const ctl = cfg.controls;
    const keyNames = new Set([
      ...Object.values(ctl.move),
      ...ctl.slotKeys,
      ctl.autoRotation,
      ctl.toggleEnemyMovement,
      ctl.resetMeter,
      ...ctl.modeKeys,
    ]);
    // 키를 붙잡아(capture) 화살표로 페이지가 스크롤되지 않게 함
    this.keys = this.input.keyboard!.addKeys([...keyNames].join(','), true) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.mouse?.disableContextMenu();
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 0.05);
    const cfg = sandboxConfig;
    const { world, keys } = this;
    const justDown = (name: string) => Phaser.Input.Keyboard.JustDown(keys[name]!);

    // 모드/토글
    cfg.controls.modeKeys.forEach((k, i) => {
      if (justDown(k) && cfg.modes[i]) world.setMode(cfg.modes[i]!.id);
    });
    if (justDown(cfg.controls.toggleEnemyMovement)) world.enemyMovement = !world.enemyMovement;
    if (justDown(cfg.controls.resetMeter)) world.resetMeter();
    if (justDown(cfg.controls.autoRotation)) this.autoRotation = !this.autoRotation;

    // 이동 (화살표)
    const move = cfg.controls.move;
    const down = (name: string) => keys[name]?.isDown ?? false;
    const input = {
      moveX: (down(move.right) ? 1 : 0) - (down(move.left) ? 1 : 0),
      moveY: (down(move.down) ? 1 : 0) - (down(move.up) ? 1 : 0),
    };

    // 조준: 바라보는 방향(기본) 또는 마우스
    if (cfg.controls.aimMode === 'pointer') {
      const pointer = this.input.activePointer;
      this.aimAngle = Math.atan2(pointer.worldY - world.player.y, pointer.worldX - world.player.x);
    } else {
      // 이번 프레임에 누른 방향을 바로 반영 (world.update 전이라 facing이 아직 갱신 전)
      this.aimAngle = input.moveX || input.moveY ? Math.atan2(input.moveY, input.moveX) : world.player.facing;
    }

    // 스킬 (QWE/ASD 슬롯)
    if (this.autoRotation) {
      this.controller.autoCast(world);
    } else {
      for (const [skillId, key] of Object.entries(cfg.controls.skillKeys)) {
        if (down(key) && this.controller.tryCast(world, skillId, this.aimAngle)) break;
      }
    }

    world.update(dt, input);

    this.draw();
    this.showDamageNumbers();
    this.updateHud();
  }

  private draw(): void {
    const { g, world } = this;
    const colors = sandboxConfig.colors;
    g.clear();

    for (const effect of world.effects) for (const v of effect.visuals(world)) this.drawVisual(v);

    for (const e of world.enemies) {
      if (!e.alive) continue;
      g.fillStyle(hex(colors.enemy ?? '#c7615a'), 1);
      g.fillCircle(e.x, e.y, e.radius);
      const ratio = Math.max(0, e.hp / e.maxHp);
      g.fillStyle(0x222222, 1);
      g.fillRect(e.x - HP_BAR_WIDTH / 2, e.y - e.radius - 10, HP_BAR_WIDTH, HP_BAR_HEIGHT);
      g.fillStyle(0x6fdc6f, 1);
      g.fillRect(e.x - HP_BAR_WIDTH / 2, e.y - e.radius - 10, HP_BAR_WIDTH * ratio, HP_BAR_HEIGHT);
    }

    const p = world.player;
    g.fillStyle(hex(colors.player ?? '#ffffff'), 1);
    g.fillCircle(p.x, p.y, p.radius);
    g.lineStyle(2, hex(colors.player ?? '#ffffff'), 0.8);
    g.lineBetween(p.x, p.y, p.x + Math.cos(this.aimAngle) * AIM_LINE_LENGTH, p.y + Math.sin(this.aimAngle) * AIM_LINE_LENGTH);
  }

  private drawVisual(v: Visual): void {
    const { g } = this;
    if (v.shape === 'circle') {
      if (v.outline) {
        g.lineStyle(3, hex(v.color), v.alpha);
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

  private showDamageNumbers(): void {
    for (const d of this.world.drainDamageEvents()) {
      if (this.activeDamageTexts >= MAX_DAMAGE_TEXTS) break;
      const color = d.source === 'hit' ? '#ffffff' : (sandboxConfig.colors[d.source] ?? '#ffffff');
      const jitter = (Math.random() - 0.5) * 20;
      const text = this.add
        .text(d.x + jitter, d.y - 20, short(d.amount), { fontFamily: 'sans-serif', fontSize: '12px', color })
        .setOrigin(0.5)
        .setDepth(5);
      this.activeDamageTexts++;
      this.tweens.add({
        targets: text,
        y: text.y - DAMAGE_TEXT_RISE,
        alpha: 0,
        duration: DAMAGE_TEXT_MS,
        onComplete: () => {
          text.destroy();
          this.activeDamageTexts--;
        },
      });
    }
  }

  private updateHud(): void {
    const { world, controller } = this;
    const cfg = sandboxConfig;
    const on = (b: boolean) => (b ? '켜짐' : '꺼짐');
    const measured = world.measuredDps();
    const theory = controller.theoreticalDps(world);
    const scenarioName = this.gameData.raw.scenarios.scenarios.find((s) => s.id === world.mode.scenario)?.name ?? world.mode.scenario;
    // 슬롯 키마다 묶인 스킬과 쿨타임 (빈 슬롯은 -). 3개씩 한 줄 (QWE / ASD)
    const skillByKey = new Map(Object.entries(cfg.controls.skillKeys).map(([id, key]) => [key, id]));
    const slotText = cfg.controls.slotKeys.map((key) => {
      const id = skillByKey.get(key);
      if (!id) return `[${key}] -`;
      const left = controller.cooldownLeft(world, id);
      return `[${key}] ${this.gameData.skills.get(id)?.name ?? id} ${left > 0 ? `${left.toFixed(1)}s` : '준비'}`;
    });
    const slotLines = [];
    for (let i = 0; i < slotText.length; i += SLOTS_PER_ROW) slotLines.push(slotText.slice(i, i + SLOTS_PER_ROW).join('   '));
    const aimText = cfg.controls.aimMode === 'pointer' ? '조준 마우스' : '조준 바라보는 방향';
    const modeKeys = cfg.controls.modeKeys.map((k) => k.replace('ONE', '1').replace('TWO', '2')).join('/');
    this.hud.setText([
      `모드: ${world.mode.name} [${modeKeys}]   적 이동: ${on(world.enemyMovement)} [${cfg.controls.toggleEnemyMovement}]   자동 로테이션: ${on(this.autoRotation)} [${cfg.controls.autoRotation}]`,
      `실측 DPS(최근 ${world.meterSpan().toFixed(0)}/${cfg.dpsWindow}초): ${short(measured)}   이론 전투력(${scenarioName}): ${theory ? short(theory) : '-'}` +
        `${theory ? `   비율 ${((measured / theory) * 100).toFixed(0)}%` : ''}   [${cfg.controls.resetMeter} 초기화]`,
      ...slotLines,
      `이동 화살표 · ${aimText}`,
    ]);
  }
}
