import * as Phaser from 'phaser';

/**
 * 탑다운 던전 씬 (자리만 잡아 둔 상태).
 * 플레이어 이동, 스킬 시전, 형태 변화 동작은 M2에서 구현합니다.
 */
export class DungeonScene extends Phaser.Scene {
  constructor() {
    super('DungeonScene');
  }

  create(): void {
    const { width, height } = this.scale;
    this.add
      .text(width / 2, height / 2, 'ProjectOne\n탑다운 전투는 M2에서 구현\n\n오른쪽 디버그 패널에서 장비를 바꿔 보세요', {
        fontFamily: 'sans-serif',
        fontSize: '18px',
        color: '#c8d0e0',
        align: 'center',
      })
      .setOrigin(0.5);
  }
}
