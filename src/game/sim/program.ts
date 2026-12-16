import type { ProgramDef } from '../../core/expedition/data';
import type { World } from './world';

/** 프로그램을 썼을 때 화면에 알릴 일 */
export type ProgramEvent =
  | { type: 'pulse'; x: number; y: number; radius: number; stunned: number }
  | { type: 'slow'; seconds: number }
  | { type: 'anchor'; x: number; y: number; seconds: number }
  | { type: 'recall'; fromX: number; fromY: number; x: number; y: number };

/**
 * 커널 프로그램 (data/expedition.json kernel.programs): 다이브에서 손으로 쓰는 능력 하나. Phaser 없음.
 * 피해를 올리지 않고 살아남는 수단만 줌 (힘은 커널 트리의 몫, 프로그램은 새 동사).
 * - pulse: 둘레의 잡몹·정예를 기절시키고 그 예고·위험 지대를 지움 (보스 것은 그대로: 대표기를 지워 그로기를 공짜로 얻지 못하게)
 * - slow: 잠깐 적의 시간이 느리게 흐름 (이동·예고·위험 지대·공격 대기)
 * - recall: 누르면 좌표를 남기고, 시간 안에 다시 누르면 그 자리로 돌아오며 잠깐 무적 (안 돌아오면 좌표가 사라지고 재사용 대기)
 */
export class ProgramRunner {
  private readyAt = 0;
  /** 좌표 귀환: 남긴 자리와 사라지는 시각 */
  anchor: { x: number; y: number; until: number } | null = null;

  constructor(readonly def: ProgramDef) {}

  cooldownLeft(world: World): number {
    return Math.max(0, this.readyAt - world.time);
  }

  /** 지금 누르면 무언가 일어나는지 */
  ready(world: World): boolean {
    return !world.player.dead && !world.isDown() && (this.anchor !== null || world.time >= this.readyAt);
  }

  use(world: World): ProgramEvent | null {
    if (!this.ready(world)) return null;
    const d = this.def;
    const p = world.player;
    if (d.kind === 'recall') {
      if (this.anchor) {
        const ev: ProgramEvent = { type: 'recall', fromX: p.x, fromY: p.y, x: this.anchor.x, y: this.anchor.y };
        world.recallPlayer(this.anchor.x, this.anchor.y, d.invuln ?? 0);
        this.anchor = null;
        this.readyAt = world.time + d.cooldown;
        return ev;
      }
      this.anchor = { x: p.x, y: p.y, until: world.time + (d.window ?? 0) };
      return { type: 'anchor', x: p.x, y: p.y, seconds: d.window ?? 0 };
    }
    this.readyAt = world.time + d.cooldown;
    if (d.kind === 'pulse') return { type: 'pulse', x: p.x, y: p.y, radius: d.radius ?? 0, stunned: world.pulse(d.radius ?? 0, d.seconds ?? 0) };
    world.slowEnemies(d.scale ?? 1, d.seconds ?? 0);
    return { type: 'slow', seconds: d.seconds ?? 0 };
  }

  /** 매 걸음: 쓰지 않은 좌표는 시간이 지나면 사라지고 재사용 대기가 돎 */
  tick(world: World): void {
    if (this.anchor && (world.time > this.anchor.until || world.player.dead)) {
      this.anchor = null;
      this.readyAt = world.time + this.def.cooldown;
    }
  }
}
