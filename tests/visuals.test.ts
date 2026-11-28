import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { directionOf, manifest, validateVisuals, visualsConfig } from '../src/game/scenes/visuals';
import { sandboxConfig } from '../src/game/sim/config';

describe('화면 설정', () => {
  it('data/visuals.json이 가리키는 스프라이트가 모두 있다', () => {
    const data = loadGameData(rawGameData);
    expect(validateVisuals(visualsConfig, manifest, sandboxConfig, data.raw.classDef.skills)).toEqual([]);
  });

  it('없는 스프라이트를 가리키면 검증에서 걸린다', () => {
    const broken = structuredClone(visualsConfig);
    broken.fx.focus_strike!.sheet = 'fx_missing';
    const errors = validateVisuals(broken, manifest, sandboxConfig, []);
    expect(errors.some((e) => e.includes('fx_missing'))).toBe(true);
  });

  it('방향: 가로가 크면 오른쪽(왼쪽은 뒤집기), 세로면 위/아래', () => {
    expect(directionOf(0)).toEqual({ dir: 'right', flip: false });
    expect(directionOf(Math.PI)).toEqual({ dir: 'right', flip: true });
    expect(directionOf(Math.PI / 2)).toEqual({ dir: 'down', flip: false });
    expect(directionOf(-Math.PI / 2)).toEqual({ dir: 'up', flip: false });
  });
});
