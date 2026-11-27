import { describe, expect, it } from 'vitest';
import { runBalanceChecks } from '../src/core/balance/checks';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';

// 실제 데이터(data/*.json)가 밸런스 규칙을 지키는지 확인합니다.
describe('밸런스 검증 (실제 데이터)', () => {
  const report = runBalanceChecks(loadGameData(rawGameData));
  for (const check of report.checks) {
    it(check.name, () => {
      expect(check.pass, check.detail).toBe(true);
    });
  }
});
