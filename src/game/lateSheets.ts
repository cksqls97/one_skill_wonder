import type * as Phaser from 'phaser';
import { manifest } from './scenes/visuals';

/**
 * 늦게 받는 시트 (2026-12-24, 로딩이 너무 느림): 그림을 모두 펼치면 616MB라, 첫 화면에 필요 없는 큰 그림(이펙트·적)은
 * 첫 화면이 뜬 뒤에 뒤에서 받고, 아직 없는 그림을 그리려 하면 그때 먼저 받음. 받기 전까지 그 그림만 그리지 않음.
 */
const LATE_SHEET = /^(fx|enemy)_/;
/** 한꺼번에 받아 펼치는 그림 수 (많으면 게임이 끊김) */
const PARALLEL = 4;
const SPRITE_DIR = 'assets/sprites/';

export const isLateSheet = (key: string): boolean => LATE_SHEET.test(key);

export class LateSheets {
  private queue: string[] = [];
  private readonly started = new Set<string>();
  private active = 0;

  constructor(
    private readonly textures: Phaser.Textures.TextureManager,
    /** 시트 하나가 준비됨 (애니메이션 만들기) */
    private readonly onReady: (key: string) => void,
  ) {}

  /** 지금 그릴 수 있는지. 아직이면 줄 맨 앞으로 보냄 */
  ready(key: string): boolean {
    if (this.textures.exists(key)) return true;
    if (!this.started.has(key) && this.queue[0] !== key) {
      this.queue = [key, ...this.queue.filter((k) => k !== key)];
      this.pump();
    }
    return false;
  }

  /** 곧 쓸 시트들을 순서대로 뒤에서 받음 */
  warm(keys: Iterable<string>): void {
    const queued = new Set(this.queue);
    for (const key of keys) {
      if (queued.has(key) || this.started.has(key) || !manifest[key] || this.textures.exists(key)) continue;
      queued.add(key);
      this.queue.push(key);
    }
    this.pump();
  }

  private pump(): void {
    while (this.active < PARALLEL && this.queue.length > 0) {
      const key = this.queue.shift()!;
      this.started.add(key);
      this.active++;
      void this.load(key).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async load(key: string): Promise<void> {
    const s = manifest[key];
    if (!s) return;
    try {
      const img = new Image();
      img.src = SPRITE_DIR + s.file;
      await img.decode();
      this.textures.addSpriteSheet(key, img, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
      this.onReady(key);
    } catch (e) {
      // 다시 그리려 할 때마다 되풀이해 받지 않음 (그 그림만 빠진 채 진행)
      console.error(`그림을 받지 못함: ${key}`, e);
    }
  }
}
