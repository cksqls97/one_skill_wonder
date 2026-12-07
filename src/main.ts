import * as Phaser from 'phaser';
import { loadGameData } from './core/data/gameData';
import { rawGameData } from './core/data/rawData';
import { validateDungeons } from './core/loot/dungeons';
import { dungeonsFile } from './core/loot/rawDungeons';
import { mountDebugPanel, TOGGLE_PANEL_EVENT } from './debug/panel';
import { ProgressStore } from './game/progressStore';
import { DungeonScene } from './game/scenes/DungeonScene';
import { HubScene } from './game/scenes/HubScene';
import { manifest, validateVisuals, visualsConfig } from './game/scenes/visuals';
import { enemyTypes, sandboxConfig, validateSandboxConfig } from './game/sim/config';
import { ultimateFxKeys, ultimatePatternFxKeys } from './game/sim/ultimate';

/** 디버그 패널이 차지하는 최소 폭, 바깥 여백(위아래·좌우 합), 패널과 게임 사이 간격 (src/debug/debug.css와 맞춤) */
const PANEL_MIN_WIDTH = 420;
const LAYOUT_PADDING = 24;
const LAYOUT_GAP = 12;
/** 디버그 패널 숨김 상태를 저장하는 브라우저 저장소 키 */
const PANEL_HIDDEN_STORAGE = 'projectone.panelHidden';

/**
 * 게임 캔버스 크기: 남는 공간에 들어가는 가장 큰 크기(보이는 범위와 같은 비율)를 모니터 실제 픽셀로.
 * 윈도우 배율(devicePixelRatio)만큼 캔버스를 크게 만들고 CSS로 줄여 보여, 브라우저가 늘려서 흐려지지 않게 함.
 * 최소 크기는 보이는 범위 × pixelDensity
 */
function canvasSize(panelHidden: boolean): { width: number; height: number; zoom: number } {
  const { width: vw, height: vh } = visualsConfig.view;
  const dpr = window.devicePixelRatio || 1;
  const availW = window.innerWidth - LAYOUT_PADDING - (panelHidden ? 0 : PANEL_MIN_WIDTH + LAYOUT_GAP);
  const availH = window.innerHeight - LAYOUT_PADDING;
  const cssScale = Math.min(availW / vw, availH / vh);
  const height = Math.max(vh * visualsConfig.pixelDensity, Math.floor(vh * cssScale * dpr));
  return { width: Math.round((height * vw) / vh), height, zoom: 1 / dpr };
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
  const dungeonErrors = validateDungeons(data, dungeonsFile, Object.keys(visualsConfig.enemies.sprites), Object.keys(enemyTypes).filter((k) => enemyTypes[k]!.boss));
  if (dungeonErrors.length > 0) throw new Error(`던전 데이터 오류:\n- ${dungeonErrors.join('\n- ')}`);
  // 파밍 저장 (가진 아이템, 장비, 조각, 프리셋, 클리어 기록). 디버그 패널·정비소·던전이 같이 씀
  const store = new ProgressStore(data, dungeonsFile);
  const scene = new DungeonScene(data, { store, dungeons: dungeonsFile });
  const hub = new HubScene(data, store, {
    enterDungeon: (dungeonId, difficultyId) => {
      hub.scene.wake('DungeonScene');
      hub.scene.sleep();
      scene.startRun(dungeonId, difficultyId);
    },
    enterTraining: () => {
      hub.scene.wake('DungeonScene');
      hub.scene.sleep();
      scene.startTraining();
    },
  });
  // 장비가 바뀔 때만 게임에 최종 수치를 전달 (드랍·조각만 바뀐 저장은 무시, 측정이 초기화되지 않게)
  let appliedLoadout = store.state.loadout;
  scene.applyEvaluation(store.evaluation());
  store.subscribe((s) => {
    if (s.loadout === appliedLoadout) return;
    appliedLoadout = s.loadout;
    scene.applyEvaluation(store.evaluation());
  });
  mountDebugPanel(panelRoot, data, store, { resetCooldowns: () => scene.resetCooldowns() });

  // 디버그 패널: 오른쪽 끝 탭(또는 P 키)으로 확장창처럼 열고 닫음. 닫으면 게임만 가운데에 (일반 유저가 보는 화면)
  let panelHidden = localStorage.getItem(PANEL_HIDDEN_STORAGE) === '1';
  const layout = document.getElementById('layout')!;
  const toggle = document.createElement('button');
  toggle.id = 'debug-toggle';
  toggle.type = 'button';
  document.body.appendChild(toggle);
  const showPanel = (): void => {
    panelRoot.hidden = panelHidden;
    layout.classList.toggle('panel-closed', panelHidden);
    toggle.textContent = panelHidden ? '◀ 디버그' : '디버그 ▶';
    toggle.title = `디버그 패널 ${panelHidden ? '열기' : '닫기'} (${sandboxConfig.controls.togglePanel})`;
  };
  showPanel();
  const size = canvasSize(panelHidden);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    // 캔버스를 모니터 실제 픽셀 크기로 만들고(zoom = 1/devicePixelRatio로 CSS 크기를 맞춤) 확대는 카메라가 함
    width: size.width,
    height: size.height,
    zoom: size.zoom,
    pixelArt: true,
    backgroundColor: '#0b0d14',
    scene: [scene, hub],
  });
  const fit = (): void => {
    const s = canvasSize(panelHidden);
    if (game.scale.zoom !== s.zoom) game.scale.setZoom(s.zoom);
    game.scale.resize(s.width, s.height);
  };
  window.addEventListener('resize', fit);
  // 디버그 패널 열기/닫기 (탭 클릭 또는 sandbox.json controls.togglePanel 키): 닫으면 게임 화면이 커지고 가운데로
  const togglePanel = (): void => {
    panelHidden = !panelHidden;
    showPanel();
    try {
      localStorage.setItem(PANEL_HIDDEN_STORAGE, panelHidden ? '1' : '0');
    } catch {
      // 저장소를 못 쓰면 이번 실행에서만
    }
    fit();
  };
  window.addEventListener(TOGGLE_PANEL_EVENT, togglePanel);
  toggle.addEventListener('click', () => {
    togglePanel();
    toggle.blur();
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.repeat || ev.key.toUpperCase() !== sandboxConfig.controls.togglePanel.toUpperCase()) return;
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement || ev.target instanceof HTMLTextAreaElement) return;
    togglePanel();
  });
} catch (e) {
  panelRoot.innerHTML = `<pre class="error">${String(e instanceof Error ? e.message : e)}</pre>`;
  throw e;
}
