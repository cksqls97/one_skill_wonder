import raw from '../../../data/sandbox.json';

/**
 * 전투 샌드박스 설정 (data/sandbox.json).
 * sim 폴더는 Phaser를 import하지 않습니다. 화면 그리기는 scenes에서만 합니다.
 */

/** 예상 던전 배치를 흉내 내는 적 무리 */
export interface EnemyGroup {
  name: string;
  count: number;
  hp: number;
  radius: number;
  /** 플레이어와 이 거리까지 다가와 멈춤 (근접은 가깝게, 원거리는 멀리) */
  stopDistance: number;
  /** 화면에서 쓸 적 종류 (data/visuals.json의 enemies.sprites 키) */
  sprite: string;
}

export interface SandboxMode {
  id: string;
  name: string;
  /** core 전투력 계산의 상황 ID (이론 DPS 비교용) */
  scenario: string;
  groups: EnemyGroup[];
}

export interface SandboxConfig {
  arena: { width: number; height: number };
  player: { radius: number; speed: number };
  enemy: {
    /** 플레이어가 멈춰 있을 때 다가오는 속도 */
    baseSpeed: number;
    /** 플레이어가 이동 중이면 이 배율만큼 빨라져서 따라붙음 */
    catchUpMultiplier: number;
    /** 적끼리 겹치지 않게 유지하는 거리 */
    separation: number;
    /** 원하는 거리 × 이 비율보다 가까우면 물러남 (0~1) */
    keepDistanceBand: number;
  };
  /** 키 이름은 Phaser 키 코드 이름 (UP, Q, ONE 등) */
  controls: {
    move: { up: string; down: string; left: string; right: string };
    /** facing: 캐릭터가 바라보는 방향(마지막 이동 방향)으로 조준, pointer: 마우스 위치로 조준 */
    aimMode: 'facing' | 'pointer';
    /** 스킬 슬롯 키 (HUD에 빈 슬롯도 표시) */
    slotKeys: string[];
    /** 스킬 ID → 슬롯 키 */
    skillKeys: Record<string, string>;
    autoRotation: string;
    toggleEnemyMovement: string;
    resetMeter: string;
    /** modes 순서대로 대응 */
    modeKeys: string[];
  };
  modes: SandboxMode[];
  spawnDistance: number;
  crowdSpread: number;
  respawnDelay: number;
  dpsWindow: number;
  effects: {
    splitSpreadDeg: number;
    zoneRadius: number;
    novaRadius: number;
    cloneSpinInterval: number;
    echoDelay: number;
    markDelay: number;
    /** 집속: 추가 적중 사이 간격(초) */
    focusHitInterval: number;
    /** 회귀 잔상: 갈래가 끝난 뒤 되돌아오기 시작하는 시간(초). 집속 추가 적중이 끝난 뒤여야 함 */
    returnDelay: number;
    /** 이중 일섬, 집중 천공: 마지막 타격 뒤 추가 일격까지(초) */
    followUpDelay: number;
    /** 정지 난무, 피니시 폭쇄: 마지막 타격 뒤 반복 시작까지(초). followUpDelay보다 길어야 추가 일격까지 반복함 */
    repeatDelay: number;
    /** 정지 난무: 잔상 베기 사이 간격(초) */
    flurryInterval: number;
    /** 공간 균열: 퍼진 뒤 터지기까지(초) */
    riftDelay: number;
    /** 관통: 꿰뚫는 선의 폭(px) */
    pierceWidth: number;
    /** 추적 돌진: 왕복 사이 간격(초) */
    pursuitInterval: number;
    /** 병진 분신: 돌진이 끝난 뒤 분신이 베기까지(초). 추적 돌진 왕복이 모두 끝난 뒤여야 함 */
    parallelDelay: number;
    /** 병진 분신: 본체 경로에서 옆으로 떨어진 거리(px) */
    parallelOffset: number;
    /** 부유검: 비검이 도는 속도(라디안/초, 그리기용) */
    orbitSpin: number;
    /** 타격 연출 기본 표시 시간(초, 그리기용) */
    flashTime: number;
  };
  colors: Record<string, string>;
}

export function validateSandboxConfig(c: SandboxConfig): string[] {
  const errors: string[] = [];
  const positive = (path: string, v: unknown) => {
    if (!(typeof v === 'number' && v > 0)) errors.push(`sandbox.${path}는 0보다 큰 숫자여야 함`);
  };
  positive('arena.width', c.arena?.width);
  positive('arena.height', c.arena?.height);
  positive('player.radius', c.player?.radius);
  positive('player.speed', c.player?.speed);
  for (const k of ['baseSpeed', 'catchUpMultiplier', 'separation', 'keepDistanceBand'] as const) positive(`enemy.${k}`, c.enemy?.[k]);
  for (const k of Object.keys(c.effects ?? {}) as (keyof SandboxConfig['effects'])[]) positive(`effects.${k}`, c.effects[k]);
  positive('spawnDistance', c.spawnDistance);
  positive('respawnDelay', c.respawnDelay);
  positive('dpsWindow', c.dpsWindow);
  const ctl = c.controls;
  if (ctl.aimMode !== 'facing' && ctl.aimMode !== 'pointer') errors.push('sandbox.controls.aimMode는 facing 또는 pointer');
  for (const [skillId, key] of Object.entries(ctl.skillKeys ?? {})) {
    if (!ctl.slotKeys.includes(key)) errors.push(`sandbox.controls.skillKeys.${skillId}: 슬롯 키(${ctl.slotKeys.join(', ')})가 아닌 ${key}`);
  }
  const bound = Object.values(ctl.skillKeys ?? {});
  if (new Set(bound).size !== bound.length) errors.push('sandbox.controls.skillKeys: 같은 키에 스킬이 둘 이상 묶여 있음');
  // 이동, 스킬 슬롯, 기타 키가 서로 겹치지 않아야 함
  const all = [...Object.values(ctl.move ?? {}), ...ctl.slotKeys, ctl.autoRotation, ctl.toggleEnemyMovement, ctl.resetMeter, ...ctl.modeKeys];
  const dup = all.filter((k, i) => all.indexOf(k) !== i);
  if (dup.length > 0) errors.push(`sandbox.controls: 키가 겹침 (${[...new Set(dup)].join(', ')})`);
  if (!c.modes?.length) errors.push('sandbox.modes가 비어 있음');
  for (const m of c.modes ?? []) {
    if (!m.groups?.length) errors.push(`sandbox.modes.${m.id}.groups가 비어 있음`);
    for (const g of m.groups ?? []) {
      for (const k of ['count', 'hp', 'radius', 'stopDistance'] as const) positive(`modes.${m.id}.${g.name}.${k}`, g[k]);
      if (typeof g.sprite !== 'string' || !g.sprite) errors.push(`sandbox.modes.${m.id}.${g.name}.sprite가 없음`);
    }
  }
  return errors;
}

export const sandboxConfig = raw as SandboxConfig;

/** "#rrggbb" → 0xrrggbb */
export function colorOf(config: SandboxConfig, key: string): number {
  const hex = config.colors[key] ?? config.colors.base ?? '#ffffff';
  return parseInt(hex.slice(1), 16);
}
