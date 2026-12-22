// 플레이 로그 분석 (디버그 패널 '플레이 로그' → 내려받기 .jsonl).
// 쓰는 법: node tools/playlog/analyze.mjs <로그 파일> [--session 마지막|전부] [--json 결과.json]
// 다이브마다: 길이(실제·게임 시간), 깊이, 방화벽(걸린 시간 ÷ 제한 시간), 깊이당 시간, 쓰러짐·피격, 구매·궁극기·구르기, 오버클럭 비중, 받은 코어.
// 끝에 스킬별 요약과 '너무 쉬움' 신호(방화벽이 제한 시간의 10% 안, 새 깊이가 3초 안).
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('쓰는 법: node tools/playlog/analyze.mjs <로그 파일.jsonl> [--session last|all] [--json out.json]');
  process.exit(1);
}
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
/** 쉬움 신호 기준 */
const EASY_GATE = 0.1;
const EASY_DEPTH_SECONDS = 3;

const text = readFileSync(file, 'utf8').trim();
let entries = text.startsWith('[') ? JSON.parse(text) : text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const sessions = [...new Set(entries.map((e) => e.s))];
const which = opt('session', 'all');
if (which === 'last') entries = entries.filter((e) => e.s === sessions[sessions.length - 1]);

// 장면 바로가기(디버그 패널)의 기록은 실제 다이브 통계에서 빼고 끝에 따로
const spotEntries = entries.filter((e) => e.spot);
entries = entries.filter((e) => !e.spot);

const min = (s) => (s / 60).toFixed(1);
const pct = (x) => `${Math.round(x * 100)}%`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const name = (id) => String(id ?? '').replace('skill_', '');

// 영구 진행을 따라가며 스킬별 누적 코어를 앎 (meta 기록은 바뀐 값만 가짐)
const soulEarned = {};
const dives = [];
const metaEvents = [];
let cur = null;
for (const e of entries) {
  if (e.type === 'diveStart') {
    cur = { start: e, t0: e.t, events: [], snaps: [], gates: [], depthTimes: [], downs: 0, buys: 0, dodges: 0, ults: { hand: 0, auto: 0 }, flux: [], soul: null, end: null, lastDepth: { d: e.startDepth, gt: 0, t: e.t, record: false } };
    dives.push(cur);
    continue;
  }
  if (e.type === 'meta') {
    for (const [id, p] of Object.entries(e.skills ?? {})) {
      if (p.soulEarned === undefined) continue;
      const before = soulEarned[id];
      soulEarned[id] = p.soulEarned;
      // 다이브가 끝난 직후의 누적 코어 변화 = 그 다이브가 준 코어
      const last = dives[dives.length - 1];
      if (last?.end && last.soul === null && name(last.start.skill) === name(id) && e.t - last.end.t < 2000) last.soul = before === undefined ? p.soulEarned - (last.start.soulEarned ?? 0) : p.soulEarned - before;
    }
    const keys = Object.keys(e).filter((k) => !['t', 's', 'type', 'lastRun'].includes(k));
    if (keys.length) metaEvents.push(e);
    continue;
  }
  if (!cur || cur.end) continue;
  cur.events.push(e);
  if (e.type === 'snap') cur.snaps.push(e);
  else if (e.type === 'gateStart') cur.gates.push({ depth: e.depth, boss: e.boss, limit: e.timeLimit, final: !!e.final, startGt: e.gt, result: 'open' });
  else if (e.type === 'gateClear') {
    if (e.auto) cur.gates.push({ depth: e.depth, auto: true, result: 'skip' });
    else {
      const g = [...cur.gates].reverse().find((x) => x.result === 'open');
      if (g) Object.assign(g, { result: 'clear', time: e.time, trophy: e.trophy });
    }
  } else if (e.type === 'gateFail') {
    const g = [...cur.gates].reverse().find((x) => x.result === 'open');
    if (g) g.result = 'fail';
  } else if (e.type === 'gatePhase') {
    const g = [...cur.gates].reverse().find((x) => x.result === 'open');
    if (g) g.phases = (g.phases ?? 0) + 1;
  } else if (e.type === 'groggy') {
    const g = [...cur.gates].reverse().find((x) => x.result === 'open');
    if (g) g.groggy = (g.groggy ?? 0) + 1;
  } else if (e.type === 'depth') {
    const L = cur.lastDepth;
    // 앞 깊이에 머문 시간 (게임 시간). 기록 구간(지난 최고 기록 이하)과 새 구간을 나눔
    cur.depthTimes.push({ depth: L.d, seconds: e.gt - L.gt, fresh: L.d > (cur.start.best ?? 0) });
    cur.lastDepth = { d: e.depth, gt: e.gt, t: e.t };
  } else if (e.type === 'down') cur.downs++;
  else if (e.type === 'buy') cur.buys++;
  else if (e.type === 'dodge') cur.dodges++;
  else if (e.type === 'ult') cur.ults[e.auto ? 'auto' : 'hand']++;
  else if (e.type === 'flux') cur.flux.push(e);
  else if (e.type === 'diveEnd') cur.end = e;
}

const report = [];
const out = (s = '') => report.push(s);
out(`로그 ${entries.length}줄 · 세션 ${which === 'last' ? 1 : sessions.length}개 · 다이브 ${dives.length}번`);
for (const s of entries.filter((e) => e.type === 'session')) out(`  세션 ${s.s}: ${new Date(s.t).toLocaleString()} · 빌드 ${s.build} · ${s.url}`);
out();

const summary = [];
dives.forEach((d, i) => {
  const s = d.start;
  const endT = d.end?.t ?? d.events[d.events.length - 1]?.t ?? d.t0;
  const real = (endT - d.t0) / 1000;
  const gt = d.end?.gt ?? d.snaps[d.snaps.length - 1]?.gt ?? 0;
  const maxDepth = d.end?.maxDepth ?? Math.max(s.startDepth, ...d.snaps.map((x) => x.max ?? 0));
  const fought = d.gates.filter((g) => !g.auto);
  const cleared = fought.filter((g) => g.result === 'clear');
  const ratios = cleared.map((g) => g.time / g.limit);
  const fresh = d.depthTimes.filter((x) => x.fresh).map((x) => x.seconds);
  const old = d.depthTimes.filter((x) => !x.fresh).map((x) => x.seconds);
  const kills = d.snaps.reduce((a, x) => a + (x.k ?? 0), 0);
  const hits = d.snaps.reduce((a, x) => a + (x.hits ?? 0), 0);
  const taken = d.snaps.reduce((a, x) => a + (x.taken ?? 0), 0);
  const fluxSnaps = d.snaps.filter((x) => x.flux > 0).length;
  const pilotSnaps = d.snaps.filter((x) => x.pilot || x.flux > 0).length;
  const lastSnap = d.snaps[d.snaps.length - 1];
  const easyGates = cleared.filter((g) => g.time / g.limit < EASY_GATE);
  const easyDepths = fresh.filter((x) => x < EASY_DEPTH_SECONDS).length;
  const row = {
    n: i + 1,
    skill: name(s.skill),
    challenge: s.challenge,
    essences: s.essences?.length ?? 0,
    accountMult: s.accountMult,
    best: s.best,
    startDepth: s.startDepth,
    maxDepth,
    gained: maxDepth - (s.best ?? 0),
    realMin: +min(real),
    gameMin: +min(gt),
    soul: d.soul,
    gates: { fought: fought.length, cleared: cleared.length, failed: fought.filter((g) => g.result === 'fail').length, skipped: d.gates.filter((g) => g.auto).length, medianRatio: +median(ratios).toFixed(2), easy: easyGates.length },
    depthSeconds: { fresh: +median(fresh).toFixed(1), record: +median(old).toFixed(1), freshCount: fresh.length, easyFresh: easyDepths },
    downs: d.downs,
    integrityLost: d.end?.integrityLost ?? lastSnap?.integrityLost ?? 0,
    hits,
    taken: Math.round(taken),
    kills,
    killsPerSec: gt ? +(kills / gt).toFixed(1) : 0,
    buys: d.buys,
    dodges: d.dodges,
    ults: d.ults,
    fluxShare: d.snaps.length ? +(fluxSnaps / d.snaps.length).toFixed(2) : 0,
    pilotShare: d.snaps.length ? +(pilotSnaps / d.snaps.length).toFixed(2) : 0,
    counts: d.end?.counts ?? lastSnap?.counts ?? {},
    ended: !!d.end,
  };
  summary.push(row);
  out(`#${row.n} ${row.skill}${row.challenge ? ` [도전 ${row.challenge}]` : ''} · 펌웨어 ${row.essences}개 ×${row.accountMult} · 기록 ${row.best} → 최고 ${row.maxDepth} (${row.gained >= 0 ? '+' : ''}${row.gained}, 시작 깊이 ${row.startDepth})${row.ended ? '' : ' · (끝 기록 없음)'}`);
  out(`   시간 실제 ${row.realMin}분 · 게임 ${row.gameMin}분 · 코어 ${row.soul ?? '?'} · 오버클럭 ${pct(row.fluxShare)} · 자동 조종 ${pct(row.pilotShare)}`);
  out(`   방화벽 싸움 ${fought.length} (돌파 ${cleared.length}, 실패 ${row.gates.failed}) · 질주 통과 ${row.gates.skipped} · 걸린 시간 ÷ 제한 중앙값 ${pct(median(ratios))} · 제한의 ${pct(EASY_GATE)} 안 ${easyGates.length}번`);
  out(`   깊이당 시간(게임, 중앙값) 새 구간 ${row.depthSeconds.fresh}초 (${fresh.length}깊이, ${EASY_DEPTH_SECONDS}초 안 ${easyDepths}) · 기록 구간 ${row.depthSeconds.record}초 (${old.length}깊이)`);
  out(`   쓰러짐 ${row.downs} · 무결성 -${row.integrityLost} · 피격 ${hits}번 (받은 피해 ${row.taken}) · 처치 ${kills} (${row.killsPerSec}/초) · 손 구매 ${row.buys} · 구르기 ${row.dodges} · 궁극기 손 ${d.ults.hand}/자동 ${d.ults.auto}`);
  // 새 구간 방화벽을 하나씩 (어디서 느려지는지)
  const detail = fought.filter((g) => g.depth > (s.best ?? 0) || g.result !== 'clear' || g.final);
  if (detail.length) out(`   방화벽: ${detail.map((g) => `${g.final ? '최종' : g.depth}${g.result === 'clear' ? ` ${g.time.toFixed(0)}초/${g.limit}${g.trophy ? '★' : ''}` : g.result === 'fail' ? ' 실패' : ' 중단'}${g.groggy ? ` 무력화${g.groggy}` : ''}`).join(' · ')}`);
  out(`   구매 수 ${Object.entries(row.counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  out();
});

// 스킬별 요약
out('== 스킬별');
const bySkill = {};
for (const r of summary) (bySkill[r.skill] ??= []).push(r);
for (const [skill, rows] of Object.entries(bySkill)) {
  out(`${skill.padEnd(14)} 다이브 ${rows.length} · 실제 ${rows.reduce((a, r) => a + r.realMin, 0).toFixed(1)}분 · 최고 깊이 ${rows.map((r) => r.maxDepth).join(' → ')} · 쓰러짐 ${rows.reduce((a, r) => a + r.downs, 0)} · 방화벽 실패 ${rows.reduce((a, r) => a + r.gates.failed, 0)}`);
}
out();

// 영구 진행 변화 (코어 트리·업로드·혼종 칸·도전)
out('== 로그아웃 화면에서 한 일');
for (const e of metaEvents) {
  const parts = [];
  if (e.graduated) parts.push(`업로드 ${e.graduated.map(name).join(', ')}`);
  if (e.current) parts.push(`주력 ${name(e.current)}`);
  if (e.challenge !== undefined) parts.push(`도전 걸기 ${e.challenge}`);
  if (e.challengesDone) parts.push(`도전 달성 ${e.challengesDone.join(', ')}`);
  if (e.fusionSlots) parts.push(`혼종 칸 ${e.fusionSlots.map((x) => name(x ?? '-')).join('/')}`);
  if (e.fusionDouble !== undefined) parts.push(`이중 칸 ${name(e.fusionDouble ?? '-')}`);
  if (e.automation) parts.push(`자동화 해금 ${e.automation.join(', ')}`);
  if (e.automationOn) parts.push(`자동화 켬 ${e.automationOn.join(', ') || '없음'}`);
  for (const [id, p] of Object.entries(e.skills ?? {})) if (p.tree) parts.push(`${name(id)} 트리 ${Object.entries(p.tree).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  if (parts.length) out(`  ${new Date(e.t).toLocaleTimeString()} ${parts.join(' · ')}`);
}
out();

// 신호
out('== 신호');
const allFresh = summary.reduce((a, r) => a + r.depthSeconds.freshCount, 0);
const easyFresh = summary.reduce((a, r) => a + r.depthSeconds.easyFresh, 0);
const allCleared = summary.reduce((a, r) => a + r.gates.cleared, 0);
const easyGate = summary.reduce((a, r) => a + r.gates.easy, 0);
out(`새 깊이 ${allFresh}개 중 ${EASY_DEPTH_SECONDS}초 안에 지나간 것 ${easyFresh}개 (${pct(allFresh ? easyFresh / allFresh : 0)})`);
out(`돌파한 방화벽 ${allCleared}개 중 제한 시간의 ${pct(EASY_GATE)} 안 ${easyGate}개 (${pct(allCleared ? easyGate / allCleared : 0)})`);
out(`쓰러짐 합계 ${summary.reduce((a, r) => a + r.downs, 0)} · 방화벽 실패 합계 ${summary.reduce((a, r) => a + r.gates.failed, 0)} · 실제 플레이 ${summary.reduce((a, r) => a + r.realMin, 0).toFixed(1)}분`);

// 공격마다 맞은 비율 (손으로 한 플레이만: 자동 조종·배속 제외). 사람 흉내 봇(data/bots.json)의 반응·실수를 여기에 맞춤
const hand = [...entries, ...spotEntries];
const used = {};
for (const e of hand) if (e.type === 'snap' && !e.pilot && !e.flux) for (const [id, n] of Object.entries(e.used ?? {})) used[id] = (used[id] ?? 0) + n;
const byAttack = {};
for (const e of hand) {
  if (e.type !== 'hit' || e.pilot) continue;
  const a = (byAttack[e.a] ??= { hits: 0, dmg: 0 });
  a.hits++;
  a.dmg += e.dmg;
}
if (Object.keys(byAttack).length) {
  out();
  out('== 많이 맞은 공격 (손 플레이, 맞은 수 / 떨어진 수)');
  for (const [id, a] of Object.entries(byAttack).sort((x, y) => y[1].dmg - x[1].dmg).slice(0, 20)) out(`  ${id}: ${a.hits}/${used[id] ?? '?'} · 받은 피해 ${Math.round(a.dmg)}`);
}

// 장면 바로가기: 장면마다 결과와 평가
const spotEnds = spotEntries.filter((e) => e.type === 'spotEnd');
if (spotEnds.length) {
  out();
  out('== 장면 바로가기');
  for (const key of [...new Set(spotEnds.map((e) => `${e.spot}|${e.spotPhase}`))]) {
    const same = (e) => `${e.spot}|${e.spotPhase}` === key;
    const ends = spotEnds.filter(same);
    const rates = spotEntries.filter((e) => e.type === 'spotRating' && same(e));
    const score = (k) => {
      const xs = rates.map((r) => r[k]).filter((x) => x !== undefined);
      return xs.length ? avg(xs).toFixed(1) : '-';
    };
    const [spot, phase] = key.split('|');
    out(`  ${spot}${+phase ? ` ${+phase + 1}단계부터` : ''}: ${ends.map((e) => `${e.result} ${Math.round(e.time)}초`).join(', ')} · 난이도 ${score('difficulty')} 가독성 ${score('readability')} 재미 ${score('fun')}`);
    for (const r of rates) if (r.memo) out(`    "${r.memo}"`);
  }
}

console.log(report.join('\n'));
const json = opt('json');
if (json) writeFileSync(json, JSON.stringify({ summary, metaEvents }, null, 2));
