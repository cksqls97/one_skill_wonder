import type { CombatMovementDef } from './config';
import type { PlayerInput, Telegraph, World } from './world';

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
 * 구르기(dodge 콜백)를 쓰고, 구를 수 없으면 덮인 곳 밖으로 걸어 나가는 입력을 돌려줌. 안전지대(safe)는 빈 원으로 걸어 들어가고,
 * 남은 위험 지대(불길·회전 빔·퍼지는 충격파)는 곧 닿으면 벗어나거나 구름. 피할 것이 없으면 null (평소 입력을 씀)
 */
export function dodgeThreatInput(world: World, dodge: (angle: number) => boolean): PlayerInput | null {
  const p = world.player;
  // 쓰러지면 기상기 (보스 반대쪽으로)
  if (world.isDown()) {
    const boss = world.enemies.find((e) => e.alive && e.kind === 'boss') ?? world.nearestEnemy(p.x, p.y);
    dodge(boss ? Math.atan2(p.y - boss.y, p.x - boss.x) : p.facing);
    return { moveX: 0, moveY: 0 };
  }
  const invuln = world.config.threat.dodge.invuln;
  const soon = invuln * 0.8;
  const coming = world.telegraphs.filter((t) => world.telegraphCovers(t, p.x, p.y)).sort((a, b) => a.at - b.at);
  const next = coming[0];
  // 퍼지는 충격파는 닿기 바로 전에만 (구르기 무적 동안 통과), 나머지는 곧 닿을 때
  const hazard = world.hazards.find((h) => world.hazardCovers(h, p.x, p.y, h.attack.expand ? soon * 0.4 : soon));
  if (!next && !hazard) return null;
  const walk = (angle: number) => ({ moveX: Math.cos(angle), moveY: Math.sin(angle) });
  if (next && (!hazard || next.at - world.time < 0.6)) {
    const left = next.at - world.time;
    if (next.attack.shape === 'safe') {
      // 가장 가까운 빈 원으로
      const hole = [...(next.holes ?? [])].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (!hole) return null;
      const angle = Math.atan2(hole.y - p.y, hole.x - p.x);
      if (left <= soon && dodge(angle)) return { moveX: 0, moveY: 0 };
      return walk(angle);
    }
    const angle = safestAngle(world, escapeAngle(world, next, p.x, p.y), left <= soon ? world.config.threat.dodge.distance : SAFE_PROBE);
    if (left <= soon && dodge(angle)) return { moveX: 0, moveY: 0 };
    return walk(angle);
  }
  const h = hazard!;
  // 퍼지는 충격파는 중심 쪽으로 굴러 고리를 통과 (바깥으로 구르면 같이 밀려 계속 덮임)
  const angle = h.attack.expand ? Math.atan2(h.y - p.y, h.x - p.x) : safestAngle(world, escapeAngle(world, h, p.x, p.y, h.radius, h.inner), SAFE_PROBE);
  // 커지거나 도는 위험 지대는 닿기 직전에 구르기로 넘김, 머무는 지대(불길·지뢰)는 걸어서 나감
  if ((h.attack.expand || h.attack.rotateDeg) && !world.hazardCovers(h, p.x, p.y) && dodge(angle)) return { moveX: 0, moveY: 0 };
  return walk(angle);
}

/** 피할 방향을 고를 때 걸어서 살펴보는 거리(px)와 살펴볼 예고의 시간(초) */
const SAFE_PROBE = 50;
const SAFE_HORIZON = 1.2;

/**
 * 가장 안전한 방향: 먼저 고른 방향(preferred)과 8방향 중, distance만큼 간 자리를 덮는 예고(곧 판정)·위험 지대가 가장 적은 쪽.
 * 같으면 preferred (일제 포격 줄을 따라 다음 포격으로 걸어 들어가지 않게)
 */
function safestAngle(world: World, preferred: number, distance: number): number {
  const p = world.player;
  const danger = (angle: number) => {
    const x = p.x + Math.cos(angle) * distance;
    const y = p.y + Math.sin(angle) * distance;
    const ar = world.config.arena;
    if (x < 0 || y < 0 || x > ar.width || y > ar.height) return 99;
    return world.telegraphs.filter((t) => t.at - world.time < SAFE_HORIZON && world.telegraphCovers(t, x, y)).length + world.hazards.filter((h) => world.hazardCovers(h, x, y, 0.2)).length;
  };
  let best = preferred;
  let bestDanger = danger(preferred);
  for (let i = 0; i < 8 && bestDanger > 0; i++) {
    const a = preferred + (i * Math.PI) / 4;
    const d = danger(a);
    if (d < bestDanger) {
      best = a;
      bestDanger = d;
    }
  }
  return best;
}

/** 덮인 곳에서 가장 빨리 나가는 방향: 원은 중심 반대, 고리는 안팎 중 가까운 쪽, 부채꼴·직선은 지금 서 있는 쪽 옆 */
function escapeAngle(world: World, t: { attack: Telegraph['attack']; x: number; y: number; angle: number; scale: number }, x: number, y: number, radius?: number, inner?: number): number {
  const a = t.attack;
  const dx = x - t.x;
  const dy = y - t.y;
  const d = Math.hypot(dx, dy);
  const out = d > 0.001 ? Math.atan2(dy, dx) : t.angle + Math.PI / 2;
  if (a.shape === 'circle') return out;
  if (a.shape === 'ring') {
    const r = radius ?? (a.radius ?? 0) * t.scale;
    const ri = inner ?? (a.inner ?? 0) * t.scale;
    return d - ri < r - d && ri > world.player.radius * 2 ? out + Math.PI : out;
  }
  // 직선·부채꼴: 공격 방향의 옆, 이미 치우친 쪽으로
  const side = -dx * Math.sin(t.angle) + dy * Math.cos(t.angle);
  return t.angle + (side >= 0 ? Math.PI / 2 : -Math.PI / 2);
}

/**
 * 자동 플레이(테스트·화면의 T+V)가 이번 프레임에 스킬을 참을지: 피하는 중이면 참고, 돌진 세팅(dashBuild)은 둘레에 위험 지대가 있거나
 * 곧 떨어질 예고가 보스·보스로 가는 길을 덮으면 참음 (돌진 뒤 위험 속에 서 있지 않게, 조심하는 플레이어 흉내)
 */
export function holdAutoCast(world: World, evading: boolean, dashBuild: boolean): boolean {
  if (evading) return true;
  if (!dashBuild) return false;
  const p = world.player;
  const boss = world.enemies.find((e) => e.alive && e.kind === 'boss');
  if (!boss) return false;
  // 바닥 위험 지대는 돌진 이동 중에는 맞지 않지만, 도는 위험 지대(회전 빔·화염 방사)가 곧 보스 곁(돌진해 내려 설 자리)을 쓸면 참음
  // 내려 설 자리: 보스 너머 (보스 중심은 보스에서 뻗는 부채꼴·빔이 늘 덮으므로 보지 않음)
  const away = Math.atan2(boss.y - p.y, boss.x - p.x);
  const landing = { x: boss.x + Math.cos(away) * (boss.radius + DASH_LANDING_GAP), y: boss.y + Math.sin(away) * (boss.radius + DASH_LANDING_GAP) };
  if (world.hazards.some((h) => h.attack.rotateDeg && (world.hazardCovers(h, landing.x, landing.y, DASH_SWEEP_LOOKAHEAD)))) return true;
  return world.telegraphs.some((t) => t.at - world.time < DASH_TELEGRAPH_WINDOW && (world.telegraphCovers(t, boss.x, boss.y) || world.telegraphCovers(t, (boss.x + p.x) / 2, (boss.y + p.y) / 2)));
}

/** 돌진 세팅이 도는 위험 지대를 내다보는 시간(초)과 참는 곧 떨어질 예고의 시간(초) */
const DASH_SWEEP_LOOKAHEAD = 0.5;
/** 돌진이 보스 몸 가장자리를 지나 내려 서는 거리(px, skills.json runtime.passBeyond와 비슷하게) */
const DASH_LANDING_GAP = 20;
const DASH_TELEGRAPH_WINDOW = 0.8;
