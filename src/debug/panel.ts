import { backgroundSound, toggleBackgroundSound } from '../game/background';
import { clearPlayLog, playLogEntries, playLogText, savePlayLog } from '../game/playLog';
import { BEHAVIORS } from '../core/combat/behaviors';
import { evaluate, type Evaluation } from '../core/combat/evaluate';
import type { GameData } from '../core/data/gameData';
import type { SkillStatId, UltimateCore } from '../core/data/types';
import { longestGap, simulateCampaign, type RunTrace } from '../core/expedition/pacing';
import { count, expeditionModifiers, formStep, graduateDepth, lineMax, setupState, setupTree, soulBonus, type Dir } from '../core/expedition/state';
import { emptySkillProgress, graduate, skillProgress, unlockAutomation } from '../core/meta/meta';
import { newKernel } from '../core/meta/kernel';
import { describeModifier, STAT_NAMES, tagName } from '../core/modifiers/describe';
import type { AppliedModifier, Stage } from '../core/modifiers/pipeline';
import { SKILL_STAT_IDS } from '../core/modifiers/statRules';
import { audioConfig, isMuted, playSfx, toggleMute } from '../game/audio';
import { isMusicOff, musicConfig, previewMusic, refreshMusic, toggleMusic } from '../game/music';
import type { MetaStore } from '../game/metaStore';
import type { ExpeditionScene } from '../game/scenes/ExpeditionScene';
import { SpotPanel } from './spotPanel';

/** 이 게임이 브라우저 저장소에 쓰는 키의 접두사 (진행도 완전 초기화에서 모두 지움) */
const STORAGE_PREFIX = 'projectone.';
/** 패널 접기 버튼이 보내는 이벤트 (main.ts가 받아 패널을 닫음) */
export const TOGGLE_PANEL_EVENT = 'projectone:toggle-panel';
/** 디버그 지급량: 기 +, 검혼 + */
const KI_GIFT = 1000;
const SOUL_GIFT = 100;
/** 페이싱 시뮬레이션 출정 수 (디버그 패널) */
const PACING_RUNS = 26;

/**
 * 디버그 패널 (순수 HTML, v2).
 * 출정 상태(기·깊이·라인 개수)와 영구 진행(검혼·트리)을 바로 바꾸고, 훈련장 세팅(스킬·방향·형태 단계)을 고르고,
 * 페이싱 시뮬레이션(큰 순간 시각표·벽 깊이·출정별 빨라짐)을 돌리고, 지금 화면의 최종 수치와 적용된 수정자를 확인합니다.
 * 구매·깊이·트리가 바뀔 때만 다시 그림 (처치마다 그리지 않음).
 */

const STAGE_NAMES: Record<Stage, string> = { global: '범용', tag: '태그', skill: '스킬 전용', behavior: '형태 변화' };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (x: number, digits = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(digits));
const int = (x: number) => Math.round(x).toLocaleString('en-US');

const SOURCE_KINDS: Record<AppliedModifier['source']['kind'], string> = {
  line: '구매',
  milestone: '마일스톤',
  form: '형태',
  tree: '코어 트리',
  soul: '코어 누적',
  scale: '축척',
  surge: '소탕 기세',
  essence: '펌웨어',
  debug: '디버그',
};

function sourceLabel(a: AppliedModifier): string {
  return `${SOURCE_KINDS[a.source.kind]} · ${a.source.name}`;
}

function renderCombatPower(data: GameData, ev: Evaluation): string {
  const tables = ev.scenarios
    .map((sc) => {
      const rows = sc.rotation.usage
        .map((u) => {
          const name = data.skills.get(u.skillId)!.name;
          return `<tr><td>${esc(name)}</td><td>${int(sc.damagePerCast[u.skillId]!)}</td>
            <td>${num(u.castsPerSecond, 3)}</td><td>${num(u.timeShare * 100, 1)}%</td><td>${int(u.dps)}</td></tr>`;
        })
        .join('');
      const isCp = sc.scenario.id === data.raw.scenarios.combatPowerScenario;
      return `<h4>${esc(sc.scenario.name)}${isCp ? ' (전투력 기준)' : ''}: DPS ${int(sc.rotation.dps)}</h4>
        <table><tr><th>스킬</th><th>1회 피해</th><th>시전/초</th><th>시간</th><th>DPS</th></tr>${rows}</table>`;
    })
    .join('');
  const u = ev.ultimate;
  const file = data.raw.ultimates;
  const ult = u
    ? `<p><b>궁극기 [R] ${esc(u.def.name)}</b>${u.isBase ? ' <span class="muted">(기본 궁극기)</span>' : ''} <span class="focus">${u.def.type === 'single' ? '단일' : `다수 (최대 ${file.multiTargets}마리)`}</span><br>
      <span class="muted">${esc(u.def.description)}</span><br>
      대상 하나당 피해 ${int(u.damage)} (전투력 × ${u.burstSeconds}초) · 사거리 ${file.range} · ${ultimatePatternText(u.def)} · 쿨타임 ${file.cooldown}초 · 전투력 계산에 포함하지 않음</p>`
    : `<p class="muted">궁극기 [R]: 형태 사다리 극의(4단계)에서 열림 (프로토타입 2)</p>`;
  return `<section><h3>전투력 <span class="big">${int(ev.combatPower)}</span></h3>
    <p class="muted">공격력 ${int(ev.character.attack)} · 무한 시간 기준 최적 로테이션</p>${ult}${tables}</section>`;
}

function renderSkill(data: GameData, ev: Evaluation, skillId: string): string {
  const s = ev.skills.find((x) => x.skillId === skillId)!;
  const skill = data.skills.get(skillId)!;
  const statRows = SKILL_STAT_IDS.map((id: SkillStatId) => {
    const changed = Math.abs(s.stats[id] - s.base[id]) > 1e-9;
    return `<tr class="${changed ? 'changed' : ''}"><td>${STAT_NAMES[id]}</td><td>${num(s.base[id])}</td><td>${num(s.stats[id])}</td></tr>`;
  }).join('');
  const behaviors =
    s.behaviors.length === 0
      ? '<p class="muted">형태 변화 없음</p>'
      : '<ul>' +
        s.behaviors
          .map((b) => {
            const params = Object.entries(b.params).map(([k, v]) => `${k} ${num(v)}`).join(', ');
            return `<li><b>${BEHAVIORS[b.type].name}</b> (${params}) <small class="muted">← ${esc(b.sources.join(', '))}</small></li>`;
          })
          .join('') +
        '</ul>';
  const mods =
    s.applied.length === 0
      ? '<p class="muted">적용된 수정자 없음</p>'
      : '<table><tr><th>단계</th><th>효과</th><th>출처</th></tr>' +
        s.applied
          .map(
            (a) => `<tr class="${a.active ? '' : 'inactive'}"><td>${STAGE_NAMES[a.stage]}</td>
              <td>${esc(describeModifier(data, a.def))}${a.active ? '' : ` <small>(비활성: ${esc(a.reason ?? '')})</small>`}</td>
              <td>${esc(sourceLabel(a))}</td></tr>`,
          )
          .join('') +
        '</table>';
  const tags = skill.tags.map((t) => tagName(data, t)).join(', ');
  return `<section><h3>${esc(skill.name)} <small class="muted">${esc(tags)}</small></h3>
    <table><tr><th>능력치</th><th>기본</th><th>최종</th></tr>${statRows}</table>
    <h4>형태 변화</h4>${behaviors}<h4>수정자</h4>${mods}</section>`;
}

/** 궁극기 동작 요약 (패턴마다) */
function ultimatePatternText(u: UltimateCore): string {
  const p = u.pattern;
  if (!p) return `${u.hits}번에 나누어 ${num(u.duration!)}초`;
  const finish = (share: number) => `마무리 ${Math.round(share * 100)}%`;
  switch (p.type) {
    case 'buff':
      return `버프 ${num(p.duration)}초: 스킬을 쓸 때마다 추가 타격, 끝날 때 ${finish(p.finishShare)} (쌓은 만큼)`;
    case 'rush':
      return `질주: 기본 돌진의 ${num(p.speedScaleStart)}배 → ${num(p.speedScale)}배로 빨라지며 ${p.passes}${u.type === 'single' ? '번 관통' : '바퀴'}, ${finish(p.finishShare)}`;
    case 'timestop':
      return p.cycles > 1
        ? `시간 정지 ${p.cycles}번 (${num(p.cycleInterval)}초마다 ${num(p.freeze)}초씩): 풀릴 때마다 사거리 안 적에게 피해 (그동안 자유)`
        : `시간 정지 ${num(p.freeze)}초: 대상을 꿰뚫고 지나간 뒤, 풀리는 순간 피해 전부`;
    case 'transform':
      return `변신 ${num(p.duration)}초: ${num(p.tickInterval)}초마다 사거리 안을 벰, ${finish(p.finishShare)} (맞힌 만큼)`;
    case 'dance':
      return `윤무 ${num(p.duration)}초: 대상 둘레를 ${num(p.revolutions)}바퀴 돌며 ${p.hits}번 벰, ${finish(p.finishShare)}`;
    case 'volley':
      return `연사: 검기 ${p.shots}발(점점 빠르게) + 거대 검기 ${finish(p.finishShare)}`;
    case 'cascade':
      return `연쇄 분열 ${num(p.duration)}초: ${num(p.interval)}초마다 거대 검기 → 갈라짐 → 다시 갈라짐 (그동안 자유, 사거리 안일 때만)`;
    case 'crescendo':
      return `가속 연타 ${p.hits}회 (${num(p.intervalStart)}초 → ${num(p.intervalEnd)}초 간격), ${finish(p.finishShare)}`;
    case 'rain':
      return `낙하 ${num(p.duration)}초: ${num(p.interval)}초마다 찌르기, ${finish(p.finishShare)} (그동안 자유, 사거리 안일 때만)`;
    case 'summon':
      return `소환 ${num(p.duration)}초: ${num(p.interval)}초마다 비검이 벰, ${finish(p.finishShare)} (그동안 자유, 사거리 안일 때만)`;
    case 'formation':
      return `검진: 비검 고리 ${p.waves.join('·')}자루가 조여 들어 꽂힌 뒤 거대 검 ${finish(p.finishShare)}`;
    case 'phantom':
      return `분신 질주 ${num(p.duration)}초: ${num(p.interval)}초마다 적마다 분신이 꿰뚫음, ${finish(p.finishShare)} (그동안 자유, 사거리 안일 때만)`;
  }
}

/** 훈련장 세팅 고르기 (스킬·방향·형태 단계·각인·연사 최대) */
interface TrainingSel {
  skillId: string;
  dir: Dir;
  step: number;
  engrave: boolean;
  rapid: boolean;
}

/** 출정 패널: 지금 출정 상태와 치트 */
function renderExpedition(data: GameData, meta: MetaStore): string {
  const ex = meta.expedition;
  if (!ex) return '<section><h3>다이브</h3><p class="muted">다이브 중이 아님 (로그아웃 화면에서 다이브 [Enter])</p></section>';
  const lines = ex.file.lines
    .map((l) => {
      const n = count(ex.state, l.id);
      const max = lineMax(ex.file, l, ex.tree);
      return `<tr><td>${esc(l.name)}</td><td><input type="number" min="0" data-line="${l.id}" value="${n}" style="width:5em"></td><td class="muted">${max === undefined ? '' : `최대 ${max}`}</td></tr>`;
    })
    .join('');
  const step = (d: Dir) => formStep(ex.file, ex.state, ex.tree, d);
  return `<section><h3>다이브 · ${esc(data.skills.get(ex.state.skillId)?.name ?? ex.state.skillId)}</h3>
    <p>깊이 ${ex.state.depth} (최고 ${ex.state.maxDepth}) · 처치 ${Math.floor(ex.state.kills)}/${ex.killsNeeded()}${ex.marching() ? ' (질주)' : ''} · 데이터 ${int(ex.state.ki)} · 지금 ${ex.state.dir === 'a' ? '결투' : '소탕'} 형태 · 진화 소탕 ${step('b')}·결투 ${step('a')}단계 · ${num(ex.state.time / 60, 1)}분</p>
    <p><button data-action="ki">데이터 +${KI_GIFT}</button> <button data-action="ki10">데이터 ×10</button>
      <button data-action="depth" data-n="1">깊이 +1</button> <button data-action="depth" data-n="5">+5</button> <button data-action="depth" data-n="-5">-5</button>
      <button data-action="elite" title="다음 프레임에 정예 무리 (깊이 ${ex.file.elites.fromDepth}부터, 앞 정예가 남아 있거나 방화벽 중이면 안 나옴)">정예 무리 부르기</button>
     </p>
    <table><tr><th>라인</th><th>개수</th><th></th></tr>${lines}</table>
    <p><button data-action="set-lines">라인 개수 적용</button> <button data-action="reset-cd">스킬 쿨 초기화</button></p></section>`;
}

/** 영구 진행 패널: 지금 주력 스킬의 검혼·트리·기록, 치트, 초기화 */
function renderMeta(data: GameData, meta: MetaStore): string {
  const s = meta.state;
  const p = skillProgress(s, s.current);
  const tree = meta.file.tree.map((n) => `${esc(n.name)} ${p.tree[n.id] ?? 0}/${n.maxLevel}`).join(' · ');
  return `<section><h3>영구 진행 · ${esc(data.skills.get(s.current)?.name ?? s.current)}</h3>
    <p>코어 ${int(p.soul)} · 누적 ${int(p.soulEarned)} (피해 ×${num(soulBonus(meta.file, p.soulEarned))}) · 최고 깊이 ${p.bestDepth} · 다이브 ${p.runs}번</p>
    <p class="muted">트리: ${tree}</p>
    <p class="muted">자동화: ${s.automation.length ? s.automation.join(', ') : '없음'}</p>
    <p class="muted">업로드: ${s.graduated.length ? s.graduated.map((id) => esc(meta.file.inheritance.essences[id]?.name ?? id)).join(', ') : '업로드 없음'} · 계정 피해 ×${num(Math.pow(meta.file.inheritance.accountMult, s.graduated.length))}</p>
    <p><button data-action="grad-ready" title="지금 스킬의 최고 깊이를 업로드 깊이로, 극의 해금 노드를 삼 (로그아웃 화면에서 업로드 버튼이 켜짐)">업로드 조건 채우기</button> <button data-action="grad-next" title="아직 업로드하지 않은 스킬 하나를 조건을 채워 업로드 (업로드 판·혼종 칸 확인용)">펌웨어 하나 더</button> <button data-action="grad-reset">업로드 초기화</button> <button data-action="unlock-toggle" title="커널 게이트(펌웨어를 다 모은 뒤의 보스)를 잡은 것으로/안 잡은 것으로">2단계 해금 ${s.unlocks.length ? '✓' : '✗'}</button></p>
    <p class="muted">커널: 포인트 ◈${s.kernel.points} (번 합 ${s.kernel.earned}) · 리부트 ${s.kernel.reboots}번 · 트리 ${esc(Object.entries(s.kernel.tree).map(([id, lv]) => `${id} ${lv}`).join(', ') || '없음')} · 프로그램 ${esc(s.kernel.program ?? '없음')} · 계약 ${esc(s.kernel.contract ?? '없음')}</p>
    <p><button data-action="kernel-ready" title="2단계 해금 + 모든 스킬을 업로드한 상태로 (로그아웃 화면 커널 판 [K]에서 리부트)">리부트 조건 채우기</button> <button data-action="kernel-points">커널 포인트 +10</button> <button data-action="kernel-reboots" data-d="1" title="네트워크 변조 단계">리부트 수 +1</button> <button data-action="kernel-reboots" data-d="-1">리부트 수 -1</button> <button data-action="kernel-fresh" title="계약을 다시 고를 수 있게 (리부트 직후 상태)">바퀴 시작 상태로</button> <button data-action="kernel-reset">커널 초기화</button></p>
    <p class="muted">도전 다이브${s.challenge ? ` (다음 다이브: ${esc(meta.baseFile.challenges.list.find((c) => c.id === s.challenge)?.name ?? s.challenge)})` : ''}: ${meta.baseFile.challenges.list.map((c) => `<button data-action="challenge-toggle" data-id="${esc(c.id)}" title="${esc(`${c.desc} · 목표 깊이 ${c.goalDepth} · 보상: ${c.rewardDesc}`)}">${esc(c.name)} ${s.challengesDone.includes(c.id) ? '✓' : '✗'}</button>`).join(' ')} <span class="muted">(누르면 달성/미달성, 펌웨어 7개 뒤 로그아웃 화면 [H])</span></p>
    <p class="muted">비축 사이클(저장 시간) ${int(meta.flux.bank / 60)}분 / ${int(meta.baseFile.flux.capSeconds / 60)}분 <button data-action="flux-add" title="다이브의 기록 구간에서 오버클럭(배속)으로 씀">저장 시간 +1시간</button></p>
    <p><button data-action="soul">코어 +${SOUL_GIFT}</button> <button data-action="soul10">코어 ×10</button> <button data-action="earned">누적 코어 +${SOUL_GIFT}</button>
      <button data-action="tree-all">트리 전부 해금</button> <button data-action="auto-all">자동화 전부 해금</button></p>
    <p><button data-action="meta-reset">영구 진행 초기화</button> <button data-action="wipe-all" class="danger">진행도 완전 초기화</button></p></section>`;
}

/** 창이 뒤에 있거나 탭이 가려졌을 때 소리를 낼지 (src/game/background.ts) */
function renderBackgroundSound(): string {
  const now = backgroundSound();
  const button = (value: boolean, label: string) => `<button data-action="background-sound" data-on="${value ? 1 : 0}"${now === value ? ' class="on"' : ''}>${label}</button>`;
  return `<section><h3>백그라운드 소리</h3><p>${button(true, '들리기')} ${button(false, '안 들리기')} <span class="muted">다른 창이나 탭을 보는 동안</span></p></section>`;
}

/** 플레이 로그: 기록 수와 내려받기·복사·지우기 (src/game/playLog.ts) */
function renderPlayLog(): string {
  const list = playLogEntries();
  const dives = list.filter((e) => e.type === 'diveStart').length;
  return `<section><h3>플레이 로그</h3>
    <p class="muted">기록 ${list.length}개 · 다이브 ${dives}번 · 다이브 시작/끝, 깊이·방화벽·쓰러짐·구매·구르기·궁극기·오버클럭, 5초마다 상태, 로그아웃 화면의 모든 변경. 진행도 초기화에도 남음</p>
    <p><button data-action="log-download">내려받기 (.jsonl)</button> <button data-action="log-copy">복사</button> <button data-action="log-clear">지우기</button></p></section>`;
}

/** 효과음: 음소거와 소리마다 들어 보기 (data/audio.json) */
function renderAudio(): string {
  const buttons = Object.keys(audioConfig.sounds)
    .map((id) => `<button data-action="sfx" data-id="${esc(id)}" title="${esc(audioConfig.sounds[id]!.prompt)}">${esc(id)}</button>`)
    .join(' ');
  return `<section><h3>효과음</h3>
    <p><button data-action="sfx-mute">${isMuted() ? '효과음 켜기' : '효과음 끄기'}</button> <span class="muted">전체 음량 ${audioConfig.master} · 눌러서 들어 보기 (최소 간격 안에는 다시 나지 않음)</span></p>
    <p>${buttons}</p>
    <p><button data-action="music-toggle">${isMusicOff() ? '배경 음악 켜기' : '배경 음악 끄기'}</button> <span class="muted">배경 음악 음량 ${musicConfig.volume} · 곡 바뀜 ${musicConfig.fadeMs}ms · 눌러서 들어 보기</span></p>
    <p>${Object.entries(musicConfig.tracks)
      .map(([id, t]) => `<button data-action="music" data-id="${esc(id)}" title="${esc(id)} · 음량 ${t.volume}">♪ ${esc(t.name)}</button>`)
      .join(' ')} <button data-action="music" data-id="">원래 곡으로</button></p></section>`;
}

/** 훈련장 세팅 패널 */
function renderTraining(data: GameData, sel: TrainingSel): string {
  const skills = data.raw.classDef.skills.map((id) => `<option value="${id}"${id === sel.skillId ? ' selected' : ''}>${esc(data.skills.get(id)!.name)}</option>`).join('');
  const steps = [0, 1, 2, 3].map((n) => `<option value="${n}"${n === sel.step ? ' selected' : ''}>${n}</option>`).join('');
  return `<section><h3>훈련장 세팅</h3>
    <p>스킬 <select data-train="skillId">${skills}</select> 방향 <select data-train="dir"><option value="a"${sel.dir === 'a' ? ' selected' : ''}>a</option><option value="b"${sel.dir === 'b' ? ' selected' : ''}>b</option></select>
      형태 단계 <select data-train="step">${steps}</select>
      <label><input type="checkbox" data-train="engrave"${sel.engrave ? ' checked' : ''}> 각인</label>
      <label><input type="checkbox" data-train="rapid"${sel.rapid ? ' checked' : ''}> 연사 최대</label></p>
    <p><button data-action="train-apply">훈련장에 적용</button> <span class="muted">(훈련장 = 로그아웃 화면 [T], 모든 스킬을 함께 씀)</span></p></section>`;
}

function renderTrace(t: RunTrace): string {
  return `<tr><td>${t.run}</td><td>${num(t.time / 60, 1)}분</td><td>${t.maxDepth}</td><td>${int(t.soul)}</td><td>소 ${t.formSteps.b} · 결 ${t.formSteps.a}</td><td>${num(longestGap(t) / 60, 1)}분</td></tr>`;
}

/** 페이싱 시뮬레이션 결과 */
function renderPacing(html: string): string {
  return `<section><h3>페이싱 시뮬레이션</h3><p><button data-action="pacing">실행 (다이브 ${PACING_RUNS}번)</button></p>${html}</section>`;
}

/**
 * meta: 영구 진행 저장과 진행 중인 출정 (바뀌면 다시 그림), scene: 출정·훈련장 화면 (디버그 동작)
 */
export function mountDebugPanel(root: HTMLElement, data: GameData, meta: MetaStore, scene: ExpeditionScene): void {
  let pacingHtml = '<p class="muted">전투 없이 이론 DPS로 다이브·로그아웃·코어 트리를 되풀이합니다 (data/expedition.json pacing의 효율로).</p>';
  const train: TrainingSel = { skillId: meta.file.mainSkills[0]!, dir: 'a', step: 0, engrave: false, rapid: false };

  const spots: SpotPanel = new SpotPanel(data, meta, scene, () => render());

  const render = () => {
    const ev = scene.currentEvaluation() ?? evaluate(data, []);
    root.innerHTML = [
      '<h2 class="panel-title">디버그 패널 <button data-action="collapse-panel" class="collapse" title="접기 (P)">접기 ▶</button></h2>',
      renderBackgroundSound(),
      renderPlayLog(),
      spots.render(),
      renderExpedition(data, meta),
      renderMeta(data, meta),
      renderTraining(data, train),
      renderPacing(pacingHtml),
      renderAudio(),
      renderCombatPower(data, ev),
      ...ev.skills.map((s) => renderSkill(data, ev, s.skillId)),
    ].join('');
  };
  meta.subscribe(render);

  const withExpedition = (fn: (ex: NonNullable<MetaStore['expedition']>) => void) => {
    const ex = meta.expedition;
    if (!ex) return;
    fn(ex);
    scene.debugRefresh();
  };
  const setSkill = (change: (p: ReturnType<typeof emptySkillProgress>) => ReturnType<typeof emptySkillProgress>) => {
    const s = meta.state;
    meta.set({ ...s, skills: { ...s.skills, [s.current]: change(skillProgress(s, s.current)) } });
  };

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.spotSet) return spots.change(el as HTMLSelectElement);
    const key = el.dataset.train as keyof TrainingSel | undefined;
    if (!key) return;
    if (key === 'engrave' || key === 'rapid') train[key] = (el as HTMLInputElement).checked;
    else if (key === 'step') train.step = Number(el.value);
    else if (key === 'dir') train.dir = el.value as Dir;
    else train.skillId = el.value;
  });
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const action = t.dataset.action;
    if (t.dataset.rush) return spots.startRush(t.dataset.rush as 'start' | 'auto' | 'resume');
    if (t.dataset.spot) return spots.start(t.dataset.spot);
    if (action === 'sfx') return playSfx(scene, t.dataset.id!);
    if (action === 'sfx-mute') {
      toggleMute();
      refreshMusic();
      return render();
    }
    if (action === 'background-sound') {
      if ((t.dataset.on === '1') !== backgroundSound()) toggleBackgroundSound();
      return render();
    }
    if (action === 'music') return previewMusic(t.dataset.id || null);
    if (action === 'music-toggle') {
      toggleMusic();
      return render();
    }
    if (!action) return;
    if (action === 'log-download') {
      savePlayLog(true);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([playLogText()], { type: 'application/x-ndjson' }));
      a.download = `oneskill-playlog-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
      a.click();
      URL.revokeObjectURL(a.href);
      return;
    }
    if (action === 'log-copy') {
      void navigator.clipboard.writeText(playLogText()).then(() => alert('플레이 로그를 복사했습니다.'), () => alert('복사하지 못했습니다. 내려받기를 써 주세요.'));
      return;
    }
    if (action === 'log-clear') {
      if (confirm('플레이 로그를 모두 지웁니다.')) clearPlayLog();
      return render();
    }
    if (action === 'collapse-panel') {
      window.dispatchEvent(new CustomEvent(TOGGLE_PANEL_EVENT));
    } else if (action === 'reset-cd') {
      scene.resetCooldowns();
    } else if (action === 'ki') {
      withExpedition((ex) => (ex.state = { ...ex.state, ki: ex.state.ki + KI_GIFT }));
    } else if (action === 'ki10') {
      withExpedition((ex) => (ex.state = { ...ex.state, ki: Math.max(KI_GIFT, ex.state.ki * 10) }));
    } else if (action === 'depth') {
      const ex = meta.expedition;
      if (ex) scene.debugJump(ex.state.depth + Number(t.dataset.n));
    } else if (action === 'elite') {
      const ex = meta.expedition;
      if (ex) ex.eliteKills = ex.file.elites.everyKills;
    } else if (action === 'set-lines') {
      withExpedition((ex) => {
        const counts = { ...ex.state.counts };
        for (const input of root.querySelectorAll<HTMLInputElement>('[data-line]')) counts[input.dataset.line!] = Math.max(0, Math.floor(Number(input.value) || 0));
        ex.state = { ...ex.state, counts };
      });
    } else if (action === 'grad-ready') {
      const inh = meta.file.inheritance;
      setSkill((p) => ({ ...p, bestDepth: Math.max(p.bestDepth, graduateDepth(meta.file)), tree: { ...p.tree, [inh.unlock]: 1 } }));
    } else if (action === 'grad-next') {
      const inh = meta.file.inheritance;
      const id = meta.file.mainSkills.find((x) => !meta.state.graduated.includes(x));
      if (id) {
        const p = skillProgress(meta.state, id);
        const ready = { ...meta.state, skills: { ...meta.state.skills, [id]: { ...p, bestDepth: Math.max(p.bestDepth, graduateDepth(meta.file)), tree: { ...p.tree, [inh.unlock]: 1 } } } };
        meta.set(graduate(meta.file, ready, id) ?? ready);
      }
    } else if (action === 'flux-add') {
      meta.addFlux(3600);
    } else if (action === 'challenge-toggle') {
      const id = t.dataset.id!;
      const done = meta.state.challengesDone;
      meta.set({ ...meta.state, challengesDone: done.includes(id) ? done.filter((x) => x !== id) : [...done, id], challenge: meta.state.challenge === id ? null : meta.state.challenge });
    } else if (action === 'unlock-toggle') {
      const ids = (meta.baseFile.gate.finals ?? []).map((x) => x.unlock).filter((x): x is string => !!x);
      meta.set({ ...meta.state, unlocks: meta.state.unlocks.length ? [] : ids });
    } else if (action === 'kernel-ready') {
      const inh = meta.file.inheritance;
      let st = { ...meta.state, unlocks: (meta.baseFile.gate.finals ?? []).map((x) => x.unlock).filter((x): x is string => !!x) };
      for (const id of meta.file.mainSkills) {
        if (st.graduated.includes(id)) continue;
        const p = skillProgress(st, id);
        const ready = { ...st, skills: { ...st.skills, [id]: { ...p, bestDepth: Math.max(p.bestDepth, graduateDepth(meta.file)), tree: { ...p.tree, [inh.unlock]: 1 } } } };
        st = graduate(meta.file, ready, id) ?? ready;
      }
      meta.set(st);
    } else if (action === 'kernel-points') {
      const k = meta.state.kernel;
      meta.set({ ...meta.state, kernel: { ...k, points: k.points + 10, earned: k.earned + 10 } });
    } else if (action === 'kernel-reboots') {
      const k = meta.state.kernel;
      meta.set({ ...meta.state, kernel: { ...k, reboots: Math.max(0, k.reboots + Number(t.dataset.d)) } });
    } else if (action === 'kernel-fresh') {
      meta.set({ ...meta.state, kernel: { ...meta.state.kernel, fresh: true } });
    } else if (action === 'kernel-reset') {
      meta.set({ ...meta.state, kernel: newKernel() });
    } else if (action === 'grad-reset') {
      meta.set({ ...meta.state, graduated: [], fusionSlots: [], fusionDouble: null });
    } else if (action === 'soul') {
      setSkill((p) => ({ ...p, soul: p.soul + SOUL_GIFT }));
    } else if (action === 'soul10') {
      setSkill((p) => ({ ...p, soul: Math.max(SOUL_GIFT, p.soul * 10) }));
    } else if (action === 'earned') {
      setSkill((p) => ({ ...p, soulEarned: p.soulEarned + SOUL_GIFT }));
    } else if (action === 'tree-all') {
      // 양자택일 묶음은 지금 켜진 노드(없으면 첫 노드)만
      setSkill((p) => ({
        ...p,
        tree: Object.fromEntries(
          meta.file.tree.map((n) => {
            const group = n.exclusive ? meta.file.tree.filter((x) => x.exclusive === n.exclusive) : [];
            const on = group.find((x) => (p.tree[x.id] ?? 0) > 0) ?? group[0];
            return [n.id, n.exclusive && on !== n ? 0 : n.maxLevel];
          }),
        ),
      }));
    } else if (action === 'auto-all') {
      meta.set(unlockAutomation(meta.state, meta.file.automation.map((a) => a.id), meta.file));
    } else if (action === 'meta-reset') {
      // 장면 중에는 장면의 진행만 있으므로 막음
      if (meta.trial) return alert('장면을 끝낸 뒤에 초기화할 수 있습니다.');
      if (confirm('영구 진행(코어·트리·기록·자동화)을 모두 지웁니다. 개발용입니다.')) meta.reset();
    } else if (action === 'wipe-all') {
      // 이 게임이 브라우저에 저장한 값(projectone.*: 진행, 숫자 단위, 이펙트 투명도, 패널 숨김, 외형)을 모두 지우고 새로 불러옴 → 처음 켠 상태
      if (confirm('진행도를 완전히 초기화합니다: 코어·트리·기록·자동화와 화면 설정까지 모두 지우고 페이지를 새로 불러옵니다. 되돌릴 수 없습니다.')) {
        try {
          for (const k of Object.keys(localStorage)) if (k.startsWith(STORAGE_PREFIX)) localStorage.removeItem(k);
        } catch {
          meta.reset();
        }
        location.reload();
      }
    } else if (action === 'train-apply') {
      const spec = { skillId: train.skillId, dir: train.dir, step: train.step, engrave: train.engrave, lines: train.rapid ? { rapid: meta.file.lines.find((l) => l.id === 'rapid')?.maxCount ?? 0 } : undefined };
      // 훈련장은 모든 스킬을 함께 씀 (세팅의 수정자는 출정과 같은 규칙으로)
      const mods = expeditionModifiers(meta.file, meta.ladders, setupState(meta.file, spec), setupTree(meta.file, spec));
      const all = evaluate(data, mods, { mainSkillId: spec.skillId, dir: spec.step > 0 ? spec.dir : undefined });
      scene.setTrainingEvaluation(all);
      render();
    } else if (action === 'pacing') {
      const rows = [0]
        .map(() => {
          const { traces } = simulateCampaign(data, meta.file, meta.ladders, PACING_RUNS, { skillId: meta.state.current });
          const t1 = traces[0]!;
          const moments = t1.moments.map((m) => `${num(m.t / 60, 1)} ${esc(m.label)}`).join(' · ');
          const reach100 = traces.find((t) => t.maxDepth >= 100);
          return `<p class="muted">첫 다이브 큰 순간: ${moments}</p>
            <p>깊이 100: ${reach100 ? `${reach100.run}번째 다이브 (누적 ${num(traces.slice(0, reach100.run).reduce((a, t) => a + t.time, 0) / 3600, 1)}시간)` : `${PACING_RUNS}번 안에 못 닿음`}</p>
            <table><tr><th>다이브</th><th>시간</th><th>최고 깊이</th><th>코어</th><th>진화 단계</th><th>최장 공백</th></tr>${traces.map(renderTrace).join('')}</table>`;
        })
        .join('');
      pacingHtml = rows;
      render();
    }
  });
  render();
}
