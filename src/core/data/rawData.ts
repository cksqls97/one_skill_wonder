// data/ 폴더의 JSON을 묶어서 가져옵니다. 형태 검증은 validate.ts에서 합니다.
import balance from '../../../data/balance.json';
import classDef from '../../../data/class_swordmaster.json';
import grades from '../../../data/grades.json';
import items from '../../../data/items.json';
import scenarios from '../../../data/scenarios.json';
import sets from '../../../data/sets.json';
import skills from '../../../data/skills.json';
import slots from '../../../data/slots.json';
import tags from '../../../data/tags.json';
import ultimates from '../../../data/ultimates.json';
import type { RawGameData } from './types';

export const rawGameData = {
  tags,
  slots,
  skills,
  items,
  sets,
  classDef,
  scenarios,
  balance,
  ultimates,
  grades,
} as unknown as RawGameData;
