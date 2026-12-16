import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/core/combat/evaluate';
import { loadGameData } from '../src/core/data/gameData';
import { expeditionFile, laddersFile } from '../src/core/expedition/raw';
import { expeditionModifiers, setupState, setupTree, type Dir } from '../src/core/expedition/state';
import { rawGameData } from '../src/core/data/rawData';
import { directionOf, formatDamage, fxFor, manifest, skillIcon, validateVisuals, visualsConfig } from '../src/game/scenes/visuals';
import { sandboxConfig } from '../src/game/sim/config';
import { contentBox, fitPlacement, shapeBox } from '../src/game/scenes/fxFit';
import { evolutionColor, recolorPixels } from '../src/game/evolutionTint';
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
    // 세팅: 기본 상태 + 스킬 7개 × 방향 a/b × 형태 단계 1~3 (각인 포함, 그 방향 극의 궁극기)
    const setups: ({ skillId: string; dir: Dir; step: number } | null)[] = [null];
    for (const skillId of data.raw.classDef.skills) for (const dir of ['a', 'b'] as const) for (const step of [1, 3]) setups.push({ skillId, dir, step });
    for (const setup of setups) {
      const build = setup ? `${setup.skillId} ${setup.dir} 형태 ${setup.step}` : null;
      for (const mode of ['single', 'crowd']) {
        const world = new World(sandboxConfig, mode);
        const c = new SkillController(data);
        const spec = setup ? { ...setup, engrave: true } : null;
        c.setEvaluation(
          spec
            ? evaluate(data, expeditionModifiers(expeditionFile, laddersFile, setupState(expeditionFile, spec), setupTree(expeditionFile, spec)), { mainSkillId: spec.skillId, dir: spec.dir, ultimate: 'direction' })
            : evaluate(data, [], { ultimate: 'base' }),
        );
        const dt = 1 / 30;
        for (let t = 0; t < 12; t += dt) {
          c.autoCast(world);
          if (Math.abs(t - 3) < dt / 2) c.tryUltimate(world, 0);
          world.update(dt, { moveX: 0, moveY: 0 });
          world.drainDamageEvents();
          for (const e of world.effects)
            for (const v of e.visuals(world)) {
              // ghost: 도형이 아니라 캐릭터 분신 그림으로 그림 (ExpeditionScene drawPhantom)
              if (v.ghost) continue;
              if (v.key && (visualsConfig.fx[v.key] || visualsConfig.hidden.includes(v.key))) continue;
              missing.add(`${v.key ?? '(키 없음)'} ${v.shape} (${build ?? '기본 상태'})`);
            }
        }
      }
    }
    expect([...missing]).toEqual([]);
  }, 30000);
});

describe('피해 숫자 단위', () => {
  it('standard는 K·M·B·T 유효숫자 3자리', () => {
    expect(formatDamage(999, 'standard')).toBe('999');
    expect(formatDamage(1234, 'standard')).toBe('1.23K');
    expect(formatDamage(12345, 'standard')).toBe('12.3K');
    expect(formatDamage(123456, 'standard')).toBe('123K');
    expect(formatDamage(4148172, 'standard')).toBe('4.15M');
    expect(formatDamage(2.5e9, 'standard')).toBe('2.50B');
    expect(formatDamage(3.1e12, 'standard')).toBe('3.10T');
  });
  it('T 다음은 Qa·Qi·Sx·Sp·Oc·No·Dc, 그 위는 과학 표기 (2026-12-16: 깊은 다이브에서 486641417T처럼 길어졌음)', () => {
    expect(formatDamage(4.86641417e20, 'standard')).toBe('487Qi');
    expect(formatDamage(1.5e15, 'standard')).toBe('1.50Qa');
    expect(formatDamage(2.34e34, 'standard')).toBe('23.4Dc');
    expect(formatDamage(9.99e35, 'standard')).toBe('999Dc');
    expect(formatDamage(1.234e36, 'standard')).toBe('1.23e36');
    expect(formatDamage(5e80, 'standard')).toBe('5.00e80');
  });
  it('scientific·engineering (2026-12-16 옵션): 100만 아래는 쉼표 숫자, 그 위는 지수 (engineering은 지수가 3의 배수)', () => {
    expect(formatDamage(999, 'scientific')).toBe('999');
    expect(formatDamage(123456, 'scientific')).toBe('123,456');
    expect(formatDamage(123456, 'engineering')).toBe('123,456');
    expect(formatDamage(4148172, 'scientific')).toBe('4.15e6');
    expect(formatDamage(4148172, 'engineering')).toBe('4.15e6');
    expect(formatDamage(4.86641417e20, 'scientific')).toBe('4.87e20');
    expect(formatDamage(4.86641417e20, 'engineering')).toBe('487e18');
    expect(formatDamage(2.5e10, 'engineering')).toBe('25.0e9');
    // 반올림으로 자릿수가 넘어가면 지수를 올림
    expect(formatDamage(9.999e6, 'scientific')).toBe('1.00e7');
    expect(formatDamage(999.96e9, 'engineering')).toBe('1.00e12');
  });
  it('반올림으로 1000이 되면 다음 단위', () => {
    expect(formatDamage(999_950, 'standard')).toBe('1.00M');
    expect(formatDamage(999_499, 'standard')).toBe('999K');
  });
});

describe('적 공격 그림을 예고 범위에 맞추기 (2026-12-08)', () => {
  // 64×32 칸 2개짜리 시트: 칸마다 가운데 아래쪽에 가로 40 × 세로 8 막대
  const W = 128;
  const H = 32;
  const data = new Uint8Array(W * H * 4);
  for (let f = 0; f < 2; f++) for (let y = 18; y < 26; y++) for (let x = 12; x < 52; x++) data[(y * W + f * 64 + x) * 4 + 3] = 255;

  it('보이는 영역 = 불투명 픽셀 상자 (모든 칸 합)', () => {
    expect(contentBox(data, W, 64, 32, 2)).toEqual({ x0: 12, x1: 52, y0: 18, y1: 26 });
  });

  it('직선: 보이는 막대가 예고 직사각형(길이 × 폭)과 정확히 겹침 (예전에는 두께가 길이에 비례)', () => {
    const box = contentBox(data, W, 64, 32, 2)!;
    const pl = fitPlacement(box, 64, 32, shapeBox({ shape: 'line', length: 700, width: 22, centered: false }));
    expect(pl.scaleX * (box.x1 - box.x0)).toBeCloseTo(700);
    expect(pl.scaleY * (box.y1 - box.y0)).toBeCloseTo(22);
    // 막대 왼쪽 끝 = 예고 시작점, 막대 세로 가운데 = 예고 가운데 줄
    expect(pl.along + (box.x0 - 32) * pl.scaleX).toBeCloseTo(0);
    expect(pl.across + ((box.y0 + box.y1) / 2 - 16) * pl.scaleY).toBeCloseTo(0);
  });

  it('원·부채꼴: 바깥 상자', () => {
    expect(shapeBox({ shape: 'circle', radius: 220 })).toEqual({ along0: -220, along1: 220, across0: -220, across1: 220 });
    const narrow = shapeBox({ shape: 'cone', radius: 100, spread: Math.PI / 3 });
    expect(narrow.along0).toBe(0);
    expect(narrow.across1).toBeCloseTo(50);
    const wide = shapeBox({ shape: 'cone', radius: 100, spread: (300 * Math.PI) / 180 });
    expect(wide.along0).toBeCloseTo(-86.6, 1);
    expect(wide.across1).toBe(100);
  });
});

describe('진화 단계 색 (2026-12-08)', () => {
  it('단계 0은 색 없음, 1~4단계는 steps, 그 뒤 변이는 mutation', () => {
    const ec = visualsConfig.evolutionColors;
    expect(evolutionColor(0)).toBeNull();
    for (let s = 1; s <= ec.steps.length; s++) expect(evolutionColor(s)!.color).toBe(ec.steps[s - 1]);
    expect(evolutionColor(ec.steps.length + 3)!.color).toBe(ec.mutation);
  });

  it('색조만 바꾸고 밝기·불투명도·흰 중심·어두운 외곽선은 그대로, 어두운 쪽 primary·밝은 쪽 secondary', () => {
    // 빨강 어두움, 빨강 밝음, 흰색, 검정 외곽, 투명
    const px = new Uint8ClampedArray([160, 20, 20, 255, 255, 120, 120, 255, 255, 255, 255, 255, 20, 10, 10, 255, 200, 30, 30, 0]);
    recolorPixels(px, { name: 't', primary: '#0000ff', secondary: '#00ff00' }, visualsConfig.evolutionColors);
    const [r0, g0, b0] = [px[0]!, px[1]!, px[2]!];
    expect(b0).toBeGreaterThan(r0);
    expect(b0).toBeGreaterThan(g0);
    expect(px[5]!).toBeGreaterThan(px[4]!);
    expect(px[5]!).toBeGreaterThan(px[6]!);
    expect([...px.slice(8, 16)]).toEqual([255, 255, 255, 255, 20, 10, 10, 255]);
    expect([...px.slice(16, 20)]).toEqual([200, 30, 30, 0]);
    expect(px[3]).toBe(255);
  });
});
