import type { GameData } from '../core/data/gameData';
import { bossRushList, buildSpot, spotList, spotPhases, type SpotDef } from '../core/expedition/spots';
import type { MetaStore } from '../game/metaStore';
import type { ExpeditionScene } from '../game/scenes/ExpeditionScene';
import { esc, rushTable, showRushResult, showRushSummary, showRushWait, showSpotReview, type RushRow } from './spotReview';

/** 만들기 전에 '준비 중'이 화면에 그려질 틈 (ms) */
const PAINT_MS = 50;
/** 자동으로 이어 갈 때 보스마다 결과를 보여 주는 시간 (초) */
const AUTO_RESULT_SECONDS = 2.5;

/**
 * 디버그 패널 '장면 바로가기': 보고 싶은 보스·구간으로 바로 감. 강화 상태는 페이싱 시뮬레이션이 그 장면을 처음 넘는 다이브의 것.
 * 실제 진행은 바뀌지 않고, 끝나면 평가 창(spotReview)이 뜸
 */
export class SpotPanel {
  private skillId: string;
  private phase = 0;
  private notice = '';
  /** 보스 일괄 테스트: 다음에 할 보스 차례와 지금까지의 결과 (보스마다 마지막 도전) */
  private rush: { skillId: string; at: number; rows: Map<string, RushRow>; auto: boolean } | null = null;

  constructor(
    private readonly data: GameData,
    private readonly meta: MetaStore,
    private readonly scene: ExpeditionScene,
    private readonly rerender: () => void,
  ) {
    this.skillId = meta.file.mainSkills[0]!;
  }

  render(): string {
    const file = this.meta.baseFile;
    const groups = new Map<string, SpotDef[]>();
    for (const d of spotList(file)) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
    const maxPhase = Math.max(...spotList(file).map((d) => spotPhases(file, d)));
    const option = (value: string | number, label: string, on: boolean) => `<option value="${value}"${on ? ' selected' : ''}>${esc(label)}</option>`;
    const bosses = bossRushList(file);
    const rush = this.rush;
    const rushHtml = `<h4>보스 일괄 테스트</h4><p><button data-rush="start">보스 전부 이어서 (${bosses.length})</button> <button data-rush="auto">보스 전부 자동으로 이어서</button>${
      rush && rush.at < bosses.length ? ` <button data-rush="resume">${rush.at + 1}번째부터 이어서 · ${esc(bosses[rush.at]!.name)} · ${esc(this.data.skills.get(rush.skillId)!.name)}</button>` : ''
    }</p><p class="muted">깊이 순으로 하나씩, 보스마다 처음 만날 때의 강화 상태 · 보스마다 평가 창 · '끝내기' 뒤에도 그 보스부터 이어서 가능<br>자동: 자동 조종이 싸우고, 이기든 지든 평가 창 없이 다음 보스로 · 여기서는 싸우는 중에도 자동 조종 [V]를 켜고 끌 수 있음</p>${rush?.rows.size ? rushTable([...rush.rows.values()]) : ''}`;
    return `<section><h3>장면 바로가기</h3>
      <p class="muted">보고 싶은 곳부터 바로 시작 · 그곳을 처음 넘을 때쯤의 강화 상태 · 실제 진행은 바뀌지 않음 · 끝나면 1~5점 평가 (플레이 로그에 남음)</p>
      <p>스킬 <select data-spot-set="skill">${file.mainSkills.map((id) => option(id, this.data.skills.get(id)!.name, id === this.skillId)).join('')}</select>
        보스 단계 <select data-spot-set="phase">${Array.from({ length: maxPhase }, (_, i) => option(i, `${i + 1}단계부터`, i === this.phase)).join('')}</select></p>
      ${this.notice || this.meta.trial ? `<p><b>${esc(this.notice || '장면 진행 중 (실제 진행은 저장되어 있음)')}</b></p>` : ''}
      ${rushHtml}
      ${[...groups].map(([name, list]) => `<h4>${esc(name)}</h4><p>${list.map((d) => `<button data-spot="${d.id}">${esc(d.name)}</button>`).join(' ')}</p>`).join('')}</section>`;
  }

  change(el: HTMLSelectElement): void {
    if (el.dataset.spotSet === 'skill') this.skillId = el.value;
    else this.phase = Number(el.value);
  }

  start(id: string): void {
    const file = this.meta.baseFile;
    const list = spotList(file);
    const def = list.find((d) => d.id === id)!;
    const phase = Math.min(this.phase, spotPhases(file, def) - 1);
    const skillId = this.skillId;
    if (this.meta.expedition && !this.meta.trial) return this.say('진행 중인 다이브를 로그아웃한 뒤에 쓸 수 있습니다');
    this.say(`${def.name} 준비 중… (뒤쪽 장면은 10초쯤)`);
    setTimeout(() => {
      try {
        const build = buildSpot(this.data, file, this.meta.ladders, def, skillId);
        this.notice = '';
        const title = `${def.name}${phase ? ` · ${phase + 1}단계부터` : ''} · ${this.data.skills.get(skillId)!.name}`;
        this.scene.playSpot(build, phase, title, (end) =>
          showSpotReview(end, title, (next) => {
            if (next === 'exit') return this.scene.leaveSpot();
            this.start(next === 'again' ? id : list[(list.indexOf(def) + 1) % list.length]!.id);
          }),
        );
      } catch (e) {
        this.say(String(e instanceof Error ? e.message : e));
      }
    }, PAINT_MS);
  }

  /** 보스 일괄 테스트: 모든 보스를 깊이 순으로 이어서. auto = 자동 조종으로 끝까지, resume = 멈춘 보스부터 (그때의 스킬과 방식으로) */
  startRush(mode: 'start' | 'auto' | 'resume'): void {
    if (this.meta.expedition && !this.meta.trial) return this.say('진행 중인 다이브를 로그아웃한 뒤에 쓸 수 있습니다');
    if (mode !== 'resume' || !this.rush) this.rush = { skillId: this.skillId, at: 0, rows: new Map(), auto: mode === 'auto' };
    this.playRush();
  }

  private playRush(): void {
    const rush = this.rush!;
    const file = this.meta.baseFile;
    const bosses = bossRushList(file);
    const def = bosses[rush.at];
    const leave = () => {
      this.scene.leaveSpot();
      this.rerender();
    };
    if (!def) return showRushSummary([...rush.rows.values()], leave);
    const order = `${rush.at + 1}/${bosses.length}`;
    showRushWait(`보스 ${order} · ${def.name} 준비 중…`);
    setTimeout(() => {
      try {
        const build = buildSpot(this.data, file, this.meta.ladders, def, rush.skillId);
        const title = `보스 ${order} · ${def.name} · ${this.data.skills.get(rush.skillId)!.name}`;
        this.notice = '';
        document.getElementById('spot-review')?.remove();
        this.scene.playSpot(build, 0, title, (end) => {
          rush.rows.set(def.id, { name: def.name, end });
          const review = () =>
            showSpotReview(
              end,
              title,
              (next) => {
                if (next === 'exit') return leave();
                if (next === 'next') rush.at++;
                this.playRush();
              },
              rush.at + 1 < bosses.length ? '다음 보스' : '결과 보기',
            );
          // 자동: 결과만 잠깐 보여 주고 다음 보스로. 메뉴로 끝냈으면 평가 창에서 고름
          if (!rush.auto || end.result === 'quit') return review();
          showRushResult(
            end,
            title,
            AUTO_RESULT_SECONDS,
            () => {
              rush.at++;
              this.playRush();
            },
            review,
          );
        }, rush.auto);
      } catch (e) {
        document.getElementById('spot-review')?.remove();
        this.scene.leaveSpot();
        this.say(String(e instanceof Error ? e.message : e));
      }
    }, PAINT_MS);
  }

  private say(text: string): void {
    this.notice = text;
    this.rerender();
  }
}
