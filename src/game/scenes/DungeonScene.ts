import * as Phaser from 'phaser';
import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import { sandboxConfig } from '../sim/config';
import { SkillController } from '../sim/controller';
import { World, type SimEnemy, type Visual } from '../sim/world';
import { directionOf, enemySheet, manifest, playerSheet, visualsConfig as V, type FxDef } from './visuals';

/**
 * 탑다운 전투 샌드박스 (화면 담당).
 * 전투 판정은 sim/의 World가 하고, 이 씬은 입력을 넘기고 상태를 그리기만 합니다.
 * 스킬 최종 수치는 장비가 바뀔 때 applyEvaluation으로만 받습니다.
 * 그림은 data/visuals.json 설정과 public/assets/sprites(tools/art/process.mjs가 만든 시트)를 씁니다.
 */

const MAX_DAMAGE_TEXTS = 40;
const DAMAGE_TEXT_RISE = 18;
const DAMAGE_TEXT_MS = 650;
/** 한 번 재생하는 연출이 사라지기 시작하는 진행도 */
const FADE_FROM = 0.7;
/** 깊이: 바닥 < 바닥 효과 < 그림자 < 캐릭터(y 순) < 공중 효과 < 피해 숫자 < HUD */
const DEPTH = { floor: 0, groundFx: 1, shadow: 2, actor: 10, fx: 5000, text: 6000, hud: 10000 };
/** 적 체력바 안쪽 여백 (ui_enemy_bar_frame 기준) */
const ENEMY_BAR_INSET = { x: 3, y: 3 };
/** 보스 체력바 채움이 틀 안에서 시작하는 위치 */
const BOSS_BAR_INSET = { x: 4, y: 3.5 };
/** 이동 판정 (프레임당 px) */
const MOVE_EPSILON = 0.15;

const hex = (color: string) => parseInt(color.slice(1), 16);
const short = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n));

/** 시드 고정 난수 (바닥 무늬가 매번 같게) */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

interface EnemyView {
  sprite: Phaser.GameObjects.Sprite;
  barFrame: Phaser.GameObjects.Image;
  lastX: number;
  lastY: number;
}

interface SlotView {
  key: string;
  skillId?: string;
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
  private aimAngle = 0;
  private activeDamageTexts = 0;

  private player!: Phaser.GameObjects.Sprite;
  private playedCast = 0;
  private enemies = new Map<number, EnemyView>();
  /** 도형 이펙트, 그림자, 체력바 채움 */
  private shadowG!: Phaser.GameObjects.Graphics;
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

  preload(): void {
    for (const [key, s] of Object.entries(manifest)) {
      this.load.spritesheet(key, `assets/sprites/${s.file}`, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
    }
  }

  /** 글자를 화면 확대 배율만큼 높은 해상도로 그려 선명하게 */
  private textStyle(size: number, color = '#e8ecf4'): Phaser.Types.GameObjects.Text.TextStyle {
    const zoom = this.scale.zoom * (window.devicePixelRatio || 1);
    return { fontFamily: 'sans-serif', fontSize: `${size}px`, color, stroke: '#0b0d14', strokeThickness: 2, resolution: zoom };
  }

  create(): void {
    const cfg = sandboxConfig;
    this.world = new World(cfg, cfg.modes[0]!.id);
    this.createAnims();
    this.createFloor();

    this.shadowG = this.add.graphics().setDepth(DEPTH.shadow);
    this.airG = this.add.graphics().setDepth(DEPTH.fx);
    this.barG = this.add.graphics().setDepth(DEPTH.fx + 1);

    this.player = this.add.sprite(this.world.player.x, this.world.player.y, playerSheet(V, 'idle', 'right'));
    this.player.setOrigin(0.5, manifest[playerSheet(V, 'idle', 'right')]!.originY ?? 1);

    const cam = this.cameras.main;
    const m = V.arena.cameraMargin;
    cam.setBounds(-m, -m, cfg.arena.width + m * 2, cfg.arena.height + m * 2);
    cam.startFollow(this.player, true, 0.2, 0.2);
    cam.setRoundPixels(true);

    this.createHud();

    const ctl = cfg.controls;
    const keyNames = new Set([...Object.values(ctl.move), ...ctl.slotKeys, ctl.autoRotation, ctl.toggleEnemyMovement, ctl.resetMeter, ...ctl.modeKeys]);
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

  /** 바닥: 기본 타일을 무작위로 깔고 장식 타일을 드문드문 */
  private createFloor(): void {
    const f = V.floor;
    const size = manifest[f.sheet]!.frameWidth;
    const cols = Math.ceil(sandboxConfig.arena.width / size);
    const rows = Math.ceil(sandboxConfig.arena.height / size);
    const rnd = seeded(f.seed);
    const pick = (xs: number[]) => xs[Math.floor(rnd() * xs.length)]!;
    const data = Array.from({ length: rows }, () => Array.from({ length: cols }, () => (rnd() < f.decalChance ? pick(f.decals) : pick(f.base))));
    const map = this.make.tilemap({ data, tileWidth: size, tileHeight: size });
    const tileset = map.addTilesetImage(f.sheet, f.sheet, size, size, 0, 0)!;
    map.createLayer(0, tileset, 0, 0)!.setDepth(DEPTH.floor);
    // 경기장 테두리
    const a = V.arena;
    this.add
      .graphics()
      .setDepth(DEPTH.floor)
      .lineStyle(a.borderWidth, hex(a.borderColor), a.borderAlpha)
      .strokeRect(0, 0, sandboxConfig.arena.width, sandboxConfig.arena.height);
  }

  private createHud(): void {
    const cfg = sandboxConfig;
    const h = V.hud;
    this.hudG = this.add.graphics().setScrollFactor(0).setDepth(DEPTH.hud + 1);
    this.info = this.add.text(4, 3, '', this.textStyle(h.fontSize)).setScrollFactor(0).setDepth(DEPTH.hud);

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
      const frame = this.add.image(x, y, 'ui_slot_ready').setScrollFactor(0).setDepth(DEPTH.hud);
      const iconKey = skillId ? V.icons[skillId] : undefined;
      const icon = iconKey ? this.add.image(x, y, iconKey).setScrollFactor(0).setDepth(DEPTH.hud).setScale(0.78) : undefined;
      const name = skillId && !iconKey ? (this.gameData.skills.get(skillId)?.name ?? '') : '';
      const label = this.add
        .text(x - slotTex.frameWidth / 2 + 2, y - slotTex.frameHeight / 2 + 1, name ? `${key} ${name.slice(0, 2)}` : key, this.textStyle(h.fontSize - 1))
        .setScrollFactor(0)
        .setDepth(DEPTH.hud + 2);
      const cooldownText = this.add.text(x, y + 2, '', this.textStyle(h.fontSize + 1)).setOrigin(0.5).setScrollFactor(0).setDepth(DEPTH.hud + 2);
      return { key, skillId, frame, icon, label, cooldownText };
    });

    // 보스 체력바 (보스 모드에서만)
    const bx = V.view.width / 2;
    this.bossFrame = this.add.image(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight / 2, 'ui_bar_frame').setScrollFactor(0).setDepth(DEPTH.hud);
    this.bossFill = this.add
      .image(bx - manifest.ui_bar_frame!.frameWidth / 2 + BOSS_BAR_INSET.x, h.bossBarTop + BOSS_BAR_INSET.y, 'ui_bar_fill')
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(DEPTH.hud + 1);
    this.bossName = this.add.text(bx, h.bossBarTop + manifest.ui_bar_frame!.frameHeight + 1, '', this.textStyle(h.fontSize)).setOrigin(0.5, 0).setScrollFactor(0).setDepth(DEPTH.hud);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 0.05);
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

    // 스킬 (Q W E A S D X 슬롯)
    if (this.autoRotation) {
      this.controller.autoCast(world);
    } else {
      for (const [skillId, key] of Object.entries(cfg.controls.skillKeys)) {
        if (down(key) && this.controller.tryCast(world, skillId, this.aimAngle)) break;
      }
    }

    world.update(dt, input);

    this.drawPlayer();
    this.drawEnemies();
    this.drawEffects();
    this.showDamageNumbers();
    this.updateHud();
  }

  private drawPlayer(): void {
    const p = this.world.player;
    const last = this.controller.lastCast;
    const casting = last && this.world.time < last.at + last.castTime;
    const { dir, flip } = directionOf(casting ? last.aim : p.facing);
    this.player.setPosition(p.x, p.y).setFlipX(flip).setDepth(DEPTH.actor + p.y);
    if (casting) {
      const motion = V.player.skillMotions[last.skillId] ?? 'slash';
      const key = playerSheet(V, motion, dir);
      // 시전마다 처음부터, 시전 시간 동안 동작 한 번
      if (this.playedCast !== last.castNo || this.player.anims.currentAnim?.key !== `${key}:${motion}`) {
        this.playedCast = last.castNo;
        const frames = manifest[key]!.frames;
        this.player.play({ key: `${key}:${motion}`, frameRate: frames / Math.max(0.05, last.castTime) });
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

  private clearEnemies(): void {
    for (const v of this.enemies.values()) {
      v.sprite.destroy();
      v.barFrame.destroy();
    }
    this.enemies.clear();
  }

  private enemyView(e: SimEnemy): EnemyView {
    let v = this.enemies.get(e.id);
    if (!v) {
      const key = enemySheet(V, e.kind, 'down');
      const sprite = this.add.sprite(e.x, e.y, key).setOrigin(0.5, manifest[key]!.originY ?? 1);
      const barFrame = this.add.image(e.x, e.y, 'ui_enemy_bar_frame').setDepth(DEPTH.fx + 2);
      v = { sprite, barFrame, lastX: e.x, lastY: e.y };
      this.enemies.set(e.id, v);
    }
    return v;
  }

  private drawEnemies(): void {
    const p = this.world.player;
    const g = this.barG;
    g.clear();
    let boss: SimEnemy | undefined;
    for (const e of this.world.enemies) {
      const v = this.enemyView(e);
      v.sprite.setVisible(e.alive);
      v.barFrame.setVisible(false);
      if (!e.alive) continue;
      const moving = Math.hypot(e.x - v.lastX, e.y - v.lastY) > MOVE_EPSILON;
      v.lastX = e.x;
      v.lastY = e.y;
      const { dir, flip } = directionOf(Math.atan2(p.y - e.y, p.x - e.x));
      const key = enemySheet(V, e.kind, dir);
      v.sprite.setPosition(e.x, e.y).setFlipX(flip).setDepth(DEPTH.actor + e.y);
      v.sprite.play(`${key}:${moving ? 'walk' : 'idle'}`, true);
      this.drawShadow(e.x, e.y, e.radius);
      if (e.kind === 'boss') {
        boss = e;
        continue;
      }
      // 일반 적 체력바: 머리 위
      const frame = manifest.ui_enemy_bar_frame!;
      const top = e.y - (manifest[key]!.frameHeight * (manifest[key]!.originY ?? 1)) * 0.78;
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
  private drawEffects(): void {
    this.airG.clear();
    let used = 0;
    for (const effect of this.world.effects) {
      for (const v of effect.visuals(this.world)) {
        if (v.key && V.hidden.includes(v.key)) continue;
        const fx = v.key ? V.fx[v.key] : undefined;
        if (fx) this.placeFx(this.fxSprite(used++), v, fx);
        else this.drawShape(this.airG, v);
      }
    }
    for (let i = used; i < this.fxPool.length; i++) this.fxPool[i]!.setVisible(false);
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
    const offset = ((fx.rotationDeg ?? 0) * Math.PI) / 180;
    let angle = 0;
    if (v.shape === 'circle') {
      s.setPosition(v.x, v.y).setScale((v.radius * 2 * fx.scale) / meta.frameWidth);
      angle = v.angle ?? 0;
    } else if (v.shape === 'line') {
      const len = Math.hypot(v.x2 - v.x1, v.y2 - v.y1);
      angle = Math.atan2(v.y2 - v.y1, v.x2 - v.x1);
      s.setPosition((v.x1 + v.x2) / 2, (v.y1 + v.y2) / 2).setScale((len * fx.scale) / meta.frameWidth);
    } else {
      angle = v.angle;
      s.setPosition(v.x + (Math.cos(v.angle) * v.radius) / 2, v.y + (Math.sin(v.angle) * v.radius) / 2).setScale((v.radius * fx.scale) / meta.frameWidth);
    }
    // 오른쪽을 향한 그림을 왼쪽으로 돌릴 때 뒤집혀 보이지 않게
    s.setRotation(angle + offset).setFlipY(Math.cos(angle) < 0 && v.shape !== 'circle');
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

  private showDamageNumbers(): void {
    for (const d of this.world.drainDamageEvents()) {
      if (this.activeDamageTexts >= MAX_DAMAGE_TEXTS) break;
      const color = d.source === 'hit' ? '#ffffff' : (sandboxConfig.colors[d.source] ?? '#ffffff');
      const jitter = (Math.random() - 0.5) * 16;
      const text = this.add
        .text(d.x + jitter, d.y - 28, short(d.amount), this.textStyle(V.hud.fontSize, color))
        .setOrigin(0.5)
        .setDepth(DEPTH.text);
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
    const modeKeys = cfg.controls.modeKeys.map((k) => k.replace('ONE', '1').replace('TWO', '2')).join('/');
    this.info.setText([
      `${world.mode.name} [${modeKeys}]  적 이동 ${on(world.enemyMovement)} [${cfg.controls.toggleEnemyMovement}]  자동 ${on(this.autoRotation)} [${cfg.controls.autoRotation}]`,
      `실측 DPS ${short(measured)} (${world.meterSpan().toFixed(0)}초)  이론 ${theory ? short(theory) : '-'}${theory ? `  ${((measured / theory) * 100).toFixed(0)}%` : ''}  [${cfg.controls.resetMeter} 초기화]`,
    ]);

    // 슬롯: 준비 / 시전 중 / 쿨타임 (어두운 덮개가 남은 비율만큼)
    const g = this.hudG;
    g.clear();
    const last = controller.lastCast;
    for (const s of this.slots) {
      if (!s.skillId) {
        s.frame.setTexture('ui_slot_cooldown').setAlpha(0.5);
        continue;
      }
      const left = controller.cooldownLeft(world, s.skillId);
      const total = controller.evaluation?.skills.find((x) => x.skillId === s.skillId)?.stats.cooldown ?? 0;
      const casting = last && last.skillId === s.skillId && world.time < last.at + last.castTime;
      s.frame.setTexture(casting ? 'ui_slot_active' : left > 0 ? 'ui_slot_cooldown' : 'ui_slot_ready').setAlpha(1);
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
}
