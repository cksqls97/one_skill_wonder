import { runBalanceChecks, runGradeChecks } from '../core/balance/checks';
import type { TuningReport } from '../core/balance/report';
import { BEHAVIORS } from '../core/combat/behaviors';
import type { Evaluation } from '../core/combat/evaluate';
import { emptyLoadout, resolveBuild, type GameData } from '../core/data/gameData';
import type { ItemGrades, Loadout, SkillStatId, UltimateCore } from '../core/data/types';
import { describeModifier, STAT_NAMES } from '../core/items/describe';
import { itemFocusLabel, setFocusLabel, tagName } from '../core/items/labels';
import { equip } from '../core/items/loadout';
import { seededRng, simulateFarming, simulatedKills, simulateProgression } from '../core/loot/simulate';
import type { AppliedModifier, Stage } from '../core/modifiers/pipeline';
import { SKILL_STAT_IDS } from '../core/modifiers/statRules';
import { unownedEquipped } from '../core/progress/progress';
import { summarizeRunLog } from '../core/progress/runLog';

import type { ProgressStore } from '../game/progressStore';

/** 이 게임이 브라우저 저장소에 쓰는 키의 접두사 (진행도 완전 초기화에서 모두 지움) */
const STORAGE_PREFIX = 'projectone.';
/** 패널 접기 버튼이 보내는 이벤트 (main.ts가 받아 패널을 닫음) */
export const TOGGLE_PANEL_EVENT = 'projectone:toggle-panel';

/**
 * 디버그 패널 (순수 HTML).
 * 장비를 바로 장착하고, 스킬별 최종 수치와 적용된 수정자 목록, 전투력, 밸런스 검증 결과를 확인합니다.
 * 장비가 바뀔 때만 다시 계산합니다.
 * 장비 상태는 파밍 저장(ProgressStore)과 같음: 여기서 끼는 것은 치트 장착(가지지 않은 아이템도 낌)이고 정비소에 "미소유"로 표시됨.
 */

const STAGE_NAMES: Record<Stage, string> = { global: '범용', tag: '태그', skill: '스킬 전용', behavior: '형태 변화' };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (x: number, digits = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(digits));
const int = (x: number) => Math.round(x).toLocaleString('en-US');

function sourceLabel(data: GameData, a: AppliedModifier): string {
  const s = a.source;
  const grade = s.grade ? ` · ${data.raw.grades.grades[s.grade]?.name ?? s.grade}` : '';
  const bt = s.breakthrough ? ` 돌파 ${s.breakthrough}` : '';
  const head = s.type === 'item' ? s.name : s.type === 'set' ? `${s.name} ${s.tier}피스` : `${s.name} 각성 (${s.pieces}부위)`;
  return head + grade + bt;
}

/** 게임 쪽 디버그 동작 (패널 버튼이 부름) */
export interface DebugActions {
  /** 스킬·궁극기 쿨타임 초기화 */
  resetCooldowns?: () => void;
}

/** 드랍 시뮬레이션 시도 횟수 (디버그 패널) */
const FARM_SIM_TRIALS = 200;
/** 등급 성장 시뮬레이션 시도 횟수 (한 번이 수백 판이라 적게) */
const PROGRESSION_TRIALS = 30;

/**
 * store: 파밍 저장. 장비 상태를 같이 쓰며(여기서 바꾸면 정비소·게임에도 반영), 저장이 바뀌면 다시 그림.
 * 최종 수치는 store.evaluation()을 씀 (게임 화면 전달은 main.ts가 store를 구독해서 함)
 */
export function mountDebugPanel(root: HTMLElement, data: GameData, store: ProgressStore, actions: DebugActions = {}): void {
  let balanceHtml = '<p class="muted">버튼을 누르면 data/balance.json 기준으로 검증합니다.</p>';
  let farmSimHtml = '';
  const setLoadout = (l: Loadout) => store.setLoadout(l);

  const render = () => {
    const loadout = store.state.loadout;
    const ev = store.evaluation();
    root.innerHTML = [
      '<h2 class="panel-title">디버그 패널 <button data-action="collapse-panel" class="collapse" title="접기 (P)">접기 ▶</button></h2>',
      renderFarm(data, store, farmSimHtml),
      renderRunLog(store),
      renderPresets(data),
      renderFinalShortcuts(data, loadout),
      renderSlots(data, loadout, store.state.grades),
      renderSets(data, ev),
      renderCombatPower(data, ev),
      ...ev.skills.map((s) => renderSkill(data, ev, s.skillId)),
      `<section><h3>밸런스 검증</h3><button data-action="balance">검증 실행</button>${balanceHtml}</section>`,
    ].join('');
  };
  store.subscribe(render);

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.dataset.farm) {
      farmSel[el.dataset.farm as keyof typeof farmSel] = el.value;
    } else if (el.dataset.grade) {
      // 등급 치트: 그 부위에 낀 아이템의 등급 (가지지 않은 아이템도)
      const id = store.state.loadout[el.dataset.grade];
      if (id) store.set({ ...store.state, grades: { ...store.state.grades, [id]: Number(el.value) } });
    } else if (el.dataset.action === 'grade-all') {
      const g = Number(el.value);
      const grades = { ...store.state.grades };
      for (const id of Object.values(store.state.loadout)) if (id) grades[id] = g;
      store.set({ ...store.state, grades });
    } else if (el.dataset.slot) {
      setLoadout(equip(data, store.state.loadout, el.dataset.slot, el.value || null));
    } else if (el.dataset.action === 'preset' && el.value) {
      setLoadout(resolveBuild(data, el.value));
    }
  });
  root.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).dataset.action;
    const build = (e.target as HTMLElement).dataset.build;
    if (action === 'collapse-panel') {
      // 패널 접기: 열고 닫기는 main.ts가 함 (오른쪽 끝 탭, P 키와 같음)
      window.dispatchEvent(new CustomEvent(TOGGLE_PANEL_EVENT));
    } else if (action === 'final' && build) {
      setLoadout(resolveBuild(data, build));
    } else if (action === 'reset-cd') {
      actions.resetCooldowns?.();
    } else if (action === 'clear') {
      setLoadout(emptyLoadout(data));
    } else if (action === 'farm-all') {
      store.set({ ...store.state, owned: [...data.items.keys()] });
    } else if (action === 'farm-own-equipped') {
      store.set({ ...store.state, owned: [...store.state.owned, ...unownedEquipped(store.state)] });
    } else if (action === 'farm-shards') {
      store.set({ ...store.state, shards: store.state.shards + FARM_SHARD_GIFT });
    } else if (action === 'wipe-all') {
      // 이 게임이 브라우저에 저장한 값(projectone.*: 진행, 숫자 단위, 이펙트 투명도, 패널 숨김)을 모두 지우고 새로 불러옴 → 처음 켠 상태
      if (confirm('진행도를 완전히 초기화합니다: 가진 아이템·등급·조각·프리셋·클리어 기록·목표 세팅과 화면 설정까지 모두 지우고 페이지를 새로 불러옵니다. 되돌릴 수 없습니다.')) {
        try {
          for (const key of Object.keys(localStorage)) if (key.startsWith(STORAGE_PREFIX)) localStorage.removeItem(key);
        } catch {
          // 저장소를 못 쓰면 진행만이라도 초기화
          store.reset();
        }
        location.reload();
      }
    } else if (action === 'farm-reset') {
      if (confirm('파밍 저장(가진 아이템, 조각, 프리셋, 클리어 기록)을 모두 지웁니다. 개발용입니다.')) store.reset();
    } else if (action === 'farm-sim') {
      const get = (name: string) => (root.querySelector(`[data-farm="${name}"]`) as HTMLSelectElement).value;
      const dungeon = store.dungeons.dungeons.find((d) => d.id === get('dungeon'))!;
      const difficulty = store.dungeons.difficulties.find((d) => d.id === get('difficulty'))!;
      const buildId = get('build');
      const targets = [...new Set(Object.values(resolveBuild(data, buildId)).filter((id): id is string => !!id))];
      const st = simulateFarming(data, store.dungeons, dungeon, difficulty, targets, FARM_SIM_TRIALS, seededRng(Date.now()));
      const plain = simulateFarming(data, store.dungeons, dungeon, difficulty, targets, FARM_SIM_TRIALS, seededRng(Date.now() + 1), { targetBoost: false });
      const buildName = data.raw.balance.builds.find((b) => b.id === buildId)?.name ?? buildId;
      const assume = dungeon.kind === 'sweep' ? `소탕전 처치 ${simulatedKills(dungeon)}마리(상자 구간 모두)` : '결투 보스 처치, 카드는 빠진 목표를 고름';
      // 등급 성장: 처음부터 이 던전만 돌며 단계를 올릴 때, 목표 9부위가 모두 그 등급 이상이 되기까지
      const grades = data.raw.grades.grades;
      const runs = Array.from({ length: PROGRESSION_TRIALS }, (_, i) => simulateProgression(data, store.dungeons, dungeon, targets, seededRng(Date.now() + 7 + i)).runsToGrade);
      const meanAt = (g: number) => runs.reduce((a, r) => a + (r[g] ?? Infinity), 0) / runs.length;
      const ladder = grades.map((g, i) => `${esc(g.name)} ${num(meanAt(i), 0)}`).join(' · ');
      farmSimHtml =
        `<p>${esc(buildName)} (${targets.length}부위) · ${esc(dungeon.name)} ${esc(difficulty.name)}: 목표로 고르면 평균 <b>${num(st.mean, 1)}판</b>, 중앙값 ${st.median}판, 최악 ${st.max}판 · 조각 교환으로 얻은 비율 ${num(st.exchangedShare * 100, 0)}% · 목표 없이 평균 ${num(plain.mean, 1)}판 <small class="muted">(${FARM_SIM_TRIALS}회, ${assume})</small></p>` +
        `<p>등급 성장 (이 던전만, 단계는 평균 등급 + 1, 조각은 교환 → 가장 낮은 부위 승급): 모든 부위가 그 등급 이상이 되기까지 평균 판 수<br>${ladder} <small class="muted">(${PROGRESSION_TRIALS}회)</small></p>`;
      render();
    } else if (action === 'balance') {
      const report = runBalanceChecks(data);
      const gradeChecks = runGradeChecks(data);
      const gradeFails = data.raw.grades.grades.slice(1).flatMap((g, i) => runBalanceChecks(data, i + 1).checks.filter((c) => !c.pass).map((c) => `${g.name}: ${c.name} · ${c.detail}`));
      const gradeOk = gradeChecks.every((c) => c.pass) && gradeFails.length === 0;
      balanceHtml =
        renderTuningReport(data, report.tuning) +
        `<h4>등급</h4><p class="${gradeOk ? 'pass' : 'fail'}">등급별 세팅 규칙 ${gradeFails.length === 0 ? '모든 등급 통과' : `실패 ${gradeFails.length}개`} · 등급 성장 ${gradeChecks.filter((c) => c.pass).length}/${gradeChecks.length}</p><ul class="checks">` +
        [...gradeFails.map((f) => `<li class="fail">✘ ${esc(f)}</li>`), ...gradeChecks.map((c) => `<li class="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✔' : '✘'} ${esc(c.name)}<br><small>${esc(c.detail)}</small></li>`)].join('') +
        '</ul>' +
        `<h4>검증 결과</h4><p class="${report.pass ? 'pass' : 'fail'}">${report.pass ? '전부 통과' : '실패 있음'} ` +
        `(${report.checks.filter((c) => c.pass).length}/${report.checks.length})</p><ul class="checks">` +
        report.checks
          .map((c) => `<li class="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✔' : '✘'} ${esc(c.name)}<br><small>${esc(c.detail)}</small></li>`)
          .join('') +
        '</ul>';
      render();
    }
  });

  render();
}

/** 디버그: 조각 지급 버튼 한 번에 주는 양 */
const FARM_SHARD_GIFT = 100;
/** 드랍 시뮬레이션 선택 (다시 그려도 유지) */
const farmSel: Record<'dungeon' | 'difficulty' | 'build', string> = { dungeon: '', difficulty: '', build: '' };

/** 파밍 저장 상태와 개발용 버튼, 드랍 시뮬레이션 */
/** 플레이 기록 요약 (던전·단계별): 실제 플레이로 승률·시간·이론 대비 DPS·목표 장비가 오른 판 비율 확인 (슈라이버 지표) */
function renderRunLog(store: ProgressStore): string {
  const log = store.state.runLog;
  if (log.length === 0) return '<section><h3>플레이 기록</h3><p class="muted">던전을 한 판 끝내면 여기에 쌓입니다 (최근 200판).</p></section>';
  const f = store.dungeons;
  const dName = (id: string) => f.dungeons.find((d) => d.id === id)?.name ?? id;
  const sName = (id: string) => f.difficulties.find((d) => d.id === id)?.name ?? id;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const rows = summarizeRunLog(log)
    .sort((a, b) => a.dungeon.localeCompare(b.dungeon) || f.difficulties.findIndex((d) => d.id === a.stage) - f.difficulties.findIndex((d) => d.id === b.stage))
    .map((r) => {
      const sweep = f.dungeons.find((d) => d.id === r.dungeon)?.kind === 'sweep';
      const clear = r.clearRate > 0 ? (sweep ? `${r.clearKills.toFixed(0)}마리` : `${r.clearTime.toFixed(0)}초`) : '-';
      return `<tr><td>${esc(dName(r.dungeon))} ${esc(sName(r.stage))}</td><td>${r.runs}</td><td class="${r.clearRate < 0.7 ? 'fail' : ''}">${pct(r.clearRate)}</td><td>${r.deaths}/${r.timeouts}</td><td>${clear}</td><td>${pct(r.dpsRatio)}</td><td>${r.shardsPerRun.toFixed(1)}</td><td>${pct(r.targetRate)}</td><td>${r.awakenings}</td></tr>`;
    })
    .join('');
  const last = log
    .slice(-10)
    .reverse()
    .map((e) => ({ clear: '✓', fail: '✗', dead: '☠', timeout: '⏱' })[e.result])
    .join('');
  return `<section><h3>플레이 기록 <small class="muted">(최근 ${log.length}판 · 최근 10판 ${last} · 목표 불운 보정 ${store.state.targetDry}판째)</small></h3>
    <table><tr><th>던전 단계</th><th>판</th><th>승률</th><th>사망/초과</th><th>평균 기록</th><th>DPS/이론</th><th>조각/판</th><th>목표 오름</th><th>각성</th></tr>${rows}</table></section>`;
}

function renderFarm(data: GameData, store: ProgressStore, simHtml: string): string {
  const s = store.state;
  const f = store.dungeons;
  const cheat = unownedEquipped(s);
  const clears = f.dungeons
    .map((d) => `${esc(d.name)} ${f.difficulties.map((df) => `${esc(df.name)} ${s.clears[d.id]?.[df.id]?.count ?? 0}`).join('/')}`)
    .join(' · ');
  const opt = (key: keyof typeof farmSel, id: string, name: string) => `<option value="${esc(id)}"${farmSel[key] === id ? ' selected' : ''}>${esc(name)}</option>`;
  const builds = data.raw.balance.skills.flatMap((sk) => {
    const name = data.skills.get(sk.skillId)?.name ?? sk.skillId;
    return [opt('build', sk.aa, `${name} 보스 a/a`), opt('build', sk.bb, `${name} 파밍 b/b`)];
  });
  return `<section><h3>파밍 저장</h3>
    <p>가진 아이템 ${s.owned.length}/${data.items.size} · 조각 ${s.shards} · 클리어 ${clears}${cheat.length ? ` · <span class="fail">가지지 않은 장비 ${cheat.length}개 장착 중(치트)</span>` : ''}</p>
    <button data-action="farm-all">모든 아이템 지급</button>
    <button data-action="farm-own-equipped">장착한 장비를 소유로</button>
    <button data-action="farm-shards">조각 +${FARM_SHARD_GIFT}</button>
    <button data-action="farm-reset">저장 초기화</button>
    <button data-action="wipe-all" class="danger">진행도 완전 초기화</button>
    <h4>드랍 시뮬레이션 <small class="muted">(완성 세팅을 모두 얻기까지 몇 판)</small></h4>
    <select data-farm="dungeon">${f.dungeons.map((d) => opt('dungeon', d.id, d.name)).join('')}</select>
    <select data-farm="difficulty">${f.difficulties.map((d) => opt('difficulty', d.id, d.name)).join('')}</select>
    <select data-farm="build">${builds.join('')}</select>
    <button data-action="farm-sim">실행</button>${simHtml}</section>`;
}

function renderPresets(data: GameData): string {
  const options = data.raw.balance.builds.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  return `<section><h3>프리셋</h3>
    <select data-action="preset"><option value="">빌드 불러오기…</option>${options}</select>
    <button data-action="clear">모두 해제</button>
    <button data-action="reset-cd" title="모든 스킬과 궁극기의 쿨타임을 바로 끝냄">스킬 쿨 초기화</button></section>`;
}

/** 스킬별 완성 세팅 바로 장착 (data/balance.json의 skills: 보스 세팅 a/a, 파밍 세팅 b/b). 지금 장착한 세팅은 강조 */
function renderFinalShortcuts(data: GameData, loadout: Loadout): string {
  const same = (a: Loadout, b: Loadout) => data.slots.every((s) => (a[s.id] ?? null) === (b[s.id] ?? null));
  const button = (buildId: string, label: string) => {
    const on = same(loadout, resolveBuild(data, buildId)) ? ' class="current"' : '';
    return `<button data-action="final" data-build="${esc(buildId)}"${on}>${label}</button>`;
  };
  const rows = data.raw.balance.skills
    .map((s) => {
      const name = data.skills.get(s.skillId)?.name ?? s.skillId;
      return `<tr><td>${esc(name)}</td><td>${button(s.aa, '보스 a/a')}</td><td>${button(s.bb, '파밍 b/b')}</td></tr>`;
    })
    .join('');
  return `<section><h3>완성 세팅 바로가기</h3><table class="shortcuts">${rows}</table></section>`;
}

function renderSlots(data: GameData, loadout: Loadout, grades: ItemGrades): string {
  const gradeDefs = data.raw.grades.grades;
  const gradeSelect = (attr: string, current: number | null) =>
    `<select ${attr}>${current === null ? '<option value="">등급…</option>' : ''}${gradeDefs.map((g, i) => `<option value="${i}"${current === i ? ' selected' : ''}>${esc(g.name)}${g.breakthrough ? ' (돌파)' : ''}</option>`).join('')}</select>`;
  const rows = data.slots
    .map((slot) => {
      const options = [...data.items.values()]
        .filter((i) => i.slotType === slot.slotType)
        .map((i) => {
          const label = itemFocusLabel(data, i);
          const tag = label ? ` [${label}]` : '';
          const selected = loadout[slot.id] === i.id ? ' selected' : '';
          return `<option value="${esc(i.id)}"${selected}>${esc(i.name)}${tag}</option>`;
        })
        .join('');
      const group = data.groups.get(slot.group)!.name;
      const id = loadout[slot.id];
      const grade = id ? gradeSelect(`data-grade="${esc(slot.id)}"`, grades[id] ?? 0) : '';
      return `<tr><td class="muted">${esc(group)}</td><td>${esc(slot.name)}</td>
        <td><select data-slot="${esc(slot.id)}"><option value="">(비어 있음)</option>${options}</select></td><td>${grade}</td></tr>`;
    })
    .join('');
  return `<section><h3>장비</h3><p>장착한 장비 모두 ${gradeSelect('data-action="grade-all"', null)} <small class="muted">(등급 치트, 가지지 않은 아이템도)</small></p><table>${rows}</table></section>`;
}

function renderSets(data: GameData, ev: Evaluation): string {
  if (ev.sets.length === 0) return '<section><h3>세트</h3><p class="muted">장착한 세트 없음</p></section>';
  const rows = ev.sets
    .map((s) => {
      const tiers = s.tiers
        .map((t) => {
          const g = s.tierGrades[t];
          const grade = g ? ` ${data.raw.grades.grades[g]?.name ?? g}` : '';
          return `<span class="${s.activeTiers.includes(t) ? 'on' : 'off'}">${t}피스${s.activeTiers.includes(t) ? grade : ''}</span>`;
        })
        .join(' ');
      const focus = setFocusLabel(data, data.sets.get(s.setId)!);
      return `<li>${esc(s.name)} <span class="focus">${esc(focus)}</span>: ${s.count}개 착용 ${tiers}</li>`;
    })
    .join('');
  return `<section><h3>세트</h3><ul>${rows}</ul></section>`;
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
    ? `<p><b>궁극기 [R] ${esc(u.def.name)}</b>${u.isBase ? ' <span class="muted">(기본 · 같은 방향의 무기와 보조무기를 함께 끼면 그 방향 궁극기)</span>' : ''} <span class="focus">${u.def.type === 'single' ? '단일' : `다수 (최대 ${file.multiTargets}마리)`}</span><br>
      <span class="muted">${esc(u.def.description)}</span><br>
      대상 하나당 피해 ${int(u.damage)} (전투력 × ${u.burstSeconds}초) · 사거리 ${file.range} · ${ultimatePatternText(u.def)} · 쿨타임 ${file.cooldown}초 · 장비로 강화되지 않음, 전투력 계산에 포함하지 않음</p>`
    : `<p class="muted">궁극기 [R]: 무기를 끼면 그 무기의 스킬과 방향에 맞는 궁극기가 생김</p>`;
  return `<section><h3>전투력 <span class="big">${int(ev.combatPower)}</span></h3>
    <p class="muted">공격력 ${int(ev.character.attack)} · 무한 시간 기준 최적 로테이션</p>${ult}${tables}</section>`;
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
              <td>${esc(sourceLabel(data, a))}</td></tr>`,
          )
          .join('') +
        '</table>';
  const tags = skill.tags.map((t) => tagName(data, t)).join(', ');
  return `<section><h3>${esc(skill.name)} <small class="muted">${esc(tags)}</small></h3>
    <table><tr><th>능력치</th><th>기본</th><th>최종</th></tr>${statRows}</table>
    <h4>형태 변화</h4>${behaviors}<h4>수정자</h4>${mods}</section>`;
}

/** 튜닝 보고서: 스킬 기본 DPS → 성장 단계별 증가폭 → 완성 빌드 상황별 DPS */
function renderTuningReport(data: GameData, t: TuningReport): string {
  const scenarios = data.raw.scenarios.scenarios;
  const roleName = (id: string) => data.raw.balance.roles.find((r) => r.id === id)?.name ?? id;
  const scenarioHead = scenarios.map((s) => `<th>${esc(s.name)}</th>`).join('');

  const skillRows = t.skills
    .map((s) => `<tr><td>${esc(s.name)}</td>${scenarios.map((sc) => `<td>${int(s.spamDps[sc.id]!)}</td>`).join('')}</tr>`)
    .join('');

  // 스킬별 세팅: 상황마다 그 상황 기준값(유리한 역할의 유리한 세팅 평균) 대비 비율도 표시
  const setupLabels = { aa: '보스 세팅 (a/a)', bb: '파밍 세팅 (b/b)', ab: '섞음 a/b', ba: '섞음 b/a' } as const;
  const finalRows = t.setups
    .flatMap((s) =>
      (['aa', 'bb', 'ab', 'ba'] as const).map((k) => {
        const cells = scenarios
          .map((sc) => {
            const ref = t.references[sc.id];
            const ratio = ref ? ` <small class="muted">(${num((s.dps[k][sc.id]! / ref) * 100, 0)}%)</small>` : '';
            return `<td>${int(s.dps[k][sc.id]!)}${ratio}</td>`;
          })
          .join('');
        const dmg = k === 'aa' || k === 'bb' ? `+${num(s.damagePercentSum[k] * 100, 0)}%` : '';
        return `<tr><td>${esc(s.name)}</td><td>${esc(roleName(s.role))}</td><td>${setupLabels[k]}</td>${cells}<td>${dmg}</td></tr>`;
      }),
    )
    .join('');

  const progressionTables = t.progressions
    .map((p) => {
      const scenarioName = scenarios.find((s) => s.id === p.scenario)?.name ?? p.scenario;
      const rows = p.steps
        .map((s) => {
          const inRange = s.range && s.gain !== null ? s.gain >= s.range[0] && s.gain <= s.range[1] : undefined;
          const gain = s.gain === null ? '-' : `${s.gain >= 0 ? '+' : ''}${num(s.gain * 100, 1)}%`;
          const range = s.range ? `${num(s.range[0] * 100, 0)}~${num(s.range[1] * 100, 0)}%` : '';
          const cls = inRange === undefined ? '' : inRange ? 'pass' : 'fail';
          return `<tr><td>${esc(s.name)}</td><td>${int(s.dps)}</td><td class="${cls}">${gain}</td><td class="muted">${range}</td></tr>`;
        })
        .join('');
      return `<h5>${esc(p.name)} <small class="muted">(${esc(scenarioName)} 기준)</small></h5>
        <table><tr><th>단계</th><th>DPS</th><th>증가</th><th>목표</th></tr>${rows}</table>`;
    })
    .join('');

  return `<h4>튜닝 보고서</h4>
    <h5>스킬 기본 DPS <small class="muted">(장비 없이 그 스킬만 쿨타임마다 사용)</small></h5>
    <table><tr><th>스킬</th>${scenarioHead}</tr>${skillRows}</table>
    <h5>스킬별 세팅 <small class="muted">(괄호: 그 상황 기준값 대비. 보스전 = 단일 스킬 보스 세팅 평균, 파밍 = 다수기 스킬 파밍 세팅 평균)</small></h5>
    <table><tr><th>스킬</th><th>역할</th><th>세팅</th>${scenarioHead}<th>피해 % 합</th></tr>${finalRows}</table>
    ${progressionTables}`;
}
