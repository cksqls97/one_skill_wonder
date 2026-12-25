import * as Phaser from 'phaser';

/** 가려진 동안 게임을 진행시키는 간격 (ms, 초당 약 60번) */
const HIDDEN_STEP_MS = 16;

/**
 * 임시조치 (2026-12-25): 창이 뒤에 있거나 탭이 가려져도 소리가 계속 나게 함.
 * - 다른 창을 보고 있을 때: Phaser가 소리를 멈추는 기본 동작을 끔
 * - 탭이 가려졌을 때: 브라우저가 화면 갱신을 멈추므로, 가려져도 느려지지 않는 워커의 박자로 게임을 진행함.
 *   runsHidden이 참일 때만 (직접 조작 중에는 보지 않는 사이에 쓰러지지 않게 전투를 멈추고 음악만 나옴)
 */
export function keepSoundInBackground(game: Phaser.Game, runsHidden: () => boolean): void {
  const allow = (): void => {
    game.sound.pauseOnBlur = false;
  };
  if (game.isBooted) allow();
  else game.events.once(Phaser.Core.Events.READY, allow);

  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HIDDEN_STEP_MS})`], { type: 'text/javascript' }));
  let worker: Worker | null = null;
  const sync = (): void => {
    if (!document.hidden) {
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
}
