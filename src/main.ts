import * as Phaser from 'phaser';
import { loadGameData } from './core/data/gameData';
import { rawGameData } from './core/data/rawData';
import { mountDebugPanel } from './debug/panel';
import { DungeonScene } from './game/scenes/DungeonScene';
import { manifest, validateVisuals, visualsConfig } from './game/scenes/visuals';
import { sandboxConfig, validateSandboxConfig } from './game/sim/config';
import { ultimateFxKeys, ultimatePatternFxKeys } from './game/sim/ultimate';

/** 디버그 패널이 차지하는 최소 폭과 바깥 여백 (src/debug/debug.css와 맞춤) */
const PANEL_MIN_WIDTH = 420;
const LAYOUT_PADDING = 36;

/** 화면에 들어가는 가장 큰 정수 배율 (픽셀 아트가 고르게 보이도록). 기준 캔버스 = 보이는 범위 × 그림 밀도 */
function integerZoom(): number {
  const width = visualsConfig.view.width * visualsConfig.pixelDensity;
  const height = visualsConfig.view.height * visualsConfig.pixelDensity;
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
  const ultimateFx = [data.raw.ultimates.base, ...data.raw.ultimates.ultimates].flatMap((u) => [u.fx, u.finishFx, ...Object.values(ultimateFxKeys(u)), ...ultimatePatternFxKeys(u)]);
  const ultimateIds = [data.raw.ultimates.base, ...data.raw.ultimates.ultimates].map((u) => u.id);
  const visualErrors = validateVisuals(visualsConfig, manifest, sandboxConfig, data.raw.classDef.skills, ultimateFx, ultimateIds);
  if (visualErrors.length > 0) throw new Error(`화면 설정 오류:\n- ${visualErrors.join('\n- ')}`);
  const scene = new DungeonScene(data);
  // 패널이 처음 그려질 때와 장비가 바뀔 때마다 게임에 최종 수치를 전달
  mountDebugPanel(panelRoot, data, (ev) => scene.applyEvaluation(ev), { resetCooldowns: () => scene.resetCooldowns() });

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    // 캔버스를 실제 확대 크기로 만들고 확대는 카메라가 함 (글자는 고해상도로, 픽셀 아트는 정수배로)
    width: visualsConfig.view.width * visualsConfig.pixelDensity * integerZoom(),
    height: visualsConfig.view.height * visualsConfig.pixelDensity * integerZoom(),
    pixelArt: true,
    backgroundColor: '#0b0d14',
    scene: [scene],
  });
  window.addEventListener('resize', () => {
    const z = integerZoom();
    game.scale.resize(visualsConfig.view.width * visualsConfig.pixelDensity * z, visualsConfig.view.height * visualsConfig.pixelDensity * z);
  });
} catch (e) {
  panelRoot.innerHTML = `<pre class="error">${String(e instanceof Error ? e.message : e)}</pre>`;
  throw e;
}
