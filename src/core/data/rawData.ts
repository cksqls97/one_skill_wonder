// data/ 폴더의 JSON을 묶어서 가져옵니다. 형태 검증은 validate.ts에서 합니다.
// 출정 규칙(expedition.json)·형태 사다리(ladders.json)는 core/expedition/raw.ts.
import classDef from '../../../data/class_swordmaster.json';
import scenarios from '../../../data/scenarios.json';
import skills from '../../../data/skills.json';
import tags from '../../../data/tags.json';
import ultimates from '../../../data/ultimates.json';
import type { RawGameData } from './types';

export const rawGameData = {
  tags,
  skills,
  classDef,
  scenarios,
  ultimates,
} as unknown as RawGameData;
