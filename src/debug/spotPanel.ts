import type { GameData } from '../core/data/gameData';
import { buildSpot, spotList, spotPhases, type SpotDef } from '../core/expedition/spots';
import type { MetaStore } from '../game/metaStore';
import type { ExpeditionScene } from '../game/scenes/ExpeditionScene';
import { showSpotReview } from './spotReview';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** 만들기 전에 '준비 중'이 화면에 그려질 틈 (ms) */
const PAINT_MS = 50;

/**
 * 디버그 패널 '장면 바로가기': 보고 싶은 보스·구간으로 바로 감. 강화 상태는 페이싱 시뮬레이션이 그 장면을 처음 넘는 다이브의 것.
 * 실제 진행은 바뀌지 않고, 끝나면 평가 창(spotReview)이 뜸
 */
export class SpotPanel {
  private skillId: string;
  private phase = 0;
  private notice = '';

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
    return `<section><h3>장면 바로가기</h3>
      <p class="muted">보고 싶은 곳부터 바로 시작 · 그곳을 처음 넘을 때쯤의 강화 상태 · 실제 진행은 바뀌지 않음 · 끝나면 1~5점 평가 (플레이 로그에 남음)</p>
      <p>스킬 <select data-spot-set="skill">${file.mainSkills.map((id) => option(id, this.data.skills.get(id)!.name, id === this.skillId)).join('')}</select>
        보스 단계 <select data-spot-set="phase">${Array.from({ length: maxPhase }, (_, i) => option(i, `${i + 1}단계부터`, i === this.phase)).join('')}</select></p>
      ${this.notice || this.meta.trial ? `<p><b>${esc(this.notice || '장면 진행 중 (실제 진행은 저장되어 있음)')}</b></p>` : ''}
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

  private say(text: string): void {
    this.notice = text;
    this.rerender();
  }
}
