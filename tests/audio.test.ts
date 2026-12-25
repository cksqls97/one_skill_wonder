import { describe, expect, it } from 'vitest';
import { expeditionFile } from '../src/core/expedition/raw';
import { audioConfig, bossSfx, castSfx, GROGGY_END_SFX, SFX_EVENTS } from '../src/game/audio';
import { bossVoices, brightness, loudness, render, voiceFor, voiceSlots } from '../src/game/bossVoice';
import { diveTrack, musicConfig } from '../src/game/music';

const musicFiles = import.meta.glob('/public/assets/music/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/** public/assets/audio 안의 소리 파일 (파일 이름 → 주소) */
const files = import.meta.glob('/public/assets/audio/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

describe('효과음 데이터', () => {
  it('게임 이벤트와 모든 주력 스킬·채움 스킬 시전에 소리가 정의되어 있음', () => {
    for (const id of SFX_EVENTS) expect(audioConfig.sounds[id], id).toBeDefined();
    for (const skillId of [...expeditionFile.mainSkills, expeditionFile.fillerSkill]) expect(audioConfig.sounds[castSfx(skillId)], skillId).toBeDefined();
  });

  it('정의된 소리는 쓰이는 것뿐이고 값이 범위 안 (생성 길이 0.5~30초, 음량·영향 0~1)', () => {
    const families = Object.values(audioConfig.bosses.families);
    const used = new Set<string>([...SFX_EVENTS, GROGGY_END_SFX, ...families.flatMap((x) => [`warn_${x}`, `hit_${x}`]), ...[...expeditionFile.mainSkills, expeditionFile.fillerSkill].map(castSfx)]);
    expect(audioConfig.master).toBeGreaterThan(0);
    expect(audioConfig.master).toBeLessThanOrEqual(1);
    for (const [id, s] of Object.entries(audioConfig.sounds)) {
      expect(used.has(id), `${id}: 쓰이지 않는 소리`).toBe(true);
      expect(s.prompt.length, id).toBeGreaterThan(0);
      expect(s.duration, id).toBeGreaterThanOrEqual(0.5);
      expect(s.duration, id).toBeLessThanOrEqual(30);
      for (const v of [s.volume, s.influence]) {
        expect(v, id).toBeGreaterThanOrEqual(0);
        expect(v, id).toBeLessThanOrEqual(1);
      }
      expect(s.minGapMs, id).toBeGreaterThanOrEqual(0);
      expect(s.detune, id).toBeGreaterThanOrEqual(0);
    }
  });

  it('모든 방화벽 보스에 공격 소리 계열이 있고, 강화 보스는 같은 계열을 더 낮게', () => {
    const g = expeditionFile.gate;
    for (const b of [...g.bosses, ...(g.finals ?? []).map((x) => x.boss)]) expect(audioConfig.bosses.families[b.sprite], b.sprite).toBeDefined();
    for (const b of g.rematch!) {
      expect(audioConfig.bosses.families[b.sprite.replace(/_re$/, '')], b.sprite).toBeDefined();
      const [first, again] = [bossSfx('hit', b.sprite.replace(/_re$/, ''))!, bossSfx('hit', b.sprite)!];
      expect(again.id).toBe(first.id);
      expect(again.detune).toBeLessThan(first.detune);
    }
  });

  it('보스 계열마다 고유의 예고·타격 소리가 있고 그로기 시작·끝 소리가 있음', () => {
    for (const x of Object.values(audioConfig.bosses.families)) for (const id of [`warn_${x}`, `hit_${x}`]) expect(audioConfig.sounds[id], id).toBeDefined();
    expect(audioConfig.sounds[GROGGY_END_SFX]).toBeDefined();
  });

  it('모든 소리의 파일이 있음 (node tools/audio/generate.mjs)', () => {
    const have = new Set(Object.keys(files).map((f) => f.split('/').pop()));
    for (const id of Object.keys(audioConfig.sounds)) expect(have.has(`${id}.mp3`), `${id}.mp3 없음`).toBe(true);
  });
});

describe('보스 공격마다 다른 소리 (고른 소리에서 만들어 냄)', () => {
  const families = [...new Set(Object.values(audioConfig.bosses.families))];
  const RATE = 22050;
  /** 울림(hz)과 잡음이 섞여 잦아드는 0.8초 소리, 앞 0.1초는 조용함 */
  const tone = (hz: number, noise: number): Float32Array =>
    Float32Array.from({ length: RATE * 0.8 }, (_, i) => (i < RATE * 0.1 ? 0 : (Math.sin((i * hz * 2 * Math.PI) / RATE) * 0.5 + (((i * 7919) % 101) / 50 - 1) * noise) * Math.exp((-3 * i) / RATE)));

  it.each(families)('%s: 공격이 다르면 예고·타격 소리의 꼴도 모두 다르다', (family) => {
    const ids = [...voiceSlots(family).keys()];
    expect(ids.length).toBeGreaterThan(10);
    for (const when of ['warn', 'hit'] as const) expect(new Set(ids.map((id) => JSON.stringify(voiceFor(when, family, id)))).size, when).toBe(ids.length);
  });

  it('만든 소리는 크기가 고르고 넘치지 않으며, 날카로운 소리는 낮아진다', () => {
    const sharp = tone(6000, 0.3);
    for (const [when, kinds] of Object.entries(bossVoices.kinds))
      for (const [kind, base] of Object.entries(kinds))
        for (const texture of bossVoices.textures) {
          const x = render(sharp, RATE, { ...base, ...texture }, -18);
          expect(x.every((s) => Number.isFinite(s) && Math.abs(s) <= 1), `${when} ${kind}`).toBe(true);
          expect(Math.abs(loudness(x, RATE) + 18), `${when} ${kind} 크기`).toBeLessThan(2.5);
          expect(brightness(x, RATE), `${when} ${kind} 밝기`).toBeLessThan(brightness(sharp, RATE) * 0.6);
        }
  });

  it('그로기: 아주 낮은 울림뿐인 소리도 작은 스피커에서 들리는 높이가 된다', () => {
    const boom = tone(50, 0);
    const x = render(boom, RATE, bossVoices.groggy.voice, bossVoices.groggy.loud);
    expect(brightness(x, RATE)).toBeGreaterThan(200);
    expect(loudness(x, RATE)).toBeGreaterThan(loudness(boom, RATE) + 6);
  });
});

describe('배경 음악 데이터', () => {
  const m = musicConfig;
  const f = expeditionFile;

  it('로그아웃 화면·오버클럭·모든 축척·모든 방화벽 보스(최종 보스 포함)에 곡이 있고 파일이 있음', () => {
    const have = new Set(Object.keys(musicFiles).map((p) => p.split('/').pop()));
    const need = [m.logout, m.overclock, ...f.scales.map((s) => m.scales[s.id]), ...[...f.gate.bosses, ...f.gate.rematch!, ...(f.gate.finals ?? []).map((x) => x.boss)].map((b) => m.bosses[b.sprite])];
    for (const id of need) {
      expect(id, '곡이 정해지지 않음').toBeDefined();
      expect(m.tracks[id!], id).toBeDefined();
      expect(have.has(`${id}.mp3`), `${id}.mp3 없음`).toBe(true);
    }
    // 보스마다 다른 곡 (두 번째 바퀴는 같은 보스의 곡, 깊이 50 아이기스는 깊이 100과 같은 곡), 쓰지 않는 곡 없음
    const borrowed = ['aegis_outer'];
    const again = new Set(f.gate.rematch!.map((b) => b.sprite));
    const first = Object.keys(m.bosses).filter((k) => !again.has(k) && !borrowed.includes(k));
    expect(new Set(first.map((k) => m.bosses[k])).size).toBe(first.length);
    f.gate.rematch!.forEach((b, i) => expect(m.bosses[b.sprite]).toBe(m.bosses[f.gate.bosses[i]!.sprite]));
    expect(new Set(need).size).toBe(Object.keys(m.tracks).length);
  });

  it('음량: 배경 음악은 효과음 전체 음량보다 작고 곡마다 0~1', () => {
    expect(m.volume).toBeGreaterThan(0);
    expect(m.volume).toBeLessThan(audioConfig.master);
    expect(m.fadeMs).toBeGreaterThan(0);
    expect(m.bossFadeMs).toBeGreaterThan(0);
    expect(m.bossFadeMs).toBeLessThanOrEqual(300);
    for (const t of Object.values(m.tracks)) expect(t.start ?? 0).toBeLessThanOrEqual(4);
    for (const t of Object.values(m.tracks)) {
      expect(t.volume).toBeGreaterThan(0);
      expect(t.volume).toBeLessThanOrEqual(1);
    }
  });

  it('곡 고르기: 오버클럭 중에는 전용 곡만, 방화벽은 보스 곡, 그 밖에는 축척 곡', () => {
    const boss = f.gate.bosses[0]!.sprite;
    expect(diveTrack(m, { overclock: true, bossSprite: boss, scaleId: 'alley' })).toBe(m.overclock);
    expect(diveTrack(m, { overclock: false, bossSprite: boss, scaleId: 'alley' })).toBe(m.bosses[boss]);
    expect(diveTrack(m, { overclock: false, bossSprite: null, scaleId: 'city' })).toBe(m.scales.city);
  });
});
