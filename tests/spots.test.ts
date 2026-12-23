import { describe, expect, it, vi } from 'vitest';
import { loadGameData } from '../src/core/data/gameData';
import { rawGameData } from '../src/core/data/rawData';
import { expeditionFile as file, laddersFile as ladders } from '../src/core/expedition/raw';
import { bossRushList, buildRushSpot, buildSpot, spotList, spotPhases, spotsFile } from '../src/core/expedition/spots';
import { gateBoss } from '../src/core/expedition/state';
import { newMeta } from '../src/core/meta/meta';
import { MetaStore } from '../src/game/metaStore';
import { botsFile, playSpot } from '../src/game/sim/bot';

const gameData = loadGameData(rawGameData);
const SKILL = file.mainSkills[0]!;
const list = spotList(file);
const spot = (id: string) => buildSpot(gameData, file, ladders, list.find((d) => d.id === id)!, SKILL);
const [novice, , expert] = botsFile.levels;

describe('장면 바로가기', () => {
  it('장면 ID가 겹치지 않고 일반 보스 열이 처음과 두 번째 바퀴 모습으로 모두 있음', () => {
    expect(new Set(list.map((d) => d.id)).size).toBe(list.length);
    const bosses = new Set(list.filter((d) => d.kind === 'gate' && !d.final).map((d) => gateBoss(file, d.depth).sprite));
    expect(bosses.size).toBe(file.gate.bosses.length + file.gate.rematch!.length);
  });

  it('모든 장면이 만들어지고, 상태가 그 깊이이며 뒤 장면일수록 강함', () => {
    for (const def of list) {
      const b = buildSpot(gameData, file, ladders, def, SKILL);
      if (def.kind !== 'start') expect(b.state.depth, def.name).toBe(def.depth);
      expect(b.run, def.name).toBeLessThanOrEqual(spotsFile.maxRuns);
    }
    expect(spot('gate_80').state.counts.blade!).toBeGreaterThan(spot('gate_10').state.counts.blade!);
    expect(spot('start_kernel').meta.kernel.reboots).toBe(1);
  }, 180000);

  it('방화벽 장면은 모두 보스를 볼 수 있을 만큼 싸움이 이어짐: 벽이던 방화벽(40·60·80 등)도 몇 초에 끝나지 않음', () => {
    for (const id of ['gate_40', 'gate_60', 'gate_80']) {
      const r = playSpot(gameData, ladders, spot(id), expert!, 1);
      expect(r.time, id).toBeGreaterThan(20);
      expect(r.phase, id).toBeGreaterThanOrEqual(1);
    }
  }, 60000);

  it('보스 일괄 테스트: 모든 보스가 깊이 순으로 한 번씩, 조우 스펙보다 세지 않고 어느 보스도 몇 초에 끝나지 않음', () => {
    const rush = bossRushList(file);
    expect(rush.map((d) => d.id).sort()).toEqual(list.filter((d) => d.kind === 'gate').map((d) => d.id).sort());
    expect(rush.map((d) => d.depth)).toEqual(rush.map((d) => d.depth).sort((a, b) => a - b));
    for (const def of rush) {
      const met = buildSpot(gameData, file, ladders, def, SKILL);
      const b = buildRushSpot(gameData, file, ladders, def, SKILL);
      expect({ ...b.state.counts, blade: b.state.counts.blade! + (b.eased ?? 0) }, def.name).toEqual(met.state.counts);
      if (def.final) expect(b.eased, def.name).toBeUndefined();
      else expect(playSpot(gameData, ladders, b, expert!, 1).time, def.name).toBeGreaterThan(15);
    }
  }, 120000);

  it('최종 보스는 단계마다 시작할 수 있고, 그 단계 체력부터 셈', () => {
    const b = spot('aegis');
    expect(spotPhases(file, b.def)).toBe(4);
    // 마지막 단계부터면 넘기거나 쓰러질 때 남은 체력이 그 단계 아래
    const r = playSpot(gameData, ladders, b, novice!, 1, 3);
    expect(r.bossLeft).toBeLessThanOrEqual(0.25 + 1e-9);
    expect(r.phase).toBe(3);
  }, 60000);

  it('봇은 씨앗이 같으면 결과가 같고, 숙련이 초보보다 덜 맞음', () => {
    const b = spot('gate_35');
    expect(playSpot(gameData, ladders, b, expert!, 7)).toEqual(playSpot(gameData, ladders, b, expert!, 7));
    const perSecond = (lv: typeof novice) => {
      const rs = Array.from({ length: 12 }, (_, i) => playSpot(gameData, ladders, b, lv!, i + 1));
      return rs.reduce((a, r) => a + r.taken, 0) / rs.reduce((a, r) => a + r.time, 0);
    };
    expect(perSecond(expert)).toBeLessThan(perSecond(novice));
  }, 60000);

  it('장면 중의 변경은 저장되지 않고, 끝나면 실제 진행으로 돌아옴', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    const meta = new MetaStore(gameData, file, ladders);
    meta.set({ ...meta.state, current: file.mainSkills[1]! });
    const real = meta.state;
    const before = JSON.stringify([...saved].filter(([k]) => k !== 'projectone-playlog'));
    meta.beginTrial(newMeta(file));
    meta.set({ ...meta.state, unlocks: ['stage2'] });
    expect(meta.trial).toBe(true);
    expect(JSON.stringify([...saved].filter(([k]) => k !== 'projectone-playlog'))).toBe(before);
    meta.endTrial();
    expect(meta.state).toBe(real);
    vi.unstubAllGlobals();
  });
});
