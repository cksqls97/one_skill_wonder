import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { emptyLoadout, loadGameData, resolveBuild } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { directionOf, formatDamage, fxFor, manifest, skillIcon, validateVisuals, visualsConfig } from '../src/game/scenes/visuals';
import { sandboxConfig } from '../src/game/sim/config';
import { ultimateFxKeys, ultimatePatternFxKeys } from '../src/game/sim/ultimate';
import { SkillController } from '../src/game/sim/controller';
import { World } from '../src/game/sim/world';

describe('화면 설정', () => {
  it('data/visuals.json이 가리키는 스프라이트가 모두 있다', () => {
    const data = loadGameData(rawGameData);
    const ultimateFx = [data.raw.ultimates.base, ...data.raw.ultimates.ultimates].flatMap((u) => [u.fx, u.finishFx, ...Object.values(ultimateFxKeys(u)), ...ultimatePatternFxKeys(u)]);
    const ultimateIds = [data.raw.ultimates.base, ...data.raw.ultimates.ultimates].map((u) => u.id);
    expect(validateVisuals(visualsConfig, manifest, sandboxConfig, data.raw.classDef.skills, ultimateFx, ultimateIds)).toEqual([]);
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

  it('대각선 시트가 있으면 8방향 (왼쪽 대각선은 뒤집기), 없으면 4방향으로 대체', () => {
    const all = () => true;
    expect(directionOf(Math.PI / 4, all)).toEqual({ dir: 'down_right', flip: false });
    expect(directionOf((3 * Math.PI) / 4, all)).toEqual({ dir: 'down_right', flip: true });
    expect(directionOf(-Math.PI / 4, all)).toEqual({ dir: 'up_right', flip: false });
    expect(directionOf((-3 * Math.PI) / 4, all)).toEqual({ dir: 'up_right', flip: true });
    expect(directionOf(0.1, all)).toEqual({ dir: 'right', flip: false });
    // 대각선 시트가 없으면 예전처럼 4방향
    expect(directionOf(Math.PI / 4 + 0.05)).toEqual({ dir: 'down', flip: false });
  });
});

describe('스킬 아이콘 기본/a/b', () => {
  it('장착한 무기가 그 스킬의 a/b 방향이면 그 아이콘, 다른 스킬 무기이거나 무기가 없으면 기본 아이콘', () => {
    const set = visualsConfig.icons.skill_whirlwind!;
    expect(skillIcon(visualsConfig, 'skill_whirlwind')).toBe(set.base);
    expect(skillIcon(visualsConfig, 'skill_whirlwind', { skillId: 'skill_whirlwind', dir: 'a' })).toBe(set.a);
    expect(skillIcon(visualsConfig, 'skill_whirlwind', { skillId: 'skill_whirlwind', dir: 'b' })).toBe(set.b);
    expect(skillIcon(visualsConfig, 'skill_whirlwind', { skillId: 'skill_iaido', dir: 'a' })).toBe(set.base);
  });

  it('스킬 7개 모두 기본/a/b 아이콘이 있고 궁극기 14종 모두 아이콘이 있다', () => {
    const data = loadGameData(rawGameData);
    for (const id of data.raw.classDef.skills) {
      const set = visualsConfig.icons[id]!;
      expect([set.base, set.a, set.b].every(Boolean), id).toBe(true);
    }
    for (const u of data.raw.ultimates.ultimates) expect(visualsConfig.ultimateIcons[u.id], u.id).toBeTruthy();
  });
});

describe('세팅별 변형 이펙트', () => {
  it('스킬 7개 모두 a/b 세팅에서 주 이펙트 그림이 기본과 다르고, a와 b도 서로 다르다', () => {
    const data = loadGameData(rawGameData);
    for (const skillId of data.raw.classDef.skills) {
      const a = visualsConfig.variants[skillId]?.a ?? {};
      const b = visualsConfig.variants[skillId]?.b ?? {};
      const shared = Object.keys(a).filter((k) => k in b);
      expect(shared.length, skillId).toBeGreaterThan(0);
      for (const key of shared) {
        const base = visualsConfig.fx[key]!.sheet;
        const sa = fxFor(visualsConfig, key, { skillId, dir: 'a' })!.sheet;
        const sb = fxFor(visualsConfig, key, { skillId, dir: 'b' })!.sheet;
        expect(new Set([base, sa, sb]).size, `${skillId} ${key}`).toBe(3);
      }
    }
  });

  it('다른 스킬의 무기를 끼면 바뀌지 않는다', () => {
    expect(fxFor(visualsConfig, 'skill_sword_wave', { skillId: 'skill_whirlwind', dir: 'a' })!.sheet).toBe(visualsConfig.fx.skill_sword_wave!.sheet);
    expect(fxFor(visualsConfig, 'skill_sword_wave')!.sheet).toBe(visualsConfig.fx.skill_sword_wave!.sheet);
  });
});

describe('실제 플레이 연출', () => {
  it('모든 빌드로 싸울 때(궁극기 포함) 그려지는 연출은 모두 이펙트 그림이 있다 (그림 없이 도형으로 그려지는 것 없음)', () => {
    const data = loadGameData(rawGameData);
    const missing = new Set<string>();
    const builds: (string | null)[] = [null, ...data.raw.balance.builds.map((b) => b.id)];
    for (const build of builds) {
      for (const mode of ['single', 'crowd']) {
        const world = new World(sandboxConfig, mode);
        const c = new SkillController(data);
        c.setEvaluation(evaluate(data, build ? resolveBuild(data, build) : emptyLoadout(data)));
        const dt = 1 / 30;
        for (let t = 0; t < 12; t += dt) {
          c.autoCast(world);
          if (Math.abs(t - 3) < dt / 2) c.tryUltimate(world, 0);
          world.update(dt, { moveX: 0, moveY: 0 });
          world.drainDamageEvents();
          for (const e of world.effects)
            for (const v of e.visuals(world)) {
              // ghost: 도형이 아니라 캐릭터 분신 그림으로 그림 (DungeonScene drawPhantom)
              if (v.ghost) continue;
              if (v.key && (visualsConfig.fx[v.key] || visualsConfig.hidden.includes(v.key))) continue;
              missing.add(`${v.key ?? '(키 없음)'} ${v.shape} (${build ?? '장비 없음'})`);
            }
        }
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('피해 숫자 단위', () => {
  it('full은 쉼표 숫자 전체, short는 K·M·B·T 유효숫자 3자리', () => {
    expect(formatDamage(4148172.4, 'full')).toBe('4,148,172');
    expect(formatDamage(999, 'short')).toBe('999');
    expect(formatDamage(1234, 'short')).toBe('1.23K');
    expect(formatDamage(12345, 'short')).toBe('12.3K');
    expect(formatDamage(123456, 'short')).toBe('123K');
    expect(formatDamage(4148172, 'short')).toBe('4.15M');
    expect(formatDamage(2.5e9, 'short')).toBe('2.50B');
    expect(formatDamage(3.1e12, 'short')).toBe('3.10T');
  });
  it('반올림으로 1000이 되면 다음 단위', () => {
    expect(formatDamage(999_950, 'short')).toBe('1.00M');
    expect(formatDamage(999_499, 'short')).toBe('999K');
  });
});
