import type { CombatMovementDef } from './config';
import type { PlayerInput, World } from './world';

/**
 * 이동하며 싸우는 플레이어 입력 (data/sandbox.json combatMovement).
 * moveTime초 동안 가장 가까운 적의 옆으로 움직이고(구간마다 방향 반대) pauseTime초 멈춤을 반복합니다.
 * 적과의 거리(몸 사이)가 keepDistance보다 멀면 다가가는 쪽으로, 가까우면 물러나는 쪽으로 turnDeg만큼 꺾습니다.
 * 월드 시각으로만 정해지므로 같은 상황이면 항상 같은 입력입니다 (측정·테스트가 흔들리지 않게).
 */
export function combatMovementInput(world: World, def: CombatMovementDef): PlayerInput {
  const period = def.moveTime + def.pauseTime;
  const segment = Math.floor(world.time / period);
  if (world.time - segment * period >= def.moveTime) return { moveX: 0, moveY: 0 };
  const p = world.player;
  const target = world.nearestEnemy(p.x, p.y);
  if (!target) return { moveX: 0, moveY: 0 };
  const toward = Math.atan2(target.y - p.y, target.x - p.x);
  const side = segment % 2 === 0 ? 1 : -1;
  const gap = Math.hypot(target.x - p.x, target.y - p.y) - target.radius - p.radius;
  const turn = (def.turnDeg * Math.PI) / 180;
  let angle = toward + (side * Math.PI) / 2;
  if (gap > def.keepDistance[1]!) angle -= side * turn;
  else if (gap < def.keepDistance[0]!) angle += side * turn;
  return { moveX: Math.cos(angle), moveY: Math.sin(angle) };
}
