// 사람 흉내 봇으로 장면마다 난이도를 잼 (브라우저 없이, 새 패키지 없음).
// 사용: npm run bots -- [--skill all|<스킬 id>] [--spot <장면 id나 묶음 이름의 일부>] [--runs 12] [--out 보고서.md] [--jobs n] [--meets 3]
// --meets n: 난이도 보고서 대신 모든 보스를 1~n번째로 만난 다이브마다 재어 클리어율 표만 냄 (한 번에 스킬 하나).
// 장면은 data/spots.json(강화 상태는 페이싱 시뮬레이션), 봇의 반응·실수는 data/bots.json. 같은 옵션이면 결과가 늘 같음.
// 최종 보스는 전체에 더해 체력 단계마다 따로 잼 (그 단계만 가득 찬 체력으로 넘는 비율). 끝에 직접 볼 만한 장면을 골라 줌.
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const RUNS = Number(opt('--runs', 12));
const SKILL = opt('--skill', null);
const SPOT = opt('--spot', null);
const OUT = opt('--out', null);
const MEETS = Number(opt('--meets', 0));
/** 직접 볼 장면으로 고르는 수와 기준 */
const PICKS = 5;
const SHORT_FIGHT = 8;
const HARD = 0.25;
const EASY = 0.95;
const ONE_ATTACK = 0.5;
const MIN_TAKEN = 30;

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const load = (p) => vite.ssrLoadModule(p);
const { loadGameData } = await load('/src/core/data/gameData.ts');
const { rawGameData } = await load('/src/core/data/rawData.ts');
const { expeditionFile: file, laddersFile: ladders } = await load('/src/core/expedition/raw.ts');
const spots = await load('/src/core/expedition/spots.ts');
const bot = await load('/src/game/sim/bot.ts');
const data = loadGameData(rawGameData);
const levels = bot.botsFile.levels;
const all = spots.spotList(file);

/** 자식: 받은 장면을 하나씩 돌려 결과를 보냄 */
if (process.send) {
  process.on('message', (job) => {
    if (job === 'end') return void vite.close().then(() => process.exit(0));
    const { spotId, skillId } = job;
    try {
      if (job.meet) {
        const build = spots.buildMeet(data, file, ladders, all.find((d) => d.id === spotId), skillId, job.meet);
        const rates = levels.map((l) => Array.from({ length: job.runs }, (_, i) => bot.playSpot(data, ladders, build, l, i + 1)).filter((r) => r.result === 'clear').length / job.runs);
        process.send({ ...job, run: build.run, rates });
        return;
      }
      const build = spots.buildSpot(data, file, ladders, all.find((d) => d.id === spotId), skillId);
      const phases = build.def.final ? spots.spotPhases(file, build.def) : 0;
      const run = (level, phase, one) => Array.from({ length: job.runs }, (_, i) => bot.playSpot(data, ladders, build, level, i + 1, phase, one));
      process.send({ ...job, levels: levels.map((l) => ({ whole: run(l, 0, false), phases: Array.from({ length: phases }, (_, p) => run(l, p, true)) })) });
    } catch (e) {
      process.send({ ...job, error: String(e.stack ?? e) });
    }
  });
  process.send('ready');
} else {
  const skills = SKILL === 'all' ? file.mainSkills : [SKILL ?? file.mainSkills[0]];
  for (const s of skills) if (!file.mainSkills.includes(s)) throw new Error(`없는 스킬: ${s} (${file.mainSkills.join(', ')})`);
  const picked = all.filter((d) => (MEETS ? d.kind === 'gate' : d.kind !== 'start') && (!SPOT || d.id.includes(SPOT) || d.group.includes(SPOT)));
  if (!picked.length) throw new Error(`맞는 장면이 없음: ${SPOT} (${all.map((d) => d.id).join(', ')})`);
  // 오래 걸리는 장면(최종 보스·깊은 곳)부터 나눠 줌
  const jobs = skills.flatMap((skillId) => picked.flatMap((d) => (MEETS ? Array.from({ length: MEETS }, (_, i) => ({ spotId: d.id, skillId, runs: RUNS, meet: i + 1 })) : [{ spotId: d.id, skillId, runs: RUNS }]))).sort((a, b) => cost(b) - cost(a));
  function cost(j) {
    const d = all.find((x) => x.id === j.spotId);
    return (d.final ? 1000 : 0) + (d.kind === 'depth' ? 500 : 0) + d.depth;
  }
  const total = jobs.length;
  const results = [];
  const started = Date.now();
  await new Promise((resolve) => {
    const n = Math.min(total, Number(opt('--jobs', Math.max(1, availableParallelism() - 2))));
    let live = n;
    for (let i = 0; i < n; i++) {
      const child = fork(fileURLToPath(import.meta.url), args);
      const next = () => child.send(jobs.shift() ?? 'end');
      child.on('message', (m) => {
        if (m !== 'ready') {
          results.push(m);
          process.stderr.write(`\r${results.length}/${total} 장면 · ${Math.round((Date.now() - started) / 1000)}초 `);
        }
        next();
      });
      child.on('exit', () => --live === 0 && resolve());
    }
  });
  process.stderr.write('\n');
  const text = MEETS ? meetReport(results, skills[0], picked) : report(results, skills, picked);
  console.log(text);
  if (OUT) writeFileSync(OUT, text);
  await vite.close();
  if (results.length < total || results.some((r) => r.error)) process.exitCode = 1;
}

/** 보스마다 만난 순서별 클리어율. 칸 = 봇 수준마다의 클리어율, 괄호 = 그 스킬의 몇 번째 다이브 */
function meetReport(results, skillId, defs) {
  const nth = Array.from({ length: MEETS }, (_, i) => i + 1);
  const out = ['# 보스를 만난 순서별 클리어율', '', `${data.skills.get(skillId).name} · 칸마다 봇 수준별 ${RUNS}번 · 칸 = ${levels.map((l) => l.name).join(' / ')} (몇 번째 다이브) · 만남 = 그 보스에 도전한 다이브마다 한 번으로 셈`, '', `| 보스 | ${nth.map((n) => `${n}번째 만남`).join(' | ')} |`, `|---|${nth.map(() => '---').join('|')}|`];
  for (const d of [...defs].sort((a, b) => a.depth - b.depth || Number(!!a.final) - Number(!!b.final))) {
    const cells = nth.map((n) => {
      const r = results.find((x) => x.spotId === d.id && x.skillId === skillId && x.meet === n);
      return !r || r.error ? `측정 실패: ${(r?.error ?? '결과 없음').split('\n')[0]}` : `${r.rates.map((x) => `${Math.round(x * 100)}%`).join(' / ')} (${r.run})`;
    });
    out.push(`| ${d.final ? `${d.depth} 뒤 · ` : ''}${d.name} | ${cells.join(' | ')} |`);
  }
  return [...out, ''].join('\n');
}

function report(results, skills, defs) {
  const out = [];
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const rate = (rs, k) => rs.filter((r) => r.result === k).length / Math.max(1, rs.length);
  const skillName = (id) => data.skills.get(id).name;
  /** 받은 피해가 큰 공격부터 */
  const worst = (rs) => {
    const sum = {};
    for (const r of rs) for (const [id, a] of Object.entries(r.attacks)) {
      const s = (sum[id] ??= { name: a.name, used: 0, hits: 0, damage: 0 });
      s.used += a.used;
      s.hits += a.hits;
      s.damage += a.damage;
      if (a.name !== id) s.name = a.name;
    }
    return Object.values(sum).filter((a) => a.hits).sort((a, b) => b.damage - a.damage);
  };
  const flags = [];
  out.push(`# 봇 난이도 측정`, '', `장면마다 ${RUNS}번 · ${levels.map((l) => `${l.name}(반응 ${l.reaction}초, 놓침 ${pct(l.missChance)})`).join(' · ')}`, '', '넘김 = 보스를 잡음(잡몹 구간은 끝까지 버팀). "사용자"만 실제 플레이 기록에 맞춘 값이고, 최종 보스는 봇이 사람보다 훨씬 약하니 절대값보다 고치기 전후의 차이를 볼 것', '');
  for (const skillId of skills) {
    out.push(`## ${skillName(skillId)}`, '', `| 장면 | ${levels.map((l) => `${l.name} 넘김`).join(' | ')} | 쓰러짐/시간 초과 (보통) | 걸린 시간 (보통) | 받은 피해/분 (보통) | 가장 아픈 공격 (보통) |`, `|---|${levels.map(() => '---').join('|')}|---|---|---|---|`);
    for (const d of defs) {
      const r = results.find((x) => x.skillId === skillId && x.spotId === d.id);
      if (!r || r.error) {
        out.push(`| ${d.name} | 측정 실패: ${(r?.error ?? '결과 없음').split('\n')[0]} |`);
        continue;
      }
      const row = (label, runs) => {
        const mid = runs[1] ?? runs[0];
        const w = worst(mid).slice(0, 2).map((a) => `${a.name} ${a.hits}/${a.used}`).join(', ');
        out.push(`| ${label} | ${runs.map((x) => pct(rate(x, 'clear'))).join(' | ')} | ${pct(rate(mid, 'down'))} / ${pct(rate(mid, 'timeout'))} | ${mean(mid.map((x) => x.time)).toFixed(0)}초 | ${((mid.reduce((a, x) => a + x.taken, 0) / mid.reduce((a, x) => a + x.time, 0)) * 60).toFixed(0)} | ${w || '-'} |`);
      };
      const whole = r.levels.map((l) => l.whole);
      row(d.name, whole);
      const phases = r.levels[0].phases.length;
      for (let p = 0; p < phases; p++) row(`　└ ${p + 1}단계만`, r.levels.map((l) => l.phases[p]));
      // 직접 볼 이유
      const [low, mid, high] = [whole[0], whole[1] ?? whole[0], whole[whole.length - 1]];
      const add = (score, why) => flags.push({ score, spot: d, skillId, why });
      const time = mean(mid.map((x) => x.time));
      if (rate(high, 'clear') < HARD) add(3 + (HARD - rate(high, 'clear')), `숙련도 ${pct(rate(high, 'clear'))}만 넘김`);
      else if (rate(mid, 'clear') < HARD) add(2 + (HARD - rate(mid, 'clear')), `보통이 ${pct(rate(mid, 'clear'))}만 넘김`);
      if (d.kind === 'gate' && rate(mid, 'clear') > 0.5 && time < SHORT_FIGHT) add(1.5 + (SHORT_FIGHT - time) / SHORT_FIGHT, `싸움이 ${time.toFixed(0)}초 만에 끝남 (패턴을 볼 틈이 없음)`);
      else if (rate(low, 'clear') >= EASY) add(1, `초보도 ${pct(rate(low, 'clear'))} 넘김`);
      const w = worst(mid);
      const sum = w.reduce((a, x) => a + x.damage, 0);
      if (sum / mid.length >= MIN_TAKEN && w[0].damage / sum >= ONE_ATTACK) add(1.2 + w[0].damage / sum, `피해의 ${pct(w[0].damage / sum)}가 '${w[0].name}' 하나 (${w[0].hits}/${w[0].used}번 맞음)`);
    }
    out.push('');
  }
  // 같은 장면은 이유를 합쳐 한 번만
  const merged = new Map();
  for (const f of flags) {
    const m = merged.get(f.spot.id) ?? { spot: f.spot, score: 0, why: [] };
    m.score = Math.max(m.score, f.score);
    m.why.push(skills.length > 1 ? `${skillName(f.skillId)}: ${f.why}` : f.why);
    merged.set(f.spot.id, m);
  }
  const list = [...merged.values()].sort((a, b) => b.score + b.why.length * 0.1 - a.score - a.why.length * 0.1).slice(0, PICKS);
  out.push('## 직접 볼 장면', '', ...(list.length ? list.map((m, i) => `${i + 1}. **${m.spot.name}** (${m.spot.group}): ${m.why.slice(0, 3).join(' · ')}${m.why.length > 3 ? ` 외 ${m.why.length - 3}` : ''}`) : ['눈에 띄게 어긋난 장면 없음']), '');
  return out.join('\n');
}
