// 화면 점검 (헤드리스 크롬으로 실제 게임을 돌려 화면 값과 전투 값을 대조). 새 패키지 없이 설치된 크롬과 Node만 씀.
// 사용: 개발 서버(npm run dev)를 켠 채로  node tools/smoke/run.mjs  [--url http://localhost:5173/] [--only 이름,이름] [--shots 폴더] [--keep]
// 규칙·전투 계산은 vitest가 검사하고, 이 도구는 그 둘을 화면에 잇는 부분(ExpeditionScene·ReturnScene·HUD·저장)을 검사합니다.
// 브라우저 저장은 임시 프로필에만 남습니다(사용자의 진행과 무관). 내부 상태는 개발 서버에서만 window.__osw로 봅니다(src/main.ts).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const PAGE_URL = opt('--url', 'http://localhost:5173/');
const ONLY = opt('--only', null);
const SHOTS = opt('--shots', null);
const PORT = 9333 + Math.floor(Math.random() * 500);
/** 점검용 크롬이 뜨기를 기다리는 최대 시간 (ms) */
const CHROME_START_MS = 30000;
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
/** 지금 메뉴 화면 (main·options·controls·confirm, 닫혀 있으면 null) */
const menuPage = () => ev('document.querySelector("#osw-menu")?.dataset.menuPage ?? null');
/** 로그아웃 (Esc 메뉴 → [L] 확인 화면 → Enter) */
async function logout() {
  await press('Escape');
  check(await until('document.querySelector("#osw-menu")?.dataset.menuPage === "main"', 2000), 'Esc로 일시 정지 메뉴');
  await press('l');
  check((await menuPage()) === 'confirm', '[L]로 로그아웃 확인 화면');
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

/** 로그아웃 화면을 무작위로 누를 때의 시작 상태 */
const RETURN_PRESETS = {
  '처음': ``,
  '코어 많음': `(() => { const s = __osw.meta.state; const sk = {}; for (const id of __osw.meta.file.mainSkills) sk[id] = { soul: 5000, soulEarned: 5000, tree: {}, bestDepth: 60, runs: 5 }; __osw.meta.set({ ...s, skills: sk, automation: ['auto_buy', 'fast_march'], automationOn: ['fast_march'] }); })()`,
  '펌웨어 7·커널': `(() => { document.querySelector('[data-action="kernel-ready"]')?.click(); for (let i = 0; i < 4; i++) document.querySelector('[data-action="kernel-points"]')?.click(); })()`,
};

const groups = {
  async '무적 표시'() {
    // 구르기: 몸 색이 바뀐 프레임과 실제 무적인 프레임이 같아야 함 (3D와 예전 화면 모두)
    for (const view of ['3d', '2d']) {
      await fresh();
      await dive();
      if (view === '2d' && !(await ev(`!!__osw.scene.stage`))) continue;
      if (view === '2d') await ev(`(() => { __osw.scene.stage = null; })()`);
      const r = await ev(`new Promise((done) => {
        const { scene } = __osw; const w = scene.world; const rows = [];
        const step = () => {
          const shown = scene.stage ? scene.stage.hero.look.tintAmount > 0 : scene.player.tintTopLeft !== 0xffffff;
          rows.push([shown, w.evading(), w.time < w.player.dodgeUntil]);
          if (rows.length === 1) w.startDodge(0);
          if (rows.length > 45) { scene.events.off('postupdate', step); done(rows); }
        };
        scene.events.on('postupdate', step);
      })`);
      const seen = r.slice(1);
      check(seen.some((x) => x[1]) && seen.every((x) => x[0] === x[1]), `${view}: 무적으로 보이는 프레임 = 실제 무적 프레임`, JSON.stringify(seen.filter((x) => x[0] !== x[1]).slice(0, 5)));
      check(seen.every((x) => !x[2] || x[1]), `${view}: 구르는 모션 내내 무적`);
      if (SHOTS) {
        await sleep(1200);
        await ev(`(() => { const { scene } = __osw; scene.world.startDodge(0); setTimeout(() => scene.game.loop.sleep(), 160); })()`);
        await sleep(400);
        mkdirSync(SHOTS, { recursive: true });
        writeFileSync(join(SHOTS, `evade_${view}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        await ev(`__osw.scene.game.loop.wake()`);
      }
    }
  },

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
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 90 } }; __osw.scene.debugRefresh(); __osw.scene.world.player.invulnUntil = 1e9; window.__sawDeath = false; window.__deathPoll = setInterval(() => { if (__osw.scene.bossDeath) window.__sawDeath = true; }, 16); })()`);
    const cleared = await until('__t.ex() && !__t.ex().gate && __t.ex().state.depth === 6', 60000);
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

  async '알림'() {
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    };
    // 알림 줄은 금방 사라지므로 뜬 제목을 모두 모아 두고 봄
    const collect = () => ev(`(() => { clearInterval(window.__feedPoll); window.__feed = []; window.__feedRight = 0; window.__feedPoll = setInterval(() => { const h = __osw.scene.hud; for (const b of h.feed) if (!window.__feed.includes(b.title)) window.__feed.push(b.title); for (const l of h.feedLines) if (l.text.visible) window.__feedRight = Math.max(window.__feedRight, l.text.x + l.text.width); }, 30); })()`);
    const has = (word) => until(`window.__feed.some((t) => t.includes(${JSON.stringify(word)}))`, 6000);
    await fresh();
    for (const n of [1, 2]) {
      await collect();
      await dive();
      check(await has('다이브 · '), `${n}번째 다이브도 시작 알림`);
      await ev(`(() => { const ex = __t.ex(); __osw.scene.world.player.invulnUntil = 1e9; ex.state = { ...ex.state, ki: 1e6 }; __osw.scene.debugJump(5); })()`);
      check(await has('방화벽 5 · '), `${n}번째 다이브도 방화벽 시작 알림`);
      await keyDown('Shift');
      await press('1');
      await press('4');
      await keyUp('Shift');
      check(await has('도약'), `${n}번째 다이브도 도약 알림`);
      check(await has('진화 · '), `${n}번째 다이브도 진화 알림`);
      await shot(`alert_${n}`);
      check((await ev('window.__feedRight')) < 230, '알림이 왼쪽 가장자리에만 있음', String(await ev('window.__feedRight')));
      if (n === 1) await logout();
    }
    // 보스 단계 전환·돌파
    await ev(`(() => { window.__killPoll = setInterval(() => { const ex = __t.ex(); const w = __osw.scene.world; const b = w.enemies.find((e) => e.id === ex?.gate?.bossId); if (b && !b.sequence && !(b.invulnUntil > w.time)) w.dealDamage(b, b.maxHp, 'test'); }, 200); })()`);
    check(await has('2단계'), '단계 전환 알림');
    await sleep(700);
    await shot('alert_phase');
    check(await until('window.__feed.some((t) => t.includes("방화벽 5 돌파"))', 60000), '돌파 알림');
    await shot('alert_clear');
    await ev(`(() => { clearInterval(window.__killPoll); clearInterval(window.__feedPoll); __osw.scene.world.threats = false; })()`);
    await ev(`__osw.scene.hud.banner('gate', '점검용')`);
    await sleep(2200);
    check(!(await ev(`__osw.scene.hud.feed.some((b) => b.title === '점검용')`)), '2초 안에 사라짐');
    await invariants('알림 뒤');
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
      // 열린 창이 있으면 닫음 (열린 창이 없을 때의 Esc는 옵션 창을 여므로 바로 닫음)
      await press('Escape', 40);
      await ev('__osw.closeMenu()');
      await sleep(150);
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
          if (hand === 'charge') {
            // 차징: 쿨타임(8초)이 돌아 시전이 시작되는 순간 키를 누르고 있어야 함 → 볼 때까지 누르고 있음
            await keyDown(key);
            sawHand = await until('window.__hand', 14000);
            await keyUp(key);
          } else {
            for (let i = 0; i < 100 && !sawHand; i++) {
              await press(key, 40);
              sawHand = await ev('window.__hand');
            }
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

  // 상태 세 가지에서 누를 수 있는 것을 무작위로 눌러 예외·저장 불일치·이상한 값이 없는지 (따로 돌릴 수 있게 상태마다 한 묶음)
  ...Object.fromEntries(Object.entries(RETURN_PRESETS).map(([name, setup], i) => [`로그아웃 화면 (${name})`, async () => {
    let seed = 12345 + i;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const keys = ['u', 'k', 'h', 'g', 'b', 'Escape', 'Escape'];
    await fresh();
    if (setup) await ev(setup);
    await sleep(300);
    let clicks = 0;
    for (let step = 0; step < 220; step++) {
      if (rnd() < 0.12) {
        await press(keys[Math.floor(rnd() * keys.length)], 30);
        if (await ev('!!document.querySelector("#osw-menu")')) {
          await ev(`document.querySelector('[data-menu-action="옵션"]')?.click()`);
          const nb = await ev('document.querySelectorAll("#osw-menu .vals button").length');
          // 디버그 패널 줄은 건드리지 않음 (패널 버튼으로 상태를 만들기 때문)
          await ev(`(() => { const b = [...document.querySelectorAll('#osw-menu .vals button')].filter((x) => !x.dataset.menuValue.startsWith('디버그'))[${Math.floor(rnd() * 100)} % ${Math.max(1, nb - 2)}]; b?.click(); })()`);
          await ev('__osw.closeMenu()');
        }
      } else {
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
  }])),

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
  async '훈련장'() {
    await fresh();
    await press('t');
    check(await until(`__osw.game.scene.isActive('ExpeditionScene') && !__t.ex() && __osw.scene.world.enemies.length > 0`, 3000), '[T]로 훈련장 (적 배치)');
    await sleep(1200);
    check((await ev('__osw.currentMusic()')) === (await ev('__osw.musicConfig.scales.alley')), '훈련장 곡 (골목)');
    check(await ev('!!__osw.scene.controller.evaluation'), '훈련장 평가가 전투에 들어감');
    // 배치 세 가지에서 스킬 키 전부·궁극기·구르기·토글 키를 눌러 예외가 없고 피해가 들어가는지
    for (const mode of ['1', '2', '3']) {
      await press(mode);
      await sleep(400);
      const hp0 = await ev('__osw.scene.world.enemies.reduce((a, e) => a + e.hp, 0)');
      const n0 = await ev('__osw.scene.world.totalDamage ?? -1');
      for (const k of [...Object.values(SKILL_KEYS), 'r', ' ']) {
        await press(k, 260);
        await sleep(260);
      }
      await until('__osw.scene.world.measuredDps() > 0', 8000, 200);
      const dealt = await ev('__osw.scene.world.measuredDps()');
      check(dealt > 0, `배치 ${mode}: 스킬 키로 피해가 들어감`, `측정 DPS ${dealt}, 체력 합 ${hp0}, ${n0}`);
      await invariants(`훈련장 배치 ${mode}`);
    }
    // 없앤 단축키(T·M·H·G·N·B·L·P)는 아무것도 바꾸지 않음
    const before = await ev(`JSON.stringify([__osw.scene.autoRotation, __osw.scene.world.enemyMovement, __osw.scene.world.threats, __osw.getNotation(), document.getElementById('layout').classList.contains('panel-closed')])`);
    for (const k of ['h', 'b', 'n', 'm', 'g', 't', 'l', 'p']) await press(k, 60);
    check((await ev(`JSON.stringify([__osw.scene.autoRotation, __osw.scene.world.enemyMovement, __osw.scene.world.threats, __osw.getNotation(), document.getElementById('layout').classList.contains('panel-closed')])`)) === before, '없앤 단축키는 동작하지 않음');
    // Esc 메뉴: 훈련장 토글이 옵션 줄로
    await press('Escape');
    check((await ev('__osw.menuOpen()')) && (await menuPage()) === 'main', 'Esc로 훈련장 메뉴');
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp']) await press(k, 40);
    check(await ev(`document.querySelector('#osw-menu .item.focus')?.dataset.menuAction === '옵션'`), '방향키로 항목 고르기');
    await press('Enter');
    check((await menuPage()) === 'options', 'Enter로 옵션 화면');
    check(await ev(`document.querySelector('#osw-menu .tabbtn.on')?.dataset.menuTab === '훈련장'`), '훈련장에서는 훈련장 탭이 먼저');
    const t0 = await ev('__osw.scene.world.time');
    await sleep(500);
    check((await ev('__osw.scene.world.time')) === t0, '메뉴가 열려 있는 동안 전투가 멈춤');
    for (const [row, get] of [['자동 시전', '__osw.scene.autoRotation'], ['적 이동', '__osw.scene.world.enemyMovement'], ['적 공격', '__osw.scene.world.threats']]) {
      const v0 = await ev(get);
      await ev(`document.querySelector('[data-menu-value="${row}:${v0 ? '꺼짐' : '켜짐'}"]').click()`);
      check((await ev(get)) === !v0, `메뉴에서 ${row} 바꾸기`);
      await ev(`document.querySelector('[data-menu-value="${row}:${v0 ? '켜짐' : '꺼짐'}"]').click()`);
    }
    // 키보드로 값 바꾸기: 첫 줄(자동 시전)에서 ←→
    await ev(`document.querySelector('[data-menu-tab="훈련장"]').click()`);
    const ar0 = await ev('__osw.scene.autoRotation');
    await press(ar0 ? 'ArrowRight' : 'ArrowLeft', 40);
    check((await ev('__osw.scene.autoRotation')) === !ar0, '←→로 값 바꾸기');
    await press(ar0 ? 'ArrowLeft' : 'ArrowRight', 40);
    await press('e', 40);
    check(await ev(`document.querySelector('#osw-menu .tabbtn.on')?.dataset.menuTab === '화면'`), '[E]로 다음 탭');
    await press('Escape');
    check((await menuPage()) === 'main', 'Esc로 첫 화면으로');
    await press('Escape');
    check(await ev('!document.querySelector("#osw-menu")'), 'Esc로 메뉴 닫기');
    await sleep(300);
    check(await ev(`__osw.game.scene.isActive('ExpeditionScene') && !__osw.menuOpen()`), '메뉴를 닫으면 훈련장으로 돌아옴 (닫은 Esc가 다시 열지 않음)');
    await sleep(1200);
    await invariants('훈련장 메뉴 뒤');
    await press('Escape');
    await press('l');
    check(await until(`__osw.game.scene.isActive('ReturnScene')`, 3000), '메뉴에서 [L]로 로그아웃 화면');
    check(await ev(`localStorage.getItem('projectone.v2') === null || localStorage.getItem('projectone.v2') === JSON.stringify(__osw.meta.state)`), '훈련장은 진행을 바꾸지 않음');
  },

  async '융합 체험'() {
    await fresh();
    await press('y');
    check(await until(`!!__osw.scene.fusionLab`, 3000), '[Y]로 융합 체험');
    const cap = await ev('__osw.meta.file.fusion.cap');
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      const lab = await ev('({ partner: __osw.scene.fusionLab.partners[__osw.scene.fusionLab.index], on: __osw.scene.fusionLab.on })');
      seen.add(lab.partner);
      current = `융합 체험 ${lab.partner}`;
      for (const mode of ['1', '2']) {
        await press(mode);
        // 모아 터뜨리는 혼종(발도 4번째, 천공 표식 5개)도 나오도록 넉넉히
        await until('__osw.scene.fusionLab.fused > 0', 9000, 200);
        await sleep(1500);
        const r = await ev('({ fused: __osw.scene.fusionLab.fused, total: __osw.scene.fusionLab.total, dir: __osw.scene.controller.evaluation ? __osw.scene.world.mode.scenario : null })');
        check(r.fused > 0, `배치 ${mode}: 혼종 피해가 들어감`, JSON.stringify(r));
        check(r.total > 0 && r.fused / r.total <= cap / (1 + cap) + 0.2, `배치 ${mode}: 혼종 몫이 상한 근처를 넘지 않음`, `${(r.fused / r.total).toFixed(3)} (상한 몫 ${(cap / (1 + cap)).toFixed(3)})`);
        await invariants(`배치 ${mode}`);
      }
      await press('c');
      await sleep(300);
    }
    current = '융합 체험';
    check(seen.size === 6, '[C]로 상대 6개를 모두 돎', [...seen].join(','));
    // 버전: [Z]로 올리면 혼종 몫 계수가 커짐
    const v0 = await ev('__osw.scene.fusionLab.version');
    await press('z');
    check((await ev('__osw.scene.fusionLab.version')) === v0 + 1, '[Z]로 펌웨어 버전');
    // 끄기: 혼종 피해가 더 들어가지 않음
    await sleep(2500);
    await press('o');
    await sleep(600);
    check((await ev('__osw.scene.fusionLab.on')) === false, '[O]로 융합 끄기');
    // 끄는 순간 날아가던 혼종은 마저 들어가므로, 조금 뒤부터 늘지 않는지 봄
    await sleep(2500);
    const off0 = await ev('({ fused: __osw.scene.fusionLab.fused, total: __osw.scene.fusionLab.total })');
    await sleep(3500);
    const off = await ev('({ fused: __osw.scene.fusionLab.fused, total: __osw.scene.fusionLab.total })');
    check(off.fused === off0.fused && off.total > off0.total, '끄면 혼종 피해가 더 들어가지 않음', JSON.stringify([off0, off]));
    await invariants('융합 끔');
    await press('Escape');
    await press('l');
    check(await until(`__osw.game.scene.isActive('ReturnScene')`, 3000), 'Esc → [L]로 로그아웃 화면');
  },

  async '도전 다이브'() {
    await fresh();
    const M = `import('/src/core/meta/meta.ts')`;
    const locked = await ev(`(async () => { const m = await ${M}; return m.challengesUnlocked(__osw.meta.file, __osw.meta.state); })()`);
    check(locked === false, '펌웨어가 모자라면 도전이 잠김');
    await press('h');
    check((await ev('__osw.returnScene.challengeOpen')) === false, '잠긴 동안 [H] 창이 열리지 않음');
    await ev(`document.querySelector('[data-action="kernel-ready"]')?.click()`);
    await sleep(300);
    check(await ev(`(async () => { const m = await ${M}; return m.challengesUnlocked(__osw.meta.file, __osw.meta.state); })()`), '펌웨어 7개면 도전이 열림');
    await press('h');
    check((await ev('__osw.returnScene.challengeOpen')) === true, '[H]로 도전 창');
    await press('Escape');
    const list = await ev('__osw.meta.baseFile.challenges.list.map((c) => ({ id: c.id, goal: c.goalDepth, rule: c.rule, reward: c.reward }))');
    const get = (path) => `'${path}'.split('.').reduce((o, k) => o?.[k], F)`;
    for (const c of list) {
      current = `도전 ${c.id}`;
      const ok = await ev(`(async () => { const m = await ${M}; return __osw.meta.apply(m.selectChallenge(__osw.meta.file, __osw.meta.state, '${c.id}')); })()`);
      check(ok, '도전 걸기');
      const base = await ev(`(() => { const F = __osw.meta.file; return [${c.rule.map((r) => get(r.path)).join(', ')}]; })()`);
      await dive();
      const inDive = await ev(`(() => { const F = __t.ex().file; return { v: [${c.rule.map((r) => get(r.path)).join(', ')}], integrity: __t.ex().integrityMax, same: F === __osw.meta.file }; })()`);
      c.rule.forEach((r, i) => {
        const want = r.op === 'set' ? r.value : r.op === 'mul' ? base[i] * r.value : base[i] + r.value;
        check(Math.abs(inDive.v[i] - want) < 1e-9, `규칙 ${r.path}가 다이브에 걸림`, `${base[i]} → ${inDive.v[i]} (기대 ${want})`);
      });
      check(inDive.same, '화면이 쓰는 규칙 = 다이브 규칙');
      // 도전 중에는 자동 조종·오버클럭을 쓸 수 없음
      await ev(`(() => { const sc = __osw.scene; sc.autoMove = true; sc.fluxOn = true; })()`);
      check(await until('!__osw.scene.fluxOn', 4000), '도전 중에는 오버클럭이 꺼짐');
      // 목표 깊이에 닿고 로그아웃하면 달성
      await ev(`(() => { __osw.scene.world.player.invulnUntil = 1e9; __osw.scene.debugJump(${c.goal}); })()`);
      await sleep(600);
      await invariants('도전 다이브 중');
      check((await ev('__t.ex().state.maxDepth')) >= c.goal, '목표 깊이 도달');
      await logout();
      check(await ev(`__osw.meta.state.challengesDone.includes('${c.id}')`), '로그아웃하면 달성 기록');
      check((await ev('__osw.meta.state.challenge')) === null, '달성하면 걸린 도전이 풀림');
      const after = await ev(`(() => { const F = __osw.meta.file, B = __osw.meta.baseFile; return ${JSON.stringify(c.reward)}.map((r) => { const g = (o) => r.path.split('.').reduce((x, k) => x?.[k], o); return { path: r.path, now: g(F), base: g(B), op: r.op, value: r.value }; }); })()`);
      for (const r of after) {
        // 커널 계약 등 다른 덮어쓰기가 없는 상태라 원본에 보상만 얹힌 값이어야 함
        const want = r.op === 'set' ? r.value : r.op === 'mul' ? r.base * r.value : r.base + r.value;
        check(Math.abs(r.now - want) < 1e-9, `보상 ${r.path}가 영구 적용`, `${r.base} → ${r.now} (기대 ${want})`);
      }
      await invariants('도전 달성 뒤');
    }
    current = '도전 다이브';
    const json = await ev('JSON.stringify(__osw.meta.state)');
    await load();
    check(...(await sameAfterReload(json)));
    await dive();
    check((await ev('__t.ex().integrityMax')) === (await ev('__osw.meta.file.integrity.max')), '보상(무결성 +1)이 보통 다이브에 들어감');
    await ev(`__osw.scene.exitToReturn()`);
  },

  async '오프라인 일괄 처리'() {
    await fresh();
    await press('b');
    check(await ev('!!__osw.returnScene.forward && __osw.returnScene.forward.dives === 0'), '기록이 없으면 일괄 처리 0번');
    await press('Enter');
    check(await ev('!__t.ex()'), '일괄 처리 창이 열린 동안 Enter가 다이브를 시작하지 않음');
    await press('Escape');
    await ev(`(() => { const s = __osw.meta.state; __osw.meta.set({ ...s, skills: { ...s.skills, [s.current]: { soul: 300, soulEarned: 1000, tree: {}, bestDepth: 60, runs: 4 } } }); })()`);
    await sleep(200);
    await press('b');
    const plan = await ev('__osw.returnScene.forward');
    const b0 = await ev('({ bank: __osw.meta.flux.bank, p: __osw.meta.state.skills[__osw.meta.state.current] })');
    check(plan && plan.dives > 0 && plan.spend <= b0.bank + 1e-6 && plan.depth <= 60, '기록 60이면 계획이 나옴', JSON.stringify(plan));
    await press('Enter');
    await sleep(300);
    const b1 = await ev('({ bank: __osw.meta.flux.bank, p: __osw.meta.state.skills[__osw.meta.state.current], open: !!__osw.returnScene.forward })');
    check(Math.abs(b0.bank - b1.bank - plan.spend) < 2, '비축 사이클을 계획만큼 씀', `${b0.bank} → ${b1.bank} (계획 ${plan.spend})`);
    check(b1.p.soul === b0.p.soul + plan.soul && b1.p.soulEarned === b0.p.soulEarned + plan.soul, '코어를 계획만큼 받음');
    check(b1.p.runs === b0.p.runs + plan.dives && b1.p.bestDepth === 60, '다이브 수만 늘고 기록은 그대로');
    check(!b1.open, '실행하면 창이 닫힘');
    await invariants('일괄 처리 뒤');
    // 남은 비축 사이클로 다시: 모자라면 0번이고 Enter가 아무것도 바꾸지 않음
    await press('b');
    const plan2 = await ev('__osw.returnScene.forward');
    if (plan2.dives === 0) {
      await press('Enter');
      check((await ev('__osw.meta.state.skills[__osw.meta.state.current].soul')) === b1.p.soul, '비축 사이클이 모자라면 아무것도 받지 않음');
    }
    await press('Escape');
    const json = await ev('JSON.stringify(__osw.meta.state)');
    const bank = await ev('__osw.meta.flux.bank');
    await load();
    check(...(await sameAfterReload(json)));
    check(Math.abs((await ev('__osw.meta.flux.bank')) - bank) < 5, '쓴 비축 사이클이 새로 고쳐도 그대로', `${bank} → ${await ev('__osw.meta.flux.bank')}`);
  },
  async '옵션'() {
    await fresh();
    // 로그아웃 화면: Esc = 옵션 창, 숫자 표기 세 가지
    await ev(`(() => { const s = __osw.meta.state; __osw.meta.set({ ...s, skills: { ...s.skills, [s.current]: { soul: 123456789, soulEarned: 4.5e15, tree: {}, bestDepth: 40, runs: 3 } } }); })()`);
    await press('Escape');
    check((await menuPage()) === 'main', '로그아웃 화면에서 Esc로 메뉴');
    await press('o');
    check((await menuPage()) === 'options', '[O]로 옵션 화면');
    const texts = () => ev(`__osw.returnScene.children.list.filter((o) => o.type === 'Text').map((o) => o.text).join('|')`);
    for (const [name, soul, earned] of [['Scientific', '1.23e8', '4.50e15'], ['Engineering', '123e6', '4.50e15'], ['Standard', '123M', '4.50Qa']]) {
      await ev(`[...document.querySelectorAll('#osw-menu .vals button')].find((b) => b.textContent.startsWith('${name}')).click()`);
      await sleep(150);
      const t = await texts();
      check(t.includes(soul) && t.includes(earned), `${name} 표기가 로그아웃 화면에 바로 반영`, `${soul}, ${earned} 를 찾지 못함`);
      check((await ev('__osw.getNotation()')) === name.toLowerCase(), `${name} 선택 저장`);
    }
    await ev(`[...document.querySelectorAll('#osw-menu .vals button')].find((b) => b.textContent.startsWith('Engineering')).click()`);
    // 소리·배경 음악·이펙트 투명도
    await ev(`document.querySelector('[data-menu-value="전체 소리:꺼짐"]').click()`);
    check((await ev(`localStorage.getItem('projectone.muted')`)) === '1', '전체 소리 끄기');
    await sleep(1300);
    check((await ev('__osw.currentMusic()')) === null || (await ev(`[...document.querySelectorAll('audio')].every((a) => a.paused || a.muted || a.volume === 0)`)) !== false, '소리를 끄면 배경 음악도 멈춤');
    await ev(`document.querySelector('[data-menu-value="전체 소리:켜짐"]').click()`);
    check((await ev(`localStorage.getItem('projectone.muted')`)) !== '1', '전체 소리 켜기');
    // 음량 막대: 소리 탭에서 키보드로 (둘째 줄 효과음, 넷째 줄 배경 음악)
    await ev(`document.querySelector('[data-menu-tab="소리"]').click()`);
    await press('ArrowDown', 40);
    for (let i = 0; i < 3; i++) await press('ArrowLeft', 40);
    check((await ev(`localStorage.getItem('projectone.sfxVolume')`)) === '0.7', '효과음 음량 막대', await ev(`localStorage.getItem('projectone.sfxVolume')`));
    for (let i = 0; i < 3; i++) await press('ArrowRight', 40);
    await press('ArrowDown', 40);
    await press('ArrowDown', 40);
    for (let i = 0; i < 5; i++) await press('ArrowLeft', 40);
    check((await ev(`localStorage.getItem('projectone.musicVolume')`)) === '0.5', '배경 음악 음량 막대');
    await sleep(1300);
    const vols = await ev(`[...document.querySelectorAll('audio')].filter((a) => !a.paused).map((a) => a.volume)`);
    const musicMax = await ev('__osw.musicConfig.volume');
    check(vols.every((v) => v <= musicMax * 0.5 + 1e-6), '배경 음악 음량이 실제 재생에 반영', JSON.stringify(vols));
    for (let i = 0; i < 5; i++) await press('ArrowRight', 40);
    await ev(`document.querySelector('[data-menu-value="배경 음악:꺼짐"]').click()`);
    check((await ev(`localStorage.getItem('projectone.musicOff')`)) === '1', '배경 음악만 끄기');
    await ev(`document.querySelector('[data-menu-value="배경 음악:켜짐"]').click()`);
    await ev(`document.querySelector('[data-menu-value="이펙트 투명도:40%"]').click()`);
    check((await ev(`localStorage.getItem('projectone.fxOpacity')`)) === '0.4', '이펙트 투명도');
    await ev(`document.querySelector('[data-menu-value="이펙트 투명도:100%"]').click()`);
    // 디버그 패널 맨 위: 백그라운드 소리(기본 안 들리기)와 플레이 로그
    const top = await ev(`[...document.querySelectorAll('#debug-panel section h3')].slice(0, 2).map((h) => h.textContent).join(',')`);
    check(top === '백그라운드 소리,플레이 로그', '디버그 패널 맨 위에 백그라운드 소리와 플레이 로그', top);
    const bg = () => ev(`[document.querySelector('[data-action="background-sound"].on').textContent, __osw.game.sound.pauseOnBlur].join(',')`);
    check((await bg()) === '안 들리기,true', '백그라운드 소리는 기본으로 안 들림', await bg());
    await ev(`document.querySelector('[data-action="background-sound"][data-on="1"]').click()`);
    check((await bg()) === '들리기,false', '백그라운드 소리 들리기', await bg());
    await ev(`document.querySelector('[data-action="background-sound"][data-on="0"]').click()`);
    check((await bg()) === '안 들리기,true', '백그라운드 소리 다시 끄기', await bg());
    // 디버그 패널 줄
    const hidden0 = await ev(`document.getElementById('layout').classList.contains('panel-closed')`);
    await ev(`document.querySelector('[data-menu-value="디버그 패널:${hidden0 ? '보임' : '숨김'}"]').click()`);
    check((await ev(`document.getElementById('layout').classList.contains('panel-closed')`)) === !hidden0, '옵션에서 디버그 패널 열고 닫기');
    await ev(`document.querySelector('[data-menu-value="디버그 패널:${hidden0 ? '숨김' : '보임'}"]').click()`);
    // 열려 있는 동안 화면 키는 먹지 않음
    await press('Enter');
    check(await ev('!__t.ex()'), '옵션 창이 열린 동안 Enter가 다이브를 시작하지 않음');
    await press('Escape');
    await press('Escape');
    await sleep(250);
    check(await ev('!document.querySelector("#osw-menu") && !__osw.menuOpen()'), 'Esc 두 번으로 닫힘 (다시 열리지 않음)');
    // 새로 고쳐도 표기 유지
    await load();
    check((await ev('__osw.getNotation()')) === 'engineering', '표기가 새로 고쳐도 유지');
    // 다이브: Esc 확인 창 → [O] 옵션, 그동안 멈춤, 닫으면 확인 창 그대로
    await dive();
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, ki: 2.5e10 }; })()`);
    await sleep(300);
    check((await ev(`__osw.scene.hud.kiText?.text?.text ?? __osw.fmt(2.5e10)`)).includes('e9'), '다이브 HUD 숫자도 Engineering 표기');
    await press('Escape');
    check((await menuPage()) === 'main', 'Esc로 일시 정지 메뉴');
    await press('o');
    check((await menuPage()) === 'options', '메뉴에서 [O]로 옵션 화면');
    const t0 = await ev('__t.ex().state.time');
    await sleep(500);
    check((await ev('__t.ex().state.time')) === t0, '옵션 창이 열린 동안 다이브가 멈춤');
    await ev(`[...document.querySelectorAll('#osw-menu .vals button')].find((b) => b.textContent.startsWith('Standard')).click()`);
    await press('Escape');
    check((await menuPage()) === 'main' && (await ev('!!__t.ex()')), '옵션에서 Esc로 첫 화면');
    await press('l');
    check((await menuPage()) === 'confirm' && (await ev(`document.querySelector('#osw-menu .line.soul, #osw-menu .line.dim') !== null`)), '[L]로 로그아웃 확인 화면 (받을 코어 표시)');
    await press('Escape');
    check((await menuPage()) === 'main' && (await ev('!!__t.ex()')), '확인 화면에서 Esc로 취소');
    await press('Escape');
    await sleep(250);
    check((await ev('!__osw.menuOpen() && !!__t.ex()')), 'Esc로 계속 싸우기');
    const t1 = await ev('__t.ex().state.time');
    await sleep(400);
    check((await ev('__t.ex().state.time')) > t1, '닫으면 다이브가 다시 흐름');
    // 없앤 단축키: 다이브에서도 소리·표기·투명도가 바뀌지 않음
    for (const k of ['l', 'n', 'b', 'p']) await press(k, 50);
    check((await ev(`[localStorage.getItem('projectone.muted') === '1', __osw.getNotation(), localStorage.getItem('projectone.fxOpacity')].join()`)) === 'false,standard,1', '없앤 단축키(L·N·B·P)는 다이브에서 동작하지 않음');
    await invariants('옵션 뒤 다이브');
    await ev(`__osw.scene.exitToReturn()`);
  },

  async '보스 예고'() {
    await fresh();
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    };
    // [장면, 단계, 공격, 찍을 때(예고 시작 뒤 ms)]
    for (const [spot, phase, attack, times] of [
      ['gate_30', 0, 'titan_flamer', [600, 1600]],
      ['gate_30', 2, 'titan_flame_rev', [600]],
      ['gate_35', 1, 'queen_shift', [900]],
      ['gate_35', 0, 'queen_ring', [800, 1900]],
      ['gate_15', 1, 'shadow_feint', [250, 500]],
      ['cerberus', 0, 'kern_a_quake', [900]],
      // 두 번째 바퀴 보스 (색·이름·흘러가는 위험 지대)와 케르베로스의 새 공격
      ['gate_55', 0, 're_swarm_wall', [700, 1900]],
      ['gate_60', 1, 're_crusher_pair', [1700]],
      ['gate_65', 0, 're_shadow_clock', [800]],
      ['gate_70', 0, 're_sniper_rails', [900]],
      ['gate_75', 0, 're_priest_orbs', [1900]],
      ['gate_80', 0, 're_titan_flip', [800]],
      ['gate_85', 1, 're_queen_spiral', [1900]],
      ['gate_90', 0, 're_shogun_grid', [700]],
      ['cerberus', 2, 'kern_orbit', [2000]],
      ['cerberus', 3, 'kern_orbit_howl', [1500]],
    ]) {
      await ev(`(() => { const s = document.querySelector('[data-spot-set=phase]'); s.value = '${phase}'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[data-spot="${spot}"]').click(); })()`);
      check(await until(`__osw.meta.trial && !!__t.ex()?.gate`, 60000, 200), `${spot} 시작`);
      // 기다리는 동안 자동 공격에 쓰러지거나 단계가 넘어가지 않게
      await ev(`(() => { const w = __osw.scene.world; w.player.invulnUntil = 1e9; const b = w.enemies.find((e) => e.id === __t.ex().gate?.bossId); if (b) b.invulnUntil = 1e9; })()`);
      if (Number(spot.slice(5)) > 50) {
        await sleep(900);
        await shot(`boss_${spot}_banner`);
      }
      await sleep(5200); // 시작 배너가 사라진 뒤
      if (Number(spot.slice(5)) > 50) check(await ev(`__osw.scene.world.enemies.find((e) => e.id === __t.ex().gate?.bossId)?.type.endsWith('_re')`), `${spot}: 두 번째 바퀴 보스`);
      const ok = await ev(`(() => {
        const w = __osw.scene.world; const b = w.enemies.find((e) => e.id === __t.ex().gate?.bossId);
        const a = b && w.config.threat.attacks[b.type].find((x) => x.id === '${attack}');
        if (!a) return false;
        w.player.invulnUntil = 1e9; b.hp = b.maxHp * 0.99; b.invulnUntil = 1e9; b.stunnedUntil = 0; w.clearThreats();
        // 프레임마다 보스가 옮긴 거리 (게임 시간 1/60초 기준)
        window.__jump = 0; let x = b.x, y = b.y, t = w.time;
        const tick = () => { if (!b.alive || w !== __osw.scene.world) return; if (w.time > t) { window.__jump = Math.max(window.__jump, Math.hypot(b.x - x, b.y - y) / Math.max(1, (w.time - t) * 60)); x = b.x; y = b.y; t = w.time; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        w.forceAttack(b, a); return true; })()`);
      check(ok, `${attack} 예고`);
      const lap = await ev(`(() => { const n = __osw.scene.bossName.getBounds(), l = __osw.scene.bossLines.getBounds(); return [Math.round(n.right - l.left), __osw.scene.bossName.scale]; })()`);
      check(lap[0] <= 0 && lap[1] >= 0.75, `${spot}: 보스 이름이 체력 숫자와 겹치지 않고 읽을 만한 크기`, lap.join(' / '));
      let at = 0;
      for (const ms of times) {
        await sleep(ms - at);
        at = ms;
        await shot(`boss_${attack}_${ms}`);
      }
      await sleep(1200);
      const jump = await ev('window.__jump');
      check(jump < 60, `${attack}: 보스가 한 프레임에 건너뛰지 않음`, `${Math.round(jump)}px`);
      await ev('__osw.scene.leaveSpot()');
      await sleep(400);
    }
  },

  // 2026-12-25: 보스 계열마다 고른 예고·타격 소리, 강화 보스는 낮게, 그로기 시작·끝 소리
  async '보스 소리'() {
    await fresh();
    // 스피커로 나가기 직전에서 봄: 실제로 틀어진 소리(파일 이름)와 나온 소리의 가장 큰 값
    await ev(`(() => {
      window.__sfx = []; window.__out = { peak: 0 };
      const cache = __osw.scene.cache.audio, start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function () { const k = cache.getKeys().find((x) => cache.get(x) === this.buffer); if (k) window.__sfx.push([k]); return start.apply(this, arguments); };
      const { context, masterVolumeNode } = __osw.scene.sound, an = context.createAnalyser(), x = new Float32Array(2048);
      an.fftSize = 2048; masterVolumeNode.connect(an);
      setInterval(() => { an.getFloatTimeDomainData(x); const p = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0); window.__out.peak = Math.max(window.__out.peak, p); }, 40);
    })()`);
    const boss = `__osw.scene.world.enemies.find((e) => e.id === __t.ex().gate?.bossId)`;
    const start = async (spot, phase = 0) => {
      // 보스는 나오자마자 첫 공격을 예고하므로 시작하기 전에 비움
      await ev(`(() => { window.__sfx.length = 0; window.__out.peak = 0; const s = document.querySelector('[data-spot-set=phase]'); s.value = '${phase}'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[data-spot="${spot}"]').click(); })()`);
      check(await until(`__osw.meta.trial && !!__t.ex()?.gate`, 60000, 100), `${spot} 시작`);
      await ev(`(() => { __osw.scene.world.player.invulnUntil = 1e9; ${boss}.invulnUntil = 1e9; })()`);
    };
    const heard = (id) => `window.__sfx.some(([k]) => k === 'sfx_${id}')`;
    const families = ['swarm', 'crusher', 'shadow', 'sniper', 'priest', 'titan', 'queen', 'shogun', 'volt', 'bass'];
    for (const [spot, family, phase] of [
      ...families.map((f, i) => [`gate_${(i + 1) * 5}`, f, 0]),
      ['gate_55', 'swarm', 0],
      ['aegis_outer', 'aegis', 0],
      ['aegis', 'aegis', 0],
      ['cerberus', 'aegis', 0],
      ['cerberus', 'cerberus', 2],
    ]) {
      await start(spot, phase);
      for (const kind of ['warn', 'hit']) check(await until(heard(`${kind}_${family}`), 15000, 50), `${spot} ${phase + 1}단계: ${kind}_${family} 재생`);
      const own = await ev(`[...new Set(window.__sfx.map(([k]) => k).filter((k) => /^sfx_(warn_|hit_|boss_impact)/.test(k)))].sort().join(' ')`);
      check(own.split(' ').every((k) => k === `sfx_warn_${family}` || k === `sfx_hit_${family}`), `${spot} ${phase + 1}단계: 자기 계열의 소리만`, own);
      const peak = await ev('window.__out.peak');
      check(peak > 0.02 && peak < 1, `${spot} ${phase + 1}단계: 소리가 실제로 나오고 넘치지 않음`, String(peak));
      if (spot === 'gate_5') {
        await ev(`(() => { ${boss}.invulnUntil = 0; __osw.scene.world.pendingAttackResults.push({ enemyId: ${boss}.id, dodged: true }); })()`);
        check(await until(heard('groggy'), 3000, 50), '그로기 시작 소리');
        check(!(await ev(heard('groggy_end'))), '그로기 끝 소리는 아직');
        check(await until(heard('groggy_end'), 6000, 50), '그로기 끝나기 직전 소리');
      }
      await ev('__osw.scene.leaveSpot()');
      await sleep(300);
    }
  },

  // 2026-12-25: 보스 전부 자동으로 이어서 = 조작만 대신하고 소리·이펙트·피해 숫자·평가 창은 직접 할 때와 같음
  async '보스 자동 조종'() {
    await fresh();
    await ev(`(() => { window.__sfx = []; const cache = __osw.scene.cache.audio, start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function () { const k = cache.getKeys().find((x) => cache.get(x) === this.buffer); if (k) window.__sfx.push(k); return start.apply(this, arguments); }; })()`);
    const end = async () => {
      await ev(`(() => { const w = __osw.scene.world; w.player.invulnUntil = 0; w.player.hp = 0.001; w.damagePlayer(5, 'test_hit'); })()`);
      check(await until(`!!document.querySelector('#spot-review [data-go=next]')`, 8000), '평가 창이 뜸');
      return ev(`[...document.querySelectorAll('#spot-review button, #spot-review input')].map((b) => b.dataset.go ?? b.dataset.scale ?? b.name).join()`);
    };
    const seen = {};
    for (const mode of ['start', 'auto']) {
      await ev(`(() => { window.__sfx.length = 0; document.querySelector('[data-rush=${mode}]').click(); })()`);
      check(await until(`__osw.meta.trial && __t.ex()?.gate?.depth === 5`, 60000), `${mode}: 깊이 5부터`);
      check((await ev('__osw.scene.autoMove')) === (mode === 'auto'), `${mode}: 자동 조종 ${mode === 'auto' ? '켜짐' : '꺼짐'}`);
      check(!(await ev('__osw.scene.fluxLite')), `${mode}: 가벼운 화면이 아님`);
      // 쓰러지지 않게 하고, 맞는 거리에 세워 둠
      await ev(`(() => { const w = __osw.scene.world; w.player.invulnUntil = 1e9; const b = w.enemies.find((e) => e.kind === 'boss'); w.player.x = b.x - 90; w.player.y = b.y; window.__dmg = 0; window.__fx = 0; const t = setInterval(() => { window.__dmg = Math.max(window.__dmg, __osw.scene.activeDamageTexts); window.__fx = Math.max(window.__fx, __osw.scene.attackImpacts.length); }, 30); setTimeout(() => clearInterval(t), 9000); })()`);
      for (const id of ['warn_swarm', 'hit_swarm', 'cast_', 'hit']) check(await until(`window.__sfx.some((k) => ${id === 'hit' ? "k === 'sfx_hit'" : `k.startsWith('sfx_${id}')`})`, 9000, 50), `${mode}: ${id} 소리`);
      check(await until('window.__dmg > 0 && window.__fx > 0', 9000, 50), `${mode}: 피해 숫자와 보스 공격 이펙트`);
      if (mode === 'auto') check(await until(`window.__sfx.includes('sfx_dodge')`, 25000, 50), 'auto: 스스로 구를 때도 구르기 소리');
      seen[mode] = await end();
      if (mode === 'start') await ev(`document.querySelector('#spot-review [data-go=exit]').click()`);
      await sleep(400);
    }
    check(seen.auto === seen.start, '평가 창이 똑같음', `${seen.start} / ${seen.auto}`);
    await sleep(3000);
    check(await ev(`!!document.querySelector('#spot-review [data-go=next]')`), '자동이어도 평가 창은 누를 때까지 기다림');
    await ev(`document.querySelector('#spot-review [data-go=next]').click()`);
    check(await until(`__osw.meta.trial && __t.ex()?.gate?.depth === 10 && __osw.scene.autoMove`, 60000), '다음 보스도 자동 조종');
    await end();
    await ev(`document.querySelector('#spot-review [data-go=exit]').click()`);
    check(await until(`!__osw.meta.trial && !__t.ex() && !__osw.scene.autoMove`, 3000), '끝내면 자동 조종도 꺼짐');
  },

  // 2026-12-24: 신규 보스 2종, 깊이 50 아이기스와 그 보상(무결성·코어·아이기스 프로토콜)
  async '신규 보스와 아이기스 보상'() {
    await fresh();
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    };
    const start = async (id) => {
      await ev(`document.querySelector('[data-spot="${id}"]').click()`);
      return until(`__osw.meta.trial && !!__t.ex()?.gate && !document.querySelector('#spot-review')`, 60000, 200);
    };
    const force = (attack) => ev(`(() => { const w = __osw.scene.world; const b = w.enemies.find((e) => e.id === __t.ex().gate.bossId); b.hp = b.maxHp; w.player.invulnUntil = 1e9; w.clearHazards(b.id); w.forceAttack(b, w.config.threat.attacks[b.type].find((a) => a.id === '${attack}')); })()`);
    for (const [id, type, attacks] of [
      ['gate_45', 'volt_weaver', ['volt_lattice', 'volt_fan']],
      ['gate_50', 'bass_dropper', ['bass_beat', 'bass_four']],
      ['gate_95', 'volt_weaver_re', ['re_volt_spin']],
      ['gate_100', 'bass_dropper_re', ['re_bass_table']],
      ['aegis_outer', 'aegis_outer', ['out_fence']],
      ['aegis', 'root_aegis', ['root_beat']],
    ]) {
      check(await start(id), `${id} 장면 시작`);
      await ev(`__osw.scene.world.player.invulnUntil = 1e9`);
      await sleep(600);
      check((await ev(`__osw.scene.world.enemies.find((e) => e.id === __t.ex().gate?.bossId)?.type`)) === type, `${id}: ${type}가 나옴`);
      const song = await ev(`__osw.musicConfig.bosses['${type}']`);
      check((await ev('__osw.currentMusic()')) === song, `${id}: 보스 곡 ${song}`);
      check(await ev(`(async () => { const r = await fetch('assets/music/${song}.mp3'); const a = new Audio('assets/music/${song}.mp3'); return r.ok && (await new Promise((ok) => { a.oncanplay = () => ok(true); a.onerror = () => ok(false); setTimeout(() => ok(false), 8000); a.load(); })); })()`), `${id}: 곡 파일을 재생할 수 있음`);
      await shot(`new_${id}_start`);
      for (const at of attacks) {
        await force(at);
        await sleep(700);
        await shot(`new_${at}_warn`);
        await until(`__osw.scene.world.hazards.length > 0 || !__osw.scene.world.telegraphs.some((t) => t.attack.id === '${at}')`, 4000, 30);
        await sleep(120);
        await shot(`new_${at}_hit`);
        await sleep(500);
        await shot(`new_${at}_stay`);
      }
      await ev('__osw.scene.leaveSpot()');
      await sleep(400);
    }
    // 프로토콜: 넘기 전에는 잠김, 넘은 스킬은 무료로 고르고 출정 규칙이 바뀜
    const depth = (d) => ev(`(() => { const m = __osw.meta; const id = m.state.current; m.set({ ...m.state, skills: { ...m.state.skills, [id]: { soul: 0, soulEarned: 0, runs: 1, tree: {}, bestDepth: ${d} } } }); })()`);
    await depth(50);
    await sleep(300);
    await press('g');
    await sleep(300);
    await shot('new_protocol_locked');
    await depth(51);
    await sleep(300);
    await shot('new_protocol_open');
    const card = await ev(`(() => { const s = __osw.game.scene.getScene('ReturnScene'); const t = s.children.list.find((o) => o.text === '방패'); return t ? { x: t.x, y: t.y } : null; })()`);
    check(!!card, '방패 카드가 보임');
    const cap = await ev('__osw.meta.file.gate.hitCap');
    await ev(`(() => { const s = __osw.game.scene.getScene('ReturnScene'); const z = s.children.list.find((o) => o.type === 'Zone' && o.input && o.x <= ${card?.x ?? 0} && o.x + o.width >= ${card?.x ?? 0} && o.y <= ${card?.y ?? 0} && o.y + o.height >= ${card?.y ?? 0}); z.emit('pointerup'); })()`);
    await sleep(300);
    check((await ev('__osw.meta.file.gate.hitCap')) < cap, '방패를 고르면 보스 한 대 상한이 낮아짐');
    await shot('new_protocol_on');
    // 외곽 방화벽을 실제로 넘기: 무결성 회복·배너·깊이 51
    await fresh();
    await start('aegis_outer');
    await ev(`(() => { const ex = __t.ex(); ex.integrity = 1; __osw.scene.world.threats = false; })()`);
    for (let i = 0; i < 40 && (await ev('!!__t.ex()?.gate')); i++) {
      await ev(`(() => { const ex = __t.ex(); const w = __osw.scene.world; const b = w.enemies.find((e) => e.id === ex.gate?.bossId); if (!b) return; b.invulnUntil = 0; w.dealDamage(b, b.maxHp, 'test'); })()`);
      await sleep(120);
    }
    const r = await ev(`(() => { const ex = __t.ex(); return ex ? { integrity: ex.integrity, max: ex.integrityMax, soul: ex.state.bossSoul } : null; })()`);
    check(!!r && r.integrity === r.max && r.soul > 90, '외곽 방화벽 돌파: 무결성 회복과 코어 묶음', JSON.stringify(r));
    await shot('new_outer_clear');
  },

  async '장면 바로가기'() {
    await fresh();
    await ev(`(() => { const m = __osw.meta; const id = m.state.current; m.set({ ...m.state, skills: { ...m.state.skills, [id]: { ...m.file && { soul: 0, soulEarned: 0, bestDepth: 0, runs: 0, tree: {} }, ...m.state.skills[id], soul: 77, soulEarned: 77, bestDepth: 9 } } }); })()`);
    const before = await ev(`localStorage.getItem('projectone.v2')`);
    const start = async (id, phase = 0) => {
      await ev(`(() => { const s = document.querySelector('[data-spot-set=phase]'); s.value = '${phase}'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[data-spot="${id}"]').click(); })()`);
      return until(`__osw.meta.trial && !!__t.ex() && !document.querySelector('#spot-review')`, 60000, 200);
    };
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    };
    check(await start('gate_25'), '깊이 25 보스 장면 시작');
    await sleep(700);
    const g = await ev(`(() => { const ex = __t.ex(); return { depth: ex.state.depth, gate: !!ex.gate, dir: ex.state.dir, same: __osw.scene.controller.evaluation === ex.evaluation }; })()`);
    check(g.depth === 25 && g.gate && g.dir === 'a' && g.same, '방화벽부터 결투 형태로, 전투가 장면의 강화 상태를 씀', JSON.stringify(g));
    check((await ev(`localStorage.getItem('projectone.v2')`)) === before, '장면 중 실제 진행이 저장소에 그대로');
    await press('v');
    check(!(await ev('__osw.scene.autoMove')), '장면에서는 자동 조종 불가');
    await ev(`(() => { const w = __osw.scene.world; w.player.invulnUntil = 0; w.player.hp = 0.001; w.damagePlayer(5, 'test_hit'); })()`);
    check(await until(`!!document.querySelector('#spot-review')`, 8000), '쓰러지면 평가 창');
    await shot('spot_review');
    const t0 = await ev('__osw.scene.world.time');
    await sleep(400);
    check((await ev('__osw.scene.world.time')) === t0, '평가 창이 떠 있는 동안 멈춤');
    await ev(`(() => { for (const [k, v] of [['difficulty', 4], ['readability', 3], ['fun', 5]]) document.querySelector('[data-scale=' + k + '][data-score="' + v + '"]').click(); document.querySelector('#spot-review [name=memo]').focus(); })()`);
    await press('1');
    check((await ev(`document.querySelector('#spot-review [name=memo]').value`)).length <= 1, '메모 칸이 키를 받음');
    await ev(`document.querySelector('#spot-review [data-go=again]').click()`);
    check(await until(`__osw.meta.trial && !!__t.ex()?.gate && !document.querySelector('#spot-review')`, 20000), "'다시'로 같은 장면");
    const log = await ev(`JSON.parse(localStorage.getItem('projectone-playlog')).filter((e) => e.spot === 'gate_25').map((e) => [e.type, e.difficulty, e.fun, e.a])`);
    check(log.some((e) => e[0] === 'spotRating' && e[1] === 4 && e[2] === 5), '점수가 플레이 로그에 남음', JSON.stringify(log).slice(0, 300));
    check(log.some((e) => e[0] === 'hit' && e[3] === 'test_hit') && log.some((e) => e[0] === 'spotEnd'), '맞은 공격과 결과가 플레이 로그에 남음');
    // 메뉴로 끝내기
    await press('Escape');
    await press('l');
    check(await until(`!!document.querySelector('#spot-review')`, 3000), '메뉴의 장면 끝내기 → 평가 창');
    await ev(`document.querySelector('#spot-review [data-go=exit]').click()`);
    check(await until(`!__osw.meta.trial && !__t.ex() && __osw.game.scene.isActive('ReturnScene')`, 3000), '끝내기로 로그아웃 화면');
    check((await ev(`JSON.stringify(__osw.meta.state)`)) === before && (await ev(`localStorage.getItem('projectone.v2')`)) === before, '실제 진행이 그대로');
    // 최종 보스 3단계부터
    check(await start('aegis', 2), '아이기스 3단계 장면 시작');
    await ev(`__osw.scene.world.player.invulnUntil = 1e9`);
    await sleep(900);
    const a = await ev(`(() => { const ex = __t.ex(); const b = __osw.scene.world.enemies.find((e) => e.id === ex.gate?.bossId); return { final: !!ex.gate?.final, phase: ex.gate?.phase, hp: b ? b.hp / b.maxHp : 0 }; })()`);
    check(a.final && a.phase === 2 && a.hp <= 0.5 + 1e-6 && a.hp > 0.3, '3단계부터 시작', JSON.stringify(a));
    await sleep(1500);
    await shot('spot_aegis_phase3');
    await ev('__osw.scene.leaveSpot()');
    // 잡몹 구간 (깊이가 넘어가지 않음)
    check(await start('sweep_street'), '거리 잡몹 장면 시작');
    await ev(`(() => { __osw.scene.world.player.invulnUntil = 1e9; const ex = __t.ex(); ex.state = { ...ex.state, kills: ex.killsNeeded() + 5 }; })()`);
    await sleep(800);
    check((await ev('__t.ex().state.depth')) === 32, '처치 수를 채워도 그 깊이에 머묾');
    await shot('spot_sweep');
    await ev('__osw.scene.leaveSpot()');
    await sleep(300);
    // 보스 일괄 테스트: 보스가 차례로 이어지고, 끝낸 자리에서 다시 이어짐
    const rushAt = (depth) => until(`__osw.meta.trial && !document.querySelector('#spot-review') && !!__t.ex()?.gate && __t.ex().state.depth === ${depth}`, 60000, 200);
    const lose = async () => {
      await sleep(500);
      await ev(`(() => { const w = __osw.scene.world; w.player.invulnUntil = 0; w.player.hp = 0.001; w.damagePlayer(5, 'test_hit'); })()`);
      return until(`!!document.querySelector('#spot-review [data-go=next]')`, 8000);
    };
    await ev(`document.querySelector('[data-rush=start]').click()`);
    check(await rushAt(5), '보스 일괄: 깊이 5부터');
    check(await lose(), '보스 일괄: 평가 창');
    await ev(`document.querySelector('#spot-review [data-go=next]').click()`);
    check(await rushAt(10), "보스 일괄: '다음 보스'로 깊이 10");
    await lose();
    await shot('spot_rush_review');
    await ev(`document.querySelector('#spot-review [data-go=exit]').click()`);
    check(await until(`!__osw.meta.trial && !__t.ex() && __osw.game.scene.isActive('ReturnScene')`, 3000), '보스 일괄: 끝내기로 로그아웃 화면');
    check((await ev(`localStorage.getItem('projectone.v2')`)) === before, '보스 일괄: 실제 진행이 그대로');
    await shot('spot_rush_panel');
    await ev(`document.querySelector('[data-rush=resume]').click()`);
    check(await rushAt(10), '보스 일괄: 끝낸 보스부터 이어서');
    for (let i = 2; i <= 23; i++) {
      await lose();
      await ev(`document.querySelector('#spot-review [data-go=next]').click()`);
      if (i < 23 && !(await until(`__osw.meta.trial && !document.querySelector('#spot-review') && !!__t.ex()?.gate`, 60000, 200))) break;
    }
    check(await until(`document.querySelectorAll('#spot-review tr').length === 24`, 5000), '보스 일괄: 마지막 뒤 보스 23의 결과 표', await ev(`document.querySelector('#spot-review')?.textContent.slice(0, 200)`));
    await shot('spot_rush_summary');
    await ev(`document.querySelector('#spot-review [data-go=exit]').click()`);
    check(await until(`!__osw.meta.trial && !__t.ex()`, 3000), '보스 일괄: 결과 창을 닫으면 로그아웃 화면');
    // 장면 뒤 보통 다이브
    await dive();
    check((await ev('__osw.meta.trial')) === false && (await ev('__t.ex().state.depth')) === 1, '장면 뒤 보통 다이브는 깊이 1부터');
    check(await ev(`(() => { try { document.querySelector('[data-spot=gate_5]').click(); return true; } catch { return false; } })()`), '다이브 중 장면 버튼 누름');
    await sleep(400);
    check(!(await ev('__osw.meta.trial')), '다이브 중에는 장면이 시작되지 않음');
    await invariants('장면 뒤 다이브');
  },

  // --shots <폴더>를 줬을 때만: 주요 화면을 그림 파일로 남김 (사람·Claude가 눈으로 배치·겹침을 봄)
  async '화면 갈무리'() {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const shot = async (name) => {
      await sleep(350);
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    };
    await fresh();
    await shot('01_logout_first');
    await press('g');
    await shot('02_logout_protocol');
    await press('g');
    await press('b');
    await shot('03_forward_empty');
    await press('Escape');
    await dive();
    await sleep(2500);
    await shot('04_dive_depth1');
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, ki: 5e4, counts: { ...ex.state.counts, blade: 22, rapid: 6, form_a: 6, form_b: 6 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(5); __osw.scene.world.player.invulnUntil = 1e9; })()`);
    await sleep(2500);
    await shot('05_gate_depth5');
    await press('Escape');
    await sleep(300);
    await shot('06_pause_menu');
    await press('o');
    await sleep(300);
    await shot('06b_options_display');
    await press('e');
    await shot('06c_options_sound');
    await press('Escape');
    await press('ArrowDown');
    await press('ArrowDown');
    await press('Enter');
    await sleep(300);
    await shot('06d_controls');
    await press('Escape');
    await press('l');
    await sleep(300);
    await shot('06e_logout_confirm');
    await ev('__osw.closeMenu()');
    await sleep(200);
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 120, rapid: 20, form_a: 45, form_b: 45 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(27); __osw.scene.world.player.invulnUntil = 1e9; })()`);
    await sleep(4000);
    await shot('07_dive_street');
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 260, form_a: 90, form_b: 90 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(62); __osw.scene.world.player.invulnUntil = 1e9; })()`);
    await sleep(4000);
    await shot('08_dive_district');
    await ev(`__osw.scene.exitToReturn()`);
    await sleep(400);
    await shot('09_logout_after_run');
    await press('t');
    await sleep(1500);
    await press('2');
    for (const k of ['q', 'a', 'w']) await press(k, 200);
    await shot('10_training');
    await press('Escape');
    await sleep(300);
    await shot('10b_training_menu');
    await press('o');
    await sleep(300);
    await shot('10c_training_options');
    await ev('__osw.closeMenu()');
    await sleep(200);
    await ev('__osw.scene.exitToReturn()');
    await sleep(300);
    await press('y');
    await sleep(3000);
    await shot('11_fusion_lab');
    await press('Escape');
    await press('l');
    await sleep(300);
    await ev(`(() => { document.querySelector('[data-action="kernel-ready"]')?.click(); for (let i = 0; i < 3; i++) document.querySelector('[data-action="kernel-points"]')?.click(); })()`);
    await sleep(400);
    await shot('12_logout_7firmware');
    await press('u');
    await shot('13_upload_board');
    await press('Escape');
    await press('h');
    await shot('14_challenge');
    await press('Escape');
    await press('k');
    await shot('15_kernel_board');
    await press('Escape');
    await press('b');
    await shot('16_forward_plan');
    await press('Escape');
    await dive();
    await ev(`(() => { const ex = __t.ex(); ex.state = { ...ex.state, counts: { ...ex.state.counts, blade: 400, form_a: 120, form_b: 120 } }; __osw.scene.debugRefresh(); __osw.scene.debugJump(100); __osw.scene.world.player.invulnUntil = 1e9; })()`);
    await sleep(3000);
    await shot('17_gate_depth100');
    await ev(`(() => { __osw.scene.debugJump(103); __osw.scene.world.player.invulnUntil = 1e9; const sc = __osw.scene; sc.autoMove = true; })()`);
    await sleep(4000);
    await shot('18_dive_city_autopilot');
    await ev(`__osw.scene.exitToReturn()`);
  },
};

let failed = false;
try {
  // 컴퓨터가 바쁘면 크롬이 늦게 떠서, 연결될 때까지 다시 시도
  let tab = null;
  for (const end = Date.now() + CHROME_START_MS; !tab && Date.now() < end; ) {
    await sleep(500);
    tab = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  if (!tab) throw new Error('점검용 크롬에 연결하지 못함');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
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
    if (ONLY && !ONLY.split(',').some((o) => name.includes(o))) continue;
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
