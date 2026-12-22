import { logPlay, savePlayLog, short } from '../game/playLog';
import type { SpotEnd } from '../game/scenes/ExpeditionScene';

/** 매기는 항목 (1~5). 난이도는 3이 알맞음 */
const SCALES = [
  { id: 'difficulty', name: '난이도', low: '너무 쉬움', high: '너무 어려움' },
  { id: 'readability', name: '가독성', low: '뭘 피할지 안 보임', high: '잘 보임' },
  { id: 'fun', name: '재미', low: '지루함', high: '재미있음' },
] as const;
const MAX_SCORE = 5;
const RESULT_NAMES: Record<SpotEnd['result'], string> = { clear: '돌파', down: '쓰러짐', timeout: '시간 초과', time: '끝까지 버팀', quit: '도중에 끝냄' };
/** 가장 아팠던 공격을 보여 주는 수 */
const TOP_ATTACKS = 3;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 장면 바로가기가 끝난 뒤의 평가 창. 점수는 플레이 로그에 남음 (고르지 않은 항목은 비움) */
export function showSpotReview(end: SpotEnd, title: string, go: (next: 'again' | 'next' | 'exit') => void): void {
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
    <div class="row"><button type="button" data-go="again">다시</button><button type="button" data-go="next">다음 장면</button><button type="button" data-go="exit">끝내기</button></div></form>`;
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
