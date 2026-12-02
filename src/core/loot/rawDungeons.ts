// data/dungeons.json을 가져옵니다. 형태 검증은 dungeons.ts의 validateDungeons에서 합니다.
import dungeons from '../../../data/dungeons.json';
import type { DungeonsFile } from './dungeons';

export const dungeonsFile = dungeons as unknown as DungeonsFile;
