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

/**
 * 예고를 보고 피하는 플레이어 흉내 (적의 위협 측정·테스트, 화면의 자동 이동). 판정 직전(구르기 무적 안)에 지금 자리를 덮는 예고가 있으면
 * 구르기(dodge 콜백)를 쓰고, 구를 수 없으면 덮인 곳 밖으로 걸어 나가는 입력을 돌려줌. 피할 것이 없으면 null (평소 입력을 씀)
 */
export function dodgeThreatInput(world: World, dodge: (angle: number) => boolean): PlayerInput | null {
  const p = world.player;
  const invuln = world.config.threat.dodge.invuln;
  const coming = world.telegraphs.filter((t) => world.telegraphCovers(t, p.x, p.y)).sort((a, b) => a.at - b.at);
  const next = coming[0];
  if (!next) return null;
  // 피할 방향: 원·고리는 중심에서 멀어지는 쪽, 부채꼴·직선은 공격 방향의 옆
  const away = next.attack.shape === 'circle' || next.attack.shape === 'ring' ? Math.atan2(p.y - next.y, p.x - next.x) : next.angle + Math.PI / 2;
  const angle = Number.isFinite(away) && (p.x !== next.x || p.y !== next.y) ? away : next.angle + Math.PI / 2;
  if (next.at - world.time <= invuln * 0.8 && dodge(angle)) return { moveX: 0, moveY: 0 };
  return { moveX: Math.cos(angle), moveY: Math.sin(angle) };
}
