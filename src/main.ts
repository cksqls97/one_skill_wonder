import * as Phaser from 'phaser';
import { loadGameData } from './core/data/gameData';
import { rawGameData } from './core/data/rawData';
import { mountDebugPanel } from './debug/panel';
import { DungeonScene } from './game/scenes/DungeonScene';
import { manifest, validateVisuals, visualsConfig } from './game/scenes/visuals';
import { sandboxConfig, validateSandboxConfig } from './game/sim/config';

/** 디버그 패널이 차지하는 최소 폭과 바깥 여백 (src/debug/debug.css와 맞춤) */
const PANEL_MIN_WIDTH = 420;
const LAYOUT_PADDING = 36;

/** 화면에 들어가는 가장 큰 정수 배율 (픽셀 아트가 고르게 보이도록) */
function integerZoom(): number {
  const { width, height } = visualsConfig.view;
  const availW = window.innerWidth - PANEL_MIN_WIDTH - LAYOUT_PADDING;
  const availH = window.innerHeight - LAYOUT_PADDING;
  return Math.max(1, Math.floor(Math.min(availW / width, availH / height)));
}

// 데이터 검증에 실패하면 여기서 예외가 나며, 화면에 오류 목록을 보여줍니다.
const panelRoot = document.getElementById('debug-panel')!;
try {
  const sandboxErrors = validateSandboxConfig(sandboxConfig);
  if (sandboxErrors.length > 0) throw new Error(`샌드박스 설정 오류:\n- ${sandboxErrors.join('\n- ')}`);
  const data = loadGameData(rawGameData);
  const visualErrors = validateVisuals(visualsConfig, manifest, sandboxConfig, data.raw.classDef.skills);
  if (visualErrors.length > 0) throw new Error(`화면 설정 오류:\n- ${visualErrors.join('\n- ')}`);
  const scene = new DungeonScene(data);
  // 패널이 처음 그려질 때와 장비가 바뀔 때마다 게임에 최종 수치를 전달
  mountDebugPanel(panelRoot, data, (ev) => scene.applyEvaluation(ev));

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: visualsConfig.view.width,
    height: visualsConfig.view.height,
    zoom: integerZoom(),
    pixelArt: true,
    backgroundColor: '#0b0d14',
    scene: [scene],
  });
  window.addEventListener('resize', () => game.scale.setZoom(integerZoom()));
} catch (e) {
  panelRoot.innerHTML = `<pre class="error">${String(e instanceof Error ? e.message : e)}</pre>`;
  throw e;
}
