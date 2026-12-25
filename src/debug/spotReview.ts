import { logPlay, savePlayLog, short } from '../game/playLog';
import type { SpotEnd } from '../game/scenes/ExpeditionScene';

/** 매기는 항목 (1~5). 난이도는 3이 알맞음 */
const SCALES = [
  { id: 'difficulty', name: '난이도', low: '너무 쉬움', high: '너무 어려움' },
  { id: 'readability', name: '가독성', low: '뭘 피할지 안 보임', high: '잘 보임' },
  { id: 'fun', name: '재미', low: '지루함', high: '재미있음' },
] as const;
const MAX_SCORE = 5;
export const RESULT_NAMES: Record<SpotEnd['result'], string> = { clear: '돌파', down: '쓰러짐', timeout: '시간 초과', time: '끝까지 버팀', quit: '도중에 끝냄' };
/** 가장 아팠던 공격을 보여 주는 수 */
const TOP_ATTACKS = 3;

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 장면 바로가기가 끝난 뒤의 평가 창. 점수는 플레이 로그에 남음 (고르지 않은 항목은 비움) */
export function showSpotReview(end: SpotEnd, title: string, go: (next: 'again' | 'next' | 'exit') => void, nextLabel = '다음 장면'): void {
  document.getElementById('spot-review')?.remove();
  const box = document.createElement('div');
  box.id = 'spot-review';
  const scores: Record<string, number> = {};
  const top = Object.values(end.attacks).sort((a, b) => b.damage - a.damage).slice(0, TOP_ATTACKS);
  box.innerHTML = `<form><h3>${esc(title)}</h3>
    <p><b>${RESULT_NAMES[end.result]}</b> · ${end.time.toFixed(0)}초 · 받은 피해 ${Math.round(end.taken)}${end.bossLeft === null ? '' : ` · 보스 체력 ${Math.round(end.bossLeft * 100)}% 남음`}</p>
    ${top.length ? `<p class="muted">많이 맞은 공격: ${top.map((a) => `${esc(a.name)} ${a.hits}번`).join(', ')}</p>` : ''}
    ${SCALES.map((s) => `<div class="row"><span>${s.name}</span>${Array.from({ length: MAX_SCORE }, (_, i) => `<button type="button" data-scale="${s.id}" data-score="${i + 1}">${i + 1}</button>`).join('')}<small class="muted">1 ${s.low} · ${MAX_SCORE} ${s.high}</small></div>`).join('')}
    <input name="memo" type="text" placeholder="한마디 (안 써도 됨)" maxlength="300">
    <div class="row"><button type="button" data-go="again">다시</button><button type="button" data-go="next">${esc(nextLabel)}</button><button type="button" data-go="exit">끝내기</button></div></form>`;
  const memo = box.querySelector<HTMLInputElement>('[name=memo]')!;
  // 게임이 키를 가로채지 않게
  for (const type of ['keydown', 'keyup', 'keypress']) box.addEventListener(type, (e) => e.stopPropagation());
  box.querySelector('form')!.addEventListener('submit', (e) => e.preventDefault());
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.dataset.scale) {
      scores[t.dataset.scale] = Number(t.dataset.score);
      for (const b of box.querySelectorAll<HTMLElement>(`[data-scale=${t.dataset.scale}]`)) b.classList.toggle('on', b === t);
      return;
    }
    const next = t.dataset.go as 'again' | 'next' | 'exit' | undefined;
    if (!next) return;
    if (Object.keys(scores).length || memo.value.trim()) logPlay('spotRating', { result: end.result, time: short(end.time), ...scores, memo: memo.value.trim() });
    savePlayLog(true);
    box.remove();
    go(next);
  });
  document.body.appendChild(box);
}

/** 자동으로 이어 갈 때 보스마다 결과를 잠깐 보여 주고 스스로 넘어감. 누르면 멈추고 평가 창으로 */
export function showRushResult(end: SpotEnd, title: string, seconds: number, go: () => void, stop: () => void): void {
  showRushWait(title);
  const box = document.getElementById('spot-review')!;
  box.querySelector('form')!.insertAdjacentHTML(
    'beforeend',
    `<p><b>${RESULT_NAMES[end.result]}</b> · ${end.time.toFixed(0)}초 · 받은 피해 ${Math.round(end.taken)}${end.bossLeft === null ? '' : ` · 보스 체력 ${Math.round(end.bossLeft * 100)}% 남음`}</p><div class="row"><button type="button" data-go="stop">여기서 멈추고 평가</button></div>`,
  );
  const timer = setTimeout(() => {
    box.remove();
    go();
  }, seconds * 1000);
  box.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).dataset.go !== 'stop') return;
    clearTimeout(timer);
    box.remove();
    stop();
  });
}

/** 보스 일괄 테스트에서 다음 보스를 만드는 동안의 안내 */
export function showRushWait(text: string): void {
  document.getElementById('spot-review')?.remove();
  const box = document.createElement('div');
  box.id = 'spot-review';
  box.innerHTML = `<form><h3>${esc(text)}</h3></form>`;
  document.body.appendChild(box);
}

export interface RushRow {
  name: string;
  end: SpotEnd;
}

/** 보스 일괄 테스트의 결과 표 (보스마다 마지막 도전) */
export function rushTable(rows: RushRow[]): string {
  return `<table><tr><th>보스</th><th>결과</th><th>시간</th><th>받은 피해</th></tr>${rows
    .map(({ name, end }) => `<tr><td>${esc(name)}</td><td>${RESULT_NAMES[end.result]}${end.bossLeft === null ? '' : ` (체력 ${Math.round(end.bossLeft * 100)}% 남음)`}</td><td>${end.time.toFixed(0)}초</td><td>${Math.round(end.taken)}</td></tr>`)
    .join('')}</table>`;
}

/** 보스를 모두 돈 뒤의 결과 창 */
export function showRushSummary(rows: RushRow[], exit: () => void): void {
  showRushWait('보스 전부 끝');
  const form = document.querySelector('#spot-review form')!;
  form.insertAdjacentHTML('beforeend', `${rushTable(rows)}<div class="row"><button type="button" data-go="exit">끝내기</button></div>`);
  form.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).dataset.go !== 'exit') return;
    document.getElementById('spot-review')?.remove();
    exit();
  });
}
