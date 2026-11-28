import type { Evaluation } from '../../core/combat/evaluate';
import type { GameData } from '../../core/data/gameData';
import type { SkillDef } from '../../core/data/types';
import type { SkillResult } from '../../core/modifiers/pipeline';
import { executeCast } from './cast';
import type { World } from './world';

/**
 * 플레이어의 스킬 사용 상태 (쿨타임, 시전 중 잠금).
 * 최종 수치는 장비가 바뀔 때 setEvaluation으로만 받고, 매 프레임 계산하지 않습니다.
 */
export class SkillController {
  private skills = new Map<string, { def: SkillDef; result: SkillResult }>();
  private attack = 0;
  private cooldownUntil = new Map<string, number>();
  private castLockUntil = 0;
  /** 기준 상황별 최적 로테이션 우선순위 (효율 높은 순, 실제로 쓰는 스킬만) */
  private priorities = new Map<string, string[]>();
  evaluation: Evaluation | null = null;

  constructor(private readonly data: GameData) {}

  setEvaluation(ev: Evaluation): void {
    this.evaluation = ev;
    this.attack = ev.character.attack;
    this.skills = new Map(ev.skills.map((s) => [s.skillId, { def: this.data.skills.get(s.skillId)!, result: s }]));
    this.priorities = new Map(
      ev.scenarios.map((sc) => [sc.scenario.id, sc.rotation.usage.filter((u) => u.castsPerSecond > 0).map((u) => u.skillId)]),
    );
  }

  skillIds(): string[] {
    return [...this.skills.keys()];
  }

  cooldownLeft(world: World, skillId: string): number {
    return Math.max(0, (this.cooldownUntil.get(skillId) ?? 0) - world.time);
  }

  isCasting(world: World): boolean {
    return world.time < this.castLockUntil;
  }

  canCast(world: World, skillId: string): boolean {
    return this.skills.has(skillId) && !this.isCasting(world) && this.cooldownLeft(world, skillId) <= 0;
  }

  tryCast(world: World, skillId: string, aimAngle: number): boolean {
    if (!this.canCast(world, skillId)) return false;
    const s = this.skills.get(skillId)!;
    // 쿨타임은 시전 시작부터 (core 로테이션 계산과 같은 기준)
    this.castLockUntil = world.time + s.result.stats.castTime;
    this.cooldownUntil.set(skillId, world.time + s.result.stats.cooldown);
    executeCast(world, s.def, s.result, this.attack, world.player, aimAngle);
    return true;
  }

  /** 자동 로테이션: 그 상황의 최적 우선순위대로 준비된 스킬을 가장 가까운 적에게 사용 */
  autoCast(world: World): void {
    const target = world.nearestEnemy(world.player.x, world.player.y);
    if (!target) return;
    const aim = Math.atan2(target.y - world.player.y, target.x - world.player.x);
    for (const id of this.priorities.get(world.mode.scenario) ?? []) {
      if (this.tryCast(world, id, aim)) return;
    }
  }

  /** 지금 모드에 해당하는 이론 전투력 (core 계산) */
  theoreticalDps(world: World): number | undefined {
    return this.evaluation?.scenarios.find((s) => s.scenario.id === world.mode.scenario)?.rotation.dps;
  }
}
