import * as Phaser from 'phaser';
import { loadGameData } from './core/data/gameData';
import { rawGameData } from './core/data/rawData';
import { mountDebugPanel } from './debug/panel';
import { DungeonScene } from './game/scenes/DungeonScene';
import { sandboxConfig, validateSandboxConfig } from './game/sim/config';

// 데이터 검증에 실패하면 여기서 예외가 나며, 화면에 오류 목록을 보여줍니다.
const panelRoot = document.getElementById('debug-panel')!;
try {
  const sandboxErrors = validateSandboxConfig(sandboxConfig);
  if (sandboxErrors.length > 0) throw new Error(`샌드박스 설정 오류:\n- ${sandboxErrors.join('\n- ')}`);
  const data = loadGameData(rawGameData);
  const scene = new DungeonScene(data);
  // 패널이 처음 그려질 때와 장비가 바뀔 때마다 게임에 최종 수치를 전달
  mountDebugPanel(panelRoot, data, (ev) => scene.applyEvaluation(ev));

  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: sandboxConfig.arena.width,
    height: sandboxConfig.arena.height,
    backgroundColor: '#1b1f2a',
    scene: [scene],
  });
} catch (e) {
  panelRoot.innerHTML = `<pre class="error">${String(e instanceof Error ? e.message : e)}</pre>`;
  throw e;
}
