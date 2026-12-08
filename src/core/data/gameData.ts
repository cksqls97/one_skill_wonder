import type { RawGameData, SkillDef, TagDef } from './types';
import { validateGameData } from './validate';

/** 검증을 마친, 조회하기 쉬운 형태의 게임 데이터 (스킬·태그·클래스·상황·궁극기). 출정 규칙은 core/expedition */
export interface GameData {
  raw: RawGameData;
  tags: Map<string, TagDef>;
  skills: Map<string, SkillDef>;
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
    skills: new Map(raw.skills.map((s) => [s.id, s])),
  };
}
