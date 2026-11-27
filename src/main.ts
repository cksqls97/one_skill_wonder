import * as Phaser from 'phaser';
import { loadGameData } from './core/data/gameData';
import { rawGameData } from './core/data/rawData';
import { mountDebugPanel } from './debug/panel';
import { DungeonScene } from './game/scenes/DungeonScene';

// 데이터 검증에 실패하면 여기서 예외가 나며, 화면에 오류 목록을 보여줍니다.
const panelRoot = document.getElementById('debug-panel')!;
try {
  const data = loadGameData(rawGameData);
  mountDebugPanel(panelRoot, data);
} catch (e) {
  panelRoot.innerHTML = `<pre class="error">${String(e instanceof Error ? e.message : e)}</pre>`;
  throw e;
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 800,
  height: 600,
  backgroundColor: '#1b1f2a',
  scene: [DungeonScene],
});
