import { describe, expect, it } from 'vitest';
import { DataValidationError, loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { modifierErrors, validateGameData } from '../src/core/data/validate';
import { validateExpedition } from '../src/core/expedition/data';
import { expeditionFile, laddersFile } from '../src/core/expedition/raw';
import { enemyTypes, sandboxConfig } from '../src/game/sim/config';
import { makeFixture } from './fixture';

const ctx = { tags: new Set(['fire']), skills: new Set(['skill_bolt']) };

describe('데이터 검증', () => {
  it('실제 데이터(data/*.json)는 오류가 없다', () => {
    expect(validateGameData(rawGameData)).toEqual([]);
  });

  it('실제 출정 규칙·형태 사다리(data/expedition.json, ladders.json)는 오류가 없다', () => {
    const data = loadGameData(rawGameData);
    expect(validateExpedition(data, expeditionFile, laddersFile, Object.keys(enemyTypes), Object.keys(sandboxConfig.threat.specialAttacks))).toEqual([]);
  });

  it('존재하지 않는 태그, 스킬, 형태 변화 파라미터를 잡아낸다', () => {
    const errors = [
      ...modifierErrors('a', { kind: 'stat', scope: 'tag', target: 'no_such_tag', stat: 'damage', op: 'percent', value: 0.1 }, ctx),
      ...modifierErrors('b', { kind: 'stat', scope: 'skill', target: 'skill_none', stat: 'damage', op: 'percent', value: 0.1 }, ctx),
      ...modifierErrors('c', { kind: 'behavior', scope: 'skill', target: 'skill_bolt', behavior: 'split', params: { count: 2 } }, ctx),
    ].join('\n');
    expect(errors).toContain('no_such_tag');
    expect(errors).toContain('skill_none');
    expect(errors).toContain('split.damageRatio');
  });

  it('허용되지 않는 연산, 음수 속도, 0 이하 배수를 잡아낸다', () => {
    const errors = [
      ...modifierErrors('a', { kind: 'stat', scope: 'global', stat: 'damage', op: 'flat', value: 1 }, ctx),
      ...modifierErrors('b', { kind: 'stat', scope: 'global', stat: 'cooldown', op: 'percent', value: -0.2 }, ctx),
      ...modifierErrors('c', { kind: 'stat', scope: 'global', stat: 'hitCount', op: 'mult', value: 2 }, ctx),
      ...modifierErrors('d', { kind: 'stat', scope: 'global', stat: 'damage', op: 'mult', value: 0 }, ctx),
    ].join('\n');
    expect(errors).toContain('damage에는 flat를 쓸 수 없음');
    expect(errors).toContain('속도 %는 0보다 커야 함');
    expect(errors).toContain('hitCount에는 mult를 쓸 수 없음');
    expect(errors).toContain('배수는 0보다 커야 함');
  });

  it("'$main'(출정의 주력 스킬) 대상은 출정 규칙에서만 허용", () => {
    const m = { kind: 'stat' as const, scope: 'skill' as const, target: '$main', stat: 'damage' as const, op: 'percent' as const, value: 0.1 };
    expect(modifierErrors('a', m, ctx).join()).toContain('$main');
    expect(modifierErrors('a', m, { ...ctx, allowMain: true })).toEqual([]);
  });

  it('클래스 스킬마다 a/b 방향 궁극기가 있어야 함 (형태 사다리 극의)', () => {
    const raw = makeFixture();
    raw.ultimates.ultimates = raw.ultimates.ultimates.filter((u) => u.id !== 'ult_bolt_b');
    expect(validateGameData(raw).join()).toContain('skill_bolt/b 방향의 궁극기가 없음');
  });

  it('형태 사다리: 방향 1단계와 각성 형태(3단계)에는 형태 변화가 있어야 함', () => {
    const data = loadGameData(rawGameData);
    const bad = JSON.parse(JSON.stringify(laddersFile)) as typeof laddersFile;
    bad.ladders[0]!.forms['1'].a = [];
    bad.ladders[0]!.forms['3'] = [];
    const errors = validateExpedition(data, expeditionFile, bad, Object.keys(enemyTypes), Object.keys(sandboxConfig.threat.specialAttacks)).join('\n');
    expect(errors).toContain('forms.1.a: 형태 변화가 없음');
    expect(errors).toContain('forms.3: 형태 변화가 없음');
  });

  it('오류가 있으면 loadGameData가 예외를 던진다', () => {
    const raw = makeFixture();
    raw.classDef.skills.push('skill_missing');
    expect(() => loadGameData(raw)).toThrow(DataValidationError);
  });
});
