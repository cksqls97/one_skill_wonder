// 사용: node shot.mjs "이름|주소 뒤 설정|초" ...  (설정에 bench가 있으면 그리기 시간도 잼)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port = 9900 + Math.floor(Math.random() * 90);
const c = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'v3-'))}`, '--window-size=1330,1000', 'about:blank'], { stdio: 'ignore' });
const zz = (m) => new Promise((r) => setTimeout(r, m));
let ws, id = 0;
const pend = new Map();
for (let i = 0; i < 50 && !ws; i++) {
  await zz(200);
  try {
    const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    ws = new WebSocket(l.find((x) => x.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
  } catch { ws = null; }
}
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pend.get(d.id)(d.result ?? d.error); pend.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0, 600));
  else if (d.method === 'Runtime.consoleAPICalled' && d.params.type !== 'log') console.log(d.params.type, d.params.args.map((a) => a.value).join(' ').slice(0, 1200));
};
const send = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) console.log('ERR', r.exceptionDetails.exception?.description?.slice(0, 600)); return r.result?.value; };
await send('Runtime.enable');
await send('Page.enable');
for (const spec of process.argv.slice(2)) {
  const [name, q, secs] = spec.split('|');
  await send('Page.navigate', { url: 'file:///' + process.cwd().replace(/\\/g, '/') + '/index.html?' + q });
  await zz(3500);
  console.log(name, await ev(`window.__hold = 1; new Promise((r) => setTimeout(() => r(JSON.stringify([__p.run(${secs}), document.getElementById('fps').textContent])), 200))`));
  const u = await ev(`(() => { __p.draw(); return document.getElementById('c').toDataURL('image/png'); })()`);
  if (u) writeFileSync(name + '.png', Buffer.from(u.split(',')[1], 'base64'));
  if (q.includes('bench')) console.log('bench', JSON.stringify(await ev('__p.bench()')));
}
await send('Page.navigate', { url: 'file:///' + process.cwd().replace(/\\/g, '/') + '/index.html' }); await zz(3000);
const before = await ev('JSON.stringify(__p.pos())');
for (const type of ['rawKeyDown']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
await zz(900); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
const mid = await ev('JSON.stringify(__p.pos())'); await zz(600); console.log('KEY', before, mid, await ev('JSON.stringify(__p.pos())'));
const page = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('page.png', Buffer.from(page.data, 'base64'));
c.kill();
process.exit(0);
