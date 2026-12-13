import { describe, expect, it } from 'vitest';
import { expeditionFile } from '../src/core/expedition/raw';
import { audioConfig, castSfx, SFX_EVENTS } from '../src/game/audio';

/** public/assets/audio 안의 소리 파일 (파일 이름 → 주소) */
const files = import.meta.glob('/public/assets/audio/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

describe('효과음 데이터', () => {
  it('게임 이벤트와 모든 주력 스킬·채움 스킬 시전에 소리가 정의되어 있음', () => {
    for (const id of SFX_EVENTS) expect(audioConfig.sounds[id], id).toBeDefined();
    for (const skillId of [...expeditionFile.mainSkills, expeditionFile.fillerSkill]) expect(audioConfig.sounds[castSfx(skillId)], skillId).toBeDefined();
  });

  it('정의된 소리는 쓰이는 것뿐이고 값이 범위 안 (생성 길이 0.5~30초, 음량·영향 0~1)', () => {
    const used = new Set<string>([...SFX_EVENTS, ...[...expeditionFile.mainSkills, expeditionFile.fillerSkill].map(castSfx)]);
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

  it('모든 소리의 파일이 있음 (node tools/audio/generate.mjs)', () => {
    const have = new Set(Object.keys(files).map((f) => f.split('/').pop()));
    for (const id of Object.keys(audioConfig.sounds)) expect(have.has(`${id}.mp3`), `${id}.mp3 없음`).toBe(true);
  });
});
