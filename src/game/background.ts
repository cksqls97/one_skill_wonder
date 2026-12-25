import * as Phaser from 'phaser';

/** 고른 값을 저장하는 브라우저 저장소 키 */
const STORAGE = 'projectone.backgroundSound';
/** 기본은 안 들리기 (2026-12-25 사용자) */
let on = false;
try {
  on = localStorage.getItem(STORAGE) === '1';
} catch {
  // 저장소를 못 쓰면 기본값
}
let apply = (): void => {};

export const backgroundSound = (): boolean => on;
/** 백그라운드에서 소리 들리기·안 들리기 (디버그 패널) */
export function toggleBackgroundSound(): void {
  on = !on;
  try {
    localStorage.setItem(STORAGE, on ? '1' : '0');
  } catch {
    // 저장소를 못 쓰면 이번 실행에서만
  }
  apply();
}

/** 가려진 동안 게임을 진행시키는 간격 (ms, 초당 약 60번) */
const HIDDEN_STEP_MS = 16;

/**
 * 임시조치 (2026-12-25): 디버그 패널에서 '들리기'를 고르면, 창이 뒤에 있거나 탭이 가려져도 소리가 계속 나게 함.
 * 안 들리기(기본)면 Phaser의 기본 동작 그대로: 다른 창을 보면 소리가 멈추고, 탭이 가려지면 게임도 멈춤
 * - 다른 창을 보고 있을 때: Phaser가 소리를 멈추는 기본 동작을 끔
 * - 탭이 가려졌을 때: 브라우저가 화면 갱신을 멈추므로, 가려져도 느려지지 않는 워커의 박자로 게임을 진행함.
 *   runsHidden이 참일 때만 (직접 조작 중에는 보지 않는 사이에 쓰러지지 않게 전투를 멈추고 음악만 나옴)
 */
export function keepSoundInBackground(game: Phaser.Game, runsHidden: () => boolean): void {
  const blur = (): void => {
    game.sound.pauseOnBlur = !on;
  };
  if (game.isBooted) blur();
  else game.events.once(Phaser.Core.Events.READY, blur);

  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HIDDEN_STEP_MS})`], { type: 'text/javascript' }));
  let worker: Worker | null = null;
  const sync = (): void => {
    if (!document.hidden || !on) {
      worker?.terminate();
      worker = null;
    } else if (!worker) {
      worker = new Worker(url);
      worker.onmessage = () => {
        if (document.hidden && game.isRunning && runsHidden()) game.loop.tick();
      };
    }
  };
  document.addEventListener('visibilitychange', sync);
  sync();
  apply = () => {
    blur();
    sync();
  };
}
