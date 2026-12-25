// 효과음 후보 생성 (고르기 전). 정의는 candidates.json, 결과는 assets/raw/audio_candidates/<소리>_<번호>.mp3 (git에 넣지 않음).
// 사용: node tools/audio/candidates.mjs             → 없는 것만
//       node tools/audio/candidates.mjs hit_volt    → 그 소리의 후보만 다시
// 키는 generate.mjs와 같이 ElevenLabs CLI가 스스로 읽음.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 한꺼번에 보내는 요청 수 */
const PARALLEL = 4;
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const { model, format } = JSON.parse(readFileSync(join(root, 'data', 'audio.json'), 'utf8'));
const file = JSON.parse(readFileSync(join(here, 'candidates.json'), 'utf8'));
const outDir = join(root, 'assets', 'raw', 'audio_candidates');
mkdirSync(outDir, { recursive: true });

const only = process.argv.slice(2);
const jobs = [];
for (const s of file.groups.flatMap((g) => g.sounds)) {
  if (only.length && !only.includes(s.id)) continue;
  s.list.forEach(([, , prompt], i) => {
    const out = join(outDir, `${s.id}_${i + 1}.mp3`);
    if (only.length || !existsSync(out)) jobs.push({ out, name: `${s.id}_${i + 1}`, text: `${file.prefix} ${prompt}`, seconds: s.duration });
  });
}
const quote = (a) => (/[\s,:]/.test(a) ? `"${a.replace(/"/g, '')}"` : a);
let made = 0;
let failed = 0;
const run = (j) =>
  new Promise((done) => {
    const cli = ['-y', '@elevenlabs/cli@latest', 'text-to-sound-effects', 'convert', '--text', j.text, '--model-id', model, '--duration-seconds', String(j.seconds), '--prompt-influence', String(file.influence), '--output-format', format, '--output', j.out];
    const p = spawn(`npx ${cli.map(quote).join(' ')}`, { shell: true });
    let log = '';
    p.stdout.on('data', (d) => (log += d));
    p.stderr.on('data', (d) => (log += d));
    p.on('close', (code) => {
      if (code === 0 && existsSync(j.out)) made++;
      else {
        failed++;
        console.error(`실패: ${j.name}\n${log}`.slice(0, 400));
      }
      done();
    });
  });
await Promise.all(Array.from({ length: PARALLEL }, async () => { while (jobs.length) await run(jobs.shift()); }));
console.log(`끝: 생성 ${made}, 실패 ${failed}`);
process.exit(failed ? 1 : 0);
