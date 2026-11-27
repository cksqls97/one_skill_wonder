import type {
  BuildDef,
  ItemDef,
  Loadout,
  RawGameData,
  SetDef,
  SkillDef,
  SlotDef,
  SlotGroupDef,
  TagDef,
} from './types';
import { validateGameData } from './validate';

/** 검증을 마친, 조회하기 쉬운 형태의 게임 데이터 */
export interface GameData {
  raw: RawGameData;
  tags: Map<string, TagDef>;
  groups: Map<string, SlotGroupDef>;
  slots: SlotDef[];
  skills: Map<string, SkillDef>;
  items: Map<string, ItemDef>;
  sets: Map<string, SetDef>;
}

export class DataValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(`데이터 검증 실패 (${errors.length}건):\n- ${errors.join('\n- ')}`);
  }
}

export function loadGameData(raw: RawGameData): GameData {
  const errors = validateGameData(raw);
  if (errors.length > 0) throw new DataValidationError(errors);
  return {
    raw,
    tags: new Map(raw.tags.map((t) => [t.id, t])),
    groups: new Map(raw.slots.groups.map((g) => [g.id, g])),
    slots: raw.slots.slots,
    skills: new Map(raw.skills.map((s) => [s.id, s])),
    items: new Map(raw.items.map((i) => [i.id, i])),
    sets: new Map(raw.sets.map((s) => [s.id, s])),
  };
}

/** 빈 장비 상태 (모든 부위 비어 있음) */
export function emptyLoadout(data: Pick<GameData, 'slots'>): Loadout {
  return Object.fromEntries(data.slots.map((s) => [s.id, null]));
}

/** extends를 따라가 빌드의 최종 장비 상태를 만듭니다. */
export function resolveBuild(data: GameData, buildId: string): Loadout {
  const builds = new Map<string, BuildDef>(data.raw.balance.builds.map((b) => [b.id, b]));
  const chain: BuildDef[] = [];
  let current = builds.get(buildId);
  if (!current) throw new Error(`알 수 없는 빌드: ${buildId}`);
  while (current) {
    if (chain.includes(current)) throw new Error(`빌드 extends 순환: ${buildId}`);
    chain.unshift(current);
    current = current.extends ? builds.get(current.extends) : undefined;
  }
  const loadout = emptyLoadout(data);
  for (const b of chain) Object.assign(loadout, b.loadout);
  return loadout;
}
