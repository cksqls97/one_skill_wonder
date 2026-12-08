// data/expedition.json과 data/ladders.json을 가져옵니다. 형태 검증은 data.ts의 validateExpedition에서 합니다.
import expedition from '../../../data/expedition.json';
import ladders from '../../../data/ladders.json';
import type { ExpeditionFile, LaddersFile } from './data';

export const expeditionFile = expedition as unknown as ExpeditionFile;
export const laddersFile = ladders as unknown as LaddersFile;
