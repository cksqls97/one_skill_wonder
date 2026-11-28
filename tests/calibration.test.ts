import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { runCalibration } from '../src/game/sim/calibrate';
import { sandboxConfig } from '../src/game/sim/config';

/**
 * 이론 가정값(다수 대상에서 맞는 적 수 등)이 샌드박스 실측과 맞는지 확인합니다.
 * 샌드박스 배치(data/sandbox.json)나 실제 동작이 바뀌어 어긋나면 여기서 걸립니다.
 * 기준: data/calibration.json
 */
describe('이론 가정값 보정 (샌드박스 실측)', () => {
  const results = runCalibration(loadGameData(rawGameData), sandboxConfig);
  for (const r of results) {
    it(r.entry.name, () => {
      expect(r.samples, '측정 표본이 없음').toBeGreaterThan(0);
      expect(r.pass, `실측 ${r.measured.toFixed(2)} / 데이터 ${r.current}`).toBe(true);
    });
  }
}, 120000);
