// 효과음 생성 (ElevenLabs 효과음, CLI 사용: 새 패키지 설치 없음).
// 사용: node tools/audio/generate.mjs            → 파일이 없는 소리만 생성
//       node tools/audio/generate.mjs hit kill   → 그 소리만 다시 생성
//       node tools/audio/generate.mjs --force    → 전부 다시 생성
// 키: `npx -y @elevenlabs/cli@latest onboard init`으로 로그인해 둔 값을 CLI가 스스로 읽음 (이 스크립트는 키와 .env를 읽지 않음).
// 키를 이 파일·데이터·게임 코드에 적지 않습니다. 소리 정의는 data/audio.json.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const audio = JSON.parse(readFileSync(join(root, 'data', 'audio.json'), 'utf8'));
const outDir = join(root, 'public', 'assets', 'audio');
mkdirSync(outDir, { recursive: true });

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));
const unknown = only.filter((id) => !audio.sounds[id]);
if (unknown.length) {
  console.error(`data/audio.json에 없는 소리: ${unknown.join(', ')}`);
  process.exit(1);
}

let made = 0;
let failed = 0;
for (const [id, s] of Object.entries(audio.sounds)) {
  const out = join(outDir, `${id}.mp3`);
  const wanted = only.length ? only.includes(id) : force || !existsSync(out);
  if (!wanted) continue;
  const cli = [
    '-y', '@elevenlabs/cli@latest', 'text-to-sound-effects', 'convert',
    '--text', s.prompt,
    '--model-id', audio.model,
    '--duration-seconds', String(s.duration),
    '--prompt-influence', String(s.influence),
    '--output-format', audio.format,
    '--output', out,
  ];
  // Windows의 npx는 .cmd라 셸로 실행 (인자는 따옴표로 감쌈)
  const quoted = cli.map((a) => (/[\s,:]/.test(a) ? `"${a.replace(/"/g, '')}"` : a)).join(' ');
  const r = spawnSync(`npx ${quoted}`, { shell: true, encoding: 'utf8' });
  if (r.status === 0 && existsSync(out)) {
    made++;
    console.log(`생성: ${id}`);
  } else {
    failed++;
    console.error(`실패: ${id}\n${(r.stdout || '') + (r.stderr || '')}`.slice(0, 600));
  }
}
console.log(`끝: 생성 ${made}, 실패 ${failed}`);
process.exit(failed ? 1 : 0);
