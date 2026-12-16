// 화면 점검 (헤드리스 크롬으로 실제 게임을 돌려 화면 값과 전투 값을 대조). 새 패키지 없이 설치된 크롬과 Node만 씀.
// 사용: 개발 서버(npm run dev)를 켠 채로  node tools/smoke/run.mjs  [--url http://localhost:5173/] [--only 이름] [--keep]
// 규칙·전투 계산은 vitest가 검사하고, 이 도구는 그 둘을 화면에 잇는 부분(ExpeditionScene·ReturnScene·HUD·저장)을 검사합니다.
// 브라우저 저장은 임시 프로필에만 남습니다(사용자의 진행과 무관). 내부 상태는 개발 서버에서만 window.__osw로 봅니다(src/main.ts).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const PAGE_URL = opt('--url', 'http://localhost:5173/');
const ONLY = opt('--only', null);
const PORT = 9333 + Math.floor(Math.random() * 500);
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
if (!CHROME) {
  console.error('크롬을 찾지 못함 (CHROME_PATH 환경 변수로 지정)');
  process.exit(2);
}
const SKILL_KEYS = JSON.parse(readFileSync(new URL('../../data/sandbox.json', import.meta.url), 'utf8')).controls.skillKeys;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'osw-smoke-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1700,900', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });

let ws;
let seq = 0;
const pending = new Map();
/** 페이지에서 난 예외·console.error (하나라도 있으면 실패) */
const errors = [];
const send = (method, params = {}) =>
  new Promise((resolve) => {
    pending.set(++seq, resolve);
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
/** 페이지에서 식을 계산 (Promise면 기다림). 예외는 던짐 */
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`페이지 예외: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n  식: ${expression.slice(0, 200)}`);
  return r.result?.value;
}
const VK = { Enter: 13, Escape: 27, Shift: 16, ' ': 32 };
async function keyDown(key) {
  const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
  const code = key === ' ' ? 'Space' : /^[0-9]$/.test(key) ? `Digit${key}` : key.length === 1 ? `Key${key.toUpperCase()}` : key === 'Shift' ? 'ShiftLeft' : key;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
}
async function keyUp(key) {
  const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
  const code = key === ' ' ? 'Space' : /^[0-9]$/.test(key) ? `Digit${key}` : key.length === 1 ? `Key${key.toUpperCase()}` : key === 'Shift' ? 'ShiftLeft' : key;
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
}
async function press(key, hold = 90) {
  await keyDown(key);
  await sleep(hold);
  await keyUp(key);
  await sleep(120);
}
/** 조건이 참이 될 때까지 기다림 (못 되면 false) */
async function until(expression, ms = 8000, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expression)) return true;
    await sleep(step);
  }
  return false;
}

// 페이지 쪽 도우미: 불변식(숫자가 유한한지, 화면이 쓰는 평가 = 전투가 쓰는 평가, 저장 = 메모리) 등
const HELPERS = `
window.__t = {
  ex: () => __osw.meta.expedition,
  inv() {
    const { meta, scene } = __osw;
    const out = [];
    const walk = (o, path, depth = 0) => {
      if (depth > 7 || o == null) return;
      if (typeof o === 'number') { if (!Number.isFinite(o)) out.push('유한하지 않은 숫자 ' + path); }
      else if (typeof o === 'object') for (const k of Object.keys(o)) walk(o[k], path + '.' + k, depth + 1);
    };
    walk(meta.state, 'meta');
    walk(meta.flux, 'flux');
    const ex = meta.expedition;
    if (ex) {
      walk(ex.state, 'ex');
      if (scene.controller.evaluation !== ex.evaluation) out.push('전투가 쓰는 평가가 출정 평가와 다름 (구매·형태가 전투에 반영되지 않음)');
      const p = scene.world.player;
      for (const k of ['x', 'y', 'hp', 'maxHp']) if (!Number.isFinite(p[k])) out.push('player.' + k);
      for (const e of scene.world.enemies) if (![e.x, e.y, e.hp].every(Number.isFinite)) out.push('적 좌표·체력이 유한하지 않음 ' + e.type);
      if (ex.state.ki < 0) out.push('데이터가 음수');
      const a = scene.world.config.arena;
      if (p.x < -1 || p.y < -1 || p.x > a.width + 1 || p.y > a.height + 1) out.push('캐릭터가 경기장 밖');
    }
    const saved = localStorage.getItem('projectone.v2');
    if (saved && saved !== JSON.stringify(meta.state)) out.push('저장된 진행이 메모리와 다름');
    for (const [id, p] of Object.entries(meta.state.skills)) if (p.soul < 0 || p.soulEarned < p.soul - 1e-6) out.push('코어 값 이상 ' + id);
    if (meta.state.kernel.points < 0) out.push('커널 포인트 음수');
    return out;
  },
  /** 로그아웃 화면의 누를 수 있는 것 전부 */
  zones() {
    return __osw.returnScene.children.list.filter((o) => o.input && o.input.enabled);
  },
  click(i) {
    const z = this.zones()[i];
    if (!z) return false;
    const p = __osw.returnScene.input.activePointer;
    for (const name of ['pointerover', 'pointerdown', 'pointerup', 'pointerout']) z.emit(name, p, 0, 0, { stopPropagation() {} });
    return true;
  },
  mainStats() {
    const { scene, meta } = __osw;
    const s = scene.controller.skills.get(meta.expedition.state.skillId).result.stats;
    return { damage: s.damage, cooldown: s.cooldown, castTime: s.castTime };
  },
};
`;

const results = [];
let current = '';
function check(ok, what, detail = '') {
  results.push({ group: current, ok: !!ok, what, detail });
  if (!ok) console.log(`  ✗ ${what}${detail ? ` — ${detail}` : ''}`);
}
async function invariants(where) {
  const bad = await ev('__t.inv()');
  check(bad.length === 0, `불변식 (${where})`, bad.join(' / '));
}
async function fresh() {
  await ev(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('projectone')) localStorage.removeItem(k); })()`);
  await load();
}
async function load() {
  await send('Page.navigate', { url: PAGE_URL });
  if (!(await until(`!!window.__osw && __osw.game.scene.isActive('ReturnScene')`, 60000, 250))) throw new Error('게임이 뜨지 않음 (개발 서버가 켜져 있는지 확인)');
  await ev(HELPERS);
  await sleep(300);
}
/** 다이브 시작 (Enter 키로, 안 되면 실패로 기록하고 직접 부름) */
async function dive() {
  await press('Enter');
  let ok = await until('!!__t.ex()', 2500);
  if (!ok) {
    await press('Enter');
    ok = await until('!!__t.ex()', 2500);
  }
  check(ok, '로그아웃 화면에서 Enter로 다이브 시작');
  if (!ok) await ev(`__osw.returnScene.go('expedition')`);
  await until('!!__t.ex()', 2000);
  await sleep(300);
}
/** 로그아웃 (Esc → 확인 창 → Enter) */
async function logout() {
  await press('Escape');
  check(await until('__osw.scene.confirmReturn === true', 2000), 'Esc로 로그아웃 확인 창');
  await press('Enter');
  const ok = await until(`!__t.ex() && __osw.game.scene.isActive('ReturnScene')`, 3000);
  check(ok, '확인 창에서 Enter로 로그아웃');
  if (!ok) await ev(`__osw.scene.exitToReturn()`);
  await sleep(300);
}
/** 새로 불러온 진행이 앞의 것과 같은지 (다르면 다른 항목). 지난 다이브 요약(lastRun)은 저장을 읽을 때 비우는 것이 설계라 뺌 */
async function sameAfterReload(json) {
  const diff = await ev(`(() => { const a = ${JSON.stringify(json)}; const b = JSON.stringify(__osw.meta.state); if (a === b) return ''; const A = JSON.parse(a), B = __osw.meta.state; A.lastRun = B.lastRun; if (JSON.stringify(A) === JSON.stringify(B)) return ''; return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((k) => JSON.stringify(A[k]) !== JSON.stringify(B[k])).map((k) => k + ': ' + JSON.stringify(A[k])?.slice(0, 160) + ' → ' + JSON.stringify(B[k])?.slice(0, 160)).join(' | ') || '키 순서만 다름'; })()`);
  return [diff === '', '새로 고쳐도 진행이 그대로', diff];
}
const STATE = `import('/src/core/expedition/state.ts')`;

const groups = {
  async '시작 화면'() {
    await fresh();
    check((await ev('__osw.currentMusic()')) === (await ev('__osw.musicConfig.logout')), '로그아웃 화면 곡');
    check((await ev('__t.zones().length')) > 5, '로그아웃 화면에 누를 수 있는 것이 있음');
    await invariants('처음 켠 상태');
  },

  async '다이브·구매'() {
    await fresh();
    await dive();
    check((await ev('__t.ex().state.depth')) === 1, '깊이 1에서 시작');
    check((await ev('__osw.currentMusic()')) === (await ev('__osw.musicConfig.scales.alley')), '골목 곡');
    await invariants('다이브 시작');
    // 구매: 데이터를 주고 키마다 개수 +1, 데이터는 비용만큼 줄고, 전투 수치가 바로 바뀜
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, ki: 1e9 }; })()`);
    const lines = await ev('__t.ex().file.lines.map((l) => l.id)');
    for (const [i, id] of lines.entries()) {
      const before = await ev(`(async () => { const st = await ${STATE}; const ex = __t.ex(); return { n: ex.state.counts['${id}'] ?? 0, ki: ex.state.ki, cost: st.costFor(ex.file, ex.file.lines.find((l) => l.id === '${id}'), ex.state.counts['${id}'] ?? 0, ex.tree), stats: __t.mainStats(), dir: ex.state.dir }; })()`);
      await press(String(i + 1));
      await sleep(150);
      const after = await ev(`(() => { const ex = __t.ex(); return { n: ex.state.counts['${id}'] ?? 0, ki: ex.state.ki, stats: __t.mainStats() }; })()`);
      check(after.n === before.n + 1, `[${i + 1}] 키로 ${id} 한 개 구매`, `${before.n} → ${after.n}`);
      // 그 사이 처치로 데이터가 조금 들어오므로 비용만큼 줄었는지는 여유를 두고 봄
      check(before.ki - after.ki > before.cost * 0.5 && before.ki - after.ki <= before.cost + 1e-6, `${id} 구매 비용만큼 데이터 차감`, `비용 ${before.cost}, 줄어든 값 ${before.ki - after.ki}`);
      const changed = after.stats.damage !== before.stats.damage || after.stats.cooldown !== before.stats.cooldown || after.stats.castTime !== before.stats.castTime;
      // 결투 진화는 소탕 구간(b)에서는 수치가 바뀌지 않는 것이 맞음
      const expectChange = !(id === 'form_a' && before.dir === 'b') && !(id === 'form_b' && before.dir === 'a');
      check(changed === expectChange, `${id} 구매가 전투 수치에 바로 반영`, JSON.stringify([before.stats, after.stats]));
      await invariants(`${id} 구매 뒤`);
    }
    // Shift + 1: 살 수 있는 만큼
    const n0 = await ev(`__t.ex().state.counts.blade`);
    await keyDown('Shift');
    await press('1');
    await keyUp('Shift');
    await sleep(150);
    check((await ev(`__t.ex().state.counts.blade`)) > n0 + 1, 'Shift+1로 살 수 있는 만큼 구매');
    await invariants('최대 구매 뒤');
    // 마일스톤·형태 단계가 실제로 켜졌는지 (피해 강화 10개 ×2)
    const m = await ev(`(async () => { const st = await ${STATE}; const ex = __t.ex(); return st.formStep(ex.file, ex.state, ex.tree, 'b'); })()`);
    check(m >= 0, '형태 단계 계산');
  },

  async '방화벽·사망 연출·쓰러짐'() {
    await fresh();
    await dive();
    // 방화벽 5로 이동: 결투 형태, 보스 곡, HUD 제한 시간 = 판정 제한 시간
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 22, form_a: 6, form_b: 6 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(5); __osw.scene.world.player.invulnUntil = 1e9; })()`);
    await sleep(400);
    const g = await ev(`(async () => { const st = await ${STATE}; const ex = __t.ex(); if (!ex.gate) return null; return { dir: ex.state.dir, limit: ex.gate.deadline - ex.gate.start, hud: st.gateTimeLimit(ex.file, ex.tree, ex.gate.depth, !!ex.gate.final), boss: st.gateBoss(ex.file, ex.gate.depth, !!ex.gate.final).sprite, alive: __osw.scene.world.enemies.some((e) => e.alive && e.id === ex.gate.bossId) }; })()`);
    check(!!g, '깊이 5에서 방화벽 시작');
    if (g) {
      check(g.dir === 'a', '방화벽에서 결투 형태');
      check(Math.abs(g.limit - g.hud) < 1e-6, 'HUD 제한 시간 = 실제 제한 시간', `${g.hud} / ${g.limit}`);
      check(g.alive, '보스가 살아 있음');
      check((await ev('__osw.currentMusic()')) === (await ev(`__osw.musicConfig.bosses['${g.boss}']`)), '보스 곡');
    }
    await invariants('방화벽 중');
    // 보스 체력이 실제로 깎이는지 (자동 시전), 잡으면 다음 깊이·소탕 형태·사망 연출·회복
    const hp0 = await ev(`(() => { const ex = __t.ex(); return __osw.scene.world.enemies.find((e) => e.id === ex.gate?.bossId)?.hp ?? 0; })()`);
    await sleep(1500);
    const hp1 = await ev(`(() => { const ex = __t.ex(); return __osw.scene.world.enemies.find((e) => e.id === ex.gate?.bossId)?.hp ?? 0; })()`);
    check(hp1 < hp0, '자동 시전이 보스 체력을 깎음', `${hp0} → ${hp1}`);
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 60 } }; __osw.scene.debugRefresh(); __osw.scene.world.player.invulnUntil = 1e9; window.__sawDeath = false; window.__deathPoll = setInterval(() => { if (__osw.scene.bossDeath) window.__sawDeath = true; }, 16); })()`);
    const cleared = await until('__t.ex() && !__t.ex().gate && __t.ex().state.depth === 6', 30000);
    check(cleared, '보스를 잡으면 깊이 6으로', cleared ? '' : await ev(`(() => { const ex = __t.ex(); if (!ex) return '다이브 없음'; const b = __osw.scene.world.enemies.find((e) => e.id === ex.gate?.bossId); return JSON.stringify({ depth: ex.state.depth, gate: !!ex.gate, integrity: ex.integrity, boss: b ? [b.hp, b.maxHp] : null, left: ex.gateTimeLeft(), ready: ex.gateReady }); })()`));
    await sleep(500);
    check(await ev('window.__sawDeath'), '보스 사망 연출이 시작됨');
    await ev('clearInterval(window.__deathPoll)');
    check((await ev('__t.ex().state.dir')) === 'b', '방화벽 뒤 소탕 형태');
    await sleep(1300);
    check((await ev('__osw.currentMusic()')) === (await ev('__osw.musicConfig.scales.alley')), '방화벽 뒤 축척 곡으로');
    await invariants('방화벽 통과 뒤');
    // 쓰러짐: 무결성 -1, 데이터 유출, 체력 회복
    await ev(`__osw.scene.world.player.invulnUntil = 0`);
    const b = await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, ki: 1000 }; const r = { integrity: ex.integrity, ki: 1000, loss: ex.file.integrity.kiLoss }; const p = __osw.scene.world.player; p.hp = 0; p.dead = true; return r; })()`);
    await until(`__t.ex() && __t.ex().integrity === ${b.integrity - 1}`, 4000);
    const a = await ev(`(() => { const ex = __t.ex(); const p = __osw.scene.world.player; return { integrity: ex.integrity, ki: ex.state.ki, dead: p.dead, hp: p.hp, maxHp: p.maxHp }; })()`);
    check(a.integrity === b.integrity - 1, '쓰러지면 무결성 -1', `${b.integrity} → ${a.integrity}`);
    check(a.ki < b.ki * (1 - b.loss) + 200 && a.ki >= b.ki * (1 - b.loss) - 1e-6, '쓰러지면 데이터 유출', `${b.ki} → ${a.ki}`);
    check(!a.dead && a.hp === a.maxHp, '쓰러진 뒤 체력을 채워 다시 시작');
    await invariants('쓰러진 뒤');
    // 무결성 0: 강제 로그아웃, 코어를 받고 로그아웃 화면으로
    for (let i = 0; i < 5 && (await ev('!!__t.ex() && __t.ex().integrity > 0')); i++) {
      await ev(`(() => { const p = __osw.scene.world.player; p.hp = 0; p.dead = true; })()`);
      await sleep(900);
    }
    const out = await until(`!__t.ex() && __osw.game.scene.isActive('ReturnScene')`, 8000);
    check(out, '무결성 0이면 강제 로그아웃');
    if (!out) await ev(`__osw.scene.exitToReturn()`);
    check((await ev('__osw.meta.state.lastRun?.integrityLost')) > 0, '지난 다이브에 무결성 손실 기록');
    await invariants('강제 로그아웃 뒤');
  },

  async '로그아웃 정산·저장'() {
    await fresh();
    await dive();
    await ev(`__osw.scene.debugJump(12)`);
    await sleep(1200);
    // HUD가 보여 주는 예상 코어 = 실제로 받는 코어
    const shown = await ev(`__osw.scene.hud.soulLine.text.text`);
    const before = await ev(`(() => { const s = __osw.meta.state; const p = s.skills[s.current] ?? { soul: 0, runs: 0 }; return { soul: p.soul ?? 0, runs: p.runs ?? 0, skill: s.current, maxDepth: __t.ex().state.maxDepth }; })()`);
    await logout();
    const after = await ev(`(() => { const s = __osw.meta.state; const p = s.skills['${before.skill}']; return { soul: p.soul, runs: p.runs, best: p.bestDepth, last: s.lastRun, text: __osw.scene.num(p.soul - ${before.soul}) }; })()`);
    check(after.soul > before.soul, '로그아웃하면 코어를 받음', `${before.soul} → ${after.soul}`);
    check(shown.includes(`+${after.text}`), 'HUD 예상 코어 = 실제로 받은 코어', `화면 "${shown}" / 실제 +${after.text}`);
    check(after.best === before.maxDepth, '최고 깊이 기록', `${after.best} / ${before.maxDepth}`);
    check(after.runs === before.runs + 1, '다이브 수 +1');
    check(after.last?.soul === after.soul - before.soul, '지난 다이브 요약의 코어');
    await invariants('로그아웃 뒤');
    // 새로 불러와도 그대로
    const json = await ev('JSON.stringify(__osw.meta.state)');
    await load();
    check(...(await sameAfterReload(json)));
    // 코어 트리 구매: 누를 수 있는 것을 하나씩 눌러 코어가 줄고 트리가 느는지
    await ev(`(() => { const s = __osw.meta.state; const p = s.skills[s.current]; __osw.meta.set({ ...s, skills: { ...s.skills, [s.current]: { ...p, soul: p.soul + 500, soulEarned: p.soulEarned + 500 } } }); })()`);
    await sleep(200);
    const tree0 = await ev(`JSON.stringify(__osw.meta.state.skills[__osw.meta.state.current].tree)`);
    const n = await ev('__t.zones().length');
    let bought = 0;
    for (let i = 0; i < n && bought < 3; i++) {
      const s0 = await ev(`__osw.meta.state.skills[__osw.meta.state.current].soul`);
      await ev(`__t.click(${i})`);
      await sleep(60);
      if (await ev('!!__t.ex()')) {
        await ev(`__osw.scene.exitToReturn()`);
        await sleep(200);
        continue;
      }
      const s1 = await ev(`__osw.meta.state.skills[__osw.meta.state.current].soul`);
      if (s1 < s0) bought++;
      for (let k = 0; k < 2; k++) await press('Escape', 40);
    }
    check(bought > 0, '코어 트리 노드를 눌러 구매', `구매 ${bought}`);
    check((await ev(`JSON.stringify(__osw.meta.state.skills[__osw.meta.state.current].tree)`)) !== tree0, '구매한 노드가 트리에 기록');
    await invariants('코어 트리 구매 뒤');
    // 산 것이 다음 다이브에 들어가는지 (출정의 트리 = 저장된 트리)
    await dive();
    check(await ev(`JSON.stringify(__t.ex().tree) === JSON.stringify(__osw.meta.state.skills[__osw.meta.state.current].tree)`), '다음 다이브가 산 트리를 씀');
    await ev(`__osw.scene.exitToReturn()`);
  },

  async '일곱 스킬'() {
    await fresh();
    const skills = await ev('__osw.meta.file.mainSkills');
    for (const id of skills) {
      current = `스킬 ${id}`;
      // 기록 40: 기록 구간에서 자동 조종·오버클럭을 쓸 수 있게
      await ev(`(() => { const s = __osw.meta.state; const p = s.skills['${id}'] ?? { soul: 0, soulEarned: 0, tree: {}, bestDepth: 0, runs: 0 }; __osw.meta.set({ ...s, current: '${id}', skills: { ...s.skills, ['${id}']: { ...p, bestDepth: 40 } } }); })()`);
      await sleep(150);
      await dive();
      check((await ev('__t.ex().state.skillId')) === id, '고른 스킬로 다이브');
      const d0 = await ev('__t.ex().state.depth');
      // 소탕: 자동 조종 + 오버클럭 ×16
      await ev(`(() => { const sc = __osw.scene; sc.autoMove = true; sc.fluxIndex = 3; sc.fluxOn = true; })()`);
      const bank0 = await ev('__osw.meta.flux.bank');
      await sleep(1500);
      check((await ev('__osw.currentMusic()')) === (await ev('__osw.musicConfig.overclock')), '오버클럭 중 전용 곡');
      await sleep(5000);
      const r = await ev(`(() => { const ex = __t.ex(); const sc = __osw.scene; return ex ? { depth: ex.state.depth, on: sc.fluxOn, speed: sc.fluxSpeedNow, bank: __osw.meta.flux.bank, dmg: sc.world.damageLog?.length ?? -1 } : null; })()`);
      check(!!r, '오버클럭 중 다이브가 이어짐');
      if (r) {
        check(r.depth > d0, '소탕 형태로 깊이가 내려감 (자동 시전·처치)', `${d0} → ${r.depth}`);
        check(r.bank < bank0, '오버클럭이 비축 사이클을 씀', `${bank0} → ${r.bank}`);
      }
      await invariants('소탕·오버클럭');
      await ev(`(() => { const sc = __osw.scene; sc.fluxOn = false; sc.autoMove = false; })()`);
      // 결투: 방화벽으로 옮겨 보스 체력이 깎이는지 (손 조작 키도 눌러 봄)
      await ev(`(() => { const ex = __t.ex(); ex.march = false; ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 30, rapid: 8, form_a: 16, form_b: 16 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(10); __osw.scene.world.player.invulnUntil = 1e9; })()`);
      await sleep(300);
      const gate = await ev('!!__t.ex()?.gate');
      check(gate, '방화벽 시작 (결투 형태)');
      if (gate) {
        const hp0 = await ev(`(() => { const ex = __t.ex(); return __osw.scene.world.enemies.find((e) => e.id === ex.gate?.bossId)?.hp ?? 0; })()`);
        const key = SKILL_KEYS[id] ?? null;
        const hand = await ev(`__osw.scene.gameData.skills.get('${id}')?.mechanics?.a?.type ?? null`);
        let sawHand = false;
        if (key && (hand === 'charge' || hand === 'finisher')) {
          await ev(`window.__hand = false; window.__handPoll = setInterval(() => { const c = __osw.scene.controller; if (c.charge || (c.finisher && c.finisher.state !== 'pending')) window.__hand = true; }, 8)`);
          for (let i = 0; i < 14 && !sawHand; i++) {
            if (hand === 'charge') {
              await keyDown(key);
              await sleep(500);
              await keyUp(key);
            } else await press(key, 40);
            await sleep(90);
            sawHand = await ev('window.__hand');
          }
          await ev('clearInterval(window.__handPoll)');
          check(sawHand, `손 조작(${hand})이 [${key}] 키로 동작`);
        } else await sleep(2500);
        // 한 방형은 쿨타임이 8초라 다음 한 방까지 기다림
        const HP = `(() => { const ex = __t.ex(); if (!ex?.gate) return -1; return __osw.scene.world.enemies.find((e) => e.id === ex.gate.bossId)?.hp ?? -1; })()`;
        await until(`${HP} < ${hp0}`, 12000);
        const hp1 = await ev(HP);
        check(hp1 < hp0, '결투 형태가 보스 체력을 깎음', `${hp0} → ${hp1}`);
      }
      await invariants('결투');
      if (await ev('!!__t.ex()')) await ev(`__osw.scene.exitToReturn()`);
      await until(`__osw.game.scene.isActive('ReturnScene')`, 3000);
      await sleep(200);
      await invariants('로그아웃 뒤');
    }
  },

  async '로그아웃 화면 전부 누르기'() {
    // 상태 세 가지에서 누를 수 있는 것을 무작위로 눌러 예외·저장 불일치·이상한 값이 없는지
    const presets = {
      '처음': ``,
      '코어 많음': `(() => { const s = __osw.meta.state; const sk = {}; for (const id of __osw.meta.file.mainSkills) sk[id] = { soul: 5000, soulEarned: 5000, tree: {}, bestDepth: 60, runs: 5 }; __osw.meta.set({ ...s, skills: sk, automation: ['auto_buy', 'fast_march'], automationOn: ['fast_march'] }); })()`,
      '펌웨어 7·커널': `(() => { document.querySelector('[data-action="kernel-ready"]')?.click(); for (let i = 0; i < 4; i++) document.querySelector('[data-action="kernel-points"]')?.click(); })()`,
    };
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const keys = ['u', 'k', 'h', 'g', 'b', 'Escape', 'Escape'];
    for (const [name, setup] of Object.entries(presets)) {
      current = `로그아웃 화면 (${name})`;
      await fresh();
      if (setup) await ev(setup);
      await sleep(300);
      let clicks = 0;
      for (let step = 0; step < 220; step++) {
        if (rnd() < 0.12) await press(keys[Math.floor(rnd() * keys.length)], 30);
        else {
          const n = await ev('__t.zones().length');
          if (n > 0 && (await ev(`__t.click(${Math.floor(rnd() * n)})`))) clicks++;
          await sleep(25);
        }
        if (await ev('!!__t.ex() || !__osw.game.scene.isActive("ReturnScene")')) {
          // 다이브·훈련장으로 들어갔으면 잠깐 돌리고 돌아옴
          await sleep(400);
          await ev(`__osw.scene.exitToReturn()`);
          await until(`__osw.game.scene.isActive('ReturnScene')`, 3000);
          await sleep(150);
        }
        if (step % 20 === 19) {
          const bad = await ev('__t.inv()');
          if (bad.length) {
            check(false, `불변식 (${step + 1}번째 입력 뒤)`, bad.join(' / '));
            break;
          }
        }
      }
      check(clicks > 100, '누를 수 있는 것을 무작위로 누름', `${clicks}번`);
      await invariants('무작위 입력 뒤');
      const json = await ev('JSON.stringify(__osw.meta.state)');
      await load();
      check(...(await sameAfterReload(json)));
    }
  },

  async '커널'() {
    await fresh();
    await ev(`(() => { document.querySelector('[data-action="kernel-ready"]')?.click(); for (let i = 0; i < 6; i++) document.querySelector('[data-action="kernel-points"]')?.click(); })()`);
    await sleep(300);
    const K = `import('/src/core/meta/meta.ts')`;
    const pts = await ev(`(async () => { const m = await ${K}; return { block: m.rebootBlock(__osw.meta.file, __osw.meta.state), points: m.rebootPoints(__osw.meta.file, __osw.meta.state), have: __osw.meta.state.kernel.points }; })()`);
    check(pts.block === null, '리부트 조건 충족', String(pts.block));
    // 리부트 → 커널 트리 구매 → 다음 다이브에 반영
    const ok = await ev(`(async () => { const m = await ${K}; return __osw.meta.apply(m.reboot(__osw.meta.file, __osw.meta.state)); })()`);
    check(ok, '리부트');
    const k1 = await ev('__osw.meta.state.kernel');
    check(k1.points === pts.have + pts.points.total && k1.reboots === 1, '리부트 포인트·횟수', JSON.stringify(k1));
    check((await ev('__osw.meta.state.graduated.length')) === 0, '리부트하면 펌웨어가 비워짐');
    await ev(`(async () => { const m = await ${K}; for (const id of ['k_power', 'k_soul', 'k_prog_pulse']) __osw.meta.apply(m.buyKernel(__osw.meta.file, __osw.meta.state, id)); __osw.meta.apply(m.setProgram(__osw.meta.file, __osw.meta.state, 'pulse')); })()`);
    const k2 = await ev('__osw.meta.state.kernel');
    check(k2.tree.k_power >= 1 && k2.program === 'pulse', '커널 트리 구매·프로그램 장착', JSON.stringify(k2.tree));
    await invariants('리부트·커널 트리');
    await dive();
    const d = await ev(`(async () => { const kr = await import('/src/core/meta/kernel.ts'); const ex = __t.ex(); return { mult: ex.state.accountMult ?? 1, want: kr.kernelDamageMult(__osw.meta.file, __osw.meta.state.kernel), program: __osw.scene.program?.def?.id ?? null, shift: ex.state.shift ?? ex.shift ?? null }; })()`);
    check(Math.abs(d.mult - d.want) < 1e-9 && d.want > 1, '커널 가속이 다이브 피해 배수에 들어감', JSON.stringify(d));
    check(d.program === 'pulse', '장착한 프로그램이 다이브에 있음');
    await sleep(600);
    await press('c');
    await sleep(200);
    check((await ev('__osw.scene.program.cooldownLeft(__osw.scene.world)')) > 0, '[C]로 프로그램 사용 (쿨타임이 돎)');
    await ev(`__osw.scene.debugJump(12)`);
    await sleep(1200);
    const shown = await ev(`__osw.scene.hud.soulLine.text.text`);
    const s0 = await ev(`__osw.meta.state.skills[__osw.meta.state.current]?.soul ?? 0`);
    await logout();
    const gained = await ev(`__osw.scene.num(__osw.meta.state.skills[__osw.meta.state.current].soul - ${s0})`);
    check(shown.includes(`+${gained}`), '코어 증폭이 있어도 HUD 예상 코어 = 실제로 받은 코어', `화면 "${shown}" / 실제 +${gained}`);
    await invariants('커널 다이브 뒤');
  },
};

let failed = false;
try {
  await sleep(2500);
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) {
      pending.get(d.id)?.(d.result ?? d.error ?? {});
      pending.delete(d.id);
    } else if (d.method === 'Runtime.exceptionThrown') errors.push(`[${current}] ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`.slice(0, 700));
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(`[${current}] console.error: ${d.params.args.map((a) => a.value ?? a.description).join(' ')}`.slice(0, 500));
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.bringToFront');
  await send('Page.navigate', { url: PAGE_URL });
  await until('document.readyState === "complete"', 30000);
  for (const [name, fn] of Object.entries(groups)) {
    if (ONLY && !name.includes(ONLY)) continue;
    current = name;
    console.log(`▶ ${name}`);
    const e0 = errors.length;
    try {
      await fn();
    } catch (e) {
      check(false, '점검이 끝까지 돌지 못함', String(e?.message ?? e).slice(0, 600));
    }
    current = name;
    check(errors.length === e0, '페이지 예외·오류 없음', errors.slice(e0, e0 + 3).join(' | '));
  }
} catch (e) {
  console.error(String(e?.stack ?? e));
  failed = true;
} finally {
  try {
    await Promise.race([send('Browser.close'), sleep(1500)]);
  } catch {
    // 이미 닫힘
  }
  chrome.kill();
  await sleep(500);
  if (!args.includes('--keep')) {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // 크롬이 아직 잡고 있으면 임시 폴더에 남음
    }
  }
}
const bad = results.filter((r) => !r.ok);
console.log(`\n화면 점검: ${results.length - bad.length}/${results.length} 통과${errors.length ? ` · 페이지 오류 ${errors.length}` : ''}`);
for (const r of bad) console.log(`✗ [${r.group}] ${r.what}${r.detail ? ` — ${r.detail}` : ''}`);
process.exit(failed || bad.length ? 1 : 0);
