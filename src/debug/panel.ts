import { runBalanceChecks } from '../core/balance/checks';
import type { TuningReport } from '../core/balance/report';
import { BEHAVIORS } from '../core/combat/behaviors';
import { evaluate, type Evaluation } from '../core/combat/evaluate';
import { emptyLoadout, resolveBuild, type GameData } from '../core/data/gameData';
import type { Loadout, ModifierDef, SkillStatId, StatId } from '../core/data/types';
import { itemFocusLabel, setFocusLabel, tagName } from '../core/items/labels';
import { equip } from '../core/items/loadout';
import type { AppliedModifier, Stage } from '../core/modifiers/pipeline';
import { SKILL_STAT_IDS, STAT_RULES } from '../core/modifiers/statRules';

/**
 * 디버그 패널 (순수 HTML).
 * 장비를 바로 장착하고, 스킬별 최종 수치와 적용된 수정자 목록, 전투력, 밸런스 검증 결과를 확인합니다.
 * 장비가 바뀔 때만 다시 계산합니다.
 */

const STAT_NAMES: Record<StatId, string> = {
  attack: '공격력',
  damage: '피해 계수',
  hitCount: '타격 횟수',
  cooldown: '쿨타임(초)',
  castTime: '시전 시간(초)',
  areaScale: '범위 배율',
  crowdTargets: '다수 대상 수',
};
const STAGE_NAMES: Record<Stage, string> = { global: '범용', tag: '태그', skill: '스킬 전용', behavior: '형태 변화' };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (x: number, digits = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(digits));
const int = (x: number) => Math.round(x).toLocaleString('en-US');

function describeModifier(data: GameData, m: ModifierDef): string {
  const target =
    m.scope === 'global'
      ? ''
      : m.scope === 'tag'
        ? `[${tagName(data, m.target ?? '')}] `
        : `${data.skills.get(m.target ?? '')?.name ?? m.target} `;
  if (m.kind === 'behavior') {
    const params = Object.entries(m.params).map(([k, v]) => `${k} ${num(v)}`).join(', ');
    return `${target}형태 변화: ${BEHAVIORS[m.behavior].name} (${params})`;
  }
  if (m.kind === 'behaviorParam') return `${target}${BEHAVIORS[m.behavior].name}.${m.param} +${num(m.value)}`;
  const statName = STAT_NAMES[m.stat];
  const value =
    m.op === 'flat'
      ? `${m.value >= 0 ? '+' : ''}${num(m.value)}`
      : STAT_RULES[m.stat].percentMode === 'speed'
        ? `속도 +${num(m.value * 100, 1)}%`
        : `${m.value >= 0 ? '+' : ''}${num(m.value * 100, 1)}%`;
  const cond = m.condition ? ` (조건: ${BEHAVIORS[m.condition.hasBehavior].name})` : '';
  return `${target}${statName} ${value}${cond}`;
}

function sourceLabel(a: AppliedModifier): string {
  return a.source.type === 'item' ? a.source.name : `${a.source.name} ${a.source.tier}피스`;
}

/** onEvaluate: 장비가 바뀌어 다시 계산할 때마다 호출 (게임 화면에 최종 수치 전달) */
export function mountDebugPanel(root: HTMLElement, data: GameData, onEvaluate?: (ev: Evaluation) => void): void {
  let loadout: Loadout = emptyLoadout(data);
  let balanceHtml = '<p class="muted">버튼을 누르면 data/balance.json 기준으로 검증합니다.</p>';

  const render = () => {
    const ev = evaluate(data, loadout);
    onEvaluate?.(ev);
    root.innerHTML = [
      '<h2>디버그 패널</h2>',
      renderPresets(data),
      renderSlots(data, loadout),
      renderSets(data, ev),
      renderCombatPower(data, ev),
      ...ev.skills.map((s) => renderSkill(data, ev, s.skillId)),
      `<section><h3>밸런스 검증</h3><button data-action="balance">검증 실행</button>${balanceHtml}</section>`,
    ].join('');
  };

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.dataset.slot) {
      loadout = equip(data, loadout, el.dataset.slot, el.value || null);
      render();
    } else if (el.dataset.action === 'preset' && el.value) {
      loadout = resolveBuild(data, el.value);
      render();
    }
  });
  root.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).dataset.action;
    if (action === 'clear') {
      loadout = emptyLoadout(data);
      render();
    } else if (action === 'balance') {
      const report = runBalanceChecks(data);
      balanceHtml =
        renderTuningReport(data, report.tuning) +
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

function renderPresets(data: GameData): string {
  const options = data.raw.balance.builds.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  return `<section><h3>프리셋</h3>
    <select data-action="preset"><option value="">빌드 불러오기…</option>${options}</select>
    <button data-action="clear">모두 해제</button></section>`;
}

function renderSlots(data: GameData, loadout: Loadout): string {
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
      return `<tr><td class="muted">${esc(group)}</td><td>${esc(slot.name)}</td>
        <td><select data-slot="${esc(slot.id)}"><option value="">(비어 있음)</option>${options}</select></td></tr>`;
    })
    .join('');
  return `<section><h3>장비</h3><table>${rows}</table></section>`;
}

function renderSets(data: GameData, ev: Evaluation): string {
  if (ev.sets.length === 0) return '<section><h3>세트</h3><p class="muted">장착한 세트 없음</p></section>';
  const rows = ev.sets
    .map((s) => {
      const tiers = s.tiers.map((t) => `<span class="${s.activeTiers.includes(t) ? 'on' : 'off'}">${t}피스</span>`).join(' ');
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
  return `<section><h3>전투력 <span class="big">${int(ev.combatPower)}</span></h3>
    <p class="muted">공격력 ${int(ev.character.attack)} · 무한 시간 기준 최적 로테이션</p>${tables}</section>`;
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

/** 튜닝 보고서: 스킬 기본 DPS → 성장 단계별 증가폭 → 완성 빌드 상황별 DPS */
function renderTuningReport(data: GameData, t: TuningReport): string {
  const scenarios = data.raw.scenarios.scenarios;
  const roleName = (id: string) => data.raw.balance.roles.find((r) => r.id === id)?.name ?? id;
  const scenarioHead = scenarios.map((s) => `<th>${esc(s.name)}</th>`).join('');

  const skillRows = t.skills
    .map((s) => `<tr><td>${esc(s.name)}</td>${scenarios.map((sc) => `<td>${int(s.spamDps[sc.id]!)}</td>`).join('')}</tr>`)
    .join('');

  // 상황마다 기준 역할 평균 대비 비율도 함께 표시
  const refMean = (scenarioId: string) => {
    const target = data.raw.balance.roleTargets.find((r) => r.scenario === scenarioId);
    const refs = t.finals.filter((f) => f.role === target?.reference);
    return refs.length ? refs.reduce((sum, f) => sum + f.dps[scenarioId]!, 0) / refs.length : undefined;
  };
  const means = Object.fromEntries(scenarios.map((s) => [s.id, refMean(s.id)]));
  const finalRows = t.finals
    .map((f) => {
      const cells = scenarios
        .map((sc) => {
          const mean = means[sc.id];
          const ratio = mean ? ` <small class="muted">(${num((f.dps[sc.id]! / mean) * 100, 0)}%)</small>` : '';
          return `<td>${int(f.dps[sc.id]!)}${ratio}</td>`;
        })
        .join('');
      return `<tr><td>${esc(f.name)}</td><td>${esc(roleName(f.role))}</td>${cells}<td>+${num(f.damagePercentSum * 100, 0)}%</td></tr>`;
    })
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
    <h5>완성 빌드 <small class="muted">(괄호: 그 상황 기준 역할 평균 대비)</small></h5>
    <table><tr><th>빌드</th><th>역할</th>${scenarioHead}<th>피해 % 합</th></tr>${finalRows}</table>
    ${progressionTables}`;
}
